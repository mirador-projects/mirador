# 测试与验收

功能验收按「功能大类 → 功能小类 → 功能点」组织；功能树、规范与测试映射的唯一入口是 [`docs/features/README.md`](../features/README.md)，测试结构、场景约定与夹具规则见 [`tests/README.md`](../../tests/README.md)。

## 分层

| 层级 | 入口 | 覆盖 |
|---|---|---|
| Rust 单元/契约 | `tests/unit_<category>.rs` → `tests/unit/<category>/<subcategory>.rs` | 纯函数、类型、解析、编码、配置、渲染、插件宿主、静态契约 |
| 功能集成 | `tests/integration/<category>/<subcategory>.mjs` | 真实二进制、真实配置目录、真实 PTY/HTTP/浏览器、真实 Worker/行定位/导出等 |
| 工程门禁 | `tests/run-all.sh` 与 CI | typecheck、fmt、clippy、cargo test、功能追踪、图谱守卫测试、arch-index 自检、文档链接、CSS/JS 基线、代码规模、依赖审计、基线探针、性能、产物冒烟 |

跨层静态契约集中在 [`tests/check-source-contracts.mjs`](../../tests/check-source-contracts.mjs)（**74 项检查**，以 `node tests/check-source-contracts.mjs` 输出为准）：只保留行为测试难以稳定观察的真实计时/尺寸常量、安全/CSP 与内部标记边界、资源嵌入/构建接线与样式表级联顺序、旧内核回退（`@supports`/打印）、单一来源委托、服务端模块依赖门禁（ARCH）与少量行为测试覆盖不到的固定文案。行为可观测的页面 DOM/HTTP/导出/文案改由 Rust 行为测试、Node 纯函数行为断言（`tests/integration/export/_web-pure.mjs`、`tests/integration/plugins/_format-09-pure.mjs`）与真实 Chrome 集成覆盖；私有签名、实现表达式、压缩产物匹配与重复覆盖原则上不再进入契约；剩余少量跨层接线/公式断言（MED-02 host、`app.ts` 共享运行时、PLG-08 超时公式、SRC-04 防抖、EXP-03 表格运行时、UI-10 运行时装配）与 `ui_12_shell_contract.rs` 源码级契约已在 [`tests/README.md`](../../tests/README.md) 逐项登记为 accepted-boundary。UI shell 的 authored CSS 规则断言（`tests/unit/ui/shell/`）与 `app_css()` 压缩规则断言（`ui_06`/`ui_09`/`ui_10`/`ui_12`）作为 accepted-boundary 保留，边界与理由见 [`tests/README.md`](../../tests/README.md)；集成 harness 的 `instances --json`/运行记录/settings-link/停止文件协议边界同样见该文件「测试支持与协议边界」。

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
node --test tools/graph/arch-guard/test/*.test.mjs  # 图谱写入守卫（79 项）
node tools/graph/arch-index/selftest.mjs # 功能映射 + CSS 使用表自检
MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh  # 用户验收通过后按需全量（验收门，见 AGENTS.md）
node tests/visual-story.mjs --out <目录> # 仅用户明确要证据时；缺省写临时目录
```

`bash tests/run-all.sh` 在实时输出到终端的同时，把完整日志写入固定的 `.logs/run-all.log`；`.logs/` 已在 `.gitignore` 中排除，验收日志不进入 Git。需要改路径时可设置 `MIRADOR_RUN_ALL_LOG`。全量验收只在用户验收通过且明确要求、或准备合并/发布时运行：未带 `MIRADOR_USER_ACCEPTED=1` 会直接退出并提示验收门；改完代码先交用户验收（默认只跑定向验证），验收通过后提交一次 commit（不 push）。

CI 在 PR 上运行 Linux/Windows；Linux 跑浏览器/PTY 集成与全部门禁，Windows 跑 Rust 测试、类型检查与构建。PR 不跑 macOS，macOS 由本地与 Release 构建覆盖；最低 Rust 1.93、固定 Chromium 111/109/105、依赖审计各自是独立 job。

## 验收、证据与压测（按需）

- **默认流程**：先复述理解并确认执行 → 需求分析 → 方案确认（含原型/文案）→ 开发与局部验证 → 验收门（等用户）→ 提交（每个要求一次，不 push）；全量验收 `run-all.sh`、截图/证据、报告、`CHANGELOG.md` 与全量计数只在用户要求或发布前更新，不在每次改完代码后自动跑。每次动作收尾保持 clean：过时信息与临时产物不保留，工作树无未提交改动。
- **证据与报告（仅按需，不留历史）**：默认不生成、不写入仓库；用户明确要求时才生成，按用户指定位置输出（如 `node tests/visual-story.mjs --out <目录>`），是否入库由用户决定。历史批次报告与证据已删除，需要追溯时看 Git 历史。
- **性能压测（小规则）**：功能可能影响性能时，功能跑通后先用真实数据压测（真实 release 二进制 + 真实临时根，如 `node tests/perf-search.mjs`；记录首条延迟、总耗时、命中/扫描量、内存等），再按实测数据逐步优化并复测对比；优化前后数据写进验收说明或提交信息。
- **最近一次全量验收**：2027-01-01 批次 `ALL LOCAL CHECKS PASSED`（284s；功能集成 228.3s），当次明细与计数见 [`CHANGELOG.md`](../../CHANGELOG.md) 顶部；之后的小改动未重跑全量，当前静态计数以各门禁脚本实际输出为准。

## 旧文档与旧测试

旧文档（历史 ADR、研究、发布说明、旧手册/参考/报告/证据）与旧测试（按模块聚合的浏览器套件、golden、旧 Rust 集成测试、源码内嵌旧测试、旧夹具）已在功能维度重建时删除；Git 历史保留追溯。当前只保留功能台账与工程门禁所需的文档；不维护旧编号或旧测试命令。
