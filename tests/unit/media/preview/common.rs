//! Shared helpers for the media preview unit/contract tests.
#![allow(dead_code)]

use std::ffi::OsString;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::plugin::{PluginHost, load_plugin_config};
use mirador::server::{AppState, app};
use tower::ServiceExt;

/// Serialize tests that mutate `MIRADOR_CONFIG_DIR` while composing plugins.
static ENV_LOCK: Mutex<()> = Mutex::new(());

/// Restores one process environment variable even when a test panics.
struct EnvRestore {
    key: &'static str,
    previous: Option<OsString>,
}

impl Drop for EnvRestore {
    fn drop(&mut self) {
        // SAFETY: callers hold ENV_LOCK for the whole mutation lifetime.
        unsafe {
            match self.previous.take() {
                Some(value) => std::env::set_var(self.key, value),
                None => std::env::remove_var(self.key),
            }
        }
    }
}

/// A temporary root directory that keeps its `TempDir` alive.
pub struct Fixture {
    dir: tempfile::TempDir,
    root: PathBuf,
}

impl Fixture {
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

    /// Write a stored ZIP archive at `rel` (files only).
    pub fn write_zip(&self, rel: &str, entries: &[(&str, &[u8])]) {
        write_zip(&self.path(rel), entries);
    }
}

/// Write a stored ZIP archive (files only, no explicit directory entries).
pub fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
    let file = std::fs::File::create(path).expect("create zip");
    let mut zip = zip::ZipWriter::new(file);
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, data) in entries {
        zip.start_file(*name, options).expect("zip entry");
        zip.write_all(data).expect("zip write");
    }
    zip.finish().expect("zip finish");
}

pub fn canonical(root: &Path) -> PathBuf {
    std::fs::canonicalize(root).expect("canonicalize root")
}

fn build(root: &Path, max_preview: u64) -> AppState {
    AppState::new(canonical(root), false, max_preview)
}

pub fn state(root: &Path) -> AppState {
    build(root, 0)
}

pub fn with_max_preview(root: &Path, max_preview: u64) -> AppState {
    build(root, max_preview)
}

/// State whose plugin host has `ext-media` switched off through the real
/// `plugins.toml` loader. Process env is restored before returning.
pub fn media_disabled(root: &Path) -> AppState {
    let _guard = ENV_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let config = tempfile::tempdir().expect("plugin config tempdir");
    std::fs::write(
        config.path().join("plugins.toml"),
        "[plugins]\next-media = false\n",
    )
    .expect("write plugins.toml");
    let previous = std::env::var_os("MIRADOR_CONFIG_DIR");
    let _restore = EnvRestore {
        key: "MIRADOR_CONFIG_DIR",
        previous,
    };
    // SAFETY: ENV_LOCK is held for the mutation + synchronous PluginHost::load.
    unsafe { std::env::set_var("MIRADOR_CONFIG_DIR", config.path()) };
    // `PluginHost::load` composes the overrides it is given; the global
    // plugins.toml is read through load_plugin_config and passed explicitly.
    let (plugins_config, _) = load_plugin_config();
    let host = PluginHost::load(&plugins_config.overrides);
    state(root).with_plugins(Arc::new(host))
}

/// Build the standard main-origin router.
pub fn router(state: AppState) -> Router {
    app(state)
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

    pub fn content_type(&self) -> String {
        self.header("content-type")
    }

    pub fn disposition(&self) -> String {
        self.header("content-disposition")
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

pub async fn get(router: &Router, uri: &str) -> Reply {
    call_with_headers(router, Method::GET, uri, &[]).await
}

pub async fn head(router: &Router, uri: &str) -> Reply {
    call_with_headers(router, Method::HEAD, uri, &[]).await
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

/// GET that asks for raw bytes like a subresource (Accept: */*, no fetch metadata).
pub async fn wildcard(router: &Router, uri: &str) -> Reply {
    call_with_headers(router, Method::GET, uri, &[("accept", "*/*")]).await
}

/// GET a Rust raw string/header shape with `Range`.
pub async fn ranged(router: &Router, uri: &str, range: &str) -> Reply {
    call_with_headers(router, Method::GET, uri, &[("range", range)]).await
}

/// Directory/search page shaped like a browser navigation.
pub async fn page(router: &Router, uri: &str) -> Reply {
    nav_page(router, uri).await
}

// ---------------------------------------------------------------------------
// Directory row / island parsing helpers
// ---------------------------------------------------------------------------

pub fn unescape_html(value: &str) -> String {
    value
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#x27;", "'")
        .replace("&amp;", "&")
}

pub fn attr(tag: &str, name: &str) -> Option<String> {
    let marker = format!(" {name}=\"");
    let at = tag.find(&marker)? + marker.len();
    let rest = &tag[at..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

/// Split a directory page into its `.dir-row` HTML chunks.
pub fn row_chunks(html: &str) -> Vec<String> {
    let marker = "<div class=\"dir-row\"";
    let mut out = Vec::new();
    let mut index = 0;
    while let Some(offset) = html[index..].find(marker) {
        let start = index + offset;
        let after = start + marker.len();
        let end = html[after..]
            .find(marker)
            .map(|next| after + next)
            .unwrap_or(html.len());
        out.push(html[start..end].to_string());
        index = end;
    }
    out
}

pub fn row_for<'a>(chunks: &'a [String], file: &str) -> Option<&'a String> {
    chunks.iter().find(|chunk| {
        attr(chunk, "data-file")
            .map(|value| unescape_html(&value))
            .as_deref()
            == Some(file)
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MediaRow {
    pub file: String,
    pub kind: String,
    pub src: String,
    pub name: String,
}

impl MediaRow {
    pub fn from_chunk(chunk: &str) -> Option<Self> {
        let kind = attr(chunk, "data-media")?;
        let src = unescape_html(&attr(chunk, "data-media-src")?);
        let name = unescape_html(&attr(chunk, "data-media-name")?);
        let file = unescape_html(&attr(chunk, "data-file")?);
        Some(Self {
            file,
            kind,
            src,
            name,
        })
    }
}

/// All media rows in document order.
pub fn media_rows(html: &str) -> Vec<MediaRow> {
    row_chunks(html)
        .iter()
        .filter_map(|chunk| MediaRow::from_chunk(chunk))
        .collect()
}

pub fn media_row(html: &str, file: &str) -> Option<MediaRow> {
    media_rows(html).into_iter().find(|row| row.file == file)
}

/// `data-islands` manifest tokens from a page body.
pub fn islands(html: &str) -> Vec<String> {
    let marker = "data-islands=\"";
    let at = html.find(marker).expect("data-islands attribute") + marker.len();
    let rest = &html[at..];
    let end = rest.find('"').expect("islands attribute end");
    rest[..end].split_whitespace().map(str::to_string).collect()
}

pub fn has_island(html: &str, name: &str) -> bool {
    islands(html).iter().any(|island| island == name)
}

/// Extract the versioned `/_assets/<name>?...` URL from a page head.
pub fn asset_url(html: &str, name: &str) -> String {
    let marker = format!("/_assets/{name}?__mirador=asset&v=");
    let at = html
        .find(&marker)
        .unwrap_or_else(|| panic!("missing asset {name}"));
    let rest = &html[at..];
    let end = rest.find('"').expect("asset attribute end");
    rest[..end].to_string()
}

/// Fetch an embedded asset through the real router.
pub async fn asset_text(router: &Router, page_html: &str, name: &str) -> String {
    let url = asset_url(page_html, name);
    let reply = get(router, &url).await;
    assert_eq!(reply.status, StatusCode::OK, "asset {name}");
    reply.text()
}

/// Escape a search query for a URL (only spaces and reserved chars used here).
pub fn query_value(value: &str) -> String {
    value
        .replace('%', "%25")
        .replace(' ', "%20")
        .replace('&', "%26")
}
