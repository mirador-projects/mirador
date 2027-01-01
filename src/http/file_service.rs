//! Per-file request pipeline: special queries, content negotiation and raw /
//! download serving.
//!
//! Split out of `routing.rs` so the browse side can serve archive entries and
//! directory links without depending on the top-level router; `routing.rs`
//! resolves the target and calls into this module, never the reverse.

use std::collections::HashMap;
use std::path::Path;
use std::time::SystemTime;

use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;

use crate::domain::archive;

use crate::http::content::{html_document, render_page, serve_file, serve_raw};
use crate::http::export_route::offline_package;
use crate::http::html_files::{FetchKind, fetch_kind};
use crate::http::mime::classify;
use crate::http::mime::{FileInfo, Kind};
use crate::http::page::error::error_page;
use crate::http::source::source_page;
use crate::http::state::AppState;
use crate::http::url::RequestRoot;

/// Rejects malformed paths with 400 before file or archive handling sees them.
pub(crate) async fn preflight_path(
    state: &AppState,
    root: Option<&RequestRoot>,
    rel: &str,
    is_head: bool,
) -> Option<Response> {
    if rel.contains('\0') || rel.contains('\\') {
        return Some(
            error_page(
                state,
                root,
                StatusCode::BAD_REQUEST,
                "地址格式不正确",
                is_head,
            )
            .await,
        );
    }
    None
}

/// Everything the per-file dispatch needs, bundled to keep helper signatures
/// small.
struct FileRequest<'a> {
    state: &'a AppState,
    root: &'a RequestRoot,
    path: &'a Path,
    rel: &'a str,
    info: FileInfo,
    size: u64,
    mtime: SystemTime,
    query: &'a HashMap<String, String>,
    is_head: bool,
}

impl FileRequest<'_> {
    async fn not_found(&self) -> Response {
        crate::http::error::file_not_found_page(self.state, Some(self.root), self.is_head).await
    }
}

/// `?__mirador=export` / `offline` entry points; `None` for every other file
/// request so the normal preview pipeline continues.
async fn handle_special_queries(req: &FileRequest<'_>) -> Option<Response> {
    let marker = req
        .query
        .get(crate::core::export_rules::query_internal_marker())?;
    match marker.as_str() {
        "export" => Some(if req.info.kind == Kind::Markdown {
            render_page(req.state, req.root, req.path, req.rel, req.is_head).await
        } else {
            req.not_found().await
        }),
        "offline" => Some(if req.info.kind != Kind::Markdown {
            req.not_found().await
        } else {
            offline_package(req.state, req.root, req.rel, req.query, req.is_head).await
        }),
        _ => None,
    }
}

async fn serve_by_kind(req: &FileRequest<'_>) -> Response {
    let state = req.state;
    let root = req.root;
    let (path, rel, info, size, is_head) = (req.path, req.rel, &req.info, req.size, req.is_head);
    let raw = req.query.get("raw").is_some_and(|value| value == "1");
    match info.kind {
        Kind::Markdown => {
            let oversized = state.max_preview() > 0 && size > state.max_preview();
            if raw || oversized {
                return source_page(state, root, path, rel, info, req.mtime, is_head).await;
            }
            render_page(state, root, path, rel, is_head).await
        }
        Kind::Html => {
            if raw {
                return source_page(state, root, path, rel, info, req.mtime, is_head).await;
            }
            // HTML/XHTML is served as the original bytes on the main origin:
            // no mirador shell, no forced charset, no CSP on the document.
            html_document(state, root, path, size, is_head).await
        }
        Kind::Text => source_page(state, root, path, rel, info, req.mtime, is_head).await,
        Kind::Binary => serve_file(state, root, path, info, size, false, is_head).await,
    }
}

/// The loading scene for a same-origin link that opens this file, or `None`
/// when the link's ordinary response is a direct download (or otherwise must
/// not opt into delayed loading). `archive_enterable` is false at the archive
/// depth limit, where an archive link is an ordinary file again.
pub(crate) async fn file_link_scene(path: &Path, archive_enterable: bool) -> Option<&'static str> {
    if archive_enterable && archive::types::ArchiveKind::detect(path).is_some() {
        return Some("extract");
    }
    let info = classify(path).await;
    match info.kind {
        Kind::Markdown | Kind::Text | Kind::Html => Some("preview"),
        Kind::Binary if browser_displays_mime(&info.mime) => Some("preview"),
        _ => None,
    }
}

fn browser_displays_mime(mime: &str) -> bool {
    mime == "application/pdf"
        || mime.starts_with("image/")
        || mime.starts_with("audio/")
        || mime.starts_with("video/")
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn handle_file(
    state: &AppState,
    root: &RequestRoot,
    path: &Path,
    rel: &str,
    size: u64,
    mtime: SystemTime,
    headers: &HeaderMap,
    query: &HashMap<String, String>,
    is_head: bool,
) -> Response {
    let info = classify(path).await;
    let req = FileRequest {
        state,
        root,
        path,
        rel,
        info,
        size,
        mtime,
        query,
        is_head,
    };
    let fetch = fetch_kind(headers, path);
    let explicit_download = query.get("download").map(|v| v == "1").unwrap_or(false);

    if let Some(response) = handle_special_queries(&req).await {
        return response;
    }

    // `--max-preview` limits documents, not the CSS/JS/images those documents
    // load. A 30 MB image inside a preview must still render, and a relative
    // stylesheet must arrive as CSS even if it is large.
    if !explicit_download && fetch == FetchKind::Subresource && req.info.kind != Kind::Html {
        return match req.info.kind {
            Kind::Binary => serve_file(state, root, path, &req.info, size, false, is_head).await,
            _ => serve_raw(state, root, path, &req.info, size, is_head).await,
        };
    }

    // 图片/音视频是浏览器原生媒体，服务端只流式发原字节，不渲染也不嗅探内容；
    // 预览岛与直接打开都按原字节返回。`--max-preview` 只限制需要服务端处理的
    // 文档/源码/文本，媒体下载始终走 `?download=1`。
    // 超过 --max-preview 不再强制下载：Markdown 直接显示轻量源码，文本/源码页
    // 切换轻量模式；只有显式 ?download=1 才返回附件。
    if explicit_download {
        return serve_file(state, root, path, &req.info, size, true, is_head).await;
    }

    serve_by_kind(&req).await
}
