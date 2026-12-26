//! MD-07: oversized Markdown falls back to a lightweight source page with
//! copy/download only; boundaries, chunking, encodings and search are covered.

use std::time::Duration;

use super::common::*;
use axum::http::Method;
use mirador::server::app;

fn sized_markdown(bytes: usize) -> String {
    assert!(bytes >= 12);
    let prefix = "# Exact\n\n";
    let mut text = String::from(prefix);
    text.push_str(&"x".repeat(bytes - prefix.len() - 1));
    text.push('\n');
    assert_eq!(text.len(), bytes);
    text
}

fn big_markdown(marker: &str) -> String {
    let mut text = String::from("# Big\n\n");
    for index in 0..60 {
        text.push_str(&format!("line {index:02} filler filler filler\n"));
    }
    text.push_str(marker);
    text.push('\n');
    text
}

#[tokio::test]
async fn oversized_markdown_uses_light_source_page() {
    let dir = temp_root();
    let root = dir.path();
    let big = big_markdown("BIG_END_MARKER");
    assert!(big.len() > 1024);
    write_text(root, "big.md", &big);
    let app = app(state(root, 1024));
    let lines = big.split('\n').count();

    let (status, headers, html) = get(&app, "/big.md").await;
    assert_eq!(status, 200);
    assert_eq!(header(&headers, "content-disposition"), "");
    assert!(
        html.contains("<title>big.md · 源码 · mirador</title>"),
        "{html}"
    );
    assert!(html.contains("data-page=\"source\""), "{html}");
    assert!(html.contains("data-source-lite=\"1\""), "{html}");
    assert_eq!(islands(&html), LITE_ISLANDS, "{html}");
    assert!(!html.contains("class=\"markdown-body\""), "{html}");
    assert!(
        !html.contains("id=\"toc-rail\"") && !html.contains("id=\"toc-slot\""),
        "{html}"
    );
    assert!(
        !html.contains("id=\"export-png\"") && !html.contains("export-action"),
        "{html}"
    );
    assert!(
        !html.contains("highlight.js") && !html.contains("highlight.css"),
        "{html}"
    );
    assert!(
        !html.contains("id=\"find-open\"") && !html.contains("id=\"find-panel\""),
        "{html}"
    );
    assert!(!html.contains("format-toggle"), "{html}");
    assert!(!html.contains("aria-label=\"预览\""), "{html}");
    assert!(
        !html.contains("id=\"L1\""),
        "light source has no line anchors: {html}"
    );

    // Full source text is still present, escaped, with a plain-number gutter.
    assert!(
        html.contains("<div class=\"source-wrap\" data-source-lite=\"1\">"),
        "{html}"
    );
    assert!(html.contains("<pre class=\"gutter\">1\n2\n"), "{html}");
    assert!(html.contains("# Big"), "{html}");
    assert!(html.contains("BIG_END_MARKER"), "{html}");
    assert!(html.contains("文件超过预览上限"), "{html}");
    assert!(html.contains("已改用轻量源码模式"), "{html}");

    // Only copy and download remain.
    assert_eq!(action_labels(&html), vec!["复制全文", "下载"], "{html}");
    assert!(html.contains("id=\"copy-file\""), "{html}");
    assert!(html.contains("href=\"/big.md?download=1\""), "{html}");
    let labels = meta_labels(&html);
    assert_eq!(labels[0], "Markdown", "{labels:?}");
    assert_eq!(labels[2], "UTF-8", "{labels:?}");
    assert_eq!(labels[3], format!("{lines} 行"), "{labels:?}");

    // `?raw=1` produces the same lightweight page, not a normal source page.
    let (status, _, raw) = get(&app, "/big.md?raw=1").await;
    assert_eq!(status, 200);
    assert!(raw.contains("data-source-lite=\"1\""), "{raw}");
    assert_eq!(islands(&raw), LITE_ISLANDS, "{raw}");
    assert!(raw.contains("BIG_END_MARKER"), "{raw}");
    assert!(!raw.contains("aria-label=\"预览\""), "{raw}");
}

#[tokio::test]
async fn max_preview_boundary_exact_renders_and_over_is_light() {
    let dir = temp_root();
    let root = dir.path();
    write_text(root, "exact.md", &sized_markdown(1024));
    write_text(root, "over.md", &sized_markdown(1025));
    let app = app(state(root, 1024));

    let (status, _, exact) = get(&app, "/exact.md").await;
    assert_eq!(status, 200);
    assert!(exact.contains("data-page=\"doc\""), "{exact}");
    assert!(exact.contains("class=\"markdown-body\""), "{exact}");
    assert!(!exact.contains("data-source-lite"), "{exact}");
    assert!(exact.contains("id=\"exact\""), "{exact}");

    let (status, _, over) = get(&app, "/over.md").await;
    assert_eq!(status, 200);
    assert!(over.contains("data-page=\"source\""), "{over}");
    assert!(over.contains("data-source-lite=\"1\""), "{over}");
    assert!(!over.contains("class=\"markdown-body\""), "{over}");
    assert!(!over.contains("id=\"exact\""), "{over}");
    // "exact" is in the raw source text, but not rendered as a heading.
    assert!(over.contains("# Exact"), "{over}");

    // At the limit, `?raw=1` is the normal source page (find, preview, highlight).
    let (_, _, raw_exact) = get(&app, "/exact.md?raw=1").await;
    assert!(raw_exact.contains("data-page=\"source\""), "{raw_exact}");
    assert!(!raw_exact.contains("data-source-lite"), "{raw_exact}");
    assert!(raw_exact.contains("id=\"find-open\""), "{raw_exact}");
    assert!(raw_exact.contains("aria-label=\"预览\""), "{raw_exact}");
    assert!(raw_exact.contains("highlight.js"), "{raw_exact}");
    assert_eq!(
        islands(&raw_exact),
        "appearance nav search islandhead more totop scrollbar filetools source minimap",
        "{raw_exact}"
    );
    // One byte over the limit makes the same request lightweight.
    let (_, _, raw_over) = get(&app, "/over.md?raw=1").await;
    assert!(raw_over.contains("data-source-lite=\"1\""), "{raw_over}");
    assert_eq!(islands(&raw_over), LITE_ISLANDS, "{raw_over}");
}

#[tokio::test]
async fn zero_max_preview_disables_the_limit() {
    let dir = temp_root();
    let root = dir.path();
    let big = big_markdown("ZERO_LIMIT_END");
    write_text(root, "big.md", &big);
    let app = app(state(root, 0));

    let (status, _, html) = get(&app, "/big.md").await;
    assert_eq!(status, 200);
    assert!(html.contains("data-page=\"doc\""), "{html}");
    assert!(html.contains("class=\"markdown-body\""), "{html}");
    assert!(html.contains("ZERO_LIMIT_END"), "{html}");
    assert!(!html.contains("data-source-lite"), "{html}");
    assert!(html.contains("id=\"toc-rail\""), "{html}");

    let (_, _, raw) = get(&app, "/big.md?raw=1").await;
    assert!(!raw.contains("data-source-lite"), "{raw}");
    assert!(raw.contains("source minimap"), "{raw}");
    assert!(raw.contains("highlight.js"), "{raw}");
}

#[tokio::test]
async fn download_keeps_bytes_and_raw_is_light() {
    let dir = temp_root();
    let root = dir.path();
    let big = big_markdown("DOWNLOAD_END");
    write_file(root, "big.md", big.as_bytes());
    let app = app(state(root, 1024));

    let (status, headers, body) = call(&app, Method::GET, "/big.md?download=1").await;
    assert_eq!(status, 200);
    assert!(
        header(&headers, "content-disposition").contains("attachment"),
        "{headers:?}"
    );
    assert!(
        header(&headers, "content-disposition").contains("big.md"),
        "{headers:?}"
    );
    assert_eq!(
        header(&headers, "content-type"),
        "text/markdown; charset=utf-8"
    );
    assert_eq!(body, big.as_bytes());

    let (status, headers, raw) = get(&app, "/big.md?raw=1").await;
    assert_eq!(status, 200);
    assert_eq!(header(&headers, "content-disposition"), "");
    assert!(raw.contains("data-source-lite=\"1\""), "{raw}");
    assert!(raw.contains("DOWNLOAD_END"), "{raw}");
}

#[tokio::test]
async fn light_source_chunking_requires_both_size_and_line_thresholds() {
    let dir = temp_root();
    let root = dir.path();

    // > 256 KB and > 500 lines: chunked lightweight source.
    let mut chunked = String::from("# Chunked\n");
    for index in 0..600 {
        chunked.push_str(&format!("line {index:03} {}\n", "x".repeat(430)));
    }
    chunked.push_str("CHUNK_END_MARKER\n");
    assert!(
        chunked.len() > 256 * 1024,
        "chunked fixture size {}",
        chunked.len()
    );
    let chunked_lines = chunked.split('\n').count();
    assert!(chunked_lines > 500);

    // > 256 KB but only a handful of lines: not chunked.
    let wide = format!("# Wide\n\n{}\nWIDE_END_MARKER\n", "x".repeat(270_000));
    assert!(wide.len() > 256 * 1024);
    assert!(wide.split('\n').count() <= 500);

    // > 500 lines but under 256 KB: not chunked.
    let mut tall = String::from("# Tall\n");
    for index in 0..700 {
        tall.push_str(&format!("line {index:03} {}\n", "y".repeat(80)));
    }
    tall.push_str("TALL_END_MARKER\n");
    assert!(tall.len() <= 256 * 1024, "tall fixture size {}", tall.len());
    assert!(tall.split('\n').count() > 500);

    // > 256 KB with exactly 500 split-lines (499 newline-terminated lines plus
    // the trailing empty segment): still not chunked (`> 500` is strict).
    let mut edge = String::from("# Edge\n");
    for index in 0..497 {
        edge.push_str(&format!("line {index:03} {}\n", "z".repeat(530)));
    }
    edge.push_str("EDGE_END_MARKER\n");
    assert!(edge.len() > 256 * 1024, "edge fixture size {}", edge.len());
    assert_eq!(edge.split('\n').count(), 500, "edge split lines");

    write_text(root, "chunked.md", &chunked);
    write_text(root, "wide.md", &wide);
    write_text(root, "tall.md", &tall);
    write_text(root, "edge.md", &edge);
    let app = app(state(root, 1024));

    let (_, _, chunked_html) = get(&app, "/chunked.md").await;
    assert!(
        chunked_html.contains("data-source-lite=\"1\""),
        "{chunked_html}"
    );
    assert!(
        chunked_html.contains("source-wrap source-chunked"),
        "{chunked_html}"
    );
    assert_eq!(
        chunked_html.matches("class=\"source-chunk\"").count(),
        2,
        "{chunked_html}"
    );
    assert!(
        chunked_html.contains("data-source-lines=\"603\""),
        "{chunked_html}"
    );
    assert!(
        chunked_html.contains("data-chunk-lines=\"500\""),
        "{chunked_html}"
    );
    assert!(
        chunked_html.contains("data-start=\"1\" data-rows=\"500\""),
        "{chunked_html}"
    );
    assert!(
        chunked_html.contains("data-start=\"501\" data-rows=\"103\""),
        "{chunked_html}"
    );
    assert!(chunked_html.contains("CHUNK_END_MARKER"), "{chunked_html}");
    assert!(!chunked_html.contains("id=\"L1\""), "{chunked_html}");
    assert_eq!(islands(&chunked_html), LITE_ISLANDS, "{chunked_html}");

    let (_, _, wide_html) = get(&app, "/wide.md").await;
    assert!(wide_html.contains("data-source-lite=\"1\""), "{wide_html}");
    assert!(!wide_html.contains("source-chunked"), "{wide_html}");
    assert!(!wide_html.contains("class=\"source-chunk\""), "{wide_html}");
    assert!(wide_html.contains("WIDE_END_MARKER"), "{wide_html}");

    let (_, _, tall_html) = get(&app, "/tall.md").await;
    assert!(tall_html.contains("data-source-lite=\"1\""), "{tall_html}");
    assert!(!tall_html.contains("source-chunked"), "{tall_html}");
    assert!(tall_html.contains("TALL_END_MARKER"), "{tall_html}");

    let (_, _, edge_html) = get(&app, "/edge.md").await;
    assert!(edge_html.contains("data-source-lite=\"1\""), "{edge_html}");
    assert!(!edge_html.contains("source-chunked"), "{edge_html}");
    assert!(edge_html.contains("EDGE_END_MARKER"), "{edge_html}");
}

#[tokio::test]
async fn html_renders_normally_while_its_source_page_is_light() {
    let dir = temp_root();
    let root = dir.path();
    let mut page = String::from("<!doctype html>\n<html><body><h1>Page</h1><p>");
    page.push_str(&"html content ".repeat(150));
    page.push_str("</p><p>HTML_END_MARKER</p></body></html>\n");
    assert!(page.len() > 1024);
    write_text(root, "page.html", &page);
    let app = app(state(root, 1024));

    let (status, headers, html) = get(&app, "/page.html").await;
    assert_eq!(status, 200);
    assert_eq!(header(&headers, "content-type"), "text/html");
    assert_eq!(header(&headers, "content-security-policy"), "");
    assert!(html.starts_with("<!doctype html>"), "{html}");
    assert!(html.contains("HTML_END_MARKER"), "{html}");
    assert!(!html.contains("data-source-lite"), "{html}");
    assert!(!html.contains("data-page="), "{html}");

    let (status, _, raw) = get(&app, "/page.html?raw=1").await;
    assert_eq!(status, 200);
    assert!(raw.contains("data-page=\"source\""), "{raw}");
    assert!(raw.contains("data-source-lite=\"1\""), "{raw}");
    assert_eq!(islands(&raw), LITE_ISLANDS, "{raw}");
    assert!(raw.contains("HTML_END_MARKER"), "{raw}");
    assert!(!raw.contains("highlight.js"), "{raw}");
    assert!(!raw.contains("id=\"find-open\""), "{raw}");
    // HTML keeps a preview action back to the raw top-level document.
    assert_eq!(
        action_labels(&raw),
        vec!["复制全文", "下载", "预览"],
        "{raw}"
    );
    assert!(raw.contains("href=\"/page.html?download=1\""), "{raw}");
    assert!(
        raw.contains("href=\"/page.html\" data-loading-scene=\"preview\""),
        "{raw}"
    );
}

#[tokio::test]
async fn media_is_not_limited_by_max_preview() {
    let dir = temp_root();
    let root = dir.path();
    let mut png = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
    png.extend(std::iter::repeat_n(0xABu8, 4096));
    write_file(root, "big.png", &png);
    let app = app(state(root, 1024));

    let (status, headers, body) = call(&app, Method::GET, "/big.png").await;
    assert_eq!(status, 200);
    assert_eq!(header(&headers, "content-type"), "image/png");
    assert_eq!(header(&headers, "content-disposition"), "");
    assert_eq!(body, png);

    let (status, headers, body) = call(&app, Method::GET, "/big.png?download=1").await;
    assert_eq!(status, 200);
    assert!(
        header(&headers, "content-disposition").contains("attachment"),
        "{headers:?}"
    );
    assert_eq!(body, png);
}

#[tokio::test]
async fn search_skips_oversized_markdown_content_but_keeps_name_hits() {
    let dir = temp_root();
    let root = dir.path();
    let mut big = String::from("# Big\n\nbigonlyneedle\n\n");
    for _ in 0..160 {
        big.push_str("filler filler filler filler filler\n");
    }
    assert!(big.len() > 1024);
    write_text(root, "big.md", &big);
    write_text(root, "normal.md", "# Normal\n\nsmallneedle line\n");
    let app = app(state(root, 1024));

    // Content scanning skips the oversized file entirely: no result at all.
    let (_, _, content_only) = get(&app, "/search?__mirador=search&q=bigonlyneedle").await;
    assert!(!content_only.contains("big.md"), "{content_only}");
    // Filename matching still finds it, but with no content hit rows.
    let (_, _, name_hit) = get(&app, "/search?__mirador=search&q=big").await;
    assert!(name_hit.contains("href=\"/big.md\""), "{name_hit}");
    assert!(!name_hit.contains("big.md#L"), "{name_hit}");
    // A normal document still links to its rendered line.
    let (_, _, normal) = get(&app, "/search?__mirador=search&q=smallneedle").await;
    assert!(normal.contains("href=\"/normal.md#L3\""), "{normal}");
}

#[tokio::test]
async fn oversized_markdown_encoding_label_and_download_bytes() {
    let dir = temp_root();
    let root = dir.path();
    let text = format!(
        "# 中文标题\n\n{}\nUTF16_END_MARKER\n",
        "中文内容 filler\n".repeat(80)
    );
    let mut bytes = vec![0xFF, 0xFE];
    for unit in text.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    assert!(bytes.len() > 1024);
    write_file(root, "utf16big.md", &bytes);
    let app = app(state(root, 1024));

    let (status, _, html) = get(&app, "/utf16big.md").await;
    assert_eq!(status, 200);
    assert!(html.contains("data-source-lite=\"1\""), "{html}");
    assert!(html.contains("中文标题"), "{html}");
    assert!(html.contains("UTF16_END_MARKER"), "{html}");
    let labels = meta_labels(&html);
    assert_eq!(labels[2], "UTF-16LE BOM", "{labels:?}");
    assert!(html.contains("data-charset=\"UTF-16LE\""), "{html}");

    let (status, headers, body) = call(&app, Method::GET, "/utf16big.md?download=1").await;
    assert_eq!(status, 200);
    assert!(
        header(&headers, "content-disposition").contains("attachment"),
        "{headers:?}"
    );
    let content_type = header(&headers, "content-type");
    assert!(content_type.starts_with("text/markdown"), "{content_type}");
    assert!(
        content_type
            .to_ascii_lowercase()
            .contains("charset=utf-16le"),
        "{content_type}"
    );
    assert_eq!(body, bytes);
}

#[tokio::test]
async fn light_source_is_not_stale_after_content_changes() {
    let dir = temp_root();
    let root = dir.path();
    let old = big_markdown("OLD_MARKER");
    let new = big_markdown("NEW_MARKER");
    assert_eq!(old.len(), new.len());
    let path = root.join("big.md");
    write_file(root, "big.md", old.as_bytes());
    let app = app(state(root, 1024));
    let mtime = modified(&path);

    let (_, _, first) = get(&app, "/big.md").await;
    assert!(first.contains("OLD_MARKER"), "{first}");
    assert!(!first.contains("NEW_MARKER"), "{first}");

    // Same size and restored mtime would still hit the Markdown render cache;
    // the lightweight source page reads the file directly and must show the edit.
    write_file(root, "big.md", new.as_bytes());
    set_modified(&path, mtime);
    let (_, _, second) = get(&app, "/big.md").await;
    assert!(second.contains("NEW_MARKER"), "{second}");
    assert!(!second.contains("OLD_MARKER"), "{second}");

    // A normal rendered document with a newer mtime refreshes as well.
    write_file(root, "small.md", b"# Small\n\nfirst\n");
    let (_, _, rendered) = get(&app, "/small.md").await;
    assert!(rendered.contains("id=\"small\""), "{rendered}");
    write_file(root, "small.md", b"# Small\n\nsecond\n");
    set_modified(&root.join("small.md"), mtime + Duration::from_secs(2));
    let (_, _, refreshed) = get(&app, "/small.md").await;
    assert!(refreshed.contains("second"), "{refreshed}");
}
