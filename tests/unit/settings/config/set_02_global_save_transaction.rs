//! SET-02 global settings save transaction and rollback.
//!
//! The global settings page commits `plugins.toml` and uploaded formatter
//! tools as one transaction. This module pins the library side of that
//! transaction: staged updates hold the plugins lock, check the raw-byte
//! revision, write atomically with private permissions and release cleanly on
//! drop. The HTTP-level plugins + uploads rollback (restoring the config
//! snapshot, cleaning the temp file and removing newly created tools) is
//! exercised against the real binary in `tests/integration/settings/config.mjs`
//! SET-02.

use super::*;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use mirador::fsutil::atomic_temp_path;
use mirador::plugin::{
    load_plugin_config, plugin_config_revision, prepare_plugin_config_update, update_plugin_config,
};

#[test]
fn staged_plugins_update_writes_private_atomic_config_and_keeps_trust_untouched() {
    let parent = tempfile::tempdir().unwrap();
    let config_dir = parent.path().join("config");
    std::fs::create_dir_all(&config_dir).unwrap();
    run_helper!(
        "helper_staged_plugins_update_commits",
        "MIRADOR_CONFIG_DIR" => std::fs::canonicalize(&config_dir).unwrap(),
    );
}

#[test]
fn prepare_holds_the_lock_and_rejects_concurrent_or_stale_writers() {
    let parent = tempfile::tempdir().unwrap();
    let config_dir = parent.path().join("config");
    std::fs::create_dir_all(&config_dir).unwrap();
    run_helper!(
        "helper_prepare_holds_lock_and_checks_revision",
        "MIRADOR_CONFIG_DIR" => std::fs::canonicalize(&config_dir).unwrap(),
    );
}

#[test]
fn failed_plugins_write_leaves_the_existing_target_in_place() {
    let parent = tempfile::tempdir().unwrap();
    let config_dir = parent.path().join("config");
    std::fs::create_dir_all(&config_dir).unwrap();
    run_helper!(
        "helper_failed_plugins_write_is_left_for_rollback",
        "MIRADOR_CONFIG_DIR" => std::fs::canonicalize(&config_dir).unwrap(),
    );
}

#[test]
#[ignore = "invoked by staged_plugins_update_writes_private_atomic_config_and_keeps_trust_untouched"]
fn helper_staged_plugins_update_commits() {
    let config_dir = helper_path("MIRADOR_CONFIG_DIR");
    let path = config_dir.join("plugins.toml");
    let trust_path = config_dir.join("trust.toml");
    let old_trust = "[roots.\"/old/root\"]\ntrusted = true\nsecurity_level = 2\n";
    std::fs::write(&trust_path, old_trust).unwrap();
    assert!(!path.exists());
    assert_eq!(plugin_config_revision(), EMPTY_SHA256);

    let prepared = prepare_plugin_config_update(EMPTY_SHA256, |config| {
        config
            .formatter_paths
            .insert("biome".to_string(), "/opt/biome".to_string());
        config.format_max_upload_bytes = "64M".to_string();
        config
            .overrides
            .insert("format-prettier".to_string(), false);
        Ok(())
    })
    .unwrap();
    assert!(
        !path.exists(),
        "prepare stages the update without making it visible"
    );
    assert_eq!(plugin_config_revision(), EMPTY_SHA256);

    prepared.commit().unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    assert_eq!(plugin_config_revision(), sha256_text(&text));
    assert!(text.contains("biome = \"/opt/biome\""), "{text}");
    assert!(text.contains("format_max_upload_bytes = \"64M\""), "{text}");
    assert!(
        text.contains("[plugins]") && text.contains("format-prettier = false"),
        "{text}"
    );
    #[cfg(unix)]
    assert_eq!(
        file_mode(&path),
        0o600,
        "plugins.toml is written with private permissions (0600)"
    );
    assert!(
        !atomic_temp_path(&path).exists(),
        "the staged temp file is renamed into place"
    );
    let (loaded, diagnostics) = load_plugin_config();
    assert!(diagnostics.is_empty(), "{diagnostics:?}");
    assert_eq!(
        loaded.formatter_paths.get("biome").map(String::as_str),
        Some("/opt/biome")
    );
    assert_eq!(loaded.format_max_upload_bytes, "64M");
    assert_eq!(loaded.overrides.get("format-prettier"), Some(&false));

    // The global form no longer has a Trust section, and saving must never
    // read or rewrite an old trust.toml left on disk.
    assert_eq!(std::fs::read_to_string(&trust_path).unwrap(), old_trust);
}

#[test]
#[ignore = "invoked by prepare_holds_the_lock_and_rejects_concurrent_or_stale_writers"]
fn helper_prepare_holds_lock_and_checks_revision() {
    let config_dir = helper_path("MIRADOR_CONFIG_DIR");
    let path = config_dir.join("plugins.toml");
    let lock_path = config_dir.join("plugins.lock");

    let first = prepare_plugin_config_update(EMPTY_SHA256, |config| {
        config
            .formatter_paths
            .insert("biome".to_string(), "/opt/biome".to_string());
        Ok(())
    })
    .unwrap();
    assert!(!path.exists(), "prepare must not write the config");
    assert!(
        lock_path.exists(),
        "plugins.lock is created for the transaction"
    );

    // A second prepare blocks on the plugins lock until the first commits,
    // then sees the new revision as stale.
    let (result_tx, result_rx) = mpsc::channel();
    let contender = thread::spawn(move || {
        let result = prepare_plugin_config_update(EMPTY_SHA256, |config| {
            config
                .formatter_paths
                .insert("rustfmt".to_string(), "/opt/rustfmt".to_string());
            Ok(())
        })
        .map(|_| ());
        result_tx.send(result).unwrap();
    });
    assert!(
        result_rx.recv_timeout(Duration::from_millis(150)).is_err(),
        "plugins.lock is held across prepare..commit"
    );
    first.commit().unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    assert_eq!(plugin_config_revision(), sha256_text(&text));
    let stale = result_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("contender finishes after commit")
        .unwrap_err();
    assert!(stale.contains("插件配置已被其他实例修改"), "{stale}");
    contender.join().unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), text);

    // Dropping a prepared update releases the lock and leaves the file alone.
    let revision = plugin_config_revision();
    let dropped = prepare_plugin_config_update(&revision, |config| {
        config.formatter_paths.clear();
        Ok(())
    })
    .unwrap();
    drop(dropped);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
    assert_eq!(plugin_config_revision(), revision);

    let next = prepare_plugin_config_update(&revision, |config| {
        config.formatter_paths.clear();
        config.format_max_upload_bytes = "128M".to_string();
        Ok(())
    })
    .unwrap();
    next.commit().unwrap();
    let (loaded, diagnostics) = load_plugin_config();
    assert!(diagnostics.is_empty(), "{diagnostics:?}");
    assert!(loaded.formatter_paths.is_empty());
    assert_eq!(loaded.format_max_upload_bytes, "128M");
    let text = std::fs::read_to_string(&path).unwrap();

    // A stale direct update is rejected before staging; the current revision
    // is accepted. Appending a comment changes the raw-byte revision.
    let current = plugin_config_revision();
    let stale_direct = update_plugin_config(&revision, |config| {
        config.format_max_upload_bytes = "1M".to_string();
        Ok(())
    })
    .unwrap_err();
    assert!(
        stale_direct.contains("插件配置已被其他实例修改"),
        "{stale_direct}"
    );
    assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
    assert_eq!(plugin_config_revision(), current);
    let commented = format!("{text}\n# external edit\n");
    std::fs::write(&path, &commented).unwrap();
    assert_ne!(plugin_config_revision(), current);
    assert_eq!(plugin_config_revision(), sha256_text(&commented));
    update_plugin_config(&plugin_config_revision(), |config| {
        config.format_max_upload_bytes = "32M".to_string();
        Ok(())
    })
    .unwrap();
    assert_eq!(load_plugin_config().0.format_max_upload_bytes, "32M");
    assert!(
        !atomic_temp_path(&path).exists(),
        "no temp file remains after a successful commit"
    );
}

#[test]
#[ignore = "invoked by failed_plugins_write_leaves_the_existing_target_in_place"]
fn helper_failed_plugins_write_is_left_for_rollback() {
    let config_dir = helper_path("MIRADOR_CONFIG_DIR");
    let path = config_dir.join("plugins.toml");
    std::fs::create_dir(&path).unwrap();
    let before = plugin_config_revision();
    assert_eq!(before, EMPTY_SHA256);

    let prepared = prepare_plugin_config_update(&before, |config| {
        config
            .formatter_paths
            .insert("biome".to_string(), "/opt/biome".to_string());
        Ok(())
    })
    .unwrap();
    let error = prepared.write().unwrap_err();
    assert!(error.contains("无法写入"), "{error}");
    drop(prepared);

    // The target is still the directory; the failed atomic write left its
    // temp file behind for the global transaction rollback to clean up.
    assert!(path.is_dir(), "a failed write must not replace the target");
    assert_eq!(plugin_config_revision(), before);
    assert!(
        atomic_temp_path(&path).exists(),
        "failed rename leaves plugins.toml.tmp for the caller to clean"
    );
    let _ = std::fs::remove_file(atomic_temp_path(&path));
}
