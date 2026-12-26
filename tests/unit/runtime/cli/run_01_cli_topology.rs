use clap::CommandFactory;
use clap::error::ErrorKind;
use mirador::cli::{Commands, DEFAULT_ARCHIVE_MAX_DEPTH, parse_size_for};
use mirador::limits::{
    Limits, MAX_FORMAT_CONCURRENCY, MAX_SEARCH_HITS_PER_FILE, MAX_SEARCH_MAX_GROUPS,
    MAX_SEARCH_MAX_HITS, MAX_SEARCH_SCAN_FILES, MAX_SEARCH_SCAN_TIME_MS,
};

use super::support::{parse_cli, raw_args, root_cli, run_options, try_cli, try_root_cli};

const ALL_LIMIT_FLAGS: [&str; 13] = [
    "--archive-max-bytes",
    "--archive-max-extracted-bytes",
    "--archive-max-entries",
    "--archive-max-entry-bytes",
    "--archive-cache-bytes",
    "--search-scan-files",
    "--search-scan-time-ms",
    "--search-max-groups",
    "--search-max-hits",
    "--search-hits-per-file",
    "--folder-zip-max-bytes",
    "--format-max-output-bytes",
    "--format-max-concurrency",
];

fn run_help() -> String {
    let mut command = mirador::cli::RootCli::command();
    command
        .find_subcommand_mut("run")
        .unwrap()
        .render_long_help()
        .to_string()
}

fn subcommand_help(name: &str) -> String {
    let mut command = mirador::cli::RootCli::command();
    command
        .find_subcommand_mut(name)
        .unwrap()
        .render_long_help()
        .to_string()
}

#[test]
fn root_cli_requires_a_subcommand_and_parses_every_command() {
    assert!(root_cli(&[]).command.is_none());

    let run = root_cli(&[
        "run",
        "docs",
        "--from",
        "base",
        "--port",
        "9123",
        "--root",
        "/tmp/docs",
    ]);
    let Some(Commands::Run {
        name,
        from,
        options,
    }) = run.command
    else {
        panic!("expected run command");
    };
    assert_eq!(name, "docs");
    assert_eq!(from.as_deref(), Some("base"));
    assert_eq!(options.port, 9123);
    assert_eq!(
        options.root.as_deref(),
        Some(std::path::Path::new("/tmp/docs"))
    );

    assert_eq!(
        root_cli(&["settings-link", "abcd2345"]).command,
        Some(Commands::SettingsLink {
            name: Some("abcd2345".to_string()),
            global: false,
        })
    );
    assert_eq!(
        root_cli(&["settings-link", "--global"]).command,
        Some(Commands::SettingsLink {
            name: None,
            global: true,
        })
    );
    // The parser accepts a missing name; main turns it into a user error.
    assert_eq!(
        root_cli(&["settings-link"]).command,
        Some(Commands::SettingsLink {
            name: None,
            global: false,
        })
    );
    assert_eq!(
        root_cli(&["instances"]).command,
        Some(Commands::Instances { json: false })
    );
    assert_eq!(
        root_cli(&["instances", "--json"]).command,
        Some(Commands::Instances { json: true })
    );

    // Hidden internal commands remain parseable for the settings processes.
    assert_eq!(
        root_cli(&["__settings-serve", "abcd2345", "--ready-file", "/tmp/ready"]).command,
        Some(Commands::SettingsServe {
            code: "abcd2345".to_string(),
            ready_file: std::path::PathBuf::from("/tmp/ready"),
        })
    );
    assert_eq!(
        root_cli(&["__settings-serve-global", "--ready-file", "/tmp/ready"]).command,
        Some(Commands::SettingsServeGlobal {
            ready_file: std::path::PathBuf::from("/tmp/ready"),
        })
    );

    let root = mirador::cli::RootCli::command();
    assert!(root.find_subcommand("run").is_some());
    assert!(root.find_subcommand("settings-link").is_some());
    assert!(root.find_subcommand("instances").is_some());
}

#[test]
fn root_cli_rejects_unknown_commands_and_top_level_server_flags() {
    assert!(try_root_cli(&["bogus"]).is_err());
    assert!(try_root_cli(&["--port", "9000", "run", "docs"]).is_err());
    assert!(try_root_cli(&["run", "docs", "--bogus"]).is_err());
    assert!(try_root_cli(&["run", "docs", "--json"]).is_err());
    assert!(try_root_cli(&["run"]).is_err());
    assert!(try_root_cli(&["instances", "--port", "9000"]).is_err());
    assert!(try_root_cli(&["instances", "--root", "/tmp"]).is_err());
    assert!(try_root_cli(&["instances", "--no-search"]).is_err());
    assert!(try_root_cli(&["instances", "--from", "base"]).is_err());
    assert!(try_root_cli(&["settings-link", "docs", "--port", "9000"]).is_err());
    assert!(try_root_cli(&["settings-link", "docs", "--root", "/tmp"]).is_err());
    assert!(try_root_cli(&["settings-link", "docs", "--from", "base"]).is_err());
    assert!(try_root_cli(&["settings-link", "--global", "--json"]).is_err());
    assert!(try_cli(&["--port", "9000"]).is_ok());
}

#[test]
fn help_and_version_expose_public_surface_and_consequence_notes() {
    let root_help = mirador::cli::RootCli::command()
        .render_long_help()
        .to_string();
    for public in ["run", "settings-link", "instances"] {
        assert!(
            root_help.contains(public),
            "root help missing {public}: {root_help}"
        );
    }
    assert!(!root_help.contains("__settings-serve"), "{root_help}");
    assert!(!root_help.contains("--from"), "{root_help}");

    let help_error = try_root_cli(&["--help"]).unwrap_err();
    assert_eq!(help_error.kind(), ErrorKind::DisplayHelp);
    assert!(help_error.to_string().contains("Usage: mirador [COMMAND]"));
    let version_error = try_root_cli(&["--version"]).unwrap_err();
    assert_eq!(version_error.kind(), ErrorKind::DisplayVersion);
    let version = version_error.to_string();
    assert!(version.contains("mirador"), "{version}");
    assert!(version.contains(env!("CARGO_PKG_VERSION")), "{version}");

    let run = run_help();
    for flag in [
        "--from",
        "--host",
        "--port",
        "--root",
        "--max-preview",
        "--export-max-bytes",
        "--export-max-pages",
        "--export-max-depth",
        "--archive-max-depth",
        "--no-search",
        "--tls-cert",
        "--tls-key",
        "--verbose",
    ] {
        assert!(run.contains(flag), "run help missing {flag}");
    }
    for removed in [
        "--html-port",
        "--safe",
        "--trust",
        "--untrusted",
        "--security-level",
    ] {
        assert!(
            !run.contains(removed),
            "run help must not advertise {removed}"
        );
    }
    for flag in ALL_LIMIT_FLAGS {
        assert!(run.contains(flag), "run help missing {flag}");
    }
    for default in [
        "[default: 127.0.0.1]",
        "[default: 8000]",
        "[default: 20M]",
        "[default: 50M]",
        "[default: 200]",
        "[default: 16]",
        "[default: 2]",
        "[default: 200M]",
        "[default: 1G]",
        "[default: 20000]",
        "[default: 100M]",
        "[default: 4G]",
        "[default: 2000]",
        "[default: 1200]",
        "[default: 40]",
        "[default: 5]",
        "[default: 256M]",
        "[default: 32M]",
    ] {
        assert!(run.contains(default), "run help missing {default}");
    }
    for note in [
        "无认证，整个 root 可读",
        "必须与 --tls-key 同时提供",
        "必须与 --tls-cert 同时提供",
        "0 = 不限制",
        "必须大于 0",
        "1–5",
    ] {
        assert!(run.contains(note), "run help missing note {note}");
    }

    let instances = subcommand_help("instances");
    assert!(instances.contains("--json"));
    assert!(!instances.contains("--port"));
    assert!(!instances.contains("--from"));
    let settings_link = subcommand_help("settings-link");
    assert!(settings_link.contains("--global"));
    assert!(!settings_link.contains("--port"));
    assert!(!settings_link.contains("--from"));
}

#[test]
fn defaults_are_stable_for_every_server_option() {
    let cli = parse_cli(&[]);
    assert_eq!(cli.host, "127.0.0.1");
    assert_eq!(cli.port, 8000);
    assert_eq!(cli.root, None);
    assert!(!cli.no_search);
    assert!(!cli.verbose);
    assert_eq!(cli.tls_cert, None);
    assert_eq!(cli.tls_key, None);
    assert_eq!(cli.max_preview, "20M");
    assert_eq!(cli.export_max_bytes, "50M");
    assert_eq!(cli.export_max_pages, 200);
    assert_eq!(cli.export_max_depth, 16);
    assert_eq!(cli.archive_max_depth, DEFAULT_ARCHIVE_MAX_DEPTH);
    assert_eq!(cli.archive_max_depth, 2);
    assert_eq!(cli.max_preview_bytes().unwrap(), 20 * 1024 * 1024);
    assert_eq!(cli.export_max_bytes_value().unwrap(), 50 * 1024 * 1024);
    assert_eq!(cli.archive_max_bytes, "200M");
    assert_eq!(cli.archive_max_extracted_bytes, "1G");
    assert_eq!(cli.archive_max_entries, 20000);
    assert_eq!(cli.archive_max_entry_bytes, "100M");
    assert_eq!(cli.archive_cache_bytes, "4G");
    assert_eq!(cli.search_scan_files, 2000);
    assert_eq!(cli.search_scan_time_ms, 1200);
    assert_eq!(cli.search_max_groups, 40);
    assert_eq!(cli.search_max_hits, 200);
    assert_eq!(cli.search_hits_per_file, 5);
    assert_eq!(cli.folder_zip_max_bytes, "256M");
    assert_eq!(cli.format_max_output_bytes, "32M");
    assert_eq!(cli.format_max_concurrency, 2);
    assert_eq!(cli.limits().unwrap(), Limits::default());
    assert!(cli.tls_files().unwrap().is_none());
}

#[test]
fn size_parsing_accepts_units_and_rejects_invalid_and_overflow() {
    assert_eq!(parse_size_for("0", "--max-preview").unwrap(), 0);
    assert_eq!(parse_size_for("0K", "--max-preview").unwrap(), 0);
    assert_eq!(parse_size_for("123", "--max-preview").unwrap(), 123);
    assert_eq!(parse_size_for("512K", "--max-preview").unwrap(), 512 * 1024);
    assert_eq!(parse_size_for("512k", "--max-preview").unwrap(), 512 * 1024);
    assert_eq!(
        parse_size_for("20M", "--max-preview").unwrap(),
        20 * 1024 * 1024
    );
    assert_eq!(
        parse_size_for(" 20m ", "--max-preview").unwrap(),
        20 * 1024 * 1024
    );
    assert_eq!(
        parse_size_for("2G", "--max-preview").unwrap(),
        2 * 1024 * 1024 * 1024
    );
    assert_eq!(parse_size_for("1 M", "--max-preview").unwrap(), 1024 * 1024);
    assert_eq!(
        parse_size_for("18446744073709551615", "--max-preview").unwrap(),
        u64::MAX
    );

    for raw in [
        "",
        "   ",
        "abc",
        "20X",
        "-1",
        "1.5M",
        "20MB",
        "M",
        "1 2M",
        "18446744073709551616",
    ] {
        let error = parse_size_for(raw, "--max-preview")
            .unwrap_err()
            .to_string();
        assert!(
            error.contains("--max-preview"),
            "{raw:?} error should name the flag: {error}"
        );
    }
    for raw in ["18446744073709551615K", "17179869184G"] {
        let error = parse_size_for(raw, "--export-max-bytes")
            .unwrap_err()
            .to_string();
        assert!(error.contains("溢出"), "{raw:?}: {error}");
    }
    assert_eq!(
        parse_size_for("18446744073709551615", "--max-preview").unwrap(),
        u64::MAX
    );

    let cli = parse_cli(&[
        "--max-preview",
        "8m",
        "--export-max-bytes",
        "0",
        "--export-max-pages",
        "0",
        "--export-max-depth",
        "0",
    ]);
    assert_eq!(cli.max_preview_bytes().unwrap(), 8 * 1024 * 1024);
    assert_eq!(cli.export_max_bytes_value().unwrap(), 0);
    assert_eq!(cli.export_max_pages, 0);
    assert_eq!(cli.export_max_depth, 0);
}

#[test]
fn thirteen_resource_limits_accept_custom_values_and_parse_to_limits() {
    let cli = parse_cli(&[
        "--archive-max-bytes",
        "150M",
        "--archive-max-extracted-bytes",
        "2G",
        "--archive-max-entries",
        "1234",
        "--archive-max-entry-bytes",
        "50M",
        "--archive-cache-bytes",
        "3G",
        "--search-scan-files",
        "1800",
        "--search-scan-time-ms",
        "900",
        "--search-max-groups",
        "25",
        "--search-max-hits",
        "150",
        "--search-hits-per-file",
        "4",
        "--folder-zip-max-bytes",
        "128M",
        "--format-max-output-bytes",
        "16M",
        "--format-max-concurrency",
        "3",
    ]);
    let limits = cli.limits().unwrap();
    assert_eq!(limits.archive.max_bytes, 150 * 1024 * 1024);
    assert_eq!(limits.archive.max_extracted_bytes, 2 * 1024 * 1024 * 1024);
    assert_eq!(limits.archive.max_entries, 1234);
    assert_eq!(limits.archive.max_entry_bytes, 50 * 1024 * 1024);
    assert_eq!(limits.archive.cache_bytes, 3 * 1024 * 1024 * 1024);
    assert_eq!(limits.search.scan_files, 1800);
    assert_eq!(limits.search.scan_time_ms, 900);
    assert_eq!(limits.search.max_groups, 25);
    assert_eq!(limits.search.max_hits, 150);
    assert_eq!(limits.search.hits_per_file, 4);
    assert_eq!(limits.folder_zip.max_bytes, 128 * 1024 * 1024);
    assert_eq!(limits.format.max_output_bytes, 16 * 1024 * 1024);
    assert_eq!(limits.format.max_concurrency, 3);
    assert_ne!(limits, Limits::default());

    let boundary = parse_cli(&[
        "--archive-max-bytes",
        "1",
        "--archive-max-extracted-bytes",
        "1",
        "--archive-max-entries",
        "1",
        "--archive-max-entry-bytes",
        "1",
        "--archive-cache-bytes",
        "1",
        "--search-scan-files",
        &MAX_SEARCH_SCAN_FILES.to_string(),
        "--search-scan-time-ms",
        &MAX_SEARCH_SCAN_TIME_MS.to_string(),
        "--search-max-groups",
        &MAX_SEARCH_MAX_GROUPS.to_string(),
        "--search-max-hits",
        &MAX_SEARCH_MAX_HITS.to_string(),
        "--search-hits-per-file",
        &MAX_SEARCH_HITS_PER_FILE.to_string(),
        "--folder-zip-max-bytes",
        "1",
        "--format-max-output-bytes",
        "1",
        "--format-max-concurrency",
        &MAX_FORMAT_CONCURRENCY.to_string(),
    ]);
    assert!(boundary.limits().is_ok());
}

#[test]
fn resource_limits_reject_zero_malformed_and_upper_bounds() {
    let zero_cases = [
        ("--archive-max-bytes", "压缩包最大体积上限必须大于 0"),
        (
            "--archive-max-extracted-bytes",
            "压缩包解压后总量上限必须大于 0",
        ),
        ("--archive-max-entries", "压缩包最多条目数必须大于 0"),
        (
            "--archive-max-entry-bytes",
            "压缩包单条目大小上限必须大于 0",
        ),
        ("--archive-cache-bytes", "压缩包解压缓存上限必须大于 0"),
        ("--search-scan-files", "搜索单批最多扫描文件数必须大于 0"),
        ("--search-scan-time-ms", "搜索单批扫描时间上限必须大于 0"),
        ("--search-max-groups", "搜索结果最多组数必须大于 0"),
        ("--search-max-hits", "搜索结果最多条数必须大于 0"),
        ("--search-hits-per-file", "搜索单文件最多条数必须大于 0"),
        (
            "--folder-zip-max-bytes",
            "文件夹打包临时 zip 上限必须大于 0",
        ),
        ("--format-max-output-bytes", "格式化输出上限必须大于 0"),
        ("--format-max-concurrency", "格式化并发数必须大于 0"),
    ];
    assert_eq!(zero_cases.len(), 13);
    for (flag, expected) in zero_cases {
        let cli = parse_cli(&[flag, "0"]);
        let error = cli.limits().expect_err(flag).to_string();
        assert!(error.contains(expected), "{flag}: {error}");
        assert!(!error.contains("不表示不限制"), "{flag}: {error}");
    }

    let upper_cases = [
        ("--format-max-concurrency", "17", "格式化并发数不能超过 16"),
        (
            "--search-scan-files",
            "10000001",
            "搜索单批最多扫描文件数不能超过 10000000",
        ),
        (
            "--search-scan-time-ms",
            "3600001",
            "搜索单批扫描时间上限不能超过 3600000",
        ),
        (
            "--search-max-groups",
            "10001",
            "搜索结果最多组数不能超过 10000",
        ),
        (
            "--search-max-hits",
            "100001",
            "搜索结果最多条数不能超过 100000",
        ),
        (
            "--search-hits-per-file",
            "10001",
            "搜索单文件最多条数不能超过 10000",
        ),
    ];
    for (flag, value, expected) in upper_cases {
        let cli = parse_cli(&[flag, value]);
        let error = cli.limits().expect_err(flag).to_string();
        assert!(error.contains(expected), "{flag} {value}: {error}");
    }

    let malformed = parse_cli(&["--archive-max-bytes", "bad"]);
    let error = malformed.limits().unwrap_err().to_string();
    assert!(error.contains("--archive-max-bytes"), "{error}");
    let malformed = parse_cli(&["--folder-zip-max-bytes", "0"]);
    assert!(
        malformed
            .limits()
            .unwrap_err()
            .to_string()
            .contains("文件夹打包")
    );

    for (flag, value) in [
        ("--search-scan-files", "-1"),
        ("--archive-max-entries", "-1"),
        ("--format-max-concurrency", "abc"),
    ] {
        assert!(
            try_cli(&[&format!("{flag}={value}")]).is_err(),
            "{flag} {value} should fail numeric/size parsing"
        );
    }
    let fractional = parse_cli(&["--archive-max-bytes", "1.5M"]);
    assert!(fractional.limits().is_err());
}

#[test]
fn range_checked_options_and_conflicts_are_enforced() {
    for depth in 1..=5 {
        let cli = parse_cli(&["--archive-max-depth", &depth.to_string()]);
        assert_eq!(cli.archive_max_depth, depth);
    }
    for bad in ["0", "6", "abc", "1.5", "-1"] {
        assert!(
            try_cli(&[&format!("--archive-max-depth={bad}")]).is_err(),
            "{bad:?} should be rejected"
        );
    }
    for removed in [
        "--trust",
        "--untrusted",
        "--safe",
        "--html-port=9001",
        "--security-level=1",
    ] {
        assert!(
            try_cli(&[removed]).is_err(),
            "{removed} must be rejected as an unknown option"
        );
    }
    for port in ["0", "1", "65535"] {
        assert_eq!(
            parse_cli(&["--port", port]).port,
            port.parse::<u16>().unwrap()
        );
    }
    for bad in ["65536", "-1", "abc"] {
        assert!(try_cli(&[&format!("--port={bad}")]).is_err(), "{bad}");
    }
    assert_eq!(
        parse_cli(&["--export-max-pages", "4294967295"]).export_max_pages,
        u32::MAX
    );
    assert_eq!(parse_cli(&["--export-max-depth", "0"]).export_max_depth, 0);
    assert!(try_cli(&["--export-max-pages=4294967296"]).is_err());
    assert!(try_cli(&["--export-max-depth=4294967296"]).is_err());

    assert!(try_root_cli(&["run", "u", "--trust"]).is_err());
    assert_eq!(run_options(&["run", "u"]).port, 8000);
}

#[test]
fn tls_pair_must_be_provided_together() {
    let both = parse_cli(&["--tls-cert", "cert.pem", "--tls-key", "key.pem"]);
    let (cert, key) = both.tls_files().unwrap().unwrap();
    assert_eq!(cert, std::path::Path::new("cert.pem"));
    assert_eq!(key, std::path::Path::new("key.pem"));

    let none = parse_cli(&[]);
    assert!(none.tls_files().unwrap().is_none());

    for args in [vec!["--tls-cert", "cert.pem"], vec!["--tls-key", "key.pem"]] {
        let cli = parse_cli(&args);
        let error = cli.tls_files().unwrap_err().to_string();
        assert!(error.contains("--tls-cert"), "{error}");
        assert!(error.contains("--tls-key"), "{error}");
        assert!(error.contains("必须同时指定"), "{error}");
    }
    // Pair validation is at the application layer, not clap: `run` parses
    // with only one TLS flag and fails later with the specific message.
    let parsed = root_cli(&["run", "u", "--tls-cert", "cert.pem"]);
    let Some(Commands::Run { options, .. }) = parsed.command else {
        panic!("expected run");
    };
    assert!(options.tls_files().is_err());
}

#[test]
fn explicit_flags_maps_every_server_option_and_ignores_other_tokens() {
    let args = raw_args(&[
        "run",
        "docs",
        "--from",
        "base",
        "--host=127.0.0.1",
        "--port",
        "9000",
        "--root",
        "/tmp/docs",
        "--max-preview",
        "8K",
        "--export-max-bytes=8M",
        "--export-max-pages",
        "10",
        "--export-max-depth=12",
        "--archive-max-bytes",
        "150M",
        "--archive-max-extracted-bytes=2G",
        "--archive-max-entries",
        "1234",
        "--archive-max-entry-bytes=50M",
        "--archive-cache-bytes",
        "3G",
        "--search-scan-files=1800",
        "--search-scan-time-ms",
        "900",
        "--search-max-groups=25",
        "--search-max-hits",
        "150",
        "--search-hits-per-file=4",
        "--folder-zip-max-bytes",
        "128M",
        "--format-max-output-bytes=16M",
        "--format-max-concurrency",
        "3",
        "--archive-max-depth=5",
        "--no-search",
        "--tls-cert=cert.pem",
        "--tls-key",
        "key.pem",
        "--verbose",
        "--json",
        "--global",
        "--unknown",
    ]);
    let flags = mirador::settings::explicit_flags(&args);
    let expected: std::collections::BTreeSet<&str> = [
        "host",
        "port",
        "root",
        "max_preview",
        "export_max_bytes",
        "export_max_pages",
        "export_max_depth",
        "archive_max_bytes",
        "archive_max_extracted_bytes",
        "archive_max_entries",
        "archive_max_entry_bytes",
        "archive_cache_bytes",
        "search_scan_files",
        "search_scan_time_ms",
        "search_max_groups",
        "search_max_hits",
        "search_hits_per_file",
        "folder_zip_max_bytes",
        "format_max_output_bytes",
        "format_max_concurrency",
        "archive_max_depth",
        "no_search",
        "tls_cert",
        "tls_key",
        "verbose",
    ]
    .into_iter()
    .collect();
    let actual: std::collections::BTreeSet<&str> = flags.iter().copied().collect();
    assert_eq!(actual, expected);
    for ignored in [
        "from",
        "json",
        "global",
        "unknown",
        "docs",
        "base",
        "trust",
        "safe",
        "html_port",
        "security_level",
    ] {
        assert!(!flags.contains(ignored), "{ignored} must not be explicit");
    }

    let simple = mirador::settings::explicit_flags(&raw_args(&["--port=9000", "--root", "/tmp"]));
    assert!(simple.contains("port"));
    assert!(simple.contains("root"));
    assert!(!simple.contains("host"));
}
