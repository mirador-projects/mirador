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
# 先构建 release 二进制：run-feature 优先使用 target/release/mirador，不先构建会测到旧二进制
cargo build --release --locked

# 单个功能 / 小类 / 大类 / 全部
node tests/run-feature.mjs RUN-10
node tests/run-feature.mjs runtime/ops
node tests/run-feature.mjs runtime
node tests/run-feature.mjs
node tests/run-feature.mjs --list
node tests/run-feature.mjs RUN-10 --jobs 1   # 复现行为或偶发问题时单并发

# 一条命令：静态门禁 → release 构建（--build 时）→ 局部单测 → 功能集成（<ID> 可换功能点/小类/大类；不带 --build 时只使用已有的 target/release/mirador）
bash scripts/dev-fast.sh <ID> --build

# 只跑某个功能大类的 Rust 测试
cargo test --test unit_runtime --locked --features test-support

# 校验并重建功能索引
node tests/check-feature-map.mjs
node tests/check-feature-map.mjs --write

# 文档一致性（全局入口文档的计数/版本/契约示例/命令引用/遗留措辞）
node tests/check-doc-consistency.mjs

# 跨层静态契约（真实常量、回退、资源嵌入/安全不变量与固定文案）
node tests/check-source-contracts.mjs

# 架构门禁（分层/依赖/环/共享词汇；零违规）
node tests/check-architecture.mjs
```

改完代码后跑集成测试前先执行 `cargo build --release --locked`：`node tests/run-feature.mjs` 与 [tests/support/runtime-contract.mjs](support/runtime-contract.mjs) 都优先使用 `target/release/mirador`（其次 `target/debug/mirador`），二进制已存在时不会重新构建，直接运行会静默测到旧二进制。`bash scripts/dev-fast.sh <ID> --build` 会先做 release 构建再跑局部验证；不带 `--build` 时只检查 `target/release/mirador` 是否存在。

Rust 单测/契约测试、clippy 与 msrv check 统一带 `--features test-support`；生产 `cargo build --release --locked` 不带该 feature。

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

### 测试支持与协议边界

- `tests/support/harness.mjs` 是兼容门面，导出名/签名与拆分前完全一致；实现按职责拆在 `tests/support/harness/{common,checker,http,proc,runtime,settings,browser,pty,tls}.mjs`（`common` 路径/通用工具、`checker` 断言、`http` 轮询/请求、`proc` 起停与夹具复制、`runtime` 记录发现/刷新、`settings` 设置链接、`browser` Chrome/CDP/loading、`pty` Expect、`tls` 证书）。集成场景从 `harness.mjs` 门面导入；`harness.mjs` 内部与部分支持脚本（`runtime-contract.mjs`、`layout.mjs`、`harness/*.mjs`）直接相互导入。
- 运行时/设置进程协议集中在 `tests/support/runtime-contract.mjs`：`mirador instances --json` 的行校验与端口/行键（`readInstancesJson`/`parseInstancesJsonOutput`/`assertInstanceRow`/`instanceRowToRecord`/`instanceRowPort`/`instanceRowKey`）、`settings-link --json` 机器协议解析（`parseSettingsLinkJson`）、`settings.toml`/`settings-link.toml` 的扁平 TOML 与 `[roots]` 解析（`parseTomlValue`/`parseTomlFlat`/`parseRootBlocks`，只解析用户配置/链接文档，不解析运行记录）、stop/锁/ready/restart 路径命名（`runtimeRecordPath`/`instanceLockPath`/`settingsProcessLockPath`/`unitSettingsLockPath`/`globalSettingsProcessLockPath`/`unitSettingsStopPath`/`settingsStopPath`/`globalSettingsStopPath`/`settingsReadyPath`/`restartRequestPath`）。协议不匹配统一抛 `RuntimeProtocolError`（消息含命令/来源与 `protocol mismatch`），不再退化为启动超时。
- **运行时发现与刷新全部走 `mirador instances --json`**：`instances --json` 公开 `unit`/`code`/`profile`/`pid`/`started_unix`/`version`/`main_origin`/`main_port`/`settings_origin`/`settings_port`/`settings_started`/`settings_link_command`/`config_dir`/`config_id`/`settings_path`/`lock_path`/`default_root`/`root`/`roots`。`startServer` 用行匹配新进程（在共享配置目录先快照既有行，避免误认同名旧单元），以 `main_origin`/`config_dir`/`settings_origin` 作为端口、配置路径与设置 origin 的来源；`readRuntimeRecords`/`refreshServerRecord`/`newSettingsLink` 直接消费 JSON 行（`instanceRowToRecord`），并与 `settings-link --json` 的链接 origin 交叉校验；harness 不读取私有运行记录 TOML。
- **运行记录只通过公开协议观察**：`startServer`/`refreshServerRecord`/`newSettingsLink`/`readRuntimeRecords` 与运行时场景的启动确认、字段断言、重启码变化和清理判定全部走 `mirador instances --json`；场景辅助 `readInstanceRows`/`readRecords`/`readRecord` 由 JSON 行派生（字段与 `instanceRowToRecord` 一致），不读取、不解析私有 `run/<code>.toml`。私有运行记录 TOML 解析器（`parseRuntimeToml`/`readRuntimeTomlRecords*`/`assertRuntimeRecord`）与 `effectiveRoots` 原始形状断言已删除；清理/重启的磁盘副作用仍以可观察结果断言（`instances --json` 列表、重启请求文件、运行记录/锁文件的清理结果），路径命名统一在 `runtime-contract.mjs`。
- **settings-link JSON 机器协议**：`mirador settings-link --json`（运行单元与 `--global` 均支持）输出 `{link, origin, expires_unix, expires_label}`；`runtime-contract.mjs::parseSettingsLinkJson` 校验字段合法且 `origin` 与链接 origin 一致。harness 的 `runSettingsLinkCommand` 始终追加 `--json` 并只用 JSON 解析；`newSettingsLink` 以 `instances --json` 的 `settings_origin` 交叉校验链接 origin。所有调用点（含 `tests/integration/plugins/_support.mjs::issueSettingsLink`）均走 `--json`；legacy 中文输出解析器已删除。
- **行为边界/非目标（无停止子命令）**：产品没有停止子命令，属于产品非目标；停止请求走信号、停止文件与锁协议：harness 的 `stop()` 用信号终止主进程并等待退出；只要启动过运行单元设置进程或全局设置进程，`stop()` 就写 `run/<code>.settings.stop` / `run/global-settings.settings.stop`，并轮询 `run/locks/settings-<code>.lock` / `run/locks/settings-global-settings.lock` 直到设置进程退出，再清理临时配置目录；`keepSettings:true` 保留设置进程与目录供场景随后断言。路径全部由 `runtime-contract.mjs` 命名（`unitSettingsStopPath`/`globalSettingsStopPath`/`settingsProcessLockPath`/`globalSettingsProcessLockPath`）；不把固定 sleep 当同步手段。停止文件命名或锁协议变化时只改 `runtime-contract.mjs` 与 harness。
- `tests/support/harness-selftest.mjs` 是离线自测（无二进制/Chrome/网络、不写仓库）：验证门面导出名集合、`t.eq`/`t.includes`/`t.excludes` 诊断参数、settings TOML 与 `instances --json`/`settings-link --json` 协议解析与协议错误、stop/锁路径命名、共享布局/fixture 规则与 `copyFixture` 清理。运行：`node tests/support/harness-selftest.mjs`（已接入 `tests/run-all.sh` 的 `test harness selftest` 步骤与 CI 的 `Test harness selftest` 步骤）。

## 单元/契约测试约定

- 每个大类一个 Cargo 测试目标：`tests/unit_<category>.rs`，用 `#[path = "unit/<category>/<subcategory>.rs"] mod <subcategory>;` 引入小类文件。
- 每个功能点在小类文件中有一个 `mod <feature_module>`（例如 `mod run_10_instances_output`），与规范 frontmatter 的 `unit` 字段一致。
- 纯函数/类型/渲染/编码/配置/插件宿主等优先在 Rust 层覆盖分支；HTTP 路由与浏览器交互在集成场景覆盖。
- 单元测试可以直接构造公开类型、调用公开函数、读临时目录；不得修改仓库文件。
- 共享测试辅助放同目录 `common.rs`/`support.rs`/`harness.rs` 或 `tests/support/`（Rust 辅助）；新增辅助模块不改 feature 模块名与规范 frontmatter 的 `unit` 路径。跨类别运行时装配辅助集中在 `tests/support/runtime_fixture.rs`（`snapshot`/`runtime_settings`/`runtime_context`/`location`）：只从显式入参构造 `RunningState`/`RuntimeSnapshot`/`RuntimeSettings`/`RuntimeContext`，不读环境或配置目录，4 个 in-process harness（`settings/page/harness.rs`、`ui/shell/common.rs`、`security/http/common.rs`、`runtime/ops/support.rs`）保留各自的 roots/port/TLS/csrf/位置差异。生产 `RunningState`/`RuntimeSnapshot`/`RuntimeSettings` 字段全部私有，只经窄构造器与访问器读写（`RunningState::new/roots/main_port`、`RuntimeSnapshot::new/startup/effective/set_effective/running/listening_tls/default_root`、`RuntimeSettings::new/snapshot/csrf/settings_sessions/restart/instance/save_lock`）；仅测试需要的更新入口（`RuntimeSnapshot::set_listening_tls`）由 opt-in 的 `test-support` feature 门控。`AppState` 字段全部私有，处理者经 `src/http/state.rs` 的窄访问器方法访问；测试通过 `src/test_support/` 访问内部 API，生产构建不包含该模块（`src/lib.rs` 注释记录）。
- `ArchiveStore` 的解压缓存：生产默认在系统临时目录下创建一次性 `mirador-archive-*` 根，临时根与每个归档解压目录均为 0700，根内持 `.mirador-owner.lock`（`try_lock`），首次建根前在所选基目录执行 24h 陈旧根清理。测试通过受控入口注入隔离临时根：`ArchiveStore::with_limits_in`（显式基目录；`with_limits_and_admission_in` 可共享 admission）与 test-support 的 `ArchiveStore::isolated`/`with_limits_isolated`/`with_limits_and_admission_isolated`（store 自持基目录，drop 时清理）；`AppState::with_isolated_archive_temp`（test-support）让单测路由状态使用隔离根，生产 `AppState` 构造保持默认系统临时目录。单测的 `ArchiveStore` 与 `AppState` 状态辅助均走隔离根，不向系统临时目录顶层写 `mirador-archive-*`；`arc_03_budget_cache_errors` 锁定注入基目录、临时根/解压目录 0700、owner lock 与 24h 清理规则。
- `unit_plugins` 用 `PluginHostEnv` 显式注入 config/PATH/HOME/插件目录与 formatter 环境，测试不读写进程环境；`unit_settings` 配置用例直接调用显式目录 API（`config_dir_from`/`prepare_config_dir_from` 与 `*_in`），只有空白 `MIRADOR_CONFIG_DIR` 回退 `ProjectDirs` 保留唯一 `#[ignore]` 子进程 helper（`config/_probe.rs` + `_isolated_env.rs`，`MIRADOR_TEST_ISOLATED` 标记，不能单独运行）。
- runtime 共享测试辅助集中在 `tests/unit/runtime/_shared.rs`（在 `tests/unit_runtime.rs` 挂载为 `mod shared`）：TTY 表格解析/显示宽度（`TTY_HEADERS`、`display_width`、`parse_table_cells`、`parse_stacked`）、`RuntimeRecord` 参数化构造器（`RecordSpec`，`record` 提供默认生命周期记录）、`sha256_hex`、`touch`/`minimal_root`，以及 RUN-05/RUN-09 共用的重启请求往返与活/死清理断言。`cli/support.rs`、`ops/support.rs` 只保留子类解析/运行时设置辅助并再导出共享 helper；新增 runtime 辅助放 `_shared.rs`，不要复制 TTY 解析、哈希或记录字段。RUN-05/RUN-09 的 `restart_request_round_trip_and_take_removes_the_file`、`cleanup_preserves_*` 测试名保留，断言体共用 `_shared` 中的函数。
- 只验证服务器渲染/路由且需要关闭某个内置插件的测试，用 `tests/support/plugin_host.rs::formatters_disabled` 构造无宿主读取的 host（内置站点功能固定常开），不要调用 `PluginHost::load`；插件组合、诊断和真实 `plugins.toml`/PATH 行为仍由 `unit_plugins` 的显式 `PluginHostEnv` 测试与集成场景覆盖。
- **本机测试前置工具**：`expect`（RUN-10 TTY 探针，Linux/macOS）、`7z`/p7zip-full（ARC-03 真实高字典与加密/构造名归档生成；缺失时用例显式失败，CI Linux job 安装 `expect p7zip-full`）、CJK 字体（UI-02/UI-13 等中文长名的换行与截断断言按字体度量，Linux 需安装中文字体如 `fonts-noto-cjk`；CI Linux job 已安装）、Chrome/Chromium（浏览器集成，`CHROME` 可指定路径）、`cargo audit`/`cargo deny`（全量依赖审计）。真实 `rustfmt` 缺失时 PLG-06 大文件用例显式失败。
- 静态契约分层：行为可观测的页面 DOM/HTTP/路由/导出行为与文案由集成场景、服务端行为断言或 Node 纯函数行为断言覆盖，不再逐字断言生产源码；只有行为测试难以稳定观察、但跨 Rust/TS/CSS 不能静默漂移的事实才进入 [`check-source-contracts.mjs`](check-source-contracts.mjs)（跨平台、只用 Node `fs`/`path`，逐项 PASS/FAIL、失败非零退出，在 `run-all.sh` 与 CI 的 Ubuntu/Windows `test` job 运行）：真实计时/尺寸常量（尤其集成会缩短或只能近似观测的计时器）、安全/CSP 与内部标记边界、资源嵌入/构建入口与样式表级联顺序、旧内核回退（`@supports`/打印）、单一来源委托、app 级服务所有权与少量行为测试覆盖不到的固定文案。模块分层、依赖方向、环、glob、重导出、共享词汇与 DOM 契约登记（R-VOCAB-04：字面 class/id/data-* 选择器与 data-* 属性名必须登记在 `web/src/contracts/dom.ts`，禁止直接 `dataset.*` 访问）由 [`check-architecture.mjs`](check-architecture.mjs) 覆盖（R-RUST/R-TS/R-VOCAB，零违规、无基线/无例外/无警告放行），不再在源码契约脚本重复。私有函数签名、内部变量、实现表达式、大段模板/分支字面量、压缩 CSS 与已由行为测试覆盖的 DOM/文案原则上不作为契约；当前保留的源码接线断言包括 MED-02 host 幂等/class、`app-shell` 错误页 `islands: contract.islands`、`app.ts` 共享岛运行时装配（`createIslandRuntime`/`bootLegacy`/`bootShell`）、SRC-04 防抖调用 `setTimeout(run, 120)`、SRC-02 共享阈值赋值 `const MAX_HIGHLIGHT_CHARS = HIGHLIGHT_SKIP_CHARS;`、EXP-03 表格运行时 `assetUrl('tablelayout.js', assetVersion())`、UI-10 单共享运行时/无重复单例清单检查；以及 `ui_12_shell_contract.rs` 的 5 个源码级契约测试（51 条断言，用于跨层契约消费/boot 分流/root 语义；HTTP 与浏览器断言保留）。新增契约前先确认行为测试是否已覆盖。
- `check-source-contracts.mjs` 当前按功能分组（**66 项检查**，以 `node tests/check-source-contracts.mjs` 输出为准）：CSS（authored 样式表全部进入构建、16 项完整导入顺序、`roots.css` 保持最后且在 `settings.css` 之后、roots 选择页 `100vh→100dvh` 与 `color-mix` 的 `@supports` 回退、`roots.css` 的 `env(safe-area-inset-*)` 偏移）、UI-07（导航无固定超时由集成的 900ms 延迟与 15000ms 计时器探针验证；文件夹打包/格式化/导出固定超时已移除，改由取消行为集成覆盖）、EXP-02（进度合并间隔 `PROGRESS_MIN_INTERVAL_MS=80` 与 detail 上限 `PROGRESS_DETAIL_MAX_CHARS=72` 常量；合并/截断/单调/单行省略由 `_web-pure.mjs` 与浏览器断言覆盖）、SRC-02（1500px 懒高亮边距、共享 256K 阈值复用、`content-visibility` 的 `@supports` 与打印恢复回退；Worker 无固定超时由集成覆盖）、SRC-04（120ms 查找防抖、3000ms 复制反馈、2400ms toast、1024 行/8 块 minimap 缓存）、SRC-01（统一文件类型登记表唯一来源：消费者委托、旧内联表不回流）、BRW-08（150ms 悬停预热阈值）、BRW-10（行级流式 NDJSON 与去搜索限制：内容 `hit` 为 `{kind:"line",path,line,text,href,locate}`，`text` 完整物理行；`PROGRESS_EVERY_FILES=500`、`STREAM_BUFFER=16`、`Body::from_stream`、`tx.is_closed()`；已删除的搜索限制（`MAX_QUERY_CHARS`/`MAX_FILE_BYTES`/`MAX_LINES_PER_FILE`/`SNIPPET_CHARS`/`query_too_long`/`QueryTooLong`）与分页/游标/预算/all 兼容不回流（`cursor.rs` 不存在、`hasMore`/`nextCursor`/`invalid_cursor`/`SearchScope::All` 等不出现、缺省 scope 为 `name`、`all`→`invalid_scope`）；大文本分块流式读取与 `--max-preview` `locate:false`；前端（拆分在 `web/src/global-search/index.ts`/`stream.ts`/`saved.ts`/`session-types.ts`/`state.ts`/`view.ts` 与 `view/**`，断言按模块语料检查）**显式提交 + 单共享输入 + 每标签各自上次结果页/关闭重开恢复最后停留标签**（`submitSearch`/右侧文字按钮 `.gs-submit-text` click/输入框 Enter/Retry 才搜索；无 `input` 监听/防抖/定时器；`savedPages: {} as Partial<Record<SearchScope, SavedSearch>>`、`lastScope: null as SearchScope | null`、`persistForReopen(session);`、`function persistForReopen(`、`savedPages[session.scope] = saved;`、`delete searchState.savedPages[session.scope];`、`const scope: SearchScope = searchState.lastScope ?? 'name';`、`shell.input.value = saved?.query ?? '';`；`switchScope` 必须含 `cancelRequest(session);`/`snapshotResults(session)`/`searchState.savedPages[previous] = saved;`/`const cached = searchState.savedPages[scope];`/`restoreSearch(session, cached);`/`renderEmpty(session.shell, scope);` 且不得含 `shell.input.value`/`cached.query`/`startRequest(`；`snapshotResults` 只有查询为空才返回 null、不因 `phase === 'interrupted'` 返回 null；`persistForReopen` 保存活跃页并置 `searchState.lastScope = session.scope;` 且不 `delete`；客户端不得含 `restoreScope`/`session.pages`/`session.lastScope`/`cached.query === query`/`searchButton`/`DATA_ATTRS.gsSearch`/`data-gs-search`/`lastSnapshot`/`saveSnapshot`；`dom.ts` 无 `data-gs-search`、保留 `gsSubmitText: 'data-gs-submit-text'`；只保留右侧 `action primary gs-submit-text` 按钮；`search.css` 无 `.gs-submit {`/`.gs-submit:focus-visible`、含 `.gs-field .gs-submit-text {`；文案 `Enter 搜索 · Esc 关闭`、「按 Enter 或点击搜索，」；增量流读取/滚动锚定/两范围窗口化/数据快照/固定三列/名称路径窗口/无键盘选行/无 Enter 打开）。
- 应用壳/错误页/岛协议/共享 URL 与根名校验的跨层契约由 `tests/unit/ui/interaction/ui_12_shell_contract.rs` 覆盖：HTTP 断言直出页与外壳共享 chrome/根属性/顶栏/面包屑（含多根）、外壳错误页模板与服务端错误页正文一致、错误页清单由 `page_islands` 派生；同时对客户端契约消费（`data-shell-chrome`、错误页模板、共享资产 URL/内部标记 helper、根名校验模块）、`bootStandalone` 分流与岛 `root()`/单例清理语义做源码级契约。浏览器行为分别由 `tests/integration/ui/_interaction-12.mjs`（失败导航错误页兜底与恢复）和 `_island-runtime.mjs`（清单列出但 `root()` 缺失的诊断）覆盖；文案与常量取值仍以规范与真实运行结果为准。
- UI shell 的 authored CSS 断言位于 `tests/unit/ui/shell/`：这些断言只读 `web/src/styles/*.css`（按 `web/src/app.ts` 的实际导入顺序拼接，不手写文件清单），锁定可读选择器、级联顺序与无障碍/移动断点契约；`ui_06`/`ui_09`/`ui_10`/`ui_12` 另有对嵌入产物 `app_css()` 的压缩规则断言。
- CSS 级联与声明所有权由 `tests/check-css-baseline.mjs` 严格强制（18 个 authored 样式表）：在线 head/离线包/单文件导出同序、`roots.css` 最后；同一 `(上下文, 选择器, 属性)` 只能有一个有效声明（零跨文件/同文件覆盖，无预算；仅同文件 `vh→dvh` 回退）；无死 token；vendored `markdown.css` 无死规则。两类的可观测行为由真实 Chrome 集成（UI-02/03/04/05/06/09/10/12）、`check-css-baseline.mjs` 的语法/回退/色板门禁与 `check-source-contracts.mjs` 的 `@supports`/打印/级联顺序契约共同保护。UI-01/UI-13 的源码字符串测试、UI-11 的 `include_str!` 源码断言与 MED-03 的压缩 `app.js`/`app.css` 匹配已删除，行为分别由浏览器场景（`_shell-01`/`_shell-13`/`_interaction-11`/`_preview-med03`）、服务端渲染 HTTP 断言与 MED-03 剩余的控制协议窄契约（`data-media` 动作名与可访问标签）覆盖。
- **裸等待计数**：裸 `await page.waitFor` 的当前数量以 `node tests/check-doc-consistency.mjs --stats` 实时统计输出为准（不写死文档数字）；现有等待均给超时并在关键同步点把结果纳入断言，新增等待优先 `mustWaitFor` 或把结果纳入断言；`_view-src02.mjs` 的恒超时死等待已修复并断言。
- **行为边界/非目标（搜索无限制/无预算/无自动停）**：全局搜索不再有任何搜索侧限制（查询长度、文件大小、每文件行数、行文本长度、结果数）或文件数/时间预算、结果上限或 `hasMore`/`nextCursor` 分页字段：`query_too_long` 与 `MAX_QUERY_CHARS`/`MAX_FILE_BYTES`/`MAX_LINES_PER_FILE`/`SNIPPET_CHARS` 已删除；`GET /_search` 只返回一条 `application/x-ndjson` 流，扫描自然结束或客户端断开（body 丢弃 → `tx.is_closed()`）才停止；名称范围全树排名后连续发 hit、内容范围按 walk 发现顺序逐文件、文件内行号升序、命中即发**行级** `hit`（`kind="line"`，`text` 完整物理行、无 `lines[]`/`lineCount`），大文本分块流式读取、超过 `--max-preview` 的内容行 `locate:false` 打开普通文件页不定位（Markdown/文本/源码为轻量源码页顶部、不渲染 `.markdown-body`；HTML/XHTML 为原始文档）；名称与内容两个范围都窗口化（只渲染视口 ±6 行、无选中行、DOM 恒定），完整数据保留在 JS 数组、记录按数据快照恢复（无 `selected`）。搜索前端只由显式提交发起（Enter/右侧可见「搜索」`.gs-submit-text`/重试；左侧图标 `.gs-submit` 已删除；空词无请求、焦点回输入框；输入/清空零请求、不中止当前流、不清当前结果、不改页缓存）；**只有一个共享输入框**，打字、清空、切标签都不触发搜索、不清空输入、不改已存结果；**两个范围标签各自只存自己上一次搜索的结果页**（模块级 `savedPages` 按 scope 各一页：`query`/`scope`/`items|rows`/`total`/`scrollTop`/`phase`/`failure`；`session.pages`/`restoreScope`/`lastSnapshot`/`saveSnapshot` 已删除）：切标签先 `snapshotResults` 当前页（流式中断页不论 0 命中或 N>0 都缓存为 `phase:"interrupted"`；settled/恢复页同样；空页不写）写入 `savedPages[previous]`，流式中再 `cancelRequest` abort（不自动续搜），目标页存在即恢复（无请求、无选中、`scrollTop` 保持；**不按输入词过滤**；partial 为「已找到 N…」、0 命中中断页为「已找到 0…」结果框架，无 loading/无重试、列表空、footer 可见），否则显示该标签空态；**输入框在切换前后完全不变**；切换永不自动搜索、名称/内容不混；新显式搜索/带查询重试只清当前页缓存并替换（另一页保留）；空查询重试只清当前页；**两页结果页跨关闭/跳转/路由保留**（`closeSearch` → `persistForReopen`：保存活跃页（无页则只记录 `lastScope`）写入 `savedPages`，另一页原样保留，`lastScope = session.scope`；`openSearch` 按 `lastScope ?? "name"` 恢复最后停留标签（该标签有页则恢复该页、输入框初始化为其 query；无页则显示该标签空态、输入框为空，**不回退另一标签**）；输入框初始化为恢复页 `query`（无页为空）；之后切标签不改输入框；整页刷新清空）；无 ↑↓ 选行/无 Enter 打开/无 `aria-activedescendant`/行选中样式，行只点击或原生激活打开；键盘提示「Enter 搜索 · Esc 关闭」、空态按 Enter 或点击搜索；名称行路径 12/160 窗口 + `title` 完整路径，内容片段 24/280。性能以独立压测 `tests/perf-search.mjs`（大根首条延迟/总耗时/progress 耗时曲线/大文件与 2 MiB 之后命中/260 行不截断/5,200 行流/中断响应与服务端恢复/内存 RSS）记录，不接入 `run-all.sh`/CI；不靠固定预算截断。跨层只固定常量、行级 NDJSON 协议/负向残留、增量读取/滚动锚定、显式提交（仅右侧搜索按钮，无左侧图标）/单共享输入 + 每标签各自上次结果页/关闭重开恢复最后停留标签（`savedPages`/`lastScope`/`persistForReopen`、无 `restoreScope`/`session.pages`/`session.lastScope`/`cached.query`/`searchButton`/`data-gs-search`/`lastSnapshot`/`saveSnapshot`）/无键盘选行、两范围窗口化/数据快照、固定三列与名称路径窗口/提示文案事实（`check-source-contracts.mjs` 的 BRW-10 分组含前端 flat 行/窗口化/文案断言；当前整套 66 项，项数与检查名以脚本输出为准）。
- **夹具约束（CRLF）**：`*crlf*` 夹具字节为真实 CRLF，`.gitattributes` 为 `-text`；`git ls-files --eol` 已为 `i/crlf w/crlf attr/-text`。修改这些文件时保持真实 CRLF 并以 `git add` 加入索引，不改 `.gitattributes`。
- 不新增生产代码仅为了测试；如果行为有疑问，先以实际运行结果为准并修复；确属产品非目标的，经用户确认后写入规范的「行为边界/非目标」，不得把疑问记为未决项。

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

正文固定包含 `## 行为`、`## 分支矩阵`（至少两行数据）、`## 验证映射`；可加 `## 实现入口`、`## 行为边界/非目标`。文档基于当前代码与实测行为编写，不引用旧文档作为事实来源。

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

- `npm --prefix web run typecheck`、`cargo fmt --check`、`cargo clippy --all-targets --locked --features test-support -- -D warnings`
- `tests/check-doc-links.mjs`（跳过本地 `.logs` 台账与 `format-tools` 子模块，与 CI 干净检出计数一致）、`tests/check-doc-drift.mjs`（调用 Repowise `doc-drift --check`，只检查可解析的路径/链接/锚点/命令漂移且置信度 ≥0.70；不查反引号符号名与散文真伪；需本机或 CI 安装固定版本 Repowise，Linux `test` 与 `docs` job 运行，示例/历史引用用忽略标记）、`tests/check-css-baseline.mjs`、`tests/check-js-baseline.mjs`
- `tests/check-doc-consistency.mjs`（全局入口文档的计数/版本/契约示例/命令引用/遗留措辞；事实来自 feature-map、`web/src/contracts/*.json` 与实际脚本/文件；不依赖 Repowise；已接入 `run-all.sh`、`scripts/dev-fast.sh` 与 CI 的 `test`/`docs` job）
- 图谱工具自检：`node tools/graph/arch-index/selftest.mjs`（功能映射 + 18 个 authored CSS 表）；已接入 `run-all.sh` 与 CI。Repowise 与 arch-index 是开发辅助工具（代码定位、影响面、风险、文档引用漂移、功能/CSS 映射），不是架构门禁或验收依据；架构合格由 `tests/check-architecture.mjs`、严格静态门禁与测试判定。
- `tests/check-architecture.mjs`（确定性架构门禁：Rust 五层分层与模块树/兄弟环/glob/重导出/状态访问、TS 分层/严格零环/构建入口可达/CSS 所有权、共享契约词汇；零违规、无基线/无例外/无警告放行；已接入 `run-all.sh`、`scripts/dev-fast.sh` 与 CI `test` job）
- `tests/check-code-standards.mjs`（生产/测试文件与生产函数超限直接失败；无基线、无更新/增长开关）
- `tests/check-feature-map.mjs`（功能、规范、夹具、单元、集成追踪；并校验分支矩阵 4 列结构、自动化列受控词表与 `单元`/`集成`/`浏览器`/`跨层契约脚本` 的可验证映射）
- `tests/check-source-contracts.mjs`（跨层源码契约：真实常量、回退/资源嵌入/安全不变量与固定文案；当前 66 项检查；跨平台，CI Ubuntu + Windows；架构依赖门禁见 `check-architecture.mjs`）
- `tests/perf-source.mjs`、`tests/smoke-artifact.sh`、`tests/baseline-probe.mjs`
- BRW-10/11/12 搜索测试：单元 `tests/unit_browse.rs::search`（`tests/unit/browse/search.rs` + `include!("_search_streaming.rs")` + `include!("_search_limits.rs")`、`_search_dir_hits.rs`、`_search_scopes.rs`；共享 NDJSON 解析/事件断言/RecordingSink 辅助在 `tests/unit/browse/common.rs`）；集成 `tests/integration/browse/search.mjs`（BRW-10/11/12 三个场景，`_search-10-http.mjs`/`_search-10-ui.mjs`、`_search-11-http.mjs`/`_search-11-ui.mjs`、`_search-12-http.mjs`/`_search-12-ui.mjs`；BRW-10 的 `_search-10-ui.mjs` 在 `runBrw10Ui` 内调用 `_search-10-stream-ui.mjs` 的 `runBrw10Stream`，后者调用 `_search-10-stream-lifecycle.mjs` 的 `explicitSubmitLifecycle`，覆盖显式提交/单共享输入/每标签各自上次结果页、流式中断（含 0 命中）缓存、关闭重开恢复最后停留标签且不回退、两页跨关闭/跳转/路由保留、flat 行/窗口化/记录恢复/失败重试/无键盘选行/长路径窗口/`locate:false` 打开（`large.txt`/`large.md` 为轻量源码页；`large.html` 的 `locate:false`/href 仅 HTTP 覆盖）；`_search-ndjson.mjs`/`_search-probe.mjs` 提供行级 NDJSON 解析与浏览器流控探针；`_search-10-pages.mjs` 已删除，`search.mjs` 仍 3 场景）；**仅右侧搜索按钮与空态文案**（初始空态含「按 Enter 或点击搜索」、无旧文案；`.gs-submit` 与 `data-gs-search` 不存在、字段只有 `gs-input` 与 `.gs-submit-text`；右侧可见「搜索」`.gs-submit-text`（`action primary gs-submit-text`/`data-gs-submit-text`/文字「搜索」/桌面 40px、移动 44px/输入框之后/点击焦点回输入框）；空输入 Enter/右侧按钮无请求无导航；键盘提示「Enter 搜索 · Esc 关闭」）；**显式提交与单共享输入/每标签各自上次结果页**（只打字/清空不发请求、不中止当前流、不清当前结果/页缓存；流式中改草稿/清空不中止不清旧结果；名称搜「星舟」→切内容（输入框仍「星舟」）→内容搜 `page`（无结果）→切回名称：输入框仍为 `page`、名称显示「星舟」旧结果、内容页仍是自己的 no-results；在名称按 Enter 才用当前共享输入替换名称页、内容页保持；切标签前后 `input.value` 完全不变；切标签先 `snapshotResults` 当前页（流式已收 N>0 的 partial 与 0 命中中断页都缓存为 `phase:"interrupted"`；settled/恢复页同样；空页不写）写入 `savedPages[previous]`，流式中再 abort（不自动续搜）；目标页存在即恢复（无请求、无选中、`scrollTop` 保持、`data-state="results"`；partial 为「已找到 N…」、0 命中中断页为「已找到 0…」无 loading/无重试、列表空、footer 可见，不自动续搜），否则空态；不按输入词过滤；名称/内容结果不混；切换永不自动搜索；新搜索/带查询重试只清当前页缓存并替换（另一页保留）；空查询重试只清当前页；**关闭重开**（`closeSearch` → `persistForReopen`：活跃页含 0 命中/N>0 中断页、settled 0 命中/失败写入 `savedPages`，另一页原样保留，`lastScope = session.scope`；`openSearch` 按 `lastScope ?? "name"` 只恢复该标签页，输入框从恢复页 query 初始化（无页为空），无页显示该标签空态、不回退另一标签；两页都可切回；整页刷新清空；未提交草稿/清空不改变页缓存）；整块失败与三种部分失败（断流/`error` 事件/网络错误）重试（保留已收行 + 底部失败行/整块失败；带查询重试只清当前页；空查询重试只清当前页并回当前标签空态）；**无键盘选行**（`↓`/`↑` 不改 `aria-activedescendant`、无选中行/无活动项；Enter 永远只搜索、不打开行/不跳页；行只点击或原生激活打开）；名称长路径窗口 12/160 + `title` 完整路径；内容 flat 行固定三列（桌面 220/56/16、移动 104/40/8；snippet `minmax(0,1fr)`、`.gs-meta display:contents`、文件名右对齐 ellipsis、行号右对齐 tabular）与窗口化、移动端 390/320、平板竖屏 768×1024、手机横屏 844×390 紧凑模式（右侧搜索按钮 44px、无左侧图标、无横向溢出、每端 ≥5 条；桌面固定 520px、1440×600 矮窗口 496px）、弹窗固定高度与多端响应式（`layoutAndResponsive`）、深色/打印/减动效、`locate:false` 打开模式与源码行跳转蓝带/命中黄底；内容行一次性跳转（落地 `replaceState` 去 hash、蓝带/黄底 2.4 秒后自动清除且滚动稳定、刷新不重播、新标签/粘贴带范围 hash 首次仍生效、普通 `#L` 回归）与格式化视图 2.4 秒内继承范围高亮（PLG-06）；`tests/perf-search.mjs` 独立压测（不接入全量门禁）。
- `tests/perf-search.mjs`：BRW-10/11/12 全局搜索的独立压测基准（真实 release 二进制 + 临时根：`small`（1,006 普通文件、268 条内容行命中、`progress` 500/1000）含隐藏/生成目录、>2 MiB 文件命中与 2 MiB 之后命中、260 行多行文件不截断与 `node_modules` 目录命中；`many` 5,200 文件全量行级流（5,200 行 `hit` + 10 `progress` + `done`）；覆盖行级 NDJSON item/事件字段、无搜索侧限制（查询/文件/行数/片段）、无自动停（5,200 行命中不截断）、`progress`（每 500 普通文件）到达耗时曲线、首条延迟/总耗时、大文件/2 MiB 后命中/260 行不截断、客户端中止后的中断响应与服务端恢复、内存/RSS、空查询 400 与 `scope=all`→`invalid_scope`；不接入 `run-all.sh`/CI，按需运行；性能敏感改动把实测数据写进验收说明/提交信息，用户要求时写入报告）
- `tests/perf-limits.mjs`：连接与并发限制的独立压测（真实 release 二进制；本地模式或 `tests/perf-limits-docker.sh` 的受限 Docker 容器；约 1,465 文件 / 738 MiB 真实数据集；空载基线、20 TPS 混合、并发扫值、过载与连接保护场景及合格线；7 个默认值 256 / 15 / 4 / 4 / 1 / 16 / 15 由 2C/2G 实测回填，1C/2G 与 1C/4G 不达标、最低支持配置为 2C/2G；用法与最近实测见 [`docs/testing/README.md`](../docs/testing/README.md)；不接入 `run-all.sh`/CI，按需运行）
- 依赖审计：`cargo audit` / `cargo deny check advisories licenses bans sources`

历史测试（按模块聚合的浏览器套件、golden、旧 Rust 集成测试、源码内嵌旧测试、旧夹具）已在功能维度重建时删除；不在这里维护旧编号或旧链接。