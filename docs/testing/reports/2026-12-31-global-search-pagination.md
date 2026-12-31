# 全局搜索分页（BRW-10）— 2026-12-31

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
| 文档/证据/计费 | `docs/features/browse/search/BRW-10.md`（行为/分支矩阵 1660→1663 行/验证映射/边界）、`tests/fixtures/browse/search/BRW-10/README.md`、`tools/arch-index/preflight.mjs`（`--no-ccc`）、`tools/arch-index/README.md`、`AGENTS.md`、`CHANGELOG.md`、报告/证据/索引 | `check-feature-map.mjs`（1663 分支行）、`check-doc-links.mjs`、`check-code-standards.mjs`、`check-source-contracts.mjs`、`check-css-baseline.mjs` |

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

- 开工预检：`node tools/arch-index/preflight.mjs --feature BRW-10 --query 'search pagination cursor load more results append' --path src/server/search.rs --path web/src/global-search/index.ts` → exit 0，输出 feature / impact×2 / ccc search 并写入 `.logs/workflow-usage.log`（`.logs/preflight-pagination.out`）。
- `query.mjs feature BRW-10` → 规范/夹具/单元/集成 + 23 个规范提及源文件，直接包含 `src/server/search.rs`、`query.rs`、`scan.rs`、`web/src/global-search/{index,view}.ts`、`search.css`、单元/集成测试（准确，无漏项）；`impact src/server/search.rs` 与 `impact web/src/global-search/index.ts` → 反向依赖（测试、`scan/snippet/text`、`server.rs`、`app.ts`、`page.rs`）与相关功能点（准确）；`rg` 用于精确断言/字面量盘点（partial/摘要/行链接/分页字段/文案）；`grep` 仅用于过滤日志输出。
- 体验与改进：`ccc search` 本次噪声明显——查询里的 `cursor` 把 `view.ts` 高亮函数局部变量 `cursor` 排到前二，对分页无帮助；`impact`/`ccc` 原文也拉长了 preflight 日志。已给 `preflight.mjs` 增加 `--no-ccc`（feature/impact 已给候选或 ccc 噪声大时跳过语义召回，日志记录 `skipped: --no-ccc`，不静默跳过），并同步 AGENTS 第 10 条、索引辅助开发条目与 `tools/arch-index/README.md`；另实跑 `--no-ccc` 验证（`.logs/preflight-pagination-noccc.out`，exit 0）。结论：`feature`/`impact`/`rg` 是主力，`ccc` 仅作不知落点时的候选召回；下一步若仍无增益，考虑默认跳过、需要时显式开启。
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
