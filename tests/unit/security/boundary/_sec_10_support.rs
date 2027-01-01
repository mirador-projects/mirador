//! Shared fixtures and request helpers for the SEC-10 multi-root unit tests.
//!
//! Kept in a `_`-prefixed helper file so the feature module stays below the
//! 1500-line test file limit.

use super::support::*;

use std::io::Write as _;
use std::path::{Path, PathBuf};

use axum::Router;
use axum::body::Body;
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::test_support::roots::{RootEntry, RootName, RootSet};
use mirador::test_support::server::{AppState, app};

pub(super) const PAGE_API: (&str, &str) = ("x-mirador-page", "1");

pub(super) fn esc(segment: &str) -> String {
    let mut out = String::new();
    for byte in segment.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

pub(super) fn prefix(name: &str) -> String {
    format!("/{}/", esc(name))
}

pub(super) fn multi_router(entries: &[(&str, &Path)]) -> Router {
    let roots = entries
        .iter()
        .map(|(name, path)| {
            RootEntry::new(
                RootName::parse(name).expect("valid root name"),
                std::fs::canonicalize(path).expect("canonical root"),
            )
        })
        .collect();
    let set = RootSet::from_entries(roots).expect("root set");
    app(AppState::with_roots(set, 0).with_isolated_archive_temp())
}

pub(super) fn single_router(path: &Path) -> Router {
    app(AppState::new(std::fs::canonicalize(path).unwrap(), 0).with_isolated_archive_temp())
}

pub(super) fn single_named_router(name: &str, path: &Path) -> Router {
    let entry = RootEntry::new(
        RootName::parse(name).unwrap(),
        std::fs::canonicalize(path).unwrap(),
    );
    app(
        AppState::with_roots(RootSet::from_entries(vec![entry]).unwrap(), 0)
            .with_isolated_archive_temp(),
    )
}

pub(super) async fn call_with(
    app: &Router,
    method: Method,
    uri: &str,
    headers: &[(&str, &str)],
    body: Option<&str>,
) -> (StatusCode, HeaderMap, String) {
    let mut builder = Request::builder().method(method).uri(uri);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let body = body.map_or_else(Body::empty, |text| Body::from(text.to_string()));
    let request = builder
        .body(body)
        .unwrap_or_else(|error| panic!("invalid request {uri}: {error}"));
    let (status, headers, bytes) = send(app.clone(), request).await;
    (status, headers, String::from_utf8_lossy(&bytes).to_string())
}

pub(super) async fn get_with(
    app: &Router,
    uri: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, HeaderMap, String) {
    call_with(app, Method::GET, uri, headers, None).await
}

pub(super) async fn post_with(
    app: &Router,
    uri: &str,
    headers: &[(&str, &str)],
    body: &str,
) -> (StatusCode, HeaderMap, String) {
    call_with(app, Method::POST, uri, headers, Some(body)).await
}

pub(super) fn json_of(body: &str) -> serde_json::Value {
    serde_json::from_str(body).unwrap_or_else(|error| panic!("body is not JSON ({error}): {body}"))
}

pub(super) fn islands(html: &str) -> Vec<String> {
    let needle = "data-islands=\"";
    let start = html.find(needle).expect("data-islands") + needle.len();
    let end = html[start..].find('"').expect("islands end") + start;
    html[start..end]
        .split_whitespace()
        .map(str::to_string)
        .collect()
}

pub(super) fn cookie_pair(headers: &HeaderMap) -> String {
    header(headers, "set-cookie")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_string()
}

pub(super) fn find_nav<'a>(
    nodes: &'a serde_json::Value,
    name: &str,
) -> Option<&'a serde_json::Value> {
    for node in nodes.as_array()? {
        if node.get("name").and_then(|value| value.as_str()) == Some(name) {
            return Some(node);
        }
        if let Some(children) = node.get("children")
            && let Some(found) = find_nav(children, name)
        {
            return Some(found);
        }
    }
    None
}

pub(super) fn find_nav_path<'a>(
    nodes: &'a serde_json::Value,
    path: &str,
) -> Option<&'a serde_json::Value> {
    for node in nodes.as_array()? {
        if node.get("path").and_then(|value| value.as_str()) == Some(path) {
            return Some(node);
        }
        if let Some(children) = node.get("children")
            && let Some(found) = find_nav_path(children, path)
        {
            return Some(found);
        }
    }
    None
}

pub(super) fn collect_nav_hrefs(value: &serde_json::Value, out: &mut Vec<String>) {
    for node in value.as_array().into_iter().flatten() {
        if let Some(href) = node.get("href").and_then(|value| value.as_str()) {
            out.push(href.to_string());
        }
        if let Some(children) = node.get("children") {
            collect_nav_hrefs(children, out);
        }
    }
}

pub(super) fn write_file(path: &Path, content: &str) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(path, content).unwrap();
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

pub(super) struct Fixture {
    pub(super) _dir: tempfile::TempDir,
    pub(super) shared: PathBuf,
    pub(super) beta: PathBuf,
    #[cfg_attr(not(unix), allow(dead_code))]
    pub(super) outside: PathBuf,
    #[cfg_attr(not(unix), allow(dead_code))]
    pub(super) sibling: PathBuf,
    pub(super) real: PathBuf,
    pub(super) navdir: PathBuf,
    pub(super) space: PathBuf,
    pub(super) dotted: PathBuf,
    pub(super) upper: PathBuf,
    pub(super) lower: PathBuf,
    pub(super) empty: PathBuf,
}

pub(super) fn fixture() -> Fixture {
    let raw = tempfile::tempdir().unwrap();
    let base = std::fs::canonicalize(raw.path()).unwrap();
    let shared = base.join("shared");
    let beta = base.join("beta");
    let outside = base.join("outside");
    let sibling = base.join("shared-sibling");
    let real = base.join("real");
    let navdir = base.join("navdir");
    let space = base.join("space root");
    let dotted = base.join("v1.2-a_b");
    let upper = base.join("case-upper");
    let lower = base.join("case-lower");
    let empty = base.join("empty");
    for dir in [
        &shared, &beta, &outside, &sibling, &real, &navdir, &space, &dotted, &upper, &lower, &empty,
    ] {
        std::fs::create_dir_all(dir).unwrap();
    }
    write_file(
        &shared.join("doc.md"),
        "# Shared\n\nshared_doc_marker\n\n- [root](/doc.md)\n- [sub](sub/child.md)\n- [home](/) \n- [raw-html](/raw-absolute)\n\n![pic](pic.png)\n\n<img src=\"pic.png\" alt=\"raw_html_image\">\n\n<script>window.__sharedRaw = 1</script>\n",
    );
    write_file(
        &shared.join("sub/child.md"),
        "# Child\n\nshared_child_marker\n",
    );
    write_file(&shared.join("secret.txt"), "shared_secret_marker\n");
    write_file(&shared.join("zipdir/a.md"), "# Zip A\n\nzipdir_marker\n");
    std::fs::write(shared.join("pic.png"), b"\x89PNG\r\n\x1a\n").unwrap();
    write_encrypted_zip(
        &shared.join("encrypted.zip"),
        &[("secret.txt", b"secret payload\n")],
        "secret",
    );
    write_encrypted_zip(
        &shared.join("sub/encrypted.zip"),
        &[("secret.txt", b"nested secret payload\n")],
        "secret",
    );
    write_file(&beta.join("doc.md"), "# Beta\n\nbeta_doc_marker\n");
    write_file(&beta.join("beta_only.txt"), "beta_secret_marker\n");
    write_file(&beta.join("secret.txt"), "beta_secret_marker\n");
    write_file(
        &outside.join("outside_secret.txt"),
        "outside_secret_marker\n",
    );
    write_file(&sibling.join("secret.txt"), "sibling_secret_marker\n");
    write_file(&real.join("_nav"), "real_nav_file_marker\n");
    write_file(&real.join("_archive"), "real_archive_file_marker\n");
    write_file(&real.join("_format"), "real_format_file_marker\n");
    write_file(&navdir.join("doc.md"), "# Navdir\n\nnavdir_doc_marker\n");
    write_file(
        &navdir.join("_nav/inside.md"),
        "# Inside\n\nnavdir_inside_marker\n",
    );
    write_file(
        &navdir.join("_archive/note.md"),
        "# Note\n\narchivedir_note_marker\n",
    );
    write_file(&space.join("readme.md"), "# Space\n\nspace_root_marker\n");
    write_file(
        &dotted.join("readme.md"),
        "# Dotted\n\ndotted_root_marker\n",
    );
    write_file(&upper.join("which.txt"), "upper_root_marker\n");
    write_file(&lower.join("which.txt"), "lower_root_marker\n");
    Fixture {
        _dir: raw,
        shared,
        beta,
        outside,
        sibling,
        real,
        navdir,
        space,
        dotted,
        upper,
        lower,
        empty,
    }
}
