//! MED-02: media island, directory playlist and image/audio/video opener
//! contract on the server-rendered side.
//!
//! The interactive playlist, focus return and fallback paths are exercised in
//! the browser integration scenario; here we lock the HTML/ARIA/URL contracts
//! the island consumes: media row attributes and display order, island
//! manifests, rendered Markdown zoom wrappers and no-JS links.

use axum::http::StatusCode;
use mirador::test_support::render::render_markdown;

use super::common::*;

fn zoom_href(html: &str) -> Option<String> {
    let marker = "<a class=\"zoom\" href=\"";
    let at = html.find(marker)? + marker.len();
    let rest = &html[at..];
    Some(rest[..rest.find('"')?].to_string())
}

fn img_attr(html: &str, name: &str) -> Option<String> {
    let img_start = html.find("<img ")?;
    let img = &html[img_start..];
    let end = img.find('>')?;
    let tag = &img[..end];
    let marker = format!(" {name}=\"");
    let at = tag.find(&marker)? + marker.len();
    let rest = &tag[at..];
    Some(rest[..rest.find('"')?].to_string())
}

fn zoom_pair(html: &str) -> (String, String) {
    let href = zoom_href(html).unwrap_or_else(|| panic!("missing zoom href in {html}"));
    let src = img_attr(html, "src").unwrap_or_else(|| panic!("missing img src in {html}"));
    (href, src)
}

fn gallery_fixture() -> Fixture {
    let fixture = Fixture::new("root");
    fixture.write_bytes("a-pixel.png", b"\x89PNG\r\n\x1a\n\0pixel");
    fixture.write_bytes("b-wide.png", b"\x89PNG\r\n\x1a\n\0wide");
    fixture.write_bytes("c-clip.mp4", b"\0\0\0\x18ftypisom\0clip");
    fixture.write_bytes("d-tone.wav", b"RIFF\0WAVEfmt \0tone");
    fixture.write_bytes("e-photo.jpg", b"\xff\xd8\xff\xe0\0jpeg");
    fixture.write(
        "gallery.md",
        "# Gallery\n\n![pixel alt](a-pixel.png \"title\")\n",
    );
    fixture
}

#[tokio::test]
async fn markdown_zoom_wrappers_keep_href_and_src_byte_identical() {
    // Inline and reference images are wrapped so the island can open a.zoom.
    let cases = [
        "![x](p.png)",
        "![x](my%20file.png)",
        "![x](a%23b.png)",
        "![x](100%25.png)",
        "![x](中文.png)",
        "![x](img%20dir/x%20y.png)",
        "![x](<a b.png>)",
        "![x](https://example.invalid/ext.png)",
        "![x](data:image/png;base64,AAAA)",
        "![x][r]\n\n[r]: p.png",
        "![x][]\n\n[x]: p.png",
        "![x]\n\n[x]: p.png",
    ];
    for source in cases {
        let out = render_markdown(source, "docs/a.md");
        let (href, src) = zoom_pair(&out);
        assert_eq!(href, src, "href/src must be byte-identical for {source}");
        assert!(
            out.contains("<a class=\"zoom\" href=\""),
            "missing zoom wrapper for {source}: {out}"
        );
        assert!(out.contains("<img src=\""), "missing img for {source}");
    }
    // Empty alt still wraps; the browser opener falls back to the href.
    let empty = render_markdown("![](p.png)", "docs/a.md");
    assert_eq!(zoom_href(&empty).as_deref(), Some("/docs/p.png"));
    assert_eq!(img_attr(&empty, "alt").as_deref(), Some(""));
    // Title stays on the image, not on the anchor.
    let titled = render_markdown("![x](p.png \"t\")", "docs/a.md");
    assert!(titled.contains(
        "<a class=\"zoom\" href=\"/docs/p.png\"><img src=\"/docs/p.png\" alt=\"x\" title=\"t\" /></a>"
    ));
    let before_img = titled.split("<img").next().unwrap();
    assert!(!before_img.contains("title="));
}

#[tokio::test]
async fn markdown_badges_and_raw_html_img_follow_media_opener_rules() {
    // Badge images inside links are never wrapped and are skipped by the
    // opener (a click keeps normal link navigation).
    for source in [
        "[![i](p.png)](u.md)",
        "[**![i](p.png)**](u.md)",
        "[*![i](p.png)*](u.md)",
        "[![i](data:image/png;base64,AAAA)](u.md)",
    ] {
        let out = render_markdown(source, "docs/a.md");
        assert!(!out.contains("class=\"zoom\""), "{source}: {out}");
        assert!(out.contains("<img src=\""), "{source}: {out}");
    }
    let out = render_markdown("[![i](p.png)](u.md)", "docs/a.md");
    assert_eq!(out.matches("<a ").count(), 1);
    assert!(out.contains("<a href=\"/docs/u.md\"><img src=\"/docs/p.png\" alt=\"i\" /></a>"));

    // Raw HTML <img> is emitted untouched (not wrapped in a.zoom); the media
    // island opens it from `.markdown-body img` using `currentSrc || src`.
    let raw = render_markdown(
        "<img id=\"raw\" src=\"p.png\" alt=\"raw alt\">",
        "docs/a.md",
    );
    assert!(
        raw.contains("<img id=\"raw\" src=\"p.png\" alt=\"raw alt\">"),
        "{raw}"
    );
    assert!(!raw.contains("class=\"zoom\""), "{raw}");
    assert!(raw.contains("alt=\"raw alt\""), "{raw}");
}

#[tokio::test]
async fn markdown_images_in_code_and_rejected_protocols_never_open_the_viewer() {
    assert_eq!(
        render_markdown("`![x](p.png)`", "docs/a.md")
            .matches("class=\"zoom\"")
            .count(),
        0
    );
    assert_eq!(
        render_markdown("```\n![x](p.png)\n```", "docs/a.md")
            .matches("class=\"zoom\"")
            .count(),
        0
    );
    for source in [
        "![x](javascript:alert(1))",
        "![x](vbscript:alert(1))",
        "![x](file:///etc/passwd)",
    ] {
        let out = render_markdown(source, "docs/a.md");
        assert!(!out.contains("<img"), "{source}: {out}");
        assert!(!out.contains("class=\"zoom\""), "{source}: {out}");
    }
    // Every image wrapped exactly once, including multiple images per paragraph.
    let two = render_markdown("![x](p.png) 与 ![y](q.png)", "docs/a.md");
    assert_eq!(two.matches("<a class=\"zoom\"").count(), 2);
    assert_eq!(two.matches("</a>").count(), 2);
}

#[tokio::test]
async fn markdown_page_keeps_zoom_links_and_does_not_mount_media_island() {
    let fixture = gallery_fixture();
    fixture.write(
        "gallery.md",
        "# Gallery\n\n![pixel alt](a-pixel.png \"title\")\n\n\
         [![badge alt](a-pixel.png)](#badge)\n\n\
         ![](b-wide.png)\n\n\
         <img id=\"raw-img\" src=\"b-wide.png\" alt=\"raw alt\">\n",
    );
    let router = router(state(fixture.root()));
    let reply = nav_page(&router, "/gallery.md").await;
    assert_eq!(reply.status, StatusCode::OK);
    let html = reply.text();

    // The media viewer is a document-level global service, so no page mounts a
    // `media` island; the document keeps its other islands and zoom markup.
    let manifest = islands(&html);
    assert!(!manifest.contains(&"media".to_string()), "{manifest:?}");
    for expected in ["appearance", "nav", "filetools", "toc", "export"] {
        assert!(
            manifest.contains(&expected.to_string()),
            "document manifest keeps {expected}: {manifest:?}"
        );
    }
    assert!(html.contains("data-page=\"doc\""));
    assert!(html.contains("<a class=\"zoom\" href=\"/a-pixel.png\">"));
    assert!(html.contains("<img src=\"/a-pixel.png\" alt=\"pixel alt\" title=\"title\" />"));
    // The badge link stays a plain link; the empty-alt image still zooms.
    assert_eq!(html.matches("<a class=\"zoom\"").count(), 2);
    assert!(html.contains("<a href=\"#badge\"><img src=\"/a-pixel.png\" alt=\"badge alt\" /></a>"));
    assert!(html.contains(
        "<a class=\"zoom\" href=\"/b-wide.png\"><img src=\"/b-wide.png\" alt=\"\" /></a>"
    ));
    // Raw HTML image is present and not wrapped by the renderer.
    assert!(html.contains("<img id=\"raw-img\" src=\"b-wide.png\" alt=\"raw alt\">"));
    assert!(!html.contains("<a class=\"zoom\" href=\"/b-wide.png\"><img id=\"raw-img\""));
    // Dialog and host are client-rendered only; without JS there is no overlay.
    assert!(!html.contains("media-viewer-host"));
    assert!(!html.contains("<dialog class=\"media-viewer\""));
}

#[tokio::test]
async fn directory_media_rows_follow_display_order_and_keep_no_js_links() {
    let fixture = gallery_fixture();
    fixture.write("readme.md", "# readme\n");
    let router = router(state(fixture.root()));
    let reply = page(&router, "/").await;
    assert_eq!(reply.status, StatusCode::OK);
    let html = reply.text();

    // Directory rows drive the playlist, but the manifest keeps its normal
    // directory islands without a `media` token.
    let manifest = islands(&html);
    assert!(!manifest.contains(&"media".to_string()), "{manifest:?}");
    for expected in ["dirrows", "dirzip"] {
        assert!(
            manifest.contains(&expected.to_string()),
            "directory manifest keeps {expected}: {manifest:?}"
        );
    }
    assert!(html.contains("data-page=\"dir\""));
    let rows = media_rows(&html);
    let files: Vec<&str> = rows.iter().map(|row| row.file.as_str()).collect();
    // Directory pages are sorted by display name; the island collects this DOM
    // order, so the server order is part of the playlist contract.
    assert_eq!(
        files,
        vec![
            "a-pixel.png",
            "b-wide.png",
            "c-clip.mp4",
            "d-tone.wav",
            "e-photo.jpg"
        ]
    );
    let kinds: Vec<&str> = rows.iter().map(|row| row.kind.as_str()).collect();
    assert_eq!(kinds, vec!["image", "image", "video", "audio", "image"]);
    let chunks = row_chunks(&html);
    for row in &rows {
        assert_eq!(row.src, format!("/{}", row.file));
        assert_eq!(row.name, row.file);
        let chunk = row_for(&chunks, &row.file).unwrap();
        assert!(
            chunk.contains(&format!("href=\"{}\"", row.src)),
            "{}",
            row.file
        );
        assert!(
            chunk.contains("?download=1"),
            "{} keeps its download action",
            row.file
        );
        assert!(
            !chunk.contains("?raw=1"),
            "{} has no source entry",
            row.file
        );
        assert_eq!(attr(chunk, "data-kind").as_deref(), Some("file"));
    }
    // Non-media entries are listed as ordinary rows with no media marker.
    for file in ["gallery.md", "readme.md"] {
        let chunk = row_for(&chunks, file).unwrap_or_else(|| panic!("missing row {file}"));
        assert!(attr(chunk, "data-media").is_none());
    }
    // Without JS the row name is still a normal same-origin link to the raw file.
    assert!(html.contains("<a class=\"nm\" href=\"/a-pixel.png\""));
    assert!(!html.contains("media-viewer-host"));
}

#[tokio::test]
async fn media_rows_mark_source_less_and_keep_download_action_only() {
    let fixture = gallery_fixture();
    let router = router(state(fixture.root()));
    let html = page(&router, "/").await.text();
    let chunks = row_chunks(&html);
    for (file, source) in [
        ("a-pixel.png", "/a-pixel.png"),
        ("b-wide.png", "/b-wide.png"),
        ("c-clip.mp4", "/c-clip.mp4"),
        ("d-tone.wav", "/d-tone.wav"),
        ("e-photo.jpg", "/e-photo.jpg"),
    ] {
        let row = row_for(&chunks, file).unwrap();
        assert!(
            row.contains(&format!("data-media-src=\"{source}\"")),
            "{file}"
        );
        assert!(
            row.contains(&format!("data-media-name=\"{file}\"")),
            "{file}"
        );
        // Media rows expose download + the hidden more slot, never a source page.
        assert!(!row.contains("?raw=1"), "{file}");
        assert!(row.contains("?download=1"), "{file}");
        let nm = row.find("<a class=\"nm\"").unwrap();
        let tag = &row[nm..row[nm..].find('>').unwrap() + nm];
        assert!(tag.contains(&format!("href=\"{source}\"")), "{file}: {tag}");
    }
}

#[tokio::test]
async fn unsupported_media_rows_keep_the_playlist_protocol_and_download_only_actions() {
    let fixture = gallery_fixture();
    fixture.write_bytes("scan.tif", b"\0tif placeholder");
    fixture.write_bytes("clip.avi", b"\0avi placeholder");
    fixture.write_bytes("tone.wma", b"\0wma placeholder");
    fixture.write("notes.txt", "notes\n");
    let router = router(state(fixture.root()));
    let html = page(&router, "/").await.text();
    let rows = media_rows(&html);
    // DOM order is the playlist order: unsupported rows sit among the
    // supported media rows exactly where the directory sort places them.
    let files: Vec<&str> = rows.iter().map(|row| row.file.as_str()).collect();
    assert_eq!(
        files,
        vec![
            "a-pixel.png",
            "b-wide.png",
            "c-clip.mp4",
            "clip.avi",
            "d-tone.wav",
            "e-photo.jpg",
            "scan.tif",
            "tone.wma",
        ]
    );
    let kinds: Vec<&str> = rows.iter().map(|row| row.kind.as_str()).collect();
    assert_eq!(
        kinds,
        vec![
            "image",
            "image",
            "video",
            "unsupported",
            "audio",
            "image",
            "unsupported",
            "unsupported",
        ]
    );
    let chunks = row_chunks(&html);
    for (file, src, icon) in [
        ("scan.tif", "/scan.tif", "image"),
        ("clip.avi", "/clip.avi", "video"),
        ("tone.wma", "/tone.wma", "audio"),
    ] {
        let row = row_for(&chunks, file).unwrap_or_else(|| panic!("missing row {file}"));
        assert!(
            row.contains(&format!("data-media-src=\"{src}\"")),
            "{file}: {row}"
        );
        assert!(
            row.contains(&format!("data-media-name=\"{file}\"")),
            "{file}: {row}"
        );
        assert!(
            row.contains(&format!("file-type-icon-{icon}")),
            "{file}: icon unchanged"
        );
        assert!(!row.contains("?raw=1"), "{file}: no source entry");
        assert!(row.contains("?download=1"), "{file}: download action");
        assert_eq!(attr(row, "data-kind").as_deref(), Some("file"), "{file}");
    }
    // Non-media rows keep their ordinary markup.
    for file in ["gallery.md", "notes.txt"] {
        let row = row_for(&chunks, file).unwrap_or_else(|| panic!("missing row {file}"));
        assert!(attr(row, "data-media").is_none(), "{file}: no data-media");
    }
}
