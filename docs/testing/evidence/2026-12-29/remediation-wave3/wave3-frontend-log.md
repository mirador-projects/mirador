# Wave 3 前端缺陷工作日志：D1 SET-04 keepUnlocked、D6 UI-04 minimap 色板重绘

- 任务：task-23（Wave 3 前端缺陷；D1/D6）
- 仓库：`/Users/hpy/dev/PROJECTS/vibes/md-preview`
- 范围：`web/src/islands/settings-controller.ts`、`web/src/islands/minimap.ts`、`tests/integration/settings/_page-set04.mjs`、`tests/integration/ui/_shell-04.mjs`、`docs/features/settings/page/SET-04.md`、`docs/features/ui/shell/UI-04.md` + 本日志。
- 约束：无新增文案/布局；未改其他生产文件、共享脚本、CHANGELOG、docs/testing；未运行 `cargo build --release`/集成/全量（Lead 正在跑第二次全量）；未做 git 提交。
- 顺序：先改测试为期望断言 → 再改生产 → 同步 SET-04/UI-04 规范 → 静态验证。因按要求不能运行集成，无法在本机看到红灯；改前行为与本日志记录的红灯原因见下。

## 1. D1 — SET-04 取消/校验失败离开应锁定（keepUnlocked）

### 根因
`web/src/islands/settings-controller.ts` 的 `bindSubmit()` 在提交事件入口、客户端校验与确认弹窗之前就执行 `this.keepUnlocked = true;`；此后若：
- 客户端校验失败（`validateAll()` 返回）直接返回；
- 打开确认弹窗后取消/关闭，没有调用 `submitSettings`；
- 保存请求返回服务端错误（`handleServerError`）后未复位；
`keepUnlocked` 会一直保持 `true`，`pagehide` 的 `lock()` 被抑制，离开页面不发送 lock，会话保留到过期。改前测试以 `observed boundary` 断言“取消确认框后离开会话保持”。

### 生产改动（`web/src/islands/settings-controller.ts`）
1. `bindSubmit()`（`:306` 起）**删除入口的 `this.keepUnlocked = true;`**；现在仅 `submitSettings()`（`:83`）在真正发出保存请求时置位。
2. `submitSettings()` 失败路径复位：
   - `if (!outcome) { this.keepUnlocked = false; return; }`（`:125-127`，防御性处理 null outcome）；
   - 服务端返回失败（`outcome.ok === false`）时 `this.keepUnlocked = false; this.handleServerError(outcome.payload);`（`:138-139`）。
3. 保持原逻辑：
   - 普通保存成功：`afterSaveSuccess` 仍执行 `this.keepUnlocked = false`（`:167`）；
   - 保存并重启成功：`submitSettings` 置位后走 `window.location.assign(outcome.redirect)`，不复位（与改前一致，重启期间不发送 lock；服务端撤销链接与会话）；
   - 会话计时到期：`bindLifecycle` 中 `this.keepUnlocked = true`（`:392`）与结束卡片逻辑保留（原有行为不在本缺陷范围）。
4. 取消/客户端校验失败无需显式复位：入口置位已删除，正常路径下 `keepUnlocked` 始终为 false；只有真正的保存请求才会置位并在失败/成功后复位。

### 测试改动（`tests/integration/settings/_page-set04.mjs`）
- **取消确认后离开**（原 `observed boundary` 块，约 `:210-228`）：改为期望“离开会锁定”。取消后不再固定 `sleepFor(650)` + 重开检查表单；改为离开到主 origin 后调用既有 `waitForLockedPage(page, cancelClean)`（轮询 `?ping=1` 直到 404，再打开干净 URL 断言 `.settings-session-ended`），断言标签 `cancelling the confirm dialog then leaving locks the session`。
- **新增客户端校验失败后离开**（`:230-246`）：新链接打开设置页 → `max_preview_value` 置空 → 点击保存；断言未打开确认弹窗且 `max_preview_value` `aria-invalid=true`（`empty max preview fails client-side validation before the confirmation dialog`）；离开后 `waitForLockedPage` 断言 `leaving after a client-side validation failure locks the session`。
- **新增服务端保存错误后离开**（`:248-266`）：新链接打开设置页 → 改 `max_preview_value` 并把 `settings_revision` 改为 `stale-revision` → 打开确认框并确认；断言弹窗内出现既有 409 文案 `保存设置失败：配置已被其他实例修改，请刷新设置页后重试`；离开后 `waitForLockedPage` 断言 `leaving after a server-side save error locks the session`。
  - 这是对任务“服务端错误后复位（确保可再次锁定）”的补充覆盖（任务正文点名取消/校验失败两条，服务端错误复位是生产要求；若 Lead 希望保持最小测试范围可单独评估，但该断言直接锁定复位行为）。
- **离开前 200ms 等待**（`:222,:240,:260`）：服务端 lock 有 150ms `last_seen` 节流；取消/校验失败/本地 409 错误后我们立即离开可能落在窗口内导致 beacon 被忽略。测试在这三处离开前 `sleepFor(200)`（注释“Clear the server's 150ms lock throttle”），属于既有真实时间窗口语义，不是用 sleep 代替状态等待；后续 `waitForLockedPage` 仍以 ping 404 轮询。若未来调整 150ms 常量，需同步此等待（与既有 `sleepFor(420)` 同类）。
- 改前红灯依据（未运行集成，按代码路径）：旧 `bindSubmit` 入口置 `keepUnlocked=true` 后，取消/校验失败/服务端错误路径均不复位；上述三个离开锁定断言都会因未发送 lock 而失败，旧 `observed boundary` 断言则与期望相反。

### 规范同步（`docs/features/settings/page/SET-04.md`）
- 行为段（`:29-35`）：明确“仅在通过客户端校验与确认、真正发出保存请求期间禁止锁定；取消确认框、客户端校验失败或服务端返回保存错误后都恢复可锁定（离开页面仍发送 lock）；打开确认框本身不抑制 lock”；保存成功恢复锁定、保存并重启仍由服务端撤销链接并清空会话。
- 分支矩阵（`:51-52`）：原 `keepUnlocked | 确认框打开后取消再离开 | 实测会话保持（见已知边界）` 拆为：
  - `keepUnlocked（保存成功） | 保存成功后离开 | 恢复锁定；离开发送 lock，重新打开显示会话结束页 | 集成`
  - `keepUnlocked（取消/校验失败/服务端错误） | 取消确认框、客户端校验失败、服务端保存错误后分别离开 | 不抑制 pagehide lock；离开发送 lock，重新打开显示会话结束页 | 集成`
- 验证映射（`:61-63`）：集成说明从“取消确认框边界”更新为“保存成功、取消确认框、客户端校验失败与服务端保存错误后的离开锁定”。
- 已知边界（`:75` 起）：删除“**疑似缺陷**：打开保存确认弹窗即把 keepUnlocked 置真……”整条；其余边界保留。

## 2. D6 — UI-04 仅切色板 minimap 不重绘

### 根因
`web/src/islands/minimap.ts` 的 `themeObserver` 只观察 `html` 的 `data-theme` / `data-theme-mode`，不观察 `data-palette`。直接切换色板属性（或颜色只随色板变化的纯文本源码）时观察器不触发、模型/tile 不重建、canvas 不重绘。旧 UI-04 测试以 `canvasBefore`/`afterPalette` 断言“只切色板画布不变”，并在规范记录为疑似产品缺陷。

### 重要发现：高亮源码的色板像素不变性
`tests/fixtures/ui/shell/UI-04/root/code.js` 每行首 token 是 `hljs-keyword`，其颜色来自 `assets/highlight.css` 的固定 `--hl-keyword`（仅随明暗切换、不随六套色板变化）；`minimap.lineMetrics()` 每行只取首个非空白 token 的颜色。因此即使观察器正确重绘，`code.js` 上仅切色板的 canvas 像素仍可能完全相同——旧“仅切色板不重绘”边界混淆了“观察器未监听 data-palette”与“高亮 token 颜色不随色板变化”两件事。Wave 2 的 SRC-04 测试在纯文本 `minimap.txt` 上已验证色板变化可改变 canvas。

### 生产改动（`web/src/islands/minimap.ts`）
- `themeObserver.observe(this.root, ...)`（`:674-679`）的 `attributeFilter` 从 `["data-theme", "data-theme-mode"]` 扩展为 `["data-theme", "data-theme-mode", "data-palette"]`，并加注释说明色板切换同样改变 token 计算色，需要重建模型/tile 并重绘。
- 既有 `themeObserver` 回调逻辑（`buildModel` + `tiles.clear()` + `render()`）不变；`colorObserver`、`schemeQuery`、`onFormatChange` 等不变。`minimap.ts` 仅 +2 行（注释/属性）。

### 测试改动（`tests/integration/ui/_shell-04.mjs`）
原 minimap 区块（`code.js` 上点外观切 moss 断言 canvas 不变、切 dark 断言重绘）更新为：
1. **高亮源码 `code.js` 切 dark 重绘**：保留等待真实 minimap 模型与 hljs 就绪；打开外观、切 `dark`，断言 canvas 相对 `highlightedCanvasBefore` 变化（`UI-04 switching to dark mode repaints the highlighted-source minimap canvas`）。`code.js` 仍被使用，且验证原有 data-theme 重绘路径不回退。
2. **纯文本源码 `minimap.txt` 仅切色板重绘**（`:401-427`）：测试在 `runUi04` 开始时于临时夹具副本动态写入 300 行纯文本 `minimap.txt`（不在仓库写文件，不改夹具；纯文本行色取 `--md-sys-color-on-surface`，随色板变化）。流程：
   - `seedStorage(system, tide)` 后 `page.goto('/minimap.txt')`，等待 `.minimap[data-fit=proportional]`、`data-lines >= 300`、canvas 就绪；
   - 直接 `document.documentElement.dataset.palette = 'moss'`（不经过外观 UI，避免 `applyThemeMode` 的 data-theme-mode 变化掩盖问题），断言 canvas 相对基线变化且 `dataset.palette === 'moss'`（`UI-04 a palette-only attribute change repaints the plain-text minimap canvas`）；
   - 打开外观点击 `clay`，断言 canvas 相对 moss 状态再次变化且 `dataset.palette === 'clay'`（`UI-04 switching the palette through appearance also repaints the plain-text minimap canvas`）。
3. 旧 `current boundary` 两条断言（palette 不变 / dark 重绘）删除；改前红灯依据：旧 `themeObserver` 不监听 `data-palette`，直接改色板不重建模型/tile、canvas 不变，第一个纯文本色板断言会失败（且 `__canvasCreated` 不增加）。
- 顶部新增 `import { writeFile } from 'node:fs/promises'`、`import { join } from 'node:path'` 与临时 `minimap.txt` 生成（`:2-3,62-64`）。
- 文件行数 463→487（仍 <1500）。

### 规范同步（`docs/features/ui/shell/UI-04.md`）
- 行为（`:16`）：新增 **minimap 重绘** 条：“桌面源码页的 minimap 监听 `html` 的 `data-palette`、`data-theme` 与 `data-theme-mode`；仅切换色板或切换明暗都会重建行模型并重绘缩略图。”
- 分支矩阵（`:37`）：原 `minimap 色板边界 | 桌面源码切 moss | 画布不变（当前行为）；切 dark 后画布重绘 | 集成` 替换为 `minimap 重绘 | 高亮源码（code.js）切 dark；纯文本源码（minimap.txt）直接改 data-palette=moss、经外观切 clay | 高亮源码切 dark 重绘；纯文本仅切色板（直接属性或外观 UI）均重绘 | 集成`。
- 验证映射（`:42,:44`）：夹具说明补“纯文本 `minimap.txt`（300 行，仅切色板重绘探针）由集成在临时夹具副本动态生成”；集成说明更新为“minimap 高亮源码切 dark 与纯文本源码仅切色板（直接属性/外观 UI）的重绘”。
- 已知边界：删除“**仅切色板时 minimap 不重绘（疑似产品缺陷）**……”整条；其余边界保留。

## 3. UI/交互与文案
- 无新增/改写任何用户可见文案、布局、控件或选择器；测试引用的均为既有产品文案（`预览上限不能为空` 由既有校验逻辑产生；409 错误文案与 SET-08 现有断言一致）。
- 两个缺陷均属行为修复而非新增页面/组件：D1 关键状态为“取消确认/客户端校验失败/服务端保存错误后离开 → 仍发送 lock、重开显示会话结束页”；D6 关键状态为“高亮源码切明暗重绘；纯文本源码仅切色板（直接属性/外观 UI）重绘”。按 DECISIONS 备注本应在实现前补原型/关键状态说明；本轮由 Lead 直接下达 Wave 3 修复任务且明确“无新增文案/布局”，未另出原型，状态变更如上记录，供 Lead 在报告/复审中引用。

## 4. 验证结果

| 检查 | 命令 | 结果 |
|---|---|---|
| Web typecheck | `npm --prefix web run typecheck` | **通过**（`tsc --noEmit` 无错误） |
| Web 构建 | `npm --prefix web run build:web` | **通过**：`dist/app.js 287.9kb`、`dist/app.css 228.8kb`、`dist/tablelayout.js 3.7kb`、`dist/formatworker-core.js 3.0mb`、`dist/formatworker-java.js 262.4kb` |
| 跨层源码契约 | `node tests/check-source-contracts.mjs` | **471 项通过**（keepUnlocked/minimap 相关常量与文案契约未被破坏） |
| 文档链接 | `node tests/check-doc-links.mjs` | **通过**：`doc links: ok (2439 checked)`（当前工作树计数，含并行改动） |
| 功能追踪 | `node tests/check-feature-map.mjs` | **通过**：`93 features, 1595 branch rows, 93 integration scenarios`（本步 SET-04 矩阵新增 1 行：1594→1595） |
| 代码规模 | `node tests/check-code-standards.mjs` | **通过**：`生产文件170个、测试文件271个、生产函数2278个；超限文件0项、超限函数0项，与基线一致`（当前工作树计数，含并行改动） |
| JS 基线 | `node tests/check-js-baseline.mjs` | **通过**（target chrome111，无新 API） |
| 测试文件语法 | `node --check tests/integration/settings/_page-set04.mjs`、`node --check tests/integration/ui/_shell-04.mjs` | **通过** |
| 空白检查 | `git diff --check -- <6 个改动文件>` | 通过 |
| 全量/集成/cargo | — | **按任务要求未运行**（Lead 正在跑第二次全量；等通知后再跑定向集成） |

未运行 `tests/run-all.sh`、`tests/run-feature.mjs`、`cargo build --release`、`cargo test`。

## 5. 必须由 Lead 同步的测试/规范/台账（超出本任务写入范围）

### 5.1 高优先级：SRC-04 现有测试/规范与 D6 修复直接冲突（不改将导致全量失败）
`tests/integration/source/_view-src04.mjs` 在 Wave 2 中固定了“直接改 `data-palette` 不重绘”的旧行为，D6 修复后该断言必然变红；其规范同段也记录了旧边界。两文件不在 task-23 写入范围，**本步未修改**，请 Lead/内容域同步：

- `tests/integration/source/_view-src04.mjs:478-490`：
  - 现注释/断言：`// Palette/theme redraw. Only a direct data-palette attribute change is "palette only": the observer watches data-theme/data-theme-mode, so it stays untouched.`；`t.eq('SRC-04 direct palette-attribute-only change does not redraw the minimap (attributeFilter boundary)', [directPaletteData === baseData, createdAfterDirect === createdBefore], [true, true]);`
  - 修复后 `themeObserver` 观察 `data-palette`：直接改 `dataset.palette='fog'` 会重建模型/tile 并使 canvas 变化、`__canvasCreated` 增加。建议改为期望重绘（例如标签 `SRC-04 direct palette-attribute-only change repaints the plain-text minimap`，期望 `[directPaletteData !== baseData, createdAfterDirect > createdBefore]` = `[true, true]`）并更新上方注释；后续重置 `tide` 与 UI 切 `fog`/dark 的断言仍成立（重置后基线可能回到 `baseData`，`waitUntil !== baseData` 仍可命中 fog）。若不想重复测直接属性，也可删除该旧断言，由 UI-04 新断言覆盖（推荐保留一条 SRC-04 直接属性重绘断言）。
- `docs/features/source/view/SRC-04.md:16`：删“仅直接改 `data-palette` 属性不触发重绘（观察器只监听 `data-theme`/`data-theme-mode`）；”，改为观察 `data-palette`/`data-theme`/`data-theme-mode`，色板/主题变化均重建模型/tile 并重绘。
- `docs/features/source/view/SRC-04.md:69` 已知边界“色板重绘的实测行为与旧说法不同”需重写/删除：直接改 `data-palette` 现在会重绘；纯文本切色板（直接属性或外观 UI）均重绘；高亮源码 token 颜色固定，重建后像素可能不变（这不影响观察器正确性，但 UI-04 已改用纯文本探针验证色板重绘）。

### 5.2 其余过期引用（不在本任务写入范围）
- `docs/features/ui/shell/UI-05.md:55`：“仅切色板时 minimap 不重绘与 TOC 无关……minimap 的色板重绘边界记录在 UI-04。”→ 改为 minimap 色板重绘已修复/见 UI-04。
- `docs/features/settings/page/SET-08.md:108`：“弹窗打开后取消/离开不锁定会话（见 SET-04 已知边界）” → 已不再成立；改为取消/离开仍发送 lock（见 SET-04）。
- `tests/fixtures/settings/page/SET-04/README.md:17`：“保存成功后的 `keepUnlocked` 边界” → 建议改为“保存成功、取消确认、客户端校验失败、服务端保存错误后的 keepUnlocked/离开锁定”；夹具 README 不在本任务范围。
- `tests/fixtures/ui/shell/UI-04/README.md:3,11`：“minimap 重绘边界探针”/“仅切换色板时 minimap 画布不重绘（实测边界），切换明暗会重绘” → 需改为重绘探针/说明纯文本 `minimap.txt` 由集成动态生成、色板切换会重绘；夹具 README 不在本任务范围。
- `docs/testing/reports/2026-12-29-remediation-wave2.md:49` 等历史报告中的“Wave 3 待修 D1/D6”为历史记录，建议由 Lead 在 Wave 3 报告标明已关闭，不回改历史报告正文。
- `.logs/audit/BACKLOG.md` F-01/UI-A1 等状态更新为已修复（由 Lead/台账维护者统一改）；`DECISIONS.md` D1/D6 已记录采纳。

### 5.3 计数台账（由 Lead 在下次全量后统一更新）
- 分支配件：`check-feature-map` 当前 1595 行（AGENTS 基线 1594；本步 SET-04 矩阵 +1 行）；集成断言：本步新增 5 个 `t.eq`（SET-04：取消 1 保持、校验失败 2、服务端错误 2；UI-04：旧 2 条→新 3 条 +1）；当前基线 10211 需按全量实际重算。
- 文档链接：当前工作树 `2439`（AGENTS 基线 2438；本步未增删链接，包含并行改动）。
- 代码规模：当前 `170 生产文件 / 271 测试文件 / 2278 生产函数`（本步未新增文件，行数变化：`settings-controller.ts` 555→558、`minimap.ts` 810→812、`_page-set04.mjs` 258→294、`_shell-04.mjs` 463→487；`SET-04.md` 88→89、`UI-04.md` 53 行）；`tests/code-size-baseline.json` 无需变。
- CHANGELOG / docs/testing 报告 / 统计数字由 Lead 统一更新（本任务按要求未改）。

## 6. 残留风险与未覆盖

1. **未运行真实浏览器集成**（按 Lead 要求）：D1 的 pagehide/sendBeacon/300ms 延迟删除与 D6 的 canvas 重绘均需 Lead 重建二进制后跑定向集成验证。建议至少：
   - `node tests/run-feature.mjs SET-04 UI-04 SRC-04 --jobs 1`（先更新 5.1 的 SRC-04 测试！），以及 SET-08（409/重开弹窗/取消）、SET-07（校验流程）、UI-03/UI-05（minimap/TOC）；
   - 随后 `bash tests/run-all.sh` 两次。
2. **D1 新增的 200ms 节流等待**：依赖服务端 `last_seen` 150ms 节流窗口；若常量变化需同步；与既有 `sleepFor(420)` 同类，不用于替代状态轮询（锁结果仍用 `waitForLockedPage` 的 404 轮询与结束页断言）。
3. **D1 额外服务端错误测试**：使用直接改写 `settings_revision` 触发 409，依赖既有文案 `保存设置失败：配置已被其他实例修改，请刷新设置页后重试`（与 SET-08 一致，已在 `src/server/settings_ui/save.rs` 确认）。若后续改 revision 错误文案/状态需同步该断言；如 Lead 认为超出最小范围可移除该用例，但建议保留以覆盖“服务端错误后复位”。
4. **D6 测试探针**：UI-04 在临时夹具副本动态写 `minimap.txt`（300 行），依赖 `ctx.fixtureRoot` 为临时副本（其他 UI 测试同样动态写入）。若未来 `themeObserver` 回调改写/去掉，纯文本直接改 `data-palette` 断言会立即回归；`code.js` 高亮源码无法用像素差异证明色板重绘（token 颜色固定），已改为验证 dark 重绘。
5. **SRC-04 旧断言未同步前，全量必然出现 1 处失败**（`_view-src04.mjs:482`），且 SRC-04 文档旧边界与实现矛盾（5.1）；这不是本次生产实现错误，但属于交付前必须关闭的同步项。若 Lead 希望由我继续修改 SRC-04 测试/规范，请直接指示（当前超范围未动）。
6. **并行工作树**：`settings-controller.ts`/`minimap.ts` 等文件相对 HEAD 还含 A6a/A6b/A6c/Wave 2 的未提交改动；本日志的改动定位以上述文件当前内容为准。`settings-controller.ts`、`minimap.ts` 同时受 task-22（后端）writeScope 重叠提示影响，但 task-22 明确不改前端/SET-04，实际未冲突；本步仅改本日志列出文件。
7. **未改**：`web/src/islands/settings-session.ts` 等 A6a 模块（无需改动）；`tests/unit`/`cargo` 单元测试（静态核对未发现与本步相关的新增断言；`check-source-contracts` 471 项、feature-map、代码规模、文档链接静态均通过）。

## 7. 改动文件清单

修改：
- `web/src/islands/settings-controller.ts`（删 bindSubmit 入口 `keepUnlocked=true`；失败/null outcome 复位 `keepUnlocked=false`；+3 行）
- `web/src/islands/minimap.ts`（themeObserver 监听 `data-palette`；+2 行）
- `tests/integration/settings/_page-set04.mjs`（取消/校验失败/服务端错误后左右离开锁定断言；+36 行）
- `tests/integration/ui/_shell-04.mjs`（纯文本 `minimap.txt` 动态生成、仅切色板与切 dark 重绘断言；+24 行）
- `docs/features/settings/page/SET-04.md`（行为/矩阵/验证映射/删已知边界；+1 行）
- `docs/features/ui/shell/UI-04.md`（行为/矩阵/验证映射/删已知边界；同 53 行）

新增日志：
- `.logs/audit/wave3-frontend-log.md`
