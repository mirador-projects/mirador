# A6b 工作日志：island 事件常量与隐式协议收敛（第一批）

- 任务：task-17（架构 A6b 第一批；A6a 已完成）
- 仓库：`/Users/hpy/dev/PROJECTS/vibes/md-preview`
- 范围：`web/src/islands/{island-events.ts(新), source.ts, source-highlight.ts, source-softwrap.ts, minimap.ts, filetools.ts, code.tsx}`、`web/src/shell/{app-shell.ts, title-tooltip.ts}` + 本日志。未改测试、文档、契约、`ui/loading.ts`、settings-*、`media-hooks.ts`、`nav.tsx`；未做 git 提交。
- 基线：相关文件改前 `npm --prefix web run typecheck` 通过；`tests/check-source-contracts.mjs` 468 项通过。

## 1. 改了哪些文件

| 文件 | 改动 | 行数（改前→改后） |
|---|---|---:|
| `web/src/islands/island-events.ts` | **新建**：事件常量、`RouteChangeDetail`、`FILE_TOOLS_ISLAND`、`pageHasIsland()` | 0→37 |
| `web/src/islands/source.ts` | `notifyFormatChange` 改用 `SOURCE_FORMAT_CHANGE_EVENT` | 519→520 |
| `web/src/islands/source-highlight.ts` | 改用 `HIGHLIGHTED_EVENT`/`SOURCE_FORMAT_CHANGE_EVENT`；新增 `syncSourceLineTargets()` 与 line-target 同步注册表 | 565→584 |
| `web/src/islands/source-softwrap.ts` | 删除伪造 `hashchange`，改为显式调用 `syncSourceLineTargets()` | 152→154 |
| `web/src/islands/minimap.ts` | format-change 监听/移除改用常量（注释保留事件名） | 808→810 |
| `web/src/islands/filetools.ts` | highlighted/format-change 监听/移除改用常量（注释保留事件名） | 342→344 |
| `web/src/islands/code.tsx` | `body.dataset.islands` 内联解析改为 `pageHasIsland(FILE_TOOLS_ISLAND)`；`highlighted` 改用常量 | 133→140 |
| `web/src/shell/app-shell.ts` | `route-change` 派发改用 `ROUTE_CHANGE_EVENT` + 类型化 `RouteChangeDetail`（detail 字段不变） | 619→629 |
| `web/src/shell/title-tooltip.ts` | `route-change` 监听改用常量（注释保留事件名） | 90→91 |

合计：1 个新文件；8 个修改文件（+62 / -18 行）。`git diff --check` 无空白问题。

## 2. 事件清单与单一来源

| 事件名（运行时值不变） | 新增常量（`island-events.ts`） | 改前派发点 | 改前监听点 | 改后 |
|---|---|---|---|---|
| `mirador:source-format-change` | `SOURCE_FORMAT_CHANGE_EVENT`（`:10`） | `source.ts:229` → 现 `:230` | `source-highlight.ts:115,122`（小源码行定位）、`minimap.ts:730,764`、`filetools.ts:278,294` | 派发/监听全部引用常量；行为/时机不变 |
| `mirador:highlighted` | `HIGHLIGHTED_EVENT`（`:13`） | `source-highlight.ts:18`（`markHighlighted`）、`code.tsx:104` | `filetools.ts:277,293` | 全部引用常量；仍从 `<code>` 冒泡到 `document`，`bubbles: true` 不变 |
| `mirador:route-change` | `ROUTE_CHANGE_EVENT`（`:16`）+ `RouteChangeDetail`（`:19-24`） | `app-shell.ts:290-294` | `title-tooltip.ts:55` | 常量派发；detail 仍为 `{url, pathname, search, hash}`（先构造同值对象再传入）；监听引用常量 |
| `mirador:media-open` | 未迁移（`media-hooks.ts:16` 的 `MEDIA_OPEN_EVENT`） | `nav.tsx:649-650`（经 `MEDIA_OPEN_EVENT`） | `media-hooks.ts:260` | **保持原状**：全仓只有这一处定义、两端已共用；`media-hooks.ts`/`nav.tsx` 不在本任务写入范围，避免超范围改动与无意义二次导出。后续如需全量集中可把常量移入 `island-events.ts` 并由 `media-hooks.ts` re-export |

- `island-events.ts` 还提供页面能力 helper：`FILE_TOOLS_ISLAND = "filetools"`（`:27`）与 `pageHasIsland(name)`（`:34-37`，读取 `document.body?.dataset.islands`，保持原 `body[data-islands]` 语义和原始 `split(/\s+/).includes` 判定）。
- 事件名/字符串、DOM 目标（`document`/`code` 冒泡）、payload/detail 语义、触发时机全部保持不变；集成测试里按字面量名派发/监听的 `mirador:source-format-change`（`_format-06-large.mjs:203`、`format.mjs:282`）、`mirador:highlighted`（`_markdown-helpers.mjs:123`、`_view-src04.mjs:191`）仍收到相同事件。
- 全仓 executable 事件名字符串现在仅存在于 `island-events.ts`（3 个常量）与 `media-hooks.ts:16`（`MEDIA_OPEN_EVENT`）；`minimap.ts`/`filetools.ts`/`title-tooltip.ts` 的注释中保留了事件名作为文档（见第 6 节契约兼容说明）。

## 3. 消除伪造 `hashchange` 同步

**改前**（`source-softwrap.ts:128`）：
```ts
if (changed && window.location.hash) window.dispatchEvent(new Event("hashchange"));
```
软换行重排使 gutter 锚点高度变化后，伪造一个 `hashchange` 让 `window` 上的监听者重跑；在源码页上实际有意义的监听者是 `source-highlight.ts` 的行定位（小源码 `apply` / 分块 `goHash`）。

**改后**：
- `source-highlight.ts:9-18` 增加模块级 `layoutSyncHandlers: Set<() => void>`，导出 `syncSourceLineTargets()`（`:16`），依次调用已注册的行定位回调。
- `mountSmallLineTarget` 注册/清理 `apply`（`:131` / `:139`）；`mountChunkedSource` 注册/清理 `goHash`（`:566` / `:581`）。
- `source-softwrap.ts:9` 引入 `syncSourceLineTargets`；`:130` 改为：
  ```ts
  if (changed && window.location.hash) syncSourceLineTargets();
  ```
- 真实浏览器 `hashchange` 监听保持不变（小源码 `window.addEventListener("hashchange", apply)`、分块 `... goHash`）；`mirador:source-format-change` 监听保持不变（小源码 `:130/:138`）。
- 依赖方向：`source-softwrap → source-highlight`（单向；`source-highlight` 不反向 import，无环）；`source.ts` 仍同时组合两者。

**行为等价性**：
- 触发条件完全相同（仅当 `syncSoftGutter` 报告 `changed` 且 `window.location.hash` 非空）；同步调用时机与原来的同步 `dispatchEvent` 一致，行定位仍立即重算 overlay/滚动。
- 源码页上原 `hashchange` 的其他全局监听者：`table-layout.ts:230`（仅在源码页无表格，重排为无操作）、`linetarget.ts`（仅文档页挂载，源码页不存在）、`export/embed.ts`（离线导出文档的独立运行时代码，不在主页面运行）、`app-shell.ts:602`（是 `popstate` 里的派发方，不是 `hashchange` 监听者）。因此唯一有效消费方仍是源码行定位，行为一致。
- 不再广播伪造 `window` 事件，避免无意触发无关/未来新增的 `hashchange` 监听者；真实 hash 变化路径不变。

## 4. `code.tsx` 的 `dataset.islands` 推断

- 原 `code.tsx:12`：`const fileTools = (document.body.dataset.islands || '').split(/\s+/).includes('filetools');`
- 现 `code.tsx:17-19`：
  ```ts
  // The copy button cooperates with the file-tools island; read the page
  // manifest through the shared capability helper instead of inline parsing.
  const fileTools = pageHasIsland(FILE_TOOLS_ISLAND);
  ```
- `pageHasIsland` 仍读 `body[data-islands]`（未改服务端契约），但判定逻辑与 `'filetools'` 名称只在 `island-events.ts` 定义一次；返回布尔值与原先逐字符等价，复制按钮显示条件、`code-bar`/`copy-btn` 结构、文案与交互均不变。
- 其余 `body.dataset.islands` 直接读取点（`app.ts:31` 挂载清单、`app-shell.ts` 写回、`cardscroll.ts:58` 读 `data-page/sourceLite`）不在本批范围，保持原状。

## 5. 验证结果

| 检查 | 命令 | 结果 |
|---|---|---|
| Web typecheck | `npm --prefix web run typecheck` | **通过**（`tsc --noEmit` 无错误；改前基线也通过） |
| Web 构建 | `npm --prefix web run build:web` | **通过**：`dist/app.js 288.9kb`、`dist/app.css 228.8kb`、`dist/tablelayout.js 3.7kb`、`dist/formatworker-core.js 3.0mb`、`dist/formatworker-java.js 262.4kb` |
| 跨层源码契约（附加只读快检） | `node tests/check-source-contracts.mjs` | **467 通过 / 1 失败**：唯一失败是 `PLG-06 — format change event is dispatched: web/src/islands/source.ts 缺少 "new CustomEvent(\"mirador:source-format-change\")"`（`tests/check-source-contracts.mjs:815` 的旧字面量锁，见第 6 节；本任务按要求未改测试/契约） |
| JS 基线（附加） | `node tests/check-js-baseline.mjs` | **通过**：`js baseline: ok (target chrome111, API baseline 111+)` |
| 代码规模（附加） | `node tests/check-code-standards.mjs` | 本批新增/修改文件与函数**无超限**；唯一问题是无关并行改动 `tests/integration/plugins/format.mjs`（1522 行 > 1500；`git show HEAD` 为 1489 行，工作树被其他工作流修改，未触碰） |
| 空白/补丁检查 | `git diff --check -- <8 个修改文件>` | 通过（无空白错误） |
| 全量/集成 | — | **按任务要求未运行**（Lead 重建二进制后统一验） |

未运行 `run-all.sh`/浏览器集成/`cargo test`/`cargo build`；未改测试、文档、契约。

## 6. 需要 Lead 同步的契约/文档/台账项

1. **`tests/check-source-contracts.mjs:815`（必须更新，当前唯一红项）**：
   - 现：`['format change event is dispatched', 'new CustomEvent("mirador:source-format-change")'],` 断言 `web/src/islands/source.ts` 含旧字面量。
   - 建议改为断言共享常量（例如 `['format change event is dispatched', 'new CustomEvent(SOURCE_FORMAT_CHANGE_EVENT)'],`），并在 PLG-06 增加对单一来源的检查：
     ```js
     includes('PLG-06', 'web/src/islands/island-events.ts', [
       ['format change event constant', 'export const SOURCE_FORMAT_CHANGE_EVENT = "mirador:source-format-change";'],
       ['highlighted event constant', 'export const HIGHLIGHTED_EVENT = "mirador:highlighted";'],
       ['route change event constant', 'export const ROUTE_CHANGE_EVENT = "mirador:route-change";'],
     ]);
     ```
     若坚持"事件名只出现在 island-events"原则，可把 `:821`（minimap）与 `:824`（filetools）的 needle 同步改为 `SOURCE_FORMAT_CHANGE_EVENT`；目前它们因源文件注释保留事件名仍通过。
2. **`tests/unit/ui/shell/ui_01_page_shell.rs:660`（当前仍通过，无需紧急改）**：`assert!(title_tooltip.contains("mirador:route-change"))` 目前靠 `title-tooltip.ts:55` 注释中的事件名通过；建议随 A7 改为断言 `ROUTE_CHANGE_EVENT`/移除源码字面量断言。
3. **`docs/features/plugins/format/PLG-06.md`**：
   - `:45` 写「跨层契约…固定…`mirador:source-format-change` 派发与 minimap/查找监听」——若上条契约更新，需同步为「事件名常量在 `island-events.ts`，派发/监听引用常量」。
   - `:20`/`:52` 事件语义不变；建议在实现入口/事件说明补一句「事件名集中在 `web/src/islands/island-events.ts`」。
4. **`docs/features/source/view/SRC-02.md:17-18`、`SRC-04.md:18`**：软换行重排后的 `#L` 重算现在由 `source-softwrap.ts` 显式调用 `syncSourceLineTargets()`（不再伪造 `hashchange`）；真实 `hashchange` 与格式化事件路径不变。行为描述可保持不变，建议在实现/边界说明里补一句显式同步；`SRC-02.md:67` 已声明内部函数名不作契约。
5. **`docs/features/markdown/document/MD-05.md:29-35,82`**：`code.tsx` 的代码条复制按钮仍以 `filetools` 岛挂载为条件（行为不变），现由 `pageHasIsland(FILE_TOOLS_ISLAND)` 判定；实现入口可补 `web/src/islands/island-events.ts`。
6. **`docs/architecture.md:39`/`:43`**：建议在源码/前端段记录 `web/src/islands/island-events.ts` 是跨岛事件名/payload 类型与页面能力 helper 的单一来源；`source-softwrap.ts` 用显式同步而非 `hashchange`。
7. **规模台账**：新增 1 个生产文件 `web/src/islands/island-events.ts`（生产文件数 +1）；`source-highlight.ts` 565→584、`app-shell.ts` 619→629 等行数变化；`AGENTS.md`/`CHANGELOG`/报告中的计数与实际 `check-code-standards`/`run-all` 输出由 Lead 统一重算。`tests/code-size-baseline.json` 无需变更（本批无超限）。
8. **`docs/features/ui/interaction/UI-10.md:26`（可选）**：`body[data-islands]` 语义未变；若补充客户端能力判定说明可提 `pageHasIsland`。
9. **Backlog/Wave 报告**：A6 第一批进展（事件常量 + 显式同步 + code 能力 helper）由 Lead 登记；`media-hooks.ts` 的 `MEDIA_OPEN_EVENT` 未迁移（见下）。

## 7. 残留风险与边界

1. **源码契约 1 项暂时失败**（`check-source-contracts.mjs:815`）是本次单一来源重构的预期结果，需 Lead 按第 6 节更新；更新前全量 `run-all` 会在源码契约步骤失败。其余 467 项通过；JS 基线通过；本批文件无规模超限。
2. **未跑浏览器/集成**：最终需 Lead 重建二进制后验证：SRC-02 软换行 `#L` 定位/resize/分块（`tests/integration/source/_view-src02.mjs:311-410`）、SRC-04 查找与 minimap 事件联动、PLG-06/PLG-08/PLG-09 格式化事件与失败弹窗、MD-05/07 代码条复制按钮、UI-10/11 岛与设置页、以及 title tooltip（若对应场景运行）。静态核对：`layoutSyncHandlers` 在 `mountSmallLineTarget`/`mountChunkedSource` 的 cleanup 中删除，事件监听 add/remove 成对；`syncSourceLineTargets` 只在 `changed && hash` 时调用。
3. **伪造 `hashchange` 取消的副作用面**：源码页上原会附带触发 `table-layout.ts:230` 的 `scheduleLayout`；源码页无表格，预期无可观察变化（已核实 `linetarget` 仅文档页、导出运行时为独立文档）。若未来有监听者依赖源码页软换行重排广播 `window` hashchange，需改为订阅显式同步或新增共享事件（目前无）。
4. **`pageHasIsland` 仍基于 `body[data-islands]`**：未新增服务端能力字段（超出本批范围）；若后续希望完全摆脱 manifest 字符串（例如服务端输出 `data-file-tools` 或由岛依赖声明），属服务端契约变更，需要 Lead 在 A4/A6 后续统一决策。
5. **`MEDIA_OPEN_EVENT` 仍在 `media-hooks.ts:16`**：全仓唯一定义、nav 与 media-hooks 已共用，无重复；因 `media-hooks.ts`/`nav.tsx` 不在本任务写入列表未迁移。若 Lead 要"所有事件常量都在 island-events.ts"，可在后续步骤把常量移入并对 `media-hooks.ts` re-export（`nav.tsx` 可不改）。
6. **注释中的事件名**：`minimap.ts:731`、`filetools.ts:278`、`title-tooltip.ts:55` 的文档注释含事件名，使现有源码显式断言（契约 `:821/:824` 与 `ui_01_page_shell.rs:660`）在未更新前保持通过；executable 来源仍唯一。若 A7 移除这些字面量锁，注释可保留为文档或一并精简。
7. **模块级 `layoutSyncHandlers` 清理**：依赖各 `mount*` 返回的 cleanup 被运行时调用（与原先事件监听清理相同的生命周期）；若挂载中途抛错且 cleanup 未返回，注册表会残留（原 `window` 监听同样会残留，非新增风险类别）。`island-runtime`/`source` 的清理链路未改。
8. **未触碰**：`app-shell.ts:602` 的 `popstate → HashChangeEvent` 派发（属应用壳导航判定，A6c 下一批）；`ui/loading.ts`；`settings-*`（A6a 已完成）；`media-hooks.ts`/`nav.tsx`；服务端/测试/文档/契约。

## 8. 改动文件清单

修改：
- `web/src/islands/source.ts`
- `web/src/islands/source-highlight.ts`
- `web/src/islands/source-softwrap.ts`
- `web/src/islands/minimap.ts`
- `web/src/islands/filetools.ts`
- `web/src/islands/code.tsx`
- `web/src/shell/app-shell.ts`
- `web/src/shell/title-tooltip.ts`

新建：
- `web/src/islands/island-events.ts`

新增日志：`.logs/audit/arch-a6-events-log.md`
