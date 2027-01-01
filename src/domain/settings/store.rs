//! settings.toml persistence: tolerant/checked loading, corruption backup,
//! revision hashing, atomic saves and the write lock.

use std::path::Path;

use anyhow::{Context, Result};

use crate::core::fsutil::{self, AtomicFallback, LockMode, WriteMode};
use crate::core::roots::RootMap;
use crate::domain::settings::StoredSettings;

/// Outcome of reading a settings file while retaining every field that can be
/// recovered. `corrupted` drives backup-before-overwrite in the write path.
struct StoredAnalysis {
    value: StoredSettings,
    warnings: Vec<String>,
    corrupted: bool,
}

fn dropped_field_warning(warnings: &mut Vec<String>, path: &Path, field: &str) {
    warnings.push(format!(
        "warning: could not parse settings {}: ignored invalid field `{field}`",
        path.display()
    ));
}

/// Parse one settings file. A file that is not valid TOML, uses the removed
/// single `root` key, or has a malformed `[roots]` table is a hard error:
/// startup must not silently fall back to the current directory. Invalid
/// non-root fields keep the historic tolerant behaviour (warn and drop).
fn analyze_stored_text(path: &Path, text: &str) -> Result<StoredAnalysis, String> {
    let parsed = toml::from_str::<toml::Value>(text).map_err(|err| {
        format!(
            "运行单元配置无法解析：{}（{err}）。请修复该文件后重试。",
            path.display()
        )
    })?;
    let Some(table) = parsed.as_table() else {
        return Err(format!(
            "运行单元配置无法解析：{}（顶层必须是表）。请修复该文件后重试。",
            path.display()
        ));
    };
    let mut clean = toml::Table::new();
    let mut warnings = Vec::new();
    let mut roots: Option<RootMap> = None;
    for (key, item) in table {
        match key.as_str() {
            "root" => {
                return Err(format!(
                    "运行单元配置仍是旧格式（root 字段），请把 settings.toml 的 root 改为 [roots] 表后重试：{}",
                    path.display()
                ));
            }
            "roots" => {
                let Some(root_table) = item.as_table() else {
                    return Err("根目录配置无效：[roots] 必须是名称到路径的映射。".to_string());
                };
                let mut entries = Vec::with_capacity(root_table.len());
                for (name, value) in root_table {
                    let Some(path_text) = value.as_str() else {
                        return Err("根目录配置无效：[roots] 必须是名称到路径的映射。".to_string());
                    };
                    entries.push((name.clone(), path_text.to_string()));
                }
                roots = Some(RootMap::new(entries));
            }
            "plugins" => {
                if let Some(plugins) = item.as_table() {
                    let mut kept = toml::Table::new();
                    for (id, flag) in plugins {
                        if flag.is_bool() {
                            kept.insert(id.clone(), flag.clone());
                        } else {
                            dropped_field_warning(&mut warnings, path, &format!("plugins.{id}"));
                        }
                    }
                    clean.insert(key.clone(), toml::Value::Table(kept));
                } else {
                    dropped_field_warning(&mut warnings, path, "plugins");
                }
            }
            _ => {
                let mut single = toml::Table::new();
                single.insert(key.clone(), item.clone());
                match single.try_into::<StoredSettings>() {
                    Ok(_) => {
                        clean.insert(key.clone(), item.clone());
                    }
                    Err(_) => dropped_field_warning(&mut warnings, path, key),
                }
            }
        }
    }
    let mut value = clean.try_into::<StoredSettings>().unwrap_or_default();
    value.roots = roots;
    Ok(StoredAnalysis {
        value,
        corrupted: !warnings.is_empty(),
        warnings,
    })
}

fn stored_bytes_corrupted(path: &Path, bytes: &[u8]) -> bool {
    match std::str::from_utf8(bytes) {
        Ok(text) => match analyze_stored_text(path, text) {
            Ok(analysis) => analysis.corrupted,
            Err(_) => true,
        },
        Err(_) => true,
    }
}

/// Load a settings file for startup or migration. Missing files are an empty
/// profile; unreadable, malformed or old-format files are hard errors.
pub fn load_stored_checked(path: &Path) -> Result<StoredSettings> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(StoredSettings::default());
        }
        Err(error) => {
            return Err(anyhow::anyhow!(
                "无法读取运行单元配置：{}（{error}）",
                path.display()
            ));
        }
    };
    let text = std::str::from_utf8(&bytes).map_err(|error| {
        anyhow::anyhow!(
            "运行单元配置无法解析：{}（{error}）。请修复该文件后重试。",
            path.display()
        )
    })?;
    let analysis = analyze_stored_text(path, text).map_err(anyhow::Error::msg)?;
    for warning in &analysis.warnings {
        eprintln!("{warning}");
    }
    Ok(analysis.value)
}

/// Tolerant reader used by the settings page and tests: parse failures fall
/// back to defaults with a warning. Startup uses [`load_stored_checked`].
pub fn load_stored_from(path: &Path) -> StoredSettings {
    match load_stored_checked(path) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("warning: {error}");
            StoredSettings::default()
        }
    }
}

/// Preserve the exact bytes of a damaged settings file before any overwrite.
/// Existing backups are never replaced: the next free `.bak`, `.bak.1`, … name
/// is used so repeated corruption events remain recoverable.
fn backup_corrupt_settings(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut backup = path.with_extension("toml.bak");
    let mut counter = 1usize;
    while backup.exists() {
        backup = path.with_extension(format!("toml.bak.{counter}"));
        counter += 1;
    }
    fsutil::write_private(&backup, bytes)
        .with_context(|| format!("无法备份损坏的设置文件: {}", backup.display()))?;
    Ok(())
}

/// Revision token used when `settings.toml` does not exist.
pub const SETTINGS_REVISION_MISSING: &str = "missing";
/// Revision token used when `settings.toml` exists but cannot be read (for
/// example a directory or an unreadable file).
pub const SETTINGS_REVISION_UNREADABLE: &str = "unreadable";

/// SHA-256 of the raw settings.toml bytes, rendered into a hidden form field.
/// A missing file and an unreadable path use distinct tokens instead of the
/// empty-content hash, so "absent", "empty" and "unreadable" never collide.
pub fn settings_revision(path: &Path) -> String {
    use sha2::{Digest, Sha256};
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return SETTINGS_REVISION_MISSING.to_string();
        }
        Err(_) => return SETTINGS_REVISION_UNREADABLE.to_string(),
    };
    let digest = Sha256::digest(&bytes);
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

pub fn save_stored_to(path: &Path, settings: &StoredSettings) -> Result<()> {
    save_stored_to_if_revision(path, settings, None)
}

/// A settings file lock held across a revision check and the writes belonging
/// to one save. The caller can validate the revision, create side files (for
/// example TLS uploads), and then write the settings without releasing the
/// lock in between.
pub struct SettingsWriteLock {
    _file: std::fs::File,
}

impl SettingsWriteLock {
    pub fn acquire(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .with_context(|| format!("无法创建实例配置目录: {}", parent.display()))?;
        }
        let lock_path = path.with_extension("toml.lock");
        let lock = fsutil::open_lock(&lock_path)
            .with_context(|| format!("无法打开配置写锁: {}", lock_path.display()))?;
        match fsutil::acquire_lock(&lock, LockMode::Retry) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                anyhow::bail!("等待设置文件写锁超时: {}", path.display());
            }
            Err(error) => {
                return Err(anyhow::anyhow!(
                    "无法锁定设置文件 {}: {error}",
                    path.display()
                ));
            }
        }
        Ok(Self { _file: lock })
    }

    pub fn check_revision(&self, path: &Path, expected: &str) -> Result<()> {
        let current = settings_revision(path);
        if current == SETTINGS_REVISION_UNREADABLE {
            anyhow::bail!(
                "无法读取运行单元配置：{}（无法读取文件内容）",
                path.display()
            );
        }
        if expected != current {
            anyhow::bail!("配置已被其他实例修改，请刷新设置页后重试");
        }
        Ok(())
    }

    pub fn write(&self, path: &Path, settings: &StoredSettings) -> Result<()> {
        if let Ok(raw) = std::fs::read(path)
            && stored_bytes_corrupted(path, &raw)
        {
            backup_corrupt_settings(path, &raw)?;
        }
        let text = toml::to_string_pretty(settings).context("无法序列化设置")?;
        fsutil::write_atomic(
            path,
            text.as_bytes(),
            WriteMode::Private,
            AtomicFallback::ReadTempOrEmpty,
        )?;
        Ok(())
    }
}

/// Save settings under the file lock, optionally requiring that the file still
/// has `expected_revision` (the hash rendered into the settings form).
pub fn save_stored_to_if_revision(
    path: &Path,
    settings: &StoredSettings,
    expected_revision: Option<&str>,
) -> Result<()> {
    let lock = SettingsWriteLock::acquire(path)?;
    if let Some(expected) = expected_revision {
        lock.check_revision(path, expected)?;
    }
    lock.write(path, settings)
}

/// Display path of the shared `plugins.toml` inside an explicit config dir.
pub fn plugins_path_display_in(dir: Option<&Path>) -> String {
    dir.map(|dir| dir.join("plugins.toml").display().to_string())
        .unwrap_or_else(|| "(配置目录不可用)".to_string())
}
