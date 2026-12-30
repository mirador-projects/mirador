use super::*;

// ---------------------------------------------------------------------------
// PLG-10 格式化输出、并发、超时与上传限制
//
// 这里保留格式化限制默认值/边界/校验文案与 `with_format_limits` 的输出/并发
// 行为；CLI flag、设置字段、表单字段、上传上限字段与共享配置存储边界由
// `tests/check-source-contracts.mjs` 的 PLG-10 跨层契约固定，保存/重启/上传/
// `--from` 行为由 PLG-10 集成覆盖，`format_max_upload_bytes` 配置读取/诊断/
// 回退归 SET-03。
// ---------------------------------------------------------------------------

#[test]
fn format_limit_defaults_bounds_and_messages() {
    let defaults = Limits::default();
    assert_eq!(defaults.format.max_output_bytes, 32 * 1024 * 1024);
    assert_eq!(defaults.format.max_concurrency, 2);
    assert_eq!(DEFAULT_FORMAT_MAX_OUTPUT_BYTES, 32 * 1024 * 1024);
    assert_eq!(DEFAULT_FORMAT_MAX_CONCURRENCY, 2);
    assert_eq!(DEFAULT_FORMAT_MAX_UPLOAD_BYTES, 256 * 1024 * 1024);
    assert_eq!(MAX_FORMAT_CONCURRENCY, 16);
    assert_eq!(TEXT_FORMAT_MAX_OUTPUT_BYTES, "32M");
    assert_eq!(TEXT_FORMAT_MAX_UPLOAD_BYTES, "256M");
    assert_eq!(FormatLimits::default().max_output_bytes, 32 * 1024 * 1024);
    assert_eq!(FormatLimits::default().max_concurrency, 2);
    assert!(defaults.validate().is_ok());
    assert_eq!(size_label(32 * 1024 * 1024), "32 MB");
    assert_eq!(size_label(256 * 1024 * 1024), "256 MB");
    assert_eq!(size_label(8), "8 字节");

    let zero_output = Limits {
        format: FormatLimits {
            max_output_bytes: 0,
            ..Default::default()
        },
        ..Default::default()
    };
    assert_eq!(
        zero_output.validate().unwrap_err(),
        "格式化输出上限必须大于 0"
    );
    let zero_concurrency = Limits {
        format: FormatLimits {
            max_concurrency: 0,
            ..Default::default()
        },
        ..Default::default()
    };
    assert_eq!(
        zero_concurrency.validate().unwrap_err(),
        "格式化并发数必须大于 0"
    );
    let too_many = Limits {
        format: FormatLimits {
            max_concurrency: 17,
            ..Default::default()
        },
        ..Default::default()
    };
    assert_eq!(too_many.validate().unwrap_err(), "格式化并发数不能超过 16");
    for concurrency in [1usize, 2, 16] {
        let limits = Limits {
            format: FormatLimits {
                max_concurrency: concurrency,
                ..Default::default()
            },
            ..Default::default()
        };
        assert!(limits.validate().is_ok(), "{concurrency}");
    }
}

#[cfg(unix)]
#[tokio::test]
async fn configured_gate_uses_limits_from_with_format_limits() {
    let env = ControlEnv::new();
    let host = default_host(&env).with_format_limits(FormatLimits {
        max_output_bytes: 4,
        max_concurrency: 1,
    });
    let six = script_provider(env.root(), "six", "printf '123456'", 5000);
    let failure = execute_format_provider(&host, &six, "x", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "output");
    assert_eq!(failure.message, "格式化输出超过上限（4 字节）。");
    let four = script_provider(env.root(), "four", "printf '1234'", 5000);
    assert_eq!(
        execute_format_provider(&host, &four, "x", "a.txt")
            .await
            .unwrap(),
        "1234"
    );
    // A different host with its own limits is unaffected by the first gate.
    let host2 = default_host(&env);
    assert_eq!(
        execute_format_provider(&host2, &six, "x", "a.txt")
            .await
            .unwrap(),
        "123456"
    );
}

#[cfg(unix)]
#[tokio::test]
async fn configured_gate_applies_the_configured_concurrency_limit() {
    let env = ControlEnv::new();
    let host = default_host(&env).with_format_limits(FormatLimits {
        max_output_bytes: 1024,
        max_concurrency: 1,
    });
    let marker = env.root().join("plg10-busy-started");
    let program = write_script(
        env.root(),
        "plg10-hold",
        &script(": > \"$MARK\"\n/bin/sleep 0.4\n/bin/cat"),
    );
    let held = sys_provider(
        "plg10-hold",
        "plg10-plugin",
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
    .expect("concurrency gate scenario timed out");
    assert_eq!(first.unwrap(), "hi");
    let failure = second.unwrap_err();
    assert_eq!(failure.kind, "busy");
    assert_eq!(failure.message, "当前有格式化任务正在进行。");
    assert_eq!(failure.hint, "请等当前任务完成后再试。");
}
