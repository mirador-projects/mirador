# 2026-12-29 证据 · 顶栏「运行信息」+ 格式化器保存校验

对应报告：[`docs/testing/reports/2026-12-29-format-validation-and-running-info.md`](../../../reports/2026-12-29-format-validation-and-running-info.md)。

## 环境与构建

- macOS 27.2.1（arm64）、Rust 1.101.0、Node 22.22.3、Chrome for Testing 159.0.8154.112。
- 二进制：`target/release/mirador`，SHA-256 `5fc98a68d5d2ee6e8a254c92a5b835f9a5a0b2d1b7c53ce6ee5f595de3b1fd9a`。
- 校验场景使用临时配置目录与临时假工具脚本（不是仓库夹具内容）；运行信息场景使用本地
  `mirador run demo`（`http://127.0.0.1:8000/`，配置目录 `.logs/mirador-demo-config`），
  仅用本地实例做真实页面截图，不写入仓库。

## 截图索引

| 文件 | 视口 | 内容与实测 |
|---|---|---|
| `01-validating-9-1440.png` | 1440×1000 | 9 格全部填有效路径并确认保存；等待行为 `正在校验格式化器…（4/9）`，进度条 `aria-valuenow=4`/`max=9`、填充 44%，确认/取消禁用变淡，弹窗 `aria-busy=true`；焦点在弹窗宿主，变更清单无焦点框 |
| `02-running-info-1440.png` | 1440×900 | 本地 8000 实例顶栏 `#instance-toggle` 打开浮层：标题/`aria-label`/`data-tip` 均为「运行信息」，含「运行单元 demo」「目录 md-preview」 |
| `03-multi-error-dialog-1440.png` | 1440×1000 | 9 格中 3 格失败（Biome 错上传、rustfmt 错上传、gofmt 错路径）：汇总 `有 3 个格式化器未通过校验。`、3 行错误与「定位」按钮；`定位` 复用 `.action settings-dialog-goto`，焦点环内嵌不裁切；焦点落在首个「定位」 |
| `04-multi-field-errors-1440.png` | 1440×1000 | 点 rustfmt 的「定位」后：弹窗关闭，Biome/rustfmt/gofmt 三格同时行内报错（error 图标 + 文案 + 红描边，已选文件条保留），焦点在 rustfmt 文件选择控件 |
| `05-multi-error-dialog-390.png` | 390×844 | 窄屏弹窗：3 行错误与「定位」单列堆叠，错误列表内部滚动（`max-height:min(30vh,200px)`），汇总仍写明 3 个；无横向溢出 |
| `06-multi-field-errors-390.png` | 390×844 | 窄屏定位后的行内错误与红描边，已选文件条保留，页面宽度 390 无横向溢出 |
| `07-running-info-390.png` | 390×844 | 窄屏顶栏运行信息浮层（300×165），在视口内，无横向溢出 |

## 实测数据

- [`validation-measurements.json`](validation-measurements.json)：9 格有效保存的流式进度快照
  （`4/9`、进度条属性、按钮/弹窗状态、`activeId=settings-confirm-dialog`、弹窗与清单
  `outlineStyle=none`、`listFocusVisible=false`）、保存后 toast 与 9 条路径落盘、无
  `.mirador-probe-*` 残留；3 格失败时的汇总/行文案/按钮 class/焦点、3 格行内错误与
  `is-invalid` 数量、定位后焦点、失败后 `plugins.toml` 与 `tools/` 均未变化；390 宽度与弹窗高度。
- [`running-info-measurements.json`](running-info-measurements.json)：1440/390 两个视口打开前后
  的 `aria-label`/`data-tip`/`aria-expanded`/`aria-controls`、浮层 role/标题/行内容、浮层矩形与
  页面宽度。

## 复现要点

- 9 格有效场景：每个假工具脚本响应 `--version`（输出 `<command> 1.0`）并 `sleep 0.14`，
  其余参数退出 1；服务端并发 4 探测，所以进度实际经过 `0/9 → 4/9 → 5/9 … → 9/9`。
  自动化覆盖在 `tests/integration/settings/_page-set06-validate.mjs`（SET-06）。
- 3 格失败场景：两个错误上传脚本输出 `unrelated-tool 1.0`，一个路径指向同一错误脚本，
  其余 6 格有效且约 120ms 延迟；验证错误收集、定位、行内标红与不落盘。
- 运行信息截图前已安装最新二进制并重启本地 8000/8001/8002 实例；`mirador run demo` 的顶栏
  按钮与浮层均为真实服务端输出。

## 过程中发现并修正的焦点问题

首次采集 `01` 时，9 项变更的清单可滚动，点击「确认保存」后按钮被禁用，浏览器把焦点交给可滚动
的变更清单（Chrome 默认让可滚动区域可聚焦），清单出现蓝色焦点框。这不是校验逻辑问题，但看起来
像选中/报错状态。修正：保存开始时先把焦点移到弹窗宿主（运行时 `tabindex=-1`，弹窗自身
`outline: none`），再禁用按钮；清单正常的键盘焦点环保留。重新采集的 `01` 与
`validation-measurements.json` 显示 `activeId=settings-confirm-dialog`、清单 `outlineStyle=none`；
SET-06 与 SET-08 各补了对应断言。

## 已知边界

- 390 宽时错误列表固定最高 200px，3 行错误需要列表内滚动查看，汇总行仍写明总数；未改变列表
  高度策略。
- 探测假脚本只是测试替身，覆盖 `--version` 输出工具名的正常路径；真实工具以 `--version` →
  `--help` → `-h` 的标记匹配为准，无法识别的程序一律按“不是该格式化器”报错（单元测试覆盖了
  9 个命令与错误程序）。
- 运行信息截图只覆盖本地单根 `demo`（含「目录」行）；多根/站点级错误页行数差异由 UI-01 单元与
  集成覆盖，本证据未重复截图。
