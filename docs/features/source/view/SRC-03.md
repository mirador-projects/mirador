---
id: SRC-03
fixture: tests/fixtures/source/view/SRC-03
unit: tests/unit_source.rs::view::src_03_lightweight_source_mode
integration: tests/integration/source/view.mjs
---

# SRC-03 超大文件轻量模式

## 行为

- **判定**：`--max-preview > 0` 且文件字节数 **严格大于** 上限时进入轻量源码模式。`--max-preview=0` 表示不限制；空文件（0 字节）永不轻量；大小恰好等于上限仍为普通源码。`--max-preview` 根据解码后的文件字节数判断，与内容是否为 UTF-8 无关。
- **轻量标记**：`<body … data-source-lite="1">` 与源码容器 `data-source-lite="1"` 同时出现。源码页通知文案为「文件超过预览上限（<size>），已改用轻量源码模式：关闭语法高亮、缩略图、页内搜索和行锚点。」；容器仍为 `.source-wrap`，但不再输出 `language-*`、`data-format-*`、`data-soft-wrap`、`<span id="L<n>">` 或格式化/查找控件；无行号定位点、不挂 `source` 岛，因此不参与源码页行定位（见 SRC-01/SRC-02）。
- **内容与操作**：轻量页仍输出解码后的完整文本、纯数字 gutter（无定位点）、复制按钮（带检测 `data-charset`）与「下载」链接 `/rel?download=1`。动作统一为「复制 → 下载」；**轻量模式一律不显示「预览」动作**（超限 HTML 源码页与超限 Markdown 相同，`source_page_head` 仅在非轻量时输出预览）。普通源码页没有下载动作，HTML 普通源码页保留「预览」。
- **高亮与岛屿**：轻量模式不加载 `/_assets/highlight.js` 与 `highlight.css`，`data-islands` 为 `appearance nav islandhead more totop scrollbar filetools`，不挂 `source`/`minimap` 岛；无 `find-open`/`find-panel`/`format-toggle`。
- **同时分块**：若文件同时满足 `>256 KiB` 且物理行数 `>500`（见 SRC-02），仍按 SRC-02 的分块规则输出完整文本（每块纯数字 gutter、`source-chunked`、`data-source-lines` 为物理行数），并同时带 `data-source-lite="1"`；提示同时包含轻量通知与「文件较大（…）」分块说明，但无行号定位点、语言类、高亮或格式化。
- **按文件类型**：超限 Markdown 直开直接进入轻量源码页，不渲染 `.markdown-body`、不显示「预览」/导出；`?raw=1` 相同。超限 HTML 直开仍是原始 HTML 文档（无 mirador 外壳、无 CSP、原字节）；`?raw=1` 源码页为轻量。图片/音视频不受 `--max-preview` 限制，始终原字节内联，只有显式 `?download=1` 才是附件；目录行仍保留媒体标记。
- **搜索侧打开（不改轻量页能力）**：全局搜索的内容行在文件超过 `--max-preview` 时给出普通文件页 `href`（无 `?raw=1`、无 `#L`）与 `locate:false`，点击只打开文件（Markdown/文本/源码进入轻量源码页顶部、不渲染 `.markdown-body`；HTML/XHTML 按原字节文档打开），不尝试行定位；轻量源码页保持现状（无 `L` 定位点、无 source 岛、无页内搜索/高亮），不新增“返回不支持”提示。`--max-preview=0` 视为不限制，源码页非轻量，搜索行仍 `locate:true` 精确定位。
- **下载与编码**：`?download=1` 永远返回原字节附件，不受轻量模式影响；非 HTML 文本的下载 `Content-Type` 带检测 charset（如 GBK → `text/plain; charset=gbk`），轻量页编码徽标与复制 `data-charset` 同为检测结果。HTML 下载保持 `text/html` 且不强制 charset。
- **无 JS 降级**：已移除；禁用脚本不再承诺轻量页可读、分块或 `#L` 定位。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 上限边界 | `--max-preview 32`：10 B / 32 B / 33 B | 10 B 与 32 B 普通源码；33 B 轻量 | 单元 + 集成 |
| 关闭限制 | `--max-preview=0` | 33 B 与 5 KB 长行均普通源码；恢复 source/minimap 岛与软换行 | 单元 + 集成 |
| 空文件 | 0 B，含 `--max-preview 1` | 永不轻量，`0 KB`、1 行、一个空行号定位点 | 单元 + 集成 |
| 轻量标记 | 33 B 文本 | body 与 `.source-wrap` 带 `data-source-lite=1`，文案/动作/岛屿符合轻量契约 | 单元 + 集成 |
| 无查找/格式化/高亮 | 轻量文本 | 无 find/format、无 `language-*`、无 `data-format-*`、无高亮资产、无 `data-soft-wrap` | 单元 + 集成 |
| 长行 | >4096 字符且轻量 | 保留全文、无软换行 | 单元 + 集成 |
| 分块 + 轻量 | >256 KiB 且 >500 行，超上限 | `source-chunked` + `data-source-lite`；两段提示；无定位点/高亮；复制+下载 | 单元 + 集成 |
| 超限 Markdown | `big.md`、`?raw=1` | 直接轻量源码；无 `markdown-body`/预览/导出 | 单元 + 集成 |
| 未超限 Markdown | `guide.md` | 正常渲染文档，非轻量 | 单元 + 集成 |
| 超限 HTML | `page.html` 与 `?raw=1` | 直开原字节 HTML；源码页轻量且动作统一为复制 + 下载（无预览） | 单元 + 集成 |
| 媒体不受限 | 40–42 B PNG/MP4/WAV 配 1 B/32 B 上限 | 原字节内联、无附件头、目录保留媒体标记；仅 `?download=1` 附件 | 单元 + 集成 |
| 搜索超限行打开 | `--max-preview` 小于文件大小的内容命中行 | 搜索 `locate:false` + 普通文件页 href（无 `?raw=1/#L`）；点击打开普通文件页（Markdown/文本/源码为轻量源码页顶部、不渲染 `.markdown-body`；HTML/XHTML 为原始文档）不定位；轻量页无定位点/无 source 岛不变；`--max-preview=0` 仍 `locate:true` | 单元 + 集成 + 浏览器 |
| 下载/编码 | `gbk-lite.txt`、`big.md`、`page.html` | 原字节附件；文本下载带检测 charset；HTML 不强制 charset | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/source/view/SRC-03/README.md`](../../../../tests/fixtures/source/view/SRC-03/README.md)（`small.txt` 10 B、`exact.txt` 32 B、`over.txt` 33 B、`empty.txt`、`guide.md`、`big.md`、`page.html`、`img.png`/`clip.mp4`/`tone.wav`、`gbk-lite.txt`、`longline.txt`；分块轻量文件由集成临时生成）。
- 单元测试：[`tests/unit/source/view/src_03_lightweight_source_mode.rs`](../../../../tests/unit/source/view/src_03_lightweight_source_mode.rs)（`cargo test --test unit_source --locked --features test-support view::src_03`），覆盖严格上限/0 值/空文件、轻量属性与岛屿、分块轻量、Markdown/HTML/媒体/下载/编码、轻量静态标记及夹具大小守卫。
- 集成测试：[`tests/integration/source/view.mjs`](../../../../tests/integration/source/view.mjs) 的 `SRC-03`（`node tests/run-feature.mjs SRC-03`），真实 HTTP 与 Chrome 验证轻量页实际行为、分块轻量以及 `--max-preview 0` 恢复普通源码。搜索超限行打开（`locate:false` + 普通文件页 href；点击进入轻量页顶部不定位；`--max-preview=0` 仍定位）由 BRW-10 的单元/HTTP/浏览器用例覆盖；轻量页自身仍保持无定位点/无 source 岛。
- 实现入口：[`src/http/source.rs`](../../../../src/http/source.rs)（`source_lite`、`source_lite_notice`、`source_lines_plain`）、[`src/http/page/mod.rs`](../../../../src/http/page/mod.rs)（轻量岛屿剔除与 highlight 资产判断）、[`src/http/routing.rs`](../../../../src/http/routing.rs)（Markdown 超限/HTML 分支）、[`web/src/islands/source.ts`](../../../../web/src/islands/source.ts)（轻量早退）、[`web/src/islands/minimap.ts`](../../../../web/src/islands/minimap.ts)（轻量不挂）。

## 行为边界

- **轻量模式统一动作集**：`source_page_head` 仅在 `!source_lite` 时输出「预览」；轻量 HTML 源码页为「复制 / 下载」，与轻量 Markdown 一致（此前 HTML 轻量页多出预览动作的不一致已修复；普通 HTML 源码页仍保留预览）。
- **轻量通知是固定文案**：即使没有格式化器，通知仍写「关闭语法高亮、缩略图、页内搜索和行锚点」；它以当前模式语义为准，不随运行环境动态改写。
- **媒体判定在文件类型层，不在源码页**：`--max-preview` 只作用于需要服务端解码/渲染的文本、源码与 Markdown/HTML 源码分支；媒体与二进制始终原字节内联，目录媒体标记也不受上限影响。
- **HTML 直开/下载的 charset**：`streaming_charset` 只处理 Text/Markdown，HTML 直开与 HTML `?download=1` 都不强制 charset；这是 SRC-01/SEC-06 的既定边界。
- **`--max-preview` 与格式化上传上限是两套限制**：本类只验证源码页轻量判定；格式化上传/输出限制由 PLG 负责。
- **`data-source-lite` 的页面级检测**：`page.rs` 通过页面正文是否包含 `data-source-lite="1"` 字符串判定轻量，从而剔除 source/minimap 岛与高亮资产；没有单独的 Page 标记。该实现依赖字符串出现，不影响当前页面结构。
- **分块轻量没有 `#L`**：与 SRC-02 相同，分块行号定位点只在客户端生成；轻量页无法通过 `#L` 定位，也没有行号定位点（无 `source` 岛），这是客户端增强边界。
- **搜索不改变轻量页**：轻量源码页仍不支持行定位；搜索端在超 `--max-preview` 时只给普通文件页链接并 `locate:false`（打开文件、不定位），不向轻量页传定位 hash、不新增提示；未超限的搜索内容行仍用 `#L<n>C<start>-<end>` 精确跳转，且为一次性范围目标（源码页落地去 hash、2.4 秒清高亮、刷新不重播，见 SRC-01/SRC-02）。
