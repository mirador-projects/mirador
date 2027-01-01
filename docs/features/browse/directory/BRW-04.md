---
id: BRW-04
fixture: tests/fixtures/browse/directory/BRW-04
unit: tests/unit_browse.rs::directory::brw_04_crumbs
integration: tests/integration/browse/directory.mjs
---

# BRW-04 面包屑与返回原行定位

## 行为

面包屑由 `page_crumbs` 生成并包在 `.gap-crumb > nav.crumbs[aria-label="面包屑"]`：始终以站点根名链接（`root.display_name`，来自 `RootSet::display_name`，取 root 目录基名，缺失时 `docs`）开头，后接文件夹图标；目录/文件/源码页按相对路径逐段输出，祖先为 `<a href="/<编码路径>/" data-loading-scene="generic">`（尾斜杠、逐段百分号编码），当前段为 `<span class="current">` 纯文本（文件当前段不是链接）。`PageKind::Other` 的 `crumbs_html` 为空，但当前 Other 页面中错误页直接不渲染 gap-crumb，归档解锁页自行以 Dir/Doc 构造路径面包屑。归档虚拟路径（如 `/bundle.zip/docs/a.md`）逐段链接虚拟祖先（`/bundle.zip/`、`/bundle.zip/docs/`），当前文件为文本；根级文件只有根链接 + 当前文件名。中文、空格、`#`、`&` 与引号在链接与文本中分别编码/转义，祖先链接带尾斜杠且无 `//`。

返回原行定位由 `dirrows.ts` 与 `return-position.ts` 协作：
- 点击目录/文件/归档/包内条目（左键、无修饰键、非下载、非 `data-zip`、非媒体行、同源链接）时，以当前 `location.pathname` 为键把 `{dir, file, y}` 写入 `sessionStorage['mirador:dir-return']`；`file` 为来源行名，`y` 为 `.content-card` 当前滚动偏移，`at` 为写入时间。
- 每目录只保留 1 条；全局最多 24 条（淘汰最旧）；TTL 10 分钟（读取/写入时清理）；读取兼容旧版单对象格式；损坏 JSON 视为空并清除，不产生岛错误。
- 目录页挂载时只消费与当前 pathname 相同的记录：找到行则恢复 `scrollTop`（有 `y`）或 `scrollIntoView({block:'center'})`（无 `y`），并加 `.is-return` 高亮约 2200ms；找不到行时仍按 `y` 恢复滚动，但不加高亮。`pageshow`（`persisted`）时对 bfcache 恢复再次应用同路径记录。
- 文件页的 `filetools.mountCrumbReturn` 在点击最后一个面包屑祖先（父目录）时记录 `{dir: 父目录 pathname, file: 当前文件名}`，不带 `y`，返回目录后定位并居中来源文件行。
- 媒体预览、下载、文件夹 `data-zip`、修饰键/中键点击不写记录；真实目录与归档虚拟目录（不同 pathname）互不覆盖、互不消费；嵌套目录记录与根记录互不串。
- **全局搜索名称范围文件行/目录行**：名称范围里点击文件行（`a.gs-item.gs-name-row.gs-file[data-gs-path]`，无修饰键左键）或目录行（`a.gs-item.gs-name-row.gs-dir[data-gs-path]`），或把焦点移到链接后的原生激活，进入父目录前，调用同一 `saveReturnTarget({ dir: 目标目录 pathname, file: 文件名/目录名 })`（不带 `y`）；目录页挂载后 `flashRow` 把该文件行/目录行滚动到视口居中（`scrollIntoView({block:'center'})`）并加 `.is-return` 约 2200ms，`takeReturnTarget` 消费后删除。搜索的打开/输入/切标签/清空/结果本身不写记录；只有名称范围的文件行或目录行导航写这一条。**内容范围没有文件行/目录行**：内容 flat 行直接打开文件（未超 `--max-preview` 进源码页物理行；超过则按普通文件页打开、`locate:false`，不定位），不写目录返回记录。名称范围同样窗口化（只渲染视口 ±6 行、固定行高 44/48、DOM 恒定、无选中行），路径 12/160 窗口 + `title` 完整路径，但不改变文件行/目录行的视觉、`mirador:dir-return` 记录、父目录滚动居中/高亮与记录恢复行为；全部已收条目保留在内存数组中。**输入框 Enter 永远只搜索**（非空立即搜索当前查询、不跳页；空输入无动作），不定位/不打开任何行；`↑`/`↓` 不选行、无 `aria-activedescendant`；行只点击/原生激活打开。Meta/Ctrl/Shift/Alt 点击不写。流式中点击任意结果（或原生链接激活）会立即中断当前搜索流、关闭浮层，并在当前会话保存为内存记录后导航（名称/内容记录都按数据快照恢复、不重搜、无选中，见 BRW-10）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 根面包屑 | 目录首页 | 文件夹图标 + 根名链接；无 current/箭头 | 单元 |
| 目录面包屑 | `/alpha/`、`/alpha/nested/` | 当前段文本；祖先 `/alpha/` 等链接带尾斜杠 | 单元 |
| 文件面包屑 | `/alpha/child.md`、中文/空格/#/& | 祖先链接编码；当前文件非链接并转义文本 | 单元 |
| Other 无 tail | 404/错误页 | 不渲染 gap-crumb/crumbs | 单元 |
| 归档虚拟路径 | `/bundle.zip/`、`/bundle.zip/docs/a.md` | 虚拟祖先链接与文本 current；编码归档名 | 单元 |
| 文件行 → 后退 | 点击下方文件行再 `history.back()` | 恢复 y、加 `.is-return`、消费记录 | 浏览器 |
| 高亮时长 | 观察 `.is-return` | 约 2200ms 后移除；背景可见变化 | 浏览器 |
| 前进/再次后退 | 文件页 back → forward → back | forward 回到文件页；再次 back 回到目录且已消费记录不再高亮 | 浏览器 |
| 目录行 → 后退 | 文件夹、编码目录、嵌套目录 | 定位对应行并恢复滚动 | 浏览器 |
| 文件面包屑返回 | 文件页点击父目录面包屑 | 无 y，居中定位并高亮文件行；记录消费 | 浏览器 |
| 搜索文件行/目录行 → 目录 | 名称范围搜索结果点击文件行或目录行，或原生链接激活（根级、嵌套、空目录、中文目录、长路径省略行、长目录远端如 `m-35`）；输入框 Enter；内容行/flat 行点击不写 | 写 `{dir, file: 文件/目录名}` 记录（用完整 `data-gs-path`，长路径省略行仍高亮完整行）→ 进入父目录并把对应文件行/目录行滚动到视口居中、加 `.is-return` 约 2200ms；记录消费后删除；不打开文件/不进入目录；点击/原生激活同时中断当前搜索流并关闭浮层（记录先保存）；输入框 Enter 只搜索、不写记录/不导航；`↑`/`↓` 不选行；修饰键点击不写；内容范围无文件行/目录行，flat 行打开文件（未超限源码行/超限普通文件页 `locate:false`）不写记录；名称窗口化不改变定位/高亮 | 浏览器 |
| 归档面包屑返回 | `/bundle.zip/docs/a.md` 点 docs | 回到虚拟目录并高亮 `a.md` | 浏览器 |
| 真实/归档隔离 | root → bundle.zip → docs → back ×2 | 每级只消费自己的记录，互不覆盖 | 浏览器 |
| 媒体/下载/zip | 媒体点击、下载、`data-zip` | 不写记录、不离开页面 | 浏览器 |
| 修饰键/中键 | Meta 点元数据、中键点元数据 | 不写记录、不导航 | 浏览器 |
| 存储兼容 | 旧单对象、损坏 JSON、过期、缺失行 | 旧格式可用；损坏清除；过期清除；缺失行恢复 y 不高亮 | 浏览器 |
| 每目录 1 条 | 访问 `/alpha/` 消费其记录 | 只消费 `/alpha/`，`/` 记录保留 | 浏览器 |
| 上限 24 | 预置 24 条后点击 | 仍为 24 条，最旧被淘汰，新记录保留 | 浏览器 |
| bfcache | 派发 `pageshow(persisted)` | 按当前路径应用记录并消费 | 浏览器 |

## 验证映射

- 夹具：[`tests/fixtures/browse/directory/BRW-04/README.md`](../../../../tests/fixtures/browse/directory/BRW-04/README.md)（40 个 `row-*.md` 与 `bundle.zip` 在临时副本生成）。
- 单元测试：`tests/unit_browse.rs::directory::brw_04_crumbs`，覆盖目录/文件/源码/Other/归档虚拟路径的面包屑标记与编码。
- 集成测试：`tests/integration/browse/directory.mjs` 的 `BRW-04`，真实 Chrome 历史前进/后退、面包屑点击与 sessionStorage 语义；全局搜索名称范围文件行/目录行写入该记录的目录定位/高亮由 BRW-10/11/12 浏览器集成覆盖（`_search-11-ui.mjs`：目录行 `docs`→`/`、`docs/features`→`/docs/`、空目录 `docs/empty`→`/docs/`、中文目录、长路径目录、远端 `m-35` 居中高亮、约 2.2s 后清除、记录消费，同查询名称文件行仍高亮文件行；`_search-12-ui.mjs`：名称范围点击文件行定位并高亮其父目录行；`_search-10-ui.mjs`：内容行打开源码页行（未超限，`#L<n>C<a>-<b>`）或普通文件页（超 `--max-preview`，`locate:false`，不定位、不写记录）；`_search-10-stream-ui.mjs`：流式中点击结果（或原生激活）立即中断当前流、关闭浮层并保存记录后导航，输入/清空/切标签不中止不清结果不改记录，输入框 Enter 只搜索、不写记录，重开按数据快照恢复（无选中）不重搜；名称范围窗口化不改变父目录高亮/记录消费；最终覆盖以 integration-tests 落地断言为准）。
- 实现入口：[`src/http/page/mod.rs`](../../../../src/http/page/mod.rs)（`page_crumbs`、`crumbs_html`、`gap_crumb_html`；根名用 `root.display_name`）、[`src/http/browse/mod.rs`](../../../../src/http/browse/mod.rs)（`list_dir_with` 的空态父链）、[`web/src/return-position.ts`](../../../../web/src/return-position.ts)、[`web/src/islands/dirrows.ts`](../../../../web/src/islands/dirrows.ts)（`rememberRowPosition`、`applyReturnTarget`、`flashRow`）、[`web/src/islands/filetools.ts`](../../../../web/src/islands/filetools.ts)（`mountCrumbReturn`）、[`web/src/global-search/index.ts`](../../../../web/src/global-search/index.ts)（`rememberDirectoryTarget`：搜索结果名称文件行/目录行写入 `{dir,file}` 记录）。

## 行为边界

- 返回定位只依赖 `sessionStorage`，跨标签页不共享；同一标签页内不同目录的记录并存，读取时只剔除过期与当前目录。
- 当前段永远是文本而非可点击链接；要回到当前目录只能点祖先或浏览器前进/后退。
- `PageKind::Other` 没有 breadcrumb tail 语义；但归档解锁页虽标记为 Other，仍由解锁逻辑传入 Dir/Doc 路径面包屑，错误页则不渲染任何面包屑。
- 记录只在 `dirrows` 岛挂载时消费；空目录没有行，`dirrows` 不挂载，因此空态页不会消费记录（也不会高亮）。
- 名称范围的搜索文件行与搜索目录行只有点击或原生链接激活（无修饰键左键）才写记录（`rememberDirectoryTarget`；`file` 为文件名或目录名，长路径省略行用完整 `data-gs-path`）；输入框 Enter 永远只搜索、不导航/不写记录（空输入无动作）；`↑`/`↓` 不选行、无 `aria-activedescendant`；恢复记录无选中，恢复后 Enter 仍只搜索；Meta/Ctrl/Shift/Alt 打开新标签/新窗口时不写；搜索不写查询/结果到存储，仅这一条目录返回定位记录在导航时写入并被目录页消费删除。内容范围没有文件行/目录行，内容 flat 行直接打开文件（未超 `--max-preview` 源码页行；超限普通文件页 `locate:false`），不写该记录。名称范围窗口化（只渲染视口 ±6 行、固定行高 44/48、DOM 恒定、无选中行、路径 12/160 窗口 + `title` 完整路径）不改变父目录定位/滚动居中/高亮与记录消费；全部已收条目保留在内存数组中。流式中点击任意结果（或原生链接激活）会立即中断当前搜索流、关闭浮层并走 `persistForReopen`（快照当前活跃页含流式已收 N>0 的 partial；settled 0 命中/失败也保存；写入 `session.pages`/`savedPages`，另一页原样保留；重开恢复 `restoreScope` 页（只看 `savedPages` 是否存在：活跃标签有旧缓存页即恢复该页，即使当前显示空态；仅活跃标签无旧缓存页才回退另一页；两页都无则默认名称空态；见 BRW-10）；输入/清空不中止流、不清结果、不改页缓存；切标签按 BRW-10/12：流式中先缓存已收 partial 再 abort（不自动续搜），settled 页缓存/恢复，切换永不自动搜索，且切换/输入/清空/结果本身都不写 `mirador:dir-return`；两页结果页跨关闭/跳转/路由保留（`savedPages`/`restoreScope`/`persistForReopen`）。
- 高亮时长约 2200ms，但受 `requestAnimationFrame` 与页面负载影响可能有几十毫秒偏差；背景过渡约 0.18s，刚加类时采样到的背景可能仍是透明。
- 文件面包屑返回不带 `y`，使用 `scrollIntoView({block:'center'})`；靠近文档末端时受最大滚动范围限制可能无法精确居中。
- 媒体、下载、`data-zip` 与修饰键/中键不记录；但点击 `.nm` 的 Meta/Ctrl 会被浏览器原生打开新标签页，当前页不产生记录。
- 记录损坏时 `readTargets` 返回空；下一次写入会覆盖为合法数组。存储不可用时（隐私模式）所有读写静默失败。
