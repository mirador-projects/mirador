//! Shared helpers for the browse category unit tests.
#![allow(dead_code)]

use std::io::Write as _;
use std::path::{Path, PathBuf};

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::test_support::limits::Limits;
use mirador::test_support::server::search::{
    LineHit, PROGRESS_EVERY_FILES, ScanHit, StreamHit, StreamSink, StreamSummary, stream_content,
    stream_names,
};
use mirador::test_support::server::{AppState, app};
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
    AppState::new(canonical(root), 0).with_isolated_archive_temp()
}

/// Exact sandbox CSP carried by every `image/svg+xml` response.
pub const SVG_SANDBOX_CSP: &str = "sandbox allow-top-navigation-by-user-activation";

pub fn with_max_preview(root: &Path, max_preview: u64) -> AppState {
    AppState::new(canonical(root), max_preview).with_isolated_archive_temp()
}

pub fn with_limits(root: &Path, limits: Limits) -> AppState {
    app_state(root)
        .with_limits(limits)
        .with_isolated_archive_temp()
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

// ---------------------------------------------------------------------------
// BRW-10/11/12: single streaming search helpers
// ---------------------------------------------------------------------------

/// Content type of the single streaming search response.
pub const NDJSON_CONTENT_TYPE: &str = "application/x-ndjson; charset=utf-8";
/// Content type of the search JSON error envelopes.
pub const JSON_CONTENT_TYPE: &str = "application/json; charset=utf-8";

/// Parse a search NDJSON reply: asserts the stream headers (no `Content-Length`
/// because the body is chunked, `no-store`, `nosniff`), the trailing newline
/// and one JSON object per line.
pub fn stream_events(reply: &Reply) -> Vec<serde_json::Value> {
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(
        reply.header("content-type"),
        NDJSON_CONTENT_TYPE,
        "unexpected content-type: {}",
        reply.text()
    );
    assert_eq!(reply.header("cache-control"), "no-store");
    assert_eq!(reply.header("x-content-type-options"), "nosniff");
    assert_eq!(
        reply.header("content-length"),
        "",
        "the NDJSON stream is chunked and must not carry content-length"
    );
    let text = reply.text();
    assert!(
        text.ends_with('\n'),
        "NDJSON stream must end with a newline: {text:?}"
    );
    text.lines()
        .map(|line| {
            serde_json::from_str(line)
                .unwrap_or_else(|error| panic!("invalid NDJSON line ({error}): {line}"))
        })
        .collect()
}

/// The sorted key set of a JSON object (field-set contract assertions).
pub fn sorted_keys(value: &serde_json::Value) -> Vec<String> {
    let object = value
        .as_object()
        .unwrap_or_else(|| panic!("expected JSON object: {value}"));
    let mut keys = object.keys().cloned().collect::<Vec<_>>();
    keys.sort();
    keys
}

/// Hit items of a search stream, in stream order.
pub fn stream_hit_items(events: &[serde_json::Value]) -> Vec<&serde_json::Value> {
    events
        .iter()
        .filter(|event| event["type"] == "hit")
        .map(|event| &event["item"])
        .collect()
}

/// Root-relative paths of the hit events, in stream order.
pub fn stream_paths(events: &[serde_json::Value]) -> Vec<String> {
    stream_hit_items(events)
        .iter()
        .map(|item| item["path"].as_str().expect("item path").to_string())
        .collect()
}

/// The hit item for `path`, panicking when the stream has no such hit.
pub fn stream_item<'a>(events: &'a [serde_json::Value], path: &str) -> &'a serde_json::Value {
    stream_hit_items(events)
        .into_iter()
        .find(|item| item["path"].as_str() == Some(path))
        .unwrap_or_else(|| panic!("missing item {path}: {events:?}"))
}

/// Every line hit item for `path` in stream order (content scope emits one item
/// per matched physical line).
pub fn stream_line_items<'a>(
    events: &'a [serde_json::Value],
    path: &str,
) -> Vec<&'a serde_json::Value> {
    stream_hit_items(events)
        .into_iter()
        .filter(|item| item["path"].as_str() == Some(path))
        .collect()
}

/// Physical line numbers of the line hit items for `path`, in stream order.
pub fn stream_line_numbers(events: &[serde_json::Value], path: &str) -> Vec<u64> {
    stream_line_items(events, path)
        .iter()
        .map(|item| item["line"].as_u64().expect("line number"))
        .collect()
}

/// Counts recovered from a validated search stream.
pub struct StreamCounts {
    pub hits: usize,
    pub progress: Vec<u64>,
    pub scanned_files: u64,
    pub took_ms: u64,
}

/// Assert the single-stream event contract: only `hit` / `progress` / `done`
/// events with the documented field sets, heartbeats on `PROGRESS_EVERY_FILES`
/// boundaries, exactly one `done` (last) with `stop="complete"` and no
/// pagination/result-limit fields anywhere.
pub fn assert_stream_contract(events: &[serde_json::Value]) -> StreamCounts {
    let mut hits = 0usize;
    let mut progress = Vec::new();
    let mut done_count = 0usize;
    let mut scanned_files = 0u64;
    let mut took_ms = 0u64;
    for (index, event) in events.iter().enumerate() {
        match event["type"].as_str() {
            Some("hit") => {
                hits += 1;
                assert_eq!(sorted_keys(event), vec!["item", "type"]);
                let item = &event["item"];
                match item["kind"].as_str() {
                    Some("line") => {
                        assert_eq!(
                            sorted_keys(item),
                            vec!["href", "kind", "line", "locate", "path", "text"],
                            "line item fields: {item}"
                        );
                        assert!(
                            item["line"].as_u64().is_some_and(|line| line >= 1),
                            "line number must be 1-based: {item}"
                        );
                        assert!(item["text"].is_string(), "line text: {item}");
                        assert!(
                            item["locate"].is_boolean(),
                            "line locate must be a boolean: {item}"
                        );
                    }
                    Some("file") | Some("dir") => {
                        assert_eq!(
                            sorted_keys(item),
                            vec!["href", "kind", "lineCount", "lines", "path", "pathMatch"],
                            "entry item fields: {item}"
                        );
                        assert_eq!(item["lineCount"], 0, "entry item lineCount: {item}");
                        assert_eq!(
                            item["lines"],
                            serde_json::json!([]),
                            "entry item lines: {item}"
                        );
                        assert_eq!(item["pathMatch"], true, "entry item pathMatch: {item}");
                    }
                    other => panic!("unexpected hit item kind {other:?}: {item}"),
                }
            }
            Some("progress") => {
                assert_eq!(sorted_keys(event), vec!["scannedFiles", "type"]);
                let scanned = event["scannedFiles"]
                    .as_u64()
                    .expect("progress scannedFiles");
                assert_eq!(
                    scanned % PROGRESS_EVERY_FILES as u64,
                    0,
                    "progress fires every {PROGRESS_EVERY_FILES} ordinary files, got {scanned}"
                );
                assert_ne!(scanned, 0, "progress must not report zero files");
                progress.push(scanned);
            }
            Some("done") => {
                done_count += 1;
                assert_eq!(
                    sorted_keys(event),
                    vec!["scannedFiles", "stop", "tookMs", "type"],
                    "done fields: {event}"
                );
                assert_eq!(event["stop"], "complete");
                scanned_files = event["scannedFiles"].as_u64().expect("done scannedFiles");
                took_ms = event["tookMs"].as_u64().expect("done tookMs");
                assert_eq!(index, events.len() - 1, "done must be the last event");
            }
            other => panic!("unexpected stream event type: {other:?}"),
        }
    }
    assert_eq!(done_count, 1, "exactly one done event: {events:?}");
    StreamCounts {
        hits,
        progress,
        scanned_files,
        took_ms,
    }
}

/// In-memory sink for scan-layer streaming assertions (event order, stop
/// conditions and progress heartbeats without HTTP buffering).
#[derive(Default)]
pub struct RecordingSink {
    pub hits: Vec<StreamHit>,
    pub progress: Vec<usize>,
    /// Return `false` from `hit` once this many hits were recorded.
    pub reject_hit_at: Option<usize>,
    /// Return `false` from `progress` once this many files were reported.
    pub reject_progress_at: Option<usize>,
    /// Report `stopped() == true` from the start.
    pub stopped_from_start: bool,
    /// Report `stopped() == true` once this many hits were recorded.
    pub stopped_after_hits: Option<usize>,
}

impl StreamSink for RecordingSink {
    fn hit(&mut self, hit: &StreamHit) -> bool {
        self.hits.push(hit.clone());
        self.reject_hit_at
            .is_none_or(|limit| self.hits.len() < limit)
    }

    fn progress(&mut self, scanned_files: usize) -> bool {
        self.progress.push(scanned_files);
        self.reject_progress_at
            .is_none_or(|limit| scanned_files < limit)
    }

    fn stopped(&self) -> bool {
        self.stopped_from_start
            || self
                .stopped_after_hits
                .is_some_and(|limit| self.hits.len() >= limit)
    }
}

/// Content line hits recorded by a sink, in emission order.
pub fn sink_lines(sink: &RecordingSink) -> Vec<LineHit> {
    sink.hits
        .iter()
        .filter_map(|hit| match hit {
            StreamHit::Line(line) => Some(line.clone()),
            StreamHit::Entry(_) => None,
        })
        .collect()
}

/// Name entry hits recorded by a sink, in emission order.
pub fn sink_entries(sink: &RecordingSink) -> Vec<ScanHit> {
    sink.hits
        .iter()
        .filter_map(|hit| match hit {
            StreamHit::Entry(entry) => Some(entry.clone()),
            StreamHit::Line(_) => None,
        })
        .collect()
}

/// Run the content scope to completion with a recording sink (`--max-preview`
/// unlimited, i.e. `0`).
pub fn content_scan(root: &Path, query: &str) -> (Vec<LineHit>, Vec<usize>, StreamSummary) {
    content_scan_with_preview(root, query, 0)
}

/// Run the content scope with an explicit `--max-preview` value.
pub fn content_scan_with_preview(
    root: &Path,
    query: &str,
    max_preview: u64,
) -> (Vec<LineHit>, Vec<usize>, StreamSummary) {
    let mut sink = RecordingSink::default();
    let summary = stream_content(root, query, max_preview, &mut sink);
    let lines = sink_lines(&sink);
    (lines, sink.progress, summary)
}

/// Run the name scope to completion with a recording sink.
pub fn name_scan(root: &Path, query: &str) -> (Vec<ScanHit>, Vec<usize>, StreamSummary) {
    let mut sink = RecordingSink::default();
    let summary = stream_names(root, query, &mut sink);
    let entries = sink_entries(&sink);
    (entries, sink.progress, summary)
}

/// Root-relative paths of name entry hits, in emission order.
pub fn hit_paths(hits: &[ScanHit]) -> Vec<&str> {
    hits.iter().map(|hit| hit.path.as_str()).collect()
}

/// Root-relative paths of content line hits, in emission order (one per
/// matched physical line).
pub fn line_paths(hits: &[LineHit]) -> Vec<&str> {
    hits.iter().map(|hit| hit.path.as_str()).collect()
}
