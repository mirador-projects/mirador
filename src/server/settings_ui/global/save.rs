//! Global settings save handler: request validation, formatter preparation
//! and the JSON/HTML success paths. Streaming progress lives in `stream.rs`
//! and the plugins/tools commit transaction in `commit.rs`.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

use axum::extract::{Multipart, Query, State};
use axum::http::{HeaderMap, Method, StatusCode};
use axum::response::Response;

use super::super::super::http::{json_response, see_other};
use super::super::super::url::SETTINGS_CLEAN_URL;
use super::super::super::{AppState, RuntimeSettings, SettingsFlash};
use super::super::form::uploaded_tool_path;
use super::super::formatter_validate::{
    FormatterIssue, collect_formatter_targets, validate_formatter_targets,
};
use super::super::page_form::{wants_json_response, wants_ndjson_response};
use super::super::plugins::formatter_paths_from_form;
use super::super::process::settings_not_found_response;
use super::super::save::{require_settings_session, save_route_guard, validate_save_request};
use super::super::save_form::{SaveFormData, read_save_form};
use super::commit::{
    global_upload_limit_from_form, prepare_global_plugins, validate_formatter_upload_sizes,
    write_global_settings,
};
use super::page::GlobalSaveFailure;
use super::stream::{
    StreamingGlobalSave, formatter_validation_error_payload, global_save_success_payload,
    start_streaming_global_save,
};

pub(super) async fn global_settings_save(
    State(state): State<AppState>,
    method: Method,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
    multipart: Multipart,
) -> Response {
    if let Some(response) = save_route_guard(&query, &method) {
        return response;
    }
    let Some(runtime) = state.runtime.clone() else {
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
        Some(runtime.save_lock.lock().await)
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
    let base_dir = runtime.instance.base_dir.clone();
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
    let (upload_limit, upload_limit_bytes) = match global_upload_limit_from_form(&base_dir, &form) {
        Ok(limit) => limit,
        Err(message) => {
            return failure.response(&message, StatusCode::BAD_REQUEST).await;
        }
    };
    let mut formatter_paths = match formatter_paths_from_form(&form) {
        Ok(paths) => paths,
        Err(message) => {
            return failure.response(&message, StatusCode::BAD_REQUEST).await;
        }
    };
    if let Err(message) = validate_formatter_upload_sizes(&formatter_uploads, upload_limit_bytes) {
        return failure
            .response(&message, StatusCode::PAYLOAD_TOO_LARGE)
            .await;
    }
    // One slot holds one value: a new path submitted together with a file is a
    // conflict (old page / no-JS), while the current saved value is the old
    // echo and the upload replaces it. Kept after path validation and the
    // upload limit, before the revision check.
    let current_plugin_config = crate::plugin::load_plugin_config_in(Some(&base_dir)).0;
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
            return failure
                .response(
                    &format!("格式化器 {command} 不能既填路径又上传文件，请刷新页面后重试。"),
                    StatusCode::BAD_REQUEST,
                )
                .await;
        }
    }
    let mut uploaded = serde_json::Map::new();
    for (command, bytes) in &formatter_uploads {
        let path = uploaded_tool_path(&base_dir, command, bytes);
        let path_text = path.to_string_lossy().to_string();
        uploaded.insert(
            format!("formatter_path_{command}"),
            serde_json::Value::String(path_text.clone()),
        );
        formatter_paths.insert(command.clone(), path_text);
    }
    let targets = collect_formatter_targets(&base_dir, &formatter_paths, &formatter_uploads);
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
        return failure.response(&message, StatusCode::BAD_REQUEST).await;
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
    if wants_json {
        return json_response(
            StatusCode::OK,
            global_save_success_payload(base_dir, uploaded),
        );
    }
    if let Some(session) = runtime
        .settings_sessions
        .lock()
        .unwrap()
        .get_mut(session_token)
    {
        session.flash = Some(SettingsFlash::Saved);
    }
    see_other(SETTINGS_CLEAN_URL)
}
