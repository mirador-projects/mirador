---
id: SEC-06
fixture: tests/fixtures/security/http/SEC-06
unit: tests/unit_security.rs::http::sec_06_html_documents_source_download
integration: tests/integration/security/http.mjs
---

# SEC-06 HTML/XHTML 顶层、源码、下载与同源交付

## 行为

`.html` / `.htm` 与 `.xhtml` / `.xht`（扩展名大小写不敏感）不再有 Trust 门控，也不再有第二 origin 或 302；归档内 HTML/XHTML 与磁盘文件走同一套规则：

- **顶层文档**：`/index.html` 直接以原始字节、`text/html` 顶层返回，不套 mirador 外壳、不加 CSP、不强制 charset；`.xhtml`/`.xht` 以 `application/xhtml+xml` 顶层返回。模块脚本、`localStorage`、同源 `fetch` 与 CSS/JS 子资源照常运行。响应带 `Cache-Control: no-store` 与 `X-Content-Type-Options: nosniff`，无 `Content-Disposition`、无 `Location`。
- **所有请求形式一致**：`Sec-Fetch-Dest: script/iframe/object/embed/fetch` 或 `Accept` 不同都不改变 HTML 的顶层原字节行为（HTML 不进入子资源 MIME 分支）；`?view=1` 无独立语义，仍为原文。
- **源码页**：`?raw=1` 留在主 origin，渲染 mirador 源码页（`no-store`、`nosniff`、页面 CSP、行锚点 `#L<n>`）。预览链接始终是同源相对地址 `/{encoded}`（包括归档虚拟路径），不再出现第二 origin 绝对地址；HTML/XHTML 的搜索命中链到 `?raw=1#L<n>`，目录行也提供 `?raw=1` 源码入口。
- **下载**：`?download=1` 返回原字节附件，HTML 为 `text/html`、XHTML 为 `application/xhtml+xml`，均不带 charset、无 CSP，`Content-Disposition: attachment; filename="…"; filename*=UTF-8''…`。优先级为 `download=1` > `raw=1` > 顶层原文。
- **归档内 HTML/XHTML**：`/bundle.zip/docs/page.html` 等条目按同样的原字节顶层/源码/下载规则处理；加密条目（`/locked.zip/`、`/locked.zip/secret.txt`）在同源渲染密码弹窗并返回 200，不泄露内容、不 302。
- **兼容与特殊扩展名**：`.mf` 仍只是文本源码页；`.epub` 只按 ZIP 归档容器浏览，不提供阅读器 UI，其 XHTML 章节按 HTML 规则处理。
- **插件边界（PLG-02）**：`ext-html` 关闭时 `.html`/`.xhtml` 在主 origin 以附件返回（`Content-Disposition: attachment`，无 CSP、无外壳）；此时即使 `ext-source` 仍启用，`?raw=1` 也返回附件（HTML 分支先于源码页分支），目录仍保留 `?raw=1` 链接。
- **不再有隐藏过滤/门禁**：主 origin 照常提供 `.hidden/…`、`.git/config`、`node_modules/…` 与归档内隐藏条目；`?open=` 查询不再拦截 Markdown/HTML；导出/离线入口只受插件与 Markdown 类型限制（见 SEC-05）。

## 分支矩阵

| 分支 | 触发条件 | 期望 | 自动化 |
|---|---|---|---|
| HTML 原文 | `GET /index.html` 或 `?view=1` | 200、`text/html`、无 CSP/无 charset/无外壳、字节与磁盘一致、无 Location；脚本/存储/fetch 可运行 | 单元 + 集成 + 浏览器 |
| XHTML 原文 | `GET /page.xhtml`、`/page.xht`、`UPPER.XHTML` | 200、`application/xhtml+xml`、无 CSP、脚本与存储/fetch 正常 | 单元 + 集成 + 浏览器 |
| 大小写扩展名 | `.HTML` / `.XHTML` | 与对应小写扩展名相同 MIME 与行为 | 单元 + 集成 |
| 源码页与预览链接 | `?raw=1`（磁盘或归档） | 主 origin 源码页、行锚点、同源相对预览链 `/{encoded}`、无 iframe/无绝对 origin | 单元 + 集成 |
| 下载原字节 | `?download=1`、`?raw=1&download=1` | 附件、原字节、无 charset/无 CSP、`download` 优先 | 单元 + 集成 |
| 子资源元数据不影响 HTML | `Sec-Fetch-Dest: script/iframe/object/embed/fetch`、`Accept: */*` | 仍是原字节顶层文档，无 CSP、无 Location | 单元 + 集成 |
| ext-html 关闭 | `ext-html=false`，source 开启 | `/index.html`、`?raw=1`、`?view=1`、`?download=1` 均为附件，无 CSP、无外壳 | 单元 |
| 归档内 HTML/XHTML | `/bundle.zip/docs/page.*`、`?raw=1`、`?download=1` | 顶层原字节、源码页、附件；`manifest.mf` 仅源码 | 单元 + 集成 |
| 加密归档 | `/locked.zip/`、`/locked.zip/secret.txt` | 200 同源密码弹窗、不泄露 payload、无 302 | 单元 + 集成 |
| `.epub` 非阅读器 | `/reader.epub`、`/reader.epub/OEBPS/chapter1.xhtml` | 301 到归档列表；章节按 `application/xhtml+xml` 与 HTML 规则处理；无阅读器 UI | 单元 + 集成 |
| `.mf` 仅源码 | `/manifest.mf` | 200 源码页、无预览入口、目录无 `?raw=1` | 单元 + 集成 |
| 无第二 origin | 运行记录；`--html-port`/`--trust`/`--untrusted`/`--safe` | 无 `html_port` 字段；旧 CLI 参数已删除；不再有 302 或静态镜像 | 单元 + 集成 |
| 目录与搜索入口 | 根列表、`q=HTML`/`q=xhtmlneedle` | 目录含 `?raw=1` 源码入口；搜索命中 `?raw=1#L<n>` | 单元 + 集成 |
| 无 open 门禁 | `/doc.md?open=deadbeef`、`/index.html?open=deadbeef` | Markdown 正常渲染、HTML 正常原字节；无拦截面/令牌 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/security/http/SEC-06/README.md`](../../../../tests/fixtures/security/http/SEC-06/README.md)。`root/` 含 HTML/XHTML、探针脚本与样式、`bundle.zip`、`reader.epub`、`locked.zip` 与 `.hidden/inside.txt`；`.git/config`、`node_modules/pkg.js`、`__pycache__/cached.pyc`、`visible/nested.txt` 由集成场景在临时副本生成。
- 单元：`tests/unit/security/http/sec_06_html_documents_source_download.rs`（`tests/unit_security.rs::http::sec_06_html_documents_source_download`）覆盖原字节顶层、源码页、下载、`.mf`/`.epub`/归档、加密弹窗、`ext-html` 关闭附件边界与隐藏路径可读。
- 集成：`tests/integration/security/http.mjs` 的 `SEC-06`（实现于 `_http-06.mjs`）通过真实二进制、真实 HTTP 与 headless Chrome 覆盖模块脚本、`localStorage`、同源 fetch、XHTML 经典脚本、`<img>`/legacy 脚本；确认运行记录无 `html_port`、无 302、`?open=` 不再拦截。
- 实现入口：[`src/server/routing.rs`](../../../../src/server/routing.rs)（`handle_file`、`serve_by_kind`、`handle_special_queries`）、[`src/server/content.rs`](../../../../src/server/content.rs)（`html_document`、`serve_file`、`serve_raw`、`serve_plain_fallback`）、[`src/server/source.rs`](../../../../src/server/source.rs)（`source_preview_href`）、[`src/server/browse.rs`](../../../../src/server/browse.rs)（归档虚拟路径）、[`src/plugins/html.rs`](../../../../src/plugins/html.rs)（`is_html_path`、`html_mime`）。

## 已知边界

- **HTML 与主站同源**：主 origin 原字节顶层返回意味着 HTML 内脚本可以访问同源只读接口（如 `/_nav`、`/search`）；这是简化后的明确边界，不再由第二 origin/端口隔离。
- **`?download=1` 优先级最高**：同时带 `raw=1` 与 `download=1` 时返回附件；`?raw=1` 不改变 `?download=1` 的结果。
- **ext-html 关闭时 `?raw=1` 也是附件**：`Kind::Html if !html_enabled => serve_file(attachment)` 分支先于源码页分支，即使 `ext-source` 仍启用；目录行仍保留 `?raw=1` 链接（点击得到附件）。
- **隐藏路径可见**：不再有第二 origin 的隐藏段/`SKIP_DIRS` 过滤；主 origin 与归档虚拟路径都按普通文件提供，隐藏内容是否暴露由 root 本身决定。
- **归档/加密边界**：加密归档的解锁、密码弹窗与 one-shot 放行归 ARC-03/ARC-05/ARC-06；本规范只覆盖加密条目不泄露、不 302 与 HTML/XHTML 同源交付。
- **`.epub` 是归档容器**：`/reader.epub` 301 到归档列表，可用归档浏览与下载；不渲染电子书阅读器 UI，也不执行 `.jar`/`.apk`。
