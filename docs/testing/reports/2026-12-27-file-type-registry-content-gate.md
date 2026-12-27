# 2026-12-27 统一文件类型元数据与内容保持门结构优化

> 后续默认全显示与导航一致性批次见 [`2026-12-27-default-show-all-navigation.md`](2026-12-27-default-show-all-navigation.md)；当前最新基线以该报告为准。

> 上一批 [`2026-12-27-format-highlight-fixes.md`](2026-12-27-format-highlight-fixes.md) 的架构后续。

## 1. 范围与用户需求

上一批修复后，用户追问“这样的改进是打补丁，还是架构角度的优化”，并说明系统只有本人使用、希望尽量做完美。最终确认两项彻底改造：

1. **统一文件类型元数据**：把语言标签、highlight.js 高亮语言、目录图标、文本判定与内置格式化器扩展名收敛到 `src/file_types.rs` 单一登记表；消除 `source.rs` 标签/高亮、`file_icons.rs` 图标、`server.rs` 的 `TEXT_EXT`/`TEXT_NAMES`、`plugins/format/core.rs` 扩展名之间的漂移；按用户逐项确认的清单统一别名并补齐图标。
2. **内容保持门结构优化**：抽出 JS/TS 尾逗号共享分析，把 `canonicalContent` 里的临时特判改为按语言家族显式声明的格式等价规则表，并让 Prettier 候选覆盖 `none`/`es5`/`all` 三种尾逗号模式；混用风格文件（`web/build.mjs`）不再依赖门禁放行才走 Prettier。

不在本轮范围：页面布局/交互/文案模板（只按清单变更类型标签与图标映射）；`conservative.ts` 保守排版；HTTP MIME、HTML/Markdown/媒体/归档分类策略；插件动态 manifest 与系统格式化工具的可用性/扩展名清单；新增 SVG 图标资产。不 commit/push。

## 2. 修改过程记录

按实际排查与实施顺序：

1. **盘点重复事实源**：确认同一文件类型的事实散落在 5 处，并已出现可见漂移：`.mts/.cts` 有 TypeScript 图标却显示「文本」、无高亮、不能格式化；`.vue/.svelte` 有 HTML 图标、可格式化却显示「文本」、无高亮；`.json5/.jsonc` 有 `json` 高亮、可格式化却显示「文本」；`.jsonl`/`.rst` 等只有图标；`.gitignore`/`.gitmodules`/`Cargo.lock` 的图标仍回退 `draft`；`.toml` 仍用 `ini` 高亮（bundle 已有 `toml`）。
2. **确认改造原则与边界**：登记表只承载“文件身份”事实（标签、高亮、图标、文本与否、匹配键）；格式化器**可用性/优先级**仍归插件系统，HTTP MIME 与文档分类仍归各自模块。用户确认不冻结现状，按完整清单统一；界面文案/标签清单先提交审核（含 `.mts/.cts`、`.vue/.svelte`、`.json5/.jsonc`、`.toml`/`Cargo.lock`、`.env`、`.editorconfig`、`.npmrc`、`.gitattributes`、Docker/Makefile/Go Module、Ruby 文件名等变更）。
3. **Rust 侧统一（`file-types` 任务）**：新增 `src/file_types.rs`（942 行）登记表；`FileType { label, highlight, icon, text, file_names, file_prefixes, extensions }`，匹配大小写不敏感、优先级精确文件名 > 文件名前缀 > 扩展名；`source.rs`（`source_language_label` 签名简化为 `(path)`、`highlight_language`）、`file_icons.rs::file_icon_name`、`mime.rs` 的 `is_text_ext`/`is_text_name` 全部委托；`server.rs` 删除 `TEXT_EXT`/`TEXT_NAMES`；`plugins/format/core.rs` 仅扩展内置 Prettier 映射（最终 46 个扩展名 + 4 个精确文件名）。逐项核对旧映射：除批准变更外无回退；Swift/Dart/Scala/R/Protobuf/GraphQL 原本已可见但不在清单内，作为附加条目保留标签/高亮、`icon=None`（用户确认）。40 个 SVG 资产与图标名列表保持不变。
4. **Web 侧统一（`content-gate` 任务）**：新增 `web/src/format/trailing-comma.ts`（尾逗号上下文分析/位置判断/候选顺序）与 `web/src/format/equivalence.ts`（`EQUIVALENCE_RULES` 按 17 个家族显式声明，仅 `clike` 有 `js-trailing-comma`）；`content.ts` 删除内联特判，raw 片段优先处理后统一查询 `isFormattingEquivalent(family, text, i)`；`detectJsStyle` 改用共享 `trailingCommaStyle`；`prettier-options.ts` clike 改为 5 组候选（base → 翻转 semi → 翻转引号 → 尾逗号候选第 2/3 个）。实施中发现并修正：尾逗号掩码若沿用空格，`build.mjs` 的 `copyFile(..., \`...\`)` 中结尾实参前的分隔逗号会被误判为紧邻 `)` 的尾逗号；现尾逗号分析使用非空白占位符掩码，semi/arrow 分析保留原空格掩码。复核时又移除了 `content.ts` 残留的 `ch === ','` 内联判断，使等价规则表成为唯一入口。
5. **契约与文档整合（lead）**：把原 PLG-08 对 `source.rs` 标签字面量的 4 项断言迁移为 `source.rs` 委托 + `file_types.rs` 条目；新增 SRC-01 登记表契约组；PLG-09 组补新模块导出、调用关系、规则表与内联特判移除断言，家族名单补 `scss`/`less` 至 17 个。修正 PLG-05/PLG-08 文档里扩展名计数（47 → 46 个扩展名 + 4 个精确文件名）、PLG-09 文档家族计数（15 → 17）。同步 ENC-02、`docs/architecture.md`、`AGENTS.md`、各功能规范/夹具/README、`docs/features/README.md`（`--write`）。
6. **验证中发现的问题与处理**：
   - 迁移后 `node tests/check-source-contracts.mjs` 出现 4 项失败，全部是 PLG-08 仍断言 `source.rs` 中旧的 `"mdx" => "MDX"` 等字面量；已按新结构迁移断言，最终 457 项通过。不是生产行为失败。
   - 文档中内置 Prettier 扩展名误写为 47 个；按 `core.rs` 实测为 46 个扩展名 + 4 个精确文件名，已更正。
   - 定向 6 个场景与首次全量均一次通过；未出现偶发失败。
7. **最终验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`，`EXIT:0`）；演示服务重启后做真实页面冒烟（结果见第 6 节）。

## 3. 统一后的文件类型事实源

`src/file_types.rs` 是唯一来源：每条登记项同时给出 `label`（源码页类型徽标）、`highlight`（`language-*` 类）、`icon`（40 个内嵌 SVG 名称之一）、`text`（是否文本候选）与匹配键。调用方只 lookup，不再自己维护扩展名清单：

| 消费方 | 改前 | 改后 |
|---|---|---|
| `src/server/source.rs` | 标签 `match ext` + 文件名特判；高亮另一份 `match ext` + 文件名特判 | `file_types::label_for_path` / `highlight_for_path` |
| `src/file_icons.rs` | 文件名前缀 + 扩展名大表 | `file_icons` 只保留 40 个 SVG 与 `file_icon_svg`；`file_icon_name` 委托 `file_types::icon_name` |
| `src/server.rs` / `src/server/mime.rs` | `TEXT_EXT`、`TEXT_NAMES` 两份文本候选清单 | 清单删除；`is_text_ext`/`is_text_name` 委托登记表；未知扩展仍走内容嗅探 |
| `src/plugins/format/core.rs` | 独立维护 Prettier 扩展名/文件名 | 仅补齐批准的新别名（46 扩展名 + 4 文件名）；可用性与优先级仍归插件系统 |
| `tests/check-source-contracts.mjs` | 曾锁定 `source.rs` 内的标签字面量 | 新增 SRC-01 组固定“登记表为唯一来源、消费者只委托、旧清单已删除” |

主要行为变更（均为用户逐项确认的清单）：`.mts/.cts` → TypeScript + `typescript` 高亮 + 可格式化；`.vue/.svelte` → Vue/Svelte + `xml` 高亮；`.json5/.jsonc` → JSON5/JSONC；`.jsonl/.ndjson` → JSON Lines；`.webmanifest` → Web Manifest；`.mdown/.mkd/.mdtext/.mdtxt` → Markdown；`.rst` → reStructuredText + 文档图标、无高亮；`.pyw/.pyi` → Python；`.ron` → RON；`.erb` → ERB；`.rbs/.gemspec/.rake/.ru`、`Gemfile`/`Rakefile`/`Vagrantfile` → Ruby；`.php4/.php5/.phtml` → PHP；`.ksh/.csh/.tcsh` → Shell；`.awk` → AWK；`.ps1` → PowerShell；`.c++/.h++/.ipp/.tpp/.inl` → C++；`.csx` → C#；`.jsp` → JSP；`.asp/.aspx` → ASP/ASP.NET；`.shtml` → HTML；`.xsl/.xslt/.plist/.rss/.atom` → XML；`.csv/.tsv` → CSV/TSV；`.gradle` → Gradle；`.dtd` → DTD + XML 图标。配置/特殊文件：`.toml` 与 `Cargo.lock` → `toml` 高亮（`Cargo.lock` 补 TOML 图标）；`.properties/.prop` → Properties；`.env`/`.env.*` → Env + `properties`；`.editorconfig` → EditorConfig + `ini`；`.npmrc` → npm Config + `ini`；`.nvmrc` → nvm Config；`.gitignore`/`.gitmodules`/`.gitattributes` → Git Ignore/Git Config/Git Attributes + 配置图标；`.dockerignore` → Docker Ignore；`Dockerfile.*`、`docker-compose.yml/yaml`、`compose.yml/yaml`、`Makefile.*`/`Gnumakefile`/`Kbuild`/`.mk`、`go.mod`/`go.sum`/`go.work`/`go.work.sum` 统一到 Dockerfile/Docker Compose/Makefile/Go Module；`.sass` 去掉无效的 `language-sass` 类。完整映射与分支矩阵见 [`SRC-01.md`](../../features/source/view/SRC-01.md)，图标见 [`UI-10.md`](../../features/ui/interaction/UI-10.md) 与 [`BRW-02.md`](../../features/browse/directory/BRW-02.md)。

保留边界：Swift/Dart/Scala/R/Protobuf/GraphQL 维持原标签/高亮（无文件图标）；`README`/`LICENSE`/`NOTICE`/`Procfile` 仍显示「文本」；未登记扩展名仍可经文本嗅探进入源码页，但标签回退「文本」、无 `language-*`、图标回退 `draft`。

## 4. 内容保持门结构

改前：`canonicalContent` 在扫描循环内直接写 `family === 'clike' && isJsTrailingComma(...)`；`detectJsStyle` 用 `/,\s*[}\]]/` 另一套近似，只能推断 `all`/`none`；`prettierOptionCandidates` 在 base 为 `all` 时不试 `es5`。

改后：

- **共享分析** `trailing-comma.ts`：`isTrailingCommaAt` 判断逗号后仅空白是否紧邻 `}`/`]`/`)`；`trailingCommaStyle` 区分上下文——有 `)` 前尾逗号 → `all`，否则有 `}`/`]` 前尾逗号 → `es5`，否则 `none`；`trailingCommaCandidates` 给出 `none→[none,es5,all]`、`es5→[es5,all,none]`、`all→[all,es5,none]`。`web/build.mjs` 现推断为 `es5`（旧实现误为 `all`）。
- **显式策略** `equivalence.ts`：`EQUIVALENCE_RULES` 对 17 个 `FormatFamily` 显式列出规则，仅 `clike` 声明 `js-trailing-comma`；其余家族为空数组。`canonicalContent` 在 raw 片段优先处理后只调用 `isFormattingEquivalent(family, text, i)`，不再包含字符/家族特判。
- **候选**：clike 5 组（base → 翻转 semi → 翻转引号 → 尾逗号候选第 2/3 个，其余选项沿用 base），覆盖三种尾逗号模式且最接近原文优先；其它家族数量与行为不变。
- **结果**：`web/build.mjs` 首选候选即 `es5`，直接通过内容门并走 Prettier（单行 import、展开的 plugins 数组、保留 es5 尾逗号），不再落到 144 行保守排版；JSON 尾逗号、非尾逗号、补分号、改引号、折注释、改字面量、重排 token 以及其它家族改写仍严格拒绝。

规则边界：`js-trailing-comma` 对 `}`/`]`/`)` 三种闭合符一视同仁地允许增删（规则只判断“闭合符前的尾逗号”）；最接近原文的候选先被选中保证默认行为，门禁不负责强制某种风格。该点写入 [`PLG-09.md`](../../features/plugins/format/PLG-09.md) 已知边界。

## 5. 测试与文档映射

| 功能点 | 变更 | 断言数（前 → 后） |
|---|---|---|
| SRC-01 | 3 个表驱动测试（键唯一/自洽、40 图标全覆盖、label/highlight/icon/text 映射、文本判定）+ 页面映射矩阵与夹具扩展；修正 `.env`、`Cargo.lock`、`.toml` 期望 | 108 → 183 |
| PLG-09 | 尾逗号分析、等价规则表、5 组候选与顺序、`build.mjs` 识别为 `es5`；原 `mut/*.js` 场景保留（`comma.js` 允许，其余 6 类拒绝）；浏览器回归保留并新增 es5 保留断言 | 152 → 192 |
| UI-10 | 图标夹具新增 `.gitignore`/`.gitmodules`/`.gitattributes`/`Cargo.lock`，断言 settings/toml；40 图标资产不变 | 91 → 91 |
| BRW-02 | `.gitignore` 不再是未知类型；补充新映射断言 | 73 → 73 |
| PLG-05 | 内置 Prettier 矩阵补新扩展名与 `.npmrc`（46 扩展名 + 4 文件名全覆盖） | 29 → 29 |
| PLG-08 | 语言→parser/worker 映射补新别名；标签断言迁移到登记表 | 122 → 122 |

其它增量：Rust 单元 **523 → 526 passed**（新增 3 个测试）；源码契约 **423 → 457 项**；功能分支行 **1378 → 1380**；文档链接 **1589 → 1626**；代码规模 生产文件 **140 → 143**（新增 `file_types.rs`、`trailing-comma.ts`、`equivalence.ts`）、测试文件 255 不变、生产函数 **1931 → 1950**，超限 0。

文档同步：`SRC-01.md`、`UI-10.md`、`BRW-02.md`、`PLG-05.md`、`PLG-06.md`、`PLG-08.md`、`PLG-09.md`、`ENC-02.md`、`docs/architecture.md`、`AGENTS.md`、`CHANGELOG.md`、`docs/features/README.md`（脚本重建）、各夹具 README、测试 README 与报告索引。

## 6. 验收

环境：macOS（Darwin），Rust 1.101.0（MSRV 1.93），Node 22.23.5，功能集成使用真实 Chrome（Chromium 111 基线探针）；日期 2026-12-27。

定向验证（真实 release 二进制 + 真实浏览器，`node tests/run-feature.mjs SRC-01 PLG-09 UI-10 BRW-02 PLG-05 PLG-08 --jobs 1`）：**6 features / 690 assertions / 0 failed**；其中 `[SRC-01] PASS=183`、`[PLG-09] PASS=192`、`[UI-10] PASS=91`、`[BRW-02] PASS=73`、`[PLG-05] PASS=29`、`[PLG-08] PASS=122`。

静态门禁：`npm --prefix web run typecheck` 通过；`cargo fmt --all --check` 通过；`cargo clippy --locked --all-targets` 通过（0 warning）；`cargo doc --no-deps` 无 warning；`node tests/check-source-contracts.mjs` 通过（**457** 项）；`node tests/check-feature-map.mjs` 通过（**88 features / 1380 分支行 / 88 场景**）；`node tests/check-doc-links.mjs` 通过（**1626** 项）；`node tests/check-code-standards.mjs` 通过（生产 **143** 文件 / 测试 **255** 文件 / 生产函数 **1950**，超限 0）；CSS/JS 基线通过。

最终全量 `bash tests/run-all.sh`（最终复跑 `/tmp/run-all-file-types-final.log`，本地 `.logs/run-all.log`）：**ALL LOCAL CHECKS PASSED**，`EXIT:0`。

- Rust：**526 passed / 1 ignored / 0 failed**
- 功能集成：**88 features / 8685 assertions / 0 failed**
- 功能追踪：**1380 分支行 / 88 集成场景**
- 源码契约：**457 项**；文档链接：**1626 项**
- 代码规模：生产 **143** 文件 / 测试 **255** 文件 / 生产函数 **1950**，超限 0
- 依赖审计、release 构建、Chromium 111 基线探针、源码性能、产物冒烟全部通过

演示服务重启后的真实页面冒烟见证据 [`demo-smoke.txt`](../evidence/2026-12-27/file-type-registry-content-gate/demo-smoke.txt)：`sample.mts` 显示 TypeScript + `language-typescript` 并可 Prettier 格式化；`sample.vue` 显示 Vue + `language-xml`；`.gitignore` 显示 Git Ignore + `language-properties` 且目录图标为 settings；`Cargo.lock` 显示 TOML + `language-toml` 且图标为 toml；`Cargo.toml` 高亮为 `language-toml`；`web/build.mjs` 仍走 Prettier（首行单行 import、plugins 数组展开、无失败弹窗、无 island errors）。

## 7. 已知边界与后续建议

- **不新增图标资产**：Swift/Dart/Scala/R/Protobuf/GraphQL 无对应内嵌 SVG，继续回退 `draft`；如要补齐需新增 40 个之外的 SVG、更新许可/UI-10 清单与图标测试。
- **HTML 直开分类未并入登记表**：`.shtml` 登记为 HTML 语言（标签 HTML、`language-xml`、Prettier html），但 `html_files.rs::is_html_path` 仍只认 `html/htm/xhtml/xht`，所以 `.shtml` 直开仍是源码页而非主 origin HTML 文档；这是分类策略边界，本轮按“登记表不接管 HTTP/文档分类”保留。
- **格式化可用性仍归插件系统**：`.env.*` 只有 `.env`/`.env.local` 精确匹配 Prettier；系统工具（rustfmt/ruff/clang-format 等）扩展名清单未扩展；外部 manifest 仍按自己的声明。登记表只负责身份事实，不承诺每个类型都有格式化器。
- **高亮借用**：`.gitignore`/`.gitattributes`/`.dockerignore` 借 `properties`，`.gitmodules`/`.editorconfig`/`.npmrc` 用 `ini`，`.vue/.svelte/.asp/.aspx/.jsp` 借 `xml`；highlight.js bundle 无专用语法，未新增自定义 grammar。
- **保守排版未改**：`reflowCode` 仍会在 `paren === 0` 的逗号处断行；本轮通过 `es5` 首选候选避免 `build.mjs` 落入保守排版，但真正必须走保守排版的 JS 仍可能较粗糙。
- **代码规模余量**：`src/file_types.rs` 942 行、`tests/integration/plugins/format.mjs` 1473 行，均接近上限；继续扩展时优先拆子模块或 `_` 前缀 helper。
- **MIME/HTTP 策略未并入**：`IMAGE_EXT`、`html_files`、`media_files`、归档检测与 MIME 映射保持独立，避免登记表变成“什么都管”的大表；ENC-02 已改说明文本候选来自登记表。

## 8. 证据

证据目录：[`../evidence/2026-12-27/file-type-registry-content-gate/`](../evidence/2026-12-27/file-type-registry-content-gate/)。

- `README.md`：证据索引与关键验证。
- `acceptance-summary.txt`：最终全量验收摘要。
- `directed-features.txt`：定向 6 个功能场景的断言统计。
- `demo-smoke.txt`：演示服务真实页面冒烟结果。
- 完整全量日志：`.logs/run-all.log`（本地生成，不入库）；`/tmp/run-all-file-types.log` 为本次运行副本。
- 本批只改类型标签/高亮/图标映射与内容门内部结构，不改布局、按钮或交互，不新增截图；以表驱动单元、真实浏览器集成、全量日志与运行输出为证据。
