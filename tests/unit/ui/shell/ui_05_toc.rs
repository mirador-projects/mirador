//! UI-05: table-of-contents island/rail/inline shell, heading IDs and thin rail.

use super::common::*;

fn page_islands(html: &str) -> Vec<&str> {
    attr(html, "data-islands").split_whitespace().collect()
}

/// Feature-focused island check: the complete page-kind manifests are pinned
/// by the UI-01/UI-10 contract tests, so UI-05 asserts only the islands that
/// select the TOC/document chrome.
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
fn toc_modes_and_island_rules_css() {
    let css = normalized_css();
    for needle in [
        ".toc-inline { display: block; width: 100%; max-width: var(--read-width); margin: 16px 0 0; padding: 0 30px; }",
        ".toc-inline[hidden] { display: none; }",
        ".toc-list { display: flex; flex-direction: column; gap: 1px; margin-top: 8px; }",
        ".toc-link.toc-h3 { padding-left: 28px; font-size: 13px; } .toc-link.toc-h4 { padding-left: 40px; font-size: 13px; }",
        ".toc-link.toc-h5 { padding-left: 52px; font-size: 12px; } .toc-link.toc-h6 { padding-left: 64px; font-size: 12px; }",
        ".toc-rail { display: none; position: sticky; top: var(--shell-top); width: var(--toc-rail); min-height: 220px; padding: 2px 0; }",
        ".toc-rail[hidden] { display: none; }",
        ".toc-rail-btn { z-index: 2; display: grid; place-items: center; width: 24px; height: 28px; padding: 0; background: transparent; }",
        ".icon-btn, .action, .nav-row, .dir-sort, .appearance-opt, .export-choice, .media-btn, .toc-link, .toc-top, .toc-rail-btn, .toc-close, .dir-row .dl { position: relative; isolation: isolate; }",
        ".toc-ticks { position: relative; display: flex; flex-direction: column; align-items: center; max-height: calc(100vh - 136px); max-height: calc(100dvh - 136px); overflow-y: auto; overscroll-behavior: contain; padding-top: 8px; }",
        ".toc-tick.is-h1::before { width: 13px; } .toc-tick.is-h2::before { width: 11px; } .toc-tick.is-h3::before { width: 6px; } .toc-tick.is-h4::before { width: 5px; } .toc-tick.is-h5::before { width: 4px; } .toc-tick.is-h6::before { width: 3px; }",
        ".toc-pop { position: absolute; top: 0; right: calc(100% + 9px); z-index: 20; width: 238px; max-height: min(62vh, 520px); overflow: auto;",
        ".toc-tip { position: absolute; right: calc(100% + 10px); z-index: 30; width: max-content; max-width: 260px;",
        "@media (min-width: 1100px) and (max-width: 1279px) { .shell.has-toc:not(.no-toc) { grid-template-columns: minmax(0, 1fr) var(--toc-rail); }",
        ".shell.has-toc .toc-rail { position: relative; top: 0; }",
        "@keyframes toc-island-in { from { opacity: 0; transform: translateX(14px); } to { opacity: 1; transform: none; } }",
        "body[data-has-toc=\"1\"] .shell.has-toc:not(.no-toc) .toc-island { animation: toc-island-in .24s ease-out; }",
        "@media (prefers-reduced-motion: reduce) { body[data-has-toc=\"1\"] .shell.has-toc:not(.no-toc) .toc-island { animation: none; } }",
        ".toc-rail-btn:focus, .toc-tick:focus { outline: none; }",
        ".toc-top:focus-visible, .toc-close:focus-visible, .toc-rail-btn:focus-visible, .toc-tick:focus-visible { outline: 2px solid var(--md-sys-color-focus-ring); outline-offset: -2px; }",
        ".toc-link.active { background: var(--md-sys-color-secondary-container); color: var(--md-sys-color-on-secondary-container); font-weight: 500; }",
        ".toc-island { display: none; }",
        ".toc-island .toc-link { flex: 0 0 auto;",
    ] {
        assert!(css.contains(needle), "CSS missing {needle}");
    }
    assert!(css.contains(".toc-island-list { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; overflow: auto; }"));
    assert!(css.contains("@media screen and (min-width: 1280px) { .toc-island-list { padding: 10px 8px 8px; gap: 2px; } }"));
    assert!(css.contains(
        ".toc-top { flex: 0 0 auto; display: flex; align-items: center; justify-content: center;"
    ));
    assert!(css.contains(".shell.has-toc .toc-island { display: flex; flex-direction: column;"));
    assert!(css.contains(".shell.has-toc .toc-inline { display: none; }"));
    assert!(css.contains(".shell.has-toc .toc-rail { display: block; }"));
}

#[tokio::test]
async fn doc_pages_reserve_toc_slot_and_only_docs_mount_toc_island() {
    let state = state("UI-05");
    let doc = get(&state, "/doc.md").await.body;
    assert!(doc.contains("<div class=\"shell has-toc\" id=\"shell\">"));
    assert!(
        doc.contains("<aside class=\"toc-rail\" id=\"toc-rail\" aria-label=\"本页目录\"></aside>")
    );
    assert!(doc.contains("<div class=\"toc-inline\" id=\"toc-slot\"><details class=\"toc\"><summary>本页目录</summary><nav class=\"toc-list\" aria-label=\"本页目录\"></nav></details></div>"));
    assert_page_islands(
        &doc,
        &["filetools", "toc", "code", "linetarget", "export"],
        &["source", "minimap", "media"],
    );
    assert!(doc.contains("data-totop=\"1\""));
    // TOC links are client-rendered from the rendered headings; the server only
    // reserves the slot and the rail.
    assert!(!doc.contains("toc-link") && !doc.contains("id=\"toc-island\""));
    assert!(doc.contains("<article class=\"content-card doc-card\">"));
    let heading_ids = [
        "id=\"ui-toc\"",
        "id=\"section-a\"",
        "id=\"sub-a\"",
        "id=\"detail-a\"",
        "id=\"note-a\"",
        "id=\"tiny-a\"",
        "id=\"section-b\"",
    ];
    let mut last = 0usize;
    for needle in heading_ids {
        let index = doc
            .find(needle)
            .unwrap_or_else(|| panic!("missing heading {needle}"));
        assert!(index >= last, "heading order drifted at {needle}");
        last = index;
    }

    // No-heading docs still carry the same server shell; the toc island adds
    // `.no-toc` and hides the reserved rail/slot at runtime.
    let no_toc = get(&state, "/no-toc.md").await.body;
    assert!(no_toc.contains("<div class=\"shell has-toc\" id=\"shell\">"));
    assert!(no_toc.contains("id=\"toc-slot\""));
    let markdown = between(&no_toc, "<article class=\"markdown-body\">", "</article>");
    assert!(!markdown.is_empty());
    assert!(!markdown.contains("<h1") && !markdown.contains("<h2") && !markdown.contains("<h3"));

    // Source, directory, removed-search and error pages never mount the toc island.
    for (uri, page) in [
        ("/code.js", "source"),
        ("/", "dir"),
        ("/search?__mirador=search&q=Section", "other"),
        ("/missing", "other"),
    ] {
        let body = get(&state, uri).await.body;
        assert!(
            body.contains(&format!("data-page=\"{page}\"")),
            "{uri} page kind"
        );
        assert!(
            !body.contains("id=\"toc-rail\""),
            "{uri} must not render toc-rail"
        );
        assert!(
            !body.contains("id=\"toc-slot\""),
            "{uri} must not render toc-slot"
        );
        assert_page_islands(
            &body,
            &[],
            &["toc", "code", "linetarget", "export", "media"],
        );
        assert!(
            !body.contains("toc-link") && !body.contains("toc-island"),
            "{uri} rendered toc markup"
        );
    }
    let source = get(&state, "/code.js").await.body;
    assert_page_islands(
        &source,
        &["filetools", "source", "minimap"],
        &["toc", "code", "linetarget", "export", "media"],
    );
}

#[tokio::test]
async fn heading_ids_are_preserved_generated_or_deduplicated() {
    let state = state("UI-05");
    let body = get(&state, "/special.md").await.body;
    // Existing raw id is preserved verbatim.
    assert!(body.contains("<h2 id=\"custom-id\">Existing ID</h2>"));
    // Raw heading without an id stays id-less on the server; toc.ts assigns
    // `toc-<index>` in the browser.
    assert!(body.contains("<h3>Raw heading without id</h3>"));
    // Existing toc-3/toc-3-2 elements force the browser to skip occupied ids.
    assert!(body.contains("<span id=\"toc-3\"></span>"));
    assert!(body.contains("<span id=\"toc-3-2\"></span>"));
    // comrak generates ids for Markdown headings and suffixes duplicates.
    // Rendered doc pages also add data-sourcepos and line anchors.
    for needle in [
        "<h1 id=\"special\"",
        "<h2 id=\"duplicate\"",
        "<h2 id=\"duplicate-1\"",
        "<h2 id=\"level-2\"",
        "<h4 id=\"level-4\"",
        "<h5 id=\"level-5\"",
        "<h6 id=\"level-6\"",
        "class=\"anchor\"",
    ] {
        assert!(body.contains(needle), "missing heading {needle}");
    }
    assert!(body.contains("data-heading-content=\"Duplicate\""));
    // Long heading and heading links are server-rendered with anchor hrefs.
    let long = get(&state, "/long-heading.md").await.body;
    assert!(long.contains(
        "这是一个非常非常长的目录标题用来验证细轨悬停提示在窄视口里不会超出屏幕边界的标题文本"
    ));
    assert!(long.contains("class=\"anchor\""));
}

#[test]
fn toc_scroll_spy_and_back_to_top_contract_static() {
    // The client runtime constants and selectors the browser scenario asserts.
    let js = String::from_utf8_lossy(mirador::test_support::assets::APP_JS).into_owned();
    for needle in [
        "toc-rail",
        "toc-island",
        "toc-ticks",
        "toc-pop",
        "toc-tip",
        "toc-top",
        "toc-link",
        "toc-tick",
        "toc-island-list",
        "toc-rail-btn",
        "toc-close",
        "no-toc",
    ] {
        assert!(
            js.contains(needle),
            "client bundle missing TOC token {needle}"
        );
    }
    // The server-rendered markup keeps the page-level hooks the islands bind.
    assert!(js.contains("toc-rail") && js.contains("card-scrollbar") && js.contains("totop"));
}
