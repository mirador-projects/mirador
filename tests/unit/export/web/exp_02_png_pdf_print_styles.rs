//! EXP-02: PNG/PDF export and print styles.
//!
//! PNG limits/scaling/done-lock constants and print CSS rules live in
//! `tests/check-source-contracts.mjs`; PNG pixels, degradation, print layout and
//! `Page.printToPDF` are covered by the browser scenario.

use super::support::*;

use axum::http::StatusCode;
use mirador::test_support::server::app;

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

    // Error pages keep their content while the print CSS hides the shell;
    // verify the markup that print relies on exists on the error page.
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
