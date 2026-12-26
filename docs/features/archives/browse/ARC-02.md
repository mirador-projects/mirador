---
id: ARC-02
fixture: tests/fixtures/archives/browse/ARC-02
unit: tests/unit_archives.rs::browse::arc_02_nested_depth
integration: tests/integration/archives/browse.mjs
---

# ARC-02 嵌套深度、惰性展开与页面提示

## 行为

嵌套归档按路径段逐层进入：最外层归档算第 1 层，`--archive-max-depth` 允许 1–5，默认 2。只要当前层数小于上限，路径中遇到的归档文件（ZIP 家族/tar/7z）就作为下一层虚拟根；到达上限后，归档文件回到普通文件：无尾斜杠 URL 内联返回 ZIP/tar 字节、`?download=1` 返回附件；`/deep.zip/` 与任何更深路径 404。`--archive-max-depth 0/6` 被 CLI 拒绝并指名参数。

进入嵌套层是惰性的：只有路径确实下探到内层归档时才提取该层；外层列目录不触碰内层归档，内层损坏/越界/超预算只影响该内层请求，外层与兄弟条目仍可预览。每层独立使用同一组 `--archive-*` 预算、统一的归档根内链接规则（见 ARC-04）与按归档路径隔离的密码；链接/跳过计数与深度提示在目录页合并。内层提取时，请求持有从最外层到当前层的全部 `Arc<Extracted>`，缓存淘汰不会删除仍被祖先链引用的解压目录。

虚拟目录页在“当前层已达到上限且目录中存在可识别的归档文件”时显示 `archive-depth-notice`（标题“已达到最深嵌套层”，正文“已达到压缩包最大嵌套层数（N 层）；此目录中的压缩包按普通文件提供下载。”）；`at_limit` 目录中的归档行不再带 `data-loading-scene="extract"`，普通文件行仍带 `extract`。目录页与文件行的面包屑、`../` 相对链接、下载文件名都按完整虚拟路径重写；嵌套目录的文件夹打包使用缓存子树与前缀（ARC-06）。

归档内搜索 scope 回退：`/search?__mirador=search&q=...&dir=<虚拟路径>` 因虚拟目录不是真实可搜索目录而 302 到去掉 `dir` 的全局搜索 URL（`cursor` 保留）；归档页面顶栏搜索无 `name="dir"` 输入，`search-open` 指向 `/search?__mirador=search`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 默认深度 2 | `/nested.zip/inner.zip/`、`/nested.zip/inner.zip/deep.zip` | 内层可进、显示 2 层提示；`deep.zip` 内联普通文件、`?download=1` 附件；`deep.zip/` 与更深 404 | 单元 + 集成 |
| 深度 1 | `--archive-max-depth 1` | 外层根显示 1 层提示；`inner.zip` 内联 ZIP、`inner.zip/` 与 `note.md` 404；归档行无 extract | 单元 + 集成 |
| 深度 3 | `--archive-max-depth 3` | `deep.zip/` 可进、`deep.md` 渲染且 `../note.md` 回到 inner；`deeper.zip` 为边界 | 单元 + 集成 |
| 深度 4 | `--archive-max-depth 4` | `deeper.zip/` 可进、`deepest.zip` 为边界 | 单元 |
| 深度 5 | `--archive-max-depth 5` | `deepest.zip/` 可进、`beyond.zip` 为边界；第 6 层路径 404；第 2 层无深度提示 | 单元 + 集成 |
| 深度参数校验 | `--archive-max-depth 0`/`6`/非数字 | CLI 退出非 0，错误指名 `--archive-max-depth` | 单元 + 集成 |
| 惰性展开 | `lazy-broken.zip` 外层列 `bad.zip`/`inner.zip` | 外层 200；进入 `bad.zip/` 才 400 损坏；`inner.zip` 正常；外层仍可用 | 单元 + 集成 |
| 嵌套容器 URL | `/nested.zip/inner.zip`、`?raw=1`、`?download=1` | 301 到带斜杠（查询保留）；下载为内层附件；`/` 列内层 | 单元 + 集成 |
| 嵌套方向 | `nested-tar.zip/inner.tar.gz/`、`sample.tar/inner.zip/` | ZIP→tar.gz 与 tar→ZIP 同一遍历；tar 条目/下载/渲染正常 | 单元 + 集成 |
| 每层预算 | `/nested-budget.zip/big.tar/` | 外层 200；内层 413，保留 100 MB 具体上限、返回操作 | 单元 + 集成 |
| 每层路径安全 | `/evil-nested.zip/inner-evil.zip/` | 外层 200；内层 400 越界路径；外层可继续预览 | 单元 + 集成 |
| 每层链接边界 | `/nested-links.zip/inner-links.zip/` | 越界链接（`/etc/passwd`）与特殊条目跳过：外层跳过 1（链接 1）；内层合并跳过 3（链接 2、特殊 1）；无 link notice | 单元 + 集成 |
| 每层密码 | `/plain-outer-encrypted.zip/` 与 `/inner.zip/` | 外层零接触；内层提示 `inner.zip`，取消回外层根，未解锁不泄漏 `inner.md` | 单元 + 集成 |
| 祖先树存活 | `cache_bytes=1` 下访问 `/nested.zip/inner.zip/note.md` | 请求期间祖先层不被淘汰；嵌套条目/图片/子目录均 200 | 单元 |
| 面包屑与 `../` | `/nested.zip/inner.zip/docs/a.md`、depth 3 `deep.md` | 每层 crumb 链接齐全；`../note.md` 重写为 inner 下路径 | 单元 + 集成 |
| 下载名 | 嵌套文件/容器/目录打包 | 附件 basename 为条目名/内层归档名；打包为 `docs.zip`/`sub.zip` | 单元 + 集成 |
| 搜索 scope 回退 | `/search?...&dir=nested.zip%2Finner.zip` | 302 去 `dir`；`cursor` 保留；归档页无 `dir` 输入 | 单元 + 集成 |
| 浏览器嵌套导航 | 点击 `inner.zip` 行、`note.md` 行 | 落内层根、提示可见、`deep.zip` 行无 extract；Markdown 图片加载；crumb 链正确 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/archives/browse/ARC-02/README.md`](../../../../tests/fixtures/archives/browse/ARC-02/README.md)（`nested.zip` 6 层链、`nested-tar.zip`、`sample.tar`、`nested-budget.zip`、`evil-nested.zip`、`nested-links.zip`、`plain-outer-encrypted.zip`、`lazy-broken.zip`）。
- 单元测试：`tests/unit_archives.rs::browse::arc_02_nested_depth`，覆盖默认/1–5 深度矩阵、边界文件、惰性失败、每层预算/安全/链接/密码、祖先树缓存、面包屑/下载名、搜索 scope 回退。
- 集成测试：[`tests/integration/archives/browse.mjs`](../../../../tests/integration/archives/browse.mjs) 的 `ARC-02`，真实二进制与 `--archive-max-depth 1/3/4/5` 启动验证边界、CLI 拒绝 0/6、惰性/预算/越界/链接跳过计数/密码页面、搜索 302，并用 Chrome 验证嵌套目录/文档导航与图片加载。
- 实现入口：[`src/server/browse.rs`](../../../../src/server/browse.rs)（`walk_archive` 层遍历与 `WalkKind::{Dir,File,Container}`、`archive_view_for`、`ArchiveWalk.layers` 防淘汰、`serve_archive_directory`、`archive_at_limit`）；[`src/server/browse/archive_notices.rs`](../../../../src/server/browse/archive_notices.rs)（深度/跳过提示合并）；[`src/server/browse/rows.rs`](../../../../src/server/browse/rows.rs)（`archive_at_limit` loading scene）；[`src/cli.rs`](../../../../src/cli.rs)（深度范围）；[`src/server/search.rs`](../../../../src/server/search.rs)（scope 回退与 `page_search_dir`）；[`src/server/page.rs`](../../../../src/server/page.rs)（面包屑）。

## 已知边界

- 深度上限只在列目录时触发提示：只有当前目录确实含有被识别的归档文件才出现 `archive-depth-notice`；没有归档文件的目录即使位于上限也不显示。
- `--archive-max-depth` 也保存在运行单元 `settings.toml` 并可由设置页/limits 类维护；本功能点只验证 CLI 启动与当前运行行为，不重复覆盖设置页表单（见 settings/limits 规范）。
- 单元通过 `AppState::with_archive_max_depth` 覆盖深度 4；集成用 `--archive-max-depth 1/3/4/5` 真实启动重复关键分支。
- 本功能点只断言加载场景标记（`data-loading-scene="extract"` 的有无），不重复测 loading 卡片动画/防闪烁时延（由 UI 相关功能点覆盖）。
- 嵌套搜索 scope 回退对 `dir` 值是虚拟路径或不存在目录都生效；真实目录 scope 仍按普通搜索页处理。
- 集成中 `plain-outer-encrypted.zip` 只验证外层零接触、内层提示与取消目标；完整解锁/会话/刷新/嵌套密码流程见 ARC-05。
- 嵌套链接计数按 `nested-links.zip` 实际结构断言：外层 `outer-link -> /etc/passwd`（跳过 1），内层 `leak -> /etc/passwd` + `pipe`（累计链接 2、特殊 1）；绝对/越界链接不物化，因此 `leak` 与内层 `pipe` 均 404，不再读取宿主 `/etc/passwd`。
