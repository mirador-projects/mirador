#[cfg(not(windows))]
use super::probe::run_helper;
use super::*;
use std::collections::{BTreeMap, HashSet};
use std::io;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use clap::Parser;
use mirador::test_support::cli::Cli;
use mirador::test_support::fsutil::{
    self, AtomicFallback, LockMode, WriteError, WriteMode, atomic_temp_path, open_lock,
    publish_temp_file, retry_lock, write_atomic, write_file, write_private,
};
use mirador::test_support::limits::Limits;
use mirador::test_support::roots::RootMap;
use mirador::test_support::settings::{
    EffectiveSettings, SettingsWriteLock, StoredSettings, apply_stored, config_dir_from,
    effective_from_stored, explicit_flags, load_stored_checked, load_stored_from,
    plugins_path_display_in, prepare_config_dir_from, save_stored_to, save_stored_to_if_revision,
    settings_revision,
};

fn cli(args: &[&str]) -> Cli {
    Cli::try_parse_from(args).expect("valid cli args")
}

fn cli_owned(args: &[String]) -> Cli {
    Cli::try_parse_from(args).expect("valid cli args")
}

fn full_stored() -> StoredSettings {
    StoredSettings {
        host: Some("0.0.0.0".to_string()),
        port: Some(9100),
        plugins: BTreeMap::from([("format-prettier".to_string(), false)]),
        roots: Some(RootMap::single("default", "/stored/root")),
        max_preview: Some("7K".to_string()),
        export_max_bytes: Some("3M".to_string()),
        export_max_pages: Some(11),
        export_max_depth: Some(3),
        archive_max_bytes: Some("150M".to_string()),
        archive_max_extracted_bytes: Some("2G".to_string()),
        archive_max_entries: Some(1234),
        archive_max_entry_bytes: Some("50M".to_string()),
        archive_cache_bytes: Some("3G".to_string()),
        folder_zip_max_bytes: Some("128M".to_string()),
        format_max_output_bytes: Some("16M".to_string()),
        format_max_concurrency: Some(3),
        max_connections: Some(777),
        connection_read_timeout_secs: Some(21),
        archive_extract_concurrency: Some(6),
        search_concurrency: Some(5),
        package_concurrency: Some(3),
        task_queue_limit: Some(17),
        task_wait_timeout_secs: Some(12),
        archive_max_depth: Some(3),
        tls_cert: Some("/stored/cert.pem".to_string()),
        tls_key: Some("/stored/key.pem".to_string()),
        verbose: Some(true),
    }
}

#[test]
fn stored_defaults_for_missing_empty_unknown_and_invalid_files() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.toml");
    let missing = load_stored_from(&path);
    assert_eq!(
        toml::to_string_pretty(&missing).unwrap(),
        "",
        "an all-default StoredSettings serializes no keys"
    );
    assert!(missing.plugins.is_empty());

    std::fs::write(&path, "").unwrap();
    assert_eq!(
        toml::to_string_pretty(&load_stored_from(&path)).unwrap(),
        ""
    );

    std::fs::write(
        &path,
        "max_preview = \"9K\"\nsome_unknown = \"x\"\n[weird]\na = 1\n[plugins]\nformat-prettier = false\n",
    )
    .unwrap();
    let loaded = load_stored_from(&path);
    assert_eq!(loaded.max_preview.as_deref(), Some("9K"));
    assert_eq!(loaded.plugins.get("format-prettier"), Some(&false));
    assert!(loaded.port.is_none() && loaded.host.is_none() && loaded.roots.is_none());
    let reserialized = toml::to_string_pretty(&loaded).unwrap();
    assert!(!reserialized.contains("some_unknown"), "{reserialized}");
    assert!(!reserialized.contains("[weird]"), "{reserialized}");
    assert!(
        reserialized.contains("max_preview = \"9K\""),
        "{reserialized}"
    );

    // A single wrong field type only drops that field; other valid settings
    // in the same file survive.
    std::fs::write(&path, "max_preview = \"8K\"\narchive_max_depth = \"abc\"\n").unwrap();
    let mismatch = load_stored_from(&path);
    assert_eq!(mismatch.max_preview.as_deref(), Some("8K"));
    assert_eq!(mismatch.archive_max_depth, None);

    // Invalid entries inside [plugins] are skipped individually.
    std::fs::write(
        &path,
        "max_preview = \"6K\"\n[plugins]\nformat-prettier = false\nformat-prettier-java = \"oops\"\n",
    )
    .unwrap();
    let mixed_plugins = load_stored_from(&path);
    assert_eq!(mixed_plugins.max_preview.as_deref(), Some("6K"));
    assert_eq!(mixed_plugins.plugins.get("format-prettier"), Some(&false));
    assert_eq!(mixed_plugins.plugins.get("format-prettier-java"), None);

    // Malformed TOML and invalid UTF-8 fail the strict startup loader; the
    // tolerant reader used by the settings page still falls back to defaults.
    std::fs::write(&path, "not = [valid").unwrap();
    assert!(load_stored_checked(&path).is_err());
    assert_eq!(
        toml::to_string_pretty(&load_stored_from(&path)).unwrap(),
        ""
    );
    std::fs::write(&path, [0xff, 0x00, 0xfe]).unwrap();
    assert!(load_stored_checked(&path).is_err());
    assert_eq!(
        toml::to_string_pretty(&load_stored_from(&path)).unwrap(),
        ""
    );
}

#[test]
fn startup_writeback_shape_and_corrupt_backup() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.toml");
    let corrupt_bytes = b"host = \"broken\nsome_unknown = 1\n";
    std::fs::write(&path, corrupt_bytes).unwrap();
    assert_eq!(
        toml::to_string_pretty(&load_stored_from(&path)).unwrap(),
        "",
        "corrupt settings load as defaults"
    );

    let options = cli(&[
        "mirador",
        "--port",
        "9002",
        "--root",
        "/tmp/root",
        "--tls-cert",
        "/c.pem",
        "--tls-key",
        "/k.pem",
        "--archive-max-depth",
        "4",
    ]);
    let mut effective = EffectiveSettings::from_cli(&options, Path::new("/tmp/root"));
    let stored = effective.to_stored();
    save_stored_to(&path, &stored).unwrap();
    let backup = dir.path().join("settings.toml.bak");
    assert_eq!(
        std::fs::read(&backup).unwrap(),
        corrupt_bytes,
        "the damaged settings file is preserved byte-for-byte before overwrite"
    );
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(
        !text.contains("some_unknown") && !text.contains("broken"),
        "{text}"
    );
    let table: toml::Table = toml::from_str(&text).unwrap();
    for key in [
        "host",
        "port",
        "max_preview",
        "export_max_bytes",
        "export_max_pages",
        "export_max_depth",
        "archive_max_bytes",
        "archive_max_extracted_bytes",
        "archive_max_entries",
        "archive_max_entry_bytes",
        "archive_cache_bytes",
        "folder_zip_max_bytes",
        "format_max_output_bytes",
        "format_max_concurrency",
        "max_connections",
        "connection_read_timeout_secs",
        "archive_extract_concurrency",
        "search_concurrency",
        "package_concurrency",
        "task_queue_limit",
        "task_wait_timeout_secs",
        "archive_max_depth",
        "tls_cert",
        "tls_key",
        "verbose",
    ] {
        assert!(
            table.contains_key(key),
            "canonical settings missing {key}:\n{text}"
        );
    }
    assert!(
        !table.contains_key("plugins"),
        "empty plugin map must be omitted"
    );
    assert_eq!(table["archive_max_depth"].as_integer(), Some(4));
    let roots = table
        .get("roots")
        .and_then(toml::Value::as_table)
        .expect("settings must persist [roots]");
    assert_eq!(
        roots.get("default").and_then(toml::Value::as_str),
        Some("/tmp/root")
    );
    assert!(
        !table.contains_key("root"),
        "legacy root must not be written"
    );
    assert_eq!(table["tls_cert"].as_str(), Some("/c.pem"));
    assert!(
        text.rfind("verbose =").unwrap() < text.rfind("[plugins]").unwrap_or(usize::MAX),
        "scalar keys precede the optional plugin table:\n{text}"
    );

    // A later corruption never overwrites the earlier backup.
    let second_corrupt = b"port = \"not-a-number\"\n";
    std::fs::write(&path, second_corrupt).unwrap();
    let loaded = load_stored_from(&path);
    assert_eq!(loaded.port, None);
    save_stored_to(&path, &loaded).unwrap();
    assert_eq!(std::fs::read(&backup).unwrap(), corrupt_bytes);
    assert_eq!(
        std::fs::read(dir.path().join("settings.toml.bak.1")).unwrap(),
        second_corrupt
    );

    effective
        .plugins
        .insert("format-prettier".to_string(), false);
    let with_plugins = toml::to_string_pretty(&effective.to_stored()).unwrap();
    assert!(with_plugins.contains("[plugins]"), "{with_plugins}");
    assert!(
        with_plugins.contains("format-prettier = false"),
        "{with_plugins}"
    );

    let no_optional = EffectiveSettings::from_cli(&cli(&["mirador"]), Path::new("/tmp/root"));
    let text = toml::to_string_pretty(&no_optional.to_stored()).unwrap();
    assert!(!text.contains("html_port"), "{text}");
    assert!(
        !text.contains("tls_cert") && !text.contains("tls_key"),
        "{text}"
    );
    assert!(!text.contains("[plugins]"), "{text}");
}

#[test]
fn explicit_flags_recognize_space_equals_and_bool_forms() {
    let args = arg_list(&[
        "mirador",
        "run",
        "unit",
        "--host=0.0.0.0",
        "--port=9000",
        "--html-port",
        "9001",
        "--root=/tmp/root",
        "--safe",
        "--no-search",
        "--verbose",
        "--archive-max-depth=3",
        "--max-connections=42",
        "--connection-read-timeout=7",
        "--archive-extract-concurrency=2",
        "--search-concurrency=3",
        "--package-concurrency=4",
        "--task-queue-limit=5",
        "--task-wait-timeout=6",
        "--search-max-groups=7",
        "--tls-cert=/c.pem",
        "--tls-key",
        "/k.pem",
        "--trust",
        "--security-level=2",
        "--unknown-option=1",
    ]);
    let flags = explicit_flags(&args);
    for expected in [
        "host",
        "port",
        "root",
        "verbose",
        "archive_max_depth",
        "max_connections",
        "connection_read_timeout_secs",
        "archive_extract_concurrency",
        "search_concurrency",
        "package_concurrency",
        "task_queue_limit",
        "task_wait_timeout_secs",
        "tls_cert",
        "tls_key",
    ] {
        assert!(
            flags.contains(expected),
            "missing flag {expected}: {flags:?}"
        );
    }
    for absent in [
        "html_port",
        "safe",
        "trust",
        "untrusted",
        "security_level",
        "max_preview",
        "format_max_concurrency",
        "no_search",
        "search_max_groups",
    ] {
        assert!(!flags.contains(absent), "unexpected {absent}: {flags:?}");
    }
    // A value that looks like a flag is not parsed; only known flag names count.
    let odd = explicit_flags(&arg_list(&["mirador", "--root", "--port", "--port"]));
    assert!(odd.contains("root") && odd.contains("port"));
    assert!(
        !explicit_flags(&arg_list(&["mirador", "9000", "port"])).contains("port"),
        "bare words and values never become flags"
    );
    // There is no negating CLI flag for the boolean switches: a stored
    // `true` cannot be turned off from the command line.
    for absent in ["no_verbose", "tls_clear"] {
        assert!(!flags.contains(absent));
    }
}

#[test]
fn apply_stored_fills_only_unset_fields_and_explicit_flags_win() {
    let stored = full_stored();
    let mut target = cli(&["mirador"]);
    apply_stored(&mut target, &stored, &HashSet::new()).unwrap();
    assert_eq!(target.host, "0.0.0.0");
    assert_eq!(target.port, 9100);
    assert!(
        target.root.is_empty(),
        "stored roots are resolved separately, not copied into --root"
    );
    assert_eq!(target.max_preview, "7K");
    assert_eq!(target.export_max_bytes, "3M");
    assert_eq!(target.export_max_pages, 11);
    assert_eq!(target.export_max_depth, 3);
    assert_eq!(target.archive_max_bytes, "150M");
    assert_eq!(target.archive_max_extracted_bytes, "2G");
    assert_eq!(target.archive_max_entries, 1234);
    assert_eq!(target.archive_max_entry_bytes, "50M");
    assert_eq!(target.archive_cache_bytes, "3G");
    assert_eq!(target.folder_zip_max_bytes, "128M");
    assert_eq!(target.format_max_output_bytes, "16M");
    assert_eq!(target.format_max_concurrency, 3);
    assert_eq!(target.max_connections, 777);
    assert_eq!(target.connection_read_timeout_secs, 21);
    assert_eq!(target.archive_extract_concurrency, 6);
    assert_eq!(target.search_concurrency, 5);
    assert_eq!(target.package_concurrency, 3);
    assert_eq!(target.task_queue_limit, 17);
    assert_eq!(target.task_wait_timeout_secs, 12);
    assert_eq!(target.archive_max_depth, 3);
    assert_eq!(
        target.tls_cert.as_deref(),
        Some(Path::new("/stored/cert.pem"))
    );
    assert_eq!(
        target.tls_key.as_deref(),
        Some(Path::new("/stored/key.pem"))
    );
    assert!(target.verbose);

    let args = arg_list(&[
        "mirador",
        "--host=127.0.0.1",
        "--port=9123",
        "--root",
        "/tmp/explicit",
        "--max-preview",
        "3K",
        "--archive-max-depth=4",
        "--search-concurrency=9",
        "--verbose",
        "--tls-cert",
        "/explicit/cert.pem",
    ]);
    let mut explicit_target = cli_owned(&args);
    let explicit = explicit_flags(&args);
    apply_stored(&mut explicit_target, &stored, &explicit).unwrap();
    assert_eq!(explicit_target.host, "127.0.0.1");
    assert_eq!(explicit_target.port, 9123);
    assert_eq!(explicit_target.root, vec!["/tmp/explicit".to_string()]);
    assert_eq!(explicit_target.max_preview, "3K");
    assert_eq!(explicit_target.archive_max_depth, 4);
    assert_eq!(explicit_target.search_concurrency, 9);
    assert!(explicit_target.verbose);
    assert_eq!(
        explicit_target.tls_cert.as_deref(),
        Some(Path::new("/explicit/cert.pem"))
    );
    // Not explicit: stored values still fill in, including mixed TLS.
    assert_eq!(
        explicit_target.tls_key.as_deref(),
        Some(Path::new("/stored/key.pem"))
    );
    assert_eq!(explicit_target.export_max_pages, 11);
    assert_eq!(explicit_target.max_connections, 777);
    assert_eq!(explicit_target.task_queue_limit, 17);

    // Stored false never overrides an explicit switch, and stored true cannot
    // be negated because no flag exists for that direction.
    let mut false_stored = StoredSettings {
        verbose: Some(false),
        ..Default::default()
    };
    let mut explicit_bool = cli(&["mirador", "--verbose"]);
    apply_stored(
        &mut explicit_bool,
        &false_stored,
        &explicit_flags(&arg_list(&["mirador", "--verbose"])),
    )
    .unwrap();
    assert!(explicit_bool.verbose);
    false_stored.verbose = Some(true);
    let mut no_flag = cli(&["mirador"]);
    apply_stored(&mut no_flag, &false_stored, &HashSet::new()).unwrap();
    assert!(
        no_flag.verbose,
        "stored true stays on without any CLI switch"
    );
}

#[test]
fn stored_archive_max_depth_outside_range_is_ignored() {
    for invalid in [0u32, 6, 99, u32::MAX] {
        let stored = StoredSettings {
            archive_max_depth: Some(invalid),
            ..Default::default()
        };
        let mut target = cli(&["mirador"]);
        apply_stored(&mut target, &stored, &HashSet::new()).unwrap();
        assert_eq!(target.archive_max_depth, 2, "depth {invalid}");
    }
    for valid in 1..=5u32 {
        let stored = StoredSettings {
            archive_max_depth: Some(valid),
            ..Default::default()
        };
        let mut target = cli(&["mirador"]);
        apply_stored(&mut target, &stored, &HashSet::new()).unwrap();
        assert_eq!(target.archive_max_depth, valid);
    }
    let stored = StoredSettings {
        archive_max_depth: Some(3),
        ..Default::default()
    };
    let args = arg_list(&["mirador", "--archive-max-depth=4"]);
    let mut target = cli_owned(&args);
    apply_stored(&mut target, &stored, &explicit_flags(&args)).unwrap();
    assert_eq!(target.archive_max_depth, 4);
}

#[test]
fn tls_fields_mix_stored_and_explicit_sources() {
    let stored = full_stored();

    let mut cert_only = cli(&["mirador", "--tls-cert", "/explicit/cert.pem"]);
    apply_stored(
        &mut cert_only,
        &stored,
        &explicit_flags(&arg_list(&["mirador", "--tls-cert", "/explicit/cert.pem"])),
    )
    .unwrap();
    assert_eq!(
        cert_only.tls_cert.as_deref(),
        Some(Path::new("/explicit/cert.pem"))
    );
    assert_eq!(
        cert_only.tls_key.as_deref(),
        Some(Path::new("/stored/key.pem")),
        "stored key completes an explicit certificate"
    );
    assert!(cert_only.tls_files().unwrap().is_some());

    let mut key_only = cli(&["mirador", "--tls-key", "/explicit/key.pem"]);
    apply_stored(
        &mut key_only,
        &stored,
        &explicit_flags(&arg_list(&["mirador", "--tls-key", "/explicit/key.pem"])),
    )
    .unwrap();
    assert_eq!(
        key_only.tls_cert.as_deref(),
        Some(Path::new("/stored/cert.pem"))
    );
    assert_eq!(
        key_only.tls_key.as_deref(),
        Some(Path::new("/explicit/key.pem"))
    );

    let cert_only_stored = StoredSettings {
        tls_cert: Some("/stored/cert.pem".to_string()),
        ..Default::default()
    };
    let mut missing_key = cli(&["mirador"]);
    apply_stored(&mut missing_key, &cert_only_stored, &HashSet::new()).unwrap();
    let error = missing_key.tls_files().unwrap_err().to_string();
    assert!(
        error.contains("--tls-cert") && error.contains("--tls-key"),
        "{error}"
    );
    let key_args = arg_list(&["mirador", "--tls-key", "/explicit/key.pem"]);
    let mut completed = cli_owned(&key_args);
    apply_stored(
        &mut completed,
        &cert_only_stored,
        &explicit_flags(&key_args),
    )
    .unwrap();
    let (cert, key) = completed.tls_files().unwrap().unwrap();
    assert_eq!(cert, Path::new("/stored/cert.pem"));
    assert_eq!(key, Path::new("/explicit/key.pem"));

    // Both explicit win over both stored.
    let both_args = arg_list(&[
        "mirador",
        "--tls-cert",
        "/explicit/cert.pem",
        "--tls-key",
        "/explicit/key.pem",
    ]);
    let mut both = cli_owned(&both_args);
    apply_stored(&mut both, &stored, &explicit_flags(&both_args)).unwrap();
    assert_eq!(
        both.tls_files().unwrap().unwrap(),
        (
            Path::new("/explicit/cert.pem"),
            Path::new("/explicit/key.pem")
        )
    );
}

#[test]
fn apply_stored_validates_merged_sizes_and_limits() {
    for stored in [
        StoredSettings {
            max_preview: Some("not-a-size".to_string()),
            ..Default::default()
        },
        StoredSettings {
            export_max_bytes: Some("nope".to_string()),
            ..Default::default()
        },
        StoredSettings {
            archive_max_bytes: Some("0".to_string()),
            ..Default::default()
        },
        StoredSettings {
            max_connections: Some(0),
            ..Default::default()
        },
        StoredSettings {
            port: Some(0),
            ..Default::default()
        },
    ] {
        let mut target = cli(&["mirador"]);
        let error = apply_stored(&mut target, &stored, &HashSet::new())
            .expect_err("invalid merged stored values must fail during apply_stored");
        assert!(!error.to_string().is_empty());
    }
}

#[test]
fn apply_stored_clears_tls_with_explicit_empty_cli_values() {
    let stored = full_stored();
    let args = arg_list(&["mirador", "--tls-cert", "", "--tls-key", ""]);
    let mut cleared = cli_owned(&args);
    apply_stored(&mut cleared, &stored, &explicit_flags(&args)).unwrap();
    assert!(cleared.tls_cert.is_none());
    assert!(cleared.tls_key.is_none());
    assert!(cleared.tls_files().unwrap().is_none());

    // Clearing only one side leaves the stored other side and therefore fails
    // the pair check instead of silently clearing or reusing a stale pair.
    let cert_only_args = arg_list(&["mirador", "--tls-cert", ""]);
    let mut cert_cleared = cli_owned(&cert_only_args);
    apply_stored(&mut cert_cleared, &stored, &explicit_flags(&cert_only_args)).unwrap();
    assert!(cert_cleared.tls_cert.is_none());
    assert_eq!(
        cert_cleared.tls_key.as_deref(),
        Some(Path::new("/stored/key.pem"))
    );
    let error = cert_cleared.tls_files().unwrap_err().to_string();
    assert!(
        error.contains("--tls-cert") && error.contains("--tls-key"),
        "{error}"
    );
}

#[test]
fn stored_limits_validate_defaults_and_reject_invalid_values() {
    assert_eq!(
        StoredSettings::default().limits().unwrap(),
        Limits::default()
    );
    let valid = StoredSettings {
        archive_max_bytes: Some("150M".to_string()),
        archive_max_extracted_bytes: Some("2G".to_string()),
        archive_max_entries: Some(1234),
        archive_max_entry_bytes: Some("50M".to_string()),
        archive_cache_bytes: Some("3G".to_string()),
        folder_zip_max_bytes: Some("128M".to_string()),
        format_max_output_bytes: Some("16M".to_string()),
        format_max_concurrency: Some(3),
        max_connections: Some(777),
        connection_read_timeout_secs: Some(21),
        archive_extract_concurrency: Some(6),
        search_concurrency: Some(5),
        package_concurrency: Some(3),
        task_queue_limit: Some(0),
        task_wait_timeout_secs: Some(u32::MAX),
        ..Default::default()
    };
    let limits = valid.limits().unwrap();
    assert_eq!(limits.archive.max_bytes, 150 * 1024 * 1024);
    assert_eq!(limits.archive.max_entries, 1234);
    assert_eq!(limits.folder_zip.max_bytes, 128 * 1024 * 1024);
    assert_eq!(limits.format.max_output_bytes, 16 * 1024 * 1024);
    assert_eq!(limits.format.max_concurrency, 3);
    assert_eq!(limits.traffic.connections.max_connections, 777);
    assert_eq!(limits.traffic.connections.read_timeout_secs, 21);
    assert_eq!(limits.traffic.tasks.archive_extract_concurrency, 6);
    assert_eq!(limits.traffic.tasks.search_concurrency, 5);
    assert_eq!(limits.traffic.tasks.package_concurrency, 3);
    assert_eq!(limits.traffic.tasks.queue_limit, 0);
    assert_eq!(limits.traffic.tasks.wait_timeout_secs, u32::MAX);

    let cases: [(StoredSettings, &str); 9] = [
        (
            StoredSettings {
                archive_max_bytes: Some("0".to_string()),
                ..Default::default()
            },
            "压缩包最大体积上限必须大于 0",
        ),
        (
            StoredSettings {
                archive_max_entries: Some(0),
                ..Default::default()
            },
            "压缩包最多条目数必须大于 0",
        ),
        (
            StoredSettings {
                format_max_concurrency: Some(17),
                ..Default::default()
            },
            "格式化并发数不能超过 16",
        ),
        (
            StoredSettings {
                archive_max_bytes: Some("abc".to_string()),
                ..Default::default()
            },
            "无效的 --archive-max-bytes",
        ),
        (
            StoredSettings {
                max_connections: Some(0),
                ..Default::default()
            },
            "最大连接数必须是 1–4294967295 的整数",
        ),
        (
            StoredSettings {
                connection_read_timeout_secs: Some(0),
                ..Default::default()
            },
            "连接读超时必须是 1–4294967295 的整数（秒）",
        ),
        (
            StoredSettings {
                archive_extract_concurrency: Some(0),
                ..Default::default()
            },
            "压缩包解压并发必须是 1–4294967295 的整数",
        ),
        (
            StoredSettings {
                search_concurrency: Some(0),
                ..Default::default()
            },
            "搜索并发必须是 1–4294967295 的整数",
        ),
        (
            StoredSettings {
                package_concurrency: Some(0),
                ..Default::default()
            },
            "打包与离线导出并发必须是 1–4294967295 的整数",
        ),
    ];
    for (stored, expected) in cases {
        let error = stored.limits().unwrap_err();
        assert!(error.contains(expected), "{expected}: {error}");
    }
    let cli = cli(&["mirador", "--archive-max-bytes", "150M"]);
    let effective = EffectiveSettings::from_cli(&cli, Path::new("/tmp"));
    let limits = effective.limits().unwrap();
    assert_eq!(limits.archive.max_bytes, 150 * 1024 * 1024);
}

#[test]
fn effective_from_stored_overlays_without_range_filtering() {
    let mut defaults = EffectiveSettings::from_cli(&cli(&["mirador"]), Path::new("/default/root"));
    defaults
        .plugins
        .insert("format-prettier-java".to_string(), false);
    let stored = StoredSettings {
        port: Some(9),
        max_preview: Some("1K".to_string()),
        roots: Some(RootMap::single("default", "/stored/root")),
        archive_max_depth: Some(9),
        plugins: BTreeMap::from([("format-prettier".to_string(), false)]),
        ..Default::default()
    };
    let effective = effective_from_stored(&stored, &defaults);
    assert_eq!(effective.port, 9);
    assert_eq!(effective.max_preview, "1K");
    assert_eq!(
        effective.roots.primary_path(),
        Some(Path::new("/stored/root"))
    );
    assert_eq!(
        effective.archive_max_depth, 9,
        "the settings-page overlay does not range-filter stored depth (unlike apply_stored)"
    );
    assert_eq!(effective.plugins.len(), 1);
    assert_eq!(effective.plugins.get("format-prettier"), Some(&false));
    assert_eq!(effective.host, "127.0.0.1");
    assert_eq!(effective.export_max_pages, 200);

    let empty = effective_from_stored(&StoredSettings::default(), &defaults);
    assert_eq!(empty.roots.primary_path(), Some(Path::new("/default/root")));
    assert_eq!(empty.roots.entries()[0].name.as_str(), "default");
    assert_eq!(
        empty.plugins.get("format-prettier-java"),
        Some(&false),
        "an absent stored map keeps the defaults"
    );
    assert_eq!(empty.archive_max_depth, 2);
}

#[test]
fn revision_distinguishes_missing_empty_unreadable_and_raw_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.toml");
    assert_eq!(settings_revision(&path), MISSING_REVISION);
    assert_eq!(settings_revision(dir.path()), UNREADABLE_REVISION);

    std::fs::write(&path, "").unwrap();
    assert_eq!(settings_revision(&path), EMPTY_SHA256);
    assert_ne!(
        settings_revision(&path),
        MISSING_REVISION,
        "an empty file is not the same state as a missing file"
    );

    let text = "max_preview = \"20M\"\n# comment\n";
    std::fs::write(&path, text).unwrap();
    assert_eq!(settings_revision(&path), sha256_text(text));
    let canonical = "max_preview = \"20M\"\n";
    std::fs::write(&path, canonical).unwrap();
    let canonical_rev = settings_revision(&path);
    assert_eq!(canonical_rev, sha256_text(canonical));
    assert_ne!(
        canonical_rev,
        sha256_text(text),
        "raw bytes include comments"
    );

    std::fs::write(&path, [0xff, 0x00, 0xfe]).unwrap();
    assert_eq!(settings_revision(&path), sha256_bytes(&[0xff, 0x00, 0xfe]));
}

#[test]
fn save_round_trips_with_private_permissions_and_cleans_temp() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.toml");
    let stored = StoredSettings {
        port: Some(9123),
        max_preview: Some("7K".to_string()),
        ..Default::default()
    };
    save_stored_to(&path, &stored).unwrap();
    assert_eq!(load_stored_from(&path).port, Some(9123));
    assert_eq!(load_stored_from(&path).max_preview.as_deref(), Some("7K"));
    assert_eq!(
        std::fs::read_to_string(&path).unwrap(),
        toml::to_string_pretty(&stored).unwrap()
    );
    assert!(
        path.with_extension("toml.lock").exists(),
        "settings.toml.lock stays"
    );
    assert!(
        !atomic_temp_path(&path).exists(),
        "temp file is removed after rename"
    );
    #[cfg(unix)]
    assert_eq!(
        file_mode(&path),
        0o600,
        "settings.toml is written with private permissions (0600)"
    );

    // An existing file with looser permissions is tightened on the next save.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
    }
    let next = StoredSettings {
        port: Some(9124),
        ..Default::default()
    };
    save_stored_to(&path, &next).unwrap();
    assert_eq!(load_stored_from(&path).port, Some(9124));
    #[cfg(unix)]
    assert_eq!(
        file_mode(&path),
        0o600,
        "saving tightens an existing settings.toml to 0600"
    );
    assert!(!atomic_temp_path(&path).exists());

    // The lock is released when the save returns: a second save succeeds
    // and the lock file remains on disk.
    save_stored_to(&path, &next).unwrap();
    assert!(path.with_extension("toml.lock").exists());
}

#[test]
fn save_reports_failures_for_unusable_paths() {
    let dir = tempfile::tempdir().unwrap();
    let blocker = dir.path().join("blocker");
    std::fs::write(&blocker, "file").unwrap();
    let error = save_stored_to(&blocker.join("settings.toml"), &StoredSettings::default())
        .unwrap_err()
        .to_string();
    assert!(error.contains("无法创建实例配置目录"), "{error}");

    let lock_dir_target = dir.path().join("locked.toml");
    std::fs::create_dir_all(lock_dir_target.with_extension("toml.lock")).unwrap();
    let error = save_stored_to(&lock_dir_target, &StoredSettings::default())
        .unwrap_err()
        .to_string();
    assert!(error.contains("无法打开配置写锁"), "{error}");

    let target_dir = dir.path().join("settings.toml");
    std::fs::create_dir(&target_dir).unwrap();
    let error = save_stored_to(&target_dir, &StoredSettings::default())
        .unwrap_err()
        .to_string();
    assert!(error.contains("无法写入"), "{error}");
    assert!(target_dir.is_dir(), "a directory target is not replaced");
    assert!(
        atomic_temp_path(&target_dir).exists(),
        "a failed fallback leaves the temp file behind for inspection"
    );
}

#[test]
fn save_if_revision_accepts_current_and_rejects_stale_or_missing() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.toml");
    let first = StoredSettings {
        max_preview: Some("30M".to_string()),
        ..Default::default()
    };
    let missing_revision = settings_revision(&path);
    assert_eq!(missing_revision, MISSING_REVISION);
    // Creating an empty file changes the state from missing to the empty-byte
    // hash, so the stale "missing" token is rejected instead of overwriting it.
    std::fs::write(&path, "").unwrap();
    let conflict = save_stored_to_if_revision(&path, &first, Some(&missing_revision))
        .unwrap_err()
        .to_string();
    assert!(conflict.contains("配置已被其他实例修改"), "{conflict}");
    std::fs::remove_file(&path).unwrap();
    save_stored_to_if_revision(&path, &first, Some(&missing_revision)).unwrap();
    assert_eq!(load_stored_from(&path).max_preview.as_deref(), Some("30M"));

    let stale = settings_revision(&path);
    let newer = StoredSettings {
        max_preview: Some("40M".to_string()),
        ..Default::default()
    };
    save_stored_to_if_revision(&path, &newer, Some(&stale)).unwrap();
    assert_eq!(load_stored_from(&path).max_preview.as_deref(), Some("40M"));

    let latest = StoredSettings {
        max_preview: Some("50M".to_string()),
        ..Default::default()
    };
    let error = save_stored_to_if_revision(&path, &latest, Some(&stale))
        .unwrap_err()
        .to_string();
    assert!(error.contains("配置已被其他实例修改"), "{error}");
    assert_eq!(
        load_stored_from(&path).max_preview.as_deref(),
        Some("40M"),
        "stale save does not write"
    );
    // None skips the revision check and overwrites.
    save_stored_to_if_revision(&path, &latest, None).unwrap();
    assert_eq!(load_stored_from(&path).max_preview.as_deref(), Some("50M"));
}

#[test]
fn write_lock_blocks_concurrent_saves_and_times_out() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.toml");
    let lock_path = path.with_extension("toml.lock");
    let lock = SettingsWriteLock::acquire(&path).unwrap();
    assert!(lock_path.exists());
    let (started_tx, started_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel();
    let saved_path = path.clone();
    let worker = thread::spawn(move || {
        started_tx.send(()).unwrap();
        let result = save_stored_to(
            &saved_path,
            &StoredSettings {
                port: Some(9200),
                ..Default::default()
            },
        );
        done_tx
            .send(result.map_err(|error| error.to_string()))
            .unwrap();
    });
    started_rx.recv().unwrap();
    assert!(
        done_rx.recv_timeout(Duration::from_millis(120)).is_err(),
        "a second save must wait while the write lock is held"
    );
    drop(lock);
    done_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("save proceeds after unlock")
        .expect("save succeeds");
    worker.join().unwrap();
    assert_eq!(load_stored_from(&path).port, Some(9200));
    assert!(lock_path.exists(), "lock file is not removed after release");

    // Retry budget: 400 attempts x 5ms, then WouldBlock surfaces as a
    // timeout error through SettingsWriteLock.
    let held = open_lock(&lock_path).unwrap();
    fsutil::acquire_lock(&held, LockMode::Immediate).unwrap();
    let started = Instant::now();
    let error = SettingsWriteLock::acquire(&path)
        .err()
        .expect("lock is held")
        .to_string();
    assert!(error.contains("等待设置文件写锁超时"), "{error}");
    assert!(
        started.elapsed() >= Duration::from_millis(1500),
        "retry budget elapsed"
    );
    drop(held);
    SettingsWriteLock::acquire(&path).expect("lock available after holder exits");
}

#[test]
fn concurrent_if_revision_saves_allow_exactly_one_writer() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.toml");
    save_stored_to(
        &path,
        &StoredSettings {
            max_preview: Some("10M".to_string()),
            ..Default::default()
        },
    )
    .unwrap();
    let base_revision = settings_revision(&path);
    let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
    let mut handles = Vec::new();
    for value in ["20M", "30M"] {
        let path = path.clone();
        let revision = base_revision.clone();
        let barrier = barrier.clone();
        handles.push(thread::spawn(move || {
            barrier.wait();
            save_stored_to_if_revision(
                &path,
                &StoredSettings {
                    max_preview: Some(value.to_string()),
                    ..Default::default()
                },
                Some(&revision),
            )
            .map_err(|error| error.to_string())
        }));
    }
    let results: Vec<Result<(), String>> = handles
        .into_iter()
        .map(|handle| handle.join().unwrap())
        .collect();
    let successes = results.iter().filter(|result| result.is_ok()).count();
    let stale: Vec<&String> = results
        .iter()
        .filter_map(|result| result.as_ref().err())
        .collect();
    assert_eq!(successes, 1, "{results:?}");
    assert_eq!(stale.len(), 1, "{results:?}");
    assert!(stale[0].contains("配置已被其他实例修改"), "{}", stale[0]);
    let final_value = load_stored_from(&path).max_preview.unwrap();
    assert!(
        final_value == "20M" || final_value == "30M",
        "{final_value}"
    );
    assert_eq!(
        settings_revision(&path),
        sha256_text(&std::fs::read_to_string(&path).unwrap())
    );
}

#[test]
fn atomic_write_helpers_cover_temp_rename_and_fallback_failures() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(
        atomic_temp_path(Path::new("settings.toml")),
        PathBuf::from("settings.toml.tmp")
    );
    assert_eq!(
        atomic_temp_path(Path::new("settings")),
        PathBuf::from("settings.toml.tmp")
    );

    // rename succeeds: target replaced, temp removed, temp path cleaned.
    let target = dir.path().join("settings.toml");
    write_atomic(
        &target,
        b"new = true\n",
        WriteMode::Default,
        AtomicFallback::ReadTempOrEmpty,
    )
    .unwrap();
    assert_eq!(std::fs::read_to_string(&target).unwrap(), "new = true\n");
    assert!(!atomic_temp_path(&target).exists());

    // Private mode applies to newly created files; Default follows umask.
    let private = dir.path().join("private.toml");
    write_atomic(
        &private,
        b"x = 1\n",
        WriteMode::Private,
        AtomicFallback::Memory,
    )
    .unwrap();
    #[cfg(unix)]
    {
        assert_eq!(file_mode(&private), 0o600);
        write_file(&private, b"y = 2\n", WriteMode::Default).unwrap();
        assert_eq!(
            file_mode(&private),
            0o600,
            "write_file keeps an existing file's mode"
        );
    }
    let default = dir.path().join("default.toml");
    write_file(&default, b"z = 3\n", WriteMode::Default).unwrap();
    assert_eq!(file_mode(&default), default_file_mode(dir.path()));
    write_private(&dir.path().join("owner.toml"), b"secret = 1\n").unwrap();
    #[cfg(unix)]
    assert_eq!(file_mode(&dir.path().join("owner.toml")), 0o600);

    // Temp write failure: missing parent directory.
    let missing = dir.path().join("absent").join("settings.toml");
    let error = write_atomic(
        &missing,
        b"x",
        WriteMode::Default,
        AtomicFallback::ReadTempOrEmpty,
    )
    .unwrap_err();
    assert!(matches!(error, WriteError::Temp { .. }), "{error:?}");
    assert!(error.to_string().starts_with("无法写入 "), "{error}");
    assert!(!atomic_temp_path(&missing).exists());

    // Rename and fallback both fail when the target is a directory; the
    // temp file from the failed write stays behind.
    let blocking = dir.path().join("blocking.toml");
    std::fs::create_dir(&blocking).unwrap();
    let error = write_atomic(
        &blocking,
        b"payload = 1\n",
        WriteMode::Default,
        AtomicFallback::ReadTempOrEmpty,
    )
    .unwrap_err();
    assert!(matches!(error, WriteError::Target { .. }), "{error:?}");
    assert!(error.to_string().starts_with("无法写入 "), "{error}");
    assert!(atomic_temp_path(&blocking).exists());

    // publish_temp_file: rename or read-back fallback, ReadTemp on missing temp.
    let staged = dir.path().join("plugins.toml.tmp");
    std::fs::write(&staged, "plugins = {}\n").unwrap();
    let published = dir.path().join("plugins.toml");
    publish_temp_file(&staged, &published).unwrap();
    assert_eq!(
        std::fs::read_to_string(&published).unwrap(),
        "plugins = {}\n"
    );
    assert!(!staged.exists());
    let missing_temp = dir.path().join("missing.toml.tmp");
    let error = publish_temp_file(&missing_temp, &published).unwrap_err();
    assert!(matches!(error, WriteError::ReadTemp { .. }), "{error:?}");
    assert!(
        error.to_message().starts_with("无法读取 "),
        "{}",
        error.to_message()
    );
    assert_eq!(
        std::fs::read_to_string(&published).unwrap(),
        "plugins = {}\n"
    );

    // Lock modes: Immediate reports busy, Retry times out quickly with a
    // tiny budget, Blocking waits for the holder, retry_lock acquires after release.
    let lock_path = dir.path().join("sample.lock");
    let held = open_lock(&lock_path).unwrap();
    fsutil::acquire_lock(&held, LockMode::Immediate).unwrap();
    assert!(lock_path.exists());
    let contender = open_lock(&lock_path).unwrap();
    let busy = fsutil::acquire_lock(&contender, LockMode::Immediate).unwrap_err();
    assert_eq!(busy.kind(), io::ErrorKind::WouldBlock);
    let started = Instant::now();
    let retry = retry_lock(&contender, 4, Duration::from_millis(1)).unwrap_err();
    assert_eq!(retry.kind(), io::ErrorKind::WouldBlock);
    assert!(started.elapsed() < Duration::from_secs(1));
    assert_eq!(fsutil::LOCK_RETRIES, 400);
    assert_eq!(fsutil::LOCK_RETRY_DELAY, Duration::from_millis(5));

    let (held_tx, held_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let holder = thread::spawn(move || {
        held_tx.send(()).unwrap();
        release_rx.recv().unwrap();
        drop(held);
    });
    held_rx.recv().unwrap();
    let (done_tx, done_rx) = mpsc::channel();
    let blocking_path = lock_path.clone();
    let waiter = thread::spawn(move || {
        let file = open_lock(&blocking_path).unwrap();
        fsutil::acquire_lock(&file, LockMode::Blocking).unwrap();
        done_tx.send(()).unwrap();
        file
    });
    assert!(
        done_rx.recv_timeout(Duration::from_millis(100)).is_err(),
        "Blocking waits while the holder is alive"
    );
    release_tx.send(()).unwrap();
    done_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("Blocking acquires after release");
    let acquired = waiter.join().unwrap();
    drop(acquired);
    holder.join().unwrap();
    drop(contender);

    let (holder_tx, holder_ready_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let lock_for_release = lock_path.clone();
    let releaser = thread::spawn(move || {
        let file = open_lock(&lock_for_release).unwrap();
        fsutil::acquire_lock(&file, LockMode::Immediate).unwrap();
        holder_tx.send(()).unwrap();
        release_rx.recv().unwrap();
        drop(file);
    });
    holder_ready_rx.recv().unwrap();
    let (acquired_tx, acquired_rx) = mpsc::channel();
    let retry_path = lock_path.clone();
    let retrier = thread::spawn(move || {
        let file = open_lock(&retry_path).unwrap();
        retry_lock(&file, 400, Duration::from_millis(2)).unwrap();
        acquired_tx.send(()).unwrap();
        file
    });
    assert!(
        acquired_rx.recv_timeout(Duration::from_millis(20)).is_err(),
        "retry waits for the holder"
    );
    release_tx.send(()).unwrap();
    acquired_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("retry_lock acquires after release");
    let retried = retrier.join().unwrap();
    drop(retried);
    releaser.join().unwrap();
    assert!(
        lock_path.exists(),
        "lock files are never unlinked on unlock"
    );
}

#[test]
fn config_dir_env_canonicalizes_symlinked_directory() {
    // Existing directory reached through a symlink: both config_dir_from and
    // prepare_config_dir_from return the canonical target, and the displayed
    // plugins path is based on that target.
    let parent = tempfile::tempdir().unwrap();
    let real = parent.path().join("real-config");
    std::fs::create_dir_all(&real).unwrap();
    #[cfg(unix)]
    let link = {
        let link = parent.path().join("link-config");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        link
    };
    #[cfg(not(unix))]
    let link = real.clone();
    let real_canonical = std::fs::canonicalize(&real).unwrap();
    assert_eq!(
        config_dir_from(Some(link.as_os_str())).expect("config dir"),
        real_canonical,
        "an existing symlinked config dir resolves to its canonical target"
    );
    let prepared = prepare_config_dir_from(Some(link.as_os_str())).expect("prepared config dir");
    assert_eq!(prepared, real_canonical);
    assert!(prepared.is_dir(), "the prepared config dir exists");
    assert_eq!(
        plugins_path_display_in(Some(&real_canonical)),
        real_canonical.join("plugins.toml").display().to_string()
    );
}

#[test]
fn config_dir_env_creates_missing_nested_directories() {
    // Missing nested directory: config_dir_from canonicalizes the deepest
    // existing ancestor and keeps the missing tail, so display paths are
    // canonical even before prepare creates the directory.
    let nested_parent = tempfile::tempdir().unwrap();
    let nested = nested_parent.path().join("a").join("b").join("config");
    let canonical_nested = std::fs::canonicalize(nested_parent.path())
        .unwrap()
        .join("a")
        .join("b")
        .join("config");
    assert!(!nested.exists());
    assert_eq!(
        config_dir_from(Some(nested.as_os_str())).expect("config dir"),
        canonical_nested,
        "missing tail follows the canonical existing ancestor"
    );
    let prepared = prepare_config_dir_from(Some(nested.as_os_str())).expect("prepared config dir");
    assert!(prepared.is_dir(), "the nested config dir was created");
    assert_eq!(prepared, std::fs::canonicalize(&nested).unwrap());
    assert_eq!(
        config_dir_from(Some(nested.as_os_str())).expect("config dir"),
        prepared
    );

    // A missing leaf below a symlinked parent resolves the parent before
    // creation, so display paths never keep the symlink spelling.
    #[cfg(unix)]
    {
        let real_parent = tempfile::tempdir().unwrap();
        let real_parent_canonical = std::fs::canonicalize(real_parent.path()).unwrap();
        let alias_parent = real_parent.path().join("alias");
        std::os::unix::fs::symlink(&real_parent_canonical, &alias_parent).unwrap();
        let leaf = alias_parent.join("new-config");
        let expected = real_parent_canonical.join("new-config");
        assert_eq!(
            config_dir_from(Some(leaf.as_os_str())).expect("config dir"),
            expected,
            "the existing symlinked parent is canonical while the leaf stays missing"
        );
        assert!(!leaf.exists());
    }
}

#[cfg(not(windows))]
#[test]
fn config_dir_env_blank_falls_back_to_project_dirs() {
    // Empty/whitespace MIRADOR_CONFIG_DIR falls back to ProjectDirs under HOME.
    // ProjectDirs reads process-global HOME/XDG platform state, so this is the
    // only remaining child-process helper in SET-01. Windows ProjectDirs uses
    // the OS known-folder API, not HOME/XDG, so this check only runs on Unix
    // where the env override isolates the location.
    let home = tempfile::tempdir().unwrap();
    run_helper!(
        "config::isolated_env",
        "helper_project_dirs_fallback",
        "MIRADOR_CONFIG_DIR" => "   ",
        "HOME" => home.path(),
        "XDG_CONFIG_HOME" => home.path().join("xdg"),
    );
}
