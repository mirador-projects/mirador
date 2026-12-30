# BRW-09 · 多根 URL 前缀、面包屑与导航

夹具提供多根目录浏览所需的稳定内容：`README.md`（根相对/相对 Markdown 链接、图片与原始 HTML）、`guide.md`、`docs/intro.md`、`docs/nested/leaf.md`、`sub/child.md`、`sub/deep/leaf.md`、`sub/deep/more/last.md`、`中文 目录/说明.md`、`plain.txt`、`page.html` 与 `media/pic.png`。

空的浅层/深层目录（`empty/`、`parent/child-empty/`、`中文 目录/空/`）、空归档（`void.zip`）、归档（`bundle.zip`）、加密归档（`encrypted.zip`、`sub/encrypted.zip`）与第二根（`设计`）、空根（`emptyroot`）都由单元/集成测试在临时目录中动态生成（加密归档由本域 helper 现场写出 ZipCrypto 条目，不引用其他域夹具），不把第二根或归档写进仓库。

## 覆盖内容

- 目录行与操作：目录行/文件行 `href`、`?download=zip`、`?raw=1`、`?download=1`、`data-media-src` 全部带 `/<encoded-root>/` 前缀；单根保持无前缀。
- 面包屑：根名链接到当前根首页（多根 `/<root>/`，单根 `/`；多根根目录页也自链根首页），祖先前缀 `/<root>/<ancestor>/`，当前段非链接；归档虚拟祖先同样带前缀。
- 空态（根内统一按单根规则）：多根根首页空态无父级/无返回首页；浅层空态仅父级到 `/<root>/`（不显示返回首页）；深层空态父级到 `/<root>/<parent>/` + 返回首页 `/<root>/`；归档虚拟空目录复用；单根浅层空态仍不显示返回首页。
- 顶栏与 `/` 入口：多根根内（含根内错误页）顶栏最左 `#roots-back`（`返回目录页`、`href="/"`、`arrow_back`）在 brand 之前；brand、错误页「返回首页」/fallback、客户端兜底错误页都指向根首页；单根与未知根错误页无 `#roots-back`，首页仍为 `/`。
- 导航：`/<root>/_nav` 端点的 `root` 为根显示名、节点 `href` 带前缀、`path`/`active`/`dir` 保持根内相对；面包屑/导航根名非链接；打开导航默认全收起，展开状态为当前文档级会话状态（不写 localStorage、整页刷新后收起；SPA 换页保持与旧 `mirador-nav-expanded` 键忽略的浏览器断言由 BRW-08 覆盖）。
- Markdown：在线多根把根相对 `/x` 与相对链接（含 `/`）映射到当前根 `/<root>/...`；原始 HTML 不重写；同一物理目录挂到两个根时各自页面链接前缀正确（缓存按根名隔离）。
- 归档与解锁：归档行/下载链接/面包屑带前缀；`data-archive-endpoint`、`data-archive-cancel`、`data-archive-path`（仍根内相对）与取消/303/JSON redirect 带根前缀。
- 页面上下文：`data-root-name/root-prefix/root-home/multi-root/nav-api` 与 `PagePayload` 同名字段（无 `homeHref`/`data-home-href`）；`data-current-path` 仍根内相对；错误页首页回根首页（未知根为 `/`）；单根 URL 零变化。

## 运行

```bash
cargo test --test unit_browse brw_09
node tests/run-feature.mjs BRW-09 --jobs 1
```

规范：[`docs/features/browse/directory/BRW-09.md`](../../../../../docs/features/browse/directory/BRW-09.md)。
