# MD-05 · 文档页布局、代码条与图片放大

本夹具用于文档页外壳、页头/动作顺序、TOC 占位、代码条与图片放大。`root/` 可直接作为 `--root` 启动。

## 覆盖内容

- `doc.md`：h1–h6 标题、引用（首末元素边距）、表格、裸 HTML 表格与已有 id 标题、python/无语言/未知语言围栏与裸 `<pre><code>`、行内代码、Markdown 图片与裸 `<img>`、末尾标记；用于代码条、TOC 与动作顺序断言。
- `notoc.md`：无标题文档；服务端仍输出 TOC 占位，`toc` 岛在浏览器里隐藏它们。
- `toc-auto.md`：无 id 裸 HTML 标题与既有 `toc-3` 元素冲突；浏览器 TOC 为无 id 标题生成唯一 `toc-2`/`toc-3-2`（`doc.md` 用于 TOC 点击写标题 hash 与手动滚动 scroll-spy）。
- `wide-table.md`：短列 + 长 URL 列；短列 96px 保持窄，长列拿剩余宽度并在列内换行，表格铺满正文且页面不溢出。
- `many-columns.md`：12 列表格；实际总宽超过正文，仅 `.table-scroll` 横向滚动。
- `tables.md`：与原型/证据截图同源的四组合并演示页（普通短列、长说明、长网址、12 列横向滚动），便于手工对照。
- `images.md`：Markdown 图片、链接内徽章、裸 `<img>`、data URI 图片、被 CSP 拦截的外部图片，用于图片放大点击/焦点/关闭与修饰键反例。
- `pixel.svg`、`img.png`、`guide.md`：图片与链接目标；`pixel.svg` 为 64×64，保证真实鼠标点击命中。
- 长文档（3 个代码块 + 大量段落）与 >256K 代码块由集成场景在临时副本中生成，用于懒高亮、`≤900` 重观察与跳过超限代码块。

## 运行

```bash
node tests/run-feature.mjs MD-05
cargo test --test unit_markdown document::md_05
```

规范：[`docs/features/markdown/document/MD-05.md`](../../../../../docs/features/markdown/document/MD-05.md)。
