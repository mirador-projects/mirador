# 全局搜索分页（BRW-10）— 2026-12-31

> 本报告 §1–§6 记录分页首版（含「加载更多」按钮、行数徽标、3 行截断、文件头打开文件）；用户 2026-12-31 晚复核后调整了交互，**最终行为、测试与计数以 §7 为准**。

## 1. 范围与用户需求

- 在已实现的 BRW-10 全局搜索（Issue #284）上增加**分页**：固定每页 50 个命中文件；后端无状态不透明游标续扫；前端滚到底自动加载 + 显式可访问「加载更多」按钮，覆盖加载中、失败重试、到底与摘要三态。
- 用户先听取方案复述（50/页、游标绑定查询+根、`hasMore`/`nextCursor`、`invalid_cursor`、每页独立 5000 文件/3 秒预算、旧 partial 界面退休、前端自动+按钮与焦点/选择/滚动保持、边界），随后「好的 开始吧」批准直接实现（不逐项审核）。用户同时要求：按新索引流程（preflight → feature/impact → rg → 验证）开发，并记录使用体验，不好用就按习惯改进工具/流程。
- 固定边界：每页内排序（`pathMatch` 优先 + 小写路径升序），跨页按 walk 续接顺序，不保证全局有序；不提供精确总数/页码/上一页/跳页；不是快照；DOM 随页增长；只搜当前根、归档内部不搜、软链接跳过、2 MiB 内容上限、Markdown 内容命中仍定位源码页物理行（`?raw=1#L<n>`）均不变。
- 交付：分支 `feat/global-search`，**仅本地提交，不 push/不开 PR**（用户未要求）。

## 2. 改动与测试映射

| 变更点 | 实现 | 规范/夹具/测试 |
|---|---|---|
| 无状态游标 | 新增 `src/server/search/cursor.rs`：`v1.<skip_entries>.<checksum>`；`skip_entries` 规范十进制（无前导零、≥1），校验和为 16 位小写十六进制 FNV-1a 64 位（域分隔 + 长度前缀覆盖跳过量、trim 后的查询词、根挂载前缀 `UrlSpace::mount_prefix()`）；`encode_cursor`/`decode_cursor` 严格校验版本/字段/数字/校验和/绑定；不含查询明文、无服务端状态 | BRW-10 分支矩阵「游标格式与绑定」；`tests/unit/browse/_search_pagination.rs::cursor_tokens_are_opaque_and_bound_to_query_and_root`（往返、篡改跳过量/校验和/版本、错查询/错根、空段/前导零/大小写/超长/多余段、查询含 NUL 的长度前缀区分）；HTTP 游标错误/HEAD/跨根 |
| 分页扫描核心 | `src/server/search/scan.rs`：`ScanOutcome` 增加 `next_skip`；`scan_root_page(root, query, budget, resume_entries)`（`scan_root` 保留为首页包装）；跳过前 `resume_entries` 个 walk 条目（不读文件、不占本页预算）；每页独立 5000 文件/3000ms 预算；`results` 续扫位置=最后返回命中之后（第 51 个命中下一页重检并返回）；`files`/`time` 续扫位置=首个未处理条目；本页首个条目之前触顶不发游标；`partial = stop ∈ {files,time}`；`scannedFiles` 只计本页普通文件（满页含预读第 51 个） | `result_limit_returns_fifty_and_stops_on_the_fifty_first_hit`、`injected_budgets_report_files_time_and_natural_completion`、`pagination_resumes_without_gaps_or_duplicates`（120→50/50/20、恰好 100、超界 resume）、`pagination_continues_after_budget_stops_with_a_fresh_budget`（每页 2 文件预算续扫 5 文件）；HTTP 51→50+1、120→50/50/20 |
| 游标参数与 HTTP 契约 | `src/server/search/query.rs` 新增 `SearchQueryError::InvalidCursor`（`invalid_cursor`）与 `parse_cursor`（缺省=首页、重复取最后、空值→`invalid_cursor`、URL 编码损坏仍 `invalid_query`）；`src/server/search.rs` 校验查询→游标→根前缀绑定，非法游标 400 JSON `invalid_cursor`（HEAD 为 400 JSON 头 + `Content-Length: 0`），HEAD 合法游标/查询不扫描返回 200 空 body；响应新增 `hasMore`/`nextCursor` | `query_errors_are_json_with_shared_headers_and_no_echo`、`method_matrix_and_head_contract`、`cursor_pages_through_http_and_rejects_invalid_tokens`、`cursor_is_bound_to_the_current_root`；HTTP `_search-10-http.mjs`（单根/多根/HEAD/游标错误/51→50+1/120→50/50/20/恰好 50） |
| 前端分页加载 | `web/src/global-search/{index,view}.ts`：结果追加式渲染（既有节点/选项 id/选中项/`aria-activedescendant`/输入焦点/滚动位置保留）；加载区固定 footer（`.gs-more-wrap` 在 `.gs-body` 外、`.gs-foot` 前）四态（`more`/`loading`/`error`/`none`）；`[data-gs-more]` 原生按钮；`[data-gs-more-status]` `role=status`+`aria-live=polite`；加载中按钮可见+原生 disabled、spinner+「正在加载更多…」、`.gs-body[aria-busy=true]`；失败「加载更多失败，请重试」+「重试」保留结果；滚动到底 ≤120px 自动加载；按钮触发时焦点回输入框/失败聚焦重试；新查询/清空/关闭/路由变化中止在途分页并重置；首页 0 条 + `hasMore` 自动续取；重复游标判失败防死循环；`isSearchResponse` 校验 `hasMore`/`nextCursor` | BRW-10 分支矩阵「前端分页加载」「状态机」「结果渲染」「键盘/无障碍」「移动端」；浏览器 `_search-10-ui.mjs`（真实 55 文件分页 + 0 条+hasMore/空页合成探针）；`tests/check-source-contracts.mjs` 仍固定 7 常量 + `SEARCH_DEBOUNCE_MS` |
| 样式 | `web/src/styles/search.css`：新增 `.gs-more-wrap`/`.gs-more-status`/`.gs-more-icon`/`.gs-more-btn`（含 `:disabled` 视觉降级、hover 覆盖、移动端 44px 与安全区）；删除退休的 `.gs-notice*`；新增 `data-gs-section` 同类型相邻段不重复画分隔线；仅 `.gs-*` 新选择器，跨层覆盖预算维持 596 | CSS 基线（18 stylesheets / 596）；真实浏览器布局/禁用态截图与检查 |
| 性能基准 | `tests/perf-search.mjs`：新增 `pages` 三等根（120 文件→50/50/20、每页延迟）、`many` 预算页 2（跳过 5,001 条目后只扫剩余 200 文件、0 命中 `complete`）、游标错查询 400 | `tests/perf-search.mjs` 独立脚本（不接入全量门禁）；真实二进制 |
| 测试拆分 | `tests/unit/browse/search.rs` 涨到 1559 行超 1500 行上限 → 新增分页/游标测试移入同目录 `_search_pagination.rs`，由 `search.rs` 在 `mod brw_10_global_search` 内 `include!`（模块路径不变，`unit_browse` 仍 78 tests） | `check-code-standards.mjs`（测试文件 295、生产文件 205、生产函数 2484） |
| 集成日志完整性（工具链） | `tests/run-feature.mjs`：`--jobs` 大输出时 `process.exit()` 截断日志尾部 → 改为 `flushOutput()`（等 stdout/stderr 刷新）后显式退出，既保留完整汇总（94 features / 10,656 assertions）又不被浏览器残留句柄拖住（全量 222s 截断 → 609s 完整但慢 → 200s 完整） | 最终全量 200s 完整日志、UI 11 功能 587/0 复跑、3 轮并行复跑；`run-all-summary.txt` / `stability-trials.txt` 证据 |
| 文档/证据/计费 | `docs/features/browse/search/BRW-10.md`（行为/分支矩阵 1660→1663 行/验证映射/边界）、`tests/fixtures/browse/search/BRW-10/README.md`、`tools/graph/arch-index/preflight.mjs`（`--no-ccc`）、`tools/graph/arch-index/README.md`、`AGENTS.md`、`CHANGELOG.md`、报告/证据/索引 | `check-feature-map.mjs`（1663 分支行）、`check-doc-links.mjs`、`check-code-standards.mjs`、`check-source-contracts.mjs`、`check-css-baseline.mjs` |

## 3. 环境

- macOS 27.2.1（arm64）；Rust / Cargo **1.101.0**；Node **v22.22.3**；npm **11.4.2**；Google Chrome **159.0.8154.113**（harness 自动发现）。
- 真实 `target/release/mirador`（`cargo build --release --locked`）；真实临时根（55 文件浏览器分页、51/120 文件 HTTP、5,200 文件预算基准、120 文件分页基准）；真实 Chrome。
- 分页边界探针仅用于网络边界：`window.fetch` 对 `cursor` 请求延迟一次/失败一次，以及合成响应验证「0 条+hasMore」「加载更多空页+hasMore」（不改变业务实现，探针后恢复）；其余分页请求均为真实后端。

## 4. 命令与结果

### 4.1 定向验证

- `npm --prefix web run typecheck` → 通过；`cargo build --release --locked` → 通过。
- `cargo test --test unit_browse --locked` → **78 passed / 0 failed**（BRW-10 22 个测试：17 + 分页/游标 5 个）。
- `node tests/run-feature.mjs BRW-10 --jobs 1` → **PASS=129 FAIL=0**（HTTP 84 + 浏览器 45；约 14.5s；原 94 = HTTP 66 + 浏览器 28）。
- `MIRADOR_PERF_NO_BUILD=1 node tests/perf-search.mjs` → `search performance budgets passed`：完整扫描 1,002 文件 cold **31ms** / warm **33ms**（`tookMs=31`）；5,000 文件预算页 1 **127ms**（`stop=files`、`scanned=5000`、`hasMore=true`、游标 `v1.5001.…`）；页 2 **9ms**（跳过 5,001 条目，只扫剩余 **200** 文件、0 命中、`complete`、`nextCursor=null`）；120 文件分页 **50/50/20** 各 3/2/2ms（`tookMs=1/1/0`）；游标错查询 400 `invalid_cursor`；空查询 400。
- 静态：`check-feature-map.mjs` → 13 大类 / 22 小类 / 94 功能点 / **1663 分支行** / 94 集成场景；`check-source-contracts.mjs` → **69 checks OK**；`check-css-baseline.mjs` → 18 stylesheets / **596** overrides within budget 596；`check-code-standards.mjs` → 生产 **205** 文件 / 测试 **295** 文件 / 生产函数 **2484**，超限 0；`check-doc-links.mjs` → **2870**（最终；全量运行时刻 2856，报告/索引/证据登记后 2870）。
- 并行复跑（BRW-10 + UI-01 UI-02 UI-09 UI-13 DLV-05，`--jobs 3`）→ 见 §4.3。

### 4.2 全量验收

命令：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh`（与 CI 新并行度一致）。

命令：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh`（与 CI 新并行度一致）。

- 结果：**`ALL LOCAL CHECKS PASSED`**，**200s**（功能集成 171.6s；`ui/interaction.mjs` 46.9s、`ui/shell.mjs` 35.7s）。
- 功能集成：**94 features / 10,656 assertions passed, 0 failed, 0 with zero assertions**（原 10,621 + BRW-10 新增 35：HTTP 84 + 浏览器 45 = 129，原 94）；`[BRW-10] PASS=129 FAIL=0`。
- Rust：**650 passed / 0 failed / 1 ignored**（原 645；`unit_browse` 73→78：+5 个分页/游标测试；新增 22 个 BRW-10 测试）。
- 静态：功能追踪 **1663 分支行** / 94 features / 94 集成场景；源码契约 **69**；CSS 18 stylesheets / **596**；代码规模 生产 **205** / 测试 **295** / 生产函数 **2484**，超限 0；文档链接全量时刻 **2856**（报告/索引/证据登记后以 §4.1 最终 `check-doc-links` 为准）；`cargo fmt`/`clippy`/`audit`/`deny`、release 构建、`baseline-probe`、`perf-source`、产物冒烟（7/0）全部通过。
- 摘要与日志：[`run-all-summary.txt`](../evidence/2026-12-31/global-search-pagination/run-all-summary.txt)（关键行）；完整日志 `.logs/run-all.log`（本地忽略目录）。
- **全量过程与工具链修复**：本轮首跑全量 222s、退出码 0，但日志尾部缺少两个 UI 模块与 `Features:` 汇总（`run-feature.mjs` 在 `--jobs` 下打印大量 stdout 后立即 `process.exit()`，管道缓冲未刷完被截断）。定位后修复 `tests/run-feature.mjs`：子进程与父进程都先等 stdout/stderr 刷新再退出（避免截断），且显式退出（避免浏览器/关闭残留句柄把子进程拖住；中间“自然退出”版全量完整但耗时 609s、`ui/shell.mjs` 367.5s，测试本身全部通过）。最终 runner 复跑全量 **200s**、94/10,656 汇总完整；同时单独复跑全部 UI-11 个功能 587/0、`run-feature` 汇总完整（`.logs/ui-features-flush-check.log`）。

### 4.3 并行稳定性复跑

- `node tests/run-feature.mjs BRW-10 UI-01 UI-02 UI-09 UI-13 DLV-05 --jobs 3`：**3/3 通过**（每轮 BRW-10 129/0；6 features / 403 assertions / 0 failed；24.6s、26.3s、26.4s）。记录见 [`stability-trials.txt`](../evidence/2026-12-31/global-search-pagination/stability-trials.txt)。
- 单独 BRW-10（`--jobs 1`）4 次：129/0（约 14.5s）；UI 11 功能单独（`--jobs 3`，flush 修复后）587/0（`.logs/ui-features-flush-check.log`）。
- 结论：分页新增的 HTTP/浏览器场景与既有 UI/DLV 功能并行无偶发失败；最终全量完整日志 94/10,656 全绿。

### 4.4 失败、根因与修复记录

- **测试模板字符串转义**：首轮 BRW-10 失败 1 条（`SyntaxError: missing ) after argument list`），原因是在模板字符串里写 `\'` 生成属性选择器，求值后变成未转义单引号；改为双引号属性选择器后通过（测试代码问题，非产品）。
- **`aria-busy` 值**：加载中状态用 `toggleAttribute('aria-busy', true)` 产生空值属性（ARIA 布尔应读作 false）；浏览器测试在加载中等待超时后暴露，改为 `setAttribute('aria-busy', 'true')` / 其他状态移除。
- **按钮 Enter 激活**：`rawKeyDown` 只触发 keydown 监听、不执行原生按钮默认动作；新增 `pressButtonEnter`（`keyDown` 带 `text: '\r'`）验证键盘激活与焦点回输入框。
- **选项数量测试期望**：分页夹具每个文件有 1 条内容行 → 每文件 2 个 option（文件头+行），50 文件 102 个 option、55 文件 112 个；首轮期望 53/58 是漏算行选项，修正测试期望（非产品）。
- **测试文件超限**：`tests/unit/browse/search.rs` 1559 行 > 1500；拆出 `_search_pagination.rs` 并用 `include!` 保持模块路径（`check-code-standards` 恢复 0 超限）。
- **证据自检发现的两处实现问题（已修并重跑）**：① 加载中按钮虽是原生 disabled 但缺少禁用视觉（opacity/描边/hover 未降级）→ `search.css` 补 `.gs-more-btn:disabled`（含 hover 覆盖）；② 第 2 页内容段作为新 `.gs-section` 追加时与第 1 页内容段之间多一条分隔线 → section 增加 `data-gs-section=path|content`，同类型相邻段 margin/padding/border 归零（保持每页整页追加、DOM/选项顺序不变）；修复后重建二进制，implementation 230/230 项检查通过并重拍。
- **feature-map 自动化词表**：分支矩阵「自动化」列写 `性能` 不被受控词表接受（`单元`/`集成`/`浏览器`/…）；改为 `单元 + 集成`，性能基准写在验证映射。
- 全量/复跑失败记录：- **全量日志截断（工具链，已在本次修复）**：首跑全量 222s `ALL LOCAL CHECKS PASSED` 但日志只到 UI-06 且无 `Features:` 汇总；原因是 `tests/run-feature.mjs` 在 `--jobs 3` 大输出后立即 `process.exit()` 丢弃了管道中未刷出的尾部。修复为退出前 `flushOutput()`；其间验证“自然退出”会把残留句柄（子进程测试完成后仍存活）暴露为 609s 全量，最终改为「flush 后显式退出」，全量回到 200s 且日志完整。
- 全量/复跑失败记录：除上述首跑日志截断（测试本身 0 失败、退出码 0）外，最终全量 200s 与 3 轮并行稳定性复跑均 0 失败；未出现本次产品导致的失败或既有偶发失败。

### 4.5 流程

- 开工预检：`node tools/graph/arch-index/preflight.mjs --feature BRW-10 --query 'search pagination cursor load more results append' --path src/server/search.rs --path web/src/global-search/index.ts` → exit 0，输出 feature / impact×2 / ccc search 并写入 `.logs/workflow-usage.log`（`.logs/preflight-pagination.out`）。
- `query.mjs feature BRW-10` → 规范/夹具/单元/集成 + 23 个规范提及源文件，直接包含 `src/server/search.rs`、`query.rs`、`scan.rs`、`web/src/global-search/{index,view}.ts`、`search.css`、单元/集成测试（准确，无漏项）；`impact src/server/search.rs` 与 `impact web/src/global-search/index.ts` → 反向依赖（测试、`scan/snippet/text`、`server.rs`、`app.ts`、`page.rs`）与相关功能点（准确）；`rg` 用于精确断言/字面量盘点（partial/摘要/行链接/分页字段/文案）；`grep` 仅用于过滤日志输出。
- 体验与改进：`ccc search` 本次噪声明显——查询里的 `cursor` 把 `view.ts` 高亮函数局部变量 `cursor` 排到前二，对分页无帮助；`impact`/`ccc` 原文也拉长了 preflight 日志。已给 `preflight.mjs` 增加 `--no-ccc`（feature/impact 已给候选或 ccc 噪声大时跳过语义召回，日志记录 `skipped: --no-ccc`，不静默跳过），并同步 AGENTS 第 10 条、索引辅助开发条目与 `tools/graph/arch-index/README.md`；另实跑 `--no-ccc` 验证（`.logs/preflight-pagination-noccc.out`，exit 0）。结论：`feature`/`impact`/`rg` 是主力，`ccc` 仅作不知落点时的候选召回；下一步若仍无增益，考虑默认跳过、需要时显式开启。
- 协作体验：原型/实现证据由队友并行推进（仅写新证据目录），实现后按最终二进制重跑；期间二进制因 UI 修复重建 4 次（20:15→20:26），证据截图需等实现冻结后重拍。下次可在任务里写明「实现冻结后再跑实现证据」以减少重拍（本次已通过与队友的消息同步解决）。
- 工具链改进（本轮第二个实际改进）：全量日志缺两个 UI 模块与汇总 → 定位 `tests/run-feature.mjs` 的 `process.exit()` 截断管道缓冲；修复为 `flushOutput()` 后显式退出。经验：验收工具自身的输出完整性也要校验（本次通过 `Features:` 汇总行与 94 features 核对发现；后续可在 run-all 收尾断言日志含 `Features: 94` 或检查退出时无残留子进程）。

## 5. 证据索引

- 目录：[`docs/testing/evidence/2026-12-31/global-search-pagination/`](../evidence/2026-12-31/global-search-pagination/)（README 索引）。
- 实现前原型与文案清单（用户已批准直接实现、不逐项审核，作为开工存档）：[`copy-checklist.md`](../evidence/2026-12-31/global-search-pagination/copy-checklist.md)（32 项）、[`prototype/`](../evidence/2026-12-31/global-search-pagination/prototype/)（14 张真实 Chrome 截图：桌面浅色 4 状态 + 深色有更多/失败、390/320 各 4 状态；327 项检查；拟议分页层注入在真实首屏上）。
- 实现后证据：[`implementation/`](../evidence/2026-12-31/global-search-pagination/implementation/)（8 张真实 Chrome 截图：桌面 more/loading/error/end/end-auto/dark，移动 390 more、320 end；230 项检查；真实 `cursor` 第二页、真实滚动自动加载与重试；只对 `cursor` 请求做一次延迟/失败探针）；[`layout-check.json`](../evidence/2026-12-31/global-search-pagination/implementation/layout-check.json)。
- 关键截图：[第一页「已显示 50 个文件」+ 加载更多](../evidence/2026-12-31/global-search-pagination/implementation/desktop-01-more.png)、[加载中：spinner + 正在加载更多… + 按钮 disabled](../evidence/2026-12-31/global-search-pagination/implementation/desktop-02-loading-more.png)、[失败：加载更多失败，请重试 + 重试](../evidence/2026-12-31/global-search-pagination/implementation/desktop-03-load-error.png)、[到底：已显示全部 55 个文件](../evidence/2026-12-31/global-search-pagination/implementation/desktop-04-end.png)。
- 定向日志：`.logs/brw10-pagination-4.log`（BRW-10 129/0）、`.logs/perf-search-pagination.log`（分页基准）、`.logs/preflight-pagination.out` / `.logs/preflight-pagination-noccc.out`（流程预检）。
- 归档：[`run-all-summary.txt`](../evidence/2026-12-31/global-search-pagination/run-all-summary.txt)（全量关键行、Rust/功能/静态计数）、[`perf-search.log`](../evidence/2026-12-31/global-search-pagination/perf-search.log)（分页基准）、[`stability-trials.txt`](../evidence/2026-12-31/global-search-pagination/stability-trials.txt)（3 轮并行复跑）。
- 上一轮全局搜索证据：[`docs/testing/evidence/2026-12-30/global-search/`](../evidence/2026-12-30/global-search/)（本轮为其分页续作）。

## 6. 已知边界、未覆盖项与后续建议

> 以下为首版分页的边界；用户复核调整后的最终边界见 §7.5（文件头→目录页、无「加载更多」按钮、可展开匹配行等以 §7 为准）。

- 排序/总数：每页内 `pathMatch` 优先 + 小写路径升序；跨页按 walk 续接顺序追加，不保证全局有序；无精确总数/页码/上一页/跳页；重新搜索回第一页。
- 非快照：翻页期间文件增删改/重命名会改变 walk 顺序，相邻页可能重复或漏掉某个文件；游标只记录已消费 walk 条目数。
- 单页预读：满页时第 51 个命中的内容检查计入本页 `scannedFiles`（50+1），下一页重新检查并返回（同文件可能读两次）。
- 每页独立预算：可跨多页 5000 文件/3000 ms；大根+稀疏命中可能连续多页 0 条但 `hasMore=true`，前端自动续取（不设页数上限，后端保证游标前进）；`tookMs` 含跳过耗时；不提供进度/总页数。
- 游标绑定范围：绑定 trim 后查询词 + 根挂载前缀（单根恒 `/`、多根 `/<encoded-root>/`），不绑定根物理路径/进程；服务重启后同查询同根前缀仍有效；单根换根目录后旧游标按新树解释跳过量（多根跨根拒绝）。
- 游标错误：空/格式/校验和/跨查询/跨根 → `invalid_cursor`；URL 编码损坏 → `invalid_query`；`--verbose` 日志不脱敏 `cursor`（无查询/路径/内容）；正常客户端不会产生失效游标，若发生「重试」仍会失败，改查询/重新打开即可。
- 零进度：预算在本页首个条目之前触顶时不发游标（`hasMore=false`）；默认 3 秒下仅首条目 readdir/读取本身超 3 秒才可能出现（0 条、`stop=time`，前端按无结果显示，与旧单次行为一致）。
- DOM 随页数增长，未做虚拟列表；自动加载阈值 120px；内容不足一屏时布局后自动检查会继续取下一页。
- 旧 `partial` 语义退休：`partial` 仍返回作诊断（仅 `files`/`time` 为 true），UI 不读取；旧摘要/提示文案不再出现；`data-state` 无 `partial`。
- 未覆盖：真实网络断连/DNS/代理故障；Safari/Firefox 的 IME 与滚动差异（仅 Chromium）；真实服务重启后旧游标续页、单根换根目录后旧游标、极端首条目超时只在单元/HTTP 层覆盖；0 条+hasMore 与加载更多空页用合成响应探针（真实 5,200 文件预算页 1 的 0 条+hasMore 由 `perf-search.mjs` 覆盖，真实 0 条+hasMore 的浏览器自动续取未用真实 5,000 文件根跑，避免慢用例）；未做虚拟列表/页数上限；单页「找到 N 个文件」由现有 7 文件夹具覆盖；390 加载中/失败、320 第一页/加载中、深色失败/到底由集成测试或原型覆盖，未逐张实现截图。
- 后续建议：如真实大根分页出现滚动性能问题，再评估虚拟列表；若想消除单根换根目录后旧游标被接受，可把根物理路径纳入校验和（会改变游标绑定语义，需同步规范/测试）；若 ccc 仍无增益，考虑默认 `--no-ccc`、按需 `.logs` 记录 ccc 候选命中率。

## 7. 用户复核后的交互调整（2026-12-31 晚，最终 UI）

### 7.1 用户要求

用户逐条明确：① 底部「加载更多」那一块不需要，只靠滚动往下加载；② 每条命中的「N 行」显示不要了，没有意义；③ 每个文件只显示前 3 行不符合语义——要全部展示，或者默认 3 行但支持展开显示全部（用户搜索就是要快速找到对应的行）；④ 点击文件头应跳转到该文件所在的**目录页**（定位到这个文件对应的目录位置），而不是打开文件；只有点击文件内部具体某一行时，才跳转到该文件的**源码页**对应行。

### 7.2 实现改动

| 变更点 | 实现 | 测试/证据 |
|---|---|---|
| 文件头 → 父目录页 | `src/server/search.rs`：文件头 `href = Urls::dir(父目录)`（`UrlSpace::dir`；根级文件 `/`、嵌套 `/docs/`、多根 `/alpha/`、`/文档 空间/guide/`）；内容行仍用 `UrlSpace::page(rel)` + `?raw=1#L<n>`/`#L<n>`；`src/server/search.rs` 构建与校验目录 href 前缀 | 单元 href 断言（`_search/inside.md`→`/_search/`、多根 `/alpha/`、`/alpha/`、`/文档 空间/guide/`，根级 `/`）、HTTP 单根/多根、浏览器点击/Enter 文件头打开 `/`、`/docs/` 目录列表；`mainFixture` 断言 header href/label 与内容行 href |
| 匹配行全部返回（上限 200） | `MAX_LINES_PER_FILE` 3 → 200；`scan_content` 返回前 200 条匹配行、`lineCount` 仍为全部；`tests/check-source-contracts.mjs` 同步常量（仍 7 项）；前端 `SEARCH_INITIAL_LINES = 3` 并加入契约 | 单元 `matched_lines_are_returned_up_to_the_cap`（205 行→前 200、lineCount=205）、`path_and_content_ordering...`（5 行文件返回全部 5 条）、响应 shape；HTTP 同；浏览器 5/6 行展开全部 |
| 默认 3 行 + 展开全部/收起 | `web/src/global-search/view.ts`：文件组按 `lines` 全部创建行选项；前 3 行可见并入选项，其余 `hidden` + `data-gs-extra` 且暂不入选项；第 3 行后插入 `button.gs-expand[data-gs-expand][aria-expanded]`（`展开全部`/`收起`）；展开时把隐藏行按 DOM 顺序 splice 进 `options`，收起时移除并把被选中的隐藏行回退到文件头；`index.ts` 处理 `[data-gs-expand]` 与选中索引重算；选项 id 由 `nextOptionId` 分配（隐藏行也占号，按 DOM 顺序连续，展开不重编号）；仅 `lineCount > lines.length` 时展开后显示 `data-gs-cap`「仅显示前 200 行」 | 浏览器：默认 3 行/2 折叠（`ui-many-lines` 5 行）、展开 5 行 +「收起」、方向键到 `gs-opt-6`、收起回退 `gs-opt-1`；分页夹具 m-00 6 行展开/收起与跨页 `options` 计数（105 DOM/102 可见/3 隐藏 → 展开 105）；`source contracts` 锁 `SEARCH_INITIAL_LINES=3` |
| 去掉「N 行」徽标与「仅显示前 3 行」 | `view.ts` 不再创建 `.gs-file-count`，移除 `SEARCH_COPY.more` 固定提示；`search.css` 删除 `.gs-file-count` 相关规则；仅超 200 条时显示动态「仅显示前 200 行」 | 浏览器断言 `.gs-file-count` 数量 0、无固定提示、无「N 行」；CSS 基线仍 596 |
| 去掉「加载更多」按钮/常驻加载区 | `view.ts` 删除 `[data-gs-more]`/`.gs-more-btn`、`loadMore` 文案与禁用逻辑；`.gs-more-wrap` 改为瞬时状态行（`more`/`none` 隐藏）；`index.ts` 仅滚动（≤120px）+ rAF 自动加载；失败时 `[data-gs-more-retry]`「重试」为唯一按钮；失败不自动重试、不抢焦点；重试时先把焦点移回输入框、失败再聚焦「重试」；`search.css` 删除按钮/禁用样式，新增 `.gs-more-retry`（移动端 44px） | 浏览器：第一页/到底无按钮与状态行、加载中 spinner+「正在加载更多…」无按钮+`aria-busy`、失败保留 50 条+「重试」+焦点留输入框、滚动不再重试、重试恢复、新查询/路由变化中止、移动端无按钮；`final/` 证据 14/14 |
| 文件头无障碍名 | `aria-label` 由 `打开 <path>` 改为 `打开 <path> 所在目录`；内容行仍 `打开 <path> 第 <n> 行`；`Enter` 激活当前项（文件头→目录页、内容行→源码页行） | 浏览器 `firstLabel`、方向键 label、Enter 文件头打开 `/`、点击嵌套文件头打开 `/docs/` |
| 证据与文案 | 用户叫停分页原型/证据子智能体（首版原型/截图/文案已过时）；回滚其半成品修改；新增 [`final/`](../evidence/2026-12-31/global-search-pagination/final/README.md)（`build.mjs`、9 张真实 Chrome 截图、`layout-check.json` 14/14）；`copy-checklist.md` 末尾追加「复核调整（最终 UI）」；目录 README 标明 `prototype/`/`implementation/` 为首版存档 | `final/build.mjs` 14/14；`check-doc-links` 通过；原型/实现旧目录保留历史 |
| RUN-09 既有偶发（全量发现，顺带修根因） | 全量 `RUN-09` 1 条失败：`instances cleanup preserves a pending restart request for the live code`。测试先 SIGSTOP 主进程、跑 `instances --json`，但在 `finally` SIGCONT 之后才 `existsSync(restartRequest)`；并行负载下主循环可在 SIGCONT 与断言之间消费掉请求 → 偶发 false。修复：在仍暂停的窗口内读取 `pendingPreserved` 再 SIGCONT（不放宽断言；测试代码竞态，非产品缺陷） | 单独 `RUN-09` 3/3（103/0）；全量复跑见 §7.3 |

### 7.3 验证结果（最终）

- **定向**：`cargo test --test unit_browse --locked` → **79 passed / 0 failed**（+`matched_lines_are_returned_up_to_the_cap`）；`node tests/run-feature.mjs BRW-10 --jobs 1` → **PASS=133 FAIL=0**（HTTP 84 + 浏览器 49；原 129；+4 浏览器断言）；`RUN-09` 单独 → 103/0（3 次）；`MIRADOR_PERF_NO_BUILD=1 node tests/perf-search.mjs` → `passed`（1,002 文件 cold 28ms/warm 21ms；5,000 文件预算页 1 104ms、页 2 7ms 只扫 200 文件；120 文件 50/50/20 各 2/2/1ms）。
- **静态**：typecheck 通过；`check-feature-map` 13/22/94/**1663 分支行**/94 场景；`check-source-contracts` **69**；`check-css-baseline` 18 / **596**；`check-code-standards` 生产 **205** / 测试 **295** / 生产函数 **2489**，超限 0。
- **全量**（最终）：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`**，**192s**（功能集成 167.3s）；Rust **651 passed / 0 failed / 1 ignored**；**94 features / 10,660 assertions**（BRW-10 133、RUN-09 103）；分支行 1663；源码契约 69；CSS 18 / 596；代码规模 205 / 295 / 2489，超限 0；文档链接全量时刻 2893（最终登记后 2895）。
- **证据**：`final/` 14/14 项检查（9 张真实 Chrome 截图）；真实 55 文件分页、滚动自动加载、展开/收起、加载中/失败重试、文件头→目录页、深色、390/320；运行日志 `.logs/pagination-final-evidence.log`。

### 7.4 流程与体验

- 按预检开工：`preflight --feature BRW-10 --query 'infinite scroll loading more status retry file line count badge' --path web/src/global-search/view.ts --path web/src/global-search/index.ts --no-ccc`（exit 0）；文件头→目录页先查 `feature BRW-04`（返回原行定位机制：目录页仅通过 sessionStorage `mirador:dir-return` 在从目录页点击文件后返回时定位；搜索结果进入目录页不写该记录，避免扩大“搜索不写存储”约定，故文件头只链接父目录页）与 `src/server/url.rs` 的 `UrlSpace::dir()`。
- 教训：分页首版原型/文案/实现截图刚刚存档完，用户复核就改了四处交互（按钮去掉、徽标去掉、3 行改为可展开、文件头改跳目录）——这类“先做完整原型/文案/截图存档再等复核”的重流程对快速迭代不划算；用户已叫停该子智能体并同意不再折腾原型。最终改为：实现与测试稳定后，用一份精简 `final/` 脚本一次拍最终状态（9 张/14 检查），旧原型/实现证据标注为首版存档、不重拍。
- 工具：`run-feature.mjs` 日志截断修复与 `preflight --no-ccc` 继续生效；本轮全量发现 `RUN-09` 偶发并修复根因（见 7.2）。

### 7.5 最终边界（替换 §6 对应旧交互）

- 排序/分页/游标/预算/快照等边界与首版相同（§6 除交互外仍适用）：每页内排序、跨页续扫、无总数/页码、非快照、每页独立 5000 文件/3000ms、游标绑定查询+根挂载前缀、0 条+hasMore 续取、重复游标判失败、DOM 随页数增长。
- **文件头只到目录页**：根级文件 → 根首页，嵌套 → 父目录页；不打开文件，也不在目录页自动高亮/滚动到该文件行（目录页沿用 BRW-04 既有返回定位规则，搜索不写 sessionStorage）；纯路径命中没有内容行，只能进目录页；要看文件本身需在目录页再点文件。
- **匹配行展示**：服务端每文件最多 200 条匹配行；前端默认 3 条，可「展开全部/收起」；展开状态不持久化（新查询/关闭/路由变化重置）；折叠的额外行不进入方向键可选序列，展开后按 DOM 顺序加入；选项 id 按 DOM 顺序分配（隐藏行占号）且展开不重编号；收起被选中的隐藏行时选中回退到该文件头；命中 >200 条时展开后提示「仅显示前 200 行」，普通文件无截断提示；无「N 行」徽标、无固定「仅显示前 3 行」。
- **分页交互**：无「加载更多」按钮/常驻加载区；只靠滚动到底（≤120px）+ 内容不足一屏的自动检查加载；加载中瞬时状态行（spinner + 正在加载更多…、`aria-busy`），失败瞬时状态行（错误图标 + 加载更多失败，请重试 + 重试）；失败不自动重试、不抢焦点；重试按钮在加载中隐藏，重试触发时焦点回输入框、失败再聚焦重试；到底隐藏状态行。
- 未覆盖/未截图：>200 条上限提示、嵌套目录文件头 `/docs/`、中文多根目录页、移动端加载中/失败、真实断网/竞态未在本轮 `final/` 截图（由 BRW-10 单元/HTTP/浏览器集成覆盖）；仅 Chromium。

### 7.6 后续建议

- 若真实大根下“默认 3 行”的展开操作仍嫌多，可考虑把默认条数做成 3/5 或记住展开偏好（需评估存储约定）。
- 如希望进入目录页时高亮/滚动到来源文件行，可复用 BRW-04 的 `mirador:dir-return`（需同步“打开搜索不写存储”的规范与负向断言），本轮未做。

### 7.7 复核补充（第二轮：目录页定位高亮 + 收起移到展开末尾）

用户补充两点：① 点击文件头进入目录页时应**高亮该文件并滚动到能看见的位置**（否则不知道文件在哪）；② 展开之后，**「收起」应位于展开内容的结尾处**。

- **实现（目录页定位高亮）**：`web/src/global-search/index.ts` 新增 `rememberDirectoryTarget`：点击/Enter 文件头（`a.gs-file[data-gs-path]`，无修饰键左键）在导航前调用既有 `saveReturnTarget({ dir: 目标目录 pathname, file: 文件名 })`（BRW-04 `mirador:dir-return` 记录，不带 `y`）；目录页挂载时 `takeReturnTarget` 消费记录，`dirrows.flashRow` 对对应 `.dir-row` 执行 `scrollIntoView({ block: 'center' })` 并加 `.is-return` 高亮约 2200ms 后移除；记录消费即删。`view.ts` 文件头增加 `data-gs-path`。内容行与 Meta/Ctrl/Shift/Alt 点击不写；搜索打开/输入/结果不写存储（仅文件头导航写这一条既有返回定位记录）。
- **实现（收起位置）**：`view.ts` 组内 DOM 顺序改为 文件头 → 前 3 行 → 其余匹配行（`hidden`）→（超限提示，`hidden`）→ 展开/收起按钮；折叠时「展开全部」紧跟前 3 行，展开后按钮位于全部匹配行（及超限提示）之后的组末尾并显示「收起」；选项顺序/ID（隐藏行占号、展开不重编号）、选中回退文件头、方向键可达新行均不变；`toggleExpanded` 无需改动（按钮随 DOM 顺序落到末尾）。
- **测试**：BRW-10 浏览器新增/更新：Enter 文件头进入 `/` 后 `.dir-row[data-file="星舟-笔记.txt"].is-return` 在视口内且记录已消费；点击 `docs/guide.md` 文件头进 `/docs/` 高亮 `guide.md`；分页第 2 页远端 `m-50.txt` 文件头进 `/` 后该行 `.is-return` 居中可见、`.content-card` `scrollTop > 0`、约 2.4s 后高亮清除；`ui-many-lines` 展开后按钮为组末元素且在最后可见行之后（默认 3 行 → 展开 5 行 → 收起回 3 行）；`audit` 断言 localStorage 为空且 `mirador:dir-return` 无残留。BRW-04 规范同步：行为新增「全局搜索文件头」写记录说明、分支矩阵新增「搜索文件头 → 目录」行（分支行 1663→1664）、验证映射与边界；`tests/README.md` 不变（契约计数不变）。
- **证据**：`final/` 重拍并更新为 **15/15** 项检查、9 张截图（`desktop-02-expanded-all.png` 显示「收起」在展开末尾；`desktop-06-directory-listing.png` 显示 `/` 列表滚动到 `m-50.txt` 并高亮该行）；`copy-checklist.md` 与证据 README 同步。
- **最终验收（覆盖 §7.3）**：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`**，**220s**（功能集成 172.6s）；Rust **651 passed / 0 failed / 1 ignored**；**94 features / 10,662 assertions**（BRW-10 135、BRW-04 52、RUN-09 103）；分支行 1664；源码契约 69；CSS 18 / 596；代码规模 205 / 295 / 2490，超限 0；文档链接全量时刻 2900（最终 2900）。
- **最终边界补充**：目录高亮约 2200ms（受 rAF/负载影响几十毫秒偏差），靠近目录末尾时受最大滚动范围限制可能无法精确居中（BRW-04 既有边界）；目录为空/找不到行时不高亮（既有）；Meta/Ctrl/Shift/Alt 打开新标签不写记录；记录只存在于当前标签页 sessionStorage，跨标签不共享；搜索不存查询/结果。展开后「收起」在组末；命中 >200 条时「收起」前显示「仅显示前 200 行」。
