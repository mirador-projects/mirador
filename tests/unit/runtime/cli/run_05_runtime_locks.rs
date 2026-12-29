use std::path::Path;

use mirador::instance::{
    InstanceLock, RunUnitLock, RuntimeRecord, cleanup_stale_runtime, find_live_run_unit,
    generate_code, list_live_instances, location_for_run_unit, lock_path_for_code,
    read_runtime_record, read_runtime_record_unchecked, request_restart, restart_request_path,
    restart_request_pending, run_dir, runtime_lock_held, settings_process_lock_path,
    settings_ready_path, settings_stop_path, take_restart_request, write_runtime,
};
use mirador::roots::RootSet;

use super::support::{minimal_root, touch};

fn record(code: &str, config_dir: &Path, lock_path: &Path, started: u64) -> RuntimeRecord {
    RuntimeRecord {
        code: code.to_string(),
        profile: Some("unit".to_string()),
        pid: 4242,
        started_unix: started,
        version: "test".to_string(),
        roots: RootSet::single_default("/tmp/root".into()),
        default_root: None,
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

fn write_record_file(base: &Path, rec: &RuntimeRecord) -> std::path::PathBuf {
    let path = run_dir(base).join(format!("{}.toml", rec.code));
    touch(&path, &toml::to_string_pretty(rec).unwrap());
    path
}

#[test]
fn instance_lock_excludes_second_holder_and_removes_file_on_drop() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let first = InstanceLock::acquire_code(base, "abcd2345").unwrap();
    let lock_path = lock_path_for_code(base, "abcd2345");
    assert_eq!(lock_path, base.join("run/locks/abcd2345.lock"));
    assert_eq!(first.path(), lock_path);
    assert!(lock_path.is_file());
    assert!(runtime_lock_held(&lock_path));

    let error = InstanceLock::acquire_code(base, "abcd2345")
        .err()
        .expect("second instance lock must fail")
        .to_string();
    assert!(error.contains("锁已被占用"), "{error}");
    assert!(error.contains("abcd2345"), "{error}");

    let other = InstanceLock::acquire_code(base, "wxyz6789").unwrap();
    assert!(lock_path_for_code(base, "wxyz6789").is_file());
    drop(other);
    assert!(!lock_path_for_code(base, "wxyz6789").exists());

    drop(first);
    assert!(!lock_path.exists(), "instance lock file is removed on drop");
    assert!(!runtime_lock_held(&lock_path));
    let again = InstanceLock::acquire_code(base, "abcd2345").unwrap();
    assert!(runtime_lock_held(&lock_path));
    drop(again);
}

#[test]
fn records_require_valid_code_matching_name_and_a_held_lock() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let config = base.join("instances/unit");
    std::fs::create_dir_all(&config).unwrap();
    let lock = InstanceLock::acquire_code(base, "abcd2345").unwrap();
    let rec = record("abcd2345", &config, lock.path(), 77);
    let guard = write_runtime(base, &rec).unwrap();

    assert!(read_runtime_record(base, "abcd2345").is_some());
    assert!(read_runtime_record_unchecked(base, "abcd2345").is_some());

    for invalid in [
        "abcd2",
        "ABCD2345",
        "abcd-345",
        "abcd/345",
        "../abcd2345",
        "abcdefghijklmnopq",
    ] {
        assert!(
            read_runtime_record(base, invalid).is_none(),
            "invalid code {invalid:?} must be rejected"
        );
        assert!(
            read_runtime_record_unchecked(base, invalid).is_none(),
            "unchecked invalid code {invalid:?} must be rejected"
        );
    }
    assert!(read_runtime_record(base, "wxyz6789").is_none());
    assert!(read_runtime_record(base, "abcd23").is_none());
    assert!(read_runtime_record(base, "abcdefgh12345678").is_none());

    // A record whose embedded code does not match its filename is rejected.
    let mismatch = record("wxyz6789", &config, lock.path(), 77);
    let mismatch_path = run_dir(base).join("abcd2345.toml");
    touch(&mismatch_path, &toml::to_string_pretty(&mismatch).unwrap());
    assert!(read_runtime_record(base, "abcd2345").is_none());
    std::fs::remove_file(&mismatch_path).unwrap();

    // A valid record with no held lock is stale and gets removed on read.
    let stale = record(
        "stale234",
        &config,
        &lock_path_for_code(base, "stale234"),
        1,
    );
    let stale_path = write_record_file(base, &stale);
    let stale_lock = lock_path_for_code(base, "stale234");
    touch(&stale_lock, "");
    assert!(read_runtime_record(base, "stale234").is_none());
    assert!(!stale_path.exists());
    assert!(!stale_lock.exists());

    drop(guard);
    assert!(read_runtime_record(base, "abcd2345").is_none());
    drop(lock);
}

#[test]
fn cleanup_removes_dead_corrupt_temp_and_orphan_links_but_keeps_live() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let root = minimal_root(base);
    assert!(root.is_dir());
    let config = base.join("instances/live");
    std::fs::create_dir_all(&config).unwrap();
    let lock = InstanceLock::acquire_code(base, "live2345").unwrap();
    let live = record("live2345", &config, lock.path(), 10);
    let guard = write_runtime(base, &live).unwrap();
    touch(
        &run_dir(base).join("live2345.link.toml"),
        "legacy-live-link",
    );
    touch(&run_dir(base).join("live2345.lock"), "legacy-live-lock");

    let dead = record(
        "dead2345",
        &config,
        &lock_path_for_code(base, "dead2345"),
        5,
    );
    let dead_path = write_record_file(base, &dead);
    let dead_lock = lock_path_for_code(base, "dead2345");
    touch(&dead_lock, "");
    let corrupt = run_dir(base).join("corrupt.toml");
    touch(&corrupt, "not = [valid");
    let temp = run_dir(base).join("leftover.toml.tmp");
    touch(&temp, "partial");
    let orphan_link = run_dir(base).join("orphan.link.toml");
    touch(&orphan_link, "orphan");
    let orphan_link_lock = run_dir(base).join("orphan.link.lock");
    touch(&orphan_link_lock, "orphan");
    let orphan_lock = run_dir(base).join("orphan.lock");
    touch(&orphan_lock, "orphan");
    let unrelated = run_dir(base).join("notes.txt");
    touch(&unrelated, "keep");
    let restart = restart_request_path(base, "live2345");
    request_restart(base, "live2345", Some("live2345")).unwrap();
    let dead_restart = restart_request_path(base, "dead2345");
    request_restart(base, "dead2345", Some("dead")).unwrap();
    assert!(restart_request_pending(base, "live2345"));

    cleanup_stale_runtime(base);
    assert!(!dead_path.exists(), "dead record must be removed");
    assert!(!dead_lock.exists(), "dead record lock must be removed");
    assert!(!corrupt.exists(), "malformed TOML must be removed");
    assert!(!temp.exists(), "*.tmp files must be removed");
    assert!(!orphan_link.exists(), "orphan .link.toml must be removed");
    assert!(
        !orphan_link_lock.exists(),
        "orphan link's with_extension(lock) sibling must be removed"
    );
    assert!(
        orphan_lock.exists(),
        "an orphan <code>.lock without a .link.toml is not cleaned"
    );
    assert!(unrelated.exists(), "unrelated files are left alone");
    assert!(
        restart.exists(),
        "a pending restart request for a live code must survive cleanup"
    );
    assert!(
        !dead_restart.exists(),
        "a restart request whose code is not live is removed"
    );

    assert!(run_dir(base).join("live2345.toml").exists());
    assert!(run_dir(base).join("live2345.link.toml").exists());
    assert!(run_dir(base).join("live2345.lock").exists());
    assert!(lock_path_for_code(base, "live2345").exists());
    let live_codes: Vec<String> = list_live_instances(base)
        .into_iter()
        .map(|record| record.code)
        .collect();
    assert_eq!(live_codes, vec!["live2345".to_string()]);

    drop(guard);
    drop(lock);
    cleanup_stale_runtime(base);
    assert!(!run_dir(base).join("live2345.toml").exists());
    assert!(!run_dir(base).join("live2345.link.toml").exists());
    assert!(
        !restart.exists(),
        "the restart request is removed once its code is no longer live"
    );
    assert!(
        run_dir(base).join("live2345.lock").exists(),
        "orphan <code>.lock is not removed without a .link.toml"
    );
    assert!(!lock_path_for_code(base, "live2345").exists());

    // Cleaning a config directory with no run/ directory is a no-op.
    let empty = tempfile::tempdir().unwrap();
    cleanup_stale_runtime(empty.path());
}

#[test]
fn list_live_instances_sorts_records_and_find_matches_config_dir() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    std::fs::create_dir_all(base.join("instances/alpha")).unwrap();
    std::fs::create_dir_all(base.join("instances/beta")).unwrap();
    std::fs::create_dir_all(base.join("instances/gamma")).unwrap();
    let alpha = std::fs::canonicalize(base.join("instances/alpha")).unwrap();
    let beta = std::fs::canonicalize(base.join("instances/beta")).unwrap();
    let gamma = std::fs::canonicalize(base.join("instances/gamma")).unwrap();

    let lock_b = InstanceLock::acquire_code(base, "bbbb2345").unwrap();
    let guard_b = write_runtime(base, &record("bbbb2345", &alpha, lock_b.path(), 10)).unwrap();
    let lock_a = InstanceLock::acquire_code(base, "aaaa2345").unwrap();
    let guard_a = write_runtime(base, &record("aaaa2345", &beta, lock_a.path(), 10)).unwrap();
    let lock_c = InstanceLock::acquire_code(base, "cccc2345").unwrap();
    let guard_c = write_runtime(base, &record("cccc2345", &gamma, lock_c.path(), 20)).unwrap();
    // A link file in run/ is not a runtime record.
    touch(&run_dir(base).join("dddd2345.link.toml"), "link");
    touch(&run_dir(base).join("dddd2345.toml"), "not a runtime record");
    // Restart request mailboxes are skipped even when their name ends in .toml.
    touch(
        &run_dir(base).join("eeee2345.restart.toml"),
        "profile = \"unit\"\n",
    );

    let codes: Vec<String> = list_live_instances(base)
        .into_iter()
        .map(|record| record.code)
        .collect();
    assert_eq!(
        codes,
        vec![
            "aaaa2345".to_string(),
            "bbbb2345".to_string(),
            "cccc2345".to_string()
        ]
    );
    assert_eq!(find_live_run_unit(base, "alpha").unwrap().code, "bbbb2345");
    assert_eq!(find_live_run_unit(base, "beta").unwrap().code, "aaaa2345");
    assert_eq!(find_live_run_unit(base, "gamma").unwrap().code, "cccc2345");
    assert!(find_live_run_unit(base, "missing").is_none());
    assert!(find_live_run_unit(base, "bad name").is_none());

    drop(guard_a);
    drop(guard_b);
    drop(guard_c);
    drop(lock_a);
    drop(lock_b);
    drop(lock_c);
}

#[test]
fn generate_code_uses_the_short_unambiguous_alphabet() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    std::fs::create_dir_all(run_dir(base)).unwrap();
    let alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
    let mut seen = std::collections::BTreeSet::new();
    for _ in 0..16 {
        let code = generate_code(base);
        assert_eq!(code.len(), 8, "code {code:?}");
        for ch in code.chars() {
            assert!(alphabet.contains(ch), "unexpected char {ch} in {code}");
            assert!(!matches!(ch, 'i' | 'l' | 'o' | '0' | '1'), "{code}");
        }
        assert!(!run_dir(base).join(format!("{code}.toml")).exists());
        assert!(seen.insert(code.clone()), "code collision {code}");
        touch(&run_dir(base).join(format!("{code}.toml")), "occupied");
    }
}

#[test]
fn restart_request_round_trip_and_take_removes_the_file() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    std::fs::create_dir_all(run_dir(base)).unwrap();
    let path = restart_request_path(base, "abcd2345");
    assert_eq!(path, base.join("run/abcd2345.restart.toml"));
    assert!(!restart_request_pending(base, "abcd2345"));
    assert!(take_restart_request(base, "abcd2345").is_none());

    request_restart(base, "abcd2345", Some("unit")).unwrap();
    assert!(restart_request_pending(base, "abcd2345"));
    assert!(path.is_file());
    assert_eq!(
        take_restart_request(base, "abcd2345"),
        Some(Some("unit".to_string()))
    );
    assert!(!restart_request_pending(base, "abcd2345"));
    assert!(!path.exists());
    assert!(take_restart_request(base, "abcd2345").is_none());

    request_restart(base, "abcd2345", None).unwrap();
    assert_eq!(take_restart_request(base, "abcd2345"), Some(None));

    // Corrupt request files still trigger a request with the default profile.
    touch(&path, "not = [valid");
    assert!(restart_request_pending(base, "abcd2345"));
    assert_eq!(take_restart_request(base, "abcd2345"), Some(None));
    assert!(!path.exists());
}

#[test]
fn cleanup_preserves_live_restart_requests_and_removes_dead_ones() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let config = base.join("instances/live");
    std::fs::create_dir_all(&config).unwrap();
    let lock = InstanceLock::acquire_code(base, "abcd2345").unwrap();
    let rec = record("abcd2345", &config, lock.path(), 10);
    let guard = write_runtime(base, &rec).unwrap();
    request_restart(base, "abcd2345", Some("unit")).unwrap();
    request_restart(base, "dead2345", Some("dead")).unwrap();
    let live_request = restart_request_path(base, "abcd2345");
    let dead_request = restart_request_path(base, "dead2345");
    cleanup_stale_runtime(base);
    assert!(
        live_request.is_file() && restart_request_pending(base, "abcd2345"),
        "a live code keeps its pending restart request through cleanup"
    );
    assert!(
        !dead_request.exists(),
        "a restart request for a dead code is cleaned up"
    );
    drop(guard);
    drop(lock);
    cleanup_stale_runtime(base);
    assert!(
        !live_request.exists(),
        "the request is removed after its code stops being live"
    );
}

#[test]
fn runtime_artifact_paths_are_scoped_to_code_or_unit() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    assert_eq!(run_dir(base), base.join("run"));
    assert_eq!(
        lock_path_for_code(base, "abcd2345"),
        base.join("run/locks/abcd2345.lock")
    );
    assert_eq!(
        settings_stop_path(base, "abcd2345"),
        base.join("run/abcd2345.settings.stop")
    );
    assert_eq!(
        settings_ready_path(base, "abcd2345"),
        base.join("run/abcd2345.settings.ready")
    );
    assert_eq!(
        settings_process_lock_path(base, "abcd2345"),
        base.join("run/locks/settings-abcd2345.lock")
    );
    assert_eq!(
        restart_request_path(base, "abcd2345"),
        base.join("run/abcd2345.restart.toml")
    );
    let location = location_for_run_unit(base, "unit").unwrap();
    assert_eq!(
        location.link_path(),
        base.join("instances/unit/settings-link.toml")
    );
    assert_eq!(location.tls_dir(), base.join("instances/unit/tls"));
    let lock = RunUnitLock::acquire(&location).unwrap();
    assert!(runtime_lock_held(&location.config_dir.join("run.lock")));
    drop(lock);
    assert!(!runtime_lock_held(&location.config_dir.join("run.lock")));
}
