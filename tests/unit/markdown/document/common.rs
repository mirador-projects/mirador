//! Shared helpers for MD-05..MD-07 server-level contract tests.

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

pub(super) fn attr_values<'a>(fragment: &'a str, needle: &str) -> Vec<&'a str> {
    let mut values = Vec::new();
    let mut cursor = fragment;
    while let Some(pos) = cursor.find(needle) {
        let rest = &cursor[pos + needle.len()..];
        let Some(end) = rest.find('"') else { break };
        values.push(&rest[..end]);
        cursor = &rest[end..];
    }
    values
}

pub(super) fn modified(path: &Path) -> SystemTime {
    std::fs::metadata(path).unwrap().modified().unwrap()
}

pub(super) fn set_modified(path: &Path, time: SystemTime) {
    let file = std::fs::OpenOptions::new().write(true).open(path).unwrap();
    file.set_modified(time).unwrap();
}

/// Labels of the island-head actions in DOM order (search, copy, download, ...).
pub(super) fn action_labels(html: &str) -> Vec<String> {
    let start = html
        .find("<div class=\"island-actions\">")
        .expect("island actions");
    let rest = &html[start..];
    let end = rest
        .find("<div class=\"more-menu island-more\">")
        .unwrap_or(rest.len());
    let segment = &rest[..end];
    let mut labels = Vec::new();
    let mut cursor = segment;
    while let Some(pos) = cursor.find("class=\"action") {
        let after = &cursor[pos..];
        if let Some(aria_pos) = after.find("aria-label=\"") {
            let value = &after[aria_pos + "aria-label=\"".len()..];
            if let Some(close) = value.find('"') {
                labels.push(value[..close].to_string());
            }
        }
        cursor = &cursor[pos + "class=\"action".len()..];
    }
    labels
}

/// Text of the island-head metadata chips in order (kind, size, encoding, lines, mtime).
pub(super) fn meta_labels(html: &str) -> Vec<String> {
    let start = html
        .find("<div class=\"island-meta\">")
        .expect("island meta");
    let rest = &html[start..];
    let end = rest
        .find("<div class=\"more-menu island-meta-menu\">")
        .unwrap_or(rest.len());
    let segment = &rest[..end];
    let mut labels = Vec::new();
    let mut cursor = segment;
    while let Some(pos) = cursor.find("<span class=\"island-meta-item") {
        let after = &cursor[pos..];
        let Some(open_end) = after.find('>') else {
            break;
        };
        let content = &after[open_end + 1..];
        let Some(close) = content.find("</span>") else {
            break;
        };
        labels.push(content[..close].to_string());
        cursor = &content[close + "</span>".len()..];
    }
    labels
}

/// Tokens of a page's `data-islands` manifest. The complete page-kind
/// manifests are pinned by the UI-01/UI-10 contract tests; markdown tests only
/// assert the islands their feature depends on.
pub(super) fn island_tokens(html: &str) -> Vec<&str> {
    attr_values(html, "data-islands=\"")
        .first()
        .copied()
        .unwrap_or("")
        .split_whitespace()
        .collect()
}

/// Assert a page's islands contain `present` and exclude `absent`.
pub(super) fn assert_islands(html: &str, present: &[&str], absent: &[&str]) {
    let tokens = island_tokens(html);
    for island in present {
        assert!(
            tokens.contains(island),
            "islands missing {island}: {tokens:?}"
        );
    }
    for island in absent {
        assert!(
            !tokens.contains(island),
            "islands must not include {island}: {tokens:?}"
        );
    }
}

/// Rendered document page: TOC, code bar, line targeting, export and file
/// tools are mounted; source/minimap and the global media service are not
/// page islands.
pub(super) fn assert_document_islands(html: &str) {
    assert_islands(
        html,
        &["filetools", "toc", "code", "linetarget", "export"],
        &["source", "minimap", "media"],
    );
}

/// Lightweight source page: filetools remains, while source/minimap and the
/// document-only islands (toc/code/linetarget/export) are absent.
pub(super) fn assert_light_source_islands(html: &str) {
    assert_islands(
        html,
        &["filetools"],
        &[
            "source",
            "minimap",
            "toc",
            "code",
            "linetarget",
            "export",
            "media",
        ],
    );
}

/// Normal source page: filetools/source/minimap are mounted without the
/// document-only islands or the media page island.
pub(super) fn assert_source_islands(html: &str) {
    assert_islands(
        html,
        &["filetools", "source", "minimap"],
        &["toc", "code", "linetarget", "export", "media"],
    );
}
