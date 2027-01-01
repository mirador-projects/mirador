---
id: EXP-01
fixture: tests/fixtures/export/web/EXP-01
unit: tests/unit_export.rs::web::exp_01_entry_menu_and_permissions
integration: tests/integration/export/web.mjs
---

# EXP-01 导出入口、按钮、菜单与权限

## 行为

Markdown 文档页由服务端按固定顺序渲染主岛动作：搜索、复制、下载、源码、导出图片、导出 PDF、导出 HTML。三个导出按钮带 `export-action` 类；`export-png` 带 `data-export-name`（去掉 `.md`/`.markdown` 后的词干），`export-html` 带 `data-export-max-bytes`（默认 52428800）、`data-export-max-pages`（200）、`data-export-max-depth`（16）、始终为 `1` 的 `data-export-follow-links` 和 `data-export-offline-url="/<encoded>?__mirador=offline"`。导出不再有 trust/safe/open 门禁：页面不输出 `data-export-offline-open` 或 `data-export-offline-disabled`，离线包 prepare 不带 open 令牌；导出岛也不再读取 `data-export-follow-links`/`data-export-offline-open`，单文件导出始终递归跟随 root 内链接。`--export-max-*` 的 `0` 原样写入属性（表示不限制）。

导出岛始终进入文档页的岛清单（`page_islands`），位于文档岛清单末尾（导出与 Markdown 渲染固定内置，无插件开关）。`?__mirador=export` 仅在目标为 Markdown 文件时返回渲染页；非 Markdown 文件返回 404。目录路径上的标记不参与该判断，仍渲染普通目录页（SEC-05）。

有 JS 时点击 `#export-html` 打开 `#export-menu`（`role="menu"`、`aria-label="导出 HTML"`），按钮设置 `aria-haspopup="menu"`、`aria-controls="export-menu"` 与 `aria-expanded`。菜单包含 `#export-single`（单文件 HTML）与 `#export-offline`（离线包），均为 `role="menuitem"`。打开时聚焦首项；上下键在可用项间循环；Esc 关闭并把焦点还给导出按钮；外部点击、窗口 resize、页面滚动关闭菜单。服务端始终输出 `data-export-offline-url`，离线项始终可用，不再有「当前模式下不可用」的禁用分支。导出运行期间三个按钮全部禁用、菜单保持关闭，禁用按钮的程序化点击不能重新打开菜单；导出显示居中全屏遮罩（可取消，不默认聚焦取消按钮），完成后遮罩移除，按钮恢复（HTML 按钮先进入 500ms 的 `is-done` 锁）。导出中点击遮罩的「取消」会 abort 在途请求、关闭遮罩、恢复按钮，不下载、不弹确认/失败提示，可立即重试。

窄视口或动作放不下时，`islandhead` 岛把动作折叠进「更多」面板（`.island-head.is-collapsed`）。更多面板里：PNG 点击后保持面板打开以便完成态检查；PDF 关闭面板并调用 `window.print()`；`?download=1` 下载链接先闪 `is-done`，650ms 后关闭面板；其他动作立即关闭面板。

**导出子菜单与更多面板是父子层**：折叠态点 `#export-html` 时导出菜单打开并聚焦首项，更多面板保持打开（导出按钮仍可见，菜单按可见按钮定位）；Esc 第一次只关导出菜单并把焦点还给可见的导出按钮，第二次才关更多面板；外部点击同时关闭子菜单和父面板；选择「单文件 HTML」或「离线包」后子菜单与父面板一起关闭，焦点回到可见的导出按钮（折叠态回焦「更多」按钮），随后正常进入导出流程。桌面内联的导出菜单没有父层，行为不变。

目录、HTML 原页、源码页和文本页不渲染导出动作。无 JS 降级已移除：不再通过 `html.no-js` 隐藏导出动作，禁用脚本时导出入口不在保证范围。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| Markdown | `/doc.md` | 动作顺序固定；`follow-links=1`；无 offline-open/disabled；岛清单含 export | 单元 + 浏览器 |
| `.markdown` 词干 | `/notes.markdown` | `data-export-name="notes"`；离线 URL 保留扩展名 | 单元 |
| 自定义上限 | `with_export_limits(1234,7,3)` 与 `(0,0,0)` | 属性原样输出 1234/7/3 与 0 | 单元 |
| 非 Markdown | 目录、HTML、文本、`?raw=1` | 无导出动作/岛；HTML 与文本导出标记 404；目录标记被忽略并渲染目录页 | 单元 + 浏览器 |
| 格式化器全关 | 全部可选格式化器被禁用 | Markdown 仍渲染并挂导出岛；`?__mirador=export` 200、`?__mirador=offline&prepare=1` 返回 token | 单元 |
| 菜单交互 | 打开、上下键、Esc、外点、resize、scroll | 首项聚焦、循环、Esc 回焦、其余关闭；`aria-expanded` 同步 | 浏览器 |
| busy | 单文件导出挂起期间 | 三按钮禁用、菜单关闭、居中可取消遮罩显示、不默认聚焦取消按钮、禁用按钮不能重新打开 | 浏览器 |
| 导出取消重试 | 单文件导出持有 `guide.md` 请求时点「取消」，再重试 | 当前等待路径显示在 detail；取消后遮罩移除、0 下载、无确认/失败提示、按钮恢复；重试完成 `doc.html` | 浏览器 |
| 更多面板 | 760px 折叠后 | PNG 保持打开；PDF 关闭并打印；下载 650ms 后关闭；普通动作关闭 | 浏览器 |
| 导出子菜单（折叠态） | 760px 从更多面板点导出 HTML | 子菜单打开聚焦首项，更多面板保持打开、按钮可见、菜单定位在视口内；Esc 逐层关闭并回焦；外点两层一起关 | 浏览器 |
| 导出命令完成（折叠态） | 从更多面板选择单文件导出 | 子菜单与更多面板一起关闭；导出完成下载 `doc.html`；折叠态回焦「更多」按钮 | 浏览器 |

## 验证映射

- 夹具：[`tests/fixtures/export/web/EXP-01/README.md`](../../../../tests/fixtures/export/web/EXP-01/README.md)，`doc.md`、`guide.md`、`notes.markdown`、`page.html`、`plain.txt`、`sub/` 与复制的 `pic.png` 等小样例。
- 单元：`tests/unit_export.rs::web::exp_01_entry_menu_and_permissions`，覆盖动作顺序、data 属性（始终 follow-links=1，无 offline-open/disabled）、非 Markdown、格式化器全关仍可导出与 `?__mirador=export`；菜单角色/焦点/键盘/关闭行为由浏览器场景覆盖，不再逐字断言 `export/menu.ts`/`run.ts` 内部实现。
- 跨层契约：A7 收敛后本页不再使用源码契约脚本；「离线项始终可用、无 disabled/aria-disabled 与『不可用』文案」由 EXP-01 浏览器场景直接断言（`menu.items[1].disabled === false`、`aria-disabled === null`、无「不可用」文案），trust 时代文案/字段由 UI-11 浏览器可见文本与设置页移除检查覆盖。
- 集成：`tests/integration/export/web.mjs` 的 `EXP-01`（`_web-01.mjs`），真实二进制与 Chrome 中的菜单键盘/焦点、更多面板父子层（保留父面板、Esc 逐层关闭与回焦、外点两层关闭、选完导出后两层一起关闭并完成下载）、更多面板与 busy 阻止重开、单文件导出取消与重试。
- 实现入口：[`src/server/content.rs`](../../../../src/server/content.rs)（`doc_page_head`）、[`src/server/export_route.rs`](../../../../src/server/export_route.rs)（`offline_package`）、[`src/server/page.rs`](../../../../src/server/page.rs)（`page_islands`、`island_head_html`）、[`src/server/file_service.rs`](../../../../src/server/file_service.rs)（`handle_special_queries`）、[`web/src/islands/export/menu.ts`](../../../../web/src/islands/export/menu.ts)（`createExportMenu`）、[`web/src/islands/export/run.ts`](../../../../web/src/islands/export/run.ts)（`mountExport`）、[`web/src/islands/islandhead.ts`](../../../../web/src/islands/islandhead.ts)、[`web/src/islands/more.ts`](../../../../web/src/islands/more.ts)。

## 已知边界

- 外点关闭导出菜单只关闭不强制回焦；Esc 才把焦点还给 `#export-html`。菜单隐藏后焦点不留在菜单内。
- 目录路径上的 `?__mirador=export` / `?__mirador=offline` 标记被忽略并渲染目录页（沿用 SEC-05 的「真实文件/目录优先」路由语义），并非 404；只有文件的导出入口按 Markdown 条件返回 404。
- 更多面板中的 PNG 导出完成后面板保持打开；本次真实浏览器测试中未复现「程序化下载点击导致菜单关闭」，仅验证下载链接的 650ms 延迟关闭。
- 导出菜单的无障碍属性、`window.print()` 交接、resize/scroll 关闭由集成浏览器行为验证；这些内部调用语句不作为源码契约。
