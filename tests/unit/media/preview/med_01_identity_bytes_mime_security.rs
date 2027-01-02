//! MED-01: media identity, original bytes, MIME and security boundaries.
//!
//! Everything here goes through the real main-origin router: directory rows,
//! raw byte responses, headers, archive rows and the media plugin switch.

use axum::http::StatusCode;

use super::common::*;

const SVG_CSP: &str = "sandbox allow-top-navigation-by-user-activation";

/// ext, media kind, response MIME. Mirrors the plugin's extension table and the
/// server's MIME table; every entry is exercised in both lowercase and
/// uppercase extension spellings.
const MEDIA_TABLE: &[(&str, &str, &str)] = &[
    ("png", "image", "image/png"),
    ("jpg", "image", "image/jpeg"),
    ("jpeg", "image", "image/jpeg"),
    ("gif", "image", "image/gif"),
    ("webp", "image", "image/webp"),
    ("avif", "image", "image/avif"),
    ("bmp", "image", "image/bmp"),
    ("ico", "image", "image/x-icon"),
    ("svg", "image", "image/svg+xml"),
    ("mp4", "video", "video/mp4"),
    ("m4v", "video", "video/x-m4v"),
    ("webm", "video", "video/webm"),
    ("ogv", "video", "video/ogg"),
    ("mov", "video", "video/quicktime"),
    ("mp3", "audio", "audio/mpeg"),
    ("wav", "audio", "audio/wav"),
    ("ogg", "audio", "audio/ogg"),
    ("oga", "audio", "audio/ogg"),
    ("flac", "audio", "audio/flac"),
    ("m4a", "audio", "audio/m4a"),
    ("aac", "audio", "audio/aac"),
    ("opus", "audio", "audio/ogg"),
];

fn binary_payload(ext: &str) -> Vec<u8> {
    let mut bytes = format!("\0media-bytes-{ext}").into_bytes();
    bytes.extend([1, 2, 255]);
    bytes
}

fn media_fixture() -> Fixture {
    let fixture = Fixture::new("root");
    for (ext, _, _) in MEDIA_TABLE {
        fixture.write_bytes(&format!("lower.{ext}"), &binary_payload(ext));
        fixture.write_bytes(
            &format!("UPPER.{}", ext.to_ascii_uppercase()),
            &binary_payload(ext),
        );
    }
    fixture
}

#[tokio::test]
async fn every_media_extension_maps_to_row_kind_and_case_insensitively() {
    let fixture = media_fixture();
    let router = router(state(fixture.root()));
    let reply = page(&router, "/").await;
    assert_eq!(reply.status, StatusCode::OK);
    for (ext, kind, _) in MEDIA_TABLE {
        for file in [
            format!("lower.{ext}"),
            format!("UPPER.{}", ext.to_ascii_uppercase()),
        ] {
            let row = media_row(&reply.text(), &file)
                .unwrap_or_else(|| panic!("missing media row for {file}"));
            assert_eq!(row.kind, *kind, "{file}");
            assert_eq!(row.src, format!("/{file}"), "{file}");
            assert_eq!(row.name, file, "{file}");
        }
    }
    // Extension-less and unrelated files never receive media markers.
    fixture.write("plain.txt", "plain");
    fixture.write("onlyname", "no extension");
    let reply = page(&router, "/").await;
    assert!(media_row(&reply.text(), "plain.txt").is_none());
    assert!(media_row(&reply.text(), "onlyname").is_none());
}

#[tokio::test]
async fn media_bytes_and_mime_are_served_untouched() {
    let fixture = media_fixture();
    let router = router(state(fixture.root()));
    for (ext, _, mime) in MEDIA_TABLE {
        let file = format!("lower.{ext}");
        let payload = binary_payload(ext);
        let reply = nav_page(&router, &format!("/{file}")).await;
        assert_eq!(reply.status, StatusCode::OK, "{file}");
        assert_eq!(reply.content_type(), *mime, "{file}");
        assert!(!reply.content_type().contains("charset"), "{file}");
        assert_eq!(reply.body, payload, "{file}");
        assert_eq!(reply.disposition(), "", "{file}");
        assert_eq!(reply.header("cache-control"), "no-store", "{file}");
        assert_eq!(reply.header("x-content-type-options"), "nosniff", "{file}");
        assert_eq!(reply.header("accept-ranges"), "", "{file}");
        assert_eq!(reply.header("content-range"), "", "{file}");
        let body = reply.text();
        assert!(!body.contains("source-wrap"), "{file}");
        assert!(!body.contains("markdown-body"), "{file}");
    }
    // Uppercase extensions keep the same MIME mapping.
    for (file, mime) in [
        ("UPPER.PNG", "image/png"),
        ("UPPER.JPG", "image/jpeg"),
        ("UPPER.MP4", "video/mp4"),
        ("UPPER.WAV", "audio/wav"),
    ] {
        let reply = nav_page(&router, &format!("/{file}")).await;
        assert_eq!(reply.status, StatusCode::OK, "{file}");
        assert_eq!(reply.content_type(), mime, "{file}");
        assert_eq!(
            reply.body,
            binary_payload(&file.to_ascii_lowercase()[6..]),
            "{file}"
        );
    }
}

#[tokio::test]
async fn media_extension_forces_raw_bytes_even_when_content_looks_like_text() {
    // Image extensions are classified as binary from the extension alone: the
    // bytes are forwarded verbatim and never sniffed or transcoded.
    let fixture = Fixture::new("root");
    let text = b"not an image at all\n";
    let svg = b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>";
    fixture.write_bytes("fake.png", text);
    fixture.write_bytes("fake.gif", text);
    fixture.write_bytes("fake.svg", svg);
    let router = router(state(fixture.root()));
    for (file, mime, expected) in [
        ("fake.png", "image/png", text.as_slice()),
        ("fake.gif", "image/gif", text.as_slice()),
        ("fake.svg", "image/svg+xml", svg.as_slice()),
    ] {
        let reply = nav_page(&router, &format!("/{file}")).await;
        assert_eq!(reply.status, StatusCode::OK, "{file}");
        assert_eq!(reply.content_type(), mime, "{file}");
        assert_eq!(reply.body, expected, "{file}");
    }
}

#[tokio::test]
async fn plain_text_in_audio_video_extensions_is_served_as_raw_media() {
    // Audio/video extensions are forced binary by extension: text-looking bytes
    // must be served as raw media bytes with the media MIME, matching the
    // directory row's media marker (no source page / sniffing).
    let fixture = Fixture::new("root");
    let mp4_bytes = b"plain text pretending to be video\n";
    let wav_bytes = b"plain text pretending to be audio\n";
    fixture.write_bytes("textlike.mp4", mp4_bytes);
    fixture.write_bytes("textlike.wav", wav_bytes);
    let router = router(state(fixture.root()));
    let dir = page(&router, "/").await;
    for file in ["textlike.mp4", "textlike.wav"] {
        assert!(media_row(&dir.text(), file).is_some(), "{file}");
    }
    for (file, mime, bytes) in [
        ("textlike.mp4", "video/mp4", mp4_bytes.as_slice()),
        ("textlike.wav", "audio/wav", wav_bytes.as_slice()),
    ] {
        let reply = nav_page(&router, &format!("/{file}")).await;
        assert_eq!(reply.status, StatusCode::OK, "{file}");
        assert_eq!(reply.content_type(), mime, "{file}");
        assert_eq!(reply.body, bytes, "{file}");
        assert!(!reply.text().contains("source-wrap"), "{file}");
    }
}

#[tokio::test]
async fn non_media_extensions_are_not_marked_and_media_rows_have_no_source_entry() {
    let fixture = Fixture::new("root");
    fixture.write(
        "embed.xhtml",
        "<html xmlns=\"http://www.w3.org/1999/xhtml\"><body>x</body></html>",
    );
    fixture.write_bytes("sample.pdf", b"%PDF-1.4\n\0binary");
    fixture.write("notes.txt", "notes\n");
    fixture.write("guide.md", "# Guide\n");
    fixture.write_bytes("pixel.png", &binary_payload("png"));
    fixture.write_bytes(
        "sample.svg",
        b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
    );
    let router = router(state(fixture.root()));
    let reply = page(&router, "/").await;
    let html = reply.text();
    let chunks = row_chunks(&html);

    for file in ["embed.xhtml", "sample.pdf", "notes.txt", "guide.md"] {
        let row = row_for(&chunks, file).unwrap_or_else(|| panic!("missing row {file}"));
        assert!(
            attr(row, "data-media").is_none(),
            "{file} must not be media"
        );
    }
    for (file, kind) in [("pixel.png", "image"), ("sample.svg", "image")] {
        let row = row_for(&chunks, file).unwrap_or_else(|| panic!("missing row {file}"));
        assert_eq!(attr(row, "data-media").as_deref(), Some(kind), "{file}");
        assert!(
            !row.contains("?raw=1"),
            "{file} media row must not expose a source entry"
        );
    }
    // `.xhtml` is an HTML document, not media, and keeps its source entry.
    let xhtml_row = row_for(&chunks, "embed.xhtml").unwrap();
    assert!(xhtml_row.contains("?raw=1"), "xhtml keeps source entry");
    let xhtml = nav_page(&router, "/embed.xhtml").await;
    assert_eq!(xhtml.status, StatusCode::OK);
    assert_eq!(xhtml.content_type(), "application/xhtml+xml");

    // `.svg` is an image; PDF stays a browser-native binary but is not media.
    assert_eq!(
        nav_page(&router, "/sample.svg").await.content_type(),
        "image/svg+xml"
    );
    assert_eq!(
        nav_page(&router, "/sample.pdf").await.content_type(),
        "application/pdf"
    );
}

#[tokio::test]
async fn head_download_and_charset_headers_for_media() {
    let fixture = Fixture::new("root");
    fixture.write_bytes("pixel.png", &binary_payload("png"));
    fixture.write_bytes("clip.mp4", &binary_payload("mp4"));
    fixture.write_bytes("tone.wav", &binary_payload("wav"));
    fixture.write(
        "evil.svg",
        "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>document.documentElement.dataset.x=1</script></svg>",
    );
    let router = router(state(fixture.root()));

    let pixel = binary_payload("png");
    let head_reply = head(&router, "/pixel.png").await;
    assert_eq!(head_reply.status, StatusCode::OK);
    assert_eq!(head_reply.content_type(), "image/png");
    assert_eq!(head_reply.header("content-length"), pixel.len().to_string());
    assert!(head_reply.body.is_empty(), "HEAD body must be empty");
    assert_eq!(head_reply.disposition(), "");

    for file in ["pixel.png", "clip.mp4", "tone.wav"] {
        let reply = get(&router, &format!("/{file}?download=1")).await;
        assert_eq!(reply.status, StatusCode::OK, "{file}");
        assert!(
            reply.disposition().starts_with("attachment;"),
            "{file}: {}",
            reply.disposition()
        );
        assert!(
            reply.disposition().contains(file),
            "{file}: {}",
            reply.disposition()
        );
        assert!(!reply.content_type().contains("charset"), "{file}");
        assert!(!reply.header("content-disposition").is_empty());
    }

    // Direct SVG open is sandboxed, keeps its original script bytes, and a
    // download keeps both the attachment disposition and the sandbox CSP.
    let svg = nav_page(&router, "/evil.svg").await;
    assert_eq!(svg.status, StatusCode::OK);
    assert_eq!(svg.content_type(), "image/svg+xml");
    assert_eq!(svg.header("content-security-policy"), SVG_CSP);
    assert!(svg.text().contains("<script>"));
    let svg_head = head(&router, "/evil.svg").await;
    assert_eq!(svg_head.header("content-security-policy"), SVG_CSP);
    assert!(svg_head.body.is_empty());
    let svg_download = get(&router, "/evil.svg?download=1").await;
    assert!(svg_download.disposition().starts_with("attachment;"));
    assert_eq!(svg_download.header("content-security-policy"), SVG_CSP);
    assert_eq!(svg_download.content_type(), "image/svg+xml");
    assert_eq!(svg_download.body, svg.body);

    // Pages embedding media keep CSP allowances for same-origin/data/https
    // images and media; SVG lives in `<img>`, never injected into the page.
    fixture.write("embed.md", "# Embed\n\n![evil](evil.svg)\n");
    let doc = nav_page(&router, "/embed.md").await;
    assert_eq!(doc.status, StatusCode::OK);
    let csp = doc.header("content-security-policy");
    assert!(csp.contains("img-src 'self' https: data:"), "{csp}");
    assert!(csp.contains("media-src 'self' https: data:"), "{csp}");
    let body = doc.text();
    assert!(
        body.contains("<img src=\"/evil.svg\""),
        "markdown embeds svg via img"
    );
    assert!(body.contains("class=\"zoom\""));
    assert!(!body.contains("document.documentElement.dataset.x"));
}

#[tokio::test]
async fn max_preview_does_not_affect_media_and_media_never_enters_lite_mode() {
    let fixture = Fixture::new("root");
    let mut big = vec![b'x'; 512];
    // NUL keeps audio/video from being sniffed as text while staying > limit.
    big[0] = 0;
    fixture.write_bytes("big.png", &big);
    fixture.write_bytes("big.mp4", &big);
    fixture.write_bytes("big.wav", &big);
    fixture.write("big.txt", &"text ".repeat(128));
    fixture.write("big.md", &format!("# Big\n\n{}\n", "text ".repeat(128)));
    let router = router(with_max_preview(fixture.root(), 16));

    for (file, mime) in [
        ("big.png", "image/png"),
        ("big.mp4", "video/mp4"),
        ("big.wav", "audio/wav"),
    ] {
        let reply = nav_page(&router, &format!("/{file}")).await;
        assert_eq!(reply.status, StatusCode::OK, "{file}");
        assert_eq!(reply.content_type(), mime, "{file}");
        assert_eq!(reply.body, big, "{file}");
        assert_eq!(reply.disposition(), "", "{file} must stay inline");
        let body = reply.text();
        assert!(!body.contains("data-source-lite"), "{file}");
        assert!(!body.contains("轻量源码模式"), "{file}");
        assert!(!body.contains("source-wrap"), "{file}");
        let download = get(&router, &format!("/{file}?download=1")).await;
        assert!(download.disposition().starts_with("attachment;"), "{file}");
        assert_eq!(download.body, big, "{file}");
    }
    // Documents still switch to the lightweight source page above the limit.
    for file in ["big.txt", "big.md"] {
        let reply = nav_page(&router, &format!("/{file}")).await;
        assert_eq!(reply.status, StatusCode::OK, "{file}");
        assert_eq!(reply.content_type(), "text/html; charset=utf-8", "{file}");
        let body = reply.text();
        assert!(body.contains("data-source-lite=\"1\""), "{file}");
        assert!(body.contains("轻量源码模式"), "{file}");
        assert!(body.contains("source-wrap"), "{file}");
    }
}

#[tokio::test]
async fn media_is_served_directly_without_redirects() {
    let fixture = Fixture::new("root");
    fixture.write_bytes("pixel.png", &binary_payload("png"));
    fixture.write_bytes("clip.mp4", &binary_payload("mp4"));
    fixture.write_bytes("tone.wav", &binary_payload("wav"));
    fixture.write_bytes("sample.pdf", b"%PDF-1.4\n\0binary");
    fixture.write(
        "evil.svg",
        "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>document.documentElement.dataset.x=1</script></svg>",
    );
    fixture.write(
        "embed.xhtml",
        "<html xmlns=\"http://www.w3.org/1999/xhtml\"><body>x</body></html>",
    );
    let router = router(state(fixture.root()));

    for (file, mime, payload) in [
        ("pixel.png", "image/png", binary_payload("png")),
        ("clip.mp4", "video/mp4", binary_payload("mp4")),
        ("tone.wav", "audio/wav", binary_payload("wav")),
        (
            "sample.pdf",
            "application/pdf",
            b"%PDF-1.4\n\0binary".to_vec(),
        ),
    ] {
        let reply = nav_page(&router, &format!("/{file}")).await;
        assert_eq!(reply.status, StatusCode::OK, "{file}");
        assert_eq!(reply.content_type(), mime, "{file}");
        assert_eq!(reply.body, payload, "{file}");
        assert_eq!(reply.header("location"), "", "{file} must not redirect");
        assert_eq!(reply.disposition(), "", "{file}");
        assert!(!reply.text().contains("source-wrap"), "{file}");
    }
    let svg = nav_page(&router, "/evil.svg").await;
    assert_eq!(svg.status, StatusCode::OK);
    assert_eq!(svg.content_type(), "image/svg+xml");
    assert_eq!(svg.header("content-security-policy"), SVG_CSP);
    assert_eq!(svg.header("location"), "");

    let dir = page(&router, "/").await;
    assert!(media_row(&dir.text(), "pixel.png").is_some());
    assert!(media_row(&dir.text(), "clip.mp4").is_some());
    assert!(media_row(&dir.text(), "tone.wav").is_some());
}

#[tokio::test]
async fn archive_inner_media_rows_and_raw_bytes() {
    let fixture = Fixture::new("root");
    fixture.write_zip(
        "bundle.zip",
        &[
            ("pixel.png", &binary_payload("png")),
            ("tone.wav", &binary_payload("wav")),
            ("notes.txt", b"plain notes\n"),
        ],
    );
    let router = router(state(fixture.root()));
    let dir = nav_page(&router, "/bundle.zip/").await;
    assert_eq!(dir.status, StatusCode::OK);
    let html = dir.text();
    let pixel = media_row(&html, "pixel.png").expect("archive image row");
    assert_eq!(pixel.kind, "image");
    assert_eq!(pixel.src, "/bundle.zip/pixel.png");
    let tone = media_row(&html, "tone.wav").expect("archive audio row");
    assert_eq!(tone.kind, "audio");
    assert_eq!(tone.src, "/bundle.zip/tone.wav");
    assert!(media_row(&html, "notes.txt").is_none());

    let raw = nav_page(&router, "/bundle.zip/pixel.png").await;
    assert_eq!(raw.status, StatusCode::OK);
    assert_eq!(raw.content_type(), "image/png");
    assert_eq!(raw.body, binary_payload("png"));
    let wav = nav_page(&router, "/bundle.zip/tone.wav").await;
    assert_eq!(wav.status, StatusCode::OK);
    assert_eq!(wav.content_type(), "audio/wav");
    assert_eq!(wav.body, binary_payload("wav"));
}

#[tokio::test]
async fn media_row_escapes_name_and_encodes_src_paths() {
    let fixture = Fixture::new("root");
    fixture.write_bytes("A&B 图.png", &binary_payload("png"));
    fixture.write_bytes("space name.png", &binary_payload("png"));
    let router = router(state(fixture.root()));
    let html = page(&router, "/").await.text();
    let row = media_row(&html, "A&B 图.png").expect("special-name row");
    assert_eq!(row.kind, "image");
    assert_eq!(row.name, "A&B 图.png");
    assert_eq!(row.src, "/A&B%20%E5%9B%BE.png");
    let special_chunks = row_chunks(&html);
    let raw_row = row_for(&special_chunks, "A&B 图.png").unwrap();
    assert!(raw_row.contains("data-media-name=\"A&amp;B 图.png\""));
    assert!(raw_row.contains("data-media-src=\"/A&amp;B%20%E5%9B%BE.png\""));
    let space = media_row(&html, "space name.png").unwrap();
    assert_eq!(space.src, "/space%20name.png");
    assert_eq!(space.name, "space name.png");
    let fetched = nav_page(&router, "/A&B%20%E5%9B%BE.png").await;
    assert_eq!(fetched.status, StatusCode::OK);
    assert_eq!(fetched.body, binary_payload("png"));
}

#[tokio::test]
async fn wildcard_accept_and_range_return_full_200_bytes() {
    let fixture = Fixture::new("root");
    let payload = binary_payload("png");
    fixture.write_bytes("pixel.png", &payload);
    let router = router(state(fixture.root()));

    // Accept: */* is treated like a legacy subresource request; media still
    // arrives as original bytes and the navigation MIME.
    let star = wildcard(&router, "/pixel.png").await;
    assert_eq!(star.status, StatusCode::OK);
    assert_eq!(star.content_type(), "image/png");
    assert_eq!(star.body, payload);
    assert_eq!(star.disposition(), "");
    let nav = nav_page(&router, "/pixel.png").await;
    assert_eq!(nav.status, StatusCode::OK);
    assert_eq!(nav.body, payload);

    // MED-01 product behavior: no Range support. Range returns the full 200
    // body, never 206 and never advertises Accept-Ranges.
    let range = ranged(&router, "/pixel.png", "bytes=0-9").await;
    assert_eq!(range.status, StatusCode::OK);
    assert_ne!(range.status, StatusCode::PARTIAL_CONTENT);
    assert_eq!(range.header("accept-ranges"), "");
    assert_eq!(range.header("content-range"), "");
    assert_eq!(range.body, payload);
    assert_eq!(range.header("content-length"), payload.len().to_string());
}

#[tokio::test]
async fn formatter_switches_leave_media_rows_and_raw_bytes_intact() {
    let fixture = Fixture::new("root");
    fixture.write_bytes("pixel.png", &binary_payload("png"));
    fixture.write_bytes("tone.wav", &binary_payload("wav"));
    fixture.write("guide.md", "# Guide\n\n![pixel](pixel.png)\n");
    fixture.write_zip("bundle.zip", &[("pixel.png", &binary_payload("png"))]);
    let router = router(with_formatters_disabled(fixture.root()));

    // Directory media rows stay present even with every optional formatter
    // switched off; the viewer itself is not a page island.
    let dir = page(&router, "/").await;
    let html = dir.text();
    for (file, kind) in [("pixel.png", "image"), ("tone.wav", "audio")] {
        let row = media_row(&html, file)
            .unwrap_or_else(|| panic!("missing media row for {file}: {html}"));
        assert_eq!(row.kind, kind, "{file}");
        assert_eq!(row.src, format!("/{file}"), "{file}");
        assert_eq!(row.name, file, "{file}");
    }
    assert!(
        !has_island(&html, "media"),
        "no media island in the directory"
    );
    // The files stay directly reachable as raw bytes.
    let pixel = nav_page(&router, "/pixel.png").await;
    assert_eq!(pixel.status, StatusCode::OK);
    assert_eq!(pixel.content_type(), "image/png");
    assert_eq!(pixel.body, binary_payload("png"));

    let doc = nav_page(&router, "/guide.md").await;
    assert_eq!(doc.status, StatusCode::OK);
    assert!(
        !has_island(&doc.text(), "media"),
        "doc page must not mount media island"
    );
    assert!(
        doc.text().contains("class=\"zoom\""),
        "renderer still wraps images"
    );

    let archive = nav_page(&router, "/bundle.zip/").await;
    assert_eq!(archive.status, StatusCode::OK);
    let row = media_row(&archive.text(), "pixel.png").expect("archive media row");
    assert_eq!(row.kind, "image");
    assert_eq!(row.src, "/bundle.zip/pixel.png");
    assert!(!has_island(&archive.text(), "media"));
    let inner = nav_page(&router, "/bundle.zip/pixel.png").await;
    assert_eq!(inner.status, StatusCode::OK);
    assert_eq!(inner.content_type(), "image/png");
    assert_eq!(inner.body, binary_payload("png"));
}

#[tokio::test]
async fn media_viewer_is_a_global_service_and_never_a_page_island() {
    let fixture = Fixture::new("root");
    fixture.write_bytes("pixel.png", &binary_payload("png"));
    fixture.write("notes.txt", "plain notes\n");
    fixture.write("guide.md", "# Guide\n\n![pixel](pixel.png)\n");
    fixture.write_zip("bundle.zip", &[("pixel.png", &binary_payload("png"))]);
    let router = router(state(fixture.root()));

    // Media rows stay where they belong, but no page kind advertises a `media`
    // island: the viewer is initialized once as a document-level service.
    let dir = page(&router, "/").await;
    assert!(
        media_row(&dir.text(), "pixel.png").is_some(),
        "directory keeps its media row"
    );
    let doc = nav_page(&router, "/guide.md").await;
    assert!(
        doc.text().contains("class=\"zoom\""),
        "markdown image stays wrapped"
    );
    let source = nav_page(&router, "/notes.txt").await;
    let archive = nav_page(&router, "/bundle.zip/").await;
    let missing = nav_page(&router, "/missing-page").await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
    for (kind, reply) in [
        ("dir", &dir),
        ("doc", &doc),
        ("source", &source),
        ("archive", &archive),
        ("missing", &missing),
    ] {
        assert!(
            !has_island(&reply.text(), "media"),
            "{kind} page must never mount a media island: {:?}",
            islands(&reply.text())
        );
    }
}

#[tokio::test]
async fn registered_extensions_agree_across_registry_mime_media_and_nav() {
    use std::collections::BTreeMap;
    use std::path::Path;

    use mirador::test_support::archive::ArchiveKind;
    use mirador::test_support::file_types::{FileClass, class_for_name, entries};

    let media_mime: BTreeMap<&str, &str> = MEDIA_TABLE
        .iter()
        .map(|(ext, _, mime)| (*ext, *mime))
        .collect();
    let media_name = |class: FileClass| match class {
        FileClass::Image => Some("image"),
        FileClass::Video => Some("video"),
        FileClass::Audio => Some("audio"),
        _ => None,
    };

    // One probe per registered extension; content is chosen so only the
    // registry class can decide the response (text-like bytes for media to
    // keep D3 pinned, NUL bytes for unclassified binary types).
    let fixture = Fixture::new("root");
    let mut probes: Vec<(String, String, FileClass, Vec<u8>)> = Vec::new();
    for entry in entries() {
        for ext in entry.extensions {
            let file = format!("probe.{ext}");
            let class = class_for_name(&file);
            assert_eq!(
                class_for_name(&file.to_ascii_uppercase()),
                class,
                "{file}: class is case-insensitive"
            );
            let bytes = match class {
                FileClass::Markdown => b"# Probe\n\nprobe_markdown_marker\n".to_vec(),
                FileClass::Html => {
                    b"<!doctype html><html><body>probe_html_marker</body></html>\n".to_vec()
                }
                FileClass::Xhtml => {
                    b"<html xmlns=\"http://www.w3.org/1999/xhtml\"><body>probe_xhtml_marker</body></html>\n"
                        .to_vec()
                }
                FileClass::Image | FileClass::Video | FileClass::Audio => {
                    format!("plain text media probe {ext}\n").into_bytes()
                }
                FileClass::Pdf => b"%PDF-1.4\n\0probe_pdf_marker".to_vec(),
                FileClass::Text => format!("probe_text_marker_{ext}\n").into_bytes(),
                FileClass::Binary => {
                    let mut data = format!("\0probe-binary-{ext}").into_bytes();
                    data.extend([1, 2, 255]);
                    data
                }
            };
            fixture.write_bytes(&file, &bytes);
            probes.push((file, ext.to_string(), class, bytes));
        }
    }
    fixture.write_bytes("probe.unknownext", b"plain text unknown\n");
    fixture.write_bytes("probe.binaryunknown", b"\x00\x01\x02binary");
    fixture.write_bytes(".env.clip.mp4", b"plain text media prefix\n");
    let router = router(state(fixture.root()));

    let listing = page(&router, "/").await;
    assert_eq!(listing.status, StatusCode::OK);
    let chunks = row_chunks(&listing.text());
    let nav_reply = get(&router, "/_nav?__mirador=nav").await;
    assert_eq!(nav_reply.status, StatusCode::OK);
    let nav: serde_json::Value = serde_json::from_str(&nav_reply.text()).expect("nav JSON");
    let nodes = nav["tree"].as_array().expect("nav tree");
    let node_for = |file: &str| {
        nodes
            .iter()
            .find(|node| node["name"] == file)
            .unwrap_or_else(|| panic!("nav missing {file}"))
    };

    for (file, ext, class, bytes) in &probes {
        // Directory row: supported media classes and Binary-class files whose
        // extension MIME is image/audio/video (`unsupported` viewer entries)
        // get `data-media`; only main-origin HTML/XHTML rows expose the
        // `?raw=1` source entry.
        let row = row_for(&chunks, file).unwrap_or_else(|| panic!("listing missing {file}"));
        let guessed_mime = mime_guess::from_path(file).first_raw();
        let unsupported = matches!(class, FileClass::Binary)
            && guessed_mime.is_some_and(|mime| {
                mime.starts_with("image/")
                    || mime.starts_with("audio/")
                    || mime.starts_with("video/")
            });
        let expected_media = if unsupported {
            Some("unsupported")
        } else {
            media_name(*class)
        };
        assert_eq!(
            attr(row, "data-media").as_deref(),
            expected_media,
            "{file}: row data-media"
        );
        assert_eq!(
            row.contains("?raw=1"),
            matches!(class, FileClass::Html | FileClass::Xhtml),
            "{file}: row source entry"
        );

        // Navigation: file_kind, media and loading_scene all follow the same
        // registry class (archives keep their extract scene; `unsupported`
        // viewer entries stay Binary and keep no loading scene).
        let node = node_for(file);
        let expected_kind = match class {
            FileClass::Markdown => "doc",
            FileClass::Image => "image",
            FileClass::Pdf => "pdf",
            FileClass::Html | FileClass::Xhtml | FileClass::Text => "text",
            FileClass::Video | FileClass::Audio | FileClass::Binary => "binary",
        };
        assert_eq!(node["file_kind"], expected_kind, "{file}: nav file_kind");
        match expected_media {
            Some(kind) => assert_eq!(node["media"], kind, "{file}: nav media"),
            None => assert!(
                node.get("media").is_none(),
                "{file}: nav media must be absent"
            ),
        }
        let archive = ArchiveKind::detect(Path::new(file)).is_some();
        let expected_scene = if archive {
            Some("extract")
        } else if matches!(class, FileClass::Binary) {
            None
        } else {
            Some("preview")
        };
        match expected_scene {
            Some(scene) => assert_eq!(node["loading_scene"], scene, "{file}: nav scene"),
            None => assert!(
                node.get("loading_scene").is_none(),
                "{file}: nav scene must be absent"
            ),
        }

        // Direct responses: class -> rendered/raw behavior and MIME.
        if archive {
            // Invalid archive bytes take the archive error path, covered by
            // the archive suites; only the registry/nav/row facts apply here.
            continue;
        }
        let reply = nav_page(&router, &format!("/{file}")).await;
        assert_eq!(reply.status, StatusCode::OK, "{file}");
        match class {
            FileClass::Markdown => {
                assert!(
                    reply.content_type().starts_with("text/html"),
                    "{file}: {}",
                    reply.content_type()
                );
                let body = reply.text();
                assert!(
                    body.contains("probe_markdown_marker") && body.contains("markdown-body"),
                    "{file}: markdown must render"
                );
                assert!(!body.contains("source-wrap"), "{file}");
            }
            FileClass::Html | FileClass::Xhtml => {
                let expected_mime = if *class == FileClass::Html {
                    "text/html"
                } else {
                    "application/xhtml+xml"
                };
                assert_eq!(reply.content_type(), expected_mime, "{file}");
                assert_eq!(&reply.body, bytes, "{file}: raw bytes");
                assert!(!reply.text().contains("source-wrap"), "{file}");
            }
            FileClass::Image | FileClass::Video | FileClass::Audio => {
                let expected_mime = media_mime
                    .get(ext.as_str())
                    .unwrap_or_else(|| panic!("{file}: media extension missing from MEDIA_TABLE"));
                assert_eq!(reply.content_type(), *expected_mime, "{file}: media MIME");
                assert!(!reply.content_type().contains("charset"), "{file}");
                assert_eq!(&reply.body, bytes, "{file}: forced raw media bytes");
                assert!(!reply.text().contains("source-wrap"), "{file}");
            }
            FileClass::Pdf => {
                assert_eq!(reply.content_type(), "application/pdf", "{file}");
                assert_eq!(&reply.body, bytes, "{file}");
            }
            FileClass::Text => {
                let base = match ext.as_str() {
                    "json" => "application/json",
                    "xml" => "application/xml",
                    _ => "text/plain",
                };
                assert!(
                    reply.content_type().starts_with("text/html"),
                    "{file}: {}",
                    reply.content_type()
                );
                let body = reply.text();
                assert!(
                    body.contains("source-wrap")
                        && body.contains(&format!("probe_text_marker_{ext}")),
                    "{file}: text source page"
                );
                // Explicit downloads expose the classify MIME (the navigation
                // response above is the HTML source page).
                let download = get(&router, &format!("/{file}?download=1")).await;
                assert_eq!(download.status, StatusCode::OK, "{file}");
                assert!(
                    download.content_type().starts_with(base),
                    "{file}: {}",
                    download.content_type()
                );
                assert_eq!(&download.body, bytes, "{file}: download bytes");
            }
            FileClass::Binary => {
                if unsupported {
                    let expected_mime = guessed_mime.unwrap_or_else(|| {
                        panic!("{file}: unsupported viewer entry without a MIME")
                    });
                    assert_eq!(
                        reply.content_type(),
                        expected_mime,
                        "{file}: unsupported MIME"
                    );
                    assert!(
                        !reply.content_type().contains("charset"),
                        "{file}: {}",
                        reply.content_type()
                    );
                }
                assert_eq!(&reply.body, bytes, "{file}: binary bytes");
                assert!(
                    !reply.content_type().contains("charset"),
                    "{file}: {}",
                    reply.content_type()
                );
                assert!(!reply.text().contains("source-wrap"), "{file}");
            }
        }
        if matches!(
            class,
            FileClass::Markdown
                | FileClass::Html
                | FileClass::Xhtml
                | FileClass::Pdf
                | FileClass::Image
                | FileClass::Video
                | FileClass::Audio
        ) {
            // The download MIME is the classification MIME for every typed
            // class (HTML/XHTML never gain a charset; media never changes).
            let download = get(&router, &format!("/{file}?download=1")).await;
            assert_eq!(download.status, StatusCode::OK, "{file}: download");
            assert!(
                download.disposition().starts_with("attachment;"),
                "{file}: {}",
                download.disposition()
            );
            assert_eq!(&download.body, bytes, "{file}: download bytes");
            let expected_mime = match class {
                FileClass::Markdown => "text/markdown; charset=utf-8",
                FileClass::Html => "text/html",
                FileClass::Xhtml => "application/xhtml+xml",
                FileClass::Pdf => "application/pdf",
                FileClass::Image | FileClass::Video | FileClass::Audio => media_mime[ext.as_str()],
                _ => "",
            };
            assert_eq!(
                download.content_type(),
                expected_mime,
                "{file}: download MIME"
            );
        }
    }

    // Unknown extensions keep the historical fallbacks: unclassified names are
    // `Binary` in the registry, nav has no media/scene, and content sniffing
    // still decides between a text source page and raw binary bytes.
    assert_eq!(class_for_name("probe.unknownext"), FileClass::Binary);
    assert_eq!(class_for_name("probe.binaryunknown"), FileClass::Binary);
    for file in ["probe.unknownext", "probe.binaryunknown"] {
        assert!(media_row(&listing.text(), file).is_none(), "{file}");
        let node = node_for(file);
        assert_eq!(node["file_kind"], "binary", "{file}: {node}");
        assert!(node.get("media").is_none(), "{file}: {node}");
        assert!(node.get("loading_scene").is_none(), "{file}: {node}");
    }
    let sniffed = nav_page(&router, "/probe.unknownext").await;
    assert_eq!(sniffed.status, StatusCode::OK);
    assert!(
        sniffed.content_type().starts_with("text/html"),
        "{}",
        sniffed.content_type()
    );
    assert!(sniffed.text().contains("source-wrap"));
    assert!(sniffed.text().contains("plain text unknown"));
    let sniffed_download = get(&router, "/probe.unknownext?download=1").await;
    assert_eq!(sniffed_download.content_type(), "text/plain; charset=utf-8");
    assert_eq!(sniffed_download.body, b"plain text unknown\n");
    let raw_binary = nav_page(&router, "/probe.binaryunknown").await;
    assert_eq!(raw_binary.status, StatusCode::OK);
    assert_eq!(raw_binary.body, b"\x00\x01\x02binary");

    // Text-prefixed names carrying a classified media extension follow the
    // extension class everywhere (row, nav file_kind/media, direct MIME): the
    // registry query is the single source, so nav never reports `text` for a
    // row that the media viewer and MIME layer treat as video.
    assert_eq!(class_for_name(".env.clip.mp4"), FileClass::Video);
    let prefix_row = media_row(&listing.text(), ".env.clip.mp4").expect("prefix media row");
    assert_eq!(prefix_row.kind, "video");
    let prefix_node = node_for(".env.clip.mp4");
    assert_eq!(prefix_node["file_kind"], "binary", "{prefix_node}");
    assert_eq!(prefix_node["media"], "video", "{prefix_node}");
    let prefix_reply = nav_page(&router, "/.env.clip.mp4").await;
    assert_eq!(prefix_reply.status, StatusCode::OK);
    assert_eq!(prefix_reply.content_type(), "video/mp4");
    assert_eq!(prefix_reply.body, b"plain text media prefix\n");
}

#[tokio::test]
async fn unsupported_media_extensions_become_viewer_entries_without_changing_class_bytes_or_mime() {
    use std::path::Path;

    use mirador::test_support::file_types::{FileClass, class_for_name, media_kind};

    // Binary-class extensions whose MIME guess is image/audio/video keep their
    // registry class, icon, MIME and raw-byte response, and become `unsupported`
    // viewer entries on rows and in the nav payload.
    let cases = [
        ("scan.tif", "image/tiff", "image"),
        ("photo.heic", "image/heic", "image"),
        ("clip.avi", "video/x-msvideo", "video"),
        ("clip.mkv", "video/x-matroska", "video"),
        ("tone.wma", "audio/x-ms-wma", "audio"),
        ("book.m4b", "audio/m4b", "audio"),
    ];
    let fixture = Fixture::new("root");
    let payload = |file: &str| {
        let mut bytes = format!("\0unsupported-{file}").into_bytes();
        bytes.extend([1, 2, 255]);
        bytes
    };
    for (file, _, _) in cases {
        fixture.write_bytes(file, &payload(file));
    }
    fixture.write("notes.txt", "notes\n");
    fixture.write_bytes("sample.pdf", b"%PDF-1.4\n\0binary");
    fixture.write("note.ts", "const value: number = 1;\n");
    fixture.write("note.mts", "const value: number = 2;\n");
    let router = router(state(fixture.root()));

    let listing = page(&router, "/").await;
    assert_eq!(listing.status, StatusCode::OK);
    let chunks = row_chunks(&listing.text());
    let nav_reply = get(&router, "/_nav?__mirador=nav").await;
    assert_eq!(nav_reply.status, StatusCode::OK);
    let nav: serde_json::Value = serde_json::from_str(&nav_reply.text()).expect("nav JSON");
    let nodes = nav["tree"].as_array().expect("nav tree");
    let node_for = |file: &str| {
        nodes
            .iter()
            .find(|node| node["name"] == file)
            .unwrap_or_else(|| panic!("nav missing {file}"))
    };

    for (file, mime, icon) in cases {
        assert_eq!(class_for_name(file), FileClass::Binary, "{file}: class");
        assert_eq!(
            media_kind(Path::new(file)),
            None,
            "{file}: supported media kind stays unchanged"
        );
        // Row: unsupported viewer entry, icon unchanged, inline download kept,
        // no source entry.
        let row = row_for(&chunks, file).unwrap_or_else(|| panic!("listing missing {file}"));
        assert_eq!(
            attr(row, "data-media").as_deref(),
            Some("unsupported"),
            "{file}"
        );
        assert_eq!(
            attr(row, "data-media-src"),
            Some(format!("/{file}")),
            "{file}"
        );
        assert_eq!(
            attr(row, "data-media-name"),
            Some(file.to_string()),
            "{file}"
        );
        assert_eq!(attr(row, "data-kind").as_deref(), Some("file"), "{file}");
        assert!(
            row.contains(&format!("file-type-icon-{icon}")),
            "{file}: icon unchanged: {row}"
        );
        assert!(!row.contains("?raw=1"), "{file}: no source entry");
        assert!(
            row.contains(&format!("href=\"/{file}?download=1\"")),
            "{file}: download action"
        );
        // Nav: file_kind stays binary, media is unsupported, no loading scene.
        let node = node_for(file);
        assert_eq!(node["file_kind"], "binary", "{file}: nav file_kind");
        assert_eq!(node["media"], "unsupported", "{file}: nav media");
        assert!(
            node.get("loading_scene").is_none(),
            "{file}: nav scene stays absent"
        );
        // Direct response: raw bytes and extension MIME unchanged.
        let expected = payload(file);
        let reply = nav_page(&router, &format!("/{file}")).await;
        assert_eq!(reply.status, StatusCode::OK, "{file}");
        assert_eq!(reply.content_type(), *mime, "{file}: MIME");
        assert!(!reply.content_type().contains("charset"), "{file}");
        assert_eq!(reply.body, expected, "{file}: raw bytes");
        assert_eq!(reply.disposition(), "", "{file}: inline");
        assert!(!reply.text().contains("source-wrap"), "{file}");
        let download = get(&router, &format!("/{file}?download=1")).await;
        assert_eq!(download.status, StatusCode::OK, "{file}: download");
        assert!(
            download.disposition().starts_with("attachment;"),
            "{file}: {}",
            download.disposition()
        );
        assert_eq!(download.content_type(), *mime, "{file}: download MIME");
        assert_eq!(download.body, expected, "{file}: download bytes");
    }

    // Non-media entries stay unmarked: text, PDF and TypeScript `.ts`/`.mts`
    // (mime_guess maps them to a video MIME, but the registry class is Text).
    for file in ["notes.txt", "sample.pdf", "note.ts", "note.mts"] {
        let row = row_for(&chunks, file).unwrap_or_else(|| panic!("listing missing {file}"));
        assert!(attr(row, "data-media").is_none(), "{file}: no data-media");
        let node = node_for(file);
        assert!(
            node.get("media").is_none(),
            "{file}: nav media absent: {node}"
        );
    }
    assert_eq!(class_for_name("note.ts"), FileClass::Text);
    assert_eq!(class_for_name("note.mts"), FileClass::Text);
    for file in ["notes.txt", "note.ts", "note.mts"] {
        let node = node_for(file);
        assert_eq!(node["file_kind"], "text", "{file}: nav file_kind");
        assert_eq!(node["loading_scene"], "preview", "{file}: nav scene");
    }
    assert_eq!(node_for("sample.pdf")["file_kind"], "pdf");
    assert_eq!(node_for("sample.pdf")["loading_scene"], "preview");
    let pdf = nav_page(&router, "/sample.pdf").await;
    assert_eq!(pdf.content_type(), "application/pdf");
    assert_eq!(pdf.body, b"%PDF-1.4\n\0binary");
}
