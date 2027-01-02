---
id: SRC-01
fixture: tests/fixtures/source/view/SRC-01
unit: tests/unit_source.rs::view::src_01_source_page_entry_head_actions_line_anchors
integration: tests/integration/source/view.mjs
---

# SRC-01 源码页入口、页头、操作与行号/行锚点

## 行为

- **入口**：`source_page` 服务文本/源码类文件（含未知扩展名经文本嗅探、无扩展名、隐藏文件、`.env`）。Markdown 在 `?raw=1` 或超过 `--max-preview` 时进入源码页；HTML/XHTML（`.html/.htm/.xhtml/.xht`）在 `?raw=1` 时进入源码页。源码页固定内置，无能力关闭或回退分支；HTML/XHTML 直开仍是主 origin 原字节文档。
- **页头**：顶栏标题为文件名，面包屑为根目录 + 当前文件（嵌套文件中间目录可点），岛头按固定顺序显示「类型 / 大小 / 检测编码 / 行数 / 修改时间」五个徽标。编码徽标带 `检测编码：<label>` 提示；行数为物理行数（`physical_line_count`：去掉一个结尾换行后分段，空文件 1 行，结尾换行不额外算一行）加「行」；修改时间为本地 `YYYY-MM-DD HH:mm`。`source-kind` 与 `source-encoding` 类分别标记类型与编码徽标。源码页只渲染顶栏、面包屑、岛头与正文，不输出独立页头 `<header class="page-head">`。
- **操作**：顺序固定为搜索（查找面板）、格式化（有可用 provider 时）、复制、下载（仅轻量源码）、预览（Markdown 与 HTML/XHTML 源码页的预览始终链接到主 origin 的 `/rel`；归档内用归档虚拟路径）。普通源码页没有下载动作，但仍保留 `?download=1` 路由。复制按钮携带检测到的 `data-charset`。
- **行号与代码**：小源码逐行输出 `<a id="L<n>" href="#L<n>">n</a>`，`.gutter` 与 `.code` 同步换行；每行代码经 HTML 转义后以 `\n` 结尾；`code` 仅按扩展名/文件名附 `language-*` 类，服务端不输出任何高亮 `<span>`/`hljs` 类。文件末尾换行会产生额外的空行与行锚点（例如 8 行内容 + 尾换行 = 9 行）；空文件为 1 行空内容；无尾换行按 1 行内容处理。
- **行目标与命中范围（2027-01-01）**：hash 支持 `#L<n>` 与 `#L<n>C<start>-<end>`（1 基含首尾字符列）。带范围时：在 `.source`（分块为对应 `.source-chunk`）内画 240 字符上下文蓝带 `.source-target-line` + 命中行矩形黄底 `.source-target-match`，并用 Range 滚动到命中；短行窗口即整行（整行蓝 + 命中黄）；带范围时不加 `a.target`（蓝带从行号列起覆盖整行、按 21px 行盒对齐；命中盒同为 21px 行盒）。无范围 `#L<n>` 保持整行覆盖层，但折行后高度 > 2 个视口时不再整行涂蓝：只加 21px 行号小条 `a.target-start`（背景限首行）并 `block:"start"` 滚到行首。非法/越界范围回退无范围行定位；`#L4C0-5`/`#L4C5-2` 等无效范围按无范围处理；`hashchange` 与软换行/格式化重排后重算；分块源码见 SRC-02；全局搜索的内容行（未超 `--max-preview`）使用同一 `#L<n>C<start>-<end>` 格式（BRW-10），源码页侧定位/高亮规则不变；超过 `--max-preview` 的搜索内容行给普通文件页（不定位，见 SRC-03）。**搜索范围目标一次性（2027-01-02）**：`#L<n>C<start>-<end>` 落地后立即以 `history.replaceState(history.state,"",pathname+search)` 去掉地址栏 hash（不刷新、不重触发、不新增历史、不改滚动），蓝带+命中黄底显示 2.4 秒（`TARGET_HIGHLIGHT_MS=2400`）后瞬间移除且滚动不变；刷新（地址栏已净）与之后重开不再定位/高亮；2.4 秒内软换行/格式化/窗口缩放按内存活跃目标重算继续、同页新范围 `hashchange` 重置计时；新标签/中键/粘贴带范围 hash 首次仍一次性生效；落地后地址栏复制为干净链接；非法/越界范围仍按原回退（`#L4C0-5`/`#L4C5-2` 等无效范围按无范围持久定位并保留 hash；越出该行的合法范围回退整行定位，仍按一次性清理；越出行号的范围忽略目标且 hash 已清理）。普通 `#L<n>` 行号链接（含分块/格式化行号）与 Markdown 文档行锚点保持现状（hash 保留、刷新仍定位/高亮）；软换行/重排后的目标同步不再依赖地址栏 hash。
- **语言标签与高亮**：语言标签、`language-*` 高亮类、目录图标名与文本判定统一来自 `src/core/file_types.rs` 单一登记表；匹配大小写不敏感，优先级为精确文件名 > 文件名前缀 > 扩展名（取最后一个 `.` 之后，点前 stem 与扩展名均非空）。同一登记表派生 `class_for_name`/`FileClass`（Markdown、主 origin HTML/XHTML、图片/音视频媒体、PDF、文本、二进制）与 `media_kind`/`is_image_extension`/`is_html_extension`/`html_mime_for_ext`，供 `mime.rs`、`nav.rs`、`html_files.rs`、`media_files.rs` 查询（见 MED-01、SEC-06）；表驱动单元测试遍历全部登记扩展断言这些分类与 `text`/图标自洽。未登记类型标签回退「文本」且不输出 `language-*`。语言标签覆盖 Markdown、MDX、reStructuredText、JSON/JSON5/JSONC/JSON Lines/Web Manifest、JavaScript/TypeScript、Python、Go/Go Module、Rust/RON、Java/JSP、Kotlin、C/C++/C#、Ruby/ERB、PHP、Lua、Shell/AWK/Perl/PowerShell/BAT、HTML/XHTML/Vue/Svelte/ASP/ASP.NET、CSS/SCSS/Sass/Less、XML/XSD/DTD、YAML/TOML/INI（含 `.repo` 仓库配置）/Properties、EditorConfig/Env/npm Config/nvm Config、Git Ignore/Git Config/Git Attributes、Dockerfile/Docker Ignore/Docker Compose、Makefile、Manifest、Gradle、Diff、LaTeX、CSV、TSV、SQL，并保留既有 Swift/Dart/Scala/R/Protobuf/GraphQL 标签与高亮（无文件图标）。高亮语言按登记表映射：Markdown/MDX → `markdown`；HTML 系（`html/htm/shtml/xhtml/xht/vue/svelte/asp/aspx/jsp`）与 XML 系（`xml/xsd/dtd/xsl/xslt/plist/rss/atom`）→ `xml`；`toml` 与 `Cargo.lock` → `toml`；`properties/prop`、`.env`/`.env.*`、`.gitignore`、`.gitattributes`、`.dockerignore` → `properties`；`ini/cfg/conf/repo`、`.editorconfig`、`.gitmodules`、`.npmrc` → `ini`；`Dockerfile`/`Containerfile`/`Dockerfile.*` → `dockerfile`；`Makefile`/`Gnumakefile`/`Kbuild`/`Makefile.*`/`.mk` → `makefile`；`yaml/yml` 与 `docker-compose.yml` 等 Compose 文件名 → `yaml`；`reStructuredText`、`RON`、`Go Module`、`Sass`、`Manifest`、`CSV`、`TSV`、`.nvmrc` 与无标签纯文本不输出 `language-*`。`.gitignore` 没有专用 highlight.js 语法，借用 `properties` 显示注释与模式行；完整映射以登记表为准。
- **查询优先级**：`?download=1` 始终返回原字节附件并优先于 `?raw=1`；`?raw=1` 在 Markdown/HTML 上进入源码页并优先于 `?view=1`；`?view=1` 与 `?raw=0` 不改变语义（Markdown 仍渲染文档，HTML 仍返回主 origin 原文档）。HEAD 返回与 GET 相同的页面头与 `Content-Length`，但不发送正文；下载 HEAD 保留附件头与原始长度。
- **无 JS 降级**：已移除；禁用脚本不再承诺源码页可读、查找或行锚点可用。
- **岛屿**：普通源码页 `data-islands` 为 `appearance nav islandhead more totop scrollbar filetools source minimap`；不挂 `toc/code/linetarget/export`，也没有 TOC 轨或导出动作。轻量源码页见 SRC-03；高亮是固定内置能力，无关闭分支。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 文本直开 | `/demo.rs`、`/plain.txt`、`/notes` | 源码页、锚点逐行、转义代码、正确标签/语言类 | 单元 + 集成 |
| 空文件/无尾换行 | `empty.txt`、`nonl.txt` | 0 KB / 1 行；无尾换行仍 1 行；空文件一个空锚点 | 单元 + 集成 |
| 超长行 | 首行 >4096 字符 | 小源码 `data-soft-wrap=1`，内容完整 | 单元 + 集成 |
| HTML 转义 | 含 `<script>`、`&`、`"`、`<b>` 的文本 | 全程实体转义，代码内不出现原始标签 | 单元 + 集成 |
| 语言映射 | `.md/.mdx/.html/.shtml/.xhtml/.json/.json5/.jsonc/.jsonl/.rs/.py/.txt/未知`、`.env`/`.env.local`、`.gitignore`、`.gitattributes`、`.gitmodules`、`.editorconfig`、`.npmrc`、`.nvmrc`、`.dockerignore`、`Cargo.lock`、`Cargo.toml`、`Dockerfile.dev`、`Makefile.dev`、`docker-compose.yml`、`go.sum`、`Gemfile`、`build.gradle`、`.mts`、`.vue`、`.toml`、`.properties`、`.rst`、`.dtd`、`.sass`、`.lock`、`config.repo` | 徽标与 `language-*` 按登记表对应；`.env`/`.env.local` → Env + `language-properties`；`.gitignore` → Git Ignore + `language-properties`；`.gitattributes` → Git Attributes + `language-properties`；`.gitmodules` → Git Config + `language-ini`；`Cargo.lock`/`Cargo.toml` → TOML + `language-toml`；`.env` 与 `.env.local` 的 Prettier `dot-properties` 仍匹配；`Go Module`/`.nvmrc`/reStructuredText/Sass 与未知/`.lock` 无 `language-*` 类 | 单元 + 集成 |
| 行目标范围（2027-01-01） | `#L<n>C<a>-<b>`（短行/长行）；直接 `#L<n>` 超高行；非法/越界范围 | 范围：240 字符蓝带 + 命中黄底（21px 行盒）+ 滚到命中；短行 21px 整行带（覆盖行号列、无 `a.target`）；超高行直接 `#L` 只亮行号小条（`a.target-start`，背景 100% 21px）+ 滚到行首；非法/越界回退整行定位 | 浏览器 + 集成 |
| 范围目标一次性（2027-01-02） | 搜索内容命中 `#L<n>C<a>-<b>`；2.4 秒内软换行/格式化/缩放；同页新范围 `hashchange`；刷新/重开；新标签/粘贴带范围 hash；普通 `#L` 回归 | 落地定位 + 蓝带/黄底，地址栏 `replaceState` 去 hash（不刷新/不跳滚动/不新增历史）；2.4 秒后高亮瞬间移除且滚动不变；刷新不再定位/高亮；2.4 秒内布局变化按活跃目标重算、新范围重置计时；新标签/粘贴首次仍一次性生效；普通 `#L<n>` 保持 hash、持久高亮、刷新重定位 | 浏览器 |
| 隐藏文件 | `.hidden.txt`、`.env`、`.env.local`、`.gitignore`、`.gitattributes`、`.gitmodules`、`.editorconfig`、`.npmrc`、`.nvmrc`、`.dockerignore` | 可直开；`.hidden.txt` 文本；隐藏配置按登记表显示标签/高亮；`.env`/`.env.local` 为 Env + `language-properties` 且 Prettier 仍匹配 | 单元 + 集成 |
| 嵌套文件 | `sub/nested.py` | 顶栏文件名、面包屑含 `/sub/`、Python 标签 | 单元 + 集成 |
| 动作顺序 | 内置 Prettier（JSON/Markdown/HTML）与无 provider（Rust/文本） | 搜索 → 格式化 → 复制 → 预览；无 provider 时无格式化；普通源码无下载 | 单元 + 集成 |
| 查询优先级 | `?raw=1&view=1`、`?raw=1&download=1`、`?raw=0`、`?view=1` | download 胜；raw 胜 view；view/raw=0 不改变语义 | 单元 + 集成 |
| HEAD | 源码页与 `?download=1` | 空正文、页面/附件头与长度正确 | 单元 + 集成 |
| HTML 直开 | `/page.html`、`/page.html?view=1`、`/page.xhtml` | 主 origin 原文档字节，无 mirador 外壳/CSP；`?raw=1` 才是源码页 | 单元 + 集成 |
| HTML/XHTML 源码预览 | `/page.html?raw=1`、`/page.xhtml?raw=1` | 预览始终指向主 origin 同路径 `/page.html` / `/page.xhtml` | 单元 + 集成 |
| Markdown 源码预览 | `/notes.md?raw=1`、`/notes.md` | 源码页预览指向 `/notes.md`；直开渲染文档 | 单元 + 集成 |
| 归档 HTML | `bundle.zip/docs/page.html?raw=1` | 预览指向主 origin 归档虚拟路径 `/bundle.zip/docs/page.html` | 单元 |
| 格式化器全关 | 全部可选格式化器被禁用 | 文本/HTML raw/Markdown raw 仍生成源码页；Markdown 渲染、HTML 原字节与高亮资产/语言类/岛均不变 | 单元 |

## 验证映射

- 夹具：[`tests/fixtures/source/view/SRC-01/README.md`](../../../../tests/fixtures/source/view/SRC-01/README.md)（`demo.rs`、`plain.txt`、`notes`、`mdx.mdx`、`notes.md`、`page.html`、`page.shtml`、`page.xhtml`、`data.json`、`escape.txt`、`empty.txt`、`nonl.txt`、`longline.txt`、`unknown.xyz`、`sub/nested.py`、`.env`、`.env.local`、`.hidden.txt`、`.gitignore`、`.gitattributes`、`.gitmodules`、`.editorconfig`、`.npmrc`、`.nvmrc`、`.dockerignore`、`Cargo.lock`、`Cargo.toml`、`Dockerfile.dev`、`Makefile.dev`、`docker-compose.yml`、`go.sum`、`Gemfile`、`build.gradle`、`sample.mts`、`sample.vue`、`data.json5`、`data.jsonc`、`events.jsonl`、`config.toml`、`config.repo`、`app.properties`、`notes.rst`、`page.dtd`、`sample.sass`、`sample.lock`）。
- 单元测试：[`tests/unit/source/view/src_01_source_page_entry_head_actions_line_anchors.rs`](../../../../tests/unit/source/view/src_01_source_page_entry_head_actions_line_anchors.rs)（`cargo test --test unit_source --locked --features test-support view::src_01`），覆盖入口、页头徽标与顺序、动作顺序、逐行转义/行锚点、语言标签、查询优先级与 HEAD、主 origin 预览目标（含归档与 HTML/XHTML）与格式化器全关时源码/高亮不变；表驱动测试遍历 `file_types::entries()` 校验精确名/前缀/扩展名唯一、label/highlight 与 text/icon 字段自洽、40 个图标全覆盖、关键映射（label/highlight/icon/text）、文本判定（`.mts`/`.jsonc`/`.gitattributes` 为文本，`.png`/未知扩展名非文本）以及扩展分类查询（每个登记扩展在 `class_for_name`/`media_kind`/`is_image_extension`/`is_html_extension`/`html_mime_for_ext` 上与规范表一致，`.shtml` 为源码、图标类非媒体扩展为二进制、未知扩展回退）。
- 集成测试：[`tests/integration/source/view.mjs`](../../../../tests/integration/source/view.mjs) 的 `SRC-01`（`node tests/run-feature.mjs SRC-01`），真实二进制/HTTP 校验 HTML 原字节、Markdown/HTML/XHTML 预览目标与入口路由；行目标与一次性范围/普通 `#L` 回归的浏览器覆盖见 SRC-02 `_view-src02.mjs`（与 BRW-10/12、PLG-06 共用同一套源码页实现）。
- 实现入口：[`src/core/file_types.rs`](../../../../src/core/file_types.rs)（`FileType`、`entries`、`lookup`、`label_for_path`、`highlight_for_path`、`icon_name`、`is_text_ext`、`is_text_name`、`class_for_name`、`FileClass`、`media_kind`、`is_image_extension`、`is_html_extension`、`html_mime_for_ext`）、[`src/http/source.rs`](../../../../src/http/source.rs)（`source_page`、`source_page_head`、`source_lines`、`source_language_label`、`highlight_language`、`source_preview_href`）、[`src/http/routing.rs`](../../../../src/http/routing.rs)、[`src/http/page/mod.rs`](../../../../src/http/page/mod.rs)、[`src/http/content.rs`](../../../../src/http/content.rs)。

## 行为边界

- **分类边界**：登记表是标签、高亮、图标、文本候选、匹配键与扩展分类（`class_for_name`）的唯一来源；Markdown 渲染、HTML 家族直开（`html_plugin::is_html_path` 只含 `html/htm/xhtml/xht`）、图片/媒体与 PDF 的扩展集合都从登记表查询。`.shtml` 登记为 HTML 语言（标签 HTML、`language-xml`、Prettier html）但分类为 `Text`，直开仍是源码页而不是主 origin HTML 文档；图标类但非 MED-01 媒体的扩展（`tif/tiff/heic/heif/jfif/m4b/wma/avi/mkv` 等）分类为 `Binary`。归档检测、内容嗅探与 `mime_guess` 回退仍在 `src/http/mime.rs`；`raw_mime` 子资源 MIME 与离线包文档提升（`src/domain/offline/mod.rs::doc_kind` 的 `.md/.markdown/.html/.htm` 后缀规则，`.xhtml/.xht` 在包内按资源处理）不属于扩展分类表。未登记扩展名仍可经文本嗅探进入源码页，但标签回退「文本」、无 `language-*`、图标回退 `draft`。
- **保留的既有语言映射**：Swift/Dart/Scala/R/Protobuf/GraphQL 不在批准清单内，但原本已可见；登记表保留其标签与高亮（`language-swift` 等）且不分配文件图标，避免清单外的行为回退。
- **物理行数口径**：行数按物理行数（去掉一个结尾换行后 `split('\n')` 的分段数；空文件 1 行，结尾换行不额外算一行）；锚点/gutter 与行数一致，无末尾空行。`format_size` 在 1 KB 以下显示 `<1 KB`，在 HTML 中表现为 `&lt;1 KB`。
- **格式化动作取决于运行环境**：单元与集成使用 `PATH=''` 或内置 Prettier，因此动作顺序可重复；真实环境若探测到 rustfmt/shfmt 等系统工具，对应文件会额外出现「格式化」按钮（由 PLG 功能负责）。普通源码页的下载动作始终不渲染，下载链接也不会出现在源码页标记里。
- **预览目标始终同源**：源码页的「预览」一律写主 origin 的 `/rel`（归档内为归档虚拟路径）；HTML/XHTML 直开就是该路径在主 origin 的原字节文档。
- **行目标范围边界**：仅首次命中范围；带范围时滚到命中行，左侧行号只在该物理行首行（命中在折行深处时屏幕内无行号，不新增浮动标签）；超高行（折行后 >2 视口）直接 `#L<n>` 降级为行号小条；完整行为与浏览器用例见 [SRC-02](SRC-02.md)；**范围目标一次性**：仅 `#L<n>C<a>-<b>` 落地即去 hash、2.4 秒后清高亮、刷新不重播，2.4 秒内布局变化按活跃目标重算、新范围重置计时；普通 `#L<n>` 不变（hash 保留、刷新仍定位/高亮），详见 SRC-02 与 BRW-10/12。
- **隐藏文件目录项**：目录列表与导航默认全部显示，隐藏目录与隐藏文件（含 `.env`）都会列出并可直接访问；本类只验证直接访问与渲染。
