//! Test-only plugin host helper for "no formatter providers" states.
//!
//! Built-in site features are compiled in and always enabled; the only
//! switchable plugins are optional formatters. [`formatters_disabled`] builds
//! the real loader composition over an empty host environment (no shared
//! `plugins.toml`, no `PATH` tools, no external manifests) with both built-in
//! Prettier plugins switched off. The returned host keeps the six core
//! capability records active and registers no format provider.
//!
//! Use it in server rendering/routing tests that assert built-in page features
//! are independent of formatter switches. Plugin host composition and
//! diagnostics belong to the real `PluginHost::load` tests instead.

use std::collections::BTreeMap;

use mirador::test_support::plugin::{PluginHost, PluginHostEnv, PluginKind, PluginStatus};

/// Built-in host with every optional formatter switched off.
///
/// The environment is explicit and empty: nothing reads the process
/// environment, the shared config directory or executable-adjacent manifests.
pub fn formatters_disabled() -> PluginHost {
    let overrides = BTreeMap::from([
        ("format-prettier".to_string(), false),
        ("format-prettier-java".to_string(), false),
    ]);
    let host = PluginHost::load_with_env(&PluginHostEnv::default(), &overrides);
    assert!(
        host.providers.is_empty(),
        "no formatter provider may remain active: {:?}",
        host.providers
            .iter()
            .map(|provider| provider.id.as_str())
            .collect::<Vec<_>>()
    );
    for record in &host.records {
        if record.descriptor.kind == PluginKind::Core {
            assert_eq!(
                record.status,
                PluginStatus::Active,
                "core record {} must stay active",
                record.descriptor.id
            );
        }
    }
    host
}
