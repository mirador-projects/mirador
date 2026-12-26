use std::time::Duration;

use axum::http::{Method, StatusCode};
use mirador::settings_link::{self, LinkRecord};

use super::harness::{CLEAN, Harness, Options, hash_token};

#[test]
fn link_ttl_reuse_replacement_expiry_and_revoke() {
    let dir = tempfile::tempdir().unwrap();
    let path = settings_link::link_path_in(dir.path());
    let first = settings_link::generate_in_dir(dir.path()).unwrap();
    assert_eq!(first.token.len(), 64);
    assert!(first.token.chars().all(|ch| ch.is_ascii_hexdigit()));
    assert_eq!(settings_link::LINK_TTL, Duration::from_secs(600));
    assert!(first.expires_unix > settings_link::now_unix());
    assert_eq!(
        settings_link::link_url("http://127.0.0.1:9000", &first.token),
        format!(
            "http://127.0.0.1:9000/settings?__mirador=settings&access={}",
            first.token
        )
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    assert!(settings_link::validate_active(&path, "wrong").is_none());
    assert!(path.exists(), "a wrong token must not consume the link");
    assert!(settings_link::validate_active(&path, &first.token).is_some());
    assert!(settings_link::validate_active(&path, &first.token).is_some());
    let second = settings_link::generate_in_dir(dir.path()).unwrap();
    assert!(settings_link::validate_active(&path, &first.token).is_none());
    assert!(settings_link::validate_active(&path, &second.token).is_some());
    let third = settings_link::generate_in_dir(dir.path()).unwrap();
    assert_ne!(second.token, third.token);
    assert!(settings_link::validate_active(&path, &second.token).is_none());
    assert!(settings_link::validate_active(&path, &third.token).is_some());

    assert!(!settings_link::revoke_if_hash(&path, "not-the-hash").unwrap());
    assert!(path.exists());
    assert!(settings_link::revoke_if_hash(&path, &hash_token(&third.token)).unwrap());
    assert!(!path.exists());
    assert!(settings_link::validate_active(&path, &third.token).is_none());

    let fourth = settings_link::generate_in_dir(dir.path()).unwrap();
    let expired = LinkRecord {
        hash: hash_token(&fourth.token),
        expires_unix: 1,
    };
    std::fs::write(&path, toml::to_string(&expired).unwrap()).unwrap();
    assert!(settings_link::load_active(&path).is_none());
    assert!(settings_link::validate_active(&path, &fourth.token).is_none());
    assert!(!path.exists(), "validating an expired link removes it");
    settings_link::revoke(&path).unwrap();
}

#[test]
fn origin_reachability_uses_real_tcp_listener() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    assert!(settings_link::origin_reachable(&format!(
        "http://127.0.0.1:{port}"
    )));
    drop(listener);
    assert!(!settings_link::origin_reachable(&format!(
        "http://127.0.0.1:{port}"
    )));
    assert!(!settings_link::origin_reachable("not-an-origin"));
}

#[tokio::test]
async fn exchange_cookie_session_and_route_boundaries() {
    let h = Harness::new();
    let ended = h.get(CLEAN, None).await;
    assert_eq!(ended.status, StatusCode::NOT_FOUND);
    assert!(ended.body.contains("settings-session-ended"));
    assert!(ended.body.contains("mirador settings-link unit-a"));
    assert!(!ended.body.contains("class=\"settings-form\""));
    let main_settings = h
        .request(&h.main_app, Method::GET, CLEAN, &[], Vec::new())
        .await;
    assert_eq!(main_settings.status, StatusCode::NOT_FOUND);
    let main_lock = h
        .request(
            &h.main_app,
            Method::POST,
            "/settings/lock?__mirador=settings",
            &[],
            Vec::new(),
        )
        .await;
    assert_eq!(main_lock.status, StatusCode::METHOD_NOT_ALLOWED);
    let unmarked = h.get("/settings", None).await;
    assert_eq!(unmarked.status, StatusCode::NOT_FOUND);
    let put = h.request(&h.app, Method::PUT, CLEAN, &[], Vec::new()).await;
    assert_eq!(put.status, StatusCode::METHOD_NOT_ALLOWED);

    let first = h.generate_link();
    let exchange = h.exchange(&first.token).await;
    assert_eq!(exchange.status, StatusCode::SEE_OTHER);
    assert_eq!(exchange.header("location"), Some(CLEAN));
    assert_eq!(exchange.header("referrer-policy"), Some("no-referrer"));
    let set_cookie = exchange.header("set-cookie").unwrap().to_string();
    assert!(set_cookie.contains("Path=/settings"), "{set_cookie}");
    assert!(set_cookie.contains("HttpOnly"), "{set_cookie}");
    assert!(set_cookie.contains("SameSite=Strict"), "{set_cookie}");
    assert!(
        !set_cookie.contains("Secure"),
        "HTTP cookie must not be Secure"
    );
    let cookie = exchange.cookie().unwrap();
    assert!(cookie.starts_with("mirador_settings_session_"));
    assert!(h.link_path.exists(), "exchange keeps the reusable link");
    let body = h.page_html(&cookie).await;
    assert!(body.contains("settings-standalone-card"));
    assert!(body.contains("data-islands=\"settings\""));

    // The same link can be exchanged again and both sessions stay usable.
    let again = h.exchange(&first.token).await;
    assert_eq!(again.status, StatusCode::SEE_OTHER);
    let second_cookie = again.cookie().unwrap();
    assert_ne!(cookie, second_cookie);
    assert_eq!(h.page(&cookie).await.status, StatusCode::OK);
    assert_eq!(h.page(&second_cookie).await.status, StatusCode::OK);

    // ping is session-aware and never updates the page session timestamp.
    let ping = h.get(&format!("{CLEAN}&ping=1"), Some(&cookie)).await;
    assert_eq!((ping.status, ping.body.as_str()), (StatusCode::OK, "ok"));
    assert_eq!(
        ping.header("content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert_eq!(ping.header("content-length"), Some("2"));
    assert_eq!(ping.header("x-content-type-options"), Some("nosniff"));
    let anonymous_ping = h.get(&format!("{CLEAN}&ping=1"), None).await;
    assert_eq!(anonymous_ping.status, StatusCode::NOT_FOUND);
    let unmarked_ping = h.get("/settings?ping=1", Some(&cookie)).await;
    assert_eq!(unmarked_ping.status, StatusCode::NOT_FOUND);

    // wrong access leaves the active link alone; a new link replaces it.
    let wrong = h.get(&format!("{CLEAN}&access=deadbeef"), None).await;
    assert_eq!(wrong.status, StatusCode::NOT_FOUND);
    assert!(wrong.body.contains("设置链接已失效"));
    assert!(h.link_path.exists());
    let second = h.generate_link();
    assert_eq!(h.page(&cookie).await.status, StatusCode::NOT_FOUND);
    let old_access = h.exchange(&first.token).await;
    assert_eq!(old_access.status, StatusCode::NOT_FOUND);
    assert!(old_access.body.contains("mirador settings-link unit-a"));
    let second_cookie = h.exchange(&second.token).await.cookie().unwrap();
    assert_eq!(h.page(&second_cookie).await.status, StatusCode::OK);

    // HEAD keeps headers but drops the body; expired links end live sessions.
    let head = h
        .request(
            &h.app,
            Method::HEAD,
            CLEAN,
            &[("cookie", &second_cookie)],
            Vec::new(),
        )
        .await;
    assert_eq!(head.status, StatusCode::OK);
    assert!(head.body.is_empty());
    assert!(
        head.header("content-length")
            .and_then(|value| value.parse::<usize>().ok())
            .is_some_and(|value| value > 0)
    );
    let expired = LinkRecord {
        hash: hash_token(&second.token),
        expires_unix: 1,
    };
    std::fs::write(&h.link_path, toml::to_string(&expired).unwrap()).unwrap();
    let expired_access = h.exchange(&second.token).await;
    assert_eq!(expired_access.status, StatusCode::NOT_FOUND);
    assert!(
        expired_access
            .body
            .contains("设置链接已失效，请重新运行 mirador settings-link unit-a 生成新链接。")
    );
    assert!(!h.link_path.exists());
    assert_eq!(h.page(&second_cookie).await.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn lock_endpoint_throttle_delay_and_no_cookie() {
    let h = Harness::new();
    let cookie = h.login().await;
    let lock = |cookie: Option<String>| {
        let h = &h;
        async move {
            match cookie {
                Some(cookie) => {
                    h.request(
                        &h.app,
                        Method::POST,
                        "/settings/lock?__mirador=settings",
                        &[("cookie", cookie.as_str())],
                        Vec::new(),
                    )
                    .await
                }
                None => {
                    h.request(
                        &h.app,
                        Method::POST,
                        "/settings/lock?__mirador=settings",
                        &[],
                        Vec::new(),
                    )
                    .await
                }
            }
        }
    };
    assert_eq!(lock(None).await.status, StatusCode::NO_CONTENT);
    assert_eq!(
        h.get("/settings/lock?__mirador=settings", None)
            .await
            .status,
        StatusCode::METHOD_NOT_ALLOWED
    );
    assert_eq!(
        h.request(&h.app, Method::POST, "/settings/lock", &[], Vec::new())
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    // Refresh last_seen by loading the page, then lock immediately: ignored.
    assert_eq!(h.page(&cookie).await.status, StatusCode::OK);
    let throttled = lock(Some(cookie.clone())).await;
    assert_eq!(throttled.status, StatusCode::NO_CONTENT);
    assert_eq!(throttled.header("x-content-type-options"), Some("nosniff"));
    assert_eq!(throttled.header("cache-control"), Some("no-store"));
    tokio::time::sleep(Duration::from_millis(380)).await;
    let ping = h.get(&format!("{CLEAN}&ping=1"), Some(&cookie)).await;
    assert_eq!(
        ping.status,
        StatusCode::OK,
        "the throttled lock was ignored"
    );
    // An idle lock schedules removal after the delay.
    tokio::time::sleep(Duration::from_millis(220)).await;
    assert_eq!(
        lock(Some(cookie.clone())).await.status,
        StatusCode::NO_CONTENT
    );
    let deadline = tokio::time::Instant::now() + Duration::from_secs(3);
    let mut removed = false;
    while tokio::time::Instant::now() < deadline {
        if h.get(&format!("{CLEAN}&ping=1"), Some(&cookie))
            .await
            .status
            == StatusCode::NOT_FOUND
        {
            removed = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
    assert!(removed, "accepted lock removes the session");
    assert_eq!(h.page(&cookie).await.status, StatusCode::NOT_FOUND);
    // A no-cookie lock does not affect another session.
    let other = h.login().await;
    assert_eq!(lock(None).await.status, StatusCode::NO_CONTENT);
    assert_eq!(h.page(&other).await.status, StatusCode::OK);
}

#[tokio::test]
async fn tls_cookie_is_secure_and_settings_csp_keeps_frame_guards() {
    let tls = Harness::with(Options {
        listening_tls: true,
        ..Options::default()
    });
    let link = tls.generate_link();
    let reply = tls.exchange(&link.token).await;
    assert_eq!(reply.status, StatusCode::SEE_OTHER);
    assert!(reply.header("set-cookie").unwrap().contains("; Secure"));
    let secure_cookie = reply.cookie().unwrap();
    let page = tls.page(&secure_cookie).await;
    assert_eq!(page.status, StatusCode::OK);
    assert!(
        page.header("content-security-policy")
            .unwrap()
            .contains("frame-ancestors 'none'")
    );
    // Settings pages always carry the fixed strict CSP plus frame-ancestors.
    let plain = Harness::new();
    let link = plain.generate_link();
    let reply = plain.exchange(&link.token).await;
    let cookie = reply.cookie().unwrap();
    let page = plain.page(&cookie).await;
    assert_eq!(page.status, StatusCode::OK);
    let csp = page.header("content-security-policy").unwrap();
    assert!(csp.contains("default-src 'none'"), "{csp}");
    assert!(csp.contains("script-src 'nonce-"), "{csp}");
    assert!(csp.ends_with("; frame-ancestors 'none'"), "{csp}");
    assert!(!csp.contains("http:"), "{csp}");
    assert!(!csp.contains("unsafe-eval"), "{csp}");
    assert_eq!(page.header("x-frame-options"), Some("DENY"));
    assert_eq!(page.header("referrer-policy"), Some("same-origin"));
    assert_eq!(page.header("cache-control"), Some("no-store"));
    assert_eq!(page.header("x-content-type-options"), Some("nosniff"));
}
