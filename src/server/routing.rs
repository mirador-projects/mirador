use super::*;

pub(super) async fn handle(
    State(state): State<AppState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    handle_inner(state, method, uri, headers, query).await
}

pub(super) async fn handle_inner(
    state: AppState,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    query: HashMap<String, String>,
) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return error_page(
            &state,
            StatusCode::METHOD_NOT_ALLOWED,
            "这个操作暂时不支持",
            false,
        )
        .await;
    }
    let is_head = method == Method::HEAD;

    let raw_path = uri.path();
    let decoded = match percent_decode_str(raw_path).decode_utf8() {
        Ok(value) => value,
        Err(_) => {
            return error_page(&state, StatusCode::BAD_REQUEST, "地址格式不正确", is_head).await;
        }
    };
    let rel = decoded.trim_start_matches('/');
    if let Some(refused) = preflight_path(&state, rel, is_head).await {
        return refused;
    }

    if state.plugins.preview(PreviewKind::Archive)
        && let Some(request) = archive::detect(&state.root, rel).await
    {
        return handle_archive(&state, &request, raw_path, &uri, &query, &headers, is_head).await;
    }

    let target = match resolve_path(&state.root, rel).await {
        Ok(path) => path,
        Err(status) => {
            let message = if status == StatusCode::FORBIDDEN {
                "无法打开这个地址"
            } else {
                "这个文件不存在，或已被移动"
            };
            return error_page(&state, status, message, is_head).await;
        }
    };

    let metadata = match tokio::fs::metadata(&target).await {
        Ok(meta) => meta,
        Err(_) => {
            return error_page(
                &state,
                StatusCode::NOT_FOUND,
                "这个文件不存在，或已被移动",
                is_head,
            )
            .await;
        }
    };

    if metadata.is_dir() {
        if !raw_path.ends_with('/') {
            let location = directory_redirect_location(rel, uri.query());
            return redirect(&location);
        }
        if query.get("download").is_some_and(|value| value == "zip") {
            return directory_zip(&state, &target, rel, &query, is_head).await;
        }
        return list_dir(&state, &target, rel, is_head).await;
    }

    if !metadata.is_file() {
        return error_page(&state, StatusCode::NOT_FOUND, "这个文件无法预览", is_head).await;
    }

    // A file path ending in `/` (literal or encoded `%2f`) names a collection,
    // not the file. Python's static server and our archive entries both 404 it.
    if decoded.ends_with('/') {
        return error_page(
            &state,
            StatusCode::NOT_FOUND,
            "这个文件不存在，或已被移动",
            is_head,
        )
        .await;
    }

    handle_file(
        &state,
        &target,
        rel,
        metadata.len(),
        metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH),
        &headers,
        &uri,
        &query,
        is_head,
        None,
    )
    .await
}

/// Rejects malformed paths with 400 before file or archive handling sees them.
async fn preflight_path(state: &AppState, rel: &str, is_head: bool) -> Option<Response> {
    if rel.contains('\0') || rel.contains('\\') {
        return Some(error_page(state, StatusCode::BAD_REQUEST, "地址格式不正确", is_head).await);
    }
    None
}

/// Everything the per-file dispatch needs, bundled to keep helper signatures
/// small.
struct FileRequest<'a> {
    state: &'a AppState,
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
        error_page(
            self.state,
            StatusCode::NOT_FOUND,
            "这个文件不存在，或已被移动",
            self.is_head,
        )
        .await
    }
}

/// `?__mirador=export` / `offline` entry points; `None` for every other file
/// request so the normal preview pipeline continues.
async fn handle_special_queries(req: &FileRequest<'_>) -> Option<Response> {
    let marker = req.query.get("__mirador")?;
    let markdown_enabled = req.state.plugins.preview(PreviewKind::Markdown);
    match marker.as_str() {
        "export" => Some(
            if req.state.plugins.action(ActionKind::Export)
                && markdown_enabled
                && req.info.kind == Kind::Markdown
            {
                render_page(req.state, req.path, req.rel, req.is_head).await
            } else {
                req.not_found().await
            },
        ),
        "offline" => Some(
            if !req.state.plugins.action(ActionKind::Export)
                || !markdown_enabled
                || req.info.kind != Kind::Markdown
            {
                req.not_found().await
            } else {
                offline_package(req.state, req.rel, req.query, req.is_head).await
            },
        ),
        _ => None,
    }
}

async fn serve_by_kind(req: &FileRequest<'_>) -> Response {
    let state = req.state;
    let (path, rel, info, size, is_head) = (req.path, req.rel, &req.info, req.size, req.is_head);
    let source_enabled = state.plugins.preview(PreviewKind::Source);
    let markdown_enabled = state.plugins.preview(PreviewKind::Markdown);
    let html_enabled = state.plugins.preview(PreviewKind::Html);
    let raw = req.query.get("raw").is_some_and(|value| value == "1");
    match info.kind {
        Kind::Binary if !markdown_enabled && !source_enabled => {
            serve_file(state, path, info, size, false, is_head).await
        }
        Kind::Markdown if !markdown_enabled => serve_raw(state, path, info, size, is_head).await,
        Kind::Text if !source_enabled => {
            serve_plain_fallback(state, path, info, size, is_head).await
        }
        Kind::Html if raw && !source_enabled => {
            serve_plain_fallback(state, path, info, size, is_head).await
        }
        // With the HTML plugin disabled, HTML/XHTML stays an attachment on the
        // main origin instead of being inlined (PLG-02).
        Kind::Html if !html_enabled => serve_file(state, path, info, size, true, is_head).await,
        Kind::Markdown => {
            let oversized = state.max_preview > 0 && size > state.max_preview;
            if raw || oversized {
                if !source_enabled {
                    return serve_raw(state, path, info, size, is_head).await;
                }
                return source_page(state, path, rel, info, req.mtime, is_head).await;
            }
            render_page(state, path, rel, is_head).await
        }
        Kind::Html => {
            if raw {
                if !source_enabled {
                    return serve_plain_fallback(state, path, info, size, is_head).await;
                }
                return source_page(state, path, rel, info, req.mtime, is_head).await;
            }
            // HTML/XHTML is served as the original bytes on the main origin:
            // no mirador shell, no forced charset, no CSP on the document.
            html_document(state, path, size, is_head).await
        }
        Kind::Text => source_page(state, path, rel, info, req.mtime, is_head).await,
        Kind::Binary => serve_file(state, path, info, size, false, is_head).await,
    }
}

/// The loading scene for a same-origin link that opens this file, or `None`
/// when the link's ordinary response is a direct download (or otherwise must
/// not opt into delayed loading). `archive_enterable` is false at the archive
/// depth limit, where an archive link is an ordinary file again.
pub(super) async fn file_link_scene(
    state: &AppState,
    path: &Path,
    archive_enterable: bool,
) -> Option<&'static str> {
    if archive_enterable
        && state.plugins.preview(PreviewKind::Archive)
        && archive::ArchiveKind::detect(path).is_some()
    {
        return Some("extract");
    }
    let info = classify(path).await;
    let html_preview = state.plugins.preview(PreviewKind::Html);
    let markdown_preview = state.plugins.preview(PreviewKind::Markdown);
    match info.kind {
        // Without the Markdown previewer this response is raw text, not a
        // rendered page; leave it unmarked rather than guess a scene.
        Kind::Markdown if markdown_preview => Some("preview"),
        // Text keeps a readable text/plain fallback even without the source
        // previewer, so its link always opens a page.
        Kind::Text => Some("preview"),
        Kind::Html if html_preview => Some("preview"),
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
pub(super) async fn handle_file(
    state: &AppState,
    path: &Path,
    rel: &str,
    size: u64,
    mtime: SystemTime,
    headers: &HeaderMap,
    _uri: &Uri,
    query: &HashMap<String, String>,
    is_head: bool,
    _archive_access: Option<&archive_unlock::ArchiveAccess>,
) -> Response {
    let info = classify(path).await;
    let req = FileRequest {
        state,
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
            Kind::Binary => serve_file(state, path, &req.info, size, false, is_head).await,
            _ => serve_raw(state, path, &req.info, size, is_head).await,
        };
    }

    // 图片/音视频是浏览器原生媒体，服务端只流式发原字节，不渲染也不嗅探内容；
    // 预览岛与直接打开都按原字节返回。`--max-preview` 只限制需要服务端处理的
    // 文档/源码/文本，媒体下载始终走 `?download=1`。
    // 超过 --max-preview 不再强制下载：Markdown 直接显示轻量源码，文本/源码页
    // 切换轻量模式；只有显式 ?download=1 才返回附件。
    if explicit_download {
        return serve_file(state, path, &req.info, size, true, is_head).await;
    }

    serve_by_kind(&req).await
}
