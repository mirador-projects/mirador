//! Root-scoped global search endpoint (`/_search`, multi-root `/<root>/_search`).
//!
//! One request scans one page (up to 50 matching entries) of the current root
//! on the blocking pool and returns a bounded JSON result. The optional `scope`
//! selects `all` (default, legacy mixed list), `name` (files and directories
//! ranked by name/path, no content) or `content` (only files with matched
//! content lines). A `cursor` returned by the previous page resumes after it;
//! cursors are stateless and bound to the scope, query and current root. Only
//! the internal marker `__mirador=search` selects this handler; otherwise the
//! request falls through to ordinary file handling, so a real `_search` file or
//! directory keeps its normal behavior. Query text, snippets and low-level
//! errors are never logged.

mod cursor;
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

pub use cursor::{decode_cursor, encode_cursor};
pub use query::{SearchQueryError, SearchScope, parse_cursor, parse_query, parse_scope};
pub use scan::{
    HitKind, NameOutcome, ScanHit, ScanLine, ScanOutcome, SearchBudget, StopReason,
    scan_content_page, scan_names_page, scan_root, scan_root_page,
};

/// Maximum query length in Unicode scalar values after trimming.
pub const MAX_QUERY_CHARS: usize = 100;
/// Maximum bytes of one file read for content matching (2 MiB).
pub const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
/// Maximum ordinary files inspected by one page (directories, links and
/// special entries are not counted).
pub const MAX_FILES_SCANNED: usize = 5_000;
/// Wall-clock budget of one page in milliseconds (the skipped prefix is free).
pub const TIME_BUDGET_MS: u64 = 3_000;
/// Maximum matching entries (files or directories) returned per page (fixed
/// page size).
pub const MAX_RESULT_FILES: usize = 50;
/// Maximum matched lines returned per file. The UI shows the first 3 lines by
/// default and can expand to every returned line (up to this cap); `lineCount`
/// still reports all matched lines.
pub const MAX_LINES_PER_FILE: usize = 200;
/// Maximum characters in a matched-line snippet window.
pub const SNIPPET_CHARS: usize = 240;

/// Root-scoped internal search endpoint. HEAD validates the query and cursor,
/// then returns the JSON headers with `Content-Length: 0` and an empty body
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
        Err(error) => return search_error(is_head, error),
    };
    let scope = match parse_scope(uri.query()) {
        Ok(scope) => scope,
        Err(error) => return search_error(is_head, error),
    };
    let cursor_token = match parse_cursor(uri.query()) {
        Ok(token) => token,
        Err(error) => return search_error(is_head, error),
    };
    let root_prefix = root.urls.mount_prefix().to_string();
    let resume_position = match cursor_token {
        None => 0,
        Some(token) => match decode_cursor(&token, scope, &query_text, &root_prefix) {
            Some(position) => position,
            None => return search_error(is_head, SearchQueryError::InvalidCursor),
        },
    };
    if is_head {
        return json_head_response(StatusCode::OK);
    }
    let root_path = root.entry.path.clone();
    let urls = root.urls.clone();
    let budget = SearchBudget::default();
    let scan_query = query_text.clone();
    match tokio::task::spawn_blocking(move || match scope {
        SearchScope::Name => PageData::from(scan_names_page(
            &root_path,
            &scan_query,
            &budget,
            resume_position,
        )),
        SearchScope::Content => PageData::from(scan_content_page(
            &root_path,
            &scan_query,
            &budget,
            resume_position,
        )),
        SearchScope::All => PageData::from(scan_root_page(
            &root_path,
            &scan_query,
            &budget,
            resume_position,
        )),
    })
    .await
    {
        Ok(page) => search_response(scope, page, &urls, &query_text, &root_prefix),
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

/// JSON error envelope; HEAD keeps the JSON headers with `Content-Length: 0`.
fn search_error(is_head: bool, error: SearchQueryError) -> Response {
    if is_head {
        json_head_response(StatusCode::BAD_REQUEST)
    } else {
        json_response(StatusCode::BAD_REQUEST, json!({ "error": error.code() }))
    }
}

/// One page of hits regardless of scope, with the scope-specific resume
/// position (walk skip for `all`/`content`, rank offset for `name`).
struct PageData {
    items: Vec<ScanHit>,
    partial: bool,
    stop: StopReason,
    next: Option<usize>,
    scanned_files: usize,
    took_ms: u64,
}

impl From<ScanOutcome> for PageData {
    fn from(outcome: ScanOutcome) -> Self {
        Self {
            items: outcome.items,
            partial: outcome.partial,
            stop: outcome.stop,
            next: outcome.next_skip,
            scanned_files: outcome.scanned_files,
            took_ms: outcome.took_ms,
        }
    }
}

impl From<NameOutcome> for PageData {
    fn from(outcome: NameOutcome) -> Self {
        Self {
            items: outcome.items,
            partial: outcome.partial,
            stop: outcome.stop,
            next: outcome.next_offset,
            scanned_files: outcome.scanned_files,
            took_ms: outcome.took_ms,
        }
    }
}

fn search_response(
    scope: SearchScope,
    page: PageData,
    urls: &UrlSpace,
    query: &str,
    root_prefix: &str,
) -> Response {
    let mut items = Vec::new();
    for hit in page.items {
        // Results come from real files/directories under the current root;
        // validate the relative path and generated href before returning them.
        if !safe_rel_path(&hit.path) {
            continue;
        }
        let base = urls.page(&hit.path);
        if !base.starts_with(urls.mount_prefix()) {
            continue;
        }
        // A file header (and a directory hit) links to the parent directory
        // page, locating that row in its directory listing. In the `name`
        // scope both file and directory rows are locate-only; a directory hit
        // never opens the directory itself.
        let parent = hit.path.rsplit_once('/').map_or("", |(dir, _)| dir);
        let dir_href = urls.dir(parent);
        if !dir_href.starts_with(urls.mount_prefix()) {
            continue;
        }
        let is_dir = hit.kind == HitKind::Dir;
        // Only a content line opens the file: it lands on the source view at the
        // physical line. Markdown opens `?raw=1` so the raw source (including
        // inline syntax such as `**bold**`) is visible and locatable; HTML/XHTML
        // open their raw source page; the remaining classes already render as
        // source pages.
        let source_view = matches!(
            hit.class,
            FileClass::Html | FileClass::Xhtml | FileClass::Markdown
        );
        let lines = if is_dir || scope == SearchScope::Name {
            Vec::new()
        } else {
            hit.lines
                .iter()
                .map(|line| {
                    // Content-line links carry the first match's 1-based
                    // inclusive char range in the displayed line
                    // (`#L<n>C<start>-<end>`) so the source page can reveal the
                    // exact match; plain `#L<n>` links stay line-only.
                    let range = if line.match_end > line.match_start {
                        format!("C{}-{}", line.match_start + 1, line.match_end)
                    } else {
                        String::new()
                    };
                    let anchor = if source_view {
                        format!("?raw=1#L{}{}", line.line, range)
                    } else {
                        format!("#L{}{}", line.line, range)
                    };
                    json!({
                        "line": line.line,
                        "text": line.text,
                        "href": format!("{base}{anchor}"),
                    })
                })
                .collect::<Vec<_>>()
        };
        items.push(json!({
            "kind": hit.kind.as_str(),
            "path": hit.path,
            "href": dir_href,
            "pathMatch": hit.path_match,
            "lineCount": hit.line_count,
            "lines": lines,
        }));
    }
    let next_cursor = page
        .next
        .map(|position| encode_cursor(scope, query, root_prefix, position));
    json_response(
        StatusCode::OK,
        json!({
            "items": items,
            "partial": page.partial,
            "stop": page.stop.as_str(),
            "hasMore": next_cursor.is_some(),
            "nextCursor": next_cursor,
            "scannedFiles": page.scanned_files,
            "tookMs": page.took_ms,
        }),
    )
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
