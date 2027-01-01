use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::middleware;
use axum::response::Response;
use axum::routing::{any, get};
use clap::Parser as _;
use tower_http::compression::CompressionLayer;

use crate::cli::Cli;
use crate::fsutil::{self, LockMode};
use crate::instance::{self, RuntimeContext};
use crate::net_addr;
use crate::plugin::{PluginHost, PluginHostEnv};
use crate::roots::RootSet;
use crate::settings::{self, EffectiveSettings};
use crate::settings_link;

use super::super::addr::format_addr;
use super::super::asset_routes::with_settings_assets;
use super::super::boot::shutdown_signal;
use super::super::http::plain_error;
use super::super::url::{SETTINGS_LOCK_PATH, SETTINGS_PATH};
use super::super::{
    AppState, RunningState, RuntimeSettings, RuntimeSnapshot, log_request, random_nonce,
};
use super::editor::settings_page;
use super::save::{settings_lock, settings_save};

pub(super) struct SettingsProcessLock {
    path: PathBuf,
    file: Option<std::fs::File>,
}

impl SettingsProcessLock {
    pub(super) fn acquire(path: &Path) -> anyhow::Result<Self> {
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
pub(super) struct SettingsStartupCleanup {
    ready_file: PathBuf,
    stop_path: PathBuf,
    link_path: PathBuf,
    expected_hash: Option<String>,
    origin: Option<(PathBuf, String)>,
}

impl SettingsStartupCleanup {
    pub(super) fn new(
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
        }
    }

    pub(super) fn with_origin(mut self, base_dir: PathBuf, code: String) -> Self {
        self.origin = Some((base_dir, code));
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
    }
}

/// Build the settings-page runtime for one run unit from `settings.toml`.
///
/// The process is unit-scoped, not launch-scoped: a run unit may be stopped or
/// restarted while the settings page stays open, and every page render/save
/// re-reads the file and re-checks the live state. `settings.toml` is the
/// single source of truth; the live record is only used for the status, the
/// default-root fallback when the file has no roots, and restart targeting.
fn unit_settings_runtime(
    base_dir: &Path,
    unit_name: &str,
) -> anyhow::Result<(Arc<RuntimeSettings>, AppState)> {
    let location = instance::location_for_run_unit(base_dir, unit_name)?;
    let settings_path = location.settings_path();
    if !settings_path.is_file() {
        anyhow::bail!("找不到运行单元 {unit_name}；可先运行 mirador run {unit_name} 创建");
    }
    let stored = settings::load_stored_checked(&settings_path)?;
    let live = instance::find_live_run_unit(base_dir, unit_name);
    let fallback = live
        .as_ref()
        .map(|record| record.roots.clone())
        .unwrap_or_else(|| {
            crate::roots::default_root_set()
                .unwrap_or_else(|_| RootSet::single_default(base_dir.to_path_buf()))
        });
    let fallback_root = fallback
        .primary_path()
        .map(PathBuf::from)
        .unwrap_or_else(|| base_dir.to_path_buf());
    let default_cli = Cli::try_parse_from(["mirador"]).expect("built-in CLI defaults must parse");
    let defaults = EffectiveSettings::from_cli(&default_cli, &fallback_root);
    let mut effective = settings::effective_from_stored(&stored, &defaults);
    if stored
        .roots
        .as_ref()
        .and_then(settings::root_set_from_map)
        .is_none()
    {
        effective.roots = fallback;
    }
    effective.tls_cert = stored.tls_cert.as_ref().map(PathBuf::from);
    effective.tls_key = stored.tls_key.as_ref().map(PathBuf::from);
    let roots = effective.roots.clone();
    let max_preview_bytes =
        crate::cli::parse_size_for(&effective.max_preview, "--max-preview").unwrap_or(0);
    let export_max_bytes =
        crate::cli::parse_size_for(&effective.export_max_bytes, "--export-max-bytes").unwrap_or(0);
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
    let runtime = Arc::new(RuntimeSettings {
        snapshot: Arc::new(Mutex::new(RuntimeSnapshot {
            startup: effective.clone(),
            effective: effective.clone(),
            running: RunningState {
                roots: roots.clone(),
                main_port: live.as_ref().map(|record| record.main_port).unwrap_or(0),
            },
            listening_tls: false,
            default_root: live.and_then(|record| record.default_root),
        })),
        csrf: random_nonce(),
        settings_sessions: Arc::new(Mutex::new(HashMap::new())),
        restart: Arc::new(tokio::sync::Notify::new()),
        instance: runtime_ctx,
        save_lock: Arc::new(tokio::sync::Mutex::new(())),
    });
    let state = AppState::with_roots(roots, max_preview_bytes)
        .with_verbose(effective.verbose)
        .with_export_limits(
            export_max_bytes,
            effective.export_max_pages,
            effective.export_max_depth,
        )
        .with_limits(limits)
        .with_archive_max_depth(effective.archive_max_depth)
        .with_runtime(runtime.clone())
        .with_plugins(plugins);
    Ok((runtime, state))
}

/// Write the settings link + expiry into the ready file the launcher waits on.
pub(super) fn write_ready_file(
    ready_file: &Path,
    settings_origin: &str,
    generated: &settings_link::GeneratedLink,
) -> anyhow::Result<()> {
    let ready_text = format!(
        "设置页链接：{}\n有效期至：{}（{} 分钟内有效，可重复打开；保存并重启后失效）\n",
        settings_link::link_url(settings_origin, &generated.token),
        generated.expires_label,
        settings_link::LINK_TTL.as_secs() / 60
    );
    if let Some(parent) = ready_file.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    // The launcher polls this file and a concurrent reader must never observe
    // a truncated/empty link. Write a private temp file and rename it into
    // place so readers see either no file or the complete link.
    crate::fsutil::write_atomic(
        ready_file,
        ready_text.as_bytes(),
        crate::fsutil::WriteMode::Private,
        crate::fsutil::AtomicFallback::Memory,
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
pub(super) async fn settings_shutdown(
    restart: Arc<tokio::sync::Notify>,
    stop_path: PathBuf,
    expires_unix: u64,
) {
    settings_shutdown_loop(Some(restart), stop_path, expires_unix).await;
}

/// Global settings process shutdown: signal, stop file or link expiry only.
pub(super) async fn global_settings_shutdown(stop_path: PathBuf, expires_unix: u64) {
    settings_shutdown_loop(None, stop_path, expires_unix).await;
}

pub async fn run_settings_process(
    base_dir: PathBuf,
    unit_name: String,
    ready_file: PathBuf,
    host: String,
) -> anyhow::Result<()> {
    let key = instance::settings_unit_key(&unit_name);
    let lock_path = instance::settings_process_lock_path(&base_dir, &key);
    let _process_lock = SettingsProcessLock::acquire(&lock_path)?;
    let (runtime, state) = unit_settings_runtime(&base_dir, &unit_name)?;
    let output_host = net_addr::resolve_output_host(&host)?;
    let (listener, port) = bind_settings(&host)
        .await
        .ok_or_else(|| anyhow::anyhow!("无法绑定设置页端口"))?;
    let settings_origin = format!("http://{}", format_addr(&output_host, port));
    let link_path = runtime.instance.link_path();
    let generated = settings_link::generate_at_path(&link_path)?;
    let generated_hash = settings_link::load_active(&link_path).map(|record| record.hash);
    let stop_path = instance::settings_stop_path(&base_dir, &key);
    let ready_path = ready_file.clone();
    let live_code = instance::find_live_run_unit(&base_dir, &unit_name).map(|record| record.code);
    let mut cleanup =
        SettingsStartupCleanup::new(ready_file, stop_path.clone(), link_path, generated_hash);
    if let Some(code) = live_code {
        // Keep `instances` showing the settings-page address while the unit was
        // running when the page started; stopped pages have no runtime record.
        let _ = instance::update_runtime_settings_origin(
            &base_dir,
            &code,
            &settings_origin,
            Some(port),
        );
        cleanup = cleanup.with_origin(base_dir.clone(), code);
    }
    let _cleanup = cleanup;
    write_ready_file(&ready_path, &settings_origin, &generated)?;

    let app = settings_app(state);
    let shutdown = settings_shutdown(runtime.restart.clone(), stop_path, generated.expires_unix);
    let result = axum::serve(listener, app)
        .with_graceful_shutdown(shutdown)
        .await;
    result?;
    Ok(())
}

/// The settings origin is an on-demand, link-addressed process: bind the
/// requested host on an OS-assigned ephemeral port; the generated link carries
/// the actual port. `0.0.0.0` requires a concrete IPv4 in the link (see
/// [`net_addr::resolve_output_host`]).
pub(super) async fn bind_settings(host: &str) -> Option<(tokio::net::TcpListener, u16)> {
    let listener = tokio::net::TcpListener::bind(format_addr(host, 0))
        .await
        .ok()?;
    let port = listener.local_addr().ok()?.port();
    Some((listener, port))
}

/// Standalone settings origin. Only the settings page, its actions and the
/// embedded assets it needs are exposed here; the main origin has no settings
/// routes and cannot share DOM/script access with this origin.
pub fn settings_app(state: AppState) -> Router {
    let router = Router::new()
        .route(SETTINGS_PATH, get(settings_page).post(settings_save))
        .route(SETTINGS_LOCK_PATH, any(settings_lock))
        // TLS uploads are validated at 1 MB per file after the session check;
        // the extractor default would reject otherwise valid cert+key pairs.
        .layer(DefaultBodyLimit::disable());
    with_settings_assets(router)
        .fallback(settings_not_found)
        .with_state(state.clone())
        .layer(middleware::from_fn_with_state(state, log_request))
        .layer(CompressionLayer::new())
}

/// Shared 404 body for the settings origin (page routes and asset routes).
pub(crate) fn settings_not_found_response(is_head: bool) -> Response {
    plain_error(StatusCode::NOT_FOUND, "页面不存在", is_head)
}

pub(super) async fn settings_not_found(method: Method) -> Response {
    settings_not_found_response(method == Method::HEAD)
}

pub(super) fn settings_method_not_allowed() -> Response {
    plain_error(StatusCode::METHOD_NOT_ALLOWED, "Method Not Allowed", false)
}

pub(super) fn settings_cookie_name(runtime: &RuntimeSettings) -> String {
    let key = instance::short_hash(&format!("instance:{}", runtime.instance.code));
    format!("mirador_settings_session_{key}")
}

pub(super) fn session_cookie<'a>(
    runtime: &RuntimeSettings,
    headers: &'a HeaderMap,
) -> Option<&'a str> {
    let wanted = settings_cookie_name(runtime);
    let cookie = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in cookie.split(';') {
        let Some((name, value)) = part.trim().split_once('=') else {
            continue;
        };
        if name == wanted {
            return Some(value);
        }
    }
    None
}

pub(super) fn settings_session_state(
    runtime: &RuntimeSettings,
    headers: &HeaderMap,
) -> Option<(String, u64)> {
    let token = session_cookie(runtime, headers)?.to_string();
    let sessions = runtime.settings_sessions.lock().unwrap();
    let session = sessions.get(&token)?;
    let now = Instant::now();
    if session.expires <= now {
        return None;
    }
    let link_path = runtime.instance.link_path();
    let record = settings_link::load_active(&link_path)?;
    if record.hash != session.link_hash {
        return None;
    }
    let remaining = session.expires.saturating_duration_since(now);
    Some((
        token,
        u64::try_from(remaining.as_millis())
            .unwrap_or(u64::MAX)
            .max(1),
    ))
}

pub(super) fn origin_matches_host(origin: &str, host: &str) -> bool {
    let Some((_, rest)) = origin.split_once("://") else {
        return false;
    };
    let origin_host = rest.split('/').next().unwrap_or(rest);
    !host.is_empty() && origin_host.eq_ignore_ascii_case(host)
}
