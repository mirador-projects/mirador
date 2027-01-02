---
id: BRW-05
fixture: tests/fixtures/browse/directory/BRW-05
unit: tests/unit_browse.rs::directory::brw_05_folder_zip_tokens
integration: tests/integration/browse/directory.mjs
---

# BRW-05 文件夹打包下载与 token

## 行为

浏览器侧服务端直出的目录行链接指向 `/<目录>/?download=zip`；`dirzip` 岛拦截点击后先做服务端预检 `GET ...?download=zip&check=1`，有跳过项时弹出确认窗列出全部跳过文件与原因；用户取消则什么都不下载，只有选择「继续下载」或没有跳过项时才进入原来的 `GET ...?download=zip&prepare=1` → 一次性 token → `...?download=zip&token=<token>` 下载流程（遮罩/取消/超时由 UI-07 覆盖，本规范聚焦服务端预检、token 与直出链接）。服务端行为：

- 文件夹打包固定内置（无能力开关）；目录行与服务端始终输出 zip 入口（`?download=zip`/`data-zip`），归档虚拟目录同样可浏览与打包；离线导出使用的共享 token 池不受影响。
- **预检 `check`**：`?download=zip&check=1`（查询键 `check` 只要存在即触发，`check=0` 同样触发；只走 `?download=zip` 的 `directory_zip` 路径，真实目录与归档虚拟目录自动覆盖，离线导出不参与）只遍历 `WalkDir::new(root).follow_links(false)` 识别会被跳过的条目，不压缩、不读取文件内容、不创建临时 ZIP、不受 `--folder-zip-max-bytes` 限制。响应为 `application/json; charset=utf-8`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`：有跳过项时 `{"skipped":[{"path":"…","reason":"链接文件"|"特殊文件"}]}`，无跳过项为 `{"skipped":[]}`。读取/遍历错误返回 500 JSON `{error:"无法压缩这个文件夹，请稍后重试"}`，不伪装成跳过项。
- 跳过规则与 `build_dir_zip` 共用同一判定（`skipped_kind`）：符号链接（链接文件与链接目录都不跟随、不递归）→「链接文件」；FIFO/套接字/设备等非普通非目录条目 →「特殊文件」。`skipped` 为全量列表、不封顶；`path` 为相对所选文件夹的路径、以 `/` 分隔、不带顶层 `prefix`、目录链接不带尾斜杠；按 `path` 排序保证稳定；绝不返回宿主绝对路径或原始 OS 错误。
- 查询键优先级 `check > prepare > token`：同时带 `check` 与 `prepare`/`token` 时走预检，不构建 ZIP、不铸造也不消费 token。`HEAD ...&check=1` 返回 405 `Method Not Allowed`（空 body、`Content-Length: 18`，与 `HEAD ...&prepare=1` 相同），即使同时带 `prepare`/`token` 也不改变；直出 `?download=zip` 与直出 HEAD 的既有行为不变。
- 预检与 `prepare` 一样是 Package 重任务：先取得 Package 准入，繁忙时返回既有 503 busy JSON（`{error}`）；客户端 abort/断开连接时通过 `CancelGuard`/`CancelToken` 在条目边界停止遍历、释放准入，`--verbose` 记录 `directory_zip_check: 请求已取消（客户端断开）`（与 `prepare` 的 `directory_zip: 请求已取消（客户端断开）` 区分）。
- `prepare` 键只要存在（`prepare=1`、`prepare=0` 等）就构建并暂存 zip，返回 JSON `{token,name}`（`no-store`，不返回 `skipped`）；同时带 `token` 时 `prepare` 优先。`token` 单次使用、10 分钟 TTL、同时最多 8 个，且所有 token 的大小总和受 `--folder-zip-max-bytes` 约束（单个 zip 也受同一上限）；超限时淘汰最旧 token。生成失败/超限时 `prepare` 返回 413 JSON `{error}`，直接下载返回 413 错误页。
- token 绑定规范化后的相对目录（`normalize_dir_rel`，合并 `.`/`..`、去尾斜杠）。错误目录使用 token 返回 410「下载链接已失效，请重新点击下载」，且**不消费**该 token；匹配目录的第一次请求消费 token 并返回 zip，二次使用 410；未知 token 410。
- token 池与离线包（`?__mirador=offline&prepare=1`）共用同一 `zip_tokens`；离线包也返回 `{token,name,size,files}` 并占用 8 个/总字节配额。
- zip 内容：以 0644/0755 权限、Deflated 压缩写入顶层目录项和 `WalkDir(follow_links=false)` 遍历到的全部真实目录/文件——包括隐藏文件、隐藏目录、`node_modules`、`.git` 等；跳过符号链接（链接文件与链接目录都不进入、不递归）和 FIFO/套接字等非常规文件；空目录保留目录项；空文件夹的 zip 只含顶层目录项。跳过判定与预检共享，因此预检列出的条目与实际排除集合一致。
- HEAD：`HEAD ...&prepare=1` 与 `HEAD ...&check=1` 返回 405 `Method Not Allowed`；`HEAD ...&token=…` 返回 200 zip 头（`Content-Length` 为 zip 大小、空 body）并**消费** token；`HEAD ...&download=zip` 直接构建后丢弃临时文件，返回 200 zip 头（不存 token），之后的 GET 仍可重新构建。
- `?download=1` 对目录无效（仍是列表）；对归档根 `/<archive>?download=1` 或 `/<archive>/?download=1` 仍下载压缩包容器本身；归档虚拟目录的 `?download=1`/`?zip=1` 仍是列表，只有 `?download=zip` 才按虚拟子树打包。嵌套归档虚拟目录（`/nested.zip/inner.zip/docs/?download=zip`）同样取最内层目录名与前缀。

**前端流程（`web/src/islands/dirzip.ts`）**：点击 `a[data-zip]` → `preventDefault` 与 busy 守卫 → 显示 `compress` 场景的可取消 loading（`正在检查文件夹…`、`取消`）并请求 `?download=zip&check=1`。预检失败（网络/非 2xx/JSON 无 `skipped` 数组）沿用现有 error 卡片（`tone="error"`、`data-scene="error"`、错误文案优先 `body.error`，否则「压缩失败，请稍后重试」、动作「关闭」），不弹确认窗、不继续。`skipped` 非空时关闭检查 loading 并打开确认窗（`role="dialog"`、`aria-modal="true"`、`#zip-confirm-title`/`#zip-confirm-desc`；标题「部分文件未打包」、说明「以下 N 个文件未能加入压缩包，其余内容不受影响。」、逐项展示 path 与 reason、按钮顺序「取消」「继续下载」、初始焦点在弹窗容器且不聚焦任何按钮、列表区内部滚动、路径用 `textContent` 渲染、Esc/点遮罩/「取消」关闭并回焦触发链接）；取消只关窗并清理状态，不请求 `prepare`、不下载、不显示错误；「继续下载」关窗后进入原流程。`skipped` 为空时直接把 loading 文案切到「正在压缩文件夹…」；确认继续时重新显示「正在压缩文件夹…」loading（保持可取消）→ `prepare` → 隐藏 loading → 触发 token 下载。检查与压缩两阶段都可取消：取消检查 abort `check` 并清理 run 状态，取消压缩 abort `prepare`；任何取消都不下载；检查/压缩响应处理带 run 序号与 aborted 守卫，取消后到达的响应不会继续流程；成功触发下载后不再出现第二弹窗。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 直接流式 | `/docs/?download=zip` | 200 `application/zip`、`docs.zip`、PK、`no-store`/`nosniff` | 单元 + HTTP |
| 内容完整 | 隐藏文件、`.git`、`node_modules`、空目录 | 全部进入 zip，前缀 `docs/` | 单元 + HTTP |
| 跳过项 | 符号链接文件/目录、FIFO | 不进入 zip、不递归、不阻塞 | 单元 + HTTP |
| 预检跳过列表 | `/docs/?download=zip&check=1`（或 `check=0`） | 200 JSON、`no-store`/`nosniff`；`skipped` 全量 path+reason（链接文件/特殊文件），相对文件夹、`/` 分隔、无 prefix、目录链接无尾斜杠、按 path 排序、无宿主路径/OS 错误 | 单元 + HTTP |
| 预检无跳过 | 干净目录、空目录、干净虚拟目录 | `{"skipped":[]}` | 单元 + HTTP |
| 预检优先级 | `check=1&prepare=1`、`check=0&token=…` | 走预检，不返回 `token`/`name`；token 不被消费、随后仍可下载 | 单元 + HTTP |
| 预检优先级（prepare） | `prepare=0&token=…` | 仍走 `prepare`（返回 `{token,name}`） | 单元 + HTTP |
| HEAD 预检 | `HEAD ...&check=1`（真实/虚拟/带 prepare/token） | 405，空 body，`Content-Length: 18`；token 不消费 | 单元 + HTTP |
| 预检不读内容/上限 | FIFO、`--folder-zip-max-bytes 1` | 预检 200 且不阻塞、不建临时 ZIP；直出/prepare 仍按上限 413 | 单元 + HTTP |
| 预检遍历错误 | 无法读取的目录 | 500 JSON `{error:"无法压缩这个文件夹，请稍后重试"}`；不伪装为跳过项、不泄漏宿主路径；恢复后可重试 | 单元 |
| 预检取消 | 大量条目下 `check=1` 期间客户端 abort | 服务端在条目边界停止遍历、`--verbose` 记录 `directory_zip_check: 请求已取消（客户端断开）`、无临时 ZIP、服务健康、后续预检仍可用 | 集成（ARC-06/UI-07） |
| 归档物化链接预检 | `trusted-links.*/?download=zip&check=1`、`links.tar.gz` | 只列缓存中物化的软链接（路径相对、目录链接无尾斜杠、按 path 排序）；解压阶段已跳过的链接/特殊文件不重复出现 | 单元 + 集成 |
| 空目录 | `void/` | zip 仅含 `void/` 顶层目录项 | 单元 + HTTP |
| 根 zip | `/?download=zip`（含 check） | 前缀为 root 目录基名；含根隐藏内容；check 的 path 含 docs/ 段 | 单元 + HTTP |
| 中文/引号目录名 | `中文 目录`、`q"x;y` | ASCII 回退 + RFC5987；无 CR/LF | 单元 + HTTP |
| prepare | `?download=zip&prepare=1`（或 `=0`） | 200 JSON `{token,name}`（不含 `skipped`）；`no-store` | 单元 + HTTP |
| 路径绑定 | 错目录 + token | 410，且不消费 token；正确目录随后成功 | 单元 + HTTP |
| 单次使用 | 成功请求后复用 token | 410 | 单元 + HTTP |
| 路径规范化 | `/docs/../` prepare | `name=root.zip`，token 在 `/` 可用、`/docs/` 410 | 单元 + HTTP |
| token 池 | 8 个文件夹 token + 离线包 | 共用池；第 9 个淘汰最旧；其余可用 | 单元 + HTTP |
| 大小上限 | `--folder-zip-max-bytes 1` 或小于单包 | 直接 413 页面；prepare 413 JSON | 单元 + HTTP |
| 总字节上限 | 单包可放下但两包超出 | 第二包淘汰第一包 | 单元 |
| HEAD prepare | `HEAD ...&prepare=1` | 405，空 body | 单元 + HTTP |
| HEAD token | `HEAD ...&token=…` | 200 zip 头、空 body、消费 token；GET 后 410 | 单元 + HTTP |
| HEAD 直接 | `HEAD ...&download=zip` | 200 zip 头、空 body；后续 GET 仍可构建 | 单元 + HTTP |
| 始终可用 | 普通目录与归档虚拟目录 | 行内有 `?download=zip`/`data-zip`；直接下载、预检与 prepare 均成功 | 单元 + HTTP |
| 归档虚拟目录 | `/bundle.zip/docs/?download=zip` | `docs.zip`；只含 `docs/` 子树 | 单元 + HTTP |
| 归档虚拟根 | `/bundle.zip/?download=zip` | `bundle.zip.zip`；前缀 `bundle.zip/` | 单元 + HTTP |
| 嵌套归档 | `/nested.zip/inner.zip/docs/?download=zip` | `docs.zip`；前缀 `docs/` | HTTP |
| 虚拟 token | 虚拟目录 prepare | 被虚拟根/子目录使用 410 且不消费；匹配路径成功一次 | 单元 + HTTP |
| 容器下载 | `/bundle.zip`、`/bundle.zip/` + `?download=1` | 原容器字节、附件 `bundle.zip` | 单元 + HTTP |
| 无效参数 | `?download=1`/`?zip=1` 对目录与虚拟目录 | 仍为列表 | 单元 + HTTP |
| 服务端直出链接 | 服务端 HTML | 目录行 `href="…?download=zip" data-zip="1"`；归档头 `?download=1` | 单元 + HTTP |
| 浏览器预检确认窗 | 有跳过项的目录点 `a[data-zip]` | 先显示「正在检查文件夹…」；关闭 loading 后出现确认窗（标题/说明/全量路径+原因/按钮顺序/焦点在容器/列表内部滚动）；打开期间只发 check、无 prepare/token | 浏览器（BRW-05） |
| 浏览器取消确认 | 确认窗点「取消」/Esc/点遮罩 | 只关窗并清理状态；不请求 prepare、不下载、不显示错误；焦点回触发链接 | 浏览器（BRW-05） |
| 浏览器继续下载 | 确认窗点「继续下载」 | 关窗并显示「正在压缩文件夹…」loading → prepare → token 真实下载 `docs.zip`；之后无第二弹窗 | 浏览器（BRW-05） |
| 浏览器无跳过 | 干净目录点 `a[data-zip]` | 不弹确认窗；检查→压缩 loading 后直接下载 `clean.zip` | 浏览器（BRW-05） |

## 验证映射

- 夹具：[`tests/fixtures/browse/directory/BRW-05/README.md`](../../../../tests/fixtures/browse/directory/BRW-05/README.md)（隐藏/`.git`/`node_modules`/空目录/`clean/`/符号链接/FIFO/归档在临时副本生成）。
- 单元测试：`tests/unit_browse.rs::directory::brw_05_folder_zip_tokens`，覆盖内容/跳过/前缀、prepare/token 语义、规范化、池与上限、HEAD、始终可用、归档虚拟根与嵌套；新增 check 的跳过列表/原因/排序/相对路径、空数组、不读内容（FIFO 不阻塞）与不受 zip 上限影响、`check > prepare > token`、HEAD 405 且不消费 token、归档虚拟目录只列物化链接、遍历错误返回 500 JSON 且不泄漏宿主路径；Unix 下用 `libc::mkfifo` 创建 FIFO 并显式断言返回 0，归档物化软链接用 `zip::ZipWriter::add_symlink` 构造。
- 集成测试：`tests/integration/browse/directory.mjs` 的 `BRW-05`（`browser:true`），真实二进制 HTTP 验证 `--folder-zip-max-bytes`、共享池、归档虚拟路径、服务端直出链接与 check 接口（列表/排序/空数组/优先级/HEAD 405/虚拟目录/不消费 token）；真实 Chrome 验证有跳过项目录的确认窗（标题/说明/全量列表/按钮/焦点/内部滚动）、取消/Esc/遮罩不下载且回焦、继续后压缩 loading 与真实下载 `docs.zip`、零跳过目录直接下载 `clean.zip` 不弹窗。UI-07 覆盖检查/压缩两阶段 loading、取消检查中止 check 且服务端同步取消（`--verbose` 日志）、取消压缩中止 prepare、错误卡片与无固定超时；ARC-06 的 `_server-cancel.mjs` 用大量条目验证 check 请求 abort 后服务端遍历停止、无临时 ZIP 且服务健康。
- 实现入口：[`src/http/dirzip.rs`](../../../../src/http/dirzip.rs)（`directory_zip`、`check_dir_zip`、`preflight_dir_zip`、`skipped_kind`、`prepare_dir_zip`、`serve_dir_zip_token`、`stream_temp_zip`、`build_dir_zip`、`folder_zip_name`、`normalize_dir_rel`）、[`src/http/browse/mod.rs`](../../../../src/http/browse/mod.rs)（`serve_archive_directory`、`handle_archive_root`）、[`src/http/state.rs`](../../../../src/http/state.rs)（`ZipTokenPool`/`AppState::store_zip_token`）、[`src/http/export_route.rs`](../../../../src/http/export_route.rs)（`offline_package`）、[`web/src/islands/dirzip.ts`](../../../../web/src/islands/dirzip.ts)（预检/确认窗/两阶段 loading/取消）、[`web/src/styles/base.css`](../../../../web/src/styles/base.css)（`zip-confirm-*` 样式）。

## 行为边界

- token TTL 为 10 分钟（`ZIP_TOKEN_TTL = 600s`）；自动化不真实等待 10 分钟，只通过常量与单次使用/淘汰行为验证，过期路径由 `retain(expires > now)` 保证。
- `prepare` 只判断键是否存在，不校验值；`prepare=0` 也会构建 zip。`check` 同样只判断键是否存在，`check=0` 也触发预检，`check` 值本身不参与判断。准备请求与 token 下载共享同一个总字节池，因此准备多个大文件夹会互相淘汰。
- `--folder-zip-max-bytes` 同时限制单包与池内总大小；直接下载路径在构建后检查大小，超限返回 413 页面而不是 JSON；预检不构建 ZIP，因此不检查该上限。
- 预检只读取元数据，不打开文件、不跟随符号链接、不压缩、不创建临时 ZIP；FIFO/socket 不会阻塞。读取/遍历错误按整包失败处理（500 JSON），不伪装为跳过项。
- 直接 HEAD 会完整构建 zip 再丢弃，成本与 GET 相近；不保留 token。HEAD + check 直接返回 405，不遍历。
- 打包基于 `WalkDir` 的遍历顺序与系统文件名顺序，不保证 zip 内条目排序稳定；预检 `skipped` 按 `path` 排序保证稳定，两者只共享跳过判定与路径拼写。
- 文件夹打包始终可用，没有模式门禁；symlink 一律跳过，即使链接目标位于 root 内。
- 归档虚拟目录打包/预检的是解压缓存子树；归档内被物化的符号链接会作为真实符号链接存在，仍被跳过并在预检中列出；归档解压阶段已经跳过的越界/非法链接与特殊条目不在缓存中，只计入 `archive-notices`，不会出现在预检列表。
- FIFO/套接字等非常规文件只在 Unix 单元（`#[cfg(unix)]`）与 Linux/macOS 集成中创建；Windows CI 只跑单元且不创建 FIFO，链接、隐藏文件与归档等其余分支仍覆盖；Windows 上没有物化软链接时预检返回空数组、前端不弹确认窗直接下载。
- `?download=1` 对归档容器是容器下载；对真实目录与归档虚拟目录都只是列表页。
- 空文件夹 zip 只有目录项；一些解压工具可能不显示该目录项，但 zip 结构上存在。
- 浏览器预检取消只中止 `check` 与当前 run，不发起 `prepare`/token；压缩阶段取消沿用中止 `prepare` 的既有语义。取消检查后到达的响应由 run 序号/aborted 守卫丢弃，不会打开确认窗、发起 prepare 或显示错误。
- 确认窗只负责确认跳过项，不修改 zip 内容或跳过集合；「继续下载」后的下载包仍只包含未被跳过的条目。预检失败与 prepare 失败共用 error 卡片文案规则（`body.error` 优先，否则「压缩失败，请稍后重试」）。
- 预检与 `prepare` 是两次独立遍历：预检后到用户确认/继续（或直接开始压缩）之间文件系统发生变化时不会重新弹确认窗；打包按 `prepare` 当时的实际条目执行，新增的跳过项不再提示、已消失的条目不再出现。预检不锁定目录、不预留条目。
