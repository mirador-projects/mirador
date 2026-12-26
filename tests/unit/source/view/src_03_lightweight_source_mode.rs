//! SRC-03: oversized files switch to lightweight source mode.

use axum::http::StatusCode;

use super::support::*;

fn fixture() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_files(
        root,
        &[
            ("small.txt", "tiny text\n"),
            ("exact.txt", "0123456789abcdef0123456789abcdef"),
            ("over.txt", "0123456789abcdef0123456789abcdef!"),
            ("empty.txt", ""),
            ("guide.md", "# Guide\n\nBody\n"),
            (
                "big.md",
                "# Big Guide\n\nThis markdown body is longer than the preview limit.\n",
            ),
            (
                "page.html",
                "<!doctype html><html><body><h1>Page</h1></body></html>\n",
            ),
            ("longline.txt", &format!("{}\nsecond\n", "y".repeat(5000))),
        ],
    );
    write_bytes(
        root,
        "img.png",
        &[0x89, b'P', b'N', b'G', 13, 10, 26, 10, 1, 2, 3, 4],
    );
    write_bytes(
        root,
        "clip.mp4",
        &[
            0, 0, 0, 24, b'f', b't', b'y', b'p', b'm', b'p', b'4', b'2', 0, 0, 0, 0,
        ],
    );
    write_bytes(root, "tone.wav", b"RIFF\x24\x00\x00\x00WAVEfmt ");
    let (gbk, _, _) = encoding_rs::GBK.encode("编码测试 GBK 文本\n编码测试 GBK 文本\n");
    write_bytes(root, "gbk-lite.txt", gbk.as_ref());
    let mut chunked = String::new();
    for index in 1..=600 {
        chunked.push_str(&format!("// line {index:04} {}\n", "q".repeat(500)));
    }
    std::fs::write(root.join("chunk-lite.rs"), chunked).unwrap();
    dir
}

#[tokio::test]
async fn max_preview_boundaries_and_lightweight_attributes() {
    let dir = fixture();
    let root = root_of(&dir);
    let app = router(state_with(&root, 32));

    // Small and exactly-at-limit files stay normal source pages.
    for name in ["small.txt", "exact.txt"] {
        let (status, headers, html) = page(&app, &format!("/{name}")).await;
        assert_eq!(status, StatusCode::OK, "{name}");
        assert_page_headers(&headers);
        assert!(
            !html.contains("data-source-lite"),
            "{name} must not be lite"
        );
        assert!(!html.contains("轻量源码模式"), "{name}");
        assert!(html.contains("class=\"source-wrap\""), "{name}");
        assert!(html.contains("id=\"L1\""), "{name}");
        assert!(html.contains("id=\"find-panel\""), "{name}");
        assert!(html.contains("/_assets/highlight.js"), "{name}");
        assert_eq!(
            data_islands(&html),
            [
                "appearance",
                "nav",
                "search",
                "islandhead",
                "more",
                "totop",
                "scrollbar",
                "filetools",
                "source",
                "minimap"
            ],
            "{name}"
        );
    }

    // Over the limit: the source page becomes lightweight.
    let (status, headers, over) = page(&app, "/over.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert_page_headers(&headers);
    assert_eq!(
        source_wrap_tag(&over),
        "<div class=\"source-wrap\" data-source-lite=\"1\">"
    );
    assert!(over.contains("<body data-totop=\"1\" data-page=\"source\""));
    assert!(body_tag(&over).contains("data-source-lite=\"1\""));
    assert!(note_with_class(&over, "source-note source-notice source-lite-notice")
        .is_some_and(|note| note.contains("文件超过预览上限（&lt;1 KB），已改用轻量源码模式：关闭语法高亮、缩略图、页内搜索和行锚点。")));
    assert_eq!(
        data_islands(&over),
        [
            "appearance",
            "nav",
            "search",
            "islandhead",
            "more",
            "totop",
            "scrollbar",
            "filetools"
        ]
    );
    assert_eq!(action_labels(&over), ["复制", "下载"]);
    let actions = actions(&over);
    assert_eq!(actions[0].id.as_deref(), Some("copy-file"));
    assert!(actions_block(&over).contains("data-charset=\"UTF-8\""));
    assert_eq!(actions[1].href.as_deref(), Some("/over.txt?download=1"));
    for forbidden in [
        "find-open",
        "find-panel",
        "format-toggle",
        "data-format-provider",
        "data-format-engine",
        "data-format-language",
        "data-soft-wrap",
        "language-",
        "id=\"L1\"",
        "hljs",
        "/_assets/highlight.js",
        "/_assets/highlight.css",
        "class=\"minimap\"",
        "source-chunked",
    ] {
        assert!(
            !over.contains(forbidden),
            "lite page must not contain {forbidden}"
        );
    }
    assert!(
        over.contains("<pre class=\"gutter\">1</pre>"),
        "plain gutter numbers"
    );
    assert!(over.contains("<div class=\"source\"><pre class=\"gutter\">"));
    assert_eq!(code_body(&over), "0123456789abcdef0123456789abcdef!\n");
    assert_eq!(meta_labels(&over)[0], "文本");
    assert_eq!(meta_labels(&over)[1], "&lt;1 KB");
    assert_eq!(meta_labels(&over)[3], "1 行");
    assert!(over.contains("<div class=\"topbar-title\"><h1>over.txt</h1></div>"));

    // Empty files are never lightweight, even with a one-byte limit.
    let (_, _, empty) = page(&app, "/empty.txt").await;
    assert!(
        !empty.contains("data-source-lite"),
        "empty file is not oversized"
    );
    assert_eq!(meta_labels(&empty)[1], "0 KB");
    assert_eq!(meta_labels(&empty)[3], "1 行");
    assert_eq!(code_body(&empty), "\n");
    let tiny_limit = router(state_with(&root, 1));
    let (_, _, empty) = page(&tiny_limit, "/empty.txt").await;
    assert!(!empty.contains("data-source-lite"));

    // The limit is strict: size == limit stays normal, limit=0 disables it.
    let limit33 = router(state_with(&root, 33));
    let (_, _, over) = page(&limit33, "/over.txt").await;
    assert!(
        !over.contains("data-source-lite"),
        "size 33 == limit 33 stays normal"
    );
    assert!(!over.contains("轻量源码模式"));
    let unlimited = router(state_with(&root, 0));
    for name in ["over.txt", "longline.txt", "gbk-lite.txt"] {
        let (_, _, html) = page(&unlimited, &format!("/{name}")).await;
        assert!(
            !html.contains("data-source-lite"),
            "{name} with --max-preview=0"
        );
        assert!(html.contains("id=\"L1\""), "{name}");
        assert!(html.contains("/_assets/highlight.js"), "{name}");
        assert!(html.contains("id=\"find-panel\""), "{name}");
    }
    let (_, _, unlimited_long) = page(&unlimited, "/longline.txt").await;
    assert!(source_wrap_tag(&unlimited_long).contains("data-soft-wrap=\"1\""));

    // Long lines lose soft wrap when lightweight, while the full text remains.
    let (_, _, longline) = page(&app, "/longline.txt").await;
    let wrap = source_wrap_tag(&longline);
    assert!(wrap.contains("data-source-lite=\"1\""), "{wrap}");
    assert!(!wrap.contains("data-soft-wrap"), "{wrap}");
    assert!(longline.contains(&"y".repeat(5000)));
    assert!(longline.contains("second"));
    assert!(!longline.contains("id=\"L1\""));

    // GBK lightweight page: detected label and charset survive; full text shown.
    let (_, _, gbk) = page(&app, "/gbk-lite.txt").await;
    assert!(gbk.contains("data-source-lite=\"1\""));
    let chips = metas(&gbk);
    assert_eq!(chips[2].label, "GBK");
    assert_eq!(chips[2].title.as_deref(), Some("检测编码：GBK"));
    assert!(actions_block(&gbk).contains("data-charset=\"GBK\""));
    assert!(gbk.contains("编码测试 GBK 文本"));
    assert!(!gbk.contains("id=\"L1\""));
}

#[tokio::test]
async fn lightweight_chunked_markdown_html_media_and_downloads() {
    let dir = fixture();
    let root = root_of(&dir);
    let app = router(state_with(&root, 32));
    let big_md = std::fs::read(root.join("big.md")).unwrap();
    let page_html = std::fs::read(root.join("page.html")).unwrap();
    let over_bytes = std::fs::read(root.join("over.txt")).unwrap();
    let gbk_bytes = std::fs::read(root.join("gbk-lite.txt")).unwrap();

    // Chunked + lightweight: chunks, complete text, no anchors/highlight/format.
    let (status, _, chunk) = page(&app, "/chunk-lite.rs").await;
    assert_eq!(status, StatusCode::OK);
    let wrap = source_wrap_tag(&chunk);
    assert!(wrap.contains("source-chunked"), "{wrap}");
    assert!(wrap.contains("data-source-lite=\"1\""), "{wrap}");
    assert!(wrap.contains("data-source-lines=\"601\""), "{wrap}");
    assert!(wrap.contains("data-chunk-lines=\"500\""), "{wrap}");
    assert_eq!(chunk.matches("<section class=\"source-chunk\"").count(), 2);
    assert!(
        chunk.contains("// line 0600 "),
        "last line missing from lite chunks"
    );
    assert!(chunk.contains("已分块加载完整内容"));
    assert!(chunk.contains("轻量源码模式"));
    assert!(!chunk.contains("id=\"L"));
    assert!(!chunk.contains("language-rust"));
    assert!(!chunk.contains("data-format-provider"));
    assert!(!chunk.contains("/_assets/highlight.js"));
    assert!(!data_islands(&chunk).contains(&"source".to_string()));
    assert!(!data_islands(&chunk).contains(&"minimap".to_string()));
    assert_eq!(action_labels(&chunk), ["复制", "下载"]);
    assert_eq!(
        actions(&chunk)[1].href.as_deref(),
        Some("/chunk-lite.rs?download=1")
    );

    // Without the limit the same file is chunked normal source: language class,
    // highlight assets and source/minimap islands return (server anchors still
    // do not exist in chunked mode).
    let unlimited = router(state_with(&root, 0));
    let (_, _, chunk_normal) = page(&unlimited, "/chunk-lite.rs").await;
    assert!(chunk_normal.contains("source-chunked"));
    assert!(!chunk_normal.contains("data-source-lite"));
    assert!(chunk_normal.contains("class=\"language-rust\""));
    assert!(chunk_normal.contains("/_assets/highlight.js"));
    assert!(!chunk_normal.contains("id=\"L"));
    assert!(data_islands(&chunk_normal).contains(&"source".to_string()));
    assert!(data_islands(&chunk_normal).contains(&"minimap".to_string()));

    // Oversized Markdown opens directly in lightweight source, never rendered.
    let (status, headers, md) = page(&app, "/big.md").await;
    assert_eq!(status, StatusCode::OK);
    assert_page_headers(&headers);
    assert!(md.contains("data-source-lite=\"1\""));
    assert!(md.contains("class=\"source-wrap\" data-source-lite=\"1\""));
    assert!(!md.contains("markdown-body"));
    assert!(!md.contains("data-tip=\"预览\""));
    assert!(!md.contains("toc-rail"));
    assert!(!md.contains("export-png"));
    assert_eq!(action_labels(&md), ["复制", "下载"]);
    assert!(md.contains("# Big Guide"));
    assert!(md.contains("longer than the preview limit"));
    assert!(!md.contains("id=\"L1\""));
    let (_, _, md_raw) = page(&app, "/big.md?raw=1").await;
    assert!(md_raw.contains("data-source-lite=\"1\""));
    assert!(!md_raw.contains("markdown-body"));

    // Markdown just under the limit still renders normally.
    let (_, _, guide) = page(&app, "/guide.md").await;
    assert!(guide.contains("markdown-body"));
    assert!(!guide.contains("data-source-lite"));

    // Oversized HTML still renders as a raw top-level document; its source page
    // (raw=1) is lightweight. A lite HTML source page keeps its preview action.
    let (status, headers, raw_html) = get_nav(&app, "/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(raw_html, page_html);
    assert!(!body_text(&raw_html).contains("source-wrap"));
    assert!(!body_text(&raw_html).contains("data-source-lite"));

    let (status, _, html_source) = page(&app, "/page.html?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html_source.contains("data-source-lite=\"1\""));
    assert!(!html_source.contains("language-xml"));
    assert!(!html_source.contains("id=\"L1\""));
    assert!(!html_source.contains("/_assets/highlight.js"));
    assert_eq!(action_labels(&html_source), ["复制", "下载", "预览"]);
    assert_eq!(
        actions(&html_source).last().unwrap().href.as_deref(),
        Some("/page.html")
    );
    assert!(html_source.contains("&lt;h1&gt;Page&lt;/h1&gt;"));

    // Media is not limited by --max-preview: original bytes inline, attachment
    // only on explicit download, directory rows keep media markers.
    let media_app = state_with(&root, 1);
    let app_media = router(media_app);
    for (name, mime, bytes) in [
        (
            "img.png",
            "image/png",
            std::fs::read(root.join("img.png")).unwrap(),
        ),
        (
            "clip.mp4",
            "video/mp4",
            std::fs::read(root.join("clip.mp4")).unwrap(),
        ),
        (
            "tone.wav",
            "audio/",
            std::fs::read(root.join("tone.wav")).unwrap(),
        ),
    ] {
        let (status, headers, body) = get_nav(&app_media, &format!("/{name}")).await;
        assert_eq!(status, StatusCode::OK, "{name}");
        assert!(
            header(&headers, "content-type")
                .unwrap_or_default()
                .starts_with(mime),
            "{name}: {:?}",
            header(&headers, "content-type")
        );
        assert_eq!(header(&headers, "content-disposition"), None, "{name}");
        assert_eq!(body, bytes, "{name} bytes");
        let (_, headers, body) = get_nav(&app_media, &format!("/{name}?download=1")).await;
        assert!(
            header(&headers, "content-disposition")
                .unwrap_or_default()
                .contains("attachment")
        );
        assert_eq!(body, bytes, "{name} download bytes");
    }
    let (_, _, listing) = page(&app_media, "/").await;
    assert!(
        listing.contains("data-media=\"image\" data-media-src=\"/img.png\""),
        "{listing}"
    );
    assert!(listing.contains("data-media=\"video\" data-media-src=\"/clip.mp4\""));
    assert!(listing.contains("data-media=\"audio\" data-media-src=\"/tone.wav\""));

    // Explicit download always returns original bytes and its detected charset.
    let (status, headers, body) = get_nav(&app, "/over.txt?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, over_bytes);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert!(
        header(&headers, "content-disposition")
            .unwrap_or_default()
            .contains("attachment")
    );
    assert_eq!(header(&headers, "content-security-policy"), None);

    let (status, headers, body) = get_nav(&app, "/big.md?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, big_md);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/markdown; charset=utf-8")
    );
    assert!(
        header(&headers, "content-disposition")
            .unwrap_or_default()
            .contains("attachment")
    );

    let (status, headers, body) = get_nav(&app, "/gbk-lite.txt?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, gbk_bytes);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=gbk")
    );
    assert!(
        header(&headers, "content-disposition")
            .unwrap_or_default()
            .contains("attachment")
    );

    let (status, headers, body) = get_nav(&app, "/page.html?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, page_html);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert!(
        header(&headers, "content-disposition")
            .unwrap_or_default()
            .contains("attachment")
    );
}

#[tokio::test]
async fn lightweight_markup_is_readable_without_javascript() {
    let dir = fixture();
    let root = root_of(&dir);
    let app = router(state_with(&root, 32));

    // The lightweight markup carries the complete text as static HTML: no
    // client script is needed to read it, and there are no chunk anchors to
    // upgrade. They are also absent from `data-islands`.
    let (_, _, over) = page(&app, "/over.txt").await;
    assert_eq!(code_body(&over), "0123456789abcdef0123456789abcdef!\n");
    assert!(over.contains("<pre class=\"gutter\">1</pre>"));
    assert!(!over.contains("id=\"L1\""));
    assert!(!over.contains("find-panel"));
    assert!(!over.contains("id=\"find-open\""));
    assert!(!over.contains("class=\"minimap\""));
    let islands = data_islands(&over);
    assert!(!islands.contains(&"source".to_string()));
    assert!(!islands.contains(&"minimap".to_string()));
    assert!(islands.contains(&"filetools".to_string()));
    assert!(!over.contains("source-chunk"));

    // Chunked lightweight markup also embeds every row in the document; JS
    // only enhances scrolling, so `#L` anchors do not exist without JS.
    let (_, _, chunk) = page(&app, "/chunk-lite.rs").await;
    assert!(chunk.contains("// line 0001 "));
    assert!(chunk.contains("// line 0600 "));
    assert_eq!(chunk.matches("class=\"source-chunk\"").count(), 2);
    assert!(!chunk.contains("<a id=\"L"));
    assert!(!chunk.contains("<script src=\"/_assets/highlight"));
}

#[test]
fn fixture_files_match_the_documented_limits() {
    // Guard the boundary files against accidental edits: the integration
    // scenario relies on these exact sizes when starting with --max-preview 32.
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/source/view/SRC-03/root");
    assert_eq!(std::fs::metadata(root.join("small.txt")).unwrap().len(), 10);
    assert_eq!(std::fs::metadata(root.join("exact.txt")).unwrap().len(), 32);
    assert_eq!(std::fs::metadata(root.join("over.txt")).unwrap().len(), 33);
    assert_eq!(std::fs::metadata(root.join("empty.txt")).unwrap().len(), 0);
    assert_eq!(std::fs::metadata(root.join("guide.md")).unwrap().len(), 14);
    assert_eq!(std::fs::metadata(root.join("big.md")).unwrap().len(), 66);
    assert_eq!(std::fs::metadata(root.join("page.html")).unwrap().len(), 55);
    assert_eq!(
        std::fs::metadata(root.join("gbk-lite.txt")).unwrap().len(),
        36
    );
}
