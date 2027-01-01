//! Root-scoped global search endpoint (`/_search`, multi-root `/<root>/_search`).
//!
//! The endpoint has exactly one response form: an `application/x-ndjson` stream
//! (`GET`) with one JSON event per line —
//!
//! - `{"type":"hit","item":{…}}`: in the content scope one matched physical
//!   line (`kind = "line"`, complete displayed `text`, first-match `href` and
//!   `locate`), in the name scope one matching file or directory row;
//! - `{"type":"progress","scannedFiles":N}`: heartbeat every
//!   [`PROGRESS_EVERY_FILES`] ordinary files;
//! - `{"type":"done","stop":"complete","scannedFiles":N,"tookMs":N}`: the walk
//!   reached its natural end;
//! - `{"type":"error","error":"search_failed"}`: the scan task failed.
//!
//! There is no pagination, cursor, result limit, query length limit, file size
//! limit, per-file line cap or file/time budget: the scan runs to the natural
//! end of the walk, and stops only when the client goes away (the stream body
//! is dropped, so the scan sees a closed channel at its next walk entry or
//! emit). `scope` selects `name` (default: files and directories ranked by
//! name/path, no content) or `content` (every matched physical line of every
//! text file in walk order, streamed line by line); anything else — including
//! the removed legacy `all` — is `invalid_scope`. Validation errors stay JSON
//! 400 envelopes (`empty_query`/`invalid_query`/`invalid_scope`). HEAD validates
//! the query and scope, returns the stream headers with `Content-Length: 0`
//! and never starts a scan. Only the internal marker `__mirador=search` selects
//! this handler; otherwise the request falls through to ordinary file handling,
//! so a real `_search` file or directory keeps its normal behavior. Query text,
//! matched content and low-level errors are never logged.

mod query;
mod scan;
mod snippet;
mod text;

use std::convert::Infallible;
use std::pin::Pin;
use std::task::{Context, Poll};

use axum::body::{Body, Bytes};
use axum::extract::{Query, State};
use axum::http::{HeaderMap, Method, StatusCode, Uri, header};
use axum::response::Response;
use futures_core::Stream;
use serde_json::{Value, json};
use tokio::sync::mpsc;

use crate::file_types::FileClass;

use super::admission::{BUSY_SEARCH_ERROR, TaskKind, busy_json};
use super::http::{json_head_response, json_response, ndjson_head_response};
use super::routing::handle;
use super::url::{RouteTarget, UrlSpace, resolve_route};
use super::{AppState, internal_marker};

pub use query::{SearchQueryError, SearchScope, parse_query, parse_scope};
pub use scan::{
    HitKind, LineHit, ScanHit, StreamHit, StreamSink, StreamSummary, stream_content, stream_names,
};

/// Emit a progress heartbeat after this many ordinary files have been inspected.
pub const PROGRESS_EVERY_FILES: usize = 500;
/// Bounded channel between the scan thread and the HTTP body. Backpressure
/// keeps memory flat when the client reads slowly; closing the body closes the
/// channel, which is how a disconnect reaches the scan.
const STREAM_BUFFER: usize = 16;

/// Root-scoped internal search endpoint.
pub(super) async fn search(
    State(state): State<AppState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let route = resolve_route(&state.roots, uri.path());
    let lenient = query::lenient_query(uri.query());
    let matched = internal_marker(&lenient) == Some("search")
        && matches!(
            &route.target,
            RouteTarget::Root { root, rel, .. }
                if rel == "_search" && root.urls.is_multi() == !state.roots.is_single()
        );
    if !matched {
        return handle(State(state), method, uri, headers, Query(lenient)).await;
    }
    let Some(root) = route.target.root().cloned() else {
        return json_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            json!({ "error": "search_failed" }),
        );
    };
    let is_head = method == Method::HEAD;
    let query_text = match parse_query(uri.query()) {
        Ok(text) => text,
        Err(error) => return search_error(is_head, error),
    };
    let scope = match parse_scope(uri.query()) {
        Ok(scope) => scope,
        Err(error) => return search_error(is_head, error),
    };
    if is_head {
        // HEAD mirrors the stream response headers without starting a scan.
        return ndjson_head_response(StatusCode::OK);
    }
    // A scan is a heavy task: take one global search slot (queueing in the
    // shared wait queue when search concurrency is full). The permit is moved
    // into the scan task so it stays held until the walk actually stops,
    // including after a client disconnect.
    let permit = match state.acquire_task(TaskKind::Search).await {
        Ok(permit) => permit,
        Err(_) => return busy_json(BUSY_SEARCH_ERROR),
    };
    let root_path = root.entry.path.clone();
    let urls = root.urls.clone();
    let max_preview = state.max_preview;
    let (tx, rx) = mpsc::channel::<String>(STREAM_BUFFER);
    let scan_tx = tx.clone();
    let scan_query = query_text.clone();
    let job = tokio::task::spawn_blocking(move || {
        run_scan(scan_tx, &root_path, &scan_query, scope, &urls, max_preview);
    });
    tokio::spawn(async move {
        let _permit = permit;
        if job.await.is_err() {
            // Never log the query, matched content or the join error text.
            eprintln!("search: 扫描任务失败");
            let _ = tx
                .send(ndjson_line(
                    json!({ "type": "error", "error": "search_failed" }),
                ))
                .await;
        }
    });
    ndjson_response(rx)
}

/// Scan on the blocking pool and send every event; the scan stops at its next
/// walk entry or emit as soon as the stream body (and its receiver) is dropped.
fn run_scan(
    tx: mpsc::Sender<String>,
    root: &std::path::Path,
    query: &str,
    scope: SearchScope,
    urls: &UrlSpace,
    max_preview: u64,
) {
    let mut sink = ChannelSink {
        tx,
        urls: urls.clone(),
    };
    let summary = match scope {
        SearchScope::Name => stream_names(root, query, &mut sink),
        SearchScope::Content => stream_content(root, query, max_preview, &mut sink),
    };
    if summary.complete {
        sink.send(json!({
            "type": "done",
            "stop": "complete",
            "scannedFiles": summary.scanned_files,
            "tookMs": summary.took_ms,
        }));
    }
}

struct ChannelSink {
    tx: mpsc::Sender<String>,
    urls: UrlSpace,
}

impl ChannelSink {
    /// Send one NDJSON line; `false` once the client/receiver is gone.
    fn send(&mut self, value: Value) -> bool {
        self.tx.blocking_send(ndjson_line(value)).is_ok()
    }
}

impl StreamSink for ChannelSink {
    fn hit(&mut self, hit: &StreamHit) -> bool {
        let Some(item) = hit_item(hit, &self.urls) else {
            // Unsafe paths/hrefs are dropped; the scan continues.
            return true;
        };
        self.send(json!({ "type": "hit", "item": item }))
    }

    fn progress(&mut self, scanned_files: usize) -> bool {
        self.send(json!({ "type": "progress", "scannedFiles": scanned_files }))
    }

    fn stopped(&self) -> bool {
        self.tx.is_closed()
    }
}

/// JSON error envelope for validation failures; HEAD keeps the JSON headers
/// with `Content-Length: 0` (mirroring the GET error body's headers).
fn search_error(is_head: bool, error: SearchQueryError) -> Response {
    if is_head {
        json_head_response(StatusCode::BAD_REQUEST)
    } else {
        json_response(StatusCode::BAD_REQUEST, json!({ "error": error.code() }))
    }
}

fn ndjson_line(value: Value) -> String {
    format!("{value}\n")
}

fn ndjson_response(receiver: mpsc::Receiver<String>) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/x-ndjson; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Body::from_stream(NdjsonStream(receiver)))
        .expect("ndjson response has valid headers")
}

/// The HTTP body stream: forwards one NDJSON line per channel message. Dropping
/// it drops the receiver, which closes the channel and stops the scan.
struct NdjsonStream(mpsc::Receiver<String>);

impl Stream for NdjsonStream {
    type Item = Result<Bytes, Infallible>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        match self.0.poll_recv(cx) {
            Poll::Ready(Some(line)) => Poll::Ready(Some(Ok(Bytes::from(line)))),
            Poll::Ready(None) => Poll::Ready(None),
            Poll::Pending => Poll::Pending,
        }
    }
}

/// Build one hit's JSON item. Results come from real files/directories under
/// the current root; invalid relative paths or hrefs outside the root prefix
/// are dropped.
fn hit_item(hit: &StreamHit, urls: &UrlSpace) -> Option<Value> {
    match hit {
        StreamHit::Entry(entry) => entry_item(entry, urls),
        StreamHit::Line(line) => line_item(line, urls),
    }
}

/// Name-scope item: a file or directory row that locates only to its parent
/// directory page (a directory hit never opens the directory itself). There are
/// no content lines in the name scope.
fn entry_item(hit: &ScanHit, urls: &UrlSpace) -> Option<Value> {
    if !safe_rel_path(&hit.path) {
        return None;
    }
    if !urls.page(&hit.path).starts_with(urls.mount_prefix()) {
        return None;
    }
    let parent = hit.path.rsplit_once('/').map_or("", |(dir, _)| dir);
    let dir_href = urls.dir(parent);
    if !dir_href.starts_with(urls.mount_prefix()) {
        return None;
    }
    Some(json!({
        "kind": hit.kind.as_str(),
        "path": hit.path,
        "href": dir_href,
        "pathMatch": hit.path_match,
        "lineCount": 0,
        "lines": [],
    }))
}

/// Content-scope item: one matched physical line. A locatable line opens the
/// source view at the physical line with the first match's 1-based inclusive
/// char range (`#L<n>C<start>-<end>`); Markdown opens `?raw=1` so the raw
/// source (including inline syntax such as `**bold**`) is visible and
/// locatable, HTML/XHTML open their raw source page, and the remaining classes
/// already render as source pages. When the file exceeds `--max-preview` the
/// line links to the ordinary file page (no `?raw=1`, no `#L`) and `locate` is
/// false.
fn line_item(hit: &LineHit, urls: &UrlSpace) -> Option<Value> {
    if !safe_rel_path(&hit.path) {
        return None;
    }
    let base = urls.page(&hit.path);
    if !base.starts_with(urls.mount_prefix()) {
        return None;
    }
    let href = if hit.locate {
        let source_view = matches!(
            hit.class,
            FileClass::Html | FileClass::Xhtml | FileClass::Markdown
        );
        let range = if hit.match_end > hit.match_start {
            format!("C{}-{}", hit.match_start + 1, hit.match_end)
        } else {
            String::new()
        };
        let anchor = if source_view {
            format!("?raw=1#L{}{}", hit.line, range)
        } else {
            format!("#L{}{}", hit.line, range)
        };
        format!("{base}{anchor}")
    } else {
        base
    };
    Some(json!({
        "kind": "line",
        "path": hit.path,
        "line": hit.line,
        "text": hit.text,
        "href": href,
        "locate": hit.locate,
    }))
}

/// A safe root-relative path: `/`-separated normal segments only, no
/// backslash or NUL, never `.`/`..` (archive-internal/virtual paths never come
/// from the walker, which only sees real files and directories inside the
/// root).
fn safe_rel_path(rel: &str) -> bool {
    if rel.is_empty() || rel.contains('\\') || rel.contains('\0') {
        return false;
    }
    rel.split('/')
        .all(|segment| !segment.is_empty() && segment != "." && segment != "..")
}
