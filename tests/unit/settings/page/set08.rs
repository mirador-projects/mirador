use axum::http::StatusCode;

use super::harness::{CLEAN, Harness, Options, input_value, read_dir_names};

fn restart_requests(h: &Harness) -> Vec<String> {
    let mut names = read_dir_names(&h.base_dir.join("run"));
    names.retain(|name| name.ends_with(".restart.toml"));
    names
}

#[tokio::test]
async fn json_save_revision_csrf_origin_and_session_errors() {
    let h = Harness::new();
    let cookie = h.login().await;
    let mut form = h.valid_form();
    form.set("max_preview_value", "21");
    let saved = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    let payload = saved.json();
    assert_eq!(payload["ok"], true);
    assert_eq!(payload["action"], "save");
    assert_eq!(payload["redirect"], CLEAN);
    assert_eq!(payload["settings_revision"], h.revision());
    let after_save = h.read_settings();
    assert!(after_save.contains("max_preview = \"21M\""));
    assert_eq!(h.stored().host.as_deref(), Some("127.0.0.1"));

    // The page form captured before the save is now stale.
    let stale = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(stale.status, StatusCode::CONFLICT, "{}", stale.body);
    let payload = stale.json();
    assert_eq!(payload["ok"], false);
    assert_eq!(payload["dialog"], "confirm");
    assert_eq!(payload["field"], serde_json::Value::Null);
    assert_eq!(
        payload["error"],
        "保存设置失败：配置已被其他实例修改，请刷新设置页后重试"
    );
    assert_eq!(h.read_settings(), after_save, "stale save must not write");

    let mut missing = h.valid_form();
    missing.remove("settings_revision");
    let reply = h.post(&cookie, &missing, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        reply.json()["error"],
        "设置页缺少配置版本，请刷新设置页后重试"
    );
    assert_eq!(h.read_settings(), after_save);

    let mut bad_csrf = h.valid_form();
    bad_csrf.set("csrf", "bad-csrf");
    let reply = h.post(&cookie, &bad_csrf, true, &[]).await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN);
    assert_eq!(reply.json()["error"], "设置请求已失效，请刷新设置页后重试");
    assert_eq!(h.read_settings(), after_save);

    let current = h.valid_form();
    let reply = h
        .post(&cookie, &current, true, &[("origin", "http://evil.test")])
        .await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN);
    assert_eq!(reply.json()["error"], "不允许的跨站提交");
    assert_eq!(h.read_settings(), after_save);

    // Same-origin Origin is accepted.
    let reply = h
        .post(
            &cookie,
            &current,
            true,
            &[
                ("origin", "http://127.0.0.1:8000"),
                ("host", "127.0.0.1:8000"),
            ],
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let after_origin = h.read_settings();

    // Missing session: JSON gets a dialog payload; plain posts get the ended page.
    let expired = "mirador_settings_session_000000000000=dead";
    let json = h.post(expired, &h.valid_form(), true, &[]).await;
    assert_eq!(json.status, StatusCode::NOT_FOUND);
    let payload = json.json();
    assert_eq!(payload["ok"], false);
    assert_eq!(payload["dialog"], "confirm");
    assert_eq!(payload["field"], serde_json::Value::Null);
    assert!(payload["error"].as_str().unwrap().starts_with(
        "设置链接已失效，本次保存未执行；请重新运行 mirador settings-link unit-a 生成新链接。"
    ));
    let html = h.post(expired, &h.valid_form(), false, &[]).await;
    assert_eq!(html.status, StatusCode::NOT_FOUND);
    assert!(html.body.contains("settings-session-ended"));
    assert!(html.body.contains("本次保存未执行"));
    assert!(!html.body.contains("class=\"settings-form\""));
    assert_eq!(h.read_settings(), after_origin);
}

#[tokio::test]
async fn restart_revokes_link_sessions_and_reports_failures() {
    let h = Harness::new();
    std::fs::create_dir_all(h.base_dir.join("run")).unwrap();
    let cookie = h.login().await;
    let mut form = h.valid_form();
    form.set("action", "restart");
    form.set("max_preview_value", "41".to_string());
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let payload = reply.json();
    assert_eq!(payload["ok"], true);
    assert_eq!(payload["action"], "restart");
    assert_eq!(payload["redirect"], CLEAN);
    assert!(!h.link_path.exists(), "restart revokes the active link");
    assert_eq!(h.page(&cookie).await.status, StatusCode::NOT_FOUND);
    assert_eq!(
        h.get(&format!("{CLEAN}&ping=1"), Some(&cookie))
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(h.stored().max_preview.as_deref(), Some("41M"));
    let request_path = h.base_dir.join("run");
    let requests: Vec<String> = super::harness::read_dir_names(&request_path)
        .into_iter()
        .filter(|name| name.ends_with(".restart.toml"))
        .collect();
    assert_eq!(requests.len(), 1, "restart writes one request file");

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let h = Harness::new();
        let run_dir = h.base_dir.join("run");
        std::fs::create_dir_all(&run_dir).unwrap();
        let cookie = h.login().await;
        let link_path = h.link_path.clone();
        let mut form = h.valid_form();
        form.set("action", "restart");
        form.set("max_preview_value", "42".to_string());
        std::fs::set_permissions(&run_dir, std::fs::Permissions::from_mode(0o555)).unwrap();
        let reply = h.post(&cookie, &form, true, &[]).await;
        std::fs::set_permissions(&run_dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(
            reply.status,
            StatusCode::INTERNAL_SERVER_ERROR,
            "{}",
            reply.body
        );
        let payload = reply.json();
        assert_eq!(payload["ok"], false);
        assert_eq!(payload["dialog"], "confirm");
        assert!(
            payload["error"]
                .as_str()
                .unwrap()
                .starts_with("请求重启服务失败：")
        );
        assert!(link_path.exists(), "failed restart keeps the link");
        assert_eq!(
            h.page(&cookie).await.status,
            StatusCode::OK,
            "failed restart keeps the session"
        );
        assert_eq!(
            h.stored().max_preview.as_deref(),
            Some("42M"),
            "observed boundary: settings are committed before the restart request"
        );
    }
}

#[tokio::test]
async fn stale_restart_never_targets_a_later_instance() {
    // Page rendered for the live instance; the unit stops before the submit.
    let mut h = Harness::new();
    let cookie = h.login().await;
    let mut form = h.valid_form();
    form.set("action", "restart");
    form.set("max_preview_value", "43");
    h.stop_unit();
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["action"], "restart");
    assert_eq!(h.stored().max_preview.as_deref(), Some("43M"));
    assert!(restart_requests(&h).is_empty());
    assert!(!h.link_path.exists());

    // A new instance under the same unit must not be restarted by a stale page.
    let mut h = Harness::with(Options {
        port: Harness::free_port(),
        ..Options::default()
    });
    let cookie = h.login().await;
    let mut stale = h.valid_form();
    stale.set("action", "restart");
    stale.set("max_preview_value", "44");
    h.stop_unit();
    h.start_unit("zzzz9999");
    let reply = h.post(&cookie, &stale, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["action"], "restart");
    assert_eq!(h.stored().max_preview.as_deref(), Some("44M"));
    assert!(
        restart_requests(&h).is_empty(),
        "stale restart must not target the later instance"
    );

    // Refreshing first picks up the new code, and that instance is restarted.
    let mut h = Harness::with(Options {
        port: Harness::free_port(),
        ..Options::default()
    });
    let cookie = h.login().await;
    h.stop_unit();
    h.start_unit("newcode9");
    let html = h.page_html(&cookie).await;
    assert_eq!(input_value(&html, "restart_code"), "newcode9");
    let mut form = h.valid_form();
    form.set("action", "restart");
    form.set("max_preview_value", "45");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(
        restart_requests(&h),
        vec!["newcode9.restart.toml".to_string()]
    );
    assert_eq!(h.stored().max_preview.as_deref(), Some("45M"));

    // An orphan restart request for a dead code is cleaned up and cannot be
    // picked up by a newly started instance.
    let mut h = Harness::new();
    h.stop_unit();
    let orphan = h.base_dir.join("run").join("abcd2345.restart.toml");
    std::fs::write(&orphan, "").unwrap();
    h.start_unit("fresh999");
    assert!(mirador::test_support::instance::find_live_run_unit(&h.base_dir, "unit-a").is_some());
    assert!(!orphan.exists());
    assert!(restart_requests(&h).is_empty());
}

#[tokio::test]
async fn plain_form_save_uses_flash_and_json_save_does_not() {
    let h = Harness::new();
    let cookie = h.login().await;
    let mut form = h.valid_form();
    form.set("max_preview_value", "43".to_string());
    let saved = h.post(&cookie, &form, false, &[]).await;
    assert_eq!(saved.status, StatusCode::SEE_OTHER);
    assert_eq!(saved.header("location"), Some(CLEAN));
    assert_eq!(saved.header("cache-control"), Some("no-store"));
    let flash = h.page_html(&cookie).await;
    assert!(flash.contains("id=\"settings-saved-status\" role=\"status\">设置已保存。"));
    let consumed = h.page_html(&cookie).await;
    assert!(!consumed.contains("设置已保存。"));

    let mut form = h.valid_form();
    form.set("max_preview_value", "44".to_string());
    let saved = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK);
    let after = h.page_html(&cookie).await;
    assert!(!after.contains("设置已保存。"));
    assert_eq!(h.stored().max_preview.as_deref(), Some("44M"));
}
