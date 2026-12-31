---
id: BRW-12
fixture: tests/fixtures/browse/search/BRW-12
unit: tests/unit_browse.rs::search::brw_12_search_scopes
integration: tests/integration/browse/search.mjs
---

# BRW-12 搜索范围：名称 / 内容（JetBrains 式双车道）

## 行为

**入口与标签。** 搜索浮层保留一个输入框（顶栏触发 / `Ctrl/Cmd+K`），输入框下方是**两个范围标签**：`名称`（默认）与 `内容`（`role="tablist"` `aria-label="搜索范围"`，两个 `role="tab"`，`aria-selected`、`aria-controls="gs-results"`、`data-gs-scope=name|content`；选中态 primary 文字 + 2px 下划线，无图标/无计数；移动端 ≥44px 高）。**标签下方不再有范围提示行**（原 `.gs-scope` 删除）。每次打开默认 `名称`；切换标签保留关键词、立即请求（不重新输入/不等 300ms 防抖）、取消在途请求、重置列表与选中/滚动/展开状态，并把焦点移回输入框；在标签上 `←`/`→` 可切换（切换后焦点回输入框）；不占用输入框 `Tab`，不新增输入框内快捷键。空查询切换只换占位符/空态文案，不发请求。不写 URL/存储/历史；关闭/路由变化中止请求与分页。

**名称范围（默认；JetBrains Go to File 模式）。** 只按**名称/路径**找文件与目录（无内容搜索）：
- 匹配：相对路径（`<path>`，不含尾 `/`）的字面量子串、不区分大小写（Unicode 小写映射）；范围与现有目录页一致（全部真实目录含隐藏/生成目录、空目录；符号链接/特殊条目/归档容器仅自身路径、不进入归档内部；根目录本身不命中；非 UTF-8/含反斜杠/NUL 排除）。不额外做尾斜杠匹配（`fixture/` 不命中 `fixture` 目录本身；`fixture/` 可命中其下含该子串的后代/文件）。
- 排序（**全局**）：① 名称层级（basename：`T0` 完全相等 → `T1` 前缀 → `T2` 子串 → `T3` 仅路径包含）→ ② 路径段数越少越前 → ③ 小写相对路径升序 → ④ 原路径 tie-break。无模糊匹配/ML，不按类型硬排（目录因精确/前缀/浅路径自然靠前；目录在其子树前）。例：`fixture` 命中 `fixture`（T0）、`fixture-dir`/`tests/fixtures`（T1）先于 `.logs/...fixture...`（T2）与 `fixture/readme.md`（T3）；`docs` 在仓库根首条是 `docs/`。
- 结果行：目录行 `a.gs-item.gs-dir[role=option]`（folder 图标、`<path>/`、`<mark>`、`aria-label="打开 <path> 的上级目录"`）；文件行 `a.gs-item.gs-file[role=option]`（draft 图标、`<path>`、`aria-label="打开 <path> 所在目录"`；单行/无内容行/无展开/无行数徽标，以只有文件头的 `role="group"` 包裹）。**两类行都只做定位**：点击/Enter（无修饰键）→ 进入父目录页，滚动到该行并短暂高亮（复用 BRW-04 `mirador:dir-return` `{dir, file: 文件/目录名}`，约 2200ms 后清除，记录消费即删）；没有「打开文件」「进入目录」「定位」行内按钮或行尾小按钮；修饰键点击不写记录。
- 分页：全局排序后按偏移量分页（50 条/页）；`nextCursor` 为 `v2.name.<offset>.<checksum>`（绑定 scope/query/根挂载前缀/offset）。首页即到底摘要「找到 N 个结果」；有下一页「已显示 N 个结果」；翻到底「已显示全部 N 个结果」（N=文件+目录）。无空页；滚动到底自动加载、加载中/失败重试状态行与焦点规则沿用；键盘提示 `↑↓ 选择 · Enter 定位 · Esc 关闭`。
- 性能/预算：每请求做一次全树**只走路径**（元数据，不读文件内容）；不设 5000 文件预算；以 `TIME_BUDGET_MS=3000` 保护：遍历未完成则返回已收集的排序结果、`partial=true`、`stop="time"`、`hasMore=false`（无游标）；`scannedFiles` 记录遍历的普通文件数（仅元数据、整树计数），`tookMs` 含遍历。演示仓库根（约 5.6 万普通文件）实测 0.2–0.6s/页（首跑较慢）；每次翻页重走路径（无服务端缓存）；`name` 不产生空页。

**内容范围（JetBrains Find in Files 模式）。** 只按**文件内容**命中：
- 只返回带匹配行的普通文件（文本候选/2 MiB 规则不变）；**不返回目录行、不返回仅路径命中的文件**；二进制/媒体/PDF/归档/超大文件/符号链接/特殊条目不会出现在内容范围（它们可在名称范围按名字搜到）；路径含查询但内容不含的文件不出现；路径与内容都命的文件按内容命中出现（带行）。
- 结果 = 文件组：文件头（`打开 <path> 所在目录` → 父目录并高亮文件行）+ 内容行（`打开 <path> 第 <line> 行` → 源码页物理行：Markdown/HTML/XHTML `?raw=1#L<n>`、其余 `#L<n>`）；默认 3 行 +「展开全部/收起」（「收起」在展开末尾）、上限 200 行 +「仅显示前 200 行」、选中回退文件头、行数徽标移除等沿用。
- 排序/分页沿用 walk 页语义（与 JetBrains Find in Files 的页内排序 + 加载更多一致）：页内按小写路径升序（无路径命中段）；跨页按 walk 续接；50 文件/页；每页 5000 文件 / 3000 ms 预算；`files`/`time` 停页与空页自动续取、失败重试、滚动加载、`partial` 仅诊断；游标 `v2.content.<walkSkip>.<checksum>`。摘要「找到 N 个文件」/「已显示 N 个文件」/「已显示全部 N 个文件」；键盘提示 `↑↓ 选择 · Enter 打开 · Esc 关闭`（文件头仍定位、内容行仍打开）。

**全量/兼容模式（`scope=all`，缺省）。** `scope` 参数缺省为 `all`：保留 BRW-10/BRW-11 的旧混合行为（目录命中 + 文件路径/内容命中，页内 `pathMatch` 优先 + 小写路径，跨页 walk 续接，游标 `v2.all.<walkSkip>.<checksum>`）；API 仍支持但 **UI 不再暴露**（只发 `name` / `content`）。非法/空 `scope` → 400 JSON `{"error":"invalid_scope"}`（HEAD 同头空 body）；畸形编码 → `invalid_query`；重复 scope 取最后一个；参数名解码（`%73cope`）。游标 `v2` 绑定 scope/query/根前缀/位置；跨 scope/跨根/跨查询/篡改/旧 `v1` → 400 `invalid_cursor`。

**文案。** 标签「名称」「内容」；占位符/无障碍名：名称「搜索文件名或目录名」、内容「搜索文件内容」；空态：名称「输入关键词，搜索文件名或目录名。」、内容「输入关键词，搜索文件内容。」；无结果：名称「没有找到匹配的文件或目录。」、内容「没有找到匹配的内容。」；摘要：名称「N 个结果」、内容「N 个文件」；键盘提示：名称「Enter 定位」、内容「Enter 打开」；结果行无障碍名沿用（名称文件 `打开 <path> 所在目录`、名称目录 `打开 <path> 的上级目录`、内容文件头/行同现有）。**无范围提示行**（`.gs-scope` 删除）。其余（加载中/加载更多/失败重试/展开收起/仅显示前 N 行/搜索失败/重试等）不变。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| scope 参数 | 缺省/空/未知/大小写/重复/编码参数名/畸形编码；HEAD 非法 scope | 缺省 `all`；`all`/`name`/`content` 合法；空/未知 → 400 `invalid_scope`；重复取最后；`%73cope` 生效；畸形 → `invalid_query`；HEAD 400 JSON 头 + 空 body | 单元 + 集成 |
| 名称范围匹配与排序 | 根级/嵌套目录、空目录、隐藏/生成目录；大小写；含斜杠查询；basename 完全/前缀/子串/仅路径；深度；无命中/空查询；根目录自身；非标准名 | 相对路径子串（不额外做尾斜杠）；全局排序：层级 → 深度 → 小写路径 → 原路径；目录文件同池；空目录可命中；根不命中；不读内容（lines 空、lineCount 0）；无匹配/空查询为空 complete | 单元 + 集成 |
| 名称范围分页 | 55 个目录 + 文件；55 个文件名；偏移 0/50/超界；时间预算 0 | 50 条/页、全局排序；`v2.name.50.` 偏移游标；下一页不重不漏；超界空 complete；目录不计 `scannedFiles`、仅元数据遍历全部普通文件；时间预算触顶 `partial=true`/`stop=time`/无游标 | 单元 + 集成 |
| 名称范围 HTTP/href | 根级/嵌套目录与文件；多根；目录行与文件行 | item `kind`、`path`、`href`=父目录页、`pathMatch=true`、`lineCount=0`、`lines=[]`；多根 href 带根前缀；不返回内容命中文件；默认 `all` 仍混合 | 单元 + 集成 |
| 内容范围筛选 | 内容命中、路径+内容命中、仅路径命中、目录、二进制/媒体/归档、符号链接/特殊 | 只返回内容命中普通文件且 `lineCount>0`/`lines` 非空；无目录行、无仅路径项；页内按小写路径（非 pathMatch 优先）；文件头父目录 href、行源码页 href 不变 | 单元 + 集成 |
| 内容范围分页与预算 | 55 个内容文件；路径-only 文件；每页 50；游标 | `v2.content.<walkSkip>` 游标；50+5；`scannedFiles` 含被检查的普通文件（含仅路径/二进制）；预算/停止/空页续取沿用 | 单元 + 集成 |
| 游标绑定 | 名称偏移/内容 walk/全量 walk 游标；跨 scope、跨根、跨查询、篡改 scope/位置、旧 v1 | 每种 scope 的游标含 scope 与校验和；跨 scope/根/查询/篡改/v1 → 400 `invalid_cursor`；同 scope 同查询同根可续页 | 单元 + 集成 |
| 前端标签与范围切换 | 默认打开；点击/键盘（标签上 ←/→）；空查询/有查询；切换时在途请求；切换后选中/滚动；关闭重开 | 默认 `名称`；标签 `role=tablist/tab`、`aria-selected`、`aria-controls`、44px 移动端；无 `.gs-scope` 提示行；切换保留关键词、立即请求、取消在途旧请求、重置选中/滚动/展开、焦点回输入框；空查询只换文案不发请求；重开回默认；标签 ←/→ 切换 | 浏览器 |
| 前端名称结果与点击 | 文件名/目录名命中；文件夹优先；文件行/目录行；点击/Enter；修饰键 | 文件夹按全局排名靠前；单行（无内容行/无展开/无徽标）；文件/目录行 `data-gs-path`+父目录 href；点击/Enter 进入父目录并定位高亮该行（记录写/消费、约 2.2s 清除）；不打开文件/不进入目录；无行内按钮 | 浏览器 + 集成 |
| 前端内容结果与既有行为 | 内容查询；默认 3 行/展开全部/收起；文件头定位/内容行进源码行；键盘；失败重试；滚动加载；空页续取 | 只列内容文件组、无目录行；展开/收起与选中回退不变；文件头定位、行跳源码行；↑↓/Enter/Esc、焦点规则、失败重试、滚动自动加载、空页续取（合成）不变 | 浏览器 |
| 文案与摘要 | 名称/内容空态、无结果、占位符/无障碍名、摘要、键盘提示；标签 | 按范围切换文案：名称「搜索文件名或目录名」「没有找到匹配的文件或目录。」「N 个结果」「Enter 定位」；内容「搜索文件内容」「没有找到匹配的内容。」「N 个文件」「Enter 打开」；无范围提示行；标签切换后更新 | 浏览器 |
| 多根、存储与兼容 | 多根名称 href/内容 scope/游标；默认 all；打开/搜索/切换；旧 v1 | 名称/内容按根隔离、href 带根前缀、跨根游标拒绝；默认 `all` 保留旧混合结果；不写 URL/localStorage、无 dir-return 残留；旧 v1 游标 400 | 单元 + 集成 + 浏览器 |

## 验证映射

- 夹具：[BRW-12 README](../../../../tests/fixtures/browse/search/BRW-12/README.md)：静态 `root/` 用于名称/内容/全量差异与浏览器流程；55 文件分页、多根与游标场景在测试临时目录生成。
- 单元测试：`tests/unit_browse.rs::search::brw_12_search_scopes`（`tests/unit/browse/_search_scopes.rs`）：scope 解析与错误码、名称层级/深度排序、空目录/根/斜杠/无命中、名称偏移分页与时间预算、内容范围仅内容命中/仅路径与二进制排除/按路径排序、内容 walk 分页、HTTP scope 校验/名称/内容/默认 all/href、v2 游标 scope 绑定/旧 v1/跨根。
- 集成测试：`tests/integration/browse/search.mjs` 的 `BRW-12`（`_search-12-http.mjs` + `_search-12-ui.mjs`）。HTTP：默认/all 与 explicit all 一致、名称排序与 href/空 lines、内容-only 文件与行 href、内容词在名称无结果/内容命中、invalid_scope/空 scope/HEAD/编码参数名/重复 scope/畸形编码、名称与内容分页游标（50+5）、跨 scope/旧 v1 游标拒绝、多根前缀与内容隔离。浏览器：默认名称与标签、无提示行、文件夹优先、名称行点击定位（文件夹/文件）、切换内容保留查询/焦点/仅内容文件、按范围无结果/空态文案、切换取消在途并重置、标签 ←/→ 与焦点回输入框、空查询切换不发请求、路由关闭与无存储、390/320 无溢出。
- 相关既有测试：`tests/unit/browse/search.rs` / `_search_pagination.rs`（游标 v2/scope 绑定、all 行为不变）、`_search_dir_hits.rs`（BRW-11）；`_search-10-http.mjs`（all 契约 + v2 游标）、`_search-10-ui.mjs` + `_search-10-pages.mjs`（新 UI 基础/内容范围/分页/空页/失败重试/移动端/主题）、`_search-11-ui.mjs`（名称范围目录命中/定位）；`tests/perf-search.mjs`（名称/内容范围与 120 文件 scope 分页）；`tests/check-source-contracts.mjs`（既有预算/防抖/初始行数常量不变）。
- 实现入口：[scan.rs](../../../../src/server/search/scan.rs)（`scan_names_page` 名称扫描/全局排序/偏移；`scan_content_page` 内容-only walk；`ScanHit`/`kind`）、[search.rs](../../../../src/server/search.rs)（`scope` 分派、`PageData`、响应/游标）、[query.rs](../../../../src/server/search/query.rs)（`SearchScope`/`parse_scope`/`InvalidScope`）、[cursor.rs](../../../../src/server/search/cursor.rs)（v2 scope 绑定游标）、[view.ts](../../../../web/src/global-search/view.ts)（范围类型/标签/各范围文案与摘要/分节/无提示行）、[index.ts](../../../../web/src/global-search/index.ts)（scope 状态/切换/标签键鼠/请求取消/URL 带 scope）、[search.css](../../../../web/src/styles/search.css)（`.gs-tabs`/`.gs-tab`，删除 `.gs-scope`）。

## 已知边界

- 名称范围每页都做一次全树路径遍历（不读内容、无索引/无服务端缓存）；演示仓库根约 5.6 万普通文件实测 0.2–0.6s/页；更大根受 3 秒时间保护，触顶返回已收集结果并 `partial=true`/`stop=time`/`hasMore=false`（UI 不提示，结果可能不完整）；文件名/目录条目按路径匹配不做模糊匹配/ML；不额外支持尾斜杠匹配。全局排序需在页内先收集本次遍历到的全部路径命中（仅路径字符串、不读内容，无单独数量上限，同样受 3 秒时间保护）。
- 名称范围只有定位动作（文件/目录都回父目录并高亮）；不提供“打开文件/进入目录”快捷动作——要打开文件在定位到的目录中再点（按用户要求）。
- 内容范围无目录行/无仅路径项；二进制/媒体/PDF/归档/超大文件只在名称范围按名字出现；内容仍只搜文本候选且 2 MiB 上限；路径与内容都命中的文件按内容命中返回（`pathMatch` 保留真实值作诊断）。
- `scope=all` 仅保留为兼容/诊断 API，不暴露 UI；默认打开是名称范围；旧 `v1` 游标全部失效（同一搜索会话内重试重新搜索即可）；`v2` 游标绑定 scope/query/根挂载前缀/位置。
- 切换范围会重新请求、不缓存另一范围结果；关闭重开回到名称范围；空页续取/失败重试只存在于内容范围（名称范围全局已知总数，无空页）。
- 标签样式/文案在原型阶段确认；本轮按用户反馈删除范围提示行（原 `.gs-scope`）；目录/文件定位复用 BRW-04 记录（每目录 1 条、24 条上限、10 分钟 TTL；父目录不可读/目标行不存在时降级无高亮，靠近列表末端可能无法精确居中）。
- 浏览器只覆盖 Chromium；名称范围 3 秒超时分支不注入故障（单元以零时间预算覆盖）；内容范围大根耗时/预算边界见 BRW-10。
