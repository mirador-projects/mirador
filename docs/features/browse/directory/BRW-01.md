---
id: BRW-01
fixture: tests/fixtures/browse/directory/BRW-01
unit: tests/unit_browse.rs::directory::brw_01_listing_columns_sort
integration: tests/integration/browse/directory.mjs
---

# BRW-01 目录列表、排序与行布局

## 行为

目录页始终列出当前目录的直接子项，不自动寻找 `index.html`，不分页、不按游标截断。服务端按固定五列输出：图标、名称、大小、修改时间、操作（`.dir-head` 与 `.dir-row` 共享五列网格）。目录行带 `data-kind="dir" data-name="<名称>" data-mtime="<秒>"`，大小列固定显示 `—`，操作列为始终可用的 `?download=zip` 文件夹打包入口与 `data-zip="1"`；文件行带 `data-file="<名称>" data-kind="file" data-size="<字节>" data-mtime="<秒>"`，大小列使用 1024 进制、KB 起步的 `format_size` 文本。行名与属性值都做 HTML 转义。

服务端顺序固定为：目录优先，其次按名称 `to_lowercase()` 升序；默认不按名称过滤任何真实条目：`.DS_Store`、隐藏目录（如 `.hidden/`）、隐藏文件（如 `.env`）与 `SKIP_DIRS` 名称（`.git`/`.svn`/`.hg`/`.idea`/`.vscode`/`node_modules`/`__pycache__`）都作为普通目录行或文件行显示；只有条目 `metadata` 读取失败才计入过滤（空态见 BRW-03）。符号链接（文件或目录）、FIFO 与 socket 等非真实目录条目也以文件行显示（`data-kind="file"`、`data-file`），不跟随链接、不展开；文件夹打包下载仍按 BRW-05 跳过链接与特殊文件。归档虚拟目录复用同一列表模板与排序，行链接与 `data-loading-scene` 使用 `extract`；真实目录名恰好以 `.zip` 结尾时仍按真实目录遍历，不进入归档分支。

表头三个排序按钮服务端输出 `disabled`，初始 `aria-sort` 与移动端默认摘要对齐：名称列为 `ascending`，大小/修改时间为 `none`；在 `dirrows` 岛挂载前保持服务端顺序。`dirrows` 岛挂载后（桌面与手机共用一份 `{key, dir}` 状态）：
- 默认状态为 `名称 · 升序`；首次点击「名称」进入降序（再次点击回升序），首次点击「大小」或「修改时间」进入升序；同键再次点击翻转；换键一律先升序。
- 组内文件夹始终排在文件之前；名称比较大小写不敏感（`toLowerCase()` 后按 JS 码元）；大小/时间比较相同以及大小排序下的全部文件夹，都回退为名称升序（降序也不反转回退）。
- 只更新当前排序列的 `aria-sort`（其余回 `none`），并同步移动端工具栏摘要、面板选中与方向说明；不修改 URL、不写 localStorage/sessionStorage；刷新后恢复服务端初始顺序。
- DOM 重排会改变依赖行序的消费者（媒体播放列表顺序）。

**手机目录排序（≤720，与表头隐藏断点一致）**：手机不显示表头；列表面板顶部是一条粘在卡片顶部的排序工具栏，左侧显示「当前排序：名称 · 升序」（随已生效状态变为 `大小 · 升序/降序`、`修改时间 · 升序/降序`），右侧是 44px 高的「排序」按钮（`swap_vert` 图标 + 文字，`aria-haspopup="dialog"`、`aria-controls="dir-sort-sheet"`）。工具栏与底部面板骨架由服务端输出，排序按钮初始 `disabled`，`dirrows` 岛挂载后启用；服务端直出页（非导航 HTTP 或 `?download=1`）在无 JS（或 JS 未启动）时仍是默认顺序 + 禁用按钮 + 默认摘要，真实浏览器顶层导航先命中应用壳（无 JS 降级已移除，见 UI-12 与「行为边界」）。点击「排序」从底部弹出模态面板：遮罩、顶部横条、标题「排序」、右上 44×44 关闭按钮（`aria-label="关闭排序"`）、分组「排序依据」（名称 / 大小 / 修改时间，48px 单选行，当前项整行高亮 + 圆点）、分组「排列顺序」（升序 / 降序，48px 分段）、动态方向说明（名称：A → Z / Z → A；大小：小 → 大 / 大 → 小；修改时间：最早在前 / 最新在前）与底部 48px「完成」按钮。**面板内的选择先暂存**：点选任一项只更新面板选中态与方向说明，不改变列表顺序、工具栏摘要或桌面表头 `aria-sort`，面板保持打开。点「完成」才提交：列表按所选重排（目录仍在前）、工具栏摘要与（隐藏的）桌面表头 `aria-sort` 同步，面板收起、列表回到顶部、焦点还给「排序」按钮；重开面板回显已生效选项。点遮罩、关闭按钮、按 Esc 或视口变宽到 >720 自动收起时，**放弃**本次未确认的暂存选择，列表、工具栏、桌面 `aria-sort` 与重开回显保持上次已生效的排序，焦点同样还给「排序」按钮。面板打开/关闭期间焦点被限制在面板内。工具栏在卡片滚动时保持固定在卡片顶部（带岛头的归档虚拟目录下固定在岛头下方 60px）。排序不持久化，刷新回到默认「名称 · 升序」。桌面表头、文案与排序行为保持原样。

路径与路由：目录缺尾斜杠返回 301，`Location` 对路径逐段百分号编码并保留原 query；文件带字面或编码尾斜杠（`%2f`）返回 404；`?zip=1` 与 `?download=1` 对目录都不触发打包，仍是 200 列表页；只有 `?download=zip` 才返回 `application/zip`（prepare/token 见 BRW-05）。`中文目录/`、`img dir/`、`a#b.md`、`a&b.txt`、`a\"b?c%d.txt` 等可访问，href 不出现 `//`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 固定五列 | 普通目录 | 表头 5 个单元、行 5 个直接子项；名称/大小/时间列左右对齐 | 单元 + 浏览器 |
| 服务端排序 | 目录 + 文件混合 | 目录优先，组内小写名称升序 | 单元 + HTTP |
| 默认全显示 | 隐藏目录 `.hidden/`、`node_modules/`、`.env`、`.DS_Store` | 全部按普通目录/文件行出现；不跳过、不计数；`metadata` 读取失败才计入过滤 | 单元 + HTTP |
| 目录大小 | 目录行 | `meta-size` 为 `—`，无 `data-size` | 单元 + HTTP |
| 初始排序状态 | 服务端 HTML | 名称列表头 `aria-sort="ascending"`，大小/时间 `none`；移动摘要「名称 · 升序」；三个桌面排序按钮与移动「排序」按钮均 `disabled` | 单元 + HTTP |
| 名称排序 | 首次点击名称 | 降序；目录仍在文件前；URL/存储不变 | 浏览器 |
| 大小排序 | 两次点击大小 | 先升序后降序；文件夹名称升序；同值名称升序不反转 | 浏览器 |
| 时间排序 | 固定 mtime + 同值 | 先升序后降序；同值名称升序；目录按 mtime 排序 | 浏览器 |
| 换键 | 时间降序后点名称 | 名称升序，旧列 `aria-sort=none` | 浏览器 |
| 不持久化 | 排序后刷新 | 恢复服务端顺序与 `aria-sort="ascending"`（名称） | 浏览器 |
| 移动工具栏 | 390/320px | 表头隐藏；工具栏吸顶、56px 高、「当前排序：名称 · 升序」+ 44px「排序」按钮（`swap_vert`）；按钮禁用→挂载后启用；无横向溢出 | 单元 + 浏览器 |
| 移动排序面板 | 点「排序」 | 遮罩 + 对话框、横条、标题「排序」、关闭 `aria-label=关闭排序`（44×44）、`排序依据` 三个 48px 单选行、`排列顺序` 两个 48px 分段、方向说明、48px「完成」；焦点先落到标题 | 浏览器 |
| 移动暂存/确认生效 | 打开面板选「大小」+「降序」，未点完成 | 面板选中「大小」+「降序」、说明「大小：大 → 小」；列表顺序、工具栏「名称 · 升序」、桌面 `aria-sort=[ascending,none,none]` 都不变 | 浏览器 |
| 移动完成提交/回显 | 点「完成」；再重开面板 | 列表按大小降序（目录仍在前）、工具栏「大小 · 降序」、桌面 `aria-sort=[none,descending,none]` 同步；面板收起、列表回顶、焦点回「排序」；重开回显「大小」+「降序」与说明 | 浏览器 |
| 移动取消与焦点 | 面板内改选后按 Esc / 点遮罩 / 点关闭 | 均收起面板、放弃暂存选择、焦点回到「排序」；列表顺序、工具栏摘要、桌面 `aria-sort` 与重开回显保持上次已生效的排序（修改时间/名称等未确认选择不生效） | 浏览器 |
| 移动完成与焦点 | 点「完成」 | 提交选择后收起面板、把列表滚回顶部、焦点回到「排序」按钮 | 浏览器 |
| 移动 320 边界 | 320px + 修改时间 · 降序 | 最长摘要不与按钮重叠、工具栏不横滚、页面无横向溢出；长文件名折行、下载按钮可见且 `aria-label` 完整；吸顶保持 | 浏览器 |
| 桌面不变 | >720px | 五列表头仍显示、移动工具栏/面板隐藏；桌面排序首击与刷新行为不变 | 单元 + 浏览器 |
| 真实浏览器导航（含阻断 app.js） | 正常导航 `/`（`Sec-Fetch-Site` + `navigate`） | 返回应用壳：`data-app-shell="1"`、`data-islands=""`、`data-skeleton="dir"`，无 `.dir-row`/工具栏（真实 Chrome；无 JS 降级已移除，见 UI-12） | 集成（浏览器） |
| 直出首屏（`?download=1`/非导航 HTTP） | 阻断 app.js + `/?download=1`；非导航 HTTP `GET /` | 完整服务端直出：移动工具栏可见、排序按钮保持 `disabled`、面板隐藏、摘要「名称 · 升序」、服务端顺序不变 | 集成（浏览器 + HTTP） |
| 特殊路径 | 中文、空格、`#`、`&`、引号/`?`/`%` | href 正确编码/转义；无 `//`；均可 200 访问 | 单元 + HTTP |
| 重定向 | `/alpha?x=1&y=a%20b` | 301 `Location: /alpha/?x=1&y=a%20b` | 单元 + HTTP |
| 文件尾斜杠 | `/a.md/`、`/a.md%2f` | 404（GET 与 HEAD） | 单元 + HTTP |
| `?zip=1` 假阳性 | `/alpha/?zip=1`、`?download=1` | 200 HTML 列表，非 zip | 单元 + HTTP |
| 归档虚拟目录 | `/bundle.zip/`、`/bundle.zip/docs/` | 复用五列；目录 zip 链接带虚拟前缀；场景为 `extract` | 单元 + HTTP |
| 真实 `*.zip` 目录 | `fake.zip/note.md` | 按真实目录列出与访问，不进入归档 | 单元 + HTTP |
| 无分页 | 60/30 个文件 | 一次输出全部行；无 cursor/分页标记 | 单元 + HTTP |

## 验证映射

- 夹具：[`tests/fixtures/browse/directory/BRW-01/README.md`](../../../../tests/fixtures/browse/directory/BRW-01/README.md)（`root/` 直接可启动）。
- 单元测试：`tests/unit_browse.rs::directory::brw_01_listing_columns_sort`，覆盖五列标记、初始 `aria-sort` 与移动工具栏/面板骨架标记、服务端排序、默认全显示（隐藏目录、`node_modules`、`.DS_Store`）、特殊路径、重定向/尾斜杠、`?zip=1`、归档虚拟目录与真实 `*.zip` 目录、无分页。
- 集成测试：`tests/integration/browse/directory.mjs` 的 `BRW-01`，真实二进制 + HTTP 校验列表/路径/归档/初始骨架，真实 Chrome 校验桌面排序与对齐、粘性表头、移动工具栏/底部面板全流程（暂存选择不改列表/工具栏/aria-sort、完成提交并回顶回焦、Esc/遮罩/关闭放弃暂存、共享状态、重开回显、320 边界、吸顶），阻断 app.js 时分别校验真实浏览器 `/` 的应用壳骨架与 `/?download=1` 的服务端直出首屏。
- 实现入口：[`src/http/browse/mod.rs`](../../../../src/http/browse/mod.rs)（`list_dir_with`、`DIR_TOOLBAR_HTML`、`DIR_SHEET_HTML`、`DIR_HEAD_HTML`）、[`src/http/browse/rows.rs`](../../../../src/http/browse/rows.rs)、[`web/src/islands/dirrows.ts`](../../../../web/src/islands/dirrows.ts)（`mountDirSort`、`MobileSortSheet`、`compareDirRows`）、[`web/src/ui/modal.ts`](../../../../web/src/ui/modal.ts)、[`web/src/styles/m3.css`](../../../../web/src/styles/m3.css)、[`web/src/styles/m3-components.css`](../../../../web/src/styles/m3-components.css)。

## 行为边界

- `?zip=1` 没有任何效果；`?download=1` 对目录也没有效果。文件夹打包只认 `?download=zip`（或 `_prefix_?download=zip&prepare=1`）。
- 目录没有分页或懒渲染；所有行一次性输出，实际渲染量由条目数决定。
- 名称排序使用 `toLowerCase()` 的码元比较，不是 `localeCompare`；中文按 Unicode 码点排序，不按拼音。
- 服务端名称排序使用 Rust `to_lowercase()`，浏览器排序使用 JS `toLowerCase()`；对绝大多数文件名一致，但极少数特殊大小写映射可能不同。
- 大小排序时文件夹的主键恒为 0，因此文件夹始终按名称升序，即使处于降序；时间排序下文件夹按 `data-mtime` 排序，同值回退名称升序。
- 真实 `*.zip` 目录优先于归档识别；但归档虚拟根只能由文件形式的压缩包产生。
- 排序结果不写 URL 或存储；离开页面或刷新即回到服务端顺序。
- 手机排序面板的选择只在点「完成」后生效；点遮罩、关闭按钮、按 Esc 或视口变宽到 >720 都会放弃未确认的选择，重开面板回显上次已生效的排序。
- 移动排序只覆盖 ≤720（与表头隐藏断点一致）；721–900 仍显示桌面表头并使用桌面排序按钮。面板在视口变宽到 >720 时自动收起；服务端直出页在无 JS 时移动端只有默认顺序与禁用的「排序」按钮，不会显示面板内容。
- 首屏口径（D10）：真实浏览器顶层导航（含阻断 `app.js`）命中应用壳，只有骨架、无目录行/工具栏，无 JS 降级已移除（UI-12）；`?download=1` 与非导航 HTTP（无 `Sec-Fetch-Site`）得到服务端直出页。本功能点的直出首屏断言使用 `/?download=1`，不把它当作无 JS 首屏。
- HTML 表格里 `&` 以 `&amp;` 出现在属性中，`a#b.md` 的 `#` 编码为 `%23`；这些是浏览器与 `escape_html` 的既有拼写。
- 当前不提供忽略/过滤设置：目录列表与导航树默认显示全部条目，不按隐藏名、`SKIP_DIRS` 或 `.DS_Store` 过滤。
- 全局搜索的范围/条目类型与本目录显示规则一致（隐藏/生成目录纳入；符号链接、特殊条目、归档容器、二进制/媒体/PDF/超大文件仅路径命中、不读内容；目录名本身也可命中并定位到父目录列表，见 BRW-10、BRW-11）。
