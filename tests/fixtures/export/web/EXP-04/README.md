# EXP-04 · 单文件 HTML：链接文档递归、部分确认与复制反馈

规范：[`docs/features/export/web/EXP-04.md`](../../../../../docs/features/export/web/EXP-04.md)。

## 覆盖分支

- 递归与去重：`doc.md` → `guide.md`、`deep/one.md`、`deep/two.md`、`sub/`、`page.html`，重复链接/片段/回链/循环不重复收集；`?raw/download/view/__mirador`、根 `/`、外链与纯文本链接保留绝对 URL、不抓取。
- 限制：`chain.md` 在 `--export-max-pages 1`、`--export-max-depth 1`、`--export-max-bytes 1` 下分别触发页数/深度/预算分组；`--export-max-pages 0 --export-max-depth 0 --export-max-bytes 0` 的反馈显示「不限制」。
- 问题分组与复制反馈：`issues.md` 覆盖真实 404（两条同组）、403、500、418、3 秒超时、网络失败、200 无正文、非目录（`plain`）；复制反馈包含原因/建议/诊断码/路径/汇总/设置，成功与失败状态、返回空闲。
- 确认弹窗：`missing-only.md` 与 `issues.md` 的默认焦点取消、焦点陷阱、帮助 tip、复制反馈、取消/Esc/外点、关闭回焦、确认前不下载、确认后下载。
- HTML 页切换与锚点：`file://` 导出页内 `#pN`/`#pN-anchor`、HTML head/body/脚本切换、HTML → Markdown 链接、后退/深链、根导航、页内与跨页锚点。
- 导出成功/失败/取消状态与无 JS 正文可读、复制按钮隐藏。

## 运行

```bash
cargo test --test unit_export exp_04
node tests/run-feature.mjs EXP-04
```

超时/403/500/418/网络/无正文由集成场景用 CDP Fetch 拦截返回；`file://` 导出文件写在临时目录。
