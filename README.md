# mirador

mirador 是一个**单文件、离线、零外部请求**的只读目录/工作区浏览服务器。Rust 编译为单个可执行文件，把一个目录变成可浏览的站点：目录浏览、全文搜索、Markdown 渲染、源码/HTML/媒体/压缩包预览与离线导出都在浏览器里完成，Markdown 是一等渲染能力。

- **目录与工作区**：统一目录列表、排序、文件类型图标、面包屑、行内操作、文件夹打包下载、全站分层导航、空目录与返回定位。
- **Markdown 与源码**：comrak 语义、GFM/扩展、链接/图片重写、TOC、代码块工具条、行定位、图片放大；源码页支持行号、懒高亮、大文件分块、轻量模式、查找、复制、minimap 与不写盘的临时格式化（内置 Prettier + 可选系统工具/外部插件）。
- **搜索与编码**：文件名、文件夹名与正文搜索；当前目录优先、分批续扫；GBK/Shift_JIS/UTF-16/UTF-8 等编码检测，原始字节下载与 HTML/XHTML 原文不转码。
- **HTML 与压缩包**：HTML/XHTML 在主 origin 原样交付，脚本可正常运行；ZIP/tar/7z（含嵌套、加密、虚拟根内链接边界）作为虚拟目录浏览。
- **安全与边界**：路径夹紧、per-response nonce 的严格 CSP、归档根内链接边界、SVG sandbox、TLS 与同端口 HTTP 308。设置页由按需进程在临时端口提供，运行单元与全局配置分离。
- **导出与主题**：PNG/PDF、单文件 HTML（资源/字体/主题/递归链接内嵌、部分导出确认）、离线包；Material 3 单一视觉、六套色板、系统/浅色/深色、响应式与可访问性。

完整功能目录（14 个大类、93 个功能点）见 [`docs/features/README.md`](docs/features/README.md)；当前代码结构见 [`docs/architecture.md`](docs/architecture.md)；测试与验收方式见 [`tests/README.md`](tests/README.md) 和 [`docs/testing/README.md`](docs/testing/README.md)。

## 编译与运行

工具链固定为 Rust **1.101.0**（`rust-toolchain.toml`）与 Node.js **22.23.5**（`.node-version`）；`Cargo.toml` 声明 MSRV 为 Rust **1.93**，CI 用独立 msrv job 验证。

```bash
npm --prefix web ci
cargo build --release
./target/release/mirador run docs --root ./docs --host 127.0.0.1 --port 8000
# 打开 http://127.0.0.1:8000/
```

`--root` 可以是任意目录；默认只监听本机。需要局域网访问时把 `--host` 改为 `0.0.0.0`（无登录认证，整个 root 对能访问该端口的设备可读）。HTML/XHTML 与主站同源运行，页面里的脚本可以调用搜索、导航等只读接口；端口暴露范围由部署者控制。

常用选项：`--max-preview`、`--export-max-bytes|--export-max-pages|--export-max-depth`、`--archive-*`、`--search-*`、`--folder-zip-max-bytes`、`--format-*`、`--no-search`、`--tls-cert`/`--tls-key`。`run` 的选项会写回该运行单元的 `settings.toml`；端口冲突直接报错，可用 `--port` 换端口。`run --help` 是选项与默认值的准确入口。

配置基础目录：macOS `~/Library/Application Support/mirador/`，Linux `$XDG_CONFIG_HOME/mirador/`（默认 `~/.config/mirador/`），Windows `%APPDATA%\mirador\config\`，可用 `MIRADOR_CONFIG_DIR` 覆盖。运行单元在 `instances/<名字>/settings.toml`；`plugins.toml`（格式化器路径与上传上限）、`plugins/`、`tools/`、`global-settings/` 全局共享。

只有运行单元：`mirador run <名字> [--from <已有名字>]` 创建或启动一份独享配置；`mirador run <名字>` 对已在运行的单元只提示并退出。设置页不再有顶栏入口：

```bash
mirador settings-link <名字>       # 运行单元设置页，10 分钟有效，可重复打开
mirador settings-link --global     # 全局设置页
mirador instances                  # 人类终端五列表格，窄终端自动换行；--json 供脚本
```

运行单元设置页修改并保存后，需要「保存并重启」才让主服务生效；全局设置保存后重启运行实例生效。设置页使用独立临时端口进程，主进程退出或保存并重启时自动退出。

交叉编译 Linux musl 时先构建 Web 资产并复用：

```bash
npm --prefix web run build:web
MIRADOR_WEB_PREBUILT=web/dist cross build --release --locked \
  --target x86_64-unknown-linux-musl
```

运行期只需要 `mirador` 一个文件。外部格式化工具（Biome、Ruff、gofmt、shfmt、StyLua、Tombi、clang-format 等）的预编译归档在 [mirador-format-tools](https://github.com/mirador-projects/mirador-format-tools)，主仓库以 submodule 挂在 `format-tools/`，需要时 `git submodule update --init format-tools`；也可在全局设置页填写本机绝对路径或上传工具文件。

## 测试

```bash
node tests/run-feature.mjs RUN-10      # 单功能
node tests/run-feature.mjs runtime     # 单功能大类
cargo test --test unit_runtime         # 单一大类 Rust 单元/契约测试
node tests/check-feature-map.mjs       # 功能-规范-夹具-测试追踪
bash tests/run-all.sh                  # 全量本地验收入口
```

测试按「功能大类 → 功能小类 → 功能点」组织，每个功能点固定拥有规范、夹具、单元测试与集成场景；旧的按模块聚合套件、golden、旧内联测试和旧文档已移除。细节见 [`tests/README.md`](tests/README.md)；最近一次全量结果见 [`docs/testing/README.md`](docs/testing/README.md)。

## License

本项目采用 [MIT + NO CLAUDE License (MITNC-1.0)](https://github.com/the-shop/mitnc)：对 Anthropic, PBC 及其关联方、代表其行为的个人与自动化系统不作授权，其余使用者仍可按 MIT 风格条款使用、修改、分发与销售；详见 [`LICENSE`](LICENSE) 原文。该协议是 source-available，不是 OSI 认证的开源协议。第三方组件适用各自许可证，见 [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md)。
