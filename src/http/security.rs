//! Security, logging and CSP helpers (formerly in the server root module).

use std::collections::HashMap;
use std::time::Instant;

use axum::extract::{Request, State};
use axum::http::{Uri, header};
use axum::middleware::Next;
use axum::response::Response;

use crate::core::util::random_hex;
use crate::http::state::AppState;

/// The standalone HTML preview runs in an opaque origin: scripts may execute,
/// but they cannot read the mirador origin, local files or storage.
pub(crate) const SVG_SANDBOX_CSP: &str = "sandbox allow-top-navigation-by-user-activation";

/// `--verbose` access log. Request paths are enough to tell whether the browser
/// asked for CSS; one-time archive tokens are redacted so logs can be shared.
pub(crate) async fn log_request(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    if !state.verbose() {
        return next.run(request).await;
    }
    let method = request.method().clone();
    let uri = request.uri().clone();
    let dest = request
        .headers()
        .get("sec-fetch-dest")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("-")
        .to_string();
    let started = Instant::now();
    let response = next.run(request).await;
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("-");
    let content_length = response
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("-");
    eprintln!(
        "{} {} dest={} -> {} type={} len={} ({} ms)",
        method,
        loggable_uri(&uri),
        dest,
        response.status().as_u16(),
        content_type,
        content_length,
        started.elapsed().as_millis()
    );
    response
}

pub(crate) fn loggable_uri(uri: &Uri) -> String {
    let Some(query) = uri.query() else {
        return uri.path().to_string();
    };
    let mut redacted = String::new();
    for (index, part) in query.split('&').enumerate() {
        if index > 0 {
            redacted.push('&');
        }
        let (name, value) = match part.split_once('=') {
            Some((name, value)) => (name, Some(value)),
            None => (part, None),
        };
        // Match decoded parameter names so an encoded name such as `%71`
        // (query `q`) cannot bypass redaction. Search queries, archive tokens
        // and access tokens always log their value as `***`.
        let decoded_name = percent_encoding::percent_decode_str(&name.replace('+', " "))
            .decode_utf8_lossy()
            .to_string();
        let sensitive = ["q", "token", "access"]
            .iter()
            .any(|key| decoded_name.eq_ignore_ascii_case(key));
        if sensitive {
            redacted.push_str(name);
            redacted.push_str("=***");
        } else if let Some(value) = value {
            redacted.push_str(name);
            redacted.push('=');
            redacted.push_str(value);
        } else {
            redacted.push_str(name);
        }
    }
    format!("{}?{}", uri.path(), redacted)
}

pub(crate) fn internal_marker(query: &HashMap<String, String>) -> Option<&str> {
    query
        .get(crate::core::export_rules::query_internal_marker())
        .map(String::as_str)
}

/// Strict Content-Security-Policy shared by every mirador page shell: script
/// execution is limited to the per-response nonce, and only the highlight
/// Worker may load from `'self'`. Settings pages append `frame-ancestors 'none'`.
pub(crate) fn csp_header(nonce: &str) -> String {
    format!(
        "default-src 'none'; img-src 'self' https: data:; \
         media-src 'self' https: data:; script-src 'nonce-{nonce}'; \
         style-src 'self' 'unsafe-inline' https: data:; \
         font-src 'self' https: data:; frame-src 'none'; \
         worker-src 'self'; \
         form-action 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'"
    )
}

pub(crate) fn random_nonce() -> String {
    random_hex(16)
}

/// Read one cookie value from the request Cookie header. Shared by the
/// settings, archive-unlock and shell-bypass cookie checks.
pub(crate) fn cookie_value<'a>(headers: &'a axum::http::HeaderMap, name: &str) -> Option<&'a str> {
    let cookie = headers.get(axum::http::header::COOKIE)?.to_str().ok()?;
    cookie.split(';').find_map(|part| {
        let (key, value) = part.trim().split_once('=')?;
        (key.trim() == name).then_some(value)
    })
}
