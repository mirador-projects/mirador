---
id: SEC-09
fixture: tests/fixtures/security/http/SEC-09
unit: tests/unit_security.rs::http::sec_09_tls_secure_cookie_and_redirect
integration: tests/integration/security/http.mjs
---

# SEC-09 TLS 服务、Secure Cookie 与同端口 308

## 行为

**TLS 启动**：`--tls-cert` 与 `--tls-key` 必须成对提供；只给其中一个直接启动失败并提示必须同时指定。证书/私钥文件缺失、空或非 PEM 证书、损坏的 PEM 块、坏私钥、证书与私钥不匹配都会在绑定端口前失败，错误信息分别为「无法读取 TLS 证书/私钥」「TLS 证书文件不包含有效证书」「无法解析 TLS 证书/私钥」「TLS 证书与私钥不匹配或格式无效」。加载成功后主监听器只接受 TLS；不再启动第二 origin（`--html-port`/`--trust`/`--untrusted`/`--safe` 已删除）。

**HTTPS 主 origin**：TLS 下的 Markdown、HTML、XHTML、源码页与普通文件响应与 HTTP 相同。HTML/XHTML 在主 origin 以原字节顶层返回（`text/html` / `application/xhtml+xml`、无 CSP、无强制 charset、无 302）；`?raw=1` 源码页的预览链接是同源相对地址 `/{encoded}`；`?download=1` 仍返回原字节附件。运行记录没有 `html_port` 字段，也不再监听派生端口。

**同端口 308**：明文 HTTP 发到 TLS 端口时，`TlsListener` 先 peek 一个字节（非 TLS 握手首字节 `0x16`），交给 `handle_plain_http` 读取请求行/头并返回固定 308 响应。它不进入 axum app，因此没有安全头、缓存头、压缩或访问日志：

- 状态行固定 `HTTP/1.1 308 Permanent Redirect`，头仅有 `Location`、`Content-Length: 0`、`Connection: close`，body 为空；308 保留方法语义（GET/POST/HEAD 均 308，而非 301/302）。
- 目标保留原路径与查询。绝对 URI（`http://host/p?q=1` 或 `https://host/p?q=1`）去掉 scheme/authority 后保留 path/query；无 path 变为 `/`，只有 query 变为 `/?q`；相对目标补 `/`。
- authority 取 `Host` 头：带端口原样保留；不带端口时若监听端口非 443 则补上监听端口；无 Host 或空 Host 回退到本地 socket 地址（`127.0.0.1:<port>`）；IPv6 `[::1]` 保留方括号。
- 非法 Host（含 `/`、`\`、`@`、`?`、`#`、空白或控制字符）或畸形请求行/缺少目标时静默关闭连接，不返回任何字节。
- 明文/TLS/空闲连接互不阻塞：每个连接独立任务，peek 超时 5 秒、TLS 握手超时 10 秒，并发握手上限 128；空闲连接存在时明文 308 与 TLS 请求仍及时返回。

**设置页与 Secure Cookie**：设置进程默认只监听本机回环，始终以 HTTP 提供设置页；即使主实例启用 TLS，`mirador settings-link <name>` 默认仍输出 `http://127.0.0.1:<设置端口>/…` 链接；`--host 0.0.0.0` 或指定本机地址时绑定/输出该地址，但仍不启用 TLS，Cookie 仍不追加 `Secure`（RUN-07/08）。打开链接的 `GET /settings?__mirador=settings&access=…` 返回 303（`Location: /settings?__mirador=settings`、`Cache-Control: no-store`、`Referrer-Policy: no-referrer`、`Content-Length: 0`、无 `nosniff`、无 CSP），`Set-Cookie` 为 `…; Path=/settings; HttpOnly; SameSite=Strict`。设置页响应带 `X-Frame-Options: DENY`、CSP `frame-ancestors 'none'` 与 `frame-src 'none'`、`Referrer-Policy: same-origin`、`no-store`、`nosniff`。主 origin 的 TLS 监听仍对明文 HTTP 返回 308 跳 `https://`；设置页不加载证书、不提供 HTTPS。

## 分支矩阵

| 分支 | 触发条件 | 期望 | 自动化 |
|---|---|---|---|
| Cert/key 配对 | 只给 `--tls-cert` 或只给 `--tls-key` | 启动失败，提示必须同时指定 | 单元 + 集成 |
| 缺文件 | 证书路径或私钥路径不存在 | 启动失败；「无法读取 TLS 证书/私钥」 | 单元（缺证书）+ 集成（含有效证书 + 缺私钥） |
| 坏 PEM | 空/非 PEM 证书、坏 base64 PEM、坏私钥 | 启动失败；「不包含有效证书」「无法解析 TLS 证书/私钥」 | 单元（坏证书）+ 集成（含有效证书 + 坏私钥） |
| 证书私钥不匹配 | 证书来自一对、私钥来自另一对 | 启动失败；「TLS 证书与私钥不匹配或格式无效」 | 集成 |
| 有效 TLS 启动 | 成对证书/私钥 | 监听 HTTPS，banner/运行记录 `main_origin` 为 `https://`；运行记录无 `html_port` | 集成 |
| TLS 主 origin | HTTPS Markdown/HTML/XHTML/文本源码页 | 与 HTTP 相同内容与头部；HTML/XHTML 原字节顶层无 CSP、无 302 | 单元 + 集成 + 浏览器 |
| TLS 源码与下载 | HTTPS `?raw=1`、`?download=1` | 源码页带页面 CSP，预览链同源相对；下载为附件、无 CSP、原字节 | 单元 + 集成 |
| TLS 浏览器执行 | HTTPS 下 HTML 模块脚本、XHTML 经典脚本、storage/fetch/CSS MIME | 全部正常执行（自签证书由 runner 忽略） | 集成 + 浏览器 |
| 308 方法与路径 | 明文 GET/POST/HEAD 到 TLS 端口 | 308、保留方法语义、路径与查询、Location `https://…` | 集成 |
| 308 Host 形式 | Host 带端口/不带端口/`[::1]:port`/缺失/空 | 带端口保留；无端口补监听端口（非 443）；IPv6 保留括号；缺失/空回退本地地址 | 集成 |
| 308 绝对 URI | `http://host/p?q=1`、`https://host/p?q=1`、无 path、只有 query | 保留 path/query；无 path 用 `/`；只有 query 用 `/?q` | 集成 |
| 308 非法输入 | 非法 Host（`/`、空格、`@`、`?`、`#`、`\`、控制字符）、畸形请求行、无目标 | 静默关闭、零字节响应、不超时 | 集成 |
| 308 头集合 | 明文请求带 `Accept-Encoding: gzip` | 仅 `Location`/`Content-Length: 0`/`Connection: close`；无缓存/安全/压缩/Vary 头、空 body | 集成 |
| 308 不进入日志/压缩 | `--verbose` 下发送唯一明文路径，再发 TLS 请求 | 日志只出现 TLS 请求，不出现明文路径与 `-> 308`；明文响应不压缩 | 集成 |
| 空闲/交错连接 | 打开空闲 TCP，再发明文 308/TLS 请求；并发混合请求 | 均及时返回；关闭空闲后仍正常 | 集成 |
| TLS 主实例的设置链接 | TLS 单元执行 `settings-link`（默认回环；`--host 0.0.0.0` 时为 IPv4 HTTP） | 默认输出 `http://127.0.0.1:<settings port>/settings?__mirador=settings&access=…`；端口与主端口不同；设置页仍显示主实例 HTTPS 状态 | 集成 |
| 设置交换 303 | 打开 access 链接（含 TLS 主实例） | 303 + `no-store` + `no-referrer` + 无 `nosniff` + Cookie；Cookie 为 `HttpOnly`/`SameSite=Strict`/`Path=/settings`，不带 `Secure` | 单元 + 集成 |
| 非 TLS 对照 | HTTP 单元 `settings-link` | 链接为 `http://`；Cookie 无 `Secure`，其余属性相同 | 单元 + 集成 |
| 设置页安全头 | 携带会话 Cookie 访问设置页（含 TLS 主实例） | 200；XFO DENY、CSP `frame-ancestors 'none'`、`same-origin` referrer、`no-store`+`nosniff` | 单元 + 集成 |
| 归档 Cookie Secure | TLS 下加密归档解锁 | 解锁 Cookie 带 `Secure`（由 ARC-05 覆盖） | 集成（归档 Cookie 由 ARC-05 场景覆盖） |

## 验证映射

- 夹具：[`tests/fixtures/security/http/SEC-09/README.md`](../../../../tests/fixtures/security/http/SEC-09/README.md)。root 是 TLS 最小站点；自签证书、第二对不匹配证书、配置目录、settings 链接、空闲/明文/TLS 原始 socket 都由集成场景动态生成，不写入仓库。
- 单元：`tests/unit/security/http/sec_09_tls_secure_cookie_and_redirect.rs`（`tests/unit_security.rs::http::sec_09_tls_secure_cookie_and_redirect`）只保留无需外部工具的跨平台断言：`Cli::tls_files` 配对、`load_tls` 的缺失证书/空证书/非 PEM 证书/坏 base64 PEM 分支、TLS 下 HTML/XHTML 原字节与同源源码页、设置页始终回环 HTTP（Cookie 不带 `Secure`）与设置页头。需要有效证书的正例（有效证书/私钥加载成功、有效证书 + 缺失私钥、有效证书 + 坏私钥、证书与私钥不匹配）不在单元里用 openssl 生成，也不因 openssl 缺失而静默返回，统一迁到真实二进制集成。308 字节级格式化与真实 TLS 监听器是 `src/server/tls.rs` 私有实现，通过真实二进制集成覆盖。
- 集成：`tests/integration/security/http.mjs` 的 `SEC-09`（实现于 `_http-09.mjs`，`ignoreCertificateErrors: true`）通过真实二进制、真实 TLS/明文原始 socket 与 headless Chrome 覆盖启动失败矩阵（含 `openssl` 生成两对证书后的有效证书加载、有效证书 + 缺失/坏私钥、错配私钥，工具缺失时 `createSelfSignedCert` 直接抛错）、308 全矩阵、空闲/交错连接、TLS 主 origin HTML/源码/下载、设置页始终回环 HTTP（TLS 主实例下 Cookie 也不带 `Secure`）与非 TLS 对照。
- 实现入口：[`src/server/tls.rs`](../../../../src/server/tls.rs)（`load_tls`、`host_has_port`、`https_redirect_response`、`handle_plain_http`、`TlsListener`）、[`src/server/boot.rs`](../../../../src/server/boot.rs)（TLS 监听器，不再绑定第二 origin）、[`src/server/content.rs`](../../../../src/server/content.rs)（`html_document`、`serve_file`）与 [`src/server/source.rs`](../../../../src/server/source.rs)（同源源码预览链接）、[`src/cli.rs`](../../../../src/cli.rs)（`tls_files`）、[`src/server/settings_ui/process.rs`](../../../../src/server/settings_ui/process.rs) 与 [`src/server/settings_ui/editor.rs`](../../../../src/server/settings_ui/editor.rs)（设置进程默认回环 HTTP，可经 `settings-link --host` 绑定 LAN；设置页从运行记录读取主 origin 的 HTTPS 状态）、[`src/server/archive_unlock.rs`](../../../../src/server/archive_unlock.rs)（归档解锁 Cookie `Secure`）。

## 已知边界

- **308 authority 完全取自 Host**：Host 显式带端口时（即使与监听端口不同，例如 `example.test:9999`）也原样用于 `Location`；只有无端口时才补监听端口。缺失或空 Host 才回退本地 socket 地址。非法 Host（含空白、控制字符与 `/`、`\`、`@`、`?`、`#`）/畸形请求行静默关闭、不写入任何字节，也不计入访问日志。这是现有实现取舍，适合本机/受控反向代理场景。
- **308 不经过 axum**：固定响应只有 `Location`、`Content-Length: 0`、`Connection: close`，没有 `Cache-Control`、`nosniff`、CSP、`Content-Encoding` 或 `Vary`；`--verbose` 访问日志看不到明文 308 请求。308 的 `Location` 使用 `https://`，即使 Host 原本来自明文请求。
- **peek 超时与并发**：非 TLS 首字节的明文连接在 peek 到后进入 `handle_plain_http`，最长读取 8 KiB 或直到 `\r\n\r\n`；空闲连接在 5 秒 peek 超时后关闭，不会阻塞其它连接；TLS 握手超时 10 秒、并发握手上限 128。测试通过并发原始 socket 验证不阻塞，但超时本身依赖固定配置值，不写成墙钟断言。
- **设置页只报告/回显 TLS 状态，不加载证书**：设置进程始终监听回环 HTTP，启动时不加载 `tls_cert`/`tls_key`、不提供 HTTPS；`settings-link` 输出 `http://` 链接，设置页仅从运行记录判断主 origin 是否为 `https://` 并回显生效配置中的证书/私钥路径。证书配置校验（如保存时）由设置页表单负责。
- **设置页 Cookie 不设 `Secure`**：设置页始终 HTTP（默认回环，可经 `--host` 暴露 LAN），即使主实例启用 TLS 也不追加；默认回环访问不出现自签证书的“不安全”提示，LAN 暴露时链接以明文 HTTP 传输（仅凭链接令牌与会话保护）。
- **openssl 依赖只在集成**：`SEC-09` 单元测试不调用 `openssl`，Windows CI 不会因缺少该工具失败（Windows 不跑集成）；需要有效证书的正例与错配私钥只在真实二进制集成中运行（Linux CI 与本地 macOS），集成的 `createSelfSignedCert` 在 `openssl` 缺失、超时或生成失败时显式抛错，正例不会静默消失。
- **归档 Cookie**：加密归档解锁 Cookie 在 TLS 下同样带 `Secure`（`ArchiveAccess` 的 `secure: state.tls`），详细会话/同源解锁 pass 规则归 ARC-05/ARC-06。
- **无第二 origin**：TLS 只服务主 origin；设置页是独立的 HTTP origin（默认回环，可经 `--host` 暴露 LAN）；不再有 `html_port` 运行记录字段、派生端口监听或 `https://…:html_port` 的 302 交接。
