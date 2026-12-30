# 架构 A1 执行日志：服务端模块边界与循环依赖

- 任务：`task-15`（架构 A1 服务端模块边界重构，行为保持，不改测试/文档/共享脚本）
- 范围：仅 `src/server/**`、`src/server.rs`；另写入本日志 `.logs/audit/arch-a1-log.md`
- 约束遵守：
  - **未改** `src/server/settings_ui/**`（lead 并行做 A2 配置单一来源）；未改 `src/server/settings_ui.rs`（同属 settings_ui 边界，连带保留其 glob 出口）。
  - 未改 `tests/**`、`docs/**`、`web/**`、`AGENTS.md`、`CHANGELOG.md`、`tests/check-*.mjs`、`tests/run-feature.mjs`、`tests/feature-taxonomy.json`。
  - 未运行 `tests/run-all.sh`、未做全量集成/发布构建。未执行 `cargo fmt --all`（会改写 tests/ 与 settings_ui/**）——只对本次改动的 `src/server/**` 文件执行了 `rustfmt --edition 2024`。
- 基线（开始前）：`src/server/**` 有 32 处 `use super::*;`，另有 `src/server/settings_ui.rs:15` 的 `pub use super::*;`（合计 33 处 glob 出口）；`routing ↔ browse`、`browse ↔ archive_unlock` 两组循环仍在（`routing ↔ content` 已由 Wave 1 的 `format_route.rs` 打断）。基线 `cargo check --all-targets --locked` 通过。

## 1. 步骤与改动

### 步骤 1：抽出 `src/server/file_service.rs`（打断 `routing ↔ browse`）

- 新增 `src/server/file_service.rs`（193 行，全部显式导入），从 `src/server/routing.rs` 整体迁出：
  - `handle_file`（`pub(super)`）、`file_link_scene`（`pub(super)`）、`preflight_path`（`pub(super)`）、`FileRequest`/`FileRequest::not_found`、`handle_special_queries`、`serve_by_kind`、`browser_displays_mime`。
  - 行为保持：函数体原样迁移；`handle_file` 仅删除两个**原先就未使用**的形参 `_uri: &Uri`、`_archive_access: Option<&archive_unlock::ArchiveAccess>`（旧调用传 `None`/`Some(access)` 但函数体从未读取），因此同时去掉了 file_service 对 archive_unlock 与 Uri 的不必要依赖。
- 调用点更新：
  - `src/server/routing.rs`：`use super::file_service::{handle_file, preflight_path};`；`serve_root_target` 调 `handle_file` 时去掉 `uri` 与 `None` 实参（与新签名一致）。
  - `src/server/browse.rs`：`use super::file_service::handle_file;`，归档 `WalkKind::File` 分支同样更新调用。
  - `src/server/browse/rows.rs`：`file_link_scene` 改从 `super::super::file_service` 导入。
  - `src/server.rs`：声明 `mod file_service;`，移除 `use routing::{handle, handle_file}` 改为 `use routing::handle;`（`handle_file` 不再经 server.rs 的 glob 供子模块使用）；清理因迁移变为未使用的 `FetchKind/fetch_kind`、`html_document/offline_package/render_page/serve_raw`、`source_page` 导入。
- 依赖方向（新增）：`routing → file_service`、`browse → file_service`、`browse::rows → file_service`；`file_service → content/html_files/mime/page/source/url`，**不依赖 routing/browse/archive_***。`browse` 不再引用 `routing::handle_file` / `routing::file_link_scene`。

### 步骤 2：抽出 `src/server/archive_access.rs`（拆 access，打断 `browse ↔ archive_unlock` 的 access 半边）

- 新增 `src/server/archive_access.rs`（478 行，显式导入），从 `src/server/archive_unlock.rs` 整体迁出：
  - `ArchivePrompt`+`impl`、`CookieAction`、`ArchiveAccess`+`impl`（会话/授权/候选密码/撤销/`apply_cookie` 等）、`ARCHIVE_COOKIE`、`session_cookie`、`is_document_request`、`is_reload`、`referer_inside_archive`、`referer_path`、`apply_entry_gate`、`unlock_page`（解锁提示页 HTML）。
- `archive_unlock.rs` 只保留解锁端点自身：`archive_unlock_route`、`read_unlock_form`、`parse_unlock_form`、`decode_form_component`、`normalize_target/query`、`target_location`、`parse_query_map`、`unlock_form_error`、`unlock_response`、`unlock_attempt_error`、`unlock_attempt`、`MAX_*` 常量。
- 调用点更新：
  - `browse.rs`：`use super::archive_access::{ArchiveAccess, apply_entry_gate};`，`handle_archive` 直接调用 `apply_entry_gate`；删去旧 `archive_unlock::{self, ArchiveAccess}` 别名导入。
  - `archive_unlock.rs`：`use super::archive_access::{ArchiveAccess, ArchivePrompt, unlock_page};`；`use super::archive_walk::{load_archive, walk_archive};`（步骤 3 后）。
  - `server.rs`：声明 `mod archive_access;`。
- 依赖方向（新增）：`archive_access → page/url`（+ `archive`/`html_escape`），**不依赖 browse/archive_walk/archive_unlock/routing**。`browse → archive_access`；`archive_unlock → archive_access`。`browse` 不再引用 `archive_unlock`。

### 步骤 3：抽出 `src/server/archive_walk.rs`（拆 walk，完成 `browse ↔ archive_unlock` 断开）

- 新增 `src/server/archive_walk.rs`（355 行，显式导入），从 `src/server/browse.rs` 迁出：
  - `load_archive`（`pub(super)`）、`ExtractFailure`、`extract_archive_once`、`archive_error_response`、`WalkKind`（`pub(super)`）、`ArchiveWalk`（`pub(super)`，字段改 `pub(super)` 供 `browse`/`browse/archive_offline` 读取）、`WalkFault`、`walk_fault`、`walk_archive`（`pub(super)`）。
  - 行为保持：函数体原样迁移；`load_archive` 内原 `archive_unlock::unlock_page(...)` 改成直接调用从 `archive_access` 导入的 `unlock_page(...)`；`WalkFault` 的 doc/`#[derive(Clone, Copy)]` 随类型迁入（`browse.rs` 不留残留）。
- `browse.rs` 保留：`ArchiveView`/`archive_view_for`、`handle_archive`、`handle_archive_with_access`、`handle_archive_root`、`serve_archive_directory` 以及目录页（`list_dir*`、空态、模板、`rows`/`archive_notices`/`archive_offline` 子模块）。
- 调用点更新：
  - `browse.rs`：`use super::archive_walk::{ArchiveWalk, WalkKind, load_archive, walk_archive};`。
  - `archive_unlock.rs`：`load_archive`/`walk_archive` 改从 `archive_walk` 导入（不再经由 `browse`）。
  - `browse/archive_offline.rs`：`use super::super::archive_walk::ArchiveWalk;`；`offline_package_with_source` 改为显式导入 `super::super::content::offline_package_with_source`（去掉 `crate::server::content::` 绝对路径穿透）。
  - `server.rs`：声明 `mod archive_walk;`。
- 依赖方向（新增）：`archive_walk → archive_access/page/paths/url`（+ `archive`），**不依赖 browse/archive_unlock/routing**；`browse → archive_walk`；`archive_unlock → archive_walk`。`browse ↔ archive_unlock` 闭合环消失（`archive_unlock → archive_walk → archive_access` 单向）。

### 步骤 4：`src/server/**` 非 settings_ui 文件全部去掉 `use super::*;`（显式导入）

共转换 **21 个**原先含 `use super::*;` 的非 settings_ui 文件（含上面已改写的 routing/browse/archive_unlock/其子模块）：

| 文件 | 主要显式来源（摘要） |
|---|---|
| `src/server/paths.rs` | `axum::http::StatusCode`、`percent_encoding::percent_decode_str`、`std::path::{Path, PathBuf}` |
| `src/server/document.rs` | `crate::html_escape::escape_html` |
| `src/server/mime.rs` | `crate::{archive, encoding}`、`super::{FileInfo, IMAGE_EXT, Kind, PATH_SEGMENT_SET}`、`super::html_files`、`percent_encoding`、`tokio::io::AsyncReadExt` |
| `src/server/url.rs` | `crate::roots::{RootEntry, RootSet}`、`super::mime::encode_path`、`percent_encoding::percent_decode_str` |
| `src/server/tls.rs` | `anyhow::Context`、`axum::serve::Listener`、`rustls::pki_types::pem::PemObject`、`tokio::io::{AsyncReadExt, AsyncWriteExt}`、`super::addr::format_addr` |
| `src/server/root_page.rs` | `super::document`、`super::page::appearance_pop_html`、`super::http::html_response`、`super::mime::encode_path`、`super::{AppState, csp_header, random_nonce}`、`crate::{html_escape, roots}` |
| `src/server/dirzip.rs` | `super::http::{file_response, json_response, plain_error}`、`super::mime::content_disposition`、`super::page::error_page`、`super::url::RequestRoot`、`super::AppState`、`walkdir::WalkDir`、`tokio_util::io::ReaderStream` 等 |
| `src/server/content.rs` | `crate::{encoding, render::render_markdown_mounted}`、`super::dirzip::serve_dir_zip_token`、`super::html_files`、`super::http::{file_response, json_response, plain_error}`、`super::mime::{apply_charset, content_disposition, content_type_with_charset, raw_mime, read_prefix}`、`super::page::{Page, PageAction, PageHead, PageKind, PageMeta, error_page, html_page, page_crumbs}`、`super::{AppState, CacheEntry, FileInfo, Kind, SVG_SANDBOX_CSP, format_mtime, format_size}` |
| `src/server/source.rs` | `crate::{encoding, html_escape, plugin::{FormatEngine, FormatProvider}}`、`super::content::serve_file`、`super::page::{...}`、`super::{AppState, CHUNKED_SOURCE_THRESHOLD, FileInfo, Kind, SOURCE_CHUNK_LINES, format_mtime, format_size}`、`std::fmt::Write` |
| `src/server/app_shell.rs` | `crate::{archive, html_escape}`、`super::document`、`super::html_files`、`super::http::html_response`、`super::mime::{classify, is_text_ext, is_text_name}`、`super::page::{PageKind, gap_crumb_html, instance_info_html, page_crumbs, topbar_html}`、`super::paths::resolve_path`、`super::url::{RequestRoot, ResolvedRoute, RouteTarget}`、`super::{AppState, Kind, csp_header, random_nonce}` |
| `src/server/boot.rs` | `crate::{assets, cli, instance, limits, plugin, roots, settings}`、`super::addr::format_addr`、`super::tls::TlsListener`、`super::{AppState, RunOutcome, RunningState, RuntimeSettings, RuntimeSnapshot, app, format_size, random_nonce}` |
| `src/server/nav.rs` | `crate::archive`、`super::html_files`、`super::media_files`、`super::mime::{is_text_ext, is_text_name}`、`super::page::error_page`、`super::routing::handle`、`super::url::{RouteTarget, UrlSpace, resolve_route}`、`super::{AppState, IMAGE_EXT, internal_marker}`、`serde::Serialize` 等 |
| `src/server/routing.rs` | `crate::archive`、`super::app_shell`、`super::browse::{handle_archive, list_dir}`、`super::dirzip::directory_zip`、`super::file_service::{handle_file, preflight_path}`、`super::http::{json_response, redirect}`、`super::page::{PagePayload, error_page}`、`super::paths::{decoded_path_ends_with_slash, resolve_path}`、`super::root_page`、`super::url::{RequestRoot, ResolvedRoute, RouteTarget, resolve_route}`、`super::AppState`、`serde::Serialize` |
| `src/server/browse.rs` | `crate::archive::{self, ArchiveRequest, Extracted}`、`crate::html_escape::escape_html`、`super::archive_access::{ArchiveAccess, apply_entry_gate}`、`super::archive_walk::{ArchiveWalk, WalkKind, load_archive, walk_archive}`、`super::content::serve_file`、`super::dirzip::directory_zip`、`super::file_service::handle_file`、`super::http::redirect`、`super::mime::classify`、`super::page::{Page, PageAction, PageKind, PageMeta, error_page, gap_crumb_html, html_page, icon, island_head_html, page_crumbs}`、`super::url::RequestRoot`、`super::{AppState, format_size}` |
| `src/server/browse/rows.rs` | `crate::{file_icons, html_escape}`、`super::super::file_service::file_link_scene`、`super::super::html_files`、`super::super::media_files`、`super::super::page::icon`、`super::super::url::RequestRoot`、`super::super::{format_mtime, format_size}` |
| `src/server/browse/archive_offline.rs` | `super::super::archive_walk::ArchiveWalk`、`super::super::content::offline_package_with_source`、`super::super::mime::classify`、`super::super::url::RequestRoot`、`super::super::{AppState, Kind}` |
| `src/server/browse/archive_notices.rs` | `crate::html_escape::escape_html`、`super::super::page::icon`、`super::ArchiveView` |
| `src/server/archive_unlock.rs` | `crate::archive::{self, ArchiveRequest}`、`super::archive_access::{ArchiveAccess, ArchivePrompt, unlock_page}`、`super::archive_walk::{load_archive, walk_archive}`、`super::http::{json_response, see_other, text_response}`、`super::mime::encode_path`、`super::page::error_page`、`super::routing::handle`、`super::url::{RequestRoot, RouteTarget, resolve_route}`、`super::{AppState, internal_marker}` |
| `src/server/page.rs` | `axum::http::StatusCode`、`axum::response::Response`、`serde::Serialize`、`crate::html_escape::escape_html`、`super::document::{DocumentHead, asset_href, document_head}`、`super::http::html_response`、`super::url::{RequestRoot, UrlSpace}`、`super::{AppState, csp_header, random_nonce}` |
| `src/server/settings_help.rs` | `crate::html_escape::escape_html`、`super::page::icon` |
| `src/server/settings_runtime.rs` | `crate::{html_escape, roots::{RootMap, RootSet}}`、`super::page::icon`、`super::{RuntimeSnapshot, StoredSettings}` |
| `src/server/archive_access.rs` | `crate::archive::{self, ArchiveRequest}`、`crate::html_escape::escape_html`、`super::page::{Page, PageKind, error_page, gap_crumb_html, html_page, icon, page_crumbs}`、`super::url::{RequestRoot, UrlSpace}`、`super::AppState` |
| `src/server/archive_walk.rs` | `crate::archive::{self, ArchiveRequest, Extracted}`、`super::archive_access::{ArchiveAccess, unlock_page}`、`super::page::{error_page, error_page_titled}`、`super::paths::decoded_path_ends_with_slash`、`super::url::RequestRoot`、`super::AppState` |

- `src/server.rs` 同步清理因显式导入而变为未使用的导入（`routing::handle_file`、`browse::{handle_archive,list_dir}`、`content::{...}` 多余项、`paths::*`、`mime::*`、`url::*`、`serde::Serialize`、若干 crate 导入等）；仅保留 `server.rs` 自身及仍为 settings_ui glob 链提供名称的导入（`format_addr`、`shutdown_signal`、`escape_html`、`error_page`、`icon` 等）。应用路由注册与 `AppState` 结构未改。
- 未改的文件：`src/server/settings_ui.rs`（`pub use super::*;`）与 `src/server/settings_ui/` 下 11 个文件（均仍 `use super::*;`）。原因：任务明确禁止改动，lead 并行 A2；共 **12 处 glob 出口**保留（目标 0 的剩余部分）。

### 步骤 5：新增 `src/server/addr.rs`（消除显式导入暴露出的 `boot ↔ tls` 环）

- 显式导入后依赖图显示 `boot → tls`（`TlsListener`）且 `tls → boot`（`format_addr`，原先都经 `server.rs` glob 掩盖）。
- 把 `format_addr` 从 `boot.rs:255` 抽到新 `src/server/addr.rs`（14 行）；`boot.rs`、`tls.rs` 都从 `super::addr::format_addr` 导入；`server.rs` 声明 `mod addr;` 并 `use addr::format_addr;`（`settings_ui/form.rs` 仍通过既有 `pub use super::*` 链取得 `format_addr`，因此 **未改 settings_ui**）。
- `boot.rs` 不再导出 `format_addr`；`tls.rs` 不再依赖 `boot`。

## 2. 最终依赖方向与循环检查

静态扫描（解析 `use`、`super::`/`crate::server::` 限定路径、模块声明；忽略根 `server` 装配节点）结果：

- 目标三组循环：
  - `routing ↔ content`：**已断**（`routing` 不依赖 `content`；`content` 不依赖 `routing`；`format_route → routing` 单向兜底）。
  - `routing ↔ browse`：**已断**。`routing → browse`（`handle_archive`、`list_dir`）单向；`browse` 不再依赖 `routing`（经 `file_service`/`archive_walk`/`archive_access`）。
  - `browse ↔ archive_unlock`：**已断**。`browse → archive_access`、`browse → archive_walk`；`archive_unlock → archive_access`、`archive_unlock → archive_walk`；`archive_walk → archive_access`；`browse` 不依赖 `archive_unlock`。
  - 额外：`boot ↔ tls`：**已断**（两者 → `addr`）。
- 关键边（最终）：
  - `routing → app_shell, browse, dirzip, file_service, http, page, paths, root_page, url`
  - `browse → archive_access, archive_walk, browse::{archive_notices, archive_offline, rows}, content, dirzip, file_service, http, mime, page, url`
  - `archive_unlock → archive_access, archive_walk, http, mime, page, routing, url`
  - `archive_access → page, url`
  - `archive_walk → archive_access, page, paths, url`
  - `file_service → content, html_files, mime, page, source, url`
  - `format_route → http, routing`
  - `content → dirzip, html_files, http, mime, page, url`
  - `source → content, page, url`；`app_shell → document, html_files, http, mime, page, paths, url`；`nav → html_files, media_files, mime, page, routing, url`；`dirzip → http, mime, page, url`；`url → mime`
- 非 settings_ui 模块中**无循环**。
- **仍存在 1 个 pre-existing 环（未触碰，属 settings_ui 范围）**：
  - `asset_routes → settings_ui → asset_routes`：`src/server/asset_routes.rs:213` 调 `super::settings_ui::settings_not_found_response(false)`；`src/server/settings_ui.rs:7` 调 `super::asset_routes::with_settings_assets`。
  - 未在本次修掉的原因：`settings_ui.rs` / `settings_ui/process.rs` 均在禁止改动的 settings_ui 边界内。建议 lead 在 A2/后续把共享 404 响应 helper 移到 `http.rs`/`page.rs`（`settings_not_found_response` 目前只是 `plain_error(NotFound, "页面不存在", is_head)`），或把 `with_settings_assets` 注册从 `asset_routes` 移到 settings 侧；随后此环可消。

### `use super::*;` 计数

| 时点 | 非 settings_ui | settings_ui 范围 | 合计 |
|---|---:|---:|---:|
| 开始 | 21 | 11（+ `settings_ui.rs` 的 `pub use super::*`=1） | 33 |
| 完成 | **0** | **12**（11 个 `use super::*;` + 1 个 `pub use super::*;`） | **12** |

残留清单（全部位于 settings_ui 范围）：
`src/server/settings_ui.rs:15`（`pub use super::*;`）、`settings_ui/editor.rs:1`、`form.rs:1`、`form_helpers.rs:1`、`formatter_validate.rs:8`、`global.rs:10`、`page_form.rs:1`、`plugins.rs:1`、`process.rs:1`、`roots.rs:9`、`save.rs:1`、`save_form.rs:1`。

## 3. 验证结果

| 检查 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `cargo check --all-targets --locked` | 通过，0 warning / 0 error |
| Clippy | `cargo clippy --all-targets --locked -- -D warnings` | 通过（exit 0，无 warning） |
| 格式（本次文件） | `rustfmt --edition 2024 <本次改动的 25 个 src/server 文件>` | 完成 |
| 全仓 fmt 现状 | `cargo fmt --all --check` | 本次改动的 `src/server/**` 均无 diff；最后一次检查仅剩 `tests/unit/ui/interaction/ui_10_assets.rs` 的 diff（其他代理随后编辑的测试文件，非本次）；此前一次全仓检查为 exit 0 |
| 单元测试（12 个类别） | `cargo test --locked --test unit_archives --test unit_browse --test unit_export --test unit_media --test unit_security --test unit_ui --test unit_markdown --test unit_source --test unit_runtime --test unit_plugins --test unit_encoding --test unit_delivery` | 全绿：archives 53、browse 56、delivery 16、encoding 18、export 16、markdown 74、media 23、plugins 65、runtime 85、security 30、source 16、ui 77；合计 **529 passed / 0 failed** |
| 单元测试（settings） | `cargo test --locked --test unit_settings` | **63 passed / 0 failed / 1 ignored**（ignored 为既有 `config::isolated_env` helper，非本次引起） |
| 源码契约 | `node tests/check-source-contracts.mjs` | `source contracts OK (471 checks)`（PASS；无需为本次拆分改契约/测试） |
| 代码规模 | `node tests/check-code-standards.mjs` | 生产文件/函数全部通过；唯一报错是 `tests/integration/plugins/format.mjs` 1,522 行 > 1,500（**Wave 2 代理正在编辑的测试文件，与本次 src 改动无关**）；新增/改动生产函数最大 `html_page` 142 行（<150），最大生产文件仍为 `page.rs` 863 行（<1000） |

- 说明：中途首次 `unit_archives` 出现 1 条失败 `cli_depth_flag_accepts_one_to_five_and_rejects_zero_six_and_text`；核对为 Wave 2 代理 22:31 正在编辑 `tests/unit/archives/browse/arc_02_nested_depth.rs` 导致的测试文案断言（`-1` 参数 clap 错误文案）问题，与本次只读拆分无关；该文件更新后复跑已 53/53 通过。
- 未运行：`tests/run-all.sh`、release 构建、集成场景（按任务约定由 lead 统一跑；且 Wave 2 正在修改 tests/integration）。
- 未改动 `tests/**`、`docs/**`、`web/**`、`AGENTS.md`、`CHANGELOG.md`、check 脚本；`git status` 中本次新增 4 文件：`src/server/file_service.rs`、`src/server/archive_access.rs`、`src/server/archive_walk.rs`、`src/server/addr.rs`。

## 4. 给 lead 的依赖门禁建议（建议加入禁止项）

在依赖方向门禁中建议禁止（除现有规则外）：

- `use super::*` / `pub use super::*`：`src/server/**` 与 `src/server.rs` 子模块中数量应为 0（当前仅允许 settings_ui 的 12 处白名单，A2 完成后清零）；对新增 `use super::*` 直接失败。
- 禁止反向边：
  - `content → routing`、`content → browse`（当前无）
  - `browse → routing`、`browse → archive_unlock`、`browse/rows → routing`
  - `archive_unlock → browse`
  - `archive_walk → browse | archive_unlock | routing`
  - `archive_access → browse | archive_walk | archive_unlock | routing`
  - `file_service → routing | browse | archive_unlock | archive_walk | archive_access`
  - `routing → content | format_route`（当前 `routing → content` 已无；`format_route → routing` 是允许的兜底方向）
  - `boot → tls` 只允许 `boot → addr, tls` 的实现依赖；禁止 `tls → boot`（`tls → addr` 允许）
  - `settings_ui → asset_routes` 与 `asset_routes → settings_ui` 至少禁止一侧（建议先由 lead 拆 `asset_routes → settings_ui` 的 404 helper 依赖，再把双向都禁掉）
- 允许的装配边：`server`（根）→ 任意子模块；`routing → {app_shell, browse, dirzip, file_service, page, paths, root_page, url}`；`archive_unlock → routing`（marker 不匹配时回退到 `handle`）；`format_route → routing`；`nav → routing`；`settings_ui` 与 `asset_routes` 的现有边待 A2 处理后收紧。
- 另可检查：`src/server/settings_ui/**` 之外不得再出现 `crate::server::<module>` 的跨层绝对路径穿透（本次已清除 `archive_offline` 的一处 `crate::server::content::`，改为显式导入；`archive_access`/`archive_walk`/`file_service` 均使用 `super::...` 显式路径）。

## 5. 需要 lead 同步的规范/文档实现入口路径清单

> 本次只改生产代码，未改任何文档/规范；以下为按 `docs/features`、`docs/architecture.md`、`AGENTS.md` 现有引用核对出的需同步项（历史 `docs/testing/evidence/**`、`docs/testing/reports/**` 为历史存档，建议保持不动）。截至本日志完成时，`docs/architecture.md` 与 `docs/features/**` 中**尚未出现**对 `file_service`/`archive_access`/`archive_walk`/`addr` 的引用（其他代理对 docs 的并发修改未覆盖这些模块），因此 §5.2/§5.3 的同步仍待 lead 执行。

### 5.1 结构说明

- `docs/architecture.md`
  - `:24`：`src/server/routing.rs` 现在只做「入口解码/目标解析（resolve_scoped_target）/归档探测/目录-文件分派（serve_root_target）/`X-Mirador-Page` 响应信封/壳旁路」；「特殊 query（`export/offline`）、`raw/download/view`、`handle_file`、`preflight_path`、`file_link_scene`」已迁至 `src/server/file_service.rs`。建议同时补：`src/server/archive_access.rs`（解锁会话/访问门/提示页）、`src/server/archive_walk.rs`（归档加载/遍历/错误分类）、`src/server/addr.rs`（监听地址格式化）、`src/server/format_route.rs`（已有 `:35` 描述）。
  - `:37`（目录）：`browse.rs` 现在只保留归档入口/目录页/模板（`handle_archive*`、`serve_archive_directory`、`archive_view_for`、`list_dir*`、空态）；归档遍历/加载/API 错误在 `archive_walk.rs`；`rows.rs` 改从 `file_service` 获取 `file_link_scene`。
  - `:25`/`:41` 等如提及 `archive_unlock.rs` 的 `ArchiveAccess`/`unlock_page`/`apply_entry_gate`，应改指 `src/server/archive_access.rs`；`archive_unlock.rs` 仅保留解锁 POST 路由与表单/响应。
  - `:29` 附近若描述 starter/TLS，`format_addr` 已从 `boot.rs` 移到 `addr.rs`。
- `AGENTS.md` 代码地图（可选同步，非本次范围）：
  - `archives` 行：`browse.rs 归档分支` 可补 `archive_walk.rs`；`archive_unlock.rs` 可补 `archive_access.rs`。
  - `security` 行：`routing` 现只负责入口分派；文件分发在 `file_service.rs`。

### 5.2 规范「实现入口」中引用了被移动符号的文档（必须更新路径/符号归属）

| 规范 | 现状中提到的已移动符号 | 新归属 |
|---|---|---|
| `docs/features/archives/browse/ARC-01.md` | `walk_archive`（browse.rs） | `src/server/archive_walk.rs`（`browse.rs` 保留 `handle_archive`/`handle_archive_root`/`serve_archive_directory`） |
| `docs/features/archives/browse/ARC-02.md` | `walk_archive`、`WalkKind`、`ArchiveWalk`（browse.rs） | `src/server/archive_walk.rs` |
| `docs/features/archives/browse/ARC-03.md` | `archive_error_response`、`load_archive`（browse.rs） | `src/server/archive_walk.rs` |
| `docs/features/archives/browse/ARC-04.md` | `walk_archive`（browse.rs） | `src/server/archive_walk.rs` |
| `docs/features/archives/browse/ARC-05.md` | `ArchiveAccess`、`unlock_page`、`apply_entry_gate`、`referer_inside_archive`、`archive_error_response`、`load_archive` | 拆到 `src/server/archive_access.rs`（前四者）、`src/server/archive_walk.rs`（后两者）；`archive_unlock.rs` 保留 `read_unlock_form`/`normalize_target/query`/`unlock_response`/`unlock_attempt_error`/`archive_unlock_route` |
| `docs/features/archives/browse/ARC-06.md` | `handle_file`、`serve_by_kind`、`handle_special_queries`（routing.rs） | `src/server/file_service.rs` |
| `docs/features/browse/directory/BRW-06.md` | `handle_file`、`serve_by_kind`（routing.rs） | `src/server/file_service.rs` |
| `docs/features/encoding/detect/ENC-01.md` | `handle_file`（routing.rs） | `src/server/file_service.rs`（并更新归档 `/bundle.zip/*` 入口说明） |
| `docs/features/encoding/detect/ENC-02.md` | `handle_file`（routing.rs）；`browse.rs` 归档 | `src/server/file_service.rs` |
| `docs/features/export/web/EXP-01.md` | `handle_special_queries`（routing.rs） | `src/server/file_service.rs` |
| `docs/features/markdown/document/MD-07.md` | `handle_file`、`serve_by_kind`（routing.rs） | `src/server/file_service.rs` |
| `docs/features/markdown/render/MD-04.md` | `serve_by_kind`（routing.rs） | `src/server/file_service.rs` |
| `docs/features/runtime/cli/RUN-06.md` | `format_addr`（boot.rs） | `src/server/addr.rs`（`boot.rs` 仍负责启动顺序/绑定/横幅） |
| `docs/features/security/boundary/SEC-05.md` | `handle_special_queries`、`serve_by_kind`（routing.rs） | `src/server/file_service.rs` |
| `docs/features/security/http/SEC-06.md` | `handle_file`、`serve_by_kind`、`handle_special_queries`（routing.rs） | `src/server/file_service.rs` |
| `docs/features/security/http/SEC-07.md` | `handle_file`（routing.rs） | `src/server/file_service.rs` |
| `docs/features/security/http/SEC-09.md` | `ArchiveAccess`（archive_unlock.rs） | `src/server/archive_access.rs`（Cookie `Secure` 逻辑随 `ArchiveAccess` 迁走） |

### 5.3 规范中仍引用旧文件位置/职责（建议顺带同步，不阻塞）

这些文档提到 `src/server/routing.rs` / `browse.rs` / `archive_unlock.rs` 但未直接点名已移动符号，更新时按上表拆分即可：
`docs/features/security/boundary/SEC-03.md`、`SEC-04.md`、`SEC-08.md`、`SEC-10.md`；`docs/features/plugins/host/PLG-02.md`；`docs/features/markdown/render/MD-01.md`；`docs/features/source/view/SRC-01.md`、`SRC-03.md`；`docs/features/browse/nav/BRW-07.md`；`docs/features/browse/directory/BRW-09.md`；`docs/features/ui/interaction/UI-11.md`、`UI-12.md`；`docs/features/archives/browse/ARC-01.md` 中 `routing.rs` 归档检测入口（现 `routing.rs` 只做 `archive::detect` 分派，逐文件分发在 `file_service.rs`）。

### 5.4 无需同步的测试/契约

- `tests/check-source-contracts.mjs`（471 checks）已通过，未因本次拆分失效；`tests/unit/**` 未引用被移动文件的源码路径（除 settings_ui 的既有 `include_str!`，本次未改）。
- Wave 1 已同步的 `format_route` 相关文档（`docs/architecture.md:35`、`PLG-07.md` 等）本次未再改。
- 建议 lead 在最终报告/CHANGELOG 中记录：`src/server/**` 非 settings_ui 的 `use super::*` 33→12（剩余全部 settings_ui，待 A2）；三组目标循环消失；新增模块 `file_service.rs`/`archive_access.rs`/`archive_walk.rs`/`addr.rs`。

## 6. 遗留项与后续交接

1. **settings_ui 12 处 glob 出口未转换**（11 个 `use super::*;` + `settings_ui.rs:15` 的 `pub use super::*;`）：均为 lead A2/后续工作范围。转换后 `server.rs` 中为 settings_ui glob 链保留的导入（`use addr::format_addr;`、`use boot::shutdown_signal;`、`use crate::html_escape::escape_html;`、`use page::{error_page, icon};` 等）可再评估清理；当前保留它们是为了让 `settings_ui/form.rs` 等现有代码不改而可编译。
2. **pre-existing `asset_routes ↔ settings_ui` 环**（见 §2）：未在本次修复，原因是不改 settings_ui 范围。建议 lead 将 `settings_not_found_response` 抽到共享层或把 `with_settings_assets` 的注册移入 settings 侧；`settings_ui.rs:7` 与 `asset_routes.rs:213` 是两处端点。
3. **`file_service::handle_file` 签名**删掉了原 `_uri`/`_archive_access` 未使用参数（调用点已更新；均为 `pub(super)` 私有 API，无外部/测试直接调用）。若 lead 希望保留签名以兼容后续 A5 的 URL/会话重构，可再加回，但当前无调用者需要。
4. **未跑全量/集成**：按任务约定留给 lead；本次已验证 `cargo check`、`cargo clippy -D warnings`、13 个单元测试目标全绿、源码契约通过、代码规模生产侧通过。`tests/integration/plugins/format.mjs` 1,522 行超限与 `cargo fmt --all --check` 的 tests 剩余 diff 属于 Wave 2 并行改动（非本次）。
5. 若 lead 加入依赖门禁，按 §4 的禁止边清单即可；当前 `archive_unlock → routing`、`nav → routing`、`format_route → routing` 是允许的回退/入口方向，不要误判为环。
