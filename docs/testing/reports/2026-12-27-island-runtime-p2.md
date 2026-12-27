# 2026-12-27 岛运行时 P2：archive 显式标记与 export 拆分

> 后续格式与高亮修复批次见 [`2026-12-27-format-highlight-fixes.md`](2026-12-27-format-highlight-fixes.md)；当前最新计数以该报告为准。

## 1. 范围与用户需求

本批是 [`2026-12-27-island-runtime-contract.md`](2026-12-27-island-runtime-contract.md)（P0+P1）的续作。用户确认继续 P2 后，本批完成其中两项收益明确、行为风险低的改动：

1. **archive 岛显式触发**：把 `page_islands` 对 `page.body.contains("data-archive-unlock=\"1\"")` 的字符串扫描改为 `Page::archive_unlock` 显式字段；普通文档正文即使包含该字面量也不会误挂 `archive` 岛。
2. **export 大岛拆分**：`web/src/islands/export.ts` 从 908 行拆为公开 facade + `standalone.ts`（单文件 HTML 组装/资源内嵌）、`confirm.ts`（部分导出确认与问题分组）、`render.ts`（PNG 渲染/下载辅助）、`menu.ts`（导出菜单）；`run.ts` 直接引用子模块，行为不变。

P2 其余候选经评估不在本批实施：

- **动态 import / 代码分割**：当前 CSP 的 `script-src` 只信任 per-response nonce、不包含 `'self'`，动态 chunk 的脚本加载与现有单文件内嵌资产模型冲突；若要支持需放宽 CSP 或改造资产加载，安全/构建成本高于收益。
- **岛上下文 API**：需改 17 个岛的签名与所有相关测试；当前同步 mount/cleanup + 共享运行时已足够，收益不足。
- **跨语言清单代码生成**：17 个岛规模下，现有“注册表 ↔ 页面清单”交叉校验与源码契约已能防漂移；代码生成管线会引入构建耦合。

## 2. 改动与测试映射

| 变更 | 主要文件 | 对应测试/契约 |
|---|---|---|
| archive 显式页面标记 | [`src/server/page.rs`](../../../src/server/page.rs) 增加 `Page::archive_unlock`，`page_islands` 只读该字段；[`archive_unlock.rs`](../../../src/server/archive_unlock.rs) 密码页置 `true`，目录/源码/文档/错误页置 `false` | UI-10 单元清单矩阵；新增正文诱饵夹具；源码契约 `if page.archive_unlock` 且不再 `page.body.contains(...)` |
| 诱饵用例 | 新增 [`doc-with-archive-attr.md`](../../../tests/fixtures/ui/interaction/UI-10/root/doc-with-archive-attr.md) | UI-10 单元显式断言：正文含 `data-archive-unlock="1"` 但清单不含 `archive`；夹具 README 与 UI-10 规范同步 |
| export 拆分 | [`export.ts`](../../../web/src/islands/export.ts) 改为 facade；新增 [`export/standalone.ts`](../../../web/src/islands/export/standalone.ts)、[`export/confirm.ts`](../../../web/src/islands/export/confirm.ts)、[`export/render.ts`](../../../web/src/islands/export/render.ts)、[`export/menu.ts`](../../../web/src/islands/export/menu.ts)；[`export/run.ts`](../../../web/src/islands/export/run.ts) 直接引用子模块 | EXP-01..05 集成与单元；UI-11 复制/确认弹窗断言；源码契约按新模块路径重新绑定 |
| 文档 | [`docs/features/export/web/EXP-01.md`](../../../docs/features/export/web/EXP-01.md)、`EXP-02`、`EXP-03`、`EXP-04`、[`UI-09.md`](../../../docs/features/ui/interaction/UI-09.md)、[`UI-10.md`](../../../docs/features/ui/interaction/UI-10.md)、[`docs/architecture.md`](../../../docs/architecture.md)、`tests/README.md` | `check-feature-map`、`check-doc-links` |

### 2.1 archive 显式标记

- `Page` 新增 `archive_unlock: bool`；五个构造点分别设置：密码页 `true`，错误页/目录/源码/文档 `false`。
- `page_islands` 不再读取渲染后的正文；`archive` 岛只在密码页出现。
- UI-10 夹具新增 `doc-with-archive-attr.md`（正文原文包含 `<div data-archive-unlock="1">…</div>`），单元清单矩阵加入该文档，并显式断言其清单不含 `archive`，证明正文 marker 不会误触发。
- 加密压缩包密码页仍挂 `archive` 岛；现有 ARC-05、UI-10 与 SEC/UI 集成继续覆盖。

### 2.2 export 拆分

- 拆分后的行数：`export.ts` 11（facade）、`standalone.ts` 269、`confirm.ts` 332、`render.ts` 234、`menu.ts` 105；原先 908 行的大文件不再接近 1000 行生产上限。
- `standalone.ts` 负责 BFS 收集/资源内嵌/单文件 HTML 与打印样式；`confirm.ts` 负责问题分组、反馈文本、帮助 tip、复制反馈与确认弹窗；`render.ts` 负责 PNG 渲染、缩放、下载与完成锁；`menu.ts` 负责导出菜单；`export.ts` 仅 re-export 公开 API。
- `run.ts` 直接引用子模块，避免与 facade 形成循环；对外仍保留 `web/src/islands/export.ts` 入口，`islands.ts` 无需改导入路径。
- 源码契约按模块重新绑定：EXP-01→menu、EXP-02→render、EXP-03→standalone、EXP-04→standalone+confirm；UI-11 的文案检查改读 `export/confirm.ts`。
- 导出行为、DOM、文案、菜单、PNG/PDF、单文件 HTML 与离线包均不变；断言数不变。

## 3. 环境

- macOS 27.2.1（aarch64）、`rustc 1.101.0`、`node v22.22.3`、Google Chrome 159.0.8154.113（headless，真实二进制 `target/release/mirador`）。

## 4. 命令与结果

### 局部验证

- `npm --prefix web run typecheck`：通过（拆分后首次检查发现 `render.ts` 的 `expandTablesForImage`/`layoutMarkdownTables` 误从 `embed.ts` 导入，改从 `table-layout.ts` 导入后通过）。
- `cargo build --release --locked`：通过。
- `cargo test --locked --test unit_ui ui_10`：通过（含 archive 诱饵用例）。
- `node tests/run-feature.mjs EXP-01 EXP-02 EXP-03 EXP-04 EXP-05 UI-10 UI-11 --jobs 1`：**7 features / 394 assertions / 0 failed**。
- `node tests/check-source-contracts.mjs`：通过，**423** 项（+2：archive 显式标记与移除 body 扫描）。
- `node tests/check-feature-map.mjs`：通过，**88 features / 1377 分支行 / 88 场景**（+1：archive 显式触发分支行）。
- `node tests/check-code-standards.mjs`：通过，生产 **140** 文件 / 测试 **255** 文件 / 生产函数 **1930**，超限 0（拆分新增 4 个生产文件，函数总数不变）。
- `node tests/check-doc-links.mjs`：通过，**1568** 项。

### 全量验收

`bash tests/run-all.sh` → **ALL LOCAL CHECKS PASSED**：

- Rust **523 passed / 1 ignored / 0 failed**
- 功能集成 **88 features / 8553 assertions / 0 failed**
- 功能追踪 **1377** 分支行、88 集成场景
- 源码契约 **423** 项；文档链接 **1568** 项
- 代码规模 生产 **140** 文件 / 测试 **255** 文件 / 生产函数 **1930**，超限 0
- CSS/JS 基线、cargo audit/deny、release 构建、baseline-probe、源码性能、产物冒烟全部通过

### 本轮失败与修复记录

- 拆分后首次 `typecheck` 失败：`render.ts` 从 `embed.ts` 误导入表格辅助函数；改为从 `table-layout.ts` 导入后通过，无行为改动。
- 局部与全量测试未出现功能断言失败；`export` 拆分前后 `EXP-01..05`/UI-11 断言数一致。

## 5. 证据

证据目录：[`../evidence/2026-12-27/island-runtime-p2/`](../evidence/2026-12-27/island-runtime-p2/)。

- `README.md`：证据索引与关键验证。
- `acceptance-summary.txt`：最终全量验收摘要。
- 完整日志：`.logs/run-all.log`（本地生成，不入库）。
- 本批无界面/文案/布局改动，不新增截图；以单元/集成/契约与全量日志为证据。

## 6. 已知边界与未覆盖项

- `archive` 显式标记覆盖所有当前 `Page` 构造点；新增页面类型若需要 `archive` 岛，必须显式设置 `archive_unlock`，不再通过正文扫描隐式触发。
- export facade 保留 `export.ts` 作为公开入口；`export/embed.ts`（829 行）与 `export/assets.ts`（585 行）仍较大但低于 1000 行上限，未继续拆分。
- 动态 import/代码分割、岛上下文 API、跨语言清单代码生成未实施，理由见第 1 节；若未来 CSP/资产模型变化或岛数量显著增长，再单独评估。
- 本批不改变导出产品行为、文案或权限边界；现有 README 的 `e-photo.jpg`/`external alt` 等夹具问题与本批无关，未处理。
