use std::path::PathBuf;

use axum::http::StatusCode;

use super::harness::{
    CLEAN, Harness, Options, decode_entities, generate_cert, input_value, read_dir_names,
};

fn tls_dir(h: &Harness) -> PathBuf {
    h.instance_dir.join("tls")
}

#[tokio::test]
async fn tls_editor_renders_all_four_states_and_clear_condition() {
    let cert = PathBuf::from("/tmp/unit-tls & <cert>.pem");
    let key = PathBuf::from("/tmp/unit-tls-key.pem");

    let unconfigured = Harness::new();
    let cookie = unconfigured.login().await;
    let html = unconfigured.page_html(&cookie).await;
    assert!(html.contains("当前监听：HTTP。未配置 TLS。"));
    assert!(!html.contains("name=\"tls_clear\""));
    assert!(!html.contains("data-help-trigger=\"tls_clear\""));
    assert_eq!(input_value(&html, "tls_cert_path"), "");
    assert_eq!(input_value(&html, "tls_key_path"), "");
    assert!(html.contains("data-help-trigger=\"tls_cert_path\""));
    assert!(html.contains("data-help-trigger=\"tls_key_path\""));
    assert!(html.contains("data-help-trigger=\"verbose\""));

    let listening = Harness::with(Options {
        listening_tls: true,
        tls_cert: Some(cert.clone()),
        tls_key: Some(key.clone()),
        ..Options::default()
    });
    let cookie = listening.login().await;
    let html = listening.page_html(&cookie).await;
    let decoded = decode_entities(&html);
    assert!(decoded.contains(&format!(
        "当前监听：HTTPS。已配置证书 {}，私钥 {}。",
        cert.display(),
        key.display()
    )));
    assert_eq!(input_value(&html, "tls_cert_path"), cert.to_string_lossy());
    assert_eq!(input_value(&html, "tls_key_path"), key.to_string_lossy());
    assert!(html.contains("name=\"tls_clear\""));
    assert!(html.contains("data-help-trigger=\"tls_clear\""));
    assert!(html.contains("移除 TLS 配置（改回 HTTP）"));
    assert!(!html.contains("name=\"tls_clear\" checked"));
    assert!(
        html.contains("&amp; &lt;cert&gt;"),
        "paths are escaped in HTML"
    );

    let pending_switch = Harness::with(Options {
        listening_tls: false,
        tls_cert: Some(cert.clone()),
        tls_key: Some(key.clone()),
        ..Options::default()
    });
    let cookie = pending_switch.login().await;
    let html = pending_switch.page_html(&cookie).await;
    assert!(html.contains("当前监听：HTTP。TLS 配置已保存，重启后切换为 HTTPS。"));
    assert!(html.contains("name=\"tls_clear\""));
    assert!(html.contains("data-help-trigger=\"tls_clear\""));
    assert_eq!(input_value(&html, "tls_cert_path"), cert.to_string_lossy());

    let pending_clear = Harness::with(Options {
        listening_tls: true,
        tls_cert: None,
        tls_key: None,
        ..Options::default()
    });
    let cookie = pending_clear.login().await;
    let html = pending_clear.page_html(&cookie).await;
    assert!(html.contains("当前监听：HTTPS。TLS 配置已保存为移除，重启后切换为 HTTP。"));
    assert!(!html.contains("name=\"tls_clear\""));
    assert!(!html.contains("data-help-trigger=\"tls_clear\""));
    assert_eq!(input_value(&html, "tls_cert_path"), "");
    assert_eq!(input_value(&html, "tls_key_path"), "");
}

#[tokio::test]
async fn tls_upload_validation_errors_clean_up_and_leave_settings_alone() {
    let h = Harness::new();
    let cookie = h.login().await;
    let tls = tls_dir(&h);
    let before = h.read_settings();

    let mut big = h.valid_form();
    big.file("tls_cert_file", "big.pem", vec![b'x'; 1024 * 1024 + 1]);
    let reply = h.post(&cookie, &big, true, &[]).await;
    assert_eq!(
        reply.status,
        StatusCode::PAYLOAD_TOO_LARGE,
        "{}",
        reply.body
    );
    let payload = reply.json();
    assert_eq!(payload["error"], "TLS 文件不能超过 1 MB");
    assert_eq!(payload["field"], serde_json::Value::Null);
    assert!(
        !tls.exists(),
        "oversized upload must not create the tls directory"
    );

    let mut clear_upload = h.valid_form();
    clear_upload.set("tls_clear", "on");
    clear_upload.file("tls_cert_file", "cert.pem", b"cert".to_vec());
    let reply = h.post(&cookie, &clear_upload, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    let payload = reply.json();
    assert_eq!(payload["error"], "不要同时选择 TLS 文件和移除配置");
    assert_eq!(payload["field"], "tls_cert_path");

    let mut cert_only = h.valid_form();
    cert_only.file("tls_cert_file", "cert.pem", b"cert".to_vec());
    let reply = h.post(&cookie, &cert_only, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    let payload = reply.json();
    assert_eq!(payload["error"], "启用 TLS 需要同时提供证书和私钥");
    assert_eq!(payload["field"], "tls_cert_path");
    assert_eq!(
        read_dir_names(&tls),
        Vec::<String>::new(),
        "failed pair leaves no temp files"
    );

    let mut key_only = h.valid_form();
    key_only.file("tls_key_file", "key.pem", b"key".to_vec());
    let reply = h.post(&cookie, &key_only, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    assert_eq!(reply.json()["error"], "启用 TLS 需要同时提供证书和私钥");
    assert_eq!(read_dir_names(&tls), Vec::<String>::new());

    let certs = h.base_dir.join("certs");
    let (cert_a, _key_a) = generate_cert(&certs, "a");
    let (_cert_b, key_b) = generate_cert(&certs, "b");
    let mut mismatch = h.valid_form();
    mismatch.file("tls_cert_file", "cert.pem", std::fs::read(&cert_a).unwrap());
    mismatch.file("tls_key_file", "key.pem", std::fs::read(&key_b).unwrap());
    let reply = h.post(&cookie, &mismatch, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let payload = reply.json();
    assert!(
        payload["error"].as_str().unwrap().contains("TLS 配置无效"),
        "{}",
        reply.body
    );
    assert_eq!(payload["field"], "tls_cert_path");
    assert_eq!(
        read_dir_names(&tls),
        Vec::<String>::new(),
        "mismatch cleans temp files"
    );
    assert_eq!(
        h.read_settings(),
        before,
        "failed TLS saves never write settings.toml"
    );
}

#[tokio::test]
async fn tls_upload_managed_mixed_manual_and_clear_lifecycle() {
    let h = Harness::new();
    let cookie = h.login().await;
    let tls = tls_dir(&h);
    let certs = h.base_dir.join("certs");
    let (cert_a, key_a) = generate_cert(&certs, "a");
    let (cert_b, key_b) = generate_cert(&certs, "b");
    let cert_a_pem = std::fs::read(&cert_a).unwrap();
    let key_a_pem = std::fs::read(&key_a).unwrap();
    let cert_b_pem = std::fs::read(&cert_b).unwrap();

    // Managed upload of a matching pair.
    let mut form = h.valid_form();
    form.file("tls_cert_file", "cert.pem", cert_a_pem.clone());
    form.file("tls_key_file", "key.pem", key_a_pem.clone());
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let stored = h.stored();
    assert_eq!(
        stored.tls_cert.as_deref(),
        Some(tls.join("cert.pem").to_string_lossy().as_ref())
    );
    assert_eq!(
        stored.tls_key.as_deref(),
        Some(tls.join("key.pem").to_string_lossy().as_ref())
    );
    assert_eq!(read_dir_names(&tls), ["cert.pem", "key.pem"]);
    assert_eq!(std::fs::read(tls.join("cert.pem")).unwrap(), cert_a_pem);
    assert_eq!(std::fs::read(tls.join("key.pem")).unwrap(), key_a_pem);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(tls.join("cert.pem"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
        assert_eq!(
            std::fs::metadata(tls.join("key.pem"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
        assert_eq!(
            std::fs::metadata(&tls).unwrap().permissions().mode() & 0o777,
            0o700
        );
    }
    {
        let snapshot = h.runtime.snapshot.lock().unwrap();
        assert!(snapshot.effective.tls_cert.is_some());
        assert!(snapshot.effective.tls_key.is_some());
        assert!(
            !snapshot.listening_tls,
            "saving TLS must not switch the listener"
        );
    }

    // Manual external paths replace the stored pair; old managed files stay (observed).
    let mut manual = h.valid_form();
    manual.set("tls_cert_path", cert_b.to_string_lossy());
    manual.set("tls_key_path", key_b.to_string_lossy());
    let reply = h.post(&cookie, &manual, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let stored = h.stored();
    assert_eq!(
        stored.tls_cert.as_deref(),
        Some(cert_b.to_string_lossy().as_ref())
    );
    assert_eq!(
        stored.tls_key.as_deref(),
        Some(key_b.to_string_lossy().as_ref())
    );
    assert_eq!(
        read_dir_names(&tls),
        ["cert.pem", "key.pem"],
        "switching to manual keeps old managed files"
    );

    // Mixed: upload cert A while key stays an external path.
    let mut mixed = h.valid_form();
    mixed.set("tls_cert_path", "");
    mixed.set("tls_key_path", key_b.to_string_lossy());
    mixed.file("tls_cert_file", "cert.pem", cert_b_pem.clone());
    let reply = h.post(&cookie, &mixed, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let stored = h.stored();
    assert_eq!(
        stored.tls_cert.as_deref(),
        Some(tls.join("cert.pem").to_string_lossy().as_ref())
    );
    assert_eq!(
        stored.tls_key.as_deref(),
        Some(key_b.to_string_lossy().as_ref())
    );
    assert_eq!(std::fs::read(tls.join("cert.pem")).unwrap(), cert_b_pem);
    assert_eq!(
        read_dir_names(&tls),
        ["cert.pem", "key.pem"],
        "no temp files remain after mixed save"
    );

    // Clear removes managed cert/key files and the tls directory, keeping external files.
    let mut clear = h.valid_form();
    clear.set("tls_clear", "on");
    let reply = h.post(&cookie, &clear, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let stored = h.stored();
    assert_eq!(stored.tls_cert, None);
    assert_eq!(stored.tls_key, None);
    assert!(
        !tls.exists(),
        "managed tls directory is removed after clearing"
    );
    assert!(cert_a.exists() && key_a.exists() && cert_b.exists() && key_b.exists());
    let html = h.page_html(&cookie).await;
    assert!(html.contains("当前监听：HTTP。未配置 TLS。"));
    assert!(!html.contains("name=\"tls_clear\""));
    let _ = CLEAN;
}
