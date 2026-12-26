# PLG-05 格式化提供者、优先级与候选链

- 规范：[`docs/features/plugins/format/PLG-05.md`](../../../../../docs/features/plugins/format/PLG-05.md)
- 运行：`cargo test --test unit_plugins plg_05`、`node tests/run-feature.mjs PLG-05`

## 夹具内容

`root/` 提供多候选目标：`data.json`、`data.json5`、`clean.ts`、`Sample.java`、`page.xhtml`、`notes.md`、`config.yaml`、
`plain.txt`。可执行假工具与 manifest 在临时目录生成，用于观察 System(300)/Prettier(200)/Manifest(100)
的候选链和禁用后的候选变化。

## 覆盖分支

- Prettier 内置 provider 的扩展名/文件名映射（含 `.env`、`.env.local`、`.editorconfig`）与大小写不敏感匹配。
- 优先级：System 300 > Prettier 200 > Manifest 100；同优先级按注册顺序；`.json`/`.java`/`.xhtml` 多候选顺序。
- 系统工具（PATH 与 manifest）与 Prettier 始终一起参与候选，不因模式被过滤；`provider_by_id` 查询。
- 禁用 `format-prettier`/`format-prettier-java`/manifest 后候选链变化；manifest 多扩展名与 `file_names` 规范化和匹配。
