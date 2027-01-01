//! Startup-failure cleanup for on-demand settings processes.
//!
//! A settings process generates `settings-link.toml`, publishes its origin in
//! the runtime record and then writes the ready file before serving. When the
//! ready-file write fails (for example the ready path is blocked by a
//! directory, so the child exits before serving), every artifact published
//! before the failure must be rolled back: the link, the runtime
//! `settings_origin`/`settings_port` (which makes `instances` report
//! `settings_started: false`), ready/stop files, the atomic `.toml.tmp` temp
//! file and the process lock.

use std::path::{Path, PathBuf};

use clap::Parser;
use mirador::test_support::cli::Cli;
use mirador::test_support::instance::{self, RuntimeRecord};
use mirador::test_support::roots::RootSet;
use mirador::test_support::server::{
    GLOBAL_SETTINGS_CODE, run_global_settings_process, run_settings_process,
};
use mirador::test_support::settings::EffectiveSettings;

fn runtime_record(
    code: &str,
    unit: &str,
    base: &Path,
    root: &Path,
    instance_dir: &Path,
) -> RuntimeRecord {
    let cli = Cli::try_parse_from(["mirador"]).expect("built-in CLI defaults must parse");
    RuntimeRecord {
        code: code.to_string(),
        profile: Some(unit.to_string()),
        pid: 4242,
        started_unix: 1,
        version: "test".to_string(),
        roots: RootSet::single_default(root.to_path_buf()),
        default_root: None,
        config_id: Some(unit.to_string()),
        config_dir: Some(instance_dir.to_string_lossy().to_string()),
        settings_path: Some(
            instance_dir
                .join("settings.toml")
                .to_string_lossy()
                .to_string(),
        ),
        lock_path: base
            .join("run")
            .join("locks")
            .join(format!("{code}.lock"))
            .to_string_lossy()
            .to_string(),
        main_origin: "http://127.0.0.1:1".to_string(),
        main_port: 1,
        // Simulate a previous settings origin; the failed startup must clear it.
        settings_origin: "http://127.0.0.1:9".to_string(),
        settings_port: Some(9),
        effective: Some(EffectiveSettings::from_cli(&cli, root)),
    }
}

#[tokio::test]
async fn run_unit_settings_ready_failure_cleans_every_startup_artifact() {
    let dir = tempfile::tempdir().unwrap();
    let base_buf = std::fs::canonicalize(dir.path()).unwrap();
    let base = base_buf.as_path();
    let root = base.join("root");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("doc.md"), "# ready cleanup\n").unwrap();
    let unit = "readyfail";
    let code = "abcdefgh";
    let instance_dir = base.join("instances").join(unit);
    std::fs::create_dir_all(&instance_dir).unwrap();
    let run_dir = base.join("run");
    std::fs::create_dir_all(run_dir.join("locks")).unwrap();
    let record = runtime_record(code, unit, base, &root, &instance_dir);
    let record_path = run_dir.join(format!("{code}.toml"));
    std::fs::write(&record_path, toml::to_string(&record).unwrap()).unwrap();
    let cli = Cli::try_parse_from(["mirador"]).expect("built-in CLI defaults must parse");
    let effective = EffectiveSettings::from_cli(&cli, &root);
    mirador::test_support::settings::save_stored_to(
        &instance_dir.join("settings.toml"),
        &effective.to_stored(),
    )
    .unwrap();
    // The unit is live while the settings process starts, so the failed startup
    // must clear the settings origin it published.
    let lock_file = mirador::test_support::fsutil::open_lock(Path::new(&record.lock_path)).unwrap();
    mirador::test_support::fsutil::acquire_lock(
        &lock_file,
        mirador::test_support::fsutil::LockMode::Immediate,
    )
    .unwrap();

    // A directory at the ready path makes the atomic publish fail after link
    // generation and origin publication, matching an early child exit.
    let key = instance::settings_unit_key(unit);
    let ready_file = run_dir.join(format!("{key}.settings.ready"));
    std::fs::create_dir_all(&ready_file).unwrap();
    let error = run_settings_process(
        base.to_path_buf(),
        unit.to_string(),
        ready_file.clone(),
        "127.0.0.1".to_string(),
    )
    .await
    .expect_err("blocked ready path must fail startup");
    assert!(
        error.to_string().contains("无法写入设置就绪文件"),
        "{error}"
    );

    let link_path = instance_dir.join("settings-link.toml");
    assert!(!link_path.exists(), "stale settings link left behind");
    assert!(
        !ready_file.with_extension("toml.tmp").exists(),
        "ready temp file left behind"
    );
    assert!(ready_file.is_dir(), "the blocking directory is untouched");
    assert!(!instance::settings_stop_path(base, &key).exists());
    assert!(!instance::settings_process_lock_path(base, &key).exists());
    let text = std::fs::read_to_string(&record_path).unwrap();
    let updated: RuntimeRecord = toml::from_str(&text).unwrap();
    assert_eq!(
        updated.settings_origin, "",
        "instances must not report settings_started after a failed startup"
    );
    assert_eq!(updated.settings_port, None);
    drop(lock_file);
}

#[tokio::test]
async fn global_settings_ready_failure_cleans_link_and_ready_temp() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let run_dir = base.join("run");
    std::fs::create_dir_all(&run_dir).unwrap();
    let ready_file = run_dir.join(format!("{GLOBAL_SETTINGS_CODE}.settings.ready"));
    std::fs::create_dir_all(&ready_file).unwrap();
    let error = run_global_settings_process(
        base.to_path_buf(),
        ready_file.clone(),
        "127.0.0.1".to_string(),
    )
    .await
    .expect_err("blocked ready path must fail startup");
    assert!(
        error.to_string().contains("无法写入设置就绪文件"),
        "{error}"
    );

    let link_path = PathBuf::from(base)
        .join("global-settings")
        .join("settings-link.toml");
    assert!(
        !link_path.exists(),
        "stale global settings link left behind"
    );
    assert!(
        !ready_file.with_extension("toml.tmp").exists(),
        "ready temp file left behind"
    );
    assert!(ready_file.is_dir(), "the blocking directory is untouched");
    assert!(!instance::settings_stop_path(base, GLOBAL_SETTINGS_CODE).exists());
    assert!(!instance::settings_process_lock_path(base, GLOBAL_SETTINGS_CODE).exists());
}

/// End-to-end child-process path (including `main.rs::write_ready_error`): a
/// blocked ready path must leave neither the runner's artifacts nor the atomic
/// temp file created by the error writer.
#[test]
fn settings_serve_child_ready_failure_leaves_no_ready_temp_or_stale_state() {
    let binary = env!("CARGO_BIN_EXE_mirador");
    let dir = tempfile::tempdir().unwrap();
    let base = std::fs::canonicalize(dir.path()).unwrap();
    let root = base.join("root");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("doc.md"), "# ready cleanup\n").unwrap();
    let unit = "readyfail";
    let code = "abcdefgh";
    let instance_dir = base.join("instances").join(unit);
    std::fs::create_dir_all(&instance_dir).unwrap();
    let run_dir = base.join("run");
    std::fs::create_dir_all(run_dir.join("locks")).unwrap();
    let record = runtime_record(code, unit, &base, &root, &instance_dir);
    let record_path = run_dir.join(format!("{code}.toml"));
    std::fs::write(&record_path, toml::to_string(&record).unwrap()).unwrap();
    let cli = Cli::try_parse_from(["mirador"]).expect("built-in CLI defaults must parse");
    let effective = EffectiveSettings::from_cli(&cli, &root);
    mirador::test_support::settings::save_stored_to(
        &instance_dir.join("settings.toml"),
        &effective.to_stored(),
    )
    .unwrap();
    // `read_runtime_record` requires the main instance lock to be held.
    let lock_path = run_dir.join("locks").join(format!("{code}.lock"));
    let lock_file = mirador::test_support::fsutil::open_lock(&lock_path).unwrap();
    mirador::test_support::fsutil::acquire_lock(
        &lock_file,
        mirador::test_support::fsutil::LockMode::Immediate,
    )
    .unwrap();
    let key = instance::settings_unit_key(unit);
    let ready_file = run_dir.join(format!("{key}.settings.ready"));
    std::fs::create_dir_all(&ready_file).unwrap();
    let output = std::process::Command::new(binary)
        .arg("__settings-serve")
        .arg(unit)
        .arg("--ready-file")
        .arg(&ready_file)
        .env("MIRADOR_CONFIG_DIR", &base)
        .output()
        .expect("spawn __settings-serve");
    assert!(
        !output.status.success(),
        "blocked ready path must make the child exit non-zero"
    );
    assert!(
        String::from_utf8_lossy(&output.stderr).contains("无法写入设置就绪文件"),
        "child stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(
        !instance_dir.join("settings-link.toml").exists(),
        "stale settings link left behind"
    );
    assert!(
        !ready_file.with_extension("toml.tmp").exists(),
        "error writer left the atomic ready temp file behind"
    );
    assert!(ready_file.is_dir(), "the blocking directory is untouched");
    let text = std::fs::read_to_string(&record_path).unwrap();
    let updated: RuntimeRecord = toml::from_str(&text).unwrap();
    assert_eq!(updated.settings_origin, "");
    assert_eq!(updated.settings_port, None);
    assert!(!instance::settings_stop_path(&base, &key).exists());
    assert!(!instance::settings_process_lock_path(&base, &key).exists());
    drop(lock_file);
}

#[test]
fn global_settings_serve_child_ready_failure_leaves_no_ready_temp_or_link() {
    let binary = env!("CARGO_BIN_EXE_mirador");
    let dir = tempfile::tempdir().unwrap();
    let base = std::fs::canonicalize(dir.path()).unwrap();
    let run_dir = base.join("run");
    std::fs::create_dir_all(&run_dir).unwrap();
    let ready_file = run_dir.join(format!("{GLOBAL_SETTINGS_CODE}.settings.ready"));
    std::fs::create_dir_all(&ready_file).unwrap();
    let output = std::process::Command::new(binary)
        .arg("__settings-serve-global")
        .arg("--ready-file")
        .arg(&ready_file)
        .env("MIRADOR_CONFIG_DIR", &base)
        .output()
        .expect("spawn __settings-serve-global");
    assert!(
        !output.status.success(),
        "blocked ready path must make the global child exit non-zero"
    );
    assert!(
        !base
            .join("global-settings")
            .join("settings-link.toml")
            .exists(),
        "stale global settings link left behind"
    );
    assert!(
        !ready_file.with_extension("toml.tmp").exists(),
        "error writer left the atomic ready temp file behind"
    );
    assert!(ready_file.is_dir(), "the blocking directory is untouched");
    assert!(!instance::settings_stop_path(&base, GLOBAL_SETTINGS_CODE).exists());
    assert!(!instance::settings_process_lock_path(&base, GLOBAL_SETTINGS_CODE).exists());
}
