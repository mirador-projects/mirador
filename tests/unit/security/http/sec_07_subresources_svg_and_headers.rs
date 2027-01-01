//! SEC-07: subresource MIME, SVG sandbox CSP and security response headers.

use axum::http::StatusCode;
use mirador::test_support::server::app;

use super::common::*;

fn sec07_fixture() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    write_files(
        dir.path(),
        &[
            (
                "index.html",
                "<!doctype html>\n<html><head><meta charset=\"utf-8\"><title>SEC-07 HTML</title>\
                 <link rel=\"stylesheet\" href=\"style.css\"></head><body><h1>SEC-07 HTML</h1>\
                 <img id=\"svg-pic\" src=\"evil.svg\"><script src=\"docs.js\"></script></body></html>\n",
            ),
            (
                "page.html",
                "<!doctype html>\n<html><body><h1>Page HTML</h1></body></html>\n",
            ),
            (
                "page.xhtml",
                "<?xml version=\"1.0\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"><body><p>xhtmlneedle</p></body></html>\n",
            ),
            ("style.css", "body { color: red; }\n"),
            ("docs.js", "window.docs = 1;\n"),
            ("module.mjs", "export const m = 1;\n"),
            ("script.cjs", "module.exports = 1;\n"),
            ("data.json", "{\"value\":\"ok\"}\n"),
            ("data.map", "{\"version\":3}\n"),
            ("site.webmanifest", "{\"name\":\"sec07\"}\n"),
            ("feed.xml", "<?xml version=\"1.0\"?><feed/>\n"),
            ("note.txt", "plain text note\n"),
            ("guide.md", "# Guide\n\nguide needle\n"),
            ("manifest.mf", "Manifest-Version: 1.0\n"),
            ("big.css", "/* bigcssneedle */\n.rule { color: red; }\n"),
            ("big.js", "/* bigjsneedle */\nwindow.big = 1;\n"),
            (
                "big.json",
                "{\"bigjsonneedle\":\"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\"}\n",
            ),
            ("UPPER.CSS", ".upper-css { color: blue; }\n"),
            ("UPPER.JS", "window.upperJs = 1;\n"),
            ("UPPER.MJS", "export const upperMjs = 1;\n"),
            ("UPPER.CJS", "module.exports = 'upper';\n"),
            ("UPPER.JSON", "{\"upperjsonneedle\":true}\n"),
            ("UPPER.MAP", "{\"version\":3,\"upper_map\":true}\n"),
            ("UPPER.WEBMANIFEST", "{\"name\":\"upper\"}\n"),
            ("UPPER.XML", "<?xml version=\"1.0\"?><upperxmlneedle/>\n"),
            (
                "evil.svg",
                "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>document.documentElement.dataset.x=1</script></svg>\n",
            ),
            ("doc.md", "# Doc\n\ndoc needle\n"),
        ],
    );
    std::fs::write(
        dir.path().join("image.png"),
        b"\x89PNG\r\n\x1a\n1234567890123456789012345678901234567890",
    )
    .unwrap();
    std::fs::write(dir.path().join("data.wasm"), b"\x00asm\x01\x00\x00\x00").unwrap();
    dir
}

#[tokio::test]
async fn fetch_kind_prefers_dest_then_mode_then_accept() {
    let dir = sec07_fixture();
    let root = root_of(&dir);
    let main = app(state(&root));

    // Subresource destinations return raw bytes; direct navigation (no fetch
    // metadata, Accept: text/html) still shows the source page.
    for (dest, path, mime) in [
        ("style", "/style.css", "text/css; charset=utf-8"),
        ("script", "/docs.js", "text/javascript; charset=utf-8"),
        ("fetch", "/data.json", "application/json; charset=utf-8"),
    ] {
        let (status, headers, body) = get_with(&main, path, &[("Sec-Fetch-Dest", dest)]).await;
        assert_eq!(status, StatusCode::OK, "{dest} {path}");
        assert_eq!(
            header(&headers, "content-type"),
            Some(mime),
            "{dest} {path}"
        );
        assert_eq!(
            header(&headers, "content-disposition"),
            None,
            "{dest} {path}"
        );
        assert!(!body_text(&body).contains("source-wrap"), "{dest} {path}");
    }
    let (status, headers, body) = get_host(&main, "/style.css", "localhost:8000").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("class=\"source-wrap\""));

    // Sec-Fetch-Dest wins over Accept and mode; document is navigation.
    let (_, headers, body) = get_with(
        &main,
        "/style.css",
        &[("Accept", "text/css"), ("Sec-Fetch-Dest", "document")],
    )
    .await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("source-wrap"));
    let (_, headers, body) = get_with(
        &main,
        "/docs.js",
        &[
            ("Accept", "text/html"),
            ("Sec-Fetch-Mode", "navigate"),
            ("Sec-Fetch-Dest", "script"),
        ],
    )
    .await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/javascript; charset=utf-8")
    );
    assert!(!body_text(&body).contains("source-wrap"));
    let (_, headers, body) = get_with(
        &main,
        "/style.css",
        &[("Sec-Fetch-Mode", "navigate"), ("Accept", "*/*")],
    )
    .await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("source-wrap"));

    // Fetch mode without dest: navigate means navigation, everything else is a
    // subresource even when Accept asks for HTML.
    let (_, headers, body) = get_with(
        &main,
        "/docs.js",
        &[("Sec-Fetch-Mode", "no-cors"), ("Accept", "text/html")],
    )
    .await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/javascript; charset=utf-8")
    );
    assert!(!body_text(&body).contains("source-wrap"));
    let (_, headers, body) = get_with(
        &main,
        "/docs.js",
        &[("Sec-Fetch-Mode", "navigate"), ("Accept", "text/html")],
    )
    .await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("source-wrap"));

    // Accept fallbacks: negotiation hints are subresources; text/html (or
    // XHTML) is navigation; only an explicit `*/*` (or empty) Accept uses the
    // legacy extension tie-breaker.
    for (accept, path, mime) in [
        ("text/css", "/note.txt", "text/plain; charset=utf-8"),
        (
            "application/javascript",
            "/docs.js",
            "text/javascript; charset=utf-8",
        ),
        (
            "application/json",
            "/data.json",
            "application/json; charset=utf-8",
        ),
        ("text/html", "/docs.js", "text/html; charset=utf-8"),
        (
            "text/html,application/xhtml+xml",
            "/docs.js",
            "text/html; charset=utf-8",
        ),
        ("*/*", "/docs.js", "text/javascript; charset=utf-8"),
        ("*/*", "/module.mjs", "text/javascript; charset=utf-8"),
        ("*/*", "/script.cjs", "text/javascript; charset=utf-8"),
        ("*/*", "/style.css", "text/css; charset=utf-8"),
        ("*/*", "/data.json", "application/json; charset=utf-8"),
        ("*/*", "/data.map", "application/json; charset=utf-8"),
        (
            "*/*",
            "/site.webmanifest",
            "application/manifest+json; charset=utf-8",
        ),
        ("*/*", "/feed.xml", "application/xml; charset=utf-8"),
        ("*/*", "/UPPER.JS", "text/javascript; charset=utf-8"),
        ("*/*", "/UPPER.CSS", "text/css; charset=utf-8"),
        (
            "*/*",
            "/UPPER.WEBMANIFEST",
            "application/manifest+json; charset=utf-8",
        ),
        ("*/*", "/UPPER.XML", "application/xml; charset=utf-8"),
        ("*/*", "/guide.md", "text/html; charset=utf-8"),
        ("*/*", "/note.txt", "text/html; charset=utf-8"),
        ("*/*", "/doc.md", "text/html; charset=utf-8"),
    ] {
        let (status, headers, body) = get_with(&main, path, &[("Accept", accept)]).await;
        assert_eq!(status, StatusCode::OK, "{accept} {path}");
        assert_eq!(
            header(&headers, "content-type"),
            Some(mime),
            "{accept} {path}"
        );
        if !mime.starts_with("text/html") {
            assert!(!body_text(&body).contains("source-wrap"), "{accept} {path}");
        }
    }

    // No Accept at all is navigation; an explicitly empty Accept behaves like
    // `*/*` for the legacy extension fallback only.
    let (_, headers, body) = get(&main, "/docs.js").await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("source-wrap"));
    let (_, headers, body) = get_with(&main, "/docs.js", &[("Accept", "")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/javascript; charset=utf-8")
    );
    assert!(!body_text(&body).contains("source-wrap"));
    let (_, headers, body) = get_with(&main, "/note.txt", &[("Accept", "")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("source-wrap"));

    // `--max-preview` never turns a subresource into a download or a source
    // page; explicit `?download=1` wins over the subresource branch.
    let limited = app(state_with(&root, 8));
    let (status, headers, body) =
        get_with(&limited, "/big.css", &[("Sec-Fetch-Dest", "style")]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/css; charset=utf-8")
    );
    assert_eq!(header(&headers, "content-disposition"), None);
    assert!(body_text(&body).contains("bigcssneedle"));
    for headers in [
        &[("Sec-Fetch-Dest", "style")][..],
        &[("Sec-Fetch-Dest", "style"), ("Sec-Fetch-Mode", "no-cors")][..],
        &[("Sec-Fetch-Dest", "style"), ("Accept", "text/css")][..],
    ] {
        let (status, headers, body) = get_with(&limited, "/big.css", headers).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            header(&headers, "content-type"),
            Some("text/css; charset=utf-8")
        );
        assert_eq!(header(&headers, "content-disposition"), None);
        assert!(body_text(&body).contains("bigcssneedle"));
    }

    // `?download=1` beats the subresource MIME branch and returns an
    // attachment. Downloads use the classified file MIME (`classify`), so CSS
    // and JS become text/plain while JSON/XML keep their structured types.
    let (status, headers, body) =
        get_with(&main, "/big.css?download=1", &[("Sec-Fetch-Dest", "style")]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert!(
        header(&headers, "content-disposition")
            .unwrap_or_default()
            .contains("attachment")
    );
    assert!(body_text(&body).contains("bigcssneedle"));
    let (status, headers, _) = get_with(
        &main,
        "/big.json?download=1",
        &[("Sec-Fetch-Dest", "fetch")],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("application/json; charset=utf-8")
    );
    assert!(
        header(&headers, "content-disposition")
            .unwrap_or_default()
            .contains("attachment")
    );

    // HTML is excluded from subresource raw handling: it always stays the
    // top-level original document with no mirador CSP, whatever the fetch
    // metadata says.
    for dest in ["script", "iframe", "object", "embed", "fetch"] {
        let (status, headers, body) =
            get_with(&main, "/page.html", &[("Sec-Fetch-Dest", dest)]).await;
        assert_eq!(status, StatusCode::OK, "dest={dest}");
        assert_eq!(
            header(&headers, "content-type"),
            Some("text/html"),
            "dest={dest}"
        );
        assert_eq!(header(&headers, "content-security-policy"), None);
        assert!(
            body_text(&body).starts_with("<!doctype html>"),
            "dest={dest}"
        );
    }
    let (status, headers, _) = get_with(&main, "/page.xhtml", &[("Sec-Fetch-Dest", "fetch")]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("application/xhtml+xml")
    );
}

#[tokio::test]
async fn subresource_mime_matrix_and_lightweight_navigation() {
    let dir = sec07_fixture();
    let root = root_of(&dir);
    let limited = app(state_with(&root, 8));

    for (path, mime, needle) in [
        ("/style.css", "text/css; charset=utf-8", "color: red"),
        ("/docs.js", "text/javascript; charset=utf-8", "window.docs"),
        (
            "/module.mjs",
            "text/javascript; charset=utf-8",
            "export const m",
        ),
        (
            "/script.cjs",
            "text/javascript; charset=utf-8",
            "module.exports",
        ),
        ("/data.json", "application/json; charset=utf-8", "value"),
        ("/data.map", "application/json; charset=utf-8", "version"),
        (
            "/site.webmanifest",
            "application/manifest+json; charset=utf-8",
            "sec07",
        ),
        ("/feed.xml", "application/xml; charset=utf-8", "feed"),
        ("/data.wasm", "application/wasm", ""),
        ("/image.png", "image/png", ""),
        ("/note.txt", "text/plain; charset=utf-8", "plain text note"),
        ("/guide.md", "text/markdown; charset=utf-8", "guide needle"),
        ("/UPPER.CSS", "text/css; charset=utf-8", "upper-css"),
        ("/UPPER.JS", "text/javascript; charset=utf-8", "upperJs"),
        ("/UPPER.MJS", "text/javascript; charset=utf-8", "upperMjs"),
        (
            "/UPPER.CJS",
            "text/javascript; charset=utf-8",
            "module.exports",
        ),
        (
            "/UPPER.JSON",
            "application/json; charset=utf-8",
            "upperjsonneedle",
        ),
        ("/UPPER.MAP", "application/json; charset=utf-8", "upper_map"),
        (
            "/UPPER.WEBMANIFEST",
            "application/manifest+json; charset=utf-8",
            "upper",
        ),
        (
            "/UPPER.XML",
            "application/xml; charset=utf-8",
            "upperxmlneedle",
        ),
    ] {
        let (status, headers, body) =
            get_with(&limited, path, &[("Sec-Fetch-Dest", "fetch")]).await;
        assert_eq!(status, StatusCode::OK, "{path}");
        assert_eq!(header(&headers, "content-type"), Some(mime), "{path}");
        assert_eq!(header(&headers, "content-disposition"), None, "{path}");
        assert_eq!(
            header(&headers, "cache-control"),
            Some("no-store"),
            "{path}"
        );
        assert_eq!(
            header(&headers, "x-content-type-options"),
            Some("nosniff"),
            "{path}"
        );
        if !needle.is_empty() {
            assert!(body_text(&body).contains(needle), "{path}");
        }
    }
    let (status, headers, body) =
        get_with(&limited, "/data.wasm", &[("Sec-Fetch-Dest", "fetch")]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("application/wasm"));
    assert_eq!(body, b"\x00asm\x01\x00\x00\x00");

    // Large subresources still get their real extension MIME even when they
    // exceed `--max-preview`.
    for (path, mime, needle) in [
        ("/big.css", "text/css; charset=utf-8", "bigcssneedle"),
        ("/big.js", "text/javascript; charset=utf-8", "bigjsneedle"),
        (
            "/big.json",
            "application/json; charset=utf-8",
            "bigjsonneedle",
        ),
        (
            "/manifest.mf",
            "text/plain; charset=utf-8",
            "Manifest-Version",
        ),
    ] {
        let (status, headers, body) =
            get_with(&limited, path, &[("Sec-Fetch-Dest", "fetch")]).await;
        assert_eq!(status, StatusCode::OK, "{path}");
        assert_eq!(header(&headers, "content-type"), Some(mime), "{path}");
        assert_eq!(header(&headers, "content-disposition"), None, "{path}");
        assert!(body_text(&body).contains(needle), "{path}");
    }

    // Direct navigation over the preview limit becomes lightweight source,
    // while images/SVG stay raw and explicit downloads remain attachments.
    for path in ["/big.css", "/big.js", "/big.json"] {
        let (status, headers, body) = get(&limited, path).await;
        assert_eq!(status, StatusCode::OK, "{path}");
        assert_eq!(
            header(&headers, "content-type"),
            Some("text/html; charset=utf-8"),
            "{path}"
        );
        assert_eq!(header(&headers, "content-disposition"), None, "{path}");
        let html = body_text(&body);
        assert!(html.contains("data-source-lite=\"1\""), "{path}: {html}");
        assert!(
            html.contains("bigcssneedle")
                || html.contains("bigjsneedle")
                || html.contains("bigjsonneedle"),
            "{path}"
        );
    }
    let (status, headers, body) = get(&limited, "/image.png").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("image/png"));
    assert_eq!(header(&headers, "content-disposition"), None);
    assert_eq!(body.len(), 48);
    let (status, headers, body) = get(&limited, "/evil.svg").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("image/svg+xml"));
    assert_eq!(
        header(&headers, "content-security-policy"),
        Some(SVG_SANDBOX_CSP)
    );
    assert!(body_text(&body).contains("<script>"));
    let (status, headers, body) = get(&limited, "/big.css?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        header(&headers, "content-disposition")
            .unwrap_or_default()
            .contains("attachment")
    );
    assert!(body_text(&body).contains("bigcssneedle"));
}

#[tokio::test]
async fn svg_sandbox_and_security_headers() {
    let dir = sec07_fixture();
    let root = root_of(&dir);
    let main = app(state(&root));

    // SVG carries the sandbox CSP for direct open, image fetch and download
    // here; archive entries are covered by SEC-06.
    for (uri, download) in [("/evil.svg", false), ("/evil.svg?download=1", true)] {
        let (status, headers, body) = get(&main, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert_eq!(
            header(&headers, "content-type"),
            Some("image/svg+xml"),
            "{uri}"
        );
        assert_eq!(
            header(&headers, "content-security-policy"),
            Some(SVG_SANDBOX_CSP),
            "{uri}"
        );
        assert_eq!(header(&headers, "cache-control"), Some("no-store"), "{uri}");
        assert_eq!(
            header(&headers, "x-content-type-options"),
            Some("nosniff"),
            "{uri}"
        );
        if download {
            assert!(
                header(&headers, "content-disposition")
                    .unwrap_or_default()
                    .contains("attachment")
            );
        } else {
            assert_eq!(header(&headers, "content-disposition"), None);
        }
        assert!(body_text(&body).contains("<script>"));
    }
    let (status, headers, _) = get_with(&main, "/evil.svg", &[("Sec-Fetch-Dest", "image")]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-security-policy"),
        Some(SVG_SANDBOX_CSP)
    );

    // Main page: nonce-only CSP, no framing header, exact length.
    let (status, headers, body) = get(&main, "/").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "x-frame-options"), None);
    let csp = header(&headers, "content-security-policy").unwrap();
    assert!(csp.contains("default-src 'none'"), "{csp}");
    assert!(csp.contains("script-src 'nonce-"), "{csp}");
    assert!(!csp.contains("script-src 'self'"), "{csp}");
    assert!(csp.contains("frame-src 'none'"), "{csp}");
    assert!(csp.contains("form-action 'self'"), "{csp}");
    assert!(csp.contains("connect-src 'self'"), "{csp}");
    assert_eq!(
        header(&headers, "content-length"),
        Some(body.len().to_string().as_str())
    );

    // Source pages keep the page CSP; raw downloads and subresources do not.
    let (_, headers, body) = get(&main, "/note.txt?raw=1").await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(header(&headers, "content-security-policy").is_some());
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(
        header(&headers, "content-length"),
        Some(body.len().to_string().as_str())
    );
    let (_, headers, body) = get(&main, "/note.txt?download=1").await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert!(
        header(&headers, "content-disposition")
            .unwrap_or_default()
            .contains("attachment")
    );
    assert_eq!(body, b"plain text note\n");
    let (_, headers, _) = get_with(&main, "/style.css", &[("Sec-Fetch-Dest", "style")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/css; charset=utf-8")
    );
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));

    // JSON nav payload: no CSP, no nosniff; plain-text errors: no CSP but
    // no-store + nosniff.
    let (_, headers, body) = get(&main, "/_nav?__mirador=nav").await;
    assert_eq!(header(&headers, "content-type"), Some("application/json"));
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(header(&headers, "x-content-type-options"), None);
    assert_eq!(header(&headers, "x-frame-options"), None);
    assert!(body_text(&body).starts_with("{\"root\""));
    let (status, headers, body) = get(&main, "/_format?__mirador=format").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(body_text(&body), "这个操作暂时不支持");

    // Settings origin: hard framing protection in both CSP and XFO, plus
    // same-origin referrer and no-store/nosniff. Its assets are immutable,
    // and the unmarked asset path is a plain 404.
    let config_dir = tempfile::tempdir().unwrap();
    let (settings, token) = settings_test_app(&root, config_dir.path(), false);
    let (status, headers, _) = get(
        &settings,
        &format!("/settings?__mirador=settings&access={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::SEE_OTHER);
    let set_cookie = header(&headers, "set-cookie").unwrap().to_string();
    assert!(!set_cookie.contains("; Secure"), "{set_cookie}");
    assert!(set_cookie.contains("HttpOnly"), "{set_cookie}");
    let cookie = set_cookie.split(';').next().unwrap().to_string();
    let (status, headers, body) = get_with(
        &settings,
        "/settings?__mirador=settings",
        &[("Cookie", &cookie)],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "x-frame-options"), Some("DENY"));
    assert_eq!(header(&headers, "referrer-policy"), Some("same-origin"));
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    let csp = header(&headers, "content-security-policy").unwrap();
    assert!(csp.contains("frame-ancestors 'none'"), "{csp}");
    assert!(csp.contains("frame-src 'none'"), "{csp}");
    assert!(csp.contains("script-src 'nonce-"), "{csp}");
    assert!(body_text(&body).contains("settings-standalone-card"));
    let (status, headers, _) = get(&settings, "/_assets/app.js?__mirador=asset").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "cache-control"),
        Some("public, max-age=31536000, immutable")
    );
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    let (status, headers, body) = get(&settings, "/_assets/app.js").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert_eq!(body_text(&body), "页面不存在");

    // Main origin has no settings route at all.
    let (status, _, _) = get(&main, "/settings?__mirador=settings").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
