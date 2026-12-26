//! Shared helpers for the ENC-01/ENC-02 unit modules.

use std::path::Path;
use std::time::{Duration, SystemTime};

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::server::{AppState, app};
use tower::ServiceExt as _;

pub(super) fn write_file(root: &Path, rel: &str, bytes: &[u8]) {
    let path = root.join(rel);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(path, bytes).unwrap();
}

pub(super) fn canonical(root: &Path) -> std::path::PathBuf {
    std::fs::canonicalize(root).unwrap()
}

fn state(root: &Path, max_preview: u64) -> AppState {
    AppState::new(canonical(root), false, max_preview)
}

pub(super) fn main_app(root: &Path, max_preview: u64) -> Router {
    app(state(root, max_preview))
}

pub(super) async fn request(
    app: Router,
    method: Method,
    uri: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let mut builder = Request::builder().method(method).uri(uri);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let request = builder
        .body(Body::empty())
        .unwrap_or_else(|error| panic!("invalid request {uri}: {error}"));
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 32_000_000)
        .await
        .unwrap()
        .to_vec();
    (status, headers, body)
}

pub(super) async fn get(app: &Router, uri: &str) -> (StatusCode, HeaderMap, Vec<u8>) {
    // A browser navigation: Accept HTML with Fetch Metadata navigation mode.
    get_with(
        app,
        uri,
        &[
            ("Accept", "text/html"),
            ("Sec-Fetch-Mode", "navigate"),
            ("Sec-Fetch-Dest", "document"),
        ],
    )
    .await
}

pub(super) async fn get_with(
    app: &Router,
    uri: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, HeaderMap, Vec<u8>) {
    request(app.clone(), Method::GET, uri, headers).await
}

pub(super) fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|value| value.to_str().ok())
}

pub(super) fn body_text(body: &[u8]) -> String {
    String::from_utf8_lossy(body).to_string()
}

pub(super) fn assert_attachment(headers: &HeaderMap) {
    let disposition = header(headers, "content-disposition").unwrap_or_default();
    assert!(
        disposition.starts_with("attachment;"),
        "expected attachment, got {disposition:?}"
    );
}

pub(super) fn set_mtime(path: &Path, unix_seconds: u64) {
    let file = std::fs::File::options().write(true).open(path).unwrap();
    let modified = SystemTime::UNIX_EPOCH + Duration::from_secs(unix_seconds);
    file.set_times(std::fs::FileTimes::new().set_modified(modified))
        .unwrap();
}

/// Percent-encode a search query value (only unreserved ASCII stays literal).
pub(super) fn query_encode(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

pub(super) fn search_uri(query: &str) -> String {
    format!("/search?__mirador=search&q={}", query_encode(query))
}
