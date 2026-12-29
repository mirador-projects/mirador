# 2026-12-28 移除配置迁移脚本 + `--from` 多根覆盖本地验证

## 1. 范围与需求

- 移除独立的配置迁移脚本 `scripts/migrate-roots.mjs`（避免维护/使用迁移工具的心智负担），不再提供迁移选项。
- 旧顶层 `root` 配置仍不兼容：启动失败，但提示改为手动把 `settings.toml` 的 `root` 改成 `[roots]` 表（不自动迁移、不改原文件、不写运行记录）；整份 TOML 损坏/非 UTF-8/`[roots]` 结构错误等既有严格加载行为不变。
- 使用 `mirador run <新实例> --from <源实例> --root ... --root ...` 在本地启动一个多根实例，同时验证 `--from` 复制配置后由显式多根 `--root` 整体覆盖的场景；并补一个临时配置目录的多根源 → 多根覆盖真实验证。
- 同步 RUN-11 规范/夹具/单元/集成、RUN-02/04、SET-01、README、architecture、功能目录与证据。

## 2. 改动与测试映射

| 项 | 文件 | 说明 |
|---|---|---|
| 删除脚本 | `scripts/migrate-roots.mjs` | 已删除；仓库不再提供配置迁移工具 |
| 运行时错误文案 | [`src/settings.rs`](../../../src/settings.rs) | 旧 `root` 启动失败文案改为「运行单元配置仍是旧格式（root 字段），请把 settings.toml 的 root 改为 [roots] 表后重试：{路径}」；仍不改原文件、不写运行记录 |
| RUN-11 规范 | [`docs/features/runtime/cli/RUN-11.md`](../../features/runtime/cli/RUN-11.md) | 标题改为「多根 `--root`、`[roots]` 持久化与严格加载」；删除迁移脚本章节与 8 行迁移脚本分支；更新旧 `root` 失败/共存/`--from` 复制覆盖行、验证映射与已知边界 |
| RUN-11 夹具 | [`tests/fixtures/runtime/cli/RUN-11/README.md`](../../../tests/fixtures/runtime/cli/RUN-11/README.md) | 删除迁移脚本覆盖项与迁移副本说明；更新旧配置描述 |
| RUN-11 单元 | [`tests/unit/runtime/cli/run_11_multi_root_cli.rs`](../../../tests/unit/runtime/cli/run_11_multi_root_cli.rs) | 旧 `root` 错误精确文案更新；24 项保持 |
| RUN-11 集成 | [`tests/integration/runtime/_cli-run11.mjs`](../../../tests/integration/runtime/_cli-run11.mjs) | 删除迁移脚本场景（预览/写入/备份/幂等/共存/JSON/错误/扫描/迁移后启动，原 337 断言）；保留 `--from` 复制与单/多根覆盖测试；旧 `root` 断言更新；标题/注释/imports 清理；现 **250 断言** |
| SET-01 集成 | [`tests/integration/settings/config.mjs`](../../../tests/integration/settings/config.mjs) | 旧 `root` 启动失败断言改为要求提示手动改为 `[roots]`（不再要求指向脚本）；断言数不变 |
| 其他规范 | [`RUN-02.md`](../../features/runtime/cli/RUN-02.md)、[`RUN-04.md`](../../features/runtime/cli/RUN-04.md)、[`SET-01.md`](../../features/settings/config/SET-01.md) | 旧 `root` 失败文案与“须先运行脚本”描述改为“手动改为 `[roots]` 表”；`--from` 旧源说明更新 |
| 文档 | [`README.md`](../../../README.md)、[`docs/architecture.md`](../../architecture.md) | 移除迁移脚本命令与升级脚本步骤；说明手动改写 `[roots]` 形式与不再提供迁移脚本；`--from` 覆盖说明补充 |
| 功能树 | [`tests/feature-taxonomy.json`](../../../tests/feature-taxonomy.json)、[`docs/features/README.md`](../../features/README.md) | RUN-11 标题更新；`--write` 重建（93 功能点不变，分支行 1548→1540） |
| 本地实例与证据 | [`docs/testing/evidence/2026-12-28/remove-migration-script/`](../evidence/2026-12-28/remove-migration-script/) | 2 张真实截图、本地 `--from` 多根实例启动与 `--from` 多根覆盖真实验证输出 |

## 3. 行为说明

- **旧配置**：不再读取顶层 `root`，也不自动迁移；启动失败并给出明确手动改写提示；`root` 与 `[roots]` 共存同样按旧格式失败（需手动删除顶层 `root`）。`[roots]`、损坏 TOML、非 UTF-8、非法根、旧运行记录的严格处理均不变。
- **`--from`**：复制源运行单元的 `settings.toml`（含其它标量、限制、TLS 等与 `[plugins]`），目标为新的运行单元；显式 `--root`（单个裸路径/命名单根或一组多根）整体替换复制来的根集合，多根按新声明顺序写回；源实例配置不变。`--from` 多根场景本身未改动（RUN-11 既有测试保留），本次额外用真实启动验证。
- **本地多根实例**：`demo`（单根 `default`）继续运行于 `127.0.0.1:8000`；以 `--from demo --root 项目:<repo> --root 文档:<repo>/docs --root 测试:<repo>/tests --host 127.0.0.1 --port 8001` 创建并启动 `multi`（配置目录 `.logs/mirador-demo-config`，本地临时目录不入 Git）。`multi` 的 `[roots]` 为新的三根顺序，其它设置从 `demo` 复制；源 `demo` 的 `settings.toml` 字节不变；`instances` 同时列出两者。
- **额外真实验证**：临时配置目录中先启动两根源 `src`（`文档`、`测试`），停止后用 `--from src --root 项目:… --root 文档:… --root 示例:… --port 0` 启动 `dst`；`dst` banner 为 `roots: 3 个`、顺序 `项目`/`文档`/`示例`，`src` 配置不变，`dst` 选择页三根均 200；测试后临时目录与进程已清理。

## 4. 环境

- macOS 27.2.1（arm64）；Rust 1.101.0；Node v22.22.3；Google Chrome 159.0.8154.113（截图）
- 真实 release 二进制 `/Users/hpy/.local/bin/mirador`（= `target/release/mirador`，4.2.0）、真实配置目录、真实 HTTP/Chrome；临时根目录与随机/指定端口。

## 5. 命令与结果

### 5.1 定向验证

| 命令 | 结果 |
|---|---|
| `cargo test --locked --test unit_runtime run_11` | **24 passed** |
| `cargo fmt --all --check` / `cargo clippy --all-targets --locked -- -D warnings` | 通过 |
| `cargo build --release --locked` | 通过（本地实例与截图使用该构建） |
| `node tests/run-feature.mjs RUN-11 --jobs 1` | **PASS=250 FAIL=0**（迁移脚本场景移除后；首次运行因漏恢复 `spawnSync` 引用报 1 处场景错误，恢复 import 后复跑 250/0） |
| `node tests/run-feature.mjs RUN-04 RUN-02 RUN-06 SET-01 --jobs 2` | 54 / 142 / 55 / 52 全过（旧格式文案与 `--from` 回归） |
| `node tests/check-feature-map.mjs` | OK：13 大类 / 21 小类 / 93 功能点 / **1540** 分支行 / 93 集成场景 |
| `node tests/check-code-standards.mjs` | OK（生产 150 文件 / 测试 267 文件 / 生产函数 2118；超限 0） |
| `node tests/check-doc-links.mjs` | 通过（**1934** 链接） |
| `node tests/check-source-contracts.mjs` / CSS / JS 基线 | OK（465 / 15 stylesheets / chrome111） |

### 5.2 本地多根实例与 `--from` 覆盖实测

```text
$ MIRADOR_CONFIG_DIR="$PWD/.logs/mirador-demo-config" \
    /Users/hpy/.local/bin/mirador run multi --from demo \
    --root 项目:"$PWD" --root 文档:"$PWD/docs" --root 测试:"$PWD/tests" \
    --host 127.0.0.1 --port 8001
  roots:       3 个
  项目: /Users/hpy/dev/PROJECTS/vibes/md-preview
  文档: /Users/hpy/dev/PROJECTS/vibes/md-preview/docs
  测试: /Users/hpy/dev/PROJECTS/vibes/md-preview/tests
  listen:      http://127.0.0.1:8001
  unit:        multi
```

- `instances/multi/settings.toml` 的 `[roots]` 顺序为 `项目`、`文档`、`测试`，`port = 8001`；`max_preview = "20M"` 与 `[plugins]` 等从 `demo` 复制；源 `demo/settings.toml` SHA-256 未变。
- `mirador instances`：`demo`（路径）与 `multi`（`3 个根：项目、文档、测试`）；`--json` 中 `multi.root = null`、`roots` 三项。
- `GET http://127.0.0.1:8001/` → 200 `data-page="roots"`、`data-root-count="3"`，卡片顺序 `项目`、`文档`、`测试`；`/项目/`、`/文档/`、`/测试/` 均 200 且 `data-multi-root="1"`、根名对应。
- 临时多根覆盖验证（`--from src` 多根源 + 新三根）：`dst` banner `roots: 3 个`、顺序 `项目`/`文档`/`示例`；`src` 配置字节不变；`dst` 选择页三根均 200。

### 5.3 全量验收

`bash tests/run-all.sh`（最终）：

- **`ALL LOCAL CHECKS PASSED`**
- Rust：**578 passed / 0 failed / 1 ignored**（无 Rust 测试数量变化）
- 功能集成：**93 features / 9448 assertions**，0 failed，0 zero-assertion（较上轮 9535 −87：RUN-11 337→250，其余功能不变）
- 分支矩阵：**1540** 行（−8 迁移脚本行）；集成场景 93
- 源码契约：**465**；CSS：15 个样式表；代码规模：生产 150 文件 / 测试 267 文件 / 生产函数 2118，超限 0
- 文档链接：**1934**
- 其他门禁：typecheck、fmt、clippy、`cargo test`、feature map、audit、deny、release 构建、`baseline-probe --profile=111`、`perf-source`、`smoke-artifact` 全部通过。

## 6. 证据索引

- [`remove-migration-script/README.md`](../evidence/2026-12-28/remove-migration-script/README.md)：移除说明、实例命令与输出、截图索引。
- [`01-multi-root-instance-selection-1440.png`](../evidence/2026-12-28/remove-migration-script/01-multi-root-instance-selection-1440.png)：`multi` 选择页（项目/文档/测试 三根卡）。
- [`02-multi-root-instance-project-root-1440.png`](../evidence/2026-12-28/remove-migration-script/02-multi-root-instance-project-root-1440.png)：`multi` 的 `/项目/` 根目录页（根名/前缀/面包屑正确）。
- 规范与夹具：[`RUN-11.md`](../../features/runtime/cli/RUN-11.md)、[`tests/fixtures/runtime/cli/RUN-11/README.md`](../../../tests/fixtures/runtime/cli/RUN-11/README.md)、[`RUN-04.md`](../../features/runtime/cli/RUN-04.md)、[`SET-01.md`](../../features/settings/config/SET-01.md)。
- 本地实例（运行中，配置在 gitignored `.logs/mirador-demo-config`）：`demo` `http://127.0.0.1:8000/`；`multi` `http://127.0.0.1:8001/`。

## 7. 已知边界与未覆盖项

- **旧配置不再有迁移工具**：只有启动失败提示；用户需手动把 `settings.toml` 顶层 `root = "路径"` 改成 `[roots]` 表（例如 `default = "路径"`），保留其它键与 `[plugins]`；`root` 与 `[roots]` 共存需手动删除 `root`。不自动迁移、不改原文件。
- 历史批次报告/证据（`2026-12-28-multi-root.md`、`multi-root/`）保留当时关于迁移脚本的记录；这些文件是历史验收记录，不代表当前仍提供脚本；当前行为以 RUN-11 规范、README 与 `scripts/` 目录为准。
- 本地 `multi`/`demo` 实例运行在 `.logs/mirador-demo-config`（非默认配置目录，按原有 `demo` 习惯），不随仓库交付；进程 PID 写入 `.logs/*.pid`，重启/清理以实际进程为准。`multi` 仅监听 `127.0.0.1:8001`。
- `--from` 复制包含源配置的标量、限制、TLS 引用与 `[plugins]`；显式 `--root` 只覆盖根集合，不覆盖端口等其它字段（本实例用 `--port 8001` 显式避免与源 `demo` 的 8000 冲突）。
- 未在 CI 运行；本报告为本地 macOS 验收结果；改动未 commit/push。
