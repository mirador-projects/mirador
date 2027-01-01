//! BRW-02: row actions, media flags, file icons and file metadata.

use crate::common::*;
use axum::http::StatusCode;
use mirador::test_support::file_icons::{file_icon_for, file_icon_name, file_icon_svg};

const ICON_NAMES: [&str; 40] = [
    "markdown",
    "json",
    "javascript",
    "typescript",
    "python",
    "go",
    "rust",
    "java",
    "kotlin",
    "c",
    "cpp",
    "csharp",
    "ruby",
    "php",
    "lua",
    "console",
    "html",
    "css",
    "sass",
    "less",
    "xml",
    "yaml",
    "toml",
    "settings",
    "docker",
    "makefile",
    "zip",
    "jar",
    "epub",
    "pdf",
    "word",
    "powerpoint",
    "table",
    "image",
    "audio",
    "video",
    "font",
    "svg",
    "document",
    "database",
];

fn assert_mtime_shape(value: &str) {
    assert_eq!(value.len(), 16, "{value}");
    let bytes = value.as_bytes();
    assert_eq!(
        [bytes[4], bytes[7], bytes[10], bytes[13]],
        [b'-', b'-', b' ', b':'],
        "{value}"
    );
    for range in [0..4, 5..7, 8..10, 11..13, 14..16] {
        assert!(
            bytes[range].iter().all(u8::is_ascii_digit),
            "non-digit in {value}"
        );
    }
}

#[test]
fn file_icons_expose_forty_self_contained_monochrome_svgs() {
    let mut seen = std::collections::BTreeSet::new();
    for name in ICON_NAMES {
        let svg = file_icon_svg(name).unwrap_or_else(|| panic!("missing icon {name}"));
        assert!(seen.insert(name), "duplicate icon {name}");
        assert!(svg.starts_with("<svg "), "{name}: {svg}");
        assert!(svg.contains("viewBox="), "{name}");
        assert!(
            svg.contains(&format!("file-type-icon-{name}")),
            "{name}: {svg}"
        );
        assert!(svg.contains("fill=\"currentColor\""), "{name}: {svg}");
        assert!(!svg.contains("fill=\"#"), "{name}: color leaked");
        assert!(!svg.contains("stroke=\"#"), "{name}: color leaked");
        assert!(!svg.contains("<script"), "{name}: script leaked");
        assert!(!svg.contains("href=\"http"), "{name}: external href");
        assert!(!svg.contains("url(http"), "{name}: external url");
    }
    assert_eq!(seen.len(), 40);
    // The mapping table has no extra icon names beyond the 40 embedded SVGs.
    for name in ICON_NAMES {
        let (mapped, svg) = file_icon_for(&format!("sample.{name}")).unwrap_or(("", ""));
        if !mapped.is_empty() {
            assert_eq!(mapped, name, "sample.{name}");
            assert!(svg.contains(&format!("file-type-icon-{name}")), "{name}");
        }
    }
}

#[test]
fn file_icon_mapping_is_case_insensitive_and_handles_special_names() {
    for (file, expected) in [
        ("README.MD", "markdown"),
        ("a.markdown", "markdown"),
        ("笔记.MD", "markdown"),
        ("package.JSON", "json"),
        ("app.mjs", "javascript"),
        ("app.cjs", "javascript"),
        ("main.tsx", "typescript"),
        ("main.rs", "rust"),
        ("Main.java", "java"),
        ("build.gradle.kts", "kotlin"),
        ("lib.cpp", "cpp"),
        ("Program.CS", "csharp"),
        ("deploy.PS1", "console"),
        ("style.scss", "sass"),
        ("config.YML", "yaml"),
        ("photo.JPEG", "image"),
        ("icon.svg", "svg"),
        ("song.flac", "audio"),
        ("clip.mp4", "video"),
        ("font.woff2", "font"),
        ("archive.tar.gz", "zip"),
        ("book.epub", "epub"),
        ("report.pdf", "pdf"),
        ("sheet.xlsx", "table"),
        ("schema.sql", "database"),
        ("Dockerfile", "docker"),
        ("Dockerfile.prod", "docker"),
        ("Makefile", "makefile"),
        ("foo.MK", "makefile"),
        (".env", "settings"),
        (".env.local", "settings"),
        ("go.mod", "go"),
        ("go.sum", "go"),
        ("Gemfile", "ruby"),
        ("Cargo.lock", "toml"),
        ("Cargo.toml", "toml"),
        (".gitignore", "settings"),
        (".gitmodules", "settings"),
        (".gitattributes", "settings"),
        (".editorconfig", "settings"),
        (".npmrc", "settings"),
        (".nvmrc", "settings"),
        (".dockerignore", "docker"),
        ("docker-compose.yml", "docker"),
        ("Makefile.dev", "makefile"),
        ("notes.rst", "document"),
        ("legacy.dtd", "xml"),
        ("page.shtml", "html"),
        ("sample.mts", "typescript"),
        ("sample.webmanifest", "json"),
        ("sample.jsonl", "json"),
        ("sample.prop", "settings"),
        ("sample.mf", "settings"),
        ("sample.sass", "sass"),
        ("sample.csv", "table"),
        ("sample.tsv", "table"),
    ] {
        assert_eq!(file_icon_name(file), Some(expected), "{file}");
    }
    for file in [
        "unknown.xyz",
        "noextension",
        "README",
        "图标", // extensionless Chinese-only name
    ] {
        assert_eq!(file_icon_name(file), None, "{file}");
    }
    // Icon-name extensions only map when a registered type owns the extension;
    // `sample.document` stays on the `draft` fallback.
    assert_eq!(file_icon_name("sample.document"), None);
    assert_eq!(file_icon_name("sample.settings"), Some("settings"));
    assert_eq!(file_icon_name("sample.svg"), Some("svg"));
    // The server template falls back to Material Symbols `draft` for these.
    assert!(file_icon_for("unknown.xyz").is_none());
}

#[tokio::test]
async fn rows_use_embedded_icons_folder_icon_and_draft_fallback() {
    let fixture = Fixture::new("root");
    fixture.mkdir("alpha");
    fixture.write("a.md", "# A\n");
    fixture.write("sample.rs", "fn main() {}\n");
    fixture.write("Dockerfile", "FROM scratch\n");
    fixture.write("README", "plain readme\n");
    fixture.write("unknown.xyz", "payload\n");
    fixture.write("UPPER.MD", "UPPER\n");
    fixture.write("图标 文件.md", "# icon\n");
    fixture.write("index.html", "<!doctype html><title>x</title>\n");
    fixture.write_bytes("image.png", b"\x89PNG\r\n\x1a\n");
    let app = router(app_state(fixture.root()));
    let reply = nav_page(&app, "/").await;
    assert_eq!(reply.status, StatusCode::OK);
    let html = reply.text();

    for (file, icon) in [
        ("a.md", "markdown"),
        ("UPPER.MD", "markdown"),
        ("图标 文件.md", "markdown"),
        ("sample.rs", "rust"),
        ("Dockerfile", "docker"),
        ("index.html", "html"),
        ("image.png", "image"),
    ] {
        let row = row_html(&html, &format!("data-file=\"{file}\"")).expect(file);
        assert!(
            row.contains(&format!(
                "<span class=\"file-icon\"><svg class=\"file-type-icon file-type-icon-{icon}\""
            )),
            "{file}: {row}"
        );
        assert!(row.contains("fill=\"currentColor\""), "{file}: {row}");
        // No per-type wrapper or background: every file shares the neutral base block.
        assert!(!row.contains("file-icon--"), "{file}: {row}");
        assert!(!row.contains("file-icon file-icon-"), "{file}: {row}");
    }
    for file in ["unknown.xyz", "README"] {
        let row = row_html(&html, &format!("data-file=\"{file}\"")).expect(file);
        assert!(
            row.contains(
                "class=\"file-icon\"><span class=\"icon material-symbols-rounded\" data-icon=\"draft\""
            ),
            "{file}: {row}"
        );
        assert!(!row.contains("<svg class=\"icon\""), "{file}: {row}");
        assert!(!row.contains("file-type-icon"), "{file}: {row}");
    }
    let folder = row_html(&html, "data-kind=\"dir\" data-name=\"alpha\"").expect("alpha");
    assert!(
        folder.contains(
            "class=\"file-icon folder\"><span class=\"icon material-symbols-rounded\" data-icon=\"folder\""
        ),
        "{folder}"
    );
    assert!(!folder.contains("file-type-icon"), "{folder}");
}

#[tokio::test]
async fn file_sizes_start_at_kb_on_a_1024_base_and_drop_trailing_zeros() {
    let fixture = Fixture::new("root");
    let cases = [
        (0u64, "0 KB"),
        (1, "<1 KB"),
        (1023, "<1 KB"),
        (1024, "1 KB"),
        (1536, "1.5 KB"),
        (3985, "3.9 KB"),
        (19_442, "19 KB"),
        (1024 * 1024 - 1, "1 MB"),
        (1024 * 1024, "1 MB"),
        (20 * 1024 * 1024, "20 MB"),
        (1024 * 1024 * 1024, "1 GB"),
    ];
    for (index, (size, _)) in cases.iter().enumerate() {
        fixture.sparse(&format!("size-{index:02}.bin"), *size);
    }
    let app = router(app_state(fixture.root()));
    let html = nav_page(&app, "/").await.text();
    for (index, (size, label)) in cases.iter().enumerate() {
        let file = format!("size-{index:02}.bin");
        let row =
            row_html(&html, &format!("data-file=\"{file}\"")).unwrap_or_else(|| panic!("{file}"));
        assert!(
            row.contains(&format!("data-size=\"{size}\"")),
            "{file}: {row}"
        );
        assert!(
            row.contains(&format!("class=\"meta-size\">{label}</span>")),
            "{file} expects {label}: {row}"
        );
        let time = text_after(row, "class=\"meta-time\">");
        assert_mtime_shape(&time);
        let mtime = attr(row, "data-mtime").expect("data-mtime");
        assert!(mtime.parse::<u64>().is_ok(), "{file}: {mtime}");
    }
}

#[tokio::test]
async fn file_rows_mark_html_source_and_directory_zip_from_mode() {
    let fixture = Fixture::new("root");
    fixture.mkdir("alpha");
    fixture.write("sub/index.html", "<!doctype html><title>index</title>\n");
    fixture.write(
        "sub/page.xhtml",
        "<?xml version=\"1.0\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"><body/></html>\n",
    );
    fixture.write("a.md", "# A\n");
    fixture.write("notes.txt", "hello\n");
    fixture.write_bytes("bin.dat", b"abc\0def");
    fixture.write_bytes("image.png", b"\x89PNG\r\n\x1a\n");
    fixture.write_bytes("clip.mp4", b"video");
    fixture.write_bytes("tone.wav", b"audio");

    let page_app = router(app_state(fixture.root()));
    let root = nav_page(&page_app, "/").await.text();
    let sub = nav_page(&page_app, "/sub/").await.text();
    for file in ["index.html", "page.xhtml"] {
        let row = row_html(&sub, &format!("data-file=\"{file}\"")).expect(file);
        let raw = format!("href=\"/sub/{file}?raw=1\"");
        assert!(row.contains(&raw), "{file}: {row}");
        assert!(
            row.contains("data-loading-scene=\"preview\""),
            "{file}: {row}"
        );
        assert!(
            row.contains(&format!("href=\"/sub/{file}?download=1\"")),
            "{file}: {row}"
        );
    }
    let html_row = row_html(&sub, "data-file=\"index.html\"").unwrap();
    let raw_pos = html_row.find("?raw=1").unwrap();
    let download_pos = html_row.find("?download=1").unwrap();
    assert!(
        raw_pos < download_pos,
        "source action precedes download: {html_row}"
    );
    // Non-HTML rows have no source entry and exactly one inline download action.
    for file in [
        "a.md",
        "notes.txt",
        "bin.dat",
        "image.png",
        "clip.mp4",
        "tone.wav",
    ] {
        let row = row_html(&root, &format!("data-file=\"{file}\"")).expect(file);
        assert!(!row.contains("?raw=1"), "{file}: {row}");
        assert_eq!(row.matches("?download=1").count(), 1, "{file}: {row}");
    }
    let media = row_html(&root, "data-file=\"image.png\"").unwrap();
    for expected in [
        "data-media=\"image\"",
        "data-media-src=\"/image.png\"",
        "data-media-name=\"image.png\"",
    ] {
        assert!(media.contains(expected), "{expected}: {media}");
    }
    assert!(media.contains("data-loading-scene=\"preview\""), "{media}");
    let video = row_html(&root, "data-file=\"clip.mp4\"").unwrap();
    assert!(video.contains("data-media=\"video\""), "{video}");
    let audio = row_html(&root, "data-file=\"tone.wav\"").unwrap();
    assert!(audio.contains("data-media=\"audio\""), "{audio}");
    // Unknown binary has no loading scene (direct download only).
    let binary = row_html(&root, "data-file=\"bin.dat\"").unwrap();
    assert!(!binary.contains("data-loading-scene"), "{binary}");
    // Every directory row carries the folder-zip action.
    let dir = row_html(&root, "data-kind=\"dir\" data-name=\"alpha\"").unwrap();
    assert!(dir.contains("href=\"/alpha/?download=zip\""), "{dir}");
    assert!(dir.contains("data-zip=\"1\""), "{dir}");
    // HTML rows keep both the source entry and the download entry.
    let html_row = row_html(&sub, "data-file=\"index.html\"").unwrap();
    assert!(html_row.contains("?raw=1"), "{html_row}");
    assert!(html_row.contains("?download=1"), "{html_row}");
    // Media rows stay marked without a source entry.
    let image = row_html(&root, "data-file=\"image.png\"").unwrap();
    assert!(!image.contains("?raw=1"), "{image}");
    assert!(image.contains("data-media=\"image\""), "{image}");
}

#[tokio::test]
async fn file_page_exposes_kind_size_encoding_and_line_metadata() {
    let fixture = Fixture::new("root");
    fixture.write("notes.txt", "hello\nworld\n");
    fixture.write("a.md", "# Doc\n\nbody\n");
    let app = router(app_state(fixture.root()));

    let text = nav_page(&app, "/notes.txt").await;
    assert_eq!(text.status, StatusCode::OK);
    assert!(
        text.text()
            .contains("<title>notes.txt · 源码 · mirador</title>")
    );
    let html = text.text();
    assert!(
        html.contains("source-kind meta-chip meta-chip--primary\" data-icon=\"code\">文本</span>"),
        "{html}"
    );
    assert!(
        html.contains("data-icon=\"database\">&lt;1 KB</span>"),
        "{html}"
    );
    assert!(
        html.contains("source-encoding meta-chip\" data-icon=\"translate\" title=\"检测编码：UTF-8\">UTF-8</span>"),
        "{html}"
    );
    assert!(
        html.contains("data-icon=\"format_list_numbered\">2 行</span>"),
        "{html}"
    );
    assert!(
        html.contains("data-current-path=\"notes.txt\" data-current-dir=\"0\""),
        "{html}"
    );
    assert!(
        html.contains("class=\"more-menu island-meta-menu\""),
        "{html}"
    );
    assert!(html.contains("<meta name=\"description\""), "{html}");

    let doc = nav_page(&app, "/a.md").await;
    assert_eq!(doc.status, StatusCode::OK);
    let doc_html = doc.text();
    assert!(
        doc_html.contains("<title>a.md · mirador</title>"),
        "{doc_html}"
    );
    assert!(doc_html.contains("Markdown</span>"), "{doc_html}");
    assert!(doc_html.contains("class=\"markdown-body\""), "{doc_html}");
    assert!(
        doc_html.contains("data-icon=\"format_list_numbered\">3 行</span>"),
        "{doc_html}"
    );
    assert!(
        doc_html.contains("data-current-path=\"a.md\" data-current-dir=\"0\""),
        "{doc_html}"
    );
}
