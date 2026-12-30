---
id: SEC-03
fixture: tests/fixtures/security/boundary/SEC-03
unit: tests/unit_security.rs::boundary::sec_03_csp_nonce_and_headers
integration: tests/integration/security/boundary.mjs
---

# SEC-03 CSP、nonce 与安全响应头

## 行为

主 origin 的每个 mirador 页面外壳（目录、文档、源码、错误页等）都输出固定的 strict `Content-Security-Policy`，不再有安全级别、放宽档位或安全模式：

```
default-src 'none'; img-src 'self' https: data:; media-src 'self' https: data:; script-src 'nonce-{nonce}'; style-src 'self' 'unsafe-inline' https: data:; font-src 'self' https: data:; frame-src 'none'; worker-src 'self'; form-action 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'
```

- `script-src` 只信任本次响应的 `'nonce-<32 位十六进制>'`，从不包含 `'self'` 或 `'unsafe-inline'`；`worker-src` 固定 `'self'`。
- 主 origin 的 CSP 不包含 `frame-ancestors`；设置页 origin 的差异（追加 `frame-ancestors 'none'`、XFO、Referrer-Policy）由设置页/HTTP 规范覆盖。
- 每个响应生成新 nonce，连续请求不同；页面响应带 `X-Content-Type-Options: nosniff` 与 `Cache-Control: no-store`。
- 页面只引用同源资产：内联主题启动脚本携带响应 nonce，`app.js` 从 `/_assets/app.js?__mirador=asset...` 加载，无外部脚本/样式；Markdown 中裸 `<script>` 被原样透传但不带 nonce，因此浏览器 CSP 会阻止其执行（页面自身带 nonce 的启动脚本仍运行）。
- 错误页使用同一 strict CSP 与安全头，面板图标类名为 `.error-icon`（原 `.trust-icon` 已删除）。
- 任何路径返回的 `image/svg+xml`（直开、图片子资源、`?download=1`、归档内 SVG）都带 `Content-Security-Policy: sandbox allow-top-navigation-by-user-activation`；`<img>` 嵌入不受该响应头影响。
- 旧 safe 允许列表已删除：文本、日志、媒体、PDF、Office、归档与普通文件一样按类型正常提供，不再有 404 拦截、`data-empty-state="safe"` 空态或 `安全模式` 文案；目录列表与导航也不再按 safe 白名单过滤。
- HTML/XHTML 在主 origin 以原字节顶层返回（见 SEC-06），不套页面 CSP；因此本规范只约束 mirador 页面外壳与非 HTML 响应。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 固定 strict CSP | `GET /`、`/doc.md`、`/sub/child.md`、`/page.xhtml?raw=1`、404 错误页 | 精确 strict 指令串；nonce 为 32 位十六进制；无 `http:`/localhost 放宽；无 `frame-ancestors` | 单元 + 集成 |
| nonce 一致与唯一 | 页面内联脚本 vs CSP；连续两次请求 | 主题启动脚本 nonce 等于响应 CSP；两次请求 nonce 不同 | 单元 + 集成 |
| 无外部资源 | 页面 HTML 的所有 `<script src>` / `<link href>` | 脚本只来自 `/_assets/app.js?__mirador=asset`；链接只走同源或 `data:` | 单元 + 集成 |
| 裸脚本被 CSP 阻止 | 浏览器打开含 `<script>window.__injected` 的 Markdown | 启动脚本执行（`html.js`）；注入脚本未执行；脚本标签仍在 DOM 且无 nonce | 单元 + 浏览器集成 |
| 安全头 | 页面外壳、错误页 | `nosniff`、`no-store`；错误页标题/按钮不变，`.error-icon` 存在 | 单元 + 集成 |
| SVG sandbox | `GET /evil.svg`、`?download=1`、`Sec-Fetch-Dest: image`、归档内 SVG | `image/svg+xml` + sandbox CSP；下载仍带 sandbox CSP | 单元 + 集成 + 浏览器 |
| 无 safe 拦截 | `secret.txt`、`notes.log`、`clip.mp4`、`report.pdf`、`report.docx`、`sample.zip`、`blocked/*` | 200（归档容器 301 到归档目录）；无 404 拦截，无 `安全模式` 空态/文案 | 集成 |
| 无 safe 门禁 | `/?download=zip`、`/blocked/?download=zip`、`?__mirador=export`、`?__mirador=offline&prepare=1`、`/_format` 浏览器端 provider | 目录 zip 200、export 200、offline 200 JSON；格式化器仍 400「该格式化器在浏览器端运行」 | 集成 |
| HTML 原字节直出 | `GET /page.html`、`GET /page.xhtml` | 200、`text/html` / `application/xhtml+xml`、无 CSP、无外壳、字节与磁盘一致 | 集成（单元见 SEC-06） |
| 主 origin 执行脚本 | 浏览器打开含脚本的 `page.html` | 脚本执行（主 origin 同源）；不再隔离到第二 origin | 浏览器集成 |

## 验证映射

- 夹具：[`tests/fixtures/security/boundary/SEC-03/README.md`](../../../../tests/fixtures/security/boundary/SEC-03/README.md)（含裸 `<script>` 的 `doc.md`、HTML/XHTML 家族、图片、`secret.txt`/`notes.log`/`clip.mp4`/`sample.zip`/`report.docx`/`report.pdf` 与 `blocked/`）。
- 单元测试：`tests/unit_security.rs::boundary::sec_03_csp_nonce_and_headers`（`tests/unit/security/boundary/sec_03_csp_nonce_and_headers.rs`），覆盖固定 strict CSP 精确串、nonce/脚本/链接检查、错误页 CSP 与 `.error-icon`、SVG sandbox。
- 集成测试：[`tests/integration/security/boundary.mjs`](../../../../tests/integration/security/boundary.mjs) 的 `SEC-03`，用真实二进制验证精确 CSP 头、nonce 唯一性、浏览器阻断注入脚本与主 origin 执行 HTML 脚本，以及无 safe/no 第二 origin 的普通类型访问、目录 zip、导出与格式化器边界、HTML/XHTML 原字节直出；HTML 原字节直出的单元覆盖见 SEC-06 的 `sec_06_html_documents_source_download`。
- 实现入口：[`src/server.rs`](../../../../src/server.rs)（`csp_header`、`SVG_SANDBOX_CSP`）；[`src/server/page.rs`](../../../../src/server/page.rs)（`html_page` 注入 nonce/CSP/安全头、错误页 `.error-icon`）；[`src/server/routing.rs`](../../../../src/server/routing.rs)（固定分派，无 safe/级别分支）；[`src/server/format_route.rs`](../../../../src/server/format_route.rs)（`format_source`）、[`src/server/content.rs`](../../../../src/server/content.rs)（`serve_file`）、[`src/server/export_route.rs`](../../../../src/server/export_route.rs)（`offline_package`）；[`src/server/mime.rs`](../../../../src/server/mime.rs)（`classify`）。

## 已知边界

- 主 origin 的 CSP 不加 `frame-ancestors`；设置页 origin 的 CSP/嵌入差异由设置页与 HTTP 规范覆盖，本功能点不断言。
- 页面里的裸 `<script>` 会出现在 DOM 中（Markdown 裸 HTML 透传），安全边界完全依赖 CSP；带 nonce 的只有服务端生成的主题启动脚本与 `/_assets` 外部脚本。
- SVG 直开不是 safe 专属：任何路径的 `image/svg+xml` 响应都带 sandbox CSP；页面内 `<img>` 引用 SVG 不受该响应头影响。
- HTML/XHTML 与主站同源并可在主 origin 执行脚本，这是简化后的明确边界（见 SEC-06）；不再有第二 origin 隔离。
- 真实浏览器脚本阻断验证依赖 headless Chrome；Windows 集成套件跳过，Rust 单元测试仍覆盖 CSP 头与分派。
- 本规范不覆盖设置页 origin 的 CSP 追加指令（见 SEC-07 与设置页规范）。
