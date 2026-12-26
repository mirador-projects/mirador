# UI-02 · 响应式断点、移动折叠与触屏

本夹具提供响应式矩阵所需的页面：`doc.md`（h1–h6、长文与 7 个文档操作/5 个元信息徽标）、`long.md`（60 个标题，供细轨/常驻岛切换）、`no-toc.md`（长无标题页）、`sub/child.md`、`这是一个非常非常长的文件名用来测试移动端目录名称不会被截断.md`，以及长路径 `非常长的目录名称用来验证移动端面包屑自动换行/another-very-long-directory-name/very-long-document-name-for-breadcrumb.md`。目录页由 root 自身生成。

## 覆盖分支

- 表驱动宽度矩阵：320 / 360 / 390 / 420 / 720 / 900 / 901 / 1099 / 1100 / 1279 / 1280 / 1440。
- 固定外壳与 `.content-card` 内部滚动（≤900 同样内部滚动）、TOC 三形态切换、无横向溢出。
- 岛头折叠/更多/信息按钮同高与文字标签、目录行列布局/行操作文字/长文件名换行。
- 长面包屑撑高不遮挡主岛、导航抽屉与桌面浮岛不挤压正文。
- 触屏（`(hover: none)`、`(hover: hover)` 不匹配）下菜单点击、无粘滞 tooltip、tap highlight 关闭。
- 视口变化后 TOC 浮层关闭、岛头折叠重绑、导航面板形态与滚动条位置重算。

## 运行

```bash
cargo test --test unit_ui ui_02
node tests/run-feature.mjs UI-02
```

规范：[`docs/features/ui/shell/UI-02.md`](../../../../../docs/features/ui/shell/UI-02.md)。
