# MD-02 · 表格、删除线、任务、脚注、告警、定义、emoji/上下标/高亮/数学

本夹具覆盖渲染扩展的组合分支与代码内不生效反例。`root/` 可直接作为 `--root` 启动。

## 覆盖内容

- `extensions.md`：表格对齐/转义管道/表内代码图片链接/表前 hr/裸 HTML 表格；删除线嵌套、单波浪上下标冲突；任务列表只读复选框（嵌套与有序）；脚注定义/重复引用/内联脚注；五种告警与未知告警；多定义描述列表；emoji shortcode 与未识别 shortcode；上下标冲突；`==`/`++`/`||` 及单字符反例；数学行内/块占位；扩展语法在行内代码与围栏中不生效；CJK 标点相邻。
- `table.md`：四列对齐、表内行内代码/图片/链接、转义管道、空单元格。
- `table-code-pipe.md`：转义管道 `\|` 与代码 span 内裸管道（comrak 按 GFM 先切格，记录在规范「已知边界」）。
- `raw-table.md`：裸 HTML `<table>`，服务端不包 `.table-scroll`，由 `app.js` 在浏览器补齐；本场景用真实 Chrome 断言。
- `img.png`、`guide.md`：复用旧 `tests/fixtures/markdown/root/` 的图片与链接目标。

## 运行

```bash
node tests/run-feature.mjs MD-02
cargo test --test unit_markdown render::md_02
```

规范：[`docs/features/markdown/render/MD-02.md`](../../../../../docs/features/markdown/render/MD-02.md)。
