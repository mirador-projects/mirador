---
id: RUN-10
fixture: tests/fixtures/runtime/ops/RUN-10
unit: tests/unit_runtime.rs::ops::run_10_instances_output
integration: tests/integration/runtime/ops.mjs
---

# RUN-10 instances 输出（TTY/TSV/JSON）

## 行为

`mirador instances` 列出当前配置目录中仍在运行的运行单元。人类终端（TTY）输出只包含五个字段，顺序固定为：运行单元、主地址、设置页地址、根目录、配置目录。表头与数据按显示宽度对齐；终端变窄时在单元格内换行，不截断路径，不切换成另一套摘要，也不追加下一步或截断提示。设置页未启动时该字段只显示「未启动」。根目录列：单根显示该根路径；多根显示 `N 个根：名称1、名称2…`（按根集合声明顺序，只列根名，不含路径）。

终端宽度达到五个表头加列间距（当前为 46 列）时使用表格；更窄的终端无法并排容纳表头，改为仅包含同样五个字段的「标签 值」堆叠输出，值仍按终端宽度换行。`COLUMNS` 与环境 ioctl 决定宽度，最小按 40 列处理，缺省 100 列。

非 TTY（重定向/脚本）继续输出五列 TSV，表头顺序保持 `运行单元 / 根目录 / 主地址 / 设置页地址 / 配置目录`，根目录列使用与 TTY 相同的规则，设置页未启动时保留 `未启动（mirador settings-link <名字>）`；`--json` 继续输出完整字段与 `settings_started`、`settings_link_command` 等脚本字段，并始终包含有序 `roots: [{name, path}]`：单根时 `root` 仍为路径字符串，多根时 `root: null`、`roots` 给出完整根列表。空列表输出「没有正在运行的 mirador 实例」，JSON 输出 `[]`。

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
| 宽度来源 | `COLUMNS` 无效或缺失 | 回退 ioctl/100；下限 40 | 集成（真实 PTY，含无效/缺失 `COLUMNS` 与 30 列输出与 40 列完全一致） |
| 单根回归 | 单根实例（`default` 或命名根） | TTY/TSV 根目录列为路径；JSON `root` 为路径且 `roots` 为一项 `{name, path}`；其余列/字段不变 | 单元 + 集成 |
| 多根根目录列 | 两/三个根，含中文根名与非字母序 | TTY/TSV 根目录列 `N 个根：名称1、名称2…`（声明顺序）；窄终端按普通单元格换行、不截断；五列结构不变 | 单元 + 集成（宽终端 TTY 见 RUN-10；窄终端换行由 RUN-11 单元覆盖；多根 TSV 见 RUN-11） |
| 多根 JSON | `--json` 多根实例 | `root: null`；`roots` 按序给出全部 `{name, path}`；其它 JSON 字段不变、可解析 | 单元（RUN-11）+ 集成（RUN-11） |

## 验证映射

- 夹具：[`tests/fixtures/runtime/ops/RUN-10/README.md`](../../../../tests/fixtures/runtime/ops/RUN-10/README.md)（运行期临时配置与真实进程由集成场景生成，夹具只提供最小 root）。
- 单元测试：`tests/unit_runtime.rs::ops::run_10_instances_output`，覆盖渲染顺序、宽度分配、换行还原、40–45 列堆叠与 46 列表格边界、TSV/JSON 单根兼容、中文宽度；多根根目录列/`roots` JSON/`root: null` 由 RUN-11 单元（`run_11_multi_root_cli`、`_run11_instances_tty`）覆盖。
- 集成测试：`tests/integration/runtime/ops.mjs` 的 `RUN-10`，通过真实二进制、真实 PTY 与非 TTY 管道验证 160/120/80/60/46/45/40 列布局、无效/缺失 `COLUMNS` 与 30 列钳制回退、单根与多根宽终端 TTY 根目录列、未启动设置页、TSV 与 `--json`；多根 TSV/JSON 字段见 RUN-11。
- 实现入口：[`src/instances_cli.rs`](../../../../src/instances_cli.rs)（`render_instances`、`row_from_record`、`root_column`、`fit_widths`、`wrap_text`、`render_table`、`render_stacked`）、[`src/roots.rs`](../../../../src/roots.rs)（`RootSet` 顺序）。

## 已知边界

- `COLUMNS` 无效或缺失时回退 ioctl/100 的“来源”只校验可用表格（<=100、单表头），不严格区分 ioctl 80 与固定 100；30 列钳制已由“输出与 40 列完全一致 + 存在 >30 列行”强断言固定。这是当前接受边界。

- TTY 表格不转义路径中的控制字符；这沿用实例记录来自本机可信配置的假设，非 TTY 的 TSV 也保持原始值。
- 表格不排序：输出顺序沿用 `list_live_instances` 的启动时间与 code 排序。
- 根目录列在多根时只显示根名（`N 个根：名称1、名称2…`），不显示路径；需要完整路径时使用 `--json` 的 `roots` 字段。`root` 字段仅为向后兼容：单根为路径、多根为 `null`，新消费方应优先读 `roots`。旧运行记录（只有 `root`、缺 `roots`）不兼容，被清理且不会出现在输出中（见 RUN-05/RUN-11）。
