//! Source page subdomain: line-number/gutter markup, chunked source output,
//! source-page head metadata, and language labels.
//!
//! Moved out of `server.rs` as part of #172 (source subdomain). Behaviour,
//! markup and labels are unchanged.

use std::ffi::OsStr;
use std::fmt::Write as _;
use std::path::Path;
use std::time::SystemTime;

use axum::http::StatusCode;
use axum::response::Response;

use crate::core::encoding;
use crate::core::html_escape::{escape_html, escape_html_into};
use crate::domain::plugin::types::{FormatEngine, FormatProvider};

use crate::http::content::serve_file;
use crate::http::format::{format_mtime, format_size};
use crate::http::mime::{FileInfo, Kind};
use crate::http::page::{Page, PageAction, PageHead, PageKind, PageMeta, html_page, page_crumbs};
use crate::http::state::AppState;
use crate::http::url::RequestRoot;

/// Lines longer than this enable the source island's soft-wrap mode so the
/// browser never has to lay out a multi-million-pixel line box.
const SOFT_WRAP_LINE_CHARS: usize = 4096;

/// Chunked source layout consumes the shared highlight threshold from the
/// cross-layer export rules contract.
const SOURCE_CHUNK_LINES: usize = 500;

fn chunked_source_threshold() -> u64 {
    crate::core::export_rules::highlight_skip_chars() as u64
}

fn source_lines(text: &str, limit: usize) -> (String, String, usize) {
    let text = text.strip_suffix('\n').unwrap_or(text);
    let mut gutter = String::new();
    let mut code = String::new();
    let mut shown = 0usize;
    for (index, line) in text.split('\n').enumerate() {
        if index >= limit {
            break;
        }
        let number = index + 1;
        let _ = write!(
            gutter,
            "<a id=\"L{number}\" href=\"#L{number}\">{number}</a>"
        );
        escape_html_into(&mut code, line);
        code.push('\n');
        shown = number;
    }
    (gutter, code, shown)
}

/// 轻量源码模式：行号只是纯文本，不生成 #L 锚点，也不交给 source 岛增强。
fn source_lines_plain(text: &str) -> (String, String, usize) {
    let text = text.strip_suffix('\n').unwrap_or(text);
    let mut gutter = String::new();
    let mut code = String::new();
    let mut shown = 0usize;
    for (index, line) in text.split('\n').enumerate() {
        if index > 0 {
            gutter.push('\n');
        }
        let number = index + 1;
        let _ = write!(gutter, "{number}");
        escape_html_into(&mut code, line);
        code.push('\n');
        shown = number;
    }
    (gutter, code, shown)
}

/// Render the whole source as fixed-height chunks. The server never truncates:
/// offscreen chunks are skipped by the browser through `content-visibility`.
fn source_chunked(text: &str, chunk_lines: usize, code_class: &str) -> (String, usize) {
    let mut out = String::with_capacity(text.len() + text.len() / 8 + 4096);
    let text = text.strip_suffix('\n').unwrap_or(text);
    let mut lines = text.split('\n');
    let mut number = 0usize;
    loop {
        let start = number + 1;
        let mut gutter = String::with_capacity(chunk_lines * 8);
        let mut code = String::with_capacity(chunk_lines * 48);
        let mut rows = 0usize;
        while rows < chunk_lines {
            let Some(line) = lines.next() else {
                break;
            };
            number += 1;
            rows += 1;
            if rows > 1 {
                gutter.push('\n');
            }
            let _ = write!(gutter, "{number}");
            escape_html_into(&mut code, line);
            code.push('\n');
        }
        if rows == 0 {
            break;
        }
        let _ = write!(
            out,
            "<section class=\"source-chunk\" data-start=\"{start}\" data-rows=\"{rows}\" \
             style=\"--rows:{rows}\">\
             <pre class=\"gutter\">{gutter}</pre>\
             <pre class=\"code\"><code{code_class}>{code}</code></pre></section>"
        );
    }
    (out, number)
}

/// Preview target for HTML source pages: always the same-origin document.
fn source_preview_href(info: &FileInfo, root: &RequestRoot, rel: &str) -> Option<String> {
    if info.kind != Kind::Html {
        return None;
    }
    Some(root.urls.page(rel))
}

/// One-line notice shown when the file exceeds `--max-preview`.
fn source_lite_notice(size: usize, source_lite: bool) -> String {
    if !source_lite {
        return String::new();
    }
    let message = format!(
        "文件超过预览上限（{}），已改用轻量源码模式：关闭语法高亮、缩略图、页内搜索和行锚点。",
        format_size(size as u64)
    );
    format!(
        "<p class=\"source-note source-notice source-lite-notice\">{}</p>",
        escape_html(&message)
    )
}

/// Inputs for the source page island head.
struct SourceHeadInputs<'a> {
    root: &'a RequestRoot,
    path: &'a Path,
    rel: &'a str,
    info: &'a FileInfo,
    mtime: SystemTime,
    encoding_label: &'a str,
    charset: &'a str,
    line_count: usize,
    source_lite: bool,
    format_provider: bool,
    preview_href: Option<&'a str>,
    size: u64,
}

fn source_page_head(input: SourceHeadInputs<'_>) -> PageHead {
    let crumbs = page_crumbs(input.root, input.rel, PageKind::Source);
    let kind_label = source_language_label(input.path);
    let mtime_label = format_mtime(input.mtime);
    let mut head = PageHead::new(&crumbs)
        .meta(
            PageMeta::with_icon(
                if input.info.kind == Kind::Markdown {
                    "description"
                } else {
                    "code"
                },
                kind_label,
            )
            .class("source-kind"),
        )
        .meta(PageMeta::with_icon("database", format_size(input.size)))
        .meta(
            PageMeta::with_icon("translate", input.encoding_label.to_string())
                .class("source-encoding")
                .title(format!("检测编码：{}", input.encoding_label)),
        )
        .meta(PageMeta::with_icon(
            "format_list_numbered",
            format!("{} 行", input.line_count),
        ))
        .meta(PageMeta::with_icon("schedule", mtime_label.clone()));
    // Order: search, copy, then the remaining actions. Source pages keep the
    // ?download=1 route but do not render a download action.
    if !input.source_lite {
        head = head.action(PageAction::button("find-open", "搜索", "search").aria("在文件中搜索"));
    }
    if input.format_provider {
        head = head.action(
            PageAction::button("format-toggle", "格式化", "format_align_left")
                .aria("临时格式化代码"),
        );
    }
    head = head.action(
        PageAction::button("copy-file", "复制", "copy")
            .aria("复制全文")
            .data("charset", input.charset.to_string()),
    );
    if input.source_lite {
        head = head.action(PageAction::link(
            format!("{}?download=1", input.root.urls.page(input.rel)),
            "下载",
            "download",
        ));
    }
    if input.info.kind == Kind::Markdown {
        if !input.source_lite {
            head = head.action(
                PageAction::link(input.root.urls.page(input.rel), "预览", "book")
                    .loading("preview"),
            );
        }
    } else if !input.source_lite
        && let Some(href) = input.preview_href
    {
        head = head.action(PageAction::link(href, "预览", "book").loading("preview"));
    }
    head = head.island().file_tools();
    if input.source_lite {
        head = head.no_find();
    }
    head
}

/// Source body markup: chunked, lightweight or fully highlighted.
struct SourceView<'a> {
    text: &'a str,
    source_lite: bool,
    chunked_mode: bool,
    total_lines: usize,
    code_class: &'a str,
    lite_attr: &'a str,
    format_attr: &'a str,
    soft_wrap_attr: &'a str,
    size: usize,
}

impl SourceView<'_> {
    fn markup(&self) -> (String, usize) {
        if self.chunked_mode {
            let (chunks, total) = source_chunked(self.text, SOURCE_CHUNK_LINES, self.code_class);
            let gutter_digits = self.total_lines.to_string().len();
            (
                format!(
                    "<div class=\"source-wrap source-chunked\" style=\"--gutter-width: calc(26px + {gutter_digits}ch)\"{lite_attr}{format_attr}{soft_wrap_attr} data-source-lines=\"{total}\" \
                     data-chunk-lines=\"{chunk_lines}\">{chunks}</div>\
                     <p class=\"source-note\">文件较大（{size} · {total} 行），已分块加载完整内容。</p>",
                    total = total,
                    chunk_lines = SOURCE_CHUNK_LINES,
                    chunks = chunks,
                    size = format_size(self.size as u64),
                    lite_attr = self.lite_attr,
                    format_attr = self.format_attr,
                    soft_wrap_attr = self.soft_wrap_attr
                ),
                total,
            )
        } else if self.source_lite {
            let (gutter, code, shown) = source_lines_plain(self.text);
            (
                format!(
                    "<div class=\"source-wrap\"{lite_attr}{soft_wrap_attr}><div class=\"source\">\
                     <pre class=\"gutter\">{gutter}</pre>\
                     <pre class=\"code\"><code>{code}</code></pre></div></div>",
                    gutter = gutter,
                    code = code,
                    lite_attr = self.lite_attr,
                    soft_wrap_attr = self.soft_wrap_attr
                ),
                shown,
            )
        } else {
            let (gutter, code, shown) = source_lines(self.text, usize::MAX);
            (
                format!(
                    "<div class=\"source-wrap\"{format_attr}{soft_wrap_attr}><div class=\"source\">\
                     <pre class=\"gutter\">{gutter}</pre>\
                     <pre class=\"code\"><code{code_class}>{code}</code></pre></div></div>",
                    gutter = gutter,
                    code_class = self.code_class,
                    code = code,
                    format_attr = self.format_attr,
                    soft_wrap_attr = self.soft_wrap_attr
                ),
                shown,
            )
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn source_page(
    state: &AppState,
    root: &RequestRoot,
    path: &Path,
    rel: &str,
    info: &FileInfo,
    mtime: SystemTime,
    is_head: bool,
) -> Response {
    let bytes = match tokio::fs::read(path).await {
        Ok(bytes) => bytes,
        Err(_) => {
            return crate::http::error::file_not_found_page(state, Some(root), is_head).await;
        }
    };
    let size = bytes.len();
    let Some(decoded) = encoding::decode(&bytes, true) else {
        let binary = FileInfo {
            kind: Kind::Binary,
            mime: "application/octet-stream".to_string(),
        };
        return serve_file(state, root, path, &binary, size as u64, true, is_head).await;
    };
    let encoding_label = decoded.label();
    let charset = decoded.detected.charset().to_string();
    let text = decoded.text;
    let source_lite = state.max_preview() > 0 && size as u64 > state.max_preview();
    // Chunking exists for very long files; a large file with only a handful of
    // lines (for example a minified bundle) fits in one block and should not
    // show the "large file" note.
    let total_lines = crate::http::format::physical_line_count(&text);
    let chunked_mode = size as u64 > chunked_source_threshold() && total_lines > SOURCE_CHUNK_LINES;
    let name = path.file_name().and_then(OsStr::to_str).unwrap_or("文件");
    let preview_href = source_preview_href(info, root, rel);
    let code_class = if source_lite {
        String::new()
    } else {
        highlight_language(path)
            .map(|lang| format!(" class=\"language-{lang}\""))
            .unwrap_or_default()
    };
    let lite_attr = if source_lite {
        " data-source-lite=\"1\""
    } else {
        ""
    };
    let format_providers = if source_lite {
        Vec::new()
    } else {
        state.plugins().format_providers(path)
    };
    // Only providers whose family is known (contract families) are exposed;
    // unknown/generic formatter languages stay hidden.
    let format_candidates = if source_lite {
        Vec::new()
    } else {
        exposed_format_candidates(path, &format_providers)
    };
    let format_provider = !format_candidates.is_empty();
    // Sources without a usable provider show neither the format action nor a
    // "missing formatter" notice (#221); the support matrix lives in the docs.
    let format_attr = if source_lite {
        String::new()
    } else {
        format_attrs(path, &format_candidates)
    };
    // A single very long source line can exceed Chromium's maximum layout
    // width and paint nothing. Enable soft wrapping only for those files, and
    // let the source island re-wrap highlighted lines with aligned gutters.
    let soft_wrap = !source_lite
        && text
            .split('\n')
            .any(|line| line.chars().count() > SOFT_WRAP_LINE_CHARS);
    let soft_wrap_attr = if soft_wrap {
        " data-soft-wrap=\"1\""
    } else {
        ""
    };
    let view = SourceView {
        text: &text,
        source_lite,
        chunked_mode,
        total_lines,
        code_class: &code_class,
        lite_attr,
        format_attr: &format_attr,
        soft_wrap_attr,
        size,
    };
    let (source_markup, line_count) = view.markup();
    let lite_notice = source_lite_notice(size, source_lite);
    let head = source_page_head(SourceHeadInputs {
        root,
        path,
        rel,
        info,
        mtime,
        encoding_label: &encoding_label,
        charset: &charset,
        line_count,
        source_lite,
        format_provider,
        preview_href: preview_href.as_deref(),
        size: size as u64,
    });
    let island_head = head.render_island_head();
    let gap_crumb = head.render_gap_crumb();
    let body = format!(
        "<div class=\"content-card\">{island_head}{lite_notice}{source_markup}</div>",
        island_head = island_head.as_deref().unwrap_or_default(),
        lite_notice = lite_notice,
        source_markup = source_markup
    );
    html_page(
        state,
        Some(root),
        StatusCode::OK,
        Page {
            title: format!("{name} · 源码"),
            rel: rel.to_string(),
            kind: PageKind::Source,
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

pub(crate) fn source_language_label(path: &Path) -> String {
    crate::core::file_types::label_for_path(path)
        .unwrap_or("文本")
        .to_string()
}

fn highlight_language(path: &Path) -> Option<&'static str> {
    crate::core::file_types::highlight_for_path(path)
}

/// One formatted-provider candidate exposed on the source page.
struct ExposedFormatCandidate<'a> {
    provider: &'a FormatProvider,
    language: String,
    worker: String,
    engine: &'static str,
    family: &'static str,
}

fn exposed_format_candidates<'a>(
    path: &Path,
    providers: &[&'a FormatProvider],
) -> Vec<ExposedFormatCandidate<'a>> {
    let file_name = path
        .file_name()
        .and_then(OsStr::to_str)
        .unwrap_or("source.txt");
    let extension = path
        .extension()
        .and_then(OsStr::to_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    let mut out = Vec::new();
    for candidate in providers {
        let (language, worker, engine) = match &candidate.engine {
            FormatEngine::Prettier { parser, worker } => {
                (parser.clone(), (*worker).to_string(), "prettier")
            }
            FormatEngine::System { .. } => (extension.clone(), "system".to_string(), "system"),
        };
        let family = match &candidate.engine {
            FormatEngine::Prettier { parser, .. } => {
                crate::core::format_family::family_for_parser(parser)
            }
            FormatEngine::System { .. } => None,
        }
        .or_else(|| crate::core::format_family::family_for_extension(&extension))
        .or_else(|| crate::core::format_family::family_for_file_name(file_name));
        let Some(family) = family else {
            continue;
        };
        out.push(ExposedFormatCandidate {
            provider: candidate,
            language,
            worker,
            engine,
            family,
        });
    }
    out
}

/// Build the source container's format-provider attributes. Source types with
/// no exposed provider stay silent: the page renders neither the format action
/// nor a "missing formatter" notice (#221).
fn format_attrs(path: &Path, candidates: &[ExposedFormatCandidate<'_>]) -> String {
    let Some(provider) = candidates.first() else {
        return String::new();
    };
    let file_name = path
        .file_name()
        .and_then(OsStr::to_str)
        .unwrap_or("source.txt");
    let payload = candidates
        .iter()
        .map(|candidate| {
            serde_json::json!({
                "provider": candidate.provider.id,
                "engine": candidate.engine,
                "worker": candidate.worker,
                "language": candidate.language,
                "family": candidate.family,
                "filename": file_name,
            })
        })
        .collect::<Vec<_>>();
    let payload = serde_json::to_string(&payload).unwrap_or_default();
    format!(
        " data-format-provider=\"{}\" data-format-engine=\"{}\" data-format-worker=\"{}\" data-format-language=\"{}\" data-format-family=\"{}\" data-format-filename=\"{}\" data-format-candidates=\"{}\"",
        escape_html(&provider.provider.id),
        provider.engine,
        escape_html(&provider.worker),
        escape_html(&provider.language),
        escape_html(provider.family),
        escape_html(file_name),
        escape_html(&payload)
    )
}
