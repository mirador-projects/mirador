# MED-01 夹具：媒体识别、原字节、MIME 与安全边界

- 规范：[`docs/features/media/preview/MED-01.md`](../../../../../docs/features/media/preview/MED-01.md)
- 场景：`node tests/run-feature.mjs MED-01`（集成脚本 `tests/integration/media/preview.mjs`）
- 单元：`cargo test --test unit_media`（`med_01_identity_bytes_mime_security`）

## root/ 内容

真实小样例（可直接作为 `--root` 启动）：

- 图片：`pixel.png`（64×64）、`sample.png`（120×120）、`sample.jpg`/`sample.jpeg`、`sample.gif`、`sample.webp`、`sample.avif`、`sample.bmp`、`sample.ico`、`sample.svg`、`evil.svg`（内含脚本，用于验证 sandbox CSP 与 `<img>` 嵌入）。
- 视频：`clip.mp4`（320×180，真实 H.264）、`clip.m4v`、`clip.webm`（VP8）、`clip.ogv`、`clip.mov`。
- 音频：`tone.wav`（0.4s PCM）、`tone.mp3`、`tone.ogg`、`tone.oga`、`tone.flac`、`tone.m4a`、`tone.aac`、`tone.opus`。
- 非媒体：`sample.pdf`、`embed.xhtml`（含脚本与相对图片）、`notes.txt`、`readme.md`、`big.md`/`big.txt`（超过小 `--max-preview` 阈值的轻量源码样本）。
- 边界样例：`fake.png`（文本字节的图片扩展）、`textlike.mp4`（文本字节的音视频扩展，记录当前嗅探边界）、`UPPER.PNG`/`Mixed.JpG`/`UPPER.MP4`/`Mixed.WaV`（大小写扩展）、`A&B 图.png`（名称转义与源路径编码）。
- 归档：`bundle.zip`（包含 `pixel.png`、`tone.wav`），用于归档虚拟目录媒体行与原字节。
- `svg-embed.md`：Markdown 通过 `<img>` 嵌入 `evil.svg`，验证嵌入不受直开 sandbox CSP 影响。

## 覆盖分支

扩展名到 `image/video/audio` 的映射、大小写、`data-media*` 三属性与 HTML/路径编码、媒体行无 `?raw=1`、`.xhtml` 非媒体但保留源码入口、`.svg` 是 image、PDF 非媒体、真实二进制原字节与 MIME 直发、伪媒体嗅探边界、`HEAD`/`Content-Disposition`/charset、SVG 直开 sandbox CSP 与 `?download=1`、`<img>` 嵌入、`--max-preview` 不影响媒体且媒体不进入轻量源码模式、媒体插件关闭（`ext-media=false`，场景在临时配置目录写入 `plugins.toml`，不在仓库生成）、归档内媒体、搜索按名称命中、`Accept: */*`、`Range` 当前返回 200 全量且无 `Accept-Ranges`。

## 运行与清理

```bash
cargo test --test unit_media
node tests/run-feature.mjs MED-01
```

`--max-preview 64`、`ext-media=false` 的配置与临时根由集成场景在临时目录生成并清理；夹具源文件只读。音视频是否可解码取决于浏览器，本场景对媒体识别/原字节/MIME 做确定性断言，不依赖每个平台解码一致。
