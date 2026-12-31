//! Root-scoped global search endpoint (`/_search`, multi-root `/<root>/_search`).
//!
//! One request scans the current root on the blocking pool and returns a
//! bounded JSON result. Only the internal marker `__mirador=search` selects
//! this handler; otherwise the request falls through to ordinary file
//! handling, so a real `_search` file or directory keeps its normal behavior.
//! Query text, snippets and low-level errors are never logged.

mod query;
mod scan;
mod snippet;
mod text;

use axum::extract::{Query, State};
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::Response;
use serde_json::json;

use crate::file_types::FileClass;

use super::http::{json_head_response, json_response};
use super::routing::handle;
use super::url::{RouteTarget, UrlSpace, resolve_route};
use super::{AppState, internal_marker};

pub use query::{SearchQueryError, parse_query};
pub use scan::{ScanHit, ScanLine, ScanOutcome, SearchBudget, StopReason, scan_root};

/// Maximum query length in Unicode scalar values after trimming.
pub const MAX_QUERY_CHARS: usize = 100;
/// Maximum bytes of one file read for content matching (2 MiB).
pub const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
/// Maximum ordinary files inspected by one scan.
pub const MAX_FILES_SCANNED: usize = 5_000;
/// Wall-clock budget of one scan in milliseconds.
pub const TIME_BUDGET_MS: u64 = 3_000;
/// Maximum matching files returned.
pub const MAX_RESULT_FILES: usize = 50;
/// Maximum matched lines returned per file.
pub const MAX_LINES_PER_FILE: usize = 3;
/// Maximum characters in a matched-line snippet window.
pub const SNIPPET_CHARS: usize = 240;

/// Root-scoped internal search endpoint. HEAD validates the query, then
/// returns the JSON headers with `Content-Length: 0` and an empty body
/// without starting a scan; other methods are rejected by the axum method
/// router before reaching this handler.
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
        Err(error) => {
            return if is_head {
                json_head_response(StatusCode::BAD_REQUEST)
            } else {
                json_response(StatusCode::BAD_REQUEST, json!({ "error": error.code() }))
            };
        }
    };
    if is_head {
        return json_head_response(StatusCode::OK);
    }
    let root_path = root.entry.path.clone();
    let urls = root.urls.clone();
    let budget = SearchBudget::default();
    match tokio::task::spawn_blocking(move || scan_root(&root_path, &query_text, &budget)).await {
        Ok(outcome) => search_response(outcome, &urls),
        Err(_) => {
            // Never log the query, matched content or the join error text.
            eprintln!("search: 扫描任务失败");
            json_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                json!({ "error": "search_failed" }),
            )
        }
    }
}

fn search_response(outcome: ScanOutcome, urls: &UrlSpace) -> Response {
    let mut items = Vec::new();
    for hit in outcome.items {
        // Results come from ordinary files under the current root; validate
        // the relative path and generated href before returning them.
        if !safe_rel_path(&hit.path) {
            continue;
        }
        let base = urls.page(&hit.path);
        if !base.starts_with(urls.mount_prefix()) {
            continue;
        }
        // Content matches always land on the source view at the physical line:
        // Markdown opens `?raw=1` so the raw source (including inline syntax
        // such as `**bold**`) is visible and locatable; HTML/XHTML open their
        // raw source page; the remaining classes already render as source
        // pages. File headers keep the normal page URL.
        let source_view = matches!(
            hit.class,
            FileClass::Html | FileClass::Xhtml | FileClass::Markdown
        );
        let lines = hit
            .lines
            .iter()
            .map(|line| {
                let anchor = if source_view {
                    format!("?raw=1#L{}", line.line)
                } else {
                    format!("#L{}", line.line)
                };
                json!({
                    "line": line.line,
                    "text": line.text,
                    "href": format!("{base}{anchor}"),
                })
            })
            .collect::<Vec<_>>();
        items.push(json!({
            "path": hit.path,
            "href": base,
            "pathMatch": hit.path_match,
            "lineCount": hit.line_count,
            "lines": lines,
        }));
    }
    json_response(
        StatusCode::OK,
        json!({
            "items": items,
            "partial": outcome.partial,
            "stop": outcome.stop.as_str(),
            "scannedFiles": outcome.scanned_files,
            "tookMs": outcome.took_ms,
        }),
    )
}

/// A safe root-relative path: `/`-separated normal segments only, no
/// backslash or NUL, never `.`/`..` (archive-internal/virtual paths never come
/// from the walker, which only sees ordinary files inside the root).
fn safe_rel_path(rel: &str) -> bool {
    if rel.is_empty() || rel.contains('\\') || rel.contains('\0') {
        return false;
    }
    rel.split('/')
        .all(|segment| !segment.is_empty() && segment != "." && segment != "..")
}
