# MD-01 · CommonMark 基础语义与代码/列表/引用

本夹具覆盖 comrak 核心语义、代码围栏/缩进、列表与引用、front matter 边界、CRLF/NUL，以及渲染缓存失效。`root/` 可直接作为 `--root` 启动。

## 覆盖内容

- `index.md`：front matter、强调/嵌套/相邻分隔符、下划线规则、CJK 词内、转义与代码 span、实体、图片 alt 纯文本、紧/松列表、有序起始号、嵌套/任务列表、嵌套引用、setext 标题、水平线、围栏/缩进/语言类/未知语言/无语言、`style="text-align"` 表格。
- `frontmatter*.md`：正常/空/未闭合/CRLF front matter；`boundary.md`：front matter 与 setext/水平线/正文中 YAML 的边界。
- `crlf.md`、`nul-char.md`：CRLF 归一化与 NUL 替换字符。
- `cache.md`、`sub/pic.md`、`sub/pic.png`：集成场景在临时副本里改写文件、恢复 mtime、生成 symlink 与 129 份文档，覆盖 `(rel,mtime,size)` 缓存键、插入前 `len > 128` 清空与 symlink alias 的 rel 隔离。
- `img.png`、`guide.md`：复用旧 `tests/fixtures/markdown/root/` 的图片与链接目标；`index.md` 为按新分支重写，不复用旧断言。

## 运行

```bash
node tests/run-feature.mjs MD-01
cargo test --test unit_markdown render::md_01
```

规范：[`docs/features/markdown/render/MD-01.md`](../../../../../docs/features/markdown/render/MD-01.md)。
