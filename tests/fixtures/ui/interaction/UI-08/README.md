# UI-08 · 无 JS 与 app.js 失败降级

规范：[`docs/features/ui/interaction/UI-08.md`](../../../../../docs/features/ui/interaction/UI-08.md)。

## 覆盖分支

- 真正禁用脚本（`Emulation.setScriptExecutionDisabled`）：文档/源码/目录/搜索/错误/空目录/归档密码弹窗可读可操作；导航/外观/导出/TOC/loading/search-pop 隐藏；搜索入口链接与搜索页原生表单、继续搜索链接、归档原生 POST 表单仍可用；错误密码留在弹窗内且不显示条目；图片链接退化到原文件（`/pic.png`）；复制/查找按钮可见但无事件（记录现状）。
- `/_assets/app.js` 被拦截（`Network.setBlockedURLs`）：内联主题启动脚本把 `html` 切到 `js`，但 islands 未挂载——导航/更多按钮可见但无响应、TOC `<details>` 为空、无自定义滚动条、导出按钮可见但失效（记录中间态）。
- CSP 内联脚本被阻断：通过 CDP `Fetch` 改写文档中的 nonce，使内联启动脚本与 `app.js` 均被 CSP 拒绝，页面保持在 `no-js` 降级。
- 空目录与过滤状态、密码弹窗错误态；归档文件 `encrypted.zip` 复制自旧 archives 小样例。

## 动态内容

集成场景在临时 root 中生成 `empty/deep/`（空目录）、`filtered/.hidden/keep.md`（过滤后为空）以及 45 个 `needle-XX.md`（触发搜索继续搜索）。

## 运行

```bash
node tests/run-feature.mjs UI-08
cargo test --test unit_ui ui_08
```
