use super::*;

// ---------------------------------------------------------------------------
// PLG-07 /_format 契约、系统格式化与错误分类
//
// 路由标记、请求/响应字段、客户端解析字段与 33 MiB/32 MiB 上限常量由
// `tests/check-source-contracts.mjs` 的 PLG-07 跨层契约固定；方法、状态码、
// 文案与失败分类行为由下面的单元测试和 PLG-07 集成覆盖。
// ---------------------------------------------------------------------------

#[cfg(unix)]
#[tokio::test]
async fn stderr_parse_failure_is_classified_and_redacted() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    let provider = script_provider(
        env.root(),
        "parse",
        "printf 'error: unexpected token' >&2\nexit 2",
        5000,
    );
    let failure = execute_format_provider(&host, &provider, "input", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "parse");
    assert_eq!(failure.message, "当前格式化器无法解析这个文件。");
    assert_eq!(failure.hint, "文件可能使用了它暂不支持的语法或版本。");
    let serialized = serde_json::to_string(&failure).unwrap();
    assert!(!serialized.contains("unexpected token"), "{serialized}");
    assert!(!serialized.contains("stderr"), "{serialized}");
}

#[cfg(unix)]
#[tokio::test]
async fn stderr_offline_failure_is_classified_and_redacted() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    let provider = script_provider(
        env.root(),
        "offline",
        "printf 'failed to fetch schema catalog' >&2\nexit 1",
        5000,
    );
    let failure = execute_format_provider(&host, &provider, "input", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "offline");
    assert_eq!(failure.message, "格式化器尝试联网获取配置，已被阻止。");
    assert_eq!(failure.hint, "请改用不需要联网的格式化器。");
    let serialized = serde_json::to_string(&failure).unwrap();
    assert!(!serialized.contains("schema catalog"), "{serialized}");
    assert!(!serialized.contains("stderr"), "{serialized}");
}

#[cfg(unix)]
#[tokio::test]
async fn stderr_incompatible_failure_is_classified_and_redacted() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    let provider = script_provider(
        env.root(),
        "incompatible",
        "printf 'unsupported edition 2015' >&2\nexit 1",
        5000,
    );
    let failure = execute_format_provider(&host, &provider, "input", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "incompatible");
    assert_eq!(failure.message, "当前格式化器的语言版本与这个文件不匹配。");
    assert_eq!(failure.hint, "可在设置页选择兼容该语言版本的格式化器。");
    let serialized = serde_json::to_string(&failure).unwrap();
    assert!(!serialized.contains("edition 2015"), "{serialized}");
    assert!(!serialized.contains("stderr"), "{serialized}");
}

#[cfg(unix)]
#[tokio::test]
async fn stderr_unknown_failure_never_echoes_raw_output() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    let provider = script_provider(
        env.root(),
        "unknown",
        "printf 'rustfmt exploded with SECRET-TOKEN' >&2\nexit 2",
        5000,
    );
    let failure = execute_format_provider(&host, &provider, "input", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "unknown");
    assert_eq!(failure.message, "格式化器没有返回结果。");
    assert_eq!(failure.hint, "可在设置页检查工具配置。");
    let serialized = serde_json::to_string(&failure).unwrap();
    assert!(!serialized.contains("SECRET-TOKEN"), "{serialized}");
    assert!(!serialized.contains("stderr"), "{serialized}");
}

#[cfg(unix)]
#[tokio::test]
async fn non_utf8_stdout_is_classified_as_invalid() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    // Non-UTF-8 stdout is classified as invalid, not lossily decoded.
    let invalid = script_provider(env.root(), "invalid", "printf '\\377'", 5000);
    let failure = execute_format_provider(&host, &invalid, "input", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "invalid");
    assert_eq!(failure.message, "格式化器返回了无法识别的内容。");
    assert_eq!(failure.hint, "可在设置页更换格式化器。");
}

#[cfg(unix)]
#[tokio::test]
async fn missing_command_is_unavailable() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    // Missing/unspawnable command is unavailable.
    let missing = sys_provider(
        "missing-provider",
        "missing-plugin",
        &["txt"],
        &env.root().join("does-not-exist"),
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
}

#[cfg(unix)]
#[tokio::test]
async fn browser_provider_is_unavailable_on_server() {
    let env = ControlEnv::new();
    let host = default_host(&env);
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
async fn output_limit_allows_exact_size_and_rejects_one_byte_over() {
    let env = ControlEnv::new();
    let host = default_host(&env).with_format_limits(FormatLimits {
        max_output_bytes: 8,
        max_concurrency: 1,
    });
    let eight = script_provider(env.root(), "eight", "printf '12345678'", 5000);
    assert_eq!(
        execute_format_provider(&host, &eight, "input", "a.txt")
            .await
            .unwrap(),
        "12345678"
    );
    let nine = script_provider(env.root(), "nine", "printf '123456789'", 5000);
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
}

#[cfg(unix)]
#[tokio::test]
async fn timeout_reports_configured_duration_and_aborts_child() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    // Timeout is reported with the configured duration and leaves no output.
    let slow = script_provider(env.root(), "slow", "/bin/sleep 2\n/bin/cat", 100);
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
}

#[test]
fn system_formatter_budget_matches_scaled_formula() {
    use mirador::test_support::plugin::system_formatter_timeout_ms;

    assert_eq!(system_formatter_timeout_ms(""), 8_000);
    assert_eq!(system_formatter_timeout_ms(&"a".repeat(256 * 1024)), 10_000);
    assert_eq!(
        system_formatter_timeout_ms(&"a".repeat(256 * 1024 + 1)),
        12_000
    );
    // 11 steps reach the 30-second cap (8s + 11 * 2s).
    assert_eq!(
        system_formatter_timeout_ms(&"a".repeat(11 * 256 * 1024)),
        30_000
    );
    assert_eq!(
        system_formatter_timeout_ms(&"a".repeat(32 * 1024 * 1024)),
        30_000
    );
}

#[cfg(unix)]
#[tokio::test]
async fn busy_gate_rejects_second_request_without_queueing() {
    let env = ControlEnv::new();
    let host = default_host(&env).with_format_limits(FormatLimits {
        max_output_bytes: 8,
        max_concurrency: 1,
    });
    // Concurrency gate: while one request holds the only slot, another
    // request is rejected immediately with `busy` (no queueing).
    let marker = env.root().join("busy-started");
    let program = write_script(
        env.root(),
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
}

#[cfg(unix)]
#[tokio::test]
async fn two_slots_accept_parallel_requests() {
    let env = ControlEnv::new();
    // With two slots a second concurrent request is accepted and runs.
    let host2 = default_host(&env).with_format_limits(FormatLimits {
        max_output_bytes: 1024,
        max_concurrency: 2,
    });
    let marker2 = env.root().join("second-started");
    let marker3 = env.root().join("third-started");
    let program2 = write_script(
        env.root(),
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
async fn fallback_retries_retryable_parse_failure_and_returns_fallback_output() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    // Retryable parse/incompatible failure: the fallback args run and win.
    let first = env.root().join("retried");
    let program = write_script(
        env.root(),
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
}

#[cfg(unix)]
#[tokio::test]
async fn fallback_returns_first_failure_when_all_attempts_fail() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    // When every attempt fails, the first failure kind is returned.
    let all_fail_program = write_script(
        env.root(),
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
}

#[cfg(unix)]
#[tokio::test]
async fn fallback_does_not_retry_output_timeout_or_unavailable() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    let limited = default_host(&env).with_format_limits(FormatLimits {
        max_output_bytes: 8,
        max_concurrency: 2,
    });
    // Output overflow is not retryable: only the primary invocation runs.
    let count = env.root().join("count");
    let overflow_program = write_script(
        env.root(),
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
    let count2 = env.root().join("count-timeout");
    let timeout_program = write_script(
        env.root(),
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

    // Unavailable is not retryable.
    let missing = sys_provider(
        "missing-fallback",
        "missing-plugin",
        &["txt"],
        &env.root().join("nope"),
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
}

#[cfg(unix)]
#[tokio::test]
async fn formatter_output_survives_a_transiently_open_executable() {
    // Linux returns ETXTBSY when the executable is still open for writing.
    // A just-written formatter script can hit that window while other
    // parallel tests are forking; the spawn retry must ride it out, while
    // platforms that allow executing the open file take the direct path.
    let env = ControlEnv::new();
    let host = default_host(&env);
    let program = write_script(env.root(), "busy-exec", &script("printf ok"));
    let writer = std::fs::OpenOptions::new()
        .append(true)
        .open(&program)
        .unwrap();
    let provider = sys_provider(
        "busy",
        "busy-plugin",
        &["txt"],
        &program,
        &[],
        &[],
        &[],
        5000,
        1,
    );
    let release = tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        drop(writer);
    });
    let output = execute_format_provider(&host, &provider, "x", "a.txt")
        .await
        .unwrap();
    assert_eq!(output, "ok");
    release.await.unwrap();
}

#[cfg(unix)]
#[tokio::test]
async fn fallback_retries_invalid_utf8_output() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    // Invalid UTF-8 is retryable.
    let invalid_once = env.root().join("invalid-once");
    let invalid_program = write_script(
        env.root(),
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
async fn execution_uses_temp_cwd_and_minimal_environment() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    let program = write_script(
        env.root(),
        "inspect",
        &script(
            "printf 'PWD:%s\\nHOME:%s\\nPATH:%s\\nNO_COLOR:%s\\nTERM:%s\\nCLICOLOR:%s\\nTOMBI:%s\\n' \"$PWD\" \"$HOME\" \"$PATH\" \"$NO_COLOR\" \"$TERM\" \"$CLICOLOR\" \"$TOMBI_OFFLINE\"\nprintf 'ENV:\\n'\n/usr/bin/env\nprintf 'BODY:\\n'\n/bin/cat",
        ),
    );
    let provider = sys_provider(
        "inspect",
        "inspect-plugin",
        &["txt"],
        &program,
        &[],
        &[],
        &[("TOMBI_OFFLINE", "true")],
        5000,
        1,
    );
    let output = execute_format_provider(&host, &provider, "body\n", "nested/a.txt")
        .await
        .unwrap();
    assert!(output.contains("NO_COLOR:1\n"), "{output}");
    assert!(output.contains("TERM:dumb\n"), "{output}");
    assert!(output.contains("CLICOLOR:0\n"), "{output}");
    assert!(output.contains("TOMBI:true\n"), "{output}");
    let pwd = output.lines().find_map(|l| l.strip_prefix("PWD:")).unwrap();
    assert_ne!(Path::new(pwd), std::env::current_dir().unwrap());
    assert!(!pwd.starts_with(env!("CARGO_MANIFEST_DIR")), "{pwd}");
    assert_child_home(&output, Some(env.home.as_os_str()));
    // The formatter receives only the snapshot it was given plus its explicit
    // provider env; arbitrary parent variables are never inherited.
    let child_env = parse_child_env(&output);
    for key in child_env.keys() {
        assert!(
            matches!(
                key.as_str(),
                "HOME"
                    | "PATH"
                    | "PWD"
                    | "SHLVL"
                    | "_"
                    | "NO_COLOR"
                    | "TERM"
                    | "CLICOLOR"
                    | "TOMBI_OFFLINE"
            ),
            "unexpected inherited env var {key}: {output}"
        );
    }
    assert_eq!(
        child_env.get("HOME").map(|value| Path::new(value.as_str())),
        Some(env.home.as_path()),
        "{output}"
    );
    assert_eq!(
        child_env.get("PATH").map(|value| Path::new(value.as_str())),
        Some(env.bin.as_path()),
        "{output}"
    );
    assert_eq!(
        child_env.get("NO_COLOR").map(String::as_str),
        Some("1"),
        "{output}"
    );
    assert_eq!(
        child_env.get("TERM").map(String::as_str),
        Some("dumb"),
        "{output}"
    );
    assert_eq!(
        child_env.get("CLICOLOR").map(String::as_str),
        Some("0"),
        "{output}"
    );
    assert_eq!(
        child_env.get("TOMBI_OFFLINE").map(String::as_str),
        Some("true"),
        "{output}"
    );
    assert!(output.ends_with("BODY:\nbody\n"), "{output}");

    // Only the explicit provider env is injected; without tool env the
    // whitelisted tool variable is absent.
    let without_tool_env = sys_provider(
        "inspect",
        "inspect-plugin",
        &["txt"],
        &program,
        &[],
        &[],
        &[],
        5000,
        1,
    );
    let output = execute_format_provider(&host, &without_tool_env, "body\n", "nested/a.txt")
        .await
        .unwrap();
    assert!(
        output.contains("TOMBI:\n"),
        "provider has no tool env: {output}"
    );
    assert_eq!(
        parse_child_env(&output).get("TOMBI_OFFLINE"),
        None,
        "{output}"
    );
}

#[cfg(unix)]
#[tokio::test]
async fn execution_substitutes_filename_basename_and_falls_back_to_source_txt() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    let program = write_script(
        env.root(),
        "inspect-args",
        &script(
            "printf 'ARGS:'\nfor a in \"$@\"; do printf ' [%s]' \"$a\"; done\nprintf '\\nBODY:\\n'\n/bin/cat",
        ),
    );
    let provider = sys_provider(
        "inspect-args",
        "inspect-plugin",
        &["txt"],
        &program,
        &["--file", "{filename}", "dir/{filename}"],
        &[],
        &[],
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
    assert!(output.ends_with("BODY:\nbody\n"), "{output}");

    // Empty filename falls back to source.txt; only the basename is used.
    let output = execute_format_provider(&host, &provider, "x", "")
        .await
        .unwrap();
    assert!(
        output.contains("ARGS: [--file] [source.txt] [dir/source.txt]"),
        "{output}"
    );
}

/// Parse the `ENV:`/`BODY:` block printed by the inspection scripts.
#[cfg(unix)]
fn parse_child_env(output: &str) -> BTreeMap<String, String> {
    let block = output
        .split("\nENV:\n")
        .nth(1)
        .and_then(|rest| rest.split("\nBODY:\n").next())
        .unwrap_or_else(|| panic!("formatter output missing ENV block: {output}"));
    let mut env = BTreeMap::new();
    for line in block.lines() {
        let (key, value) = line
            .split_once('=')
            .unwrap_or_else(|| panic!("malformed env line {line:?}: {output}"));
        env.insert(key.to_string(), value.to_string());
    }
    env
}

#[test]
fn failure_serialization_exposes_kind_message_hint() {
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
}
