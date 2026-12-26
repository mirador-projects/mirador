# SCH-02 · 当前目录优先、排序与分组

夹具根 `root/` 可直接作为 `--root` 启动。查询 `rankneedle` 覆盖完整排序维度：

- 文件夹名命中：`rankneedle-folder/`、`scope/rankneedle-dir/`、`zzz-rankneedle-folder/`（按路径排序，均排在文件之前）。
- 文件 basename 命中：`both-rankneedle.md`（名称 + 2 行正文，count=3）、`rankneedle-name.md`、`rankneedle-name.txt`、`scope/scope-rankneedle.txt`、`rankneedle-blob.bin`（File）。
- 仅内容命中：`alpha-content.md`、`Beta-content.md`、`scope/content-scope.md`、`Zeta-content.md`（Doc），`content-only.txt`（Text），按 kind 再按路径小写排序。
- `twin/` 与 `twin.md`：同名目录排在文件之前；`nested/child.md`：查询 `nested` 时只出现文件夹结果，不因祖先目录名把文件当 basename 命中。
- `apathneedle.md`、`Bpathneedle.md`、`Zpathneedle.md`、`中文pathneedle.md`、`阿pathneedle.md`：路径小写与 UTF-8 顺序。
- 集成场景在临时副本里生成 `sample.zip`（`docs/a.md` 内容 `rankneedle inner`），验证归档内条目不进搜索、虚拟路径不作为 scope 回退。

## 覆盖分支

- 全局排序：`in_scope` → match rank（Folder / basename / 仅内容）→ kind（Folder/Doc/Text/File）→ 路径小写；文件夹组无 hit 行、标题链接目录。
- `dir=scope`：scope 子树 phase 0 优先，其余树 phase 1；scope 是优先级不是过滤；scope 自身文件夹不出现；scope 与全局计数一致。
- 内容搜索插件关闭：文件统一降为 File，仅保留 basename/文件夹命中，排序按路径；placeholder 切换为「搜索文件名」。
- 排序稳定性、查询大小写、中文路径、同名目录/文件、仅祖先目录名、归档 scope 回退。

## 运行

```bash
node tests/run-feature.mjs SCH-02
cargo test --test unit_search query::sch_02
```

规范：[`docs/features/search/query/SCH-02.md`](../../../../../docs/features/search/query/SCH-02.md)。
