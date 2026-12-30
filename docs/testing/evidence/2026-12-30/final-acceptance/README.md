# 最终验收证据（2026-12-30）

对应报告：[`2026-12-30-remediation-final.md`](../../../reports/2026-12-30-remediation-final.md)。

## A. 全量验收与稳定性

- [`run-all-1-summary.txt`](run-all-1-summary.txt)：定稿后第一轮 `bash tests/run-all.sh` 摘要（`ALL LOCAL CHECKS PASSED`；Rust 621 passed / 0 failed / 1 ignored；93 features / 10401 assertions；源码契约 67；分支行 1605；文档链接 2540；代码规模 194 生产 / 289 测试 / 2375 函数）。
- [`run-all-2-summary.txt`](run-all-2-summary.txt)：第二轮连续全量摘要（同一状态、同一计数、全绿）。
- [`flaky-summary.txt`](flaky-summary.txt)：历史偶发场景稳定性复跑摘要——`BRW-08 + UI-03` `--jobs 1` 10/10 通过、`SET-02 + SET-06` `--jobs 1` 5/5 通过（逐次退出码与 `Features:` 汇总行）。
- [`src04-recheck-1.log`](src04-recheck-1.log)、[`src04-recheck-2.log`](src04-recheck-2.log)、[`src04-recheck-3.log`](src04-recheck-3.log)：SRC-04 长文件查找/居中修复后连续 3 次定向复跑（当时 113/0；随后按复审 N-11 删除 1 条重复断言，最终 SRC-04 112/0，见两轮全量）。

## B. 独立复审报告（8 域 + 前后端架构）

- [`reaudit/`](reaudit/)：8 份独立复审报告（`audit2-runtime/settings/security/content/archives/ui/backend-arch/frontend-arch` 的两轮复核结论；由 `.logs/audit/reaudit-*.md` 原样复制为 `.txt`，避免证据目录内嵌相对链接被文档链接门禁误判）。
- 汇总：原 168 条 BACKLOG（166 fixed+verified、2 accepted-boundary、0 open）；8/8 域第二轮复核无 P0/P1/P2；首轮新发现的 14 条 P2 全部修复并回归/探针验证；P3 逐项修复或登记 accepted-boundary（见报告 §3.2 与 §7）。

## C. 故障注入（反向验证测试会红）

- [`fault-injection.txt`](fault-injection.txt)：在隔离副本 `/tmp/mirador-fault` 逐项注入后恢复：D2 TLS 覆盖、D3 audio/video 文本化、D8 空目录 dirrows、`is_contained` 恒 true、`HOVER_DELAY 150→100`、`use super::*` glob，6 项均按预期使对应测试/门禁失败，主工作树未变。注：故障注入执行时源码契约为 64 项，修复复审新发现后补 CSS 顺序/安全区与 SET-06 探测预算 3 项，最终为 67 项。

## 说明

- 本目录证据均为真实命令输出或原始报告复制；验收时未 commit/push，随后随 PR 提交并合并到 `main`。
- 提交前交付检查（CRLF 夹具 `git add` 后核对 `i/crlf w/crlf attr/-text`）见报告 §6.2；历史 Wave 4 视觉证据与当时计数见 [`../../2026-12-29/remediation-wave4/`](../../2026-12-29/remediation-wave4/)。
