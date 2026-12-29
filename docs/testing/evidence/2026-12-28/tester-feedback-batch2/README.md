# 用户测试反馈 · 第二批修复证据（2026-12-28）

对应报告：[`docs/testing/reports/2026-12-28-tester-feedback-batch2.md`](../../../reports/2026-12-28-tester-feedback-batch2.md)。

本批在用户确认方案与文案后落地四项：顶栏文件名（PC 截断悬停完整名 + 手机完整名放面包屑当前项）、
手机目录排序（去表头 + 吸顶工具栏 + 底部排序面板）、上传组件一格一值互斥（TLS 2 + 格式化器 9）、
压缩包提示文案与缓存帮助说明。**2026-12-29 根据用户实测反馈追加修正两处**：手机目录排序改为
面板内暂存、点「完成」才生效（Esc/遮罩/关闭放弃暂存）；窄→宽→窄重绑后打开「更多」菜单动作
不再被隐藏。本目录 43 张截图与全部 JSON 均在**修正后的最终 release 二进制**
（`target/release/mirador` = `/Users/hpy/.local/bin/mirador`，SHA-256
`7c477b8ad030c8dd09d5a267812c9a4d8d1bbbd416c8ccd69503eeb3720784c1`）与真实 Chrome 159 上重新采集；
夹具、配置目录、自签证书与临时解压目录都在临时目录生成，未写仓库运行数据。

本地实例 `demo`（8000，PID 86127）与 `multi`（8001，PID 86141）已用同一构建重启，资产版本
`v=270205020053fd7a`。

## 1. 顶栏文件名与手机目录排序（`title-` / `dirsort-` / `live-`）

详细图表与实测见 [`title-dirsort-README.md`](title-dirsort-README.md)，原始数据见
[`title-dirsort-measurements.json`](title-dirsort-measurements.json)，复现脚本见
[`title-dirsort-evidence.mjs`](title-dirsort-evidence.mjs)。要点：

| 项 | 证据 | 实测 |
|---|---|---|
| PC 截断标题悬停完整名 | [`title-pc-truncated-hover-1440.png`](title-pc-truncated-hover-1440.png) | 107 字符长名在 1440×900 下 `h1.scrollWidth > clientWidth`；悬停后 body portal 气泡 `role=tooltip`、`hidden:false`、文本与完整名一致；宽 400（`max-width:400px`）、高 48（约 2 行，`white-space:normal`/`overflow-wrap:anywhere`）；`top=76 > 顶栏底=68`，在视口内。 |
| PC 未截断不显示 | [`title-pc-untruncated-1440.png`](title-pc-untruncated-1440.png) | `doc.md` 悬停时 `truncated:false`、气泡 `hidden:true`。 |
| 手机完整名、不限行 | [`title-mobile-390-long.png`](title-mobile-390-long.png)、[`title-mobile-320-long.png`](title-mobile-320-long.png)、[`title-mobile-390-longpath.png`](title-mobile-390-longpath.png) | 390/320 顶栏均 56px、`.topbar-title` 为 `display:none`；完整名在 `.crumbs .current`，约 3.3/4.3 行、无裁切、`docScrollWidth=bodyScrollWidth=视口宽`、按钮在顶栏内按序、与主岛间距 6px；多段面包屑下当前项独占整行。 |
| SPA 导航同步 | [`title-mobile-390-spa-long.png`](title-mobile-390-spa-long.png) | `doc.md → /sub/child.md → / → /missing → 长文件` 每步顶栏 56px、无横滚；文件页隐藏顶栏标题并同步当前项；目录根与错误页无当前项、无顶栏标题。 |
| 手机目录默认 | [`dirsort-mobile-390-default.png`](dirsort-mobile-390-default.png)、[`dirsort-mobile-390-noscript.png`](dirsort-mobile-390-noscript.png) | ≤720 表头 `display:none`；吸顶工具栏「当前排序：名称 · 升序」+ 44px `swap_vert`「排序」按钮；按钮先 `disabled`、JS 挂载后启用；无 JS（阻断 `app.js` 的整页直出）保持禁用与默认顺序；无横向溢出。 |
| 排序面板 | [`dirsort-mobile-390-sheet.png`](dirsort-mobile-390-sheet.png)、[`dirsort-mobile-320-sheet.png`](dirsort-mobile-320-sheet.png)、[`dirsort-mobile-390-reopen.png`](dirsort-mobile-390-reopen.png) | 面板 390×430 / 320×430 贴底不裁切；标题「排序」、关闭 `aria-label=关闭排序` 44×44、完成 48px；三个单选行与两个分段均 48px；提示「名称：A → Z」；重开回显当前选项。 |
| 面板内暂存 | [`dirsort-mobile-390-size-desc-sheet.png`](dirsort-mobile-390-size-desc-sheet.png) | 选「大小 + 降序」后：面板选中 大小+降序、提示「大小：大 → 小」；仅暂存——工具栏仍「当前排序：名称 · 升序」、列表仍默认顺序、桌面 `aria-sort` 仍 `[ascending,none,none]`（`pendingSizeDesc390`）。 |
| 完成才生效 | [`dirsort-mobile-390-size-desc.png`](dirsort-mobile-390-size-desc.png)、[`dirsort-mobile-320-time-desc.png`](dirsort-mobile-320-time-desc.png) | 点「完成」后列表才按大小降序（目录仍在前）、工具栏变「大小 · 降序」、桌面 `aria-sort=[none,descending,none]`，面板收起、列表回顶、焦点回「排序」；320 暂存 修改时间+降序 时保持默认，完成后最长摘要「修改时间 · 降序」右缘 184.1 ≤ 按钮左缘 200，工具栏吸顶；重开回显已生效选项。 |
| 取消丢弃暂存 | `title-dirsort-measurements.json`（`esc390`/`reopenAfterEsc390`/`scrim390`/`closeButton390`） | 临时改选后按 Esc、点遮罩、点关闭：收起并把焦点还给「排序」；列表、工具栏、桌面 `aria-sort` 均保持已生效的「大小 · 降序」；Esc 后重开回显 大小+降序，而不是被放弃的修改时间。 |
| 桌面不变 | [`dirsort-desktop-1440-header.png`](dirsort-desktop-1440-header.png) | 桌面表头五列、`aria-sort` 初始 `[ascending,none,none]`、移动工具栏/面板隐藏。 |
| 本地实例实测 | [`live-multi-mobile-title-390.png`](live-multi-mobile-title-390.png)、[`live-multi-mobile-dirsort-390.png`](live-multi-mobile-dirsort-390.png) | 8001 `multi` 实例：真实长名文件顶部完整显示 2 行、顶栏 56、无横滚；`/测试/` 挂载后工具栏可点，选「大小 + 降序」后工具栏与列表同步为「大小 · 降序」。 |

图标子集：新增 `swap_vert` 后从 63 → **64** 个图标、55,568 → **56,532** 字节；普通目录页仍只请求 UI 子集。

## 2. 上传组件一格一值互斥（`upload-`）

详细图表与实测见 [`upload-evidence.md`](upload-evidence.md)，原始数据见
[`upload-measurements.json`](upload-measurements.json)（19 张截图）。要点：

| 项 | 证据 | 实测 |
|---|---|---|
| 全局路径/已选/确认 | [`upload-01-global-path-mode-1440.png`](upload-01-global-path-mode-1440.png)、[`upload-02-global-selected-1440.png`](upload-02-global-selected-1440.png)、[`upload-03-global-confirm-1440.png`](upload-03-global-confirm-1440.png) | 9 个格式化器标题去掉「路径」；占位「不填则自动查找」；按钮「上传文件」；选文件后输入 `value=""` 收起、显示「已选：fake-biome」+「更换文件」+「移除」；确认清单列出 `Web/JSON/文档/配置 · Biome → 上传 fake-biome`，`共 1 项修改`。 |
| 已上传回显与再保存 | [`upload-04-global-uploaded-1440.png`](upload-04-global-uploaded-1440.png)、[`upload-15-tls-uploaded-1440.png`](upload-15-tls-uploaded-1440.png) | 原地保存后芯片变「已上传」、隐藏输入保留 `tools/biome-<hash>` / `tls/cert.pem` 托管路径并带 `data-uploaded="1"`、file 清空、摘要清空；刷新/重新加载后再保存无修改直接提交（`dialogOpened:false`），配置与文件不变。 |
| 移除与 0 字节 | [`upload-08-global-confirm-removed-1440.png`](upload-08-global-confirm-removed-1440.png)、[`upload-13-tls-after-remove-1440.png`](upload-13-tls-after-remove-1440.png)、[`upload-07-global-0byte-1440.png`](upload-07-global-0byte-1440.png) | 移除已上传项后回到空路径输入并聚焦，确认清单为「已移除」；TLS 移除证书后私钥仍「已选：key.pem」、摘要 1 项；0 字节提示「这个文件是空的，请重新选择。」且停留在路径态。 |
| 确认含上传 | [`upload-14-tls-confirm-1440.png`](upload-14-tls-confirm-1440.png) | TLS 确认弹窗 2 项：`TLS 证书 → 上传 cert.pem`、`TLS 私钥 → 上传 key.pem`。 |
| TLS 清除联动 | [`upload-16-tls-clear-disabled-1440.png`](upload-16-tls-clear-disabled-1440.png)、[`upload-17-tls-clear-confirm-1440.png`](upload-17-tls-clear-confirm-1440.png) | 勾选「移除 TLS 配置」后路径/文件输入与芯片「更换文件」「移除」均禁用，确认清单只列 1 项「移除 TLS 配置」不含上传。 |
| TLS 状态行 | [`upload-18-tls-mixed-https-1440.png`](upload-18-tls-mixed-https-1440.png)、[`upload-19-tls-managed-https-1440.png`](upload-19-tls-managed-https-1440.png) | HTTPS 生效且双托管：「当前监听：HTTPS。证书和私钥已上传。」；混合：「当前监听：HTTPS。证书已上传，私钥 \<外部路径\>。」 |
| 帮助新文案 | [`upload-10-tls-help-1440.png`](upload-10-tls-help-1440.png)、[`upload-11-system-tool-help-1440.png`](upload-11-system-tool-help-1440.png) | TLS 帮助：「HTTPS 证书链文件。填服务器上的路径，或上传本机文件，只留一种。」+「选了文件会替换路径；移除文件后可改填路径。证书和私钥要一起配。」；系统工具帮助：「下方可填路径或上传文件，只留一种；找不到可执行文件时不生效。」无「上传优先」。 |
| 手机文件条 | [`upload-05-global-mobile-uploaded-390.png`](upload-05-global-mobile-uploaded-390.png)、[`upload-06-global-mobile-selected-390.png`](upload-06-global-mobile-selected-390.png) | 390×844：`docWidth=390` 无横滚；芯片一行、按钮换到下一行（`sameRow:false`、`wrapped:true`），全部在 picker 内。 |

真实 HTTP 实测：当前已上传配置下提交新证书路径 + 文件 → `400`、错误
`TLS 证书不能既填路径又上传文件，请刷新页面后重试。`、`field=tls_cert_path`，`settings.toml` 与
`tls/` 文件字节均未变；提交当前回显托管路径 + 新文件 → `200`、`uploaded` 含对应字段、托管目录
字节替换；`upload-measurements.json` 另有保存后再保存、确认、`tls_clear` 等原始值。

## 3. 压缩包提示与缓存帮助（`archive-`）

原始数据见 [`archive-copy-help.json`](archive-copy-help.json)。

| 项 | 证据 | 实测 |
|---|---|---|
| 冷进入大压缩包 | [`archive-loading-cold-1280.png`](archive-loading-cold-1280.png) | 176.4 MB / 6001 条目 ZIP（临时生成，真实字节）；遮罩文案 `正在打开压缩包…`、场景 `extract`；约 2.19s 就绪。 |
| 热重进同一包 | [`archive-loading-warm-1280.png`](archive-loading-warm-1280.png) | 退出再进入，遮罩仍准确显示 `正在打开压缩包…`（不再声称“正在解压”）；约 0.98s 就绪、6001 行。 |
| 缓存帮助面板 | [`archive-cache-help-1440.png`](archive-cache-help-1440.png) | 「压缩包解压缓存上限」帮助：含义 `打开压缩包时会先解压到系统临时目录；占用超过此上限时自动清理最久未用的缓存，再次查看时重新解压；正常退出 mirador 后缓存会自动删除。` 注意 `修改上限后需保存并重启才生效，重启时也会清空当前缓存；缓存仍受临时目录磁盘空间限制。` 默认 4 GB / 建议可提高到 16 GB；不再出现“缓存可随时清理”。 |

## 4. 更多菜单重绑修正（`more-menu-` / `live-`）

2026-12-29 用户反馈「手机更多点开后没有展开」；根因与修复见报告 §10。实测：

| 项 | 证据 | 实测 |
|---|---|---|
| 1440→390→360 后重开「更多」 | [`more-menu-after-rebind-390.png`](more-menu-after-rebind-390.png)、[`more-menu-rebind.json`](more-menu-rebind.json) | 页面先宽屏加载，缩到 390 再缩到 360（触发已折叠状态的二次重绑）后点「更多」：`expanded=true`、`panelHidden=false`、面板 150×332（视口内）、`.page-actions` `slotHidden=false`、7 个动作全部可见（首个 138×44）、标签顺序 搜索/复制/下载/源码/导出图片/导出 PDF/导出 HTML；Esc 后 `panelHidden=true`。 |
| 本地 `multi` 实例（8001）复测 | [`live-more-menu-after-rebind-360.png`](live-more-menu-after-rebind-360.png)、[`live-fixes.json`](live-fixes.json) | 真实长文件名页 1440→390→360 后点「更多」：面板高 332、7 个可见动作、`slotHidden=false`。 |
| 本地 `multi` 实例排序暂存/完成 | [`live-dirsort-pending-390.png`](live-dirsort-pending-390.png)、[`live-dirsort-done-390.png`](live-dirsort-done-390.png)、[`live-fixes.json`](live-fixes.json) | `/测试/` 390px：点选 大小+降序 后面板选中 大小/降序、提示「大小：大 → 小」，但工具栏仍「名称 · 升序」、列表仍按名称（`baseline-probe.mjs` 等在前）；点「完成」后工具栏变「大小 · 降序」、列表变 `check-source-contracts.mjs` 等在前、`scrollTop=0`、焦点回 `dir-sort-open`。 |

## 5. 复现脚本

- `title-dirsort-evidence.mjs`（随证据保留；也见 `/tmp/tester-batch2-evidence.mjs`）。
- 上传证据脚本：`/tmp/upload-evidence.mjs`（说明见 [`upload-evidence.md`](upload-evidence.md)）。
- 压缩包文案与帮助：`/tmp/tester-batch2-archive-evidence.mjs`。
- 更多菜单重绑：`/tmp/batch2-more-evidence.mjs`。
- 本地实例快速核对：`/tmp/batch2-live-smoke.mjs`、`/tmp/batch2-live-sort.mjs`、`/tmp/live-fixes-check.mjs`。

所有脚本只读仓库，运行数据在 `/tmp`；截图由真实 Chrome 访问真实 release 服务采集。
