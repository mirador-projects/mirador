---
id: BRW-03
fixture: tests/fixtures/browse/directory/BRW-03
unit: tests/unit_browse.rs::directory::brw_03_empty_states
integration: tests/integration/browse/directory.mjs
---

# BRW-03 空目录四态与读取边界

## 行为

目录存在但没有任何可显示行时，服务端渲染 `.empty-state.empty-a`，不渲染 `.dir-head` 或 `.dir-list`。四种互斥展示由 `data-empty-kind`（`empty`/`filtered`）、`data-empty-state`（`root`/`shallow`/`deep`/`filtered`）、`data-empty-filtered` 计数与根目录标记 `data-empty-root="1"` 表达：

- 真空：根目录「根目录为空」（`root`，带 `data-empty-root="1"`）；根的直接子目录「此目录为空」（`shallow`，只有 `返回上一级`）；更深空目录「此目录为空」（`deep`，`返回上一级` 主按钮 + `返回首页` 文字按钮）。
- 过滤后为空：「目录内容未显示 / 暂无可显示的内容。」+ 信息图标芯片「N 项未显示」。
- 所有空态使用 `.empty-icon` 内的 `folder` 图标（不是错误红图标）；错误页使用 `.error-icon` + `error` 图标与 `data-error-page="1"`，两者可明确区分。空态顶部对齐内容岛（归档内空态位于 `.island-head` 正下方），在 1440/390/320 下图标分别为 72/64px 圆底与 36/30px 字形并几何居中；窄屏主按钮占满、次按钮居中文字样式，页面无横向溢出。

计数规则：目录列表与导航默认全部显示，不按名称过滤任何真实条目；`.DS_Store`、隐藏目录（如 `.hidden/`）、隐藏文件（如 `.env`）与 `node_modules` 等 `SKIP_DIRS` 名称都是可见行（目录行或文件行），不计入过滤。`filtered` 空态只由条目 `metadata` 读取失败触发：每个失败条目计 1 项（因此仅含无法 stat 条目的可读目录会显示 filtered 计数）。父链：根不渲染自链；`shallow` 仅有指向 `/` 的「返回上一级」；`deep` 额外有「返回首页」；归档内父链为虚拟路径，非根父级带 `data-loading-scene="extract"`，`/` 为 `generic`。空目录父链接逐段编码且不产生 `//`。

归档虚拟目录复用同一空态：归档根没有条目时为 `shallow`（父链接 `/`、`generic`、无首页）；归档内空目录为 `deep`（父链为虚拟父目录、`extract` + 首页）；归档虚拟根非空时照常显示行。目录内容不自动提供 `index.html`：含 `index.html` 的目录只列出该行，显式访问文件时才返回 HTML。

读取边界：目标子目录 `read_dir` 失败（权限 000）返回 403 错误页「无法访问 / 目录加载失败，请稍后重试」，带错误图标与 `返回上一页`/`返回首页` 操作，不出现 `dir-head`/`dir-list`/面包屑；根目录不可读（权限 000）在真实二进制启动阶段即失败（`根目录无法读取（权限不足）`），不进入服务（与 BRW-07/RUN-02 一致；进程内单元仍覆盖 403 错误页）。`dirrows` 岛在没有行时不会挂载（`root: () => document.querySelector('.dir-row')` 为 null），因此空态与返回链接由服务端直出。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 真空根 | 空根目录 | `empty/root`、`data-empty-root=1`、专用文案、无操作 | 单元 + HTTP |
| 真空浅层 | 根的直接空子目录 | `empty/shallow`、仅父操作 `/` | 单元 + 浏览器 |
| 真空深层 | `parent/child-empty` | `empty/deep`、父 `/parent/` + 首页 `/`，主次层级 | 单元 + 浏览器 |
| 编码空目录 | `中文 目录/空/` | 父链接编码且带尾斜杠，无 `//` | 单元 + HTTP |
| 混合可见目录 | `.hidden` + `node_modules`（原 `filtered/` 夹具） | 两个目录行都出现；不显示空态、无 `data-empty-filtered` | 单元 + HTTP |
| 仅 SKIP_DIRS | 只有 `node_modules` | 列出 `node_modules` 目录行，不进入空态 | 单元 + HTTP |
| 仅隐藏目录 | 只有 `.hidden/` 目录 | 列出 `.hidden` 目录行，不进入空态 | 单元 + HTTP |
| `.DS_Store` | 仅 `.DS_Store`；`.DS_Store` + 隐藏目录；根仅 `.DS_Store` | 显示 `.DS_Store` 文件行与/或隐藏目录行，不进入空态、不计过滤 | 单元 + HTTP |
| 隐藏文件 | 仅 `.env` | 正常显示行，不进入空态 | 单元 + HTTP |
| 元数据失败 | 目录 0444（可列名不可 stat） | 逐条失败计入过滤（2 项），显示 filtered 空态、信息芯片与固定文案 | 单元 + HTTP |
| `read_dir` 失败（子目录） | 子目录权限 000 | 403 错误页、错误图标、无列表/面包屑 | 单元 + HTTP |
| 不可读根 | 根权限 000 | 真实二进制启动失败（「根目录无法读取（权限不足）」）；进程内单元仍覆盖 403 错误页 | 单元 + 集成（启动失败） |
| 归档空态 | 归档空子目录 / 深空目录 / 空归档根 | 复用 deep/shallow；父链 `extract`；头部在空态上方 | 单元 + HTTP + 浏览器 |
| 顶部对齐 | 普通空态 vs 归档空态 | 普通态顶部=内容岛顶；归档态顶部=岛头底部 | 浏览器 |
| 图标 | 空态 vs 错误页 | 空态 `.empty-icon` folder；错误页 `.error-icon` error，颜色不同 | 单元 + 浏览器 |
| 窄屏 | 390/320 | 图标 64/30 居中、主按钮满宽、动作堆叠无溢出 | 浏览器 |
| 不自动 index | 目录含 `index.html` | 列表显示该行且不渲染其内容；显式访问才返回 | 单元 + HTTP |

## 验证映射

- 夹具：[`tests/fixtures/browse/directory/BRW-03/README.md`](../../../../tests/fixtures/browse/directory/BRW-03/README.md)（空目录、权限目录与归档在临时副本中生成）。
- 单元测试：`tests/unit_browse.rs::directory::brw_03_empty_states`，覆盖四态属性/文案/父链、默认全显示（隐藏/`node_modules`/`.DS_Store`）、元数据失败过滤计数、`read_dir` 403、归档空态与 index 行为。
- 集成测试：`tests/integration/browse/directory.mjs` 的 `BRW-03`，真实二进制验证各空态与权限边界（不可读子目录 403、不可读根启动失败），真实 Chrome 验证顶部对齐、图标几何与窄屏。
- 实现入口：[`src/http/browse/mod.rs`](../../../../src/http/browse/mod.rs)（`empty_state_html`、`dir_content_html`、`directory_parent_href`、`list_dir_with`）、[`web/src/styles/settings-help.css`](../../../../web/src/styles/settings-help.css)（`.empty-state.empty-a`）、[`web/src/styles/m3-components.css`](../../../../web/src/styles/m3-components.css)。

## 行为边界

- 本机以 root 身份运行测试时，`0444`/`0000` 权限位不生效，单元/集成中对应断言会自动跳过（集成仍会通过一条说明断言保持计数）；不可读根的集成断言是真实二进制启动失败（不是 403 页面），root 用户下按同一规则跳过。
- 条目 `metadata` 失败与 `read_dir` 迭代中途失败依赖权限/竞态；后者只会提前结束迭代而不增加过滤计数，前者计入过滤计数。
- `data-empty-filtered` 只统计 `metadata` 读取失败的顶层条目，不统计这些条目内部的文件数；默认没有名称过滤。
- 归档虚拟根的“空”与真实根不同：归档根为空时是 `shallow`（父级是真实根），不是 `root`；真正的 `root` 空态只属于站点根目录。
- 目录没有 `.dir-row` 时 `dirrows` 不挂载，因此空态页上的返回定位逻辑不存在；空态的返回链接由浏览器正常导航完成。
- `index.html` 不会因为目录请求被隐式提供；这一点与静态服务器的常见约定不同。
- 当前不提供忽略/过滤设置；`filtered` 计数与空态只由条目 metadata 读取失败触发。
