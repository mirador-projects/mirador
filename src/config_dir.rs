//! Shared configuration directory resolution.
//!
//! Run units, the shared `plugins.toml`, settings pages and the plugin host
//! all resolve the base configuration directory here. Keeping this module
//! free of settings/CLI types lets `src/plugin` use it without depending on
//! `settings` or `cli`; `settings` re-exports these functions so the existing
//! public API stays available.

use std::ffi::OsStr;
use std::path::PathBuf;

/// Resolve the base configuration directory from an explicit
/// `MIRADOR_CONFIG_DIR` value, falling back to the per-user project
/// directories when the override is absent or blank.
///
/// An existing directory is canonicalized so lock/instance/run identities do
/// not split across symlinked path spellings; a missing directory keeps the
/// caller's spelling so [`prepare_config_dir_from`] can create it.
pub fn config_dir_from(raw: Option<&OsStr>) -> Option<PathBuf> {
    let raw = match raw {
        Some(value) if !value.to_string_lossy().trim().is_empty() => PathBuf::from(value),
        _ => directories::ProjectDirs::from("", "", "mirador")?
            .config_dir()
            .to_path_buf(),
    };
    if raw.is_dir() {
        std::fs::canonicalize(&raw).ok().or(Some(raw))
    } else {
        Some(raw)
    }
}

pub fn config_dir() -> Option<PathBuf> {
    let raw = std::env::var_os("MIRADOR_CONFIG_DIR");
    config_dir_from(raw.as_deref())
}

/// Ensure the base config directory exists and return its canonical path so
/// lock/instance/run identities do not split across symlinked path spellings.
pub fn prepare_config_dir_from(raw: Option<&OsStr>) -> Option<PathBuf> {
    let raw = config_dir_from(raw)?;
    if std::fs::create_dir_all(&raw).is_err() {
        return Some(raw);
    }
    std::fs::canonicalize(&raw).ok().or(Some(raw))
}

pub fn prepare_config_dir() -> Option<PathBuf> {
    let raw = std::env::var_os("MIRADOR_CONFIG_DIR");
    prepare_config_dir_from(raw.as_deref())
}
