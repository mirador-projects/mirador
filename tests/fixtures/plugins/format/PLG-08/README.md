# PLG-08 Prettier Worker、Java 与语言覆盖

- 规范：[`docs/features/plugins/format/PLG-08.md`](../../../../../docs/features/plugins/format/PLG-08.md)
- 运行：`cargo test --test unit_plugins plg_08`、`node tests/run-feature.mjs PLG-08`

## 夹具内容

`root/format/` 提供真实 Prettier/Java 浏览器格式化目标：`data.json`、`Sample.java`、`page.xhtml`、
`notes.md`、`doc.mdx`、`schema.xsd`、`clean.ts`、`config.yaml`、`styles.css`、`.editorconfig`、`app.env`，
以及没有内置 provider 的 `deploy.sh`、`legacy.dtd`、`script.bat` 与 `plain.txt`。
真实 Worker 需要构建后的 web 资产与 `web/node_modules`；测试设置受控 PATH，不依赖本机工具链。

## 覆盖分支

- Worker 构建产物：core/java 两个独立模块 Worker、WASM、asset 标记与版本查询参数；CSP `worker-src 'self'`；设置 origin 不暴露 Worker/WASM。
- 语言覆盖：`.env`/`.editorconfig`/`.mdx`/`.xhtml`/`.xsd`/`.ts`/`.yaml` 等 parser 映射；Shell/DTD/BAT 无内置 provider。
- 真浏览器执行：core Worker（JSON/HTML/Markdown/MDX/XSD/TS）、Java Worker（WASM）、Worker URL/type=module、失败/重试。
- `format-prettier` 与 `format-prettier-java` 可独立禁用；`app.env` 等会改写内容的候选被门禁拒绝后走保守排版。
