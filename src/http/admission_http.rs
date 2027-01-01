//! HTTP mapping for heavy-task admission: 503 responses, Retry-After and copy.
//! The admission controller itself lives in `crate::core::admission`.

use axum::body::Body;
use axum::http::{StatusCode, header};
use axum::response::Response;

use crate::core::copy::{BUSY_ADVICE, BUSY_MESSAGE, BUSY_TITLE, RETRY_AFTER_SECS};

fn busy_response(body: serde_json::Value) -> Response {
    let text = body.to_string();
    let length = text.len();
    Response::builder()
        .status(StatusCode::SERVICE_UNAVAILABLE)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(header::CONTENT_LENGTH, length.to_string())
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header(header::RETRY_AFTER, RETRY_AFTER_SECS)
        .body(Body::from(text))
        .expect("busy response has valid headers")
}

/// `503` + `Retry-After: 2` + `{"error": error}`. Search sends `"busy"`;
/// folder zip and offline package send the shared busy copy.
pub(crate) fn busy_json(error: &str) -> Response {
    busy_response(serde_json::json!({ "error": error }))
}

/// `503` + `Retry-After: 2` JSON for the encrypted-archive unlock endpoint:
/// `{status, title, message, advice}` matching the other unlock errors.
pub(crate) fn busy_unlock_json() -> Response {
    busy_response(serde_json::json!({
        "status": "error",
        "title": BUSY_TITLE,
        "message": BUSY_MESSAGE,
        "advice": BUSY_ADVICE,
    }))
}
