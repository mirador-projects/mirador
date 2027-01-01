use std::collections::BTreeMap;

use mirador::test_support::instance::location_for_run_unit;
use mirador::test_support::roots::RootMap;
use mirador::test_support::server::load_tls;
use mirador::test_support::settings::{
    EffectiveSettings, StoredSettings, apply_stored, explicit_flags, load_stored_from,
    save_stored_to,
};

use super::support::{parse_cli, raw_args, run_options, touch};

#[test]
fn from_copy_inherits_source_settings_and_explicit_flags_override() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let root_a = dir.path().join("root-a");
    let root_b = dir.path().join("root-b");
    std::fs::create_dir_all(&root_a).unwrap();
    std::fs::create_dir_all(&root_b).unwrap();
    let root_a = std::fs::canonicalize(root_a).unwrap();
    let root_b = std::fs::canonicalize(root_b).unwrap();
    let source = location_for_run_unit(base, "src").unwrap();
    let target = location_for_run_unit(base, "dst").unwrap();
    let source_settings = StoredSettings {
        host: Some("127.0.0.1".to_string()),
        port: Some(9000),
        roots: Some(RootMap::single(
            "default",
            root_a.to_string_lossy().to_string(),
        )),
        max_preview: Some("7K".to_string()),
        export_max_pages: Some(12),
        format_max_concurrency: Some(3),
        folder_zip_max_bytes: Some("128M".to_string()),
        archive_max_depth: Some(3),
        plugins: BTreeMap::from([("format-prettier".to_string(), false)]),
        ..Default::default()
    };
    save_stored_to(&source.settings_path(), &source_settings).unwrap();
    let source_text = std::fs::read_to_string(source.settings_path()).unwrap();

    // `--from` copies the raw settings file before any option is overlaid.
    // The actual `--from` file copy, managed-TLS rewrite and `[roots]` order
    // preservation are covered end-to-end by RUN-04 integration; this unit
    // test pins the overlay/serialization helpers the copy path relies on.
    std::fs::create_dir_all(&target.config_dir).unwrap();
    std::fs::write(target.settings_path(), &source_text).unwrap();

    let args = [
        "run",
        "dst",
        "--from",
        "src",
        "--host",
        "127.0.0.1",
        "--port",
        "9200",
        "--root",
        root_b.to_str().unwrap(),
        "--max-preview",
        "9K",
    ];
    let mut cli = run_options(&args);
    let explicit = explicit_flags(&raw_args(&args));
    let stored = load_stored_from(&target.settings_path());
    apply_stored(&mut cli, &stored, &explicit).unwrap();
    let mut effective = EffectiveSettings::from_cli(&cli, &root_b);
    effective.plugins = stored.plugins.clone();
    assert_eq!(effective.port, 9200);
    assert_eq!(effective.roots.primary_path(), Some(root_b.as_path()));
    assert_eq!(effective.max_preview, "9K");
    assert_eq!(effective.export_max_pages, 12);
    assert_eq!(effective.format_max_concurrency, 3);
    assert_eq!(effective.folder_zip_max_bytes, "128M");
    assert_eq!(effective.archive_max_depth, 3);
    assert_eq!(effective.plugins.get("format-prettier"), Some(&false));

    save_stored_to(&target.settings_path(), &effective.to_stored()).unwrap();
    let reloaded = load_stored_from(&target.settings_path());
    assert_eq!(reloaded.port, Some(9200));
    assert_eq!(
        reloaded
            .roots
            .as_ref()
            .and_then(|roots| roots.entries().first())
            .map(|(name, path)| (name.as_str(), path.as_str())),
        Some(("default", root_b.to_string_lossy().as_ref()))
    );
    assert_eq!(reloaded.max_preview.as_deref(), Some("9K"));
    assert_eq!(reloaded.export_max_pages, Some(12));
    assert_eq!(reloaded.format_max_concurrency, Some(3));
    assert_eq!(reloaded.folder_zip_max_bytes.as_deref(), Some("128M"));
    assert_eq!(reloaded.archive_max_depth, Some(3));
    assert_eq!(reloaded.plugins.get("format-prettier"), Some(&false));
    let limits = reloaded.limits().unwrap();
    assert_eq!(limits.format.max_concurrency, 3);
    assert_eq!(limits.folder_zip.max_bytes, 128 * 1024 * 1024);
    // Copying and writing the target never modifies the source unit.
    assert_eq!(
        std::fs::read_to_string(source.settings_path()).unwrap(),
        source_text
    );
}

#[test]
fn settings_carry_plugins_but_no_removed_security_fields() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("instances/dst/settings.toml");
    let stored = StoredSettings {
        plugins: BTreeMap::from([("format-prettier".to_string(), false)]),
        max_preview: Some("7K".to_string()),
        ..Default::default()
    };
    save_stored_to(&path, &stored).unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.contains("[plugins]"), "{text}");
    for forbidden in [
        "trusted",
        "untrusted",
        "security_level",
        "trust",
        "safe",
        "html_port",
    ] {
        assert!(
            !text.contains(forbidden),
            "settings must not carry removed field {forbidden}: {text}"
        );
    }
    let loaded = load_stored_from(&path);
    assert_eq!(loaded.plugins.get("format-prettier"), Some(&false));
    assert_eq!(loaded.max_preview.as_deref(), Some("7K"));

    // Fresh effective settings never serialize the removed security fields.
    let effective = EffectiveSettings::from_cli(&parse_cli(&[]), dir.path());
    let round_trip = effective.to_stored();
    let text = toml::to_string_pretty(&round_trip).unwrap();
    for forbidden in [
        "trusted",
        "security_level",
        "safe",
        "html_port",
        "search_scan_files",
        "search_scan_time_ms",
        "search_max_groups",
        "search_max_hits",
        "search_hits_per_file",
        "no_search",
    ] {
        assert!(!text.contains(forbidden), "{text}");
    }
    let reloaded = load_stored_from(&path);
    assert_eq!(reloaded.plugins.get("format-prettier"), Some(&false));
}

fn write_fake_cert(path: &std::path::Path) {
    touch(
        path,
        "-----BEGIN CERTIFICATE-----\nnot-a-real-cert\n-----END CERTIFICATE-----\n",
    );
}

#[test]
fn run_unit_locations_separate_source_and_target_tls_dirs() {
    // `--from` decides managed vs external TLS by comparing against the
    // source unit's tls dir. Locating an existing source canonicalizes its
    // config dir, while a fresh target keeps the caller's spelling until it is
    // created; the copy/rewrite itself is covered by RUN-04 integration
    // (managed, external, alias, non-canonical spelling and multi-root order).
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let real_base = base.join("real-base");
    let fresh = location_for_run_unit(&real_base, "src").unwrap();
    assert_eq!(fresh.config_dir, real_base.join("instances").join("src"));
    std::fs::create_dir_all(fresh.tls_dir()).unwrap();
    write_fake_cert(&fresh.tls_dir().join("cert.pem"));

    let source = location_for_run_unit(&real_base, "src").unwrap();
    assert_eq!(
        source.config_dir,
        std::fs::canonicalize(real_base.join("instances").join("src")).unwrap()
    );
    assert_eq!(source.tls_dir(), source.config_dir.join("tls"));
    assert_eq!(
        source.settings_path(),
        source.config_dir.join("settings.toml")
    );
    assert_eq!(
        source.link_path(),
        source.config_dir.join("settings-link.toml")
    );

    let target = location_for_run_unit(&real_base, "dst").unwrap();
    assert!(!target.config_dir.exists());
    assert_eq!(target.tls_dir(), target.config_dir.join("tls"));
    assert_ne!(target.tls_dir(), source.tls_dir());
    assert_ne!(target.config_dir, source.config_dir);

    #[cfg(unix)]
    {
        let alias = base.join("alias-base");
        std::os::unix::fs::symlink(&real_base, &alias).unwrap();
        let aliased_source = location_for_run_unit(&alias, "src").unwrap();
        assert_eq!(
            aliased_source.config_dir, source.config_dir,
            "an existing source unit is canonicalized through an alias spelling"
        );
        let aliased_target = location_for_run_unit(&alias, "dst").unwrap();
        assert_eq!(
            aliased_target.tls_dir(),
            alias.join("instances").join("dst").join("tls"),
            "a fresh target keeps the alias spelling, so lexical TLS matching differs"
        );
        assert_ne!(aliased_target.tls_dir(), aliased_source.tls_dir());
    }
}

#[test]
fn tls_inputs_require_a_pair_and_loadable_files() {
    let dir = tempfile::tempdir().unwrap();
    let cert = dir.path().join("cert.pem");
    let key = dir.path().join("key.pem");
    write_fake_cert(&cert);
    let parsed = parse_cli(&[
        "--tls-cert",
        cert.to_str().unwrap(),
        "--tls-key",
        key.to_str().unwrap(),
    ]);
    let (cert_path, key_path) = parsed.tls_files().unwrap().unwrap();
    assert_eq!(cert_path, cert.as_path());
    assert_eq!(key_path, key.as_path());

    let missing = dir.path().join("missing.pem");
    let error = load_tls(&missing, &key)
        .err()
        .expect("missing cert must fail")
        .to_string();
    assert!(error.contains("无法读取 TLS 证书"), "{error}");
    let error = load_tls(&cert, &missing)
        .err()
        .expect("invalid cert must fail")
        .to_string();
    assert!(error.contains("TLS 证书"), "{error}");

    let empty = dir.path().join("empty.pem");
    touch(&empty, "");
    let error = load_tls(&empty, &key)
        .err()
        .expect("empty cert must fail")
        .to_string();
    assert!(error.contains("TLS 证书"), "{error}");

    for args in [
        vec!["--tls-cert", cert.to_str().unwrap()],
        vec!["--tls-key", key.to_str().unwrap()],
    ] {
        let error = parse_cli(&args).tls_files().unwrap_err().to_string();
        assert!(
            error.contains("--tls-cert") && error.contains("--tls-key"),
            "{error}"
        );
    }
}
