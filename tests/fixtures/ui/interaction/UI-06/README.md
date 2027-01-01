# UI-06 · 导航浮层、更多/信息菜单、层叠与焦点

规范：[`docs/features/ui/interaction/UI-06.md`](../../../../../docs/features/ui/interaction/UI-06.md)。

## 覆盖分支

- 全站导航浮层：打开/关闭、焦点移动到关闭按钮、Esc/关闭按钮/外点关闭都回 toggle（外点落在其他可交互控件时保留该控件焦点）、桌面 300px 浮岛（16/84）、≤900 292px 抽屉 + scrim、不挤压正文、当前文件滚动到可视、`html[data-nav-open]`、`aria-expanded`/`aria-hidden`。
- 页头「更多/信息」菜单：≤900 预折叠、`islandhead` 按宽度测量折叠、动作与 meta 搬移、菜单互斥、普通动作（搜索打开查找面板）点击关闭、download 延迟 650ms 关闭、export-png 保持打开（导出完成的程序化下载锚点不外点关闭菜单）、Esc/外点关闭回焦 trigger、resize 双向往返。
- 共享层栈 `pushLayer`：单层/多层 Esc、外点、`dismissOnEscape`/`dismissOnOutside`、模态阻断、重复 id 替换、回调顺序。
- 真实浏览器中的浮层互斥：外观与更多/信息/导航、外观与 TOC 浮层、TOC 浮层 Esc/外点。

## 动态内容

集成场景在复制后的临时 root 中生成 `m00.md`…`m39.md`，用于让导航面板产生滚动并把当前文件（`m39.md`）滚动到可视区。`doc.md` 是固定小样例（`sub/note.md` 已删除，无场景使用）。

## 运行

```bash
node tests/run-feature.mjs UI-06
cargo test --test unit_ui ui_06
```

## 说明

- 共享层栈的模块契约在集成场景内直接导入 `web/src/ui/layers.ts`（Node 类型擦除 + fake DOM，覆盖 parentId/级联/查找/重入并恢复全局）；浏览器端通过真实浮层验证 Esc/外点/互斥，导出子菜单父子层见 EXP-01，模态帮助 tip/确认弹窗见 UI-09。这是明确的 Node 契约降级，不宣称浏览器导入。
- `doc.md` 的元数据包含类型、大小、编码、行数与修改时间五个 chip，用于信息菜单断言；夹具不依赖旧 `tests/fixtures/layout` 路径，小样例已复制规范化。
