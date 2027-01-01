---
id: SEC-10
fixture: tests/fixtures/security/boundary/SEC-10
unit: tests/unit_security.rs::boundary::sec_10_multi_root_boundary
integration: tests/integration/security/boundary.mjs
---

# SEC-10 多根前缀路由、根名解析与跨根隔离

## 行为

**入口与根名解析。** 多根（根数 ≥ 2）时 `url::resolve_route` 对请求路径只做一次 UTF-8 百分号解码，再按解码后的首段匹配根名：`/` 是独立的选择页（不是根目录页，也不是 app-shell）；`/<name>` 301 到 `/<encoded-name>/` 并保留原始 query；`/<name>/...` 进入该根，`rel` 为去掉根段后的根内相对路径（保留尾斜杠语义）；首段不是任何已配置根名时是未知根 404 错误页，不回退默认根。根名按解码后的首段**精确比较**（大小写敏感、不 trim、不做 Unicode 归一化），URL 中的根名段用逐字节百分号编码（中文、空格编码；字母/数字/`-_.` 原样）。根名规则与 CLI/设置页共用 `RootName`：首尾空白去掉、≤24 个 Unicode 标量值、只允许中文/字母/数字/空格与 `-_ .`、拒绝 `.`/`..` 与 `/`、`\`、`:`、控制字符，`_assets`、`_format`、`_nav`、`_archive`、`_search` 为保留名。单根完全不解析根名：`/`、`/a/b`、`/_nav`、`/_archive`、`/_search` 都保持历史路径，`/<根名>/...` 只是普通根内路径。

**根内边界。** 进入根后，`..`、编码 `..`/`%2F`、根外符号链接、跨根路径（如 `/A/../B/file`、`/A/link-to-B/file`）与根前缀兄弟目录都由现有 `resolve_path` canonicalize 夹紧：根深度 `..` 或越出当前根返回 403 且不泄漏目标字节；多根顶层 `..`（首段解码为 `..`）是未知根 404，不会落到任一根。`%5C`/`%00` 解码后在根内返回 400「地址格式不正确」；非法 UTF-8 路径在入口返回 400。根内文件尾斜杠 404、目录缺尾斜杠 301 到带前缀的斜杠路径并保留 query。

**根作用域端点与 origin 级服务。** 多根时 `/<name>/_nav`（`__mirador=nav`）、`/<name>/_search`（`__mirador=search`）与 `/<name>/_archive`（`__mirador=archive`）是根作用域端点；origin 级 `/_nav`、`/_search`、`/_archive`（以及 `/<unknown>/_nav`、`/<unknown>/_search`、`/<unknown>/_archive`）带正确标记时是未知根 404（GET/HEAD；`/_search` 与 `/_nav` 的非 GET/HEAD 由框架路由返回 405）。marker 正确且路径恰好是根内 `_nav`/`_search`/`_archive` 时端点优先；无 marker/错误 marker 或带尾斜杠的 `_nav/`、`_search/`、`_archive/` 委托普通内容——真实 `_nav`/`_search`/`_archive` 文件按普通文件返回、真实目录 301 并列出、缺失 404。搜索只搜当前根、href 带当前根前缀，详见 BRW-10。`/_assets/*` 与 `/_format` 始终是 origin 级：多根根页面与选择页都引用 `/_assets/...`，根内 `/<name>/_assets/...` 是普通文件路径；`/<name>/_format` 也是普通文件路径。单根保持 origin 级 `/_nav`、`/_search`、`/_archive` 与真实文件优先规则不变（见 SEC-05）。

`/<name>/_nav` 返回 `{root, partial, tree}` / 懒加载 `{root, dir, partial, nodes}`：`root` 是根显示名（多根为根名），节点 `href` 带 `/<encoded-name>/` 前缀，`path`、`active`、`dir` 仍是根内相对路径；目录节点无 `href`，文件节点带 `href`/`file_kind`/`loading_scene`/`media`。`partial` 语义与单根一致。

**页面、链接与状态隔离。** 所有根内页面链接（目录行、`?raw=1`、`?download=1`、`?download=zip`、空态父级/首页、面包屑祖先、错误页首页/fallback、归档下载/取消/重定向、nav 节点）由 `UrlSpace` 生成 `/<encoded-name>/...`；根内“首页”统一是 `root_home()`（多根 `/<encoded-name>/`，单根 `/`）：顶栏主页、根面包屑根名、错误页返回首页/fallback、空态返回首页、客户端兜底错误页都指向它。`/` 只作多根根选择页入口：根内页面仅顶栏最左的 `#roots-back`（`aria-label="返回目录页"`，`href="/"`，`arrow_back`）指向 `/`；未知根/无根错误页不渲染 `roots-back`，仍以 `/` 为首页。页面/骨架 `body` 带 `data-root-name`、`data-root-prefix`、`data-root-home`、`data-multi-root`、`data-nav-api`，`PagePayload` 带同名字段 `rootName/rootPrefix/rootHome/multiRoot/navApi`（不再有 `homeHref`/`data-home-href`）；`data-current-path`、`rel` 仍是根内相对路径。未知根/无根错误页不挂 `nav` 岛、不渲染 `nav-panel` 与根面包屑，仍保留顶栏外观按钮与 `/` 首页。

**Markdown 与缓存。** 在线多根用 `render_markdown_mounted` 把根相对 `/x` 与相对链接（含 `/`）映射到当前根 `/<encoded-name>/...`；原始 HTML/XHTML 不重写（保留绝对 `/x` 按 origin 解析的边界）。渲染缓存键是 `(根名, 物理路径)`：同一物理目录挂到两个根时各自页面链接前缀正确，互不串缓存。

**token 与归档授权隔离。** folder zip 与 offline 包的一次性 token 绑定根名 + 根内 `rel`：根 A 生成的 token 在根 B 同 `rel` 使用返回 410「下载链接已失效，请重新点击下载」且不消耗；原根使用后 200 并一次性失效。归档解锁授权按根隔离：同一 Cookie 会话在根 A 解锁同一物理归档后，根 B 同一路径仍显示密码弹窗、不泄漏条目；Referer 校验先按当前根前缀剥离再与 `archive_rel` 比较（根 B 的 Referer 不能为根 A 复用授权）。`/<name>/_archive` JSON `redirect`、原生表单 303 `Location`、`data-archive-endpoint`、`data-archive-cancel` 都带根前缀，`data-archive-path` 仍是根内相对路径；根级加密归档取消到 `/<name>/`，嵌套归档取消到 `/<name>/<parent>/`。加密密码只经 POST 体，Cookie 只存不透明会话。

**页面 API（`X-Mirador-Page`）。** `/` 返回 `{kind:"document", status:200}` 并设置 `mirador_shell_bypass=<hash>; Path=/; HttpOnly; SameSite=Lax; Max-Age=30`；带该 Cookie 且满足严格顶层文档导航头（`Sec-Fetch-Site` 存在、`Sec-Fetch-Mode: navigate`、`Sec-Fetch-Dest: document`，且无 `Sec-Purpose`/`Purpose` 的 prefetch/prerender）再次访问 `/` 返回选择页 HTML 并清除 Cookie（`Max-Age=0`）；根内点击「返回目录页」`/` 即走此 document bypass。缺少 `Sec-Fetch-Dest`、iframe/frame/object/embed 目标或 prefetch/prerender 提示的请求直出且不消耗 bypass Cookie（不进壳、不清 Cookie）。根页面返回 `{kind:"page", ...payload}`，`rootName`、`rootPrefix`、`rootHome`、`multiRoot`、`navApi` 与 `rel`/`currentPath` 符合上述规则（payload 无 `homeHref`；根首页走正常 SPA 路由）；`/<name>` 缺斜杠返回 `{kind:"redirect", status:301, location:"/<encoded-name>/..."}`。根内 404 仍是带根导航的 `page`，首页/fallback 为 `/<encoded-name>/` 且保留 `roots-back`/主页；未知根 404 是无根导航的 `page`（`rootName:""`、`rootPrefix:"/"`、`multiRoot:false`、`islands` 不含 `nav`、`body` 无 `nav-panel`；首页 `/`，无 `roots-back`）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 选择页 | 多根 `GET /` | 200 HTML；`<title>选择目录 · mirador</title>`；`data-page="roots"`；无 topbar/nav-panel/`data-app-shell`；每根 `href="/<encoded>/"` 按声明顺序；引用 origin 级 `/_assets` | 单元 + 集成 |
| 选择页页面 API | `GET /` + `X-Mirador-Page` | `{kind:"document",status:200}`；`Set-Cookie: mirador_shell_bypass=<16hex>; Path=/; HttpOnly; SameSite=Lax; Max-Age=30` | 单元 + 集成 |
| bypass 回退 | `/` + 严格顶层导航头（site + mode=navigate + dest=document）+ 匹配 bypass Cookie | 200 选择页 HTML；`Set-Cookie` 清除（`Max-Age=0`） | 单元 + 集成 |
| 非顶层导航 | 缺 dest / dest=iframe / `Sec-Purpose: prefetch` / `Purpose: prerender` + 匹配 bypass Cookie | 直出（不进壳）；不清 Cookie（无 `Max-Age=0`） | 单元 + 集成 |
| 根 301 | `/文档`、`/文档?x=1&y=2`、`/space%20root` | 301；`Location` 补斜杠并重编码、保留 query | 单元 + 集成 |
| 根首页 | `/文档/` | 200 `data-page="dir"`；`data-root-name/prefix/home`、`data-multi-root="1"`、`data-nav-api="/文档/_nav"`（无 `data-home-href`）；`data-current-path=""`；根面包屑链接 `/文档/`；顶栏 `roots-back` 在 `brand` 前 | 单元 + 集成 |
| 根内页面 | `/文档/sub/`、`/文档/doc.md` | 200；`data-current-path` 为根内相对；行/文档链接带前缀；`rel` 同 | 单元 + 集成 |
| 目录 301 | `/文档/sub?x=1` | 301 `Location: /文档/sub/?x=1` | 单元 + 集成 |
| 根名编码/精确 | 中文、空格、`v1.2-a_b`、`Docs`/`docs`、`/DOCS/`、`/space+root` | 合法编码可达且前缀编码准确；大小写/不归一化精确匹配；不存在形式 404 | 单元 + 集成 |
| 根名保留/非法 | `RootName::parse` 对 `_assets`/`_format`/`_nav`/`_archive`/`_search`、`.`/`..`、空名、超 24 字、`/`/emoji | 分别 Reserved/DotSegment/Empty/TooLong/Forbidden/Unsupported；不能成为根 | 单元 |
| 未知根 | `/unknown/`、`/unknown/doc.md`、`/<name%20>/` | 404「页面不存在」；`data-root-name=""`、`data-root-prefix="/"`、`data-multi-root="0"`；无 `nav-panel`/无 `nav` 岛/无面包屑/无 `roots-back`；返回首页 `/` | 单元 + 集成 |
| 未知根页面 API | `/unknown/` + `X-Mirador-Page` | 404 `{kind:"page"}`；`rootName:""`、`rootPrefix:"/"`、`multiRoot:false`、`navApi:""`、`islands` 无 `nav`；`body` 无 `nav-panel` | 单元 |
| 根内错误页 | `/文档/missing`（及页面 API） | 404 带根导航/根面包屑上下文；`data-root-name` 与 `nav-panel data-root` 为根名；返回首页/fallback 为 `/文档/`；保留 `roots-back` 与主页 `/文档/` | 单元 + 集成 |
| 根内 `..` 越界 | `/文档/../设计/secret.txt`、`/文档/%2e%2e/...`、`/文档/sub/../../etc/passwd` | 403；不泄漏目标字节 | 单元 + 集成 |
| 顶层 `..` | `/../文档/secret.txt`、`/%2e%2e/%2e%2e/etc/passwd` | 404（未知首段，不回退任一根）；不泄漏 | 单元 + 集成 |
| 跨根/根外链接 | 根内指向另一根或根外目录的 symlink、根前缀兄弟目录链接 | 403；不泄漏字节 | 单元 + 集成（symlink 仅 Unix） |
| 根内 symlink | 根内文件/目录链接 | 200 并读取当前根内目标 | 单元 + 集成（Unix） |
| 编码分隔与非法 URL | `/文档%2Fdoc.md`、`/文档/%FF`、`/文档/sub%5Cchild.md`、`/文档/doc.md%00.png` | 前者等价 `/文档/doc.md`；其余 400「地址格式不正确」 | 单元 + 集成 |
| 文件尾斜杠 | `/文档/doc.md/` | 404 | 单元 |
| origin 端点多根 | `/_nav?__mirador=nav`、`/_archive?__mirador=archive`（GET/POST）、`/unknown/_nav`、`/unknown/_archive`；`/_search?__mirador=search&q=...` 与 `/unknown/_search?...` | 404（带无根错误页）；不回退默认根；`/_search` GET/HEAD 404 且无搜索流事件、POST 框架 405（与 origin `_nav` 一致） | 单元 + 集成 |
| 根作用域 nav | `/文档/_nav?__mirador=nav`、`&active=sub/child.md`、`&dir=sub` | 200 JSON；`root=="文档"`；节点 `href` 带 `/文档/`、`path` 相对；active 展开脊柱；lazy `dir` 根内相对；目录节点无 `href` | 单元 + 集成 |
| 根作用域 search | `/文档/_search?__mirador=search&q=...`；根含真实 `_search` 文件/目录 | 200 `application/x-ndjson; charset=utf-8` 单条流，只搜当前根、`href` 带 `/文档/` 前缀；无/错 marker 与尾斜杠按普通文件/目录；正确 marker 端点优先 | 单元 + 集成 |
| nav 非法 `dir` | `/文档/_nav?__mirador=nav&dir=..`、`dir=../other`、`dir=/etc` | 404「目录不存在」；不泄漏 | 单元 + 集成 |
| 根作用域 archive | `/<name>/_archive?__mirador=archive` GET/POST | GET 405 文本；POST 解锁 JSON/303；无/错 marker 委托普通文件 | 单元 + 集成 |
| 真实文件优先 | 根含真实 `_nav`/`_search`/`_archive` 文件 | 无/错 marker 返回真实文件；正确 marker 命中端点（nav JSON / search NDJSON 流 / archive 405/400） | 单元 + 集成 |
| 真实目录优先 | 根含真实 `_nav/`、`_archive/` 目录 | 无 marker 301 到目录并列出；`/…/_nav/`、`/…/_archive/` 忽略 marker 列目录；`/…/_nav?marker` 仍命中 nav 端点 | 单元 + 集成 |
| origin 资产 | `/_assets/app.css?__mirador=asset`、根内 `/<name>/_assets/...` | 前者 200 CSS + immutable；后者普通路径 404；根页/选择页引用 `/_assets` 无前缀 | 单元 + 集成 |
| origin 格式化 | `/_format?__mirador=format` GET / POST 坏 JSON；`/<name>/_format?__mirador=format` | 405 文本 / 400「请求格式不正确」；根内是普通文件路径（真实文件可返回/404） | 单元 + 集成 |
| 页面 API 根 payload | `/文档/`、`/文档/sub/`、`/文档/doc.md` + `X-Mirador-Page` | `kind:"page"`；`rootName/rootPrefix/rootHome/multiRoot/navApi` 正确且无 `homeHref`；`rel/currentPath` 相对；`body` 链接带前缀 | 单元 + 集成 |
| 页面 API 重定向 | `/文档`、`/文档?x=1` + `X-Mirador-Page` | `{kind:"redirect",status:301,location:"/文档/..."}` | 单元 + 集成 |
| 缓存隔离 | 同一物理目录挂 `文档` 与 `副本`；各自请求 `doc.md`/`README.md` | 各自 HTML 链接前缀为当前根；交替请求不串；原始 HTML 不重写 | 单元 + 集成 |
| Markdown 映射 | `[root](/doc.md)`、`[rel](sub/child.md)`、`[home](/)`、图片 `![]()`；原始 `<img src>`/`<script>` | 前四者映射 `/<root>/...`；原始 HTML 原样保留、脚本无 nonce 且不执行改写 <!-- repowise-drift-ignore --> | 单元 + 集成 |
| folder zip token | 根 A `?download=zip&prepare=1` → token；根 B 同 `rel` 使用 → 根 A 使用 → 复用 | B 410 且不消耗；A 200 `application/zip`；复用 410 | 单元 + 集成 |
| offline token | 根 A `?__mirador=offline&prepare=1` → token；根 B 同 `rel` → 根 A → 复用 | B 410；A 200 `application/zip`；复用 410 | 单元 + 集成 |
| 归档授权隔离 | 同一物理 `encrypted.zip` 挂根 A/B；A 解锁 → A 目录/条目可读 → B 同路径 | A `status:"ready"`/列出条目/Referer 读取；B 仍弹窗且无条目/正文；A Cookie 可复用 | 单元 + 集成 |
| 归档 Referer | A 归档内请求带 B 归档 Referer；带 A 归档 Referer | B Referer 不匹配当前根前缀 → 重新询问；A Referer → 读取成功 | 单元 + 集成 |
| 归档端点/取消/重定向 | `data-archive-endpoint`、`data-archive-cancel`、`data-archive-path`、JSON `redirect`、表单 303 | endpoint `/A/_archive?__mirador=archive`；根级 cancel `/A/`、嵌套 `sub/encrypted.zip/` cancel `/A/sub/`、path 根内相对；redirect/303 `/A/encrypted.zip/` | 单元 + 集成 |
| 归档跨根 endpoint | `POST /A/_archive` 带 B 的路径；`POST /_archive` 或 `/unknown/_archive` | 根内路径仍按当前根解析；origin/未知根 404 且不设 Cookie | 单元 + 集成 |
| 错误密码 | A 解锁 JSON 密码错误 | 401 `{status:"error",title:"密码不正确"}`；不设 Cookie、不泄漏条目/正文 | 单元 + 集成 |
| 单根回归 | 单根 `default`/命名根：`/`、`/_nav`、`/_archive`、`/文档/` | `/` 是目录页（非选择页）；前缀 `/`、`multi-root=0`、`nav-api="/_nav"`；origin `/_nav` 可用；`/<根名>/` 是普通根内 404；链接无前缀 | 单元 + 集成 |
| 根显示名 | 单根 `default` → 目录 basename；单根命名/多根 → 根名（多根 `default` 显示 `default`） | `data-root-name`、`nav-panel data-root`、nav `root`、面包屑根名一致 | 单元 |

## 验证映射

- 夹具：[`tests/fixtures/security/boundary/SEC-10/README.md`](../../../../tests/fixtures/security/boundary/SEC-10/README.md)（`doc.md`、`sub/child.md`、`secret.txt`、`pic.png`；多根、共享物理目录、跨根/根外 symlink、加密归档与真实 `_nav`/`_archive` 文件/目录在临时目录动态生成）。
- 单元测试：`tests/unit_security.rs::boundary::sec_10_multi_root_boundary`（夹具与请求 helper 拆在同目录 `_sec_10_support.rs` 以保持测试文件 ≤1500 行），通过 `AppState::with_roots(RootSet::from_entries(..), 0)` + `app(state)` 的 in-process 请求覆盖入口/301/根名编码与保留名、跨根/越界边界、根作用域端点与真实文件/目录优先级、页面 API、缓存隔离、token 根绑定、归档授权根隔离与单根回归。
- 集成测试：[`tests/integration/security/boundary.mjs`](../../../../tests/integration/security/boundary.mjs) 的 `SEC-10`（真实二进制 + 原始 HTTP），覆盖选择页/301/编码根名/未知根、`X-Mirador-Page`、越界与 symlink、origin vs 根作用域端点/真实路径、缓存隔离、zip/offline token 跨根失效、归档解锁授权隔离与单根回归。
- 实现入口：[`src/core/roots.rs`](../../../../src/core/roots.rs)（`RootName`/`RootSet`/显示名规则）、[`src/http/url.rs`](../../../../src/http/url.rs)（`UrlSpace`、`resolve_route`）、[`src/http/routing.rs`](../../../../src/http/routing.rs)（`handle`、`X-Mirador-Page`、`resolve_scoped_target`、`serve_root_target`）、[`src/http/root_page.rs`](../../../../src/http/root_page.rs)（选择页）、[`src/http/nav.rs`](../../../../src/http/nav.rs)（根作用域导航与 marker）、[`src/http/archive_unlock.rs`](../../../../src/http/archive_unlock.rs)（根作用域解锁/授权/Referer）、[`src/http/dirzip.rs`](../../../../src/http/dirzip.rs)（token 根绑定）、[`src/http/content.rs`](../../../../src/http/content.rs)（离线包 token 与 Markdown 挂载渲染）、[`src/http/page/mod.rs`](../../../../src/http/page/mod.rs) 与 [`src/http/app_shell.rs`](../../../../src/http/app_shell.rs)（页面上下文）。

## 行为边界

- 根名白名单不支持 emoji 与组合字符；长度按 Unicode 标量值计。URL 根段按字节百分号编码，根名精确比较不归一化（`é` 与 NFD 形式不视为同名；含组合字符的 NFD 名称本身会被白名单拒绝）。
- `/A%2Fdoc.md` 在单次解码后等价于 `/A/doc.md`：根段与 `rel` 的分隔来自解码后的 `/`，不是独立通道；`/A%2F..%2FB/secret.txt` 因此得到根内 `..` 403，不会读取根 B。
- 多根顶层 `..`（如 `/../A/secret.txt`）是未知根 404，不是单根的 403；根内越界才是 403。这是「多根不回退任一根」的结果。
- 跨根/越界 symlink 只有 Unix 可稳定创建与测试；Windows 不跑功能集成套件，单元该分支用 `cfg(unix)` 保护。单元中的 symlink 读取拒绝走当前根 canonicalize 夹紧，不依赖平台路径大小写。
- 归档解锁隔离只按根名作用域：两个根名共享同一物理目录时授权仍彼此独立；同一根内同一物理归档的嵌套路径共享该根的授权（符合 ARC-05）。Referer 只用于会话复用/刷新判定，Cookie 会话与密码校验才是安全边界。
- 一次性 token 的根绑定按根名与根内 `rel` 精确匹配；跨根/跨 `rel` 的不匹配请求不消耗 token（不会让合法下载失效），匹配使用后立即删除；过期与容量淘汰以 `ZIP_TOKEN_TTL`/`MAX_ZIP_TOKENS` 为准（见 BRW-05/EXP-05）。
- `/_assets/<name>` 只对白名单资产名注册内部路由；根内同名文件（`/<name>/_assets/...`）是普通路径，不提供嵌入资产。`/_format` 同样只在 origin 级；`/<name>/_format` 上的 `__mirador=format` 被忽略。
- 多根 origin `/_search` 与 origin `/_nav` 一样注册为 `get(...)`：GET/HEAD 未命中标记时回退普通文件/未知根 404；非 GET/HEAD 由 axum MethodRouter 直接返回 405 空 body（不是未知根 HTML 错误页）。搜索流式事件/无自动停/编码细节见 BRW-10。
- 选择页当前由 UI-13 负责最终视觉/响应式/tooltip；本规范只固定独立文档、标题、`data-page="roots"`、根链接集合与顺序、按需 origin 资产等稳定事实，不对卡片内部样式或额外 data 属性做断言。
- 客户端壳（`applyPage` 根上下文更新、`fallbackPayload` 去前缀、`nav.tsx` 端点与展开命名空间、点击主页整页导航）由 BRW-09 的浏览器场景与 UI-12/UI-13 覆盖；本规范以服务端 HTTP 契约为主。
- 真实 Windows 盘符单字母歧义（`a:/abs` 按盘符路径解析）属于 CLI 取值规则（RUN-11），不在本功能点的路由测试中伪造真实盘符。
