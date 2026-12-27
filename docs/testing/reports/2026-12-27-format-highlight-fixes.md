# 2026-12-27 构建脚本格式化与特殊文件名高亮修复

> 后续架构批次见 [`2026-12-27-file-type-registry-content-gate.md`](2026-12-27-file-type-registry-content-gate.md)：JS/TS 尾逗号特判已升级为共享分析与显式等价规则表，标签/高亮/图标/文本判定已统一到 `src/file_types.rs`；当前总数以该报告为准。

## 1. 问题与复现

用户报告四个具体问题：

1. `web/build.mjs` 点击“格式化”后的结果异常；
2. `.gitignore` 没有语法高亮；
3. `.gitmodules` 没有语法高亮；
4. `Cargo.lock` 没有语法高亮。

### 1.1 `web/build.mjs` 格式化

在当前页面真实浏览器里打开 `http://127.0.0.1:8000/web/build.mjs`（源码页，`data-page="source"`、`language-javascript hljs`、`data-format-provider="prettier-babel"`），点击 `#format-toggle` 后得到 **144 行**保守排版结果：

```js
import { build,
transform } from 'esbuild';
```

这不是 Prettier 输出。用真实 `web/src/format` 纯函数与 Prettier 复现：

- `detectJsStyle(build.mjs)` 推断 `trailingComma: 'all'`；
- Prettier 的 `trailingComma: 'all' | 'es5' | 'none'` 三个候选都能正常解析，但 `preservesContent(build.mjs, candidate, 'babel')` 全为 `false`；
- 首个差异只在 `plugins: [{...}],`：源文件在对象内部有尾逗号，但数组最后一个元素/部分函数调用没有，属于**混用尾逗号风格**；任何单一 `trailingComma` 选项都会添加或删除某个尾逗号；
- 内容保持门把所有候选判为“改写内容” → Worker/控制器走 `conservativeFormat` → `reflowCode` 在 JS 的每个逗号处断行（包括 import 列表），得到 144 行的粗糙结果。
- 验证：把两侧 canonical 内容中紧邻 `}`/`]`/`)` 的逗号去掉后完全相等，说明差异仅为语义中性的尾逗号。

### 1.2 三个文件没有高亮

请求 `/.gitignore`、`/.gitmodules`、`/Cargo.lock` 都进入源码页，但 `src/server/source.rs` 的 `source_language_label` 没有文件名匹配，`highlight_language` 只匹配 `Dockerfile`/`Makefile` 和扩展名：

- `.gitignore` / `.gitmodules` 在 `Path::extension()` 下无扩展名；
- `Cargo.lock` 扩展名为 `lock`，不在映射表中；
- 结果标签为「文本」、`<code>` 无 `language-*`，`source` 岛不会对无语言类元素做 hljs 高亮。

## 2. 修改过程记录

按实际排查与改动顺序记录：

1. **复现**：用 curl 以浏览器 `Accept` 抓取 `web/build.mjs` 完整源码页，确认存在 Prettier Babel 候选；用真实 headless Chrome 点击格式化，记录输出 144 行、import 被拆行，无失败弹窗（说明走了保守排版而非报错）。
2. **根因定位**：在 Node 中用 `esbuild` 打包真实 `web/src/format/content.ts`，对比 `detectJsStyle`、Prettier 三个 `trailingComma` 候选与 `preservesContent`；三个候选均被拒；比较 `canonicalContent` 定位到唯一差异是 `plugins` 数组对象后的尾逗号；去掉闭合符前逗号后两侧相等。
3. **修复内容门**：在 `web/src/format/content.ts` 的 `canonicalContent` 中，仅对 `clike`（JS/TS/JSX/TSX）跳过紧邻 `}`/`]`/`)` 的尾逗号（`isJsTrailingComma`）；保留对非尾逗号、JSON 尾逗号及其他家族的原严格行为。同步更新 `content.ts` 顶部与 `worker-core.ts` 的说明。
4. **更新格式化测试**：
   - PLG-09 纯函数矩阵：`babel` 尾逗号增加与 `typescript` 尾逗号通过；新增非尾逗号 `[1, , 2]` 仍拒绝；JSON 尾逗号仍拒绝；
   - 浏览器假格式化器：`mut/comma.js` 从“被拒”改为“直接交付尾逗号输出”，其余 6 类 JS 变异仍被拒并走保守；
   - 浏览器回归：测试开始时把仓库真实 `web/build.mjs` 写入临时 root，在无系统工具的 Prettier 环境点击格式化，断言首行 import 保持单行、`plugins` 数组按 Prettier 展开、无失败弹窗；
   - 更新 PLG-09 规范、夹具 README、PLG-06 中内容门说明与单元夹具一致性测试命名。
5. **补高亮映射**：在 `src/server/source.rs` 增加文件名级映射：`.gitignore` → 标签 `Git Ignore` + `properties` 高亮；`.gitmodules` → `Git Config` + `ini`；`Cargo.lock` → `TOML` + `ini`。说明：highlight.js 当前全量 bundle 没有专用 gitignore 语法，借用 `properties` 让注释与模式行可见；`.toml` 既有的 `ini` 映射保持不变。
6. **夹具与测试**：SRC-01 夹具新增 `.gitignore`、`.gitmodules`、`Cargo.lock` 小样例；单元与集成语言映射表各加 3 组（标签 + `language-*`）；更新 SRC-01 规范与夹具 README。
7. **验证与记录**：`cargo test --test unit_source src_01`、`cargo test --test unit_plugins plg_09`、`node tests/run-feature.mjs SRC-01 PLG-09 --jobs 1`；跑全量 `bash tests/run-all.sh`；写本报告、证据、CHANGELOG、功能目录与基线计数。

## 3. 改动与测试映射

| 变更 | 主要文件 | 对应测试/契约 |
|---|---|---|
| JS/TS 尾逗号按排版差异处理 | [`web/src/format/content.ts`](../../../web/src/format/content.ts)（`canonicalContent`、`isJsTrailingComma`）；[`web/src/format/worker-core.ts`](../../../web/src/format/worker-core.ts) 注释 | PLG-09 纯函数矩阵（babel/typescript 尾逗号通过；非尾逗号/JSON 尾逗号拒绝） |
| 假格式化器尾逗号场景 | [`tests/integration/plugins/format.mjs`](../../../tests/integration/plugins/format.mjs)、PLG-09 夹具 `mut/comma.js` | 浏览器：`comma.js` 直接交付尾逗号输出，其余 6 类仍走保守 |
| build.mjs 混用尾逗号回归 | 集成场景把真实 `web/build.mjs` 写入临时 root | 浏览器：Prettier 输出（单行 import、展开的 plugins 数组），无失败弹窗 |
| 特殊文件名高亮 | [`src/server/source.rs`](../../../src/server/source.rs)（`source_language_label`、`highlight_language`） | SRC-01 单元 + 集成各 3 组标签/语言类断言 |
| 夹具与文档 | SRC-01 夹具新增 3 个文件；[`SRC-01.md`](../../../docs/features/source/view/SRC-01.md)、[`PLG-09.md`](../../../docs/features/plugins/format/PLG-09.md)、[`PLG-06.md`](../../../docs/features/plugins/format/PLG-06.md)、两份夹具 README | `check-feature-map`（PLG-09 分支 +1）、`check-doc-links` |

### 3.1 行为边界

- JS/TS 仅忽略**紧邻** `}`/`]`/`)` 的尾逗号（中间只允许空白）；尾逗号后跟注释再闭合、非尾逗号、以及 JSON/Java/CSS 等其他家族仍按原规则拒绝。
- `build.mjs` 文件本身未改写；修复的是格式化器对混用尾逗号风格的处理。
- `.gitignore` 使用 `properties` 语法别名（无专用 gitignore 语法）；`.gitmodules`/`Cargo.lock` 使用 `ini`；标签分别为 `Git Ignore`/`Git Config`/`TOML`。
- 上述三个文件的目录图标仍走未知类型回退（本轮未改 `file_icons.rs`）。

## 4. 环境

- macOS 27.2.1（aarch64）、`rustc 1.101.0`、`node v22.22.3`、Google Chrome 159.0.8154.113（headless，真实二进制 `target/release/mirador`）。

## 5. 命令与结果

### 局部验证

- `npm --prefix web run typecheck`：通过。
- `cargo build --release --locked`：通过。
- `cargo test --locked --test unit_source src_01`、`cargo test --locked --test unit_plugins plg_09`：通过。
- `node tests/run-feature.mjs SRC-01 PLG-09 --jobs 1`：**2 features / 260 assertions / 0 failed**（SRC-01 108、PLG-09 152）。
- `node tests/check-source-contracts.mjs`：通过，**423** 项（未新增契约；行为由纯函数/浏览器覆盖）。
- `node tests/check-feature-map.mjs`：通过，**88 features / 1378 分支行 / 88 场景**（PLG-09 因尾逗号场景新增 1 行）。
- `node tests/check-code-standards.mjs`：通过，生产 **140** 文件 / 测试 **255** 文件 / 生产函数 **1931**，超限 0。
- `node tests/check-doc-links.mjs`：通过，**1589** 项。

### 全量验收

`bash tests/run-all.sh` → **ALL LOCAL CHECKS PASSED**：

- Rust **523 passed / 1 ignored / 0 failed**
- 功能集成 **88 features / 8570 assertions / 0 failed**
- 功能追踪 **1378** 分支行、88 集成场景
- 源码契约 **423** 项；文档链接 **1589** 项
- 代码规模 生产 **140** 文件 / 测试 **255** 文件 / 生产函数 **1931**，超限 0
- CSS/JS 基线、cargo audit/deny、release 构建、baseline-probe、源码性能、产物冒烟全部通过

### 失败与修复记录

- 首轮最终全量在 `cargo test --test unit_source` 失败：`src_01` 的 `text_source_page_has_head_escaped_lines_and_language_classes` 请求 `/.gitignore` 返回 404。原因是该单元用例自建临时夹具（`fixture()` 的 `write_files` 列表），并不读取 SRC-01 目录夹具；新增映射断言时只补了集成夹具。把 `.gitignore`、`.gitmodules`、`Cargo.lock` 加入该用例的临时夹具后，`cargo test --locked --test unit_source` 为 13 passed / 0 failed，复跑全量通过。

## 6. 当前架构改进空间分析

### 6.1 做得好的部分

- **内容保持门 + 候选链 + 保守兜底**分层清晰：Worker 与系统工具共用同一 `preservesContent`，浏览器端再统一校验；错误不会把改坏内容交给用户。
- **格式化纯函数可测试**：PLG-09 用 esbuild 直接加载真实 `content.ts`/`prettier-options.ts`，浏览器再验证真实 Worker/候选链；这次能快速定位到“尾逗号被门禁拒绝”正是该结构带来的好处。
- **文件类型元数据与宿主解耦**：标签/高亮映射集中在 `source.rs`；本次新增三个文件名即可生效。

### 6.2 发现的可改进点（按收益/成本排序）

1. **内容保持门的“格式等价”规则应更显式、按语言家族管理**
   - 现状：`canonicalContent` 统一处理所有家族，这次为 JS/TS 尾逗号在函数内加了 `clike` 特判；后续若再加其他语义中性排版差异（例如某些语言的逗号/分号规则），特判会继续堆在扫描循环里。
   - 建议：抽出 per-family 的“formatting equivalence”规范（目前：空白 + JS/TS 闭合符尾逗号），让 `canonicalContent` 只做 token 化，规则独立可测；`PLG-09` 纯函数矩阵直接对着规则表验证。
   - 同时 `detectJsStyle` 只返回 `all | none`，候选列表的兜底只从 `all` 翻到 `none`；混用风格文件过去必然全拒。建议补齐 `es5` 候选，或让风格探测区分 `es5`，减少对门禁放行的依赖（两者可并存）。
2. **保守排版对 JS 的结构处理仍偏粗糙**
   - 现状：`reflowCode` 在 `paren === 0` 的逗号处直接换行，import 列表/对象/数组都会逐项断行；`build.mjs` 之前 144 行的异常结果就是它。内容门放行尾逗号后该问题被绕过，但对“真正有内容改写、必须走保守排版”的文件仍会出现丑陋排版。
   - 建议：保守 JS 排版区分 `import/export` 花括号、对象/数组与语句块；或对无法安全判断的结构保留原行（少改胜过多改）。这属于 `conservative.ts` 的独立改进，不影响内容门。
3. **文件类型元数据在多处重复，特殊文件名容易漏**
   - 现状：`source.rs` 的 `source_language_label` 与 `highlight_language`、`file_icons.rs` 的 `file_icon_name`、`src/plugins/format/*` 的扩展名/文件名匹配各自维护一份扩展名/文件名规则。这次三个文件正是漏在标签/高亮映射里；同时它们的目录图标（`.gitignore`、`.gitmodules`、`Cargo.lock`）仍回退为通用 `draft` 图标。
   - 建议：建立一份文件类型元数据（标准扩展名/特殊文件名 → 语言标签、hljs 语言、图标、Prettier/系统工具候选、是否可格式化），由服务端/前端共享；至少先在测试中维护一份“特殊文件名清单”，覆盖标签/高亮/图标。
4. **高亮语法映射是硬编码别名，缺少可见的映射表**
   - `.gitignore` 实际借用 `properties`；`.gitmodules`/`Cargo.lock` 使用 `ini`；`.toml` 也仍是 `ini`（bundle 里其实已有 `toml` 语法）。这些别名目前只在代码里，容易出现“看起来有语言类但高亮效果不像预期”。
   - 建议：在 SRC-01 规范列一张明确的「文件类型 → 标签 → highlight.js 语言 → 说明」表（或独立文档）；若需要真正的 gitignore 高亮，可加一个很小的自定义 grammar 并纳入 highlight 资产构建，而不是继续借 properties。
5. **跨层测试的“数据源”可以更集中**
   - 本次 SRC-01 的标签/语言类在单元与集成各列一份期望，新增一种文件要改两处；`.gitmodules`/`Cargo.lock`/`.gitignore` 的 fixture 与 README 也要同步。可考虑让集成与单元共享 fixture/期望生成，或至少在 SRC-01 规范维护唯一表，由测试断言其覆盖。

### 6.3 建议的后续顺序

1. 可先做低成本项：统一文件类型元数据表（覆盖标签/高亮/图标/格式化候选），消除这次这类“漏映射”问题；
2. 补 `es5` 候选与 per-family formatting equivalence 抽离，让内容门规则显式化；
3. 单独改进 `conservative.ts` 的 JS 结构排版，减少候选全被拒时的视觉损失；
4. 动态 import/岛上下文等更大改造仍维持此前评估：暂不做。

## 7. 已知边界与未覆盖项

- 内容门只放行 JS/TS 闭合符前（仅空白间隔）的尾逗号；尾逗号与闭合符之间有注释时不会放行；非尾逗号、JSON 尾逗号及其他语言仍严格拒绝。
- 本轮未改 `web/build.mjs` 源文件；仅修复格式化器行为；`build.mjs` 通过 Prettier 输出验证，未引入写入磁盘的自动格式化。
- `.gitignore`/`.gitmodules`/`Cargo.lock` 的目录图标仍是通用回退；只修了源码页标签与语法高亮。
- `.gitignore` 用 `properties` 语法近似高亮，不是专用 gitignore grammar；`.gitmodules`/`Cargo.lock` 用 `ini`，`.toml` 既有 `ini` 映射未改。
- 架构分析中的“统一文件类型元数据”“per-family equivalence”“保守 JS 排版改进”本轮未实施，作为后续建议记录。

## 8. 证据

证据目录：[`../evidence/2026-12-27/format-highlight-fixes/`](../evidence/2026-12-27/format-highlight-fixes/)。

- `README.md`：证据索引与关键验证。
- `acceptance-summary.txt`：最终全量验收摘要。
- 完整日志：`.logs/run-all.log`（本地生成，不入库）。
- 本批无界面文案/布局变更，不新增截图；以纯函数/浏览器回归、全量日志与 diff 为证据。
