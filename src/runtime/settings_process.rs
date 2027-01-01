//! Settings-page process runtime: process lock, startup cleanup, on-demand
//! runtime synthesis, ready-file publication and shutdown loops shared by the
//! run-unit and global settings origins.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use crate::core::fsutil::{self, LockMode};
use crate::core::roots::RootSet;
use crate::core::util::random_hex;
use crate::domain::plugin::discovery::PluginHostEnv;
use crate::domain::plugin::host::PluginHost;
use crate::domain::settings;
use crate::runtime::instance::{self, RuntimeContext};
use crate::runtime::settings_link;
use crate::runtime::signal::shutdown_signal;
use crate::runtime::state::{RunningState, RuntimeSettings, RuntimeSnapshot};

/// Process-wide code identifying the global settings origin.
pub const GLOBAL_SETTINGS_CODE: &str = "global-settings";
/// Directory under the config root that holds global settings artifacts.
pub(crate) const GLOBAL_DIR: &str = "global-settings";

pub(crate) struct SettingsProcessLock {
    path: PathBuf,
    file: Option<std::fs::File>,
}

impl SettingsProcessLock {
    pub(crate) fn acquire(path: &Path) -> anyhow::Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let file = fsutil::open_lock(path)?;
        fsutil::acquire_lock(&file, LockMode::Immediate)
            .map_err(|_| anyhow::anyhow!("已有设置页进程在运行"))?;
        Ok(Self {
            path: path.to_path_buf(),
            file: Some(file),
        })
    }
}

impl Drop for SettingsProcessLock {
    fn drop(&mut self) {
        self.file.take();
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Rollback guard for the artifacts a settings process publishes between
/// generating its link and serving.
///
/// The guard is created right after the link is generated and dropped on every
/// exit path that unwinds from the runner, including an early return when the
/// ready file cannot be written. Dropping it removes the ready/stop files and
/// the atomic ready temp file, revokes the link only if it still belongs to
/// this process, and clears the runtime record's settings origin so `instances`
/// stops reporting the settings process as started. A process killed without
/// unwinding (for example a crash) cannot run this cleanup.
pub(crate) struct SettingsStartupCleanup {
    ready_file: PathBuf,
    stop_path: PathBuf,
    link_path: PathBuf,
    expected_hash: Option<String>,
    origin: Option<(PathBuf, String)>,
    settings_origin: Option<(PathBuf, String)>,
}

impl SettingsStartupCleanup {
    pub(crate) fn new(
        ready_file: PathBuf,
        stop_path: PathBuf,
        link_path: PathBuf,
        expected_hash: Option<String>,
    ) -> Self {
        Self {
            ready_file,
            stop_path,
            link_path,
            expected_hash,
            origin: None,
            settings_origin: None,
        }
    }

    pub(crate) fn with_origin(mut self, base_dir: PathBuf, code: String) -> Self {
        self.origin = Some((base_dir, code));
        self
    }

    /// Remove the durable settings-origin file published for the stable unit
    /// settings key on exit (including early startup failure).
    pub(crate) fn with_settings_origin(mut self, base_dir: PathBuf, key: String) -> Self {
        self.settings_origin = Some((base_dir, key));
        self
    }
}

impl Drop for SettingsStartupCleanup {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.ready_file);
        let _ = std::fs::remove_file(fsutil::atomic_temp_path(&self.ready_file));
        let _ = std::fs::remove_file(&self.stop_path);
        if let Some(expected_hash) = self.expected_hash.as_deref() {
            let _ = settings_link::revoke_if_hash(&self.link_path, expected_hash);
        }
        if let Some((base_dir, code)) = &self.origin {
            let _ = instance::update_runtime_settings_origin(base_dir, code, "", None);
        }
        if let Some((base_dir, key)) = &self.settings_origin {
            instance::remove_settings_origin(base_dir, key);
        }
    }
}

/// Runtime values needed to build the HTTP AppState for a run-unit settings
/// process. The process lifecycle stays in this layer; HTTP constructs the
/// state from these prepared values.
pub(crate) struct SettingsAppRuntime {
    pub(crate) runtime: Arc<RuntimeSettings>,
    pub(crate) roots: RootSet,
    pub(crate) max_preview_bytes: u64,
    pub(crate) export_max_bytes: u64,
    pub(crate) export_max_pages: u32,
    pub(crate) export_max_depth: u32,
    pub(crate) limits: crate::core::limits::Limits,
    pub(crate) archive_max_depth: u32,
    pub(crate) verbose: bool,
    pub(crate) plugins: Arc<PluginHost>,
}

/// Build the settings-page runtime for one run unit from `settings.toml`.
///
/// The process is unit-scoped, not launch-scoped: a run unit may be stopped or
/// restarted while the settings page stays open, and every page render/save
/// re-reads the file and re-checks the live state. `settings.toml` is the
/// single source of truth; the live record is only used for the status, the
/// default-root fallback when the file has no roots, and restart targeting.
pub(crate) fn unit_settings_runtime(
    base_dir: &Path,
    unit_name: &str,
) -> anyhow::Result<SettingsAppRuntime> {
    let location = instance::location_for_run_unit(base_dir, unit_name)?;
    let settings_path = location.settings_path();
    if !settings_path.is_file() {
        anyhow::bail!("找不到运行单元 {unit_name}；可先运行 mirador run {unit_name} 创建");
    }
    let stored = settings::store::load_stored_checked(&settings_path)?;
    let live = instance::find_live_run_unit(base_dir, unit_name);
    let fallback = live
        .as_ref()
        .map(|record| record.roots.clone())
        .unwrap_or_else(|| {
            crate::core::roots::default_root_set()
                .unwrap_or_else(|_| RootSet::single_default(base_dir.to_path_buf()))
        });
    let fallback_root = fallback
        .primary_path()
        .map(PathBuf::from)
        .unwrap_or_else(|| base_dir.to_path_buf());
    let effective = settings::merge::resolve_effective(&stored, fallback, &fallback_root);
    let roots = effective.roots.clone();
    let max_preview_bytes =
        crate::core::limits::parse_size_for(&effective.max_preview, "--max-preview").unwrap_or(0);
    let export_max_bytes =
        crate::core::limits::parse_size_for(&effective.export_max_bytes, "--export-max-bytes")
            .unwrap_or(0);
    // Invalid stored limits can still be opened and fixed on the settings page;
    // the page does not serve content, so default limits are safe placeholders
    // until the form is saved with valid values.
    let limits = effective.limits().unwrap_or_default();
    let plugin_env = PluginHostEnv::for_config_dir(base_dir);
    let plugins = Arc::new(
        PluginHost::load_with_env(&plugin_env, &effective.plugins)
            .with_format_limits(limits.format),
    );
    let key = instance::settings_unit_key(unit_name);
    let runtime_ctx = Arc::new(RuntimeContext::new(
        base_dir.to_path_buf(),
        roots.clone(),
        key.clone(),
        instance::lock_path_for_code(base_dir, &key),
        location,
    ));
    let snapshot = RuntimeSnapshot::new(
        effective.clone(),
        effective.clone(),
        RunningState::new(
            roots.clone(),
            live.as_ref().map(|record| record.main_port).unwrap_or(0),
        ),
        false,
        live.and_then(|record| record.default_root),
    );
    let runtime = Arc::new(RuntimeSettings::new(snapshot, random_hex(16), runtime_ctx));
    Ok(SettingsAppRuntime {
        runtime,
        roots,
        max_preview_bytes,
        export_max_bytes,
        export_max_pages: effective.export_max_pages,
        export_max_depth: effective.export_max_depth,
        limits,
        archive_max_depth: effective.archive_max_depth,
        verbose: effective.verbose,
        plugins,
    })
}

/// Machine-readable ready payload read by the launcher. The launcher renders
/// either the human two-line link output or `settings-link --json` from it.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub(crate) struct ReadyLink {
    pub(crate) link: String,
    pub(crate) origin: String,
    pub(crate) expires_unix: u64,
    pub(crate) expires_label: String,
}

/// Write the settings link + expiry into the ready file the launcher waits on.
pub(crate) fn write_ready_file(
    ready_file: &Path,
    settings_origin: &str,
    generated: &settings_link::GeneratedLink,
) -> anyhow::Result<()> {
    let ready = ReadyLink {
        link: settings_link::link_url(settings_origin, &generated.token),
        origin: settings_origin.to_string(),
        expires_unix: generated.expires_unix,
        expires_label: generated.expires_label.clone(),
    };
    let ready_text = serde_json::to_string(&ready)
        .map_err(|error| anyhow::anyhow!("无法序列化设置页就绪信息: {error}"))?;
    if let Some(parent) = ready_file.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    // The launcher polls this file and a concurrent reader must never observe
    // a truncated/empty link. Write a private temp file and rename it into
    // place so readers see either no file or the complete link.
    crate::core::fsutil::write_atomic(
        ready_file,
        ready_text.as_bytes(),
        crate::core::fsutil::WriteMode::Private,
        crate::core::fsutil::AtomicFallback::Memory,
    )
    .map_err(|error| anyhow::anyhow!("无法写入设置就绪文件: {}", error.to_message()))?;
    Ok(())
}

/// Stop serving when the link expires, the stop file appears and — for run-unit
/// settings — a restart is requested. Settings processes no longer watch the
/// main instance lock: a run-unit page stays reachable across stop/restart and
/// reports the live state on every render. The global settings process passes
/// `None` for the restart signal.
async fn settings_shutdown_loop(
    restart: Option<Arc<tokio::sync::Notify>>,
    stop_path: PathBuf,
    expires_unix: u64,
) {
    let mut tick = tokio::time::interval(Duration::from_millis(150));
    loop {
        tokio::select! {
            _ = shutdown_signal() => break,
            _ = wait_for_restart(&restart) => break,
            _ = tick.tick() => {
                if stop_path.exists() || settings_link::now_unix() >= expires_unix {
                    break;
                }
            }
        }
    }
}

/// Wait for an optional restart signal; without one the branch never fires.
async fn wait_for_restart(restart: &Option<Arc<tokio::sync::Notify>>) {
    match restart {
        Some(notify) => notify.notified().await,
        None => std::future::pending::<()>().await,
    }
}

/// Run-unit settings process shutdown: restart request, stop file, link expiry
/// or a shutdown signal.
pub(crate) async fn settings_shutdown(
    restart: Arc<tokio::sync::Notify>,
    stop_path: PathBuf,
    expires_unix: u64,
) {
    settings_shutdown_loop(Some(restart), stop_path, expires_unix).await;
}

/// Global settings process shutdown: signal, stop file or link expiry only.
pub(crate) async fn global_settings_shutdown(stop_path: PathBuf, expires_unix: u64) {
    settings_shutdown_loop(None, stop_path, expires_unix).await;
}

pub(crate) fn global_settings_runtime(base: &Path) -> Arc<RuntimeSettings> {
    let dir = base.join(GLOBAL_DIR);
    let lock_path = instance::settings_process_lock_path(base, GLOBAL_SETTINGS_CODE);
    let location = instance::InstanceLocation {
        config_id: "global".to_string(),
        config_dir: dir,
        name: "--global".to_string(),
    };
    let instance = Arc::new(RuntimeContext::new(
        base.to_path_buf(),
        RootSet::single_default(base.to_path_buf()),
        GLOBAL_SETTINGS_CODE.to_string(),
        lock_path,
        location,
    ));
    let effective = crate::domain::settings::merge::defaults_for(base);
    let snapshot = RuntimeSnapshot::new(
        effective.clone(),
        effective,
        RunningState::new(RootSet::single_default(base.to_path_buf()), 0),
        false,
        None,
    );
    Arc::new(RuntimeSettings::new(snapshot, random_hex(16), instance))
}
