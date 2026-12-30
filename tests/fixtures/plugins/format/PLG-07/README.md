# PLG-07 /_format 契约、系统格式化与错误分类

- 规范：[`docs/features/plugins/format/PLG-07.md`](../../../../../docs/features/plugins/format/PLG-07.md)
- 运行：`cargo test --test unit_plugins plg_07`、`node tests/run-feature.mjs PLG-07`

## 夹具内容

`root/` 提供 `data.json`、`sample.txt`、`sample.sh`、`sample.rs` 作为格式化目标。
假格式化器（成功、慢速、超时、非 UTF-8、各类 stderr、rustfmt 2024→2021 回退）与 manifest 在临时目录生成。

## 覆盖分支

- 路由契约：`/_format?__mirador=format` 仅 POST；无 marker 是普通文件路径；请求体 33 MiB 上限；JSON 字段错误 400；未知 provider 400；非 System provider 400。
- 内容限制：`--max-preview` 与 32 MiB 硬限取小；成功 `text/plain`；失败 422 JSON `{kind,message,hint}` 且不回显 stderr。
- 错误分类：`busy`/`output`/`timeout`/`invalid`/`incompatible`/`offline`/`parse`/`unknown`/`unavailable` 及用户文案。
- FormatGate：并发满 `busy` 立即拒绝（无 5ms 等待/重试）不排队；输出上限；超时；rustfmt edition 回退；临时 cwd、环境清理、超时 kill。
