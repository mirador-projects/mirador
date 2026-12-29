#![allow(dead_code)]

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use clap::Parser;
use mirador::cli::Cli;
use mirador::instance::{InstanceLocation, RuntimeContext, RuntimeRecord};
use mirador::roots::RootSet;
use mirador::server::{RunningState, RuntimeSettings, RuntimeSnapshot};
use mirador::settings::EffectiveSettings;

pub fn touch(path: &Path, text: &str) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(path, text).unwrap();
}

pub fn minimal_root(dir: &Path) -> PathBuf {
    let root = dir.join("root");
    std::fs::create_dir_all(&root).unwrap();
    touch(&root.join("hello.md"), "# Hello\n");
    root
}

pub fn record(code: &str, config_dir: &Path, lock_path: &Path, started: u64) -> RuntimeRecord {
    RuntimeRecord {
        code: code.to_string(),
        profile: Some("unit".to_string()),
        pid: 4242,
        started_unix: started,
        version: "test".to_string(),
        roots: RootSet::single_default("/tmp/root".into()),
        default_root: None,
        config_id: Some("unit".to_string()),
        config_dir: Some(config_dir.to_string_lossy().to_string()),
        settings_path: Some(
            config_dir
                .join("settings.toml")
                .to_string_lossy()
                .to_string(),
        ),
        lock_path: lock_path.to_string_lossy().to_string(),
        main_origin: "http://127.0.0.1:9000".to_string(),
        main_port: 9000,
        settings_origin: String::new(),
        settings_port: None,
        effective: None,
    }
}

pub fn runtime_settings(
    base: &Path,
    root: &Path,
    code: &str,
    location: InstanceLocation,
    lock_path: PathBuf,
) -> Arc<RuntimeSettings> {
    let cli = Cli::try_parse_from(["mirador"]).unwrap();
    let effective = EffectiveSettings::from_cli(&cli, root);
    let snapshot = RuntimeSnapshot {
        startup: effective.clone(),
        effective,
        running: RunningState {
            roots: RootSet::single_default(root.to_path_buf()),
            main_port: 0,
        },
        listening_tls: false,
        default_root: None,
    };
    Arc::new(RuntimeSettings {
        snapshot: Arc::new(Mutex::new(snapshot)),
        csrf: "test-csrf".to_string(),
        settings_sessions: Arc::new(Mutex::new(HashMap::new())),
        restart: Arc::new(tokio::sync::Notify::new()),
        instance: Arc::new(RuntimeContext::new(
            base.to_path_buf(),
            RootSet::single_default(root.to_path_buf()),
            code.to_string(),
            lock_path,
            location,
        )),
        save_lock: Arc::new(tokio::sync::Mutex::new(())),
    })
}
