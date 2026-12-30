# MD-01 · CommonMark 基础语义与代码/列表/引用

本夹具覆盖 comrak 核心语义、代码围栏/缩进、列表与引用、front matter 边界、CRLF/NUL，以及渲染缓存失效。`root/` 可直接作为 `--root` 启动。

## 覆盖内容

- `index.md`：front matter、强调/嵌套/相邻分隔符、下划线规则、CJK 词内、转义与代码 span、实体、图片 alt 纯文本、紧/松列表、有序起始号、嵌套/任务列表、嵌套引用、setext 标题、水平线、围栏/缩进/语言类/未知语言/无语言、`style="text-align"` 表格。
- `frontmatter*.md`：正常/空/未闭合/CRLF/BOM front matter；`boundary.md`、`triple-dash.md`：front matter 与 setext/水平线/正文中 YAML/三连 `---` 的边界。
- `crlf.md`、`frontmatter-crlf.md`：以真实 CRLF 字节保存（`.gitattributes` 设 `-text`），集成请求前断言字节含 `\r\n`；`nul-char.md`：NUL 替换字符。
- `cache.md`、`sub/pic.md`、`sub/pic.png`：集成场景在临时副本里改写文件、恢复 mtime、生成 symlink 与 128/129 份文档；缓存清空测试使用独立 server 从空缓存验证 128 份填充仍命中、第 129 份触发 `len > 128` 清空。
- `img.png`、`guide.md`：本夹具自带的图片与链接目标；`index.md` 为按新分支重写，不复用旧断言。

## 运行

```bash
node tests/run-feature.mjs MD-01
cargo test --test unit_markdown render::md_01
```

规范：[`docs/features/markdown/render/MD-01.md`](../../../../../docs/features/markdown/render/MD-01.md)。
