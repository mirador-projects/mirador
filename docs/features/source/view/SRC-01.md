---
id: SRC-01
fixture: tests/fixtures/source/view/SRC-01
unit: tests/unit_source.rs::view::src_01_source_page_entry_head_actions_line_anchors
integration: tests/integration/source/view.mjs
---

# SRC-01 源码页入口、页头、操作与行号/行锚点

## 行为

- **入口**：`source_page` 服务文本/源码类文件（含未知扩展名经文本嗅探、无扩展名、隐藏文件、`.env`）。Markdown 在 `?raw=1` 或超过 `--max-preview` 时进入源码页；HTML/XHTML 在 `?raw=1` 时进入源码页。关闭 `ext-source` 后：文本回退为 `text/plain`、Markdown raw 回退为原始 `text/markdown`、HTML raw 回退为惰性 `text/plain`，不再生成源码页外壳；HTML/XHTML 直开仍是主 origin 原字节文档。
- **页头**：顶栏标题为文件名，面包屑为根目录 + 当前文件（嵌套文件中间目录可点），岛头按固定顺序显示「类型 / 大小 / 检测编码 / 行数 / 修改时间」五个徽标。编码徽标带 `检测编码：<label>` 提示；行数为 `text.split('\n')` 的行数加「行」；修改时间为本地 `YYYY-MM-DD HH:mm`。`source-kind` 与 `source-encoding` 类分别标记类型与编码徽标。源码页只渲染顶栏、面包屑、岛头与正文，不输出独立页头 `<header class="page-head">`。
- **操作**：顺序固定为搜索（查找面板）、格式化（有可用 provider 时）、复制、下载（仅轻量源码）、预览（Markdown 与 HTML/XHTML 源码页的预览始终链接到主 origin 的 `/rel`；归档内用归档虚拟路径）。普通源码页没有下载动作，但仍保留 `?download=1` 路由。复制按钮携带检测到的 `data-charset`。
- **行号与代码**：小源码逐行输出 `<a id="L<n>" href="#L<n>">n</a>`，`.gutter` 与 `.code` 同步换行；每行代码经 HTML 转义后以 `\n` 结尾；`code` 仅按扩展名/文件名附 `language-*` 类，服务端不输出任何高亮 `<span>`/`hljs` 类。文件末尾换行会产生额外的空行与行锚点（例如 8 行内容 + 尾换行 = 9 行）；空文件为 1 行空内容；无尾换行按 1 行内容处理。
- **语言标签**：`md/markdown` → Markdown，`mdx` → MDX，`html/htm` → HTML，`xhtml/xht` → XHTML，`json` → JSON，`rs` → Rust，`py` → Python，`txt`/无扩展名/未知扩展名/`.env` → 文本；文件名 `Dockerfile`/`Makefile` 有专用标签。高亮语言类独立映射（`md/mdx` → markdown、HTML/XHTML/XML → xml、`.env` 无扩展名故无类）。
- **查询优先级**：`?download=1` 始终返回原字节附件并优先于 `?raw=1`；`?raw=1` 在 Markdown/HTML 上进入源码页并优先于 `?view=1`；`?view=1` 与 `?raw=0` 不改变语义（Markdown 仍渲染文档，HTML 仍返回主 origin 原文档）。HEAD 返回与 GET 相同的页面头与 `Content-Length`，但不发送正文；下载 HEAD 保留附件头与原始长度。
- **无 JS**：服务端已输出完整转义文本与小源码行锚点；禁用脚本后仍可读全文、锚点仍在 DOM 中，但不会生成高亮、软换行包装、查找标记或 minimap。
- **岛屿**：普通源码页 `data-islands` 为 `appearance nav search islandhead more totop scrollbar filetools source minimap`；不挂 `toc/code/linetarget/media/export`，也没有 TOC 轨或导出动作。轻量源码页见 SRC-03；关闭 `ext-highlight` 时源码页仍挂 source/minimap 岛，但去掉高亮资产与 `language-*`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 文本直开 | `/demo.rs`、`/plain.txt`、`/notes` | 源码页、锚点逐行、转义代码、正确标签/语言类 | 单元 + 集成 |
| 空文件/无尾换行 | `empty.txt`、`nonl.txt` | 0 KB / 1 行；无尾换行仍 1 行；空文件一个空锚点 | 单元 + 集成 |
| 超长行 | 首行 >4096 字符 | 小源码 `data-soft-wrap=1`，内容完整 | 单元 + 集成 |
| HTML 转义 | 含 `<script>`、`&`、`"`、`<b>` 的文本 | 全程实体转义，代码内不出现原始标签 | 单元 + 集成 |
| 语言映射 | `.md/.mdx/.html/.xhtml/.json/.rs/.py/.txt/未知/.env` | 徽标与 `language-*` 对应；`.env` 为文本且无类 | 单元 + 集成 |
| 隐藏文件 | `.hidden.txt`、`.env` | 可直开；`.hidden.txt` 文本；`.env` 文本且 Prettier 仍匹配 | 单元 + 集成 |
| 嵌套文件 | `sub/nested.py` | 顶栏文件名、面包屑含 `/sub/`、Python 标签 | 单元 + 集成 |
| 动作顺序 | 内置 Prettier（JSON/Markdown/HTML）与无 provider（Rust/文本） | 搜索 → 格式化 → 复制 → 预览；无 provider 时无格式化；普通源码无下载 | 单元 + 集成 |
| 查询优先级 | `?raw=1&view=1`、`?raw=1&download=1`、`?raw=0`、`?view=1` | download 胜；raw 胜 view；view/raw=0 不改变语义 | 单元 + 集成 |
| HEAD | 源码页与 `?download=1` | 空正文、页面/附件头与长度正确 | 单元 + 集成 |
| HTML 直开 | `/page.html`、`/page.html?view=1`、`/page.xhtml` | 主 origin 原文档字节，无 mirador 外壳/CSP；`?raw=1` 才是源码页 | 单元 + 集成 |
| HTML/XHTML 源码预览 | `/page.html?raw=1`、`/page.xhtml?raw=1` | 预览始终指向主 origin 同路径 `/page.html` / `/page.xhtml` | 单元 + 集成 |
| Markdown 源码预览 | `/notes.md?raw=1`、`/notes.md` | 源码页预览指向 `/notes.md`；直开渲染文档 | 单元 + 集成 |
| 归档 HTML | `bundle.zip/docs/page.html?raw=1` | 预览指向主 origin 归档虚拟路径 `/bundle.zip/docs/page.html` | 单元 |
| 插件回退（source） | `ext-source=false` | 文本/HTML raw 惰性 `text/plain`；Markdown raw 原始 `text/markdown`；无源码外壳 | 单元 + 集成 |
| 插件回退（highlight） | `ext-highlight=false` | 源码页保留锚点/查找，去掉高亮资产与 `language-*` | 单元 + 集成 |
| 无 JS | 禁用脚本打开 `/demo.rs`，点击查找 | `html.no-js`、全文可读、服务端锚点在 DOM、无高亮/岛屿增强；查找按钮不打开面板 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/source/view/SRC-01/README.md`](../../../../tests/fixtures/source/view/SRC-01/README.md)（`demo.rs`、`plain.txt`、`notes`、`mdx.mdx`、`notes.md`、`page.html`、`page.xhtml`、`data.json`、`escape.txt`、`empty.txt`、`nonl.txt`、`longline.txt`、`unknown.xyz`、`sub/nested.py`、`.env`、`.hidden.txt`）。
- 单元测试：[`tests/unit/source/view/src_01_source_page_entry_head_actions_line_anchors.rs`](../../../../tests/unit/source/view/src_01_source_page_entry_head_actions_line_anchors.rs)（`cargo test --test unit_source view::src_01`），覆盖入口、页头徽标与顺序、动作顺序、逐行转义/行锚点、语言标签、查询优先级与 HEAD、主 origin 预览目标（含归档与 HTML/XHTML）、插件回退。
- 集成测试：[`tests/integration/source/view.mjs`](../../../../tests/integration/source/view.mjs) 的 `SRC-01`（`node tests/run-feature.mjs SRC-01`），真实二进制/HTTP 校验 HTML 原字节、Markdown/HTML/XHTML 预览目标与插件回退，真实 Chrome 校验无 JS 可读性。
- 实现入口：[`src/server/source.rs`](../../../../src/server/source.rs)（`source_page`、`source_page_head`、`source_lines`、`source_language_label`、`highlight_language`、`source_preview_href`）、[`src/server/routing.rs`](../../../../src/server/routing.rs)、[`src/server/page.rs`](../../../../src/server/page.rs)、[`src/server/content.rs`](../../../../src/server/content.rs)。

## 已知边界

- **`.env` 的语言标签与高亮不一致**：`Path::extension()` 对 `.env` 返回空，故徽标为「文本」且不输出 `language-*`；但 Prettier 的 `dot-properties` provider 仍按文件名匹配，页面会出现「格式化」动作并带 `data-format-provider="prettier-dot-properties"`。测试固定了当前行为，未修改生产代码。
- **行数按 `split('\n')` 计**：文件以换行结尾时行数 = 内容行数 + 1，并多渲染一个空行/空锚点；空文件为 1 行。`format_size` 在 1 KB 以下显示 `<1 KB`，在 HTML 中表现为 `&lt;1 KB`。
- **格式化动作取决于运行环境**：单元与集成使用 `PATH=''` 或内置 Prettier，因此动作顺序可重复；真实环境若探测到 rustfmt/shfmt 等系统工具，对应文件会额外出现「格式化」按钮（由 PLG 功能负责）。普通源码页的下载动作始终不渲染，下载链接也不会出现在源码页标记里。
- **预览目标始终同源**：源码页的「预览」一律写主 origin 的 `/rel`（归档内为归档虚拟路径）；HTML/XHTML 直开就是该路径在主 origin 的原字节文档。
- **插件回退的 MIME**：`serve_plain_fallback` 使用 `text/plain` 且不强制 charset（`streaming_charset` 只处理 Text/Markdown）；`ext-source=false` 时 HTML raw 的内容类型是 `text/plain` 而非 `text/plain; charset=utf-8`。
- **隐藏文件目录项**：目录列表只跳过隐藏目录，隐藏文件（含 `.env`）仍会列出并可直接访问；本类只验证直接访问与渲染。
