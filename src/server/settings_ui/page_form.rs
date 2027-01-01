use std::collections::HashMap;
use std::path::Path;

use axum::http::{HeaderMap, StatusCode, header};
use axum::response::Response;

use crate::html_escape::escape_html;
use crate::instance;
use crate::settings;

use super::super::http::json_response;
use super::super::page::{error_page, icon};
use super::super::settings_help;
use super::super::url::SETTINGS_CLEAN_URL;
use super::super::{AppState, RuntimeSettings};
use super::editor::{EditorValues, render_settings_page};
use super::form::{settings_checked, settings_field_value};
use super::form_helpers::{PathPickerInput, is_uploaded_tls_path, path_picker_html};
use super::plugins::plugin_summary_html;
use super::roots::{is_root_error_field, roots_editor_html};

/// The confirmation dialog a failed settings save belongs to.
#[derive(Clone, Copy)]
pub(super) enum SaveErrorDialog {
    Confirm,
}

impl SaveErrorDialog {
    pub(super) fn name(self) -> &'static str {
        match self {
            SaveErrorDialog::Confirm => "confirm",
        }
    }
}

/// Settings saves from the confirmation flow submit asynchronously with
/// `Accept: application/json`; the same validation branches fall back to a
/// full settings page (with `data-open*` markers) for plain form posts.
pub(super) struct SaveFailure<'a> {
    pub(super) state: &'a AppState,
    pub(super) runtime: &'a RuntimeSettings,
    pub(super) session_ms: u64,
    pub(super) form: &'a HashMap<String, String>,
    pub(super) json: bool,
}

impl SaveFailure<'_> {
    pub(super) async fn respond(
        &self,
        message: &str,
        dialog: SaveErrorDialog,
        status: StatusCode,
    ) -> Response {
        self.respond_field(message, None, dialog, status).await
    }

    /// Respond with an explicit form field (used by the structured root-list
    /// errors); `None` falls back to the message-based mapping for other fields.
    pub(super) async fn respond_field(
        &self,
        message: &str,
        field: Option<&str>,
        dialog: SaveErrorDialog,
        status: StatusCode,
    ) -> Response {
        let resolved = field
            .map(str::to_string)
            .or_else(|| settings_error_field(message));
        if self.json {
            return save_json_error_field(message, resolved.as_deref(), dialog, status);
        }
        let _ = dialog;
        render_settings_page(
            self.state,
            self.runtime,
            self.session_ms,
            None,
            Some(self.form),
            None,
            Some((message, resolved.as_deref())),
            status,
        )
        .await
    }
}

/// True when the settings form is submitting in place and expects a JSON
/// outcome instead of a new HTML document.
pub(super) fn wants_json_response(headers: &HeaderMap) -> bool {
    accepts_media(headers, "application/json")
}

/// True when the in-place global settings save asks for streamed progress
/// events (NDJSON) so the confirmation dialog can show `（3/9）`.
pub(super) fn wants_ndjson_response(headers: &HeaderMap) -> bool {
    accepts_media(headers, "application/x-ndjson")
}

fn accepts_media(headers: &HeaderMap, expected: &str) -> bool {
    headers
        .get(header::ACCEPT)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            value.split(',').any(|part| {
                part.split(';')
                    .next()
                    .is_some_and(|media| media.trim().eq_ignore_ascii_case(expected))
            })
        })
}

/// Shared busy row for both confirmation dialogs. It is revealed only when a
/// save takes long enough to be noticed; the global formatter save streams
/// progress counts into it.
pub(super) const CONFIRM_BUSY_ROW: &str = "<div class=\"settings-confirm-busy\" id=\"settings-confirm-busy\" hidden>\
<div class=\"settings-confirm-busy-line\"><span class=\"settings-confirm-spinner\" aria-hidden=\"true\"></span>\
<span class=\"settings-confirm-busy-text\" id=\"settings-confirm-busy-text\" role=\"status\" aria-live=\"polite\">正在保存设置…</span></div>\
<div class=\"settings-confirm-progress\" id=\"settings-confirm-progress\" role=\"progressbar\" aria-label=\"格式化器校验进度\" aria-valuemin=\"0\" aria-valuemax=\"0\" aria-valuenow=\"0\" hidden><span class=\"settings-confirm-progress-fill\" id=\"settings-confirm-progress-fill\"></span></div></div>";

pub(super) fn save_json_error(
    message: &str,
    dialog: SaveErrorDialog,
    status: StatusCode,
) -> Response {
    let field = settings_error_field(message);
    save_json_error_field(message, field.as_deref(), dialog, status)
}

/// JSON save failure with an explicit field (structured root-list errors keep
/// their dynamic `root_name_{id}` / `root_path_{id}` / `root_rows` field).
pub(super) fn save_json_error_field(
    message: &str,
    field: Option<&str>,
    dialog: SaveErrorDialog,
    status: StatusCode,
) -> Response {
    json_response(
        status,
        serde_json::json!({
            "ok": false,
            "error": message,
            "field": field,
            "dialog": dialog.name(),
        }),
    )
}

/// Early save failures (session/CSRF/origin/multipart) keep the generic error
/// page for plain posts and answer the in-place flow with the same message.
pub(super) async fn settings_save_early_error(
    state: &AppState,
    wants_json: bool,
    status: StatusCode,
    message: &str,
) -> Response {
    if wants_json {
        return save_json_error(message, SaveErrorDialog::Confirm, status);
    }
    error_page(state, None, status, message, false).await
}

/// Map a server-side settings error back to the form field that caused it, so
/// the page can mark, reveal and focus that field from inside the open dialog.
///
/// Run-unit form errors carry their field structurally through
/// [`super::roots::SettingsFormError`] (and dynamic root fields through the
/// same type); this lookup is only the fallback for messages that arrive
/// without structured context. Today that is mainly the global formatter
/// save, whose messages reach `global_error_payload` as plain strings. The
/// formatter patterns below are exact prefix/suffix matches, and only
/// `[A-Za-z0-9_-]` command names are echoed into a field name.
pub(super) fn settings_error_field(message: &str) -> Option<String> {
    if let Some(field) = formatter_error_field(message) {
        return Some(field);
    }
    const FIELDS: &[(&str, &str)] = &[("格式化器上传上限", "format_max_upload_bytes_value")];
    FIELDS
        .iter()
        .find(|(needle, _)| message.contains(needle))
        .map(|(_, field)| (*field).to_string())
}

/// Formatter-save messages that currently reach the UI without a structured
/// field. Structured propagation from `formatter_paths_from_form` and
/// `validate_formatter_upload_sizes` is the follow-up; these prefixes/suffixes
/// derive `formatter_path_<command>` (or the upload-limit input) so the
/// confirmation dialog can already link to the right row.
fn formatter_error_field(message: &str) -> Option<String> {
    if message.starts_with("可执行文件超过上传上限") {
        return Some("format_max_upload_bytes_value".to_string());
    }
    let command = message
        .strip_prefix("不支持的格式化工具：")
        .or_else(|| message.strip_suffix(" 的路径格式不正确"))
        .or_else(|| message.strip_suffix(" 的路径必须是服务器上的绝对路径"))
        .or_else(|| {
            message
                .strip_prefix("格式化器 ")
                .and_then(|rest| rest.strip_suffix(" 不能既填路径又上传文件，请刷新页面后重试。"))
        })?;
    if command.is_empty()
        || !command
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
    {
        return None;
    }
    Some(format!("formatter_path_{command}"))
}

fn normalize_display_path(path: &Path) -> String {
    path.components()
        .collect::<std::path::PathBuf>()
        .display()
        .to_string()
}

/// "实例信息" card, laid out like the "运行状态" card below it.
pub(super) fn settings_config_banner(
    location: &instance::InstanceLocation,
    shared_config_dir: &Path,
) -> String {
    let copy_icon = icon("copy");
    let unit_name = escape_html(&location.display_name());
    let config_dir = escape_html(&normalize_display_path(&location.config_dir));
    let unit_row = format!(
        "<div class=\"settings-config-row\"><dt>运行单元</dt><dd><code class=\"settings-config-inline\" id=\"settings-unit-name\">{unit_name}</code>\
         <button class=\"settings-copy-btn\" type=\"button\" data-copy-config=\"#settings-unit-name\" aria-label=\"复制运行单元名称\" title=\"复制运行单元名称\">{copy_icon}</button></dd></div>"
    );
    let config_row = format!(
        "<div class=\"settings-config-row\"><dt>配置目录</dt><dd class=\"settings-config-path-row\">\
         <code class=\"settings-config-path\" id=\"settings-config-path\" title=\"{config_dir}\">{config_dir}</code>\
         <button class=\"settings-copy-btn\" type=\"button\" data-copy-config=\"#settings-config-path\" aria-label=\"复制运行单元配置目录\" title=\"复制运行单元配置目录\">{copy_icon}</button></dd></div>"
    );
    format!(
        "<section class=\"settings-config-banner\" id=\"settings-config-banner\">\
         <div class=\"settings-config-head\"><span class=\"settings-config-icon\">{head_icon}</span>\
         <div class=\"settings-config-heading\"><span class=\"settings-config-title\">实例信息</span></div>\
         </div>\
         <div class=\"settings-config-grid is-single\"><section class=\"settings-config-section\">\
         <dl class=\"settings-config-rows\">\
         {unit_row}{config_row}</dl>\
         <h3 class=\"settings-instance-subhead\">共享配置</h3>\
         <dl class=\"settings-config-rows\">\
         <div class=\"settings-config-row\"><dt>插件与格式化器</dt><dd class=\"settings-config-path-row\">\
         <code class=\"settings-config-path\" id=\"settings-plugins-path\" title=\"{plugins}\">{plugins}</code>\
         <button class=\"settings-copy-btn\" type=\"button\" data-copy-config=\"#settings-plugins-path\" aria-label=\"复制插件与格式化器路径\" title=\"复制插件与格式化器路径\">{copy_icon}</button></dd></div>\
         </dl></section></div></section>",
        unit_row = unit_row,
        config_row = config_row,
        plugins = escape_html(&settings::plugins_path_display_in(Some(shared_config_dir))),
        copy_icon = copy_icon,
        head_icon = icon("description"),
    )
}

/// Confirmation dialog shown before a settings save.
pub(super) fn settings_dialogs_html(
    form: Option<&HashMap<String, String>>,
    confirm_error: Option<(&str, Option<&str>)>,
) -> String {
    let confirm_action = match form.and_then(|form| form.get("action")).map(String::as_str) {
        Some("restart") => "restart",
        _ => "save",
    };
    let confirm_field_attr = confirm_error
        .and_then(|(message, field)| {
            field
                .map(str::to_string)
                .or_else(|| settings_error_field(message))
        })
        .map(|field| format!(" data-confirm-field=\"{field}\""))
        .unwrap_or_default();
    let confirm_open_attr = if confirm_error.is_some() {
        format!(
            " data-open-confirm=\"1\" data-confirm-action=\"{confirm_action}\"{confirm_field_attr}"
        )
    } else {
        String::new()
    };
    let confirm_error_hidden = if confirm_error.is_some() {
        ""
    } else {
        " hidden"
    };
    let confirm_error_text = escape_html(confirm_error.map(|(message, _)| message).unwrap_or(""));
    format!(
        "<dialog class=\"settings-profile-dialog settings-confirm-dialog\" id=\"settings-confirm-dialog\" aria-modal=\"true\" aria-labelledby=\"settings-confirm-title\"{confirm_open_attr}>\
         <form class=\"settings-profile-form\" id=\"settings-confirm-form\" method=\"dialog\">\
         <div class=\"settings-profile-head\"><span class=\"settings-profile-icon\">{icon}</span>\
         <div class=\"settings-profile-heading\"><h2 class=\"settings-profile-title\" id=\"settings-confirm-title\">确认保存设置</h2>\
         <p class=\"settings-profile-desc\" id=\"settings-confirm-desc\">确认后立即写入运行单元配置。</p></div></div>\
         <div class=\"settings-confirm-groups\" id=\"settings-confirm-changes-list\"></div>\
         <div class=\"settings-dialog-error-area\" id=\"settings-confirm-error-area\"{confirm_error_hidden}>\
         <p class=\"settings-profile-error\" id=\"settings-confirm-error\" role=\"alert\"{confirm_error_hidden}>{confirm_error_text}</p>\
         <button class=\"action settings-dialog-goto\" type=\"button\" id=\"settings-confirm-goto\" hidden>定位到问题字段</button></div>\
         {busy}\
         <div class=\"settings-profile-actions\"><button class=\"action\" type=\"button\" id=\"settings-confirm-cancel\">取消</button>\
         <button class=\"action primary\" type=\"button\" id=\"settings-confirm-confirm\">确认保存</button></div>\
         </form></dialog>",
        confirm_open_attr = confirm_open_attr,
        icon = icon("description"),
        confirm_error_hidden = confirm_error_hidden,
        confirm_error_text = confirm_error_text,
        busy = CONFIRM_BUSY_ROW,
    )
}

/// TLS editor values for the settings form.
pub(super) struct TlsEditor {
    pub(super) cert_path: String,
    pub(super) key_path: String,
    pub(super) cert_uploaded: bool,
    pub(super) key_uploaded: bool,
    pub(super) clear_label: String,
}

pub(super) fn tls_editor_state(
    form: Option<&HashMap<String, String>>,
    effective: &crate::settings::EffectiveSettings,
    tls_dir: &Path,
) -> TlsEditor {
    let value = |name: &str, fallback: String| settings_field_value(form, name, fallback);
    let tls_clear = settings_checked(form, "tls_clear", false);
    let tls_cert_path = value(
        "tls_cert_path",
        effective
            .tls_cert
            .as_ref()
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_default(),
    );
    let tls_key_path = value(
        "tls_key_path",
        effective
            .tls_key
            .as_ref()
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_default(),
    );
    let cert_uploaded = is_uploaded_tls_path(tls_dir, &tls_cert_path, "cert.pem");
    let key_uploaded = is_uploaded_tls_path(tls_dir, &tls_key_path, "key.pem");
    let tls_configured = effective.tls_cert.is_some() && effective.tls_key.is_some();
    let tls_clear_label = if tls_configured {
        let trigger = settings_help::field_trigger("tls_clear");
        let panel = settings_help::field_panel("tls_clear");
        format!(
            "<label class=\"settings-check\"><input type=\"checkbox\" name=\"tls_clear\"{}><span>移除 TLS 配置（改回 HTTP）{trigger}</span></label>{panel}",
            if tls_clear { " checked" } else { "" }
        )
    } else {
        String::new()
    };
    TlsEditor {
        cert_path: tls_cert_path,
        key_path: tls_key_path,
        cert_uploaded,
        key_uploaded,
        clear_label: tls_clear_label,
    }
}

/// Everything the settings form template interpolates.
pub(super) struct SettingsFormInput<'a> {
    pub(super) state: &'a AppState,
    pub(super) form: Option<&'a HashMap<String, String>>,
    pub(super) csrf: &'a str,
    pub(super) open_attr: &'a str,
    pub(super) chevron: &'a str,
    pub(super) resource_limits_fields: &'a str,
    pub(super) connection_limits_fields: &'a str,
    pub(super) values: EditorValues,
    pub(super) tls: &'a TlsEditor,
    pub(super) plugin_overrides: &'a std::collections::BTreeMap<String, bool>,
    pub(super) confirm_error: Option<(&'a str, Option<&'a str>)>,
    /// Runtime code of the instance the page observed when it was rendered.
    /// The form echoes it back so a stale `保存并重启` can only target that
    /// exact instance (never a later instance that reused the unit name).
    pub(super) live_code: Option<&'a str>,
}

pub(super) fn checked(flag: bool) -> &'static str {
    if flag { " checked" } else { "" }
}

pub(super) fn selected(flag: bool) -> &'static str {
    if flag { " selected" } else { "" }
}

/// The `?` trigger and explanation panel rendered around one field.
pub(super) fn help_html(key: &str) -> (String, String) {
    (
        settings_help::field_trigger(key),
        settings_help::field_panel(key),
    )
}

pub(super) fn settings_service_section(input: &SettingsFormInput<'_>) -> String {
    let (mark_host, panel_host) = help_html("host");
    let (mark_port, panel_port) = help_html("port");
    let (mark_root, panel_root) = help_html("root");
    let roots_error = input.confirm_error.and_then(|(message, field)| {
        field
            .filter(|field| is_root_error_field(field))
            .map(|field| (message, field))
    });
    let roots_editor = roots_editor_html(&input.values.roots, roots_error);
    let host_local = checked(!input.values.host_is_custom && input.values.host == "127.0.0.1");
    let host_all = checked(!input.values.host_is_custom && input.values.host == "0.0.0.0");
    let host_custom = checked(input.values.host_is_custom);
    let host_custom_hidden = if input.values.host_is_custom {
        ""
    } else {
        " hidden"
    };
    format!(
        "<details class=\"settings-group settings-disclosure\"{open_attr}>\
         <summary class=\"settings-summary\"><span class=\"settings-summary-text\"><span class=\"settings-summary-title\">服务</span>\
         <span class=\"settings-summary-desc\">监听地址、端口与根目录</span></span>\
         <span class=\"settings-summary-actions\"><span class=\"settings-summary-flags\" data-summary-flags></span><span class=\"settings-disclosure-chevron\">{chevron}</span></span></summary>\
         <div class=\"settings-disclosure-body\">\
         <div class=\"settings-field settings-host-field\" data-host-field><span>监听范围{mark_host}</span>\
         <div class=\"settings-host-options\" role=\"radiogroup\" aria-label=\"监听范围\">\
         <label class=\"settings-host-option\"><input type=\"radio\" name=\"host_choice\" value=\"127.0.0.1\"{host_local}><span>仅本机（127.0.0.1）</span></label>\
         <label class=\"settings-host-option\"><input type=\"radio\" name=\"host_choice\" value=\"0.0.0.0\"{host_all}><span>对外开放（0.0.0.0，局域网可访问）</span></label>\
         <label class=\"settings-host-option\"><input type=\"radio\" name=\"host_choice\" value=\"custom\"{host_custom}><span>自定义地址</span></label>\
         </div>\
         <div class=\"settings-host-custom\" data-host-custom{host_custom_hidden}>\
         <input name=\"host\" type=\"text\" value=\"{host}\" placeholder=\"例如 192.168.1.20 或 localhost\" aria-label=\"自定义监听地址\" autocomplete=\"off\" spellcheck=\"false\"></div>\
         {panel_host}</div>\
         <label class=\"settings-field\"><span>监听端口{mark_port}</span><input name=\"port\" type=\"text\" inputmode=\"numeric\" pattern=\"[0-9]*\" autocomplete=\"off\" value=\"{port}\" required></label>{panel_port}\
         <div class=\"settings-field settings-roots-field\"><span>根目录{mark_root}</span>{roots_editor}</div>{panel_root}\
         </div></details>",
        open_attr = input.open_attr,
        chevron = input.chevron,
        host_local = host_local,
        host_all = host_all,
        host_custom = host_custom,
        host_custom_hidden = host_custom_hidden,
        host = escape_html(&input.values.host),
        port = escape_html(&input.values.port),
        roots_editor = roots_editor,
    )
}

pub(super) fn settings_content_section(input: &SettingsFormInput<'_>) -> String {
    let (mark_max_preview, panel_max_preview) = help_html("max_preview");
    let (mark_archive_max_depth, panel_archive_max_depth) = help_html("archive_max_depth");
    let unit = input.values.max_preview_unit.as_str();
    format!(
        "<details class=\"settings-group settings-disclosure\"{open_attr}>\
         <summary class=\"settings-summary\"><span class=\"settings-summary-text\"><span class=\"settings-summary-title\">内容与预览</span>\
         <span class=\"settings-summary-desc\">预览上限与压缩包嵌套深度</span></span>\
         <span class=\"settings-summary-actions\"><span class=\"settings-summary-flags\" data-summary-flags></span><span class=\"settings-disclosure-chevron\">{chevron}</span></span></summary>\
         <div class=\"settings-disclosure-body\">\
         <label class=\"settings-field\"><span>预览上限（max-preview）{mark_max_preview}</span>\
         <input type=\"hidden\" name=\"max_preview\" value=\"{max_preview}\" data-label=\"预览上限（max-preview）\">\
         <div class=\"settings-size-field\"><input name=\"max_preview_value\" type=\"text\" inputmode=\"numeric\" pattern=\"[0-9]*\" autocomplete=\"off\" value=\"{max_preview_value}\" aria-label=\"预览上限数值\" required>\
         <select name=\"max_preview_unit\" aria-label=\"预览上限单位\"><option value=\"B\"{max_unit_b}>字节</option><option value=\"K\"{max_unit_k}>KB</option><option value=\"M\"{max_unit_m}>MB</option><option value=\"G\"{max_unit_g}>GB</option></select></div></label>{panel_max_preview}\
         <label class=\"settings-field\"><span>压缩包最大嵌套深度（1–5）{mark_archive_max_depth}</span><input name=\"archive_max_depth\" type=\"text\" inputmode=\"numeric\" pattern=\"[0-9]*\" autocomplete=\"off\" value=\"{archive_max_depth}\" required></label>{panel_archive_max_depth}\
         </div></details>",
        open_attr = input.open_attr,
        chevron = input.chevron,
        max_preview = escape_html(&input.values.max_preview),
        max_preview_value = escape_html(&input.values.max_preview_value),
        max_unit_b = selected(unit == "B"),
        max_unit_k = selected(unit == "K"),
        max_unit_m = selected(unit == "M"),
        max_unit_g = selected(unit == "G"),
        archive_max_depth = escape_html(&input.values.archive_max_depth),
    )
}

pub(super) fn settings_export_section(input: &SettingsFormInput<'_>) -> String {
    let (mark_export_max_bytes, panel_export_max_bytes) = help_html("export_max_bytes");
    let (mark_export_max_pages, panel_export_max_pages) = help_html("export_max_pages");
    let (mark_export_max_depth, panel_export_max_depth) = help_html("export_max_depth");
    let unit = input.values.export_max_bytes_unit.as_str();
    format!(
        "<details class=\"settings-group settings-disclosure\"{open_attr}>\
         <summary class=\"settings-summary\"><span class=\"settings-summary-text\"><span class=\"settings-summary-title\">导出</span>\
         <span class=\"settings-summary-desc\">单文件 HTML 与离线包资源上限、页数与深度</span></span>\
         <span class=\"settings-summary-actions\"><span class=\"settings-summary-flags\" data-summary-flags></span><span class=\"settings-disclosure-chevron\">{chevron}</span></span></summary>\
         <div class=\"settings-disclosure-body\">\
         <label class=\"settings-field\"><span>导出资源上限{mark_export_max_bytes}</span>\
         <input type=\"hidden\" name=\"export_max_bytes\" value=\"{export_max_bytes}\" data-label=\"导出资源上限\">\
         <div class=\"settings-size-field\"><input name=\"export_max_bytes_value\" type=\"text\" inputmode=\"numeric\" pattern=\"[0-9]*\" autocomplete=\"off\" value=\"{export_max_bytes_value}\" aria-label=\"导出资源上限数值\" required>\
         <select name=\"export_max_bytes_unit\" aria-label=\"导出资源上限单位\"><option value=\"B\"{export_unit_b}>字节</option><option value=\"K\"{export_unit_k}>KB</option><option value=\"M\"{export_unit_m}>MB</option><option value=\"G\"{export_unit_g}>GB</option></select></div></label>{panel_export_max_bytes}\
         <label class=\"settings-field\"><span>导出最大页数{mark_export_max_pages}</span><input name=\"export_max_pages\" type=\"text\" inputmode=\"numeric\" pattern=\"[0-9]*\" autocomplete=\"off\" value=\"{export_max_pages}\" required></label>{panel_export_max_pages}\
         <label class=\"settings-field\"><span>导出最大深度{mark_export_max_depth}</span><input name=\"export_max_depth\" type=\"text\" inputmode=\"numeric\" pattern=\"[0-9]*\" autocomplete=\"off\" value=\"{export_max_depth}\" required></label>{panel_export_max_depth}\
         </div></details>",
        open_attr = input.open_attr,
        chevron = input.chevron,
        export_max_bytes = escape_html(&input.values.export_max_bytes),
        export_max_bytes_value = escape_html(&input.values.export_max_bytes_value),
        export_unit_b = selected(unit == "B"),
        export_unit_k = selected(unit == "K"),
        export_unit_m = selected(unit == "M"),
        export_unit_g = selected(unit == "G"),
        export_max_pages = escape_html(&input.values.export_max_pages),
        export_max_depth = escape_html(&input.values.export_max_depth),
    )
}

/// The `连接与并发` group sits between `资源限制` and `TLS 与诊断`. Every
/// field here takes effect only after 保存并重启, which the group summary
/// states once instead of repeating in each help panel.
pub(super) fn settings_connection_section(input: &SettingsFormInput<'_>) -> String {
    format!(
        "<details class=\"settings-group settings-disclosure\"{open_attr}>\
         <summary class=\"settings-summary\"><span class=\"settings-summary-text\"><span class=\"settings-summary-title\">连接与并发</span>\
         <span class=\"settings-summary-desc\">连接数、读超时与重任务并发；修改后需保存并重启生效</span></span>\
         <span class=\"settings-summary-actions\"><span class=\"settings-summary-flags\" data-summary-flags></span><span class=\"settings-disclosure-chevron\">{chevron}</span></span></summary>\
         <div class=\"settings-disclosure-body\">{fields}</div></details>",
        open_attr = input.open_attr,
        chevron = input.chevron,
        fields = input.connection_limits_fields,
    )
}

pub(super) fn settings_tls_section(input: &SettingsFormInput<'_>) -> String {
    let (mark_tls_cert, panel_tls_cert) = help_html("tls_cert_path");
    let (mark_tls_key, panel_tls_key) = help_html("tls_key_path");
    let (mark_verbose, panel_verbose) = help_html("verbose");
    let cert_picker = path_picker_html(&PathPickerInput {
        field_name: "tls_cert_path",
        file_name: "tls_cert_file",
        value: &input.tls.cert_path,
        placeholder: "/path/to/cert.crt",
        path_title: "选择本机证书上传（会替换路径）",
        accept: Some(".crt,.pem,.cer,application/x-pem-file"),
        file_aria_label: "上传 TLS 证书",
        remove_aria_label: "移除 TLS 证书",
        input_aria_label: None,
        uploaded: input.tls.cert_uploaded,
    });
    let key_picker = path_picker_html(&PathPickerInput {
        field_name: "tls_key_path",
        file_name: "tls_key_file",
        value: &input.tls.key_path,
        placeholder: "/path/to/key.key",
        path_title: "选择本机私钥上传（会替换路径）",
        accept: Some(".key,.pem,application/x-pem-file"),
        file_aria_label: "上传 TLS 私钥",
        remove_aria_label: "移除 TLS 私钥",
        input_aria_label: None,
        uploaded: input.tls.key_uploaded,
    });
    format!(
        "<details class=\"settings-group settings-disclosure\"{open_attr}>\
         <summary class=\"settings-summary\"><span class=\"settings-summary-text\"><span class=\"settings-summary-title\">TLS 与诊断</span>\
         <span class=\"settings-summary-desc\">HTTPS 证书与私钥、移除 TLS、请求日志</span></span>\
         <span class=\"settings-summary-actions\"><span class=\"settings-summary-flags\" data-summary-flags></span><span class=\"settings-disclosure-chevron\">{chevron}</span></span></summary>\
         <div class=\"settings-disclosure-body\">\
         <div class=\"settings-field\"><span>TLS 证书{mark_tls_cert}</span>{cert_picker}</div>{panel_tls_cert}\
         <div class=\"settings-field\"><span>TLS 私钥{mark_tls_key}</span>{key_picker}</div>{panel_tls_key}\
         {tls_clear_label}\
         <label class=\"settings-check\"><input type=\"checkbox\" name=\"verbose\"{verbose}><span>输出请求日志{mark_verbose}</span></label>{panel_verbose}\
         </div></details>",
        open_attr = input.open_attr,
        chevron = input.chevron,
        cert_picker = cert_picker,
        key_picker = key_picker,
        tls_clear_label = input.tls.clear_label,
        verbose = checked(input.values.verbose),
    )
}

pub(super) fn settings_form_html(input: &SettingsFormInput<'_>) -> String {
    let restart_code = escape_html(input.live_code.unwrap_or(""));
    let restart_button = if input.live_code.is_some() {
        "<button class=\"action primary\" type=\"submit\" name=\"action\" value=\"restart\">保存并重启</button>"
    } else {
        ""
    };
    format!(
        "<form class=\"settings-form\" method=\"post\" enctype=\"multipart/form-data\" action=\"{settings_action}\">{csrf}\
         <input type=\"hidden\" name=\"restart_code\" value=\"{restart_code}\">\
         {service}\
         {content}\
         {export}\
         <details class=\"settings-group settings-disclosure\"{open_attr}>\
         <summary class=\"settings-summary\"><span class=\"settings-summary-text\"><span class=\"settings-summary-title\">资源限制</span>\
         <span class=\"settings-summary-desc\">压缩包、文件夹打包与格式化的资源上限；数值必须大于 0，0 不表示不限制</span></span>\
         <span class=\"settings-summary-actions\"><span class=\"settings-summary-flags\" data-summary-flags></span><span class=\"settings-disclosure-chevron\">{chevron}</span></span></summary>\
         <div class=\"settings-disclosure-body\">{resource_limits_fields}</div></details>\
         {connection}\
         {tls}\
         {plugin_section}\
         <div class=\"settings-actions\">\
         <button class=\"action\" type=\"submit\" name=\"action\" value=\"save\">保存</button>{restart_button}</div></form>",
        csrf = input.csrf,
        restart_code = restart_code,
        restart_button = restart_button,
        settings_action = SETTINGS_CLEAN_URL,
        service = settings_service_section(input),
        content = settings_content_section(input),
        export = settings_export_section(input),
        open_attr = input.open_attr,
        chevron = input.chevron,
        resource_limits_fields = input.resource_limits_fields,
        connection = settings_connection_section(input),
        tls = settings_tls_section(input),
        plugin_section = plugin_summary_html(input.state, input.form, input.plugin_overrides),
    )
}
