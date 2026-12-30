//! Transaction helpers for the global settings save.
//!
//! `plugins.toml` and uploaded tool files are committed together. When a
//! commit fails, the plugins config is restored and newly created tool files
//! removed while the plugins lock is still held.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use axum::http::StatusCode;

use super::form::{save_uploaded_tool, uploaded_tool_path};
use crate::fsutil::{self, AtomicFallback, WriteMode};

pub(super) enum ConfigSnapshot {
    Missing,
    File(Vec<u8>),
    Directory,
    Unreadable,
}

pub(super) fn snapshot_config(path: &Path) -> ConfigSnapshot {
    match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => ConfigSnapshot::Directory,
        Ok(_) => match std::fs::read(path) {
            Ok(bytes) => ConfigSnapshot::File(bytes),
            Err(_) => ConfigSnapshot::Unreadable,
        },
        Err(_) => ConfigSnapshot::Missing,
    }
}

fn restore_config(path: &Path, snapshot: &ConfigSnapshot) -> Result<(), String> {
    match snapshot {
        ConfigSnapshot::File(bytes) => {
            fsutil::write_atomic(path, bytes, WriteMode::Private, AtomicFallback::Memory)
                .map_err(|error| error.to_message())
        }
        ConfigSnapshot::Missing => match std::fs::symlink_metadata(path) {
            Ok(meta) if !meta.is_dir() => std::fs::remove_file(path)
                .map_err(|error| format!("无法移除 {}：{error}", path.display())),
            _ => Ok(()),
        },
        ConfigSnapshot::Directory | ConfigSnapshot::Unreadable => Ok(()),
    }
}

fn cleanup_config_temp(path: &Path) {
    let _ = std::fs::remove_file(fsutil::atomic_temp_path(path));
}

fn remove_created_tools(paths: &[PathBuf]) {
    for path in paths {
        let _ = std::fs::remove_file(path);
    }
}

/// Write uploaded formatter tools and return the files newly created by this
/// save. If an upload fails, already-created files are removed.
pub(super) fn write_formatter_uploads(
    base_dir: &Path,
    uploads: &BTreeMap<String, Vec<u8>>,
) -> Result<Vec<PathBuf>, String> {
    let mut created = Vec::new();
    for (command, bytes) in uploads {
        let target = uploaded_tool_path(base_dir, command, bytes);
        let existed = target.exists();
        if let Err(message) = save_uploaded_tool(base_dir, command, bytes) {
            remove_created_tools(&created);
            let _ = std::fs::remove_file(base_dir.join("tools").join(format!(".{command}.tmp")));
            return Err(message);
        }
        if !existed {
            created.push(target);
        }
    }
    Ok(created)
}

fn rollback_global_configs(
    plugins_path: &Path,
    plugins_snapshot: &ConfigSnapshot,
    created_tools: &[PathBuf],
) {
    let mut errors = Vec::new();
    if let Err(error) = restore_config(plugins_path, plugins_snapshot) {
        errors.push(error);
    }
    cleanup_config_temp(plugins_path);
    remove_created_tools(created_tools);
    if !errors.is_empty() {
        eprintln!(
            "warning: could not roll back global settings: {}",
            errors.join("; ")
        );
    }
}

/// Write the staged plugins config. On any failure, restore `plugins.toml` to
/// its pre-commit snapshot and remove newly uploaded tools.
pub(super) fn commit_global_updates(
    plugins_path: &Path,
    plugins_snapshot: &ConfigSnapshot,
    prepared_plugins: &crate::plugin::PreparedPluginConfigUpdate,
    created_tools: &[PathBuf],
) -> Result<(), (String, StatusCode)> {
    if let Err(error) = prepared_plugins.write() {
        let status = if error.is_revision_conflict() {
            StatusCode::CONFLICT
        } else {
            StatusCode::INTERNAL_SERVER_ERROR
        };
        rollback_global_configs(plugins_path, plugins_snapshot, created_tools);
        return Err((format!("保存全局设置失败：{error}"), status));
    }
    Ok(())
}
