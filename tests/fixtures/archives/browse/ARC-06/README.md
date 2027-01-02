# ARC-06 · 压缩包内预览、导航边界与文件夹打包

`root/` 可直接作为 `--root` 启动。仓库内夹具均为小体积样例；真实大条目 ZIP 与真实大文件夹在集成运行时生成到临时 root。夹具包含：

- `sample.zip`：`docs/a.md`（相对图片）、`docs/page.html` + `style.css`、`docs/pic.png`、`inner.zip`。
- `types.zip`：Markdown、文本、`.py` 源码、JSON、HTML/XHTML/XHT、`.mf`、PNG、MP3、MP4、未知二进制与子目录。
- `xhtml.zip`、`sample.epub`（`OEBPS/chapter1.xhtml`）、`nested.zip`（深层嵌套与文档/HTML/媒体/目录）、`trusted-links.tar.gz`（与 ARC-04 同名夹具一致，含根内相对/目录链接、包内硬链接、越界/绝对链接与特殊条目，用于文件夹打包链接跳过、预检物化链接列表与跳过提示）。
- `folders.zip`：`docs/a.md`、`docs/pic.png`、`docs/sub/b.md`、`empty/`、`root.txt`、`.hidden/secret.md`、`.hidden/inner.txt`、`.env`（虚拟目录列表默认全部显示，`.hidden` 目录与 `.env` 都是普通行；隐藏内容同样进入文件夹打包）。
- 真实目录 `docs/`（含 `real-only.md`，与 `folders.zip/docs` 同名，用于证明离线文件夹打包使用缓存子树而非真实目录）、`notes.md`、`plain.txt`。

## 覆盖内容

- 归档内 Markdown 渲染与相对图片/链接重写、`?raw=1` 源码、`?download=1`；HTML/XHTML/EPUB 内部 XHTML 在主 origin 原字节、无 CSP、无外壳/重定向、源码页有「预览」；`.mf` 只做源码页；媒体内联 MIME；未知二进制内联 octet-stream。
- `--max-preview` 对归档条目生效：超限 Markdown 退为轻量源码页（`data-source-lite="1"`），显式 `?download=1` 仍附件。
- 同源交付：归档 HTML/XHTML 不再有第二 origin 或 302，浏览器在主 origin 加载并运行脚本；Markdown 直接渲染，没有 `仍要打开`/`?open=` 拦截页；`?raw=1` 为同源源码页。
- 导航边界：`/_nav` 只列出真实归档文件（`file_kind=binary`、`loading_scene=extract`），不含归档内部条目或虚拟路径。
- 文件夹打包与预检：归档根/虚拟目录/嵌套目录/空目录的 `?download=zip` 前缀与响应头；`.hidden` 与 `.env` 进入打包；真实同名目录不混入；准备/一次性 token 与跨目录 410；单文件 `?download=1`；打包按钮与路由始终可用（真实目录与归档目录一致）；`--folder-zip-max-bytes 1` 时直接 413 HTML、prepare 413 JSON、check 仍 200。`?download=zip&check=1` 对干净虚拟目录/归档根返回 `{"skipped":[]}`；对 `trusted-links.tar.gz` 只列缓存中物化软链接（`alias.md`、`docs/rel.md`、`docs/sub-link`），HEAD 405。
- 导出/离线：归档内 `?__mirador=export` 返回渲染后的 Markdown 页面（HTML 404）；`?__mirador=offline` 无 prepare 400 JSON；`prepare=1` 以归档最内层解压树为 root 打包，`sample.zip/docs/a.md` 生成 `a.zip`（files=4：`index.html`、`docs/pic.png`、`_mirador/*`），`nested.zip/inner.zip/docs/a.md` 生成 `a.zip`（files=5：`index.html`、`docs/pic.png`、`docs/sub/b.md.html`、`_mirador/*`）；入口页含正文与包内相对链接/图片，真实 `docs/real-only.md` 与未引用条目不混入；token 绑定虚拟 `rel`、一次性；始终跟随解压根内链接文档、不读根外，没有 trust/safe/open 门禁；非 Markdown 404（导出与 Markdown 渲染固定内置，无插件关闭分支）。
- 空态、面包屑与提示合并：`folders.zip/empty/` 复用共享的空目录方向 A；深层条目面包屑逐层；含越界链接的归档显示 1 条跳过提示（无 link hint），干净归档无提示标记。
- 浏览器：归档目录/文档导航与图片加载、归档 HTML 在主 origin 加载并运行脚本、真实点击文件夹行触发 dirzip check（干净虚拟目录不弹确认窗）→ prepare/token 并下载 `sub.zip`、空态父级返回。
- **真实大条目预览/下载（集成运行时生成，不提交）**：`_browse-06.mjs` 在临时 root 生成 stored `large-entries.zip`（生成器 `tests/integration/archives/_browse-large-fixtures.mjs`），含两个真实文本条目：
  - `docs/large.md`：约 330 KiB、617 行（标题、分节、500+ 条清单、含 `第 300 条` 与末尾 `LARGE_MD_END_MARKER`）；默认 `--max-preview` 为 20M → 200 `<article>` 正常渲染且含结束标记，`Content-Length`（identity）等于响应字节数，响应大小介于源大小与其 3 倍之间。
  - `docs/large.txt`：约 371 KiB、601 行（`LARGE_TXT_END_MARKER`）；默认上限下源码页为 `source-wrap source-chunked`、`data-chunk-lines="500"`、`data-source-lines="601"`、2 个 `source-chunk`，结束标记在第二块中仍可见（服务端不截断）。
  - 下载：两个条目 `?download=1` 为 200 附件，`Content-Length` 等于条目字节数，响应与生成 Buffer 逐字节一致；`large-entries.zip?download=1` 与生成容器字节一致。
  - 压低 `--max-preview 100K`：Markdown 与文本都进入轻量源码页（`data-source-lite="1"`；Markdown 无 `<article>`），结束标记仍完整；显式 `?download=1` 仍返回原字节。既有 `--max-preview 20` 打开 `sample.zip/docs/a.md` 的小夹具边界用例保留。
- **真实大文件夹打包（集成运行时生成，不提交）**：临时 root 生成 `large-folder/big.txt`（约 3 MiB）与 `large-folder/second.txt`（约 1 MiB），均为真实确定性高熵文本并含结束标记（`END LARGE_BIG_TXT_END`/`END LARGE_SECOND_TXT_END`）；deflate 后 ZIP 实测约 2.6 MiB。
  - `--folder-zip-max-bytes 2M`：`/large-folder/?download=zip` → 413 HTML“文件夹过大，无法打包下载”；`?download=zip&prepare=1` → 413 JSON `{error:"文件夹过大，无法打包下载"}`。
  - `--folder-zip-max-bytes 8M`：`/large-folder/?download=zip` → 200 `application/zip`、`large-folder.zip`、`Content-Length` 等于响应字节数、2M < ZIP < 8M；解析 ZIP 校验条目 `large-folder/`、`large-folder/big.txt`、`large-folder/second.txt`，解压后大小/字节/结束标记与生成内容一致，且仅含 `large-folder/` 前缀。
  - 既有 `--max-preview 20 --folder-zip-max-bytes 1` 卡小目录（`folders.zip/docs`、真实 `docs/`）的 1 字节上限边界用例保留；`sample.zip`、`folders.zip` 等仍是小夹具。

## 动态生成与临时目录

- 浏览器下载目录、临时配置目录、max-preview/文件夹打包上限服务由集成场景创建并清理；`docs/` 真实文件与归档内同名条目均在夹具内。
- 服务端取消共享辅助 `tests/integration/_server-cancel.mjs` 在临时目录生成真实 24 MiB 文件夹（prepare 取消，`directory_zip: 请求已取消（客户端断开）`）与 20k 子目录/40k 条目大文件夹（check 取消，`directory_zip_check: 请求已取消（客户端断开）`，无临时 ZIP、后续 check 仍成功），不写入仓库。
- 单元在临时目录生成 `--folder-zip` 相关 token 池（8 条上限，与离线包共享）与上限断言；夹具内已含 `folders.zip` 的隐藏/空目录样例、`sample.zip` 与 `nested.zip` 的离线入口/嵌套入口内容。
- 旧二进制夹具按功能复制；`types.zip` 与增强版 `folders.zip` 为本夹具生成的 ZIP 样例。
- 真实大条目 `large-entries.zip`（~330 KiB Markdown + ~371 KiB 文本）与 `large-folder/`（~3 MiB + ~1 MiB）在 `ctx.fixtureRoot`（runner 复制出的临时目录）内由 `tests/integration/archives/_browse-large-fixtures.mjs` 生成，随 fixture 清理删除；仓库不新增多 MB 文件。阈值按数据压低：`--max-preview 100K`、`--folder-zip-max-bytes 2M` / `8M`，默认 `--max-preview` 为 20M。

## 运行

```bash
node tests/run-feature.mjs ARC-06
cargo test --test unit_archives arc_06_preview_nav_folder_zip
```

规范：[`docs/features/archives/browse/ARC-06.md`](../../../../../docs/features/archives/browse/ARC-06.md)。
