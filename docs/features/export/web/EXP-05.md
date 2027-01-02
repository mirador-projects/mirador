---
id: EXP-05
fixture: tests/fixtures/export/web/EXP-05
unit: tests/unit_export.rs::web::exp_05_offline_package_tokens_security
integration: tests/integration/export/web.mjs
---

# EXP-05 离线包导出、token 与安全边界

## 行为

### 服务端入口与 token

`?__mirador=offline` 仅对 Markdown 文件进入 `offline_package`；其他文件 404（导出与 Markdown 渲染固定内置，无插件开关）。导出不再受 trust/safe/open 门禁限制：没有安全模式 403、没有 trusted 检查、没有一次性 `open` 令牌，`open` 查询参数被忽略。

无 `token` 时必须有 `prepare=1`（否则 400 JSON `{"error":"缺少 prepare 参数"}`）；`HEAD` 的 prepare 返回 405。prepare 在 `spawn_blocking` 中调用 `offline::build_zip_with_cancel`（`CancelGuard`/`CancelToken`），生成临时 ZIP 并返回 `{token,name,size,files}`，`name` 是 `<词干>.zip`（去掉 `.markdown`/`.md`）；`files` 是实际写入 ZIP 的条目数（含 `_mirador/*` 共享资产，改写后的 CSS 资产只计一次）。token 池与文件夹打包共用：`MAX_ZIP_TOKENS=8`、`ZIP_TOKEN_TTL=600s`、单包与池内总大小均受 `folder_zip_max_bytes`（默认 256MB）限制；溢出时淘汰最旧 token；单包超限返回 413 JSON（「离线包过大，无法导出」）。`?__mirador=offline&token=` 时必须路径与令牌绑定的 `rel` 完全一致才消费并下载，否则 410 且不消费；下载为 `application/zip` 附件，token 单次使用；未知/过期/重用均 410 文本「下载链接已失效，请重新点击下载」。`HEAD` 下载按 `stream_temp_zip` 返回头。临时 ZIP 在响应体结束/被丢弃或 token 被淘汰时删除。客户端在 prepare 期间断开/取消时，服务端阻塞构建在文档/资源/分块边界停止并删除临时 ZIP（`--verbose` 记录「offline: 请求已取消（客户端断开）」）。

归档内 Markdown 的 offline 请求沿用同一入口、门禁与 token 语义：`rel` 仍是虚拟路径（如 `sample.zip/docs/a.md`），下载名仍取虚拟 rel 词干（`a.zip`），token 仍绑定虚拟 `rel`、单次使用并与文件夹打包共享池。离线包以归档最内层解压树为 root、入口相对该解压树路径（由 `walk.path.strip_prefix(win_root)` 得出，如 `docs/a.md`；嵌套 `outer.zip/inner.zip/doc.md` 取最内层树下的路径）构建，因此 ZIP 含入口 `index.html`、入口可达的文档与资源，不混入真实 root 文件或未引用条目；若入口无法映射到解压树（如归档链接解析到树外宿主路径），退回按真实 root 解析的原有行为（包内仅共享资产）。归档离线始终跟随解压根内链接文档，不读取根外；非 Markdown 条目仍 404。 <!-- repowise-drift-ignore -->

### `build_zip` 打包

入口 Markdown 生成 `index.html`；其他 Markdown 生成 `<rel>.html`；HTML 页保留原 `<rel>` 路径；被链接目录生成 `<rel>/index.html`（目录列表来自 `dir_listing_html`：隐藏以 `.` 开头项与目录 `node_modules`、`target`，目录在前再按名称排序，链接逐段编码）。资源保留原路径。文档与资源统一做路径冲突去重：冲突时在最后一个扩展名前加 `.1`、`.2`…（实测入口 `index.html` 与真实 `index.html` 冲突→`index.1.html`；目录页 `pages/index.html` 与 HTML 页冲突→`pages/index.1.html`；真实 `_mirador/offline.css` 资源→`_mirador/offline.1.css`）。保留 `_mirador/offline.css`（Roboto 字体按正文需要嵌入正体/斜体/Mono 并置于最前，随后按在线级联顺序拼 Markdown/Highlight/App（去除 App 内字体面）/离线补充样式，与在线文档 head、单文件导出同序；其中 App 样式包含共享表格屏幕/打印规则）与 `_mirador/highlight.min.js`；每个离线页内联同一份共享表格列宽运行时（不额外生成脚本文件）；不含 `_mirador/app.js`、TOC、导航或导出界面，也不输出 `data-islands` 岛清单。

`build_zip(root, entry_rel, style, theme, palette)` 没有模式/跟随参数，始终递归跟随 root（归档为解压树根）内同源 Markdown/HTML/目录及 CSS `url()`/`@import` 与 HTML 引用的资源；root 内软链接解析到 root 内文件时按目标打包，指向 root 外的链接不读取、不打包（`safe_file`/`safe_dir` 经 `path_policy::normalize_rel` 严格相对校验 + canonicalize + `is_contained`），链接保持服务端渲染出的根相对地址（如 `/guide.md`；归档包相对解压树，如 `/docs/guide.md`）。目录/HTML 的链接与 `src/srcset/href/poster` 重写为相对包内路径：目标先经 `path_policy::resolve_doc_link`（`LinkRules::OFFLINE`：单次有损解码、`\` 作段分隔、`.`/空段折叠、`%2e`/`..` 解码后校验、越根/外部 scheme/协议相对/query-only 保持原样），再映射到包内路径并保留原始 `?`/`#` suffix；`?`-only 与 `.`/`/` 这类空结果保持原样。CSS 资产 `url()` 重写为相对路径。HTML 页先按编码检测解码为 UTF-8，`normalize_html_charset` 把 `<meta charset>`/`http-equiv` 改为 `utf-8` 或在 `<head>`/`<html>`/doctype 后插入 `<meta charset="utf-8">`（不误改 description 中的 charset 文本）；GBK Markdown/HTML/CSS 均转为 UTF-8 且不出现替换符。路径穿越（`..`）与非法入口被拒绝，不读取 root 外文件。`write_package_zip` 跳过已写入 `page_entries` 的改写 CSS 资产，按实际写入条目数返回 `files`，不重复写入或重复计数。 <!-- repowise-drift-ignore -->

离线页是 standalone 文档：不继承应用的固定外壳视口锁（固定外壳规则只匹配含 `.app` 的应用页面），任何宽度都用原生页面滚动，≤900px 也能滚到文档底部。外壳固定 `<!doctype html><html lang="zh-CN" class="no-export-js" data-theme="<light|dark>" data-palette="<palette>">`，含 `<title>`（文件名）、`_mirador/offline.css`、`_mirador/highlight.min.js` 与内联复制脚本（与单文件导出共用 `web/src/contracts/export-copy-runtime.txt`）、共享表格列宽运行时；`theme/palette` 经 `normalize_export_theme`/`normalize_palette` 归一化（非法值→light/tide）。`_mirador/offline.css` 保留完整 app.css（除重写字体面）与全部色板，不按当前色板裁剪；html 上的 `data-theme/data-palette` 决定离线页实际颜色。主题/色板/标记决定页面 `data-*`，脚本运行后移除 `no-export-js`，为代码块补 `.code-bar`/复制按钮并调用 `window.hljs.highlightElement`（≤256K），复制反馈 3 秒回 idle。打开离线页后，共享列宽运行时按 96px 保底/320px 阈值计算表格列宽：短列不换行，长列拿剩余宽度并在列内换行，表格实际总宽超过正文时才在表格区域横向滚动。

### 客户端

点击「离线包」后关闭导出菜单、全部导出按钮禁用，居中全屏导出遮罩显示不确定进度：消息「正在导出…」、详情「生成离线包」、场景 export、`aria-valuenow` 省略、`aria-valuetext="生成离线包"`、右侧「取消」按钮（不默认聚焦）。离线包进度仍是一次不确定进度更新（`run.update(0, '生成离线包', { indeterminate: true })`），不产生单文件导出的资源路径长 detail；detail 固定为「生成离线包」，不随页面长路径图片/内联 data URI 变化，也不出现 `…` 截断（仍共用 `.loading-detail` 单行省略样式与单行固定高度卡片）。先 `fetch` prepare URL（带当前 theme/palette、导出 abort 信号；`runOfflineExport` 已删除 open-token 读取与 `prepare.searchParams.set('open', …)`），成功且 `size > 1 GiB` 时弹原生确认「离线包约 X.X GB，是否继续导出？」；取消则不下载并恢复按钮，继续则用 `<a download>` 指向 `?__mirador=offline&token=…` 下载 ZIP。遮罩「取消」/Esc 会 abort 在途 prepare 请求、关闭遮罩、恢复按钮，不下载、不弹错误 toast，可立即重试；连接断开还会让服务端阻塞构建在安全点停止并清理临时 ZIP。完成后 `flashDone` 按钮（500ms），失败（HTTP 错误/无 token/网络）显示 toast：优先使用响应 JSON 的 `error`，否则「导出离线包失败，请重试」。过程中按钮禁用，结束恢复。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| prepare/下载 | `doc.md?prepare=1&theme=dark&palette=rose` | 200 JSON `{token,name:"doc.zip",size,files}`；下载 `application/zip`、PK 魔数、附件名；token 单次；带失效 `open` 查询无影响 | 单元 + 集成 |
| 原生页面滚动 | 390×420 打开离线包 `index.html` | `html/body` overflow-y 非 hidden；`scrollHeight > clientHeight`；设置 `scrollTop` 后可滚动到文档底部 | 浏览器 |
| 全量包内容 | `doc.md` 递归 | `index.html`、`guide.md.html`、`sub/index.html`、`page.html`、`pages/index.1.html`、GBK 转储、CSS/图片/`_mirador/*`；无 `_mirador/app.js`、无隐藏/`node_modules`/`target` | 单元 + 集成 |
| 路径冲突 | `collision.md`、`dir-conflict.md`、`_mirador/offline.css` 资源 | `index.1.html`、`pages/index.1.html`、`_mirador/offline.1.css`；引用随改名重写 | 单元 + 集成 |
| 字体按需 | 纯文本 / 仅斜体 / 仅代码 / 斜体+代码 | 1 / 2（正+斜）/ 2（正+Mono）/ 3 个 `@font-face`；无 Material Symbols 数据、无外部字体 URL | 单元 + 集成 |
| 主题/色板 | light+tide、dark+rose、非法值 | html 属性归一化；离线 CSS 全色板保留；file:// 计算样式应用 rose 深色主色 `#ffb0cb`/表面 `#191114` | 单元 + 集成 |
| HTML/CSS/编码 | `page.html`+`assets/*`、`gbk.*` | HTML 路径保留、UTF-8 meta；CSS 链接/`@import`/`url()` 重写；GBK Markdown/HTML/CSS 解码无替换符 | 单元 + 集成 |
| 目录过滤/编码 | `sub/` 有 `a#b&c.md`、`.hidden.md`、`node_modules`、`target` | 目录页列可见项；链接 `a%23b%26c.md.html`；隐藏项不进包、不在列表 | 单元 + 集成 |
| 子目录入口 | `nested/entry.md` | 入口 `index.html`；`nested/sibling.md.html`；相对链接 `nested/…` 与 `../index.html` | 单元 |
| root 内链接跟随 | root 内链接文档、目录与软链接；`../outside.md` 根外目标 | 始终递归打包根内文档/资源；根内软链接按目标打包；根外目标不读取、不打包 | 单元 |
| 链接规则边界 | 尾斜杠 `sub/`、反斜杠 `sub\child.md`、编码分隔 `sub%2Fchild.md`、`./sub/../guide.md`、`%2fguide.md`、`.`/`/`、`?raw=1#h`、`%2e%2e/outside.md`、`%252e%252e/outside.md`、`ftp://`/`//cdn`/`https://` | 尾斜杠与 `.`/`..` 折叠到目标页；反斜杠/编码分隔解析为段；根相对与 query-only 按规则改写或保持；`%2e%2e` 越根不进入包，`%252e%252e` 只解码一次不当作穿越；外部 scheme/协议相对保持原样 | 单元 |
| 入口门禁 | 非 Markdown / 目录标记 | 非 Markdown 404；目录路径上的标记不进入离线入口（按目录页处理） | 单元 + 集成 |
| 常开入口 | Markdown `/doc.md` | `?__mirador=export` 200 渲染页、`?__mirador=offline&prepare=1` 200 JSON（无插件开关） | 集成 |
| 格式化器全关 | 全部可选格式化器被禁用 | Markdown 入口与归档内 Markdown 入口仍可 `prepare=1` 返回 token | 单元 |
| token 错误 | 缺 prepare、HEAD prepare、错误/未知/重用 token | 400 JSON；405；410 文本；路径不符不消费 | 单元 + 集成 |
| 共享池/数量 | 9 次 offline prepare；再 mint 文件夹 zip | 第 1 个被淘汰、第 9 个有效；文件夹 token 继续淘汰最旧 offline；文件夹 token 可下载 | 单元 + 集成 |
| 总大小/TTL | 小限制 `folder_zip_max_bytes`、`--folder-zip-max-bytes 1` | 总量超限淘汰最旧；单包超限 413；跨层契约固定 `ZIP_TOKEN_TTL=600`、`MAX_ZIP_TOKENS=8` | 单元 + 集成 + 跨层契约脚本 |
| 客户端进度/完成 | 真实 prepare 挂起 | 居中不确定动画（无底部 dock、不默认聚焦取消按钮）、按钮禁用、菜单关闭；释放后 anchor 带 token 下载 `doc.zip`，遮罩移除、done 锁与恢复 | 集成 |
| 离线长内容进度 | 临时生成含长路径图片的 `progress-offline-long.md`，挂起 prepare | 仍是不确定进度（`aria-valuenow` 缺失、`aria-valuetext="生成离线包"`）与固定 detail「生成离线包」，不出现长路径/数据 URI/`…`；间隔采样保持一致；释放后正常下载 `progress-offline-long.zip` 并移除遮罩 | 浏览器 |
| 取消与重试 | 真实 prepare 挂起时点「取消」，再重试 | 遮罩移除、0 anchor 下载、无 toast、按钮恢复；重试出现居中遮罩并完成下载 | 集成 |
| 服务端取消 | 大离线包 prepare 期间客户端 abort 连接 | 服务端阻塞构建停止（`--verbose` 记录「offline: 请求已取消（客户端断开）」）、临时 `mirador-offline-*` 删除、服务仍健康 | 集成 |
| >1GiB 确认 | 拦截 prepare 返回 1073741825 字节 | 确认文案「离线包约 1.0 GB，是否继续导出？」；取消 0 下载；继续下载带 token/名称 | 集成 |
| 客户端错误 | 500 JSON 错误 / 畸形响应 | 服务端错误文案 toast / 通用「导出离线包失败，请重试」；遮罩移除、按钮恢复、无下载 | 集成 |
| 离线包离线运行 | 解压后 `file://…/index.html` | 主题色板应用、Roboto 字体、highlight.js、复制按钮反馈、相对链接跳转；零外部请求 | 集成 |
| 离线表格布局 | 解压后 `doc.md.html` 的长网址表 | 共享列宽运行时生效；短列 96px、地址列拿剩余宽度并换行；表格铺满正文、不滚动 | 集成 |
| 归档虚拟入口 | `sample.zip/docs/a.md` | `?__mirador=export` 200；prepare 返回 `a.zip`，files 等于实际条目数；ZIP 含 `index.html`（入口正文、包内相对链接/图片）、可达文档/资源与 `_mirador/*`；真实 root 与未引用条目不入包；token 单次 | 单元 + 集成 |
| 归档嵌套入口 | `outer.zip/inner.zip/doc.md` / `nested.zip/inner.zip/docs/a.md` | 以最内层解压树为 root、入口取相对路径；ZIP 含 `index.html`、引用文档与图片、`_mirador/*`；files 等于实际条目数 | 单元 + 集成 |
| 归档门禁 | 非 Markdown | 非 Markdown 404；归档离线始终跟随解压根内链接文档 | 单元 + 集成 |
| `files` 统计 | 含改写 CSS 资产 / CSS 冲突改名 | `files` 等于 ZIP 实际条目数；每个改写 CSS 只写/计一次；prepare 与 builder 一致 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/export/web/EXP-05/README.md`](../../../../tests/fixtures/export/web/EXP-05/README.md)，含 `doc.md`（长网址表）、`simple.md`、`guide.md`、`nested/`、`sub/`（隐藏项与 `a#b&c.md`）、`page.html`+`assets/`、`collision.md`+`index.html`、`dir-conflict.md`+`pages/`、`encoding.md`+GBK `gbk.*`、小图片；`sample.zip` 由集成场景动态生成（含入口 Markdown、链接文档、HTML、CSS 与图片）；离线长内容进度场景在临时 root 动态生成 `progress-offline-long.md` 与 `progress-long-assets/`（不写入仓库）。
- 单元：`tests/unit_export.rs::web::exp_05_offline_package_tokens_security`，覆盖 `build_zip` 全部布局/改写/冲突/字体/编码/路径穿越、共享文档链接规则边界（尾斜杠、反斜杠、`.`/`..`、编码越根、query-only、外部 scheme）、离线页内联表格运行时与共享 CSS 规则、始终跟随根内链接文档与软链接、根外目标不读取、`files` 实际条目数（含多 CSS 与 CSS 冲突改名）、prepare 与 token 生命周期/入口门禁/共享池/总大小、格式化器全关仍可 prepare、归档入口（解压树为 root、嵌套最内层树、真实 root 隔离、非 Markdown 门禁）。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 固定 `src/http/state.rs` 的 `ZIP_TOKEN_TTL = 600s` 与 `MAX_ZIP_TOKENS = 8`；池满淘汰、单次使用、路径绑定、离线包共享池与总大小上限由 BRW-05 单元/集成行为覆盖（TTL 时长无法用行为等待覆盖）。
- 集成：`tests/integration/export/web.mjs` 的 `EXP-05`（`_web-05.mjs`），真实二进制 HTTP、ZIP 读写、`files` 实际条目数、归档离线入口/资源/嵌套、浏览器进度/确认/错误、`file://` 离线运行与表格列宽布局；`_web-05.mjs` 另调用 `_web-progress.mjs::runOfflineProgressDetail` 验证长内容页面离线进度仍为不确定进度与固定 detail「生成离线包」；共享辅助 `tests/integration/_server-cancel.mjs` 另生成真实大离线包并在 prepare 期间中止连接，验证服务端阻塞构建停止、取消日志、临时 ZIP 清理与服务健康。
- 实现入口：[`src/domain/offline/mod.rs`](../../../../src/domain/offline/mod.rs)（`build_zip`、`collect_package_sources`、`package_link_target`、`package_path_map`、`build_page_entries`、`offline_page_html`、`write_package_zip`）、[`src/domain/offline/html.rs`](../../../../src/domain/offline/html.rs)、[`src/domain/offline/rewrite.rs`](../../../../src/domain/offline/rewrite.rs)（`rewrite_url` 经共享 `path_policy::resolve_doc_link` 解析）、[`src/core/path_policy.rs`](../../../../src/core/path_policy.rs)（`resolve_doc_link`、`LinkRules::OFFLINE`）、[`src/http/export_route.rs`](../../../../src/http/export_route.rs)（`offline_package`/`offline_package_with_source`）、[`src/http/browse/archive_offline.rs`](../../../../src/http/browse/archive_offline.rs)（归档内 Markdown 的离线入口与解压树映射）、[`src/http/dirzip.rs`](../../../../src/http/dirzip.rs)（token 下载）、[`src/http/state.rs`](../../../../src/http/state.rs)（`ZipTokenPool`/`store_zip_token`）、[`web/src/islands/export/run.ts`](../../../../web/src/islands/export/run.ts)（`runOfflineExport`）、[`web/src/table-layout.ts`](../../../../web/src/table-layout.ts)、[`web/src/styles/tables.css`](../../../../web/src/styles/tables.css)。

## 行为边界

- 归档离线入口若无法映射到最内层解压树（例如归档链接解析到解压树外的宿主路径），退回按真实 root 解析的原有行为，包内仅含 `_mirador/*` 共享资产；正常归档条目（含嵌套归档）按最内层解压树构建，不混入真实 root 或未引用条目。
- root 外链接（如 `../outside.md` 或指向 root 外的软链接）不读取、不打包，链接保持相对包 root 的根相对地址（真实 root 包如 `/guide.md`，归档包相对解压树如 `/docs/guide.md`），在 `file://` 下不能跳转；未在预算/限制内收集的链接同理。单文件 HTML 导出会把这类链接绝对化，离线包没有（构建期没有可用的站点 origin）。 <!-- repowise-drift-ignore -->
- `_mirador/offline.css` 保留完整 app.css 的色板与大部分样式（只重写 `@font-face`、追加 Markdown/Highlight/离线补充），不按主题/色板裁剪；主题/色板通过 html 属性选择，体积大于单文件导出。
- TTL（600s）与池上限（8）由 `tests/check-source-contracts.mjs` 固定；10 分钟真实到期等待不在自动化范围（非目标），过期路径由单元 `retain(expires > now)` 覆盖。总大小默认 256MB 的精确池行为在单元用 `with_limits` 验证，集成用 `--folder-zip-max-bytes 1` 验证 413。
- 客户端 >1GiB 确认通过拦截 prepare 响应触发，真实服务器不会在测试中生成 1GiB 包；提示按 `(size/1024^3).toFixed(1)` 显示，实测 1073741825 字节显示「1.0 GB」。
- 离线包导出不使用单文件导出的资源级 detail（`等待图片`/`内嵌资源（i/n）：路径`/`收集链接文档` 等），prepare 期间 detail 始终为「生成离线包」；页面含长路径图片或内联 data URI 也不会改变离线进度文案、出现 `…` 或暴露 data URI。进度合并/截断与单行卡片规则见 EXP-02（离线包只复用遮罩与 `.loading-detail` 样式）。
- 离线页复制按钮在 `file://` 下依赖 `execCommand` 回退（或安全上下文 Clipboard API）；自动化通过覆盖 `execCommand` 验证状态与动画，不验证系统剪贴板实际内容。
