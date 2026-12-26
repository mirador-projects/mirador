//! UI-03: fixed main island, internal scroll, custom scrollbar and back-to-top.

use super::common::*;

#[test]
fn fixed_shell_and_single_scroll_container_css() {
    let css = normalized_css();
    for needle in [
        "@media (min-width: 901px) { html, body { height: 100%; overflow-x: auto; overflow-y: hidden; }",
        ".app { height: 100vh; height: 100dvh; display: flex; flex-direction: column; padding-top: 12px; padding-bottom: 16px; }",
        ".shell { flex: 1 1 auto; min-height: 0; margin-top: var(--island-gap); }",
        ".main { height: 100%; min-height: 0; }",
        ".content-card { height: 100%; overflow-x: hidden; overflow-y: auto; overscroll-behavior-x: auto; overscroll-behavior-y: none; }",
        ".toc-rail { position: static; height: 100%; max-height: none; }",
        ".shell.has-toc .toc-island { height: 100%; max-height: none; }",
        ".app .content-card { flex: 1 1 auto; width: 100%; height: auto; min-height: 0; overflow-x: hidden; overflow-y: auto;",
    ] {
        assert!(css.contains(needle), "CSS missing {needle}");
    }
    // The island body is the only custom scroll surface; the page never scrolls.
    assert!(
        css.contains(".content-card { width: 100%; max-width: none; margin: 0; overflow: hidden;")
    );
}

#[test]
fn custom_scrollbar_track_thumb_and_fade_css() {
    let css = normalized_css();
    for needle in [
        ".card-scrollbar { position: absolute; z-index: 4; width: 10px; opacity: 0; transition: opacity .12s ease; touch-action: none; }",
        ".card-scrollbar.is-scrolling, .card-scrollbar.is-dragging { opacity: 1; }",
        ".card-scrollbar-thumb { position: absolute; left: 2px; width: 6px; min-height: 24px; border-radius: 999px; background: var(--border-strong); }",
        ".card-scrollbar.is-dragging .card-scrollbar-thumb { background: var(--muted); }",
        "body.has-card-scrollbar .content-card { scrollbar-width: none; } body.has-card-scrollbar .content-card::-webkit-scrollbar { width: 0; height: 0; }",
        ".totop { position: fixed; right: 22px; bottom: 22px; width: 38px; height: 38px;",
        "@media (hover: hover) { .card-scrollbar:hover { opacity: 1; } }",
    ] {
        assert!(css.contains(needle), "CSS missing {needle}");
    }
}

#[test]
fn back_to_top_and_toc_rail_rules() {
    let css = normalized_css();
    assert!(css.contains("@media (min-width: 1100px) and (max-width: 1279px) {"));
    assert!(
        css.contains("body[data-has-toc=\"1\"] .totop { right: calc(var(--toc-rail) + 22px); }")
    );
    assert!(css.contains("body[data-has-toc=\"1\"] .totop { display: none; }"));
    assert!(css.contains(
        ".toc-top { flex: 0 0 auto; display: flex; align-items: center; justify-content: center;"
    ));
    assert!(css.contains(".toc-island-list { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding: 10px 8px 8px; }"));
}

#[test]
fn source_minimap_and_lightweight_boundaries_css() {
    let css = normalized_css();
    for needle in [
        "body[data-page=\"source\"] { --minimap-reserve: calc(var(--minimap-width) + var(--minimap-gap) + 28px); }",
        "body[data-page=\"source\"][data-source-lite=\"1\"] { --minimap-reserve: 0px; }",
        "body[data-page=\"source\"] .source-wrap { margin-right: var(--minimap-reserve, 0px); }",
        "@media (max-width: 900px) { .minimap { display: none; } }",
        ".minimap { position: absolute; top: 0; z-index: 3; width: var(--minimap-width);",
        ".minimap-view { position: absolute; left: 0; right: 0; top: 0; height: 0;",
        ".minimap.is-scrolling .minimap-view { opacity: 1; }",
        "--minimap-width: 120px;",
        "--minimap-gap: 8px;",
    ] {
        assert!(css.contains(needle), "CSS missing {needle}");
    }
    assert!(css.contains("@media (min-width: 1100px) and (max-width: 1279px) {"));
}

#[test]
fn print_and_no_js_boundaries_css() {
    let css = normalized_css();
    assert!(css.contains("@media print { html, body { height: auto; overflow: visible; } .app { height: auto; display: block; } .content-card { height: auto; overflow: visible; } }"));
    assert!(css.contains(".topbar, .nav-panel, .nav-scrim, .page-head, .doc-head, .island-head, .gap-crumb, .find-panel, .toc-rail, .toc-inline, .media-viewer, .totop, .code-bar, .card-scrollbar { display: none !important; }"));
    assert!(css.contains("html.no-js .appearance-toggle, html.no-js .instance-toggle, html.no-js .instance-pop, html.no-js .toc-rail, html.no-js .toc-inline, html.no-js .search-pop { display: none !important; }"));
    assert!(css.contains(".topbar, .gap-crumb, .nav-panel, .nav-scrim, .island-head, .toc-rail, .toc-island, .toc-inline, .media-viewer, .totop, .code-bar, .card-scrollbar { display: none !important; }"));
}

#[tokio::test]
async fn every_page_kind_mounts_totop_and_scrollbar_islands() {
    let state = state("UI-03");
    let doc = get(&state, "/doc.md").await.body;
    assert!(doc.contains("data-totop=\"1\""));
    assert!(doc.contains("data-islands=\"appearance nav search islandhead more totop scrollbar filetools toc code linetarget media export\""));
    assert!(doc.contains("data-page=\"doc\""));
    assert!(doc.contains("class=\"content-card doc-card\""));

    let no_toc = get(&state, "/no-toc.md").await.body;
    assert!(no_toc.contains("data-totop=\"1\"") && no_toc.contains("scrollbar"));
    assert!(no_toc.contains("data-page=\"doc\""));

    let dir = get(&state, "/").await.body;
    assert!(dir.contains("data-page=\"dir\""));
    assert!(dir.contains("appearance nav search dirrows dirzip media more totop scrollbar"));

    let search = get(&state, "/search?__mirador=search&q=scroll").await.body;
    assert!(search.contains("data-page=\"search\""));
    assert!(search.contains("appearance nav search totop scrollbar"));

    let missing = get(&state, "/missing").await.body;
    assert!(missing.contains("data-page=\"other\""));
    assert!(missing.contains("<div class=\"content-card\">"));
    assert!(missing.contains("appearance nav search totop scrollbar"));

    // Empty directory state also lives inside the scrollable content card.
    let temp = tempfile::tempdir().unwrap();
    std::fs::create_dir(temp.path().join("empty")).unwrap();
    let empty_state = state_for(temp.path());
    let empty = get(&empty_state, "/empty/").await.body;
    assert!(
        empty.contains("data-empty-state=\"shallow\""),
        "empty markup: {empty}"
    );
    assert!(empty.contains("appearance nav search dirrows dirzip media more totop scrollbar"));
}

#[tokio::test]
async fn source_pages_expose_minimap_only_when_not_lightweight() {
    let state = state("UI-03");
    let normal = get(&state, "/code.js").await.body;
    assert!(normal.contains("data-page=\"source\""));
    assert!(normal.contains("data-islands=\"appearance nav search islandhead more totop scrollbar filetools source minimap\""));
    assert!(!normal.contains("data-source-lite=\"1\""));
    assert!(normal.contains("class=\"source-wrap\""));
    assert!(!normal.contains("toc-rail"));

    // --max-preview small enough for code.js to become lightweight.
    let lite_state = state_with(&fixture_root("UI-03"), 300);
    let lite = get(&lite_state, "/code.js").await.body;
    assert!(lite.contains("data-source-lite=\"1\""));
    assert!(lite.contains(
        "data-islands=\"appearance nav search islandhead more totop scrollbar filetools\""
    ));
    let lite_islands = attr(&lite, "data-islands");
    assert!(!lite_islands.contains("minimap") && !lite_islands.contains("source"));
    assert!(!lite.contains("class=\"minimap\"") && !lite.contains("find-panel"));
    assert!(lite.contains("<div class=\"source-wrap\" data-source-lite=\"1\">"));
    // A small file stays normal source under the same threshold.
    let small = get(&lite_state, "/short.js").await.body;
    assert!(!small.contains("data-source-lite=\"1\""));
    assert!(small.contains("minimap") && small.contains("find-panel"));
}
