# BRW-05 · 文件夹打包下载与 token

本夹具提供小目录树，用于验证 `?download=zip` 直接流式打包、`check=1` 预检、`prepare=1` 一次性 token、路径绑定、大小/数量上限与归档虚拟目录打包。

## 覆盖内容

- 真实目录：`docs/`（含 `a.md`、`sub/b.md`）、`中文 目录/`、根目录、`offline.md`（离线包 token 与文件夹 zip 共用池）。
- 集成临时副本中生成：`clean/note.md`（零跳过干净目录）、`docs/.hidden`、`docs/.hidden-dir/h.md`、`docs/node_modules/pkg/index.js`、`docs/.git/config`、`docs/empty/`（空目录）、`docs/link-file`/`docs/link-dir` 符号链接、`docs/pipe.fifo` 命名管道、根符号链接 `root-link`、`q"x;y/z.txt`（引号/分号目录名），验证 zip 含隐藏/真实内容且跳过符号链接与非常规文件。
- 预检 `check=1`：`/docs/?download=zip&check=1` 返回全量、按 path 排序、相对所选文件夹的 `{skipped:[{path,reason}]}`（`link-dir`/`link-file` 为「链接文件」，`pipe.fifo` 为「特殊文件」）；根目录预检保留 `docs/` 段并列出 `root-link`；`clean/`、`void/` 返回 `{"skipped":[]}`。HTTP 断言 check 优先级（`check > prepare > token`，不返回 token、不消费 token）、`check=0` 同样触发、HEAD 405（真实目录与虚拟目录）、预检不受 `--folder-zip-max-bytes` 限制；单元另断言 FIFO 不阻塞（不打开条目）、遍历错误返回 500 JSON 且不泄漏宿主路径。
- 归档虚拟目录：临时 zip `bundle.zip`（含 `docs/a.md`、`docs/sub/b.md`、`docs/empty/` 空目录项）与嵌套 `nested.zip`（内含 `inner.zip`，用于验证嵌套归档虚拟目录打包），验证虚拟目录打包、虚拟根 `bundle.zip.zip` 前缀与虚拟路径 token 绑定；归档虚拟目录/根 check 返回 `{"skipped":[]}`（物化软链接的归档预检由 ARC-04 的 `trusted-links.*` 覆盖，单元也用 `zip::ZipWriter::add_symlink` 覆盖）。
- 浏览器（真实 Chrome，`browser:true`）：`clean/` 零跳过直接下载 `clean.zip` 且不弹确认窗；`docs/` 有跳过项时显示检查 loading 后弹出确认窗（标题「部分文件未打包」、说明 `以下 N 个文件未能加入压缩包，其余内容不受影响。`、完整 path+reason 列表、按钮顺序「取消」「继续下载」、初始焦点在容器、列表内部可滚动），「取消」/Esc/点遮罩均不请求 prepare、不下载、无错误并回焦触发链接，「继续下载」后显示「正在压缩文件夹…」loading 并真实下载 `docs.zip`（无第二弹窗）。
- 边界：文件夹打包始终可用（含归档虚拟目录）、`?download=1` 仍下载归档容器本身、`?download=1`/`?zip=1` 对目录不打包、HEAD prepare/check 405、HEAD token 消费、直接 HEAD 构建后丢弃、`--folder-zip-max-bytes` 上限（预检不受限）、8 个 token 上限与共享池。
- 平台差异：符号链接与 FIFO 只在 Unix 创建；Windows 上若运行集成走无跳过分支（`docs/` 预检空数组、浏览器不弹确认窗直接下载）；Windows job 不跑功能集成，单元仍覆盖预检空数组与归档物化分支。真实 Chrome 下载使用 harness 定向临时下载目录并按预期文件名断言。

## 运行

```bash
cargo test --test unit_browse directory::brw_05_folder_zip_tokens
node tests/run-feature.mjs BRW-05
```

规范：[`docs/features/browse/directory/BRW-05.md`](../../../../../docs/features/browse/directory/BRW-05.md)。
