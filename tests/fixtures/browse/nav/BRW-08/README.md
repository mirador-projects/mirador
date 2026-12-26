# BRW-08 · 导航交互、缓存、懒加载与容错

本夹具提供深层树（`l1/l2/l3/l4/deep.md`、`l1/l2/l3/l4/.hidden/.env`、`l1/other.md`、`other1/other2/other3/other4/leaf.md`、`many/`、`alpha/`），用于真实浏览器中的导航浮岛交互、缓存、懒加载与容错。

## 覆盖内容

- 浮岛默认收起、不挤压正文（fixed 浮层）、打开聚焦关闭按钮、Esc/外点关闭、aria 与 `html[data-nav-open]`、`data-islands` 与 `window.__miradorIslands.errors`。
- 空闲预取根+三层+脊柱（注入 fetch 记录 `/_nav` 请求）；展开当前路径祖先；目录只展开、文件才导航；children 缺失触发单层 `dir` 请求；在途请求合并；桌面 hover 150ms 预热且触摸（`hover:none`）不触发。
- localStorage 展开状态持久化与损坏回退、存储写入失败回退、跨页不缓存已加载子树（刷新后重新按需请求）；加载/空目录/失败重试；父级不可读的 partial 提示；当前文件 active 滚入可见。
- 移动端抽屉 + scrim；无 JS 时隐藏导航控件并保留内容。
- 集成场景在临时副本中创建：`other1/other2/other3/empty3/`（第 3 层空占位，点击后显示「空目录」）、`many/` 追加到 40 个文件（当前文件滚动）、不可读 `alpha/` 目录（partial）与读取失败注入（由测试脚本包装 fetch 控制）。

## 运行

```bash
cargo test --test unit_browse nav::brw_08_nav_shell_contract
node tests/run-feature.mjs BRW-08
```

规范：[`docs/features/browse/nav/BRW-08.md`](../../../../../docs/features/browse/nav/BRW-08.md)。
