//! Configuration input DTO: every run-unit option after CLI parsing, plus the
//! validation/parsing helpers (limits, TLS pair, roots, sizes). The runtime CLI
//! adapter builds this from clap; the settings domain never imports clap/cli.

use std::path::{Path, PathBuf};

use anyhow::{Result, bail};

use crate::core::export_rules;
use crate::core::limits::{
    ArchiveLimits, ConnectionLimits, DEFAULT_ARCHIVE_EXTRACT_CONCURRENCY,
    DEFAULT_ARCHIVE_MAX_DEPTH, DEFAULT_CONNECTION_READ_TIMEOUT_SECS, DEFAULT_MAX_CONNECTIONS,
    DEFAULT_PACKAGE_CONCURRENCY, DEFAULT_SEARCH_CONCURRENCY, DEFAULT_TASK_QUEUE_LIMIT,
    DEFAULT_TASK_WAIT_TIMEOUT_SECS, FolderZipLimits, FormatLimits, Limits, TaskLimits,
    TrafficLimits, default_archive_max_entries, default_format_max_concurrency, parse_size_for,
    text_archive_cache_bytes, text_archive_max_bytes, text_archive_max_entry_bytes,
    text_archive_max_extracted_bytes, text_folder_zip_max_bytes, text_format_max_output_bytes,
};
use crate::core::roots::{self, RootSet};

pub(crate) const DEFAULT_HOST: &str = "127.0.0.1";
pub(crate) const DEFAULT_PORT: u16 = 8000;
pub(crate) const DEFAULT_MAX_PREVIEW: &str = "20M";

/// Complete validated-input DTO for one run unit (values before stored merge).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConfigInput {
    pub host: String,
    pub port: u16,
    pub root: Vec<String>,
    pub max_preview: String,
    pub export_max_bytes: String,
    pub export_max_pages: u32,
    pub export_max_depth: u32,
    pub archive_max_depth: u32,
    pub archive_max_bytes: String,
    pub archive_max_extracted_bytes: String,
    pub archive_max_entries: usize,
    pub archive_max_entry_bytes: String,
    pub archive_cache_bytes: String,
    pub folder_zip_max_bytes: String,
    pub format_max_output_bytes: String,
    pub format_max_concurrency: usize,
    pub max_connections: u32,
    pub connection_read_timeout_secs: u32,
    pub archive_extract_concurrency: u32,
    pub search_concurrency: u32,
    pub package_concurrency: u32,
    pub task_queue_limit: u32,
    pub task_wait_timeout_secs: u32,
    pub tls_cert: Option<PathBuf>,
    pub tls_key: Option<PathBuf>,
    pub verbose: bool,
}

impl Default for ConfigInput {
    fn default() -> Self {
        Self::defaults()
    }
}

impl ConfigInput {
    /// Built-in defaults (single place for settings-page baselines and the
    /// global settings process; CLI flag defaults mirror the same constants).
    pub fn defaults() -> Self {
        Self {
            host: DEFAULT_HOST.to_string(),
            port: DEFAULT_PORT,
            root: Vec::new(),
            max_preview: DEFAULT_MAX_PREVIEW.to_string(),
            export_max_bytes: export_rules::export_default_max_bytes_text(),
            export_max_pages: export_rules::export_default_max_pages(),
            export_max_depth: export_rules::export_default_max_depth(),
            archive_max_depth: DEFAULT_ARCHIVE_MAX_DEPTH,
            archive_max_bytes: text_archive_max_bytes(),
            archive_max_extracted_bytes: text_archive_max_extracted_bytes(),
            archive_max_entries: default_archive_max_entries(),
            archive_max_entry_bytes: text_archive_max_entry_bytes(),
            archive_cache_bytes: text_archive_cache_bytes(),
            folder_zip_max_bytes: text_folder_zip_max_bytes(),
            format_max_output_bytes: text_format_max_output_bytes(),
            format_max_concurrency: default_format_max_concurrency(),
            max_connections: DEFAULT_MAX_CONNECTIONS,
            connection_read_timeout_secs: DEFAULT_CONNECTION_READ_TIMEOUT_SECS,
            archive_extract_concurrency: DEFAULT_ARCHIVE_EXTRACT_CONCURRENCY,
            search_concurrency: DEFAULT_SEARCH_CONCURRENCY,
            package_concurrency: DEFAULT_PACKAGE_CONCURRENCY,
            task_queue_limit: DEFAULT_TASK_QUEUE_LIMIT,
            task_wait_timeout_secs: DEFAULT_TASK_WAIT_TIMEOUT_SECS,
            tls_cert: None,
            tls_key: None,
            verbose: false,
        }
    }

    /// Resolve and validate explicit --root values, or the current directory
    /// when no root was passed on the command line.
    pub fn resolve_roots(&self) -> Result<RootSet> {
        if self.root.is_empty() {
            roots::default_root_set().map_err(anyhow::Error::from)
        } else {
            roots::roots_from_cli_values(&self.root).map_err(anyhow::Error::from)
        }
    }

    /// Parse --max-preview into bytes. Supports bare bytes, K, M, G (case-insensitive).
    pub fn max_preview_bytes(&self) -> Result<u64> {
        parse_size_for(&self.max_preview, "--max-preview")
    }

    /// Parse --export-max-bytes into bytes. Supports bare bytes, K, M, G; 0 = unlimited.
    pub fn export_max_bytes_value(&self) -> Result<u64> {
        parse_size_for(&self.export_max_bytes, "--export-max-bytes")
    }

    /// Parse and validate the resource limits (#207). Unlike --max-preview
    /// and --export-max-*, zero is rejected instead of meaning unlimited.
    pub fn limits(&self) -> Result<Limits> {
        let limits = Limits {
            archive: ArchiveLimits {
                max_bytes: parse_size_for(&self.archive_max_bytes, "--archive-max-bytes")?,
                max_extracted_bytes: parse_size_for(
                    &self.archive_max_extracted_bytes,
                    "--archive-max-extracted-bytes",
                )?,
                max_entries: self.archive_max_entries,
                max_entry_bytes: parse_size_for(
                    &self.archive_max_entry_bytes,
                    "--archive-max-entry-bytes",
                )?,
                cache_bytes: parse_size_for(&self.archive_cache_bytes, "--archive-cache-bytes")?,
            },
            folder_zip: FolderZipLimits {
                max_bytes: parse_size_for(&self.folder_zip_max_bytes, "--folder-zip-max-bytes")?,
            },
            format: FormatLimits {
                max_output_bytes: parse_size_for(
                    &self.format_max_output_bytes,
                    "--format-max-output-bytes",
                )?,
                max_concurrency: self.format_max_concurrency,
            },
            traffic: TrafficLimits {
                connections: ConnectionLimits {
                    max_connections: self.max_connections,
                    read_timeout_secs: self.connection_read_timeout_secs,
                },
                tasks: TaskLimits {
                    archive_extract_concurrency: self.archive_extract_concurrency,
                    search_concurrency: self.search_concurrency,
                    package_concurrency: self.package_concurrency,
                    queue_limit: self.task_queue_limit,
                    wait_timeout_secs: self.task_wait_timeout_secs,
                },
            },
        };
        limits.validate().map_err(anyhow::Error::msg)?;
        Ok(limits)
    }

    /// TLS needs both certificate and private key; one without the other is an error.
    pub fn tls_files(&self) -> Result<Option<(&Path, &Path)>> {
        let cert = self
            .tls_cert
            .as_deref()
            .filter(|path| !path.as_os_str().is_empty());
        let key = self
            .tls_key
            .as_deref()
            .filter(|path| !path.as_os_str().is_empty());
        match (cert, key) {
            (None, None) => Ok(None),
            (Some(cert), Some(key)) => Ok(Some((cert, key))),
            _ => bail!(
                "TLS 启动信息不完整：必须同时指定 --tls-cert 和 --tls-key，只提供其中一个无法启动"
            ),
        }
    }
}
