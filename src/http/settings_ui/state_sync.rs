//! File-to-snapshot synchronization shared by page rendering and saves.

use std::path::PathBuf;

use crate::core::roots::RootSet;
use crate::runtime::instance;
use crate::runtime::state::RuntimeSettings;

/// Roots to fall back to when `settings.toml` has no usable `[roots]`: the
/// current live instance's roots if one exists, otherwise the current
/// directory (matching `run`'s default-root rule).
pub(crate) fn fallback_roots(
    runtime: &RuntimeSettings,
    live: Option<&instance::RuntimeRecord>,
) -> RootSet {
    live.map(|record| record.roots.clone()).unwrap_or_else(|| {
        crate::core::roots::default_root_set()
            .unwrap_or_else(|_| RootSet::single_default(runtime.instance().base_dir.clone()))
    })
}

/// Build the edit snapshot from `settings.toml` alone, using built-in CLI
/// defaults for any field the file omits. The file is the single source of
/// truth for the settings page; runtime values are only consulted for the
/// live/stopped status and for restart targeting.
pub(crate) fn file_effective(
    runtime: &RuntimeSettings,
    stored: &crate::domain::settings::StoredSettings,
    live: Option<&instance::RuntimeRecord>,
) -> crate::domain::settings::EffectiveSettings {
    let fallback = fallback_roots(runtime, live);
    let fallback_root = fallback
        .primary_path()
        .map(PathBuf::from)
        .unwrap_or_else(|| runtime.instance().base_dir.clone());
    crate::domain::settings::merge::resolve_effective(stored, fallback, &fallback_root)
}

/// Re-read `settings.toml` into the runtime snapshot and report the currently
/// live run instance, if any. Used by both page rendering and saves so every
/// request starts from the file on disk.
pub(crate) fn refresh_snapshot_from_file(
    runtime: &RuntimeSettings,
) -> Option<instance::RuntimeRecord> {
    let instance_ctx = runtime.instance();
    let stored = crate::domain::settings::store::load_stored_from(&instance_ctx.settings_path());
    let live = instance::find_live_run_unit(&instance_ctx.base_dir, &instance_ctx.unit_name());
    let effective = file_effective(runtime, &stored, live.as_ref());
    crate::runtime::state::lock_recover(runtime.snapshot()).set_effective(effective);
    live
}
