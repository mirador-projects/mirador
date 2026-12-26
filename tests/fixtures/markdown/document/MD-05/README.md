# MD-05 · 文档页布局、代码条与图片放大

本夹具用于文档页外壳、页头/动作顺序、TOC 占位、代码条、图片放大与无 JS 降级。`root/` 可直接作为 `--root` 启动。

## 覆盖内容

- `doc.md`：h1–h6 标题、引用（首末元素边距）、表格、裸 HTML 表格与已有 id 标题、python/无语言/未知语言围栏与裸 `<pre><code>`、行内代码、Markdown 图片与裸 `<img>`、末尾标记；用于代码条、TOC、动作顺序与无 JS 断言。
- `notoc.md`：无标题文档；服务端仍输出 TOC 占位，`toc` 岛在浏览器里隐藏它们。
- `wide-table.md`：长 URL 列，用于 `.table-scroll` 横向滚动且页面不溢出。
- `images.md`：Markdown 图片、链接内徽章、裸 `<img>`、data URI 图片、被 CSP 拦截的外部图片，用于图片放大点击/焦点/关闭与修饰键反例。
- `pixel.svg`、`img.png`、`guide.md`：图片与链接目标；`pixel.svg` 为 64×64，保证真实鼠标点击命中。
- 长文档（3 个代码块 + 大量段落）与 >256K 代码块由集成场景在临时副本中生成，用于懒高亮、`≤900` 重观察与跳过超限代码块。

## 运行

```bash
node tests/run-feature.mjs MD-05
cargo test --test unit_markdown document::md_05
```

规范：[`docs/features/markdown/document/MD-05.md`](../../../../../docs/features/markdown/document/MD-05.md)。
