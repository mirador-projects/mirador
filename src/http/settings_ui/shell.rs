//! Standalone document shell shared by the run-unit and global settings pages.
//!
//! Both origins render the same settings page skeleton (viewport head, strict
//! CSP with per-response nonce, no framing, same-origin referrer); only the
//! document title and the page heading differ.

use axum::http::StatusCode;
use axum::response::Response;

use crate::core::html_escape::escape_html;

use crate::http::document::{DocumentHead, document_head};
use crate::http::respond::html_response;
use crate::http::security::{csp_header, random_nonce};

/// Settings pages carry the fixed strict CSP and must never be framed.
pub(crate) fn settings_csp_header(nonce: &str) -> String {
    format!("{}; frame-ancestors 'none'", csp_header(nonce))
}

/// Full standalone settings document: the shared head, body classes and
/// response headers, parameterized only by the page title.
pub(crate) async fn settings_document(
    title: &str,
    status: StatusCode,
    body: String,
    is_head: bool,
) -> Response {
    let nonce = random_nonce();
    let version = crate::core::assets::asset_version();
    let head = document_head(
        version,
        &nonce,
        &DocumentHead {
            html_class: "settings-standalone-html js",
            title,
            description: None,
            noindex: true,
            style_links: "",
            scripts: "",
        },
    );
    let html = format!(
        "{head}<body class=\"settings-standalone-body\" data-page=\"settings\" data-islands=\"settings\">\
         <main class=\"settings-standalone-main\">{body}</main></body></html>"
    );
    let extra_headers = vec![
        ("Content-Security-Policy", settings_csp_header(&nonce)),
        ("X-Frame-Options", "DENY".to_string()),
        ("Referrer-Policy", "same-origin".to_string()),
    ];
    html_response(status, html, is_head, &extra_headers)
}

/// Page shown when the settings link/session has expired. Run-unit and global
/// pages differ only in their heading.
pub(crate) async fn session_ended_page(title: &str, message: &str) -> Response {
    let body = format!(
        "<div class=\"content-card settings-standalone-card settings-session-ended\">\
         <header class=\"settings-standalone-head\"><h1>{}</h1></header>\
         <p class=\"settings-ended-message\" role=\"alert\">{}</p></div>",
        escape_html(title),
        escape_html(message)
    );
    settings_document(title, StatusCode::NOT_FOUND, body, false).await
}
