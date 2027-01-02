# SRC-04 查找、复制、下载、minimap 与滚动条

- 规范：[`docs/features/source/view/SRC-04.md`](../../../../../docs/features/source/view/SRC-04.md)
- 运行命令：
  - `cargo test --test unit_source src_04`
  - `node tests/run-feature.mjs SRC-04`
- 夹具根：`tests/fixtures/source/view/SRC-04/root/`；可直接作为 `--root` 启动。长源码/大文件、分块与 Worker 样例在临时副本中动态生成。

## 覆盖分支

- 页内查找（`filetools.ts`）：源码页与文档页（`find-doc.md` 的 `.markdown-body`）查找根、忽略 gutter/code-bar/copy-btn/find-panel/script/style、Unicode 大小写折叠与偏移、单文本节点匹配不跨节点、完整匹配集无上限（2100 高亮节点与 3000 单节点）、上下循环、Enter/Shift+Enter/Esc、120ms 防抖、查询前后空白 `trim`、关闭清标记、高亮与格式化后重跑、轻量页无查找面板。
- 复制：fetch `?download=1` + charset 解析 + TextDecoder 回退（GBK、UTF-16LE BOM、UTF-8；优先按钮 `data-charset` 的整文件检测结果，缺省才用响应头/utf-8）、busy/`已复制`/失败 3 秒状态、busy 期间重复点击忽略、失败 toast。
- 下载：仅轻量模式显示下载动作，普通源码无下载按钮但 `?download=1` 可用。
- 轻量与分块：轻量源码页不挂 `source`/`minimap` 岛、无 `L` 定位点、无查找面板/按钮，动作仅复制 + 下载；分块源码页无服务端定位点、由客户端懒生成 gutter 行号定位点，`filetools`/`source`/`minimap` 岛照常挂载。
- minimap 与滚动条：`.minimap` canvas + `.minimap-view` + `.card-scrollbar`、tile 缓存（1024 行/块、最多 8 块，超限淘汰最旧；9 块以上长文件回访首块会重建 canvas）、点击/拖动/滚轮/轨道点击与轨道滑块拖动定位 `.content-card`、900ms 淡出、ResizeObserver、主题/高亮/格式化重绑、直接改 `data-palette` 与 UI 切色板/主题均重绘（纯文本颜色随色板；高亮 token 固定 `--hl-*`）、≤900 隐藏、轻量不挂、无 canvas context 移除、aria-hidden、不与回顶/内容重叠。
- 行定位：小源码 gutter 行号定位点、分块懒生成 gutter 与滚动到目标、目标高亮条、普通行居中/超高软换行行顶部对齐、hashchange、越界/非数字忽略、格式化视图切换；搜索内容行（未超 `--max-preview`）沿用同一范围/超高行定位，超限搜索行打开普通文件页、不定位（SRC-03/BRW-10）。行号不可点击（2027-01-02 移除）：分块 `#L750`、`format.json` 格式化后小格式化视图 `#L1` 点击 no-op 并保持 hash/`target`/覆盖层/滚动/历史/焦点/查找标记与格式化视图，且为无 `href`/不可聚焦的 `span`；切换格式化视图按 hash 恢复目标；格式化临时性与刷新后定位：`format.json` 格式化后设 `#L4` 整页刷新，页面回到原文单行视图且 `#L4` 越界不定位（hash 保留、无 target/覆盖层），再设 `#L1` 在原文照常定位；大格式化视图 `#L2700` 点击 no-op 由 PLG-06 `_format-06-large.mjs` 覆盖。

## 夹具文件

- `find.txt`：大小写、重音与 `İ` 折叠样例。
- `demo.rs`：高亮后跨 span 的文本节点样例。
- `gbk.txt`、`utf16le.txt`：复制 charset 样例（本夹具自带字节，语义与 ENC 夹具一致）。
- `utf8.txt`：UTF-8 复制基线；`page.html`：下载头无 charset 的 HTML 源码页。
- `format.json`：格式化视图与 minimap/find/行定位重绑样例。
- 测试期临时生成：`long.rs`（700 行）、`minimap.txt`（2500 行）、`many.rs`（2100 行高亮多节点，用于无上限完整标记）、`find-big.md`（3000 处匹配的单文本节点）、`tall.txt`（30000 字符高行）、`chunk.txt`（1200 行长行分块）、`highlight-big.rs`（>256K 字符块及延迟 Worker 高亮重绘）、`find-doc.md`（文档页查找根与 `trim` 样例）。
