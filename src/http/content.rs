use std::ffi::OsStr;
use std::path::Path;
use std::time::SystemTime;

use axum::body::Body;
use axum::http::StatusCode;
use axum::response::Response;
use tokio_util::io::ReaderStream;

use crate::core::encoding;
use crate::domain::render::render_markdown_mounted;

use crate::http::format::{format_mtime, format_size};
use crate::http::html_files as html_plugin;
use crate::http::mime::{FileInfo, Kind};
use crate::http::mime::{
    apply_charset, content_disposition, content_type_with_charset, raw_mime, read_prefix,
};
use crate::http::page::{Page, PageAction, PageHead, PageKind, PageMeta, html_page, page_crumbs};
use crate::http::respond::file_response;
use crate::http::security::SVG_SANDBOX_CSP;
use crate::http::state::AppState;
use crate::http::state::CacheEntry;
use crate::http::url::RequestRoot;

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
    if let Some(entry) = state.cached_markdown(&cache_key, mtime, size, rel) {
        return Ok(RenderedDoc {
            html: entry.html,
            encoding: entry.encoding,
            charset: entry.charset,
            lines: entry.lines,
        });
    }
    let bytes = match tokio::fs::read(path).await {
        Ok(bytes) => bytes,
        Err(_) => {
            return Err(crate::http::error::file_not_found_page(state, Some(root), is_head).await);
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
    let line_count = crate::http::format::physical_line_count(&decoded.text);
    let html = render_markdown_mounted(&decoded.text, rel, root.urls.mount_prefix());
    state.store_markdown(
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
    let export_stem = crate::core::export_rules::markdown_extension_stem(name).unwrap_or(name);
    let html_action = PageAction::button("export-html", "导出 HTML", "file-code")
        .class("export-action")
        .aria("导出 HTML")
        .data("export-max-bytes", state.export_max_bytes().to_string())
        .data("export-max-pages", state.export_max_pages().to_string())
        .data("export-max-depth", state.export_max_depth().to_string())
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

pub(crate) async fn render_page(
    state: &AppState,
    root: &RequestRoot,
    path: &Path,
    rel: &str,
    is_head: bool,
) -> Response {
    let metadata = match tokio::fs::metadata(path).await {
        Ok(meta) => meta,
        Err(_) => {
            return crate::http::error::file_not_found_page(state, Some(root), is_head).await;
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
            dir_empty: false,
            dir_has_files: false,
            topbar_title: Some(name.to_string()),
            gap_crumb,
            island_head,
        },
        is_head,
    )
    .await
}

pub(crate) async fn serve_file(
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

pub(crate) async fn serve_raw(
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
pub(crate) async fn streaming_charset(
    path: &Path,
    info: &FileInfo,
    size: u64,
) -> Option<&'static str> {
    if !matches!(info.kind, Kind::Text | Kind::Markdown) {
        return None;
    }
    let prefix = read_prefix(path, encoding::DETECT_WINDOW).await?;
    let truncated = (prefix.len() as u64) < size;
    if !truncated || prefix.iter().any(|byte| !byte.is_ascii()) {
        return encoding::detect_prefix(&prefix, true, truncated)
            .map(|detected| detected.charset());
    }
    // An ASCII-only prefix cannot reveal a later non-ASCII encoding: the
    // full-file detector samples around the first non-ASCII byte, so use the
    // same detection as the preview/source pages to keep download/raw charset
    // consistent with the page label and copy charset.
    let bytes = tokio::fs::read(path).await.ok()?;
    encoding::decode(&bytes, true).map(|decoded| decoded.detected.charset())
}

pub(crate) async fn html_document(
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
pub(crate) async fn stream_file(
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
            return crate::http::error::file_not_found_page(state, Some(root), is_head).await;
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
