# 架构 A3a 执行日志：路径安全策略单一实现（path_policy）

- 任务：`task-20`（对应 arch-backend F-04 前半）
- 范围（实际改动文件，均在允许清单内）：
  - 新增 `src/path_policy.rs`（334 行，表驱动友好的纯策略模块）
  - `src/lib.rs`（`pub mod path_policy;`）
  - `src/server/paths.rs`、`src/server/archive_walk.rs`、`src/server/archive_access.rs`、`src/server/nav.rs`、`src/server/archive_unlock.rs`（仅路径校验调用）
  - `src/archive/extract.rs`、`src/offline.rs`
  - 本日志 `.logs/audit/arch-a3-path-log.md`
- 未改动：`tests/**`、`docs/**`、`web/**`、其他 `settings_ui`、`file_service.rs`、`format_route.rs`、`src/archive.rs`（`safe_entry_path` 公开 re-export 不变）。未跑集成/全量。

## 1. 新增 `src/path_policy.rs` 的 API

```rust
pub enum ColonPolicy { Allow, RejectOnWindows, Reject }
pub struct RelRules { reject_empty_segments, reject_dot, reject_absolute, reject_newlines, colon }
impl RelRules { OFFLINE, NAVIGATION, ARCHIVE_ENTRY, UNLOCK_TARGET }
pub enum RelError { Empty, Illegal, Absolute, Traversal, Colon }
pub fn normalize_rel(rel: &str) -> Result<Vec<String>, RelError>             // 默认 OFFLINE 严格策略
pub fn normalize_rel_with(rel: &str, rules: RelRules) -> Result<Vec<String>, RelError>
pub enum ArchiveEntryError { IllegalPath, OutsidePath, EmptyPath }
pub fn archive_entry_path(name: &str, allow_root_dir: bool) -> Result<Option<PathBuf>, ArchiveEntryError>
pub enum ResolveError { Escape, NotFound, Outside }
pub fn is_contained(canonical: &Path, root_canon: &Path) -> bool            // 唯一的 starts_with 包含判定
pub fn resolve_under(root: &Path, rel: &str) -> Result<PathBuf, ResolveError>          // 同步，std canonicalize
pub async fn resolve_under_async(root: &Path, rel: &str) -> Result<PathBuf, ResolveError> // HTTP 用，tokio canonicalize
pub fn symlink_target_within_root(rel: &Path, target: &Path) -> bool         // 自 extract.rs 迁入
pub fn trim_leading_slashes(raw: &str) -> &str                               // 共享的前导 `/` 约定
```

- **包含判定唯一实现**：`is_contained(canonical, root_canon)` 是唯一的 `starts_with`（路径组件级）实现；`paths.rs`、`archive_walk.rs`、`nav.rs`、`extract.rs`、`offline.rs` 全部经它或经调用它的 `resolve_under*` 做根边界判定。
- **归档条目解析唯一实现**：`archive_entry_path(name, allow_root_dir)` 同时服务 `safe_entry_path`（`allow_root_dir=false`）与 `entry_relative_path`（`allow_root_dir=is_dir`），保留 dir 根条目特例与三档错误语义。
- 词法策略按入口显式选择 `RelRules` preset，而不是在每个模块复制一份循环；长度上限（nav 4096、unlock 8192）属于调用方既有规则，仍留在各入口（见 §2）。

## 2. 入口规则对照表（旧 → 新，行为/错误分类核对）

| 入口 | 旧实现 | 新实现 | 规则差异 / 保持 |
|---|---|---|---|
| `src/server/paths.rs::resolve_path` | 空 rel → `Ok(root)`；`""`/`.` 跳过；`..` 在根内回退、越界 `FORBIDDEN`；`canonicalize` 失败 `NOT_FOUND`；`!canonical.starts_with(root)` `FORBIDDEN` | `resolve_under_async(root, rel)`：同样空 rel 直接返回 root（**不做 canonicalize**，保持旧语义）；同一 lexical `..` 处理（`ResolveError::Escape`）；`NotFound`；`is_contained` 失败 `Outside`；`resolve_path` 映射 Escape/Outside→403、NotFound→404 | 完全保持（含 `/sub/../doc.md` 成功、`/../doc.md`、`/%2e%2e/...` 403、`/missing`、`/doc.md%2F` 404）；NUL/反斜杠仍由 `file_service::preflight_path` 先返回 400，`resolve_under*` 本身不新拒绝它们 |
| `src/server/archive_walk.rs::walk_archive` | `archive::safe_entry_path(entry)`（内部两处重复之一）→ BadPath 400；逐段 `canonicalize` 失败 → NotFound 404；`current_root` canonicalize 失败回退 raw root；`!canonical.starts_with(current_root_canon)` → Forbidden 403 | 入口经 `archive::safe_entry_path` → `path_policy::archive_entry_path`（同一错误映射）；包含判定改 `is_contained(&canonical, &current_root_canon)`；逐段 canonicalize 与 root fallback 保持本地（错误分类不同） | 语义/状态码不变（`/plain.zip/..%2Fdoc.md` 仍 400「压缩包路径不正确」；`/folders.zip/docs/../?download=zip` 同；嵌套越界仍 403） |
| `src/offline.rs::safe_file` / `safe_dir` | 两处各自 `split('/').any(empty/./..)` 词法拒绝；`root.join(rel).canonicalize()`；`canon.starts_with(root_canon)` + `is_file()/is_dir()` | 合并为 `safe_canonical`：`normalize_rel(rel)`（`RelRules::OFFLINE`）+ canonicalize + `is_contained(&canon, root_canon)`；`safe_file/safe_dir` 再 filter `is_file/is_dir` | 保留：空输入、空段（前/后/连续 `/`）、`.`、`..`、绝对 `/`、含 `:` 文件名、换行文件名、符号链接指向根内可跟随/根外拒绝、type 过滤。**唯一有意收紧**：`normalize_rel` 统一拒绝 NUL/反斜杠（旧 offline 词法未显式拒绝）；入参本来已由 `offline::normalize_relative`（替换 `\` 为 `/`、拒绝 NUL）与路由 `preflight_path`（拒绝 NUL/反斜杠）保证，`unit_export` 通过，无可观察行为变化；见 §5 残留 |
| `src/archive/extract.rs::safe_entry_path` | 第一段手写解析：空/NUL/前导 `/`/前导 `\` → 非法路径；跳过空/`.`；`..`/内含 `\`/`:` → 越界路径；空结果 → 空路径 | `archive_entry_path(name, false)` + `archive_entry_error` 映射回原三句文案 | 逐档保持：`""`/`"\0"`/`"/a"`/`"\\a"` → 非法路径；`"a\\b"`/`"a:b"`/`".."`/`"a/../b"` → 越界路径；`"."`/`"./"`/全空段 → 空路径；`"a/./b"`→`a/b`、`"a//b"`→`a/b`、前导 `./` 可跳过 |
| `src/archive/extract.rs::entry_relative_path` | 与 `safe_entry_path` 近乎逐行复制，多 `is_dir` 特例：仅空/`.` 段组成且 `is_dir` → `Ok(None)` | `archive_entry_path(name, is_dir)`（同一实现） | 保持：`entry_relative_path("./", true)`→`Ok(None)`、`".", true`→`Ok(None)`、`"", true`→非法路径（第一检查先于 dir 特例）、`"./", false`→空路径；错误文案同 |
| `src/archive/extract.rs::write_hardlink` | `canonicalize(root)` / `canonicalize(root.join(target))`；`target_canon.starts_with(&root_canon)` | canonicalize 保持本地（失败→false）；`is_contained(&target_canon, &root_canon)` | 完全保持（缺失/非常规/越界全部 false） |
| `src/archive/extract.rs::write_symlink` + `symlink_target_in_root` | 本地 `#[cfg(unix)] fn symlink_target_in_root(rel,target)` 词法深度解析（绝对/`..` 越界拒绝） | 原样迁入 `path_policy::symlink_target_within_root`；`write_symlink` 其余检查（空/NUL/长度/反斜杠/绝对/父目录真实）不变 | 逐行逻辑一致；`extract.rs` 删除本地副本及 `Component` import |
| `src/server/nav.rs::nav_path_parts` | 空或 >4096 → None；NUL/反斜杠/前导 `/` → None；空/`.` 跳过；`..` → None；Windows 下 `:` → None；结果空 → None | `len > NAV_PATH_MAX_LEN → None`；`normalize_rel_with(raw, RelRules::NAVIGATION).ok()`（同一规则集） | 完全保持（`../../outside.md` 被忽略仍 200；`l1%5C..`/`l1%00`/`/etc`/`root.md` 等 nav dir → 404「目录不存在」） |
| `src/server/nav.rs::nav_dir_payload` | 逐段 `symlink_metadata`：symlink/非 dir→404；`canonicalize` 失败→404；`!canonical.starts_with(root)`→403「目录不可访问」 | 逐段 symlink/非 dir 检查与 canonicalize 保持；最终改 `is_contained(&canonical, root)` | 完全保持（符号链接目录仍 404；非规范 root 的 403 边界保持；source-contract 锁定的 `metadata.file_type().is_symlink() || !metadata.is_dir()` 与原样保留） |
| `src/server/archive_unlock.rs::normalize_target` | raw 空 / 长度 >8192 / NUL / 反斜杠 / CR / LF → 错误；`trim_start_matches('/')`；trim 后空或含 `.`/`..` 段 → 错误；返回 trim 后原字符串 | raw 空/长度检查保持；`trim_leading_slashes(raw)`；`normalize_rel_with(trimmed, RelRules::UNLOCK_TARGET)`（跳过空段、拒绝 `.`/`..`/NUL/反斜杠/CR/LF、允许 `:`/首尾空段）；错误统一「压缩包路径不正确」；返回 trim 后原字符串 | 完全保持（`a//b`、`a/`、`/a/`、`a:b` 仍接受并原样返回；`../escape.zip/`、`encrypted-aes.zip/../sample.zip/`、`""`、`"."`、`"./a"`、NUL/反斜杠/CR/LF 仍 400「压缩包路径不正确」） |
| `src/server/archive_access.rs::ArchiveAccess::from_request` | 仅 `target_rel.trim_start_matches('/')`；无文件系统 containment（`referer_inside_archive` 是 URL 字符串策略） | 改用共享 `trim_leading_slashes(target_rel)`；其余未动 | 无安全检查可合并；已核对 `archive_access.rs` 不含 canonicalize/`starts_with(root)`/`..` 词法规则（仅 URL Referer 前缀策略，保留） |
| `src/archive.rs::safe_entry_path` public re-export | `pub use extract::safe_entry_path` | 未改；`safe_entry_path` 签名/返回/错误文案不变 | 外部/测试 API 保持 |
| `src/offline.rs::normalize_relative`、`src/render.rs::rewrite_target`、offline URL 重写 | 各自相对链接解析/协议/`..` 解析 | **未改**（按任务「render/offline relative link 不在本任务范围」） | 见 §5 残留 |

补充：`archive_walk` 的 `current_root_canon = canonicalize(current_root).await.unwrap_or_else(|_| current_root.clone())` 是旧有容错语义（canonicalize 失败时用原始 root 比较），本地保留；只有最终包含判定统一到 `is_contained`。`offline` 的 `root_canon = root.canonicalize().unwrap_or_else(|_| root.to_path_buf())` 同样保留在 `build_zip`。

## 3. 验证结果

| 检查 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `cargo check --all-targets --locked` | 通过，0 warning / 0 error |
| Clippy | `cargo clippy --all-targets --locked -- -D warnings` | 通过（exit 0） |
| 格式（本批文件） | `rustfmt --edition 2024 src/path_policy.rs src/lib.rs src/server/{paths,archive_walk,archive_access,nav,archive_unlock}.rs src/archive/extract.rs src/offline.rs` | 完成；本批文件无 diff |
| 全仓 fmt 现状 | `cargo fmt --all --check` | 本批文件无 diff；检查时剩余 diff 仅在 `tests/unit/ui/interaction/ui_10_assets.rs`、`tests/unit/ui/interaction/ui_12_app_shell.rs`（其他并行代理的测试文件，非本次） |
| 指定四类单元测试 | `cargo test --locked --test unit_security --test unit_browse --test unit_archives --test unit_export` | 全绿：security **30** passed、browse **56** passed、archives **53** passed、export **16** passed；0 failed |
| 补充回归（其余 9 类单元测试） | `cargo test --locked --test unit_encoding --test unit_markdown --test unit_media --test unit_plugins --test unit_runtime --test unit_settings --test unit_source --test unit_ui --test unit_delivery` | 全绿：encoding 18、markdown 74、media 23、plugins 65、runtime 85、settings 63 passed/1 ignored、source 16、ui 78、delivery 16；0 failed |
| 源码契约 | `node tests/check-source-contracts.mjs` | `source contracts OK (471 checks)`（PASS；`nav.rs` 的 `is_regular = file_type.is_file();` 与 `metadata.file_type().is_symlink() || !metadata.is_dir()` 等契约字符串保持） |
| 代码规模 | `node tests/check-code-standards.mjs` | `ok`（生产文件 170、测试文件 269、生产函数 2273；超限 0）；新增 `path_policy.rs` 334 行；本批最大函数仍 `walk_archive` 138 行（<150） |
| 规则差分自检 | 用脚本对照旧/新词法规则在 40+ 边角输入（空、`/`、`//`、`.`、`..`、`a/./b`、`a//b`、`a/`、`\`、NUL、CR/LF、`:`、超长）上的输出 | nav / unlock / archive 全部逐项一致；offline 仅 `a\b`、`a\0b` 由旧「可能接受」变为拒绝（见 §2 与 §5） |

- 未运行：`tests/run-all.sh`、集成场景、release 构建（按任务留给 lead 统一跑）。
- 未修改 tests/docs/web；本批内 `src/server/archive_access.rs`、`src/server/archive_walk.rs` 是 A1 新建/尚未提交文件，本次只改了各自 1 处（`trim_leading_slashes`、`is_contained`）。

## 4. 需 lead 同步的文档/规范项（本次未改文档）

- `docs/architecture.md:24`：`src/server/paths.rs 做 canonicalize + starts_with(root) 夹紧` 建议改为「路径词法/根包含策略统一在 `src/path_policy.rs`（`normalize_rel`/`resolve_under*`/`is_contained`/`archive_entry_path`）；`paths.rs::resolve_path` 委托 `resolve_under_async`」。可在 `:30` 归档边界处补 `archive_walk`/`extract` 使用 `path_policy::is_contained`、`archive_entry_path`、`symlink_target_within_root`。
- `docs/features/security/boundary/SEC-04.md:52`：实现入口的 `paths.rs` 描述可补 `path_policy`（行为/状态码不变）。
- `docs/features/security/boundary/SEC-10.md:14`：`resolve_path canonicalize 夹紧` 可注明由 `path_policy::resolve_under_async` 实现（根深度 `..` 403、越界 403、未知根 404 不变）。
- `docs/features/browse/directory/BRW-06.md:60`：`paths.rs (resolve_path)` 可补 `path_policy::resolve_under_async`。
- `docs/features/browse/nav/BRW-07.md:22,60`：`nav_path_parts` 校验规则不变，可注明由 `path_policy::normalize_rel_with(NAVIGATION)` 与 `is_contained` 提供；实现入口补 `src/path_policy.rs`。
- `docs/features/archives/browse/ARC-04.md:66`（以及 `:28`/`:72` 的边界描述）：`symlink_target_in_root` 已迁移为 `path_policy::symlink_target_within_root`；`walk_archive` 的 canonical 包含检查经 `path_policy::is_contained`；实现入口把 `src/archive/extract.rs` 的 `symlink_target_in_root` 改为 `src/path_policy.rs`，并可补 `archive_entry_path`/`is_contained`。
- `docs/features/archives/browse/ARC-01.md`/`ARC-02.md`：`walk_archive` 仍位于 `src/server/archive_walk.rs`（A1 已拆出，非本次新变化）；A3a 只补「条目路径经 `path_policy::archive_entry_path`、包含判定经 `is_contained`」。
- `docs/features/archives/browse/ARC-03.md`：`archive_error_response`/`load_archive` 的 `archive_walk.rs` 归属与 `extract.rs` 路径错误映射可注明经 `path_policy::archive_entry_path`（错误文案不变）。
- `docs/features/archives/browse/ARC-05.md:62`：`archive_unlock.rs` 的 `normalize_target` 现委托 `path_policy::normalize_rel_with(UNLOCK_TARGET)` + `trim_leading_slashes`（错误文案/边界不变）；`archive_access.rs` 的 `from_request` 仅共享前导 `/` 裁剪（仍无文件系统 containment）。
- `docs/features/export/web/EXP-05.md:24`：`safe_file`/`safe_dir` 的 canonicalize + `starts_with(root)` 描述建议改为「经 `path_policy::normalize_rel`（严格相对校验）+ `is_contained`」；行为不变。
- `AGENTS.md` 跨切面硬约束「路径 canonicalize 后必须 `starts_with(root)`」可补一句「唯一实现为 `src/path_policy.rs::is_contained`/`resolve_under*`」（非必须，供后续 A7 文档核对）。
- `tests/**`、`tests/check-source-contracts.mjs`、`tests/check-code-standards.mjs` 无需同步（本次测试/契约已通过；未新增测试，表驱动测试可由 A7/lead 基于 `mirador::path_policy` 公开 API 补写）；`docs/testing/**` 历史报告/证据不更新。

## 5. 残留 / 未做项

1. **`render.rs::rewrite_target` 与 `offline.rs::normalize_relative`/`rewrite_*`** 仍是独立的相对链接/协议解析（任务明确不在本任务范围）；其中 offline 的 `..`/绝对路径处理与 `path_policy` 的 strict `normalize_rel` 语义不同（前者用于链接规范化，后者用于已解码根内 rel），未强行合并；后续 A3b/A4 若统一 URL/链接规则可再收口。
2. **`offline::safe_file/safe_dir` 的 NUL/反斜杠严格化**：旧词法未显式拒绝，共享 `normalize_rel` 统一拒绝；正常入口（`offline::normalize_relative`、路由 `preflight_path`、归档条目解析）已保证不会传入，单元与安全用例通过；无 HTTP/导出可观察差异。若后续发现直接以反斜杠 rel 调用 `offline::build_zip` 的测试/调用方，可按需给 `RelRules` 增加开关（不改变当前默认安全策略）。
3. **`archive_walk` 的 per-step canonicalize / root fallback 与 `nav_dir_payload` 的逐段 symlink 检查**不是纯路径策略（分别承担 404/403 分类和符号链接不展开语义），保留在各入口；它们都使用 `path_policy::is_contained` 做最终包含判定，没有第二份容器规则。
4. **`extract::ensure_real_parent` / `existing_symlink`** 是解压写入期的符号链接防护（写穿链接/文件占用），与根包含判定是两个不变量，保留在 `extract.rs`；`write_hardlink` 的 canonical 包含检查已统一到 `is_contained`。
5. **`resolve_under`（同步版）** 目前生产代码未直接使用（HTTP 用 `resolve_under_async`；offline 因 `root_canon` 预计算 + 类型过滤使用 `normalize_rel`+`is_contained`；extract/nav 因自己的错误分类/遍历语义使用 `is_contained`）。它作为公开策略 API 提供给表驱动测试/后续同步调用；若不想保留可删，但建议保留以完整覆盖「canonicalize + starts_with + 错误分类」的单一入口。
6. **长度限制**（nav 4096、unlock 8192）与特定入口的 `MAX_*` 常量仍留在调用方；`path_policy` 只管结构/字符/包含规则，不接管各入口数量限制（避免改变既有边界）。
7. 未跑集成/全量/release；`unit_security`/`unit_browse`/`unit_archives`/`unit_export` 及补充的其余 9 类单元测试全绿；源码契约 471 checks 与代码规模门禁通过；全仓 fmt 仅剩其他代理正在编辑的 2 个测试文件 diff（未触碰）。
