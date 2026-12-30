---
id: BRW-06
fixture: tests/fixtures/browse/directory/BRW-06
unit: tests/unit_browse.rs::directory::brw_06_routes_mime_downloads
integration: tests/integration/browse/directory.mjs
---

# BRW-06 目录/文件路由、MIME 与下载

## 行为

路由与路径：
- 目录缺尾斜杠 → 301，`Location` 为逐段编码的目标路径 + `/` + 原 query（协议相对路径 `//sub` 也只回 `/sub/`）；文件带字面或 `%2f` 尾斜杠 → 404（GET/HEAD）。
- 解码一次后 `rel` 中的 `..` 在 root 内归一（`/sub/../a.md` → 200）；试图越过 root（`/../a.md`、`/%2e%2e/…`、`/sub/../../…`）→ 403；NUL/反斜杠 → 400「地址格式不正确」；双重编码 `%252e` 只按字面文件名处理 → 404；`C:` 盘符路径 → 404/403。
- `?raw=1`：Markdown 打开源码页；HTML/XHTML 打开源码页；文本页本来就是源码页；二进制忽略 raw。`?view=1` 无独立语义（等同无参数）。`?download=1` 总是优先于 raw/view，返回原字节附件。内部 marker（`__mirador`）在普通文件路径上被忽略；真实文件/目录在无 marker 或错误 marker 时优先（`/_nav`、`/_format`、`/_archive`、`/_assets/*`），只有匹配的 marker 才走内部路由。`/search` 不注册内部路由，始终是普通文件路径：有真实 `search` 文件则返回该文件，缺失 404，`__mirador=search` 与 `q` 等参数被忽略。

文件类型与 MIME：
- Markdown 渲染为 `text/html; charset=utf-8`；HTML 顶层按原字节返回 `text/html`（无外壳、无 charset），XHTML 为 `application/xhtml+xml`；二者 `?raw=1` 为源码页 `text/html; charset=utf-8`。
- 图片/PDF/音视频按扩展名给出 `image/*`、`application/pdf`、`video/*`、`audio/*` 并流式发送原字节；SVG 为 `image/svg+xml` 且直接导航/下载都带 `Content-Security-Policy: sandbox allow-top-navigation-by-user-activation`。
- 文本扩展名（`txt`/`rs`/`json`/`html`/…）返回 Kind::Text；`README`、`Dockerfile` 等特殊名按文本；无扩展名且前 512 字节无 NUL 视为文本，含 NUL 视为二进制；`.wasm` 在二进制分类下为 `application/wasm`；未知二进制为 `application/octet-stream`。
- 导航请求（`Sec-Fetch-Dest: document` 或 `Accept: text/html`）对文本返回源码页、对 Markdown 渲染；子资源请求（`Sec-Fetch-Dest` 非 document，或 `Accept: */*` 且非 legacy 资源扩展）对非 HTML 文本/源码返回真实 MIME 与原始字节（`css`→`text/css`、`js`→`text/javascript`、`json`→`application/json`、`rs`→`text/x-rust`、`md`→`text/markdown`、`txt`→`text/plain`）。注意普通 Node `fetch` 会发送 `Sec-Fetch-Mode: cors`，因此会被服务端当作子资源；导航语义必须使用 `fetchText` 或带 `Sec-Fetch-Dest: document` 的请求。
- `?download=1` 返回附件，`Content-Disposition` 为 ASCII 回退 + RFC5987：`attachment; filename="<净化回退>"; filename*=UTF-8''<百分号编码>`；回退仅保留 ASCII 字母数字与 `-_ .`，其余替换为 `_` 并 trim，空则 `download`；CR/LF/引号/分号/emoji 都不会注入头部，引号只出现在回退两侧；`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`。
- `--max-preview` 不强制下载：超限 Markdown 直接轻量源码、文本轻量源码、HTML 正常渲染（`?raw=1` 轻量）、图片/音视频仍按原字节内联；只有显式 `?download=1` 才附件。
- HEAD 与 GET 保持相同状态/类型/长度/Disposition 头而无 body（页面 HTML 的 nonce 长度固定，因此长度一致；压缩响应可能不保留 `Content-Length`）。POST 等不支持方法返回共享 405 错误页「这个操作暂时不支持」。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 目录重定向 | `/sub?x=1&y=a%20b`、编码目录 | 301 保留 query、编码路径、无 `//` | 单元 + HTTP |
| 协议相对 | 原始 `//sub` | 301 `Location: /sub/` | 单元 + HTTP |
| 文件尾斜杠 | `/a.md/`、`%2f`、`/sub/../a.md/` | 404（GET/HEAD） | 单元 + HTTP |
| 内部归一 | `/sub/../a.md`、`/sub/%2e%2e/a.md` | 200 | 单元 + HTTP |
| 越界 | `/../a.md`、`/%2e%2e/…`、`/sub/../../…` | 403 且不泄露内容 | 单元 + HTTP |
| 特殊字符 | NUL、反斜杠、双重编码、`C:` | 400、400、404、404/403 | 单元 + HTTP |
| Markdown raw/view | `/a.md`、`?raw=1`、`?view=1` | 渲染/源码页/同渲染 | 单元 + HTTP |
| 下载优先 | `?raw=1&download=1`、`?view=1&download=1` | 附件原字节 | 单元 + HTTP |
| HTML/XHTML | 顶层、`?raw=1`、`?view=1`、`?download=1` | 原字节/源码页/原字节/附件原字节 | 单元 + HTTP |
| 文本/二进制 | `notes.txt`、`bin.dat`、`?raw=1`、`?download=1` | 源码页/内联/忽略 raw/附件 | 单元 + HTTP |
| 标记忽略 | 文件路径带 `__mirador=nav/search` | 等同正常文件请求 | 单元 + HTTP |
| 导航 MIME | html/xhtml/png/pdf/mp4/wav/svg/bin/wasm/无扩展名二进制 | 对应真实 MIME | 单元 + HTTP |
| 子资源 MIME | css/js/json/rs/md/txt/无扩展名文本/二进制 | 真实 MIME 与原始字节，无附件 | 单元 + HTTP |
| 文本嗅探 | 无扩展名无 NUL / 含 NUL | 文本 / 二进制 | 单元 + HTTP |
| Node fetch 语义 | 普通 `fetch` 访问 `.md?raw=1`、legacy 资源 | `cors` 模式按子资源返回原始字节；`fetchText` 才得到源码页 | HTTP |
| SVG CSP | 直接导航与下载 | `sandbox allow-top-navigation-by-user-activation` | 单元 + HTTP |
| 媒体原字节 | png/pdf/mp4/wav 内联与下载 | 字节一致、类型正确、下载附件 | 单元 + HTTP |
| Content-Disposition | 报告 2024、CR/LF/引号/分号、emoji、全空格、双引号 | 回退与 RFC5987 正确、无 CR/LF、仅 2 个引号 | 单元 + HTTP |
| 反斜杠文件名 | Unix 文件名含 `\` | 400，不可寻址 | 单元 + HTTP |
| HEAD | 文件/下载/raw/媒体/缺失 | 头与 GET 一致、空 body；缺失 404 | 单元 + HTTP |
| 真实文件优先 | `_nav`、`_assets/app.css`、真实 `search` 文件 | `_nav`/`_assets` 无/错误 marker 走真实文件、匹配 marker 走内部路由；`/search` 始终普通文件，旧搜索 marker 忽略；缺失 404 | 单元 + HTTP |
| 方法/错误 | POST 文件/目录、缺失文件 | 405 共享错误页；404 共享错误页 | 单元 + HTTP |
| max-preview | 超限 md/txt/html/图片 | 不强制下载、轻量源码/正常渲染；显式下载才附件 | 单元 + HTTP |
| 目录 prepare | `/sub/?download=zip&prepare=1` | 200 JSON `{token,name}` | 单元 + HTTP |

## 验证映射

- 夹具：[`tests/fixtures/browse/directory/BRW-06/README.md`](../../../../tests/fixtures/browse/directory/BRW-06/README.md)（元字符文件名、真实 `search`/`_nav`/`_assets` 优先文件在临时副本生成）。
- 单元测试：`tests/unit_browse.rs::directory::brw_06_routes_mime_downloads`，覆盖重定向/穿越/尾斜杠、raw/download/view/标记、MIME 与嗅探、媒体原字节、HEAD、Disposition 净化、真实文件优先、方法错误与 `--max-preview`。
- 集成测试：`tests/integration/browse/directory.mjs` 的 `BRW-06`（`browser:false`），真实二进制 HTTP 验证路由、Disposition、MIME、HEAD 与 `--max-preview`。
- 实现入口：[`src/server/routing.rs`](../../../../src/server/routing.rs)（`handle_inner`）、[`src/server/file_service.rs`](../../../../src/server/file_service.rs)（`handle_file`、`serve_by_kind`）、[`src/server/paths.rs`](../../../../src/server/paths.rs)（`resolve_path`、`directory_redirect_location`）、[`src/server/mime.rs`](../../../../src/server/mime.rs)（`classify`、`raw_mime`、`content_disposition`、`join_href`）、[`src/server/content.rs`](../../../../src/server/content.rs)（`serve_file`、`serve_raw`、`stream_file`）、[`src/server/page.rs`](../../../../src/server/page.rs)（`error_page`）。

## 已知边界

- Unix 允许文件名包含反斜杠，但路由在解码阶段把任何 `\` 视为非法路径并返回 400，因此这类文件无法经 URL 访问；`content_disposition` 内对反斜杠的净化在该场景下观察不到。
- 子资源判定依赖请求头；普通 Node `fetch` 发送 `Sec-Fetch-Mode: cors`，会被当作子资源。集成与调用方若需要“导航”语义必须显式带文档头（如 `fetchText`）。
- 未知扩展名的文本嗅探只看前 512 字节是否含 NUL；`.wasm` 文本样字节会被判为文本，只有含 NUL 的二进制才走 `application/wasm`。带文本扩展名的文件即使含 NUL 仍按文本处理。
- `?raw=1` 对二进制没有“源码页”语义；`?view=1` 与无参数完全相同。
- 压缩层可能删除某些内联响应的 `Content-Length`（分块传输），因此媒体内联只保证字节与类型一致，不保证始终带长度头；`?download=1` 仍保持一致头部。
- 文本类附件类型为 `text/plain; charset=utf-8`（或检测到的字符集），不是按源码语言细分；`sample.rs?download=1` 得到 `text/plain; charset=utf-8`，而子资源得到 `text/x-rust; charset=utf-8`（mime_guess 结果）。
- HEAD 与 GET 的 HTML 长度一致依赖随机 nonce 固定长度；若将来 nonce 长度变化，HEAD 与 GET 的 `Content-Length` 可能不同。
- 真实文件优先只适用于路由已注册的路径（`/_nav`、`/_format`、`/_archive`、`/_assets/<name>` 等）；`/search` 没有注册路由，任何标记下都按普通文件路径处理；带尾斜杠的路径（如 `/_nav/`）会回退到普通文件/目录语义。
- 内部 marker 只对对应路由路径生效；出现在普通文件路径上被忽略。
