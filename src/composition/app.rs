//! Router assembly (composition root). Handlers live in `crate::http`; this is
//! the only place that wires them together with state and middleware.

use axum::Router;
use axum::middleware;
use axum::routing::{any, get};
use tower_http::compression::CompressionLayer;

use crate::http::state::AppState;

pub fn app(state: AppState) -> Router {
    let mut routes = Router::new()
        .route("/_format", any(crate::http::format_route::format_source))
        .route("/_nav", get(crate::http::nav::nav))
        .route("/_search", get(crate::http::search::search))
        .route(
            "/_archive",
            any(crate::http::archive_unlock::archive_unlock_route),
        );
    if !state.roots().is_single() {
        // Root-scoped internal endpoints exist only for multi-root profiles;
        // single-root routing keeps exactly the origin-level paths above (a
        // real `/<dir>/_nav` keeps its previous ordinary file/directory path).
        routes = routes
            .route("/{root}/_nav", get(crate::http::nav::nav))
            .route("/{root}/_search", get(crate::http::search::search))
            .route(
                "/{root}/_archive",
                any(crate::http::archive_unlock::archive_unlock_route),
            );
    }
    crate::http::asset_routes::with_main_assets(routes)
        .fallback(crate::http::routing::handle)
        .with_state(state.clone())
        .layer(middleware::from_fn_with_state(
            state,
            crate::http::security::log_request,
        ))
        .layer(CompressionLayer::new())
}
