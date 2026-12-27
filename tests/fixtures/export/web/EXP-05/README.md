# EXP-05 · 离线包导出、token 与安全边界

规范：[`docs/features/export/web/EXP-05.md`](../../../../../docs/features/export/web/EXP-05.md)。

## 覆盖分支

- `doc.md`：Markdown 入口 → `index.html`；链接 Markdown → `<rel>.html`；HTML 路径保留；`sub/`、`pages/` 目录 → `<rel>/index.html`；资源保路径；`_mirador/offline.css` 与 `highlight.min.js`；离线页内联共享表格列宽运行时（无 app.js/TOC/导航/搜索）；`doc.md` 的长网址表用于离线列宽布局断言。
- 路径冲突：`index.html` 与入口冲突 → `index.1.html`；`pages/index.html` 与目录页冲突 → `pages/index.1.html`；`_mirador/offline.css` 真实资产冲突（单元临时输入）。
- 主题/色板/字体：light+tide、dark+rose；`simple.md` 仅内嵌 Roboto 正体；含代码/斜体时追加 Roboto Mono/斜体；无 Material Symbols；`@font-face` 改写为 data URI。
- 链接/资源改写：`page.html` 的 CSS 链接、`@import`、`url()`、脚本、图片与视频；`sub/` 目录页隐藏 `.hidden.md`、`node_modules`、`target`，编码 `a#b&c.md` 链接；`encoding.md` 的 GBK Markdown/HTML/CSS 转 UTF-8。
- `nested/entry.md` 入口位于子目录时的 `index.html` 与相对链接；`simple.md` 单页包。
- Token/安全：prepare JSON、单次/路径绑定、与文件夹 zip 共用 8 个 token 池、TTL 600s、总大小上限、缺 prepare 400、HEAD prepare 405、无 trust/safe/open 门禁、导出插件关闭/非 Markdown 404。
- 客户端：底部不确定进度、按钮禁用、完成态与 `.is-done`、错误 toast、>1GiB 确认（取消/继续，CDP 拦截响应触发）。
- 归档离线：`sample.zip/docs/a.md` 以归档解压树为 root 打包，ZIP 含入口 `index.html`、链接文档（`docs/guide.md.html`、`docs/page.html`）、资源（`docs/pic.png`、`docs/style.css`）与 `_mirador/*`，`files` 等于实际条目数；嵌套归档（单元临时生成 `outer.zip/inner.zip/doc.md`）取最内层解压树；真实 root/未引用条目不混入；始终跟随解压根内链接文档，根外链接不读取；Export/Markdown 插件关闭、非 Markdown 保留既有门禁。
- `files` 统计：等于 ZIP 实际条目数；改写后的 CSS 资产（含多 CSS、`@import` 与冲突改名）只写/计一次，prepare 与 builder 一致。

## 动态生成

- 集成场景在临时 root 中用内置 ZIP 写入器生成 `sample.zip`（入口 `docs/a.md` 引用 `docs/guide.md`、`docs/page.html`、`docs/pic.png`，并含 `docs/style.css`），不写入仓库；嵌套归档由单元在临时目录生成。
- 大文件/路径冲突的额外输入由单元测试在临时目录生成；`gbk.md`/`gbk.html`/`gbk.css` 为 GBK 编码小样例。

## 运行

```bash
cargo test --test unit_export exp_05
node tests/run-feature.mjs EXP-05
```
