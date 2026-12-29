use std::time::{SystemTime, UNIX_EPOCH};

use mirador::instance::{InstanceLocation, RuntimeContext};
use mirador::settings_link::{
    LINK_TTL, LinkRecord, generate_at_path, generate_in_dir, link_path_in, link_url, load_active,
    now_unix, origin_reachable, revoke, revoke_if_hash, validate_active,
};

use super::support::touch;

fn sha256_hex(text: &str) -> String {
    use sha2::{Digest, Sha256};
    use std::fmt::Write as _;
    let digest = Sha256::digest(text.as_bytes());
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

fn is_lower_hex(text: &str) -> bool {
    text.chars()
        .all(|ch| ch.is_ascii_hexdigit() && !ch.is_ascii_uppercase())
}

#[test]
fn link_generation_uses_ten_minute_ttl_and_hashed_token() {
    let dir = tempfile::tempdir().unwrap();
    let link_path = link_path_in(dir.path());
    assert_eq!(link_path, dir.path().join("settings-link.toml"));
    assert_eq!(LINK_TTL.as_secs(), 600);
    assert_eq!(LINK_TTL.as_secs() / 60, 10);

    let generated = generate_in_dir(dir.path()).unwrap();
    assert_eq!(generated.token.len(), 64);
    assert!(is_lower_hex(&generated.token), "{}", generated.token);
    let now = now_unix();
    assert!(generated.expires_unix > now);
    let ttl = generated.expires_unix.saturating_sub(now);
    assert!((590..=600).contains(&ttl), "ttl unexpectedly {ttl}");
    assert_eq!(generated.expires_label.len(), 19);
    assert_eq!(
        generated
            .expires_label
            .chars()
            .filter(|ch| *ch == ':')
            .count(),
        2
    );
    assert_eq!(
        generated
            .expires_label
            .chars()
            .filter(|ch| *ch == '-')
            .count(),
        2
    );
    assert_eq!(
        link_url("http://127.0.0.1:1234", &generated.token),
        format!(
            "http://127.0.0.1:1234/settings?__mirador=settings&access={}",
            generated.token
        )
    );
    assert_eq!(
        link_url("https://localhost:8443", "abc"),
        "https://localhost:8443/settings?__mirador=settings&access=abc"
    );

    let record = load_active(&link_path).expect("fresh link must be active");
    assert_eq!(record.hash, sha256_hex(&generated.token));
    assert_eq!(record.expires_unix, generated.expires_unix);
    let text = std::fs::read_to_string(&link_path).unwrap();
    assert!(text.contains(&record.hash), "{text}");
    assert!(text.contains("expires_unix"), "{text}");
    assert!(
        !text.contains(&generated.token),
        "raw token must not be stored: {text}"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&link_path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "link file must stay owner-only");
    }
}

#[test]
fn link_is_reusable_within_ttl_and_replaced_by_new_generation() {
    let dir = tempfile::tempdir().unwrap();
    let path = link_path_in(dir.path());
    let first = generate_in_dir(dir.path()).unwrap();
    assert!(validate_active(&path, &first.token).is_some());
    assert!(validate_active(&path, "wrong").is_none());
    assert!(path.exists(), "a wrong token leaves the link intact");
    assert!(validate_active(&path, &first.token).is_some());

    let second = generate_in_dir(dir.path()).unwrap();
    assert_ne!(first.token, second.token);
    assert!(validate_active(&path, &first.token).is_none());
    assert!(validate_active(&path, &second.token).is_some());
    assert!(path.exists());

    let third = generate_in_dir(dir.path()).unwrap();
    assert!(validate_active(&path, &second.token).is_none());
    assert!(validate_active(&path, &third.token).is_some());
    revoke(&path).unwrap();
    assert!(!path.exists());
    assert!(validate_active(&path, &third.token).is_none());
    assert!(load_active(&path).is_none());
    revoke(&path).unwrap();
}

#[test]
fn expired_and_malformed_links_are_rejected() {
    let dir = tempfile::tempdir().unwrap();
    let path = link_path_in(dir.path());
    let generated = generate_in_dir(dir.path()).unwrap();
    let hash = sha256_hex(&generated.token);

    let expired = LinkRecord {
        hash: hash.clone(),
        expires_unix: now_unix().saturating_sub(1),
    };
    touch(&path, &toml::to_string(&expired).unwrap());
    assert!(load_active(&path).is_none());
    assert!(validate_active(&path, &generated.token).is_none());
    assert!(!path.exists(), "expired link is removed during validation");

    let boundary = LinkRecord {
        hash: hash.clone(),
        expires_unix: now_unix(),
    };
    touch(&path, &toml::to_string(&boundary).unwrap());
    assert!(validate_active(&path, &generated.token).is_none());
    assert!(!path.exists(), "expiry uses <= now");

    let future = LinkRecord {
        hash,
        expires_unix: now_unix() + 60,
    };
    touch(&path, &toml::to_string(&future).unwrap());
    assert!(load_active(&path).is_some());
    assert!(validate_active(&path, &generated.token).is_some());
    assert!(path.exists());

    touch(&path, "not = [valid");
    assert!(load_active(&path).is_none());
    assert!(validate_active(&path, &generated.token).is_none());
    assert!(
        path.exists(),
        "a malformed link file is not removed by validation"
    );
    assert!(validate_active(&path, "").is_none());

    let missing = link_path_in(&dir.path().join("missing"));
    assert!(load_active(&missing).is_none());
    assert!(validate_active(&missing, "token").is_none());
}

#[test]
fn revoke_if_hash_protects_a_newer_link() {
    let dir = tempfile::tempdir().unwrap();
    let path = link_path_in(dir.path());
    let first = generate_in_dir(dir.path()).unwrap();
    let first_hash = sha256_hex(&first.token);
    let second = generate_in_dir(dir.path()).unwrap();
    let second_hash = sha256_hex(&second.token);

    assert!(!revoke_if_hash(&path, &first_hash).unwrap());
    assert!(path.exists());
    assert!(validate_active(&path, &second.token).is_some());
    assert!(revoke_if_hash(&path, &second_hash).unwrap());
    assert!(!path.exists());
    assert!(validate_active(&path, &second.token).is_none());
    assert!(!revoke_if_hash(&path, &second_hash).unwrap());

    touch(&path, "not = [valid");
    assert!(!revoke_if_hash(&path, "anything").unwrap());
    assert!(path.exists());
    revoke(&path).unwrap();
    assert!(!path.exists());
    revoke(&path).unwrap();

    let nested = dir.path().join("nested/deeper/settings-link.toml");
    let generated = generate_at_path(&nested).unwrap();
    assert!(nested.is_file());
    assert!(validate_active(&nested, &generated.token).is_some());
}

#[test]
fn link_paths_and_origin_reachability_helpers() {
    let dir = tempfile::tempdir().unwrap();
    let location = InstanceLocation {
        config_id: "unit".to_string(),
        config_dir: dir.path().to_path_buf(),
        name: "unit".to_string(),
    };
    assert_eq!(location.link_path(), link_path_in(dir.path()));
    let ctx = RuntimeContext::new(
        dir.path().to_path_buf(),
        mirador::roots::RootSet::single_default(dir.path().to_path_buf()),
        "abcd2345".to_string(),
        dir.path().join("run/locks/abcd2345.lock"),
        location,
    );
    assert_eq!(ctx.link_path(), dir.path().join("settings-link.toml"));

    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    assert!(origin_reachable(&format!("http://127.0.0.1:{port}")));
    assert!(origin_reachable(&format!(
        "http://127.0.0.1:{port}/settings?__mirador=settings"
    )));
    drop(listener);
    assert!(!origin_reachable(&format!("http://127.0.0.1:{port}")));
    for malformed in [
        "",
        "not-an-origin",
        "http://",
        "http://:80",
        "ftp://127.0.0.1:1",
        "://127.0.0.1:1",
    ] {
        assert!(!origin_reachable(malformed), "{malformed:?}");
    }

    let now = now_unix();
    let system = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs();
    assert!(now.abs_diff(system) <= 2);
}
