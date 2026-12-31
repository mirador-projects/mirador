# 原型：行级流式 + JetBrains 行布局（2027-01-01）

> **归档说明（确认后归档）**：本目录是**确认前原型**，从 `.logs/prototype/search-line-streaming/` 原样归档（README、copy-checklist、build.mjs、prototype-check.json、9 张 png；未含 `run.log` 与临时帧）。原型用真实文件组流拆平成行，并把原型 DOM/样式/虚拟列表 JS **注入**真实搜索浮层；**未改任何生产代码**。它只是方向确认图，**不是实现后证据**。
>
> **与最终实现的差异**：最终实现已落盘并由真实证据验证，见 [../final/README.md](../final/README.md)（45/45、34 张截图）：服务端内容范围直接发**行级 hit**（`kind:line, path, line, text 完整物理行, href, locate`），不再有文件组/每文件 200 行/2MiB/查询 100 字符/片段 240 字符限制；前端内容与名称**两个范围都窗口化**（视口 ±6 + 选中行、固定行高 44/48、`listHeight=total×44`），两个范围都改为**数据快照恢复**（不再 innerHTML），流式摘要/窗口用 rAF 合并；超过 `--max-preview` 的行 `locate:false`、`href` 为普通文件页、点击打开不定位（`aria-label`「打开 {path}（仅打开文件）」、`title`「{path}（文件过大，仅打开文件）」）；超限文件不再被搜索跳过。原型只演示内容行布局/窗口化/注入恢复，没有覆盖名称窗口化、数据快照、超限打开模式与去限制。
>
> 原始状态记录（保留）：**状态：待确认**（实现前原型；未改任何生产代码）。当时工作树里是上一版“文件组 + 展开”的流式实现（未提交、测试全绿），本原型是用户提出的新方向；确认后直接替换为行级流式 + 本布局 + 窗口化。
>
> 用户确认的方向：**按行级流式第一条做**（暂不做索引）——内容范围每条匹配行就是一个结果；左侧匹配片段（高亮命中）、右侧文件名 + 行号；不再有文件头/分组和展开/收起；**去掉搜索侧限制**（2MiB 读取上限、每文件 200 行、查询 100 字符、片段 240 字符截断全部取消）；大结果量用窗口化（只渲染视口附近的行）。

## 截图（真实 release 服务 + 真实 Chrome；仅把行级原型 DOM 注入真实搜索浮层）

| 文件 | 状态 | 关键点 |
|---|---|---|
| [01-streaming-first-rows.png](01-streaming-first-rows.png) | 内容范围 · 流式中（8 条） | 「已找到 8 条匹配」；每条匹配一行：左侧片段（`PostMapping` 黄底高亮），右侧 `ApprovalController.java  4`；整行选中蓝色；底部固定「正在搜索…」；无展开/无停止按钮 |
| [02-streaming-more-after-scroll.png](02-streaming-more-after-scroll.png) | 滚到中部后再追加 | `scrollTop` 240→240；已渲染行 id/位置不变（前 25 行不挪动）；底部 loading 行位置 784→784；新行只接在末尾（下方）；无自动滚到底 |
| [03-done.png](03-done.png) | 内容范围 · 自然结束 | 「找到 128 条匹配」；loading 行隐藏；无分页/「已显示」/展开/收起文案 |
| [04-broad-windowed-streaming.png](04-broad-windowed-streaming.png) | 宽泛查询 `needle` · 流式中（已收 1200/4800 条） | 窗口化：4800 行数据只渲染 25 行 + 缓冲（DOM 351 节点）；滚动到任意位置行都能即时出现 |
| [08-broad-windowed-done.png](08-broad-windowed-done.png) | 宽泛查询 · 完成 | 「找到 4800 条匹配」；DOM 357 节点（26 行）——行数再多 DOM 也基本恒定 |
| [05-name-scope-unchanged.png](05-name-scope-unchanged.png) | 名称范围 · 不变 | 仍是文件/目录行（左侧路径高亮、无右侧列），摘要「找到 21 个结果」；只有内容范围改行级行布局 |
| [06-restored-partial.png](06-restored-partial.png) | 重开恢复（中断记录） | 恢复 36 行、「已找到 36 条匹配」、选中第 6 行、滚动位置 120；无 loading 行；不自动重搜 |
| [07-partial-failure.png](07-partial-failure.png) | 部分失败 | 保留 12 行 +「已找到 12 条匹配」；底部固定行「搜索失败，请重试。」+「重试」 |
| [09-mobile-streaming.png](09-mobile-streaming.png) | 移动端 390 | 单行行高 44px，右侧文件名+行号在浮层内（无横向溢出）；底部 loading 行；无展开/停止 |

## 实测数据（`prototype-check.json`，12/12 项检查）

- 数据：真实 `/_search?...&scope=content` 流（文件组）在原型中**拆平成行**——`PostMapping` 128 行、`needle` 4800 行；长行片段把命中挪到靠左可见（`…` 上下文 + 省略），例：`…与回滚策略等细节。 控制器里最终调用 @PostMapping("/{id}/approve") 完成审批。`
- 行布局：高 44px（移动端 48px）；每行 1px 分隔线（`outline-variant`，与结果区其它分隔线同色）；左片段用**应用正文字体**（Roboto 13px，与现有内容行一致，中文/代码都自然）单行省略；右 `文件名(500)  行号`（行号 `outline` 色、`tabular-nums`）；hover 背景、选中行蓝色；`title` 与 `aria-label` 带完整相对路径/行号；整行可点。
- 流式：8 条 →「已找到 8 条匹配」；追加到 43 条时 `scrollTop` 240→240、可见行位置不变、底部行 784→784。
- 完成：`找到 128 条匹配`；`expandButtons=0`、`stopButtons=0`。
- 宽泛：4800 行时只渲染 25 行（DOM 351 节点，含页面其它固定节点）；对比上一版“文件组 + 隐藏行”在仓库根 38 万行时的 42.7 万节点。
- 恢复：`已找到 36 条匹配`、`scrollTop=120`、选中第 6 行、无 loading 行。
- 移动端 390：`docScrollWidth=390`、`scrollWidth=390`、行高 48、loading 行可见。
- 样式调整记录（用户复核）：初版片段用代码字体（Roboto Mono）+ 无行分隔线，反馈“字体奇怪、行边界不清”；已改回应用正文字体、加 1px 行分隔线、行高 40→44（移动端 48）、文件名加重/行号变淡，并等 `document.fonts.ready` 后再截图。

## 实现方式与限制（原型 vs 最终实现）

- **仅原型**：`build.mjs` 用真实 `target/release/mirador` 起临时根（21 个 Java 控制器 + `architecture-review.md` + 1200 个 bulk 文件），注入原型 DOM/样式/虚拟列表 JS 到真实搜索浮层；未改 `web/src`、`src`、测试或规范。
- **行数据来源**：当前服务端仍是文件组流（每文件最多 200 行、2MiB/100 字符/240 片段限制仍在）；原型把真实文件组拆成行、对长片段模拟“命中靠左”的重开窗。**最终实现**：服务端内容范围改为**行级 hit**；去掉 2MiB、200 行、100 字符、240 片段限制（完整行文本；大文件分块流式读）；前端单行省略显示；点击打开完整源码并定位 `#L<n>C<a>-<b>`。
- **窗口化**：原型用固定行高 40px + 绝对定位 + 视口 ±6 行缓冲；最终实现需接入控制器（追加只更新末尾/总数、选中、键盘 ↑↓/Enter 滚动到可见、恢复记录存行数据+选中索引+scrollTop、重新渲染时先设虚拟高度再恢复 scrollTop——原型里踩到过这个顺序坑，已修正）。
- **同一文件的行**：当前逐文件顺序扫描时同一文件的行连续出现；未来并行扫描/加速后可能被拉开——行上自带文件名+行号，仍可读（用户已接受此缺点）。
- **不做的**：索引（用户决定暂缓）；完整虚拟列表以外的高级优化；二进制/归档/PDF 文字解析。

## 待确认（见 [copy-checklist.md](copy-checklist.md)）

1. 计数文案按行：「已找到 N 条匹配」/「找到 N 条匹配」（名称范围仍「已找到 N 个结果」/「找到 N 个结果」）。
2. 右侧只显示**文件名** + 行号（与参考截图一致）；完整路径放 `title`/无障碍标签。若不同目录下有同名文件，是否改显示“最短区分路径”（如 `controller/AuthController.java`）？
3. 单行省略显示 + 命中靠左可见（不换行）；完整行文本仍完整传给前端/可选中复制？
4. 确认后：去掉 2MiB/200 行/100 字符/240 片段限制；大文件分块读；打开侧大文件定位另行修（搜索不跳过、不截断）。

## 运行

```bash
node .logs/prototype/search-line-streaming/build.mjs   # 真实服务 + Chrome，生成 9 张截图与 prototype-check.json
```

确认后实现；实现完成后的真实证据会归档到 `docs/testing/evidence/2027-01-01/search-line-streaming/`。
