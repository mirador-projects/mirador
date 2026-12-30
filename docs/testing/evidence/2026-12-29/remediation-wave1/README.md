# 2026-12-29 全量审计整改 Wave 1 证据

对应报告：[`docs/testing/reports/2026-12-29-remediation-wave1.md`](../../../reports/2026-12-29-remediation-wave1.md)。

- [`run-all-1-summary.txt`](run-all-1-summary.txt)：第一次 `bash tests/run-all.sh` 摘要（`ALL LOCAL CHECKS PASSED`，93 features / 9602 assertions，Rust 587 / 1 ignored，doc links 2300（本轮执行时值；登记报告/证据后 `check-doc-links` 为 2327），source contracts 468，生产 157 / 测试 268 / 函数 2209）。
- [`run-all-2-summary.txt`](run-all-2-summary.txt)：第二次全量摘要（同样全绿）。
- [`flaky-stress-summary.txt`](flaky-stress-summary.txt) 与 [`flaky-stress-10x.log`](flaky-stress-10x.log)：BRW-08 + UI-03 连续 10 次 `--jobs 1` 复跑，10/10 退出 0（BRW-08 62/0，UI-03 28/0）。
- [`targeted-features.log`](targeted-features.log)：BRW-08 / PLG-07 / SEC-03 / SEC-05 / SEC-08 / UI-03 定向真实二进制集成日志（831 断言全过）。
- [`t-eq-detail-selftest.txt`](t-eq-detail-selftest.txt)：`createChecker` 第 4 诊断参数现在会在失败日志中输出（此前被静默丢弃）。
- [`diff-stat.txt`](diff-stat.txt)：本轮工作树改动统计；新增 `src/server/format_route.rs`，从 `content.rs` 拆出 `/_format` 路由，打断 `routing ↔ content` 循环依赖。
