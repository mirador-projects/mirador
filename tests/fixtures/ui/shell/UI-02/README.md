# UI-02 · 响应式断点、移动折叠与触屏

本夹具提供响应式矩阵所需的页面：`doc.md`（h1–h6、长文与 7 个文档操作/5 个元信息徽标）、`long.md`（60 个标题，供细轨/常驻岛切换）、`no-toc.md`（长无标题页）、`sub/child.md`、`这是一个非常非常长的文件名用来测试移动端目录名称不会被截断.md`，以及长路径 `非常长的目录名称用来验证移动端面包屑自动换行/another-very-long-directory-name/very-long-document-name-for-breadcrumb.md`。目录页由 root 自身生成。

## 覆盖分支

- 表驱动宽度矩阵：320 / 360 / 390 / 420 / 720 / 900 / 901 / 1099 / 1100 / 1279 / 1280 / 1440。
- 固定外壳与 `.content-card` 内部滚动（≤900 同样内部滚动）、TOC 三形态切换、无横向溢出；320–420 长文件名实际换行到多行。
- 岛头折叠/更多/信息按钮同高与文字标签、目录行列布局/行操作文字/长文件名换行；≤720 表头隐藏、吸顶排序工具栏（默认「当前排序：名称 · 升序」+ 44px `swap_vert`「排序」按钮）与底部排序面板，>720 恢复五列表头并隐藏移动工具栏。
- 移动页面标题（≤900）：显式顶栏标题隐藏、顶栏 56px、完整文件名在面包屑当前项整行显示、长名多行/无省略/无横滚/无重叠；短名、目录根、错误页与 SPA 文件↔目录↔错误页导航后同步。
- 长面包屑撑高不遮挡主岛、导航抽屉与桌面浮岛不挤压正文。
- 触屏（`(hover: none)`、`(hover: hover)` 不匹配）下菜单点击、无粘滞 tooltip、tap highlight 关闭；点按「排序」打开底部面板（48px 行/完成）并可按 Esc 收起。
- 视口变化后岛头折叠重绑、TOC 内联切换、滚动条位置重算，以及缩窄后打开 find 面板的回顶/find 避让几何重算（TOC 浮层关闭与源码 minimap resize 分别由 UI-05/UI-03 覆盖）。

## 运行

```bash
cargo test --test unit_ui ui_02
node tests/run-feature.mjs UI-02
```

规范：[`docs/features/ui/shell/UI-02.md`](../../../../../docs/features/ui/shell/UI-02.md)。

## 动态生成

- 集成场景在临时 root 副本生成 `src_04_copy_download_minimap_scroll_and_line_target_with_extra_context_for_mobile_title_wrapping_stress_test.rs`，用于移动端标题 390/320 多行换行与 SPA 更新断言；不写入夹具。
