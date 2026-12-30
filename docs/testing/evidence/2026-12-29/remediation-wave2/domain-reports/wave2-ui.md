# Wave 2 UI 域修复报告（测试/夹具/规范）

- 范围：`docs/features/ui/**`、`tests/integration/ui/**`、`tests/unit/ui/**`、`tests/fixtures/ui/**`；写本报告 `.logs/audit/wave2-ui.md`。
- 约束：只读/仅改本域产物；未改生产代码（`src/**`、`web/**`）、未改共享文件（`tests/support/harness.mjs`、`tests/check-*.mjs`、`tests/run-feature.mjs`、`tests/feature-taxonomy.json`、`docs/architecture.md`、`docs/testing/**`、`CHANGELOG.md`、`AGENTS.md`、`tests/README.md` 及其他域文件）；未运行 `tests/run-all.sh`；未执行 git 命令；未运行 `check-feature-map --write`。
- 保留 Wave 1 成果：`tests/integration/ui/_shell-03.mjs` 中 Wave 1 的 minimap 真实就绪等待（`Number(mm.dataset.lines) >= 300` + `fit === 'proportional'` + 单条 rail + 156px reserve）与拆分断言完整保留，本波只在其周围补齐同页 resize 与轻量操作断言；`UI-03-F1`、`UI-G01` 视为已由 Wave 1 关闭，不重复计入本波改动。
- 不在本波：`UI-A1`（Wave 3，minimap 色板不重绘）；`UI-A2..A6`（Wave 4）；`UI-01` 无根页面导航实现行为（按 D9 只改规范与测试断言）。

## 1. 关闭的 UI finding

| finding | 状态 | 处理与证据 |
|---|---|---|
| UI-01-F1 | fixed+verified | `_shell-01.mjs` 新增顶部标题 tooltip 的真实关闭路径：内容卡滚动、resize、window blur、SPA 路由切换（`window.__miradorShell.navigate`），并补 901/900 hover 边界（901 显示、900 标题换面包屑）；临时源码文件生成 220 行以真实滚动。移除 `ui_01_page_shell.rs` 中 tooltip 事件名/实现表达式的字符串锁定，仅保留共享 `FloatingTooltip` 模块复用与挂载检查。`UI-01.md` 行为/矩阵/已知边界同步。 |
| UI-01-F2 | fixed+verified | `_shell-01.mjs` 增加 doc 页 `.toc-island` 与 `.topbar`/`.content-card` shadow 相等断言；`_shell-13.mjs` 断言根卡 shadow 等于解析后的 `--md-sys-elevation-1`；`_shell-03.mjs` 与 `_interaction-09.mjs` 打印断言 `.content-card` `box-shadow === none`；`ui_13_roots_page.rs` 校验 `roots.css` 使用 elevation-1 token。`UI-01.md` 矩阵标注跨 UI-13/UI-03/UI-09 的真实覆盖。 |
| UI-01-F3 | fixed+verified（规范校正 D9） | `UI-01.md` 明确无当前根站点级错误页（含 `/nope/`）不输出 nav/顶栏标题、`data-islands="appearance totop scrollbar"`，并写入已知边界；`ui_01_page_shell.rs` 的 `instance_info_names_the_current_directory` 增加 `/nope/` 无 `nav-toggle`/`nav-panel` 与岛清单断言；`_shell-01.mjs` 多根 `/nope/` 增加同断言；保留 UI-13/BRW-09 既有断言。 |
| UI-01-F4 | fixed+verified | `_shell-01.mjs` 读取 pseudo `right`，断言 `right === 'auto' || parseFloat(right) <= 0` 且不为 `0px`（left 0 / transform none 保持）；`UI-01.md` 矩阵与 README 校正为「不右对齐：`right` 为 auto 或负值」，与跨字体事实一致。 |
| UI-02-F1 | fixed+verified | `_shell-02.mjs` 目录宽度矩阵将 ≤420（320/360/390/420）统一断言 `nameHeight > lineHeight` + `white-space:normal` + `overflow-wrap:anywhere`；`UI-02.md`/README 更正为 320–420 多行换行、720 允许换行。 |
| UI-02-F2 | fixed+verified | `_shell-02.mjs` 390 resize 后从折叠菜单真实打开查找面板，断言 find 面板与 `.totop` 位于自绘轨道左侧且窗口 `scrollY === 0`；源码 minimap resize 由 UI-03 同页 1440→390→1440 覆盖；`UI-02.md` 矩阵/验证映射同步。 |
| UI-03-F2 | fixed+verified | `_shell-03.mjs` 去掉窄屏与回桌面段落的两次 `page.goto`，改为同一页面 `setViewport(390)`→`setViewport(1440)`，等待 minimap 隐藏/reserve 清零/scrollbar 岛接管，再等待恢复 `fit=proportional`、`lines>=300`、156px reserve 与单条可见 rail；保留 Wave 1 的就绪等待代码。`UI-03.md` 更新矩阵与验证映射。 |
| UI-03-F3 | fixed+verified | 轻量源码（`--max-preview 300`）浏览器断言操作精确为 `复制|下载`、无 `#find-open`/`#format-toggle`；`UI-03.md`/README 同步。 |
| UI-03-F4 | fixed+verified | 首个滚动条断言改为精确几何：rail 宽 10px、rail 右边 = 卡片内容右缘 −10、rail 顶 = 卡片内容顶 + 岛头高、rail 底 = 卡片内容底 −8、thumb 宽 6px/左缩 2px（`railAndCard` 增加卡片 client/head 度量）。 |
| UI-04-F1 | fixed+verified | `_shell-04.mjs` 新建独立页面，在存储仍为 `dark+dusk` 时注入 `Storage.prototype.getItem` 抛错并阻断 `app.js`，断言 boot 脚本静默保留 `js`、`theme/mode === null`、`palette === tide`、无 `islandsReady`；`UI-04.md`/README 同步。 |
| UI-04-F2 | fixed+verified | `_shell-04.mjs` 在导航打开状态下点外观按钮，断言 nav `aria-hidden=true` 且外观打开，随后 Esc 关闭外观并继续外点关闭断言。 |
| UI-04-F3 | fixed+verified（弱化残余竞态） | minimap 段落先 `mustWaitFor` 真实模型 `fit=proportional`、`lines>=300`、canvas width>0、hljs/skipped，再取 canvas 基线；`stableCanvasData` 保留轮询（100ms 间隔）作为稳定性补充。 |
| UI-05-F1 | fixed+verified | `_shell-05.mjs` 页底改为捕获 `waitUntil` 结果并断言 `[waitUntil, active==='long-section-60', |scrollTop-max|<=1, hash==='']`，不再只断言恒真 hash。 |
| UI-05-F2 | fixed+verified | `special.md` 增加占用 `<span id="toc-3">` 与 `<span id="toc-3-2">`；raw h3 实际生成 `toc-3-3`；集成断言冲突跳过与唯一 id 列表，单元断言服务端保留两个占位 span 与裸 h3 无 id；`UI-05.md`/README 同步行为与矩阵行（未增删分支行）。 |
| UI-05-F3 | fixed+verified | `_shell-05.mjs` 增加 `visibilitychange` 测试（插入 12000px spacer 后派发，`overflow-anchor:none` 防滚动锚定，active 30→01；移除后再回 30）与跨 900 断点测试（800px 滚动到 `section-b`，断言 inline TOC spy 跟随）；`UI-05.md` 矩阵/验证映射同步。 |
| UI-06-F1 | fixed+verified | `_interaction-06.mjs` 的 `layersContract` 新增：`parentId` 父子层级（Esc 只关子层）、`layerIdContaining`/`dismissLayerContaining`、注销父层按 `parent` 级联关闭后代、回调重入 push 新层、回调内 `closeTopLayer` 证明移除先于回调、末层清理与监听器脱开。 |
| UI-06-F2 | fixed+verified | `layersContract` 用 `try/finally` 恢复 `globalThis.document`/`Node`，并在结束前清空残留层/监听器（原 `pass-through` 层遗留已修）；启动时不再重复写 `m00.md`。 |
| UI-G02 | fixed+verified（明确降级记录） | 共享层栈契约仍在 Node 中导入 `layers.ts` + fake DOM（不伪造浏览器导入）；`UI-06.md` 矩阵/已知边界与 README 明确标注这是“Node 模块契约降级”，真实浏览器层行为由 UI-06 真实浮层与 EXP-01 导出子菜单、UI-09 帮助 tip/确认弹窗覆盖；不再宣称“浏览器（导入 layers.ts）”。 |
| UI-07-F1 | fixed+verified | `_interaction-07.mjs`：app-shell 页用合成点击+晚注册 window 监听，断言 Meta/Ctrl/Shift/Alt、中键与 `data-no-loading` 链接不被 loading 或客户端路由拦截；表单段补 `data-loading=off|none`、`data-no-loading`、未标记表单（`requestSubmit` + 晚注册监听）；新增真实多根选择页（legacy `installNavigationLoading` 路径）用 180ms 计时器计数验证标记链接 arm、修饰键/中键/退出项不 arm。 |
| UI-07-F2 | fixed+verified | `_interaction-07.mjs` 键盘聚焦 `a[data-zip]` 后 Enter 打开 loading，点击取消关闭后断言 `document.activeElement` 回到触发链接。 |
| UI-07-F3 | fixed+verified | `_interaction-07.mjs` 在 `folderZipLoading` 用只读边界的 fetch 包装记录 `prepare=1` 请求的 AbortSignal；取消按钮、Esc、键盘取消三次均断言 signal `aborted === true`，结束后恢复 fetch。 |
| UI-09-F1 | fixed+verified | `_interaction-09.mjs` 增加复制后 `data-tip === '已复制'` 断言，并轮询等待约 3s 后 `copyState=idle`、label/aria/tip/icon 全部恢复（断言 elapsed ≥ 2500ms）；不写固定 sleep。 |
| UI-09-F2 | fixed+verified（loading 遮罩静态边界保留并记录） | `jdbc-table.md` 末尾增加 SQL 代码块；打印测试改为先在屏幕模式等 `toc`+`code` 岛与 `.code-bar`、真实打开 find 面板，再切 print；断言 `.find-panel` 与 `.code-bar` 隐藏、`.content-card` 无阴影，保留原有表格/白底/PDF 断言；删除两处固定 sleep。`UI-09.md` 已知边界明确 `.loading-overlay` print 隐藏仍只由静态 CSS 契约覆盖。 |
| UI-10-F1 | fixed+verified | 夹具 `root/icons/` 实际补入 `.editorconfig`、`.npmrc`、`.nvmrc`；README 与实际一致并说明校验层级；单元 `/icons/` 行断言与集成浏览器图标断言均覆盖这 3 个文件。 |
| UI-10-F2 | fixed+verified | `big.txt` 改为 60 行并以 `END-OF-BIG-FILE` 结束；新增真实浏览器轻量源码断言：完整 60 行/首末标记、操作仅 `复制|下载`、无 find/格式化/minimap、网络请求无 highlight；HTTP 断言同步。 |
| UI-10-F3 | fixed+verified | 浏览器图标断言扩展到 `.gitignore`/`.gitmodules`/`.gitattributes`/`.editorconfig`/`.npmrc`/`.nvmrc`/`Cargo.lock`；单元覆盖 `/icons/` 行；旧图标 key 映射：单元断言 `more→more_vert`、`book→visibility` 且旧 key 不泄漏，`UI-09` 浏览器断言 `open-in-full→open_in_full`。 |
| UI-11-F1 | fixed+verified | `_interaction-11.mjs` 取消保存后读取 `server.settingsPath` 前后字节，断言 `settings.toml` 完全不变、对话框关闭、表单保留编辑值且仍在设置 origin；删除固定 sleep 改用 `mustWaitFor`。 |
| UI-11-F2 | fixed+verified | 浏览器补 `nested.zip/inner.zip/` 展开深度提示、`encrypted.zip` 错误密码断言（dialog `open`、错误在 `role=alert`、提示与建议文案、无 `.dir-row`、无 `secret` 泄漏）；并在目录/文档/设置页浏览器断言不出现「真实编码」与命令行；`UI-11.md`/README 同步。 |
| UI-12-F1 | fixed+verified（矩阵校正） | `UI-12.md` 设置分组行改为跨功能点引用 SET-05（单元+集成）+ PLG-04 源码契约；UI-12 只验证固定内置常开与 `media` 非岛；README 同步；未重复添加 UI-12 断言。 |
| UI-12-F2 | fixed+verified | `_interaction-12.mjs` 新增 `firstLoadDirectoryAndDocument`：700ms 延迟下 `/` 目录骨架（`generic`、无行、loading「正在加载…」→行）与 `/home.md` 文档骨架（`doc`、`preview`、真实标题、无正文/无 highlight、loading→正文）；新增 `timeoutFallback`：15000→450 缩短、网络延迟 900ms，断言 show→hide 约 200–900ms 且页面落地，并记录真实请求 15000；`UI-12.md` 矩阵/验证映射同步。 |
| UI-12-F3 | fixed+verified | `_interaction-12.mjs` 在 `/sample.zip/docs/page.html` 与 `/page.html` 原生打开后调用 `Network.getCookies`，断言最终无 `mirador_shell_bypass`；`UI-12.md` 同步。 |
| UI-12-F4 | fixed+verified | 新增 `ui_12_app_shell.rs::no_js_feature_artifacts_are_removed`，断言 taxonomy 无 UI-08、UI-08 规范/夹具/helper/unit 文件不存在；`UI-12.md` 矩阵与验证映射同步。 |
| UI-13-F1 | fixed+verified | `_shell-13.mjs` 重写焦点 tooltip 流程：Esc 后先 blur、等待隐藏；再 focus 卡 1，断言 wait 返回 true 且 tooltip 可见；再 blur 并断言隐藏；所有 wait 结果纳入断言。 |
| UI-13-F2 | fixed+verified（水平夹取为防御边界） | 悬停长名时等待 hover transform `-3`，断言 placement `top`、反色 computed 值等于 `--md-sys-color-inverse-surface/on-surface`、`--roots-tip-card-width` 跟随根卡宽度、tip 位于 hover 后根卡上方且视口内；短视口 1440×420 滚到卡顶，断言上方不足时 `placement === 'bottom'` 且 tip 在卡下方/视口内；`UI-13.md` 验证映射与已知边界（水平夹取为防御分支）同步。 |
| UI-13-F3 | fixed+verified | `gridState` 的 `visibleHeadings` 不再按 `sr-only` class 跳过，改按实际宽高；新增 `headingHidden` 读取 H1 computed `position/width/height/clip/overflow`，断言绝对定位、宽高≤1px、clip/overflow 隐藏；单元保留 class 断言。 |
| UI-13-F4 | fixed+verified（规范校正陈述） | 桌面 clamp 改为真实截断：`-webkit-box`/vertical/line-clamp 2、clientHeight≈2×lineHeight、scrollHeight > clientHeight、ellipsis；移动端改为断言名称高度 > 短名、`scrollHeight <= clientHeight+1`、无裁切/卡片内容适配/整页滚动，并按实测把“卡片增高”规范改为“高度随内容自适应，390 下最小高度由 16:9 主导”。 |
| UI-13-F5 | fixed+verified | 新增 844×390 触屏横屏场景：3 列、无桌面 clamp、名称不裁切且高度 >30、整页滚动、无卡内滚动、无横向溢出、tooltip 隐藏；`UI-13.md`/README 同步。 |
| UI-13-F6 | fixed+verified | 根页主页断言改为从 `/<name>/sub/inner.md` 点 `.brand`，断言客户端路由回到 `/<name>/`、`data-page=dir`、`appReady=1` 且 SPA marker 保留。 |
| UI-13-F7 | fixed+verified | 新增 6 色板 × light/dark/system 根卡底色与文件夹色真实断言（6 个浅色 key 互异、6 个深色 key 互异、每色板浅≠深、system 浅=手动浅、system 深=手动深）；补外观 44×44、移动端安全区（top/right ≥12 且不越屏）、选择页外点关闭、根卡键盘焦点环（:focus-visible、solid 3px/offset 3px、视口内不裁切）；reduced-motion 断言 hover transform none；`UI-13.md`/README 同步。 |
| UI-13-F8 | fixed+verified | `#roots-back` 前设 SPA marker，断言最终为原生整页导航（marker 消失）、选择页无 `.media-viewer-host`、无 app-shell；`gridState` 增加 `mediaHosts`。 |
| UI-13-F9 | fixed+verified | 新增 `ui_13_roots_page.rs::root_visuals_depend_only_on_names_not_directory_contents`：两个临时根目录内容不同、根名相同，卡片派生样式逐项相等；`UI-13.md`/README 同步。 |
| UI-G03 | fixed+verified（可轮询部分） | 删除可轮询同步睡眠：`_interaction-11.mjs` 的 250ms/150ms（改 `mustWaitFor`/文件读取）、`_interaction-09.mjs` 的 200ms（改 `mustWaitFor` 目录行可见）与 120ms/150ms（改 `waitFor` tip 状态）、`_shell-13.mjs` 的 150ms（改两帧 rAF）。保留并说明的剩余 sleep 均为**负向计时断言/探针**：`_interaction-07` 的 same-URL/排除/error 保持检查（260/350/200/300/380/320ms，证明指定时间内不出现）、`_interaction-06` 下载延迟 300ms（证明 650ms 延迟前仍打开）与 20ms 轮询、`_interaction-09` Tab 键盘 45ms 落定、`_shell-04` 100ms canvas 轮询间隔、`_shell-helpers` tap 50/120ms 指针合成；无“重试过关”。 |

## 2. 改动文件

- 集成测试（`tests/integration/ui/`）：`_shell-01.mjs`、`_shell-02.mjs`、`_shell-03.mjs`（保留 Wave 1 minimap 修复并扩展）、`_shell-04.mjs`、`_shell-05.mjs`、`_shell-13.mjs`、`_interaction-06.mjs`、`_interaction-07.mjs`、`_interaction-09.mjs`、`_interaction-10.mjs`、`_interaction-11.mjs`、`_interaction-12.mjs`。
- 单元测试（`tests/unit/ui/`）：`shell/ui_01_page_shell.rs`、`shell/ui_05_toc.rs`、`shell/ui_13_roots_page.rs`、`interaction/ui_10_assets.rs`、`interaction/ui_12_app_shell.rs`。
- 夹具（`tests/fixtures/ui/`）：
  - 修改：`shell/UI-01/README.md`、`shell/UI-02/README.md`、`shell/UI-03/README.md`、`shell/UI-04/README.md`、`shell/UI-05/README.md`、`shell/UI-05/root/special.md`、`shell/UI-13/README.md`、`interaction/UI-06/README.md`、`interaction/UI-06/root/doc.md`、`interaction/UI-07/README.md`、`interaction/UI-09/README.md`、`interaction/UI-09/root/jdbc-table.md`、`interaction/UI-10/README.md`、`interaction/UI-11/README.md`、`interaction/UI-12/README.md`。
  - 新增：`interaction/UI-10/root/icons/.editorconfig`、`.npmrc`、`.nvmrc`。
  - 删除：`shell/UI-04/root/no-toc.md`、`shell/UI-05/root/sub/child.md`、`interaction/UI-06/root/sub/note.md`（及因此变空的 `UI-05/root/sub`、`UI-06/root/sub`、`UI-11/root/empty` 目录）。
- 规范（`docs/features/ui/`）：`shell/UI-01.md`、`UI-02.md`、`UI-03.md`、`UI-04.md`、`UI-05.md`、`UI-13.md`；`interaction/UI-06.md`、`UI-07.md`、`UI-09.md`、`UI-10.md`、`UI-11.md`、`UI-12.md`。
- 本报告：`.logs/audit/wave2-ui.md`。

未改动：`tests/support/harness.mjs`、`tests/check-*.mjs`、`tests/run-feature.mjs`、`tests/feature-taxonomy.json`、`docs/architecture.md`、`docs/testing/**`、`CHANGELOG.md`、`AGENTS.md`、`tests/README.md`、其他域测试/夹具/规范、任何生产代码、其他 `.logs/audit/*` 文件；未执行 `check-feature-map --write`/`git`。

## 3. 验证结果

- `node tests/run-feature.mjs ui --jobs 1`：**12 features / 636 passed / 0 failed / 0 with zero assertions**（UI-06 62、UI-07 68、UI-09 49、UI-10 94、UI-11 38、UI-12 36、UI-01 70、UI-02 38、UI-03 28、UI-04 34、UI-05 44、UI-13 75）。
  - 相对 Wave 2 审计基线（UI 域约 573 条断言）：+63（UI-13 +13、UI-01 +9、UI-06 +9、UI-07 +9、UI-12 +7、UI-03 +3、UI-05 +3、UI-09 +3、UI-11 +3、UI-04 +2、UI-02 +1、UI-10 +1）；无断言删除、无 `#[ignore]` 新增。
  - 过程中发现并修复一处**本波新引入的测试不稳定**：UI-05 的 900 断点 spy 用固定 `scrollTop=420` 在并发/布局字体变化时可能未越过首标题；改为滚动到 `section-b` 并断言 active 为 `section-b`，在 `ui --jobs 1` 全跑与单跑均通过。
- `cargo test --locked --test unit_ui`：**78 passed / 0 failed / 0 ignored**；新增 `ui_13_roots_page::root_visuals_depend_only_on_names_not_directory_contents`、`ui_12_app_shell::no_js_feature_artifacts_are_removed`，扩展 `ui_01`/`ui_05`/`ui_10` 断言，精简 `ui_01` tooltip 源码锁定。
- `node tests/check-feature-map.mjs`：`feature map OK: 13 categories, 21 subcategories, 93 features, 1594 branch rows, 93 integration scenarios`（当前全局 1594 行；UI 本波只编辑既有矩阵行，未新增/删除分支行，`--write` 未运行）。
- `node tests/check-doc-links.mjs`：`doc links: ok (2329 checked)`。
- `node tests/check-code-standards.mjs`：`ok（生产文件170个、测试文件269个、生产函数2273个；超限文件0项、超限函数0项，与基线一致）`。
- 未运行：`bash tests/run-all.sh`（Lead 负责）；未改生产代码，无 release 重建需求；未运行 `cargo fmt`/`clippy`（Rust 仅测试文件编辑，`cargo test --test unit_ui` 已编译通过；建议 Lead 全量流程覆盖 fmt/clippy）。

## 4. 未完成 / 需 Lead 处理

1. **UI-09 的 `.loading-overlay` 打印隐藏仍为静态 CSS 契约**：浏览器打印用例已真实覆盖 `.find-panel`、`.code-bar`、`.content-card` 去阴影，但进行中的 loading 遮罩未在 print 下动态构造；已在 `UI-09.md` 已知边界明确记录。若要求浏览器动态覆盖，需设计保持遮罩可见的打印探针（可放 Wave 3/更后）。
2. **UI-13 水平 tooltip 夹取为防御分支**：根卡 tooltip 宽度受 `--roots-tip-card-width` 限制不超过根卡宽度，当前布局无法独立触发左右越界；已断言视口内、下方翻转、宽度跟随与 hover lift，并在规范已知边界记录。若必须有水平越界夹具/合成布局，请指示。
3. **UI-06 共享层栈仍为 Node fake DOM 契约（明确降级）**：受“不改生产代码/不暴露 layers.ts 到浏览器”限制，未迁移为真实浏览器导入；`UI-06.md`/README 已改为“Node 模块契约 + 真实浮层/EXP-01/UI-09 覆盖”。若需彻底真实浏览器化，需在 Wave 4 架构/测试解耦（A7）提供测试入口或共享模块暴露方案。
4. **UI-12 设置分组**：本波按“矩阵校正”处理，将该行改为跨功能点引用 SET-05/PLG-04；未在 UI-12 重复设置页断言。若要求 UI-12 也独立断言，可另加，但会与 SET-05/PLG-04 重复。
5. **全局分支行数 1594**：较审计时 1591 增加 3，来自并发其他域改动或本波期间其他文件变化，非 UI 分支行增删；`check-feature-map` 已通过。请 Lead 在汇总时确认是否需按仓库流程核对/生成目录；本波按指令未跑 `--write`。
6. **剩余固定 sleep 清单**（UI-G03 部分保留）：见上表，均为负向计时证明/探针/轮询间隔/键盘指针落定；若要求进一步消除负向等待，需要引入虚拟时间或可观测“未发生”探针，属于后续优化。
7. **UI-03-F1/UI-G01**：按任务说明视为 Wave 1 已修；本波未改 `_shell-03.mjs` 的 Wave 1 就绪等待，未重新实现 harness 诊断。

## 5. 备注

- 本报告为 Wave 2 域内交付与自证；`BACKLOG.md` 状态更新与总体验收（run-all/full rerun/计数同步）由 Lead 统一执行（本波未修改 `.logs/audit/BACKLOG.md` 等共享文件）。
- 新发现：UI-07 README 曾把 `ZIP_TIMEOUT=120000` 的错误归属写成 `ui_07_loading.rs` 单元静态断言，实为 `tests/check-source-contracts.mjs`；本波已更正 README，`UI-07.md` 仍与脚本一致。
- 本波未引入生产行为改动；所有新增/加强断言针对现有规范与实现均已验证通过，未发现需要转入 Wave 3 的新产品缺陷（Wave 3 已知缺陷 D6/UI-A1 保持原样）。
