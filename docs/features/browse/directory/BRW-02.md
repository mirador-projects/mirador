---
id: BRW-02
fixture: tests/fixtures/browse/directory/BRW-02
unit: tests/unit_browse.rs::directory::brw_02_row_actions_icons
integration: tests/integration/browse/directory.mjs
---

# BRW-02 目录行交互、更多菜单与文件图标

## 行为

每一行只有名称是真正的导航链接（`a.nm`），但非媒体行的图标、名称、大小、时间与行空白都由 `dirrows` 的点击委托跟随名称链接；点击行内 `a`/`button`/`.row-actions`/`.more-panel` 不触发整行导航。鼠标修饰键（Meta/Ctrl/Shift/Alt）与非左键不接管；存在非空文本选区时不触发；媒体行（`data-media`，支持媒体 `image/video/audio` 与不支持媒体类 `unsupported`）由全局媒体查看器的点击委托接管（打开查看器；`unsupported` 行显示类型不支持提示卡，见 MED-01/MED-02），`dirrows` 不触发行导航，也不记录返回定位。媒体行的下载操作仍只下载、不打开查看器。图标照常按文件类型显示，不按“有没有媒体图标”判断支持性。

触屏：`pointerdown` 落在非 `.row-actions` 的行区域时加 `.is-pressed`（整行高亮），移动超过 8px 取消，`pointerup` 后约 450ms 清除；动作区按下不标记行。操作图标始终可见（不靠 hover 才显示）；工具提示只在 `@media (hover:hover)` 的 hover 或 `:focus-visible` 时显示，因此触摸点按后 `::after` 透明度保持 0，不留下粘性提示。

行操作：服务端为 HTML/XHTML 系文件始终输出来源入口（`?raw=1`）与 `?download=1` 下载，再附一个 `hidden` 的 `.row-more` 容器；目录行只有始终可用的 `?download=zip`。`dirrows` 按“两槽位”整理：内联项 + 隐藏面板项总数不超过 2 时全部内联（`row-actions` 固定约 96px），超过 2 时只保留 1 个内联动作，其余移入 `.page-actions` 并显示“更多”按钮。**显式菜单协议（UI-A3）**：`dirrows`、`islandhead`、`more` 共用 `web/src/islands/action-menu.ts`。行内动作超过 2 个时 `.page-actions` 始终可见（不承载开关状态），打开状态只在 `.more-panel[hidden]`、触发按钮 `aria-expanded` 与 `.row-more[data-menu-open]`；`more.ts` 只切换该状态并调用共享层栈，`dirrows` 在条目重新放得下时通过 API 关闭菜单，因此菜单条目始终正常可见可点。当前默认模板最多只有来源 + 下载两项，所以内置行不会出现“更多”。

`more.ts` 统一挂载页头 `.island-more`、文件信息 `.island-meta-menu` 与行内 `.row-more`：
- 点击触发按钮切换面板 `hidden` 与 `aria-expanded`；Esc 由共享层栈关闭并把焦点留在/还给触发按钮；点击外部关闭（不主动回焦）；点击面板内动作默认立即关闭。
- 面板内 `?download=1` 链接延迟约 650ms 关闭，给浏览器发起下载留时间；`#export-png` 保持面板打开以便完成态反馈（真实导出完成时的下载锚点点击会被层栈当作外部点击而关闭，见行为边界）。
- 移动端页头把动作收进“更多”、元数据收进“信息”菜单，面板中仍保留全部可见文字标签与芯片。

文件图标：`src/core/file_types.rs` 登记表按精确文件名 > 文件名前缀 > 扩展名（大小写不敏感）给出图标名（如 `.gitignore`/`.gitmodules`/`.gitattributes`/`.editorconfig`/`.npmrc`/`.nvmrc` → `settings`，`Cargo.lock` → `toml`，`go.sum` → `go`，`Gemfile` → `ruby`，`.rst` → `document`，`.dtd` → `xml`）；`src/core/file_icons.rs` 保留 40 个单色 SVG 资产（`currentColor`、无外链/脚本，带 `file-type-icon-<name>` 类）与图标名到 SVG 的查找，`file_icon_name` 委托登记表。未知后缀与无扩展名回退 Material Symbols `draft`；目录固定 `folder` 图标。文件与目录都使用同一个 40px 中性底块（`.file-icon` 与 `.file-icon.folder` 同背景、同尺寸）。文件大小按 1024 进制、KB 起步、去掉多余尾零（`0 KB`、`<1 KB`、`1 KB`、`1.5 KB`、`1 MB`…）。文件页的元数据芯片展示类型、大小、检测编码、行数与修改时间；窄屏收进“文件信息”菜单。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 行点击跟随 | 点击图标/名称/大小/时间/空白 | 打开 `.nm` 目标 | 浏览器 |
| 行操作不导航 | 下载、源码、更多按钮 | 不触发行导航；源码到 `?raw=1`；下载留在当前页 | 浏览器 |
| 媒体行 | 点击图标/时间；点击下载（支持与不支持媒体行） | 图标/时间打开查看器；下载不打开也不导航；不支持行显示提示卡 | 浏览器 |
| 修饰键/中键 | Meta 点击元数据、中键点击元数据、Meta 点击名称 | 当前页不导航；名称保留新标签页语义 | 浏览器 |
| 文本选择 | 选中名称后点击元数据 | 不导航；清除选区后再点则导航 | 浏览器 |
| 触屏按压 | 触摸行元数据 / 动作区 | 行 `is-pressed` 高亮约 450ms；动作区不标记 | 浏览器 |
| 触屏提示 | 点按下载后 | 动作仍可见；`::after` 提示透明度 0；无 hover 媒体 | 浏览器 |
| 来源入口 | HTML/XHTML 行 | 始终有 `?raw=1` 与 `?download=1`；非 HTML 行只有下载 | 单元 + HTTP |
| 目录 zip 入口 | 所有目录行（含归档虚拟目录） | 始终出现 `?download=zip`/`data-zip` | 单元 + HTTP |
| 媒体行入口 | 图片/音频/视频与不支持媒体类（tif/heic/avi/mkv/wma/m4b 等） | 有 `data-media`（`image/video/audio/unsupported`）/`data-media-src`/`data-media-name`，无 `?raw=1`；图标与行结构不变 | 单元 + HTTP |
| 不支持媒体行 | 点击 tif/avi/wma 等行的图标/时间/名称、下载与操作区 | 图标照常显示；点击打开同一查看器并显示类型不支持提示卡；下载/忽略区/修饰键/无 `showModal` 保持原语义（MED-02 覆盖浏览器路径） | 浏览器 |
| 槽位整理 | 行只有 1/2 项；注入第 3 项 | 1/2 项全部内联且“更多”隐藏；>2 时 1 内联 + 其余入面板 | 浏览器 |
| 行内菜单可见性 | 注入第 3 项后打开菜单；Esc 关闭 | 面板打开、`.page-actions` 可见（`display:flex`）且不隐藏、两个条目宽度 >0 可点；面板高度 >20px；`data-menu-open` 随打开/关闭为 `true`/`false`，关闭后条目仍在、触发按钮 `aria-expanded="false"` | 浏览器 |
| 页头菜单 | Esc / 外点 / 下载 / 复制 / fake export-png | Esc 回焦；外点关闭不回焦；下载约 650ms 后关闭；复制立即关闭；export-png 保持打开 | 浏览器 |
| 行内菜单行为 | Esc / 外点 / 程序化下载 / fake export-png | 关闭与延迟规则同页头；下载后仍在原目录 | 浏览器 |
| 信息菜单 | 390px 打开元数据菜单 | 至少 5 个芯片均可见；Esc 关闭 | 浏览器 |
| 图标映射 | 40 个图标名、大小写、特殊名（`.gitignore`/`.gitmodules`/`.gitattributes`→settings、`Cargo.lock`→toml、`go.sum`→go、`Gemfile`→ruby、`.rst`→document、`.dtd`→xml 等）、未知 | 40 个自包含单色 SVG；`sample.document` 不映射；未知 `.xyz`/无扩展名回退 `draft`；目录 `folder` | 单元 + 浏览器 |
| 图标底块 | 文件行与目录行 | 同为 40×40 中性背景；颜色/尺寸一致 | 浏览器 |
| 文件大小 | 0/1/1023/1024/1536/3985/…/1GB | `0 KB`、`<1 KB`、`1 KB`、`1.5 KB`、`3.9 KB`、`1 MB`、`20 MB`、`1 GB` | 单元 |
| 文件元数据 | 源码页 | 类型、大小、编码、行数、时间芯片；窄屏进信息菜单 | 单元 + 浏览器 |
| 媒体列表顺序 | 名称降序后打开查看器 | 播放列表与计数器跟随排序后的 DOM | 浏览器 |

## 验证映射

- 夹具：[`tests/fixtures/browse/directory/BRW-02/README.md`](../../../../tests/fixtures/browse/directory/BRW-02/README.md)。
- 单元测试：`tests/unit_browse.rs::directory::brw_02_row_actions_icons`，覆盖 40 图标映射（含 `.gitignore`/`.gitmodules`/`.gitattributes`→settings、`Cargo.lock`→toml 等登记表映射）、图标模板、文件大小格式、行操作/媒体属性、文件页元数据。
- 集成测试：`tests/integration/browse/directory.mjs` 的 `BRW-02`，真实 Chrome 操作行点击、触屏、媒体查看器、页头/行内菜单与图标底块；不支持媒体行的行标记/原字节/MIME 由 MED-01 单元与集成覆盖，其浏览器入口/提示卡/忽略区/修饰键由 MED-02 集成覆盖，本场景确认既有媒体行行为不回归。
- 实现入口：[`src/core/file_types.rs`](../../../../src/core/file_types.rs)（类型到图标名的映射）、[`src/core/file_icons.rs`](../../../../src/core/file_icons.rs)（SVG 资产与图标查找）、[`src/http/browse/rows.rs`](../../../../src/http/browse/rows.rs)（`file_row_html`、`dir_row_html`）、[`web/src/islands/dirrows.ts`](../../../../web/src/islands/dirrows.ts)、[`web/src/islands/more.ts`](../../../../web/src/islands/more.ts)、[`web/src/islands/islandhead.ts`](../../../../web/src/islands/islandhead.ts)。

## 行为边界

- 真实 `#export-png` 开始导出后，菜单保持打开；导出完成时脚本创建并点击的下载锚点被共享层栈视为“外部点击”，菜单随之关闭。`more.ts` 本身不会在完成时主动关闭。
- 点击外部关闭页头/行内菜单时焦点不会回到触发按钮（只有 Esc 保持/回焦）；这是当前 `layers.ts` + `more.ts` 的实测行为。
- `more.ts` 没有把焦点移入菜单面板；键盘用户依赖触发按钮自身的焦点位置。
- 触摸模拟下被点过的元素仍可能匹配 `:hover`，但因 `@media (hover:hover)` 不成立，工具提示不会显示。
- 整行点击对 `.nm` 上的修饰键交给浏览器原生新标签页；当前页不导航也不记录返回定位。
- 行内 `?raw=1` 与 `?download=1` 顺序固定为源码在前、下载在后；更多按钮始终放在最后。
- 文件页的“行数”会把结尾换行后的空行计入（`hello\nworld\n` 显示 3 行）。
