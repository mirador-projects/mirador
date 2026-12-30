//! MED-03: keyboard, focus, fullscreen, close animation and reduced motion.
//!
//! MED-03 is browser behaviour: gestures, image transforms, focus, the
//! Fullscreen API, close timing and fallback, reduced motion, print, keyboard
//! aliases and control labels are asserted against real Chrome in
//! `tests/integration/media/_preview-med03.mjs`.
//!
//! The only static contract kept here is the embedded bundle's stable control
//! protocol: the `data-media` action names and the accessible labels that CSS,
//! browser assertions and assistive technology depend on. Key handling, timers,
//! minified CSS rules and implementation expressions are intentionally not
//! locked here (Wave 4.6 A7: they are behaviour covered by the browser scenario).

use axum::http::StatusCode;

use super::common::*;

fn asset_fixture() -> Fixture {
    let fixture = Fixture::new("root");
    fixture.write_bytes("pixel.png", b"\x89PNG\r\n\x1a\n\0pixel");
    fixture.write("guide.md", "# Guide\n\n![p](pixel.png)\n");
    fixture
}

/// Encode non-ASCII chars as `\uXXXX` like the minifier does for JS strings.
fn escaped_label(label: &str) -> String {
    let mut out = String::new();
    for ch in label.chars() {
        if ch.is_ascii() {
            out.push(ch);
        } else {
            let mut buffer = [0u16; 2];
            for unit in ch.encode_utf16(&mut buffer) {
                out.push_str(&format!("\\u{unit:04X}"));
            }
        }
    }
    out
}

fn js_has_label(js: &str, label: &str) -> bool {
    js.contains(label) || js.contains(&escaped_label(label))
}

#[tokio::test]
async fn embedded_bundle_exposes_media_control_protocol() {
    let fixture = asset_fixture();
    let router = router(state(fixture.root()));
    let page = nav_page(&router, "/").await;
    assert_eq!(page.status, StatusCode::OK);
    let html = page.text();
    let js = asset_text(&router, &html, "app.js").await;

    // The toolbar protocol: CSS selectors, browser assertions and the dialog
    // toolbar all address controls through these stable `data-media` values.
    for control in [
        "prev",
        "next",
        "out",
        "in",
        "fit",
        "actual",
        "rotate",
        "webfull",
        "fullscreen",
        "close",
    ] {
        let needle = format!("\"data-media\":\"{control}\"");
        assert!(
            js.contains(&needle),
            "bundle missing data-media control {control}"
        );
    }
}

#[tokio::test]
async fn embedded_bundle_exposes_accessible_control_labels() {
    let fixture = asset_fixture();
    let router = router(state(fixture.root()));
    let html = nav_page(&router, "/").await.text();
    let js = asset_text(&router, &html, "app.js").await;

    // Accessible names for every toolbar action (browser scenario clicks the
    // controls and re-checks the dynamic fullscreen/web-fullscreen labels).
    for label in [
        "上一个媒体",
        "下一个媒体",
        "缩小",
        "放大",
        "适应窗口",
        "原始大小",
        "旋转",
        "网页全屏",
        "退出网页全屏",
        "全屏",
        "退出全屏",
        "关闭",
    ] {
        assert!(
            js_has_label(&js, label),
            "bundle missing aria-label {label}"
        );
    }
    assert!(js_has_label(&js, "预览 "), "dialog label prefix missing");
    assert!(js.contains("1:1"), "1:1 control text missing");
}
