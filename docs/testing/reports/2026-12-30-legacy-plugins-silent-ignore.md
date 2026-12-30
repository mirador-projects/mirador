# 2026-12-30 移除旧共享 `[plugins]` 表的忽略诊断（改为静默忽略）

## 1. 范围与用户需求

用户在本机 `mirador run local` 启动时看到 Wave 4 D13 新增的诊断：

```
mirador: 插件：共享配置 plugins.toml 的 [plugins] 表已不再生效，已忽略；请在运行单元设置中调整插件开关
```

用户要求：“不要加这个检测，不生效的忽略就行了”。本批次据此移除旧共享 `[plugins]` 表的专门检测与忽略诊断：该旧表与其它未知顶层键一样被**静默忽略**；仍不进入 `PluginConfig`、不参与宿主组合、不写回，下次全局保存按规范形状清理。

范围与不改动项：只改旧共享 `plugins.toml [plugins]` 表的处理及其测试/规范/夹具；不改运行单元 `settings.toml [plugins]` 的覆盖语义，不改其它插件诊断（未知格式化器路径、上传上限非法、核心插件不可关闭、manifest 诊断），不改全局设置页不展示插件配置诊断的既有边界。

## 2. 改动与测试映射

| 改动 | 说明 | 测试/规范 |
|---|---|---|
| `src/plugin/config.rs` | `PluginConfigFile` 不再建模 `plugins` 字段；`load_plugin_config_in` 删除旧表检测与 ignore 诊断；`prepare_plugin_config_update_in` 不再写 `plugins: None`。旧表作为未知顶层键由 serde 静默忽略：不产生诊断，含非布尔值也不再导致整份配置解析失败；全局保存形状仍不含 `[plugins]` | SET-03 单元/集成；PLG-04 单元/集成 |
| 单元断言 | `set_03_plugins_shared_diagnostics_and_revision`：移除 `LEGACY_PLUGINS_DIAGNOSTIC`；合法旧表读取诊断只余未知工具一条；新增非法值类型旧表静默忽略且保留上传上限/路径的断言；宿主与重载诊断不含旧表。`plg_04_switches_scope_cards`：旧表读取与宿主组合均零诊断，仍不消费、保存后消失 | `unit-targeted.txt`（unit_settings 4 passed、unit_plugins 4 passed） |
| 集成断言 | `settings/config.mjs`（SET-03）：运行单元设置页诊断由“包含旧表诊断”改为“不出现旧表诊断”；旧表不生效、运行不重写、全局保存清理保持。`plugins/host.mjs`（PLG-04）：页面与插件页脚不出现旧表诊断（两处断言改为负向），其余卡片/诊断/帮助断言保持 | `targeted-set03-plg04.log`（SET-03 60/0、PLG-04 78/0） |
| 规范/夹具 | SET-03、SET-02、PLG-02、PLG-04、`docs/architecture.md`、SET-03/PLG-04 夹具 README 同步为“静默忽略、不产生诊断”；明确非法值类型旧表也不再导致整份配置解析失败 | `check-feature-map` 1605 行 OK |
| 文档/索引 | 最终验收报告 §7 边界项与计数说明、Wave 4 报告历史说明、CHANGELOG、AGENTS 当前基线、reports/testing README、本报告与证据 | `check-doc-links` |
| CI 交付修正 | 修复 2 处指向本地 `.logs/audit/` 的 Markdown 链接（Wave 2 报告与最终验收报告复审输入）；`check-doc-links` 跳过本地 `.logs` 与 `format-tools` 子模块（非主仓库文档），本地与 CI 扫描计数一致（**2547**） | `check-doc-links`（本地与干净检出副本均 2547） |
| 本地启动验证 | 共享配置 `plugins.toml` 仍保留空 `[plugins]` 表时重启 `local`，启动 stderr 不再出现旧表诊断；主站/设置页正常 | `local-startup.txt` |

## 3. 环境

macOS 27.2.1（arm64）、Rust 1.101.0、Node v22.22.3、release `target/release/mirador` 4.2.0、Chrome for Testing、系统 `7z` 与 `expect`。

## 4. 命令与结果

- `cargo test --locked --test unit_settings set_03_plugins_shared_diagnostics_and_revision` → **4 passed / 0 failed**；`cargo test --locked --test unit_plugins plg_04_switches_scope_cards` → **4 passed / 0 failed**（见 `unit-targeted.txt`）。
- `node tests/run-feature.mjs SET-03 PLG-04 --jobs 1` → **SET-03 60/0、PLG-04 78/0**，2 features / **138 assertions** 全过（见 `targeted-set03-plg04.log`）。
- `bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`**；Rust **621 passed / 0 failed / 1 ignored**；**93 features / 10401 assertions / 0 failed**；源码契约 **67**；分支行 **1605**；文档链接 **2547**；代码规模 生产 **194** / 测试 **289** / 生产函数 **2375**，超限 0；harness selftest **74**（见 `run-all-1-summary.txt`）。
- 本地启动：`target/release/mirador run local --host 127.0.0.1 --port 8000 --root .` → 启动输出无 `mirador: 插件：…` 旧表诊断；`GET /` 200（见 `local-startup.txt`）。共享配置仍保持原空 `[plugins]` 表，未手动修改。

## 5. 证据

- 证据索引：[`legacy-plugins-silent-ignore/README.md`](../evidence/2026-12-30/legacy-plugins-silent-ignore/README.md)（单元/集成定向日志、全量摘要、本地启动输出）。
- 前序批次：[`2026-12-30-remediation-final.md`](2026-12-30-remediation-final.md)（独立复审清零与 168 条 BACKLOG；其中 10401 断言等为当时总数，旧 `[plugins]` 忽略诊断条目已被本批次取代）；[`2026-12-29-remediation-wave4.md`](2026-12-29-remediation-wave4.md)（D13 引入忽略诊断的历史记录）。

## 6. 已知边界与后续

- 旧 `[plugins]` 表的内容（含非布尔值、嵌套表等）不再被解析或诊断；文件级问题（TOML 语法错误、非 UTF-8 等）仍按原逻辑诊断并回退默认值——诊断只说明 `plugins.toml` 无法解析/读取，不再提及旧表。
- 旧表在启动/读取时不清理；下次全局保存按规范形状写回后消失。运行单元 `settings.toml [plugins]` 仍是唯一生效的插件开关来源。
- 若未来需要“全局默认插件开关”，需另行设计；本批次不恢复旧共享表的语义。
- 历史 Wave 4 报告、最终验收报告与该批次证据中的 D13 忽略诊断文案/当时计数保留为历史记录；当前行为与总数以本报告为准。
