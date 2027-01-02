//! SRC-04: copy, download, minimap/scrollbar and line targeting.
//!
//! Find/debounce/copy-feedback/minimap constants and minimap layout CSS live in
//! `tests/check-source-contracts.mjs`; browser scenarios cover find, copy,
//! minimap, scrollbar and line-target behavior.

use axum::http::StatusCode;

use super::support::*;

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
async fn line_anchors_and_filetools_island_follow_chunk_and_lite_mode() {
    let dir = fixture();
    let root = root_of(&dir);
    let app = router(state(&root));

    // Chunked non-lite source: no server line positions, but find/filetools and the
    // source/minimap islands are still mounted and target lines are generated
    // client-side.
    let (_, _, chunk) = page(&app, "/chunk.txt").await;
    assert!(chunk.contains("source-chunked"));
    assert!(!chunk.contains("<span id=\"L") && !chunk.contains("<a id=\"L"));
    assert!(chunk.contains("id=\"find-panel\""));
    assert!(chunk.contains("id=\"find-open\""));
    let islands = data_islands(&chunk);
    assert!(islands.contains(&"filetools".to_string()));
    assert!(islands.contains(&"source".to_string()));
    assert!(islands.contains(&"minimap".to_string()));

    // Non-chunked source exposes non-clickable gutter line numbers with ids.
    let (_, _, small) = page(&app, "/small.rs").await;
    assert_eq!(count_occurrences(&small, "<span id=\"L"), 3);
    assert!(small.contains("<span id=\"L3\">3</span>"));
    assert!(
        !small.contains("<a id=\"L") && !small.contains("href=\"#L"),
        "line numbers must not be clickable links"
    );

    // Lightweight source: no line positions and no find panel; toolbar keeps copy and
    // the dedicated download action.
    let lite = router(state_with(&root, 10));
    let (_, _, lite_page) = page(&lite, "/small.rs").await;
    assert!(lite_page.contains("data-source-lite=\"1\""));
    assert!(!lite_page.contains("<span id=\"L") && !lite_page.contains("<a id=\"L"));
    assert!(!lite_page.contains("id=\"find-panel\""));
    assert!(!lite_page.contains("id=\"find-open\""));
    assert!(!lite_has_source_island(&lite_page));
    assert_eq!(action_labels(&lite_page), ["复制", "下载"]);
}

fn lite_has_source_island(html: &str) -> bool {
    let islands = data_islands(html);
    islands.contains(&"source".to_string()) || islands.contains(&"minimap".to_string())
}
