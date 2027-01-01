---
id: RUN-04
fixture: tests/fixtures/runtime/cli/RUN-04
unit: tests/unit_runtime.rs::cli::run_04_from_copy
integration: tests/integration/runtime/cli.mjs
---

# RUN-04 --from 复制运行单元与托管 TLS

## 行为

`run <目标> --from <源>` 只能在目标运行单元目录尚不存在时使用（检查在任何写入之前，见 RUN-03）。获取目标 `run.lock` 后校验源名字并读取 `instances/<源>/settings.toml`：源名字不合法时返回运行单元名校验错误；源文件不存在（包括源=目标且目标尚不存在的自引用）时报「找不到运行单元：<源>」。

复制时读取源 `settings.toml` 原文，对 `tls_cert` 与 `tls_key` 做托管文件处理：当已存路径的词法前缀是源单元的 `tls/` 目录（`source.config_dir` 已存在时其规范路径 + `tls/`）时，按文件名复制到目标单元 `tls/`，并把 `settings.toml` 中的路径改写为目标 `tls/<文件名>`；复制失败（如源文件缺失）使命令失败，不写目标 `settings.toml`。不在源 `tls/` 词法前缀下的路径（外部路径、通过符号链接或非规范拼写/`/var` 别名访问的同一目录）原样保留，不复制文件，目标不创建 `tls/`。

随后目标运行单元按普通 `run` 流程继续：读取刚写入的配置，应用本次显式 CLI 参数（显式覆盖复制来的值，未显式部分继承源配置，包括 `[plugins]` 开关、`[roots]` 根集合与顺序、host、预览/导出/资源限制等），写回生效配置并启动。复制来的 `[roots]` 按顺序继承；本次显式 `--root`（一个或多个值）整体替换复制来的根集合；托管 TLS 路径改写保留 `[roots]` 的顺序。托管 TLS 判定使用 canonicalize 后的源 `tls/` 目录与存储路径比较，符号链接别名或 `/var`↔`/private/var` 等非规范拼写也能识别；目标路径改写为目标单元规范 `tls/` 下的原文件名。Trust、安全模式、安全级别与 HTML 第二 origin 已移除：`settings.toml` 不含 `safe`/`html_port`，复制过程不读取也不写入 `trust.toml`；旧搜索配置项/模式已移除：源配置中的 `no_search`/`search_*` 键按未知键在写回时丢弃。复制到任何 root 后 HTML/XHTML 都在主 origin 直接交付（200 原文，不重定向）。

失败清理：源名非法、源不存在（含源=目标且目标尚不存在）、读取源配置或托管 TLS 复制失败发生在写入目标 `settings.toml` 之前；命令会删除本次新建的整个目标目录（含 `run.lock` 与可能已复制到 `tls/` 的部分文件），不留下残留，修复源后可直接对同一目标重试 `--from`。源配置含旧 `root`、损坏 TOML、`[roots]` 结构错误或非法根时，副本已复制到目标 `settings.toml`，目标随后按 RUN-02 的严格加载/校验失败：不写运行记录、不启动、不改写副本（文件保持复制来的原样）；目标目录因此保留，无法再用 `--from` 重试，需修复或换目标名。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 复制+覆盖 | 源含 `max_preview=7K` 等；目标显式 `--port`/`--max-preview`/`--root` | 源配置被复制；显式值覆盖；其余继承；启动成功 | 单元 + 集成 |
| `[roots]` 复制与顺序 | 源 `[roots]` 含多个有序根（非字母序）；目标不带/带 `--root`；源含托管 TLS | 不带 `--root` 时目标保留源 `[roots]` 顺序；显式 `--root` 整体替换复制来的根集合；TLS 路径改写不重排 `[roots]`（由 `toml` `preserve_order` 保证） | 集成（RUN-11 覆盖多根 `--from` 顺序与显式覆盖；RUN-04 覆盖多根源 + 托管 TLS 改写保序） |
| 格式化器插件继承 | 源 `settings.toml` 含 `[plugins] format-prettier = false` | 目标 `settings.toml` 保留该插件表 | 单元 + 集成 |
| 同源 HTML 交付 | 目标显式新 root | 复制不产生 `trust.toml`；运行记录不含 `trusted`/`security_level`/`html_port`；目标主 origin 直接返回 HTML 原文（200，无重定向） | 集成（旧字段由单元覆盖） |
| 托管 TLS 复制 | 源 TLS 路径位于 `instances/<源>/tls/` | 目标 `tls/` 出现同名证书/私钥，内容一致；目标 settings 路径改写为自身 `tls/`；目标 HTTPS 启动；源文件保留 | 集成（单元仅覆盖定位/叠加 helper，不触及复制实现） |
| 外部 TLS 路径 | 源 TLS 指向单元目录外 | 不复制、不创建目标 `tls/`；目标 settings 保持外部路径；目标 HTTPS 启动 | 集成 |
| 非规范路径 | 源 TLS 用符号链接别名或 `/var`（规范为 `/private/var`）拼写且指向源单元自身 `tls/` | canonicalize 后识别为托管：文件复制到目标 `tls/`、路径改写为目标规范路径；源配置字符串保持原拼写；目标 HTTPS 启动 | 集成（单元覆盖既有/新建单元定位的 canonicalize 与别名拼写关系） |
| 目标已存在 | 目标目录已存在（运行中/已停止/仅残留） | 退出 1，报「运行单元已存在：…」；不发生复制 | 集成 |
| 源不存在/源=目标 | 源无 `settings.toml`；或目标=源且目标目录不存在 | 退出 1，报「找不到运行单元：<源>」；本次新建的目标目录与 `run.lock` 被清理，无 `settings.toml`/`tls/` | 集成 |
| 源名非法 | `--from "bad name"` | 退出 1，报运行单元名规则错误；本次新建的目标目录与 `run.lock` 被清理，无 `settings.toml` | 集成 |
| 复制失败清理 | 源托管 TLS 文件缺失 | 退出 1（OS 错误）；本次新建的目标目录、`run.lock` 与已复制的 `tls/` 被清理，无 `settings.toml`、无运行记录；可重试 | 集成 |
| 损坏/旧格式副本 | 源 `settings.toml` 含旧 `root`、损坏 TOML、`[roots]` 结构错误或非法根 | 副本写入目标后严格加载/校验失败，退出非 0；目标保留复制来的 `settings.toml` 与 `run.lock`，无 `.bak`、无运行记录、不启动，无法再用 `--from` 重试 | 集成（D14） |

## 验证映射

- 夹具：[`tests/fixtures/runtime/cli/RUN-04/README.md`](../../../../tests/fixtures/runtime/cli/RUN-04/README.md)。
- 单元测试：`tests/unit_runtime.rs::cli::run_04_from_copy`（`tests/unit/runtime/cli/run_04_from_copy.rs`），覆盖复制来的配置经 `apply_stored` 叠加显式参数、单根 `[roots]` 继承与显式 `--root` 整体替换、插件继承、settings 不含已移除的 `safe`/`html_port`/Trust 字段，以及运行单元定位对既有/新建单元的 `tls/` 路径与别名拼写关系（不重复断言标准库前缀行为）；多根 `[roots]` 顺序由 RUN-11 单元与 RUN-04/RUN-11 集成覆盖；真实 `--from` 复制、词法托管判定与多根 + TLS 改写保序由集成覆盖。
- 集成测试：`tests/integration/runtime/cli.mjs` 的 `RUN-04`，经真实二进制、真实自签证书、真实 HTTPS 与临时目录验证复制、`[roots]` 继承/覆盖与顺序、多根源 + 托管 TLS 复制保序、托管/外部/非规范 TLS、不写 trust 配置、主 origin 直接交付 HTML（含夹具 `page.html`）、目标/源错误、旧格式/损坏/非法根源副本失败与失败残留（D14）。
- 实现入口：[`src/composition/entry.rs`](../../../../src/composition/entry.rs)（`run` 的 `--from` 分支、`copy_tls_for_run_unit`）、[`src/domain/settings/store.rs`](../../../../src/domain/settings/store.rs)（已存配置、`load_stored_checked`、写回）、[`src/domain/settings/merge.rs`](../../../../src/domain/settings/merge.rs)（显式覆盖、`apply_stored`）、[`src/core/roots.rs`](../../../../src/core/roots.rs)（`RootMap` 顺序）、[`src/runtime/instance.rs`](../../../../src/runtime/instance.rs)（源/目标定位与 `tls_dir`）。

## 行为边界

- 托管 TLS 判定比较 canonical 化后的源 `tls/` 目录与存储路径：文件存在时 canonicalize 文件本身，文件缺失时 canonicalize 父目录并拼回文件名；因此符号链接别名、`/var`↔`/private/var`、`..` 或非规范拼写指向源 `tls/` 时都按托管复制，源配置字符串本身不改写；源 `tls/` 文件缺失会让复制失败并清理新建目标目录。指向其他单元 `tls/` 或单元外路径仍按外部路径原样保留、不复制。
- 源单元不需要处于运行状态，只需要 `instances/<源>/settings.toml` 存在；不会复制 `settings-link.toml`、`settings.toml.lock` 或源 `run.lock` 的状态。
- 复制只针对 `tls/` 下的托管证书/私钥；其他文件不复制。复制失败错误是底层 OS 错误（例如 `No such file or directory (os error 2)`），没有额外中文前缀。源 `settings.toml` 中已被移除的 `safe`/`html_port`/`no_search`/`search_*` 键不会出现在目标写回结果中。
- `--from` 在复制源配置前失败会清理新建目标目录，不阻挡重试；损坏/旧格式副本失败发生在副本写入且严格加载失败之后，保留复制来的 `settings.toml` 与 `run.lock`，无法再用 `--from` 重试（需修复或换目标名），普通 `run <目标>` 可继续使用该目录。
- `--from` 在目标运行中/停止后的同名重跑均被拒绝；复制来的配置如果含旧 `root`、损坏 TOML、`[roots]` 结构错误或非法根，按 RUN-02 严格加载/校验失败（不会回退默认值，也不会重写副本）；旧 `root` 源需先手动改为 `[roots]`（见 RUN-11）。
