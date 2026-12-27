//! EXP-02: PNG/PDF export and print styles.

use super::support::*;

use axum::http::StatusCode;
use mirador::assets::app_css;
use mirador::server::app;

const EXPORT_TS: &str = include_str!("../../../../web/src/islands/export.ts");
const EMBED_TS: &str = include_str!("../../../../web/src/islands/export/embed.ts");
const RUN_TS: &str = include_str!("../../../../web/src/islands/export/run.ts");

#[test]
fn png_renderer_constants_scaling_and_error_copy_are_locked() {
    // Limits and timeouts.
    assert!(EMBED_TS.contains("export const MAX_SIDE = 16000;"));
    assert!(EMBED_TS.contains("export const MAX_AREA = 120_000_000;"));
    assert!(EMBED_TS.contains("export const MAX_SCALE = 2;"));
    assert!(EMBED_TS.contains("export const IMAGE_WAIT_MS = 3000;"));
    assert!(EMBED_TS.contains("export const EXPORT_FETCH_TIMEOUT_MS = 3000;"));

    // PNG is always rendered with light tokens and a white background while the
    // palette is the one currently selected in the page.
    assert!(EXPORT_TS.contains("renderCanvas(article, 'light', MAX_SCALE, progress)"));
    assert!(EXPORT_TS.contains("const paletteVars = paletteFor(theme, resolvedPalette());"));
    assert!(EXPORT_TS.contains("const background = theme === 'dark' ? '#111317' : '#ffffff';"));
    assert!(EXPORT_TS.contains("context.fillStyle = background;"));

    // 2x cap plus MAX_SIDE/MAX_AREA degradation and the hard failure below 1x.
    assert!(EXPORT_TS.contains("MAX_SIDE / width"));
    assert!(EXPORT_TS.contains("MAX_SIDE / height"));
    assert!(EXPORT_TS.contains("Math.sqrt(MAX_AREA / (width * height))"));
    assert!(EXPORT_TS.contains("const scale = Math.floor(limit * 2) / 2;"));
    assert!(EXPORT_TS.contains("if (!Number.isFinite(scale) || scale < 1)"));
    assert!(EXPORT_TS.contains("throw new Error('文档过长')"));
    assert!(RUN_TS.contains("error.message === '文档过长'"));
    assert!(RUN_TS.contains("'文档太长，请改用导出 PDF'"));
    assert!(RUN_TS.contains("'导出失败，请重试'"));

    // Image waiting is capped at IMAGE_WAIT_MS; loaded images are redrawn via a
    // canvas so the exported SVG never points back at server assets.
    assert!(EXPORT_TS.contains("const timeout = window.setTimeout(finish, IMAGE_WAIT_MS);"));
    assert!(EXPORT_TS.contains("img.addEventListener('error', finish);"));
    assert!(EXPORT_TS.contains("inlineImages(article, clone);"));
    assert!(EXPORT_TS.contains("context.drawImage(img, 0, 0);"));
    assert!(EXPORT_TS.contains("canvas.toDataURL('image/png')"));
    assert!(EXPORT_TS.contains("await document.fonts.ready;"));
    assert!(EXPORT_TS.contains("layoutMarkdownTables(article);"));
    assert!(EXPORT_TS.contains("expandTablesForImage(clone, width)"));
    assert!(EXPORT_TS.contains("new XMLSerializer().serializeToString(wrapper)"));
    assert!(EXPORT_TS.contains("canvas.toBlob(resolve, 'image/png')"));
    assert!(EXPORT_TS.contains("const url = URL.createObjectURL(blob);"));

    // Filename sanitising and the 500ms done lock.
    assert!(
        EXPORT_TS
            .contains(r#"const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();"#)
    );
    assert!(EXPORT_TS.contains("return cleaned || 'document';"));
    assert!(EXPORT_TS.contains("const DONE_MS = 500;"));
    assert!(EXPORT_TS.contains("target.classList.add('is-done')"));
    assert!(EXPORT_TS.contains("target.disabled = true;"));
    assert!(EXPORT_TS.contains("target.classList.remove('is-done')"));
    assert!(RUN_TS.contains("flashDone(pngButton!)"));
    assert!(RUN_TS.contains("window.print()"));
    assert!(RUN_TS.contains("document.getElementById('export-png')"));
}

#[test]
fn print_css_hides_shell_chrome_and_keeps_content_readable() {
    let css = app_css();
    // Forced light scheme and white page, even when the screen theme is dark.
    assert!(
        css.contains("@media print{html{color-scheme:light}"),
        "missing print color scheme"
    );
    assert!(css.contains("html,body{background:#fff!important;color:var(--fg)!important}"));
    assert!(
        css.contains(".loading-overlay{display:none!important}"),
        "loading overlay must not print"
    );
    // Shell chrome, navigation, TOC, media, code bars and overlays.
    assert!(css.contains(".topbar,.nav-panel,.nav-scrim,.page-head,.doc-head,.island-head,.gap-crumb,.find-panel,.toc-rail,.toc-inline,.media-viewer,.totop,.code-bar,.card-scrollbar{display:none!important}"));
    // Wide tables: fixed layout, wrapping anywhere, cells may shrink, no clipping.
    // The same print block lives in tables.css and is shared with single-file HTML.
    assert!(css.contains(
        ".markdown-body .table-scroll{overflow:visible!important;background:transparent!important}"
    ));
    assert!(css.contains(
        ".markdown-body table,.markdown-body .table-scroll>table{display:table!important;width:100%!important;min-width:0!important;max-width:100%!important;table-layout:fixed!important;overflow:visible!important;break-inside:auto}"
    ));
    assert!(css.contains(".markdown-body col{width:auto!important}"));
    assert!(css.contains(
        ".markdown-body th,.markdown-body td{width:auto!important;min-width:0!important;"
    ));
    assert!(css.contains("overflow-wrap:anywhere!important"));
    assert!(css.contains("word-break:break-word!important"));
    assert!(css.contains("min-width:0!important"));
    // Code blocks, quotes, images, rows and headings keep pagination sane.
    assert!(css.contains("pre,blockquote,table,img{break-inside:avoid}"));
    assert!(css.contains("tr,li{break-inside:avoid}"));
    assert!(css.contains("h1,h2,h3,h4,h5,h6{break-after:avoid}"));
    assert!(css.contains("@page{margin:16mm 14mm}"));
}

#[tokio::test]
async fn markup_exposes_print_targets_and_wide_table_for_pdf() {
    let root = fixture_root("EXP-02");
    let router = app(state(&root));
    let (status, _, html) = get_doc(&router, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    for target in [
        "class=\"topbar\"",
        "class=\"gap-crumb\"",
        "class=\"nav-panel\"",
        "class=\"toc-rail\"",
        "class=\"toc-inline\"",
        "class=\"island-head",
        "class=\"find-panel\"",
        "data-totop=\"1\"",
    ] {
        assert!(
            html.contains(target),
            "doc page must render print target {target}"
        );
    }
    assert!(
        html.contains("totop"),
        "totop island must be in the manifest"
    );
    // Print buttons exist as real buttons with labels.
    assert!(html.contains("type=\"button\" id=\"export-png\""));
    assert!(html.contains("type=\"button\" id=\"export-pdf\""));
    assert!(html.contains("type=\"button\" id=\"export-html\""));
    assert!(html.contains("aria-label=\"导出 PDF\""));
    // Content needed by print is complete in the markup: code, quote, image,
    // table with a long URL, so wrapping is not an artifact of truncation.
    assert!(html.contains("<blockquote"), "quote missing");
    assert!(html.contains("<pre"), "code block missing");
    assert!(
        html.contains("data:image/png") || html.contains("/pic.png"),
        "image missing"
    );
    assert!(html.contains("hello {name}"));

    let (status, _, jdbc) = get_doc(&router, "/jdbc-table.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(jdbc.contains("jdbc:postgresql://db-prod-01.internal.example.com:5432/orders_prod"));
    assert!(jdbc.contains("<th>JDBC URL</th>") || jdbc.contains(">JDBC URL</th>"));
    assert!(jdbc.contains("ApplicationName=orders-service"));

    // Search and error pages keep their content while the print CSS hides the
    // shell; verify the markup that print relies on exists on both pages.
    let (status, _, search) = get_doc(&router, "/search?__mirador=search&q=JDBC").await;
    assert_eq!(status, StatusCode::OK);
    assert!(search.contains("class=\"topbar\""));
    assert!(search.contains("class=\"page-head search-head\""));
    assert!(search.contains("result-head"));
    assert!(search.contains("jdbc-table.md"));

    let (status, _, error) = get_doc(&router, "/missing-export.md").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(error.contains("class=\"topbar\""));
    assert!(error.contains("class=\"content-card"));
    assert!(error.contains("<h1>页面不存在</h1>"));
    assert!(error.contains("返回首页"));

    // CJK + space filename is served and its export stem keeps spaces/CJK.
    let (status, _, named) = get_doc(&router, "/%E5%AF%BC%E5%87%BA%20%E7%AC%94%E8%AE%B0.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        named.contains("data-export-name=\"导出 笔记\""),
        "CJK export stem"
    );
    assert!(named.contains("id=\"export-png\""));
}
