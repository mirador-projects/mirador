# BRW-11 搜索目录名夹具

静态 `root/` 可直接作为 `--root` 启动：`docs/guide.md`、`docs/features/a.txt`、`top.md`、中文目录 `中文 目录/说明.md`。静态夹具只保留小文件；**空目录**（`docs/empty/`、`中文 目录/空 子目录/`）、长列表目录（`m-00`..`m-39` 用于滚动定位）、55 个目录用于分页、真实 ZIP 容器、符号链接目录与多根临时根都在测试临时副本/临时目录中现场生成，不提交空目录或生成物。

静态样例查询：

- `docs` → `docs`、`docs/empty`、`docs/features` 三个目录命中 + `docs/features/a.txt`、`docs/guide.md` 两个文件命中（共 5 个结果）；目录与文件同在 path 命中段，按小写路径升序。
- `empty` → 仅 `docs/empty` 目录命中（空目录也可被搜到）。
- `中文` → `中文 目录`、`中文 目录/空 子目录` 两个目录 + `中文 目录/说明.md` 文件（编码后的父目录 href）。
- 根目录本身、符号链接目录与归档内部条目不是目录命中（见规范边界）。

运行：

```bash
cargo test --test unit_browse --locked search::brw_11
node tests/run-feature.mjs BRW-11 --jobs 1
```

规范见 [`docs/features/browse/search/BRW-11.md`](../../../../../docs/features/browse/search/BRW-11.md)。
