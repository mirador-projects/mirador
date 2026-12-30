use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::{Multipart, Query, State};
use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::response::Response;

use crate::instance;
use crate::roots::RootSet;
use crate::settings_link;

use super::super::http::{empty_response, json_response, see_other};
use super::super::url::SETTINGS_CLEAN_URL;
use super::super::{AppState, RuntimeSettings, RuntimeSnapshot, SettingsFlash, internal_marker};
use super::editor::refresh_snapshot_from_file;
use super::editor::settings_session_ended_page;
use super::form::{
    form_checkbox, prune_managed_tls_files, resolve_tls_settings, settings_from_form,
    validate_listen_preflight,
};
use super::page_form::{
    SaveErrorDialog, SaveFailure, save_json_error, settings_save_early_error, wants_json_response,
};
use super::process::{
    origin_matches_host, session_cookie, settings_method_not_allowed, settings_not_found_response,
    settings_session_state,
};
use super::save_form::{SaveFormData, read_save_form};

pub(super) async fn settings_lock(
    State(state): State<AppState>,
    method: Method,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    if internal_marker(&query) != Some("settings") {
        return settings_not_found_response(false);
    }
    if method != Method::POST {
        return settings_method_not_allowed();
    }
    let runtime = state.runtime.clone();
    if let Some(runtime) = runtime.as_ref()
        && let Some(token) = session_cookie(runtime, &headers)
    {
        let token = token.to_string();
        let now = Instant::now();
        let mut schedule = false;
        {
            let mut sessions = runtime.settings_sessions.lock().unwrap();
            if let Some(session) = sessions.get_mut(&token) {
                // A reload sends pagehide after the new document may already have
                // touched the session; ignore locks for a freshly seen session.
                if now.saturating_duration_since(session.last_seen) >= Duration::from_millis(150) {
                    session.pending_lock = Some(now);
                    schedule = true;
                }
            }
        }
        if schedule {
            let runtime = runtime.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(300)).await;
                let mut sessions = runtime.settings_sessions.lock().unwrap();
                if let Some(session) = sessions.get(&token)
                    && session.pending_lock == Some(now)
                    && session.last_seen <= now
                {
                    sessions.remove(&token);
                }
            });
        }
    }
    empty_response(StatusCode::NO_CONTENT)
}

/// Revoke the settings link(s), clear sessions and nudge the restart signal.
pub(super) fn revoke_and_notify_restart(runtime: &Arc<RuntimeSettings>, original_link_path: &Path) {
    let current_link_path = runtime.instance.link_path();
    if let Err(error) = settings_link::revoke(original_link_path) {
        eprintln!("warning: could not revoke settings link: {error}");
    }
    if current_link_path != original_link_path
        && let Err(error) = settings_link::revoke(&current_link_path)
    {
        eprintln!("warning: could not revoke settings link: {error}");
    }
    runtime.settings_sessions.lock().unwrap().clear();
    let restart = runtime.restart.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(250));
        restart.notify_one();
    });
}

/// Apply a save-only submit to the runtime snapshot and mark the session.
///
/// The per-field merge rule lives in [`EffectiveSettings::overlay_stored`]
/// (settings.rs): every scalar set by the form wins, unset scalars keep the
/// running value, plugins and TLS always follow the saved profile, and roots
/// use the already validated root set from the form.
pub(super) fn apply_saved_snapshot(
    runtime: &Arc<RuntimeSettings>,
    stored: &crate::settings::StoredSettings,
    new_roots: RootSet,
    session_token: &str,
    remember_saved: bool,
) {
    let current = {
        let snapshot = runtime.snapshot.lock().unwrap();
        snapshot.effective.clone()
    };
    let new_effective = current.overlay_stored(stored, new_roots);
    {
        let mut snapshot = runtime.snapshot.lock().unwrap();
        snapshot.effective = new_effective;
    }
    if let Some(session) = runtime
        .settings_sessions
        .lock()
        .unwrap()
        .get_mut(session_token)
    {
        session.flash = remember_saved.then_some(SettingsFlash::Saved);
    }
}

/// Finish a save-only submit: update the snapshot, keep the link, redirect.
pub(super) fn finish_save_only(
    runtime: &Arc<RuntimeSettings>,
    stored: &crate::settings::StoredSettings,
    new_roots: RootSet,
    session_token: &str,
    wants_json: bool,
    uploaded: &[(&'static str, String)],
) -> Response {
    apply_saved_snapshot(runtime, stored, new_roots, session_token, !wants_json);
    if wants_json {
        let settings_revision =
            crate::settings::settings_revision(&runtime.instance.settings_path());
        let uploaded = uploaded
            .iter()
            .map(|(field, path)| (field.to_string(), serde_json::Value::String(path.clone())))
            .collect::<serde_json::Map<String, serde_json::Value>>();
        return json_response(
            StatusCode::OK,
            serde_json::json!({
                "ok": true,
                "action": "save",
                "redirect": SETTINGS_CLEAN_URL,
                "settings_revision": settings_revision,
                "uploaded": uploaded,
            }),
        );
    }
    see_other(SETTINGS_CLEAN_URL)
}

/// Ask the instance to restart, revoke the link and redirect.
pub(super) async fn finish_restart(
    runtime: &Arc<RuntimeSettings>,
    original_link_path: &Path,
    wants_json: bool,
    failure: &SaveFailure<'_>,
    target_code: Option<&str>,
) -> Response {
    let unit_name = runtime.instance.unit_name();
    // Only the exact instance this page observed can receive the restart
    // request. If that instance is gone (or a later instance now runs under
    // the same unit name), the request is intentionally not written: a stale
    // `保存并重启` must never restart a newly started instance. This is not an
    // error: the save already succeeded and the page follows the normal
    // end-of-restart flow.
    if let Some(code) = target_code
        && let Err(error) =
            instance::request_restart(&runtime.instance.base_dir, code, Some(unit_name.as_str()))
    {
        let message = format!("请求重启服务失败：{error}");
        return failure
            .respond(
                &message,
                SaveErrorDialog::Confirm,
                StatusCode::INTERNAL_SERVER_ERROR,
            )
            .await;
    }
    revoke_and_notify_restart(runtime, original_link_path);
    if wants_json {
        return json_response(
            StatusCode::OK,
            serde_json::json!({
                "ok": true,
                "action": "restart",
                "redirect": SETTINGS_CLEAN_URL,
            }),
        );
    }
    see_other(SETTINGS_CLEAN_URL)
}

/// CSRF token and same-origin checks for a settings save.
pub(super) async fn validate_save_request(
    state: &AppState,
    runtime: &Arc<RuntimeSettings>,
    headers: &HeaderMap,
    form: &HashMap<String, String>,
    wants_json: bool,
) -> Result<(), Response> {
    let token = form.get("csrf").map(String::as_str).unwrap_or("");
    if token != runtime.csrf {
        return Err(settings_save_early_error(
            state,
            wants_json,
            StatusCode::FORBIDDEN,
            "设置请求已失效，请刷新设置页后重试",
        )
        .await);
    }
    if let Some(origin) = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
    {
        let host = headers
            .get(header::HOST)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("");
        if !origin_matches_host(origin, host) {
            return Err(settings_save_early_error(
                state,
                wants_json,
                StatusCode::FORBIDDEN,
                "不允许的跨站提交",
            )
            .await);
        }
    }
    Ok(())
}

/// Parse the settings form and validate the listen preflight.
pub(super) async fn parse_stored_form(
    state: &AppState,
    form: &HashMap<String, String>,
    snapshot: &RuntimeSnapshot,
    failure: &SaveFailure<'_>,
    running_main_port: Option<u16>,
) -> Result<(crate::settings::StoredSettings, RootSet), Response> {
    let (mut stored, roots) = match settings_from_form(form) {
        Ok(parsed) => (parsed.stored, parsed.roots),
        Err(error) => {
            return Err(failure
                .respond_field(
                    &error.message,
                    error.field.as_deref(),
                    SaveErrorDialog::Confirm,
                    StatusCode::BAD_REQUEST,
                )
                .await);
        }
    };
    stored.plugins = snapshot.effective.plugins.clone();
    if form_checkbox(form, "plugins_form") {
        for record in &state.plugins.records {
            if record.descriptor.kind == crate::plugin::PluginKind::Core {
                continue;
            }
            let field = format!("plugin:{}", record.descriptor.id);
            if form_checkbox(form, &field) {
                stored.plugins.remove(&record.descriptor.id);
            } else {
                stored.plugins.insert(record.descriptor.id.clone(), false);
            }
        }
    }
    if let Err(error) = validate_listen_preflight(state, running_main_port, &stored).await {
        return Err(failure
            .respond_field(
                &error.message,
                error.field.as_deref(),
                SaveErrorDialog::Confirm,
                StatusCode::BAD_REQUEST,
            )
            .await);
    }
    Ok((stored, roots))
}

/// TLS uploads resolved against the current listener configuration.
pub(super) struct TlsUploads<'a> {
    form: &'a HashMap<String, String>,
    cert: Option<&'a [u8]>,
    key: Option<&'a [u8]>,
}

/// Store or clear TLS paths from the form and uploads.
pub(super) async fn apply_tls_uploads(
    uploads: TlsUploads<'_>,
    runtime: &Arc<RuntimeSettings>,
    save_location: &instance::InstanceLocation,
    stored: &mut crate::settings::StoredSettings,
    failure: &SaveFailure<'_>,
) -> Result<Vec<(&'static str, String)>, Response> {
    let current_tls = {
        let snapshot = runtime.snapshot.lock().unwrap();
        (
            snapshot.effective.tls_cert.clone(),
            snapshot.effective.tls_key.clone(),
        )
    };
    match resolve_tls_settings(
        uploads.form,
        uploads.cert,
        uploads.key,
        &current_tls,
        &save_location.tls_dir(),
    ) {
        Ok(resolved) => {
            stored.tls_cert = resolved.cert;
            stored.tls_key = resolved.key;
            Ok(resolved.uploaded)
        }
        Err(error) => Err(failure
            .respond_field(
                &error.message,
                error.field.as_deref(),
                SaveErrorDialog::Confirm,
                StatusCode::BAD_REQUEST,
            )
            .await),
    }
}

/// Resolve the settings session or the expired-session response.
pub(super) async fn require_settings_session(
    state: &AppState,
    runtime: &Arc<RuntimeSettings>,
    headers: &HeaderMap,
    wants_json: bool,
) -> Result<(String, u64), Response> {
    let Some((session_token, session_ms)) = settings_session_state(runtime, headers) else {
        let message = format!(
            "设置链接已失效，本次保存未执行；请重新运行 mirador settings-link {} 生成新链接。",
            runtime.instance.unit_name()
        );
        if wants_json {
            return Err(save_json_error(
                &message,
                SaveErrorDialog::Confirm,
                StatusCode::NOT_FOUND,
            ));
        }
        return Err(settings_session_ended_page(state, &message).await);
    };
    Ok((session_token, session_ms))
}

/// Marker and method guard shared by the settings save endpoint.
pub(super) fn save_route_guard(
    query: &HashMap<String, String>,
    method: &Method,
) -> Option<Response> {
    if internal_marker(query) != Some("settings") {
        return Some(settings_not_found_response(false));
    }
    if *method != Method::POST {
        return Some(settings_method_not_allowed());
    }
    None
}

/// Hold the settings write lock from the required revision check through TLS
/// side files and the settings commit, so a stale page cannot write anything.
async fn commit_saved_settings(
    save_location: &instance::InstanceLocation,
    stored: &mut crate::settings::StoredSettings,
    form: &HashMap<String, String>,
    runtime: &Arc<RuntimeSettings>,
    uploads: TlsUploads<'_>,
    failure: &SaveFailure<'_>,
) -> Result<Vec<(&'static str, String)>, Response> {
    let Some(expected_revision) = form
        .get("settings_revision")
        .map(String::as_str)
        .filter(|revision| !revision.is_empty())
    else {
        return Err(failure
            .respond(
                "设置页缺少配置版本，请刷新设置页后重试",
                SaveErrorDialog::Confirm,
                StatusCode::BAD_REQUEST,
            )
            .await);
    };
    let path = save_location.settings_path();
    let write_lock = match crate::settings::SettingsWriteLock::acquire(&path) {
        Ok(lock) => lock,
        Err(error) => {
            return Err(failure
                .respond(
                    &format!("保存设置失败：{error}"),
                    SaveErrorDialog::Confirm,
                    StatusCode::INTERNAL_SERVER_ERROR,
                )
                .await);
        }
    };
    if let Err(error) = write_lock.check_revision(&path, expected_revision) {
        return Err(failure
            .respond(
                &format!("保存设置失败：{error}"),
                SaveErrorDialog::Confirm,
                StatusCode::CONFLICT,
            )
            .await);
    }
    let uploaded = apply_tls_uploads(uploads, runtime, save_location, stored, failure).await?;
    if let Err(error) = write_lock.write(&path, stored) {
        return Err(failure
            .respond(
                &format!("保存设置失败：{error}"),
                SaveErrorDialog::Confirm,
                StatusCode::INTERNAL_SERVER_ERROR,
            )
            .await);
    }
    // A save that switches a slot from managed upload to an external path (or
    // clears it) must delete the managed file it no longer references; external
    // paths are never touched. Prune only after the settings write commits so a
    // failed write cannot leave the profile pointing at deleted files.
    prune_managed_tls_files(
        &save_location.tls_dir(),
        stored.tls_cert.as_deref(),
        stored.tls_key.as_deref(),
    );
    Ok(uploaded)
}

pub(super) async fn settings_save(
    State(state): State<AppState>,
    method: Method,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
    multipart: Multipart,
) -> Response {
    if let Some(response) = save_route_guard(&query, &method) {
        return response;
    }
    let wants_json = wants_json_response(&headers);
    let Some(runtime) = state.runtime.clone() else {
        return settings_not_found_response(false);
    };
    let (session_token, session_ms) =
        match require_settings_session(&state, &runtime, &headers, wants_json).await {
            Ok(session) => session,
            Err(response) => return response,
        };
    let original_link_path = runtime.instance.link_path();
    let _save_guard = runtime.save_lock.lock().await;
    let SaveFormData {
        form,
        cert_upload,
        key_upload,
        formatter_uploads: _,
    } = match read_save_form(&state, wants_json, multipart).await {
        Ok(data) => data,
        Err(response) => return response,
    };
    if let Err(response) =
        validate_save_request(&state, &runtime, &headers, &form, wants_json).await
    {
        return response;
    }
    let failure = SaveFailure {
        state: &state,
        runtime: &runtime,
        session_ms,
        form: &form,
        json: wants_json,
    };
    // Re-read `settings.toml` before parsing the submit and remember which
    // instance is live right now; `restart_code` must match that instance.
    let live = refresh_snapshot_from_file(&runtime);
    let running_main_port = live.as_ref().map(|record| record.main_port);
    let snapshot = runtime.snapshot.lock().unwrap().clone();
    let (mut stored, new_roots) =
        match parse_stored_form(&state, &form, &snapshot, &failure, running_main_port).await {
            Ok(parsed) => parsed,
            Err(response) => return response,
        };
    let save_location = runtime.instance.location();
    let uploads = TlsUploads {
        form: &form,
        cert: cert_upload.as_deref(),
        key: key_upload.as_deref(),
    };
    let uploaded = match commit_saved_settings(
        &save_location,
        &mut stored,
        &form,
        &runtime,
        uploads,
        &failure,
    )
    .await
    {
        Ok(uploaded) => uploaded,
        Err(response) => return response,
    };
    if form.get("action").map(String::as_str) == Some("save") {
        return finish_save_only(
            &runtime,
            &stored,
            new_roots,
            &session_token,
            wants_json,
            &uploaded,
        );
    }
    let submitted_code = form.get("restart_code").map(String::as_str).unwrap_or("");
    let target_code = live
        .as_ref()
        .filter(|record| record.code == submitted_code)
        .map(|record| record.code.as_str());
    finish_restart(
        &runtime,
        &original_link_path,
        wants_json,
        &failure,
        target_code,
    )
    .await
}
