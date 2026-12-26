# PLG-02 内置插件贡献、禁用回退与页面联动

- 规范：[`docs/features/plugins/host/PLG-02.md`](../../../../../docs/features/plugins/host/PLG-02.md)
- 运行：`cargo test --test unit_plugins plg_02`、`node tests/run-feature.mjs PLG-02`

## 夹具内容

`root/` 包含：`demo.md`（Markdown 渲染与导出入口）、`demo.rs`（源码页/高亮/格式化入口）、
`note.html` 与 `note.xhtml`（HTML/XHTML 预览与 `?raw=1` 源码）、`pixel.png`（目录媒体行与预览岛）、
`plain.txt`（内容搜索正文命中）、`sample.zip`（压缩包虚拟目录）、`data.json`（搜索/AJAX 资源）。
`sample.zip` 与 `pixel.png` 复制自旧夹具的已审计小样例；其余文件是独立小样例，不跨夹具引用。
假工具与 `settings.toml` 开关在测试临时目录生成。

## 覆盖分支

- 默认全开：Markdown 渲染、源码页高亮/格式化、HTML/XHTML 预览、媒体行、压缩包虚拟目录、内容搜索、导出入口全部生效。
- 关闭 Markdown：`.md` 回退原字节；搜索表单变为仅文件名；`?__mirador=export`/`offline` 404。
- 关闭源码：`.rs` 回退 `text/plain` 惰性文本；`note.html?raw=1`/`note.xhtml?raw=1` 为 `text/plain`；目录无 `?raw=1`；高亮资源消失。
- 关闭 HTML：`note.html` 与 `note.xhtml` 变成主 origin 附件（`text/html`/`application/xhtml+xml`），不再走第二 origin。
- 关闭媒体/压缩包/搜索内容/导出：目录无 `data-media`、压缩包虚拟目录 404、正文搜索降级为文件名、导出按钮与接口消失。
- 仅关闭 Markdown（其余插件开启）：`.md` 直接内联 `text/markdown` 原字节，不渲染正文，记录为已知边界。
