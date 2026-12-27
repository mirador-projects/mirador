# 岛运行时 P2：archive 显式标记与 export 拆分证据

日期：2026-12-27。本批是 P0/P1 岛运行时收敛的续作，不改变界面布局、文案、SSR 输出或导出行为，因此不新增截图；证据为单元/集成/契约与全量验收记录。

- P2 报告：[`2026-12-27-island-runtime-p2.md`](../../../reports/2026-12-27-island-runtime-p2.md)
- P0/P1 报告：[`2026-12-27-island-runtime-contract.md`](../../../reports/2026-12-27-island-runtime-contract.md)
- 全量验收摘要：[`acceptance-summary.txt`](acceptance-summary.txt)（完整日志由 `tests/run-all.sh` 写入本地 `.logs/run-all.log`，不入库）
- archive 显式标记：[`page.rs`](../../../../../src/server/page.rs)、[`archive_unlock.rs`](../../../../../src/server/archive_unlock.rs)、[`doc-with-archive-attr.md`](../../../../../tests/fixtures/ui/interaction/UI-10/root/doc-with-archive-attr.md)
- export 拆分：[`export.ts`](../../../../../web/src/islands/export.ts)（公开 facade）、[`standalone.ts`](../../../../../web/src/islands/export/standalone.ts)、[`confirm.ts`](../../../../../web/src/islands/export/confirm.ts)、[`render.ts`](../../../../../web/src/islands/export/render.ts)、[`menu.ts`](../../../../../web/src/islands/export/menu.ts)、[`run.ts`](../../../../../web/src/islands/export/run.ts)

## 关键验证

- `archive` 岛只由加密密码页的 `Page::archive_unlock` 显式标记触发；正文含字面量 `data-archive-unlock="1"` 的普通文档保持文档清单（无 `archive` 岛）。
- `src/server/page.rs` 不再使用 `page.body.contains("data-archive-unlock=\"1\"")` 扫描正文；源码契约固定显式标记与移除扫描。
- `export.ts` 从 908 行拆为公开 facade（11 行）+ `standalone.ts` / `confirm.ts` / `render.ts` / `menu.ts`；`run.ts` 直接引用各模块，无循环依赖。
- 导出功能行为与断言数不变：`EXP-01..05` 全部通过，UI-11 复制/弹窗断言通过。
- 明确未做：动态 import/代码分割（与仅信任 nonce 的 CSP 及单文件内嵌资产模型冲突）、岛上下文 API、跨语言清单代码生成；在 P2 报告中记录理由。

## 复跑

```bash
npm --prefix web run typecheck
cargo test --locked --test unit_ui ui_10
cargo test --locked --test unit_ui ui_11
node tests/run-feature.mjs EXP-01 EXP-02 EXP-03 EXP-04 EXP-05 UI-10 UI-11 --jobs 1
node tests/check-source-contracts.mjs
bash tests/run-all.sh
```
