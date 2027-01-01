//! Global settings page and fragment rendering.
//!
//! The page reuses the shared standalone document shell and session helpers;
//! this module owns only the global-specific paths banner, formatter fields,
//! confirmation dialog, page body and error response.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, Method, StatusCode};
use axum::response::Response;

use crate::core::html_escape::escape_html;
use crate::domain::plugin::host::PluginHost;
use crate::runtime::settings_link;

use crate::core::routes::SETTINGS_CLEAN_URL;
use crate::domain::settings::fields::SettingsFormError;
use crate::http::error::{settings_method_not_allowed, settings_not_found_response};
use crate::http::page_icon::icon;
use crate::http::respond::text_response;
use crate::http::security::internal_marker;
use crate::http::settings_ui::form_helpers::{
    PathPickerInput, is_uploaded_tool_path, limit_size_field_html, path_picker_html,
};
use crate::http::settings_ui::page_form::CONFIRM_BUSY_ROW;
use crate::http::settings_ui::response::{SaveErrorDialog, save_json_error_field};
use crate::http::settings_ui::session::{
    PageSession, complete_link_access, expired_link_message, resolve_page_session,
};
use crate::http::settings_ui::shell;
use crate::http::state::AppState;
use crate::runtime::state::RuntimeSettings;

async fn global_error_response(
    runtime: &Arc<RuntimeSettings>,
    session_ms: u64,
    form: &HashMap<String, String>,
    error: &SettingsFormError,
    status: StatusCode,
    wants_json: bool,
) -> Response {
    if wants_json {
        return save_json_error_field(error, SaveErrorDialog::Confirm, status);
    }
    let body = render_global_settings_page(
        runtime,
        &runtime.instance().base_dir,
        session_ms,
        Some(form),
        false,
        Some(error),
    );
    shell::settings_document("全局设置", status, body, false).await
}

fn global_paths_section(base_dir: &Path) -> String {
    let tools = base_dir.join("tools").display().to_string();
    let copy_icon = icon("copy");
    let row = |label: &str, id: &str, value: &str, copy_label: &str| {
        format!(
            "<div class=\"settings-config-row\"><dt>{label}</dt>\
             <dd class=\"settings-config-path-row\">\
             <code class=\"settings-config-path\" id=\"{id}\" title=\"{value}\">{value}</code>\
             <button class=\"settings-copy-btn\" type=\"button\" data-copy-config=\"#{id}\" aria-label=\"{copy_label}\" title=\"{copy_label}\">{copy_icon}</button>\
             </dd></div>",
            label = escape_html(label),
            id = id,
            value = escape_html(value),
            copy_icon = copy_icon,
            copy_label = escape_html(copy_label),
        )
    };
    format!(
        "<section class=\"settings-config-banner\" id=\"settings-config-banner\">\
         <div class=\"settings-config-head\"><span class=\"settings-config-icon\">{head_icon}</span>\
         <div class=\"settings-config-heading\"><span class=\"settings-config-title\">配置文件位置</span></div></div>\
         <div class=\"settings-config-grid is-single\"><section class=\"settings-config-section\">\
         <dl class=\"settings-config-rows\">{plugins}{tools}</dl>\
         </section></div></section>",
        head_icon = icon("folder"),
        plugins = row(
            "插件与格式化器",
            "settings-plugins-path",
            &crate::domain::settings::store::plugins_path_display_in(Some(base_dir)),
            "复制插件与格式化器路径"
        ),
        tools = row(
            "工具目录",
            "settings-tools-path",
            &tools,
            "复制工具目录路径"
        ),
    )
}

fn global_formatters_section(form: Option<&HashMap<String, String>>, base_dir: &Path) -> String {
    let (plugin_config, _) = crate::domain::plugin::config::load_plugin_config_in(Some(base_dir));
    let upload_limit_field = limit_size_field_html(
        form,
        "format_max_upload_bytes",
        "格式化器上传上限",
        &plugin_config.format_max_upload_bytes,
    );
    let mut rows = String::new();
    for (command, label) in PluginHost::formatter_tool_commands() {
        let name = format!("formatter_path_{command}");
        let file_name = format!("formatter_file_{command}");
        let value = form
            .and_then(|values| values.get(&name))
            .cloned()
            .or_else(|| plugin_config.formatter_paths.get(command).cloned())
            .unwrap_or_default();
        let uploaded = is_uploaded_tool_path(base_dir, command, &value);
        let short_label = label.rsplit(" · ").next().unwrap_or(label);
        let file_aria_label = format!("上传 {command} 可执行文件");
        let remove_aria_label = format!("移除 {short_label} 上传文件");
        let picker = path_picker_html(&PathPickerInput {
            field_name: &name,
            file_name: &file_name,
            value: &value,
            placeholder: "不填则自动查找",
            path_title: "选择本机可执行文件上传（会替换路径）",
            accept: None,
            file_aria_label: &file_aria_label,
            remove_aria_label: &remove_aria_label,
            input_aria_label: Some(label),
            uploaded,
        });
        rows.push_str(&format!(
            "<div class=\"settings-field\"><span>{label}</span>{picker}</div>",
            label = escape_html(label),
            picker = picker,
        ));
    }
    format!(
        "<details class=\"settings-group settings-disclosure\" open>\
         <summary class=\"settings-summary\"><span class=\"settings-summary-text\">\
         <span class=\"settings-summary-title\">格式化器与工具</span>\
         <span class=\"settings-summary-desc\">没填路径也没上传时，自动查找 PATH 或使用内置格式化器</span></span>\
         <span class=\"settings-summary-actions\"><span class=\"settings-summary-flags\" data-summary-flags></span>\
         <span class=\"settings-disclosure-chevron\">{chevron}</span></span></summary>\
         <div class=\"settings-disclosure-body\">{rows}{upload_limit_field}</div></details>",
        chevron = icon("chevron"),
        rows = rows,
        upload_limit_field = upload_limit_field,
    )
}

fn global_confirm_dialog(confirm_error: Option<&SettingsFormError>) -> String {
    let confirm_open_attr = if let Some(error) = confirm_error {
        let field_attr = error
            .field
            .as_ref()
            .map(|field| format!(" data-confirm-field=\"{}\"", field.as_field_name()))
            .unwrap_or_default();
        format!(" data-open-confirm=\"1\" data-confirm-action=\"save\"{field_attr}")
    } else {
        String::new()
    };
    let confirm_error_hidden = if confirm_error.is_some() {
        ""
    } else {
        " hidden"
    };
    let confirm_error_text = escape_html(
        confirm_error
            .map(|error| error.message.as_str())
            .unwrap_or(""),
    );
    format!(
        "<dialog class=\"settings-profile-dialog settings-confirm-dialog\" id=\"settings-confirm-dialog\" aria-modal=\"true\" aria-labelledby=\"settings-confirm-title\" aria-describedby=\"settings-confirm-desc settings-confirm-restart\"{confirm_open_attr}>\
         <form class=\"settings-profile-form\" id=\"settings-confirm-form\" method=\"dialog\">\
         <div class=\"settings-profile-head\"><span class=\"settings-profile-icon\">{icon}</span>\
         <div class=\"settings-profile-heading\"><h2 class=\"settings-profile-title\" id=\"settings-confirm-title\">确认保存设置</h2>\
         <p class=\"settings-profile-desc\" id=\"settings-confirm-desc\">确认后保存到全局配置。</p></div></div>\
         <div class=\"settings-confirm-groups\" id=\"settings-confirm-changes-list\"></div>\
         <div class=\"settings-confirm-note\" id=\"settings-confirm-restart\" role=\"note\">{info_icon}\
         <p>保存不影响正在运行的实例，重启后生效。</p></div>\
         <div class=\"settings-dialog-error-area\" id=\"settings-confirm-error-area\"{confirm_error_hidden}>\
         <p class=\"settings-profile-error\" id=\"settings-confirm-error\" role=\"alert\"{confirm_error_hidden}>{confirm_error_text}</p>\
         <button class=\"action settings-dialog-goto\" type=\"button\" id=\"settings-confirm-goto\" hidden>定位到问题字段</button></div>\
         {busy}\
         <div class=\"settings-profile-actions\"><button class=\"action\" type=\"button\" id=\"settings-confirm-cancel\">取消</button>\
         <button class=\"action primary\" type=\"button\" id=\"settings-confirm-confirm\">确认保存</button></div>\
         </form></dialog>",
        confirm_open_attr = confirm_open_attr,
        confirm_error_hidden = confirm_error_hidden,
        confirm_error_text = confirm_error_text,
        busy = CONFIRM_BUSY_ROW,
        icon = icon("description"),
        info_icon = icon("info"),
    )
}

fn render_global_settings_page(
    runtime: &RuntimeSettings,
    base_dir: &Path,
    session_ms: u64,
    form: Option<&HashMap<String, String>>,
    flash: bool,
    error: Option<&SettingsFormError>,
) -> String {
    let notice = if flash {
        "<p class=\"source-note source-notice settings-saved\" id=\"settings-saved-status\" role=\"status\">全局设置已保存。</p>".to_string()
    } else {
        String::new()
    };
    let form_start = format!(
        "<form class=\"settings-form\" id=\"global-settings-form\" method=\"post\" enctype=\"multipart/form-data\" action=\"{SETTINGS_CLEAN_URL}\">"
    );
    let field_metadata_json =
        escape_html(&crate::domain::settings::fields::metadata_json().to_string());
    format!(
        "<div class=\"content-card settings-standalone-card settings-global-page\" id=\"settings-page\" data-session-ms=\"{session_ms}\">\
         <header class=\"settings-standalone-head\"><h1>全局设置</h1></header>\
         {notice}{paths}{form_start}\
         <input type=\"hidden\" name=\"csrf\" value=\"{csrf}\">\
         <input type=\"hidden\" name=\"plugins_revision\" value=\"{plugins_revision}\">\
         <input type=\"hidden\" id=\"settings-field-metadata\" value=\"{field_metadata_json}\">\
         {formatters}\
         <div class=\"settings-actions\"><button class=\"action primary\" type=\"submit\" name=\"action\" value=\"save\">保存</button></div>\
         </form>{confirm_dialog}</div>",
        session_ms = session_ms,
        notice = notice,
        paths = global_paths_section(base_dir),
        form_start = form_start,
        csrf = escape_html(runtime.csrf()),
        plugins_revision = escape_html(&crate::domain::plugin::config::plugin_config_revision_in(
            base_dir
        )),
        formatters = global_formatters_section(form, base_dir),
        field_metadata_json = field_metadata_json,
        confirm_dialog = global_confirm_dialog(error),
    )
}

pub(crate) struct GlobalSaveFailure<'a> {
    pub(crate) runtime: &'a Arc<RuntimeSettings>,
    pub(crate) session_ms: u64,
    pub(crate) form: &'a HashMap<String, String>,
    pub(crate) wants_json: bool,
}

impl GlobalSaveFailure<'_> {
    pub(crate) async fn response(&self, message: &str, status: StatusCode) -> Response {
        self.response_error(&SettingsFormError::plain(message), status)
            .await
    }

    pub(crate) async fn response_error(
        &self,
        error: &SettingsFormError,
        status: StatusCode,
    ) -> Response {
        global_error_response(
            self.runtime,
            self.session_ms,
            self.form,
            error,
            status,
            self.wants_json,
        )
        .await
    }
}

pub(crate) async fn global_settings_page(
    State(state): State<AppState>,
    method: Method,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    if internal_marker(&query) != Some("settings") {
        return settings_not_found_response(method == Method::HEAD);
    }
    if method != Method::GET && method != Method::HEAD {
        return settings_method_not_allowed();
    }
    let Some(runtime) = state.runtime().cloned() else {
        return settings_not_found_response(method == Method::HEAD);
    };
    if method == Method::GET
        && let Some(access) = query.get("access")
    {
        let link_path = runtime.instance().link_path();
        let Some(record) = settings_link::validate_active(&link_path, access) else {
            return shell::session_ended_page("全局设置", &expired_link_message(&runtime)).await;
        };
        return complete_link_access(&runtime, &record, state.tls());
    }
    match resolve_page_session(&runtime, &headers, &query) {
        PageSession::Ping => text_response(StatusCode::OK, "ok"),
        PageSession::MissingPing => settings_not_found_response(method == Method::HEAD),
        PageSession::Ended => {
            shell::session_ended_page("全局设置", &expired_link_message(&runtime)).await
        }
        PageSession::Active {
            session_ms,
            saved_flash,
        } => {
            let body = render_global_settings_page(
                &runtime,
                &runtime.instance().base_dir,
                session_ms,
                None,
                saved_flash,
                None,
            );
            let mut response =
                shell::settings_document("全局设置", StatusCode::OK, body, method == Method::HEAD)
                    .await;
            if method == Method::HEAD {
                *response.body_mut() = Body::empty();
            }
            response
        }
    }
}
