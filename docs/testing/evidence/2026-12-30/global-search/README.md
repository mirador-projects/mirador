# 证据：全局搜索（Issue #284）实现前原型与文案清单

日期：2026-12-30

状态：**开发前原型，待用户审核**。按 AGENTS.md「界面与文案审核」，先提交原型图与逐项文案清单，审核通过后再落实现；本目录当前没有 `implementation/` 截图，也没有实现后证据。本次只新增 `docs/testing/evidence/2026-12-30/global-search/` 下的文件，未改生产代码、测试、功能规范或构建配置。

## 文件清单

- [`prototype/README.md`](prototype/README.md)：实现前原型说明（设计依据、与现有 M3/顶栏/模态层关系、关键设计决定、21 张截图说明、交互假设、待用户决定的问题）。
- `prototype/*.png`：真实 Chrome 原型截图 21 张：
  - 桌面 1440×900（8 张）：`desktop-01-entry-tooltip`、`desktop-02-empty-input`、`desktop-03-loading`、`desktop-04-results`、`desktop-05-no-results`、`desktop-06-partial-results`、`desktop-07-failure`、`desktop-08-results-dark`。
  - 移动 390×844（7 张）：`mobile-390-01-topbar-entry`、`-02-empty`、`-03-loading`、`-04-results`、`-05-no-results`、`-06-partial`、`-07-failure`。
  - 移动 320×720（6 张）：`mobile-320-01-topbar-entry`、`-02-empty`、`-03-results`、`-04-no-results`、`-05-partial`、`-06-failure`。
- [`copy-checklist.md`](copy-checklist.md)：20 项逐项文案清单（位置、原文、新文/删除项、说明），含无障碍语义、与 Issue 草案差异、未改动项与无新增项。
- `prototype/search.css`：拟议浮层样式（仅使用现有 M3 token；未上线）。
- `prototype/search-overlay.js`：原型状态渲染器（文本节点 + `<mark>`、真实链接、combobox/listbox 语义；未上线）。
- `prototype/build.mjs`：可复现生成脚本（真实 `target/release/mirador` + 真实 Chrome + 临时演示根；不写仓库数据）。
- [`prototype/layout-check.json`](prototype/layout-check.json)：128 项检查与页面/对话框/关闭按钮/字号/选中项等实测记录。

## 原型覆盖

| 视口 | 入口 | 空输入 | 加载 | 有结果 | 无结果 | 部分结果 | 失败 | 深色 |
|---|---|---|---|---|---|---|---|---|
| 桌面 1440×900 | ✅（含 tooltip） | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| 移动 390×844 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| 移动 320×720 | ✅ | ✅ | — | ✅ | ✅ | ✅ | ✅ | — |

- 有结果状态：路径命中分组（3 个文件，路径内高亮）+ 内容命中分组（2 个文件）；内容行、`N 行` 徽标、`仅显示前 3 行`、`<mark>` 高亮与选中态齐全（`desktop-04-results.png`、`mobile-390-04-results.png`、`mobile-320-03-results.png`）。
- 顶栏入口：放大镜位于外观按钮之前；桌面 tooltip 为 `搜索（⌘K）`；390/320 关闭态截图可见入口；打开态为全屏 sheet，关闭按钮 44×44。
- 所有截图由真实 `target/release/mirador` 文档页 + 真实 Chrome 渲染，在此之上注入拟议顶栏按钮、浮层 CSS 与状态模拟；不是实现后截图。

## 自动检查结果（本次运行）

- 命令：`node docs/testing/evidence/2026-12-30/global-search/prototype/build.mjs` → 21 张 PNG、**128 项检查全部通过**（明细见 `prototype/layout-check.json`）。
- 无横向溢出：桌面 1440、移动 390、移动 320 的页面 `scrollWidth` 均等于视口宽度；对话框/结果区/列表 `scrollWidth` 未超出；320px 下 `documentElement.scrollWidth = 320`。
- 布局：桌面对话框宽 720px、顶 80px、最大高 780px（有结果/部分结果封顶）；移动 390/320 对话框等于视口（全屏 sheet）。关闭按钮桌面 40×40、移动 44×44；输入框字号 16px；≤900px 不显示键盘提示；桌面只在有结果/部分结果时显示。
- 文案与语义：新文案、链接无障碍名、combobox/listbox/status、`aria-activedescendant` 与选中项一致、`<mark>` 只含查询字面量、图标仅使用现有子集（`search`/`close`/`draft`/`info`/`error`/`refresh`）全部断言通过。

## 关键设计决定（详见 [`prototype/README.md`](prototype/README.md)）

- 桌面：顶栏下方 80px 居中的 720px 模态浮层，遮罩覆盖整页；移动 ≤900px 全屏 sheet；只使用现有 900px 断点，不新增断点。
- 结构：标题 + 关闭按钮 → 输入框 → 范围说明 → 结果区（摘要/说明固定，列表滚动）→ 桌面键盘提示；空/加载/无结果/失败用居中的状态块或加载行。
- 结果：路径命中在前、内容命中在后，细分隔线；不新增可见分组标题；`lineCount=0` 不显示「0 行」；`lineCount > 3` 在第 3 行后显示「仅显示前 3 行」。
- 选中：结果到达默认选中第一项（文件 header），输入框保持焦点；部分结果截图选中第一条内容行以展示内容行选中态。
- 样式：全部使用现有 M3 token（六套色板/深浅色自动切换）；`<mark>` 复用 `warning-container` 色对；重试复用 `.action.primary`；仅用现有图标子集；支持减动效与打印隐藏。
- 文案：部分结果说明去掉与摘要重复的「结果可能不完整」；tooltip 初始 `搜索`、挂载后按平台补 `⌘K`/`Ctrl K`；placeholder 不带省略号。

## 待用户决定的问题

1. 范围说明「当前目录」：搜索覆盖整个当前根，是否显示具体根名或改为「当前根目录」？
2. 部分结果说明去重（`搜索范围较大。请换一个更具体的关键词。`）是否接受？部分结果是否也要「重试」按钮？
3. 是否需要可见的「文件名或路径命中 / 内容命中」分组标题？原型只用顺序、分隔线与路径高亮区分。
4. 桌面键盘提示只在一屏有可选项时显示（空/加载/无结果/失败不显示），是否接受？
5. 纯路径命中不显示「0 行」；「仅显示前 3 行」放在第 3 条内容行之后，是否接受？
6. 关闭按钮只给 `aria-label="关闭搜索"`、不加可见 tooltip；遮罩覆盖顶栏，是否接受？

## 复现

```bash
node docs/testing/evidence/2026-12-30/global-search/prototype/build.mjs
```

需要仓库已有 `target/release/mirador` 与本机 Chrome（或设置 `CHROME`）；脚本在系统临时目录生成演示根与配置目录，结束后清理。

## 实现阶段待办（不在本次范围）

原型审核通过后，按 Issue #284 实现 `BRW-10`：新增规范/夹具/单元/集成、服务端 `/_search` 与保留名、顶栏按钮与文档级搜索服务/浮层/`search.css`、旧负向断言同步、性能基准、全量验收与实现后证据。
