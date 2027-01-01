//! User-tunable resource and behavior limits (#207).
//!
//! Every limit here can be set from the command line, persisted in a profile's
//! `settings.toml`, or edited from the settings page. Defaults match the
//! historical hard-coded constants exactly. Unlike `--max-preview` and
//! `--export-max-*`, none of these limits accept `0` as "unlimited": a zero
//! value would either disable a safety bound or make the feature unusable, so
//! validation rejects it explicitly instead of silently broadening the limit.

use anyhow::{Context, bail};

/// Archive container size limit (bytes).
pub const DEFAULT_ARCHIVE_MAX_BYTES: u64 = 200 * 1024 * 1024;
/// Total extracted bytes per archive.
pub const DEFAULT_ARCHIVE_MAX_EXTRACTED_BYTES: u64 = 1024 * 1024 * 1024;
/// Maximum number of entries in one archive.
pub const DEFAULT_ARCHIVE_MAX_ENTRIES: usize = 20_000;
/// Maximum size of a single extracted entry (bytes).
pub const DEFAULT_ARCHIVE_MAX_ENTRY_BYTES: u64 = 100 * 1024 * 1024;
/// Total extracted cache budget across archives (bytes).
pub const DEFAULT_ARCHIVE_CACHE_BYTES: u64 = 4 * 1024 * 1024 * 1024;
/// Temp zip size cap for folder download (per token and total).
pub const DEFAULT_FOLDER_ZIP_MAX_BYTES: u64 = 256 * 1024 * 1024;
/// Formatter executable upload cap in the settings page.
pub const DEFAULT_FORMAT_MAX_UPLOAD_BYTES: u64 = 256 * 1024 * 1024;
/// System formatter stdout cap.
pub const DEFAULT_FORMAT_MAX_OUTPUT_BYTES: u64 = 32 * 1024 * 1024;
/// System formatter concurrent process cap.
pub const DEFAULT_FORMAT_MAX_CONCURRENCY: usize = 2;
/// Connection and heavy-task limits. Defaults come from the minimum-supported
/// configuration load test (2C/2G Docker Ubuntu; 1C/2G fails CPU); they are
/// recommended starting values, not performance promises. The only upper
/// bound is the u32 storage maximum (see docs/testing/README.md).
pub const DEFAULT_MAX_CONNECTIONS: u32 = 256;
pub const DEFAULT_CONNECTION_READ_TIMEOUT_SECS: u32 = 15;
pub const DEFAULT_ARCHIVE_EXTRACT_CONCURRENCY: u32 = 4;
pub const DEFAULT_SEARCH_CONCURRENCY: u32 = 4;
pub const DEFAULT_PACKAGE_CONCURRENCY: u32 = 1;
pub const DEFAULT_TASK_QUEUE_LIMIT: u32 = 16;
pub const DEFAULT_TASK_WAIT_TIMEOUT_SECS: u32 = 15;

/// Hard upper bounds kept so a typo cannot effectively disable a safety cap.
pub const MAX_FORMAT_CONCURRENCY: usize = 16;

/// Text defaults persisted into `settings.toml` and shown by the settings page.
pub const TEXT_ARCHIVE_MAX_BYTES: &str = "200M";
pub const TEXT_ARCHIVE_MAX_EXTRACTED_BYTES: &str = "1G";
pub const TEXT_ARCHIVE_MAX_ENTRY_BYTES: &str = "100M";
pub const TEXT_ARCHIVE_CACHE_BYTES: &str = "4G";
pub const TEXT_FOLDER_ZIP_MAX_BYTES: &str = "256M";
pub const TEXT_FORMAT_MAX_UPLOAD_BYTES: &str = "256M";
pub const TEXT_FORMAT_MAX_OUTPUT_BYTES: &str = "32M";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ArchiveLimits {
    pub max_bytes: u64,
    pub max_extracted_bytes: u64,
    pub max_entries: usize,
    pub max_entry_bytes: u64,
    pub cache_bytes: u64,
}

impl Default for ArchiveLimits {
    fn default() -> Self {
        Self {
            max_bytes: DEFAULT_ARCHIVE_MAX_BYTES,
            max_extracted_bytes: DEFAULT_ARCHIVE_MAX_EXTRACTED_BYTES,
            max_entries: DEFAULT_ARCHIVE_MAX_ENTRIES,
            max_entry_bytes: DEFAULT_ARCHIVE_MAX_ENTRY_BYTES,
            cache_bytes: DEFAULT_ARCHIVE_CACHE_BYTES,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FolderZipLimits {
    pub max_bytes: u64,
}

impl Default for FolderZipLimits {
    fn default() -> Self {
        Self {
            max_bytes: DEFAULT_FOLDER_ZIP_MAX_BYTES,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FormatLimits {
    pub max_output_bytes: u64,
    pub max_concurrency: usize,
}

impl Default for FormatLimits {
    fn default() -> Self {
        Self {
            max_output_bytes: DEFAULT_FORMAT_MAX_OUTPUT_BYTES,
            max_concurrency: DEFAULT_FORMAT_MAX_CONCURRENCY,
        }
    }
}

/// Instance-wide connection protection. No per-IP limits are applied.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ConnectionLimits {
    pub max_connections: u32,
    pub read_timeout_secs: u32,
}

impl Default for ConnectionLimits {
    fn default() -> Self {
        Self {
            max_connections: DEFAULT_MAX_CONNECTIONS,
            read_timeout_secs: DEFAULT_CONNECTION_READ_TIMEOUT_SECS,
        }
    }
}

/// Heavy-task hard caps (archive extraction, search, packaging/offline
/// export) plus the shared bounded wait queue. All values are global; there
/// is no per-IP accounting.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TaskLimits {
    pub archive_extract_concurrency: u32,
    pub search_concurrency: u32,
    pub package_concurrency: u32,
    pub queue_limit: u32,
    pub wait_timeout_secs: u32,
}

impl Default for TaskLimits {
    fn default() -> Self {
        Self {
            archive_extract_concurrency: DEFAULT_ARCHIVE_EXTRACT_CONCURRENCY,
            search_concurrency: DEFAULT_SEARCH_CONCURRENCY,
            package_concurrency: DEFAULT_PACKAGE_CONCURRENCY,
            queue_limit: DEFAULT_TASK_QUEUE_LIMIT,
            wait_timeout_secs: DEFAULT_TASK_WAIT_TIMEOUT_SECS,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct TrafficLimits {
    pub connections: ConnectionLimits,
    pub tasks: TaskLimits,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Limits {
    pub archive: ArchiveLimits,
    pub folder_zip: FolderZipLimits,
    pub format: FormatLimits,
    pub traffic: TrafficLimits,
}

impl Limits {
    /// Validate the effective limits. All values must be positive; `0` never
    /// means unlimited here. Format caps also have hard upper bounds so a
    /// malformed profile cannot turn a process guard off.
    pub fn validate(&self) -> Result<(), String> {
        let archive = &self.archive;
        if archive.max_bytes == 0 {
            return Err("压缩包最大体积上限必须大于 0".to_string());
        }
        if archive.max_extracted_bytes == 0 {
            return Err("压缩包解压后总量上限必须大于 0".to_string());
        }
        if archive.max_entries == 0 {
            return Err("压缩包最多条目数必须大于 0".to_string());
        }
        if archive.max_entry_bytes == 0 {
            return Err("压缩包单条目大小上限必须大于 0".to_string());
        }
        if archive.cache_bytes == 0 {
            return Err("压缩包解压缓存上限必须大于 0".to_string());
        }
        if self.folder_zip.max_bytes == 0 {
            return Err("文件夹打包临时 zip 上限必须大于 0".to_string());
        }
        let format = &self.format;
        if format.max_output_bytes == 0 {
            return Err("格式化输出上限必须大于 0".to_string());
        }
        check_range(
            format.max_concurrency,
            1,
            MAX_FORMAT_CONCURRENCY,
            "格式化并发数",
        )?;
        let connections = &self.traffic.connections;
        if connections.max_connections == 0 {
            return Err("最大连接数必须是 1–4294967295 的整数".to_string());
        }
        if connections.read_timeout_secs == 0 {
            return Err("连接读超时必须是 1–4294967295 的整数（秒）".to_string());
        }
        let tasks = &self.traffic.tasks;
        for (value, message) in [
            (
                tasks.archive_extract_concurrency,
                "压缩包解压并发必须是 1–4294967295 的整数",
            ),
            (
                tasks.search_concurrency,
                "搜索并发必须是 1–4294967295 的整数",
            ),
            (
                tasks.package_concurrency,
                "打包与离线导出并发必须是 1–4294967295 的整数",
            ),
        ] {
            if value == 0 {
                return Err(message.to_string());
            }
        }
        Ok(())
    }
}

fn check_range<T: PartialOrd + std::fmt::Display>(
    value: T,
    min: T,
    max: T,
    label: &str,
) -> Result<(), String> {
    if value < min {
        return Err(format!("{label}必须大于 0"));
    }
    if value > max {
        return Err(format!("{label}不能超过 {max}"));
    }
    Ok(())
}

/// Human-readable byte label used in limit error messages and the settings
/// page. Keeps the historical `format_size` output for KB and above.
pub fn size_label(bytes: u64) -> String {
    if bytes < 1024 {
        return format!("{bytes} 字节");
    }
    const KIB: u64 = 1024;
    const UNITS: [&str; 5] = ["KB", "MB", "GB", "TB", "PB"];
    let mut value = bytes as f64 / KIB as f64;
    let mut unit = 0usize;
    while value >= 1024.0 && unit + 1 < UNITS.len() {
        value /= 1024.0;
        unit += 1;
    }
    let mut rounded = (value * 10.0).round() / 10.0;
    if rounded >= 1024.0 && unit + 1 < UNITS.len() {
        rounded /= 1024.0;
        unit += 1;
        rounded = (rounded * 10.0).round() / 10.0;
    }
    if rounded.fract() == 0.0 {
        format!("{} {}", rounded as u64, UNITS[unit])
    } else {
        format!("{rounded:.1} {}", UNITS[unit])
    }
}

// Serde defaults for `EffectiveSettings`: runtime records written before the
// limits existed still load with the historical defaults instead of failing.
macro_rules! text_default {
    ($name:ident, $value:expr) => {
        pub fn $name() -> String {
            $value.to_string()
        }
    };
}

text_default!(text_archive_max_bytes, TEXT_ARCHIVE_MAX_BYTES);
text_default!(
    text_archive_max_extracted_bytes,
    TEXT_ARCHIVE_MAX_EXTRACTED_BYTES
);
text_default!(text_archive_max_entry_bytes, TEXT_ARCHIVE_MAX_ENTRY_BYTES);
text_default!(text_archive_cache_bytes, TEXT_ARCHIVE_CACHE_BYTES);
text_default!(text_folder_zip_max_bytes, TEXT_FOLDER_ZIP_MAX_BYTES);
text_default!(text_format_max_output_bytes, TEXT_FORMAT_MAX_OUTPUT_BYTES);
pub fn default_archive_max_entries() -> usize {
    DEFAULT_ARCHIVE_MAX_ENTRIES
}
pub fn default_format_max_concurrency() -> usize {
    DEFAULT_FORMAT_MAX_CONCURRENCY
}
pub fn default_max_connections() -> u32 {
    DEFAULT_MAX_CONNECTIONS
}
pub fn default_connection_read_timeout_secs() -> u32 {
    DEFAULT_CONNECTION_READ_TIMEOUT_SECS
}
pub fn default_archive_extract_concurrency() -> u32 {
    DEFAULT_ARCHIVE_EXTRACT_CONCURRENCY
}
pub fn default_search_concurrency() -> u32 {
    DEFAULT_SEARCH_CONCURRENCY
}
pub fn default_package_concurrency() -> u32 {
    DEFAULT_PACKAGE_CONCURRENCY
}
pub fn default_task_queue_limit() -> u32 {
    DEFAULT_TASK_QUEUE_LIMIT
}
pub fn default_task_wait_timeout_secs() -> u32 {
    DEFAULT_TASK_WAIT_TIMEOUT_SECS
}

/// Parse a human-readable size such as `512K`, `20M` or `2G` into bytes.
///
/// `flag` names the option in diagnostics (for example `--max-preview`).
/// This lives in `limits` rather than `cli` so shared formatter settings can
/// parse their upload cap without depending on the CLI module.
pub fn parse_size_for(raw: &str, flag: &str) -> anyhow::Result<u64> {
    let text = raw.trim();
    if text.is_empty() {
        bail!("{flag} 不能为空");
    }
    if text == "0" {
        return Ok(0);
    }
    let (number, multiplier) = match text.chars().last().map(|c| c.to_ascii_uppercase()) {
        Some('K') => (&text[..text.len() - 1], 1024u64),
        Some('M') => (&text[..text.len() - 1], 1024u64 * 1024),
        Some('G') => (&text[..text.len() - 1], 1024u64 * 1024 * 1024),
        _ => (text, 1),
    };
    let value: u64 = number
        .trim()
        .parse()
        .with_context(|| format!("无效的 {flag}: {raw}"))?;
    value
        .checked_mul(multiplier)
        .with_context(|| format!("{flag} 溢出: {raw}"))
}

/// Default maximum archive nesting layers (outermost archive = layer 1).
pub const DEFAULT_ARCHIVE_MAX_DEPTH: u32 = 2;
