//! SEC-09: TLS loader validation, HTTPS main-origin documents and settings
//! loopback-HTTP sessions whose cookie is never `Secure`.
//!
//! Raw TCP 308 formatting (`https_redirect_response`) and the real TLS listener
//! are private to `src/http/tls.rs`, so the byte-level redirect matrix and
//! live TLS/plaintext interleaving run through the real binary in
//! `tests/integration/security/http.mjs`.
//!
//! Valid X.509 certificates need `openssl`. The positive loader cases that
//! depend on a real certificate/key pair (valid pair loads, missing/bad key
//! against a valid certificate, mismatched pair) run through the real binary
//! in `tests/integration/security/_http-09.mjs`, where a missing tool fails the
//! scenario explicitly. This unit file keeps the cross-platform bad-input
//! assertions that need no external tool and never skips a case silently.

use std::path::Path;

use axum::http::StatusCode;
use clap::Parser as _;
use mirador::test_support::cli::Cli;
use mirador::test_support::server::app;
use mirador::test_support::server::load_tls;

use super::common::*;

fn load_tls_error(cert: &Path, key: &Path) -> String {
    match load_tls(cert, key) {
        Ok(_) => panic!("expected TLS load to fail for {}", cert.display()),
        Err(error) => error.to_string(),
    }
}

fn tls_fixture() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    write_files(
        dir.path(),
        &[
            (
                "index.html",
                "<!doctype html>\n<html><head><meta charset=\"utf-8\"><title>TLS HTML</title></head>\
                 <body><h1>TLS HTML</h1><p>tlshtmlneedle</p></body></html>\n",
            ),
            (
                "page.xhtml",
                "<?xml version=\"1.0\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"><body><p>tlsxhtmlneedle</p></body></html>\n",
            ),
            ("doc.md", "# TLS Doc\n\ntlsdocneedle\n"),
            ("note.txt", "tls note text\n"),
            ("style.css", "body { color: red; }\n"),
        ],
    );
    dir
}

#[test]
fn tls_flags_must_be_paired_and_loader_rejects_bad_input() {
    let both =
        Cli::try_parse_from(["mirador", "--tls-cert", "c.pem", "--tls-key", "k.pem"]).unwrap();
    let (cert, key) = both.tls_files().unwrap().unwrap();
    assert_eq!(cert, Path::new("c.pem"));
    assert_eq!(key, Path::new("k.pem"));
    let none = Cli::try_parse_from(["mirador"]).unwrap();
    assert!(none.tls_files().unwrap().is_none());
    for args in [
        vec!["mirador", "--tls-cert", "c.pem"],
        vec!["mirador", "--tls-key", "k.pem"],
    ] {
        let cli = Cli::try_parse_from(args).unwrap();
        let error = cli.tls_files().unwrap_err().to_string();
        assert!(
            error.contains("--tls-cert") && error.contains("--tls-key"),
            "{error}"
        );
    }

    let dir = tempfile::tempdir().unwrap();
    let missing_cert = dir.path().join("missing-cert.pem");
    let missing_key = dir.path().join("missing-key.pem");
    let error = load_tls_error(&missing_cert, &missing_key);
    assert!(error.contains("无法读取 TLS 证书"), "{error}");

    let empty = dir.path().join("empty.pem");
    std::fs::write(&empty, b"").unwrap();
    let error = load_tls_error(&empty, &missing_key);
    assert!(error.contains("TLS 证书文件不包含有效证书"), "{error}");

    let garbage = dir.path().join("garbage.pem");
    std::fs::write(&garbage, b"definitely not a certificate\n").unwrap();
    let error = load_tls_error(&garbage, &missing_key);
    assert!(error.contains("TLS 证书文件不包含有效证书"), "{error}");
    let malformed = dir.path().join("malformed.pem");
    std::fs::write(
        &malformed,
        b"-----BEGIN CERTIFICATE-----\nnot-base64!!!\n-----END CERTIFICATE-----\n",
    )
    .unwrap();
    let error = load_tls_error(&malformed, &missing_key);
    assert!(error.contains("无法解析 TLS 证书"), "{error}");

    // Cases that need an openssl-generated valid certificate (valid pair
    // loads, valid certificate with missing/bad private key, certificate/key
    // mismatch) live in the SEC-09 integration scenario. That scenario fails
    // explicitly when openssl is unavailable, so no positive case disappears
    // silently on Windows or minimal environments.
}

#[tokio::test]
async fn tls_keeps_html_original_bytes_and_same_origin_source_page() {
    let dir = tls_fixture();
    let root = root_of(&dir);
    let tls_app = app(state(&root).with_tls(true));

    // HTML/XHTML is the original top-level document over HTTPS too: no
    // redirect, no CSP, no forced charset, byte-identical to disk.
    for (uri, mime) in [
        ("/index.html", "text/html"),
        ("/page.xhtml?x=1", "application/xhtml+xml"),
    ] {
        let (status, headers, body) = get_host(&tls_app, uri, "localhost:8443").await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert_eq!(header(&headers, "content-type"), Some(mime), "{uri}");
        assert_eq!(header(&headers, "location"), None, "{uri}");
        assert_eq!(header(&headers, "content-security-policy"), None, "{uri}");
        let name = uri.split('?').next().unwrap().trim_start_matches('/');
        assert_eq!(body, std::fs::read(root.join(name)).unwrap(), "{uri}");
    }
    // TLS Markdown keeps the regular page shell and strict CSP.
    let (status, headers, body) = get(&tls_app, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    assert_page_headers(&headers);
    assert!(body_text(&body).contains("markdown-body"));

    // `?raw=1` stays on the main origin and previews the same-origin
    // relative address; `?download=1` is still a raw attachment.
    let (status, headers, body) = get_host(&tls_app, "/index.html?raw=1", "localhost:8443").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-security-policy").is_some());
    let source = body_text(&body);
    assert!(source.contains("class=\"source-wrap\""), "{source}");
    assert!(source.contains("href=\"/index.html\""), "{source}");
    assert!(!source.contains("8443"), "{source}");
    let (status, headers, body) =
        get_host(&tls_app, "/index.html?download=1", "localhost:8443").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert!(
        header(&headers, "content-disposition")
            .unwrap_or_default()
            .contains("attachment")
    );
    assert!(body_text(&body).starts_with("<!doctype html>"));
}

#[tokio::test]
async fn settings_session_cookie_is_never_secure_even_with_tls_main_origin() {
    let dir = tls_fixture();
    let root = root_of(&dir);

    let tls_config = tempfile::tempdir().unwrap();
    let (tls_settings, tls_token) = settings_test_app(&root, tls_config.path(), true);
    let (status, headers, body) = get(
        &tls_settings,
        &format!("/settings?__mirador=settings&access={tls_token}"),
    )
    .await;
    assert_eq!(status, StatusCode::SEE_OTHER);
    assert_eq!(
        header(&headers, "location"),
        Some("/settings?__mirador=settings")
    );
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), None);
    assert_eq!(header(&headers, "referrer-policy"), Some("no-referrer"));
    assert_eq!(header(&headers, "content-length"), Some("0"));
    assert!(body.is_empty());
    let set_cookie = header(&headers, "set-cookie").unwrap().to_string();
    assert!(set_cookie.contains("Path=/settings"), "{set_cookie}");
    assert!(set_cookie.contains("HttpOnly"), "{set_cookie}");
    assert!(set_cookie.contains("SameSite=Strict"), "{set_cookie}");
    assert!(!set_cookie.contains("; Secure"), "{set_cookie}");
    assert!(
        set_cookie.starts_with("mirador_settings_session_"),
        "{set_cookie}"
    );
    let cookie_token = set_cookie
        .split(';')
        .next()
        .and_then(|pair| pair.split_once('='))
        .map(|(_, value)| value)
        .unwrap_or("");
    assert_eq!(cookie_token.len(), 64, "{set_cookie}");
    assert!(
        cookie_token.bytes().all(|byte| byte.is_ascii_hexdigit()),
        "{set_cookie}"
    );
    assert!(!set_cookie.contains("unit-csrf"), "{set_cookie}");
    let cookie = set_cookie.split(';').next().unwrap().to_string();

    let (status, headers, body) = get_with(
        &tls_settings,
        "/settings?__mirador=settings",
        &[("Cookie", &cookie)],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert_eq!(header(&headers, "x-frame-options"), Some("DENY"));
    assert_eq!(header(&headers, "referrer-policy"), Some("same-origin"));
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    let csp = header(&headers, "content-security-policy").unwrap();
    assert!(csp.contains("frame-ancestors 'none'"), "{csp}");
    assert!(csp.contains("script-src 'nonce-"), "{csp}");
    assert!(csp.contains("frame-src 'none'"), "{csp}");
    assert_eq!(
        header(&headers, "content-length"),
        Some(body.len().to_string().as_str())
    );
    let text = body_text(&body);
    assert!(text.contains("settings-standalone-card"), "{text}");
    assert!(text.contains("<h1>设置</h1>"), "{text}");

    // Without TLS the same exchange also omits Secure (settings links are
    // loopback HTTP regardless of the main origin's scheme).
    let plain_config = tempfile::tempdir().unwrap();
    let (plain_settings, plain_token) = settings_test_app(&root, plain_config.path(), false);
    let (status, headers, _) = get(
        &plain_settings,
        &format!("/settings?__mirador=settings&access={plain_token}"),
    )
    .await;
    assert_eq!(status, StatusCode::SEE_OTHER);
    let plain_cookie = header(&headers, "set-cookie").unwrap();
    assert!(plain_cookie.contains("HttpOnly"), "{plain_cookie}");
    assert!(plain_cookie.contains("SameSite=Strict"), "{plain_cookie}");
    assert!(!plain_cookie.contains("; Secure"), "{plain_cookie}");

    // A Secure cookie is not required to read the page in this unit harness
    // (the client decides whether to send it); the server only gates on the
    // session token it issued.
    let (status, _, _) = get_with(
        &tls_settings,
        "/settings?__mirador=settings&ping=1",
        &[("Cookie", &cookie)],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}
