# BRW-12 搜索范围（名称 / 内容）夹具

静态 `root/` 可直接作为 `--root` 启动：`fixture/readme.md`、`tests/fixtures/a.txt`、`docs/guide.md`、`notes.md`。用于验证两条车道的差异：

- **名称范围**（默认）：搜 `fixture` → `fixture/`（名称完全匹配，第 1 条）、`tests/fixtures/`（名称前缀）、`fixture/readme.md`、`tests/fixtures/a.txt`（仅路径命中）；**不含** `notes.md`（只有内容命中）。搜 `内容关键词` → 无结果（没有路径包含它）。
- **内容范围**：搜 `fixture` → `notes.md`、`tests/fixtures/a.txt` 两个文件（带匹配行）；**不含**目录行、`fixture/readme.md`（仅路径/内容不含）与 `docs/guide.md`。搜 `内容关键词` → `docs/guide.md`。
- 全量/旧混合模式（`scope=all`，缺省）：仍返回目录与路径/内容混合结果（`fixture` 含 5 项，`notes.md` 最后）。

单元/HTTP/浏览器还在临时目录中动态生成 55 个文件名/内容用于名称偏移分页（50+5）、内容 walk 游标分页（`v2.content.51.`）、多根前缀与 `scope`/游标错误；不提交大文件或生成物。

运行：

```bash
cargo test --test unit_browse --locked search::brw_12
node tests/run-feature.mjs BRW-12 --jobs 1
```

规范见 [`docs/features/browse/search/BRW-12.md`](../../../../../docs/features/browse/search/BRW-12.md)。

切换稳定性（2027-01-01）：标签 `mousedown` 不抢焦点（焦点环不闪）与加载态保持弹窗高度（临时 `min-height` 在结果/无结果/失败时清除）由 `_search-12-ui.mjs` 覆盖；内容行 `href` 带命中范围与源码页局部高亮见 BRW-10/SRC-01/SRC-02。
