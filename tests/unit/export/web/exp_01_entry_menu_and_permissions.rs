//! EXP-01: export entry points, action order, menu attributes and permissions.
//!
//! Trust-era UI removal is a cross-layer contract pinned in
//! `tests/check-source-contracts.mjs`; menu roles/focus/close behavior is
//! covered by the browser scenario.

use super::support::*;

use axum::http::StatusCode;
use mirador::test_support::server::app;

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
        !export_tag.contains("data-export-follow-links=\"1\""),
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
    assert!(list.contains(&"toc".to_string()));
    assert!(
        !list.contains(&"media".to_string()),
        "the media viewer is a global service, not a page island: {list:?}"
    );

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
async fn export_entries_require_markdown_and_survive_formatter_switches() {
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

    // Formatter switches do not gate export: with every optional formatter off
    // the Markdown page still renders, mounts the export island and serves both
    // export entry routes.
    let formatters_off = app(with_formatters_disabled(state(&root)));
    let (status, _, html) = get_doc(&formatters_off, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("class=\"markdown-body\""), "{html}");
    assert!(html.contains("id=\"export-html\""), "{html}");
    assert!(
        islands(&html).contains(&"export".to_string()),
        "export island must mount: {html}"
    );
    assert!(html.contains("data-export-offline-url"), "{html}");
    let (status, _, rendered) = get_text(&formatters_off, "/doc.md?__mirador=export").await;
    assert_eq!(status, StatusCode::OK, "{rendered}");
    assert!(rendered.contains("class=\"markdown-body\""), "{rendered}");
    assert!(rendered.contains("id=\"export-html\""), "{rendered}");
    let (status, _, prepared) =
        get_text(&formatters_off, "/doc.md?__mirador=offline&prepare=1").await;
    assert_eq!(status, StatusCode::OK, "{prepared}");
    assert!(prepared.contains("\"token\""), "{prepared}");
}
