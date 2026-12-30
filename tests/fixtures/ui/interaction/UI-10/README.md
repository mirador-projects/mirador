# UI-10 · 字体、图标、资产按需加载、压缩与零外链

规范：[`docs/features/ui/interaction/UI-10.md`](../../../../../docs/features/ui/interaction/UI-10.md)。

## 覆盖分支

- 字体：4 个预载（Roboto 正体/斜体、Roboto Mono、Material Symbols Rounded UI）、`@font-face` 版本占位注入、`font/woff2` MIME、immutable 缓存；全量 Material Symbols 5.2MB 字体作为回退资产只在请求时提供。
- 资产：`/_assets/<name>?__mirador=asset&v=<hash>` marker + 版本；无 marker 走普通文件路径 404；MIME/`nosniff`/`Cache-Control: immutable`；gzip/br 与 `Vary: accept-encoding`。
- 界面图标：`.icon.material-symbols-rounded[data-icon]` + `::before` 文本、按钮 `textContent` 干净；文件图标 40 个内嵌 SVG 映射、未知回退 `draft`、文件夹 `folder`、统一底块。
- 岛屿清单：doc/source/dir/archive/加密密码页/轻量源码的 `body[data-islands]`；settings 仅设置页；archive 仅密码弹窗；source/minimap 仅普通源码。完整页面清单矩阵保留在 UI-10/UI-01 契约；源码、媒体、设置与错误页的专用页型契约保留各自精确断言，其余功能测试只检查各自相关岛。
- 岛运行时：`islands.ts` 是唯一客户端注册表；`island-runtime.ts` 供 app.ts 与 app-shell.ts 共用；idle（code/linetarget）与 visible（source）岛延迟挂载，`export` 作为首屏主操作保持 immediate，路由切换取消旧任务并清除 ready 标志；未知岛名写入 `errors`、不挂载；同一页重复清单名只挂一次；代表页面清单并集加多根选择页（`roots`）与注册表一一对应（18 个）。
- highlight：源码页与含 `<pre>` 文档加载，无代码文档/目录/轻量源码不加载。
- Worker 按需：普通源码页不请求 `hlworker.js`/格式化 worker；超大单块源码请求 `hlworker.js`；点击格式化请求 `formatworker-core.js`。
- 零外链：页面 head 无外部 `<link>`/`<script src>`；真实浏览器加载文档页的全部请求均为同源或 data:。

## 动态内容

- 集成场景在临时 root 生成 `huge.rs`（>256K 字符单块源码，触发 Worker 高亮）；轻量源码用 `--max-preview 150` 下的 `big.txt`（60 行，末行 `END-OF-BIG-FILE`，场景生成；浏览器断言完整渲染到结束标记与 复制/下载 操作）。
- 图标夹具 `icons/` 实际覆盖 `.env`/`.gitignore`/`.gitmodules`/`.gitattributes`/`.editorconfig`/`.npmrc`/`.nvmrc`/`Dockerfile`/`Makefile`/`Cargo.lock`/常见扩展名/未知扩展名/子目录；文件类型映射来自 `src/file_types.rs`，图标资产仍在 `src/file_icons.rs`；`sample.zip`、`encrypted.zip` 复制自旧 archives 小样例。旧图标 key（`panel`/`copy`/`more`/`book`/`open-in-full`）映射到 Symbols 名由单元（服务端）与 UI-09 浏览器（媒体 toolbar）断言，旧 key 不泄漏到 `data-icon`。
- 高亮为固定内置能力（无插件开关）；单元覆盖各页面类型的资产按需加载，集成侧覆盖轻量源码与其他页面。
- `doc-with-archive-attr.md` 的正文包含字面量 `data-archive-unlock="1"`，用于验证 `archive` 岛只由加密密码页的显式页面标记触发，不扫描正文 HTML。

## 运行

```bash
node tests/run-feature.mjs UI-10
cargo test --test unit_ui ui_10
```
