---
id: MED-01
fixture: tests/fixtures/media/preview/MED-01
unit: tests/unit_media.rs::preview::med_01_identity_bytes_mime_security
integration: tests/integration/media/preview.mjs
---

# MED-01 媒体识别、原字节、MIME 与安全边界

## 行为

目录文件行按扩展名（大小写不敏感）识别媒体类型：`image` 为 `png/jpg/jpeg/gif/webp/avif/bmp/ico/svg`，`video` 为 `mp4/m4v/webm/ogv/mov`，`audio` 为 `mp3/wav/ogg/oga/flac/m4a/aac/opus`。仅在媒体插件（`ext-media`，提供 `ext.media` 预览与 `media` 岛）启用时，媒体行输出 `data-media="image|video|audio"`、`data-media-src`、`data-media-name`；`data-media-src` 保留目录相对路径并做 URL 段编码，`data-media-name` 做 HTML 转义。媒体行不是源码入口：行内只有下载与更多操作，不出现 `?raw=1`；`.xhtml` 是 HTML 文档（保留源码入口，不是媒体），`.svg` 是 `image`，PDF 是浏览器原生二进制但不是媒体行。

真实二进制媒体直接流式返回原字节：图片、音视频、SVG 与 PDF 都不被嗅探、转码或注入外壳；MIME 由扩展名决定（`png→image/png`、`jpg/jpeg→image/jpeg`、`gif→image/gif`、`webp→image/webp`、`avif→image/avif`、`bmp→image/bmp`、`ico→image/x-icon`、`svg→image/svg+xml`、`mp4→video/mp4`、`m4v→video/x-m4v`、`webm→video/webm`、`ogv→video/ogg`、`mov→video/quicktime`、`mp3→audio/mpeg`、`wav→audio/wav`、`ogg/oga/opus→audio/ogg`、`flac→audio/flac`、`m4a→audio/m4a`、`aac→audio/aac`、`pdf→application/pdf`）。响应为 `no-store`、`nosniff`，媒体无 `charset`；`HEAD` 保留 `Content-Length` 与 MIME 而省略响应体；`?download=1` 强制 `Content-Disposition: attachment`，MIME、CSP 与原字节不变。

安全边界：媒体直接在主 origin 返回原字节，不重定向、不插页；SVG 直开始终带 `Content-Security-Policy: sandbox allow-top-navigation-by-user-activation`，其内部脚本被沙箱阻止；页面里通过 `<img>` 嵌入 SVG 不受影响（目录/文档 CSP 允许 `img-src 'self' https: data:` 与 `media-src 'self' https: data:`），SVG 不会被直接注入页面。

`--max-preview` 只影响需要服务端处理的文档/源码/文本（超限时文本/源码进入轻量源码页，Markdown 超限走轻量源码或原文），媒体仍原字节内联且可进预览岛。压缩包虚拟目录内的媒体同样带媒体行标记并可直取原字节。全局搜索按文件名可以命中媒体（图片、音频、视频）。媒体插件关闭后目录与归档行不再有 `data-media`，目录、文档与归档都不再挂 `media` 岛，但文件本身仍按原字节服务。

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
| 原字节直发 | 图片/音视频/SVG/PDF 真实二进制 | 响应体逐字节等于文件，MIME 不变、无 charset、无外壳 | 单元 + 集成 |
| 文本样图片 | 文本字节的 `fake.png` | 仍以 `image/png` 原字节返回，不嗅探 | 单元 + 集成 |
| 文本样音视频 | 无 NUL 的 `textlike.mp4` | 当前被文本嗅探为源码页（已知边界，见下） | 单元 + 集成 |
| HEAD/下载 | `HEAD /pixel.png`；`?download=1` | HEAD 空体+长度；下载为附件且字节/MIME/CSP 不变 | 单元 + 集成 |
| SVG 安全 | 直开 `evil.svg`；`<img>` 嵌入；下载 | 直开 sandbox CSP 且脚本不执行；嵌入正常显示；下载保持 CSP | 单元 + 集成 |
| 主 origin 直出 | 直取图片/音视频/PDF/SVG | 200 原字节，无 302/插页，SVG 仍有 CSP | 单元 + 集成 |
| max-preview | `--max-preview 64` | 大媒体仍 200 原字节内联；`big.md`/`big.txt` 进轻量源码页 | 单元 + 集成 |
| 媒体插件关闭 | `plugins.toml` `ext-media=false` | 目录/归档无 `data-media`、无 `media` 岛；文件仍原字节 | 单元 + 集成 |
| 归档内媒体 | `bundle.zip` 内图片/音频 | 虚拟目录行带 `data-media` 与 `/bundle.zip/...` 源；内层返回原字节 | 单元 + 集成 |
| 搜索名称命中 | `q=pixel/tone/clip` | 搜索结果命中并链接对应媒体文件 | 单元 + 集成 |
| Accept 与 Range | `Accept: */*`；`Range: bytes=0-9` | `*/*` 原字节；Range 仍 200 全量，无 206/Range 头 | 单元 + 集成 |
| 媒体插件禁用后的 Markdown | 含 `a.zoom` 的文档 | 无 `media` 岛；`a.zoom` 标记仍在，链接可回退到原图 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/media/preview/MED-01/README.md`](../../../../tests/fixtures/media/preview/MED-01/README.md)（真实 PNG/JPG/GIF/WebP/AVIF/BMP/ICO/SVG、WAV/MP3/OGG/FLAC/M4A/AAC/Opus、MP4/M4V/WebM/OGV/MOV，另含伪媒体、SVG、归档与小样例）。
- 单元测试：[`tests/unit/media/preview/med_01_identity_bytes_mime_security.rs`](../../../../tests/unit/media/preview/med_01_identity_bytes_mime_security.rs)，覆盖 22 种扩展及大小写映射、行属性与转义、真实路由下的原字节/MIME/HEAD/下载、SVG CSP、Range、max-preview、归档、搜索与插件关闭。
- 集成测试：[`tests/integration/media/preview.mjs`](../../../../tests/integration/media/preview.mjs) 的 `MED-01`（实现于 `_preview-med01.mjs`），用真实二进制、真实配置目录与真实 Chrome 复验上述 HTTP 分支及 SVG 直开/嵌入、归档内媒体、媒体直开与插件关闭回退。
- 实现入口：[`src/plugins/media.rs`](../../../../src/plugins/media.rs)（`media_kind`、`ext-media` 贡献）、[`src/server/browse.rs`](../../../../src/server/browse.rs)（`file_row_html` 媒体行属性）、[`src/server/mime.rs`](../../../../src/server/mime.rs)（`classify`、`image_mime`、`join_href`）、[`src/server/content.rs`](../../../../src/server/content.rs)（`serve_file`、SVG CSP、`stream_file`）、[`src/server/routing.rs`](../../../../src/server/routing.rs)（`--max-preview`/归档分流、`?download=1`）、[`src/server/page.rs`](../../../../src/server/page.rs)（媒体岛清单）、[`src/server/http.rs`](../../../../src/server/http.rs)（文件响应头）。

## 已知边界

- **文本样音视频被嗅探为源码页（疑似产品缺陷）**：图片扩展由扩展名直接判为二进制，但音频/视频扩展没有强制二进制。若 `.mp4`/`.wav` 等文件的内容不含 NUL 字节（纯文本），`sniff_text` 会判为文本并返回 `text/html` 源码页；目录仍标记 `data-media`，预览岛会加载失败。真实二进制媒体不受影响。本次未修改生产代码，仅以测试固定当前行为，待产品确认是否应让媒体扩展强制二进制。
- **无 Range 支持**：`Range` 请求返回 `200` 全量响应，不返回 `206`，无 `Content-Range`/`Accept-Ranges`。大视频拖动在当前实现下仍由浏览器整文件缓存决定；这是当前边界，不是测试遗漏。
- **SVG 直开与嵌入**：SVG 直开始终带 sandbox CSP；`?download=1` 仍带该 CSP。页面内以 `<img>` 嵌入 SVG 不受影响，且 SVG 内脚本不会在页面上下文执行（SVG 不会被内联进 HTML）。SVG 仍是图片行，不提供源码入口。
- **`--max-preview` 边界**：媒体不进入轻量源码模式，也不因超限转为附件；只有显式 `?download=1` 才返回附件。
- **媒体插件关闭**：服务端仍按扩展返回原字节；`a.zoom` 的渲染由 Markdown 渲染器产生，不依赖媒体插件，但缺少 `media` 岛时点击回退为普通链接导航。
- 自动化在关闭弹层后调用 `Page.bringToFront`：headless Chrome 在 `<dialog>` 关闭后会把页面降为后台，导致后续鼠标事件延迟约 5 秒并节流媒体元数据；这是测试环境行为，不是产品行为。
