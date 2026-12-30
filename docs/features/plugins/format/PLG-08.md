---
id: PLG-08
fixture: tests/fixtures/plugins/format/PLG-08
unit: tests/unit_plugins.rs::format::plg_08_prettier_workers_languages
integration: tests/integration/plugins/format.mjs
---

# PLG-08 Prettier Worker、Java 与语言覆盖

## 行为

Prettier 在浏览器内运行，按 provider 拆成两个独立入口与产物：

- `formatworker-core.js`（`web/src/format/worker-core.ts`）：Prettier standalone + babel/estree/typescript/postcss/html/markdown/yaml/graphql/svelte/xml/ini/properties 插件；`json` parser 在 Worker 内映射为 `json-stringify`（每个嵌套对象/数组逐行展开，保留数字字面量与键顺序）。
- `formatworker-java.js`（`web/src/format/worker-java.ts`）：仅 `prettier-plugin-java` + tree-sitter WASM；入口独立打包，Java 升级或失败不影响 core Worker。
- 构建（`web/build.mjs`）：两个入口都用 `format:'esm'`、`target:['chrome111']`、`entryNames: formatworker-${name}`；复制 `web-tree-sitter.wasm` 与 `tree-sitter-java_orchard.wasm` 到产物；`src/assets.rs` 把 4 个产物 `include_bytes!` 进二进制。
- 服务端 asset 路由：4 个资产只对主 origin 暴露（`main=true, settings=false`），设置 origin 访问返回 404；其余 app css/js/字体/markdown.css 仍对设置 origin 可用。
- 页面获取 Worker URL：从 `script[src*="/_assets/app.js"]` 的完整 URL 把 `/_assets/app.js` 替换为 `/_assets/formatworker-<worker>.js`，因此保留 `__mirador=asset&v=<版本>` 查询参数；`new Worker(url, {type:'module'})`。Java Worker 内的相对 WASM 请求会由自身包装的 `fetch` 补上 `__mirador=asset` 标记。
- CSP：`worker-src 'self'`；`script-src` 只有每响应 nonce；无 `blob:` worker，无 `connect-src` 放宽到外部。`connect-src 'self'` 仍用于 `/_format`。

语言映射（内置 provider，优先级 200；parser/worker 见 PLG-05 矩阵）：`.env`/`.env.local`→`dot-properties`/core、`.editorconfig`/`.npmrc`→`ini`/core、`.mdx`→`mdx`/core、`.mdown`/`.mkd`/`.mdtext`/`.mdtxt`→`markdown`/core、`.xhtml`/`.xht`/`.shtml`→`html`/core、`.xsd`/`.xsl`/`.xslt`/`.plist`/`.rss`/`.atom`→`xml`/core、`.webmanifest`→`json`/core、`.ts`/`.mts`/`.cts`→`typescript`/core、`.yaml`→`yaml`/core、`.prop`→`dot-properties`/core 等；`.java`→`java`/java Worker。Shell（`.sh/.bash/.zsh/.fish`）、DTD（`.dtd`）、BAT/CMD 没有内置 provider（即使高亮语言是 bash/xml/dos），页面无格式化按钮也无提示。

Worker 失败与超时：`formatInWorker` 5 秒（`formattingTimeout` 对更大内容按 256KiB 每 2 秒递增，上限 30 秒）超时 → `WORKER_TIMEOUT`「格式化超时，浏览器内的格式化器没有在限定时间内完成。/ 文件可能过大，或语法较复杂。」；构造/加载 Worker 失败或 Worker `onerror`/非字符串结果 → `WORKER_PARSE`「当前格式化器无法解析这个文件。/ 文件可能包含语法错误，或使用了当前格式化器不支持的语法。」；无法构造 Worker → `WORKER_UNAVAILABLE`。失败经失败弹窗展示并保留原文，可重试。

`format-prettier` 与 `format-prettier-java` 是独立插件，可分别禁用它；禁用后的候选变化见 PLG-05。Worker 内所有候选同样过内容保持门 `preservesContent`；Prettier 解析失败抛错交给上层作为失败，不把原文冒充为格式化结果；候选都改写内容时走 `conservativeFormat`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 产物与嵌入 | 构建产物 + `assets.rs` | core/java 两个 ESM Worker 非空；两个 WASM 以 `\0asm` 开头；build.mjs 使用 ESM 与固定入口名、复制 WASM | 单元（真实资产/WASM）+ 跨层契约脚本（构建/嵌入名） |
| Worker URL | 页面点击 Prettier 格式化 | 请求 `/_assets/formatworker-core.js?__mirador=asset&v=…`（java 对应 java 文件），`type:'module'`；属性生成与替换逻辑稳定 | 跨层契约脚本 + 集成 |
| Asset 暴露与 CSP | 主 origin / 设置 origin；页面响应头 | 主 origin 4 个资产 200 且 MIME 正确；设置 origin 均 404，app.js 仍 200；CSP 含 `worker-src 'self'`、`script-src 'nonce-…'`、无 blob、无 `script-src 'self'` | 跨层契约脚本 + 集成 |
| 语言覆盖 | 46 个内置扩展名 + 4 个精确文件名 | `.env`/`.npmrc`/`.editorconfig`/`.mdx`/`.mdown`/`.xhtml`/`.shtml`/`.xsd`/`.xsl`/`.webmanifest`/`.ts`/`.mts`/`.yaml`/`.prop` 等映射到预期 parser 与 worker；shell/DTD/BAT/CMD 无 provider | 单元 + 集成 |
| Core Worker 真浏览器 | `data.json`、`page.xhtml?raw=1`、`notes.md?raw=1`、`doc.mdx`、`schema.xsd`、`clean.ts`、`config.yaml`、`styles.css`、`.editorconfig` | 格式化视图出现、内容 token 保持、无失败弹窗、走 core Worker、不请求 `/_format` | 集成 |
| Java Worker 真浏览器 | `Sample.java` | 独立 `formatworker-java.js` 模块 Worker；WASM 载入成功；输出格式化类体且 token 保持；未加载 core Worker | 集成 |
| 真实内容门拦截 | `app.env`（Prettier 会把 `:` 改成 `=`） | 候选被内容保持门拒绝；最终显示保守排版，保留 `APP_PORT: 8000`、不出现 `APP_PORT = 8000` | 集成 |
| 无内置 provider | `deploy.sh`、`legacy.dtd`、`script.bat`、`plain.txt` | 无格式化按钮、无 provider 属性、无「缺少格式化器」提示 | 集成 + 单元 |
| Worker 失败 | 拦截 `formatworker-core.js` 请求使其失败 | 失败弹窗：标题「格式化未完成」、文案为解析失败类、保留原文；解除拦截后重试成功 | 集成 |
| Worker 超时 | 挂起 `formatworker-core.js` 响应 | 约 5 秒后弹窗：文案「格式化超时，浏览器内的格式化器没有在限定时间内完成。」；保留原文；清理后可重试成功 | 集成 |
| 独立禁用 | `format-prettier-java=false` / `format-prettier=false` | 前者 `.java` 无 provider/按钮而 `.json` 正常；后者 `.java` 仍可用而 `.json/.md/.xsd/.ts` 无 provider/按钮 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/plugins/format/PLG-08/README.md`](../../../../tests/fixtures/plugins/format/PLG-08/README.md)（`format/` 下的 JSON、Java、XHTML、Markdown、MDX、XSD、TS、YAML、CSS、`.editorconfig`、`app.env` 与无 provider 样例）。
- 单元测试：`tests/unit_plugins.rs::format::plg_08_prettier_workers_languages`（`tests/unit/plugins/format/plg_08_prettier_workers_languages.rs`）：真实嵌入的 core/java Worker 资产（体积、核心插件内容、Java WASM/标记）与两个 WASM 的 `\0asm` 头、内置 provider 的语言→parser/worker 映射（含新增的 `.webmanifest`/`.mts`/`.cts`/`.shtml`/Markdown 别名/XML 别名/`.prop`/`.npmrc`，以及 shell/DTD/BAT/CMD 无 provider）、`format-prettier`/`format-prettier-java` 独立禁用。
- 集成测试：`tests/integration/plugins/format.mjs` 的 `PLG-08`：真实二进制 + 真实 Chrome + 真实 Worker/WASM，验证 core/java 格式化、语言覆盖、内容门拦截、Worker 失败/超时与恢复、CSP 与跨 origin 资产暴露、独立禁用。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 的 PLG-08 组固定 `web/build.mjs` 的 core/java ESM 入口、`formatworker-<name>` 产物名与两个 WASM 复制来源，`src/assets.rs` 的 4 个嵌入常量与构建输出名，`server.rs` 的 CSP（`worker-src 'self'`、`script-src 'nonce-{nonce}'`、`connect-src 'self'`、无 blob），`web/src/format.ts` 的 core/java Worker 映射、5000ms/8000ms 超时与 `WORKER_UNAVAILABLE` 文案，以及 `source.ts` 的超时公式与 30000ms 上限。主 origin/设置 origin 的资产暴露矩阵（主源 200、设置源 404、MIME）、Worker URL 推导/模块 Worker 与真实 CSP 由 PLG-08 集成断言；源码页语言标签（MDX/XSD/DTD/BAT）由 `src/file_types.rs` 登记表提供并由 SRC-01 表驱动测试覆盖。
- 实现入口：[`web/build.mjs`](../../../../web/build.mjs)、[`src/assets.rs`](../../../../src/assets.rs)、[`src/server/asset_routes.rs`](../../../../src/server/asset_routes.rs)、[`web/src/format.ts`](../../../../web/src/format.ts)、[`web/src/format/worker-core.ts`](../../../../web/src/format/worker-core.ts)、[`web/src/format/worker-java.ts`](../../../../web/src/format/worker-java.ts)、[`web/src/format/worker-runtime.ts`](../../../../web/src/format/worker-runtime.ts)、[`src/plugins/format/`](../../../../src/plugins/format)。

## 实现入口

- `web/build.mjs`：两个 Worker 入口、prettier standalone 解析、WASM 复制。
- `src/assets.rs` / `asset_routes.rs`：嵌入与主/设置 origin 暴露矩阵。
- `web/src/format.ts`：`WORKERS` 映射、`formatWorkerUrl`、`formatInWorker`（超时/错误/终止）、`formatOnServer`。
- `worker-core.ts` / `worker-java.ts`：插件集合、`json-stringify` 映射、WASM fetch 标记、候选循环与内容门。
- `src/plugins/format/mod.rs`：两个独立插件与 provider 的 worker 名。

## 已知边界

- Worker 超时测试通过 CDP `Fetch` 挂起 `formatworker-core.js` 请求来制造；真实浏览器里 worker 脚本加载非常慢或网络挂起都会走同一 `WORKER_TIMEOUT` 路径。已知测试耗时会随 `formattingTimeout` 基础 5 秒增长（实测约 7 秒内出现弹窗）。
- Worker 加载失败被归类为 `WORKER_PARSE`（`onerror` 与结果非字符串都走该文案），不是单独的「无法加载」类；`WORKER_UNAVAILABLE` 仅在 `Worker` 不存在/URL 无法构造时出现，难以在真实浏览器里稳定触发。
- Java 格式化依赖 `web/node_modules` 里的 `prettier-plugin-java` 与 WASM 构建产物；集成场景需要真实 web 资产与 `node_modules`，不依赖本机安装的 Java/clang-format（测试 PATH 为空，避免宿主机 `clang-format` 抢走 `.java` 首选）。
- `app.env`（dot-properties）在 Prettier 输出里会把 `:` 归一为 `=`，被内容保持门拒绝后显示的是保守排版而非 Prettier 输出；这体现的是共享门禁策略，不是 Prettier 失败。
- 复杂格式（svelte/vue/长 YAML/带注释的代码等）可能多次候选都被内容门拒绝而落入保守排版；集成测试只对稳定的小样例断言具体输出，其余语言只断言 provider 映射与真实格式化完成/无失败。
- `formatworker-*.js` 与 WASM 只在主 origin 提供；设置页 origin 故意不暴露 Worker/WASM。主 origin 的 CSP `worker-src 'self'` 是 Worker 能加载的前提，不能放宽为 `blob:`。
- `worker-java.ts` 的 WASM 请求补标记只针对路径含 `/_assets/` 且以 `.wasm` 结尾的请求；这是为了匹配内部 URL 标记约定（SEC-05），不是通用代理。
- **静态源码契约边界**：构建入口、WASM 复制来源、嵌入资产名、CSP marker、Worker 映射与超时常量由 `tests/check-source-contracts.mjs` PLG-08 组固定；主 origin 暴露矩阵改由集成对主源 200/设置源 404 断言（不再用 `asset_routes.rs` 切片匹配），Worker URL 推导与模块 Worker 类型由集成观测；`WORKER_TIMEOUT`/`WORKER_PARSE` 等内部变量名、`worker-java.ts` 内部结构与 `plugins/format/mod.rs` 的 worker 字段不再逐字断言；`WORKER_UNAVAILABLE` 文案因难以稳定触发仍由脚本固定。
