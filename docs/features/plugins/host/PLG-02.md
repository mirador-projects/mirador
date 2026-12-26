---
id: PLG-02
fixture: tests/fixtures/plugins/host/PLG-02
unit: tests/unit_plugins.rs::host::plg_02_builtin_contributions_fallbacks
integration: tests/integration/plugins/host.mjs
---

# PLG-02 内置插件贡献、禁用回退与页面联动

## 行为

内置插件通过类型化端口向宿主贡献能力，路由/页面只按端口判断，不直接引用插件 id：

- `ext-markdown`：Markdown 预览（优先级 700）、TOC/代码/行定位岛；关闭后 `.md`/`.markdown` 由路由回退为原字节（`text/markdown`），不再渲染 `markdown-body`，导出入口失效。
- `ext-source`：源码预览（100）、`HtmlSource` 动作、源码/minimap 岛；关闭后文本与源码页变为惰性 `text/plain` 回退，HTML 的 `?raw=1` 也改为 `text/plain`，目录不再给出 `?raw=1` 源码入口。
- `ext-highlight`：高亮服务 + `highlight.css`/`highlight.js` 资产；关闭后源码页仍可读，但不加载高亮脚本、不输出 `language-*` 类名。
- `ext-search-content`：内容搜索服务；关闭后搜索只按文件名，表单提示改为「搜索文件名」。
- `ext-media`：媒体预览（600）与媒体岛；关闭后目录行不再带 `data-media`。
- `ext-archive`：压缩包预览（900）；关闭后 `/sample.zip/` 虚拟目录 404。
- `ext-html`：HTML/XHTML 预览（800）；关闭后 `.html`/`.xhtml` 在**主 origin** 以附件返回（`text/html` / `application/xhtml+xml` + `Content-Disposition: attachment`）；HTML/XHTML 始终在主 origin 交付，不设第二 origin。
- `ext-export`：导出动作与导出岛；关闭后文档页无导出按钮，`?__mirador=export` 与 `?__mirador=offline` 404。

依赖关系使关闭上游产生级联：关闭 `ext-markdown` 或 `ext-html` → `ext-export` Blocked；关闭 `ext-source` → `ext-highlight` Blocked（高亮资产同时消失）。目录、文件读取、下载等核心能力不受插件开关影响。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 默认全开 | 全部内置插件启用 | Markdown 渲染、源码高亮/源码页、HTML/XHTML 顶层原文或源码、媒体行、压缩包虚拟目录、正文搜索、导出按钮与 `?__mirador=export` 全部生效 | 单元 + 集成 |
| 关闭 Markdown | `ext-markdown=false` | `.md` 返回 `text/markdown` 原字节；无 `markdown-body`；搜索表单 `placeholder="搜索文件名"`；`export`/`offline` 404 | 单元 + 集成 |
| 关闭 Source | `ext-source=false` | `.rs` 回退 `text/plain` 惰性文本；`note.html?raw=1`/`note.xhtml?raw=1` 为 `text/plain`；目录无 `?raw=1`；无高亮资产；`ext-highlight` Blocked | 单元 + 集成 |
| 关闭 HTML | `ext-html=false`、source 开启 | `note.html`/`note.xhtml` 变为主 origin 附件；`?raw=1` 也返回附件；目录仍保留 `?raw=1` 链接 | 单元 + 集成 |
| 关闭 Media/Archive | `ext-media=false` / `ext-archive=false` | 目录无 `data-media`；`/sample.zip/` 404 | 单元 + 集成 |
| 关闭内容搜索 | `ext-search-content=false` | 正文命中消失；文件名搜索仍工作；占位文案为「搜索文件名」 | 单元 + 集成 |
| 关闭导出 | `ext-export=false` | `action(Export)`/`island(Export)` 清除；导出按钮、`?__mirador=export`、`?__mirador=offline` 均不可用 | 单元 + 集成 |
| 关闭高亮 | `ext-highlight=false` | 源码页无 `/_assets/highlight.js`、无 `language-rust`，正文仍可读 | 单元 + 集成 |
| 关闭 Markdown（仅） | `ext-markdown=false`，其余插件开启 | `.md` 直接内联 `text/markdown` 原字节，不渲染正文，也不出现拦截页 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/plugins/host/PLG-02/README.md`](../../../../tests/fixtures/plugins/host/PLG-02/README.md)（含 Markdown/源码/HTML/XHTML/媒体/压缩包/搜索样例；`sample.zip` 与 `pixel.png` 复制自旧夹具已审计样例）。
- 单元测试：`tests/unit_plugins.rs::host::plg_02_builtin_contributions_fallbacks`（`tests/unit/plugins/host/plg_02_builtin_contributions_fallbacks.rs`），精确断言各插件贡献的端口、优先级与逐项关闭后的回退。
- 集成测试：`tests/integration/plugins/host.mjs` 的 `PLG-02`，以真实二进制与多种 `[plugins]` 组合验证路由、目录、搜索、导出、附件与回退边界。
- 实现入口：[`src/plugins/*.rs`](../../../../src/plugins)、[`src/server/routing.rs`](../../../../src/server/routing.rs)（`serve_by_kind`、`handle_special_queries`）、[`src/server/content.rs`](../../../../src/server/content.rs)（`serve_raw`、`serve_plain_fallback`、`serve_file`）、[`src/server/browse.rs`](../../../../src/server/browse.rs)。

## 实现入口

- `builtin_plugins()` 注册 8 个内容/预览插件 + 2 个格式化插件；`Context` 的 preview/action/island/asset/service 端口。
- `serve_by_kind` 中 `source_enabled`/`markdown_enabled`/`html_enabled` 决定各类型回退；`handle_special_queries` 检查 `Export` 动作与 Markdown 预览。
- `serve_raw`（按扩展名 MIME 流式原字节）、`serve_plain_fallback`（惰性 `text/plain`）、`serve_file`（附件下载）。
- `page_islands`/`highlight_assets` 按端口决定岛清单与高亮资源。

## 已知边界

- **关闭 `ext-html` 时 `?raw=1` 也是附件**：`Kind::Html if !html_enabled => serve_file(attachment)` 分支先于源码页分支，即使 `ext-source` 仍启用也不会给出源码页；而目录行仍保留 `?raw=1` 链接（点击得到附件）。自动化已记录该实测行为。
- **关闭 Markdown 预览**：`Kind::Markdown if !markdown_enabled => serve_raw` 直接返回 `text/markdown` 原字节，不经过拦截页。source 插件启用时本来就可通过 `?raw=1` 读取源码，且 MIME 不是 `text/html`，不会执行脚本；关闭预览只是让源码直接内联。
- 关闭 Markdown 且 source 启用时，`.md` 走 `serve_raw` 而不是 `serve_plain_fallback`，因此 MIME 仍是 `text/markdown`（不是 `text/plain`）；关闭 source 不会改变这一分支顺序。
- 导出入口只依赖 `ext-export`、`ext-markdown` 与 Markdown 类型：不再受 Trust/safe/open 门禁限制；`offline` 的 prepare/download token 机制保留。PLG-02 的自动化覆盖插件开关回退。
- `sample.zip` 在关闭 `ext-archive` 时 `/sample.zip/` 404，但仍会作为普通文件出现在目录中。
