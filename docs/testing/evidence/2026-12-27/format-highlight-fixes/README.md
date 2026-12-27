# 构建脚本格式化与特殊文件名高亮修复证据

日期：2026-12-27。本批修复 `web/build.mjs` 格式化退化为保守排版，以及 `.gitignore`、`.gitmodules`、`Cargo.lock` 无语法高亮；不改变页面布局与界面文案，因此不新增截图，证据为复现记录、单元/集成/契约与全量验收。

- 报告：[`2026-12-27-format-highlight-fixes.md`](../../../reports/2026-12-27-format-highlight-fixes.md)
- 全量验收摘要：[`acceptance-summary.txt`](acceptance-summary.txt)（完整日志由 `tests/run-all.sh` 写入本地 `.logs/run-all.log`，不入库）
- 内容保持门：[`content.ts`](../../../../../web/src/format/content.ts)、[`PLG-09`](../../../../../docs/features/plugins/format/PLG-09.md)、[`format.mjs`](../../../../../tests/integration/plugins/format.mjs)
- 高亮映射：[`source.rs`](../../../../../src/server/source.rs)、[`SRC-01`](../../../../../docs/features/source/view/SRC-01.md)、[`SRC-01 夹具`](../../../../../tests/fixtures/source/view/SRC-01/README.md)

## 关键验证

- `web/build.mjs` 在真实浏览器中由 Prettier Babel 候选格式化：首行保持 `import { build, transform } from 'esbuild';`，插件数组按 Prettier 展开；不再落到拆行 import 的保守排版。
- JS/TS 闭合符前尾逗号允许作为排版差异；非尾逗号（`[1, , 2]`）、JSON 尾逗号、补分号/改引号/折注释/改字面量等仍被内容门拒绝。
- `.gitignore` → 标签 `Git Ignore`、`language-properties`；`.gitmodules` → `Git Config`、`language-ini`；`Cargo.lock` → `TOML`、`language-ini`；真实 `highlight.js` 均输出 hljs span。
- SRC-01 夹具新增上述三个样例；PLG-09 夹具 `mut/comma.js` 改为允许尾逗号场景，其余 6 类变异仍拒绝。

## 复跑

```bash
npm --prefix web run typecheck
cargo test --locked --test unit_source src_01
cargo test --locked --test unit_plugins plg_09
node tests/run-feature.mjs SRC-01 PLG-09 --jobs 1
bash tests/run-all.sh
```
