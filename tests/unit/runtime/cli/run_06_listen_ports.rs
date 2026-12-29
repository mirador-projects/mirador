use std::path::Path;

use clap::Parser;
use mirador::cli::Cli;
use mirador::server::load_tls;
use mirador::settings::{
    EffectiveSettings, StoredSettings, apply_stored, explicit_flags, load_stored_from,
    save_stored_to,
};

use super::support::{minimal_root, parse_cli, raw_args, try_cli};

#[test]
fn port_options_accept_bounds_and_reject_out_of_range_values() {
    assert_eq!(parse_cli(&[]).port, 8000);
    assert_eq!(parse_cli(&[]).host, "127.0.0.1");
    for port in ["0", "1", "65535"] {
        let parsed = parse_cli(&["--port", port]).port;
        assert_eq!(parsed, port.parse::<u16>().unwrap());
    }
    for bad in ["65536", "-1", "abc", "1.5"] {
        assert!(try_cli(&[&format!("--port={bad}")]).is_err(), "{bad}");
    }
    assert_eq!(parse_cli(&["--host", "0.0.0.0"]).host, "0.0.0.0");
    assert_eq!(parse_cli(&["--host", "::1"]).host, "::1");
    assert_eq!(parse_cli(&["--host", "localhost"]).host, "localhost");

    // Trust, safe mode, security level and the HTML second-origin port are gone.
    for removed in [
        "--trust",
        "--untrusted",
        "--safe",
        "--security-level=1",
        "--html-port=9001",
    ] {
        assert!(
            try_cli(&[removed]).is_err(),
            "{removed} must be rejected as an unknown option"
        );
    }
}

#[test]
fn port_zero_survives_settings_round_trip() {
    let dir = tempfile::tempdir().unwrap();
    let root = minimal_root(dir.path());
    let root = std::fs::canonicalize(root).unwrap();
    let parsed = parse_cli(&[
        "--host",
        "0.0.0.0",
        "--port",
        "0",
        "--root",
        root.to_str().unwrap(),
        "--tls-cert",
        "/tmp/cert.pem",
        "--tls-key",
        "/tmp/key.pem",
    ]);
    let effective = EffectiveSettings::from_cli(&parsed, &root);
    assert_eq!(effective.host, "0.0.0.0");
    assert_eq!(effective.port, 0);
    assert_eq!(
        effective.tls_cert.as_deref(),
        Some(Path::new("/tmp/cert.pem"))
    );
    assert_eq!(
        effective.tls_key.as_deref(),
        Some(Path::new("/tmp/key.pem"))
    );

    let path = dir.path().join("settings.toml");
    save_stored_to(&path, &effective.to_stored()).unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.contains("port = 0"), "{text}");
    assert!(!text.contains("html_port"), "{text}");
    assert!(text.contains("host = \"0.0.0.0\""), "{text}");
    let stored = load_stored_from(&path);
    assert_eq!(stored.port, Some(0));
    assert_eq!(stored.host.as_deref(), Some("0.0.0.0"));

    // Stored zero port is applied when no flag is given.
    let mut applied = parse_cli(&[]);
    apply_stored(&mut applied, &stored, &explicit_flags(&[]));
    assert_eq!(applied.port, 0);
    assert_eq!(applied.host, "0.0.0.0");

    // Explicit flags, including `--port 0`, override stored values.
    let args = ["--port", "0", "--host", "127.0.0.1"];
    let mut applied = parse_cli(&args);
    apply_stored(&mut applied, &stored, &explicit_flags(&raw_args(&args)));
    assert_eq!(applied.port, 0);
    assert_eq!(applied.host, "127.0.0.1");

    // A stored value does not overwrite an explicit flag on a stored profile.
    let stored_port = StoredSettings {
        port: Some(8000),
        ..Default::default()
    };
    let mut applied = parse_cli(&["--port=9000"]);
    apply_stored(
        &mut applied,
        &stored_port,
        &explicit_flags(&raw_args(&["--port=9000"])),
    );
    assert_eq!(applied.port, 9000);
}

#[test]
fn startup_validation_helpers_cover_root_sizes_limits_and_tls() {
    let dir = tempfile::tempdir().unwrap();
    let root = minimal_root(dir.path());
    let root = std::fs::canonicalize(root).unwrap();
    let valid = parse_cli(&["--root", root.to_str().unwrap()]);
    assert_eq!(valid.resolve_roots().unwrap().primary_path().unwrap(), root);
    assert_eq!(valid.max_preview_bytes().unwrap(), 20 * 1024 * 1024);
    assert_eq!(valid.export_max_bytes_value().unwrap(), 50 * 1024 * 1024);
    assert_eq!(valid.limits().unwrap(), mirador::limits::Limits::default());
    assert!(valid.tls_files().unwrap().is_none());

    let missing = parse_cli(&["--root", dir.path().join("missing").to_str().unwrap()]);
    assert!(
        missing
            .resolve_roots()
            .unwrap_err()
            .to_string()
            .contains("无法解析根目录")
    );
    let file = dir.path().join("file.md");
    std::fs::write(&file, "# file\n").unwrap();
    let file_root = parse_cli(&["--root", file.to_str().unwrap()]);
    assert!(
        file_root
            .resolve_roots()
            .unwrap_err()
            .to_string()
            .contains("根目录不是目录")
    );

    let bad_preview = parse_cli(&["--max-preview", "abc"]);
    assert!(bad_preview.max_preview_bytes().is_err());
    let bad_export = parse_cli(&["--export-max-bytes", "abc"]);
    assert!(bad_export.export_max_bytes_value().is_err());
    let zero_limit = parse_cli(&["--archive-max-bytes", "0"]);
    assert!(
        zero_limit
            .limits()
            .unwrap_err()
            .to_string()
            .contains("压缩包最大体积上限必须大于 0")
    );
    assert!(try_cli(&["--archive-max-depth", "6"]).is_err());

    let missing_cert = dir.path().join("missing-cert.pem");
    let missing_key = dir.path().join("missing-key.pem");
    let tls = parse_cli(&[
        "--tls-cert",
        missing_cert.to_str().unwrap(),
        "--tls-key",
        missing_key.to_str().unwrap(),
    ]);
    let (cert, key) = tls.tls_files().unwrap().unwrap();
    let error = load_tls(cert, key)
        .err()
        .expect("missing TLS files must fail")
        .to_string();
    assert!(error.contains("无法读取 TLS 证书"), "{error}");
}

#[test]
fn explicit_port_flags_are_detected_for_all_forms() {
    for args in [
        vec!["--port", "9000"],
        vec!["--port=9000"],
        vec!["--host=0.0.0.0"],
    ] {
        let flags = explicit_flags(&raw_args(&args));
        let expected = if args[0].starts_with("--host") {
            "host"
        } else {
            "port"
        };
        assert!(flags.contains(expected), "{args:?} -> {flags:?}");
    }
    let flags = explicit_flags(&raw_args(&["--safe", "--trust", "--verbose"]));
    assert!(flags.contains("verbose"));
    assert!(!flags.contains("safe"));
    assert!(!flags.contains("trust"));
    assert!(!flags.contains("untrusted"));
    assert!(!flags.contains("html_port"));
    assert!(!flags.contains("security_level"));

    let parsed = Cli::try_parse_from(["mirador", "--port", "0"]).unwrap();
    assert_eq!(parsed.port, 0);
}
