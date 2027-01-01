//! Plugin host for core capabilities and optional formatter providers.
//!
//! Built-in site features (pages, islands, previews, exports) are compiled in
//! and always enabled; they are not plugin-switchable. This host composes the
//! read-only core capability records with formatter providers: built-in
//! Prettier, optional system tools from PATH, and external formatter manifests
//! under `plugins/`. Registrations are reversible effects and providers
//! declare capability dependencies (coeffects).

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::sync::Semaphore;

use crate::fsutil::{self, LockMode, WriteMode};
use crate::limits::FormatLimits;

pub const PLUGIN_API_VERSION: u32 = 1;

/// Runtime gate for system formatter processes: the concurrency semaphore and
/// stdout cap come from the effective `FormatLimits` (#207) and are shared by
/// every `/_format` request handled by this `PluginHost`.
struct FormatGate {
    slots: Arc<Semaphore>,
    output_limit: usize,
}

impl FormatGate {
    fn new(limits: FormatLimits) -> Self {
        Self {
            // Validation rejects 0; clamp defensively so a library caller
            // cannot deadlock the process-wide gate.
            slots: Arc::new(Semaphore::new(limits.max_concurrency.max(1))),
            output_limit: usize::try_from(limits.max_output_bytes).unwrap_or(usize::MAX),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PluginKind {
    Core,
    Builtin,
    External,
}

impl PluginKind {
    pub fn label(self) -> &'static str {
        match self {
            PluginKind::Core => "核心",
            PluginKind::Builtin => "内置扩展",
            PluginKind::External => "外部能力",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PluginStatus {
    Active,
    Disabled,
    Blocked,
    Unavailable,
    Failed,
}

impl PluginStatus {
    pub fn label(self) -> &'static str {
        match self {
            PluginStatus::Active => "已启用",
            PluginStatus::Disabled => "已禁用",
            PluginStatus::Blocked => "缺少依赖",
            PluginStatus::Unavailable => "不可用",
            PluginStatus::Failed => "初始化失败",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct PluginDescriptor {
    pub id: String,
    pub name: String,
    pub kind: PluginKind,
    pub requires: Vec<String>,
    pub provides: Vec<String>,
    pub description: String,
}

#[derive(Debug, Clone)]
pub enum FormatEngine {
    Prettier {
        parser: String,
        worker: &'static str,
    },
    System {
        program: PathBuf,
        args: Vec<String>,
        /// Extra argument sets tried after `args` when the primary invocation
        /// fails to parse the source (for example rustfmt edition fallback).
        fallback_args: Vec<Vec<String>>,
        /// Explicit environment overrides for the sandboxed process.
        env: Vec<(String, String)>,
        /// Fixed budget from an external manifest; `None` means a built-in
        /// system tool uses the scaled `system_formatter_timeout_ms` budget.
        timeout_ms: Option<u64>,
    },
}

impl FormatEngine {
    pub fn kind(&self) -> &'static str {
        match self {
            FormatEngine::Prettier { .. } => "prettier",
            FormatEngine::System { .. } => "system",
        }
    }

    pub fn prettier_parser(&self) -> Option<&str> {
        match self {
            FormatEngine::Prettier { parser, .. } => Some(parser),
            FormatEngine::System { .. } => None,
        }
    }

    pub fn prettier_worker(&self) -> Option<&'static str> {
        match self {
            FormatEngine::Prettier { worker, .. } => Some(worker),
            FormatEngine::System { .. } => None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct FormatProvider {
    pub id: String,
    pub plugin_id: String,
    pub label: String,
    pub extensions: Vec<String>,
    pub file_names: Vec<String>,
    pub engine: FormatEngine,
    /// Higher wins when multiple providers match the same file. PATH-probed
    /// native tools (300) take precedence over built-in Prettier (200), which
    /// in turn takes precedence over optional manifest plugins (100).
    pub priority: u16,
}

impl FormatProvider {
    pub fn matches(&self, path: &Path) -> bool {
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("");
        let ext = path
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("");
        self.file_names
            .iter()
            .any(|candidate| candidate.eq_ignore_ascii_case(name))
            || self
                .extensions
                .iter()
                .any(|candidate| candidate.eq_ignore_ascii_case(ext))
    }
}

/// Shared context that plugins contribute to. Every registration returns an
/// [`Effect`] whose `revert` removes exactly what it added.
#[derive(Debug, Clone, Default)]
pub struct Context {
    capabilities: BTreeSet<String>,
    pub format_providers: Vec<FormatProvider>,
    pub diagnostics: Vec<String>,
}

impl Context {
    pub fn with_core() -> Self {
        let mut context = Self::default();
        for capability in [
            "core.runtime",
            "routes",
            "assets",
            "page.shell",
            "page.actions",
            "page.islands",
        ] {
            context.capabilities.insert(capability.to_string());
        }
        context
    }

    pub fn has_capability(&self, capability: &str) -> bool {
        self.capabilities.contains(capability)
    }

    pub fn register_capability(&mut self, capability: &str) {
        self.capabilities.insert(capability.to_string());
    }

    pub fn register_format_provider(&mut self, provider: FormatProvider) -> Effect {
        let id = provider.id.clone();
        let plugin_id = provider.plugin_id.clone();
        self.format_providers.push(provider);
        self.capabilities.insert("format".to_string());
        self.capabilities.insert(format!("format:{plugin_id}"));
        Effect {
            provider_ids: vec![id],
        }
    }

    pub fn revert(&mut self, effect: Effect) {
        self.format_providers
            .retain(|provider| !effect.provider_ids.contains(&provider.id));
        if self.format_providers.is_empty() {
            self.capabilities.remove("format");
        }
        let live_plugins: BTreeSet<String> = self
            .format_providers
            .iter()
            .map(|provider| provider.plugin_id.clone())
            .collect();
        self.capabilities
            .retain(|capability| match capability.strip_prefix("format:") {
                Some(plugin_id) => live_plugins.contains(plugin_id),
                None => true,
            });
    }

    pub fn diagnose(&mut self, message: impl Into<String>) {
        self.diagnostics.push(message.into());
    }
}

#[derive(Debug, Default)]
pub struct Effect {
    provider_ids: Vec<String>,
}

impl Effect {
    pub fn empty() -> Self {
        Self::default()
    }

    pub fn is_empty(&self) -> bool {
        self.provider_ids.is_empty()
    }

    pub fn extend(&mut self, other: Effect) {
        self.provider_ids.extend(other.provider_ids);
    }
}

pub trait Plugin: Send + Sync {
    fn descriptor(&self) -> PluginDescriptor;

    /// Pre-activation capability check (executable present, files readable,
    /// etc.). A failure keeps the plugin unavailable without running
    /// activation.
    fn check(&self, _ctx: &Context) -> Result<(), String> {
        Ok(())
    }

    fn activate(&self, ctx: &mut Context) -> Result<Effect, String>;

    /// Resolved executable path for command-backed plugins once active.
    fn effective_path(&self) -> Option<PathBuf> {
        None
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct PluginRecord {
    pub descriptor: PluginDescriptor,
    pub status: PluginStatus,
    pub active: bool,
    pub reason: Option<String>,
    pub provider_ids: Vec<String>,
    pub effective_path: Option<PathBuf>,
}

pub struct PluginHost {
    pub records: Vec<PluginRecord>,
    pub providers: Vec<FormatProvider>,
    pub capabilities: BTreeSet<String>,
    pub diagnostics: Vec<String>,
    pub plugin_dirs: Vec<PathBuf>,
    pub missing_system_tools: Vec<String>,
    format_gate: Arc<FormatGate>,
    formatter_env: Option<FormatterProcessEnv>,
}

impl PluginHost {
    /// Select the highest-priority matching provider: system/PATH/manifest
    /// command providers and built-in Prettier candidates compete by priority.
    pub fn format_provider(&self, path: &Path) -> Option<&FormatProvider> {
        self.format_providers(path).into_iter().next()
    }

    /// All matching providers in fallback order: highest priority first, with
    /// registration order preserved for equal priorities.
    pub fn format_providers(&self, path: &Path) -> Vec<&FormatProvider> {
        let mut matches: Vec<(usize, &FormatProvider)> = self
            .providers
            .iter()
            .enumerate()
            .filter(|(_, provider)| provider.matches(path))
            .collect();
        matches.sort_by(|(left_index, left), (right_index, right)| {
            right
                .priority
                .cmp(&left.priority)
                .then_with(|| left_index.cmp(right_index))
        });
        matches.into_iter().map(|(_, provider)| provider).collect()
    }

    pub fn provider_by_id(&self, id: &str) -> Option<&FormatProvider> {
        self.providers.iter().find(|provider| provider.id == id)
    }
}

pub(crate) fn descriptor(
    id: &str,
    name: &str,
    kind: PluginKind,
    requires: &[&str],
    provides: &[&str],
    description: &str,
) -> PluginDescriptor {
    PluginDescriptor {
        id: id.to_string(),
        name: name.to_string(),
        kind,
        requires: requires.iter().map(|value| value.to_string()).collect(),
        provides: provides.iter().map(|value| value.to_string()).collect(),
        description: description.to_string(),
    }
}

fn compose(
    plugins: Vec<Box<dyn Plugin>>,
    plugin_dirs: Vec<PathBuf>,
    missing_system_tools: Vec<String>,
    initial_diagnostics: Vec<String>,
    overrides: &BTreeMap<String, bool>,
) -> PluginHost {
    let mut ctx = Context::with_core();
    ctx.diagnostics.extend(initial_diagnostics);
    let mut records = Vec::new();
    for plugin in plugins {
        let descriptor = plugin.descriptor();
        let override_value = overrides.get(&descriptor.id).copied();
        if descriptor.kind == PluginKind::Core {
            if override_value == Some(false) {
                ctx.diagnose(format!("核心插件 {} 不可关闭，已忽略配置", descriptor.id));
            }
        } else if override_value == Some(false) {
            records.push(PluginRecord {
                descriptor,
                status: PluginStatus::Disabled,
                active: false,
                reason: Some("插件配置中已关闭".to_string()),
                provider_ids: Vec::new(),
                effective_path: None,
            });
            continue;
        }
        let missing: Vec<String> = descriptor
            .requires
            .iter()
            .filter(|capability| !ctx.has_capability(capability))
            .cloned()
            .collect();
        if !missing.is_empty() {
            records.push(PluginRecord {
                descriptor,
                status: PluginStatus::Blocked,
                active: false,
                reason: Some(format!("缺少依赖: {}", missing.join(", "))),
                provider_ids: Vec::new(),
                effective_path: None,
            });
            continue;
        }
        if let Err(error) = plugin.check(&ctx) {
            records.push(PluginRecord {
                descriptor,
                status: PluginStatus::Unavailable,
                active: false,
                reason: Some(error),
                provider_ids: Vec::new(),
                effective_path: None,
            });
            continue;
        }
        let snapshot = ctx.clone();
        let before: Vec<String> = ctx
            .format_providers
            .iter()
            .map(|provider| provider.id.clone())
            .collect();
        match plugin.activate(&mut ctx) {
            Ok(_) => {
                let provider_ids: Vec<String> = ctx
                    .format_providers
                    .iter()
                    .filter(|provider| !before.contains(&provider.id))
                    .map(|provider| provider.id.clone())
                    .collect();
                records.push(PluginRecord {
                    descriptor,
                    status: PluginStatus::Active,
                    active: true,
                    reason: None,
                    provider_ids,
                    effective_path: plugin.effective_path(),
                });
            }
            Err(error) => {
                // Failed activation must leave no partial registrations behind.
                ctx = snapshot;
                records.push(PluginRecord {
                    descriptor,
                    status: PluginStatus::Failed,
                    active: false,
                    reason: Some(error),
                    provider_ids: Vec::new(),
                    effective_path: None,
                });
            }
        }
    }
    PluginHost {
        records,
        providers: ctx.format_providers,
        capabilities: ctx.capabilities,
        diagnostics: ctx.diagnostics,
        plugin_dirs,
        missing_system_tools,
        format_gate: Arc::new(FormatGate::new(FormatLimits::default())),
        formatter_env: None,
    }
}

impl PluginHost {
    /// Apply the effective formatter limits. The host is built once per
    /// process, so the gate (semaphore + output cap) is fixed for that run.
    pub fn with_format_limits(mut self, limits: FormatLimits) -> Self {
        self.format_gate = Arc::new(FormatGate::new(limits));
        self
    }

    /// Attach an explicit formatter process-environment snapshot to an already
    /// composed host (for example [`PluginHost::builtins`] in tests). Plugin
    /// discovery and records are unaffected; only the `PATH`/`HOME`/
    /// `SystemRoot` passed to system formatter children use this snapshot.
    pub fn with_formatter_env(mut self, env: &PluginHostEnv) -> Self {
        self.formatter_env = Some(FormatterProcessEnv::from_plugin_env(env));
        self
    }

    /// Command + display label for each editable system formatter path.
    pub fn formatter_tool_commands() -> Vec<(&'static str, &'static str)> {
        let mut out: Vec<(&'static str, &'static str)> = Vec::new();
        for spec in SYSTEM_TOOLS {
            if !out.iter().any(|(command, _)| *command == spec.command) {
                out.push((spec.command, spec.label));
            }
        }
        out
    }

    /// Built-in composition used by unit tests and library callers; includes
    /// Prettier, never probes the host machine or reads plugin directories. The
    /// formatter environment snapshot stays unset and empty: formatter
    /// execution reads no process environment. Attach an explicit snapshot
    /// with [`PluginHost::with_formatter_env`] when a host needs `PATH`/`HOME`
    /// for system formatter children.
    pub fn builtins() -> Self {
        let plugins = crate::plugins::builtin_plugins();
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
        let mut plugins = crate::plugins::builtin_plugins();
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
                let path = Path::new(raw.trim());
                if path.is_absolute() {
                    executable_path(path)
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
        let mut host = compose(plugins, dirs, missing_system_tools, diagnostics, overrides);
        host.formatter_env = Some(FormatterProcessEnv::from_plugin_env(env));
        host
    }
}

mod config;
mod discovery;
mod format;
mod identity;
pub use config::{
    PluginConfigError, PreparedPluginConfigUpdate, format_max_upload_limit,
    format_max_upload_limit_in, load_plugin_config, load_plugin_config_in, plugin_config_revision,
    plugin_config_revision_in, prepare_plugin_config_update, prepare_plugin_config_update_in,
    update_plugin_config, update_plugin_config_in,
};
use discovery::*;
pub use discovery::{PluginHostEnv, is_supported_system_tool};
use format::FormatterProcessEnv;
pub use format::{FormatFailure, execute_format_provider, system_formatter_timeout_ms};
pub use identity::{
    formatter_probe_marker, verify_formatter_identity, verify_formatter_identity_with_env,
};
