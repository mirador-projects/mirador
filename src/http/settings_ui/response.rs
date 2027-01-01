//! Save responses shared by the run-unit and global settings origins:
//! JSON/NDJSON negotiation, structured save failures and early error pages.

use std::collections::HashMap;
use std::sync::Arc;

use axum::http::{HeaderMap, StatusCode, header};
use axum::response::Response;

use crate::core::routes::SETTINGS_CLEAN_URL;
use crate::domain::settings::fields::{FieldId, SettingsFormError};
use crate::http::page::error::error_page;
use crate::http::respond::{json_response, see_other};
use crate::http::settings_ui::editor::render_settings_page;
use crate::http::state::AppState;
use crate::runtime::state::{RuntimeSettings, SettingsFlash};

/// The confirmation dialog a failed settings save belongs to.
#[derive(Clone, Copy)]
pub(crate) enum SaveErrorDialog {
    Confirm,
}

impl SaveErrorDialog {
    pub(crate) fn name(self) -> &'static str {
        match self {
            SaveErrorDialog::Confirm => "confirm",
        }
    }
}

/// Settings saves from the confirmation flow submit asynchronously with
/// `Accept: application/json`; the same validation branches fall back to a
/// full settings page (with `data-open*` markers) for plain form posts.
pub(crate) struct SaveFailure<'a> {
    pub(crate) state: &'a AppState,
    pub(crate) runtime: &'a RuntimeSettings,
    pub(crate) session_ms: u64,
    pub(crate) form: &'a HashMap<String, String>,
    pub(crate) json: bool,
}

impl SaveFailure<'_> {
    pub(crate) async fn respond(
        &self,
        message: &str,
        dialog: SaveErrorDialog,
        status: StatusCode,
    ) -> Response {
        self.respond_error(&SettingsFormError::plain(message), dialog, status)
            .await
    }

    /// Respond with a structured save error; the typed field (when present)
    /// drives both the JSON payload and the HTML dialog field marker.
    pub(crate) async fn respond_error(
        &self,
        error: &SettingsFormError,
        dialog: SaveErrorDialog,
        status: StatusCode,
    ) -> Response {
        if self.json {
            return save_json_error_field(error, dialog, status);
        }
        let _ = dialog;
        render_settings_page(
            self.state,
            self.runtime,
            self.session_ms,
            None,
            Some(self.form),
            None,
            Some((error.message.as_str(), error.field.as_ref())),
            status,
        )
        .await
    }
}

/// True when the settings form is submitting in place and expects a JSON
/// outcome instead of a new HTML document.
pub(crate) fn wants_json_response(headers: &HeaderMap) -> bool {
    accepts_media(headers, "application/json")
}

/// True when the in-place global settings save asks for streamed progress
/// events (NDJSON) so the confirmation dialog can show `（3/9）`.
pub(crate) fn wants_ndjson_response(headers: &HeaderMap) -> bool {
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

/// JSON save failure with a structured field; message/field/dialog values
/// stay byte-identical to the historic payload (field is null when absent).
pub(crate) fn save_json_error_field(
    error: &SettingsFormError,
    dialog: SaveErrorDialog,
    status: StatusCode,
) -> Response {
    let field = error.field.as_ref().map(FieldId::as_field_name);
    json_response(
        status,
        serde_json::json!({
            "ok": false,
            "error": error.message,
            "field": field,
            "dialog": dialog.name(),
        }),
    )
}

/// JSON save failure without a structured field.
pub(crate) fn save_json_error(
    message: &str,
    dialog: SaveErrorDialog,
    status: StatusCode,
) -> Response {
    save_json_error_field(&SettingsFormError::plain(message), dialog, status)
}

/// What an in-place JSON save does with an already pending "saved" flash.
/// The run-unit flow clears it (matching its older `remember_saved = !json`
/// behaviour); the global flow leaves an existing flash untouched.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum JsonFlash {
    Clear,
    Keep,
}

/// Success payload shared by run-unit and global saves. Both carry `ok`,
/// `action`, `redirect` and `uploaded`; only the revision key differs
/// (`settings_revision` vs `plugins_revision`), and the key order matches the
/// historic byte output.
pub(crate) fn save_success_payload(
    revision_field: &str,
    revision: String,
    uploaded: &serde_json::Map<String, serde_json::Value>,
) -> serde_json::Value {
    let mut payload = serde_json::Map::new();
    payload.insert("ok".to_string(), serde_json::Value::Bool(true));
    payload.insert(
        "action".to_string(),
        serde_json::Value::String("save".to_string()),
    );
    payload.insert(
        "redirect".to_string(),
        serde_json::Value::String(SETTINGS_CLEAN_URL.to_string()),
    );
    payload.insert(
        revision_field.to_string(),
        serde_json::Value::String(revision),
    );
    payload.insert(
        "uploaded".to_string(),
        serde_json::Value::Object(uploaded.clone()),
    );
    serde_json::Value::Object(payload)
}

/// Shared save-success response constructor: JSON payloads answer 200 without
/// a redirect; plain form posts set the one-shot flash and 303 to the clean
/// URL. The session flash policy for JSON is the only caller difference.
pub(crate) fn save_success_response(
    runtime: &Arc<RuntimeSettings>,
    session_token: &str,
    json_payload: Option<serde_json::Value>,
    json_flash: JsonFlash,
) -> Response {
    if let Some(payload) = json_payload {
        if json_flash == JsonFlash::Clear
            && let Some(session) = crate::runtime::state::lock_recover(runtime.settings_sessions())
                .get_mut(session_token)
        {
            session.flash = None;
        }
        return json_response(StatusCode::OK, payload);
    }
    if let Some(session) =
        crate::runtime::state::lock_recover(runtime.settings_sessions()).get_mut(session_token)
    {
        session.flash = Some(SettingsFlash::Saved);
    }
    see_other(SETTINGS_CLEAN_URL)
}

/// Early save failures (session/CSRF/origin/multipart) keep the generic error
/// page for plain posts and answer the in-place flow with the same message.
pub(crate) async fn settings_save_early_error(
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
