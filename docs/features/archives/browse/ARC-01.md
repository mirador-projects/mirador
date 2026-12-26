---
id: ARC-01
fixture: tests/fixtures/archives/browse/ARC-01
unit: tests/unit_archives.rs::browse::arc_01_format_paths
integration: tests/integration/archives/browse.mjs
---

# ARC-01 格式识别、虚拟路径、目录与下载

## 行为

归档预览把真实归档文件当作虚拟目录入口，路径形如 `/<归档>/<条目...>`。识别只看文件名后缀（大小写不敏感）：ZIP 容器白名单 `zip/jar/war/ear/apk/aar/whl/nupkg/vsix/xpi/ipa/aab/epub/cbz/kmz`；tar 家族 `.tar/.tar.gz/.tgz/.tar.bz2/.tbz2/.tbz/.tar.xz/.txz`；7z 为 `.7z`。tar 别名先于 `.tar` 判断；`.tar.zst/.rar/.gz/.docx/.zipx` 等不识别为归档，保持普通文件。`ArchiveKind::label_for` 把 tar 别名归一为 `tar.gz`/`tar.bz2`/`tar.xz`，ZIP 容器保留自身扩展名（`JAR`/`EPUB`/`APK` 等）；页面标题仍使用归档文件名，不单独渲染格式标签。

归档检测只在 `archive` 预览插件启用且路径中存在真实归档文件时生效（没有 safe/Trust 门禁）。检测按路径段从左到右找**第一个真实归档文件**；真实目录优先（名为 `foo.zip` 的真实目录按目录遍历），其下第一个真实归档段成为最外层归档。归档根 `/a.zip` 301 到 `/a.zip/`；虚拟目录 `/a.zip/docs` 301 到 `/a.zip/docs/`，查询参数保留；真实文件带尾斜杠（含 `%2f`）404。归档根与嵌套容器 `?download=1` 直接下载原字节附件；`?raw=1`/`?view=1` 对容器没有独立语义，只随 301 保留查询后回到虚拟根目录页。

虚拟文件按真实条目类型分发：Markdown 渲染（相对图片/链接重写到虚拟前缀，`?raw=1` 源码页，`?view=1` 仍渲染，`?download=1` 附件）；文本/源码/JSON 走源码页；HTML/XHTML/XHT 统一在主 origin 原字节返回（`text/html`、`application/xhtml+xml`，无外壳/CSP/强制 charset，脚本可在主 origin 运行），`?raw=1` 为带「预览」的源码页，`?download=1` 附件；`.mf` 只做源码页；图片与音频/视频按真实 MIME 内联，未知二进制 `application/octet-stream` 内联，只有 `?download=1` 才加附件头。`--max-preview` 对需要服务端处理的归档条目同样生效（见 ARC-06）。

`.epub`、`.jar`、`.apk` 只作为压缩包虚拟目录浏览：EPUB 不提供阅读器，JAR/APK 不执行任何字节；EPUB 内 `.xhtml` 与普通 XHTML 同规则，JAR 的 `.mf` 为源码页，APK 的 `.dex/.arsc` 为二进制条目。

归档预览插件关闭时虚拟路径消失：`/a.zip/`、`/a.zip/条目`、嵌套路径与虚拟目录打包均 404，`/a.zip` 退化为普通 ZIP 文件（内联字节，`?download=1` 才是附件）；根目录与导航的 loading scene 不再出现 `extract`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| ZIP 容器白名单 | `.zip/.jar/.war/.ear/.apk/.aar/.whl/.nupkg/.vsix/.xpi/.ipa/.aab/.epub/.cbz/.kmz`（含大写） | `ArchiveKind::Zip`，容器扩展名保留在 `label_for` | 单元 |
| tar 家族与别名顺序 | `.tar/.tar.gz/.tgz/.tar.bz2/.tbz2/.tbz/.tar.xz/.txz` | 别名先于 `.tar`；标签归一；大写可识别 | 单元 + 集成 |
| 不支持的扩展名 | `.tar.zst`、`.rar`、`.gz`、`.docx`、`.zipx`、`.txt`、`word.docx`（合法 ZIP） | 非归档普通文件；`/x/` 404；`/x` 返回原字节/源码页 | 单元 + 集成 |
| 第一个真实归档段 | `/real.zip/nested-real.zip/docs/a.md`、`/sample.zip/docs/a.md` | 真实目录不参与；`archive_rel=real.zip/nested-real.zip` | 单元 + 集成 |
| 真实目录同名 `.zip` | `real.zip/` 目录含 `inside.md`、`nested-real.zip` | 列真实目录、无「下载压缩包」；内部 Markdown 走真实路径 | 单元 + 集成 |
| 归档根/虚拟目录重定向 | `/sample.zip`、`/sample.zip?raw=1`、`/sample.zip/docs`、`/sample.zip/docs?download=zip` | 301 到带尾斜杠路径；查询保留 | 单元 + 集成 |
| 容器下载 | `/sample.zip?download=1`、`/sample.zip/inner.zip?download=1` | 200 `application/zip` 附件，文件名为归档/内层归档 basename，原字节 | 单元 + 集成 |
| 容器 `?raw=1`/`?view=1` | `/sample.zip?raw=1`、`/sample.zip/?raw=1` | 301 带查询到虚拟根；随后列目录，不出现源码页 | 集成 |
| Markdown 条目 | `/types.zip/note.md`、`?raw=1`、`?view=1`、`?download=1` | 渲染/源码/渲染/附件；相对图片重写 | 单元 + 集成 |
| 文本与源码条目 | `plain.txt`、`snippet.py`、`data.json`、`manifest.mf` | 源码页；`.mf` 无「预览」入口 | 单元 + 集成 |
| HTML/XHTML/XHT 条目 | `page.html`、`page.xhtml`、`page.xht` 及嵌套/EPUB 内 XHTML | 同源原字节、MIME 保留、无 CSP、无外壳；`?raw=1` 源码页；`?download=1` 附件；`?view=1` 无独立语义 | 单元 + 集成 |
| 媒体与未知二进制 | `pic.png`、`clip.mp3`、`clip.mp4`、`blob.bin`、`noext` | 各真实 MIME 内联；未知二进制 `application/octet-stream` 内联；仅显式下载附件 | 单元 + 集成 |
| EPUB/JAR/APK | `/sample.epub/`、`/sample.jar/`、`/sample.apk/` | 仅虚拟归档；EPUB 内 XHTML 原字节；JAR `.mf` 源码；APK `.dex` 二进制、不执行 | 单元 + 集成 |
| 插件关闭 | `ext-archive=false`（临时配置） | 虚拟路径 404；`/sample.zip` 200 内联；真实文档 200；根/导航无 `extract` scene | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/archives/browse/ARC-01/README.md`](../../../../tests/fixtures/archives/browse/ARC-01/README.md)（旧二进制样例会审后复制 + 新增 `types.zip`/`sample.apk`/`folders.zip`；真实目录 `real.zip/`、`docs/`；不引用旧路径）。
- 单元测试：`tests/unit_archives.rs::browse::arc_01_format_paths`，覆盖识别矩阵与标签、tar 别名顺序、第一个真实归档段、虚拟路径/重定向/文件分发（含同源 HTML/XHTML）、插件关闭之外的 HTTP 路由（插件关闭由真实二进制集成覆盖）。
- 集成测试：[`tests/integration/archives/browse.mjs`](../../../../tests/integration/archives/browse.mjs) 的 `ARC-01`，真实二进制验证所有格式虚拟根、目录/文件分发、容器/条目/文件夹下载、真实目录优先、同源 HTML 原字节与脚本在浏览器内运行、插件关闭；Chrome 验证归档目录导航、Markdown 图片与真实下载。
- 实现入口：[`src/archive.rs`](../../../../src/archive.rs)（`ArchiveKind`、`detect`、`label_for`）；[`src/server/browse.rs`](../../../../src/server/browse.rs)（`handle_archive`、`handle_archive_root`、`walk_archive`、`serve_archive_directory`、目录行与岛头）；[`src/server/routing.rs`](../../../../src/server/routing.rs)（归档检测与文件分发）；[`src/server/mime.rs`](../../../../src/server/mime.rs)（分类/MIME/附件名）；[`src/server.rs`](../../../../src/server.rs)（`handle` 路由入口）。

## 已知边界

- `?raw=1`/`?view=1` 不是容器级功能：无尾斜杠的归档 URL 总是先 301 到虚拟根并保留查询，随后按目录页渲染；只有 `?download=1` 才直接返回容器字节。
- 虚拟目录上的 `?download=1` 不产生附件，仍列目录；打包下载使用 `?download=zip`（见 ARC-06）。
- 真实目录与同名归档文件无法在同一路径共存；真实目录优先意味着以 `.zip` 结尾的目录不会触发归档，而其内部归档按首个真实归档段成为最外层。
- 页面标题使用原文件名；`ArchiveKind::label_for` 目前只在类型层测试，不参与页面渲染。
- 文本/二进制分类会读取前 512 字节嗅探：不在已知扩展名/名称列表且内容不含 NUL 的非归档文件会显示为源码页。夹具中的 `unsupported.tar.zst` 因此带 NUL 字节，确保按二进制文件断言。
- 归档内 HTML/XHTML 一律主 origin 原字节返回，不再有第二 origin、302 或 Trust 拦截页；HTML 脚本在主 origin 运行（只读浏览边界仍由服务端路由与 CSP 外的主文档规则约束，见 SEC-06）。
- 本功能点不覆盖归档内预览全文规则、文件夹打包 token、嵌套深度、链接边界与加密（分别见 ARC-02/06/03/04/05）；归档预览插件关闭通过真实二进制集成验证，因为单元 `PluginHost` 默认内置全部插件且无“移除单个预览”公开方法。
