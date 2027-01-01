# BRW-08 · 导航交互、缓存、懒加载与容错

本夹具提供深层树（`l1/l2/l3/l4/deep.md`、`l1/l2/l3/l4/.hidden/.env`、`l1/other.md`、`other1/other2/other3/other4/leaf.md`、`many/`、`alpha/`）、`root.md` 与根目录媒体文件 `cover.png`（64×64 真实 PNG），用于真实浏览器中的导航浮岛交互、缓存、懒加载、媒体预览与容错。

## 覆盖内容

- 浮岛默认收起、不挤压正文（fixed 浮层）、打开聚焦关闭按钮、Esc/外点关闭并回焦 toggle（外点落在其他可交互控件时保留其焦点）、aria 与 `html[data-nav-open]`、`data-islands` 与 `window.__miradorIslands.errors`。
- 空闲预取根+三层+脊柱（注入 fetch 记录 `/_nav` 请求）；打开导航时所有目录默认收起，不自动展开当前路径祖先或当前目录；手动展开当前文件所在目录后才显示 active；目录只展开、文件才导航；children 缺失触发单层 `dir` 请求；在途请求合并；桌面 hover 150ms 预热且触摸（`hover:none`）不触发。
- 导航树里的媒体文件（`cover.png`）点击：在源码页通过 `mirador:media-open` 交给主站全局媒体查看器（页面清单不含 `media`，host 启动后已存在），保持当前页面/URL、关闭抽屉、单条无播放列表，`Esc` 关闭后回焦 toggle。
- 展开状态是当前文档级会话状态：手动展开后同文档 SPA 换页保持并重新按需请求 children；整页刷新后全部收起；不读写 localStorage，旧键（有效/损坏）被忽略；加载/空目录/失败重试；父级不可读的 partial 提示；手动展开当前文件所在目录后 active 滚入可见。
- 移动端抽屉 + scrim。
- 集成场景在临时副本中创建：`other1/other2/other3/empty3/`（第 3 层空占位，点击后显示「空目录」）、`many/` 追加到 40 个文件（当前文件滚动）、不可读 `alpha/` 目录（partial）与读取失败注入（由测试脚本包装 fetch 控制）。

## 运行

```bash
cargo test --test unit_browse nav::brw_08_nav_shell_contract
node tests/run-feature.mjs BRW-08
```

规范：[`docs/features/browse/nav/BRW-08.md`](../../../../../docs/features/browse/nav/BRW-08.md)。
