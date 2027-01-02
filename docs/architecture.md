# 架构总览

本文件只描述当前代码结构、分层依赖与共享单一来源。每个功能点的精确行为、分支和验收映射见 [`docs/features/README.md`](features/README.md)；测试组织见 [`tests/README.md`](../tests/README.md)；验收与压测说明见 [`docs/testing/README.md`](testing/README.md)。确定性架构门禁是 [`tests/check-architecture.mjs`](../tests/check-architecture.mjs)，规则零违规、无基线/无例外/无警告放行。

## 交付形态

- 产物是一个可执行文件 `target/release/mirador`；运行时不需要 Node、Python 或外部资源目录。`src/main.rs` 只调用 `src/lib.rs` 导出的 `composition::run`。
- Web 资产由 `web/build.mjs`（esbuild，target `chrome111`）构建：入口为 `web/src/app.ts`、`web/src/format/worker-core.ts`、`web/src/format/worker-java.ts`、`web/src/table-layout-entry.ts`；`build.rs` 在编译期构建或复制 `MIRADOR_WEB_PREBUILT` 中的预构建文件，`src/core/assets.rs` 通过 `include_str!`/`include_bytes!` 嵌入 CSS、JS、字体、highlight、格式化 Worker 与 WASM。
- 运行期页面只请求本站 `/_assets/<name>?__mirador=asset&v=<hash>`；无外部 CDN、字体、脚本或分析请求。
- 版本固定：`rust-toolchain.toml` 为 1.101.0，`.node-version` 为 22.23.5，`Cargo.toml` 的 `rust-version = "1.93"` 是 MSRV。构建、CI、发布和门禁见 [DLV-01](features/delivery/build/DLV-01.md)～[DLV-05](features/delivery/quality/DLV-05.md)。

## Rust 分层与依赖规则

`src/` 按五层 + 测试支持分层，所有跨层导入受 `tests/check-architecture.mjs` 约束：

| 层 | 目录 | 职责 | 可依赖 |
|---|---|---|---|
| core | `src/core/` | 基础类型与无业务状态的工具：资源嵌入、文件类型登记、根集合、路径策略、限制、编码、路由生成、主题、配置目录、HTML 转义、重任务准入、取消、文件系统工具、网络地址等 | core |
| domain | `src/domain/` | 领域行为：`archive/`（压缩包）、`offline/`（离线包）、`plugin/`（插件宿主/发现/格式化/身份探测）、`plugins/`（内置插件声明）、`settings/`（配置模型/字段/合并/输入/持久化）、`render.rs`（Markdown 渲染） | core、domain |
| runtime | `src/runtime/` | 运行单元与进程运行时：CLI、实例记录、`settings-link`、设置进程、信号、运行状态 | core、domain、runtime |
| http | `src/http/` | HTTP 处理器与路由分派：安全/CSP、页面壳、导航/目录/搜索、源码/文档/媒体、归档访问、格式化端点、设置页、资源路由、状态 | core、domain、runtime、http |
| composition | `src/composition/` | 组合根：`entry.rs`（CLI 到运行流程）、`boot.rs`（启动装配与监听）、`app.rs`（唯一 Router 装配处）、`plugins.rs`（内置/系统/外部插件组合） | core、domain、runtime、http、composition |
| test_support | `src/test_support/` | `--features test-support` opt-in 门控的测试接口（`src/lib.rs` 只在启用该 feature 时导出 `pub mod test_support`） | 全部 |
| root | `src/lib.rs`、`src/main.rs` | 库表面与二进制入口 | 全部 |

依赖规则：

- **R-RUST-01** 层矩阵（上表）；**R-RUST-02** `runtime/cli` 只允许被 `composition`、`main` 与 `test_support` 引用；**R-RUST-03** 任意父模块下的兄弟模块无环（纯包含关系除外）；**R-RUST-04** 生产代码禁止 glob 导入；**R-RUST-05** 禁止内部转口 facade（仅 `src/lib.rs` 与 `src/test_support/**` 允许再导出）；**R-RUST-06** 模块树完整（`mod` 声明与文件一一对应、无 `#[path]`、无非测试内联模块、所有模块归属明确）；**R-RUST-07** `AppState` 的 `cache`/`zip_tokens` 只经 `src/http/state.rs` 方法访问；**R-RUST-08** 禁止的兄弟反向边保持消失（`asset_routes→settings_ui`、`content↔routing/browse`、`browse→routing/archive_unlock`、`archive_walk`/`archive_access`/`file_service` 的回边、`routing→content/format_route`、`tls→boot`）。
- `src/http/mod.rs` 只声明模块树，Router 装配唯一在 `src/composition/app.rs`；`composition` 是允许自由组合各层的唯一位置。

## 运行单元与配置

- 公开入口只有三个：`mirador run <名字> [--from <名字>] [选项]`、`mirador settings-link [名字] [--global] [--host <HOST>]`（支持 `--json` 机器输出）、`mirador instances [--json]`；`__settings-serve`/`__settings-serve-global` 是隐藏内部子命令。
- 每个运行单元独占 `instances/<名字>/settings.toml`、`tls/`、`settings-link.toml` 与 `run.lock`；全局共享 `plugins.toml`、`plugins/`、`tools/`、`global-settings/`。基础配置目录可用 `MIRADOR_CONFIG_DIR` 覆盖。
- 启动流程在 `src/composition/entry.rs` 与 `boot.rs`：运行单元锁 → 可选的 `--from` 复制 → 读取并严格校验已存配置（旧 `root`/损坏 TOML/`[roots]` 结构错误在此失败且不改原文件）→ 与显式 CLI 合并 → 解析/校验根集合与限制/TLS → 写回 settings → 清理陈旧运行记录 → 生成运行 code/实例锁 → 绑定主监听 → 进入 `app` 路由。
- 配置模型：`src/domain/settings/mod.rs` 定义 `StoredSettings`/`EffectiveSettings` 与标量字段表，`merge.rs` 负责 overlay、默认值与显式 CLI 合并，`input.rs` 定义运行单元输入 DTO 与校验，`store.rs` 负责 `settings.toml` 读写与备份，`fields.rs` 是设置页字段/帮助元数据；`src/core/roots.rs` 集中 `RootName`/`RootSet`/`RootMap`、`--root` 解析与根名校验；`src/core/limits.rs` 集中尺寸/并发/归档/连接等限制与文本解析；`src/core/config_dir.rs` 是配置目录解析/准备的唯一实现；`src/core/net_addr.rs` 是“绑定 `0.0.0.0` 时输出哪个本机 IPv4”的唯一实现；`src/core/routes.rs` 集中内部 URL 生成常量与 helper。
- 运行记录 `run/<code>.toml` 保存主/设置 origin、`roots`（有序 `[[roots]] name/path`）、`effective` 等；`mirador instances --json` 公开 `unit`/`code`/`profile`/`pid`/`started_unix`/`version`/`main_origin`/`main_port`/`settings_origin`/`settings_port`/`settings_started`/`settings_link_command`/`config_dir`/`config_id`/`settings_path`/`lock_path`/`default_root`/`root`/`roots`。旧单根记录（只有 `root`）不兼容并被当作无效记录清理；主进程退出时清理，陈旧记录在下次启动/`instances` 时清理。
- 设置链接与设置进程在 `src/runtime/settings_link.rs`、`settings_process.rs` 与 `src/http/settings_ui/**`：链接按 hash 绑定、10 分钟有效、可重复打开，保存并重启撤销旧链接并通过 `run/<code>.restart.toml` 让主进程以同一运行单元重新启动；运行单元设置页由按运行单元名绑定的独立进程承载，不监听主实例锁，主进程退出/崩溃后页面仍可刷新为未运行，只在停止文件、链接过期、保存并重启或系统信号时退出。
- 设置页与配置保存：`src/http/settings_ui/` 提供运行单元页与全局页（`global/{app,commit,page,process,save,stream}.rs`）、`form`/`fields`/`validation` 渲染与提交、`plugins.rs`、`save.rs`、`session.rs`、`shell.rs`、`editor.rs` 等；全局保存把 plugins 与上传工具作为一组提交，失败回滚；`settings.toml`/`plugins.toml` 原子写入并保留备份。

## HTTP、安全与内容管线

- **路由与安全**：`src/composition/app.rs` 装配主 origin 路由；`src/http/routing.rs` 做入口/页面 API 与原生文档分派；`src/http/url.rs` 提供 `UrlSpace`/`RequestRoot`/`resolve_route`，请求入口一次性解码并解析目标（单根不解析根名，多根按首段根名挂载、`/` 为选择页、`/<name>` 301、未知根 404）；`src/http/security.rs` 固定 CSP、nonce、缓存与安全头（`script-src` 只信任 per-response nonce、`worker-src 'self'`、`connect-src 'self'`、`frame-src`/`object-src`/`base-uri` 收紧；SVG 直开/下载带独立 `sandbox` CSP；设置页额外 `frame-ancestors 'none'` 与 `X-Frame-Options: DENY`）；`src/http/tls.rs` 使用 rustls（ring），主监听与设置进程共用证书，明文请求在监听层 308 到 https。
- **连接与并发**：`src/http/connections.rs` 承载自定义 accept、全局最大连接数与连接读超时；`src/http/admission_http.rs` 与 `src/core/admission.rs` 提供压缩包解压/搜索/打包与离线导出的独立并发上限、共用有界等待队列与忙时 `503 + Retry-After`；`src/domain/archive/flight.rs` 实现按压缩包键的单飞；`AppState.admission` 由启动装配注入。
- **目录与导航**：`src/http/browse/`、`src/http/navigation.rs`、`src/http/nav.rs`、`src/http/dirzip.rs` 生成目录、导航树、行操作与文件夹打包；`web/src/islands/dirrows.ts`/`dirrows/**`、`web/src/islands/nav.tsx`/`nav/**` 负责客户端排序、导航树与懒加载。目录始终列出全部条目（不忽略隐藏/生成目录），不自动寻找 `index.html`，缺尾斜杠 301、文件带尾斜杠 404。
- **全局搜索**：`src/http/search/mod.rs` 与 `query.rs`/`scan.rs`/`text.rs`/`snippet.rs` 承载唯一一条 `application/x-ndjson` 流（`GET /_search`，多根 `/<name>/_search`，仅 `__mirador=search` 且命中当前根时进入）；事件为 `hit`/`progress`（每 500 个普通文件）/`done`/`error`；`scope` 缺省 `name`，未知或 `all` 为 `400 invalid_scope`；无分页/游标/文件与时间预算/结果上限/查询长度等搜索侧限制，无自动停，只在自然扫完或客户端断开时结束；内容范围发**行级** `hit`（`kind:"line"`，完整物理行与 `locate`），`--max-preview` 超限行 `locate:false`。`src/http/ndjson.rs` 统一 NDJSON 响应头与流包装。前端在 `web/src/global-search/**`（`index.ts`、`stream.ts`、`saved.ts`、`session-types.ts`、`state.ts`、`trigger.ts`、`view.ts`、`view/**`）：只由显式提交（Enter/右侧「搜索」/重试）发起；一个共享输入草稿，输入/清空/切标签不改结果；名称、内容标签各自保存上一次结果页（数据快照，含流式中断页），切标签只切换显示该标签的页，不按搜索词过滤缓存页；关闭/重开保留两页并恢复最后停留标签。

- **Markdown 与文档**：`src/domain/render.rs` 使用 comrak + 自定义 formatter；`src/core/path_policy.rs::resolve_doc_link`（`LinkRules::MARKDOWN`/`OFFLINE`）统一链接目标分类、两次解码、`.`/`..` 折叠与根相对判定；`src/http/document.rs` 负责文档页输出与 `data-sourcepos`/代码行锚点；`src/http/content.rs` 负责 Markdown 渲染流与文件/HTML 流式服务。
- **源码与文本**：`src/http/source.rs` 生成行号/高亮类名、分块与轻量模式；`src/core/file_types.rs` 是标签、高亮语言、图标、文本判定与扩展分类的唯一登记表，`src/core/file_icons.rs` 保留 40 个内嵌 SVG 资产并委托登记表；`web/src/islands/source/**`、`web/src/islands/minimap/**`、`web/src/islands/source-highlight.ts`、`web/src/islands/filetools.ts` 提供懒高亮、Worker、软换行、行定位、查找、复制与 minimap。
- **编码**：`src/core/encoding.rs` 顺序为 UTF-32 BOM 拒绝 → BOM → 无 BOM UTF-16 启发式 → UTF-8 校验 → chardetng；`src/http/content.rs::streaming_charset` 为预览/源码与子资源提供检测 charset；HTML/XHTML 顶层与下载不转码、不强制 charset。
- **压缩包**：`src/domain/archive/`（`mod.rs`/`types.rs`/`error.rs`/`extract.rs`/`flight.rs`/`unlock.rs`）负责解压、缓存、单飞与解锁；`src/http/archive_access.rs`、`archive_walk.rs`、`archive_unlock.rs` 负责 HTTP 侧授权/遍历/解锁；每个嵌套层独立预算；相对且不越界软链接可物化浏览，绝对/越界链接与特殊条目跳过并计数，硬链接只指向归档根内已解压普通文件。
- **媒体与导出**：媒体查看器是文档级全局服务（`web/src/islands/media.tsx` + `media/**`），目录媒体行与导航媒体节点共用；入口类型由 `src/http/media_files.rs::media_open_kind` 统一判定（支持媒体 `image/video/audio`；Binary 类且 `src/http/mime.rs::is_media_mime_guess` 的扩展 MIME 回退为 image/audio/video 的媒体类扩展为 `unsupported`），`src/core/file_types.rs` 仍是分类/图标/MIME/嗅探的单一登记表（`mime_guess` 回退留在 `src/http/mime.rs`），`unsupported` 不改变原字节、MIME、嗅探或安全边界。查看器在舞台内用同一居中提示显示类型不支持（`role=status`、`aria-live=polite`、info 图标）与加载失败（`role=alert`、error 图标），提示直接落在舞台背景上（无独立背景/边框/圆角，仅图标圆底保留容器色）；媒体内容在就绪前（图片解码完成、音视频 `loadedmetadata`）与失败时均以 `visibility: hidden` 隐藏，就绪后才显示，失败时原生 `img`/`video`/`audio` 保持挂载，切换条目（含同类型节点复用换 `src`）后失败与就绪状态按访问代次重置，直接打开坏文件也稳定显示提示；提示不自动消失/不自动聚焦，工具条、播放列表、关闭与焦点契约不变。`src/domain/offline/`（`refs`/`plan`/`template`/`zip`/`html`/`rewrite`）构建离线包；`web/src/islands/export.ts` 是公开 facade，`export/**` 负责单文件 HTML、PNG、资源/字体内嵌、链接抓取、确认与导出编排；导出高亮跳过阈值与默认值统一来自 `web/src/contracts/export-rules.json`；递归只跟随 root/归档根内链接文档；导出进度由单一报告器合并更新、截断过长说明文字，加载卡片以固定单行布局显示，确认继续沿用当前进度。
- **插件与格式化**：`src/domain/plugin/` 提供 `host`/`config`/`discovery`/`format`/`format_env`/`identity`/`types`；`src/domain/plugins/` 只有核心能力记录与内置 Prettier 插件声明；`src/composition/plugins.rs` 组合核心能力、系统工具与外部 manifest；`src/http/format_route.rs` 承载 `/_format?__mirador=format` 的系统格式化与上传上限；`web/src/format.ts` 与 `web/src/format/**` 负责浏览器内 Prettier Worker、逐格式风格选项与服务端候选链；外部格式化器（系统工具/外部 manifest）优先，内置 Prettier 与逐格式实现兜底；无内容保持门、无通用格式化器。所有内置页面功能编译进程序并始终启用，只有格式化器可关闭；格式化不写回磁盘。
- **设置页前端**：`web/src/islands/settings.ts` 挂载，`settings-*.ts` 拆分表单 wiring、字段元数据、校验、确认、会话锁、传输与根/路径选择器；`web/src/ui/*` 提供弹窗、浮层、提示、滚动轨、资源 URL 等共享 UI 原语。

## 前端分层与依赖规则

`web/src/` 由 `tests/check-architecture.mjs` 强制分层（R-TS-01～06）：

| 层 | 位置 | 可依赖 |
|---|---|---|
| root | `web/src/*.ts(x)`（`app.ts`、`islands.ts`、`theme.ts`、`format.ts`、`copy-feedback.ts`、`utils.ts`、`table-layout.ts` 等） | 全部层 |
| shell | `web/src/shell/**` | shell、ui、root、contracts |
| global-search | `web/src/global-search/**` | global-search、ui、root、contracts |
| islands | `web/src/islands/**` | islands、ui、root、format、contracts |
| format | `web/src/format/**`、`web/src/format.ts` | format、contracts |
| ui | `web/src/ui/**` | ui、contracts |
| contracts | `web/src/contracts/**` | 仅 contracts（叶子层） |
| styles | `web/src/styles/*.css` | 无（只由 `app.ts` 导入） |

- **R-TS-01** 层矩阵；`shell` 与 `global-search` 不依赖 `islands`，岛子目录之间互相隔离；**R-TS-02** `contracts` 是叶子且旧契约路径禁止；**R-TS-03** 严格零 TS 导入环（含 type-only 导入）；**R-TS-04** 构建入口与 Worker 根可达（`web/build.mjs` 的 `app.ts`、`format/worker-core.ts`、`format/worker-java.ts`、`table-layout-entry.ts`，无未引用孤儿文件）；**R-TS-05** CSS 只允许由 `web/src/app.ts` 按固定顺序导入一次且完整覆盖 `web/src/styles/*.css`，`roots.css` 保持最后；**R-TS-06** 相对导入可解析、动态 import 使用字面量。
- **R-VOCAB-04 DOM 契约登记**：运行时通过 `querySelector`/`querySelectorAll`/`closest`/`matches` 查询的 class/id/`data-*` 字面选择器必须登记在 `web/src/contracts/dom.ts` 的 `DOM_SELECTORS`（或由 registry 常量/`attrSelector` 组合）；代码中出现的 `data-*` 属性名必须登记在 `DATA_ATTRS`，禁止直接 `.dataset.*` 访问（统一经 `getAttribute`/`setAttribute`/`removeAttribute`）；纯语义元素选择器（如 `img`、`h1`、`summary`）可局部使用。`assets/markdown.css` 的 vendored 死规则与 CSS 级联/声明所有权同样由静态门禁严格强制。
- **CSS 级联与声明所有权**：18 个 authored 样式表按固定顺序装配——`assets/markdown.css` → `assets/highlight.css` → `tokens.css` → … → `roots.css`；在线文档 head、离线包（`src/domain/offline/plan.rs`）与单文件导出（`document.styleSheets` 顺序）使用同一级联顺序，`roots.css` 保持最后。每个 `(上下文, 选择器, 属性)` 声明只能有一个有效所有者：跨文件/同文件重复声明直接失败（无预算、无白名单），仅允许同文件 `vh→dvh` 兼容回退；token 必须被运行时引用（无死 token）；vendored `assets/markdown.css` 只保留渲染器可达的语义元素规则。由 `tests/check-css-baseline.mjs` 强制执行。
- 浏览器行为分层：`app.ts` 按 `data-page`/`data-app-shell` 分流到独立页（settings/roots）、应用壳（shell）与直出页（legacy）；页面壳的顶栏/面包屑/错误页模板与岛清单由服务端下发契约，客户端不保留第二份清单；媒体查看器与全局搜索是文档级服务，不是页面岛。

## 共享单一来源

| 事实 | 单一来源 | 消费方 |
|---|---|---|
| 导出默认值、高亮跳过阈值（256K 字符）、复制反馈（3000ms）、文档扩展与内部查询标记 | `web/src/contracts/export-rules.json` + `export-rules.ts` | Rust `src/core/export_rules.rs`、导出/源码/复制前端、`check-architecture.mjs` 与 `check-doc-consistency.mjs` |
| 格式化语言家族 | `web/src/contracts/format-families.json` + `format-families.ts` | 前端格式化候选与风格选项、Rust `src/core/format_family.rs` 的 family/provider 映射 |
| 文件类型：标签、高亮语言、图标、文本判定、扩展分类 | `src/core/file_types.rs` | `src/http/source.rs`、`src/http/mime.rs`、`src/core/file_icons.rs`、`src/http/nav.rs`、`src/http/html_files.rs`、`src/http/media_files.rs` |
| 媒体查看器入口类型（支持媒体 / 不支持媒体类） | `src/http/media_files.rs::media_open_kind`（基于 `file_types::media_kind`、`class_for_name` 与 `src/http/mime.rs::is_media_mime_guess` 的 `mime_guess` 回退） | `src/http/browse/rows.rs`、`src/http/nav.rs`、`web/src/contracts/media-contract.ts`（`MediaKind` 含 `unsupported`） |
| 链接目标分类与根相对判定 | `src/core/path_policy.rs::resolve_doc_link` | Markdown 渲染、离线包与导出 |
| 根集合与根名规则 | `src/core/roots.rs` | CLI、设置页、已存 `[roots]` |
| 设置字段/帮助/合并/校验 | `src/domain/settings/{fields,merge,input}.rs` | 设置页、CLI、插件配置、测试 |
| 限制与默认值 | `src/core/limits.rs` | 设置页、运行单元、连接/任务/归档/导出/格式化 |
| 页面 chrome、页面类型与错误页契约 | `src/http/page/chrome.rs`、`src/http/page/error.rs` | 直出页、应用壳模板、错误页兜底 |
| 岛清单与媒体 `data-*` 词汇 | 服务端页面清单 + `web/src/contracts/island-events.ts`/`media-contract.ts` | 应用壳、岛运行时、集成与架构检查 |
| DOM 结构选择器与 `data-*` 词汇 | `web/src/contracts/dom.ts` | 应用壳、岛、全局搜索、导出、表格运行时、集成与架构检查 |
| 内部 URL 与标记 | `src/core/routes.rs`、`web/src/contracts/export-rules.json` | 服务端路由/页面、前端导航/导出/搜索 |
| 复制反馈与 toast 计时 | `web/src/contracts/export-rules.json`、`web/src/utils.ts` | 复制按钮与全局提示 |
| 单文件导出/离线包复制反馈运行时 | `web/src/contracts/export-copy-runtime.txt` | 单文件导出（esbuild 文本导入）与离线包（`include_str!`）；计时/高亮阈值仍由 `export-rules.json` 注入 |
| 表格列宽阈值与运行时 | `web/src/table-layout.ts`、`web/src/table-layout-entry.ts`、`web/src/styles/tables.css` | Markdown/导出/服务端页面 |

## 行为边界/非目标

- 产品没有停止子命令：停止走信号、停止文件与锁协议；`mirador instances` 只读展示运行单元与设置页状态。
- 不设 Trust、安全模式或 HTML 第二 origin：HTML/XHTML 同源原字节返回，脚本可运行并调用只读接口；设置页使用独立 origin 与会话。
- 目录始终列出全部条目，不自动寻找 `index.html`，不按 `SKIP_DIRS`/`.DS_Store` 隐藏；全局搜索范围与目录一致。
- 全局搜索不设查询/文件/行数/片段限制、无分页/游标/预算/自动停；只在自然扫完或客户端断开时结束。
- 内置页面功能（Markdown、源码、高亮、媒体、压缩包、HTML、导出、外观、导航、TOC、查找/复制、文件夹打包）始终启用，不是插件开关；只有格式化器可关闭。
- 格式化不写回磁盘；不设内容保持门或通用/保守排版兜底；外部格式化器失败时回退内置实现（若有），全部失败才保留原文并提示。
- 运行期页面零外部请求；Web 资产全部编译/嵌入。
- 旧配置不兼容：顶层 `root` 启动失败并提示改为 `[roots]` 表，不提供自动迁移脚本。

## 测试与文档

- 功能台账：[`docs/features/README.md`](features/README.md)（由 `tests/check-feature-map.mjs --write` 生成）；功能树：[`tests/feature-taxonomy.json`](../tests/feature-taxonomy.json)。
- 每个功能点：`docs/features/<category>/<subcategory>/<ID>.md`、`tests/fixtures/<category>/<subcategory>/<ID>/`、`tests/unit_<category>.rs` → `tests/unit/<category>/<subcategory>.rs`、`tests/integration/<category>/<subcategory>.mjs`。
- 门禁：`tests/run-all.sh`、CI（`.github/workflows/ci.yml`）与 `scripts/dev-fast.sh` 运行类型检查、Rust fmt/clippy/测试、功能追踪、文档一致性、源码契约、架构规则、harness 自检、arch-index 自检、文档链接与引用漂移、CSS 基线（级联顺序/声明所有权/死 token/死规则）与 JS 基线、代码规模、依赖审计、release 构建与功能集成。测试组织、夹具规则与协议边界见 [`tests/README.md`](../tests/README.md)；代码图谱工具用法见 [`tools/graph/README.md`](../tools/graph/README.md)；验收与压测说明见 [`docs/testing/README.md`](testing/README.md)。
