//! Router assembly for the standalone global settings origin.

use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::routing::{any, get};
use tower_http::compression::CompressionLayer;

use crate::core::routes::{SETTINGS_LOCK_PATH, SETTINGS_PATH};
use crate::http::asset_routes::with_settings_assets;
use crate::http::error::settings_origin_fallback;
use crate::http::settings_ui::global::page::global_settings_page;
use crate::http::settings_ui::global::save::global_settings_save;
use crate::http::settings_ui::save::settings_lock;
use crate::http::state::AppState;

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
        .fallback(settings_origin_fallback)
        .with_state(state)
        .layer(CompressionLayer::new())
}
