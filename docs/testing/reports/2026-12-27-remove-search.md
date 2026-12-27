# 2026-12-27 移除全文搜索（保留主岛页内查找）

## 1. 范围与用户需求

用户决定不再继续 #237 搜索分页开发，并明确要求从项目里移除全文搜索：包括 main 上原有的搜索页、顶栏搜索入口/弹层、后端扫描器、接口、设置、CLI、插件、规范、夹具、单元/集成测试与文档。随后用户进一步确认：**主岛里的文档页内查找（`#find-open` + 查找面板）要保留**，它只做当前文档 DOM 内的查找，不改 URL、不请求 `/search`。

最终范围：

- **移除**：全文/URL 搜索（`/search` 路由与页面、顶栏搜索、`/` 快捷键、`search` 岛、`search-more`、搜索 loading、`--search-*`/`--no-search`、5 个搜索限制、搜索设置/帮助、`core-search`/`ext-search-content` 插件、SCH-01..05 规范/夹具/测试）。
- **保留**：文档/源码页主岛里的 `#find-open`「搜索」动作、查找面板/计数/上一个下一个/关闭、`mark.find-hit` 高亮、格式化/高亮后查找重绑、卡片滚动/minimap 的查找避让、无 JS 可见但无事件、更多菜单里的「搜索」。
- 基线：`main` @ `2e987b6`；分支 `feat/237-search-pagination`，改动留在工作树、未 commit / push。

## 2. 改动与测试映射

| 范围 | 改动 | 覆盖 |
|---|---|---|
| 全文搜索（SCH-01..05） | 删除 `src/server/search.rs`、`/search` 路由、`web/src/islands/search.ts`、顶栏搜索入口/弹层、`/` 快捷键、`search` 岛、search loading 场景、`search-more`、`__mirador=search` 路由语义、搜索专属 CSS/图标（`format_list_bulleted`、`find_in_page`）；保留 `search` 图标供查找动作使用 | 搜索独立单元/集成/夹具/规范整块删除；UI/安全/浏览等保留“`/search` 为普通路径/404、无搜索控件”的负向回归 |
| 页内查找（保留） | 恢复/保留 `#find-open` 动作、`#find-panel`/`#find-input`/`#find-count`/`find-prev/next/close`、`mark.find-hit`、`filetools.ts` 查找逻辑、`cardscroll`/`minimap` findPanel 避让、`.find-*` 样式与打印规则；文档动作保持 7 项（搜索、复制、下载、源码、导出图片、导出 PDF、导出 HTML），源码动作含「搜索」 | UI-01/02/03/04/06/08/09/11、MD-05/07、SRC-01/03/04、PLG-06、EXP-01/02 的查找断言恢复并通过；轻量源码仍无查找入口 |
| CLI / 限制 | 删除 `--search-scan-files`、`--search-scan-time-ms`、`--search-max-groups`、`--search-max-hits`、`--search-hits-per-file`、`--no-search`；资源限制 13→8 项；banner 删除 `search:` 行 | RUN-01/02/04/06；旧搜索参数被 clap 拒绝；旧 `settings.toml` 搜索键被忽略并在保存时丢弃 |
| 设置页 / 帮助 | 删除 `no_search` 与 5 个 `search_*` 字段、搜索分组、搜索摘要、6 条帮助、搜索错误映射；运行单元字段 25→19；恢复 `max_preview` 帮助中的「页内查找」文案 | SET-01/05/07/09（单元 + 集成）；帮助键 19 项 |
| 插件 | 删除 `core-search`、`ext-search-content`、`ServiceKind::ContentSearch`、`core.search`/`search.content`；`core-shell` 去掉 `core.search` 依赖；核心 7→6、ext 8→7、内置记录 17→15；`ext-source` 描述保留页内查找 | PLG-01/02/04；`host.mjs` 去掉内容搜索/仅文件名断言；PLG-06 查找联动保留 |
| 界面外壳 / 交互 | 顶栏去搜索入口；`search` 岛删除（19→18）；loading 六→五场景；无 JS/无障碍/复制/Tab 顺序/响应式同步；查找面板、更多菜单「搜索」、Tab 顺序里的 `find-open` 保留 | UI-01..11（单元 + 集成）；bundle 静态断言无搜索运行时 token，同时断言 find 运行时保留 |
| 浏览 / 安全 / 归档 / 编码 / 媒体 / 导出 | `/search` 改为普通文件路径（真实文件优先，否则 404；旧 marker 忽略；POST 走 fallback 405）；删除搜索 scope/搜索命中/`?raw=1#L` 搜索链接/搜索解码/按名搜索媒体/搜索页打印等断言；导出打印保留 `.find-panel` 隐藏断言 | BRW-04/06/07/08、SEC-04/05/06/08、ARC-02/05/06、ENC-01、MED-01/02、EXP-01/02/05 对应单元与集成 |
| Markdown / 源码 | MD-06 改名「文档行定位与行锚点」（`md_06_line_targets`，删除搜索落点）；SRC-04 保留标题「查找、复制、下载、minimap 与滚动条」（文件/模块改名为 `src_04_copy_download_minimap_scroll_and_line_target`）；轻量源码提示恢复为「关闭语法高亮、缩略图、页内搜索和行锚点」 | MD-04/05/06/07、SRC-01/02/03/04；查找测试与夹具（`find.txt`、`many.rs` 等）恢复 |
| 功能台账 / 文档 | 删除 search 大类（14→13 类、22→21 小类、93→88 功能点）；重建 `docs/features/README.md`；更新 README、docs/README、architecture、AGENTS 与各功能规范/夹具 README | `check-feature-map`、`check-doc-links` |

### 测试设计修正

原先把搜索当作 Markdown/编码/安全/归档/浏览/UI 等功能的顺带验证入口，导致删除搜索时牵连大量无关功能的测试。本次只删除这些测试中的搜索断言，保留各功能自己的覆盖；页内查找测试保留/恢复，不把搜索作为其它功能的测试入口。

## 3. 环境

- macOS（Darwin arm64）
- Rust 1.101.0（`rust-toolchain.toml`）
- Node.js v22.22.3
- 真实 `target/release/mirador` + Playwright/Chromium 集成环境
- 日期：2026-12-27

## 4. 命令与结果

| 验证 | 结果 |
|---|---|
| `npm --prefix web run typecheck` | 通过 |
| `cargo fmt --all --check` | 通过 |
| `cargo clippy --all-targets --locked -- -D warnings` | 通过 |
| `cargo test --locked` | **535 passed / 0 failed / 9 ignored** |
| `node tests/check-feature-map.mjs` | 13 大类 / 21 小类 / **88** 功能点 / **1377** 分支行 / **88** 场景 |
| `node tests/check-doc-links.mjs` | **1429** 条通过 |
| CSS / JS 基线 | 通过（chrome111） |
| `node tests/check-code-standards.mjs` | 生产 135 文件 / 测试 249 文件 / 生产函数 1785；超限 0 |
| `cargo audit` / `cargo deny check` | 通过 |
| 功能集成 | **88 features / 8595 assertions passed / 0 failed / 0 zero-assertion**，115.9s |
| `baseline-probe --profile=111` | PASS |
| 源码性能（100KB / 1MB / 10MB 文本、1MB Rust） | 149 / 77 / 173 / 150 ms，均在预算内 |
| 产物冒烟 | `PASS=7 FAIL=0` |
| `bash tests/run-all.sh` | **exit 0，`ALL LOCAL CHECKS PASSED`** |
| `node tests/visual-story.mjs` | 8 张截图 + 终端输出（`search-1440` 已删除） |

相对上一批次（表格列宽）：Rust 测试 `579 → 535`、功能断言 `9159 → 8595`、功能点 `93 → 88`、分支行 `1473 → 1377`、文档链接 `1483 → 1429`；代码规模生产 `138 → 135` 文件、测试 `266 → 249` 文件、生产函数 `1852 → 1785`。

## 5. 截图证据

证据目录：[`docs/testing/evidence/2026-12-27/remove-search/`](../evidence/2026-12-27/remove-search/)。

- [directory-1440.png](../evidence/2026-12-27/remove-search/directory-1440.png)：目录页顶栏无全局搜索入口。
- [document-1440.png](../evidence/2026-12-27/remove-search/document-1440.png)：文档页顶栏无 URL 搜索入口；主岛保留「搜索」查找动作（放大镜）与复制/下载/源码/导出动作。
- [document-390.png](../evidence/2026-12-27/remove-search/document-390.png)：移动端文档页无顶栏搜索，保留主岛查找动作。
- [source-1440.png](../evidence/2026-12-27/remove-search/source-1440.png)：源码页保留查找/软换行/复制动作与 minimap；无顶栏搜索。
- [settings-run-1440.png](../evidence/2026-12-27/remove-search/settings-run-1440.png)：运行单元设置页内容摘要为「预览上限与压缩包嵌套深度」，资源限制摘要不再含搜索。
- [settings-global-1440.png](../evidence/2026-12-27/remove-search/settings-global-1440.png)：全局设置页无搜索相关插件/字段。
- [empty-1440.png](../evidence/2026-12-27/remove-search/empty-1440.png)、[error-404.png](../evidence/2026-12-27/remove-search/error-404.png)：空态与错误页无顶栏搜索入口。
- 终端输出：`instances-120/80/60/40.txt`、`instances.tsv`、`instances.json`。
- 验收摘要：[run-all-summary.txt](../evidence/2026-12-27/remove-search/run-all-summary.txt)；生产代码扫描：[source-scan.txt](../evidence/2026-12-27/remove-search/source-scan.txt)。

## 6. 已知边界与未覆盖项

- **`/search` 现在是普通文件路径**：没有真实 `search` 文件/目录时返回 404；root 中真实存在 `search` 文件时按真实文件返回；`__mirador=search`、`q` 等参数被忽略；`POST /search` 走 fallback 返回 405 HTML 错误页。未保留 410/301 兼容跳转。
- **旧配置与旧命令**：旧 `settings.toml` 中的 `no_search`/`search_*` 按未知键忽略并在下次保存时丢弃；旧 `--search-*`/`--no-search` 由 clap 以未知参数拒绝；旧 `[plugins] ext-search-content = false` 没有迁移清理逻辑。
- **页内查找保留**：文档/源码页主岛仍有「搜索」（`#find-open`）与查找面板、`mark.find-hit`、格式化/高亮后重绑；轻量源码无查找入口与面板；`filetools` 岛继续承载复制、查找与面包屑返回。全文搜索的搜索页/顶栏/`/` 快捷键/结果高亮已删除。
- **历史记录保留**：本次之前的 CHANGELOG 历史条目、历史验收报告与证据截图按仓库规则保留为当时记录，其中仍包含已移除的全文搜索功能描述/界面；当前代码、规范、夹具、测试、当前文档与本次证据已无全文搜索功能。本次新增的 `docs/features/search`、搜索测试/夹具与 #237 搜索分页临时产物均已删除。
- 未运行 Windows CI 与 Linux 交叉编译；本地只按 `bash tests/run-all.sh` 完成 macOS 全量验收与产物冒烟。
