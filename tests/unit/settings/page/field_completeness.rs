//! Configuration field-completeness guard.
//!
//! Adding a field to `StoredSettings`/`EffectiveSettings` must not silently
//! bypass the settings editor. This test derives the expected field set from
//! the serialized structs and checks every field is:
//!
//! 1. rendered by the run-unit settings form (with its non-default value);
//! 2. present in the server baseline used by the confirm dialog (or the roots
//!    baseline for `roots`, plugin toggles for `plugins`);
//! 3. carried through `EffectiveSettings::overlay_stored`; and
//! 4. filled/kept by `StoredSettings::with_defaults`.
//!
//! A new persisted field that misses the form, baseline or merge mapping makes
//! this test fail, so the field cannot be added without touching the guard.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use clap::Parser;
use mirador::test_support::cli::Cli;
use mirador::test_support::roots::{RootEntry, RootMap, RootName, RootSet};
use mirador::test_support::settings::{self, EffectiveSettings, StoredSettings};

use super::harness::{Harness, id_value, input_value, is_checked, selected_option, selected_radio};

/// One persisted field and where the editor/baseline exposes it.
///
/// `baseline` is the flat `settings-unit-baseline` key; `@roots` and
/// `@plugins` are the two field families with their own baseline representation
/// (root list baseline / plugin toggles).
struct FieldCoverage {
    field: &'static str,
    form_marker: &'static str,
    baseline: &'static str,
}

const FIELD_COVERAGE: &[FieldCoverage] = &[
    FieldCoverage {
        field: "host",
        form_marker: "name=\"host\"",
        baseline: "host",
    },
    FieldCoverage {
        field: "port",
        form_marker: "name=\"port\"",
        baseline: "port",
    },
    FieldCoverage {
        field: "plugins",
        form_marker: "name=\"plugins_form\"",
        baseline: "@plugins",
    },
    FieldCoverage {
        field: "roots",
        form_marker: "name=\"root_name_0\"",
        baseline: "@roots",
    },
    FieldCoverage {
        field: "max_preview",
        form_marker: "name=\"max_preview_value\"",
        baseline: "max_preview",
    },
    FieldCoverage {
        field: "export_max_bytes",
        form_marker: "name=\"export_max_bytes_value\"",
        baseline: "export_max_bytes",
    },
    FieldCoverage {
        field: "export_max_pages",
        form_marker: "name=\"export_max_pages\"",
        baseline: "export_max_pages",
    },
    FieldCoverage {
        field: "export_max_depth",
        form_marker: "name=\"export_max_depth\"",
        baseline: "export_max_depth",
    },
    FieldCoverage {
        field: "archive_max_bytes",
        form_marker: "name=\"archive_max_bytes_value\"",
        baseline: "archive_max_bytes",
    },
    FieldCoverage {
        field: "archive_max_extracted_bytes",
        form_marker: "name=\"archive_max_extracted_bytes_value\"",
        baseline: "archive_max_extracted_bytes",
    },
    FieldCoverage {
        field: "archive_max_entries",
        form_marker: "name=\"archive_max_entries\"",
        baseline: "archive_max_entries",
    },
    FieldCoverage {
        field: "archive_max_entry_bytes",
        form_marker: "name=\"archive_max_entry_bytes_value\"",
        baseline: "archive_max_entry_bytes",
    },
    FieldCoverage {
        field: "archive_cache_bytes",
        form_marker: "name=\"archive_cache_bytes_value\"",
        baseline: "archive_cache_bytes",
    },
    FieldCoverage {
        field: "folder_zip_max_bytes",
        form_marker: "name=\"folder_zip_max_bytes_value\"",
        baseline: "folder_zip_max_bytes",
    },
    FieldCoverage {
        field: "format_max_output_bytes",
        form_marker: "name=\"format_max_output_bytes_value\"",
        baseline: "format_max_output_bytes",
    },
    FieldCoverage {
        field: "format_max_concurrency",
        form_marker: "name=\"format_max_concurrency\"",
        baseline: "format_max_concurrency",
    },
    FieldCoverage {
        field: "max_connections",
        form_marker: "name=\"max_connections\"",
        baseline: "max_connections",
    },
    FieldCoverage {
        field: "connection_read_timeout_secs",
        form_marker: "name=\"connection_read_timeout_secs\"",
        baseline: "connection_read_timeout_secs",
    },
    FieldCoverage {
        field: "archive_extract_concurrency",
        form_marker: "name=\"archive_extract_concurrency\"",
        baseline: "archive_extract_concurrency",
    },
    FieldCoverage {
        field: "search_concurrency",
        form_marker: "name=\"search_concurrency\"",
        baseline: "search_concurrency",
    },
    FieldCoverage {
        field: "package_concurrency",
        form_marker: "name=\"package_concurrency\"",
        baseline: "package_concurrency",
    },
    FieldCoverage {
        field: "task_queue_limit",
        form_marker: "name=\"task_queue_limit\"",
        baseline: "task_queue_limit",
    },
    FieldCoverage {
        field: "task_wait_timeout_secs",
        form_marker: "name=\"task_wait_timeout_secs\"",
        baseline: "task_wait_timeout_secs",
    },
    FieldCoverage {
        field: "archive_max_depth",
        form_marker: "name=\"archive_max_depth\"",
        baseline: "archive_max_depth",
    },
    FieldCoverage {
        field: "tls_cert",
        form_marker: "name=\"tls_cert_path\"",
        baseline: "tls_cert_path",
    },
    FieldCoverage {
        field: "tls_key",
        form_marker: "name=\"tls_key_path\"",
        baseline: "tls_key_path",
    },
    FieldCoverage {
        field: "verbose",
        form_marker: "name=\"verbose\"",
        baseline: "verbose",
    },
];

fn cli(args: &[&str]) -> Cli {
    Cli::try_parse_from(args).expect("valid cli args")
}

/// Non-default values for every persisted field (the same shape as A2's
/// overlay round-trip test).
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
        max_connections: Some(901),
        connection_read_timeout_secs: Some(37),
        archive_extract_concurrency: Some(11),
        search_concurrency: Some(13),
        package_concurrency: Some(7),
        task_queue_limit: Some(19),
        task_wait_timeout_secs: Some(23),
        archive_max_depth: Some(3),
        tls_cert: Some("/stored/cert.pem".to_string()),
        tls_key: Some("/stored/key.pem".to_string()),
        verbose: Some(true),
    }
}

fn stored_roots(stored: &StoredSettings) -> RootSet {
    let entries = stored
        .roots
        .as_ref()
        .expect("full stored profile has roots")
        .entries()
        .iter()
        .map(|(name, path)| {
            RootEntry::new(
                RootName::parse(name).expect("valid root name"),
                PathBuf::from(path),
            )
        })
        .collect();
    RootSet::from_entries(entries).expect("stored roots are valid")
}

fn serialized_keys<T: serde::Serialize>(value: &T) -> BTreeSet<String> {
    serde_json::to_value(value)
        .expect("serialize settings")
        .as_object()
        .expect("settings serialize to an object")
        .keys()
        .cloned()
        .collect()
}

fn covered_fields() -> BTreeSet<String> {
    let fields: BTreeSet<String> = FIELD_COVERAGE
        .iter()
        .map(|entry| entry.field.to_string())
        .collect();
    assert_eq!(
        fields.len(),
        FIELD_COVERAGE.len(),
        "FIELD_COVERAGE must not list a field twice"
    );
    fields
}

#[tokio::test]
async fn every_persisted_field_is_rendered_and_baselined() {
    let stored = full_stored();
    let roots = stored_roots(&stored);
    let defaults = EffectiveSettings::from_cli(&cli(&["mirador"]), Path::new("/default/root"));
    let full_effective = defaults.overlay_stored(&stored, roots);

    // Guard 1: a new/removed field in either settings struct must be reflected
    // in FIELD_COVERAGE (and therefore in the explicit assertions below).
    let expected_fields = covered_fields();
    let metadata = settings::metadata_json();
    let metadata_fields = metadata["fields"]
        .as_object()
        .expect("metadata manifest has a fields object");
    let metadata_stored: BTreeSet<String> = metadata_fields
        .values()
        .filter_map(|field| field["storedKey"].as_str())
        .map(str::to_string)
        .collect();
    assert_eq!(
        metadata_stored, expected_fields,
        "field metadata storedKey set must cover every persisted field"
    );
    let metadata_by_stored: BTreeSet<String> = metadata_fields
        .values()
        .filter_map(|field| field["storedKey"].as_str())
        .map(str::to_string)
        .collect();
    let missing_meta: Vec<&str> = expected_fields
        .iter()
        .filter(|field| !metadata_by_stored.contains(*field))
        .map(String::as_str)
        .collect();
    assert!(
        missing_meta.is_empty(),
        "persisted fields missing metadata entries: {missing_meta:?}"
    );
    assert_eq!(metadata_fields["port"]["validation"], "port");
    assert_eq!(metadata_fields["port"]["min"], "1");
    assert_eq!(metadata_fields["port"]["max"], "65535");
    assert_eq!(metadata_fields["archive_max_depth"]["max"], "5");
    assert_eq!(metadata_fields["task_queue_limit"]["zeroAllowed"], true);
    assert_eq!(metadata_fields["archive_max_bytes"]["zeroAllowed"], false);
    assert_eq!(metadata_fields["task_wait_timeout_secs"]["unit"], "seconds");
    assert_eq!(metadata_fields["roots"]["noDiff"], true);
    assert_eq!(
        serialized_keys(&stored),
        expected_fields,
        "StoredSettings fields must all be covered by FIELD_COVERAGE"
    );
    assert_eq!(
        serialized_keys(&full_effective),
        expected_fields,
        "EffectiveSettings fields must all be covered by FIELD_COVERAGE"
    );

    let h = Harness::new();
    settings::save_stored_to(&h.settings_path, &stored).expect("write full settings.toml");
    let cookie = h.login().await;
    let html = h.page_html(&cookie).await;

    // Guard 1b: the page embeds the same metadata manifest the server table
    // exposes (frontend rule tables consume this instead of hand-written data).
    let embedded: serde_json::Value =
        serde_json::from_str(&id_value(&html, "settings-field-metadata"))
            .expect("embedded field metadata is valid json");
    let run_metadata = settings::run_unit_metadata_json();
    assert_eq!(
        embedded["fields"], run_metadata["fields"],
        "embedded metadata must match the run-unit field registry"
    );
    assert!(
        metadata["fields"].get("format_max_upload_bytes").is_some(),
        "global metadata exposes the upload limit"
    );
    assert!(
        run_metadata["fields"]
            .get("format_max_upload_bytes")
            .is_none()
            && embedded["fields"].get("format_max_upload_bytes").is_none(),
        "run-unit metadata hides the global-only upload limit"
    );
    assert!(
        embedded["patterns"].get("formatter_path_*").is_none(),
        "run-unit page must not advertise global formatter path fields"
    );
    assert!(
        metadata["patterns"].get("formatter_path_*").is_some(),
        "global metadata keeps the formatter path pattern"
    );

    // Guard 2: every persisted field has a control in the edit form.
    for entry in FIELD_COVERAGE {
        assert!(
            html.contains(entry.form_marker),
            "field {} missing form marker {}",
            entry.field,
            entry.form_marker
        );
    }

    let baseline: serde_json::Value =
        serde_json::from_str(&id_value(&html, "settings-unit-baseline")).unwrap();
    let roots_baseline: serde_json::Value =
        serde_json::from_str(&id_value(&html, "settings-roots-baseline")).unwrap();
    let baseline_object = baseline.as_object().expect("flat baseline is an object");
    let expected_baseline_keys: BTreeSet<String> = FIELD_COVERAGE
        .iter()
        .filter(|entry| !entry.baseline.starts_with('@'))
        .map(|entry| entry.baseline.to_string())
        .collect();
    assert_eq!(
        baseline_object.keys().cloned().collect::<BTreeSet<_>>(),
        expected_baseline_keys,
        "settings-unit-baseline keys must match the guarded fields"
    );

    // Guard 3: every baseline family exists and the roots/plugins special
    // families are represented by their own controls.
    for entry in FIELD_COVERAGE {
        if entry.baseline == "@roots" {
            assert_eq!(
                roots_baseline,
                serde_json::json!([
                    { "name": "docs", "path": "/stored/docs" },
                    { "name": "design", "path": "/stored/design" }
                ]),
                "root list baseline"
            );
        } else if entry.baseline == "@plugins" {
            assert!(
                html.contains("name=\"plugin:format-prettier\""),
                "plugin field must render plugin toggles"
            );
        } else {
            assert!(
                baseline_object.contains_key(entry.baseline),
                "field {} missing baseline key {}",
                entry.field,
                entry.baseline
            );
        }
    }

    // Guard 4: non-default values are actually rendered (not just the controls).
    assert_eq!(selected_radio(&html, "host_choice"), "0.0.0.0");
    assert_eq!(input_value(&html, "host"), "0.0.0.0");
    assert_eq!(input_value(&html, "port"), "9100");
    assert!(!is_checked(&html, "plugin:format-prettier"));
    assert_eq!(input_value(&html, "root_name_0"), "docs");
    assert_eq!(input_value(&html, "root_path_0"), "/stored/docs");
    assert_eq!(input_value(&html, "root_name_1"), "design");
    assert_eq!(input_value(&html, "root_path_1"), "/stored/design");
    assert_eq!(input_value(&html, "max_preview"), "7K");
    assert_eq!(input_value(&html, "max_preview_value"), "7");
    assert_eq!(selected_option(&html, "max_preview_unit"), "K");
    assert_eq!(input_value(&html, "export_max_bytes"), "3M");
    assert_eq!(input_value(&html, "export_max_bytes_value"), "3");
    assert_eq!(selected_option(&html, "export_max_bytes_unit"), "M");
    assert_eq!(input_value(&html, "export_max_pages"), "11");
    assert_eq!(input_value(&html, "export_max_depth"), "3");
    assert_eq!(input_value(&html, "archive_max_depth"), "3");
    assert_eq!(input_value(&html, "archive_max_bytes"), "150M");
    assert_eq!(input_value(&html, "archive_max_bytes_value"), "150");
    assert_eq!(selected_option(&html, "archive_max_bytes_unit"), "M");
    assert_eq!(input_value(&html, "archive_max_extracted_bytes"), "2G");
    assert_eq!(input_value(&html, "archive_max_extracted_bytes_value"), "2");
    assert_eq!(
        selected_option(&html, "archive_max_extracted_bytes_unit"),
        "G"
    );
    assert_eq!(input_value(&html, "archive_max_entries"), "1234");
    assert_eq!(input_value(&html, "archive_max_entry_bytes"), "50M");
    assert_eq!(input_value(&html, "archive_max_entry_bytes_value"), "50");
    assert_eq!(selected_option(&html, "archive_max_entry_bytes_unit"), "M");
    assert_eq!(input_value(&html, "archive_cache_bytes"), "3G");
    assert_eq!(input_value(&html, "archive_cache_bytes_value"), "3");
    assert_eq!(selected_option(&html, "archive_cache_bytes_unit"), "G");
    assert_eq!(input_value(&html, "folder_zip_max_bytes"), "128M");
    assert_eq!(input_value(&html, "folder_zip_max_bytes_value"), "128");
    assert_eq!(selected_option(&html, "folder_zip_max_bytes_unit"), "M");
    assert_eq!(input_value(&html, "format_max_output_bytes"), "16M");
    assert_eq!(input_value(&html, "format_max_output_bytes_value"), "16");
    assert_eq!(selected_option(&html, "format_max_output_bytes_unit"), "M");
    assert_eq!(input_value(&html, "format_max_concurrency"), "3");
    assert_eq!(input_value(&html, "max_connections"), "901");
    assert_eq!(input_value(&html, "connection_read_timeout_secs"), "37");
    assert_eq!(input_value(&html, "archive_extract_concurrency"), "11");
    assert_eq!(input_value(&html, "search_concurrency"), "13");
    assert_eq!(input_value(&html, "package_concurrency"), "7");
    assert_eq!(input_value(&html, "task_queue_limit"), "19");
    assert_eq!(input_value(&html, "task_wait_timeout_secs"), "23");
    assert_eq!(input_value(&html, "tls_cert_path"), "/stored/cert.pem");
    assert_eq!(input_value(&html, "tls_key_path"), "/stored/key.pem");
    assert!(is_checked(&html, "verbose"));

    // Guard 5: baseline values match the persisted profile (the confirm
    // dialog's change detection depends on these exact keys).
    let expected_baseline = serde_json::json!({
        "archive_cache_bytes": "3G",
        "archive_max_bytes": "150M",
        "archive_max_depth": "3",
        "archive_max_entries": "1234",
        "archive_max_entry_bytes": "50M",
        "archive_max_extracted_bytes": "2G",
        "export_max_bytes": "3M",
        "export_max_depth": "3",
        "export_max_pages": "11",
        "folder_zip_max_bytes": "128M",
        "format_max_concurrency": "3",
        "format_max_output_bytes": "16M",
        "archive_extract_concurrency": "11",
        "connection_read_timeout_secs": "37",
        "host": "0.0.0.0",
        "max_preview": "7K",
        "max_connections": "901",
        "package_concurrency": "7",
        "port": "9100",
        "search_concurrency": "13",
        "task_queue_limit": "19",
        "task_wait_timeout_secs": "23",
        "tls_cert_path": "/stored/cert.pem",
        "tls_key_path": "/stored/key.pem",
        "verbose": "true",
    });
    assert_eq!(baseline, expected_baseline);
}

#[test]
fn overlay_and_defaults_cover_every_persisted_field() {
    let stored = full_stored();
    let roots = stored_roots(&stored);
    let defaults = EffectiveSettings::from_cli(&cli(&["mirador"]), Path::new("/default/root"));
    let stored_json = serde_json::to_value(&stored).unwrap();

    // overlay_stored: every field in FIELD_COVERAGE must follow the stored
    // profile (plugins/TLS always from stored; roots from the caller root set).
    let overlaid = defaults.overlay_stored(&stored, roots.clone());
    let overlaid_json = serde_json::to_value(&overlaid).unwrap();
    for entry in FIELD_COVERAGE {
        if entry.field == "roots" {
            assert_eq!(
                overlaid.roots, roots,
                "overlay_stored must use the given roots"
            );
            continue;
        }
        assert_eq!(
            overlaid_json[entry.field], stored_json[entry.field],
            "overlay_stored did not carry field {}",
            entry.field
        );
    }

    // with_defaults: a sparse profile is filled from the defaults for ordinary
    // scalar fields; plugins/roots/TLS keep the stored (absent) values.
    let defaults_stored = defaults.to_stored();
    let defaults_json = serde_json::to_value(&defaults_stored).unwrap();
    let sparse = StoredSettings::default();
    let merged = sparse.with_defaults(&defaults_stored);
    let merged_json = serde_json::to_value(&merged).unwrap();
    for entry in FIELD_COVERAGE {
        match entry.field {
            "plugins" => assert!(merged.plugins.is_empty(), "plugins stay stored"),
            "roots" => assert!(merged.roots.is_none(), "roots stay caller-specific"),
            "tls_cert" => assert_eq!(merged.tls_cert, None, "TLS stays stored"),
            "tls_key" => assert_eq!(merged.tls_key, None, "TLS stays stored"),
            _ => assert_eq!(
                merged_json[entry.field], defaults_json[entry.field],
                "with_defaults did not fill field {}",
                entry.field
            ),
        }
    }

    // Stored non-default values win over defaults for every field.
    let merged_full = stored.with_defaults(&defaults_stored);
    assert_eq!(
        serde_json::to_value(&merged_full).unwrap(),
        stored_json,
        "with_defaults must keep every stored field"
    );
}

/// Sanity check that a root set built from the fixture is valid for the
/// serialization guard above.
#[test]
fn documented_field_list_matches_settings_structs() {
    let _ = RootEntry::new(RootName::parse("docs").unwrap(), "/stored/docs".into());
    let expected: BTreeSet<&str> = FIELD_COVERAGE.iter().map(|entry| entry.field).collect();
    assert_eq!(expected.len(), 27);
    for field in [
        "host",
        "port",
        "plugins",
        "roots",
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
        "verbose",
    ] {
        assert!(expected.contains(field), "missing documented field {field}");
    }
}
