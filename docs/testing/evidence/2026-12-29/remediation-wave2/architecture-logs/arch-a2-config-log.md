# 架构 A2 执行日志：配置 overlay 单一来源与全字段测试

- 任务：`task-21`（对应 arch-backend F-03）
- 范围（实际改动文件，均在允许清单内）：
  - `src/settings.rs`
  - `src/server/settings_ui/save.rs`（仅 `apply_saved_snapshot`）
  - `src/server/settings_ui/form_helpers.rs`（仅 `settings_baseline`）
  - `tests/unit/settings/config.rs`（登记新契约模块 + 文档注释）
  - 新增 `tests/unit/settings/config/overlay_roundtrip.rs`（533 行，5 个全字段/特殊字段契约测试）
  - 本日志 `.logs/audit/arch-a2-config-log.md`
- 未改动：`src/cli.rs`、`src/server/settings_ui/{editor.rs,form.rs,page_form.rs,global.rs}`、`src/plugin/config.rs`、其他 settings_ui 文件、web/docs/共享脚本/其他域测试。未跑全量/集成。
- 行为保持约束：**SET-10/D2 当前语义未改**（留 Wave 3）；`effective_from_stored` 的省略字段默认语义（TLS/plugins 缺失保留 defaults）原样保留，并在测试中显式锁定。

## 1. 改了什么

### 1.1 统一标量 overlay：`overlay_scalar_fields`（`src/settings.rs`）

- 新增私有 helper `overlay_scalar_fields(base, stored, skip) -> Option<EffectiveSettings>`：把 `StoredSettings` 中已序列化出现的标量字段（`Some`）覆盖到 `EffectiveSettings` 的 JSON 对象上，`skip` 排除调用方特判字段，再反序列化回 `EffectiveSettings`。
- `effective_from_stored` 改为调用该 helper（`skip = ["roots","root"]`），随后仍只在 `stored.roots` 可转换为 `RootSet` 时替换 roots；旧行为逐项不变（不 range-filter、无效/缺失 roots 保留 defaults）。
- 新的 `overlay_stored` 与 `effective_from_stored` 共用同一标量 overlay 实现，scalar 规则只有一处。

### 1.2 `EffectiveSettings::overlay_stored`（替代 `save.rs::apply_saved_snapshot` 字段表）

```rust
pub fn overlay_stored(&self, stored: &StoredSettings, roots: RootSet) -> EffectiveSettings
```

语义（逐项等于旧 `apply_saved_snapshot` 的 20 字段表）：

| 字段类 | 规则 |
|---|---|
| 16 个标量（host/port/max_preview/export 3 项/archive 5 项/folder_zip/format 2 项/archive_max_depth/verbose） | `stored` 为 `Some` 时采用；`None` 保留当前 snapshot 值 |
| `plugins` | **始终取 `stored.plugins`**（包括空 map 覆盖当前插件） |
| `roots` | 使用调用方传入的已验证 `new_roots`（表单根列表），不读 `stored.roots` |
| `tls_cert` / `tls_key` | **始终取 `stored` 的 `Option<String>`→`Option<PathBuf>`**，包括 `None`（save-only 清除 TLS 立即反映到 pending snapshot）与非对称值；D2/Wave3 前保持现状 |

- `save.rs::apply_saved_snapshot` 删除 50 行字段表，改为：
  ```rust
  let new_effective = current.overlay_stored(stored, new_roots);
  ```
  其余锁/刷新 session flash 逻辑不变。

### 1.3 `StoredSettings::with_defaults`（替代 `form_helpers.rs::settings_baseline` 字段表）

```rust
pub fn with_defaults(&self, defaults: &StoredSettings) -> StoredSettings
```

语义（逐项等于旧 `settings_baseline` 的逐字段 defaults 合并）：

| 字段类 | 规则 |
|---|---|
| 16 个标量 | 自身 `Some` 保留；`None` 用 `defaults` 的对应 `Some` 填充 |
| `plugins` | 保持自身（含空 map），不从 defaults 填 |
| `roots` | 保持自身（不做运行根/默认根回退；该特例留在 `settings_baseline` 调用处） |
| `tls_cert` / `tls_key` | 保持自身（`None` 不因 defaults 的 TLS 而回填；TLS 清除态保持） |

- `form_helpers.rs::settings_baseline` 删除 65 行字段表，改为：
  ```rust
  let default_cli = Cli::try_parse_from(["mirador"]).expect(...);
  let defaults = EffectiveSettings::from_cli(&default_cli, Path::new(effective_root)).to_stored();
  let mut baseline = stored.with_defaults(&defaults);
  baseline.roots = Some(/* 原 roots 回退逻辑：stored 非空 → running → default/effective 单根 */);
  baseline
  ```
  roots 特殊回退保持在调用处；其余标量 defaults 来自与旧实现相同的 `Cli::try_parse_from(["mirador"])`（经 `EffectiveSettings::from_cli`→`to_stored`），值逐项相同（host 127.0.0.1、port 8000、max_preview 20M、export 50M/200/16、archive/format 默认常量、archive_max_depth 2、verbose false）。

### 1.4 `scalar_settings!` 单一字段表（`src/settings.rs`）

- 新增宏 `scalar_settings!`，一份表列出 15 个普通标量字段（`clone` 9 个 String 字段 + `copy` 6 个整数/布尔字段）及其 CLI flag，生成：
  - `EffectiveSettings::from_cli_roots`（全部 20 字段，特殊字段显式补齐）；
  - `EffectiveSettings::to_stored`（全部 20 字段，TLS `PathBuf`→`String`、roots `RootSet`→`RootMap`、plugins 显式）；
  - `explicit_flags`（15 个普通 flag + 显式 `--root`/`--archive-max-depth`/`--tls-cert`/`--tls-key`，共 19 个映射；`=` 形式、未知参数忽略逻辑不变）；
  - `apply_stored_scalar_fields`（15 个普通字段的 `!explicit && Some` 赋值）。
- 删除旧手写的 `from_cli_roots`、`to_stored`、`explicit_flags`、`apply_stored_service`、`apply_stored_limits`；`apply_stored` 改为调用生成的 `apply_stored_scalar_fields` + 三个特殊规则：
  - `archive_max_depth`：仅当存在且 `(1..=5)` 时应用（原样保留）；
  - `tls_cert` / `tls_key`：`Some(String)`→`Some(PathBuf)`（原样保留）；
  - `root` 不进入 `apply_stored`（由 `resolve_run_roots` 处理，原样保留）。
- `EffectiveSettings::from_cli`、`overlay_stored`、`effective_from_stored`、`StoredSettings::with_defaults/limits` 保持独立 impl/函数。

### 1.5 新增全字段契约测试

- 新模块：`tests/unit/settings/config/overlay_roundtrip.rs`，在 `tests/unit/settings/config.rs` 以 `#[path] mod overlay_roundtrip;` 登记（非 feature 模块，feature-map 通过）；`config.rs` 模块注释说明其用途。
- 5 个测试：
  1. `all_twenty_fields_roundtrip_through_toml_and_effective_views`：20 个字段各设非默认值 → TOML 序列化/反序列化逐字节文本一致；`effective_from_stored` 全部字段断言；`effective→to_stored→effective` JSON 一致；`from_cli_roots`+`to_stored` 全字段往返；`effective_from_stored` 再往返一致。
  2. `overlay_stored_applies_all_fields_and_keeps_current_for_unset_scalars`：完整 stored 覆盖所有标量/plugins/TLS 且 roots 用调用方参数；稀疏 stored 只覆盖显式标量，其余保留当前 snapshot；空 plugins 覆盖当前 plugins；缺省 TLS 清除 pending；roots 用调用方。
  3. `overlay_stored_locks_current_tls_clearing_and_asymmetric_fields`：TLS 全清、仅 cert、仅 key 的 overlay 语义；并对照 `effective_from_stored`（省略 TLS/plugins 保留 defaults）与 `overlay_stored`（清除/覆盖）的差异——显式标注为 SET-10/D2 当前行为，Wave 3 会改。
  4. `with_defaults_fills_all_scalar_fields_and_keeps_special_fields_stored`：空/部分/完整 stored 对 16 标量 defaults 合并逐项断言；plugins/roots/TLS 保持 stored；`None` TLS 不被 defaults 回填；full stored 不变；defaults 中的 special 字段不泄漏。
  5. `effective_from_stored_keeps_defaults_for_invalid_or_missing_roots`：缺失/空 roots 表/重名 roots 表保留 defaults roots。
- 既有 `set_01` 的全字段 `apply_stored`/`explicit_flags`/`effective_from_stored` 测试未改并继续通过；`set_05`/`set_10`/`set_11` 的 baseline/TLS 清除页面行为测试继续通过。

## 2. 行为保持核对

| 规则 | 旧实现 | 新实现 | 核对 |
|---|---|---|---|
| save-only snapshot | `save.rs::apply_saved_snapshot` 20 字段 struct literal | `EffectiveSettings::overlay_stored`（scalar 经共享 serde helper；plugins/TLS/roots 特判） | 16 标量 stored-or-current、plugins 始终 stored、TLS 始终 stored（含 None/非对称）、roots 参数——逐项一致；unit_settings 68 通过 |
| 设置页基线合并 | `form_helpers.rs::settings_baseline` 20 字段表 | `settings_baseline` 构造 CLI defaults→`StoredSettings::with_defaults` + roots 回退调用处 | 16 标量 stored-or-defaults、plugins/TLS 保持 stored、roots 回退逻辑未动；set_05/set_10/set_11 通过 |
| 设置页编辑快照 | `effective_from_stored` 内联 serde overlay | 复用 `overlay_scalar_fields` + roots 特判 | 同 skip/null 规则、同 roots 规则、同不 range-filter；set_01 既有断言通过 |
| CLI→effective→stored | `from_cli_roots`/`to_stored` 手写表 | `scalar_settings!` 生成 + 特殊字段 | 20 字段逐一相同；新全字段测试与 set_01 通过 |
| 显式 flag 识别 | `explicit_flags` match 19 项 | `scalar_settings!` 生成 15 项 + 显式 4 项 | 19 个映射相同；`--flag=value`、未知 flag、`--root` 均保持；set_01/RUN 测试通过 |
| stored→CLI 填充 | `apply_stored_service`+`apply_stored_limits` | 生成 15 普通字段 + 显式 archive_max_depth/TLS | 所有字段、显式优先、archive_max_depth 1..=5 过滤、TLS PathBuf 转换、root 不复制——set_01 全字段测试通过 |
| D2 / SET-10 | `effective_from_stored` 省略 TLS 保留 defaults；`overlay_stored` 清除 pending | 原样保留；测试显式锁定并注释 Wave 3 | 未顺手修改 |

## 3. 新增字段改动点 before / after

以「新增一个 CLI 暴露的普通标量字段（同步 stored/effective、需要表单解析；不含额外 UI 展示）」计：

| 层 | A2 前（文件 / 处） | A2 后（文件 / 处） |
|---|---|---|
| `src/cli.rs` | struct 字段 + clap arg（2） | 同（2） |
| `src/settings.rs` | 2 个 struct 字段 + `from_cli_roots` + `to_stored` + `explicit_flags` + `apply_stored_service/limits`（6） | 2 个 struct 字段 + `scalar_settings!` 一行（3） |
| `src/server/settings_ui/save.rs` | `apply_saved_snapshot` 字段（1） | **0**（`overlay_stored` 通用 scalar overlay） |
| `src/server/settings_ui/form_helpers.rs` | `settings_baseline` 字段（1） | **0**（`with_defaults` 通用 scalar defaults） |
| `src/server/settings_ui/form.rs` | `settings_from_form` 字段（1）+ 若为限制项另改 `resource_limits_from_form` | 同（A2 未改表单层） |
| 合计 | **5 文件 / 11 处**（其中 6 处为重复字段映射表：from_cli_roots、to_stored、explicit_flags、apply_stored、apply_saved_snapshot、settings_baseline） | **3 文件 / 6 处**（其中配置映射仅 `scalar_settings!` **1 处**；overlay/baseline **0 处**） |

- 若新字段还需在设置页展示/可编辑：`page_form.rs` 表单字段、`editor.rs` 的 `editor_values`/`settings_baseline_map`、`form_helpers.rs::insert_limit_baselines`（限制类）与 `settings_help.rs` 说明仍需按 UI 增补——这是展示层字段，A2 前后相同，不在上述「配置模型映射」统计内。
- 结论：重复的配置字段映射表由 **6 处（3 文件）→ 1 处字段表**；`apply_saved_snapshot`/`settings_baseline` 两份独立手写表删除；overlay/baseline 对新增普通标量字段不再需要改动，且新全字段测试会拦截字段丢失。

## 4. 验证结果

| 检查 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `cargo check --all-targets --locked` | 通过，0 warning / 0 error |
| Clippy | `cargo clippy --all-targets --locked -- -D warnings` | 通过（exit 0） |
| 格式（本批文件） | `rustfmt --edition 2024 src/settings.rs src/server/settings_ui/{save,form_helpers}.rs tests/unit/settings/config.rs tests/unit/settings/config/overlay_roundtrip.rs` | 完成；本批文件无 diff |
| 全仓 fmt 现状 | `cargo fmt --all --check` | 本批文件无 diff；检查时剩余 diff 仅在 `tests/unit/ui/interaction/ui_10_assets.rs`、`ui_12_app_shell.rs`（其他并行代理的测试文件，非本次） |
| **指定测试** | `cargo test --locked --test unit_settings` | **68 passed / 0 failed / 1 ignored**（共 69：原 63 + 新 5；ignored 为既有 `config::isolated_env` helper） |
| 补充回归 | 其余 12 个单元类别（archives 53、browse 56、delivery 16、encoding 18、export 16、markdown 74、media 23、plugins 65、runtime 85、security 30、source 16、ui 78） | 全绿，0 failed |
| 源码契约 | `node tests/check-source-contracts.mjs` | `source contracts OK (471 checks)` |
| 功能追踪 | `node tests/check-feature-map.mjs` | `feature map OK: 13 categories, 21 subcategories, 93 features, 1594 branch rows, 93 integration scenarios` |
| 代码规模 | `node tests/check-code-standards.mjs` | `ok`（生产文件 170、测试文件 270、生产函数 2275；超限 0）；新增测试文件 533 行（<1500），`src/settings.rs` 766 行（<1000） |

- 未运行：`tests/run-all.sh`、集成场景、release 构建（按任务留给 lead 统一跑）。
- 未改 `tests/unit/settings/config/set_01...` 等既有测试；仅新增契约模块与 `config.rs` 的 `mod`/注释登记。

## 5. 需 lead 同步的文档项（本次未改文档）

- `docs/features/settings/config/SET-01.md`
  - `:51` `effective_from_stored` 说明可补：标量 overlay 复用统一 `overlay_scalar_fields`；新增 `EffectiveSettings::overlay_stored`（save-only snapshot：scalar stored-or-current、plugins/TLS 始终 stored、roots 用调用方）与 `StoredSettings::with_defaults`（baseline：16 标量 stored-or-defaults、roots/plugins/TLS 保持 stored，roots 回退在 `settings_baseline`）。
  - `:98` 实现入口可补 `EffectiveSettings::overlay_stored`、`StoredSettings::with_defaults`、`scalar_settings!` 字段表（`from_cli_roots`/`to_stored`/`explicit_flags`/`apply_stored` 由它生成；`apply_stored` 仍显式处理 `archive_max_depth` 1..=5 与 TLS 转换）。
  - `:92` 单元测试覆盖清单可补 `config::overlay_roundtrip`（20 字段 TOML/effective/from_cli/to_stored/overlay/baseline 往返；TLS 清除/非对称；空 plugins；无效 roots）。
  - `:110` 已知边界的 `archive_max_depth` 说明仍成立（`effective_from_stored` 不 range-filter，`apply_stored` 过滤）——A2 未变。
- `docs/features/plugins/host/PLG-04.md:47`：`save.rs：apply_saved_snapshot 更新设置进程快照` 可补「字段合并委托 `EffectiveSettings::overlay_stored`」。
- `docs/features/settings/page/SET-10.md:98,122-125`：D2 已知边界描述保持有效（A2 未修）；可在 Wave 3 修复 D2 时同步修改；本次新增测试 `overlay_stored_locks_current_tls_clearing_and_asymmetric_fields` 已显式锁定当前行为并注明 Wave 3 会改，Wave 3 需同步更新该测试的 D2 断言。
- `docs/features/settings/page/SET-05.md` / `SET-11.md`：基线/根回退/待重启语义未变，无需改；`tests/README.md` 无需改（新模块非 feature 模块，feature-map 通过）。
- `AGENTS.md` 跨切面硬约束未涉及 overlay 规则；无需改。`tests/check-source-contracts.mjs` 无需改（471 checks 通过）。

## 6. 残留 / 未做项

1. **字段表仍未覆盖 UI/表单层**：`form.rs::settings_from_form`/`resource_limits_from_form`、`page_form.rs` 表单 HTML/help、`editor.rs::editor_values`/`settings_baseline_map`、`form_helpers.rs::insert_limit_baselines`、`settings_help.rs` 仍是按展示字段的手写映射；新增可见字段仍需改这些 UI 文件（A2 前即如此，未扩大范围）。后续若要「新增字段 ≤3 文件」含 UI，需要 schema 驱动的表单生成，风险/收益另行评估（A7/后续）。
2. **结构体定义仍显式**：`StoredSettings`/`EffectiveSettings` 的字段（含各自 serde 属性/默认值/类型差异）未由 `scalar_settings!` 生成；新字段仍需各加 1 个 struct 字段。生成结构体需处理 `skip_serializing_if`/`Option`/`PathBuf`/`RootMap`/默认函数等差异，风险较大，未做。
3. **overlay/baseline 用 serde 字段名对齐**：`overlay_scalar_fields` 与 `with_defaults` 依赖 `StoredSettings`/`EffectiveSettings` 标量字段同名同 JSON 形状（当前 16 个标量已全部由测试锁定）；若未来字段改名/换类型需同步更新模型与测试。特殊字段（roots/plugins/tls）已显式排除，行为不受影响。
4. **D2 / SET-10** 按任务保留当前语义（`effective_from_stored` 省略 TLS 保留 defaults；`overlay_stored` 清除 pending），Wave 3 修复时需改 `src/server/settings_ui/editor.rs`/`settings_baseline` 相关基线与 `overlay_roundtrip.rs` 中的 D2 断言；A2 未涉及。
5. `explicit_flags` 的 flag→field 映射仍需要每个普通字段在 `scalar_settings!` 中写一行 `field => "--flag"`（flag 名与字段名 kebab 对应，但 clap 属性仍在 `cli.rs` 手写）；要自动派生 clap 参数需更大改造，未做。
6. 未运行全量/集成/release；`unit_settings` 与其余 12 类单元测试、源码契约、feature-map、代码规模均通过；全仓 fmt 仅剩其他代理的 2 个测试文件 diff。
