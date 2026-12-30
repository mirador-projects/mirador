# PLG-02 核心能力与格式化器贡献、禁用回退

- 规范：[`docs/features/plugins/host/PLG-02.md`](../../../../../docs/features/plugins/host/PLG-02.md)
- 运行：`cargo test --test unit_plugins plg_02`、`node tests/run-feature.mjs PLG-02`

## 夹具内容

`root/` 包含：`demo.md`（Markdown 渲染与导出入口）、`demo.rs`（源码页/高亮/格式化入口）、
`note.html` 与 `note.xhtml`（HTML/XHTML 预览与 `?raw=1` 源码）、`pixel.png`（目录媒体行；本功能只断言 `data-media` 行，全局媒体查看器由 MED 域覆盖）、
`sample.zip`（压缩包虚拟目录）、`data.json`（JSON 格式化入口与目录/AJAX 样例）。
`sample.zip` 与 `pixel.png` 复制自旧夹具的已审计小样例；其余文件是独立小样例，不跨夹具引用。
假工具、外部 manifest 与格式化器开关在测试临时目录生成。

## 覆盖分支

- 内置功能常开：Markdown 渲染与导出入口、源码页高亮/格式化、HTML/XHTML 预览、媒体行、压缩包虚拟目录，以及 Markdown/目录页的 TOC、查找、目录打包 island 清单生效；导航与外观主题等常开行为由 UI/BRW 域场景覆盖；不存在内置功能关闭回退分支。
- 旧 `ext-*` 覆盖：`settings.toml` 中的 `ext-markdown=false`/`ext-media=false`/`ext-export=false` 等被忽略，无对应记录/卡片/诊断，页面行为与默认一致。
- 格式化器：关闭 `format-prettier`/`format-prettier-java` 移除对应 Provider，其它 Prettier/系统工具/manifest 按优先级回退；关闭后源码页格式化入口按剩余候选链显示/隐藏。
- 格式化器依赖：Prettier 依赖 `core.fs`、`assets`；系统工具/manifest 依赖 `core.fs`；核心记录不可关闭。`Blocked`/`Failed` 是防御分支：当前公开组合始终提供核心能力、内置与外部插件激活不会失败，因此无法从外部输入触发；单元通过 `PluginHost::compose_for_test` 注入自定义提供者/格式化插件覆盖缺能力 → `Blocked`、提供者在前 → 两者 `Active` 且 provider 参与候选链、显式关闭提供者 → 依赖者 `Blocked`（`Failed` 回滚见 PLG-01 单元）。
- 失败：缺失系统工具或坏 manifest 记录 Unavailable 并产生诊断，不阻止其它 Provider；未知 Provider 的 `/_format` 返回 400。
