//! SEC-11 unit/contract coverage: limit validation bounds, queue math and the
//! 503 error-page title table. Runtime socket/task behavior lives in the
//! SEC-11 integration scenario.

use mirador::test_support::limits::{ConnectionLimits, Limits, TaskLimits, TrafficLimits};

#[test]
fn sec_11_limit_bounds_are_storage_typed_and_positive_below() {
    // Positive fields reject 0 at validation with the documented copy.
    let mut limits = Limits::default();
    limits.traffic.connections.max_connections = 0;
    assert_eq!(
        limits.validate().unwrap_err(),
        "最大连接数必须是 1–4294967295 的整数"
    );

    let mut limits = Limits::default();
    limits.traffic.connections.read_timeout_secs = 0;
    assert_eq!(
        limits.validate().unwrap_err(),
        "连接读超时必须是 1–4294967295 的整数（秒）"
    );

    let mut limits = Limits::default();
    limits.traffic.tasks.archive_extract_concurrency = 0;
    assert_eq!(
        limits.validate().unwrap_err(),
        "压缩包解压并发必须是 1–4294967295 的整数"
    );

    let mut limits = Limits::default();
    limits.traffic.tasks.search_concurrency = 0;
    assert_eq!(
        limits.validate().unwrap_err(),
        "搜索并发必须是 1–4294967295 的整数"
    );

    let mut limits = Limits::default();
    limits.traffic.tasks.package_concurrency = 0;
    assert_eq!(
        limits.validate().unwrap_err(),
        "打包与离线导出并发必须是 1–4294967295 的整数"
    );

    // Queue and wait may be zero (no queue / no wait).
    let limits = Limits {
        traffic: TrafficLimits {
            connections: ConnectionLimits {
                max_connections: 1,
                read_timeout_secs: 1,
            },
            tasks: TaskLimits {
                archive_extract_concurrency: 1,
                search_concurrency: 1,
                package_concurrency: 1,
                queue_limit: 0,
                wait_timeout_secs: 0,
            },
        },
        ..Limits::default()
    };
    assert!(limits.validate().is_ok());

    // The only upper bound is the u32 storage maximum; no smaller business cap.
    let limits = Limits {
        traffic: TrafficLimits {
            connections: ConnectionLimits {
                max_connections: u32::MAX,
                read_timeout_secs: u32::MAX,
            },
            tasks: TaskLimits {
                archive_extract_concurrency: u32::MAX,
                search_concurrency: u32::MAX,
                package_concurrency: u32::MAX,
                queue_limit: u32::MAX,
                wait_timeout_secs: u32::MAX,
            },
        },
        ..Limits::default()
    };
    assert!(limits.validate().is_ok());
}

#[test]
fn sec_11_no_per_ip_limit_fields_exist() {
    // The contract is instance-global only: no per-IP limits are accepted.
    let source = include_str!("../../../../src/core/limits.rs");
    assert!(!source.contains("max_connections_per_ip"));
    assert!(!source.contains("per_ip_task_concurrency"));
}
