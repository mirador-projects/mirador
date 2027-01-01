---
id: ENC-02
fixture: tests/fixtures/encoding/detect/ENC-02
unit: tests/unit_encoding.rs::detect::enc_02_charset_and_sniffing
integration: tests/integration/encoding/detect.mjs
---

# ENC-02 raw/下载/子资源 charset 与二进制嗅探

## 行为

### 文件分类与二进制嗅探

`classify(path)` 决定 Kind 与基础 MIME，顺序如下：

1. 文本候选（`.md`、`.markdown`、`.html/.htm` 以及统一文件类型表 [`src/core/file_types.rs`](../../../../src/core/file_types.rs) 中 `text=true` 的扩展名/文件名，例如 `.mts`、`.jsonc`、`.gitattributes`、`.env`、`Cargo.lock`）先读前 512 字节；若以 UTF-32 BOM（`FF FE 00 00` / `00 00 FE FF`）开头 → `Kind::Binary`、`application/octet-stream`。检测只看文件头，不读完整文件。
2. `.md`/`.markdown` → Markdown，`text/markdown; charset=utf-8`；HTML/XHTML 家族 → Html，`text/html` 或 `application/xhtml+xml`（扩展名大小写不敏感）；图片扩展名 → Binary 对应 `image/*`；`.pdf` → `application/pdf`；可识别归档 → Binary。
3. 已知文本扩展名/文件名 → Text：`json` → `application/json`、`xml` → `application/xml`、其余 `text/plain`，均先带 `; charset=utf-8`（后续由检测 charset 覆盖）。这类文件不因内容中的 NUL 被降为二进制，唯一例外是上面的 UTF-32 BOM。
4. 其它：`sniff_text(path, ext.is_empty())` 只读前 **512** 字节：
   - 仅当扩展名为空（无扩展名）时允许 BOM 判定：UTF-32 BOM → 二进制；UTF-16 BOM → 文本；
   - 否则 `prefix` 不含 NUL → 文本，含 NUL → 二进制。
5. 文本 → `text/plain; charset=utf-8`；二进制 → `guess_binary_mime(ext)`（未知/空扩展名回退 `application/octet-stream`）。

因此：无扩展名空文件/UTF-8/GBK 均为文本；NUL 在第 0 或第 511 字节（前 512 内）为二进制，NUL 在第 512 或 5000 字节仍是文本；带 NUL 的随机数据、`ELF`/`Mach-O`/PNG 样例（含 NUL）为二进制；无扩展名带 UTF-16 BOM 为文本、带 UTF-32 BOM 为二进制。无扩展名 PDF 例外：样例 `noext_pdf` 的前 512 字节没有 NUL，NUL-only 嗅探把它当文本源码页（标签 UTF-8），而同一内容命名 `.pdf` 时按扩展名返回 `application/pdf`。未知扩展名同样 sniff NUL，但不接受 BOM：`sample.manifests`（纯文本）是文本，`manifests_utf16.manifests`（UTF-16 BOM）与 `manifests_bin.manifests`（NUL）都是二进制。`.mf` 是已知文本扩展名：`mf_utf16.mf` 解码 UTF-16LE BOM、`mf_utf32.mf` 为二进制。`.xhtml`/`.xht` 顶层保持 `application/xhtml+xml` 原字节，`<meta charset>` 不改写。

### 流式 charset

`streaming_charset(path, info, size)` 只对 `Kind::Text` 与 `Kind::Markdown` 生效：

- 读取前 `DETECT_WINDOW = 64 * 1024` 字节；`truncated = prefix.len() < size`；
- 前缀含非 ASCII 字节或文件未截断时：调 `detect_prefix(prefix, true, truncated)`，取其 `charset()`（编码名，无 BOM 后缀）；64 KiB 边界上被截断的 UTF-8 多字节字符会先裁尾再校验，不会误判为单字节编码；完整窗口内若已是 GBK/UTF-16 BOM 则按检测值；
- 前缀全为 ASCII 且文件被截断时：ASCII 前缀无法体现后部编码，按与预览/源码页相同的整文件检测 `decode(bytes, true)` 取 `charset()`，因此前 64 KiB ASCII + GBK 尾的文件下载/子资源/raw 也报告 `charset=gbk`，与页面标签与复制一致。

`content_type_with_charset(info, charset)`：HTML/XHTML MIME **永远不加 charset**；其余用 `apply_charset`。`apply_charset(mime, charset)`：无 charset 原样返回；HTML/XHTML 去掉参数只留基础类型；基础类型满足 `starts_with("text/")`、`contains("json")` 或 `ends_with("xml")`（按字面小写判断）→ `{base}; charset={检测名小写}`；其余（图片、PDF、wasm、SVG 等）原样返回。

`raw_mime` 用于主 origin 子资源：`css` → `text/css`，`js/mjs/cjs` → `text/javascript`，`json/map` → `application/json`，`webmanifest` → `application/manifest+json`，`xml` → `application/xml`，HTML/XHTML 家族 → 文档 MIME，`md` → `text/markdown`，`txt` → `text/plain`，`wasm` → `application/wasm`；其它非空扩展名用 `mime_guess`，无结果时退回 `content_type(info)`（如 `.mf`、`.manifests` → `text/plain; charset=utf-8`）；无扩展名退回 `content_type(info)`。

### 路由中的 charset 矩阵

`handle_file` 的优先级：`?download=1` → 子资源（`fetch_kind` 判定，仅非 HTML）→ 导航；`--max-preview` 只影响导航的 Markdown/文本/源码页，不影响子资源、图片和显式下载。

- **下载**（`?download=1`）：`serve_file`，MIME 来自 `classify`（CSS/JS 变 `text/plain; charset=utf-8`，再套检测 charset；JSON/XML 保留结构类型；Markdown 为 `text/markdown`；HTML/XHTML 无 charset；二进制/图片/PDF/SVG 无 charset），强制 `Content-Disposition: attachment`，响应带 `Cache-Control: no-store` 与 `X-Content-Type-Options: nosniff`；字节保持原样。
- **主 origin 子资源**（`Sec-Fetch-Dest` 或 legacy `*/*` 等命中且非 HTML）：Binary → `serve_file`（真实二进制 MIME，无 charset）；其余 → `serve_raw`：`raw_mime` + 检测 charset（CSS → `text/css; charset=gbk`、JS → `text/javascript; charset=gbk`、JSON/XML 保留结构类型并带 charset、MD → `text/markdown; charset=gbk`、TXT/MF → `text/plain; charset=gbk`）。无 attachment、无页面 CSP。
- **主 origin 导航**：Markdown 渲染为预览（超限则轻量源码）；HTML/XHTML 顶层原字节（无 charset）；文本 → 源码页；二进制/媒体 → 原字节内联（媒体不受 `--max-preview` 限制）。CSS/JS/JSON/XML 直接导航（`Accept: text/html` 或 `Sec-Fetch-Dest: document`）仍显示源码页；`.md`/`.txt` 在 `Accept: */*` 下仍是导航（不在 legacy 子资源白名单），显式子资源头或 `Accept: text/css` 才走 raw。
- **HTML/XHTML 特殊规则**：即使在 `Sec-Fetch-Dest: script` 下也不进入 raw 子资源分支，仍返回顶层原字节；`<meta charset>` 与 XML 声明原样保留。
- **UTF-32**：任何文本候选扩展名带 UTF-32 BOM 都被归为二进制：主 origin 顶层、子资源或下载都是 `application/octet-stream`、无 charset、原字节；inline 无 attachment，`?download=1` 才加 attachment；`.css`/`.md` 同样处理。
- **`--max-preview`**：大 CSS/JS/JSON/MD/TXT 的子资源请求仍返回完整 raw 字节与正确 charset、无 attachment；大图片内联完整原字节；直接导航变为轻量源码页（`data-source-lite="1"`、标签与完整行数保留）；HTML 顶层仍原字节完整，仅 `?raw=1` 轻量；显式下载返回完整附件。
- **charset 矩阵**：GBK 的 `.css`/`.js`/`.json`/`.xml`/`.md`/`.txt`/`.mf` 与无扩展名 GBK 在下载或子资源下按各自类型带 `charset=gbk`；`sample.manifests`/无扩展名 UTF-8 为 `charset=utf-8`；UTF-16LE 为 `charset=utf-16le`；UTF-32 与二进制为 `application/octet-stream`；`.pdf`、图片、SVG、ELF/Mach-O 样例为各自 MIME 且无 charset。
- **压缩**：HTML 顶层在 `Accept-Encoding: gzip/br` 下仍无 charset，响应带对应 `Content-Encoding`，解压后字节与磁盘一致。

### 文案与边界

- 所有文本/源码页的编码标签写“检测编码：…”，只是检测提示；二进制页面没有编码标签，也不提供手动覆盖。
- 内容判定只看 NUL/BOM 与扩展名，不做文件魔数识别；`real.pdf` 依靠扩展名，`fake.elf`/`fake.macho` 依靠前 512 字节中的 NUL。

## 分支矩阵

| 分支 | 触发条件 | 期望 | 自动化 |
|---|---|---|---|
| GBK 下载 | `?download=1` 请求 md/txt/css/js/json/xml/mf、UTF-16LE/BE | CSS/JS 用 `text/plain`、MD 用 `text/markdown`、JSON/XML 保留结构；charset 小写（`gbk`/`utf-16le`/`utf-16be`）；attachment；原字节 | 单元 + 集成 |
| GBK 子资源 | Dest=style/script/fetch 或无 Dest 的 `Accept: */*` legacy | CSS → `text/css; charset=gbk`，JS → `text/javascript; charset=gbk`，JSON/XML 结构类型，MD → `text/markdown`，TXT/MF → `text/plain`；无 attachment | 单元 + 集成 |
| 下载优先 | 子资源 Dest + `?download=1` | 走下载：CSS → `text/plain; charset=gbk` + attachment | 单元 + 集成 |
| Accept/Dest 分流 | `.md`/`.txt` 在 `*/*`；CSS 在 `Accept: text/html`；CSS 在 Dest=document + `text/css`；TXT 在 `Accept: text/css` | `.md/.txt` 仍导航；CSS 仍源码页；Dest=document 优先；显式 CSS Accept 使 TXT 成子资源 raw | 单元 + 集成 |
| HTML 子资源排除 | HTML + Dest=script/iframe | 顶层原字节 `text/html`、无 charset；不进入 raw 分支 | 单元 + 集成 |
| HTML/XHTML 顶层 | `/gbk.html`、`/gbk.xhtml`、`/gbk.xht` | `text/html` / `application/xhtml+xml`、无 charset、无外壳、原字节；`<meta charset="gbk">` 不改写 | 单元 + 集成 |
| HTML/XHTML 下载 | `?download=1` | 同 MIME、无 charset、attachment、原字节、无 CSP | 单元 + 集成 |
| HTML/XHTML 源码页 | `?raw=1` | 页面 `text/html; charset=utf-8`、解码并标注 GBK、源码壳 | 单元 + 集成 |
| 二进制/SVG/未知类型 | `/real.png`、`/real.pdf`、`/icon.svg`、`/fake.elf`、`/fake.macho`、`/blob.bin`、`/unknown_bin.unknown` | 保持 `image/png`、`application/pdf`、`image/svg+xml`、`application/octet-stream` 等；无 charset；原字节；下载仍无 charset | 单元 + 集成 |
| 无扩展名空/文本/GBK | `/noext_empty`、`/noext_text`、`/noext_gbk` | 文本源码页；标签 UTF-8/GBK；下载 `text/plain; charset=…`；GBK 子资源 raw 同样带 `charset=gbk` | 单元 + 集成 |
| NUL 512 边界 | 无扩展名 NUL 在 0 / 511 / 512 / 5000；随机数据（前 512 含 NUL） | 0/511/随机 → `application/octet-stream`；512/5000 → 文本源码页，下载 `text/plain; charset=utf-8`，字节保持 | 单元 + 集成 |
| 无扩展名 BOM | `/noext_utf16`、`/noext_utf32` | UTF-16 BOM → 文本、标签 `UTF-16LE BOM`、下载 `charset=utf-16le`；UTF-32 BOM → 二进制 octet-stream | 单元 + 集成 |
| 无扩展名二进制副本 | `/noext_elf`、`/noext_macho`、`/noext_png`、`/noext_pdf` | 前 512 字节含 NUL 的 ELF/Mach-O/PNG → `application/octet-stream` 原字节；无 NUL 的 PDF → 文本源码页（标签 UTF-8），下载 `text/plain; charset=utf-8` | 单元 + 集成 |
| `.manifests` vs `.mf` | `sample.manifests`、`manifests_bin.manifests`、`manifests_utf16.manifests`；`manifest.mf`、`mf_utf16.mf`、`mf_utf32.mf` | 未知扩展名仅 sniff NUL（UTF-16 BOM 也判二进制）；`.mf` 已知文本，UTF-16 BOM 解码、UTF-32 BOM 二进制 | 单元 + 集成 |
| 未知扩展名文本/二进制 | `unknown_text.unknown`、`unknown_bin.unknown` | 无 NUL → 文本 `charset=utf-8`；有 NUL → octet-stream | 单元 + 集成 |
| `--max-preview` 大子资源 | `--max-preview 1024` 的 big.css/js/json/md/txt/png | 子资源完整 raw + 正确 charset、无 attachment；图片完整内联 | 单元 + 集成 |
| `--max-preview` 直接导航 | 大 CSS/JS/JSON/MD/TXT | 轻量源码页、`data-source-lite="1"`、标签 GBK、无 Markdown 渲染、无 attachment | 单元 + 集成 |
| `--max-preview` 下载/HTML | 大 HTML、大文件 `?download=1` | HTML 顶层仍完整原字节无 charset；`?raw=1` 轻量；下载完整附件（CSS → `text/plain; charset=gbk`，MD → `text/markdown; charset=gbk`，PNG → `image/png`） | 单元 + 集成 |
| 64 KiB 尾部截断 | 64 KiB-1 ASCII + UTF-8 `中` 跨窗口，`truncated=true` | 子资源/下载/静态都是 `charset=utf-8`（不误判 `windows-1252`）；原字节完整；源码标签 UTF-8 | 单元 + 集成 |
| 64 KiB 前 ASCII 后 GBK | 64 KiB ASCII + GBK 尾的 `.txt` | 下载/子资源/静态 charset 为 `gbk`（整文件检测，与预览/源码一致）；源码标签 GBK；原字节完整；复制使用页面 `data-charset` 不乱码 | 单元 + 集成 |
| 64 KiB 内 GBK / UTF-16 | 从文件头即 GBK、长度 >64 KiB；UTF-16 BOM 长度 >64 KiB | 子资源/下载/静态分别为 `charset=gbk` / `charset=utf-16le`；源码标签 GBK / UTF-16LE BOM | 单元 + 集成 |
| HTML 压缩 | HTML 顶层 + `Accept-Encoding: gzip`/`br` | `Content-Encoding` 对应；`Content-Type` 仍 `text/html` 无 charset；解压字节等于原文件 | 单元 + 集成 |
| 标签与无覆盖 | 文本/源码页 vs 二进制页 | 文本页写“检测编码：…”；二进制页无编码标签；无手动覆盖 | 单元 + 集成（浏览器标签验证见 ENC-01） |

## 验证映射

- 夹具：[`tests/fixtures/encoding/detect/ENC-02/README.md`](../../../../tests/fixtures/encoding/detect/ENC-02/README.md)。`root/` 提供 GBK 全家族、UTF-16/UTF-32、无扩展名 512 字节边界、`.manifests`/`.mf`、PDF/PNG/SVG/ELF/Mach-O 等小样例；大子资源与 64 KiB 边界文件在集成/单元运行期动态生成。
- 单元测试：`tests/unit_encoding.rs::detect::enc_02_charset_and_sniffing`（`cargo test --test unit_encoding --locked --features test-support`），通过真实 `app` 路由覆盖下载/子资源、`--max-preview`、64 KiB 窗口、无扩展名/未知扩展名嗅探、UTF-32、二进制与压缩。
- 集成测试：`tests/integration/encoding/detect.mjs` 的 `ENC-02`（实现于 `_detect-02.mjs`，`browser: false`），用真实二进制、真实 HTTP（含原始 socket 请求以精确控制 Accept/Sec-Fetch/压缩头）验证全部响应头与字节。
- 实现入口：[`src/http/mime.rs`](../../../../src/http/mime.rs)（`classify`、`sniff_text`、`read_prefix`、`content_type_with_charset`、`apply_charset`、`content_type`、`raw_mime`、`is_html_mime`、`guess_binary_mime`；`is_text_ext`/`is_text_name` 委托统一文件类型表）、[`src/core/file_types.rs`](../../../../src/core/file_types.rs)（文本/二进制身份与文本候选事实的唯一来源）、[`src/http/content.rs`](../../../../src/http/content.rs)（`streaming_charset`、`serve_file`、`serve_raw`、`html_document`）、[`src/http/file_service.rs`](../../../../src/http/file_service.rs)（`handle_file`）、[`src/http/html_files.rs`](../../../../src/http/html_files.rs)（`html_mime`、`is_html_path`、`fetch_kind`、legacy 子资源扩展名）、[`src/http/respond.rs`](../../../../src/http/respond.rs)（`file_response` 的 `no-store`/`nosniff`、attachment 头）。
- 相关规范：子资源判定优先级与响应头矩阵归 SEC-07；HTML/XHTML 顶层、下载与同源交付归 SEC-06；压缩与缓存头归 SEC-08。本规范只锁定与编码/charset/嗅探相关的部分。

## 实现入口

- 分类、嗅探、MIME/charset：`src/http/mime.rs`。
- 流式 charset 与文件响应：`src/http/content.rs`、`src/http/routing.rs`、`src/http/respond.rs`。
- 扩展名表与 HTML 处理：`src/core/file_types.rs`、`src/http/html_files.rs`。
- 检测/前缀裁剪：`src/core/encoding.rs`。

## 行为边界

- **charset 采样窗口**：`streaming_charset` 对非 ASCII 前缀以 64 KiB 窗口检测；仅当 64 KiB 前缀全为 ASCII 且文件被截断时回退到整文件检测，使下载/子资源 charset 与预览/源码标签一致（前 64 KiB ASCII + GBK 尾报告 `gbk`）。超过 64 KiB 且前缀即含非 ASCII 的文件仍只读窗口，不整文件解码。
- **HTML/XHTML 永不强制 charset**：主 origin 顶层与下载都只给 `text/html` / `application/xhtml+xml`，编码完全交给文档的 `<meta charset>` 或 XML 声明；没有 meta 的 GBK HTML 可能被浏览器按默认编码解析。`<meta charset>` 与 XML 声明不会被改写。
- **下载与子资源 MIME 有意不同**：`?download=1` 走 `classify`，CSS/JS 变 `text/plain`、JSON/XML 保留结构类型；子资源走 `raw_mime`，CSS/JS 给真实 MIME。这是现有取舍，SEC-07 亦有记录。
- **嗅探只看 512 字节内的 NUL，且不做魔数识别**：PDF 依靠 `.pdf` 扩展名；`fake.elf`/`fake.macho`/`noext_png` 之所以判二进制是因为样例前 512 字节含 NUL。无扩展名的 `noext_pdf`（真实 PDF 样例，前 512 字节无 NUL）实测被判为文本并显示源码页（标签 UTF-8）；若 ELF/Mach-O 的前 512 字节恰好没有 NUL，也会被当成文本。NUL 在第 512 字节及之后仍按文本处理，这是与浏览器自身二进制检测阈值不同的已知窗口。
- **已知文本扩展名不做 NUL 嗅探**：`.mf`、`.txt` 等若含 NUL 仍为 Text（除 UTF-32 BOM 外），源码页会对内容做替换；未知扩展名才 sniff NUL。无扩展名才允许 UTF-16 BOM 判文本，未知扩展名（如 `.manifests`）的 UTF-16 BOM 会被 NUL 判成二进制。
- **`raw_mime` 的未知扩展名回退**：非空未知扩展名先 `mime_guess`，失败才退回 `classify` 的 MIME；`.mf`、`.manifests` 最终 `text/plain` 并带检测 charset。若未来的 `mime_guess` 为某扩展名返回非文本 MIME，`apply_charset` 会保持 MIME 而不加 charset。
- **UTF-32 的内联回退无附件**：主 origin 的 UTF-32 文件响应是 `application/octet-stream` 且无 `Content-Disposition`；只有 `?download=1` 是 attachment。浏览器可能直接下载或显示空白。
- **SVG 与二进制不加 charset**：`image/svg+xml`、图片、PDF、wasm 等始终无 charset；SVG 的 sandbox CSP 归 SEC-07。
- **压缩只保证测试覆盖的 HTML 路径**：本规范只锁定 HTML 顶层 gzip/br 下 charset 仍缺失且解压字节一致；其它类型/强制下载的压缩矩阵归 SEC-08。
- **`--max-preview` 只限制导航文档/源码**：子资源、图片与显式下载完整返回；大子资源不会被截断，也不会因体积被改成 attachment。
