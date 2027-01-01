# UI-13 · 多根选择页、响应式断点与完整根名提示

本夹具提供一个最小可浏览根（`index.md`、`notes.txt`、`sub/inner.md`）。选择页只在多根配置下出现，因此集成场景把夹具根复制到临时目录，作为 2/3/4/6 个根（根名覆盖中文、英文、空格、`-_.` 与 24 字符长名）启动真实多根服务器；同名不同目录内容的视觉派生一致性由 UI-13 单元测试用两个临时根验证。

## 覆盖内容

- 多根 `/` 的独立选择页结构：无顶栏/导航/面包屑/可见标题，`data-page="roots"`、`data-islands="appearance roots"`，`X-Mirador-Page` 返回原生文档。
- 根岛顺序、编码链接、可访问名称、24 字符长名、纯色 tonal 底与实心 `folder` 背景、按根名稳定派生、六套色板/明暗/跟随系统。
- 桌面名称两行截断按真实可见截断断言（`-webkit-box`/vertical/2 行、溢出、省略号），键盘焦点环可见且不被视口裁切；hover/键盘 focus 总是显示的 body 级 tooltip（短名也显示、反色 token、宽度跟随根卡、hover lift、上方不足翻转下方、视口内、Esc/滚动/resize/blur/移出关闭）；触屏/≤640 不显示、641 可显示。浮层由与 UI-01 顶栏标题共享的 `web/src/ui/tooltip.ts::FloatingTooltip` 挂载，本夹具验证根卡原有行为不变。
- 移动端与窄屏：完整换行（名称高度大于短名、不裁切）、整页纵向滚动、无卡内滚动条与横向溢出；320/390/640/641/759/760/768/1024/1440/1920 与 844×390 触屏横屏；`prefers-reduced-motion`（无过渡/无 hover 上移）；六色板 × light/dark/system 根卡与文件夹颜色；根卡 elevation-1 shadow 与 44px 外观按钮安全区。
- 右上 44px 外观按钮与浮层（Esc/外点关闭均回焦、外点落在其他控件时保留）；点击根岛进入 `/<根名>/`（根首页）后，嵌套文档点 `.brand` 经客户端路由回到根首页；`/` 只由顶栏 `#roots-back`（返回目录页）原生整页导航进入，最终页面无 app-shell 与媒体查看器。

## 动态生成

- 临时多根目录（复制本夹具的 `root/`）、临时配置目录、随机端口与真实 Chromium 页面；不写仓库。多根服务器由 `tests/support/harness.mjs` 的 `startServer({ roots: [{ name, path }, ...] })` 启动。

## 运行

```bash
cargo test --test unit_ui ui_13_roots_page
node tests/run-feature.mjs UI-13 --jobs 1
```

规范：[`docs/features/ui/shell/UI-13.md`](../../../../../docs/features/ui/shell/UI-13.md)。
