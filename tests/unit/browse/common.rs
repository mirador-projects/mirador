//! Shared helpers for the browse category unit tests.
#![allow(dead_code)]

use std::io::Write as _;
use std::path::{Path, PathBuf};

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::limits::Limits;
use mirador::server::{AppState, app};
use tower::ServiceExt;

/// A temporary root directory that keeps its `TempDir` alive.
pub struct Fixture {
    dir: tempfile::TempDir,
    root: PathBuf,
}

impl Fixture {
    /// Create a temporary root whose basename is `name` (e.g. `root`/`docs`).
    pub fn new(name: &str) -> Self {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = dir.path().join(name);
        std::fs::create_dir_all(&root).expect("create root");
        Self { dir, root }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn path(&self, rel: &str) -> PathBuf {
        self.root.join(rel)
    }

    pub fn dir_path(&self) -> &Path {
        self.dir.path()
    }

    pub fn mkdir(&self, rel: &str) -> PathBuf {
        let path = self.root.join(rel);
        std::fs::create_dir_all(&path).expect("mkdir");
        path
    }

    pub fn write(&self, rel: &str, text: &str) -> PathBuf {
        self.write_bytes(rel, text.as_bytes())
    }

    pub fn write_bytes(&self, rel: &str, bytes: &[u8]) -> PathBuf {
        let path = self.root.join(rel);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).expect("mkdir parent");
        }
        std::fs::write(&path, bytes).expect("write file");
        path
    }

    /// Create a file of exactly `size` bytes using a sparse file.
    pub fn sparse(&self, rel: &str, size: u64) -> PathBuf {
        let path = self.root.join(rel);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).expect("mkdir parent");
        }
        let file = std::fs::File::create(&path).expect("create sparse");
        file.set_len(size).expect("set len");
        path
    }

    #[cfg(unix)]
    pub fn symlink(&self, target: &str, link: &str) -> PathBuf {
        let path = self.root.join(link);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).expect("mkdir parent");
        }
        std::os::unix::fs::symlink(target, &path).expect("symlink");
        path
    }
}

/// Canonicalize a root the same way the server does at startup.
pub fn canonical(root: &Path) -> PathBuf {
    std::fs::canonicalize(root).expect("canonicalize root")
}

/// Default app state: no preview limit, built-in plugins.
pub fn app_state(root: &Path) -> AppState {
    AppState::new(canonical(root), 0)
}

/// Exact sandbox CSP carried by every `image/svg+xml` response.
pub const SVG_SANDBOX_CSP: &str = "sandbox allow-top-navigation-by-user-activation";

pub fn with_max_preview(root: &Path, max_preview: u64) -> AppState {
    AppState::new(canonical(root), max_preview)
}

pub fn with_limits(root: &Path, limits: Limits) -> AppState {
    app_state(root).with_limits(limits)
}

pub fn with_archive_depth(root: &Path, depth: u32) -> AppState {
    app_state(root).with_archive_max_depth(depth)
}

/// A full HTTP reply captured from a one-shot router call.
pub struct Reply {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: Vec<u8>,
}

impl Reply {
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).to_string()
    }

    pub fn header(&self, name: &str) -> String {
        self.headers
            .get(name)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("")
            .to_string()
    }

    pub fn location(&self) -> String {
        self.header("location")
    }

    pub fn content_type(&self) -> String {
        self.header("content-type")
    }

    pub fn disposition(&self) -> String {
        self.header("content-disposition")
    }

    pub fn json(&self) -> serde_json::Value {
        serde_json::from_slice(&self.body).unwrap_or_else(|error| {
            panic!(
                "body is not JSON ({error}): {}",
                String::from_utf8_lossy(&self.body)
            )
        })
    }
}

pub async fn call_with_headers(
    router: &Router,
    method: Method,
    uri: &str,
    headers: &[(&str, &str)],
) -> Reply {
    let mut builder = Request::builder().method(method).uri(uri);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let request = builder.body(Body::empty()).expect("request");
    let response = router.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 64 * 1024 * 1024)
        .await
        .expect("body")
        .to_vec();
    Reply {
        status,
        headers,
        body,
    }
}

pub async fn call(router: &Router, method: Method, uri: &str) -> Reply {
    call_with_headers(router, method, uri, &[]).await
}

pub async fn get(router: &Router, uri: &str) -> Reply {
    call(router, Method::GET, uri).await
}

pub async fn head(router: &Router, uri: &str) -> Reply {
    call(router, Method::HEAD, uri).await
}

/// Navigation-shaped GET with browser document headers.
pub async fn nav_page(router: &Router, uri: &str) -> Reply {
    call_with_headers(
        router,
        Method::GET,
        uri,
        &[
            ("accept", "text/html"),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await
}

/// Subresource-shaped GET (the server should return raw bytes/MIME).
pub async fn subresource(router: &Router, uri: &str) -> Reply {
    call_with_headers(
        router,
        Method::GET,
        uri,
        &[("accept", "*/*"), ("sec-fetch-dest", "empty")],
    )
    .await
}

/// Build the router with the standard main-origin app.
pub fn router(state: AppState) -> Router {
    app(state)
}

/// Percent-encode a path segment conservatively so test URLs are valid.
pub fn url_segment(segment: &str) -> String {
    let mut out = String::new();
    for byte in segment.as_bytes() {
        let ch = *byte as char;
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | '~') {
            out.push(ch);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// Join and encode a relative path for a request URL.
pub fn url_path(rel: &str) -> String {
    let encoded = rel
        .split('/')
        .map(url_segment)
        .collect::<Vec<_>>()
        .join("/");
    format!("/{encoded}")
}

/// Write a stored ZIP archive (files only, no explicit directory entries).
pub fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
    write_zip_with_dirs(path, &[], entries);
}

/// Write a stored ZIP archive with explicit directory entries and files.
pub fn write_zip_with_dirs(path: &Path, dirs: &[&str], entries: &[(&str, &[u8])]) {
    let file = std::fs::File::create(path).expect("create zip");
    let mut writer = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Stored)
        .unix_permissions(0o644);
    let dir_options = options.unix_permissions(0o755);
    for dir in dirs {
        let name = if dir.ends_with('/') {
            (*dir).to_string()
        } else {
            format!("{dir}/")
        };
        writer.add_directory(name, dir_options).expect("zip dir");
    }
    for (name, data) in entries {
        writer.start_file(*name, options).expect("zip file");
        writer.write_all(data).expect("zip write");
    }
    writer.finish().expect("zip finish");
}

/// Read entry names from a ZIP archive (central directory order).
pub fn zip_names(bytes: &[u8]) -> Vec<String> {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).expect("parse zip");
    (0..archive.len())
        .map(|index| {
            archive
                .by_index(index)
                .expect("zip entry")
                .name()
                .expect("zip name")
                .to_string()
        })
        .collect()
}

pub fn zip_text(bytes: &[u8], name: &str) -> String {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).expect("parse zip");
    let mut text = String::new();
    std::io::Read::read_to_string(&mut archive.by_name(name).expect("zip entry"), &mut text)
        .expect("zip read");
    text
}

/// Extract the attribute value of a row element from listing HTML.
pub fn attr(html: &str, name: &str) -> Option<String> {
    let needle = format!("{name}=\"");
    let start = html.find(&needle)? + needle.len();
    let end = html[start..].find('"')?;
    Some(html[start..start + end].to_string())
}

/// Return the HTML of the first `<div class="dir-row" ...>...</div>` whose opening
/// tag contains `marker`. Stops at the next row or end of the listing.
pub fn row_html<'a>(html: &'a str, marker: &str) -> Option<&'a str> {
    let needle = format!("<div class=\"dir-row\" {marker}");
    let start = html.find(&needle)?;
    let rest = &html[start..];
    let end = rest[1..]
        .find("<div class=\"dir-row\"")
        .map(|index| index + 1)
        .unwrap_or(rest.len());
    Some(&rest[..end])
}

/// All `<div class="dir-row" ...>` opening tags in order.
pub fn row_tags(html: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut from = 0usize;
    while let Some(index) = html[from..].find("<div class=\"dir-row\" ") {
        let start = from + index;
        let end = html[start..].find('>').map(|offset| start + offset + 1);
        let Some(end) = end else { break };
        out.push(html[start..end].to_string());
        from = end;
    }
    out
}

/// Extract the element text between a class marker and the next `<`.
pub fn text_after(html: &str, marker: &str) -> String {
    let Some(start) = html.find(marker) else {
        return String::new();
    };
    let rest = &html[start + marker.len()..];
    let end = rest.find('<').unwrap_or(rest.len());
    rest[..end].trim().to_string()
}

/// Grab the nth `<section class="empty-state ...>...</section>` block (or any).
pub fn empty_state_html(html: &str) -> Option<&str> {
    let start = html.find("<section class=\"empty-state")?;
    let rest = &html[start..];
    let end = rest
        .find("</section>")
        .map(|index| index + "</section>".len())?;
    Some(&rest[..end])
}
