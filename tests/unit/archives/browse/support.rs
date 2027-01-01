//! Shared helpers for the archives unit modules.
//!
//! Fixtures are read from `tests/fixtures/archives/browse/<ARC-ID>/root`; the
//! repository fixture stays read-only and dynamic inputs are built in temp
//! directories. HTTP calls go through the public `mirador::test_support::server::app`
//! router so route/status/header contracts are asserted directly.

use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::test_support::archive::{ArchiveKind, ArchiveRequest};
use mirador::test_support::limits::{ArchiveLimits, Limits};
use mirador::test_support::server::AppState;
pub(super) use mirador::test_support::server::app;
use tower::ServiceExt;

pub(super) fn fixture_root(arc: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/archives/browse")
        .join(arc)
        .join("root")
}

pub(super) fn state(root: &Path) -> AppState {
    AppState::new(fs::canonicalize(root).unwrap(), 0).with_isolated_archive_temp()
}

pub(super) fn state_with_limits(root: &Path, archive: ArchiveLimits) -> AppState {
    state(root)
        .with_limits(Limits {
            archive,
            ..Default::default()
        })
        .with_isolated_archive_temp()
}

pub(super) async fn send(app: Router, request: Request<Body>) -> (StatusCode, HeaderMap, Vec<u8>) {
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 30_000_000)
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

/// Navigation request headers (Chrome document fetch): `Accept: text/html` plus
/// Fetch Metadata so source pages/raw vs subresource dispatch is deterministic.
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

pub(super) async fn get_with_headers(
    app: &Router,
    uri: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let mut builder = Request::builder().method(Method::GET).uri(uri);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    send(app.clone(), builder.body(Body::empty()).unwrap()).await
}

pub(super) async fn get_text(app: &Router, uri: &str) -> (StatusCode, HeaderMap, String) {
    let (status, headers, body) = get(app, uri).await;
    (status, headers, String::from_utf8_lossy(&body).to_string())
}

pub(super) fn header<'a>(headers: &'a HeaderMap, name: &str) -> &'a str {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
}

pub(super) fn header_values(headers: &HeaderMap, name: &str) -> Vec<String> {
    headers
        .get_all(name)
        .iter()
        .filter_map(|value| value.to_str().ok().map(str::to_string))
        .collect()
}

pub(super) fn archive_request(path: &Path) -> ArchiveRequest {
    let metadata = fs::metadata(path).unwrap();
    ArchiveRequest {
        path: path.to_path_buf(),
        archive_rel: path.file_name().unwrap().to_string_lossy().into_owned(),
        entry_rel: String::new(),
        kind: ArchiveKind::detect(path).unwrap(),
        size: metadata.len(),
        mtime: metadata.modified().unwrap(),
    }
}

pub(super) fn write_simple_zip(path: &Path, entries: &[(&str, &[u8])]) {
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

pub(super) fn zip_names(bytes: &[u8]) -> Vec<String> {
    let mut archive = zip::ZipArchive::new(io::Cursor::new(bytes)).unwrap();
    (0..archive.len())
        .map(|index| archive.by_index(index).unwrap().name().unwrap().to_string())
        .collect()
}

pub(super) fn zip_text(bytes: &[u8], name: &str) -> String {
    let mut archive = zip::ZipArchive::new(io::Cursor::new(bytes)).unwrap();
    let mut text = String::new();
    io::Read::read_to_string(&mut archive.by_name(name).unwrap(), &mut text).unwrap();
    text
}

pub(super) fn zip_entry_bytes(bytes: &[u8], name: &str) -> Vec<u8> {
    let mut archive = zip::ZipArchive::new(io::Cursor::new(bytes)).unwrap();
    let mut data = Vec::new();
    Read::read_to_end(&mut archive.by_name(name).unwrap(), &mut data).unwrap();
    data
}

/// Extract an HTML error page's title/h1/body/advice fields for precise copy
/// assertions without pulling in an HTML parser.
pub(super) fn error_fields(html: &str) -> (String, String, String, String) {
    let between = |start: &str, end: &str| -> String {
        let Some(from) = html.find(start) else {
            return String::new();
        };
        let rest = &html[from + start.len()..];
        let Some(to) = rest.find(end) else {
            return String::new();
        };
        rest[..to].to_string()
    };
    let body = html
        .split_once("<h1>")
        .and_then(|(_, rest)| rest.split_once("</h1>"))
        .and_then(|(_, rest)| rest.strip_prefix("<p>"))
        .and_then(|rest| rest.split_once("</p>"))
        .map(|(body, _)| body.to_string())
        .unwrap_or_default();
    (
        between("<h1>", "</h1>"),
        body,
        between("<p class=\"error-advice\">", "</p>"),
        between("<title>", " · mirador</title>"),
    )
}

pub(super) fn zip_bytes(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut buffer = io::Cursor::new(Vec::new());
    {
        let mut writer = zip::ZipWriter::new(&mut buffer);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        for (name, data) in entries {
            writer.start_file(*name, options).unwrap();
            writer.write_all(data).unwrap();
        }
        writer.finish().unwrap();
    }
    buffer.into_inner()
}

pub(super) async fn post_form(
    app: &Router,
    uri: &str,
    body: &str,
    want_json: bool,
) -> (StatusCode, HeaderMap, String) {
    let accept = if want_json {
        "application/json"
    } else {
        "text/html"
    };
    let request = Request::builder()
        .method(Method::POST)
        .uri(uri)
        .header("content-type", "application/x-www-form-urlencoded")
        .header("accept", accept)
        .body(Body::from(body.to_string()))
        .unwrap();
    let (status, headers, body) = send(app.clone(), request).await;
    (status, headers, String::from_utf8_lossy(&body).to_string())
}

fn form_encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| {
            if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
                (byte as char).to_string()
            } else {
                format!("%{byte:02X}")
            }
        })
        .collect::<String>()
}

pub(super) fn form_body(path: &str, password: &str) -> String {
    format!(
        "path={}&query=&password={}",
        form_encode(path),
        form_encode(password)
    )
}

pub(super) fn form_body_with_query(path: &str, query: &str, password: &str) -> String {
    format!(
        "path={}&query={}&password={}",
        form_encode(path),
        form_encode(query),
        form_encode(password)
    )
}
