use mirador::instance::{
    InstanceLock, read_runtime_record, request_restart, restart_request_pending,
    take_restart_request, update_runtime_settings_origin, write_runtime,
};
use mirador::settings_link::{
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
