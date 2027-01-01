# EXP-03 · 单文件 HTML：资源内嵌、主题字体与离线运行

规范：[`docs/features/export/web/EXP-03.md`](../../../../../docs/features/export/web/EXP-03.md)。

## 覆盖分支

- `doc.md`：只保留正文、`lang=zh-CN`、`no-export-js`、当前主题/色板、内嵌 CSS/字体/运行时；无顶栏/面包屑/TOC/操作；无外部资源 URL；PNG/JPEG/GIF/SVG/WebP 与 data URI 原字节内嵌；`picture/source/srcset` 改写；同源文档链接 `#pN`、锚点与绝对 URL；`?raw/download/view/__mirador`、根 `/`、外链与纯文本链接保留绝对 URL；裸表与长网址表用于离线表格布局与缩放重排。
- 两种主题/色板：light + tide 与 dark + moss（`data-theme`/`data-palette`、当前色板裁剪；`@media print` 整段复用站点打印规则，不再手写表格兜底）。
- 表格运行时：导出页内嵌共享 `tablelayout.js`；`file://` 打开后列宽按 96px 保底/320px 阈值计算，缩放窗口会重算。
- 字体按需：`plain.md` 只内嵌 Roboto 正体；`guide.md` 追加斜体与 Roboto Mono；不内嵌 Material Symbols。
- HTML 页资源（`html-doc.md` → `page.html`）：`<link>` CSS、`@import`、`url()`、style 属性 URL 内嵌；classic 脚本内联执行；module / 非 JS 脚本保留绝对 URL 并计 scripts；音视频/iframe 绝对化；HTML 页标题/样式/脚本切换。
- 原始 HTML 行为（`raw.md`）与 `file://` 离线打开：脚本与 onclick 执行、复制按钮反馈、主题字体加载、零外部请求。
- 失败/预算（2B 逐项分组）：缺失图片与视频（`missing-media.md`）确认弹窗分别进入「未能内嵌的图片（1）」「无法离线内嵌的媒体或 iframe（1）」并保留绝对 URL；`html-doc.md` 的 module/non-JS 脚本与 video/audio/iframe 分别进入「未能内嵌的脚本（2）」「无法离线内嵌的媒体或 iframe（3）」，副标题写「3 个媒体或嵌入内容」；`--export-max-bytes 1` 的 `image-only.md` 把图片归入「部分资源超出导出资源上限（1）」（路径 `/pic.png`，不重复进图片分组）；外部图片失败进入「未能内嵌的图片（2）」；拦截 `roboto-latin-wght-normal.woff2` 的字体失败进入「未能内嵌的字体（1）」并回退系统字体。
- 文案与路径标签：确认正文为已批准「继续导出会跳过未内嵌内容并保留原地址，离线打开会缺失；也可改用导出离线包。仍要继续吗？」；主按钮「跳过并导出」；新分组帮助原因/建议按已批准清单；复制反馈新内容分组用「未内嵌内容：」、链接组保留「未内嵌链接：」。
- 测试环境说明：无头 Chrome 159 下跨源 `fetch`（即使响应带 `Access-Control-Allow-Origin: *`）被浏览器拦截为 `Failed to fetch`，因此 CORS 成功嵌入分支由 `_web-pure.mjs` 在 Node 桩网络边界下执行真实 TS 纯函数断言（非源码字符串锁定），真实跨源成功分支不在集成断言范围（测试环境限制，不改变产品逻辑）。
- 超大代码块（>256K）在集成场景临时生成，导出不阻塞且代码条标记「高亮已关闭」。

## 运行

```bash
cargo test --test unit_export exp_03
node tests/run-feature.mjs EXP-03
```

`huge-code.md`、外部图片与慢请求由集成场景动态生成/拦截，不写入仓库。
