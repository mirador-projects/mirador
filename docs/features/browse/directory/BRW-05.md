---
id: BRW-05
fixture: tests/fixtures/browse/directory/BRW-05
unit: tests/unit_browse.rs::directory::brw_05_folder_zip_tokens
integration: tests/integration/browse/directory.mjs
---

# BRW-05 文件夹打包下载与 token

## 行为

浏览器侧服务端直出的目录行链接指向 `/<目录>/?download=zip`；`dirzip` 岛拦截点击后改为先 `GET ...?download=zip&prepare=1`，拿到一次性 token 再让浏览器下载 `...?download=zip&token=<token>`（遮罩/取消/超时由 UI-07 与归档类覆盖，本规范聚焦服务端 token 与直出链接）。服务端行为：

- 文件夹打包固定内置（无能力开关）；目录行与服务端始终输出 zip 入口（`?download=zip`/`data-zip`），归档虚拟目录同样可浏览与打包；离线导出使用的共享 token 池不受影响。
- `?download=zip` 直接构建并流式返回 `application/zip`，`Content-Disposition` 为 `attachment; filename="<folder>.zip"; filename*=UTF-8''<编码>`，`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`；zip 顶层目录前缀：真实目录取目标目录名（根目录取 root 基名），归档虚拟目录取虚拟路径最后一段；归档虚拟根取压缩包文件名，得到 `foo.zip.zip` 形式前缀与文件名。
- `prepare` 键只要存在（`prepare=1`、`prepare=0` 等）就构建并暂存 zip，返回 JSON `{token,name}`（`no-store`）；同时带 `token` 时 `prepare` 优先。`token` 单次使用、10 分钟 TTL、同时最多 8 个，且所有 token 的大小总和受 `--folder-zip-max-bytes` 约束（单个 zip 也受同一上限）；超限时淘汰最旧 token。生成失败/超限时 `prepare` 返回 413 JSON `{error}`，直接下载返回 413 错误页。
- token 绑定规范化后的相对目录（`normalize_dir_rel`，合并 `.`/`..`、去尾斜杠）。错误目录使用 token 返回 410「下载链接已失效，请重新点击下载」，且**不消费**该 token；匹配目录的第一次请求消费 token 并返回 zip，二次使用 410；未知 token 410。
- token 池与离线包（`?__mirador=offline&prepare=1`）共用同一 `zip_tokens`；离线包也返回 `{token,name,size,files}` 并占用 8 个/总字节配额。
- zip 内容：以 0644/0755 权限、Deflated 压缩写入顶层目录项和 `WalkDir(follow_links=false)` 遍历到的全部真实目录/文件——包括隐藏文件、隐藏目录、`node_modules`、`.git` 等；跳过符号链接（链接文件与链接目录都不进入、不递归）和 FIFO/套接字等非常规文件；空目录保留目录项；空文件夹的 zip 只含顶层目录项。会清理跳过条目。
- HEAD：`HEAD ...&prepare=1` 返回 405 `Method Not Allowed`；`HEAD ...&token=…` 返回 200 zip 头（`Content-Length` 为 zip 大小、空 body）并**消费** token；`HEAD ...&download=zip` 直接构建后丢弃临时文件，返回 200 zip 头（不存 token），之后的 GET 仍可重新构建。
- `?download=1` 对目录无效（仍是列表）；对归档根 `/<archive>?download=1` 或 `/<archive>/?download=1` 仍下载压缩包容器本身；归档虚拟目录的 `?download=1`/`?zip=1` 仍是列表，只有 `?download=zip` 才按虚拟子树打包。嵌套归档虚拟目录（`/nested.zip/inner.zip/docs/?download=zip`）同样取最内层目录名与前缀。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 直接流式 | `/docs/?download=zip` | 200 `application/zip`、`docs.zip`、PK、`no-store`/`nosniff` | 单元 + HTTP |
| 内容完整 | 隐藏文件、`.git`、`node_modules`、空目录 | 全部进入 zip，前缀 `docs/` | 单元 + HTTP |
| 跳过项 | 符号链接文件/目录、FIFO | 不进入 zip、不递归、不阻塞 | 单元 + HTTP |
| 空目录 | `void/` | zip 仅含 `void/` 顶层目录项 | 单元 + HTTP |
| 根 zip | `/?download=zip` | 前缀为 root 目录基名；含根隐藏内容 | 单元 + HTTP |
| 中文/引号目录名 | `中文 目录`、`q"x;y` | ASCII 回退 + RFC5987；无 CR/LF | 单元 + HTTP |
| prepare | `?download=zip&prepare=1`（或 `=0`） | 200 JSON `{token,name}`；`no-store` | 单元 + HTTP |
| 路径绑定 | 错目录 + token | 410，且不消费 token；正确目录随后成功 | 单元 + HTTP |
| 单次使用 | 成功请求后复用 token | 410 | 单元 + HTTP |
| 路径规范化 | `/docs/../` prepare | `name=root.zip`，token 在 `/` 可用、`/docs/` 410 | 单元 + HTTP |
| token 池 | 8 个文件夹 token + 离线包 | 共用池；第 9 个淘汰最旧；其余可用 | 单元 + HTTP |
| 大小上限 | `--folder-zip-max-bytes 1` 或小于单包 | 直接 413 页面；prepare 413 JSON | 单元 + HTTP |
| 总字节上限 | 单包可放下但两包超出 | 第二包淘汰第一包 | 单元 |
| HEAD prepare | `HEAD ...&prepare=1` | 405，空 body | 单元 + HTTP |
| HEAD token | `HEAD ...&token=…` | 200 zip 头、空 body、消费 token；GET 后 410 | 单元 + HTTP |
| HEAD 直接 | `HEAD ...&download=zip` | 200 zip 头、空 body；后续 GET 仍可构建 | 单元 + HTTP |
| 始终可用 | 普通目录与归档虚拟目录 | 行内有 `?download=zip`/`data-zip`；直接下载与 prepare 均成功 | 单元 + HTTP |
| 归档虚拟目录 | `/bundle.zip/docs/?download=zip` | `docs.zip`；只含 `docs/` 子树 | 单元 + HTTP |
| 归档虚拟根 | `/bundle.zip/?download=zip` | `bundle.zip.zip`；前缀 `bundle.zip/` | 单元 + HTTP |
| 嵌套归档 | `/nested.zip/inner.zip/docs/?download=zip` | `docs.zip`；前缀 `docs/` | HTTP |
| 虚拟 token | 虚拟目录 prepare | 被虚拟根/子目录使用 410 且不消费；匹配路径成功一次 | 单元 + HTTP |
| 容器下载 | `/bundle.zip`、`/bundle.zip/` + `?download=1` | 原容器字节、附件 `bundle.zip` | 单元 + HTTP |
| 无效参数 | `?download=1`/`?zip=1` 对目录与虚拟目录 | 仍为列表 | 单元 + HTTP |
| 服务端直出链接 | 服务端 HTML | 目录行 `href="…?download=zip" data-zip="1"`；归档头 `?download=1` | 单元 + HTTP |

## 验证映射

- 夹具：[`tests/fixtures/browse/directory/BRW-05/README.md`](../../../../tests/fixtures/browse/directory/BRW-05/README.md)（隐藏/`.git`/`node_modules`/空目录/符号链接/FIFO/归档在临时副本生成）。
- 单元测试：`tests/unit_browse.rs::directory::brw_05_folder_zip_tokens`，覆盖内容/跳过/前缀、prepare/token 语义、规范化、池与上限、HEAD、始终可用、归档虚拟根与嵌套；Unix 下用 `libc::mkfifo` 创建 FIFO 并显式断言返回 0，创建失败即测试失败，不再忽略 `mkfifo` 结果。
- 集成测试：`tests/integration/browse/directory.mjs` 的 `BRW-05`（`browser:false`），真实二进制 HTTP 验证 `--folder-zip-max-bytes`、共享池、归档虚拟路径与服务端直出链接；浏览器遮罩/取消/超时见 UI-07 与归档类。
- 实现入口：[`src/server/dirzip.rs`](../../../../src/server/dirzip.rs)（`directory_zip`、`prepare_dir_zip`、`serve_dir_zip_token`、`stream_temp_zip`、`build_dir_zip`、`folder_zip_name`、`normalize_dir_rel`）、[`src/server/browse.rs`](../../../../src/server/browse.rs)（`serve_archive_directory`、`handle_archive_root`）、[`src/server/state.rs`](../../../../src/server/state.rs)（`ZipTokenPool`/`AppState::store_zip_token`）、[`src/server/export_route.rs`](../../../../src/server/export_route.rs)（`offline_package`）。

## 已知边界

- token TTL 为 10 分钟（`ZIP_TOKEN_TTL = 600s`）；自动化不真实等待 10 分钟，只通过常量与单次使用/淘汰行为验证，过期路径由 `retain(expires > now)` 保证。
- `prepare` 只判断键是否存在，不校验值；`prepare=0` 也会构建 zip。准备请求与 token 下载共享同一个总字节池，因此准备多个大文件夹会互相淘汰。
- `--folder-zip-max-bytes` 同时限制单包与池内总大小；直接下载路径在构建后检查大小，超限返回 413 页面而不是 JSON。
- 直接 HEAD 会完整构建 zip 再丢弃，成本与 GET 相近；不保留 token。
- 打包基于 `WalkDir` 的遍历顺序与系统文件名顺序，不保证 zip 内条目排序稳定。
- 文件夹打包始终可用，没有模式门禁；symlink 一律跳过，即使链接目标位于 root 内。
- 归档虚拟目录打包的是解压缓存子树；归档内被物化的符号链接会作为真实符号链接存在，仍被 `build_dir_zip` 跳过。
- FIFO/套接字等非常规文件只在 Unix 单元（`#[cfg(unix)]`）与 Linux 集成中创建；Windows CI 只跑单元且不创建 FIFO，链接、隐藏文件与归档等其余分支仍覆盖。
- `?download=1` 对归档容器是容器下载；对真实目录与归档虚拟目录都只是列表页。
- 空文件夹 zip 只有目录项；一些解压工具可能不显示该目录项，但 zip 结构上存在。
