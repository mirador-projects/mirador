---
id: ARC-06
fixture: tests/fixtures/archives/browse/ARC-06
unit: tests/unit_archives.rs::browse::arc_06_preview_nav_folder_zip
integration: tests/integration/archives/browse.mjs
---

# ARC-06 压缩包内预览、导航/搜索边界与文件夹打包

## 行为

**归档内预览**：归档条目沿用真实文件的预览管线。Markdown 默认直接渲染为文档页并重写相对图片/链接到虚拟前缀，`?raw=1` 为源码页，`?view=1` 仍渲染，`?download=1` 为附件；没有 Trust 拦截页或 open token。`--max-preview` 对归档条目生效，超限 Markdown 变为轻量源码页（`data-source-lite="1"`）而非强制下载，显式 `?download=1` 仍是附件。HTML/XHTML/XHT 统一在主 origin 返回原字节（XHTML 保持 `application/xhtml+xml`、无 CSP、无外壳/iFrame，脚本可在主 origin 运行），`?raw=1` 为带「预览」的同源源码页；没有第二 origin 或 302。EPUB 内 `OEBPS/chapter1.xhtml` 与 ZIP/tar 内 XHTML 同规则；`.mf` 仅源码页、无预览入口；文本/源码/JSON 走源码页；图片/音频/视频按真实 MIME 内联并带目录页媒体钩子（`data-media`）；未知二进制内联 `application/octet-stream`。`.epub` 不是阅读器、`.jar/.apk` 不执行（见 ARC-01）。

**导航与搜索边界**：搜索只遍历真实文件，不进入归档虚拟树；仅在归档内容中出现的查询返回 0 结果，真实同名内容只计一次。虚拟目录不是搜索 scope：`dir=<虚拟路径>` 触发 302 到去掉 `dir` 的全局搜索 URL（`cursor` 保留，查询保留），归档页面顶栏搜索无 `name="dir"` 输入，`search-open` 指向 `/search?__mirador=search`；真实目录保留隐藏 `dir` 输入。`/_nav?__mirador=nav` 只列出真实文件/目录：归档文件是 `type=file`、`file_kind=binary`、`loading_scene=extract` 的叶子（插件启用时），不包含归档内部条目、虚拟路径或虚拟目录；真实 `docs/a.md` 仍在导航。提示合并：归档目录页右上角一个 `details` 汇总跳过与深度提示；干净归档不渲染提示标记。

**目录页与空态**：归档根/虚拟目录/嵌套目录复用真实目录页：五列行、面包屑逐层（`/`、`/a.zip/`、`/a.zip/inner.zip/`、…）、目录行 `data-loading-scene="extract"`、归档头显示压缩包大小、条目数、下载压缩包（`/a.zip?download=1`）；空虚拟目录（`folders.zip/empty/`）复用方向 A 空态：`data-empty-state="deep"`、标题“此目录为空”、主操作“返回上一级”指向虚拟父目录（`data-loading-scene="extract"`）、次操作“返回首页”`/`、不出现归档专属额外按钮或 `data-empty-root`；空态的父级/首页操作与面包屑一起给出完整虚拟路径。

**文件夹打包**：归档根、虚拟目录与嵌套目录支持 `?download=zip`：
- 归档根 `/folders.zip/?download=zip` 生成 `folders.zip.zip`，ZIP 前缀为归档路径段 `folders.zip/`；虚拟目录 `/folders.zip/docs/?download=zip` 生成 `docs.zip`，前缀 `docs/`；嵌套目录 `/nested.zip/inner.zip/docs/?download=zip` 同样以 `docs/` 为前缀；空目录只含 `empty/` 条目。
- 打包内容来自解压缓存子树，不是真实根；与真实 `/docs/` 同名时不会混入真实文件（如 `real-only.md`）。虚拟目录列表会过滤隐藏目录，但缓存子树打包会包含隐藏目录/文件（`.hidden/`、`.env`）；普通文件/目录、空目录都进入 ZIP。
- 缓存中的软链接（含目录软链接与越界链接）被 `WalkDir`（`follow_links(false)`）跳过；根内物化后的硬链接是普通文件，会进入 ZIP。打包始终可用，没有 trusted/safe 门禁。
- `prepare=1` 先构建临时 ZIP 并返回 `{name, token}`（`GET`；`HEAD` 405）；`token` 一次性、绑定规范化后的虚拟目录 rel；不匹配的目录返回 410“下载链接已失效，请重新点击下载”且不消耗 token；正确目录首次下载后再次使用 410。`prepare=1` 优先于 `token`（同时存在时重新准备）。token 池与离线包共享，最多 8 个，超出淘汰最旧；受 `--folder-zip-max-bytes` 单条与总量上限约束。
- 超过 `--folder-zip-max-bytes`：直接下载 413 HTML“文件夹过大，无法打包下载”；`prepare=1` 413 JSON `{error:"文件夹过大，无法打包下载"}`；真实目录同样受限。虚拟路径越界（`..`/编码 `..`）在进入打包前 400“压缩包路径不正确”。
- 目录页文件夹行的打包按钮（`href="...?download=zip"`、`data-zip="1"`、`aria-label="打包下载 <目录>"`）始终出现，真实目录与归档虚拟目录同样可用。Chrome 中点击文件夹行会走共享 dirzip 岛：prepare 请求 → 一次性 token → 真实下载（`sub.zip`），完成后 loading 覆盖层移除。

**导出与离线**：归档内 Markdown 的 `?__mirador=export` 返回渲染后的文档页（非 Markdown 404）。`?__mirador=offline` 沿用 EXP-05 的入口、门禁与 token 语义：无 `prepare=1` 返回 400 JSON“缺少 prepare 参数”；`prepare=1` 以归档最内层解压树为 root、入口相对该解压树路径构建离线包，返回 `{token, name:"a.zip", size, files}`，`files` 等于 ZIP 实际条目数；ZIP 含入口 `index.html`（正文与包内相对链接/图片）、入口可达的文档与资源（如 `sample.zip/docs/a.md` 的 `docs/pic.png`；嵌套 `nested.zip/inner.zip/docs/a.md` 的 `docs/pic.png`、`docs/sub/b.md.html`）以及 `_mirador/offline.css`、`_mirador/highlight.min.js`，不混入真实 root（`docs/real-only.md`）或未引用条目。`rel` 仍为虚拟路径、下载名仍取虚拟 rel 词干（`a.zip`），token 绑定虚拟 `rel`、一次性并与文件夹打包共享 8 条池。离线包始终跟随解压根内（含归档内链接文档）的引用，不读取解压根外；被跳过的绝对/越界链接不物化，不会进入包内。Export/Markdown 预览插件关闭或非 Markdown 条目仍 404；没有 trust/safe/open 门禁。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 归档 Markdown | `/sample.zip/docs/a.md`、`?raw=1`、`?download=1` | 渲染 `article`、图片重写、源码页、附件；下载含原 Markdown | 单元 + 集成 |
| `--max-preview` 对条目 | `--max-preview 20` 打开 `sample.zip/docs/a.md` | 200 无附件、轻量源码 `data-source-lite="1"`、无 `article`；显式 `?download=1` 仍附件；容器不受限 | 单元 + 集成 |
| 真实大条目预览（默认上限） | 临时生成 stored `large-entries.zip`：`docs/large.md` 约 330 KiB / 617 行（含 `第 300 条` 与 `LARGE_MD_END_MARKER`）、`docs/large.txt` 约 371 KiB / 601 行（`LARGE_TXT_END_MARKER`）；默认 `--max-preview` 为 20M | Markdown 200 `<article>` 且含结束标记；文本 200 `source-wrap source-chunked`、`data-chunk-lines="500"`、`data-source-lines="601"`、2 个 `source-chunk`、含结束标记；identity 下 `Content-Length`=响应字节数，响应大小介于源大小与其 3 倍之间 | 集成 |
| 真实大条目下载 | 上述 `large.md`/`large.txt` 的 `?download=1`、`large-entries.zip?download=1` | 200 附件；`Content-Length` 等于条目字节数；响应字节与生成 Buffer 逐字节一致；ZIP 容器下载字节一致 | 集成 |
| 真实大条目轻量源码 | `--max-preview 100K` 打开 `large.md`/`large.txt` | 均 `data-source-lite="1"`（Markdown 无 `<article>`），结束标记完整、内容未截断；`?download=1` 仍返回原字节 | 集成 |
| 真实大文件夹打包 413 | 临时生成 `large-folder/big.txt`（约 3 MiB）+ `large-folder/second.txt`（约 1 MiB）真实高熵文本（含结束标记，deflate 后 ZIP 约 2.6 MiB）；`--folder-zip-max-bytes 2M` | `?download=zip` 413 HTML“文件夹过大，无法打包下载”；`prepare=1` 413 JSON `{error:"文件夹过大，无法打包下载"}` | 集成 |
| 真实大文件夹打包 200 | 同一 `large-folder`；`--folder-zip-max-bytes 8M` | 200 `application/zip`、`large-folder.zip`、`Content-Length`=响应字节数、2M<ZIP<8M；条目含 `large-folder/`、`large-folder/big.txt`、`large-folder/second.txt`；两文件解压后大小/字节/结束标记与生成一致；仅 `large-folder/` 前缀 | 集成 |
| HTML/XHTML/EPUB 预览 | `page.html`、`xhtml.zip/page.xhtml/xht`、`sample.epub/...chapter1.xhtml` | 主 origin 原字节、XHTML MIME、无 CSP、无外壳/重定向；`?raw=1` 同源源码带预览；脚本在主 origin 运行 | 单元 + 集成 |
| `.mf` 与源码/文本 | `xhtml.zip/manifest.mf`、`types.zip/*.py|txt|json` | `.mf` 源码页无「预览」；其余源码页 | 单元 + 集成 |
| 媒体与未知二进制 | `types.zip/pic.png|clip.mp3|clip.mp4|blob.bin` | 真实 MIME 内联、无附件头；目录页 `data-media` 钩子；未知二进制 octet-stream | 单元 + 集成 |
| 同源 HTML 与 Markdown | `sample.zip/docs/page.html`、`xhtml.zip/page.xhtml`、EPUB xhtml、`sample.zip/docs/a.md`、嵌套 `nested.zip/inner.zip/docs/a.md` | HTML/XHTML 主 origin 原字节、无 CSP；Markdown 直接渲染，无 `仍要打开`/`?open=`；无第二 origin 引用 | 单元 + 集成 |
| 搜索不扫归档 | 查询仅存在于归档的 `Inner note`/`Deepest markdown`/隐藏目录内容 | 0 结果且不含归档路径；`Archive A` 只命中真实 `docs/a.md` 一次；`real-only-marker` 命中真实文件 | 单元 + 集成 |
| 虚拟 scope 回退 | `search?...&dir=sample.zip%2Fdocs`、嵌套 scope、带 cursor | 302 到去 `dir` 的规范 URL；`cursor` 保留；归档页无 `dir` 输入；真实 `/docs/` 保留 `dir` | 单元 + 集成 |
| 导航边界 | `/_nav?__mirador=nav` | 归档文件为 binary leaf + `loading_scene=extract`；无 `deep.zip`/`note.md`/`inside.md`/`manifest.mf`/`secret.md`/`classes.dex` 与 `.zip/` 路径；真实 docs 仍在 | 单元 + 集成 |
| 空虚拟目录 | `/folders.zip/empty/` | 共享方向 A 深空态；标题/描述/父级 `/folders.zip/`（extract）/首页；无归档专属按钮；Chrome 点击父级返回虚拟根 | 单元 + 集成 |
| 面包屑与提示 | 深层 `nested.zip/inner.zip/docs/sub/b.md`；`trusted-links.tar.gz/`（越界链接与特殊条目）；`sample.zip/` | 逐层 crumb；合并 1 条跳过提示、无 link hint；干净归档无 `data-archive-notices` | 单元 + 集成 |
| 归档根文件夹打包 | `/folders.zip/?download=zip` | 200 `folders.zip.zip`，前缀 `folders.zip/`；包含 `.hidden/secret.md`、`.env`、`empty/`、docs 全树 | 单元 + 集成 |
| 虚拟目录打包 | `/folders.zip/docs/?download=zip`、`docs/sub/`、`empty/`、嵌套 docs | `docs.zip`/`sub.zip`/`empty.zip`；仅缓存子树（无真实 `real-only.md`）；空目录仅前缀；所有条目带前缀 | 单元 + 集成 |
| 链接跳过 | `trusted-links.tar.gz/?download=zip`、`links.tar.gz/?download=zip` | 软链接/目录软链接不出现；物化硬链接 `hard-copy.md`/`link-hard` 作为普通文件出现 | 单元 + 集成 |
| prepare/token | `docs/?download=zip&prepare=1` | 200 `{name, token}`；错目录/真实目录/嵌套目录 410 且不消耗；正确目录 200 后 410；未知 token 410；`prepare=1&token` 重新准备 | 单元 + 集成 |
| 共享 token 池 | 离线包 token + 8 个文件夹打包 token | 8 条上限，最旧离线 token 被淘汰 410；窗口内最旧文件夹 token 仍可用 | 单元 |
| 打包上限/错误 | `--folder-zip-max-bytes 1`；越界虚拟路径；不存在目录 | 直接 413 HTML、prepare 413 JSON（真实目录同）；`..` 路径 400“压缩包路径不正确”；不存在目录 404“压缩包中没有这个条目” | 单元 + 集成 |
| 文件夹打包按钮 | 真实目录、归档虚拟目录与嵌套目录 | 始终有 `download=zip`/`data-zip`；路由始终可用；空目录无按钮但可手动打包 | 单元 + 集成 |
| 浏览器文件夹下载 | Chrome `/folders.zip/docs/` 点击 `a[data-zip]` | dirzip 岛挂载、真实 prepare/token、下载 `sub.zip`（含 `sub/b.md`），loading 覆盖层清理 | 集成 |
| export | 归档 Markdown `?__mirador=export`；HTML | 200 渲染页；HTML 404 | 单元 + 集成 |
| offline 归档入口 | `sample.zip/docs/a.md`（无/有 prepare、下载、复用） | 无 prepare 400 JSON；prepare 200 `{name:"a.zip", files:4}`；ZIP 含 `index.html`、`docs/pic.png`、`_mirador/*`；入口页含正文与 `src="docs/pic.png"`；真实 root/未引用条目不混入；token 一次性 410 | 单元 + 集成 |
| offline 嵌套归档 | `nested.zip/inner.zip/docs/a.md` | 最内层解压树为 root；files=5；ZIP 含 `index.html`、`docs/pic.png`、`docs/sub/b.md.html`、`_mirador/*`；入口链接/图片为包内相对路径 | 单元 + 集成 |
| offline 门禁 | Export/Markdown 插件关闭、非 Markdown | 404；没有 trust/safe/open 门禁；命令与 token 语义与 EXP-05 一致 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/archives/browse/ARC-06/README.md`](../../../../tests/fixtures/archives/browse/ARC-06/README.md)（`sample.zip`、`types.zip`、`xhtml.zip`、`sample.epub`、`folders.zip`（含 `.hidden`/`.env`/`empty`）、`nested.zip`、`trusted-links.tar.gz`、真实 `docs/` + `real-only.md`）；夹具保持小体积，真实大条目 ZIP 与真实大文件夹在集成运行时生成到临时 root。
- 单元测试：`tests/unit_archives.rs::browse::arc_06_preview_nav_folder_zip`，覆盖条目预览/轻量/媒体、同源 HTML 与 Markdown、搜索/导航、文件夹打包前缀/隐藏/子树/链接/token 共享池/上限/错误、空态/面包屑/提示、export 与 offline（归档入口/嵌套最内层树/门禁）。
- 集成测试：[`tests/integration/archives/browse.mjs`](../../../../tests/integration/archives/browse.mjs) 的 `ARC-06`，真实二进制验证预览、文件夹打包与 token、搜索/nav、export/offline（入口 HTML、引用资源、files、嵌套归档）、同源 HTML 与 Markdown、`--max-preview 20 --folder-zip-max-bytes 1`；Chrome 验证归档目录/文档导航、同源 HTML 脚本运行、真实点击文件夹打包下载与空态父级返回。另由 `_browse-large-fixtures.mjs` 在临时 root 生成真实大条目 ZIP（`large.md` ~330 KiB、`large.txt` ~371 KiB）与真实大文件夹（`big.txt` ~3 MiB、`second.txt` ~1 MiB），验证默认/100K 预览、完整结束标记、逐字节下载、`--folder-zip-max-bytes 2M` 413（HTML+JSON）与 `8M` 200 的 ZIP 内容。
- 实现入口：[`src/server/routing.rs`](../../../../src/server/routing.rs)（`handle_file`、`serve_by_kind`、`handle_special_queries`；HTML/XHTML 主 origin 原字节）；[`src/server/browse.rs`](../../../../src/server/browse.rs)（目录行、`dir_content_html`、`empty_state_html`、归档头/提示、归档文件离线入口）；[`src/server/browse/archive_offline.rs`](../../../../src/server/browse/archive_offline.rs)（`handle_offline`：归档门禁、最内层解压树 root 与入口相对路径）；[`src/server/dirzip.rs`](../../../../src/server/dirzip.rs)（`directory_zip`、`prepare_dir_zip`、`serve_dir_zip_token`、`build_dir_zip`、`folder_zip_name`、`normalize_dir_rel`）；[`src/server/content.rs`](../../../../src/server/content.rs)（`offline_package`/`offline_package_with_source`、HTML/XHTML 原字节与源码页）；[`src/offline.rs`](../../../../src/offline.rs)（`build_zip`/`collect_package_sources`/`write_package_zip`）；[`src/server/search.rs`](../../../../src/server/search.rs)（`search_scope_rel`、`page_search_dir`、`search_redirect`）；[`src/server/nav.rs`](../../../../src/server/nav.rs)（`nav_link_scene`、nav 树）；[`web/src/islands/dirzip.ts`](../../../../web/src/islands/dirzip.ts)（文件夹打包岛）。

- 归档离线入口若无法映射到最内层解压树（例如链接解析到解压树外的宿主路径），退回按真实 root 解析的原有行为，包内仅含 `_mirador/*` 共享资产；正常归档条目（含嵌套归档）按最内层解压树构建，不混入真实 root 或未引用条目。
- 归档离线包始终跟随解压根内的链接文档，不读取解压根外；被跳过的绝对/越界链接在提取阶段就不存在，因此不会进入包内。链接文档保留的解压树相对路径与虚拟 URL 不同，下载后的跳转由包内重写保证。
- 文件夹打包会跳过所有软链接（包括目录软链接与越界链接），因此归档中 `docs/sub-link` 等不会被打包；根内硬链接是普通文件，会作为普通文件包含（`hard-copy.md`/`link-hard`）。
- token 池是共享的 8 条上限（离线包与文件夹打包），`prepare=1` 优先于 `token`；token TTL 600 秒未在自动化中等待（只验证一次性/绑定/共享池淘汰）。跨目录尝试不消耗 token；错误拼写/不存在目录在进入 token 逻辑前走 404/400。
- 打包大小上限 `--folder-zip-max-bytes` 同时约束单 token 与池内总量；`--folder-zip-max-bytes 0` 在启动时被 limits 校验拒绝（属 limits/runtime 类；ARC-03 的 0 值拒绝表未重复列出该参数）。
- 空虚拟目录没有文件夹打包行（无目录行），但仍可手动请求 `?download=zip` 得到只含 `empty/` 的 ZIP；空态只提供父级/首页操作，不出现“回压缩包根”按钮。
- **真实大用例的数据与阈值**：夹具本身仍为小样例（`sample.zip`、`folders.zip` 等）；真实 ~330 KiB/`~371 KiB` 条目与 ~4 MiB 文件夹只在集成运行时写入临时 root，不提交仓库。`--folder-zip-max-bytes` 约束的是**打包生成的 ZIP 字节数**：`large-folder` 的文本为真实确定性高熵文本（非空行/伪造头），deflate 后 ZIP 实测约 2.6 MiB，因此 2M 上限返回 413、8M 上限返回 200；既有 `--max-preview 20 --folder-zip-max-bytes 1` 小夹具边界用例保留。真实大条目与文件夹内容均含结束标记。
- **大响应的 `Content-Length`**：大响应经服务端透明 HTTP 压缩时会省略 `Content-Length`；集成用 `Accept-Encoding: identity` 断言页面/下载/ZIP 的精确 `Content-Length` 与响应字节数，并断言响应大小合理（预览页介于源大小与其 3 倍之间，下载与源字节完全一致）。
- 搜索排除归档内容是因为搜索遍历真实根目录（归档文件本身不是正文候选）；归档文件仍作为文件名命中（例如搜索 `sample` 可命中归档文件名），但不会解析归档内部。搜索 `dir` 虚拟 scope 的 302 是全局回退，不做“归档内搜索”。
- 导航只列真实文件；归档节点在插件启用时带 `extract` 场景，插件关闭时没有（插件关闭由 ARC-01 集成断言）；归档内容和根内链接不再被 Trust 拦截。
- 本功能点不重复覆盖加密归档内预览（ARC-05）、链接边界计数（ARC-04）与错误分类（ARC-03）；浏览器测试只断言 dirzip 真实 prepare/token/下载与空态导航，不断言 loading 卡片动画/取消/Escape 细节（共享 dirzip/UI 功能点覆盖）。
