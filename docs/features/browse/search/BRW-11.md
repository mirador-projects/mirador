---
id: BRW-11
fixture: tests/fixtures/browse/search/BRW-11
unit: tests/unit_browse.rs::search::brw_11_directory_hits
integration: tests/integration/browse/search.mjs
---

# BRW-11 搜索目录名（目录命中与父目录定位）

> **2026-12-31 双范围调整（BRW-12）**：目录命中现在主要出现在**名称范围**（默认；文件/目录按名称层级 → 深度 → 路径全局排序、`v2.name` 偏移分页；点击/Enter 仍只定位到父目录并高亮）；`all` 兼容模式保留原混合排序与 `v2.all` 游标；**内容范围不返回目录行**。范围标签/切换/文案与无提示行见 [BRW-12](BRW-12.md)。

## 行为

**范围与匹配。** 搜索遍历当前根下全部真实目录（范围与 BRW-10 的目录页一致：隐藏/生成目录也进入）。目录条目按**根内相对路径的小写子串**参与匹配（`rel.to_lowercase().contains(query_lower)`，查询先 `trim()`；不额外做尾斜杠匹配）；在名称范围与文件一起按 BRW-12 全局排序（名称层级 → 深度 → 路径），在 `all` 兼容模式按本规范旧排序：根级目录 `docs` 的相对路径为 `docs`（响应 `path` 不带尾斜杠），嵌套目录为 `docs/features`。因此搜 `docs` 会命中 `docs`、`docs/empty`、`docs/features` 以及 `docs/...` 下的文件；搜 `features` 命中 `docs/features` 与其下路径含 `features` 的文件。大小写规则同 BRW-10（Unicode 小写映射，非完整 case folding）。目录命中**没有内容**：`lineCount=0`、`lines=[]`，不读目录内容，不展示匹配行或展开按钮。**空目录可以被搜到**（这是目录命中的核心）；**根目录本身不是命中**（没有相对路径）。非 UTF-8 名、含反斜杠或 NUL 的目录及其子树继续排除（目录页仍会显示它们）；父目录含非 UTF-8 名的目录同样排除。

**目录类型。** 真实目录（含名字以 `.zip` 结尾的真实目录）是 `kind="dir"` 命中，且其子项照常遍历；符号链接目录不跟随、不遍历，按 `kind="file"` 仅路径命中（与目录页把符号链接显示为文件行一致）；归档容器（`.zip`/tar/7z 等）是 `kind="file"` 仅路径命中，不进入归档内部；FIFO/socket/设备等特殊条目是 `kind="file"` 仅路径命中；二进制/媒体/PDF/超大文件同样仅按路径命中（内容搜索规则不变，见 BRW-10）。非普通文件不读取、不计入 `scannedFiles`。

**响应与 href。** 响应顶层字段与 BRW-10 相同：`{items,partial,stop,hasMore,nextCursor,scannedFiles,tookMs}`；每个 item 新增 `"kind": "file" | "dir"`（文件为 `"file"`；字段集合为 `kind,path,href,pathMatch,lineCount,lines`）。目录命中：`kind="dir"`、`pathMatch=true`、`lineCount=0`、`lines=[]`；`href` 是**父目录页** `UrlSpace::dir(父目录)`：根级目录 → `/`（多根 `/alpha/`），嵌套目录 → `/docs/`、`/文档 空间/guide/`（尾斜杠与百分号编码与目录页一致）——点击/进入的是“该目录所在的父目录列表”，不是该目录本身。多根时 `href` 带当前根前缀；`path` 仍是根内相对路径。文件命中字段语义与 BRW-10 不变（文件头 `href` 仍为父目录页；内容行 `href` 仍为源码页物理行）。

**排序与分页。** 名称范围（默认）按 BRW-12 全局排序（basename 完全 > 前缀 > 子串 > 仅路径 → 深度 → 小写路径；目录/文件同池；例如 `fixture` 首条为 `fixture/` 或 `tests/fixtures/`），每页 50 条、偏移游标 `v2.name.50.`；`all` 兼容模式先 `pathMatch=true`、再 `false`，组内按相对路径 `to_lowercase()` 升序（`docs` < `docs/empty` < ...），每页 50 条、walk 游标 `v2.all.51.`。**每页最多 50 条命中（文件 + 目录合计）**：遇到第 51 条命中时停止并只返回前 50 条（`stop="results"`，`partial=false`）；目录条目计入结果上限。**游标续扫单位仍是 walk 条目**（根、真实目录、文件、链接/特殊条目、walk 错误项各占一个位置）：`results` 从最后已返回命中之后继续（第 51 条在下一页重新检查并返回，不重不漏）；`files`/`time` 从本页未处理条目继续；每页预算不变（5000 普通文件 / 3000 ms）。**`scannedFiles` 仍只统计本页检查的普通文件**：目录、符号链接、FIFO/socket/设备不计入；目录命中不消耗 5000 文件预算，但 walk 仍在每个条目开始检查时间预算。每页内部按上述规则排序、跨页按 walk 续接顺序追加，不保证跨页全局有序。

**前端结果行与摘要。** 目录命中渲染为**单个选项行** `a.gs-item.gs-dir[role="option"][href]`（不是文件组、无 `role="group"` 包装）：文件夹图标（`folder`）、路径文本带尾斜杠（`<path>/`，用文本节点渲染、`<mark>` 高亮命中字面量）、`aria-label="打开 <path> 的上级目录"`、`data-gs-path="<path>"`、`href` 为服务端返回的父目录页；无内容行、无「展开全部」、无行数徽标。目录行与文件组选项一起按服务端顺序追加到 `.gs-list`（名称范围只有单一 path 段：目录单行与文件单行组；`all` 兼容模式为 path 段在前、内容段在后；内容范围只有 content 段且无目录行），进入 `view.options` 键盘可选序列（选项 `id` 仍按 DOM 顺序 `gs-opt-<n>` 递增、不重编号），默认选中第一项、`↑`/`↓` 循环、`Enter` 激活。名称范围 `aria-label`/`placeholder` 为「搜索文件名或目录名」；空态为「输入关键词，搜索文件名或目录名。」；无结果为「没有找到匹配的文件或目录。」；摘要按**结果条数**（文件 + 目录）显示「找到 N 个结果」/「已显示 N 个结果」/「已显示全部 N 个结果」；键盘提示「↑↓ 选择 · Enter 定位 · Esc 关闭」；**无范围提示行**（`.gs-scope` 删除）；默认标签「名称」、切换见 BRW-12。加载中/失败/重试、展开/收起、摘要三态、`partial` 仅诊断、分页状态行与滚动自动加载规则均与 BRW-10 一致。

**点击/Enter 定位（与文件头一致）。** 点击目录行或按 `Enter`（无修饰键左键）**不进入该目录**，而是进入其**父目录页**（`href`），并写 BRW-04 的 `mirador:dir-return` 记录：`{dir: 目标父目录 pathname, file: 目录名}`（`data-gs-path` 的最后一段；不带 `y`）；目录页挂载后 `takeReturnTarget` 消费记录，`flashRow` 把对应 `.dir-row[data-name]` **滚动到视口居中**并加 `.is-return` 高亮约 2200ms 后移除，记录消费即删。根级目录 `docs` → `/` 高亮 `docs`；嵌套 `docs/features` → `/docs/` 高亮 `features`；空目录 `docs/empty` → `/docs/` 高亮 `empty`；中文目录 `中文 目录` → `/` 高亮 `中文 目录`；长列表远端目录 `m-35` 仍滚动可见。Meta/Ctrl/Shift/Alt 点击不写记录；内容行不写；打开搜索/输入/结果本身不写存储（只有文件头/目录行导航写这一条返回定位记录）；浮层关闭且不抢焦点，导航后目录页突出显示目标文件夹行而非进入其内容。

**与 BRW-10 的关系。** BRW-10 负责搜索范围/匹配/预算/分页/渲染基础与文件命中；BRW-11 只新增“目录本身可被命中并定位到父目录”的结果类型与前端目录行。搜索范围对齐（隐藏/生成目录、链接/特殊/归档仅路径、非标准名排除、排序不变）在 BRW-10 规范与测试中维护；文件/目录混合结果的摘要与文案更新同时由 BRW-10 的浏览器测试覆盖。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 目录匹配与空目录 | 根级/嵌套目录名；大小写；含空格/中文；空目录；根目录本身；`docs` 命中的目录与文件 | 相对路径小写子串匹配（与文件同规则）；空目录可命中；根目录本身不命中；目录无内容行/无展开；非标准名目录及子树排除 | 单元 + 集成 |
| 目录结果 JSON 与 href | 根级目录、嵌套目录、中文/空格父目录、多根前缀；文件行对照 | `kind="dir"`、`pathMatch=true`、`lineCount=0`、`lines=[]`；`href` = 父目录页（`/`、`/docs/`、编码父目录、`/alpha/`、`/alpha/docs/`）；字段集合含 `kind`；文件 `kind="file"` 不变 | 单元 + 集成 |
| 排序与分页 | 目录与文件混合命中；55 个目录；50 条/页；名称偏移游标；all walk 游标 | 名称范围全局排序（BRW-12）、`v2.name` 偏移分页；all 兼容模式 path 命中优先 + 小写路径、`v2.all` walk 续扫；每页 50 条（文件+目录合计）；不重不漏；目录不计 `scannedFiles`；预算规则不变 | 单元 + 集成 |
| 真实 `.zip` 目录、符号链接目录、归档 | 真实目录名 `.zip`；链接目录；链接文件；归档容器 | 真实 `.zip` 目录是目录命中并可搜其子项；链接目录/链接文件/归档容器为 `kind="file"` 仅路径命中；不跟随、不遍历、不读归档内部 | 单元 + 集成 |
| 前端目录结果行 | 目录命中与文件组混合；空目录；中文目录；长列表远端目录；390px | 单行 `.gs-item.gs-dir[role=option]`：folder 图标、`<path>/`、`aria-label=打开 <path> 的上级目录`、`data-gs-path`、父目录 href；无 `.gs-group`/内容行/展开按钮；进入键盘选项序列，选中/Enter 正常；`<mark>` 高亮；摘要「找到 N 个结果」按结果数（文件+目录） | 浏览器 |
| 点击/Enter 定位父目录与高亮 | 根级 `docs`、嵌套 `docs/features`、空目录 `docs/empty`、中文目录、远端 `m-35`；文件头对照 | 进入父目录页（不进入目标目录）；写 BRW-04 记录 `{dir, file: 目录名}` → 目标文件夹行居中可见 + `.is-return` 约 2200ms 后清除；记录消费删除；浮层关闭、不打开文件/目录；文件头行为不变；修饰键不写 | 浏览器 + 集成 |
| 文案与摘要 | 打开浮层（默认名称）；文件+目录结果；空结果 | aria-label/placeholder「搜索文件名或目录名」；空态/无结果含目录；摘要「个结果」；键盘提示「Enter 定位」；**无范围提示行**；内容范围文案见 BRW-12 | 浏览器 |
| 既有搜索行为不回退 | 文件命中、内容行→源码页行、文件头→父目录高亮、分页滚动/加载中/失败重试、展开/收起 | 与 BRW-10 规范一致；目录行混排不改变内容行 href、选项 `id` 顺序、选中/滚动/展开逻辑 | 集成 + 浏览器 |

## 验证映射

- 夹具：[BRW-11 README](../../../../tests/fixtures/browse/search/BRW-11/README.md)。静态 `root/` 含 `docs/guide.md`、`docs/features/a.txt`、`top.md`、`中文 目录/说明.md`；空目录（`docs/empty/`、`中文 目录/空 子目录/`）、长列表目录（`m-00`..`m-39`）、55 个目录分页、真实 ZIP、符号链接目录与多根临时根在测试的临时副本/临时目录中现场生成。
- 单元测试：`tests/unit_browse.rs::search::brw_11_directory_hits`（`tests/unit/browse/_search_dir_hits.rs`）覆盖目录与文件混排路径匹配、空目录命中、根目录不命中、目录无内容行、`NeedleDir` 大小写与内容命中排序、55 个目录分页（50+5、`all` 游标 `v2.all.51.`、目录不计 `scannedFiles`）、真实 `.zip` 目录、符号链接目录/归档容器仅路径命中、HTTP JSON 字段/父目录 href（根级、嵌套、编码中文父目录、多根前缀）。
- 集成测试：[search.mjs](../../../../tests/integration/browse/search.mjs) 的 `BRW-11`（`_search-11-http.mjs` + `_search-11-ui.mjs`，真实二进制/HTTP/Chrome）。HTTP：目录+文件同段排序、`kind`/父目录 href/空 `lines`、空目录、中文目录编码 href、无匹配空页、多根前缀与 root 隔离、55 目录 50/50+5 游标分页且 `scannedFiles` 只数普通文件、二进制/媒体/符号链接仅路径命中、符号链接目录不遍历。浏览器：新文案、目录行为单行 folder 选项与文件组混排（摘要 5 个结果、3 目录 2 文件、无内容行/展开/徽标、`<mark>` 高亮）、点击根级/嵌套/空/中文/远端目录行进入父目录并居中高亮（记录消费、浮层关闭、不打开文件/目录、约 2.2s 后清除）、键盘 Enter 目录项、同查询文件头仍高亮文件行、390px 无横向溢出。
- 相关既有测试同步：`tests/unit/browse/search.rs`（BRW-10 范围对齐：隐藏/生成目录纳入、链接/特殊/归档仅路径、`kind` 字段）与 `_search-10-http.mjs`/`_search-10-ui.mjs`（BRW-10 夹具新增隐藏/生成目录命中、摘要「个结果」、合成响应带 `kind`）；BRW-04 的目录返回定位规范同步“搜索目录行/文件头写入记录”；`tests/fixtures/browse/search/BRW-10/README.md` 同步范围说明。
- 实现入口：[scan.rs](../../../../src/server/search/scan.rs)（目录命中与 `HitKind`、walk 全量目录、路径-only 条目）、[search.rs](../../../../src/server/search.rs)（`kind` 与父目录 `href`、`lines` 为空）、[view.ts](../../../../web/src/global-search/view.ts)（目录行/摘要/文案/校验）、[index.ts](../../../../web/src/global-search/index.ts)（`rememberDirectoryTarget` 目录行与文件头共用返回定位记录）、[search.css](../../../../web/src/styles/search.css)（`.gs-dir`）。

## 已知边界

- 目录只按相对路径匹配（子串），不按目录内容/子目录数量；搜 `docs` 也会命中其后代目录与文件（路径包含）。
- 根目录本身不命中；空根无结果；名为 `_search` 的真实目录按普通目录名命中。
- 目录名非 UTF-8、含反斜杠或 NUL 时不进入结果（目录页仍显示）——与 BRW-10 非标准文件名边界一致。
- 符号链接目录不遍历（防环路/越界）；归档内部目录不参与；只命中真实目录。归档容器、符号链接、特殊条目与二进制/媒体/超大文件保持文件行（仅路径命中）。
- 目录行与文件头一样写 `mirador:dir-return`（覆盖同目录旧记录；每目录 1 条、最多 24 条、10 分钟 TTL 为 BRW-04 既有规则）；修饰键/中键不写；搜索不存查询/结果。
- 目录行没有内容/展开；摘要按结果条数统计（文件+目录），不再声称“个文件”；`partial` 仍只作诊断。
- 每页 50 条（目录+文件合计）；大量目录/文件混合时同 BRW-10 分页边界（跨页非全局有序、非快照）；目录不计 `scannedFiles`，但 walk 的 3000ms 时间预算仍覆盖目录条目（极多空目录时可能先触发 `time` 预算，前端按 BRW-10 空页续取规则继续）。
- 父目录页定位复用 BRW-04 既有规则：目标行不存在（例如父目录不可读/被并发删除）时按 BRW-04 降级（无高亮）；靠近文档末端时受最大滚动范围限制可能无法精确居中。
- 浏览器场景只覆盖 Chromium（与全库一致），不覆盖 Safari/Firefox 的 IME 与滚动差异；修饰键点击不写记录由机制（无修饰键守卫）与 BRW-04/BRW-10 既有测试覆盖，BRW-11 未单独做中键/Meta 打开新标签的浏览器断言。
