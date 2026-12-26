#![allow(clippy::await_holding_lock)]
use super::*;

// ---------------------------------------------------------------------------
// PLG-07 /_format 契约、系统格式化与错误分类
// ---------------------------------------------------------------------------

#[test]
fn format_route_contract_is_pinned_in_server_sources() {
    let content = source_text("src/server/content.rs");
    for needle in [
        "pub(super) async fn format_source",
        "internal_marker(&query) != Some(\"format\")",
        "if request.method() != Method::POST",
        "StatusCode::METHOD_NOT_ALLOWED",
        "\"这个操作暂时不支持\"",
        "33 * 1024 * 1024",
        "\"请求体过大\"",
        "\"请求格式不正确\"",
        "state.plugins.provider_by_id(&request.provider)",
        "\"找不到对应的格式化器\"",
        "!matches!(provider.engine, FormatEngine::System { .. })",
        "\"该格式化器在浏览器端运行\"",
        "let hard_limit = 32 * 1024 * 1024u64;",
        "state.max_preview.min(hard_limit)",
        "\"文件超过预览上限，无法格式化\"",
        "StatusCode::UNPROCESSABLE_ENTITY",
        "\"kind\": error.kind",
        "\"message\": error.message",
        "\"hint\": error.hint",
        "text_response(StatusCode::OK, formatted)",
    ] {
        assert!(content.contains(needle), "content.rs missing {needle:?}");
    }
    let server = source_text("src/server.rs");
    assert!(server.contains(".route(\"/_format\", any(format_source))"));
    let entry = source_text("src/server.rs");
    assert!(entry.contains("format_source"));
}

#[cfg(unix)]
#[tokio::test]
async fn stderr_classification_never_echoes_raw_output() {
    let _lock = lock_env();
    let tmp = tempfile::tempdir().unwrap();
    let host = default_host();
    let cases: &[(&str, &str, &str, &str, &str, &str)] = &[
        (
            "parse",
            "printf 'error: unexpected token' >&2\nexit 2",
            "parse",
            "当前格式化器无法解析这个文件。",
            "文件可能使用了它暂不支持的语法或版本。",
            "unexpected token",
        ),
        (
            "offline",
            "printf 'failed to fetch schema catalog' >&2\nexit 1",
            "offline",
            "格式化器尝试联网获取配置，已被阻止。",
            "请改用不需要联网的格式化器。",
            "schema catalog",
        ),
        (
            "incompatible",
            "printf 'unsupported edition 2015' >&2\nexit 1",
            "incompatible",
            "当前格式化器的语言版本与这个文件不匹配。",
            "可在设置页选择兼容该语言版本的格式化器。",
            "edition 2015",
        ),
        (
            "unknown",
            "printf 'rustfmt exploded with SECRET-TOKEN' >&2\nexit 2",
            "unknown",
            "格式化器没有返回结果。",
            "可在设置页检查工具配置。",
            "SECRET-TOKEN",
        ),
    ];
    for (name, body, kind, message, hint, secret) in cases {
        let provider = script_provider(tmp.path(), name, body, 5000);
        let failure = execute_format_provider(&host, &provider, "input", "a.txt")
            .await
            .unwrap_err();
        assert_eq!(failure.kind, *kind, "{name}");
        assert_eq!(failure.message, *message, "{name}");
        assert_eq!(failure.hint, *hint, "{name}");
        let serialized = serde_json::to_string(&failure).unwrap();
        assert!(!serialized.contains(secret), "{name}: {serialized}");
        assert!(!serialized.contains("stderr"), "{name}: {serialized}");
    }

    // Non-UTF-8 stdout is classified as invalid, not lossily decoded.
    let invalid = script_provider(tmp.path(), "invalid", "printf '\\377'", 5000);
    let failure = execute_format_provider(&host, &invalid, "input", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "invalid");
    assert_eq!(failure.message, "格式化器返回了无法识别的内容。");
    assert_eq!(failure.hint, "可在设置页更换格式化器。");

    // Missing/unspawnable command is unavailable.
    let missing = sys_provider(
        "missing-provider",
        "missing-plugin",
        &["txt"],
        &tmp.path().join("does-not-exist"),
        &[],
        &[],
        &[],
        5000,
        1,
    );
    let failure = execute_format_provider(&host, &missing, "input", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "unavailable");
    assert_eq!(failure.message, "格式化器无法启动。");
    assert_eq!(
        failure.hint,
        "请在设置页确认工具路径可用，或更换其他格式化器。"
    );

    // Prettier providers are browser-side only: the server endpoint cannot
    // execute them and returns a dedicated product message.
    let prettier = host.provider_by_id("prettier-json").unwrap().clone();
    let failure = execute_format_provider(&host, &prettier, "{}", "a.json")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "unavailable");
    assert_eq!(failure.message, "该格式化器在浏览器中运行。");
    assert_eq!(failure.hint, "请使用页面上的格式化操作。");
}

#[cfg(unix)]
#[tokio::test]
async fn output_limit_timeout_and_busy_gate() {
    let _lock = lock_env();
    let tmp = tempfile::tempdir().unwrap();
    let host = default_host().with_format_limits(FormatLimits {
        max_output_bytes: 8,
        max_concurrency: 1,
    });

    let eight = script_provider(tmp.path(), "eight", "printf '12345678'", 5000);
    assert_eq!(
        execute_format_provider(&host, &eight, "input", "a.txt")
            .await
            .unwrap(),
        "12345678"
    );
    let nine = script_provider(tmp.path(), "nine", "printf '123456789'", 5000);
    let failure = execute_format_provider(&host, &nine, "input", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "output");
    assert_eq!(failure.message, "格式化输出超过上限（8 字节）。");
    assert_eq!(failure.hint, "可在设置页调高「格式化输出上限」。");
    assert!(
        !serde_json::to_string(&failure)
            .unwrap()
            .contains("123456789")
    );

    // Timeout is reported with the configured duration and leaves no output.
    let slow = script_provider(tmp.path(), "slow", "/bin/sleep 2\n/bin/cat", 100);
    let started = tokio::time::Instant::now();
    let failure = execute_format_provider(&host, &slow, "input", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "timeout");
    assert_eq!(failure.message, "格式化超时（100 ms）。");
    assert_eq!(failure.hint, "文件可能过大，或格式化器没有响应。");
    assert!(
        started.elapsed() < Duration::from_millis(1800),
        "timeout must abort the child instead of waiting for /bin/sleep 2"
    );

    // Concurrency gate: while one request holds the only slot, another
    // request is rejected immediately with `busy` (no queueing).
    let marker = tmp.path().join("busy-started");
    let program = write_script(
        tmp.path(),
        "hold",
        &script(": > \"$MARK\"\n/bin/sleep 0.4\n/bin/cat"),
    );
    let held = sys_provider(
        "held",
        "held-plugin",
        &["txt"],
        &program,
        &[],
        &[],
        &[("MARK", marker.to_str().unwrap())],
        5000,
        1,
    );
    let (first, second) = tokio::time::timeout(Duration::from_secs(8), async {
        tokio::join!(
            execute_format_provider(&host, &held, "hi", "a.txt"),
            async {
                wait_file(&marker).await;
                execute_format_provider(&host, &held, "hi", "a.txt").await
            }
        )
    })
    .await
    .expect("busy gate scenario timed out");
    assert_eq!(first.unwrap(), "hi");
    let failure = second.unwrap_err();
    assert_eq!(failure.kind, "busy");
    assert_eq!(failure.message, "当前有格式化任务正在进行。");
    assert_eq!(failure.hint, "请等当前任务完成后再试。");

    // With two slots a second concurrent request is accepted and runs.
    let host2 = default_host().with_format_limits(FormatLimits {
        max_output_bytes: 1024,
        max_concurrency: 2,
    });
    let marker2 = tmp.path().join("second-started");
    let marker3 = tmp.path().join("third-started");
    let program2 = write_script(
        tmp.path(),
        "hold2",
        &script(": > \"$MARK\"\n/bin/sleep 0.3\n/bin/cat"),
    );
    let first_provider = sys_provider(
        "held-a",
        "held-plugin",
        &["txt"],
        &program2,
        &[],
        &[],
        &[("MARK", marker2.to_str().unwrap())],
        5000,
        1,
    );
    let second_provider = sys_provider(
        "held-b",
        "held-plugin",
        &["txt"],
        &program2,
        &[],
        &[],
        &[("MARK", marker3.to_str().unwrap())],
        5000,
        1,
    );
    let (first, second) = tokio::time::timeout(Duration::from_secs(8), async {
        tokio::join!(
            execute_format_provider(&host2, &first_provider, "a", "a.txt"),
            async {
                wait_file(&marker2).await;
                execute_format_provider(&host2, &second_provider, "b", "b.txt").await
            }
        )
    })
    .await
    .expect("parallel gate scenario timed out");
    assert_eq!(first.unwrap(), "a");
    assert_eq!(second.unwrap(), "b");
}

#[cfg(unix)]
#[tokio::test]
async fn fallback_retries_only_retryable_failures_and_keeps_first_failure() {
    let _lock = lock_env();
    let tmp = tempfile::tempdir().unwrap();
    let host = default_host();
    let limited = default_host().with_format_limits(FormatLimits {
        max_output_bytes: 8,
        max_concurrency: 2,
    });

    // Retryable parse/incompatible failure: the fallback args run and win.
    let first = tmp.path().join("retried");
    let program = write_script(
        tmp.path(),
        "retry",
        &script(
            "if [ -f \"$FIRST\" ]; then printf 'ok'; else : > \"$FIRST\"; printf 'error: unexpected token' >&2; exit 1; fi",
        ),
    );
    let provider = sys_provider(
        "retry",
        "retry-plugin",
        &["txt"],
        &program,
        &[],
        &[&["--fallback"]],
        &[("FIRST", first.to_str().unwrap())],
        5000,
        1,
    );
    assert_eq!(
        execute_format_provider(&host, &provider, "x", "a.txt")
            .await
            .unwrap(),
        "ok"
    );

    // When every attempt fails, the first failure kind is returned.
    let all_fail_program = write_script(
        tmp.path(),
        "allfail",
        &script("printf 'error: unexpected token' >&2\nexit 1"),
    );
    let all_fail = sys_provider(
        "allfail",
        "allfail-plugin",
        &["txt"],
        &all_fail_program,
        &[],
        &[&["--fallback"]],
        &[],
        5000,
        1,
    );
    let failure = execute_format_provider(&host, &all_fail, "x", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "parse");
    assert!(!failure.message.contains("unexpected token"));

    // Output overflow is not retryable: only the primary invocation runs.
    let count = tmp.path().join("count");
    let overflow_program = write_script(
        tmp.path(),
        "overflow-count",
        &script("printf x >> \"$COUNT\"\nprintf '123456789'"),
    );
    let overflow = sys_provider(
        "overflow",
        "overflow-plugin",
        &["txt"],
        &overflow_program,
        &[],
        &[&["--fallback"]],
        &[("COUNT", count.to_str().unwrap())],
        5000,
        1,
    );
    let failure = execute_format_provider(&limited, &overflow, "x", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "output");
    assert_eq!(std::fs::read_to_string(&count).unwrap(), "x");

    // Timeout is not retryable either. Give the shell ample time to write its
    // marker before the timeout wins; 500ms was tight when cargo runs the
    // plugin tests concurrently on a loaded machine.
    let count2 = tmp.path().join("count-timeout");
    let timeout_program = write_script(
        tmp.path(),
        "timeout-count",
        &script("printf x >> \"$COUNT\"\n/bin/sleep 5\nprintf 'late'"),
    );
    let timeout = sys_provider(
        "timeout",
        "timeout-plugin",
        &["txt"],
        &timeout_program,
        &[],
        &[&["--fallback"]],
        &[("COUNT", count2.to_str().unwrap())],
        2000,
        1,
    );
    let failure = execute_format_provider(&host, &timeout, "x", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "timeout");
    assert_eq!(std::fs::read_to_string(&count2).unwrap(), "x");

    // Unavailable is not retryable; invalid UTF-8 is retryable.
    let missing = sys_provider(
        "missing-fallback",
        "missing-plugin",
        &["txt"],
        &tmp.path().join("nope"),
        &[],
        &[&["--fallback"]],
        &[],
        5000,
        1,
    );
    assert_eq!(
        execute_format_provider(&host, &missing, "x", "a.txt")
            .await
            .unwrap_err()
            .kind,
        "unavailable"
    );
    let invalid_once = tmp.path().join("invalid-once");
    let invalid_program = write_script(
        tmp.path(),
        "invalid-retry",
        &script(
            "if [ ! -f \"$ONCE\" ]; then : > \"$ONCE\"; printf '\\377'; else printf 'fixed'; fi",
        ),
    );
    let invalid_retry = sys_provider(
        "invalid-retry",
        "invalid-retry-plugin",
        &["txt"],
        &invalid_program,
        &[],
        &[&["--fallback"]],
        &[("ONCE", invalid_once.to_str().unwrap())],
        5000,
        1,
    );
    assert_eq!(
        execute_format_provider(&host, &invalid_retry, "x", "a.txt")
            .await
            .unwrap(),
        "fixed"
    );
}

#[cfg(unix)]
#[tokio::test]
async fn execution_uses_temp_cwd_minimal_env_and_filename_substitution() {
    let _lock = lock_env();
    let tmp = tempfile::tempdir().unwrap();
    let leak = EnvScope::set(&[("MIRADOR_TEST_LEAK", "leaked")]);
    let host = default_host();
    let program = write_script(
        tmp.path(),
        "inspect",
        &script(
            "printf 'ARGS:'\nfor a in \"$@\"; do printf ' [%s]' \"$a\"; done\nprintf '\\nPWD:%s\\nHOME:%s\\nNO_COLOR:%s\\nTERM:%s\\nCLICOLOR:%s\\nTOMBI:%s\\nLEAK:%s\\n' \"$PWD\" \"$HOME\" \"$NO_COLOR\" \"$TERM\" \"$CLICOLOR\" \"$TOMBI_OFFLINE\" \"$MIRADOR_TEST_LEAK\"\n/bin/cat",
        ),
    );
    let provider = sys_provider(
        "inspect",
        "inspect-plugin",
        &["txt"],
        &program,
        &["--file", "{filename}", "dir/{filename}"],
        &[],
        &[("TOMBI_OFFLINE", "true")],
        5000,
        1,
    );
    let output = execute_format_provider(&host, &provider, "body\n", "nested/a.txt")
        .await
        .unwrap();
    assert!(
        output.contains("ARGS: [--file] [a.txt] [dir/a.txt]\n"),
        "{output}"
    );
    assert!(output.contains("NO_COLOR:1\n"), "{output}");
    assert!(output.contains("TERM:dumb\n"), "{output}");
    assert!(output.contains("CLICOLOR:0\n"), "{output}");
    assert!(output.contains("TOMBI:true\n"), "{output}");
    assert!(
        output.contains("LEAK:\n"),
        "inherited env must be cleared: {output}"
    );
    assert!(!output.contains("leaked"), "{output}");
    let pwd = output.lines().find_map(|l| l.strip_prefix("PWD:")).unwrap();
    assert_ne!(Path::new(pwd), std::env::current_dir().unwrap());
    assert!(!pwd.starts_with(env!("CARGO_MANIFEST_DIR")), "{pwd}");
    let home = output
        .lines()
        .find_map(|l| l.strip_prefix("HOME:"))
        .unwrap();
    assert_eq!(
        Some(std::ffi::OsString::from(home)),
        std::env::var_os("HOME")
    );
    assert!(output.ends_with("body\n"));

    // Empty filename falls back to source.txt; only the basename is used.
    let output = execute_format_provider(&host, &provider, "x", "")
        .await
        .unwrap();
    assert!(
        output.contains("ARGS: [--file] [source.txt] [dir/source.txt]"),
        "{output}"
    );
    drop(leak);
}

#[test]
fn failure_serialization_fields_match_the_client_contract() {
    let failure = FormatFailure {
        kind: "parse",
        message: "m".to_string(),
        hint: "h".to_string(),
    };
    let value = serde_json::to_value(&failure).unwrap();
    assert_eq!(value.as_object().unwrap().len(), 3);
    assert_eq!(value["kind"], "parse");
    assert_eq!(value["message"], "m");
    assert_eq!(value["hint"], "h");
    let format_ts = source_text("web/src/format.ts");
    for needle in [
        "/_format?__mirador=format",
        "method: 'POST'",
        "JSON.stringify({ provider, filename, content: code })",
        "credentials: 'same-origin'",
        "parseFailurePayload",
        "typeof payload.kind === 'string'",
        "typeof payload.message === 'string'",
        "typeof payload.hint === 'string'",
        "AbortController",
    ] {
        assert!(
            format_ts.contains(needle) || format_ts.contains(&needle.replace('\'', "\"")),
            "format.ts missing {needle:?}"
        );
    }
}
