# UI-07 · Loading 遮罩、场景、生命周期与导航 loading

规范：[`docs/features/ui/interaction/UI-07.md`](../../../../../docs/features/ui/interaction/UI-07.md)。

## 覆盖分支

- 导航 loading：目录行 preview 慢导航（180ms 防闪、preview 场景与“正在加载…”）、快速导航不出现遮罩、archive 条目 extract 场景（“正在打开压缩包…”）、目录/通用 generic 场景、`data-loading` 文案覆盖与 `data-loading-scene` 覆盖、15s 兜底超时（测试缩短计时器）、pagehide 清理与 history back 无残留、bfcache 恢复。
- 排除规则：download 属性/查询、`data-zip`、`target=_blank`、修饰键（Cmd/Ctrl/Shift/Alt）/中键点击、外部 origin、同页/hash 链接、`data-no-loading`、`data-loading=off|none`；表单 GET/POST、`formtarget`、退出/未标记表单。app-shell 页验证路由与 loading 双排除，另起真实多根选择页（legacy `installNavigationLoading` 路径）用 180ms 定时器计数验证标记链接 arm、排除项不 arm。
- 各操作接入：源码页格式化（format 场景、不可取消、防闪）、PNG 导出（docked bottom、确定性进度条、`role=progressbar`）、离线包导出（不确定进度 `aria-valuetext`）、文件夹 zip（可取消、取消按钮/焦点、Escape 取消、用 fetch 边界探针断言取消/Esc 真正 abort `prepare`、键盘触发关闭后焦点回触发链接、错误 tone=error 保持并可关闭）、文件夹 zip 120s 超时（把计时器缩短到 300ms 并挂起 `prepare`：同一卡片 error tone、`压缩超时，请重试`、`关闭` 聚焦、无场景动画、保持到 Esc）。
- 场景清单与错误图标：直接导入 `web/src/ui/loading-scenes.ts` 校验 5 个场景与内联 SVG 无外部资源。

## 动态内容

- 归档解压用 `sample.zip`；格式化用 `format.json`（复制自旧 source 小样例）；文件夹 zip 用 `folder/`。
- 导航限速通过 harness `setNetworkLatency`，错误态用 CDP `Fetch` 拦截 `*prepare=1*` 返回 500 JSON（不 mock 业务函数）；文件夹 zip 超时用页面内只缩短 `120000ms` 的 `window.setTimeout` 代理 + 1500ms 网络延迟挂起 `prepare`，真实 120000ms 由 `tests/check-source-contracts.mjs` 的 UI-07 组固定（`ZIP_TIMEOUT = 120000`），不是 `ui_07_loading.rs`。

## 运行

```bash
node tests/run-feature.mjs UI-07
cargo test --test unit_ui ui_07
```
