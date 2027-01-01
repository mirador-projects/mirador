---
id: BRW-09
fixture: tests/fixtures/browse/directory/BRW-09
unit: tests/unit_browse.rs::directory::brw_09_multi_root_links
integration: tests/integration/browse/directory.mjs
---

# BRW-09 多根 URL 前缀、面包屑与导航

## 行为

**URL 空间。** 所有根内页面链接、行操作与重定向由 `UrlSpace` 生成：单根前缀 `/`，多根 `/<encoded-name>/`（根名逐字节百分号编码，中文/空格编码，字母/数字/`-_.` 原样）。根内相对路径（`data-current-path`、`rel`、nav 的 `path/active/dir`、`data-archive-path`）保持根内相对；外部 URL 是前缀 + 编码后的根内路径。**根内“首页”统一是当前根首页 `root_home()`**：单根 `/`，多根 `/<encoded-name>/`；顶栏主页、根面包屑根名、错误页返回首页/返回上一页 fallback、空态返回首页、客户端兜底错误页都指向它。`/` 只作多根根选择页入口：根内页面仅在顶栏最左的「返回目录页」按钮指向 `/`，无当前根的站点级页面（未知根 404 等）仍以 `/` 为首页。

**页面上下文与顶栏。** 页面与骨架 `body` 输出 `data-root-name`、`data-root-prefix`、`data-root-home`、`data-multi-root`、`data-nav-api`；`PagePayload` 输出同名字段 `rootName/rootPrefix/rootHome/multiRoot/navApi`（不再有重复的 `homeHref`/`data-home-href`）。`data-root-name`（及 `nav-panel data-root`、nav `root`、面包屑根名文本）按显示名规则：单根 `default` 显示目录 basename；单根命名与多根显示根名（多根名为 `default` 的根显示 `default`）。多根根内页面的顶栏顺序为「返回目录页」(`#roots-back`，`<a href="/">`、`aria-label="返回目录页"`、`data-tip="返回目录页"`，`arrow_back` 图标) → 主页（`class="icon-btn brand"`、`aria-label="返回首页"`，`href=root_home`）→ 全站导航 → 居中标题 → 右侧动作；单根与无当前根的站点级页面不渲染 `roots-back`，主页仍为 `/`（多根选择页/单根根目录）。

**目录行与操作。** 目录行：名称链接 `<prefix><rel>/`，打包下载 `<prefix><rel>/?download=zip`（`data-zip="1"`）；文件行：名称链接 `<prefix><rel>`，HTML 行额外提供 `<prefix><rel>?raw=1`，下载 `<prefix><rel>?download=1`，媒体行 `data-media-src="<prefix><rel>"`、`data-media`/`data-media-name` 不变。归档虚拟目录复用同样行与操作，归档行/下载带前缀。目录/文件尾斜杠、MIME、排序与行布局规则见 BRW-01/02/06，不因多根改变。

**面包屑。** `page_crumbs` 始终以根显示名链接当前根首页（单根 `/`、多根 `/<prefix>/`；多根根目录页上也是指向自身根首页的链接，与单根一致）；祖先段输出 `<prefix><ancestor>/`，当前段是 `<span class="current">` 文本（当前目录/文件非链接）；归档虚拟祖先（`<prefix>bundle.zip/`、`<prefix>bundle.zip/docs/`）同样带前缀。根内错误页保留根导航/chrome 但不渲染面包屑 tail；未知根错误页不渲染根导航与面包屑。

**空态。** 多根根内空态恢复单根规则（不再是“站点首页/选择页”口径）；四态仍由结构判断（根内相对路径是否为空、父级是否根首页、是否有 filtered 计数）：根首页空态为 `root`（`data-empty-root="1"`，无父级/首页动作）；浅层空目录（`/<root>/empty/`）为 `shallow`，仅有父级动作指向根首页 `/<root>/`（不显示「返回首页」）；深层空目录为 `deep`，父级指向 `/<root>/<parent>/` + 「返回首页」指向根首页 `/<root>/`（父级在前且为 primary）；归档虚拟空目录复用同一逻辑：深层 `bundle.zip/empty/` 的父级为 `/<root>/bundle.zip/`（`data-loading-scene="extract"`）+ 返回首页 `/<root>/`（`generic`）；空归档根 `void.zip/` 为浅层，仅有父级 `/<root>/`（`generic`，与单根浅层归档一致）。单根空态保持：浅层仅父级 `/`、深层 `/parent/` + `/`、空根无动作。

**导航。** 多根端点 `/<name>/_nav?__mirador=nav`（单根保持 `/_nav`）：`root` 为根显示名，节点 `href` 带 `<prefix>`，`path`/`active`/`dir` 根内相对；目录节点无 `href`、不展开链接目录；根名在面板中是非链接 `.nav-root`；`partial` 与懒加载语义同 BRW-07。客户端从 `body[data-nav-api]` 取端点（单根 `/_nav`），根负载带 `active=<根内相对路径>`，懒加载带 `dir=<根内相对目录>`；展开集为当前文档级会话状态（模块级保存，应用壳客户端换页后保持；默认全部收起、不自动展开当前路径祖先；不读写 `localStorage`，旧 `mirador-nav-expanded` 键忽略；整页刷新后全部收起）。根加载失败/重试、hover 预热、触摸、空目录、partial 提示与媒体点击沿用 BRW-08；导航媒体节点 `href` 带前缀。

**Markdown 与缓存。** 在线多根用 `render_markdown_mounted` 把根相对 `/x` 与相对链接（含 `/`、`../`）映射到当前根 `/<prefix><root-relative>`；单根与离线包/单文件包保持原有根相对（`/x`）输出。原始 HTML/XHTML 不重写（如 `<img src="pic.png">`、绝对 `<a href="/x">` 保持原样）。渲染缓存键为 (根名, 物理路径)：同一物理目录挂到两个根时各自页面链接前缀正确，交替请求不串缓存。文档/源码页的下载、源码、离线导出动作链接同样由 `UrlSpace` 生成带前缀 URL（`doc.md?download=1`、`doc.md?raw=1`、`?__mirador=offline`、`?__mirador=export`）。

**归档与客户端。** 归档目录页的“下载压缩包”链接为 `<prefix><archive>?download=1`；加密归档提示的 `data-archive-endpoint`/表单 `action` 为 `<prefix>_archive?__mirador=archive`，`data-archive-cancel` 根级为 `<prefix>`、嵌套为 `<prefix><parent>/`，`data-archive-path` 为根内相对；解锁 JSON `redirect` 与原生表单 303 `Location` 带前缀（详见 SEC-10/ARC-05）。客户端壳：`applyPage` 更新 `body` 的根数据属性（含 `data-root-prefix`、`data-root-home`，不再写 `data-home-href`），`fallbackPayload` 按当前 `rootPrefix` 去掉路径前缀并用 `rootHome` 生成兜底错误页的「返回上一页」fallback 与「返回首页」；点击根内链接（含顶栏主页/面包屑根名/空态/根内错误页首页）走带前缀 URL 的客户端路由；只有点击「返回目录页」`/` 时 `X-Mirador-Page` 返回 `{kind:"document"}` → 客户端整页进入选择页（单根无此按钮，`/` 仍是根目录）。根内错误页仍挂 `nav` 并保留根显示名、根首页链接、`roots-back` 与主页；未知根/无根错误页不挂 `nav`、无 `nav-panel`/`nav-toggle`/面包屑/`roots-back`，首页仍 `/`。

**单根回归。** 单根（`default` 或命名）保持历史 URL：`/` 是目录页不是选择页，行/文档/归档/nav/空态/主页/错误页链接无前缀，`data-root-prefix="/"`、`data-root-home="/"`、`data-multi-root="0"`、`data-nav-api="/_nav"`，`/_nav` 与 `/_archive` 在 origin 级可用，`/<根名>/...` 只是根内普通路径（不解析根名、无根前缀路由）；顶栏不渲染 `roots-back`；导航展开状态同样为文档级会话状态，不读写 `localStorage`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 目录行链接 | 多根 `/文档/` 含目录/文件/媒体 | 目录 `<prefix>sub/`、zip `<prefix>sub/?download=zip`；文件 `<prefix>doc.md`、`?download=1`；媒体 `data-media-src="<prefix>pic.png"` | 单元 + 集成 |
| HTML 源码行 | 含 `page.html` 的多根目录 | 行内有 `?raw=1` 且带前缀；单根无前缀 | 单元 + 集成 |
| 行操作无遗漏 | 多根所有行 | 不存在未加前缀的行 `href` / `data-media-src`；无重复前缀 | 单元 + 集成 |
| 页面上下文 | `/文档/`、`/文档/sub/`、`/文档/doc.md` | `data-root-name/prefix/home/multi-root/nav-api` 与 payload 同名字段；无 `homeHref`/`data-home-href`；`data-current-path` 根内相对 | 单元 + 集成 |
| 顶栏返回目录页/主页 | 多根根目录页/嵌套页/根内错误页；单根；未知根 | 多根根内：`roots-back`（`href="/"`、`aria-label/data-tip="返回目录页"`、`arrow_back`）在 `brand`（`href=root_home`、`aria-label="返回首页"`）之前、再导航；单根与未知根无 `roots-back` | 单元 + 集成（浏览器） |
| 根显示名 | 单根 default/命名、多根 `default`/`文档` | default 单根=basename；其余=根名；`nav-panel data-root`、nav `root`、crumb 文本一致 | 单元 + 集成 |
| 根面包屑 | 多根 `/文档/`、嵌套页；单根 | 根名链接 `href="/文档/"`（单根 `/`）、text 文档/设计；多根根目录页也自链根首页；无 current；单根不变 | 单元 + 集成 |
| 祖先面包屑 | `/文档/sub/deep/leaf.md`、中文/空格 | 祖先 `/<prefix>sub/`、`/<prefix>sub/deep/`；当前 `leaf.md` 非链接；编码正确 | 单元 + 集成 |
| 归档面包屑 | `/文档/bundle.zip/docs/a.md` | 虚拟祖先 `/<prefix>bundle.zip/`、`/<prefix>bundle.zip/docs/`；当前 `a.md` 文本 | 单元 + 集成 |
| 错误页面包屑/首页 | 根内 404、客户端 404、未知根 404 | 根内无 crumbs 但保留根 nav/`roots-back`；`返回首页` 与 `返回上一页` fallback 指向 `/<prefix>/`；未知根无 nav/crumbs/`roots-back`，首页 `/` | 单元 + 集成 |
| 根首页空态 | 多根空根 `/emptyroot/` | `data-empty-state="root"`、`data-empty-root="1"`；无父级/首页动作；标题「根目录为空」 | 单元 + 集成 |
| 浅层空态 | 多根 `/文档/empty/` | `shallow`；仅父级 `href="/文档/"` primary（`generic`）；不显示返回首页；无 `data-empty-root` | 单元 + 集成 |
| 深层空态 | `/文档/parent/child-empty/`、中文/空格 | `deep`；父级 `/<prefix>parent/`（编码）；返回首页 `/<prefix>/`；父级在首页前 | 单元 + 集成 |
| 归档虚拟空态 | `/文档/bundle.zip/empty/`、`/文档/void.zip/` | 深层：父级 `/<prefix>bundle.zip/` scene extract + 返回首页 `/<prefix>/`（generic）；空归档根：浅层仅父级 `/<prefix>/`（scene generic，无返回首页） | 单元 + 集成 |
| 单根空态对照 | 单根 `/empty/`、`/parent/child-empty/`、空根 | 浅层仅父级 `/`（无首页）；深层 `/parent/` + `/`；空根 `root` | 单元 + 集成 |
| nav 端点/根名 | 多根 `/<root>/_nav?__mirador=nav` | `root` 为根显示名；节点 `href` 带前缀、`path` 相对；目录无 `href` | 单元 + 集成 |
| nav active/lazy | `&active=sub/deep/leaf.md`、`&dir=sub` | 脊柱按根内相对路径展开；lazy `dir` 根内相对、节点 `href` 带前缀 | 单元 + 集成 |
| nav origin 隔离 | 多根 `/_nav?__mirador=nav` | 404（不回退某根）；单根 `/_nav` 200 | 单元 + 集成 |
| nav 展开状态 | 多根浏览器展开目录 / 刷新 | 默认全收起；展开写入文档级内存会话、不写 `localStorage`；整页刷新后收起（SPA 换页保持展开与旧 key 忽略的浏览器断言由 BRW-08 单根场景覆盖） | 集成（浏览器；SPA/旧 key 见 BRW-08） |
| nav 客户端请求 | 多根页面打开/展开导航 | 所有 `/_nav` 请求使用 `/<prefix>_nav`；懒加载 `dir=` 根内相对 | 集成（浏览器） |
| nav 根名非链接 | 多根面板头 | `.nav-root` 为 span 文本根显示名；无链接 | 集成（浏览器） |
| Markdown 根相对 | `/文档/README.md` 的 `[x](/guide.md)`、`[home](/)` | `href="/文档/guide.md"`、`href="/文档/"`、图片 `src="/文档/media/pic.png"` | 单元 + 集成 |
| Markdown 相对 | `docs/intro.md` 的 `../README.md`、`/guide.md` | `href="/文档/README.md"`、`href="/文档/guide.md"` <!-- repowise-drift-ignore --> | 单元 + 集成 |
| 原始 HTML 边界 | 文档中 `<img src="media/pic.png">`、`<script>` | 原样保留、不被加上根前缀；脚本无 nonce 不改写 | 单元 + 集成 |
| 缓存隔离 | 同一物理目录挂 `文档`/`副本`，交替请求 `doc.md`/`README.md` | 各自 HTML 前缀为当前根，不串；再次请求仍正确 | 单元 + 集成 |
| 文档动作链接 | 多根文档/文本页 | 下载/源码/导出离线 URL 带前缀；单根无前缀 | 单元 |
| 归档下载/提示 | `/文档/bundle.zip/`、`/文档/encrypted.zip/`、`/文档/sub/encrypted.zip/` | 下载压缩包 `<prefix>bundle.zip?download=1`；提示 endpoint/cancel/path 按根前缀与根内相对路径 | 单元 + 集成 |
| 归档虚拟行 | `/文档/bundle.zip/`、`/文档/bundle.zip/docs/` | 行 href/下载/zip 均带前缀；面包屑带前缀 | 单元 + 集成 |
| 单根 URL 零变化 | 单根 default/命名 `/`、`/doc.md`、`/_nav`、`/empty/` | 所有链接无前缀；`data-root-prefix="/"`、`multi-root=0`、`nav-api="/_nav"`；`/<根名>/` 为普通根内路径；`n` 后不重复 | 单元 + 集成 |
| 浏览器行点击 | 多根从 `/` 进入根，点目录行 `sub` | URL 变为 `/<prefix>sub/`；`data-current-path="sub"`；`data-root-prefix` 保持；行与面包屑前缀正确 | 集成（浏览器） |
| 浏览器面包屑/主页 | 点多根面包屑根名；嵌套页点顶栏 brand；点 `roots-back` | 面包屑根名与 brand 回 `/<prefix>/` 根首页（SPA）；`roots-back` 经 document bypass 整页到 `/` 选择页（`data-page="roots"`、标题正确） | 集成（浏览器） |
| 浏览器空态链接 | 多根浅/深空态点父级、返回首页 | 浅层仅父级到 `/<prefix>/`；深层父级到 `/<prefix><parent>/`、返回首页到 `/<prefix>/`；均不离开当前根 | 集成（浏览器） |
| 浏览器归档浏览 | 多根 `bundle.zip` 目录/文件、加密提示取消 | 进入归档虚拟目录、文件，面包屑/行链接带前缀；加密取消指向 `/<prefix>/` 或 `/<prefix><parent>/` | 集成（浏览器） |
| 浏览器 README 链接 | 多根 `/文档/README.md` 点根相对/相对链接 | SPA 导航到 `/<prefix>guide.md` / `/<prefix>docs/intro.md`，`data-page="doc"`、`data-root-prefix` 保持 | 集成（浏览器） |
| 根内 404 回退 | 多根点不存在路径（客户端 fallback / 服务端） | 错误页 `data-error-page="1"`；`data-current-path` 为根内相对（不把前缀当 rel）；首页/fallback 为 `/<prefix>/`；brand 与 `roots-back` 保留 | 集成（浏览器/单元） |
| 选择页桥接 | 多根从 `/` 点根卡（稳定 `a[href="/<encoded>/"]`） | 整页进入 `/<prefix>/`（目录页）；不依赖卡片内部样式 | 集成（浏览器） |

## 验证映射

- 夹具：[`tests/fixtures/browse/directory/BRW-09/README.md`](../../../../tests/fixtures/browse/directory/BRW-09/README.md)（`README.md`、`guide.md`、`docs/…`、`sub/…`、`中文 目录/说明.md`、`plain.txt`、`page.html`、`media/pic.png`；空目录、归档、第二根与空根在临时目录动态生成）。
- 单元测试：`tests/unit_browse.rs::directory::brw_09_multi_root_links`，通过多根 `AppState::with_roots` 覆盖行/操作/媒体链接、面包屑、空态四态与单根对照、nav 端点/脊柱/懒加载、Markdown 映射与缓存隔离、归档下载/提示、显示名、错误页与单根 URL 零变化。
- 集成测试：[`tests/integration/browse/directory.mjs`](../../../../tests/integration/browse/directory.mjs) 的 `BRW-09`（真实二进制 + 真实 Chrome），HTTP 覆盖多根前缀/空态/归档/Markdown/单根回归，浏览器覆盖选择页进入、目录行点击、面包屑与 brand 回根首页、`roots-back` 整页进选择页、导航根名/展开状态/懒加载、空态链接、归档浏览与 README 链接；SPA 换页保持展开、旧 `mirador-nav-expanded` 键忽略与 24 条/token 等通用导航行为由 BRW-08/BRW-05 覆盖。
- 实现入口：[`src/server/url.rs`](../../../../src/server/url.rs)（`UrlSpace`、`RequestRoot`）、[`src/server/url.rs`](../../../../src/server/url.rs)（`encode_path`/`encode_segment`，mime.rs 旧实现已迁入）、[`src/server/browse/rows.rs`](../../../../src/server/browse/rows.rs)（行链接/媒体源）、[`src/server/browse.rs`](../../../../src/server/browse.rs)（空态父链、归档视图）、[`src/server/page.rs`](../../../../src/server/page.rs)（顶栏/面包屑/页面上下文/错误页）、[`src/server/nav.rs`](../../../../src/server/nav.rs)（根作用域导航）、[`src/server/content.rs`](../../../../src/server/content.rs)（文档动作、Markdown 挂载渲染、离线 token）、[`src/server/archive_unlock.rs`](../../../../src/server/archive_unlock.rs)（提示/取消/重定向）、[`src/render.rs`](../../../../src/render.rs)（`render_markdown_mounted`）、[`web/src/shell/app-shell.ts`](../../../../web/src/shell/app-shell.ts)（`applyPage`/`fallbackPayload`/根首页 SPA 与 `/` document 导航）、[`web/src/islands/nav.tsx`](../../../../web/src/islands/nav.tsx)（`data-nav-api`、文档级展开状态）、[`web/src/islands/dirrows.ts`](../../../../web/src/islands/dirrows.ts) 与 [`web/src/return-position.ts`](../../../../web/src/return-position.ts)（行点击/返回定位按完整 pathname 天然按根隔离）。

## 已知边界

- 多根根名与路径前缀在 HTML 属性中会做 HTML 转义（`&` 等）；根名白名单不允许 `&`、`#`、`/`，但根内文件名可含 `&`、`#`（URL 段编码 `#`，`&` 在属性中转义为 `&amp;`）。行 `href` 断言应按转义后的 HTML 读取。
- 原始 HTML/XHTML 中写的绝对 `/x`（含 `/`）链接不会重写为当前根前缀，因此原始 HTML 里的 `<a href="/">` 会打开 `/` 根选择页；只有 Markdown 链接（`[]()`/图片）与生成式 chrome 走 `UrlSpace`。相对原始 HTML（如 `src="pic.png"`）由浏览器按当前前缀 URL 解析，因此仍可访问，但这不是服务端重写。详见 MD-03/MD-04 与多根已知边界。
- 空态四态由结构决定，多根根内与单根规则一致：根首页无动作；浅层只有「返回上一级」(`<root>/`)；深层有父级 `/<root>/<parent>/` 与「返回首页」(`<root>/`)。`data-empty-state="root"` 只表示当前是根首页（多根 `/` 是选择页，不会是根首页；多根根首页 `/<root>/` 空态为 `root`）。
- 归档虚拟空归档（`void.zip/`）在根内是浅层：仅父级 `/<root>/`（`data-loading-scene="generic"`）；归档虚拟子空目录（`bundle.zip/empty/`）是深层：父级 `/<root>/bundle.zip/`（`extract`）+ 返回首页 `/<root>/`（`generic`）。
- 根内 `roots-back` 是唯一回 `/` 选择页的 chrome 入口（含根内错误页）；`brand`/面包屑/错误页/空态/客户端兜底错误页都回根首页。单根与无当前根页面不渲染 `roots-back`；多根选择页本身无顶栏。
- 单根 `default` 显示 basename 依赖根目录名；测试临时根目录名为 `root`，因此 `data-root-name="root"`。多根 `default` 显示 `default`。
- 浏览器场景只依赖稳定事实：选择页 `data-page="roots"`、标题、`a[href="/<encoded-root>/"]` 根链接；不依赖选择页卡片内部 class/样式或 tooltip 结构（UI-13 负责视觉/tooltip/响应式）。浏览器断言使用可观测等待（URL/`data-*`/岛挂载/文本出现），不使用固定 sleep 作为同步。
- 客户端 `fallbackPayload` 的根内 `currentPath` 只在客户端路由失败时出现，且依赖当前 `body.data-root-prefix`；其首页链接使用当前 `rootHome`（无当前根时 `/`）；刷新/直接打开错误 URL 走服务端整页错误页（`currentPath` 置空，无根面包屑）。
- 导航展开状态为客户端文档级会话状态（不持久化、不读写 `localStorage`）；服务端只负责根作用域端点、预载与懒加载数据。无 JS 降级已移除（见 BRW-08）。
- 归档解锁 Referer 的根前缀剥离同时解码 Referer path 与 `root_prefix`（SEC-10 修复）；编码根名（中文/空格）下的归档内链接点击已由 SEC-10/BRW-09 集成断言覆盖。
