# UI-04 · 主题、六色板与外观浮层

本夹具提供 `doc.md`（外观浮层与主题矩阵）、`code.js`（minimap 重绘边界探针）与 `no-toc.md`。`theme.json` 是仓库根的单一来源，不复制到夹具；主题偏好保存在浏览器 localStorage，集成场景按 origin 预置。

## 覆盖分支

- theme.json 默认 `tide`、六色板（潮蓝/雾蓝灰/苔绿/暖陶/暮紫/玫灰）、三种模式与 storage key。
- 首帧脚本白名单、非法 localStorage 回落、写入失败仍切换、状态提示约 1.2s。
- 外观浮层 6+3 选项、role/aria、即时生效与持久化、Esc/外点/回焦、与更多/实例/导航浮层互斥、无 JS 隐藏；无 JS 时复制/查找按钮可见但无事件（记录）。
- 六色板 × system/light/dark token、系统深色与手动深色逐项一致、打印回落浅色、`color-mix()` @supports 回退、深色只在 `@media screen`、六套 swatch。
- 仅切换色板时 minimap 画布不重绘（实测边界），切换明暗会重绘。

## 运行

```bash
cargo test --test unit_ui ui_04
node tests/run-feature.mjs UI-04
```

规范：[`docs/features/ui/shell/UI-04.md`](../../../../../docs/features/ui/shell/UI-04.md)。
