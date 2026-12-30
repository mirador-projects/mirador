# BRW-06 · 目录/文件路由、MIME 与下载

本夹具提供不同 MIME、文本嗅探、下载与标记交互样例，用于验证目录/文件路由、Content-Disposition 与 HEAD。

## 覆盖内容

- 路由：目录缺尾斜杠 301 保留 query、文件尾斜杠（含 `%2f`）404、原始 `../` 归一与根外 403、`?raw=1`/`?download=1`/`?view=1`/内部 marker 交互、`?download=1` 对目录无效、目录 `?download=zip&prepare=1` 返回 token/name（详细打包在 BRW-05）。
- MIME 与嗅探：`page.html`（原字节 `text/html`、`?raw=1` 源码页）、`page.xhtml`（`application/xhtml+xml`）、`a.md`（渲染/源码/下载）、`notes.txt`、`README`、`sample.rs`、`sub/app.js`、`sub/style.css`、`sub/data.json`、`noext-text`（无扩展名 UTF-8 文本）、`noext-bin`（含 NUL 的二进制）、`bin.dat`、`module.wasm`（二进制 `application/wasm`）、`image.png`、`sample.pdf`、`clip.mp4`、`audio.wav`、`evil.svg`（SVG sandbox CSP）、`中文 目录/文件.md`。
- Content-Disposition：`报告 2024.txt` 的 ASCII 回退 + RFC5987；临时副本中生成含 CR/LF、引号、分号、反斜杠、emoji 与全空格文件名的文件，验证头部净化；含反斜杠的文件名在路由层直接 400（不可寻址）。
- 真实文件优先：临时副本中创建真实 `search`、`_nav`、`_assets/app.css` 文件（真实 `_nav` 目录版本由 BRW-07 单元测试覆盖）；验证 `_nav`/`_assets` 无 marker/错误 marker 回退真实文件/目录、正确 marker 才走内部路由，`/search` 始终按真实文件（或 404）处理、旧搜索 marker 被忽略。
- `--max-preview` 不强制下载：集成场景单独启动小上限服务器，验证文本/Markdown/HTML/图片仍内联返回（轻量规则由 source 类覆盖），只有显式 `?download=1` 才附件。

## 运行

```bash
cargo test --test unit_browse directory::brw_06_routes_mime_downloads
node tests/run-feature.mjs BRW-06
```

规范：[`docs/features/browse/directory/BRW-06.md`](../../../../../docs/features/browse/directory/BRW-06.md)。
