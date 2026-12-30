# UI-04 · 主题、六色板与外观浮层

本夹具提供 `doc.md`（外观浮层与主题矩阵）与 `code.js`（minimap 重绘探针）；集成运行时另在临时副本动态生成纯文本 `minimap.txt` 验证切色板重绘。`theme.json` 是仓库根的单一来源，不复制到夹具；主题偏好保存在浏览器 localStorage，集成场景按 origin 预置。（未使用的 `no-toc.md` 已删除。）

## 覆盖分支

- theme.json 默认 `tide`、六色板（潮蓝/雾蓝灰/苔绿/暖陶/暮紫/玫灰）、三种模式与 storage key。
- 首帧脚本白名单、非法 localStorage 回落、`getItem` 抛异常时静默保留 tide/无主题（阻断 app.js 隔离首帧脚本）、写入失败仍切换、状态提示约 1.2s。
- 外观浮层 6+3 选项、role/aria、即时生效与持久化、Esc/外点/回焦、与更多/实例/导航浮层的双向互斥。
- 六色板 × system/light/dark token、系统深色与手动深色逐项一致、打印回落浅色、`color-mix()` @supports 回退、深色只在 `@media screen`、六套 swatch。
- 切换色板（直接修改 `data-palette` 或外观 UI）与切换明暗都会重绘 minimap 纯文本颜色；高亮源码 token 固定 `--hl-*` 颜色仅随明暗变化（暗色切换断言重绘）。

## 运行

```bash
cargo test --test unit_ui ui_04
node tests/run-feature.mjs UI-04
```

规范：[`docs/features/ui/shell/UI-04.md`](../../../../../docs/features/ui/shell/UI-04.md)。
