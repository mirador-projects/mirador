# MD-04 · 裸 HTML 透传、标题锚点、front matter 与扩展名

本夹具覆盖裸 HTML 透传与 CSP 边界、标题 id/锚点、front matter 行号与扩展名路由。`root/` 可直接作为 `--root` 启动。

## 覆盖内容

- `raw.md`：裸块/内联 HTML、`<script>`、`<iframe>`、`<img>`（含 `onerror` 与 `javascript:`）、裸 `<table>`、`<a href="javascript:">`、已有 id 的裸标题；代码 span/围栏内 HTML 转义。
- `headings.md`：h1–h6、重复与 `重复-1` 冲突去重、中文/emoji/标点 slug、标题内强调/代码/链接、空标题 `-1`；`empty-headings.md` 覆盖三个空标题生成 `-1/-2/-3`；`script.md` 用于真实浏览器 CSP 断言（裸 script/onerror/javascript: 不执行）。
- `frontmatter*.md`、`boundary.md`、`triple-dash.md`：front matter 消费与原始行号、真实 CRLF 字节（`.gitattributes` `-text`，集成先断言含 `\r\n`）、BOM、空块、未闭合、正文中 YAML 与三连 `---` 边界。
- `doc.md`、`doc.markdown`、`UPPER.MD`、`UPPER.MARKDOWN`：渲染入口；`comp.mdx`、`manifest.mf`：源码页（MDX/Manifest 标签、无预览）；`page.html`、`page.xhtml`：主 origin 原字节顶层文档（`?raw=1` 为源码页）。
- `img.png`、`guide.md`：本夹具自带输入；`UPPER.MD` 与 `doc.md` 内容相同，避免大小写不敏感文件系统冲突。

## 运行

```bash
node tests/run-feature.mjs MD-04
cargo test --test unit_markdown render::md_04
```

规范：[`docs/features/markdown/render/MD-04.md`](../../../../../docs/features/markdown/render/MD-04.md)。
