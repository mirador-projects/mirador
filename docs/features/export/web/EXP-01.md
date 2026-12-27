---
id: EXP-01
fixture: tests/fixtures/export/web/EXP-01
unit: tests/unit_export.rs::web::exp_01_entry_menu_and_permissions
integration: tests/integration/export/web.mjs
---

# EXP-01 导出入口、按钮、菜单与权限

## 行为

Markdown 文档页由服务端按固定顺序渲染主岛动作：搜索、复制、下载、源码、导出图片、导出 PDF、导出 HTML。三个导出按钮带 `export-action` 类；`export-png` 带 `data-export-name`（去掉 `.md`/`.markdown` 后的词干），`export-html` 带 `data-export-max-bytes`（默认 52428800）、`data-export-max-pages`（200）、`data-export-max-depth`（16）、始终为 `1` 的 `data-export-follow-links` 和 `data-export-offline-url="/<encoded>?__mirador=offline"`。导出不再有 trust/safe/open 门禁：页面不输出 `data-export-offline-open` 或 `data-export-offline-disabled`，离线包 prepare 不带 open 令牌；导出岛也不再读取 `data-export-follow-links`/`data-export-offline-open`，单文件导出始终递归跟随 root 内链接。`--export-max-*` 的 `0` 原样写入属性（表示不限制）。

导出岛只在 `IslandKind::Export` 启用时进入文档页的岛清单（`page_islands`）；它位于文档岛清单末尾。`?__mirador=export` 仅在 Markdown 预览启用、导出插件启用且目标为 Markdown 文件时返回渲染页；非 Markdown 文件、导出插件关闭或 Markdown 预览关闭时返回 404。目录路径上的标记不参与该判断，仍渲染普通目录页（SEC-05）。

有 JS 时点击 `#export-html` 打开 `#export-menu`（`role="menu"`、`aria-label="导出 HTML"`），按钮设置 `aria-haspopup="menu"`、`aria-controls="export-menu"` 与 `aria-expanded`。菜单包含 `#export-single`（单文件 HTML）与 `#export-offline`（离线包），均为 `role="menuitem"`。打开时聚焦首项；上下键在可用项间循环；Esc 关闭并把焦点还给导出按钮；外部点击、窗口 resize、页面滚动关闭菜单。服务端始终输出 `data-export-offline-url`，离线项始终可用，不再有「当前模式下不可用」的禁用分支。导出运行期间三个按钮全部禁用、菜单保持关闭，禁用按钮的程序化点击不能重新打开菜单；完成后 loading dock 移除，按钮恢复（HTML 按钮先进入 500ms 的 `is-done` 锁）。

窄视口或动作放不下时，`islandhead` 岛把动作折叠进「更多」面板（`.island-head.is-collapsed`）。更多面板里：PNG 点击后保持面板打开以便完成态检查；PDF 关闭面板并调用 `window.print()`；`?download=1` 下载链接先闪 `is-done`，650ms 后关闭面板；其他动作立即关闭面板。从更多面板直接点导出 HTML 时，面板先关闭、导出菜单仍打开并聚焦首项；菜单位置在面板关闭前按按钮当时的位置计算（实测随布局变化，见已知边界）。

无 JS 时服务端保留 `html.no-js`，`app.css` 用 `html.no-js .export-action{display:none!important}` 隐藏三个导出动作，正文仍可读。目录、HTML 原页、源码页和文本页不渲染导出动作。导出插件关闭时服务端仍渲染三个按钮，但 `export` 岛不挂载、`?__mirador=export` 与 `?__mirador=offline` 均 404。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| Markdown | `/doc.md` | 动作顺序固定；`follow-links=1`；无 offline-open/disabled；岛清单含 export | 单元 + 浏览器 |
| `.markdown` 词干 | `/notes.markdown` | `data-export-name="notes"`；离线 URL 保留扩展名 | 单元 |
| 自定义上限 | `with_export_limits(1234,7,3)` 与 `(0,0,0)` | 属性原样输出 1234/7/3 与 0 | 单元 |
| 非 Markdown | 目录、HTML、文本、`?raw=1` | 无导出动作/岛；HTML 与文本导出标记 404；目录标记被忽略并渲染目录页 | 单元 + 浏览器 |
| 插件关闭 | `ext-export=false` | export 岛不挂、两个入口 404；按钮仍在标记中但不工作（已知边界） | 单元 + 浏览器 |
| Markdown 预览关闭 | `ext-markdown=false` | 原样回退；导出岛/动作不存在；入口 404 | 单元 |
| 菜单交互 | 打开、上下键、Esc、外点、resize、scroll | 首项聚焦、循环、Esc 回焦、其余关闭；`aria-expanded` 同步 | 浏览器 |
| busy | 单文件导出挂起期间 | 三按钮禁用、菜单关闭、加载 dock 显示、禁用按钮不能重新打开 | 浏览器 |
| 更多面板 | 760px 折叠后 | PNG 保持打开；PDF 关闭并打印；下载 650ms 后关闭；导出 HTML 菜单打开但定位随面板关闭时机变化 | 浏览器 |
| 更多面板已知边界 | 760px 从更多面板点导出 HTML | 面板先关闭、菜单仍打开并聚焦首项；实测位置 27px/487px（另一探测为 8px/8px） | 浏览器 |
| 无 JS | 脚本执行禁用 | 三个导出动作 `display:none`；无菜单；正文可读 | 跨层契约脚本 + 浏览器 |

## 验证映射

- 夹具：[`tests/fixtures/export/web/EXP-01/README.md`](../../../../tests/fixtures/export/web/EXP-01/README.md)，`doc.md`、`guide.md`、`notes.markdown`、`page.html`、`plain.txt`、`sub/` 与复制的 `pic.png` 等小样例。
- 单元：`tests/unit_export.rs::web::exp_01_entry_menu_and_permissions`，覆盖动作顺序、data 属性（始终 follow-links=1，无 offline-open/disabled）、非 Markdown、插件开关、`?__mirador=export` 与服务端无 JS 标记；菜单角色/焦点/键盘/关闭行为由浏览器场景覆盖，不再逐字断言 `export.ts`/`run.ts` 内部实现。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 固定 `html.no-js .export-action` 隐藏规则（authored `base.css`）与已删除的 trust 分支（`export.ts` 无 `exportOfflineDisabled`/「当前模式下不可用」，`run.ts` 无 `exportOfflineOpen`/`followLinks`/`followExportLinks`）。
- 集成：`tests/integration/export/web.mjs` 的 `EXP-01`（`_web-01.mjs`），真实二进制与 Chrome 中的菜单键盘/焦点、更多面板、busy 阻止重开与无 JS 变体。
- 实现入口：[`src/server/content.rs`](../../../../src/server/content.rs)（`doc_page_head`、`offline_package`）、[`src/server/page.rs`](../../../../src/server/page.rs)（`page_islands`、`island_head_html`）、[`src/server/routing.rs`](../../../../src/server/routing.rs)（`handle_special_queries`）、[`web/src/islands/export.ts`](../../../../web/src/islands/export.ts)（`createExportMenu`）、[`web/src/islands/export/run.ts`](../../../../web/src/islands/export/run.ts)（`mountExport`）、[`web/src/islands/islandhead.ts`](../../../../web/src/islands/islandhead.ts)、[`web/src/islands/more.ts`](../../../../web/src/islands/more.ts)。

## 已知边界

- 导出插件关闭时服务端仍渲染导出按钮（`doc_page_head` 不按 `ActionKind::Export` 裁剪动作）。此时 `export` 岛不挂载，按钮可见但无行为；无 JS 时仍由 CSS 隐藏。建议后续在服务端或页面动作层统一隐藏，当前按实测记录。
- 从更多面板直接点导出 HTML 时，导出菜单在面板关闭前按按钮当时的位置计算，随后面板关闭且按钮变为不可见；本次实测 760×900 下菜单位置为 `left=27px, top=487px`，更早一次独立探测为 `8px/8px`。菜单可用且聚焦首项，但位置不稳定；记录为待改进的定位边界。
- 外点关闭导出菜单只关闭不强制回焦；Esc 才把焦点还给 `#export-html`。菜单隐藏后焦点不留在菜单内。
- 目录路径上的 `?__mirador=export` / `?__mirador=offline` 标记被忽略并渲染目录页（沿用 SEC-05 的「真实文件/目录优先」路由语义），并非 404；只有文件的导出入口按 Markdown 条件返回 404。
- 更多面板中的 PNG 导出完成后面板保持打开；本次真实浏览器测试中未复现「程序化下载点击导致菜单关闭」，仅验证下载链接的 650ms 延迟关闭。
- 导出按钮没有 JS 时由 CSS 隐藏而非移除；页面源代码中仍存在三个按钮。
- 导出菜单的无障碍属性、`window.print()` 交接、resize/scroll 关闭由集成浏览器行为验证；这些内部调用语句不作为源码契约。
