//! Run-unit settings HTTP app assembly and process entry.
//!
//! The shared lifecycle (lock, startup cleanup, ready file, shutdown loop and
//! runtime synthesis) lives in runtime::settings_process; this module binds
//! the origin, builds the state and serves the settings routes.

use std::path::PathBuf;

use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::middleware;
use axum::routing::{any, get};
use tower_http::compression::CompressionLayer;

use crate::core::net_addr;
use crate::core::routes::{SETTINGS_LOCK_PATH, SETTINGS_PATH};
use crate::http::addr::format_addr;
use crate::http::asset_routes::with_settings_assets;
use crate::http::error::settings_origin_fallback;
use crate::http::security::log_request;
use crate::http::settings_ui::editor::settings_page;
use crate::http::settings_ui::save::{settings_lock, settings_save};
use crate::http::state::AppState;
use crate::runtime::instance;
use crate::runtime::settings_link;
use crate::runtime::settings_process::{
    SettingsAppRuntime, SettingsProcessLock, SettingsStartupCleanup, settings_shutdown,
    unit_settings_runtime, write_ready_file,
};

fn settings_state(app: &SettingsAppRuntime) -> AppState {
    AppState::with_roots(app.roots.clone(), app.max_preview_bytes)
        .with_verbose(app.verbose)
        .with_export_limits(
            app.export_max_bytes,
            app.export_max_pages,
            app.export_max_depth,
        )
        .with_limits(app.limits)
        .with_archive_max_depth(app.archive_max_depth)
        .with_runtime(app.runtime.clone())
        .with_plugins(app.plugins.clone())
}

pub async fn run_settings_process(
    base_dir: PathBuf,
    unit_name: String,
    ready_file: PathBuf,
    host: String,
) -> anyhow::Result<()> {
    let key = instance::settings_unit_key(&unit_name);
    let lock_path = instance::settings_process_lock_path(&base_dir, &key);
    let _process_lock = SettingsProcessLock::acquire(&lock_path)?;
    let app_runtime = unit_settings_runtime(&base_dir, &unit_name)?;
    let runtime = app_runtime.runtime.clone();
    let state = settings_state(&app_runtime);
    let output_host = net_addr::resolve_output_host(&host)?;
    let (listener, port) = bind_settings(&host)
        .await
        .ok_or_else(|| anyhow::anyhow!("无法绑定设置页端口"))?;
    let settings_origin = format!("http://{}", format_addr(&output_host, port));
    let link_path = runtime.instance().link_path();
    let generated = settings_link::generate_at_path(&link_path)?;
    let generated_hash = settings_link::load_active(&link_path).map(|record| record.hash);
    let stop_path = instance::settings_stop_path(&base_dir, &key);
    let ready_path = ready_file.clone();
    let live_code = instance::find_live_run_unit(&base_dir, &unit_name).map(|record| record.code);
    let mut cleanup =
        SettingsStartupCleanup::new(ready_file, stop_path.clone(), link_path, generated_hash)
            .with_settings_origin(base_dir.clone(), key.clone());
    if let Some(code) = live_code {
        let _ = instance::update_runtime_settings_origin(
            &base_dir,
            &code,
            &settings_origin,
            Some(port),
        );
        cleanup = cleanup.with_origin(base_dir.clone(), code);
    }
    let _cleanup = cleanup;
    instance::write_settings_origin(&base_dir, &key, &settings_origin, port)?;
    write_ready_file(&ready_path, &settings_origin, &generated)?;

    let app = settings_app(state);
    let shutdown = settings_shutdown(runtime.restart().clone(), stop_path, generated.expires_unix);
    let result = axum::serve(listener, app)
        .with_graceful_shutdown(shutdown)
        .await;
    result?;
    Ok(())
}

/// The settings origin is an on-demand, link-addressed process: bind the
/// requested host on an OS-assigned ephemeral port; the generated link carries
/// the actual port. 0.0.0.0 requires a concrete IPv4 in the link.
pub(crate) async fn bind_settings(host: &str) -> Option<(tokio::net::TcpListener, u16)> {
    let listener = tokio::net::TcpListener::bind(format_addr(host, 0))
        .await
        .ok()?;
    let port = listener.local_addr().ok()?.port();
    Some((listener, port))
}

/// Standalone settings origin. Only the settings page, its actions and the
/// embedded assets it needs are exposed here; the main origin has no settings
/// routes and cannot share DOM/script access with this origin.
pub fn settings_app(state: AppState) -> Router {
    let router = Router::new()
        .route(SETTINGS_PATH, get(settings_page).post(settings_save))
        .route(SETTINGS_LOCK_PATH, any(settings_lock))
        .layer(DefaultBodyLimit::disable());
    with_settings_assets(router)
        .fallback(settings_origin_fallback)
        .with_state(state.clone())
        .layer(middleware::from_fn_with_state(state, log_request))
        .layer(CompressionLayer::new())
}
