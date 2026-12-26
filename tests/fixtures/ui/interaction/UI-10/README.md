# UI-10 · 字体、图标、资产按需加载、压缩与零外链

规范：[`docs/features/ui/interaction/UI-10.md`](../../../../../docs/features/ui/interaction/UI-10.md)。

## 覆盖分支

- 字体：4 个预载（Roboto 正体/斜体、Roboto Mono、Material Symbols Rounded UI）、`@font-face` 版本占位注入、`font/woff2` MIME、immutable 缓存；全量 Material Symbols 5.2MB 字体作为回退资产只在请求时提供。
- 资产：`/_assets/<name>?__mirador=asset&v=<hash>` marker + 版本；无 marker 走普通文件路径 404；MIME/`nosniff`/`Cache-Control: immutable`；gzip/br 与 `Vary: accept-encoding`。
- 界面图标：`.icon.material-symbols-rounded[data-icon]` + `::before` 文本、按钮 `textContent` 干净；文件图标 40 个内嵌 SVG 映射、未知回退 `draft`、文件夹 `folder`、统一底块。
- 岛屿清单：doc/source/dir/archive/加密密码页/轻量源码的 `body[data-islands]`；settings 仅设置页；archive 仅密码弹窗；source/minimap 仅普通源码。
- highlight：源码页与含 `<pre>` 文档加载，无代码文档/目录/搜索/轻量源码/高亮插件关闭不加载。
- Worker 按需：普通源码页不请求 `hlworker.js`/格式化 worker；超大单块源码请求 `hlworker.js`；点击格式化请求 `formatworker-core.js`。
- 零外链：页面 head 无外部 `<link>`/`<script src>`；真实浏览器加载文档页的全部请求均为同源或 data:。

## 动态内容

- 集成场景在临时 root 生成 `huge.rs`（>256K 字符单块源码，触发 Worker 高亮）；轻量源码用 `--max-preview 150` 下的 `big.txt`（场景生成）。
- 图标夹具 `icons/` 覆盖 `.env`/`Dockerfile`/`Makefile`/常见扩展名/未知扩展名/子目录；`sample.zip`、`encrypted.zip` 复制自旧 archives 小样例。
- 高亮插件关闭在 Rust 单元测试中通过 `PluginHost::load` 覆盖；集成侧覆盖轻量源码与其他页面。

## 运行

```bash
node tests/run-feature.mjs UI-10
cargo test --test unit_ui ui_10
```
