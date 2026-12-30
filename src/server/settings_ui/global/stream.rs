//! NDJSON streaming save for the global settings page.
//!
//! Formatter probes stream `{progress:{done,total}}` events; the final line is
//! the same success/error payload shape the JSON save returns, and the commit
//! reuses the transaction from `commit.rs`.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};

use axum::body::{Body, Bytes};
use axum::http::{StatusCode, header};
use axum::response::Response;
use futures_core::Stream;
use tokio::sync::mpsc;

use super::super::super::url::SETTINGS_CLEAN_URL;
use super::super::formatter_validate::{
    FormatterIssue, FormatterTarget, validate_formatter_targets,
};
use super::super::page_form::SaveErrorDialog;
use super::commit::{prepare_global_plugins, write_global_settings};

struct NdjsonStream(mpsc::Receiver<String>);

impl Stream for NdjsonStream {
    type Item = Result<Bytes, std::convert::Infallible>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        match self.0.poll_recv(cx) {
            Poll::Ready(Some(line)) => Poll::Ready(Some(Ok(Bytes::from(line)))),
            Poll::Ready(None) => Poll::Ready(None),
            Poll::Pending => Poll::Pending,
        }
    }
}

fn ndjson_line(value: serde_json::Value) -> String {
    format!("{value}\n")
}

fn ndjson_response(receiver: mpsc::Receiver<String>) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/x-ndjson; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Body::from_stream(NdjsonStream(receiver)))
        .expect("ndjson response has valid headers")
}

fn global_error_payload(message: &str) -> serde_json::Value {
    serde_json::json!({
        "ok": false,
        "error": message,
        "field": super::super::page_form::settings_error_field(message),
        "dialog": SaveErrorDialog::Confirm.name(),
    })
}

pub(super) fn formatter_validation_error_payload(issues: &[FormatterIssue]) -> serde_json::Value {
    serde_json::json!({
        "ok": false,
        "error": FormatterIssue::summary(issues),
        "field": issues.first().map(|issue| issue.field.clone()),
        "dialog": SaveErrorDialog::Confirm.name(),
        "errors": issues.iter().map(|issue| serde_json::json!({
            "field": issue.field,
            "message": issue.message,
        })).collect::<Vec<_>>(),
    })
}

pub(super) fn global_save_success_payload(
    base_dir: &Path,
    uploaded: &serde_json::Map<String, serde_json::Value>,
) -> serde_json::Value {
    serde_json::json!({
        "ok": true,
        "action": "save",
        "redirect": SETTINGS_CLEAN_URL,
        "plugins_revision": crate::plugin::plugin_config_revision_in(base_dir),
        "uploaded": uploaded,
    })
}

/// Everything a streamed global save needs after validation passed; kept in
/// one struct so the async job stays readable and within argument limits.
pub(super) struct StreamingGlobalSave {
    pub(super) runtime: Arc<super::super::super::RuntimeSettings>,
    pub(super) base_dir: PathBuf,
    pub(super) expected_plugins: String,
    pub(super) upload_limit: Option<String>,
    pub(super) formatter_paths: BTreeMap<String, String>,
    pub(super) formatter_uploads: BTreeMap<String, Vec<u8>>,
    pub(super) uploaded: serde_json::Map<String, serde_json::Value>,
    pub(super) targets: Vec<FormatterTarget>,
}

/// Run formatter probes while streaming progress events, then prepare and
/// commit the global update with the same transaction used by the JSON path.
pub(super) fn start_streaming_global_save(save: StreamingGlobalSave) -> Response {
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
        let _guard = runtime.save_lock.lock().await;
        let prepared = match prepare_global_plugins(
            &base_dir,
            &expected_plugins,
            formatter_paths,
            upload_limit,
        ) {
            Ok(prepared) => prepared,
            Err((message, _status)) => {
                let _ = tx.send(ndjson_line(global_error_payload(&message))).await;
                return;
            }
        };
        let commit = write_global_settings(&base_dir, &formatter_uploads, &prepared);
        drop(prepared);
        if let Err((message, _status)) = commit {
            let _ = tx.send(ndjson_line(global_error_payload(&message))).await;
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
