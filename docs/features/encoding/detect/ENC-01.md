---
id: ENC-01
fixture: tests/fixtures/encoding/detect/ENC-01
unit: tests/unit_encoding.rs::detect::enc_01_detection_and_consumption
integration: tests/integration/encoding/detect.mjs
---

# ENC-01 编码检测顺序、解码、标签与预览/搜索

## 行为

### 检测顺序

`mirador::encoding::detect(bytes, allow_utf16_heuristic)` 固定按以下顺序判定，前一步命中即返回：

1. **UTF-32 BOM 拒绝**：`FF FE 00 00`（LE）或 `00 00 FE FF`（BE）直接返回 `None`，不进入预览/解码。`has_utf16_bom` 排除与 UTF-32LE 重叠的 `FF FE 00 00`。BOM-less UTF-32 不猜测。
2. **BOM**：`Encoding::for_bom` 识别 UTF-8、UTF-16LE、UTF-16BE；结果 `bom = true`、`source = Bom`。BOM 优先于 UTF-16 启发式与 UTF-8 校验。
3. **无 BOM UTF-16 启发式**（仅当 `allow_utf16_heuristic = true`）：只看前 `min(len, 4096)` 字节；`len < 8` 不猜；按 `len / 2` 对计算偶位/奇位 NUL 比例：
   - 奇位 NUL 比例 `> 0.30` 且偶位 `< 0.02` → UTF-16LE；
   - 偶位 NUL 比例 `> 0.30` 且奇位 `< 0.02` → UTF-16BE；
   - 其余（包括恰好 `0.30`、另一侧 `0.10` 的污染）不猜。
   启发式在 UTF-8 校验之前，因此 ASCII-heavy 的无 BOM UTF-16 即使字节本身也是合法 UTF-8，也会先被判为 UTF-16；`allow_utf16_heuristic = false` 时同样的字节按 UTF-8 通过。
4. **UTF-8 校验**：`std::str::from_utf8(bytes).is_ok()` → UTF-8、`bom = false`、`source = Utf8`。空文件、短 ASCII、合法中文 UTF-8 都走这里。
5. **chardetng**：以 `Iso2022JpDetection::Allow` 与 `Utf8Detection::Allow` 猜测，`source = Detector`。采样规则：`len <= 64 KiB` 用全部字节；否则找到首个非 ASCII 字节位置 `P`，从 `max(P - 4096, 0)` 起取至多 64 KiB（不超过文件尾）。因此窗口只围绕首个非 ASCII 字节，样本之外的冲突字节不影响猜测。

`decode(bytes, allow)` 先 `detect`：`None` 即返回 `None`；否则 `encoding.decode_with_bom_removal(bytes)`，得到 UTF-8 `text` 与 `had_errors`（插入过 U+FFFD）。`detect_prefix(bytes, allow, truncated)` 供流式 charset 使用：仅当 `truncated = true` 且整段字节的 UTF-8 错误是“尾部不完整”（`error_len().is_none()`）时，把末尾截断的多字节字符裁掉后再检测；无效字节（`error_len` 为 `Some`）不裁。

`Detected::label()` 为编码名，BOM 输入追加 ` BOM`；`Detected::charset()` 只返回编码名（供 `charset=` 参数，永不带 BOM）；`Decoded::label()` 在 `had_errors` 时追加 `（有替换）`。

### 解码的消费入口

- **Markdown 预览**：`load_rendered_doc` 以 `decode(bytes, true)` 解码；正文进入 `render_markdown_with_sourcepos`；页头 `.doc-encoding` 文案为 `Decoded::label()`，`title="检测编码：<label>"`；复制按钮 `data-charset="<检测 charset>"`；行数为 `decoded.text.split('\n').count()`（结尾换行会额外算一行）。UTF-32 BOM 的 `.md` 在 `classify` 阶段已降为二进制，不走预览。超过 `--max-preview` 的 Markdown 直接显示轻量源码页（`data-source-lite="1"`、无 `markdown-body`、无高亮资产、保留 `检测编码` 标签与完整行数），不再渲染、不强制下载；`?download=1` 仍返回原始字节。
- **源码页 / 文本**：`source_page` 同样 `decode(bytes, true)`；页头 `.source-encoding` 与复制按钮规则同预览页；行数同为 `split('\n').count()`，行号由解码后的文本生成。`.mdx`、`.mf` 只走源码页（`.mdx` 不渲染 Markdown），仍解码并显示编码标签。
- **HTML/XHTML 顶层**：主 origin 直接返回原始字节（`text/html` / `application/xhtml+xml`），不强制 charset、不套外壳、不改写 `<meta charset>` 或 XML 声明；`?raw=1` 才在主 origin 走源码页并解码、标注 `检测编码`。`?download=1` 返回原字节附件、无 charset。
- **搜索**：`search_file_group` 对 Markdown 与文本候选（扩展名、文件名或 NUL 嗅探命中，且不超过 `--max-preview`）调用 `decode(bytes, true)` 后逐行匹配；GBK、Shift_JIS、UTF-16 BOM 正文都能命中并展示解码后的片段。命中链接：Markdown → `/path#L<n>`；`.html/.htm/.xhtml/.xht` → `/path?raw=1#L<n>`；其余文本 → `/path#L<n>`。解码返回 `None`（UTF-32 BOM）或文件超过 `--max-preview` 时只保留文件名命中；UTF-32 名称命中是“目录回退”（`href` 指向父目录，根目录样例为 `/`；带 `data-return-dir`、`data-return-file="<文件名>"`、`data-match="name"`），不生成 `#L` 链接。搜索不进入归档；归档文件只按文件名命中。UTF-32 内容不可读，搜索其正文标记无结果。
- **渲染缓存**：`AppState.cache` 以规范化后的文件路径为键，条目保存 `(mtime, size, rel, encoding, charset, lines, html)`；命中要求 `mtime`、`size`、`rel` 三者都相同。修改内容并改变 mtime 或 size 会重新检测编码并生成页面；同一文件经 symlink 别名访问时 `rel` 不同导致缓存未命中，从而按别名的相对路径重写图片等链接。缓存超过 128 条会整体清空。
- **归档内文本**：解压条目的虚拟路径进入同一 `handle_file`/`source_page`/`render_page` 流程；GBK Markdown 渲染并标注 GBK、GBK 文本/源码解码、HTML 条目保持原始顶层语义；`?download=1` 按检测 charset 返回原字节附件。
- **离线包**：`src/offline.rs::read_decoded` 用 `decode(bytes, true)` 读取入口 Markdown、链接 Markdown、链接 HTML 与 CSS；GBK 文档/CSS 在离线包内已解码为 UTF-8 文本（无 U+FFFD），链接文档始终按根内链接图收集（不读根外）。
- **文案与覆盖**：所有编码标签统一写“检测编码：…”，只是检测结果提示，不承诺是文件真实编码；界面没有手动指定/覆盖编码的控件。复制按钮读取 `?download=1` 响应的 `Content-Type` charset，缺失时使用按钮 `data-charset`，再回退 UTF-8，用 `TextDecoder` 解码后写入剪贴板。

## 分支矩阵

| 分支 | 触发条件 | 期望 | 自动化 |
|---|---|---|---|
| UTF-32 BOM | LE `FF FE 00 00` / BE `00 00 FE FF` | `detect`/`decode`/`detect_prefix` 返回 `None`；`has_utf16_bom` 为 false；`.txt/.css/.md` 变 `application/octet-stream`，保留原字节，无外壳、无强制附件 | 单元 + 集成 |
| BOM 优先 | UTF-8 BOM、UTF-16LE/BE BOM、BOM 直后随非法字节 | 识别为 BOM 来源；解码去掉 BOM；标签追加 ` BOM`，charset 不带 BOM；非法字节标 `（有替换）` | 单元 + 集成 |
| BOM-only / 空文件 | 仅 BOM；0 字节文本 | BOM-only 解码为空串；空文件按 UTF-8、1 行 | 单元 + 集成 |
| 无 BOM UTF-16 len<8 | 6 字节 `A\0B\0C\0` | 不猜，走 UTF-8 校验，标签 UTF-8 | 单元 |
| 无 BOM UTF-16 阈值 | 20 字节中奇位 NUL 3/10、4/10，偶位污染 1/10；BE 镜像 | 3/10（恰 0.30）不猜；4/10 且无污染 → UTF-16LE；有偶位 NUL → 不猜；BE 同理 | 单元 |
| 无 BOM UTF-16 窗口 | 前 4096 字节为 `A\0` 对、其后 4096 个 0 | 只看前 4096 字节，仍判 UTF-16LE | 单元 |
| ASCII-heavy 无 BOM | `A\0B\0C\0D\0`、`\0A\0B\0C\0D`，`allow=true/false` | `allow=true` → UTF-16LE/BE、来源 `Utf16Heuristic`；`allow=false` → UTF-8 | 单元 |
| 中文为主无 BOM UTF-16 | “中文内容测试文本” LE/BE，无 BOM | 启发式失败；chardetng 分别给出 `windows-1252` / `windows-1250`（已知边界） | 单元 |
| UTF-8 合法/非法 | 空、短 ASCII、中文 UTF-8；GBK/Shift_JIS 字节 | 合法 → `Utf8` 来源；非法 → `Detector` 来源，GBK / Shift_JIS 解码正确 | 单元 |
| ISO-2022-JP | ISO-2022-JP 全 7-bit 字节 | 先通过 UTF-8 校验，标签 UTF-8，转义序列保持字面（已知边界） | 单元 |
| chardetng 采样 | ≤64 KiB；64 KiB ASCII + GBK 尾；70 KiB 处 GBK + 150 KiB 处 Shift_JIS；100 字节处 GBK + 70 KiB 处 Shift_JIS | 小文件全采样；长 ASCII 前缀从首个非 ASCII 前 4096 起采样，能识别 GBK；窗口外冲突字节不影响；首非 ASCII <4096 时从 0 起取 64 KiB | 单元 |
| 全 ASCII 大文件 | 128 KiB ASCII | UTF-8 校验先通过；chardetng 的“无首非 ASCII”分支在 `detect` 中不可达 | 单元 |
| 前缀截断 | 64 KiB 边界截断 `中` 的第 1/2 字节，`truncated=true/false`；末尾 `0xFF` | 仅截断且尾部不完整时裁剪 → UTF-8；`truncated=false` 或无效字节不裁 → `windows-1252`；完整字符不受影响 | 单元 |
| 标签与 charset | BOM、`（有替换）`、纯编码 | label 含 BOM/替换后缀；charset 永不含 BOM/替换；来源枚举 `Bom/Utf8/Utf16Heuristic/Detector` 均覆盖 | 单元 |
| Markdown 预览标签/行数/复制 | `/gbk.md`、`/sjis.md`、`/utf16le.md`、`/bom_invalid.md` | 正文解码；`.doc-encoding` 文案与 `title="检测编码：…"` 精确；`data-charset` 为无 BOM charset；行数为 `split('\n').count()`；复制内容解码正确并进入已复制状态 | 单元 + 集成 + 浏览器 |
| 源码标签与复制 | `/gbk.txt`、`/gbk.mdx`、`/gbk.mf`、`?raw=1` | `.source-encoding` 与 `data-charset` 正确；`.mdx/.mf` 仅源码；源码页显示 `检测编码：…` 且无手动覆盖控件 | 单元 + 集成 + 浏览器 |
| 复制契约 | 点击 `#copy-file` | 请求 `?download=1`，优先响应 charset（GBK/UTF-16LE 均可解码），缺省用 `data-charset`；剪贴板为解码文本 | 集成 + 浏览器 |
| HTML/XHTML 顶层 | `/gbk.html`、`/gbk.xhtml` | `text/html` / `application/xhtml+xml`、无 charset、无外壳；浏览器按 `<meta charset="gbk">`/XML 声明解码；`<meta charset>` 原样保留；下载原字节无 charset | 单元 + 集成 + 浏览器 |
| HTML/XHTML 源码页 | `/gbk.html?raw=1`、`/gbk.xhtml?raw=1` | 主 origin 源码页（页面 charset UTF-8）解码并标注 GBK，原 HTML 文本转义展示 | 单元 + 集成 + 浏览器 |
| UTF-32 回退 | `/utf32le.md`、`?download=1` | 顶层 `application/octet-stream`、原字节、无 `Content-Disposition`；下载才加 attachment | 单元 + 集成 |
| 渲染缓存 | 同 size 改 mtime；同 mtime 改 size；symlink 别名 | mtime 或 size 变化都重新检测并更新标签/HTML；别名按 `rel` 重写图片链接 | 单元 + 集成 |
| 搜索内容解码 | `q=中文`、`q=编码测试`、`q=日本語` | GBK/UTF-16/Shift_JIS 正文命中并展示解码片段；md 链 `#L`、html/xhtml 链 `?raw=1#L`、其余文本 `#L` | 单元 + 集成 |
| 搜索 UTF-32 回退 | `q=UTF32唯一标记`、`q=utf32le` | 正文标记无结果；名称命中为目录回退（根目录样例 `href="/"`，带 `data-return-file`、`data-match="name"`），无 `#L` | 单元 + 集成 |
| 搜索归档边界 | `q=压缩包唯一正文标记`、`q=bundle` | 归档内正文不参与搜索；归档文件名正常命中 | 单元 + 集成 |
| 搜索超限 | `--max-preview 8`，`q=编码测试` / `q=gbk` | 超限文件不扫正文；名称命中保留且无 `#L` | 单元 + 集成 |
| Markdown 超限轻量 | `--max-preview 8`，`/gbk.md`、`?raw=1`、`?download=1` | 轻量源码、无 `markdown-body`、标签 GBK、完整行数、无高亮；下载原字节 `text/markdown; charset=gbk` + attachment | 单元 + 集成 |
| 归档内文本 | `/bundle.zip/gbk.md`、`/gbk.txt`、`/gbk.html`、`?raw=1`、`?download=1` | Markdown/文本解码并标注 GBK；HTML 条目顶层原字节、源码解码；下载 charset 正确、HTML 无 charset | 单元 + 集成 |
| 离线导出 | GBK 入口/链接 Markdown、链接 HTML、CSS | 离线包内文本已解码为 UTF-8，无 U+FFFD；链接文档进入包 | 单元 + 集成 |
| 文案与覆盖 | 文档/源码页 | 仅“检测编码：…”提示；无手动编码覆盖控件 | 单元 + 集成 + 浏览器 |

## 验证映射

- 夹具：[`tests/fixtures/encoding/detect/ENC-01/README.md`](../../../../tests/fixtures/encoding/detect/ENC-01/README.md)。`root/` 提供可直接启动的 GBK/Shift_JIS/UTF-16/UTF-32/替换字符/`.mdx`/`.mf`/归档/离线入口样例；64 KiB 大文件、缓存改写与离线 zip 在临时副本/运行期生成，不写入仓库。
- 单元测试：`tests/unit_encoding.rs::detect::enc_01_detection_and_consumption`（`cargo test --test unit_encoding`），覆盖检测顺序、BOM/启发式阈值/采样窗口/前缀裁剪、标签与 charset、预览/源码/缓存/搜索/超限/归档/离线。
- 集成测试：`tests/integration/encoding/detect.mjs` 的 `ENC-01`（实现于 `_detect-01.mjs`），用真实二进制、真实 HTTP 与 headless Chrome 验证标签、复制、HTML 顶层原文与源码页、下载、搜索、缓存、超限与离线包。
- 实现入口：[`src/encoding.rs`](../../../../src/encoding.rs)（`detect`、`decode`、`detect_prefix`、`detection_sample`、`utf16_without_bom`、`Detected`、`Decoded`）、[`src/server/content.rs`](../../../../src/server/content.rs)（`load_rendered_doc`、`doc_page_head`、`serve_file`）、[`src/server/source.rs`](../../../../src/server/source.rs)（`source_page`、`source_page_head`）、[`src/server/search.rs`](../../../../src/server/search.rs)（`search_file_group`、`search_text_candidate`、`sniff_text_sync`、`search_group_html`）、[`src/server/mime.rs`](../../../../src/server/mime.rs)（`classify`、`sniff_text`）；归档 `/bundle.zip/*` 走 [`src/server/routing.rs`](../../../../src/server/routing.rs) 的 `handle_file` 与 [`src/server/browse.rs`](../../../../src/server/browse.rs)，离线读取在 [`src/offline.rs`](../../../../src/offline.rs)（`read_decoded`、`build_page_entries`），复制在 [`web/src/islands/filetools.ts`](../../../../web/src/islands/filetools.ts)（`mountCopy`、`headerCharset`、`decodeCopiedBytes`）。
- 前端：`web/src/islands/filetools.ts` 的复制逻辑只消费 HTTP charset/`data-charset`，不单独推断编码。

## 实现入口

- 检测/解码：`src/encoding.rs`。
- 预览与源码：`src/server/content.rs`、`src/server/source.rs`、`src/server/routing.rs`。
- 搜索：`src/server/search.rs`。
- 分类/嗅探：`src/server/mime.rs`。
- 归档：`src/server/browse.rs`、`src/server/routing.rs`。
- 离线：`src/offline.rs`。
- 复制：`web/src/islands/filetools.ts`。

## 已知边界

- **无 BOM UTF-16 启发式很保守**：只有 ASCII-heavy 且 NUL 集中在同一奇偶位才识别；中文为主的 UTF-16 没有 BOM 时不会被识别，实测 LE 误判为 `windows-1252`、BE 误判为 `windows-1250`，页面按单字节编码显示乱码。如需可靠结果，源文件应带 BOM 或使用 UTF-8。
- **BOM-less UTF-32 不保证**：只拒绝显式 UTF-32 BOM；`A\0\0\0B\0\0\0` 这类字节本身是合法 UTF-8（含 NUL），会被当作 UTF-8 源码页。UTF-32 的实际支持范围仅限“带 BOM 时按二进制处理”。
- **ISO-2022-JP 不会被解码**：它全为 7-bit ASCII，UTF-8 校验先通过，标签为 UTF-8，转义序列原样展示。`Iso2022JpDetection::Allow` 只在输入含非法 UTF-8 字节时可能参与猜测，此时 chardetng 通常落到单字节编码。
- **检测是启发式，短样本可能误判**：同一编码的短内容（例如很短的 GBK XML/JSON/MDX）chardetng 可能给出 `windows-1251`、`windows-1254` 等；标签只承诺“检测编码”，不承诺真实编码。夹具与测试使用信息量足够的中文样例。界面没有手动覆盖编码的入口，误判时只能改文件或换编码另存。
- **UTF-32 的“回退二进制”是内联 `application/octet-stream`**：主 origin 顶层响应无 `Content-Disposition`，由浏览器自行决定下载/显示；只有 `?download=1` 才强制 `attachment`。`load_rendered_doc`/`source_page` 中 `decode` 返回 `None` 时还有一层 `attachment` 回退，但正常路由在 `classify`/嗅探阶段已把 UTF-32 BOM 归为二进制，通常不会走到。
- **复制依赖下载头**：复制按钮优先用 `?download=1` 响应头里的 charset，而该 charset 来自 64 KiB 流式窗口（见 ENC-02）；当 GBK 文件前 64 KiB 全为 ASCII、GBK 正文在后面时，响应头是 `utf-8`，复制会把原始 GBK 字节按 UTF-8 解码而乱码，尽管预览/源码标签正确显示 GBK。这是当前实现的不一致，测试按实测锁定。
- **缓存键不含内容哈希**：仅 `(rel, mtime, size)`；若内容被改写但 mtime 与 size 恰好不变，会继续复用旧的编码标签与 HTML。缓存超过 128 条整体清空。
- **搜索对 UTF-32 名称命中是目录回退**：结果标题仍标“文档/源码”，但 `href` 指向父目录（根目录样例为 `/`）并携带 `data-return-file`，不能直接打开该二进制文件；这是避免直接链接二进制下载的现有取舍，UX 上可能显得跳回目录。
- **超限 Markdown 仍整文件解码**：轻量源码模式只关闭渲染/高亮/查找，仍完整 `decode` 并输出全文；超大 GBK 文件的解码成本与体积成正比。
- **离线包会改写生成页的 charset**：离线 HTML/页面统一为 UTF-8 输出（`normalize_html_charset`），因此“顶层 HTML 不改写 charset”只适用于在线服务，不适用于离线导出。
