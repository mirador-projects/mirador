//! Global settings save handler: request validation, formatter preparation
//! and the JSON/HTML success paths. Streaming progress lives in `stream.rs`
//! and the plugins/tools commit transaction in `commit.rs`.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::Arc;

use axum::extract::{Multipart, Query, State};
use axum::http::{HeaderMap, Method, StatusCode};
use axum::response::Response;

use crate::domain::settings::fields::{FieldId, SettingsFormError};
use crate::http::error::settings_not_found_response;
use crate::http::respond::json_response;
use crate::http::settings_ui::formatter_validate::{
    FormatterIssue, FormatterTarget, collect_formatter_targets, validate_formatter_targets,
};
use crate::http::settings_ui::global::commit::{
    global_upload_limit_from_form, prepare_global_plugins, validate_formatter_upload_sizes,
    write_global_settings,
};
use crate::http::settings_ui::global::page::GlobalSaveFailure;
use crate::http::settings_ui::global::stream::{
    StreamingGlobalSave, formatter_validation_error_payload, global_save_success_payload,
    start_streaming_global_save,
};
use crate::http::settings_ui::plugins::formatter_paths_from_form;
use crate::http::settings_ui::response::{
    JsonFlash, save_success_response, wants_json_response, wants_ndjson_response,
};
use crate::http::settings_ui::save::{
    require_settings_session, save_route_guard, validate_save_request,
};
use crate::http::settings_ui::save_form::{SaveFormData, read_save_form};
use crate::http::settings_ui::upload::uploaded_tool_path;
use crate::http::state::AppState;
use crate::runtime::state::RuntimeSettings;

struct GlobalSaveInputs {
    upload_limit: Option<String>,
    formatter_paths: BTreeMap<String, String>,
    uploaded: serde_json::Map<String, serde_json::Value>,
    targets: Vec<FormatterTarget>,
}

struct GlobalSaveInputError {
    error: SettingsFormError,
    status: StatusCode,
}

/// Validate formatter paths/uploads and compute target paths + the probe list
/// for one global save. Kept outside the handler so each step returns its
/// structured field error and exact status code.
fn prepare_global_save_inputs(
    base_dir: &Path,
    form: &HashMap<String, String>,
    formatter_uploads: &BTreeMap<String, Vec<u8>>,
) -> Result<GlobalSaveInputs, GlobalSaveInputError> {
    let (upload_limit, upload_limit_bytes) = global_upload_limit_from_form(base_dir, form)
        .map_err(|error| GlobalSaveInputError {
            error,
            status: StatusCode::BAD_REQUEST,
        })?;
    let mut formatter_paths =
        formatter_paths_from_form(form).map_err(|error| GlobalSaveInputError {
            error,
            status: StatusCode::BAD_REQUEST,
        })?;
    validate_formatter_upload_sizes(formatter_uploads, upload_limit_bytes).map_err(|error| {
        GlobalSaveInputError {
            error,
            status: StatusCode::PAYLOAD_TOO_LARGE,
        }
    })?;
    // One slot holds one value: a new path submitted together with a file is a
    // conflict (old page / no-JS), while the current saved value is the old
    // echo and the upload replaces it. Kept after path validation and the
    // upload limit, before the revision check.
    let current_plugin_config =
        crate::domain::plugin::config::load_plugin_config_in(Some(base_dir)).0;
    for command in formatter_uploads.keys() {
        let Some(submitted) = formatter_paths.get(command) else {
            continue;
        };
        let current = current_plugin_config
            .formatter_paths
            .get(command)
            .map(String::as_str)
            .unwrap_or("");
        if submitted != current {
            return Err(GlobalSaveInputError {
                error: SettingsFormError::field(
                    format!("格式化器 {command} 不能既填路径又上传文件，请刷新页面后重试。"),
                    FieldId::FormatterPath(command.clone()),
                ),
                status: StatusCode::BAD_REQUEST,
            });
        }
    }
    let mut uploaded = serde_json::Map::new();
    for (command, bytes) in formatter_uploads {
        let path = uploaded_tool_path(base_dir, command, bytes);
        let path_text = path.to_string_lossy().to_string();
        uploaded.insert(
            format!("formatter_path_{command}"),
            serde_json::Value::String(path_text.clone()),
        );
        formatter_paths.insert(command.clone(), path_text);
    }
    let targets = collect_formatter_targets(base_dir, &formatter_paths, formatter_uploads);
    Ok(GlobalSaveInputs {
        upload_limit,
        formatter_paths,
        uploaded,
        targets,
    })
}

pub(crate) async fn global_settings_save(
    State(state): State<AppState>,
    method: Method,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
    multipart: Multipart,
) -> Response {
    if let Some(response) = save_route_guard(&query, &method) {
        return response;
    }
    let Some(runtime) = state.runtime().cloned() else {
        return settings_not_found_response(false);
    };
    let streaming = wants_ndjson_response(&headers);
    let wants_json = wants_json_response(&headers) || streaming;
    let (session_token, session_ms) =
        match require_settings_session(&state, &runtime, &headers, wants_json).await {
            Ok(session) => session,
            Err(response) => return response,
        };
    let _guard = if streaming {
        None
    } else {
        Some(runtime.save_lock().lock().await)
    };
    let SaveFormData {
        form,
        formatter_uploads,
        ..
    } = match read_save_form(&state, wants_json, multipart).await {
        Ok(data) => data,
        Err(response) => return response,
    };
    if let Err(response) =
        validate_save_request(&state, &runtime, &headers, &form, wants_json).await
    {
        return response;
    }
    let failure = GlobalSaveFailure {
        runtime: &runtime,
        session_ms,
        form: &form,
        wants_json,
    };
    let base_dir = runtime.instance().base_dir.clone();
    let Some(expected_plugins) = form
        .get("plugins_revision")
        .map(String::as_str)
        .filter(|revision| !revision.is_empty())
    else {
        return failure
            .response(
                "全局设置页缺少配置版本，请刷新设置页后重试",
                StatusCode::BAD_REQUEST,
            )
            .await;
    };
    let GlobalSaveInputs {
        upload_limit,
        formatter_paths,
        uploaded,
        targets,
        ..
    } = match prepare_global_save_inputs(&base_dir, &form, &formatter_uploads) {
        Ok(inputs) => inputs,
        Err(error) => {
            return failure.response_error(&error.error, error.status).await;
        }
    };
    if streaming {
        return start_streaming_global_save(StreamingGlobalSave {
            runtime: runtime.clone(),
            base_dir,
            expected_plugins: expected_plugins.to_string(),
            upload_limit,
            formatter_paths,
            formatter_uploads,
            uploaded,
            targets,
        });
    }
    let issues = validate_formatter_targets(targets, |_| {}).await;
    if !issues.is_empty() {
        if wants_json {
            return json_response(
                StatusCode::BAD_REQUEST,
                formatter_validation_error_payload(&issues),
            );
        }
        let mut message = FormatterIssue::summary(&issues);
        for issue in &issues {
            message.push(' ');
            message.push_str(&issue.message);
        }
        let error = match issues.first() {
            Some(issue) => SettingsFormError::field(message, issue.field.clone()),
            None => SettingsFormError::plain(message),
        };
        return failure
            .response_error(&error, StatusCode::BAD_REQUEST)
            .await;
    }
    let prepared =
        match prepare_global_plugins(&base_dir, expected_plugins, formatter_paths, upload_limit) {
            Ok(prepared) => prepared,
            Err((message, status)) => {
                return failure.response(&message, status).await;
            }
        };
    let commit = write_global_settings(&base_dir, &formatter_uploads, &prepared);
    drop(prepared);
    if let Err((message, status)) = commit {
        return failure.response(&message, status).await;
    }
    global_save_success(&base_dir, &runtime, &session_token, wants_json, &uploaded)
}

fn global_save_success(
    base_dir: &Path,
    runtime: &Arc<RuntimeSettings>,
    session_token: &str,
    wants_json: bool,
    uploaded: &serde_json::Map<String, serde_json::Value>,
) -> Response {
    let payload = wants_json.then(|| global_save_success_payload(base_dir, uploaded));
    // The global flow keeps an existing pending flash untouched on JSON saves;
    // plain posts set it and redirect (both handled by the shared helper).
    save_success_response(runtime, session_token, payload, JsonFlash::Keep)
}
