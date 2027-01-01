//! UI-03: fixed main island, internal scroll, custom scrollbar and back-to-top.

use super::common::*;

fn page_islands(html: &str) -> Vec<&str> {
    attr(html, "data-islands").split_whitespace().collect()
}

/// Feature-focused island check: the complete page-kind manifests are pinned
/// by the UI-01/UI-10 contract tests, so UI-03 asserts only the islands it
/// mounts or must exclude.
fn assert_page_islands(html: &str, present: &[&str], absent: &[&str]) {
    let tokens = page_islands(html);
    for island in present {
        assert!(
            tokens.contains(island),
            "islands missing {island}: {tokens:?}"
        );
    }
    for island in absent {
        assert!(
            !tokens.contains(island),
            "islands must not include {island}: {tokens:?}"
        );
    }
}

#[test]
fn fixed_shell_and_single_scroll_container_css() {
    let css = normalized_css();
    for needle in [
        "@media (min-width: 901px) { html:has(.app), body:has(.app) { height: 100%; overflow-x: auto; overflow-y: hidden; }",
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
        ".card-scrollbar-thumb { position: absolute; left: 2px; width: 6px; min-height: 24px; border-radius: 999px; }",
        ".card-scrollbar-thumb { background: var(--md-sys-color-outline-variant); }",
        ".card-scrollbar.is-dragging .card-scrollbar-thumb { background: var(--md-sys-color-outline); }",
        "body.has-card-scrollbar .content-card { scrollbar-width: none; } body.has-card-scrollbar .content-card::-webkit-scrollbar { width: 0; height: 0; }",
        ".totop { right: 22px; bottom: 22px; cursor: pointer; line-height: 1; }",
        ".totop { position: fixed; width: 44px; height: 44px; }",
        ".totop { border: 0; border-radius: var(--md-sys-shape-corner-large); background: var(--md-sys-color-primary-container); color: var(--md-sys-color-on-primary-container); box-shadow: var(--md-sys-elevation-2); }",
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
    assert!(css.contains(".toc-island-list { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; overflow: auto; }"));
    assert!(css.contains("@media screen and (min-width: 1280px) { .toc-island-list { padding: 10px 8px 8px; gap: 2px; } }"));
}

#[test]
fn source_minimap_and_lightweight_boundaries_css() {
    let css = normalized_css();
    // The 900px hide rule, minimap positioning, scroll opacity and lightweight
    // reserve zeroing are pinned in tests/check-source-contracts.mjs (SRC-04);
    // here we keep the shell-layout pieces that script does not cover.
    for needle in [
        "body[data-page=\"source\"] { --minimap-reserve: calc(var(--minimap-width) + var(--minimap-gap) + 28px); }",
        "body[data-page=\"source\"] .source-wrap { margin-right: var(--minimap-reserve, 0px); }",
        ".minimap-view { position: absolute; left: 0; right: 0; top: 0; height: 0;",
        "--minimap-width: 120px;",
        "--minimap-gap: 8px;",
    ] {
        assert!(css.contains(needle), "CSS missing {needle}");
    }
    assert!(css.contains("@media (min-width: 1100px) and (max-width: 1279px) {"));
}

#[test]
fn print_and_component_boundaries_css() {
    let css = normalized_css();
    assert!(css.contains("@media print { html, body { height: auto; overflow: visible; } html:has(.app), body:has(.app) { height: auto; overflow: visible; } .app { height: auto; display: block; } .content-card { height: auto; overflow: visible; } }"));
    // The shell-chrome print hiding selector is pinned in
    // tests/check-source-contracts.mjs (EXP-02); keep the component-layer
    // print boundaries here.
    assert!(css.contains(".topbar, .gap-crumb, .nav-panel, .nav-scrim, .island-head, .toc-rail, .toc-island, .toc-inline, .media-viewer, .totop, .code-bar, .card-scrollbar { display: none !important; }"));
    assert!(!css.contains(".search-pop"));
}

#[test]
fn old_search_tokens_are_absent_new_gs_runtime_is_bundled_and_find_runtime_is_kept() {
    let js = String::from_utf8_lossy(mirador::test_support::assets::APP_JS);
    for gone in [
        "search-pop",
        "search-open",
        "search-input",
        "search-form",
        "search-more",
        "search-page-form",
        "search-wrap",
        "search-submit",
    ] {
        assert!(
            !js.contains(gone),
            "removed search runtime token still bundled: {gone}"
        );
    }
    for added in [
        "gs-trigger",
        "gs-overlay",
        "gs-input",
        "gs-results",
        "gs-opt-",
    ] {
        assert!(
            js.contains(added),
            "new global search runtime missing: {added}"
        );
    }
    for kept in [
        "find-panel",
        "find-open",
        "find-input",
        "find-count",
        "find-hit",
        "mark.find-hit",
    ] {
        assert!(
            js.contains(kept),
            "find runtime token missing from bundle: {kept}"
        );
    }
}

#[test]
fn find_panel_styles_are_present() {
    let css = normalized_css();
    for needle in [
        ".island-head .find-panel {",
        ".find-input {",
        ".find-count {",
        "mark.find-hit {",
        "mark.find-hit.is-active {",
    ] {
        assert!(css.contains(needle), "find style missing: {needle}");
    }
}

#[tokio::test]
async fn every_page_kind_mounts_totop_and_scrollbar_islands() {
    let state = state("UI-03");
    let doc = get(&state, "/doc.md").await.body;
    assert!(doc.contains("data-totop=\"1\""));
    assert_page_islands(
        &doc,
        &["totop", "scrollbar", "nav", "appearance"],
        &["media"],
    );
    assert!(doc.contains("data-page=\"doc\""));
    assert!(doc.contains("class=\"content-card doc-card\""));

    let no_toc = get(&state, "/no-toc.md").await.body;
    assert!(no_toc.contains("data-totop=\"1\""));
    assert_page_islands(&no_toc, &["totop", "scrollbar", "nav"], &["media"]);
    assert!(no_toc.contains("data-page=\"doc\""));

    let dir = get(&state, "/").await.body;
    assert!(dir.contains("data-page=\"dir\""));
    assert_page_islands(
        &dir,
        &["dirrows", "dirzip", "totop", "scrollbar"],
        &["toc", "filetools", "media"],
    );

    // The removed /search route is now an ordinary error page.
    let removed_search = get(&state, "/search?__mirador=search&q=scroll").await;
    assert_eq!(removed_search.status, 404);
    assert!(removed_search.body.contains("data-page=\"other\""));
    assert_page_islands(
        &removed_search.body,
        &["totop", "scrollbar", "nav", "appearance"],
        &["toc", "islandhead", "dirrows", "source", "media"],
    );

    let missing = get(&state, "/missing").await.body;
    assert!(missing.contains("data-page=\"other\""));
    assert!(missing.contains("<div class=\"content-card\">"));
    assert_page_islands(
        &missing,
        &["totop", "scrollbar", "nav", "appearance"],
        &["toc", "islandhead", "dirrows", "source", "media"],
    );

    // Empty directory state also lives inside the scrollable content card.
    let temp = tempfile::tempdir().unwrap();
    std::fs::create_dir(temp.path().join("empty")).unwrap();
    let empty_state = state_for(temp.path());
    let empty = get(&empty_state, "/empty/").await.body;
    assert!(
        empty.contains("data-empty-state=\"shallow\""),
        "empty markup: {empty}"
    );
    // Empty directories have no rows: `dirrows`/`dirzip` stay unmounted so
    // no return-position record is consumed (BRW-03/BRW-04, D8).
    assert_page_islands(
        &empty,
        &["totop", "scrollbar"],
        &["toc", "filetools", "media", "dirrows", "dirzip"],
    );

    // A directory containing only subdirectories has rows (dirrows/dirzip mount)
    // but no file row action or island head as a `.more-menu` root, so `more`
    // must not be listed either.
    let only_dirs = tempfile::tempdir().unwrap();
    std::fs::create_dir(only_dirs.path().join("nested")).unwrap();
    let only_dirs_state = state_for(only_dirs.path());
    let only_dirs_html = get(&only_dirs_state, "/").await.body;
    assert!(
        only_dirs_html.contains("class=\"dir-row\""),
        "subdirectory row missing: {only_dirs_html}"
    );
    assert_page_islands(
        &only_dirs_html,
        &["dirrows", "dirzip", "totop", "scrollbar"],
        &["more", "toc", "filetools", "media"],
    );
}

#[tokio::test]
async fn source_pages_expose_minimap_only_when_not_lightweight() {
    let state = state("UI-03");
    let normal = get(&state, "/code.js").await.body;
    assert!(normal.contains("data-page=\"source\""));
    assert_page_islands(
        &normal,
        &["filetools", "source", "minimap", "totop", "scrollbar"],
        &["toc", "code", "linetarget", "export", "media"],
    );
    assert!(!normal.contains("data-source-lite=\"1\""));
    assert!(normal.contains("class=\"source-wrap\""));
    assert!(!normal.contains("toc-rail"));

    // --max-preview small enough for code.js to become lightweight.
    let lite_state = state_with(&fixture_root("UI-03"), 300);
    let lite = get(&lite_state, "/code.js").await.body;
    assert!(lite.contains("data-source-lite=\"1\""));
    assert_page_islands(
        &lite,
        &["filetools", "totop", "scrollbar"],
        &[
            "source",
            "minimap",
            "toc",
            "code",
            "linetarget",
            "export",
            "media",
        ],
    );
    let lite_islands = attr(&lite, "data-islands");
    assert!(!lite_islands.contains("minimap") && !lite_islands.contains("source"));
    assert!(!lite.contains("class=\"minimap\"") && !lite.contains("find-panel"));
    assert!(!lite.contains("find-open") && !lite.contains("search-open"));
    assert!(lite.contains("<div class=\"source-wrap\" data-source-lite=\"1\">"));
    // A small file stays normal source under the same threshold.
    let small = get(&lite_state, "/short.js").await.body;
    assert!(!small.contains("data-source-lite=\"1\""));
    assert!(small.contains("minimap") && small.contains("find-panel"));
    assert!(small.contains("find-open"));
    assert!(!small.contains("search-open"));
}
