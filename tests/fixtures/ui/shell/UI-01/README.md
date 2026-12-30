# UI-01 · 页面外壳、顶栏、面包屑、主岛与 PageHead

本夹具提供真实页面外壳需要的最小 root：`plain.md`（文档页与 TOC 预留）、`snippet.md`（含代码块，触发 highlight 资产）、`notes.txt`（源码页）、`sub/child.md`（多级面包屑）、`中文 目录/带 空格.md`（中文与空格路径编码）、`sample.zip`（压缩包虚拟路径面包屑：`docs/a.md`、`docs/sub/b.md`）。错误页由集成场景直接访问真实路由生成，不写进 root。

## 覆盖分支

- `<head>` 元信息、四款字体 preload、资产版本 URL、CSP nonce、首帧主题启动脚本与 `html.js` 外壳。
- 顶栏主页（`house` 图标、`aria-label`/`data-tip=返回首页`、tooltip 左对齐）/nav/文件名/appearance/运行信息，无品牌文字、favicon `data:,`；运行信息浮层显示运行单元以及当前目录（单根 `default` 为目录 basename，多根为当前根名，未知根错误页无目录行）。
- 桌面顶栏标题 tooltip：集成场景在临时 root 生成超长源码文件名与足够滚动的源码内容，仅当 `h1` 截断时悬停显示完整文件名（顶栏下方、max-width 400、长名换行、视口内），短名不显示；移出/Esc/内容卡滚动/resize/window blur/SPA 路由切换收起；触屏与 ≤900 不显示。
- 多根根内顶栏：`#roots-back`（`返回目录页`、`href="/"`、`arrow_back`）在 brand（home，`href=root_home`）之前，再 nav/title/actions；tooltip 左对齐、悬停可见；390/320 移动端隐藏顶栏标题，完整文件名在面包屑当前项整行显示，`roots-back/brand/nav/actions` 顺序正确、行不换行且操作不离开 56px 顶栏；单根与未知根错误页不渲染 `#roots-back`。
- 根、多级、中文与空格、压缩包虚拟路径、错误页（Other 无 tail）面包屑。
- PageHead：文档主岛头（7 个动作含搜索首项、查找面板默认 `hidden`）、源码页头与操作（含搜索；轻量源码无查找/格式化入口）、错误页身份/动作顺序与 `.error-icon`。
- 文档/目录/无标题/TOC 预留布局与阅读宽度、目录 1100px 居中、`data-islands` 清单；无根站点级错误页无 nav/无 `roots-back`、`appearance totop scrollbar` 清单。
- 主表面阴影：文档/目录/源码/错误页的 `.content-card` 与 `.topbar` 使用同一 elevation-1（浅/深色一致），文档页 `.toc-island` 同 token；根卡同 token 见 UI-13，打印去阴影见 UI-03/UI-09。

## 运行

```bash
cargo test --test unit_ui ui_01
node tests/run-feature.mjs UI-01
```

规范：[`docs/features/ui/shell/UI-01.md`](../../../../../docs/features/ui/shell/UI-01.md)。

## 动态生成

- 集成场景在临时 root 副本生成 `src_04_copy_download_minimap_scroll_and_line_target_with_extra_context_for_mobile_title_wrapping_stress_test.rs`，用于触发 PC 标题截断与移动完整名换行；不写入夹具。
