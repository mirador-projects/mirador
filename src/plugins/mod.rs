//! Core capability records and formatter plugins.
//!
//! Built-in site features are compiled into their own server/frontend modules
//! and are always enabled; they are not plugin-switchable. The only pluggable
//! providers are optional formatters: built-in Prettier, system tools found on
//! PATH, and external formatter manifests under `plugins/`. Core records stay
//! read-only and provide the capabilities formatter providers depend on.

mod core;
pub(crate) mod format;

pub(crate) use crate::plugin::descriptor;
use crate::plugin::{Context, Effect, Plugin, PluginDescriptor};

/// Read-only core capability record (always active, never user-disableable).
pub(crate) struct CorePlugin {
    descriptor: PluginDescriptor,
}

impl Plugin for CorePlugin {
    fn descriptor(&self) -> PluginDescriptor {
        self.descriptor.clone()
    }

    fn activate(&self, ctx: &mut Context) -> Result<Effect, String> {
        for capability in &self.descriptor.provides {
            ctx.register_capability(capability);
        }
        Ok(Effect::empty())
    }
}

pub(crate) fn builtin_plugin(descriptor: PluginDescriptor) -> Box<dyn Plugin> {
    Box::new(CorePlugin { descriptor })
}

pub(crate) fn builtin_plugins() -> Vec<Box<dyn Plugin>> {
    let mut plugins = core::plugins();
    plugins.extend(format::plugins());
    plugins
}
