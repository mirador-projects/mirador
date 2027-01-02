# PLG-05 格式化提供者、优先级与候选链

- 规范：[`docs/features/plugins/format/PLG-05.md`](../../../../../docs/features/plugins/format/PLG-05.md)
- 运行：`cargo test --test unit_plugins plg_05`、`node tests/run-feature.mjs PLG-05`

## 夹具内容

`root/` 提供多候选目标：`data.json`、`data.json5`、`Sample.java`、`page.xhtml`、`notes.md`、`plain.txt`。可执行假工具与 manifest 在临时目录生成，用于观察**外部优先、内置 Prettier 兜底**的候选链和禁用后的候选变化：系统工具（300）与外部 manifest（100）排在内置 Prettier（200）之前，层内按优先级降序、同优先级按注册顺序。集成场景另在临时 root 生成 `script.bat` 与只声明 `bat` 扩展名的 manifest，验证未知家族不暴露 provider/候选/入口。

## 覆盖分支

- Prettier 内置 provider 的扩展名/文件名映射（含 `.env`、`.env.local`、`.editorconfig`）与大小写不敏感匹配；Rust/Go/Python/C/C++/C#/Proto/Shell/Fish/Lua/TOML 等外部-only 格式没有内置 provider。
- 外部优先候选链：`.json`：`system-biome-json` → `plugin-jsonfmt` → `prettier-json`；`.json5`：`plugin-jsonfmt` → `prettier-json5`；`.java`：`system-clang-format` → `plugin-javafmt` → `prettier-java`；`.xhtml`：`plugin-xhtmlfmt` → `prettier-html`；`.md`：`system-biome` → `plugin-markdown` → `prettier-markdown`；没有外部提供者时只有 `prettier-*`。
- 优先级与顺序：外部层始终在内置层之前（数值优先级不跨层比较）；外部层内系统工具（300）先于 manifest（100）；同优先级按注册顺序；`.json`/`.java`/`.xhtml` 多候选顺序。
- 语言家族契约：候选 JSON 每项携带 `family`（共享 `web/src/contracts/format-families.json` 的 22 家族之一，无缩进敏感名单），页首 provider 同步输出 `data-format-family`；System/Prettier/Manifest 候选按同一映射（如 `xhtml` manifest → `html`、`json5` manifest → `json5`、`json`/`json5`/`java`/`markdown` 各候选同族）。
- 未知/缺失家族的候选与 provider 不输出：`script.bat` 即使有 `bat` 扩展名 manifest，也没有 provider、`data-format-family`、候选或格式化入口。
- 系统工具（PATH 与 manifest）与 Prettier 始终一起参与候选，不因模式被过滤；`provider_by_id` 查询。
- 禁用 `format-prettier`/`format-prettier-java`/manifest 后候选链变化（family 保持映射值）；同时禁用 manifest 与 Prettier 后对应文件无 provider/候选/按钮；manifest 多扩展名与 `file_names` 规范化和匹配。
