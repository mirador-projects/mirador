# SRC-01 源码页入口、页头、操作与行号/行锚点

- 规范：[`docs/features/source/view/SRC-01.md`](../../../../../docs/features/source/view/SRC-01.md)
- 运行命令：
  - `cargo test --test unit_source src_01`
  - `node tests/run-feature.mjs SRC-01`
- 夹具根：`tests/fixtures/source/view/SRC-01/root/`；复制到临时目录后作为 `--root` 启动，测试不会修改仓库夹具。

## 覆盖分支

- 文本/源码入口：`.rs`、`.json`、`.txt`、无扩展名、`.mdx`、未知扩展名、隐藏文件 `.hidden.txt` 与 `.env`、空文件、无尾换行、超长行（>4096 字符）、HTML 转义。
- 行号与语言：服务端 `<a id="L<n>">` 行锚点、`.code` 逐行转义、`language-*` 类；`.md`/`.mdx`/`.html`/`.xhtml`/`.json`/`.rs`/`.txt` 等语言徽标。
- 页头与操作：类型/大小/编码/行数/修改时间徽标顺序，搜索/格式化/复制/下载/预览动作顺序，顶栏标题、面包屑、岛头与 `data-islands`。
- 入口优先级：`?raw=1`、`?download=1`、`?view=1`、HEAD；Markdown 与 HTML/XHTML raw 的预览目标始终为主 origin 同路径（归档内为归档虚拟路径）。
- 插件回退：关闭 `ext-source` 后的纯文本/原始 Markdown/惰性 HTML 回退；关闭 `ext-highlight` 后源码页保留但不加载高亮资产。

## 动态生成

无。`notes.md`、`page.html`、`page.xhtml`、`data.json`、`demo.rs` 等小样例复用旧 `tests/fixtures/source/root/` 与 `tests/fixtures/encoding/` 的审计后内容；归档路径与大文件等由单元/集成在临时目录生成。
