//! SRC-01: source page entry, head/actions and line anchors.

use axum::http::StatusCode;

use super::support::*;

const NOTES_MD: &str = "# Format Markdown\n\nIntro paragraph with **bold** and `code`.\n\n- item one\n- item two\n\n```js\nfunction demo(){return 1}\n```\n";
const PAGE_HTML: &str = "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><title>Format HTML</title></head><body><main class=\"page\"><h1>格式化测试</h1><p>这是一段用于检查 HTML 临时格式化的内容。</p><ul><li>第一项</li><li>第二项</li></ul></main></body></html>\n";
const PAGE_XHTML: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"><head><title>XHTML</title></head><body><div class=\"box\"><p>XHTML fixture</p><br /></div></body></html>\n";

fn fixture() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    write_files(
        dir.path(),
        &[
            (
                "demo.rs",
                "// demo source file\npub fn add(a: i32, b: i32) -> i32 {\n    a + b\n}\n\nfn main() {\n    println!(\"{}\", add(1, 2));\n}\n",
            ),
            ("plain.txt", "first line\nsecond line\nthird line\n"),
            ("notes", "extensionless text source\n"),
            ("mdx.mdx", "# MDX source\n\nexport const x = 1;\n"),
            ("notes.md", NOTES_MD),
            ("page.html", PAGE_HTML),
            ("page.xhtml", PAGE_XHTML),
            (
                "data.json",
                "{\"name\":\"mirador\",\"description\":\"temporary source formatting fixture with enough content to wrap lines\",\"items\":[1,2,3,4,5]}",
            ),
            (
                "escape.txt",
                "<script>alert(\"x\")</script> & <b>bold</b>\nline2\n",
            ),
            ("empty.txt", ""),
            ("nonl.txt", "no trailing newline"),
            ("unknown.xyz", "unknown extension text\n"),
            (".env", "APP_ENV=dev\n"),
            (".hidden.txt", "hidden file content\n"),
            ("sub/nested.py", "print(\"nested\")\n"),
            ("mystery.bin", ""),
        ],
    );
    write_bytes(dir.path(), "mystery.bin", &[0u8, 1, 2, 3, 4, 5, 6, 7]);
    std::fs::write(
        dir.path().join("longline.txt"),
        format!("{}\nsecond line\nthird line\n", "x".repeat(5000)),
    )
    .unwrap();
    dir
}

fn mtime_like(label: &str) -> bool {
    let bytes = label.as_bytes();
    bytes.len() == 16
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes[10] == b' '
        && bytes[13] == b':'
        && bytes
            .iter()
            .enumerate()
            .all(|(index, byte)| matches!(index, 4 | 7 | 10 | 13) || byte.is_ascii_digit())
}

#[tokio::test]
async fn text_source_page_has_head_escaped_lines_and_language_classes() {
    let dir = fixture();
    let root = root_of(&dir);
    let app = router(state(&root));
    let demo_bytes = std::fs::read(root.join("demo.rs")).unwrap();
    let demo = String::from_utf8(demo_bytes.clone()).unwrap();
    let demo_lines = demo.split('\n').count();

    let (status, headers, html) = page(&app, "/demo.rs").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert_page_headers(&headers);
    assert!(html.contains("<title>demo.rs · 源码"));
    assert!(
        html.contains("<div class=\"topbar-title\"><h1>demo.rs</h1></div>"),
        "{html}"
    );
    assert!(html.contains("class=\"gap-crumb\""));
    assert!(html.contains("class=\"crumbs\""));
    assert!(html.contains("class=\"current\">demo.rs</span>"));
    assert_eq!(
        attr(body_tag(&html), "data-page").as_deref(),
        Some("source")
    );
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
        ]
    );
    // Source pages never mount documentation-only islands or export actions.
    for forbidden in [
        "toc-rail",
        "toc-island",
        "linetarget",
        "code-bar",
        "export-png",
        "export-pdf",
        "export-html",
    ] {
        assert!(
            !html.contains(forbidden),
            "source page should not contain {forbidden}"
        );
    }
    assert!(
        html.contains("id=\"find-panel\""),
        "find panel should be present"
    );
    assert!(html.contains("id=\"find-open\""));

    let chips = metas(&html);
    let labels = meta_labels(&html);
    assert_eq!(labels[0], "Rust");
    assert_eq!(labels[1], "&lt;1 KB");
    assert_eq!(labels[2], "UTF-8");
    assert_eq!(labels[3], format!("{demo_lines} 行"));
    assert!(labels.len() == 5 && mtime_like(&labels[4]), "{labels:?}");
    assert!(chips[0].class.contains("source-kind"));
    assert!(chips[0].class.contains("meta-chip--primary"));
    assert_eq!(chips[2].class, "island-meta-item source-encoding meta-chip");
    assert_eq!(chips[2].title.as_deref(), Some("检测编码：UTF-8"));

    let demo_actions = actions(&html);
    assert_eq!(
        action_labels(&html),
        ["搜索", "复制"],
        "rust has no built-in prettier provider: {demo_actions:?}"
    );
    assert_eq!(demo_actions[0].id.as_deref(), Some("find-open"));
    assert_eq!(demo_actions[1].id.as_deref(), Some("copy-file"));
    assert!(actions_block(&html).contains("data-charset=\"UTF-8\""));
    assert!(
        !html.contains("data-tip=\"下载\""),
        "normal source pages have no download action"
    );
    assert!(
        !html.contains("?download=1"),
        "normal source markup has no download link"
    );

    assert_eq!(source_wrap_tag(&html), "<div class=\"source-wrap\">");
    assert_eq!(count_occurrences(&html, "<a id=\"L"), demo_lines);
    assert!(html.contains("<a id=\"L1\" href=\"#L1\">1</a>"));
    assert!(html.contains(&format!(
        "<a id=\"L{demo_lines}\" href=\"#L{demo_lines}\">{demo_lines}</a>"
    )));
    assert!(code_inner(&html).starts_with("<code class=\"language-rust\">"));
    assert!(code_body(&html).contains("// demo source file\n"));
    assert!(code_body(&html).contains("&quot;{}&quot;"));
    assert!(
        !html.contains("class=\"hljs\""),
        "server must not emit highlighted HTML"
    );
    assert!(!code_body(&html).contains("<span"));

    // Plain text: no language class, anchors per split line, exact escaped body.
    let (status, _, plain) = page(&app, "/plain.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(meta_labels(&plain)[0], "文本");
    assert_eq!(action_labels(&plain), ["搜索", "复制"]);
    assert!(source_wrap_tag(&plain) == "<div class=\"source-wrap\">");
    assert!(!code_inner(&plain).contains("language-"));
    assert_eq!(count_occurrences(&plain, "<a id=\"L"), 4);
    assert_eq!(code_body(&plain), "first line\nsecond line\nthird line\n\n");

    // HTML escaping happens per line and never leaks raw tags into the code.
    let (_, _, escaped) = page(&app, "/escape.txt").await;
    assert_eq!(
        code_body(&escaped),
        "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;b&gt;bold&lt;/b&gt;\nline2\n\n"
    );
    assert!(!code_body(&escaped).contains("<script"));
    assert_eq!(count_occurrences(&escaped, "<a id=\"L"), 3);

    // Empty file, no trailing newline, and long line markers.
    let (_, _, empty) = page(&app, "/empty.txt").await;
    assert_eq!(meta_labels(&empty)[3], "1 行");
    assert_eq!(meta_labels(&empty)[1], "0 KB");
    assert_eq!(count_occurrences(&empty, "<a id=\"L"), 1);
    assert_eq!(code_body(&empty), "\n");

    let (_, _, nonl) = page(&app, "/nonl.txt").await;
    assert_eq!(meta_labels(&nonl)[3], "1 行");
    assert_eq!(count_occurrences(&nonl, "<a id=\"L"), 1);
    assert_eq!(code_body(&nonl), "no trailing newline\n");

    let (_, _, longline) = page(&app, "/longline.txt").await;
    assert_eq!(meta_labels(&longline)[3], "4 行");
    assert!(source_wrap_tag(&longline).contains("data-soft-wrap=\"1\""));
    assert!(code_body(&longline).contains(&"x".repeat(5000)));

    // Extension mapping and friendly labels.
    for (uri, label, language) in [
        ("/notes", "文本", None),
        ("/mdx.mdx", "MDX", Some("language-markdown")),
        ("/notes.md?raw=1", "Markdown", Some("language-markdown")),
        ("/data.json", "JSON", Some("language-json")),
        ("/page.html?raw=1", "HTML", Some("language-xml")),
        ("/page.xhtml?raw=1", "XHTML", Some("language-xml")),
        ("/sub/nested.py", "Python", Some("language-python")),
        ("/unknown.xyz", "文本", None),
        ("/.hidden.txt", "文本", None),
        ("/.env", "文本", None),
    ] {
        let (status, _, html) = page(&app, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert_eq!(meta_labels(&html)[0], label, "{uri}");
        match language {
            Some(class) => {
                assert!(code_inner(&html).contains(class), "{uri}: {html}");
            }
            None => assert!(
                !code_inner(&html).contains("language-"),
                "{uri} should have no language class"
            ),
        }
        assert!(
            source_wrap_tag(&html).starts_with("<div class=\"source-wrap\""),
            "{uri}"
        );
    }

    // Known boundary: `.env` has no extension in Path terms, so its label stays
    // 文本 and no highlight class is emitted, even though Prettier matches it.
    let (_, _, env) = page(&app, "/.env").await;
    assert!(action_labels(&env).contains(&"格式化".to_string()));
    assert!(env.contains("data-format-provider=\"prettier-dot-properties\""));

    // Nested files keep the folder crumb and expose the file name in the topbar.
    let (_, _, nested) = page(&app, "/sub/nested.py").await;
    assert!(nested.contains("<div class=\"topbar-title\"><h1>nested.py</h1></div>"));
    assert!(nested.contains("href=\"/sub/\""));
    assert!(nested.contains("class=\"current\">nested.py</span>"));

    // Preview links for Markdown raw and HTML raw point at the main origin.
    let (_, _, md_raw) = page(&app, "/notes.md?raw=1").await;
    assert_eq!(action_labels(&md_raw), ["搜索", "格式化", "复制", "预览"]);
    let md_preview = actions(&md_raw).pop().unwrap();
    assert_eq!(md_preview.href.as_deref(), Some("/notes.md"));
    assert!(md_raw.contains("data-loading-scene=\"preview\""));
    assert!(!md_raw.contains("markdown-body"));
    assert!(!md_raw.contains("toc-rail"));

    let (_, _, html_raw) = page(&app, "/page.html?raw=1").await;
    assert_eq!(action_labels(&html_raw), ["搜索", "格式化", "复制", "预览"]);
    assert_eq!(
        actions(&html_raw).pop().unwrap().href.as_deref(),
        Some("/page.html")
    );

    // Unknown binary sniff stays binary: direct raw bytes, not a source page.
    let (status, headers, body) = get_nav(&app, "/mystery.bin").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("application/octet-stream")
    );
    assert_eq!(body, [0u8, 1, 2, 3, 4, 5, 6, 7]);
}

#[tokio::test]
async fn page_head_meta_uses_detected_encoding_and_mtime_format() {
    let dir = fixture();
    let root = root_of(&dir);
    let (gbk_bytes, _, _) = encoding_rs::GBK.encode("编码测试 GBK 文本\n");
    write_bytes(root.as_path(), "gbk.txt", gbk_bytes.as_ref());
    let mut utf16_bytes = vec![0xFF, 0xFE];
    for unit in "UTF-16LE 文本\n".encode_utf16() {
        utf16_bytes.extend_from_slice(&unit.to_le_bytes());
    }
    write_bytes(root.as_path(), "utf16.txt", &utf16_bytes);
    std::fs::write(root.join("size1536.txt"), "a".repeat(1536)).unwrap();
    std::fs::write(root.join("size1024.txt"), "a".repeat(1024)).unwrap();
    let app = router(state(&root));

    let (_, _, gbk) = page(&app, "/gbk.txt").await;
    let chips = metas(&gbk);
    assert_eq!(chips[2].label, "GBK");
    assert_eq!(chips[2].title.as_deref(), Some("检测编码：GBK"));
    assert!(actions_block(&gbk).contains("data-charset=\"GBK\""));
    assert!(gbk.contains("编码测试 GBK 文本"));
    assert_eq!(chips[3].label, "2 行");

    let (_, _, utf16) = page(&app, "/utf16.txt").await;
    let chips = metas(&utf16);
    assert_eq!(chips[2].label, "UTF-16LE BOM");
    assert_eq!(chips[2].title.as_deref(), Some("检测编码：UTF-16LE BOM"));
    assert!(actions_block(&utf16).contains("data-charset=\"UTF-16LE\""));
    assert!(utf16.contains("UTF-16LE 文本"), "{utf16}");
    assert_eq!(chips[3].label, "2 行");

    for (name, expected) in [("size1536.txt", "1.5 KB"), ("size1024.txt", "1 KB")] {
        let (_, _, html) = page(&app, &format!("/{name}")).await;
        assert_eq!(meta_labels(&html)[1], expected, "{name}");
    }

    let (_, _, demo) = page(&app, "/demo.rs").await;
    let labels = meta_labels(&demo);
    assert!(mtime_like(&labels[4]), "mtime meta: {labels:?}");
    assert_eq!(labels.len(), 5);
}

#[tokio::test]
async fn raw_download_view_and_head_precedence() {
    let dir = fixture();
    let root = root_of(&dir);
    let app = router(state(&root));
    let md_bytes = std::fs::read(root.join("notes.md")).unwrap();
    let html_bytes = std::fs::read(root.join("page.html")).unwrap();
    let plain_bytes = std::fs::read(root.join("plain.txt")).unwrap();

    // Markdown: ?raw=1 is the source page; ?view=1 has no independent meaning.
    let (_, _, md_raw) = page(&app, "/notes.md?raw=1").await;
    assert!(
        md_raw.contains("class=\"source-wrap\""),
        "raw markdown is a source page"
    );
    assert!(!md_raw.contains("markdown-body"));
    let (_, _, md_view) = page(&app, "/notes.md?view=1").await;
    assert!(md_view.contains("markdown-body"), "view=1 renders markdown");
    assert!(!md_view.contains("class=\"source-wrap\""));
    let (_, _, md_plain) = page(&app, "/notes.md").await;
    assert!(md_plain.contains("markdown-body"));
    let (_, _, md_raw_view) = page(&app, "/notes.md?raw=1&view=1").await;
    assert!(md_raw_view.contains("class=\"source-wrap\""));
    assert!(!md_raw_view.contains("markdown-body"));
    let (_, _, md_raw_zero) = page(&app, "/notes.md?raw=0").await;
    assert!(md_raw_zero.contains("markdown-body"));

    // HTML: direct open stays the original document; ?view=1 is inert;
    // ?raw=1 is the source page and wins over ?view=1.
    let (status, headers, body) = get_nav(&app, "/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(body, html_bytes, "HTML keeps original bytes");
    let (_, _, html_view) = page(&app, "/page.html?view=1").await;
    assert!(html_view.starts_with("<!doctype html>"));
    assert!(!html_view.contains("source-wrap"));
    let (_, _, html_raw_view) = page(&app, "/page.html?raw=1&view=1").await;
    assert!(html_raw_view.contains("class=\"source-wrap\""));
    assert!(html_raw_view.contains("&lt;!doctype html&gt;"));
    let (_, _, html_raw_zero) = page(&app, "/page.html?raw=0").await;
    assert!(html_raw_zero.starts_with("<!doctype html>"));
    assert!(!html_raw_zero.contains("source-wrap"));

    // Text ?raw=1 / ?view=1 keep the source page.
    for query in ["", "?raw=1", "?view=1", "?raw=1&view=1"] {
        let (_, _, html) = page(&app, &format!("/plain.txt{query}")).await;
        assert!(html.contains("class=\"source-wrap\""), "plain{query}");
        assert!(html.contains("<a id=\"L1\" href=\"#L1\">1</a>"));
    }

    // ?download=1 wins over ?raw=1 and returns original bytes as an attachment.
    for (uri, expected, content_type, disposition_name) in [
        (
            "/notes.md?download=1",
            md_bytes.clone(),
            "text/markdown; charset=utf-8",
            "notes.md",
        ),
        (
            "/notes.md?raw=1&download=1",
            md_bytes.clone(),
            "text/markdown; charset=utf-8",
            "notes.md",
        ),
        (
            "/page.html?download=1",
            html_bytes.clone(),
            "text/html",
            "page.html",
        ),
        (
            "/page.html?raw=1&download=1",
            html_bytes.clone(),
            "text/html",
            "page.html",
        ),
        (
            "/plain.txt?download=1",
            plain_bytes.clone(),
            "text/plain; charset=utf-8",
            "plain.txt",
        ),
    ] {
        let (status, headers, body) = get_nav(&app, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert_eq!(
            header(&headers, "content-type"),
            Some(content_type),
            "{uri}"
        );
        assert_eq!(body, expected, "{uri} bytes");
        assert_eq!(header(&headers, "content-security-policy"), None, "{uri}");
        let disposition = header(&headers, "content-disposition").unwrap_or_default();
        assert!(disposition.contains("attachment"), "{uri}: {disposition}");
        assert!(
            disposition.contains(&format!("filename=\"{disposition_name}\"")),
            "{uri}: {disposition}"
        );
    }

    // HEAD sends headers only, keeps the page headers and download disposition.
    let (_, _, plain_page_html) = page(&app, "/plain.txt").await;
    let (status, headers, body) = head_nav(&app, "/plain.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.is_empty());
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert_page_headers(&headers);
    assert_eq!(
        header(&headers, "content-length").and_then(|value| value.parse::<usize>().ok()),
        Some(plain_page_html.len()),
        "HEAD content-length should describe the page body"
    );

    let (status, headers, body) = head_nav(&app, "/notes.md?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.is_empty());
    assert_page_headers(&headers);
    assert!(
        header(&headers, "content-type")
            .unwrap_or_default()
            .starts_with("text/html")
    );

    let (status, headers, body) = head_nav(&app, "/page.html?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.is_empty());
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert!(
        header(&headers, "content-disposition")
            .unwrap_or_default()
            .contains("attachment")
    );
    assert_eq!(
        header(&headers, "content-length").and_then(|value| value.parse::<usize>().ok()),
        Some(html_bytes.len())
    );
}

fn archive_fixture() -> tempfile::TempDir {
    let dir = fixture();
    write_zip(
        &dir.path().join("bundle.zip"),
        &[
            (
                "docs/page.html",
                b"<!doctype html><html><body><h1>Archive HTML</h1></body></html>\n",
            ),
            ("docs/note.txt", b"archive text\n"),
        ],
    );
    dir
}

#[tokio::test]
async fn preview_targets_use_main_origin_and_archive_paths() {
    // Markdown and HTML preview links both point at the main-origin document.
    let dir = fixture();
    let root = root_of(&dir);
    let app = router(state(&root));
    let (_, _, html) = page(&app, "/page.html?raw=1").await;
    assert_eq!(
        actions(&html).pop().unwrap().href.as_deref(),
        Some("/page.html")
    );
    let (_, _, xhtml) = page(&app, "/page.xhtml?raw=1").await;
    assert_eq!(
        actions(&xhtml).pop().unwrap().href.as_deref(),
        Some("/page.xhtml")
    );
    let (_, _, md) = page(&app, "/notes.md?raw=1").await;
    assert_eq!(
        actions(&md).pop().unwrap().href.as_deref(),
        Some("/notes.md")
    );

    // Direct open stays on the main origin: HTML is the original document and
    // Markdown renders as a document page.
    let (status, headers, body) = get_nav(&app, "/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_eq!(body, PAGE_HTML.as_bytes());
    let (_, _, md_doc) = page(&app, "/notes.md").await;
    assert!(md_doc.contains("markdown-body"), "{md_doc}");

    // HTML inside an archive previews through its main-origin archive path.
    let archive = archive_fixture();
    let archive_root = root_of(&archive);
    let archived_app = router(state(&archive_root));
    let (_, _, archived) = page(&archived_app, "/bundle.zip/docs/page.html?raw=1").await;
    assert_eq!(
        actions(&archived).pop().unwrap().href.as_deref(),
        Some("/bundle.zip/docs/page.html")
    );
    let (_, _, archived_text) = page(&archived_app, "/bundle.zip/docs/note.txt").await;
    assert!(archived_text.contains("class=\"source-wrap\""));
}

#[tokio::test]
async fn disabled_plugins_fall_back_without_a_source_page() {
    let dir = fixture();
    let root = root_of(&dir);
    let plain_bytes = std::fs::read(root.join("plain.txt")).unwrap();
    let md_bytes = std::fs::read(root.join("notes.md")).unwrap();
    let html_bytes = std::fs::read(root.join("page.html")).unwrap();

    // ext-source off: text/HTML raw become inert text, Markdown raw stays raw
    // markdown, and HTML remains a raw document.
    let no_source = router(with_plugins(state(&root), host_without_source()));
    let (status, headers, body) = get_nav(&no_source, "/plain.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert_eq!(body, plain_bytes);
    assert!(!body_text(&body).contains("source-wrap"));

    let (status, headers, body) = get_nav(&no_source, "/notes.md?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/markdown; charset=utf-8")
    );
    assert_eq!(body, md_bytes);
    assert!(!body_text(&body).contains("source-wrap"));

    let (status, headers, body) = get_nav(&no_source, "/page.html?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    // HTML fallback is inert text/plain without a forced charset: HTML keeps
    // its own encoding semantics, and the fallback never rewrites bytes.
    assert_eq!(header(&headers, "content-type"), Some("text/plain"));
    assert_eq!(body, html_bytes);
    assert!(!body_text(&body).contains("source-wrap"));

    // Markdown preview stays enabled; HTML stays a raw document.
    let (status, _, body) = get_nav(&no_source, "/notes.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body_text(&body).contains("markdown-body"));
    let (status, headers, body) = get_nav(&no_source, "/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_eq!(body, html_bytes);

    // ext-highlight off: source page survives with server anchors, but no
    // highlight assets and no language class are emitted.
    let no_highlight = router(with_plugins(state(&root), host_without_highlight()));
    let (status, _, html) = page(&no_highlight, "/demo.rs").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("class=\"source-wrap\""), "{html}");
    assert!(html.contains("<a id=\"L1\" href=\"#L1\">1</a>"), "{html}");
    assert!(html.contains("println!"), "{html}");
    assert!(!html.contains("language-rust"), "{html}");
    assert!(!html.contains("/_assets/highlight.js"), "{html}");
    assert!(!html.contains("/_assets/highlight.css"), "{html}");
    assert!(data_islands(&html).contains(&"source".to_string()));
    assert!(html.contains("id=\"find-open\""));
}
