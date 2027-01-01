# 搜索双范围（名称 / 内容，BRW-12）— 2026-12-31

> 本报告记录用户要求按 JetBrains 模式重构搜索：**一个搜索框 + `名称`（默认）/ `内容` 两个范围标签**；文件与文件夹都只做「定位到父目录并高亮」；无范围提示行；`scope=all` 仅保留 API 兼容。前批范围对齐/目录命中（`2026-12-31-global-search-scope.md`）与分页批（`2026-12-31-global-search-pagination.md`）的引擎/分页/定位规则继续适用。

## 1. 用户要求与最终决策

1. 用户比较后选择 **JetBrains 式双车道**：「名称」只找文件和目录名（目录作为正常命中并靠前），「内容」只搜文件内容（无目录行/无仅路径项）。
2. 交互简化（用户明确）：**不要行内「打开 / 进入 / 定位」按钮或行尾小按钮**——名称范围里文件与文件夹都只做「回父目录并高亮该行」（沿用 `mirador:dir-return`）。
3. 原型反馈：**名称/内容标签下方不要范围提示行**（删除 `.gs-scope`），标签下方直接是结果区。
4. 其他：两标签、默认名称、无「全部」标签；名称范围全局排序（名称层级 → 深度 → 路径）+ 偏移分页；内容范围保持页内排序 + walk 续接 + 预算/滚动加载；标签切换保留关键词/立即请求/取消在途/重置/焦点回输入框；标签上 `←`/`→` 可切换；内容摘要用「个文件」、名称用「个结果」；不额外加回尾斜杠匹配；新增功能点 BRW-12，调整 BRW-10/11。

## 2. 流程（索引预检）

- `node tools/graph/arch-index/preflight.mjs --feature BRW-10 --query 'search scope name content cursor ranking pagination tabs switch' --path src/server/search.rs --path src/server/search/cursor.rs --path src/server/search/query.rs --path web/src/global-search/view.ts --path web/src/global-search/index.ts --no-ccc`（`.logs/preflight-dual-scope.out`）：命中 BRW-10 规范与 25 个相关文件，确认落点 `scan.rs`/`query.rs`/`cursor.rs`/`search.rs`/`global-search/{view,index}.ts`/`search.css`，影响 BRW-10、BRW-11、BRW-12（新增）、BRW-04（定位记录复用）与交付计数/夹具/集成/性能/证据。
- 调查阶段另跑 BRW-01/BRW-10 目录命中预检（见前批报告）；本批预检一次通过。

## 3. 设计、原型与实现映射

| 环节 | 内容 | 落点/证据 |
|---|---|---|
| 设计 | v1 → 简化（去掉小按钮、文件/目录都只定位）→ 去掉范围提示行 | `.logs/design/jetbrains-search-mode.md`（本地过程稿） |
| 原型 | 9 张关键状态（名称空态/结果/定位、内容结果/展开/无结果、深色、390/320）；真实页面 + 注入原型 DOM + Chrome | `evidence/2026-12-31/global-search-scopes/prototype/`（含已确认文案清单） |
| 范围解析/游标 | `SearchScope`（all/name/content）、`parse_scope`（缺省 all、重复取最后、`%73cope`、畸形→invalid_query、空/未知→invalid_scope）；`v2.<scope>.<n>.<checksum>` 绑定 scope/查询/根/位置，旧 v1 失效 | `query.rs`、`cursor.rs`；单元 `scope_query_parameter_is_validated`、游标测试；HTTP `_search-12-http.mjs`、`_search-10-http.mjs` |
| 名称扫描 | `scan_names_page`：全树只走路径（不读内容），隐藏/生成/空目录/链接/特殊/非标准名规则同前；路径子串命中；全局排序（basename 完全>前缀>子串>仅路径 → 深度 → 小写路径 → 原路径）；50 条/页偏移分页；3s 时间保护（`partial=true`/`stop=time`/无游标）；`scannedFiles` 仅元数据遍历的普通文件数 | `scan.rs`；单元 `name_scope_*`；HTTP/浏览器 BRW-12；`perf-search.mjs` |
| 内容扫描 | `scan_content_page`：复用 walk/预算/游标/50 页；只返回 `line_count>0` 普通文件（无目录/无仅路径/无二进制内容）；页内按小写路径（无 pathMatch 段） | `scan.rs`；单元 `content_scope_*`；BRW-12 集成；BRW-10 浏览器 |
| 响应 | `scope` 分派；名称 item `kind/path/href(父目录)/pathMatch=true/lineCount=0/lines=[]`；内容 item 文件组（父目录 href + 源码页行）；顶层字段不变 | `search.rs`；单元/HTTP |
| 前端标签/切换 | `SearchScope`、`SEARCH_COPY.name/content`、`createSearchShell` 标签条（`role=tablist/tab`、`aria-selected`、`aria-controls`、`data-gs-scope`）、`applyScope`、`switchScope`（保留查询/立即请求/取消在途/重置/焦点回输入框）、标签 `←`/`→`、空查询只换文案；**删除 `.gs-scope` 提示行** | `web/src/global-search/{view,index}.ts`、`styles/search.css`；浏览器 BRW-12/10 |
| 前端结果 | 名称：单一 path 段（目录单行 + 文件单行组，无内容行/展开/徽标）；内容：单一 content 段（文件组，默认 3 行 + 展开全部/收起，收起在末尾）；摘要按范围（名称「个结果」/内容「个文件」）；键盘提示按范围（`Enter 定位`/`Enter 打开`）；无行内按钮 | `view.ts`；浏览器 BRW-10/11/12；证据 `final/` |
| 复用不变 | 点文件行/目录行 → 父目录 + `mirador:dir-return` 高亮约 2.2s；内容行 → 源码页行；展开/收起、选中回退、滚动加载、失败重试、空页续取、移动端/主题/打印、无存储/URL、非标准名排除、隐藏/生成纳入 | BRW-10（130）、BRW-11（39）、BRW-12（39）浏览器集成；BRW-04 |

## 4. 验证

### 4.1 定向

- `cargo test --test unit_browse --locked` → **89 passed / 0 failed**（BRW-10 旧 79 + BRW-11 4 + BRW-12 6；游标测试升级为 v2 scope 绑定）。
- `node tests/run-feature.mjs BRW-10 --jobs 1` → **130 / 0**（HTTP 83 + 浏览器 47；约 12s；UI 重写：默认名称 + 内容范围 + 展开/收起 + 内容行/文件头定位 + name/content 分页 + 失败重试 + 合成空页 + 移动端/主题）。
- `node tests/run-feature.mjs BRW-11 --jobs 1` → **39 / 0**（HTTP 21 + 浏览器 18；名称范围目录命中/定位/空/中文/远端/390px）。
- `node tests/run-feature.mjs BRW-12 --jobs 1` → **39 / 0**（HTTP 21 + 浏览器 18：scope 校验/绑定、名称排序与偏移分页、内容-only、标签/切换/键盘/文案/移动端）。
- `MIRADOR_PERF_NO_BUILD=1 node tests/perf-search.mjs` → 通过：small 1,004 文件；名称范围 `node_modules` 目录优先/href、`needle-token` 仅 1 个路径命中、2ms/1ms；内容范围 6 个内容文件（无目录/无 path-only huge）；5,000 文件预算页 1 104ms / 页 2 11ms；120 文件 all/名称/内容 均 50/50/20，各页 0–3ms（all 2/2/1、名称 1/0/0、内容 2/3/1）。
- **真实仓库根（约 5.6 万普通文件）**：名称范围 `fixture` 首跑 636ms（冷）后续 214ms、`docs` 204ms、`global-search-scope` 206ms、第 2 页 197ms（`scannedFiles` 56,135，仅元数据）；内容范围 `fixture` 221ms；`all` 104ms。名称范围每次翻页重走路径、无服务端缓存（0.2–0.6s/页，不做缓存）。
- 实现证据：`node docs/testing/evidence/2026-12-31/global-search-scopes/final/build.mjs` → **10/10 检查、8 张截图**（真实二进制 + 真实 Chrome，无 DOM 注入/无探针）。
- 全量首跑：`rust clippy` 停在新增 `tests/unit/browse/_search_scopes.rs` 的 2 个 lint（`needless_lifetimes`、`comparison_to_empty`），属本批新增测试问题；修正后 `cargo clippy --all-targets --locked -- -D warnings` 通过，全量复跑全绿（299s），无其他失败。
- 迭代中修正：BRW-11 组顺序按名称排序（`docs/guide.md` 深度浅于 `docs/features/a.txt`）；BRW-10 页面测试文件名需同时命中名称查询、Markdown 行链接带 `?raw=1`、合成内容页先切内容范围；BRW-12 Markdown 行链接同理；证据脚本内容行数/内容无结果先切范围。均为测试/证据断言修正，非实现缺陷。

### 4.2 全量验收

`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（299s；功能集成 178.0s）**；Rust **661 passed / 0 failed / 1 ignored**；**96 features / 10,735 assertions**（BRW-10 130、BRW-11 39、BRW-12 39）；分支行 **1686**；集成场景 **96**；源码契约 **69**；CSS 18 / 596；代码规模 生产 **205** / 测试 **302** / 生产函数 **2509**（新增 `_search_scopes.rs`、`_search-12-http.mjs`、`_search-12-ui.mjs`、`_search-10-pages.mjs`；新增 18 生产函数），超限 0；文档链接 **2993**（全量运行时刻 2991）。

## 5. 证据

- `docs/testing/evidence/2026-12-31/global-search-scopes/`：`README.md`、`prototype/`（已批准原型 9 张 + 文案清单）、`final/`（实现后 8 张 + 10/10 检查 + `layout-check.json`）、`final/run-all-summary.txt`（全量 299s 摘录）、`final/perf-search.log`（性能基准输出）。
- 前批范围对齐/目录命中证据 `global-search-scope/` 与分页批 `global-search-pagination/final/` 保留为历史存档，已在各自 README 标注被本批双范围 UI 取代。

## 6. 已知边界与未覆盖

- 名称范围每页全树路径遍历（不读内容、无索引/无缓存）；演示根 0.2–0.6s/页；更大根受 3s 时间保护（`partial=true`/`stop=time`/`hasMore=false`，UI 不提示，可能不完整；单元用零预算覆盖，未做真实超时注入）；匹配为字面子串（非模糊/ML），不加尾斜杠匹配；同层不按类型硬排；全局排序在页内先收集全部路径命中（仅字符串、不读内容，无单独数量上限，受 3 秒保护）。
- 名称范围文件/目录都只定位（不提供打开文件/进入目录）；要打开文件需在定位到的目录中再点；内容范围保持文件头定位、内容行打开源码页行。
- 内容范围无目录/无仅路径项；二进制/媒体/PDF/归档/超大文件只在名称范围按名字出现；内容仍只搜文本候选 ≤2 MiB；路径与内容都命中的文件按内容命中返回（`pathMatch` 保留真实值作诊断）。
- `scope=all` 仅兼容/诊断 API（UI 不暴露）；旧 `v1` 游标失效；游标绑定 scope/query/根挂载前缀/位置；切换范围不缓存另一范围结果，关闭重开回名称范围；空页续取/失败重试只存在于内容范围。
- 标签样式与文案在原型阶段确认；按反馈删除范围提示行（原 `.gs-scope`）；目录/文件定位复用 BRW-04 记录（每目录 1 条、24 条上限、10 分钟 TTL；父目录不可读/目标行不存在降级；列表末端可能无法精确居中）。
- 浏览器只覆盖 Chromium；名称范围 3 秒超时分支不注入真实故障；证据 `final/` 未逐张截取失败/加载/无结果/移动端全部状态（由 BRW-10/11/12 集成与合成探针覆盖）。

## 7. 与历史批次关系

- 功能点 95→96（BRW-12）、分支行 1664→1686、集成场景 95→96、Rust 测试 655→661、断言 10,700→10,735、测试文件 298→302、生产函数 2491→2509、文档链接 2993（全量时刻 2991）；历史批次数值保留在各批记录中，当前总数以本报告与 `AGENTS.md` 基线为准。
- BRW-10 的 `all` 引擎/范围/预算/分页规则、BRW-11 目录命中与定位、BRW-04 返回定位记录不变；前端由单列表混合改为「名称 / 内容」双范围（默认名称、无提示行、内容摘要「个文件」）。
