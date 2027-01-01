//! Router assembly for the standalone global settings origin.

use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::routing::{any, get};
use tower_http::compression::CompressionLayer;

use super::super::super::AppState;
use super::super::super::asset_routes::with_settings_assets;
use super::super::super::url::{SETTINGS_LOCK_PATH, SETTINGS_PATH};
use super::super::process::settings_not_found;
use super::super::save::settings_lock;
use super::page::global_settings_page;
use super::save::global_settings_save;

/// Standalone global settings origin. Only the global page, its save action
/// and the embedded assets it needs are exposed here.
pub fn global_settings_app(state: AppState) -> Router {
    let router = Router::new()
        .route(
            SETTINGS_PATH,
            get(global_settings_page).post(global_settings_save),
        )
        .route(SETTINGS_LOCK_PATH, any(settings_lock))
        // Uploads are validated against `format_max_upload_bytes` after the
        // session check and form read. The extractor default (2 MiB) would
        // reject valid tools below that configurable cap before validation.
        .layer(DefaultBodyLimit::disable());
    with_settings_assets(router)
        .fallback(settings_not_found)
        .with_state(state)
        .layer(CompressionLayer::new())
}
