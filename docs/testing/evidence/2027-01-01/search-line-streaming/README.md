# 证据：可见「搜索」按钮 + 标签页分开/切换中止 + 显式提交 + 无键盘选行 + 长文件名路径窗口 + 行级流式/窗口化/去限制/超限打开模式（2027-01-01 复核 3）

本目录归档本批次（2027-01-01）的**确认前原型**与**实现后真实证据**。实现后经三轮用户复核收敛为当前形状：内容范围**每条匹配行一条结果**（左片段 / 右文件名+行号、无分组/无展开、`已找到 N 条匹配`→`找到 N 条匹配`）；两范围**窗口化**（行高 44/48、只渲染视口 ±6 行、**无选中行**、`listHeight=total×行高`）；两范围**数据快照恢复**（不重搜）；删除搜索侧限制（2MiB / 200 行 / 100 字符 / 240 片段）；超 `--max-preview` 行 `locate:false` 打开不定位；复核 2：搜索**只在显式提交时发起**、**移除全部 ↑↓ 选中 / Enter 打开**、名称行长路径窗口 **12/160**、固定三列；**用户复核 3（最新，03:47 二进制）**：① 搜索框输入右侧新增**可见「搜索」按钮** `.gs-submit-text`（`action primary gs-submit-text`、`type=button`、`data-gs-submit-text`、文字「搜索」；桌面高 40、移动 44），与 Enter、左侧放大镜 `.gs-submit` 共用提交、空词零请求、点击后焦点回输入；空态文案改「输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。/ …搜索文件内容。」；键盘提示仍「Enter 搜索 · Esc 关闭」。② **标签页分开 + 切换终止搜索**：流式中切标签立即 abort、丢弃 partial、不缓存；settled 页按标签缓存，切回同 query 恢复该页自身结果（无请求、无选中、scrollTop 保持），query 不匹配显示该页空态并保留草稿；切换永不自动搜索；输入/清空仍零请求、不中止当前流、不清当前结果/记录；新搜索清当前页缓存并替换；关闭只保留最后真实 settled、其他页缓存不跨关闭。

**当前结果**：真实 release 二进制（`target/release/mirador`，2027-01-01 **03:47:08** 重建；> 最新源码 `web/src/global-search/index.ts` 03:43:48、`view.ts` 03:45:57、`search.css` 03:37:21）+ 真实 Chrome，**70/70 checks passed；61 screenshots**（退出码 0；`stream-check.json` generatedAt 03:55:10 +08）。61 张 = **桌面 1440×900 56 张 + 移动 390×844 5 张**（`24`、`25`、`48`、`49`、`52`）。本轮实现**未发现真实缺陷**；脚本前两次运行 64/70、68/70 的失败均为证据脚本断言口径问题（按钮亚像素、恢复后 DOM `data-state`、`big` 查询 href 长度、`beforeInput/afterInput` 字段位置），已修正并复跑 70/70，详见 [final/README.md](final/README.md)。本目录未改生产代码/测试/规范/报告/契约；`run-all-summary.txt`/`perf-search.log` 由 lead 在本轮最后覆盖，本证据不写死其数字。

## 目录结构

| 路径 | 内容 |
|---|---|
| [README.md](README.md) | 本文件：批次证据索引（原型 → 最终实现、行为摘要、清单、运行方式、采集方式与限制） |
| [copy-checklist.md](copy-checklist.md) | 确认后文案清单（含**复核 3 文案对照**：空态改写、可见「搜索」按钮、左侧图标保留、标签页行为规则与边界）+ 落地位置与证据 |
| [prototype/](prototype/README.md) | 确认前原型归档（从 `.logs/prototype/search-line-streaming/` 原样复制，**未含 `run.log`/临时帧**）：`README.md`、`copy-checklist.md`、`build.mjs`、`prototype-check.json`、9 张 png |
| [final/build.mjs](final/build.mjs) | 实现后证据脚本：真实服务 + 真实 Chrome，70 项检查、61 张截图、JSON 数据；可重复运行 |
| [final/flow-probe.js](final/flow-probe.js) | 流控探针源码（仅 `window.fetch` 的 `/_search`；真实接口 + 真实 NDJSON 字节，只控制交付节奏/在 `done` 前截断） |
| [final/stream-check.json](final/stream-check.json) | 70 项检查（名称/通过/明细）、实测数据（`data`）、61 张截图尺寸与字节数 |
| [final/README.md](final/README.md) | 最终实现证据细则：数据根（340 文件）、探针边界、61 张截图逐张说明、70 项检查清单、复核 3 行为与不变量、关键实测数据（按钮/空态/切标签中止/per-tab 缓存/恢复/窗口/DOM/堆/列宽）、原型差异、断言修正与已知边界 |
| `final/01..61-*.png` | 61 张实现后截图（桌面 1440×900 ×56；移动端 390×844 ×5：`24-name-long-path-mobile.png`、`25-name-long-query-mobile.png`、`48-fixed-columns-mobile.png`、`49-mobile-streaming.png`、`52-mobile-search-buttons.png`） |
| `final/run-all-summary.txt` | lead 已覆盖的本轮全量验收摘要（03:47:08 二进制）：`ALL LOCAL CHECKS PASSED`、**277s**（功能集成 223.1s）、Rust 670/0/1、96 features/**10,967** assertions、**1703** 分支行、74 contracts、doc links 全量时刻 3236；定向 BRW **433/0**、证据 70/70、61 张 |
| `final/perf-search.log` | lead 已覆盖的本轮压测日志（03:47 二进制）：小根首条 4ms/总 50ms；5,200 行首条 3ms/总 159ms；中断 3ms；RSS 191.4MB |

## 原型 → 最终实现

| 维度 | 确认前原型（`prototype/`） | 最终实现（`final/`，复核 3） |
|---|---|---|
| 性质 | 交互/布局方向确认原型；**DOM/样式/虚拟列表注入**真实搜索浮层；未改生产代码 | 生产实现落地后的真实证据；**无 DOM 注入**、无伪造事件 |
| 行数据来源 | 真实服务仍是文件组流（2MiB/200 行/100 字符/240 片段限制仍在），原型把文件组**拆平成行** | 服务端内容范围直接发**行级 hit**（`kind:line,path,line,text 完整物理行,href,locate`），名称 item 不变；去限制；大文件分块解码 |
| 提交与流式 | 注入脚本控制列表/摘要/loading 行 | 真实 NDJSON 流；**只有真实 Enter、可见「搜索」`.gs-submit-text` 或左侧放大镜 `.gs-submit` 发起请求**；输入/清空零请求且不中止流、不清当前结果；探针只暂停/放行/在 `done` 前截断真实字节 |
| 标签页与缓存 | 无标签页语义（注入脚本） | **流式中切标签立即 abort + 丢弃 partial + 不缓存**；settled 页按标签缓存（`session.pages`），**仅当缓存 query === 当前 trim 草稿**时恢复（无请求、无选中、scrollTop 保持），否则目标页空态并保留草稿；名称/内容结果不混；新搜索清当前页缓存并替换；**切换永不自动搜索**；关闭只保留最后真实 settled、其他页缓存不跨关闭 |
| 键盘与 Enter | 原型默认选中首行；↑↓ 选中、Enter 打开；提示「↑↓ 选择 · Enter 定位/打开 · Esc 关闭」 | **无任何键盘选行**（无 `aria-activedescendant`/`aria-selected=true`/选中 CSS）；ArrowDown/ArrowUp 不选行、不滚动、不请求；**Enter 永远只提交搜索**（含恢复记录；不打开行）；行只由点击/原生链接打开；提示 **「Enter 搜索 · Esc 关闭」**；重试保留 |
| 窗口化与无选中 | 原型行高 40px + 绝对定位；默认选中首行、选中行常驻 | 两范围固定行高 44/48；**无选中行**，窗口严格视口 ±6；`listHeight=total×行高`；追加只增 total/高度/计数（rAF 合并）；恢复时 loading 行隐藏使窗口 +1 行 |
| 列布局 | 原型未固定列宽 | 内容行固定三列 `1fr / 文件列 / 行号列`：桌面 220/56/gap 16（padding 18/16）、移动 104/40/gap 8（padding 12/10）；`.gs-meta display:contents`；片段 13/20 省略；文件名右对齐省略；行号右对齐 `tabular-nums`；Arrow 键不改变几何；行高 44/48 |
| 名称行长路径 | 原型未覆盖 | 首个命中前 **12** 字符、窗口最多 **160**（首命中完整保留、长查询可扩展）、前后 `…`、mark 可见；**`title` 完整路径**（目录带 `/`）、aria/href/data-gs-path 完整；长行点击父目录定位仍工作；内容保持 24/280 |
| 记录恢复 | 原型注入恢复态 | 两范围数据快照（rows/items + total + scrollTop + phase）；**不保存 selected**；恢复无选中、无 loading、无新请求；草稿/标签不覆盖记录；恢复记录按 Enter 从 0 重搜；**关闭时仅在有真实 settled 快照时覆盖记录** |
| 文案 | 待确认清单 | 摘要/无结果/失败/重试/超限文案不变；**空态按复核 3 改为「按 Enter 或点击搜索，…」**；**新增可见「搜索」按钮**（`.gs-submit-text`，无 aria-label/title），左侧图标按钮保留（`aria-label/title=搜索`、`data-gs-search`、无可见文字）；键盘提示「Enter 搜索 · Esc 关闭」不变；删除 ↑↓/Enter 打开/Enter 定位 提示；详见 [copy-checklist.md](copy-checklist.md) |
| 超限打开 | 未覆盖 | 超 `--max-preview` 行 `locate:false`、`href` 普通文件页、aria/title「仅打开文件 / 文件过大，仅打开文件」；点击打开轻量源码页顶部（无锚点/无高亮）；`--max-preview=0` 仍定位 |
| 去限制 | 原型只演示拆分 | >2MiB 文件第 28002 行命中、708 字符完整行；单文件 3000/260 行；130 字符查询；输入框无 maxlength |

原型 9 张截图保留为确认前方向图（默认选中首行、40px 行高、旧提示等）；最终证据以 `final/` 为准。原型 `README.md`/`copy-checklist.md` 已加归档说明，`prototype/copy-checklist.md` 保留“待确认”历史状态并指向权威清单。

## 批次行为摘要（已在最终证据中验证）

- **可见「搜索」按钮（核心复核 3）**：`.gs-submit-text` 位于输入框右侧、`.gs-field` 内（`button[type=button]`、`action primary gs-submit-text`、`data-gs-submit-text`、文字「搜索」、无 aria-label/title；桌面 65.89×39.93/padding 0 18、移动 62×44/padding 0 16；主色背景白字 500、圆角 9999px）；左侧放大镜 `.gs-submit` 保留（32×40、图标 20×20、`aria-label/title=搜索`、`data-gs-search`、透明背景）。
- **三入口提交**：Enter、可见「搜索」、左侧图标共用 `submitSearch`（trim 草稿 + 当前标签）；空草稿三者均零请求、焦点回输入；输入本身零请求；「重试」仍从头重来。
- **空态文案**：名称/内容改为「输入关键词，按 Enter 或点击搜索，…」；旧「点击搜索图标」不再出现；空态/无结果 foot 隐藏（文案仍「Enter 搜索 · Esc 关闭」）；切标签零请求。
- **输入/清空不中止**：内容流暂停 5 条时草稿改 `result` → 清空 → 重输 `result`：请求仍 1、旧请求 paused/未 abort/deliveredHits=5、5 行保持、标签与旧结果可暂时不一致。
- **流式中切标签立即 abort**：旧请求 `aborted=true`、`deliveredAtAbort=5`、`readerCancelled=true`、`done=false`；5 行 partial 丢弃；目标页空态（草稿保留、无请求、无选中）；切回不复活（空态、无 loading、`allSearchCalls=1`）；下一次显式 Enter 从 0 新搜索（5 → 60）。
- **settled 按标签缓存、同 query 恢复**：内容 60 完成（scrollTop 500、25 行）切名称 → 名称空态；切回内容（草稿仍 `needle`）→ 恢复自身 60/25 行、scrollTop 500、无 loading、无选中、无请求；同名 query `big` 下内容 2 flat 行与名称 1 行分别恢复、互不混用。
- **草稿不匹配 + 新搜索清缓存**：草稿改 `result` 后切换 → 缓存 query `needle` ≠ `result` → 目标页空态保草稿；内容 `result` Enter → 新请求 2 从 0 完成 0 命中（内容无结果），清当前页缓存；名称 `result` Enter → 请求 3 → 304；切回各页恢复自身结果（无请求）。
- **关闭只保留最后真实 settled**：名称 304 + 草稿 `draft-query` + 切空页关闭 → 重开恢复名称/`result`/304/19 行（草稿与标签未覆盖记录、无新请求）；重开后切内容 → 空态（其他页缓存不跨关闭）。
- **无键盘选行 + Enter 只搜索**：全流程无选中行、无 `aria-activedescendant`、无 `aria-selected=true`、无选中 CSS；ArrowDown/ArrowUp 不选行、不滚动、不请求；Enter 永远只提交搜索；行只由点击/原生链接打开；点击任意行仍中断流并跳转 `#L` 高亮。
- **内容 flat 流式与窗口化**：每匹配物理行一条结果（左片段 + mark、右 文件名+行号、1px 分隔线、44/48px）；追加不顶（scrollTop 260、24 行不变）；3000 行窗口 18/24/25/19 行（堆 1.36→3.63MB）；名称 304 为 19/25/19 行；恢复/追加/完成严格视口 ±6。
- **长路径/固定列/失败/0 命中/超限打开**：名称窗口 12/160（长查询首命中完整保留、窗口 181）、title 完整路径、长行父目录定位；内容固定三列 220/56/16 与 104/40/8；部分失败保留行 + 底部失败行 + 重试；0 命中流式/完成/整块失败/重试，**切标签显示名称空态、Enter 才跑名称搜索**；超限 `locate:false`/轻量页顶部、未超限 21px 高亮；移动端 48px/无选中/无溢出。

## 检查项与截图清单

- **70 项检查**名称与实测数据见 [final/README.md](final/README.md) 的“检查项（70/70）”“关键实测数据”；原始 JSON 见 [final/stream-check.json](final/stream-check.json)。
- **61 张截图**逐张说明见 [final/README.md](final/README.md) 的“截图清单”。维度覆盖：
  - 构建/接口（9 项，检查 1–9）：二进制新鲜度（03:47:08 ≥ 最新源码 03:45:57）+ app.js 解码双层转义后的新/旧文案、`gs-submit-text` 与 `gs-submit`；HEAD NDJSON；未探针内容 60（scannedFiles 340）/名称 304/3000 行/260 行/>2MiB 708 字符/130 字符查询/`--max-preview=300` 与 `=0`。
  - **空态/可见按钮/提交（6 项，10–15）**：空态新文案与零请求；可见「搜索」按钮几何/class/data/位置/无 aria；空词三入口零请求 + 焦点回输入；「搜索」按钮提交（暂停 2、焦点保持）；左侧图标仍提交 + 清空保留 60；移动按钮 44/40。
  - **输入/清空不中止 + 流式中切标签（4 项，16–19）**：输入/清空/重输零请求、旧流与旧结果保持；流式中切标签 abort + 弃 partial + 目标空态；切回不复活；中止后新 Enter 从 0（5 → 60）。
  - **settled per-tab 缓存/分离/不匹配/新搜索/关闭（6 项，20–25）**：切走缓存 + 目标空态；切回同 query 恢复（scrollTop 500、25 行、无请求）；`big` 两页分离；草稿不匹配空态；新搜索清缓存 + 名称 304 分离；关闭只保留最后真实 settled + 其他页缓存不跨关闭。
  - Enter 永远搜索/无键盘选行（1 项，26）。
  - 内容 flat 流式与追加（6 项，27–32）：3 条布局、loading 行、3→6、40→50 追加不顶、滚到底新行、自然结束 60。
  - 窗口化大结果（6 项，33–38）：1200 窗口 18 行、滚 26400 窗口 24 行、追加 2200 不变、完成 3000 窗口 25 行、到底 19 行、ArrowDown/Up 不选行不滚动不请求。
  - 去限制 UI（2 项，39–40）：大文件第 28002 行显示窗口（282 字符）+ href/aria/title；130 字符查询完整行/mark/无 maxlength。
  - 名称 scope（5 项，41–45）：流式 20 条 18 行（含完整 title）、完成 304 窗口 19/25/19 + 尾序、完成恢复 25 行（6600）、中断恢复 24→25 行（500）、父目录定位。
  - 名称长路径窗口（5 项，46–50）：桌面 12/160 + mark 完整可见 + 完整路径；桌面 >160 查询保首命中 + 窗口 181；长行点击父目录定位；移动 12/160；移动 >160；均无横向溢出。
  - 失败/重试（3 项，51–53）：4 命中截断部分失败、重试归零/新请求/loading、重试完成 60。
  - 0 命中（3 项，54–56）：流式 0+loading、内容/名称无结果（切标签 → 名称空态、Enter 才跑名称）、整块失败+重试。
  - 点击中断/高亮/健康/恢复（6 项，57–62）：点击中断（无选中直接点 gs-opt-3）、源码 21px 高亮、abort 后健康、跳转后恢复 5 行、35 行中断恢复（25→26 行）、60 行完成恢复（25 行）。
  - 超限打开（3 项，63–65）：行 aria/title/href、点击轻量页顶部、未超限行仍高亮。
  - 固定三列/键盘（3 项，66–68）：桌面 1440（220/56/16 等）、ArrowDown/Up 无选中且几何/背景不变、移动 390（104/40/8、48px、无溢出、无选中）。
  - 移动端（1 项，69）：390 流式 48px/无选中/loading/无溢出/无停止。
  - 截图尺寸（1 项，70）：61 PNG（56 桌面 1440×900 + 5 移动 390×844）。

## 运行方式

```bash
# 真实 release 二进制 + 真实 Chrome；在仓库任意目录运行，脚本自行解析 repoRoot
node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs
```

- 成功输出（末行）：`70/70 checks passed; 61 screenshots`；任一检查失败则打印 `FAIL …` 并以非零退出码结束。
- 输出写入 `final/`：`stream-check.json` 与 61 张 `*.png`（覆盖同名文件）；临时根/临时配置/随机端口在 `finally` 清理。
- 前置条件：`target/release/mirador` 不早于搜索相关源文件且包含复核 3 的可见「搜索」按钮/切标签中止/per-tab 缓存（否则第 1 项失败，需先 `cargo build --release --locked`）；本机有 Chrome/Chromium（`CHROME` 可指定路径）。
- 脚本可重复运行；每次约 40–70 秒。**不 commit/push**；本目录之外不写入（运行期间临时文件在系统临时目录）。

## 证据采集方式与限制

- **全量验收与压测**：`final/run-all-summary.txt` 与 `final/perf-search.log` 已由 lead 在本轮（03:47 二进制）全量/压测后覆盖：`ALL LOCAL CHECKS PASSED` **277s**（功能集成 223.1s）、Rust 670/0/1、96 features/**10,967** assertions、1703 分支行、74 源码契约、doc links 全量时刻 3236、冒烟 7/0；`perf-search` 小根首条 4ms/总 50ms、5,200 行首条 3ms/总 159ms、abort 3ms、RSS 191.4MB；定向 BRW-10/11/12 296/68/69=**433/0**、证据 70/70、61 张（桌面 56+移动 5）。本目录 `final/build.mjs` 的 70/70 证据使用同一 03:47:08 二进制（generatedAt 03:55:10）。
- **真实数据/真实工具**：main-root（**340 文件**，含 3000 行 bulk、260 行 many、130 字符查询行、2,240,740 字节大文件且第 28002 行命中、300 个 result 文件+目录、固定三列短/长名夹具、长路径窗口 249/184 字符两夹具、`big` 同时命中名称 1 行与内容 2 行）、small-root（2 文件）、over-root（383B/21B，两个服务器 `--max-preview 300` / `0`）由脚本在临时目录生成；真实 `mirador`、真实 HTTP、真实 Chrome（CDP 真实点击/滚轮/键盘含 Enter/输入/Backspace）；搜索只由真实 Enter（带 `text: "\r"`）或点击可见「搜索」/左侧放大镜按钮发起；无 DOM 注入、无伪造事件。未探针 API 数据由 Node 直接读真实 NDJSON。
- **探针边界**（[final/flow-probe.js](final/flow-probe.js)）：只包装 `window.fetch` 的 `/_search`——调用真实接口拿真实 NDJSON，再按节奏交付原始字节行（命中 N 条后暂停/放行/在 `done` 前截断）；不重写事件、不伪造 `done`/`error`、不注入 DOM。失败用例是“缺 `done` 的截断流”。诊断镜像到 `sessionStorage['__mirador_line_search_flow_archive__']` 以跨客户端路由读取，脚本读取后清除；应用不使用该 key。暂停期间不调用 `set()`（唤醒会多交付一行），流式中切标签时旧流在 5 条处被 abort、下一次显式提交从头新搜索。
- **限制**：未直接测量中断后服务端停止扫描的延迟/CPU（只记录客户端 abort、reader 取消、无后续命中渲染与 abort 后未探针流完整成功）；堆为 CDP `Runtime.getHeapUsage` 渲染进程 V8 堆（含背景目录页）；宽泛/大文件实测是 340 文件根与 3000 行/2.24MB 文件，不是仓库根级压测（性能由 `tests/perf-search.mjs` 与 lead 的 perf 日志补充）；大窗口跳转用 `scrollTop` 赋值触发真实 scroll（追加不顶用真实滚轮）；应用内部跳转为客户端路由（探针/内存记录跨页面保留依赖此前提）；未覆盖 IME、深色/多色板与无障碍树遍历；固定三列仅在 1440/390 两个视口断言；长路径窗口仅文件行、长查询仅名称范围；标签键盘 ←/→ 未单独验证；可见「搜索」按钮 hover/focus-visible 仅计算样式/截图佐证；per-tab 缓存仅当前打开会话内存有效（刷新/关闭后仅最后真实 settled 可恢复）；本目录未运行全量 `tests/run-all.sh`。
- 脚本前两次 64/70、68/70 的失败均为证据脚本断言口径问题（按钮亚像素 19.97/31.95/39.93、恢复后 DOM `data-state` 为 `results`/`no-results`、`big` 查询 href 为 `C1-3`/`C301-303`、`beforeInput/afterInput` 为 `buttonInfo()` 顶层字段）；修正后复跑 70/70。详细断言修正与行为说明见 [final/README.md](final/README.md)。
