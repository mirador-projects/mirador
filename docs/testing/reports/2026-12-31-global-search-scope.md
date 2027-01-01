# 搜索范围对齐目录页 + 目录名命中（BRW-10 / BRW-11）— 2026-12-31

> 本报告记录 2026-12-31 晚第二批搜索调整：**搜索范围/匹配规则与目录页显示一致（BRW-10）**，并新增**目录名本身可被搜索命中并定位到父目录**的功能点（BRW-11）。分页、滚动加载、展开/收起、文件头定位等前批行为不变，见 [2026-12-31-global-search-pagination.md](2026-12-31-global-search-pagination.md)。

## 1. 用户要求与确认口径

用户要求「搜索的规则和目录渲染的显示的文件的规则保持一致」，先询问目录显示文件的规则；在得到逐条规则与差异后确认：

1. **范围全量**：递归当前根下全部真实目录，不再按名字跳过隐藏目录（`.hidden`/`.git` 等）与生成目录（`node_modules`/`target`/`dist`/`build`/`__pycache__`/`venv`）。
2. **符号链接当普通文件**：不跟随、不解析目标；文件链接/目录链接只按路径命中，不读链接目标内容；目录链接不遍历。
3. **归档当普通文件**：`.zip`/tar/7z 等只按路径命中，不读内容、不进入归档内部。
4. **二进制/媒体/PDF/超大文件**：只按文件名/路径匹配，不做文本内容搜索；内容仍只搜文本候选且 2 MiB 上限不变。
5. **排序不跟着目录页改**：保留搜索现有排序（页内 path 命中优先 + 小写路径升序，跨页游标续接）。
6. **非标准文件名不支持**：非 UTF-8 名称、含反斜杠或 NUL 的路径继续排除（目录页照常显示，属已知差异）。
7. **目录本身作为新功能**：支持目录名的命中；点击目录结果与文件头一样定位到该目录（文件夹）在父目录列表中的位置（滚动居中并短暂高亮）；不进入目录本身。

用户确认上述口径后开工；实现前复述并得到「对」。

## 2. 流程（索引预检）

- `node tools/graph/arch-index/preflight.mjs --feature BRW-01 --query 'directory listing entries hidden files symlinks archives sort folders first display rules' --path src/server/browse.rs --path web/src/islands/dirrows.ts --no-ccc`（`.logs/preflight-dir-display.out`）：确认目录页显示规则（BRW-01 规范 + `list_dir_with`/`rows.rs`/`dirrows.ts`）——无默认忽略列表、隐藏/生成目录照常显示、符号链接/特殊条目按文件行、归档容器为文件行、目录优先排序；据此逐条对照搜索差异。
- `node tools/graph/arch-index/preflight.mjs --feature BRW-10 --query 'search path match relative path directory hit folder name pathMatch walk files only' --path src/server/search/scan.rs --no-ccc`（`.logs/preflight-dir-hit.out`）：确认当前搜索只返回文件、路径命中按文件相对路径子串（`scan.rs:184`），目录本身不命中；实机查询验证无目录结果。
- `node tools/graph/arch-index/preflight.mjs --feature BRW-10 --query 'search walk scope hidden dirs skip symlink special files archive path match directory hit folder result' --path src/server/search/scan.rs --path src/server/search/text.rs --path web/src/global-search/view.ts --path web/src/global-search/index.ts --no-ccc`（`.logs/preflight-search-scope.out`）：候选 `scan.rs`/`text.rs`/`search.rs`/`view.ts`/`index.ts` 与 23 个相关文件；确认落点、影响面（BRW-10、BRW-11、BRW-04 目录返回定位、BRW-01 规范、交付计数/夹具/集成）与测试范围。
- 前批已预检 BRW-04（`.logs/preflight-dir-return.out`）；本批复用既有 `return-position.ts`/`dirrows.ts` 记录与高亮机制，未改目录页代码。索引帮助定位，最终改动以规范/测试为准。

## 3. 改动与测试映射

| 变更 | 实现 | 测试/证据 |
|---|---|---|
| 全量目录范围 | `src/server/search/scan.rs`：删除 `SKIP_DIRS` 与 `filter_entry(skip_dir)`，`WalkDir::follow_links(false).sort_by_file_name()` 遍历全部真实目录（含隐藏/生成目录）；仅普通文件读内容/计数 | 单元 `scope_matches_directory_listing_hidden_generated_links_and_special_files`；HTTP `_search-10-http.mjs`（隐藏/生成文件命中、`scannedFiles=11`）；`perf-search`（small 1,004 文件、隐藏/生成文件命中） |
| 符号链接/特殊/归档/二进制仅路径 | `scan.rs`：目录/普通文件/链接/特殊条目分支；非普通文件只做路径匹配、不读内容、不计数；`text.rs` 内容候选/2 MiB 不变 | 单元（链接/符号链接目录/FIFO/socket/外部目标不泄漏）；HTTP `_search-11-http.mjs`（binary/png/链接）；证据画面 `desktop-04` |
| 目录名命中（BRW-11） | `scan.rs`：`HitKind`/`ScanHit.kind`；目录命中 `path_match`、`line_count=0`、`lines=[]`、空目录可命中、根不命中；`search.rs`：item 增加 `kind`，`href` = 父目录页（`UrlSpace::dir(parent)`），目录 `lines=[]`；每页 50 条（文件+目录合计）；游标仍按 walk 条目；`scannedFiles` 只数普通文件 | 单元 `tests/unit/browse/_search_dir_hits.rs`（4 个测试：匹配/空目录/根、55 目录分页 50+5、`.zip` 真目录/链接目录/归档、HTTP JSON/href/多根父目录）；HTTP `_search-11-http.mjs`（21 条，含 55 目录分页、多根 `/alpha/`、`/alpha/docs/`） |
| 前端目录结果行 | `web/src/global-search/view.ts`：`SearchItem.kind`、`buildDirectoryRow`（`a.gs-item.gs-dir[role=option]`、folder 图标、`<path>/`、`aria-label=打开 <path> 的上级目录`、`data-gs-path`、父目录 href、`<mark>` 高亮、无内容行/展开）、`appendSections` 混排、`isSearchResponse` 校验 `kind` 与目录约束；`index.ts` 既有 `rememberDirectoryTarget` 对目录行同样生效（`data-gs-path` 最后一段）；`search.css`：`.gs-dir` 与 `.gs-file` 同高 | 浏览器 `_search-11-ui.mjs`（18 条：单行目录行、混排、点击根级/嵌套/空/中文/远端 `m-35` 进入父目录并居中高亮且记录消费、高亮 2.2s 后清除、Enter、文件头仍高亮文件行、390px）；证据 11/11 |
| 文案与摘要 | `view.ts`：占位符/无障碍名「搜索文件名、目录名和内容」；范围说明「当前目录 · 含隐藏/生成目录 · 文件名、目录名与文本内容」；空态/无结果含目录；摘要「找到/已显示/已显示全部 N 个结果」（文件+目录合计） | 浏览器 `_search-10-ui.mjs`（新文案/摘要）与 `_search-11-ui.mjs`；文案清单 [`copy-checklist.md`](../evidence/2026-12-31/global-search-scope/copy-checklist.md)；证据 `desktop-01` |
| 规范/夹具/文档 | 新增 `docs/features/browse/search/BRW-11.md`、`tests/fixtures/browse/search/BRW-11/`、taxonomy + 集成场景；`BRW-10.md`（扫描范围/目录命中/排序分页/响应/前端/键盘/矩阵/验证/边界）；`BRW-04.md`（搜索文件头/目录行写记录、分支行改「搜索文件头/目录行 → 目录」）；`BRW-01.md`（范围一致性说明）；`BRW-10` 夹具与 README；`docs/architecture.md`、`tests/README.md`、`docs/features/delivery/quality/DLV-05.md`、`CHANGELOG.md`、`AGENTS.md` | `check-feature-map`（95 features / 1673 分支行 / 95 集成场景）；`check-doc-links`；交付计数测试 94→95；文档链接计数见 §4 |
| 证据 | 新增 `docs/testing/evidence/2026-12-31/global-search-scope/`（真实二进制 + Chrome、6 张截图、11/11 检查、文案清单、README）；分页批 `final/` 与 `copy-checklist.md` 标注为历史存档并指向本批 | `node docs/testing/evidence/2026-12-31/global-search-scope/build.mjs` |
| 交付计数与测试组织 | 新增 BRW-11 单元模块 `brw_11_directory_hits`（`_search_dir_hits.rs`）与集成 `_search-11-http.mjs`/`_search-11-ui.mjs`；`tests/unit/delivery/quality.rs`、`tests/integration/delivery/quality.mjs` 功能点数 94→95；`tests/perf-search.mjs` 适配新范围并增加目录命中检查 | 全量验收 §4 |

## 4. 验证

### 4.1 定向

- `cargo test --test unit_browse --locked` → **83 passed / 0 failed**（BRW-10 的 79 含重写后的范围测试 + BRW-11 的 4 个目录命中测试）。
- `node tests/run-feature.mjs BRW-10 --jobs 1` → **134 / 0**（HTTP 83 + 浏览器 51；16.7s；原 135：移除 3 条“目录被跳过”负向断言，新增范围/隐藏生成命中与 `kind` 断言）。
- `node tests/run-feature.mjs BRW-11 --jobs 1` → **39 / 0**（HTTP 21 + 浏览器 18；11.7s；新功能点，首跑即过）。
- `MIRADOR_PERF_NO_BUILD=1 node tests/perf-search.mjs` → 通过：small 完整扫描冷 28ms / 暖 21ms、`scannedFiles=1004`（隐藏/生成目录纳入，命中 7 文件）；目录命中 `node_modules` → dir+file 两条、href `/small/` 与 `/small/node_modules/`；5,000 文件预算页 1 105ms / 页 2 7ms（跳过 5,001 条目只扫 200 文件）；120 文件 50/50/20 各 2/3/2ms；游标错查询 400。
- `node docs/testing/evidence/2026-12-31/global-search-scope/build.mjs` → **11/11 检查、6 张截图**（目录行/父目录高亮/隐藏生成目录/仅路径命中/空目录/390px/深色）。

### 4.2 全量验收

`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（294s；功能集成 174.0s）**；Rust **655 passed / 0 failed / 1 ignored**；**95 features / 10,700 assertions**；分支行 **1673**；集成场景 **95**；源码契约 **69**；CSS 18 / 596；代码规模 生产 **205** / 测试 **298** / 生产函数 **2491**（新增 `_search_dir_hits.rs`、`_search-11-http.mjs`、`_search-11-ui.mjs` 与 2 个生产函数），超限 0；文档链接 **2942**（全量运行时刻 2942；以最终 `check-doc-links` 为准）。

### 4.3 真实仓库根探测（范围一致后的性能边界）

演示根为仓库本身（`target/`、`.git/`、`web/node_modules/` 等均纳入），约 **51,050** 个普通文件：

| 查询 | 页数（前端翻到底） | 结果条数 | API 累计耗时 | 说明 |
|---|---:|---:|---:|---|
| `搜索` | 14 | 251（全文件） | 7.3s | 命中多；50 条/页懒加载，实际用户只等首页 |
| `zzzz-nonexistent-zzzz` | 11 | 0 | 3.0s | 无命中：前端按 BRW-10 空页续取，约 3 秒后显示无结果 |
| `target` | 20+（探测上限） | 1,000+（含 164 目录） | 0.5s（20 页） | 路径命中多，目录条目计入结果 |
| `docs` | 20+（探测上限） | 1,000+（含 108 目录） | 0.4s（20 页） | 目录与文件混排 |

结论：全量范围按既定 5000 文件/页、3000ms/页、50 条结果/页预算工作；真实大根无命中查询需约 3 秒（11 页自动续取），命中多的查询按页懒加载；分页/预算常量未改。已写入 BRW-10 边界。

### 4.4 门禁

`check-feature-map` 95 features / 1673 分支行 / 95 集成场景；`check-source-contracts` 69；`check-css-baseline` 18 / 596；`check-code-standards` 205 / 298 / 2491；`check-doc-links` 2944；`cargo fmt --check`、clippy、`git diff --check` 均通过（全量内）。

## 5. 证据

- [`docs/testing/evidence/2026-12-31/global-search-scope/`](../evidence/2026-12-31/global-search-scope/)：[`README.md`](../evidence/2026-12-31/global-search-scope/README.md)、[`build.mjs`](../evidence/2026-12-31/global-search-scope/build.mjs)、[`layout-check.json`](../evidence/2026-12-31/global-search-scope/layout-check.json)、6 张 PNG（`desktop-01-dir-hit`、`desktop-02-dir-highlight`、`desktop-03-scope-hidden-generated`、`desktop-04-path-only`、`desktop-05-dark`、`mobile-390-01-dir-hit`）、[`copy-checklist.md`](../evidence/2026-12-31/global-search-scope/copy-checklist.md)、`run-all-summary.txt`。
- 分页批证据 [`global-search-pagination/final/`](../evidence/2026-12-31/global-search-pagination/final/) 保留为历史存档（其范围说明/摘要「个文件」已被本批更新）；最新 UI 证据以 `global-search-scope/` 为准。

## 6. 已知边界与未覆盖

- 搜索范围与目录页一致但**非标准文件名仍排除**（非 UTF-8、含反斜杠/NUL 的条目及其子树）：目录页会显示，搜索不返回；用户已确认暂不支持。
- **根目录本身不是命中**；空目录可命中；目录按相对路径子串匹配（搜 `docs` 也命中 `docs/features` 等后代）；真实目录名以 `.zip` 结尾仍是目录命中；符号链接目录不遍历、归档内部不搜索。
- 符号链接/归档/二进制/媒体/PDF/超大文件/特殊条目只按路径命中，不读内容/不计数；内容搜索仍是文本候选 + 2 MiB 上限；非文本内容不匹配。
- 目录命中与文件头共用 `mirador:dir-return`（`{dir, file: 文件/目录名}`）：每目录 1 条、24 条上限、10 分钟 TTL（BRW-04 既有规则）；点击进入的是父目录列表，不进入目录；修饰键/中键不写；父目录不可读/目标行不存在时按 BRW-04 降级（无高亮）；靠近列表末端可能无法精确居中。
- **大根开销**：全量纳入 `.git`/`target`/`node_modules` 后，真实仓库根约 5.1 万文件；无命中查询约 3s（11 页空页续取），命中多的查询按页懒加载；预览/分页常量未改；空页续取没有前端页数上限（后端保证游标前进）。极端多空目录场景可能先触发 `time` 预算而单页 0 条，再按空页续取。
- 目录条目计入每页 50 条上限与 walk 续扫位置，但不计入 `scannedFiles`；每页 5000 文件预算只数普通文件；时间预算仍覆盖目录条目。
- 分页跨页仍按 walk 续接顺序追加（非全局有序、非快照）；目录与文件同池按 `pathMatch` + 小写路径升序。
- 浏览器证据与集成只覆盖 Chromium；未单独对中键/Meta 点击做浏览器断言（由无修饰键守卫与 BRW-04/BRW-10 既有断言覆盖）；远端滚动/键盘 Enter/空目录/中文目录由 BRW-11 浏览器集成覆盖，证据目录只截取核心状态。
- 旧分页批截图中的范围说明/摘要文案已过时，仅作历史存档；旧原型/实现目录不重拍。

## 7. 与历史批次关系

- BRW-10 搜索分页首版/交互调整/复核补充（`2026-12-31-global-search-pagination.md` §1–§7.7）行为除本报告 §3 所述外不变；本批不改分页/滚动加载/展开收起/文件头定位逻辑（文件头仍写入/消费 `mirador:dir-return`，目录行复用同一机制）。
- 计数变更：功能点 94→95（BRW-11）、分支行 1664→1673、集成场景 94→95、Rust 测试 651→655（+4 BRW-11 单测；交付计数断言不变）、断言 10,662→10,700、测试文件 295→298、生产函数 2489→2491（+2）；历史批次数值保留在各批记录中，当前总数以本报告与 `AGENTS.md` 基线为准。
