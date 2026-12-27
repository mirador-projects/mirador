# 统一文件类型元数据与内容保持门结构优化证据

日期：2026-12-27。本批把语言标签/hljs 高亮/目录图标/文本判定/内置 Prettier 映射统一到 `src/file_types.rs`，并把内容保持门的 JS/TS 尾逗号特判升级为共享分析与按语言家族的显式等价规则。只改类型标签、高亮、图标映射与内容门内部结构，不改布局、按钮、交互或文案模板，因此不新增界面截图；证据为表驱动单元、真实浏览器集成、全量验收与演示服务真实页面冒烟。

- 报告：[`2026-12-27-file-type-registry-content-gate.md`](../../../reports/2026-12-27-file-type-registry-content-gate.md)
- 全量验收摘要：[`acceptance-summary.txt`](acceptance-summary.txt)（完整日志由 `tests/run-all.sh` 写入本地 `.logs/run-all.log`，不入库）
- 定向功能场景：[`directed-features.txt`](directed-features.txt)（6 个场景 / 690 断言）
- 演示服务真实冒烟：[`demo-smoke.txt`](demo-smoke.txt)（98 项全过；含 `web/build.mjs` 真实浏览器格式化）
- 关键实现：[`src/file_types.rs`](../../../../../src/file_types.rs)、[`src/server/source.rs`](../../../../../src/server/source.rs)、[`src/file_icons.rs`](../../../../../src/file_icons.rs)、[`web/src/format/trailing-comma.ts`](../../../../../web/src/format/trailing-comma.ts)、[`web/src/format/equivalence.ts`](../../../../../web/src/format/equivalence.ts)、[`web/src/format/content.ts`](../../../../../web/src/format/content.ts)、[`web/src/format/prettier-options.ts`](../../../../../web/src/format/prettier-options.ts)
- 规范：[`SRC-01.md`](../../../../../docs/features/source/view/SRC-01.md)、[`UI-10.md`](../../../../../docs/features/ui/interaction/UI-10.md)、[`BRW-02.md`](../../../../../docs/features/browse/directory/BRW-02.md)、[`PLG-05.md`](../../../../../docs/features/plugins/format/PLG-05.md)、[`PLG-06.md`](../../../../../docs/features/plugins/format/PLG-06.md)、[`PLG-08.md`](../../../../../docs/features/plugins/format/PLG-08.md)、[`PLG-09.md`](../../../../../docs/features/plugins/format/PLG-09.md)、[`ENC-02.md`](../../../../../docs/features/encoding/detect/ENC-02.md)

## 关键验证

- **单一登记表**：`file_types::entries()` 的精确名/前缀/扩展名各自唯一；label/highlight 出现则 `text=true`；40 个内嵌图标全部被登记表引用；`file_icons.rs` 不再含扩展名映射；`server.rs` 不再含 `TEXT_EXT`/`TEXT_NAMES`；源码契约 457 项固定“唯一来源 + 消费者委托 + 旧清单删除”。
- **别名统一**：`sample.mts` → TypeScript + `language-typescript` + `prettier-typescript`；`sample.vue` → Vue + `language-xml`；`data.json5`/`data.jsonc` → JSON5/JSONC；`events.jsonl` → JSON Lines；`config.toml`、`Cargo.lock` → TOML + `language-toml`；`app.properties`/`.env.local`/`.gitignore`/`.gitattributes` → `language-properties`；`.gitmodules` → `language-ini`；`notes.rst`/`Gemfile`/`build.gradle`/`sample.sass` 等标签/高亮按登记表；Swift/Dart/Scala/R/Protobuf/GraphQL 既有标签保留。
- **图标**：`.gitignore`/`.gitmodules`/`.gitattributes`/`.env.local`/`.npmrc` → settings，`Cargo.lock` → toml，`notes.rst` → document，`page.dtd` → xml，`Gemfile` → ruby，`sample.mts` → typescript，`sample.vue` → html，`docker-compose.yml` → docker，`Dockerfile.dev` → docker，`Makefile.dev` → makefile；未知仍回退 `draft`。
- **内容保持门**：`EQUIVALENCE_RULES` 仅 `clike` 有 `js-trailing-comma`，其余 16 家族为空；`canonicalContent` 不再含内联尾逗号/字符特判；`web/build.mjs` 推断 `es5`，5 组候选首选 `es5`；真实浏览器格式化输出单行 `import { build, transform } from 'esbuild';`、展开的 `plugins` 数组、保留 es5 尾逗号、无失败弹窗与岛错误；非尾逗号、JSON 尾逗号、补分号/改引号等仍被拒绝。
- **全量**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust 526 passed / 1 ignored；88 features / 8685 assertions；1380 分支行；源码契约 457 项；生产 143 文件 / 测试 255 文件 / 生产函数 1950，超限 0。具体文档链接数见验收摘要。

## 复跑

```bash
npm --prefix web run typecheck
cargo fmt --all --check
cargo test --locked --test unit_source
cargo test --locked --test unit_plugins
node tests/run-feature.mjs SRC-01 PLG-09 UI-10 BRW-02 PLG-05 PLG-08 --jobs 1
node tests/check-source-contracts.mjs
node tests/check-feature-map.mjs
node tests/check-doc-links.mjs
node tests/check-code-standards.mjs
bash tests/run-all.sh
```
