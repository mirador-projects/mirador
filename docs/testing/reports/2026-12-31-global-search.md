# 全局搜索（Issue #284 / BRW-10）与索引驱动开发工作流 — 2026-12-31

## 1. 范围与用户需求

- 在 `mirador` 完成 **Issue #284 全局搜索（最小可用版）**：当前根范围内的文件名/路径与内容搜索；前端顶栏入口、文档级模态浮层、快捷键、键盘/无障碍/移动端/深浅色/打印/减动效；后端根作用域 `/_search` 端点、扫描预算、片段、`href`、日志脱敏与保留名。**不含**多根“全部目录”、正则/筛选、历史/持久化、压缩包内部、链接目标或旧搜索页恢复。
- 按仓库 `AGENTS.md` 先出原型与文案清单；用户审核表示「效果我觉得可以接受」，随后指示后续需确认项按推荐方案实现、继续目标。范围说明按审核保留 `当前目录 · 跳过隐藏/生成目录、二进制、超大文件与压缩包内部`（未改为「当前根目录」）。
- 同时落地并验证 **CocoIndex + SCIP 驱动的架构索引/影响分析**（`tools/graph/arch-index/`、`.cocoindex_code/` 本地生成物），分析并优化开发流程耗时（`scripts/dev-fast.sh`、`run-all` 计时/并行度、CI `--jobs 3`、`tests/perf-search.mjs`）。
- 交付方式：分支 `feat/global-search`，**仅本地提交，未 push、未开 PR**（按仓库规则与用户未要求 push）。后端/索引工作流 checkpoint 为 `23b703e`、健康脚本 `dd9452a`、AGENTS 规则 `6a6daea`；前端与收尾见本分支最新 commit。

## 2. 改动与测试映射

| 变更点 | 实现 | 规范/夹具/测试 |
|---|---|---|
| 服务端搜索端点 | `src/server/search.rs` + `search/{query,scan,text,snippet}.rs`：单根 `/_search`、多根 `/<root>/_search`、`__mirador=search` 标记与真实 `_search` 文件/目录回退、GET/HEAD/405 矩阵、JSON 错误 `empty_query`/`query_too_long`/`invalid_query`/`search_failed`、`UrlSpace::search_api`、`_search` 保留名、访问日志 `q`/`token`/`access` 解码名脱敏 | BRW-10 规范/夹具/`tests/unit/browse/search.rs`（17 tests）/`_search-10-http.mjs`（66 assertions）；SEC-05、SEC-08、SEC-10、RUN-11、SET-09、SET-11 等同步 |
| 扫描、排序、预算与 href | 当前根遍历、隐藏/生成目录/链接/特殊文件跳过、内容候选与 512B 嗅探、2 MiB 读取上限、GBK/UTF-16/UTF-32 解码、Unicode 小写字面量匹配、物理行/CRLF、240 字符片段、路径命中优先排序、50 文件/3 行/5000 文件/3000ms/100 字符固定预算与 `partial`/`stop`、HTML/XHTML/Markdown 内容行 `?raw=1#L<n>`、其余 `#L<n>`（Markdown 为 §8 后续调整） | 同 BRW-10 单元与 HTTP 集成；`tests/perf-search.mjs` 真实 1,002/5,200 文件基准 |
| 前端入口、服务与浮层 | `src/server/page.rs` 顶栏 `.gs-trigger`（有根页面，位于 `.topbar-actions` 最前）；`web/src/global-search/index.ts`（点击/`Ctrl/Cmd+K`、300ms 防抖、AbortController/序号守卫、错误+重试、键盘循环选择/Enter、焦点恢复、守卫、路由变化关闭）；`web/src/global-search/view.ts`（`gs-*` 六状态、DOM 文本节点 + `<mark>` 安全高亮、ARIA）；`web/src/ui/modal.ts`（`restoreFocus` 选项）、`layers.ts`（`hasOpenLayer`）、`app.ts`（挂载与样式导入） | BRW-10 规范分支矩阵；`_search-10-ui.mjs`（28 assertions，真实 Chrome）；UI-01、UI-03、UI-09 旧断言同步 |
| 搜索样式 | `web/src/styles/search.css`：仅 `.gs-*`、现有 M3 token、桌面 720px 模态/移动 ≤900px 全屏 sheet、44px 关闭/16px 输入、深色/打印隐藏/减动效、`100vh→100dvh` 回退；`check-css-baseline.mjs` 预算 594→596（2 处回退，无覆盖既有选择器）；`app.ts` 导入顺序 `archive.css` 之后、`palettes-dark.css` 之前，`roots.css` 最后 | CSS 基线（18 stylesheets / 596 overrides）、`check-source-contracts.mjs` 16 项顺序、UI-09/UI-01 真实浏览器断言 |
| 旧负向契约 | 保留旧 `search-*`/旧中文搜索 token 禁用；新增 `gs-*` 正向断言；`/` 不再打开搜索；Tab 顺序加入 `gs-trigger`（返回首页→导航→搜索→外观→运行信息→面包屑根→find-open…） | `tests/unit/ui/shell/ui_01_page_shell.rs`、`ui_03_scroll.rs`；`_shell-01.mjs`、`_interaction-09.mjs` |
| 跨层契约 | `tests/check-source-contracts.mjs` 新增 `BRW-10 — search budgets and client debounce`：服务端 7 常量 + 前端 `SEARCH_DEBOUNCE_MS = 300` 且不可运行时覆盖（67→69 项） | `check-source-contracts.mjs`；BRW-10 分支矩阵「跨层契约脚本」 |
| 索引驱动工作流 | `tools/graph/arch-index/{README.md,build.mjs,query.mjs,setup.sh,health.mjs,cocoindex.settings.yml}`：CocoIndex 语义索引 + Rust/TS SCIP + 功能关系 SQLite/JSONL/短 Markdown 入口；`health.mjs` 固化 `scip-cli analyze` 健康快照；`.cocoindex_code/` 本地生成物不入库 | 影响分析 `arch-impact-284.md`、流程分析 `workflow-analysis.md`、查询输出与 `health-snapshot.md`（证据目录）；工具自测/README |
| 开发流程提速 | `scripts/dev-fast.sh`；`tests/run-all.sh` 总耗时/末段计时与 `MIRADOR_FEATURE_JOBS`；`tests/run-feature.mjs` 各 feature 耗时；CI `.github/workflows/ci.yml` 功能集成 `--jobs 3`；`tests/perf-search.mjs` | 本地实测：dev-fast 10s、BRW-10 6.9s、最终全量 191s（3 jobs，集成 165s）；CI 实际运行待后续 push |
| 文档/证据/计费 | `docs/features/browse/search/BRW-10.md`（行为/分支矩阵/验证映射/边界）、`docs/architecture.md`、`tests/README.md`、`docs/testing/README.md`、`AGENTS.md` 基线与 Goal/审核规则、`CHANGELOG.md`、原型/实现证据与本报告 | `check-feature-map.mjs`（1659 分支行；§8 调整后 1660）、`check-doc-links.mjs`、`check-code-standards.mjs`（204/294/2460） |

## 3. 环境

- macOS 27.2.1（arm64）；Rust / Cargo **1.101.0**；Node **v22.22.3**；npm **11.4.2**；Google Chrome **159.0.8154.113**（harness 自动发现）。
- 本机真实 `target/release/mirador`（`cargo build --release --locked`）、真实多根临时目录（`demo` 5 文件、`many` 55 个命中文件）、真实 Chrome；未 mock 业务实现。
- 证据脚本的 loading/failure 仅用页面内 `fetch` 延迟/拒绝探针截取状态并随后恢复；其余交互与请求均为真实执行。

## 4. 命令与结果

### 4.1 定向验证

- `npm --prefix web run typecheck` → 通过；`npm --prefix web run build:web` → 通过；`cargo build --release --locked` → 通过。
- `cargo test --test unit_ui --locked` → **80 passed / 0 failed**；`cargo test --test unit_browse --locked` → **73 passed / 0 failed**（含 BRW-10 17 个测试）。
- `node tests/run-feature.mjs BRW-10 --jobs 1` → **PASS=94 FAIL=0**（HTTP 66 + 浏览器 28；约 6.8–6.9s）。
- `node tests/run-feature.mjs UI-01 UI-09 --jobs 1` → **PASS=119 FAIL=0**（UI-01 70、UI-09 49）。
- 静态：`check-source-contracts.mjs` → **69 checks OK**；`check-feature-map.mjs` → 13 大类/22 小类/94 功能点/**1659 分支行**/94 集成场景；`check-css-baseline.mjs` → **18 stylesheets / 596 overrides within budget 596**；`check-code-standards.mjs` → 生产 **204** 文件 / 测试 **294** 文件 / 生产函数 **2460**，超限 0；`check-js-baseline.mjs` → ok。
- `bash scripts/dev-fast.sh BRW-10` → **10s**（静态门禁 + `unit_browse` + BRW-10 94 assertions 6.9s）。
- `node tests/perf-search.mjs` → `search performance budgets passed`：完整扫描 **1,002 文件 cold 28ms / warm 20ms**（`tookMs=18`）；**5,000 文件预算 `stop=files` 96ms**；路径/内容/排序/跳过/2 MiB/空查询 400 合同通过。
- 实现后证据：`node docs/testing/evidence/2026-12-30/global-search/implementation/build.mjs` → **25 张 PNG、195 项检查全部通过**。

### 4.2 全量验收

> 本节为 2026-12-31 首轮验收时的数值；Markdown 内容行定位调整（§8）后的最终全量结果见 §8。

命令：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh`（与 CI 新并行度一致）。

- 结果（最终复跑）：**`ALL LOCAL CHECKS PASSED`**，总耗时 **191s**（功能集成 **165.1s / 94 features / 3 jobs**；cargo test 14s）。
- Rust **645 passed / 0 failed / 1 ignored**；**94 features / 10,621 assertions**（0 failed、0 zero-assertion）；分支行 **1659**；源码契约 **69**；文档链接 **2776**（最终全量时刻；索引工作流复盘/新证据登记后为 **2782**，见 `check-doc-links.mjs`）；代码规模 生产 **204** / 测试 **294** / 生产函数 **2460**，超限 0；CSS 18 stylesheets / 596；feature map 94。
- 对比：前端实现前两次全量 187s（4 jobs，94/10593）/199s（3 jobs，94/10593）；本次断言 +28（BRW-10 66→94），分支行 +7，契约 +2，文档链接随文档/证据增加。
- 三次全量：首次 212s 全绿（文档链接 2734）；随后登记报告/证据/索引/CHANGELOG 并再次全量，暴露既有 SET-07 焦点时序偶发（见 4.4）；根因修复后最终复跑 **191s** 全绿（文档链接 2776，即本报告；详见 4.4 与 `implementation/run-all-summary.txt`）。
- 全量日志（本地、不入库）：`.logs/run-all.log`；摘要固化于 [`implementation/run-all-summary.txt`](../evidence/2026-12-30/global-search/implementation/run-all-summary.txt)。

### 4.3 索引与开发流程验证

> **2026-12-31 晚复盘修正**：本节记录的是工具机械验证与事后查询；实现前的 `arch-impact-284.md` 是**人工直接阅读**完成的分析，并未使用 CocoIndex/SCIP。原「索引驱动工作流已落地并验证」的表述不准确，详见第 7 节。

- 刷新（2026-12-31 00:28–00:30）：`ccc index` **2s**；Rust SCIP **15s**；TS SCIP **4s**；`node tools/graph/arch-index/build.mjs` **1s** → **94 功能点 / 470 产物 / 714 文件 / 7,434 符号 / 39,571 引用 / 1,629 文件引用边 / 0 警告**；`scip-cli reindex` 15s + `health.mjs` 生成健康快照。
- 查询：`query.mjs feature BRW-10` 返回规范/夹具/单元/集成与 **23 个规范提及源文件**，5 项产物检查全部 OK；`impact web/src/global-search/index.ts` 反向依赖仅 `web/src/app.ts`，出向 `view.ts`(37)/`modal.ts`(12)/`island-events.ts`(3)/`layers.ts`(3)；`impact src/server/search.rs` 反向为单元测试、4 个子模块与 `server.rs`。输出见 [`architecture-index/`](../evidence/2026-12-30/global-search/architecture-index/README.md)。
- 健康快照线索（待源码核对）：Rust 文件环仍为 `archive.rs ↔ archive/extract.rs`、`offline.rs ↔ offline/rewrite.rs`、`plugin/discovery.rs ↔ plugins/mod.rs` 三组；TS/TSX 无环；热点集中于 `AppState`/`app`、`RuntimeSettings`、`Window`、设置/导出模块耦合。
- 流程分析结论与落地：最大瓶颈是功能集成并行度与 release 构建/CI 等待、以及计数/证据手工同步；已落地 dev-fast 定向循环（10s）、全量总计时与并行度参数、CI `--jobs 3`、搜索基准、健康脚本与三层索引；未落地项（重模块拆分、去固定等待、计数单一来源回填脚本、CI 计时 artifact 等）列入后续。详见 [`architecture-index/workflow-analysis.md`](../evidence/2026-12-30/global-search/architecture-index/workflow-analysis.md)（分析时点数据）与证据 README（本次落地与实测）。
- **CI 未实际运行**：本批次仅本地提交、未 push（用户未要求），`--jobs 3` 的 GitHub CI 行为待在后续 push 时验证；本地 3 job 全量多次通过（前端前 199s → 首次全绿 212s → SET-07 根因修复后最终 191s）。

### 4.4 失败、根因与复跑记录

| 失败 | 根因 | 修复 | 复跑 |
|---|---|---|---|
| 首次加入 `gs-trigger` 后 UI-09 4 条失败（Tab 顺序/焦点环/动作序列） | Tab 顺序与焦点环预期未包含新触发按钮，导致后续索引错位 | 更新 `_interaction-09.mjs` 预期（返回首页→导航→搜索→外观→运行信息→面包屑根→find-open…）与焦点 offset 校验 | `unit_ui` 80/0；UI-01+UI-09 119/0 |
| BRW-10 浏览器首跑 5 条失败 | ① 测试空态文案误写「文件内容」；② 期望裸中文 href，实际为百分号编码；③ 失败态 class 实际 `gs-state-failure` 与测试期望 `gs-state-error` 不一致；④ 箭头键/失败重试用例状态未重置；⑤ 页面表达式引用 `location` 报错 | 统一文案为审核通过版本；按真实编码 href 断言；`view.ts` 失败态 class 改为 `gs-state-error`（CSS 已用该名）；修正测试顺序与表达式 | 92/1 → 见下一行 |
| BRW-10 浏览器 1 条失败 `getComputedStyle` 参数非 Element | 先切 print media 再打开浮层，打印规则已隐藏浮层导致查询不到元素 | 先打开浮层再切 print media（与真实打印时机一致） | BRW-10 **94/0** |
| 实现的证据脚本 Esc 焦点检查失败 | 用程序化 `.click()` 打开且未先聚焦触发按钮，`previousFocus` 是 `body`（真实鼠标点击/键盘会聚焦/保留焦点） | 脚本改为先 `focus()` 触发按钮再 `.click()`（模拟真实点击后焦点） | 后续检查通过 |
| 实现的证据脚本移动键盘选择预期不符 | `↓` 后第二项是首个文件的内容行，不是下一文件头 | 修正预期为 `打开 docs/搜索使用说明.md 第 3 行` / `gs-opt-2` | 25 PNG / **195/0** |
| 首次全量 `cargo fmt --all --check` 失败 | 修改后的 Rust 测试文件未按 rustfmt 格式化 | `cargo fmt --all`（仅格式化本次改动文件） | 首次全绿 **ALL LOCAL CHECKS PASSED**（212s）；最终复跑 191s |
| CSS 基线报 597 > 594 | `search.css` 内一条重复 color 声明与 2 处 `100vh→100dvh` 回退 | 删除重复 color 声明；预算 594→596 并注释 2 处回退 | `css baseline: ok (18 stylesheets, 596/596)` |
| 第二次全量 SET-07 1 条失败（78/79） | **既有偶发**（非本次改动）：选「仅本机」时隐藏当前聚焦的自定义 `host` 输入框，Chrome 失焦（`focusout`）校验与新状态存在时序竞争；断言期望隐藏瞬间仍 `focused:true`/`invalid:null`，负载下实际已稳定为 `focused:false`/`aria-invalid="false"` | 单独复跑 **3/3** 通过确认偶发；根因修复：`tests/integration/settings/_page-set07.mjs` 先 `waitFor` 失焦稳定，再断言 settled 状态 `focused:false`/`invalid:"false"`（与 SET-07 规范「切预设隐藏输入并写入预设」一致；未改产品代码、未放宽业务断言） | SET-07 单独 3/3；settings 11 features / **849 assertions** / 0 failed（3 jobs）；最终全量 `ALL LOCAL CHECKS PASSED` |

## 5. 证据索引

- 原型与文案（审核用，保留不替换）：[`evidence/2026-12-30/global-search/prototype/README.md`](../evidence/2026-12-30/global-search/prototype/README.md)（21 张真实 Chrome 原型、128 项检查）；[`copy-checklist.md`](../evidence/2026-12-30/global-search/copy-checklist.md)（20 项，含 2026-12-31 审核结论）；总索引 [`evidence/2026-12-30/global-search/README.md`](../evidence/2026-12-30/global-search/README.md)。
- 实现后证据：[`evidence/2026-12-30/global-search/implementation/README.md`](../evidence/2026-12-30/global-search/implementation/README.md)（**25 张截图、195 项检查全过**、`layout-check.json`、`build.mjs`）。关键截图：桌面 [有结果](../evidence/2026-12-30/global-search/implementation/desktop-04-results.png)、[深色](../evidence/2026-12-30/global-search/implementation/desktop-08-results-dark.png)、[部分结果](../evidence/2026-12-30/global-search/implementation/desktop-09-partial-results.png)；移动 390 [有结果](../evidence/2026-12-30/global-search/implementation/mobile-390-04-results.png)、[深色](../evidence/2026-12-30/global-search/implementation/mobile-390-08-results-dark.png)；移动 320 [有结果](../evidence/2026-12-30/global-search/implementation/mobile-320-04-results.png)。
- 测试与基准输出：[`implementation/run-all-summary.txt`](../evidence/2026-12-30/global-search/implementation/run-all-summary.txt)、[`implementation/perf-search.log`](../evidence/2026-12-30/global-search/implementation/perf-search.log)。
- 架构索引与流程证据：[`architecture-index/README.md`](../evidence/2026-12-30/global-search/architecture-index/README.md)（含 `arch-impact-284.md`、`workflow-analysis.md`、`health-snapshot.md`、`feature-brw10.txt`、`impact-*.txt`）。
- 规范与代码入口：[BRW-10.md](../../features/browse/search/BRW-10.md)、[`src/server/search.rs`](../../../src/server/search.rs)、[`web/src/global-search/index.ts`](../../../web/src/global-search/index.ts)、[`web/src/global-search/view.ts`](../../../web/src/global-search/view.ts)、[`web/src/styles/search.css`](../../../web/src/styles/search.css)、[`tools/graph/arch-index/README.md`](../../../tools/graph/arch-index/README.md)、[`scripts/dev-fast.sh`](../../../scripts/dev-fast.sh)。

## 6. 已知边界、未覆盖项与后续建议

- 只搜当前根；不进入压缩包内部、不跟随链接、不搜根外；多根不提供“全部目录”。匹配为 Unicode 小写映射后的字面量子串（非完整 case folding、非正则/分词）；预算固定且不暴露设置；时间预算在下一轮 entry 检查，最后一个文件可能越过预算后结束。
- `spawn_blocking` 的 `JoinError`（500 `search_failed`）为无故障注入时不可稳定复现的防护路径；正常不可读/解码失败/超时由跳过或预算结果覆盖。未知扩展名/无扩展名按 512B 嗅探；已知 `text/*` 不额外嗅探；`.tar.gz` 按名称识别、无扩展名归档按魔数跳过。
- 前端：加载态为通用文案/转圈（不复制服务端进度）；`scannedFiles`/`tookMs` 不在 UI 展示；结果点击由真实导航接管；不做搜索历史/最近/全部根搜索；打开搜索不改变 URL、不写存储。浏览器自动化仅覆盖 Chromium；Safari/Firefox 的 IME/滚动差异未覆盖。失败态浏览器用例用页面内 `fetch` 探针拒绝请求再恢复，不覆盖真实网络断连/DNS/代理故障。
- 跨层契约只固定预算/防抖常量与不可运行时覆盖；DOM/文案由浏览器集成与 UI 单元断言覆盖。`.gs-*` 命名与旧 `search-*` 负向断言兼容；CSS 跨层覆盖预算 596（含 2 处 `100vh→100dvh` 回退）。
- 工作流：架构健康快照是静态线索（Rust 3 组文件环等待核对），不是本次修复范围；`workflow-analysis.md` 的 B2（重模块拆分/更细并行）、B3（去固定等待）、B7（计数单一来源回填）等未落地；CI `--jobs 3` 与 Linux/Windows 行为尚未在 GitHub 实际运行（未 push）。
- 本批次未 push、未开 PR；无发布/版本号变更。后续如需交付 GitHub，按 `AGENTS.md` 第 8 条一次推齐并观察最终 head 一轮 CI。

## 7. 复盘修正：索引工作流实际使用与范围（2026-12-31 晚）

用户复核时指出「`ccc search` 搜出来大多是文档/测试」。核对后确认这不是误用，而是当时索引配置与表述的问题：

- **原任务实际使用情况**：`arch-impact-284.md` 自述基于 `gh issue`、架构文档、规范、源码/测试定点核对，全文无 CocoIndex/SCIP/`query.mjs` 引用；`workflow-analysis.md` 来自 `.logs/run-all*.log` 与 GitHub Actions API，索引只作为后台负载出现；留痕的 `feature`/`impact`/健康快照查询是**实现完成后**（00:28–00:30）补的证据。没有一次索引查询用于实现前的落点/影响面决策。
- **索引构成**：旧 CocoIndex 索引 713 文件 / 11,590 chunks 中测试 6,946（60.0%）、文档 1,782（15.4%）、生产代码仅 2,654（22.9%）；默认搜索被文档/测试占据。
- **语言**：全局 embedding 为英文模型 `Snowflake/snowflake-arctic-embed-xs`；中文查询即使 `--path 'src/**'` 也退化到 `settings_help.rs` 的中文帮助文案，不可用。
- **已修正**：`tools/graph/arch-index/cocoindex.settings.yml`（该文件已随 2027-01-01 工具链切换删除；当前工具见 [`tools/graph/repowise/README.md`](../../../tools/graph/repowise/README.md)）改为只索引生产/工具代码（`src/**/*.rs`、`build.rs`、`web/src/**/*.{ts,tsx,css}`、`web/build.mjs`、`scripts/**`、`tools/**/*.{mjs,py,sh}`）→ **212 文件 / 2,736 chunks**；不改模型，固定用英文/代码关键词查询；`tools/graph/arch-index/README.md`、`build.mjs` 覆盖说明与 AGENTS 的索引辅助开发规则同步；查询验证记录见 [`architecture-index/code-search-pilot.txt`](../evidence/2026-12-30/global-search/architecture-index/code-search-pilot.txt)（10 组英文查询 top-5 全为生产代码；中文负对照；#284 集成点回放；`feature`/`impact`/`rdeps`；单次查询约 200ms）。
- **未验证/后续**：这套流程在下一个真实改动中的端到端收益（是否真的减少通读/grep、是否漏影响面）。下一次真实改动按 `tools/graph/arch-index/README.md` 的“推荐开发循环”使用并记录；若无增益则降级/移除 CocoIndex，保留 SCIP + 功能关系库 + `rg`。
- **结论**：原目标中「验证 CocoIndex + SCIP 驱动流程」这一项**未完成**，之前把“工具能运行”写成“流程已验证”不准确；`dev-fast`、`run-all` 计时/并行度、CI `--jobs 3`、`perf-search` 等开发流程提速来自日志/CI 数据分析，已实际计时验证，不受此影响。

## 8. 后续调整：Markdown 内容命中定位到源码页（2026-12-31 晚）

- **需求确认**：用户确认搜索到的文本必须定位到**源码行**，不是渲染行；例如源码 `**行星**` 的命中要看到并定位原始 `**行星**` 行，而不是渲染后加粗的段落。
- **实现**：`src/server/search.rs` 将 `Markdown` 与 `Html`/`Xhtml` 同等视为源码页行链接：Markdown 内容行 `href` 从 `#L<n>` 改为 `?raw=1#L<n>`（HTML/XHTML 原已如此；Text/源码本身是源码页仍 `#L<n>`）；文件头链接不变（Markdown 仍打开渲染文档）。搜索仍按原始源码匹配/生成片段；点击内容行打开 `?raw=1` 源码页，`#L<n>` 定位物理行并高亮（非轻量页）；非轻量 Markdown 源码页保留「预览」返回渲染文档。
- **同步**：BRW-10 行为/href、分支矩阵新增「内容命中定位」行（分支行 1659→1660）、验证映射与轻量边界；单元（Markdown 行 `?raw=1#L<n>`）、HTTP（单根/多根/Unicode）、浏览器（点击后 `location.search === '?raw=1'`、`.source-wrap`、`#L5` 锚点在位）断言同步；CHANGELOG/AGENTS/索引登记同步。
- **流程**：本轮按既定工作流定位：`query.mjs feature BRW-10`（四件套/源文件）、`feature MD-06/MD-07/SRC-03`（行定位/轻量页）、`ccc search`（英文/代码关键词，生产代码）、`query.mjs impact src/server/search.rs`、`rg`（精确字面量/断言盘点）；`grep` 仅用于过滤日志/测试输出，不再用于代码探索。用户指出上一轮仍用 `grep -rn` 翻代码，已按流程重做；并新增 `tools/graph/arch-index/preflight.mjs` 作为开工第一条命令（AGENTS 第 10 条强制预检，`.logs/workflow-usage.log` 留痕），防止默认 grep/通读习惯回潮。
- **轻量源码页（回答“为什么定位不了”）**：这是 **SRC-03/MD-07 的既有设计取舍，不是技术做不到**：文件超过 `--max-preview` 后进入轻量源码页，主动关闭语法高亮、缩略图、页内搜索、**行锚点**与 source 岛（`source_lines_plain` 只输出纯数字 gutter，无 `id="L<n>"`；`source.ts` 遇 `data-source-lite` 直接返回），所以 `#L<n>` 没有锚点/客户端定位可依赖；分块轻量页同样无锚点。默认 `--max-preview=20M`，而搜索内容读取上限 2 MiB，因此**默认配置下搜到的内容命中不会落入轻量页**；只有手动把 `--max-preview` 调到低于文件大小时才会遇到（此时当前实现同样定位不了，不是本次改动引入）。若要补齐，可给轻量页加一个只做行定位的精简脚本（不恢复高亮/缩略图/页内搜索），需另开一批并同步 SRC-03/MD-07；本次未做。
- **验收**：`cargo test --test unit_browse --locked` → 73/0；`node tests/run-feature.mjs BRW-10 --jobs 1` → 94/0；并行复跑（BRW-10 + UI-01/02/09/13 + DLV-05，`--jobs 3`）5/5 通过；最终 `MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`，198s**（功能集成 171.2s）；Rust **645 passed / 0 failed / 1 ignored**；**94 features / 10,621 assertions**；分支行 **1660**；源码契约 **69**；文档链接 **2782**；代码规模 204/294/2460，超限 0。
- **失败/复跑**：首次全量 BRW-10 1 条失败「outside click closes the modal and restores focus to the trigger」，在并行负载下可 2/3 复现；根因是 Markdown 内容行改跳 `?raw=1` 后触发完整 SPA 导航，测试在 `appReady`/`islandsReady` 与 loading overlay 收尾前就继续 open/close，焦点恢复与路由收尾竞态（不是产品行为回退）；修复 `_search-10-ui.mjs` 的 `lineJump` 等待 `location`、`.source-wrap`、`#L5`、`appReady=1`、`islandsReady=ready` 且无 loading overlay（不改产品代码）；并行 5/5、最终全量全绿。
