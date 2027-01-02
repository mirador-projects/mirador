# PLG-08 Prettier Worker、Java 与语言覆盖

- 规范：[`docs/features/plugins/format/PLG-08.md`](../../../../../docs/features/plugins/format/PLG-08.md)
- 运行：`cargo test --test unit_plugins plg_08`、`node tests/run-feature.mjs PLG-08`

## 夹具内容

`root/format/` 提供真实 Prettier/Java 浏览器格式化目标：`data.json`、`Sample.java`、`page.xhtml`、
`notes.md`、`doc.mdx`、`schema.xsd`、`clean.ts`、`config.yaml`、`styles.css`、`.editorconfig`、`app.env`（`styles.css` 各声明块末条声明均带分号，本页语言覆盖只验证布局变化；`app.env` 含冒号分隔符，验证 Prettier 的冒号→等号改写被直接采用），
以及没有内置 provider 的 `deploy.sh`、`legacy.dtd`、`script.bat` 与 `plain.txt`。
真实 Worker 需要构建后的 web 资产与 `web/node_modules`；测试设置受控 PATH，不依赖本机工具链。

## 覆盖分支

- Worker 构建产物：core/java 两个独立模块 Worker、WASM、asset 标记与版本查询参数；CSP `worker-src 'self'`；设置 origin 不暴露 Worker/WASM。
- 语言覆盖：`.env`/`.editorconfig`/`.mdx`/`.xhtml`/`.xsd`/`.ts`/`.yaml` 等 parser 映射与候选 `family`（`properties`/`ini`/`markdown`/`html`/`xml`/`clike`/`yaml`/`css`）；Shell/DTD/BAT 无内置 provider（`.dtd` 家族为 `xml` 但无匹配 Prettier 扩展，页面无入口）。
- 真浏览器执行：core Worker（JSON/HTML/Markdown/MDX/XSD/TS）、Java Worker（WASM）、Worker URL/type=module、失败/重试；每页 `data-format-family` 与候选 `family` 与映射一致。
- 二次内容校验已删除：标准格式化改写直接采用；`app.env` 的 Prettier 冒号→等号改写正常显示在格式化视图（`APP_PORT = 8000`，无失败弹窗/内容失败文案，切回原文保留 `APP_PORT: 8000`）。缺末条分号补全、Markdown 标记整理、JS 改引号/补分号由 PLG-09 覆盖。
- `format-prettier` 与 `format-prettier-java` 可独立禁用；全部候选失败（解析失败/外部工具失败）时才保留原文并显示简短失败弹窗，详见 PLG-06/PLG-09。
