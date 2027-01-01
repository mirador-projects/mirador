use std::collections::HashMap;
use std::path::Path;

use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, Method, StatusCode};
use axum::response::Response;

use crate::core::html_escape::escape_html;
use crate::domain::settings;
use crate::runtime::instance;
use crate::runtime::settings_link;

use crate::http::error::{settings_method_not_allowed, settings_not_found_response};
use crate::http::page_icon::icon;
use crate::http::respond::text_response;
use crate::http::security::internal_marker;
use crate::http::settings_runtime::{displayed_port, displayed_port_string, runtime_status_html};
use crate::http::settings_ui::form::{
    EditorValues, settings_checked, settings_field_value, split_size_display,
};
use crate::http::settings_ui::form_helpers::{
    connection_limits_fields_html, insert_limit_baselines, is_uploaded_tls_path,
    resource_limits_fields_html, settings_baseline, size_values_equal,
};
use crate::http::settings_ui::page_form::{
    SettingsFormInput, settings_config_banner, settings_dialogs_html, settings_form_html,
    tls_editor_state,
};
use crate::http::settings_ui::roots::root_editor_values;
use crate::http::settings_ui::session::{
    PageSession, complete_link_access, expired_link_message, resolve_page_session,
    settings_session_ended_page,
};
use crate::http::settings_ui::shell;
use crate::http::settings_ui::state_sync::{fallback_roots, file_effective};
use crate::http::state::AppState;
use crate::runtime::state::{RuntimeSettings, RuntimeSnapshot, SettingsFlash};

/// Shared snapshot/baseline context for the settings editor.
pub(crate) struct EditorContext<'a> {
    snapshot: &'a RuntimeSnapshot,
    baseline: &'a crate::domain::settings::StoredSettings,
}

pub(crate) fn editor_values(
    form: Option<&HashMap<String, String>>,
    ctx: &EditorContext<'_>,
    error_field: Option<&str>,
) -> EditorValues {
    let snapshot = ctx.snapshot;
    let baseline = ctx.baseline;
    let effective = snapshot.effective();
    let value = |name: &str, fallback: String| settings_field_value(form, name, fallback);
    let host = value("host", effective.host.clone());
    let host_is_custom = host != "127.0.0.1" && host != "0.0.0.0";
    let port = value("port", displayed_port_string(snapshot, baseline, true));
    let baseline_roots = baseline.roots.clone().unwrap_or_default();
    let roots = root_editor_values(form, &baseline_roots, error_field);
    let max_preview = value("max_preview", effective.max_preview.clone());
    let (max_preview_default_value, max_preview_default_unit) = split_size_display(&max_preview);
    let max_preview_value = value("max_preview_value", max_preview_default_value);
    let max_preview_unit = value("max_preview_unit", max_preview_default_unit);
    let export_max_bytes = value("export_max_bytes", effective.export_max_bytes.clone());
    let (export_default_value, export_default_unit) = split_size_display(&export_max_bytes);
    let export_max_bytes_value = value("export_max_bytes_value", export_default_value);
    let export_max_bytes_unit = value("export_max_bytes_unit", export_default_unit);
    let export_max_pages = value("export_max_pages", effective.export_max_pages.to_string());
    let export_max_depth = value("export_max_depth", effective.export_max_depth.to_string());
    let archive_max_depth = value("archive_max_depth", effective.archive_max_depth.to_string());
    let verbose = settings_checked(form, "verbose", effective.verbose);
    EditorValues {
        host,
        host_is_custom,
        port,
        roots,
        max_preview,
        max_preview_value,
        max_preview_unit,
        export_max_bytes,
        export_max_bytes_value,
        export_max_bytes_unit,
        export_max_pages,
        export_max_depth,
        archive_max_depth,
        verbose,
    }
}

/// Baseline values the confirmation dialog compares the form against.
pub(crate) struct BaselineMapInput<'a> {
    baseline: &'a crate::domain::settings::StoredSettings,
    snapshot: &'a RuntimeSnapshot,
    effective: &'a crate::domain::settings::EffectiveSettings,
    tls_dir: &'a Path,
}

/// Port baselines use the same displayed value as the form.
pub(crate) fn insert_port_baselines(
    map: &mut std::collections::BTreeMap<String, String>,
    input: &BaselineMapInput<'_>,
) {
    let port_baseline =
        |shown: Option<u16>| shown.map(|value| value.to_string()).unwrap_or_default();
    map.insert(
        "host".to_string(),
        input.baseline.host.clone().unwrap_or_default(),
    );
    map.insert(
        "port".to_string(),
        port_baseline(displayed_port(input.snapshot, input.baseline, true)),
    );
}

pub(crate) fn settings_baseline_map(
    input: &BaselineMapInput<'_>,
) -> std::collections::BTreeMap<String, String> {
    let BaselineMapInput {
        baseline,
        effective,
        ..
    } = *input;
    let mut baseline_map: std::collections::BTreeMap<String, String> =
        std::collections::BTreeMap::new();
    insert_port_baselines(&mut baseline_map, input);
    {
        let bool_text = |value: bool| if value { "true" } else { "false" }.to_string();
        // If a size means the same as the effective value (20M vs 20480K),
        // keep the effective spelling so the form is not reported as edited.
        let aligned_size = |baseline_value: &str, effective_value: &str| -> String {
            if size_values_equal(baseline_value, effective_value) {
                effective_value.to_string()
            } else {
                baseline_value.to_string()
            }
        };
        baseline_map.insert(
            "max_preview".to_string(),
            aligned_size(
                baseline.max_preview.as_deref().unwrap_or(""),
                &effective.max_preview,
            ),
        );
        baseline_map.insert(
            "export_max_bytes".to_string(),
            aligned_size(
                baseline.export_max_bytes.as_deref().unwrap_or(""),
                &effective.export_max_bytes,
            ),
        );
        baseline_map.insert(
            "export_max_pages".to_string(),
            baseline
                .export_max_pages
                .map(|value| value.to_string())
                .unwrap_or_default(),
        );
        baseline_map.insert(
            "export_max_depth".to_string(),
            baseline
                .export_max_depth
                .map(|value| value.to_string())
                .unwrap_or_default(),
        );
        baseline_map.insert(
            "archive_max_depth".to_string(),
            baseline
                .archive_max_depth
                .map(|value| value.to_string())
                .unwrap_or_default(),
        );
        baseline_map.insert(
            "tls_cert_path".to_string(),
            baseline.tls_cert.clone().unwrap_or_default(),
        );
        baseline_map.insert(
            "tls_key_path".to_string(),
            baseline.tls_key.clone().unwrap_or_default(),
        );
        // A managed TLS file baseline is the uploaded state, not a plain path;
        // without the marker the freshly rendered uploaded picker would look
        // dirty (and showing 「已移除」 after removal needs to know this).
        for (field, value, file_name) in [
            ("tls_cert_path", baseline.tls_cert.as_deref(), "cert.pem"),
            ("tls_key_path", baseline.tls_key.as_deref(), "key.pem"),
        ] {
            if value.is_some_and(|path| is_uploaded_tls_path(input.tls_dir, path, file_name)) {
                baseline_map.insert(format!("{field}__uploaded"), "1".to_string());
            }
        }
        baseline_map.insert(
            "verbose".to_string(),
            bool_text(baseline.verbose.unwrap_or(false)),
        );
        insert_limit_baselines(&mut baseline_map, baseline, effective);
    }
    baseline_map
}

/// Startup snapshot and profile baseline.
pub(crate) struct EditorSetup {
    snapshot: RuntimeSnapshot,
    profile_location: instance::InstanceLocation,
    baseline: crate::domain::settings::StoredSettings,
    running: bool,
    live_code: Option<String>,
    /// Roots the live main instance actually serves (shown by the status card
    /// while running; the form still edits the saved roots).
    live_roots: Option<crate::core::roots::RootMap>,
}

pub(crate) fn editor_setup(runtime: &RuntimeSettings) -> EditorSetup {
    let mut snapshot = crate::runtime::state::lock_recover(runtime.snapshot()).clone();
    let instance_ctx = runtime.instance();
    let profile_location = instance_ctx.location();
    let stored_profile = settings::store::load_stored_from(&profile_location.settings_path());
    let live = instance::find_live_run_unit(&instance_ctx.base_dir, &instance_ctx.unit_name());
    let effective = file_effective(runtime, &stored_profile, live.as_ref());
    snapshot.set_effective(effective.clone());
    crate::runtime::state::lock_recover(runtime.snapshot()).set_effective(effective);
    // The form starts from the run unit's saved roots.
    let fallback = fallback_roots(runtime, live.as_ref());
    let fallback_root = fallback
        .primary_path()
        .map(|path| path.to_string_lossy().to_string())
        .unwrap_or_else(|| instance_ctx.base_dir.to_string_lossy().to_string());
    let baseline = settings_baseline(
        &stored_profile,
        live.as_ref()
            .and_then(|record| record.default_root.as_deref()),
        &fallback_root,
        &fallback,
    );
    let live_roots = live.as_ref().map(|record| {
        crate::core::roots::RootMap::new(
            record
                .roots
                .iter()
                .map(|entry| {
                    (
                        entry.name.as_str().to_string(),
                        entry.path.to_string_lossy().to_string(),
                    )
                })
                .collect(),
        )
    });
    EditorSetup {
        snapshot,
        profile_location,
        baseline,
        running: live.is_some(),
        live_code: live.map(|record| record.code),
        live_roots,
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn render_settings_page(
    state: &AppState,
    runtime: &RuntimeSettings,
    session_ms: u64,
    flash: Option<SettingsFlash>,
    form: Option<&HashMap<String, String>>,
    error: Option<&str>,
    confirm_error: Option<(&str, Option<&crate::domain::settings::fields::FieldId>)>,
    status: StatusCode,
) -> Response {
    let EditorSetup {
        snapshot,
        profile_location,
        baseline,
        running,
        live_code,
        live_roots,
    } = editor_setup(runtime);
    let effective = snapshot.effective();
    let ctx = EditorContext {
        snapshot: &snapshot,
        baseline: &baseline,
    };
    let error_field = confirm_error
        .and_then(|(_, field)| field)
        .map(crate::domain::settings::fields::FieldId::as_field_name);
    let values = editor_values(form, &ctx, error_field.as_deref());
    let tls_dir = profile_location.tls_dir();
    let tls = tls_editor_state(form, snapshot.effective(), &tls_dir);
    let settings_revision =
        crate::domain::settings::store::settings_revision(&profile_location.settings_path());
    let csrf = format!(
        "<input type=\"hidden\" name=\"csrf\" value=\"{}\">\
         <input type=\"hidden\" name=\"settings_revision\" value=\"{}\">",
        escape_html(runtime.csrf()),
        escape_html(&settings_revision)
    );
    let notice = if let Some(error) = error {
        format!(
            "<p class=\"source-note source-notice settings-error\" role=\"alert\">{}</p>",
            escape_html(error)
        )
    } else if flash == Some(SettingsFlash::Saved) {
        "<p class=\"source-note source-notice settings-saved\" id=\"settings-saved-status\" role=\"status\">设置已保存。</p>".to_string()
    } else {
        String::new()
    };
    let open_attr = "";
    let chevron = icon("chevron");
    // Each field title carries its `?` trigger right after the text; the
    // explanation panel follows the control so no-JS inline fallback and the
    // mobile inline expansion both land directly under the field.
    let resource_limits_fields = resource_limits_fields_html(form, effective);
    let connection_limits_fields = connection_limits_fields_html(form, effective);
    let baseline_map = settings_baseline_map(&BaselineMapInput {
        baseline: &baseline,
        snapshot: &snapshot,
        effective,
        tls_dir: &tls_dir,
    });
    // The status card reports what the live service actually serves; once the
    // unit is stopped it falls back to the roots saved in settings.toml.
    let roots_map = live_roots
        .clone()
        .filter(|_| running)
        .unwrap_or_else(|| baseline.roots.clone().unwrap_or_default());
    let runtime_banner = runtime_status_html(running, &roots_map);
    let baseline_json =
        escape_html(&serde_json::to_string(&baseline_map).unwrap_or_else(|_| "{}".to_string()));
    let roots_baseline: Vec<serde_json::Value> = baseline
        .roots
        .as_ref()
        .map(|map| {
            map.entries()
                .iter()
                .map(|(name, path)| serde_json::json!({ "name": name, "path": path }))
                .collect()
        })
        .unwrap_or_default();
    let roots_baseline_json =
        escape_html(&serde_json::to_string(&roots_baseline).unwrap_or_else(|_| "[]".to_string()));
    let confirm_dialog = settings_dialogs_html(form, confirm_error);
    let form_html = settings_form_html(&SettingsFormInput {
        state,
        form,
        csrf: &csrf,
        open_attr,
        chevron,
        resource_limits_fields: &resource_limits_fields,
        connection_limits_fields: &connection_limits_fields,
        values,
        tls: &tls,
        plugin_overrides: &snapshot.effective().plugins,
        confirm_error,
        live_code: live_code.as_deref(),
    });
    // The settings process always renders with a run-unit runtime that records
    // the shared config directory; never re-read the process environment here.
    let shared_config_dir = runtime.instance().base_dir.clone();
    let config_banner = settings_config_banner(&profile_location, &shared_config_dir);
    let field_metadata_json =
        escape_html(&crate::domain::settings::fields::run_unit_metadata_json().to_string());
    let body = format!(
        "<div class=\"content-card settings-standalone-card\" id=\"settings-page\" data-session-ms=\"{session_ms}\">\
         <header class=\"settings-standalone-head\"><h1>设置</h1></header>\
         {notice}{config_banner}{runtime_banner}{form_html}\
         <input type=\"hidden\" id=\"settings-unit-baseline\" value=\"{baseline_json}\">\
         <input type=\"hidden\" id=\"settings-roots-baseline\" value=\"{roots_baseline_json}\">\
         <input type=\"hidden\" id=\"settings-field-metadata\" value=\"{field_metadata_json}\">{confirm_dialog}</div>",
        runtime_banner = runtime_banner,
        roots_baseline_json = roots_baseline_json,
        field_metadata_json = field_metadata_json,
    );
    shell::settings_document("设置", status, body, false).await
}

pub(crate) async fn settings_page(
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
            return settings_session_ended_page(&state, &expired_link_message(&runtime)).await;
        };
        return complete_link_access(&runtime, &record, state.tls());
    }
    match resolve_page_session(&runtime, &headers, &query) {
        PageSession::Ping => text_response(StatusCode::OK, "ok"),
        PageSession::MissingPing => settings_not_found_response(method == Method::HEAD),
        PageSession::Ended => {
            settings_session_ended_page(&state, &expired_link_message(&runtime)).await
        }
        PageSession::Active {
            session_ms,
            saved_flash,
        } => {
            let mut response = render_settings_page(
                &state,
                &runtime,
                session_ms,
                saved_flash.then_some(SettingsFlash::Saved),
                None,
                None,
                None,
                StatusCode::OK,
            )
            .await;
            if method == Method::HEAD {
                *response.body_mut() = Body::empty();
            }
            response
        }
    }
}
