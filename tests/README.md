# tests/ —— 按功能点组织的规范、夹具与测试

本目录只按「功能大类 → 功能小类 → 功能点」组织。功能树来自 [`tests/feature-taxonomy.json`](feature-taxonomy.json)，功能目录见 [`docs/features/README.md`](../docs/features/README.md)。每个功能点固定拥有四份产物：

| 产物 | 位置 |
|---|---|
| 规范 | `docs/features/<category>/<subcategory>/<ID>.md` |
| 夹具 | `tests/fixtures/<category>/<subcategory>/<ID>/{README.md,root/}` |
| 单元/契约测试 | `tests/unit_<category>.rs` → `tests/unit/<category>/<subcategory>.rs` → `mod <module>` |
| 集成脚本 | `tests/integration/<category>/<subcategory>.mjs` → `features` 中 `id: '<ID>'` 的场景 |

## 运行

```bash
# 单个功能 / 小类 / 大类 / 全部
node tests/run-feature.mjs RUN-10
node tests/run-feature.mjs runtime/ops
node tests/run-feature.mjs runtime
node tests/run-feature.mjs
node tests/run-feature.mjs --list

# 只跑某个功能大类的 Rust 测试
cargo test --test unit_runtime

# 校验并重建功能索引
node tests/check-feature-map.mjs
node tests/check-feature-map.mjs --write

# 跨层静态契约（真实常量、回退、资源嵌入/安全不变量与固定文案）
node tests/check-source-contracts.mjs
```

集成运行器按「小类」拆成独立子进程并行执行（默认最多 4 个）；每个场景由运行器调用 `copyFixture` 把所属夹具的 `root/` 复制到临时目录，结束后清理。场景通过 `ctx.fixtureRoot` 使用副本，绝不修改 `tests/fixtures/` 源文件。

`run-feature.mjs` 与 `check-feature-map.mjs` 共用 `tests/support/layout.mjs` 的布局规则：模块遍历、`_` helper 跳过、feature ID 语法、`<category>/<subcategory>.mjs` 路径拆分，以及规范/夹具/集成/单元路径与 `root/`+`README.md` 校验；两个脚本保留各自的 CLI 选项与错误文案。

## 集成脚本约定

`tests/integration/<category>/<subcategory>.mjs`：

```js
import { withServer, withPage } from '../../support/harness.mjs';

export const features = [
  {
    id: 'RUN-10',
    title: 'instances 输出（TTY/TSV/JSON）',
    browser: false, // 纯 CLI/HTTP 场景设为 false，避免启动 Chrome
    // ignoreCertificateErrors: true, // 仅自签 TLS 场景
    async run(t, ctx) {
      // t(name, ok, detail), t.eq, t.includes, t.excludes, t.finish 由 runner 调用
      await withServer({ root: ctx.fixtureRoot }, async (server) => {
        // ...
      });
    },
  },
];
```

- 模块只在函数内做事，**不得有顶层副作用**（父进程会先 import 一次做发现）。
- 场景自己负责在 `finally` / `withServer` 中停进程、关页面；`withPage(browser, fn, {width,height})` 会自动关闭页面。
- `browser !== false` 的场景由 runner 在模块级启动一次 headless Chrome；纯 CLI 场景请显式 `browser: false`。
- 使用真实二进制、真实 HTTP、真实 Chrome 与真实临时配置目录；不要 mock 业务实现。时序等待用状态轮询（`waitFor`）而不是固定 sleep。
- 浏览器触发的下载由 harness 定向到系统临时目录并在浏览器关闭时清理，不写入用户的 `~/Downloads`；调试时可设 `MIRADOR_KEEP_DOWNLOADS=1` 保留并打印路径。
- 断言名写清楚行为与分支；每个场景至少有一个断言。
- 夹具的 `root/` 必须能直接作为 `--root` 启动；需要大文件/证书/多实例/链接/特殊文件时在临时目录生成，不把生成物写进仓库。
- 旧夹具只按新功能分支审计后复用；旧测试与旧 README 只能作为发现行为的线索，事实以当前源码和实际运行结果为准。

### 测试支持与协议边界（accepted-boundary）

- `tests/support/harness.mjs` 是兼容门面，导出名/签名与拆分前完全一致；实现按职责拆在 `tests/support/harness/{common,checker,http,proc,runtime,settings,browser,pty,tls}.mjs`（`common` 路径/通用工具、`checker` 断言、`http` 轮询/请求、`proc` 起停与夹具复制、`runtime` 记录发现/刷新、`settings` 设置链接、`browser` Chrome/CDP/loading、`pty` Expect、`tls` 证书）。集成场景从 `harness.mjs` 门面导入；`harness.mjs` 内部与部分支持脚本（`runtime-contract.mjs`、`layout.mjs`、`harness/*.mjs`）直接相互导入。
- 运行时/设置进程协议集中在 `tests/support/runtime-contract.mjs`：`mirador instances --json` 的行校验与端口/行键（`readInstancesJson`/`parseInstancesJsonOutput`/`assertInstanceRow`/`instanceRowPort`）、私有运行记录 TOML 解析（`parseTomlValue`/`parseTomlFlat`/`parseRuntimeToml`/`readRuntimeTomlRecords*`）、`settings-link` 输出解析（`parseSettingsLinkOutput`）、stop/锁/ready/restart 路径命名（`runtimeRecordPath`/`instanceLockPath`/`settingsProcessLockPath`/`globalSettingsProcessLockPath`/`settingsStopPath`/`globalSettingsStopPath`/`settingsReadyPath`/`restartRequestPath`）。协议不匹配统一抛 `RuntimeProtocolError`（消息含命令/来源与 `protocol mismatch`），不再退化为启动超时。
- **公开字段优先走 `mirador instances --json`**：`startServer` 用行匹配新进程（在共享配置目录先快照既有行，避免误认同名旧单元），以 `main_origin`/`config_dir`/`settings_origin` 作为端口、配置路径与设置 origin 的来源；`refreshServerRecord`/`newSettingsLink` 刷新后同样以行中的 `settings_origin` 为准，并与 `settings-link` 打印的链接 origin 交叉校验。
- **accepted-boundary（运行记录 TOML）**：`mirador instances --json` 不提供 `pid`、`code`、`profile`、`config_id`、`settings_path` 与原始字段（例如场景要断言运行记录不再含 `html_port`）。`startServer`/`refreshServerRecord` 只用私有 `run/<code>.toml` 补这些缺失字段与进程关联；`readRuntimeRecords(configDir)` 保持返回原始记录以兼容重启/关联/原始字段断言。解析与路径命名统一在 `runtime-contract.mjs`（harness 与场景通过它引用，不再各自拼路径），后续 CLI 补齐字段时删除该边界即可。
- **accepted-boundary（settings-link 中文输出）**：`mirador settings-link` 尚无 `--json`，只有中文 `设置页链接：<url>` 行；全测试只通过 `runtime-contract.mjs::parseSettingsLinkOutput` 解析，缺失标签或非法 URL 报协议错误。CLI 增加 `--json` 后只需替换该解析器。
- **accepted-boundary（停止协议）**：产品没有停止子命令，harness 的 `stop()` 默认不写 stop 文件（主进程退出后设置进程随主锁失效退出）；需要停止文件覆盖时显式 `writeStopFile:true`（RUN-07 单元停止、RUN-08 全局停止），退出等待与清理仍通过写 `run/<code>.settings.stop` / `run/global-settings.settings.stop` 并轮询 `run/locks/settings-<code>.lock` / `run/locks/settings-global-settings.lock` 完成（路径全部由 `runtime-contract.mjs` 命名）；不把固定 sleep 当同步手段。停止文件命名或锁协议变化时只改 `runtime-contract.mjs` 与 harness。
- `tests/support/harness-selftest.mjs` 是离线自测（无二进制/Chrome/网络、不写仓库）：验证门面导出名集合、`t.eq`/`t.includes`/`t.excludes` 诊断参数、TOML/`instances --json`/settings-link 协议解析与协议错误、stop/锁路径命名、共享布局/fixture 规则与 `copyFixture` 清理。运行：`node tests/support/harness-selftest.mjs`（已接入 `tests/run-all.sh` 的 `test harness selftest` 步骤与 CI 的 `Test harness selftest` 步骤）。

## 单元/契约测试约定

- 每个大类一个 Cargo 测试目标：`tests/unit_<category>.rs`，用 `#[path = "unit/<category>/<subcategory>.rs"] mod <subcategory>;` 引入小类文件。
- 每个功能点在小类文件中有一个 `mod <feature_module>`（例如 `mod run_10_instances_output`），与规范 frontmatter 的 `unit` 字段一致。
- 纯函数/类型/渲染/编码/配置/插件宿主等优先在 Rust 层覆盖分支；HTTP 路由与浏览器交互在集成场景覆盖。
- 单元测试可以直接构造公开类型、调用公开函数、读临时目录；不得修改仓库文件。
- 共享测试辅助放同目录 `common.rs`/`support.rs`/`harness.rs` 或 `tests/support/`（Rust 辅助）；新增辅助模块不改 feature 模块名与规范 frontmatter 的 `unit` 路径。跨类别运行时装配辅助集中在 `tests/support/runtime_fixture.rs`（`snapshot`/`runtime_settings`/`runtime_context`/`location`）：只从显式入参构造 `RunningState`/`RuntimeSnapshot`/`RuntimeSettings`/`RuntimeContext`，不读环境或配置目录，4 个 in-process harness（`settings/page/harness.rs`、`ui/shell/common.rs`、`security/http/common.rs`、`runtime/ops/support.rs`）保留各自的 roots/port/TLS/csrf/位置差异。生产 `RunningState`/`RuntimeSnapshot`/`RuntimeSettings` 字段仍为 `pub`，`AppState` 仍有少数字段（如 `limits`/`archives`）为测试访问保持 `pub`（accepted-boundary：`src/lib.rs` 注释记录；后续可用独立 `test-support` feature 收敛公开面）。
- `ArchiveStore` 的解压缓存仍使用系统临时目录下的一次性 `mirador-archive-*` 根（`tempfile::tempdir` 默认权限，受 umask 影响；owner lock `.mirador-owner.lock` 与 24h 清理），每个归档解压目录为 `create_private_dir(0700)`；未增加 temp base 测试注入（accepted-boundary）；现有 `arc_03_budget_cache_errors` 单测锁定解压目录 0700、owner lock 与 24h 清理规则。
- `unit_plugins` 用 `PluginHostEnv` 显式注入 config/PATH/HOME/插件目录与 formatter 环境，测试不读写进程环境；`unit_settings` 配置用例直接调用显式目录 API（`config_dir_from`/`prepare_config_dir_from` 与 `*_in`），只有空白 `MIRADOR_CONFIG_DIR` 回退 `ProjectDirs` 保留唯一 `#[ignore]` 子进程 helper（`config/_probe.rs` + `_isolated_env.rs`，`MIRADOR_TEST_ISOLATED` 标记，不能单独运行）。
- runtime 共享测试辅助集中在 `tests/unit/runtime/_shared.rs`（在 `tests/unit_runtime.rs` 挂载为 `mod shared`）：TTY 表格解析/显示宽度（`TTY_HEADERS`、`display_width`、`parse_table_cells`、`parse_stacked`）、`RuntimeRecord` 参数化构造器（`RecordSpec`，`record` 提供默认生命周期记录）、`sha256_hex`、`touch`/`minimal_root`，以及 RUN-05/RUN-09 共用的重启请求往返与活/死清理断言。`cli/support.rs`、`ops/support.rs` 只保留子类解析/运行时设置辅助并再导出共享 helper；新增 runtime 辅助放 `_shared.rs`，不要复制 TTY 解析、哈希或记录字段。RUN-05/RUN-09 的 `restart_request_round_trip_and_take_removes_the_file`、`cleanup_preserves_*` 测试名保留，断言体共用 `_shared` 中的函数。
- 只验证服务器渲染/路由且需要关闭某个内置插件的测试，用 `tests/support/plugin_host.rs::formatters_disabled` 构造无宿主读取的 host（内置站点功能固定常开），不要调用 `PluginHost::load`；插件组合、诊断和真实 `plugins.toml`/PATH 行为仍由 `unit_plugins` 的显式 `PluginHostEnv` 测试与集成场景覆盖。
- **本机测试前置工具**：`expect`（RUN-10 TTY 探针，Linux/macOS）、`7z`/p7zip-full（ARC-03 真实高字典与加密/构造名归档生成；缺失时用例显式失败，CI Linux job 安装 `expect p7zip-full`）、CJK 字体（UI-02/UI-13 等中文长名的换行与截断断言按字体度量，Linux 需安装中文字体如 `fonts-noto-cjk`；CI Linux job 已安装）、Chrome/Chromium（浏览器集成，`CHROME` 可指定路径）、`cargo audit`/`cargo deny`（全量依赖审计）。真实 `rustfmt` 缺失时 PLG-06 大文件用例显式失败。
- 静态契约分层：行为可观测的页面 DOM/HTTP/路由/导出行为与文案由集成场景、服务端行为断言或 Node 纯函数行为断言覆盖，不再逐字断言生产源码；只有行为测试难以稳定观察、但跨 Rust/TS/CSS 不能静默漂移的事实才进入 [`check-source-contracts.mjs`](check-source-contracts.mjs)（跨平台、只用 Node `fs`/`path`，逐项 PASS/FAIL、失败非零退出，在 `run-all.sh` 与 CI 的 Ubuntu/Windows `test` job 运行）：真实计时/尺寸常量（尤其集成会缩短或只能近似观测的计时器）、安全/CSP 与内部标记边界、资源嵌入/构建入口与样式表级联顺序、旧内核回退（`@supports`/打印）、单一来源委托、app 级服务所有权、服务端模块依赖门禁（ARCH）与少量行为测试覆盖不到的固定文案。私有函数签名、内部变量、实现表达式、大段模板/分支字面量、压缩 CSS 与已由行为测试覆盖的 DOM/文案原则上不作为契约；**已登记的存量例外**（不再新增）：MED-02 host 幂等/class 两处源码接线、`app-shell` 错误页策略字段 `islands: contract.islands`、`app.ts` 共享岛运行时装配（`createIslandRuntime`/`bootLegacy`/`bootShell`）、SRC-04 防抖调用 `setTimeout(run, 120)`、SRC-02 共享阈值赋值 `const MAX_HIGHLIGHT_CHARS = HIGHLIGHT_SKIP_CHARS;`、EXP-03 表格运行时 `assetUrl('tablelayout.js', assetVersion())`、UI-10 单共享运行时/无重复单例清单检查；以及 `ui_12_shell_contract.rs` 的 5 个源码级契约测试（51 条断言，用于跨层契约消费/boot 分流/root 语义；HTTP 与浏览器断言保留）。这些项在后续 A7 续作中迁移为行为断言或集中到窄契约清单；新增契约前先确认行为测试是否已覆盖。
- `check-source-contracts.mjs` 当前按功能分组（**68 项检查**，以 `node tests/check-source-contracts.mjs` 输出为准）：CSS（authored 样式表全部进入构建、16 项完整导入顺序、`roots.css` 保持最后且在 `settings.css` 之后、roots 选择页 `100vh→100dvh` 与 `color-mix` 的 `@supports` 回退、`roots.css` 的 `env(safe-area-inset-*)` 偏移）、UI-07（导航无固定超时由集成的 900ms 延迟与 15000ms 计时器探针验证；文件夹打包/格式化/导出固定超时已移除，改由取消行为集成覆盖）、SRC-02（1500px 懒高亮边距、共享 256K 阈值复用、`content-visibility` 的 `@supports` 与打印恢复回退；Worker 无固定超时由集成覆盖）、SRC-04（120ms 查找防抖、3000ms 复制反馈、2400ms toast、1024 行/8 块 minimap 缓存）、SRC-01（统一文件类型登记表唯一来源：消费者委托、旧内联表不回流）、BRW-08（150ms 悬停预热阈值）、BRW-10（行级流式 NDJSON 与去搜索限制：内容 `hit` 为 `{kind:"line",path,line,text,href,locate}`，`text` 完整物理行；`PROGRESS_EVERY_FILES=500`、`STREAM_BUFFER=16`、`Body::from_stream`、`tx.is_closed()`；已删除的搜索限制（`MAX_QUERY_CHARS`/`MAX_FILE_BYTES`/`MAX_LINES_PER_FILE`/`SNIPPET_CHARS`/`query_too_long`/`QueryTooLong`）与分页/游标/预算/all 兼容不回流（`cursor.rs` 不存在、`hasMore`/`nextCursor`/`invalid_cursor`/`SearchScope::All` 等不出现、缺省 scope 为 `name`、`all`→`invalid_scope`）；大文本分块流式读取与 `--max-preview` `locate:false`；前端**显式提交 + 两页结果页缓存/跨关闭保留**（`submitSearch`/左侧图标 `.gs-submit` click/右侧文字按钮 `.gs-submit-text` click/输入框 Enter/Retry 才搜索；`pages: Partial<Record<SearchScope, SavedSearch>>;`、`delete session.pages[session.scope];`、`const savedPages: Partial<Record<SearchScope, SavedSearch>> = {};`、`let restoreScope: SearchScope | null = null;`、`persistForReopen(session);`、`function persistForReopen(`、`savedPages[session.scope] = saved;`、`delete savedPages[session.scope];`、`pages: { ...savedPages },`、`restoreScope && savedPages[restoreScope]`；`switchScope` 必须含 `cancelRequest(session);`/`snapshotResults(session)`/`session.pages[previous] = saved;`/`savedPages[previous] = saved;`/`cached.query === query`/`restoreSearch(session, cached);`/`renderEmpty(session.shell, scope);` 且不得含 `startRequest(`；`persistForReopen` 必须含 `savedPages[session.scope] = saved;` 与 `restoreScope = savedPages[session.scope]` 且不得含 `delete savedPages`；无 `SEARCH_DEBOUNCE_MS`/`addEventListener('input'`/`session.timer`/`window.setTimeout`/`lastSnapshot`/`saveSnapshot`；无 `explicitSelection`/`session.selected`/`selectResultRow`/`syncSelection`/`aria-activedescendant`；无 `option.click()`/`ArrowDown`/`ArrowUp` 的 Enter 打开路径；记录/恢复不得含 `selected`）；左侧图标 `.gs-submit`（`data-gs-search`、`aria-label`/`title`「搜索」、CSS 32×40/hover/`:focus-visible`/图标）与右侧可见主按钮 `.gs-submit-text`（`action primary gs-submit-text`、`data-gs-submit-text`、文字 `SEARCH_COPY.title`、CSS `.gs-field .gs-submit-text {` 桌面 40/≤600px 44）；新文案（空态含「按 Enter 或点击搜索，」、键盘提示「Enter 搜索 · Esc 关闭」、无 `↑↓`/`Enter 定位`/`Enter 打开`）；两范围文案（条匹配/个结果）、`gs-flat-row`/`gs-name-row`/`gs-flat-list`/`buildFlatRow`/`buildNameRow`、`overflow-anchor: none` 两处、窗口化与行高（`SEARCH_FLAT_BUFFER=6`/`SEARCH_SNIPPET_BEFORE=24`/`SEARCH_SNIPPET_CHARS=280`/`SEARCH_NAME_BEFORE=12`/`SEARCH_NAME_CHARS=160`/`appendNamePath`/`readRowHeight`/`visibleIndices`/`renderWindow`/`requestAnimationFrame`/`--gs-flat-row-h` 44/48/`gs-opt-`/`.gs-flat-list` `flex: 0 0 auto`/1px 分隔/plain 字体）、名称行 `title` 完整路径（`row.setAttribute('title', dir ?`）、数据快照（`rows:`/`items:`/`scrollTop:`/`phase`、无 `innerHTML` 赋值）、固定三列（`--gs-flat-file-col` 220/104、`--gs-flat-line-col` 56/40、`--gs-flat-col-gap` 16/8、`grid-template-columns: minmax(0, 1fr) var(--gs-flat-file-col) var(--gs-flat-line-col);`、`column-gap: var(--gs-flat-col-gap);`、`.gs-flat-row .gs-meta { display: contents; }`、文件名 `text-overflow: ellipsis`）与旧分页/加载更多/停止按钮/`SEARCH_INITIAL_LINES`/`pendingLines`/`linesCapped`/展开/收起/仅显示前/`gs-group`/`maxlength`/`.gs-state-loading` 符号不存在；检查项数与名称以 `node tests/check-source-contracts.mjs` 输出为准，当前 68 项（BRW-10 7 项，分组名 `explicit submit`；check 3 名 `client searches only on explicit Enter/search-button submit; typing never searches; tab switches abort and keep received pages; both tabs survive close/reopen`，check 7 增加右侧文字按钮/双按钮共用 `submitSearch` 断言））、EXP-02（PNG 16000/120000000/2 上限、500ms 完成锁、打印禁止拆块与 16mm/14mm 页边距；3 秒等待/取图超时已移除）、EXP-03（共享 `assetUrl`、共享 256K 高亮阈值、Roboto 三字体嵌入且无图标字体）、EXP-04（`raw/download/view/__mirador` 内部标记与 `__mirador=export` 递归标记）、EXP-05（600s TTL、8 条 token 池上限）、MD-05（表格列宽保底 96px/换行阈值 320px）、MED-02（媒体查看器 host 幂等/稳定 class、错误页岛清单来自服务端契约）、UI-13（roots.css 的 `env(safe-area-inset-*)` 偏移）、UI-10（单共享岛运行时装配、错误页消费服务端契约、无重复单例清单/私有挂载循环、archive 岛由显式 page flag 决定）、SET-06（格式化器身份探测单格 5 秒预算）、PLG-04（稳定 prettier 插件 id、缺失可执行文件与未声明能力帮助文案）、PLG-06（180ms 格式化浮层延迟）、PLG-07（33 MiB 请求体/32 MiB 内容上限）、PLG-08（ESM Worker 构建入口与 WASM 复制、嵌入资产、CSP 无 blob、缺失 Worker 文案；前端 5000/8000/30000ms 超时断言已移除）、PLG-10（运行单元设置不携带上传上限、`--from`/settings-link 不复制 `plugins.toml`）、ARCH（server 任意 `use ...::*` glob 门禁、server 顶层模块无环、21 条禁止反向边、AppState cache/zip_tokens 仅经 `state.rs` 方法访问）；新增跨层契约前先确认行为测试是否已覆盖，能由行为断言表达的不再回到源码字符串。
- 应用壳/错误页/岛协议/共享 URL 与根名校验的跨层契约由 `tests/unit/ui/interaction/ui_12_shell_contract.rs` 覆盖：HTTP 断言直出页与外壳共享 chrome/根属性/顶栏/面包屑（含多根）、外壳错误页模板与服务端错误页正文一致、错误页清单由 `page_islands` 派生；同时对客户端契约消费（`data-shell-chrome`、错误页模板、共享资产 URL/内部标记 helper、根名校验模块）、`bootStandalone` 分流与岛 `root()`/单例清理语义做源码级契约。浏览器行为分别由 `tests/integration/ui/_interaction-12.mjs`（失败导航错误页兜底与恢复）和 `_island-runtime.mjs`（清单列出但 `root()` 缺失的诊断）覆盖；文案与常量取值仍以规范与真实运行结果为准。
- UI shell 的 authored CSS 断言保留在 `tests/unit/ui/shell/`（**accepted-boundary**，只迁移点名的 UI-01/UI-13/UI-11/MED-03，不扩大重构 UI-02..05）：这些断言只读 `web/src/styles/*.css`（按 `web/src/app.ts` 的实际导入顺序拼接，不手写文件清单），用于锁定可读选择器、级联顺序与无障碍/移动断点契约；`ui_06`/`ui_09`/`ui_10`/`ui_12` 另有对嵌入产物 `app_css()` 的压缩规则断言（同为 accepted-boundary）。两类的可观测行为由真实 Chrome 集成（UI-02/03/04/05/06/09/10/12）、`check-css-baseline.mjs` 的语法/回退/色板门禁与 `check-source-contracts.mjs` 的 `@supports`/打印/级联顺序契约共同保护；后续继续去耦时应逐条迁移为浏览器计算样式/行为断言后再删。UI-01/UI-13 的源码字符串测试、UI-11 的 `include_str!` 源码断言与 MED-03 的压缩 `app.js`/`app.css` 匹配已删除，行为分别由浏览器场景（`_shell-01`/`_shell-13`/`_interaction-11`/`_preview-med03`）、服务端渲染 HTTP 断言与 MED-03 剩余的控制协议窄契约（`data-media` 动作名与可访问标签）覆盖。
- **accepted-boundary（裸等待）**：裸 `await page.waitFor` 全量迁移/静态 allowlist 尚未落地（当前实测 980 处裸等待（`tests/integration/**` 的 `await page.waitFor(`；全 `tests/**` 983 处）、33 处 `mustWaitFor` 调用）；现有等待均给超时并在关键同步点把结果纳入断言/后续断言，新增等待优先 `mustWaitFor` 或把结果纳入断言；`_view-src02.mjs` 的恒超时死等待已修复并断言。
- **accepted-boundary（搜索无限制/无预算/无自动停）**：全局搜索不再有任何搜索侧限制（查询长度、文件大小、每文件行数、行文本长度、结果数）或文件数/时间预算、结果上限或 `hasMore`/`nextCursor` 分页字段：`query_too_long` 与 `MAX_QUERY_CHARS`/`MAX_FILE_BYTES`/`MAX_LINES_PER_FILE`/`SNIPPET_CHARS` 已删除；`GET /_search` 只返回一条 `application/x-ndjson` 流，扫描自然结束或客户端断开（body 丢弃 → `tx.is_closed()`）才停止；名称范围全树排名后连续发 hit、内容范围按 walk 发现顺序逐文件、文件内行号升序、命中即发**行级** `hit`（`kind="line"`，`text` 完整物理行、无 `lines[]`/`lineCount`），大文本分块流式读取、超过 `--max-preview` 的内容行 `locate:false` 打开普通文件页不定位（Markdown/文本/源码为轻量源码页顶部、不渲染 `.markdown-body`；HTML/XHTML 为原始文档）；名称与内容两个范围都窗口化（只渲染视口 ±6 行、无选中行、DOM 恒定），完整数据保留在 JS 数组、记录按数据快照恢复（无 `selected`）。搜索前端只由显式提交发起（Enter/左侧图标 `.gs-submit`/右侧可见「搜索」`.gs-submit-text`/重试；空词无请求、焦点回输入框；输入/清空零请求、不中止当前流、不清当前结果、不改页缓存；**两个范围标签是独立结果页**（`session.pages` + 模块级 `savedPages`；共享输入框，不做每页独立输入）：切标签先把当前页（流式已收 N>0 的 partial 缓存为 `interrupted`；settled/恢复页同样；0 命中在途不缓存）快照写入缓存，流式中再 abort（不自动续搜）；目标页仅当缓存 query===当前输入 trim 时恢复（无请求、无选中、`scrollTop` 保持；partial 为「已找到 N…」无 loading 不自动续搜），否则显示该页空态并保留草稿；切换永不自动搜索、名称/内容不混；新显式搜索/带查询重试只清当前页缓存并替换（另一页保留）；空查询重试只清当前页；**两页结果页跨关闭/跳转/路由保留**（`closeSearch` → `persistForReopen`：快照活跃页含流式 partial、settled 0 命中/失败，另一页原样保留；`restoreScope` 活跃标签有旧缓存页则恢复该标签，否则另一页；`openSearch` 用 `savedPages` 初始化两页并恢复 `restoreScope` 页；重开恢复离开时活跃标签页（只看 `savedPages` 是否存在：活跃标签有旧缓存页即恢复该页，即使当前显示空态/草稿不匹配；仅活跃标签无旧缓存页才回退另一页；两页都无则默认名称空态）；整页刷新清空）；无 `lastSnapshot`/`saveSnapshot`）；无 ↑↓ 选行/无 Enter 打开/无 `aria-activedescendant`/行选中样式，行只点击或原生激活打开；键盘提示「Enter 搜索 · Esc 关闭」、空态按 Enter 或点击搜索；名称行路径 12/160 窗口 + `title` 完整路径，内容片段 24/280。性能以独立压测 `tests/perf-search.mjs`（大根首条延迟/总耗时/progress 耗时曲线/大文件与 2 MiB 之后命中/260 行不截断/5,200 行流/中断响应与服务端恢复/内存 RSS）记录，不接入 `run-all.sh`/CI；不靠固定预算截断。跨层只固定常量、行级 NDJSON 协议/负向残留、增量读取/滚动锚定、显式提交（双搜索按钮）/两页结果页缓存（流式 partial 保留、两页跨关闭保留、`savedPages`/`restoreScope`/`persistForReopen`、无 `lastSnapshot`/`saveSnapshot`）/无键盘选行、两范围窗口化/数据快照、固定三列与名称路径窗口/提示文案事实（`check-source-contracts.mjs` 的 BRW-10 分组含前端 flat 行/窗口化/文案断言；当前整套 68 项，项数与检查名以脚本输出为准）。
- **accepted-boundary（CRLF 夹具）**：`*crlf*` 夹具字节为真实 CRLF，`.gitattributes` 为 `-text`；`git ls-files --eol` 已为 `i/crlf w/crlf attr/-text`。修改这些文件时保持真实 CRLF 并以 `git add` 暂存，不改 `.gitattributes`。
- 不新增生产代码仅为了测试；如果行为有疑问，先以实际运行结果为准并在规范「已知边界」记录，同时告知 Lead。

## 规范约定

每个 `docs/features/.../<ID>.md` 必须有 frontmatter：

```yaml
---
id: RUN-10
fixture: tests/fixtures/runtime/ops/RUN-10
unit: tests/unit_runtime.rs::ops::run_10_instances_output
integration: tests/integration/runtime/ops.mjs
---
```

正文固定包含 `## 行为`、`## 分支矩阵`（至少两行数据）、`## 验证映射`；可加 `## 实现入口`、`## 已知边界`。文档基于当前代码与实测行为编写，不引用旧文档作为事实来源。

### 分支矩阵与自动化列规则（`check-feature-map.mjs` 门禁）

分支矩阵必须是 4 列表格，表头为 `分支 | 输入/状态（或 条件/触发条件/触发状态） | 期望 | 自动化`；每个数据行必须 4 列、自动化单元格非空。单元格内出现字面量 `|` 时写成 `\|`（代码片段中也同样转义），否则会被 Markdown 拆成新列，门禁会报列数不符。

自动化单元格采用**受控词表 + 可选括号限定**：

- 受控词：`单元`、`集成`、`浏览器`、`HTTP`、`跨层契约脚本`、`静态`、`CI`、`纯函数`、`真实运行`、`启动失败`、`播放条件`、`手动探针`。
- 同义词归一：`源码契约`/`跨层契约` → `跨层契约脚本`；`静态检查`/`静态门禁`/`静态断言` → `静态`；`浏览器集成` → `浏览器`。
- 语法：多个声明用 `+`、`/` 或 `、` 分隔；每个声明 = 受控词 + 零个或多个括号限定（`（…）` 或 `(…)`）。括号内写行为说明或跨功能点交叉引用（如 `集成（浏览器渲染见 MD-05）`），括号外不得再写自由文本；跨功能点覆盖不得记到本功能点，统一写进括号交叉引用（例如 `集成（运行记录/无 302；旧 CLI 参数见 RUN-01/SET-01）`）。
- 可自动验证的映射（`check-feature-map.mjs` 实际校验）：
  - `单元` → 解析规范 frontmatter 的 `unit` 模块（`#[path]` 外部文件或内联 `mod {}`）必须存在且至少含一个 `#[test]`/`#[tokio::test]`；
  - `集成` → 该功能点集成场景存在（四份产物一一对应校验已覆盖）；
  - `浏览器` → 对应集成场景为 browser 场景（场景元数据 `browser !== false`；纯 CLI/HTTP 场景写 `browser: false` 时不得声明 `浏览器`）；
  - `跨层契约脚本` → `tests/check-source-contracts.mjs` 含该功能点 ID 的检查分组（按独立词匹配 ID）。
- 仅做受控词表/结构校验、不假装执行验证的词：`HTTP`、`静态`、`CI`、`纯函数`、`真实运行`、`启动失败`、`播放条件`（其中 `CI` 由 `.github/workflows/` 与 `run-all.sh` 执行，`静态` 指源码/构建静态检查）；`手动探针` 明确表示“未纳入自动化”，不能作为自动化证据。
- 表头缺 `自动化`、数据行不是 4 列、自动化列为空、括号未闭合、括号外自由文本、未知词、`浏览器` 与 `browser: false` 冲突、`跨层契约脚本` 无对应 ID 组、`单元` 模块无测试都会使门禁失败并指出功能点与行号；`--category <slug>` 只校验该大类的功能点。

## 夹具约定

- 一个功能点一个目录，固定 `README.md` + `root/`，不按日期/版本/Issue 命名。
- `README.md` 说明覆盖分支、动态生成内容、运行命令与规范链接。
- 多个功能点可以包含相同的小样例文件，但不要跨夹具目录引用；测试只依赖自己的夹具和临时生成的输入。
- 旧夹具内容只有在符合新功能分支时才复制/规范化复用，否则删除。

## 工程门禁

以下脚本属于工程质量门禁，不属于按功能重建的验收测试，继续保留并在 `run-all.sh` / CI 中运行：

- `npm --prefix web run typecheck`、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`
- `tests/check-doc-links.mjs`（跳过本地 `.logs` 台账与 `format-tools` 子模块，与 CI 干净检出计数一致）、`tests/check-doc-drift.mjs`（调用 Repowise `doc-drift --check`，只检查可解析的路径/链接/锚点/命令漂移且置信度 ≥0.70；不查反引号符号名与散文真伪；需本机或 CI 安装固定版本 Repowise，Linux `test` 与 `docs` job 运行，示例/历史引用用忽略标记）、`tests/check-css-baseline.mjs`、`tests/check-js-baseline.mjs`
- 图谱自检：`node --test tools/graph/arch-guard/test/*.test.mjs`（79 项；只记录结果确认已解析的目标，未解析/空 targets/截断输出不授予覆盖；`exclude_patterns`/private 路径的显式查询例外见 `tools/graph/arch-guard/README.md`）与 `node tools/graph/arch-index/selftest.mjs`（功能映射 + 18 个 authored CSS 表）；已接入 `run-all.sh` 与 CI。
- `tests/check-code-standards.mjs`（含 `tests/code-size-baseline.json`）
- `tests/check-feature-map.mjs`（功能、规范、夹具、单元、集成追踪；并校验分支矩阵 4 列结构、自动化列受控词表与 `单元`/`集成`/`浏览器`/`跨层契约脚本` 的可验证映射）
- `tests/check-source-contracts.mjs`（跨层源码契约：真实常量、回退/资源嵌入/安全不变量与固定文案；跨平台，CI Ubuntu + Windows）
- `tests/perf-source.mjs`、`tests/smoke-artifact.sh`、`tests/baseline-probe.mjs`
- BRW-10/11/12 搜索测试：单元 `tests/unit_browse.rs::search`（`tests/unit/browse/search.rs` + `include!("_search_streaming.rs")` + `include!("_search_limits.rs")`、`_search_dir_hits.rs`、`_search_scopes.rs`；共享 NDJSON 解析/事件断言/RecordingSink 辅助在 `tests/unit/browse/common.rs`）；集成 `tests/integration/browse/search.mjs`（BRW-10/11/12 三个场景，`_search-10-http.mjs`/`_search-10-ui.mjs`、`_search-11-http.mjs`/`_search-11-ui.mjs`、`_search-12-http.mjs`/`_search-12-ui.mjs`；BRW-10 的 `_search-10-ui.mjs` 在 `runBrw10Ui` 内调用 `_search-10-stream-ui.mjs` 的 `runBrw10Stream`，后者调用 `_search-10-stream-lifecycle.mjs` 的 `explicitSubmitLifecycle`，覆盖显式提交/标签页独立结果页、流式中止并缓存已收 partial、两页跨关闭/跳转/路由保留与重开恢复活跃页、flat 行/窗口化/记录恢复/失败重试/无键盘选行/长路径窗口/`locate:false` 打开（`large.txt`/`large.md` 为轻量源码页；`large.html` 的 `locate:false`/href 仅 HTTP 覆盖）；`_search-ndjson.mjs`/`_search-probe.mjs` 提供行级 NDJSON 解析与浏览器流控探针；`_search-10-pages.mjs` 已删除，`search.mjs` 仍 3 场景）；**双搜索按钮与空态文案**（初始空态含「按 Enter 或点击搜索」、无旧文案；左侧图标 `.gs-submit`（32×40/`aria-label`/`title`「搜索」/焦点回输入框）与右侧可见「搜索」`.gs-submit-text`（`action primary gs-submit-text`/`data-gs-submit-text`/文字「搜索」/桌面 40px、移动 44px/输入框之后/点击焦点回输入框）；空输入 Enter/两按钮无请求无导航；键盘提示「Enter 搜索 · Esc 关闭」）；**显式提交与标签页独立结果页**（只打字/清空不发请求、不中止当前流、不清当前结果/页缓存；流式中改草稿/清空不中止不清旧结果；切标签：先 `snapshotResults` 当前页（流式已收 N>0 的 partial 缓存为 `phase:"interrupted"`；settled/恢复页同样；0 命中在途不缓存）写入 `session.pages[previous]` 与 `savedPages[previous]`，流式中再 abort（不自动续搜）；目标页仅当缓存 query===当前输入 trim 时恢复（无请求、无选中、`scrollTop` 保持、非空/partial `data-state="results"`、partial 为「已找到 N…」无 loading 不自动续搜），否则空态并保留草稿；切回同 query 恢复 partial；名称/内容结果不混；切换永不自动搜索；草稿改后/清空后缓存不匹配不显示、改回缓存 query 可恢复；新搜索/带查询重试只清当前页缓存并替换（另一页保留）；空查询重试只清当前页；**两页结果页跨关闭/跳转/路由保留**（`closeSearch` → `persistForReopen`：活跃页含 partial、settled 0 命中/失败写入 `savedPages`/`session.pages`，另一页原样保留；`restoreScope` 活跃标签有旧缓存页则恢复该标签，否则另一页；`openSearch` 用 `savedPages` 初始化两页并恢复 `restoreScope` 页；重开恢复离开时活跃标签页（只看 `savedPages` 是否存在：活跃标签有旧缓存页即恢复该页，即使当前显示空态/草稿不匹配；仅活跃标签无旧缓存页才回退另一页；两页都无则默认名称空态）；未提交草稿/清空不改变页缓存）；整块失败与三种部分失败（断流/`error` 事件/网络错误）重试清零重来、空查询重试只清当前页、恢复部分失败后重试；恢复后 Enter 重搜）；**无键盘选行**（命中/流式/恢复无选中行/无 `aria-activedescendant`/行固定 `aria-selected="false"`；`↑`/`↓` 不选行；Enter 永远只搜索、不打开行/不跳页；行只点击/原生激活打开；键盘提示无 ↑↓/Enter 定位/Enter 打开）；名称长路径窗口 12/160（首可见命中完整保留、前后 `…`、`<mark>` 可见、`title` 完整路径、点击省略行仍定位父目录）；内容片段 24/280（首可见命中完整保留）；两范围都窗口化（共用 `.gs-list.gs-flat-list`、名称 `a.gs-item.gs-name-row`、内容 `a.gs-item.gs-flat-row`、`--gs-flat-row-h` 44/48、视口 ±6 行（无选中行）、DOM 恒定、摘要与窗口 DOM 用 `requestAnimationFrame` 合并、测试轮询可观测 DOM）；内容行固定三列（桌面 220/56/16、移动 104/40/8；snippet `minmax(0,1fr)`、`.gs-meta display:contents`、文件名右对齐 ellipsis、行号右对齐 tabular）；名称/内容恢复与标签页缓存都用数据快照（`items`/`rows` + `scrollTop` + `phase`，无 DOM/HTML 快照）；记录/缓存不含 `selected` 由源码契约/实现固定（浏览器只能观察恢复后无选中/无 `aria-activedescendant`）；恢复/缓存非空（含 partial）DOM `data-state="results"`（0 命中恢复 `no-results`、整块失败 `failure`）；输入框无 `maxlength`；浏览器流式中间态只用 `fetch` 流控探针延迟/暂停/放行真实响应 chunk、拒绝请求或在真实命中后断流/追加协议 `error`，不改生产实现、不重写事件。标签页缓存/切换规则由 `_search-10-ui.mjs`/`_search-10-stream-lifecycle.mjs`/`_search-12-ui.mjs` 覆盖；`_search-11-ui.mjs` 覆盖名称范围目录行与新空态/双按钮。 最终复跑：release 二进制 04:29:56；`node tests/run-feature.mjs BRW-10 BRW-11 BRW-12 --jobs 1` 三次干净复跑（180.5s / 180.6s / 181.2s）→ BRW-10 **312**（UI 192＝`_search-10-ui.mjs` 665 行/59 + `_search-10-stream-ui.mjs` 1152 行/84 + `_search-10-stream-lifecycle.mjs` 530 行/49，HTTP 120＝`_search-10-http.mjs` 629 行）、BRW-11 **68**（`_search-11-ui.mjs` 410 行/40 + `_search-11-http.mjs` 143 行/28）、BRW-12 **73**（`_search-12-ui.mjs` 460 行/50 + `_search-12-http.mjs` 117 行/23），合计 **453 passed / 0 failed / 0 zero-assertions**；`_search-ndjson.mjs` 265 行、`_search-probe.mjs` 529 行、`search.mjs` 34 行（仍 3 场景）、`_search-10-pages.mjs` 已删除；测试文件均在 1500 行上限内（最大 `tests/integration/plugins/format.mjs` 1496 行）。 关闭/重开 `restoreScope` 边界：只看 `savedPages` 是否存在（活跃标签有旧缓存页即恢复该页，即使当前显示空态/草稿不匹配；仅活跃标签无旧缓存页才回退另一页；都无则默认名称空态；「当前为空态但仍有旧 `savedPages` 页→恢复该旧页」子分支由实现/源码契约固定，集成测试未单独构造）。
- `tests/perf-search.mjs`：BRW-10/11/12 全局搜索的独立压测基准（真实 release 二进制 + 临时根：`small`（1,006 普通文件、268 条内容行命中、`progress` 500/1000）含隐藏/生成目录、>2 MiB 文件命中与 2 MiB 之后命中、260 行多行文件不截断与 `node_modules` 目录命中；`many` 5,200 文件全量行级流（5,200 行 `hit` + 10 `progress` + `done`）；覆盖行级 NDJSON item/事件字段、无搜索侧限制（查询/文件/行数/片段）、无自动停（5,200 行命中不截断）、`progress`（每 500 普通文件）到达耗时曲线、首条延迟/总耗时、大文件/2 MiB 后命中/260 行不截断、客户端中止后的中断响应与服务端恢复、内存/RSS、空查询 400 与 `scope=all`→`invalid_scope`；不接入 `run-all.sh`/CI，按需运行；性能敏感改动把实测数据写进验收说明/提交信息，用户要求时写入报告）
- `tests/perf-limits.mjs`：连接与并发限制的独立压测（真实 release 二进制；本地模式或 `tests/perf-limits-docker.sh` 的受限 Docker 容器；约 1,465 文件 / 738 MiB 真实数据集；空载基线、20 TPS 混合、并发扫值、过载与连接保护场景及合格线；7 个默认值 256 / 15 / 4 / 4 / 1 / 16 / 15 由 2C/2G 实测回填，1C/2G 与 1C/4G 不达标、最低支持配置为 2C/2G；用法与最近实测见 [`docs/testing/README.md`](../docs/testing/README.md)；不接入 `run-all.sh`/CI，按需运行）
- 依赖审计：`cargo audit` / `cargo deny check advisories licenses bans sources`

历史测试（按模块聚合的浏览器套件、golden、旧 Rust 集成测试、源码内嵌旧测试、旧夹具）已在功能维度重建时删除；不在这里维护旧编号或旧链接。
