---
id: PLG-05
fixture: tests/fixtures/plugins/format/PLG-05
unit: tests/unit_plugins.rs::format::plg_05_providers_priority_candidates
integration: tests/integration/plugins/format.mjs
---

# PLG-05 格式化提供者、优先级与候选链

## 行为

每个格式化提供者（`FormatProvider`）有唯一 id、所属 plugin id、标签、扩展名列表、文件名列表、引擎（Prettier 或 System）与优先级。匹配规则：文件 basename 与 `file_names` 之一大小写不敏感相等，**或**扩展名与 `extensions` 之一大小写不敏感相等。

三层优先级固定：系统工具（PATH/配置路径探测）300 > 内置 Prettier 200 > 外部 manifest 100。`format_providers(path)` 返回所有匹配项，按优先级降序、同优先级按注册顺序（内置组合顺序即注册顺序）排序；`format_provider(path)` 取首个。格式化始终允许系统工具，不再有模式过滤：PATH 系统工具、manifest 与 Prettier 候选始终一起参与排序；若 Prettier 被禁用则候选链自然只剩系统工具/manifest。

内置 Prettier 覆盖（均优先级 200，`format-prettier` 插件，core Worker）：`json/webmanifest`→`json`、`json5`→`json5`、`jsonc`→`jsonc`、`js/mjs/cjs/jsx`→`babel`、`ts/tsx/mts/cts`→`typescript`、`css`→`css`、`scss`→`scss`、`less`→`less`、`html/htm/xhtml/xht/shtml`→`html`、`vue`→`vue`、`svelte`→`svelte`、`md/markdown/mdown/mkd/mdtext/mdtxt`→`markdown`、`mdx`→`mdx`、`yaml/yml`→`yaml`、`graphql/gql`→`graphql`、`xml/xsd/xsl/xslt/plist/rss/atom`→`xml`、`ini/cfg/conf` 与文件名 `.editorconfig`/`.npmrc`→`ini`、`properties/env/prop` 与文件名 `.env`/`.env.local`→`dot-properties`。`format-prettier-java` 独立插件覆盖 `java`→`java`，使用 java Worker。`provider_by_id` 按 id 查找（如 `prettier-json`、`system-biome-json`、`plugin-<manifest-id>`；manifest 多 provider 时各自 `plugin-<id>` 与 descriptor `plugin.<id>`）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 内置映射 | 46 个扩展名 + `.env`/`.env.local`/`.editorconfig`/`.npmrc` 文件名 | 每个目标返回对应 provider id、parser、worker；优先级 200；大写扩展与文件名同样匹配；`.env.example`、`Makefile`、shell/DTD/BAT/CMD 不匹配 | 单元 + 集成 |
| 三层优先级 | 假 `biome`/`clang-format` + manifest + Prettier | `.json`：system-biome-json → prettier-json → plugin-jsonfmt；`.java`：system-clang-format → prettier-java → plugin-javafmt；`.xhtml`：prettier-html → plugin-xhtmlfmt；`.md`：system-biome → prettier-markdown | 单元 + 集成 |
| 同优先级 | 注册顺序不同、优先级相同的自定义 provider | 相等优先级保留注册顺序；与 Prettier 同优先级时后注册者排在其后 | 单元 |
| 始终允许系统工具 | 系统工具、manifest 与 Prettier 同时声明匹配 | 三者都在候选链中；无模式开关可过滤 System 引擎，`format_provider` 取优先级最高者 | 单元 |
| 禁用候选 | 关闭 `format-prettier` / `format-prettier-java` / manifest | 候选链移除对应项：`.json5` 落到 manifest，`.java` 落到 clang 或 manifest，`.xhtml` 落到 manifest；全部关闭时为空 | 单元 + 集成 |
| manifest 多扩展 | `extensions=["json","JSON5"]`、`file_names=["SpecialFile"]` | provider 扩展规范化为 `json/json5`；无扩展的 `SpecialFile` 也能匹配；优先级 100；关闭 manifest 后消失 | 单元 |
| `provider_by_id` | 已知/未知 id | 已知返回对应 provider；移除/禁用后返回 `None` | 单元 |
| 候选来源 | System / Prettier / Manifest | `data-format-candidates` 每项含 provider/engine/worker/language/filename；System 与 Manifest 的 engine=`system`、worker=`system`、language=文件扩展名；Prettier 用 parser 与 worker 名 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/plugins/format/PLG-05/README.md`](../../../../tests/fixtures/plugins/format/PLG-05/README.md)（`data.json`、`data.json5`、`clean.ts`、`Sample.java`、`page.xhtml`、`notes.md`、`config.yaml`、`plain.txt`）。
- 单元测试：`tests/unit_plugins.rs::format::plg_05_providers_priority_candidates`（`tests/unit/plugins/format/plg_05_providers_priority_candidates.rs`）：内置映射矩阵、优先级/同优先级顺序、系统工具始终参与、禁用候选、manifest 多扩展、`provider_by_id`。
- 集成测试：`tests/integration/plugins/format.mjs` 的 `PLG-05`：真实二进制 + 受控 PATH + manifest 验证各语言候选链与禁用后的候选变化。
- 实现入口：[`src/plugin.rs`](../../../../src/plugin.rs)（`FormatProvider::matches`、`format_providers`、`format_provider`、`provider_by_id`）、[`src/plugins/format/`](../../../../src/plugins/format)、[`src/plugin/discovery.rs`](../../../../src/plugin/discovery.rs)（系统工具与 manifest provider 生成）。

## 实现入口

- `FormatProvider::matches`：basename / 扩展名大小写不敏感匹配。
- `PluginHost::format_providers` / `format_provider`：优先级 + 注册顺序排序，始终包含 System 与 Prettier 候选。
- `src/plugins/format/core.rs`（`SPECS`）与 `java.rs`、`src/plugins/format/mod.rs`（provider id、parser、worker、priority）。
- `src/plugin/discovery.rs`：`SystemToolProvider`（300）与 `ManifestPlugin`（100）生成。
- `src/server/source.rs::format_attrs`：把候选链写入 `data-format-candidates`。

## 已知边界

- `format-prettier-java` 是独立插件；关闭它不影响 core Prettier，反之亦然。但 `system-clang-format` 也覆盖 `.java`，因此装了 clang-format 时即使关闭 Java Prettier，`.java` 仍可能由 clang-format 提供（优先级 300）。
- 系统工具扩展名是固定白名单；`biome` 覆盖 Markdown/JSON 等，故装了 biome 时，`.md`/`.json` 的首选与候选都会先出现系统 provider。测试用受控 PATH 才得到纯 Prettier 链。
- `manifest` 插件引擎是 System，与系统工具一样始终参与候选；`.xhtml` 会按优先级得到 `prettier-html` → manifest 链。
- 文件匹配只基于 basename 与最后一段扩展名；`app.config.json` 按 `json` 匹配，目录名不参与匹配；`file_names` 仅对 basename 比较。
- `.env`/`.env.local`/`.editorconfig`/`.npmrc` 是精确文件名匹配；`.env.example` 不会命中（除非其扩展名 `example` 被某 provider 声明）。`.editorconfig`/`.npmrc` 的 `ini` parser 与 `properties/env`/`.env`/`.env.local` 的 `dot-properties` parser 由各自 provider 决定。
- 候选链中的 System 候选 `language` 取文件扩展名（如 `json`/`rs`），不是语法 parser id；前端内容保持门据此选择词法家族。Manifest 没有自定义 language 字段。
