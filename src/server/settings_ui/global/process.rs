//! Global settings process runtime and lifecycle.
//!
//! The global page is a link-addressed process independent from run units: it
//! builds a synthetic runtime whose display name is `--global`, reuses the
//! shared settings-process lock/startup-cleanup/ready-file helpers, and serves
//! the standalone global app until the stop file appears, the link expires or
//! the process receives a shutdown signal.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use crate::instance::{self, RuntimeContext};
use crate::net_addr;
use crate::plugin::{PluginHost, PluginHostEnv};
use crate::roots::RootSet;
use crate::settings::EffectiveSettings;
use crate::settings_link;

use super::super::super::addr::format_addr;
use super::super::super::{AppState, RunningState, RuntimeSettings, RuntimeSnapshot, random_nonce};
use super::super::process::{
    SettingsProcessLock, SettingsStartupCleanup, bind_settings, global_settings_shutdown,
    write_ready_file,
};
use super::app::global_settings_app;
use super::{GLOBAL_DIR, GLOBAL_SETTINGS_CODE};

fn global_runtime(base: &Path) -> Arc<RuntimeSettings> {
    use clap::Parser as _;
    let dir = base.join(GLOBAL_DIR);
    let lock_path = instance::settings_process_lock_path(base, GLOBAL_SETTINGS_CODE);
    let location = instance::InstanceLocation {
        config_id: "global".to_string(),
        config_dir: dir,
        name: "--global".to_string(),
    };
    let instance = Arc::new(RuntimeContext::new(
        base.to_path_buf(),
        RootSet::single_default(base.to_path_buf()),
        GLOBAL_SETTINGS_CODE.to_string(),
        lock_path,
        location,
    ));
    let cli = crate::cli::Cli::try_parse_from(["mirador"]).expect("内置默认参数必须可解析");
    let effective = EffectiveSettings::from_cli(&cli, base);
    let running = RunningState {
        roots: RootSet::single_default(base.to_path_buf()),
        main_port: 0,
    };
    let snapshot = RuntimeSnapshot {
        startup: effective.clone(),
        effective,
        running,
        listening_tls: false,
        default_root: None,
    };
    Arc::new(RuntimeSettings {
        snapshot: Arc::new(Mutex::new(snapshot)),
        csrf: random_nonce(),
        settings_sessions: Arc::new(Mutex::new(HashMap::new())),
        restart: Arc::new(tokio::sync::Notify::new()),
        instance,
        save_lock: Arc::new(tokio::sync::Mutex::new(())),
    })
}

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
    let runtime = global_runtime(&base);
    let link_path = runtime.instance.link_path();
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
