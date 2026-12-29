use std::collections::BTreeMap;
use std::path::Path;

use mirador::instance::{
    InstanceLock, RunUnitLock, RuntimeRecord, find_live_run_unit, list_live_instances,
    location_for_run_unit, lock_path_for_code, read_runtime_record, read_runtime_record_unchecked,
    run_dir, runtime_lock_held, write_runtime,
};
use mirador::roots::{RootMap, RootSet};
use mirador::settings::{
    EffectiveSettings, StoredSettings, apply_stored, explicit_flags, load_stored_from,
    save_stored_to,
};

use super::support::{minimal_root, parse_cli, raw_args};

fn record(
    _base: &Path,
    code: &str,
    config_dir: &Path,
    lock_path: &Path,
    started: u64,
) -> RuntimeRecord {
    RuntimeRecord {
        code: code.to_string(),
        profile: Some(
            config_dir
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("unit")
                .to_string(),
        ),
        pid: 4242,
        started_unix: started,
        version: "test".to_string(),
        roots: RootSet::single_default("/tmp/root".into()),
        default_root: Some("/tmp".to_string()),
        config_id: Some("unit".to_string()),
        config_dir: Some(config_dir.to_string_lossy().to_string()),
        settings_path: Some(
            config_dir
                .join("settings.toml")
                .to_string_lossy()
                .to_string(),
        ),
        lock_path: lock_path.to_string_lossy().to_string(),
        main_origin: "http://127.0.0.1:9000".to_string(),
        main_port: 9000,
        settings_origin: String::new(),
        settings_port: None,
        effective: None,
    }
}

#[test]
fn run_unit_lock_creates_layout_conflicts_and_survives_release() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let location = location_for_run_unit(base, "unit").unwrap();
    assert!(!location.config_dir.exists());
    let first = RunUnitLock::acquire(&location).unwrap();
    assert!(location.config_dir.is_dir());
    let lock_file = location.config_dir.join("run.lock");
    assert!(lock_file.is_file(), "locking must create run.lock");
    assert!(runtime_lock_held(&lock_file));

    let error = RunUnitLock::acquire(&location)
        .err()
        .expect("second holder must fail")
        .to_string();
    assert!(error.contains("运行单元 unit 已在运行"), "{error}");
    // A held run.lock without a live runtime record is not reported as live.
    assert!(list_live_instances(base).is_empty());
    assert!(find_live_run_unit(base, "unit").is_none());

    drop(first);
    assert!(lock_file.exists(), "run.lock is intentionally kept");
    assert!(!runtime_lock_held(&lock_file));
    let second = RunUnitLock::acquire(&location).unwrap();
    assert!(runtime_lock_held(&lock_file));
    drop(second);
    assert!(!runtime_lock_held(&lock_file));
}

#[test]
fn live_runtime_record_is_found_by_run_unit_name_and_settings_stay_untouched() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let location = location_for_run_unit(base, "unit").unwrap();
    std::fs::create_dir_all(&location.config_dir).unwrap();
    let canonical_dir = std::fs::canonicalize(&location.config_dir).unwrap();
    let settings = StoredSettings {
        max_preview: Some("7K".to_string()),
        ..Default::default()
    };
    save_stored_to(&location.settings_path(), &settings).unwrap();

    let lock = InstanceLock::acquire_code(base, "abcd2345").unwrap();
    let rec = record(base, "abcd2345", &canonical_dir, lock.path(), 10);
    let guard = write_runtime(base, &rec).unwrap();

    let found = find_live_run_unit(base, "unit").expect("live unit must be found");
    assert_eq!(found.code, "abcd2345");
    assert_eq!(found.main_origin, "http://127.0.0.1:9000");
    assert_eq!(
        Path::new(found.config_dir.as_deref().unwrap()),
        canonical_dir
    );
    assert!(find_live_run_unit(base, "other").is_none());
    assert!(find_live_run_unit(base, "bad name").is_none());
    assert_eq!(list_live_instances(base).len(), 1);
    // The same-name rerun path treats this record as "already running" and
    // therefore never rewrites the stored configuration.
    let on_disk = load_stored_from(&location.settings_path());
    assert_eq!(on_disk.max_preview.as_deref(), Some("7K"));

    drop(guard);
    drop(lock);
    assert!(find_live_run_unit(base, "unit").is_none());
    // The stale record is removed lazily on discovery.
    assert!(!run_dir(base).join("abcd2345.toml").exists());
    assert!(!lock_path_for_code(base, "abcd2345").exists());
}

#[test]
fn runtime_record_write_read_and_guard_cover_every_field() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let root = minimal_root(base);
    let root = std::fs::canonicalize(root).unwrap();
    let location = location_for_run_unit(base, "unit").unwrap();
    std::fs::create_dir_all(&location.config_dir).unwrap();
    let canonical_dir = std::fs::canonicalize(&location.config_dir).unwrap();
    let lock = InstanceLock::acquire_code(base, "wxyz6789").unwrap();
    let effective = EffectiveSettings::from_cli(
        &parse_cli(&["--max-preview", "7K", "--format-max-concurrency", "3"]),
        &root,
    );
    let mut rec = record(base, "wxyz6789", &canonical_dir, lock.path(), 123);
    rec.roots = RootSet::single_default(root.clone());
    rec.profile = Some("unit".to_string());
    rec.config_id = Some("unit".to_string());
    rec.effective = Some(effective);
    rec.settings_origin = "http://127.0.0.1:9100".to_string();
    rec.settings_port = Some(9100);
    let guard = write_runtime(base, &rec).unwrap();
    assert_eq!(guard.path(), base.join("run").join("wxyz6789.toml"));
    let path = run_dir(base).join("wxyz6789.toml");
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.contains("code = \"wxyz6789\""), "{text}");
    assert!(text.contains("profile = \"unit\""), "{text}");
    assert!(
        text.contains("settings_origin = \"http://127.0.0.1:9100\""),
        "{text}"
    );
    for removed in ["html_port", "trusted", "security_level"] {
        assert!(
            !text.contains(removed),
            "runtime record must not carry {removed}: {text}"
        );
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "runtime records are written privately");
    }

    let read = read_runtime_record(base, "wxyz6789").expect("held lock must keep record live");
    assert_eq!(read.code, "wxyz6789");
    assert_eq!(read.pid, 4242);
    assert_eq!(read.started_unix, 123);
    assert_eq!(read.profile.as_deref(), Some("unit"));
    assert_eq!(read.roots.primary_path(), Some(root.as_path()));
    assert_eq!(read.default_root.as_deref(), Some("/tmp"));
    assert_eq!(read.config_id.as_deref(), Some("unit"));
    let canonical_text = canonical_dir.to_string_lossy().to_string();
    assert_eq!(read.config_dir.as_deref(), Some(canonical_text.as_str()));
    assert_eq!(read.main_port, 9000);
    assert_eq!(read.settings_port, Some(9100));
    let read_effective = read.effective.unwrap();
    assert_eq!(read_effective.max_preview, "7K");
    assert_eq!(read_effective.format_max_concurrency, 3);

    let unchecked =
        read_runtime_record_unchecked(base, "wxyz6789").expect("unchecked ignores lock state");
    assert_eq!(unchecked.code, "wxyz6789");
    drop(guard);
    assert!(!path.exists(), "guard removes the record on normal exit");
    assert!(read_runtime_record(base, "wxyz6789").is_none());
    assert!(read_runtime_record_unchecked(base, "wxyz6789").is_none());
    drop(lock);
}

#[test]
fn legacy_runtime_record_fields_are_ignored() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let lock = InstanceLock::acquire_code(base, "legacy23").unwrap();
    std::fs::create_dir_all(run_dir(base)).unwrap();
    let path = run_dir(base).join("legacy23.toml");
    let lock_path = lock
        .path()
        .display()
        .to_string()
        .replace('\\', "\\\\")
        .replace('"', "\\\"");
    let text = format!(
        "code = \"legacy23\"\npid = 1\nstarted_unix = 5\nversion = \"test\"\nroots = [{{ name = \"default\", path = \"/tmp/root\" }}]\nlock_path = \"{}\"\nmain_origin = \"http://127.0.0.1:9000\"\nmain_port = 9000\nhtml_port = 9001\nsettings_origin = \"\"\ntrusted = true\nsecurity_level = 0\n",
        lock_path
    );
    std::fs::write(&path, text).unwrap();
    let read = read_runtime_record(base, "legacy23").expect("legacy record must stay readable");
    assert_eq!(read.code, "legacy23");
    assert_eq!(read.main_port, 9000);
    let _ = std::fs::remove_file(&path);
    drop(lock);
}

#[test]
fn rerun_writeback_overwrites_explicit_values_and_keeps_plugins() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let root = minimal_root(base);
    let root = std::fs::canonicalize(root).unwrap();
    let location = location_for_run_unit(base, "unit").unwrap();
    let stored = StoredSettings {
        host: Some("127.0.0.1".to_string()),
        port: Some(9000),
        roots: Some(RootMap::single(
            "default",
            root.to_string_lossy().to_string(),
        )),
        max_preview: Some("7K".to_string()),
        format_max_concurrency: Some(3),
        archive_max_depth: Some(3),
        plugins: BTreeMap::from([("format-prettier".to_string(), false)]),
        ..Default::default()
    };
    save_stored_to(&location.settings_path(), &stored).unwrap();

    let args = ["--port", "9200", "--max-preview", "9K"];
    let mut cli = parse_cli(&args);
    let stored = load_stored_from(&location.settings_path());
    apply_stored(&mut cli, &stored, &explicit_flags(&raw_args(&args)));
    let mut effective = EffectiveSettings::from_cli(&cli, &root);
    effective.plugins = stored.plugins.clone();
    save_stored_to(&location.settings_path(), &effective.to_stored()).unwrap();

    let reloaded = load_stored_from(&location.settings_path());
    assert_eq!(reloaded.host.as_deref(), Some("127.0.0.1"));
    assert_eq!(reloaded.port, Some(9200));
    assert_eq!(reloaded.max_preview.as_deref(), Some("9K"));
    assert_eq!(reloaded.format_max_concurrency, Some(3));
    assert_eq!(reloaded.archive_max_depth, Some(3));
    let root_text = root.to_string_lossy().to_string();
    assert_eq!(
        reloaded
            .roots
            .as_ref()
            .and_then(|roots| roots.entries().first())
            .map(|(name, path)| (name.as_str(), path.as_str())),
        Some(("default", root_text.as_str()))
    );
    assert_eq!(reloaded.plugins.get("format-prettier"), Some(&false));
    let limits = reloaded.limits().unwrap();
    assert_eq!(limits.format.max_concurrency, 3);
    assert_eq!(limits.folder_zip.max_bytes, 256 * 1024 * 1024);
}
