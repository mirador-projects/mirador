//! Shared helpers for the SEC-06..SEC-09 unit modules.

use std::io::Write as _;
use std::path::{Path, PathBuf};

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use clap::Parser as _;
use mirador::test_support::cli::Cli;
use mirador::test_support::server::{AppState, settings_app};
use mirador::test_support::settings::EffectiveSettings;
use mirador::test_support::settings_link;
use tower::ServiceExt as _;

#[path = "../../../support/plugin_host.rs"]
mod plugin_host;
#[path = "../../../support/runtime_fixture.rs"]
mod runtime_fixture;
pub(super) use plugin_host::formatters_disabled;

/// Exact sandbox CSP carried by every `image/svg+xml` response.
pub(super) const SVG_SANDBOX_CSP: &str = "sandbox allow-top-navigation-by-user-activation";

pub(super) fn write_files(root: &Path, files: &[(&str, &str)]) {
    for (name, content) in files {
        let path = root.join(name);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(path, content).unwrap();
    }
}

pub(super) fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
    let file = std::fs::File::create(path).unwrap();
    let mut zip = zip::ZipWriter::new(file);
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, data) in entries {
        zip.start_file(*name, options).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap();
}

pub(super) fn write_encrypted_zip(path: &Path, entries: &[(&str, &[u8])], password: &str) {
    use zip::unstable::write::FileOptionsExt as _;
    let file = std::fs::File::create(path).unwrap();
    let mut zip = zip::ZipWriter::new(file);
    for (name, data) in entries {
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored)
            .with_deprecated_encryption(password.as_bytes())
            .unwrap();
        zip.start_file(*name, options).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap();
}

pub(super) fn root_of(dir: &tempfile::TempDir) -> PathBuf {
    std::fs::canonicalize(dir.path()).unwrap()
}

pub(super) fn state_with(root: &Path, max_preview: u64) -> AppState {
    AppState::new(std::fs::canonicalize(root).unwrap(), max_preview).with_isolated_archive_temp()
}

pub(super) fn state(root: &Path) -> AppState {
    state_with(root, 0)
}

pub(super) async fn request(
    app: Router,
    method: Method,
    uri: &str,
    headers: &[(&str, &str)],
    body: Option<&[u8]>,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let mut builder = Request::builder().method(method).uri(uri);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let body = body.map_or_else(Body::empty, |bytes| Body::from(bytes.to_vec()));
    let request = builder
        .body(body)
        .unwrap_or_else(|error| panic!("invalid request {uri}: {error}"));
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 16_000_000)
        .await
        .unwrap()
        .to_vec();
    (status, headers, body)
}

pub(super) async fn get(app: &Router, uri: &str) -> (StatusCode, HeaderMap, Vec<u8>) {
    request(app.clone(), Method::GET, uri, &[], None).await
}

pub(super) async fn get_with(
    app: &Router,
    uri: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, HeaderMap, Vec<u8>) {
    request(app.clone(), Method::GET, uri, headers, None).await
}

pub(super) async fn get_host(
    app: &Router,
    uri: &str,
    host: &str,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    get_with(app, uri, &[("Host", host)]).await
}

pub(super) fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|value| value.to_str().ok())
}

pub(super) fn body_text(body: &[u8]) -> String {
    String::from_utf8_lossy(body).to_string()
}

pub(super) fn assert_page_headers(headers: &HeaderMap) {
    assert_eq!(header(headers, "cache-control"), Some("no-store"));
    assert_eq!(header(headers, "x-content-type-options"), Some("nosniff"));
    assert!(
        header(headers, "content-security-policy")
            .is_some_and(|csp| csp.contains("script-src 'nonce-")),
        "page CSP missing: {:?}",
        header(headers, "content-security-policy")
    );
    assert_eq!(header(headers, "x-frame-options"), None);
}

/// Minimal HTML/XHTML fixture shared by several unit modules.
pub(super) fn html_fixture() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    write_files(
        dir.path(),
        &[
            (
                "index.html",
                "<!doctype html>\n<html><head><meta charset=\"utf-8\"><title>Unit HTML</title>\
                 <link rel=\"stylesheet\" href=\"style.css\"></head><body><h1>Unit HTML</h1>\
                 <p>htmlneedle</p><script>window.__unit = 1;</script></body></html>\n",
            ),
            (
                "page.xhtml",
                "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<html xmlns=\"http://www.w3.org/1999/xhtml\">\
                 <head><title>Unit XHTML</title></head><body><p>xhtmlneedle</p></body></html>\n",
            ),
            (
                "page.xht",
                "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<html xmlns=\"http://www.w3.org/1999/xhtml\">\
                 <head><title>Unit XHT</title></head><body><p>xhtneedle</p></body></html>\n",
            ),
            (
                "space page.html",
                "<!doctype html>\n<html><head><meta charset=\"utf-8\"><title>Space</title></head>\
                 <body><h1>Space</h1></body></html>\n",
            ),
            (
                "UPPER.HTML",
                "<!doctype html>\n<html><body><h1>Upper</h1></body></html>\n",
            ),
            (
                "UPPER.XHTML",
                "<?xml version=\"1.0\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"><body>upper</body></html>\n",
            ),
            ("style.css", "body { color: red; }\n"),
            ("docs.js", "window.unit = 1;\n"),
            ("data.json", "{\"value\":\"ok\"}\n"),
            ("note.txt", "plain note text for SEC-06\n"),
            ("guide.md", "# Guide\n\nhtmlneedle in markdown\n"),
            ("manifest.mf", "Manifest-Version: 1.0\n"),
            (
                "evil.svg",
                "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>document.documentElement.dataset.x=1</script></svg>\n",
            ),
        ],
    );
    dir
}

/// Build a settings-origin router bound to a throwaway link in `config_dir`.
/// Returns the router and the one-time access token for `/settings`.
pub(super) fn settings_test_app(root: &Path, config_dir: &Path, tls: bool) -> (Router, String) {
    let cli = Cli::try_parse_from(["mirador", "--host", "127.0.0.1", "--port", "8000"]).unwrap();
    let effective = EffectiveSettings::from_cli(&cli, root);
    let instance_dir = config_dir.join("instances").join("unit");
    let location = runtime_fixture::location("unit", instance_dir.clone(), "unit");
    let generated = settings_link::generate_in_dir(&instance_dir).unwrap();
    let roots = mirador::test_support::roots::RootSet::single_default(root.to_path_buf());
    let context = runtime_fixture::runtime_context(
        config_dir.to_path_buf(),
        roots.clone(),
        "unitcode",
        config_dir.join("run").join("locks").join("unit.lock"),
        location,
    );
    let snapshot = runtime_fixture::snapshot(effective, roots, 8000, tls);
    let runtime = runtime_fixture::runtime_settings(snapshot, context, "unit-csrf");
    // The settings process only binds loopback and always serves plain HTTP;
    // `tls` describes the main listener reported in the editor status.
    let state = AppState::new(root.to_path_buf(), 0)
        .with_runtime(runtime)
        .with_isolated_archive_temp();
    (settings_app(state), generated.token)
}
