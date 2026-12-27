# 岛运行时收敛与清单契约证据

日期：2026-12-27。本批是架构与测试契约优化，不改变界面布局、文案或 SSR 输出，因此不新增截图；证据为真实浏览器探针、功能集成断言与全量验收记录。

- 报告：[`2026-12-27-island-runtime-contract.md`](../../../reports/2026-12-27-island-runtime-contract.md)
- UI-10 运行时探针原始输出：[`runtime-probes.txt`](runtime-probes.txt)
- 全量验收摘要：[`acceptance-summary.txt`](acceptance-summary.txt)（完整日志由 `tests/run-all.sh` 写入本地 `.logs/run-all.log`，不入库）
- 运行时实现：[`island-runtime.ts`](../../../../../web/src/shell/island-runtime.ts)、[`app.ts`](../../../../../web/src/app.ts)、[`app-shell.ts`](../../../../../web/src/shell/app-shell.ts)
- 运行时探针：[`_island-runtime.mjs`](../../../../../tests/integration/ui/_island-runtime.mjs)
- 跨层契约：[`check-source-contracts.mjs`](../../../../../tests/check-source-contracts.mjs) 的 `UI-10 — shared island runtime and manifest validation` 分组

## 关键断言

- 两种启动路径（设置页/非应用壳与主站应用壳）共用同一 `IslandRuntime`；主站应用壳不再保留私有挂载循环或第二份单例清单。
- `when` 在主站路径真正生效：文档页 `code`/`linetarget` 在 idle 回调前不挂载，源码页 `source` 在相交前不挂载；`export` 作为首屏主操作保持 immediate，后续 immediate 岛（如 `minimap`）照常挂载。
- 路由切换取消旧页面的 idle 任务；切换后无条件触发旧回调（含已取消项）不会把旧岛挂到新页面，也不产生 `errors`；单例 `.totop` 与全局 `.media-viewer-host` 仍各为 1 个。
- 向页面载荷开头注入未注册的 `ghost-island`：`errors` 记录 `ghost-island: island is not registered`，不挂载、不进入 registry，其后的 immediate 岛与后续岛继续挂载。
- 文档、源码、目录、图标目录、压缩包根、加密密码页、错误页与设置页的清单并集等于 `islands.ts` 的 17 个注册岛；`window.__miradorIslands.registry` 列出 17 名。
- 完整页面清单矩阵保留在 UI-01/UI-10 契约；设置页与错误页（BRW-08/运行时回退）的专用页型契约保留必要精确断言；两轮共 23 个测试文件（首轮 15 个；补充源码与 MED-01 8 个）中的重复完整清单检查收敛为与本功能相关的包含/排除检查。

## 复跑

```bash
node tests/run-feature.mjs UI-10 --jobs 1
node tests/check-source-contracts.mjs
bash tests/run-all.sh
```
