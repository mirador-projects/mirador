//! Shared HTTP response constructors.
//!
//! Shared response constructors live here so cache and security headers stay
//! consistent across the main and settings origins. The streaming NDJSON save
//! path (`settings_ui/global/stream.rs`) builds its own streaming response.
//! Policy differences that are intentional (301 without Cache-Control, 303
//! settings redirects, immutable assets, no-store pages) stay explicit at the
//! corresponding constructor instead of being averaged away.

use axum::body::{Body, Bytes};
use axum::http::{StatusCode, header};
use axum::response::Response;

const NOSNIFF: &str = "nosniff";
const NOSNIFF_HEADER: &str = "X-Content-Type-Options";
const NO_STORE: &str = "no-store";
const IMMUTABLE: &str = "public, max-age=31536000, immutable";

/// An embedded immutable asset with a versioned URL.
pub(super) fn asset_response(bytes: impl Into<Bytes>, content_type: &'static str) -> Response {
    let bytes = bytes.into();
    let length = bytes.len();
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, length.to_string())
        .header(header::CACHE_CONTROL, IMMUTABLE)
        .header(NOSNIFF_HEADER, NOSNIFF)
        .body(Body::from(bytes))
        .expect("asset response has valid headers")
}

/// A complete `text/plain; charset=utf-8` body with `no-store` and `nosniff`.
pub(super) fn text_response(status: StatusCode, body: impl Into<String>) -> Response {
    text_response_inner(status, body.into(), false)
}

/// Plain-text error body; HEAD keeps `Content-Length` but drops the body.
pub(super) fn plain_error(status: StatusCode, message: &str, is_head: bool) -> Response {
    text_response_inner(status, message.to_string(), is_head)
}

fn text_response_inner(status: StatusCode, body: String, is_head: bool) -> Response {
    let length = body.len();
    let body = if is_head {
        Body::empty()
    } else {
        Body::from(body)
    };
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::CONTENT_LENGTH, length.to_string())
        .header(header::CACHE_CONTROL, NO_STORE)
        .header(NOSNIFF_HEADER, NOSNIFF)
        .body(body)
        .expect("text response has valid headers")
}

/// A serialized JSON body with its exact byte length and `no-store`.
pub(super) fn json_response(status: StatusCode, body: serde_json::Value) -> Response {
    let text = body.to_string();
    let length = text.len();
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(header::CONTENT_LENGTH, length.to_string())
        .header(header::CACHE_CONTROL, NO_STORE)
        .header(NOSNIFF_HEADER, NOSNIFF)
        .body(Body::from(text))
        .expect("json response has valid headers")
}

/// A HEAD response for a JSON endpoint: the JSON content type with the same
/// `no-store` / `nosniff` headers, an empty body and `Content-Length: 0`.
/// The search endpoint uses it for its JSON error envelopes (validation
/// failures) so HEAD mirrors what GET would return.
pub(super) fn json_head_response(status: StatusCode) -> Response {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(header::CONTENT_LENGTH, "0")
        .header(header::CACHE_CONTROL, NO_STORE)
        .header(NOSNIFF_HEADER, NOSNIFF)
        .body(Body::empty())
        .expect("json head response has valid headers")
}

/// A HEAD response for the search NDJSON stream: the stream content type with
/// `no-store` / `nosniff`, an empty body and `Content-Length: 0`. HEAD
/// validates the query and scope but must not start a scan, so there is no
/// content length to compute for the stream.
pub(super) fn ndjson_head_response(status: StatusCode) -> Response {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/x-ndjson; charset=utf-8")
        .header(header::CONTENT_LENGTH, "0")
        .header(header::CACHE_CONTROL, NO_STORE)
        .header(NOSNIFF_HEADER, NOSNIFF)
        .body(Body::empty())
        .expect("ndjson head response has valid headers")
}

/// An empty body (`204 No Content`). A 204 must not carry `Content-Length`
/// (RFC 9110 §8.6); `no-store` and `nosniff` still match the other responses.
pub(super) fn empty_response(status: StatusCode) -> Response {
    Response::builder()
        .status(status)
        .header(header::CACHE_CONTROL, NO_STORE)
        .header(NOSNIFF_HEADER, NOSNIFF)
        .body(Body::empty())
        .expect("empty response has valid headers")
}

/// An HTML shell body with its exact byte length. `extra_headers` carries the
/// CSP / framing / referrer policy that differs between the two page shells.
pub(super) fn html_response(
    status: StatusCode,
    html: String,
    is_head: bool,
    extra_headers: &[(&'static str, String)],
) -> Response {
    let length = html.len();
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::CONTENT_LENGTH, length.to_string())
        .header(header::CACHE_CONTROL, NO_STORE)
        .header(NOSNIFF_HEADER, NOSNIFF);
    for (name, value) in extra_headers {
        builder = builder.header(*name, value.as_str());
    }
    let body = if is_head {
        Body::empty()
    } else {
        Body::from(html)
    };
    builder.body(body).expect("html response has valid headers")
}

/// A `no-store` file/download response with a caller-supplied streamed or
/// empty body. `disposition` and `extra` are optional headers.
pub(super) fn file_response(
    content_type: &str,
    length: u64,
    disposition: Option<String>,
    extra: &[(&'static str, &'static str)],
    body: Body,
) -> Response {
    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, length.to_string())
        .header(header::CACHE_CONTROL, NO_STORE)
        .header(NOSNIFF_HEADER, NOSNIFF);
    if let Some(disposition) = disposition {
        builder = builder.header(header::CONTENT_DISPOSITION, disposition);
    }
    for (name, value) in extra {
        builder = builder.header(*name, *value);
    }
    builder.body(body).expect("file response has valid headers")
}

fn redirect_response(
    status: StatusCode,
    location: &str,
    no_store: bool,
    nosniff: bool,
    extra_headers: &[(&str, &str)],
) -> Response {
    let mut builder = Response::builder()
        .status(status)
        .header(header::LOCATION, location)
        .header(header::CONTENT_LENGTH, "0");
    if no_store {
        builder = builder.header(header::CACHE_CONTROL, NO_STORE);
    }
    if nosniff {
        builder = builder.header(NOSNIFF_HEADER, NOSNIFF);
    }
    for (name, value) in extra_headers {
        builder = builder.header(*name, *value);
    }
    builder
        .body(Body::empty())
        .expect("redirect response has valid headers")
}

/// 301 for directory URLs. Historically this redirect has no `Cache-Control`.
pub(super) fn redirect(location: &str) -> Response {
    redirect_response(StatusCode::MOVED_PERMANENTLY, location, false, true, &[])
}

/// 303 settings redirect. Preserves the existing header set (no `nosniff`).
pub(super) fn see_other(location: &str) -> Response {
    redirect_response(StatusCode::SEE_OTHER, location, true, false, &[])
}

/// 303 settings access exchange with its extra `Set-Cookie` / referrer headers.
pub(super) fn see_other_with_headers(location: &str, extra_headers: &[(&str, &str)]) -> Response {
    redirect_response(StatusCode::SEE_OTHER, location, true, false, extra_headers)
}
