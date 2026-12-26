# 2026-12-27 简化：移除 Workspace Trust、安全模式与 HTML 第二 origin

> 后续批次（真实大文件用例补齐 + 7z 预算错误修复 + UI-07 文件夹打包超时用例）已把当前总数更新为 578 项 Rust 测试 / 93 features 9146 assertions / 1468 分支行，见 [真实大文件用例报告](2026-12-27-real-large-cases.md) 与 [UI-07 超时用例报告](2026-12-27-ui-07-folder-zip-timeout.md)。本报告的 577 / 9047 / 1456 是简化批次当时的验收结果。

## 1. 范围与用户需求

按 2026-12-26/27 确认的方向，把 mirador 从「照搬 VS Code Workspace Trust」改为只读展示服务器：

- 删除 Workspace Trust、`trust.toml`、`--trust`/`--untrusted`、TTY 询问、未信任拦截面/一次性 open token、Trust 设置页；
- 删除 `security_level` 0–3、`--safe` 安全模式、HTML 第二 origin/`--html-port`/`html_port`、静态镜像与 HTML 302 交接；
- 删除归档 Trusted/Skip 双策略；归档虚拟根和真实 root 使用同一访问边界；
- HTML/XHTML（含归档内）统一在主 origin 原样返回，允许脚本；Markdown 统一默认严格 CSP（禁内联脚本）；
- 保留 root 边界、设置页独立 origin+会话、TLS、搜索、导出、插件、归档、媒体、设置页与全局设置的事务回滚；
- 用户确认了设置页移除后的原型（[prototype/](../evidence/2026-12-27/simplify/prototype/)）与文案清单，随后才落生产代码。

不涉及多根工作区；仍为单 root。未 commit/push/tag/Release。

## 2. 功能树与变更矩阵

功能点从 **95 → 93**，功能小类仍为 22，功能大类仍为 14：

| 类型 | 功能点 | 变更 |
|---|---|---|
| 删除 | SEC-01、SEC-02 | Trust 判定/TTY/持久化、未信任拦截面/一次性令牌/旁路整体移除 |
| 重写 | SEC-03 | 改为「CSP、nonce 与安全响应头」：固定 strict，无安全级别、无 safe |
| 迁移/更名 | security/trust → security/boundary | SEC-03、SEC-04、SEC-05 迁入 `boundary` 子类，删除 Trust/safe/第二 origin 分支 |
| 重写 | SEC-06 | 改为「HTML/XHTML 顶层、源码、下载与同源交付」：主 origin 原字节，无 302/静态镜像 |
| 重写 | SET-02 | 改为 `set_02_global_save_transaction`「全局设置保存事务与回滚」：plugins + 上传工具事务 |
| 重写 | SET-06 | 改为「全局设置页字段、格式化器与工具上传」：删除 Trust 列表 |
| 其余 | RUN/SET/SEC/ARC/BRW/SCH/SRC/ENC/MD/EXP/PLG/MED/UI/DLV | 清理 trust/safe/security_level/html_port/第二 origin/open token 的分支、文案、夹具与断言；保留其余行为 |

完整功能台账见 [`docs/features/README.md`](../../features/README.md)，功能树见 [`tests/feature-taxonomy.json`](../../../tests/feature-taxonomy.json)。

## 3. 实现摘要与测试映射

### 3.1 运行单元、CLI 与配置（RUN-01..10、SET-01）

- `src/trust.rs` 删除；`main.rs` 不再解析/持久化 Trust；`cli.rs` 删除 `--trust`/`--untrusted`/`--safe`/`--html-port`/`--security-level`，这些参数作为未知选项由 clap 拒绝。
- `StoredSettings`/`EffectiveSettings` 删除 `safe`/`html_port`；`RuntimeRecord` 删除 `html_port`/`trusted`/`security_level`。旧 `settings.toml` 的旧键与旧运行记录的旧字段解析时忽略，下一次保存/写入不再写出；旧 `trust.toml` 留在磁盘但不再读取或改写。
- `server/boot.rs` 只绑定主监听；banner 删除 html/safe/trust/security 行；`0.0.0.0` 警告改为 `warning: listening on <host> exposes the root to the network; use --host 127.0.0.1 for local-only access`。
- 保留前序修复：`settings.toml` 逐字段容错、不覆盖旧备份的 `.bak`、0600 写入；`plugins.toml` 0600；`cleanup_stale_runtime` 保留 live code 的 `*.restart.toml`、删除 dead code 请求；`list_live_instances` 跳过 `*.restart.toml`。
- 额外修复：`settings-link` 的 ready 文件与失败 `ERROR:` 文本改为原子替换 + 0600（`src/server/settings_ui/process.rs`、`src/main.rs`）。此前高并发下启动方可读到空文件，导致 `settings-link` 退出 0 但无链接输出；全量并行测试暴露该竞态，RUN-07/RUN-08 已同步说明。
- 规范/测试：`docs/features/runtime/**`、`tests/fixtures/runtime/**`、`tests/unit/runtime/**`、`tests/integration/runtime/**` 全部同步；`RUN-06` 重写为唯一主端口，`RUN-02/03/05` 增加旧字段忽略/丢弃断言。

### 3.2 服务器、HTML、CSP 与路径（SEC-03..SEC-09）

- `AppState`/`RuntimeSnapshot`/`RunningState` 删除 safe/trust/security_level/html_port 与 open-token 存储；删除 `ServeMode`、`app_static`、静态镜像、HTML 302、拦截页与 `html_origin` 等。
- 路由：Markdown 一律渲染；`?raw=1` 源码页；`?download=1` 原字节附件；HTML/XHTML 主 origin 原字节返回（无外壳/CSP/强制 charset/302）；ext-html 关闭时仍为主 origin 附件（保留既有边界）；`?__mirador=export/offline` 只受 Export/Markdown 插件与 Markdown 类型限制。
- CSP：`csp_header(&nonce)` 固定 strict（`script-src 'nonce-…'`，`style-src` 保留 `'unsafe-inline'`）；设置页追加 `frame-ancestors 'none'`，仍带 `X-Frame-Options: DENY`、`Referrer-Policy`、`no-store`、`nosniff`；SVG 直开/下载仍带 sandbox CSP。
- 路径：继续 `canonicalize` + `starts_with(root)`；根外软链接/硬链接 403；SEC-04 的归一化、特殊文件、列表/nav/search 差异保留。
- 规范/测试：`docs/features/security/boundary/SEC-03..05.md`、`http/SEC-06..09.md`、对应夹具与 `tests/unit/security/**`、`tests/integration/security/**`；SEC-01/02 的规范、夹具、单元文件与集成场景删除。

### 3.3 设置页与全局设置（SET-02、SET-04..SET-10、RUN-07..RUN-09）

- 运行单元页删除 `html_port`、`safe`、Trust 配置行、运行状态/待重启的 HTML 端口行，以及相应帮助、baseline、回填、校验；服务摘要改为「监听地址、端口与根目录」，内容摘要改为「预览上限、压缩包嵌套深度与搜索」。
- 全局页删除 Trust 路径行、Trust 与安全级别组（列表/空态/添加/模板/帮助）与 `trust_revision`；成功 JSON 只返回 `plugins_revision`；确认弹窗保持「确认后保存到全局配置。」。
- `global_tx.rs` 精简为 `plugins.toml` + 上传工具事务：提交失败时恢复 plugins 快照、清理 `*.tmp`、删除本次新建工具、保留原有工具；锁在回滚后释放。此前修复的事务行为未回退。
- 前端删除 `trust_revision`/`html_port` 校验与 `.settings-trust-*` 样式；`GlobalSettingsController` 精简为仅覆盖全局确认说明的薄子类。
- 规范/测试：`docs/features/settings/**`、`tests/fixtures/settings/**`、`tests/unit/settings/**`、`tests/integration/settings/**`；SET-02 改为 `set_02_global_save_transaction` 并覆盖 prepare/锁/revision/0600/目录写失败/旧 trust.toml 不动。

### 3.4 归档根内链接（ARC-01..ARC-06）

- 删除 `LinkPolicy`、`FollowedLinks`、缓存键中的链接策略与 Trust 链接提示；`ArchiveStore` 统一为 `get`／`get_with_password`／`get_with_access`。
- 归档虚拟根内：相对目标且按父目录归一化后不越出归档根的软链接可物化并浏览；绝对目标、反斜杠、含 NUL/超长、越界目标与特殊条目跳过并计数；硬链接只指向归档根内已解压的普通文件；设备/FIFO/socket 始终跳过。
- `walk_archive` 每段先 canonicalize 当前解压根，再校验目标 `starts_with`，越界 403；归档目录列表使用非跟随 metadata，与真实目录对软链接显示的已知边界一致。
- 跨第二 origin 的 entry pass 删除；加密压缩包同源解锁后的 one-shot 放行保留并改名 `unlock_pass`，原生表单 303/刷新重问/嵌套解锁/取消等既有行为保持。
- 文件夹打包、归档离线导出不再受 trust/safe 限制；`?download=zip` 与离线导出 token 仍为单次、共享池、受大小限制。
- 规范/测试：`ARC-04` 重命名为 `arc_04_links_containment` 并重写为「链接、特殊条目与根内边界」；ARC-05 去掉跨第二 origin 场景；ARC-06 同源 HTML/Markdown/导出；夹具补充越界链接成员。

### 3.5 导出、离线与插件（EXP-01/04/05、PLG-01/02/04..10）

- `offline::build_zip(root, entry_rel, _style, theme, palette)` 删除 `follow_links` 参数，始终只跟随 root/归档根内链接文档；入口 `index.html`、资源/字体/CSS 改写、路径冲突去重、实际 `files` 计数、归档最内层解压树与单次下载 token 保留。
- 服务端不再输出 `data-export-offline-open`/`data-export-offline-disabled`；前端删除对应读取、`open` query 注入与 `isInternalDocQuery` 的 `'open'`；单文件 HTML 始终递归跟随根内链接（限制与部分导出确认保留）。
- 插件能力删除 `core.trust`；`core-security` 改为「安全边界」并提供 `core.csp`/`core.path`；`ext-html` 依赖 `core.fs`/`core.csp`；`core-settings` 描述去掉安全级别。
- `PluginHost` 删除 `format_providers_for_mode`/`allow_system` 分支，统一 `format_provider`/`format_providers`，始终允许系统/PATH/manifest 与内置 Prettier 候选；格式化错误映射中的 `host is not trusted` 是外部工具 stderr 归类，与 Workspace Trust 无关，保留。

### 3.6 内容域与 UI（MD/ENC/SRC/MED/UI）

- Markdown/源码/编码/媒体：删除信任拦截与 safe 场景；HTML/XHTML 默认主 origin 原字节，Markdown 保留严格 CSP 与裸 `<script>` 阻断；`?raw=1` 源码页、下载无 charset/原始字节、编码检测与嗅探、SVG sandbox、媒体 MIME/播放保留。
- UI：删除信任页、safe 空态、Trust 链接提示与对应文案/规范/测试；目录空态改为 root/shallow/deep/filtered 四态；错误页 `.trust-icon` 改为 `.error-icon`，视觉不变；删除 `.trust-panel`/`.trust-path`/`.trust-actions` 与 trust 列表样式。
- 保留错误页、空态、归档跳过/深度提示、设置页独立外壳、无 JS、A11y、复制、loading 等覆盖。

### 3.7 测试基础设施：浏览器下载改到临时目录

- `tests/support/harness.mjs` 的 `launchBrowser` 为每个浏览器实例创建 `mirador-chrome-downloads-*` 临时目录，并通过 CDP `Browser.setDownloadBehavior` 把所有浏览器触发的下载定向到该目录（旧版 Chromium 回退到 `Page.setDownloadBehavior`）；浏览器关闭时删除该目录。
- `MIRADOR_KEEP_DOWNLOADS=1` 可保留并打印下载目录，便于调试；默认不保留。
- 验证：运行 UI-06 时实际下载的 `doc.md`/`doc.png` 落在临时目录；关闭后临时下载目录数量回到 0；测试不再向 `~/Downloads` 写入文件。`tests/unit/delivery/quality.rs` 增加对 harness 下载目录契约的静态检查，`tests/README.md` 与 DLV-05 同步说明。
- 之前跑测试在用户 `~/Downloads` 留下的旧产物未自动删除（清理命令被用户拦下），保留原状。

## 4. 环境

- macOS 27.2.1 arm64
- Rust 1.101.0（`rust-toolchain.toml`）
- Node.js 22.23.5（`.node-version`）
- Google Chrome 159.0.8154.113（headless 集成/证据）
- 目标二进制：`target/release/mirador`（真实二进制测试；全量前重新构建）

## 5. 命令与结果

| 验证 | 结果 |
|---|---|
| `cargo test --locked` | **577 passed / 0 failed / 9 ignored** |
| `cargo clippy --all-targets --locked -- -D warnings` | 通过 |
| `cargo fmt --all --check` | 通过 |
| `npm --prefix web run typecheck` | 通过 |
| `node tests/check-feature-map.mjs` | 14 大类 / 22 小类 / **93** 功能点 / **1456** 分支行 / **93** 场景 |
| `node tests/check-doc-links.mjs` | **1400** 条通过 |
| `node tests/check-css-baseline.mjs` / `check-js-baseline.mjs` | 12 样式表 / `chrome111` 通过 |
| `node tests/check-code-standards.mjs` | 生产 135 文件 / 测试 264 文件 / 生产函数 1820；超限 0 |
| `cargo audit` / `cargo deny check` | advisories / bans / licenses / sources 通过 |
| 功能集成 | **93 features / 9047 assertions passed / 0 failed / 0 zero-assertion**，123.0s（`--jobs 4`） |
| 源码性能（100KB/1MB/10MB 文本、1MB Rust） | 148 / 135 / 172 / 101 ms，均在预算内 |
| 111 基线探针 | 通过 |
| 产物冒烟 | `PASS=7 FAIL=0` |
| 全量 `bash tests/run-all.sh` | **exit 0，`ALL LOCAL CHECKS PASSED`** |

全量运行前修复并复验了两类测试/运行稳定性问题：

- `settings-link` ready 文件写入竞态（生产修复，见 3.1）；
- 并行负载下 EXP-01 菜单打开与 UI-06 PNG 导出卡出现的等待超时（测试等待从 2.5s/2s 放宽到 6s/8s，行为不变）。

## 6. 证据

证据目录：[`docs/testing/evidence/2026-12-27/simplify/`](../evidence/2026-12-27/simplify/)。

- **视觉回归**：`manifest.json` 由 `node tests/visual-story.mjs --out ...` 用简化后的 release 二进制生成，共 9 张截图 + `instances` 终端输出；错误页、目录、文档、源码、搜索、空态、运行/全局设置页的页面错误均为 0。运行设置页已无 Trust 行、HTML 第二 origin 行，摘要为「监听地址、端口与根目录」/「预览上限、压缩包嵌套深度与搜索」；全局设置页已无 Trust 行与分组。
- **实施前原型**：[prototype/](../evidence/2026-12-27/simplify/prototype/) 保存了设置页移除去向（运行总览、服务/内容字段、全局页），供与实现截图对照。
- **功能证据**：[simplify-evidence.txt](../evidence/2026-12-27/simplify/simplify-evidence.txt)（27 项检查，全部 PASS）与 [archive-html-main-origin.png](../evidence/2026-12-27/simplify/archive-html-main-origin.png)。覆盖：运行记录无旧字段；HTML 主 origin 原字节/JS 运行；Markdown 直接渲染且严格 CSP 阻断裸脚本；根内软链接可读、根外软链接 403 不泄漏；归档根内软/硬链接可读，越界/绝对链接不可读；归档跳过提示计数 3 且无 Trust 提示；归档 HTML/Markdown 主 origin；离线导出无需 trust/open，token 单次；归档离线导出可用；浏览器执行主 origin 与归档 HTML 脚本。
- **全量验收摘要**：[run-all-summary.txt](../evidence/2026-12-27/simplify/run-all-summary.txt)（`bash tests/run-all.sh` exit 0，`ALL LOCAL CHECKS PASSED`）。
- **清单**：[simplify-evidence.json](../evidence/2026-12-27/simplify/simplify-evidence.json)。

## 7. 已知边界与未覆盖项

- **同源只读边界**：HTML/XHTML 与主站同源，脚本可调用搜索、导航等只读接口；root 内隐藏文件/目录（如 `.git`）在主 origin 可读；端口暴露范围由部署者控制。`/_format`、`/_search` 等会调用服务端工具或消耗资源的接口，端口可达即可被访问者调用，与 HTML origin 无关。
- **旧配置**：旧 `trust.toml` 留在磁盘但不读取、不写回、不删除；旧 `settings.toml` 的 `safe`/`html_port` 等键在读取时忽略并在下次写回丢弃；旧运行记录中的 `html_port`/`trusted`/`security_level` 解析时忽略。需要时可由用户自行删除旧文件。
- **归档链接**：只物化相对且不越出归档根的软链接；绝对目标、越界目标、设备/FIFO/socket 跳过并计入「已跳过部分条目」；硬链接只允许指向归档根内已解压普通文件；归档目录列表对链接使用非跟随 metadata，越界链接不提供条目；归档内 symlink 到目录的展示与真实目录的已知边界一致（行按文件显示，直接 URL 可用）。
- **加密压缩包**：跨第二 origin 的 entry pass 已删除；同源解锁后的 one-shot 放行仍存在（内部名 `unlock_pass`），用于原生表单 303 落点与刷新重问语义，不属于 Trust/第二 origin。
- **单 root**：未实现多根；不做「多根必须全部受信任」。
- **未覆盖**：本机未跑 Windows/Linux CI；多根、公网部署和反向代理配置不在本轮范围。测试中仍保留对已删除 flag/字段的负向断言（确认被拒绝/被忽略/不写出），属于回归保护。
