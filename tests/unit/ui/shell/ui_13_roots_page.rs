//! UI-13: multi-root selection page (SSR contract, standalone shell, root cards,
//! deterministic solid visuals) and the UI-13 CSS gates.

use super::common::*;
use axum::body::{Body, to_bytes};
use axum::http::{Method, Request, StatusCode};
use mirador::roots::{RootEntry, RootName, RootSet};
use mirador::server::{AppState, app};
use tower::ServiceExt;

const NAMES: [&str; 6] = [
    "文档",
    "docs-2026-annual-archive",
    "2026 年度归档与发布记录与项目资料汇总最终版",
    "Design 2026",
    "a_b-c.d",
    "设计稿",
];

fn multi_state(names: &[&str]) -> AppState {
    let root = fixture_root("UI-13");
    let entries = names
        .iter()
        .map(|name| {
            RootEntry::new(
                RootName::parse(name).expect("valid test name"),
                root.clone(),
            )
        })
        .collect();
    AppState::with_roots(
        RootSet::from_entries(entries).expect("valid root set"),
        1024 * 1024,
    )
}

fn single_state() -> AppState {
    AppState::with_roots(
        RootSet::from_entries(vec![RootEntry::default_named(fixture_root("UI-13"))])
            .expect("single root"),
        1024 * 1024,
    )
}

async fn request(state: &AppState, method: Method, uri: &str, headers: &[(&str, &str)]) -> Fetched {
    let mut builder = Request::builder().method(method).uri(uri);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let response = app(state.clone())
        .oneshot(builder.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = to_bytes(response.into_body(), 16 * 1024 * 1024)
        .await
        .unwrap();
    Fetched {
        status,
        headers,
        body: String::from_utf8_lossy(&bytes).into_owned(),
    }
}

fn root_names(html: &str) -> Vec<String> {
    html.match_indices("data-root-name=\"")
        .map(|(at, marker)| {
            let rest = &html[at + marker.len()..];
            rest[..rest.find('"').unwrap()].to_string()
        })
        .collect()
}

fn root_hrefs(html: &str) -> Vec<String> {
    html.match_indices("<a class=\"root-card\" href=\"")
        .map(|(at, marker)| {
            let rest = &html[at + marker.len()..];
            rest[..rest.find('"').unwrap()].to_string()
        })
        .collect()
}

fn card_styles(html: &str) -> Vec<String> {
    html.match_indices("style=\"--root-container:")
        .map(|(at, _)| {
            let rest = &html[at + "style=\"".len()..];
            let end = rest.find('"').unwrap();
            rest[..end].to_string()
        })
        .collect()
}

#[tokio::test]
async fn selection_page_is_a_standalone_document_without_visible_title() {
    let state = multi_state(&NAMES);
    let page = get(&state, "/").await;
    assert_eq!(page.status, StatusCode::OK);
    assert!(page.header("content-type").starts_with("text/html"));
    assert_eq!(page.header("cache-control"), "no-store");
    assert_eq!(page.header("x-content-type-options"), "nosniff");
    let csp = page.csp().expect("CSP on selection page");
    assert!(csp.contains("default-src 'none'"));
    assert!(csp.contains("script-src 'nonce-"));

    let html = &page.body;
    assert!(html.contains("<title>选择目录 · mirador</title>"), "{html}");
    assert!(
        html.contains("class=\"js roots-standalone-html\""),
        "{html}"
    );
    assert!(
        html.contains("<body class=\"roots-standalone-body\" data-page=\"roots\""),
        "{html}"
    );
    assert!(html.contains("data-islands=\"appearance roots\""), "{html}");
    assert!(
        html.contains("<main class=\"roots-main\" aria-labelledby=\"roots-heading\">"),
        "{html}"
    );
    assert!(
        html.contains("<h1 class=\"sr-only\" id=\"roots-heading\">选择目录</h1>"),
        "{html}"
    );
    // Standalone: no app shell, topbar, nav, breadcrumb, page head or content card.
    for forbidden in [
        "data-app-shell",
        "class=\"topbar\"",
        "id=\"nav-panel\"",
        "id=\"nav-toggle\"",
        "class=\"app ",
        "class=\"shell ",
        "class=\"content-card",
        "gap-crumb",
        "island-head",
        "class=\"footer",
    ] {
        assert!(
            !html.contains(forbidden),
            "selection page must not contain {forbidden}: {html}"
        );
    }
    // Only the nonce boot script and the deferred embedded app.js are scripts.
    assert_eq!(html.matches("<script").count(), 2, "{html}");
    assert!(
        html.contains("src=\"/_assets/app.js?__mirador=asset&v="),
        "{html}"
    );
    assert!(!html.contains("onclick="), "{html}");
    assert!(
        !html.contains("http://") && !html.contains("https://"),
        "{html}"
    );
}

#[tokio::test]
async fn root_cards_are_ordered_encoded_accessible_links() {
    let state = multi_state(&NAMES);
    let page = get(&state, "/").await;
    let html = &page.body;
    assert_eq!(root_names(html), NAMES, "{html}");
    let expected_hrefs: Vec<String> = NAMES
        .iter()
        .map(|name| format!("/{}/", url_segment(name)))
        .collect();
    assert_eq!(root_hrefs(html), expected_hrefs, "{html}");
    assert_eq!(
        html.matches("data-root-card").count(),
        NAMES.len(),
        "{html}"
    );
    assert!(html.contains("data-roots-grid"), "{html}");
    assert!(html.contains("data-root-count=\"6\""), "{html}");
    assert!(html.contains("data-root-columns=\"three\""), "{html}");
    // Decorative parts are hidden from assistive tech; the link text stays the root name.
    for name in NAMES {
        let escaped = name.replace('&', "&amp;");
        assert!(
            html.contains(&format!("<span class=\"root-card-name\">{escaped}</span>")),
            "missing card name {name}: {html}"
        );
    }
    assert!(
        html.contains("class=\"root-card-enter\" aria-hidden=\"true\">进入目录"),
        "{html}"
    );
    assert_eq!(
        html.matches("data-icon=\"folder\"").count(),
        NAMES.len(),
        "{html}"
    );
    assert!(
        html.contains("icon--filled material-symbols-rounded root-card-folder"),
        "{html}"
    );
    assert!(html.contains("id=\"appearance-toggle\""), "{html}");
    assert!(html.contains("id=\"appearance-pop\""), "{html}");
    for palette in ["tide", "fog", "moss", "clay", "dusk", "rose"] {
        assert!(
            html.contains(&format!("data-palette-opt=\"{palette}\"")),
            "{html}"
        );
    }
}

#[tokio::test]
async fn card_visuals_are_deterministic_solid_and_within_prototype_ranges() {
    let state = multi_state(&NAMES);
    let first = get(&state, "/").await;
    let second = get(&state, "/").await;
    let styles = card_styles(&first.body);
    assert_eq!(styles.len(), NAMES.len(), "{}", first.body);
    assert_eq!(
        styles,
        card_styles(&second.body),
        "same names must derive identical visuals"
    );
    for style in &styles {
        assert!(!style.to_ascii_lowercase().contains("gradient"), "{style}");
        let value = |key: &str| -> f64 {
            let start = style
                .find(key)
                .unwrap_or_else(|| panic!("missing {key}: {style}"))
                + key.len();
            let rest = &style[start..];
            let end = rest.find(';').unwrap_or(rest.len());
            rest[..end]
                .trim_end_matches("deg")
                .trim_end_matches('%')
                .parse()
                .unwrap()
        };
        assert!(
            value("--root-tilt:") >= -20.01 && value("--root-tilt:") <= -7.99,
            "{style}"
        );
        assert!(
            value("--root-hue:") >= -40.01 && value("--root-hue:") <= 40.01,
            "{style}"
        );
        assert!(
            value("--root-bleed-x:") >= 5.99 && value("--root-bleed-x:") <= 14.01,
            "{style}"
        );
        assert!(
            value("--root-bleed-y:") >= 19.99 && value("--root-bleed-y:") <= 31.01,
            "{style}"
        );
        assert!(
            style.contains("--root-container:var(--md-sys-color-"),
            "{style}"
        );
    }
    assert!(
        styles.iter().any(|style| style != &styles[0]),
        "different names should vary visuals"
    );
    // The two-column geometry keeps 16:9; 3/5+ uses three columns.
    let two = card_styles(&get(&multi_state(&NAMES[..2]), "/").await.body);
    assert_eq!(two.len(), 2);
    let four = get(&multi_state(&NAMES[..4]), "/").await;
    assert!(
        four.body.contains("data-root-count=\"4\"")
            && four.body.contains("data-root-columns=\"two\""),
        "{}",
        four.body
    );
    let three = get(&multi_state(&NAMES[..3]), "/").await;
    assert!(
        three.body.contains("data-root-columns=\"three\""),
        "{}",
        three.body
    );
}

#[tokio::test]
async fn selection_page_css_overrides_fixed_shell_scroll_and_avoids_gradients() {
    let state = multi_state(&NAMES);
    let _ = get(&state, "/").await;
    let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let roots_css =
        std::fs::read_to_string(repo.join("web/src/styles/roots.css")).expect("roots.css");
    let compact: String = roots_css.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(
        !compact.to_ascii_lowercase().contains("gradient"),
        "selection page must stay solid"
    );
    assert!(compact.contains("html.roots-standalone-html"), "{compact}");
    assert!(compact.contains("overflow-y: auto"), "{compact}");
    assert!(compact.contains("body.roots-standalone-body"), "{compact}");
    assert!(compact.contains("min-height: 100dvh"), "{compact}");
    assert!(compact.contains("100vh"), "{compact}");
    assert!(compact.contains("@media (hover: hover)"), "{compact}");
    assert!(
        compact.contains("@media (hover: hover) and (min-width: 641px)"),
        "{compact}"
    );
    assert!(compact.contains("@media (max-width: 640px)"), "{compact}");
    assert!(
        compact.contains("@supports (color: color-mix(in srgb, red, blue))"),
        "{compact}"
    );
    assert!(
        compact.contains("prefers-reduced-motion: reduce"),
        "{compact}"
    );
    assert!(compact.contains("env(safe-area-inset-right"), "{compact}");
    // The authored stylesheet must be part of the app.ts cascade (loaded last).
    let app_ts = std::fs::read_to_string(repo.join("web/src/app.ts")).expect("app.ts");
    let roots_at = app_ts.find("styles/roots.css").expect("roots.css imported");
    assert!(
        !app_ts[roots_at..].contains("styles/settings-help.css"),
        "roots.css must stay last"
    );
    assert!(
        css().contains(".roots-standalone-body"),
        "roots.css must be part of the cascade"
    );
    assert!(
        css().contains(".roots-tooltip"),
        "tooltip portal styles must be in the cascade"
    );
    assert!(
        css().contains(".ui-tooltip"),
        "the shared body-level tooltip styles must be in the cascade"
    );
}

#[test]
fn roots_tooltip_reuses_the_shared_floating_tooltip() {
    let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let roots =
        std::fs::read_to_string(repo.join("web/src/islands/roots.ts")).expect("roots island");
    assert!(roots.contains("from '../ui/tooltip'"), "{roots}");
    assert!(roots.contains("new FloatingTooltip("), "{roots}");
    assert!(!roots.contains("class RootTooltip"), "{roots}");
    assert!(
        roots.contains("hoverQuery: TOOLTIP_QUERY") && roots.contains("side: 'above'"),
        "{roots}"
    );
    let tooltip = std::fs::read_to_string(repo.join("web/src/ui/tooltip.ts"))
        .expect("shared floating tooltip module");
    // The root tooltip keeps its old behaviour: hover/focus, touch guard,
    // Escape/scroll/resize/blur dismissal and reduced-motion hover lift.
    for needle in [
        "onPointerEnter(",
        "onPointerLeave(",
        "onFocus(",
        "onBlur(",
        "onPointerDown(",
        "handleKeydown(",
        "onScroll =",
        "onMediaChange =",
        "this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')",
        "document.body.appendChild(tooltip)",
    ] {
        assert!(tooltip.contains(needle), "shared tooltip missing {needle}");
    }
    let css = normalized_css();
    assert!(css.contains(
        ".roots-standalone-body .roots-tooltip { z-index: 60; max-width: min(360px, var(--roots-tip-card-width, 360px)); }"
    ));
}

#[tokio::test]
async fn single_root_and_unknown_root_do_not_render_selection_page() {
    let single = single_state();
    let page = get(&single, "/").await;
    assert_eq!(page.status, StatusCode::OK);
    assert!(page.body.contains("data-page=\"dir\""), "{}", page.body);
    assert!(!page.body.contains("data-roots-grid"), "{}", page.body);
    assert!(!page.body.contains("data-page=\"roots\""), "{}", page.body);
    assert!(page.body.contains("class=\"topbar\""), "{}", page.body);

    let multi = multi_state(&NAMES[..2]);
    let unknown = get(&multi, "/nope/").await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);
    assert!(
        unknown.body.contains("data-error-page=\"1\""),
        "{}",
        unknown.body
    );
    assert!(
        unknown.body.contains("data-page=\"other\""),
        "{}",
        unknown.body
    );
    assert!(
        !unknown.body.contains("id=\"nav-panel\""),
        "{}",
        unknown.body
    );
    assert!(
        !unknown.body.contains("id=\"nav-toggle\""),
        "{}",
        unknown.body
    );
    assert!(
        unknown.body.contains("class=\"topbar\""),
        "{}",
        unknown.body
    );
    assert!(
        unknown
            .body
            .contains("data-islands=\"appearance totop scrollbar\""),
        "{}",
        unknown.body
    );
    assert!(unknown.body.contains("href=\"/\""), "{}", unknown.body);
    // Root home and encoded root redirect.
    let encoded = url_segment(NAMES[0]);
    let home = get(&multi, &format!("/{encoded}/")).await;
    assert_eq!(home.status, StatusCode::OK);
    assert!(home.body.contains("data-page=\"dir\""), "{}", home.body);
    let redirect = get(&multi, &format!("/{encoded}")).await;
    assert_eq!(redirect.status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(redirect.header("location"), format!("/{encoded}/"));
}

#[tokio::test]
async fn selection_page_page_api_returns_native_document_and_head_is_empty() {
    let state = multi_state(&NAMES[..2]);
    let api = request(
        &state,
        Method::GET,
        "/",
        &[("X-Mirador-Page", "1"), ("accept", "application/json")],
    )
    .await;
    assert_eq!(api.status, StatusCode::OK);
    let json: serde_json::Value = serde_json::from_str(&api.body).expect("page API JSON");
    assert_eq!(
        json,
        serde_json::json!({ "kind": "document", "status": 200 })
    );
    assert!(
        api.header("set-cookie").contains("mirador_shell_bypass="),
        "{}",
        api.header("set-cookie")
    );

    let head = request(&state, Method::HEAD, "/", &[]).await;
    assert_eq!(head.status, StatusCode::OK);
    assert!(head.body.is_empty());
    assert!(head.header("content-type").starts_with("text/html"));
    assert!(head.headers.get("content-length").is_some());
}

#[tokio::test]
async fn selection_page_escapes_root_names_and_encodes_links() {
    // Root names are restricted by RootName::parse, but markup escaping and URL
    // segment encoding must still be independent of that validation.
    let state = multi_state(&["a_b-c.d", "Design 2026", "设计稿"]);
    let page = get(&state, "/").await;
    assert_eq!(
        root_hrefs(&page.body),
        vec![
            "/a_b-c.d/",
            "/Design%202026/",
            "/%E8%AE%BE%E8%AE%A1%E7%A8%BF/"
        ]
    );
    assert!(
        !page.body.contains("Design 2026/"),
        "spaces must be URL-encoded in hrefs"
    );
    assert!(
        page.body.contains("data-root-name=\"Design 2026\""),
        "{}",
        page.body
    );
}

/// Percent-encode one path segment the way the server does for root links.
fn url_segment(text: &str) -> String {
    let mut out = String::new();
    for byte in text.as_bytes() {
        match *byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => out.push(*byte as char),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}
