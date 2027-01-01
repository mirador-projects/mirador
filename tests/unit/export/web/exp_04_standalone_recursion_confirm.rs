//! EXP-04: recursive linked-document export, partial confirmation and copy feedback.
//!
//! Trust-removal, internal query markers, page-hash/diagnostic keys and the
//! confirmation copy contract live in `tests/check-source-contracts.mjs`;
//! recursion, dedupe, issue grouping, focus/copy feedback and runtime switching
//! are covered by the browser scenario and the fixture route checks below.

use super::support::*;

use axum::http::StatusCode;
use mirador::test_support::server::app;

#[tokio::test]
async fn fixture_exposes_recursion_targets_and_non_dir_html_sources() {
    let root = fixture_root("EXP-04");
    let router = app(state(&root));
    let (status, _, doc) = get_doc(&router, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    for href in [
        "href=\"/guide.md\"",
        "href=\"/guide.md#details\"",
        "href=\"/deep/one.md\"",
        "href=\"/deep/two.md\"",
        "href=\"/sub\"",
        "href=\"/page.html#section\"",
        "href=\"#root-section\"",
        "href=\"/guide.md?raw=1\"",
        "href=\"/guide.md?download=1\"",
        "href=\"/guide.md?view=1\"",
        "href=\"/guide.md?__mirador=export\"",
        "href=\"/\"",
        "href=\"https://example.com/docs\"",
        "href=\"/note.txt\"",
    ] {
        assert!(doc.contains(href), "fixture doc missing {href}");
    }
    assert!(doc.contains("id=\"root-section\""));
    // A fetched markdown page is rendered as .markdown-body; the client only
    // embeds that article and drops the viewer/totop nodes.
    let (status, _, guide) = get_doc(&router, "/guide.md?__mirador=export").await;
    assert_eq!(status, StatusCode::OK);
    assert!(guide.contains("class=\"markdown-body\""));
    assert!(guide.contains("id=\"details\""));
    // Directory pages come from data-page="dir" + .dir-row; a plain file with an
    // extensionless name is a source page, so the client reports not-directory.
    let (status, _, dir) = get_doc(&router, "/sub/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(dir.contains("data-page=\"dir\""));
    assert!(dir.contains("class=\"dir-row"));
    let (status, _, plain) = get_doc(&router, "/plain").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        plain.contains("data-page=\"source\""),
        "plain file must not look like a directory page"
    );
    // Internal query forms stay fetchable/recognisable on the server; the client
    // keeps them as absolute URLs instead of exporting them.
    let (status, _, raw) = get_doc(&router, "/guide.md?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(raw.contains("class=\"source-wrap\""));
    let (status, headers, _) = get(&router, "/guide.md?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("attachment"));
    let (status, _, _) = get_doc(&router, "/missing-a.md").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // HTML pages carry their own head/style/script for the runtime page switch.
    let (status, headers, page) = get_doc(&router, "/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "text/html");
    assert!(page.contains("<title>Export HTML Page</title>"));
    assert!(page.contains("#page-marker { color: rgb(12, 34, 56); }"));
    assert!(page.contains("document.body.dataset.htmlScript = 'ran';"));
    assert!(page.contains("<h1 id=\"page-marker\">HTML Page</h1>"));
    assert!(page.contains("id=\"section\""));
    assert!(page.contains("href=\"guide.md\""));
    // Chain fixtures for page/depth/budget limits and the issue fixture.
    for name in [
        "chain.md",
        "chain2.md",
        "chain3.md",
        "issues.md",
        "missing-only.md",
    ] {
        let (status, _, _) = get_doc(&router, &format!("/{name}")).await;
        assert_eq!(status, StatusCode::OK, "{name}");
    }
}
