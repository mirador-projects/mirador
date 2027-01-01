//! UI-02: responsive breakpoints, mobile collapse and touch rules.
//!
//! Geometry and interaction live in the browser scenario; this module pins the
//! CSS branches and the viewport/server contract the browser asserts against.

use super::common::*;

#[test]
fn fixed_internal_scroll_applies_on_both_sides_of_900() {
    let css = normalized_css();
    // Desktop (≥901) and mobile (≤900) both keep the page body fixed and let
    // the main island scroll internally.
    assert!(css.contains("@media (min-width: 901px) { html:has(.app), body:has(.app) { height: 100%; overflow-x: auto; overflow-y: hidden; }"));
    assert!(css.contains(".content-card { height: 100%; overflow-x: hidden; overflow-y: auto; overscroll-behavior-x: auto; overscroll-behavior-y: none;"));
    assert!(css.contains(
        "@media screen and (max-width: 900px) { html:has(.app), body:has(.app) { height: 100%; overflow-x: auto; overflow-y: hidden; }"
    ));
    assert!(css.contains(
        ".app .content-card { flex: 1 1 auto; width: 100%; height: auto; min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior-x: auto; overscroll-behavior-y: none; scrollbar-width: none; }"
    ));
    assert!(css.contains(".app .content-card::-webkit-scrollbar { width: 0; height: 0; }"));
    assert!(css.contains(".app { height: 100vh; height: 100dvh; min-height: 0; display: flex; flex-direction: column; padding: 10px 10px 12px; }"));
}

#[test]
fn island_head_collapses_on_mobile_and_rebinds_above_900() {
    let css = normalized_css();
    assert!(css.contains("html.js .island-head > .island-actions { display: none; }"));
    assert!(css.contains("html.js .island-head > .island-more { display: flex; }"));
    assert!(css.contains("html.js .island-head > .island-meta { display: none; }"));
    assert!(css.contains(
        "html.js .island-head[data-has-meta=\"1\"] > .island-meta-menu { display: flex; }"
    ));
    assert!(css.contains(".island-more .more-btn { width: auto; height: 36px; min-height: 36px;"));
    assert!(
        css.contains(".island-meta-menu .more-btn { width: auto; height: 36px; min-height: 36px;")
    );
    assert!(css.contains(".island-more .more-btn .more-label, .island-meta-menu .more-btn .more-label { display: inline; }"));
    assert!(css.contains(".island-head.is-collapsed .island-actions { display: none; }"));
    assert!(css.contains(".island-head.is-collapsed .island-more { display: flex; }"));
    assert!(css.contains(".island-head.is-meta-collapsed .island-meta-menu { display: flex; }"));
    assert!(css.contains("@media screen and (max-width: 420px) { .island-meta-item[data-icon]::before { display: none; } }"));
    // Before JS runs on mobile the server markup still exposes actions and meta.
    assert!(!css.contains("html.no-js .island-actions"));
    assert!(!css.contains("html.no-js .island-meta"));
}

#[test]
fn directory_rows_switch_columns_and_action_labels_at_720() {
    let css = normalized_css();
    assert!(css.contains(".dir-head { display: grid;"));
    assert!(css.contains(".dir-row { display: grid;"));
    assert!(css.contains(
        ".dir-head, .dir-row { grid-template-columns: 44px minmax(0, 1fr) 92px 140px 96px; gap: 12px; padding: 0 12px; }"
    ));
    // ≤720 hides the table header and shows the sticky sort toolbar instead.
    assert!(css.contains("@media screen and (max-width: 720px) { .dir-head { display: none; }"));
    assert!(css.contains(
        ".dir-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; box-sizing: border-box; width: 100%; min-height: 56px; padding: 6px 24px; position: sticky; top: var(--dir-head-top); z-index: 5;"
    ));
    assert!(css.contains(
        "body[data-page=\"dir\"] .content-card > .island-head + .dir-toolbar { top: calc(var(--dir-head-top) + 60px); }"
    ));
    assert!(css.contains(".dir-row { grid-template-columns: 40px minmax(0, 1fr) auto;"));
    assert!(css.contains(".dir-row > .nm { grid-column: 2; grid-row: 1; display: block; overflow: visible; overflow-wrap: anywhere; text-overflow: clip; white-space: normal;"));
    assert!(
        css.contains(".dir-row .dl { width: auto; min-width: 36px; padding: 0 6px; gap: 4px; }")
    );
    assert!(css.contains(".dir-row .dl-label { display: inline; font-size: 12px; }"));
    // Mobile is where size/time move under the name; desktop keeps five columns.
    assert!(css.contains(".dir-row > .meta-size { display: block; grid-column: 2; grid-row: 2;"));
    assert!(css.contains(".dir-row > .meta-time { display: block; grid-column: 2; grid-row: 3;"));
    assert!(css.contains(".dir-row > .row-actions { grid-column: 3; grid-row: 1 / span 3;"));

    // Mobile sort toolbar, bottom sheet and touch targets.
    for needle in [
        ".dir-toolbar { display: none; }",
        ".dir-sort-open { flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 44px; padding: 0 16px; border: 0; border-radius: var(--md-sys-shape-corner-full);",
        ".dir-sort-open:disabled { opacity: .62; cursor: default; }",
        ".dir-sheet-scrim { position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 1000; background: rgba(0, 0, 0, .32);",
        ".dir-sheet { position: fixed; left: 50%; bottom: 0; z-index: 1001; box-sizing: border-box; width: 100%; max-width: 520px; max-height: 88vh; max-height: 88dvh;",
        "border-radius: 28px 28px 0 0;",
        ".dir-sheet.is-open { transform: translate(-50%, 0); }",
        ".dir-radio-row { display: flex; align-items: center; gap: 12px; box-sizing: border-box; width: 100%; min-height: 48px;",
        ".dir-segment { height: 48px; padding: 0 16px; border: 1px solid var(--md-sys-color-outline);",
        ".dir-sheet-done { width: 100%; height: 48px; border: 0; border-radius: 9999px;",
        ".dir-toolbar, .dir-sheet, .dir-sheet-scrim { display: none !important; }",
    ] {
        assert!(css.contains(needle), "mobile sort CSS missing {needle}");
    }
}

#[test]
fn toc_and_nav_modes_change_only_at_their_breakpoints() {
    let css = normalized_css();
    assert!(css.contains(".toc-inline { display: block; width: 100%;"));
    assert!(css.contains(".toc-rail { display: none; position: sticky; top: var(--shell-top); width: var(--toc-rail);"));
    assert!(css.contains(".toc-island { display: none; }"));
    assert!(css.contains("@media (min-width: 1100px) and (max-width: 1279px) { .shell.has-toc:not(.no-toc) { grid-template-columns: minmax(0, 1fr) var(--toc-rail); }"));
    assert!(css.contains(
        ".shell.has-toc .toc-rail { display: block; } .shell.has-toc .toc-inline { display: none; }"
    ));
    assert!(css.contains("@media screen and (min-width: 1280px) {"));
    assert!(css.contains(".shell.has-toc .toc-island { display: flex; flex-direction: column;"));
    assert!(css.contains(".shell.has-toc .toc-rail-btn, .shell.has-toc .toc-ticks, .shell.has-toc .toc-tip, .shell.has-toc .toc-pop { display: none; }"));
    assert!(css.contains("--toc-rail: 24px;"));
    // Navigation is an overlay at both sizes and never reflows the shell.
    assert!(css.contains(".nav-panel { display: none; position: fixed; top: 84px; left: 16px; z-index: 45; width: 300px;"));
    assert!(css.contains(
        "html[data-nav-open=\"1\"] .nav-panel { display: flex; flex-direction: column; }"
    ));
    assert!(css.contains("@media (max-width: 900px) { .nav-panel { top: 0; left: 0; bottom: 0; width: 292px; max-height: none; z-index: 50; } html[data-nav-open=\"1\"] .nav-scrim { display: block; } }"));
    assert!(css.contains("@media (max-width: 900px) { .nav-panel { border-radius: 0 var(--md-sys-shape-corner-large) var(--md-sys-shape-corner-large) 0; } }"));
}

#[test]
fn hover_styles_are_gated_and_row_actions_never_depend_on_hover() {
    let css = normalized_css();
    assert!(css.contains("@media (hover: hover) { .dir-row:hover { background: var(--md-sys-color-surface-container-high); border-color: transparent; } }"));
    assert!(css.contains("@media (hover: hover) { .dir-row .dl:hover {"));
    assert!(css.contains("@media (hover: hover) { .island-actions .action:hover::after, .island-more .more-btn:hover::after"));
    assert!(css.contains(
        "html { -webkit-text-size-adjust: 100%; -webkit-tap-highlight-color: transparent; }"
    ));
    // Row download actions are visible without a hover-capable pointer.
    assert!(css.contains(".dir-row .dl { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px;"));
    assert!(!css.contains(".dir-row .dl { opacity: 0"));
    assert!(css.contains("@media (max-width: 900px) { .topbar { padding: 8px 12px; gap: 8px; }"));
    assert!(css.contains(".dir-row .dl { opacity: 1; } .action span { display: none; }"));
    // Current shell has no `@media (hover: none)` branch: touch falls back to
    // the unconditional base styles and hover-only rules simply do not match.
    assert!(
        !css.contains("@media (hover: none)"),
        "hover styles are gated by @media (hover: hover)"
    );
}

#[test]
fn long_breadcrumb_and_topbar_title_have_mobile_bounds() {
    let css = normalized_css();
    assert!(
        css.contains(
            ".crumbs { display: flex; align-items: center; flex-wrap: wrap; min-width: 0;"
        )
    );
    assert!(css.contains(".crumbs { gap: 2px;"));
    assert!(css.contains(".gap-crumb .crumbs { width: max-content; max-width: 100%; margin: 0; flex-wrap: wrap; row-gap: 4px; overflow-wrap: anywhere; }"));
    // ≤900: the full name moves under the bar into the breadcrumb current item
    // (one full-width row, 16px/1.4, no line clamp, anywhere wrapping).
    assert!(css.contains("body:has(.gap-crumb .crumbs .current) .topbar-title { display: none; }"));
    assert!(css.contains(".topbar { flex-wrap: nowrap; }"));
    assert!(css.contains(
        ".topbar-title { position: static; left: auto; top: auto; transform: none; flex: 1 1 auto; min-width: 0; max-width: none; text-align: center; }"
    ));
    assert!(css.contains(".gap-crumb { align-items: flex-start; padding: 4px 8px 6px; }"));
    assert!(css.contains(".gap-crumb .crumbs { width: 100%; row-gap: 2px; }"));
    assert!(css.contains(
        ".gap-crumb .crumbs .current { flex: 1 0 100%; box-sizing: border-box; margin-top: 0; padding: 2px 6px 4px;"
    ));
    assert!(css.contains(
        "font: var(--md-sys-typescale-title-medium); font-weight: 600; line-height: 1.4; white-space: normal; overflow-wrap: anywhere; word-break: break-word;"
    ));
    assert!(
        !css.contains("max-width: 44vw"),
        "mobile title no longer uses the 44vw clamp"
    );
    assert!(
        !css.contains(":has(.roots-back)"),
        "roots-back no longer needs a title special case"
    );
    assert!(css.contains(".topbar-title h1 { margin: 0; padding: 0; border: 0; font-size: 20px; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }"));
    assert!(css.contains(".topbar-title h1 { color: var(--md-sys-color-on-surface); font: var(--md-sys-typescale-title-medium); font-weight: 500; letter-spacing: 0; }"));
    assert!(css.contains(".island-head { align-items: center; }"));
}

#[tokio::test]
async fn page_markup_is_viewport_ready_and_js_agnostic() {
    let state = state("UI-02");
    let body = get(&state, "/doc.md").await.body;
    assert!(
        body.contains("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">")
    );
    // Server markup has the full island head; collapse is a JS/CSS enhancement.
    assert!(body.contains("<div class=\"island-head\" data-has-meta=\"1\">"));
    assert_eq!(body.matches("<div class=\"island-actions\">").count(), 1);
    assert_eq!(body.matches("class=\"action").count(), 7);
    assert!(body.contains("class=\"island-meta\""));
    assert!(body.contains("more-menu island-more") && body.contains("more-menu island-meta-menu"));
    // The responsive chrome islands (head + overflow menu) are the ones this
    // matrix collapses; the media viewer is a global service, not an island.
    let body_islands = attr(&body, "data-islands");
    let body_tokens: Vec<&str> = body_islands.split_whitespace().collect();
    assert!(
        body_tokens.contains(&"islandhead") && body_tokens.contains(&"more"),
        "responsive islands missing: {body_islands}"
    );
    assert!(
        !body_tokens.contains(&"media"),
        "media must not be a page island: {body_islands}"
    );
    assert!(!body.contains("search-open") && !body.contains("search-pop"));
    assert!(body.contains("id=\"find-open\"") && body.contains("id=\"find-panel\""));
    // Both the directory table and the long-name fixture exist for the matrix.
    let dir = get(&state, "/").await.body;
    assert!(dir.contains("class=\"dir-row\""));
    assert!(dir.contains("class=\"dir-head\""));
    // Mobile sorting skeleton is server-rendered; initial aria-sort matches
    // the default 名称 · 升序 summary.
    assert!(
        dir.contains("data-dir-toolbar")
            && dir.contains("data-dir-sort-value>名称 · 升序")
            && dir.contains("data-icon=\"swap_vert\"")
            && dir.contains("aria-controls=\"dir-sort-sheet\" aria-expanded=\"false\" disabled")
            && dir.contains("id=\"dir-sort-sheet\"")
            && dir.contains("aria-sort=\"ascending\""),
        "{dir}"
    );
    let long = get(&state, "/%E9%9D%9E%E5%B8%B8%E9%95%BF%E7%9A%84%E7%9B%AE%E5%BD%95%E5%90%8D%E7%A7%B0%E7%94%A8%E6%9D%A5%E9%AA%8C%E8%AF%81%E7%A7%BB%E5%8A%A8%E7%AB%AF%E9%9D%A2%E5%8C%85%E5%B1%91%E8%87%AA%E5%8A%A8%E6%8D%A2%E8%A1%8C/another-very-long-directory-name/very-long-document-name-for-breadcrumb.md").await;
    assert_eq!(long.status, 200);
    assert!(
        long.body
            .contains("<span class=\"current\">very-long-document-name-for-breadcrumb.md</span>")
    );
    // The mobile title is the breadcrumb current item, so pages that hide the
    // topbar title still carry both hooks in the server markup.
    assert!(
        long.body.contains(
            "<div class=\"topbar-title\"><h1>very-long-document-name-for-breadcrumb.md</h1></div>"
        ),
        "{body}"
    );
    assert!(
        body.contains("<div class=\"topbar-title\"><h1>doc.md</h1></div>")
            && body.contains("<span class=\"current\">doc.md</span>"),
        "{body}"
    );
}
