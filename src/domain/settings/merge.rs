//! Settings merge rules: overlay, with_defaults, effective resolution and CLI
//! input overlay/resolve.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use anyhow::Result;

use crate::core::roots::{RootEntry, RootMap, RootName, RootSet};
use crate::domain::settings::input::ConfigInput;
use crate::domain::settings::{EffectiveSettings, StoredSettings, apply_stored_scalar_fields};

/// Overlay every scalar field that is present in `stored` onto `base`.
///
/// `skip` names fields whose merge rule is caller-specific (`roots`, and for
/// the save-only snapshot also `plugins` / `tls_cert` / `tls_key`). Fields
/// omitted from the serialized `stored` (None/empty) keep the base value.
/// Shared by [`effective_from_stored`] and
/// [`EffectiveSettings::overlay_stored`] so scalar overlay rules have one
/// implementation.
fn overlay_scalar_fields(
    base: &EffectiveSettings,
    stored: &StoredSettings,
    skip: &[&str],
) -> Option<EffectiveSettings> {
    let mut value = serde_json::to_value(base).ok()?;
    let saved = serde_json::to_value(stored).ok()?;
    let target = value.as_object_mut()?;
    for (key, item) in saved.as_object()? {
        if skip.contains(&key.as_str()) || item.is_null() {
            continue;
        }
        target.insert(key.clone(), item.clone());
    }
    serde_json::from_value(value).ok()
}

/// Rebuild the settings-page edit snapshot from `settings.toml` on disk,
/// keeping the defaults for keys the file does not set. Used when a settings
/// page is opened after another writer changed the file.
///
/// This is the settings-page edit rule (omitted plugins/TLS keep defaults;
/// valid stored roots replace the ordered root list). The save-only snapshot
/// uses [`EffectiveSettings::overlay_stored`] instead; the two intentionally
/// differ for TLS clearing: `editor_setup` explicitly overlays stored TLS
/// (including `None`) for the settings page (SET-10/D2 resolved).
pub fn effective_from_stored(
    stored: &StoredSettings,
    defaults: &EffectiveSettings,
) -> EffectiveSettings {
    // Roots are validated and ordered separately from the generic scalar
    // overlay: stored `[roots]` is a name → path map while the effective
    // snapshot uses an ordered root list.
    let mut effective = overlay_scalar_fields(defaults, stored, &["roots", "root"])
        .unwrap_or_else(|| defaults.clone());
    if let Some(map) = &stored.roots
        && let Some(roots) = root_set_from_map(map)
    {
        effective.roots = roots;
    }
    effective
}

/// Convert persisted raw roots into an ordered set without touching the
/// filesystem. Used for the settings-page snapshot and baseline; path
/// validation happens when the form is saved.
pub fn root_set_from_map(map: &RootMap) -> Option<RootSet> {
    let mut entries = Vec::with_capacity(map.len());
    for (raw_name, raw_path) in map.entries() {
        let name = RootName::parse(raw_name).ok()?;
        entries.push(RootEntry::new(name, PathBuf::from(raw_path.trim())));
    }
    RootSet::from_entries(entries).ok()
}

impl EffectiveSettings {
    /// Overlay a saved profile onto a running snapshot for a save-only edit.
    ///
    /// - Every scalar field set in `stored` wins; an unset scalar keeps this
    ///   snapshot's current value.
    /// - `plugins` always comes from `stored`, including an empty map (the form
    ///   carries the complete effective plugin map, so an empty map replaces
    ///   the snapshot rather than falling back).
    /// - `tls_cert` / `tls_key` always come from `stored`, including `None`
    ///   (clearing TLS on save-only removes it from the pending snapshot even
    ///   before a restart; the settings page takes stored TLS as authoritative
    ///   (SET-10/D2 resolved in `editor_setup`).
    /// - `roots` comes from the caller's validated root set (the form's root
    ///   list), not from `stored.roots` directly.
    ///
    /// This is deliberately distinct from [`effective_from_stored`]: that is
    /// the settings-page edit snapshot (omitted plugins/TLS keep defaults).
    pub fn overlay_stored(&self, stored: &StoredSettings, roots: RootSet) -> EffectiveSettings {
        let mut effective =
            overlay_scalar_fields(self, stored, &["roots", "plugins", "tls_cert", "tls_key"])
                .unwrap_or_else(|| self.clone());
        effective.plugins = stored.plugins.clone();
        effective.roots = roots;
        effective.tls_cert = stored.tls_cert.as_ref().map(PathBuf::from);
        effective.tls_key = stored.tls_key.as_ref().map(PathBuf::from);
        effective
    }
}

impl StoredSettings {
    /// Fill every unset scalar field from `defaults`; this is the settings
    /// baseline merge used by the page editor. Caller-specific fields keep
    /// their stored value unchanged:
    ///
    /// - `roots`: the editor substitutes the saved root list, else the running
    ///   roots, else a single default root when it needs a baseline;
    /// - `plugins`: stored overrides (including none) are shown as saved;
    /// - `tls_cert` / `tls_key`: a cleared TLS state stays cleared and is not
    ///   refilled from defaults (stored TLS is authoritative on the settings page,
    ///   SET-10/D2 resolved in `editor_setup`).
    ///
    /// `host`, `port`, preview/export limits, archive/format limits,
    /// `archive_max_depth` and `verbose` fall back to `defaults` when unset.
    pub fn with_defaults(&self, defaults: &StoredSettings) -> StoredSettings {
        let Ok(mut value) = serde_json::to_value(self) else {
            return self.clone();
        };
        let Ok(default_values) = serde_json::to_value(defaults) else {
            return self.clone();
        };
        if let (Some(current), Some(defaults_obj)) =
            (value.as_object_mut(), default_values.as_object())
        {
            for (key, item) in defaults_obj {
                if matches!(key.as_str(), "roots" | "plugins" | "tls_cert" | "tls_key") {
                    continue;
                }
                if !current.contains_key(key) {
                    current.insert(key.clone(), item.clone());
                }
            }
        }
        let mut filled = serde_json::from_value(value).unwrap_or_else(|_| self.clone());
        // Special fields are never defaulted here; callers handle them.
        filled.plugins = self.plugins.clone();
        filled.roots = self.roots.clone();
        filled.tls_cert = self.tls_cert.clone();
        filled.tls_key = self.tls_key.clone();
        filled
    }
}

/// Built-in effective defaults for a run-unit root (settings-page baseline and
/// global settings process share this single construction).
pub(crate) fn defaults_for(root: &Path) -> EffectiveSettings {
    EffectiveSettings::from_input(&ConfigInput::defaults(), root)
}

/// Resolve the effective snapshot from stored settings, a root fallback and a
/// built-in default root: the single replacement for the former per-caller
/// CLI-defaults + effective_from_stored duplication.
pub(crate) fn resolve_effective(
    stored: &StoredSettings,
    fallback: RootSet,
    fallback_root: &Path,
) -> EffectiveSettings {
    let defaults = defaults_for(fallback_root);
    let mut effective = effective_from_stored(stored, &defaults);
    if stored.roots.as_ref().and_then(root_set_from_map).is_none() {
        effective.roots = fallback;
    }
    effective.tls_cert = stored.tls_cert.as_ref().map(PathBuf::from);
    effective.tls_key = stored.tls_key.as_ref().map(PathBuf::from);
    effective
}
/// Apply stored values only where the current invocation did not pass the flag.
///
/// Ordinary scalar fields are handled by the generated
/// `apply_stored_scalar_fields` from the single [`scalar_settings!`] table;
/// the validated archive depth and TLS path conversion keep their explicit
/// rules below.
pub fn apply_stored(
    input: &mut ConfigInput,
    stored: &StoredSettings,
    explicit: &HashSet<&'static str>,
) -> Result<()> {
    apply_stored_scalar_fields(input, stored, explicit);
    if !explicit.contains("archive_max_depth")
        && let Some(archive_max_depth) = stored.archive_max_depth
        && (1..=5).contains(&archive_max_depth)
    {
        input.archive_max_depth = archive_max_depth;
    }
    if !explicit.contains("tls_cert")
        && let Some(cert) = &stored.tls_cert
    {
        input.tls_cert = Some(PathBuf::from(cert));
    }
    if !explicit.contains("tls_key")
        && let Some(key) = &stored.tls_key
    {
        input.tls_key = Some(PathBuf::from(key));
    }
    // Validate the merged scalar profile immediately instead of leaving size
    // and limit errors to later consumers such as `limits()`.
    if input.port == 0 {
        anyhow::bail!(crate::core::copy::RUN_PORT_RANGE_MESSAGE);
    }
    input.max_preview_bytes()?;
    input.export_max_bytes_value()?;
    input.limits()?;
    Ok(())
}

/// Decide this run's ordered root set.
///
/// An explicit `--root` (one or more values) replaces the whole stored set.
/// Otherwise stored `[roots]` are used; a profile without roots uses the
/// current directory as a single `default` root. Stored roots are validated
/// only when they are actually selected, so an explicit `--root` can recover
/// from a saved profile whose directories are gone or invalid.
pub fn resolve_run_roots(
    input: &ConfigInput,
    stored: &StoredSettings,
    explicit: &HashSet<&'static str>,
) -> Result<RootSet> {
    if explicit.contains("root") || !input.root.is_empty() {
        return crate::core::roots::roots_from_cli_values(&input.root).map_err(anyhow::Error::from);
    }
    match &stored.roots {
        Some(map) => map.to_root_set().map_err(anyhow::Error::from),
        None => crate::core::roots::default_root_set().map_err(anyhow::Error::from),
    }
}
