//! Global settings process runtime and lifecycle.
//!
//! The global page is a link-addressed process independent from run units: it
//! builds a synthetic runtime whose display name is --global, reuses the shared
//! settings-process lock/startup-cleanup/ready-file helpers from
//! runtime::settings_process, and serves the standalone global app until the
//! stop file appears, the link expires or the process receives a shutdown
//! signal.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::core::net_addr;
use crate::domain::plugin::discovery::PluginHostEnv;
use crate::domain::plugin::host::PluginHost;
use crate::runtime::instance;
use crate::runtime::settings_link;
use crate::runtime::settings_process::{
    GLOBAL_SETTINGS_CODE, SettingsProcessLock, SettingsStartupCleanup, global_settings_runtime,
    global_settings_shutdown, write_ready_file,
};
use crate::runtime::state::RuntimeSettings;

use crate::http::addr::format_addr;
use crate::http::settings_ui::global::app::global_settings_app;
use crate::http::settings_ui::process::bind_settings;
use crate::http::state::AppState;

fn global_state(base: &Path, runtime: Arc<RuntimeSettings>) -> AppState {
    let plugin_env = PluginHostEnv::for_config_dir(base);
    let plugins = Arc::new(PluginHost::load_with_env(&plugin_env, &BTreeMap::new()));
    AppState::new(base.to_path_buf(), 0)
        .with_runtime(runtime)
        .with_plugins(plugins)
}

pub async fn run_global_settings_process(
    base: PathBuf,
    ready_file: PathBuf,
    host: String,
) -> anyhow::Result<()> {
    let lock_path = instance::settings_process_lock_path(&base, GLOBAL_SETTINGS_CODE);
    let _process_lock = SettingsProcessLock::acquire(&lock_path)?;
    let runtime = global_settings_runtime(&base);
    let link_path = runtime.instance().link_path();
    let stop_path = instance::settings_stop_path(&base, GLOBAL_SETTINGS_CODE);
    let ready_path = ready_file.clone();
    let output_host = net_addr::resolve_output_host(&host)?;
    let (listener, port) = bind_settings(&host)
        .await
        .ok_or_else(|| anyhow::anyhow!("无法绑定设置页端口"))?;
    let generated = settings_link::generate_at_path(&link_path)?;
    let generated_hash = settings_link::load_active(&link_path).map(|record| record.hash);
    let _cleanup =
        SettingsStartupCleanup::new(ready_file, stop_path.clone(), link_path, generated_hash);
    let origin = format!("http://{}", format_addr(&output_host, port));
    write_ready_file(&ready_path, &origin, &generated)?;
    let state = global_state(&base, runtime);
    let shutdown = global_settings_shutdown(stop_path.clone(), generated.expires_unix);
    let result = axum::serve(listener, global_settings_app(state))
        .with_graceful_shutdown(shutdown)
        .await;
    result.map_err(|error| anyhow::anyhow!("全局设置页服务失败：{error}"))
}
