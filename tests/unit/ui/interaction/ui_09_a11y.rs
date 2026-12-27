//! UI-09: accessibility markup, keyboard affordances, reduced motion and print CSS.

use axum::Router;
use axum::body::Body;
use axum::body::to_bytes;
use axum::http::Method;
use axum::http::Request;
use axum::http::StatusCode;
use mirador::assets::app_css;
use mirador::server::{AppState, app};
use tower::ServiceExt;

fn fixture_root(id: &str) -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/ui/interaction")
        .join(id)
        .join("root")
}

fn state(root: &std::path::Path) -> AppState {
    AppState::new(std::fs::canonicalize(root).unwrap(), 20 * 1024 * 1024)
}

async fn get(app: Router, uri: &str) -> (StatusCode, String) {
    let request = Request::builder()
        .method(Method::GET)
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let body = to_bytes(response.into_body(), 20_000_000).await.unwrap();
    (status, String::from_utf8_lossy(&body).into_owned())
}

#[test]
fn css_contract_for_focus_ring_reduced_motion_and_print() {
    let css = app_css();
    for needle in [
        ":focus-visible{outline:2px solid var(--md-sys-color-focus-ring);outline-offset:2px}",
        ".icon-btn:focus-visible{outline:2px solid var(--md-sys-color-focus-ring);outline-offset:-2px}",
        ".action:focus-visible{outline:2px solid var(--md-sys-color-focus-ring);outline-offset:-2px}",
        "@media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important;scroll-behavior:auto!important}.md-ripple{display:none}}",
        "body[data-has-toc=\"1\"] .shell.has-toc:not(.no-toc) .toc-island{animation:none}",
        "@media(prefers-reduced-motion:reduce){.loading-overlay,.loading-overlay *{animation:none!important;transition:none!important}",
        "@media(prefers-reduced-motion:reduce){.media-viewer::backdrop,.media-viewer.is-closing::backdrop{animation:none}}",
        "@media print{html{color-scheme:light}html,body{background:#fff!important;color:var(--fg)!important}",
        ".topbar,.nav-panel,.nav-scrim,.page-head,.doc-head,.island-head,.gap-crumb,.find-panel,.toc-rail,.toc-inline,.media-viewer,.totop,.code-bar,.card-scrollbar{display:none!important}",
        ".toc-rail,.toc-island,.toc-inline,.media-viewer,.totop,.code-bar,.card-scrollbar{display:none!important}",
        ".markdown-body .table-scroll{overflow:visible!important;background:transparent!important}",
        ".markdown-body table,.markdown-body .table-scroll>table{display:table!important;width:100%!important;min-width:0!important;max-width:100%!important;table-layout:fixed!important;overflow:visible!important;break-inside:auto}",
        ".markdown-body col{width:auto!important}",
        ".markdown-body th,.markdown-body td{width:auto!important;min-width:0!important;border:0!important;border-bottom:1px solid #cac4d0!important;",
        "table-layout:fixed!important",
        "overflow-wrap:anywhere!important",
        "word-break:break-word!important",
        "html,body{height:auto;overflow:visible}",
        ".content-card{height:auto;overflow:visible}",
        "@media print{.loading-overlay{display:none!important}}",
    ] {
        assert!(css.contains(needle), "missing UI-09 CSS contract: {needle}");
    }
    assert!(
        css.contains("@media print{html{color-scheme:light}"),
        "print must force the light color scheme"
    );
}

#[tokio::test]
async fn document_markup_exposes_accessible_names_live_regions_and_toc_semantics() {
    let app = app(state(&fixture_root("UI-09")));
    let (status, html) = get(app, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("<html lang=\"zh-CN\""), "{html}");
    assert!(
        html.contains("id=\"nav-toggle\" type=\"button\" aria-label=\"打开全站导航\""),
        "{html}"
    );
    assert!(
        html.contains("id=\"appearance-toggle\" type=\"button\" aria-label=\"外观：Material 3，"),
        "{html}"
    );
    assert!(
        html.contains("aria-expanded=\"false\" aria-controls=\"appearance-pop\""),
        "{html}"
    );
    assert!(
        html.contains("role=\"radiogroup\" aria-labelledby=\"appearance-theme-label\""),
        "{html}"
    );
    // Topbar search is removed from the markup; the in-file find controls stay.
    for gone in [
        "id=\"search-open\"",
        "id=\"search-input\"",
        "id=\"search-pop\"",
        "id=\"search-form\"",
        "aria-label=\"全局搜索\"",
    ] {
        assert!(
            !html.contains(gone),
            "removed control {gone} still present: {html}"
        );
    }
    assert!(html.contains("id=\"find-open\""), "{html}");
    assert!(html.contains("aria-label=\"在文件中搜索\""), "{html}");
    assert!(
        html.contains("id=\"find-count\" role=\"status\" aria-live=\"polite\">0/0</span>"),
        "find counter is a polite status region: {html}"
    );
    assert!(
        html.contains(
            "class=\"find-panel\" id=\"find-panel\" role=\"search\" aria-label=\"在文件中查找\" hidden"
        ),
        "{html}"
    );
    assert!(html.contains("id=\"copy-file\""), "{html}");
    assert!(html.contains("aria-label=\"复制全文\""), "{html}");
    assert!(html.contains("id=\"export-pdf\""), "{html}");
    assert!(html.contains("aria-label=\"导出 PDF\""), "{html}");
    assert!(
        html.contains("id=\"appearance-status\" role=\"status\" aria-live=\"polite\""),
        "theme status live region: {html}"
    );
    assert!(
        html.contains("<aside class=\"toc-rail\" id=\"toc-rail\" aria-label=\"本页目录\"></aside>"),
        "{html}"
    );
    assert!(html.contains("<div class=\"toc-inline\" id=\"toc-slot\"><details class=\"toc\"><summary>本页目录</summary>"), "{html}");
    assert!(
        html.contains("<nav class=\"crumbs\" aria-label=\"面包屑\">"),
        "{html}"
    );

    // Decorative icon glyphs are aria-hidden and carry data-icon for ::before.
    let mut icons = 0usize;
    let mut cursor = 0usize;
    while let Some(index) = html[cursor..].find("<span class=\"icon material-symbols-rounded\"") {
        let start = cursor + index;
        let end = start
            + html[start..]
                .find('>')
                .expect("icon span has a closing bracket");
        let tag = &html[start..=end];
        assert!(
            tag.contains("aria-hidden=\"true\""),
            "icon without aria-hidden: {tag}"
        );
        assert!(
            tag.contains("data-icon=\""),
            "icon without data-icon: {tag}"
        );
        icons += 1;
        cursor = end + 1;
    }
    assert!(
        icons > 5,
        "expected icon glyphs on the document page, found {icons}"
    );
}

#[tokio::test]
async fn print_source_content_is_complete_and_not_truncated_in_markup() {
    let app = app(state(&fixture_root("UI-09")));
    let (status, html) = get(app, "/jdbc-table.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("<table>"),
        "print relies on the full table markup: {html}"
    );
    assert!(html.contains("jdbc:postgresql://db-prod-01.internal.example.com:5432/orders_prod?ssl=true&amp;sslmode=verify-full&amp;ApplicationName=orders-service"), "long URL must stay complete for print wrapping");
    assert!(
        html.contains("环境</th>"),
        "table header stays in print markup: {html}"
    );
    assert!(html.contains("class=\"table-scroll\""), "{html}");
    // Export PDF is a real button that the island binds to window.print().
    assert!(html.contains("type=\"button\" id=\"export-pdf\""), "{html}");
    // The print-hiding classes all exist in the markup so @media print can hide them.
    for class_name in [
        "topbar",
        "gap-crumb",
        "island-head",
        "toc-rail",
        "toc-inline",
    ] {
        assert!(
            html.contains(class_name),
            "missing print-target class {class_name}"
        );
    }
}

#[tokio::test]
async fn error_page_keeps_accessible_fallbacks() {
    let app = app(state(&fixture_root("UI-09")));
    let (status, missing) = get(app, "/missing-page").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(
        missing.contains("data-history-back data-history-fallback=\"/\""),
        "{missing}"
    );
    assert!(
        missing.contains("aria-hidden=\"true\""),
        "decorative icons stay hidden: {missing}"
    );
    // The error page has no raw external script/style references either.
    assert!(
        !missing.contains("src=\"http") && !missing.contains("href=\"http"),
        "no external references"
    );
}
