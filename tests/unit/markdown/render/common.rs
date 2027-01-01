//! Shared helpers for MD-01..MD-04 server-level contract tests.
//!
//! The renderer is exercised directly through the public library surface; the
//! HTTP-level checks build a real `AppState` + axum router in-process so cache,
//! routing and CSP behaviour come from production code, not a mock.

use std::path::Path;
use std::time::SystemTime;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::test_support::server::AppState;
use tower::ServiceExt as _;

pub(super) fn temp_root() -> tempfile::TempDir {
    tempfile::tempdir().unwrap()
}

pub(super) fn write_file(root: &Path, rel: &str, bytes: &[u8]) {
    let path = root.join(rel);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(path, bytes).unwrap();
}

pub(super) fn write_text(root: &Path, rel: &str, text: &str) {
    write_file(root, rel, text.as_bytes());
}

/// A state over the canonical root with the given preview limit.
pub(super) fn state(root: &Path, max_preview: u64) -> AppState {
    AppState::new(std::fs::canonicalize(root).unwrap(), max_preview).with_isolated_archive_temp()
}

pub(super) async fn call(
    app: &Router,
    method: Method,
    uri: &str,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 64 * 1024 * 1024)
        .await
        .unwrap()
        .to_vec();
    (status, headers, body)
}

pub(super) async fn get(app: &Router, uri: &str) -> (StatusCode, HeaderMap, String) {
    let (status, headers, body) = call(app, Method::GET, uri).await;
    (status, headers, String::from_utf8_lossy(&body).into_owned())
}

pub(super) fn header<'a>(headers: &'a HeaderMap, name: &str) -> &'a str {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
}

pub(super) fn set_modified(path: &Path, time: SystemTime) {
    let file = std::fs::OpenOptions::new().write(true).open(path).unwrap();
    file.set_modified(time).unwrap();
}

pub(super) fn modified(path: &Path) -> SystemTime {
    std::fs::metadata(path).unwrap().modified().unwrap()
}
