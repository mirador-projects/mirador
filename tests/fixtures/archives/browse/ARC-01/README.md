# ARC-01 · 格式识别、虚拟路径、目录与下载

`root/` 可直接作为 `--root` 启动。夹具由旧压缩包样例会审后复制到本目录，并补充了 `types.zip`、`sample.apk`、`folders.zip` 与少量非归档文件；所有样例路径都在本夹具内，不引用旧夹具目录。

## 覆盖内容

- 支持的归档：`sample.zip`、`sample.tar`、`sample.tar.gz`、`sample.tar.bz2`、`sample.tar.xz`、`sample.7z`、`sample.jar`、`sample.epub`、`sample.cbz`、`sample.apk`。
- tar 别名与大写扩展名：`alias.tgz`、`alias.tbz2`、`alias.tbz`、`alias.txz`、`UPPER.ZIP`、`UPPER.TAR.GZ`、`UPPER.7Z`（别名判断先于 `.tar`）。
- 虚拟路径与目录：`/sample.zip` 无尾斜杠 301、虚拟目录无尾斜杠 301（查询保留）、真实目录 `real.zip/` 优先、真实目录下的 `real.zip/nested-real.zip/` 作为最外层归档、归档根与嵌套容器下载。
- 虚拟文件分发：`types.zip` 内的 Markdown、文本、源码、JSON、HTML/XHTML/XHT、`.mf`、图片、音频、视频、未知二进制；`?raw=1`、`?view=1`、`?download=1` 的差异；HTML/XHTML 同源原字节、无 CSP、无外壳。
- `.epub`、`.jar`、`.apk` 仅作为压缩包浏览（EPUB 不是阅读器，APK/JAR 不执行）；`.mf` 始终是源码页。
- 不支持的扩展名：`archive.rar`、`unsupported.tar.zst`、`word.docx`、`word.zipx`、`plain.gz`、`notes.txt` 保持普通文件，`/x/` 不存在；`word.docx` 本身是合法 ZIP 但扩展名不在白名单。
- 归档内 HTML/XHTML 由浏览器在真实主 origin 验证：原字节、脚本在页内运行、`?raw=1` 为同源源码页；不再有第二 origin 或 Trust 拦截页。归档可用性还覆盖 `plugins.toml` 对应 `ext-archive = false` 关闭归档预览插件后的虚拟路径消失。

## 动态生成与临时目录

- 插件关闭场景在临时配置目录写入 `instances/arc01-noplugin/settings.toml`（`[plugins] ext-archive = false`），不写入夹具。
- 浏览器下载文件与临时配置目录由集成场景创建并清理。
- 浏览器下载使用真实 Chrome 与临时下载目录；不落仓库。

## 运行

```bash
node tests/run-feature.mjs ARC-01
cargo test --test unit_archives arc_01_format_paths
```

规范：[`docs/features/archives/browse/ARC-01.md`](../../../../../docs/features/archives/browse/ARC-01.md)。
