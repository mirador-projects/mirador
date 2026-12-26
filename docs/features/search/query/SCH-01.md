---
id: SCH-01
fixture: tests/fixtures/search/query/SCH-01
unit: tests/unit_search.rs::query::sch_01_entry_scope_and_matching
integration: tests/integration/search/query.mjs
---

# SCH-01 入口、范围、扫描与名称/内容匹配

## 行为

**入口与标记**：`/search` 是专用路由，但只有查询串 `__mirador=search` 才进入搜索处理器。标记缺失或为其它值时回落到普通文件处理：真实文件 `search` 优先（目录则 301 到 `/search/`），不存在则 404 错误页。`/search/` 不经搜索路由。`--no-search` 时带标记的 `/search`（含 `q`）返回 404 错误页「页面不存在 / 搜索功能未开启」，页面不渲染 `.search-wrap`、`#search-open`、`#search-pop`、顶栏表单与搜索岛；无标记的真实文件仍可读取。非 GET/HEAD 由 axum `get(...)` 路由层返回 405（`Allow: GET,HEAD`、空 body、无内容类型/缓存/安全头）；HEAD 返回与 GET 相同的头与 `Content-Length`，无 body。

**查询与匹配**：`q` 先 `trim()`；空查询渲染初始页（标题「搜索」、副标题、空态「在上方输入关键词开始搜索。」、搜索表单），不输出 `page-meta` 与 `data-search-state`。非空 `q` 在扫描前整体小写，用「小写包含」匹配文件夹名、文件 basename 与每行正文；大小写不敏感，中文按解码后的文本匹配，多词是一个连续子串（不跨字段/行）。命中片段取 `line.trim()` 后前 240 个字符。

**目录范围（`dir`）**：原始值先 `trim_matches('/')`，再交给 `nav_path_parts`（丢弃空段与 `.`；拒绝 `..`、反斜杠、NUL、隐藏段与 `SKIP_DIRS` 段）；同时候选路径必须 `canonicalize` 成功、位于 root 内且是目录。非法或缺失值的 `dir`（包括空串、`/`、`.`、普通文件、归档虚拟路径）返回 302，`Location` 为去掉 `dir` 但保留（trim 后、`NON_ALPHANUMERIC` 编码的）`q` 与 `cursor>0` 的规范搜索地址。合法 `dir` 会规范化成 `parts.join("/")`（去掉首尾与重复 `/`），并进入页面表单隐藏字段与顶栏搜索链接；scope 是「当前目录优先」的排序范围，不限制结果集。

**顶层 scope 规则**：目录页沿用当前真实目录；Doc/Source 页沿用文件父目录；搜索页沿用规范化后的 scope；其它页面为空。只有 `search_scope_rel` 判定为真实、可搜索目录时才带 `dir`，所以根、隐藏/跳过目录、归档虚拟目录、错误页都不带 `dir`。顶栏链接用 `NON_ALPHANUMERIC` 编码 `dir`（如 `needle%2Dfolder`），隐藏字段保留原始路径。

**扫描范围**：`WalkDir` 按文件名排序、不跟随符号链接。隐藏目录（名称以 `.` 开头）与 `SKIP_DIRS`（`.git`、`.svn`、`.hg`、`.idea`、`.vscode`、`node_modules`、`__pycache__`）在任意深度整棵跳过；隐藏文件可被名称与内容搜索。`--max-preview N` 只对正文读取生效：`N>0` 时仅 `len <= N` 的文本候选读正文，超限文件仍可名称命中；`N=0` 表示不限制；超限不设置截断。文本候选判定顺序：已知二进制（图片、`pdf`、媒体、归档容器、字体/`wasm`/可执行/数据库/压缩包后缀等）→ 否；`.md`、已知文本扩展名、已知文本文件名（`Makefile`、`README`、`Cargo.lock` 等）→ 是；否则读前 512 字节：UTF-32 BOM 跳过、UTF-16 BOM 通过、含 NUL 跳过、否则通过。内容解码用 `encoding::decode`（BOM → 无 BOM UTF-16 启发 → UTF-8 → chardetng）；解码失败（如 UTF-32 BOM 的 `.md`/`.txt`）不产生内容命中，若 basename 命中则回退到父目录链接并带 `data-return-dir`/`data-return-file`。归档容器只索引自身文件名，不进入内部条目；归档虚拟路径不能作为 `dir`。内容搜索插件（`ext-search-content` / `ServiceKind::ContentSearch`）关闭时，所有文件都按 File 分类，只匹配 basename 与文件夹名，页面与顶栏 placeholder 变为「搜索文件名」，空页副标题变为「只搜索文件名；启用内容搜索插件后会同时扫描可识别文本内容。」。

**kind**：`.md`/`.markdown` 且内容搜索开启为 Doc；HTML/XHTML、`.mdx`、已知文本扩展名、文本文件名或无 NUL 的未知扩展名文本为 Text；其余（含所有内容搜索关闭时）为 File；目录为 Folder。Doc/Text 的行链接默认 `/path#L<n>`；HTML/XHTML 内容行链接 `/path?raw=1#L<n>`。文件夹结果行链接 `/path/`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 标记路由 | `GET /search?__mirador=search&q=needle` | 200 搜索页，即使真实文件 `search` 存在 | 单元 + 集成 |
| 真实文件优先 | 无标记或 `__mirador=foo`，root 有真实 `search` | 返回真实文件页面；无标记目录 `search` 301 到 `/search/` | 单元 + 集成 |
| 尾斜杠/方法 | `/search/`；POST/PUT/OPTIONS；HEAD | `/search/` 404；非 GET/HEAD 405 `Allow: GET,HEAD` 空 body；HEAD 保留长度无 body | 单元 + 集成 |
| `--no-search` | 带标记搜索；各页面；真实文件 `search` 无标记 | 带标记 404「搜索功能未开启」，页面无搜索入口/搜索岛；无标记真实文件仍可读取 | 单元 + 集成 |
| q 处理 | 前后空白、空/全空白、大写、多词、中文、`" <b>&'` | trim；空为初始页；大小写不敏感；多词不跨行；h1/input/title 转义且无注入 | 单元 + 集成 |
| 名称/内容/祖先 | `needle`、`case`、`nested`、`child`、`inside` | 文件夹名与 basename 命中；祖先目录名不提升文件；名称+内容合并为组且计 1 个名称命中 | 单元 + 集成 |
| 隐藏与跳过 | `.hidden/secret.md`、`node_modules/skip.md`、`.hidden-note.md` | 隐藏目录/`node_modules` 跳过；隐藏文件可搜 | 单元 + 集成 |
| max-preview | `--max-preview 20`，18/20/21/24 字节文件；`0` | `<=N` 扫正文；超限保留名称命中且不标截断；`0` 不限制 | 单元 + 集成 |
| 已知二进制 | `image.png`、`blob.dat`、`notes.foo`、字体/`pdf` | 图片/字体/pdf 不扫正文；含 NUL 的 `.dat` 不扫正文；无 NUL 未知后缀按文本搜 | 单元 + 集成 |
| 编码与嗅探 | GBK、UTF-16 BOM、无 BOM UTF-16（`.txt`/`.dat`）、UTF-32 BOM `.md`/`.txt`、第 512 字节后的 NUL | GBK/UTF-16 解码匹配；无 BOM 未知后缀因 NUL 不扫；UTF-32 不匹配且名称回退父目录；512 字节后 NUL 仍按文本 | 单元 + 集成 |
| 归档容器 | 临时 ZIP 含 `docs/a.md`，搜索内容/`sample`/`docs` | 内部内容与虚拟目录不索引；容器仅名称命中、File、extract 场景；虚拟 `dir` 302 | 单元 + 集成 |
| symlink | 根外目录链接、根内文件链接、`dir=outside-link` | 不跟随、不索引；越界 scope 302 | 单元 + 集成（Unix） |
| 内容插件关闭 | `ext-search-content=false` | 只搜名称；非文件夹统一 File；placeholder/副标题切换；内容命中消失 | 单元 + 集成 |
| dir 合法 | `nested`、`nested/`、`/nested`、`./nested`、`needle-folder` | 规范化；表单/顶栏一致；scope 子树优先且结果集不减少；scope 自身文件夹不出现 | 单元 + 集成 |
| dir 非法 | `..`、空、`/`、`.`、隐藏/跳过段、文件、不存在、反斜杠、NUL、归档虚拟路径、越界 symlink | 302 去掉 `dir`，保留 trim 后 `q` 与合法 `cursor` | 单元 + 集成 |
| 顶栏 scope | `/`、`/nested/`、`/nested/child.md`、`/doc.md`、`/needle-folder/`、隐藏/跳过页、归档页、错误页 | 仅真实可搜索目录带 `dir`；链接编码、hidden 原样；根/归档/错误页无 `dir` | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/search/query/SCH-01/README.md`](../../../../tests/fixtures/search/query/SCH-01/README.md)。静态 root 含真实 `search`、编码边界文件、特殊/隐藏/跳过/二进制/HTML/MDX/源码样例；`sample.zip` 与 symlink 在集成临时副本生成。
- 单元：`tests/unit_search.rs::query::sch_01_entry_scope_and_matching`（`tests/unit/search/query/sch_01_entry_scope_and_matching.rs`）覆盖入口/标记/方法/HEAD、`q` 与 scope 解析、redirect 编码、扫描/嗅探/编码/归档/max-preview/插件关闭、顶栏 scope。
- 集成：`tests/integration/search/query.mjs` 的 `SCH-01`（实现于 `_query-01.mjs`）用真实二进制验证入口/真实文件/405/HEAD/`--no-search`、max-preview、插件关闭、临时 ZIP/symlink、scope 重定向与顶栏。
- 实现入口：[`src/server/search.rs`](../../../../src/server/search.rs)（`search`、`search_scope_rel`、`search_files`、`search_file_group`、`search_known_binary`、`search_text_candidate`、`sniff_text_sync`、`page_search_dir`）、[`src/server/nav.rs`](../../../../src/server/nav.rs)（`nav_path_parts`）、[`src/server/mime.rs`](../../../../src/server/mime.rs)（`is_text_ext`、`is_text_name`、`encode_path`）、[`src/server.rs`](../../../../src/server.rs)（`app` 路由、`SKIP_DIRS`、`TEXT_EXT`、`IMAGE_EXT`、`internal_marker`）、[`src/encoding.rs`](../../../../src/encoding.rs)、[`src/server/page.rs`](../../../../src/server/page.rs)（`topbar_search`、`html_page`）、[`src/plugins/search.rs`](../../../../src/plugins/search.rs)。
- 相关类别：SEC-05/06 负责标记与 HTML 顶层语义，SEC-08 负责通用方法/状态码头，ENC-01/02 负责编码判定，ARC-01 负责归档虚拟树。

## 已知边界

- **前导斜杠被 trim 后当作相对路径**：`dir=/nested` 规范化为 `nested`；若 root 下存在 `etc`，`dir=%2Fetc` 也会被接受为 `etc`。实现只拒绝 `..`、反斜杠、NUL、隐藏/跳过段、非目录、越界 canonical 与归档虚拟路径；空的 `dir=`、`dir=/`、`dir=.` 也走 302。测试覆盖 `/nested` 接受与 `dir=/` 拒绝。
- **scope 根文件夹自身不出现**：scope 目录在 phase 0 是 depth 0（`search_folder_group` 跳过），在 phase 1 又被 `filter_entry` 跳过，因此 `q=nested&dir=nested` 无结果、`q=needle&dir=needle-folder` 不含 `needle-folder/`。
- **真实文件 `search` 在 `--no-search` 下仍可读**：`--no-search` 只拦截带正确标记的搜索路由；无标记 `/search` 继续走普通文件（源页面）。`/search/` 对文件是 404（文件带尾斜杠），不是目录重定向。
- **无 BOM UTF-16 的嗅探取决于扩展名**：未知后缀（`.dat`）因前 512 字节含 NUL 被跳过；`.txt` 等已知文本扩展名仍会解码并匹配。UTF-32 BOM 的 `.md`/`.txt` 名称命中回退父目录并带 `data-return-*`；未知后缀的 UTF-32 文件则是 File/仅名称。
- **`--max-preview` 只在 `len <= N` 时读正文**；`0` 不限制；不读正文不会产生 `more`/`truncated`。
- **symlink**：扫描不跟随；指向根内的目录 symlink 若作为 `dir` 会被 canonicalize 接受并由 WalkDir 作为根遍历（实测），指向根外则 302。测试断言的是根外 symlink 被拒绝、根内文件/目录链接不被扫描。
- **404 错误页仍带顶栏搜索**（搜索开启时）：错误页 `PageKind::Other` 只是不带 `dir`，并不隐藏搜索入口；只有 `--no-search` 才隐藏全部入口。
- **`q` 只做首尾 trim 与整体小写**；内部连续空白保留，多词必须连续出现；HTML/XHTML 命中的是源码行，正文匹配不解析标签。
