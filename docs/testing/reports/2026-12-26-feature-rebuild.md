# 2026-12-26 功能维度重建 + instances 排版 + 工具链对齐

> 历史报告：本报告记录简化前的 95 功能点版本。Workspace Trust、安全级别、`--safe`、HTML 第二 origin、`trust.toml` 与归档 Trust 双策略已在 2026-12-27 的简化中删除；当前行为与验收见 [2026-12-27 简化报告](2026-12-27-simplify-trust-removal.md)。

## 1. 范围与需求

本轮处理三件事，并按要求在新体系通过后移除全部旧文档、旧测试、旧夹具：

1. `mirador instances` 排版：参考 `docker images` 的终端表格，只保留「运行单元、主地址、设置页地址、根目录、配置目录」五个字段；终端变窄时换行，不截断；去掉额外提示与下一步命令。
2. 对齐本地与 CI 工具链版本，并核对其他环境/流程差异。
3. 按「功能大类 → 功能小类 → 功能点」重建规范、夹具、Rust 单元测试与真实浏览器/HTTP 集成测试；分析以代码和实际行为为准，不使用旧文档作事实来源；历史测试全部重建，夹具审计后复用或删除。

## 2. 本轮产物

- 功能树：`tests/feature-taxonomy.json` — **14 个大类、22 个小类、95 个功能点**。
- 功能目录：[`docs/features/README.md`](../../features/README.md)（脚本生成）— 1546 条分支矩阵、95 个集成场景。
- 文档结构：`docs/features/<category>/<subcategory>/<ID>.md`；`docs/architecture.md`；`docs/testing/`；`tests/README.md`；重写 `README.md` 与 `AGENTS.md`。
- 每个功能点四份产物：规范、夹具（`README.md + root/`）、单元测试 `mod`、集成场景；由 `tests/check-feature-map.mjs` 校验一一对应。
- **旧资产移除**：旧 `docs/`（架构 ADR、研究、发布说明、旧手册/参考/测试指南/报告/证据、旧预览样例）、旧 `tests/features/`、`tests/golden/`、旧 Rust 集成测试与源码内嵌 `#[cfg(test)]` 测试、旧夹具根/旧脚本与旧 `F-xx` 体系全部删除；Git 历史保留追溯。仅保留工程门禁（typecheck/fmt/clippy/代码规模/文档链接/CSS-JS 基线/性能/冒烟/依赖审计/基线探针）。

### 2.1 instances 输出

- `src/instances_cli.rs` 重写：TTY 始终五列表格，宽终端按自然宽度对齐；空间不足时在单元格内换行，不截断、不切换摘要；极窄（小于表头最小宽度）时按同样五个字段堆叠标签与值。
- 字段顺序：运行单元、主地址、设置页地址、根目录、配置目录；设置页未启动 TTY 只显示「未启动」；删除截断提示与下一步命令。
- 非 TTY TSV 与 `--json` 保持脚本兼容字段；空列表消息不变。
- 覆盖：`RUN-10`（`docs/features/runtime/ops/RUN-10.md`、8 个 Rust 单元测试、88 条真实 PTY/TSV/JSON 断言）。

### 2.2 工具链

- 新增 `rust-toolchain.toml`：固定 **Rust 1.101.0**（rustfmt + clippy）；`Cargo.toml` 的 `rust-version = "1.93"` 继续作为 MSRV。
- 新增 `.node-version`：固定 **Node.js 22.23.5**；CI 与 Release 改用 `node-version-file`。
- `.github/workflows/ci.yml` / `release.yml`：常规测试、审计、发布显式固定 1.101.0；MSRV job 用 `cargo +1.93.0 check --locked --all-targets`；本地工具链已安装 1.101.0。
- 其他差异（已处理或记录）：本地 macOS arm64 vs CI Ubuntu/Windows（无 PR macOS 测试）；CI 全新 `npm ci`/`--locked` vs 本地已有依赖；常规测试 Chrome 不固定，baseline job 固定 111/109/105；CI 另有 MSRV/baseline/audit，本地 `run-all.sh` 已补齐 audit/deny/基线探针/功能追踪，平台矩阵与 MSRV/旧 Chromium 仍由 CI 负责。
- Release 不再从已删除的 `docs/releases/` 读取说明，改用 GitHub 生成式 release notes。

## 3. 测试执行

### 3.1 Rust 单元/契约测试

命令：`cargo test --locked --no-fail-fast --test unit_runtime ... --test unit_delivery`（14 个按大类拆分的测试目标）。

- 结果：**607 passed / 0 failed / 10 ignored**（10 个 `#[ignore]` 仅作为隔离子进程 helper，由父测试实际调用并通过）。
- 覆盖：配置/锁/优先级、路径与编码、渲染与 URL/协议、插件宿主与格式化、压缩包提取/预算/链接/加密会话、搜索分批/游标、源码分块/轻量/头部、媒体/导出、界面静态契约、工程门禁与功能追踪等。

### 3.2 功能集成测试

命令：`node tests/run-feature.mjs`（真实二进制、真实临时配置、真实 HTTP、真实 PTY/Chrome）。

- 结果：**95 features / 10219 assertions passed / 0 failed / 0 zero-assertion**，耗时 144.1s（`--jobs 4`）。
- 覆盖：95 个功能点各一个以上场景；含 `RUN-10` 真实 PTY、`SEC-01` 真实 TTY 信任询问、`SEC-09` 真实 TLS 与 308、`ARC-05` 真实加密 ZIP/7z 与解锁流程、`PLG-06..09` 真实 Prettier Worker/Java、`EXP-02..05` 真实 PNG/PDF/单文件 HTML/离线包与 `file://`、`UI-*` 表驱动宽度/主题/TOC/loading/无 JS/打印/焦点等。

### 3.3 工程门禁

- 本地全量：`bash tests/run-all.sh`（Rust 1.101.0、Node 22.23.5）— **exit 0，`ALL LOCAL CHECKS PASSED`**。
  - 功能追踪：14 大类 / 22 小类 / 95 功能点 / 1546 分支行 / 95 场景全部匹配。
  - 文档链接：1382 条通过；CSS 基线：12 个样式表通过；JS 基线：target `chrome111` 通过；代码规模：生产 134 文件 / 测试 266 文件 / 生产函数 1879，超限 0。
  - 依赖审计：`cargo audit` 通过；`cargo deny` 的 advisories / bans / licenses / sources 全部通过。
  - 源码性能（100KB/1MB/10MB 文本、1MB Rust）：114ms / 82ms / 170ms / 96ms，均在预算内。
  - 111 基线探针通过；产物冒烟 PASS=7 FAIL=0；最终输出 `ALL LOCAL CHECKS PASSED`。
- CI：`ci.yml` 现包含 typecheck、fmt、clippy `--locked -D warnings`、`cargo test --locked`、功能追踪、文档链接、CSS/JS 基线、代码规模、feature 集成、性能、产物冒烟；另有 MSRV、pinned Chromium baseline、audit/deny job。本地 `run-all.sh` 对应执行 typecheck、fmt/clippy、cargo test、功能追踪、文档链接、CSS/JS、代码规模、audit/deny、release 构建、全部集成、111 基线探针、源码性能与产物冒烟。
- 全量并行运行中暴露的测试竞态已收敛：`SEC-01`/`SEC-09` 临时端口绑定重试、`PLG-07` 超限 body 的分阶段原始 HTTP 发送、`PLG-07` 超时标记测试放宽等待；均为测试稳定性调整，不改变生产行为。

## 4. 证据

证据目录：[`docs/testing/evidence/2026-12-26/feature-rebuild/`](../evidence/2026-12-26/feature-rebuild/)。由 `node tests/visual-story.mjs --out ...` 用新二进制、真实 Chrome 与临时数据生成；页面岛错误均为 0。

| 截图 | 内容 |
|---|---|
| [directory-1440.png](../evidence/2026-12-26/feature-rebuild/directory-1440.png) | 1440 目录页：顶栏、面包屑、五列列表、图标与操作 |
| [document-1440.png](../evidence/2026-12-26/feature-rebuild/document-1440.png) | 1440 Markdown 文档：TOC 岛、正文、表格、代码条、操作 |
| [document-390.png](../evidence/2026-12-26/feature-rebuild/document-390.png) | 390 移动布局 |
| [source-1440.png](../evidence/2026-12-26/feature-rebuild/source-1440.png) | 源码页：行号、高亮、minimap/滚动条 |
| [search-1440.png](../evidence/2026-12-26/feature-rebuild/search-1440.png) | 搜索结果页 |
| [empty-1440.png](../evidence/2026-12-26/feature-rebuild/empty-1440.png) | 空目录 |
| [error-404.png](../evidence/2026-12-26/feature-rebuild/error-404.png) | 404 错误页返回上一页/首页 |
| [settings-run-1440.png](../evidence/2026-12-26/feature-rebuild/settings-run-1440.png) | 运行单元设置页 |
| [settings-global-1440.png](../evidence/2026-12-26/feature-rebuild/settings-global-1440.png) | 全局设置页 |

终端证据（真实 PTY/TSV/JSON）：`instances-120.txt`、`instances-80.txt`、`instances-60.txt`、`instances-40.txt`、`instances.tsv`、`instances.json`；`manifest.json` 记录页面标题、URL 与岛错误。`instances-80.txt` 展示窄终端的单元格换行，`instances-40.txt` 展示五字段堆叠回退。

## 5. 已知边界与未修问题

本轮以规范、夹具和测试重建为目标，未改变生产行为（除 instances 排版与工具链/文档/测试结构）。重建过程中通过实际运行确认了以下边界/疑似缺陷，已写入对应规范「已知边界」并由测试锁定当前行为，后续可作为独立修复项。2026-12-26 后续修复批次已处理第二 origin 隐藏项、配置损坏/权限/全局保存事务、归档离线导出与 `files` 计数、保存并重启请求清理竞态，详见 [2026-12-26-fix-batch.md](2026-12-26-fix-batch.md)；以下仅列仍未修复项：

- **运行/配置（尚未修复）**：`plugins.toml [plugins]` 当前只保留不被宿主消费。
- **安全/HTTP**：`/_nav` 404/500 与成功 JSON 缺少部分安全头；`safe` 下 HTML 仍可 `?download=1`；插件关闭 `ext-html` 时 safe/trusted 的 HTML 会变成主 origin 附件；`?zip=1` 不触发打包，只有 `?download=zip`。
- **格式化请求体上限**：`/_format` 超过 33 MiB 时服务端返回 413「请求体过大」并关闭连接；客户端若仍在写入，未读数据会触发 TCP RST，可能只看到 `fetch failed`/`EPIPE` 而非 413。集成测试以分阶段原始 HTTP 发送锁定服务端文案，该传输层竞态留作后续独立评估项。
- **压缩包**：ZIP 重复路径由 zip 库去重而非整包拒绝；ZIP 不支持压缩方法会落到通用“无法预览压缩包”；ZIP/离线 token 共用池。
- **前端/媒体/搜索/导出**：仅直接切换 `data-palette` 不触发 minimap 重绘；TOC 点击不更新 `location.hash`；真正禁用 JS 时复制/查找按钮仍可见但无事件；`app.js` 失败与禁用 JS 是两种不同降级；搜索继续/重试文案写入图标 span 导致可见文本错误；媒体 Range 请求返回 200 全量；`.mp4/.wav` 文本内容会被文本嗅探成源码页；导出插件关闭仍渲染按钮；CORS 成功的外链图片内嵌未在无头环境验证。
- **测试环境**：CI 旧 Chromium 111/109/105、MSRV 1.93、Windows 与 macOS 发布构建属于 CI/Release 覆盖；本地全量使用当前 Chrome、Linux/macOS PTY 与 1.101.0；部分 TTL 类测试以常量/单元覆盖而非真实等待。

### 已确认的预期行为（不计为缺陷）

- **Trusted 文件夹/归档虚拟目录 ZIP 包含隐藏项**：仅 `trusted && !safe` 可用；按完整文件夹下载语义打包整棵子树，包含隐藏文件、隐藏目录、`.git`、`.env`、`node_modules` 等，符号链接仍跳过。目录列表过滤隐藏项属于浏览侧的展示规则；未信任与 safe 模式不能做文件夹打包。2026-12-26 与用户确认这是预期行为，不再列入待修问题。

### 暂缓修复（已记录，不在当前批次）

- **Trusted 归档软链接与真实目录统一**：当前真实目录按 canonical containment 处理软链接（根内可读、根外 403、与 Trust 无关），归档则在 Trusted 下允许软链接指向宿主路径（含 `/etc/passwd`），未信任归档跳过所有链接。拟统一为归档虚拟路径也使用包内 containment，让 Trust 不再影响链接；涉及归档提取策略、目录展示与链接提示文案调整。2026-12-26 决定暂缓，待后续单独设计。

> 保存并重启的 `restart.toml` 清理竞态已在 2026-12-26 后续批次修复（见 [fix-batch](2026-12-26-fix-batch.md)），不再属于暂缓项。

## 6. 结论

- 新功能树、规范、夹具、单元测试与集成测试全部落地并通过；旧文档、旧测试、旧夹具、源码内嵌旧测试已移除。
- `instances` 输出符合「五字段、窄屏换行、不截断、无额外提示」；本地与 CI 工具链已固定到同一版本，剩余环境差异已列明。
- 后续重构/修复应先改对应功能点规范/夹具/测试，再改代码；行为契约仅以当前功能规范和 `docs/architecture.md` 为准。
