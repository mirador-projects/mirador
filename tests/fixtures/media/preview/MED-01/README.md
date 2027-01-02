# MED-01 夹具：媒体识别、原字节、MIME 与安全边界

- 规范：[`docs/features/media/preview/MED-01.md`](../../../../../docs/features/media/preview/MED-01.md)
- 场景：`node tests/run-feature.mjs MED-01`（集成脚本 `tests/integration/media/preview.mjs`）
- 单元：`cargo test --test unit_media`（`med_01_identity_bytes_mime_security`）

## root/ 内容

真实小样例（可直接作为 `--root` 启动）：

- 图片：`pixel.png`（64×64）、`sample.jpg`/`sample.jpeg`、`sample.gif`、`sample.webp`、`sample.avif`、`sample.bmp`、`sample.ico`、`sample.svg`、`evil.svg`（内含脚本，用于验证 sandbox CSP 与 `<img>` 嵌入）。
- 视频：`clip.mp4`（320×180，真实 H.264）、`clip.m4v`、`clip.webm`（VP8）、`clip.ogv`、`clip.mov`。
- 音频：`tone.wav`（0.4s PCM）、`tone.mp3`、`tone.ogg`、`tone.oga`、`tone.flac`、`tone.m4a`、`tone.aac`、`tone.opus`。
- 非媒体：`sample.pdf`、`embed.xhtml`（含脚本与相对图片）、`notes.txt`、`readme.md`、`big.md`/`big.txt`（超过小 `--max-preview` 阈值的轻量源码样本）。
- 边界样例：`fake.png`（文本字节的图片扩展）、`textlike.mp4`（文本字节的音视频扩展，验证强制按媒体二进制原字节返回、不再嗅探）、`UPPER.PNG`/`Mixed.JpG`/`UPPER.MP4`/`Mixed.WaV`（大小写扩展）、`A&B 图.png`（名称转义与源路径编码）。
- 归档：`bundle.zip`（包含 `pixel.png`、`tone.wav`），用于归档虚拟目录媒体行与原字节。
- `unsupported/` 子目录（不计入根列表的 30 个媒体行）：`book.m4b`、`clip.avi`、`clip.mkv`、`photo.heic`、`scan.tif`、`tone.wma`（Binary 类且扩展 MIME 为 image/audio/video，行与导航标记 `data-media="unsupported"`，图标/类/原字节/MIME 不变）；`sample.pdf`（PDF 非媒体）；`notes.txt`（文本非媒体）；`note.ts`、`note.mts`（文本类型，即使 `mime_guess` 映射为视频 MIME 也不是媒体）。媒体类占位文件与 `sample.pdf` 含 NUL/二进制字节按原字节返回；`notes.txt`/`note.ts`/`note.mts` 为普通文本内容。
- `svg-embed.md`：Markdown 通过 `<img>` 嵌入 `evil.svg`，验证嵌入不受直开 sandbox CSP 影响。

## 覆盖分支

扩展名到 `image/video/audio` 的映射、大小写、`data-media*` 三属性与 HTML/路径编码、媒体行无 `?raw=1`、`.xhtml` 非媒体但保留源码入口、`.svg` 是 image、PDF 非媒体、真实二进制原字节与 MIME 直发、伪媒体嗅探边界、`HEAD`/`Content-Disposition`/charset、SVG 直开 sandbox CSP 与 `?download=1`、`<img>` 嵌入、`--max-preview` 不影响媒体且媒体不进入轻量源码模式、归档内媒体、`Accept: */*`、`Range` 当前返回 200 全量且无 `Accept-Ranges`；`unsupported/` 的 `scan.tif`/`photo.heic`/`clip.avi`/`clip.mkv`/`tone.wma`/`book.m4b` 行与导航标记 `unsupported`、图标与 `file_kind`/`loading_scene` 不变、无 `?raw=1`、直接响应仍为原字节与扩展 MIME、下载仍为附件、`note.ts`/`note.mts` 与 `notes.txt`/`sample.pdf` 无 `data-media`。媒体识别固定内置（无插件开关），不设关闭场景。

## 运行与清理

```bash
cargo test --test unit_media
node tests/run-feature.mjs MED-01
```

`--max-preview 64` 的配置与临时根由集成场景在临时目录生成并清理；夹具源文件只读。音视频是否可解码取决于浏览器，本场景对媒体识别/原字节/MIME 做确定性断言，不依赖每个平台解码一致。
