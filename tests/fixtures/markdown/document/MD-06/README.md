# MD-06 · 文档行定位与搜索落点

本夹具用于 `#L<n>` 行定位、`linetarget.ts` 选择/滚动/高亮定时、搜索落点与标题 id 冲突边界。`root/` 可直接作为 `--root` 启动。

## 覆盖内容

- `line.md`：带唯一标记的段落、列表（含嵌套）、引用、表格、围栏代码与足够滚动填充；集成场景按标记动态计算行号，覆盖最小块选择、空白行回退、代码行锚点、越界落点、滚动避开 sticky 岛头与 2400ms 高亮。
- `heading.md`：`# L1` 标题（slug `l1`）与正文；验证 `#l1` 标题锚点与 `#L3` 行定位互不冲突。
- `search.md`：`needle` 内容行；搜索结果链接 `/search.md#L<n>` 点击后落在渲染页对应块。
- `pixel.svg`：小图片，保持 root 可直接启动；延迟高亮/代码行重放用文档在临时副本中生成。

## 运行

```bash
node tests/run-feature.mjs MD-06
cargo test --test unit_markdown document::md_06
```

规范：[`docs/features/markdown/document/MD-06.md`](../../../../../docs/features/markdown/document/MD-06.md)。
