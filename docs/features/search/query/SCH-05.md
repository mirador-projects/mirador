---
id: SCH-05
fixture: tests/fixtures/search/query/SCH-05
unit: tests/unit_search.rs::query::sch_05_links_line_targets_and_search_ui
integration: tests/integration/search/query.mjs
---

# SCH-05 结果链接、行定位与搜索交互

## 行为

**结果结构**：每个结果组是 `<section class="result-group" data-kind data-match data-hits [data-truncated]>`，内含一个 `<a class="result-head" href … aria-label="打开 <display>">`（图标、路径的目录/名称两段、kind 徽标、结果数徽标）与 0..N 个 `<a class="hit" href … aria-label="打开 <path> 第 <n> 行">`（“第 n 行”+ 片段）。没有独立的“打开文档/打开源码”按钮，也没有“命中/实时扫描/源码 Ln”旧文案。Folder 组标题链接 `/dir/` 且无 hit 行；Doc/Text 文件标题链接 `/path`；File 标题链接 `/path`；不可解码的文本文件名称命中（fallback）标题链接父目录（根用 `/`，否则 `/parent/`），并带 `data-return-dir="<href>"`、`data-return-file="<basename>"`；aria label 仍使用完整相对路径（`打开 sub/broken-utf32.md`）。

**行链接**：Doc 与普通 Text 的内容行是 `/path#L<n>`；Text 中 HTML 家族（`html`/`htm`/`xhtml`/`xht`）的内容行是 `/path?raw=1#L<n>`；名称命中/文件标题不带行号。路径按段编码（空格→`%20`、`#`→`%23`、中文→UTF-8 百分号、引号 `%22`；`&` 保留但在 HTML 属性中转义为 `&amp;`）；显示文本、aria、片段均 HTML 转义。

**loading 场景**：`result-head` 与 `hit` 带 `data-loading-scene`：Folder/fallback 为 `generic`；Doc/Text 统一 `preview`；File 走 `file_link_scene`——归档容器 `extract`、浏览器可显示 MIME（图片/pdf/音视频）`preview`、普通二进制下载无该属性；搜索页表单与顶栏搜索表单 `data-loading-scene="search"`，顶栏 `#search-open` 为 `generic`；`a.search-more` 不带 loading 场景（由 JS fetch 处理）。提交顶栏表单或搜索页表单时，延迟约 180ms 后显示全站统一 loading 卡片：“正在搜索…”/`role=status`/`aria-live=polite`/`scene=search`（`se-lens` 等场景动画）、居中紧凑、覆盖全屏；落页后无残留遮罩；`prefers-reduced-motion` 不影响静态代表帧。

**行定位落点**：
- Markdown `/doc.md#L<n>`：文档页 `linetarget` 岛按 `data-sourcepos` 找覆盖该行的最小块，加 `.line-target` 并滚动到块（约 2.4s 后移除）；`#L` 也可指向代码块内的 `src-line` 锚点。落点验证：URL hash、`.markdown-body .line-target` 文本/`data-sourcepos`。
- 文本/源码 `/path#L<n>`：源码页 `source` 岛给 gutter 行锚点加 `.target` 并插入 `.source-target-line` 高亮层，滚动到该行；分块/大文件行目标由 SRC 类负责。
- HTML/XHTML `?raw=1#L<n>`：打开主 origin 源码页（标题含“源码”），同样以 `.gutter a#L<n>.target` + `.source-target-line` 定位。
- 点击文件夹标题进入目录；点击文档标题进入渲染页（无 hash）；点击 fallback 标题进入父目录后，`dirrows` 消费 sessionStorage 里的返回目标并给匹配行加 `.is-return`（短暂高亮），记录随即移除。

**顶栏搜索浮层**：`#search-open` 是真实链接 `/search?__mirador=search[&dir=]`，`data-loading-scene="generic"`；`#search-pop` 内含 `#search-form`（`action=/search`、`method=get`、隐藏 `__mirador=search`、仅真实可搜索目录带隐藏 `dir`、`q` 预填当前页查询、placeholder/aria 为“搜索文件名和内容”或插件关闭时“搜索文件名”）。桌面点击按钮或按 `/` 打开浮层（`hidden=false`、`aria-expanded=true`、焦点进入 `#search-input`，不导航）；输入框内输入 `/`、带 Ctrl/Meta/Alt 的 `/` 不触发；Esc 或外点关闭；与外观浮层共享层叠栈：`/` 可在外观浮层之上打开搜索，首次 Esc 只关搜索，再按 Esc 关外观。表单提交为整页 GET 导航，保留 marker 与 `dir`，落页后表单/顶栏 scope 与结果一致。移动端（`<=900px`）不打开浮层：点击按钮按链接跳转（保留 `dir`），按 `/` 固定跳 `/search?__mirador=search`（全局、不带当前目录）；输入框/修饰键仍不触发。`--no-search` 时无浮层/按钮/表单。无 JS 时 `#search-open` 是普通链接，搜索页是原生 GET 表单，`a.search-more` 是普通 cursor 链接；无 loading、无高亮。

**查询高亮与继续搜索 JS**：`search.ts` 在结果页对 `.result-dir`、`.result-name`、`.hit-snippet` 的文本节点做大小写不敏感高亮（`<mark>`），跳过 `.icon`/`[data-icon]`/`SCRIPT`/`STYLE`/既有 `MARK`；CJK 与 emoji 之前的位置按 UTF-16 偏移正确切片，mark 保留原文大小写。继续搜索：`fetch(link.href, {Accept:'text/html', signal: AbortSignal.timeout(8000)})`；点击即加 `is-loading`/`aria-disabled` 并阻止重复点击（防重入），成功后解析 HTML、把新 `.result-group` 插到继续区之前、对新组做高亮、处理空态与 meta/exact（见 SCH-04），替换/移除继续区；不更新 URL，刷新回到首屏；失败（HTTP 非 2xx/网络/超时）后恢复可点击并显示重试文案；`pageshow` 清理 loading 状态。直接打开 cursor 页再追加不会把计数提升为精确。细节见 SCH-04 的计数/截断/空态规则。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 结果结构/链接 | `q=needle` | 7 组/8 行：Doc/Text `/path#L`，HTML/XHTML `?raw=1#L`，aria 与片段转义，无独立按钮/旧文案 | 单元 + 集成 |
| 文件夹/文件标题 | `q=目录`、`q=image`、`q=blob` | 文件夹 `/dir/` + generic + 无 hit；图片 `/image.png` preview；`.dat` `/blob.dat` 无 loading 场景 | 单元 + 集成 |
| fallback | `q=broken` | href `/sub/`、`data-return-dir/file`、generic、aria 用完整路径；点击后父目录行 `.is-return` 高亮并消费记录 | 单元 + 集成 |
| 中文/特殊路径 | `关键词`、`A&B #tag.md`、`结果 目录/` | 路径百分号编码；显示/aria/片段解码与转义；HTML 中 `&amp;` | 单元 + 集成 |
| 行定位落点 | `doc.md#L3`、`plain.txt#L2`、`code.rs#L2`、`manual.html?raw=1#L2`、`manual.xhtml?raw=1#L2` | Markdown `.line-target`；源码 `.gutter a#L.target` + `.source-target-line`；HTML 源码页标题含“源码” | 集成（浏览器） |
| 标题导航 | 文件夹标题、`doc.md` 标题 | 进入目录列表 / 渲染文档无 hash | 集成（浏览器） |
| loading 场景属性 | 各 kind、归档、二进制 | preview/generic/extract/无；表单 `search`；`a.search-more` 无场景；`#search-open` generic | 单元 + 集成 |
| 提交 loading | 顶栏表单与搜索页表单，900ms 延迟 | 180ms 后出现“正在搜索…”/status/polite/search 场景+`se-lens`、居中紧凑；落页移除；两表单一致 | 集成（浏览器） |
| 查询高亮 | `q=needle`、`q=NEEDLE`，含文件夹名/basename/目录段/片段/emoji/CJK | 全部命中加 mark，大小写不敏感，不碰 icon/badge/既有 mark，Unicode 偏移正确 | 集成（浏览器） |
| 桌面浮层 | 点击/`/`、输入框、Ctrl/Meta/Alt、Esc、外点、外观层叠 | 点击与 `/` 打开并聚焦、不导航；输入框/修饰键不触发；Esc 只关顶层、外点关闭 | 集成（浏览器） |
| 浮层表单 | `/sub/` 打开并输入 `ok body` 提交 | GET 参数含 marker/dir/q；结果首组为 scoped `ok.md`；表单/顶栏保留 scope | 集成（浏览器） |
| 内容插件关闭 | 顶栏 placeholder/aria、空页副标题 | 「搜索文件名」+ 文件名-only 副标题；basename 命中为 File | 集成（浏览器） |
| 无 JS | 文档/目录搜索链接、搜索结果页 | 真实链接可跳转；表单 marker；无 overlay/mark | 集成（浏览器） |
| 移动端 | 390px `/` 与搜索按钮 | `/` 到全局搜索（无 dir）；按钮按链接带 dir；不打开浮层 | 集成（浏览器） |
| 继续搜索 busy | 延迟 fetch，双击继续 | `is-loading`/`aria-disabled`、只发 1 次 fetch、`Accept:text/html`+abort signal；追加一批、计数重算、URL 不变；刷新回首批 | 集成（浏览器） |
| 继续搜索失败/重试 | 500 响应 | 文案切换、恢复可点、不追加；重试成功追加；新链接恢复图标+继续搜索 | 集成（浏览器） |
| 8s 超时 | fetch 在 abort 时拒绝 | ~8s 后进入失败态并可重试成功 | 集成（浏览器） |
| pageshow | 模拟 busy 后派发 pageshow | 移除 is-loading/aria-disabled；图标 span 被写成“继续搜索”（实测边界） | 集成（浏览器） |
| from-cursor 追加 | 直接打开 cursor 页再继续 | 组追加、`已显示` 计数、exact 永远 0、from-cursor 保留、URL 不变 | 集成（浏览器） |

## 验证映射

- 夹具：[`tests/fixtures/search/query/SCH-05/README.md`](../../../../tests/fixtures/search/query/SCH-05/README.md)。静态 root 覆盖 Markdown/文本/源码/HTML/XHTML、中文与特殊路径、fallback、图片/二进制、scoped 子目录；`sample.zip` 在集成临时副本生成；高亮与继续搜索小目录在集成临时目录生成。
- 单元：`tests/unit_search.rs::query::sch_05_links_line_targets_and_search_ui`（`tests/unit/search/query/sch_05_links_line_targets_and_search_ui.rs`）覆盖结果 HTML 结构、href/aria/scene/fallback 属性、中文与特殊字符编码、顶栏/表单 marker 与 loading 标记。
- 集成：`tests/integration/search/query.mjs` 的 `SCH-05`（实现于 `_query-05.mjs` → `_query-05-links.mjs` / `_query-05-continue.mjs`）以真实二进制/Chrome 覆盖行定位落点、标题导航、fallback 返回定位、高亮、浮层与键盘、移动/无 JS、提交 loading、继续搜索 fetch 全部分支。
- 实现入口：[`src/server/search.rs`](../../../../src/server/search.rs)（`search_group_html`、`render_search`、`page_search_dir`）、[`src/server/page.rs`](../../../../src/server/page.rs)（`topbar_search`、`html_page`）、[`src/server/routing.rs`](../../../../src/server/routing.rs)（`file_link_scene`）、[`web/src/islands/search.ts`](../../../../web/src/islands/search.ts)（`markNode`、`highlightSearchResults`、`mountSearch`、`mountSearchResults`）、[`web/src/islands/linetarget.ts`](../../../../web/src/islands/linetarget.ts)、[`web/src/islands/source.ts`](../../../../web/src/islands/source.ts)、[`web/src/islands/dirrows.ts`](../../../../web/src/islands/dirrows.ts)、[`web/src/return-position.ts`](../../../../web/src/return-position.ts)、[`web/src/ui/layers.ts`](../../../../web/src/ui/layers.ts)、[`web/src/ui/loading.ts`](../../../../web/src/ui/loading.ts)（提交 loading 机制见 UI-07；行定位源码内部见 SRC 类）。

## 已知边界

- **疑似产品缺陷（未改生产代码）**：`web/src/islands/search.ts` 在继续搜索按钮上使用 `link.querySelector('span')` / `more.querySelector('span')`，而第一个 `span` 是图标 span（第二个才是可见标签）。实测：
  - busy 时“正在加载…”被写进图标 span（图标被替换为文字），可见标签仍是“继续搜索”；busy 只靠 `.is-loading` 透明度与 `aria-disabled` 表达。
  - 失败时图标 span 变“加载失败，重试”，可见标签仍是“继续搜索”（按钮总文本为“加载失败，重试继续搜索”）；重试后新链接恢复图标与标签。
  - `pageshow` 把图标 span 重置为“继续搜索”，因此模拟 busy 恢复后两个 span 都显示“继续搜索”（图标丢失、重复文案）。
  本套件按上述实测行为断言并在此记录，建议后续修复选择器为标签 span（`a.search-more > span:last-child` 或专用类），修复后同步更新本规范与测试。
- **JS 追加后 body 属性残留**：见 SCH-04——`data-search-more` 在最终追加后仍为 `1`，`data-search-truncated` 不写到 body；`data-search-state`/`data-search-exact`/meta 正确。
- **fallback 返回定位用 `data-file`**：目录行没有 `data-name`，返回高亮通过 `data-file="broken-utf32.md"` 匹配；返回记录在进入目标目录时被消费，`sessionStorage` 中对应 key 被清除。
- **移动端 `/` 忽略当前目录**：代码固定 `window.location.assign('/search?__mirador=search')`，因此带 `dir` 只来自点击 `#search-open` 链接；桌面 `/` 仅打开浮层，不导航也不设置 scope。
- **浮层关闭不显式回焦**：搜索浮层 `setOpen(false)` 只隐藏并撤层，未像外观浮层那样把焦点还给 `#search-open`；输入框失焦后焦点回到 body。测试只断言隐藏与 `aria-expanded`。
- **高亮只覆盖首屏与 JS 追加的组**：服务端从不输出 `<mark>`；无 JS 无高亮；追加组会重新高亮，既有 mark 不会被重复包裹；`highlightSearchResults` 只选 `.result-dir`、`.result-name`、`.hit-snippet`。
- **行目标高亮是临时的**：Markdown `.line-target` 约 2.4s 后移除；源码 `.target`/`.source-target-line` 在 hashchange/格式化切换时重算；滚动定位依赖 `scrollIntoView` 或内容卡滚动，非固定 sleep 断言。
- **HTML/XHTML 行链接固定 `?raw=1`**：搜索命中都指向主 origin 源码页对应行；HTML 顶层语义交给 SEC-06。归档内文档的行定位由 ARC 类负责，搜索不索引进归档内部。
