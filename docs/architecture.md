# 架构总览

本文件只描述当前代码结构。每个功能点的精确行为、分支和验收映射见 [`docs/features/README.md`](features/README.md)；测试组织见 [`tests/README.md`](../tests/README.md)。

## 交付形态

- 产物是一个可执行文件 `target/release/mirador`；运行时不需要 Node、Python 或外部资源目录。
- Web 资产由 `web/build.mjs`（esbuild，target `chrome111`）生成，`build.rs` 在编译期构建或复制 `MIRADOR_WEB_PREBUILT` 中的 10 个文件（含共享表格列宽运行时 `tablelayout.js`），`src/assets.rs` 通过 `include_str!`/`include_bytes!` 嵌入 CSS、JS、字体、highlight、格式化 Worker/WASM。
- 运行期页面只请求本站 `/_assets/<name>?__mirador=asset&v=<hash>`；无外部 CDN、字体、脚本或分析请求。
- 版本固定：`rust-toolchain.toml` 为 1.101.0，`.node-version` 为 22.23.5，`Cargo.toml` 的 `rust-version = "1.93"` 是 MSRV。构建、CI、发布和门禁见 [DLV-01](features/delivery/build/DLV-01.md)～[DLV-05](features/delivery/quality/DLV-05.md)。

## 运行单元与配置

- 公开入口只有三个：`mirador run <名字> [--from <名字>] [选项]`、`mirador settings-link [名字] [--global]`、`mirador instances [--json]`；`__settings-serve`/`__settings-serve-global` 是隐藏内部子命令。
- 每个运行单元独占 `instances/<名字>/settings.toml`、`tls/`、`settings-link.toml` 与 `run.lock`；全局共享 `plugins.toml`、`plugins/`、`tools/`、`global-settings/`。基础配置目录可用 `MIRADOR_CONFIG_DIR` 覆盖。
- `main.rs` 启动顺序：运行单元锁 → 可选的 `--from` 复制 → 读取 stored 配置并与显式 CLI 合并 → 校验 root/限制/TLS → 写回 settings → 清理陈旧运行记录 → 生成运行 code/实例锁 → 绑定主监听 → `server::run`。
- 配置持久化：`settings.toml`/`plugins.toml` 在 Unix 以 0600 原子写入；`settings.toml` 损坏时在覆盖前保留不覆盖旧备份的 `.bak` 原始字节，并对可解析字段逐字段容错；旧的 `trust.toml` 不再读取或写入，旧 `settings.toml` 中的 `safe`/`html_port` 等未知键被忽略。全局保存把 plugins 与上传工具作为一组提交，任一写入失败时在锁内回滚。
- 运行记录 `run/<code>.toml` 保存主/设置 origin、root、`effective` 等；主进程退出时删除，陈旧记录在下次启动/`instances` 时清理。设置页由独立进程承载，主进程退出、链接过期、保存并重启或显式停止都会让它退出。
- 设置链接按 hash 绑定、10 分钟有效、可重复打开；保存并重启会撤销旧链接并通过 `run/<code>.restart.toml` 让主进程以同一运行单元重新启动。

## 服务器与安全边界

- `src/server.rs` 组装主 origin 路由、CSP、nonce 与压缩；`src/server/routing.rs` 做路径分类、特殊 query（`__mirador=export/offline`、`raw/download/view`）和 HTML/Markdown/归档条目分派；`src/server/paths.rs` 做 canonicalize + `starts_with(root)` 夹紧。
- 主 origin 路由：`/search`、`/_format`、`/_nav`、`/_archive`、`/_assets/*` 只有在对应 `__mirador` 标记正确且命中白名单时才走内部逻辑；无标记或错误标记按普通文件/目录处理，真实文件/目录优先，否则 404。
- 资源分类在 `src/server/mime.rs` 与 `src/plugins/*`：Markdown（`.md/.markdown`）、HTML 家族（`.html/.htm/.xhtml/.xht`）、文本/源码、图片/媒体、二进制；`.mdx` 与 `.mf` 是源码，`.epub` 等 ZIP 容器不是阅读器。
- 不设 Trust、安全模式或 HTML 第二 origin：HTTPS/HTTP 主 origin 直接承载全部页面与 HTML/XHTML 原文；HTML 脚本可运行并调用只读接口。Markdown 走 mirador 渲染页；HTML/XHTML 以原字节返回，不套外壳/CSP/强制 charset；`?raw=1` 是源码页、`?download=1` 是附件。设置页仍在独立 origin + 会话中运行。
- CSP 固定严格策略：`script-src` 只信任 per-response nonce，`worker-src 'self'`，`frame-src 'none'`、`object-src 'none'`、`base-uri 'none'`、`form-action 'self'`、`connect-src 'self'`，img/media/style/font 只允许同源、https 与 data（style 额外允许 inline）。SVG 直开/下载始终带独立 `sandbox` CSP。设置页额外加 `frame-ancestors 'none'` 与 `X-Frame-Options: DENY`。
- TLS 使用 rustls（ring），`--tls-cert`/`--tls-key` 必须成对；主监听与设置进程共用证书。TLS 端口先按首字节区分 TLS 与明文 HTTP，明文请求在监听层返回 308 到 https，不进入 axum。
- 压缩包由 `src/archive.rs`/`src/archive/extract.rs` 解压到进程私有 0700 临时缓存；按 `(路径, mtime, size, 密码指纹)` 复用并 LRU 淘汰。每个嵌套层独立套用大小/条目/单条/解压总量预算；ZIP/tar/7z 支持，ZIP/7z 加密按密码解锁。归档虚拟根是访问边界：相对且不越出归档根的软链接可物化浏览；绝对/越界链接与设备/FIFO/socket 跳过并计数；硬链接只指向归档根内已解压普通文件；越界检查同时覆盖写入与读取。
- 文件夹打包与离线导出共用 zip token 池（单次、10 分钟、最多 8 个、总大小受 `--folder-zip-max-bytes` 约束）；离线导出不再需要 open token，只受导出/Markdown 插件与大小限制。

## 内容管线

- 目录：`src/server/browse.rs`、`rows.rs`、`dirzip.rs` 生成固定五列目录行、空态、面包屑、行操作、文件夹打包与服务端初排；客户端 `dirrows.ts` 做排序、整行导航、返回定位与两槽位操作溢出。目录不自动寻找 `index.html`，缺尾斜杠 301，文件带尾斜杠 404。
- Markdown：`src/render.rs` 使用 comrak + 自定义 formatter，统一 `rewrite_target` 管线处理相对/根相对/绝对目标、双重解码与单次编码、协议白名单、图片 zoom 包装、标题 id/锚点、表格 `style="text-align"`、删除线 `<s>`。`render_markdown_with_sourcepos` 为文档页输出块级 `data-sourcepos` 与代码行锚点；普通渲染不带 sourcepos。
- 源码/文本：`src/server/source.rs` 生成行号/高亮类名（服务端不输出高亮 HTML）、分块与轻量模式，`web/src/islands/source.ts`/`minimap.ts`/`filetools.ts` 提供懒高亮、Worker、软换行、行定位、查找、复制与 minimap。超大文件（`--max-preview`）只给轻量源码；Markdown 超限直接源码；HTML 仍正常渲染而源码页轻量。
- 搜索：`src/server/search.rs` 分批扫描真实 root（不进入归档虚拟树），支持当前目录 scope、两阶段 cursor、文件夹/文件名/内容分组与限制；客户端 `search.ts` 做查询高亮、继续搜索追加与空态。内容解码复用 `src/encoding.rs`；HTML/XHTML 内容命中跳 `?raw=1#L<n>`。
- 编码：`src/encoding.rs` 顺序为 UTF-32 BOM 拒绝 → BOM → 无 BOM UTF-16 启发式 → UTF-8 校验 → chardetng；预览/搜索/源码解码，HTML/XHTML 顶层/下载不强制 charset/不转码，raw/下载/子资源由 `streaming_charset` 给出检测 charset。
- 媒体与导出：`media` 岛用原生 `<dialog>` 预览目录媒体与 Markdown 图片；`src/offline.rs` 与 `web/src/islands/export/*` 实现 PNG/PDF、单文件 HTML（递归链接文档、资源内嵌、字体、主题/色板裁剪、部分导出确认）与离线包（服务端 zip、字体/链接/CSS 改写）；递归只跟随 root/归档根内链接文档。
- 设置页：`src/server/settings_ui/*` 渲染运行单元与全局设置，`web/src/islands/settings-controller.ts`/`global-settings-controller.ts`/`settings-session.ts` 处理表单校验、确认弹窗、原地保存、Toast、会话 lock/ping 与重启；`src/server/settings_help.rs`/`web/src/islands/settings-help.ts` 处理字段说明。设置页独立外壳、只挂 `settings` 岛。
- 前端：`web/src/app.ts` 按 `body[data-islands]` 挂载岛屿；`islands.ts` 定义 19 个岛，`ui/layers.ts` 管理共享弹层，`ui/loading.ts` 管理导航加载与各操作场景；`web/src/styles/` 是 Material 3 token/六套色板/外壳/组件/设置/loading 样式。

## 插件与格式化

- `src/plugin.rs` 定义 PluginHost/Context/Effect/类型化端口；`src/plugins/` 声明核心与内置插件贡献；`src/plugin/discovery.rs` 探测系统工具与外部 manifest；启用状态来自运行单元 `settings.toml [plugins]`，全局 `plugins.toml` 主要保存格式化器路径与上传上限。插件禁用会影响预览、岛、资产、搜索、导出与格式化入口；核心插件不可关闭。
- 临时格式化优先使用预置 Prettier Worker（`formatworker-core.js`/`formatworker-java.js`），其次系统工具（配置路径优先于 PATH，优先级 300），再次外部 manifest（100）；服务端 `/_format?__mirador=format` 只执行系统格式化并受并发/输出/内容上限约束；前端先按候选链尝试，再经 `content.ts` 内容保持门，全部被拒时用 `conservative.ts` 保守排版，失败/超时保留原文并在弹窗中反馈。格式化不写回磁盘。

## 测试与文档

- 功能台账：[`docs/features/README.md`](features/README.md)（由 `tests/check-feature-map.mjs --write` 生成）；功能树：[`tests/feature-taxonomy.json`](../tests/feature-taxonomy.json)。
- 每个功能点：`docs/features/<category>/<subcategory>/<ID>.md`、`tests/fixtures/<category>/<subcategory>/<ID>/`、`tests/unit_<category>.rs` → `tests/unit/<category>/<subcategory>.rs`、`tests/integration/<category>/<subcategory>.mjs`。
- 运行方式、场景约定、夹具规则和工程门禁见 [`tests/README.md`](../tests/README.md)；本轮全量验收与证据见 [`docs/testing/README.md`](testing/README.md)。
