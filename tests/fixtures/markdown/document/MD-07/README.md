# MD-07 · 大 Markdown 轻量源码

本夹具用于超 `--max-preview` Markdown 进入轻量源码、下载/复制、分块规则、编码标签与无 JS 可读。`root/` 可直接作为 `--root` 启动；大文件与边界文件由集成场景在临时副本中生成。

## 覆盖内容

- `normal.md`：未超限文档（`smallneedle` 第 3 行），验证搜索结果 `#L` 与正常渲染。
- `page.html`：小 HTML，用于对比“HTML 正常渲染而源码轻量”（更大的 HTML 由场景生成）。
- `notes.txt`、`pixel.svg`：root 可直接启动的最小文本/图片。
- 集成场景动态生成：`big.md`（含 `BIG_END_MARKER` 与 `bigonlyneedle`）、恰好等于/超过 1K 上限的 `exact.md`/`over.md`、`.html` 大文件、4KB PNG、>256KB 且 >500 行的分块文档、>256KB 少量行、≤256KB 多行、UTF-16LE BOM 文档；并改写内容验证轻量源码不命中渲染缓存。

## 运行

```bash
node tests/run-feature.mjs MD-07
cargo test --test unit_markdown document::md_07
```

规范：[`docs/features/markdown/document/MD-07.md`](../../../../../docs/features/markdown/document/MD-07.md)。
