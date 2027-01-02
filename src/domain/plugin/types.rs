//! Plugin API types: descriptors, providers, records, capability context and
//! the `Plugin` trait. Pure data and behavior; no host composition here.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use serde::Serialize;

pub const PLUGIN_API_VERSION: u32 = 1;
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
    /// Higher wins within the same layer when multiple providers match the
    /// same file. External providers (PATH tools 300, manifest plugins 100)
    /// are tried before built-in Prettier implementations (200); see
    /// `PluginHost::format_providers`.
    pub priority: u16,
}

impl FormatProvider {
    /// Built-in Prettier implementations form the fallback layer; every other
    /// provider (PATH tools and external manifests) is external and sorts first.
    pub fn is_builtin(&self) -> bool {
        matches!(self.engine, FormatEngine::Prettier { .. })
    }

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
    pub(crate) capabilities: BTreeSet<String>,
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
