//! NDJSON streaming save for the global settings page.
//!
//! Formatter probes stream `{progress:{done,total}}` events; the final line is
//! the same success/error payload shape the JSON save returns, and the commit
//! reuses the transaction from `commit.rs`.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::response::Response;
use tokio::sync::mpsc;

use crate::domain::settings::fields::{FieldId, SettingsFormError};
use crate::http::ndjson::{ndjson_line, ndjson_response};
use crate::http::settings_ui::formatter_validate::{
    FormatterIssue, FormatterTarget, validate_formatter_targets,
};
use crate::http::settings_ui::global::commit::{prepare_global_plugins, write_global_settings};
use crate::http::settings_ui::response::SaveErrorDialog;

fn global_error_payload(error: &SettingsFormError) -> serde_json::Value {
    serde_json::json!({
        "ok": false,
        "error": error.message,
        "field": error.field.as_ref().map(FieldId::as_field_name),
        "dialog": SaveErrorDialog::Confirm.name(),
    })
}

pub(crate) fn formatter_validation_error_payload(issues: &[FormatterIssue]) -> serde_json::Value {
    serde_json::json!({
        "ok": false,
        "error": FormatterIssue::summary(issues),
        "field": issues.first().map(|issue| issue.field.as_field_name()),
        "dialog": SaveErrorDialog::Confirm.name(),
        "errors": issues.iter().map(|issue| serde_json::json!({
            "field": issue.field.as_field_name(),
            "message": issue.message,
        })).collect::<Vec<_>>(),
    })
}

pub(crate) fn global_save_success_payload(
    base_dir: &Path,
    uploaded: &serde_json::Map<String, serde_json::Value>,
) -> serde_json::Value {
    crate::http::settings_ui::response::save_success_payload(
        "plugins_revision",
        crate::domain::plugin::config::plugin_config_revision_in(base_dir),
        uploaded,
    )
}

/// Everything a streamed global save needs after validation passed; kept in
/// one struct so the async job stays readable and within argument limits.
pub(crate) struct StreamingGlobalSave {
    pub(crate) runtime: Arc<crate::runtime::state::RuntimeSettings>,
    pub(crate) base_dir: PathBuf,
    pub(crate) expected_plugins: String,
    pub(crate) upload_limit: Option<String>,
    pub(crate) formatter_paths: BTreeMap<String, String>,
    pub(crate) formatter_uploads: BTreeMap<String, Vec<u8>>,
    pub(crate) uploaded: serde_json::Map<String, serde_json::Value>,
    pub(crate) targets: Vec<FormatterTarget>,
}

/// Run formatter probes while streaming progress events, then prepare and
/// commit the global update with the same transaction used by the JSON path.
pub(crate) fn start_streaming_global_save(save: StreamingGlobalSave) -> Response {
    let StreamingGlobalSave {
        runtime,
        base_dir,
        expected_plugins,
        upload_limit,
        formatter_paths,
        formatter_uploads,
        uploaded,
        targets,
    } = save;
    let (tx, rx) = mpsc::channel::<String>(32);
    let progress_tx = tx.clone();
    tokio::spawn(async move {
        let issues = validate_formatter_targets(targets, move |progress| {
            let event = serde_json::json!({
                "progress": { "done": progress.done, "total": progress.total }
            });
            let _ = progress_tx.try_send(ndjson_line(event));
        })
        .await;
        if !issues.is_empty() {
            let _ = tx
                .send(ndjson_line(formatter_validation_error_payload(&issues)))
                .await;
            return;
        }
        let _guard = runtime.save_lock().lock().await;
        let prepared = match prepare_global_plugins(
            &base_dir,
            &expected_plugins,
            formatter_paths,
            upload_limit,
        ) {
            Ok(prepared) => prepared,
            Err((message, _status)) => {
                let _ = tx
                    .send(ndjson_line(global_error_payload(
                        &SettingsFormError::plain(message),
                    )))
                    .await;
                return;
            }
        };
        let commit = write_global_settings(&base_dir, &formatter_uploads, &prepared);
        drop(prepared);
        if let Err((message, _status)) = commit {
            let _ = tx
                .send(ndjson_line(global_error_payload(
                    &SettingsFormError::plain(message),
                )))
                .await;
            return;
        }
        let _ = tx
            .send(ndjson_line(global_save_success_payload(
                &base_dir, &uploaded,
            )))
            .await;
    });
    ndjson_response(rx)
}
