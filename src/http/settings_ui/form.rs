use std::collections::HashMap;

use crate::core::limits::{
    TEXT_ARCHIVE_CACHE_BYTES, TEXT_ARCHIVE_MAX_BYTES, TEXT_ARCHIVE_MAX_ENTRY_BYTES,
    TEXT_ARCHIVE_MAX_EXTRACTED_BYTES, TEXT_FOLDER_ZIP_MAX_BYTES, TEXT_FORMAT_MAX_OUTPUT_BYTES,
};
use crate::core::roots::RootSet;
use crate::domain::settings::StoredSettings;

use crate::domain::settings::fields::{FieldId, HelpKey, SettingsFormError};
use crate::http::settings_ui::roots::{RootRowValue, roots_from_form};

pub(crate) fn form_checkbox(form: &HashMap<String, String>, name: &str) -> bool {
    form.get(name)
        .is_some_and(|value| matches!(value.as_str(), "on" | "1" | "true"))
}

pub(crate) fn split_size_display(raw: &str) -> (String, String) {
    let text = raw.trim();
    if text == "0" {
        return ("0".to_string(), "B".to_string());
    }
    let upper = text.to_ascii_uppercase();
    for unit in ["K", "M", "G"] {
        if let Some(number) = upper.strip_suffix(unit) {
            let original_number = &text[..number.len()];
            if !original_number.is_empty() && original_number.chars().all(|ch| ch.is_ascii_digit())
            {
                return (original_number.to_string(), unit.to_string());
            }
        }
    }
    (text.to_string(), "B".to_string())
}

pub(crate) fn form_size_value(
    form: &HashMap<String, String>,
    field: &str,
    flag: &str,
    missing_default: Option<&str>,
) -> Result<String, String> {
    form_size_value_field(form, field, flag, missing_default).map_err(|error| error.message)
}

/// Field-aware size parsing for the run-unit form: every parse/format failure
/// points at the visible `{field}_value` input instead of relying on a
/// message lookup. The shared `form_size_value` wrapper keeps its string
/// result for callers outside this form (the global page).
fn form_size_value_field(
    form: &HashMap<String, String>,
    field: &str,
    flag: &str,
    missing_default: Option<&str>,
) -> Result<String, SettingsFormError> {
    let value_field = format!("{field}_value");
    let fail = |message: String| SettingsFormError::field(message, value_field.clone());
    if let Some(raw_value) = form.get(&format!("{field}_value")) {
        let number = raw_value.trim();
        if number.is_empty() {
            return Err(fail(format!("{flag} 不能为空")));
        }
        if !number.chars().all(|ch| ch.is_ascii_digit()) {
            return Err(fail(format!("{flag} 必须是 0 或正整数")));
        }
        let unit = form
            .get(&format!("{field}_unit"))
            .map(|value| value.trim().to_ascii_uppercase())
            .unwrap_or_else(|| "B".to_string());
        if !matches!(unit.as_str(), "B" | "K" | "M" | "G") {
            return Err(fail(format!("{flag} 单位必须是 B/K/M/G")));
        }
        let combined = if number == "0" {
            "0".to_string()
        } else if unit == "B" {
            number.to_string()
        } else {
            format!("{number}{unit}")
        };
        crate::core::limits::parse_size_for(&combined, flag)
            .map_err(|err| fail(err.to_string()))?;
        Ok(combined)
    } else if form.contains_key(field) {
        let raw = form.get(field).map(|value| value.trim()).unwrap_or("");
        crate::core::limits::parse_size_for(raw, flag).map_err(|err| fail(err.to_string()))?;
        Ok(raw.to_string())
    } else if let Some(default) = missing_default {
        // Older/partial forms predate the resource-limit fields. Keep them
        // loadable by falling back to the built-in default; an explicitly
        // empty or malformed value is still rejected.
        Ok(default.to_string())
    } else {
        Err(fail(format!("{flag} 不能为空")))
    }
}

pub(crate) struct LimitFields {
    archive_max_bytes: String,
    archive_max_extracted_bytes: String,
    archive_max_entries: usize,
    archive_max_entry_bytes: String,
    archive_cache_bytes: String,
    folder_zip_max_bytes: String,
    format_max_output_bytes: String,
    format_max_concurrency: usize,
    max_connections: u32,
    connection_read_timeout_secs: u32,
    archive_extract_concurrency: u32,
    search_concurrency: u32,
    package_concurrency: u32,
    task_queue_limit: u32,
    task_wait_timeout_secs: u32,
}

/// Parse the `资源限制` form group. Missing fields fall back to defaults so a
/// partial form remains compatible; explicit zero/out-of-range values fail.
pub(crate) fn resource_limits_from_form(
    form: &HashMap<String, String>,
) -> Result<LimitFields, SettingsFormError> {
    let default_limits = crate::core::limits::Limits::default();
    let size = |field: &str, flag: &str, default: &str| -> Result<String, SettingsFormError> {
        form_size_value_field(form, field, flag, Some(default))
    };
    let count = |name: &str, label: &str, default: usize| -> Result<usize, SettingsFormError> {
        match form.get(name).map(|value| value.trim()) {
            None => Ok(default),
            Some("") => Err(SettingsFormError::field(format!("{label}不能为空"), name)),
            Some(raw) => raw
                .parse::<usize>()
                .map_err(|_| SettingsFormError::field(format!("{label}必须是正整数"), name)),
        }
    };
    // Connection/task limits: positive integer fields reject 0; queue/wait
    // allow 0 (no queue / no wait). The only upper bound is the u32 storage
    // maximum; there are no arbitrary small upper caps.
    let numeric = |name: &str,
                   label: &str,
                   default: u32,
                   allow_zero: bool,
                   seconds: bool|
     -> Result<u32, SettingsFormError> {
        let suffix = if seconds { "（秒）" } else { "" };
        let min = if allow_zero { 0 } else { 1 };
        let range_message = format!("{label}必须是 {min}–4294967295 的整数{suffix}");
        match form.get(name).map(|value| value.trim()) {
            None => Ok(default),
            Some("") => Err(SettingsFormError::field(format!("{label}不能为空"), name)),
            Some(raw) => {
                let parsed = raw
                    .bytes()
                    .all(|byte| byte.is_ascii_digit())
                    .then(|| raw.parse::<u32>().ok())
                    .flatten();
                match parsed {
                    Some(value) if value > 0 || allow_zero => Ok(value),
                    _ => Err(SettingsFormError::field(range_message, name)),
                }
            }
        }
    };
    let traffic = default_limits.traffic;
    Ok(LimitFields {
        archive_max_bytes: size(
            "archive_max_bytes",
            "--archive-max-bytes",
            TEXT_ARCHIVE_MAX_BYTES,
        )?,
        archive_max_extracted_bytes: size(
            "archive_max_extracted_bytes",
            "--archive-max-extracted-bytes",
            TEXT_ARCHIVE_MAX_EXTRACTED_BYTES,
        )?,
        archive_max_entries: count(
            "archive_max_entries",
            "压缩包最多条目数",
            default_limits.archive.max_entries,
        )?,
        archive_max_entry_bytes: size(
            "archive_max_entry_bytes",
            "--archive-max-entry-bytes",
            TEXT_ARCHIVE_MAX_ENTRY_BYTES,
        )?,
        archive_cache_bytes: size(
            "archive_cache_bytes",
            "--archive-cache-bytes",
            TEXT_ARCHIVE_CACHE_BYTES,
        )?,
        folder_zip_max_bytes: size(
            "folder_zip_max_bytes",
            "--folder-zip-max-bytes",
            TEXT_FOLDER_ZIP_MAX_BYTES,
        )?,
        format_max_output_bytes: size(
            "format_max_output_bytes",
            "--format-max-output-bytes",
            TEXT_FORMAT_MAX_OUTPUT_BYTES,
        )?,
        format_max_concurrency: count(
            "format_max_concurrency",
            "格式化并发数",
            default_limits.format.max_concurrency,
        )?,
        max_connections: numeric(
            "max_connections",
            "最大连接数",
            traffic.connections.max_connections,
            false,
            false,
        )?,
        connection_read_timeout_secs: numeric(
            "connection_read_timeout_secs",
            "连接读超时",
            traffic.connections.read_timeout_secs,
            false,
            true,
        )?,
        archive_extract_concurrency: numeric(
            "archive_extract_concurrency",
            "压缩包解压并发",
            traffic.tasks.archive_extract_concurrency,
            false,
            false,
        )?,
        search_concurrency: numeric(
            "search_concurrency",
            "搜索并发",
            traffic.tasks.search_concurrency,
            false,
            false,
        )?,
        package_concurrency: numeric(
            "package_concurrency",
            "打包与离线导出并发",
            traffic.tasks.package_concurrency,
            false,
            false,
        )?,
        task_queue_limit: numeric(
            "task_queue_limit",
            "重任务等待队列",
            traffic.tasks.queue_limit,
            true,
            false,
        )?,
        task_wait_timeout_secs: numeric(
            "task_wait_timeout_secs",
            "最长排队等待",
            traffic.tasks.wait_timeout_secs,
            true,
            true,
        )?,
    })
}

/// Parsed run-unit settings: the persisted profile plus the already validated
/// root set, so save-only does not canonicalize the roots a second time.
pub(crate) struct ParsedSettings {
    pub(crate) stored: StoredSettings,
    pub(crate) roots: RootSet,
}

pub(crate) fn settings_from_form(
    form: &HashMap<String, String>,
) -> Result<ParsedSettings, SettingsFormError> {
    let text = |name: &str| {
        form.get(name)
            .map(|value| value.trim().to_string())
            .unwrap_or_default()
    };
    let host = text("host");
    if host.is_empty() || host.chars().any(char::is_whitespace) {
        return Err(SettingsFormError::field(
            "监听地址不能为空，也不能包含空白字符",
            "host",
        ));
    }
    let port: u16 = text("port")
        .parse()
        .ok()
        .filter(|port| *port > 0)
        .ok_or_else(|| {
            SettingsFormError::field(crate::core::copy::RUN_PORT_RANGE_MESSAGE, "port")
        })?;
    let roots = roots_from_form(form)?;
    let max_preview = form_size_value_field(form, "max_preview", "--max-preview", None)?;
    let export_max_bytes =
        form_size_value_field(form, "export_max_bytes", "--export-max-bytes", None)?;
    let export_max_pages: u32 = text("export_max_pages")
        .parse()
        .map_err(|_| SettingsFormError::field("导出最大页数必须是整数", "export_max_pages"))?;
    let export_max_depth: u32 = text("export_max_depth")
        .parse()
        .map_err(|_| SettingsFormError::field("导出最大深度必须是整数", "export_max_depth"))?;
    let limits = resource_limits_from_form(form)?;
    let archive_max_depth = match form.get("archive_max_depth") {
        Some(raw) => {
            let value: u32 = raw.trim().parse().map_err(|_| {
                SettingsFormError::field("压缩包最大嵌套深度必须是 1–5 的整数", "archive_max_depth")
            })?;
            if !(1..=5).contains(&value) {
                return Err(SettingsFormError::field(
                    "压缩包最大嵌套深度必须是 1–5 的整数",
                    "archive_max_depth",
                ));
            }
            value
        }
        // Older form payloads that predate the field keep the built-in default.
        None => crate::core::limits::DEFAULT_ARCHIVE_MAX_DEPTH,
    };
    let stored = StoredSettings {
        host: Some(host),
        port: Some(port),
        plugins: Default::default(),
        roots: Some(roots.map),
        max_preview: Some(max_preview),
        export_max_bytes: Some(export_max_bytes),
        export_max_pages: Some(export_max_pages),
        export_max_depth: Some(export_max_depth),
        archive_max_bytes: Some(limits.archive_max_bytes),
        archive_max_extracted_bytes: Some(limits.archive_max_extracted_bytes),
        archive_max_entries: Some(limits.archive_max_entries),
        archive_max_entry_bytes: Some(limits.archive_max_entry_bytes),
        archive_cache_bytes: Some(limits.archive_cache_bytes),
        folder_zip_max_bytes: Some(limits.folder_zip_max_bytes),
        format_max_output_bytes: Some(limits.format_max_output_bytes),
        format_max_concurrency: Some(limits.format_max_concurrency),
        max_connections: Some(limits.max_connections),
        connection_read_timeout_secs: Some(limits.connection_read_timeout_secs),
        archive_extract_concurrency: Some(limits.archive_extract_concurrency),
        search_concurrency: Some(limits.search_concurrency),
        package_concurrency: Some(limits.package_concurrency),
        task_queue_limit: Some(limits.task_queue_limit),
        task_wait_timeout_secs: Some(limits.task_wait_timeout_secs),
        archive_max_depth: Some(archive_max_depth),
        tls_cert: None,
        tls_key: None,
        verbose: Some(form_checkbox(form, "verbose")),
    };
    if let Err(message) = stored.limits() {
        let field = limits_error_field(&stored);
        return Err(match field {
            Some(field) => SettingsFormError::field(message, field),
            None => SettingsFormError::plain(message),
        });
    }
    Ok(ParsedSettings {
        stored,
        roots: roots.set,
    })
}

/// Map the cross-field limit errors produced by [`StoredSettings::limits`]
/// back to the visible input that caused them. The order mirrors
/// `Limits::validate` so the field matches the first error message. Parse
/// failures never reach here: each field is parsed and field-tagged before
/// this check.
fn limits_error_field(stored: &StoredSettings) -> Option<&'static str> {
    let is_zero = |raw: Option<&str>, flag: &str| -> bool {
        raw.and_then(|raw| crate::core::limits::parse_size_for(raw, flag).ok()) == Some(0)
    };
    if is_zero(stored.archive_max_bytes.as_deref(), "--archive-max-bytes") {
        return Some("archive_max_bytes_value");
    }
    if is_zero(
        stored.archive_max_extracted_bytes.as_deref(),
        "--archive-max-extracted-bytes",
    ) {
        return Some("archive_max_extracted_bytes_value");
    }
    if stored.archive_max_entries == Some(0) {
        return Some("archive_max_entries");
    }
    if is_zero(
        stored.archive_max_entry_bytes.as_deref(),
        "--archive-max-entry-bytes",
    ) {
        return Some("archive_max_entry_bytes_value");
    }
    if is_zero(
        stored.archive_cache_bytes.as_deref(),
        "--archive-cache-bytes",
    ) {
        return Some("archive_cache_bytes_value");
    }
    if is_zero(
        stored.folder_zip_max_bytes.as_deref(),
        "--folder-zip-max-bytes",
    ) {
        return Some("folder_zip_max_bytes_value");
    }
    if is_zero(
        stored.format_max_output_bytes.as_deref(),
        "--format-max-output-bytes",
    ) {
        return Some("format_max_output_bytes_value");
    }
    if stored
        .format_max_concurrency
        .is_some_and(|value| value == 0 || value > crate::core::limits::MAX_FORMAT_CONCURRENCY)
    {
        return Some("format_max_concurrency");
    }
    None
}
pub(crate) fn settings_field_value(
    form: Option<&HashMap<String, String>>,
    name: &str,
    fallback: String,
) -> String {
    match form {
        Some(form) => form.get(name).cloned().unwrap_or_default(),
        None => fallback,
    }
}

pub(crate) fn settings_checked(
    form: Option<&HashMap<String, String>>,
    name: &str,
    fallback: bool,
) -> bool {
    match form {
        Some(form) => form_checkbox(form, name),
        None => fallback,
    }
}

/// Values shown in the settings form controls.
pub(crate) struct EditorValues {
    pub(crate) host: String,
    pub(crate) host_is_custom: bool,
    pub(crate) port: String,
    pub(crate) roots: Vec<RootRowValue>,
    pub(crate) max_preview: String,
    pub(crate) max_preview_value: String,
    pub(crate) max_preview_unit: String,
    pub(crate) export_max_bytes: String,
    pub(crate) export_max_bytes_value: String,
    pub(crate) export_max_bytes_unit: String,
    pub(crate) export_max_pages: String,
    pub(crate) export_max_depth: String,
    pub(crate) archive_max_depth: String,
    pub(crate) verbose: bool,
}

pub(crate) fn checked(flag: bool) -> &'static str {
    if flag { " checked" } else { "" }
}

pub(crate) fn selected(flag: bool) -> &'static str {
    if flag { " selected" } else { "" }
}

/// Typed help key for a form field; every field in the metadata registry has
/// exactly one help entry, checked by the help-table guard tests.
pub(crate) fn help_key_for_field(name: &str) -> HelpKey {
    FieldId::from_name(name)
        .help()
        .unwrap_or_else(|| panic!("field {name} has no help entry"))
}
