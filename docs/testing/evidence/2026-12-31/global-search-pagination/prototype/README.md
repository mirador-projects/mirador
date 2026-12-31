# 原型：全局搜索分页（BRW-10 分页，2026-12-31 实现前存档）

> **这是实现前原型存档，不是实现后截图。** 分页方案已获用户批准并授权直接实现、不逐项审核；按 AGENTS.md 规则 2，这份原型与逐项文案清单（[`../copy-checklist.md`](../copy-checklist.md)）作为实现前存档先落地，不构成审核门禁。实现后证据（真实浏览器状态、失败注入与重试、滚动自动加载等）见 [`../implementation/`](../implementation/)（README 与 layout-check）；本目录不产出实现后截图。

逐项文案清单：[`../copy-checklist.md`](../copy-checklist.md)。目录索引：[`../README.md`](../README.md)。上一轮全局搜索原型：[`../../../2026-12-30/global-search/prototype/`](../../../2026-12-30/global-search/prototype/)。

## 原型是什么 / 不是什么

- **真实的部分**：真实 `target/release/mirador` 页面（真实文档页、顶栏、字体、图标、M3 token 与六套色板机制）与真实 Chrome；真实搜索浮层 DOM（`gs-overlay` / `gs-dialog` / `gs-body#gs-results[role=listbox]` / `gs-list` / 文件分组 / 摘要 / 桌面键盘提示）；真实搜索请求返回的真实第一页 50 条结果；真实 55 个演示文件；真实浅色/深色主题；真实 390/320 移动端全屏 sheet。
- **原型注入/模拟的部分**：固定 footer 的加载区状态机（`more / loading / error / end`）、加载中禁用按钮样式、摘要替换、第 2 页 5 个条目的追加与到底隐藏。`build.mjs` 在真实 DOM 上注入 [`pagination.css`](pagination.css) 与 [`pagination-layer.js`](pagination-layer.js)，并通过模拟状态截图。
- **实现状态说明**：本存档在实现同期生成；捕获时真实应用第一页已经是分页实现的结果态（摘要 `已显示 50 个文件`、真实 footer、50 个真实文件）。原型层按最终定稿（加载中保留「加载更多」按钮并置原生 `disabled`、失败聚焦「重试」、固定 footer、到底整块隐藏）驱动状态，并克隆 `gs-body` 以移除真实实现的 scroll 监听，避免截图滚动触发真实第二页请求。**实现后证据与最终回归以 [`../implementation/`](../implementation/) 为准**；若实现细节继续调整，重跑本脚本会基于当前真实 DOM 输出同一套设计状态。
- **原型不演示**（实现阶段由集成测试/验收覆盖）：真实 cursor 第二页请求、滚动自动加载与阈值、并发/取消/过期响应竞态、真实网络失败注入与重试、实时焦点转移过程、0 条 + `hasMore` 自动续载、六套色板逐一截图、打印与减动效、多根搜索。

## 数据与模拟方式

演示根在系统临时目录现场生成，全部为真实 Markdown 文件（不写入仓库）：

- 当前页：`产品/全局搜索方案.md`；49 个笔记 `docs/notes/记录-01.md` … `记录-49.md`；5 个续页文件 `产品/续页-01.md` … `产品/续页-05.md`；共 55 个文件，内容都含查询词「分页」。
- **第 1 页**：真实 `GET /_search?__mirador=search&q=分页` 返回 50 条真实结果（`stop=results`、`partial=false`、`hasMore=true`、`nextCursor` 非空、`scannedFiles=51`）。排序为 `docs/notes/记录-01.md`（6 行命中，显示 3 行 +「仅显示前 3 行」）… `docs/notes/记录-49.md`、`产品/全局搜索方案.md`（第 50 个）。第一页由真实应用渲染为真实 DOM；原型层记录基线后把摘要统一为拟议的 `已显示 50 个文件`。
- **第 2 页（模拟）**：取真实 `GET /_search?__mirador=search&q=续页` 返回的 5 条真实文件数据（路径、`href`、行号、真实片段）；对当前查询「分页」而言这 5 个路径不含「分页」，因此原型层把它们的 `pathMatch` 重新标为 `false`（在「续页」查询里它们是路径命中），按服务端顺序追加到内容命中 section，并用「分页」高亮渲染。追加后共 55 个文件、摘要 `已显示全部 55 个文件`、加载区整体隐藏。**这不是真实 cursor 第二页请求**；真实分页由实现与实现测试覆盖。
- **摘要/加载区状态**：更多、加载中、加载失败三个状态由原型层在真实第一页 DOM 上切换；「到底」由原型层追加第 2 页后隐藏加载区。真实页面的第一页基线记录在 [`layout-check.json`](layout-check.json) 的 `real-baseline` 记录中（`dataState=results`、`summary=已显示 50 个文件`、`groupCount=50`、`footerPresent=true`、`inputFocused=true`）。
- 截图查询词统一为「分页」；空输入、无结果、完整搜索失败、单页已到底（`找到 N 个文件`）等上一轮已覆盖状态本次不重复截图，文案在清单中保留。

## 复用的真实样式、token 与图标

- **M3 token**：`surface-container-high`、`outline-variant`、`on-surface` / `on-surface-variant`、`primary` / `on-primary`、`error`、`focus-ring`、`label-medium` / `body-small` / `label-large` 等字体与形状 token；随六套色板与系统/显式深浅色自动切换。深色截图通过 `html[data-theme="dark"]` 触发，颜色全部来自 token，无写死浅色值。
- **真实搜索浮层样式**：复用现有 `gs-results`、`gs-status`、`gs-summary`、`gs-body`、`gs-list`、`gs-section`、`gs-group`、`gs-item`、`gs-file`、`gs-line`、`gs-foot`、`gs-spinner` 与既有 `action` 药丸按钮；新增样式仅限 **[`pagination.css`](pagination.css) 中的 `gs-more-*` 规则**（拟议落到 `web/src/styles/search.css` 的 `gs-*` 段）：
  - `gs-more-wrap`：固定 footer 的 flex 行、顶部细分隔线、桌面 `padding: 10px 22px 12px`、移动 `padding: 8px 12px` + 底部安全区 `env(safe-area-inset-bottom)`。
  - `gs-more-status`：`role=status` + `aria-live=polite` 的状态文字行；hidden 时 `display: none`；空/隐藏时不占位。
  - `gs-more-icon`：复用既有 `error` 图标，16px，`color: var(--md-sys-color-error)`。
  - `gs-more-btn`：复用 `action`；`min-width: 96px`；加载中原生 `disabled` 时中性描边/文字、`opacity: .64`、默认光标、无 hover 高亮；移动端 `height/min-height: 44px`；`focus-visible` 用 `focus-ring`。
- **图标与字体**：只用已内嵌字体与 UI 子集已有图标（`search`、`close`、`draft`、`error`；完整搜索失败仍用 `refresh`）。加载更多/重试按钮不加新图标，不修改字体子集；spinner 复用既有 `gs-spinner`；`prefers-reduced-motion` 下沿用既有静态降级。
- **无障碍基础**：沿用对话框 `role=dialog` / `aria-modal` / `aria-labelledby`、输入框 `role=combobox` / `aria-controls=gs-results` / `aria-activedescendant`、结果 `role=listbox` 与选项 `role=option`、摘要 `role=status` + `aria-live=polite`、完整失败 `role=alert`、装饰图标 `aria-hidden`。

## 关键布局与无障碍设计决定

1. **加载区是固定 footer，不是列表末尾项**：`gs-more-wrap` 位于 `gs-results` 内、滚动容器 `gs-body`（`role=listbox`、`id=gs-results`）之后、桌面键盘提示 `gs-foot` 之前，`flex: 0 0 auto` 不随列表滚动。列表只滚动结果；有下一页时加载区常驻可见，滚到列表底部触发自动加载，也可随时点击/键盘激活「加载更多」。到底时整个 `gs-more-wrap` 隐藏（含状态与按钮），不显示「没有更多了」；结束事实只由摘要「已显示全部 N 个文件」承担。这样 listbox 只含选项与分组 section，加载器不在 listbox 内、也不是 option。
2. **摘要规则**：第一页已到底（`hasMore=false`）`找到 N 个文件`；有下一页（含翻页中）`已显示 N 个文件`；经过加载更多后到底 `已显示全部 N 个文件`；终态 0 条 `没有找到匹配的文件或内容。`；0 条 + `hasMore=true` 继续加载、不显示无结果（初始保持「正在搜索…」，后续保持 `已显示 N 个文件` + `正在加载更多…`）。旧 `显示 N 个文件，结果可能不完整` 与提示条 `搜索范围较大。请换一个更具体的关键词。` 退休；`partial` / `stop` / `scannedFiles` / `tookMs` 仅作诊断，UI 不据此提示。
3. **加载区状态与文案**：空闲只显示「加载更多」按钮（状态行隐藏）；加载中显示 spinner（`aria-hidden`）+「正在加载更多…」，同时**保留「加载更多」按钮并置原生 disabled**（A 方案，不隐藏、不换文案；禁用样式有明确视觉降级）；加载失败显示 `error` 图标 +「加载更多失败，请重试」+「重试」按钮；到底隐藏整个加载区。
4. **`aria-busy`**：加载更多期间只在结果列表 `gs-body#gs-results[role=listbox]` 上设 `aria-busy="true"`（追加中的区域），成功/失败后移除；加载区 `role=status` 自身不设 `aria-busy`，避免压住「正在加载更多…」/失败文案的 polite 播报。初始搜索加载沿用既有 `gs-results` 容器 `aria-busy` 语义。
5. **焦点规则**：按钮触发加载时先把焦点移回输入框（`#gs-input`），再把按钮置 disabled，避免原生 disabled 丢焦点；加载成功（还有更多或到底）焦点留在输入框；键盘触发加载失败后焦点移到「重试」；滚动自动加载不移动焦点；到底隐藏加载区后焦点仍在输入框。加载期间 ↑↓ / Enter 继续作用于已加载选项，`aria-activedescendant` 与选中项不变。
6. **追加语义**：下一页按 `pathMatch` 分别进入路径命中/内容命中 section，保持服务端全局排序；已渲染选项、ID（`gs-opt-<n>` 顺序递增、不复用）、选中项、`aria-activedescendant`、滚动位置均不重置；不重排已渲染项。第 2 页数据在原型中全部为内容命中，追加到内容 section 末尾。
7. **键盘可达性**：加载区按钮是真实 `<button type="button">`、Tab 可达（关闭按钮 → 输入框 → 结果链接 → 加载更多/重试），Enter/Space 原生激活；输入框的 ↑↓/Enter 选择逻辑不受加载区影响；桌面键盘提示 `↑↓ 选择 · Enter 打开 · Esc 关闭` 保持不变，有结果（含加载中/失败/到底）时显示，空输入/初始加载/无结果/完整失败不显示，≤900px 隐藏。
8. **失败与重试**：加载失败保留已加载的 50 个文件与摘要「已显示 50 个文件」，只替换 footer 为失败状态；不自动重试（滚到底不会连环请求）；「重试」复用同一 cursor 再请求，成功后按 hasMore 决定隐藏加载区或恢复「加载更多」。完整搜索失败仍用既有 `role=alert` +「搜索失败，请重试。」+「重试」，与加载失败区分。
9. **移动端**：沿用既有 ≤900px 全屏 sheet；footer 贴底部安全区，按钮 44px 高；320px 下「正在加载更多…」+ 禁用按钮、错误文案 +「重试」均单行不溢出；输入框 16px、关闭按钮 44×44、无桌面键盘提示。深色沿用同一套 token 与焦点环。

## 与现有层的关系

- **结果列表滚动容器 `gs-body`**：保持 `id=gs-results`、`role=listbox`、`aria-labelledby=gs-title`，内部仍是 `gs-list` 与分组 section；加载区是它的兄弟节点（在 `gs-results` 内、紧随其后），不进入 listbox、不进入滚动容器，因此不参与方向键选项循环，也不随列表滚出视口。列表高度因固定 footer 减少约 63px；到底 footer 隐藏后列表区域恢复。
- **对话框 `gs-dialog`**：桌面宽度 720px、最大高 780px 不变（截图中 720×780）；摘要固定在顶部、footer 固定在中下、键盘提示 `gs-foot` 在最底部。未改模态层级（`z-index: 100`）、`openModal` / `layers` 的 Esc/外点/Tab 圈定/焦点恢复与路由关闭逻辑。
- **移动端全屏 sheet**：≤900px 时 `gs-dialog` 为 100dvh 全屏；footer 位于 sheet 底部、带安全区 padding；`gs-foot` 仍 `display: none`；关闭按钮 44×44、输入框 16px。
- **旧「部分结果」层**：`gs-notice` 提示条与两条退休文案不再渲染；旧 `data-state=partial` 不再出现，结果态统一 `data-state=results`（原型层附加 `data-gs-has-more` 便于自检，仅原型用，不代表后端字段）。`partial` 仍作为诊断字段保留在响应中。
- **页内查找、媒体查看器、设置页、导出、目录列表**：全部不变；本次不新增页面路由、URL 参数、localStorage、设置项、CLI/环境变量、插件开关或快捷键。

## 状态与截图

截图均由 [`build.mjs`](build.mjs) 用真实 Chrome 生成；查询词为「分页」。所有截图都把列表滚动到末尾以展示最后几条结果与固定 footer（到底状态展示追加的 5 个续页文件）。

### 桌面 1440×900（浅色）

**01 有更多** — 摘要 `已显示 50 个文件`；固定 footer 显示「加载更多」；列表末尾为 记录-46…49 与当前页；桌面键盘提示可见。

![桌面有更多](desktop-01-more.png)

**02 加载中** — 状态行 spinner +「正在加载更多…」；「加载更多」按钮保留可见并置原生 disabled（视觉降级）；焦点在输入框（按钮触发时先移回）；listbox `aria-busy=true`；已加载 50 个文件与选中项保留。

![桌面加载中](desktop-02-loading-more.png)

**03 加载失败** — `error` 图标 +「加载更多失败，请重试」+「重试」按钮；焦点移到「重试」（键盘触发路径）；已加载结果与摘要保留；无旧提示条。

![桌面加载失败](desktop-03-load-error.png)

**04 到底** — 追加第 2 页 5 个续页文件（`产品/续页-01…05.md`），摘要 `已显示全部 55 个文件`；加载区整体隐藏（无按钮、无结束文案）；焦点回到输入框；桌面键盘提示保留。

![桌面到底](desktop-04-end.png)

### 桌面深色

**05 深色 · 有更多** — 同一套 token 自动切换；摘要、footer、按钮、列表、高亮、焦点环均走语义色。

![桌面深色有更多](desktop-05-more-dark.png)

**06 深色 · 加载失败** — `error` 图标使用深色 error token；「重试」按钮获得焦点；背景/分隔线/文字均随深色 token 变化。

![桌面深色加载失败](desktop-06-load-error-dark.png)

### 移动端 390×844

**01 有更多** — 全屏 sheet；固定 footer 贴底，「加载更多」44px 高；无桌面键盘提示；列表滚动到末尾。

![移动 390 有更多](mobile-390-01-more.png)

**02 加载中** — spinner +「正在加载更多…」+ 禁用「加载更多」；一行内不溢出；焦点在输入框。

![移动 390 加载中](mobile-390-02-loading-more.png)

**03 加载失败** — 错误图标 +「加载更多失败，请重试」+ 44px「重试」；焦点在「重试」。

![移动 390 加载失败](mobile-390-03-load-error.png)

**04 到底** — 摘要 `已显示全部 55 个文件`；加载区隐藏；追加的续页文件可见；无横向溢出。

![移动 390 到底](mobile-390-04-end.png)

### 移动端 320×720

**01 有更多** — 320px 下摘要、最后几条结果与 44px「加载更多」均不横向溢出；范围说明折行。

![移动 320 有更多](mobile-320-01-more.png)

**02 加载中** — 「正在加载更多…」与禁用按钮在同一行；无溢出。

![移动 320 加载中](mobile-320-02-loading-more.png)

**03 加载失败** — 「加载更多失败，请重试」+「重试」在 320px 下完整可见、可触达。

![移动 320 加载失败](mobile-320-03-load-error.png)

**04 到底** — 摘要 `已显示全部 55 个文件`；加载区隐藏；续页文件长路径与片段正常换行，页面宽度 320px 无横向滚动。

![移动 320 到底](mobile-320-04-end.png)

## 覆盖状态清单

| 状态 | 截图 | 自检要点 |
|---|---|---|
| 有更多（第一页 50 条，`hasMore=true`） | desktop-01、mobile-390-01、mobile-320-01、desktop-05（深色） | 摘要「已显示 50 个文件」；footer 固定、在 listbox 外/后；按钮「加载更多」可用、Tab 可达；50 个文件；选中项/输入框焦点保留；无旧文案；无横向溢出 |
| 加载中 | desktop-02、mobile-390-02、mobile-320-02 | 状态「正在加载更多…」+ spinner；按钮可见且原生 disabled；listbox `aria-busy=true`；焦点在输入框；50 个文件保留；无溢出 |
| 加载失败 | desktop-03、mobile-390-03、mobile-320-03、desktop-06（深色） | 状态「加载更多失败，请重试」+ error 图标；按钮「重试」；焦点在重试；`aria-busy` 清除；50 个文件保留；无旧提示条；无溢出 |
| 到底（追加第 2 页后） | desktop-04、mobile-390-04、mobile-320-04 | 摘要「已显示全部 55 个文件」；55 个文件；加载区/按钮整体隐藏；焦点回输入框；追加不重置选中项/滚动；ID 连续唯一；无结束文案；无溢出 |
| 0 条 + `hasMore=true` | 不单独截图 | 继续加载：初始保持「正在搜索…」，后续保持摘要与「正在加载更多…」；不显示「没有找到匹配的文件或内容。」；仅终态 0 条显示无结果（见文案清单 #7 与状态表） |
| 第一页已到底（单页 ≤50） | 不单独截图（演示数据 55 条，第一页有下一页） | 摘要保留「找到 N 个文件」；加载区隐藏；见文案清单 #1 |
| 完整搜索失败 / 空输入 / 无结果 / 初始加载 | 不重复截图（上一轮原型已覆盖） | 文案与行为保留，见文案清单 #27–#30 |

## 自动检查与复现

```bash
node docs/testing/evidence/2026-12-31/global-search-pagination/prototype/build.mjs
```

- 脚本使用仓库当前 `target/release/mirador`（`findBinary` 发现）与 `tests/support/harness.mjs` 的 `startServer` / `launchBrowser` / `withPage`（真实 Chrome）；演示根、配置目录、浏览器 profile 都在系统临时目录，结束清理，不写仓库数据。
- 本次运行生成 **14 张 PNG、327 项检查全部通过**；明细见 [`layout-check.json`](layout-check.json)（含 `data`、`screenshots` 几何摘要、`checks` 与逐张 `records` 的视口/对话框/列表/加载区几何、溢出、按钮触达尺寸、aria/焦点/滚动与渲染文本）。
- 实测几何：桌面对话框 720×780；固定 footer 718×63（桌面）/390×63（390 移动）/320×63（320 移动）；按钮「加载更多」98×40（桌面）、「重试」96×40（桌面），移动端高 44px；移动端 close 44×44、输入框 16px；所有状态 `documentElement.scrollWidth` 等于视口宽（1440/390/320），无横向溢出；到底时 footer/button 均 hidden。
- 检查覆盖：真实第 1 页与第 2 页数据/排序/数量；footer 在 listbox 外且位于 `gs-body` 之后；`role=status` + `aria-live=polite`；摘要三态；加载/失败/到底文案精确匹配；按钮可见/disabled/焦点/pressed 语义；listbox `aria-busy`；焦点移位与回归；追加不重置选中项/滚动/ID；旧部分结果文案与 `gs-notice` 不存在；深色 token 与浅色不同；桌面键盘提示与移动隐藏；触达尺寸与溢出。
- 说明：脚本在注入原型层前会克隆 `gs-body` 以移除真实实现的滚动监听，保证截图滚动不触发真实第二页请求；真实实现的自动加载/请求取消/失败重试由实现侧测试覆盖。

## 已知边界与给实现的备注

- 原型不覆盖：真实 cursor 请求与自动加载阈值（实现中为 `AUTO_LOAD_THRESHOLD_PX = 120`）、请求取消/过期响应、真实网络失败与重试往返、加载期间实时焦点转移、0 条 + `hasMore` 自动续载、单页「找到 N 个文件」实拍、六套色板逐一截图、打印/减动效/缩放/多根。
- 第 2 页数据来自真实「续页」查询并按「分页」重新标记为内容命中；原型演示「追加到内容 section」，实现需按 `pathMatch` 分别追加到路径/内容 section（与服务端排序一致），原型层已按该规则实现。
- 实现侧需同步的样式/行为（供主代理核对）：`gs-more-btn:disabled` 的中性描边/文字、`opacity: .64`、默认光标与无 hover 高亮；加载中 `button.hidden=false` + 原生 disabled；失败聚焦「重试」；到底隐藏整个 `gs-more-wrap`；listbox `aria-busy` 仅加载更多期间；旧的 `gs-notice` 与退休文案样式/断言移除。
- 实现后证据入口：[`../implementation/`](../implementation/)（真实实现截图、失败注入与重试、滚动自动加载等；本原型不替代实现后证据）。