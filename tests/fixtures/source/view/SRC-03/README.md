# SRC-03 超大文件轻量模式

- 规范：[`docs/features/source/view/SRC-03.md`](../../../../../docs/features/source/view/SRC-03.md)
- 运行命令：
  - `cargo test --test unit_source src_03`
  - `node tests/run-feature.mjs SRC-03`
- 夹具根：`tests/fixtures/source/view/SRC-03/root/`；以 `--max-preview 32` 启动本夹具时可直接观察轻量/非轻量分界。复制到临时目录后测试。

## 覆盖分支

- 边界：`size > max_preview`（严格大于）才轻量；`--max-preview=0` 不限制；空文件永不轻量；恰好等于上限不轻量。
- 文本/源码：轻量属性写在 `body` 与 `.source-wrap`；纯数字行号、无 `#L` 锚点、无 `language-*`、无格式化属性、无软换行、无 source/minimap 岛、无高亮资产、无查找面板；保留全文、复制、下载。
- 分块 + 轻量：同时超 256 KB 且 >500 行时仍分块输出完整文本，但地址、语言、格式化、高亮全部关闭。
- Markdown 超限直接源码、不渲染预览、不显示预览动作；HTML 正常渲染但 `?raw=1` 源码页轻量且统一为「复制/下载」动作（轻量模式不再显示预览）；图片/音视频不受 `--max-preview` 限制；`?download=1` 始终为原字节附件。
- 编码：GBK 轻量源码页的编码徽标、复制按钮 `data-charset` 与下载 `charset` 均按检测结果。
- 搜索超限行打开：搜索端对超 `--max-preview` 的内容行给普通文件页 href + `locate:false`（点击进入轻量源码页顶部、不定位）；轻量页仍无 `#L` 锚点/无 source 岛/无页内搜索/高亮；`--max-preview=0` 视为不限制、搜索行仍精确定位；轻量页自身行为与提示不变。

## 夹具文件

- `small.txt`（10 B）、`exact.txt`（32 B）、`over.txt`（33 B）、`empty.txt`（0 B）：与 `--max-preview 32` 对照。
- `guide.md`（小于上限）、`big.md`（超限 Markdown）、`page.html`（超限 HTML）。
- `img.png`、`clip.mp4`、`tone.wav`：40–42 B 的媒体样例（超上限仍原字节内联）。
- `gbk-lite.txt`：36 B GBK 文本；`longline.txt`：首行 5000 字符（超限且不开启软换行）。
- 测试期临时生成：`chunk-lite.txt` 等 >256 KB 且 >500 行文件。
