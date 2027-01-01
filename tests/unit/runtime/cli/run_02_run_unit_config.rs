use std::collections::BTreeMap;
use std::path::Path;

#[cfg(unix)]
use mirador::test_support::instance::RuntimeContext;
use mirador::test_support::instance::{InstanceLocation, location_for_run_unit};
use mirador::test_support::roots::RootMap;
#[cfg(unix)]
use mirador::test_support::roots::RootSet;
use mirador::test_support::settings::{
    EffectiveSettings, StoredSettings, apply_stored, effective_from_stored, explicit_flags,
    load_stored_from, save_stored_to,
};

use super::support::{parse_cli, raw_args, touch};

fn sample_stored() -> StoredSettings {
    StoredSettings {
        host: Some("0.0.0.0".to_string()),
        port: Some(9100),
        plugins: BTreeMap::from([("format-prettier".to_string(), false)]),
        roots: Some(RootMap::single("default", "/stored/root")),
        max_preview: Some("1K".to_string()),
        export_max_bytes: Some("8M".to_string()),
        export_max_pages: Some(11),
        export_max_depth: Some(5),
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
        tls_cert: Some("/stored/tls/cert.pem".to_string()),
        tls_key: Some("/stored/tls/key.pem".to_string()),
        verbose: Some(true),
    }
}

#[test]
fn run_unit_names_trim_and_map_to_instances_directory() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let location = location_for_run_unit(base, "team-a").unwrap();
    assert_eq!(location.config_id, "team-a");
    assert_eq!(location.name, "team-a");
    assert_eq!(location.display_name(), "team-a");
    assert_eq!(location.config_dir, base.join("instances").join("team-a"));
    assert_eq!(
        location.settings_path(),
        location.config_dir.join("settings.toml")
    );
    assert_eq!(
        location.link_path(),
        location.config_dir.join("settings-link.toml")
    );
    assert_eq!(location.tls_dir(), location.config_dir.join("tls"));

    let trimmed = location_for_run_unit(base, "  team  ").unwrap();
    assert_eq!(trimmed.name, "team");
    assert_eq!(trimmed.config_dir, base.join("instances").join("team"));

    let sixty_four = "a".repeat(64);
    for valid in [
        "a",
        "A1-b_c.d",
        ".hidden",
        "a..b",
        "UPPER",
        "COM0",
        "COM10",
        "LPT0",
        "LPT10",
        sixty_four.as_str(),
    ] {
        assert!(
            location_for_run_unit(base, valid).is_ok(),
            "expected {valid:?} to be accepted"
        );
    }
    // Windows device names are reserved with any extension form.
    for reserved in [
        "CON.txt",
        "con.md",
        "Prn.tar.gz",
        "COM1.log",
        "LPT9.txt",
        "NUL",
    ] {
        let error = location_for_run_unit(base, reserved)
            .unwrap_err()
            .to_string();
        assert!(error.contains("不能使用系统保留名"), "{reserved}: {error}");
    }

    let empty = location_for_run_unit(base, "   ").unwrap_err().to_string();
    assert!(empty.contains("运行单元名不能为空"), "{empty}");
    let sixty_five = "a".repeat(65);
    for invalid in [
        "bad name",
        "bad/name",
        "bad\\name",
        "bad:name",
        "../escape",
        "/tmp/elsewhere",
        ".",
        "..",
        "team.",
        "团队",
        sixty_five.as_str(),
    ] {
        let error = location_for_run_unit(base, invalid)
            .unwrap_err()
            .to_string();
        assert!(error.contains("运行单元名只能包含"), "{invalid:?}: {error}");
    }
    for reserved in [
        "CON", "con", "Prn", "AUX", "nul", "COM1", "com9", "LPT1", "lpt9",
    ] {
        let error = location_for_run_unit(base, reserved)
            .unwrap_err()
            .to_string();
        assert!(
            error.contains("系统保留名") && error.contains(reserved),
            "{reserved:?}: {error}"
        );
    }
}

#[cfg(unix)]
#[test]
fn existing_run_unit_directory_is_canonicalized_and_runtime_context_exposes_paths() {
    let dir = tempfile::tempdir().unwrap();
    let real = dir.path().join("real-base");
    std::fs::create_dir_all(real.join("instances").join("team")).unwrap();
    let link = dir.path().join("link-base");
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let expected = std::fs::canonicalize(real.join("instances").join("team")).unwrap();
    let location = location_for_run_unit(&link, "team").unwrap();
    assert_eq!(location.config_dir, expected);

    let ctx = RuntimeContext::new(
        dir.path().to_path_buf(),
        RootSet::single_default(dir.path().to_path_buf()),
        "abcd2345".to_string(),
        dir.path().join("run/locks/abcd2345.lock"),
        location.clone(),
    );
    assert_eq!(ctx.base_dir, dir.path());
    assert_eq!(ctx.roots.primary_path(), Some(dir.path()));
    assert_eq!(ctx.code, "abcd2345");
    assert_eq!(ctx.unit_name(), "team");
    assert_eq!(ctx.config_id(), "team");
    assert_eq!(ctx.config_dir(), expected);
    assert_eq!(ctx.settings_path(), expected.join("settings.toml"));
    assert_eq!(ctx.tls_dir(), expected.join("tls"));
    assert_eq!(ctx.link_path(), expected.join("settings-link.toml"));
    assert_eq!(ctx.lock_path, dir.path().join("run/locks/abcd2345.lock"));
    assert_eq!(ctx.location().config_dir, expected);
}

#[test]
fn stored_settings_round_trip_saves_plugins_and_ignores_unknown_fields() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("instances/team/settings.toml");
    let stored = sample_stored();
    save_stored_to(&path, &stored).unwrap();
    assert!(!path.with_extension("toml.tmp").exists());
    let text = std::fs::read_to_string(&path).unwrap();
    for expected in [
        "host = \"0.0.0.0\"",
        "port = 9100",
        "[roots]",
        "default = \"/stored/root\"",
        "max_preview = \"1K\"",
        "export_max_pages = 11",
        "archive_max_depth = 3",
        "max_connections = 777",
        "task_wait_timeout_secs = 12",
        "tls_cert = \"/stored/tls/cert.pem\"",
        "verbose = true",
        "[plugins]",
    ] {
        assert!(text.contains(expected), "missing {expected} in {text}");
    }
    assert!(!text.contains("html_port"), "{text}");
    assert!(!text.contains("safe"), "{text}");
    let loaded = load_stored_from(&path);
    assert_eq!(loaded.host.as_deref(), Some("0.0.0.0"));
    assert_eq!(loaded.port, Some(9100));
    assert_eq!(
        loaded
            .roots
            .as_ref()
            .and_then(|roots| roots.entries().first())
            .map(|(name, path)| (name.as_str(), path.as_str())),
        Some(("default", "/stored/root"))
    );
    assert_eq!(loaded.max_preview.as_deref(), Some("1K"));
    assert_eq!(loaded.export_max_bytes.as_deref(), Some("8M"));
    assert_eq!(loaded.export_max_pages, Some(11));
    assert_eq!(loaded.export_max_depth, Some(5));
    assert_eq!(loaded.archive_max_entries, Some(1234));
    assert_eq!(loaded.folder_zip_max_bytes.as_deref(), Some("128M"));
    assert_eq!(loaded.format_max_output_bytes.as_deref(), Some("16M"));
    assert_eq!(loaded.format_max_concurrency, Some(3));
    assert_eq!(loaded.max_connections, Some(777));
    assert_eq!(loaded.connection_read_timeout_secs, Some(21));
    assert_eq!(loaded.archive_extract_concurrency, Some(6));
    assert_eq!(loaded.search_concurrency, Some(5));
    assert_eq!(loaded.package_concurrency, Some(3));
    assert_eq!(loaded.task_queue_limit, Some(17));
    assert_eq!(loaded.task_wait_timeout_secs, Some(12));
    assert_eq!(loaded.archive_max_depth, Some(3));
    assert_eq!(loaded.tls_cert.as_deref(), Some("/stored/tls/cert.pem"));
    assert_eq!(loaded.tls_key.as_deref(), Some("/stored/tls/key.pem"));
    assert_eq!(loaded.verbose, Some(true));
    assert_eq!(loaded.plugins.get("format-prettier"), Some(&false));

    // Unknown top-level keys are ignored on load and dropped on the next save.
    let with_unknown = format!("future_field = \"keep me\"\n{text}");
    std::fs::write(&path, &with_unknown).unwrap();
    let loaded = load_stored_from(&path);
    assert_eq!(loaded.port, Some(9100));
    assert_eq!(loaded.max_preview.as_deref(), Some("1K"));
    save_stored_to(&path, &loaded).unwrap();
    let rewritten = std::fs::read_to_string(&path).unwrap();
    assert!(!rewritten.contains("future_field"), "{rewritten}");
    assert!(rewritten.contains("port = 9100"));

    // Legacy keys from the removed trust/safe era are ignored on load and
    // dropped on the next save; the rest of the file still loads cleanly.
    std::fs::write(&path, "port = 9100\nsafe = true\nhtml_port = 9101\n").unwrap();
    let loaded = load_stored_from(&path);
    assert_eq!(loaded.port, Some(9100));
    assert_eq!(loaded.max_preview, None);
    save_stored_to(&path, &loaded).unwrap();
    let rewritten = std::fs::read_to_string(&path).unwrap();
    assert!(rewritten.contains("port = 9100"), "{rewritten}");
    assert!(!rewritten.contains("safe"), "{rewritten}");
    assert!(!rewritten.contains("html_port"), "{rewritten}");

    // Removed search settings from older versions are ignored on load and
    // dropped on the next save; the rest of the file still loads cleanly.
    std::fs::write(
        &path,
        "port = 9100\nsearch_scan_files = 1800\nsearch_scan_time_ms = 900\nsearch_max_groups = 25\nsearch_max_hits = 150\nsearch_hits_per_file = 4\nno_search = true\n",
    )
    .unwrap();
    let loaded = load_stored_from(&path);
    assert_eq!(loaded.port, Some(9100));
    save_stored_to(&path, &loaded).unwrap();
    let rewritten = std::fs::read_to_string(&path).unwrap();
    assert!(rewritten.contains("port = 9100"), "{rewritten}");
    for removed in [
        "search_scan_files",
        "search_scan_time_ms",
        "search_max_groups",
        "search_max_hits",
        "search_hits_per_file",
        "no_search",
    ] {
        assert!(
            !rewritten.contains(removed),
            "stored settings must drop removed {removed}: {rewritten}"
        );
    }

    // Malformed TOML and a missing file both fall back to defaults.
    std::fs::write(&path, "not = [valid\n").unwrap();
    let broken = load_stored_from(&path);
    assert_eq!(broken.port, None);
    assert!(broken.plugins.is_empty());
    let missing = load_stored_from(&dir.path().join("missing.toml"));
    assert_eq!(missing.max_preview, None);
    assert!(missing.plugins.is_empty());

    // A clean save releases its lock so a second save succeeds.
    save_stored_to(&path, &stored).unwrap();
    save_stored_to(&path, &stored).unwrap();
}

#[test]
fn apply_stored_fills_missing_flags_and_explicit_cli_wins() {
    let stored = sample_stored();

    let empty_args: Vec<String> = Vec::new();
    let mut cli = parse_cli(&[]);
    let explicit = explicit_flags(&empty_args);
    apply_stored(&mut cli, &stored, &explicit).unwrap();
    assert_eq!(cli.host, "0.0.0.0");
    assert_eq!(cli.port, 9100);
    assert!(
        cli.root.is_empty(),
        "stored roots are resolved separately, not copied into --root"
    );
    assert_eq!(cli.max_preview, "1K");
    assert_eq!(cli.export_max_bytes, "8M");
    assert_eq!(cli.export_max_pages, 11);
    assert_eq!(cli.export_max_depth, 5);
    assert_eq!(cli.archive_max_bytes, "150M");
    assert_eq!(cli.archive_max_extracted_bytes, "2G");
    assert_eq!(cli.archive_max_entries, 1234);
    assert_eq!(cli.archive_max_entry_bytes, "50M");
    assert_eq!(cli.archive_cache_bytes, "3G");
    assert_eq!(cli.folder_zip_max_bytes, "128M");
    assert_eq!(cli.format_max_output_bytes, "16M");
    assert_eq!(cli.format_max_concurrency, 3);
    assert_eq!(cli.max_connections, 777);
    assert_eq!(cli.connection_read_timeout_secs, 21);
    assert_eq!(cli.archive_extract_concurrency, 6);
    assert_eq!(cli.search_concurrency, 5);
    assert_eq!(cli.package_concurrency, 3);
    assert_eq!(cli.task_queue_limit, 17);
    assert_eq!(cli.task_wait_timeout_secs, 12);
    assert_eq!(cli.archive_max_depth, 3);
    assert_eq!(
        cli.tls_cert.as_deref(),
        Some(Path::new("/stored/tls/cert.pem"))
    );
    assert_eq!(
        cli.tls_key.as_deref(),
        Some(Path::new("/stored/tls/key.pem"))
    );
    assert!(cli.verbose);

    // A single `--flag=value` explicitly overrides only that field.
    let mut cli = parse_cli(&["--port=9200"]);
    let explicit = explicit_flags(&raw_args(&["--port=9200"]));
    apply_stored(&mut cli, &stored, &explicit).unwrap();
    assert_eq!(cli.port, 9200);
    assert_eq!(cli.host, "0.0.0.0");
    assert_eq!(cli.max_preview, "1K");

    // Every server option passed explicitly wins over the stored value.
    let args = [
        "--host",
        "10.0.0.1",
        "--port",
        "9300",
        "--root",
        "/cli/root",
        "--max-preview",
        "9K",
        "--export-max-bytes",
        "9M",
        "--export-max-pages",
        "21",
        "--export-max-depth",
        "22",
        "--archive-max-bytes",
        "160M",
        "--archive-max-extracted-bytes",
        "3G",
        "--archive-max-entries",
        "4321",
        "--archive-max-entry-bytes",
        "60M",
        "--archive-cache-bytes",
        "5G",
        "--folder-zip-max-bytes",
        "129M",
        "--format-max-output-bytes",
        "17M",
        "--format-max-concurrency",
        "4",
        "--archive-max-depth",
        "5",
        "--tls-cert",
        "/cli/tls/cert.pem",
        "--tls-key",
        "/cli/tls/key.pem",
        "--verbose",
    ];
    let mut cli = parse_cli(&args);
    let explicit = explicit_flags(&raw_args(&args));
    apply_stored(&mut cli, &stored, &explicit).unwrap();
    assert_eq!(cli.host, "10.0.0.1");
    assert_eq!(cli.port, 9300);
    assert_eq!(cli.root, vec!["/cli/root".to_string()]);
    assert_eq!(cli.max_preview, "9K");
    assert_eq!(cli.export_max_pages, 21);
    assert_eq!(cli.archive_max_bytes, "160M");
    assert_eq!(cli.folder_zip_max_bytes, "129M");
    assert_eq!(cli.format_max_concurrency, 4);
    assert_eq!(cli.archive_max_depth, 5);
    assert_eq!(
        cli.tls_cert.as_deref(),
        Some(Path::new("/cli/tls/cert.pem"))
    );
    assert_eq!(cli.tls_key.as_deref(), Some(Path::new("/cli/tls/key.pem")));
    assert!(cli.verbose);

    let limits = cli.limits().unwrap();
    assert_eq!(limits.archive.max_bytes, 160 * 1024 * 1024);
    assert_eq!(limits.archive.max_entries, 4321);
    assert_eq!(limits.format.max_output_bytes, 17 * 1024 * 1024);
    assert_eq!(limits.format.max_concurrency, 4);
}

#[test]
fn stored_archive_depth_out_of_range_falls_back_to_default() {
    let mut cli = parse_cli(&[]);
    let stored = StoredSettings {
        archive_max_depth: Some(9),
        ..Default::default()
    };
    apply_stored(&mut cli, &stored, &explicit_flags(&[])).unwrap();
    assert_eq!(cli.archive_max_depth, 2);

    let mut cli = parse_cli(&[]);
    let stored = StoredSettings {
        archive_max_depth: Some(0),
        ..Default::default()
    };
    apply_stored(&mut cli, &stored, &explicit_flags(&[])).unwrap();
    assert_eq!(cli.archive_max_depth, 2);

    let mut cli = parse_cli(&[]);
    let stored = StoredSettings {
        archive_max_depth: Some(4),
        ..Default::default()
    };
    apply_stored(&mut cli, &stored, &explicit_flags(&[])).unwrap();
    assert_eq!(cli.archive_max_depth, 4);
}

#[test]
fn stored_limits_default_old_profiles_and_reject_invalid_values() {
    assert_eq!(
        StoredSettings::default().limits().unwrap(),
        mirador::test_support::limits::Limits::default()
    );
    let defaults = StoredSettings::default();
    assert_eq!(defaults.max_preview, None);
    assert_eq!(defaults.archive_max_entries, None);

    for stored in [
        StoredSettings {
            archive_max_bytes: Some("0".to_string()),
            ..Default::default()
        },
        StoredSettings {
            archive_max_extracted_bytes: Some("0".to_string()),
            ..Default::default()
        },
        StoredSettings {
            archive_max_entries: Some(0),
            ..Default::default()
        },
        StoredSettings {
            archive_max_entry_bytes: Some("0".to_string()),
            ..Default::default()
        },
        StoredSettings {
            archive_cache_bytes: Some("0".to_string()),
            ..Default::default()
        },
        StoredSettings {
            folder_zip_max_bytes: Some("0".to_string()),
            ..Default::default()
        },
        StoredSettings {
            format_max_output_bytes: Some("0".to_string()),
            ..Default::default()
        },
        StoredSettings {
            format_max_concurrency: Some(0),
            ..Default::default()
        },
    ] {
        let error = stored.limits().unwrap_err();
        assert!(error.contains("必须大于 0"), "{error}");
    }
    let concurrency = StoredSettings {
        format_max_concurrency: Some(99),
        ..Default::default()
    };
    assert!(concurrency.limits().unwrap_err().contains("不能超过 16"));
    for (stored, expected) in [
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
                search_concurrency: Some(0),
                ..Default::default()
            },
            "搜索并发必须是 1–4294967295 的整数",
        ),
    ] {
        let error = stored.limits().unwrap_err();
        assert!(error.contains(expected), "{expected}: {error}");
    }
    let zero_queue = StoredSettings {
        task_queue_limit: Some(0),
        task_wait_timeout_secs: Some(0),
        ..Default::default()
    };
    let zero_limits = zero_queue.limits().unwrap();
    assert_eq!(zero_limits.traffic.tasks.queue_limit, 0);
    assert_eq!(zero_limits.traffic.tasks.wait_timeout_secs, 0);
    let malformed = StoredSettings {
        archive_max_bytes: Some("bad".to_string()),
        ..Default::default()
    };
    assert!(
        malformed
            .limits()
            .unwrap_err()
            .contains("--archive-max-bytes")
    );

    let mut cli = parse_cli(&[]);
    let stored = StoredSettings::default();
    apply_stored(&mut cli, &stored, &explicit_flags(&[])).unwrap();
    assert_eq!(
        cli.limits().unwrap(),
        mirador::test_support::limits::Limits::default()
    );
}

#[test]
fn effective_settings_defaults_and_stored_overlay_are_consistent() {
    let root = Path::new("/tmp/root");
    let defaults = EffectiveSettings::from_cli(&parse_cli(&[]), root);
    assert_eq!(defaults.host, "127.0.0.1");
    assert_eq!(defaults.port, 8000);
    assert_eq!(defaults.roots.primary_path(), Some(root));
    assert_eq!(defaults.max_preview, "20M");
    assert_eq!(defaults.archive_max_depth, 2);
    assert_eq!(
        defaults.limits().unwrap(),
        mirador::test_support::limits::Limits::default()
    );
    assert!(defaults.plugins.is_empty());

    let stored = StoredSettings {
        port: Some(9400),
        roots: Some(RootMap::single("default", "/saved/root")),
        max_preview: Some("4K".to_string()),
        plugins: BTreeMap::from([("format-prettier".to_string(), false)]),
        tls_cert: Some("/saved/cert.pem".to_string()),
        tls_key: Some("/saved/key.pem".to_string()),
        archive_max_depth: Some(3),
        ..Default::default()
    };
    let merged = effective_from_stored(&stored, &defaults);
    assert_eq!(merged.port, 9400);
    assert_eq!(merged.roots.primary_path(), Some(Path::new("/saved/root")));
    assert_eq!(merged.max_preview, "4K");
    assert_eq!(merged.plugins.get("format-prettier"), Some(&false));
    assert_eq!(
        merged.tls_cert.as_deref(),
        Some(Path::new("/saved/cert.pem"))
    );
    assert_eq!(merged.tls_key.as_deref(), Some(Path::new("/saved/key.pem")));
    assert_eq!(merged.archive_max_depth, 3);
    assert_eq!(merged.host, "127.0.0.1");
    assert_eq!(
        merged.limits().unwrap(),
        mirador::test_support::limits::Limits::default()
    );

    let round_trip = defaults.to_stored();
    assert_eq!(round_trip.host.as_deref(), Some("127.0.0.1"));
    assert_eq!(round_trip.port, Some(8000));
    assert_eq!(
        round_trip
            .roots
            .as_ref()
            .and_then(|roots| roots.entries().first())
            .map(|(name, path)| (name.as_str(), path.as_str())),
        Some(("default", "/tmp/root"))
    );
    assert_eq!(round_trip.max_preview.as_deref(), Some("20M"));
    assert_eq!(round_trip.archive_max_depth, Some(2));
    assert_eq!(
        round_trip.limits().unwrap(),
        mirador::test_support::limits::Limits::default()
    );
}

#[test]
fn root_resolution_canonicalizes_paths_and_reports_errors() {
    let dir = tempfile::tempdir().unwrap();
    let canonical_dir = std::fs::canonicalize(dir.path()).unwrap();
    let parsed = parse_cli(&["--root", dir.path().to_str().unwrap()]);
    assert_eq!(
        parsed.resolve_roots().unwrap().primary_path(),
        Some(canonical_dir.as_path())
    );

    let file = dir.path().join("file.md");
    touch(&file, "# file\n");
    let error = parse_cli(&["--root", file.to_str().unwrap()])
        .resolve_roots()
        .unwrap_err()
        .to_string();
    assert!(error.contains("根目录不是目录"), "{error}");

    let missing = dir.path().join("missing");
    let error = parse_cli(&["--root", missing.to_str().unwrap()])
        .resolve_roots()
        .unwrap_err()
        .to_string();
    assert!(error.contains("无法解析根目录"), "{error}");

    let default = parse_cli(&[]).resolve_roots().unwrap();
    let cwd = std::fs::canonicalize(std::env::current_dir().unwrap()).unwrap();
    assert_eq!(default.primary_path(), Some(cwd.as_path()));
    assert_eq!(default.entries()[0].name.as_str(), "default");
    assert!(
        default
            .primary_path()
            .is_some_and(|path| path.is_absolute())
    );

    #[cfg(unix)]
    {
        let link = dir.path().join("root-link");
        std::os::unix::fs::symlink(dir.path(), &link).unwrap();
        let resolved = parse_cli(&["--root", link.to_str().unwrap()])
            .resolve_roots()
            .unwrap();
        assert_eq!(resolved.primary_path(), Some(canonical_dir.as_path()));
    }
}

#[test]
fn location_paths_stay_relative_to_the_config_directory() {
    let dir = tempfile::tempdir().unwrap();
    let location: InstanceLocation = location_for_run_unit(dir.path(), "unit").unwrap();
    assert_eq!(
        location.settings_path(),
        dir.path().join("instances/unit/settings.toml")
    );
    assert_eq!(
        location.link_path(),
        dir.path().join("instances/unit/settings-link.toml")
    );
    assert_eq!(location.tls_dir(), dir.path().join("instances/unit/tls"));
    assert_eq!(location.display_name(), "unit");
}
