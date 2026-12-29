use super::*;

#[derive(Deserialize)]
pub(super) struct FormatRequest {
    provider: String,
    #[serde(default)]
    filename: String,
    content: String,
}

pub(super) async fn format_source(
    State(state): State<AppState>,
    Query(query): Query<HashMap<String, String>>,
    request: Request,
) -> Response {
    if internal_marker(&query) != Some("format") {
        let method = request.method().clone();
        let uri = request.uri().clone();
        let headers = request.headers().clone();
        return handle(State(state), method, uri, headers, Query(query)).await;
    }
    if request.method() != Method::POST {
        return text_response(StatusCode::METHOD_NOT_ALLOWED, "这个操作暂时不支持");
    }
    let body = match axum::body::to_bytes(request.into_body(), 33 * 1024 * 1024).await {
        Ok(bytes) => bytes,
        Err(_) => return text_response(StatusCode::PAYLOAD_TOO_LARGE, "请求体过大"),
    };
    let request: FormatRequest = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(_) => return text_response(StatusCode::BAD_REQUEST, "请求格式不正确"),
    };
    let Some(provider) = state.plugins.provider_by_id(&request.provider).cloned() else {
        return text_response(StatusCode::BAD_REQUEST, "找不到对应的格式化器");
    };
    if !matches!(provider.engine, FormatEngine::System { .. }) {
        return text_response(StatusCode::BAD_REQUEST, "该格式化器在浏览器端运行");
    }
    let hard_limit = 32 * 1024 * 1024u64;
    let limit = if state.max_preview > 0 {
        state.max_preview.min(hard_limit)
    } else {
        hard_limit
    };
    if request.content.len() as u64 > limit {
        return text_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            "文件超过预览上限，无法格式化",
        );
    }
    match plugin::execute_format_provider(
        &state.plugins,
        &provider,
        &request.content,
        &request.filename,
    )
    .await
    {
        Ok(formatted) => text_response(StatusCode::OK, formatted),
        Err(error) => json_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            serde_json::json!({
                "kind": error.kind,
                "message": error.message,
                "hint": error.hint,
            }),
        ),
    }
}

/// Cached Markdown rendering plus the encoding metadata shown in the page head.
struct RenderedDoc {
    html: String,
    encoding: String,
    charset: String,
    lines: usize,
}

/// Render (or reuse) the cached Markdown HTML. The error variant carries the
/// page-level response for a missing file or a binary download.
async fn load_rendered_doc(
    state: &AppState,
    root: &RequestRoot,
    path: &Path,
    rel: &str,
    size: u64,
    mtime: SystemTime,
    is_head: bool,
) -> Result<RenderedDoc, Response> {
    let cache_key = (root.entry.name.as_str().to_string(), path.to_path_buf());
    let cached = {
        let cache = state.cache.lock().unwrap();
        cache
            .get(&cache_key)
            .filter(|entry| entry.mtime == mtime && entry.size == size && entry.rel == rel)
            .map(|entry| RenderedDoc {
                html: entry.html.clone(),
                encoding: entry.encoding.clone(),
                charset: entry.charset.clone(),
                lines: entry.lines,
            })
    };
    if let Some(cached) = cached {
        return Ok(cached);
    }
    let bytes = match tokio::fs::read(path).await {
        Ok(bytes) => bytes,
        Err(_) => {
            return Err(error_page(
                state,
                Some(root),
                StatusCode::NOT_FOUND,
                "这个文件不存在，或已被移动",
                is_head,
            )
            .await);
        }
    };
    let Some(decoded) = encoding::decode(&bytes, true) else {
        let info = FileInfo {
            kind: Kind::Binary,
            mime: "application/octet-stream".to_string(),
        };
        return Err(serve_file(state, root, path, &info, size, true, is_head).await);
    };
    let encoding_label = decoded.label();
    let charset = decoded.detected.charset().to_string();
    // Same counting rule as the source page so both views agree.
    let line_count = decoded.text.split('\n').count();
    let html = render_markdown_mounted(&decoded.text, rel, root.urls.mount_prefix());
    let mut cache = state.cache.lock().unwrap();
    if cache.len() > 128 {
        cache.clear();
    }
    cache.insert(
        cache_key,
        CacheEntry {
            mtime,
            size,
            rel: rel.to_string(),
            encoding: encoding_label.clone(),
            charset: charset.clone(),
            lines: line_count,
            html: html.clone(),
        },
    );
    Ok(RenderedDoc {
        html,
        encoding: encoding_label,
        charset,
        lines: line_count,
    })
}

/// Island head for a rendered document: type/encoding/line badges and the
/// copy/download/source/export actions.
fn doc_page_head(
    state: &AppState,
    root: &RequestRoot,
    rel: &str,
    name: &str,
    size: u64,
    mtime: SystemTime,
    doc: &RenderedDoc,
) -> PageHead {
    let page_url = root.urls.page(rel);
    let crumbs = page_crumbs(root, rel, PageKind::Doc);
    let lower_name = name.to_ascii_lowercase();
    let export_stem = if lower_name.ends_with(".markdown") {
        &name[..name.len() - ".markdown".len()]
    } else if lower_name.ends_with(".md") {
        &name[..name.len() - ".md".len()]
    } else {
        name
    };
    let html_action = PageAction::button("export-html", "导出 HTML", "file-code")
        .class("export-action")
        .aria("导出 HTML")
        .data("export-max-bytes", state.export_max_bytes.to_string())
        .data("export-max-pages", state.export_max_pages.to_string())
        .data("export-max-depth", state.export_max_depth.to_string())
        .data("export-follow-links", "1")
        .data(
            "export-offline-url",
            format!("{page_url}?__mirador=offline"),
        );
    let mut head = PageHead::new(&crumbs)
        .meta(PageMeta::with_icon("description", "Markdown").class("doc-kind"))
        .meta(PageMeta::with_icon("database", format_size(size)))
        .meta(
            PageMeta::with_icon("translate", doc.encoding.clone())
                .class("doc-encoding")
                .title(format!("检测编码：{}", doc.encoding)),
        )
        .meta(PageMeta::with_icon(
            "format_list_numbered",
            format!("{} 行", doc.lines),
        ))
        .meta(PageMeta::with_icon("schedule", format_mtime(mtime)))
        .action(PageAction::button("find-open", "搜索", "search").aria("在文件中搜索"))
        .action(
            PageAction::button("copy-file", "复制", "copy")
                .aria("复制全文")
                .data("charset", doc.charset.clone()),
        );
    head = head
        .action(PageAction::link(
            format!("{page_url}?download=1"),
            "下载",
            "download",
        ))
        .action(PageAction::link(format!("{page_url}?raw=1"), "源码", "code").loading("preview"))
        .action(
            PageAction::button("export-png", "导出图片", "image")
                .class("export-action")
                .aria("导出图片")
                .data("export-name", export_stem),
        )
        .action(
            PageAction::button("export-pdf", "导出 PDF", "print")
                .class("export-action")
                .aria("导出 PDF"),
        )
        .action(html_action)
        .island()
        .file_tools();
    head
}

pub(super) async fn render_page(
    state: &AppState,
    root: &RequestRoot,
    path: &Path,
    rel: &str,
    is_head: bool,
) -> Response {
    let metadata = match tokio::fs::metadata(path).await {
        Ok(meta) => meta,
        Err(_) => {
            return error_page(
                state,
                Some(root),
                StatusCode::NOT_FOUND,
                "这个文件不存在，或已被移动",
                is_head,
            )
            .await;
        }
    };
    let mtime = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
    let size = metadata.len();
    let doc = match load_rendered_doc(state, root, path, rel, size, mtime, is_head).await {
        Ok(doc) => doc,
        Err(response) => return response,
    };
    let name = path
        .file_name()
        .and_then(OsStr::to_str)
        .unwrap_or("Markdown");
    let head = doc_page_head(state, root, rel, name, size, mtime, &doc);
    let island_head = head.render_island_head();
    let gap_crumb = head.render_gap_crumb();
    let toc_inline = "<div class=\"toc-inline\" id=\"toc-slot\"><details class=\"toc\"><summary>本页目录</summary><nav class=\"toc-list\" aria-label=\"本页目录\"></nav></details></div>";
    let body = format!(
        "<article class=\"content-card doc-card\">{island_head}\
         {toc_inline}\
         <div class=\"doc-prose\"><article class=\"markdown-body\">{rendered}</article></div></article>",
        island_head = island_head.as_deref().unwrap_or_default(),
        toc_inline = toc_inline,
        rendered = doc.html
    );
    html_page(
        state,
        Some(root),
        StatusCode::OK,
        Page {
            title: name.to_string(),
            rel: rel.to_string(),
            kind: PageKind::Doc,
            body,
            archive_unlock: false,
            topbar_title: Some(name.to_string()),
            gap_crumb,
            island_head,
        },
        is_head,
    )
    .await
}

pub(super) async fn serve_file(
    state: &AppState,
    root: &RequestRoot,
    path: &Path,
    info: &FileInfo,
    size: u64,
    attachment: bool,
    is_head: bool,
) -> Response {
    let extra: &[(&'static str, &'static str)] = if info.mime == "image/svg+xml" {
        &[("Content-Security-Policy", SVG_SANDBOX_CSP)]
    } else {
        &[]
    };
    let charset = streaming_charset(path, info, size).await;
    let content_type = content_type_with_charset(info, charset);
    stream_file(
        state,
        root,
        path,
        &content_type,
        size,
        attachment,
        extra,
        is_head,
    )
    .await
}

pub(super) async fn serve_raw(
    state: &AppState,
    root: &RequestRoot,
    path: &Path,
    info: &FileInfo,
    size: u64,
    is_head: bool,
) -> Response {
    let mime = raw_mime(path, info);
    let charset = streaming_charset(path, info, size).await;
    let content_type = apply_charset(&mime, charset);
    stream_file(state, root, path, &content_type, size, false, &[], is_head).await
}

/// Inert `text/plain` fallback for text files (and `?raw=1` HTML) when the
/// source preview plugin is disabled: never inline HTML/XHTML raw bytes here.
pub(super) async fn streaming_charset(
    path: &Path,
    info: &FileInfo,
    size: u64,
) -> Option<&'static str> {
    if !matches!(info.kind, Kind::Text | Kind::Markdown) {
        return None;
    }
    let prefix = read_prefix(path, encoding::DETECT_WINDOW).await?;
    let truncated = (prefix.len() as u64) < size;
    encoding::detect_prefix(&prefix, true, truncated).map(|detected| detected.charset())
}

pub(super) async fn html_document(
    state: &AppState,
    root: &RequestRoot,
    path: &Path,
    size: u64,
    is_head: bool,
) -> Response {
    stream_file(
        state,
        root,
        path,
        html_plugin::html_mime(path),
        size,
        false,
        &[],
        is_head,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn stream_file(
    state: &AppState,
    root: &RequestRoot,
    path: &Path,
    content_type: &str,
    size: u64,
    attachment: bool,
    extra: &[(&'static str, &'static str)],
    is_head: bool,
) -> Response {
    let file = match tokio::fs::File::open(path).await {
        Ok(file) => file,
        Err(_) => {
            return error_page(
                state,
                Some(root),
                StatusCode::NOT_FOUND,
                "这个文件不存在，或已被移动",
                is_head,
            )
            .await;
        }
    };
    let name = path
        .file_name()
        .and_then(OsStr::to_str)
        .unwrap_or("download");
    let disposition = attachment.then(|| content_disposition(name));
    let body = if is_head {
        Body::empty()
    } else {
        Body::from_stream(ReaderStream::new(file))
    };
    file_response(content_type, size, disposition, extra, body)
}

pub(super) async fn offline_package(
    state: &AppState,
    root: &RequestRoot,
    rel: &str,
    query: &HashMap<String, String>,
    is_head: bool,
) -> Response {
    offline_package_with_source(state, root, rel, None, query, is_head).await
}

/// Build the offline package for one Markdown entry. `source` optionally
/// overrides the package root for virtual archive entries: the innermost
/// extraction tree root and the entry path relative to that tree. The token
/// still binds to the virtual `rel`, and the download name derives from it.
pub(super) async fn offline_package_with_source(
    state: &AppState,
    root: &RequestRoot,
    rel: &str,
    source: Option<(PathBuf, String)>,
    query: &HashMap<String, String>,
    is_head: bool,
) -> Response {
    let root_key = root.entry.name.as_str().to_string();
    if let Some(token) = query.get("token") {
        return serve_dir_zip_token(state, &root_key, rel, token, is_head).await;
    }
    if query.get("prepare").map(|value| value == "1") != Some(true) {
        return json_response(
            StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "缺少 prepare 参数" }),
        );
    }
    if is_head {
        return plain_error(StatusCode::METHOD_NOT_ALLOWED, "Method Not Allowed", true);
    }
    let (root, entry_rel) = match source {
        Some((root, entry_rel)) => (root, entry_rel),
        None => (root.path().to_path_buf(), rel.to_string()),
    };
    let style = query
        .get("style")
        .cloned()
        .unwrap_or_else(|| "xcode".to_string());
    let theme = query
        .get("theme")
        .cloned()
        .unwrap_or_else(|| crate::theme::export_default_theme().to_string());
    let palette = query
        .get("palette")
        .cloned()
        .unwrap_or_else(|| crate::theme::default_palette().to_string());
    let built = match tokio::task::spawn_blocking(move || {
        crate::offline::build_zip(&root, &entry_rel, &style, &theme, &palette)
    })
    .await
    {
        Ok(Ok(built)) => built,
        Ok(Err(error)) => {
            eprintln!("offline_package: 打包失败: {error}");
            return json_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "无法生成离线包，请稍后重试" }),
            );
        }
        Err(_) => {
            return json_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "无法生成离线包，请稍后重试" }),
            );
        }
    };
    let stem = rel
        .rsplit('/')
        .next()
        .unwrap_or("document")
        .trim_end_matches(".markdown")
        .trim_end_matches(".md");
    let name = format!("{stem}.zip");
    let size = built.size;
    let files = built.files;
    let Some(token) = state.store_zip_token(&root_key, rel, name.clone(), built.temp, size) else {
        return json_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            serde_json::json!({ "error": "离线包过大，无法导出" }),
        );
    };
    json_response(
        StatusCode::OK,
        serde_json::json!({ "token": token, "name": name, "size": size, "files": files }),
    )
}
