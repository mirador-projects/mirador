//! Plugin host state: composed records/providers, formatter gate and provider
//! matching. Built-in plugin composition is injected from `composition::plugins`.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use tokio::sync::Semaphore;

use crate::core::limits::FormatLimits;
use crate::domain::plugin::discovery::{PluginHostEnv, SYSTEM_TOOLS};
use crate::domain::plugin::format_env::FormatterProcessEnv;
use crate::domain::plugin::types::{
    Context, FormatProvider, Plugin, PluginKind, PluginRecord, PluginStatus,
};

/// Runtime gate for system formatter processes: the concurrency semaphore and
/// stdout cap come from the effective `FormatLimits` (#207) and are shared by
/// every `/_format` request handled by this `PluginHost`.
pub(crate) struct FormatGate {
    pub(crate) slots: Arc<Semaphore>,
    pub(crate) output_limit: usize,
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
pub struct PluginHost {
    pub records: Vec<PluginRecord>,
    pub providers: Vec<FormatProvider>,
    pub capabilities: BTreeSet<String>,
    pub diagnostics: Vec<String>,
    pub plugin_dirs: Vec<PathBuf>,
    pub missing_system_tools: Vec<String>,
    pub(crate) format_gate: Arc<FormatGate>,
    pub(crate) formatter_env: Option<FormatterProcessEnv>,
}

impl PluginHost {
    /// Select the first matching provider: available external tools/plugins
    /// (system/PATH and manifests) first, then built-in Prettier fallbacks.
    pub fn format_provider(&self, path: &Path) -> Option<&FormatProvider> {
        self.format_providers(path).into_iter().next()
    }

    /// All matching providers in fallback order: external providers before
    /// built-in Prettier implementations; within each layer higher priority
    /// wins and registration order is preserved for equal priorities.
    pub fn format_providers(&self, path: &Path) -> Vec<&FormatProvider> {
        let mut matches: Vec<(usize, &FormatProvider)> = self
            .providers
            .iter()
            .enumerate()
            .filter(|(_, provider)| provider.matches(path))
            .collect();
        matches.sort_by(|(left_index, left), (right_index, right)| {
            // External providers sort before built-in Prettier (false < true);
            // within a layer higher priority wins, then registration order.
            left.is_builtin()
                .cmp(&right.is_builtin())
                .then_with(|| right.priority.cmp(&left.priority))
                .then_with(|| left_index.cmp(right_index))
        });
        matches.into_iter().map(|(_, provider)| provider).collect()
    }

    pub fn provider_by_id(&self, id: &str) -> Option<&FormatProvider> {
        self.providers.iter().find(|provider| provider.id == id)
    }
}
pub(crate) fn compose(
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
}
