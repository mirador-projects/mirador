# BRW-10 全局搜索夹具

小型静态样例，`root/` 可直接作为 `--root` 启动：`_search` 真实文件（无标记时普通文件优先）、`docs/guide.md`、`page.html`、`plain/note.txt`、`scripts/example.rs`、隐藏文件 `.env`、隐藏目录 `.hidden/`、生成目录 `node_modules/` 与 `target/`、中文路径 `中文 目录/说明.md` 以及仅路径命中的 `星舟-笔记.txt`。

静态样例只保留小文件；大目录（50/51 个命中文件用于结果上限）、多根临时根、真实 ZIP、2 MiB 边界、GBK/UTF-16/UTF-32、符号链接/FIFO/socket 与 `--verbose` 日志均在集成/单元测试的临时目录中现场生成，不提交大文件或生成物。

查询词 `星舟` 在 `root/` 中命中 7 个文件（1 个路径命中 + 6 个内容命中）；隐藏目录与 `node_modules`/`target` 不参与，隐藏文件 `.env` 可命中。

运行：

```bash
cargo test --test unit_browse --locked search::
node tests/run-feature.mjs BRW-10 --jobs 1
```

规范见 [`docs/features/browse/search/BRW-10.md`](../../../../../docs/features/browse/search/BRW-10.md)。
