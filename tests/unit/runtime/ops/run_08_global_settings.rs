use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::test_support::instance::{
    InstanceLocation, find_live_run_unit, list_live_instances, run_dir, settings_process_lock_path,
    settings_ready_path, settings_stop_path,
};
use mirador::test_support::plugin::PluginHost;
use mirador::test_support::server::{AppState, GLOBAL_SETTINGS_CODE, global_settings_app};
use mirador::test_support::settings_link::{
    LinkRecord, generate_at_path, link_path_in, load_active,
};
use tower::ServiceExt;

use super::support::{runtime_settings, touch};

fn global_app(base: &std::path::Path) -> (Router, std::path::PathBuf) {
    let config_dir = base.join("global-settings");
    let lock_path = settings_process_lock_path(base, GLOBAL_SETTINGS_CODE);
    let location = InstanceLocation {
        config_id: "global".to_string(),
        config_dir: config_dir.clone(),
        name: "--global".to_string(),
    };
    let runtime = runtime_settings(base, base, GLOBAL_SETTINGS_CODE, location, lock_path);
    let state = AppState::new(base.to_path_buf(), 0)
        .with_runtime(runtime)
        .with_plugins(Arc::new(PluginHost::builtins()))
        .with_isolated_archive_temp();
    (global_settings_app(state), link_path_in(&config_dir))
}

async fn request(
    app: &Router,
    method: Method,
    uri: &str,
    cookie: Option<&str>,
) -> (StatusCode, HeaderMap, String) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(cookie) = cookie {
        builder = builder.header(axum::http::header::COOKIE, cookie);
    }
    let response = app
        .clone()
        .oneshot(builder.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = axum::body::to_bytes(response.into_body(), 2_000_000)
        .await
        .unwrap();
    (status, headers, String::from_utf8_lossy(&body).to_string())
}

fn cookie_from(headers: &HeaderMap) -> String {
    headers
        .get(axum::http::header::SET_COOKIE)
        .expect("session cookie")
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string()
}

#[test]
fn global_code_and_paths_stay_outside_the_runtime_registry() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    assert_eq!(GLOBAL_SETTINGS_CODE, "global-settings");
    assert_eq!(
        settings_stop_path(base, GLOBAL_SETTINGS_CODE),
        base.join("run/global-settings.settings.stop")
    );
    assert_eq!(
        settings_ready_path(base, GLOBAL_SETTINGS_CODE),
        base.join("run/global-settings.settings.ready")
    );
    assert_eq!(
        settings_process_lock_path(base, GLOBAL_SETTINGS_CODE),
        base.join("run/locks/settings-global-settings.lock")
    );
    let link = generate_at_path(&base.join("global-settings/settings-link.toml")).unwrap();
    assert!(link.token.len() == 64);
    assert!(base.join("global-settings/settings-link.toml").is_file());
    assert!(
        list_live_instances(base).is_empty(),
        "the global settings process must not create a runtime record"
    );
    assert!(find_live_run_unit(base, "--global").is_none());
    assert!(find_live_run_unit(base, "global-settings").is_none());
    let run_entries: Vec<String> = std::fs::read_dir(run_dir(base))
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|entry| entry.file_name().into_string().ok())
                .collect()
        })
        .unwrap_or_default();
    assert!(
        run_entries.iter().all(|name| !name.ends_with(".toml")),
        "no runtime toml may be written for global settings: {run_entries:?}"
    );
}

#[tokio::test]
async fn global_settings_app_requires_link_session_and_serves_only_settings_routes() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let (app, link_path) = global_app(base);
    let generated = generate_at_path(&link_path).unwrap();

    for uri in [
        "/settings?__mirador=settings",
        "/settings?__mirador=settings&access=wrong",
        "/settings?__mirador=settings&access=",
    ] {
        let (status, headers, body) = request(&app, Method::GET, uri, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        assert!(body.contains("设置链接已失效"), "{uri}: {body}");
        assert!(body.contains("mirador settings-link --global"), "{uri}");
        assert!(body.contains("settings-session-ended"), "{uri}");
        assert!(body.contains("<h1>全局设置</h1>"), "{uri}");
        assert!(!body.contains("id=\"settings-page\""), "{uri}");
        assert!(!body.contains("name=\"formatter_path_biome\""), "{uri}");
        assert_eq!(headers.get("x-frame-options").unwrap(), "DENY");
        assert_eq!(headers.get("referrer-policy").unwrap(), "same-origin");
        let csp = headers
            .get("content-security-policy")
            .unwrap()
            .to_str()
            .unwrap();
        assert!(csp.contains("frame-ancestors 'none'"), "{csp}");
    }
    let (status, _, body) = request(
        &app,
        Method::GET,
        "/settings?__mirador=settings&ping=1",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(!body.contains("id=\"settings-page\""), "{body}");
    for uri in [
        "/settings",
        "/",
        "/hello.md",
        "/settings/lock",
        "/_assets/app.css",
    ] {
        let (status, _, _) = request(&app, Method::GET, uri, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
    }

    let access_uri = format!("/settings?__mirador=settings&access={}", generated.token);
    let (status, headers, _) = request(&app, Method::GET, &access_uri, None).await;
    assert_eq!(status, StatusCode::SEE_OTHER);
    assert!(
        !base.join("trust.toml").exists(),
        "global settings must not create a trust config"
    );
    assert_eq!(
        headers.get(axum::http::header::LOCATION).unwrap(),
        "/settings?__mirador=settings"
    );
    assert_eq!(headers.get("referrer-policy").unwrap(), "no-referrer");
    let set_cookie = headers
        .get(axum::http::header::SET_COOKIE)
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    assert!(
        set_cookie.starts_with("mirador_settings_session_"),
        "{set_cookie}"
    );
    for part in ["Path=/settings", "HttpOnly", "SameSite=Strict"] {
        assert!(set_cookie.contains(part), "{set_cookie}");
    }
    assert!(!set_cookie.contains("Max-Age"), "{set_cookie}");
    assert!(
        !set_cookie.contains("Secure"),
        "global settings is plain http: {set_cookie}"
    );
    let cookie = cookie_from(&headers);

    // Another exchange keeps the old session usable.
    let (status, headers, _) = request(&app, Method::GET, &access_uri, None).await;
    assert_eq!(status, StatusCode::SEE_OTHER);
    let other_cookie = cookie_from(&headers);
    assert_ne!(cookie, other_cookie);
    let (status, _, _) = request(
        &app,
        Method::GET,
        "/settings?__mirador=settings",
        Some(&cookie),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, headers, body) = request(
        &app,
        Method::GET,
        "/settings?__mirador=settings",
        Some(&other_cookie),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    for expected in [
        "<h1>全局设置</h1>",
        "data-islands=\"settings\"",
        "data-page=\"settings\"",
        "id=\"settings-page\"",
        "name=\"formatter_path_biome\"",
        "name=\"formatter_path_rustfmt\"",
        "name=\"plugins_revision\"",
        "name=\"csrf\"",
        "id=\"settings-confirm-dialog\"",
        "保存不影响正在运行的实例，重启后生效。",
        "global-settings-form",
        "settings-config-banner",
    ] {
        assert!(body.contains(expected), "global page missing {expected}");
    }
    for forbidden in [
        "name=\"settings_revision\"",
        "name=\"max_preview\"",
        "id=\"settings-unit-name\"",
        "插件提供者",
        "plugin-provider-list",
        "class=\"topbar\"",
        "id=\"nav-panel\"",
        "id=\"settings-trust-list\"",
        "id=\"settings-trust-row-template\"",
        "id=\"settings-trust-add\"",
        "name=\"trust_revision\"",
        "Trust 与安全级别",
    ] {
        assert!(
            !body.contains(forbidden),
            "global page must not contain {forbidden}"
        );
    }
    let csp = headers
        .get("content-security-policy")
        .unwrap()
        .to_str()
        .unwrap();
    assert!(csp.contains("frame-ancestors 'none'"), "{csp}");
    assert_eq!(headers.get("x-frame-options").unwrap(), "DENY");
    assert_eq!(headers.get("referrer-policy").unwrap(), "same-origin");

    let (status, _, body) = request(
        &app,
        Method::GET,
        "/settings?__mirador=settings&ping=1",
        Some(&cookie),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, "ok");
    let (status, _, _) = request(
        &app,
        Method::GET,
        "/settings?__mirador=settings&ping=1",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // The global settings origin never exposes root files or the main app.
    let (status, _, _) = request(&app, Method::GET, "/hello.md", Some(&cookie)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _, _) = request(&app, Method::GET, "/settings", Some(&cookie)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn global_link_replacement_invalidates_old_tokens_and_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let (app, link_path) = global_app(base);
    let first = generate_at_path(&link_path).unwrap();
    let first_uri = format!("/settings?__mirador=settings&access={}", first.token);
    let (status, headers, _) = request(&app, Method::GET, &first_uri, None).await;
    assert_eq!(status, StatusCode::SEE_OTHER);
    let first_cookie = cookie_from(&headers);
    let (status, _, _) = request(
        &app,
        Method::GET,
        "/settings?__mirador=settings",
        Some(&first_cookie),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let second = generate_at_path(&link_path).unwrap();
    let (status, _, body) = request(
        &app,
        Method::GET,
        "/settings?__mirador=settings",
        Some(&first_cookie),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "old session must be invalid");
    assert!(body.contains("设置链接已失效"));
    let (status, _, body) = request(&app, Method::GET, &first_uri, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "old token must be invalid");
    assert!(body.contains("设置链接已失效"));
    let (status, _, _) = request(&app, Method::GET, &first_uri, Some(&first_cookie)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let second_uri = format!("/settings?__mirador=settings&access={}", second.token);
    let (status, headers, _) = request(&app, Method::GET, &second_uri, None).await;
    assert_eq!(status, StatusCode::SEE_OTHER);
    let second_cookie = cookie_from(&headers);
    let (status, _, body) = request(
        &app,
        Method::GET,
        "/settings?__mirador=settings",
        Some(&second_cookie),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("<h1>全局设置</h1>"));

    // A broken link file cannot be exchanged, and the session is rejected.
    touch(&link_path, "not = [valid");
    let (status, _, _) = request(
        &app,
        Method::GET,
        "/settings?__mirador=settings",
        Some(&second_cookie),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn expired_global_link_is_rejected_and_removed() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let (app, link_path) = global_app(base);
    let generated = generate_at_path(&link_path).unwrap();
    let access_uri = format!("/settings?__mirador=settings&access={}", generated.token);
    let (status, headers, _) = request(&app, Method::GET, &access_uri, None).await;
    assert_eq!(status, StatusCode::SEE_OTHER);
    let cookie = cookie_from(&headers);
    let fresh = load_active(&link_path).expect("fresh link must be active");
    touch(
        &link_path,
        &toml::to_string(&LinkRecord {
            hash: fresh.hash,
            expires_unix: 1,
        })
        .unwrap(),
    );

    let (status, _, body) = request(&app, Method::GET, &access_uri, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body.contains("设置链接已失效"), "{body}");
    assert!(body.contains("mirador settings-link --global"), "{body}");
    assert!(
        !link_path.exists(),
        "an expired global link file is removed during validation"
    );
    let (status, _, _) = request(
        &app,
        Method::GET,
        "/settings?__mirador=settings",
        Some(&cookie),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _, _) = request(
        &app,
        Method::GET,
        "/settings?__mirador=settings&ping=1",
        Some(&cookie),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
