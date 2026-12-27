//! Shared helpers for the export unit modules.
//!
//! Fixtures are read from `tests/fixtures/export/web/<EXP-ID>/root`; the
//! repository fixture stays read-only and dynamic inputs are built in temp
//! directories. HTTP calls go through the public `mirador::server::app`
//! router so route/status/header contracts are asserted directly.

use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::server::AppState;
use tower::ServiceExt;

#[path = "../../../support/plugin_host.rs"]
mod plugin_host;

pub(super) fn fixture_root(id: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/export/web")
        .join(id)
        .join("root")
}

pub(super) fn state(root: &Path) -> AppState {
    AppState::new(fs::canonicalize(root).unwrap(), 0)
}

/// State whose plugin host has some built-in extensions switched off.
///
/// `overrides` keeps the loader-shaped `(plugin_id, enabled)` pairs; only
/// `false` entries (disabling a built-in) are supported because the host is
/// built from `PluginHost::builtins()` without host probing.
pub(super) fn with_plugins(state: AppState, overrides: &[(&str, bool)]) -> AppState {
    assert!(
        overrides.iter().all(|(_, enabled)| !*enabled),
        "with_plugins only supports disabling built-in plugins"
    );
    let disabled: Vec<&str> = overrides.iter().map(|(id, _)| *id).collect();
    state.with_plugins(Arc::new(plugin_host::builtins_without(&disabled)))
}

pub(super) async fn send(app: Router, request: Request<Body>) -> (StatusCode, HeaderMap, Vec<u8>) {
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 40_000_000)
        .await
        .unwrap()
        .to_vec();
    (status, headers, body)
}

pub(super) async fn call(
    app: Router,
    method: Method,
    uri: &str,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    send(app, request).await
}

pub(super) async fn get(app: &Router, uri: &str) -> (StatusCode, HeaderMap, Vec<u8>) {
    call(app.clone(), Method::GET, uri).await
}

/// Document-navigation request headers (Chrome top-level fetch).
pub(super) async fn get_doc(app: &Router, uri: &str) -> (StatusCode, HeaderMap, String) {
    let request = Request::builder()
        .method(Method::GET)
        .uri(uri)
        .header("accept", "text/html")
        .header("sec-fetch-mode", "navigate")
        .header("sec-fetch-dest", "document")
        .body(Body::empty())
        .unwrap();
    let (status, headers, body) = send(app.clone(), request).await;
    (status, headers, String::from_utf8_lossy(&body).to_string())
}

pub(super) async fn get_text(app: &Router, uri: &str) -> (StatusCode, HeaderMap, String) {
    let (status, headers, body) = get(app, uri).await;
    (status, headers, String::from_utf8_lossy(&body).to_string())
}

pub(super) async fn get_json(
    app: &Router,
    uri: &str,
) -> (StatusCode, HeaderMap, serde_json::Value) {
    let (status, headers, body) = get_text(app, uri).await;
    let json = serde_json::from_str(&body).unwrap_or(serde_json::Value::Null);
    (status, headers, json)
}

pub(super) fn header<'a>(headers: &'a HeaderMap, name: &str) -> &'a str {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
}

pub(super) fn zip_names(bytes: &[u8]) -> Vec<String> {
    let mut archive = zip::ZipArchive::new(io::Cursor::new(bytes)).unwrap();
    (0..archive.len())
        .map(|index| archive.by_index(index).unwrap().name().unwrap().to_string())
        .collect()
}

pub(super) fn zip_text(bytes: &[u8], name: &str) -> String {
    let mut archive = zip::ZipArchive::new(io::Cursor::new(bytes)).unwrap();
    let mut text = String::new();
    archive
        .by_name(name)
        .unwrap()
        .read_to_string(&mut text)
        .unwrap();
    text
}

pub(super) fn zip_bytes(bytes: &[u8], name: &str) -> Vec<u8> {
    let mut archive = zip::ZipArchive::new(io::Cursor::new(bytes)).unwrap();
    let mut data = Vec::new();
    archive
        .by_name(name)
        .unwrap()
        .read_to_end(&mut data)
        .unwrap();
    data
}

pub(super) fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
    let file = fs::File::create(path).unwrap();
    let mut writer = zip::ZipWriter::new(file);
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, data) in entries {
        writer.start_file(*name, options).unwrap();
        writer.write_all(data).unwrap();
    }
    writer.finish().unwrap();
}

pub(super) fn temp_root(label: &str) -> tempfile::TempDir {
    tempfile::Builder::new()
        .prefix(&format!("mirador-exp-{label}-"))
        .tempdir()
        .unwrap()
}

pub(super) fn write(root: &Path, rel: &str, content: &str) {
    let path = root.join(rel);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    fs::write(path, content).unwrap();
}
