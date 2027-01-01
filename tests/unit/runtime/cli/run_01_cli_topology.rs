use clap::CommandFactory;
use clap::error::ErrorKind;
use mirador::test_support::cli::{Commands, DEFAULT_ARCHIVE_MAX_DEPTH, parse_size_for};
use mirador::test_support::limits::{
    DEFAULT_ARCHIVE_EXTRACT_CONCURRENCY, DEFAULT_CONNECTION_READ_TIMEOUT_SECS,
    DEFAULT_MAX_CONNECTIONS, DEFAULT_PACKAGE_CONCURRENCY, DEFAULT_SEARCH_CONCURRENCY,
    DEFAULT_TASK_QUEUE_LIMIT, DEFAULT_TASK_WAIT_TIMEOUT_SECS, Limits, MAX_FORMAT_CONCURRENCY,
};

use super::support::{parse_cli, raw_args, root_cli, run_options, try_cli, try_root_cli};

const ALL_LIMIT_FLAGS: [&str; 8] = [
    "--archive-max-bytes",
    "--archive-max-extracted-bytes",
    "--archive-max-entries",
    "--archive-max-entry-bytes",
    "--archive-cache-bytes",
    "--folder-zip-max-bytes",
    "--format-max-output-bytes",
    "--format-max-concurrency",
];

const TRAFFIC_LIMIT_FLAGS: [&str; 7] = [
    "--max-connections",
    "--connection-read-timeout",
    "--archive-extract-concurrency",
    "--search-concurrency",
    "--package-concurrency",
    "--task-queue-limit",
    "--task-wait-timeout",
];

fn run_help() -> String {
    let mut command = mirador::test_support::cli::RootCli::command();
    command
        .find_subcommand_mut("run")
        .unwrap()
        .render_long_help()
        .to_string()
}

fn subcommand_help(name: &str) -> String {
    let mut command = mirador::test_support::cli::RootCli::command();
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
    assert_eq!(options.root, vec!["/tmp/docs".to_string()]);

    assert_eq!(
        root_cli(&["settings-link", "abcd2345"]).command,
        Some(Commands::SettingsLink {
            name: Some("abcd2345".to_string()),
            global: false,
            host: "127.0.0.1".to_string(),
            json: false,
        })
    );
    assert_eq!(
        root_cli(&["settings-link", "--global"]).command,
        Some(Commands::SettingsLink {
            name: None,
            global: true,
            host: "127.0.0.1".to_string(),
            json: false,
        })
    );
    // The parser accepts a missing name; main turns it into a user error.
    assert_eq!(
        root_cli(&["settings-link"]).command,
        Some(Commands::SettingsLink {
            name: None,
            global: false,
            host: "127.0.0.1".to_string(),
            json: false,
        })
    );
    assert_eq!(
        root_cli(&["settings-link", "docs", "--host", "0.0.0.0"]).command,
        Some(Commands::SettingsLink {
            name: Some("docs".to_string()),
            global: false,
            host: "0.0.0.0".to_string(),
            json: false,
        })
    );
    assert_eq!(
        root_cli(&["settings-link", "--global", "--host", "192.168.1.20"]).command,
        Some(Commands::SettingsLink {
            name: None,
            global: true,
            host: "192.168.1.20".to_string(),
            json: false,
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
        root_cli(&["__settings-serve", "docs", "--ready-file", "/tmp/ready"]).command,
        Some(Commands::SettingsServe {
            unit: "docs".to_string(),
            ready_file: std::path::PathBuf::from("/tmp/ready"),
            host: "127.0.0.1".to_string(),
        })
    );
    assert_eq!(
        root_cli(&["__settings-serve-global", "--ready-file", "/tmp/ready"]).command,
        Some(Commands::SettingsServeGlobal {
            ready_file: std::path::PathBuf::from("/tmp/ready"),
            host: "127.0.0.1".to_string(),
        })
    );

    let root = mirador::test_support::cli::RootCli::command();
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
    assert!(try_root_cli(&["instances", "--archive-max-entries", "5"]).is_err());
    assert!(try_root_cli(&["instances", "--from", "base"]).is_err());
    assert!(try_root_cli(&["settings-link", "docs", "--port", "9000"]).is_err());
    assert!(try_root_cli(&["settings-link", "docs", "--root", "/tmp"]).is_err());
    assert!(try_root_cli(&["settings-link", "docs", "--from", "base"]).is_err());
    assert_eq!(
        root_cli(&["settings-link", "--global", "--json"]).command,
        Some(Commands::SettingsLink {
            name: None,
            global: true,
            host: "127.0.0.1".to_string(),
            json: true,
        })
    );
    assert_eq!(
        root_cli(&["settings-link", "docs", "--json", "--host", "0.0.0.0"]).command,
        Some(Commands::SettingsLink {
            name: Some("docs".to_string()),
            global: false,
            host: "0.0.0.0".to_string(),
            json: true,
        })
    );
    assert!(try_root_cli(&["run", "docs", "--no-search"]).is_err());
    assert!(try_root_cli(&["run", "docs", "--search-max-groups", "5"]).is_err());
    assert!(try_cli(&["--port", "9000"]).is_ok());
}

#[test]
fn help_and_version_expose_public_surface_and_consequence_notes() {
    let root_help = mirador::test_support::cli::RootCli::command()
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
        "--no-search",
        "--search-scan-files",
        "--search-scan-time-ms",
        "--search-max-groups",
        "--search-max-hits",
        "--search-hits-per-file",
    ] {
        assert!(
            !run.contains(removed),
            "run help must not advertise {removed}"
        );
    }
    for flag in ALL_LIMIT_FLAGS {
        assert!(run.contains(flag), "run help missing {flag}");
    }
    for flag in TRAFFIC_LIMIT_FLAGS {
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
        "[default: 256M]",
        "[default: 32M]",
    ] {
        assert!(run.contains(default), "run help missing {default}");
    }
    for default in [
        DEFAULT_MAX_CONNECTIONS,
        DEFAULT_CONNECTION_READ_TIMEOUT_SECS,
        DEFAULT_ARCHIVE_EXTRACT_CONCURRENCY,
        DEFAULT_SEARCH_CONCURRENCY,
        DEFAULT_PACKAGE_CONCURRENCY,
        DEFAULT_TASK_QUEUE_LIMIT,
        DEFAULT_TASK_WAIT_TIMEOUT_SECS,
    ] {
        let expected = format!("[default: {default}]");
        assert!(run.contains(&expected), "run help missing {expected}");
    }
    for note in [
        "无认证，所有根目录可读",
        "输出使用本机 IPv4 地址",
        "单根可用路径（保存为根名 default）或 name:path",
        "多根每项用 name:path",
        "相对路径含冒号时写成 ./foo:bar",
        "必须与 --tls-key 同时提供",
        "必须与 --tls-cert 同时提供",
        "0 = 不限制",
        "必须大于 0",
        "1–5",
        "监听端口（1–65535）",
    ] {
        assert!(run.contains(note), "run help missing note {note}");
    }

    let instances = subcommand_help("instances");
    assert!(instances.contains("--json"));
    assert!(!instances.contains("--port"));
    assert!(!instances.contains("--from"));
    let settings_link = subcommand_help("settings-link");
    assert!(settings_link.contains("--global"));
    assert!(settings_link.contains("--host <HOST>"), "{settings_link}");
    assert!(
        settings_link.contains("[default: 127.0.0.1]"),
        "{settings_link}"
    );
    assert!(
        settings_link.contains("输出使用本机 IPv4 地址"),
        "{settings_link}"
    );
    assert!(!settings_link.contains("--port"));
    assert!(!settings_link.contains("--from"));
}

#[test]
fn defaults_are_stable_for_every_server_option() {
    let cli = parse_cli(&[]);
    assert_eq!(cli.host, "127.0.0.1");
    assert_eq!(cli.port, 8000);
    assert!(cli.root.is_empty());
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
    assert_eq!(cli.folder_zip_max_bytes, "256M");
    assert_eq!(cli.format_max_output_bytes, "32M");
    assert_eq!(cli.format_max_concurrency, 2);
    assert_eq!(cli.max_connections, DEFAULT_MAX_CONNECTIONS);
    assert_eq!(
        cli.connection_read_timeout_secs,
        DEFAULT_CONNECTION_READ_TIMEOUT_SECS
    );
    assert_eq!(
        cli.archive_extract_concurrency,
        DEFAULT_ARCHIVE_EXTRACT_CONCURRENCY
    );
    assert_eq!(cli.search_concurrency, DEFAULT_SEARCH_CONCURRENCY);
    assert_eq!(cli.package_concurrency, DEFAULT_PACKAGE_CONCURRENCY);
    assert_eq!(cli.task_queue_limit, DEFAULT_TASK_QUEUE_LIMIT);
    assert_eq!(cli.task_wait_timeout_secs, DEFAULT_TASK_WAIT_TIMEOUT_SECS);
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
fn eight_resource_limits_accept_custom_values_and_parse_to_limits() {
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
        "--folder-zip-max-bytes",
        "128M",
        "--format-max-output-bytes",
        "16M",
        "--format-max-concurrency",
        "3",
        "--max-connections",
        "17",
        "--connection-read-timeout",
        "9",
        "--archive-extract-concurrency",
        "5",
        "--search-concurrency",
        "6",
        "--package-concurrency",
        "2",
        "--task-queue-limit",
        "0",
        "--task-wait-timeout",
        "0",
    ]);
    let limits = cli.limits().unwrap();
    assert_eq!(limits.archive.max_bytes, 150 * 1024 * 1024);
    assert_eq!(limits.archive.max_extracted_bytes, 2 * 1024 * 1024 * 1024);
    assert_eq!(limits.archive.max_entries, 1234);
    assert_eq!(limits.archive.max_entry_bytes, 50 * 1024 * 1024);
    assert_eq!(limits.archive.cache_bytes, 3 * 1024 * 1024 * 1024);
    assert_eq!(limits.folder_zip.max_bytes, 128 * 1024 * 1024);
    assert_eq!(limits.format.max_output_bytes, 16 * 1024 * 1024);
    assert_eq!(limits.format.max_concurrency, 3);
    assert_eq!(limits.traffic.connections.max_connections, 17);
    assert_eq!(limits.traffic.connections.read_timeout_secs, 9);
    assert_eq!(limits.traffic.tasks.archive_extract_concurrency, 5);
    assert_eq!(limits.traffic.tasks.search_concurrency, 6);
    assert_eq!(limits.traffic.tasks.package_concurrency, 2);
    assert_eq!(limits.traffic.tasks.queue_limit, 0);
    assert_eq!(limits.traffic.tasks.wait_timeout_secs, 0);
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
        "--folder-zip-max-bytes",
        "1",
        "--format-max-output-bytes",
        "1",
        "--format-max-concurrency",
        &MAX_FORMAT_CONCURRENCY.to_string(),
        "--max-connections",
        "1",
        "--connection-read-timeout",
        "1",
        "--archive-extract-concurrency",
        "1",
        "--search-concurrency",
        "1",
        "--package-concurrency",
        "1",
        "--task-queue-limit",
        "0",
        "--task-wait-timeout",
        "0",
    ]);
    assert!(boundary.limits().is_ok());

    // The u32 storage maximum is the only upper bound; queue/wait accept 0.
    for flag in TRAFFIC_LIMIT_FLAGS {
        let cli = parse_cli(&[flag, "4294967295"]);
        assert!(cli.limits().is_ok(), "{flag} u32::MAX must be accepted");
        assert!(
            try_cli(&[&format!("{flag}=4294967296")]).is_err(),
            "{flag} above u32::MAX must be rejected"
        );
        assert!(
            try_cli(&[&format!("{flag}=-1")]).is_err(),
            "{flag} negative must be rejected"
        );
        assert!(
            try_cli(&[&format!("{flag}=abc")]).is_err(),
            "{flag} non-integer must be rejected"
        );
    }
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
        (
            "--folder-zip-max-bytes",
            "文件夹打包临时 zip 上限必须大于 0",
        ),
        ("--format-max-output-bytes", "格式化输出上限必须大于 0"),
        ("--format-max-concurrency", "格式化并发数必须大于 0"),
    ];
    assert_eq!(zero_cases.len(), 8);
    for (flag, expected) in zero_cases {
        let cli = parse_cli(&[flag, "0"]);
        let error = cli.limits().expect_err(flag).to_string();
        assert!(error.contains(expected), "{flag}: {error}");
        assert!(!error.contains("不表示不限制"), "{flag}: {error}");
    }

    let upper_cases = [("--format-max-concurrency", "17", "格式化并发数不能超过 16")];
    for (flag, value, expected) in upper_cases {
        let cli = parse_cli(&[flag, value]);
        let error = cli.limits().expect_err(flag).to_string();
        assert!(error.contains(expected), "{flag} {value}: {error}");
    }

    let traffic_zero_cases = [
        ("--max-connections", "最大连接数必须是 1–4294967295 的整数"),
        (
            "--connection-read-timeout",
            "连接读超时必须是 1–4294967295 的整数（秒）",
        ),
        (
            "--archive-extract-concurrency",
            "压缩包解压并发必须是 1–4294967295 的整数",
        ),
        ("--search-concurrency", "搜索并发必须是 1–4294967295 的整数"),
        (
            "--package-concurrency",
            "打包与离线导出并发必须是 1–4294967295 的整数",
        ),
    ];
    for (flag, expected) in traffic_zero_cases {
        let cli = parse_cli(&[flag, "0"]);
        let error = cli.limits().expect_err(flag).to_string();
        assert!(error.contains(expected), "{flag}: {error}");
    }
    for flag in ["--task-queue-limit", "--task-wait-timeout"] {
        let cli = parse_cli(&[flag, "0"]);
        assert!(cli.limits().is_ok(), "{flag} 0 means no queue / no wait");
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
    // Search was removed from the product; its old flags must now fail as
    // unknown arguments instead of being silently accepted or ignored.
    for removed in [
        "--no-search",
        "--search-scan-files=1800",
        "--search-scan-time-ms=900",
        "--search-max-groups=25",
        "--search-max-hits=150",
        "--search-hits-per-file=4",
    ] {
        let error = try_cli(&[removed]).expect_err("removed search flag must be rejected");
        assert_eq!(
            error.kind(),
            ErrorKind::UnknownArgument,
            "{removed}: {error}"
        );
    }
    for port in ["1", "65535"] {
        assert_eq!(
            parse_cli(&["--port", port]).port,
            port.parse::<u16>().unwrap()
        );
    }
    let zero = try_cli(&["--port", "0"]).expect_err("--port 0 must be rejected");
    assert_eq!(zero.kind(), ErrorKind::ValueValidation);
    assert!(
        zero.to_string().contains("监听端口必须是 1–65535 的整数"),
        "{zero}"
    );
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
        "--folder-zip-max-bytes",
        "128M",
        "--format-max-output-bytes=16M",
        "--format-max-concurrency",
        "3",
        "--max-connections=42",
        "--connection-read-timeout=7",
        "--archive-extract-concurrency=2",
        "--search-concurrency=3",
        "--package-concurrency=4",
        "--task-queue-limit=5",
        "--task-wait-timeout=6",
        "--archive-max-depth=5",
        "--tls-cert=cert.pem",
        "--tls-key",
        "key.pem",
        "--verbose",
        "--no-search",
        "--search-scan-files=1800",
        "--search-scan-time-ms",
        "900",
        "--search-max-groups=25",
        "--search-max-hits",
        "150",
        "--search-hits-per-file=4",
        "--json",
        "--global",
        "--unknown",
    ]);
    let flags = mirador::test_support::settings::explicit_flags(&args);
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
        "no_search",
        "search_scan_files",
        "search_scan_time_ms",
        "search_max_groups",
        "search_max_hits",
        "search_hits_per_file",
    ] {
        assert!(!flags.contains(ignored), "{ignored} must not be explicit");
    }

    let simple = mirador::test_support::settings::explicit_flags(&raw_args(&[
        "--port=9000",
        "--root",
        "/tmp",
    ]));
    assert!(simple.contains("port"));
    assert!(simple.contains("root"));
    assert!(!simple.contains("host"));
}
