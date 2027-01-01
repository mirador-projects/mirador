//! PLG-01..04: plugin host composition, built-in contributions, system tools,
//! external manifests, plugin switches and settings-page contracts.
//!
//! Shared harness lives in `common.rs`. All system tools are supplied as
//! throwaway scripts in a temp PATH; nothing here depends on optional
//! formatters installed on the host machine.

use std::collections::BTreeMap;
use std::path::Path;
#[cfg(unix)]
use std::path::PathBuf;

use mirador::test_support::plugin::{
    Context, Effect, FormatEngine, Plugin, PluginDescriptor, PluginHost, PluginHostEnv, PluginKind,
    PluginStatus, is_supported_system_tool,
};
#[cfg(unix)]
use mirador::test_support::plugin::{FormatProvider, execute_format_provider};

use crate::common::*;

/// Descriptor for a small custom [`Plugin`] used with
/// [`PluginHost::compose_for_test`] to exercise the composition state machine
/// (dependency gating, blocked/failed branches and rollback).
pub(crate) fn test_descriptor(
    id: &str,
    kind: PluginKind,
    requires: &[&str],
    provides: &[&str],
) -> PluginDescriptor {
    PluginDescriptor {
        id: id.to_string(),
        name: id.to_string(),
        kind,
        requires: requires.iter().map(|value| value.to_string()).collect(),
        provides: provides.iter().map(|value| value.to_string()).collect(),
        description: format!("{id} test plugin"),
    }
}

/// Minimal custom plugin for the composition seam tests. Only `descriptor` and
/// `activate` are exercised; `check` uses the trait default.
type TestActivate = Box<dyn Fn(&mut Context) -> Result<Effect, String> + Send + Sync>;

pub(crate) struct TestPlugin {
    descriptor: PluginDescriptor,
    activate: TestActivate,
}

impl TestPlugin {
    pub(crate) fn new(
        descriptor: PluginDescriptor,
        activate: impl Fn(&mut Context) -> Result<Effect, String> + Send + Sync + 'static,
    ) -> Self {
        Self {
            descriptor,
            activate: Box::new(activate),
        }
    }

    pub(crate) fn noop(descriptor: PluginDescriptor) -> Self {
        Self::new(descriptor, |_| Ok(Effect::empty()))
    }
}

impl Plugin for TestPlugin {
    fn descriptor(&self) -> PluginDescriptor {
        self.descriptor.clone()
    }

    fn activate(&self, ctx: &mut Context) -> Result<Effect, String> {
        (self.activate)(ctx)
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
