//! SRC-04: find, copy, download, minimap/scrollbar and line targeting.

use axum::http::StatusCode;

use super::support::*;

const FILETOOLS_TS: &str = include_str!("../../../../web/src/islands/filetools.ts");
const COPY_FEEDBACK_TS: &str = include_str!("../../../../web/src/copy-feedback.ts");
const MINIMAP_TS: &str = include_str!("../../../../web/src/islands/minimap.ts");
const CARDSCROLL_TS: &str = include_str!("../../../../web/src/islands/cardscroll.ts");
const SOURCE_TS: &str = include_str!("../../../../web/src/islands/source.ts");
const BASE_CSS: &str = include_str!("../../../../web/src/styles/base.css");

fn fixture() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_files(
        root,
        &[
            ("utf8.txt", "Hello UTF-8 复制\n"),
            ("plain.txt", "first line\nsecond line\nthird line\n"),
            (
                "page.html",
                "<!doctype html><html><body><h1>Copy fallback</h1></body></html>\n",
            ),
            (
                "small.rs",
                "pub fn add(a: i32, b: i32) -> i32 {\n    a + b\n}\n",
            ),
        ],
    );
    let (gbk, _, _) = encoding_rs::GBK.encode("编码测试 GBK 文本\n");
    write_bytes(root, "gbk.txt", gbk.as_ref());
    let mut utf16 = vec![0xFF, 0xFE];
    for unit in "UTF-16LE 文本\n".encode_utf16() {
        utf16.extend_from_slice(&unit.to_le_bytes());
    }
    write_bytes(root, "utf16.txt", &utf16);
    let mut chunked = String::new();
    for index in 1..=600 {
        chunked.push_str(&format!("chunk line {index:04} {}\n", "c".repeat(600)));
    }
    std::fs::write(root.join("chunk.txt"), chunked).unwrap();
    dir
}

#[tokio::test]
async fn copy_charset_and_download_policy_markup() {
    let dir = fixture();
    let root = root_of(&dir);
    let app = router(state(&root));

    // Normal source pages expose search + copy, never a download action, but
    // ?download=1 works with the detected charset.
    for (name, charset, label, content_type) in [
        ("utf8.txt", "UTF-8", "UTF-8", "text/plain; charset=utf-8"),
        ("gbk.txt", "GBK", "GBK", "text/plain; charset=gbk"),
        (
            "utf16.txt",
            "UTF-16LE",
            "UTF-16LE BOM",
            "text/plain; charset=utf-16le",
        ),
    ] {
        let bytes = std::fs::read(root.join(name)).unwrap();
        let (status, headers, html) = page(&app, &format!("/{name}")).await;
        assert_eq!(status, StatusCode::OK, "{name}");
        assert_page_headers(&headers);
        assert_eq!(action_labels(&html), ["搜索", "复制"], "{name}");
        assert!(
            actions_block(&html).contains(&format!("data-charset=\"{charset}\"")),
            "{name}"
        );
        assert!(html.contains("id=\"find-panel\""), "{name}");
        assert!(html.contains("id=\"find-open\""), "{name}");
        assert!(!html.contains("data-tip=\"下载\""), "{name}");
        assert!(
            !html.contains("?download=1"),
            "{name}: no download link in normal markup"
        );
        let chips = metas(&html);
        assert_eq!(chips[2].label, label, "{name}");
        assert_eq!(chips[2].title, Some(format!("检测编码：{label}")), "{name}");
        assert_eq!(meta_labels(&html)[0], "文本", "{name}");

        let (status, headers, body) = get_nav(&app, &format!("/{name}?download=1")).await;
        assert_eq!(status, StatusCode::OK, "{name}");
        assert_eq!(body, bytes, "{name} bytes");
        assert_eq!(
            header(&headers, "content-type"),
            Some(content_type),
            "{name}"
        );
        assert!(
            header(&headers, "content-disposition")
                .unwrap_or_default()
                .contains("attachment")
        );
        assert_eq!(header(&headers, "content-security-policy"), None, "{name}");
    }
    let (_, _, gbk_page) = page(&app, "/gbk.txt").await;
    assert!(gbk_page.contains("编码测试 GBK 文本"));
    let (_, _, utf16_page) = page(&app, "/utf16.txt").await;
    assert!(utf16_page.contains("UTF-16LE 文本"));

    // HTML source page: download header has no charset (HTML keeps its own
    // encoding), so the copy action falls back to the detected button charset.
    let html_bytes = std::fs::read(root.join("page.html")).unwrap();
    let (_, _, html_source) = page(&app, "/page.html?raw=1").await;
    assert!(
        html_source.contains("data-charset=\"UTF-8\""),
        "{html_source}"
    );
    assert!(actions_block(&html_source).contains("data-charset=\"UTF-8\""));
    let (_, headers, body) = get_nav(&app, "/page.html?download=1").await;
    assert_eq!(body, html_bytes);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert!(
        header(&headers, "content-disposition")
            .unwrap_or_default()
            .contains("attachment")
    );

    // Lightweight pages keep copy + download and drop find/source/minimap.
    let lite = router(state_with(&root, 10));
    let (_, _, lite_page) = page(&lite, "/plain.txt").await;
    assert!(lite_page.contains("data-source-lite=\"1\""));
    assert_eq!(action_labels(&lite_page), ["复制", "下载"]);
    assert_eq!(
        actions(&lite_page).last().unwrap().href.as_deref(),
        Some("/plain.txt?download=1")
    );
    assert!(!lite_page.contains("id=\"find-open\""));
    assert!(!lite_page.contains("id=\"find-panel\""));
    let lite_islands = data_islands(&lite_page);
    assert!(!lite_islands.contains(&"source".to_string()));
    assert!(!lite_islands.contains(&"minimap".to_string()));
    assert!(lite_islands.contains(&"filetools".to_string()));
    let (_, _, lite_gbk) = page(&lite, "/gbk.txt").await;
    assert!(actions_block(&lite_gbk).contains("data-charset=\"GBK\""));
    assert!(lite_gbk.contains("data-tip=\"下载\""));

    // Normal small sources still expose the full find panel contract.
    let (_, _, small) = page(&app, "/small.rs").await;
    for needle in [
        "id=\"find-panel\"",
        "id=\"find-input\"",
        "id=\"find-count\"",
        "find-prev",
        "find-next",
        "find-close",
        "aria-label=\"上一个匹配\"",
        "aria-label=\"下一个匹配\"",
        "aria-label=\"关闭查找\"",
    ] {
        assert!(small.contains(needle), "small source missing {needle}");
    }
    let islands = data_islands(&small);
    assert!(islands.contains(&"filetools".to_string()));
    assert!(islands.contains(&"source".to_string()));
    assert!(islands.contains(&"minimap".to_string()));
    assert!(small.contains("id=\"L1\""));
}

#[tokio::test]
async fn line_anchors_and_find_panel_follow_chunk_and_lite_mode() {
    let dir = fixture();
    let root = root_of(&dir);
    let app = router(state(&root));

    // Chunked non-lite source: no server anchors, but find/filetools and the
    // source/minimap islands are still mounted and target lines are generated
    // client-side.
    let (_, _, chunk) = page(&app, "/chunk.txt").await;
    assert!(chunk.contains("source-chunked"));
    assert!(!chunk.contains("<a id=\"L"));
    assert!(chunk.contains("id=\"find-panel\""));
    assert!(chunk.contains("id=\"find-open\""));
    let islands = data_islands(&chunk);
    assert!(islands.contains(&"filetools".to_string()));
    assert!(islands.contains(&"source".to_string()));
    assert!(islands.contains(&"minimap".to_string()));

    // Non-chunked source exposes gutter anchors with matching ids and hrefs.
    let (_, _, small) = page(&app, "/small.rs").await;
    assert_eq!(count_occurrences(&small, "<a id=\"L"), 4);
    assert!(small.contains("<a id=\"L4\" href=\"#L4\">4</a>"));

    // Lightweight source: no anchors and no find panel; toolbar keeps copy and
    // the dedicated download action.
    let lite = router(state_with(&root, 10));
    let (_, _, lite_page) = page(&lite, "/small.rs").await;
    assert!(lite_page.contains("data-source-lite=\"1\""));
    assert!(!lite_page.contains("<a id=\"L"));
    assert!(!lite_page.contains("id=\"find-panel\""));
    assert!(!lite_page.contains("id=\"find-open\""));
    assert!(!lite_has_source_island(&lite_page));
    assert_eq!(action_labels(&lite_page), ["复制", "下载"]);
}

fn lite_has_source_island(html: &str) -> bool {
    let islands = data_islands(html);
    islands.contains(&"source".to_string()) || islands.contains(&"minimap".to_string())
}

#[test]
fn client_assets_pin_find_copy_minimap_and_line_target_contracts() {
    // Find: roots, ignored nodes, Unicode folding with offsets, single text
    // node matching, 2000 mark cap, debounce/keys, rerun events and close.
    for needle in [
        "document.querySelector<HTMLElement>('.markdown-body')",
        "document.querySelector<HTMLElement>('.source-wrap:not([hidden])')",
        "document.querySelector<HTMLElement>('.source-wrap')",
        "'.gutter, .code-bar, .copy-btn, .find-panel, .sr-only, script, style'",
        "const limit = 2000;",
        "function foldWithOffsets(text: string): FoldedText",
        "timer = window.setTimeout(run, 120);",
        "event.key === 'Enter'",
        "event.shiftKey ? -1 : 1",
        "event.key === 'Escape'",
        "scheme.setStart(node, ranges[i][0]);",
        "window.clearTimeout(timer);",
        "document.addEventListener('mirador:highlighted'",
        "document.addEventListener('mirador:source-format-change'",
        "mark.scrollIntoView({ block: 'center', inline: 'nearest' });",
    ] {
        assert!(
            FILETOOLS_TS.contains(needle),
            "filetools.ts missing {needle:?}"
        );
    }
    // Copy: fetch ?download=1, header charset or button fallback, TextDecoder
    // fallback, busy label and failure toast.
    for needle in [
        "fetch(`${location.pathname}?download=1`",
        "const match = /charset\\s*=\\s*\"?([^;\"\\s]+)/i.exec(contentType);",
        "new TextDecoder(label).decode(buffer)",
        "new TextDecoder('utf-8').decode(buffer)",
        "busyLabel: '读取中…'",
        "showToast('复制失败：请允许剪贴板权限，或使用下载')",
    ] {
        assert!(
            FILETOOLS_TS.contains(needle),
            "filetools.ts missing {needle:?}"
        );
    }
    for needle in [
        "export const COPY_FEEDBACK_MS = 3000;",
        "setState(button, 'copied')",
        "setState(button, 'failed')",
        "button.dataset.copyState = state;",
        "if (button.dataset.copyState === 'busy') return false;",
        "button.setAttribute('aria-busy', 'true');",
    ] {
        assert!(
            COPY_FEEDBACK_TS.contains(needle),
            "copy-feedback.ts missing {needle:?}"
        );
    }

    // Minimap: canvas + view + minimap-owned card scrollbar, tile cache, fade,
    // theme/color/format observers, <900 hide, lightweight guard, null context.
    for needle in [
        "const DEFAULT_WIDTH = 120;",
        "const TILE_LINES = 1024;",
        "const MAX_TILES = 8;",
        "const MIN_SLIDER = 24;",
        "const SCROLL_FADE_MS = 900;",
        "const COLOR_REFRESH_MS = 80;",
        "host.setAttribute(\"aria-hidden\", \"true\");",
        "this.scrollbar.setAttribute(\"aria-hidden\", \"true\");",
        "private tileAt(index: number): HTMLCanvasElement | null",
        "private scrollToPointer(clientY: number): void",
        "private scrollToRail(clientY: number): void",
        "this.card.scrollTop += event.deltaY;",
        "this.view.hidden = !canScroll;",
        "attributeFilter: [\"data-theme\", \"data-theme-mode\"]",
        "new ResizeObserver(() => this.scheduleLayout())",
        "document.addEventListener(\"mirador:source-format-change\"",
        "this.tiles.clear();",
        "private refreshColors(): void",
        "sourceWrap.hasAttribute(\"data-source-lite\")",
        "const context = canvas.getContext(\"2d\");",
        "host.remove();",
    ] {
        assert!(MINIMAP_TS.contains(needle), "minimap.ts missing {needle:?}");
    }
    for needle in [
        "position: absolute; top: 0; z-index: 3; width: var(--minimap-width);",
        "@media (max-width: 900px) { .minimap { display: none; } }",
        ".minimap.is-scrolling .minimap-view { opacity: 1; }",
        "body[data-page=\"source\"][data-source-lite=\"1\"] { --minimap-reserve: 0px; }",
    ] {
        assert!(BASE_CSS.contains(needle), "base.css missing {needle:?}");
    }
    // The generic card scrollbar yields the desktop source page to minimap and
    // takes over on narrow viewports / lite pages.
    for needle in [
        "this.sourceNormal =",
        "document.body.dataset.page === 'source' && document.body.dataset.sourceLite !== '1'",
        "return !(this.sourceNormal && !this.mobileQuery.matches);",
        "SCROLL_FADE_MS",
        "new ResizeObserver(() => this.scheduleLayout())",
    ] {
        assert!(
            CARDSCROLL_TS.contains(needle),
            "cardscroll.ts missing {needle:?}"
        );
    }

    // Line targeting: small-source overlay, chunked lazy gutter navigation and
    // the shared scroll anchor alignment (center vs tall-line start).
    for needle in [
        "window.location.hash.match(/^#L(\\d+)$/)",
        "lineOverlay.className = \"source-target-line\";",
        "window.addEventListener(\"hashchange\", apply);",
        "document.addEventListener(\"mirador:source-format-change\", apply);",
        "const block = anchor.getBoundingClientRect().height > viewport ? \"start\" : \"center\";",
        "anchor.scrollIntoView({ block });",
        "function goHash(): void",
        "const chunk = line > 0 ? chunks[Math.floor((line - 1) / chunkSize)] : null;",
        "if (!line || (total && line > total) || !chunk) {",
        "window.addEventListener(\"hashchange\", goHash);",
        "if (window.location.hash) goHash();",
        "anchor.id = `L${line}`;",
        "ensureGutter(chunk);",
        "source.dataset.softWrap === \"1\"",
    ] {
        assert!(SOURCE_TS.contains(needle), "source.ts missing {needle:?}");
    }
}
