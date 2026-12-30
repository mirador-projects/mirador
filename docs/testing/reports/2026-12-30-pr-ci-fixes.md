# PR #288 CI 修复：PLG-09 格式化点击等待 `source` 岛挂载 — 2026-12-30

## 1. 范围与现象

PR #288 首轮 CI（run 52774176041）的 `test (ubuntu-24.04)` 在 feature 集成套件中失败（Windows、msrv、baseline、dependency audit 均通过）：

- `[PLG-09]`：`FAIL failing rs formatter opens dialog (expected true, got false)`；
- 随后的 `page.evaluate` 读取 `#format-failure-dialog` 的 `textContent` 抛 `TypeError: Cannot read properties of null (reading 'textContent')`，场景中止；
- 套件汇总：`93 features / 10486 passed / 2 failed / 1 failed feature`（PLG-09 因中止只跑了 287 条，正常为 319）。

## 2. 根因

`source` 岛注册为 `when: 'visible'`（`web/src/islands.ts`），由 IntersectionObserver 异步挂载；而 `format-toggle` 按钮是服务端渲染的（`src/server/source.rs`），在岛挂载前就存在于 DOM。

`tests/integration/plugins/_support.mjs::clickFormat` 之前只执行 `document.getElementById('format-toggle')?.click()`；调用方只等 `format-toggle !== null`，并未等岛挂载。CI 并行/慢机下点击可能早于 `mountSource()` 绑定点击监听器，格式化请求没有发出，失败弹窗自然不出现。这是测试就绪时序竞态，不是产品行为回退；其它 source 集成（`ui/_interaction-10`、`ui/_interaction-07`、`ui/_island-runtime` 等）此前已等待 `window.__miradorIslands.mounted.includes('source')`。

## 3. 修复

- `tests/integration/plugins/_support.mjs::clickFormat` 在点击前等待 `window.__miradorIslands?.mounted.includes('source')`（最长 5s）；未挂载时抛出明确错误 `source island did not mount before format click`；
- 覆盖所有调用 `clickFormat` 的格式化场景（PLG-05..10 与 `_format-06-large` 大文件场景）；不修改产品代码，不缩短或放宽任何业务断言；
- 本地复跑 `node tests/run-feature.mjs plugins --jobs 2` → **10 features / 910 assertions / 0 failed**（PLG-05 29、PLG-06 105、PLG-07 76、PLG-08 122、PLG-09 319、PLG-10 52、PLG-01 40、PLG-02 57、PLG-03 32、PLG-04 78）。

## 4. 验证

- 本地 `bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **628 passed / 0 failed / 1 ignored**；**93 features / 10520 assertions**；分支行 **1629**；源码契约 **67**；文档链接 **2672**；代码规模 生产 **196** / 测试 **289** / 生产函数 **2390**，超限 0。
- CI 重跑（run 52776656417）：changes、dependency audit、msrv、baseline、test (windows-latest)、test (ubuntu-24.04) 与 ci 聚合全部通过；`[PLG-09] PASS=319 FAIL=0`（结果保存于证据 `ci-rerun.txt`）。
- 首轮失败日志摘录与本地复跑日志保存于证据目录（失败与复跑均保留记录，不只写重试结论）。

## 5. 证据

- 证据目录：`docs/testing/evidence/2026-12-30/pr-ci-fixes/`。
- `ci-failed-plg09.log`：首轮 CI 失败摘录（失败断言、TypeError 栈、套件汇总）。
- `local-plugins-rerun.log`：修复后 `plugins` 全类 10 features / 910 assertions 的本地复跑输出。
- `ci-rerun.txt`：CI 重跑 run 52776656417 的检查结果与 `[PLG-09] PASS=319 FAIL=0`。
- 首轮失败运行：https://github.com/mirador-projects/mirador/actions/runs/52774176041 ；重跑：https://github.com/mirador-projects/mirador/actions/runs/52776656417 。

## 6. 已知边界

- `clickFormat` 的 5s 就绪等待只在真实 Chrome 集成内生效；若岛挂载超过 5s 会显式失败并报 `source island did not mount before format click`，不再静默丢点击。
- 该修复针对 `when: 'visible'` 的 `source` 岛；其它可见岛交互场景沿用各自已有的挂载/状态等待（见 `tests/integration/ui/_island-runtime.mjs` 与 `ui/_interaction-*`）。
