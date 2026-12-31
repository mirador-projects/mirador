---
id: BRW-10
fixture: tests/fixtures/browse/search/BRW-10
unit: tests/unit_browse.rs::search::brw_10_global_search
integration: tests/integration/browse/search.mjs
---

# BRW-10 全局搜索（服务端扫描核心、根作用域端点与浏览器浮层）

## 行为

**入口与路由。** 单根 `GET /_search`、多根 `GET /<root>/_search` 是根作用域内部端点，与 `_nav` 同构：只有查询参数 `__mirador=search` 且 `resolve_route` 命中当前根的 `_search` 相对路径时才进入搜索；否则把请求交给普通文件处理（真实 `_search` 文件/目录优先，缺失 404）。`/search` 仍是普通文件路径，不复活旧搜索页、旧标记或旧查询参数；普通页面路径上的 `__mirador=search` 被忽略。多根时 origin 级 `/_search?__mirador=search` 与 `/unknown/_search?__mirador=search` 不是搜索端点（GET/HEAD 回退为未知根 404；像 origin `/_nav` 一样，其它方法由 axum 路由层返回 405）。单根 `/<dir>/_search` 不是路由，是普通根内路径。

**方法与响应头。** 端点只注册 `get(search)`：`GET` 返回 JSON；`HEAD` 先做同样的查询校验，通过后返回 `200`、`Content-Type: application/json; charset=utf-8`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、`Content-Length: 0` 和空 body，**不启动扫描**；HEAD 的错误（400）同样用 JSON 头与空 body、`Content-Length: 0`。其它方法（POST/OPTIONS/PUT/DELETE 等）在 MethodRouter 层得到框架 405：空 body、`Allow: GET,HEAD`，无 `Content-Type`/缓存/安全头。成功与错误响应都带 JSON 三头，成功响应 `Content-Length` 等于 body 字节数（`http::json_response`）。错误统一为 `{"error":"..."}`：`empty_query`（缺失、空或 `trim()` 后为空）、`query_too_long`（`trim()` 后 Unicode 字符数 > 100）、`invalid_query`（查询串畸形：百分号转义非法或非 UTF-8）。查询串只解析一次：`+` 与 `%20` 解码为空格、`%2B` 为字面 `+`、`%26`/`%3D` 在切分参数之后解码；重复 `q` 取最后一个值（与其内部端点的 `HashMap` 约定一致）；参数名也会解码（`%71=...` 等价 `q=...`）；畸形参数在宽松解析中保留字面 `%` 以便识别标记，随后由严格解析报 `invalid_query`。

**扫描范围与跳过。** 只搜当前请求根（`RequestRoot`，不读 `primary_root()`），结果路径为根内相对路径、以 `/` 分隔，绝不返回绝对路径。`WalkDir::new(root).follow_links(false).sort_by_file_name()` 遍历；`filter_entry` 跳过任意深度、深度 > 0、名称以 `.` 开头的目录以及 `node_modules`、`target`、`dist`、`build`、`__pycache__`、`venv` 目录。隐藏文件（如 `.env`）可以搜索。只处理普通文件：符号链接、FIFO、socket、设备等一律跳过且不计数；不跟随链接。不可读目录/文件错误跳过并继续扫描；非 UTF-8 文件名、相对路径含反斜杠或 NUL 的文件不进入结果（普通文件仍计入 `scannedFiles`）。`scannedFiles` 统计实际检查的普通文件，包括二进制、超大、解码失败而跳过内容的文件；目录、链接、特殊文件不计。

**文本候选与编码。** 先按文件名用 `archive::ArchiveKind::detect` 跳过归档容器内容；再用 `file_types::class_for_name`：Markdown/Html/Xhtml/Text 为内容候选，Image/Video/Audio/Pdf 跳过内容；Binary 先用 `mime_guess`：已知 `text/*` 候选、已知非 `text/*`（字体、可执行文件、数据库、Office 等）跳过，未知扩展名/无扩展名读前 512 字节嗅探：UTF-32 BOM → 非文本，UTF-16 BOM → 文本，含 NUL → 非文本，归档魔数（ZIP/gzip/7z/xz/bzip2/tar）→ 非文本，否则按文本尝试。内容读取上限 2 MiB：`metadata.len() > 2 MiB` 跳过内容；否则读取 `take(2 MiB + 1)`，实际读入 > 2 MiB 也跳过内容；超限文件仍可路径命中。编码复用 `encoding::decode(bytes, true)`（BOM → 无 BOM UTF-16 启发 → UTF-8 → chardetng）；返回 `None`（UTF-32 BOM）→ 无内容命中；`had_errors` 不阻断，按替换后的文本搜索。文件被截断或读错误都不影响路径命中。

**匹配、行与片段。** 查询在解码一次后 `trim()`；匹配是**不区分大小写的字面量子串包含**（查询内部空格原样参与），不做正则、多词拆分、模糊匹配或大小写开关。大小写规则是 Rust `to_lowercase()` 的 Unicode 小写映射（不是完整 case folding：`ß` 不匹配 `SS`），前端高亮按同一规则切分。路径命中：相对路径（目录名 + 文件名，`/` 分隔）的小写形式包含查询的小写形式，`pathMatch=true`。内容按物理行匹配：按 `\n` 分割、去掉行尾 `\r`、行号从 1 开始；每行先 `trim()` 再小写匹配（查询已 trim，因此与不 trim 等价）。一行多次命中只计一行。`lineCount` 是该文件全部内容命中行数；`lines` 最多 3 条、按行号升序。片段是纯文本：命中行 `trim()` 后若不超过 240 个字符则整行返回；超长时以首次命中为中心取 240 字符窗口，并在被截断的一侧加 `…`（最多 242 字符）。小写映射可能改变字符数（如 `İ` 展开为两个码点），窗口通过原字符边界映射回原串，不按小写字节偏移回切。

**排序与结果。** `items` 先 `pathMatch=true`、再 `false`；组内按相对路径 `to_lowercase()` 升序，原路径作为 tie-break；同文件 `lines` 按行号升序。最多返回 50 个文件；每个文件一条（不返回独立目录行，目录名通过其下文件的相对路径命中体现）。`lineCount` 与实际展示行数分离：内容命中超过 3 行时 `lines` 只含前 3 行，`lineCount` 仍是全部命中行数。纯路径命中的文件 `lineCount=0`、`lines=[]`。

**预算与停止条件。** 固定内部常量、不暴露为设置/CLI/插件开关：`MAX_QUERY_CHARS=100`、`MAX_FILE_BYTES=2*1024*1024`、`MAX_FILES_SCANNED=5000`、`TIME_BUDGET_MS=3000`、`MAX_RESULT_FILES=50`、`MAX_LINES_PER_FILE=3`、`SNIPPET_CHARS=240`。扫描核心接受内部 `SearchBudget`（HTTP 用默认常量，单元测试注入小预算）。在每轮 walk 条目开始时检查预算：已检查文件数达到上限且还有条目 → `stop="files"`；耗时达到时间预算且还有条目 → `stop="time"`；`files` 优先于 `time`。遇到第 51 个命中文件时立即停止并只返回前 50 个（不加入第 51 个）→ `stop="results"`，其内容检查计入 `scannedFiles`。恰好 50 个命中且遍历完成 → `complete`；恰好 5000 个文件且遍历完成 → `complete`；自然遍历结束不误报。`partial = stop != "complete"`。扫描核心与 HTTP handler 的查询校验都不为空；空查询直接空结果、`complete`。`tookMs` 是扫描核心耗时（毫秒，不含线程池排队与 JSON 序列化）；扫描在 `tokio::task::spawn_blocking` 中运行，`JoinError` → 500 JSON `{"error":"search_failed"}`，日志只打印固定文案，不含查询词、内容或底层错误。

**响应 JSON 与 href。** `{items:[{path,href,pathMatch,lineCount,lines:[{line,text,href}]}],partial,stop,scannedFiles,tookMs}`；`stop` 为 `complete`/`results`/`files`/`time`。`path` 是根内相对路径（`/` 分隔、原始大小写）；`href` 由 `UrlSpace::page(rel)` 生成（单根 `/...`，多根 `/<encoded-root>/...`）。**内容行链接始终定位到源码页的物理行**：`FileClass::Markdown`/`Html`/`Xhtml` 追加 `?raw=1#L<n>`（Markdown 进源码页，原始行含 `**` 等行内语法可见），其余（Text/源码等，正常页面本身就是源码页）追加 `#L<n>`；文件头 `href` 不变（打开普通页面：Markdown 渲染文档、HTML 原字节文档、源码/文本源码页）。纯路径命中没有行链接。返回前校验相对路径只由普通段组成、不含 `.`/`..`/反斜杠/NUL，且 `href` 以当前根挂载前缀开头；扫描结果本身只来自根内普通文件，不返回归档内部或越界路径。响应只给纯文本 JSON，不拼接 HTML 转义。`UrlSpace::search_api()` 提供规范端点（单根 `/_search`、多根 `/<prefix>_search`），前端可由根前缀推导同一地址。

**日志脱敏。** `--verbose` 访问日志的 `loggable_uri` 对 `q`、`token`、`access` 的值统一替换为 `***`，并按**解码后的参数名**匹配（大小写不敏感），因此 `%71=...`、`%74oken=...` 不会绕过；原始参数名保留在日志中。搜索 handler 不打印查询词、文件内容或底层错误。响应不持久化查询/结果，不写盘、不建索引。

**前端入口与浮层。** 文档级搜索服务由 `web/src/global-search/{index,view}.ts` 实现，由 `web/src/app.ts` 在站点主页面挂载一次（不是页面 island；设置页/根目录选择页不挂载）。有根的页面在顶栏 `.topbar-actions` 最前渲染 `.gs-trigger` 按钮（`id="gs-trigger"`、`data-gs-trigger`、`aria-label="搜索"`、`aria-haspopup="dialog"`、`aria-expanded`，图标 `search`）；无根页面不渲染。桌面 `data-tip="搜索（⌘K）"`，其它平台 `搜索（Ctrl K）`（按 `navigator.platform`/UA 判定 macOS/iOS；提示由共享 body portal 显示）。点击触发按钮或 `Ctrl/Cmd+K` 打开模态浮层；`K` 带 Alt/Shift、焦点在输入框/可编辑元素、已有打开的层（`hasOpenLayer()`）或原生 `dialog[open]` 时不打开；`/` 不打开搜索。打开时创建 `.gs-overlay[data-gs-overlay]` 与 `.gs-dialog#gs-dialog`（`role="dialog"`、`aria-modal="true"`、`aria-labelledby="gs-title"`，标题「搜索」），输入框自动聚焦。`Esc`、关闭按钮（`aria-label="关闭搜索"`）、遮罩点击关闭并把焦点还给顶栏触发按钮；点击结果链接关闭但不恢复焦点（导航接管）；路由变化事件关闭浮层并刷新触发按钮提示。关闭时中止请求、清理防抖定时器并移除浮层。

**请求生命周期与状态。** 输入 `trim()` 后为空时不发请求，显示空输入提示「输入关键词，搜索文件名和文件内容。」；非空输入立即进入加载状态，300ms 防抖后才发 `GET <rootPrefix>_search?__mirador=search&q=<encodeURIComponent(query)>`（`Accept: application/json`、`credentials: same-origin`）；每次新输入取消前一请求（`AbortController`）并让旧响应失效（序号守卫），重试与输入更新立即发送。响应非 2xx、JSON 无法解析或结构不符（`isSearchResponse`）→失败态（`role="alert"`，保留查询词与「重试」按钮，重试立即重新请求；被主动中止的旧请求不显示失败）；成功且 `items` 为空→无结果「没有找到匹配的文件或内容。」；结果非空→结果态。`partial=true` 时摘要为「显示 N 个文件，结果可能不完整」并显示提示「搜索范围较大。请换一个更具体的关键词。」；完整结果摘要「找到 N 个文件」。结果容器 `data-state` 依次为 `empty/loading/no-results/failure/results/partial`；加载态 `aria-busy="true"` 且状态块 `role="status"`、文案「正在搜索…」。浮层不显示 `scannedFiles`/`tookMs`，不显示可见分组标题（仅按 `pathMatch` 分段保持路径命中在前），部分结果不提供“重试”。

**结果渲染与安全。** 每个命中文件渲染为一个 `role="group"`（`aria-label` 为相对路径）文件组：文件头是 `a.gs-item.gs-file[role="option"][href]`（`aria-label="打开 <path>"`），显示文件图标、路径与（内容命中时）`<n> 行` 徽标；内容行是 `a.gs-item.gs-line[role="option"]`（`aria-label="打开 <path> 第 <line> 行"`），显示行号与片段。纯路径命中（`lineCount=0`）不显示行徽标、无内容行；`lineCount>3` 时在文件组末尾显示「仅显示前 3 行」。路径与片段只用 `textContent`/文本节点渲染，高亮用 `<mark>` 包裹按 Unicode 小写映射与查询同规则的命中字面量；文件内容从不经 `innerHTML` 注入，原始 HTML 行按纯文本显示。结果链接直接使用服务端返回的 `href`（UTF-8 百分号编码；文件头打开普通页面，内容行打开源码页物理行：Markdown/HTML/XHTML `?raw=1#L<n>`、其余 `#L<n>`），点击走真实导航（含行号跳转）；结果链接带 `data-loading-scene="generic"`。打开搜索不改变 URL/历史记录、不写本地存储、不持久化查询或结果。键盘提示「↑↓ 选择 · Enter 打开 · Esc 关闭」只在结果态（含部分结果）显示，空/加载/无结果/失败时不显示。

**键盘与无障碍。** 输入框 `role="combobox"`、`aria-autocomplete="list"`、`aria-controls="gs-results"`、`aria-label`/`placeholder` 均为「搜索文件名和内容」、`maxlength=100`；空态/加载/无结果/失败时 `aria-expanded="false"`，结果态 `aria-expanded="true"` 且结果主体 `#gs-results[role="listbox"]`。选项为真实 `<a role="option">`，当前项 `aria-selected="true"`，输入框 `aria-activedescendant` 指向当前项；结果出现后默认选中第一项；`↑`/`↓` 循环移动选择且焦点保持在输入框，`Enter` 激活当前项（无选项或未选中时不动作）；IME 组合输入（`isComposing`/`keyCode 229`）期间不处理快捷键与选择键。摘要与加载、无结果使用 `role="status"`（摘要、加载 `aria-live="polite"`），失败使用 `role="alert"`。弹层内可聚焦顺序为关闭按钮→输入框→结果链接；关闭后（结果链接导航除外）焦点回到顶栏触发按钮。原 UI-09 的 Tab 顺序、`/` 行为与旧搜索负向断言已同步到新入口。

**移动端、主题与打印。** ≤900px 时浮层与对话框占满视口（保留 `100vh`→`100dvh` 回退），关闭按钮 44×44px、输入框 16px 字号，底部键盘提示隐藏；390px/320px 视口无横向溢出、结果不超出浮层。颜色只用现有 M3 token，跟随六套色板与系统/显式深浅色（深色只在 `@media screen` 生效）；`@media print` 隐藏浮层；`prefers-reduced-motion: reduce` 下禁用动画。样式只在 `web/src/styles/search.css` 新增 `.gs-*` 选择器，由 `app.ts` 在 `archive.css` 之后、`palettes-dark.css` 之前导入，`roots.css` 保持最后；不改既有组件选择器，跨层覆盖预算 596（594 + 2 处 `100vh→100dvh` 回退）。

**根保留名。** `_search` 加入根保留名：`RESERVED_ROOT_NAMES` 为 `["_assets", "_format", "_nav", "_archive", "_search"]`（5 项）；`RootName::parse("_search")` 返回 `Reserved` 并用统一文案「根名「_search」是保留名称，请换一个名称。」；CLI、设置页、已存 `[roots]` 与客户端 `web/src/roots-validation.ts` 同步，设置页根目录帮助文案列出 `_search`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 常量与查询解析 | 100 字符上限、2 MiB、5000 文件、3000 ms、50 文件、3 行、240 字符；`trim()`；缺失/空/空白；101 字符；畸形 `%`/UTF-8；`+`/`%20`/`%2B`；重复 q；`%71` 参数名 | 常量固定；空→`empty_query`、超长→`query_too_long`、畸形→`invalid_query`；解码一次；重复取最后一个；`%71` 等价 `q` | 单元（纯函数） |
| 查询错误响应 | GET 空/超长/畸形 q；HEAD 空/畸形 q | 400 JSON 信封；`application/json; charset=utf-8`、`no-store`、`nosniff`、精确长度；HEAD 头相同但 `Content-Length: 0`、空 body；不回显查询词/内容 | 单元 + 集成 |
| 标记与根作用域 | 单根 `/_search?__mirador=search`；多根 `/<root>/_search?__mirador=search`；根名含中文/空格；编码标记名 `%5F%5Fmirador` | 仅正确标记 + 根作用域 `_search` 进入 JSON；根前缀编码进 href | 单元 + 集成 |
| 真实文件/目录优先 | 真实 `_search` 文件或 `_search/` 目录；无/错标记；带标记；`_search/` 尾斜杠；`/search` 路径 | 无/错标记按普通文件/目录（301/列表/404），带标记端点优先（真实文件本身仍可被搜到）；尾斜杠忽略标记；`/search` 仍缺失 404 或真实文件 | 单元 + 集成 |
| 方法矩阵与 HEAD | POST/OPTIONS/PUT/DELETE `/_search`；HEAD 带 q、HEAD 空 q | 非 GET/HEAD：405、`Allow: GET,HEAD`、空 body、无 CT/缓存/安全头；HEAD 校验后 200 JSON 头 + `Content-Length: 0` + 空 body，不扫描 | 单元 + 集成 |
| 路径与内容匹配 | 大小写不同；路径含查询；内容多行；`\r\n`；空格、`+`、点号字面量；Unicode `Ä`/`ß` | 路径命中 `pathMatch=true`；字面量不区分大小写；内部空格原样；无正则/多词；物理行号 1 起始、去 `\r`；Unicode 小写映射，`ß` 不等同 `ss` | 单元 + 集成 |
| 排序与分组 | 路径命中与仅内容命中混合；lowercase 与原文大小写不同 | pathMatch=true 在前，组内 lower 路径升序；同文件 lines 行号升序；不返回目录行 | 单元 + 集成 |
| 行数与片段 | 命中 5 行；行首尾空白；长行 800+ 字符；`İ` 扩展行 | `lineCount` 为全部命中行数，`lines` 最多 3 条；trim 后短行原样；长行 240 字符窗口居中于首次命中并加 `…`（≤242 字符）；Unicode 边界安全 | 单元 + 集成 |
| 跳过规则 | 隐藏目录、`node_modules`/`target`/`dist`/`build`/`__pycache__`/`venv`（含任意深度）；隐藏文件；符号链接（含目录外目标）；FIFO；Unix socket | 隐藏/生成目录整体跳过；隐藏文件可命中；链接与特殊文件跳过且不计数；不泄漏根外内容；`scannedFiles` 只数普通文件 | 单元 |
| 二进制/媒体/归档/嗅探 | PNG/MP4/MP3/PDF；ZIP/tar.gz；woff2/exe/mdb/docx/bin；未知扩展名文本；无扩展名文本；含 NUL；UTF-16 BOM；UTF-32 BOM；未知扩展名归档魔数 | 媒体、归档、已知非 text MIME、含 NUL、UTF-32 跳过内容；未知扩展名/无扩展名嗅探；UTF-16 BOM 与文本可搜；仍可路径命中且 `lineCount=0` | 单元 |
| 编码与解码失败 | GBK 中文；UTF-16LE BOM；UTF-32LE BOM 的 `.txt`/`.md`；含替换字符的非法 UTF-8 | GBK/UTF-16 内容可搜；UTF-32 `decode` 返回 `None` 无内容命中；`had_errors` 不阻断；路径命中仍返回 | 单元 |
| 2 MiB 内容上限 | 恰好 2 MiB 文件；大于 2 MiB 文件（内容在开头/结尾） | 恰好 2 MiB 读入并可命中；大于上限跳过全部内容，仅保留路径命中 | 单元 |
| 结果上限 | 55 个命中文件；恰好 50 个命中；HTTP 51 个命中文件 | 第 51 个命中即停：items=50、`stop=results`、`partial=true`、`scannedFiles=51`、不返回第 51 个；恰好 50 且遍历完成：`complete`、`partial=false` | 单元 + 集成 |
| 文件数与时间预算 | 注入 `max_files_scanned`（3/5 文件、恰好 3）；注入时间预算 0；两预算同时到达；空查询 | 达到文件/时间且还有条目 → `files`/`time`、`partial=true`；`files` 优先于 `time`；恰好上限且遍历完成 → `complete`；空查询不遍历 | 单元（注入小预算） |
| href 编码与行链接 | Markdown/Text/源码/HTML/XHTML；中文/空格/`#`/`%` 文件名；多根中文根名 | 文件 href 经 `UrlSpace::page`；Markdown/HTML/XHTML 行链接 `?raw=1#L<n>`，其余 `#L<n>`；特殊字符百分号编码；根前缀正确；无越界/反斜杠/归档内部路径 | 单元 + 集成 |
| 内容命中定位 | Markdown（含 `**加粗**` 等行内语法的源码行）、HTML/XHTML、源码、文本；点击文件头 vs 内容行 | 文件头打开普通页面（Markdown 渲染文档、HTML 原字节文档、源码/文本源码页）；内容行打开源码页并定位物理行（Markdown/HTML/XHTML `?raw=1#L<n>`，其余 `#L<n>`）；Markdown 原始行（含 `**`）可见且源码页 `#L` 行锚点/覆盖层生效；不定位到渲染行 | 单元 + 集成 + 浏览器 |
| 多根隔离与 origin 回退 | 多根三根（含中文根名）；origin `/_search?__mirador=search`；未知根；origin POST | 只搜当前根、不跨根；href 带当前根前缀；origin/未知根 GET 404 且无 `items`；origin POST 为框架 405（与 origin `_nav` 一致） | 单元 + 集成 |
| 根保留名 `_search` | `RootName::parse`；CLI `--root _search:...`；设置页保留名；客户端校验；帮助文案 | 5 项保留名；统一保留名文案；CLI 非 0 退出；服务端/客户端常量与帮助文案同步 | 单元 + 集成 |
| 响应结构与纯文本 | 成功响应字段/类型；HTML 行文本；`tookMs`；无 HTML 转义 | 顶层 `items/partial/stop/scannedFiles/tookMs`；行对象 `line/text/href`；原始 `<title>…</title>` 文本不经 HTML 转义返回 | 单元 + 集成 |
| 日志脱敏 | `--verbose`：q 值、畸形 q、`%71`、token、access、`%74oken`、普通页面 q | 日志含 `q=***`/`%71=***`/`%74oken=***`/`token=***`/`access=***`；任意查询词、token、access 值、畸形串与文件内容不出现 | 集成 |
| 旧负向契约 | `/search` 与旧搜索 marker/参数；旧 search 大类/SCH 功能点/旧测试路径；旧 `search-*`/旧中文搜索 token；`/` 快捷键 | `/search` 仍为普通路径；旧资产/旧 token 不恢复；打包产物不含旧 token；`/` 不再打开搜索；新入口 `gs-*` 存在 | 单元 + 集成 + 浏览器 |
| 顶栏入口与快捷键 | 有根/无根页面；桌面与非 macOS 平台；点击触发；`Ctrl/Cmd+K`；`K` 带 Alt/Shift；焦点在输入框/可编辑元素；已打开层/原生 dialog；`/` | 有根页面触发按钮位于 `.topbar-actions` 最前、`aria-*`/图标/tip 正确；无根页面无触发按钮；点击与快捷键打开并聚焦输入框；平台 tip 正确；被守卫条件拦截不打开；`/` 不打开 | 浏览器 |
| 打开/关闭与焦点 | 自动聚焦；`Esc`、关闭按钮、遮罩点击；点击结果链接；路由变化 | 打开即聚焦输入框；前三种关闭后焦点回触发按钮，`aria-expanded` 复位且浮层移除；结果链接关闭不抢焦点并完成导航；路由变化关闭浮层；关闭时请求被中止 | 浏览器 |
| 状态机与请求生命周期 | 空输入；300ms 防抖；连续输入；慢响应/过期响应；无结果；失败（网络拒绝）与重试；部分结果 | 空输入不发请求并显示提示；输入即加载、停顿 300ms 才发请求；新输入中止旧请求且旧响应不覆盖；无结果/失败/部分文案与 `aria-busy`/`role` 正确；重试保留关键词并恢复结果 | 浏览器 + 跨层契约脚本 |
| 结果渲染与安全 | 路径命中与内容命中混合；含 HTML 的 `.html` 行；`>3` 行命中；中文/空格/百分号路径；Markdown/HTML 源码页行链接 | 路径命中在前；摘要/徽标/`仅显示前 3 行` 正确；`<mark>` 高亮按小写映射；HTML 行以纯文本显示且 `href` 保留 `?raw=1#L<n>`；Markdown 行 `?raw=1#L<n>`；其余 `#L<n>`；无 `innerHTML` 注入 | 浏览器 |
| 键盘选择与无障碍 | 结果出现；`↓`/`↑` 循环；`Enter`；IME 组合；`Esc` | 默认选中第一项；`aria-activedescendant`/`aria-selected` 随按键移动且焦点留在输入框；`Enter` 走真实导航（含行号跳转）；IME 不误触发；对话框/组合框/选项/状态/告警 ARIA 完整 | 浏览器 |
| 移动端、主题与打印 | 390×844、320×720；深色；print media；`prefers-reduced-motion: reduce` | ≤900px 全屏、关闭 44px、输入 16px、无键盘提示且无横向溢出；深色 token 生效；打印隐藏浮层；减动效禁用动画 | 浏览器 + 单元 |
| 多根、无持久化与隔离 | 多根中文根名；打开/搜索/关闭全程；同源请求 | 请求发往当前根 `/<root>/_search`；不改变 URL/历史、不写存储；只发同源请求；结果链接带当前根前缀 | 浏览器 |

## 验证映射

- 夹具：[`tests/fixtures/browse/search/BRW-10/README.md`](../../../../tests/fixtures/browse/search/BRW-10/README.md)。静态 `root/` 含真实 `_search`（仅作普通文件）、Markdown/HTML/文本/源码、隐藏文件 `.env`、隐藏目录 `.hidden/`、生成目录 `node_modules/`/`target/`、中文路径与仅路径命中的 `星舟-笔记.txt`；50/51 文件预算、多根临时根、GBK/UTF-16/UTF-32、2 MiB 文件、链接/FIFO/socket 与归档均在测试临时目录动态生成。
- 单元测试：`tests/unit_browse.rs::search::brw_10_global_search`（`tests/unit/browse/search.rs`）覆盖常量与纯查询解析、错误信封与头、标记/真实文件/目录/方法/HEAD、多根作用域与 origin 回退、路径/内容匹配与排序、物理行/CRLF、片段与 Unicode 扩展、50/51 与注入预算、跳过规则、二进制/媒体/归档/嗅探、GBK/UTF-16/UTF-32、2 MiB 边界、href 编码与行链接（Markdown/HTML/XHTML 源码页 `?raw=1#L<n>`）、`_search` 保留名。
- 集成测试：[`tests/integration/browse/search.mjs`](../../../../tests/integration/browse/search.mjs) 的 `BRW-10`（`browser: true`）。HTTP 部分（`_search-10-http.mjs`）用真实二进制与 HTTP 验证单根/多根端点、匹配排序与行链接（Markdown/HTML/XHTML 行链接 `?raw=1#L<n>`）、真实文件优先、错误/HEAD/方法矩阵、`--verbose` 日志脱敏（含 `%71`/`%74oken`）、51→50 与恰好 50 的文件预算结果、CLI 保留名；浏览器部分（`_search-10-ui.mjs`）用真实 Chrome 验证顶栏入口/快捷键、空/加载/结果/无结果/部分/失败与重试、去抖/中止/过期响应、高亮与 HTML 纯文本、键盘选择与 Enter 导航、内容行跳转到源码页物理行（Markdown `?raw=1#L<n>`，断言源码页 `.source-wrap` 与 `#L5` 锚点）、焦点规则、快捷键守卫、路由变化、多根端点、无 URL/存储持久化、390/320 全屏、深色/打印/减动效与 50 文件部分结果。结果上限/日志脱敏/多根/部分结果用临时目录现场生成。
- 跨层契约：`tests/check-source-contracts.mjs` 的 `BRW-10 — search budgets and client debounce` 固定服务端 7 个预算/片段常量与前端 `SEARCH_DEBOUNCE_MS = 300`（且不可运行时覆盖）。
- 相关既有测试同步：`unit_security`（SEC-05 搜索标记/真实文件、SEC-08 方法/HEAD/400 头、SEC-10 多根 origin 与保留名）、`unit_runtime`（RUN-11 保留名）、`unit_settings`（SET-09 帮助文案、SET-11 保留名）、`unit_ui`（UI-12 保留名双向契约）、`unit_delivery`（功能树数量），以及 `_cli-run11.mjs`、`_page-set09.mjs`、`_boundary-10.mjs` 的保留名/端点循环。
- 实现入口：[`src/server/search.rs`](../../../../src/server/search.rs)（handler、响应/头与 href 校验）、[`src/server/search/query.rs`](../../../../src/server/search/query.rs)（严格/宽松查询解析与错误码）、[`src/server/search/scan.rs`](../../../../src/server/search/scan.rs)（遍历、预算、排序、`SearchBudget`）、[`src/server/search/text.rs`](../../../../src/server/search/text.rs)（文本候选、512B 嗅探、2 MiB 读取与解码）、[`src/server/search/snippet.rs`](../../../../src/server/search/snippet.rs)（字面量匹配、240 字符窗口）；[`src/server.rs`](../../../../src/server.rs)（路由注册、`loggable_uri` 脱敏）、[`src/server/http.rs`](../../../../src/server/http.rs)（`json_response`/`json_head_response`）、[`src/server/url.rs`](../../../../src/server/url.rs)（`UrlSpace::search_api`）、[`src/roots.rs`](../../../../src/roots.rs)（保留名）、[`src/server/settings_help.rs`](../../../../src/server/settings_help.rs)（帮助文案）、[`web/src/roots-validation.ts`](../../../../web/src/roots-validation.ts)（客户端保留名）。

- 前端实现入口：[`web/src/global-search/index.ts`](../../../../web/src/global-search/index.ts)（触发入口、快捷键、请求生命周期/去抖/中止/序号、键盘与焦点）、[`web/src/global-search/view.ts`](../../../../web/src/global-search/view.ts)（浮层 DOM、六种状态、安全高亮与 ARIA）、[`web/src/styles/search.css`](../../../../web/src/styles/search.css)（`.gs-*` 样式）、[`src/server/page.rs`](../../../../src/server/page.rs)（顶栏触发按钮）、[`web/src/app.ts`](../../../../web/src/app.ts)（挂载与样式导入）、[`web/src/ui/modal.ts`](../../../../web/src/ui/modal.ts)（焦点恢复选项与关闭清理）、[`web/src/ui/layers.ts`](../../../../web/src/ui/layers.ts)（`hasOpenLayer`）。

## 已知边界

- 只搜当前根；不进入压缩包内部、不跟随符号链接、不搜根外；多根不提供“全部目录”搜索。`_search` 文件本身可被路径/内容命中，带标记时端点优先、无标记时真实文件优先。
- 搜索按**原始文件文本**匹配与生成片段（Markdown 行内语法如 `**` 原样参与，不按渲染后的文本匹配）；因此内容命中定位到源码页的物理行，而不是渲染行。文件头打开该文件的普通页面，内容行打开源码页并定位物理行。
- **轻量源码页不定位**：若文件超过 `--max-preview`，`?raw=1`（Markdown/HTML/XHTML）或普通源码页进入轻量源码页：无 `L` 锚点、无 source 岛（连同语法高亮、缩略图、页内搜索一起关闭），因此 `#L<n>` 无法定位——这是 SRC-03/MD-07 的既有设计取舍，与搜索无关。默认 `--max-preview=20M`，而搜索内容读取上限 2 MiB，所以默认配置下内容命中不会落入轻量页；仅当手动把 `--max-preview` 调到低于文件大小时才会遇到。非轻量 Markdown 源码页保留「预览」动作返回渲染文档；轻量 Markdown 源码页没有「预览」动作。
- 匹配是 Unicode 小写映射后的字面量子串（非完整 case folding、非正则/分词/模糊）；查询内部空格原样参与。小写按整串 `str::to_lowercase()` 计算（含 Greek final sigma 上下文规则，如 `ΟΣ` → `ος`），片段窗口按原字符边界映射回原串。前端高亮需按同一规则切分，不能改用 `localeCompare`/正则大小写。
- 预算固定且不暴露设置/CLI/插件开关；时间预算在每轮 walk 条目开始检查，因此单个文件（最多 2 MiB 读取与解码）可能在越过时间预算后才结束，随后下一次检查停止；单次请求最坏约 3 秒加最后一次文件读取时间。`files`/`time` 在目录条目处也可能触发（只要有未处理条目）；恰好达到上限且遍历自然结束时为 `complete`。
- 部分结果只保证**已返回集合内部**按“路径命中优先 + 小写路径升序”排序；未扫描到的路径命中文件可能尚未出现。遇到第 51 个命中即停止，不提供精确总数或“继续搜索”。`scannedFiles` 只数普通文件（二进制/超限/解码失败也计入），目录/链接/特殊文件不计。
- `spawn_blocking` 的 `JoinError` 分支（500 JSON `search_failed`，日志固定文案、不含 q）是无故障注入时不可稳定复现的防护路径；正常扫描的不可读目录/文件、解码失败与超时均由跳过或预算结果覆盖。
- 未知扩展名/无扩展名按 512 字节前缀嗅探；`mime_guess` 已知的 `text/*` 类型直接作为候选（不额外嗅探 NUL/UTF-32，由 `encoding::decode` 处理）；`.tar.gz`/`.tgz` 等按 `ArchiveKind::detect` 名称识别，无扩展名归档额外按常见魔数跳过。`had_errors` 解码按替换文本参与匹配（可能命中替换字符，不另行阻断）。
- 多根 origin `/_search` 与 origin `/_nav` 一样在基础路由中注册为 `get(...)`：GET/HEAD 未命中标记时回退普通文件/404，非 GET/HEAD 由 axum MethodRouter 直接返回 405 空响应（不是未知根 HTML 错误页）。
- 浏览器场景不重启服务或用假数据：失败态通过页面内 `window.fetch` 探针拒绝 `_search` 请求再恢复验证重试；防抖/中止按真实时间与真实请求日志验证；不覆盖真实网络断连、DNS 或代理故障。加载态为通用骨架/转圈文案（不复制服务端进度）；`scannedFiles`/`tookMs` 只用于测试/诊断，不在 UI 展示。
- 结果点击由真实导航接管（SPA 路由或整页跳转取决于目标页）；浮层不做“搜索历史/最近搜索/全部根搜索”；打开搜索不改变 URL、不写 localStorage/sessionStorage。浏览器场景只覆盖 Chromium（与全库一致），不覆盖 Safari/Firefox 的 IME 与滚动差异；原生 `dialog` 仅用于快捷键守卫（打开的媒体/导出 dialog）。
- 跨层契约只固定预算/防抖常量与不可运行时覆盖，不固定按钮文案、DOM 类名或模板字面量（由浏览器集成与 UI 单元断言覆盖）；`.gs-*` 命名避免与已删除的旧 `search-*` token/负向断言冲突。
