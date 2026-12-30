# 旧共享 `[plugins]` 表静默忽略证据（2026-12-30）

对应报告：[`2026-12-30-legacy-plugins-silent-ignore.md`](../../../reports/2026-12-30-legacy-plugins-silent-ignore.md)。

## 内容

- [`unit-targeted.txt`](unit-targeted.txt)：`cargo test --locked --test unit_settings set_03_plugins_shared_diagnostics_and_revision`（4 passed）与 `cargo test --locked --test unit_plugins plg_04_switches_scope_cards`（4 passed）输出。
- [`targeted-set03-plg04.log`](targeted-set03-plg04.log)：`node tests/run-feature.mjs SET-03 PLG-04 --jobs 1` 真实二进制/真实设置进程集成输出（SET-03 60/0、PLG-04 78/0，合计 138 断言全过）。
- [`run-all-1-summary.txt`](run-all-1-summary.txt)：变更后 `bash tests/run-all.sh` 全量摘要（`ALL LOCAL CHECKS PASSED`；Rust 621 passed / 0 failed / 1 ignored；93 features / 10401 assertions；源码契约 67；分支行 1605；文档链接 2547；代码规模 194 生产 / 289 测试 / 2375 函数；harness selftest 74）。
- [`local-startup.txt`](local-startup.txt)：共享配置仍保留空 `[plugins]` 表时重启 `mirador run local` 的启动输出与 HTTP 检查；不再出现旧表诊断。

## 说明

- 本批次只移除旧共享 `[plugins]` 表的检测与忽略诊断；旧表仍不进入 `PluginConfig`、不参与宿主组合、不写回，下次全局保存按规范形状清理。其它插件诊断（未知格式化器路径、上传上限非法、核心不可关闭、manifest 诊断）不变。
- 历史批次（Wave 4 D13 的忽略诊断与最终验收 10401 断言）保留当时数值与记录；本证据目录为 2026-12-30 后续用户要求调整后的当前结果。
