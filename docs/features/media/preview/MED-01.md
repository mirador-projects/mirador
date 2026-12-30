---
id: MED-01
fixture: tests/fixtures/media/preview/MED-01
unit: tests/unit_media.rs::preview::med_01_identity_bytes_mime_security
integration: tests/integration/media/preview.mjs
---

# MED-01 媒体识别、原字节、MIME 与安全边界

## 行为

目录文件行按扩展名（大小写不敏感）识别媒体类型：`image` 为 `png/jpg/jpeg/gif/webp/avif/bmp/ico/svg`，`video` 为 `mp4/m4v/webm/ogv/mov`，`audio` 为 `mp3/wav/ogg/oga/flac/m4a/aac/opus`。扩展分类的唯一来源是 `src/file_types.rs`（`class_for_name`/`FileClass`、`media_kind`、`is_image_extension`、`is_html_extension`、`html_mime_for_ext`）：目录行、导航、`src/server/mime.rs::classify` 与 `media_files.rs` 薄封装共用该查询，登记表之外的图标类扩展（如 `tif/heic/m4b/avi`）不是媒体行；真实二进制按普通二进制返回，文本样字节走普通文本嗅探（D3 的强制二进制范围仅登记表中的图片/音视频）。媒体识别固定内置（无插件开关），媒体行始终输出 `data-media="image|video|audio"`、`data-media-src`、`data-media-name`；`data-media-src` 保留目录相对路径并做 URL 段编码，`data-media-name` 做 HTML 转义。媒体行不是源码入口：行内只有下载与更多操作，不出现 `?raw=1`；`.xhtml` 是 HTML 文档（保留源码入口，不是媒体），`.svg` 是 `image`，PDF 是浏览器原生二进制但不是媒体行。

真实二进制媒体直接流式返回原字节：图片、音视频、SVG 与 PDF 都不被嗅探、转码或注入外壳；扩展先由 `src/file_types.rs` 归类为 `Image`/`Video`/`Audio`/`Pdf`，MIME 再由扩展名统一给出（图片/音视频走 `guess_binary_mime`，PDF 固定 `application/pdf`；`png→image/png`、`jpg/jpeg→image/jpeg`、`gif→image/gif`、`webp→image/webp`、`avif→image/avif`、`bmp→image/bmp`、`ico→image/x-icon`、`svg→image/svg+xml`、`mp4→video/mp4`、`m4v→video/x-m4v`、`webm→video/webm`、`ogv→video/ogg`、`mov→video/quicktime`、`mp3→audio/mpeg`、`wav→audio/wav`、`ogg/oga/opus→audio/ogg`、`flac→audio/flac`、`m4a→audio/m4a`、`aac→audio/aac`、`pdf→application/pdf`）。响应为 `no-store`、`nosniff`，媒体无 `charset`；`HEAD` 保留 `Content-Length` 与 MIME 而省略响应体；`?download=1` 强制 `Content-Disposition: attachment`，MIME、CSP 与原字节不变。

安全边界：媒体直接在主 origin 返回原字节，不重定向、不插页；SVG 直开始终带 `Content-Security-Policy: sandbox allow-top-navigation-by-user-activation`，其内部脚本被沙箱阻止；页面里通过 `<img>` 嵌入 SVG 不受影响（目录/文档 CSP 允许 `img-src 'self' https: data:` 与 `media-src 'self' https: data:`），SVG 不会被直接注入页面。

`--max-preview` 只影响需要服务端处理的文档/源码/文本（超限时文本/源码进入轻量源码页，Markdown 超限走轻量源码或原文），媒体仍原字节内联且可进媒体查看器。压缩包虚拟目录内的媒体同样带媒体行标记并可直取原字节。媒体查看器是主站页面启动时挂载的全局服务，不是页面岛，无插件关闭分支；文件本身始终按原字节服务。

`Accept: */*` 与普通导航都返回原字节与 MIME；当前不支持字节范围：请求带 `Range` 仍返回 `200` 全量响应，不返回 `206`、不带 `Content-Range`，也不输出 `Accept-Ranges`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 图片扩展映射 | `png/jpg/jpeg/gif/webp/avif/bmp/ico/svg` | 行 `data-media=image`，MIME 与扩展名对应 | 单元 + 集成 |
| 视频扩展映射 | `mp4/m4v/webm/ogv/mov` | 行 `data-media=video`，行源为文件路径 | 单元 + 集成 |
| 音频扩展映射 | `mp3/wav/ogg/oga/flac/m4a/aac/opus` | 行 `data-media=audio` | 单元 + 集成 |
| 大小写扩展 | `UPPER.PNG`、`Mixed.JpG`、`UPPER.MP4`、`Mixed.WaV` | 类型与 MIME 与对应小写一致 | 单元 + 集成 |
| 特殊文件名 | `A&B 图.png`、`space name.png` | 名称 HTML 转义；源路径段编码空格/中文，保留 `&` | 单元 + 集成 |
| 非媒体扩展 | `.xhtml`、`.pdf`、`.txt`、`.md`、`.zip` | 无 `data-media`；`.xhtml` 保留 `?raw=1`；`.svg` 是 image | 单元 + 集成 |
| 媒体行源码入口 | 任意媒体行 | 行内无 `?raw=1`；仅下载与更多操作 | 单元 + 集成 |
| 媒体查看器非页面岛 | 目录、Markdown、源码、归档、错误页 | 页面清单均不含 `media`；媒体行与 `a.zoom` 标记保留 | 单元 |
| 格式化器全关 | 全部可选格式化器被禁用 | 目录与归档媒体行、原字节与 SVG/下载行为不变；无 `media` 岛 | 单元 |
| 原字节直发 | 图片/音视频/SVG/PDF 真实二进制 | 响应体逐字节等于文件，MIME 不变、无 charset、无外壳 | 单元 + 集成 |
| 文本样图片 | 文本字节的 `fake.png` | 仍以 `image/png` 原字节返回，不嗅探 | 单元 + 集成 |
| 文本样音视频 | 无 NUL 的 `textlike.mp4` | 音视频扩展强制按媒体二进制原字节返回（MIME 对应、不嗅探、不出现源码页） | 单元 + 集成 |
| 登记扩展一致性 | `file_types::entries()` 的全部扩展 + 未知扩展 | 每个登记扩展在目录行 `data-media`/`?raw=1`、导航 `file_kind`/`media`/`loading_scene`、直接响应 MIME/原字节与 `?download=1` MIME 上与登记分类一致；未知扩展保持嗅探/回退；`.shtml` 是源码不是 HTML 文档 | 单元 |
| HEAD/下载 | `HEAD /pixel.png`；`?download=1` | HEAD 空体+长度；下载为附件且字节/MIME/CSP 不变 | 单元 + 集成 |
| SVG 安全 | 直开 `evil.svg`；`<img>` 嵌入；下载 | 直开 sandbox CSP 且脚本不执行；嵌入正常显示；下载保持 CSP | 单元 + 集成 |
| 主 origin 直出 | 直取图片/音视频/PDF/SVG | 200 原字节，无 302/插页，SVG 仍有 CSP | 单元 + 集成 |
| max-preview | `--max-preview 64` | 大媒体仍 200 原字节内联；`big.md`/`big.txt` 进轻量源码页 | 单元 + 集成 |
| 归档内媒体 | `bundle.zip` 内图片/音频 | 虚拟目录行带 `data-media` 与 `/bundle.zip/...` 源；内层返回原字节 | 单元 + 集成 |
| Accept 与 Range | `Accept: */*`；`Range: bytes=0-9` | `*/*` 原字节；Range 仍 200 全量，无 206/Range 头 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/media/preview/MED-01/README.md`](../../../../tests/fixtures/media/preview/MED-01/README.md)（真实 PNG/JPG/GIF/WebP/AVIF/BMP/ICO/SVG、WAV/MP3/OGG/FLAC/M4A/AAC/Opus、MP4/M4V/WebM/OGV/MOV，另含伪媒体、SVG、归档与小样例）。
- 单元测试：[`tests/unit/media/preview/med_01_identity_bytes_mime_security.rs`](../../../../tests/unit/media/preview/med_01_identity_bytes_mime_security.rs)，覆盖 22 种扩展及大小写映射、行属性与转义、真实路由下的原字节/MIME/HEAD/下载、SVG CSP、Range、max-preview、归档、媒体查看器非页面岛与格式化器全关时媒体行不变，并用表驱动测试遍历 `file_types::entries()` 校验登记扩展在行/导航/MIME/下载分类上的一致性与未知扩展回退。
- 集成测试：[`tests/integration/media/preview.mjs`](../../../../tests/integration/media/preview.mjs) 的 `MED-01`（实现于 `_preview-med01.mjs`），用真实二进制、真实配置目录与真实 Chrome 复验上述 HTTP 分支及 SVG 直开/嵌入、归档内媒体与媒体直开。
- 实现入口：[`src/file_types.rs`](../../../../src/file_types.rs)（`FileClass`、`class_for_name`、`media_kind`、`is_image_extension`、`is_html_extension`、`html_mime_for_ext`；MED-01 扩展表唯一来源）、[`src/server/media_files.rs`](../../../../src/server/media_files.rs)（`media_kind` 薄封装）、[`src/server/browse/rows.rs`](../../../../src/server/browse/rows.rs)（`file_row_html` 媒体行属性）、[`src/server/mime.rs`](../../../../src/server/mime.rs)（`classify`、`guess_binary_mime`）、[`src/server/nav.rs`](../../../../src/server/nav.rs)（`nav_file_kind`、`nav_link_scene`、`media`）、[`src/server/html_files.rs`](../../../../src/server/html_files.rs)（`is_html_path`/`html_mime` 薄封装）、[`src/server/content.rs`](../../../../src/server/content.rs)（`serve_file`、SVG CSP、`stream_file`）、[`src/server/file_service.rs`](../../../../src/server/file_service.rs)（`--max-preview`/归档分流、`?download=1`）、[`src/server/page.rs`](../../../../src/server/page.rs)（`page_islands`，不含 `media`）、[`src/server/http.rs`](../../../../src/server/http.rs)（文件响应头）。

## 已知边界

- **无 Range 支持**：`Range` 请求返回 `200` 全量响应，不返回 `206`，无 `Content-Range`/`Accept-Ranges`。大视频拖动在当前实现下仍由浏览器整文件缓存决定；这是当前边界，不是测试遗漏。
- **SVG 直开与嵌入**：SVG 直开始终带 sandbox CSP；`?download=1` 仍带该 CSP。页面内以 `<img>` 嵌入 SVG 不受影响，且 SVG 内脚本不会在页面上下文执行（SVG 不会被内联进 HTML）。SVG 仍是图片行，不提供源码入口。
- **`--max-preview` 边界**：媒体不进入轻量源码模式，也不因超限转为附件；只有显式 `?download=1` 才返回附件。
- 自动化在关闭弹层后调用 `Page.bringToFront`：headless Chrome 在 `<dialog>` 关闭后会把页面降为后台，导致后续鼠标事件延迟约 5 秒并节流媒体元数据；这是测试环境行为，不是产品行为。
