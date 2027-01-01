//! Built-in plugin composition: core capability records, built-in Prettier
//! providers, PATH system tools and external formatter manifests.
//!
//! Kept in the composition layer so `domain::plugin` depends only on its own
//! leaf modules and `domain::plugins` only on `plugin::types`.

use std::collections::BTreeMap;
use std::path::Path;

use crate::domain::plugin::config::load_plugin_config_in;
use crate::domain::plugin::discovery::{
    PluginHostEnv, SYSTEM_TOOLS, SystemToolPlugin, SystemToolProvider, SystemToolSpec,
    executable_path, load_manifest_plugins, plugin_dirs_from, resolve_program_in, tool_env,
    tool_fallback_args,
};
use crate::domain::plugin::host::{PluginHost, compose};
use crate::domain::plugin::types::Plugin;

impl PluginHost {
    /// Built-in composition used by unit tests and library callers; includes
    /// Prettier, never probes the host machine or reads plugin directories. The
    /// formatter environment snapshot stays unset and empty: formatter
    /// execution reads no process environment. Attach an explicit snapshot
    /// with [`PluginHost::with_formatter_env`] when a host needs `PATH`/`HOME`
    /// for system formatter children.
    pub fn builtins() -> Self {
        let plugins = crate::domain::plugins::builtin_plugins();
        compose(
            plugins,
            Vec::new(),
            Vec::new(),
            Vec::new(),
            &BTreeMap::new(),
        )
    }

    /// Narrow test seam for the composition state machine.
    ///
    /// Runs the production `compose` logic (dependency check, `check()`,
    /// `activate()` and snapshot rollback) over an explicit plugin list and
    /// override map, without probing the host machine or reading config/plugin
    /// directories. Production code never calls this; it exists so unit tests
    /// can exercise the defensive `Blocked`/`Failed` branches with small custom
    /// [`Plugin`] implementations that the built-in composition cannot reach.
    /// It is not part of the supported public API and may change with the
    /// internal composition contract.
    #[doc(hidden)]
    pub fn compose_for_test(
        plugins: Vec<Box<dyn Plugin>>,
        overrides: &BTreeMap<String, bool>,
    ) -> Self {
        compose(plugins, Vec::new(), Vec::new(), Vec::new(), overrides)
    }

    /// Full startup composition for the binary: built-ins + optional system
    /// tools in PATH + external manifests from `plugins/` directories.
    /// Snapshots the current process environment once and delegates to
    /// [`PluginHost::load_with_env`].
    pub fn load(overrides: &BTreeMap<String, bool>) -> Self {
        Self::load_with_env(&PluginHostEnv::from_process(), overrides)
    }

    /// Compose from an explicit [`PluginHostEnv`]: `config_dir` supplies
    /// `plugins.toml` and `plugins/`, `path_dirs` resolves system tools and
    /// manifest commands, and `exe_plugin_dir`/`config_dir` supply manifest
    /// directories. The same environment's `PATH`/`HOME`/`SystemRoot` snapshot
    /// is retained for formatter children; the process environment is not read.
    pub fn load_with_env(env: &PluginHostEnv, overrides: &BTreeMap<String, bool>) -> Self {
        let mut plugins = crate::domain::plugins::builtin_plugins();
        let mut missing_system_tools = Vec::new();
        let (plugin_config, config_diagnostics) = load_plugin_config_in(env.config_dir.as_deref());
        let mut grouped: Vec<(&'static str, Vec<&'static SystemToolSpec>)> = Vec::new();
        for spec in SYSTEM_TOOLS {
            if let Some(group) = grouped
                .iter_mut()
                .find(|(command, _)| *command == spec.command)
            {
                group.1.push(spec);
            } else {
                grouped.push((spec.command, vec![spec]));
            }
        }
        for (command, specs) in grouped {
            let description = specs
                .iter()
                .map(|spec| spec.description)
                .filter(|text| !text.is_empty())
                .collect::<Vec<_>>()
                .join("；");
            // 1) explicit path from settings, 2) PATH lookup, 3) built-in fallback
            let configured_program = plugin_config.formatter_paths.get(command).and_then(|raw| {
                if crate::core::path_policy::is_server_absolute_path(raw) {
                    executable_path(Path::new(raw.trim()))
                } else {
                    None
                }
            });
            let program =
                configured_program.or_else(|| resolve_program_in(command, &env.path_dirs));
            if program.is_none() && !missing_system_tools.iter().any(|tool| tool == command) {
                missing_system_tools.push(command.to_string());
            }
            let providers = specs
                .into_iter()
                .map(|spec| SystemToolProvider {
                    id: spec.tool,
                    label: spec.label,
                    extensions: spec.extensions.iter().map(|ext| ext.to_string()).collect(),
                    args: spec.args.iter().map(|arg| arg.to_string()).collect(),
                    fallback_args: tool_fallback_args(spec.tool)
                        .iter()
                        .map(|set| set.iter().map(|arg| arg.to_string()).collect())
                        .collect(),
                    env: tool_env(spec.tool)
                        .iter()
                        .map(|(key, value)| (key.to_string(), value.to_string()))
                        .collect(),
                })
                .collect();
            plugins.push(Box::new(SystemToolPlugin {
                command,
                description,
                providers,
                program,
            }) as Box<dyn Plugin>);
        }
        let dirs = plugin_dirs_from(env.exe_plugin_dir.as_deref(), env.config_dir.as_deref());
        let (manifest_plugins, mut diagnostics) = load_manifest_plugins(&dirs, &env.path_dirs);
        diagnostics.extend(config_diagnostics);
        plugins.extend(manifest_plugins);
        compose(plugins, dirs, missing_system_tools, diagnostics, overrides).with_formatter_env(env)
    }
}
