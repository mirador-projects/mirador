# ENC-01 · 编码检测顺序、解码、标签与预览

`root/` 是一套可直接作为 `--root` 启动的小型编码样例，覆盖检测顺序、BOM/替换、无 BOM UTF-16 启发式、UTF-32 回退，以及预览、源码、缓存与离线导出的消费路径。

## 覆盖内容

GBK/UTF-16/UTF-32 样例沿用既有编码夹具的文本语义，并按检测稳定性规范化（GBK CSS/JSON/XML 等扩充中文文本）；样例均为本夹具自包含副本，不引用旧目录。

- **GBK**：`gbk.md`、`gbk.txt`、`gbk.css`、`gbk.js`、`gbk.json`、`gbk.xml`、`gbk.mdx`、`gbk.mf`、`gbk.html`（`<meta charset="gbk">`）、`gbk.xhtml`（XML 声明 `encoding="gbk"`）。样例含足够多的中文，chardetng 在整文件/窗口采样下稳定判为 GBK。
- **Shift_JIS**：`sjis.md`、`sjis.txt`、`sjis.css`。
- **ISO-2022-JP 边界**：`iso2022jp.txt`（7-bit 转义序列；UTF-8 校验先通过，实测标签 UTF-8）。
- **UTF-16 BOM**：`utf16le.md`、`utf16le.txt`、`utf16be.txt`。
- **BOM 与替换**：`utf16le_invalid.txt` 含孤立高代理，产生 `（有替换）` 标签；`bom_invalid.md`、`bom_invalid.txt`（UTF-8 BOM + 非法字节）；`bom_utf8_only.txt`、`bom_utf16_only.txt`。
- **无 BOM UTF-16**：`nobom_le.txt`、`nobom_be.txt`（ASCII-heavy，启发式识别）；`nobom_cn.txt`（中文为主，启发式失败，实测 `windows-1252`）。
- **UTF-32 BOM**：`utf32le.txt`、`utf32be.txt`、`utf32le.md`、`utf32le.css`（按 `application/octet-stream` 原字节返回，只有 `?download=1` 才加附件）。
- **空/短文本**：`empty.txt`。
- **缓存**：`cache.md`（集成场景在临时副本里改写内容并调整 mtime/size，验证 `(rel, mtime, size)` 失效）。
- **归档**：`bundle.zip` 内含 GBK 的 `gbk.md`、`gbk.txt`、`gbk.html`，集成直接读取它验证归档内解码/标签/源码页/下载（也可手动预览；单元在临时根生成同类归档）；`utf32le.md` 含不可解码的唯一标记（按二进制原字节返回）。
- **离线导出**：`entry.md` 通过链接引用 `gbk.md`、`gbk.html`、`gbk.css`；集成/单元场景在运行期生成离线 zip 并检查解码后的文本。

## 动态生成 / 临时改写

以下输入不写入仓库，由单元测试或集成场景在临时目录/夹具副本中生成：

- 64 KiB 级别大文件：`large_late_gbk.txt`（前 64 KiB ASCII + GBK 尾）、`large_boundary_utf8.txt`（UTF-8 字符跨 64 KiB 边界）等（主要在 ENC-02；ENC-01 的来源页/下载对照也可按需生成）。
- 渲染缓存测试对 `cache.md` 的改写与 mtime/size 调整。
- symlink 别名在单元与集成测试的临时目录中创建（集成仅在非 Windows 平台）。
- 离线包 zip 与 `?__mirador=offline` token 在运行期生成；`bundle.zip` 为仓库内小样例。

## 运行

```bash
# 自动化
cargo test --test unit_encoding
node tests/run-feature.mjs ENC-01 ENC-02
node tests/check-feature-map.mjs --category encoding

# 手动预览
cargo build --release
MIRADOR_CONFIG_DIR=/tmp/mirador-encoding-config \
  ./target/release/mirador run encoding \
  --root tests/fixtures/encoding/detect/ENC-01/root --port 8003
```

可手动观察：`/gbk.md`（标签 GBK、复制全文、行数 4）、`/gbk.html`（顶层原字节由浏览器按 meta 解码，`?raw=1` 源码页）、`/utf16le.md`、`/nobom_cn.txt`（已知误判）、`/utf32le.md`（二进制）、`/bundle.zip/gbk.md`。

## 清理

集成场景使用临时夹具副本与临时配置目录，结束时自行清理；手动预览时停止服务并释放临时 `MIRADOR_CONFIG_DIR`。

规范：[`docs/features/encoding/detect/ENC-01.md`](../../../../../docs/features/encoding/detect/ENC-01.md)。
