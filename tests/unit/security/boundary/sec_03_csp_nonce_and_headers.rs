use super::support::*;

use axum::http::StatusCode;
use mirador::test_support::server::app;

/// The one strict policy every main-origin page shell carries. There are no
/// relaxation levels and no safe mode: the policy is fixed.
fn expected_csp(nonce: &str) -> String {
    format!(
        "default-src 'none'; img-src 'self' https: data:; \
         media-src 'self' https: data:; script-src 'nonce-{nonce}'; \
         style-src 'self' 'unsafe-inline' https: data:; \
         font-src 'self' https: data:; frame-src 'none'; \
         worker-src 'self'; form-action 'self'; connect-src 'self'; \
         base-uri 'none'; object-src 'none'"
    )
}

#[tokio::test]
async fn every_page_shell_emits_the_fixed_strict_csp() {
    let dir = basic_root();
    let router = app(state(dir.path()));
    for uri in [
        "/",
        "/doc.md",
        "/sub/child.md",
        "/page.xhtml?raw=1",
        "/missing",
    ] {
        let (_, headers, body) = get_text(&router, uri).await;
        assert_eq!(
            header(&headers, "x-content-type-options"),
            "nosniff",
            "{uri}"
        );
        assert_eq!(header(&headers, "cache-control"), "no-store", "{uri}");
        let csp = header(&headers, "content-security-policy");
        assert!(!csp.is_empty(), "page shell must always emit CSP: {uri}");
        let nonce = nonce_of(csp);
        assert_eq!(nonce.len(), 32, "nonce is 16 random bytes as hex: {uri}");
        assert!(nonce.chars().all(|ch| ch.is_ascii_hexdigit()), "{nonce}");
        assert_eq!(csp, expected_csp(nonce), "exact strict policy: {uri}");
        assert!(!csp.contains("http:"), "no HTTP relaxation: {uri}");
        assert!(!csp.contains("localhost"), "no localhost relaxation: {uri}");
        assert!(csp.contains("script-src 'nonce-"), "{uri}");
        assert!(
            !csp.contains("script-src 'self'"),
            "script-src trusts only the nonce: {uri}"
        );
        assert!(csp.contains("worker-src 'self'"));
        assert!(csp.contains("frame-src 'none'"));
        assert!(csp.contains("form-action 'self'"));
        assert!(csp.contains("connect-src 'self'"));
        assert!(
            !csp.contains("frame-ancestors"),
            "main origin adds no frame-ancestors: {uri}"
        );
        assert!(csp.contains("base-uri 'none'") && csp.contains("object-src 'none'"));
        // The error page keeps the same shell policy and the renamed icon class.
        if uri == "/missing" {
            assert_eq!(
                nonce_of(header(&headers, "content-security-policy")).len(),
                32
            );
            assert!(body.contains("class=\"error-icon\""), "{body}");
            assert!(!body.contains("trust-icon"), "{body}");
        }
    }
}

#[tokio::test]
async fn nonce_is_per_response_and_pages_have_no_external_scripts() {
    let dir = basic_root();
    let router = app(state(dir.path()));
    let (_, first, _) = get(&router, "/").await;
    let (_, second, _) = get(&router, "/").await;
    let csp_first = header(&first, "content-security-policy").to_string();
    let csp_second = header(&second, "content-security-policy").to_string();
    assert_ne!(
        nonce_of(&csp_first),
        nonce_of(&csp_second),
        "nonce differs per response"
    );

    let (_, headers, html) = get_text(&router, "/doc.md").await;
    let nonce = nonce_of(header(&headers, "content-security-policy")).to_string();
    let mut rest = html.as_str();
    let mut inline = 0usize;
    let mut external = 0usize;
    while let Some(start) = rest.find("<script") {
        let after = &rest[start + "<script".len()..];
        let end = after.find('>').expect("script tag closes");
        let tag = format!("<script{}>", &after[..end]);
        let body_start = &after[end + 1..];
        let body_end = body_start.find("</script>").unwrap_or(body_start.len());
        let body = &body_start[..body_end];
        if body.contains("__injected") {
            assert!(
                !tag.contains("nonce="),
                "raw Markdown script has no nonce: {tag}"
            );
            assert!(body.contains("window.__injected=1"), "{body}");
        } else if let Some(src) = attr(&tag, "src") {
            external += 1;
            assert!(src.starts_with('/'), "script must be same-origin: {src}");
            assert!(!src.contains("://"), "no external scripts: {src}");
        } else {
            inline += 1;
            assert_eq!(
                attr(&tag, "nonce"),
                Some(nonce.as_str()),
                "inline script nonce: {tag}"
            );
        }
        rest = body_start;
    }
    assert_eq!(inline, 1, "the theme boot script carries the nonce");
    assert_eq!(
        external, 1,
        "only the embedded app.js is an external script"
    );
    let mut link_rest = html.as_str();
    while let Some(start) = link_rest.find("<link") {
        let after = &link_rest[start + "<link".len()..];
        let end = after.find('>').expect("link tag closes");
        let tag = format!("<link{}>", &after[..end]);
        if let Some(href) = attr(&tag, "href") {
            assert!(
                href.starts_with('/') || href.starts_with("data:"),
                "page links must be local or data: {tag}"
            );
        }
        link_rest = &after[end + 1..];
    }
}

#[tokio::test]
async fn svg_direct_navigation_keeps_sandbox_csp() {
    let dir = basic_root();
    let router = app(state(dir.path()));
    let (status, headers, body) = get(&router, "/evil.svg").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-security-policy"), SVG_SANDBOX_CSP);
    assert_eq!(header(&headers, "x-content-type-options"), "nosniff");
    assert!(header(&headers, "content-type").starts_with("image/svg+xml"));
    assert!(String::from_utf8_lossy(&body).contains("<script>"));
    // Download keeps the sandbox CSP as well.
    let (status, headers, _) = get(&router, "/evil.svg?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-security-policy"), SVG_SANDBOX_CSP);
    assert!(header(&headers, "content-disposition").contains("attachment"));
}
