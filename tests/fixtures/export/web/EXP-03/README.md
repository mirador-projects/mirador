# EXP-03 · 单文件 HTML：资源内嵌、主题字体与离线运行

规范：[`docs/features/export/web/EXP-03.md`](../../../../../docs/features/export/web/EXP-03.md)。

## 覆盖分支

- `doc.md`：只保留正文、`lang=zh-CN`、`no-export-js`、当前主题/色板、内嵌 CSS/字体/运行时；无顶栏/面包屑/TOC/操作；无外部资源 URL；PNG/JPEG/GIF/SVG/WebP 与 data URI 原字节内嵌；`picture/source/srcset` 改写；同源文档链接 `#pN`、锚点与绝对 URL；`?raw/download/view/__mirador`、根 `/`、外链与纯文本链接保留绝对 URL；裸表与长网址表用于离线表格布局与缩放重排。
- 两种主题/色板：light + tide 与 dark + moss（`data-theme`/`data-palette`、当前色板裁剪；`@media print` 整段复用站点打印规则，不再手写表格兜底）。
- 表格运行时：导出页内嵌共享 `tablelayout.js`；`file://` 打开后列宽按 96px 保底/320px 阈值计算，缩放窗口会重算。
- 字体按需：`plain.md` 只内嵌 Roboto 正体；`guide.md` 追加斜体与 Roboto Mono；不内嵌 Material Symbols。
- HTML 页资源（`html-doc.md` → `page.html`）：`<link>` CSS、`@import`、`url()`、style 属性 URL 内嵌；classic 脚本内联执行；module / 非 JS 脚本保留绝对 URL 并计 scripts；音视频/iframe 绝对化；HTML 页标题/样式/脚本切换。
- 原始 HTML 行为（`raw.md`）与 `file://` 离线打开：脚本与 onclick 执行、复制按钮反馈、主题字体加载、零外部请求。
- 失败/预算：缺失图片与视频（`missing-media.md`）确认弹窗与绝对 URL 保留（根 Markdown 原始媒体/iframe 同样绝对化）；`--export-max-bytes 1` 的预算降级与分组（`image-only.md`）；外部图片失败保留绝对 URL（不可达外链注入 DOM）。
- 已知测试环境边界：无头 Chrome 159 下跨源 `fetch`（即使响应带 `Access-Control-Allow-Origin: *`）被浏览器拦截为 `Failed to fetch`，因此 CORS 成功嵌入分支由 `_web-pure.mjs` 在 Node 桩网络边界下执行真实 TS 纯函数断言（非源码字符串锁定），真实跨源成功分支未在集成中断言。
- 超大代码块（>256K）在集成场景临时生成，导出不阻塞且代码条标记「高亮已关闭」。

## 运行

```bash
cargo test --test unit_export exp_03
node tests/run-feature.mjs EXP-03
```

`huge-code.md`、外部图片与慢请求由集成场景动态生成/拦截，不写入仓库。
