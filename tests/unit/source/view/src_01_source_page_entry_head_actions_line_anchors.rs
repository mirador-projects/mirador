//! SRC-01: source page entry, head/actions and line anchors.

use std::collections::BTreeSet;
use std::path::Path;

use axum::http::StatusCode;
use mirador::test_support::file_icons::file_icon_svg;
use mirador::test_support::file_types::{
    FileClass, class_for_name, entries, highlight_for_path, html_mime_for_ext, icon_name,
    is_html_extension, is_image_extension, is_text_ext, is_text_name, label_for_path, lookup,
    media_kind,
};

use super::support::*;

const NOTES_MD: &str = "# Format Markdown\n\nIntro paragraph with **bold** and `code`.\n\n- item one\n- item two\n\n```js\nfunction demo(){return 1}\n```\n";
const PAGE_HTML: &str = "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><title>Format HTML</title></head><body><main class=\"page\"><h1>格式化测试</h1><p>这是一段用于检查 HTML 临时格式化的内容。</p><ul><li>第一项</li><li>第二项</li></ul></main></body></html>\n";
const PAGE_XHTML: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"><head><title>XHTML</title></head><body><div class=\"box\"><p>XHTML fixture</p><br /></div></body></html>\n";
type FileTypeCase = (
    &'static str,
    Option<&'static str>,
    Option<&'static str>,
    Option<&'static str>,
    bool,
);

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
            ("page.shtml", "<h1>shtml source</h1>\n"),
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
            (".env.local", "APP_ENV=local\n"),
            (".gitignore", "# ignore fixture\n*.fixture-tmp\nbuild/\n"),
            (".gitattributes", "* text=auto\n"),
            (
                ".gitmodules",
                "[submodule \"example\"]\n\tpath = example\n\turl = https://example.invalid/example.git\n",
            ),
            (".editorconfig", "root = true\n"),
            (".npmrc", "registry=https://registry.invalid/\n"),
            (".nvmrc", "22\n"),
            (".dockerignore", "target/\n"),
            (
                "Cargo.lock",
                "version = 4\n\n[[package]]\nname = \"src-01-fixture\"\nversion = \"0.1.0\"\n",
            ),
            ("Cargo.toml", "[package]\nname = \"src-01-fixture\"\n"),
            ("Dockerfile.dev", "FROM scratch\n"),
            ("Makefile.dev", "all:\n\t@true\n"),
            (
                "docker-compose.yml",
                "services:\n  app:\n    image: scratch\n",
            ),
            ("go.sum", "example.invalid/mod v0.0.0 h1:fixture\n"),
            ("Gemfile", "source \"https://rubygems.invalid\"\n"),
            ("build.gradle", "plugins {}\n"),
            ("sample.mts", "export const total: number = 1;\n"),
            ("sample.vue", "<template><p>vue</p></template>\n"),
            ("data.json5", "{ name: \"mirador\" }\n"),
            ("data.jsonc", "{ // comment\n  \"name\": \"mirador\"\n}\n"),
            ("events.jsonl", "{\"event\":\"one\"}\n"),
            ("config.toml", "name = \"mirador\"\n"),
            (
                "config.repo",
                "[mirador-tools]\nname=Mirador Tools\nbaseurl=https://example.invalid/repo\n",
            ),
            ("app.properties", "app.mode=dev\n"),
            ("notes.rst", "Title\n=====\n"),
            ("page.dtd", "<!ELEMENT page (#PCDATA)>\n"),
            ("sample.sass", "$color: red\n"),
            ("sample.lock", "locked = true\n"),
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
    let demo_lines = demo.strip_suffix('\n').unwrap_or(&demo).split('\n').count();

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
    // Source pages mount source/minimap/filetools and never documentation-only
    // islands, directory islands or the media page island (the full appearance
    // chrome manifest is pinned by UI-01/UI-10).
    assert_normal_source_islands(&html);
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
    assert_eq!(count_occurrences(&html, "<span id=\"L"), demo_lines);
    assert!(html.contains("<span id=\"L1\">1</span>"));
    assert!(html.contains(&format!("<span id=\"L{demo_lines}\">{demo_lines}</span>")));
    assert!(
        !html.contains("<a id=\"L") && !html.contains("href=\"#L"),
        "gutter line numbers are non-clickable positioning points"
    );
    assert!(code_inner(&html).starts_with("<code class=\"language-rust\">"));
    assert!(code_body(&html).contains("// demo source file\n"));
    assert!(code_body(&html).contains("&quot;{}&quot;"));
    assert!(
        !html.contains("class=\"hljs\""),
        "server must not emit highlighted HTML"
    );
    assert!(!code_body(&html).contains("<span"));

    // Plain text: no language class, line numbers per split line, exact escaped body.
    let (status, _, plain) = page(&app, "/plain.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(meta_labels(&plain)[0], "文本");
    assert_eq!(action_labels(&plain), ["搜索", "复制"]);
    assert!(source_wrap_tag(&plain) == "<div class=\"source-wrap\">");
    assert!(!code_inner(&plain).contains("language-"));
    assert_eq!(count_occurrences(&plain, "<span id=\"L"), 3);
    assert_eq!(code_body(&plain), "first line\nsecond line\nthird line\n");

    // HTML escaping happens per line and never leaks raw tags into the code.
    let (_, _, escaped) = page(&app, "/escape.txt").await;
    assert_eq!(
        code_body(&escaped),
        "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;b&gt;bold&lt;/b&gt;\nline2\n"
    );
    assert!(!code_body(&escaped).contains("<script"));
    assert_eq!(count_occurrences(&escaped, "<span id=\"L"), 2);

    // Empty file, no trailing newline, and long line markers.
    let (_, _, empty) = page(&app, "/empty.txt").await;
    assert_eq!(meta_labels(&empty)[3], "1 行");
    assert_eq!(meta_labels(&empty)[1], "0 KB");
    assert_eq!(count_occurrences(&empty, "<span id=\"L"), 1);
    assert_eq!(code_body(&empty), "\n");

    let (_, _, nonl) = page(&app, "/nonl.txt").await;
    assert_eq!(meta_labels(&nonl)[3], "1 行");
    assert_eq!(count_occurrences(&nonl, "<span id=\"L"), 1);
    assert_eq!(code_body(&nonl), "no trailing newline\n");

    let (_, _, longline) = page(&app, "/longline.txt").await;
    assert_eq!(meta_labels(&longline)[3], "3 行");
    assert!(source_wrap_tag(&longline).contains("data-soft-wrap=\"1\""));
    assert!(code_body(&longline).contains(&"x".repeat(5000)));

    // Extension mapping and friendly labels.
    for (uri, label, language) in [
        ("/notes", "文本", None),
        ("/mdx.mdx", "MDX", Some("language-markdown")),
        ("/notes.md?raw=1", "Markdown", Some("language-markdown")),
        ("/data.json", "JSON", Some("language-json")),
        ("/page.html?raw=1", "HTML", Some("language-xml")),
        ("/page.shtml", "HTML", Some("language-xml")),
        ("/page.xhtml?raw=1", "XHTML", Some("language-xml")),
        ("/sub/nested.py", "Python", Some("language-python")),
        ("/unknown.xyz", "文本", None),
        ("/.hidden.txt", "文本", None),
        ("/.env", "Env", Some("language-properties")),
        ("/.env.local", "Env", Some("language-properties")),
        ("/.gitignore", "Git Ignore", Some("language-properties")),
        (
            "/.gitattributes",
            "Git Attributes",
            Some("language-properties"),
        ),
        ("/.gitmodules", "Git Config", Some("language-ini")),
        ("/.editorconfig", "EditorConfig", Some("language-ini")),
        ("/.npmrc", "npm Config", Some("language-ini")),
        ("/.nvmrc", "nvm Config", None),
        (
            "/.dockerignore",
            "Docker Ignore",
            Some("language-properties"),
        ),
        ("/Cargo.lock", "TOML", Some("language-toml")),
        ("/Cargo.toml", "TOML", Some("language-toml")),
        ("/Dockerfile.dev", "Dockerfile", Some("language-dockerfile")),
        ("/Makefile.dev", "Makefile", Some("language-makefile")),
        (
            "/docker-compose.yml",
            "Docker Compose",
            Some("language-yaml"),
        ),
        ("/go.sum", "Go Module", None),
        ("/Gemfile", "Ruby", Some("language-ruby")),
        ("/build.gradle", "Gradle", Some("language-gradle")),
        ("/sample.mts", "TypeScript", Some("language-typescript")),
        ("/sample.vue", "Vue", Some("language-xml")),
        ("/data.json5", "JSON5", Some("language-json")),
        ("/data.jsonc", "JSONC", Some("language-json")),
        ("/events.jsonl", "JSON Lines", Some("language-json")),
        ("/config.toml", "TOML", Some("language-toml")),
        ("/config.repo", "INI", Some("language-ini")),
        ("/app.properties", "Properties", Some("language-properties")),
        ("/notes.rst", "reStructuredText", None),
        ("/page.dtd", "DTD", Some("language-xml")),
        ("/sample.sass", "Sass", None),
        ("/sample.lock", "文本", None),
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

    // `.env` has no extension in Path terms; the registry matches it by exact
    // file name, so it now shows the Env label and properties highlight while
    // Prettier keeps matching it for formatting.
    let (_, _, env) = page(&app, "/.env").await;
    assert_eq!(meta_labels(&env)[0], "Env");
    assert!(code_inner(&env).contains("language-properties"), "{env}");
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
    assert_eq!(chips[3].label, "1 行");

    let (_, _, utf16) = page(&app, "/utf16.txt").await;
    let chips = metas(&utf16);
    assert_eq!(chips[2].label, "UTF-16LE BOM");
    assert_eq!(chips[2].title.as_deref(), Some("检测编码：UTF-16LE BOM"));
    assert!(actions_block(&utf16).contains("data-charset=\"UTF-16LE\""));
    assert!(utf16.contains("UTF-16LE 文本"), "{utf16}");
    assert_eq!(chips[3].label, "1 行");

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
        assert!(html.contains("<span id=\"L1\">1</span>"));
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
async fn formatter_switches_leave_source_markdown_html_and_highlight_pages_intact() {
    let dir = fixture();
    let root = root_of(&dir);
    let html_bytes = std::fs::read(root.join("page.html")).unwrap();
    let app = router(with_plugins(state(&root), host_without_formatters()));

    // Source pages stay server-rendered even with every optional formatter off.
    let (status, _, html) = page(&app, "/plain.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("class=\"source-wrap\""), "{html}");
    assert!(html.contains("first line"), "{html}");

    let (status, _, html) = page(&app, "/notes.md?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("class=\"source-wrap\""), "{html}");
    assert!(html.contains("Format Markdown"), "{html}");

    let (status, _, html) = page(&app, "/page.html?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("class=\"source-wrap\""), "{html}");
    assert!(html.contains("格式化测试"), "{html}");

    // Markdown still renders as a document and HTML stays the native document.
    let (status, _, body) = page(&app, "/notes.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("markdown-body"), "{body}");
    let (status, headers, body) = get_nav(&app, "/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_eq!(body, html_bytes);

    // Highlight stays on: assets, language class, line numbers and islands render.
    let (status, _, html) = page(&app, "/demo.rs").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("class=\"source-wrap\""), "{html}");
    assert!(html.contains("<span id=\"L1\">1</span>"), "{html}");
    assert!(html.contains("println!"), "{html}");
    assert!(html.contains("language-rust"), "{html}");
    assert!(html.contains("/_assets/highlight.js"), "{html}");
    assert!(html.contains("/_assets/highlight.css"), "{html}");
    assert!(data_islands(&html).contains(&"source".to_string()));
    assert!(html.contains("id=\"find-open\""));
}

#[test]
fn file_type_registry_keys_are_unique_and_entries_are_self_consistent() {
    let mut names = BTreeSet::new();
    let mut prefixes = BTreeSet::new();
    let mut extensions = BTreeSet::new();
    let mut icons = BTreeSet::new();
    for entry in entries() {
        for name in entry.file_names {
            assert!(!name.is_empty(), "empty file name key");
            assert_eq!(
                *name,
                name.to_ascii_lowercase(),
                "file name keys are stored lowercase: {name}"
            );
            assert!(names.insert(*name), "duplicate file name key: {name}");
        }
        for prefix in entry.file_prefixes {
            assert!(
                prefix.ends_with('.') && prefix.len() > 1,
                "file prefix keeps its trailing dot: {prefix}"
            );
            assert_eq!(
                *prefix,
                prefix.to_ascii_lowercase(),
                "file prefix keys are stored lowercase: {prefix}"
            );
            assert!(
                prefixes.insert(*prefix),
                "duplicate file name prefix: {prefix}"
            );
        }
        for extension in entry.extensions {
            assert!(
                !extension.is_empty() && !extension.starts_with('.'),
                "extension key has no leading dot: {extension}"
            );
            assert_eq!(
                *extension,
                extension.to_ascii_lowercase(),
                "extension keys are stored lowercase: {extension}"
            );
            assert!(
                extensions.insert(*extension),
                "duplicate extension key: {extension}"
            );
        }
        if entry.label.is_some() || entry.highlight.is_some() {
            assert!(
                entry.text,
                "label/highlight implies text=true: {:?}/{:?}",
                entry.label, entry.highlight
            );
        }
        if !entry.text {
            assert!(
                entry.label.is_none() && entry.highlight.is_none(),
                "binary entries carry no label/highlight: {:?}/{:?}",
                entry.label,
                entry.highlight
            );
        }
        if let Some(icon) = entry.icon {
            assert!(
                file_icon_svg(icon).is_some(),
                "icon {icon} must exist in file_icons"
            );
            icons.insert(icon);
        }
    }
    assert_eq!(
        icons.len(),
        40,
        "the registry must cover all 40 embedded file icons"
    );
}

#[test]
fn file_type_registry_maps_labels_highlights_icons_and_text() {
    let cases: &[FileTypeCase] = &[
        (
            "README.MD",
            Some("Markdown"),
            Some("markdown"),
            Some("markdown"),
            true,
        ),
        (
            "notes.mdown",
            Some("Markdown"),
            Some("markdown"),
            Some("markdown"),
            true,
        ),
        (
            "notes.mdx",
            Some("MDX"),
            Some("markdown"),
            Some("markdown"),
            true,
        ),
        (
            "notes.rst",
            Some("reStructuredText"),
            None,
            Some("document"),
            true,
        ),
        ("data.json", Some("JSON"), Some("json"), Some("json"), true),
        (
            "data.json5",
            Some("JSON5"),
            Some("json"),
            Some("json"),
            true,
        ),
        (
            "data.jsonc",
            Some("JSONC"),
            Some("json"),
            Some("json"),
            true,
        ),
        (
            "events.jsonl",
            Some("JSON Lines"),
            Some("json"),
            Some("json"),
            true,
        ),
        (
            "events.ndjson",
            Some("JSON Lines"),
            Some("json"),
            Some("json"),
            true,
        ),
        (
            "app.webmanifest",
            Some("Web Manifest"),
            Some("json"),
            Some("json"),
            true,
        ),
        (
            "app.mjs",
            Some("JavaScript"),
            Some("javascript"),
            Some("javascript"),
            true,
        ),
        (
            "sample.mts",
            Some("TypeScript"),
            Some("typescript"),
            Some("typescript"),
            true,
        ),
        (
            "sample.cts",
            Some("TypeScript"),
            Some("typescript"),
            Some("typescript"),
            true,
        ),
        (
            "sample.py",
            Some("Python"),
            Some("python"),
            Some("python"),
            true,
        ),
        ("main.go", Some("Go"), Some("go"), Some("go"), true),
        ("go.sum", Some("Go Module"), None, Some("go"), true),
        ("lib.rs", Some("Rust"), Some("rust"), Some("rust"), true),
        ("config.ron", Some("RON"), None, Some("rust"), true),
        ("Main.java", Some("Java"), Some("java"), Some("java"), true),
        ("index.jsp", Some("JSP"), Some("xml"), Some("java"), true),
        (
            "Main.kt",
            Some("Kotlin"),
            Some("kotlin"),
            Some("kotlin"),
            true,
        ),
        ("lib.c", Some("C"), Some("c"), Some("c"), true),
        ("lib.cpp", Some("C++"), Some("cpp"), Some("cpp"), true),
        (
            "Program.cs",
            Some("C#"),
            Some("csharp"),
            Some("csharp"),
            true,
        ),
        ("Gemfile", Some("Ruby"), Some("ruby"), Some("ruby"), true),
        ("view.erb", Some("ERB"), Some("erb"), Some("ruby"), true),
        ("index.php", Some("PHP"), Some("php"), Some("php"), true),
        ("init.lua", Some("Lua"), Some("lua"), Some("lua"), true),
        (
            "deploy.sh",
            Some("Shell"),
            Some("bash"),
            Some("console"),
            true,
        ),
        ("tool.awk", Some("AWK"), Some("awk"), Some("console"), true),
        ("tool.pl", Some("Perl"), Some("perl"), Some("console"), true),
        (
            "tool.ps1",
            Some("PowerShell"),
            Some("powershell"),
            Some("console"),
            true,
        ),
        ("run.bat", Some("BAT"), Some("dos"), Some("console"), true),
        ("page.html", Some("HTML"), Some("xml"), Some("html"), true),
        ("page.shtml", Some("HTML"), Some("xml"), Some("html"), true),
        ("page.xhtml", Some("XHTML"), Some("xml"), Some("html"), true),
        ("App.vue", Some("Vue"), Some("xml"), Some("html"), true),
        (
            "App.svelte",
            Some("Svelte"),
            Some("xml"),
            Some("html"),
            true,
        ),
        ("page.asp", Some("ASP"), Some("xml"), Some("html"), true),
        (
            "page.aspx",
            Some("ASP.NET"),
            Some("xml"),
            Some("html"),
            true,
        ),
        ("style.css", Some("CSS"), Some("css"), Some("css"), true),
        ("style.scss", Some("SCSS"), Some("scss"), Some("sass"), true),
        ("style.sass", Some("Sass"), None, Some("sass"), true),
        ("style.less", Some("Less"), Some("less"), Some("less"), true),
        ("doc.xml", Some("XML"), Some("xml"), Some("xml"), true),
        ("doc.xsl", Some("XML"), Some("xml"), Some("xml"), true),
        ("doc.xslt", Some("XML"), Some("xml"), Some("xml"), true),
        ("doc.plist", Some("XML"), Some("xml"), Some("xml"), true),
        ("doc.rss", Some("XML"), Some("xml"), Some("xml"), true),
        ("doc.atom", Some("XML"), Some("xml"), Some("xml"), true),
        ("doc.xsd", Some("XSD"), Some("xml"), Some("xml"), true),
        ("doc.dtd", Some("DTD"), Some("xml"), Some("xml"), true),
        (
            "config.yaml",
            Some("YAML"),
            Some("yaml"),
            Some("yaml"),
            true,
        ),
        ("Cargo.lock", Some("TOML"), Some("toml"), Some("toml"), true),
        (
            "config.ini",
            Some("INI"),
            Some("ini"),
            Some("settings"),
            true,
        ),
        (
            "config.repo",
            Some("INI"),
            Some("ini"),
            Some("settings"),
            true,
        ),
        (
            "app.properties",
            Some("Properties"),
            Some("properties"),
            Some("settings"),
            true,
        ),
        (
            "app.prop",
            Some("Properties"),
            Some("properties"),
            Some("settings"),
            true,
        ),
        (
            ".editorconfig",
            Some("EditorConfig"),
            Some("ini"),
            Some("settings"),
            true,
        ),
        (
            ".env",
            Some("Env"),
            Some("properties"),
            Some("settings"),
            true,
        ),
        (
            ".env.local",
            Some("Env"),
            Some("properties"),
            Some("settings"),
            true,
        ),
        (
            "local.env",
            Some("Env"),
            Some("properties"),
            Some("settings"),
            true,
        ),
        (
            ".npmrc",
            Some("npm Config"),
            Some("ini"),
            Some("settings"),
            true,
        ),
        (".nvmrc", Some("nvm Config"), None, Some("settings"), true),
        (
            ".gitignore",
            Some("Git Ignore"),
            Some("properties"),
            Some("settings"),
            true,
        ),
        (
            ".gitmodules",
            Some("Git Config"),
            Some("ini"),
            Some("settings"),
            true,
        ),
        (
            ".gitattributes",
            Some("Git Attributes"),
            Some("properties"),
            Some("settings"),
            true,
        ),
        (
            "Dockerfile",
            Some("Dockerfile"),
            Some("dockerfile"),
            Some("docker"),
            true,
        ),
        (
            "Dockerfile.dev",
            Some("Dockerfile"),
            Some("dockerfile"),
            Some("docker"),
            true,
        ),
        (
            "Containerfile",
            Some("Dockerfile"),
            Some("dockerfile"),
            Some("docker"),
            true,
        ),
        (
            ".dockerignore",
            Some("Docker Ignore"),
            Some("properties"),
            Some("docker"),
            true,
        ),
        (
            "docker-compose.yml",
            Some("Docker Compose"),
            Some("yaml"),
            Some("docker"),
            true,
        ),
        (
            "compose.yaml",
            Some("Docker Compose"),
            Some("yaml"),
            Some("docker"),
            true,
        ),
        (
            "Makefile",
            Some("Makefile"),
            Some("makefile"),
            Some("makefile"),
            true,
        ),
        (
            "Makefile.dev",
            Some("Makefile"),
            Some("makefile"),
            Some("makefile"),
            true,
        ),
        (
            "Gnumakefile",
            Some("Makefile"),
            Some("makefile"),
            Some("makefile"),
            true,
        ),
        (
            "configure.mk",
            Some("Makefile"),
            Some("makefile"),
            Some("makefile"),
            true,
        ),
        ("app.mf", Some("Manifest"), None, Some("settings"), true),
        ("build.gradle", Some("Gradle"), Some("gradle"), None, true),
        (
            "change.diff",
            Some("Diff"),
            Some("diff"),
            Some("document"),
            true,
        ),
        (
            "paper.tex",
            Some("LaTeX"),
            Some("latex"),
            Some("document"),
            true,
        ),
        ("data.csv", Some("CSV"), None, Some("table"), true),
        ("data.tsv", Some("TSV"), None, Some("table"), true),
        (
            "schema.sql",
            Some("SQL"),
            Some("sql"),
            Some("database"),
            true,
        ),
        ("main.swift", Some("Swift"), Some("swift"), None, true),
        ("main.dart", Some("Dart"), Some("dart"), None, true),
        ("main.scala", Some("Scala"), Some("scala"), None, true),
        ("analysis.r", Some("R"), Some("r"), None, true),
        (
            "schema.proto",
            Some("Protobuf"),
            Some("protobuf"),
            None,
            true,
        ),
        (
            "schema.graphql",
            Some("GraphQL"),
            Some("graphql"),
            None,
            true,
        ),
        ("schema.gql", Some("GraphQL"), Some("graphql"), None, true),
        ("notes.txt", None, None, Some("document"), true),
        ("captions.srt", None, None, Some("document"), true),
        ("README", None, None, None, true),
        ("LICENSE", None, None, None, true),
        ("Procfile", None, None, None, true),
        ("sample.lock", None, None, None, true),
        ("config.prefs", None, None, Some("settings"), true),
        ("package.zip", None, None, Some("zip"), false),
        ("archive.tar.gz", None, None, Some("zip"), false),
        ("app.jar", None, None, Some("jar"), false),
        ("book.epub", None, None, Some("epub"), false),
        ("report.pdf", None, None, Some("pdf"), false),
        ("doc.docx", None, None, Some("word"), false),
        ("slides.pptx", None, None, Some("powerpoint"), false),
        ("sheet.xlsx", None, None, Some("table"), false),
        ("photo.png", None, None, Some("image"), false),
        ("icon.svg", None, None, Some("svg"), false),
        ("song.mp3", None, None, Some("audio"), false),
        ("clip.mp4", None, None, Some("video"), false),
        ("font.woff2", None, None, Some("font"), false),
        ("data.sqlite", None, None, Some("database"), false),
        ("unknown.xyz", None, None, None, false),
        ("noextension", None, None, None, false),
    ];
    for (name, label, highlight, icon, text) in cases {
        let path = Path::new(name);
        assert_eq!(
            lookup(name).and_then(|entry| entry.label),
            *label,
            "{name}: label"
        );
        assert_eq!(label_for_path(path), *label, "{name}: path label");
        assert_eq!(highlight_for_path(path), *highlight, "{name}: highlight");
        assert_eq!(icon_name(name), *icon, "{name}: icon");
        assert_eq!(
            lookup(name).is_some_and(|entry| entry.text),
            *text,
            "{name}: text"
        );
    }
    // Priority: exact file name > file-name prefix > extension.
    assert_eq!(icon_name("Cargo.lock"), Some("toml"));
    assert_eq!(icon_name("docker-compose.yml"), Some("docker"));
    assert_eq!(icon_name("Dockerfile.dev"), Some("docker"));
    assert_eq!(icon_name("Makefile.dev"), Some("makefile"));
    assert_eq!(icon_name(".env.local"), Some("settings"));
    assert_eq!(icon_name("go.work.sum"), Some("go"));
    // Icon-name extensions only map when an entry actually owns the extension.
    assert_eq!(icon_name("sample.document"), None);
    assert_eq!(icon_name("sample.settings"), Some("settings"));
    assert_eq!(icon_name("sample.svg"), Some("svg"));
    // Case-insensitive matching for all three key kinds.
    assert_eq!(icon_name("CARGO.LOCK"), Some("toml"));
    assert_eq!(icon_name("DOCKERFILE.PROD"), Some("docker"));
    assert_eq!(icon_name("MAKEFILE.DEV"), Some("makefile"));
    assert_eq!(icon_name(".ENV.LOCAL"), Some("settings"));
    assert_eq!(icon_name("APP.MTS"), Some("typescript"));
    assert_eq!(
        lookup("DOCKERFILE.PROD").and_then(|entry| entry.label),
        Some("Dockerfile")
    );
    // Extension rule: last dot only, with non-empty stem and extension.
    assert_eq!(icon_name("archive.tar.gz"), Some("zip"));
    assert_eq!(icon_name("foo."), None);
    assert_eq!(icon_name(".env"), Some("settings"));
    assert_eq!(icon_name("noextension"), None);
    assert!(lookup("unknown.xyz").is_none());
}

#[test]
fn text_classification_is_registry_driven() {
    for ext in [
        "mts",
        "cts",
        "jsonc",
        "json5",
        "jsonl",
        "webmanifest",
        "shtml",
        "xsl",
        "xslt",
        "plist",
        "rss",
        "atom",
        "prop",
        "toml",
        "gradle",
        "lock",
        "swift",
        "graphql",
        "gql",
        "proto",
        "mk",
        "txt",
    ] {
        assert!(is_text_ext(ext), "{ext}");
        assert!(is_text_ext(&format!(".{ext}")), ".{ext}");
        assert!(
            is_text_ext(&ext.to_ascii_uppercase()),
            "{}",
            ext.to_ascii_uppercase()
        );
    }
    for ext in [
        "png",
        "jpg",
        "pdf",
        "zip",
        "jar",
        "epub",
        "svg",
        "unknown",
        "gitattributes",
        "",
    ] {
        assert!(!is_text_ext(ext), "{ext}");
    }
    for name in [
        ".gitattributes",
        ".gitignore",
        ".gitmodules",
        ".env",
        ".env.local",
        ".editorconfig",
        ".npmrc",
        ".nvmrc",
        ".dockerignore",
        "Cargo.lock",
        "Dockerfile",
        "Dockerfile.dev",
        "Makefile.dev",
        "go.mod",
        "go.sum",
        "go.work",
        "Gemfile",
        "README",
        "LICENSE",
        "Procfile",
        "docker-compose.yml",
    ] {
        assert!(is_text_name(name), "{name}");
    }
    for name in [
        "photo.png",
        "archive.zip",
        "unknown.xyz",
        "noextension",
        "unknown",
    ] {
        assert!(!is_text_name(name), "{name}");
    }
    // Unknown extensions stay on the content-sniffing path.
    assert!(!is_text_ext("xyz") && !is_text_name("unknown.xyz"));
}

#[test]
fn file_class_queries_match_registry_entries_and_spec_tables() {
    const IMAGE: &[&str] = &[
        "png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "svg",
    ];
    const VIDEO: &[&str] = &["mp4", "m4v", "webm", "ogv", "mov"];
    const AUDIO: &[&str] = &["mp3", "wav", "ogg", "oga", "flac", "m4a", "aac", "opus"];
    const HTML: &[&str] = &["html", "htm"];
    const XHTML: &[&str] = &["xhtml", "xht"];
    const MARKDOWN: &[&str] = &["md", "markdown"];
    const PDF: &[&str] = &["pdf"];
    let spec_class = |ext: &str| -> Option<FileClass> {
        if IMAGE.contains(&ext) {
            Some(FileClass::Image)
        } else if VIDEO.contains(&ext) {
            Some(FileClass::Video)
        } else if AUDIO.contains(&ext) {
            Some(FileClass::Audio)
        } else if HTML.contains(&ext) {
            Some(FileClass::Html)
        } else if XHTML.contains(&ext) {
            Some(FileClass::Xhtml)
        } else if MARKDOWN.contains(&ext) {
            Some(FileClass::Markdown)
        } else if PDF.contains(&ext) {
            Some(FileClass::Pdf)
        } else {
            None
        }
    };

    let mut extensions = BTreeSet::new();
    for entry in entries() {
        for ext in entry.extensions {
            assert!(extensions.insert(*ext), "extension registered twice: {ext}");
            let name = format!("probe.{ext}");
            let class = class_for_name(&name);
            let expected = spec_class(ext).unwrap_or(if entry.text {
                FileClass::Text
            } else {
                FileClass::Binary
            });
            assert_eq!(class, expected, "{ext}: class");
            assert_eq!(
                class_for_name(&name.to_ascii_uppercase()),
                class,
                "{ext}: uppercase class"
            );
            assert_eq!(is_text_ext(ext), entry.text, "{ext}: text flag");
            assert_eq!(
                entry.text,
                matches!(
                    class,
                    FileClass::Markdown | FileClass::Html | FileClass::Xhtml | FileClass::Text
                ),
                "{ext}: text flag agrees with class"
            );
            assert_eq!(
                is_image_extension(ext),
                class == FileClass::Image,
                "{ext}: image predicate"
            );
            assert_eq!(
                is_html_extension(ext),
                matches!(class, FileClass::Html | FileClass::Xhtml),
                "{ext}: html predicate"
            );
            let expected_html_mime = match class {
                FileClass::Html => Some("text/html"),
                FileClass::Xhtml => Some("application/xhtml+xml"),
                _ => None,
            };
            assert_eq!(
                html_mime_for_ext(ext),
                expected_html_mime,
                "{ext}: html MIME"
            );
            let expected_media = match class {
                FileClass::Image => Some("image"),
                FileClass::Video => Some("video"),
                FileClass::Audio => Some("audio"),
                _ => None,
            };
            assert_eq!(
                media_kind(Path::new(&name)),
                expected_media,
                "{ext}: media kind"
            );

            if entry.text {
                assert!(
                    matches!(
                        class,
                        FileClass::Markdown | FileClass::Html | FileClass::Xhtml | FileClass::Text
                    ),
                    "{ext}: text entry must not be a binary/media class"
                );
            } else {
                assert!(
                    !matches!(
                        class,
                        FileClass::Markdown | FileClass::Html | FileClass::Xhtml | FileClass::Text
                    ),
                    "{ext}: non-text entry must not be a text class"
                );
                match entry.icon {
                    Some("image" | "svg") => assert!(
                        matches!(class, FileClass::Image | FileClass::Binary),
                        "{ext}: image icon class {class:?}"
                    ),
                    Some("audio") => assert!(
                        matches!(class, FileClass::Audio | FileClass::Binary),
                        "{ext}: audio icon class {class:?}"
                    ),
                    Some("video") => assert!(
                        matches!(class, FileClass::Video | FileClass::Binary),
                        "{ext}: video icon class {class:?}"
                    ),
                    Some("pdf") => assert_eq!(class, FileClass::Pdf, "{ext}: pdf icon"),
                    _ => assert_eq!(class, FileClass::Binary, "{ext}: binary icon class"),
                }
            }
        }
        for name in entry.file_names {
            assert_eq!(class_for_name(name), FileClass::Text, "{name}: file name");
        }
        for prefix in entry.file_prefixes {
            let probe = format!("{prefix}probe");
            assert_eq!(
                class_for_name(&probe),
                FileClass::Text,
                "{probe}: file prefix"
            );
        }
    }

    // Icon-only image/audio/video types outside MED-01 stay Binary in the
    // registry (`media_kind` is None): they keep their icon and MIME guess
    // fallback and only become `unsupported` viewer entries, not supported
    // media rows.
    for ext in [
        "tif", "tiff", "heic", "heif", "jfif", "m4b", "wma", "avi", "mkv",
    ] {
        let name = format!("probe.{ext}");
        assert_eq!(class_for_name(&name), FileClass::Binary, "{ext}");
        assert_eq!(media_kind(Path::new(&name)), None, "{ext}");
        assert!(!is_image_extension(ext), "{ext}");
    }

    // Spec edge cases: `.shtml` is a source type (not main-origin HTML),
    // hidden extensionless names stay on the fallback path, and unknown
    // extensions resolve to binary for the sniffing fallback.
    assert_eq!(class_for_name("page.shtml"), FileClass::Text);
    assert_eq!(class_for_name("page.HTML"), FileClass::Html);
    assert_eq!(class_for_name("page.XHTML"), FileClass::Xhtml);
    assert_eq!(class_for_name("doc.MD"), FileClass::Markdown);
    assert_eq!(class_for_name(".md"), FileClass::Binary);
    assert_eq!(class_for_name("README"), FileClass::Text);
    assert_eq!(class_for_name("Dockerfile.dev"), FileClass::Text);
    assert_eq!(class_for_name("unknown.xyz"), FileClass::Binary);
    assert_eq!(class_for_name("noextension"), FileClass::Binary);
    assert!(!is_image_extension("xyz") && !is_html_extension("xyz"));
    assert_eq!(html_mime_for_ext("xyz"), None);
    assert_eq!(is_image_extension(".SVG"), is_image_extension("svg"));
    assert_eq!(is_html_extension("HTM"), is_html_extension("htm"));
    assert_eq!(media_kind(Path::new("CLIP.MP4")), Some("video"));
    assert_eq!(media_kind(Path::new("photo.xyz")), None);
}
