# 移除迁移脚本 + 本地 `--from` 多根实例验证（2026-12-28）

## 1. 迁移脚本移除

- 删除 `scripts/migrate-roots.mjs`（不再提供独立迁移工具/选项）。
- 旧顶层 `root` 配置仍不兼容：启动失败并提示手动改为 `[roots]` 表，文案改为
  「运行单元配置仍是旧格式（root 字段），请把 settings.toml 的 root 改为 [roots] 表后重试：{路径}」；
  不改原文件、不写运行记录、不自动迁移。
- RUN-11 规范/夹具/单元/集成、RUN-02/04、SET-01、README、architecture、taxonomy/功能目录同步更新；
  `_cli-run11.mjs` 删除迁移脚本场景（337→250 断言），保留并验证 `--from` 复制与覆盖场景。
- 历史报告与证据（`docs/testing/reports/2026-12-28-multi-root.md`、`multi-root/`）保留当时记录；本次移除见
  [`docs/testing/reports/2026-12-28-remove-migration-script.md`](../../../reports/2026-12-28-remove-migration-script.md)。

## 2. 本机多根实例（`--from` + 多根覆盖）

真实二进制为 `/Users/hpy/.local/bin/mirador`（= `target/release/mirador`，4.2.0）；配置目录
`.logs/mirador-demo-config`（本地临时目录，不入 Git）。

- 源实例 `demo`：单根 `default → /Users/hpy/dev/PROJECTS/vibes/md-preview`，`127.0.0.1:8000`。
- 新实例 `multi` 启动命令：

```bash
MIRADOR_CONFIG_DIR="$PWD/.logs/mirador-demo-config" \
  /Users/hpy/.local/bin/mirador run multi \
  --from demo \
  --root 项目:"$PWD" --root 文档:"$PWD/docs" --root 测试:"$PWD/tests" \
  --host 127.0.0.1 --port 8001
```

- 结果（实际输出）：
  - banner：`roots: 3 个` + `项目` / `文档` / `测试` 三行，`unit: multi`，`listen: http://127.0.0.1:8001`；
  - `instances/multi/settings.toml`：`[roots]` 按新声明顺序 `项目`、`文档`、`测试`；`port = 8001`；
    `max_preview = "20M"` 及 `[plugins]` 等从 `demo` 复制保留；源 `demo` 的 `settings.toml` SHA-256 不变；
  - `instances` TTY：`demo` + `multi`，`multi` 根目录列 `3 个根：项目、文档、测试`，`--json` 根为 `null`、`roots` 为三项；
  - `GET /` → 200 `data-page="roots"`、`data-root-count="3"`，三张根卡按 `项目`、`文档`、`测试` 顺序；
  - `GET /项目/`、`GET /文档/`、`GET /测试/` → 200，`data-root-name` 对应根名、`data-multi-root="1"`。
- 额外真实多根覆盖验证（临时配置目录，测完已清理）：先以 `文档`、`测试` 两根启动源 `src`，停止后用
  `--from src --root 项目:… --root 文档:… --root 示例:… --port 0` 启动 `dst`；`dst` banner 为 `roots: 3 个`
  且顺序 `项目`、`文档`、`示例`，源 `src` 的 `settings.toml` 字节不变，`dst` 选择页 3 根均为 200。
  同一场景亦由 RUN-11 集成断言覆盖（`--from` + 显式多根 `--root` 新顺序覆盖）。
- 当前本地实例：`demo`（`http://127.0.0.1:8000/`）与 `multi`（`http://127.0.0.1:8001/`，选择页）均运行中；
  PID 记录在 `.logs/mirador-demo.pid`、`.logs/mirador-multi.pid`（进程重启后以实际为准）。

## 3. 截图（真实 Chrome 159，运行中的 `multi` 实例）

| 图 | 说明 |
|---|---|
| [`01-multi-root-instance-selection-1440.png`](01-multi-root-instance-selection-1440.png) | `http://127.0.0.1:8001/` 选择页：三张根卡 `项目`、`文档`、`测试`，按声明顺序，编码链接 `/%E9%A1%B9%E7%9B%AE/` 等。 |
| [`02-multi-root-instance-project-root-1440.png`](02-multi-root-instance-project-root-1440.png) | `http://127.0.0.1:8001/项目/` 根目录页：`data-root-name="项目"`、`data-root-prefix="/%E9%A1%B9%E7%9B%AE/"`、`data-multi-root="1"`、面包屑根名 `项目`。 |

## 4. 自动化验证

- `cargo test --locked --test unit_runtime run_11` → **24 passed**；
- `node tests/run-feature.mjs RUN-11 --jobs 1` → **PASS=250 FAIL=0**；
- `node tests/run-feature.mjs RUN-04 RUN-02 RUN-06 SET-01 --jobs 2` → 54 / 142 / 55 / 52 全过；
- 最终全量 `bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`（数字见报告）。
