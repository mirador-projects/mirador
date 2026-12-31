# 证据：行级流式 + flat 窗口化 + 去限制 + 超限打开模式 + 用户反馈修复（2027-01-01）

本目录归档本批次（2027-01-01）的**确认前原型**与**实现后真实证据**：内容范围改为**每条匹配行一条结果**（左片段 / 右文件名+行号、无分组/无展开、计数「已找到 N 条匹配」→「找到 N 条匹配」）；内容与名称**两个范围都窗口化**（固定行高 44px / 移动 48px、无选中时只渲染视口 ±6 行、选中行始终保留、`listHeight=total×行高`、DOM 恒定）；两范围都改为**数据快照恢复**（不重搜）；**删除搜索侧限制**（2MiB、每文件 200 行、查询 100 字符、片段 240 字符）；**超过 `--max-preview` 的行 `locate:false`、`href` 为普通文件页、点击打开不定位（轻量页顶部/普通打开）**，并删除搜索里的旧文件组/展开/200 行提示与 `maxlength=100`。本轮另含**用户反馈修复**：命中不再自动选中、**Enter=搜索**（仅显式 ↑/↓ 选中后打开）、↑/↓ 才显式选中、恢复记录选中行仅显示、内容行**固定三列**（桌面 file 220 / line 56 / gap 16；移动 104 / 40 / 8；文件名右对齐省略、行号右对齐 tabular）。

**当前结果**：真实 release 二进制（`target/release/mirador`，2027-01-01 **02:15:51** 重建，含用户反馈修复；> 最新源码 `web/src/styles/search.css` 02:14:28、`web/src/global-search/index.ts` 02:14:25）+ 真实 Chrome，**53/53 checks passed；41 screenshots**（退出码 0；`stream-check.json` generatedAt 02:22:07 +08）。更新后的 53 项检查首跑即全部通过，**未发现真实缺陷**；上一轮 dry-run 的 10 个失败均为脚本断言问题（已修，详见 [final/README.md](final/README.md)）。本目录未改生产代码/测试/规范/报告。

## 目录结构

| 路径 | 内容 |
|---|---|
| [README.md](README.md) | 本文件：批次证据索引（原型 → 最终实现、行为摘要、清单、运行方式、采集方式与限制） |
| [copy-checklist.md](copy-checklist.md) | 确认后文案清单（新增/改写/删除/不变）+ 落地位置与证据；含超限打开模式文案与**本轮“无文案变化”说明** |
| [prototype/](prototype/README.md) | 确认前原型归档（从 `.logs/prototype/search-line-streaming/` 原样复制，**未含 `run.log`/临时帧**）：`README.md`、`copy-checklist.md`、`build.mjs`、`prototype-check.json`、9 张 png |
| [final/build.mjs](final/build.mjs) | 实现后证据脚本：真实服务 + 真实 Chrome，53 项检查、41 张截图、JSON 数据；可重复运行 |
| [final/flow-probe.js](final/flow-probe.js) | 流控探针源码（仅 `window.fetch` 的 `/_search`；真实接口 + 真实 NDJSON 字节，只控制交付节奏/在 `done` 前截断） |
| [final/stream-check.json](final/stream-check.json) | 53 项检查（名称/通过/明细）、实测数据（`data`）、41 张截图尺寸与字节数 |
| [final/README.md](final/README.md) | 最终实现证据细则：数据根、探针边界、41 张截图逐张说明、53 项检查清单、用户反馈修复说明、关键实测数据（行数/DOM/堆/滚动/时间/列宽/Enter 毫秒）、原型差异、断言修正与已知边界 |
| `final/01..41-*.png` | 41 张实现后截图（桌面 1440×900 ×39；移动端 390×844 ×2：`34-mobile-streaming.png`、`37-fixed-columns-mobile.png`）；含新增固定三列 35–37 与 Enter 语义 38–41 |
| `final/run-all-summary.txt` | lead 放入的本轮全量验收摘要：`ALL LOCAL CHECKS PASSED`、**276s**、Rust 670/0/1、96 features/**10,887** assertions、**1702** 分支行、源码契约 74、doc links 全量时刻 3201、最终 3201（报告/CHANGELOG/AGENTS/证据索引落地后复跑 check-doc-links）；release 构建未改变二进制（02:15:51） |
| `final/perf-search.log` | lead 放入的本轮最终压测日志（5,200 文件全量流、>2MiB/260 行/长查询、abort 后健康、RSS 191.4MB 等）；数字见 [final/README.md](final/README.md) 的“全量验收与压测（lead 放入）” |

## 原型 → 最终实现

| 维度 | 确认前原型（`prototype/`） | 最终实现（`final/`） |
|---|---|---|
| 性质 | 交互/布局方向确认原型；**DOM/样式/虚拟列表注入**真实搜索浮层；未改生产代码 | 生产实现落地后的真实证据；**无 DOM 注入**、无伪造事件 |
| 行数据来源 | 真实服务仍是文件组流（2MiB/200 行/100 字符/240 片段限制仍在），原型把文件组**拆平成行**并模拟命中靠左重开窗 | 服务端内容范围直接发**行级 hit**（`kind:line,path,line,text 完整物理行,href,locate`）；逐行流式发；去限制；大文件分块解码 |
| 流式中间态 | 注入脚本控制列表/摘要/loading 行 | 真实 NDJSON 流；探针只调用真实接口并控制原始字节行交付节奏（暂停/放行/在 `done` 前截断） |
| 窗口化与默认选中 | 原型实现内容行窗口（固定行高 40px + 绝对定位）；**默认选中首行**、选中行常驻 | 内容与名称**两个范围**统一窗口化：固定行高 44/48px、**命中不自动选中**、无选中时只渲染视口 ±6 行（不再 +选中首行）、显式 ↑/↓ 选中后选中行始终保留/常驻、`listHeight=total×行高`、追加只增 total/高度/计数（rAF 合并）；ArrowUp 从无选中直接选末行；选中行常驻需先 ArrowDown/ArrowUp |
| 键盘与 Enter | 原型默认选中，Enter 打开选中行 | **Enter=搜索**：无显式 ↑/↓ 选中时（含防抖期间、完成/无选中、恢复记录仅显示历史选中行）Enter 立即搜索/重搜同查询同范围、不跳页；只有显式 ↑/↓ 后 Enter 才打开选中行（如 gs-opt-2 → `/a-01.txt#L2C1-6`）；新请求清空选中 |
| 列布局 | 原型为左片段 / 右文件名+行号，未固定列宽；行高 40 | **固定三列** `1fr / 文件列 / 行号列`：桌面 220/56/gap 16（padding 18/16）、移动 104/40/gap 8（padding 12/10）；`.gs-meta display:contents`；片段正文字体 13/20 省略；文件名右对齐省略（`title` 完整路径）；行号右对齐 `tabular-nums`（1/250/1000 完整）；长名截断；选中不改列宽几何；行高 44/48 不变 |
| 记录恢复 | 原型注入恢复态 | 两范围数据快照（rows/items + total + selected + scrollTop + phase）；恢复先设高度再设 scrollTop 再渲染；不重搜；中断摘要无 loading 行；部分失败保留行 + 底部失败行；恢复记录的历史选中行**仅显示**（可高亮/active），Enter 仍搜索 |
| 超限打开 | 未覆盖 | 超 `--max-preview` 行 `locate:false`、`href` 普通文件页（无 `?raw=1`/无 `#L`）、`aria-label`「打开 {path}（仅打开文件）」、`title`「{path}（文件过大，仅打开文件）」；点击打开轻量源码页顶部（无锚点/无高亮）；`--max-preview=0` 仍定位 |
| 去限制 | 原型只演示拆分 | >2MiB 文件第 28002 行命中、708 字符完整行；单文件 3000/260 行；130 字符查询；输入框无 maxlength |
| 文案 | 待确认清单 | 按 [copy-checklist.md](copy-checklist.md) 落地；删除展开/收起/仅显示前/文件头；名称范围文案不变；**用户反馈修复批次无文案变化**、键盘提示「↑↓ 选择 · Enter 打开/定位 · Esc 关闭」保留 |

原型 9 张截图保留为确认前方向图（内容窗口 40px 行高、默认选中首行、注入恢复/失败等）；最终证据以 `final/` 为准（44/48px 行高、无默认选中、固定三列、Enter=搜索）。原型 `README.md`/`copy-checklist.md` 已加归档说明，`prototype/copy-checklist.md` 保留“待确认”历史状态并指向权威清单。

## 批次行为摘要（已在最终证据中验证）

- **内容 flat 行流式**：每个匹配物理行一条结果（左片段 + `<mark>` 命中、右 `文件名 行号`、1px 分隔线、行高 44px/移动 48px、整行点击打开）；无文件头/分组/展开/收起/200 行提示；摘要「已找到 N 条匹配」随命中增长，底部固定 loading 行（spinner+「正在搜索…」）位于 `.gs-body` 之后、`.gs-foot` 之前；自然结束「找到 N 条匹配」、loading 行隐藏、无分页/旧文案；无整块 loading/无停止按钮。
- **无默认选中 + Enter=搜索**：命中/追加/完成/失败/重试/恢复（无历史选中）后 `selectedId=null`、`aria-activedescendant` 空、所有行 `aria-selected=false`；无选中时窗口严格为视口 ±6。**Enter 默认执行搜索**：防抖期间按 Enter 立即发起（输入→Enter 1.0ms、Enter→请求 1.4ms、仅 1 请求、无导航）；完成/无选中时 Enter 重搜同查询同范围（从 0：`已找到 0 条匹配`+loading → `找到 60 条匹配`，不跳页）；恢复记录按 Enter 也重搜、不打开历史选中行。只有显式 ↑/↓ 选中后 Enter 才打开该行（`gs-opt-2 → /a-01.txt#L2C1-6`，abort 流、浮层关闭、21px 范围高亮对齐）。
- **↑/↓ 显式选中与常驻**：从无选中 ArrowDown → 第 1 行、ArrowUp → 末行（gs-opt-3000，滚入视口）；选中行始终渲染在 DOM（窗外也保留：滚回 26400 时窗口 = 594..618 + 2999 共 26 行）；新请求清空选中；追加/完成场景无选中状态保持不变。
- **固定三列**：内容行 grid `1fr / 文件列 / 行号列` + 固定列间隙；桌面 220/56/16、移动 104/40/8；`.gs-meta display:contents`；片段 13px/20px 正文字体省略；文件名右对齐省略（长名截断、`title` 完整相对路径）、行号右对齐 `tabular-nums`（1/250/1000 均完整）；短名与长名、不同行号跨行三列左右边一致；ArrowDown 选中不改文件/行号/片段 rect 与 grid 轨；行高仍 44/48。
- **追加不顶**：滚动后追加新命中只增 total/列表高度/计数与摘要，已有渲染行、id、位置、选中与 `scrollTop` 不变；底部 loading 行 rect 不变；不自动滚底；向下滚才看到新行；选中行始终在 DOM（`.gs-body` 增高的 done/恢复场景窗口可能 +1 行，见 final/README）。
- **窗口化（内容+名称）**：无选中时只渲染视口 ±6 行；显式选中后加选中行；固定行高 44/48；`listHeight=total×行高`；行绝对定位 `top=index×行高`；滚动时窗口跟随；名称范围文件/目录行视觉/图标/高亮/aria-label/data-gs-path/父目录定位不变、无右侧列；3000 内容行仅 18–26 行 DOM（无选中时 18–25，选中常驻 26）、304 名称结果仅 19–26 行 DOM。
- **记录恢复**：最近一次搜索仅内存保留；内容与名称都存数据快照；重开恢复查询、范围、全部数据（窗口重建）、选中行（窗外仍渲染且 `aria-activedescendant` 指向它；历史选中仅显示）、`scrollTop`、焦点、阶段；中断记录「已找到 N 条匹配/个结果」无 loading 行；完成记录「找到 N 条匹配/个结果」；部分失败保留行 + 底部失败行；不自动重搜（无新 `_search` 请求）；Esc/关闭/遮罩/路由变化保存；点行中断/导航后重开恢复；恢复记录按 Enter 重搜而非打开。
- **失败与 0 命中**：流失败（缺 `done`）保留已收行 +「已找到 N 条匹配」+ 底部「搜索失败，请重试。」+「重试」；0 条整块失败；0 命中流式「已找到 0 条匹配」+ loading 行，完成后才无结果文案（内容/名称）；重试清空回 0、同查询同范围新请求、loading 行回归、完成后恢复。
- **点击中断 + 源码范围高亮**：真实点击行 → 浮层关闭、导航 `#L<n>C<a>-<b>`；探针记录 abort/reader 取消/无后续命中；源码页 21px 命中盒 + 21px 整行蓝带对齐行号锚点、滚到命中、页面含被点击行；abort 后未探针流仍完整成功。
- **去限制**：>2MiB 文件命中（行 28002）、708 字符完整行、单文件 3000/260 行、130 字符查询、输入框无 `maxlength`；展示窗口（首个命中前 24 字符起、约 280 字符、两端 `…`）仅显示层省略，完整行在数据与源码页可见。
- **超 --max-preview 打开模式**：`locate:false` + 普通文件页 href + 新 aria/title 文案；点击打开轻量源码页顶部（`data-source-lite=1`、提示、无锚点/无高亮、scrollTop 0）；未超限行仍 `#L` + 21px 范围高亮；`--max-preview=0` 视为不限制仍定位。
- **移动端 390**：行高 48、片段+文件名/行号、固定三列 104/40/8、无选中、底部 loading 行、无横向溢出（所有 scrollWidth=390）、无停止按钮。

## 检查项与截图清单

- **53 项检查**名称与实测数据见 [final/README.md](final/README.md) 的“检查项（53/53）”“关键实测数据”；原始 JSON 见 [final/stream-check.json](final/stream-check.json)。
- **41 张截图**逐张说明见 [final/README.md](final/README.md) 的“截图清单”。维度覆盖：
  - 构建/接口（9 项）：二进制新鲜度（02:15:51 ≥ 最新源码 02:14:28）+ 服务端 `app.js` 行级/flat/名称窗口/超限文案/无旧展开/无旧分页；HEAD NDJSON；未探针内容 60 行（scannedFiles 338）/名称 304 排名/3000 行/260 行/>2MiB 708 字符行/130 字符查询/`--max-preview=300` 与 `=0` 的 href+locate。
  - 内容 flat 流式与追加（6 项）：3 条布局（片段/mark/文件名+行号/分隔线/44px/无分组展开停止/无默认选中/固定三列）、底部 loading 行顺序与几何、3→6 增长无自动选中、40→50 追加不顶（scrollTop 260、24 行不变、高度/摘要增长、loading 不动）、滚到底看到新行+无选中、自然结束 60（无旧节点/无分页文案/不跳滚动）。
  - 窗口化大结果（7 项）：1200 流式窗口 18 行无选中、滚动 26400 窗口 24 行、追加 2200 窗口/scrollTop 不变、完成 3000 窗口 25 行、滚到底 19 行末行 gs-opt-3000、**ArrowUp 从无选中直接选末行**并滚入视口、**显式选中后滚回 26400 选中行常驻**（594..618+2999=26 行）；DOM/堆/时间实测。
  - 去限制 UI（2 项）：大文件第 28002 行显示窗口（282 字符、两侧省略号、mark）+ href/aria/title；130 字符查询完整行/mark/无 maxlength。
  - 名称 scope（5 项）：流式 20 条窗口 18 行无选中、完成 304 窗口 19/25/19 行+尾序、完成恢复（先无选中→ArrowDown 选 gs-opt-1；6600/26 行/无新请求）、中断恢复（30 条/500/选中窗外仍渲染/无 loading/无新请求，窗口 5..29+2=26 行）、父目录定位高亮。
  - 失败/重试（3 项）：4 命中截断部分失败（保留行无选中+错误图标+文案+重试）、重试归零/新请求/loading 行、重试完成 60（窗口 19 行无选中）。
  - 0 命中（3 项）：流式 0+loading、内容/名称无结果、整块失败+重试。
  - 点击中断/高亮/恢复/健康（7 项）：点击中断（先 ArrowDown×3 无选中→gs-opt-3；abort/reader/无后续）、源码 21px 范围高亮对齐、abort 后服务端健康、跳转后恢复 5 行选中/滚动、**恢复记录 Enter 重搜**（38）、35 行中断恢复（无默认选中→5×ArrowUp→gs-opt-31；窗口 27 行）、60 行完成恢复（无选中→ArrowDown→gs-opt-1；窗口 26 行）。
  - 超限打开（3 项）：行 aria/title/href、点击打开轻量页顶部不定位、未超限行仍范围高亮。
  - **Enter 语义（3 项）**：防抖期间 Enter 立即搜索（一次请求、无导航、无选中）、无显式选中时 Enter 重搜（新请求、从 0、无导航、选中空）、ArrowDown+Enter 打开选中行（`#L2C1-6`、abort、21px 高亮）。
  - **固定三列（3 项）**：桌面 1440（220/56/16、`.gs-meta display:contents`、13/20 片段、右对齐省略/行号 tabular、短/长名与行号 1/250/1000 对齐、长名截断 title 完整）、选中 gs-opt-1 不改几何、移动 390（104/40/8、48px、无横向溢出、长名截断、行号 fit、选中不改几何）。
  - 移动端（1 项）：390 流式行高 48/无选中/loading 行/无溢出/无停止。
  - 截图尺寸（1 项）：41 PNG（桌面 39×1440×900 + 移动 2×390×844：`34-mobile-streaming.png`、`37-fixed-columns-mobile.png`）。

## 运行方式

```bash
# 真实 release 二进制 + 真实 Chrome；在仓库任意目录运行，脚本自行解析 repoRoot
node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs
```

- 成功输出（末行）：`53/53 checks passed; 41 screenshots`；任一检查失败则打印 `FAIL …` 并以非零退出码结束。
- 输出写入 `final/`：`stream-check.json` 与 41 张 `*.png`（覆盖同名文件）；临时根/临时配置/随机端口在 `finally` 清理。
- 前置条件：`target/release/mirador` 不早于搜索相关源文件且包含行级/flat/名称窗口化前端与用户反馈修复（否则第 1 项失败，需先 `cargo build --release --locked`）；本机有 Chrome/Chromium（`CHROME` 可指定路径）。
- 脚本可重复运行；每次约数十秒。**不 commit/push**；本目录之外不写入（运行期间临时文件在系统临时目录）。

## 证据采集方式与限制

- **全量验收与压测**：lead 已放入本轮（02:15:51 二进制、74 项源码契约）`final/run-all-summary.txt`（`ALL LOCAL CHECKS PASSED` **276s**；Rust 670/0/1；96 features/**10,887** assertions；**1702** 分支行；74 源码契约；release 构建未改变二进制 mtime 02:15:51；doc links 最终 3201（全量时刻 3201））与 `final/perf-search.log`（小根首条 3ms/总 50ms、5,200 行首条 6ms/总 170ms、abort 后健康、RSS 191.4MB 等）；本目录 `final/build.mjs` 的 53/53 证据使用同一 02:15:51 二进制。完整摘要见 [final/README.md](final/README.md) 的“全量验收与压测（lead 放入）”。
- **真实数据/真实工具**：main-root（**338 文件**，含 3000 行 bulk、260 行 many、130 字符查询行、2,240,740 字节大文件且第 28002 行命中、300 个 result 文件+目录、固定三列短名/长名夹具）、small-root（2 文件）、over-root（383B/21B，两个服务器 `--max-preview 300` / `0`）由脚本在临时目录生成；真实 `mirador`、真实 HTTP、真实 Chrome（CDP 真实点击/滚轮/键盘含 Enter/输入）；无 DOM 注入、无伪造事件。未探针 API 数据由 Node 直接读真实 NDJSON。
- **探针边界**（[final/flow-probe.js](final/flow-probe.js)）：只包装 `window.fetch` 的 `/_search`——调用真实接口拿真实 NDJSON，再按节奏交付原始字节行（命中 N 条后暂停/放行/在 `done` 前截断）；不重写事件、不伪造 `done`/`error`、不注入 DOM。失败用例是“缺 `done` 的截断流”。诊断镜像到 `sessionStorage['__mirador_line_search_flow_archive__']` 以跨客户端路由读取，脚本读取后清除；应用不使用该 key。rAF 合并与无默认选中下，等待以摘要/行/aria 可观测状态 + double-rAF 为准。
- **限制**：未直接测量中断后服务端停止扫描的延迟/CPU（只记录客户端 abort、reader 取消、无后续命中渲染与 abort 后未探针流完整成功）；堆为 CDP `Runtime.getHeapUsage` 渲染进程 V8 堆（含背景目录页）；宽泛/大文件实测是 338 文件根与 3000 行/2.24MB 文件，不是仓库根级压测（性能由 `tests/perf-search.mjs` 与 lead 的 perf 日志补充）；大窗口跳转用 `scrollTop` 赋值触发真实 scroll（追加不顶用真实滚轮）；应用内部跳转为客户端路由（探针/内存记录跨页面保留依赖此前提）；未覆盖 IME、深色/多色板与无障碍树遍历；固定三列仅在 1440/390 两个视口断言；Enter 防抖仅在内容范围验证；本目录未运行全量 `tests/run-all.sh`（全量摘要由 lead 放进 `final/run-all-summary.txt`）。
- 更新后的 53 项检查首跑即 53/53；上一轮 dry-run 的失败与修正、行为说明（loading 行隐藏使 body 变高 → 窗口 +1 行/贴底 scrollTop 夹取；`dir-return` 消费后为 null；`app.js` 中「收起」来自 TOC；背景目录页 DOM 计数）详见 [final/README.md](final/README.md)。
