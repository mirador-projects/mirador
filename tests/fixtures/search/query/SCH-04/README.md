# SCH-04 · 计数、截断、空态与无 JS

静态夹具根 `root/` 可直接作为 `--root` 启动：

- `countneedle-folder/`、`countneedle-name.md`、`countneedle-body.md`（名称 + 2 行内容）、`countneedle-other.txt`（名称 + 1 行内容）：精确计数 `3 个文件 / 1 个文件夹 / 7 条结果` 与组内 `N 条结果`。
- `manyhits.md`（7 行 `truncneedle`）、`truncneedle-name.md`（名称 + 7 行 `truncneedle`）：默认 `hits_per_file=5` 下 `5+ 条结果` / `6+ 条结果`、`已显示` 部分计数、无继续链接。
- `A&B #tag.md`：特殊字符文件名与片段 HTML 转义、查询 `&` 与 `<b>` 等转义。
- 集成场景在临时目录生成 12 个 `nojs-*` 文件、5 个 `page-*` 文件、空首轮/后批截断/游标页等小目录，覆盖 JS 追加、无 JS 逐页、空态替换、exact 恢复与截断跨批保留。

## 覆盖分支

- `exact = !more && !truncated && !from_cursor`；`data-search-exact/state/more/truncated/from-cursor` 与 `search-more-wrap` 属性。
- 精确计数（文件/文件夹/结果；文件夹也贡献 1 条结果）与 `已显示 …` 部分计数；空查询页、最终无结果、空首轮仍有更多、空 cursor 页的文案。
- 单文件截断：`N+ 条结果`、`data-truncated`、`已显示`、无继续链接；即使扫描完成也不显示 exact。
- 无 JS：完整 HTML、原生 cursor 链接翻页、无高亮/无 JS 追加、meta 部分计数、表单 marker；有 JS：追加后移除/替换空态、重算计数、exact 恢复条件、from-cursor 不恢复 exact、截断跨批保留（body 属性不追写的实测边界）。
- 继续搜索区居中/两行堆叠、扫描数文案、移动端 390px 搜索头与统计徽标无溢出、按钮可见标签。
- `--no-search` 404 且各页面无搜索入口。

## 运行

```bash
node tests/run-feature.mjs SCH-04
cargo test --test unit_search query::sch_04
```

规范：[`docs/features/search/query/SCH-04.md`](../../../../../docs/features/search/query/SCH-04.md)。
