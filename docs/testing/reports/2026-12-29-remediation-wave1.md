# 2026-12-29 全量审计整改 Wave 1：测试基础设施、flaky 与架构第一刀

## 1. 范围与用户需求

基于 2026-12-29 全量审计（8 份报告、165 条 finding）与用户要求：完整修复、修复后再次审核直至问题清零、且架构问题不能排在最后。Wave 0 已完成基线、零遗漏 BACKLOG 与决策记录（`.logs/audit/`，不入库）；本轮是 Wave 1（P0）：

1. 让测试失败可诊断：`t.eq`/`t.includes`/`t.excludes` 第 4 个诊断参数不再被丢弃；新增严格等待 `mustWaitFor`；停止服务不再依赖固定 `sleep(800)`。
2. 修掉全量已实证的两条 flaky：BRW-08 悬停预热（全量 3 条失败）、UI-03 minimap（全量 1 条失败）。
3. 固定真实定时器常量：`HOVER_DELAY = 150` 等进入源码契约。
4. 架构工作流并行从本轮启动，先做 A1 第一刀：把 `format_source` 从 `content.rs` 拆到 `src/server/format_route.rs`，打断 `routing ↔ content` 循环依赖；更新相关规范实现入口与契约路径。

不包含（后续 Wave）：其余 164 条 finding（空壳断言、覆盖缺口、夹具/规范对账、已知缺陷修复、其余架构拆解）与最终独立复审。

## 2. 改动与测试映射

- [`tests/support/harness.mjs`](../../../tests/support/harness.mjs)
  - `t.eq`/`t.includes`/`t.excludes` 接收并打印第 4 诊断参数（此前 UI 集成 99 处传了现场 JSON 却被丢弃，UI-03 失败无法定位）。
  - 新增 `BrowserPage.mustWaitFor(expression, timeout, label)`：前置等待超时直接抛错，不再静默返回 false。
  - `startServer().stop({ writeStopFile, waitForSettingsExit })`：可选不写 `.settings.stop`；等待设置进程锁释放轮询（最多 5s）替代固定 `sleep(800)`；为后续 RUN-09 主锁失效/SIGKILL 场景提供能力。
- [`tests/integration/browse/_helpers.mjs`](../../../tests/integration/browse/_helpers.mjs) + [`tests/integration/browse/_nav-08.mjs`](../../../tests/integration/browse/_nav-08.mjs)
  - 导航探针增加浏览器侧 `performance.now()` 时间记录（`__browseNavTimes`），`clearNavLog` 同步清理；新增 `readNavTimeLog`。
  - 悬停预热测试不再用 Node `sleep(80)` 猜浏览器 150ms 定时器：子用例前移开并清日志；离开测试立即移出并等 350ms 后断言无请求；停留测试用浏览器时间差断言请求晚于阈值（≥120ms 容差，且不早于真实 150ms）；失败现场带 `hoverEnteredAt/preheat`。分支覆盖等价于原矩阵（80ms 内不请求、离开取消、~150ms 后请求一次），断言 63→62 条（合并阈值与到达合并为时间差断言）。
- [`tests/integration/ui/_shell-03.mjs`](../../../tests/integration/ui/_shell-03.mjs)
  - 等待条件从 `dataset.lines` 真值改为真实就绪：`lines >= 300`、`fit === proportional`、单条可见 rail、`margin-right ≈ 156px`；避开 minimap 第一次同步 layout 写入的占位 `"0"`。
  - 组合断言拆为「就绪、岛清单、单 rail 几何、比例/行数/reserve」4 条具名断言，断言 25→28 条。
- [`tests/check-source-contracts.mjs`](../../../tests/check-source-contracts.mjs)
  - 新增 BRW-08 契约组：`const HOVER_DELAY = 150;`、`hover:hover` 能力门、`onPointerLeave={clearHover}`；契约 465→468 项。
  - PLG-07 组从 `content.rs` 迁到 `format_route.rs`。
- 架构第一刀：[`src/server/format_route.rs`](../../../src/server/format_route.rs)（新增）承接 `/_format?__mirador=format`；[`src/server/content.rs`](../../../src/server/content.rs) 去掉 `FormatRequest`/`format_source` 并不再引用 `routing::handle`；[`src/server.rs`](../../../src/server.rs) 注册模块并改导入。`routing ↔ content` 循环依赖消失；`content.rs` 仍保留文档渲染/文件流/离线导出（后续 A1 继续拆）。
- 文档同步：[`docs/features/plugins/format/PLG-07.md`](../../features/plugins/format/PLG-07.md)、[`docs/features/security/boundary/SEC-03.md`](../../features/security/boundary/SEC-03.md)、[`SEC-05.md`](../../features/security/boundary/SEC-05.md)、[`SEC-08.md`](../../features/security/http/SEC-08.md) 实现入口；[`docs/architecture.md`](../../architecture.md) 记录格式化端点边界；[`tests/README.md`](../../../tests/README.md) 更新契约项数与 BRW-08 分组；AGENTS 代码地图与当前基线同步。
- 审计台账（不入库）：`.logs/audit/REMEDIATION-PLAN.md`（架构并行调整）、`BACKLOG.md`（165 条）、`BASELINE.md`、`DECISIONS.md`。

## 3. 环境

- macOS（本机），Rust 1.101.0（`rust-toolchain.toml`），Node 22.23.5，Chrome for Testing headless（真实浏览器），真实 release 二进制 `target/release/mirador`。
- 未跑 CI；本地 `bash tests/run-all.sh` 两次；`--jobs 1` 定点复现与 10 次稳定性复跑。

## 4. 命令与结果

- `cargo fmt --all`、`cargo check --all-targets --locked`：通过。
- 定向：`node tests/run-feature.mjs PLG-07 SEC-03 SEC-05 SEC-08 BRW-08 UI-03 --jobs 1` → **831 passed / 0 failed**（BRW-08 62、PLG-07 76、SEC-03 63、SEC-05 141、SEC-08 461、UI-03 28）。
- 全量 #1：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；**93 features / 9602 assertions**；Rust **587 passed / 0 failed / 1 ignored**；源码契约 **468**；文档链接 **2300**（本轮执行时；报告/证据登记后为 **2327**）；功能 93 / 分支行 1591 / 集成场景 93；生产 **157** 文件 / 测试 268 文件 / 生产函数 2209，超限 0。
- 全量 #2：`bash tests/run-all.sh` → 同样 `ALL LOCAL CHECKS PASSED`（93 features / 9602 assertions）。
- Flaky 复跑：`node tests/run-feature.mjs BRW-08 UI-03 --jobs 1` 连续 10 次，10/10 退出 0（每次 BRW-08 62/0、UI-03 28/0、共 90 断言）。
- 诊断参数自测：失败断言输出 `expected ..., got ... — {"reason":"sample"}`（见证据）。

## 5. 证据索引

见 [`docs/testing/evidence/2026-12-29/remediation-wave1/README.md`](../evidence/2026-12-29/remediation-wave1/README.md)：两次全量摘要、定向日志、10 次 flaky 日志与摘要、`t.eq` 自测、`diff-stat`。

## 6. 已知边界与未覆盖项

- 断言总数 9600→9602（BRW-08 合并一条、UI-03 拆分 +3）；源码契约 465→468；文档链接 2298→2327（全量运行时 2300，登记本报告与证据后 `check-doc-links` 为 2327）；生产文件 156→157（新增 `format_route.rs`）。
- 架构仅完成 `routing ↔ content` 一组循环的第一处拆除；`src/server/**` 其余 `use super::*`、`routing ↔ browse`、`browse ↔ archive_unlock` 仍在 A1 待做。
- RUN-09 主实例锁失效/SIGKILL 后的真实设置进程退出集成场景仍待补（harness 已支持不写 stop 文件 + 轮询退出）；Wave 2 处理。
- 其余 164 条 finding（空壳断言、覆盖缺口、夹具/规范对账、已知缺陷 D1–D15、A2–A7 架构）按计划 Wave 2–5 执行；最终独立复审未开始，本轮不宣称审计问题已清零。
