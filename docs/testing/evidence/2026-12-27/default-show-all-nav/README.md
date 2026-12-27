# 默认全显示与导航一致性 — 证据

日期：2026-12-27。本批移除目录列表与导航树的默认隐藏/`SKIP_DIRS`/`.DS_Store` 过滤，导航与目录列表一致显示隐藏项、符号链接与特殊文件；设置页“忽略文件夹”登记为后续 Issue #276（默认不忽略）。同时记录开发前的仓库 `git gc` 与全显示后的导航/目录性能对比。本批不新增布局或文案模板，不新增截图；以单元/集成/浏览器断言、真实 HTTP 冒烟、性能与全量日志为证据。

- 报告：[`2026-12-27-default-show-all-navigation.md`](../../../reports/2026-12-27-default-show-all-navigation.md)
- 全量验收摘要：[`acceptance-summary.txt`](acceptance-summary.txt)（完整日志由 `tests/run-all.sh` 写入本地 `.logs/run-all.log`，不入库）
- 定向功能场景：[`directed-features.txt`](directed-features.txt)（7 场景 / 578 断言）
- 演示服务冒烟：[`demo-smoke.txt`](demo-smoke.txt)（21 项全过：根列表显示 `.git`/`.logs`/`.DS_Store`/`target`；`/dist/` 显示 `__pycache__`；`/.git/` 与懒加载 `dir=.git`、`dir=web/node_modules` 可访问）
- 性能对比：[`performance.txt`](performance.txt)（`/_nav` 41,060 → 55,401 B，约 2–3 ms；根列表 43,112 → 48,688 B；`web/node_modules` 32 行）
- 仓库 gc：[`git-gc.txt`](git-gc.txt)（`.git` 738 MB → 384 MB；format-tools 子模块 263 MB 不变）
- 规范：[`BRW-01.md`](../../../../../docs/features/browse/directory/BRW-01.md)、[`BRW-03.md`](../../../../../docs/features/browse/directory/BRW-03.md)、[`BRW-07.md`](../../../../../docs/features/browse/nav/BRW-07.md)、[`SEC-04.md`](../../../../../docs/features/security/boundary/SEC-04.md)、[`UI-06.md`](../../../../../docs/features/ui/interaction/UI-06.md)、[`UI-11.md`](../../../../../docs/features/ui/interaction/UI-11.md)、[`ARC-06.md`](../../../../../docs/features/archives/browse/ARC-06.md)
- 后续 Issue：[#276 设置页增加忽略文件夹配置（默认不忽略）](https://github.com/mirador-projects/mirador/issues/276)；PR 总 Issue：[#275](https://github.com/mirador-projects/mirador/issues/275)
- 架构分析：见报告第 4 节（共享目录扫描/忽略策略、文件分类/加载场景、路径校验基础函数、预载/大目录性能、文档扫描常量重命名）。

## 关键验证

- **默认全显示**：目录列表显示 `.hidden/`、`node_modules/`、`__pycache__/`、`.DS_Store`、`.env`；`/dist/` 不再 filtered 空态，而是列出 `__pycache__`；`filtered` 空态仅由条目 metadata 读取失败触发（0444 夹具）。
- **导航一致**：根导航包含 `.hidden-dir`、`node_modules`、`.DS_Store`、符号链接（文件/目录）、FIFO/socket；隐藏目录与 `node_modules` 可懒加载；链接/特殊条目为 `type:"file"`、无 `loading_scene`、不展开；`dir=` 对符号链接段仍 404。
- **安全边界不变**：根内链接可访问、根外 403、断链/循环 404、FIFO/socket 不挂起；`..`/绝对路径/反斜杠/NUL/盘符仍拒绝；文件夹打包仍跳过链接与特殊文件。
- **源码契约**：BRW-01 组固定旧 `SKIP_DIRS` 与隐藏/`.DS_Store` 过滤移除、导航非跟随分类与懒加载符号链接拒绝；总计 465 项。
- **全量**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）；最终计数见验收摘要。

## 复跑

```bash
cargo test --locked --test unit_browse --test unit_security --test unit_ui --test unit_archives
node tests/run-feature.mjs BRW-01 BRW-03 BRW-07 SEC-04 UI-06 UI-11 ARC-06 --jobs 1
node tests/check-source-contracts.mjs
node tests/check-feature-map.mjs
node tests/check-doc-links.mjs
node tests/check-code-standards.mjs
bash tests/run-all.sh
```
