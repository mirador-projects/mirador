use std::collections::HashMap;
use std::path::Path;

use crate::core::html_escape::escape_html;
use crate::core::roots::{DEFAULT_ROOT_NAME, RootMap, RootSet};
use crate::domain::settings::{EffectiveSettings, StoredSettings};
use crate::http::page_icon::icon;
use crate::http::settings_help;
use crate::http::settings_ui::form::selected;
use crate::http::settings_ui::form::{settings_field_value, split_size_display};

pub(crate) fn size_values_equal(left: &str, right: &str) -> bool {
    match (
        crate::core::limits::parse_size_for(left, "size"),
        crate::core::limits::parse_size_for(right, "size"),
    ) {
        (Ok(left), Ok(right)) => left == right,
        _ => left == right,
    }
}

/// True when `value` is the instance's managed TLS file written by upload
/// (`<instance dir>/tls/cert.pem` or `key.pem`). External paths never match.
pub(crate) fn is_uploaded_tls_path(tls_dir: &Path, value: &str, file_name: &str) -> bool {
    !value.is_empty() && Path::new(value) == tls_dir.join(file_name)
}

/// True when `value` is a tool uploaded by the global settings page:
/// `<config dir>/tools/<command>-<hash>` (Windows adds `.exe`).
pub(crate) fn is_uploaded_tool_path(base_dir: &Path, command: &str, value: &str) -> bool {
    if value.is_empty() {
        return false;
    }
    let tools_dir = base_dir.join("tools");
    let path = Path::new(value);
    if path.parent() != Some(tools_dir.as_path()) {
        return false;
    }
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    let Some(rest) = name.strip_prefix(&format!("{command}-")) else {
        return false;
    };
    if rest.is_empty() {
        return false;
    }
    if cfg!(windows) {
        rest.strip_suffix(".exe")
            .is_some_and(|stem| !stem.is_empty())
    } else {
        true
    }
}

/// Inputs for the shared "one slot, one value" path/upload picker used by the
/// TLS fields and the nine formatter rows.
pub(crate) struct PathPickerInput<'a> {
    pub(crate) field_name: &'a str,
    pub(crate) file_name: &'a str,
    pub(crate) value: &'a str,
    pub(crate) placeholder: &'a str,
    pub(crate) path_title: &'a str,
    pub(crate) accept: Option<&'a str>,
    pub(crate) file_aria_label: &'a str,
    pub(crate) remove_aria_label: &'a str,
    pub(crate) input_aria_label: Option<&'a str>,
    pub(crate) uploaded: bool,
}

/// Server-rendered picker markup. Path mode shows the text input + 「上传文件」;
/// the uploaded state hides the input (keeping its managed value submitted and
/// in the DOM for the client baseline) and shows the 「已上传」 chip plus
/// 「更换文件」「移除」. The client toggles the same nodes for the selected
/// (pending save) state.
pub(crate) fn path_picker_html(input: &PathPickerInput<'_>) -> String {
    let uploaded = input.uploaded;
    let state = if uploaded { "uploaded" } else { "path" };
    let picker_class = if uploaded {
        "path-picker is-upload is-uploaded"
    } else {
        "path-picker"
    };
    let chip_icon = if uploaded {
        icon("check")
    } else {
        icon("description")
    };
    let chip_label = if uploaded { "已上传" } else { "" };
    let chip_title = if uploaded {
        " title=\"已保存到配置目录，保存修改后生效\""
    } else {
        ""
    };
    let button_label = if uploaded {
        "更换文件"
    } else {
        "上传文件"
    };
    let button_title = if uploaded {
        "重新选择文件（会替换当前文件）"
    } else {
        input.path_title
    };
    let uploaded_attr = if uploaded { " data-uploaded=\"1\"" } else { "" };
    let accepted = input
        .accept
        .map(|value| format!(" accept=\"{}\"", escape_html(value)))
        .unwrap_or_default();
    let input_aria = input
        .input_aria_label
        .map(|label| format!(" aria-label=\"{}\"", escape_html(label)))
        .unwrap_or_default();
    format!(
        "<div class=\"{picker_class}\" data-state=\"{state}\" data-path-title=\"{path_title}\">\
         <input class=\"path-picker-input\" name=\"{field_name}\" value=\"{value}\" placeholder=\"{placeholder}\" autocomplete=\"off\" spellcheck=\"false\"{uploaded_attr}{input_aria}>\
         <span class=\"path-picker-chip\"{chip_title}>{chip_icon}<span class=\"path-picker-chip-label\">{chip_label}</span></span>\
         <label class=\"path-picker-button\" title=\"{button_title}\"><span class=\"path-picker-label\">{button_label}</span>\
         <input class=\"path-picker-file\" type=\"file\" name=\"{file_name}\"{accepted} aria-label=\"{file_aria_label}\"></label>\
         <button class=\"path-picker-remove\" type=\"button\" title=\"移除后可改填服务器路径\" aria-label=\"{remove_aria_label}\">移除</button>\
         </div>",
        picker_class = picker_class,
        state = state,
        path_title = escape_html(input.path_title),
        field_name = escape_html(input.field_name),
        value = escape_html(input.value),
        placeholder = escape_html(input.placeholder),
        uploaded_attr = uploaded_attr,
        input_aria = input_aria,
        chip_title = chip_title,
        chip_icon = chip_icon,
        chip_label = chip_label,
        button_title = escape_html(button_title),
        button_label = button_label,
        file_name = escape_html(input.file_name),
        accepted = accepted,
        file_aria_label = escape_html(input.file_aria_label),
        remove_aria_label = escape_html(input.remove_aria_label),
    )
}
/// The value each setting would have without this run's explicit CLI flags:
/// the profile's saved value, otherwise the built-in default.
///
/// The per-field defaults merge lives in [`StoredSettings::with_defaults`]
/// (settings.rs). Only the roots baseline stays caller-specific: use the saved
/// root list when present; otherwise echo the running roots or the single
/// default/effective root so a missing profile never loses multi-root names or
/// order.
pub(crate) fn settings_baseline(
    stored: &crate::domain::settings::StoredSettings,
    default_root: Option<&str>,
    effective_root: &str,
    running_roots: &RootSet,
) -> crate::domain::settings::StoredSettings {
    let defaults =
        crate::domain::settings::merge::defaults_for(Path::new(effective_root)).to_stored();
    let mut baseline = stored.with_defaults(&defaults);
    // Older runtime records predate `default_root`; fall back to the effective
    // root so we never invent an override.
    baseline.roots = Some(match stored.roots.as_ref() {
        Some(map) if !map.is_empty() => map.clone(),
        // A missing profile cannot lose the names/order of a multi-root run:
        // echo what the process is actually serving.
        _ if !running_roots.is_empty() => running_roots.to_map(),
        _ => {
            let path = default_root
                .map(str::to_string)
                .unwrap_or_else(|| effective_root.to_string());
            RootMap::single(DEFAULT_ROOT_NAME, path)
        }
    });
    baseline
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn limit_size_field_html(
    form: Option<&HashMap<String, String>>,
    field: &'static str,
    label: &str,
    fallback: &str,
) -> String {
    let raw = settings_field_value(form, field, fallback.to_string());
    let (default_value, default_unit) = split_size_display(&raw);
    let value = settings_field_value(form, &format!("{field}_value"), default_value);
    let unit = settings_field_value(form, &format!("{field}_unit"), default_unit);
    let help_trigger =
        settings_help::field_trigger(crate::http::settings_ui::form::help_key_for_field(field));
    let help_panel =
        settings_help::field_panel(crate::http::settings_ui::form::help_key_for_field(field));
    format!(
        "<label class=\"settings-field\"><span>{label}{help_trigger}</span>\
         <input type=\"hidden\" name=\"{field}\" value=\"{raw}\" data-label=\"{label}\">\
         <div class=\"settings-size-field\"><input name=\"{field}_value\" type=\"text\" inputmode=\"numeric\" pattern=\"[0-9]*\" autocomplete=\"off\" value=\"{value}\" aria-label=\"{label}数值\" required>\
         <select name=\"{field}_unit\" aria-label=\"{label}单位\"><option value=\"B\"{b}>字节</option><option value=\"K\"{k}>KB</option><option value=\"M\"{m}>MB</option><option value=\"G\"{g}>GB</option></select></div></label>{help_panel}",
        raw = escape_html(&raw),
        value = escape_html(&value),
        b = selected(unit == "B"),
        k = selected(unit == "K"),
        m = selected(unit == "M"),
        g = selected(unit == "G"),
        help_trigger = help_trigger,
        help_panel = help_panel,
    )
}

pub(crate) fn limit_count_field_html(
    form: Option<&HashMap<String, String>>,
    field: &'static str,
    label: &str,
    fallback: &str,
) -> String {
    let value = settings_field_value(form, field, fallback.to_string());
    let help_trigger =
        settings_help::field_trigger(crate::http::settings_ui::form::help_key_for_field(field));
    let help_panel =
        settings_help::field_panel(crate::http::settings_ui::form::help_key_for_field(field));
    format!(
        "<label class=\"settings-field\"><span>{label}{help_trigger}</span><input name=\"{field}\" type=\"text\" inputmode=\"numeric\" pattern=\"[0-9]*\" autocomplete=\"off\" value=\"{value}\" required></label>{help_panel}",
        value = escape_html(&value),
        help_trigger = help_trigger,
        help_panel = help_panel,
    )
}

/// The `资源限制` form group (#207). All limits must be positive: zero is not
/// "unlimited" here, and the UI states that next to the fields.
pub(crate) fn resource_limits_fields_html(
    form: Option<&HashMap<String, String>>,
    effective: &EffectiveSettings,
) -> String {
    let size = |field: &'static str, label: &str, fallback: &str| {
        limit_size_field_html(form, field, label, fallback)
    };
    let count = |field: &'static str, label: &str, fallback: String| {
        limit_count_field_html(form, field, label, &fallback)
    };
    format!(
        "
         <h3 class=\"settings-subgroup\">压缩包</h3>\
         {}{}{}{}{}\
         <h3 class=\"settings-subgroup\">文件夹打包与格式化</h3>\
         {}{}{}",
        size(
            "archive_max_bytes",
            "压缩包最大体积",
            &effective.archive_max_bytes
        ),
        size(
            "archive_max_extracted_bytes",
            "压缩包解压后总量上限",
            &effective.archive_max_extracted_bytes
        ),
        count(
            "archive_max_entries",
            "压缩包最多条目数",
            effective.archive_max_entries.to_string()
        ),
        size(
            "archive_max_entry_bytes",
            "压缩包单条目大小上限",
            &effective.archive_max_entry_bytes
        ),
        size(
            "archive_cache_bytes",
            "压缩包解压缓存上限",
            &effective.archive_cache_bytes
        ),
        size(
            "folder_zip_max_bytes",
            "文件夹打包临时 zip 上限",
            &effective.folder_zip_max_bytes
        ),
        size(
            "format_max_output_bytes",
            "格式化输出上限",
            &effective.format_max_output_bytes
        ),
        count(
            "format_max_concurrency",
            "格式化并发数（1–16）",
            effective.format_max_concurrency.to_string()
        ),
    )
}

/// The `连接与并发` form group: connection protection and heavy-task
/// concurrency. Queue/wait allow 0 (no queue / no wait); the other five are
/// positive. Labels carry no inline range; the help panel and validation
/// errors state the bounds.
pub(crate) fn connection_limits_fields_html(
    form: Option<&HashMap<String, String>>,
    effective: &EffectiveSettings,
) -> String {
    let count = |field: &'static str, label: &str, fallback: u32| {
        limit_count_field_html(form, field, label, &fallback.to_string())
    };
    format!(
        "\n         <h3 class=\"settings-subgroup\">连接保护</h3>\
         {}{}\
         <h3 class=\"settings-subgroup\">重任务并发</h3>\
         {}{}{}{}{}",
        count("max_connections", "最大连接数", effective.max_connections),
        count(
            "connection_read_timeout_secs",
            "连接读超时（秒）",
            effective.connection_read_timeout_secs
        ),
        count(
            "archive_extract_concurrency",
            "压缩包解压并发",
            effective.archive_extract_concurrency
        ),
        count(
            "search_concurrency",
            "搜索并发",
            effective.search_concurrency
        ),
        count(
            "package_concurrency",
            "打包与离线导出并发",
            effective.package_concurrency
        ),
        count(
            "task_queue_limit",
            "重任务等待队列",
            effective.task_queue_limit
        ),
        count(
            "task_wait_timeout_secs",
            "最长排队等待（秒）",
            effective.task_wait_timeout_secs
        ),
    )
}
/// Baseline entries for the resource-limit fields used by the confirmation
/// dialog's change collection. Stored values win, otherwise defaults, with
/// equal sizes compared numerically.
pub(crate) fn insert_limit_baselines(
    map: &mut std::collections::BTreeMap<String, String>,
    baseline: &StoredSettings,
    effective: &EffectiveSettings,
) {
    let aligned = |field: (&str, Option<&str>), effective_value: &str| -> String {
        let raw = field.1.unwrap_or("");
        if size_values_equal(raw, effective_value) {
            effective_value.to_string()
        } else {
            raw.to_string()
        }
    };
    map.insert(
        "archive_max_bytes".to_string(),
        aligned(
            ("archive_max_bytes", baseline.archive_max_bytes.as_deref()),
            &effective.archive_max_bytes,
        ),
    );
    map.insert(
        "archive_max_extracted_bytes".to_string(),
        aligned(
            (
                "archive_max_extracted_bytes",
                baseline.archive_max_extracted_bytes.as_deref(),
            ),
            &effective.archive_max_extracted_bytes,
        ),
    );
    map.insert(
        "archive_max_entry_bytes".to_string(),
        aligned(
            (
                "archive_max_entry_bytes",
                baseline.archive_max_entry_bytes.as_deref(),
            ),
            &effective.archive_max_entry_bytes,
        ),
    );
    map.insert(
        "archive_cache_bytes".to_string(),
        aligned(
            (
                "archive_cache_bytes",
                baseline.archive_cache_bytes.as_deref(),
            ),
            &effective.archive_cache_bytes,
        ),
    );
    map.insert(
        "folder_zip_max_bytes".to_string(),
        aligned(
            (
                "folder_zip_max_bytes",
                baseline.folder_zip_max_bytes.as_deref(),
            ),
            &effective.folder_zip_max_bytes,
        ),
    );
    map.insert(
        "format_max_output_bytes".to_string(),
        aligned(
            (
                "format_max_output_bytes",
                baseline.format_max_output_bytes.as_deref(),
            ),
            &effective.format_max_output_bytes,
        ),
    );
    for (name, value) in [
        ("archive_max_entries", baseline.archive_max_entries),
        ("format_max_concurrency", baseline.format_max_concurrency),
    ] {
        map.insert(
            name.to_string(),
            value.map(|v| v.to_string()).unwrap_or_default(),
        );
    }
    for (name, value) in [
        ("max_connections", baseline.max_connections),
        (
            "connection_read_timeout_secs",
            baseline.connection_read_timeout_secs,
        ),
        (
            "archive_extract_concurrency",
            baseline.archive_extract_concurrency,
        ),
        ("search_concurrency", baseline.search_concurrency),
        ("package_concurrency", baseline.package_concurrency),
        ("task_queue_limit", baseline.task_queue_limit),
        ("task_wait_timeout_secs", baseline.task_wait_timeout_secs),
    ] {
        map.insert(
            name.to_string(),
            value.map(|v| v.to_string()).unwrap_or_default(),
        );
    }
}
