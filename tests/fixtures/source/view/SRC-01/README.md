# SRC-01 源码页入口、页头、操作与行号/行锚点

- 规范：[`docs/features/source/view/SRC-01.md`](../../../../../docs/features/source/view/SRC-01.md)
- 运行命令：
  - `cargo test --test unit_source src_01`
  - `node tests/run-feature.mjs SRC-01`
- 夹具根：`tests/fixtures/source/view/SRC-01/root/`；复制到临时目录后作为 `--root` 启动，测试不会修改仓库夹具。

## 覆盖分支

- 文本/源码入口：`.rs`、`.json`、`.txt`、无扩展名、`.mdx`、未知扩展名、隐藏文件 `.hidden.txt` 与 `.env`、空文件、无尾换行、超长行（>4096 字符）、HTML 转义。
- 行号与语言：服务端不可点击 `<span id="L<n>">` 行号定位点、`.code` 逐行转义、`language-*` 类；`.md`/`.mdx`/`.html`/`.shtml`/`.xhtml`/`.json`/`.rs`/`.txt` 等语言徽标；`.env`（Env / properties）、`.env.local`（Env / properties）、`.gitignore`（Git Ignore / properties）、`.gitattributes`（Git Attributes / properties）、`.gitmodules`（Git Config / ini）、`.editorconfig`（EditorConfig / ini）、`.npmrc`（npm Config / ini）、`.nvmrc`（nvm Config / 无高亮）、`.dockerignore`（Docker Ignore / properties）、`Cargo.lock`（TOML / toml）、`Cargo.toml`（TOML / toml）、`Dockerfile.dev`（Dockerfile / dockerfile）、`Makefile.dev`（Makefile / makefile）、`docker-compose.yml`（Docker Compose / yaml）、`go.sum`（Go Module / 无高亮）、`Gemfile`（Ruby / ruby）、`build.gradle`（Gradle / gradle）；扩展名样例 `.mts`（TypeScript / typescript）、`.vue`（Vue / xml）、`.json5`/`.jsonc`/`.jsonl`（JSON 系 / json）、`.toml`（TOML / toml）、`.properties`（Properties / properties）、`.rst`（reStructuredText / 无高亮）、`.dtd`（DTD / xml）、`.sass`（Sass / 无高亮）、`.lock`（文本 / 无高亮）。
- 页头与操作：类型/大小/编码/行数/修改时间徽标顺序，搜索/格式化/复制/下载/预览动作顺序，顶栏标题、面包屑、岛头与 `data-islands`。
- 入口优先级：`?raw=1`、`?download=1`、`?view=1`、HEAD；Markdown 与 HTML/XHTML raw 的预览目标始终为主 origin 同路径（归档内为归档虚拟路径）。
- 固定内置：源码页与高亮始终启用（无关闭/回退分支）；HTML/XHTML 直开仍是主 origin 原字节文档。
- 文件类型登记表：标签、高亮、图标与文本判定均由 `src/file_types.rs` 单一登记表提供；`.env` 不再是无标签/无高亮的行为边界。
- 搜索内容行（未超 `--max-preview`）复用 `#L<n>C<a>-<b>` 范围定位与 21px 行盒（BRW-10/SRC-02）；超过 `--max-preview` 的搜索内容行由搜索端给普通文件页、不定位（SRC-03），源码页侧规则不变。搜索内容行的范围目标是一次性定位：落地后立即去地址栏 hash（不刷新/不跳滚动/不新增历史）、蓝带+命中黄底 2.4 秒后自动清除、刷新不重播，2.4 秒内软换行/格式化/缩放按活跃目标重算；普通 `#L<n>` 定位点保持 hash、持久高亮与刷新定位。浏览器覆盖见 SRC-02 `_view-src02.mjs` 与 BRW-10/12、PLG-06。
- 行号不可点击（2027-01-02 移除）：源码页 gutter 行号为无 `href`/不可聚焦/无 hover 的 `<span id="L<n>">`；点击/键盘 Enter/修饰键/中键/右键行号均为 no-op（不改 hash、`.target`/`.target-start`/`.source-target-line`/`.source-target-match`、滚动、历史、焦点），无点击选中与反选；范围目标保持一次性且不被点击转换；非法范围保留 hash 回退普通目标，越界/非法 hash 清目标；back/forward 恢复 hash 目标。普通源码（文本、Markdown/HTML `?raw=1`、归档、多根）、超高行/软换行/分块/小大格式化视图由 SRC-02 `_view-src02.mjs`、SRC-04 `_view-src04.mjs`、PLG-06 `_format-06-large.mjs` 覆盖；本夹具不新增文件。

## 动态生成

仓库内不生成夹具；集成直接启动本夹具 `root/`。单元测试在临时目录生成与 `root/` 语义一致的样例（`demo.rs`、`notes.md`、`page.html`、`page.xhtml`、`data.json`、`.env`、`.env.local`、`.gitignore`、`.gitattributes`、`.gitmodules`、`.editorconfig`、`.npmrc`、`.nvmrc`、`.dockerignore`、`Cargo.lock`、`Cargo.toml`、`Dockerfile.dev`、`Makefile.dev`、`docker-compose.yml`、`go.sum`、`Gemfile`、`build.gradle`、`sample.mts`、`sample.vue`、`data.json5`、`data.jsonc`、`events.jsonl`、`config.toml`、`config.repo`、`app.properties`、`notes.rst`、`page.shtml`、`page.dtd`、`sample.sass`、`sample.lock` 以及超长行/GBK/UTF-16/归档样例）；这些样例为本夹具自包含副本，不引用旧夹具目录。
