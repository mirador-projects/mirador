//! BRW-06: directory/file routing, MIME sniffing, downloads and HEAD.

use crate::common::*;
use axum::http::{Method, StatusCode};

fn route_fixture() -> Fixture {
    let fixture = Fixture::new("root");
    fixture.write("a.md", "# A\n\ntext\n");
    fixture.write(
        "page.html",
        "<!doctype html><html><body><h1>Page</h1><p>HTML body</p></body></html>\n",
    );
    fixture.write(
        "page.xhtml",
        "<?xml version=\"1.0\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"><body><p>xhtmlneedle</p></body></html>\n",
    );
    fixture.mkdir("sub");
    fixture.write(
        "sub/index.html",
        "<!doctype html><title>index</title><h1>index</h1>\n",
    );
    fixture.write("sub/style.css", "body { color: red; }\n");
    fixture.write("sub/app.js", "window.__m = 1;\n");
    fixture.write("sub/data.json", "{\"ok\":true}\n");
    fixture.write("notes.txt", "hello\nworld\n");
    fixture.write("README", "plain readme\n");
    fixture.write("sample.rs", "fn main() {}\n");
    fixture.write("noext-text", "plain no ext\n");
    fixture.write_bytes("noext-bin", b"binary\0no ext");
    fixture.write_bytes("bin.dat", b"abc\0def");
    fixture.write_bytes("module.wasm", b"\0asm\x01\0\0\0");
    fixture.write_bytes("image.png", b"\x89PNG\r\n\x1a\nimage-bytes");
    fixture.write_bytes("sample.pdf", b"%PDF-1.4\npdf-bytes");
    fixture.write_bytes("clip.mp4", b"video\0bytes");
    fixture.write_bytes("audio.wav", b"RIFF\0....WAVEaudio-bytes");
    fixture.write(
        "evil.svg",
        "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>x</script></svg>",
    );
    fixture.mkdir("中文 目录");
    fixture.write("中文 目录/文件.md", "# 中文\n");
    fixture
}

#[tokio::test]
async fn directory_redirects_and_traversal_boundaries() {
    let fixture = route_fixture();
    let app = router(app_state(fixture.root()));

    let redirect = call(&app, Method::GET, "/sub?x=1&y=a%20b").await;
    assert_eq!(redirect.status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(redirect.location(), "/sub/?x=1&y=a%20b");
    let encoded = call(
        &app,
        Method::GET,
        "/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95?download=zip",
    )
    .await;
    assert_eq!(encoded.status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(
        encoded.location(),
        "/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/?download=zip"
    );
    // Protocol-relative input never becomes a protocol-relative Location.
    let doubled = call(&app, Method::GET, "//sub").await;
    if doubled.status == StatusCode::MOVED_PERMANENTLY {
        assert_eq!(doubled.location(), "/sub/");
    }

    // A file path ending in `/` (literal or encoded) is not a file.
    for uri in ["/a.md/", "/a.md%2f", "/a.md%2F", "/sub/../a.md/"] {
        assert_eq!(
            call(&app, Method::GET, uri).await.status,
            StatusCode::NOT_FOUND,
            "{uri}"
        );
        assert_eq!(
            call(&app, Method::HEAD, uri).await.status,
            StatusCode::NOT_FOUND,
            "HEAD {uri}"
        );
    }

    // `..` segments inside the root normalize; leaving the root is forbidden.
    assert_eq!(nav_page(&app, "/sub/../a.md").await.status, StatusCode::OK);
    assert_eq!(
        nav_page(&app, "/sub/%2e%2e/a.md").await.status,
        StatusCode::OK
    );
    for uri in [
        "/../a.md",
        "/%2e%2e/a.md",
        "/sub/../../a.md",
        "/..%2F..%2Fetc%2Fpasswd",
    ] {
        let reply = call(&app, Method::GET, uri).await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "{uri}");
        assert!(!reply.text().contains("root:"), "{uri} leaked content");
    }
    // Invalid encodings and OS-special spellings never escape or 500.
    assert_eq!(
        call(&app, Method::GET, "/a.md%00.png").await.status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        call(&app, Method::GET, "/sub%5Cindex.html").await.status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        call(&app, Method::GET, "/%252e%252e/a.md").await.status,
        StatusCode::NOT_FOUND
    );
    let drive = call(&app, Method::GET, "/C:/Windows/win.ini").await.status;
    assert!(
        drive == StatusCode::NOT_FOUND || drive == StatusCode::FORBIDDEN,
        "{drive}"
    );
}

#[tokio::test]
async fn raw_download_view_and_marker_precedence() {
    let fixture = route_fixture();
    let app = router(app_state(fixture.root()));

    // Markdown: preview by default, source page with raw=1, view=1 is a no-op.
    let md = nav_page(&app, "/a.md").await;
    assert_eq!(md.status, StatusCode::OK);
    assert!(
        md.text().contains("class=\"markdown-body\""),
        "{}",
        md.text()
    );
    assert_eq!(md.disposition(), "");
    let md_raw = nav_page(&app, "/a.md?raw=1").await;
    assert_eq!(md_raw.status, StatusCode::OK);
    assert!(
        md_raw.text().contains("class=\"source-wrap\""),
        "{}",
        md_raw.text()
    );
    assert!(
        !md_raw.text().contains("class=\"markdown-body\""),
        "{}",
        md_raw.text()
    );
    let md_view = nav_page(&app, "/a.md?view=1").await;
    assert!(
        md_view.text().contains("class=\"markdown-body\""),
        "{}",
        md_view.text()
    );
    assert_eq!(md_view.disposition(), "");

    let md_download = call(&app, Method::GET, "/a.md?download=1").await;
    assert_eq!(md_download.status, StatusCode::OK);
    assert_eq!(md_download.content_type(), "text/markdown; charset=utf-8");
    assert!(
        md_download.disposition().contains("attachment"),
        "{}",
        md_download.disposition()
    );
    assert!(
        md_download.disposition().contains("filename=\"a.md\""),
        "{}",
        md_download.disposition()
    );
    assert_eq!(md_download.body, b"# A\n\ntext\n");
    // Explicit download wins over raw/view.
    for uri in ["/a.md?raw=1&download=1", "/a.md?view=1&download=1"] {
        let reply = call(&app, Method::GET, uri).await;
        assert_eq!(reply.status, StatusCode::OK, "{uri}");
        assert_eq!(reply.body, b"# A\n\ntext\n", "{uri}");
        assert!(reply.disposition().contains("attachment"), "{uri}");
    }
    // Internal markers on ordinary file paths are ignored.
    for uri in ["/a.md?__mirador=search", "/a.md?__mirador=nav"] {
        let reply = nav_page(&app, uri).await;
        assert_eq!(reply.status, StatusCode::OK, "{uri}");
        assert!(reply.text().contains("class=\"markdown-body\""), "{uri}");
    }

    // HTML: top-level raw document on the main origin; ?raw=1 is the source page; ?download=1 raw bytes.
    let html = nav_page(&app, "/page.html").await;
    assert_eq!(html.status, StatusCode::OK);
    assert_eq!(html.content_type(), "text/html");
    assert!(html.text().contains("<h1>Page</h1>"), "{}", html.text());
    assert!(!html.text().contains("source-wrap"), "{}", html.text());
    let html_raw = nav_page(&app, "/page.html?raw=1").await;
    assert!(html_raw.content_type().starts_with("text/html"));
    assert!(
        html_raw.text().contains("class=\"source-wrap\""),
        "{}",
        html_raw.text()
    );
    assert!(html_raw.text().contains("id=\"L1\""), "{}", html_raw.text());
    let html_view = nav_page(&app, "/page.html?view=1").await;
    assert_eq!(html_view.content_type(), "text/html");
    assert!(
        html_view.text().contains("<h1>Page</h1>"),
        "{}",
        html_view.text()
    );
    let html_download = call(&app, Method::GET, "/page.html?download=1").await;
    assert_eq!(html_download.content_type(), "text/html");
    assert!(
        html_download.disposition().contains("attachment"),
        "{}",
        html_download.disposition()
    );
    assert_eq!(
        html_download.body,
        std::fs::read(fixture.path("page.html")).unwrap()
    );

    // Text: source page for navigation; raw=1 does not turn it into raw bytes.
    let text = nav_page(&app, "/notes.txt").await;
    assert!(text.content_type().starts_with("text/html"));
    assert!(
        text.text().contains("class=\"source-wrap\""),
        "{}",
        text.text()
    );
    let text_raw = nav_page(&app, "/notes.txt?raw=1").await;
    assert!(text_raw.content_type().starts_with("text/html"));
    let text_download = call(&app, Method::GET, "/notes.txt?download=1").await;
    assert!(text_download.content_type().starts_with("text/plain"));
    assert!(text_download.disposition().contains("attachment"));
    assert_eq!(text_download.body, b"hello\nworld\n");

    // Binary: inline bytes by default; raw=1 has no source semantics; download is an attachment.
    let binary = nav_page(&app, "/bin.dat").await;
    assert_eq!(binary.status, StatusCode::OK);
    assert_eq!(binary.content_type(), "application/octet-stream");
    assert_eq!(binary.disposition(), "");
    assert_eq!(binary.body, b"abc\0def");
    let binary_raw = nav_page(&app, "/bin.dat?raw=1").await;
    assert_eq!(binary_raw.body, b"abc\0def");
    assert_eq!(binary_raw.disposition(), "");
    let binary_download = call(&app, Method::GET, "/bin.dat?download=1").await;
    assert_eq!(binary_download.body, b"abc\0def");
    assert!(binary_download.disposition().contains("attachment"));
    assert!(
        binary_download
            .disposition()
            .contains("filename=\"bin.dat\"")
    );
}

#[tokio::test]
async fn mime_navigation_and_subresource_requests_are_classified_separately() {
    let fixture = route_fixture();
    let app = router(app_state(fixture.root()));

    // Navigation: source pages for text-ish files, raw original bytes for HTML and media.
    for (uri, mime) in [
        ("/page.html", "text/html"),
        ("/page.xhtml", "application/xhtml+xml"),
        ("/image.png", "image/png"),
        ("/sample.pdf", "application/pdf"),
        ("/clip.mp4", "video/mp4"),
        ("/audio.wav", "audio/wav"),
        ("/evil.svg", "image/svg+xml"),
        ("/bin.dat", "application/octet-stream"),
        ("/module.wasm", "application/wasm"),
        ("/noext-bin", "application/octet-stream"),
    ] {
        let reply = nav_page(&app, uri).await;
        assert_eq!(reply.status, StatusCode::OK, "{uri}");
        assert_eq!(reply.content_type(), mime, "{uri}");
    }
    let markdown = nav_page(&app, "/a.md").await;
    assert_eq!(markdown.status, StatusCode::OK);
    assert!(markdown.content_type().starts_with("text/html"));
    assert!(
        markdown.text().contains("class=\"markdown-body\""),
        "{}",
        markdown.text()
    );
    for uri in [
        "/notes.txt",
        "/README",
        "/sample.rs",
        "/noext-text",
        "/sub/style.css",
        "/sub/app.js",
        "/sub/data.json",
    ] {
        let reply = nav_page(&app, uri).await;
        assert_eq!(reply.status, StatusCode::OK, "{uri}");
        assert!(
            reply.content_type().starts_with("text/html"),
            "{uri}: {}",
            reply.content_type()
        );
        assert!(reply.text().contains("class=\"source-wrap\""), "{uri}");
    }
    // SVG direct navigation is sandboxed.
    let svg = call(&app, Method::GET, "/evil.svg").await;
    assert_eq!(
        svg.header("content-security-policy"),
        "sandbox allow-top-navigation-by-user-activation"
    );

    // Subresource requests get the real asset MIME and original bytes.
    for (uri, mime, body) in [
        (
            "/sub/style.css",
            "text/css; charset=utf-8",
            b"body { color: red; }\n".as_slice(),
        ),
        (
            "/sub/app.js",
            "text/javascript; charset=utf-8",
            b"window.__m = 1;\n".as_slice(),
        ),
        (
            "/sub/data.json",
            "application/json; charset=utf-8",
            b"{\"ok\":true}\n".as_slice(),
        ),
        (
            "/sample.rs",
            "text/x-rust; charset=utf-8",
            b"fn main() {}\n".as_slice(),
        ),
        (
            "/README",
            "text/plain; charset=utf-8",
            b"plain readme\n".as_slice(),
        ),
        (
            "/noext-text",
            "text/plain; charset=utf-8",
            b"plain no ext\n".as_slice(),
        ),
        (
            "/a.md",
            "text/markdown; charset=utf-8",
            b"# A\n\ntext\n".as_slice(),
        ),
        (
            "/notes.txt",
            "text/plain; charset=utf-8",
            b"hello\nworld\n".as_slice(),
        ),
        (
            "/noext-bin",
            "application/octet-stream",
            b"binary\0no ext".as_slice(),
        ),
    ] {
        let reply = subresource(&app, uri).await;
        assert_eq!(reply.status, StatusCode::OK, "{uri}");
        assert_eq!(reply.content_type(), mime, "{uri}");
        assert_eq!(reply.body, body, "{uri}");
        assert_eq!(reply.disposition(), "", "{uri}");
    }
    // A raw subresource HTML stays raw and keeps its own MIME; no source page wrapper.
    let raw_html = subresource(&app, "/page.html").await;
    assert_eq!(raw_html.content_type(), "text/html");
    assert!(
        raw_html.text().starts_with("<!doctype html>"),
        "{}",
        raw_html.text()
    );

    // Unknown binary download is an attachment with the original bytes.
    let download = call(&app, Method::GET, "/noext-bin?download=1").await;
    assert_eq!(download.content_type(), "application/octet-stream");
    assert_eq!(download.body, b"binary\0no ext");
    assert!(download.disposition().contains("attachment"));

    // Text sniffing: extensionless content is text; a NUL byte makes it binary.
    let text_download = call(&app, Method::GET, "/noext-text?download=1").await;
    assert_eq!(text_download.content_type(), "text/plain; charset=utf-8");
    assert_eq!(text_download.body, b"plain no ext\n");
}

#[tokio::test]
async fn media_and_downloads_stream_original_bytes_and_headers() {
    let fixture = route_fixture();
    let app = router(app_state(fixture.root()));

    for (path, mime) in [
        ("/image.png", "image/png"),
        ("/sample.pdf", "application/pdf"),
        ("/clip.mp4", "video/mp4"),
        ("/audio.wav", "audio/wav"),
    ] {
        let source = std::fs::read(fixture.path(path.trim_start_matches('/'))).unwrap();
        let inline = call(&app, Method::GET, path).await;
        assert_eq!(inline.status, StatusCode::OK, "{path}");
        assert_eq!(inline.content_type(), mime, "{path}");
        assert_eq!(inline.disposition(), "", "{path}");
        assert_eq!(inline.body, source, "{path}");
        assert_eq!(
            inline.header("content-length"),
            source.len().to_string(),
            "{path}"
        );
        let download = call(&app, Method::GET, &format!("{path}?download=1")).await;
        assert_eq!(download.status, StatusCode::OK, "{path}");
        assert_eq!(download.content_type(), mime, "{path}");
        assert!(download.disposition().contains("attachment"), "{path}");
        assert_eq!(download.body, source, "{path}");
        assert_eq!(download.header("cache-control"), "no-store");
        assert_eq!(download.header("x-content-type-options"), "nosniff");
    }

    // SVG keeps its sandbox CSP even when downloaded.
    let svg_download = call(&app, Method::GET, "/evil.svg?download=1").await;
    assert_eq!(
        svg_download.header("content-security-policy"),
        "sandbox allow-top-navigation-by-user-activation"
    );
    assert!(svg_download.disposition().contains("attachment"));

    // HEAD keeps the headers and declared length but drops the body.
    for (uri, mime) in [
        ("/image.png", "image/png"),
        ("/image.png?download=1", "image/png"),
        ("/bin.dat", "application/octet-stream"),
        ("/bin.dat?download=1", "application/octet-stream"),
        ("/a.md?download=1", "text/markdown; charset=utf-8"),
        ("/a.md?raw=1", "text/html; charset=utf-8"),
    ] {
        let get = call(&app, Method::GET, uri).await;
        let head = call(&app, Method::HEAD, uri).await;
        assert_eq!(head.status, get.status, "HEAD {uri}");
        assert_eq!(head.content_type(), mime, "HEAD {uri}");
        assert_eq!(
            head.header("content-length"),
            get.header("content-length"),
            "HEAD {uri}"
        );
        assert!(head.body.is_empty(), "HEAD {uri}");
        assert_eq!(head.disposition(), get.disposition(), "HEAD {uri}");
    }
    let missing = call(&app, Method::HEAD, "/missing.bin").await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
    assert!(missing.body.is_empty());
    assert!(missing.header("content-length").parse::<u64>().unwrap() > 0);
}

#[tokio::test]
async fn max_preview_never_forces_attachment_and_explicit_download_does() {
    let fixture = route_fixture();
    let app = router(with_max_preview(fixture.root(), 5));

    for (uri, raw_body) in [
        ("/a.md", b"# A\n\ntext\n".as_slice()),
        ("/notes.txt", b"hello\nworld\n".as_slice()),
    ] {
        let inline = nav_page(&app, uri).await;
        assert_eq!(inline.status, StatusCode::OK, "{uri}");
        assert_eq!(inline.disposition(), "", "{uri}");
        assert!(inline.content_type().starts_with("text/html"), "{uri}");
        let source_download = call(&app, Method::GET, &format!("{uri}?download=1")).await;
        assert_eq!(source_download.status, StatusCode::OK, "{uri}");
        assert!(
            source_download.disposition().contains("attachment"),
            "{uri}"
        );
        assert_eq!(source_download.body, raw_body, "{uri}");
    }
    // Markdown above the limit falls back to lightweight source, never an attachment.
    let md = nav_page(&app, "/a.md").await;
    assert!(
        md.text().contains("data-source-lite=\"1\""),
        "{}",
        md.text()
    );
    assert!(
        !md.text().contains("class=\"markdown-body\""),
        "{}",
        md.text()
    );
    let txt = nav_page(&app, "/notes.txt").await;
    assert!(
        txt.text().contains("data-source-lite=\"1\""),
        "{}",
        txt.text()
    );

    // HTML renders normally; its source page is lightweight; explicit download attaches.
    let html = nav_page(&app, "/page.html").await;
    assert_eq!(html.content_type(), "text/html");
    assert!(html.text().contains("<h1>Page</h1>"), "{}", html.text());
    let raw = nav_page(&app, "/page.html?raw=1").await;
    assert!(
        raw.text().contains("data-source-lite=\"1\""),
        "{}",
        raw.text()
    );
    let download = call(&app, Method::GET, "/page.html?download=1").await;
    assert!(download.disposition().contains("attachment"));
    assert_eq!(
        download.body,
        std::fs::read(fixture.path("page.html")).unwrap()
    );

    // Media over the preview limit still streams original bytes inline.
    let image = call(&app, Method::GET, "/image.png").await;
    assert_eq!(image.status, StatusCode::OK);
    assert_eq!(image.content_type(), "image/png");
    assert_eq!(image.disposition(), "");
    assert_eq!(image.body, b"\x89PNG\r\n\x1a\nimage-bytes");
    let image_download = call(&app, Method::GET, "/image.png?download=1").await;
    assert!(image_download.disposition().contains("attachment"));
    assert_eq!(image_download.body, b"\x89PNG\r\n\x1a\nimage-bytes");
}

#[tokio::test]
async fn content_disposition_is_ascii_fallback_plus_rfc5987_and_sanitized() {
    let fixture = route_fixture();
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut names: Vec<(&str, &str, &str)> = vec![
        (
            "报告 2024.txt",
            "__ 2024.txt",
            "%E6%8A%A5%E5%91%8A%202024%2Etxt",
        ),
        ("😀.txt", "_.txt", "%F0%9F%98%80%2Etxt"),
    ];
    #[cfg(unix)]
    names.extend([
        ("a\"b\r\nc;d.txt", "a_b__c_d.txt", "a%22b%0D%0Ac%3Bd%2Etxt"),
        ("   ", "download", "%20%20%20"),
        ("\"\"", "__", "%22%22"),
    ]);
    for (index, (name, fallback, encoded)) in names.iter().enumerate() {
        fixture.write(name, &format!("payload {index}\n"));
        let app = router(app_state(fixture.root()));
        let reply = call(
            &app,
            Method::GET,
            &format!("/{}?download=1", url_segment(name)),
        )
        .await;
        assert_eq!(reply.status, StatusCode::OK, "{name:?}");
        assert_eq!(
            reply.body,
            format!("payload {index}\n").as_bytes(),
            "{name:?}"
        );
        let disposition = reply.disposition();
        assert!(
            disposition.starts_with("attachment; filename=\""),
            "{name:?}: {disposition}"
        );
        assert!(
            !disposition.contains('\r'),
            "{name:?}: CR leaked: {disposition:?}"
        );
        assert!(
            !disposition.contains('\n'),
            "{name:?}: LF leaked: {disposition:?}"
        );
        assert_eq!(
            disposition.matches('"').count(),
            2,
            "{name:?}: quotes not confined to the fallback: {disposition}"
        );
        assert!(
            disposition.contains(&format!("filename=\"{fallback}\"")),
            "{name:?}: expected fallback {fallback:?} in {disposition}"
        );
        assert!(
            disposition.contains(&format!("filename*=UTF-8''{encoded}")),
            "{name:?}: expected filename* {encoded} in {disposition}"
        );
    }

    // A backslash in a Unix filename is not addressable: routing rejects it as
    // an invalid URL path before the file system is consulted.
    fixture.write("back\\slash.txt", "backslash\n");
    let app = router(app_state(fixture.root()));
    let rejected = call(
        &app,
        Method::GET,
        &format!("/{}?download=1", url_segment("back\\slash.txt")),
    )
    .await;
    assert_eq!(
        rejected.status,
        StatusCode::BAD_REQUEST,
        "{}",
        rejected.text()
    );
    assert!(
        rejected.text().contains("地址格式不正确"),
        "{}",
        rejected.text()
    );

    // HEAD carries the same hardened headers without the body.
    let head = call(
        &app,
        Method::HEAD,
        &format!("/{}?download=1", url_segment("报告 2024.txt")),
    )
    .await;
    assert_eq!(head.status, StatusCode::OK);
    assert!(head.body.is_empty());
    assert!(
        head.disposition().contains("filename=\"__ 2024.txt\""),
        "{}",
        head.disposition()
    );
    assert_eq!(
        head.header("content-length"),
        std::fs::metadata(fixture.path("报告 2024.txt"))
            .unwrap()
            .len()
            .to_string()
    );
}

#[tokio::test]
async fn internal_routes_prefer_real_files_and_only_matching_markers_activate_them() {
    let fixture = route_fixture();
    fixture.write("search", "a real search file\n");
    fixture.write("_nav", "a real nav file\n");
    fixture.mkdir("_assets");
    fixture.write("_assets/app.css", "a real app css\n");
    fixture.write("_assets/app.js", "a real app js\n");
    let app = router(app_state(fixture.root()));

    // Real files win when the marker is missing or wrong.
    for (uri, needle) in [
        ("/search", "a real search file"),
        ("/search?__mirador=nav&q=hello", "a real search file"),
        ("/_nav", "a real nav file"),
        ("/_nav?__mirador=search", "a real nav file"),
    ] {
        let reply = nav_page(&app, uri).await;
        assert_eq!(reply.status, StatusCode::OK, "{uri}");
        assert!(reply.text().contains(needle), "{uri}: {}", reply.text());
        assert!(reply.text().contains("class=\"source-wrap\""), "{uri}");
    }
    // Matching markers switch to the internal route, not the real file.
    let search = nav_page(&app, "/search?__mirador=search&q=hello").await;
    assert_eq!(search.status, StatusCode::OK);
    assert!(
        search.text().contains("class=\"search-page-form\""),
        "{}",
        search.text()
    );
    assert!(
        !search.text().contains("a real search file"),
        "{}",
        search.text()
    );
    let nav = get(&app, "/_nav?__mirador=nav").await;
    assert_eq!(nav.status, StatusCode::OK);
    assert!(nav.content_type().starts_with("application/json"));
    assert!(nav.json()["tree"].is_array());
    assert!(!nav.text().contains("a real nav file"));

    // Embedded asset route: marker missing renders the real file; marker asset serves the bundle.
    let real_css = nav_page(&app, "/_assets/app.css").await;
    assert_eq!(real_css.status, StatusCode::OK);
    assert!(real_css.content_type().starts_with("text/html"));
    assert!(
        real_css.text().contains("a real app css"),
        "{}",
        real_css.text()
    );
    let embedded = get(&app, "/_assets/app.css?__mirador=asset").await;
    assert_eq!(embedded.status, StatusCode::OK);
    assert!(embedded.content_type().starts_with("text/css"));
    assert!(!embedded.text().contains("a real app css"));
    let missing_asset = nav_page(&app, "/_assets/highlight.js").await;
    assert_eq!(missing_asset.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn http_methods_errors_and_directory_zip_prepare_on_the_route() {
    let fixture = route_fixture();
    let app = router(app_state(fixture.root()));

    // Directory ?download=1 is ineffective; prepare=1 mints a folder zip token.
    let listing = nav_page(&app, "/sub/?download=1").await;
    assert_eq!(listing.status, StatusCode::OK);
    assert!(listing.content_type().starts_with("text/html"));
    assert!(
        listing.text().contains("class=\"dir-head\""),
        "{}",
        listing.text()
    );
    let prepared = get(&app, "/sub/?download=zip&prepare=1").await;
    assert_eq!(prepared.status, StatusCode::OK);
    assert!(prepared.content_type().starts_with("application/json"));
    let json = prepared.json();
    assert_eq!(json["name"], "sub.zip");
    assert!(
        json["token"]
            .as_str()
            .is_some_and(|token| !token.is_empty())
    );

    // Unsupported methods get the shared 405 error page/plain response.
    let post = call(&app, Method::POST, "/a.md").await;
    assert_eq!(post.status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(
        post.text().contains("这个操作暂时不支持"),
        "{}",
        post.text()
    );
    let post_dir = call(&app, Method::POST, "/").await;
    assert_eq!(post_dir.status, StatusCode::METHOD_NOT_ALLOWED);

    // Missing files and directories share the 404 page/message.
    let missing = nav_page(&app, "/nope.md").await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
    assert!(
        missing.text().contains("这个文件不存在，或已被移动"),
        "{}",
        missing.text()
    );
    assert!(
        missing.text().contains("data-error-page=\"1\""),
        "{}",
        missing.text()
    );
}
