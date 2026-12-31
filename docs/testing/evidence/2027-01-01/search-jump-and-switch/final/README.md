# 最终实现证据：搜索命中精确跳转 + 切换范围稳定性（2027-01-01）

真实 `target/release/mirador` + 真实 Chrome（`tests/support/harness.mjs`），临时根由 BRW-12 夹具复制后自动生成：`offline-artifact.css`（365.2 KB、17 行；第 4 行 223,279 字符，`.source-target-line` 在行内 0 基 39,819 处）与原有 `notes.md` 等；**无 DOM 注入、无 fetch 探针**（仅加载态测量用 `fetch` 延迟 600ms 探针，属网络边界）。脚本：[build.mjs](build.mjs)。

## 截图

| 文件 | 覆盖 |
|---|---|
| [01-search-result.png](01-search-result.png) | 内容搜索 `.source-target-line`：`offline-artifact.css` 只出第 4 行、242 字符片段；行 `href` = `#L4C39820-39838` |
| [02-long-line-match.png](02-long-line-match.png) | 点第 4 行后：滚到命中；蓝带 84px（240 字符窗口，4 个 21px 行盒）；命中黄底 2 个 21px 行盒（`source-target-` / `line`，总宽 117px）；行高 31,080px 但无整行覆盖层、无高 gutter 目标 |
| [03-direct-L4-fallback.png](03-direct-L4-fallback.png) | 直接 `#L4`：无覆盖层/命中盒；行号只亮 21px 小条（背景 100% 21px）；滚到第 4 行行首（距卡片顶 80px） |
| [04-short-line-match.png](04-short-line-match.png) | 内容搜索 `fixture` → `notes.md` 第 1 行：`?raw=1#L1C1-7`；整行 21px 蓝带（从行号列起覆盖整行，无 `a.target`）+ 21px 黄色 `fixture`（55px）；与锚点对齐 |
| [05-hold-tab-focus.png](05-hold-tab-focus.png) | 鼠标按住 `内容` 标签未松手：焦点仍在 `gs-input`、`.gs-field:focus-within=true`、标签仍为 `名称` → 焦点环不闪 |
| [06-loading-kept-height.png](06-loading-kept-height.png) | 松手后加载态：弹窗仍 404px（与切换前相同）、结果区临时 `min-height: 248px`、只显示「正在搜索…」；焦点在输入框 |
| [07-switched-results.png](07-switched-results.png) | 内容结果 2 个文件：临时 `min-height` 已清除，弹窗按新结果自然收拢到 388px；标签 `内容`、焦点输入框 |

## 检查（8/8）

1. 内容搜索结果：`offline-artifact.css` 第 4 行、242 字符片段、`href=#L4C39820-39838`。
2. 长行跳转 URL `#L4C39820-39838`（1 基含首尾列）。
3. 长行：蓝带 1 个（84px = 4×21px）+ 命中盒 2 个（各 21px）且可见；行高 31,080px > 2 视口但无整行覆盖层、无 `a.target`/`a.target-start`；已滚动（26,428px）。
4. 直接 `#L4`：无覆盖层/命中盒/`a.target`；`a.target-start` 背景 100% 21px；滚到行首（距卡片顶 80px）。
5. 短行：`?raw=1#L1C1-7`、21px 整行带与锚点对齐、21px 命中盒可见、无 `a.target`（蓝带覆盖行号列）。
6. 直接 `#L1` 短行：21px 整行覆盖层 + `a.target#L1`，无命中盒（普通行行为不变）。
7. 按住 `内容` 标签：焦点 `gs-input`、焦点环保持、尚未切换。
8. 切换：加载态弹窗 404px = 切换前 404px、临时 `min-height` 248px；结果态清除临时高度、自然收拢到 388px、2 个文件、焦点在输入框。

数据明细：[layout-check.json](layout-check.json)。

## 说明

- 2027-01-01 复核修正：初版范围盒按 Range 字形行高（约 18px）绘制并与 `a.target` 并存，单行时行号块（21px）与色带高度对不上；已改为按 21px 行盒对齐、带范围时不加 `a.target`（蓝带从行号列起覆盖整行）；截图与数据已重拍，仍 8/8。
- 本批为**统一命中范围模型**（用户选定）：短行也显示命中黄底（整行蓝 + 命中黄），不再有“只对超长行”的阈值分叉；`prototype/long-line-jump/` 保留的是方向确认时的保守版示意。
- “命中黄底”允许跨折行：本例 `.source-target-line` 正好跨 2 个显示行，因此有 2 个 `.source-target-match` 盒、总宽 117px。
- 直接 `#L` 的超高行降级阈值是“该行折行后高度 > 2 × 卡片可视高度”；普通行/包裹行（≤2 视口）仍整行高亮。
- 命中在折行深处时左侧行号只在该物理行首行（与 VS Code 折行一致；本批不新增浮动行号）。
- 未覆盖：长行内多命中只标首次；格式化视图内的 `#L<n>C…` 范围（格式化视图保持既有 `#L` 行为，搜索行链接只指向原始源码页）。
