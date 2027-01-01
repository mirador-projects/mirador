---
id: ARC-05
fixture: tests/fixtures/archives/browse/ARC-05
unit: tests/unit_archives.rs::browse::arc_05_encrypted_unlock
integration: tests/integration/archives/browse.mjs
---

# ARC-05 加密压缩包、密码弹窗与解锁会话

## 行为

加密归档在读取任何条目之前先识别加密并按需弹出密码：ZIP ZipCrypto、AES-256 ZIP、部分加密 ZIP（任一加密条目即整包询问，解锁前明文条目也不可见/不可读）、7z 文件头加密（无密码连条目列表都不可见）与仅数据加密 7z（文件头明文也先弹窗、不提前泄漏）都在未解锁时返回提示页。`PasswordRequired` 与 `BadPassword` 只用于密码场景；多卷、损坏、格式错误不会被误报为密码问题，也不弹密码框。

提示页复用普通页面外壳，服务器渲染 `<dialog class="archive-lock-dialog" ... open data-archive-unlock="1" data-archive-endpoint="/_archive?__mirador=archive" data-archive-path=... data-archive-query=... data-archive-cancel=...>`，含原生表单 POST、隐藏 `path`/`query`、密码输入框（`type=password`、`maxlength=512`、`autocomplete=off`、`aria-required=true`，**不加原生 `required`**，空值由 JS 校验）、取消链接与错误区；`archive` 岛只在提示页挂载。提示页不读取/渲染任何归档条目，不含条目名、正文或密码；`Cache-Control: no-store`。取消目标：外层归档回真实父目录，内层归档回外层虚拟根。

`POST /_archive?__mirador=archive` 只接受 POST（带 marker 的 GET 为 405 文本“这个操作暂时不支持”）；无/错 marker 回退普通文件路由（GET 404 页面、POST 405 HTML）。请求体 `application/x-www-form-urlencoded`，字段 `path`、`query`、`password`；最大 64 KiB（超限 413“请求体过大”），`path` ≤ 8192 且拒绝空、`..`/`.` 段、NUL、反斜杠、CR/LF；`query` 只允许 ASCII 可打印且 ≤ 4096；非法 UTF-8 400“请求格式不正确”。空密码 400“请输入密码”；超过 1024 字节 400“密码过长”；512–1024 字节会进入校验（错误时 401）。目标不存在或非归档 404“压缩包不存在或已移动”。

响应契约：
- JSON（`Accept: application/json`）：成功 200 `{status:"ready", redirect:目标路径+规范化 query}`；密码错误 401 `{status:"error", title:"密码不正确", message:"密码不正确，或加密数据已损坏。", advice:"请重新输入密码；如果仍然失败，压缩包可能已经损坏。", layer, archive}`；需要下一层 200 `{status:"need", layer, archive, message:"这个压缩包也已加密，请继续输入它的密码。"}`；字段/目标错误 400/404 `{status:"error", message}`；归档格式/预算错误 400/413 `{status:"error", title, message, advice}`。错误响应不带条目名/正文/密码。
- 原生表单：成功 303 到目标；错误 200 原地重渲染提示页并在弹窗内显示错误；空密码同样在弹窗内提示。
- 密码错误不设置/不更新会话 Cookie；成功时设置 `mirador_archive_unlock=<64 位十六进制>`，`Path=/; HttpOnly; SameSite=Lax`，TLS 时追加 `; Secure`；Cookie 只含不透明会话 id，从不含密码。

解锁会话保存在进程内存（`ArchiveUnlocks`），按规范归档路径记录若干层密码（`Zeroizing<String>`），30 分钟无活动过期，最多 32 个会话（超出淘汰最久未使用者）；进程重启即失效。每次解锁 POST 只提供一个候选密码，用于当前仍锁定的最内层：外层明文、内层加密时外层不询问；嵌套多层分别询问，成功解锁外层后同一会话 Cookie 可用于继续解锁内层，`status:"need"` 返回下一层名称。缓存键用密码的域分隔 SHA-256 指纹，明文密码不进入缓存、日志、配置、URL、HTML 或 Cookie。

**入口门控**：成功解锁设置一次性 unlock pass。紧随其后的文档请求（含原生表单 303 落点）即使无 Referer 也放行一次；之后：
- 归档内链接导航（`Referer` 为同源且路径在归档树内）复用会话；来自外部 origin 的 Referer 不复用；
- 刷新（`Cache-Control: max-age=0`/`no-cache`/`Pragma: no-cache`）或直接重入（无归档内 Referer、无 unlock pass）会撤销整个会话（`Set-Cookie ... Max-Age=0`）并从最外层重新询问；之后旧 Cookie 不再泄漏条目；
- 图片/样式等子资源（`Sec-Fetch-Dest` 非 document）直接使用会话密码，不撤销；无会话时返回提示页而非图片；缺失 `Sec-Fetch-Dest` 被视为文档请求，不能绕过门控；
- 加密 HTML/XHTML 与 Markdown 一样留在主 origin：解锁后带会话直接读取原字节（无 CSP、无外壳、无重定向），`?raw=1` 源码页同源；加密归档目录打包使用会话。加密容器 `?download=1` 不需要密码，仍是原字节附件。

带 marker 的 GET 恒先命中方法检查返回 405；POST 带 marker 走解锁路由（目标不存在或非归档 404「压缩包不存在或已移动」），不再有插件关闭分支；无/错 marker 仍回退普通文件路由。`--verbose` 访问日志记录 `POST /_archive?__mirador=archive` 及状态/长度，不记录请求体或密码；配置目录（运行记录、settings.toml 等）不含任何密码。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| ZipCrypto/AES/7z 密码校验 | `encrypted.zip` `secret`、`encrypted-aes.zip` `aes-pass`、`encrypted.7z` `7z-pass`、`encrypted-data.7z` `7z-data-pass` | 无密码 `PasswordRequired`；错误密码 `BadPassword`；正确密码可读对应条目；缓存按正确密码复用；错误密码不污染 | 单元 + 集成 |
| 部分加密 | `partial-encrypted.zip`（`partial-pass`） | 未解锁/错误密码都不可见明文条目；正确密码后明文与加密条目均可读 | 单元 + 集成 |
| 多卷/损坏 | `encrypted-multidisk.zip`、`encrypted-corrupt.zip` | 400 分卷/损坏标题；不误报密码、不弹窗；JSON 400 同标题 | 单元 + 集成 |
| 加密预算 | AES ZIP + `max_entries=1`/`max_extracted=10`；`max_bytes=1` 无密码 | `TooLarge` 而非密码错误；容器大小检查先于密码 | 单元 |
| 提示页结构 | `/encrypted-aes.zip/` | `<dialog open>`、`data-archive-unlock`、endpoint/path/query/cancel、原生表单、密码框属性（无 `required`）、挂 `archive` 岛、no-store、无条目/正文/密码 | 单元 + 集成 |
| 明文零接触 | `/sample.zip/`、解锁 POST `sample.zip/` | 200 正常列目录/ready；不弹窗、不设 Cookie | 单元 + 集成 |
| JSON 成功/错误/need | `encrypted.zip/`、`double-encrypted.zip/inner.zip/` | ready/redirect；401 字段完整；`need` 返回 layer/archive；错误均无 cookie/内容泄漏 | 单元 + 集成 |
| 字段校验 | 空/超长密码、空/越界/缺失/非归档路径、坏 query、坏 UTF-8、空体、>64 KiB | 400“请输入密码/密码过长/压缩包路径不正确/地址格式不正确/请求格式不正确/请求体过大”；路径 404“压缩包不存在或已移动” | 单元 + 集成 |
| 原生表单 | HTML 表单 POST 正确/错误/空密码 | 成功 303 到目标并设 Cookie；错误 200 重渲染提示页含错误；不泄漏内容 | 单元 + 集成 |
| 路由顺序 | GET marker、POST/GET 无标记、错标记 | GET marker 恒 405 文本；无/错 marker 回退 404/405 HTML | 单元 + 集成 |
| Cookie 属性 | HTTP 与 TLS 解锁 | `Path=/; HttpOnly; SameSite=Lax`；HTTP 无 Secure，TLS 有 `; Secure`；值为 64 位 hex；无密码 | 单元 + 集成 |
| 会话容量 | `ArchiveUnlocks`（单元） | 33 次创建淘汰最旧，保留 32；touch 后的会话不被优先淘汰；revoke 后失效；一次性 unlock pass | 单元 |
| 连续请求 | 解锁后落点、归档内 Referer、外部 Referer、刷新、直接重入、缺失 Sec-Fetch-Dest | 落点一次通过；同源归档内 Referer 复用；外部/刷新/直接重入撤销并清 Cookie；缺失 dest 按文档处理 | 单元 + 集成 |
| 子资源 | 加密图片有/无会话 | 有会话 `image/png`；无会话返回提示页而非图片字节 | 单元 + 集成 |
| 嵌套逐层 | `double-encrypted.zip` → `inner.zip` → `inner.7z` | 各层独立询问；外层密码用于内层 401 并报 layer；同一 Cookie 逐层解锁；刷新回最外层；直接进内层询问最外层；取消回外层 | 单元 + 集成 |
| 外层明文内层加密 | `plain-outer-encrypted.zip` | 外层不弹窗；内层提示并取消到外层根；未解锁不泄漏 `secret.md` 及正文；解锁后列 `secret.md` | 单元 + 集成 |
| 加密 HTML 同源 | `encrypted-aes.zip` 的 `docs/page.html`、`?raw=1`、`?download=zip` | 解锁后带会话同源原字节 200（无 CSP/外壳/重定向）；源码页同源；目录打包使用会话并包含条目；直接重入重新询问且不泄漏内容 | 单元 + 集成 |
| 浏览器弹窗 | Chrome：空/错/正确密码、刷新、嵌套、取消、混合 7z | 模态、内联错误、焦点、URL 不含密码、刷新重问、逐层询问、取消退出 | 集成 |
| 日志/配置 | `--verbose` + 探针密码 | 日志含 `POST /_archive?__mirador=archive`、不含密码/请求体；配置目录文件不含密码 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/archives/browse/ARC-05/README.md`](../../../../tests/fixtures/archives/browse/ARC-05/README.md)（ZIP ZipCrypto/AES、部分加密、7z 头/数据加密、嵌套、多卷、损坏、高字典/垃圾包与明文 `sample.zip`；密码均为测试公开值）。
- 单元测试：`tests/unit_archives.rs::browse::arc_05_encrypted_unlock`，覆盖解锁会话与 32 上限、密码/预算/部分加密/错误分类、提示页与原生表单（含空密码原地错误）、JSON 契约与字段/目标/query/请求体校验（含 path 8192/8193、query 4096/4097 与非 ASCII 边界）、unlock pass/Referer/刷新/直接重入/子资源、嵌套 `need` 与逐层解锁、TLS Cookie、路由顺序。
- 集成测试：[`tests/integration/archives/browse.mjs`](../../../../tests/integration/archives/browse.mjs) 的 `ARC-05`，真实二进制验证全部 HTTP 契约、7z/部分/多卷/损坏/嵌套、加密 HTML 同源与目录打包、TLS Secure Cookie、`--verbose` 日志与配置扫描；Chrome 验证模态弹窗、空/错/正确密码、刷新、嵌套与取消。
- 实现入口：[`src/http/archive_access.rs`](../../../../src/http/archive_access.rs)（`ArchiveAccess`、`unlock_page`、`apply_entry_gate`、`referer_inside_archive`、Cookie/Referer 会话策略）、[`src/http/archive_unlock.rs`](../../../../src/http/archive_unlock.rs)（`read_unlock_form`、`normalize_target/query`、`unlock_response`、`unlock_attempt_error`、`archive_unlock_route`）、[`src/http/archive_walk.rs`](../../../../src/http/archive_walk.rs)（`load_archive` 候选/缓存/授予/撤销、`archive_error_response`）；[`src/domain/archive/mod.rs`](../../../../src/domain/archive/mod.rs)（`ArchiveUnlocks`、`UnlockSession`、`ArchiveError::{copy,password_required,bad_password}`）；[`src/domain/archive/extract.rs`](../../../../src/domain/archive/extract.rs)（ZIP/7z 加密识别与错误映射）；[`web/src/islands/archive.ts`](../../../../web/src/islands/archive.ts)（模态升级、客户端校验、JSON 状态处理、取消）；[`src/http/routing.rs`](../../../../src/http/routing.rs)（HTML/XHTML 主 origin 原字节；不再有跨 origin entry pass）。

## 行为边界

- **30 分钟会话 TTL 未在自动化中等待**：`UNLOCK_TTL` 是 30 分钟常量，测试不空等；32 个会话上限与“过期会话在 grant/open 时清理”的结构由单元通过公共 API 验证 32 上限，TTL 本身通过代码常量与旧线索审阅。集成不重启等待。
- **密码“错误”与“加密数据损坏”不可区分**：AES/ZipCrypto/7z 的错误统一显示“密码不正确，或加密数据已损坏。”；这是设计使然。多卷/损坏归档在识别阶段被分类为格式/损坏错误，不进入密码校验。
- **客户端上限与服务端上限不同**：HTML 输入框 `maxlength=512`，服务端接受最多 1024 字节；512–1024 字节错误密码返回 401 而不是“密码过长”；>1024 字节才返回 400“密码过长”。原生表单提交没有客户端空值校验，由服务端返回“请输入密码”并原地重渲染。
- **unlock pass 是一次性的**：解锁成功后第一个文档请求通过后即消耗；若该请求是子资源或中间夹了其他请求，行为以服务端当前状态为准。刷新判定只依赖 `Cache-Control`/`Pragma` 头与 Referer/Host；直接重入无 Referer 或外部 Referer 会被撤销。
- **Cookie 只保存会话 id**：会话数据只在进程内存；进程重启/设置页重启会丢失所有解锁授权。Cookie 解析只接受 64 位以内十六进制值，非法/篡改 Cookie 视为无会话。
- **方法顺序**：GET 带 marker 恒先返回 405；POST 带 marker 走解锁路由（目标不存在或非归档 404「压缩包不存在或已移动」）；无/错 marker 的 POST 走普通文件 405 HTML 页面。
- **加密 HTML 与文件夹打包**：加密 HTML/XHTML 不再有第二 origin 或跨 origin entry pass；解锁会话同源覆盖原字节文档、源码页与目录打包。直接重入无 Referer 或刷新时重新询问，且不泄漏条目内容。
- **日志脱敏范围**：`--verbose` 访问日志只记录方法、路径、状态、类型、长度与耗时；请求体从未写入日志。`/_archive` 的 query 只有 marker，不含密码。配置目录扫描为文本文件；二进制/锁文件不参与断言。
- 7z 数据加密（文件头明文）在提示前不会列出条目；解锁后条目名可见。`encrypted.7z` 头加密在错误密码时可能表现为 CRC/下一头部校验失败，服务端仅在提供密码时映射为 `BadPassword`。
- 本功能点不重复覆盖归档格式识别、深度与链接边界（见 ARC-01/02/04）；文件夹打包细节（ARC-06）。
