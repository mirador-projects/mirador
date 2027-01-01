//! EXP-03: standalone HTML embedding, theme/font selection and offline runtime.
//!
//! Export shell/escaping/font/MIME/size-limit/highlight-threshold invariants live
//! in `tests/check-source-contracts.mjs`; embedded bytes, fonts, offline zero
//! requests, page switching and linked HTML resources are covered by the browser
//! scenario plus the theme manifest and fixture route tests below.

use super::support::*;

use axum::http::StatusCode;
use mirador::test_support::server::app;
use mirador::test_support::theme::{
    default_palette, export_default_theme, normalize_export_theme, normalize_palette, palettes,
};

#[test]
fn theme_manifest_parameterises_light_dark_and_multiple_palettes() {
    let ids: Vec<&str> = palettes()
        .iter()
        .map(|palette| palette.id.as_str())
        .collect();
    assert!(ids.len() >= 2, "{ids:?}");
    assert!(
        ids.contains(&"moss") && ids.contains(&"rose") && ids.contains(&"tide"),
        "{ids:?}"
    );
    assert_eq!(default_palette(), "tide");
    assert_eq!(export_default_theme(), "light");
    assert_eq!(normalize_export_theme("dark"), "dark");
    assert_eq!(normalize_export_theme("light"), "light");
    assert_eq!(normalize_export_theme("bogus"), "light");
    assert_eq!(normalize_palette("moss"), "moss");
    assert_eq!(normalize_palette("rose"), "rose");
    assert_eq!(normalize_palette("bogus"), "tide");
}

#[tokio::test]
async fn fixture_markup_fonts_and_worker_assets_are_exportable() {
    let root = fixture_root("EXP-03");
    let router = app(state(&root));
    let (status, _, doc) = get_doc(&router, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    for needle in [
        "<picture>",
        "<source srcset=",
        "srcset=\"pic.png 1x, photo.jpg 2x\"",
        "<s>",
        "data:image/png;base64,",
        "/pic.png",
        "/photo.jpg",
        "/anim.gif",
        "/vector.svg",
        "/pixel.webp",
        "<table>",
        "id=\"root-section\"",
        "href=\"/guide.md\"",
        "href=\"/\"",
        "href=\"https://example.com/docs\"",
        "href=\"/note.txt\"",
    ] {
        assert!(doc.contains(needle), "fixture doc markup missing {needle}");
    }
    // raw HTML doc keeps its script and inline handler through the render path.
    let (status, _, raw) = get_doc(&router, "/raw.md?__mirador=export").await;
    assert_eq!(status, StatusCode::OK);
    assert!(raw.contains("document.body.dataset.raw = \"1\""));
    assert!(raw.contains("onclick="));
    // HTML page is served raw for fetchLinkedDoc; the directory page carries rows.
    let (status, headers, page) = get_doc(&router, "/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "text/html");
    assert!(page.contains("<title>嵌入 HTML 页</title>"));
    assert!(page.contains("assets/style.css") && page.contains("type=\"module\""));
    assert!(!page.contains("class=\"topbar\""));
    let (status, _, dir) = get_doc(&router, "/sub/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(dir.contains("data-page=\"dir\""));
    assert!(dir.contains("class=\"dir-row"));
    assert!(dir.contains("class=\"nm\""));
    assert!(dir.contains("child.md") && dir.contains("inner.md"));
    let (status, _, html_doc) = get_doc(&router, "/html-doc.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html_doc.contains("href=\"/page.html\"") && html_doc.contains("href=\"/guide.md\""));

    // The client embeds these three Roboto faces and the highlight worker; the
    // routes must exist on the main origin without external URLs.
    for (asset, kind) in [
        ("roboto-latin-wght-normal.woff2", "font/woff2"),
        ("roboto-latin-wght-italic.woff2", "font/woff2"),
        ("roboto-mono-latin-wght-normal.woff2", "font/woff2"),
        ("hlworker.js", "text/javascript"),
    ] {
        let (status, headers, body) =
            get(&router, &format!("/_assets/{asset}?__mirador=asset")).await;
        assert_eq!(status, StatusCode::OK, "{asset}");
        assert!(
            header(&headers, "content-type").starts_with(kind),
            "{asset}: {}",
            header(&headers, "content-type")
        );
        assert!(!body.is_empty(), "{asset}");
    }
}
