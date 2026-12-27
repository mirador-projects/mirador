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

随后目标运行单元按普通 `run` 流程继续：读取刚写入的配置，应用本次显式 CLI 参数（显式覆盖复制来的值，未显式部分继承源配置，包括 `[plugins]` 开关、root、host、预览/导出/资源限制等），写回生效配置并启动。Trust、安全模式、安全级别与 HTML 第二 origin 已移除：`settings.toml` 不含 `safe`/`html_port`，复制过程不读取也不写入 `trust.toml`；搜索功能已移除，源配置中的 `no_search`/`search_*` 键按未知键在写回时丢弃。复制到任何 root 后 HTML/XHTML 都在主 origin 直接交付（200 原文，不重定向）。

失败残留：源不存在或 TLS 复制失败后，目标目录已由锁创建，保留 `run.lock`（TLS 复制部分开始后还可能保留空的/部分 `tls/` 目录），但不写 `settings.toml`、不写运行记录；再次对同一目标使用 `--from` 会因目录已存在而报「运行单元已存在」。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 复制+覆盖 | 源含 `max_preview=7K` 等；目标显式 `--port`/`--max-preview`/`--root` | 源配置被复制；显式值覆盖；其余继承；启动成功 | 单元 + 集成 |
| 格式化器插件继承 | 源 `settings.toml` 含 `[plugins] format-prettier = false` | 目标 `settings.toml` 保留该插件表 | 单元 + 集成 |
| 同源 HTML 交付 | 目标显式新 root | 复制不产生 `trust.toml`；运行记录不含 `trusted`/`security_level`/`html_port`；目标主 origin 直接返回 HTML 原文（200，无重定向） | 集成（旧字段由单元覆盖） |
| 托管 TLS 复制 | 源 TLS 路径位于 `instances/<源>/tls/` | 目标 `tls/` 出现同名证书/私钥，内容一致；目标 settings 路径改写为自身 `tls/`；目标 HTTPS 启动；源文件保留 | 单元 + 集成 |
| 外部 TLS 路径 | 源 TLS 指向单元目录外 | 不复制、不创建目标 `tls/`；目标 settings 保持外部路径；目标 HTTPS 启动 | 集成 |
| 非规范路径 | 源 TLS 用符号链接别名或 `/var`（规范为 `/private/var`）拼写 | 词法前缀不匹配，按外部路径保留；目标仍可用该路径 HTTPS 启动；目标无 `tls/` | 单元 + 集成 |
| 目标已存在 | 目标目录已存在（运行中/已停止/仅残留） | 退出 1，报「运行单元已存在：…」；不发生复制 | 集成 |
| 源不存在/源=目标 | 源无 `settings.toml`；或目标=源且目标目录不存在 | 退出 1，报「找不到运行单元：<源>」；目标目录保留 `run.lock`，无 `settings.toml` | 集成 |
| 源名非法 | `--from "bad name"` | 退出 1，报运行单元名规则错误；目标目录只保留 `run.lock`，无 `settings.toml` | 集成 |
| 复制失败残留 | 源托管 TLS 文件缺失 | 退出 1（OS 错误）；目标保留 `run.lock`（及 `tls/`），无 `settings.toml`、无运行记录 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/cli/RUN-04/README.md`](../../../../tests/fixtures/runtime/cli/RUN-04/README.md)。
- 单元测试：`tests/unit_runtime.rs::cli::run_04_from_copy`（`tests/unit/runtime/cli/run_04_from_copy.rs`），覆盖复制来的配置经 `apply_stored` 叠加显式参数、插件继承、settings 不含已移除的 `safe`/`html_port`/Trust 字段、托管 TLS 目录路径关系与符号链接/非规范词法前缀边界。
- 集成测试：`tests/integration/runtime/cli.mjs` 的 `RUN-04`，经真实二进制、真实自签证书、真实 HTTPS 与临时目录验证复制、托管/外部/非规范 TLS、不写 trust 配置、主 origin 直接交付 HTML、目标/源错误与失败残留。
- 实现入口：[`src/main.rs`](../../../../src/main.rs)（`run` 的 `--from` 分支、`copy_tls_for_run_unit`）、[`src/settings.rs`](../../../../src/settings.rs)（已存配置与显式覆盖、写回）、[`src/instance.rs`](../../../../src/instance.rs)（源/目标定位与 `tls_dir`）。

## 已知边界

- 托管 TLS 判定是字符串前缀检查（`path.starts_with(source_tls_dir)`），不做 canonicalize：通过符号链接别名或 `/var` 与 `/private/var` 等非规范拼写引用同一 `tls/` 文件时会被当作外部路径，目标保留源路径、不复制文件。若源目录被删除，目标将无法读取该证书。
- 源单元不需要处于运行状态，只需要 `instances/<源>/settings.toml` 存在；不会复制 `settings-link.toml`、`settings.toml.lock` 或源 `run.lock` 的状态。
- 复制只针对 `tls/` 下的托管证书/私钥；其他文件不复制。复制失败错误是底层 OS 错误（例如 `No such file or directory (os error 2)`），没有额外中文前缀。源 `settings.toml` 中已被移除的 `safe`/`html_port`/`no_search`/`search_*` 键不会出现在目标写回结果中。
- 目标目录因失败残留 `run.lock`（或任何空目录）后，后续 `--from` 到该目标会先报「运行单元已存在」；普通 `run <目标>` 则可继续使用该目录。
- `--from` 在目标运行中/停止后的同名重跑均被拒绝；复制来的配置如果包含已被手工写坏的 TOML，会按 RUN-02 的损坏回退路径处理（原样复制后按警告+默认值启动并重写）。
