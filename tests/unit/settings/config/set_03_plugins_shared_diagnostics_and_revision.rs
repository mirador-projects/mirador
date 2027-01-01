//! SET-03 shared `plugins.toml` diagnostics and revision.
//!
//! Reading diagnostics, the supported-tool allowlist and staged updates all
//! live in `src/plugin/config.rs`. Every test below prepares its own temporary
//! config directory and calls the explicit-directory APIs
//! (`load_plugin_config_in`, `format_max_upload_limit_in`,
//! `plugin_config_revision_in`, `prepare_plugin_config_update_in`,
//! `update_plugin_config_in`) or builds a `PluginHost` from an explicit
//! `PluginHostEnv`, so nothing resolves `MIRADOR_CONFIG_DIR` from the process
//! environment or launches a helper child binary.

use super::*;
use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use mirador::test_support::limits::DEFAULT_FORMAT_MAX_UPLOAD_BYTES;
use mirador::test_support::plugin::{
    PluginConfigError, PluginHost, PluginHostEnv, format_max_upload_limit_in,
    is_supported_system_tool, load_plugin_config_in, plugin_config_revision_in,
    prepare_plugin_config_update_in, update_plugin_config_in,
};

const DEFAULT_UPLOAD_TEXT: &str = "256M";

#[test]
fn plugin_config_reads_diagnostics_and_allowlist() {
    let parent = tempfile::tempdir().unwrap();
    let config_dir = parent.path().join("config");
    std::fs::create_dir_all(&config_dir).unwrap();
    let path = config_dir.join("plugins.toml");

    let (config, diagnostics) = load_plugin_config_in(Some(&config_dir));
    assert!(config.formatter_paths.is_empty());
    assert_eq!(config.format_max_upload_bytes, DEFAULT_UPLOAD_TEXT);
    assert!(diagnostics.is_empty());
    assert_eq!(
        format_max_upload_limit_in(Some(&config_dir)),
        DEFAULT_FORMAT_MAX_UPLOAD_BYTES
    );
    assert_eq!(plugin_config_revision_in(&config_dir), MISSING_REVISION);

    for supported in [
        "biome",
        "rustfmt",
        "gofmt",
        "ruff",
        "clang-format",
        "shfmt",
        "fish_indent",
        "stylua",
        "tombi",
    ] {
        assert!(is_supported_system_tool(supported), "{supported}");
    }
    for unsupported in ["black", "prettier", "biome-json", ""] {
        assert!(!is_supported_system_tool(unsupported), "{unsupported}");
    }
    let commands = PluginHost::formatter_tool_commands();
    assert_eq!(commands.len(), 9, "{commands:?}");
    assert_eq!(commands[0], ("biome", "Web/JSON/文档/配置 · Biome"));
    assert_eq!(
        commands
            .iter()
            .filter(|(command, _)| *command == "biome")
            .count(),
        1
    );
    assert!(commands.iter().all(|(_, label)| !label.is_empty()));

    let valid = "format_max_upload_bytes = \" 16M \"\n[plugins]\nformat-prettier = false\nformat-prettier-java = true\n[formatter_paths]\nbiome = \" //opt/biome \"\nblack = \"/opt/black\"\nrustfmt = \"   \"\n[extra]\nignored = 1\n";
    std::fs::write(&path, valid).unwrap();
    let (config, diagnostics) = load_plugin_config_in(Some(&config_dir));
    assert_eq!(
        config.formatter_paths,
        std::collections::BTreeMap::from([("biome".to_string(), "//opt/biome".to_string())])
    );
    assert_eq!(config.format_max_upload_bytes, "16M");
    assert_eq!(
        diagnostics,
        vec!["未知的格式化器路径配置: black".to_string()]
    );
    assert_eq!(
        format_max_upload_limit_in(Some(&config_dir)),
        16 * 1024 * 1024
    );
    assert_eq!(plugin_config_revision_in(&config_dir), sha256_text(valid));

    // The legacy shared `[plugins]` table is ignored silently even when its
    // values are not booleans: the dead table must not invalidate the rest of
    // the shared config or produce a diagnostic.
    let legacy_invalid = "format_max_upload_bytes = \"32M\"\n[plugins]\nformat-prettier = \"off\"\nformat-prettier-java = [1, 2]\n";
    std::fs::write(&path, legacy_invalid).unwrap();
    let (config, diagnostics) = load_plugin_config_in(Some(&config_dir));
    assert_eq!(config.format_max_upload_bytes, "32M");
    assert!(config.formatter_paths.is_empty());
    assert!(diagnostics.is_empty(), "{diagnostics:?}");

    std::fs::write(&path, "format_max_upload_bytes = \"abc\"\n").unwrap();
    let (config, diagnostics) = load_plugin_config_in(Some(&config_dir));
    assert_eq!(config.format_max_upload_bytes, DEFAULT_UPLOAD_TEXT);
    assert_eq!(
        diagnostics,
        vec!["无效的 格式化器上传上限: abc，已使用默认值"]
    );
    assert_eq!(
        format_max_upload_limit_in(Some(&config_dir)),
        DEFAULT_FORMAT_MAX_UPLOAD_BYTES
    );

    std::fs::write(&path, "format_max_upload_bytes = \"0\"\n").unwrap();
    let (config, diagnostics) = load_plugin_config_in(Some(&config_dir));
    assert_eq!(config.format_max_upload_bytes, DEFAULT_UPLOAD_TEXT);
    assert_eq!(
        diagnostics,
        vec!["格式化器上传上限必须大于 0，已使用默认值"]
    );
    assert_eq!(
        format_max_upload_limit_in(Some(&config_dir)),
        DEFAULT_FORMAT_MAX_UPLOAD_BYTES
    );

    let relative = "[formatter_paths]\nbiome = \"relative/biome\"\n";
    std::fs::write(&path, relative).unwrap();
    let (config, diagnostics) = load_plugin_config_in(Some(&config_dir));
    assert!(
        config.formatter_paths.is_empty(),
        "load rejects relative formatter paths instead of passing them to the host"
    );
    assert_eq!(
        diagnostics,
        vec!["无效的格式化器路径配置: biome（必须是服务器上的绝对路径）".to_string()]
    );

    // The server platform decides which absolute-path spelling is valid; the
    // metadata manifest carries the same platform for the client rule.
    let foreign = if cfg!(windows) {
        "[formatter_paths]\nbiome = \"/opt/biome\"\n"
    } else {
        "[formatter_paths]\nbiome = \"C:\\\\biome.exe\"\n"
    };
    std::fs::write(&path, foreign).unwrap();
    let (config, diagnostics) = load_plugin_config_in(Some(&config_dir));
    assert!(config.formatter_paths.is_empty(), "{diagnostics:?}");
    assert_eq!(diagnostics.len(), 1, "{diagnostics:?}");
    assert!(
        diagnostics[0].contains("必须是服务器上的绝对路径"),
        "{diagnostics:?}"
    );
    assert_eq!(
        mirador::test_support::settings::run_unit_metadata_json()["platform"],
        if cfg!(windows) { "windows" } else { "unix" }
    );

    let malformed = "plugins = [\n";
    std::fs::write(&path, malformed).unwrap();
    let (config, diagnostics) = load_plugin_config_in(Some(&config_dir));
    assert!(config.formatter_paths.is_empty());
    assert_eq!(diagnostics.len(), 1, "{diagnostics:?}");
    assert!(diagnostics[0].contains("解析失败"), "{diagnostics:?}");
    assert!(diagnostics[0].contains("plugins.toml"), "{diagnostics:?}");
    assert_eq!(
        plugin_config_revision_in(&config_dir),
        sha256_text(malformed),
        "malformed bytes are still hashed raw"
    );

    let non_utf8 = [0xffu8, 0xfe, b'\n'];
    std::fs::write(&path, non_utf8).unwrap();
    assert_eq!(
        plugin_config_revision_in(&config_dir),
        sha256_bytes(&non_utf8)
    );
    let (config, diagnostics) = load_plugin_config_in(Some(&config_dir));
    assert_eq!(config.format_max_upload_bytes, DEFAULT_UPLOAD_TEXT);
    assert_eq!(diagnostics.len(), 1);
    assert!(diagnostics[0].contains("无法读取"), "{diagnostics:?}");
    assert_eq!(
        format_max_upload_limit_in(Some(&config_dir)),
        DEFAULT_FORMAT_MAX_UPLOAD_BYTES
    );
}

#[test]
fn plugin_prepare_stages_under_lock_and_checks_revision() {
    let parent = tempfile::tempdir().unwrap();
    let config_dir = parent.path().join("config");
    std::fs::create_dir_all(&config_dir).unwrap();
    let path = config_dir.join("plugins.toml");

    // A first save without touching the upload cap serializes the documented
    // default ("256M") instead of omitting it.
    let defaults_dir = parent.path().join("defaults-config");
    std::fs::create_dir_all(&defaults_dir).unwrap();
    let defaults_prepared =
        prepare_plugin_config_update_in(&defaults_dir, MISSING_REVISION, |config| {
            config
                .formatter_paths
                .insert("biome".to_string(), "//opt/biome".to_string());
            Ok(())
        })
        .unwrap();
    defaults_prepared.commit().unwrap();
    assert!(
        defaults_dir.join("plugins.lock").exists(),
        "plugins.lock is kept after the default-cap commit"
    );
    let defaults_saved = std::fs::read_to_string(defaults_dir.join("plugins.toml")).unwrap();
    assert!(
        defaults_saved.contains("format_max_upload_bytes = \"256M\""),
        "{defaults_saved}"
    );
    assert!(
        !defaults_saved.contains("[plugins]"),
        "canonical plugins.toml never writes the legacy [plugins] table: {defaults_saved}"
    );

    let prepared = prepare_plugin_config_update_in(&config_dir, MISSING_REVISION, |config| {
        config
            .formatter_paths
            .insert("biome".to_string(), "//opt/biome".to_string());
        config.format_max_upload_bytes = "8M".to_string();
        Ok(())
    })
    .unwrap();
    assert!(!path.exists(), "prepare only stages the update in memory");
    assert_eq!(plugin_config_revision_in(&config_dir), MISSING_REVISION);
    drop(prepared);
    assert!(!path.exists(), "dropping a prepared update writes nothing");

    let prepared = prepare_plugin_config_update_in(&config_dir, MISSING_REVISION, |config| {
        config
            .formatter_paths
            .insert("biome".to_string(), "//opt/biome".to_string());
        config.format_max_upload_bytes = "8M".to_string();
        Ok(())
    })
    .unwrap();
    let contender_dir = config_dir.clone();
    let stale_closure_ran = Arc::new(AtomicBool::new(false));
    let stale_closure_flag = stale_closure_ran.clone();
    let (result_tx, result_rx) = mpsc::channel();
    let contender = thread::spawn(move || {
        let result = prepare_plugin_config_update_in(&contender_dir, MISSING_REVISION, |config| {
            stale_closure_flag.store(true, Ordering::SeqCst);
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
    prepared.commit().unwrap();
    assert!(
        config_dir.join("plugins.lock").exists(),
        "plugins.lock is kept after a successful commit"
    );
    let text = std::fs::read_to_string(&path).unwrap();
    let parsed: toml::Value = toml::from_str(&text).unwrap();
    assert_eq!(parsed["format_max_upload_bytes"].as_str(), Some("8M"));
    assert!(
        parsed.get("plugins").is_none(),
        "canonical write shape never includes the legacy [plugins] table: {text}"
    );
    assert_eq!(
        parsed["formatter_paths"]["biome"].as_str(),
        Some("//opt/biome")
    );
    assert_eq!(plugin_config_revision_in(&config_dir), sha256_text(&text));
    #[cfg(unix)]
    assert_eq!(file_mode(&path), 0o600, "plugins.toml is private (0600)");
    assert!(!path.with_extension("toml.tmp").exists());
    let stale = result_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("contender finishes after commit")
        .unwrap_err();
    assert_eq!(stale, PluginConfigError::RevisionConflict);
    assert_eq!(
        stale.to_string(),
        "插件配置已被其他实例修改，请刷新设置页后重试"
    );
    assert!(
        !stale_closure_ran.load(Ordering::SeqCst),
        "a stale prepare must reject before running the update closure"
    );
    contender.join().unwrap();

    // A failing update releases the lock and leaves the file untouched.
    let revision = plugin_config_revision_in(&config_dir);
    let error =
        prepare_plugin_config_update_in(&config_dir, &revision, |_| Err("boom".to_string()))
            .err()
            .expect("update failure");
    assert_eq!(error, PluginConfigError::Other("boom".to_string()));
    assert_eq!(error.to_string(), "boom");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
    assert_eq!(plugin_config_revision_in(&config_dir), revision);

    // Updates ignore and drop the legacy [plugins] table, preserve existing
    // paths, drop unknown/empty paths, and rewrite the canonical shape.
    let seeded = "format_max_upload_bytes = \"32M\"\n[plugins]\nformat-prettier = false\nformat-prettier-java = true\n[formatter_paths]\nbiome = \"//opt/biome\"\nblack = \"/opt/black\"\nshfmt = \"  \"\n";
    std::fs::write(&path, seeded).unwrap();
    let revision = plugin_config_revision_in(&config_dir);
    update_plugin_config_in(&config_dir, &revision, |config| {
        config
            .formatter_paths
            .insert("rustfmt".to_string(), "//opt/rustfmt".to_string());
        Ok(())
    })
    .unwrap();
    let (config, diagnostics) = load_plugin_config_in(Some(&config_dir));
    assert_eq!(
        config.formatter_paths,
        std::collections::BTreeMap::from([
            ("biome".to_string(), "//opt/biome".to_string()),
            ("rustfmt".to_string(), "//opt/rustfmt".to_string()),
        ]),
        "unsupported and empty paths are dropped on rewrite"
    );
    assert_eq!(config.format_max_upload_bytes, "32M");
    assert!(diagnostics.is_empty(), "{diagnostics:?}");
    let rewritten = std::fs::read_to_string(&path).unwrap();
    assert!(
        !rewritten.contains("black") && !rewritten.contains("shfmt"),
        "{rewritten}"
    );
    assert!(
        !rewritten.contains("[plugins]") && !rewritten.contains("format-prettier"),
        "legacy [plugins] entries are ignored and dropped on rewrite: {rewritten}"
    );
    assert!(
        rewritten.starts_with("format_max_upload_bytes = \"32M\"\n"),
        "canonical write shape starts with the scalar upload cap: {rewritten}"
    );
    assert!(
        rewritten
            .contains("[formatter_paths]\nbiome = \"//opt/biome\"\nrustfmt = \"//opt/rustfmt\"\n"),
        "{rewritten}"
    );
    assert_eq!(
        plugin_config_revision_in(&config_dir),
        sha256_text(&rewritten)
    );
    let error = update_plugin_config_in(&config_dir, &revision, |_| Ok(())).unwrap_err();
    assert_eq!(error, PluginConfigError::RevisionConflict);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), rewritten);

    let revision = plugin_config_revision_in(&config_dir);
    update_plugin_config_in(&config_dir, &revision, |config| {
        config.format_max_upload_bytes = "1M".to_string();
        Ok(())
    })
    .unwrap();
    assert_eq!(format_max_upload_limit_in(Some(&config_dir)), 1024 * 1024);
    let revision = plugin_config_revision_in(&config_dir);
    update_plugin_config_in(&config_dir, &revision, |config| {
        config.formatter_paths.clear();
        Ok(())
    })
    .unwrap();
    let cleared = std::fs::read_to_string(&path).unwrap();
    assert!(!cleared.contains("[formatter_paths]"), "{cleared}");
    assert!(
        !cleared.contains("[plugins]") && cleared.contains("format_max_upload_bytes = \"1M\""),
        "{cleared}"
    );

    let commented = format!("{cleared}\n# external edit\n");
    std::fs::write(&path, &commented).unwrap();
    assert_eq!(
        plugin_config_revision_in(&config_dir),
        sha256_text(&commented)
    );
    let revision = plugin_config_revision_in(&config_dir);
    update_plugin_config_in(&config_dir, &revision, |_| Ok(())).unwrap();
    assert_eq!(
        plugin_config_revision_in(&config_dir),
        sha256_text(&std::fs::read_to_string(&path).unwrap())
    );
}

#[test]
fn plugin_host_consumes_passed_overrides_not_plugins_table() {
    let parent = tempfile::tempdir().unwrap();
    let config_dir = parent.path().join("config");
    let empty_path = parent.path().join("empty-path");
    let tool = parent.path().join("fake-biome");
    std::fs::create_dir_all(&config_dir).unwrap();
    std::fs::create_dir_all(&empty_path).unwrap();
    std::fs::write(&tool, "#!/bin/sh\ncat\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let tool = std::fs::canonicalize(&tool).unwrap_or(tool);

    let env = PluginHostEnv::default()
        .with_config_dir(&config_dir)
        .with_path_dirs([&empty_path]);
    let path = config_dir.join("plugins.toml");
    let tool_s = tool.to_string_lossy().to_string();
    std::fs::write(
        &path,
        format!(
            "[plugins]\nformat-prettier = false\n[formatter_paths]\nbiome = {}\n",
            toml::Value::String(tool_s.clone())
        ),
    )
    .unwrap();

    let host = PluginHost::load_with_env(&env, &BTreeMap::new());
    let find = |host: &PluginHost, id: &str| {
        host.records
            .iter()
            .find(|record| record.descriptor.id == id)
            .unwrap_or_else(|| panic!("missing plugin record {id}"))
            .clone()
    };
    let prettier = find(&host, "format-prettier");
    assert!(
        prettier.active,
        "plugins.toml [plugins] is not consumed by the host"
    );
    assert_eq!(
        prettier.status,
        mirador::test_support::plugin::PluginStatus::Active
    );
    let biome = find(&host, "format-system-biome");
    assert!(biome.active, "{:?}", biome.reason);
    assert_eq!(biome.effective_path.as_deref(), Some(tool.as_path()));
    assert_eq!(
        host.format_provider(Path::new("script.js"))
            .map(|provider| provider.plugin_id.as_str()),
        Some("format-system-biome")
    );
    assert!(
        host.diagnostics.is_empty(),
        "legacy shared [plugins] table is ignored silently: {:?}",
        host.diagnostics
    );

    let overridden = PluginHost::load_with_env(
        &env,
        &BTreeMap::from([("format-prettier".to_string(), false)]),
    );
    let disabled = overridden
        .records
        .iter()
        .find(|record| record.descriptor.id == "format-prettier")
        .unwrap();
    assert!(!disabled.active);
    assert_eq!(
        disabled.status,
        mirador::test_support::plugin::PluginStatus::Disabled
    );
    assert_eq!(disabled.reason.as_deref(), Some("插件配置中已关闭"));

    // Removing the path makes the next host load unable to find biome: the
    // file is read at process/host start, not per format request.
    std::fs::write(&path, "[plugins]\nformat-prettier = false\n").unwrap();
    let reloaded = PluginHost::load_with_env(&env, &BTreeMap::new());
    let biome = find(&reloaded, "format-system-biome");
    assert!(!biome.active);
    assert_eq!(
        biome.status,
        mirador::test_support::plugin::PluginStatus::Unavailable
    );
    assert!(
        biome
            .reason
            .as_deref()
            .unwrap_or_default()
            .contains("找不到可执行文件"),
        "{:?}",
        biome.reason
    );
    assert_eq!(
        reloaded
            .format_provider(Path::new("script.js"))
            .map(|provider| provider.plugin_id.as_str()),
        Some("format-prettier")
    );
    assert!(
        reloaded.diagnostics.is_empty(),
        "legacy shared [plugins] table is ignored silently: {:?}",
        reloaded.diagnostics
    );

    // Config diagnostics flow into the host diagnostics list.
    std::fs::write(
        &path,
        "format_max_upload_bytes = \"0\"\n[formatter_paths]\nblack = \"/opt/black\"\n",
    )
    .unwrap();
    let diagnosed = PluginHost::load_with_env(&env, &BTreeMap::new());
    assert!(
        diagnosed
            .diagnostics
            .contains(&"未知的格式化器路径配置: black".to_string()),
        "{:?}",
        diagnosed.diagnostics
    );
    assert!(
        diagnosed
            .diagnostics
            .contains(&"格式化器上传上限必须大于 0，已使用默认值".to_string()),
        "{:?}",
        diagnosed.diagnostics
    );
}

/// The global settings save maps stale revisions to HTTP 409 through the typed
/// `PluginConfigError::RevisionConflict` variant (never by matching message
/// text), so changing the user-facing copy cannot change the status code.
#[test]
fn revision_conflict_is_typed_and_status_mapping_does_not_read_copy() {
    let conflict = PluginConfigError::RevisionConflict;
    assert!(conflict.is_revision_conflict());
    assert_eq!(
        conflict.to_string(),
        "插件配置已被其他实例修改，请刷新设置页后重试"
    );

    // The same copy wrapped in a generic error must not be classified as a
    // revision conflict: handlers branch on the variant, not the text.
    let same_copy_other = PluginConfigError::Other(conflict.to_string());
    assert!(!same_copy_other.is_revision_conflict());
    assert_eq!(same_copy_other.to_string(), conflict.to_string());

    // A real stale prepare returns the typed variant and never runs the update
    // closure.
    let dir = tempfile::tempdir().unwrap();
    let closure_ran = Arc::new(AtomicBool::new(false));
    let flag = closure_ran.clone();
    let error = prepare_plugin_config_update_in(dir.path(), "stale-revision", |_| {
        flag.store(true, Ordering::SeqCst);
        Ok(())
    })
    .err()
    .expect("stale prepare must fail");
    assert_eq!(error, PluginConfigError::RevisionConflict);
    assert!(error.is_revision_conflict());
    assert!(!closure_ran.load(Ordering::SeqCst));
}
