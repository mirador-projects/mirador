# 2026-12-27 默认全显示与导航一致性（移除隐藏/跳过过滤）与仓库 gc

> 本批为 [`2026-12-27-file-type-registry-content-gate.md`](2026-12-27-file-type-registry-content-gate.md) 之后的产品行为调整；当前最新基线以本报告为准。
>
> 后续更新（2026-12-28）：用户确认不需要“设置页忽略文件夹”配置，原跟踪 Issue 已删除；本报告中关于后续忽略设置的设想不再作为计划，仅保留为可选设计记录。
>
> 后续修复（2026-12-28）：PR #279 修复 PLG-07 瞬态 ETXTBSY 启动失败并新增 1 个 Linux 覆盖测试；Rust 当前 **527 passed / 1 ignored**，其余总数不变；详见 [`2026-12-28-plg07-startup-retry.md`](2026-12-28-plg07-startup-retry.md)。

## 1. 范围与用户需求

用户在评审 `/dist/` 空态时明确了产品方向：

1. **默认不限制、全部显示**：只读浏览、用户启动即接受；不再默认隐藏隐藏目录、`SKIP_DIRS` 名单（`.git`/`.svn`/`.hg`/`.idea`/`.vscode`/`node_modules`/`__pycache__`）或 `.DS_Store`。后续可在设置中增加“忽略文件夹”配置，**默认空（不忽略）**。
2. **导航与目录列表保持一致**：符号链接、FIFO/socket 等链接/特殊条目在目录列表本来就显示为文件行，导航树也应显示（按文件节点，不展开链接目录）。
3. **性能问题后置**：三层预加载在大目录下可能变慢，但“先展示，再看效果”，不能因性能顾虑阻止展示。
4. **先做 git gc，再开始开发**。
5. 改动同时分析这部分的架构优化空间。
6. 本轮 PR 跟踪 [#275](https://github.com/mirador-projects/mirador/issues/275)；忽略文件夹设置未立项（原跟踪 Issue 已按用户要求删除）。

不做：设置页忽略文件夹 UI/持久化；导航预加载深度/分页等性能改造；文件夹打包下载跳过符号链接/特殊文件的安全策略（保持 BRW-05）；根外访问安全边界（保持 SEC-04）。

## 2. 修改过程记录

1. **仓库 gc（开发前）**：执行 `git gc --prune=now`。`.git` 由 **738 MB → 384 MB**（`.git/objects` 475 MB → 121 MB；`format-tools` 子模块 263 MB 不变）；`git count-objects` 从 in-pack 13620 / 3 packs / 429.14 MiB / garbage 3（29.34 MiB）变为 in-pack 11582 / 1 pack / 120.69 MiB / garbage 0；清掉 3 个 12 月 17 日遗留 `tmp_pack_*` 与 loose 对象。回收约 354 MB；未重写历史、未动 tag。证据见 [`git-gc.txt`](../evidence/2026-12-27/default-show-all-nav/git-gc.txt)。
2. **后续设置项（已取消）**：曾登记“设置页忽略文件夹”Issue，随后按用户要求删除；本轮不实现该设置，架构分析中的相关建议仅作可选记录。
3. **核心实现**：
   - 删除 `src/server.rs` 的 `SKIP_DIRS` 常量。
   - `src/server/browse.rs`：目录列表不再跳过 `.DS_Store`、隐藏目录或 `SKIP_DIRS`；`filtered` 计数与空态只剩“条目 metadata 读取失败”这一来源。
   - `src/server/nav.rs`：导航树同样不再跳过隐藏目录、`SKIP_DIRS`、`.DS_Store`；符号链接（文件/目录）、FIFO/socket 作为 `type:"file"` 节点列出，`file_kind`/`media` 保留，`loading_scene` 对非普通文件缺省（与目录列表对非 regular 条目一致）；`dir=` 懒加载允许隐藏目录/`node_modules` 等真实目录，但仍拒绝符号链接段与非目录；`active` 脊柱允许隐藏段；遍历/绝对路径/反斜杠/NUL/盘符/越界校验保持不变。
4. **测试与规范（`show-all-tests` 任务）**：更新 7 个 Rust 单元、6 个集成场景、7 个夹具 README、9 个规范；覆盖 BRW-01/03/07、SEC-04、UI-06、UI-11、ARC-06，以及 `tests/README`、`docs/architecture.md`、`AGENTS.md` 的默认行为约束。`tests/check-source-contracts.mjs` 新增 BRW-01 组（8 项），固定旧过滤移除、导航非跟随分类与懒加载符号链接拒绝。BRW-03 断言数 141 → 98，因为隐藏/SKIP/`.DS_Store` 的 filtered 空态场景已不存在，改为“普通列表 + 仅 metadata 失败的 filtered 空态（0444 权限夹具）”；不是覆盖缩水。
5. **过程中发现的旧描述**：`UI-06`/`UI-11`/`ARC-06`/`SRC-01` 规范与夹具 README 仍写旧过滤规则；`_browse-06.mjs` 仍断言归档虚拟目录过滤 `.hidden`；`ui_11_copy.rs`/`_interaction-11.mjs` 用 `.hidden` 触发 filtered 空态。均已改为新行为，filtered 空态文案保留并由 metadata 失败触发（Windows/root 下跳过该分支，其余三态保留）。
6. **验证**：单元 `unit_archives` 51、`unit_browse` 50、`unit_security` 24、`unit_ui` 65（合计 190 passed）；定向 7 场景 578 断言；最终全量 `bash tests/run-all.sh` 全绿；演示服务 21 项默认全显示/导航懒加载冒烟全部通过；性能对比见第 4 节。未出现偶发失败。

## 3. 当前行为与边界

| 位置 | 改后行为 |
|---|---|
| 目录列表 | 显示全部可读条目：隐藏目录、`node_modules`、`__pycache__`（例如 `/dist/` 现在列出 `__pycache__`）、`.DS_Store`、`.env`、符号链接、FIFO/socket；`filtered` 空态只由条目 metadata 读取失败触发 |
| 导航树 `/_nav` | 与目录列表一致：隐藏目录、`node_modules`、`.DS_Store`、符号链接与特殊文件都出现；真实目录为 `type:"dir"` 并可懒加载，链接/特殊文件为 `type:"file"`、不展开 |
| 懒加载 `dir=` | 允许隐藏目录、`node_modules` 等真实目录；符号链接段、非目录、`..`、绝对路径、反斜杠、NUL、盘符仍拒绝 |
| 符号链接/特殊文件 | 根内链接可访问；根外 403；断链/循环 404；FIFO/socket 不挂起；导航/列表只展示，不跟随；`loading_scene` 缺省 |
| 文件夹打包 | 仍跳过符号链接、FIFO/socket（BRW-05 不变） |
| 忽略文件夹 | 当前不提供该设置；目录列表与导航树默认显示全部条目 |

## 4. 架构分析：优化空间与建议

用户要求在改动时一并分析。本轮只做行为调整，没有顺手做结构重构，避免把行为变更与结构重构混在同一个验证里；以下按收益/风险排序。

### 4.1 目录扫描、排序与条目分类在 `browse.rs` 与 `nav.rs` 各写一份（最值得做）

- 现状：`browse.rs::list_dir_with` 用 `tokio::fs::read_dir` + `entry.metadata()`，`nav.rs::read_nav_entries` 用 `std::fs::read_dir` + `entry.file_type()`；两处各自做“目录优先、名称小写升序”的排序与错误/partial 处理。之前的 `.DS_Store`、隐藏目录、`SKIP_DIRS` 过滤就是重复写在两处（这次要删两遍、改两遍）。
- 风险：如果以后增加忽略/筛选类设置，继续两边各写会让列表与导航再次漂移（例如规则只生效一边，或对符号链接/特殊文件的判断不一致）。
- 建议：抽一个中立的目录条目模块（例如 `src/server/dir_entries.rs`），提供 `EntryKind { Dir, RegularFile, Link, Special }`、共享排序与条目分类；`browse` 与 `nav` 共用它，`dirzip` 按“跳过 Link/Special”的策略消费同一分类。这样“是否可展开”“是否可打包”等策略显式表达，而不是散落在循环里的 `if`；若将来确有筛选需求，再在该入口上加可选过滤，不预设 `IgnorePolicy`。
- 不建议本轮顺手抽：会同时改动列表/导航/归档三处行为与大量断言，先把默认全显示落地更稳；后续有目录/导航重构需求时再落。

### 4.2 导航与目录的“文件类型/加载场景”判断仍在重复

- 现状：`nav.rs` 自带 `nav_file_kind`/`nav_link_scene`，`routing.rs` 有 `file_link_scene`（基于 `mime::classify`），`browse/rows.rs` 也按 metadata 决定是否进入 `file_link_scene`。本轮已对齐“非普通文件不设 loading_scene”，但规则仍分散。
- 风险：链接/特殊文件进入导航后，导航与目录行对 `file_kind`/`media`/`loading_scene` 的差异会直接暴露给用户；后续新增类型/预览方式时容易只改一处。
- 建议：抽一个同步的纯分类函数（输入文件名/扩展名/是否 regular，输出 `file_kind`、`media`、是否可预览），`rows.rs`、`nav.rs` 共用；需要嗅探内容的判断（如无扩展名文本）继续留在 `routing::file_link_scene`，导航对非普通文件不使用它。

### 4.3 路径安全校验有两套

- `nav_path_parts`/`nav_dir_payload` 自己处理 `..`、绝对路径、反斜杠、NUL、盘符、逐段 symlink、canonicalize 越界；`paths.rs`/`routing.rs` 也有一套路径归一化与边界校验。两者**有意不同**：lazy `dir=` 只接受真实目录（不展开符号链接目录），而目录页允许根内符号链接目录别名；但公共的“非法路径段”规则可以共用，减少规则漂移。
- 建议：在 `paths.rs` 提供共享的 `split_internal_path`/`reject_unsafe_segment` 基础函数，`nav_dir_payload` 只叠加“必须真实目录”的约束；并在规范中保留两者的差异说明。

### 4.4 性能：全显示后的预载与超大目录（数据与选项）

在演示服务 root=仓库根上的实测（同机、旧/新二进制、同一数据）：

| 请求 | 改动前 | 改动后 |
|---|---:|---:|
| `/_nav?__mirador=nav`（根，三层预载） | 41,060 B / 约 2.0–2.3 ms | 55,401 B（+35%）/ 约 2.8–5.5 ms（5 次，缓存后 2.8–3.2 ms） |
| 根目录列表 | 43,112 B | 48,688 B（+13%） |
| `/web/node_modules/` | 不涉及 | 31,321 B / 32 行 / 约 1.2–1.5 ms |
| `/_nav?dir=web/node_modules` | 不涉及 | 2,536 B |
| `/_nav?dir=.git` | 不涉及 | 1,441 B / 17 节点 |

结论：本仓库规模下影响可控（毫秒级、几十 KB），但真实大仓库（多个 `node_modules`、`target`、`.git`、深层目录）会线性放大。可考虑（按需，不阻塞展示）：

1. 预载深度/每目录节点上限可配（或只预载目录节点、文件按需懒加载），避免根请求把深层大目录整棵带上；
2. 前端已有 hover 预取（`HOVER_PREFETCH`），可评估把默认深度从 3 降为 1–2，展开/悬停时再取；
3. 超大目录列表分页/虚拟滚动或“显示更多”，避免一次渲染数千行；
4. 对 `/_nav` 子目录结果做短缓存/条件请求（注意当前 `no-store` 语义，需与设置/文件变更一致性一起设计）；
5. 若未来用户确有需要，可增加可选的忽略显示配置（当前不提供）；它是最直接的缓解手段。

本轮按用户要求先展示、后评估，未改 `NAV_PRELOAD_DEPTH=3`；以上作为后续性能项。

### 4.5 其他小项

- `filtered` 空态现在只剩 metadata 读取失败（实际很少见），UI-11 需要权限夹具/root 跳过；后续可评估是保留该状态还是简化文案，但不属于本轮。
- `tests/check-doc-links.mjs` 里有一个同名的 `SKIP_DIRS`（文档扫描用，和服务器无关），容易与已删除的服务器常量混淆；后续可重命名（如 `DOC_SCAN_SKIP_DIRS`）。
- `SKIP_DIRS` 删除后，历史报告/旧版本说明仍提到它，属于历史记录；当前规范已改为“默认全显示、不提供忽略设置”。

## 5. 测试与文档映射

| 功能点 | 变更 | 断言数（前 → 后） |
|---|---|---|
| BRW-01 | 列表显示 `.hidden`/`node_modules`/`.DS_Store`；目录排序矩阵重算；契约新增 BRW-01 组 | 82 → 82 |
| BRW-03 | 隐藏/SKIP/`.DS_Store` 空态改为普通列表；filtered 仅 metadata 失败（0444 夹具）；根真空态只保留空根 | 141 → 98 |
| BRW-07 | 导航包含隐藏/跳过/`.DS_Store`/链接/特殊条目；隐藏/`node_modules` 可懒加载；`dir=` 仅拒绝遍历/绝对/反斜杠/NUL/符号链接段/非目录；不可读隐藏目录 partial | 63 → 67 |
| SEC-04 | 链接/特殊条目在列表与导航都显示（导航 file 节点，无 loading_scene）；`dir=aliasdir`/`dir=alias.md` 仍 404；访问边界不变 | 95 → 95 |
| UI-06 | 导航层“隐藏/跳过不出现”改为“显示并可预载” | 53 → 53 |
| UI-11 | filtered 空态文案保留；改为 0444 metadata 失败触发，Windows/root 跳过该分支 | 35 → 35 |
| ARC-06 | 归档虚拟目录显示 `.hidden` 目录行；打包内容/跳过链接规则不变 | 147 → 148 |

其它增量：Rust 单元仍 **526 passed / 1 ignored**（未新增/删除测试函数）；源码契约 **457 → 465**（新增 BRW-01 组 8 项）；功能分支行 **1380 → 1381**（BRW-07 新增隐藏目录懒加载行）；文档链接 **1626 → 1650**；代码规模生产 **143** / 测试 **255** / 生产函数 **1950**（不变），超限 0。

## 6. 验收

环境：macOS（Darwin），Rust 1.101.0，Node 22.23.5，真实 Chrome；2026-12-27。

- 单元定向：`cargo test --locked --test unit_browse --test unit_security --test unit_ui --test unit_archives` → **190 passed**（unit_browse 50、unit_security 24、unit_ui 65、unit_archives 51）。
- 浏览器定向：`node tests/run-feature.mjs BRW-01 BRW-03 BRW-07 SEC-04 UI-06 UI-11 ARC-06 --jobs 1` → **7 features / 578 assertions / 0 failed**（EXIT:0）。
- 静态门禁：`cargo fmt --all --check`、`npm --prefix web run typecheck`、`node tests/check-source-contracts.mjs`（**465**）、`node tests/check-feature-map.mjs`（**88 features / 1381 分支行 / 88 场景**）、`node tests/check-doc-links.mjs`（**1650**）、`node tests/check-code-standards.mjs`（生产 143 / 测试 255 / 生产函数 1950，超限 0）、CSS/JS 基线均通过。
- 最终全量 `bash tests/run-all.sh`（`/tmp/run-all-show-all-final.log`，本地 `.logs/run-all.log`）：**ALL LOCAL CHECKS PASSED**，`EXIT:0`。
  - Rust：**526 passed / 1 ignored / 0 failed**
  - 功能集成：**88 features / 8647 assertions / 0 failed**
  - 功能追踪：**1381 分支行 / 88 集成场景**
  - 源码契约：**465 项**；文档链接：**1650 项**
  - 代码规模：生产 **143** 文件 / 测试 **255** 文件 / 生产函数 **1950**，超限 0
  - audit/deny、release 构建、Chromium 111 基线、源码性能、产物冒烟通过
- 演示服务（root=仓库根，最新构建）冒烟 21 项全过：根列表显示 `.git`/`.logs`/`.DS_Store`/`target` 等；`/dist/` 列出 `__pycache__`（不再 filtered 空态）；`/.git/` 可直开目录；`web/node_modules` 32 行；导航树包含隐藏项/跳过项；懒加载 `dir=.git`（17 节点）与 `dir=web/node_modules`（32 节点）均 200。证据：[`demo-smoke.txt`](../evidence/2026-12-27/default-show-all-nav/demo-smoke.txt)。
- 性能实测与 gc 结果见第 4.4 节与证据 [`performance.txt`](../evidence/2026-12-27/default-show-all-nav/performance.txt)、[`git-gc.txt`](../evidence/2026-12-27/default-show-all-nav/git-gc.txt)。

## 7. 已知边界与后续建议

- **不提供忽略设置**：当前没有“忽略文件夹”配置；目录列表与导航树默认显示全部条目（后续如确需该偏好，另行立项）。
- **导航不展开链接目录**：符号链接目录/特殊文件在导航与目录列表中都按“文件”呈现，点击后走现有路由（根内可访问、根外 403、断链 404）；在 `/aliasdir/` 这类链接目录页面，导航树不会展开其子项（与“按文件节点”一致）。如需展开需要解析目标/循环/越界，属于后续可选增强。
- **性能**：未改预载深度/分页；在大仓库上可能变慢，选项见 4.4；可选的忽略显示配置（若未来增加）可缓解。
- **filtered 空态**：仅 metadata 读取失败可达；Windows/root 下 UI-11 跳过该分支；BRW-03 用 0444 夹具在非 root Unix 覆盖。
- **归档内链接/特殊条目**：仍按 ARC-04/06 的跳过/计数策略，不因目录显示变化而改变（打包下载也继续跳过符号链接）。
- **后续架构项**：共享目录条目/分类（4.1）、共享分类/加载场景（4.2）、路径校验基础函数（4.3）、导航预载/超大目录性能（4.4）、文档扫描常量重命名（4.5）。后续做目录/导航重构时优先落 4.1，避免扫描/分类逻辑第三次重复。

## 8. 证据

证据目录：[`../evidence/2026-12-27/default-show-all-nav/`](../evidence/2026-12-27/default-show-all-nav/)。

- `README.md`：证据索引与关键验证。
- `acceptance-summary.txt`：最终全量验收摘要。
- `directed-features.txt`：7 个定向功能场景断言统计。
- `demo-smoke.txt`：演示服务默认全显示/导航懒加载冒烟（21 PASS）。
- `performance.txt`：改动前后导航/目录响应大小与耗时对比。
- `git-gc.txt`：gc 前后 `.git` 体积与对象统计。
- 完整全量日志：本地 `.logs/run-all.log`（不入库）；本次最终副本 `/tmp/run-all-show-all-final.log`。
- 本批是行为调整（默认显示全部条目/导航一致），无新增布局或文案模板；浏览器断言、真实二进制/HTTP 与全量日志为证据，不新增截图。
