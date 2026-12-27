# PLG-07 系统格式化器瞬态启动失败修复 — 证据

日期：2026-12-28。PR #279（清理已取消的忽略文件夹引用）在 Ubuntu CI 出现 PLG-07 偶发失败：`fallback_does_not_retry_output_timeout_or_unavailable` 期望 `output` 得到 `unavailable`。该 PR 仅改文档/注释，属既有测试偶发；根因是测试刚写入脚本就立即执行，Linux 对仍被打开写入的可执行文件返回 `ETXTBSY`。修复为系统格式化器 spawn 对瞬态忙重试，并新增 Linux 覆盖测试；同 PR 第二次 CI 的 UI-04 minimap 断言偶发也在 `tests/integration/ui/_shell-04.mjs` 做了稳定基线等待（仅测试同步）。

- 报告：[`2026-12-28-plg07-startup-retry.md`](../../../reports/2026-12-28-plg07-startup-retry.md)
- 根因复现、CI 失败摘录与修复后定向测试：[`linux-etxtbsy.txt`](linux-etxtbsy.txt)
- 全量验收摘要：[`acceptance-summary.txt`](acceptance-summary.txt)（完整日志本地 `.logs/run-all.log`，不入库）
- 失败 CI 运行：<https://github.com/mirador-projects/mirador/actions/runs/52141737153>（Ubuntu job 161232155794；Windows 通过）；修复后 CI 运行见报告。
- 相关代码：[`src/plugin/format.rs`](../../../../../src/plugin/format.rs)、[`plg_07_format_contract_errors.rs`](../../../../../tests/unit/plugins/format/plg_07_format_contract_errors.rs)、[`PLG-07.md`](../../../../../docs/features/plugins/format/PLG-07.md)
