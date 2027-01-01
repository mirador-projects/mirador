# 搜索命中精确跳转 + 范围切换稳定性 — 2027-01-01

> 上一批（搜索双范围，BRW-12，`f3e1990`）见 [`2026-12-31-global-search-scopes.md`](2026-12-31-global-search-scopes.md)。本批按用户反馈做两件事：**统一命中范围模型**（所有内容命中带行内位置，源码页定位到命中、短行/长行同一形式）与**切换范围闪动修复**（标签鼠标按下不抢焦点 + 加载态保持面板高度）。两项原型均经用户确认；用户明确选择“统一模型”而非“只修超长行”的保守版。

## 1. 反馈与决策

1. 用户报告：点 `名称`/`内容` 时输入框“闪一下”。实测两根因：鼠标按下标签时焦点移出输入框（焦点环消失、松手回来）；切换时加载态把弹窗从 780px 塌到 223px。原型确认后修复：标签 `mousedown` 阻止默认聚焦；`startRequest` 记录切换前弹窗高度、加载态给结果区临时 `min-height`，settled 状态清除。
2. 用户报告：内容搜索命中 391 KB 的压缩 CSS 后，源码页看起来“全文都匹配、没有行”。复现：`.logs/triage/export/artifacts/long-offline.css` 第 4 行 223,279 字符（整份应用 CSS 压缩成一行），源码页 `#L4` 整行高亮折行后高 33,075px。定因：搜索命中判定正常，是“只传行号 + 整行高亮”在压缩单行上的边界；软换行（#233）本身是避免 Chromium 布局宽度上限导致“画不出来”，应保留。
3. 方案比较：先做“保留软换行、超长行带命中位置/局部高亮”原型；用户追问是否只能靠虚拟化后，确认虚拟化解决规模而非定位语义，选择**统一命中范围模型**：所有内容行链接带 `#L<n>C<start>-<end>`，源码页统一「240 字符蓝带 + 命中黄底 + 滚到命中」；短行即整行蓝 + 命中黄；直接 `#L<n>` 在折行 >2 视口的超高行只亮 21px 行号小条；不做虚拟化、不加文案。
4. 用户复核（2027-01-01）：单行命中时行号块（21px 行盒）与蓝带（按 Range 字形行高约 18px）高度对不上，且两者并存（`.gutter a.target` + 色带）。**属实现缺陷**：范围高亮改为按显示行盒（`line-height`，21px）对齐；带范围时不再加 `a.target`，蓝带从行号列起覆盖整行；命中盒同为 21px 行盒。测试/证据/规范同步。用户另澄清：不需要保留多版本 API；流式搜索不要遮罩/停止按钮（数量持续增长、底部一行加载动画、找到一条渲染一条、点结果即中断搜索）——见 §7 与 `.logs/design/search-streaming-and-history.md`。
5. 用户另提两项新需求（**不自动停的流式搜索 + 手动停止**、**跳转后保留搜索记录**）：会改动搜索交互与后端形态，本批**未实现**，方案/原型待确认后另批（见本报告 §7）。

## 2. 流程（索引预检）

- `node tools/graph/arch-index/preflight.mjs --feature BRW-10 --query 'match range column href source target highlight reveal scroll scope switch focus loading height' --path src/server/search.rs --path src/server/search/scan.rs --path src/server/search/snippet.rs --path web/src/global-search/index.ts --path web/src/global-search/view.ts --path web/src/islands/source-highlight.ts --no-ccc`（`.logs/preflight-range-fix.out`）：命中 BRW-10 规范与相关文件，确认落点后端 `scan.rs`/`snippet.rs`/`search.rs`、前端 `source-highlight.ts`、`global-search/{index,view}.ts`、`m3-components.css`；影响 BRW-10/12、SRC-01/02/04、BRW-04（定位记录不变）与计数/测试/证据。
- 调查阶段预检：`BRW-10`/`SRC-01`（`.logs/preflight-css-large.out`、`.logs/preflight-line-target.out`：源码行目标/软换行定位）；`SRC-02`（`.logs/preflight-source-virtual.out`：分块/懒渲染/虚拟化可行性）。结论：本次不需要虚拟化；长行问题在“定位到命中范围 + 局部高亮”。

## 3. 改动映射

| 领域 | 改动 | 落点 |
|---|---|---|
| 后端命中范围 | `Snippet { text, match_start, match_end }`（首次命中的 char span）；`ScanLine` 增 `match_start/match_end`（显示物理行 0 基偏移，含前导空白）；`scan_content` 回加 trim 前导；`search.rs` 内容行 `href` 加 `C{start+1}-{end}`（1 基含首尾） | `src/server/search/{snippet,scan,search}.rs` |
| 源码页范围高亮 | 解析 `#L<n>C<a>-<b>`；Range 求命中/240 字符窗口行矩形；按 21px 行盒对齐（`line-height`）绘制 `.source-target-line` 蓝带（从行号列起覆盖整行，短行 21px）+ `.source-target-match` 黄底 21px 行盒；带范围时不加 `a.target`；滚到命中；小源码/分块共用；软换行/resize 重排后重算；直接 `#L` 超高行（>2 视口）降级 `a.target-start`（21px）；非法/越界范围回退 | `web/src/islands/source-highlight.ts`、`web/src/styles/m3-components.css` |
| 切换稳定性 | 标签 `mousedown` 阻止默认；`startRequest` 记录弹窗高度并在加载态设临时 `min-height`；`resetState`/`renderResults` 清除 | `web/src/global-search/{index,view}.ts` |
| 测试 | 单元：命中范围（前导空白/Unicode/CRLF/超长行）+ 既有 href 期望；集成：行 href、Markdown raw 跳转后蓝带/黄底、切换按住焦点、加载态高度与 min-height 清除；SRC-02 超高行降级、长行/短行/包裹行/分块范围跳转、resize；SRC-04 高行降级；全部既有断言同步 | `tests/unit/browse/search.rs`、`_search-10-{http,ui}.mjs`、`_search-12-{http,ui}.mjs`、`_view-src02.mjs`、`_view-src04.mjs` |
| 规范/文档 | BRW-10/12、SRC-01/02/04 行为/矩阵/验证/边界；`docs/architecture.md`；夹具 README；功能目录重建（**1689** 分支行）；证据与报告；CHANGELOG/AGENTS/索引/计数 | 见各文件 |

## 4. 验证

### 4.1 定向（真实 release 二进制 / Chrome）

- `cargo test --test unit_browse --locked` → **90 passed / 0 failed**（BRW-10 旧 85 + 新增命中范围 1 + BRW-12 等 4）。
- `node tests/run-feature.mjs BRW-10 --jobs 1` → **131 / 0**（含 Markdown 内容行点击后源码页蓝带 + 命中黄底断言）。
- `node tests/run-feature.mjs BRW-11 --jobs 1` → **39 / 0**；`BRW-12 --jobs 1` → **41 / 0**（新增：按住标签焦点/焦点环保持；加载态弹窗高度保持 + 临时 `min-height` 清除）。
- `node tests/run-feature.mjs SRC-01 SRC-02 SRC-03 SRC-04 --jobs 1` → **186 / 71 / 42 / 112（全 0 失败）**：SRC-02 新增超高行直接 `#L` 降级、超高行/短行/包裹行/分块范围跳转、resize 重排（`chunk-long.txt` 600 行含 30,000 字符行）；SRC-04 高行降级同步。
- 实现证据：`node docs/testing/evidence/2027-01-01/search-jump-and-switch/final/build.mjs` → **8/8 检查、7 张截图**（见证据目录 `final/layout-check.json`）：长行 `#L4C39820-39838`、蓝带 84px（4×21px）、命中黄底 2 个 21px 行盒；行高 31,080px 但无整行覆盖层；直接 `#L4` 仅 21px 行号小条；短行 `#L1C1-7` 21px 整行带 + 21px 命中盒、无 `a.target`；切换前 404px → 加载 404px（临时 min-height 248px）→ 结果自然 388px（清除）。
- 迭代中修正（测试/证据断言）：多根查询词是 `多根星舟`（C1-4）不是 `星舟`；压缩 CSS 第 4 行不是首行，直接 `#L4` 应滚动 20,973px 而非 0；切换后结果数变化属自然高度（404→388）；长行命中跨 2 个显示行 → 2 个命中盒。
- 用户复核修正（实现缺陷，2027-01-01）：初版范围蓝带/命中盒按 Range 字形行高（约 18px）绘制并另加 `a.target`（21px），单行时行号块与色带高度不一致；已改为按 21px 行盒对齐、带范围时不加 `a.target`（蓝带从行号列起覆盖整行）；重跑 BRW-10 131/0、BRW-12 41/0、SRC-02 71/0、SRC-04 112/0 与证据 8/8（蓝带 84px、命中盒 21px、短行 21px 整行带无 `a.target`）。

### 4.2 全量验收

`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（231s；功能集成 177.7s）**；Rust **662 passed / 0 failed / 1 ignored**；**96 features / 10,745 assertions**；分支行 **1689**；集成场景 **96**；源码契约 **69**；CSS 18 / 596；代码规模 生产 **205** / 测试 **302** / 生产函数 **2521**，超限 0；文档链接 **3039**（全量运行时刻 3039）。

## 5. 证据与原型

- `docs/testing/evidence/2027-01-01/search-jump-and-switch/`：`prototype/`（已批准的两个原型：切换闪动 before/after GIF + 状态截图；长行定位保守版示意）、`final/`（7 张截图 / 8 项检查 + `layout-check.json` + `build.mjs`）、`run-all-summary.txt`、`perf-search.log`。
- 前批 `2026-12-31/global-search-scopes/` 保留为双范围批次证据（其长行整行高亮行为已被本批覆盖）。

## 6. 已知边界

- 只定位**首次命中**的字符范围；同一行后续命中不单独标记。
- 带范围时只滚到命中行；左侧行号仅在该物理行首行，命中在折行深处时屏幕内无行号（与 VS Code 折行一致，不新增浮动标签）。
- 直接 `#L<n>` 的超高行（折行后 >2 视口）只亮 21px 行号小条并滚到行首，不整行高亮；普通/包裹行（≤2 视口）保持整行高亮与居中/顶部对齐。
- 格式化视图内不解析 `#L<n>C…`（`FormatController` 隐藏原 `.source-wrap`，格式化视图仍按 `#L<n>` 行目标；搜索行链接只指向原始源码页）。
- 非法/越界范围（`C0-5`、`C5-2`、`Cfoo`、超出该行长度）回退为无范围行定位；`#L` 非数字/越界仍清空目标。
- 不做虚拟化；不改变分块阈值、`--max-preview` 轻量模式、2 MiB 内容读取上限、高亮阈值与搜索预算/分页/游标；不新增 URL/存储。
- 浏览器验证为 Chromium 111+；移动端断点未逐张截图（继承 BRW-10/12 覆盖）。

## 7. 后续（本批未实现，待确认）

用户 2027-01-01 提出两项新需求：① **搜索不自动停**：去掉时间/文件预算的静默截断，改为流式（边搜边出）结果，用户可随时“停止”，停止后对已找到结果继续跳转；② **跳转后保留搜索记录**：从结果跳走后重新打开搜索仍能看到上次查询/范围/结果，方便改选。两项会改动搜索交互、后端形态（流式传输/取消）、分页/游标/预算与状态存储，需先出方案/原型与文案清单；本批保持现有分页与预算行为不变。

## 8. 与历史批次关系

- 分支行 1686→1689（BRW-10 +1、SRC-01 +1、SRC-02 净 +1）；Rust 661→662；断言 10,735→10,745；生产函数 2509→2521；测试文件 302 不变；文档链接 3039（全量时刻 3039）。历史批次数值保留在各批记录；当前总数以本报告与 `AGENTS.md` 基线为准。
- 软换行规则（#233，SRC-02）、双范围（BRW-12，`f3e1990`）、目录/文件返回定位（BRW-04）不变；本批新增“命中范围跳转/局部高亮”与“切换稳定性”。
