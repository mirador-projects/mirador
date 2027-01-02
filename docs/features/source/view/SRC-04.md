---
id: SRC-04
fixture: tests/fixtures/source/view/SRC-04
unit: tests/unit_source.rs::view::src_04_copy_download_minimap_scroll_and_line_target
integration: tests/integration/source/view.mjs
---

# SRC-04 查找、复制、下载、minimap 与滚动条

## 行为

- **页内查找（`filetools.ts`）**：查找根优先 `.markdown-body`，否则可见 `.source-wrap`（再否则任意 `.source-wrap`）。遍历文本节点时跳过 `.gutter`、`.code-bar`、`.copy-btn`、`.find-panel`、`.sr-only`、`script`、`style`；仅在单个文本节点内匹配（不跨节点），Unicode 大小写折叠通过逐码点 `toLowerCase` 并记录折叠前后偏移，因此 `İ` 展开为 `i`+组合点时仍能标回原文本。**不设固定匹配上限**：每个匹配文本节点的全部命中一次性拼成 `DocumentFragment` 替换原节点（不再逐次 `Range.surroundContents`），关闭时先批量换回文本、再对每个父节点 `normalize()` 一次；计数显示全部命中（`当前/总数`）。输入防抖 120ms；Enter 下一个、Shift+Enter 上一个、Esc 关闭；`find-prev/next` 与输入框上下循环；当前命中带 `.is-active` 并居中滚动到视口；关闭/切换清空所有标记并归零计数。`mirador:highlighted` 与 `mirador:source-format-change` 事件后会清理并重跑当前查询（格式化时对隐藏根也会清理）。输入值先 `trim()` 再匹配。轻量源码页没有查找面板或按钮。
- **复制（页头 `copy-file`）**：点击后进入 busy（`data-copy-state="busy"`、`aria-busy="true"`、文案「读取中…」），fetch 同源 `?download=1`，优先使用按钮 `data-charset`（整文件检测，与预览/源码标签一致），缺失时用响应头 `charset`，再回退 `utf-8`；用 `TextDecoder` 解码，构造失败回退 UTF-8；写入剪贴板后进入 copied（图标 check、文案/标题/aria/tip「已复制」）；失败进入 failed（图标 close、文案「复制失败」）并弹出「复制失败：请允许剪贴板权限，或使用下载」toast。copied/failed 均约 3 秒后恢复 idle 的图标、文案、aria 与 tip；busy 状态下重复点击被忽略。
- **下载**：普通源码页不渲染下载动作，但 `/rel?download=1` 始终返回原字节附件；轻量源码页渲染「下载」动作并链接到该地址。下载不设 CSP；文本下载带检测 charset，HTML 下载不带强制 charset。
- **轻量与分块**：轻量源码页不挂 `source`/`minimap` 岛、无 `L` 定位点，且无查找面板/按钮与格式化控件，动作只有复制与下载（轻量 HTML 源码页也不再显示预览，见 SRC-03）；分块源码页服务端不输出 `L` 定位点，由 `source` 岛按邻近块懒生成 gutter，`filetools`/`source`/`minimap` 岛照常挂载。
- **minimap 与滚动条**：非轻量源码页在 ≥901px 由 `minimap` 岛在 `.main` 内创建 `.minimap`（`aria-hidden="true"`、title「缩略图：点击或拖动定位」、`<canvas class="minimap-canvas">`、`.minimap-view`）与 `.card-scrollbar`（`aria-hidden="true"`），并给 `body` 加 `has-card-scrollbar`；`--minimap-reserve` 预留 156px（120 + 8 + 28）。绘制模型按 1024 行一块缓存 `canvas` tile（最多 8 块，超过淘汰最旧；集成用 9 块以上长文件验证回访首块会重建 canvas）。点击缩略图/拖动视口滑块/在缩略图上滚轮都按比例驱动 `.content-card.scrollTop`；轨道点击、滑块拖动、轨道滚轮同样定位卡片。滚动时 `.minimap`/`.card-scrollbar` 加 `is-scrolling`，约 900ms 无滚动后移除；`.minimap-view` 随之淡出（过渡 120ms）。`ResizeObserver` 监听卡片与源码容器，窗口缩放时重算几何；≤900px 时 minimap 隐藏、reserve 归零，由 `scrollbar` 岛接管轨道；回到宽屏恢复由 minimap 管辖。观察器监听 `data-theme`、`data-theme-mode` 与 `data-palette`：直接改 `data-palette`、通过外观 UI 切主题/色板、`.code` 子树高亮改写与 `mirador:source-format-change` 都会重建模型/tile 并重绘（纯文本行色跟随色板；高亮 token 颜色来自固定 `--hl-*` 变量，仅随明暗变化）。
- **无 canvas context**：若 `canvas.getContext("2d")` 返回 `null`，`mountMinimap` 创建宿主后立即 `host.remove()` 并返回；不创建 minimap 轨道，桌面源码页也不会有通用轨道。
- **行定位**（2027-01-01：命中范围 `#L<n>C<start>-<end>` 与超高行降级见 SRC-01/SRC-02；本类只验证普通行/高行/分块/无效 hash 的定位行为）：小源码行号定位点由服务端 `<span id="L<n>">` 提供（行号不可点击、无 `href`、不可聚焦）；`#L<n>` 通过 `hashchange` 与 `mirador:source-format-change` 应用。当前行加 `.target`，在 `.source` 内插入单个 `.source-target-line` 覆盖层（top/height 与行号定位点对齐）；普通行以 `block:"center"` 居中（实测目标中心比卡片中心低约 40px），高度超过视口的高软换行行改用 `block:"start"`（实测行号定位点顶部距卡片顶部约 74px）。分块源码按 `(n-1)/chunkSize` 选中块、懒生成该块 gutter 行号定位点后定位，覆盖层挂在目标块内；只生成目标块与邻近块的行号定位点。越界（`line > total`）或非数字 hash 清除目标与覆盖层。格式化切换时原视图的 `id="L…"` 被移除、新视图重建行号定位点，覆盖层随 `mirador:source-format-change` 重新应用；切回原文恢复；全局搜索内容行（未超 `--max-preview`）沿用同一范围/超高行定位规则（BRW-10）；超过 `--max-preview` 的搜索行直接打开普通文件页、不定位（见 SRC-03）。**行号不可点击（2027-01-02 移除点击与反选）**：小源码、分块源码、小/大格式化视图的 gutter 行号均为无 `href` 的 `<span>`；点击/Enter/修饰键/中键/右键行号均为 no-op，不改 hash、目标、覆盖层、滚动、焦点或历史，也没有“再次点击当前行号取消（反选）”或点击选中；`chunk.txt#L750` 点击后已生成的 gutter 行号定位点保留；`format.json` 格式化后在小格式化视图点击 `#L1` 不改变 `#L1` 目标与格式化视图；切回原文仍按 hash 恢复目标；范围目标一次性与 Markdown 渲染页行为不变。
- **格式化视图联动（与 PLG 交叉）**：格式化后 `.source-wrap` 隐藏，新的 `.source-format-view` 成为可见根；minimap 切换到新根并重建行模型，查找在新视图重跑且不会标记隐藏根，目标行定位在新视图生效；关闭格式化后回到原视图。小格式化视图重建 `#L` 行号定位点；大格式化视图（`.source-format-view.source-chunked`）构建时预生成全部行号定位点并由 `mountChunkedLineTarget` 解析 `#L`/范围 hash（见 PLG-06）；切回原文时 `mirador:source-format-change` 让原文分块目标逻辑重新应用同一 hash。行号点击为 no-op，格式化视图保持激活、查找标记保留；`#L1` hash 在切换原文/格式化视图时保持并重新定位。

能力边界：页内查找与复制固定内置（无能力开关）：文档/源码页始终渲染 `#find-open`/`#copy-file` 与查找面板并挂 `filetools` 岛；源码 minimap/软换行同属固定内置能力，卡片滚动条/回顶属内置外壳，下载属文件能力。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 查找基础 | `find.txt` 查询 `find me` | 3 标记、`1/3`、首个 active | 集成 |
| 键盘/按钮循环 | Enter、Shift+Enter、上一个、下一个 | 2/3、1/3、首→尾回绕、尾→首回绕 | 集成 |
| 忽略 gutter | 查询 `6`（只出现在行号） | `0/0`、无标记 | 集成 |
| 防抖 | 输入 `hello` | 约 120ms 后更新（实测 90–1500ms 窗口），大小写三种拼写都命中 | 集成 |
| Unicode 折叠 | `CAFÉ`、`İstanbul`（查询 `i̇stanbul`） | 保留原文本 `Café/CAFÉ/café` 与 `İstanbul`，偏移正确 | 集成 |
| 关闭清标记 | 关闭按钮、Esc | 面板隐藏、标记 0、计数 `0/0` | 集成 |
| 单文本节点 | 高亮后 `pub fn` / `add` | 跨 span 短语 0；节点内 `add` 命中 2 次 | 集成 |
| 高亮事件重跑 | 输入变更后触发 `mirador:highlighted` | 重跑当前输入并更新标记 | 集成 |
| 大匹配集（无上限） | 高亮后 2100 行 `many.rs` 查询 `needle`；未高亮单节点 `find-big.md`（3000 处）查询 `needle` | `1/2100`、2100 标记；`1/3000`、3000 标记；5s 内完成并在关闭后清空 | 集成 |
| 复制 GBK | `gbk.txt`（fetch 延迟 600ms） | busy「读取中…」→ copied「已复制」→ idle，约 3s；clipboard 为解码中文 | 集成 |
| 复制 UTF-16LE/UTF-8 | `utf16le.txt`、`utf8.txt` | 按检测 charset 解码；UTF-16LE BOM 文本正确 | 集成 |
| 无 charset 复制 | HTML 源码页（下载头无 charset） | 先回退按钮 `data-charset= UTF-8`；移除按钮 charset 后回退 UTF-8 | 集成 |
| 复制失败 | 剪贴板写入与 legacy execCommand 都失败 | failed 状态 + toast；约 3s 恢复 idle、toast 移除 | 集成 |
| 下载策略 | 普通源码 / 轻量源码 | 普通无下载动作但 `?download=1` 可用；轻量有下载动作 | 单元 + 集成 |
| 轻量无查找 | 轻量源码页 | 无 find 面板/按钮、无 source/minimap 岛、无 `L` 定位点，保留复制 + 下载 | 单元（页面级行为见 SRC-03 集成） |
| 分块页结构 | 1200 行 `chunk.txt` | `source-chunked`、无服务端 `L` 定位点；`filetools`/`source`/`minimap` 岛照常挂载，目标行由客户端懒生成 | 单元 + 集成 |
| minimap 初始 | 2500 行 `minimap.txt` 1440×900 | canvas 非空、aria-hidden、题注、模型 2500 行、fit=proportional、窗口起始 0 | 集成 |
| 几何避让 | minimap/轨道/回顶/内容 | 均在主岛内；回顶在缩略图左侧；源码右距 156px；find 右距 162px | 集成 |
| tile 缓存 | 首屏 → 中部 → 底部 → 顶部 | 画布创建数 2 → 3 → 4 → 4（每个访问过的 tile 只建一次） | 集成 |
| minimap 交互 | 点击 80%、拖动滑块到 25%、缩略图滚轮 | 卡片按比例跳转/拖动/滚动，滑块点亮 | 集成 |
| minimap tile 淘汰 | 9×1024+100 行长文件，滚动访问 8 个以上 tile 后回顶 | 缓存超过 8 块淘汰最旧；回顶重建 tile 0（canvas 计数增加） | 集成 |
| 轨道交互 | 点击 70%、轨道滚轮 | 卡片按比例跳转/滚动 | 集成 |
| 淡出 | 停止滚动、指针移开 | `is-scrolling` 约 900ms 后移除（实测约 902ms），`minimap-view` opacity→0 | 集成 |
| 缩放 | 1440→1100→800→1440 | 1100 重排；800 隐藏 minimap 并改由通用轨道接管（源码右距 0）；1440 恢复 | 集成 |
| 主题/色板 | 直接改 `data-palette`；UI 切色板；切深色；深色下再切色板 | 直接改属性与 UI 切色板/深色均触发重建并重绘（纯文本颜色随色板；高亮 token 固定 `--hl-*`）；行模型保持 2500 | 集成 |
| 无 canvas context | `getContext("2d")` 返回 null | 无 `.minimap`、无轨道、无 `has-card-scrollbar`；mounted 仍含 minimap、无错误；源码可读 | 集成 |
| 高亮重绘 | 延迟 Worker 的 `highlight-big.rs` | 高亮前已有首 tile；高亮完成后 canvas 数据变化、行模型不变 | 集成 |
| 小源码定位 | `long.rs#L350`、`#L500` | 目标激活、居中、覆盖层对齐；hashchange 移动且仅 1 覆盖层 | 集成（目标行为）+ 单元（行号定位点标记） |
| 高行定位 | `tall.txt#L1` | 超高行（>2 视口）直接 `#L` 不画整行覆盖层：仅 `.gutter span.target-start`（21px）行号小条、顶部对齐、scrollTop=0；范围跳转见 SRC-02 | 集成 |
| 分块定位 | `chunk.txt#L750` | 第 2 块 gutter 懒生成；覆盖层对齐、滚入视口；仅前后块有行号定位点 | 集成（目标行为）+ 单元（分块标记） |
| 无效 hash | `#L99999`、`#Lfoo` | 清除目标与覆盖层 | 集成 |
| 格式化联动 | `format.json#L2` + find `name` | 格式化视图获得目标/覆盖层/标记；minimap 行数切换；原文隐藏定位点移除；切回恢复 | 集成 |
| 格式化刷新与定位（2027-01-02） | `format.json` 格式化后点击格式化行 `#L4` 刷新；刷新后设 `#L1` | 刷新回原文单行视图（无 `.source-format-view`/`data-source-formatted`）；`#L4` 越界不定位（hash 保留、无 target/覆盖层）；`#L1` 在原文照常定位 | 集成 |
| 行号不可点击（2027-01-02 移除） | `chunk.txt#L750`；`format.json` 格式化后小格式化视图 `#L1`；重设 `#L1` 切回原文；大格式化视图见 PLG-06 | 行号为无 `href`/不可聚焦/无 hover 的 `<span>`（Enter/修饰键/中键/右键行为由 SRC-02 `_view-src02.mjs` 覆盖）；点击行号不改 hash、`.target`/`.target-start`/`.source-target-line`/`.source-target-match`、滚动/历史/焦点；格式化视图保持激活、查找标记保留；`#L1` 切回原文仍按 hash 恢复目标；大格式化视图 `#L2700` 见 PLG-06 | 集成 |
| 大格式化视图定位 | 真实大文件格式化后 `#L2700`；点 `L2700` 无响应后重设 `#L2700` 再切回原文（PLG-06 `_format-06-large.mjs`） | 大格式化视图预生成行号定位点 `L2700` 获 `.target` 与 `.source-target-line`；切回原文后目标重新落在原文分块视图 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/source/view/SRC-04/README.md`](../../../../tests/fixtures/source/view/SRC-04/README.md)（`find.txt`、`demo.rs`、`gbk.txt`、`utf16le.txt`、`utf8.txt`、`page.html`、`format.json`；长源码/分块/Worker/大标记文件由集成在临时副本生成）。
- 单元测试：[`tests/unit/source/view/src_04_copy_download_minimap_scroll_and_line_target.rs`](../../../../tests/unit/source/view/src_04_copy_download_minimap_scroll_and_line_target.rs)（`cargo test --test unit_source --locked --features test-support view::src_04`），覆盖复制 charset/下载策略、轻量/普通页的查找与岛屿标记、分块/轻量页的行号定位点与岛屿行为。
- 长文件查找：`long.rs` 上查找远端命中 `value_690` 后，激活 mark 滚入卡片视口并居中（中心偏差 ≤35% 卡片高、`scrollTop>100`），另验证 hash 目标居中/对齐。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 固定不可稳定观测的计时/缓存常量：输入防抖 `120ms`、复制反馈 `3000ms`、toast 默认 `2400ms`、minimap 分块 `1024` 行与最多 `8` 块缓存；查找无上限与批量标记/清理、复制反馈/wheel 淡出行为、minimap 宽度/900ms 淡出/900px 隐藏/轻量不预留列与滚动交互由本页集成观测（不再重复源码断言）。
- 集成测试：[`tests/integration/source/view.mjs`](../../../../tests/integration/source/view.mjs) 的 `SRC-04`（`node tests/run-feature.mjs SRC-04`），真实 Chrome 验证查找基础/防抖/循环/大匹配集无上限（2100 高亮节点与 3000 单节点）/文档页查找/输入 trim、复制 busy 重复点击抑制/copied/failed 与编码、minimap 几何/缓存/交互/淡出/缩放/主题/高亮/格式化、轨道滑块拖动、无 context、小/高/分块目标与格式化联动；行号不可点击（分块 `#L750`、`format.json` 小格式化视图 `#L1` 点击 no-op、格式化视图保持、查找标记保留、hash 与切回原文目标保持、无 `href`/不可聚焦结构）由 `_view-src04.mjs` 覆盖，大格式化视图 `#L2700` 点击 no-op 与无 `href`/不可聚焦结构由 PLG-06 `_format-06-large.mjs` 覆盖，普通源码/超高行/软换行/范围/非法范围/修饰键/中键/右键/Enter/前进后退/`?raw=1`/归档/多根见 SRC-02 `_view-src02.mjs`；格式化临时性与刷新后定位由 `_view-src04.mjs` 的 `format.json` 覆盖（刷新回原文，`#L4` 越界不定位、`#L1` 定位）；补充的 `find-doc.md` 与 `find-big.md` 在临时副本生成。
- 实现入口：[`web/src/islands/filetools.ts`](../../../../web/src/islands/filetools.ts)（事件名经 `contracts/island-events.ts`）、[`web/src/contracts/island-events.ts`](../../../../web/src/contracts/island-events.ts)、[`web/src/islands/minimap.ts`](../../../../web/src/islands/minimap.ts)（入口；实现于 [`minimap/view.ts`](../../../../web/src/islands/minimap/view.ts)、[`minimap/model.ts`](../../../../web/src/islands/minimap/model.ts)、[`minimap/painter.ts`](../../../../web/src/islands/minimap/painter.ts)）、[`web/src/islands/cardscroll.ts`](../../../../web/src/islands/cardscroll.ts)、[`web/src/islands/source.ts`](../../../../web/src/islands/source.ts)、[`web/src/copy-feedback.ts`](../../../../web/src/copy-feedback.ts)、[`web/src/utils.ts`](../../../../web/src/utils.ts)、[`web/src/styles/base.css`](../../../../web/src/styles/base.css)、[`src/http/source.rs`](../../../../src/http/source.rs)。

## 行为边界

- **色板重绘**：`minimap/view.ts` 的 `themeObserver` 监听 `data-theme`、`data-theme-mode` 与 `data-palette`；直接修改 `data-palette` 或通过外观 UI 切色板都会重建模型/tile 并重绘纯文本颜色。高亮源码的 token 颜色来自固定 `--hl-*` 变量（仅随明暗变化），因此其像素不随色板改变；集成在动态生成的纯文本 `minimap.txt` 上断言重绘，并以高亮源码验证切暗色重绘。
- **minimap 行数模型与可选块**：轻量源码不挂 minimap；无 `2d` context 时宿主被移除但 `window.__miradorIslands.mounted` 仍包含 `minimap`、无错误记录，桌面源码也没有通用轨道接管，原生滚动条可见。tile 缓存为 1024 行/块、最多 8 块；测试只验证 2500 行（3 块）的创建计数与复用，未覆盖超过 8 块的淘汰路径。
- **大匹配集**：已移除 2000 上限并改为按文本节点一次性批量标记、批量清理；高亮后的 `many.rs`（2100 处）与未高亮单文本节点 `find-big.md`（3000 处）均在 5s 内完成并完整计数。极端超大匹配集（数万/数十万处）仍受浏览器 DOM 内存与布局性能约束，但不再有代码级固定截断；若需要更大规模，应先优化标记/清理算法而不是恢复上限。
- **查找语义**：只在单个文本节点内匹配，跨高亮 span/多节点的短语不命中；查询先 `trim()`；输入框的防抖固定 120ms；匹配集不设固定上限（计数显示完整总数）；对 `.markdown-body` 的查找同样适用。
- **复制失败路径**：`copyText` 先尝试 `navigator.clipboard.writeText`，失败会回退 `document.execCommand('copy')`；因此只有两者都失败才进入 failed。测试在失败页把 `execCommand` 固定为返回 false，并替换剪贴板对象以稳定触发失败路径。
- **复制状态时长**：copied/failed 状态固定 3000ms 后恢复 idle；toast 固定 2400ms。测试通过状态轮询与时间戳验证约 3s 窗口，不使用固定 sleep。
- **行定位偏移**：普通行 `scrollIntoView({block:"center"})` 叠加 `scroll-margin-top:74px` 后实测中心偏移约 +40px；高行 `block:"start"` 实测顶部距卡片顶部约 74px。测试以“可见且在容差内”断言，不承诺像素精确居中。
- **格式化视图**：`FormatController` 隐藏原 `.source-wrap` 并移除其 `id="L…"`，新视图重建行号定位点；大格式化视图构建时预生成全部行号定位点（覆盖层与滚动由 `mountChunkedLineTarget` 处理，见 PLG-06）；minimap/find/行定位均按可见根重绑。格式化视图与分块视图中的行号点击均为 no-op，格式化视图保持激活、滚动/焦点/历史保持；`#L1` 切回原文恢复目标。`source-format-view` 自身不参与 `data-soft-wrap` 的软换行包装；本类只验证短行与联动，大视图定位点/长行格式化/格式化选项与失败恢复属于 PLG。
- **分块原文 → 小格式化视图边界**：原文件为分块源码（>256KiB 且 >500 行）且格式化结果落入小格式化视图（≤256KiB 且 ≤5000 行）时，小格式化视图未挂行定位控制器，原文分块控制器在原文隐藏时提前返回，因此该组合下 hash 不再产生 `.target`/蓝带；普通源码、分块源码、普通原文的小格式化视图与大格式化视图的行号都不可点击，hash 定位仍按 SRC-02/PLG-06 规则工作。
- **格式化刷新与行号映射**：格式化是临时视图，不写盘、不保存格式状态；刷新后恢复原文视图。格式化视图的行号按格式化文本计数，刷新后 `#L<n>` 在原文解析，只有原文存在的行才定位（`format.json` 的 `#L1` 生效；单行原文格式化后的 `#L4` 因原文只有 1 行而按越界处理不显示 target/覆盖层，hash 保留）。
- **桌面源码轨道归属**：普通源码 ≥901px 只有 minimap 创建的 `.card-scrollbar`（`scrollbar` 岛让位）；≤900px minimap 隐藏后由 `scrollbar` 岛创建自己的轨道，DOM 中可能同时存在两条但只有一条可见。`find-panel` 与 `.totop` 的内联 `right` 仅在 JS 运行期由 minimap/cardscroll 计算。
- **源码页不挂 TOC**：源码页不挂 TOC 岛；标题 hash 的写入/历史/深链行为属于 UI-05 文档页范围。
- **客户端内部实现不作为契约**：`minimap/view.ts`、`minimap/painter.ts` 的 private 方法签名（`tileAt`/`scrollToPointer`/`scrollToRail`/`refreshColors`）、`cardscroll.ts` 的内部字段与 `source.ts` 的行定位内部函数名/变量不再逐字断言；这些模块的可观察行为由 `SRC-04` 集成场景覆盖，真实常量与布局 CSS 由脚本固定。
