# 多根模式：详细方案、现有架构可行性分析与架构级改造建议

> 状态：方案与决策已确认；**P1（根模型、`--root` 单/多根 CLI、`[roots]` 持久化、严格配置加载、迁移脚本 `scripts/migrate-roots.mjs`、运行记录 `[[roots]]`、banner/instances）已实现**，P2–P4 按阶段推进（多根路由/选择页/设置页根列表由对应功能点落地）。本文的调研行号指向改造前代码；当前行为以功能规范与源码为准，UI 视觉与文案以 [`prototype/README.md`](prototype/README.md) 与 [`copy-checklist.md`](copy-checklist.md) 为准。**最终决定：二进制不兼容旧配置，旧顶层 `root` 启动失败并由迁移脚本迁移；旧运行记录不兼容并清理。**

## 0. 结论摘要

1. **需求本身可行，当前架构也能承载，但不是小改动。** 现有渲染、目录/文档/源码管线、路径夹紧、归档、导出与安全边界都可以复用；真正需要重构的是三件事：
   - 把「单一 root」从进程级隐式全局值，改为**启动时固定的 `RootSet` + 请求级根上下文**；
   - 把所有“根内相对路径 → 站内 URL”的生成收敛到**唯一的 `UrlSpace`**，把外部 URL → 根内路径的解析收敛到请求入口一次完成；
   - 把根相关状态（Markdown 缓存、zip/offline token、归档解锁授权等）**按根隔离**。
2. **如果在现有架构上逐点打补丁（每个 handler 自己判断多根并拼前缀），会很难且风险高。** 当前至少有 25 处服务端链接/重定向生成点、十余处前端硬编码/路径假设，以及缓存、token、Referer、离线/导出、客户端路由等隐藏耦合；逐点加前缀极易漏掉 `data-media-src`、`_archive` 的 cancel/redirect、导出递归边界、Markdown 缓存、zip token 等。**不建议补丁式实现。**
3. **建议采用「方案 A + 每根 RootRuntime」：一个 Router、一个请求管线，入口一次解析目标；`AppState` 持 `RootSet`，每根一个 `RootRuntime`（定义、`UrlSpace`、文档缓存、zip token）；处理器显式拿根上下文；所有链接由 `UrlSpace` 生成。** 不采用每根独立 Router/nest、子域名、独立进程或响应后处理改写。
4. **单根可以保持 URL 与行为零变化**：单根走同一套代码路径，只是根前缀为空、不启用选择页、静态内部端点保持原路径、根显示名沿用现有 basename 规则。新增的 `RootSet` / `UrlSpace` 先在单根上做等价重构并让现有全量测试保持绿色，再启用多根分支。
5. **难度分布**：根模型/CLI/持久化/设置页（中到高，设置页根列表编辑器为 L–XL）；请求入口/根上下文/URL 空间（高，核心）；归档解锁/zip token/缓存/离线导出（中高，安全与语义风险集中）；选择页与 tooltip/移动端（中）；前端应用壳改造（中）；测试与文档（工作量大但可机械展开，新增 5 个功能点后为 93 个）。
6. **关键架构决策已按推荐确认**（见第 9 节）：根顺序与 `toml` 的 `preserve_order`；根名字符集（白名单，24 字符，不支持 emoji）；保留名；根相关内部端点根作用域化；单根 `default` 显示规则；损坏配置严格校验并启动失败；**旧配置不兼容：二进制不自动迁移旧 `root`，旧格式启动失败并指向 `scripts/migrate-roots.mjs`；旧运行记录不兼容并清理**；`instances` 多根显示；tooltip（独立 `roots` 岛浮层）；归档解锁授权按根隔离。**CLI 只保留 `--root`，同时支持单根与多根**：单根可写裸路径（保存为 `default`）或 `name:path`；多根每项必须是 `name:path`。`--mount` 不引入、不存在（见 §1 与 §3.8 的 `--root` 值语法）。

---

## 1. 已确认需求（实现必须满足）

- **CLI 只用 `--root` 同时支持单根和多根，不引入 `--mount`。** `--root` 可重复、也可一次写多个值；显式出现（一个或多个）即整体替换已存根集合；不出现则沿用已存；首次无根参数默认 cwd 为 `default`；`--from` 复制根集合。
- **`--root` 取值语法**（rsync/scp 成熟约定：冒号位于第一个 `/` 或 `\` 之前时视为“名称:路径”；确定性，不依赖文件系统是否存在）：
  1. 以 `/`、`./`、`../`、`~/`、`\`、`\\` 开头，或整值匹配 Windows 绝对盘符路径 `^[A-Za-z]:[\\/]` → 按路径处理（如 `./docs`、`/tmp/a:b`、`C:\docs`）。
  2. 否则若第一个冒号位于第一个 `/` 或 `\` 之前 → 按 `name:path` 处理，在第一个冒号处拆分（名称不能含冒号，路径可以继续含冒号）；名称与路径各自 trim 后校验（如 `文档:./docs`、`docs:C:\docs`、`dir:./a:b`）。
  3. 其余按路径处理（如 `dir/file:part`、`foo:bar` 中间有 `/` 的路径）。
  - 单根（总数 = 1）：裸路径保存为 `default`（保持现状）；`name:path` 保存为该根名（支持单根命名；仍是单根模式，`/` 直接目录页、无前缀、无选择页）。
  - 多根（总数 ≥ 2）：**每项必须是 `name:path`**；出现裸路径直接报格式错误；按声明顺序保存与展示根岛。
  - 边界：POSIX 下“第一段含冒号的相对路径”（如 `foo:bar`）须写成 `./foo:bar`；`dir/file:part` 与绝对路径按路径；Windows 盘符绝对路径单根直接写 `C:\docs`，多根写 `docs:C:\docs`；不做基于文件系统存在性的猜测。`name`/`path` 为空（`:path`、`docs:`）报命名格式错误。
- **绝对路径与相对路径一视同仁**：单根裸绝对路径（`--root /Users/me/docs`）保存为 `default`；单根命名绝对路径写 `文档:/Users/me/docs`；多根每项写 `名称:绝对路径`（`文档:/Users/me/docs 设计:/Users/me/design`）。多根中的裸绝对路径与裸相对路径同样报 `name:path` 格式错误，限制来自“多根必须命名”而非路径类型。绝对路径里的冒号（`/tmp/a:b`、`文档:/tmp/a:b`）因为以 `/` 开头或冒号在首个 `/` 之后，不会被误拆。`~` 仍由 shell 展开（`"--root" "~/docs"` 引号形式 mirador 不展开，沿用现状）。
- **单字母根名歧义**：路径前缀判定优先识别 Windows 盘符绝对路径，`a:/abs/path` 会按盘符路径处理（单根保存为 `default`）而不是根名 `a` + 路径 `/abs/path`；命名根名请避免单字母，或把路径写成 `./` 相对形式（`a:./docs`，重名示例 `--root a:./docs a:./design` 可正常触发重名）。
- 保存结构为 `[roots]` 名称→路径映射（保留声明顺序），不再写顶层 `root`；**二进制不兼容旧配置：旧 `root` 不读取、不自动迁移，启动失败并提示运行 `scripts/migrate-roots.mjs`**；脚本把旧 `root` 迁移为 `[roots]` 的 `default`（`root` 与 `[roots]` 共存时保留 `[roots]`；`[roots]` 空表时把 `root` 值移入 `default`）；旧运行记录不兼容并被清理（升级前停止旧实例）；显式 `--root` 整体替换已存根集合；首次无根参数默认 cwd 为 `default`；`--from` 复制根集合。
- 根名：首尾空白去掉；24 个 Unicode 字符上限；非法字符、`.`/`..`、重名、保留名拒绝；**CLI、设置页、已存 `[roots]` 统一校验**；超长/非法不静默截断、不写回。
- 单根保持现状：`/` 直接目录页、无 URL 前缀、无选择页；单根名为 `default`（`--root` 裸路径/脚本迁移后的 `default`）显示目录 basename，其他单根名（`--root 文档:./docs`）显示根名；多根使用根名。
- 多根：`/` 是选择页；根内内容在 `/<encoded-name>/...`；`/<name>` 301 到 `/<name>/`；根页面的主页按钮、面包屑根名、错误页「返回首页」都指向 `/`；不新增按钮/品牌链接；全站导航根名保持非链接。
- 选择页：极简无顶栏、无可见标题、无面包屑/导航/岛头/页脚；根岛网格；左上根名、右下「进入目录」；纯色 M3 tonal 底 + 超大倾斜实心 Material `folder` 图标（无渐变）；六套色板/明暗/多端响应式；桌面名称 2 行截断 + hover/focus **总是**显示完整名称的自定义 Material tooltip；移动端/无 hover 完整换行、卡片可增高、整页纵向滚动、无卡内滚动条；外观按钮固定右上 44px 并避让安全区。
- 设置页：运行状态显示多根；「服务 → 根目录」为名称+路径根列表编辑器（增删、仅剩 1 行禁用删除、至少 1 根、行级校验、首错定位、保存/保存并重启生效）；单根继续可用。
- 看板、报告、证据、功能树与测试按 `AGENTS.md` 流程补齐；单根零变化回归必须保留。

---

## 2. 现状架构：根与 URL 的真实耦合面

### 2.1 单一根是“进程级隐式全局”

- `Cli.root: Option<PathBuf>` → `EffectiveSettings.root: PathBuf` → `RuntimeContext.root` → `AppState.root` → `RunningState.root`；`RuntimeRecord.root`、设置进程 `AppState`、banner、`instances`、设置页回显全部围绕它。
- 生产代码中直接使用 `state.root` / `root` 字段的位置约 27 处，集中在 `routing.rs`、`app_shell.rs`、`page.rs`、`nav.rs`、`archive_unlock.rs`、`content.rs`、`browse.rs`、`dirzip.rs`、`boot.rs`；参数化 root 的 `resolve_path(root, rel)`、`archive::detect(root, rel)` 也固定接收单一 root。
- 设定/运行记录/settings UI 中的 `root` 单值进一步渗入 `editor`、`form`、`baseline`、`settings_runtime`、确认弹窗与测试；`RuntimeSnapshot` 的 `startup/effective/running` 都各存一份单根状态。

### 2.2 URL 生成是分散的字符串拼装

当前站内 URL 由多个位置各自拼 `format!("/...")` 或硬编码：

- 页面 chrome：`page_crumbs`（根链接 `/` + 子段 `/a/b/`）、`topbar_html`（home `/`）、`error_page_titled`（返回上一页/首页 `/`）、`html_page` 的 `data-root`/`nav` 占位；
- 目录：`browse/rows.rs` 行链接、`?raw=1`/`?download=1`/`?download=zip`、`data-media-src`；`browse.rs` 归档下载、`directory_parent_href`、空态返回上一级/首页（并用 `parent_href == Some("/")`、`href != "/"` 判断浅层/深层）；`mime.rs` 的 `join_href`；
- 文档/源码：`content.rs` 的下载/源码/离线导出动作；`source.rs` 的预览/下载/切换；
- 归档：`archive_unlock.rs` 的 endpoint/action、取消链接、`target_location`、303/JSON redirect；`browse/archive_offline.rs`；
- 导航：`nav.rs` 文件节点 `href`、`active`/`dir` 查询；
- Markdown：`render.rs::rewrite_target` 把根相对/相对路径写成 `/<encoded>`；
- 离线包：`offline.rs::dir_listing_html` 写 `/{rel}/...`，`offline/rewrite.rs::normalize_relative` 把 `/...` 当包内根；`render_markdown_with_sourcepos` 与在线页面共享；
- 资源：`document.rs::asset_href` 固定 `/_assets/...`（origin 级，多根不应加前缀）；
- 归档/目录 zip token、缓存与离线 token：`AppState.cache` 按物理 `PathBuf` 缓存已渲染 HTML；`zip_tokens` 只存 `rel`；`ArchiveUnlocks` 按归档物理路径；`ArchiveStore` 缓存按物理路径。

### 2.3 客户端与页面双路径

- 服务端直出 `html_page` 与 app-shell 骨架 `app_shell.rs` **各自重复**做 `archive::detect`、`resolve_path`、`classify`；根解析若不一致，会出现“骨架来自根 A、API 来自根 B/404”。
- 客户端 `app-shell.ts` 拦截所有同源内容链接，`X-Mirador-Page` 拉取 payload 后 `applyPage` 替换 `.main`、顶栏标题、面包屑、`body.dataset`；`fallbackPayload` 把 `pathname` 当 `rel/currentPath`；`shouldHandleLink` 不排除 `/` 和选择页。
- 导航 `nav.tsx` 固定请求 `/_nav`，展开状态 localStorage key 全局；媒体查看器、目录返回定位（`window.location.pathname`）、`filetools` 面包屑返回、导出递归（只排除 `/`）等各自依赖当前 URL 语义。
- 页面/头/资源已有严格 CSP、主题首帧、`appearance` 岛、`document_head` 与独立设置页先例（settings standalone），可直接复用。

### 2.4 现有能力中可复用、无需重写的部分

- `resolve_path` 的 canonicalize + `starts_with(root)` 夹紧逻辑（只需换成当前根）；
- 归档提取缓存（物理路径 + mtime + size + 密码指纹）、归档内边界与链接物化；
- Markdown/源码/目录/媒体渲染与导出/离线主体；
- `document_head`、主题首帧、CSP、资产 URL 生成、`appearance` 岛、`settings` 独立 origin；
- 单根已有的 UI-12 客户端路由、骨架、错误回退、loading 机制（只做根上下文和选择页例外）。

---

## 3. 目标架构（推荐方案 A + 每根 RootRuntime）

### 3.1 分层与不变量

```
HTTP / X-Mirador-Page
        │
        ▼
Root ingress resolve (once)
  SiteHome | RootApi | Root{key,rel} | Origin | Unknown
        │
        ├─ Selection page (standalone SSR; X-Mirador-Page → native/document)
        ├─ app-shell skeleton (root-aware) ── X-Mirador-Page ──┐
        └─ RequestCtx { app, root: RootRuntime, rel }           │
                 ├─ page/browse/source/content/nav/archive/...  │
                 ├─ UrlSpace (唯一页面 URL 生成器)               │
                 ├─ LinkMode::Mounted / RootRelative            │
                 └─ per-root caches/tokens; shared archive store
```

**不变量：**

1. 一个请求最多属于一个根；入口解析一次，后续 handler 不再从 URI 猜根、不再二次解码。
2. 单根前缀为空、不启用选择页、内部 URL 与现有行为一致；**单根 URL/HTML/重定向语义零变化**。
3. 所有根内文件访问都使用当前根 canonical `dir` + 根内 `rel` 夹紧；挂载名只用于路由与显示，不参与文件系统路径。
4. 所有页面 URL、重定向、操作链接只由 `UrlSpace` 生成；所有外部 URL → 根内路径只在入口/URL 空间内转换。`SiteUrls` 提供 origin 级端点（`/_assets`、`/_format`、首页 `/`）。
5. 根集合在进程生命周期内固定；修改根集合必须重启。save-only 不改路由。
6. 根相关缓存、token、解锁授权按根隔离；共享的提取缓存/插件/限额不携带根前缀。
7. Markdown 的根相对链接保持“当前根内根相对”语义（`/foo` → `/<root>/foo`）；离线包/单文件包内部仍是包内相对路径。原始 HTML/XHTML 与 CSS 不重写（见 7.4 已知边界）。

### 3.2 根模型：`src/roots.rs`（共享领域层）

新增独立模块 `src/roots.rs`（已落地）并由 `lib.rs` 导出，集中处理规则，禁止 CLI、设置页、已存 `[roots]` 各写一套：

```rust
pub const MAX_ROOT_NAME_CHARS: usize = 24;
pub const DEFAULT_ROOT_NAME: &str = "default";

pub struct RootName(String);              // 已 trim + 校验
pub struct RootEntry { pub name: RootName, pub path: PathBuf } // 运行期为 canonical

pub struct RootSet(Vec<RootEntry>);       // 非空、根名唯一、顺序有语义
pub enum RootNameError { Empty, TooLong, DotSegment, ForbiddenChar, Control,
                         Reserved, UnsupportedChar }
pub struct RootRowError { pub message: String, pub row: Option<usize>, pub part: RootPart }
```

职责：

- **名称规则**：trim；空/纯空白、`.`、`..`、`/`、`\`、`:`、控制字符、长度 >24 字符拒绝；保留名拒绝；重名（按 trim 后精确比较）拒绝。大小写敏感；不静默做 Unicode 归一化/大小写折叠。
- **路径规则**：逐条 trim、按调用 cwd/原始路径 canonicalize、必须为目录，并统一检查 `read_dir` 可读（CLI 与设置页一致；CLI 报 `根目录无法读取（权限不足）: {路径}`）。同一 canonical 路径允许挂多个名字；根数量不设业务上限（受正常表单/内存约束）。
- **解析入口**：`roots_from_cli_values(values: &[String])`（按 §3.8 的 `--root` 取值语法解析：单根裸路径 → `default`、单根 `name:path` → 该名、多根全部 `name:path`，按声明顺序）、`RootSet::from_entries`（设置页行校验后组装）、`resolve_run_roots(cli, stored, explicit)`（显式整体替换 / 已存 `[roots]` / cwd 默认）。`--root` 值的拆分是一个纯函数 `parse_root_value`，确定性、不访问文件系统；路径存在性/可读性在之后的校验阶段统一检查。旧顶层 `root` 不再进入解析入口，由严格加载器直接拒绝。
- **显示名规则**（解决持久化无法区分来源的问题）：`roots.len() == 1 && name == "default"` → 目录 basename（保持 `--root` 裸路径/脚本迁移后的现状）；其余单根 → 根名（`--root 文档:./docs` 显示「文档」）；多根 → 根名。**单个 `--root default:./docs` 因此也按 `default` 规则显示 basename**；持久化只存 name→path，采用确定性规则，不额外存来源。
- **持久化 raw 类型（最终决定）**：`StoredSettings.roots: Option<RootMap>` 保留原始字符串与顺序，校验前不丢行；**二进制不兼容旧配置**：严格加载遇到顶层 `root` 立即启动失败并指向 `scripts/migrate-roots.mjs`（不改原文件、不写运行记录），不再有“读取时迁移/读取兼容”；`[roots]` 是唯一持久化形式，启动成功/设置保存后只写 `[roots]`。迁移由脚本完成：旧 `root` 写入 `[roots]` 的 `default`；`root` 与 `[roots]` 共存时保留 `[roots]`（已有条目时只删 `root`，空表时把 `root` 值移入 `default`）；脚本不迁移运行记录。
- **顺序**：**必须启用 `toml` 的 `preserve_order` feature**（当前 `Cargo.toml` 的 `toml = "1"` 默认 feature 为 `std/serde/parse/display`，`toml::Table`/反序列化内部 map 为 `BTreeMap`，会按名称排序；`indexmap` 已作为 toml 依赖存在，启用 feature 不引入新包但需验证 lockfile 与全量测试）。`RootMap` 自定义 `Serialize`（按 Vec 顺序写 map）/`Deserialize`（按解析顺序）；`effective_from_stored` 的通用 JSON overlay **不得**覆盖根字段，根单独合并/校验。
- **保留名**：`_assets`、`_format`、`_nav`、`_archive`（当前/未来的 origin 内部路径）与根路由冲突；精确保留并统一拒绝；未来 `__*` 命名空间不在保留名单内。错误文案：`根名「{name}」是保留名称，请换一个名称。`（已确认，见 copy-checklist §3）。
- **字符集/emoji（已确认）**：白名单为中文、字母、数字、空格与 `-_.`，emoji 被拒绝；24 字按 Unicode 标量值（Rust `chars().count()`）计；前端/后端/CLI/设置页/已存 `[roots]` 必须使用同一算法，不能不一致。若未来支持更广 Unicode，需单独立项并给出组合 emoji 计数与 TOML/URL 编码规则。

### 3.3 请求入口与根上下文

建议新模块 `src/server/target.rs`（或并入 routing 但保持独立函数），在 `app()` 的 fallback 最前面、app-shell/API/bypass 分支之前调用：

```rust
pub enum RequestTarget {
    Selection,                         // 多根 "/"
    Root { root: RootKey, rel: RootRel, trailing_slash: bool, api: Option<RootApi> },
    Origin,                            // 已由 asset/_format 等处理或显式 origin 分支
    Unknown,                           // 多根未知首段 → rootless 404
}

pub enum RootApi { Nav, Archive }

pub struct RootRel(String);            // 根内逻辑路径：一次解码、去前导 '/'、不含根名段
```

- `Single`：`/` 及全部路径落入唯一根（空前缀），保持当前行为；内部 `/_nav`、`/_archive`、`/_format`、`/_assets` 保持原路径。
- `Multiple`：`/` → `Selection`；`/<name>` → 301 到 `/<name>/`（保留 query）；`/<name>/...` → `Root`；`/<name>/_nav`、`/<name>/_archive`（带正确 `__mirador` 标记）→ `RootApi`；其他首段 → `Unknown`（**不回退默认根**，rootless 404，避免静默落到某根）。
- 根内 `rel` 解析只做一次 percent-decode；路径夹紧仍用当前根 canonical `dir`，`..`/NUL/反斜杠/编码斜杠按现有规则；不把外部前缀拼进文件路径。
- **保留原始外部 URI**：`RequestMeta { method, uri, headers, query }` 始终保留完整外部 path+query，用于 bypass cookie 哈希（`bypass_token` 必须对外部 URI 计算）、verbose 日志、Referer 校验、错误/审计。做“逻辑剥离”，**不做泛化 middleware 原地改 `Uri`**（会与显式路由、bypass、日志、Referer 冲突）。
- **`RequestCtx`**：
  ```rust
  pub struct RequestCtx<'a> {
      pub app: &'a AppState,
      pub root: &'a RootRuntime,
      pub rel: RootRel,
      pub urls: &'a UrlSpace,
  }
  ```
  处理函数改为接收 `&RequestCtx` / `&RootRuntime` + 明确 `rel`；`AppState` 不再保存请求根，只保存 `RootSet`/`RootRuntime` 表与共享状态。`AppState.root` 应彻底移除，避免“隐式默认根”残留导致漏改。
- **`handle` 顺序**：一次解析 target → `X-Mirador-Page`（选择页返回 native/document；其余走同一 target）→ bypass cookie（对原始 URI）→ app-shell（选择页/Unknown 返回 None；Root 用同一 target 构造骨架）→ 普通处理。`handle_inner` 不再重复解码/探测根。
- **rootless 错误页**：新增无根 chrome 的错误模板（无 nav、无根面包屑；保留 home `/` 与外观按钮；错误页「返回首页」`/`）；不挂 `nav` 岛，避免发起根作用域 `_nav`。选择页同理不挂 nav。
- **page API**：`PageApiResponse` 可沿用现有 `Document` 表示选择页/native 回退；建议显式新增 `Native` 或注释清楚的 `Document` 分支，客户端对选择页/错误回退强制整页导航。重定向的 `Location` 由 `UrlSpace` 生成带前缀的外部 URL，`page_api_response` 原样转发。

### 3.4 每根 `RootRuntime`

建议 `AppState` 持：

```rust
pub struct RootRuntime {
    pub key: RootKey,
    pub entry: Arc<RootEntry>,   // name + canonical path
    pub display_name: String,    // 单根 default → basename；其余 → 根名
    pub urls: UrlSpace,
    pub docs_cache: Mutex<HashMap<PathBuf, CacheEntry>>, // 根相关渲染结果
    pub zip_tokens: Mutex<HashMap<String, ZipToken>>,    // 根 + 用途绑定
    pub archive_unlocks: ArchiveUnlocks,                 // 或共享 + 根作用域 key（见 7.3）
}
pub struct AppState {
    pub roots: Arc<RootSet>,
    pub runtimes: HashMap<RootKey, Arc<RootRuntime>>,
    pub plugins: Arc<PluginHost>,
    pub archives: ArchiveStore,   // 物理路径 key，可跨根共享
    pub limits: Limits,
    pub runtime: Option<Arc<RuntimeSettings>>,
    ...
}
```

好处：从类型上消灭“缓存/token 忘带 root key”的隐患；共享的归档提取缓存/插件/限额仍只存一份。`ArchiveStore` 的提取结果只存物理内容，不能把根前缀写入缓存；链接在请求时由 `UrlSpace` 生成。

### 3.5 URL 空间：唯一的页面 URL 生成器

```rust
pub struct UrlSpace { prefix: Option<String> /* 已编码的根段，单根 None */ }
impl UrlSpace {
    pub fn single() -> Self; fn for_root(name: &RootName) -> Self;
    pub fn site_home(&self) -> &'static str; // "/"：选择页（多根）/根目录（单根）
    pub fn root_home(&self) -> String;        // "/" 或 "/<encoded-root>/"
    pub fn file(&self, rel: &str) -> String;  // 编码后的根内文件 URL
    pub fn dir(&self, rel: &str) -> String;   // 带尾斜杠
    pub fn with_query(&self, rel: &str, q: &str) -> String;
    pub fn root_api(&self, api: RootApi, query: &str) -> String; // _nav/_archive（建议根作用域）
    pub fn is_root_home_path(&self, path: &str) -> bool;
    pub fn strip_external<'a>(&self, external: &'a str) -> Option<&'a str>; // 仅测试/Referer/转换边界
}
pub struct SiteUrls;
impl SiteUrls {
    pub const HOME: &'static str = "/";
    pub fn asset(name: &str, version: &str) -> String; // 始终 /_assets/...
    pub fn format() -> &'static str;                   // 始终 /_format?__mirador=format
}
```

**必须区分的语义：**

| 语义 | URL | 使用位置 |
|---|---|---|
| 站点首页（选择页/单根根目录） | `/` | topbar home、根面包屑根名、错误页返回首页、空态 home、客户端 fallback |
| 当前根首页 | `/`（单根）或 `/<name>/`（多根） | 目录父级到根、目录空态「返回上一级」、根级归档取消、根目录 zip 空名 |
| 根内页面 | 单根 `/rel`；多根 `/<name>/rel` | 目录行、文档/源码、归档虚拟路径、导航文件、Markdown 链接、`data-media-src` |
| 根内 API | 单根 `/_nav` / `/_archive`；多根 `/<name>/_nav` / `/<name>/_archive` | 导航/懒加载、归档解锁表单、取消、303/JSON redirect |
| origin 级服务 | `/_assets/*`、`/_format`、settings origin `/settings*` | 字体/CSS/JS/Worker/格式化/设置页 |
| 查询参数 | `?raw=1`、`?download=1`、`?download=zip`、`?__mirador=...` | 附着在页面 URL 上；不改前缀 |

建议统一由 `UrlSpace`/`SiteUrls` 输出所有页面 URL 与重定向；`browse.rs` 的空态判断由字符串 `parent_href == Some("/")` 改为结构化 `RootRel`/`is_root` 判断；禁止在页面 handler 中新写 `format!("/...")`。这能避免“逐个 handler 加前缀”的补丁式扩散，并让单根通过 `UrlSpace::single()` 得到与今天完全相同的结果。

> 内部端点决策（已确认）：**根相关的 `_nav`/`_archive` 采用根作用域**（`/<name>/_nav`、`/<name>/_archive`），与根 URL 空间一致、请求入口统一解析根、无需第二个 root 标识通道；`_assets`/`_format` 保持 origin 级不变。备选 `/_nav?__mirador=nav&root=<key>` + `_archive` 表单 root 字段方案不采用。单根路径保持不变。

### 3.6 链接模式：标记、离线、导出、归档

```rust
pub enum LinkMode<'a> {
    Mounted(&'a UrlSpace), // 在线页面：根内根相对 /foo → /<root>/foo；生成外部 URL
    RootRelative,          // 离线包/单文件包：输出根内逻辑路径，不包含根前缀
}
```
- `render_markdown_with_sourcepos(input, doc_rel, links: LinkMode)`：在线内容传 `Mounted(urls)`；`offline.rs` 传 `RootRelative`，保持现有包内 rewrite 逻辑；单根 `Mounted(empty)` 与 `RootRelative` 输出一致，确保单根 HTML 不变。`MD-03` 的“根相对/相对/解码两次再编码一次”规则仍由 `rewrite_target` 唯一实现，只增加链接模式。
- Markdown 根相对 `/` 映射到当前根首页 `/<root>/`（保持“根内根相对”语义）；生成式 chrome 的首页链接仍用 `/`。原始 HTML/XHTML 与 CSS 不重写，绝对 `/foo` 仍按 origin 解析（已知边界，见 7.4）。
- 导出/离线：在线动作 URL（`?__mirador=offline`、`raw/download/prepare/token`）由 `UrlSpace` 带前缀；客户端导出按当前页面 URL 解析链接；**递归抓取必须限定在当前根前缀内**，把 `/`、`/<root>/` 自身、其他根路径与 origin 级资源按边界排除/处理；导出包内部不写入根名前缀。服务端 `offline_package` 继续只沿当前根/归档提取根收集，token 绑定根+用途；归档离线同样以最内层提取根为包根。
- 归档/导航：`archive::detect(current_root, rel)`、`ArchiveAccess` target/取消/redirect 均基于根内 rel 与 `UrlSpace`；归档解锁 POST 端点根作用域化后，表单 `path` 仍是根内相对路径；Referer 校验必须先用当前根前缀剥离再比较 `archive_rel`；取消根级归档回 `/<root>/`，不是选择页 `/`。
- 缓存：每根 `docs_cache`；不把带根前缀的渲染结果跨根复用；归档提取缓存按物理路径共享，安全。
- 原始 HTML 原始字节/同源边界不变；Markdown 内嵌 raw HTML 的绝对链接不重写，与现有安全边界一致。

### 3.7 选择页（独立 SSR standalone）

- **独立服务端文档，不走 app-shell**：`src/server/root_page.rs`（或 `roots_page.rs`）复用 `document_head`、主题首帧、CSP nonce、`appearance_pop_html`、`palette_options_html`、`app.css` 与 `app.js`；输出 `html.roots-standalone-html`、`body.roots-standalone-body[data-page="roots"]`、无 `.topbar`/`.app`/`.shell`/`.content-card`/nav。
- **路由**：入口 target `Selection` 时 GET/HEAD 输出选择页；`maybe_shell_response` 对 Selection 返回 None；`X-Mirador-Page` 对 `/` 返回 native/document（客户端 `window.location.assign('/')`）。单根不启用 Selection。根页面 home/根面包屑/错误页 home 仍写 `/`；可给这些链接加 `data-native` 减少一次 API 往返，但不是正确性所必需。
- **样式与滚动**：新增 `web/src/styles/roots.css` 并最后导入；用更高特异性同时覆盖 ≥901 与 ≤900 两处固定壳 `html/body { overflow-y:hidden }`；选择页 `height:auto`、`overflow-y:auto`，整页滚动，不出现 `.content-card`/卡内滚动；不改现有固定壳规则，保持 UI-02 单根断言。`dvh` 前保留 `vh`；`color-mix()` 放 `@supports` 并提供纯色回退；`hover` 只在 `@media (hover:hover)`；移动端/无 hover 完整换行、卡片自适应增高、无省略；320/390/768/1024/1440/1920 与横屏按原型断点。
- **脚本**：`app.ts` 增加 `data-page="roots"` standalone 分支（放在 settings 分支之后、`mountMediaViewer` 之前），只 `bootLegacy` 挂载所需岛并返回，避免为选择页挂媒体查看器；`data-app-shell` 不存在。
- **Tooltip（已确认独立 `roots` 岛）**：原型静态图用“外层 wrapper + 同级浮层”模拟视觉；正式实现新增轻量 `roots` 岛，把 tooltip 放到 body 级 portal，按 `getBoundingClientRect` 定位、视口夹取/上下翻转、hover/focus 总是显示、离开/失焦/Esc/滚动/resize 关闭、`pointer-events:none`；`data-islands="appearance roots"`，UI-10 岛清单 17→18，更新 island 聚合测试。零新增岛的外层 wrapper CSS 备选不采用。移动端/无 hover 不显示 tooltip，名称完整展示。
- **无障碍**：`.sr-only` H1「选择目录」、`<title>选择目录 · mirador</title>`；卡片整张 `<a>`，可访问名称=根名（「进入目录」与文件夹图标 `aria-hidden`）；tooltip 不重复作为链接名称；焦点环落在未裁切的外层/link；外观按钮保留 aria-label/expanded，浮层 Esc/外点关闭、回焦。
- **背景**：纯色 M3 tonal 底 + 实心 Material `folder`（`--icon-fill:1`，现有图标子集含 `folder`），按根名派生色相/倾斜/出血，无渐变；不读取目录内容、不发请求；颜色用现有 token，`color-mix`/`hue-rotate` 放兼容边界内。选择页无可见标题、无路径/计数/按钮；右上 44px 固定外观按钮避让安全区，滚动时保持固定。

### 3.8 配置、CLI、运行单元、设置页

**CLI 与启动**（`src/cli.rs`、`src/settings.rs`、`src/main.rs`、`instance.rs`、`boot.rs`）：

- `Cli.root` 由 `Option<PathBuf>` 改为多值 `Vec<String>`（已落地；`--root` 可重复，也可一次写多个；`num_args = 1..` + `Append`，`--root a --root b` 与 `--root a b` 两种写法均成立；`explicit_flags` 仍只含 `root`）。帮助文案：`服务根目录；可写多个。单根可用路径（保存为根名 default）或 name:path；多根每项用 name:path（如 文档:./docs 设计:./design）；相对路径含冒号时写成 ./foo:bar；默认当前目录`；`--host` 帮助为「监听地址；默认只监听本机，局域网访问设为 0.0.0.0（无认证，所有根目录可读）」。**不新增 `--mount`**；**删除 `apply_stored_service` 对 `root` 的回填**，由 `resolve_run_roots` 原子决定集合：显式 `--root`（一个或多个值）整体替换；否则已存 `[roots]` → cwd `default`。**旧顶层 `root` 不在回退链中**：严格加载 `load_stored_checked` 遇到即启动失败并提示运行 `scripts/migrate-roots.mjs`（不改原文件、不写运行记录）。
- **`--root` 值解析（纯函数，无 fs 访问）**：`parse_root_value(raw)` 按 §1 的三条规则（路径前缀优先 → 冒号在第一个 `/` 或 `\` 前按 `name:path` → 其余按路径）拆分并返回 `Path`/`Named`/`InvalidNamed`；`roots_from_cli_values` 再按总数决定：总数 = 1 时裸路径 → `default`、命名项 → 该名；总数 ≥ 2 时任何裸路径报 `--root 多根时每项都需要 name:path 格式：{原始值}`。空名/空路径报 `--root 需要 name:path 格式：{原始值}`。
  - 示例（全部为 RUN-11 用例）：`--root ./docs` → 单根 `default`；`--root 文档:./docs` → 单根「文档」；`--root 文档:./docs 设计:./design`（或重复 `--root`）→ 多根；`--root docs:C:\docs design:D:\design` → Windows 多根；`--root /tmp/a:b`、`--root ./foo:bar`、`--root dir/file:part` → 按路径；`--root :path`、`--root docs:` → 命名格式错误；`--root ./docs ./design` → 多根裸路径错误；`--root ./foo:bar ./design` → 两项都按路径 → 多根裸路径错误。
  - 帮助与 README 已说明“第一段含冒号的相对路径写成 `./foo:bar`”与“多根每项 `name:path`”；不根据路径是否存在做猜测，也不做 `--root` 与 `--mount` 的隐式混用。
- 启动顺序保持：读取并严格校验已存配置（旧 `root`/损坏 TOML/`[roots]` 结构错误在此失败，不改原文件）→ 解析/校验全部根（名称、重名、保留名、24 字、`--root` 值语法、canonicalize/is_dir/可读）→ 预览/导出大小 → 资源限制 → TLS → 写 `settings.toml`；`run.lock` 已创建但无 settings 写回（与现有失败副作用一致）；`--from` 复制整份配置（含 `[roots]` 与顺序），随后显式参数整体覆盖；`toml` 已启用 `preserve_order`，托管 TLS 改写保持 `[roots]` 顺序并有测试。CLI 路径错误沿用 `无法解析根目录: {原始值}`、`根目录不是目录: {路径}`，并新增统一可读性检查 `根目录无法读取（权限不足）: {路径}`。
- 写回：`StoredSettings.roots` 只写 `[roots]`（保留声明顺序、写 canonical 路径；规范写回中表区先写 `[roots]`、再接非空 `[plugins]`）；旧 `root` 不写。`EffectiveSettings.roots: RootSet`；`RunningState.roots`；`RuntimeContext` 携带根集合；`RuntimeRecord.roots: RootSet` 序列化为 `[[roots]]`（每项 `name`/`path`，无 `root` 字段）；**旧运行记录不兼容**：仅含旧 `root` 的记录解析失败，由 `cleanup_stale_runtime` 视为无效记录删除（升级前应停止旧实例，重启后重建记录；不再做兼容反序列化）；`default_root` 记录启动时当前目录（canonical），供设置进程区分默认根与覆盖，不参与根集合；banner 单根 `root:` 不变、多根 `roots: N 个` + 逐行；`0.0.0.0` 警告按文案清单。
- 运行记录与 `instances`：新记录写 `[[roots]]`；旧记录不兼容并清理；`instances` 单根保留 `root` 路径并新增 `roots`，多根 `root: null` + `roots: [{name,path}]`，TTY/TSV 五列与顺序不变，根目录列多根显示 `N 个根：名称列表`（已确认）；测试 harness 的 TOML 解析已支持 `[roots]`/`[[roots]]`（`parseRootBlocks`/`firstRoot`）。
- 迁移脚本（已落地）：`scripts/migrate-roots.mjs [--write] [--config-dir <目录>] [--json] [--verbose] [settings.toml...]`；默认只预览，`--write` 原子写入并在首次改动前备份 `<file>.bak`（不覆盖已有备份）、幂等、保留其它键/注释/BOM/CRLF/插件表；`root` 与 `[roots]` 共存时保留 `[roots]`（`[roots]` 空表则把 `root` 值移入 `default`）；不迁移运行记录；单文件错误不中断其它文件，失败退出 1、参数错误退出 2。用法/输出/错误文案见 copy-checklist §5。
- `settings-link` 无根字段、无需改链接模型；设置进程从运行记录恢复 `roots`（只校验结构，不要求运行目录仍存在，避免目录被移走后打不开设置页）；全局设置页使用占位 `RootSet`，不渲染根编辑器。

**损坏/非法旧配置（最终决定，P1 已落地）**：

- **二进制不兼容旧配置**：顶层 `root` 一律启动失败，提示 `运行单元配置仍是旧格式（root 字段），请先运行迁移脚本 scripts/migrate-roots.mjs 迁移后重试：{路径}`；不改原文件、不写运行记录。`[roots]` 根字段不进入“解析失败即丢弃、继续默认”的通用容错：`[roots]` 非表或值非字符串报 `根目录配置无效：[roots] 必须是名称到路径的映射。`；空 `[roots]`（无显式 `--root`）报 `至少保留一个根目录。`；根名非法/超长/重名/保留名/路径失效（含不可读）：若本次选中已存根则启动失败，不写回、不截断；显式根参数整体替换时只校验显式集合（已存非法根可被覆盖恢复）。
- 同时存在 `root` 与 `[roots]`：二进制按旧格式启动失败；由迁移脚本保留 `[roots]`（已有条目时只删除顶层 `root`，`[roots]` 空表时把 `root` 值移入 `default`）。
- 整份 TOML 语法损坏（已确认，已落地）：由原“警告 + 默认值启动”改为**启动失败且不修改原文件、不产生 `.bak`、不写运行记录**；提示 `运行单元配置无法解析：{路径}（{err}）。请修复该文件后重试。`；非 UTF-8 与顶层非表同样按无法解析处理。非根字段类型非法保持容错：告警并只丢弃该字段，写回前备份原文件；旧 `safe`/`html_port`/`no_search`/`search_*` 与未知键忽略并在写回时丢弃。RUN-02/SET-01 的既有容错测试已按此更新；原“损坏文件写回前备份”场景移至设置页保存路径（覆盖已被外部改坏的文件前仍备份 `.bak`）。
- 旧运行记录不兼容：`run/<code>.toml` 只有旧 `root`、无 `roots` 时解析失败并被清理，不列出、不参与在线判定；升级前应停止旧实例，迁移 `settings.toml` 后重启重建记录；迁移脚本不迁移运行记录。

**设置页根列表编辑器**（`settings_ui/*` + 新 `settings-roots.ts`）：

- **表单契约**：每行使用配对字段 `root_name_{id}` / `root_path_{id}`（id 单调递增，允许删除空洞；服务端按数字 id 升序读取，**不依赖 `HashMap`/multipart 顺序**）；可选 `root_rows` 计数。新增行取 max+1 追加；删除只移除 DOM；仅剩 1 行禁用删除；**服务端独立强制至少 1 根**；拒绝空行（不静默跳过）；旧表单只有 `root` 时兼容为单根 `default`；新旧字段同时出现时新字段优先。
- **校验与错误**：根名校验与 `roots.rs`/CLI 共用规则与测试向量（前端用码点计数，不能用 UTF-16 `.length`；服务端权威）；路径做非空+canonicalize/is_dir/可读；重名对后出现行报错；零根为组级错误。根行输入不要加 `required`（会触发浏览器原生气泡、绕过自定义行级错误）。
- **结构化错误**：把根表单错误从纯字符串升级为 `SettingsFormError { message, field: Option<String> }`（`root_name_2`/`root_path_2`/`root_rows`）；JSON 返回 `field`，普通 POST 重渲染写入 `data-confirm-field`；客户端复用 `fieldElementForName` 精确定位新行，展开「服务」并聚焦/滚动到首个错误；零行错误聚焦「添加根目录」。普通字段可暂时沿用现有 `settings_error_field` 兼容，**根错误不得再通过文案子串猜字段**。
- **回显/基线/确认**：`EditorValues.roots: Vec<RootRowValue>`；GET/失败重渲染保留用户输入；基线单独存根行快照（`#settings-roots-baseline` 或 data 属性），不塞进扁平 `BTreeMap<String,String>`；新增 `settings-roots.ts` 管理行 DOM、空行/重名校验、基线 diff，`settings-session.ts` 的 `collectFinalChanges`/`editableFields`/`initialFields` 跳过行字段并由根编辑器贡献“根目录”变更（确认弹窗文案已确认，见 copy-checklist §4：作为「服务」分组的一项，值按顺序显示 `名称：路径`、多项用 `；` 连接）；基线比较包含 `(name, canonical path)` 及顺序，**只改根名也要显示待重启**。
- **运行状态**：`RunningState.roots`；单根保持现有单路径行+复制；多根逐行根名 chip+路径+复制（aria-label `复制「根名」的根目录路径`）；待重启比较运行根集合 vs effective 根集合（顺序与名称都参与）。
- **保存/重启**：`settings_from_form` 返回已校验的 `RootSet`（避免二次校验）；save-only 更新 `snapshot.effective.roots`、待重启状态与基线，不改 `running.roots`/路由/URL；保存并重启保持现有 revision、写锁、TLS、确认弹窗、链接撤销流程；根集合切换在重启后生效，1↔2 根会改变 URL 方案（旧链接需重启后失效）。保存任何字段都会校验完整根列表（运行中根目录被删除时须先修复/移除）。
- 拆分建议：服务端根表单/HTML/错误放独立 helper 模块，避免 `page_form.rs`/`form.rs` 超函数行数限制；前端新 `settings-roots.ts`，避免 `settings-session.ts`（当前约 842 行）触 1000 行上限。

### 3.9 客户端应用壳与导航

- **根上下文很小**：`PagePayload` 增量加 `rootId`、`rootName`、`rootPrefix`（编码后的 origin 路径前缀，单根 `""`）、`homeHref`（`/`）；`body`/`#nav-panel` 镜像 `data-root-id`、`data-root-name`、`data-root-prefix`/`data-api-base`；`rel`/`currentPath` 继续根内相对；`location.pathname` 继续完整带前缀路径。初始骨架与 `applyPage` 都保留/写入；错误 fallback 用根上下文修正 `currentPath`（或置空），home 仍 `/`。
- **选择页 native 导航**：根页点击 `/` 时客户端先发 `X-Mirador-Page` 也可正确回退为 `document`→`window.location.assign('/')`；建议同时给 home/根面包屑/错误页 home 标 `data-native` 减少多余请求；`shouldHandleLink` 不得把选择页当内容路由。跨根跳转在首版不通过 SPA 完成（选择页整页进入，根间只经选择页），若未来允许，`loadRoute` 发现 `rootId` 改变时强制整页加载。
- **导航**：根相关 API 采用根作用域路径（见 3.5）；节点 `href` 由服务端带前缀，`path/active/dir` 保持根内相对，根名继续非链接 `<span>`；`mirador-nav-expanded` 多根加根命名空间（单根保持原 key）；请求带 `data-api-base`，不硬编码 `/_nav`。缺少根参数的 origin `/_nav` 在多根下返回 404/错误，不回退默认根。
- **其他客户端点**：`filetools` 在文件直接位于根下时不要把根面包屑 `/` 当父目录记录返回目标；`archive.ts` 校验 redirect 归属当前根/同源；`dirrows` 返回定位按完整 pathname 天然按根隔离；`dirzip` 用服务端行 href；`export/assets.ts` 递归限制当前根前缀，排除 `/` 与其他根；`media`/`data-media-src` 用服务端前缀；`appearance` 全局 share（预期）；`app.ts` 增加 roots standalone 分支不初始化媒体查看器；`fallbackPayload` 使用根上下文，不把前缀当 rel。
- **事件/状态**：`applyPage` 后 `body.dataset` 更新包含根信息；`data-islands` 选择页为 `appearance roots`（独立 `roots` 岛浮层，已确认）；页面级 `root` 切换需同步 nav panel 数据或强制整页加载。

---

## 4. 在现有架构下是否修改困难

### 4.1 难度结论

**中等偏高（架构级），但不是重写。** 若只在现有单根代码上零散加前缀/加字段，难度会升级为高且容易出错；按本方案的三个收敛点改造后，难度可控、工作可拆、单根可保持回归。

| 领域 | 现状耦合 | 难度 | 若按补丁式实现的风险 |
|---|---|---|---|
| 根模型/CLI/配置/迁移 | 单 `root` 贯穿 CLI、Stored/Effective、RuntimeRecord、Context、设置进程 | 中 | 优先级/旧配置/顺序/双写错乱 |
| 请求入口与根上下文 | `AppState.root` 全局；`handle_inner` 与 `app_shell` 各自重算根 | **高** | 骨架/API 根不一致、未知根回退、bypass cookie 失效 |
| URL 生成与重定向 | 25+ 处手拼 `format!("/...")`、`href="/"`、`data-*` | **高** | 漏前缀、双前缀、首页/根首页混淆、导出断链 |
| 导航 | `/_nav` 固定、根内路径、expanded 全局 key | 中 | 跨根串树/串展开状态、active 错位 |
| 归档/解锁/token | endpoint、target、Referer、zip token、解压缓存 | **高（安全）** | 跨根 token/授权泄漏、解锁后跳错根 |
| Markdown/离线/导出 | `rewrite_target` 与离线 rewrite 共享，假设 `/` 即导出根 | **高（语义）** | 在线链接错、离线包带入根前缀断链、导出跨根抓取 |
| 页面/选择页 | 新页面类型与独立滚动；无顶栏 | 中 | 固定壳裁切、app-shell 接管 `/`、tooltip 被裁剪 |
| 设置页 | 单 root 字段贯穿表单/baseline/确认/首错/帮助/运行卡 | 中高（L–XL） | 行错位、确认清单漏改、首错定位失败、保存语义错 |
| 客户端壳/导航/导出 | 硬编码 `/`、`currentPath`、`/_nav`、导出递归 | 中 | 错误页导航错、根上下文丢失、导出越界 |
| 测试/文档 | 88 功能点、单根硬编码、harness 只解析顶层 TOML | 工作量大 | 删除/改写单根断言导致回归失守 |
| 整体 | — | **L–XL** | 补丁会留大量隐藏耦合，后期成本更高 |

粗估：仅服务端请求/URL/渲染/离线/必改前端约 10–15 人日；加配置/CLI、设置页前后端、选择页与视觉、测试/文档/验收，整体约 **4–6 周单人**量级（不含长时间评审等待）。这是规划级估计，不是交付承诺。

### 4.2 最难/最容易被低估的 8 个点

1. **Markdown 在线/离线双模式**：`rewrite_target` 输出带根前缀会污染离线包；必须 `LinkMode::Mounted` vs `RootRelative`，且 `MD-03` 仍是唯一重写路径。缓存按根隔离。
2. **`_assets`/`_format` 不能根前缀化**：CSS 字体、highlight Worker、导出内嵌都以 `/_assets` 为 origin 级；若“统一前缀 everywhere”会破坏大量既有契约/Worker/导出。根相关只到 `_nav`/`_archive`。
3. **空白前缀的特殊历史**：`browse.rs` 空态用 `href == "/"` 判断浅/深、导出只排除 `/`、`page_crumbs` 根链接 `/`；多根下根首页 `/<name>/` 与选择页 `/` 必须分开建模（`site_home` vs `root_home`），不能继续靠字符串比较。
4. **zip token**：当前只存 `rel`；`/A/docs` 生成的 token 在 `/B/docs` 同 rel 下可被接受，可能返回 A 根打包内容。必须绑定根（并建议绑定用途：目录 zip/离线）。
5. **归档解锁**：endpoint/cancel/target/303/JSON redirect、Referer 校验都基于外部路径；根前缀化后必须先去前缀再比 `archive_rel`，并确认授权是否按根隔离。Cookie 仍只存不透明会话。
6. **`--from` 与 `toml` 顺序**：`copy_tls_for_run_unit` 的 `toml::Table` roundtrip 会重排 `[roots]`；已启用 `toml` 的 `preserve_order` 并覆盖 `--from`/TLS 改写路径，`RootMap` 有序序列化保留声明顺序并有测试；损坏回退路径不再重写配置（严格加载直接失败）。
7. **单根显示名与持久化**：`--root` 裸路径/脚本迁移后的 `default` 显示 basename，`--root 文档:./docs` 这类命名单根显示根名，而持久化只存 name→path；采用确定性规则 `default`→basename、其余→name，不额外存来源。
8. **设置页基线/确认弹窗**：现有 `initialFields`/`editableFields` 无法表达新增/删除行；不改就会“根列表改了但确认弹窗显示无改动”；行级首错需要结构化 `field`，不能靠错误文案子串匹配。

### 4.3 保留现有架构优点的边界

- 不把每个根做成独立服务/子域名/端口；不影响 CSP、TLS、设置独立 origin、单文件嵌入资产、归档提取根边界；
- 不重写目录/文档/源码/媒体/导出/归档主体，只在入口根上下文、URL 生成、链接模式、根状态隔离四处改动；
- 不在响应 HTML 上做全局字符串替换/后处理加前缀（脆弱、破坏 `Location`/data 属性/原始 HTML 边界）；
- 不通过删除/放宽单根断言来“通过”多根。

---

## 5. 备选架构与不推荐理由

| 方案 | 做法 | 结论 |
|---|---|---|
| A. 请求级 RootContext + RootSet + 每根 RootRuntime（推荐） | 单 Router；入口解析 target；显式 RootCtx；UrlSpace；每根 cache/token/unlock | 根解析唯一、状态隔离自然、单根空前缀平滑；工作量集中在迁移 |
| B. 每根独立 Router/AppState，axum `nest("/<name>", router)` | 每根一个 Router 与状态，共享插件/归档 store | **不推荐**：仍要解决所有链接前缀（`href="/..."` 会逃出 nest）；内部端点/API/选择页/退出行为更复杂；缓存/token 易重复或泄漏；仍需 UrlSpace，收益低 |
| C. 子域名/虚拟主机每根一个 | 每根独立 origin | 不符合 `/<name>/...` 需求；改变 TLS/Cookie/CSP/同源只读边界与导出语义；不考虑 |
| D. 每根独立进程 + 反向代理 | 外部 proxy 路由 | 违背单二进制/离线/单端口；选择页与运行单元模型不符；不考虑 |
| E. 在现有 handler 里逐处拼前缀/加 `if multi_root` | 最小表面改动 | **补丁式，拒绝**：25+ 链接点、缓存/token/Referer/导出/客户端隐藏耦合必漏；单根回归难保证 |
| F. 响应后处理统一加前缀 | 改写 HTML 字符串 | 脆弱；会破坏原始 HTML 边界、数据属性、JS 行为与 Location；拒绝 |

---

## 6. 改动范围清单（代码地图）

| 模块/文件 | 改动 |
|---|---|
| 新增 `src/roots.rs`（P1 已落地） | `RootName`/`RootEntry`/`RootSet`/`RootMap`/错误、CLI/设置页/已存 `[roots]` 共用规则、`parse_root_value`/`roots_from_cli_values`、顺序与显示名规则 |
| 新增 `scripts/migrate-roots.mjs`（P1 已落地） | 旧 `root` → `[roots]` 离线迁移：默认预览、`--write` 原子写与首次改动前 `.bak` 备份、幂等、保留其它键/注释/插件表、`root` 与 `[roots]` 共存规则、`--config-dir`/`--json`；不迁移运行记录 |
| 新增 `src/server/target.rs`（或等价） | `RequestTarget`/`RootRel`/根解析、保留名/未知根/301 逻辑 |
| 新增 `src/server/url.rs` | `UrlSpace`、`SiteUrls`、`RootApi`、编码/去前缀 |
| 新增 `src/server/root_page.rs` | 独立选择页模板/响应、CSP/主题/外观按钮/根岛 DOM、数据属性 |
| 新增 `src/server/settings_ui/roots.rs` | 根列表表单解析/HTML/错误字段、帮助/基线辅助（控制文件规模） |
| 新增 `web/src/styles/roots.css`、`web/src/islands/roots.ts`（已确认独立 `roots` 岛 tooltip） | 选择页样式/断点/整页滚动/tooltip 岛（UI-10 17→18） |
| 修改 `src/cli.rs`、`src/settings.rs`、`src/main.rs`、`src/instance.rs`、`src/server/boot.rs`（P1 已落地） | `--root` 单/多值解析、根集合选择/校验（`resolve_run_roots`）、严格加载（旧 `root` 启动失败）、`[roots]` 写回、`--from`、运行记录 `[[roots]]`（旧记录清理）、banner |
| 修改 `src/server.rs` | `AppState`（RootSet/RootRuntime 表、去 `root`）、Router/入口 dispatch、日志/外部 URI、`app()` |
| 修改 `src/server/routing.rs`、`app_shell.rs`、`paths.rs` | 入口解析与 API/bypass/shell 统一、选择页 native、RootCtx、UrlSpace、目录 301、shell 参数 |
| 修改 `src/server/page.rs`、`document.rs`、`browse.rs`、`browse/rows.rs`、`browse/archive_offline.rs`、`mime.rs`、`source.rs`、`content.rs` | 根标签、面包屑/首页/动作/行/空态/归档链接、根显示名、缓存按根、离线根 |
| 修改 `src/server/nav.rs`、`archive_unlock.rs`、`dirzip.rs`、`archive.rs`（少量） | 根作用域 `_nav`/`_archive`、href、Referer/target/redirect、token 绑定、根目录 zip 名、`detect(current_root, rel)` |
| 修改 `src/render.rs`、`src/offline.rs`、`offline/rewrite.rs`、`web/src/islands/export/*` | `LinkMode`、离线/导出的根边界与递归限制、无前缀包内链接 |
| 修改 `src/server/settings_ui/*`、`src/server/settings_runtime.rs`、`src/instances_cli.rs`、`src/server/settings_ui/global.rs` | 根列表编辑器/运行状态/待重启/结构化错误/设置进程恢复/`--from`/instances |
| 修改 `web/src/shell/app-shell.ts`、`web/src/app.ts`、`web/src/islands/nav.tsx`、`filetools.ts`、`archive.ts`、`dirrows.ts`、`settings-*.ts`、`export/*` | 根上下文/API base、选择页 native、tooltip 岛、导航命名空间、返回定位/导出边界/设置行编辑器 |
| 测试/夹具/规范/文档 | 新增 5 功能点 + 扩展既有；harness 多根/TOML；视觉证据；README/architecture/CHANGELOG/报告 |

已确认可基本不动：`tls.rs`（HTTP→HTTPS 308 保留原 path/query）、CSP 生成、压缩、日志格式、`settings_link.rs`（无根字段）、插件宿主、归档提取实现、`document_head` 主体、主题 token/六套色板。

---

## 7. 关键语义与安全边界

### 7.1 单根零变化

- 单根 `--root`（裸路径或 `name:path`）、脚本迁移后的 `default` 根：`/` 直接目录页、无前缀、无选择页；`/_nav`/`/_archive`/`/_assets`/`/_format` 路径不变；根显示名：`default` 规则→basename，其他单根→根名；Markdown/离线输出不变；banner 单根不变；设置页单根运行状态/编辑器保持可用（编辑器仍显示一行根列表，这是已确认的 UI 变化）。旧顶层 `root` 不再被二进制读取或迁移（启动失败并指向 `scripts/migrate-roots.mjs`）。
- 现有 88 功能点单根断言保留；新增多根场景单独写，不批量改写旧断言。`RootSet`/`UrlSpace` 先在单根等价重构，通过全量后再开多根门。

### 7.2 根与路径安全

- 根名只做 URL/显示，绝不直接拼进文件系统路径；文件路径始终 `root.path` + 根内 `rel`，canonicalize 后 `starts_with(root.path)`。
- URL 只解码一次；`%2f`/`..`/NUL/反斜杠按现有规则；根前缀剥离不能吞掉/二次解码；未知根 404 不回退默认根；保留名拒绝；`/<root>` 301 保留 query；`/<root>/../other` 必须在当前根边界失败。
- 归档内边界不变；归档离线/嵌套提取根不变。

### 7.3 token / 授权 / 缓存隔离

- 目录 zip token、离线 token：绑定根（+用途），`serve_dir_zip_token` 校验根；token URL 在根前缀路径下；测试 A 根 token 在 B 根同 rel 拒绝。
- 归档解锁：`ArchiveUnlocks` 按根作用域（推荐每根独立或授权 key 含根 id），同一物理归档跨根挂载不自动共享密码授权；Cookie 仍 origin 级 opaque session；Referer 去根前缀后校验同归档子树。
- 归档提取缓存：物理路径+mtime+size+密码指纹，可跨根共享（内容相同）；不能缓存带前缀 URL。
- Markdown/渲染缓存：每根 `RootRuntime.docs_cache`；忽略根名变化/根数变化的旧缓存天然随重启失效。
- 导航 expanded 本地状态：多根按根命名空间隔离；单根保持旧 key。
- 根集合 immutable per process；save-only 不改根/路由。

### 7.4 已知边界（必须写入规范，不要暗中改变）

- 原始 HTML/XHTML 原字节直出、不重写：文档内绝对 `/foo`、CSS `url(/foo)` 仍按 origin 解析，多根下可能落到选择页或另一个根；相对链接保持当前根。单根不变。不要为了“统一”给原始 HTML 注入 `<base>` 或改写字节（违反 SEC-06/07、`base-uri 'none'`）。
- Markdown 原始内嵌 HTML 链接不经过 `rewrite_target`；Markdown 标准链接由 `LinkMode` 处理；导出包内部路径不带根前缀。
- 选择页是固定外壳滚动规则的明确例外：`UI-02`/`UI-03` 的既有“所有页面固定外壳内部滚动”措辞需限定为常规主站页面，选择页由 UI-13 规定整页滚动；不要删除旧断言。
- 根数变化（1↔2）需重启；修改前生成的书签/链接在切换后按新 URL 语义（旧 `/foo` 在多根下变成 `/<name>/foo`）。
- 根集合校验失败不写回；旧配置不兼容：旧 `root`、损坏 TOML、`[roots]` 结构错误启动失败并指向迁移脚本（不改原文件、不写运行记录）；`[roots]` 异常不静默截断/不静默改用 cwd；旧运行记录不兼容并清理；非根字段保持容错。

---

## 8. 实施阶段、测试与文档计划

### 8.1 功能点与四件套

新增 5 个功能点（RUN-11 已随 P1 落地；分类/小类不变，总数由 88→93；分支行/断言数按实现后最终统计）：

| 新功能点 | 位置 | 职责 |
|---|---|---|
| RUN-11 多根 `--root`、`[roots]` 持久化与迁移脚本 | runtime/cli | `--root` 值语法（路径/`name:path` 判定、单/多根、冒号边界）、整体替换、默认/已存 `[roots]`、严格旧配置（旧 `root` 启动失败）、`[roots]` 写入/顺序、`scripts/migrate-roots.mjs`、24 字/重名/保留名、banner、运行记录 `[[roots]]`（旧记录不兼容并清理）、`instances` |
| SET-11 设置页根列表编辑器与多根运行状态 | settings/page | 行编辑器、增删/首错、baseline/确认、保存/重启、单根回归 |
| SEC-10 多根前缀路由、根名解析与跨根边界 | security/boundary | 入口解析、301/404、保留名/编码、前缀剥离、token/cookie/缓存/跨根隔离 |
| BRW-09 多根 URL 前缀、面包屑与导航 | browse/directory | 全站生成链接/重定向/首页/根首页/导航/空态/归档链接的前缀与根范围 |
| UI-13 根选择页、响应式断点与完整根名提示 | ui/shell | 独立选择页、无标题、背景、tooltip、移动端完整名称/整页滚动、断点/主题/无障碍 |

同时扩展既有：RUN-01/02/03/04/05/06/07/08/10；SET-01/05/07/08/09/10；SEC-04/05/08；BRW-01/03/04/06/07/08；MD-03；EXP-01/03/04/05；ARC-01/05/06；UI-01/02/03/04/09/10/11/12；DLV-02/03/05（若扩 Chromium 111 真实页面冒烟/新岛/契约项）。`PLG-07/08` 仅在把 `_assets`/`_format` 前缀化时才需要（本方案不前缀化）。

### 8.2 分阶段实施（单根可回归、每阶段可绿）

| 阶段 | 内容 | 关键门禁 |
|---|---|---|
| **P0 决策冻结** | 第 9 节决策已确认；最终文案清单已确认（[`copy-checklist.md`](copy-checklist.md)）；更新关键规范草案；补只读特征测试（单根 href/Location/API/offline/export/解锁/骨架）冻结基线 | `git status`；`node tests/check-feature-map.mjs`；不跑全量 |
| **P1 根模型/配置/CLI（已落地）** | `src/roots.rs` + 单测；`--root` 单/多值解析（无 `--mount`）；`[roots]` 持久化/顺序/严格加载（旧 `root` 启动失败）；`scripts/migrate-roots.mjs` 迁移脚本；`--from`/运行记录 `[[roots]]`（旧记录清理）/banner/instances；先改 harness TOML/多根启动；新增 RUN-11、扩展 RUN-01/02/03/04/05/06/10、SET-01 | `cargo build --release --locked`；`cargo test --locked --test unit_runtime --test unit_settings`；`node tests/run-feature.mjs RUN-01 RUN-02 RUN-03 RUN-04 RUN-05 RUN-06 RUN-10 RUN-11 SET-01 --jobs 1`；`bash tests/run-all.sh` |
| **P2 入口/URL/根状态** | `RequestTarget`/`RootCtx`/`UrlSpace`/`LinkMode`；单根等价重构；逐项迁移 25+ 链接点；每根 cache/token/unlock；根作用域 `_nav`/`_archive`；归档/导出/离线语义；新增 SEC-10、BRW-09，扩展 SEC/BRW/MD/EXP/ARC；选择页先落真实路由与基础 DOM | 相关单元+集成；`bash tests/run-all.sh`（单根 89 点回归必须绿；多根基础路由绿） |
| **P3 选择页/应用壳** | `root_page` + `roots.css` + `roots` tooltip 岛；app.ts standalone；选择页 native/`Document`；导航命名空间；响应式/tooltip/移动端整页滚动；扩展 UI-01/02/03/04/09/10/11/12，新增 UI-13；`visual-story` 多根场景；真实浏览器断言 | `npm --prefix web run typecheck`；`cargo build --release --locked`；UI 相关集成；`node tests/visual-story.mjs --out docs/testing/evidence/2026-12-28/multi-root/implementation`；`node tests/baseline-probe.mjs --profile=111`；固定 Chromium 111 选择页冒烟；`bash tests/run-all.sh` |
| **P4 设置页根列表** | 后端行表单/错误/回显/基线/运行/重启；前端 `settings-roots.ts`；确认弹窗/首错/帮助/文案；新增 SET-11，扩展 SET-05/07/08/09；多根设置截图 | `npm --prefix web run typecheck`；`cargo test --locked --test unit_settings --test unit_runtime`；`node tests/run-feature.mjs SET-05 SET-07 SET-08 SET-09 SET-11 RUN-09 UI-02 UI-13 --jobs 1`；`bash tests/run-all.sh`（93 features） |

最终门禁：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）；按 AGENTS 留真实浏览器/命令证据、报告 `docs/testing/reports/2026-12-28-multi-root.md`、登记 `reports/README.md` 与 `docs/testing/README.md`；最新 111 真实页面冒烟需单独记录环境与命令。

### 8.3 测试重点（不靠截图代替断言）

- **根/CLI/迁移**：`--root` 值语法矩阵——单根裸路径、单根 `name:path`、多根 `name:path`（多值/重复写）、多根裸路径报错、空名/空路径报错、相对冒号路径（`./foo:bar` vs `foo:bar`）、`dir/file:part`、绝对含冒号路径、Windows 盘符（单根裸盘符 vs 多根 `docs:C:\docs`）、`--root` 重复/多值顺序、显式替换、无参沿用 stored `[roots]`、首次 cwd 默认、`--from`（复制 `[roots]` 与顺序、显式覆盖）、旧 `root` 启动失败并指向迁移脚本、`[roots]` 顺序/TOML key 引号、24/25 字、中文/空格/emoji（拒绝）、`.`/`..`/`/ \ :`/控制字符、保留名、重名（含 trim 后）、路径不存在/文件/不可读、损坏 TOML 启动失败且不改原文件、`[roots]` 结构/空表、非根字段容错与备份、旧运行记录不兼容并清理；迁移脚本的预览/`--write`/`.bak`/幂等/共存/扫描/`--json`/错误。
- **路由/安全**：单根零变化矩阵；多根 `/`、`/<name>` 301（保留 query）、`/<name>/`、`/<name>/file`、编码根名、未知根 404、保留名、跨根 `..`/编码/符号链接 403、根作用域 `_nav`/`_archive` 与真实文件优先、选择页 `X-Mirador-Page` native、app-shell bypass。
- **链接全覆盖**：用页面 URL 爬取 + 浏览器点击/请求日志检查目录/文档/源码/空态/归档/错误页：同源链接只允许 `/`、`/<root>/...` 与明确白名单（`/_assets` 等 origin 服务）；不允许无前缀/双前缀/逃出当前根；301/JSON redirect/归档 303/取消/解锁 redirect 都在正确根；`data-media-src`/`data-export-offline-url`/`data-archive-*` 全覆盖。
- **语义**：Markdown `/abs` 在线映射到当前根、相对/父目录、`/`、query-only、图片；离线包/单文件导出内部不含根前缀且不跨根抓取；归档虚拟路径/嵌套/加密/离线/文件夹 zip token 绑定根；缓存同物理路径双挂载不串前缀。
- **选择页**：独立页结构/无可见标题/隐藏 H1/无顶栏/无 nav 岛、根卡数量/顺序/链接/可访问名；背景无渐变+纯色回退+倾斜/出血随根名稳定；桌面 2 行截断 + hover/键盘 focus tooltip 总是显示/不裁切/可翻转/Esc/失焦；短名也显示；移动端/无 hover 不显示 tooltip、名称完整换行、卡片增高、整页滚动、无卡内滚动、无横向溢出、320/390/640/641/759/760/768/1024/1440/1920/横屏；主题/六色板/深浅/首帧/外观浮层/44px/安全区/reduced-motion；前进后退/整页进入根页。
- **设置页**：运行状态单/多根、待重启仅改名、编辑器增删/空行/首错/重名/24 字/保留名/路径错误/至少一根/末行禁用/旧表单兼容、确认弹窗根列表 diff、save-only 不改运行根、保存并重启 1↔2 根、越界/转义、帮助与文案。
- **基础与卫生**：测试文件 ≤1500 行、`tests/code-size-baseline.json` 为空、不删旧断言；harness 多根/TOML 更新；`visual-story` 单根默认保持 + 多根场景独立；源码契约/111 基线/new CSS/JS 基线。

### 8.4 文档同步

- `README.md`（单/多根、`--root` 单/多值与 `name:path` 语法/边界、`[roots]`、**升级迁移说明**：旧 `root` 不再自动迁移，运行 `scripts/migrate-roots.mjs`；旧运行记录不兼容、升级前停止旧实例并重启重建；设置页根列表、0.0.0.0 暴露范围）；
- `docs/architecture.md`（根集合/请求上下文/UrlSpace/选择页/每根状态/设置页/固定壳例外）；
- 新 5 个规范+夹具；扩展受影响规范；`docs/features/README.md` 由 `node tests/check-feature-map.mjs --write` 生成；
- `tests/README.md`（多根夹具/harness/源码契约计数）；`AGENTS.md`（硬约束/基线，最终全量后回填）；`CHANGELOG.md` 新增批次（含旧配置不兼容与 `scripts/migrate-roots.mjs` 迁移脚本）；
- [`copy-checklist.md`](copy-checklist.md)、[`architecture-plan.md`](architecture-plan.md)、[`prototype/README.md`](prototype/README.md) 同步最终决定：旧配置不兼容、脚本迁移、旧运行记录不兼容；
- `docs/testing/reports/2026-12-28-multi-root.md`、`docs/testing/reports/README.md`、`docs/testing/README.md`；实现证据与原型分目录；
- 基线数字仅在最终全量后回填：P1 落地后功能点 88→89（新增 RUN-11），目标 93；原基线 13/21/88 功能点、1381 分支行、527 Rust passed/1 ignored、8647 assertions、465 契约、生产 143/测试 255/生产函数 1950、文档链接 1686（含原型 21 链接）；其余以最终 `run-all` 输出为准。

---

## 9. 已确认决策与执行细节

> 用户已确认按以下推荐执行（2026-12-28）；`--root` 的 CLI 语法由本方案设计并已定稿（只保留 `--root`，移除 `--mount`；rsync/scp 冒号约定）。最终文案清单已确认并随 P1 落地（见 [`copy-checklist.md`](copy-checklist.md)）；**旧配置不兼容与脚本迁移是最终决定**。

| # | 问题 | 推荐 | 影响 |
|---|---|---|---|
| 1 | 根顺序：声明/设置行顺序还是按名称排序？ | 启用 `toml` `preserve_order`，**保留声明/行顺序**（`--root` 声明顺序；stored/设置顺序一致） | 持久化 feature、确认弹窗、选择页顺序、`--from` TLS 改写 |
| 2 | 根名字符集与 emoji；24 字计数 | 保留现有白名单（中文、字母、数字、空格、`-_.`；emoji 拒绝，按 Unicode 标量值计数）；若需 emoji 则放宽为可打印 Unicode 但拒绝控制/格式字符、`/ \ :`、`.`/`..` 并接受组合 emoji 多码点计数 | CLI/设置/已存 `[roots]`/前端校验、帮助错误文案、测试向量 |
| 3 | 保留名 | 精确保留 `_assets`、`_format`、`_nav`、`_archive`；错误文案 `根名「{name}」是保留名称，请换一个名称。` | 校验/路由/文案/测试 |
| 4 | 根相关内部端点作用域 | **采用根作用域** `/<name>/_nav`、`/<name>/_archive`；`_assets`/`_format` origin 级；origin 级 + root 参数备选不采用 | URL 空间、前端 API base、SEC-05 规范、测试 |
| 5 | 单根默认显示 | 单根且名 `default` → 目录 basename；其他单根 → 根名；多根 → 根名（`--root default:path` 同规则） | `--root` 裸路径/命名根/脚本迁移后的 `default`/设置改名/测试 |
| 6 | 旧配置/损坏 TOML 兼容（最终决定） | **二进制不兼容旧配置**：不读取、不自动迁移旧 `root`，顶层 `root` 启动失败并提示运行 `scripts/migrate-roots.mjs`；旧配置迁移只由脚本完成（`[roots]` 与 `root` 共存时脚本保留 `[roots]`，空表移入 `default`）；**旧运行记录不兼容并清理**（升级前停止旧实例、重启重建）；`[roots]` 根字段非法一律失败且不写回；整文件语法损坏/非 UTF-8/顶层非表启动失败且不改原文件、不写运行记录；非根字段保持容错；显式根覆盖时只校验显式集合 | 启动安全、迁移脚本、RUN-02/SET-01/RUN-11/RUN-05 测试、README 升级说明 |
| 7 | 根名重复路径/数量/首尾空白 | 不禁止同路径多名称；不设业务根数上限；名称 trim、路径 trim 后 canonicalize；`--root` 值按 §1/§3.8 的冒号规则拆分；路径可读性统一（与设置页一样检查 `read_dir`） | 校验/测试 |
| 8 | `instances` 多根显示 | 单根保持路径；多根 TTY/TSV 根目录列 `N 个根：名称1、名称2…`；JSON 增加 `roots:[{name,path}]`，多根 `root:null`、单根仍为路径；五列表头/列序不变 | RUN-10、CLI 契约、harness |
| 9 | 设置页根列表确认弹窗/差异文案与帮助键 | 文案清单已确认（copy-checklist §4）：确认弹窗把根列表作为「服务」分组的一项（标签 `根目录`，值按配置顺序 `名称：路径`、多项 `；` 连接）；帮助键保持 `root` 并更新为多根说明；结构错误 `root_rows` 的提示 | SET-05/07/08/09/11、文案审核 |
| 10 | Tooltip 实现 | **采用独立 `roots` 岛**（body 级 portal，视口翻转/夹取；UI-10 17→18）；零 JS wrapper 备选不采用 | 前端岛屿/测试/资产与 UI-10 |
| 11 | Markdown `/` 与跨根链接 | `/foo`、`/` 映射当前根 `/<root>/...`；根间链接需完整 URL（`/<other>/...` 在 Markdown 中作为普通根相对会落到当前根，跨根只经选择页/完整 origin URL）；原始 HTML 绝对 `/` 保持 origin 语义边界 | MD-03/EXP-04/05/ARC 规范与测试 |
| 12 | 归档解锁授权是否按根隔离 | **采用按根隔离**（每根 unlock store 或授权 key 含根），同物理归档跨根不自动共享密码授权 | ARC-05/06、SEC-10、测试 |

以上 12 项均已按推荐冻结（含保留声明顺序、白名单根名且不支持 emoji、保留名、根作用域内部端点、单根 `default`=basename、损坏配置启动失败、`instances` 多根显示、独立 `roots` 岛 tooltip、Markdown 当前根映射、归档解锁按根隔离）。**附加最终决定：二进制不兼容旧配置——旧 `root` 启动失败并指向迁移脚本 `scripts/migrate-roots.mjs`；`[roots]` 是唯一持久化形式；旧运行记录不兼容并清理（升级前停止旧实例）；迁移脚本不迁移运行记录。** 剩余的只是实现细节（表单字段命名、内部类型布局等），不再改变公开行为。**CLI 语法已定稿：只有 `--root`，不再有 `--mount`。**

---

## 10. 最终建议

- **方案结论**：需求可行；当前架构下若补丁式修改会困难且不安全。先完成 **P1 根模型/配置** 和 **P2 根上下文/UrlSpace/每根状态** 的架构级重构（单根保持全绿），再启用多根路由与选择页（P3）、设置页根列表（P4）。不要把多根逻辑分散到各 handler；不要让 `_assets` 随根前缀；不要保留 `root` 与 `roots` 双写/双事实源。
- **首要交付顺序**：决策冻结 → `roots.rs` + CLI/持久化/迁移 → 单根等价入口/URL 重构 → 多根路由/选择页/内部端点/状态隔离 → 设置页 → 文档/全量验收。每阶段先 `cargo build --release --locked` + 局部功能测试，里程碑跑 `bash tests/run-all.sh`。
- **下一步**：P1 已落地（`src/roots.rs`、`--root` 单/多根、`[roots]` 持久化、严格加载、`scripts/migrate-roots.mjs`、运行记录 `[[roots]]`、banner/instances、RUN-11 与受影响规范）；后续从 **P2 入口/URL/根状态** 开始，按 P2→P3→P4 推进并保持单根回归。**升级说明**：旧 `settings.toml` 不再自动迁移，先停止旧实例并运行 `node scripts/migrate-roots.mjs`（确认预览后 `--write`），再启动新版本重建运行记录。本文为方案与决策记录；当前行为以功能规范与源码为准。
