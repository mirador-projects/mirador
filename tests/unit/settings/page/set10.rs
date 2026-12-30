use std::path::PathBuf;

use axum::http::StatusCode;
use mirador::settings::{self, StoredSettings};

use super::harness::{
    CLEAN, Harness, Options, decode_entities, generate_cert, id_value, input_value, read_dir_names,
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

/// A fresh settings page must treat the saved profile as the TLS authority:
/// after TLS was cleared while HTTPS is still live, a new settings process
/// keeps the pending removal instead of replaying the running configuration.
#[tokio::test]
async fn tls_pending_removal_survives_a_new_settings_page() {
    let cert = PathBuf::from("/tmp/unit-tls-pending-cert.pem");
    let key = PathBuf::from("/tmp/unit-tls-pending-key.pem");
    let h = Harness::with(Options {
        listening_tls: true,
        tls_cert: Some(cert.clone()),
        tls_key: Some(key.clone()),
        ..Options::default()
    });
    // The running record still has live HTTPS (effective TLS is present);
    // settings.toml has already saved the removal of both TLS fields.
    let stored = h.stored();
    assert_eq!(stored.tls_cert.as_deref(), cert.to_str());
    assert_eq!(stored.tls_key.as_deref(), key.to_str());
    let cleared = StoredSettings {
        tls_cert: None,
        tls_key: None,
        ..stored
    };
    settings::save_stored_to(&h.settings_path, &cleared).expect("write cleared settings.toml");

    let cookie = h.login().await;
    let html = h.page_html(&cookie).await;
    assert!(
        html.contains("当前监听：HTTPS。TLS 配置已保存为移除，重启后切换为 HTTP。"),
        "{html}"
    );
    assert!(!html.contains("name=\"tls_clear\""));
    assert!(!html.contains("data-help-trigger=\"tls_clear\""));
    assert_eq!(input_value(&html, "tls_cert_path"), "");
    assert_eq!(input_value(&html, "tls_key_path"), "");
    let baseline: serde_json::Value =
        serde_json::from_str(&id_value(&html, "settings-unit-baseline")).unwrap();
    assert_eq!(baseline["tls_cert_path"], "");
    assert_eq!(baseline["tls_key_path"], "");
    assert!(baseline.get("tls_cert_path__uploaded").is_none());
    assert!(baseline.get("tls_key_path__uploaded").is_none());

    let snapshot = h.runtime.snapshot.lock().unwrap();
    assert_eq!(snapshot.effective.tls_cert, None);
    assert_eq!(snapshot.effective.tls_key, None);
    assert!(
        snapshot.listening_tls,
        "the live listener stays HTTPS until restart"
    );
}

/// Managed-file pruning only touches the managed `cert.pem`/`key.pem` slots:
/// external paths, even when they live inside the instance `tls/` directory,
/// are never deleted and keep the directory from being removed.
#[tokio::test]
async fn tls_cleanup_keeps_external_files_inside_the_tls_directory() {
    let h = Harness::new();
    let cookie = h.login().await;
    let tls = tls_dir(&h);
    let (cert, key) = generate_cert(&tls, "ext");
    let mut manual = h.valid_form();
    manual.set("tls_cert_path", cert.to_string_lossy());
    manual.set("tls_key_path", key.to_string_lossy());
    let reply = h.post(&cookie, &manual, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(read_dir_names(&tls), ["ext-cert.pem", "ext-key.pem"]);

    let mut clear = h.valid_form();
    clear.set("tls_clear", "on");
    let reply = h.post(&cookie, &clear, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(h.stored().tls_cert, None);
    assert_eq!(h.stored().tls_key, None);
    assert_eq!(
        read_dir_names(&tls),
        ["ext-cert.pem", "ext-key.pem"],
        "external files inside tls/ are never deleted"
    );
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
    assert_eq!(
        reply.json()["uploaded"],
        serde_json::json!({
            "tls_cert_path": tls.join("cert.pem").to_string_lossy().as_ref(),
            "tls_key_path": tls.join("key.pem").to_string_lossy().as_ref(),
        })
    );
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

    // Manual external paths replace the stored pair; the old managed files are
    // no longer referenced and are removed with the empty tls directory.
    let mut manual = h.valid_form();
    manual.set("tls_cert_path", cert_b.to_string_lossy());
    manual.set("tls_key_path", key_b.to_string_lossy());
    let reply = h.post(&cookie, &manual, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["uploaded"], serde_json::json!({}));
    let stored = h.stored();
    assert_eq!(
        stored.tls_cert.as_deref(),
        Some(cert_b.to_string_lossy().as_ref())
    );
    assert_eq!(
        stored.tls_key.as_deref(),
        Some(key_b.to_string_lossy().as_ref())
    );
    assert!(
        !tls.exists(),
        "switching to manual paths removes the managed tls directory"
    );
    assert!(
        cert_b.exists() && key_b.exists(),
        "external TLS files are never removed"
    );

    // Mixed: upload cert A while key stays an external path.
    let mut mixed = h.valid_form();
    mixed.set("tls_cert_path", "");
    mixed.set("tls_key_path", key_b.to_string_lossy());
    mixed.file("tls_cert_file", "cert.pem", cert_b_pem.clone());
    let reply = h.post(&cookie, &mixed, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(
        reply.json()["uploaded"],
        serde_json::json!({
            "tls_cert_path": tls.join("cert.pem").to_string_lossy().as_ref(),
        })
    );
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
        ["cert.pem"],
        "mixed save keeps only the referenced managed cert and no temp files"
    );

    // Clear removes managed cert/key files and the tls directory, keeping external files.
    let mut clear = h.valid_form();
    clear.set("tls_clear", "on");
    let reply = h.post(&cookie, &clear, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["uploaded"], serde_json::json!({}));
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

#[tokio::test]
async fn tls_prune_keeps_managed_files_referenced_through_path_aliases() {
    let h = Harness::new();
    let cookie = h.login().await;
    let tls = tls_dir(&h);
    let certs = h.base_dir.join("certs");
    let (cert_a, key_a) = generate_cert(&certs, "alias");
    let cert_a_pem = std::fs::read(&cert_a).unwrap();
    let key_a_pem = std::fs::read(&key_a).unwrap();

    let mut upload = h.valid_form();
    upload.file("tls_cert_file", "cert.pem", cert_a_pem);
    upload.file("tls_key_file", "key.pem", key_a_pem);
    let reply = h.post(&cookie, &upload, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(read_dir_names(&tls), ["cert.pem", "key.pem"]);

    // The saved value may spell the managed file through `..` segments or a
    // symlink alias. Pruning must compare file identity, not lexical paths, so
    // the files the settings still reference are not deleted.
    let alias_cert = tls.join("..").join("tls").join("cert.pem");
    let alias_key = {
        #[cfg(unix)]
        {
            let link = certs.join("alias-key-link.pem");
            std::os::unix::fs::symlink(tls.join("key.pem"), &link).unwrap();
            link
        }
        #[cfg(not(unix))]
        {
            tls.join("..").join("tls").join("key.pem")
        }
    };
    let mut aliased = h.valid_form();
    aliased.set("tls_cert_path", alias_cert.to_string_lossy());
    aliased.set("tls_key_path", alias_key.to_string_lossy());
    let reply = h.post(&cookie, &aliased, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let stored = h.stored();
    assert_eq!(
        stored.tls_cert.as_deref(),
        Some(alias_cert.to_string_lossy().as_ref())
    );
    assert_eq!(
        stored.tls_key.as_deref(),
        Some(alias_key.to_string_lossy().as_ref())
    );
    assert!(
        tls.join("cert.pem").exists() && tls.join("key.pem").exists(),
        "managed files referenced through aliases must survive pruning"
    );
    assert_eq!(read_dir_names(&tls), ["cert.pem", "key.pem"]);
    // A following save must still be able to read the referenced files.
    let mut again_form = h.valid_form();
    again_form.set("tls_cert_path", alias_cert.to_string_lossy());
    again_form.set("tls_key_path", alias_key.to_string_lossy());
    let again = h.post(&cookie, &again_form, true, &[]).await;
    assert_eq!(again.status, StatusCode::OK, "{}", again.body);

    // Switching to unrelated external files still prunes the now-unreferenced
    // managed pair (and only those managed files).
    let (cert_b, key_b) = generate_cert(&certs, "external");
    let mut external = h.valid_form();
    external.set("tls_cert_path", cert_b.to_string_lossy());
    external.set("tls_key_path", key_b.to_string_lossy());
    let reply = h.post(&cookie, &external, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert!(!tls.exists(), "unreferenced managed files are pruned");
    assert!(cert_b.exists() && key_b.exists(), "external files survive");
}

#[tokio::test]
async fn tls_managed_echo_status_lines_and_dual_value_rules() {
    let h = Harness::new();
    let cookie = h.login().await;
    let tls = tls_dir(&h);
    let certs = h.base_dir.join("certs");
    let (cert_a, key_a) = generate_cert(&certs, "a");
    let (cert_b, key_b) = generate_cert(&certs, "b");
    let cert_a_pem = std::fs::read(&cert_a).unwrap();
    let key_a_pem = std::fs::read(&key_a).unwrap();
    let cert_b_pem = std::fs::read(&cert_b).unwrap();
    let key_b_pem = std::fs::read(&key_b).unwrap();
    let managed_cert = tls.join("cert.pem").to_string_lossy().to_string();
    let managed_key = tls.join("key.pem").to_string_lossy().to_string();

    // Managed pair upload: JSON reports only the fields uploaded this save.
    let mut upload = h.valid_form();
    upload.file("tls_cert_file", "cert.pem", cert_a_pem.clone());
    upload.file("tls_key_file", "key.pem", key_a_pem.clone());
    let reply = h.post(&cookie, &upload, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(
        reply.json()["uploaded"],
        serde_json::json!({
            "tls_cert_path": managed_cert.as_str(),
            "tls_key_path": managed_key.as_str(),
        })
    );

    // Live HTTPS with both files managed: uploaded echo, status line, markers.
    h.runtime.snapshot.lock().unwrap().listening_tls = true;
    let html = h.page_html(&cookie).await;
    assert!(
        html.contains("当前监听：HTTPS。证书和私钥已上传。"),
        "{html}"
    );
    assert_eq!(input_value(&html, "tls_cert_path"), managed_cert);
    assert_eq!(input_value(&html, "tls_key_path"), managed_key);
    assert_eq!(
        html.matches("class=\"path-picker is-upload is-uploaded\"")
            .count(),
        2
    );
    assert_eq!(html.matches("data-uploaded=\"1\"").count(), 2);
    assert_eq!(
        html.matches("<span class=\"path-picker-chip-label\">已上传</span>")
            .count(),
        2
    );
    assert!(html.contains("aria-label=\"移除 TLS 证书\""));
    assert!(html.contains("aria-label=\"移除 TLS 私钥\""));
    assert!(html.contains("title=\"选择本机证书上传（会替换路径）\""));
    assert!(html.contains("title=\"选择本机私钥上传（会替换路径）\""));
    assert!(html.contains(">更换文件</span>"));
    assert!(html.contains("title=\"重新选择文件（会替换当前文件）\""));
    assert!(html.contains("data-path-title=\"选择本机证书上传（会替换路径）\""));
    assert!(!html.contains("TLS 证书服务器路径"));
    assert!(!html.contains("TLS 私钥服务器路径"));
    assert!(!html.contains("同时提供时上传优先"));
    let baseline: serde_json::Value =
        serde_json::from_str(&id_value(&html, "settings-unit-baseline")).unwrap();
    assert_eq!(baseline["tls_cert_path"], managed_cert.as_str());
    assert_eq!(baseline["tls_key_path"], managed_key.as_str());
    assert_eq!(baseline["tls_cert_path__uploaded"], "1");
    assert_eq!(baseline["tls_key_path__uploaded"], "1");

    // New paths + files conflict: 400, mapped field, no files/config written.
    let before = h.read_settings();
    let before_files = read_dir_names(&tls);
    let other_cert = h
        .base_dir
        .join("unit-other-cert.pem")
        .to_string_lossy()
        .to_string();
    let other_key = h
        .base_dir
        .join("unit-other-key.pem")
        .to_string_lossy()
        .to_string();
    let mut cert_conflict = h.valid_form();
    cert_conflict.set("tls_cert_path", other_cert);
    cert_conflict.set("tls_key_path", managed_key.clone());
    cert_conflict.file("tls_cert_file", "cert.pem", cert_b_pem.clone());
    let reply = h.post(&cookie, &cert_conflict, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let payload = reply.json();
    assert_eq!(
        payload["error"],
        "TLS 证书不能既填路径又上传文件，请刷新页面后重试。"
    );
    assert_eq!(payload["field"], "tls_cert_path");
    assert_eq!(h.read_settings(), before);
    assert_eq!(read_dir_names(&tls), before_files);

    let mut key_conflict = h.valid_form();
    key_conflict.set("tls_cert_path", managed_cert.clone());
    key_conflict.set("tls_key_path", other_key);
    key_conflict.file("tls_key_file", "key.pem", key_b_pem.clone());
    let reply = h.post(&cookie, &key_conflict, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let payload = reply.json();
    assert_eq!(
        payload["error"],
        "TLS 私钥不能既填路径又上传文件，请刷新页面后重试。"
    );
    assert_eq!(payload["field"], "tls_key_path");
    assert_eq!(h.read_settings(), before);
    assert_eq!(read_dir_names(&tls), before_files);

    // Echoing the current managed paths while uploading a new valid pair is
    // the old-page/no-JS path: the uploads replace the stored pair.
    let mut echo = h.valid_form();
    echo.set("tls_cert_path", managed_cert.clone());
    echo.set("tls_key_path", managed_key.clone());
    echo.file("tls_cert_file", "cert.pem", cert_b_pem.clone());
    echo.file("tls_key_file", "key.pem", key_b_pem.clone());
    let reply = h.post(&cookie, &echo, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(
        reply.json()["uploaded"],
        serde_json::json!({
            "tls_cert_path": managed_cert.as_str(),
            "tls_key_path": managed_key.as_str(),
        })
    );
    assert_eq!(std::fs::read(tls.join("cert.pem")).unwrap(), cert_b_pem);
    assert_eq!(std::fs::read(tls.join("key.pem")).unwrap(), key_b_pem);
    assert_eq!(h.stored().tls_cert.as_deref(), Some(managed_cert.as_str()));
    assert_eq!(h.stored().tls_key.as_deref(), Some(managed_key.as_str()));

    // Mixed: uploaded certificate + external key.
    let mut mixed_cert = h.valid_form();
    mixed_cert.set("tls_cert_path", "");
    mixed_cert.set("tls_key_path", key_a.to_string_lossy());
    mixed_cert.file("tls_cert_file", "cert.pem", cert_a_pem.clone());
    let reply = h.post(&cookie, &mixed_cert, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(
        reply.json()["uploaded"],
        serde_json::json!({ "tls_cert_path": managed_cert.as_str() })
    );
    let html = h.page_html(&cookie).await;
    assert!(
        html.contains(&format!(
            "当前监听：HTTPS。证书已上传，私钥 {}。",
            key_a.display()
        )),
        "{html}"
    );
    assert_eq!(html.matches("data-uploaded=\"1\"").count(), 1);
    assert_eq!(input_value(&html, "tls_cert_path"), managed_cert);
    assert_eq!(input_value(&html, "tls_key_path"), key_a.to_string_lossy());
    let baseline: serde_json::Value =
        serde_json::from_str(&id_value(&html, "settings-unit-baseline")).unwrap();
    assert_eq!(baseline["tls_cert_path__uploaded"], "1");
    assert!(baseline.get("tls_key_path__uploaded").is_none());
    assert_eq!(
        read_dir_names(&tls),
        ["cert.pem"],
        "mixed cert save removes the previously managed key"
    );
    assert!(!tls.join("key.pem").exists());

    // Mixed: external certificate + uploaded key.
    let mut mixed_key = h.valid_form();
    mixed_key.set("tls_cert_path", cert_a.to_string_lossy());
    mixed_key.set("tls_key_path", "");
    mixed_key.file("tls_key_file", "key.pem", key_a_pem.clone());
    let reply = h.post(&cookie, &mixed_key, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(
        reply.json()["uploaded"],
        serde_json::json!({ "tls_key_path": managed_key.as_str() })
    );
    let html = h.page_html(&cookie).await;
    assert!(
        html.contains(&format!(
            "当前监听：HTTPS。证书 {}，私钥已上传。",
            cert_a.display()
        )),
        "{html}"
    );
    assert_eq!(html.matches("data-uploaded=\"1\"").count(), 1);
    assert_eq!(
        input_value(&html, "tls_cert_path"),
        cert_a.to_string_lossy()
    );
    assert_eq!(input_value(&html, "tls_key_path"), managed_key);
    assert_eq!(
        read_dir_names(&tls),
        ["key.pem"],
        "mixed key save removes the previously managed cert"
    );
    assert!(!tls.join("cert.pem").exists());

    // Empty paths remove the upload: managed files go, the page returns to
    // the unconfigured state.
    let mut remove = h.valid_form();
    remove.set("tls_cert_path", "");
    remove.set("tls_key_path", "");
    let reply = h.post(&cookie, &remove, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["uploaded"], serde_json::json!({}));
    assert_eq!(h.stored().tls_cert, None);
    assert_eq!(h.stored().tls_key, None);
    assert!(!tls.exists());
    let html = h.page_html(&cookie).await;
    assert!(
        html.contains("当前监听：HTTPS。TLS 配置已保存为移除，重启后切换为 HTTP。"),
        "{html}"
    );
    assert!(!html.contains("data-uploaded=\"1\""));
    assert_eq!(input_value(&html, "tls_cert_path"), "");
}
