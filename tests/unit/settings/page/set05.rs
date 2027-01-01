use std::path::PathBuf;

use axum::http::StatusCode;
use mirador::test_support::limits::{
    DEFAULT_ARCHIVE_EXTRACT_CONCURRENCY, DEFAULT_CONNECTION_READ_TIMEOUT_SECS,
    DEFAULT_MAX_CONNECTIONS, DEFAULT_PACKAGE_CONCURRENCY, DEFAULT_SEARCH_CONCURRENCY,
    DEFAULT_TASK_QUEUE_LIMIT, DEFAULT_TASK_WAIT_TIMEOUT_SECS,
};

use super::harness::{
    CLEAN, Harness, Options, has_input, help_trigger_keys, id_value, input_names, input_value,
    is_checked, selected_option, selected_radio, summary_titles,
};

const EXPECTED_FIELDS: &[&str] = &[
    "csrf",
    "settings_revision",
    "host",
    "port",
    "root_name_0",
    "root_path_0",
    "max_preview",
    "max_preview_value",
    "max_preview_unit",
    "archive_max_depth",
    "export_max_bytes",
    "export_max_bytes_value",
    "export_max_bytes_unit",
    "export_max_pages",
    "export_max_depth",
    "archive_max_bytes",
    "archive_max_bytes_value",
    "archive_max_bytes_unit",
    "archive_max_extracted_bytes",
    "archive_max_extracted_bytes_value",
    "archive_max_extracted_bytes_unit",
    "archive_max_entries",
    "archive_max_entry_bytes",
    "archive_max_entry_bytes_value",
    "archive_max_entry_bytes_unit",
    "archive_cache_bytes",
    "archive_cache_bytes_value",
    "archive_cache_bytes_unit",
    "folder_zip_max_bytes",
    "folder_zip_max_bytes_value",
    "folder_zip_max_bytes_unit",
    "format_max_output_bytes",
    "format_max_output_bytes_value",
    "format_max_output_bytes_unit",
    "format_max_concurrency",
    "max_connections",
    "connection_read_timeout_secs",
    "archive_extract_concurrency",
    "search_concurrency",
    "package_concurrency",
    "task_queue_limit",
    "task_wait_timeout_secs",
    "tls_cert_path",
    "tls_cert_file",
    "tls_key_path",
    "tls_key_file",
    "verbose",
    "plugins_form",
];

#[tokio::test]
async fn shell_headers_groups_and_field_exclusions() {
    let h = Harness::new();
    let cookie = h.login().await;
    let reply = h.page(&cookie).await;
    assert_eq!(reply.status, StatusCode::OK);
    let csp = reply.header("content-security-policy").unwrap();
    assert!(csp.contains("default-src 'none'"), "{csp}");
    assert!(csp.contains("frame-ancestors 'none'"), "{csp}");
    assert!(csp.contains("script-src 'nonce-"), "{csp}");
    assert!(!csp.contains("script-src 'self'"));
    let script_src = csp
        .split("script-src ")
        .nth(1)
        .unwrap()
        .split(';')
        .next()
        .unwrap();
    assert!(!script_src.contains("unsafe-inline"), "{script_src}");
    assert_eq!(reply.header("x-frame-options"), Some("DENY"));
    assert_eq!(reply.header("referrer-policy"), Some("same-origin"));
    assert_eq!(reply.header("cache-control"), Some("no-store"));
    assert_eq!(reply.header("x-content-type-options"), Some("nosniff"));
    let html = &reply.body;
    assert!(html.contains("<title>设置 · mirador</title>"));
    assert!(html.contains("class=\"settings-standalone-html js\""));
    assert!(html.contains("data-page=\"settings\""));
    assert!(html.contains("data-islands=\"settings\""));
    assert!(html.contains("<h1>设置</h1>"));
    assert!(!html.contains("class=\"topbar\""));
    assert!(!html.contains("rel=\"stylesheet\" href=\"http"));
    assert!(!html.contains("<script src=\"http"));

    assert_eq!(
        summary_titles(html),
        [
            "服务",
            "内容与预览",
            "导出",
            "资源限制",
            "连接与并发",
            "TLS 与诊断",
            "插件与能力"
        ]
    );
    assert_eq!(
        html.matches("<details class=\"settings-group settings-disclosure")
            .count(),
        7
    );
    for (index, _) in html.match_indices("<details class=\"settings-group settings-disclosure") {
        let tail = &html[index..];
        let tag = &tail[..tail.find('>').unwrap()];
        assert!(
            !tag.contains(" open"),
            "group should start collapsed: {tag}"
        );
    }
    assert!(!html.contains("data-help-trigger=\"tls_clear\""));
    assert!(html.contains("连接数、读超时与重任务并发；修改后需保存并重启生效"));
    for label in [
        "最大连接数",
        "连接读超时（秒）",
        "压缩包解压并发",
        "搜索并发",
        "打包与离线导出并发",
        "重任务等待队列",
        "最长排队等待（秒）",
    ] {
        assert!(
            html.contains(&format!("<span>{label}")),
            "missing connection limit label {label}"
        );
    }

    let names = input_names(html);
    for field in EXPECTED_FIELDS {
        assert!(
            names.iter().any(|name| name == field),
            "missing field {field}"
        );
    }
    for forbidden in [
        "html_port",
        "safe",
        "trusted",
        "security_level",
        "formatter_path_biome",
        "format_max_upload_bytes",
        "port_tries",
        "settings_port",
        "profile_name",
        "plugins_revision",
        "trust_revision",
        "no_search",
        "search_scan_files",
        "search_scan_time_ms",
        "search_max_groups",
        "search_max_hits",
        "search_hits_per_file",
    ] {
        assert!(
            !names.iter().any(|name| name == forbidden),
            "unexpected field {forbidden}"
        );
    }
    assert!(!html.contains("settings-trust-list"));
    assert!(!html.contains("插件提供者"));
    assert!(!html.contains("formatter_path_"));
    assert!(html.contains("核心能力与可选格式化器"));
    assert!(names.iter().any(|name| name == "plugin:format-prettier"));
    assert!(
        names
            .iter()
            .any(|name| name == "plugin:format-prettier-java")
    );
    assert!(
        !names.iter().any(|name| name.starts_with("plugin:ext-")),
        "removed built-in feature switches must not render"
    );
    assert!(!names.iter().any(|name| name == "plugin:core-fs"));
    assert!(html.contains(
        "<button class=\"action\" type=\"submit\" name=\"action\" value=\"save\">保存</button>"
    ));
    assert!(html.contains("<button class=\"action primary\" type=\"submit\" name=\"action\" value=\"restart\">保存并重启</button>"));
    assert!(
        !html.contains("当前监听"),
        "TLS listener status line is removed"
    );
    assert!(html.contains("<span>TLS 证书"));
    assert!(html.contains("<span>TLS 私钥"));
    assert!(!html.contains("TLS 证书服务器路径"));
    assert!(!html.contains("TLS 私钥服务器路径"));
    assert_eq!(html.matches("class=\"path-picker\"").count(), 2);
    assert_eq!(
        html.matches("<span class=\"path-picker-label\">上传文件</span>")
            .count(),
        2
    );
    assert!(html.contains("placeholder=\"/path/to/cert.crt\""));
    assert!(html.contains("placeholder=\"/path/to/key.key\""));
    assert!(html.contains("aria-label=\"移除 TLS 证书\""));
    assert!(html.contains("aria-label=\"移除 TLS 私钥\""));
    assert!(!html.contains("data-uploaded=\"1\""));
    assert!(html.contains("id=\"settings-config-banner\""));
    assert!(html.contains("id=\"settings-unit-name\">unit-a<"));
    assert!(html.contains("id=\"settings-runtime-banner\""));
    assert!(html.contains("id=\"settings-running-status\">运行中<"));
    assert!(!html.contains("settings-running-main-port"));
    assert!(html.contains("data-copy-config=\"#settings-plugins-path\""));
    let plugins_path = h.base_dir.join("plugins.toml").display().to_string();
    assert!(
        html.contains(&format!(
            "id=\"settings-plugins-path\" title=\"{plugins_path}\">{plugins_path}</code>"
        )),
        "settings page must show the shared config dir supplied by the runtime: {html}"
    );
    assert!(!html.contains("已保存待重启"));
    assert!(!has_input(html, "tls_clear"));
    let triggers = help_trigger_keys(html);
    assert!(triggers.contains(&"host".to_string()));
    assert!(triggers.contains(&"tls_cert_path".to_string()));
    assert!(
        triggers
            .iter()
            .any(|key| key.starts_with("plugin-format-prettier"))
    );
}

#[tokio::test]
async fn runtime_card_and_saved_root_after_save_only() {
    let h = Harness::with(Options {
        port: 9001,
        ..Options::default()
    });
    let cookie = h.login().await;
    let html = h.page_html(&cookie).await;
    assert!(html.contains("id=\"settings-running-status\">运行中<"));
    assert!(!html.contains("settings-running-main-port"));
    assert!(!html.contains("id=\"settings-running-html-port\""));
    assert!(html.contains(&format!("title=\"{}\"", h.root.display())));
    assert_eq!(selected_radio(&html, "host_choice"), "127.0.0.1");
    assert_eq!(input_value(&html, "host"), "127.0.0.1");
    assert_eq!(input_value(&html, "port"), "9001");
    assert_eq!(input_value(&html, "root_name_0"), "default");
    assert_eq!(input_value(&html, "root_path_0"), h.root.to_string_lossy());
    assert_eq!(input_value(&html, "max_preview_value"), "20");
    assert_eq!(selected_option(&html, "max_preview_unit"), "M");
    assert_eq!(input_value(&html, "export_max_bytes_value"), "50");
    assert_eq!(selected_option(&html, "export_max_bytes_unit"), "M");
    assert_eq!(input_value(&html, "export_max_pages"), "200");
    assert_eq!(input_value(&html, "export_max_depth"), "16");
    assert_eq!(input_value(&html, "archive_max_depth"), "2");
    assert_eq!(input_value(&html, "archive_max_bytes_value"), "200");
    assert_eq!(selected_option(&html, "archive_max_bytes_unit"), "M");
    assert_eq!(input_value(&html, "format_max_concurrency"), "2");
    assert_eq!(
        input_value(&html, "max_connections"),
        DEFAULT_MAX_CONNECTIONS.to_string()
    );
    assert_eq!(
        input_value(&html, "connection_read_timeout_secs"),
        DEFAULT_CONNECTION_READ_TIMEOUT_SECS.to_string()
    );
    assert_eq!(
        input_value(&html, "archive_extract_concurrency"),
        DEFAULT_ARCHIVE_EXTRACT_CONCURRENCY.to_string()
    );
    assert_eq!(
        input_value(&html, "search_concurrency"),
        DEFAULT_SEARCH_CONCURRENCY.to_string()
    );
    assert_eq!(
        input_value(&html, "package_concurrency"),
        DEFAULT_PACKAGE_CONCURRENCY.to_string()
    );
    assert_eq!(
        input_value(&html, "task_queue_limit"),
        DEFAULT_TASK_QUEUE_LIMIT.to_string()
    );
    assert_eq!(
        input_value(&html, "task_wait_timeout_secs"),
        DEFAULT_TASK_WAIT_TIMEOUT_SECS.to_string()
    );
    let baseline: serde_json::Value =
        serde_json::from_str(&id_value(&html, "settings-unit-baseline")).unwrap();
    assert_eq!(baseline["host"], "127.0.0.1");
    assert_eq!(baseline["port"], "9001");
    assert!(baseline.get("html_port").is_none());
    assert!(baseline.get("safe").is_none());
    assert!(
        baseline.get("root").is_none(),
        "root list lives in its own baseline, not the flat map"
    );
    let roots_baseline: serde_json::Value =
        serde_json::from_str(&id_value(&html, "settings-roots-baseline")).unwrap();
    assert_eq!(
        roots_baseline,
        serde_json::json!([{ "name": "default", "path": h.root.to_string_lossy() }])
    );
    assert_eq!(baseline["max_preview"], "20M");
    assert_eq!(baseline["archive_max_bytes"], "200M");
    assert_eq!(
        baseline["max_connections"],
        DEFAULT_MAX_CONNECTIONS.to_string()
    );
    assert_eq!(
        baseline["connection_read_timeout_secs"],
        DEFAULT_CONNECTION_READ_TIMEOUT_SECS.to_string()
    );
    assert_eq!(
        baseline["archive_extract_concurrency"],
        DEFAULT_ARCHIVE_EXTRACT_CONCURRENCY.to_string()
    );
    assert_eq!(
        baseline["search_concurrency"],
        DEFAULT_SEARCH_CONCURRENCY.to_string()
    );
    assert_eq!(
        baseline["package_concurrency"],
        DEFAULT_PACKAGE_CONCURRENCY.to_string()
    );
    assert_eq!(
        baseline["task_queue_limit"],
        DEFAULT_TASK_QUEUE_LIMIT.to_string()
    );
    assert_eq!(
        baseline["task_wait_timeout_secs"],
        DEFAULT_TASK_WAIT_TIMEOUT_SECS.to_string()
    );
    for removed in [
        "no_search",
        "search_scan_files",
        "search_scan_time_ms",
        "search_max_groups",
        "search_max_hits",
        "search_hits_per_file",
    ] {
        assert!(
            !has_input(&html, removed),
            "removed search field {removed} must not render"
        );
        assert!(
            baseline.get(removed).is_none(),
            "baseline must omit removed search key {removed}"
        );
    }

    // A changed root is saved and echoed by the form; while the unit runs, the
    // runtime card keeps showing the root the live service actually serves.
    let alt = h.base_dir.join("alt-root");
    std::fs::create_dir_all(&alt).unwrap();
    let mut pending_form = h.valid_form();
    pending_form.set("port", "9001");
    pending_form.set_root("default", &alt);
    let pending = h.post(&cookie, &pending_form, true, &[]).await;
    assert_eq!(pending.status, StatusCode::OK, "{}", pending.body);
    let pending_html = h.page_html(&cookie).await;
    assert!(!pending_html.contains("已保存待重启"));
    assert!(!pending_html.contains("settings-saved-root"));
    assert!(!pending_html.contains("settings-saved-main-port"));
    assert!(!pending_html.contains("HTML 第二 origin"));
    assert!(
        pending_html.contains(&format!(
            "id=\"settings-running-root\" title=\"{}\"",
            h.root.display()
        )),
        "running status card reports the serving root, not the pending saved root"
    );
    assert!(
        !pending_html.contains(&format!(
            "id=\"settings-running-root\" title=\"{}\"",
            alt.display()
        )),
        "newly saved root must not appear as the serving root before restart"
    );
    assert_eq!(input_value(&pending_html, "root_name_0"), "default");
    assert_eq!(
        input_value(&pending_html, "root_path_0"),
        alt.to_string_lossy()
    );
    assert_eq!(
        h.stored()
            .roots
            .as_ref()
            .and_then(|roots| roots.entries().first())
            .map(|(name, path)| (name.as_str(), path.as_str())),
        Some(("default", alt.to_string_lossy().as_ref()))
    );
}

#[tokio::test]
async fn runtime_status_and_roots_are_dynamic_and_file_driven() {
    let port = Harness::free_port();
    let mut h = Harness::with(Options {
        port,
        ..Options::default()
    });
    let cookie = h.login().await;
    let html = h.page_html(&cookie).await;
    assert!(html.contains("id=\"settings-running-status\">运行中<"));
    assert!(!html.contains("settings-running-main-port"));
    assert!(html.contains(&format!(
        "id=\"settings-running-root\" title=\"{}\"",
        h.root.display()
    )));
    assert!(html.contains("value=\"restart\">保存并重启<"));
    assert_eq!(input_value(&html, "restart_code"), "abcd2345");

    // External file edit: the next render echoes the file in the form, while
    // the running status card still reports the live record's serving root.
    let alt = h.base_dir.join("file-root");
    std::fs::create_dir_all(&alt).unwrap();
    let mut stored = h.stored();
    stored.max_preview = Some("9K".to_string());
    stored.roots = Some(mirador::test_support::roots::RootMap::single(
        "alt",
        alt.to_string_lossy(),
    ));
    mirador::test_support::settings::save_stored_to(&h.settings_path, &stored).unwrap();
    let html = h.page_html(&cookie).await;
    assert_eq!(input_value(&html, "max_preview_value"), "9");
    assert_eq!(selected_option(&html, "max_preview_unit"), "K");
    assert_eq!(
        input_value(&html, "root_path_0"),
        alt.to_string_lossy(),
        "the form follows the saved file root"
    );
    assert!(html.contains(&format!(
        "id=\"settings-running-root\" title=\"{}\"",
        h.root.display()
    )));
    assert!(!html.contains(&format!(
        "id=\"settings-running-root\" title=\"{}\"",
        alt.display()
    )));

    // Stop the live unit: the same page turns red/stopped on refresh and the
    // status card falls back to the saved file root with its copy button;
    // only 保存 remains.
    h.stop_unit();
    let html = h.page_html(&cookie).await;
    assert!(html.contains("class=\"settings-config-status is-stopped\""));
    assert!(html.contains(">未运行<"));
    assert!(!html.contains("id=\"settings-running-status\">运行中<"));
    assert!(html.contains(&format!(
        "id=\"settings-running-root\" title=\"{}\"",
        alt.display()
    )));
    assert!(html.contains("data-copy-config=\"#settings-running-root\""));
    assert!(!html.contains("value=\"restart\">保存并重启<"));
    assert!(html.contains("value=\"save\">保存<"));
    assert_eq!(input_value(&html, "restart_code"), "");

    // Saving while stopped works repeatedly and leaves the page in stopped mode.
    for (preview, expected) in [("31", "31M"), ("32", "32M")] {
        let mut form = h.valid_form();
        form.set("max_preview_value", preview);
        form.set_root("alt", &alt);
        let saved = h.post(&cookie, &form, true, &[]).await;
        assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
        assert_eq!(h.stored().max_preview.as_deref(), Some(expected));
        let html = h.page_html(&cookie).await;
        assert!(html.contains("class=\"settings-config-status is-stopped\""));
        assert!(!html.contains("value=\"restart\">保存并重启<"));
    }

    // Starting the unit again (new code) turns the whole page into running
    // mode and target the new instance for 保存并重启.
    h.start_unit("nextcode");
    let html = h.page_html(&cookie).await;
    assert!(html.contains("id=\"settings-running-status\">运行中<"));
    assert!(html.contains("value=\"restart\">保存并重启<"));
    assert_eq!(input_value(&html, "restart_code"), "nextcode");
    assert!(html.contains(&format!(
        "id=\"settings-running-root\" title=\"{}\"",
        alt.display()
    )));
}

#[tokio::test]
async fn tls_clear_condition_plain_flash_and_json_no_flash() {
    let h = Harness::new();
    let cookie = h.login().await;
    let initial = h.page_html(&cookie).await;
    assert!(!initial.contains("name=\"tls_clear\""));
    let mut form = h.valid_form();
    form.set("max_preview_value", "33".to_string());
    let plain = h.post(&cookie, &form, false, &[]).await;
    assert_eq!(plain.status, StatusCode::SEE_OTHER);
    assert_eq!(plain.header("location"), Some(CLEAN));
    let flash = h.page_html(&cookie).await;
    assert!(flash.contains("id=\"settings-saved-status\" role=\"status\">设置已保存。"));
    assert!(!has_input(&flash, "safe"));
    assert_eq!(input_value(&flash, "max_preview_value"), "33");
    let consumed = h.page_html(&cookie).await;
    assert!(!consumed.contains("设置已保存。"));

    let mut json_form = h.valid_form();
    json_form.set("max_preview_value", "34".to_string());
    let json = h.post(&cookie, &json_form, true, &[]).await;
    assert_eq!(json.status, StatusCode::OK);
    let payload = json.json();
    assert_eq!(payload["ok"], true);
    assert_eq!(payload["action"], "save");
    assert_eq!(payload["redirect"], CLEAN);
    assert_eq!(payload["settings_revision"], h.revision());
    assert_eq!(payload["uploaded"], serde_json::json!({}));
    let after_json = h.page_html(&cookie).await;
    assert!(
        !after_json.contains("设置已保存。"),
        "JSON save must not set the page flash"
    );
    assert_eq!(input_value(&after_json, "settings_revision"), h.revision());

    let cert = PathBuf::from("/tmp/unit-a-cert.pem");
    let key = PathBuf::from("/tmp/unit-a-key.pem");
    let tls = Harness::with(Options {
        tls_cert: Some(cert.clone()),
        tls_key: Some(key.clone()),
        listening_tls: false,
        ..Options::default()
    });
    let cookie = tls.login().await;
    let html = tls.page_html(&cookie).await;
    assert!(
        !html.contains("当前监听"),
        "TLS listener status line is removed"
    );
    assert!(html.contains("name=\"tls_clear\""));
    assert!(html.contains("data-help-trigger=\"tls_clear\""));
    assert!(html.contains("移除 TLS 配置（改回 HTTP）"));
    assert_eq!(input_value(&html, "tls_cert_path"), cert.to_string_lossy());
    assert_eq!(input_value(&html, "tls_key_path"), key.to_string_lossy());
    assert!(!is_checked(&html, "tls_clear"));
}

#[tokio::test]
async fn error_rerender_escapes_and_preserves_form() {
    let h = Harness::new();
    let cookie = h.login().await;
    let before = h.read_settings();
    let mut form = h.valid_form();
    let injected = "<script>alert(\"root\")</script>";
    form.set("root_path_0", injected.to_string());
    form.set("max_preview_value", "33".to_string());
    let reply = h.post(&cookie, &form, false, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    assert!(!reply.body.contains("<script>alert(\"root\")</script>"));
    assert!(
        reply
            .body
            .contains("&lt;script&gt;alert(&quot;root&quot;)&lt;/script&gt;")
    );
    assert!(reply.body.contains(
        "data-open-confirm=\"1\" data-confirm-action=\"save\" data-confirm-field=\"root_path_0\""
    ));
    assert!(
        reply.body.contains(
            "根目录不存在或无法访问：&lt;script&gt;alert(&quot;root&quot;)&lt;/script&gt;"
        )
    );
    assert_eq!(input_value(&reply.body, "root_path_0"), injected);
    assert!(
        reply
            .body
            .contains("class=\"settings-root-input settings-root-path\" type=\"text\" name=\"root_path_0\" value=\"&lt;script&gt;alert(&quot;root&quot;)&lt;/script&gt;\" placeholder=\"目录路径\" aria-label=\"根目录路径\" data-label=\"根目录\" autocomplete=\"off\" spellcheck=\"false\" aria-invalid=\"true\">"),
        "first root error marks the row input: {}",
        reply.body
    );
    assert!(
        reply.body.contains(
            "id=\"settings-error-root_path_0\" role=\"alert\">根目录不存在或无法访问：&lt;script&gt;alert(&quot;root&quot;)&lt;/script&gt;</p>"
        ),
        "first root error is rendered below its row: {}",
        reply.body
    );
    assert_eq!(input_value(&reply.body, "max_preview_value"), "33");
    assert_eq!(
        h.read_settings(),
        before,
        "failed save must not write settings.toml"
    );

    let mut host_form = h.valid_form();
    host_form.set("host", "bad<script> host");
    let host_reply = h.post(&cookie, &host_form, false, &[]).await;
    assert_eq!(host_reply.status, StatusCode::BAD_REQUEST);
    assert!(!host_reply.body.contains("bad<script> host"));
    assert!(host_reply.body.contains("bad&lt;script&gt; host"));
    assert!(
        host_reply
            .body
            .contains("监听地址不能为空，也不能包含空白字符")
    );
    assert_eq!(selected_radio(&host_reply.body, "host_choice"), "custom");
    assert!(host_reply.body.contains("value=\"bad&lt;script&gt; host\""));
    assert_eq!(h.read_settings(), before);
}
