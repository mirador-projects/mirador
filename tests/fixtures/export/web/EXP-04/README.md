# EXP-04 · 单文件 HTML：链接文档递归、部分确认与复制反馈

规范：[`docs/features/export/web/EXP-04.md`](../../../../../docs/features/export/web/EXP-04.md)。

## 覆盖分支

- 递归与去重：`doc.md` → `guide.md`、`deep/one.md`、`deep/two.md`、`sub/`、`page.html`，重复链接/片段/回链/循环不重复收集；`?raw/download/view/__mirador`、根 `/`、外链与纯文本链接保留绝对 URL、不抓取。
- 限制：`chain.md` 在 `--export-max-pages 1`、`--export-max-depth 1`、`--export-max-bytes 1` 下分别触发页数/深度/预算分组；`--export-max-pages 0 --export-max-depth 0 --export-max-bytes 0` 的反馈显示「不限制」。
- 问题分组与复制反馈：`issues.md` 覆盖真实 404（两条同组）、403、500、418、慢链接最终成功、网络失败、200 无正文、非目录（`plain`）；确认正文为已批准「继续导出会跳过未内嵌内容并保留原地址，离线打开会缺失；也可改用导出离线包。仍要继续吗？」，按钮为复制反馈信息/取消/「跳过并导出」；链接分组路径标签「未内嵌链接：」；复制反馈包含原因/建议/诊断码/路径/汇总/设置，成功与失败状态、返回空闲。
- 逐项分组与预算归因：`_web-pure.mjs` 的 `assertExportIssuesPure` 以真实模块断言图片/样式/脚本/链接文档/媒体或 iframe/字体的固定顺序、标题、路径标签、已批准帮助文案与副标题量词（仅音视频写「音视频」，含 iframe 写「媒体或嵌入内容」，字体「个字体资源」）；预算导致的资源失败只进入「部分资源超出导出资源上限（N）」，链接预算仍进入「超出导出资源上限（N）」。
- 链接 key 归一化：`_web-pure.mjs::assertExportLinksPure` 以真实 `links.ts` 覆盖百分号解码/大小写扩展/目录尾斜杠/根链接/内部查询标记/页哈希；缺失导出触发器（移除 `#export-html`）后取消不恢复已移除控件由 `_web-04.mjs` 覆盖。
- 确认弹窗：`missing-only.md` 与 `issues.md` 的默认焦点取消、焦点陷阱、帮助 tip（同一时刻只开一个；快速切换 info-0/info-1 后第一次 Esc 关闭当前 tip、第二次关弹窗）、复制反馈、取消/Esc/外点、关闭回焦、确认前不下载、确认后下载。
- HTML 页切换与锚点：`file://` 导出页内 `#pN`/`#pN-anchor`、HTML head/body/脚本切换、HTML → Markdown 链接、后退/深链、根导航、页内与跨页锚点。
- 导出成功/失败/取消状态。

## 运行

```bash
cargo test --test unit_export exp_04
node tests/run-feature.mjs EXP-04
```

超时/403/500/418/网络/无正文由集成场景用 CDP Fetch 拦截返回；`file://` 导出文件写在临时目录。
