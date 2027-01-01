#[cfg(unix)]
use std::path::{Path, PathBuf};

use axum::http::StatusCode;

use super::harness::{CLEAN, FormData, Harness, help_trigger_keys, input_names, input_value};

fn global_form(h: &Harness) -> FormData {
    let mut form = FormData::new();
    form.text("csrf", h.runtime.csrf());
    form.text(
        "plugins_revision",
        mirador::test_support::plugin::plugin_config_revision_in(&h.base_dir),
    );
    form.text("action", "save");
    form
}

#[cfg(unix)]
fn uploaded_tool(base_dir: &Path, command: &str, bytes: &[u8]) -> PathBuf {
    use sha2::{Digest, Sha256};
    let hash = Sha256::digest(bytes);
    let mut hex = String::with_capacity(12);
    for byte in hash.iter().take(6) {
        hex.push_str(&format!("{byte:02x}"));
    }
    base_dir.join("tools").join(format!("{command}-{hex}"))
}

#[cfg(unix)]
fn picker_slice<'a>(html: &'a str, name: &str) -> &'a str {
    let marker = format!("name=\"{name}\"");
    let start = html
        .find(&marker)
        .unwrap_or_else(|| panic!("missing {name}"));
    let start = html[..start].rfind("<div class=\"path-picker").unwrap();
    let tail = &html[start..];
    let end = tail[1..]
        .find("<div class=\"settings-field\"")
        .map(|index| index + 1)
        .unwrap_or(tail.len());
    &tail[..end]
}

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
    assert_eq!(
        html.matches("<span class=\"path-picker-label\">上传文件</span>")
            .count(),
        9
    );
    assert_eq!(html.matches("placeholder=\"不填则自动查找\"").count(), 9);
    assert_eq!(html.matches("aria-label=\"移除 ").count(), 9);
    assert_eq!(
        html.matches(" title=\"选择本机可执行文件上传（会替换路径）\"")
            .count(),
        9
    );
    assert!(!html.contains("选择文件"));
    assert!(!html.contains("选择本机可执行文件上传\""));
    assert!(!html.contains("Web/JSON/文档/配置 · Biome 路径"));
    assert!(!html.contains("<label class=\"settings-field\"><span>Web/JSON"));
    assert!(html.contains(
        "<div class=\"settings-field\"><span>Web/JSON/文档/配置 · Biome</span><div class=\"path-picker\""
    ));
    assert!(html.contains("aria-label=\"Web/JSON/文档/配置 · Biome\""));
    assert!(html.contains("aria-label=\"移除 Biome 上传文件\""));
    assert!(html.contains("没填路径也没上传时，自动查找 PATH 或使用内置格式化器"));
    assert!(!html.contains("路径留空时沿用 PATH 探测与内置回退"));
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

#[cfg(unix)]
fn probe_script(command: &str, tag: &str) -> Vec<u8> {
    format!(
        "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo \"{command} 1.0.0\"; exit 0; fi\n# {tag}\n"
    )
    .into_bytes()
}

#[tokio::test]
async fn global_picker_selected_uploaded_echo_and_dual_value_rules() {
    let h = Harness::global();
    let cookie = h.login().await;
    let plugins_path = h.base_dir.join("plugins.toml");
    let tools_dir = h.base_dir.join("tools");
    // Platform-appropriate absolute paths: Windows rejects a leading `/...`.
    let biome_one = h.base_dir.join("biome-one").to_string_lossy().to_string();
    let biome_conflict = h
        .base_dir
        .join("biome-conflict")
        .to_string_lossy()
        .to_string();

    // Path-only save reports an empty uploaded map and renders path mode.
    let mut path_only = global_form(&h);
    path_only.set("formatter_path_biome", &biome_one);
    let reply = h.post(&cookie, &path_only, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["uploaded"], serde_json::json!({}));
    let loaded = mirador::test_support::plugin::load_plugin_config_in(Some(&h.base_dir)).0;
    assert_eq!(
        loaded.formatter_paths.get("biome").map(String::as_str),
        Some(biome_one.as_str())
    );
    let html = h.page_html(&cookie).await;
    assert_eq!(
        input_value(&html, "formatter_path_biome"),
        biome_one.as_str()
    );
    assert!(!html.contains("data-uploaded=\"1\""));
    assert!(!html.contains("is-uploaded"));

    // A different new path + file is rejected without writing config or tools.
    let before_conflict = std::fs::read(&plugins_path).unwrap();
    let mut conflict = global_form(&h);
    conflict.set("formatter_path_biome", &biome_conflict);
    conflict.file(
        "formatter_file_biome",
        "biome",
        b"#!/bin/sh\n# conflict\n".to_vec(),
    );
    let reply = h.post(&cookie, &conflict, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let payload = reply.json();
    assert_eq!(
        payload["error"],
        "格式化器 biome 不能既填路径又上传文件，请刷新页面后重试。"
    );
    assert_eq!(payload["field"], "formatter_path_biome");
    assert_eq!(std::fs::read(&plugins_path).unwrap(), before_conflict);
    assert!(!tools_dir.exists(), "conflict must not create tools/");

    // Path validation (400) runs before the dual-value check.
    let mut unknown = global_form(&h);
    unknown.set("formatter_path_nope", "/tmp/nope");
    let reply = h.post(&cookie, &unknown, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let payload = reply.json();
    assert_eq!(payload["error"], "不支持的格式化工具：nope");
    assert_eq!(payload["field"], "formatter_path_nope");

    let mut newline = global_form(&h);
    newline.set("formatter_path_biome", "/tmp/a\nb");
    let reply = h.post(&cookie, &newline, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let payload = reply.json();
    assert_eq!(payload["error"], "biome 的路径格式不正确");
    assert_eq!(payload["field"], "formatter_path_biome");

    let mut relative = global_form(&h);
    relative.set("formatter_path_biome", "bin/biome");
    relative.file("formatter_file_biome", "biome", b"#!/bin/sh\n".to_vec());
    let reply = h.post(&cookie, &relative, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let payload = reply.json();
    assert_eq!(payload["error"], "biome 的路径必须是服务器上的绝对路径");
    assert_eq!(payload["field"], "formatter_path_biome");

    // The upload limit (413) runs before the dual-value check.
    let mut too_big = global_form(&h);
    too_big.set("format_max_upload_bytes_value", "1");
    too_big.set("format_max_upload_bytes_unit", "B");
    too_big.set("formatter_path_biome", &biome_conflict);
    too_big.file("formatter_file_biome", "biome", b"#!/bin/sh\n".to_vec());
    let reply = h.post(&cookie, &too_big, true, &[]).await;
    assert_eq!(
        reply.status,
        StatusCode::PAYLOAD_TOO_LARGE,
        "{}",
        reply.body
    );
    assert!(
        reply.json()["error"]
            .as_str()
            .unwrap()
            .contains("可执行文件超过上传上限（1 字节）")
    );
    assert_eq!(reply.json()["field"], "format_max_upload_bytes_value");

    // The current saved path is the old-page echo: the upload replaces it.
    // Successful upload probes need a runnable script, so they are Unix-only;
    // Windows still covers path-only save, dual-value conflict, path validation
    // and the upload-size ordering above.
    #[cfg(unix)]
    {
        let script_one = probe_script("biome", "echo replace one");
        let tool_one = uploaded_tool(&h.base_dir, "biome", &script_one);
        let mut echo_save = global_form(&h);
        echo_save.set("formatter_path_biome", &biome_one);
        echo_save.file("formatter_file_biome", "biome", script_one.clone());
        let reply = h.post(&cookie, &echo_save, true, &[]).await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        let payload = reply.json();
        assert_eq!(
            payload["uploaded"]["formatter_path_biome"],
            tool_one.to_string_lossy().as_ref()
        );
        assert_eq!(std::fs::read(&tool_one).unwrap(), script_one);
        let loaded = mirador::test_support::plugin::load_plugin_config_in(Some(&h.base_dir)).0;
        assert_eq!(
            loaded.formatter_paths.get("biome").map(String::as_str),
            Some(tool_one.to_string_lossy().as_ref())
        );

        // Reopening the page renders the managed path as the uploaded state: the
        // hidden input keeps the managed value and the chip/actions replace the
        // visible path input.
        let html = h.page_html(&cookie).await;
        assert_eq!(
            input_value(&html, "formatter_path_biome"),
            tool_one.to_string_lossy()
        );
        let biome = picker_slice(&html, "formatter_path_biome");
        assert!(
            biome.contains("path-picker is-upload is-uploaded"),
            "{biome}"
        );
        assert!(biome.contains("data-uploaded=\"1\""), "{biome}");
        assert!(biome.contains("data-state=\"uploaded\""), "{biome}");
        assert!(
            biome.contains("<span class=\"path-picker-chip-label\">已上传</span>"),
            "{biome}"
        );
        assert!(
            biome.contains("title=\"已保存到配置目录，保存修改后生效\""),
            "{biome}"
        );
        assert!(biome.contains(">更换文件</span>"), "{biome}");
        assert!(
            biome.contains("title=\"重新选择文件（会替换当前文件）\""),
            "{biome}"
        );
        assert!(
            biome.contains("aria-label=\"移除 Biome 上传文件\""),
            "{biome}"
        );
        let rustfmt = picker_slice(&html, "formatter_path_rustfmt");
        assert!(!rustfmt.contains("is-upload"), "{rustfmt}");
        assert!(rustfmt.contains(">上传文件</span>"), "{rustfmt}");

        // The managed current value is also an echo: a new upload replaces it.
        let script_two = probe_script("biome", "echo replace two");
        let tool_two = uploaded_tool(&h.base_dir, "biome", &script_two);
        let mut replace = global_form(&h);
        replace.set(
            "formatter_path_biome",
            tool_one.to_string_lossy().to_string(),
        );
        replace.file("formatter_file_biome", "biome", script_two.clone());
        let reply = h.post(&cookie, &replace, true, &[]).await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        assert_eq!(
            reply.json()["uploaded"]["formatter_path_biome"],
            tool_two.to_string_lossy().as_ref()
        );
        assert!(
            !tool_one.exists(),
            "the unreferenced older uploaded tool is reclaimed after the commit"
        );
        assert_eq!(std::fs::read(&tool_two).unwrap(), script_two);
        let loaded = mirador::test_support::plugin::load_plugin_config_in(Some(&h.base_dir)).0;
        assert_eq!(
            loaded.formatter_paths.get("biome").map(String::as_str),
            Some(tool_two.to_string_lossy().as_ref())
        );

        // A different new path + file is rejected even when the current value is
        // managed; nothing is written and the previous tool remains untouched.
        let biome_new = h.base_dir.join("biome-new").to_string_lossy().to_string();
        let before_managed_conflict = std::fs::read(&plugins_path).unwrap();
        let before_tools: Vec<_> = std::fs::read_dir(&tools_dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        let mut managed_conflict = global_form(&h);
        managed_conflict.set("formatter_path_biome", &biome_new);
        managed_conflict.file(
            "formatter_file_biome",
            "biome",
            b"#!/bin/sh\n# managed conflict\n".to_vec(),
        );
        let reply = h.post(&cookie, &managed_conflict, true, &[]).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
        assert_eq!(
            reply.json()["error"],
            "格式化器 biome 不能既填路径又上传文件，请刷新页面后重试。"
        );
        assert_eq!(
            std::fs::read(&plugins_path).unwrap(),
            before_managed_conflict
        );
        let after_tools: Vec<_> = std::fs::read_dir(&tools_dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(before_tools, after_tools);
    }

    // Removing the uploaded tool submits an empty path and returns to path mode.
    let mut clear = global_form(&h);
    clear.set("formatter_path_biome", "");
    let reply = h.post(&cookie, &clear, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["uploaded"], serde_json::json!({}));
    let loaded = mirador::test_support::plugin::load_plugin_config_in(Some(&h.base_dir)).0;
    assert!(!loaded.formatter_paths.contains_key("biome"));
    let html = h.page_html(&cookie).await;
    assert_eq!(input_value(&html, "formatter_path_biome"), "");
    assert!(!html.contains("data-uploaded=\"1\""));
    assert!(!html.contains("is-uploaded"));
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

#[cfg(unix)]
fn write_probe_script(dir: &Path, name: &str, body: &str) -> PathBuf {
    use std::os::unix::fs::PermissionsExt;
    std::fs::create_dir_all(dir).unwrap();
    let path = dir.join(name);
    std::fs::write(&path, body).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    path
}

#[tokio::test]
async fn formatter_probe_markers_cover_every_supported_tool() {
    let commands = mirador::test_support::plugin::PluginHost::formatter_tool_commands();
    let names: Vec<&str> = commands.iter().map(|(command, _)| *command).collect();
    assert_eq!(
        names,
        [
            "biome",
            "rustfmt",
            "gofmt",
            "ruff",
            "clang-format",
            "shfmt",
            "fish_indent",
            "stylua",
            "tombi"
        ]
    );
    for command in names {
        let marker = mirador::test_support::plugin::formatter_probe_marker(command)
            .unwrap_or_else(|| panic!("missing probe marker for {command}"));
        assert!(
            marker.to_ascii_lowercase().contains(command),
            "{command}: marker {marker}"
        );
    }
    assert_eq!(
        mirador::test_support::plugin::formatter_probe_marker("prettier"),
        None
    );
    assert_eq!(
        mirador::test_support::plugin::formatter_probe_marker("biome-json"),
        None
    );
}

#[cfg(unix)]
#[tokio::test]
async fn formatter_probe_identifies_scripts_and_rejects_other_programs() {
    let tmp = tempfile::tempdir().unwrap();
    for (command, _) in mirador::test_support::plugin::PluginHost::formatter_tool_commands() {
        let good = write_probe_script(
            tmp.path(),
            &format!("good-{command}"),
            &format!("#!/bin/sh\necho \"{command} 1.0\"\n"),
        );
        assert!(
            mirador::test_support::plugin::verify_formatter_identity(command, &good).await,
            "{command} should identify itself"
        );
    }
    let wrong = write_probe_script(tmp.path(), "wrong", "#!/bin/sh\necho 'someone-else 1.0'\n");
    for command in ["biome", "rustfmt", "gofmt", "tombi"] {
        assert!(
            !mirador::test_support::plugin::verify_formatter_identity(command, &wrong).await,
            "{command} must reject an unrelated program"
        );
    }
    let missing = tmp.path().join("missing");
    assert!(!mirador::test_support::plugin::verify_formatter_identity("biome", &missing).await);
}

#[cfg(unix)]
#[tokio::test]
async fn global_save_collects_every_formatter_identity_error_and_writes_nothing() {
    let h = Harness::global();
    let cookie = h.login().await;
    let plugins_path = h.base_dir.join("plugins.toml");
    let tools_dir = h.base_dir.join("tools");
    let scripts = h.base_dir.join("probe-scripts");
    let wrong = write_probe_script(&scripts, "wrong", "#!/bin/sh\necho 'someone-else 1.0'\n");
    let good_biome = write_probe_script(
        &scripts,
        "biome-help",
        "#!/bin/sh\nif [ \"$1\" = \"--help\" ]; then echo 'Biome CLI'; exit 0; fi\nexit 1\n",
    );
    let good_rustfmt = write_probe_script(
        &scripts,
        "rustfmt",
        "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo 'rustfmt 1.0'; exit 0; fi\nexit 1\n",
    );
    let good_gofmt = write_probe_script(
        &scripts,
        "gofmt",
        "#!/bin/sh\nif [ \"$1\" = \"-h\" ]; then echo 'usage: gofmt [flags]'; exit 2; fi\nexit 2\n",
    );
    let plugins_before = std::fs::read(&plugins_path).ok();

    let mut bad = global_form(&h);
    bad.set("formatter_path_biome", wrong.to_string_lossy().as_ref());
    bad.set(
        "formatter_path_rustfmt",
        good_rustfmt.to_string_lossy().as_ref(),
    );
    bad.set("formatter_path_gofmt", wrong.to_string_lossy().as_ref());
    bad.file(
        "formatter_file_ruff",
        "fake-ruff",
        b"#!/bin/sh\necho 'unrelated-tool 1.0'\n".to_vec(),
    );
    let reply = h.post(&cookie, &bad, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let payload = reply.json();
    assert_eq!(payload["error"], "有 3 个格式化器未通过校验。");
    assert_eq!(payload["field"], "formatter_path_biome");
    assert_eq!(payload["dialog"], "confirm");
    assert_eq!(
        payload["errors"],
        serde_json::json!([
            {"field": "formatter_path_biome", "message": "这个路径不是 Biome 格式化器，请查看后重填。"},
            {"field": "formatter_path_gofmt", "message": "这个路径不是 gofmt 格式化器，请查看后重填。"},
            {"field": "formatter_path_ruff", "message": "上传的文件不是 Ruff 格式化器，请选择对应的可执行文件。"},
        ])
    );
    assert_eq!(
        std::fs::read(&plugins_path).ok(),
        plugins_before,
        "validation failure must not touch plugins.toml"
    );
    assert!(
        !tools_dir.exists(),
        "validation failure must not create tools/"
    );
    let leftovers: Vec<_> = std::fs::read_dir(&h.base_dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().to_string())
        .filter(|name| name.starts_with(".mirador-probe-"))
        .collect();
    assert!(
        leftovers.is_empty(),
        "probe temp files leaked: {leftovers:?}"
    );

    // All valid: --help / --version / -h fallbacks, an existing path, a valid
    // upload, and a missing server path (which keeps the old save-time rule).
    let ruff_script =
        b"#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo 'ruff 1.0'; exit 0; fi\nexit 1\n"
            .to_vec();
    let mut good = global_form(&h);
    good.set(
        "formatter_path_biome",
        good_biome.to_string_lossy().as_ref(),
    );
    good.set(
        "formatter_path_rustfmt",
        good_rustfmt.to_string_lossy().as_ref(),
    );
    good.set(
        "formatter_path_gofmt",
        good_gofmt.to_string_lossy().as_ref(),
    );
    good.set("formatter_path_tombi", "/nonexistent/tombi-not-checked");
    good.file("formatter_file_ruff", "ruff", ruff_script.clone());
    let reply = h.post(&cookie, &good, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let ruff_tool = uploaded_tool(&h.base_dir, "ruff", &ruff_script);
    assert_eq!(
        reply.json()["uploaded"]["formatter_path_ruff"],
        ruff_tool.to_string_lossy().as_ref()
    );
    let loaded = mirador::test_support::plugin::load_plugin_config_in(Some(&h.base_dir)).0;
    assert_eq!(
        loaded.formatter_paths.get("biome").map(String::as_str),
        Some(good_biome.to_string_lossy().as_ref())
    );
    assert_eq!(
        loaded.formatter_paths.get("tombi").map(String::as_str),
        Some("/nonexistent/tombi-not-checked")
    );
    assert_eq!(
        loaded.formatter_paths.get("ruff").map(String::as_str),
        Some(ruff_tool.to_string_lossy().as_ref())
    );
}

#[cfg(unix)]
#[tokio::test]
async fn global_save_checks_formatter_identity_before_plugins_revision() {
    let h = Harness::global();
    let cookie = h.login().await;
    let plugins_path = h.base_dir.join("plugins.toml");
    let tools_dir = h.base_dir.join("tools");
    let wrong_bytes = b"#!/bin/sh\necho 'not a formatter'\nexit 0\n".to_vec();
    let before_plugins = std::fs::read(&plugins_path).ok();
    let stale_revision = "0".repeat(64);

    // Old revision + wrong upload: identity validation returns 400 before revision 409.
    let mut stale = global_form(&h);
    stale.set("plugins_revision", &stale_revision);
    stale.file("formatter_file_biome", "wrong-biome", wrong_bytes.clone());
    let reply = h.post(&cookie, &stale, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let payload = reply.json();
    assert_eq!(payload["ok"], false);
    assert_eq!(payload["error"], "有 1 个格式化器未通过校验。");
    assert_eq!(payload["field"], "formatter_path_biome");
    assert_eq!(
        payload["errors"],
        serde_json::json!([{
            "field": "formatter_path_biome",
            "message": "上传的文件不是 Biome 格式化器，请选择对应的可执行文件。",
        }])
    );
    assert_eq!(std::fs::read(&plugins_path).ok(), before_plugins);
    assert!(
        !tools_dir.exists(),
        "identity failure must not create tools/"
    );

    // Missing revision + wrong upload: missing revision is rejected before identity.
    let mut missing = global_form(&h);
    missing.remove("plugins_revision");
    missing.file("formatter_file_biome", "wrong-biome", wrong_bytes);
    let reply = h.post(&cookie, &missing, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let payload = reply.json();
    assert_eq!(payload["ok"], false);
    assert_eq!(
        payload["error"],
        "全局设置页缺少配置版本，请刷新设置页后重试"
    );
    assert_eq!(std::fs::read(&plugins_path).ok(), before_plugins);
    assert!(!tools_dir.exists());

    // Old revision with a valid path (a nonexistent server path is not probed)
    // reaches the revision check and returns 409 without writing anything.
    let mut stale_path = global_form(&h);
    stale_path.set("plugins_revision", &stale_revision);
    stale_path.set(
        "formatter_path_biome",
        h.base_dir.join("no-such-biome").to_string_lossy(),
    );
    let reply = h.post(&cookie, &stale_path, true, &[]).await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    let payload = reply.json();
    assert!(
        payload["error"]
            .as_str()
            .unwrap_or("")
            .contains("插件配置已被其他实例修改"),
        "{}",
        reply.body
    );
    assert_eq!(std::fs::read(&plugins_path).ok(), before_plugins);
    assert!(!tools_dir.exists());
}
