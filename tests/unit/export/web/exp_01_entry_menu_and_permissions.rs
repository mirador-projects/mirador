//! EXP-01: export entry points, action order, menu attributes and permissions.
//!
//! No-JS action hiding and trust-era UI removal are cross-layer contracts pinned
//! in `tests/check-source-contracts.mjs`; menu roles/focus/close behavior is
//! covered by the browser scenario.

use super::support::*;

use axum::http::StatusCode;
use mirador::server::app;

/// Collect `class="action…"` targets (button ids or link hrefs) in DOM order.
fn action_targets(html: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = html;
    while let Some(pos) = rest.find("class=\"action") {
        let tag_start = rest[..pos].rfind('<').unwrap_or(0);
        let tag_end = rest[pos..]
            .find('>')
            .map(|offset| pos + offset)
            .unwrap_or(rest.len());
        let tag = &rest[tag_start..=tag_end];
        let id = attr(tag, "id");
        let href = attr(tag, "href");
        if let Some(id) = id.or(href) {
            out.push(id);
        }
        rest = &rest[tag_end + 1..];
    }
    out
}

fn attr(tag: &str, name: &str) -> Option<String> {
    let needle = format!(" {name}=\"");
    let start = tag.find(&needle)? + needle.len();
    let end = tag[start..].find('"')? + start;
    Some(tag[start..end].to_string())
}

fn islands(html: &str) -> Vec<String> {
    let marker = "data-islands=\"";
    let Some(pos) = html.find(marker) else {
        return Vec::new();
    };
    let start = pos + marker.len();
    let end = html[start..].find('"').unwrap() + start;
    html[start..end]
        .split_whitespace()
        .map(str::to_string)
        .collect()
}

fn export_html_tag(html: &str) -> String {
    let start = html.find("id=\"export-html\"").unwrap();
    let tag_start = html[..start].rfind('<').unwrap();
    let tag_end = html[start..].find('>').unwrap() + start;
    html[tag_start..=tag_end].to_string()
}

#[tokio::test]
async fn doc_page_keeps_action_order_and_export_attributes() {
    let root = fixture_root("EXP-01");
    let router = app(state(&root));
    let (status, _, html) = get_doc(&router, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        action_targets(&html),
        vec![
            "find-open",
            "copy-file",
            "/doc.md?download=1",
            "/doc.md?raw=1",
            "export-png",
            "export-pdf",
            "export-html",
        ],
        "Markdown action order"
    );
    let export_tag = export_html_tag(&html);
    assert!(
        export_tag.contains("data-export-max-bytes=\"52428800\""),
        "{export_tag}"
    );
    assert!(
        export_tag.contains("data-export-max-pages=\"200\""),
        "{export_tag}"
    );
    assert!(
        export_tag.contains("data-export-max-depth=\"16\""),
        "{export_tag}"
    );
    assert!(
        export_tag.contains("data-export-follow-links=\"1\""),
        "{export_tag}"
    );
    assert!(
        export_tag.contains("data-export-offline-url=\"/doc.md?__mirador=offline\""),
        "{export_tag}"
    );
    assert!(
        !export_tag.contains("data-export-offline-open"),
        "{export_tag}"
    );
    assert!(
        !export_tag.contains("data-export-offline-disabled"),
        "{export_tag}"
    );
    assert!(
        html.contains("id=\"export-png\"") && html.contains("data-export-name=\"doc\""),
        "{html}"
    );
    assert!(html.contains("aria-label=\"导出图片\"") && html.contains("aria-label=\"导出 PDF\""));
    assert_eq!(
        attr(&export_tag, "aria-label").as_deref(),
        Some("导出 HTML")
    );
    let list = islands(&html);
    assert_eq!(list.last().map(String::as_str), Some("export"), "{list:?}");
    assert!(list.contains(&"toc".to_string()) && list.contains(&"media".to_string()));

    // The export render endpoint returns the same Markdown page for the client.
    let (status, _, rendered) = get_doc(&router, "/doc.md?__mirador=export").await;
    assert_eq!(status, StatusCode::OK);
    assert!(rendered.contains("class=\"markdown-body\""));
    assert!(rendered.contains("id=\"export-html\""));
    assert!(islands(&rendered).contains(&"export".to_string()));

    // `.markdown` uses the same stem logic for PNG and offline names.
    let (status, _, notes) = get_doc(&router, "/notes.markdown").await;
    assert_eq!(status, StatusCode::OK);
    assert!(notes.contains("data-export-name=\"notes\""), "{notes}");
    assert!(notes.contains("data-export-offline-url=\"/notes.markdown?__mirador=offline\""));

    // Non-Markdown pages and the source view expose no export actions/island.
    for uri in ["/", "/sub/", "/page.html", "/plain.txt", "/doc.md?raw=1"] {
        let (status, _, body) = get_doc(&router, uri).await;
        assert!(status.is_success(), "{uri}: {status}");
        assert!(
            !body.contains("id=\"export-png\""),
            "{uri} must not expose export-png"
        );
        assert!(
            !body.contains("id=\"export-html\""),
            "{uri} must not expose export-html"
        );
        assert!(
            !islands(&body).contains(&"export".to_string()),
            "{uri} must not mount export"
        );
    }
}

#[tokio::test]
async fn custom_export_limits_are_rendered_as_data_attributes() {
    let root = fixture_root("EXP-01");
    let limited = app(state(&root).with_export_limits(1234, 7, 3));
    let (status, _, html) = get_doc(&limited, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    let tag = export_html_tag(&html);
    assert!(tag.contains("data-export-max-bytes=\"1234\""), "{tag}");
    assert!(tag.contains("data-export-max-pages=\"7\""), "{tag}");
    assert!(tag.contains("data-export-max-depth=\"3\""), "{tag}");

    // Zero is the documented "unlimited" value and is forwarded verbatim.
    let unlimited = app(state(&root).with_export_limits(0, 0, 0));
    let (_, _, html) = get_doc(&unlimited, "/doc.md").await;
    let tag = export_html_tag(&html);
    assert!(tag.contains("data-export-max-bytes=\"0\""), "{tag}");
    assert!(tag.contains("data-export-max-pages=\"0\""), "{tag}");
    assert!(tag.contains("data-export-max-depth=\"0\""), "{tag}");
}

#[tokio::test]
async fn export_entries_require_markdown_and_enabled_plugins() {
    let root = fixture_root("EXP-01");

    // Non-Markdown files are 404. Directories ignore the marker and keep
    // rendering the normal directory page (SEC-05 boundary).
    let router = app(state(&root));
    for uri in [
        "/page.html?__mirador=export",
        "/page.html?raw=1&__mirador=export",
        "/page.html?__mirador=offline",
        "/page.html?__mirador=offline&prepare=1",
    ] {
        let (status, _, body) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        assert!(!body.contains("markdown-body"), "{uri}: {body}");
    }
    for uri in [
        "/?__mirador=export",
        "/sub/?__mirador=export",
        "/?__mirador=offline&prepare=1",
    ] {
        let (status, _, body) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(
            body.contains("data-page=\"dir\""),
            "{uri} renders the directory page"
        );
        assert!(
            !body.contains("id=\"export-html\""),
            "{uri} is not an export entry"
        );
        assert!(!body.contains("\"token\""), "{uri} is not prepare JSON");
    }

    // Export plugin disabled: the island is not mounted and both routes are 404.
    // The server still renders the action buttons (recorded known boundary); they
    // are inert because mountExport() never runs.
    let disabled = app(with_plugins(state(&root), &[("ext-export", false)]));
    let (status, _, html) = get_doc(&disabled, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("id=\"export-html\""),
        "actions remain in the markup"
    );
    assert!(
        !islands(&html).contains(&"export".to_string()),
        "export island must not mount"
    );
    assert!(
        html.contains("data-export-offline-url"),
        "attributes still render"
    );
    assert_eq!(
        get(&disabled, "/doc.md?__mirador=export").await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        get(&disabled, "/doc.md?__mirador=offline&prepare=1")
            .await
            .0,
        StatusCode::NOT_FOUND
    );

    // Markdown preview disabled: raw fallback, no export entry and 404 routes.
    let no_markdown = app(with_plugins(state(&root), &[("ext-markdown", false)]));
    let (status, _, html) = get_doc(&no_markdown, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(!html.contains("class=\"markdown-body\""), "{html}");
    assert!(!html.contains("id=\"export-html\""));
    assert_eq!(
        get(&no_markdown, "/doc.md?__mirador=export").await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        get(&no_markdown, "/doc.md?__mirador=offline&prepare=1")
            .await
            .0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn no_js_markup_keeps_export_actions_hidden_until_scripts_run() {
    // Without JS the export controls stay out of the page: the server keeps the
    // no-js class and the authored CSS/script contract is in
    // tests/check-source-contracts.mjs; browser coverage asserts computed display.
    let root = fixture_root("EXP-01");
    let html = get_doc(&app(state(&root)), "/doc.md").await.2;
    assert!(
        html.contains("<html lang=\"zh-CN\" class=\"no-js\""),
        "{html}"
    );
    assert!(html.contains("class=\"action export-action\""));
}
