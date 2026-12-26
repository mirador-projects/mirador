//! PLG-01..04: plugin host composition, built-in contributions, system tools,
//! external manifests, plugin switches and settings-page contracts.
//!
//! All system tools are supplied as throwaway scripts in a temp PATH; nothing
//! here depends on optional formatters installed on the host machine.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use mirador::plugin::{
    ActionKind, AssetKind, Context, Effect, FormatEngine, FormatProvider, IslandKind, PluginHost,
    PluginKind, PluginRecord, PluginStatus, PreviewKind, ServiceKind, execute_format_provider,
    is_supported_system_tool,
};

pub(crate) static ENV_LOCK: Mutex<()> = Mutex::new(());

/// Serialize tests that touch process environment or spawn formatter children.
pub(crate) fn lock_env() -> MutexGuard<'static, ()> {
    ENV_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Restores the process environment when dropped. Callers hold [`ENV_LOCK`].
pub(crate) struct EnvScope {
    saved: Vec<(String, Option<OsString>)>,
}

impl EnvScope {
    pub(crate) fn set(vars: &[(&str, &str)]) -> Self {
        let mut saved = Vec::new();
        for (key, value) in vars {
            saved.push(((*key).to_string(), std::env::var_os(key)));
            // SAFETY: every test that mutates or reads formatter process env
            // holds ENV_LOCK for the full duration of the mutation.
            unsafe { std::env::set_var(key, value) };
        }
        Self { saved }
    }
}

impl Drop for EnvScope {
    fn drop(&mut self) {
        for (key, value) in self.saved.drain(..) {
            // SAFETY: same serialization guarantee as in `set`.
            unsafe {
                match value {
                    Some(value) => std::env::set_var(&key, value),
                    None => std::env::remove_var(&key),
                }
            }
        }
    }
}

pub(crate) fn write_script(dir: &Path, name: &str, body: &str) -> PathBuf {
    let path = dir.join(name);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(&path, body).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    path
}

pub(crate) fn write_plain(path: &Path, body: &str) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(path, body).unwrap();
}

pub(crate) fn write_manifest(path: &Path, id: &str, extensions: &[&str], command: &str) {
    let list = extensions
        .iter()
        .map(|ext| format!("\"{ext}\""))
        .collect::<Vec<_>>()
        .join(", ");
    write_plain(
        path,
        &format!(
            "api_version = 1\nid = \"{id}\"\nextensions = [{list}]\ncommand = \"{command}\"\n"
        ),
    );
}

/// Temp config directory + empty fake-bin directory with controlled PATH.
pub(crate) struct ControlEnv {
    pub(crate) _tmp: tempfile::TempDir,
    pub(crate) config: PathBuf,
    pub(crate) bin: PathBuf,
}

impl ControlEnv {
    /// Caller holds [`ENV_LOCK`]; installs MIRADOR_CONFIG_DIR and PATH.
    pub(crate) fn new() -> (Self, EnvScope) {
        let tmp = tempfile::tempdir().unwrap();
        let config = tmp.path().join("config");
        let bin = tmp.path().join("bin");
        std::fs::create_dir_all(&config).unwrap();
        std::fs::create_dir_all(&bin).unwrap();
        // `settings::config_dir()` canonicalizes an existing directory (on
        // macOS /var -> /private/var), so tests must compare canonical paths.
        let config = std::fs::canonicalize(&config).unwrap();
        let bin = std::fs::canonicalize(&bin).unwrap();
        let scope = EnvScope::set(&[
            ("MIRADOR_CONFIG_DIR", config.to_str().unwrap()),
            ("PATH", bin.to_str().unwrap()),
        ]);
        (
            Self {
                _tmp: tmp,
                config,
                bin,
            },
            scope,
        )
    }

    pub(crate) fn plugins_dir(&self) -> PathBuf {
        self.config.join("plugins")
    }
}

fn overrides(pairs: &[(&str, bool)]) -> BTreeMap<String, bool> {
    pairs
        .iter()
        .map(|(id, value)| ((*id).to_string(), *value))
        .collect()
}

fn record<'a>(host: &'a PluginHost, id: &str) -> &'a PluginRecord {
    host.records
        .iter()
        .find(|record| record.descriptor.id == id)
        .unwrap_or_else(|| panic!("missing plugin record {id}"))
}

fn script(body: &str) -> String {
    format!("#!/bin/sh\n{body}\n")
}

fn provider(id: &str, plugin_id: &str, extensions: &[&str], priority: u16) -> FormatProvider {
    FormatProvider {
        id: id.to_string(),
        plugin_id: plugin_id.to_string(),
        label: id.to_string(),
        extensions: extensions.iter().map(|ext| ext.to_string()).collect(),
        file_names: Vec::new(),
        engine: FormatEngine::Prettier {
            parser: "json".to_string(),
            worker: "core",
        },
        priority,
    }
}

#[path = "host/plg_01_host_composition_effects_state.rs"]
mod plg_01_host_composition_effects_state;
#[path = "host/plg_02_builtin_contributions_fallbacks.rs"]
mod plg_02_builtin_contributions_fallbacks;
#[path = "host/plg_03_system_tools_manifests_dirs.rs"]
mod plg_03_system_tools_manifests_dirs;
#[path = "host/plg_04_switches_scope_cards.rs"]
mod plg_04_switches_scope_cards;
