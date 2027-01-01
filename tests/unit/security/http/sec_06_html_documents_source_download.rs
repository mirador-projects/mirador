//! SEC-06: HTML/XHTML top-level documents, source, download and archive entries.

use std::sync::Arc;

use axum::http::StatusCode;
use mirador::test_support::server::app;

use super::common::*;

#[tokio::test]
async fn html_xhtml_are_raw_with_source_preview_and_download() {
    let dir = html_fixture();
    let root = root_of(&dir);
    let app = app(state(&root));

    for (uri, mime, needle) in [
        ("/index.html", "text/html", "htmlneedle"),
        ("/page.xhtml", "application/xhtml+xml", "xhtmlneedle"),
        ("/page.xht", "application/xhtml+xml", "xhtneedle"),
        ("/UPPER.HTML", "text/html", "Upper"),
        ("/UPPER.XHTML", "application/xhtml+xml", "upper"),
    ] {
        let (status, headers, body) = get(&app, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        let expected_mime = mime.to_string();
        assert_eq!(
            header(&headers, "content-type"),
            Some(expected_mime.as_str()),
            "{uri}"
        );
        assert_eq!(header(&headers, "content-security-policy"), None, "{uri}");
        assert_eq!(header(&headers, "content-disposition"), None, "{uri}");
        assert_eq!(header(&headers, "cache-control"), Some("no-store"), "{uri}");
        assert_eq!(
            header(&headers, "x-content-type-options"),
            Some("nosniff"),
            "{uri}"
        );
        let text = body_text(&body);
        assert!(text.contains(needle), "{uri}: {text}");
        assert!(!text.contains("source-wrap"), "{uri}");
        assert!(!text.contains("more-btn"), "{uri}");
        assert!(!text.contains("<iframe"), "{uri}");
        let on_disk = std::fs::read(root.join(uri.trim_start_matches('/'))).unwrap();
        assert_eq!(body, on_disk, "{uri} must be the original bytes");
    }

    // `?view=1` has no independent semantics: it stays the raw document.
    let (status, headers, body) = get(&app, "/index.html?view=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert!(body_text(&body).starts_with("<!doctype html>"));

    // `?open=` is no longer a gate: Markdown renders and HTML stays raw with
    // no token page, CSP or redirect.
    let (status, headers, body) = get(&app, "/index.html?open=deadbeef").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(body, std::fs::read(root.join("index.html")).unwrap());
    let (status, _, body) = get(&app, "/guide.md?open=deadbeef").await;
    assert_eq!(status, StatusCode::OK);
    let markdown = body_text(&body);
    assert!(markdown.contains("class=\"markdown-body\""), "{markdown}");
    assert!(markdown.contains("htmlneedle in markdown"), "{markdown}");

    // `?raw=1` is always the main-origin source page, linking preview back
    // to the same-origin document.
    let (status, headers, body) = get(&app, "/index.html?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert_page_headers(&headers);
    let source = body_text(&body);
    assert!(source.contains("class=\"source-wrap\""), "{source}");
    assert!(source.contains("id=\"L1\""), "{source}");
    assert!(source.contains(">HTML<"), "{source}");
    assert!(source.contains("href=\"/index.html\""), "{source}");
    assert!(source.contains("data-tip=\"预览\""), "{source}");
    assert!(source.contains("&lt;!doctype html&gt;"), "{source}");
    assert!(!source.contains("<iframe"), "{source}");

    for (name, kind) in [("page.xhtml", "XHTML"), ("page.xht", "XHTML")] {
        let (status, headers, body) = get(&app, &format!("/{name}?raw=1")).await;
        assert_eq!(status, StatusCode::OK, "{name}");
        assert_page_headers(&headers);
        let source = body_text(&body);
        assert!(source.contains("class=\"source-wrap\""), "{name}: {source}");
        assert!(source.contains(&format!(">{kind}<")), "{name}: {source}");
        assert!(
            source.contains(&format!("href=\"/{name}\"")),
            "{name}: {source}"
        );
        assert!(source.contains("id=\"L1\""), "{name}: {source}");
        assert!(
            source.contains(&format!("<h1>{name}</h1>")),
            "{name}: {source}"
        );
    }

    // `?download=1` returns the original bytes as an attachment, with no
    // forced charset and no CSP; it wins over `?raw=1`.
    for (name, mime) in [
        ("index.html", "text/html"),
        ("page.xhtml", "application/xhtml+xml"),
        ("page.xht", "application/xhtml+xml"),
    ] {
        let (status, headers, body) = get(&app, &format!("/{name}?download=1")).await;
        assert_eq!(status, StatusCode::OK, "{name}");
        assert_eq!(header(&headers, "content-type"), Some(mime), "{name}");
        assert_eq!(header(&headers, "content-security-policy"), None, "{name}");
        assert_eq!(
            header(&headers, "cache-control"),
            Some("no-store"),
            "{name}"
        );
        assert_eq!(
            header(&headers, "x-content-type-options"),
            Some("nosniff"),
            "{name}"
        );
        let disposition = header(&headers, "content-disposition").unwrap_or_default();
        assert!(disposition.contains("attachment"), "{name}: {disposition}");
        assert!(
            disposition.contains(&format!("filename=\"{name}\"")),
            "{name}: {disposition}"
        );
        assert!(
            disposition.contains("filename*=UTF-8''"),
            "{name}: {disposition}"
        );
        let on_disk = std::fs::read(root.join(name)).unwrap();
        assert_eq!(body, on_disk, "{name} download bytes");

        let (status, headers, body) = get(&app, &format!("/{name}?raw=1&download=1")).await;
        assert_eq!(status, StatusCode::OK, "{name}");
        assert_eq!(header(&headers, "content-type"), Some(mime), "{name}");
        assert!(header(&headers, "content-disposition").is_some(), "{name}");
        assert_eq!(body, on_disk, "{name} download wins over raw");
    }

    // `.mf` is still a text source page with no preview entry.
    let (status, _, body) = get(&app, "/manifest.mf").await;
    assert_eq!(status, StatusCode::OK);
    let mf = body_text(&body);
    assert!(mf.contains("class=\"source-wrap\""), "{mf}");
    assert!(mf.contains("Manifest-Version"), "{mf}");
    assert!(!mf.contains("data-tip=\"预览\""), "{mf}");

    // Directory rows expose the source entry for the HTML family only.
    let (_, _, body) = get(&app, "/").await;
    let listing = body_text(&body);
    assert!(listing.contains("href=\"/index.html?raw=1\""), "{listing}");
    assert!(listing.contains("href=\"/page.xhtml?raw=1\""), "{listing}");
    assert!(listing.contains("href=\"/page.xht?raw=1\""), "{listing}");
    assert!(listing.contains("查看 index.html 源码"), "{listing}");
    assert!(!listing.contains("manifest.mf?raw=1"), "{listing}");
}

#[tokio::test]
async fn formatter_switches_never_change_html_delivery_on_the_main_origin() {
    let dir = html_fixture();
    let root = root_of(&dir);
    let html_bytes = std::fs::read(root.join("index.html")).unwrap();
    let host = Arc::new(formatters_disabled());
    let app = app(state(&root).with_plugins(host));

    // With every optional formatter off, HTML/XHTML are still the original
    // documents on the main origin: raw bytes, no CSP, no forced charset and no
    // attachment disposition.
    let (status, headers, body) = get(&app, "/index.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(header(&headers, "content-disposition"), None);
    assert_eq!(body, html_bytes);
    let (status, headers, body) = get(&app, "/page.xhtml").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("application/xhtml+xml")
    );
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(header(&headers, "content-disposition"), None);
    assert_eq!(body, std::fs::read(root.join("page.xhtml")).unwrap());

    // `?download=1` is still the explicit attachment; `?raw=1` and `?view=1`
    // keep their main-origin document/source semantics.
    let (status, headers, _) = get(&app, "/index.html?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").is_some());
    let (status, headers, body) = get(&app, "/index.html?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert_eq!(header(&headers, "content-disposition"), None);
    assert!(body_text(&body).contains("class=\"source-wrap\""));
    let (status, headers, body) = get(&app, "/index.html?view=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_eq!(header(&headers, "content-disposition"), None);
    assert_eq!(body, html_bytes);

    // The directory keeps the HTML source entry regardless of formatter
    // switches.
    let (_, _, body) = get(&app, "/").await;
    let listing = body_text(&body);
    assert!(listing.contains("href=\"/index.html?raw=1\""), "{listing}");
    assert!(listing.contains("href=\"/page.xhtml?raw=1\""), "{listing}");
}

#[tokio::test]
async fn archive_html_xhtml_epub_and_hidden_entries_follow_html_rules() {
    let dir = html_fixture();
    let root = root_of(&dir);
    write_files(
        &root,
        &[
            (".hidden/inside.txt", "hidden root file\n"),
            (".git/config", "[core]\n\trepositoryformatversion = 0\n"),
            (
                ".hidden/page.html",
                "<!doctype html><html><body>dot html</body></html>\n",
            ),
        ],
    );
    write_zip(
        &root.join("bundle.zip"),
        &[
            (".hidden/secret.txt", b"archive hidden secret\n"),
            (
                "docs/page.html",
                b"<!doctype html><html><body><h1>Archive HTML</h1></body></html>\n",
            ),
            (
                "docs/page.xhtml",
                b"<?xml version=\"1.0\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"><body><p>xhtmlzipneedle</p></body></html>\n",
            ),
            ("manifest.mf", b"Manifest-Version: 1.0\n"),
        ],
    );
    write_zip(
        &root.join("reader.epub"),
        &[
            ("mimetype", b"application/epub+zip"),
            ("OEBPS/content.opf", b"<package/>"),
            (
                "OEBPS/chapter1.xhtml",
                b"<?xml version=\"1.0\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"><body><p>epubxhtmlneedle</p></body></html>\n",
            ),
        ],
    );
    let app = app(state(&root));

    // Archive HTML/XHTML entries use the same top-level rules on the main
    // origin: raw bytes, no CSP, source page on `?raw=1`, attachment on
    // `?download=1`.
    for (uri, mime, needle) in [
        ("/bundle.zip/docs/page.html", "text/html", "Archive HTML"),
        (
            "/bundle.zip/docs/page.xhtml",
            "application/xhtml+xml",
            "xhtmlzipneedle",
        ),
    ] {
        let (status, headers, body) = get(&app, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert_eq!(header(&headers, "content-type"), Some(mime), "{uri}");
        assert_eq!(header(&headers, "content-security-policy"), None, "{uri}");
        assert!(body_text(&body).contains(needle), "{uri}");
        let (status, headers, body) = get(&app, &format!("{uri}?raw=1")).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert_page_headers(&headers);
        let source = body_text(&body);
        assert!(source.contains("class=\"source-wrap\""), "{uri}: {source}");
        assert!(
            source.contains(&format!("href=\"{uri}\"")),
            "{uri}: {source}"
        );
        let (status, headers, body) = get(&app, &format!("{uri}?download=1")).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert_eq!(header(&headers, "content-type"), Some(mime), "{uri}");
        assert_eq!(header(&headers, "content-security-policy"), None, "{uri}");
        assert!(
            header(&headers, "content-disposition")
                .unwrap_or_default()
                .contains("attachment"),
            "{uri}"
        );
        assert!(body_text(&body).contains(needle), "{uri}");
    }
    let (status, _, body) = get(&app, "/bundle.zip/manifest.mf").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body_text(&body).contains("class=\"source-wrap\""));

    // `.epub` is an archive container, not a reader: the container page is
    // an ordinary archive listing and its XHTML chapter follows HTML rules.
    let (status, headers, _) = get(&app, "/reader.epub").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), Some("/reader.epub/"));
    let (status, _, body) = get(&app, "/reader.epub/").await;
    assert_eq!(status, StatusCode::OK);
    let listing = body_text(&body);
    assert!(
        listing.contains("href=\"/reader.epub/OEBPS/\""),
        "{listing}"
    );
    assert!(listing.contains("下载压缩包"), "{listing}");
    assert!(!listing.contains("epub-reader"), "{listing}");
    let (status, _, body) = get(&app, "/reader.epub/OEBPS/").await;
    assert_eq!(status, StatusCode::OK);
    let listing = body_text(&body);
    assert!(listing.contains("chapter1.xhtml"), "{listing}");
    let (status, headers, body) = get(&app, "/reader.epub/OEBPS/chapter1.xhtml").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("application/xhtml+xml")
    );
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert!(body_text(&body).contains("epubxhtmlneedle"));
    assert!(!body_text(&body).contains("source-wrap"));
    let (status, headers, body) = get(&app, "/reader.epub/OEBPS/chapter1.xhtml?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_page_headers(&headers);
    let source = body_text(&body);
    assert!(source.contains("class=\"source-wrap\""), "{source}");
    assert!(
        source.contains("href=\"/reader.epub/OEBPS/chapter1.xhtml\""),
        "{source}"
    );

    // There is no second origin that hides content: the main origin serves
    // dot paths and hidden archive entries like any other file.
    for uri in [
        "/.hidden/inside.txt",
        "/.git/config",
        "/.hidden/page.html",
        "/bundle.zip/.hidden/secret.txt",
    ] {
        let (status, _, body) = get(&app, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}: {}", body_text(&body));
    }
}
