# BRW-05 · 文件夹打包下载与 token

本夹具提供小目录树，用于验证 `?download=zip` 直接流式打包、`prepare=1` 一次性 token、路径绑定、大小/数量上限与归档虚拟目录打包。

## 覆盖内容

- 真实目录：`docs/`（含 `a.md`、`sub/b.md`）、`中文 目录/`、根目录、`offline.md`（离线包 token 与文件夹 zip 共用池）。
- 集成临时副本中生成：`docs/.hidden`、`docs/.hidden-dir/h.md`、`docs/node_modules/pkg/index.js`、`docs/.git/config`、`docs/empty/`（空目录）、`docs/link-file`/`docs/link-dir` 符号链接、`docs/pipe.fifo` 命名管道、根符号链接 `root-link`、`q"x;y/z.txt`（引号/分号目录名），验证 zip 含隐藏/真实内容且跳过符号链接与非常规文件。
- 归档虚拟目录：临时 zip `bundle.zip`（含 `docs/a.md`、`docs/sub/b.md`、`docs/empty/` 空目录项）与嵌套 `nested.zip`（内含 `inner.zip`，用于验证嵌套归档虚拟目录打包），验证虚拟目录打包、虚拟根 `bundle.zip.zip` 前缀与虚拟路径 token 绑定。
- 边界：文件夹打包始终可用（含归档虚拟目录）、`?download=1` 仍下载归档容器本身、`?download=1`/`?zip=1` 对目录不打包、HEAD prepare 405、HEAD token 消费、直接 HEAD 构建后丢弃、`--folder-zip-max-bytes` 上限、8 个 token 上限与共享池。

## 运行

```bash
cargo test --test unit_browse directory::brw_05_folder_zip_tokens
node tests/run-feature.mjs BRW-05
```

规范：[`docs/features/browse/directory/BRW-05.md`](../../../../../docs/features/browse/directory/BRW-05.md)。
