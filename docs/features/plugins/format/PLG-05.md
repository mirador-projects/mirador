---
id: PLG-05
fixture: tests/fixtures/plugins/format/PLG-05
unit: tests/unit_plugins.rs::format::plg_05_providers_priority_candidates
integration: tests/integration/plugins/format.mjs
---

# PLG-05 格式化提供者、优先级与候选链

## 行为

每个格式化提供者（`FormatProvider`）有唯一 id、所属 plugin id、标签、扩展名列表、文件名列表、引擎（Prettier 或 System）与优先级。匹配规则：文件 basename 与 `file_names` 之一大小写不敏感相等，**或**扩展名与 `extensions` 之一大小写不敏感相等。

候选链分两层：**外部提供者优先，内置 Prettier 兜底**。外部提供者使用 System 引擎，包括 PATH/配置路径探测的系统工具（优先级 300）与外部 manifest（优先级 100）；内置 Prettier 使用 Prettier 引擎，优先级 200。`format_providers(path)` 返回所有匹配项，先排全部外部提供者，再排全部内置 Prettier；每一层内按优先级降序、同优先级按注册顺序（内置组合顺序即注册顺序）排序；`format_provider(path)` 取首个。层优先于数值优先级：外部 manifest（100）也排在内置 Prettier（200）之前，系统工具（300）排在外部 manifest（100）之前。格式化始终允许系统工具与 manifest，不再有模式过滤；若 Prettier 被禁用则候选链只剩外部工具/manifest，若外部与内置都缺失/禁用则该文件没有候选、页面不显示格式化按钮。

典型候选链（受控 PATH + manifest + 内置 Prettier）：

- `.json`（有系统 biome 与 json manifest）：`system-biome-json` → `plugin-jsonfmt` → `prettier-json`。
- `.json5`（无系统工具，有 json manifest）：`plugin-jsonfmt` → `prettier-json5`。
- `.java`（有 clang-format、java manifest 与 Java Prettier）：`system-clang-format` → `plugin-javafmt` → `prettier-java`。
- `.xhtml`（有 xhtml manifest 与内置 HTML Prettier）：`plugin-xhtmlfmt` → `prettier-html`。
- `.md`（有系统 biome、markdownfmt manifest 与内置 Markdown Prettier）：`system-biome` → `plugin-markdownfmt` → `prettier-markdown`。
- 没有外部提供者时只剩内置 `prettier-*`；关闭 `format-prettier`/`format-prettier-java` 后只剩外部工具/manifest。

内置 Prettier 覆盖（`format-prettier` 插件，core Worker，优先级 200）：`json/webmanifest`→`json`、`json5`→`json5`、`jsonc`→`jsonc`、`js/mjs/cjs/jsx`→`babel`、`ts/tsx/mts/cts`→`typescript`、`css`→`css`、`scss`→`scss`、`less`→`less`、`html/htm/xhtml/xht/shtml`→`html`、`vue`→`vue`、`svelte`→`svelte`、`md/markdown/mdown/mkd/mdtext/mdtxt`→`markdown`、`mdx`→`mdx`、`yaml/yml`→`yaml`、`graphql/gql`→`graphql`、`xml/xsd/xsl/xslt/plist/rss/atom`→`xml`、`ini/cfg/conf` 与文件名 `.editorconfig`/`.npmrc`→`ini`、`properties/env/prop` 与文件名 `.env`/`.env.local`→`dot-properties`。`format-prettier-java` 独立插件覆盖 `java`→`java`，使用 java Worker。内置实现覆盖 JSON/JSON5/JSONC/webmanifest、JS/TS/JSX/TSX、CSS/SCSS/Less、HTML 家族/Vue/Svelte、Markdown/MDX、YAML、GraphQL、XML 家族、INI/.editorconfig/.npmrc、properties/.env、Java。

没有内置实现、只能由外部工具或外部 manifest 提供的格式：Rust/Go/Python/C/C++/C#/Proto/Shell/Fish/Lua/TOML。这些扩展名有外部工具（如 `rustfmt`/`gofmt`/`ruff`/`clang-format`/`shfmt`/`fish_indent`/`stylua`/`tombi`）或外部 manifest 时，候选链只有外部项并显示格式化按钮；没有外部提供者时不显示按钮，也不显示「缺少格式化器」提示。

`provider_by_id` 按 id 查找（如 `prettier-json`、`system-biome-json`、`plugin-<manifest-id>`；manifest 多 provider 时各自 `plugin-<id>` 与 descriptor `plugin.<id>`）。系统工具的扩展名白名单：`biome` 覆盖 `js/mjs/cjs/jsx/ts/tsx/css/scss/md/markdown/yaml/yml/graphql/gql`，`biome-json` 复用 `biome` 命令覆盖 `json/jsonc`，`rustfmt` `rs`，`gofmt` `go`，`ruff` `py`，`clang-format` `c/h/cc/cpp/cxx/hpp/hh/java/cs/proto`，`shfmt` `sh/bash`，`fish_indent` `fish`，`stylua` `lua`，`tombi` `toml`。

**语言家族（family）**是 Prettier 选项候选、Worker 与「哪些格式有哪些实现」映射的单一键，来自共享契约 [`web/src/contracts/format-families.json`](../../../../web/src/contracts/format-families.json)（22 个家族：`clike`、`java`、`json`、`json5`、`jsonc`、`css`、`scss`、`less`、`html`、`xml`、`yaml`、`properties`、`ini`、`markdown`、`graphql`、`shell`、`rust`、`go`、`python`、`c-family`、`lua`、`toml`；无 `generic`，不再有缩进敏感名单，也不做内容校验）。服务端按候选的 Prettier parser 或文件扩展名/basename 查表（`src/core/format_family.rs`），把 `family` 写入候选 JSON；首 provider 同步输出 `data-format-family`。映射示例：`rs→rust`、`go→go`、`py→python`、`c/h/cc/cpp/cxx/hpp/hh/cs/proto→c-family`、`lua→lua`、`toml→toml`、`sh/bash/zsh/fish/ksh→shell`、`xhtml/xht/shtml/vue/svelte→html`、`md*/mdx→markdown`、`json/webmanifest→json`；manifest 扩展名走同一映射。**未知或缺失家族的候选被过滤**：无法判定家族的 provider 不出现在候选 JSON 与入口里（无 provider、无 `data-format-family`、无格式化按钮）；没有可用候选时页面保持静默。前端（`web/src/islands/source/format-candidates.ts`）只校验并使用服务端给出的 `family`，不再按 parser/扩展名推断，也不使用 fallback 家族。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 内置映射 | 47 个扩展名 + `.env`/`.env.local`/`.editorconfig`/`.npmrc` 文件名 | 每个目标返回对应 provider id、parser、worker；优先级 200；大写扩展与文件名同样匹配；Rust/Go/Python/C/C++/C#/Proto/Shell/Fish/Lua/TOML 及 `.env.example`、`Makefile`、DTD/BAT/CMD 不匹配内置 provider | 单元 + 集成 |
| 外部优先候选链 | 假 `biome`/`clang-format` + json/javafmt/xhtmlfmt/markdownfmt manifest + Prettier | `.json`：system-biome-json → plugin-jsonfmt → prettier-json；`.json5`：plugin-jsonfmt → prettier-json5；`.java`：system-clang-format → plugin-javafmt → prettier-java；`.xhtml`：plugin-xhtmlfmt → prettier-html；`.md`：system-biome → plugin-markdownfmt → prettier-markdown | 单元 + 集成 |
| 无外部提供者 | 空 PATH、无 manifest、默认内置 Prettier | `.json`/`.json5`/`.java`/`.xhtml`/`.md` 候选链只有 `prettier-json`/`prettier-json5`/`prettier-java`/`prettier-html`/`prettier-markdown` | 单元 + 集成 |
| 同优先级与分层 | 优先级相同的自定义外部 provider（系统工具与 manifest）与内置 Prettier | 外部层始终排在内置层之前，即使数值 priority 相同（外部 200 仍在内置 200 之前）；同层按优先级降序；同层同优先级保留注册顺序；系统工具（300）先于 manifest（100） | 单元 |
| 始终允许系统工具 | 系统工具、manifest 与 Prettier 同时声明匹配 | 三者都在候选链中；无模式开关可过滤 System 引擎，`format_provider` 取外部层优先级最高者 | 单元 |
| 禁用候选 | 关闭 `format-prettier` / `format-prettier-java` / manifest | 候选链移除对应项：`.json` 留 system-biome-json → plugin-jsonfmt，`.json5` 留 plugin-jsonfmt，`.java` 留 system-clang-format → plugin-javafmt，`.xhtml` 留 plugin-xhtmlfmt，`.md` 留 system-biome → plugin-markdownfmt；同时禁用 manifest 与 Prettier 后对应文件无 provider/候选/按钮（有系统工具的 `.json` 仍保留 system-biome-json） | 单元 + 集成 |
| manifest 多扩展 | `extensions=["json","JSON5"]`、`file_names=["SpecialFile"]` | provider 扩展规范化为 `json/json5`；无扩展的 `SpecialFile` 也能匹配；优先级 100；关闭 manifest 后消失；manifest 排在 `prettier-json`/`prettier-json5` 之前 | 单元 |
| `provider_by_id` | 已知/未知 id | 已知返回对应 provider；移除/禁用后返回 `None` | 单元 |
| 候选来源与字段 | System / Prettier / Manifest | `data-format-candidates` 每项含 `{provider, engine, worker, language, family, filename}`；System 与 Manifest 的 engine=`system`、worker=`system`、language=文件扩展名，family 由扩展名映射；Prettier 用 parser、worker 名与 parser→family 映射；首 provider 同步输出 `data-format-family` | 单元 + 集成 |
| 家族映射 | `data.json`/`data.json5`/`Sample.java`/`page.xhtml`/`notes.md` 及 manifest 候选 | 页首 `data-format-family` 与每个候选 family 均为映射值：`json`/`json5`/`java`/`html`/`markdown`；`.xhtml` manifest 候选也是 `html`，`.json5` manifest 候选也是 `json5` | 集成 |
| 未知家族过滤 | 只声明未知扩展名（如 `bat`）的 manifest + `script.bat` | 即使 provider 文件匹配，也不输出 provider、`data-format-family`、候选或格式化按钮；页面不显示「缺少格式化器」提示 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/plugins/format/PLG-05/README.md`](../../../../tests/fixtures/plugins/format/PLG-05/README.md)（`data.json`、`data.json5`、`Sample.java`、`page.xhtml`、`notes.md`、`plain.txt`；未知家族 manifest 与 `script.bat` 在集成场景临时目录生成）。
- 单元测试：`tests/unit_plugins.rs::format::plg_05_providers_priority_candidates`（`tests/unit/plugins/format/plg_05_providers_priority_candidates.rs`）：内置映射与支持矩阵、外部优先/同优先级顺序、系统工具始终参与、禁用候选、manifest 多扩展、`provider_by_id`。
- 集成测试：`tests/integration/plugins/format.mjs` 的 `PLG-05`：真实二进制 + 受控 PATH + manifest 验证各语言外部优先候选链、候选 `family`、`data-format-family`、无外部时仅 Prettier、未知家族过滤与禁用后的候选变化。
- 实现入口：[`src/domain/plugin/types.rs`](../../../../src/domain/plugin/types.rs)（`FormatProvider::matches`、`FormatProvider`/`FormatEngine`）、[`src/domain/plugin/host.rs`](../../../../src/domain/plugin/host.rs)（`format_providers`、`format_provider`、`provider_by_id`）、[`src/domain/plugins/format/`](../../../../src/domain/plugins/format)、[`src/composition/plugins.rs`](../../../../src/composition/plugins.rs)（内置 + 系统工具 + manifest 组合顺序）、[`src/domain/plugin/discovery.rs`](../../../../src/domain/plugin/discovery.rs)（系统工具与 manifest provider 生成）、[`src/core/format_family.rs`](../../../../src/core/format_family.rs)（22 家族映射）。

## 实现入口

- `FormatProvider::matches`：basename / 扩展名大小写不敏感匹配。
- `PluginHost::format_providers` / `format_provider`：外部（System）层在内置（Prettier）层之前，层内按优先级降序与注册顺序排序。
- `src/domain/plugins/format/core.rs`（`SPECS`）与 `java.rs`、`src/domain/plugins/format/mod.rs`（provider id、parser、worker、priority 200）。
- `src/domain/plugin/discovery.rs`：`SystemToolProvider`（300）与 `ManifestPlugin`（100）生成。
- `src/composition/plugins.rs`：`builtin_plugins()` 在前、系统工具按 `SYSTEM_TOOLS` 分组、manifest 在后，注册顺序由 `compose` 保留。
- `src/core/format_family.rs`：共享契约的 parser/扩展名/basename→family 映射与未知拒绝。
- `src/http/source.rs::format_attrs`：把候选链与每个候选的 `family` 写入 `data-format-candidates`，并为可判定家族的首 provider 输出 `data-format-family`。

## 行为边界

- `format-prettier-java` 是独立插件；关闭它不影响 core Prettier，反之亦然。但 `system-clang-format` 也覆盖 `.java`，因此装了 clang-format 时即使关闭 Java Prettier，`.java` 仍由 clang-format 优先提供。
- 系统工具扩展名是固定白名单；`biome` 覆盖 Markdown/JSON 等，故装了 biome 时，`.md`/`.json` 的首选与候选都会先出现系统 provider。测试用受控 PATH 才得到纯 Prettier 链。
- `manifest` 插件引擎是 System，与系统工具同属外部层，因此始终排在内置 Prettier 之前；`.xhtml` 链为 `plugin-xhtmlfmt` → `prettier-html`。
- 文件匹配只基于 basename 与最后一段扩展名；`app.config.json` 按 `json` 匹配，目录名不参与匹配；`file_names` 仅对 basename 比较。
- `.env`/`.env.local`/`.editorconfig`/`.npmrc` 是精确文件名匹配；`.env.example` 不会命中（除非其扩展名 `example` 被某 provider 声明）。`.editorconfig`/`.npmrc` 的 `ini` parser 与 `properties/env`/`.env`/`.env.local` 的 `dot-properties` parser 由各自 provider 决定。
- 候选链中的 System/Manifest 候选 `language` 仍取文件扩展名（如 `json`/`rs`），`family` 由扩展名/文件名映射（如 `rust`/`c-family`）；前端不按扩展名推断家族。未知家族（含无扩展名 manifest 且 basename 无专门映射）的 provider 不会暴露；条目不会被静默当作 generic 语言处理。
- 任意扩展名的 manifest 是否出现在候选链中取决于扩展名能否映射到 22 家族之一；`file_names` 仅 `.env`、`.env.local`、`.editorconfig`、`.npmrc` 等已知 basename 有专门映射，其余未知 basename 不暴露。
- 外部优先与数值优先级相互独立：实现中系统工具优先级 300、内置 Prettier 200、manifest 100，但排序先看「外部 / 内置」层，再看层内优先级；不要按 300 > 200 > 100 的单一降序推断跨层顺序。
- 支持矩阵是行为边界：Rust/Go/Python/C/C++/C#/Proto/Shell/Fish/Lua/TOML 没有内置 Prettier 实现；没有外部工具或 manifest 时不显示格式化按钮。
