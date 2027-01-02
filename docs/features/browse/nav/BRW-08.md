---
id: BRW-08
fixture: tests/fixtures/browse/nav/BRW-08
unit: tests/unit_browse.rs::nav::brw_08_nav_shell_contract
integration: tests/integration/browse/nav.mjs
---

# BRW-08 导航交互、缓存、懒加载与容错

## 行为

外壳：全站导航固定内置（无插件开关），所有页面（含错误页）服务端输出 `#nav-toggle` 按钮（`aria-label="打开全站导航"`、`aria-expanded="false"`）、`#nav-panel` 空容器（`data-root="<根名>"`、`aria-hidden="true"`）与 `#nav-scrim`；`html` 初始为 `class="js"` 且**没有** `data-nav-open` 属性。`body[data-islands]` 在 `appearance nav …` 顺序中挂载 `nav`；`body[data-current-path]` 与 `data-current-dir` 提供当前路径（目录含自身，文件为文件路径）。CSS 契约：`.nav-panel` 默认 `display:none; position:fixed`，`html[data-nav-open="1"] .nav-panel` 才 `display:flex`；≤900px 时面板贴左成抽屉且 `data-nav-open=1` 时显示 `.nav-scrim`。导航为 fixed 浮层，打开不改变正文宽度。面包屑始终可用；无 JS 降级已移除。

交互：
- 点击 toggle 切换开合：打开时 `aria-hidden=false`、`aria-expanded=true`、`html[data-nav-open="1"]`，并在下一帧聚焦 `#nav-close`；再次点击 toggle 关闭并回焦 toggle。Esc 由共享层栈关闭并回焦 toggle；点击面板/触发按钮以外区域同样关闭并回焦 toggle（统一焦点策略：若外点已把焦点落到其他可交互控件，则保留该控件焦点）；`#nav-close` 按钮关闭并回焦 toggle。
- 文件链接点击导航到该文件并关闭导航（`onNavigate=close`）；目录行只展开/收起（`aria-expanded`），不导航。媒体文件（节点始终带 `media`，支持媒体与 `unsupported` 均包括）在浏览器支持 `showModal` 时改为打开媒体查看器：关闭导航浮层、保持在当前页面与 URL，不触发文件导航；导航通过 `mirador:media-open` 事件把单条条目交给主站页面启动时挂载的全局媒体查看器（`.media-viewer-host` 单例，不在页面岛清单中；源码页、错误页同样可用，跨客户端路由保持同一实例）。导航打开的媒体查看器始终是单条播放列表（无上一项/下一项与计数）；`unsupported` 节点同样打开单条查看器并在舞台内显示类型不支持提示卡（`role="status"`、`aria-live="polite"`、info 图标、已定标题/说明，见 MED-02/MED-03）；`Esc` 关闭后焦点回到导航按钮。带 Ctrl/Cmd/Shift/Alt 的点击、中键/右键以及不支持 `showModal` 时不被拦截，保持原链接语义。
- 挂载时在空闲回调（`requestIdleCallback`，无则 200ms 定时器）请求 `/_nav?__mirador=nav&active=<当前路径>`；即使未打开面板也会预取根 + 三层 + 当前脊柱（服务端预载数据，不改变展开状态）。打开时**所有目录默认收起**：不把当前路径祖先（文件取目录部分、目录含自身）加入展开集，也不自动展开当前文件所在目录。
- children 缺失的目录在打开且无加载/错误状态时发起单层 `/_nav?...&dir=<path>`；同一目录的在途请求通过 `pendingRef` 合并（快速开/关/开只发一次）。根请求预取已含的 children 不重复请求。
- 桌面（`matchMedia('(hover: hover)')` 成立）hover 目录行 150ms 后预热其 children（若已加载或出错则跳过）；150ms 内移出取消。触摸设备（`hover: none` 且存在 `ontouchstart`）不做 hover 预热；点按目录行仍通过正常 click 触发展开请求。
- 展开集是**当前文档级的会话状态**（模块级保存；导航岛在应用壳客户端换页时重挂载后仍保持），不读取、不写入 `localStorage`；旧键 `mirador-nav-expanded`（含有效或损坏内容）被忽略。整页刷新/重新加载后全部收起。跨页不缓存已加载子树：同文档 SPA 换页保持展开集并重新请求缺失 children；整页刷新后展开集为空，只按需展开（根负载仍只到三层）。
- 加载中（根或目录）显示 `.nav-status`「加载中…」；根/目录请求**不设固定超时**，会一直等待到响应、真实失败或离开/刷新页面；离开/刷新触发的请求中止会让服务端阻塞建树通过取消标记在条目边界停止（不再后台跑完，`--verbose` 记录「nav: 请求已取消（客户端断开）」）；目录加载失败显示「加载失败」+ `.nav-retry`，点击重试重新请求该目录；根加载失败显示「导航加载失败」+ 重试，重试清空 payload/已加载 children/目录状态/在途引用后重新请求根。已加载的空目录显示 `.nav-empty`「空目录」；根负载 `partial` 或任一目录响应 `partial` 为真时显示 `.nav-note`「部分目录无法读取，内容未显示」。当前文件在树中可见时带 `.is-active` 与 `aria-current="page"`；用户手动展开其所在目录使其可见后自动滚入面板可视区（默认收起时隐藏的 active 不参与滚动）。
- 移动端：≤900px 打开时抽屉从左侧覆盖，scrim 显示；点击 scrim 关闭；正文宽度不变。无 JS 降级已移除：禁用脚本不再承诺导航或正文可用。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 外壳契约 | 服务端 HTML/CSS | toggle/panel/scrim、`data-root`、`data-current-*`、`data-islands`、初始无 `data-nav-open`、`js` 外壳 | 单元 |
| 默认收起 | 页面加载 | `aria-hidden=true`、`display:none`、toggle `aria-expanded=false` | 浏览器 |
| 打开 | 真实点击 toggle | `data-nav-open=1`、焦点 `nav-close`、`position:fixed`、正文宽度不变 | 浏览器 |
| Esc / toggle 关闭 | Esc、再次点 toggle | 关闭并回焦 toggle | 浏览器 |
| 外点关闭 | 点击正文 / 移动端 scrim | 关闭并回焦 toggle；外点落在其他可交互控件时保留该控件焦点 | 浏览器 |
| 空闲预取 | 文件页加载后不打开面板 | 发出带 `active` 的根请求 | 浏览器 |
| 默认全收起 | 深层文件页/当前目录页 | 打开导航时所有目录收起（不展开祖先或当前目录自身）；当前文件在子目录中时初始不可见 | 浏览器 |
| 手动展开当前目录 | 深层文件/当前目录 | 点击目录后展开；当前文件出现时 active；目录页需手动逐级展开 | 浏览器 |
| 目录/文件点击 | 点目录 vs 点文件 | 目录只开合不导航；文件导航并关面板 | 浏览器 |
| 导航媒体点击 | 源码页（页面清单不含 `media`）打开导航点媒体文件（支持媒体与不支持媒体项） | 关闭面板并通过 `mirador:media-open` 打开全局媒体查看器（host 数 1），单条无播放列表，URL 不变；不支持项显示状态提示卡；Esc 回焦 toggle；无岛错误 | 浏览器 |
| 懒加载 | 展开第 3 层占位 | 仅发一次单层 `dir` 请求；只出现直接子项 | 浏览器 |
| 在途合并 | 慢请求下快速开/关/开 | 同一路径只发 1 次请求 | 浏览器 |
| 空目录 | 展开空占位 | 显示「空目录」 | 浏览器 |
| hover 预热 | 悬停 80ms / 离开 / 150ms+ | 80ms 不请求、离开取消、~150ms 后请求一次 | 浏览器 |
| 触摸不长按预热 | 触摸按住 350ms | 不请求；抬起点击后正常请求 | 浏览器 |
| 文档内状态 | 手动展开后 SPA 换页 / 整页刷新 | SPA 换页保持展开集并重新懒加载 children（不写 localStorage）；整页刷新后全部收起 | 浏览器 |
| 旧存储忽略 | 旧 `mirador-nav-expanded` 含有效/损坏内容 | 不读取、不写入；默认全收起；无岛错误 | 浏览器 |
| 加载态 | 根慢响应 | 显示「加载中…」，随后出现树 | 浏览器 |
| 目录失败重试 | failOnce 失败 → 点重试 | 显示「加载失败」+重试；重试成功后出现子项；共 2 次请求 | 浏览器 |
| 根失败重试 | 根请求失败 → 清故障后重试 | 「导航加载失败」+重试；重试后树加载、无错误 | 浏览器 |
| 服务端取消 | 大目录树 `/_nav` 构建期间客户端 abort 连接 | 服务端阻塞建树停止（`--verbose` 记录「nav: 请求已取消（客户端断开）」）、服务仍健康 | 集成 |
| partial | 子目录 000 | `.nav-note` 提示；该目录节点保留、无 children | 浏览器 |
| active 滚入 | 40 文件目录末尾文件，手动展开目录后 | active 文件在面板可视区内且 `scrollTop>0`（默认收起时不自动滚动找隐藏 active） | 浏览器 |
| 移动抽屉 | 390px 打开/点 scrim | 宽 292 左侧抽屉 + scrim；点 scrim 关闭；正文宽度不变 | 浏览器 |
| 岛错误 | 全流程 | `window.__miradorIslands.errors` 为空、`mounted` 含 nav | 浏览器 |

## 验证映射

- 夹具：[`tests/fixtures/browse/nav/BRW-08/README.md`](../../../../tests/fixtures/browse/nav/BRW-08/README.md)（空目录、40 文件目录与不可读目录在临时副本生成）。
- 单元测试：`tests/unit_browse.rs::nav::brw_08_nav_shell_contract`，覆盖各页面类型的外壳/岛清单、根名与构建后的 CSS 状态契约。
- 集成测试：`tests/integration/browse/nav.mjs` 的 `BRW-08`，真实 Chrome 验证开合/焦点/aria、空闲预取、默认全收起、手动展开在文档内保持（SPA 换页）、整页刷新重新收起、旧 localStorage 忽略、懒加载合并、hover/触摸、错误重试、partial、active 展开后滚入、媒体文件点击（全局查看器、单条、焦点与无岛错误）与移动抽屉；使用注入的 fetch 探针记录并控制 `/_nav` 请求；共享辅助 `tests/integration/_server-cancel.mjs` 另生成 2 万文件的真实目录树，在 `/_nav` 构建期间中止连接，验证服务端阻塞建树停止、取消日志与服务健康；导航中的不支持媒体项（单条查看器 + 状态提示卡 + Esc 回焦 toggle）由 MED-02 集成（`unsupported/` 导航场景）覆盖，本场景确认支持媒体点击不回归。
- 实现入口：[`web/src/islands/nav.tsx`](../../../../web/src/islands/nav.tsx)（`NavApp`、`useNavData`、`useNavExpansion`、`TreeNode`、`mountNav`、媒体点击派发 `mirador:media-open`）、[`web/src/islands/media.tsx`](../../../../web/src/islands/media.tsx)（`mountMediaViewer` 全局单例、`MediaViewer`）、[`web/src/islands/media-hooks.ts`](../../../../web/src/islands/media-hooks.ts)（`MEDIA_OPEN_EVENT`、`useMediaOpeners`）、[`web/src/ui/layers.ts`](../../../../web/src/ui/layers.ts)、[`web/src/app.ts`](../../../../web/src/app.ts)（启动时挂载全局媒体查看器）、[`src/http/page/mod.rs`](../../../../src/http/page/mod.rs)（`page_islands`、`topbar_html`、`html_page`）、[`web/src/styles/shell.css`](../../../../web/src/styles/shell.css)。

## 行为边界

- 点击外部关闭导航面板时与 Esc、`nav-close`、再次点击 toggle 一样回焦 toggle；唯一例外是外点已把焦点落到其他可交互控件时保留该控件焦点（共享 `layers.ts::restoreTriggerFocus` 统一焦点策略，见 UI-06）。
- `html[data-nav-open]` 初始不存在（不是 `"0"`）；首次开合后才写入 `"1"`/`"0"`。
- 根加载失败后的“整树重试清缓存”逻辑（清空 loadedChildren/dirStatus/pendingRef）只在根请求失败时可见，此时尚无子目录可加载；因此该清空在浏览器里无法通过已加载子树观察，属于防御性实现。目录级重试只清该目录状态。
- hover 预热门槛是 `(hover:hover)` 或窗口没有 `ontouchstart`；在带触摸能力但仍报告 hover:hover 的混合设备上仍会预热。触摸模拟下不会预热，但点按仍按正常 click 加载。
- 打开面板时若 `payload` 尚未返回，树只在 `payload && open` 时渲染；加载提示与错误提示在面板内显示。根错误状态下继续点 toggle 会再次触发 `load()`。
- 展开集只保存在当前文档的模块级会话状态中（不持久化、不读写 `localStorage`）；不保存滚动位置、payload 或已加载 children。整页刷新后全部收起；同文档 SPA 换页保持展开集并重新请求缺失 children。旧 `mirador-nav-expanded` 键被忽略且不清理。
- 打开导航时默认全部收起，深层当前文件初始可能不在树中；手动展开其所在目录后才会显示 `.is-active` 并滚入可视区（见 UI-06）。
- `partial` 来自根请求期间不可读子目录或本次 `dir` 响应的 `partial`；一旦置真，本次页面生命周期内不会自动清除（根重试会重置）。
- 目录请求合并只针对同一路径的在途 Promise；不同路径并发请求互不合并。
- 无 JS 降级已移除：禁用脚本不再作为导航可用路径。
- 激活文件滚入使用 `panel.scrollTop` 手动调整（顶部 42px、底部 8px 余量），不是 `scrollIntoView`；面板内容不足一屏时不滚动。
- 导航打开的媒体查看器是单条播放列表：不读取当前目录媒体行组成列表；进入查看器后 URL 不变、不写目录返回定位；关闭后回到导航按钮。全局查看器由主站页面启动时挂载一次，客户端换页只清理页面岛，不销毁 `.media-viewer-host`；整页刷新自然重建。
- 导航媒体点击只在浏览器支持 `showModal` 时接管；不支持时保持普通链接导航。全局查看器已挂载但 `showModal` 被运行时移除时，导航同样回落到原链接导航。导航中的 `unsupported` 节点复用同一单条播放列表与提示卡路径，不读取当前目录媒体行。
