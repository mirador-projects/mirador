# Issue #284 架构影响分析：重新设计全局搜索（最小可用版）

> 范围：只做架构影响分析，未修改生产代码、测试或文档；本报告是唯一写入物（`.logs/arch-impact-284.md`，已被 `.gitignore` 的 `/.logs/` 排除，不参与文档链接/计数门禁）。分析基于 `gh issue view 284` 需求、仓库当前架构文档、规范、源码与测试的定点核对。当前分支 `feat/global-search`，基线提交 `49467c7`（工作树仅有 `.gitignore` 既有改动）。

## 0. 结论摘要

- **改动形状**：后端新增 1 个服务端搜索模块与根作用域内部端点 `/_search`（单根）/`/<root>/_search`（多根），复用 `UrlSpace`、`RequestRoot`、`internal_marker` + 真实文件优先回退、`spawn_blocking`、`http::json_response`、`file_types`/`mime`/`encoding`/`archive::ArchiveKind`；前端新增 1 个**文档级全局服务**（仿 `mountMediaViewer`）+ 1 个服务端顶栏按钮 + 1 份独立 `search.css`，复用 `openModal`/`layers`、`ROUTE_CHANGE_EVENT`、现有 `#L` 行定位与 M3 token。
- **不新增**：依赖、CLI 参数、设置字段、插件开关、`data-islands` 项、loading 场景、`/search` 页面、无 JS 搜索页、结果页与持久化。
- **最大风险不在搜索算法**，而在四类既有契约：① `tests/check-css-baseline.mjs:574` 的跨层覆盖预算 **当前正好用满 594/594**，新增样式表不能新增同选择器覆盖；② `tests/check-source-contracts.mjs:159-170` 写死 15 份样式表导入顺序；③ `tests/unit/delivery/quality.rs:170-172`、`tests/integration/delivery/quality.mjs:44,98` 与多份文档写死 93 功能点 / 67 契约项；④ 旧搜索移除后的负向契约（顶栏无搜索入口、旧 bundle token、旧 `search-*` 标记）必须**按“新增正向断言 + 保留旧结构禁用”**方式精确拆分，不能整段删除，也不能把新按钮/新类名命名成旧 token。
- **并行建议**：先落 `feature-taxonomy.json`、`BRW-10` 规范/夹具骨架与响应 JSON 契约；随后后端（`src/server/search.rs`、路由/保留名/日志/安全测试）与前端（顶栏按钮、服务、modal/layers、样式、UI/旧负向测试）并行；集成场景用 `tests/integration/browse/search.mjs` 聚合 `_search-10-http.mjs` / `_search-10-ui.mjs` 两个 helper 避免同文件写冲突。

## 1. 影响范围

### 1.1 服务端：模块、文件、关键符号（含证据）

| 位置 | 现有符号/模式 | Issue #284 需要的改动 | 证据 |
|---|---|---|---|
| `src/server.rs` | `mod` 声明、`app()` 路由、`handle` fallback、`internal_marker`、`log_request`/`loggable_uri` | 新增 `mod search;`；注册 `GET /_search` 与多根 `GET /{root}/_search`（与 `_nav`/`_archive` 同构）；`loggable_uri` 对 `q` 脱敏；保留 `internal_marker` 单入口 | `src/server.rs:23-53`；`:254-273`（现注册 `/_format`、`/_nav`、`/_archive`，多根追加 `/{root}/_nav`、`/{root}/_archive`）；`:341-343`；`:277-339` |
| `src/server/search.rs`（新） | 无旧文件（移除报告称已删，见 `docs/testing/reports/2026-12-27-remove-search.md:17`） | 参数/长度校验、根范围遍历（跳过规则）、文本判定/解码、literal 匹配、排序/预算/stop、片段、`href`/行 href、JSON 响应；建议限制在 ≤1000 行，函数 ≤150 行，必要时拆 `search/` 子模块 | 代码规模门禁 `tests/check-code-standards.mjs:29-31,87-88,561,577`；移除报告路径 |
| `src/server/nav.rs`（模板） | `nav` handler：`resolve_route` + `internal_marker == Some("nav")` + `RouteTarget::Root` 且 `rel == "_nav"` 且根作用域匹配；不匹配委托 `handle`；`spawn_blocking` + `no-store` JSON | `_search` 照抄该路由判定与真实文件回退模式，替换 marker/路径为 `search`/`_search` | `src/server/nav.rs:317-333`（判定）、`:351-371`、`:374-393`（`spawn_blocking`） |
| `src/server/archive_unlock.rs`（模板） | `archive_unlock_route`：marker/路径判定、多根 origin 级不提供时的错误页处理、不匹配回退 `handle` | 多根 origin `/_search` 与未知根 `/_search` 的 404 语义对齐（或按 `nav` 走 `handle` 得 UnknownRoot 404，见未决问题） | `src/server/archive_unlock.rs:349-393` |
| `src/server/url.rs` | `UrlSpace`、`RequestRoot`、`page()`/`dir()`/`page_query()`、`nav_api()`/`archive_api()`、`encode_path`/`encode_segment`、`resolve_route` | 增加 `UrlSpace::search_api()`（单根 `/_search`，多根 `/{prefix}_search`）；产物 `href` 用 `urls.page(rel)`，HTML/XHTML 行链接追加 `?raw=1#L<n>`，其余 `#L<n>`；不手拼根前缀/编码 | `src/server/url.rs:91-214`（`nav_api`/`archive_api` 在 `:197-213`）；`:142-180`；`:216-237`；`:276-320`；`:48-60`（编码器） |
| `src/server/routing.rs` / `file_service.rs` | `handle` 分流 app-shell/页面 API；`handle_inner` 只允许 GET/HEAD；`handle_file` 仅处理 `export`/`offline` 特殊 marker | 搜索是独立 axum route，不应把 `search` marker 塞进 `handle_special_queries`；无/错 marker 回退 `handle` 后复用现有真实文件/404 分派 | `src/server/routing.rs:22-85`、`:135-256`、`:258-317`；`src/server/file_service.rs:77-92`、`:144-194` |
| `src/server/http.rs` | `json_response`（`application/json; charset=utf-8` + `no-store` + `nosniff` + 精确 `Content-Length`）；`text_response`/`plain_error` | 成功/400 错误复用 `json_response`；HEAD 需“同头、空 body、不扫描”，现 `json_response` 无 HEAD 参数，建议加窄 helper 或由搜索 handler 构造空 body（见未决问题） | `src/server/http.rs:33-72`；对照 `nav.rs:361` 直接用 axum `Json` 缺 `nosniff` 的已知差异 `SEC-07.md:28,67` |
| `src/roots.rs` / 根校验 | `RESERVED_ROOT_NAMES`（4 项）、`RootName::parse`、`RootNameError::Reserved`；CLI/设置页/已存 `[roots]` 共用 | `_search` 加入保留名（数组长度 4→5）；保留名审计与提示文案同步（见 §4.3） | `src/roots.rs:23-24`、`:58-85`；`docs/architecture.md:16`；`RUN-11.md:22,63`；`SEC-10.md:12,40` |
| `src/server/settings_help.rs` | 根目录帮助备注逐项列出保留名 | 文案加入 `_search` | `src/server/settings_help.rs:56` |
| `web/src/roots-validation.ts` | 客户端共享根名校验，镜像 `src/roots.rs` | `RESERVED_ROOT_NAMES` 加入 `_search`（与 `src/roots.rs` 由 `ui_12_shell_contract.rs` 双向锁定） | `web/src/roots-validation.ts:15-20`；`tests/unit/ui/interaction/ui_12_shell_contract.rs:745-771` |
| `src/server/page.rs` | `topbar_html`（直出页与应用壳共用的唯一构造器）、`appearance_pop_html`、`instance_info_html`、`page_islands` | `topbar_html` 在 `root.is_some()` 时于 `.topbar-actions` 外观按钮**之前**输出搜索按钮（`icon("search")`、`aria-label="搜索"`、`data-tip`、稳定新 id/class）；不得改 `page_islands`/岛清单 | `src/server/page.rs:501-536`、`:538-571`、`:598-622`、`:624-670`、`:672-745`；应用壳调用 `src/server/app_shell.rs:291-366`（`topbar_html` 在 `:324-329`） |
| `src/server/page/chrome.rs` | `root_attrs` 下发 `data-root-name/prefix/home/multi/nav-api`；`shell_chrome_json` 下发客户端 chrome 契约 | 前端从 `body.dataset.rootPrefix`/`rootName` 推导端点和范围（Issue 指定）；若要服务端单一来源也可在此加 `data-search-api`（见 §6 观察） | `src/server/page/chrome.rs:52-77`、`:99-110`、`:150-196`；`src/server/page.rs:727-745`；`app_shell.rs:340-363` |
| `src/server/app_shell.rs` | `maybe_shell_response`：仅真实浏览器导航且无 `__mirador`/`download`/`prepare`/`token` 时返回快速壳 | `/_search?__mirador=search` 命中的是独立 axum route，不会进入 shell；无 marker 回退 `handle` 时仍按现有壳/错误页规则（无需改） | `src/server/app_shell.rs:371-407`（`:394-400` 排除内部 query） |
| `src/server/state.rs` / `AppState` | 请求作用域根、`verbose`、`max_preview`、`limits`；`primary_root()` 仅兼容旧代码 | **不要**用 `primary_root()`；搜索必须用 `RequestRoot`；常量内部固定，不进 AppState/设置/CLI | `src/server.rs:137-160`、`:188-192`；`src/server/state.rs` 无新状态 |

#### 文件分类 / 编码 / 遍历复用（避免重复后缀表）

- `src/file_types.rs` 是唯一文件类型与扩展分类登记表：`class_for_name` 返回 `Markdown/Html/Xhtml/Image/Video/Audio/Pdf/Text/Binary`（`src/file_types.rs:88-153`），`is_text_ext`/`is_text_name`（`:74-86`）。搜索的“文本候选/媒体/归档跳过”与 `href` 是否带 `?raw=1` 均应基于该分类，不再写扩展名集合。
- `src/server/mime.rs::classify`（`src/server/mime.rs:13-107`）是异步 tokio 读取并组合登记表 + UTF-32 BOM 预检 + 归档检测 + 512B 嗅探 + `mime_guess` 的现有入口；其中 `sniff_text`（`:119-131`）的规则（UTF-32 BOM→非文本；UTF-16 BOM→文本；含 NUL→非文本）与 Issue 的“未知扩展名 512B 嗅探”一致，但为异步/私有。建议抽取**同步、基于字节前缀的窄 helper**（如 `sniff_text_prefix(&[u8]) -> bool`）放在 `mime.rs` 或 `file_types.rs`，让 `classify` 与搜索扫描共用，避免两份嗅探规则漂移；`archive::ArchiveKind::detect` 已是同步（`src/archive.rs:51-61`），先判归档再按分类，保持与 `classify` 相同优先级（`mime.rs:69-102`）。
- 编码复用 `encoding::{detect, decode, is_unsupported_utf32, has_utf16_bom}`（`src/encoding.rs:64-129`）：BOM → 无 BOM UTF-16 启发 → UTF-8 → chardetng；`decode(bytes, true)` 返回 `None` 仅 UTF-32 BOM（`detected`/`had_errors` 可观测，见未决问题）。
- 遍历复用 `walkdir`（现有用法 `src/server/dirzip.rs:249-277`）：`WalkDir::new(root).follow_links(false)`，`file_type().is_symlink()` 跳过，仅 `is_file()` 处理；`filter_entry` 对目录按名称跳过隐藏目录（`.` 前缀）与 `node_modules/target/dist/build/__pycache__/venv`；隐藏文件不跳过；WalkDir 错误（不可读/目录项错误）跳过继续；每文件读取用 `metadata` 先判 >2 MiB 再 `take(2 MiB)` 读取，避免 TOCTOU 超读。
- 行分割与片段：与源码页一致按 `\n` 分割（`src/server/source.rs:37-46`；Markdown 行数/物理行号同一 `split('\n')` 约定见 `src/server/content.rs:76` 与 `md_06` fixture），行号 1 起始；展示去除行尾 `\r`；片段在服务器生成纯文本（无 HTML），前端用文本节点 + `<mark>`。
- 链接生成：`UrlSpace::page(rel)` 已是根前缀 + 逐段编码（`src/server/url.rs:48-60,142-150`）；HTML/XHTML 判定来自 `FileClass::Html|Xhtml`；Markdown/文本/源码行链接沿用 `#L<n>`（源码页 `src/server/source.rs:44` `id="L{n}"`；Markdown 行定位 `web/src/islands/linetarget.ts:86-134`；源码高亮/原生锚点 `web/src/islands/source-highlight.ts:101-137,501-567`）。返回前对每个 `href` 做根内校验（`rel` 不含 `..`/反斜杠、`urls.page(rel)` 以当前根前缀开头）；扫描本身只产出真实根内相对路径，归档内部/链接目标不会出现。

#### 日志脱敏（`--verbose`）

- 现访问日志中间件只对 raw query 中名字为 `token`/`access` 的值替换为 `***`，其余原样打印（`src/server.rs:277-339`，`loggable_uri` 在 `:314-339`）。需要把 `q` 加入脱敏（且搜索 handler 自身不得打印查询词/文件内容/错误文本）；`verbose` 开关在 `AppState`（`:150,194`），不需要新增设置。
- **安全细节**：`loggable_uri` 按**原始（未百分号解码）参数名**匹配。若只加 `name.eq_ignore_ascii_case("q")`，`?%71=secret` 这种编码参数名仍可能泄漏查询词；建议对参数名做一次百分号解码后再匹配（`q`/`token`/`access`），或对 `/_search` 直接整段隐藏 query。另注意 `q` 以 GET 查询出现在浏览器历史中不可避免，Issue 接受此边界。
- 可测性：`--verbose` 真实进程日志捕获模式已有先例（归档密码测试 `tests/integration/archives/_browse-05.mjs:25-26,351-354`，`withServer({ extraArgs: ['--verbose'] })` + `server.logs()`）；BRW-10 集成应断言日志含 `GET /_search?__mirador=search&q=***`（或至少不含查询词），并覆盖中文/编码值与 `%71` 变体。

### 1.2 前端：模块、文件、关键符号（含证据）

| 位置 | 现有模式 | 需要的改动 | 证据 |
|---|---|---|---|
| 顶栏按钮（服务端） | `topbar_html` 两条渲染路径共用（直出页 `html_page`、应用壳首屏 `shell_response`），当前 `.topbar-actions` 为 `appearance` + 可选 `instance_info` | 在 `topbar_html` 中 `root.is_some()` 分支渲染搜索按钮（外观之前）；根选择页无顶栏；设置页/根选择页走 `bootStandalone` 不挂载服务；无根站点错误页有顶栏但 `root=None`，不渲染按钮 | `src/server/page.rs:624-670`；`:672-745`；`src/server/app_shell.rs:291-366`；`web/src/app.ts:69-78`；直出/壳顶栏一致性已有断言 `tests/unit/ui/interaction/ui_12_shell_contract.rs:334,360,395` |
| 文档级全局服务（新） | 媒体查看器 `mountMediaViewer()`：幂等、`.media-viewer-host` 单例、文档生命周期、跨 SPA 路由保持、不是页面岛、settings/roots 不挂载 | 新增 `mountGlobalSearch()`（建议放 `web/src/global-search.ts` 或 `web/src/search/`，**不要**用旧 `web/src/islands/search.ts` 路径/岛名）；在 `app.ts` 主站启动阶段、`mountMediaViewer()` 附近挂载一次；服务自己建 host/overlay（建议全客户端渲染，勿在服务端 HTML 内联搜索浮层模板，避免触发旧负向文案断言）；读取当前 `body.dataset.rootPrefix`/`rootName`（打开时读，SPA 换页会更新） | `web/src/islands/media.tsx:432-456`；`web/src/app.ts:58-89`（`:79-83` 媒体/标题 tooltip 挂载）；`web/src/shell/app-shell.ts:184-189`（更新 root 数据）；`MED-02.md:12,76`；`UI-12.md:29` |
| 弹层生命周期 | `ui/modal.ts::openModal`（`modal: true` 层、Tab trap、Esc/外点关闭、初始/归还焦点）；`ui/layers.ts` 共享 dismiss 栈；导出确认/目录排序面板为现有 `openModal` 调用方 | 搜索浮层复用 `openModal` + `layers`；需扩展两点：① `ModalHandle.close()` 目前**总是** `restoreFocus(previousFocus)`（`web/src/ui/modal.ts:118-129`），导航点击/路由变化关闭时需显式跳过回焦（加可选参数/策略，兼容现有调用方 `dirrows.ts:422-426`、`export/confirm.ts:315`）；② `layers.ts` 的 `layers` 数组私有（`:30-37`），快捷打开需判断“是否有打开的模态/弹层”，建议导出 `hasOpenLayer()`/`hasModalLayer()`；另需原生 `<dialog open>` 检测（媒体/归档/格式失败/设置确认均用原生 dialog，不走 layers） | `web/src/ui/modal.ts:79-129`（`:103` 设 `aria-modal` 后关闭不移除，不能单靠 `[aria-modal]` 判断打开）；`web/src/ui/layers.ts:30-37,69-90,93-115`；`web/src/islands/media.tsx:371-375`；`web/src/islands/media-hooks.ts:291-295`；`web/src/islands/archive.ts:83-86`；`web/src/islands/source.ts:411` |
| 快捷键与互斥 | 无现有 `Ctrl/Cmd+K` 处理；`layers.ts` 捕获阶段监听 Esc；现有 `/` 已被移除（无监听）；appearance/nav/more/TOC/export/help 经 layers 互斥 | 文档 `keydown`（建议 capture 或 bubble 但先判 guard）：仅 `k` + 平台主修饰键、无 Alt/Shift、非 IME（`event.isComposing`/229）、焦点不在输入控件/contenteditable、无打开 layer 且无原生 dialog 打开时触发并 `preventDefault`；点击顶栏按钮时利用 layers 现有外点捕获规则自动关掉导航/外观/更多；Ctrl/Cmd+K 不叠加开在其它浮层上 | `web/src/ui/layers.ts:55-90`（Esc/外点）；`web/src/ui/modal.ts:49-77`（Tab trap）；`web/src/shell/title-tooltip.ts:48`（keydown 绑定示例）；`_shell-04.mjs:249-251`、`_interaction-09.mjs:60-63`（`/` 仍不得打开搜索） |
| 路由/行定位 | 客户端路由拦截同源链接（`resolveAnchorIntent`）；同页 hash 被排除并走原生 `hashchange`；`applyPage` 先更新 URL 再挂载岛并发 `ROUTE_CHANGE_EVENT` | 结果行是真实 `<a href>`（服务端生成）；浮层内点击结果先关闭浮层且**不要** `preventDefault`/`stopPropagation`，让 app-shell 路由拦截；同页 `#L` 由浏览器 hashchange + `linetarget` 处理；关闭时跳过回焦；监听 `ROUTE_CHANGE_EVENT`（用常量）关闭浮层（如前进/后退）；不新增 loading 场景，链接不标 `download`/`data-no-loading`/`data-zip`，可按现有场景约定处理 | `web/src/shell/app-shell.ts:144-222`（`:211-221` 事件）、`:330-400`（`:395-398` 文档/文件原生跳转）、`:402-419`（点击路由）；`web/src/ui/navigation-intent.ts:68-90`（同页 hash 排除）、`:121-140`；`web/src/islands/island-events.ts:16`；`linetarget.ts:86-134` |
| 请求与状态 | 现有 fetch/abort 模式（app-shell `fetchPage` 有 AbortController；导出/导航有 loading） | 服务内 `fetch` GET `${rootPrefix}_search?__mirador=search&q=...`；`AbortController` 中止旧请求 + 递增序号丢弃过期响应；300ms 防抖；响应 JSON 校验后渲染；加载/空/无结果/部分/失败五态；失败保留查询+范围并可重试；输入不触发全站 loading（不调用 `showLoading`） | `web/src/shell/app-shell.ts:298-364`；`web/src/ui/loading.ts`；旧 loading 场景清单保持 5 个 `web/src/ui/loading-scenes.ts:15-23`；`UI-07.md:12-16,38` |
| 渲染安全 | 现有代码普遍用 `textContent`/DOM 构造；本服务要求所有文件来源文本用文本节点，高亮切分后插 `<mark>`，绝不 `innerHTML` | 路径、片段、行号均 `createTextNode`；高亮按同一 literal 规则切分，不改大小写；`aria-live="polite"` 摘要；combobox/listbox + `aria-activedescendant`；关闭/重试按钮由客户端创建 | Issue 技术方案；`docs/features/ui/interaction/UI-09.md:14-16` |
| 样式 | `app.ts` 依次导入 15 份样式，`roots.css` 必须最后；`m3-components.css` 877 行、`shell.css` 762 行已接近/偏大，Issue 要求独立 `search.css` | 新增 `web/src/styles/search.css`（建议在 `archive.css` 之后、`roots.css` 之前导入，保持 `roots.css` 最后且 `settings.css` 在后关系不变）；只用 M3 token/六色板/深色；`<=900px` 全屏 sheet（沿用 900 断点，不新增断点）；`100vh`→`100dvh` 回退；`color-mix` 仅 `@supports`；`prefers-reduced-motion`；`@media print` 隐藏浮层（建议放本文件，避免改被 UI-03 精确断言的全局隐藏选择器串） | `web/src/app.ts:1-17`；`tests/check-source-contracts.mjs:147-179`；`tests/check-css-baseline.mjs:574`（594/594 已满）；`web/src/styles/m3-components.css:840`、`web/src/styles/m3.css:596-599`；`tests/unit/ui/shell/ui_03_scroll.rs:97-106`；`UI-02.md:12-21`；`UI-09.md:26`；`DLV-03.md:12-18` |
| 图标 | 服务端 `icon("search")` 已存在且 `search` 图标在 UI 字体子集/CSS 选择器中；Preact `icons.tsx` 有 `x`→`close`、`file`→`draft`、但**无 `search`** | 顶栏按钮直接 `icon("search")`；若浮层用 Preact `Icon`，仅在 `web/src/icons.tsx` 补 `search` 映射（ligature `search`），**不要**重建字体子集；现有 `assets/fonts/material-symbols-rounded-ui.woff2` 64 图标/56,532 字节断言保持 | `src/server/page_icon.rs:5-14,39-41`；`web/src/icons.tsx:3-46`；`web/src/styles/m3.css:38-56`；`tools/build-assets/subset-material-symbols.py:27-46`；`tests/unit/ui/interaction/ui_10_assets.rs:195-211`；`UI-10.md:14` |
| 无障碍/文案 | 顶栏按钮有 `aria-label` + `data-tip`；Tab 顺序/焦点环在 UI-09 固定；文案清单先审后写 | 搜索按钮 `aria-label="搜索"`、桌面 tooltip 由服务按平台补齐（`搜索（⌘K）`/`搜索（Ctrl K）`；服务端初始文案需与 UI-01/UI-11 规范统一）；浮层标题/关闭/输入/范围/空/加载/摘要/徽标/无结果/部分/失败/键盘提示/结果链接名按 Issue 草案先提交文案清单；`aria-keyshortcuts` 可按需补 | `src/server/page.rs:624-670`；`UI-09.md:14-16,32-37`；`UI-11.md:19,30,38,61`；`tests/integration/ui/_interaction-09.mjs:16-20,31-35` |

### 1.3 应复用而非重复实现的现有模式（清单）

1. **根作用域与 URL**：`RequestRoot`/`UrlSpace`（含 `page`/`page_query`/`mount_prefix`/`root_home`/`is_multi`）；禁止手拼根前缀或二次编码；新增 `UrlSpace::search_api()` 与 `nav_api`/`archive_api` 并列（`url.rs:197-213`）。
2. **内部端点协议**：`internal_marker` + `resolve_route` + `RouteTarget::Root` + 多根作用域判定 + 不匹配 `handle` 回退（`nav.rs:317-333`）；路由只注册在 `server.rs`，不放 `file_service.rs`。
3. **阻塞池**：`tokio::task::spawn_blocking` + JoinError 处理（`nav.rs:351-393`、`export_route.rs:70`、`dirzip.rs:52`）；闭包只捕获 `PathBuf`、`UrlSpace`、`String` 等 `'static` 值，不捕获 `&AppState`。
4. **响应构造**：`http::json_response`（`http.rs:60-72`）保证 `application/json; charset=utf-8`、`no-store`、`nosniff`、`Content-Length`；不要用 `nav` 的裸 axum `Json`（缺 `nosniff`，`SEC-07.md:28,67`）。
5. **文件分类/编码/嗅探**：`file_types::class_for_name`/`FileClass`、`encoding` 模块、`ArchiveKind::detect`、抽出的同步前缀嗅探；不新增第二套扩展名表（`SRC-01` 契约 `check-source-contracts.mjs:262-280`）。
6. **顶栏**：只改 `page.rs::topbar_html`，直出页与应用壳自动共用；不改两处模板（`ui_12_shell_contract.rs:334,360,395` 已断言直出/壳顶栏完全相同）。
7. **文档级服务**：照 `mountMediaViewer` 的幂等 host/文档生命周期/非岛挂载（`media.tsx:432-456`、`app.ts:79-83`）；不要加进 `islands.ts`、`page_islands`、`data-islands`（`ui_10_assets.rs:340-366`、`ui_12` 契约 `:590-616` 锁 18 岛/3 单例）。
8. **弹层/焦点**：`openModal`/`layers`（`modal.ts:79-129`、`layers.ts:30-115`）；扩展 `close` 的跳过回焦选项与 `hasOpenLayer` 查询，不新建第二套模态栈；原生 dialog 仅用于检测互斥。
9. **路由事件/行定位**：`ROUTE_CHANGE_EVENT`（`island-events.ts:16`）、`resolveAnchorIntent` 路由拦截、`linetarget`/`source` 的 `#L` 行为；不修改目的地高亮逻辑。
10. **loading**：沿用现有 `loading.ts` 与 5 场景，不新增 `search` 场景（`loading-scenes.ts:15-23`、`UI-07.md:38`）。
11. **测试设施**：`withServer`/`withPage`、真实 release 二进制+Chrome、临时目录动态生成（5000 文件/2MiB/符号链接/归档/GBK/UTF-16）、`--verbose` 日志捕获、perf 脚本风格（`tests/perf-source.mjs`）、功能树门禁。

## 2. 跨切面约束与不变量

| 约束 | 对搜索的约束点 | 证据 |
|---|---|---|
| 单文件/离线/零外部请求 | 搜索服务/样式随 `app.js`/`app.css` 嵌入；不新增外部请求/字体/CDN/worker；`fetch` 仅同源 `/_search`；`app.css`/`app.js` 版本哈希随内容变化但资产清单文件数不变 | `docs/architecture.md:7-9`；`UI-10.md:14-16,37`；`src/server.rs:345-357`（CSP `connect-src 'self'`） |
| CSP/nonce | 不改 CSP；客户端服务不注入内联脚本；页面仍只有 `app.js` 带 nonce 与主题启动脚本；JSON 响应无 CSP | `SEC-03.md:15-22`；`src/server.rs:345-357`；`tests/unit/security/boundary/sec_03_csp_nonce_and_headers.rs` |
| 同源只读边界 | 搜索仅读当前根；不跟随链接、不读归档内部、不越界；根 canonical + `WalkDir` 不 follow links + 只处理普通文件；不可读跳过；不返回绝对路径/错误文本 | Issue 范围与过滤；`SEC-04.md:23`；`SEC-10.md:12-24`；`src/archive.rs` 边界说明 `docs/architecture.md:30` |
| 内部 URL 标记/真实文件优先 | `/_search` 只有 `__mirador=search` 才进入搜索；无/错标记按真实 `_search` 文件/目录或 404；普通路径上的 `__mirador=search` 被忽略；`/search` 仍为普通路径；`_search` 加入根保留名 | `SEC-05.md:12-24,41-42,64-66`；`SEC-10.md:12,16,40,50,54-55`；`src/server/nav.rs:317-333`；`src/server.rs:254-273` |
| 文件类型登记表 | 搜索候选过滤/href 判定必须委托 `file_types`，不得新写后缀表；媒体/PDF/归档跳过内容；未知扩展名 512B 嗅探与 `mime.rs:119-131` 一致 | `AGENTS.md` 跨切面硬约束；`SRC-01` 契约 `check-source-contracts.mjs:262-280`；`src/file_types.rs:88-153`；`src/server/mime.rs:13-131` |
| Chromium 111 / M3 / 六色板 / 深色 / 打印 | `search.css` 只用 token，深色由 `palettes-dark.css`/`tokens.css` 提供；`color-mix` 必须 `@supports` 且有静态回退；`dvh` 前保留 `vh`；`@media print` 隐藏浮层；`prefers-reduced-motion` 去掉动画；`<=900px` 全屏 sheet 不引入新断点（现有 720/900/1100/1280）；仅 `@media (hover: hover)` 中做 hover 增强 | `DLV-03.md:12-18`；`UI-02.md:12-21,29`；`UI-04.md:19,34-35`；`UI-09.md:26`；`check-css-baseline.mjs:20-31,140-340,574`；`web/src/styles/m3-components.css:767-769` |
| 样式/脚本基线 | `app.ts` 必须导入所有 `web/src/styles/*.css`，导入顺序被精确断言（15→16 份），`roots.css` 最后且晚于 `settings.css`；跨层覆盖预算 594 **已用满**，新增样式不得对既有同选择器/上下文/属性追加覆盖（新增选择器或只在新文件内定义）；若必须覆盖需先删除旧规则/显式调整预算并说明；`check-js-baseline` 禁止超出 Chromium 111 的 API（如 `AbortSignal.any`、`Promise.withResolvers` 等，搜索实现注意勿用） | `check-source-contracts.mjs:147-179`；`check-css-baseline.mjs:144-163,354-397,574-581`；`check-js-baseline.mjs:20-51`；`tests/unit/ui/shell/ui_03_scroll.rs:97-106` |
| 代码规模 | 生产文件 ≤1000 行、函数 ≤150 行（`src/**/*.rs`、`web/src/**/*.{ts,tsx,css}`）；测试文件 ≤1500 行；当前 `tests/code-size-baseline.json` 为空（超限 0），只许收紧；`search.rs`/`search.ts`/`search.css` 都要提前拆分 | `tests/check-code-standards.mjs:29-31,561,577`；`tests/code-size-baseline.json`；`AGENTS.md` 跨切面硬约束 |
| 无新依赖/设置/持久化 | 不新增 Cargo/npm 依赖、不写 `settings.toml`/CLI/插件、不落盘/不建索引/不缓存结果、`localStorage` 不写、查询不持久化；`--verbose` 不打印 `q`（含编码参数名） | `Cargo.toml:14-46`（现有 `walkdir`/`encoding_rs`/`serde_json` 已足够）；Issue 范围与不做；`src/server.rs:314-339` |
| 测试与门禁 | 新功能点固定四产物；分支矩阵 4 列/自动化词表；`check-feature-map` 校验 unit mod/integration/browser/契约组；改动测试/文档后同步全量总数到 CHANGELOG/AGENTS/报告/证据；docs 链接计数；UI 改动先原型+文案清单审核 | `AGENTS.md` 工作流程与功能树；`tests/README.md:99-129,138-148`；`DLV-04.md`/`DLV-05.md` |

### 2.1 搜索预算常量与停止条件（实现/测试不变量）

- 固定常量初值：查询最大 100 字符、单文件内容读取上限 2 MiB、最多检查 5,000 文件、时间预算 3,000 ms、最多 50 文件、每文件最多 3 行展示、客户端防抖 300 ms（Issue「预算与部分结果」）。**不暴露** CLI/设置/插件开关；常量应进入 `tests/check-source-contracts.mjs` 的 `BRW-10` 组（或等价静态固定），因为集成会缩短定时器/使用小预算注入。
- 停止判定：遍历完成为 `complete`；遇到第 **51** 个命中文件→`results`；已检查第 5,000 个文件但遍历未结束→`files`；达到 3,000 ms→`time`；`partial = stop != "complete"`。**恰好** 50 个命中且遍历完成必须 `complete/partial=false`；同理恰好 5,000 文件且遍历完成不得误报 `files`。`scannedFiles` 语义、时间检查粒度与同时触发优先级需在 BRW-10 规范里钉死（见 §7 未决问题）。
- 排序：`items` 按 `pathMatch=true` 在前，组内按相对路径小写升序；同文件 `lines` 按物理行号升序；部分结果只保证已返回集合内排序。排序在服务端一次完成，前端按响应顺序渲染，不重复排序。
- 50/3/2MiB 约束保证响应体有界（约 50×(路径+3×~240 字符)）；扫描串行读取、不保留所有文件内容，内存有界。

## 3. 服务端实现要点与安全边界

1. **路由注册**：`server.rs::app` 增加 `.route("/_search", get(search))`；多根时增加 `.route("/{root}/_search", get(search))`（与 `_nav` 同构 `server.rs:256-267`）。用 `get` 时 axum 自动允许 HEAD，其它方法在 MethodRouter 层得到 405 `Allow: GET, HEAD`（与 `_nav` 现有行为一致，`SEC-08.md:14`）；无需在 handler 中为 POST 回退。**注意**：HEAD 自动进入 GET handler，必须显式判断 `Method::HEAD` 并在扫描前返回空 body（否则 HEAD 会扫描 3 秒）。
2. **marker/路由判定**：照 `nav.rs:324-333`：`resolve_route(&state.roots, uri.path())`；要求 `internal_marker(&query) == Some("search")` 且 `RouteTarget::Root { root, rel, .. }` 满足 `rel == "_search"` 且根作用域匹配（单根 `/_search`、多根 `/<root>/_search`）；不匹配时把 method/uri/headers/query 交给 `handle`（真实文件/目录/普通 404 优先）。多根 origin `/_search?__mirador=search` 因 `UnknownRoot` 不匹配，走回退得到 404（是否 JSON/HTML 见未决问题）。带尾斜杠 `/_search/` 不匹配 route（axum 不做尾斜杠重定向），按普通目录/404 处理，与 `_nav/` 规则一致。
3. **参数校验**：只读 `q`；`trim()` 后空或 `>100` 字符返回 400 JSON `{error:...}`；成功/错误都带 `Content-Type`、`no-store`、`nosniff`。建议不要直接用 `Query<HashMap<String,String>>` 提取 `q` 后让 axum 拒绝格式错误的 query（默认 400 是纯文本，违反“错误响应为 JSON”）；可在 handler 内从 `uri.query()`/`Result<Query<...>, _>` 捕获并统一 JSON 化；同时定义重复 `q`、`+`/`%20`、非法百分号编码的行为。
4. **根/路径**：只取 `route.target.root()` 的 `RequestRoot`（禁止 `state.primary_root()`，`server.rs:188-192`）；`RootEntry.path` 启动时已 canonicalize（`roots.rs`/`docs/architecture.md:16`），WalkDir 不 follow links；只处理 `file_type().is_file()`；跳过隐藏目录与生成目录（任意深度），隐藏文件保留；归档文件本身可路径命中但内容不读；2 MiB 读取上限与 `max_preview` 无关；解码失败/UTF-32 BOM 仅保留路径命中；不可读/越界跳过继续。
5. **阻塞线程池**：`spawn_blocking` 内完成遍历/读取/解码/匹配/排序/JSON 值构造；限制单次 ≤3 s；JoinError 转 500 JSON；不捕获 `&AppState`；不感知客户端断连（Issue 已接受），注意多标签并发会同时占用 blocking 线程（默认池较大但搜索是最长 3 s 的任务，见 §6 风险）。
6. **href 与行链接**：所有 `href` 经 `UrlSpace` 生成；路径命中文件 `href = urls.page(rel)`；内容行按 `FileClass` 生成 `urls.page(rel)#L<n>` 或 `urls.page(rel)?raw=1#L<n>`；返回前校验每个 `href` 以当前根前缀开头且不指向归档内部/越界路径；不对结果中的路径/片段做 HTML 转义后拼接（JSON 返回纯文本，由前端文本节点渲染）。
7. **日志/响应头**：`json_response` 满足 Issue 要求的三项头；`--verbose` 脱敏 `q`（含编码参数名）；错误响应不含底层 io 错误文本/绝对路径/查询词。

## 4. 旧搜索移除后的负向契约（同步清单）

### 4.1 必须保留为负向（继续禁止，不与新功能冲突）

- `/search` 继续是普通文件路径：无真实 `search` 时 404、真实 `search` 文件优先、`__mirador=search`/`q` 被忽略、POST 走 fallback 405 HTML 错误页。测试：`tests/unit/security/boundary/sec_05_internal_markers_and_real_files.rs:52-64,180,233-249`；`tests/integration/security/boundary.mjs:332-349,405,461-481,551`；`tests/unit/security/http/sec_08_methods_errors_cache_and_compression.rs:33,75-92,205`；`tests/integration/security/_http-08.mjs:39-52,112`；`tests/integration/browse/_directory-06.mjs:24,78,228-234`；`tests/unit/browse/directory/brw_06_routes_mime_downloads.rs:175,618-632`；`tests/unit/browse/nav/brw_07_nav_payload_security.rs:624`；`tests/integration/browse/_nav-07.mjs:228`。
- 旧页面/旧控件/旧 bundle token 不得复活：`search-page-form`、`search-head`、`result-group`、`search-more`、`search-wrap`、`search-pop`、`search-open`、`search-input`、`search-form`、`search-submit`、`data-search-state`、`data-loading-scene="search"`、`search` 岛、`search` 类目、`SCH-*`。测试：`tests/unit/ui/interaction/ui_07_loading.rs:52,81-90`；`tests/unit/ui/interaction/ui_10_assets.rs:360-366`；`tests/unit/ui/interaction/ui_11_copy.rs:256-285`；`tests/unit/ui/shell/ui_03_scroll.rs:105,109-128,184-189`；`tests/integration/ui/_interaction-06.mjs:405-406`；`tests/integration/ui/_interaction-07.mjs:164-167`；`tests/integration/ui/_interaction-11.mjs:56-58`；`tests/integration/ui/_shell-01.mjs:416-433`；`tests/integration/ui/_shell-05.mjs:477-478`；`tests/unit/ui/shell/ui_05_toc.rs:112-116`；`tests/unit/ui/shell/ui_01_page_shell.rs:278-287,579-588`；`tests/integration/security/boundary.mjs:332-349`。
- 旧 CLI/设置/插件/搜索结果分页/继续搜索不得恢复：`--search-*`/`--no-search` 被 clap 拒绝；`no_search`/5 个 `search_*` 设置字段不渲染/不写回；`core-search`/`ext-search-content`/`ServiceKind::ContentSearch`/`core.search`/`search.content` 不存在；旧设置键忽略并丢弃。测试：`tests/unit/runtime/cli/run_01_cli_topology.rs:152-153,203-208,512-519,615-622,664-669`；`tests/integration/runtime/_cli-run01.mjs:105-110,136-138,189-196,241-242,375-377`；`tests/unit/runtime/cli/run_02_run_unit_config.rs:223-241`；`tests/integration/runtime/_cli-run02.mjs:182-183`；`tests/unit/runtime/cli/run_04_from_copy.rs:144-149`；`tests/integration/runtime/_cli-run04.mjs:75-76`；`tests/unit/runtime/cli/run_11_multi_root_cli.rs:1223,1256`；`tests/integration/runtime/_cli-run11.mjs:782,826`；`tests/unit/settings/config/set_01_settings_priority_tolerance_and_atomic_save.rs:259-294`；`tests/integration/settings/config.mjs:298-331`；`tests/unit/settings/page/set05.rs:132-137,253-266`；`tests/unit/settings/page/set07.rs:59-90`；`tests/unit/settings/page/set09.rs:184-197`；`tests/integration/settings/_page-set05.mjs:38,107-114,179,189`；`tests/integration/settings/_page-set07.mjs:206,345,358-376`；`tests/integration/settings/_page-set09.mjs:130,144`。
- 旧 `tests/**/search` 结构不得恢复：`tests/unit_search.rs`、`tests/unit/search/`、`tests/integration/search/`、`tests/fixtures/search/`、`docs/features/search/`；`search` 大类与 `SCH-*` 必须保持删除：`tests/unit/delivery/quality.rs:117-141,173-182`。新产物只能放 `browse/search` 下（`tests/unit/browse/search.rs`、`tests/integration/browse/search.mjs`、`tests/fixtures/browse/search/BRW-10`、`docs/features/browse/search/BRW-10.md`），与旧路径不冲突。

### 4.2 必须同步修改的旧“无搜索入口”断言（逐文件）

原则：**保留旧 id/class/文案结构 token 的禁用**（新实现使用全新 id/class，如 `global-search-*`/`search-toggle` 等），同时把“顶栏无任何搜索入口”改成“顶栏有新的搜索按钮，且不含旧控件/旧表单/旧结果页”；不要把断言整段删除。

| 文件:行 | 现有断言 | 需要的处置 |
|---|---|---|
| `tests/unit/ui/shell/ui_01_page_shell.rs:335-343` | 顶栏无 `search-wrap`/`search-open`/`search-pop`；`actions.starts_with("<div class=\"appearance-wrap\">")`；外观为首个 action | 保留旧 token 禁用；改为断言搜索按钮在新 id+`aria-label="搜索"`+`data-icon="search"` 且位于 `appearance-wrap` 之前；`appearance` 不再是首个 action（更新 `:340-343`） |
| `tests/unit/ui/shell/ui_01_page_shell.rs:438-445` | 无根站点错误页无 `nav-toggle`/`nav-panel`、岛清单 `appearance totop scrollbar` | 追加无搜索按钮（`root=None` 不渲染）；无根错误页仍无导航/搜索入口 |
| `tests/unit/ui/shell/ui_01_page_shell.rs:525-525` | 文档页 body 不含 `search-open` | 保留（新 id 避开 `search-open`）；可追加文档页含新搜索按钮、`find-open`/`find-panel` 仍在 |
| `tests/unit/ui/shell/ui_01_page_shell.rs:579-588` | `/search?...` 404 无 `search-head`/`search-page-form` | 保留；根内 404 顶栏现在应含新搜索按钮（可追加正向断言） |
| `tests/unit/ui/shell/ui_02_responsive.rs:196` | `!body.contains("search-open") && !body.contains("search-pop")` | 保留旧 token 禁用（新 id/class 避免）；补充 320/390/900 下新按钮在顶栏内、无横向溢出、点击可用 |
| `tests/unit/ui/shell/ui_03_scroll.rs:105,109-128` | CSS 不含 `.search-pop`；`APP_JS` 不含一组旧 token | 保留 `.search-pop` 与旧结构 token 禁用；**必须从 `gone` 列表移除 `正在搜索` 与 `搜索文件名和内容`**（新设计加载/占位文案包含它们；如保留 `全局搜索` 需确认新设计不使用该词）。可新增新结构 token 正向断言，但避免把私有实现字符串写成契约 |
| `tests/unit/ui/shell/ui_03_scroll.rs:272,279` | 轻量源码/小源码不含 `find-open`/`search-open` | 保留 `find-open` 缺失（轻量无页内查找）；新顶栏搜索按钮应为独立 id 并存在于轻量源码页（如按验收“源码页顶栏有搜索按钮”），断言按新 id 更新 |
| `tests/unit/ui/interaction/ui_06_nav_layer.rs:126-136` | 文档页无 `search-open`/`search-pop`/`search-form`；`find-open`/`find-panel` 保留 | 保留旧 token 禁用；补充文档页顶栏新搜索按钮 |
| `tests/unit/ui/interaction/ui_07_loading.rs:52,81-90` | 文档页无 `search-form`/`search-open`；`/search` 404 无搜索页标记与 `data-loading-scene="search"` | 保留旧结构/旧场景禁用；新增断言：不新增 search loading 场景（5 场景不变） |
| `tests/unit/ui/interaction/ui_09_a11y.rs:91-116` | 顶栏无 `search-open/search-input/search-pop/search-form/aria-label=全局搜索`；`find-open`/`find-panel` 保留 | 保留旧 token 禁用；新按钮 `aria-label="搜索"` 不在禁用列表，需**新增**搜索按钮可访问名、`:focus-visible`、Tab 停靠点断言 |
| `tests/unit/ui/interaction/ui_10_assets.rs:340-366` | 岛清单不含 `search`；18 岛/3 单例（`ui_12_shell_contract.rs:590-616`） | 保持：搜索服务不是岛；不新增 `data-islands` 项 |
| `tests/unit/ui/interaction/ui_11_copy.rs:256-285` | `/search` 404 页面不含 `搜索文件名和内容`、`search-open` 等旧文案 | 若搜索浮层**全客户端渲染**、服务端 HTML 只多按钮，则保持通过；若把浮层/占位文案内联进服务端 HTML 会失败（建议不要内联）；文案契约需在 UI-11 更新新增文案并保持 `/search` 404 无旧搜索页 |
| `tests/unit/ui/shell/ui_05_toc.rs:112-116` | `/search?...` 为 other 页、不挂 TOC | 保持；不受影响 |
| `tests/integration/ui/_shell-01.mjs:112-114,125-138` | 采集/断言 `search-open/search-pop/search-form` 均不存在 | 更新为采集新按钮并断言 `.topbar-actions` 顺序为 搜索→外观→运行信息；旧 id 仍不存在；`topbar.children` 仍为 4 项（新按钮在 actions 内） |
| `tests/integration/ui/_shell-01.mjs:351,357-369` | 文档头动作顺序含页内“搜索”；`head.searchEntry === false` | 保留页内动作/查找断言；把顶栏搜索断言改为新按钮存在且不是页内 `find-open` |
| `tests/integration/ui/_shell-01.mjs:416-433` | `/search?...` 404 无搜索 chrome、岛清单不含 media 等 | 更新：根内 404 顶栏出现新搜索按钮（旧 `.result-group/.search-head/.search-page-form/#search-open/#search-pop` 仍为 0） |
| `tests/integration/ui/_shell-02.mjs:282-315` | 390/320 顶栏所有 `.icon-btn` 在栏内且有序、无横滚 | 新按钮加入 `.topbar-actions` 后需复跑；确认 320 单根/多根（含 `roots-back` 最多 6 个 40px 按钮）仍在 288px 内容宽内，必要时在实现/测试中调整间距（但不得破坏既有断点断言） |
| `tests/integration/ui/_shell-03.mjs:140-153` | find 面板避让断言附带 `!searchEntry`（`#search-open`） | 保留旧 id 禁用；可追加新按钮不改变几何；`_shell-03.mjs:475` 轻量源码岛无 `search` 保持 |
| `tests/integration/ui/_shell-04.mjs:249-251` | `/` 仍不打开搜索、外观保持打开 | 保留（新快捷键是 Ctrl/Cmd+K）；追加：外观/导航等浮层打开时 Ctrl/Cmd+K 不叠加打开 |
| `tests/integration/ui/_interaction-06.mjs:405-406` | 无 `search-open/search-pop/search-input` | 保留旧 token 禁用；新按钮在顶栏可见 |
| `tests/integration/ui/_interaction-07.mjs:164-167` | 无 `search-open`/`search-pop`/`search-form`/`.search-more` | 保留旧 token 禁用 |
| `tests/integration/ui/_interaction-09.mjs:16-20,31-35,60-63` | Tab 顺序前 4 个为 brand/nav/appearance/instance；`find-open` 为第 6 个；旧搜索控件无 a11y 标记；`/` 不打开搜索 | **必须更新 Tab 顺序**：加入搜索按钮（位于外观前），后续停靠点整体后移；`aria.absent` 改为旧 id 缺失 + 新按钮可访问名 `搜索`；`/` 断言保留，另加 Ctrl/Cmd+K 打开与 Esc 回焦 |
| `tests/integration/ui/_interaction-11.mjs:44,56-58,148` | 文档无旧顶栏搜索 id；`/search` 404 无旧文案；页面无旧 id | 保留旧 token/旧文案断言（客户端渲染前提下）；补充新搜索按钮/文案（按审核后的清单）；`:148` 保留旧 id 缺失 |
| `tests/integration/ui/_shell-13.mjs:55-56,170-171,244-245` | 根选择页无顶栏/搜索（`topbar`/`nav` 计数 0） | 保持：根选择页仍无顶栏与搜索按钮/服务；检查多根顶栏 5→6 按钮的移动端几何 |
| `tests/integration/ui/_preview-med02.mjs` 等媒体/导出测试 | 媒体查看器为顶层原生 dialog、`document.activeElement` 断言等 | 新增搜索服务不能抢占媒体快捷键/焦点；模拟媒体打开时 Ctrl/Cmd+K 不打开（见 MED-02/UI-09 交叉断言） |

### 4.3 `_search` 保留名与根校验同步点（具体文件:行）

- 源码/拷贝来源：`src/roots.rs:24`（`RESERVED_ROOT_NAMES` 4→5，含 `_search`）、`src/server/settings_help.rs:56`（帮助备注列 5 个保留名）、`web/src/roots-validation.ts:15-20`（客户端集合加 `_search`）。
- 静态契约：`tests/unit/ui/interaction/ui_12_shell_contract.rs:745-772` 的 `roots_validation_shares_client_module_and_matches_server` 精确断言 `RESERVED_ROOT_NAMES: [&str; 4] = ["_assets", "_format", "_nav", "_archive"]` 及客户端四条字符串 → 改为 5 项并列出 `_search`。
- 单元/集成：`tests/unit/security/boundary/sec_10_multi_root_boundary.rs:187`、`tests/unit/runtime/cli/run_11_multi_root_cli.rs:242,647`、`tests/unit/settings/page/set11.rs:392-408`、`tests/unit/settings/page/set09.rs:152`、`tests/integration/runtime/_cli-run11.mjs:563`、`tests/integration/settings/_page-set11.mjs:255`、`tests/integration/settings/_page-set09.mjs:153`，以及 `_boundary-10.mjs:258` 的 origin 端点 404 循环（可加 `/_search?__mirador=search`、`/unknown/_search?...`）。
- 规范：`SEC-10.md:12,40`（保留名列表与分支）、`SEC-05.md:12-24,41-42,64-66`（内部 URL 表格/真实文件优先/测试映射）、`SEC-08.md:14-18`（方法/HEAD/405/头）、`RUN-11.md:22,63`、`SET-11.md:48-49,104-105`、`SET-09.md` 帮助文案测试、`docs/README.md`/`README.md` 根名说明如列枚举则同步。

### 4.4 计数与文档同步点（必须一次推齐）

| 位置 | 现行值/断言 | 目标 |
|---|---|---|
| `tests/feature-taxonomy.json` | `browse` 2 子类 9 功能点；全局 13 类/21 子类/93 点 | `browse` 增加 `search` 子类（标题如「全局搜索」）与 `BRW-10`；全局 13 类/22 子类/94 点（`categories` 顺序跟随规范生成） |
| `tests/unit/delivery/quality.rs:170-172` | `categories.len()==13`、`subcategory_count==21`、`ids.len()==93` | 22、94（13 不变）；`:173-182` 的 `search` 大类/SCH-* 保持禁用 |
| `tests/integration/delivery/quality.mjs:44,98` | `feature map gate counts 93 features`、`run-feature discovers 93 features` | 94；`tests/integration/delivery/build.mjs:114` 仍 13 类不变 |
| `docs/features/README.md` | 生成文件（当前 93/21/13，browse 2/9） | 先改 `tests/feature-taxonomy.json`，运行 `node tests/check-feature-map.mjs --write` 重建（勿手改） |
| `docs/README.md:7`、`README.md:12`、`AGENTS.md:28` | 13 类/21 小类/93 点 | 13 类/22 小类/94 点；AGENTS:28 分支行/场景数以最新门禁输出更新 |
| `docs/features/delivery/quality/DLV-05.md:16,28,40`、`tests/README.md:147` | 93 点；perf-source；门禁列表 | 94 点；若新增 `tests/perf-search.mjs` 并在 run-all/CI 接线，则同步 DLV-05、tests/README、`tests/run-all.sh:72-73`、`.github/workflows/ci.yml:126-128`、`tests/unit/delivery/quality.rs:35,61,83,267-285`、`tests/integration/delivery/quality.mjs:102-107` |
| `docs/testing/README.md:13`、`tests/README.md:92` | 源码契约 67 项；CSS 导入顺序 15 份 | 若加 `BRW-10` 契约组与新样式表：更新 67→新数、15→16，并补文档描述；`AGENTS.md:58` 当前基线（Rust/断言/分支行/契约/文档链接/代码规模）按最终全量更新 |
| `docs/testing/reports/README.md`、`docs/testing/README.md`、`CHANGELOG.md` | 报告索引/未发布条目/当前总数 | 新增 `<date>-global-search.md` 报告与 `evidence/<date>/global-search/`；在 reports README 登记、testing README 加索引、CHANGELOG 写条目与最终总数；`docs/architecture.md` 更新搜索路由/模块/前端全局服务 |
| `tests/unit/delivery/quality.rs:117-141` | 旧测试资产删除列表 | 保持（新 `tests/unit/browse/search.rs` 不与旧路径冲突）；不要把新路径写进删除列表 |

## 5. BRW-10 四份产物与功能树改动点

### 5.1 功能树结构（`tests/feature-taxonomy.json`）

顶层 `categories[]`（12 类保持），`browse` 下现有 `directory`/`nav` 两个子类；新增第三子类：

```json
{
  "slug": "search",
  "title": "全局搜索",
  "features": [
    { "id": "BRW-10", "title": "全局搜索" }
  ]
}
```

- 放在 `browse` 类别内（Issue 指定），不要恢复 `search` 大类；`browse` 计数 2→3 子类、9→10 功能点；全站 21→22 子类、93→94 点。功能目录由 `node tests/check-feature-map.mjs --write` 重生成。
- `docs/features/README.md` 自动生成链接：规范 `browse/search/BRW-10.md`、夹具 `tests/fixtures/browse/search/BRW-10`、单元 `tests/unit_browse.rs`、集成 `tests/integration/browse/search.mjs`。

### 5.2 四份产物落位与内容边界

| 产物 | 路径 | 内容与约束 |
|---|---|---|
| 规范 | `docs/features/browse/search/BRW-10.md` | frontmatter：`id: BRW-10`、`fixture: tests/fixtures/browse/search/BRW-10`、`unit: tests/unit_browse.rs::search::brw_10_global_search`、`integration: tests/integration/browse/search.mjs`；必须含 `## 行为`、`## 分支矩阵`（4 列表头，≥2 数据行，自动化列受控词；建议 `单元`/`集成`/`浏览器`/`跨层契约脚本` 及必要 `HTTP`；跨功能引用写在括号内）、`## 验证映射`；建议加 `## 实现入口`/`## 已知边界`。覆盖：入口/快捷键/互斥、浮层/焦点/移动端/无障碍、匹配/排序/上限/停止原因/片段/href 行链接、范围/跳过/二进制/2MiB/编码、接口/方法/HEAD/错误/头/日志脱敏、多根端点/保留名、性能基准与旧负向契约；写清 `scannedFiles`、`stop` 优先级、`lineCount`/`lines`、path-only 展示等契约决定 |
| 夹具 | `tests/fixtures/browse/search/BRW-10/{README.md,root/}` | `root/` 直接可作 `--root` 启动：小型文档/源码/HTML/文本/隐藏文件（`.env`/`.gitignore`）/嵌套目录/中文名/可路径命中的归档文件等；**大目录（1000/5000 文件）、GBK/UTF-16/UTF-32、二进制、>2MiB、符号链接/FIFO/socket、zip 等按仓库规则在临时目录动态生成**，不提交 >1MB 数据；README 写明覆盖分支、动态生成内容、运行命令与规范链接。可复用 `tests/integration/browse/_helpers.mjs` 的 zip/目录工具（同目录 helper），但不得跨夹具引用 |
| 单元/契约 | `tests/unit_browse.rs` 增加 `#[path = "unit/browse/search.rs"] mod search;`；`tests/unit/browse/search.rs` 内 `mod brw_10_global_search { ... }` | 覆盖 Issue 单元测试清单：参数/长度/空/超长/非法 query、路径+内容匹配、大小写/空格、排序/分组/pathMatch、50 文件/3 行/lineCount、`complete/results/files/time` 与 `partial`、恰好 50/恰好 5000 边界、跳过隐藏目录/生成目录/隐藏文件/二进制/2MiB/归档/链接/特殊文件、GBK/UTF-16/UTF-32/解码失败、href 编码与 `#L`/`?raw=1#L`、标记/真实文件优先/真实目录/方法/HEAD/头/错误 JSON、多根端点/根保留名、日志脱敏（若 handler 可测）与扫描核心注入小预算。文件 ≤1500 行，超出拆 `_` 前缀 helper；不要为测试新增生产代码 |
| 集成 | `tests/integration/browse/search.mjs` 的 `features` 增加 `{ id:'BRW-10', title:'全局搜索', run }` | 真实二进制 + Chrome（该场景保持 `browser !== false`）：入口（根内文档/目录/源码/错误页有按钮；根选择/设置/无根错误页无）、点击/Ctrl/Cmd+K、互斥（媒体/其它模态/浮层/输入/IME）、打开聚焦/关闭回焦/结果导航不回焦、加载/空/结果/无结果/部分/失败/重试、300ms 防抖与旧请求中止/旧响应丢弃、文件头/行点击落点（Markdown/文本 `#L`、HTML `?raw=1#L`、源码 `#L`、同页 hash、客户端路由）、移动端 320/390 全屏与无横滚、六色板/深浅/减动效/打印隐藏、无外部请求/无持久化、页内查找/导航/目录行为不受影响、`/search` 仍普通路径、多根端点/保留名/真实文件优先、`--verbose` 日志不含 `q`；大目录/预算用例动态生成并按可观测轮询等待。可拆 `_search-10-http.mjs`/`_search-10-ui.mjs`（`_` helper 被 runner/feature-map 跳过）避免并行写冲突；跨层固定常量放 `tests/check-source-contracts.mjs` 的 `BRW-10` 组 |

### 5.3 不能恢复的旧结构（红线）

- 旧独立搜索页/路由：`docs/features/search/`、`tests/unit_search.rs`、`tests/unit/search/`、`tests/integration/search/`、`tests/fixtures/search/`、`SCH-01..05`、`search` 大类、`/search` 页面路由、无 JS 搜索页、`search` 岛、`search` loading 场景、`search-more`/继续搜索/游标分页、旧 5 个搜索限制、`--search-*`/`--no-search`、`no_search`/`search_*` 设置、`core-search`/`ext-search-content` 插件、旧 token（`search-open`/`search-pop`/`search-input`/`search-form`/`search-wrap`/`search-submit` 等）。
- 新功能点只能使用 `browse/search` 路径与 `BRW-10`；`search` 子类名不等于恢复 `search` 大类（`quality.rs` 的 `search category must stay removed` 仍应通过）。
- 旧 `web/src/islands/search.ts` 路径不要复用（避免“岛/旧实现回流”误读；参考媒体查看器虽在 `islands/media.tsx` 但它是文档级服务，仍建议新服务放独立模块路径并在架构文档说明）。

### 5.4 `tests/perf-search.mjs` 与性能记录

- 建议新增独立脚本 `tests/perf-search.mjs`（风格照 `tests/perf-source.mjs`：真实 release 二进制、临时目录生成 1,000/5,000 文件、大小/编码/二进制/超大/隐藏/生成目录/符号链接/归档，记录冷/暖扫描耗时、返回文件数、`stop`、`scannedFiles`、`tookMs`；用完 `rm` 临时目录；预算宽松上界，避免 CI 抖动误报）。
- 是否接入 `tests/run-all.sh`/CI 需先决策：Issue 要求“可重复基准，结果写入验收报告”，未明确要求成为门禁。若接入：同步 `tests/run-all.sh:72-73`、`.github/workflows/ci.yml:126-128`、`quality.rs:35,61,83,267-285`、`tests/integration/delivery/quality.mjs:102-107`、`DLV-05.md:12,28,40`、`tests/README.md:147`、`AGENTS.md:52,119`；若仅验收脚本，则在 DLV-05/报告说明并保留手动命令。无论哪种，报告记录本机冷/暖耗时与预算截断结果，并按实测调整常量（改常量须同步 BRW-10 规范 + 跨层契约 + 测试）。

## 6. 架构层面的观察（冗余/耦合/实现复杂化点）

1. **样式覆盖预算已满，是最硬的隐性约束**：`node tests/check-css-baseline.mjs` 当前输出 `17 stylesheets; 594 cross-layer overrides within budget 594`（`tests/check-css-baseline.mjs:574`）。`search.css` 若对 `.topbar`/`.icon-btn`/`.app` 等既有选择器写同属性覆盖，即使只多 1 条也会失败；应使用全新选择器类（如 `.global-search-*`）并复用现有 `.icon-btn` 视觉，或先清理旧重复规则再调整预算。另外 `check-source-contracts.mjs:159-170` 写死 15 份导入顺序、`tests/README.md:92` 与文档同步写 15 项——新增第 16 份必须全链路更新。
2. **打印隐藏选择器存在双份重复**：`web/src/styles/m3-components.css:840` 与 `web/src/styles/m3.css:596-599` 各维护一份几乎相同的 `@media print` 隐藏列表，且 `tests/unit/ui/shell/ui_03_scroll.rs:100-106` 精确字符串断言前者。若把搜索浮层加入这些既有列表会牵动精确断言；建议 `search.css` 自带 `@media print` 隐藏浮层，保持旧断言不变，并在 UI-09 规范/浏览器测试中新增搜索浮层打印断言。
3. **`modal.ts`/`layers.ts` 缺两个小能力，直接复用会卡住**：① `ModalHandle.close()` 无“跳过回焦”选项（`modal.ts:118-129`），而 Issue 明确要求结果导航关闭不回焦；② `layers` 私有且无“是否有打开层/模态层”查询（`layers.ts:30-37`），快捷键互斥需要它；原生 `<dialog>` 不注册 layer（`media.tsx:371-375`、`media-hooks.ts:291-295`、`archive.ts:83-86`、`source.ts:411`），需另查 `dialog[open]`。同时 `openModal` 只在打开时设 `aria-modal`、关闭不移除（`modal.ts:103`）且 `dirrows` 排序面板常驻 DOM，**不能**用 `[aria-modal="true"]` 粗判打开。建议对 `modal.ts`/`layers.ts` 做向后兼容的小扩展，避免在搜索服务里私造焦点圈定/层栈。
4. **`openModal` 的 Tab trap 与 combobox 语义有张力**：`modal.ts:49-77` 在捕获阶段接管所有 Tab 并在可聚焦元素间循环；Issue 要求“输入框保持焦点（↑↓/Enter）+ 结果区可 Tab 到达链接”。两者可共存（Tab 从输入框移到关闭/结果链接，循环不逃出），但 `aria-activedescendant` 的选中项与真实焦点移动需同步，且初始焦点/loading/无结果/失败态下可聚焦项会变化；集成测试需覆盖 Tab 循环和 Enter 打开（不能只测鼠标）。
5. **搜索端点 URL 的单一来源有轻微二义**：服务端已有 `UrlSpace::nav_api`/`archive_api`，而 Issue 要求前端从 `data-root-prefix` 推 `${rootPrefix}_search`。`data-nav-api` 是服务端下发、`app-shell.ts:239` 的 fallback 又推 `${rootPrefix}_nav`，已存在同类双轨。建议二选一并写进 BRW-10 规范：a) 沿用 Issue 的 `rootPrefix` 推导（不改 server/body）；或 b) 在 `page/chrome.rs::root_attrs` 加 `data-search-api`（与 `data-nav-api` 一致，由 `UrlSpace::search_api` 生成，前端从 dataset 读，单一来源更强）。若选 b，需同步 `root_attrs` 测试与 UI-12 chrome 契约；若选 a，搜索 URL 规则会在 Rust/TS 各一份，需测试覆盖多根中文根名与单根。
6. **Case-insensitive 匹配与高亮在 Rust/TS 双实现，存在漂移风险**：服务端负责匹配/片段/排序，前端负责 `<mark>` 高亮；Issue 要求前端按“同一字面量规则”。Rust `str::to_lowercase` 与 JS `String.prototype.toLowerCase` 对 `İ`/`ß` 等 Unicode 字符的长度/折叠行为不同；若片段按小写字符串的字节偏移回切原文，需维护映射。建议规范明确大小写规则（例如统一按 Unicode 小写化后的字符序列比较，或明确 ASCII-only 折叠），并在 BRW-10 单元 + Node 纯函数/浏览器测试放固定向量（Latin/中文/土耳其 İ/emoji/空格），避免两份实现漂移。
7. **查询参数错误 JSON 化与 axum 提取器的默认行为**：`Query<HashMap<String,String>>` 在格式错误 query 上的默认 400 不是 JSON（现有 `routing.rs:27` 即此模式）。搜索接口要求错误响应统一 JSON，且 GET/HEAD/405/Content-Type 都有明确契约；实现时应显式捕获提取错误或自行解析 query，避免“正常路径都对、异常编码返回纯文本”的测试缺口。
8. **日志脱敏按 raw 参数名匹配的既有缺陷会被 `q` 放大**：`loggable_uri`（`server.rs:314-339`）对 `token`/`access` 按未解码名字匹配；搜索查询词是用户内容，`%71=secret` 会绕过简单加名字的写法。建议在本次修复脱敏逻辑（解码参数名或对 `/_search` 隐藏 query），并补 `%71`/大写/重复参数/无等号等测试。
9. **`topbar_html` 缺平台信息，initial tooltip 与平台补齐需分层定义**：服务端只能输出通用 `data-tip`（或默认 `搜索（Ctrl K）`），macOS 的 `搜索（⌘K）` 需服务挂载后按 `navigator.platform`/`userAgentData` 补齐；仓库目前没有平台检测封装（`grep` 无 `navigator.platform`/`⌘` 使用），且集成在 macOS/Linux 上期望值不同。建议 UI-01/UI-11 规范明确“服务端初始文案”和“挂载后按平台文案”，测试按平台分支或注入平台探针，不要写死单一平台字符串。
10. **无根站点错误页仍有顶栏，服务挂载范围要判空**：Issue 文字称无根错误页“没有顶栏”，但实际 `topbar_html` 对所有 `root=None` 仍输出 `<header class="topbar">`（仅无 nav/title；`page.rs:624-670`、`ui_01_page_shell.rs:438-445` 验证无根错误页有 `appearance`/`instance`）。因此：按钮必须按 `root.is_some()` 隐藏；若 `mountGlobalSearch()` 像媒体查看器一样对所有主站页面（含无根错误页）挂载，快捷键需额外判断无根（`body.dataset.rootName` 为空/搜索按钮不存在）直接 no-op，否则多根下会请求错误的 `/_search`（UnknownRoot 404）。建议在服务内以“根存在”为打开前提，而不是只依赖按钮是否存在。
11. **响应 schema 缺 loading 场景信息，而“沿用现有 loading 场景”不是无成本的**：结果行是真实链接，app-shell 路由按 `data-loading-scene` 决定 loading；现有目录行/导航由服务端 `file_link_scene` 按文件类型给出 `preview`/`extract`（`file_service.rs:120-134`）。Issue 的响应示例只有 `path/href/pathMatch/lineCount/lines`，若前端不自行判断类型，归档/文档/媒体结果只能统一走 `generic`，与“沿用现有 loading 场景”有落差；若服务端在 item 上补 `loadingScene`，需进响应契约、规范和测试。建议显式决定并写进 BRW-10 规范。
12. **`scannedFiles`/`stop`/`tookMs` 与预算边界是实现和测试最容易含糊之处**：Issue 只给初值；需要定义“检查文件”是否含跳过/二进制/超 2MiB/归档文件、时间检查频度、同时触发多预算的 stop 优先级、恰好阈值但遍历结束的 `complete` 判定、以及后台/排队时间是否计入 `tookMs`。建议把扫描核心做成接受 `SearchBudget` 参数（非公开设置，仅内部函数/测试注入小预算），HTTP 层固定用常量；这样 `time` 分支无需每次真等 3 秒，也能做确定性单测（同时常量由跨层契约固定）。
13. **前端细节耦合：图标、文案、旧 token 三重命名**：`search` 图标已存在且字体子集测试锁 56,532 字节/64 图标（`ui_10_assets.rs:195-211`），只需补 Preact 映射；但新按钮/浮层/输入 id 与 class 必须避开旧 token（见 §4.1），且新文案 `正在搜索`/`搜索文件名和内容` 会与旧 bundle token 断言冲突（`ui_03_scroll.rs:109-128`），需精确改测试。顶栏“搜索”与页内查找按钮“搜索”（`aria-label="在文件中搜索"`）同名但不同能力，测试/E2E 选择器应使用新稳定 id，避免 `getByText('搜索')` 误命中。
14. **`app-shell` 的 `applyPage` 替换 `main.innerHTML` 而顶栏常驻**：搜索服务作为文档级服务跨路由存在，按钮也常驻；服务必须**打开时**重新读取 `body.dataset.rootPrefix/rootName`（`applyPage` 会更新，`app-shell.ts:184-189`），不能缓存首次值；关闭浮层监听 `ROUTE_CHANGE_EVENT`（前进/后退/SPA 跳转）；结果链接点击需与 `resolveAnchorIntent` 的路由拦截、同页 hash 排除（`navigation-intent.ts:87-89`）、loading 延迟（180ms）和 `#L` 行定位协调，且关闭时不要移除/阻止链接默认行为。
15. **测试结构建议（避免旧移除报告警告的“把搜索当其它功能测试入口”）**：旧移除报告 `docs/testing/reports/2026-12-27-remove-search.md:27-29` 明确指出过去把搜索当作其它功能顺带验证入口导致牵连；本次应把搜索行为断言集中在 BRW-10，其它既有功能只更新**因顶栏/保留名/安全/样式/计数变化必须变化**的断言（UI-01/02/03/06/07/09/10/11/12、SEC-05/07/08/10、RUN-11、SET-09/11、DLV-03/04/05），不在各功能里重复搜索业务矩阵。

## 7. 推荐实现顺序、风险与未决问题

### 7.1 推荐顺序（含后端/前端并行）

1. **前置审核与契约（不可绕过）**：`AGENTS.md` 工作流程要求界面改动先提交原型图（桌面 1440、移动 390/320；空/加载/有结果/无结果/部分/失败）与逐项文案清单（含服务端错误 JSON 文案、初始/平台 tooltip、徽标与 path-only 行呈现）供用户审核；同时确定响应 JSON schema（是否加 `loadingScene`、`scannedFiles` 定义、HEAD 语义、多根 origin 404 形态）。
2. **功能树与 BRW-10 骨架（阻塞所有测试）**：更新 `tests/feature-taxonomy.json`（browse/search/BRW-10）→ 建 `docs/features/browse/search/BRW-10.md`、`tests/fixtures/browse/search/BRW-10/`、`tests/unit_browse.rs` 的 `mod search;` + `tests/unit/browse/search.rs` 骨架、`tests/integration/browse/search.mjs` 骨架；跑 `check-feature-map --write` 重建功能目录；同步 `quality.rs`/`quality.mjs` 的 94/22 计数（使门禁先绿或明确红灯清单）。
3. **并行轨 A（后端）**：`src/server/search.rs`（常量/`SearchBudget` → 同步嗅探 helper → 遍历/范围/跳过 → 读/解码/匹配/片段 → 排序/预算/stop → href/校验）→ `src/server.rs` 路由与日志脱敏 → `src/server/url.rs::search_api` → `src/roots.rs` + `settings_help.rs` + `roots-validation.ts`（与前端共享变更，建议单一 owner）→ 更新 `sec_05`/`sec_08`/`sec_10`/`run_11`/`set09`/`set11` 测试与规范 → 补 `tests/unit/browse/search.rs` 与 `search.mjs` HTTP helper。
4. **并行轨 B（前端）**：`page.rs::topbar_html` 按钮（与后端共用 `page.rs` 时注意顺序/小步合并）→ 新服务模块（先静态壳/DOM，再接 fetch/防抖/状态）→ `modal.ts` 跳过回焦 + `layers.ts` 查询 + 原生 dialog 互斥 → `search.css`（先过 CSS baseline/覆盖预算/导入顺序）→ 顶栏/UI 测试更新（UI-01/02/03/06/07/09/10/11/12 集成与单元）→ 图标映射/平台 tooltip → 浏览器 helper `_search-10-ui.mjs`。
5. **汇合与契约**：补 `tests/check-source-contracts.mjs` 的 `BRW-10` 组（const 值：100/2MiB/5000/3000/50/3/300ms，必要时 HEAD/端点/日志脱敏窄契约）并更新 CSS 顺序/契约计数；补 `BRW-10.md` 分支矩阵与全部验证映射；统一跑 `node tests/check-feature-map.mjs`、`check-source-contracts`、`check-css-baseline`、`check-js-baseline`、`check-code-standards`、`check-doc-links`。
6. **性能与全量验收**：实现 `tests/perf-search.mjs`（决定是否接入 run-all/CI），记录冷/暖/截断耗时并按基准确定是否调常量；`cargo build --release --locked` + `npm --prefix web run typecheck`；定向 `cargo test --test unit_browse/unit_security/unit_ui/unit_settings/unit_runtime/unit_delivery` 与 `node tests/run-feature.mjs BRW-10`、受影响 UI/security/settings/runtime features；最后 `bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`。
7. **证据与收尾**：`docs/testing/evidence/<date>/global-search/`（原型、文案清单、实现后截图/动图、perf 输出、日志脱敏输出、定向/全量结果）+ `docs/testing/reports/<date>-global-search.md`；登记 `docs/testing/reports/README.md`、`docs/testing/README.md`、`CHANGELOG.md`、`README.md`/`docs/README.md`/`AGENTS.md`/`docs/architecture.md` 计数与基线；一次推齐（按 AGENTS 的 CI 节奏规则）。

### 7.2 主要风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| CSS 覆盖预算 594/594 已满 + 15→16 顺序契约 | 新样式导致 CSS 门禁失败，或挤压已有样式 | 新选择器为主、不改既有选择器属性；先跑 `check-css-baseline`/`check-source-contracts`；同步 15→16 与文档计数 |
| 旧负向断言与新入口冲突（顶栏、Tab 顺序、bundle token） | UI 单元/集成大面积红灯，或误删旧负向保护 | 按 §4.2 表逐项更新：保留旧结构禁用，新增正向搜索断言，绝不恢复旧 token；新 id/class/文案命名一次定好 |
| HEAD 必须不扫描 + `json_response` 无 HEAD 模式 | 误扫描 3 秒，或 HEAD/GET 头不一致 | handler 显式分支、加窄 helper、单测/集成固定头与耗时；先定 Content-Length 语义 |
| 查询参数异常/编码导致非 JSON 400 或日志泄漏 | 违反错误 JSON/日志脱敏验收 | 显式解析/捕获提取错误；脱敏按解码后参数名/整段隐藏；测试覆盖 `%71`、非法编码、中文 |
| 预算边界/stop 定义含糊 | 单测与实现互相“猜”，部分结果判定错误 | BRW-10 规范先定义 `scannedFiles`/stop 优先级/恰好阈值；扫描核心可注入小预算；跨层契约固定真实常量 |
| 前端匹配/高亮双实现漂移 | 高亮与服务端匹配不一致；Unicode 边界错位 | 明确大小写规则、固定测试向量、片段按首次命中字符安全截取；优先考虑服务端返回匹配信息或简化规则 |
| 移动端顶栏新增第 6 个按钮/320px 几何 | UI-01/02/13 几何断言失败或实际溢出 | 保持 40px 按钮与 4px 间距；实测 320/390 单根+多根+长名页面；必要时调整顶栏间距但不改断点 |
| 搜索服务挂载于无根页面/其它模态抢快捷键 | 错误请求或抢媒体快捷键 | 打开前检查根存在、未聚焦输入、无 layer/原生 dialog、非 IME；浏览器集成覆盖媒体/外观/导航/输入场景 |
| `perf-search` 接入 run-all/CI 后抖动或耗时 | CI 不稳定/时长增加 | 宽松上界、临时目录清理、生成数据可控；先作为验收脚本评估是否入 CI |
| 多根 `/_search` 与保留名联动遗漏 | 多根 origin 端点、设置页/CLI 提示、客户端根名校验不一致 | 按 §4.3 清单逐一更新并用 `ui_12` 源码契约锁 5 项保留名 |
| 搜索与其它功能测试耦合复发 | 改动牵连大量无关闭测试；维护成本高 | BRW-10 自包含矩阵；其它功能只改必要断言；旧移除报告教训 |

### 7.3 未决问题（需实现前定稿）

1. **HEAD 响应语义**：`Content-Length` 取何值（固定空结果 JSON 的长度/0/仅头部）；HEAD 是否与 GET 一样做 `q` 校验并返回 400；GET 的 405 是否由 `get` 路由层返回空 405（`Allow: GET, HEAD`，与 `_nav` 一致），还是 `any` 路由自行处理；多根 origin `/_search?__mirador=search` 返回 HTML 404 错误页还是 JSON 404。
2. **`q` 校验细节**：100 字符按 Unicode 标量/字节/UTF-16 code unit（前端 `maxlength` 是 UTF-16 单位）；先 trim 还是先算长度；重复 `q` 取首/取末/400；非法百分号编码必须 JSON 400；`q` 为纯空白；`+` 与 `%20` 等价性。
3. **匹配与高亮规则**：大小写折叠用 Unicode 全量小写还是 ASCII-only；`İ`/`ß`/emoji 行为；排序“相对路径小写升序”的字符序/同小写不同大小写的 tie-break；片段 240 按字符还是字节、截断后省略号与首尾空白；`` 是否参与匹配；`had_errors` 是否仍算内容命中。
4. **`scannedFiles`/预算**：是否统计跳过的二进制/归档/超 2MiB/不可读文件；目录是否计数；`time` 与 `files`/`results` 同时触发的 stop 优先级；时间检查在每文件/每目录/每 N 条；`tookMs` 是否含阻塞池排队；恰好阈值但遍历完成的 `complete` 判定。
5. **结果呈现细节**：path-only 文件（`lineCount=0`）是否显示“0 行”徽标或隐藏；`lines` 为空数组还是省略；归档 `.zip` 路径命中点击后进入归档目录还是下载；`href` 对目录/二进制/PDF/媒体的打开语义；搜索结果最大响应大小是否需额外上限。
6. **loading 场景**：结果链接用 `preview`/`extract`/`generic` 哪种；是否在响应 item 增加 `loadingScene` 字段（需同步契约/规范/测试）；同页 hash 与跨页文件链接是否都标 `data-loading-scene`。
7. **快捷键与焦点细节**：非 macOS 是否接受 `Ctrl+K`（以及 macOS 是否兼容 `Ctrl+K`）；`Cmd+K` 在输入控件内不拦截的浏览器默认行为（如 Chrome omnibox）；“输入控件”是否含 `select`/`contenteditable`；IME 组合判定用 `isComposing`/keyCode 229；打开后 Esc/外点回焦到按钮还是上次焦点（若用快捷键从 body 打开）；关闭按钮是否也回焦；点击结果导航是否跳过回焦、点击遮罩是否回焦；修饰键点击结果是否关闭浮层；媒体/原生 dialog 打开时快捷键不拦截且 `preventDefault` 与否。
8. **文案与平台 tooltip**：服务端初始 `data-tip` 用「搜索」还是「搜索（Ctrl K）」；平台检测来源（`navigator.platform` vs `userAgentData`）；测试在 macOS/Linux 上如何稳定断言；`aria-keyshortcuts` 是否加入；页内“搜索”与顶栏“搜索”的命名/文案区分是否需在文案清单说明。
9. **服务挂载范围与命名**：服务是否在无根站点错误页挂载（建议挂载但快捷键判空）还是仅在有根页面挂载；新模块文件/函数/HTML id/class 命名（避免旧 token；建议 `global-search-*`）；是否接受 `web/src/global-search.ts` 等独立路径而非 `web/src/islands/search.ts`。
10. **`UrlSpace` 单一来源**：客户端从 `rootPrefix` 推 `${rootPrefix}_search` 还是服务端新增 `data-search-api`；若加 body 属性需同步 `root_attrs`/UI-12 契约测试；是否把 `__mirador=search` 加入 `web/src/ui/asset-url.ts` 的 `INTERNAL_MARKERS` 统一常量。
11. **测试/门禁归属**：`tests/perf-search.mjs` 是否进入 `run-all.sh`/CI（影响 quality.rs/DLV-05/文档计数）；`BRW-10` 跨层契约组的检查项数量（影响 67→N）；安全端点测试放 SEC-05/08/10 还是 BRW-10 的边界如何避免重复；`tests/unit/browse/search.rs` 与 `tests/integration/browse/search.mjs` 拆分 helper 方式。
12. **兼容/边界**：已有 `settings.toml` 中根名恰为 `_search` 的旧配置会在升级后启动失败（按保留名规则，预计无人使用；需在报告/CHANGELOG 说明）；Windows 下 junction/重解析点与 `WalkDir` 链接处理；根内文件名含反斜杠/NUL/非法 Unicode 时 `href` 与路由 400 的一致性（建议跳过反斜杠路径或测试固定其行为）；txt 含 NUL 仍按文本的既有 `classify` 语义在搜索中是否沿用。

## 8. 关键证据索引（快速跳转）

- 需求：Issue #284 正文来自 `gh issue view 284`。移除报告：`docs/testing/reports/2026-12-27-remove-search.md:5-29,75-81`。
- 服务端路由/日志：`src/server.rs:254-273,277-339,341-357`；`src/server/nav.rs:317-393`；`src/server/archive_unlock.rs:349-393`；`src/server/http.rs:33-72`。
- URL/根/校验：`src/server/url.rs:48-60,91-237,276-320`；`src/roots.rs:23-24,58-85`；`web/src/roots-validation.ts:15-20`；`src/server/settings_help.rs:56`；`src/server/page/chrome.rs:52-77`。
- 分类/编码/嗅探：`src/file_types.rs:74-153`；`src/server/mime.rs:13-131`；`src/encoding.rs:64-129`；`src/archive.rs:51-61`。
- 顶栏/壳/内距：`src/server/page.rs:501-571,598-745`；`src/server/app_shell.rs:291-407`；`src/server/page/chrome.rs:99-196`。
- 前端服务/弹层/路由/行定位：`web/src/app.ts:1-17,58-89`；`web/src/islands/media.tsx:371-375,432-456`；`web/src/ui/modal.ts:49-129`；`web/src/ui/layers.ts:30-115`；`web/src/shell/app-shell.ts:144-222,298-419,455-466`；`web/src/ui/navigation-intent.ts:68-140`；`web/src/islands/linetarget.ts:86-134`；`web/src/islands/source-highlight.ts:101-137,501-567`；`web/src/islands/island-events.ts:16`。
- 样式/图标/基线：`web/src/styles/m3-components.css:24-70,758-770,837-841`；`web/src/styles/m3.css:38-56,596-599`；`web/src/styles/base.css:43-48,126-144`；`web/src/icons.tsx:3-46`；`src/server/page_icon.rs:5-14,39-41`；`tools/build-assets/subset-material-symbols.py:27-46`；`tests/check-css-baseline.mjs:20-31,140-163,354-397,574-581`；`tests/check-source-contracts.mjs:147-179,262-280,418-460,820-920`。
- 旧负向/计数：§4 各表；`tests/unit/delivery/quality.rs:117-141,149-186`；`tests/integration/delivery/quality.mjs:41-56,89-107`；`tests/integration/delivery/build.mjs:113-115`。
