//! MED-03: keyboard, focus, fullscreen, close animation and reduced motion.
//!
//! Browser behaviour (gestures, transforms, focus, Fullscreen API, timing) is
//! asserted against real Chrome in the integration scenario. These unit tests
//! lock the static contracts the browser depends on: the embedded stylesheet
//! for fullscreen/reduced-motion/gesture rules and the embedded bundle for key
//! names, ARIA labels, media element attributes and the 140ms/200ms close
//! animation contract.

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
async fn embedded_css_keeps_fullscreen_reduced_motion_and_gesture_contract() {
    let fixture = asset_fixture();
    let router = router(state(fixture.root()));
    let page = nav_page(&router, "/").await;
    assert_eq!(page.status, StatusCode::OK);
    let html = page.text();
    let css = asset_text(&router, &html, "app.css").await;

    // Window vs web fullscreen vs native fullscreen are distinct states.
    assert!(
        css.contains(".media-viewer.is-web-full{width:100vw;height:100vh;height:100dvh;border-radius:0;border-color:transparent;box-shadow:none}"),
        "web fullscreen rule missing"
    );
    assert!(
        css.contains(".media-panel:fullscreen{width:100vw;height:100vh;height:100dvh;border-radius:0;background:var(--surface)}"),
        "native fullscreen rule missing"
    );
    // Entry/exit backdrop animations; the closing state drives the 140ms fade.
    assert!(css.contains("animation:media-backdrop-in .18s ease"));
    assert!(
        css.contains(".media-viewer.is-closing::backdrop{animation:media-backdrop-out .14s cubic-bezier(.4,0,1,1) forwards}")
    );
    assert!(css.contains(".media-viewer.is-closing .media-panel{pointer-events:none}"));
    // Web fullscreen uses its own icon, covered by the UI icon subset selector.
    assert!(
        css.contains("[data-icon=open_in_full]"),
        "UI icon selector must include open_in_full for web fullscreen"
    );
    // Reduced motion disables both backdrop animations.
    assert!(css.contains(
        "@media(prefers-reduced-motion:reduce){.media-viewer::backdrop,.media-viewer.is-closing::backdrop{animation:none}}"
    ));
    // Gestures: touch pan never scrolls the page; image transforms pivot on the
    // centre; the stage shows grab/grabbing cursors for images only.
    assert!(css.contains("touch-action:none;cursor:grab"));
    assert!(css.contains("transform-origin:center center"));
    assert!(css.contains(".media-stage:active{cursor:grabbing}"));
    assert!(
        css.contains(".media-stage.media-kind-video,.media-stage.media-kind-audio{cursor:default}")
    );
}

#[tokio::test]
async fn embedded_bundle_keeps_keyboard_fullscreen_animation_and_a11y_contract() {
    let fixture = asset_fixture();
    let router = router(state(fixture.root()));
    let page = nav_page(&router, "/").await;
    let html = page.text();
    let js = asset_text(&router, &html, "app.js").await;

    // Dialog/fullscreen primitives and state sync.
    for token in [
        "showModal",
        "requestFullscreen",
        "exitFullscreen",
        "fullscreenchange",
        "is-web-full",
        "is-closing",
        "media-viewer",
        "media-stage",
        "media-image",
    ] {
        assert!(js.contains(token), "bundle missing {token}");
    }
    // PageUp/PageDown playlist keys and image arrow/zoom/rotate keys.
    for key in [
        "PageUp",
        "PageDown",
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
    ] {
        assert!(js.contains(key), "bundle missing key {key}");
    }
    // Space rules, reduced motion and native fullscreen checks share the bundle.
    assert!(js.contains("prefers-reduced-motion: reduce"));
    // Close animation: 140ms fade with a 200ms fallback timer that finishes the
    // close even when the animation promise never resolves.
    let at = js.find("duration:140").expect("140ms close animation");
    let close_window = &js[at..(at + 240).min(js.len())];
    assert!(
        close_window.contains("setTimeout(") && close_window.contains(",200)"),
        "missing 200ms fallback after duration:140: {close_window}"
    );
    assert!(
        close_window.contains("finished.then"),
        "close waits for .finished"
    );
    // Wheel zoom anchor factor and pointer capture for drag/touch pan.
    assert!(js.contains("deltaY*.0015"), "wheel zoom factor missing");
    assert!(js.contains("setPointerCapture"), "pointer capture missing");
    assert!(js.contains("pointerType"), "pointer type check missing");
    assert!(js.contains("1.25"), "zoom step missing");
    // Native media element contract: controls, playsinline, metadata preload.
    assert!(
        js.contains("preload:\"metadata\""),
        "preload=metadata missing"
    );
    assert!(js.contains("playsinline:!0"), "playsinline missing");
    assert!(js.contains("controls:!0"), "controls missing");
    // Web fullscreen has its own icon; fit keeps fit_screen and native
    // fullscreen keeps fullscreen.
    assert!(
        js.contains("fit:\"fit_screen\""),
        "fit icon mapping missing"
    );
    assert!(
        js.contains("\"open-in-full\":\"open_in_full\""),
        "web-fullscreen icon mapping missing"
    );
    assert!(
        js.contains("expand:\"fullscreen\""),
        "native-fullscreen icon mapping missing"
    );
    // ARIA: modal dialog, polite live regions, pressed state.
    assert!(js.contains("aria-modal"));
    assert!(js.contains("aria-live"));
    assert!(js.contains("aria-pressed"));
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
        assert!(
            js.contains(&format!("data-media\":\"{control}\"")),
            "bundle missing control {control}"
        );
    }
}

#[tokio::test]
async fn embedded_bundle_keeps_accessible_control_labels() {
    let fixture = asset_fixture();
    let router = router(state(fixture.root()));
    let html = nav_page(&router, "/").await.text();
    let js = asset_text(&router, &html, "app.js").await;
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

#[tokio::test]
async fn embedded_css_hides_media_viewer_for_print_and_keeps_focus_visible_outline() {
    let fixture = asset_fixture();
    let router = router(state(fixture.root()));
    let html = nav_page(&router, "/").await.text();
    let css = asset_text(&router, &html, "app.css").await;
    // The dialog is an on-screen overlay only; print output drops it.
    assert!(css.contains("@media print{"), "print media query missing");
    let print_at = css.find("@media print{").unwrap();
    let print_rule = &css[print_at..(print_at + 700).min(css.len())];
    assert!(
        print_rule.contains(".media-viewer"),
        "print must hide media viewer"
    );
    assert!(
        print_rule.contains("display:none!important"),
        "print hide rule missing"
    );
    // Toolbar buttons get a visible focus ring; the dialog/media surfaces do not.
    assert!(
        css.contains(
            ".media-btn:focus-visible{outline:2px solid var(--accent);outline-offset:2px}"
        )
    );
    assert!(css.contains(
        ".media-viewer:focus,.media-viewer:focus-visible,.media-video:focus,.media-video:focus-visible,.media-audio:focus,.media-audio:focus-visible{outline:none}"
    ));
}
