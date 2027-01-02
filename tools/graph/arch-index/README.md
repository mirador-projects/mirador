# 架构索引与影响分析工具（arch-index）

`tools/graph/arch-index/` 是 mirador 的本地轻量开发辅助（与 Repowise 互补，**不是架构门禁或验收依据**；架构合格由 `tests/check-architecture.mjs`、严格静态门禁与测试判定），只有两块能力：

1. **确定性功能映射**：功能点 ↔ 规范/夹具/单元/集成四件套，并支持从源文件反查相关功能点。
2. **CSS/HTML 使用表**：`web/src/styles/*.css` 与 `assets/*.css` 的类选择器与 `--*` 自定义属性定义，以及 TS/TSX/HTML/SVG/Rust/测试中的字面使用点。

精确字面检索继续用本机 `rg`。工具**不依赖外部服务、网络、语义 embedding、符号索引、cargo 或第三方 npm 包**；生成物在 `.arch-index/`（`.gitignore` 已忽略 `/.arch-index/`，不入库）。

> 历史已退役并删除：CocoIndex（`ccc` 语义召回）、SCIP/rust-analyzer/scip-typescript 符号图与 refs/rdeps/symbol/health、CBM 安装、preflight/health/setup 脚本。旧 `.cocoindex_code/` 目录可手动清理。

## 文件

| 文件 | 作用 |
|---|---|
| `build.mjs` | 重建 `.arch-index/{features.json,features.jsonl,ARCHITECTURE_INDEX.md}` |
| `query.mjs` | 查询功能映射：`feature` / `source`（`impact` 别名）/ `fixture` / `artifact` / `stats` / `refresh` |
| `css-map.mjs` | 类选择器与 `--*` 变量的定义/使用查询：`files` / `search` / `usages` |
| `selftest.mjs` | 快速自检（重建 + 目标查询 + CSS 示例 + 退役项检查；已接入 `tests/run-all.sh` 与 CI，仍不替代正式门禁） |
| `README.md` | 本说明 |

前置：Node.js 22+、本机 `rg`（ripgrep；`css-map.mjs` 在 `rg` 缺失时回退到 JS 字面扫描，`files`/`usages`/`search` 的输出都会明确提示已回退；`usages` 的 JSON 输出 `matcher` 为 `fallback`）。

## 功能映射（确定性）

数据来源与 `tests/check-feature-map.mjs` 同源：

- `tests/feature-taxonomy.json`：唯一功能树（当前 13 大类 / 22 小类 / 97 功能点）。
- 规范 frontmatter：`docs/features/<category>/<subcategory>/<ID>.md` 的 `id`/`fixture`/`unit`/`integration`。
- 集成模块导出的 `features`：`tests/integration/<category>/<subcategory>.mjs`。
- 夹具布局：`tests/support/layout.mjs`（`README.md` + `root/`）。
- 规范正文源码路径提及（`feature_mentions`）：支持 `src/...`、`web/src/...` 以及 `../../../../src/...` 相对链接，是提示性线索。

`build.mjs` 只做轻量一致性告警（规范/frontmatter/夹具/单元/集成是否与 taxonomy 对齐）；权威门禁仍是 `node tests/check-feature-map.mjs`。

```bash
node tools/graph/arch-index/build.mjs                            # 重建功能映射（taxonomy/规范/夹具/单元/集成变化后）
node tools/graph/arch-index/query.mjs feature BRW-10             # 功能点 → 四件套 + 规范提及的源文件
node tools/graph/arch-index/query.mjs source src/http/search/mod.rs # 源文件 → 相关功能点与四件套（impact 为别名）
node tools/graph/arch-index/query.mjs impact web/src/global-search/index.ts
node tools/graph/arch-index/query.mjs fixture tests/fixtures/browse/search/BRW-10
node tools/graph/arch-index/query.mjs stats                      # 计数与告警
node tools/graph/arch-index/query.mjs refresh                    # 重建后返回
```

`query.mjs` 支持 `--json` 与 `--limit N`。当前基线验证：

- `source src/http/search/mod.rs` → 列出 **BRW-10 / BRW-11 / BRW-12** 及各自规范/夹具/单元/集成。
- `source web/src/global-search/index.ts` → 列出 **BRW-04 / BRW-10 / BRW-11 / BRW-12**。
- `feature BRW-10` → 分类、规范行数、夹具文件数、单元 `mod`、集成路径、5 项产物 `OK/MISS`、规范提及的源文件/路径。

### `source` 查不到时：先找上一层入口

`source` 只按规范正文提及与四件套产物路径匹配；模块拆分后的子模块可能查不到（退出 2）。此时先用 Repowise `get_context`（CLI 等价：`repowise context <path>`）看该文件的 callers，找上一层调用它的入口文件或入口集成测试，再对入口反查。验证命令（仓库根执行，结果见行内注释）：

```bash
repowise context web/src/islands/source-highlight.ts                        # callers: source.ts / source-softwrap.ts
node tools/graph/arch-index/query.mjs source web/src/islands/source-highlight.ts     # 查不到（退出 2）
node tools/graph/arch-index/query.mjs source web/src/islands/source.ts               # PLG-06/PLG-09、SRC-02/03/04、UI-07
node tools/graph/arch-index/query.mjs source tests/integration/source/view.mjs       # SRC-01..04
```

入口文件取 callers 中实际使用该模块的页面/交互入口（上例为 `source.ts`）；入口集成测试即该功能大类在 `tests/integration/<category>/<subcategory>.mjs` 的场景入口。

### 刷新时机

| 改动 | 命令 |
|---|---|
| 生产/工具代码、文档/测试文本 | 无需刷新；用 `rg`、`css-map.mjs`、`query.mjs source` |
| 功能树、规范 frontmatter、夹具布局、单元/集成模块导出 | `node tools/graph/arch-index/build.mjs` |
| 只查询 | 只读命令，不修改文件 |

生成物：`.arch-index/features.json`（完整索引与警告）、`.arch-index/features.jsonl`（每行一个功能点，适合 `rg`）、`.arch-index/ARCHITECTURE_INDEX.md`（短入口）。每次 `build.mjs` 覆盖并需被 gitignore。

每次完成需求后的图谱索引更新口径见 [`AGENTS.md`](../../../AGENTS.md)「图谱索引更新」：本索引只在上表映射输入变化时重建；普通文档/代码改动不涉及本索引（Repowise 会索引文档 section，需按该节更新；其覆盖缺口见 [`repowise/README.md`](../repowise/README.md)）。

### 功能映射边界

- 规范正文提及只做路径正则，属于提示性线索：代码中未写进规范的依赖、动态注册、宏展开都看不到，不保证完备。
- 不解析符号、引用、调用图或文件依赖边。`source` 的语义是「哪些功能点提到了该路径 / 拥有该路径作为产物」，不是编译器级影响面。
- 规范链接识别仓库根相对路径与带 `../` 前缀的相对链接；通配符（如 `web/src/styles/*.css`）按字面保留，不展开匹配。
- 不替代 `node tests/check-feature-map.mjs`、源码契约检查与 `tests/run-all.sh`。

## CSS/HTML 使用表（css-map.mjs）

- **定义（18 个样式表，16 vs 18 的口径）**：解析 `web/src/styles/*.css`（当前 16 个）与 `assets/*.css`（`highlight.css`、`markdown.css` 2 个），共 **18 个样式表**的类选择器（含多行、`@media`/`@supports` 内部、`:is()`/`:not()` 中的 `.class`）与 `--*` 自定义属性声明（含 `@property`），排除注释与字符串；同时收集样式表内 `var(--x)` 引用。`tests/check-css-baseline.mjs` 同样扫描 `web/src/styles` + `assets` 这 18 个文件；旧文档说“16 个 CSS 类选择器”有误，16 是 `web/src/styles` 的文件数，类选择器数量以 `files` 输出为准。
- **使用**：用本机 `rg`（缺失时回退 JS 字面扫描）扫描 `web/src/**/*.{ts,tsx,html}`、`src/**/*.rs`、`assets/**/*.svg` 与 `tests/**/*.{mjs,js,html,xhtml,rs,json}` 中的字面使用点（词边界 + 排除注释）；CSS 变量额外合并样式表内 `var()` 引用。`assets/**/*.svg`（文件图标自带 `file-type-icon-*` 类）与 `tests/**`（集成/单元断言与渲染输出里的类名，如 `contains-task-list`）用于避免“只在测试或图标资源中使用”的类被误报为未使用；`tests/fixtures` 中的 `.md`/`.txt`/`.css` 夹具内容不当作源码使用点。类名/变量名在字符串字面量中的出现算使用（如 `el('a', 'gs-item gs-flat-row')`、`getPropertyValue('--gs-flat-row-h')`）。
- 类名参数可带前导点（`.gs-flat-row`）；变量以 `--` 开头（`--gs-flat-row-h`）。类匹配只取选择器前导里的 `.ident`，**不会把 `--*` 变量误当 class**。

```bash
node tools/graph/arch-index/css-map.mjs files                    # 18 个样式表计数、扫描范围、动态拼接边界线索
node tools/graph/arch-index/css-map.mjs search gs-flat           # 按关键词找类与 --* 变量定义
node tools/graph/arch-index/css-map.mjs usages gs-flat-row       # 定义（file:line）+ 使用（file:line + 行片段）
node tools/graph/arch-index/css-map.mjs usages --gs-flat-row-h   # --* 变量：定义 + CSS var() + 源码字面使用
node tools/graph/arch-index/css-map.mjs usages .gs-flat-row --json
```

当前基线真实示例：

- `usages gs-flat-row`：定义 `web/src/styles/search.css`（`.gs-flat-row {` 等 9 处），源码使用 `web/src/global-search/view.ts:553`（`el('a', 'gs-item gs-flat-row')`）；`usages` 同时列出测试里的字面引用（如 `tests/check-source-contracts.mjs`、`tests/integration/browse/_search-10-*.mjs`），便于区分源码使用与测试断言。
- `usages --gs-flat-row-h`：定义 `web/src/styles/search.css:219`（44px）与 `:330`（≤600px 48px），使用 `web/src/styles/search.css:261/:275`（`var(--gs-flat-row-h)`）与 `web/src/global-search/view.ts:462`（`getPropertyValue('--gs-flat-row-h')`）；`view.ts` 中提及该变量的注释行（89、113）不计入。
- `files` 列出全部 18 个样式表与各自类/变量定义、CSS `var()` 引用计数、扫描文件数与动态拼接线索。

### CSS 表边界（必读）

- **字面匹配边界**：动态拼接的 class/变量无法由字面匹配覆盖，包括模板字符串插值、``el('div', `...${}`)`` 这类 `el()` 模板/变量参数、变量传入 `className`/`classList`、Rust 格式化 `class="...{x}"`、运行时 `getPropertyValue`/`setProperty` 变量名、CSS `--${...}`。`files` 输出「动态拼接边界线索」（如 `view.ts` 的 ``el('div', `gs-state gs-state-${...}`)``、`media-kind-${kind}`、`toc-h${level}`、`chrome.states.*`），`usages` 也会打印边界提示；无 `rg` 时同一组模式用 JS 回退扫描，结果等价。
- 短/通用类名（如 `icon`、`action`）会字面命中同名标识符或其他文本上下文，需人工判断。
- CSS 定义只来自 `web/src/styles/` 与 `assets/` 的 `.css`：不解析 Rust/TS 内联 `<style>` 或 HTML 内联样式；CSS 内 `:not(.x)` 等选择器引用也计为定义；TS/HTML/Rust 的 `style="--x: ..."` 字符串按字面使用计入变量。
- 注释排除：TS/TSX 的 `//`/`/* */`（含模板字符串中的代码）、Rust 的 `//`/嵌套 `/* */`/字符串/原始字符串/字符、HTML `<!-- -->`、CSS 注释与字符串。限制：TS 正则字面量内含 `//` 的极罕见写法未专门识别。
- 默认最多显示 80 条（`--limit N` 或 `--all` 调整；`--json` 输出全部）。
- **无批量 unused/undefined 报告**：本工具不提供“一次列出全部未使用类/未定义类”的批量命令（批量最容易把动态拼接、测试引用和第三方/内联样式误报成死代码，因此不提供）。请按类名/变量逐个 `usages <name>` 并核对动态线索与测试；需要盘点时可用 `files` 的计数结合 `search` 与 `rg`。
- 不替代 `tests/check-css-baseline.mjs` 等门禁。

## 推荐开发循环（轻量、无强制预检）

1. 功能点：`node tools/graph/arch-index/query.mjs feature <ID>` 拿四件套与规范提及源文件。
2. 找落点：本机 `rg` 精确字面盘点；已知文件用 `node tools/graph/arch-index/query.mjs source <path>` 反查相关功能点与四件套，查不到时按上文先对上一层入口文件/入口集成反查。
3. 样式/HTML：`css-map.mjs usages <类|--变量>` 看定义与使用点，`search` 找相关类/变量；动态拼接用 `rg` 与测试/浏览器核对。
4. 只读候选文件，对照规范/测试；不靠工具猜结论。
5. 改完：功能树/frontmatter/夹具/集成变化后 `node tools/graph/arch-index/build.mjs`；跑局部验证与相关门禁。
6. 自检：`node tools/graph/arch-index/selftest.mjs`（快速；不替代门禁）。

自检已接入 `tests/run-all.sh` 与 CI 的 `test` job（Ubuntu + Windows）；本地可直接运行：

```bash
node tools/graph/arch-index/selftest.mjs
```

常用字面检索：

```bash
rg -n "字面量" src web/src tests docs
rg -n "字面量" src -g '*.rs'
rg -l "类名" web/src src -g '!*.css'
```

`rg` 未安装时用 `grep -rn`。不再有强制预检或 `.logs/workflow-usage.log` 记录。

## 给 AGENTS.md 的简短命令清单

```bash
node tools/graph/arch-index/build.mjs                      # 重建功能映射（taxonomy/规范/夹具/集成变化后）
node tools/graph/arch-index/query.mjs feature BRW-10       # 功能点 → 四件套 + 规范提及源文件
node tools/graph/arch-index/query.mjs source src/http/search/mod.rs   # 源文件 → 相关功能点与四件套（impact 别名）
node tools/graph/arch-index/css-map.mjs files|search <词>|usages <类名|--变量>   # CSS 类/变量定义与使用点
rg -n "<字面量>" src web/src tests docs              # 精确字面检索
node tools/graph/arch-index/selftest.mjs                   # 快速自检
```

不再有 `preflight.mjs`、`setup.sh`、`health.mjs`、`ccc`、SCIP、CBM；索引流程不再强制预检或写 `.logs/workflow-usage.log`。

## 与仓库规则的关系

- 遵循 `AGENTS.md`：功能变化仍更新四件套并运行相应门禁；本工具不替代 `node tests/check-feature-map.mjs`、`tests/run-all.sh`、源码契约与 CSS/JS 基线检查。
- 健康分与风险用 Repowise：`get_health` 固定 `scope: "production"`（CLI `repowise health --scope production`）并跳过薄门面文件，见 [`tools/graph/repowise/README.md`](../repowise/README.md)。
- 工具只做本地只读查询与 `.arch-index/` 生成，不改产品代码、规范或测试。
- `.arch-index/` 由 `.gitignore` 的 `/.arch-index/` 忽略；旧 `/.cocoindex_code/` 条目已随退役移除。
