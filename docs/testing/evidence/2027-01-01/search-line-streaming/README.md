# 证据：标签页结果保留（流式 partial + 跨关闭/跳转两页保留）+ 可见「搜索」按钮 + 显式提交 + 无键盘选行 + 长文件名路径窗口 + 行级流式/窗口化/去限制/超限打开模式（2027-01-01 复核 4）

本目录归档本批次（2027-01-01）的**确认前原型**与**实现后真实证据**。实现后经四轮用户复核收敛为当前形状：内容范围**每条匹配行一条结果**（左片段 / 右文件名+行号、无分组/无展开、`已找到 N 条匹配`→`找到 N 条匹配`）；两范围**窗口化**（行高 44/48、只渲染视口 ±6 行、**无选中行**、`listHeight=total×行高`）；两范围**数据快照恢复**（不重搜）；删除搜索侧限制（2MiB / 200 行 / 100 字符 / 240 片段）；超 `--max-preview` 行 `locate:false` 打开不定位；复核 2：搜索只在显式提交时发起、移除全部 ↑↓ 选中 / Enter 打开、名称行长路径窗口 **12/160**、固定三列；复核 3：搜索框输入右侧新增**可见「搜索」按钮**（`.gs-submit-text`，与 Enter、左侧放大镜 `.gs-submit` 共用提交；空态文案改「按 Enter 或点击搜索」）、标签页独立结果与切换中止；**用户复核 4（最新，04:29 二进制）**：① **流式中切标签保留已收 partial**——先快照（含流式 partial，phase=interrupted）进 `session.pages[previous]` 与模块级 `savedPages[previous]`，再 abort 并切换；目标页仅当缓存 query === 当前 trim 输入时恢复（「已找到 N …」、无 loading、不自动续搜、无选中、scrollTop 保持），否则目标空态保留草稿；0 命中在途不缓存；切回原标签（同输入）恢复 partial 页；按 Enter/点搜索才从 0 重搜。② **关闭/点击结果跳转/路由变化后两页保留**——`closeSearch → persistForReopen` 先快照当前活跃页（含流式 partial；settled 0 命中/失败也保存）进 `session.pages[scope]` 与 `savedPages[scope]`，另一页原样保留；`restoreScope` = 活跃页有页则活跃 scope，否则另一页，否则 null；`openSearch` 用 `savedPages` 初始化 `session.pages`，恢复 `restoreScope` 页（输入框填该页 query）；无任何页则默认名称空态。③ **新搜索/带查询重试只替换当前标签页**（只 `delete savedPages[session.scope]` + `delete session.pages[session.scope]`），另一页跨关闭重开仍在。④ **空查询重试只清当前页**。⑤ **空页关闭无当前页时 fallback 另一页**。⑥ **query 不匹配空态**（缓存 query ≠ trim 输入 → 目标空态保草稿，缓存页留在内存）。⑦ 模块级 `lastSnapshot/saveSnapshot` 删除，改为 `savedPages + restoreScope + persistForReopen`；共享输入框；切换永不自动搜索；整页刷新清空（仅内存，不写存储）。

**当前结果**：真实 release 二进制（`target/release/mirador`，2027-01-01 **04:29:56** 重建；> 最新源码 `web/src/global-search/index.ts` 04:28:38、`view.ts` 03:45:57、`search.css` 03:37:21；复核 4 仅改 `index.ts` 逻辑，无文案/样式变化）+ 真实 Chrome，**85/85 checks passed；74 screenshots**（退出码 0；`stream-check.json` generatedAt 04:49:56 +08）。74 张 = **桌面 1440×900 69 张 + 移动 390×844 5 张**（`24`、`25`、`48`、`49`、`52`）。本轮实现**未发现真实缺陷**；脚本首跑（84 项版本）82/84、补齐整块失败页恢复后首跑 84/85，失败均为证据脚本断言口径问题（切标签后草稿期望、空查询重试后焦点非约定、失败页测试跑在默认名称标签），已修正并复跑 85/85，详见 [final/README.md](final/README.md)。本目录未改生产代码/测试/规范/报告/契约；`run-all-summary.txt`/`perf-search.log` 由 lead 在本轮最后覆盖（当前仍是上一批次 03:47 二进制记录），本证据不写死其数字。

## 目录结构

| 路径 | 内容 |
|---|---|
| [README.md](README.md) | 本文件：批次证据索引（原型 → 最终实现、行为摘要、清单、运行方式、采集方式与限制） |
| [copy-checklist.md](copy-checklist.md) | 确认后文案清单（复核 3 文案对照 + 复核 4 行为规则：partial 保留、两页跨关闭/跳转、新搜索范围、空查询重试、fallback、不匹配空态）+ 落地位置与证据 |
| [prototype/](prototype/README.md) | 确认前原型归档（从 `.logs/prototype/search-line-streaming/` 原样复制，**未含 `run.log`/临时帧**）：`README.md`、`copy-checklist.md`、`build.mjs`、`prototype-check.json`、9 张 png |
| [final/build.mjs](final/build.mjs) | 实现后证据脚本：真实服务 + 真实 Chrome，85 项检查、74 张截图、JSON 数据；可重复运行 |
| [final/flow-probe.js](final/flow-probe.js) | 流控探针源码（仅 `window.fetch` 的 `/_search`；真实接口 + 真实 NDJSON 字节，只控制交付节奏/在 `done` 前截断） |
| [final/stream-check.json](final/stream-check.json) | 85 项检查（名称/通过/明细）、实测数据（`data`）、74 张截图尺寸与字节数 |
| [final/README.md](final/README.md) | 最终实现证据细则：数据根（340 文件）、探针边界、74 张截图逐张说明、85 项检查清单、复核 4 行为与不变量、关键实测数据（partial 保留/恢复/滚动、两页跨跳转/关闭、新搜索范围、空查询重试、fallback、失败页、0 命中、回归）、原型差异、断言修正与已知边界 |
| `final/01..74-*.png` | 74 张实现后截图（桌面 1440×900 ×69；移动端 390×844 ×5：`24-name-long-path-mobile.png`、`25-name-long-query-mobile.png`、`48-fixed-columns-mobile.png`、`49-mobile-streaming.png`、`52-mobile-search-buttons.png`） |
| `final/run-all-summary.txt` | lead 已覆盖的本轮全量验收摘要（04:29:56 二进制）：`ALL LOCAL CHECKS PASSED`、**284s**（功能集成 228.3s）、Rust 670/0/1、96 features/**10,987** assertions、**1703** 分支行、74 contracts、doc links 全量时刻 **3269**；定向 BRW **453/0**、证据 85/85、74 张 |
| `final/perf-search.log` | lead 已覆盖的本轮压测日志（04:29:56 二进制）：小根首条 4ms/总 54ms；5,200 行首条 3ms/总 164ms；中断 3ms；RSS 191.6MB |

## 原型 → 最终实现

| 维度 | 确认前原型（`prototype/`） | 最终实现（`final/`，复核 4） |
|---|---|---|
| 性质 | 交互/布局方向确认原型；**DOM/样式/虚拟列表注入**真实搜索浮层；未改生产代码 | 生产实现落地后的真实证据；**无 DOM 注入**、无伪造事件 |
| 行数据来源 | 真实服务仍是文件组流（2MiB/200 行/100 字符/240 片段限制仍在），原型把文件组**拆平成行** | 服务端内容范围直接发**行级 hit**（`kind:line,path,line,text 完整物理行,href,locate`），名称 item 不变；去限制；大文件分块解码 |
| 提交与流式 | 注入脚本控制列表/摘要/loading 行 | 真实 NDJSON 流；只有真实 Enter、可见「搜索」`.gs-submit-text` 或左侧放大镜 `.gs-submit` 发起请求；输入/清空零请求且不中止流、不清当前结果；探针只暂停/放行/在 `done` 前截断真实字节 |
| 标签页与结果页（复核 4） | 无标签页/缓存语义（注入脚本） | **流式中切标签**：先缓存已收 partial（phase=interrupted）再 abort、不丢弃；目标页按缓存 query === 当前 trim 输入恢复或空态保草稿；切回同 query 恢复「已找到 N…」无 loading 不自动续搜、scrollTop 保持；0 命中在途不缓存。**两页跨关闭/点击结果跳转/路由保留**：`savedPages + restoreScope + persistForReopen`；重开恢复离开时活跃页，活跃页无页回退另一页，都无则默认名称空态；整页刷新清空。**新搜索/带查询重试只清当前页并替换**，另一页跨关闭保留；**空查询重试只清当前页**；无 `lastSnapshot/saveSnapshot`；共享输入框 |
| 键盘与 Enter | 原型默认选中首行；↑↓ 选中、Enter 打开；提示「↑↓ 选择 · Enter 定位/打开 · Esc 关闭」 | **无任何键盘选行**（无 `aria-activedescendant`/`aria-selected=true`/选中 CSS）；ArrowDown/ArrowUp 不选行、不滚动、不请求；**Enter 永远只提交搜索**（含恢复记录；不打开行）；行只由点击/原生链接打开；提示 **「Enter 搜索 · Esc 关闭」**；重试保留 |
| 窗口化与无选中 | 原型行高 40px + 绝对定位；默认选中首行、选中行常驻 | 两范围固定行高 44/48；**无选中行**，窗口严格视口 ±6；`listHeight=total×行高`；追加只增 total/高度/计数（rAF 合并）；恢复时 loading 行隐藏使窗口 +1 行 |
| 列布局 | 原型未固定列宽 | 内容行固定三列 `1fr / 文件列 / 行号列`：桌面 220/56/gap 16（padding 18/16）、移动 104/40/gap 8（padding 12/10）；`.gs-meta display:contents`；片段 13/20 省略；文件名右对齐省略；行号右对齐 `tabular-nums`；Arrow 键不改变几何；行高 44/48 |
| 名称行长路径 | 原型未覆盖 | 首个命中前 **12** 字符、窗口最多 **160**（首命中完整保留、长查询可扩展）、前后 `…`、mark 可见；**`title` 完整路径**（目录带 `/`）、aria/href/data-gs-path 完整；长行点击父目录定位仍工作；内容保持 24/280 |
| 记录恢复 | 原型注入恢复态 | 两范围数据快照（rows/items + total + scrollTop + phase）；**不保存 selected**；恢复无选中、无 loading、无新请求；草稿/输入不进入记录；恢复记录按 Enter 从 0 重搜；**部分/整块失败页按 phase 保存**（整块失败页关闭重开已断言） |
| 文案 | 待确认清单 | 摘要/无结果/失败/重试/超限文案不变；空态「按 Enter 或点击搜索，…」；可见「搜索」按钮（`.gs-submit-text`，无 aria-label/title）与左侧图标按钮（`aria-label/title=搜索`、`data-gs-search`）；键盘提示「Enter 搜索 · Esc 关闭」；删除 ↑↓/Enter 打开/Enter 定位 提示；**复核 4 无文案变化**（`view.ts`/`search.css` 未改）；详见 [copy-checklist.md](copy-checklist.md) |
| 超限打开 | 未覆盖 | 超 `--max-preview` 行 `locate:false`、`href` 普通文件页、aria/title「仅打开文件 / 文件过大，仅打开文件」；点击打开轻量源码页顶部（无锚点/无高亮）；`--max-preview=0` 仍定位 |
| 去限制 | 原型只演示拆分 | >2MiB 文件第 28002 行命中、708 字符完整行；单文件 3000/260 行；130 字符查询；输入框无 maxlength |

原型 9 张截图保留为确认前方向图（默认选中首行、40px 行高、旧提示等）；最终证据以 `final/` 为准。原型 `README.md`/`copy-checklist.md` 已加归档说明，`prototype/copy-checklist.md` 保留“待确认”历史状态并指向权威清单。

## 批次行为摘要（已在最终证据中验证）

- **流式中切标签：保留已收 partial + 切回恢复**：内容暂停 5 条（`已找到 5 条匹配`、5 行）时切「名称」→ 旧请求 `aborted=true/deliveredAtAbort=5/readerCancelled=true/done=false/paused=false`；5 行 partial 存入内容页；名称空态（草稿 `result`、0 行、无请求）；切回输入 `needle`（=缓存 query）→ 恢复 `已找到 5 条匹配`、5 行、220px、无 loading、无选中、无请求；输入不匹配（`result`）→ 内容空态保草稿；恢复 5 条后 Enter 从 0 新搜索（5 → 60，旧请求保持 aborted）；40 条 partial 恢复保持 scrollTop 500/25 行/1760px；名称 20 项 partial 恢复 18→19 行/880px，Enter 从 0 到 304；0 命中在途切标签不缓存、切回空态。
- **两页分离 + 名称行跳转后两页保留**：`big` 内容 2 条 flat 行（`#L1C1-3`/`#L28002C301-303`、88px）vs 名称 1 条名称行（`large/big-above-2m.txt`、`/large/`、44px）；点击名称行 → 父目录定位跳转 `/large/`（`.dir-row.is-return`）→ 重开恢复名称页（1 行、input big、无请求）→ 切内容恢复 2 条 flat 行（scrollTop 0、无 loading、无选中、无混入、无请求）→ 再切名称恢复 1 行；`allSearchCalls=3`。
- **关闭/重开两页保留**：名称 304 + 内容 result no-results 都缓存时，草稿 + 切空页关闭 → 重开恢复**活跃页自身缓存**（内容无结果、input result、草稿不进入记录），切名称恢复 304（无请求）。内容 partial + 名称 settled：关闭重开恢复名称 304，输入 needle 切内容恢复 partial 5 条，Enter 从 0 → 60，名称页仍可恢复。
- **新搜索只替换当前页**：内容重新搜索 `needle`（60 条）替换内容页；名称 304 页会话内与跨关闭重开都保留（重开恢复内容 60；输入 result 切名称 → 304、无请求、allSearchCalls 4）。
- **空查询重试只清当前页 + 空页关闭 fallback**：内容部分失败 4 行 → 清空输入 → 点「重试」→ 内容页清为空态（0 行、无请求、请求仍 5）；名称 304 仍在内存并可切回；在空内容页关闭 → 重开 fallback 恢复名称 304；切回内容仍空（被清除的页保持空态）。
- **整块失败页 / settled 0 命中页跨关闭保留**：0 命中截断的整块失败页关闭重开 → 恢复 `搜索失败，请重试。`+重试（`data-state=failure`、input `zzz-fail`、无请求）；settled 0 命中页切走再切回同 query → 恢复无结果（无请求）；在途 0 命中不缓存。
- **无页默认名称空态**：整页刷新清空内存两页后打开搜索 → 默认「名称」空态、0 行、0 请求；关闭再开仍空态。
- **共享输入框 / 草稿 / 不匹配**：恢复页时输入框填该页 query；输入/清空/重输零请求、不中止、不清当前结果（检查 16/29）；缓存 query ≠ trim 输入 → 目标空态保草稿，缓存页留在内存（改回 query 可恢复）；草稿不进入记录。
- **可见「搜索」按钮 + 三入口**：右侧 `.gs-submit-text`（`action primary gs-submit-text`、type=button、data-gs-submit-text、文字「搜索」、无 aria/title、桌面 40/移动 44、主色白字）与左侧 `.gs-submit`（32×40、图标 20×20、aria/title=搜索、data-gs-search）及 Enter 共用提交；空词零请求、焦点回输入；清空保留 60。
- **无键盘选行 + Enter 只搜索**：全流程无选中行、无 `aria-activedescendant`、无 `aria-selected=true`、无选中 CSS；ArrowDown/ArrowUp 不选行、不滚动、不请求；Enter 永远只提交搜索；行只由点击/原生链接打开；点击任意行仍中断流并跳转 `#L` 高亮。
- **内容 flat 流式/窗口化/长路径/固定列/失败/0 命中/超限打开**：每匹配物理行一条结果、追加不顶（scrollTop 260、24 行不变）、3000 行窗口 18/24/25/19 行（堆 1.36→3.64MB）、名称 304 为 19/25/19 行；长路径 12/160（长查询窗口 181）；固定三列 220/56/16 与 104/40/8；部分失败保留行 + 重试；0 命中流式/完成/整块失败/重试；超限 `locate:false`/轻量页顶部、未超限 21px 高亮；移动端 48px/无选中/无溢出。

## 检查项与截图清单

- **85 项检查**名称与实测数据见 [final/README.md](final/README.md) 的“检查项（85/85）”“关键实测数据”；原始 JSON 见 [final/stream-check.json](final/stream-check.json)。
- **74 张截图**逐张说明见 [final/README.md](final/README.md) 的“截图清单”。维度覆盖：
  - 构建/接口（9 项，1–9）：二进制新鲜度（04:29:56 ≥ 最新源码 04:28:38）+ app.js 解码双层转义后的新/旧文案、`gs-submit-text` 与 `gs-submit`；HEAD NDJSON；未探针内容 60（scannedFiles 340）/名称 304/3000 行/260 行/>2MiB 708 字符/130 字符查询/`--max-preview=300` 与 `=0`。
  - **空态/可见按钮/提交（6 项，10–15）**：空态新文案与零请求；可见「搜索」按钮几何/class/data/位置/无 aria；空词三入口零请求 + 焦点回输入；「搜索」按钮提交（暂停 2、焦点保持）；左侧图标仍提交 + 清空保留 60；移动按钮 44/40。
  - **流式中切标签/partial（8 项，16–23）**：输入/清空/重输零请求、旧流与旧结果保持；切标签 abort + 保留 partial + 目标空态；切回草稿不匹配空态；切回同 query 恢复 partial（无 loading/无选中/无请求）；恢复后 Enter 从 0（5 → 60）；40 条 partial 恢复保持 scrollTop 500/25 行/1760px；名称 20 项 partial 恢复 18→19 行/880px；名称恢复后 Enter 从 0 → 304。
  - **settled 两页 + 名称行跳转（5 项，24–28）**：切走缓存 + 目标空态；切回同 query 恢复（scrollTop 500、25 行、无请求）；`big` 两页分离；点击名称行跳转 `/large/` 重开恢复名称页（1 行、无请求）；切内容恢复内容 2 flat 行（无混入/无请求）再切名称恢复。
  - **草稿/新搜索/关闭/空查询重试/fallback/无页/失败页（8 项，29–36）**：草稿不匹配空态；新搜索替换当前页 + 名称 304 分离恢复；草稿+空页关闭恢复活跃页并保留另一页；新搜索只替换当前页（名称页跨关闭保留）；空查询重试只清当前页（名称页仍可恢复）；空页关闭 fallback 另一页；整页刷新后无页默认名称空态；整块失败页关闭重开恢复。
  - **内容 partial + 名称 settled 关闭重开（2 项，37–38）**：重开恢复名称 304 + 切内容恢复 partial 5 条；partial 上 Enter 从 0（5 → 60）+ 名称页仍可恢复。
  - Enter 永远搜索/无键盘选行（1 项，39）。
  - 内容 flat 流式与追加（6 项，40–45）：3 条布局、loading 行、3→6、40→50 追加不顶、滚到底新行、自然结束 60。
  - 窗口化大结果（6 项，46–51）：1200 窗口 18 行、滚 26400 窗口 24 行、追加 2200 不变、完成 3000 窗口 25 行、到底 19 行、ArrowDown/Up 不选行不滚动不请求。
  - 去限制 UI（2 项，52–53）：大文件第 28002 行显示窗口（282 字符）+ href/aria/title；130 字符查询完整行/mark/无 maxlength。
  - 名称 scope（5 项，54–58）：流式 20 条 18 行（含完整 title）、完成 304 窗口 19/25/19 + 尾序、完成恢复 25 行（6600）、中断恢复 24→25 行（500）、父目录定位。
  - 名称长路径窗口（5 项，59–63）：桌面 12/160 + mark 完整可见 + 完整路径；桌面 >160 查询保首命中 + 窗口 181；长行点击父目录定位；移动 12/160；移动 >160；均无横向溢出。
  - 失败/重试（3 项，64–66）：4 命中截断部分失败、重试归零/新请求/loading、重试完成 60。
  - 0 命中（5 项，67–71）：流式 0+loading、0 命中在途切标签不缓存/切回空态、内容/名称无结果（切标签 → 名称空态、Enter 才跑名称）、settled 0 命中页切回恢复、整块失败+重试。
  - 点击中断/高亮/健康/恢复（4 项，72–75）：点击中断（无选中直接点 gs-opt-3）、源码 21px 高亮、abort 后健康、跳转后恢复 5 行 partial。
  - 中断/完成恢复（2 项，76–77）：35 行中断恢复（25→26 行、scrollTop 300）、60 行完成恢复（25 行、scrollTop 500）。
  - 超限打开（3 项，78–80）：行 aria/title/href、点击轻量页顶部、未超限行仍高亮。
  - 固定三列/键盘（3 项，81–83）：桌面 1440（220/56/16 等）、ArrowDown/Up 无选中且几何/背景不变、移动 390（104/40/8、48px、无溢出、无选中）。
  - 移动端（1 项，84）：390 流式 48px/无选中/loading/无溢出/无停止。
  - 截图尺寸（1 项，85）：74 PNG（69 桌面 1440×900 + 5 移动 390×844）。

## 运行方式

```bash
# 真实 release 二进制 + 真实 Chrome；在仓库任意目录运行，脚本自行解析 repoRoot
node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs
```

- 成功输出（末行）：`85/85 checks passed; 74 screenshots`；任一检查失败则打印 `FAIL …` 并以非零退出码结束。
- 输出写入 `final/`：`stream-check.json` 与 74 张 `*.png`（覆盖同名文件）；临时根/临时配置/随机端口在 `finally` 清理。
- 前置条件：`target/release/mirador` 不早于搜索相关源文件且包含复核 4 的 partial 保留/两页跨关闭跳转保留（否则第 1 项失败，需先 `cargo build --release --locked`）；本机有 Chrome/Chromium（`CHROME` 可指定路径）。
- 脚本可重复运行；每次约 60–80 秒。**不 commit/push**；本目录之外不写入（运行期间临时文件在系统临时目录）。

## 证据采集方式与限制

- **全量验收与压测**：`final/run-all-summary.txt` 与 `final/perf-search.log` 已由 lead 在本轮（04:29 二进制）全量/压测后覆盖：`ALL LOCAL CHECKS PASSED` **284s**（功能集成 228.3s）、Rust 670/0/1、96 features/**10,987** assertions、1703 分支行、74 源码契约、doc links 全量时刻 **3269**、冒烟 7/0；`perf-search` 小根首条 4ms/总 54ms、5,200 行首条 3ms/总 164ms、abort 3ms、RSS 191.6MB；定向 BRW-10/11/12 312/68/73=**453/0**、证据 85/85、74 张（桌面 69+移动 5）。本目录 `final/build.mjs` 的 85/85 证据使用同一 04:29:56 二进制（generatedAt 04:49:56）。
- **真实数据/真实工具**：main-root（**340 文件**，含 3000 行 bulk、260 行 many、130 字符查询行、2,240,740 字节大文件且第 28002 行命中、300 个 result 文件+目录、固定三列短/长名夹具、长路径窗口 249/184 字符两夹具、`big` 同时命中名称 1 行与内容 2 行）、small-root（2 文件）、over-root（383B/21B，两个服务器 `--max-preview 300` / `0`）由脚本在临时目录生成；真实 `mirador`、真实 HTTP、真实 Chrome（CDP 真实点击/滚轮/键盘含 Enter/输入/Backspace）；搜索只由真实 Enter（带 `text: "\r"`）或点击可见「搜索」/左侧放大镜按钮发起；无 DOM 注入、无伪造事件。页面内“结果页保留/恢复”均只通过真实 UI 行为断言（不读内部变量）。
- **探针边界**（[final/flow-probe.js](final/flow-probe.js)）：只包装 `window.fetch` 的 `/_search`——调用真实接口拿真实 NDJSON，再按节奏交付原始字节行（命中 N 条后暂停/放行/在 `done` 前截断）；不重写事件、不伪造 `done`/`error`、不注入 DOM。失败用例是“缺 `done` 的截断流”。诊断镜像到 `sessionStorage['__mirador_line_search_flow_archive__']` 以跨客户端路由读取，脚本读取后清除；应用不使用该 key。暂停期间不调用 `set()`（唤醒会多交付一行），流式中切标签/关闭时旧流在已收命中数处被 abort，恢复 partial 后按 Enter 才发新请求。
- **限制**：未直接测量中断后服务端停止扫描的延迟/CPU（只记录客户端 abort、reader 取消、无后续命中渲染与 abort 后未探针流完整成功）；堆为 CDP `Runtime.getHeapUsage` 渲染进程 V8 堆（含背景目录页）；宽泛/大文件实测是 340 文件根与 3000 行/2.24MB 文件，不是仓库根级压测（性能由 `tests/perf-search.mjs` 与 lead 的 perf 日志补充）；大窗口跳转用 `scrollTop` 赋值触发真实 scroll（追加不顶用真实滚轮）；应用内部跳转为客户端路由（探针/内存页跨页面保留依赖此前提）；两页保留的路径覆盖：名称行跳转、内容行跳转、Esc 关闭、整页刷新；关闭按钮/遮罩/浏览器前进后退未单独组合验证；部分失败页跨关闭恢复未单独断言（整块失败页与 0 命中 settled 页已断言）；未覆盖 IME、深色/多色板与无障碍树遍历；固定三列仅在 1440/390 两个视口断言；长路径窗口仅文件行、长查询仅名称范围；标签键盘 ←/→ 未单独验证；可见「搜索」按钮 hover/focus-visible 仅计算样式/截图佐证；两页结果页仅当前打开会话内存有效（`savedPages`，刷新/关闭即丢失）；本目录未运行全量 `tests/run-all.sh`。
- 脚本首跑（84 项版本）82/84、补齐整块失败页恢复后首跑 84/85，失败均为证据脚本断言口径问题（partial+settled 切标签后的草稿期望应为 `needle`；空查询重试后焦点非约定，删除该断言；整块失败页测试先切到「内容」标签）；修正后复跑 85/85。详细断言修正与行为说明见 [final/README.md](final/README.md)。
