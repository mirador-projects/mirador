//! Formatter child-process environment snapshot and application.
//!
//! Kept separate from formatter execution so the host and the identity probes
//! share one environment definition without depending on each other.

use std::ffi::{OsStr, OsString};

use tokio::process::Command;

use crate::domain::plugin::discovery::PluginHostEnv;

/// PATH/HOME/SystemRoot snapshot passed to system formatter children.
/// [`PluginHost::load_with_env`] and [`PluginHost::with_formatter_env`] fill
/// it from the explicit [`PluginHostEnv`]; a host composed without a snapshot
/// (`PluginHost::builtins`) passes no `PATH`/`HOME`/`SystemRoot` to children
/// and never reads the process environment.
#[derive(Debug, Clone, Default)]
pub(crate) struct FormatterProcessEnv {
    path: Option<OsString>,
    home: Option<OsString>,
    #[cfg_attr(not(windows), allow(dead_code))]
    system_root: Option<OsString>,
}

impl FormatterProcessEnv {
    pub(crate) fn from_plugin_env(env: &PluginHostEnv) -> Self {
        Self {
            path: env.path_value.clone(),
            home: env.home.clone(),
            system_root: env.system_root.clone(),
        }
    }
}

/// Configure the sandboxed environment for a formatter child process.
///
/// This is the single place that defines what a formatter child may see:
/// a cleared environment, the explicitly snapshotted `PATH`/`HOME`/
/// `SystemRoot` (never read from the process here), the fixed color/locale
/// overrides, and then the per-tool overrides from `tool_env`. System
/// formatter execution and identity probes both call this helper, so their
/// child environments cannot drift apart.
pub(crate) fn apply_formatter_env<I, K, V>(
    command: &mut Command,
    formatter_env: &FormatterProcessEnv,
    tool_env: I,
) where
    I: IntoIterator<Item = (K, V)>,
    K: AsRef<OsStr>,
    V: AsRef<OsStr>,
{
    command.env_clear();
    if let Some(path) = &formatter_env.path {
        command.env("PATH", path);
    }
    if let Some(home) = &formatter_env.home {
        command.env("HOME", home);
    }
    #[cfg(windows)]
    if let Some(root) = &formatter_env.system_root {
        command.env("SystemRoot", root);
    }
    command
        .env("NO_COLOR", "1")
        .env("TERM", "dumb")
        .env("CLICOLOR", "0");
    for (key, value) in tool_env {
        command.env(key, value);
    }
}
