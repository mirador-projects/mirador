---
id: SEC-07
fixture: tests/fixtures/security/http/SEC-07
unit: tests/unit_security.rs::http::sec_07_subresources_svg_and_headers
integration: tests/integration/security/http.mjs
---

# SEC-07 子资源 MIME、SVG sandbox 与安全响应头

## 行为

HTML 预览页里的相对 CSS/JS/JSON 等需要真实 MIME 与原字节，而用户直接导航到同一文件仍应看到 mirador 源码页。`fetch_kind` 按以下优先级判定：

1. `Sec-Fetch-Dest` 存在：`document` → 导航；`iframe` / `frame` / `object` / `embed` → 框架导航；其它值 → 子资源。
2. 否则 `Sec-Fetch-Mode` 存在：`navigate` → 导航，其它 → 子资源。
3. 否则 `Accept` 存在：含 `text/html` 或 `application/xhtml+xml` → 导航；含 `text/css`、`text/javascript`、`application/javascript` 或 `application/json` → 子资源；`Accept` 为空或恰为 `*/*` 且扩展名属于 legacy 白名单 `js/mjs/cjs/css/json/map/webmanifest/xml`（大小写不敏感）→ 子资源；其余 → 导航。
4. 没有 `Accept` → 导航。

主 origin 的子资源分支只对非 HTML 文件生效：`Kind::Binary` 走 `serve_file`，其余走 `serve_raw`，MIME 由 `raw_mime` 按扩展名给出（CSS → `text/css`，JS/MJS/CJS → `text/javascript`，JSON/MAP → `application/json`，WEBMANIFEST → `application/manifest+json`，XML → `application/xml`，WASM → `application/wasm`，MD → `text/markdown`，TXT → `text/plain`），文本类带检测 charset。HTML/XHTML 文件即使 `Sec-Fetch-Dest: script` 也不进入 raw 子资源分支：始终在主 origin 以原字节顶层文档返回（无 CSP、无 302、无附件，见 SEC-06）。`?download=1` 优先于子资源分支；`--max-preview` 只限制源码/文档预览，不限制子资源，也不强行下载。

**SVG sandbox**：任何路径返回的 `image/svg+xml` 都带 `Content-Security-Policy: sandbox allow-top-navigation-by-user-activation`——直开、`Sec-Fetch-Dest: image`、`?download=1` 与归档内 SVG 都保留。直开 SVG 时内联脚本不执行；`<img>` 嵌入仍正常渲染。

**安全响应头差异**：

- 主页面与源码页：`text/html; charset=utf-8`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、固定 strict nonce-only CSP（`default-src 'none'`、`script-src 'nonce-…'`、`frame-src 'none'`、`form-action 'self'`、`connect-src 'self'` 等），无 `X-Frame-Options`。
- HTML/XHTML 顶层文档：`text/html` / `application/xhtml+xml`、`no-store`、`nosniff`，无 CSP、无 `X-Frame-Options`；错误页仍是 mirador 外壳并带页面 CSP。
- 下载与子资源：`no-store` + `nosniff`，无 CSP（SVG 例外）。
- `/_nav?__mirador=nav` 成功 JSON：`application/json`、`no-store`，没有 `nosniff` 与 CSP（与 `_format` 错误 JSON 的 `json_response` 不同）。
- 纯文本错误：`text/plain; charset=utf-8`、`no-store`、`nosniff`、无 CSP。
- 设置 origin：`X-Frame-Options: DENY`、CSP 含 `frame-ancestors 'none'` 与 `frame-src 'none'`、`Referrer-Policy: same-origin`、`no-store`、`nosniff`；带标记资产 `immutable`，无标记资产纯文本 404。主 origin 没有设置路由。

## 分支矩阵

| 分支 | 触发条件 | 期望 | 自动化 |
|---|---|---|---|
| Dest=style/script/fetch | 主 origin，`Sec-Fetch-Dest` 为 style/script/fetch | 原始 CSS/JS/JSON、真实 MIME、无 CSP、无附件、`no-store`+`nosniff` | 单元 + 集成 |
| Dest=document | `Sec-Fetch-Dest: document` + `Accept: text/css` | 仍为导航，返回源码页 | 单元 + 集成 |
| Mode=navigate | 无 Dest，`Sec-Fetch-Mode: navigate` + `Accept: */*` | 导航（源码页）；`no-cors` 则为子资源 | 单元 + 集成 |
| Accept 协商 | `text/css`、`application/javascript`、`application/json` | 即使非 legacy 扩展也按子资源 raw（`note.txt` → `text/plain`） | 单元 + 集成 |
| Accept 导航 | `text/html` 或 `text/html,application/xhtml+xml` | 即使 `.js` 也返回源码页 | 单元 + 集成 |
| Accept `*/*` legacy | `docs.js`、`module.mjs`、`script.cjs`、`style.css`、`data.json`、`data.map`、`site.webmanifest`、`feed.xml` 及大写扩展 | 子资源 raw 与真实 MIME | 单元 + 集成 |
| `.md`/`.txt` 边界 | 无 fetch 元数据、`Accept: */*`；对比 `Sec-Fetch-Dest: fetch` | `*/*` 仍导航（MD 渲染、TXT 源码页）；显式子资源才 raw | 单元 + 集成 |
| 无 Accept / 空 Accept | 省略 Accept；发送空值 Accept | 无 Accept = 导航；空 Accept 仅对 legacy 扩展走 `*/*` 兜底 | 单元 + 集成 |
| 优先级组合 | Dest 与 Accept/Mode 冲突 | Dest > Mode > Accept | 单元 + 集成 |
| HTML 被子资源排除 | HTML/XHTML + Dest=script/iframe/object/embed/fetch | 主 origin 原字节顶层文档；无 CSP、无 Location、无附件 | 单元 + 集成 |
| `?download=1` 优先 | 子资源 Dest + `?download=1` | 附件、原字节；下载用 `classify` MIME（CSS/JS → `text/plain`） | 单元 + 集成 |
| `--max-preview` | `--max-preview 8` + 大 CSS/JS/JSON/图片 | 子资源/图片仍完整 raw、无附件；直接导航为轻量源码页 | 单元 + 集成 |
| MIME 矩阵 | CSS/JS/MJS/CJS/JSON/MAP/WEBMANIFEST/XML/WASM/PNG/SVG/TXT/MD/MF 大小写（子资源） | 真实扩展名 MIME 与检测 charset；超过预览上限仍完整 raw | 单元 + 集成 |
| SVG 直开/图片 | 主 origin `/evil.svg`、Dest=image、`?download=1` | `image/svg+xml`、精确 sandbox CSP、脚本不执行；`<img>` 正常加载 | 单元 + 集成 + 浏览器 |
| SVG 各路径 | 主 origin 直开、图片子资源、下载（归档内 SVG 见 SEC-06） | 均带 sandbox CSP | 单元 + 集成 |
| 主页面头 | `/` | strict nonce-only CSP、无 XFO、`no-store`+`nosniff`、长度精确；始终输出 CSP | 单元 + 集成 |
| 下载/子资源头 | `?download=1`、Dest=style | 无 CSP、`no-store`+`nosniff`、附件仅下载 | 单元 + 集成 |
| JSON/纯文本头 | `/_nav?__mirador=nav`、`GET /_format?__mirador=format` | JSON：`no-store`、无 nosniff/CSP；纯文本：`no-store`+`nosniff`、无 CSP | 单元 + 集成 |
| 设置 origin 头 | 设置页、带标记/无标记资产、主 origin `/settings` | XFO DENY、CSP `frame-ancestors 'none'`、`same-origin` referrer、资产 `immutable`、无标记 404、主 origin 404 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/security/http/SEC-07/README.md`](../../../../tests/fixtures/security/http/SEC-07/README.md)（旧式与现代扩展名、大小写、`.md`/`.txt` 边界、大文件、`image.png`、`data.wasm`、`evil.svg`、`svg-host.html` 与主 origin 探针）。
- 单元：`tests/unit/security/http/sec_07_subresources_svg_and_headers.rs`（`tests/unit_security.rs::http::sec_07_subresources_svg_and_headers`）覆盖 `fetch_kind` 全优先级、MIME 矩阵、HTML 子资源排除、SVG 直开/图片/下载、响应头矩阵与设置 origin 头；归档内 SVG 的 sandbox CSP 由 SEC-06 的单元与集成覆盖。
- 集成：`tests/integration/security/http.mjs` 的 `SEC-07`（实现于 `_http-07.mjs`）用真实 HTTP 与 headless Chrome 验证子资源 MIME、HTML 顶层文档、SVG 脚本不执行与 `<img>` 正常嵌入、设置页头。
- 实现入口：[`src/server/html_files.rs`](../../../../src/server/html_files.rs)（`fetch_kind`、`is_legacy_subresource_path`）、[`src/server/mime.rs`](../../../../src/server/mime.rs)（`raw_mime`、`content_type_with_charset`）、[`src/server/file_service.rs`](../../../../src/server/file_service.rs)（`handle_file` 子资源分支）、[`src/server/content.rs`](../../../../src/server/content.rs)（`serve_file` 的 SVG CSP、`serve_raw`）、[`src/server/http.rs`](../../../../src/server/http.rs)（响应头构造）、[`src/server/settings_ui/`](../../../../src/server/settings_ui/)（设置页 CSP/XFO）。

## 已知边界

- **下载 MIME 用 `classify`**：`?download=1` 优先于子资源分支，但走 `serve_file` 的分类 MIME——CSS/JS 会变成 `text/plain; charset=utf-8`，JSON/XML 保留结构类型，HTML/XHTML 无 charset。这是当前实现取舍，测试按实测锁定。
- **`fetch_kind` 是启发式**：无 `Sec-Fetch-*` 时，`Accept: */*` 的 legacy 扩展兜底可能把某些直接导航误判为子资源；`.md`/`.txt` 刻意不加入白名单，确保直接导航仍是预览/源码页。空 `Accept` 与 `*/*` 等价，只影响 legacy 扩展。
- **`/_nav` JSON 成功响应没有 `nosniff`**：它直接返回 axum `Json` + `Cache-Control: no-store`，与 `_format` 错误 JSON 的 `json_response` 不同；`_nav` 的 404/500 纯文本错误也缺 `no-store`/`nosniff`（见 SEC-08 已知边界）。
- **SVG CSP 作用于所有 SVG 响应**，包括附件下载；`<img>` 嵌入不受 sandbox 影响，但直开 SVG 中的脚本不会执行。
- **网页外壳固定 strict CSP**：没有可关闭或放宽的级别，SVG sandbox CSP 与其他安全头（`nosniff`/`no-store`）始终存在。
- **设置 origin 资产**：`/_assets/app.js` 无 `?__mirador=asset` 返回纯文本 404「页面不存在」，不会回退到文件或其它资产。
- **`Accept-Encoding: *;q=0`** 由压缩中间件返回 406 并保留原始页面 body（见 SEC-08 已知边界）。
