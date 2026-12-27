//! Test-only plugin host helper: built-ins minus a dependency-closed set.
//!
//! [`builtins_without`] starts from [`PluginHost::builtins`], which composes
//! the built-in plugins without probing PATH, reading plugin directories or
//! loading `plugins.toml`. It then removes the named built-in extensions
//! together with every built-in that requires a capability those extensions
//! provide, mirroring the real loader's block rule:
//!
//! - `ext-export` is blocked when `ext-markdown` (`ext.markdown`) or
//!   `ext-html` (`ext.html`) is disabled;
//! - `ext-highlight` is blocked when `ext-source` (`ext.source`) is disabled;
//! - the remaining built-ins only require core capabilities, so disabling one
//!   of them does not affect the others.
//!
//! Only contributions (`providers`, `previews`, `actions`, `islands`, `assets`,
//! `services`) and the matching `records` are filtered. Core plugins can never
//! be disabled, matching `PluginHost::load`. Capabilities, diagnostics, record
//! statuses, system formatter probes and external manifest plugins are
//! deliberately not emulated.
//!
//! Use this helper only in server rendering/routing tests that need a built-in
//! switched off. Do not use it for plugin host composition or diagnostics
//! assertions; those belong to the real `PluginHost::load` tests.

use std::collections::BTreeSet;

use mirador::plugin::{PluginHost, PluginKind};

/// Built-in host with `disabled` built-in plugins and their dependents removed.
///
/// `disabled` names built-in extension ids (for example `ext-media`). Core
/// plugin ids and unknown ids are ignored, just as `PluginHost::load` cannot
/// disable core plugins and only knows its own built-ins.
pub fn builtins_without(disabled: &[&str]) -> PluginHost {
    let mut host = PluginHost::builtins();
    let mut removed: BTreeSet<String> = host
        .records
        .iter()
        .filter(|record| record.descriptor.kind != PluginKind::Core)
        .filter(|record| disabled.contains(&record.descriptor.id.as_str()))
        .map(|record| record.descriptor.id.clone())
        .collect();

    // Block anything whose required capability is no longer provided by a
    // surviving active built-in, repeating until no new plugin is blocked.
    loop {
        let mut blocked = Vec::new();
        for record in &host.records {
            let descriptor = &record.descriptor;
            if descriptor.kind == PluginKind::Core || removed.contains(&descriptor.id) {
                continue;
            }
            let missing_dependency = descriptor.requires.iter().any(|capability| {
                !host.records.iter().any(|provider| {
                    provider.active
                        && !removed.contains(&provider.descriptor.id)
                        && provider.descriptor.provides.contains(capability)
                })
            });
            if missing_dependency {
                blocked.push(descriptor.id.clone());
            }
        }
        if blocked.is_empty() {
            break;
        }
        removed.extend(blocked);
    }

    let keep = |plugin_id: &str| !removed.contains(plugin_id);
    host.providers.retain(|provider| keep(&provider.plugin_id));
    host.previews.retain(|preview| keep(&preview.plugin_id));
    host.actions.retain(|action| keep(&action.plugin_id));
    host.islands.retain(|island| keep(&island.plugin_id));
    host.assets.retain(|asset| keep(&asset.plugin_id));
    host.services.retain(|service| keep(&service.plugin_id));
    host.records.retain(|record| keep(&record.descriptor.id));
    host
}
