# ENC-02 · raw/下载/子资源 charset 与二进制嗅探

`root/` 是一套可直接作为 `--root` 启动的文本/二进制样例，用于验证流式 charset、下载与子资源 MIME、HTML/XHTML 不强制 charset、`--max-preview` 与无扩展名 NUL 嗅探。

## 覆盖内容

- **GBK 家族**：`gbk.md`、`gbk.txt`、`gbk.css`、`gbk.js`、`gbk.json`、`gbk.xml`、`gbk.mf`、`gbk.html`（`<meta charset="gbk">`）、`gbk.xhtml`、`gbk.xht`（XML 声明 `encoding="gbk"`）。用于下载（`classify` MIME）与子资源（`raw_mime` + 检测 charset）的对照。
- **UTF-16 / UTF-32**：`utf16le.txt`、`utf16be.txt`、`utf32le.txt`、`utf32be.txt`、`utf32le.css`、`utf32le.md`。
- **无扩展名嗅探**（512 字节 NUL 边界，本夹具自带样例）：`noext_empty`、`noext_text`、`noext_gbk`、`noext_nul_at_0`、`noext_nul_at_511`、`noext_nul_at_512`、`noext_nul_at_5000`、`noext_random`；以及夹具自带的 `noext_utf16`（UTF-16LE BOM）与 `noext_utf32`（UTF-32LE BOM）。二进制格式的无扩展名副本：`noext_elf`、`noext_macho`、`noext_png`（前 512 字节含 NUL → 二进制）与 `noext_pdf`（前 512 字节无 NUL → 实测判为文本源码页，锁定 NUL-only 嗅探的边界）。
- **`.manifests` / `.mf`**：`sample.manifests`（未知扩展名、纯文本）、`manifests_bin.manifests`（NUL）、`manifests_utf16.manifests`（UTF-16 BOM，未知扩展名不接受 BOM 判文本）；`manifest.mf`（GBK）、`mf_utf16.mf`（UTF-16LE BOM）、`mf_utf32.mf`（UTF-32 BOM）。
- **未知扩展名**：`unknown_text.unknown`、`unknown_bin.unknown`、`blob.bin`。
- **二进制/媒体**：`real.png`、`real.pdf`、`fake.elf`、`fake.macho`（历史小样例规范化复制，样例头部含 NUL）、`icon.svg`。
- **HTML/XHTML 顶层原文**：`gbk.html`、`gbk.xhtml`、`gbk.xht`；`<meta charset>` 与 XML 声明保持原样。
- **`--max-preview` 大子资源**：集成/单元场景在临时夹具副本动态生成 `big.css`、`big.js`、`big.json`、`big.md`、`big.txt`、`big.html`、`big.png`（均大于 1024 字节），验证子资源/图片不受限制、直接导航轻量。
- **charset 决策**：运行期动态生成 `late-gbk.txt`（前 64 KiB ASCII + GBK 尾；下载/子资源/源码统一报告 GBK）、`boundary-utf8.css`（UTF-8 字符跨 64 KiB 边界）、`large-gbk.css`（从头部即 GBK 且 >64 KiB）、`large-utf16.txt`（UTF-16LE BOM 且 >64 KiB）。

## 动态生成 / 临时改写

大文件与临时配置目录都在单元/集成运行期生成或启动；仓库内只保存小样例。集成场景用原始 socket 发送精确的 `Accept`/`Sec-Fetch-*`/`Accept-Encoding` 头。

## 运行

```bash
# 自动化
cargo test --test unit_encoding
node tests/run-feature.mjs ENC-01 ENC-02
node tests/check-feature-map.mjs --category encoding

# 手动预览（主 origin）
cargo build --release
MIRADOR_CONFIG_DIR=/tmp/mirador-encoding-config \
  ./target/release/mirador run encoding \
  --root tests/fixtures/encoding/detect/ENC-02/root --port 8003
curl -sI 'http://127.0.0.1:8003/gbk.css?download=1'        # text/plain; charset=gbk
curl -sI -H 'Sec-Fetch-Dest: style' 'http://127.0.0.1:8003/gbk.css'  # text/css; charset=gbk
curl -sI 'http://127.0.0.1:8003/gbk.html'                  # text/html（无 charset）
curl -sI 'http://127.0.0.1:8003/noext_nul_at_511'          # application/octet-stream
```

## 清理

集成场景使用临时夹具副本与临时配置目录，结束时自行清理；手动预览时停止服务并释放临时 `MIRADOR_CONFIG_DIR`。

规范：[`docs/features/encoding/detect/ENC-02.md`](../../../../../docs/features/encoding/detect/ENC-02.md)。
