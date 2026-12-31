# 证据：行级流式 + flat 窗口化 + 去限制 + 超限打开模式（2027-01-01）

本目录归档本批次（2027-01-01）的**确认前原型**与**实现后真实证据**：内容范围改为**每条匹配行一条结果**（左片段 / 右文件名+行号、无分组/无展开、计数「已找到 N 条匹配」→「找到 N 条匹配」）；内容与名称**两个范围都窗口化**（固定行高 44px / 移动 48px、只渲染视口 ±6 行 + 选中行、`listHeight=total×行高`、DOM 恒定）；两范围都改为**数据快照恢复**（不重搜）；**删除搜索侧限制**（2MiB、每文件 200 行、查询 100 字符、片段 240 字符）；**超过 `--max-preview` 的行 `locate:false`、`href` 为普通文件页、点击打开不定位（轻量页顶部/普通打开）**，并删除搜索里的旧文件组/展开/200 行提示与 `maxlength=100`。

**当前结果**：真实 release 二进制（`target/release/mirador`，2027-01-01 **01:51:39** 重建，含 done/failed/恢复显隐底部行后立即 `renderWindow` 的窗口同步小修；> 最新源码 `view.ts` 01:50:23）+ 真实 Chrome，**45/45 checks passed；34 screenshots**（退出码 0；`stream-check.json` generatedAt 01:52:17 +08）。首轮 dry-run 的 10 个失败均为脚本断言问题（已修，详见 [final/README.md](final/README.md)）；本批最终实现**未发现真实缺陷**。本目录未改生产代码/测试/规范/报告。

## 目录结构

| 路径 | 内容 |
|---|---|
| [README.md](README.md) | 本文件：批次证据索引（原型 → 最终实现、行为摘要、清单、运行方式、采集方式与限制） |
| [copy-checklist.md](copy-checklist.md) | 确认后文案清单（新增/改写/删除/不变）+ 落地位置与证据；含超限打开模式文案 |
| [prototype/](prototype/README.md) | 确认前原型归档（从 `.logs/prototype/search-line-streaming/` 原样复制，**未含 `run.log`/临时帧**）：`README.md`、`copy-checklist.md`、`build.mjs`、`prototype-check.json`、9 张 png |
| [final/build.mjs](final/build.mjs) | 实现后证据脚本：真实服务 + 真实 Chrome，45 项检查、34 张截图、JSON 数据；可重复运行 |
| [final/flow-probe.js](final/flow-probe.js) | 流控探针源码（仅 `window.fetch` 的 `/_search`；真实接口 + 真实 NDJSON 字节，只控制交付节奏/在 `done` 前截断） |
| [final/stream-check.json](final/stream-check.json) | 45 项检查（名称/通过/明细）、实测数据（`data`）、34 张截图尺寸与字节数 |
| [final/README.md](final/README.md) | 最终实现证据细则：数据根、探针边界、34 张截图逐张说明、45 项检查清单、关键实测数据（行数/DOM/堆/滚动/时间）、原型差异、断言修正与已知边界 |
| `final/01..34-*.png` | 34 张实现后截图（桌面 1440×900 ×33；移动端 390×844 ×1：`34-mobile-streaming.png`） |
| `final/run-all-summary.txt` | lead 放入的全量验收摘要（`ALL LOCAL CHECKS PASSED`、274s、Rust 670/0/1、96 features/10867 assertions、源码契约 72、doc links 3258；release 构建未改变二进制 01:51:39） |
| `final/perf-search.log` | lead 放入的压测日志（5,200 文件全量流、>2MiB/260 行/长查询、abort 后健康、RSS 191.7MB 等） |

## 原型 → 最终实现

| 维度 | 确认前原型（`prototype/`） | 最终实现（`final/`） |
|---|---|---|
| 性质 | 交互/布局方向确认原型；**DOM/样式/虚拟列表注入**真实搜索浮层；未改生产代码 | 生产实现落地后的真实证据；**无 DOM 注入**、无伪造事件 |
| 行数据来源 | 真实服务仍是文件组流（2MiB/200 行/100 字符/240 片段限制仍在），原型把文件组**拆平成行**并模拟命中靠左重开窗 | 服务端内容范围直接发**行级 hit**（`kind:line,path,line,text 完整物理行,href,locate`）；逐行流式发；去限制；大文件分块解码 |
| 流式中间态 | 注入脚本控制列表/摘要/loading 行 | 真实 NDJSON 流；探针只调用真实接口并控制原始字节行交付节奏（暂停/放行/在 `done` 前截断） |
| 窗口化 | 原型实现内容行窗口（固定行高 40px + 绝对定位） | 内容与名称**两个范围**统一窗口化：固定行高 44/48px、视口 ±6 + 选中行、`listHeight=total×行高`、选中行常驻、↑↓ 滚动可见/回绕、追加只增 total/高度/计数（rAF 合并） |
| 记录恢复 | 原型注入恢复态 | 两范围数据快照（rows/items + total + selected + scrollTop + phase）；恢复先设高度再设 scrollTop 再渲染；不重搜；中断摘要无 loading 行；部分失败保留行 + 底部失败行 |
| 超限打开 | 未覆盖 | 超 `--max-preview` 行 `locate:false`、`href` 普通文件页（无 `?raw=1`/无 `#L`）、`aria-label`「打开 {path}（仅打开文件）」、`title`「{path}（文件过大，仅打开文件）」；点击打开轻量源码页顶部（无锚点/无高亮）；`--max-preview=0` 仍定位 |
| 去限制 | 原型只演示拆分 | >2MiB 文件第 28002 行命中、708 字符完整行；单文件 3000/260 行；130 字符查询；输入框无 maxlength |
| 文案 | 待确认清单 | 按 [copy-checklist.md](copy-checklist.md) 落地；删除展开/收起/仅显示前/文件头；名称范围文案不变 |

原型 9 张截图保留为确认前方向图（内容窗口 40px 行高、注入恢复/失败等）；最终证据以 `final/` 为准。原型 `README.md`/`copy-checklist.md` 已加归档说明，`prototype/copy-checklist.md` 保留“待确认”历史状态并指向权威清单。

## 批次行为摘要（已在最终证据中验证）

- **内容 flat 行流式**：每个匹配物理行一条结果（左片段 + `<mark>` 命中、右 `文件名 行号`、1px 分隔线、行高 44px/移动 48px、整行点击打开）；无文件头/分组/展开/收起/200 行提示；摘要「已找到 N 条匹配」随命中增长，底部固定 loading 行（spinner+「正在搜索…」）位于 `.gs-body` 之后、`.gs-foot` 之前；自然结束「找到 N 条匹配」、loading 行隐藏、无分页/旧文案；无整块 loading/无停止按钮。
- **追加不顶**：滚动后追加新命中只增 total/列表高度/计数与摘要，已有渲染行、id、位置、选中与 `scrollTop` 不变；底部 loading 行 rect 不变；不自动滚底；向下滚才看到新行；选中行始终在 DOM（`.gs-body` 增高的 done/恢复场景窗口可能 +1 行，见 final/README）。
- **窗口化（内容+名称）**：只渲染视口 ±6 行 + 选中行；固定行高 44/48；`listHeight=total×行高`；行绝对定位 `top=index×行高`；滚动时窗口跟随；键盘 ↑↓ 选中并滚动可见、Enter 打开选中行；ArrowUp 从行 0 回绕到末行；名称范围文件/目录行视觉/图标/高亮/aria-label/data-gs-path/父目录定位不变、无右侧列；3000 内容行仅 18–26 行 DOM、304 名称结果仅 19–26 行 DOM。
- **记录恢复**：最近一次搜索仅内存保留；内容与名称都存数据快照；重开恢复查询、范围、全部数据（窗口重建）、选中行（窗外仍渲染且 `aria-activedescendant` 指向它）、`scrollTop`、焦点、阶段；中断记录「已找到 N 条匹配/个结果」无 loading 行；完成记录「找到 N 条匹配/个结果」；部分失败保留行 + 底部失败行；不自动重搜（无新 `_search` 请求）；Esc/关闭/遮罩/路由变化保存；点行中断/导航后重开恢复。
- **失败与 0 命中**：流失败（缺 `done`）保留已收行 +「已找到 N 条匹配」+ 底部「搜索失败，请重试。」+「重试」；0 条整块失败；0 命中流式「已找到 0 条匹配」+ loading 行，完成后才无结果文案（内容/名称）；重试清空回 0、同查询同范围新请求、loading 行回归、完成后恢复。
- **点击中断 + 源码范围高亮**：真实点击行 → 浮层关闭、导航 `#L<n>C<a>-<b>`；探针记录 abort/reader 取消/无后续命中；源码页 21px 命中盒 + 21px 整行蓝带对齐行号锚点、滚到命中、页面含被点击行；abort 后未探针流仍完整成功。
- **去限制**：>2MiB 文件命中（行 28002）、708 字符完整行、单文件 3000/260 行、130 字符查询、输入框无 `maxlength`；展示窗口（首个命中前 24 字符起、约 280 字符、两端 `…`）仅显示层省略，完整行在数据与源码页可见。
- **超 --max-preview 打开模式**：`locate:false` + 普通文件页 href + 新 aria/title 文案；点击打开轻量源码页顶部（`data-source-lite=1`、提示、无锚点/无高亮、scrollTop 0）；未超限行仍 `#L` + 21px 范围高亮；`--max-preview=0` 视为不限制仍定位。
- **移动端 390**：行高 48、片段+文件名/行号、底部 loading 行、无横向溢出（所有 scrollWidth=390）、无停止按钮。

## 检查项与截图清单

- 45 项检查名称与实测数据见 [final/README.md](final/README.md) 的“检查项（45/45）”“关键实测数据”；原始 JSON 见 [final/stream-check.json](final/stream-check.json)。
- 34 张截图逐张说明见 [final/README.md](final/README.md) 的“截图清单”。维度覆盖：
  - 构建/接口（9 项）：二进制新鲜度 + 服务端 `app.js` 行级/flat/名称窗口/超限文案/无旧展开/无旧分页；HEAD NDJSON；未探针内容 60 行/名称 304 排名/3000 行/260 行/>2MiB 708 字符行/130 字符查询/`--max-preview=300` 与 `=0` 的 href+locate。
  - 内容 flat 流式与追加（6 项）：3 条布局（片段/mark/文件名+行号/分隔线/44px/无分组展开停止/首行选中/locating 文案）、底部 loading 行顺序与几何、3→6 增长、40→50 追加不顶（scrollTop 260、24 行不变、高度/摘要增长、loading 不动）、滚到底看到新行+选中行常驻、自然结束 60（无旧节点/无分页文案/不跳滚动）。
  - 窗口化大结果（6 项）：1200 流式窗口 18 行、滚动到 26400 窗口 25 行、追加到 2200 窗口/scrollTop 不变、完成 3000 窗口 26 行、滚到底 20 行末行 gs-opt-3000、ArrowUp 回绕末行并滚入视口；DOM/堆/时间实测。
  - 去限制 UI（2 项）：大文件第 28002 行显示窗口（282 字符、两侧省略号、mark）+ href/aria/title；130 字符查询完整行/mark/无 maxlength。
  - 名称 scope（5 项）：流式 20 条窗口 18 行（文件夹在前、视觉不变、无右侧列、loading 行）、完成 304 窗口 19/26/20 行+尾序、完成恢复（6600/26 行/无新请求）、中断恢复（30 条/500/选中窗外仍渲染/无 loading/无新请求）、父目录定位高亮。
  - 失败/重试（3 项）：4 命中截断部分失败（保留行+错误图标+文案+重试）、重试归零/新请求/loading 行、重试完成 60。
  - 0 命中（3 项）：流式 0+loading、内容/名称无结果、整块失败+重试。
  - 点击中断/高亮/恢复/健康（5 项）：点击中断（abort/reader/无后续）、源码 21px 范围高亮对齐、abort 后服务端健康、跳转后恢复 5 行选中/滚动、35 行中断恢复（scroll 300/选中窗外）、60 行完成恢复（scroll 500）。
  - 超限打开（3 项）：行 aria/title/href、点击打开轻量页顶部不定位、未超限行仍范围高亮。
  - 移动端（1 项）：390 流式行高 48/loading 行/无溢出/无停止。
  - 截图尺寸（1 项）：34 PNG（桌面 33×1440×900 + 移动 1×390×844）。

## 运行方式

```bash
# 真实 release 二进制 + 真实 Chrome；在仓库任意目录运行，脚本自行解析 repoRoot
node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs
```

- 成功输出（末行）：`45/45 checks passed; 34 screenshots`；任一检查失败则打印 `FAIL …` 并以非零退出码结束。
- 输出写入 `final/`：`stream-check.json` 与 34 张 `*.png`（覆盖同名文件）；临时根/临时配置/随机端口在 `finally` 清理。
- 前置条件：`target/release/mirador` 不早于搜索相关源文件且包含行级/flat/名称窗口化前端（否则第 1 项失败，需先 `cargo build --release --locked`）；本机有 Chrome/Chromium（`CHROME` 可指定路径）。
- 脚本可重复运行；每次约数十秒。**不 commit/push**；本目录之外不写入（运行期间临时文件在系统临时目录）。

## 证据采集方式与限制

- **全量验收与压测**：lead 已放入 `final/run-all-summary.txt`（`ALL LOCAL CHECKS PASSED`、274s；release 构建未改变二进制 mtime 01:51:39）与 `final/perf-search.log`（5,200 文件全量流、>2MiB/晚于 2MiB/260 行/长查询、abort 后健康、RSS 191.7MB）；本目录 `final/build.mjs` 的 45/45 证据使用同一 01:51:39 二进制。
- **真实数据/真实工具**：main-root（336 文件，含 3000 行 bulk、260 行 many、130 字符查询行、2,240,740 字节大文件且第 28002 行命中、300 个 result 文件+目录）、small-root（2 文件）、over-root（383B/21B，两个服务器 `--max-preview 300` / `0`）由脚本在临时目录生成；真实 `mirador`、真实 HTTP、真实 Chrome（CDP 真实点击/滚轮/键盘/输入）；无 DOM 注入、无伪造事件。未探针 API 数据由 Node 直接读真实 NDJSON。
- **探针边界**（[final/flow-probe.js](final/flow-probe.js)）：只包装 `window.fetch` 的 `/_search`——调用真实接口拿真实 NDJSON，再按节奏交付原始字节行（命中 N 条后暂停/放行/在 `done` 前截断）；不重写事件、不伪造 `done`/`error`、不注入 DOM。失败用例是“缺 `done` 的截断流”。诊断镜像到 `sessionStorage['__mirador_line_search_flow_archive__']` 以跨客户端路由读取，脚本读取后清除；应用不使用该 key。rAF 合并下等待以摘要/行/aria 可观测状态 + double-rAF 为准。
- **限制**：未直接测量中断后服务端停止扫描的延迟/CPU（只记录客户端 abort、reader 取消、无后续命中渲染与 abort 后未探针流完整成功）；堆为 CDP `Runtime.getHeapUsage` 渲染进程 V8 堆（含背景目录页）；宽泛/大文件实测是 336 文件根与 3000 行/2.24MB 文件，不是仓库根级压测（性能由 `tests/perf-search.mjs` 与 lead 的 perf 日志补充）；大窗口跳转用 `scrollTop` 赋值触发真实 scroll（追加不顶用真实滚轮）；应用内部跳转为客户端路由（探针/内存记录跨页面保留依赖此前提）；未覆盖 IME、深色/多色板与无障碍树遍历；本目录未运行全量 `tests/run-all.sh`（全量摘要由 lead 放进 `final/run-all-summary.txt`）。
- 首轮 dry-run 的失败与修正、行为说明（loading 行隐藏使 body 变高 → 窗口 +1 行/贴底 scrollTop 夹取；`dir-return` 消费后为 null；`app.js` 中「收起」来自 TOC；背景目录页 DOM 计数）详见 [final/README.md](final/README.md)。
