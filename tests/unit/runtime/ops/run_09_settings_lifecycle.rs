use mirador::test_support::fsutil::{LockMode, acquire_lock, open_lock};
use mirador::test_support::instance::{
    InstanceLock, list_live_instances, read_runtime_record, request_restart,
    restart_request_pending, settings_origin_path, settings_process_lock_path, settings_unit_key,
    take_restart_request, update_runtime_settings_origin, write_runtime, write_settings_origin,
};
use mirador::test_support::settings_link::{
    generate_in_dir, link_path_in, load_active, revoke, revoke_if_hash, validate_active,
};

use super::support::{record, sha256_hex};

#[test]
fn restart_request_round_trip_and_take_removes_the_file() {
    crate::shared::assert_restart_request_round_trip();
}

#[test]
fn cleanup_preserves_a_live_restart_request_and_removes_stale_ones() {
    crate::shared::assert_cleanup_preserves_live_restart_request();
}

#[test]
fn restart_sequence_takes_the_request_and_clears_settings_origin() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let config = base.join("instances/unit");
    std::fs::create_dir_all(&config).unwrap();
    let lock = InstanceLock::acquire_code(base, "abcd2345").unwrap();
    let mut rec = record("abcd2345", &config, lock.path(), 10);
    rec.settings_origin = "http://127.0.0.1:9999".to_string();
    rec.settings_port = Some(9999);
    let guard = write_runtime(base, &rec).unwrap();
    assert_eq!(
        read_runtime_record(base, "abcd2345")
            .unwrap()
            .settings_origin,
        "http://127.0.0.1:9999"
    );

    request_restart(base, "abcd2345", Some("unit")).unwrap();
    assert_eq!(
        take_restart_request(base, "abcd2345"),
        Some(Some("unit".to_string()))
    );
    update_runtime_settings_origin(base, "abcd2345", "", None).unwrap();
    let cleared = read_runtime_record(base, "abcd2345").unwrap();
    assert_eq!(cleared.settings_origin, "");
    assert_eq!(cleared.settings_port, None);
    assert!(!restart_request_pending(base, "abcd2345"));

    // Clearing the origin on a missing/corrupt record is a no-op.
    update_runtime_settings_origin(base, "wxyz6789", "", None).unwrap();
    drop(guard);
    drop(lock);
}

#[test]
fn settings_origin_follows_the_live_settings_process_and_clears_when_it_is_gone() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let config = base.join("instances/unit");
    std::fs::create_dir_all(&config).unwrap();
    let lock = InstanceLock::acquire_code(base, "abcd2345").unwrap();
    let mut rec = record("abcd2345", &config, lock.path(), 10);
    rec.profile = Some("unit".to_string());
    rec.settings_origin = "http://127.0.0.1:1111".to_string();
    rec.settings_port = Some(1111);
    let _guard = write_runtime(base, &rec).unwrap();

    // No settings process lock: a stale origin recorded in the runtime file
    // is cleared and persisted instead of being reported by instances.
    let records = list_live_instances(base);
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].settings_origin, "");
    assert_eq!(records[0].settings_port, None);
    assert_eq!(
        read_runtime_record(base, "abcd2345")
            .unwrap()
            .settings_origin,
        ""
    );

    // A live settings process publishes its origin through the stable key;
    // list_live_instances reports it even if the runtime record did not carry
    // it (stopped-state settings page opened before the unit started).
    let key = settings_unit_key("unit");
    let settings_lock_path = settings_process_lock_path(base, &key);
    std::fs::create_dir_all(settings_lock_path.parent().unwrap()).unwrap();
    let settings_lock = open_lock(&settings_lock_path).unwrap();
    acquire_lock(&settings_lock, LockMode::Immediate).unwrap();
    write_settings_origin(base, &key, "http://127.0.0.1:2222", 2222).unwrap();
    let records = list_live_instances(base);
    assert_eq!(records[0].settings_origin, "http://127.0.0.1:2222");
    assert_eq!(records[0].settings_port, Some(2222));
    assert_eq!(
        read_runtime_record(base, "abcd2345")
            .unwrap()
            .settings_origin,
        "http://127.0.0.1:2222"
    );

    // The settings process dies without unwinding: the next instances pass
    // clears the origin, removes the stale origin file and persists the clear.
    drop(settings_lock);
    let records = list_live_instances(base);
    assert_eq!(records[0].settings_origin, "");
    assert_eq!(records[0].settings_port, None);
    assert_eq!(
        read_runtime_record(base, "abcd2345")
            .unwrap()
            .settings_origin,
        ""
    );
    assert!(!settings_origin_path(base, &key).exists());
    drop(lock);
}

#[test]
fn revoking_the_link_invalidates_old_tokens_and_keeps_newer_links() {
    let dir = tempfile::tempdir().unwrap();
    let path = link_path_in(dir.path());
    let first = generate_in_dir(dir.path()).unwrap();
    let first_hash = sha256_hex(&first.token);
    assert!(validate_active(&path, &first.token).is_some());

    // Save-and-restart revokes the link outright.
    revoke(&path).unwrap();
    assert!(!path.exists());
    assert!(load_active(&path).is_none());
    assert!(validate_active(&path, &first.token).is_none());
    revoke(&path).unwrap();

    // An exiting older settings process only removes the link it created.
    let old = generate_in_dir(dir.path()).unwrap();
    let old_hash = sha256_hex(&old.token);
    let fresh = generate_in_dir(dir.path()).unwrap();
    let fresh_hash = sha256_hex(&fresh.token);
    assert!(!revoke_if_hash(&path, &old_hash).unwrap());
    assert!(validate_active(&path, &fresh.token).is_some());
    assert!(revoke_if_hash(&path, &fresh_hash).unwrap());
    assert!(validate_active(&path, &fresh.token).is_none());
    assert!(!revoke_if_hash(&path, &first_hash).unwrap());
    assert!(!path.exists());
}
