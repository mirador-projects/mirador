# SCH-05 · 结果链接、行定位与搜索交互

夹具根 `root/` 可直接作为 `--root` 启动：

- `doc.md`（`needle` 在第 3/5 行）、`plain.txt`（第 2 行）、`code.rs`（第 2 行）：Markdown/文本/源码行定位落点。
- `manual.html`、`manual.xhtml`：HTML/XHTML 内容命中链接到 `?raw=1#L2` 源码页。
- `中文 关键词.md`、`结果 目录/inside.md`、`A&B #tag.md`：中文/空格/`&`/`#` 路径编码、文件夹链接与片段转义。
- `sub/broken-utf32.md`（UTF-32 BOM）：basename 命中回退父目录 `/sub/`，点击后返回定位高亮 `broken-utf32.md`。
- `image.png`（图片预览场景）、`blob.dat`（二进制下载无 loading 场景）、`sub/ok.md`（scoped 弹层提交）、`sample.zip`（集成时生成，`extract` 场景）。
- 集成场景另生成临时目录验证查询高亮（文件夹名、basename、目录段、片段、大小写、CJK/emoji 偏移）以及继续搜索 fetch 机制（busy、失败重试、8s 超时、pageshow、URL/刷新）。

## 覆盖分支

- 结果结构/链接：Folder→目录、Doc/Text→`/path#L<n>`、HTML/XHTML→`?raw=1#L<n>`、文件标题/名称命中无行；fallback 父目录 `data-return-dir/file`；aria label；loading scene（preview/generic/extract/无）；无独立「打开文档/源码」按钮。
- 浏览器落点：Markdown `.line-target`、文本/源码 `.gutter a#L.target` + `.source-target-line`、HTML/XHTML 源码页行高亮、文件夹/文档标题链接、fallback 返回定位高亮。
- 搜索页 JS：结果高亮（不碰 icon/badge/已有 mark、大小写不敏感、emoji/CJK 偏移）、继续搜索 fetch（`Accept: text/html`、abort signal、busy 防重入、失败重试、8s 超时、pageshow、插入/空态/计数/exact/截断、URL 不更新/刷新回首批、from-cursor 不恢复 exact）。
- 顶栏搜索浮层：桌面点击/`/`、输入框与修饰键不触发、Esc/外点、层叠、表单 marker/dir、提交 loading（`search` 场景/`正在搜索`/`se-lens`）、内容插件关闭文案、无 JS 链接、移动端 `/` 全局跳转与搜索按钮带 scope 跳转。

## 运行

```bash
node tests/run-feature.mjs SCH-05
cargo test --test unit_search query::sch_05
```

规范：[`docs/features/search/query/SCH-05.md`](../../../../../docs/features/search/query/SCH-05.md)。
