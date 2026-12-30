# 证据：PR #288 CI 修复（PLG-09 格式化点击等待 source 岛挂载）

日期：2026-12-30

## 文件

- [`ci-failed-plg09.log`](ci-failed-plg09.log)：首轮 CI（run 52774176041，`test (ubuntu-24.04)`）失败摘录：`failing rs formatter opens dialog (expected true, got false)`、随后 `TypeError: Cannot read properties of null (reading 'textContent')`、`[PLG-09] PASS=285 FAIL=2` 与套件汇总。
- [`local-plugins-rerun.log`](local-plugins-rerun.log)：修复 `clickFormat` 后本地 `node tests/run-feature.mjs plugins --jobs 2` 输出（10 features / 910 assertions / 0 failed；PLG-09 319）。
- `ci-rerun.txt`（生成后补齐）：CI 重跑 run 52776656417 的检查结果与 PLG-09 通过记录。

## 根因与修复

- 根因：`source` 岛是 `when: 'visible'`（IntersectionObserver 异步挂载），`format-toggle` 为服务端渲染；`clickFormat` 在 `format-toggle` 出现后立即点击，慢机/并行 CI 下可能早于 `mountSource()` 绑定点击监听器，导致未发出格式化请求、失败弹窗未出现。
- 修复：`tests/integration/plugins/_support.mjs::clickFormat` 先等待 `window.__miradorIslands?.mounted.includes('source')`（5s，超时抛 `source island did not mount before format click`）再点击。
- 不修改产品代码、不放宽业务断言；覆盖所有使用 `clickFormat` 的格式化场景（PLG-05..10、`_format-06-large`）。

## 结果

- 本地：`plugins` 全类 10 features / 910 assertions，FAIL=0；`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`（Rust 628 / 93 features / 10520 assertions / 1629 分支行 / 2672 文档链接 / 契约 67 / 196-289-2390）。
- CI 重跑 run 52776656417：全部 required jobs 通过；PLG-09 319 passed / 0 failed。
- 首轮失败运行 https://github.com/mirador-projects/mirador/actions/runs/52774176041 ；重跑 https://github.com/mirador-projects/mirador/actions/runs/52776656417 。
