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
//!
//! Every test below creates its own temporary config directory and drives the
//! explicit-directory APIs (`prepare_plugin_config_update_in`,
//! `update_plugin_config_in`, `load_plugin_config_in`,
//! `plugin_config_revision_in`), so nothing depends on the process-global
//! `MIRADOR_CONFIG_DIR` or launches a helper child binary.

use super::*;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use mirador::test_support::fsutil::atomic_temp_path;
use mirador::test_support::plugin::{
    PluginConfigError, load_plugin_config_in, plugin_config_revision_in,
    prepare_plugin_config_update_in, update_plugin_config_in,
};

#[test]
fn staged_plugins_update_writes_private_atomic_config_and_keeps_trust_untouched() {
    let parent = tempfile::tempdir().unwrap();
    let config_dir = parent.path().join("config");
    std::fs::create_dir_all(&config_dir).unwrap();
    let path = config_dir.join("plugins.toml");
    let trust_path = config_dir.join("trust.toml");
    let old_trust = "[roots.\"/old/root\"]\ntrusted = true\nsecurity_level = 2\n";
    std::fs::write(&trust_path, old_trust).unwrap();
    assert!(!path.exists());
    assert_eq!(plugin_config_revision_in(&config_dir), MISSING_REVISION);

    let prepared = prepare_plugin_config_update_in(&config_dir, MISSING_REVISION, |config| {
        config
            .formatter_paths
            .insert("biome".to_string(), "//opt/biome".to_string());
        config.format_max_upload_bytes = "64M".to_string();
        Ok(())
    })
    .unwrap();
    assert!(
        !path.exists(),
        "prepare stages the update without making it visible"
    );
    assert_eq!(plugin_config_revision_in(&config_dir), MISSING_REVISION);

    prepared.commit().unwrap();
    assert!(
        config_dir.join("plugins.lock").exists(),
        "plugins.lock is kept after a successful commit"
    );
    let text = std::fs::read_to_string(&path).unwrap();
    assert_eq!(plugin_config_revision_in(&config_dir), sha256_text(&text));
    assert!(text.contains("biome = \"//opt/biome\""), "{text}");
    assert!(text.contains("format_max_upload_bytes = \"64M\""), "{text}");
    assert!(
        text.starts_with("format_max_upload_bytes = \"64M\"\n")
            && text.contains("[formatter_paths]\nbiome = \"//opt/biome\"\n")
            && !text.contains("[plugins]"),
        "canonical plugins.toml shape has no legacy [plugins] table: {text}"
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
    let (loaded, diagnostics) = load_plugin_config_in(Some(&config_dir));
    assert!(diagnostics.is_empty(), "{diagnostics:?}");
    assert_eq!(
        loaded.formatter_paths.get("biome").map(String::as_str),
        Some("//opt/biome")
    );
    assert_eq!(loaded.format_max_upload_bytes, "64M");

    // The global form no longer has a Trust section, and saving must never
    // read or rewrite an old trust.toml left on disk.
    assert_eq!(std::fs::read_to_string(&trust_path).unwrap(), old_trust);
}

#[test]
fn prepare_holds_the_lock_and_rejects_concurrent_or_stale_writers() {
    let parent = tempfile::tempdir().unwrap();
    let config_dir = parent.path().join("config");
    std::fs::create_dir_all(&config_dir).unwrap();
    let path = config_dir.join("plugins.toml");
    let lock_path = config_dir.join("plugins.lock");

    let first = prepare_plugin_config_update_in(&config_dir, MISSING_REVISION, |config| {
        config
            .formatter_paths
            .insert("biome".to_string(), "//opt/biome".to_string());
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
    let contender_dir = config_dir.clone();
    let (result_tx, result_rx) = mpsc::channel();
    let contender = thread::spawn(move || {
        let result = prepare_plugin_config_update_in(&contender_dir, MISSING_REVISION, |config| {
            config
                .formatter_paths
                .insert("rustfmt".to_string(), "//opt/rustfmt".to_string());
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
    assert!(
        lock_path.exists(),
        "plugins.lock is kept after the staged commit finishes"
    );
    let text = std::fs::read_to_string(&path).unwrap();
    assert_eq!(plugin_config_revision_in(&config_dir), sha256_text(&text));
    let stale = result_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("contender finishes after commit")
        .unwrap_err();
    assert_eq!(stale, PluginConfigError::RevisionConflict);
    assert_eq!(
        stale.to_string(),
        "插件配置已被其他实例修改，请刷新设置页后重试"
    );
    contender.join().unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), text);

    // Dropping a prepared update releases the lock and leaves the file alone.
    let revision = plugin_config_revision_in(&config_dir);
    let dropped = prepare_plugin_config_update_in(&config_dir, &revision, |config| {
        config.formatter_paths.clear();
        Ok(())
    })
    .unwrap();
    drop(dropped);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
    assert_eq!(plugin_config_revision_in(&config_dir), revision);

    let next = prepare_plugin_config_update_in(&config_dir, &revision, |config| {
        config.formatter_paths.clear();
        config.format_max_upload_bytes = "128M".to_string();
        Ok(())
    })
    .unwrap();
    next.commit().unwrap();
    let (loaded, diagnostics) = load_plugin_config_in(Some(&config_dir));
    assert!(diagnostics.is_empty(), "{diagnostics:?}");
    assert!(loaded.formatter_paths.is_empty());
    assert_eq!(loaded.format_max_upload_bytes, "128M");
    let text = std::fs::read_to_string(&path).unwrap();

    // A stale direct update is rejected before staging; the current revision
    // is accepted. Appending a comment changes the raw-byte revision.
    let current = plugin_config_revision_in(&config_dir);
    let stale_direct = update_plugin_config_in(&config_dir, &revision, |config| {
        config.format_max_upload_bytes = "1M".to_string();
        Ok(())
    })
    .unwrap_err();
    assert_eq!(stale_direct, PluginConfigError::RevisionConflict);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
    assert_eq!(plugin_config_revision_in(&config_dir), current);
    let commented = format!("{text}\n# external edit\n");
    std::fs::write(&path, &commented).unwrap();
    assert_ne!(plugin_config_revision_in(&config_dir), current);
    assert_eq!(
        plugin_config_revision_in(&config_dir),
        sha256_text(&commented)
    );
    update_plugin_config_in(
        &config_dir,
        &plugin_config_revision_in(&config_dir),
        |config| {
            config.format_max_upload_bytes = "32M".to_string();
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(
        load_plugin_config_in(Some(&config_dir))
            .0
            .format_max_upload_bytes,
        "32M"
    );
    assert!(
        !atomic_temp_path(&path).exists(),
        "no temp file remains after a successful commit"
    );
}

#[test]
fn failed_plugins_write_leaves_the_existing_target_in_place() {
    let parent = tempfile::tempdir().unwrap();
    let config_dir = parent.path().join("config");
    std::fs::create_dir_all(&config_dir).unwrap();
    let path = config_dir.join("plugins.toml");
    let before = plugin_config_revision_in(&config_dir);
    assert_eq!(before, MISSING_REVISION);

    let prepared = prepare_plugin_config_update_in(&config_dir, &before, |config| {
        config
            .formatter_paths
            .insert("biome".to_string(), "//opt/biome".to_string());
        Ok(())
    })
    .unwrap();
    // A directory appears at the target between staging and the write. The
    // write fails, leaves the target untouched and keeps the temp file for the
    // global transaction rollback to clean up.
    std::fs::create_dir(&path).unwrap();
    let error = prepared.write().unwrap_err();
    assert!(error.to_string().contains("无法写入"), "{error}");
    drop(prepared);

    assert!(path.is_dir(), "a failed write must not replace the target");
    assert_eq!(
        plugin_config_revision_in(&config_dir),
        UNREADABLE_REVISION,
        "a directory target is unreadable, not the missing/empty token"
    );
    assert!(
        atomic_temp_path(&path).exists(),
        "failed rename leaves plugins.toml.tmp for the caller to clean"
    );
    let _ = std::fs::remove_file(atomic_temp_path(&path));

    // An unreadable existing target is rejected before any staging instead of
    // being treated as an empty/missing config that could be overwritten.
    let blocked = prepare_plugin_config_update_in(&config_dir, UNREADABLE_REVISION, |config| {
        config
            .formatter_paths
            .insert("rustfmt".to_string(), "//opt/rustfmt".to_string());
        Ok(())
    })
    .err()
    .expect("unreadable config must not be staged");
    assert!(
        blocked.to_string().contains("无法读取插件配置"),
        "{blocked}"
    );
}
