# 用户测试反馈 · 第二批：顶栏文件名与手机目录排序证据（2026-12-28）

范围：顶栏文件名（PC 截断 hover 气泡 + 手机完整名移到面包屑当前项）与手机目录排序（去表头 + 吸顶工具栏 + 底部排序面板）。
真实二进制 `target/release/mirador` + 真实 Chrome（Chromium 111+ 基线）访问临时夹具副本；原始数据见 [`title-dirsort-measurements.json`](title-dirsort-measurements.json)，复现脚本见 [`title-dirsort-evidence.mjs`](title-dirsort-evidence.mjs)（也可从 `/tmp/tester-batch2-evidence.mjs` 运行）。
同目录下的 `upload-*.png` 属于另一项设置上传改动，不在本文件范围。

## 顶栏文件名（`title-` 前缀）

| 图 | 状态 | 实测（`title-dirsort-measurements.json` → `title`） |
|---|---|---|
| [`title-pc-truncated-hover-1440.png`](title-pc-truncated-hover-1440.png) | 1440×900，`src_04_…_stress_test.rs`（107 字符），悬停顶栏标题 | `truncated:true`、`topbarTitleDisplay` 正常；气泡 `hidden:false`、`text` 与完整文件名一致、body portal、`role=tooltip`、`aria-hidden=true`、`pointer-events:none`、`placement=bottom`；气泡宽 400（`maxWidth:400px`，360–420 内）、高 48（约 2 行，`white-space:normal`、`overflow-wrap:anywhere`）；`top:76 > bar.bottom:68`（顶栏正下方），`withinViewport:true`。 |
| [`title-pc-untruncated-1440.png`](title-pc-untruncated-1440.png) | 1440×900，`doc.md`，悬停顶栏标题 | `truncated:false`、气泡 `hidden:true`（未截断不显示）。 |
| [`title-mobile-390-long.png`](title-mobile-390-long.png) | 390×844，同名 107 字符文件 | 顶栏高 56；`.topbar-title` `display:none`；当前项文本与完整文件名一致、`clientWidth==scrollWidth`、无裁切；`white-space:normal`、`overflow-wrap:anywhere`、`-webkit-line-clamp:none`、约 3.3 行；`docScrollWidth=bodyScrollWidth=390`；当前项在面包屑内、`crumb.top>=bar.bottom`、与主岛间距 6px；按钮均在顶栏内且按序。 |
| [`title-mobile-320-long.png`](title-mobile-320-long.png) | 320×700，同名 107 字符文件 | 顶栏高 56；标题隐藏；完整名约 4.3 行、无裁切；`docScrollWidth=bodyScrollWidth=320`；无重叠、按钮在顶栏内按序。 |
| [`title-mobile-390-longpath.png`](title-mobile-390-longpath.png) | 390×844，`非常长的目录名称…/another-very-long-directory-name/very-long-document-name-for-breadcrumb.md` | 顶栏高 56；当前项完整（`very-long-document-name-for-breadcrumb.md`）；面包屑多段链接 + 当前项独占整行，无裁切、无横向溢出。 |
| [`title-mobile-390-spa-long.png`](title-mobile-390-spa-long.png) | 390×844，SPA 导航 `doc.md → /sub/child.md → / → /missing → 长文件` | 每步顶栏均 56、无横向溢出；`doc.md`/`child.md`/长文件时顶栏标题 `none` 且当前项同步更新；目录根 `/` 与错误页无当前项、无顶栏标题（`absent`）；长文件经 SPA 进入后当前项 3.3 行、无裁切。 |

## 手机目录排序（`dirsort-` 前缀）

| 图 | 状态 | 实测（`dirsort`） |
|---|---|---|
| [`dirsort-mobile-390-default.png`](dirsort-mobile-390-default.png) | 390×760，默认目录 | `.dir-head display:none`；工具栏 `display:flex`，370×57（含 1px 底边），顶边 104 == 卡片顶边 104；文案 `当前排序：` + `名称 · 升序`；`排序` 按钮 86×44、`icon=swap_vert`、禁用→挂载后启用、`aria-expanded=false`；面板/遮罩 `hidden`；桌面表头初始 `aria-sort=[ascending,none,none]`；无横向溢出。 |
| [`dirsort-mobile-390-sheet.png`](dirsort-mobile-390-sheet.png) | 点「排序」 | 面板 390×430，底部贴视口（y=330–760）；遮罩铺满；标题 `排序`、关闭按钮 `aria-label=关闭排序` 44×44、完成按钮 350×48；`排序依据` 名称/大小/修改时间三行各 48px；`排列顺序` 升序/降序各 48px；当前选中 名称+升序，提示 `名称：A → Z`；焦点初始在 `dir-sort-title`。 |
| [`dirsort-mobile-390-size-desc-sheet.png`](dirsort-mobile-390-size-desc-sheet.png) | 面板内选「大小」+「降序」（未点完成） | 面板保持打开，选中 大小+降序、提示 `大小：大 → 小`；**仅暂存**：工具栏仍 `名称 · 升序`，列表仍默认顺序（文件 `.env → a#b.md → a&b.txt → a.md → …`），桌面表头仍 `aria-sort=[ascending,none,none]`（`pendingSizeDesc390`）。 |
| [`dirsort-mobile-390-size-desc.png`](dirsort-mobile-390-size-desc.png) | 点「完成」 | 提交后按大小降序（目录仍在前；文件 `image.png → 带 空格.png → b.md → z.rs → …`），工具栏摘要 `大小 · 降序`、桌面表头 `aria-sort=[none,descending,none]`；面板/遮罩 `hidden:true`、`aria-expanded=false`；列表 `scrollTop=0`（完成前置于 320）；焦点回到 `.dir-sort-open`（`done390`）。 |
| [`dirsort-mobile-390-reopen.png`](dirsort-mobile-390-reopen.png) | 重开面板 | 回显已生效的 大小+降序，提示 `大小：大 → 小`；面板、遮罩、标题/关闭/分组/方向说明/完成不变。 |
| —（`title-dirsort-measurements.json`） | 改选后按 Esc / 点遮罩 / 点关闭 | 三次分别暂存 修改时间+升序、修改时间+降序、名称+降序；收起后列表顺序、工具栏 `大小 · 降序`、桌面 `aria-sort=[none,descending,none]` 全部保持已生效排序，焦点回到 `.dir-sort-open`；Esc 后重开回显 大小+降序，不是被放弃的修改时间（`esc390` / `reopenAfterEsc390` / `scrim390` / `closeButton390`）。 |
| [`dirsort-mobile-320-sheet.png`](dirsort-mobile-320-sheet.png) | 320×760，打开面板 | 面板 320×430、贴底不裁切；关闭 44×44、完成 280×48；三个单选行与两个分段均 48px；无横向溢出。 |
| [`dirsort-mobile-320-time-desc.png`](dirsort-mobile-320-time-desc.png) | 320×760，选「修改时间」+「降序」并点完成，滚动 220px | 点选后先暂存（工具栏仍 `名称 · 升序`、默认顺序，`pendingTimeDesc320`）；点完成后工具栏摘要 `修改时间 · 降序`（`summary` 右缘 184.1 ≤ 按钮左缘 200，按钮右缘 286 ≤ 320），`toolbar.scrollWidth=clientWidth=300`，无横向溢出；行按 mtime 降序（目录 `中文目录 → node_modules → img dir → beta → alpha → .hidden`，文件 `…长文件 → 带 空格.png → 中文 名称.md → z.rs → …`）；工具栏吸顶 `toolbarTop=104 == cardTop=104`（scrollTop=220）。 |
| [`dirsort-mobile-390-noscript.png`](dirsort-mobile-390-noscript.png) | 390×760，阻断 `app.js` 的整页直出（`?download=1` 跳过 app-shell） | `islandsReady` 为空；工具栏仍 `display:flex`，摘要 `名称 · 升序`，排序按钮保持 `disabled`（86×44），面板/遮罩隐藏；服务端顺序为目录名升序 + 文件名升序，无横向溢出。 |
| [`dirsort-desktop-1440-header.png`](dirsort-desktop-1440-header.png) | 1440×900，桌面目录页 | 表头 `display:grid`、五列 1076×44、标签 `名称/大小/修改时间/操作`、初始 `aria-sort=[ascending,none,none]`；移动工具栏 `display:none`、面板/遮罩隐藏；行仍默认服务端顺序。 |

## 结论

- PC：仅截断标题悬停显示完整名，气泡在顶栏下方、宽 400、长名 2 行换行且不超出视口；未截断不显示。
- 手机：顶栏保持 56px，有面包屑当前项的页面隐藏顶栏标题并把完整名放到当前项（390/320 分别约 3.3/4.3 行，无裁切、无横滚、无重叠）；SPA 文件/目录/错误页切换后同步。
- 手机目录：≤720 表头隐藏，吸顶工具栏默认「当前排序：名称 · 升序」+ 44px `swap_vert`「排序」按钮（无 JS 保持禁用）；底部面板各项触控目标 44/48px，**面板内选择先暂存，点「完成」才提交**：提交后列表重排、工具栏与桌面 `aria-sort` 同步、收起并回顶、焦点回「排序」；Esc/遮罩/关闭收起并放弃暂存选择（列表、工具栏、`aria-sort` 与重开回显保持上次已生效排序）；重开回显已生效选项；320 最长摘要 `修改时间 · 降序` 仍不换行不重叠、无横滚；桌面表头与默认排序不变。
- 图标：`swap_vert` 进入 UI 子集（64 图标、56,532 字节），目录页不请求 5.4MB 全量字体。
