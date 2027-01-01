//! Shared harness for the plugins unit tests.
//!
//! Every test builds an explicit [`PluginHostEnv`] from a temporary
//! [`ControlEnv`]; no test reads or mutates the process environment. Shell
//! script helpers are Unix-only; the portable provider/record contracts keep
//! compiling on Windows through the remaining helpers.

use std::collections::BTreeMap;
#[cfg(unix)]
use std::ffi::{OsStr, OsString};
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
#[cfg(unix)]
use std::time::Duration;

use mirador::test_support::plugin::{
    FormatEngine, FormatProvider, PluginHost, PluginHostEnv, PluginRecord,
};

#[cfg(unix)]
pub(crate) fn write_script(dir: &Path, name: &str, body: &str) -> PathBuf {
    let path = dir.join(name);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(&path, body).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    path
}

#[cfg(unix)]
pub(crate) fn write_plain(path: &Path, body: &str) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(path, body).unwrap();
}

#[cfg(unix)]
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

/// Temporary fixture for one test: config directory, fake `PATH` directory and
/// `HOME` directory.
///
/// The fixture only lays out paths; [`ControlEnv::host_env`] injects them into
/// the production host explicitly. Nothing reads or mutates the process
/// environment.
pub(crate) struct ControlEnv {
    _tmp: tempfile::TempDir,
    pub(crate) config: PathBuf,
    pub(crate) bin: PathBuf,
    pub(crate) home: PathBuf,
}

impl ControlEnv {
    pub(crate) fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let config = tmp.path().join("config");
        let bin = tmp.path().join("bin");
        let home = tmp.path().join("home");
        for dir in [&config, &bin, &home] {
            std::fs::create_dir_all(dir).unwrap();
        }
        // Canonicalize so path assertions survive symlinked temp roots (on
        // macOS /var -> /private/var).
        let config = std::fs::canonicalize(&config).unwrap();
        let bin = std::fs::canonicalize(&bin).unwrap();
        let home = std::fs::canonicalize(&home).unwrap();
        Self {
            _tmp: tmp,
            config,
            bin,
            home,
        }
    }

    /// Root temp directory for throwaway scripts and markers.
    #[cfg(unix)]
    pub(crate) fn root(&self) -> &Path {
        self._tmp.path()
    }

    /// Explicit host environment: config directory, fake `PATH`, temp `HOME`,
    /// and no executable-adjacent plugin directory unless a test adds one.
    pub(crate) fn host_env(&self) -> PluginHostEnv {
        PluginHostEnv::default()
            .with_config_dir(&self.config)
            .with_path_dirs([&self.bin])
            .with_home(&self.home)
            .without_exe_plugin_dir()
    }

    #[cfg(unix)]
    pub(crate) fn plugins_dir(&self) -> PathBuf {
        self.config.join("plugins")
    }
}

#[cfg(unix)]
pub(crate) fn script(body: &str) -> String {
    format!("#!/bin/sh\n{body}\n")
}

pub(crate) fn overrides(pairs: &[(&str, bool)]) -> BTreeMap<String, bool> {
    pairs
        .iter()
        .map(|(id, value)| ((*id).to_string(), *value))
        .collect()
}

pub(crate) fn record<'a>(host: &'a PluginHost, id: &str) -> &'a PluginRecord {
    host.records
        .iter()
        .find(|record| record.descriptor.id == id)
        .unwrap_or_else(|| panic!("missing plugin record {id}"))
}

pub(crate) fn provider(
    id: &str,
    plugin_id: &str,
    extensions: &[&str],
    priority: u16,
) -> FormatProvider {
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

#[allow(clippy::too_many_arguments)]
pub(crate) fn sys_provider(
    id: &str,
    plugin_id: &str,
    extensions: &[&str],
    program: &Path,
    args: &[&str],
    fallback_args: &[&[&str]],
    env: &[(&str, &str)],
    timeout_ms: u64,
    priority: u16,
) -> FormatProvider {
    FormatProvider {
        id: id.to_string(),
        plugin_id: plugin_id.to_string(),
        label: id.to_string(),
        extensions: extensions.iter().map(|ext| ext.to_string()).collect(),
        file_names: Vec::new(),
        engine: FormatEngine::System {
            program: program.to_path_buf(),
            args: args.iter().map(|arg| arg.to_string()).collect(),
            fallback_args: fallback_args
                .iter()
                .map(|set| set.iter().map(|arg| arg.to_string()).collect())
                .collect(),
            env: env
                .iter()
                .map(|(key, value)| (key.to_string(), value.to_string()))
                .collect(),
            timeout_ms: Some(timeout_ms),
        },
        priority,
    }
}

pub(crate) fn prettier_provider(
    id: &str,
    plugin_id: &str,
    extensions: &[&str],
    priority: u16,
) -> FormatProvider {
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

pub(crate) fn chain(host: &PluginHost, path: &str) -> Vec<String> {
    host.format_providers(Path::new(path))
        .into_iter()
        .map(|provider| provider.id.clone())
        .collect()
}

#[cfg(unix)]
pub(crate) fn script_provider(
    dir: &Path,
    name: &str,
    body: &str,
    timeout_ms: u64,
) -> FormatProvider {
    let program = write_script(dir, name, &script(body));
    sys_provider(
        "test-provider",
        "test-plugin",
        &["txt"],
        &program,
        &[],
        &[],
        &[],
        timeout_ms,
        1,
    )
}

/// Built-in host carrying the fixture's explicit formatter environment
/// snapshot; formatter children never fall back to the process environment.
pub(crate) fn default_host(env: &ControlEnv) -> PluginHost {
    PluginHost::builtins().with_formatter_env(&env.host_env())
}

#[cfg(unix)]
pub(crate) async fn wait_file(path: &Path) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while !path.exists() {
        assert!(
            tokio::time::Instant::now() < deadline,
            "timed out waiting for {path:?}"
        );
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

/// Assert the formatter child saw exactly the expected `HOME` value.
///
/// Tests pass the explicit home injected through [`PluginHostEnv`] (or `None`
/// to require an empty `HOME`); the process environment is never consulted.
#[cfg(unix)]
pub(crate) fn assert_child_home(output: &str, expected: Option<&OsStr>) {
    let home = output
        .lines()
        .find_map(|line| line.strip_prefix("HOME:"))
        .unwrap_or_else(|| panic!("formatter output missing HOME line: {output}"));
    match expected {
        Some(expected) => assert_eq!(
            OsString::from(home),
            expected.to_os_string(),
            "child HOME must equal the injected HOME: {output}"
        ),
        None => assert!(
            home.is_empty(),
            "no HOME was injected, so the child must see an empty HOME, got {home:?}: {output}"
        ),
    }
}
