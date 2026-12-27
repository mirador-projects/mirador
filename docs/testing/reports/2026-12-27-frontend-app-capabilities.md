# 前端应用壳、客户端路由与可插拔能力改造（2026-12-27）

## 1. 范围与用户需求

把主站从“服务端直出整页 + URL 参数区分页面/动作”改为前端应用调用后端接口：

- 浏览器首访 URL 先收到快速外壳（顶栏、面包屑、骨架），慢操作（压缩包解压、Markdown/源码渲染、目录遍历）不在首字节返回前同步执行；
- 保留 URL 直达：`/doc.md`、`/a.zip/...`、`?raw=1` 等可刷新/收藏/分享，首访先显示骨架与加载卡，不再白屏卡死；
- 应用内点击链接/标记表单走客户端路由，历史前进/后退、标题/面包屑/TOC/岛屿随内容更新，不整页刷新；下载、外部链接、新标签、原生 HTML/媒体交回浏览器生命周期；
- 去掉无 JS 降级（UI-08）与全局搜索；保留设置页独立 origin/会话；
- 仍为单 Rust 二进制、零外部请求、运行期不需要 Node；
- 功能按自然边界做成可开关能力：新增 `ext-toc`（文内目录）、`ext-file-tools`（页内查找与复制）、`ext-folder-zip`（文件夹打包下载）、`ext-navigation`（全站导航）、`ext-appearance`（外观主题）；`ext-highlight` 与 `ext-source` 解耦；目录行/页面入口/接口/主题加载按能力开关回退；设置页新增「界面与工具」分组；
- 原型与文案审核材料见 [`docs/testing/evidence/2026-12-27/frontend-app-prototype/`](../evidence/2026-12-27/frontend-app-prototype/)（设计原型，不是实现后截图）。

## 2. 实现摘要

- 服务端：新增 `src/server/app_shell.rs`：对带 Fetch Metadata 的浏览器顶层文档导航返回快速外壳（真实顶栏/面包屑/骨架、`data-app-shell`、`data-skeleton`、`data-route-scene`）；`routing.rs` 在 `X-Mirador-Page` 请求上复用现有页面渲染并返回 JSON 页面载荷；非页面响应返回 redirect/document/file/error 指令；原生文档/附件通过一次性 `mirador_shell_bypass` Cookie 完成归档预热后再原生导航，冷启动不带 `X-Mirador-Nav` 的 API 请求移除 Referer 以保留归档直入需密码语义；HTTP 客户端仍得到原有服务端直出页面。
- 前端：`web/src/shell/app-shell.ts` / `page-ui.ts` 提供首访骨架与 loading、客户端路由与历史、表单拦截、动态 highlight 资源、岛屿清理/重挂载、错误页回退与加载超时；`web/src/styles/skeleton.css` 提供目录/文档/源码/通用骨架（含 reduced-motion/移动端/打印规则）。`web/src/app.ts` 分流应用壳与独立设置页。
- 岛屿：14 个 page-scoped 岛返回幂等 cleanup；`appearance`/`dirzip`/`totop` 为单例；`dirzip` 使用 document 委托；避免路由切换重复监听/残留弹层。
- 能力：`IslandKind` 增加 `Appearance/Nav/FileTools/DirZip`，新增 5 个 `ext-*` 插件；`core-navigation` 收敛为面包屑与返回首页，`core-shell` 提供 `core.layout/core.shell`；页面/目录行/顶栏/主题脚本/接口按能力开关回退；设置页插件区新增「界面与工具」组及对应帮助文案。
- 无 JS 移除：删除 UI-08 规范/夹具/单元/集成；`html` 直接输出 `js`，移除 boot 的 `no-js→js` 切换与 `html.no-js` CSS；SET-09 改为设置帮助与折叠；相关集成/单元/夹具/规范清理。同步移除 UI-03/UI-05 的 app.js 失败降级分支（脚本不可用时不再承诺内容可用）。
- 文档：新增 `UI-12` 规范/夹具/单元/集成；更新 `PLG-01/02/04`、`UI-01/04/05/06/07`、`BRW-05/07/08`、`SRC-04` 等规范与功能目录；架构文档同步应用壳与能力模型。

## 3. 改动与测试映射

| 变更 | 功能点/测试 |
|---|---|
| 应用壳、首访骨架/加载卡、客户端路由、原生文档 bypass、能力关闭 | 新增 `UI-12`：`tests/unit_ui.rs::interaction::ui_12_app_shell`（4 项契约）+ `tests/integration/ui/interaction.mjs` 的 `UI-12`（26 断言） |
| 加载遮罩/导航/表单/15s 兜底 | `UI-07`：更新集成断言（59 断言，客户端路由完成即关闭遮罩，保留 180ms 防闪与 15s 兜底） |
| 无 JS 降级移除 | 删除 `UI-08` 规范/夹具/单元/集成；`SET-09` 改为设置帮助与折叠；更新 UI/BROWSE/EXPORT/MD/SOURCE/MEDIA/SET 相关单元/集成/夹具/规范与源码契约 |
| 插件宿主与新能力开关 | `PLG-01`（20 条内置记录、新依赖/能力，38 断言）、`PLG-02`（新贡献/回退，65）、`PLG-04`（四组设置卡片与开关，77） |
| 设置页独立与分组文案 | `SET-05`（四组/独立外壳）、`SET-09`（帮助与折叠）、`PLG-04` |
| 归档会话与新壳交互 | `ARC-05`（166 断言：in-app 解锁、嵌套层、直入需密码、归档 HTML bypass）、`ARC-02`（121） |
| 目录返回定位/表格/行定位/高亮 | `BRW-04`（52）、`MD-02`（119）、`MD-05`（114）、`MD-06`（59）、`SRC-*`、`UI-04` 等 |
| 文档与索引 | 新增 `UI-12` 规范/夹具；`node tests/check-feature-map.mjs --write` 重建功能目录；报告/证据/测试索引更新 |

## 4. 环境

- macOS 27.2.1（本地），rustc 1.101.0，Node v22.22.3，Google Chrome 159.0.8154.113（真实 headless Chrome）；工具链约束仍为 Rust 1.101.0 / Node 22.x / Chromium 111 CSS/JS target。
- 全部测试使用真实二进制、真实临时配置目录、真实 HTTP/Chrome；慢操作通过 harness `setNetworkLatency` 观测，不 mock 业务实现。

## 5. 命令与结果

- `npm --prefix web run typecheck`：通过。
- `cargo fmt --all --check`、`cargo clippy --all-targets --locked -- -D warnings`：通过。
- `cargo test --locked`：**523 passed / 1 ignored / 0 failed**。
- `node tests/run-feature.mjs --jobs 4`：**88 features / 8530 assertions，0 failed**。
- `node tests/check-source-contracts.mjs`：**391 passed**；`node tests/check-feature-map.mjs`：13 大类 / 21 小类 / 88 功能点 / **1366 分支行** / 88 集成场景；`node tests/check-doc-links.mjs`：**1468** 链接检查通过（加入本报告/证据索引后复跑；全量运行时为 1460）；CSS/JS 基线、代码规模（生产 145 文件 / 测试 254 文件 / 生产函数 1950，超限 0）通过。
- `bash tests/run-all.sh`：**ALL LOCAL CHECKS PASSED**（完整日志 `.logs/run-all.log`）：
  - web typecheck、rustfmt、clippy、cargo test（**523 passed / 1 ignored / 0 failed**）、功能追踪（**88 features / 1366 分支行 / 88 集成场景**）、源码契约 **391** 项、文档链接 **1460** 项（最终索引复跑 1468）、CSS/JS 基线、代码规模（生产 **145** 文件 / 测试 **254** 文件 / 生产函数 **1950**，超限 0）、cargo audit/deny、release 构建、功能集成（**88 features / 8530 assertions，0 failed**）、baseline-probe 111、源码性能（100 KB 81ms / 1MB 125ms / 10MB 192ms / 1MB Rust 113ms，均低于预算）、产物冒烟 7/7 全部通过。

## 6. 证据

真实实现截图见 [`docs/testing/evidence/2026-12-27/frontend-app-capabilities/`](../evidence/2026-12-27/frontend-app-capabilities/)：

- `01-first-load-archive-skeleton.png` / `02-first-load-archive-loading.png`：首访压缩包骨架与「正在解压…」加载卡；
- `03-archive-loaded.png`、`04-client-route-document.png`、`05-direct-document.png`：内容落地、客户端路由与直达文档；
- `06-settings-capabilities.png`：独立设置页「界面与工具」能力卡片与帮助入口。

原型与文案审核材料见 [`docs/testing/evidence/2026-12-27/frontend-app-prototype/`](../evidence/2026-12-27/frontend-app-prototype/)。

## 7. 已知边界与未覆盖项

- 非浏览器客户端（无 `Sec-Fetch-Site`）继续得到服务端直出 HTML；应用壳只接管真实浏览器顶层导航，这是保留 HTTP 契约与测试兼容性的双路径。
- 首访 HTML 文档状态码恒为 200；真实错误状态保留在页面载荷/接口中，由客户端渲染错误页。目录缺尾斜杠的 301 仍由服务端返回，不进入外壳。
- 归档内原生 HTML/媒体依赖一次性 bypass Cookie；禁用 Cookie 时可能重复进入外壳流程（未覆盖）。
- 应用内换页回到顶部，不恢复整页浏览器滚动位置；`dirrows` 的返回定位继续按目录记录恢复。
- `app.js` 失败不再提供内容/无 JS 降级；部分 UI-01/UI-04 规范保留“首帧主题脚本仍执行”的观察边界，但页面正文不可用。
- 能力开关按运行单元 `settings.toml [plugins]` 在启动/保存并重启后生效（沿用现有插件模型），不支持运行中热切换；能力粒度为自然功能边界，不是 88 个功能点逐条开关；外部第三方功能插件（非格式化 manifest）未纳入本次。
- 源码格式化进行中切换路由时，底层 Worker/服务端请求可继续存活最多约 5–8 秒，但结果被 disposed 守卫丢弃、不改新页面 DOM；`utils.whenHljsReady` 的一次性加载监听与导出完成后短暂按钮锁定未纳入卸载清理（见子任务报告）。
