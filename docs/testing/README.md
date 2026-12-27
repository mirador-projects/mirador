# 测试与验收

功能验收按「功能大类 → 功能小类 → 功能点」组织；功能树、规范与测试映射的唯一入口是 [`docs/features/README.md`](../features/README.md)，测试结构、场景约定与夹具规则见 [`tests/README.md`](../../tests/README.md)。

## 分层

| 层级 | 入口 | 覆盖 |
|---|---|---|
| Rust 单元/契约 | `tests/unit_<category>.rs` → `tests/unit/<category>/<subcategory>.rs` | 纯函数、类型、解析、编码、配置、渲染、插件宿主、静态契约 |
| 功能集成 | `tests/integration/<category>/<subcategory>.mjs` | 真实二进制、真实配置目录、真实 PTY/HTTP/浏览器、真实 Worker/行定位/导出等 |
| 工程门禁 | `tests/run-all.sh` 与 CI | typecheck、fmt、clippy、cargo test、功能追踪、文档链接、CSS/JS 基线、代码规模、依赖审计、基线探针、性能、产物冒烟 |

每个功能点必须有：规范 `docs/features/<category>/<subcategory>/<ID>.md`、夹具 `tests/fixtures/<category>/<subcategory>/<ID>/`、单元模块、集成场景。`node tests/check-feature-map.mjs` 会校验四者一一对应并生成功能目录。

## 运行

```bash
node tests/run-feature.mjs --list        # 查看全部功能点
node tests/run-feature.mjs RUN-10        # 单个功能
node tests/run-feature.mjs runtime/ops   # 单个小类
cargo test --test unit_runtime           # 单一大类单元测试
node tests/check-feature-map.mjs         # 功能追踪
bash tests/run-all.sh                    # 本地全量验收
node tests/visual-story.mjs --out docs/testing/evidence/<YYYY-MM-DD>/<主题>  # 代表性页面/终端截图证据
```

`bash tests/run-all.sh` 在实时输出到终端的同时，把完整日志写入固定的 `.logs/run-all.log`；`.logs/` 已在 `.gitignore` 中排除，验收日志不进入 Git，也不需要复制到证据目录。需要改路径时可设置 `MIRADOR_RUN_ALL_LOG`。

CI 在 PR 上运行 Linux/Windows；Linux 跑浏览器/PTY 集成与全部门禁，Windows 跑 Rust 测试、类型检查与构建。PR 不跑 macOS，macOS 由本地与 Release 构建覆盖；最低 Rust 1.93、固定 Chromium 111/109/105、依赖审计各自是独立 job。

## 全量后的证据与报告

每次功能/fix 全量通过后，用真实浏览器/自动化对本次改动做截图对比；截图无法体现交互/动画时录 GIF。证据放 `docs/testing/evidence/<YYYY-MM-DD>/`，报告放 `docs/testing/reports/<YYYY-MM-DD>-<主题>.md`，并登记到 [`docs/testing/reports/README.md`](reports/README.md)。报告写清：范围、环境（Rust/Node/Chrome/OS）、功能点与测试映射、命令结果、截图/动图索引、已知边界与未覆盖项。

本轮（2026-12-26 功能维度重建 + instances 排版 + 工具链对齐）的报告与证据：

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

## 旧文档与旧测试

本轮的旧文档（历史 ADR、研究、发布说明、旧手册/参考/报告/证据）与旧测试（按模块聚合的浏览器套件、golden、旧 Rust 集成测试、源码内嵌旧测试、旧夹具）已在新规范、新夹具、新单元测试与新集成测试全部通过后删除；Git 历史保留追溯。当前仓库只保留新功能台账与工程门禁所需的文档；不再维护旧编号和旧测试命令。
