# BRW-04 · 面包屑与返回原行定位

本夹具提供多层目录、中文/空格/`#`/`&` 路径与一个媒体行，用于验证面包屑和返回原行定位。

## 覆盖内容

- 目录面包屑：根名链接、祖先编码链接带尾斜杠、当前段为纯文本、文件名为当前段非链接；`alpha/nested/deep.md`、`中文 目录/文件.md`、`space dir/note.md`、`a#b.md`、`a&b.txt`。
- 搜索页 tail「搜索」、错误页不渲染面包屑（Other 无 tail）；归档虚拟路径面包屑由临时生成的 `bundle.zip` 覆盖。
- 返回定位：点击目录行/文件行后浏览器返回、文件页面包屑返回、搜索 fallback 结果返回、归档虚拟目录与真实目录记录互不串、嵌套目录记录互不串、媒体/下载/data-zip/修饰键不记录、缺失行、损坏/过期/旧格式存储、24 条上限与 TTL 10 分钟。
- 集成场景在临时副本中额外生成 `many/`（40 个文件，用于滚动与居中）、`bundle.zip`（含 `docs/a.md`、`docs/sub/b.md`）、`sub/needle-fallback.txt`（UTF-32 BOM，触发搜索 fallback `data-return-dir/file`）。

## 运行

```bash
cargo test --test unit_browse directory::brw_04_crumbs
node tests/run-feature.mjs BRW-04
```

规范：[`docs/features/browse/directory/BRW-04.md`](../../../../../docs/features/browse/directory/BRW-04.md)。
