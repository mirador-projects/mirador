# 证据：显式提交 + 无键盘选行 + 长文件名路径窗口 + 行级流式/窗口化/去限制/超限打开模式（2027-01-01 复核 2）

本目录归档本批次（2027-01-01）的**确认前原型**与**实现后真实证据**。实现后经两轮用户复核收敛为当前形状：内容范围**每条匹配行一条结果**（左片段 / 右文件名+行号、无分组/无展开、`已找到 N 条匹配`→`找到 N 条匹配`）；两范围**窗口化**（行高 44/48、只渲染视口 ±6 行、**无选中行**、`listHeight=total×行高`）；两范围**数据快照恢复**（不重搜）；删除搜索侧限制（2MiB / 200 行 / 100 字符 / 240 片段）；超 `--max-preview` 行 `locate:false` 打开不定位；**用户复核 2（最新）**：搜索**只在显式 Enter 或点击搜索按钮时发起**（输入/清空/切标签零请求、不中止流、不清旧结果、不改记录；下一次显式搜索才 abort 旧流并替换；恢复记录 Enter 仍搜索）；**移除全部 ↑↓ 选中 / Enter 打开 / aria-activedescendant / 选中 CSS**；键盘提示改「Enter 搜索 · Esc 关闭」、空态改「输入关键词，按 Enter 或点击搜索图标，…」；名称行长路径窗口 **12/160**（长查询 >160 首命中完整保留可扩展、前后 `…`、mark 可见、完整路径 title/aria/href）；内容片段仍 **24/280**；内容行固定三列（桌面 220/56/16；移动 104/40/8）保留；重试保留。

**当前结果**：真实 release 二进制（`target/release/mirador`，2027-01-01 **03:24:42** 重建；> 最新源码 `web/src/global-search/index.ts` 02:55:37、`view.ts` 03:23:30、`search.css` 03:23:30；同源重跑，按钮 class 由 `gs-search-submit` 改名 `gs-submit`，行为不变）+ 真实 Chrome，**60/60 checks passed；49 screenshots**（退出码 0；`stream-check.json` generatedAt 03:25:35 +08）。49 张 = **桌面 1440×900 45 张 + 移动 390×844 4 张**（`24`、`25`、`48`、`49`）。本轮实现**未发现真实缺陷**；脚本首跑 56/60 的 4 个失败均为证据脚本/夹具口径问题（app.js 双层转义解码、token 长度 15 非 16、完成恢复无选中窗口不含 gs-opt-1、Enter 的 CDP `text`），已修正并复跑 60/60，详见 [final/README.md](final/README.md)。本目录未改生产代码/测试/规范/报告；`run-all-summary.txt`/`perf-search.log` 由 lead 在本轮覆盖，本证据不写死其数字。

## 目录结构

| 路径 | 内容 |
|---|---|
| [README.md](README.md) | 本文件：批次证据索引（原型 → 最终实现、行为摘要、清单、运行方式、采集方式与限制） |
| [copy-checklist.md](copy-checklist.md) | 确认后文案清单（含**复核 2 文案对照**：键盘提示、空态、搜索按钮、名称行 title、长路径窗口、删除项）+ 落地位置与证据 |
| [prototype/](prototype/README.md) | 确认前原型归档（从 `.logs/prototype/search-line-streaming/` 原样复制，**未含 `run.log`/临时帧**）：`README.md`、`copy-checklist.md`、`build.mjs`、`prototype-check.json`、9 张 png |
| [final/build.mjs](final/build.mjs) | 实现后证据脚本：真实服务 + 真实 Chrome，60 项检查、49 张截图、JSON 数据；可重复运行 |
| [final/flow-probe.js](final/flow-probe.js) | 流控探针源码（仅 `window.fetch` 的 `/_search`；真实接口 + 真实 NDJSON 字节，只控制交付节奏/在 `done` 前截断） |
| [final/stream-check.json](final/stream-check.json) | 60 项检查（名称/通过/明细）、实测数据（`data`）、49 张截图尺寸与字节数 |
| [final/README.md](final/README.md) | 最终实现证据细则：数据根（340 文件）、探针边界、49 张截图逐张说明、60 项检查清单、复核 2 行为与不变量、关键实测数据（显式提交/按钮/长路径/窗口/DOM/堆/列宽）、原型差异、断言修正与已知边界 |
| `final/01..49-*.png` | 49 张实现后截图（桌面 1440×900 ×45；移动端 390×844 ×4：`24-name-long-path-mobile.png`、`25-name-long-query-mobile.png`、`48-fixed-columns-mobile.png`、`49-mobile-streaming.png`） |
| `final/run-all-summary.txt` | lead 已覆盖的本轮全量验收摘要（03:24:42 二进制）：`ALL LOCAL CHECKS PASSED`、**274s**（功能集成 223.5s）、Rust 670/0/1、96 features/**10,943** assertions、**1703** 分支行、74 contracts、doc links 全量时刻 3210、最终 3211、最终 3211；定向 BRW 409/0、证据 60/60、49 张 |
| `final/perf-search.log` | lead 已覆盖的本轮压测日志（03:24 二进制）：小根首条 4ms/总 52ms；5,200 行首条 5ms/总 162ms；中断 4ms；RSS 191.8MB |

## 原型 → 最终实现

| 维度 | 确认前原型（`prototype/`） | 最终实现（`final/`，复核 2） |
|---|---|---|
| 性质 | 交互/布局方向确认原型；**DOM/样式/虚拟列表注入**真实搜索浮层；未改生产代码 | 生产实现落地后的真实证据；**无 DOM 注入**、无伪造事件 |
| 行数据来源 | 真实服务仍是文件组流（2MiB/200 行/100 字符/240 片段限制仍在），原型把文件组**拆平成行** | 服务端内容范围直接发**行级 hit**（`kind:line,path,line,text 完整物理行,href,locate`），名称 item 不变；去限制；大文件分块解码 |
| 提交与流式 | 注入脚本控制列表/摘要/loading 行 | 真实 NDJSON 流；**只有真实 Enter 或点击 `.gs-submit` 发起请求**；输入/清空/切标签零请求且不中止流、不清旧结果；下一次显式提交才 abort 并替换（active tab + 草稿为下一次参数）；探针只暂停/放行/在 `done` 前截断真实字节 |
| 键盘与 Enter | 原型默认选中首行；↑↓ 选中、Enter 打开；提示「↑↓ 选择 · Enter 定位/打开 · Esc 关闭」 | **无任何键盘选行**（无 `aria-activedescendant`/`aria-selected=true`/选中 CSS）；ArrowDown/ArrowUp 不选行、不滚动、不请求；**Enter 永远只提交搜索**（含恢复记录；不打开行）；行只由点击/原生链接打开；提示 **「Enter 搜索 · Esc 关闭」**；重试保留 |
| 窗口化与无选中 | 原型行高 40px + 绝对定位；默认选中首行、选中行常驻 | 两范围固定行高 44/48；**无选中行**，窗口严格视口 ±6；`listHeight=total×行高`；追加只增 total/高度/计数（rAF 合并）；恢复时 loading 行隐藏使窗口 +1 行 |
| 列布局 | 原型未固定列宽 | 内容行固定三列 `1fr / 文件列 / 行号列`：桌面 220/56/gap 16（padding 18/16）、移动 104/40/gap 8（padding 12/10）；`.gs-meta display:contents`；片段正文字体 13/20 省略；文件名右对齐省略；行号右对齐 `tabular-nums`；Arrow 键不改变几何；行高 44/48 |
| 名称行长路径 | 原型未覆盖 | 首个命中前 **12** 字符、窗口最多 **160**（首命中完整保留、长查询可扩展）、前后 `…`、mark 可见；**`title` 完整路径**（目录带 `/`）、aria/href/data-gs-path 完整；长行点击父目录定位仍工作；内容保持 24/280 |
| 记录恢复 | 原型注入恢复态 | 两范围数据快照（rows/items + total + scrollTop + phase）；**不保存 selected**；恢复无选中、无 loading、无新请求；草稿/标签不覆盖记录；恢复记录按 Enter 从 0 重搜 |
| 文案 | 待确认清单 | 摘要/无结果/失败/重试/超限文案不变；**键盘提示与空态文案按复核 2 改写**；搜索按钮（`aria-label/title=搜索`，无可见文字）；删除 ↑↓/Enter 打开/Enter 定位 提示；详见 [copy-checklist.md](copy-checklist.md) |
| 超限打开 | 未覆盖 | 超 `--max-preview` 行 `locate:false`、`href` 普通文件页、aria/title「仅打开文件 / 文件过大，仅打开文件」；点击打开轻量源码页顶部（无锚点/无高亮）；`--max-preview=0` 仍定位 |
| 去限制 | 原型只演示拆分 | >2MiB 文件第 28002 行命中、708 字符完整行；单文件 3000/260 行；130 字符查询；输入框无 maxlength |

原型 9 张截图保留为确认前方向图（默认选中首行、40px 行高、旧提示等）；最终证据以 `final/` 为准。原型 `README.md`/`copy-checklist.md` 已加归档说明，`prototype/copy-checklist.md` 保留“待确认”历史状态并指向权威清单。

## 批次行为摘要（已在最终证据中验证）

- **显式提交（核心复核 2）**：输入、全选+Backspace 清空、点击/切换标签都不发请求、不中止当前流、不清旧结果、不改记录；旧结果属于 lastScope/lastQuery，active tab 与草稿是下一次搜索参数（流式中可暂时标签与旧结果不一致）。下一次 Enter/搜索按钮才 abort 旧流（`deliveredAtAbort=5`）并替换；关闭未提交草稿/切标签后重开恢复上次真实搜索（名称/`result`/304 行），不是草稿或标签；恢复记录按 Enter 仍重搜；「重试」仍从头重来当前查询。
- **无键盘选行 + Enter 只搜索**：全流程无选中行、无 `aria-activedescendant`、无 `aria-selected=true`、无选中 CSS；行背景均为透明；ArrowDown/ArrowUp 不选行、不滚动、不请求；Enter 永远只提交搜索（不导航、不打开行）；行只由点击/原生链接打开；点击任意行仍中断流并跳转 `#L` 高亮。
- **搜索按钮**：`.gs-submit` 包住左侧放大镜（`button[type=button]`、`aria-label/title=搜索`、`data-gs-search`、32×40 热区、20×20 图标、输入框左侧）；点击提交 trim 草稿并保持输入框焦点；空草稿点击/Enter 零请求。
- **内容 flat 行流式**：每匹配物理行一条结果（左片段 + `<mark>`、右 `文件名 行号`、1px 分隔线、44/48px、整行点击打开）；摘要「已找到 N 条匹配」→「找到 N 条匹配」；底部固定 loading 行位于 `.gs-body` 之后 `.gs-foot` 之前；无文件头/分组/展开/停止/整块 loading；无选中。
- **追加不顶**：真实滚轮后 `scrollTop` 260 保持；渲染 24 行 id/位置不变；仅 total/高度/摘要与列表增长；loading rect 784–820 固定；不自动滚底；滚到底才见新行；窗口 ±6。
- **窗口化（内容+名称）**：只渲染视口 ±6（无选中行）；固定行高 44/48；`listHeight=total×行高`；行绝对定位；3000 内容行 18–25 行 DOM（滚到底 19）；304 名称结果 19/25/19 行；滚动/恢复/追加/完成均严格按公式。
- **记录恢复（无选中）**：最近一次搜索仅内存保留；内容/名称都存数据快照（不存 selected）；重开恢复查询、范围、全部数据（窗口重建）、`scrollTop`、焦点、阶段；中断记录无 loading、无新请求；部分失败保留行 + 底部失败行；点行中断/导航后重开恢复；草稿/标签不覆盖记录。
- **名称长路径窗口**：`namewindowtoken`（249 字符名、命中在索引 100..115）→ `…` + 12 字符 + 高亮 token + 其余 + `…`（文本窗口 162）；`q`×170（184 字符名、命中 10..179）→ `name-long-` + 170 字符高亮（首命中完整保留、窗口 181）+ `…`；mark 起点在可视区、无横向溢出（桌面/移动）；`title`/aria-label/data-gs-path/href 完整路径；长行点击父目录定位高亮完整文件名。
- **失败与 0 命中**：流失败（缺 `done`）保留已收行 + 底部失败行 +「重试」；0 条整块失败；0 命中流式「已找到 0 条匹配」+ loading，完成后无结果文案；切标签后再按 Enter 才跑另一范围；重试清空回 0、同查询同范围新请求。
- **点击中断 + 源码范围高亮**：真实点击行（无键盘选中）→ 浮层关闭、导航 `#L<n>C<a>-<b>`；探针记录 abort/reader 取消/无后续命中；源码页 21px 命中盒 + 21px 整行蓝带对齐行号锚点；abort 后未探针流仍完整成功。
- **去限制 / 超限打开**：>2MiB 行 28002 命中、708 字符完整行（显示窗口 282 字符）、单文件 3000/260 行、130 字符查询、无 maxlength；超限 `locate:false` + 普通文件页 href + 轻量页顶部打开；未超限仍 `#L` + 21px 高亮；`--max-preview=0` 仍定位。
- **移动端 390**：行高 48、片段+文件名/行号、固定三列 104/40/8、无选中、底部 loading 行、无横向溢出、foot 隐藏（既有设计）。

## 检查项与截图清单

- **60 项检查**名称与实测数据见 [final/README.md](final/README.md) 的“检查项（60/60）”“关键实测数据”；原始 JSON 见 [final/stream-check.json](final/stream-check.json)。
- **49 张截图**逐张说明见 [final/README.md](final/README.md) 的“截图清单”。维度覆盖：
  - 构建/接口（9 项）：二进制新鲜度（03:24:42 ≥ 最新源码 03:23:30）+ app.js 解码双层转义后的新/旧文案与搜索按钮；HEAD NDJSON；未探针内容 60（scannedFiles 340）/名称 304/3000 行/260 行/>2MiB 708 字符/130 字符查询/`--max-preview=300` 与 `=0`。
  - **显式提交/空态/搜索按钮/Enter（7 项）**：空态新文案与零请求（切标签）；输入/清空/切标签零请求且不中止流、旧结果保持；下一次显式提交才 abort 并替换（active tab+草稿）；草稿/标签不覆盖记录、重开恢复；恢复记录 Enter 重搜；Enter 永远搜索/无键盘选行；搜索按钮（几何/aria/title/焦点/空词）。
  - 内容 flat 流式与追加（6 项）：3 条布局（片段/mark/文件名+行号/分隔线/44px/固定三列/无选中/新 foot）、loading 行、3→6、40→50 追加不顶、滚到底新行、自然结束 60。
  - 窗口化大结果（6 项）：1200 窗口 18 行、滚 26400 窗口 24 行、追加 2200 不变、完成 3000 窗口 25 行、到底 19 行、ArrowDown/Up 不选行不滚动不请求。
  - 去限制 UI（2 项）：大文件第 28002 行显示窗口（282 字符）+ href/aria/title；130 字符查询完整行/mark/无 maxlength。
  - 名称 scope（5 项）：流式 20 条 18 行（含完整 title）、完成 304 窗口 19/25/19+尾序、完成恢复 25 行（6600）、中断恢复 24→25 行（500）、父目录定位。
  - **名称长路径窗口（5 项）**：桌面 12/160 窗口 + mark 完整可见 + 完整路径；桌面 >160 查询保首命中 + 窗口 181；长行点击父目录定位；移动 12/160；移动 >160；均无横向溢出。
  - 失败/重试（3 项）：4 命中截断部分失败、重试归零/新请求/loading、重试完成 60。
  - 0 命中（3 项）：流式 0+loading、内容/名称无结果（切标签不搜、Enter 才跑名称）、整块失败+重试。
  - 点击中断/高亮/健康/恢复（6 项）：点击中断（无选中直接点 gs-opt-3）、源码 21px 高亮、abort 后健康、跳转后恢复 5 行（无选中）、35 行中断恢复（25→26 行）、60 行完成恢复（25 行）。
  - 超限打开（3 项）：行 aria/title/href、点击轻量页顶部、未超限行仍高亮。
  - **固定三列/键盘（3 项）**：桌面 1440（220/56/16 等）、ArrowDown/Up 无选中且几何/背景不变、移动 390（104/40/8、48px、无溢出、无选中）。
  - 移动端（1 项）：390 流式 48px/无选中/loading/无溢出/无停止。
  - 截图尺寸（1 项）：49 PNG（45 桌面 1440×900 + 4 移动 390×844）。

## 运行方式

```bash
# 真实 release 二进制 + 真实 Chrome；在仓库任意目录运行，脚本自行解析 repoRoot
node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs
```

- 成功输出（末行）：`60/60 checks passed; 49 screenshots`；任一检查失败则打印 `FAIL …` 并以非零退出码结束。
- 输出写入 `final/`：`stream-check.json` 与 49 张 `*.png`（覆盖同名文件）；临时根/临时配置/随机端口在 `finally` 清理。
- 前置条件：`target/release/mirador` 不早于搜索相关源文件且包含显式提交/无键盘选行/长路径窗口（否则第 1 项失败，需先 `cargo build --release --locked`）；本机有 Chrome/Chromium（`CHROME` 可指定路径）。
- 脚本可重复运行；每次约 45–60 秒。**不 commit/push**；本目录之外不写入（运行期间临时文件在系统临时目录）。

## 证据采集方式与限制

- **全量验收与压测**：`final/run-all-summary.txt` 与 `final/perf-search.log` 已由 lead 在本轮（03:24 二进制）全量/压测后覆盖：`ALL LOCAL CHECKS PASSED` **274s**（功能集成 223.5s）、Rust 670/0/1、96 features/**10,943** assertions、1703 分支行、74 源码契约、doc links 全量时刻 3210、最终 3211、冒烟 7/0；`perf-search` 小根首条 4ms/总 52ms、5,200 行首条 5ms/总 162ms、abort 4ms、RSS 191.8MB；定向 BRW-10/11/12 283/68/58=409、证据 60/60、49 张。本目录 `final/build.mjs` 的 60/60 证据使用同一 03:24:42 二进制。
- **真实数据/真实工具**：main-root（**340 文件**，含 3000 行 bulk、260 行 many、130 字符查询行、2,240,740 字节大文件且第 28002 行命中、300 个 result 文件+目录、固定三列短/长名夹具、长路径窗口 249/184 字符两夹具）、small-root（2 文件）、over-root（383B/21B，两个服务器 `--max-preview 300` / `0`）由脚本在临时目录生成；真实 `mirador`、真实 HTTP、真实 Chrome（CDP 真实点击/滚轮/键盘含 Enter/输入/Backspace）；搜索只由真实 Enter（带 `text: "\r"`）或点击搜索按钮发起；无 DOM 注入、无伪造事件。未探针 API 数据由 Node 直接读真实 NDJSON。
- **探针边界**（[final/flow-probe.js](final/flow-probe.js)）：只包装 `window.fetch` 的 `/_search`——调用真实接口拿真实 NDJSON，再按节奏交付原始字节行（命中 N 条后暂停/放行/在 `done` 前截断）；不重写事件、不伪造 `done`/`error`、不注入 DOM。失败用例是“缺 `done` 的截断流”。诊断镜像到 `sessionStorage['__mirador_line_search_flow_archive__']` 以跨客户端路由读取，脚本读取后清除；应用不使用该 key。暂停期间不调用 `set()`（唤醒会多交付一行），下一次显式提交时旧流在 5 条处被 abort。
- **限制**：未直接测量中断后服务端停止扫描的延迟/CPU（只记录客户端 abort、reader 取消、无后续命中渲染与 abort 后未探针流完整成功）；堆为 CDP `Runtime.getHeapUsage` 渲染进程 V8 堆（含背景目录页）；宽泛/大文件实测是 340 文件根与 3000 行/2.24MB 文件，不是仓库根级压测（性能由 `tests/perf-search.mjs` 与 lead 的 perf 日志补充）；大窗口跳转用 `scrollTop` 赋值触发真实 scroll（追加不顶用真实滚轮）；应用内部跳转为客户端路由（探针/内存记录跨页面保留依赖此前提）；未覆盖 IME、深色/多色板与无障碍树遍历；固定三列仅在 1440/390 两个视口断言；长路径窗口仅文件行、长查询仅名称范围；标签键盘 ←/→ 未单独验证；本目录未运行全量 `tests/run-all.sh`。
- 脚本首跑 56/60 的 4 个失败均为脚本/夹具口径问题（app.js 双层转义、token 长度 15、完成恢复无选中窗口、Enter 的 CDP `text`）；修正后复跑 60/60。
- **全量首轮失败/修复（lead）**：`unit_ui` 旧搜索 token 黑名单命中新按钮 class 中的 `search-submit`（`gs-search-submit`）；未放宽黑名单，class 改名 `gs-submit`（行为不变），同步测试/证据/文档后全量复跑全绿（`unit_ui` 80/0、集成 409/0、证据 60/60）。详细断言修正与行为说明见 [final/README.md](final/README.md)。
