---
id: SCH-03
fixture: tests/fixtures/search/query/SCH-03
unit: tests/unit_search.rs::query::sch_03_batches_cursor_limits_and_continue
integration: tests/integration/search/query.mjs
---

# SCH-03 分批扫描、游标、限制与继续搜索

## 行为

**可配置限制与默认值**：`SearchLimits` 默认 `scan_files=2000`、`scan_time_ms=1200`、`max_groups=40`、`max_hits=200`、`hits_per_file=5`；均可由 `--search-scan-files`、`--search-scan-time-ms`、`--search-max-groups`、`--search-max-hits`、`--search-hits-per-file` 或设置页修改。所有值必须为正；上限分别为 10,000,000 / 3,600,000 / 10,000 / 100,000 / 10,000，`0` 不表示无限。CLI 启动时校验并以中文错误拒绝。run 选项会持久化到运行单元 `settings.toml`；同一运行单元不带搜索标志重启时沿用已保存值（显式 CLI 标志优先）。

**分批与两阶段**：每次请求先按 `dir` 计算 scope。scope 存在时 phase 0 遍历 scope 子树（`in_scope=true`），phase 1 遍历 root 并跳过 scope 子树（`in_scope=false`）；无 scope 时只跑 phase 1（从全局 root 起算）。预算在一个请求内跨阶段累计：`scan_files` 统计已处理的文件（目录、隐藏/跳过项不计数），`scan_time_ms` 在读取每个 walk entry 之前检查；命中任一上限（或组/命中上限）即停止并令 `more=true`。只有真正停下才 `more=true`；`next_cursor` 始终按最后所停阶段与已消费的 walk entry 数编码。

**游标**：`cursor = phase * 10_000_000 + index`，`index` 是该阶段 walker（已过滤）中最后一个已处理 entry 之后的下一位置，包含根目录与目录项，不等于已扫描文件数。`cursor=0`：有 scope 时从 phase 0 index 0 开始，无 scope 时从 phase 1 index 0 开始。非 0 游标：`phase = min(cursor / 10_000_000, 2)`、`index = cursor % 10_000_000`；无 scope 且 phase 仍为 0 时归一为 phase 1 index 0。`phase > 1` 不会进入扫描循环。解析失败、负数、小数、`usize` 溢出均回落 0（即首屏）；大于 `20_000_000` 的值被钳制为 `20_000_000`（phase 2 → 空 from-cursor 页）。相同游标请求幂等（除 CSP nonce 外结果一致），续页不重复上一批 entry。

**组/命中/单文件上限**：
- `max_groups`：组数达到上限即停止（文件夹组也计数），并置 `more=true`。若恰好在此批最后一个匹配 entry 达到上限，仍会给出续页；续页可能为空且显示最终空态。
- `max_hits`：只把内容命中计入预算；basename 命中不计入，所以结果总数可以超过 `max_hits`（例如 `max_hits=2` 时显示 3 条结果）。预算按批重置。达到上限时置 `truncated=true` 并停止；刚好在最后一次内容命中达到上限也会标记 truncated/more（即使没有实际丢弃行）。
- `hits_per_file`：仅当单个文件还有下一条匹配行、且已收集行数达到上限时才截断该文件，置组 `truncated` 与全局 `truncated`；不停止扫描、不产生 `more`；组徽标显示 `N+ 条结果`（N=名称命中+已收集内容行），`exact` 为 0，页面不出现“继续搜索”。恰好 N 行内容不会截断（默认 5 行文件为精确的 5 条结果）。
- `scan_time_ms`：墙钟预算；在读取每个 entry 之前检查，提前触发即停止；自动化用 5ms + 120×64KiB 验证会提前停止，不保证每批至少扫描一个文件（见“已知边界”）。

**继续搜索**：`more=true` 时页面输出 `.search-more-wrap`（`data-search-more="1"`，若同时截断则加 `data-search-truncated="1"`），包含“这一轮搜索了 N 个文件，还有更多文件未搜索。”与 `a.search-more` 链接；链接按 `q`、可选 `dir`、`cursor` 生成（`q`/`dir` 用 `NON_ALPHANUMERIC` 编码，HTML 中 `&` 转义为 `&amp;`）。页面 meta 使用“已显示 …”且 `data-search-exact="0"`、`data-search-state="partial"`、`data-search-from-cursor="1"`（首屏没有该属性）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 默认值/校验 | `Limits::default().search`；五个 flag 设 0 或超上限 | 2000/1200/40/200/5；0 与超上限被中文错误拒绝；CLI 非零退出 | 单元 + 集成 |
| scan_files 分批 | `--search-scan-files 2`，`q=needle` | 批1 `[doc.md]` cursor 10000003 scanned2；批2 `[needle-notes, child]` cursor 10000006 scanned2；批3 空 from-cursor | 单元 + 集成 |
| 游标组成 | 根目录、目录项、非命中文件 | cursor 按 walk index（含目录），scanned 只数文件 | 单元 + 集成 |
| 大目录 240 文件 | `dir=scope`，scan=7/组=11/命中=20/单文件=3 | 35 页；前 34 页 7 组、末页 2 组；游标 8…78、86…121、10000007…10000119；跨阶段批 ss-039 + a-000..005；无重复遗漏 | 集成 |
| 游标幂等 | 相同 cursor 重复请求 | 结果/计数/链接一致 | 单元 + 集成 |
| 游标解析 | abc、-1、1.5、usize 溢出 | 回落 cursor=0 的首屏（完整且 exact） | 单元 + 集成 |
| 游标边界 | 1/10000000；10000001/10000002；10000006；19000000/20000000/20000001/30000000 | 1 与 10M 归一 phase1 index0；10000002 跳过 root+doc；10000006 空；≥19M/20M 为空 from-cursor 页且无更多 | 单元 + 集成 |
| scope 游标 | `dir=nested` cursor 0/1/2/10000000 | 0/1 含 in_scope child；2 与 10M 跳过 scope 进入全局；1 仍会继续 phase1 全局 | 单元 + 集成 |
| 组上限 | `--search-max-groups 2`；恰好 2 个匹配组 | 批1 `[needle-notes, doc]` cursor 10000004；续页 `[child]`；恰好 2 组时仍 more，续页为空 from-cursor | 单元 + 集成 |
| 命中上限 | `--search-max-hits 2`；名称命中文件 | 批1 3 文件/3 结果（内容命中 2 + 名称 1），truncated+more，续页空；名称命中 6 文件不触顶、exact=1 | 单元 + 集成 |
| 单文件上限 | `--search-hits-per-file 2` vs 默认 5；5 行/7 行文件 | 2 行截断 `2+`/`5+`/`6+`，无更多；默认 5 行精确 `5 条结果` | 单元 + 集成 |
| 时间预算 | 120×64KiB、`--search-scan-time-ms 5` | 提前停止、more 链接存在、exact=0 | 单元 |
| 重启生效 | 同 configDir/unit 先带 flag 启动，再不带 flag 启动 | `settings.toml` 持久化；第二次行为/计数/游标一致 | 集成 |
| 空查询 | `q=` 带 cursor | 初始页，忽略 cursor | 单元 |

## 验证映射

- 夹具：[`tests/fixtures/search/query/SCH-03/README.md`](../../../../tests/fixtures/search/query/SCH-03/README.md)。静态 root 提供 `needle`/`perfiletoken` 小样例；240 文件大目录、6 个名称命中文件、临时配置目录在集成/单元中动态生成。
- 单元：`tests/unit_search.rs::query::sch_03_batches_cursor_limits_and_continue`（`tests/unit/search/query/sch_03_batches_cursor_limits_and_continue.rs`）覆盖限制校验、scan/组/命中/单文件/时间预算、游标解析与钳制、跨阶段批、幂等与去重。
- 集成：`tests/integration/search/query.mjs` 的 `SCH-03`（实现于 `_query-03.mjs`）用真实二进制覆盖 CLI 校验、`--search-*` 行为、持久化重启、240 文件 35 页精确游标与无重复/遗漏。
- 实现入口：[`src/server/search.rs`](../../../../src/server/search.rs)（`SEARCH_CURSOR_STRIDE`、`SEARCH_MAX_CURSOR`、`encode_search_cursor`、`decode_search_cursor`、`search_files`、`render_search`）、[`src/limits.rs`](../../../../src/limits.rs)（`SearchLimits`、`Limits::validate`、`MAX_SEARCH_*`）、[`src/cli.rs`](../../../../src/cli.rs)（`--search-*` 解析与校验）、[`src/settings.rs`](../../../../src/settings.rs)（run 选项持久化/恢复）、[`src/server/boot.rs`](../../../../src/server/boot.rs)。

## 已知边界

- **`max_groups` 恰好到达上限仍标记 more**：组数一达到上限就立即停止并 `more=true`，即使那是最后一个匹配 entry。续页因此可能是空页并显示「没有找到相关内容。请换一个更短的关键词。」；本套件断言该实测行为，未改生产代码。
- **`max_hits` 是内容命中预算且按批重置**：basename 命中不计入，显示结果数可超过 max_hits；恰好命中 cap 也置 `truncated=true`；续批不继承上一批的 truncated。跨批显示的累计结果数可超过配置值。
- **`hits_per_file` 只有超过上限才截断**：恰好 5 行不截断；截断不停止扫描也不产生继续链接；`N+ 条结果` 的 N 含 basename 命中（7 行 + 名称命中 → `6+`）。
- **游标超出阶段/范围**：`>= 20_000_000` 被钳制到 phase 2 → 空 from-cursor 页；`19_000_000`（phase1 超大 index）或 `10000006` 这类越过末项的游标同样返回空 from-cursor 页、无继续链接。`usize` 溢出的超大数字因解析失败反而回落首屏（与钳制路径不同）。
- **时间预算可在首个 entry 前触发**：`scan_time_ms` 检查发生在处理 entry 之前，极端慢 I/O 下该批可能扫描 0 个 entry；按代码此时 `next_cursor` 可能与当前游标相同（该极端时序未在套件中构造，仅记录风险）。自动化只验证 5ms + 120×64KiB 会提前停止并给出继续链接，不依赖最小扫描数量。
- **无 scope 时 `cursor < 10_000_000` 归一为 phase1 index0**：`cursor=1` 等并不会跳过任何 entry，只改变 `from_cursor`/`exact`。
- **目录不计入 `scanned`**：组上限落在文件夹时，“这一轮搜索了 N 个文件”的 N 可能为 0。
