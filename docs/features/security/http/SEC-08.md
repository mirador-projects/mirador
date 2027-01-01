---
id: SEC-08
fixture: tests/fixtures/security/http/SEC-08
unit: tests/unit_security.rs::http::sec_08_methods_errors_cache_and_compression
integration: tests/integration/security/http.mjs
---

# SEC-08 路由方法、错误页、状态码、缓存与压缩

## 行为

**方法与路由**：

- `/_nav`、`/_search`、`/_assets/<name>` 注册为 axum `get(...)`。GET/HEAD 进入处理器/文件回退；其它方法在 MethodRouter 层直接得到框架 405：空 body、`Allow: GET,HEAD`、`Content-Length: 0`，无 `Content-Type`、`Cache-Control`、`nosniff`、CSP。`/_nav` 处理器内的方法检查对 POST 不可达；HEAD 自动放行并保留 GET 头与长度。`/_search` 是 HEAD 例外：先做查询与 `scope` 校验，通过后返回 200 NDJSON 头（`application/x-ndjson; charset=utf-8`、`no-store`、`nosniff`）、`Content-Length: 0` 与空 body，不启动扫描；校验失败返回 400 JSON 头 + `Content-Length: 0` 空 body。
- `/search` 不再注册路由，是普通文件路径：GET/HEAD 走 fallback（根目录有真实 `search` 文件时返回该文件，缺失返回 404 错误页）；非 GET/HEAD 走 fallback 返回 405 HTML 错误页。`__mirador=search` 与 `q` 等查询参数被忽略，不进入任何内部处理。
- `/_format`、`/_archive` 注册为 `any(...)`，无标记时交给文件/fallback；带标记时处理器自己判方法：GET/HEAD 返回 `text/plain; charset=utf-8` 405「这个操作暂时不支持」（`no-store`、`nosniff`、无 CSP，27 字节）；无标记的非 GET/HEAD 走 fallback，渲染 HTML 405 错误页。
- fallback 的非 GET/HEAD（例如 `POST /doc.md`、`POST /search`、`OPTIONS /doc.md`、`POST /_format`、`POST /_archive`）返回 405 HTML 错误页：标题「请求无法处理」、文案「这个操作暂时不支持」、带「返回上一页」「返回首页」、CSP、`no-store`、`nosniff`。
- 内部路由无标记或标记错误时是普通文件路径：真实文件优先（`_nav`、`_search`、`_format`、`_archive`、`_assets/app.css` 等）；缺失时 404。`/search` 本身就是普通文件路径，真实 `search` 文件始终优先。缺失的 `/_assets/highlight.js` 无标记 404，带标记返回内嵌资产。

**错误状态**（主 origin 错误页统一为 `data-error-page="1"` 面板，带上一页/首页操作；HEAD 无 body 保留长度）：

| 状态 | 代表场景 | 标题 / 文案 |
|---|---|---|
| 400 | 坏 UTF-8 百分号编码、NUL、反斜杠、归档路径 `..`/冒号/越界、坏解锁表单、坏 JSON/未知 provider/浏览器端 provider；`/_search` 空/畸形 q 或非法 scope（JSON `empty_query`/`invalid_query`/`invalid_scope`；无查询长度上限，无 `query_too_long`） | 「请求无法处理」/「地址格式不正确」「压缩包路径不正确」「请求格式不正确」等；搜索为 `{error}` JSON |
| 401 | `POST /_archive?__mirador=archive` 且 `Accept: application/json`、密码错误 | JSON `{status:"error", title:"密码不正确", layer, message, advice}`；不设 Cookie、不泄露条目 |
| 403 | 路径穿越（普通文件/软链接/归档路径越界） | 「无法访问」/「无法打开这个地址」 |
| 404 | 缺失文件、文件带尾斜杠、归档条目缺失；`/_nav` 目录缺失（纯文本） | 「页面不存在」/「这个文件不存在，或已被移动」「压缩包中没有这个条目」；`/_nav` 纯文本「目录不存在」 |
| 405 | 框架 MethodRouter；自有纯文本；fallback 错误页 | 见「方法与路由」 |
| 410 | 目录打包 token 失效/不匹配 | 纯文本「下载链接已失效，请重新点击下载」，`no-store`+`nosniff`，无 CSP；HEAD 保留 45 字节 |
| 413 | 解锁请求体 >64 KiB（HTML 或 JSON）；`--folder-zip-max-bytes` 超限；归档条目/体积预算超限 | 「无法预览」/「请求体过大」「文件夹过大，无法打包下载」；归档预算标题「压缩包超出资源限制」 |
| 422 | 系统格式化器执行失败（`/_format?__mirador=format`，provider 为 `system-*`） | JSON `{kind, message, hint}`（如 `kind:"parse"`），`no-store`+`nosniff`，无 CSP；不回显原始 stderr |
| 500 | `/_nav?__mirador=nav` 在 root 不可读时 | 纯文本「导航加载失败」，无 `no-store`/`nosniff`（实测边界）；普通页面在 root 缺失时为 404 错误页 |

加密归档的 HTML 原生表单错误（无 `Accept: application/json`）返回 200 并重新渲染密码弹窗，在弹窗内显示「密码不正确」，不泄露条目名与内容；错误密码不设置 Cookie。

**缓存与响应头矩阵**：

- HTML 页面/源码页：`text/html; charset=utf-8`、`no-store`、`nosniff`、CSP、无 XFO；`Content-Length` 等于 body 字节数。
- 下载：`no-store`、`nosniff`、附件，无 CSP；`Content-Disposition` 为 `attachment; filename="<ASCII 回退>"; filename*=UTF-8''<RFC 5987>`；引号/CR/LF/分号在回退中替换为 `_`，RFC 5987 部分百分号编码（`%0D%0A`、`%22`），不会注入头；回退为空时用 `download`。HTML/XHTML 下载不带 charset。
- 子资源 raw：`no-store`+`nosniff`，无 CSP（SVG 例外），精确 `Content-Length`；图片无 charset。
- `_nav?__mirador=nav` JSON：`application/json`、`no-store`、无 `nosniff`/CSP，精确长度。
- `_search?__mirador=search`：GET 成功为 `application/x-ndjson; charset=utf-8` 单条流（`no-store`、`nosniff`、chunked 无 `Content-Length`，每行 `hit`/`progress`/`done`/`error`）；400 校验错误为 `application/json; charset=utf-8`、`no-store`、`nosniff`、精确长度（`empty_query`/`invalid_query`/`invalid_scope`）；HEAD 成功校验后为 NDJSON 头 + `Content-Length: 0` 空 body，错误为 400 JSON 头 + `Content-Length: 0` 空 body，均不扫描。
- 内嵌资产：`Cache-Control: public, max-age=31536000, immutable`、`nosniff`、精确长度、无 CSP。
- 301 目录：`Location`、`Content-Length: 0`、`nosniff`；无 `Cache-Control`、无 `Content-Type`、无 CSP。
- HTML 文档：`text/html` / `application/xhtml+xml`、`no-store`、`nosniff`、无 CSP、无 `Location`、无附件（不再有 302 交接）。
- 303 设置交换：`no-store`、`Location`、`Content-Length: 0`、`Referrer-Policy: no-referrer`、`Set-Cookie`；**无 `nosniff`**（与 301 不同）、无 CSP。
- 纯文本错误：`text/plain; charset=utf-8`、`no-store`、`nosniff`、无 CSP。

**压缩**：`CompressionLayer` 使用 tower-http 默认谓词——响应至少 32 字节、非 `image/*`（`image/svg+xml` 例外）、非 gRPC/SSE。支持 gzip 与 br；`Accept-Encoding: gzip, br` 优先 br。压缩响应移除 `Content-Length`，加 `Content-Encoding` 与 `Vary: accept-encoding`。可压缩但未压缩（`identity`、无 `Accept-Encoding`、`gzip;q=0`）仍带 `Vary` 与原始 `Content-Length`。小于 32 字节的响应不压缩、无 `Vary`；图片（非 SVG）不压缩、无 `Vary`；SVG 会压缩。HEAD 不压缩（`Body::empty()` 的 exact size hint 为 0），无 `Content-Encoding`/`Vary`，保留 GET 的 `Content-Length`。错误页、下载、JSON、不可变资产、HTML 文档与设置 origin 都走同一压缩层；`Accept-Encoding: *;q=0` 由 tower-http 返回 406 并保留原始页面 body。

## 分支矩阵

| 分支 | 触发条件 | 期望 | 自动化 |
|---|---|---|---|
| 真实文件优先 | 无标记 GET `/_nav`、`/_search`、`/_format`、`/_archive`、`/_assets/app.css` | 返回真实文件源码页；正确标记存在时内部路由优先 | 单元 + 集成 |
| 搜索路径为普通文件 | 无标记或旧 `__mirador=search` 的 `GET /search`；根含真实 `search` / 缺失 | 真实 `search` 文件按源码页返回、旧标记与 `q` 忽略；缺失 404 | 单元 + 集成 |
| 框架 405 | POST/OPTIONS `/_nav`、`/_search`、`/_assets/*`（含带标记） | 405、`Allow: GET,HEAD`、空 body、无 CT/缓存/安全头 | 单元 + 集成 |
| 自有文本 405 | GET/HEAD `/_format?__mirador=format`、`/_archive?__mirador=archive` | 405 纯文本 27 字节、`no-store`+`nosniff`、无 CSP；HEAD 无 body | 单元 + 集成 |
| fallback 405 | POST/OPTIONS/PUT `/doc.md`、`POST /search`、无标记 `POST /_format`、`POST /_archive` | HTML 错误页「请求无法处理」/「这个操作暂时不支持」+ 操作按钮 + CSP | 单元 + 集成 |
| 400 编码/路径 | `/%FF`、NUL、反斜杠、`/plain.zip/..%2Fdoc.md` | 400 错误页；对应「地址格式不正确」「压缩包路径不正确」 | 单元 + 集成 |
| 400 表单/JSON | 坏解锁表单、坏 `_format` JSON、未知 provider、浏览器端 provider | HTML 错误页或纯文本/JSON 400；`no-store`+`nosniff` | 单元 + 集成 |
| 401 错误密码 | 加密归档解锁 POST，`Accept: application/json`；对比 HTML 表单 | JSON 401 错误信封、无 Cookie；HTML 表单 200 弹窗重渲染 | 单元 + 集成 |
| 403 | 路径穿越 | 错误页「无法访问」/「无法打开这个地址」，不泄露目标字节 | 单元 + 集成 |
| 404 | 缺失、文件尾斜杠、归档条目缺失、`/_nav` 目录缺失 | 错误页或纯文本；`/_nav` 纯文本缺缓存头 | 单元 + 集成 |
| 410 | 目录 zip token 失效/不匹配 | 410 纯文本 45 字节；HEAD 保留长度 | 单元 + 集成 |
| 413 | 解锁体 >64 KiB（HTML/JSON）、文件夹打包超限、归档预算超限 | 413 错误页/JSON/「压缩包超出资源限制」 | 单元 + 集成 |
| 422 | 系统格式化器失败（假 `gofmt`） | 422 JSON 分类错误、`no-store`+`nosniff`、无原始 stderr | 集成（单元覆盖无系统工具的 400 分支） |
| 500 | root 不可读时 `/_nav?__mirador=nav` | 500 纯文本「导航加载失败」、无缓存/安全头；普通页面 404 | 单元 + 集成 |
| HEAD 语义 | 页面、错误、`/_nav`、资产、410、压缩请求；`/_search`（校验后） | 无 body；保留 `Content-Length`、`Content-Type`、CSP/下载头；不压缩；`/_search` 例外：校验后成功为 NDJSON 头、错误为 JSON 头，均为 `Content-Length: 0`、不扫描 | 单元 + 集成 |
| 下载头注入 | 含引号/CR/LF/分号文件名、Unicode 名、空回退 | ASCII 回退 `_` 替换 + RFC 5987；无 CR/LF 注入；空回退 `download` | 单元 + 集成 |
| 301/303 | `/docs`、settings `access` 交换 | 无缓存 301；`no-store`+`no-referrer`+Cookie 且无 nosniff 303；HTML 不再 302（原字节 200） | 单元 + 集成 |
| 压缩协商 | gzip、br、`gzip, br`、identity、无头、`gzip;q=0` | gzip/br、优先 br；压缩移除长度并加 Vary；identity 保留长度+Vary | 单元 + 集成 |
| 小响应/图片/SVG | `/note.txt?download=1`（5B）、`image.png`、`evil.svg` | <32B 与图片不压缩无 Vary；SVG 压缩 | 单元 + 集成 |
| HEAD 压缩 | HEAD 带 `Accept-Encoding: gzip` | 不压缩、无 CE/Vary、保留 identity 长度、空 body | 单元 + 集成 |
| 压缩与错误/下载/资产/JSON | 404 错误、`?download=1`、`/_nav`、`/assets/app.css` | 均压缩并保持各自安全/缓存头 | 单元 + 集成 |
| 主 origin HTML 压缩 | `/page.html` | HTML 文档与页面一样 gzip/br 压缩，保留无 CSP；图片不压缩 | 单元 + 集成 |
| 设置 origin 压缩 | 设置页、带标记资产 | gzip 压缩且保留 XFO/`no-store`/`immutable` | 单元 + 集成 |
| 不可接受编码 | `Accept-Encoding: *;q=0` | 406、不压缩、保留 Vary 与完整 body（tower-http 行为） | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/security/http/SEC-08/README.md`](../../../../tests/fixtures/security/http/SEC-08/README.md)。`root/` 含真实 `search`/`_nav`/`_format`/`_archive`/`_assets/*`、短/长文本、图片、SVG、目录、Unicode 文件名、`plain.zip`、`many.zip`、`locked.zip`；带引号/CR/LF 的文件名、假 `gofmt` 与 root 移动在集成场景中动态生成。
- 单元：`tests/unit/security/http/sec_08_methods_errors_cache_and_compression.rs`（`tests/unit_security.rs::http::sec_08_methods_errors_cache_and_compression`）覆盖方法矩阵、`/search` 普通文件语义、状态码/错误页、下载头注入、HEAD、301/303 与 HTML 无 302、压缩协商与 `Accept-Encoding: *;q=0`。422 的系统格式化器分支只在集成中用真实 PATH 工具覆盖。
- 集成：`tests/integration/security/http.mjs` 的 `SEC-08`（实现于 `_http-08.mjs`）通过真实二进制、真实 HTTP 与设置 origin 验证全部状态码、头部、HEAD 与 gzip/br 解压校验。
- 实现入口：[`src/http/routing.rs`](../../../../src/http/routing.rs)（方法/路径/错误分支）、[`src/http/respond.rs`](../../../../src/http/respond.rs)（响应构造与 301/302/303 策略）、[`src/http/page/mod.rs`](../../../../src/http/page/mod.rs)（错误页）、[`src/http/format_route.rs`](../../../../src/http/format_route.rs)（`format_source`）、[`src/http/content.rs`](../../../../src/http/content.rs)（`serve_file`）、[`src/http/browse/mod.rs`](../../../../src/http/browse/mod.rs)（归档错误）、[`src/http/dirzip.rs`](../../../../src/http/dirzip.rs)（410/413）、[`src/http/mime.rs`](../../../../src/http/mime.rs)（`content_disposition`、`raw_mime`）、[`src/http/archive_unlock.rs`](../../../../src/http/archive_unlock.rs)（401/413）、[`src/composition/app.rs`](../../../../src/composition/app.rs)（`CompressionLayer` 与路由注册）。

## 行为边界

- **框架 405 与自有 405 形态不同**：`/_nav`、`/_search`、`/_assets/*` 的非 GET/HEAD 由 axum 直接返回空 body + `Allow: GET,HEAD`，没有缓存/安全头；`/_format`、`/_archive` 带标记时返回自有纯文本 405；fallback 返回 HTML 错误页。`/search` 没有路由，其非 GET/HEAD 与普通文件路径一样走 fallback HTML 405。`/_nav` 与 `/_search` 处理器中自带的方法检查对 POST 不可达（框架先拦截）。这是实测行为，未改生产代码。`/_search` 的 HEAD 是唯一不保留 GET `Content-Length` 的内部端点（成功 NDJSON 头、错误 JSON 头；见 BRW-10）。
- **`/_nav` 错误头不完整**：`/_nav?__mirador=nav&dir=…` 的 404「目录不存在」和 500「导航加载失败」是 `(status, text)` 纯文本，缺少 `Cache-Control: no-store` 与 `X-Content-Type-Options: nosniff`；成功 JSON 也只有 `no-store`、没有 `nosniff`。
- **`?download=1` 的分类 MIME**：下载走 `classify`，所以 CSS/JS 下载为 `text/plain; charset=utf-8`（而非 `text/css`/`text/javascript`）；`?download=1` 仍优先于子资源和预览分支。
- **文件夹打包无门禁**：目录 zip 不再有 trust/safe 403；`/docs/?download=zip` 直接流式返回 `application/zip`，上限由 `--folder-zip-max-bytes` 控制（413）。
- **HTML 无 302**：原第二 origin 交接已删除，HTML/XHTML 一律主 origin 原字节顶层返回（无 `Location`、无 CSP），因此 302 响应不再出现在本功能点。
- **401 仅在 JSON 解锁路径**：HTML 原生表单密码错误返回 200 并重渲染弹窗（错误在弹窗内）；只有 `Accept: application/json` 才返回 401 信封。错误密码不设 Cookie、不泄露条目。
- **422 依赖系统格式化器**：内置仅 Prettier（浏览器端）时不会出现 422；`/_format` 对浏览器端 provider 返回 400「该格式化器在浏览器端运行」。真实 422 需要 PATH/设置中存在系统工具且执行失败。
- **500 的代表场景是 `/_nav`**：root 目录不可读（测试中临时移动 root）时 `/_nav?__mirador=nav` 返回 500 纯文本；普通文件请求在同一状态下是 404 错误页。其它 500 路径（打包失败、离线包失败、设置保存失败等）由各自功能点覆盖。
- **压缩 406**：`Accept-Encoding: *;q=0` 由 tower-http 按 RFC 9110 覆盖为 406 并保留未压缩 body 与页面安全头；这不是 mirador 自定义错误页。
- **设置页异常表单**：设置 POST 缺少 multipart boundary 时由 axum extractor 返回 400 纯文本，不带 `no-store`/`nosniff`；设置表单的完整校验归 SET-07/SET-08。
- **归档错误 400/413**：坏归档路径校验（`..`、冒号等）与预算错误由归档路径统一产生；加密包在密码验证前不会走到条目路径校验，因此坏路径遇到加密包会先弹密码框（200）。
