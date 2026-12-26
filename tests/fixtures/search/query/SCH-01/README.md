# SCH-01 · 入口、范围、扫描与名称/内容匹配

夹具根 `root/` 可直接作为 `--root` 启动，专门覆盖搜索入口、目录范围、扫描边界与名称/内容匹配：

- `search`：真实文件，用于验证「无标记/错误标记时真实文件优先，标记正确时搜索路由优先」；`--no-search` 下无标记仍可读取该文件。
- `doc.md`、`CaseFile.md`、`中文 关键词.md`、`plain.txt`、`data.json`、`notes.foo`：Markdown/文本/未知扩展名内容命中、大小写与中文、行号定位（`needle`、`needle line`、`case`、`关键词`）。
- `needle-folder/inside.md`、`needle-notes.md`、`nested/child.md`：文件夹名、文件 basename、祖先目录名差异与 scope 优先。
- `.hidden/secret.md`、`.hidden-note.md`、`node_modules/skip.md`：隐藏目录/`node_modules` 被跳过，隐藏文件仍可搜索。
- `blob.dat`（前 512 字节含 NUL）、`image.png`（已知二进制后缀）：只按名称命中，不扫正文。
- `manual.html`、`manual.xhtml`、`code.mdx`、`code.rs`：HTML/XHTML/MDX/源码 kind 与 `?raw=1#L` 链接。
- `gbk.txt`（GBK 编码）、`utf16.txt`（UTF-16LE BOM）、`utf16-bom.dat`（未知后缀 UTF-16 BOM）、`utf16-nobom.dat`/`utf16-nobom.txt`（无 BOM UTF-16；未知后缀因 NUL 不扫、`.txt` 按扩展名扫描）、`broken-utf32.md`（UTF-32 BOM，解码失败仅名称回退父目录）：编码/嗅探规则。
- `big.md`（24B）、`small.md`（18B）、`edge.md`（20B）、`over.md`（21B）：`--max-preview 20` 的边界；`archive-real.md` 用于与临时 ZIP 的归档内容对照。
- 集成场景在临时副本里生成 `sample.zip`（含 `docs/a.md`）与指向根外的符号链接、根内文件符号链接，验证「归档只作名称不扫内部、虚拟路径不可作 scope、symlink 不跟随」。

## 覆盖分支

- `/search?__mirador=search` 标记路由、错误/缺失标记回落真实文件、`/search/` 404、HEAD、POST/PUT/OPTIONS 框架 405、`--no-search` 404 与页面无搜索入口。
- `q` trim/空查询/多词/中文/特殊字符转义；名称与内容匹配大小写不敏感。
- `dir` scope：trim `/`、拒绝 `..`/隐藏/跳过/文件/不存在/越界 symlink/归档虚拟路径（302 去掉 `dir` 保留 `q`/`cursor`）；记录 `/nested` 这类前导斜杠被 trim 后接受的实测边界。
- 扫描：隐藏目录/`SKIP_DIRS` 跳过、隐藏文件可搜、`--max-preview`、512 字节 NUL/UTF-16/UTF-32 嗅探、解码失败回退、归档容器只作名称、内容搜索插件关闭只搜名称。
- 顶栏 scope 规则（真实可搜索目录保留 `dir`，根/隐藏/跳过/归档/错误页不带 `dir`）。

## 运行

```bash
node tests/run-feature.mjs SCH-01
cargo test --test unit_search query::sch_01
```

规范：[`docs/features/search/query/SCH-01.md`](../../../../../docs/features/search/query/SCH-01.md)。
