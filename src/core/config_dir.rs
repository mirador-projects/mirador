//! Shared configuration directory resolution.
//!
//! Run units, the shared `plugins.toml`, settings pages and the plugin host
//! all resolve the base configuration directory here. Keeping this module
//! free of settings/CLI types lets `src/plugin` use it without depending on
//! `settings` or `cli`; `settings` re-exports these functions so the existing
//! public API stays available.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

/// Resolve the base configuration directory from an explicit
/// `MIRADOR_CONFIG_DIR` value, falling back to the per-user project
/// directories when the override is absent or blank.
///
/// The deepest existing ancestor is canonicalized so lock/instance/run
/// identities and displayed paths do not split across symlinked path
/// spellings; missing trailing components keep their names so
/// [`prepare_config_dir_from`] can create them under the canonical parent.
pub fn config_dir_from(raw: Option<&OsStr>) -> Option<PathBuf> {
    let raw = match raw {
        Some(value) if !value.to_string_lossy().trim().is_empty() => PathBuf::from(value),
        _ => directories::ProjectDirs::from("", "", "mirador")?
            .config_dir()
            .to_path_buf(),
    };
    Some(canonicalize_existing_ancestor(&raw).unwrap_or(raw))
}

/// Resolve symlinks in the deepest existing ancestor while keeping the
/// missing trailing components. This gives an existing symlinked config parent
/// one canonical spelling before the leaf directory is created, so display
/// paths and lock/instance identities never split across aliases.
fn canonicalize_existing_ancestor(path: &Path) -> Option<PathBuf> {
    let mut missing: Vec<std::ffi::OsString> = Vec::new();
    let mut current = path;
    loop {
        if let Ok(canonical) = std::fs::canonicalize(current) {
            let mut out = canonical;
            for component in missing.iter().rev() {
                out.push(component);
            }
            return Some(out);
        }
        let name = current.file_name()?.to_os_string();
        missing.push(name);
        current = current.parent()?;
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
