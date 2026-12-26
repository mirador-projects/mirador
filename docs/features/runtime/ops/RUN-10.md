---
id: RUN-10
fixture: tests/fixtures/runtime/ops/RUN-10
unit: tests/unit_runtime.rs::ops::run_10_instances_output
integration: tests/integration/runtime/ops.mjs
---

# RUN-10 instances 输出（TTY/TSV/JSON）

## 行为

`mirador instances` 列出当前配置目录中仍在运行的运行单元。人类终端（TTY）输出只包含五个字段，顺序固定为：运行单元、主地址、设置页地址、根目录、配置目录。表头与数据按显示宽度对齐；终端变窄时在单元格内换行，不截断路径，不切换成另一套摘要，也不追加下一步或截断提示。设置页未启动时该字段只显示「未启动」。

终端宽度达到五个表头加列间距（当前为 46 列）时使用表格；更窄的终端无法并排容纳表头，改为仅包含同样五个字段的「标签 值」堆叠输出，值仍按终端宽度换行。`COLUMNS` 与环境 ioctl 决定宽度，最小按 40 列处理，缺省 100 列。

非 TTY（重定向/脚本）继续输出五列 TSV，表头顺序保持 `运行单元 / 根目录 / 主地址 / 设置页地址 / 配置目录`，设置页未启动时保留 `未启动（mirador settings-link <名字>）`；`--json` 继续输出完整字段与 `settings_started`、`settings_link_command` 等脚本字段。空列表输出「没有正在运行的 mirador 实例」，JSON 输出 `[]`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 宽终端表格 | 宽度 160、短路径、设置页已启动 | 表头五字段顺序正确；行对齐；无省略号与提示行 | 单元 + 集成 |
| 中等宽度换行 | 宽度 80，长根目录/配置目录 | 保留表格；长值拆成多行且不丢失；每行不超过宽度 | 单元 + 集成 |
| 窄表格 | 宽度 60 与 46 | 仍保留表头；值在列内换行；无截断 | 单元 + 集成 |
| 极窄回退 | 宽度 40–45 | 五字段标签堆叠；每行不超过宽度；不出现额外字段 | 单元 + 集成 |
| 设置页未启动 | `settings_origin` 为空 | TTY 显示「未启动」；不显示命令或下一步 | 单元 + 集成 |
| 多实例 | 两个在线单元 | 每个单元独立成行/块；不串列 | 单元 + 集成 |
| 空列表 | 无在线记录 | 「没有正在运行的 mirador 实例」 | 单元 + 集成 |
| TSV | 非 TTY 输出 | 固定五列旧顺序；完整长值；未启动保留命令 | 单元 + 集成 |
| JSON | `--json` | 数组与字段完整、可解析、路径不截断 | 单元 + 集成 |
| CJK/宽字符 | 含中文的运行单元名与路径 | 按显示宽度对齐与换行；UTF-8 不截断 | 单元 |
| 宽度来源 | `COLUMNS` 无效或缺失 | 回退 ioctl/100；下限 40 | 集成/单元 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/ops/RUN-10/README.md`](../../../../tests/fixtures/runtime/ops/RUN-10/README.md)（运行期临时配置与真实进程由集成场景生成，夹具只提供最小 root）。
- 单元测试：`tests/unit_runtime.rs::ops::run_10_instances_output`，覆盖渲染顺序、宽度分配、换行还原、TSV/JSON 兼容与中文宽度。
- 集成测试：`tests/integration/runtime/ops.mjs` 的 `RUN-10`，通过真实二进制、真实 PTY 与非 TTY 管道验证在线实例、未启动设置页与 `--json`。
- 实现入口：[`src/instances_cli.rs`](../../../../src/instances_cli.rs)（`render_instances`、`fit_widths`、`wrap_text`、`render_table`、`render_stacked`）。

## 已知边界

- TTY 表格不转义路径中的控制字符；这沿用实例记录来自本机可信配置的假设，非 TTY 的 TSV 也保持原始值。
- 表格不排序：输出顺序沿用 `list_live_instances` 的启动时间与 code 排序。
