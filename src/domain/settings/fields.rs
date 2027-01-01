//! Single field metadata registry for the settings form, help, baseline,
//! validation metadata and completeness guard.
//!
//! Every persisted scalar field, TLS/root/plugin family and form-only field is
//! described once here: its form/error field name, typed id, help key, kind,
//! validation rule, range bounds, zero policy and diff baseline participation.
//! Server validation, help lookup and the frontend metadata manifest derive
//! from this table so a new field cannot silently bypass them.

use serde::Serialize;

/// Field kinds exposed in the metadata manifest.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FieldKind {
    Host,
    Port,
    Size,
    Integer,
    Checkbox,
    RootList,
    PluginList,
    TlsPath,
}

/// Validation rule exposed in the metadata manifest.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FieldValidation {
    Host,
    Port,
    PositiveInt,
    NonNegativeInt,
    Size,
    IntRange,
    AbsolutePath,
    None,
}

/// Typed help keys for the settings field help table. The variant order is the
/// table order in settings_help; every key must map to exactly one entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum HelpKey {
    Host,
    Port,
    Root,
    MaxPreview,
    ArchiveMaxDepth,
    ExportMaxBytes,
    ExportMaxPages,
    ExportMaxDepth,
    ArchiveMaxBytes,
    ArchiveMaxExtractedBytes,
    ArchiveMaxEntries,
    ArchiveMaxEntryBytes,
    ArchiveCacheBytes,
    FolderZipMaxBytes,
    FormatMaxUploadBytes,
    FormatMaxOutputBytes,
    FormatMaxConcurrency,
    MaxConnections,
    ConnectionReadTimeoutSecs,
    ArchiveExtractConcurrency,
    SearchConcurrency,
    PackageConcurrency,
    TaskQueueLimit,
    TaskWaitTimeoutSecs,
    TlsCertPath,
    TlsKeyPath,
    TlsClear,
    Verbose,
}

impl HelpKey {
    pub const COUNT: usize = 28;

    pub const ALL: [HelpKey; Self::COUNT] = [
        HelpKey::Host,
        HelpKey::Port,
        HelpKey::Root,
        HelpKey::MaxPreview,
        HelpKey::ArchiveMaxDepth,
        HelpKey::ExportMaxBytes,
        HelpKey::ExportMaxPages,
        HelpKey::ExportMaxDepth,
        HelpKey::ArchiveMaxBytes,
        HelpKey::ArchiveMaxExtractedBytes,
        HelpKey::ArchiveMaxEntries,
        HelpKey::ArchiveMaxEntryBytes,
        HelpKey::ArchiveCacheBytes,
        HelpKey::FolderZipMaxBytes,
        HelpKey::FormatMaxUploadBytes,
        HelpKey::FormatMaxOutputBytes,
        HelpKey::FormatMaxConcurrency,
        HelpKey::MaxConnections,
        HelpKey::ConnectionReadTimeoutSecs,
        HelpKey::ArchiveExtractConcurrency,
        HelpKey::SearchConcurrency,
        HelpKey::PackageConcurrency,
        HelpKey::TaskQueueLimit,
        HelpKey::TaskWaitTimeoutSecs,
        HelpKey::TlsCertPath,
        HelpKey::TlsKeyPath,
        HelpKey::TlsClear,
        HelpKey::Verbose,
    ];

    /// Dense table index; exhaustive match makes the enum the compile-time
    /// coverage source for the help table.
    pub const fn index(self) -> usize {
        match self {
            HelpKey::Host => 0,
            HelpKey::Port => 1,
            HelpKey::Root => 2,
            HelpKey::MaxPreview => 3,
            HelpKey::ArchiveMaxDepth => 4,
            HelpKey::ExportMaxBytes => 5,
            HelpKey::ExportMaxPages => 6,
            HelpKey::ExportMaxDepth => 7,
            HelpKey::ArchiveMaxBytes => 8,
            HelpKey::ArchiveMaxExtractedBytes => 9,
            HelpKey::ArchiveMaxEntries => 10,
            HelpKey::ArchiveMaxEntryBytes => 11,
            HelpKey::ArchiveCacheBytes => 12,
            HelpKey::FolderZipMaxBytes => 13,
            HelpKey::FormatMaxUploadBytes => 14,
            HelpKey::FormatMaxOutputBytes => 15,
            HelpKey::FormatMaxConcurrency => 16,
            HelpKey::MaxConnections => 17,
            HelpKey::ConnectionReadTimeoutSecs => 18,
            HelpKey::ArchiveExtractConcurrency => 19,
            HelpKey::SearchConcurrency => 20,
            HelpKey::PackageConcurrency => 21,
            HelpKey::TaskQueueLimit => 22,
            HelpKey::TaskWaitTimeoutSecs => 23,
            HelpKey::TlsCertPath => 24,
            HelpKey::TlsKeyPath => 25,
            HelpKey::TlsClear => 26,
            HelpKey::Verbose => 27,
        }
    }

    pub const fn key(self) -> &'static str {
        match self {
            HelpKey::Host => "host",
            HelpKey::Port => "port",
            HelpKey::Root => "root",
            HelpKey::MaxPreview => "max_preview",
            HelpKey::ArchiveMaxDepth => "archive_max_depth",
            HelpKey::ExportMaxBytes => "export_max_bytes",
            HelpKey::ExportMaxPages => "export_max_pages",
            HelpKey::ExportMaxDepth => "export_max_depth",
            HelpKey::ArchiveMaxBytes => "archive_max_bytes",
            HelpKey::ArchiveMaxExtractedBytes => "archive_max_extracted_bytes",
            HelpKey::ArchiveMaxEntries => "archive_max_entries",
            HelpKey::ArchiveMaxEntryBytes => "archive_max_entry_bytes",
            HelpKey::ArchiveCacheBytes => "archive_cache_bytes",
            HelpKey::FolderZipMaxBytes => "folder_zip_max_bytes",
            HelpKey::FormatMaxUploadBytes => "format_max_upload_bytes",
            HelpKey::FormatMaxOutputBytes => "format_max_output_bytes",
            HelpKey::FormatMaxConcurrency => "format_max_concurrency",
            HelpKey::MaxConnections => "max_connections",
            HelpKey::ConnectionReadTimeoutSecs => "connection_read_timeout_secs",
            HelpKey::ArchiveExtractConcurrency => "archive_extract_concurrency",
            HelpKey::SearchConcurrency => "search_concurrency",
            HelpKey::PackageConcurrency => "package_concurrency",
            HelpKey::TaskQueueLimit => "task_queue_limit",
            HelpKey::TaskWaitTimeoutSecs => "task_wait_timeout_secs",
            HelpKey::TlsCertPath => "tls_cert_path",
            HelpKey::TlsKeyPath => "tls_key_path",
            HelpKey::TlsClear => "tls_clear",
            HelpKey::Verbose => "verbose",
        }
    }
}

/// Typed form field identifier used by structured save errors. Static fields
/// have dedicated variants; dynamic root/formatter fields carry their id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FieldId {
    Host,
    Port,
    Roots,
    Plugins,
    MaxPreview,
    ExportMaxBytes,
    ExportMaxPages,
    ExportMaxDepth,
    ArchiveMaxDepth,
    Verbose,
    ArchiveMaxBytes,
    ArchiveMaxExtractedBytes,
    ArchiveMaxEntries,
    ArchiveMaxEntryBytes,
    ArchiveCacheBytes,
    FolderZipMaxBytes,
    FormatMaxOutputBytes,
    FormatMaxConcurrency,
    MaxConnections,
    ConnectionReadTimeoutSecs,
    ArchiveExtractConcurrency,
    SearchConcurrency,
    PackageConcurrency,
    TaskQueueLimit,
    TaskWaitTimeoutSecs,
    TlsCertPath,
    TlsKeyPath,
    TlsClear,
    FormatterPath(String),
    FormatMaxUploadBytesValue,
    RootRows,
    RootName(String),
    RootPath(String),
    Other(String),
}

impl FieldId {
    /// Map a form/error field name to its typed id. Dynamic families carry
    /// their suffix; unknown names stay lossless in Other.
    pub fn from_name(name: &str) -> Self {
        if let Some(rest) = name.strip_prefix("formatter_path_") {
            return FieldId::FormatterPath(rest.to_string());
        }
        if let Some(rest) = name.strip_prefix("root_name_") {
            return FieldId::RootName(rest.to_string());
        }
        if let Some(rest) = name.strip_prefix("root_path_") {
            return FieldId::RootPath(rest.to_string());
        }
        match name {
            "host" => FieldId::Host,
            "port" => FieldId::Port,
            "roots" | "root" => FieldId::Roots,
            "plugins" | "plugins_form" => FieldId::Plugins,
            "max_preview" | "max_preview_value" => FieldId::MaxPreview,
            "export_max_bytes" | "export_max_bytes_value" => FieldId::ExportMaxBytes,
            "export_max_pages" => FieldId::ExportMaxPages,
            "export_max_depth" => FieldId::ExportMaxDepth,
            "archive_max_depth" => FieldId::ArchiveMaxDepth,
            "verbose" => FieldId::Verbose,
            "archive_max_bytes" | "archive_max_bytes_value" => FieldId::ArchiveMaxBytes,
            "archive_max_extracted_bytes" | "archive_max_extracted_bytes_value" => {
                FieldId::ArchiveMaxExtractedBytes
            }
            "archive_max_entries" => FieldId::ArchiveMaxEntries,
            "archive_max_entry_bytes" | "archive_max_entry_bytes_value" => {
                FieldId::ArchiveMaxEntryBytes
            }
            "archive_cache_bytes" | "archive_cache_bytes_value" => FieldId::ArchiveCacheBytes,
            "folder_zip_max_bytes" | "folder_zip_max_bytes_value" => FieldId::FolderZipMaxBytes,
            "format_max_upload_bytes" | "format_max_upload_bytes_value" => {
                FieldId::FormatMaxUploadBytesValue
            }
            "format_max_output_bytes" | "format_max_output_bytes_value" => {
                FieldId::FormatMaxOutputBytes
            }
            "format_max_concurrency" => FieldId::FormatMaxConcurrency,
            "max_connections" => FieldId::MaxConnections,
            "connection_read_timeout_secs" => FieldId::ConnectionReadTimeoutSecs,
            "archive_extract_concurrency" => FieldId::ArchiveExtractConcurrency,
            "search_concurrency" => FieldId::SearchConcurrency,
            "package_concurrency" => FieldId::PackageConcurrency,
            "task_queue_limit" => FieldId::TaskQueueLimit,
            "task_wait_timeout_secs" => FieldId::TaskWaitTimeoutSecs,
            "tls_cert_path" => FieldId::TlsCertPath,
            "tls_key_path" => FieldId::TlsKeyPath,
            "tls_clear" => FieldId::TlsClear,
            "root_rows" => FieldId::RootRows,
            other => FieldId::Other(other.to_string()),
        }
    }

    /// The HTML/JSON field name the dialog targets. Size fields point at their
    /// visible value input; dynamic families reconstruct the full name.
    pub fn as_field_name(&self) -> String {
        match self {
            FieldId::Host => "host".to_string(),
            FieldId::Port => "port".to_string(),
            FieldId::Roots => "roots".to_string(),
            FieldId::Plugins => "plugins_form".to_string(),
            FieldId::MaxPreview => "max_preview_value".to_string(),
            FieldId::ExportMaxBytes => "export_max_bytes_value".to_string(),
            FieldId::ExportMaxPages => "export_max_pages".to_string(),
            FieldId::ExportMaxDepth => "export_max_depth".to_string(),
            FieldId::ArchiveMaxDepth => "archive_max_depth".to_string(),
            FieldId::Verbose => "verbose".to_string(),
            FieldId::ArchiveMaxBytes => "archive_max_bytes_value".to_string(),
            FieldId::ArchiveMaxExtractedBytes => "archive_max_extracted_bytes_value".to_string(),
            FieldId::ArchiveMaxEntries => "archive_max_entries".to_string(),
            FieldId::ArchiveMaxEntryBytes => "archive_max_entry_bytes_value".to_string(),
            FieldId::ArchiveCacheBytes => "archive_cache_bytes_value".to_string(),
            FieldId::FolderZipMaxBytes => "folder_zip_max_bytes_value".to_string(),
            FieldId::FormatMaxOutputBytes => "format_max_output_bytes_value".to_string(),
            FieldId::FormatMaxConcurrency => "format_max_concurrency".to_string(),
            FieldId::MaxConnections => "max_connections".to_string(),
            FieldId::ConnectionReadTimeoutSecs => "connection_read_timeout_secs".to_string(),
            FieldId::ArchiveExtractConcurrency => "archive_extract_concurrency".to_string(),
            FieldId::SearchConcurrency => "search_concurrency".to_string(),
            FieldId::PackageConcurrency => "package_concurrency".to_string(),
            FieldId::TaskQueueLimit => "task_queue_limit".to_string(),
            FieldId::TaskWaitTimeoutSecs => "task_wait_timeout_secs".to_string(),
            FieldId::TlsCertPath => "tls_cert_path".to_string(),
            FieldId::TlsKeyPath => "tls_key_path".to_string(),
            FieldId::TlsClear => "tls_clear".to_string(),
            FieldId::FormatterPath(command) => format!("formatter_path_{command}"),
            FieldId::FormatMaxUploadBytesValue => "format_max_upload_bytes_value".to_string(),
            FieldId::RootRows => "root_rows".to_string(),
            FieldId::RootName(id) => format!("root_name_{id}"),
            FieldId::RootPath(id) => format!("root_path_{id}"),
            FieldId::Other(name) => name.clone(),
        }
    }

    /// Help key for a field, when the field has a help entry.
    pub fn help(&self) -> Option<HelpKey> {
        match self {
            FieldId::Host => Some(HelpKey::Host),
            FieldId::Port => Some(HelpKey::Port),
            FieldId::Roots => Some(HelpKey::Root),
            FieldId::MaxPreview => Some(HelpKey::MaxPreview),
            FieldId::ExportMaxBytes => Some(HelpKey::ExportMaxBytes),
            FieldId::ExportMaxPages => Some(HelpKey::ExportMaxPages),
            FieldId::ExportMaxDepth => Some(HelpKey::ExportMaxDepth),
            FieldId::ArchiveMaxDepth => Some(HelpKey::ArchiveMaxDepth),
            FieldId::Verbose => Some(HelpKey::Verbose),
            FieldId::ArchiveMaxBytes => Some(HelpKey::ArchiveMaxBytes),
            FieldId::ArchiveMaxExtractedBytes => Some(HelpKey::ArchiveMaxExtractedBytes),
            FieldId::ArchiveMaxEntries => Some(HelpKey::ArchiveMaxEntries),
            FieldId::ArchiveMaxEntryBytes => Some(HelpKey::ArchiveMaxEntryBytes),
            FieldId::ArchiveCacheBytes => Some(HelpKey::ArchiveCacheBytes),
            FieldId::FolderZipMaxBytes => Some(HelpKey::FolderZipMaxBytes),
            FieldId::FormatMaxUploadBytesValue => Some(HelpKey::FormatMaxUploadBytes),
            FieldId::FormatMaxOutputBytes => Some(HelpKey::FormatMaxOutputBytes),
            FieldId::FormatMaxConcurrency => Some(HelpKey::FormatMaxConcurrency),
            FieldId::MaxConnections => Some(HelpKey::MaxConnections),
            FieldId::ConnectionReadTimeoutSecs => Some(HelpKey::ConnectionReadTimeoutSecs),
            FieldId::ArchiveExtractConcurrency => Some(HelpKey::ArchiveExtractConcurrency),
            FieldId::SearchConcurrency => Some(HelpKey::SearchConcurrency),
            FieldId::PackageConcurrency => Some(HelpKey::PackageConcurrency),
            FieldId::TaskQueueLimit => Some(HelpKey::TaskQueueLimit),
            FieldId::TaskWaitTimeoutSecs => Some(HelpKey::TaskWaitTimeoutSecs),
            FieldId::TlsCertPath => Some(HelpKey::TlsCertPath),
            FieldId::TlsKeyPath => Some(HelpKey::TlsKeyPath),
            FieldId::TlsClear => Some(HelpKey::TlsClear),
            _ => None,
        }
    }
}

impl From<&str> for FieldId {
    fn from(value: &str) -> Self {
        FieldId::from_name(value)
    }
}

impl From<String> for FieldId {
    fn from(value: String) -> Self {
        FieldId::from_name(&value)
    }
}

impl From<&String> for FieldId {
    fn from(value: &String) -> Self {
        FieldId::from_name(value)
    }
}

/// A settings save failure with an optional structured form field to reveal
/// and focus. Message text, status codes and the rendered field name stay
/// unchanged; only the field identity is typed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SettingsFormError {
    pub message: String,
    pub field: Option<FieldId>,
}

impl SettingsFormError {
    pub fn plain(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            field: None,
        }
    }

    pub fn field(message: impl Into<String>, field: impl Into<FieldId>) -> Self {
        Self {
            message: message.into(),
            field: Some(field.into()),
        }
    }
}

/// One field's metadata row. Keys are form/base names; size fields emit a
/// value+unit pair whose error target is the value input.
#[derive(Debug, Clone, Copy)]
pub struct FieldMeta {
    pub name: &'static str,
    pub help: HelpKey,
    pub kind: FieldKind,
    pub validation: FieldValidation,
    pub label: &'static str,
    pub min: Option<&'static str>,
    pub max: Option<&'static str>,
    pub zero_allowed: bool,
    pub required: bool,
    pub size_pair: bool,
    /// "bytes" or "seconds" when the unit is meaningful; None otherwise.
    pub unit: Option<&'static str>,
    pub no_diff: bool,
    /// Key in serialized StoredSettings for persisted fields.
    pub stored_key: Option<&'static str>,
}

/// The single field metadata table.
pub const FIELDS: &[FieldMeta] = &[
    FieldMeta {
        name: "host",
        help: HelpKey::Host,
        kind: FieldKind::Host,
        validation: FieldValidation::Host,
        label: "监听地址",
        min: None,
        max: None,
        zero_allowed: false,
        required: true,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("host"),
    },
    FieldMeta {
        name: "port",
        help: HelpKey::Port,
        kind: FieldKind::Port,
        validation: FieldValidation::Port,
        label: "监听端口",
        min: Some("1"),
        max: Some("65535"),
        zero_allowed: false,
        required: true,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("port"),
    },
    FieldMeta {
        name: "roots",
        help: HelpKey::Root,
        kind: FieldKind::RootList,
        validation: FieldValidation::None,
        label: "根目录",
        min: None,
        max: None,
        zero_allowed: false,
        required: true,
        size_pair: false,
        unit: None,
        no_diff: true,
        stored_key: Some("roots"),
    },
    FieldMeta {
        name: "plugins",
        help: HelpKey::Root,
        kind: FieldKind::PluginList,
        validation: FieldValidation::None,
        label: "插件开关",
        min: None,
        max: None,
        zero_allowed: false,
        required: false,
        size_pair: false,
        unit: None,
        no_diff: true,
        stored_key: Some("plugins"),
    },
    FieldMeta {
        name: "max_preview",
        help: HelpKey::MaxPreview,
        kind: FieldKind::Size,
        validation: FieldValidation::Size,
        label: "预览上限",
        min: None,
        max: None,
        zero_allowed: true,
        required: true,
        size_pair: true,
        unit: Some("bytes"),
        no_diff: false,
        stored_key: Some("max_preview"),
    },
    FieldMeta {
        name: "export_max_bytes",
        help: HelpKey::ExportMaxBytes,
        kind: FieldKind::Size,
        validation: FieldValidation::Size,
        label: "导出资源上限",
        min: None,
        max: None,
        zero_allowed: true,
        required: true,
        size_pair: true,
        unit: Some("bytes"),
        no_diff: false,
        stored_key: Some("export_max_bytes"),
    },
    FieldMeta {
        name: "export_max_pages",
        help: HelpKey::ExportMaxPages,
        kind: FieldKind::Integer,
        validation: FieldValidation::NonNegativeInt,
        label: "导出最大页数",
        min: Some("0"),
        max: Some("4294967295"),
        zero_allowed: true,
        required: true,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("export_max_pages"),
    },
    FieldMeta {
        name: "export_max_depth",
        help: HelpKey::ExportMaxDepth,
        kind: FieldKind::Integer,
        validation: FieldValidation::NonNegativeInt,
        label: "导出最大深度",
        min: Some("0"),
        max: Some("4294967295"),
        zero_allowed: true,
        required: true,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("export_max_depth"),
    },
    FieldMeta {
        name: "archive_max_depth",
        help: HelpKey::ArchiveMaxDepth,
        kind: FieldKind::Integer,
        validation: FieldValidation::IntRange,
        label: "压缩包最大嵌套深度",
        min: Some("1"),
        max: Some("5"),
        zero_allowed: false,
        required: true,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("archive_max_depth"),
    },
    FieldMeta {
        name: "archive_max_bytes",
        help: HelpKey::ArchiveMaxBytes,
        kind: FieldKind::Size,
        validation: FieldValidation::Size,
        label: "压缩包最大体积",
        min: None,
        max: None,
        zero_allowed: false,
        required: true,
        size_pair: true,
        unit: Some("bytes"),
        no_diff: false,
        stored_key: Some("archive_max_bytes"),
    },
    FieldMeta {
        name: "archive_max_extracted_bytes",
        help: HelpKey::ArchiveMaxExtractedBytes,
        kind: FieldKind::Size,
        validation: FieldValidation::Size,
        label: "压缩包解压后总量上限",
        min: None,
        max: None,
        zero_allowed: false,
        required: true,
        size_pair: true,
        unit: Some("bytes"),
        no_diff: false,
        stored_key: Some("archive_max_extracted_bytes"),
    },
    FieldMeta {
        name: "archive_max_entries",
        help: HelpKey::ArchiveMaxEntries,
        kind: FieldKind::Integer,
        validation: FieldValidation::PositiveInt,
        label: "压缩包最多条目数",
        min: Some("1"),
        max: None,
        zero_allowed: false,
        required: true,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("archive_max_entries"),
    },
    FieldMeta {
        name: "archive_max_entry_bytes",
        help: HelpKey::ArchiveMaxEntryBytes,
        kind: FieldKind::Size,
        validation: FieldValidation::Size,
        label: "压缩包单条目大小上限",
        min: None,
        max: None,
        zero_allowed: false,
        required: true,
        size_pair: true,
        unit: Some("bytes"),
        no_diff: false,
        stored_key: Some("archive_max_entry_bytes"),
    },
    FieldMeta {
        name: "archive_cache_bytes",
        help: HelpKey::ArchiveCacheBytes,
        kind: FieldKind::Size,
        validation: FieldValidation::Size,
        label: "压缩包解压缓存上限",
        min: None,
        max: None,
        zero_allowed: false,
        required: true,
        size_pair: true,
        unit: Some("bytes"),
        no_diff: false,
        stored_key: Some("archive_cache_bytes"),
    },
    FieldMeta {
        name: "folder_zip_max_bytes",
        help: HelpKey::FolderZipMaxBytes,
        kind: FieldKind::Size,
        validation: FieldValidation::Size,
        label: "文件夹打包临时 zip 上限",
        min: None,
        max: None,
        zero_allowed: false,
        required: true,
        size_pair: true,
        unit: Some("bytes"),
        no_diff: false,
        stored_key: Some("folder_zip_max_bytes"),
    },
    FieldMeta {
        name: "format_max_output_bytes",
        help: HelpKey::FormatMaxOutputBytes,
        kind: FieldKind::Size,
        validation: FieldValidation::Size,
        label: "格式化输出上限",
        min: None,
        max: None,
        zero_allowed: false,
        required: true,
        size_pair: true,
        unit: Some("bytes"),
        no_diff: false,
        stored_key: Some("format_max_output_bytes"),
    },
    FieldMeta {
        name: "format_max_concurrency",
        help: HelpKey::FormatMaxConcurrency,
        kind: FieldKind::Integer,
        validation: FieldValidation::PositiveInt,
        label: "格式化并发数",
        min: Some("1"),
        max: Some("16"),
        zero_allowed: false,
        required: true,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("format_max_concurrency"),
    },
    FieldMeta {
        name: "max_connections",
        help: HelpKey::MaxConnections,
        kind: FieldKind::Integer,
        validation: FieldValidation::PositiveInt,
        label: "最大连接数",
        min: Some("1"),
        max: Some("4294967295"),
        zero_allowed: false,
        required: true,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("max_connections"),
    },
    FieldMeta {
        name: "connection_read_timeout_secs",
        help: HelpKey::ConnectionReadTimeoutSecs,
        kind: FieldKind::Integer,
        validation: FieldValidation::PositiveInt,
        label: "连接读超时",
        min: Some("1"),
        max: Some("4294967295"),
        zero_allowed: false,
        required: true,
        size_pair: false,
        unit: Some("seconds"),
        no_diff: false,
        stored_key: Some("connection_read_timeout_secs"),
    },
    FieldMeta {
        name: "archive_extract_concurrency",
        help: HelpKey::ArchiveExtractConcurrency,
        kind: FieldKind::Integer,
        validation: FieldValidation::PositiveInt,
        label: "压缩包解压并发",
        min: Some("1"),
        max: Some("4294967295"),
        zero_allowed: false,
        required: true,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("archive_extract_concurrency"),
    },
    FieldMeta {
        name: "search_concurrency",
        help: HelpKey::SearchConcurrency,
        kind: FieldKind::Integer,
        validation: FieldValidation::PositiveInt,
        label: "搜索并发",
        min: Some("1"),
        max: Some("4294967295"),
        zero_allowed: false,
        required: true,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("search_concurrency"),
    },
    FieldMeta {
        name: "package_concurrency",
        help: HelpKey::PackageConcurrency,
        kind: FieldKind::Integer,
        validation: FieldValidation::PositiveInt,
        label: "打包与离线导出并发",
        min: Some("1"),
        max: Some("4294967295"),
        zero_allowed: false,
        required: true,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("package_concurrency"),
    },
    FieldMeta {
        name: "task_queue_limit",
        help: HelpKey::TaskQueueLimit,
        kind: FieldKind::Integer,
        validation: FieldValidation::NonNegativeInt,
        label: "重任务等待队列",
        min: Some("0"),
        max: Some("4294967295"),
        zero_allowed: true,
        required: true,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("task_queue_limit"),
    },
    FieldMeta {
        name: "task_wait_timeout_secs",
        help: HelpKey::TaskWaitTimeoutSecs,
        kind: FieldKind::Integer,
        validation: FieldValidation::NonNegativeInt,
        label: "最长排队等待",
        min: Some("0"),
        max: Some("4294967295"),
        zero_allowed: true,
        required: true,
        size_pair: false,
        unit: Some("seconds"),
        no_diff: false,
        stored_key: Some("task_wait_timeout_secs"),
    },
    FieldMeta {
        name: "tls_cert_path",
        help: HelpKey::TlsCertPath,
        kind: FieldKind::TlsPath,
        validation: FieldValidation::AbsolutePath,
        label: "TLS 证书路径",
        min: None,
        max: None,
        zero_allowed: false,
        required: false,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("tls_cert"),
    },
    FieldMeta {
        name: "tls_key_path",
        help: HelpKey::TlsKeyPath,
        kind: FieldKind::TlsPath,
        validation: FieldValidation::AbsolutePath,
        label: "TLS 私钥路径",
        min: None,
        max: None,
        zero_allowed: false,
        required: false,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("tls_key"),
    },
    FieldMeta {
        name: "tls_clear",
        help: HelpKey::TlsClear,
        kind: FieldKind::Checkbox,
        validation: FieldValidation::None,
        label: "移除 TLS 配置",
        min: None,
        max: None,
        zero_allowed: false,
        required: false,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: None,
    },
    FieldMeta {
        name: "verbose",
        help: HelpKey::Verbose,
        kind: FieldKind::Checkbox,
        validation: FieldValidation::None,
        label: "访问日志",
        min: None,
        max: None,
        zero_allowed: false,
        required: false,
        size_pair: false,
        unit: None,
        no_diff: false,
        stored_key: Some("verbose"),
    },
    FieldMeta {
        name: "format_max_upload_bytes",
        help: HelpKey::FormatMaxUploadBytes,
        kind: FieldKind::Size,
        validation: FieldValidation::Size,
        label: "格式化器上传上限",
        min: None,
        max: None,
        zero_allowed: false,
        required: false,
        size_pair: true,
        unit: Some("bytes"),
        no_diff: false,
        stored_key: None,
    },
];

fn message_style(meta: &FieldMeta) -> &'static str {
    match meta.name {
        "host" => "host",
        "port" | "archive_max_depth" => "range",
        "archive_max_entries" => "positive",
        "format_max_concurrency" => "bounded",
        "max_connections"
        | "connection_read_timeout_secs"
        | "archive_extract_concurrency"
        | "search_concurrency"
        | "package_concurrency"
        | "task_queue_limit"
        | "task_wait_timeout_secs" => "range",
        "export_max_pages" | "export_max_depth" => "non_negative",
        "max_preview"
        | "export_max_bytes"
        | "archive_max_bytes"
        | "archive_max_extracted_bytes"
        | "archive_max_entry_bytes"
        | "archive_cache_bytes"
        | "folder_zip_max_bytes"
        | "format_max_output_bytes"
        | "format_max_upload_bytes" => "size",
        "tls_cert_path" | "tls_key_path" => "path",
        _ => "none",
    }
}

/// Serialized metadata manifest for the settings page. Frontends consume this
/// instead of keeping hand-written rule tables.
pub fn metadata_json() -> serde_json::Value {
    metadata_json_for(true)
}

/// Run-unit metadata manifest: same field table without the global-only
/// formatter-path pattern.
pub fn run_unit_metadata_json() -> serde_json::Value {
    metadata_json_for(false)
}

fn metadata_json_for(include_formatter_patterns: bool) -> serde_json::Value {
    let mut fields = serde_json::Map::new();
    for meta in FIELDS {
        // Global-only upload limit is not rendered on the run-unit page.
        if !include_formatter_patterns && meta.name == "format_max_upload_bytes" {
            continue;
        }
        let error_field = FieldId::from_name(meta.name).as_field_name();
        fields.insert(
            meta.name.to_string(),
            serde_json::json!({
                "field": error_field,
                "kind": meta.kind,
                "validation": meta.validation,
                "label": meta.label,
                "min": meta.min,
                "max": meta.max,
                "zeroAllowed": meta.zero_allowed,
                "required": meta.required,
                "sizePair": meta.size_pair,
                "unit": meta.unit,
                "noDiff": meta.no_diff,
                "helpKey": meta.help.key(),
                "storedKey": meta.stored_key,
                "messageStyle": message_style(meta),
            }),
        );
    }
    let mut patterns = serde_json::Map::new();
    if include_formatter_patterns {
        patterns.insert(
            "formatter_path_*".to_string(),
            serde_json::json!({
                "kind": "path",
                "validation": "absolute_path",
                "required": false,
                "noDiff": false,
                "messageStyle": "formatter_path",
            }),
        );
    }
    patterns.insert(
        "root_name_*".to_string(),
        serde_json::json!({ "kind": "text", "validation": "required", "required": true, "messageStyle": "none" }),
    );
    patterns.insert(
        "root_path_*".to_string(),
        serde_json::json!({ "kind": "path", "validation": "absolute_path", "required": true, "messageStyle": "none" }),
    );
    patterns.insert(
        "root_rows".to_string(),
        serde_json::json!({ "kind": "root_list", "validation": "none", "required": true, "noDiff": true, "messageStyle": "none" }),
    );
    serde_json::json!({
        "version": 1,
        "platform": crate::core::path_policy::server_path_style(),
        "fields": fields,
        "patterns": patterns,
    })
}
