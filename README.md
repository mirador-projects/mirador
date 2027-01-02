# mirador

mirador 是一个**单文件、离线、零外部请求**的只读目录/工作区浏览服务器。Rust 编译为单个可执行文件，把一个目录变成可浏览的站点：目录浏览、Markdown 渲染、源码/HTML/媒体/压缩包预览与离线导出都在浏览器里完成，Markdown 是一等渲染能力。

- **目录与工作区**：统一目录列表、排序、文件类型图标、面包屑、行内操作、文件夹打包下载、全站分层导航、空目录与返回定位。
- **Markdown 与源码**：comrak 语义、GFM/扩展、链接/图片重写、TOC、代码块工具条、行定位、图片放大；源码页支持行号、懒高亮、大文件分块、轻量模式、查找、复制、minimap 与不写盘的临时格式化（内置 Prettier + 可选系统工具/外部插件）。
- **编码**：GBK/Shift_JIS/UTF-16/UTF-8 等编码检测，原始字节下载与 HTML/XHTML 原文不转码。
- **HTML 与压缩包**：HTML/XHTML 在主 origin 原样交付，脚本可正常运行；ZIP/tar/7z（含嵌套、加密、虚拟根内链接边界）作为虚拟目录浏览。
- **安全与边界**：路径夹紧、per-response nonce 的严格 CSP、归档根内链接边界、SVG sandbox、TLS 与同端口 HTTP 308。设置页由按需进程在临时端口提供，运行单元与全局配置分离。
- **导出与主题**：PNG/PDF、单文件 HTML（资源/字体/主题/递归链接内嵌、部分导出确认）、离线包；Material 3 单一视觉、六套色板、系统/浅色/深色、响应式与可访问性。

完整功能目录（13 个大类、97 个功能点）见 [`docs/features/README.md`](docs/features/README.md)；当前代码结构见 [`docs/architecture.md`](docs/architecture.md)；测试与验收方式见 [`tests/README.md`](tests/README.md) 和 [`docs/testing/README.md`](docs/testing/README.md)。

## 编译与运行

工具链固定为 Rust **1.101.0**（`rust-toolchain.toml`）与 Node.js **22.23.5**（`.node-version`）；`Cargo.toml` 声明 MSRV 为 Rust **1.93**，CI 用独立 msrv job 验证。Rust 单测/契约测试、clippy 与 msrv check 使用 `--features test-support`（测试专用 facade）；生产 `cargo build --release --locked` 不带该 feature。

```bash
npm --prefix web ci
cargo build --release
./target/release/mirador run docs --root ./docs --host 127.0.0.1 --port 8000
# 打开 http://127.0.0.1:8000/
```

`--root` 可以是任意目录，也可以声明多个根目录（见下）。默认只监听本机；需要局域网访问时把 `--host` 改为 `0.0.0.0`（无登录认证，所有根目录对能访问该端口的设备可读），此时启动输出与 `instances` 显示本机 IPv4 地址而不是 `0.0.0.0`；没有可用非回环 IPv4 时无法启动。也可把 `--host` 设为某个本机 IPv4，只绑定该网卡。HTML/XHTML 与主站同源运行，页面里的脚本可以调用导航等只读接口；端口暴露范围由部署者控制。

常用选项：`--max-preview`、`--export-max-bytes|--export-max-pages|--export-max-depth`、`--archive-*`、`--folder-zip-max-bytes`、`--format-*`、`--tls-cert`/`--tls-key`。`run` 的选项会写回该运行单元的 `settings.toml`；运行单元端口由 `--port` 指定，取值范围 1–65535（默认 8000），`--port 0` 不再自动分配端口，旧配置中的 `port = 0` 启动时会报错，需要改成固定端口；端口冲突直接报错，可用 `--port` 换端口。`run --help` 是选项与默认值的准确入口。

配置基础目录：macOS `~/Library/Application Support/mirador/`，Linux `$XDG_CONFIG_HOME/mirador/`（默认 `~/.config/mirador/`），Windows `%APPDATA%\mirador\config\`，可用 `MIRADOR_CONFIG_DIR` 覆盖。运行单元在 `instances/<名字>/settings.toml`；`plugins.toml`（格式化器路径与上传上限）、`plugins/`、`tools/`、`global-settings/` 全局共享。

### 根目录、多根与升级迁移

`--root` 可重复（`--root a --root b`）或一次写多个值（`--root a b`），也可只写一个：

```bash
./target/release/mirador run docs --root ./docs                       # 单根，保存为根名 default
./target/release/mirador run notes --root 文档:./docs                  # 单根，自定义根名「文档」
./target/release/mirador run multi --root 文档:./docs 设计:./design     # 多根（每项必须是 name:path）
./target/release/mirador run multi --root 文档:./docs --root 设计:./design
```

- **单根**：裸路径保存为根名 `default`（面包屑/导航显示目录 basename）；`name:path` 保存为该根名。单根仍是 `/` 直接进入目录页，无 URL 前缀、无选择页。
- **多根**：每项必须是 `name:path`（裸路径、裸绝对路径同样报错）；按声明顺序保存、展示并写入运行记录。多根时 `/` 是目录选择页（根卡片按声明顺序排列，点击进入 `/<根名>/`；桌面悬停/聚焦根卡片显示完整根名），每个根位于 `/<根名>/…`（`/<根名>` 301 到 `/<根名>/`）；banner、`instances` 与运行记录按多根显示。
- **根内首页与返回目录页**：进入某个根后，整套体验与单根一致——根首页是 `/<根名>/`，顶栏主页、面包屑根名、错误页「返回首页」/「返回上一页」fallback、空态与客户端兜底错误页都回当前根首页；`/` 选择页只由顶栏最左新增的「返回目录页」按钮进入（单根不显示该按钮）。既有边界：原始 HTML/XHTML 中未重写的绝对 `<a href="/">` 在根内打开时仍会到 `/` 选择页；Markdown 的根相对 `/` 会映射到当前根首页。
- **设置页根列表**：运行单元设置页的「根目录」列表可增删、改名、改路径，行顺序即保存顺序；保存并重启后生效，多根运行状态按根逐行显示名称与路径（详见 [SET-11](docs/features/settings/page/SET-11.md)）。
- **取值规则**：以 `/`、`./`、`../`、`~/`、`\` 开头或 Windows 盘符绝对路径（`C:\docs`）按路径；否则第一个冒号位于第一个 `/` 或 `\` 之前时按 `name:path`；第一段含冒号的相对路径写成 `./foo:bar`，路径部分可继续含冒号（如 `docs:C:\docs`）。根名支持中文、字母、数字、空格与 `- _ .`，不超过 24 个字符，不能是 `.`/`..`、不能包含 `/`、`\`、`:` 或控制字符，不能使用 `_assets`、`_format`、`_nav`、`_archive`、`_search`，不能重名。
- **优先级**：显式 `--root`（一个或多个值）整体替换已存根集合；不给时沿用 `settings.toml` 的 `[roots]`；首次无任何根参数以当前目录为 `default`；`--from` 复制根集合与顺序。

**`settings.toml` 与旧配置。** 根目录保存在 `[roots]` 表（名称 = 规范路径，保留声明顺序）；只写 `[roots]`，不再写顶层 `root`。**旧版顶层 `root = "..."` 不兼容**：启动会失败并提示把 `root` 改为 `[roots]` 表（原文件保持不变），需按下面形式手动修改后重试；旧运行记录同样不兼容，会被视为无效记录清理，重启 `run` 后重建。

```toml
[roots]
default = "/Users/me/docs"
```

不再提供单独的迁移脚本。`settings.toml` 的旧配置处理与启动顺序见 [`docs/features/runtime/cli/RUN-11.md`](docs/features/runtime/cli/RUN-11.md) 与 [`docs/features/settings/config/SET-01.md`](docs/features/settings/config/SET-01.md)。

只有运行单元：`mirador run <名字> [--from <已有名字>]` 创建或启动一份独享配置；`mirador run <名字>` 对已在运行的单元只提示并退出。设置页不再有顶栏入口：

```bash
mirador settings-link <名字>       # 运行单元设置页（运行中或已停止），10 分钟有效，可重复打开
mirador settings-link --global     # 全局设置页
mirador settings-link <名字> --host 0.0.0.0   # 无界面服务器：设置页绑定所有 IPv4 网卡，输出本机 IPv4 链接
mirador instances                  # 人类终端五列表格，窄终端自动换行；多根根目录列显示「N 个根：名称…」；--json 供脚本
```

设置页默认只监听 `127.0.0.1`；无界面服务器用 `settings-link --host 0.0.0.0`（或 `--global --host 0.0.0.0`）把设置页绑定到所有 IPv4 网卡，链接与 `instances` 显示本机 IPv4 地址；没有可用非回环 IPv4 时不会生成链接。设置页始终是 HTTP，链接 10 分钟内有效，暴露局域网时请只发给可信任的人。运行单元设置页可在运行中或已停止时打开（停止的单元需已存在 `settings.toml`）：设置页以该单元的 `settings.toml` 为准，每次刷新重新读取配置并检测运行状态——运行中显示「运行中」、根目录与「保存」/「保存并重启」，未运行显示「未运行」、根目录与只有「保存」（停止态只保存配置，不启动运行单元）。运行中修改并「保存并重启」后主服务生效；全局设置保存后重启运行实例生效。设置页进程使用独立临时端口（与运行单元端口设置无关），不监听主实例锁，按停止文件、链接过期（10 分钟）或系统信号退出；运行单元停止后旧设置页链接在过期或重新生成前仍可刷新为未运行状态。

交叉编译 Linux musl 时先构建 Web 资产并复用：

```bash
npm --prefix web run build:web
MIRADOR_WEB_PREBUILT=web/dist cross build --release --locked \
  --target x86_64-unknown-linux-musl
```

运行期只需要 `mirador` 一个文件。外部格式化工具（Biome、Ruff、gofmt、shfmt、StyLua、Tombi、clang-format 等）的预编译归档在 [mirador-format-tools](https://github.com/mirador-projects/mirador-format-tools)，主仓库以 submodule 挂在 `format-tools/`，需要时 `git submodule update --init format-tools`；也可在全局设置页填服务器上的绝对路径，或上传工具文件，二选一。

## 测试

```bash
node tests/run-feature.mjs RUN-10      # 单功能
node tests/run-feature.mjs runtime     # 单功能大类
cargo test --test unit_runtime --locked --features test-support   # 单一大类 Rust 单元/契约测试
node tests/check-feature-map.mjs       # 功能-规范-夹具-测试追踪
node tests/check-doc-consistency.mjs   # 文档计数/版本/示例/遗留措辞一致性
node tests/check-source-contracts.mjs  # 跨层源码契约（常量/安全不变量/嵌入接线）
node tests/check-architecture.mjs      # 架构规则（分层/依赖/环/共享词汇；零违规）
MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh  # 仅用户验收通过且明确要求全量验收或准备合并/发布时（脚本门禁，见 AGENTS.md 与 docs/testing/README.md）
```

测试按「功能大类 → 功能小类 → 功能点」组织，每个功能点固定拥有规范、夹具、单元测试与集成场景；旧的按模块聚合套件、golden、旧内联测试和旧文档已移除。细节见 [`tests/README.md`](tests/README.md)；验收方式与按需全量说明见 [`docs/testing/README.md`](docs/testing/README.md)。

## License

本项目采用 [MIT + NO CLAUDE License (MITNC-1.0)](https://github.com/the-shop/mitnc)：对 Anthropic, PBC 及其关联方、代表其行为的个人与自动化系统不作授权，其余使用者仍可按 MIT 风格条款使用、修改、分发与销售；详见 [`LICENSE`](LICENSE) 原文。该协议是 source-available，不是 OSI 认证的开源协议。第三方组件适用各自许可证，见 [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md)。
