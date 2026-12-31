# 实现后证据：全局搜索（Issue #284 / BRW-10）

日期：2026-12-30（证据生成于 2026-12-31 00:23–00:26，Asia/Shanghai）

状态：**已实现并验证**。本目录是原型/文案审核通过后的正式实现证据，与 [`../prototype/`](../prototype/README.md) 的实现前原型对应。所有截图均由真实 `target/release/mirador`、真实多根目录与真实 Chrome 渲染正式代码（`web/src/global-search/`、`web/src/styles/search.css`、`src/server/search.rs`）得到；**不注入任何原型 CSS/JS**。

## 复现

```bash
node docs/testing/evidence/2026-12-30/global-search/implementation/build.mjs
```

前置：仓库已有当前 `target/release/mirador`（含最新前端嵌入）与本机 Chrome（或设置 `CHROME`）。脚本在系统临时目录生成演示根、55 文件部分结果根与配置目录，结束后清理；不写仓库数据，只写出本目录 PNG 与 `layout-check.json`。

## 环境与数据

- 服务：`target/release/mirador` 多根（`demo` 演示根 5 个文件；`many` 根 55 个命中文件），`noSettings: true`，随机端口。
- 浏览器：真实 Chrome（harness 自动发现），桌面 1440×900、移动 390×844、移动 320×720。
- 查询词：`搜索`；无结果查询：`不存在的关键词`。
- 加载态：在页面内给真实 `/_search` 请求加 1400ms/1200ms 延迟，仅用于截到 loading 帧；随后等待真实结果并恢复 `fetch`。
- 失败态：在页面内用 `fetch` 探针拒绝 `/_search`，截到失败态后恢复 `fetch` 并点击「重试」验证真实恢复；不改服务端。
- 部分结果：`many` 根 55 个命中文件 → 服务端返回 50 个、`stop=results`、`partial=true`。

## 截图清单（25 张）

| 视口 | 文件 | 状态 | 要点 |
|---|---|---|---|
| 桌面 1440×900 | `desktop-01-entry-tooltip.png` | 入口 + tooltip | 放大镜位于外观按钮之前；悬停显示 `搜索（⌘K）`（Linux/Windows 为 `搜索（Ctrl K）`） |
| 桌面 | `desktop-02-empty.png` | 空输入 | 自动聚焦输入框、范围说明常驻、空输入提示；无底部键盘提示 |
| 桌面 | `desktop-03-loading.png` | 加载 | 「正在搜索…」+ 旋转指示；`aria-busy=true`、`role=status` |
| 桌面 | `desktop-04-results.png` | 有结果 | 「找到 5 个文件」；路径命中在前、内容命中在后；`<mark>` 高亮、`N 行` 徽标、`仅显示前 3 行`；默认选中第一项；底部键盘提示 |
| 桌面 | `desktop-05-results-keyboard.png` | 键盘选择 | `↓↓` 后选中第 3 项（`产品/全局搜索方案.md` 文件头），焦点仍在输入框 |
| 桌面 | `desktop-06-no-results.png` | 无结果 | 「没有找到匹配的文件或内容。」 |
| 桌面 | `desktop-07-failure.png` | 失败 | 「搜索失败，请重试。」+「重试」；`role=alert`，保留查询词 |
| 桌面 | `desktop-08-results-dark.png` | 深色结果 | 对话框使用深色 surface token（计算值记录在 `layout-check.json`） |
| 桌面 | `desktop-09-partial-results.png` | 部分结果 | 「显示 50 个文件，结果可能不完整」+ 提示；不提供重试 |
| 移动 390×844 | `mobile-390-01-topbar-entry.png` | 入口 | 顶栏入口存在、无横向溢出 |
| 移动 390 | `mobile-390-02-empty.png` | 空输入 | 全屏 sheet、44px 关闭按钮、16px 输入字号 |
| 移动 390 | `mobile-390-03-loading.png` | 加载 | 全屏 sheet 内加载行 |
| 移动 390 | `mobile-390-04-results.png` | 有结果 | 长路径/片段换行不溢出；无键盘提示 |
| 移动 390 | `mobile-390-05-results-keyboard.png` | 键盘选择 | `↓` 后选中第一项内容行；`aria-activedescendant` 同步 |
| 移动 390 | `mobile-390-06-no-results.png` | 无结果 | 同桌面文案 |
| 移动 390 | `mobile-390-07-failure.png` | 失败 | 失败文案 + 重试按钮（44px 触达高度） |
| 移动 390 | `mobile-390-08-results-dark.png` | 深色结果 | 深色 token 生效 |
| 移动 390 | `mobile-390-09-partial.png` | 部分结果 | 50 文件部分结果与提示 |
| 移动 320×720 | `mobile-320-01-topbar-entry.png` | 入口 | 顶栏入口存在、无横向溢出 |
| 移动 320 | `mobile-320-02-empty.png` | 空输入 | 全屏 sheet |
| 移动 320 | `mobile-320-03-loading.png` | 加载 | 全屏 sheet 内加载行 |
| 移动 320 | `mobile-320-04-results.png` | 有结果 | 320px 下结果不溢出 |
| 移动 320 | `mobile-320-06-no-results.png` | 无结果 | 320px 无结果态 |
| 移动 320 | `mobile-320-07-failure.png` | 失败 | 320px 失败态 |
| 移动 320 | `mobile-320-08-partial.png` | 部分结果 | 320px 部分结果 |

## 自动检查

- `node docs/testing/evidence/2026-12-30/global-search/implementation/build.mjs` → **25 张 PNG、195 项检查全部通过**；明细见 [`layout-check.json`](layout-check.json)（28 条记录：25 张截图 + 入口/tooltip、文案/ARIA、深色 token、部分结果服务端事实）。
- 全量验收摘要见 [`run-all-summary.txt`](run-all-summary.txt)（`ALL LOCAL CHECKS PASSED`，最终复跑 191s，3 jobs）；搜索基准见 [`perf-search.log`](perf-search.log)（1,002 文件 cold 28ms/warm 20ms；5,000 文件预算 96ms）。
- 布局：桌面宽 720px、顶 80px、最大高 780px（有结果/部分结果封顶）；移动 390/320 对话框等于视口全屏；关闭按钮桌面 40×40、移动 44×44；移动输入框 16px；≤900px 不显示键盘提示；桌面只在有结果/部分结果显示。
- 无横向溢出：桌面 1440、移动 390、320 的页面 `scrollWidth` 等于视口；对话框/body/列表均未超出。
- 文案与语义：实测 DOM 文本与 `copy-checklist.md` 一致（范围说明为审核确认的「当前目录 · 跳过隐藏/生成目录、二进制、超大文件与压缩包内部」）；空/加载/无结果/失败/结果/部分文案、`仅显示前 3 行`、键盘提示、`aria-label`、`N 行` 徽标、纯路径命中不显示 0 行、`role=combobox/listbox/option/status/alert`、`aria-activedescendant` 与选中项一致、`<mark>` 只含查询字面量、图标仅现有子集（`search`/`close`/`draft`/`info`/`error`/`refresh`）、结果链接 `data-loading-scene="generic"`、行链接 `#L<n>`。
- 交互：`Esc` 与关闭按钮关闭并恢复焦点到顶栏触发按钮；失败后点击重试恢复真实结果；`↓↓`/`↓` 移动 `aria-activedescendant` 且焦点留在输入框；部分结果 50 个命中文件、无重试按钮。
- HTML 原始文本/`?raw=1#L<n>`、Enter 导航、行号跳转、快捷键守卫、路由变化关闭、多根端点、无 URL/存储持久化等由 `tests/integration/browse/_search-10-ui.mjs` 的真实浏览器契约测试覆盖（见验收报告）。
- 2026-12-31 晚调整：**Markdown 内容行也改为 `?raw=1#L<n>` 源码页定位**（文件头仍打开渲染文档）；本目录截图为调整前截取（结果浮层外观不变），该交互由 BRW-10 浏览器测试断言 `?raw=1` + `.source-wrap` + `#L5` 锚点，见报告第 8 节。

## 与原型/文案清单的对应

- 视觉与交互按已审核原型实现；唯一文案调整是范围说明「当前目录 · 跳过隐藏/生成目录、二进制、超大文件与压缩包内部」（保留“当前目录”，未改为“当前根目录”）。
- 顶栏按钮初始 `data-tip="搜索"`（服务端输出），搜索服务挂载后按平台更新为 `搜索（⌘K）`/`搜索（Ctrl K）`；截图中的 tooltip 为挂载后的真实状态。
- 类名由原型的 `search-*` 改为 `gs-*`，避免与已删除旧搜索 token 的负向断言冲突；DOM 语义、结构与文案不变。
- 关闭按钮无可见 tooltip；遮罩覆盖顶栏；部分结果说明已去重；纯路径命中不显示「0 行」；「仅显示前 3 行」位于第 3 条内容行之后。

## 已知边界

- 加载态与失败态为截图使用页面内 `fetch` 延迟/拒绝探针构造，探针在截图后恢复；真实网络断连、DNS/代理故障不在浏览器自动化范围。
- 浏览器仅覆盖 Chromium（与本库一致）；Safari/Firefox 的 IME 与滚动差异未覆盖。
- 截图为固定演示根与查询词；完整匹配/预算/href 边界由 BRW-10 单元与 HTTP/浏览器集成覆盖。
