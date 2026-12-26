# SCH-03 · 分批扫描、游标、限制与继续搜索

静态夹具根 `root/` 可直接作为 `--root` 启动：

- `doc.md`（正文 1 条 `needle`）、`needle-notes.md`（仅 basename 命中）、`nested/child.md`（正文 1 条）、`notes.txt`（无命中）、`manyhits.md`（5 行 `perfiletoken`，用于 `--search-hits-per-file`）。
- 选择 `needle` 可在小 limit 下观察扫描文件数、结果组数、内容条数、游标推进与空续页。

大目录、名称命中预算与重启配置在临时目录生成/启动：

- 集成场景生成 240 个文件（根 120 + `scope/s-*` 80 + `scope/sub/ss-*` 40），用 `--search-scan-files 7 --search-max-groups 11 --search-max-hits 20 --search-hits-per-file 3 --search-scan-time-ms 60000` 逐页断言 35 页、游标序列、in_scope 跨阶段排序、无重复无遗漏。
- 生成 6 个 `namehitneedle-*.md` 验证名称命中不计入 `max_hits`。
- 使用临时配置目录验证 `--search-*` 值持久化到 `settings.toml` 并在同运行单元无标志重启后继续生效；CLI 0/超上限值被拒绝。

## 覆盖分支

- 默认限制值（2000 / 1200ms / 40 / 200 / 5）与范围校验（0 不允许、硬上限）。
- `scan_files` 与时间预算提前停止、两阶段扫描（scope phase 0、余下树 phase 1）、目录计入游标而 `scanned` 只数文件。
- 游标编码 `phase * 10_000_000 + index`：0 起始、无 scope 时 `< stride` 归一为 phase 1、scope 时停留在 phase 0、续页编码、组上限/命中上限触发的续页与空续页边界。
- `max_groups`（含恰好达到上限仍标记 more 的实测边界）、`max_hits`（只计内容命中、按批重置、恰好达到上限也标记 truncated）、`hits_per_file`（超出才标记、`N+ 条结果`、无续页）。
- 游标解析失败/负值/usize 溢出回退 0；超过 `SEARCH_MAX_CURSOR` 钳制到 20_000_000（phase 2 → 空 from-cursor 页）；幂等性。

## 运行

```bash
node tests/run-feature.mjs SCH-03
cargo test --test unit_search query::sch_03
```

规范：[`docs/features/search/query/SCH-03.md`](../../../../../docs/features/search/query/SCH-03.md)。
