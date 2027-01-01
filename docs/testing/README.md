# 测试与验收

功能验收按「功能大类 → 功能小类 → 功能点」组织；功能树、规范与测试映射的唯一入口是 [`docs/features/README.md`](../features/README.md)，测试结构、场景约定与夹具规则见 [`tests/README.md`](../../tests/README.md)。

## 分层

| 层级 | 入口 | 覆盖 |
|---|---|---|
| Rust 单元/契约 | `tests/unit_<category>.rs` → `tests/unit/<category>/<subcategory>.rs` | 纯函数、类型、解析、编码、配置、渲染、插件宿主、静态契约 |
| 功能集成 | `tests/integration/<category>/<subcategory>.mjs` | 真实二进制、真实配置目录、真实 PTY/HTTP/浏览器、真实 Worker/行定位/导出等 |
| 工程门禁 | `tests/run-all.sh` 与 CI | typecheck、fmt、clippy、cargo test、功能追踪、文档链接、CSS/JS 基线、代码规模、依赖审计、基线探针、性能、产物冒烟 |

跨层静态契约集中在 [`tests/check-source-contracts.mjs`](../../tests/check-source-contracts.mjs)（Wave 4.6 A7 收敛后 **74 项检查**）：只保留行为测试难以稳定观察的真实计时/尺寸常量、安全/CSP 与内部标记边界、资源嵌入/构建接线与样式表级联顺序、旧内核回退（`@supports`/打印）、单一来源委托、服务端模块依赖门禁（ARCH）与少量行为测试覆盖不到的固定文案。行为可观测的页面 DOM/HTTP/导出/文案改由 Rust 行为测试、Node 纯函数行为断言（`tests/integration/export/_web-pure.mjs`、`tests/integration/plugins/_format-09-pure.mjs`）与真实 Chrome 集成覆盖；私有签名、实现表达式、压缩产物匹配与重复覆盖原则上不再进入契约；剩余少量跨层接线/公式断言（MED-02 host、`app.ts` 共享运行时、PLG-08 超时公式、SRC-04 防抖、EXP-03 表格运行时、UI-10 运行时装配）与 `ui_12_shell_contract.rs` 源码级契约已在 [`tests/README.md`](../../tests/README.md) 逐项登记为 accepted-boundary。UI shell 的 authored CSS 规则断言（`tests/unit/ui/shell/`）与 `app_css()` 压缩规则断言（`ui_06`/`ui_09`/`ui_10`/`ui_12`）作为 accepted-boundary 保留，边界与理由见 [`tests/README.md`](../../tests/README.md)；集成 harness 的 `instances --json`/运行记录/settings-link/停止文件协议边界同样见该文件「测试支持与协议边界」。

每个功能点必须有：规范 `docs/features/<category>/<subcategory>/<ID>.md`、夹具 `tests/fixtures/<category>/<subcategory>/<ID>/`、单元模块、集成场景。`node tests/check-feature-map.mjs` 会校验四者一一对应并生成功能目录。

`check-feature-map.mjs` 同时是分支矩阵的真实性门禁：每个规范的分支矩阵必须有 4 列表头（末列 `自动化`），每个数据行 4 列且自动化单元格非空（单元格内字面量 `|` 写成 `\|`）；自动化列只接受受控词 `单元`、`集成`、`浏览器`、`HTTP`、`跨层契约脚本`、`静态`、`CI`、`纯函数`、`真实运行`、`启动失败`、`播放条件`、`手动探针`（允许括号限定，声明之间用 `+`、`/` 或 `、` 分隔；`源码契约`/`静态检查`/`浏览器集成` 等同义写法归一；括号外不得写自由文本，跨功能点覆盖写入括号交叉引用）。门禁核对可验证映射：`单元` → 功能点单元模块存在且至少含一个 `#[test]`/`#[tokio::test]`；`集成` → 集成场景存在；`浏览器` → 场景 `browser !== false`；`跨层契约脚本` → `tests/check-source-contracts.mjs` 含该功能点 ID 检查分组。`HTTP`/`静态`/`CI`/`纯函数`/`真实运行`/`启动失败`/`播放条件`/`手动探针` 仅做词表与结构校验（`手动探针` 表示未纳入自动化），门禁不假装执行 CI、静态检查或手动探测。完整规则与示例见 [`tests/README.md`](../../tests/README.md) 的「分支矩阵与自动化列规则」。

## 运行

```bash
node tests/run-feature.mjs --list        # 查看全部功能点
node tests/run-feature.mjs RUN-10        # 单个功能
node tests/run-feature.mjs runtime/ops   # 单个小类
cargo test --test unit_runtime           # 单一大类单元测试
node tests/check-feature-map.mjs         # 功能追踪（含分支矩阵自动化列门禁）
node tests/support/harness-selftest.mjs  # harness 兼容/协议解析与布局规则离线自测
MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh  # 用户验收通过后按需全量（验收门，见 AGENTS.md）
node tests/visual-story.mjs --out docs/testing/evidence/<YYYY-MM-DD>/<主题>  # 仅用户明确要证据时
```

`bash tests/run-all.sh` 在实时输出到终端的同时，把完整日志写入固定的 `.logs/run-all.log`；`.logs/` 已在 `.gitignore` 中排除，验收日志不进入 Git，也不需要复制到证据目录。需要改路径时可设置 `MIRADOR_RUN_ALL_LOG`。全量验收只在用户验收通过且明确要求、或准备合并/发布时运行：未带 `MIRADOR_USER_ACCEPTED=1` 会直接退出并提示验收门；改完代码先交用户验收（默认只跑定向验证），验收通过后提交一次 commit（不 push）。

CI 在 PR 上运行 Linux/Windows；Linux 跑浏览器/PTY 集成与全部门禁，Windows 跑 Rust 测试、类型检查与构建。PR 不跑 macOS，macOS 由本地与 Release 构建覆盖；最低 Rust 1.93、固定 Chromium 111/109/105、依赖审计各自是独立 job。

## 验收、证据与压测（按需）

- **默认流程**：需求分析 → 方案确认（含原型/文案）→ 开发与局部验证 → 验收门（等用户）→ 提交（每个要求一次，不 push）；全量验收 `run-all.sh`、截图/证据、报告、`CHANGELOG.md` 与全量计数只在用户要求或发布前更新，不在每次改完代码后自动跑。
- **证据（按需）**：用户明确要求时，用真实浏览器/自动化对本次改动做截图对比，交互/动画录 GIF，放 `docs/testing/evidence/<YYYY-MM-DD>/<主题>/`；不再作为每轮交付的必需产物。
- **报告（按需）**：用户明确要求时写 `docs/testing/reports/<YYYY-MM-DD>-<主题>.md`，登记到 [`reports/README.md`](reports/README.md) 与本文件；写清范围、环境（Rust/Node/Chrome/OS）、功能点与测试映射、命令结果、证据、已知边界与未覆盖项。
- **性能压测（小规则）**：功能可能影响性能时，功能跑通后先用真实数据压测（真实 release 二进制 + 真实临时根，如 `node tests/perf-search.mjs`；记录首条延迟、总耗时、命中/扫描量、内存等），再按实测数据逐步优化并复测对比；优化前后数据写进验收说明或提交信息。

2026-12-26 至 2027-01-01 的历史批次报告与证据保留在 `reports/` 与 `evidence/` 作为存档（不再要求每轮新增）：

本轮（2026-12-26 功能维度重建 + instances 排版 + 工具链对齐）的报告与证据（存档）：

- 报告：[`reports/2026-12-26-feature-rebuild.md`](reports/2026-12-26-feature-rebuild.md)
- 证据：[`evidence/2026-12-26/`](evidence/2026-12-26/)

2026-12-26 后续修复批次（第二 origin 隐藏项、配置备份/容错/0600、归档离线导出、全局保存回滚、重启请求清理）：

- 报告：[`reports/2026-12-26-fix-batch.md`](reports/2026-12-26-fix-batch.md)
- 证据：[`evidence/2026-12-26/fix-batch/`](evidence/2026-12-26/fix-batch/)

2026-12-27 简化批次（移除 Workspace Trust、安全级别、`--safe`、HTML 第二 origin、归档 Trust 双策略；归档链接统一根内边界；设置页/全局页移除对应字段与 Trust 列表；ready 文件原子写入修复）：

- 报告：[`reports/2026-12-27-simplify-trust-removal.md`](reports/2026-12-27-simplify-trust-removal.md)
- 证据：[`evidence/2026-12-27/simplify/`](evidence/2026-12-27/simplify/)

2026-12-27 真实大文件用例批次（PLG-06 真实大 Rust 源 + 真实 rustfmt；ARC-03/06 真实多 MB ZIP/tar.gz、大条目、大文件夹打包、真实大 7z；修复 7z 预算错误分类）：

- 报告：[`reports/2026-12-27-real-large-cases.md`](reports/2026-12-27-real-large-cases.md)
- 证据：[`evidence/2026-12-27/real-large/`](evidence/2026-12-27/real-large/)

2026-12-27 UI-07 文件夹打包下载超时用例 + 全量偶发失败修复（把真实 120000ms 计时器在测试中缩短为 300ms 并挂起 `prepare`；验证错误态文案/关闭/Esc；真实值由单元静态断言固定；同时修复 `browserDownload` 取错 Chrome 组件下载文件与 UI-05 长 TOC 点击时序偶发；不改生产代码）：

- 报告：[`reports/2026-12-27-ui-07-folder-zip-timeout.md`](reports/2026-12-27-ui-07-folder-zip-timeout.md)
- 证据：[`evidence/2026-12-27/ui-07-zip-timeout/`](evidence/2026-12-27/ui-07-zip-timeout/)

2026-12-27 Markdown 表格列宽规则与共享运行时（96px 保底 / 320px 换行阈值；短列不换行、长列分剩余宽度并折行；表格铺满正文，实际总宽超正文才横向滚动；同步预览、离线 HTML、离线包、PDF 与 PNG；表格样式/列宽脚本/打印规则集中共用）：

- 报告：[`reports/2026-12-27-table-width.md`](reports/2026-12-27-table-width.md)
- 证据：[`evidence/2026-12-27/table-width/`](evidence/2026-12-27/table-width/)

2026-12-27 移除全文搜索（保留主岛页内查找；删除 `/search`、顶栏搜索入口、搜索设置/CLI/插件与相关规范/夹具/测试；文档/源码页的 `#find-open` 查找面板保留；`/search` 回到普通文件路径，旧设置键忽略并丢弃）：

- 报告：[`reports/2026-12-27-remove-search.md`](reports/2026-12-27-remove-search.md)
- 证据：[`evidence/2026-12-27/remove-search/`](evidence/2026-12-27/remove-search/)

2026-12-27 单元测试去耦、显式环境注入与静态契约治理（生产侧配置/PATH 显式注入、settings/plugins/设置页测试去环境耦合、SET-04/SEC-09/BRW-05 收口、plugins 超级测试拆分与去重、跨平台 392 项源码契约脚本；含生产代码改动，行为不变）：

- 报告：[`reports/2026-12-27-unit-test-decoupling.md`](reports/2026-12-27-unit-test-decoupling.md)
- 证据：[`evidence/2026-12-27/unit-test-decoupling/`](evidence/2026-12-27/unit-test-decoupling/)

2026-12-27 前端应用壳、客户端路由、首访加载与可插拔能力改造（浏览器顶层导航先返回快速外壳与骨架，`X-Mirador-Page` 接口返回页面载荷，应用内客户端路由与历史、加载卡/超时、动态高亮资源、原生文档 bypass；新增 UI-12；删除无 JS 降级 UI-08 与全局搜索；新增外观主题/全站导航/文内目录/页内查找与复制/文件夹打包下载能力开关，`ext-highlight` 与 `ext-source` 解耦；`ALL LOCAL CHECKS PASSED`）：

- 报告：[`reports/2026-12-27-frontend-app-capabilities.md`](reports/2026-12-27-frontend-app-capabilities.md)
- 证据：[`evidence/2026-12-27/frontend-app-capabilities/`](evidence/2026-12-27/frontend-app-capabilities/)
- 原型：[`evidence/2026-12-27/frontend-app-prototype/`](evidence/2026-12-27/frontend-app-prototype/)

2026-12-27 全站导航媒体文件接入媒体岛（导航 `/_nav` 节点新增可选 `media` 字段；点击导航树里的图片/视频/音频不再直接打开原文件，而是复用页面媒体岛或由导航岛临时挂载同一查看器，单条播放列表、关闭导航并保持 URL、Esc 回焦 toggle；修饰键与无 `showModal` 保持原链接，Media 能力关闭时回退原文件；同步 BRW-07/BRW-08/MED-02 规范、夹具、单元与浏览器集成）：

- 报告：[`reports/2026-12-27-nav-media-preview.md`](reports/2026-12-27-nav-media-preview.md)
- 证据：[`evidence/2026-12-27/nav-media-preview/`](evidence/2026-12-27/nav-media-preview/)

2026-12-27 媒体查看器工具栏：网页全屏改用独立图标 `open_in_full`（适应窗口保留 `fit_screen`，不再与网页全屏共用同一图标；新增图标映射与 UI 子集选择器、重建 61 图标的子集字体；行为/文案/布局不变；同步 MED-03 与 UI-10 规范、单元与浏览器集成）：

- 报告：[`reports/2026-12-27-media-toolbar-icons.md`](reports/2026-12-27-media-toolbar-icons.md)
- 证据：[`evidence/2026-12-27/media-toolbar-icons/`](evidence/2026-12-27/media-toolbar-icons/)

2026-12-27 移除内置功能开关、仅保留格式化器可选（12 个内置功能插件移出插件宿主，全部固定常开；`PluginHost` 只保留核心能力记录与格式化器/系统工具/外部工具；媒体查看器改为文档级全局服务，页面 `data-islands` 不再含 `media`；设置页只剩核心能力与格式化器两组、摘要副标题「核心能力与可选格式化器」，删除 12 张 `ext-*` 卡片/帮助与两个插件分组；功能不删；同步 PLG-01/02/04、UI/BRW/MED/SRC/EXP/SEC/SET 等规范、夹具说明、单元/集成/契约测试）：

- 报告：[`reports/2026-12-27-remove-builtin-switches.md`](reports/2026-12-27-remove-builtin-switches.md)
- 证据：[`evidence/2026-12-27/remove-builtin-switches/`](evidence/2026-12-27/remove-builtin-switches/)
- 原型：[`evidence/2026-12-27/plugin-switch-removal-prototype/`](evidence/2026-12-27/plugin-switch-removal-prototype/)

2026-12-27 岛运行时收敛与清单契约（新增共享 `island-runtime.ts`，app.ts 与 app-shell.ts 共用；统一 `when` 懒调度/单例/清理/跨路由取消与 `registry` 诊断；`export` 保持 immediate、换页清除 ready 标志、重复清单名去重；未知岛名不再静默跳过；错误页回退清单命名常量；UI-10 新增注册表↔清单交叉校验、未知岛名注入、idle/visible 懒挂载与取消探针；两轮共 23 个测试文件收敛重复完整清单断言，完整页面清单矩阵保留在 UI-01/UI-10，设置页/错误页专用契约保留精确断言；不改变界面/文案/SSR/功能）：

- 报告：[`reports/2026-12-27-island-runtime-contract.md`](reports/2026-12-27-island-runtime-contract.md)
- 证据：[`evidence/2026-12-27/island-runtime-contract/`](evidence/2026-12-27/island-runtime-contract/)

2026-12-27 岛运行时 P2：archive 显式标记与 export 拆分（`archive` 岛改由 `Page::archive_unlock` 显式触发，普通文档正文含 marker 不再误挂；`export.ts` 从 908 行拆为公开 facade + `standalone/confirm/render/menu` 四个模块，`run.ts` 直连子模块；行为/文案/断言数不变；动态 import、岛上下文 API 与跨语言 codegen 经评估不做并记录理由）：

- 报告：[`reports/2026-12-27-island-runtime-p2.md`](reports/2026-12-27-island-runtime-p2.md)
- 证据：[`evidence/2026-12-27/island-runtime-p2/`](evidence/2026-12-27/island-runtime-p2/)

2026-12-27 构建脚本格式化与特殊文件名高亮修复（`web/build.mjs` 因混用尾逗号风格被内容门拒绝全部 Prettier 候选、回落到 144 行保守排版；内容门现仅对 JS/TS 闭合符前尾逗号按排版放行，并新增 build.mjs 浏览器回归；`.gitignore`/`.gitmodules`/`Cargo.lock` 增加文件名级标签与 hljs 映射；含修改过程记录与架构改进分析）：

- 报告：[`reports/2026-12-27-format-highlight-fixes.md`](reports/2026-12-27-format-highlight-fixes.md)
- 证据：[`evidence/2026-12-27/format-highlight-fixes/`](evidence/2026-12-27/format-highlight-fixes/)

2026-12-27 统一文件类型元数据与内容保持门结构优化（新增 `src/file_types.rs` 单一登记表统一语言标签/hljs 高亮/目录图标/文本判定与内置 Prettier 映射，补齐别名与特殊文件并修正 `.toml`/`Cargo.lock` 等显示；新增 `trailing-comma.ts`/`equivalence.ts`，把 JS/TS 尾逗号特判升级为按语言家族的显式格式等价规则与共享分析，clike 候选覆盖 `none`/`es5`/`all`；混用风格 `web/build.mjs` 识别为 `es5`；同步契约、功能规范、夹具、报告与证据）：

- 报告：[`reports/2026-12-27-file-type-registry-content-gate.md`](reports/2026-12-27-file-type-registry-content-gate.md)
- 证据：[`evidence/2026-12-27/file-type-registry-content-gate/`](evidence/2026-12-27/file-type-registry-content-gate/)

2026-12-27 默认全显示与导航一致性（按用户确认移除隐藏目录、`SKIP_DIRS`、`.DS_Store` 默认过滤；目录列表与导航树都显示全部条目，符号链接/FIFO/socket 作为文件行/文件节点、导航不展开链接目录；`filtered` 空态仅保留 metadata 读取失败；保留路径/越界安全边界与文件夹打包跳过链接；当前不提供忽略文件夹设置；开发前 `git gc` 使 `.git` 738→384 MB；报告含架构与性能分析及实测）：

- 报告：[`reports/2026-12-27-default-show-all-navigation.md`](reports/2026-12-27-default-show-all-navigation.md)
- 证据：[`evidence/2026-12-27/default-show-all-nav/`](evidence/2026-12-27/default-show-all-nav/)

2026-12-28 系统格式化器瞬态启动失败修复（PR #279 Ubuntu CI 的 PLG-07 偶发 `unavailable`：测试刚写入脚本即执行，Linux 返回 `ETXTBSY`；`run_system_formatter` 对 `ExecutableFileBusy`/`Interrupted`/`WouldBlock` 最多重试 9 次 ×10ms；新增 Linux 覆盖测试；Rust 526→527）：

- 报告：[`reports/2026-12-28-plg07-startup-retry.md`](reports/2026-12-28-plg07-startup-retry.md)
- 证据：[`evidence/2026-12-28/plg07-startup-retry/`](evidence/2026-12-28/plg07-startup-retry/)

2026-12-28 多根模式（`--root` 可重复/多值、保序 `[roots]`、旧 `root` 不兼容与迁移脚本；多根 `/` 选择页与 `/<根名>/` 前缀、根作用域 `_nav`/`_archive`、缓存/token/归档授权按根隔离；选择页 UI-13；设置页根列表 SET-11；新增 RUN-11/SEC-10/BRW-09/UI-13/SET-11 五个功能点；`ALL LOCAL CHECKS PASSED`）：

- 报告：[`reports/2026-12-28-multi-root.md`](reports/2026-12-28-multi-root.md)
- 证据：[`evidence/2026-12-28/multi-root/`](evidence/2026-12-28/multi-root/)
- 原型与文案：[`evidence/2026-12-28/multi-root/prototype/`](evidence/2026-12-28/multi-root/prototype/)、[`copy-checklist.md`](evidence/2026-12-28/multi-root/copy-checklist.md)
- 实现后截图：[`ui-13/`](evidence/2026-12-28/multi-root/implementation/ui-13/) 与 [`set-11/`](evidence/2026-12-28/multi-root/implementation/set-11/)

2026-12-28 顶栏「实例信息」增加「目录」行（用户确认文案 `目录`；值为当前页面所在根名称，与面包屑/导航一致；单根 `default` 显示目录 basename；无当前根的站点级错误页不显示该行；同步 UI-01 规范/夹具/单元/集成与证据）：

- 报告：[`reports/2026-12-28-instance-info-directory.md`](reports/2026-12-28-instance-info-directory.md)
- 证据：[`evidence/2026-12-28/instance-root-name/`](evidence/2026-12-28/instance-root-name/)（文案清单、开发前原型、实现后截图）

2026-12-28 导航岛目录默认收起（打开导航所有目录默认收起，不自动展开当前路径祖先或当前目录自身；展开状态为当前文档级会话状态——SPA 换页保持、整页刷新后全部收起；不读写 `localStorage`，旧展开键忽略；手动展开当前目录后 active 文件高亮并滚入；同步 BRW-08/BRW-09/UI-06 规范、夹具与集成断言）：

- 报告：[`reports/2026-12-28-nav-default-collapsed.md`](reports/2026-12-28-nav-default-collapsed.md)
- 证据：[`evidence/2026-12-28/nav-default-collapsed/`](evidence/2026-12-28/nav-default-collapsed/)（开发前原型、实现后截图）

2026-12-28 移除配置迁移脚本 + `--from` 多根覆盖本地实例验证（删除 `scripts/migrate-roots.mjs`；旧顶层 `root` 仍启动失败，文案改为提示手动把 `settings.toml` 的 `root` 改为 `[roots]` 表；RUN-11 删除迁移脚本场景并同步 RUN-02/04、SET-01、README、architecture、功能目录；本地以 `--from demo --root 项目/文档/测试` 启动 `multi`，并临时验证多根源→`--from`→新三根覆盖）： <!-- repowise-drift-ignore -->

- 报告：[`reports/2026-12-28-remove-migration-script.md`](reports/2026-12-28-remove-migration-script.md)
- 证据：[`evidence/2026-12-28/remove-migration-script/`](evidence/2026-12-28/remove-migration-script/)（本地多根实例截图与真实验证输出）

2026-12-28 根内首页回根目录 + 顶栏「返回目录页」按钮（多根进入根后按单根体验：顶栏主页、面包屑根名、错误页首页/fallback、空态与客户端兜底错误页都回当前根首页 `/<根名>/`；`/` 仅由顶栏最左新增的 `#roots-back`（返回目录页）进入，单根与无当前根页面不显示；移除 `homeHref`/`data-home-href`，`site_home()` 改名 `roots_page()`；移动端多根顶栏不换行、320 标题省略；同步 BRW-09/SEC-10/UI-01/UI-02/UI-13 规范/夹具/单元/集成与文档）：

- 报告：[`reports/2026-12-28-root-home-and-roots-entry.md`](reports/2026-12-28-root-home-and-roots-entry.md)
- 证据：[`evidence/2026-12-28/root-home-and-roots-entry/`](evidence/2026-12-28/root-home-and-roots-entry/)（文案清单、开发前原型、实现后真实截图）

2026-12-28 顶栏主页按钮 hover 提示 + `house` 图标（主页按钮新增 `data-tip="返回首页"` 并与「返回目录页」统一左对齐 tooltip；图标 `home`→`house`，错误页/空态「返回首页」文字按钮保持 `home`；UI 图标子集重建 62→63 个图标、55,568 字节；同步 UI-01/UI-10 规范、UI-01 夹具、单元/集成与证据）：

- 报告：[`reports/2026-12-28-home-button-tooltip-icon.md`](reports/2026-12-28-home-button-tooltip-icon.md)
- 证据：[`evidence/2026-12-28/home-button-tooltip-icon/`](evidence/2026-12-28/home-button-tooltip-icon/)（文案清单、图标候选原型、实现后真实截图）

2026-12-28 用户测试反馈第一批修复（移动端导出菜单改父子层、导出 HTML 原生页面滚动、实例设置链接固定回环 HTTP、`.repo` 登记为 INI 高亮、主岛与顶栏阴影统一；同步 EXP-01/03/05、UI-01/02/03/06、SRC-01、RUN-06/07、SET-04/10、SEC-09 与夹具/测试；另 5 条反馈已出实测与原型待确认）：

- 报告：[`reports/2026-12-28-tester-feedback-batch1.md`](reports/2026-12-28-tester-feedback-batch1.md)
- 证据：[`evidence/2026-12-28/tester-feedback-batch1/`](evidence/2026-12-28/tester-feedback-batch1/)（实现截图、实测 JSON、设置链接 HTTP、导出 HTML）

2026-12-28 用户测试反馈第二批修复（顶栏文件名：PC 截断悬停 + 手机完整名放面包屑当前项、不限行；手机目录排序：去表头 + 吸顶工具栏 + 底部排序面板，与桌面共享排序状态；上传组件一格一值互斥：TLS 2 + 9 格式化器三态/已上传/确认清单/双值 400/旧页兼容；压缩包「正在打开压缩包…」提示与缓存帮助说明；同步 UI-01/02/10/13、BRW-01、SET-01..10、PLG-04/10、UI-07/11 与夹具/测试；缓存行为不变。**2026-12-29 用户实测后追加修正**：窄→宽→窄/再次缩窄后「更多」菜单动作不再被隐藏（含行内 >2 动作菜单）；手机目录排序改为面板内暂存、点「完成」才生效，Esc/遮罩/关闭放弃暂存；同步 UI-02/06、BRW-01/02 与证据）：

- 报告：[`reports/2026-12-28-tester-feedback-batch2.md`](reports/2026-12-28-tester-feedback-batch2.md)
- 证据：[`evidence/2026-12-28/tester-feedback-batch2/`](evidence/2026-12-28/tester-feedback-batch2/)（实现截图 43 张、实测 JSON、上传与标题/排序说明、更多菜单重绑修正、本地实例截图）

2026-12-29 顶栏「运行信息」+ 全局设置保存时格式化器身份校验（顶栏四处文案由「实例信息」改为「运行信息」，设置页卡片/CLI 不动；全局保存校验所有非空格式化器：上传临时探测、已存在路径探测、不存在路径跳过；9 格并发 4、单格 2 秒；真实 NDJSON 流式进度 `正在校验格式化器…（done/total）`；失败汇总 + 多错误列表 + `定位` 复用 `.action settings-dialog-goto` + 一次性行内标红；失败不写工具/配置；保存中焦点留在弹窗，避免可滚动变更清单蓝框；按用户决定未改符号链接逻辑）：

- 报告：[`reports/2026-12-29-format-validation-and-running-info.md`](reports/2026-12-29-format-validation-and-running-info.md)
- 证据：[`evidence/2026-12-29/format-validation-and-running-info/`](evidence/2026-12-29/format-validation-and-running-info/)（9 格流式进度、3 错多列表、行内错误、运行信息 1440/390、实测 JSON 与复现要点）

2026-12-29 全量审计整改 Wave 1（测试基础设施可信化 + 两条 flaky 根因修复 + 架构并行第一刀；断言诊断参数不再丢失、严格等待、停止协议改轮询、BRW-08/UI-03 真实就绪等待、`HOVER_DELAY=150` 契约、`format_source` 拆到 `format_route.rs` 打断 `routing↔content` 循环；`ALL LOCAL CHECKS PASSED` ×2、flaky 10 次复跑全过；其余 164 条审计 finding 按计划 Wave 2–5 继续，最终以独立复审清零为准）：

- 报告：[`reports/2026-12-29-remediation-wave1.md`](reports/2026-12-29-remediation-wave1.md)
- 证据：[`evidence/2026-12-29/remediation-wave1/`](evidence/2026-12-29/remediation-wave1/)（全量摘要、定向日志、flaky 10 次记录、诊断参数自测、diff 统计）

2026-12-29 全量审计整改 Wave 2（6 功能域测试/夹具/规范真实化 + 架构并行第一批：A1 服务端边界/三组循环拆除、A2 配置 overlay 单一来源与全字段测试、A3a path_policy、A5a 格式化器清单/环境、A6a settings-session 拆分、A6b island 事件常量、A6c 导航判定；`ALL LOCAL CHECKS PASSED`；93 features / 10211 assertions；Rust 598/1 ignored；源码契约 471；分支行 1594；其余 Wave 3–5 继续，最终以独立复审清零为准）：

- 报告：[`reports/2026-12-29-remediation-wave2.md`](reports/2026-12-29-remediation-wave2.md)
- 证据：[`evidence/2026-12-29/remediation-wave2/`](evidence/2026-12-29/remediation-wave2/)（合流全量摘要、6 域修复记录、7 份架构日志）

2026-12-29 全量审计整改 Wave 3（已知缺陷修复：SET-04 取消/校验失败后离开锁定、SET-10 stored TLS 权威与托管文件清理、MED-01 文本样音视频强制二进制、ARC-03 ZIP 重复路径/不支持方法分类、EXP-03 导出媒体绝对化、UI-04 minimap 色板重绘、空目录不挂载 dirrows、ARC-03 真实 7z 高字典；设置进程 ready 失败清理与探测预算 5s；`ALL LOCAL CHECKS PASSED`；93 features / 10240 assertions；Rust 604/1 ignored；源码契约 471；分支行 1595；其余 Wave 4/5 继续，最终以独立复审清零为准）：

- 报告：[`reports/2026-12-29-remediation-wave3.md`](reports/2026-12-29-remediation-wave3.md)
- 证据：[`evidence/2026-12-29/remediation-wave3/`](evidence/2026-12-29/remediation-wave3/)（全量摘要、定向摘要、前后端执行日志）

2026-12-29 全量审计整改 Wave 4（后端/前端/测试基础设施架构收口：A2b settings_ui 显式导入/解环/AppState、A3b 路径与扩展表单源、F1 错误页唯一真源、F2 chrome 契约、F4 媒体 opener 协议、F8 CSS 分层与死规则清理、UI-A2/A3/A5/A6、D13 删 `[plugins]` 死覆盖、PLG Blocked/Failed 行为测试、A-03 错误字段定位、F-06/F-07/F-08/F-09/F-10、A7 契约 475→64（A7 后补 CSS 顺序/安全区、探测预算契约后为 67）、harness 拆分与自动化列门禁；`ALL LOCAL CHECKS PASSED`；93 features / 10370 assertions；Rust 620/1 ignored；源码契约 64；分支行 1604；最终独立复审后为 67/1605，见最终验收报告）：

- 报告：[`reports/2026-12-29-remediation-wave4.md`](reports/2026-12-29-remediation-wave4.md)
- 证据：[`evidence/2026-12-29/remediation-wave4/`](evidence/2026-12-29/remediation-wave4/)（全量/定向摘要、12 份工作流日志、15 对 UI 像素证据与 CSS 统计）

2026-12-30 全量审计整改最终验收（Wave 5：8 名全新独立复审员按原 8 域 + 后端/前端架构复核 168 条 finding 并完成第二轮复核，8/8 域无 P0/P1/P2；复审新发现 14 条 P2 全部修复并回归/负例验证；6 项故障注入全部按预期失败并恢复；`BRW-08+UI-03` 10/10、`SET-02+SET-06` 5/5；连续两轮全量 `ALL LOCAL CHECKS PASSED`；Rust 621/1 ignored；93 features / 10401 assertions；源码契约 67；分支行 1605；文档链接 2540；生产 194/测试 289/函数 2375，超限 0）：

- 报告：[`reports/2026-12-30-remediation-final.md`](reports/2026-12-30-remediation-final.md)
- 证据：[`evidence/2026-12-30/final-acceptance/`](evidence/2026-12-30/final-acceptance/)（两轮全量摘要、flaky 10+5 次复跑摘要、8 份独立复审报告、故障注入记录、SRC-04 连续复跑日志）

2026-12-30 后续调整（旧共享 `plugins.toml [plugins]` 表改为静默忽略：按用户要求移除 Wave 4 D13 的忽略诊断与专门检测，旧表与未知顶层键一样被忽略、不产生诊断、不参与宿主组合，下次全局保存清理；运行单元 `settings.toml [plugins]` 仍是唯一生效开关来源；`ALL LOCAL CHECKS PASSED`；Rust 621/1 ignored；93 features / 10401 assertions；源码契约 67；分支行 1605；文档链接 2547；生产 194/测试 289/函数 2375，超限 0）：

- 报告：[`reports/2026-12-30-legacy-plugins-silent-ignore.md`](reports/2026-12-30-legacy-plugins-silent-ignore.md)
- 证据：[`evidence/2026-12-30/legacy-plugins-silent-ignore/`](evidence/2026-12-30/legacy-plugins-silent-ignore/)（单元/集成定向日志、全量摘要、本地启动输出）

2026-12-30 设置页 LAN 监听与 `0.0.0.0` 输出 IPv4（新增 `settings-link --host <HOST>`，默认 `127.0.0.1`；`run --host 0.0.0.0` 与设置页 `0.0.0.0` 均解析本机非回环 IPv4 后再输出；无可用 IPv4 时启动/生成失败；`run` 警告改为 `all interfaces`，设置页 LAN 监听新增明文 HTTP 警告；设置页 UI/表单不改；`ALL LOCAL CHECKS PASSED`；Rust 626/1 ignored；93 features / 10446 assertions；源码契约 67；分支行 1612；文档链接 2573；生产 195/测试 289/函数 2387）：

- 报告：[`reports/2026-12-30-settings-lan-ipv4.md`](reports/2026-12-30-settings-lan-ipv4.md)
- 证据：[`evidence/2026-12-30/settings-lan-ipv4/`](evidence/2026-12-30/settings-lan-ipv4/)（文案清单、真实二进制手动冒烟、定向/全量结果）

2026-12-30 移除设置页「已保存待重启」卡与旧设计语义审计（删除 `saved_status_section`/保存根列表/监听端口待重启行；运行状态卡固定单列；保存但不重启只写配置并在表单回显；确认弹窗「已修改/修改清单」与 TLS/根目录/全局设置的保存后说明保留；自动端口回显与 host「当前命令行值」文案列为遗留待确认；`ALL LOCAL CHECKS PASSED`；Rust 626/1 ignored；93 features / 10444 assertions；源码契约 67；分支行 1612；文档链接 2595；生产 195/测试 289/函数 2384）：

- 报告：[`reports/2026-12-30-settings-pending-removal.md`](reports/2026-12-30-settings-pending-removal.md)
- 证据：[`evidence/2026-12-30/settings-pending-removal/`](evidence/2026-12-30/settings-pending-removal/)（原型、实现后截图、文案清单与审计）

2026-12-30 运行单元取消自动端口与设置页监听范围单选组（`--port` 与设置页端口统一 1–65535、`--port 0`/已存 `port=0` 报错；监听范围改为仅本机/对外开放/自定义地址三选一 + 条件输入，确认清单显示「自定义地址（{host}）」；`ALL LOCAL CHECKS PASSED`；Rust 626 passed / 0 failed / 1 ignored；93 features / 10471 assertions；源码契约 67；分支行 1618；文档链接 2626；生产 196/测试 289/函数 2388）：

- 报告：[`reports/2026-12-30-run-port-and-host-control.md`](reports/2026-12-30-run-port-and-host-control.md)
- 证据：[`evidence/2026-12-30/settings-host-port-cleanup/`](evidence/2026-12-30/settings-host-port-cleanup/)（原型、文案清单、6 张实现截图、真实浏览器交互验证、定向/全量结果）
2026-12-30 运行单元设置页动态状态与文件唯一来源（停止态可打开/只保存：设置页按运行单元名绑定、每次渲染重读 `settings.toml` 并实时检测在线状态；表单/根目录/基线/运行卡根目录以文件为唯一来源；运行卡两行（状态绿点运行中/红点未运行 + 文件根目录带复制），不再显示监听端口；未运行只有「保存」、可重复保存；TLS 分组不再渲染「当前监听」状态行；设置进程不再监听主实例锁；运行中保存并重启按隐藏字段 `restart_code` 精确匹配在线 code，旧页面提交只保存不重启新实例；`ALL LOCAL CHECKS PASSED`；Rust 628 passed / 0 failed / 1 ignored；93 features / 10517 assertions；源码契约 67；分支行 1628；文档链接 2646；生产 196/测试 289/函数 2390）：

- 报告：[`reports/2026-12-30-settings-offline-lifecycle.md`](reports/2026-12-30-settings-offline-lifecycle.md)
- 证据：[`evidence/2026-12-30/settings-offline-lifecycle/`](evidence/2026-12-30/settings-offline-lifecycle/)（文案清单、实现前原型、实现后 5 张截图与 DOM 事实输出、定向/全量结果）
2026-12-30 设置页字体层级重设计（方案 B：24/22(仅弹窗)/18/14/13(等宽)/12；顶部两张卡片与 6 个折叠组标题统一 18/600；卡片行标签 11→14、路径/单元名 11→13 等宽、帮助正文/事实值 13→14、次要信息统一 12、去掉 11px 正文与 16px 标题；卡片标签列 96→120px、行高 34→38px；SET-05 新增真实浏览器字号断言；`ALL LOCAL CHECKS PASSED`；Rust 628 passed / 0 failed / 1 ignored；93 features / 10520 assertions；源码契约 67；分支行 1629；文档链接 2666；生产 196/测试 289/函数 2390）：

- 报告：[`reports/2026-12-30-settings-typography.md`](reports/2026-12-30-settings-typography.md)
- 证据：[`evidence/2026-12-30/settings-typography/`](evidence/2026-12-30/settings-typography/)（方案 A/B 原型、实现后 8 张截图、DOM 字号事实输出、定向/全量结果）
2026-12-30 PR #288 CI 修复（首轮 Ubuntu feature 集成在 PLG-09 失败：`failing rs formatter opens dialog`；根因是 `source` 岛 `when: visible` 用 IntersectionObserver 异步挂载，服务端渲染的 `format-toggle` 出现后 `clickFormat` 立即点击，慢机/并行 CI 下早于 `mountSource` 绑定处理器；`clickFormat` 先等待 `window.__miradorIslands?.mounted.includes('source')` 再点击；本地 `plugins` 10 features / 910 assertions FAIL=0，CI 重跑 52776656417 全绿；`ALL LOCAL CHECKS PASSED`；Rust 628 / 93 features / 10520 assertions / 1629 分支行 / 2672 文档链接）：

- 报告：[`reports/2026-12-30-pr-ci-fixes.md`](reports/2026-12-30-pr-ci-fixes.md)
- 证据：[`evidence/2026-12-30/pr-ci-fixes/`](evidence/2026-12-30/pr-ci-fixes/)（首轮失败摘录、本地复跑日志、CI 重跑结果）
2026-12-31 全局搜索 Issue #284 与索引工具链/开发流程提速（BRW-10 服务端 `/_search` + 顶栏入口/搜索浮层/`search.css`/键盘/无障碍/移动端 + 浏览器级集成；CocoIndex+SCIP+功能关系三层索引（CocoIndex 已收窄为只索引生产代码；流程使用复盘修正见报告）、影响分析、`dev-fast`、`run-all` 计时/并行度、CI `--jobs 3`、`perf-search`；Markdown 内容命中定位到源码页（`?raw=1#L<n>`）；`ALL LOCAL CHECKS PASSED`；Rust 645 passed / 0 failed / 1 ignored；94 features / 10621 assertions；源码契约 69；分支行 1660；文档链接 2782；生产 204/测试 294/函数 2460；全量 198s/3 jobs（Markdown 定位调整后最终复跑；首轮 191s））：

- 报告：[`reports/2026-12-31-global-search.md`](reports/2026-12-31-global-search.md)
- 证据：[`evidence/2026-12-30/global-search/`](evidence/2026-12-30/global-search/)（实现前原型 21 张 + 文案清单与审核结论、实现后 25 张真实浏览器截图/195 项检查、架构影响与开发流程分析、索引查询与健康快照、perf-search 与全量摘要）

2026-12-31 全局搜索分页（BRW-10 每页 50 个命中文件；无状态不透明游标 `hasMore`/`nextCursor`、`invalid_cursor`、每页独立 5000 文件/3000ms 预算续扫；前端滚到底自动加载 + 固定 footer「加载更多」、加载中/失败重试/到底与摘要三态、焦点/选择/滚动保持、0 条+hasMore 续取；旧 partial 文案退休；`perf-search` 分页基准；`run-feature.mjs` 退出刷写修复与 `preflight --no-ccc`；`ALL LOCAL CHECKS PASSED`；Rust 650 passed / 0 failed / 1 ignored；94 features / 10656 assertions；源码契约 69；分支行 1663；文档链接 2870；生产 205/测试 295/函数 2484；全量 200s/3 jobs）：

- 报告：[`reports/2026-12-31-global-search-pagination.md`](reports/2026-12-31-global-search-pagination.md)
- 证据：[`evidence/2026-12-31/global-search-pagination/`](evidence/2026-12-31/global-search-pagination/)（实现前原型 14 张 + 文案清单 32 项 / 327 项检查；实现后 8 张真实 Chrome 截图 / 230 项检查；全量摘要、分页性能基准与 3 轮并行复跑记录）

2026-12-31 全局搜索分页交互调整（用户复核：去掉「加载更多」按钮只靠滚动加载、去掉「N 行」徽标、匹配行默认 3 行 +「展开全部/收起」（后端最多 200 行）、文件头→父目录页/内容行→源码页行；最终 `final/` 证据 9 张/14 检查；`RUN-09` 暂停窗口断言竞态修复；`ALL LOCAL CHECKS PASSED`；Rust 651 passed / 0 failed / 1 ignored；94 features / 10,660 assertions；源码契约 69；分支行 1663；文档链接 2895；生产 205/测试 295/函数 2489；全量 192s/3 jobs）：

- 报告：[`reports/2026-12-31-global-search-pagination.md`](reports/2026-12-31-global-search-pagination.md)（§7 最终调整）
- 证据：[`evidence/2026-12-31/global-search-pagination/final/`](evidence/2026-12-31/global-search-pagination/final/)（9 张真实 Chrome 截图 / 14 项检查；首版 `prototype/`、`implementation/` 保留作历史存档）

2026-12-31 搜索分页复核补充（点击/Enter 文件头进入目录页后把文件行滚动居中并短暂高亮约 2.2s（BRW-04 `mirador:dir-return`，消费即删）；展开后「收起」位于展开内容末尾；证据 `final/` 15/15 共 9 张；BRW-04 新增分支行、分支行 1663→1664；`ALL LOCAL CHECKS PASSED`；Rust 651 passed / 0 failed / 1 ignored；94 features / 10,662 assertions；源码契约 69；文档链接 2900；生产 205/测试 295/函数 2490；全量 220s/3 jobs）：

- 报告：[`reports/2026-12-31-global-search-pagination.md`](reports/2026-12-31-global-search-pagination.md)（§7.7 复核补充）
- 证据：[`evidence/2026-12-31/global-search-pagination/final/`](evidence/2026-12-31/global-search-pagination/final/)（15/15 项检查、9 张真实截图；含展开末尾「收起」与目录页高亮文件行）

2026-12-31 搜索范围对齐目录页 + 目录名命中（BRW-10 范围/规则与目录页一致：隐藏/生成目录纳入、符号链接/特殊/归档/二进制/媒体/PDF/超大文件仅路径命中、非标准名仍排除、排序不变；BRW-11 新功能：目录名可命中、空目录可搜、目录结果行与点击/Enter 定位父目录高亮、55 目录分页；文案「个结果」；证据 6 张/11 项检查；`ALL LOCAL CHECKS PASSED`；Rust 655 passed / 0 failed / 1 ignored；95 features / 10,700 assertions；源码契约 69；分支行 1673；文档链接 2944；生产 205/测试 298/函数 2491；全量 294s/3 jobs）：

- 报告：[`reports/2026-12-31-global-search-scope.md`](reports/2026-12-31-global-search-scope.md)
- 证据：[`evidence/2026-12-31/global-search-scope/`](evidence/2026-12-31/global-search-scope/)（6 张真实 Chrome 截图 / 11 项检查、文案清单、全量摘要；分页批 `final/` 标为历史存档）
2026-12-31 搜索双范围（JetBrains 式「名称 / 内容」，BRW-12；默认名称、无范围提示行、文件/目录都只定位、名称全局排序 + `v2.name` 偏移分页、内容仅内容命中 + `v2.content` walk 分页、`scope=all` 兼容、`v2` scope 游标；原型 9 张已批准 + 实现后 8 张/10 项检查；`ALL LOCAL CHECKS PASSED`；Rust 661 passed / 0 failed / 1 ignored；96 features / 10,735 assertions；源码契约 69；分支行 1686；文档链接 2993；生产 205/测试 302/函数 2509；全量 299s/3 jobs）：

- 报告：[`reports/2026-12-31-global-search-scopes.md`](reports/2026-12-31-global-search-scopes.md)
- 证据：[`evidence/2026-12-31/global-search-scopes/`](evidence/2026-12-31/global-search-scopes/)（已批准原型 9 张 + 实现后 8 张 / 10 项检查、文案清单、全量摘要、性能日志）

2027-01-01 搜索命中精确跳转 + 切换范围稳定性（统一命中范围：内容行 `#L<n>C<start>-<end>` → 源码页 240 字符蓝带 + 命中黄底 + 滚到命中；短行整行蓝 + 命中黄；直接 `#L` 超高行只亮 21px 行号小条；切换标签鼠标按下不抢焦点 + 加载态保持弹窗高度；零文案变更；`ALL LOCAL CHECKS PASSED`；Rust 662 passed / 0 failed / 1 ignored；96 features / 10,745 assertions；源码契约 69；分支行 1689；文档链接 3039；生产 205/测试 302/函数 2521；全量 228s/3 jobs）：

- 报告：[`reports/2027-01-01-search-jump-and-switch.md`](reports/2027-01-01-search-jump-and-switch.md)
- 证据：[`evidence/2027-01-01/search-jump-and-switch/`](evidence/2027-01-01/search-jump-and-switch/)（已批准原型 2 套 + 实现后 7 张 / 8 项检查、文案清单、全量摘要、性能日志）
2027-01-01 行级流式搜索 + JetBrains 行布局 + 搜索记录保留（含用户复核 1/2/3/4：显式搜索、无键盘选行、长文件名命中窗口、固定三列、右侧「搜索」按钮、标签页独立结果/切换中止、切标签保留已收结果与两页结果跨关闭/跳转保留）（单一 NDJSON 流式 API；内容=行级 hit（完整物理行、`locate`、walk/行升序、无限长/2MiB/200 行/240 片段/query_too_long 全删、大文本分块解码）；超 `--max-preview` 行 `locate:false` 打开轻量文件页不定位；名称长路径按命中窗口 12/160 + 完整 title/aria；两范围窗口化（flat 行/`gs-name-row`、行高 44/48、视口±6 无选中行、DOM 恒定、`overflow-anchor:none`、rAF 合并、数据快照恢复不重搜）；**搜索入口：Enter、左侧图标 `.gs-submit`、右侧可见「搜索」按钮 `.gs-submit-text`（action primary，40/44px）、失败重试**；输入/清空零请求、不中止当前流、不清当前结果；**「名称/内容」为独立结果页，切标签立即中止当前搜索并保留已收结果**（流式中先缓存已收 partial 再 abort，切回同 query 恢复「已找到 N…」无 loading 不自动续搜；settled 页同样缓存；仅当缓存 query===当前输入时恢复、否则目标空态；两页结果不混；新搜索/带查询重试只清当前页并替换，另一页跨关闭保留；空查询重试只清当前页；**两页结果页跨关闭/跳转/路由保留**（savedPages/restoreScope/persistForReopen；重开恢复离开时活跃页，活跃页无页则回退另一页，都无则默认名称空态；整页刷新清空）；共享输入框）；无 300ms 防抖/无 input 监听；**无 ↑↓ 选中/Enter 打开/selected/aria-activedescendant**（Enter 永远只搜索；行只点击/原生激活打开；恢复无选中）；内容行固定三列（桌面 1fr/220/56 + gap 16，移动 1fr/104/40 + gap 8，`.gs-meta display:contents`，长名省略/title 完整、行号 tabular）；空态「输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。/ …文件内容。」、键盘提示「Enter 搜索 · Esc 关闭」；无遮罩/无停止按钮、点结果即中断、部分失败保留+重试整体重来；`ALL LOCAL CHECKS PASSED`；Rust 670 passed / 0 failed / 1 ignored；96 features / 10,987 assertions；源码契约 74；分支行 1703；文档链接 3269（最终；全量时刻 3269）；生产 204/测试 306/函数 2527；全量 284s/3 jobs（功能集成 228.3s）；证据 85 项检查 / 74 张（桌面 69 + 移动 5））：

- 报告：[`reports/2027-01-01-search-line-streaming.md`](reports/2027-01-01-search-line-streaming.md)
- 证据：[`evidence/2027-01-01/search-line-streaming/`](evidence/2027-01-01/search-line-streaming/)（已批准原型 9 张 + 实现后 61 张 / 70 项检查（桌面 56 + 移动 5）、复核 3 文案对照、压测日志、全量摘要）

## 旧文档与旧测试

本轮的旧文档（历史 ADR、研究、发布说明、旧手册/参考/报告/证据）与旧测试（按模块聚合的浏览器套件、golden、旧 Rust 集成测试、源码内嵌旧测试、旧夹具）已在新规范、新夹具、新单元测试与新集成测试全部通过后删除；Git 历史保留追溯。当前仓库只保留新功能台账与工程门禁所需的文档；不再维护旧编号和旧测试命令。
