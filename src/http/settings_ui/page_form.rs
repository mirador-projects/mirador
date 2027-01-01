use std::collections::HashMap;
use std::path::Path;

use crate::core::html_escape::escape_html;
use crate::domain::settings;
use crate::domain::settings::fields::FieldId;
use crate::runtime::instance;

use crate::core::routes::SETTINGS_CLEAN_URL;
use crate::http::page_icon::icon;
use crate::http::settings_help;
use crate::http::settings_ui::form::{
    EditorValues, checked, selected, settings_checked, settings_field_value,
};
use crate::http::settings_ui::form_helpers::{
    PathPickerInput, is_uploaded_tls_path, path_picker_html,
};
use crate::http::settings_ui::plugins::plugin_summary_html;
use crate::http::settings_ui::roots::{is_root_error_field, roots_editor_html};
use crate::http::state::AppState;

pub(crate) const CONFIRM_BUSY_ROW: &str = "<div class=\"settings-confirm-busy\" id=\"settings-confirm-busy\" hidden>\
<div class=\"settings-confirm-busy-line\"><span class=\"settings-confirm-spinner\" aria-hidden=\"true\"></span>\
<span class=\"settings-confirm-busy-text\" id=\"settings-confirm-busy-text\" role=\"status\" aria-live=\"polite\">正在保存设置…</span></div>\
<div class=\"settings-confirm-progress\" id=\"settings-confirm-progress\" role=\"progressbar\" aria-label=\"格式化器校验进度\" aria-valuemin=\"0\" aria-valuemax=\"0\" aria-valuenow=\"0\" hidden><span class=\"settings-confirm-progress-fill\" id=\"settings-confirm-progress-fill\"></span></div></div>";

fn normalize_display_path(path: &Path) -> String {
    path.components()
        .collect::<std::path::PathBuf>()
        .display()
        .to_string()
}

/// "实例信息" card, laid out like the "运行状态" card below it.
pub(crate) fn settings_config_banner(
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
        plugins = escape_html(&settings::store::plugins_path_display_in(Some(
            shared_config_dir
        ))),
        copy_icon = copy_icon,
        head_icon = icon("description"),
    )
}

/// Confirmation dialog shown before a settings save.
pub(crate) fn settings_dialogs_html(
    form: Option<&HashMap<String, String>>,
    confirm_error: Option<(&str, Option<&FieldId>)>,
) -> String {
    let confirm_action = match form.and_then(|form| form.get("action")).map(String::as_str) {
        Some("restart") => "restart",
        _ => "save",
    };
    let confirm_field_attr = confirm_error
        .and_then(|(_, field)| field)
        .map(|field| format!(" data-confirm-field=\"{}\"", field.as_field_name()))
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
pub(crate) struct TlsEditor {
    pub(crate) cert_path: String,
    pub(crate) key_path: String,
    pub(crate) cert_uploaded: bool,
    pub(crate) key_uploaded: bool,
    pub(crate) clear_label: String,
}

pub(crate) fn tls_editor_state(
    form: Option<&HashMap<String, String>>,
    effective: &crate::domain::settings::EffectiveSettings,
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
        let trigger = settings_help::field_trigger(
            crate::http::settings_ui::form::help_key_for_field("tls_clear"),
        );
        let panel = settings_help::field_panel(crate::http::settings_ui::form::help_key_for_field(
            "tls_clear",
        ));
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
pub(crate) struct SettingsFormInput<'a> {
    pub(crate) state: &'a AppState,
    pub(crate) form: Option<&'a HashMap<String, String>>,
    pub(crate) csrf: &'a str,
    pub(crate) open_attr: &'a str,
    pub(crate) chevron: &'a str,
    pub(crate) resource_limits_fields: &'a str,
    pub(crate) connection_limits_fields: &'a str,
    pub(crate) values: EditorValues,
    pub(crate) tls: &'a TlsEditor,
    pub(crate) plugin_overrides: &'a std::collections::BTreeMap<String, bool>,
    pub(crate) confirm_error: Option<(&'a str, Option<&'a FieldId>)>,
    /// Runtime code of the instance the page observed when it was rendered.
    /// The form echoes it back so a stale `保存并重启` can only target that
    /// exact instance (never a later instance that reused the unit name).
    pub(crate) live_code: Option<&'a str>,
}

/// The `?` trigger and explanation panel rendered around one field.
pub(crate) fn help_html(key: &str) -> (String, String) {
    let key = crate::http::settings_ui::form::help_key_for_field(key);
    (
        settings_help::field_trigger(key),
        settings_help::field_panel(key),
    )
}

pub(crate) fn settings_service_section(input: &SettingsFormInput<'_>) -> String {
    let (mark_host, panel_host) = help_html("host");
    let (mark_port, panel_port) = help_html("port");
    let (mark_root, panel_root) = help_html("root");
    let roots_error = input.confirm_error.and_then(|(message, field)| {
        let field = field.map(FieldId::as_field_name)?;
        is_root_error_field(&field).then_some((message, field))
    });
    let roots_editor = roots_editor_html(
        &input.values.roots,
        roots_error
            .as_ref()
            .map(|(message, field)| (*message, field.as_str())),
    );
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

pub(crate) fn settings_content_section(input: &SettingsFormInput<'_>) -> String {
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

pub(crate) fn settings_export_section(input: &SettingsFormInput<'_>) -> String {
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
pub(crate) fn settings_connection_section(input: &SettingsFormInput<'_>) -> String {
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

pub(crate) fn settings_tls_section(input: &SettingsFormInput<'_>) -> String {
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

pub(crate) fn settings_form_html(input: &SettingsFormInput<'_>) -> String {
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
