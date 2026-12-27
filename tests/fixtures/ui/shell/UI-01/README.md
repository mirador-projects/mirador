# UI-01 · 页面外壳、顶栏、面包屑、主岛与 PageHead

本夹具提供真实页面外壳需要的最小 root：`plain.md`（文档页与 TOC 预留）、`snippet.md`（含代码块，触发 highlight 资产）、`notes.txt`（源码页）、`sub/child.md`（多级面包屑）、`中文 目录/带 空格.md`（中文与空格路径编码）、`sample.zip`（压缩包虚拟路径面包屑：`docs/a.md`、`docs/sub/b.md`）。错误页由集成场景直接访问真实路由生成，不写进 root。

## 覆盖分支

- `<head>` 元信息、四款字体 preload、资产版本 URL、CSP nonce、首帧主题启动脚本与 `html.no-js` → `js`。
- 顶栏 home/nav/文件名/appearance/实例信息，无品牌文字、favicon `data:,`。
- 根、多级、中文与空格、压缩包虚拟路径、错误页（Other 无 tail）面包屑。
- PageHead：文档主岛头（7 个动作含搜索首项、查找面板默认 `hidden`）、源码页头与操作（含搜索；轻量源码无查找/格式化入口）、错误页身份/动作顺序与 `.error-icon`。
- 文档/目录/无标题/TOC 预留布局与阅读宽度、目录 1100px 居中、`data-islands` 清单。

## 运行

```bash
cargo test --test unit_ui ui_01
node tests/run-feature.mjs UI-01
```

规范：[`docs/features/ui/shell/UI-01.md`](../../../../../docs/features/ui/shell/UI-01.md)。
