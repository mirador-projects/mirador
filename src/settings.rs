//! Persisted user settings.
//!
//! `run` options, the settings page and tests all read and write the run
//! unit's `settings.toml`. A restart relaunches the same run unit and reads
//! that saved file as the source of truth.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use crate::cli::Cli;
use crate::fsutil::{self, AtomicFallback, LockMode, WriteMode};
use crate::limits::{
    ArchiveLimits, ConnectionLimits, FolderZipLimits, FormatLimits, Limits, TaskLimits,
    TrafficLimits,
};
use crate::roots::{RootEntry, RootMap, RootName, RootSet};

/// Single field table for ordinary scalar settings whose `Cli` field,
/// `EffectiveSettings` field and `StoredSettings` field share a name and type.
///
/// The list drives `from_cli_roots`, `to_stored`, `explicit_flags` and the
/// generic per-field part of `apply_stored`, so a new ordinary scalar setting
/// only needs its two struct fields, its CLI field and one line here (plus the
/// form/UI field if it is editable). Special fields with a different type or
/// merge rule (`roots`, `plugins`, TLS `PathBuf`↔`String`, and the 1–5
/// validated `archive_max_depth`) stay explicit next to the generated code.
///
/// `clone` lists `String` fields; `copy` lists integer/boolean fields so the
/// generated code does not clone `Copy` values.
macro_rules! scalar_settings {
    (
        clone: $($field:ident => $flag:literal),+ $(,)?;
        copy: $($copy:ident => $copy_flag:literal),+ $(,)?
    ) => {
        impl EffectiveSettings {
            pub fn from_cli_roots(cli: &Cli, roots: RootSet) -> Self {
                Self {
                    $($field: cli.$field.clone(),)+
                    $($copy: cli.$copy,)+
                    archive_max_depth: cli.archive_max_depth,
                    plugins: BTreeMap::new(),
                    roots,
                    tls_cert: cli.tls_cert.clone(),
                    tls_key: cli.tls_key.clone(),
                }
            }

            pub fn to_stored(&self) -> StoredSettings {
                StoredSettings {
                    $($field: Some(self.$field.clone()),)+
                    $($copy: Some(self.$copy),)+
                    archive_max_depth: Some(self.archive_max_depth),
                    plugins: self.plugins.clone(),
                    roots: Some(self.roots.to_map()),
                    tls_cert: self
                        .tls_cert
                        .as_ref()
                        .map(|path| path.to_string_lossy().to_string()),
                    tls_key: self
                        .tls_key
                        .as_ref()
                        .map(|path| path.to_string_lossy().to_string()),
                }
            }
        }

        /// Command-line flag names present in the invocation (canonical clap field ids).
        pub fn explicit_flags(args: &[String]) -> HashSet<&'static str> {
            let mut flags = HashSet::new();
            for raw in args.iter().skip(1) {
                let name = raw.split('=').next().unwrap_or(raw);
                let field = match name {
                    "--root" => "root",
                    $($flag => stringify!($field),)+
                    $($copy_flag => stringify!($copy),)+
                    "--archive-max-depth" => "archive_max_depth",
                    "--tls-cert" => "tls_cert",
                    "--tls-key" => "tls_key",
                    _ => continue,
                };
                flags.insert(field);
            }
            flags
        }

        fn apply_stored_scalar_fields(
            cli: &mut Cli,
            stored: &StoredSettings,
            explicit: &HashSet<&'static str>,
        ) {
            $(
                if !explicit.contains(stringify!($field))
                    && let Some(value) = stored.$field.clone()
                {
                    cli.$field = value;
                }
            )+
            $(
                if !explicit.contains(stringify!($copy))
                    && let Some(value) = stored.$copy
                {
                    cli.$copy = value;
                }
            )+
        }
    };
}

// The base config directory helpers live in the neutral `config_dir` module
// so the plugin host can resolve the shared config dir without depending on
// `settings`. Re-exported here to keep the existing public settings API.
pub use crate::config_dir::{
    config_dir, config_dir_from, prepare_config_dir, prepare_config_dir_from,
};

/// Display path of the shared `plugins.toml` inside an explicit config dir.
pub fn plugins_path_display_in(dir: Option<&Path>) -> String {
    dir.map(|dir| dir.join("plugins.toml").display().to_string())
        .unwrap_or_else(|| "(配置目录不可用)".to_string())
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct StoredSettings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    /// Canonical root list, written before the optional `[plugins]` table so
    /// migrated and app-written profiles share the same table order.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roots: Option<RootMap>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub plugins: BTreeMap<String, bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_preview: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub export_max_bytes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub export_max_pages: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub export_max_depth: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archive_max_bytes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archive_max_extracted_bytes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archive_max_entries: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archive_max_entry_bytes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archive_cache_bytes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder_zip_max_bytes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format_max_output_bytes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format_max_concurrency: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_connections: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub connection_read_timeout_secs: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archive_extract_concurrency: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub search_concurrency: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub package_concurrency: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_queue_limit: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_wait_timeout_secs: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archive_max_depth: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tls_cert: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tls_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verbose: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EffectiveSettings {
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub plugins: BTreeMap<String, bool>,
    pub roots: RootSet,
    pub max_preview: String,
    pub export_max_bytes: String,
    pub export_max_pages: u32,
    pub export_max_depth: u32,
    #[serde(default = "crate::limits::text_archive_max_bytes")]
    pub archive_max_bytes: String,
    #[serde(default = "crate::limits::text_archive_max_extracted_bytes")]
    pub archive_max_extracted_bytes: String,
    #[serde(default = "crate::limits::default_archive_max_entries")]
    pub archive_max_entries: usize,
    #[serde(default = "crate::limits::text_archive_max_entry_bytes")]
    pub archive_max_entry_bytes: String,
    #[serde(default = "crate::limits::text_archive_cache_bytes")]
    pub archive_cache_bytes: String,
    #[serde(default = "crate::limits::text_folder_zip_max_bytes")]
    pub folder_zip_max_bytes: String,
    #[serde(default = "crate::limits::text_format_max_output_bytes")]
    pub format_max_output_bytes: String,
    #[serde(default = "crate::limits::default_format_max_concurrency")]
    pub format_max_concurrency: usize,
    #[serde(default = "crate::limits::default_max_connections")]
    pub max_connections: u32,
    #[serde(default = "crate::limits::default_connection_read_timeout_secs")]
    pub connection_read_timeout_secs: u32,
    #[serde(default = "crate::limits::default_archive_extract_concurrency")]
    pub archive_extract_concurrency: u32,
    #[serde(default = "crate::limits::default_search_concurrency")]
    pub search_concurrency: u32,
    #[serde(default = "crate::limits::default_package_concurrency")]
    pub package_concurrency: u32,
    #[serde(default = "crate::limits::default_task_queue_limit")]
    pub task_queue_limit: u32,
    #[serde(default = "crate::limits::default_task_wait_timeout_secs")]
    pub task_wait_timeout_secs: u32,
    /// Maximum archive nesting layers (outermost = 1). Defaults to 2 when an
    /// older runtime record predates this field.
    #[serde(default = "default_archive_max_depth")]
    pub archive_max_depth: u32,
    pub tls_cert: Option<PathBuf>,
    pub tls_key: Option<PathBuf>,
    pub verbose: bool,
}

fn default_archive_max_depth() -> u32 {
    crate::cli::DEFAULT_ARCHIVE_MAX_DEPTH
}

impl EffectiveSettings {
    pub fn from_cli(cli: &Cli, root: &Path) -> Self {
        Self::from_cli_roots(cli, RootSet::single_default(root.to_path_buf()))
    }
}

scalar_settings! {
    clone:
        host => "--host",
        max_preview => "--max-preview",
        export_max_bytes => "--export-max-bytes",
        archive_max_bytes => "--archive-max-bytes",
        archive_max_extracted_bytes => "--archive-max-extracted-bytes",
        archive_max_entry_bytes => "--archive-max-entry-bytes",
        archive_cache_bytes => "--archive-cache-bytes",
        folder_zip_max_bytes => "--folder-zip-max-bytes",
        format_max_output_bytes => "--format-max-output-bytes";
    copy:
        port => "--port",
        export_max_pages => "--export-max-pages",
        export_max_depth => "--export-max-depth",
        archive_max_entries => "--archive-max-entries",
        format_max_concurrency => "--format-max-concurrency",
        max_connections => "--max-connections",
        connection_read_timeout_secs => "--connection-read-timeout",
        archive_extract_concurrency => "--archive-extract-concurrency",
        search_concurrency => "--search-concurrency",
        package_concurrency => "--package-concurrency",
        task_queue_limit => "--task-queue-limit",
        task_wait_timeout_secs => "--task-wait-timeout",
        verbose => "--verbose",
}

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

impl EffectiveSettings {
    /// Parse and validate this profile's resource limits. Used by the main
    /// process and the on-demand settings process so both share one effective
    /// configuration; invalid persisted values fail loudly instead of being
    /// treated as unlimited.
    pub fn limits(&self) -> Result<Limits, String> {
        self.to_stored().limits()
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

    /// Parse and validate the resource-limit fields. Missing fields fall back
    /// to the built-in defaults (older `settings.toml` files keep working);
    /// explicit zero or malformed values are rejected.
    pub fn limits(&self) -> Result<Limits, String> {
        let defaults = Limits::default();
        let size = |raw: &Option<String>, flag: &str, fallback: u64| -> Result<u64, String> {
            match raw.as_deref() {
                Some(raw) => {
                    crate::limits::parse_size_for(raw, flag).map_err(|error| error.to_string())
                }
                None => Ok(fallback),
            }
        };
        let limits = Limits {
            archive: ArchiveLimits {
                max_bytes: size(
                    &self.archive_max_bytes,
                    "--archive-max-bytes",
                    defaults.archive.max_bytes,
                )?,
                max_extracted_bytes: size(
                    &self.archive_max_extracted_bytes,
                    "--archive-max-extracted-bytes",
                    defaults.archive.max_extracted_bytes,
                )?,
                max_entries: self
                    .archive_max_entries
                    .unwrap_or(defaults.archive.max_entries),
                max_entry_bytes: size(
                    &self.archive_max_entry_bytes,
                    "--archive-max-entry-bytes",
                    defaults.archive.max_entry_bytes,
                )?,
                cache_bytes: size(
                    &self.archive_cache_bytes,
                    "--archive-cache-bytes",
                    defaults.archive.cache_bytes,
                )?,
            },
            folder_zip: FolderZipLimits {
                max_bytes: size(
                    &self.folder_zip_max_bytes,
                    "--folder-zip-max-bytes",
                    defaults.folder_zip.max_bytes,
                )?,
            },
            format: FormatLimits {
                max_output_bytes: size(
                    &self.format_max_output_bytes,
                    "--format-max-output-bytes",
                    defaults.format.max_output_bytes,
                )?,
                max_concurrency: self
                    .format_max_concurrency
                    .unwrap_or(defaults.format.max_concurrency),
            },
            traffic: TrafficLimits {
                connections: ConnectionLimits {
                    max_connections: self
                        .max_connections
                        .unwrap_or(defaults.traffic.connections.max_connections),
                    read_timeout_secs: self
                        .connection_read_timeout_secs
                        .unwrap_or(defaults.traffic.connections.read_timeout_secs),
                },
                tasks: TaskLimits {
                    archive_extract_concurrency: self
                        .archive_extract_concurrency
                        .unwrap_or(defaults.traffic.tasks.archive_extract_concurrency),
                    search_concurrency: self
                        .search_concurrency
                        .unwrap_or(defaults.traffic.tasks.search_concurrency),
                    package_concurrency: self
                        .package_concurrency
                        .unwrap_or(defaults.traffic.tasks.package_concurrency),
                    queue_limit: self
                        .task_queue_limit
                        .unwrap_or(defaults.traffic.tasks.queue_limit),
                    wait_timeout_secs: self
                        .task_wait_timeout_secs
                        .unwrap_or(defaults.traffic.tasks.wait_timeout_secs),
                },
            },
        };
        limits.validate()?;
        Ok(limits)
    }
}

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

/// SHA-256 of the raw settings.toml bytes, rendered into a hidden form field.
pub fn settings_revision(path: &Path) -> String {
    use sha2::{Digest, Sha256};
    let bytes = std::fs::read(path).unwrap_or_default();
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
        if expected != settings_revision(path) {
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

/// Apply stored values only where the current invocation did not pass the flag.
///
/// Ordinary scalar fields are handled by the generated
/// `apply_stored_scalar_fields` from the single [`scalar_settings!`] table;
/// the validated archive depth and TLS path conversion keep their explicit
/// rules below.
pub fn apply_stored(cli: &mut Cli, stored: &StoredSettings, explicit: &HashSet<&'static str>) {
    apply_stored_scalar_fields(cli, stored, explicit);
    if !explicit.contains("archive_max_depth")
        && let Some(archive_max_depth) = stored.archive_max_depth
        && (1..=5).contains(&archive_max_depth)
    {
        cli.archive_max_depth = archive_max_depth;
    }
    if !explicit.contains("tls_cert")
        && let Some(cert) = &stored.tls_cert
    {
        cli.tls_cert = Some(PathBuf::from(cert));
    }
    if !explicit.contains("tls_key")
        && let Some(key) = &stored.tls_key
    {
        cli.tls_key = Some(PathBuf::from(key));
    }
}

/// Decide this run's ordered root set.
///
/// An explicit `--root` (one or more values) replaces the whole stored set.
/// Otherwise stored `[roots]` are used; a profile without roots uses the
/// current directory as a single `default` root. Stored roots are validated
/// only when they are actually selected, so an explicit `--root` can recover
/// from a saved profile whose directories are gone or invalid.
pub fn resolve_run_roots(
    cli: &Cli,
    stored: &StoredSettings,
    explicit: &HashSet<&'static str>,
) -> Result<RootSet> {
    if explicit.contains("root") || !cli.root.is_empty() {
        return crate::roots::roots_from_cli_values(&cli.root).map_err(anyhow::Error::from);
    }
    match &stored.roots {
        Some(map) => map.to_root_set().map_err(anyhow::Error::from),
        None => crate::roots::default_root_set().map_err(anyhow::Error::from),
    }
}
