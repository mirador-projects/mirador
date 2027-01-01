//! Central HTTP error construction and shared copy mapping.
//!
//! Wire shapes and copy stay byte-identical to the historic responses; this
//! module is the single place handlers call for not-found/method responses.

use axum::http::{Method, StatusCode};
use axum::response::Response;

use crate::core::copy;
use crate::http::page::error::error_page;
use crate::http::respond::plain_error;
use crate::http::state::AppState;
use crate::http::url::RequestRoot;

/// Standard 404 HTML page for a missing file/route (same title/body as before).
pub(crate) async fn file_not_found_page(
    state: &AppState,
    root: Option<&RequestRoot>,
    is_head: bool,
) -> Response {
    error_page(
        state,
        root,
        StatusCode::NOT_FOUND,
        copy::FILE_NOT_FOUND_MESSAGE,
        is_head,
    )
    .await
}

/// Plain-text 404 for the settings origin and asset routes.
pub(crate) fn page_not_found_plain(is_head: bool) -> Response {
    plain_error(StatusCode::NOT_FOUND, copy::PAGE_NOT_FOUND, is_head)
}

/// Plain-text 405.
pub(crate) fn method_not_allowed_plain() -> Response {
    plain_error(StatusCode::METHOD_NOT_ALLOWED, "Method Not Allowed", false)
}

/// Shared settings-origin 404 handler copy.
pub(crate) fn settings_not_found_response(is_head: bool) -> Response {
    page_not_found_plain(is_head)
}

/// Shared settings-origin 405 response.
pub(crate) fn settings_method_not_allowed() -> Response {
    method_not_allowed_plain()
}

/// Fallback handler for both settings origins: unknown paths answer the shared
/// plain 404 (HEAD keeps an empty body).
pub(crate) async fn settings_origin_fallback(method: Method) -> Response {
    settings_not_found_response(method == Method::HEAD)
}
