//! A2 configuration-overlay contract: every persisted field survives
//! `StoredSettings` ↔ TOML ↔ `EffectiveSettings` round trips, and the two
//! merge rules (save-only snapshot vs settings-page baseline/edit snapshot)
//! have one source and keep their intentional differences.
//!
//! The 27 fields are exercised with non-default values in every direction:
//! stored TOML round trip, `EffectiveSettings::from_cli_roots`/`to_stored`,
//! `effective_from_stored`, `EffectiveSettings::overlay_stored` (replaces the
//! old `save.rs::apply_saved_snapshot` field table) and
//! `StoredSettings::with_defaults` (replaces the old
//! `form_helpers.rs::settings_baseline` field table).
//!
//! TLS-clearing behaviour (SET-10/D2) is intentional: `overlay_stored` clears
//! TLS from the pending snapshot, while `effective_from_stored` keeps the
//! defaults' TLS when the stored profile omits it. The settings page then
//! overlays stored TLS (including `None`) explicitly in `editor_setup`; that
//! group of assertions is called out where it appears.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use clap::Parser;
use mirador::test_support::cli::Cli;
use mirador::test_support::roots::{RootEntry, RootMap, RootName, RootSet};
use mirador::test_support::settings::{EffectiveSettings, StoredSettings, effective_from_stored};

fn cli(args: &[&str]) -> Cli {
    Cli::try_parse_from(args).expect("valid cli args")
}

fn full_stored() -> StoredSettings {
    StoredSettings {
        host: Some("0.0.0.0".to_string()),
        port: Some(9100),
        plugins: BTreeMap::from([
            ("format-prettier".to_string(), false),
            ("plugin.custom".to_string(), true),
        ]),
        roots: Some(RootMap::new(vec![
            ("docs".to_string(), "/stored/docs".to_string()),
            ("design".to_string(), "/stored/design".to_string()),
        ])),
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

fn roots(entries: &[(&str, &str)]) -> RootSet {
    RootSet::from_entries(
        entries
            .iter()
            .map(|(name, path)| RootEntry::new(RootName::parse(name).unwrap(), PathBuf::from(path)))
            .collect(),
    )
    .unwrap()
}

fn base_effective() -> EffectiveSettings {
    let mut effective = EffectiveSettings::from_cli(&cli(&["mirador"]), Path::new("/default/root"));
    effective.plugins.insert("default-plugin".to_string(), true);
    effective.tls_cert = Some(PathBuf::from("/default/cert.pem"));
    effective.tls_key = Some(PathBuf::from("/default/key.pem"));
    effective
}

fn current_stored() -> StoredSettings {
    StoredSettings {
        host: Some("127.0.0.2".to_string()),
        port: Some(8111),
        plugins: BTreeMap::from([("current-plugin".to_string(), true)]),
        roots: Some(RootMap::single("live", "/live/root")),
        max_preview: Some("11K".to_string()),
        export_max_bytes: Some("4M".to_string()),
        export_max_pages: Some(22),
        export_max_depth: Some(4),
        archive_max_bytes: Some("160M".to_string()),
        archive_max_extracted_bytes: Some("3G".to_string()),
        archive_max_entries: Some(2345),
        archive_max_entry_bytes: Some("60M".to_string()),
        archive_cache_bytes: Some("4G".to_string()),
        folder_zip_max_bytes: Some("256M".to_string()),
        format_max_output_bytes: Some("32M".to_string()),
        format_max_concurrency: Some(4),
        max_connections: Some(888),
        connection_read_timeout_secs: Some(22),
        archive_extract_concurrency: Some(7),
        search_concurrency: Some(4),
        package_concurrency: Some(2),
        task_queue_limit: Some(18),
        task_wait_timeout_secs: Some(13),
        archive_max_depth: Some(4),
        tls_cert: Some("/current/cert.pem".to_string()),
        tls_key: Some("/current/key.pem".to_string()),
        verbose: Some(false),
    }
}

fn current_effective() -> EffectiveSettings {
    let defaults = EffectiveSettings::from_cli(&cli(&["mirador"]), Path::new("/default/root"));
    effective_from_stored(&current_stored(), &defaults)
}

/// The 25 scalar fields of `full_stored()` (everything except plugins/roots).
fn assert_effective_scalars_full(effective: &EffectiveSettings) {
    assert_eq!(effective.host, "0.0.0.0");
    assert_eq!(effective.port, 9100);
    assert_eq!(effective.max_preview, "7K");
    assert_eq!(effective.export_max_bytes, "3M");
    assert_eq!(effective.export_max_pages, 11);
    assert_eq!(effective.export_max_depth, 3);
    assert_eq!(effective.archive_max_bytes, "150M");
    assert_eq!(effective.archive_max_extracted_bytes, "2G");
    assert_eq!(effective.archive_max_entries, 1234);
    assert_eq!(effective.archive_max_entry_bytes, "50M");
    assert_eq!(effective.archive_cache_bytes, "3G");
    assert_eq!(effective.folder_zip_max_bytes, "128M");
    assert_eq!(effective.format_max_output_bytes, "16M");
    assert_eq!(effective.format_max_concurrency, 3);
    assert_eq!(effective.max_connections, 777);
    assert_eq!(effective.connection_read_timeout_secs, 21);
    assert_eq!(effective.archive_extract_concurrency, 6);
    assert_eq!(effective.search_concurrency, 5);
    assert_eq!(effective.package_concurrency, 3);
    assert_eq!(effective.task_queue_limit, 17);
    assert_eq!(effective.task_wait_timeout_secs, 12);
    assert_eq!(effective.archive_max_depth, 3);
    assert_eq!(
        effective.tls_cert.as_deref(),
        Some(Path::new("/stored/cert.pem"))
    );
    assert_eq!(
        effective.tls_key.as_deref(),
        Some(Path::new("/stored/key.pem"))
    );
    assert!(effective.verbose);
}

fn assert_effective_full(effective: &EffectiveSettings) {
    assert_effective_scalars_full(effective);
    assert_eq!(
        effective.plugins,
        BTreeMap::from([
            ("format-prettier".to_string(), false),
            ("plugin.custom".to_string(), true),
        ])
    );
    let roots: Vec<(&str, &Path)> = effective
        .roots
        .entries()
        .iter()
        .map(|entry| (entry.name.as_str(), entry.path.as_path()))
        .collect();
    assert_eq!(
        roots,
        [
            ("docs", Path::new("/stored/docs")),
            ("design", Path::new("/stored/design")),
        ]
    );
}

fn full_cli() -> Cli {
    cli(&[
        "mirador",
        "--host",
        "0.0.0.0",
        "--port",
        "9100",
        "--max-preview",
        "7K",
        "--export-max-bytes",
        "3M",
        "--export-max-pages",
        "11",
        "--export-max-depth",
        "3",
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
        "777",
        "--connection-read-timeout",
        "21",
        "--archive-extract-concurrency",
        "6",
        "--search-concurrency",
        "5",
        "--package-concurrency",
        "3",
        "--task-queue-limit",
        "17",
        "--task-wait-timeout",
        "12",
        "--archive-max-depth",
        "3",
        "--tls-cert",
        "/stored/cert.pem",
        "--tls-key",
        "/stored/key.pem",
        "--verbose",
    ])
}

#[test]
fn all_twenty_seven_fields_roundtrip_through_toml_and_effective_views() {
    let stored = full_stored();
    let text = toml::to_string_pretty(&stored).expect("serialize stored");
    let reloaded: StoredSettings = toml::from_str(&text).expect("deserialize stored");
    assert_eq!(
        toml::to_string_pretty(&reloaded).expect("serialize reloaded"),
        text,
        "all 27 stored fields survive a TOML round trip"
    );

    let defaults = base_effective();
    let effective = effective_from_stored(&stored, &defaults);
    assert_effective_full(&effective);

    // effective -> stored -> effective must not lose any field (roots keep
    // declaration order; plugins/TLS/limits/verbose all survive).
    let stored_again = effective.to_stored();
    assert_eq!(
        toml::to_string_pretty(&stored_again).expect("serialize stored_again"),
        text,
        "effective.to_stored() round trip keeps every field"
    );
    let effective_again = effective_from_stored(&stored_again, &defaults);
    assert_eq!(
        serde_json::to_value(&effective_again).unwrap(),
        serde_json::to_value(&effective).unwrap(),
        "effective -> stored -> effective is lossless for all 27 fields"
    );

    // CLI -> EffectiveSettings -> StoredSettings keeps every CLI-backed field.
    let from_cli = EffectiveSettings::from_cli_roots(
        &full_cli(),
        roots(&[("docs", "/stored/docs"), ("design", "/stored/design")]),
    );
    assert!(from_cli.plugins.is_empty(), "CLI has no plugin overrides");
    assert_effective_scalars_full(&from_cli);
    assert_eq!(
        from_cli.roots,
        roots(&[("docs", "/stored/docs"), ("design", "/stored/design")])
    );
    let cli_stored = from_cli.to_stored();
    assert_eq!(
        toml::to_string_pretty(&cli_stored).expect("serialize cli_stored"),
        toml::to_string_pretty(&StoredSettings {
            plugins: BTreeMap::new(),
            ..full_stored()
        })
        .expect("serialize expected"),
        "from_cli_roots/to_stored keep all 25 scalars plus roots"
    );
    let plain_defaults =
        EffectiveSettings::from_cli(&cli(&["mirador"]), Path::new("/default/root"));
    let cli_effective = effective_from_stored(&cli_stored, &plain_defaults);
    assert_eq!(
        serde_json::to_value(&cli_effective).unwrap(),
        serde_json::to_value(&from_cli).unwrap(),
        "CLI effective -> stored -> effective keeps all fields"
    );
}

#[test]
fn overlay_stored_applies_all_fields_and_keeps_current_for_unset_scalars() {
    let current = current_effective();
    let stored = full_stored();
    let overlay_roots = roots(&[
        ("overlay-docs", "/overlay/docs"),
        ("overlay-design", "/overlay/design"),
    ]);
    let overlaid = current.overlay_stored(&stored, overlay_roots.clone());
    assert_effective_scalars_full(&overlaid);
    assert_eq!(
        overlaid.plugins,
        BTreeMap::from([
            ("format-prettier".to_string(), false),
            ("plugin.custom".to_string(), true),
        ])
    );
    assert_eq!(
        overlaid.roots, overlay_roots,
        "the caller's validated root set wins over stored.roots"
    );

    // Sparse profile: set scalars override; unset scalars keep the running
    // snapshot; plugins/TLS always follow the saved profile; roots use caller.
    let sparse = StoredSettings {
        port: Some(9999),
        max_preview: Some("5K".to_string()),
        ..Default::default()
    };
    let sparse_roots = roots(&[("caller", "/caller/root")]);
    let sparse_overlay = current.overlay_stored(&sparse, sparse_roots.clone());
    assert_eq!(sparse_overlay.host, current.host);
    assert_eq!(sparse_overlay.port, 9999);
    assert!(
        sparse_overlay.plugins.is_empty(),
        "an empty stored plugin map replaces the snapshot's current plugins"
    );
    assert_eq!(sparse_overlay.roots, sparse_roots);
    assert_eq!(sparse_overlay.max_preview, "5K");
    assert_eq!(sparse_overlay.export_max_bytes, current.export_max_bytes);
    assert_eq!(sparse_overlay.export_max_pages, current.export_max_pages);
    assert_eq!(sparse_overlay.export_max_depth, current.export_max_depth);
    assert_eq!(sparse_overlay.archive_max_bytes, current.archive_max_bytes);
    assert_eq!(
        sparse_overlay.archive_max_extracted_bytes,
        current.archive_max_extracted_bytes
    );
    assert_eq!(
        sparse_overlay.archive_max_entries,
        current.archive_max_entries
    );
    assert_eq!(
        sparse_overlay.archive_max_entry_bytes,
        current.archive_max_entry_bytes
    );
    assert_eq!(
        sparse_overlay.archive_cache_bytes,
        current.archive_cache_bytes
    );
    assert_eq!(
        sparse_overlay.folder_zip_max_bytes,
        current.folder_zip_max_bytes
    );
    assert_eq!(
        sparse_overlay.format_max_output_bytes,
        current.format_max_output_bytes
    );
    assert_eq!(
        sparse_overlay.format_max_concurrency,
        current.format_max_concurrency
    );
    assert_eq!(sparse_overlay.max_connections, current.max_connections);
    assert_eq!(
        sparse_overlay.connection_read_timeout_secs,
        current.connection_read_timeout_secs
    );
    assert_eq!(
        sparse_overlay.archive_extract_concurrency,
        current.archive_extract_concurrency
    );
    assert_eq!(
        sparse_overlay.search_concurrency,
        current.search_concurrency
    );
    assert_eq!(
        sparse_overlay.package_concurrency,
        current.package_concurrency
    );
    assert_eq!(sparse_overlay.task_queue_limit, current.task_queue_limit);
    assert_eq!(
        sparse_overlay.task_wait_timeout_secs,
        current.task_wait_timeout_secs
    );
    assert_eq!(sparse_overlay.archive_max_depth, current.archive_max_depth);
    assert_eq!(
        sparse_overlay.tls_cert, None,
        "saved profile with no TLS clears the pending snapshot's TLS"
    );
    assert_eq!(sparse_overlay.tls_key, None);
    assert_eq!(sparse_overlay.verbose, current.verbose);
}

#[test]
fn overlay_stored_locks_current_tls_clearing_and_asymmetric_fields() {
    let current = current_effective();
    assert!(current.tls_cert.is_some() && current.tls_key.is_some());

    // TLS fields are taken from the saved profile independently, including
    // None and asymmetric states (the form validation prevents creating a
    // broken pair, but the overlay itself must mirror the old save.rs table).
    let clear = StoredSettings::default();
    let cleared = current.overlay_stored(&clear, roots(&[("caller", "/caller/root")]));
    assert_eq!(cleared.tls_cert, None);
    assert_eq!(cleared.tls_key, None);

    let cert_only = StoredSettings {
        tls_cert: Some("/new/cert.pem".to_string()),
        ..Default::default()
    };
    let cert_overlay = current.overlay_stored(&cert_only, roots(&[("caller", "/caller/root")]));
    assert_eq!(
        cert_overlay.tls_cert.as_deref(),
        Some(Path::new("/new/cert.pem"))
    );
    assert_eq!(cert_overlay.tls_key, None);

    let key_only = StoredSettings {
        tls_key: Some("/new/key.pem".to_string()),
        ..Default::default()
    };
    let key_overlay = current.overlay_stored(&key_only, roots(&[("caller", "/caller/root")]));
    assert_eq!(key_overlay.tls_cert, None);
    assert_eq!(
        key_overlay.tls_key.as_deref(),
        Some(Path::new("/new/key.pem"))
    );

    // SET-10/D2: the settings-page edit snapshot (`effective_from_stored`)
    // keeps the defaults' TLS and plugins when the stored profile omits them
    // (editor_setup then explicitly overlays stored TLS); the save-only overlay
    // clears TLS and replaces plugins with the saved (possibly empty) values.
    let defaults = base_effective();
    let page = effective_from_stored(&StoredSettings::default(), &defaults);
    assert_eq!(
        page.tls_cert.as_deref(),
        Some(Path::new("/default/cert.pem"))
    );
    assert_eq!(page.tls_key.as_deref(), Some(Path::new("/default/key.pem")));
    assert_eq!(page.plugins.get("default-plugin"), Some(&true));
    let save_only = defaults.overlay_stored(
        &StoredSettings::default(),
        roots(&[("caller", "/caller/root")]),
    );
    assert_eq!(save_only.tls_cert, None);
    assert_eq!(save_only.tls_key, None);
    assert!(save_only.plugins.is_empty());
}

#[test]
fn with_defaults_fills_all_scalar_fields_and_keeps_special_fields_stored() {
    let defaults = full_stored();

    // Sparse profile: every unset scalar comes from defaults; roots, plugins
    // and TLS stay exactly as stored (the caller decides roots baseline).
    let sparse = StoredSettings::default();
    let baseline = sparse.with_defaults(&defaults);
    assert_eq!(baseline.host.as_deref(), Some("0.0.0.0"));
    assert_eq!(baseline.port, Some(9100));
    assert_eq!(baseline.max_preview.as_deref(), Some("7K"));
    assert_eq!(baseline.export_max_bytes.as_deref(), Some("3M"));
    assert_eq!(baseline.export_max_pages, Some(11));
    assert_eq!(baseline.export_max_depth, Some(3));
    assert_eq!(baseline.archive_max_bytes.as_deref(), Some("150M"));
    assert_eq!(baseline.archive_max_extracted_bytes.as_deref(), Some("2G"));
    assert_eq!(baseline.archive_max_entries, Some(1234));
    assert_eq!(baseline.archive_max_entry_bytes.as_deref(), Some("50M"));
    assert_eq!(baseline.archive_cache_bytes.as_deref(), Some("3G"));
    assert_eq!(baseline.folder_zip_max_bytes.as_deref(), Some("128M"));
    assert_eq!(baseline.format_max_output_bytes.as_deref(), Some("16M"));
    assert_eq!(baseline.format_max_concurrency, Some(3));
    assert_eq!(baseline.max_connections, Some(777));
    assert_eq!(baseline.connection_read_timeout_secs, Some(21));
    assert_eq!(baseline.archive_extract_concurrency, Some(6));
    assert_eq!(baseline.search_concurrency, Some(5));
    assert_eq!(baseline.package_concurrency, Some(3));
    assert_eq!(baseline.task_queue_limit, Some(17));
    assert_eq!(baseline.task_wait_timeout_secs, Some(12));
    assert_eq!(baseline.archive_max_depth, Some(3));
    assert_eq!(baseline.verbose, Some(true));
    assert!(
        baseline.plugins.is_empty(),
        "plugins follow the stored profile, not defaults"
    );
    assert_eq!(
        baseline.roots, None,
        "roots baseline is caller-specific and not filled by with_defaults"
    );
    assert_eq!(
        baseline.tls_cert, None,
        "cleared TLS is not refilled from defaults"
    );
    assert_eq!(baseline.tls_key, None);

    // Partial profile: stored scalars win; unset scalars come from defaults;
    // special fields stay stored even when defaults differ.
    let stored = StoredSettings {
        port: Some(9999),
        max_preview: Some("5K".to_string()),
        plugins: BTreeMap::from([("saved-plugin".to_string(), true)]),
        roots: Some(RootMap::single("saved", "/saved/root")),
        tls_cert: Some("/saved/cert.pem".to_string()),
        tls_key: None,
        verbose: Some(false),
        ..Default::default()
    };
    let merged = stored.with_defaults(&defaults);
    assert_eq!(merged.host.as_deref(), Some("0.0.0.0"));
    assert_eq!(merged.port, Some(9999));
    assert_eq!(merged.max_preview.as_deref(), Some("5K"));
    assert_eq!(merged.export_max_bytes.as_deref(), Some("3M"));
    assert_eq!(merged.export_max_pages, Some(11));
    assert_eq!(merged.export_max_depth, Some(3));
    assert_eq!(merged.archive_max_bytes.as_deref(), Some("150M"));
    assert_eq!(merged.archive_max_extracted_bytes.as_deref(), Some("2G"));
    assert_eq!(merged.archive_max_entries, Some(1234));
    assert_eq!(merged.archive_max_entry_bytes.as_deref(), Some("50M"));
    assert_eq!(merged.archive_cache_bytes.as_deref(), Some("3G"));
    assert_eq!(merged.folder_zip_max_bytes.as_deref(), Some("128M"));
    assert_eq!(merged.format_max_output_bytes.as_deref(), Some("16M"));
    assert_eq!(merged.format_max_concurrency, Some(3));
    assert_eq!(merged.max_connections, Some(777));
    assert_eq!(merged.connection_read_timeout_secs, Some(21));
    assert_eq!(merged.archive_extract_concurrency, Some(6));
    assert_eq!(merged.search_concurrency, Some(5));
    assert_eq!(merged.package_concurrency, Some(3));
    assert_eq!(merged.task_queue_limit, Some(17));
    assert_eq!(merged.task_wait_timeout_secs, Some(12));
    assert_eq!(merged.archive_max_depth, Some(3));
    assert_eq!(merged.verbose, Some(false));
    assert_eq!(
        merged.plugins,
        BTreeMap::from([("saved-plugin".to_string(), true)])
    );
    assert_eq!(merged.roots, stored.roots);
    assert_eq!(merged.tls_cert.as_deref(), Some("/saved/cert.pem"));
    assert_eq!(
        merged.tls_key, None,
        "missing stored TLS key is not refilled from defaults"
    );

    // A fully populated stored profile is unchanged by with_defaults.
    let stored_full = full_stored();
    let unchanged = stored_full.with_defaults(&defaults);
    assert_eq!(
        toml::to_string_pretty(&unchanged).unwrap(),
        toml::to_string_pretty(&stored_full).unwrap()
    );

    // Defaults that only carry roots/plugins/TLS do not leak into baseline
    // special fields: roots still need the caller's fallback logic.
    let special_defaults = StoredSettings {
        plugins: BTreeMap::from([("default-plugin".to_string(), true)]),
        roots: Some(RootMap::single("default", "/default/root")),
        tls_cert: Some("/default/cert.pem".to_string()),
        tls_key: Some("/default/key.pem".to_string()),
        ..Default::default()
    };
    let special = StoredSettings::default().with_defaults(&special_defaults);
    assert!(special.plugins.is_empty());
    assert_eq!(special.roots, None);
    assert_eq!(special.tls_cert, None);
    assert_eq!(special.tls_key, None);
}

#[test]
fn effective_from_stored_keeps_defaults_for_invalid_or_missing_roots() {
    let defaults = base_effective();
    let missing = StoredSettings::default();
    assert_eq!(
        effective_from_stored(&missing, &defaults).roots,
        defaults.roots
    );

    let empty_roots = StoredSettings {
        roots: Some(RootMap::new(Vec::new())),
        ..Default::default()
    };
    assert_eq!(
        effective_from_stored(&empty_roots, &defaults).roots,
        defaults.roots,
        "an empty stored roots table falls back to the defaults"
    );

    let duplicate_roots = StoredSettings {
        roots: Some(RootMap::new(vec![
            ("同名".to_string(), "/a".to_string()),
            ("同名".to_string(), "/b".to_string()),
        ])),
        ..Default::default()
    };
    assert_eq!(
        effective_from_stored(&duplicate_roots, &defaults).roots,
        defaults.roots,
        "an invalid stored roots table keeps the defaults"
    );
}
