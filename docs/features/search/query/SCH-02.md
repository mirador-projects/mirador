---
id: SCH-02
fixture: tests/fixtures/search/query/SCH-02
unit: tests/unit_search.rs::query::sch_02_scope_priority_sort_and_groups
integration: tests/integration/search/query.mjs
---

# SCH-02 当前目录优先、排序与分组

## 行为

**排序键**：每批结果先按 `in_scope`（true 在前）排序，再依次按 match rank（Folder=0、文件 basename 命中=1、仅内容命中=2）、kind rank（Folder=0、Doc=1、Text=2、File=3）、路径小写后的字节序升序。排序发生在一批扫描结束之后，同一批内稳定；`in_scope` 只在 phase 0（scope 子树）产生。因此 scope 子树里：文件夹名 → 文本/文档 basename → 仅内容；随后才是全局树里的文件夹、basename、仅内容，且各自再按 kind 与路径小写排序。

**match rank 与 count**：文件夹结果固定 match=folder；文件 basename 命中（即使同时有内容命中）为 match=name；仅有内容命中的文件为 match=content。组内 `data-hits` / 徽标计数 = 内容命中行数 + （basename 命中 ? 1 : 0）；文件夹固定 1。文件夹组不产生 `.hit` 行，标题链接到 `/dir/`，loading scene 为 generic。名称+内容同中时组仍排在 basename 层，计数相加（例如 `both-rankneedle.md` 两行正文 → `3 条结果`）。

**祖先目录名**：文件的 basename 匹配只用文件名本身；文件位于某目录下不会因祖先目录名命中而进入 basename 层或产生内容命中。查询 `nested` 只返回文件夹 `nested/`；查询与某祖先目录同名的文件仍只按真实 basename/正文匹配。

**分组与统计**：`data-kind` 为 `folder`/`doc`/`text`/`file`；页面元信息把组分为文件数（非 folder 组数）、文件夹数（folder 组数，>0 才显示文件夹徽标）与结果数（各组 `count()` 之和，文件夹也计 1）。所以文件夹结果会同时增加“1 个文件夹”和“1 条结果”。

**scope 优先级**：`dir=scope` 时先遍历 scope 子树（phase 0，`in_scope=true`），再遍历 root 并跳过 scope 子树（phase 1，`in_scope=false`）；两阶段都扫描，scope 不是过滤条件，全局结果和计数与无 scope 时相同（本夹具 `rankneedle` 均为 10 文件 / 3 文件夹 / 15 条结果）。scope 目录自身在 phase 0 是 depth 0、在 phase 1 被跳过，因此不会作为文件夹结果出现。`in_scope` 排序只影响顺序：scope 内的文本 basename 与仅内容文档也排在全局文件夹之前。

**内容搜索插件关闭**：所有非文件夹结果降为 `kind=file`，只保留 basename 与文件夹名命中（match=name/folder），无内容命中组；同层文件按路径小写排序（因此 `rankneedle-blob.bin` 排在 `rankneedle-name.md` 之前），计数变为 5 文件 / 3 文件夹 / 8 条结果。页面与顶栏 placeholder 为「搜索文件名」。

**文件系统排序**：路径比较前整体转小写；因此 `alpha-content.md`、`Beta-content.md`、`Zeta-content.md` 按 a/b/z 排，`中文pathneedle.md`（UTF-8 `E4…`）排在 `阿pathneedle.md`（`E9…`）之前。相同文件夹/文件 basename（`twin/` 与 `twin.md`）先文件夹后文件。

**归档虚拟路径**：归档容器（按扩展名识别）只作为 File 名称结果、loading scene 为 extract；内部条目与虚拟目录不参与搜索；`dir=sample.zip` / `dir=sample.zip/docs` 均 302 回退到无 `dir` 的全局搜索；归档虚拟目录页面的顶栏搜索不带 `dir`，回退页表单也没有 `dir` 隐藏字段。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 全局排序 | `q=rankneedle` | 3 文件夹 → 3 个 Doc name（含 count3）→ 2 个 Text name → File name → 4 个 Doc content → Text content；同层按路径小写 | 单元 + 集成 |
| scope 优先 | `q=rankneedle&dir=scope` | scope 文件夹、scoped text name、scoped content 排最前；随后全局 10 组；计数与全局一致 | 单元 + 集成 |
| scope 自名 | `q=scope&dir=scope`；`q=nested&dir=nested` | scope 根文件夹不出现；后者无结果 | 单元 + 集成 |
| 祖先目录名 | `q=nested`；`q=child` | 前者仅 `nested/` 文件夹且无 hit 行；后者按真实 basename+内容命中 | 单元 + 集成 |
| 同名目录/文件 | `q=twin` | 文件夹 `twin/` 先于 `twin.md`；文件 count=2 | 单元 + 集成 |
| 名称+内容 | `q=case`、`q=both-rankneedle` | match=name；count=名称 1 + 内容行数 | 单元 + 集成 |
| 路径大小写/中文 | `q=pathneedle`、`q=rankneedle` | 小写字节序：alpha/Beta/Zeta；中文按 UTF-8 序 | 单元 + 集成 |
| 稳定性/大小写 | 重复请求；`RANKNEEDLE` | 组顺序稳定；查询大小写不影响排序 | 单元 + 集成 |
| 分组徽标 | 有/无文件夹；`countneedle-folder` | 有文件夹才显示文件夹徽标；folder 无 hit 行、链接 `/dir/`、generic 场景 | 单元 + 集成 |
| 插件关闭 | `ext-search-content=false` | 非文件夹均 File/name；无内容层；10→8 组；5 文件/3 文件夹/8 结果；placeholder 切换 | 单元 + 集成 |
| 归档 scope | 临时 ZIP；`dir=sample.zip*`；归档目录页 | 内部不索引；容器 File/extract；虚拟 scope 302；顶栏/回退表单无 `dir` | 单元 + 集成 |
| 排序稳定 | 同请求重复 | 组列表、kind、match、hits 完全一致 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/search/query/SCH-02/README.md`](../../../../tests/fixtures/search/query/SCH-02/README.md)。`root/` 用 `rankneedle`、`pathneedle`、`twin`、`nested` 等查询覆盖所有排序层；`sample.zip` 在集成临时副本生成。
- 单元：`tests/unit_search.rs::query::sch_02_scope_priority_sort_and_groups`（`tests/unit/search/query/sch_02_scope_priority_sort_and_groups.rs`）覆盖全局/scope 完整顺序、祖先/同名/大小写/中文、插件关闭、归档 scope 与文件夹组形状。
- 集成：`tests/integration/search/query.mjs` 的 `SCH-02`（实现于 `_query-02.mjs`）用真实二进制验证顺序、计数、稳定性、插件关闭与归档回退。
- 实现入口：[`src/server/search.rs`](../../../../src/server/search.rs)（`SearchKind::rank`、`SearchGroup::match_rank/count`、`search_files` 排序段、`search_group_html`）、[`src/server/page.rs`](../../../../src/server/page.rs)（顶栏 scope）。

## 已知边界

- **排序是批内排序**：续页独立排序后再由客户端追加，跨批不会重新全局排序；跨批顺序由游标/阶段顺序保证（见 SCH-03）。
- **scope 根文件夹不出现**：`dir=needle-folder` 时 `needle-folder/` 自身不会作为文件夹结果（phase 0 depth 0 + phase 1 跳过）；其余全局文件夹仍在。
- **同名/同路径小写**：路径比较用 `to_lowercase()` 的字节序；大小写不同的真实文件名若在同一目录（非大小写敏感文件系统）会得到相同比较键，稳定排序保留 walk 顺序。测试断言的是可稳定复现的确定性顺序。
- **子串命中**：`rankneedle-folder` 与 `zzz-rankneedle-folder` 都会匹配 `rankneedle-folder`；本套件用 `zzz-rankneedle-folder` 隔离单个文件夹结果。
- **`scope` 查询也命中 `content-scope.md`**：其 basename 本身含 `scope`，所以是 name 命中（Doc）并排在 Text name 命中之前；不是仅内容命中。
- **归档容器识别按扩展名**（`ArchiveKind::detect`）：`.zip` 等容器不扫正文，只按名称命中；不是真正的 ZIP 也会因扩展名被当作容器。
