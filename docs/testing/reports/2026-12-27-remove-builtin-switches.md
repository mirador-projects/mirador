# 移除内置功能开关、仅保留格式化器可选：高内聚低耦合整理（2026-12-27）

## 1. 背景与范围

前一轮“可插拔能力”把 12 个内置功能也做成了运行期插件开关（Markdown、源码、高亮、媒体、压缩包、HTML、导出、外观主题、全站导航、文内目录、页内查找与复制、文件夹打包下载）。实践后发现：功能一个都没删，但每次改内置功能都要叠加插件注册、Contribution、跨层门禁、关闭回退测试、设置页卡片与帮助，复杂度与维护成本反而上升；真正需要“可选开关”的只有格式化器（Prettier、系统工具、外部 manifest）。

本次目标（已与用户确认原型与逐项文案）：

- **内置功能全部始终启用**：移除 12 个内置功能插件及其运行期门禁、回退分支、设置卡片与帮助；页面/入口/接口/行为不变，功能不删。
- **只保留格式化器可选插件**：Prettier、系统格式化工具、外部格式化 manifest 与核心能力记录保留；核心 6 项为只读能力记录（格式化器依赖 `core.fs`/`assets` 与诊断需要）。
- **媒体查看器全局单例化**：从页面级岛改为主站启动时初始化的文档级服务；目录行、Markdown 图片、全站导航共用；页面 `data-islands` 不再包含 `media`；删除临时查看器/换页销毁补丁。
- **设置页插件区收敛为两组**：核心能力 + 格式化器；摘要副标题「核心能力与可选格式化器」；删除「内容与预览」（7 张卡片）、「界面与工具」（5 张卡片）两个插件分组与 12 个 `ext-*` 卡片/帮助。
- **旧配置兼容**：`settings.toml` 中旧 `ext-*` 覆盖被静默忽略（不报错、不改变行为），保存时不被删除；新设置页不显示这些开关。

## 2. 改动与测试映射

| 层 | 改动 | 测试 |
|---|---|---|
| 插件模型 | `src/plugin.rs` 删除 `PreviewKind`/`ActionKind`/`IslandKind`/`AssetKind`/`ServiceKind`、预览/动作/岛/资产/服务贡献与门禁方法；`PluginHost` 只保留核心记录、format provider、系统工具/外部 manifest、能力与诊断；`Effect`/Context 只围绕 format provider 回滚；`src/plugins/` 只保留 `core.rs` 与 `format/`；`html.rs`/`media.rs` 的纯辅助函数迁移到 `src/server/html_files.rs`、`src/server/media_files.rs` | `tests/unit_plugins.rs`（PLG-01/02/04）、`tests/integration/plugins/host.mjs` |
| 服务端 | 移除 11 个文件中的 47 处 `plugins.island/preview/action` 判断：`page.rs`、`routing.rs`、`app_shell.rs`、`nav.rs`、`browse.rs`、`browse/rows.rs`、`browse/archive_offline.rs`、`source.rs`、`content.rs`、`dirzip.rs`、`archive_unlock.rs`；主题首帧恢复脚本、导航/TOC/查找复制/打包/导出/预览始终启用；`DocumentHead` 移除 `appearance` 字段；`theme_boot_script_with` 移除 | 对应功能的单元与浏览器集成（UI/BRW/MED/SRC/EXP/SEC/SET/ARC 等） |
| 前端 | `media.tsx` 合并为 `mountMediaViewer()` 全局服务并移除 `initialItem`/临时查看器；`media-hooks.ts` 保留 `mirador:media-open` 事件；`islands.ts` 移除 `media` 岛；`app.ts` 在主站启动时初始化全局媒体查看器（独立设置页不初始化）；`nav.tsx` 直接派发事件，不再创建/销毁临时查看器 | `MED-01/02/03`、`BRW-07/08`、`UI-01/04/05/07/10/12`、`UI-12` 应用壳 |
| 设置页与帮助 | `settings_ui/plugins.rs` 只生成核心 + 格式化器两组、摘要副标题更新、删除 `is_interface_plugin`；`settings_help.rs` 删除 12 个 `ext-*` 帮助条目；`settings_ui/global.rs`/`editor.rs` 移除 `appearance` 字段 | `SET-05/09`、`PLG-04`、`UI-11`、`tests/check-source-contracts.mjs` |
| 测试/契约 | 删除内置功能关闭/回退断言；改为常开断言与全局媒体查看器断言；PLG 测试收敛到核心记录 + 格式化器/外部工具；`data-islands` 清单移除 `media`；更新 `tests/support/plugin_host.rs` 等测试辅助 | `cargo test --locked`、`node tests/run-feature.mjs --jobs 4`、源码契约 |
| 规范/文档 | 更新 `PLG-01/02/04`（PLG-02 改名「核心能力与格式化器贡献、禁用回退」）、`UI-*`、`BRW-*`、`MED-*`、`SRC-*`、`EXP-*`、`SEC-*`、`SET-*`、`MD-05`、`ARC-01` 等；`docs/architecture.md` 更新为 17 个页面岛 + 全局媒体查看器 + 格式化器专用插件宿主；重建 `docs/features/README.md` | `check-feature-map.mjs`、`check-doc-links.mjs` |

## 3. 环境

- macOS 27.2.1（aarch64）、`rustc 1.101.0`、`node v22.22.3`、Google Chrome 159.0.8154.113（headless，真实二进制 `target/release/mirador`）

## 4. 验收结果

- 局部：`cargo test --locked` 与 `node tests/run-feature.mjs --jobs 4` 结果见下；关键受影响功能定向复跑均通过。
- 全量 `bash tests/run-all.sh`：**ALL LOCAL CHECKS PASSED**
  - Rust **523 passed / 1 ignored / 0 failed**
  - 功能集成 **88 features / 8520 assertions / 0 failed**
  - 功能追踪 13 大类 / 21 小类 / 88 功能点 / **1370 分支行** / 88 集成场景
  - 源码契约 **406** 项；文档链接 **1506** 项
  - 代码规模 生产 **135** 文件 / 测试 **254** 文件 / 生产函数 **1923**，超限 0
  - CSS/JS 基线、cargo audit/deny、release 构建、baseline-probe、源码性能、产物冒烟 7/7 通过
- 失败与修复记录：代码改造后首轮全量前修复了测试编译与行为对齐；全量门禁首次因 `src/plugin.rs` 的 `Effect` 构造触发 clippy `needless_update`、以及 `plg_01` 测试单元素循环触发 `single_element_loop` 失败，均非行为问题：改为显式构造 `Effect { provider_ids }`、把 `format` 合并进能力列表后 clippy 通过；功能追踪曾因 `docs/features/README.md` 未重建在 DLV-04 失败，执行 `node tests/check-feature-map.mjs --write` 后通过；最终全量 `ALL LOCAL CHECKS PASSED`。

## 5. 证据

- 实现截图：[`docs/testing/evidence/2026-12-27/remove-builtin-switches/`](../evidence/2026-12-27/remove-builtin-switches/README.md)
  - `01-settings-two-groups.png`：设置页实际只剩核心能力（6 项只读）与格式化器（11 项）；摘要副标题「核心能力与可选格式化器」。
  - `02-source-page-global-media-viewer.png`：源码页（`data-islands` 不含 media）从导航打开媒体查看器，URL 不变，全局 host 1 个。
  - `03-directory-no-media-island-in-manifest.png`：目录页 `data-islands` 无 media，启动后仍存在 1 个 `.media-viewer-host`。
- 目标原型：[`docs/testing/evidence/2026-12-27/plugin-switch-removal-prototype/`](../evidence/2026-12-27/plugin-switch-removal-prototype/README.md)（已确认的原型，不是实现截图）。
- 复现：`node tests/run-feature.mjs PLG-01 PLG-02 PLG-04 UI-12 MED-02 MED-03 BRW-07 BRW-08 --jobs 1`；或启动演示服务查看设置页插件区与任意页面媒体预览。

## 6. 已知边界与未覆盖项

- **只有格式化器可关闭**：内置功能不再有设置页开关；旧 `ext-*` 覆盖被忽略并在保存时保留在文件中；`plugins.toml` 的 `[plugins]` 仍不参与宿主组合（沿用现状，配置读写归 SET-03）。格式化器开关仍是启动时快照，保存并重启后生效（in-place 保存滞后现状保留）。
- **核心能力记录保留**：6 项核心能力只读、不可关闭，作为格式化器依赖检查与诊断信息；它们不对应可关闭功能。
- **媒体查看器生命周期**：全局服务随文档创建，客户端换页保持同一实例；整页刷新重建；独立设置页不初始化。导航打开媒体仍为单条播放列表（无上一项/下一项/计数），Esc 回焦 `#nav-toggle`；目录行/文档图片的播放列表与返回定位保持原行为。
- **未删功能**：所有页面/入口/接口/快捷键/主题/导出/归档/格式化器行为均保留；仅删除开关、关闭回退分支、设置卡片/帮助与测试。
- **未单独自动化**：真实触摸设备与屏幕阅读器人工验证；旧 `ext-*` 覆盖文件保留的 UI 不可见性（由设置页卡片/源码契约与单元覆盖）；外部格式化器真实二进制执行沿用 PLG-03/06/10 原有集成覆盖。
- 历史报告与证据（前轮 UI-12、导航媒体、图标等）保留当时记录；本次总数以本报告与全量日志为准。
