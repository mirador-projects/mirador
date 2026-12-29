# 架构总览

本文件只描述当前代码结构。每个功能点的精确行为、分支和验收映射见 [`docs/features/README.md`](features/README.md)；测试组织见 [`tests/README.md`](../tests/README.md)。

## 交付形态

- 产物是一个可执行文件 `target/release/mirador`；运行时不需要 Node、Python 或外部资源目录。
- Web 资产由 `web/build.mjs`（esbuild，target `chrome111`）生成，`build.rs` 在编译期构建或复制 `MIRADOR_WEB_PREBUILT` 中的 10 个文件（含共享表格列宽运行时 `tablelayout.js`），`src/assets.rs` 通过 `include_str!`/`include_bytes!` 嵌入 CSS、JS、字体、highlight、格式化 Worker/WASM。
- 运行期页面只请求本站 `/_assets/<name>?__mirador=asset&v=<hash>`；无外部 CDN、字体、脚本或分析请求。
- 版本固定：`rust-toolchain.toml` 为 1.101.0，`.node-version` 为 22.23.5，`Cargo.toml` 的 `rust-version = "1.93"` 是 MSRV。构建、CI、发布和门禁见 [DLV-01](features/delivery/build/DLV-01.md)～[DLV-05](features/delivery/quality/DLV-05.md)。

## 运行单元与配置

- 公开入口只有三个：`mirador run <名字> [--from <名字>] [选项]`、`mirador settings-link [名字] [--global]`、`mirador instances [--json]`；`__settings-serve`/`__settings-serve-global` 是隐藏内部子命令。
- 每个运行单元独占 `instances/<名字>/settings.toml`、`tls/`、`settings-link.toml` 与 `run.lock`；全局共享 `plugins.toml`、`plugins/`、`tools/`、`global-settings/`。基础配置目录可用 `MIRADOR_CONFIG_DIR` 覆盖。
- `main.rs` 启动顺序：运行单元锁 → 可选的 `--from` 复制 → 读取并严格校验已存配置（旧 `root`/损坏 TOML/`[roots]` 结构错误在此失败且不改原文件）→ 与显式 CLI 合并 → 解析/校验根集合（名称、重名、保留名、24 字符、目录、可读性）与限制/TLS → 写回 settings → 清理陈旧运行记录 → 生成运行 code/实例锁 → 绑定主监听 → `server::run`。
- 根集合与持久化：`src/roots.rs` 集中 `RootName`/`RootSet`/`RootMap`、`--root` 值解析（单根裸路径保存为 `default`、`name:path` 命名、多根每项必须 `name:path`）、根名/路径校验与显示名规则；CLI、设置页与已存 `[roots]` 共用。旧配置不兼容：顶层 `root` 启动失败并提示把 `settings.toml` 的 `root` 改为 `[roots]` 表（原文件保持不变），不提供迁移脚本。`--root` 可重复或一次多值；显式 `--root` 整体替换已存根集合，未给时沿用已存 `[roots]`，首次无根参数以当前目录为 `default`；`--from` 复制 `[roots]` 与顺序，显式 `--root` 可再整体覆盖。
- 配置持久化：`settings.toml`/`plugins.toml` 在 Unix 以 0600 原子写入；`settings.toml` 只写 `[roots]` 名称→规范路径（`toml` `preserve_order` 保留声明顺序），不再写顶层 `root`；整份 TOML 损坏、非 UTF-8 或旧 `root` 启动失败且不改原文件；只有非根字段类型非法才逐字段容错，并在写回前保留不覆盖旧备份的 `.bak` 原始字节（设置页覆盖已损坏文件前同样备份）。旧的 `trust.toml` 不再读取或写入，旧 `settings.toml` 中的 `safe`/`html_port` 等未知键被忽略。全局保存把 plugins 与上传工具作为一组提交，任一写入失败时在锁内回滚。
- 运行记录 `run/<code>.toml` 保存主/设置 origin、`roots`（有序 `[[roots]] name/path`）、`effective` 等；旧单根记录（只有 `root`）不兼容并被当作无效记录清理；主进程退出时删除，陈旧记录在下次启动/`instances` 时清理。设置页由独立进程承载，主进程退出、链接过期、保存并重启或显式停止都会让它退出。
- 设置链接按 hash 绑定、10 分钟有效、可重复打开；保存并重启会撤销旧链接并通过 `run/<code>.restart.toml` 让主进程以同一运行单元重新启动。

## 服务器与安全边界

- `src/server.rs` 组装主 origin 路由、CSP、nonce 与压缩；`src/server/url.rs` 提供 `UrlSpace`/`RequestRoot`/`resolve_route`：请求入口一次性解码并解析目标（单根不解析根名，多根按首段根名挂载、`/` 为选择页、`/<name>` 301、未知根 404），所有页面/重定向/操作/导航 URL 由 `UrlSpace` 生成（根内首页用 `root_home()`：单根 `/`、多根 `/<name>/`；`roots_page()` 只表示多根选择页入口 `/`）；`src/server/routing.rs` 做特殊 query（`__mirador=export/offline`、`raw/download/view`）和 HTML/Markdown/归档条目分派；`src/server/paths.rs` 做 canonicalize + `starts_with(root)` 夹紧。
- 主 origin 路由：`/_format`、`/_assets/*` 始终是 origin 级；`/_nav`、`/_archive` 在单根保持 origin 级，在多根为根作用域 `/<name>/_nav`、`/<name>/_archive`（多根的 origin 级 `/_nav`/`/_archive` 不再提供）。这些端点只有在对应 `__mirador` 标记正确且命中白名单时才走内部逻辑；无标记或错误标记按普通文件/目录处理，真实文件/目录优先，否则 404。`/` 在多根由 `src/server/root_page.rs` 输出独立选择页（不是应用壳；`X-Mirador-Page` 视为原生文档跳转）：无顶栏/导航/可见标题，根卡片按声明顺序排列，底色为纯色 tonal（无渐变）、由根名稳定派生色相/倾斜/出血位置并叠放超大倾斜实心 `folder`；样式与响应式断点（桌面两行截断 + body 级 tooltip、≤640px 完整换行/整页滚动）在 `web/src/styles/roots.css` 与 `web/src/islands/roots.ts`。进入根后整套体验按单根：顶栏主页、面包屑根名、错误页「返回首页」/fallback、空态与客户端兜底错误页都指向当前根首页 `/<name>/`；`/` 只由顶栏最左的「返回目录页」按钮（多根根内页面，含根内错误页）进入，单根与无当前根页面不显示该按钮、首页仍为 `/`；未重写的原始 HTML 绝对 `/` 仍按 origin 解析到选择页。导航根名保持非链接。
- 资源分类在 `src/server/mime.rs`、`src/server/html_files.rs` 与 `src/server/media_files.rs`：Markdown（`.md/.markdown`）、HTML 家族（`.html/.htm/.xhtml/.xht`）、文本/源码、图片/媒体、二进制；`.mdx` 与 `.mf` 是源码，`.epub` 等 ZIP 容器不是阅读器。文件类型事实（语言标签、highlight.js 语言名、文件图标名、文本判定与匹配键）由 `src/file_types.rs` 单一登记表提供；`src/server/mime.rs` 的文本候选（`is_text_ext`/`is_text_name`）委托登记表，未登记扩展名仍按内容嗅探判定。
- 不设 Trust、安全模式或 HTML 第二 origin：HTTPS/HTTP 主 origin 直接承载全部页面与 HTML/XHTML 原文；HTML 脚本可运行并调用只读接口。Markdown 走 mirador 渲染页；HTML/XHTML 以原字节返回，不套外壳/CSP/强制 charset；`?raw=1` 是源码页、`?download=1` 是附件。设置页仍在独立 origin + 会话中运行。
- CSP 固定严格策略：`script-src` 只信任 per-response nonce，`worker-src 'self'`，`frame-src 'none'`、`object-src 'none'`、`base-uri 'none'`、`form-action 'self'`、`connect-src 'self'`，img/media/style/font 只允许同源、https 与 data（style 额外允许 inline）。SVG 直开/下载始终带独立 `sandbox` CSP。设置页额外加 `frame-ancestors 'none'` 与 `X-Frame-Options: DENY`。
- TLS 使用 rustls（ring），`--tls-cert`/`--tls-key` 必须成对；主监听与设置进程共用证书。TLS 端口先按首字节区分 TLS 与明文 HTTP，明文请求在监听层返回 308 到 https，不进入 axum。
- 压缩包由 `src/archive.rs`/`src/archive/extract.rs` 解压到进程私有 0700 临时缓存；按 `(路径, mtime, size, 密码指纹)` 复用并 LRU 淘汰。每个嵌套层独立套用大小/条目/单条/解压总量预算；ZIP/tar/7z 支持，ZIP/7z 加密按密码解锁。归档虚拟根是访问边界：相对且不越出归档根的软链接可物化浏览；绝对/越界链接与设备/FIFO/socket 跳过并计数；硬链接只指向归档根内已解压普通文件；越界检查同时覆盖写入与读取。
- 文件夹打包与离线导出共用 zip token 池（单次、10 分钟、最多 8 个、总大小受 `--folder-zip-max-bytes` 约束）；离线导出不再需要 open token，只受导出大小限制。token 绑定根名与根内相对路径（跨根同 rel 使用不生效）；归档解锁授权同样按根隔离（同一 Cookie 会话在 A 根解锁同一物理归档，B 根仍要求密码）；Markdown 渲染缓存键为（根名, 物理路径），同一物理目录挂多个根时各自链接前缀正确。

## 内容管线

- 目录：`src/server/browse.rs`、`rows.rs`、`dirzip.rs` 生成固定五列目录行、空态、面包屑、行操作、文件夹打包与服务端初排；客户端 `dirrows.ts` 做排序、整行导航、返回定位与两槽位操作溢出。目录不自动寻找 `index.html`，缺尾斜杠 301，文件带尾斜杠 404。目录列表与导航树默认不忽略任何条目：隐藏目录、`node_modules`、`__pycache__`、`.DS_Store`、符号链接与特殊文件都会显示；导航与目录列表一致（链接/特殊条目按文件节点列出、不展开；懒加载 `dir=` 仍只展开真实目录）。多根下目录/面包屑/空态/归档/导航的行链接与重定向均带当前根前缀；空态恢复单根规则：根首页空态无父级，浅层空态仅「返回上一级」到 `/<name>/`，深层空态「返回上一级」+「返回首页」都指向根内；导航 API 为根作用域，客户端从 body 的 `data-nav-api` 取端点；导航目录默认全部收起，展开集是当前文档级会话状态（应用壳客户端换页保持、不读写 `localStorage`、整页刷新后全部收起），`active` 仍只用于服务端预载与当前文件标记。
- Markdown：`src/render.rs` 使用 comrak + 自定义 formatter，统一 `rewrite_target` 管线处理相对/根相对/绝对目标、双重解码与单次编码、协议白名单、图片 zoom 包装、标题 id/锚点、表格 `style="text-align"`、删除线 `<s>`。`render_markdown_with_sourcepos` 为文档页输出块级 `data-sourcepos` 与代码行锚点（根相对链接保持 `/...`，用于离线包）；`render_markdown_mounted` 用于在线多根页面，把根相对/相对链接（含 `/`）映射到当前根 `/<name>/...`，单根前缀 `/` 输出与历史一致；普通渲染不带 sourcepos。原始 HTML/XHTML 与 CSS 不重写（绝对 `/` 仍按 origin 解析，属保留边界）。
- 源码/文本：`src/server/source.rs` 生成行号/高亮类名（服务端不输出高亮 HTML）、分块与轻量模式，标签与高亮语言来自 `src/file_types.rs`，`web/src/islands/source.ts`/`minimap.ts`/`filetools.ts` 提供懒高亮、Worker、软换行、行定位、查找、复制与 minimap。超大文件（`--max-preview`）只给轻量源码；Markdown 超限直接源码；HTML 仍正常渲染而源码页轻量。
- 文件类型登记表：`src/file_types.rs` 是文件类型元数据的唯一来源，每条 `FileType` 含 `label`、`highlight`、`icon`、`text` 与 `file_names`/`file_prefixes`/`extensions` 匹配键；匹配大小写不敏感，优先级为精确文件名 > 文件名前缀 > 扩展名（取最后一个 `.` 之后，点前 stem 与扩展名均非空）。`src/server/source.rs`（`source_language_label`/`highlight_language`）、`src/file_icons.rs`（`file_icon_name`）与 `src/server/mime.rs`（`is_text_ext`/`is_text_name`）全部委托登记表；`file_icons.rs` 仍保留 40 个内嵌 SVG 资产，未知类型回退 `draft`。登记表不接管 Markdown/HTML/图片/媒体/归档等 HTTP 分类策略。
- 编码：`src/encoding.rs` 顺序为 UTF-32 BOM 拒绝 → BOM → 无 BOM UTF-16 启发式 → UTF-8 校验 → chardetng；预览/源码解码，HTML/XHTML 顶层/下载不强制 charset/不转码，raw/下载/子资源由 `streaming_charset` 给出检测 charset。
- 媒体与导出：媒体查看器是文档级全局服务（原生 `<dialog>`），统一预览目录行、Markdown 图片与全站导航中的媒体文件；`src/offline.rs` 实现离线包，`web/src/islands/export.ts` 是导出公开 facade，`export/{standalone,confirm,render,menu}.ts` 分别负责单文件 HTML 组装/资源内嵌、部分导出反馈与确认、PNG 渲染/下载、导出菜单；`export/*` 共同覆盖递归链接文档、资源内嵌、字体、主题/色板裁剪与离线包资源改写；递归只跟随 root/归档根内链接文档。
- 设置页：`src/server/settings_ui/*` 渲染运行单元与全局设置，`web/src/islands/settings-controller.ts`/`global-settings-controller.ts`/`settings-session.ts` 处理表单校验、确认弹窗、原地保存、Toast、会话 lock/ping 与重启；`web/src/islands/settings-transport.ts` 统一 JSON 与 NDJSON 保存传输（全局表单流式读取校验进度），`settings-errors.ts` 负责多错误列表、定位按钮与行内错误图标/红描边；`src/server/settings_ui/formatter_validate.rs` 在全局保存时对**所有非空**格式化器格做身份探测（上传写临时文件、已存在路径原地探测、不存在路径跳过；并发 4、单格 2 秒；收集全部失败后一次性返回，失败不写工具/配置；NDJSON 实时回传 `{progress:{done,total}}`）；`src/server/settings_ui/roots.rs` 与 `web/src/islands/settings-roots.ts` 实现「根目录」根列表编辑器（`root_name_{id}`/`root_path_{id}` 配对字段、行级名称/路径/重名/至少一根校验、错误定位与确认弹窗根项、有序基线）；设置页运行状态按根逐行显示名称与路径，并在「已保存待重启」比较名称/路径/顺序；`src/server/settings_help.rs`/`web/src/islands/settings-help.ts` 处理字段说明。设置页独立外壳、只挂 `settings` 岛。
- 前端：主站是客户端应用壳。真浏览器顶层导航先得到快速外壳（真实顶栏、面包屑、骨架），`src/server/app_shell.rs` 决定壳/原生文档/下载路由，`routing.rs` 在 `X-Mirador-Page` 请求上复用现有渲染并返回结构化页面载荷；`web/src/shell/app-shell.ts` 负责首访骨架、客户端路由、历史、加载卡与动态高亮资源，`app.ts` 按 `data-app-shell` 分流主站与独立设置页，多根选择页（`data-page="roots"`）作为独立文档只挂 `appearance`/`roots` 岛（`roots` 岛在 body 级 portal 显示完整根名 tooltip），主站启动时初始化一次全局媒体查看器。HTTP 客户端仍得到服务端直出页面；设置页保持独立 origin。顶栏「运行信息」浮层由 `page.rs::instance_info_html(state, root)` 输出「运行单元」与「目录」两行（`目录` 为当前页面所在根的显示名；无当前根的站点级错误页只输出「运行单元」；直出页与应用壳首屏传入当前根，应用壳内不跨根客户端路由）。`islands.ts` 是 18 个页面岛（含 `appearance`/`nav`/`roots`/`dirzip`/`filetools`/`toc` 等）的唯一注册表；`web/src/shell/island-runtime.ts` 供 `app.ts` 与 `app-shell.ts` 共用，统一按服务端清单挂载、`when` 懒调度（idle/visible）、单例、清理、跨路由取消与 `window.__miradorIslands` 诊断；未知岛名报错而不是静默跳过，错误页回退清单为常量。全站导航、目录行与 Markdown 图片共用全局媒体查看器，它不是页面岛；`ui/layers.ts` 管理共享弹层，`ui/loading.ts` 管理各操作与导航场景；`web/src/styles/` 是 Material 3 token/六套色板/外壳/组件/设置/根选择页/loading/skeleton 样式。无 JS 降级已移除。

## 插件与格式化

- `src/plugin.rs` 定义 PluginHost/Context/Effect 与格式化 Provider；`src/plugins/` 只有核心能力记录与格式化器插件（Prettier），`src/plugin/discovery.rs` 探测系统格式化工具与外部 manifest；`src/plugin/identity.rs` 按 `--version` → `--help` → `-h` 的输出识别 9 个系统格式化器，供全局设置保存时校验上传/路径（不改变运行期格式化路径）；可选开关来自运行单元 `settings.toml [plugins]`，全局 `plugins.toml` 保存格式化器路径与上传上限。**所有内置功能（Markdown、源码、高亮、媒体、压缩包、HTML、导出、外观主题、全站导航、文内目录、页内查找与复制、文件夹打包下载等）都编译进程序并始终启用，不是插件开关**；设置页插件区只展示核心能力（6 项只读）与格式化器，只有格式化器可关闭。核心能力记录（运行时、文件、安全、面包屑、配置、响应式外壳）为只读，提供格式化器依赖的 `core.fs`/`assets` 等能力与诊断信息。
- 临时格式化优先使用预置 Prettier Worker（`formatworker-core.js`/`formatworker-java.js`），其次系统工具（配置路径优先于 PATH，优先级 300），再次外部 manifest（100）；服务端 `/_format?__mirador=format` 只执行系统格式化并受并发/输出/内容上限约束；前端先按候选链尝试（`clike` 5 组候选覆盖 `none`/`es5`/`all` 尾逗号），再经 `content.ts` 内容保持门（按语言家族的 `equivalence.ts` 规则表 + 共享 `trailing-comma.ts` 尾逗号分析），全部被拒时用 `conservative.ts` 保守排版，失败/超时保留原文并在弹窗中反馈。格式化不写回磁盘。

## 测试与文档

- 功能台账：[`docs/features/README.md`](features/README.md)（由 `tests/check-feature-map.mjs --write` 生成）；功能树：[`tests/feature-taxonomy.json`](../tests/feature-taxonomy.json)。
- 每个功能点：`docs/features/<category>/<subcategory>/<ID>.md`、`tests/fixtures/<category>/<subcategory>/<ID>/`、`tests/unit_<category>.rs` → `tests/unit/<category>/<subcategory>.rs`、`tests/integration/<category>/<subcategory>.mjs`。
- 运行方式、场景约定、夹具规则和工程门禁见 [`tests/README.md`](../tests/README.md)；本轮全量验收与证据见 [`docs/testing/README.md`](testing/README.md)。
