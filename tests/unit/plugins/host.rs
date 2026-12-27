//! PLG-01..04: plugin host composition, built-in contributions, system tools,
//! external manifests, plugin switches and settings-page contracts.
//!
//! Shared harness lives in `common.rs`. All system tools are supplied as
//! throwaway scripts in a temp PATH; nothing here depends on optional
//! formatters installed on the host machine.

use std::collections::BTreeMap;
#[cfg(unix)]
use std::path::{Path, PathBuf};

use mirador::plugin::{
    ActionKind, AssetKind, Context, Effect, IslandKind, PluginHost, PluginKind, PluginStatus,
    PreviewKind, ServiceKind, is_supported_system_tool,
};
#[cfg(unix)]
use mirador::plugin::{FormatEngine, FormatProvider, execute_format_provider};

use crate::common::*;

#[path = "host/plg_01_host_composition_effects_state.rs"]
mod plg_01_host_composition_effects_state;
#[path = "host/plg_02_builtin_contributions_fallbacks.rs"]
mod plg_02_builtin_contributions_fallbacks;
#[path = "host/plg_03_system_tools_manifests_dirs.rs"]
mod plg_03_system_tools_manifests_dirs;
#[path = "host/plg_04_switches_scope_cards.rs"]
mod plg_04_switches_scope_cards;
