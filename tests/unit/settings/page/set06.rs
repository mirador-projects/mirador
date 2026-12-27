use axum::http::StatusCode;

use super::harness::{CLEAN, Harness, help_trigger_keys, input_names};

#[tokio::test]
async fn global_page_structure_fields_and_confirm_note() {
    let h = Harness::global();
    let cookie = h.login().await;
    let reply = h.page(&cookie).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let html = &reply.body;
    assert!(
        reply
            .header("content-security-policy")
            .unwrap()
            .contains("frame-ancestors 'none'")
    );
    assert_eq!(reply.header("x-frame-options"), Some("DENY"));
    assert_eq!(reply.header("referrer-policy"), Some("same-origin"));
    assert!(html.contains("<title>全局设置 · mirador</title>"));
    assert!(html.contains("<h1>全局设置</h1>"));
    assert!(html.contains("data-page=\"settings\""));
    assert!(html.contains("data-islands=\"settings\""));
    assert!(!html.contains("class=\"topbar\""));
    assert!(html.contains("id=\"global-settings-form\""));
    assert!(html.contains("action=\"/settings?__mirador=settings\""));

    assert!(html.contains("id=\"settings-config-banner\""));
    for id in ["settings-plugins-path", "settings-tools-path"] {
        assert!(
            html.contains(&format!("id=\"{id}\"")),
            "missing path row {id}"
        );
    }
    let plugins_path = h.base_dir.join("plugins.toml").display().to_string();
    let tools_path = h.base_dir.join("tools").display().to_string();
    assert!(
        html.contains(&format!(
            "id=\"settings-plugins-path\" title=\"{plugins_path}\">{plugins_path}</code>"
        )),
        "global page must show the shared config dir supplied by the runtime: {html}"
    );
    assert!(
        html.contains(&format!(
            "id=\"settings-tools-path\" title=\"{tools_path}\">{tools_path}</code>"
        )),
        "global page must show the tools dir under the shared config dir: {html}"
    );
    assert_eq!(html.matches("data-copy-config=\"").count(), 2);
    assert!(html.contains("aria-label=\"复制插件与格式化器路径\""));
    assert!(html.contains("aria-label=\"复制工具目录路径\""));

    let names = input_names(html);
    let expected_paths = [
        "biome",
        "rustfmt",
        "gofmt",
        "ruff",
        "clang-format",
        "shfmt",
        "fish_indent",
        "stylua",
        "tombi",
    ];
    for command in expected_paths {
        assert!(
            names
                .iter()
                .any(|name| name == &format!("formatter_path_{command}")),
            "missing formatter_path_{command}"
        );
        assert!(
            names
                .iter()
                .any(|name| name == &format!("formatter_file_{command}")),
            "missing formatter_file_{command}"
        );
    }
    assert!(names.iter().any(|name| name == "format_max_upload_bytes"));
    assert!(
        names
            .iter()
            .any(|name| name == "format_max_upload_bytes_value")
    );
    assert!(
        names
            .iter()
            .any(|name| name == "format_max_upload_bytes_unit")
    );
    assert_eq!(html.matches("class=\"path-picker\"").count(), 9);
    assert!(html.contains("id=\"global-settings-form\""));
    assert!(html.contains("<button class=\"action primary\" type=\"submit\" name=\"action\" value=\"save\">保存</button>"));
    assert!(!html.contains("value=\"restart\""));

    assert!(!html.contains("settings-trust-list"));
    assert!(!html.contains("data-trust-row"));
    assert!(!html.contains("Trust 与安全级别"));
    assert!(!html.contains("信任与安全级别"));
    assert!(!html.contains("上移") && !html.contains("下移"));
    assert!(!html.contains("<template"));

    for forbidden in [
        "settings_revision",
        "max_preview",
        "max_preview_value",
        "host",
        "html_port",
        "safe",
        "root",
        "plugin:format-prettier",
        "tls_cert_path",
        "tls_clear",
        "trusted",
        "security_level",
        "trust_root_0",
        "trust_trusted_0",
        "trust_security_0",
    ] {
        assert!(
            !names.iter().any(|name| name == forbidden),
            "global page must not render {forbidden}"
        );
    }
    assert!(!html.contains("插件提供者"));
    assert!(!html.contains("plugin-provider-list"));
    assert!(!html.contains("class=\"plugin-card"));
    assert!(!html.contains("TLS 证书服务器路径"));
    assert!(names.iter().any(|name| name == "csrf"));
    assert!(names.iter().any(|name| name == "plugins_revision"));
    assert!(!names.iter().any(|name| name == "trust_revision"));
    assert!(!names.iter().any(|name| name == "settings_revision"));
    assert!(!html.contains("id=\"settings-unit-baseline\""));

    let mut help = help_trigger_keys(html);
    help.sort();
    assert_eq!(help, ["format_max_upload_bytes"]);
    assert_eq!(html.matches("class=\"field-help\"").count(), 1);
    assert!(!html.contains("data-help-trigger=\"trusted\""));
    assert!(!html.contains("data-help-trigger=\"security_level\""));

    assert!(html.contains("id=\"settings-confirm-dialog\""));
    assert!(html.contains("aria-describedby=\"settings-confirm-desc settings-confirm-restart\""));
    assert!(html.contains("保存不影响正在运行的实例，重启后生效。"));
    assert!(html.contains("确认后保存到全局配置。"));
    assert!(html.contains("id=\"settings-confirm-confirm\">确认保存</button>"));
}

#[tokio::test]
async fn global_ended_page_and_session_flow() {
    let h = Harness::global();
    let ended = h.get(CLEAN, None).await;
    assert_eq!(ended.status, StatusCode::NOT_FOUND);
    assert!(ended.body.contains("settings-session-ended"));
    assert!(
        ended
            .body
            .contains("设置链接已失效，请重新运行 mirador settings-link --global 生成新链接。")
    );
    assert!(!ended.body.contains("class=\"settings-form\""));
    let link = h.generate_link();
    let exchange = h.exchange(&link.token).await;
    assert_eq!(exchange.status, StatusCode::SEE_OTHER);
    assert_eq!(exchange.header("location"), Some(CLEAN));
    assert!(
        exchange
            .header("set-cookie")
            .unwrap()
            .contains("SameSite=Strict")
    );
    assert!(exchange.header("set-cookie").unwrap().contains("HttpOnly"));
    assert!(!exchange.header("set-cookie").unwrap().contains("Secure"));
    let cookie = exchange.cookie().unwrap();
    assert!(cookie.starts_with("mirador_settings_session_"));
    let page = h.page(&cookie).await;
    assert_eq!(page.status, StatusCode::OK);
    assert!(page.body.contains("<h1>全局设置</h1>"));
    let ping = h.get(&format!("{CLEAN}&ping=1"), Some(&cookie)).await;
    assert_eq!((ping.status, ping.body.as_str()), (StatusCode::OK, "ok"));
    let anonymous = h.get(&format!("{CLEAN}&ping=1"), None).await;
    assert_eq!(anonymous.status, StatusCode::NOT_FOUND);
}
