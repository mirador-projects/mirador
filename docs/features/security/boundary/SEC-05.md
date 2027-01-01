---
id: SEC-05
fixture: tests/fixtures/security/boundary/SEC-05
unit: tests/unit_security.rs::boundary::sec_05_internal_markers_and_real_files
integration: tests/integration/security/boundary.mjs
---

# SEC-05 内部 URL 标记与真实文件优先

## 行为

内部路由只在查询参数 `__mirador` 等于规定值时生效：

| 路径 | 标记 |
|---|---|
| `/_nav` | `__mirador=nav` |
| `/_search`（单根；多根 `/<root>/_search`） | `__mirador=search` |
| `/_assets/<name>` | `__mirador=asset` |
| `/_format` | `__mirador=format` |
| `/_archive` | `__mirador=archive` |
| `/settings`（设置页 origin） | `__mirador=settings` |

搜索页路由已删除：`/search` 不再注册内部路由，是普通文件路径。缺失同名文件时，无论带 `__mirador=search`、其它标记还是 `q`/`dir` 等查询参数都返回 404 错误页；根目录存在真实 `search` 文件时按普通文件返回（真实文件优先），旧的 `search` 标记与搜索查询参数被忽略。`/search` 的非 GET/HEAD 请求同样走普通文件回退，返回 405 HTML 错误页。

无标记、错误标记、空标记或未知标记时，这些路径回退为普通文件路径：真实文件/真实目录优先，缺失返回 404 错误页；标记在普通路径（如 `/doc.md?__mirador=search`、`/sub/?__mirador=nav`）上被忽略，按正常页面渲染。真实 `_nav`、`_search`、`_format`、`_archive`、`settings` 文件与真实 `_assets/` 目录在**无标记**时抢占内部路径；带正确标记时内部路由优先（`/_search?__mirador=search&q=...`、`/_format?__mirador=format` 等）。`/_assets` 只对白名单资产名注册内部路由：带 `asset` 标记返回嵌入资产；未列出的名称按普通文件回退（存在真实文件则作为源码/原字节返回，否则 404）。`v=` 只是缓存键参数，不校验、不影响字节，资产仍带 `Cache-Control: public, max-age=31536000, immutable`。

标记路由的请求方法/错误约定：

- `POST /_nav`、`POST /_search`（无论有无标记）在路由器层返回 405，空响应、`Allow: GET,HEAD`，不进入导航/搜索，也不返回页面错误页。`GET /_search?__mirador=search` 由搜索端点处理：成功返回单条 `application/x-ndjson; charset=utf-8` 流（`hit`/`progress`/`done`/`error` 事件，内容范围为行级 `kind="line"` item，无分页字段）；查询为空/畸形或 `scope` 非 `name`/`content`（含 `all`）返回 400 JSON 信封（`empty_query`/`invalid_query`/`invalid_scope`，`application/json; charset=utf-8` + `no-store` + `nosniff`；查询长度无上限，无 `query_too_long`）；`HEAD` 校验 q/scope 后成功返回 NDJSON 头、`Content-Length: 0` 与空 body，校验失败返回 400 JSON 头 + `Content-Length: 0` 空 body，均不扫描；详见 BRW-10 与 SEC-08。`/search` 已无标记路由，`POST /search` 走普通文件回退并返回 405 HTML 错误页（见上）。
- `/_format?__mirador=format`：`GET` 返回 405 文本「这个操作暂时不支持」；`POST` 解析 JSON（坏 JSON 400 文本「请求格式不正确」；未知 provider 400「找不到对应的格式化器」；浏览器端 provider 400「该格式化器在浏览器端运行」）。无标记时 `GET /_format` 是普通文件（真实文件或 404），`POST /_format` 经普通文件处理器返回 405 HTML 错误页，不返回真实文件内容。
- `/_archive?__mirador=archive`：`GET` 返回 405 文本「这个操作暂时不支持」；`POST` 为空表单返回 400 错误页。无标记时 `GET` 是普通文件（真实文件或 404），`POST` 经普通文件处理器返回 405 HTML 错误页。
- 设置页 `/settings` 只在设置页 origin 存在且必须带 `__mirador=settings` 与有效会话 Cookie；缺少标记、错误标记或没有会话均返回 404（无会话时页面提示设置链接已失效）。主 origin 没有设置页路由：`/settings` 与 `/settings?__mirador=settings` 都是普通文件路径，真实 `settings` 文件优先，缺失 404。设置页 origin 的 `/_assets/<name>?__mirador=asset` 只暴露设置页子集；无标记直接 404（没有文件回退）。

HTML/Markdown 的导出入口：`?__mirador=export` / `?__mirador=offline` 是普通文件分派上的特殊查询（不是独立路径路由）。只有 Markdown 文件会命中（导出与 Markdown 固定内置，无插件开关；不再有 trust/safe/open 门禁）：Markdown 的 `?__mirador=export` 返回渲染页；非 Markdown 文件返回 404（HTML 即使可访问也返回 404，而不是源码页）。`?__mirador=offline` 对非 Markdown 也是 404；Markdown 下无 `prepare=1` 返回 400 JSON「缺少 prepare 参数」，`prepare=1` 返回 `{token, name, size, files}` 并可下载 zip。

HTML 即使带 `?raw=1` 或子资源请求头（如 `Sec-Fetch-Dest: script`），只要查询带 `export` / `offline` 标记仍按非 Markdown 返回 404：特殊查询在源码页与子资源分派之前处理。

**严格顶层导航分类（已批准）。** 仅当 `Sec-Fetch-Site` 存在、`Sec-Fetch-Mode: navigate`、`Sec-Fetch-Dest: document` 且 `Sec-Purpose`/`Purpose` 不含 prefetch/prerender 时，才判定为顶层文档导航：可进入应用外壳并消耗一次性 shell bypass Cookie。缺少 `Sec-Fetch-Dest`、目标为 iframe/frame/object/embed 或带 prefetch/prerender 提示的请求直出（不套壳、不消耗 bypass）。归档密码门禁仍将 document/iframe/frame（及缺 dest 的非浏览器客户端）视为文档请求，不放宽归档与 HTML 的安全边界；HTML 的 FetchKind 分流（顶层原字节 / iframe sandbox CSP / 子资源）保持 SEC-06/SEC-07 语义。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 搜索页路径已移除 | `/search`、`/search?__mirador=search&q=...`、`/search?__mirador=settings`、`/search?__mirador=`（干净根） | 404「页面不存在」，无搜索表单 | 单元 + 集成 |
| 真实文件抢占搜索 | 根含真实 `search`；`GET /search` 及带 `__mirador=search`/`wrong`/`q` | 200 真实文件页面，无搜索表单；旧标记与参数被忽略 | 单元 + 集成 |
| 导航标记生效 | `/_nav?__mirador=nav` | 200 `application/json`，含 `tree` | 单元 + 集成 |
| 搜索标记生效 | `/_search?__mirador=search&q=...`（单根） | 200 `application/x-ndjson; charset=utf-8` 单条流（`hit`/`done` 事件，无分页字段）；无/错标记回退真实文件/404 | 单元 + 集成 |
| 导航无/错标记 | `/_nav`、`/_nav?__mirador=settings`（无真实文件） | 404 | 单元 + 集成 |
| 资产标记与白名单 | `/_assets/app.css?__mirador=asset`、`app.js`、`highlight.css`、`hlworker.js`、wasm、woff2 | 200 对应 MIME；`immutable`；`v=` 字节不变 | 单元 + 集成 |
| 未知资产名/无标记/错标记 | `/_assets/unknown.js?__mirador=asset`、`/_assets/app.css`、`?__mirador=settings`（无真实文件） | 404 | 单元 + 集成 |
| 真实文件抢占导航 | 根含真实 `_nav`；`GET /_nav` | 200 真实文件页面；带标记返回 JSON | 单元 + 集成 |
| 真实文件抢占搜索端点 | 根含真实 `_search`；`GET /_search` 无/错标记与带标记 | 无/错标记 200 真实文件页面；带标记返回搜索 NDJSON 流（真实文件仍可被搜到） | 单元 + 集成 |
| 真实文件/目录抢占资产 | 根含真实 `_assets/app.css`、`_assets/`；无标记/错标记 | 真实文件页面或目录页；带标记返回嵌入资产 | 单元 + 集成 |
| 未列出资产回退 | 根含真实 `_assets/unknown.js?__mirador=asset` | 200 真实文件（标记忽略） | 单元 + 集成 |
| 真实目录重定向 | `/_assets?__mirador=asset`（真实 `_assets/` 目录） | 301 `/_assets/?__mirador=asset`，随后列真实目录 | 单元 + 集成 |
| 真实文件抢占格式化/归档 | `/_format`、`/_archive`（真实文件）无/错标记 | 200 真实文件页面；带标记为内部 405/400 | 单元 + 集成 |
| 真实 settings 文件 | 主 origin `/settings`、`/settings?__mirador=settings`（真实 `settings` 文件） | 200 真实文件页面，无设置表单 | 单元 + 集成 |
| 设置页 origin 标记 | `GET /settings?__mirador=settings` + 会话 Cookie；无 Cookie；无/错标记 | 有会话 200 设置页；无会话 404「设置链接已失效」；无/错标记 404 | 集成 |
| 设置页资产 | 设置页 origin `/_assets/app.css?__mirador=asset` / 无标记 | 带标记 200；无标记 404 | 集成 |
| 普通路径标记忽略 | `/doc.md?__mirador=search\|asset\|unknown`、`/sub/?__mirador=nav` | 正常渲染文档/目录页 | 单元 + 集成 |
| POST 内部路径 | `POST /_nav`、`POST /_search`（有/无标记）；`POST /_format`、`POST /_archive`（无标记） | 导航/搜索 405 空响应；format/archive 405 HTML 错误页 | 单元 + 集成 |
| POST 已移除搜索路径 | `POST /search`、`POST /search?__mirador=search`（无真实文件） | 普通文件回退 405 HTML 错误页（`data-error-page="1"`），不进入内部处理 | 集成 |
| 导出入口 | `/doc.md?__mirador=export`、`/page.html?__mirador=export` | Markdown 200 渲染；HTML 404 | 单元 + 集成 |
| 离线入口 | `/doc.md?__mirador=offline`（无/有 `prepare=1`）；`/page.html?__mirador=offline` | 400 JSON「缺少 prepare 参数」；200 JSON + zip 下载；HTML 404 | 单元 + 集成 |
| HTML 源码/子资源标记 | `/page.html?raw=1&__mirador=export`、`?raw=1&__mirador=offline`、`?__mirador=offline&prepare=1`、`Sec-Fetch-Dest: script` + `export` | 均为 404，不返回源码页/HTML 字节 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/security/boundary/SEC-05/README.md`](../../../../tests/fixtures/security/boundary/SEC-05/README.md)（干净的最小根 `doc.md` / `page.html` / `sub/child.md`，不带与内部路径同名的真实文件；抢占场景在临时根生成 `search`、`_nav`、`_format`、`_archive`、`settings` 与真实 `_assets/` 目录）。
- 单元测试：`tests/unit_security.rs::boundary::sec_05_internal_markers_and_real_files`，覆盖干净根的 `/search` 普通路径与标记路由、`/_search` 标记端点与真实文件抢占、错误/缺失标记回退、POST 路径、真实文件/真实 `_assets` 目录抢占、未知资产名回退、设置页在主 origin 的 404 与导出/离线入口。
- 集成测试：[`tests/integration/security/boundary.mjs`](../../../../tests/integration/security/boundary.mjs) 的 `SEC-05`，用真实二进制验证标记路由、`/search` 普通路径与 POST 回退、真实文件/目录抢占、`v=` 缓存键、设置页独立 origin 的标记+会话要求与设置页资产子集，以及无门禁的导出/离线入口。
- 实现入口：[`src/http/routing.rs`](../../../../src/http/routing.rs)（`handle_inner`）、[`src/http/file_service.rs`](../../../../src/http/file_service.rs)（`handle_special_queries`、`serve_by_kind`）；[`src/http/routing.rs`](../../../../src/http/routing.rs)（路由注册）与 [`src/http/security.rs`](../../../../src/http/security.rs)（`internal_marker`）；[`src/http/asset_routes.rs`](../../../../src/http/asset_routes.rs)（资产白名单与两 origin 注册）；[`src/http/nav.rs`](../../../../src/http/nav.rs)（标记回退）；[`src/http/format_route.rs`](../../../../src/http/format_route.rs)（`format_source`）；[`src/http/archive_unlock.rs`](../../../../src/http/archive_unlock.rs)（`archive_unlock_route`）；[`src/http/settings_ui/editor.rs`](../../../../src/http/settings_ui/editor.rs) 与 [`src/http/settings_ui/global/mod.rs`](../../../../src/http/settings_ui/global/mod.rs)（设置页标记与会话）。

## 行为边界

- `/search` 已不注册路由：`GET /search` 走普通文件路径（真实 `search` 文件或 404），`POST /search` 走 fallback 得到 HTML 405 错误页。`/_nav` 与 `/_search` 只注册 GET（含 HEAD），POST 在 axum 路由层直接得到 405（空响应），带不带标记都不会进入内部处理或普通文件处理器；`/_format` 与 `/_archive` 注册为 any 方法，带标记时由处理器自己返回 405/400，无标记时才回退到普通文件处理器。GET 的普通文件/404 语义由单元与集成断言，`POST /search` 的 HTML 405 由集成断言；`/_search` 的 HEAD 例外（校验 q/scope 后返回 NDJSON 头、不扫描、`Content-Length: 0`）见 SEC-08 与 BRW-10。
- `/_assets/<name>` 只注册白名单内的精确名称；白名单外路径不是「内部 404」而是普通文件路径，真实文件可以胜出。`v=` 不参与校验，仅作为缓存键出现在 URL 中。
- 主 origin 没有 `/settings` 内部路由；即使带 `__mirador=settings` 也按真实文件/404 处理。设置页页面、会话交换与 CSP 细节（含 `frame-ancestors` 差异）由设置页与 HTTP 相关功能点覆盖；本规范仅断言设置页 origin 的标记/会话门槛与资产子集。
- `?__mirador=export` / `offline` 对非 Markdown 文件（包括 HTML）返回 404，而不是回退到普通预览；这是 `handle_special_queries` 的现状。`offline` 的 `prepare=1`、zip token 复用与入口门禁在 EXP-05 中展开，本规范验证路由消歧与 prepare 基础流程。
- 真实 `_assets/app.css` 在无标记且以子资源方式请求（如 `Sec-Fetch-Dest: style` 或 `Accept: */*` 的旧式请求）时会走子资源原字节分支；以导航方式请求则显示源码页。本功能点的抢占用例使用导航请求断言源码页，子资源 MIME 规则见 HTTP/HTML 相关功能点。
- 设置页 origin 的资产路由没有文件回退，无标记直接 404；主 origin 的资产路由保留文件回退。两个 origin 共享资产清单，但设置页只暴露子集（`markdown.css`、`app.css`、`app.js`、字体等）。
- Windows 集成套件跳过；本功能点的真实二进制场景仅依赖 HTTP/CLI，Unix 与 Windows 语义一致，但未在 Windows 上执行。
