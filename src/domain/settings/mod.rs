//! Persisted user settings: schema, scalar merge table and limits validation.
//! Persistence lives in store.rs; overlay/defaults/effective resolution in
//! merge.rs; input DTO in input.rs.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

use anyhow::Result;
use serde::{Deserialize, Serialize};

use crate::core::limits::{
    ArchiveLimits, ConnectionLimits, FolderZipLimits, FormatLimits, Limits, TaskLimits,
    TrafficLimits,
};
use crate::core::roots::{RootMap, RootSet};
use crate::domain::settings::input::ConfigInput;

pub(crate) mod fields;
pub(crate) mod input;
pub(crate) mod merge;
pub(crate) mod store;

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
            pub fn from_input_roots(input: &ConfigInput, roots: RootSet) -> Self {
                Self {
                    $($field: input.$field.clone(),)+
                    $($copy: input.$copy,)+
                    archive_max_depth: input.archive_max_depth,
                    plugins: BTreeMap::new(),
                    roots,
                    tls_cert: input.tls_cert.clone(),
                    tls_key: input.tls_key.clone(),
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

        pub(crate) fn apply_stored_scalar_fields(
            input: &mut ConfigInput,
            stored: &StoredSettings,
            explicit: &HashSet<&'static str>,
        ) {
            $(
                if !explicit.contains(stringify!($field))
                    && let Some(value) = stored.$field.clone()
                {
                    input.$field = value;
                }
            )+
            $(
                if !explicit.contains(stringify!($copy))
                    && let Some(value) = stored.$copy
                {
                    input.$copy = value;
                }
            )+
        }
    };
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
    #[serde(default = "crate::core::limits::text_archive_max_bytes")]
    pub archive_max_bytes: String,
    #[serde(default = "crate::core::limits::text_archive_max_extracted_bytes")]
    pub archive_max_extracted_bytes: String,
    #[serde(default = "crate::core::limits::default_archive_max_entries")]
    pub archive_max_entries: usize,
    #[serde(default = "crate::core::limits::text_archive_max_entry_bytes")]
    pub archive_max_entry_bytes: String,
    #[serde(default = "crate::core::limits::text_archive_cache_bytes")]
    pub archive_cache_bytes: String,
    #[serde(default = "crate::core::limits::text_folder_zip_max_bytes")]
    pub folder_zip_max_bytes: String,
    #[serde(default = "crate::core::limits::text_format_max_output_bytes")]
    pub format_max_output_bytes: String,
    #[serde(default = "crate::core::limits::default_format_max_concurrency")]
    pub format_max_concurrency: usize,
    #[serde(default = "crate::core::limits::default_max_connections")]
    pub max_connections: u32,
    #[serde(default = "crate::core::limits::default_connection_read_timeout_secs")]
    pub connection_read_timeout_secs: u32,
    #[serde(default = "crate::core::limits::default_archive_extract_concurrency")]
    pub archive_extract_concurrency: u32,
    #[serde(default = "crate::core::limits::default_search_concurrency")]
    pub search_concurrency: u32,
    #[serde(default = "crate::core::limits::default_package_concurrency")]
    pub package_concurrency: u32,
    #[serde(default = "crate::core::limits::default_task_queue_limit")]
    pub task_queue_limit: u32,
    #[serde(default = "crate::core::limits::default_task_wait_timeout_secs")]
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
    crate::core::limits::DEFAULT_ARCHIVE_MAX_DEPTH
}

impl EffectiveSettings {
    pub fn from_input(input: &ConfigInput, root: &Path) -> Self {
        Self::from_input_roots(input, RootSet::single_default(root.to_path_buf()))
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
    /// Parse and validate the resource-limit fields. Missing fields fall back
    /// to the built-in defaults (older `settings.toml` files keep working);
    /// explicit zero or malformed values are rejected.
    pub fn limits(&self) -> Result<Limits, String> {
        let defaults = Limits::default();
        let size = |raw: &Option<String>, flag: &str, fallback: u64| -> Result<u64, String> {
            match raw.as_deref() {
                Some(raw) => crate::core::limits::parse_size_for(raw, flag)
                    .map_err(|error| error.to_string()),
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
