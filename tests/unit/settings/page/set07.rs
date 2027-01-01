use axum::http::StatusCode;
use mirador::test_support::limits::Limits;

use super::harness::{FormData, Harness, Options, generate_cert};

fn assert_invalid(reply: &super::harness::Reply, field: Option<&str>, message: &str) {
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let payload = reply.json();
    assert_eq!(payload["ok"], false);
    assert_eq!(
        payload["field"].as_str(),
        field,
        "unexpected field mapping for {message}: {}",
        reply.body
    );
    assert!(
        payload["error"].as_str().unwrap_or("").contains(message),
        "expected {message:?} in {}",
        reply.body
    );
}

#[tokio::test]
async fn parses_service_sizes_legacy_flat_fields_and_rejects_bad_input() {
    let h = Harness::new();
    let cookie = h.login().await;

    let mut structured = h.valid_form();
    structured.set("max_preview_value", "20".to_string());
    structured.set("max_preview_unit", "m".to_string());
    structured.set("export_max_bytes_value", "0".to_string());
    structured.set("export_max_bytes_unit", "G".to_string());
    let saved = h.post(&cookie, &structured, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    let stored = h.stored();
    assert_eq!(stored.max_preview.as_deref(), Some("20M"));
    assert_eq!(stored.export_max_bytes.as_deref(), Some("0"));

    let mut legacy = h.valid_form();
    legacy.remove("max_preview_value");
    legacy.remove("max_preview_unit");
    legacy.remove("export_max_bytes_value");
    legacy.remove("export_max_bytes_unit");
    legacy.set("max_preview", "11K");
    legacy.set("export_max_bytes", "50M");
    let saved = h.post(&cookie, &legacy, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    assert_eq!(h.stored().max_preview.as_deref(), Some("11K"));
    assert_eq!(h.stored().export_max_bytes.as_deref(), Some("50M"));

    let mut both = h.valid_form();
    both.set("max_preview", "99M");
    both.set("max_preview_value", "12");
    both.set("max_preview_unit", "K");
    let saved = h.post(&cookie, &both, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    assert_eq!(h.stored().max_preview.as_deref(), Some("12K"));

    // Removed second-origin/search fields from an old form or script are ignored
    // and never written back.
    let mut removed = h.valid_form();
    for (key, value) in [
        ("html_port", "9101"),
        ("safe", "true"),
        ("trusted", "true"),
        ("security_level", "2"),
        ("no_search", "true"),
        ("search_scan_files", "999"),
        ("search_scan_time_ms", "1234"),
        ("search_max_groups", "9"),
        ("search_max_hits", "99"),
        ("search_hits_per_file", "10"),
    ] {
        removed.set(key, value);
    }
    let saved = h.post(&cookie, &removed, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    assert_eq!(saved.json()["ok"], true);
    let removed_text = h.read_settings();
    for key in [
        "html_port",
        "safe",
        "trusted",
        "security_level",
        "no_search",
        "search_scan_files",
        "search_scan_time_ms",
        "search_max_groups",
        "search_max_hits",
        "search_hits_per_file",
    ] {
        assert!(
            !removed_text.contains(&format!("{key} = ")),
            "removed form key {key} must not be persisted:\n{removed_text}"
        );
    }

    let before = h.read_settings();
    let file = h.base_dir.join("not-a-dir.txt");
    std::fs::write(&file, "file").unwrap();
    type Case = (
        &'static str,
        Box<dyn Fn(&mut FormData)>,
        Option<&'static str>,
        &'static str,
    );
    let cases: Vec<Case> = vec![
        (
            "missing root",
            Box::new(|f: &mut FormData| {
                f.set("root_path_0", "/definitely/missing-root".to_string())
            }),
            Some("root_path_0"),
            "根目录不存在或无法访问",
        ),
        (
            "empty root",
            Box::new(|f: &mut FormData| f.set("root_path_0", String::new())),
            Some("root_path_0"),
            "根目录不能为空",
        ),
        (
            "file root",
            {
                let p = file.to_string_lossy().to_string();
                Box::new(move |f: &mut FormData| f.set("root_path_0", p.clone()))
            },
            Some("root_path_0"),
            "根目录不是目录",
        ),
        (
            "empty host",
            Box::new(|f: &mut FormData| f.set("host", String::new())),
            Some("host"),
            "监听地址不能为空，也不能包含空白字符",
        ),
        (
            "blank host",
            Box::new(|f: &mut FormData| f.set("host", "127.0.0.1 bad".to_string())),
            Some("host"),
            "监听地址不能为空，也不能包含空白字符",
        ),
        (
            "unresolvable host",
            Box::new(|f: &mut FormData| f.set("host", "no-such-host.invalid".to_string())),
            Some("host"),
            "监听地址无法解析：no-such-host.invalid",
        ),
        (
            "port text",
            Box::new(|f: &mut FormData| f.set("port", "abc".to_string())),
            Some("port"),
            "监听端口必须是 1–65535 的整数",
        ),
        (
            "port high",
            Box::new(|f: &mut FormData| f.set("port", "70000".to_string())),
            Some("port"),
            "监听端口必须是 1–65535 的整数",
        ),
        (
            "port zero",
            Box::new(|f: &mut FormData| f.set("port", "0".to_string())),
            Some("port"),
            "监听端口必须是 1–65535 的整数",
        ),
        (
            "port negative",
            Box::new(|f: &mut FormData| f.set("port", "-1".to_string())),
            Some("port"),
            "监听端口必须是 1–65535 的整数",
        ),
        (
            "size malformed",
            Box::new(|f: &mut FormData| f.set("max_preview_value", "25Msdhjsad".to_string())),
            Some("max_preview_value"),
            "--max-preview 必须是 0 或正整数",
        ),
        (
            "size empty",
            Box::new(|f: &mut FormData| f.set("max_preview_value", String::new())),
            Some("max_preview_value"),
            "--max-preview 不能为空",
        ),
        (
            "size unit",
            Box::new(|f: &mut FormData| f.set("max_preview_unit", "T".to_string())),
            Some("max_preview_value"),
            "单位必须是 B/K/M/G",
        ),
        (
            "export size",
            Box::new(|f: &mut FormData| f.set("export_max_bytes_value", "12X".to_string())),
            Some("export_max_bytes_value"),
            "--export-max-bytes 必须是 0 或正整数",
        ),
        (
            "export pages",
            Box::new(|f: &mut FormData| f.set("export_max_pages", "abc".to_string())),
            Some("export_max_pages"),
            "导出最大页数必须是整数",
        ),
        (
            "export depth",
            Box::new(|f: &mut FormData| f.set("export_max_depth", String::new())),
            Some("export_max_depth"),
            "导出最大深度必须是整数",
        ),
        (
            "archive depth zero",
            Box::new(|f: &mut FormData| f.set("archive_max_depth", "0".to_string())),
            Some("archive_max_depth"),
            "压缩包最大嵌套深度必须是 1–5 的整数",
        ),
        (
            "archive depth high",
            Box::new(|f: &mut FormData| f.set("archive_max_depth", "6".to_string())),
            Some("archive_max_depth"),
            "压缩包最大嵌套深度必须是 1–5 的整数",
        ),
        (
            "archive bytes zero",
            Box::new(|f: &mut FormData| f.set("archive_max_bytes_value", "0".to_string())),
            Some("archive_max_bytes_value"),
            "压缩包最大体积上限必须大于 0",
        ),
        (
            "archive bytes malformed",
            Box::new(|f: &mut FormData| f.set("archive_max_bytes_value", "12X".to_string())),
            Some("archive_max_bytes_value"),
            "--archive-max-bytes 必须是 0 或正整数",
        ),
        (
            "archive extracted zero",
            Box::new(|f: &mut FormData| {
                f.set("archive_max_extracted_bytes_value", "0".to_string())
            }),
            Some("archive_max_extracted_bytes_value"),
            "压缩包解压后总量上限必须大于 0",
        ),
        (
            "archive entry zero",
            Box::new(|f: &mut FormData| f.set("archive_max_entry_bytes_value", "0".to_string())),
            Some("archive_max_entry_bytes_value"),
            "压缩包单条目大小上限必须大于 0",
        ),
        (
            "archive cache zero",
            Box::new(|f: &mut FormData| f.set("archive_cache_bytes_value", "0".to_string())),
            Some("archive_cache_bytes_value"),
            "压缩包解压缓存上限必须大于 0",
        ),
        (
            "folder zip zero",
            Box::new(|f: &mut FormData| f.set("folder_zip_max_bytes_value", "0".to_string())),
            Some("folder_zip_max_bytes_value"),
            "文件夹打包临时 zip 上限必须大于 0",
        ),
        (
            "format output zero",
            Box::new(|f: &mut FormData| f.set("format_max_output_bytes_value", "0".to_string())),
            Some("format_max_output_bytes_value"),
            "格式化输出上限必须大于 0",
        ),
        (
            "concurrency zero",
            Box::new(|f: &mut FormData| f.set("format_max_concurrency", "0".to_string())),
            Some("format_max_concurrency"),
            "格式化并发数必须大于 0",
        ),
        (
            "concurrency high",
            Box::new(|f: &mut FormData| f.set("format_max_concurrency", "17".to_string())),
            Some("format_max_concurrency"),
            "格式化并发数不能超过 16",
        ),
        (
            "entries zero",
            Box::new(|f: &mut FormData| f.set("archive_max_entries", "0".to_string())),
            Some("archive_max_entries"),
            "压缩包最多条目数必须大于 0",
        ),
        (
            "entries empty",
            Box::new(|f: &mut FormData| f.set("archive_max_entries", String::new())),
            Some("archive_max_entries"),
            "压缩包最多条目数不能为空",
        ),
        (
            "max connections zero",
            Box::new(|f: &mut FormData| f.set("max_connections", "0")),
            Some("max_connections"),
            "最大连接数必须是 1–4294967295 的整数",
        ),
        (
            "max connections high",
            Box::new(|f: &mut FormData| f.set("max_connections", "4294967296")),
            Some("max_connections"),
            "最大连接数必须是 1–4294967295 的整数",
        ),
        (
            "max connections negative",
            Box::new(|f: &mut FormData| f.set("max_connections", "-1")),
            Some("max_connections"),
            "最大连接数必须是 1–4294967295 的整数",
        ),
        (
            "max connections text",
            Box::new(|f: &mut FormData| f.set("max_connections", "+1")),
            Some("max_connections"),
            "最大连接数必须是 1–4294967295 的整数",
        ),
        (
            "max connections empty",
            Box::new(|f: &mut FormData| f.set("max_connections", String::new())),
            Some("max_connections"),
            "最大连接数不能为空",
        ),
        (
            "read timeout zero",
            Box::new(|f: &mut FormData| f.set("connection_read_timeout_secs", "0")),
            Some("connection_read_timeout_secs"),
            "连接读超时必须是 1–4294967295 的整数（秒）",
        ),
        (
            "read timeout text",
            Box::new(|f: &mut FormData| f.set("connection_read_timeout_secs", "abc")),
            Some("connection_read_timeout_secs"),
            "连接读超时必须是 1–4294967295 的整数（秒）",
        ),
        (
            "read timeout empty",
            Box::new(|f: &mut FormData| f.set("connection_read_timeout_secs", String::new())),
            Some("connection_read_timeout_secs"),
            "连接读超时不能为空",
        ),
        (
            "extract concurrency zero",
            Box::new(|f: &mut FormData| f.set("archive_extract_concurrency", "0")),
            Some("archive_extract_concurrency"),
            "压缩包解压并发必须是 1–4294967295 的整数",
        ),
        (
            "extract concurrency empty",
            Box::new(|f: &mut FormData| f.set("archive_extract_concurrency", String::new())),
            Some("archive_extract_concurrency"),
            "压缩包解压并发不能为空",
        ),
        (
            "search concurrency zero",
            Box::new(|f: &mut FormData| f.set("search_concurrency", "0")),
            Some("search_concurrency"),
            "搜索并发必须是 1–4294967295 的整数",
        ),
        (
            "search concurrency high",
            Box::new(|f: &mut FormData| f.set("search_concurrency", "4294967296")),
            Some("search_concurrency"),
            "搜索并发必须是 1–4294967295 的整数",
        ),
        (
            "package concurrency zero",
            Box::new(|f: &mut FormData| f.set("package_concurrency", "0")),
            Some("package_concurrency"),
            "打包与离线导出并发必须是 1–4294967295 的整数",
        ),
        (
            "package concurrency empty",
            Box::new(|f: &mut FormData| f.set("package_concurrency", String::new())),
            Some("package_concurrency"),
            "打包与离线导出并发不能为空",
        ),
        (
            "queue limit high",
            Box::new(|f: &mut FormData| f.set("task_queue_limit", "4294967296")),
            Some("task_queue_limit"),
            "重任务等待队列必须是 0–4294967295 的整数",
        ),
        (
            "queue limit negative",
            Box::new(|f: &mut FormData| f.set("task_queue_limit", "-1")),
            Some("task_queue_limit"),
            "重任务等待队列必须是 0–4294967295 的整数",
        ),
        (
            "queue limit text",
            Box::new(|f: &mut FormData| f.set("task_queue_limit", "abc")),
            Some("task_queue_limit"),
            "重任务等待队列必须是 0–4294967295 的整数",
        ),
        (
            "queue limit empty",
            Box::new(|f: &mut FormData| f.set("task_queue_limit", String::new())),
            Some("task_queue_limit"),
            "重任务等待队列不能为空",
        ),
        (
            "task wait high",
            Box::new(|f: &mut FormData| f.set("task_wait_timeout_secs", "4294967296")),
            Some("task_wait_timeout_secs"),
            "最长排队等待必须是 0–4294967295 的整数（秒）",
        ),
        (
            "task wait empty",
            Box::new(|f: &mut FormData| f.set("task_wait_timeout_secs", String::new())),
            Some("task_wait_timeout_secs"),
            "最长排队等待不能为空",
        ),
    ];
    for (label, mutate, field, message) in cases {
        let mut form = h.valid_form();
        mutate(&mut form);
        let reply = h.post(&cookie, &form, true, &[]).await;
        let payload = reply.json();
        assert_eq!(
            reply.status,
            StatusCode::BAD_REQUEST,
            "{label}: {}",
            reply.body
        );
        assert_eq!(payload["ok"], false, "{label}");
        assert_eq!(payload["field"].as_str(), field, "{label}: {}", reply.body);
        assert!(
            payload["error"].as_str().unwrap_or("").contains(message),
            "{label}: expected {message:?} in {}",
            reply.body
        );
    }
    assert_eq!(
        h.read_settings(),
        before,
        "invalid payloads must not write settings.toml"
    );

    // Lower/upper bounds are inclusive and queue/wait accept 0.
    for (name, value) in [
        ("max_connections", "1"),
        ("max_connections", "4294967295"),
        ("connection_read_timeout_secs", "1"),
        ("connection_read_timeout_secs", "4294967295"),
        ("archive_extract_concurrency", "1"),
        ("archive_extract_concurrency", "4294967295"),
        ("search_concurrency", "1"),
        ("search_concurrency", "4294967295"),
        ("package_concurrency", "1"),
        ("package_concurrency", "4294967295"),
        ("task_queue_limit", "0"),
        ("task_queue_limit", "4294967295"),
        ("task_wait_timeout_secs", "0"),
        ("task_wait_timeout_secs", "4294967295"),
    ] {
        let mut form = h.valid_form();
        form.set(name, value);
        let reply = h.post(&cookie, &form, true, &[]).await;
        assert_eq!(
            reply.status,
            StatusCode::OK,
            "{name}={value}: {}",
            reply.body
        );
    }
}

#[tokio::test]
async fn resource_limits_defaults_overrides_and_archive_depth() {
    let h = Harness::new();
    let cookie = h.login().await;
    let base = h.valid_form();
    let saved = h.post(&cookie, &base, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    let stored = h.stored();
    let defaults = Limits::default();
    assert_eq!(stored.archive_max_entries, Some(20000));
    assert_eq!(stored.format_max_concurrency, Some(2));
    assert_eq!(stored.archive_max_depth, Some(2));
    assert_eq!(
        stored.max_connections,
        Some(defaults.traffic.connections.max_connections)
    );
    assert_eq!(
        stored.connection_read_timeout_secs,
        Some(defaults.traffic.connections.read_timeout_secs)
    );
    assert_eq!(
        stored.archive_extract_concurrency,
        Some(defaults.traffic.tasks.archive_extract_concurrency)
    );
    assert_eq!(
        stored.search_concurrency,
        Some(defaults.traffic.tasks.search_concurrency)
    );
    assert_eq!(
        stored.package_concurrency,
        Some(defaults.traffic.tasks.package_concurrency)
    );
    assert_eq!(
        stored.task_queue_limit,
        Some(defaults.traffic.tasks.queue_limit)
    );
    assert_eq!(
        stored.task_wait_timeout_secs,
        Some(defaults.traffic.tasks.wait_timeout_secs)
    );
    assert_eq!(stored.limits().unwrap(), defaults);

    let mut custom = h.valid_form();
    for (name, value) in [
        ("archive_max_bytes_value", "150"),
        ("archive_max_bytes_unit", "M"),
        ("archive_max_extracted_bytes_value", "2"),
        ("archive_max_extracted_bytes_unit", "G"),
        ("archive_max_entries", "1234"),
        ("archive_max_entry_bytes_value", "50"),
        ("archive_max_entry_bytes_unit", "M"),
        ("archive_cache_bytes_value", "3"),
        ("archive_cache_bytes_unit", "G"),
        ("folder_zip_max_bytes_value", "128"),
        ("folder_zip_max_bytes_unit", "M"),
        ("format_max_output_bytes_value", "16"),
        ("format_max_output_bytes_unit", "M"),
        ("format_max_concurrency", "3"),
        ("max_connections", "17"),
        ("connection_read_timeout_secs", "9"),
        ("archive_extract_concurrency", "5"),
        ("search_concurrency", "6"),
        ("package_concurrency", "2"),
        ("task_queue_limit", "0"),
        ("task_wait_timeout_secs", "0"),
        ("archive_max_depth", "3"),
    ] {
        custom.set(name, value.to_string());
    }
    let saved = h.post(&cookie, &custom, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    let stored = h.stored();
    let limits = stored.limits().unwrap();
    assert_eq!(limits.archive.max_bytes, 150 * 1024 * 1024);
    assert_eq!(limits.archive.max_extracted_bytes, 2 * 1024 * 1024 * 1024);
    assert_eq!(limits.archive.max_entries, 1234);
    assert_eq!(limits.archive.max_entry_bytes, 50 * 1024 * 1024);
    assert_eq!(limits.archive.cache_bytes, 3 * 1024 * 1024 * 1024);
    assert_eq!(limits.folder_zip.max_bytes, 128 * 1024 * 1024);
    assert_eq!(limits.format.max_output_bytes, 16 * 1024 * 1024);
    assert_eq!(limits.format.max_concurrency, 3);
    assert_eq!(limits.traffic.connections.max_connections, 17);
    assert_eq!(limits.traffic.connections.read_timeout_secs, 9);
    assert_eq!(limits.traffic.tasks.archive_extract_concurrency, 5);
    assert_eq!(limits.traffic.tasks.search_concurrency, 6);
    assert_eq!(limits.traffic.tasks.package_concurrency, 2);
    assert_eq!(limits.traffic.tasks.queue_limit, 0);
    assert_eq!(limits.traffic.tasks.wait_timeout_secs, 0);
    assert_eq!(stored.task_queue_limit, Some(0));
    assert_eq!(stored.task_wait_timeout_secs, Some(0));
    assert_eq!(stored.archive_max_depth, Some(3));
    assert_eq!(stored.folder_zip_max_bytes.as_deref(), Some("128M"));

    for depth in ["1", "5"] {
        let mut form = h.valid_form();
        form.set("archive_max_depth", depth.to_string());
        let reply = h.post(&cookie, &form, true, &[]).await;
        assert_eq!(
            reply.status,
            StatusCode::OK,
            "depth {depth}: {}",
            reply.body
        );
    }
    for depth in ["0", "6", "abc", ""] {
        let mut form = h.valid_form();
        form.set("archive_max_depth", depth.to_string());
        let reply = h.post(&cookie, &form, true, &[]).await;
        assert_invalid(
            &reply,
            Some("archive_max_depth"),
            "压缩包最大嵌套深度必须是 1–5 的整数",
        );
    }
    let mut omitted = h.valid_form();
    omitted.remove("archive_max_depth");
    let reply = h.post(&cookie, &omitted, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(h.stored().archive_max_depth, Some(2));
}

#[tokio::test]
async fn listen_preflight_checks_main_port_and_skips_own_port() {
    let h = Harness::new();
    let cookie = h.login().await;
    let busy = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let busy_port = busy.local_addr().unwrap().port();
    let mut form = h.valid_form();
    form.set("port", busy_port.to_string());
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_invalid(
        &reply,
        Some("port"),
        &format!("无法监听 127.0.0.1:{busy_port}，端口可能被占用"),
    );
    drop(busy);

    let mut bad_host = h.valid_form();
    bad_host.set("host", "no-such-host.invalid");
    let reply = h.post(&cookie, &bad_host, true, &[]).await;
    assert_invalid(
        &reply,
        Some("host"),
        "监听地址无法解析：no-such-host.invalid",
    );

    // The running main port is skipped even when this harness does not bind it.
    let own = Harness::with(Options {
        port: 8137,
        ..Options::default()
    });
    let cookie = own.login().await;
    assert_eq!(own.page(&cookie).await.status, StatusCode::OK);
    let mut form = own.valid_form();
    form.set("port", "8137");
    let reply = own.post(&cookie, &form, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(own.stored().port, Some(8137));
}

#[tokio::test]
async fn plugin_switches_removal_preservation_and_core_skip() {
    let h = Harness::new();
    let cookie = h.login().await;
    let mut form = h.valid_form();
    form.set("plugins_form", "1");
    form.set("plugin:format-prettier-java", "on");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let plugins = h.stored().plugins;
    assert_eq!(plugins.get("format-prettier"), Some(&false));
    assert_eq!(plugins.get("format-prettier-java"), None);
    assert_eq!(plugins.get("core-fs"), None);
    assert!(
        !plugins.keys().any(|id| id.starts_with("ext-")),
        "saving only collects real plugin records: {plugins:?}"
    );
    assert_eq!(
        plugins.len(),
        1,
        "only the unchecked built-in formatter is stored: {plugins:?}"
    );

    // Without plugins_form the snapshot's plugin overrides are preserved.
    {
        let mut snapshot = h.runtime.snapshot().lock().unwrap();
        let mut effective = snapshot.effective().clone();
        effective
            .plugins
            .insert("format-prettier".to_string(), false);
        snapshot.set_effective(effective);
    }
    let mut form = h.valid_form();
    form.remove("plugins_form");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(h.stored().plugins.get("format-prettier"), Some(&false));

    // Checked switches are removed from overrides; core plugins cannot be disabled.
    let mut form = h.valid_form();
    form.set("plugins_form", "1");
    form.set("plugin:format-prettier", "on");
    form.set("plugin:format-prettier-java", "on");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let plugins = h.stored().plugins;
    assert_eq!(plugins.get("format-prettier"), None);
    assert_eq!(plugins.get("format-prettier-java"), None);
    assert_eq!(plugins.get("core-fs"), None);
    assert!(
        plugins.is_empty(),
        "all built-in switches checked leaves no overrides: {plugins:?}"
    );
}

#[tokio::test]
async fn tls_absolute_paths_pairing_and_invalid_material() {
    let h = Harness::new();
    let cookie = h.login().await;
    let before = h.read_settings();
    // Missing TLS files live under this test's temporary harness directory:
    // absolute, never created, and never in the shared system temp directory.
    let missing_cert = h.base_dir.join("missing-cert.pem");
    let missing_key = h.base_dir.join("missing-key.pem");
    assert!(
        !missing_cert.exists() && !missing_key.exists(),
        "the TLS fixtures must stay missing for the read-failure branch"
    );
    let missing_cert = missing_cert.to_string_lossy().to_string();
    let missing_key = missing_key.to_string_lossy().to_string();

    let mut form = h.valid_form();
    form.set("tls_cert_path", "certs/cert.pem");
    form.set("tls_key_path", "certs/key.pem");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_invalid(
        &reply,
        Some("tls_cert_path"),
        "TLS 证书路径必须是服务器上的绝对路径",
    );

    let mut form = h.valid_form();
    form.set("tls_cert_path", missing_cert.clone());
    form.set("tls_key_path", "certs/key.pem");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_invalid(
        &reply,
        Some("tls_key_path"),
        "TLS 私钥路径必须是服务器上的绝对路径",
    );

    let mut form = h.valid_form();
    form.set("tls_cert_path", missing_cert.clone());
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_invalid(
        &reply,
        Some("tls_cert_path"),
        "启用 TLS 需要同时提供证书和私钥",
    );

    let mut form = h.valid_form();
    form.set("tls_key_path", missing_key.clone());
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_invalid(
        &reply,
        Some("tls_cert_path"),
        "启用 TLS 需要同时提供证书和私钥",
    );

    let mut form = h.valid_form();
    form.set("tls_cert_path", missing_cert.clone());
    form.set("tls_key_path", missing_key.clone());
    let reply = h.post(&cookie, &form, true, &[]).await;
    let payload = reply.json();
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    assert_eq!(payload["field"], "tls_cert_path");
    assert!(payload["error"].as_str().unwrap().contains("TLS 配置无效"));
    assert!(
        payload["error"]
            .as_str()
            .unwrap()
            .contains("无法读取 TLS 证书")
    );

    let bogus_cert = h.base_dir.join("bogus-cert.pem");
    let bogus_key = h.base_dir.join("bogus-key.pem");
    std::fs::write(&bogus_cert, "not a certificate").unwrap();
    std::fs::write(&bogus_key, "not a key").unwrap();
    let mut form = h.valid_form();
    form.set("tls_cert_path", bogus_cert.to_string_lossy());
    form.set("tls_key_path", bogus_key.to_string_lossy());
    let reply = h.post(&cookie, &form, true, &[]).await;
    let payload = reply.json();
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    assert_eq!(payload["field"], "tls_cert_path");
    assert!(payload["error"].as_str().unwrap().contains("TLS 配置无效"));
    assert_eq!(
        h.read_settings(),
        before,
        "failed TLS saves must not write settings.toml"
    );
}

#[tokio::test]
async fn tls_picker_copy_help_dual_mapping_and_external_echo_replacement() {
    let h = Harness::new();
    let cookie = h.login().await;
    let html = h.page_html(&cookie).await;
    assert!(html.contains("<span>TLS 证书"));
    assert!(html.contains("<span>TLS 私钥"));
    assert!(!html.contains("TLS 证书服务器路径"));
    assert!(!html.contains("TLS 私钥服务器路径"));
    assert!(html.contains("title=\"选择本机证书上传（会替换路径）\""));
    assert!(html.contains("title=\"选择本机私钥上传（会替换路径）\""));
    assert_eq!(
        html.matches("<span class=\"path-picker-label\">上传文件</span>")
            .count(),
        2
    );
    assert!(html.contains("aria-label=\"移除 TLS 证书\""));
    assert!(html.contains("aria-label=\"移除 TLS 私钥\""));
    assert!(html.contains("data-path-title=\"选择本机证书上传（会替换路径）\""));
    assert!(html.contains("data-path-title=\"选择本机私钥上传（会替换路径）\""));
    let help = html
        .split("id=\"settings-help-tls_cert_path\"")
        .nth(1)
        .expect("tls cert help panel");
    assert!(help.contains("HTTPS 证书链文件。填服务器上的路径，或上传本机文件，只留一种。"));
    assert!(help.contains("选了文件会替换路径；移除文件后可改填路径。证书和私钥要一起配。"));
    assert!(!html.contains("同时提供时上传优先"));

    let before = h.read_settings();
    let tls = h.instance_dir.join("tls");
    let dual_cert = h
        .base_dir
        .join("unit-dual-cert.pem")
        .to_string_lossy()
        .to_string();
    let dual_key = h
        .base_dir
        .join("unit-dual-key.pem")
        .to_string_lossy()
        .to_string();
    let mut cert_dual = h.valid_form();
    cert_dual.set("tls_cert_path", dual_cert);
    cert_dual.file("tls_cert_file", "cert.pem", b"cert".to_vec());
    let reply = h.post(&cookie, &cert_dual, true, &[]).await;
    assert_invalid(
        &reply,
        Some("tls_cert_path"),
        "TLS 证书不能既填路径又上传文件，请刷新页面后重试。",
    );
    assert_eq!(
        reply.json()["error"],
        "TLS 证书不能既填路径又上传文件，请刷新页面后重试。"
    );

    let mut key_dual = h.valid_form();
    key_dual.set("tls_key_path", dual_key);
    key_dual.file("tls_key_file", "key.pem", b"key".to_vec());
    let reply = h.post(&cookie, &key_dual, true, &[]).await;
    assert_invalid(
        &reply,
        Some("tls_key_path"),
        "TLS 私钥不能既填路径又上传文件，请刷新页面后重试。",
    );
    assert_eq!(
        reply.json()["error"],
        "TLS 私钥不能既填路径又上传文件，请刷新页面后重试。"
    );
    assert_eq!(h.read_settings(), before);
    assert!(!tls.exists(), "dual-value conflict writes no TLS files");

    // The current external pair echoed in the form + uploads = old-page
    // compatibility: the upload replaces both paths.
    let certs = h.base_dir.join("certs");
    let (cert_a, key_a) = generate_cert(&certs, "echo-a");
    let (cert_b, key_b) = generate_cert(&certs, "echo-b");
    let mut manual = h.valid_form();
    manual.set("tls_cert_path", cert_a.to_string_lossy());
    manual.set("tls_key_path", key_a.to_string_lossy());
    let reply = h.post(&cookie, &manual, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["uploaded"], serde_json::json!({}));

    let mut echo = h.valid_form();
    echo.set("tls_cert_path", cert_a.to_string_lossy());
    echo.set("tls_key_path", key_a.to_string_lossy());
    echo.file("tls_cert_file", "cert.pem", std::fs::read(&cert_b).unwrap());
    echo.file("tls_key_file", "key.pem", std::fs::read(&key_b).unwrap());
    let reply = h.post(&cookie, &echo, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let payload = reply.json();
    assert_eq!(
        payload["uploaded"]["tls_cert_path"],
        tls.join("cert.pem").to_string_lossy().as_ref()
    );
    assert_eq!(
        payload["uploaded"]["tls_key_path"],
        tls.join("key.pem").to_string_lossy().as_ref()
    );
    assert_eq!(
        h.stored().tls_cert.as_deref(),
        Some(tls.join("cert.pem").to_string_lossy().as_ref())
    );
    assert_eq!(
        std::fs::read(tls.join("cert.pem")).unwrap(),
        std::fs::read(&cert_b).unwrap()
    );
}
