# 前端应用壳与能力化改造证据（2026-12-27）

本目录是真实实现后的浏览器证据（`target/release/mirador` + headless Chrome），不是原型图；原型见 [`../frontend-app-prototype/`](../frontend-app-prototype/)。

- `01-first-load-archive-skeleton.png`：网络延迟 800ms 下直接访问 `/sample.zip/`，浏览器先收到快速外壳与目录骨架（`data-app-shell="1"`、`data-skeleton="dir"`），未解压前无目录行、无正文。
- `02-first-load-archive-loading.png`：同一页面在接口超过 180ms 后显示现有 loading 卡的 `extract` 场景与「正在解压…」。
- `03-archive-loaded.png`：接口返回后骨架替换为真实压缩包目录。
- `04-client-route-document.png`：应用内点击 `docs/ → a.md` 后的文档页（客户端路由、TOC、高亮按需加载；无整页刷新）。
- `05-direct-document.png`：直接访问 `/home.md` 加载完成后的文档页。
- `06-settings-capabilities.png`：独立设置页的「插件与能力」分区，新增「界面与工具」分组（外观主题、全站导航、文内目录、页内查找与复制、文件夹打包下载），分组顺序为核心能力 / 内容与预览 / 界面与工具 / 格式化器。

复现：使用仓库真实二进制与夹具，通过 harness 的 `setNetworkLatency` 观测首访骨架/加载卡，静态样式与文案由 `UI-12`、`PLG-01/02/04`、`UI-04/05/07` 等自动化覆盖。
