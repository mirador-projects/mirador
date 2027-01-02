# UI-07 · Loading 遮罩、场景、生命周期与导航 loading

规范：[`docs/features/ui/interaction/UI-07.md`](../../../../../docs/features/ui/interaction/UI-07.md)。

## 覆盖分支

- 导航 loading：目录行 preview 慢导航（180ms 防闪、preview 场景与“正在加载…”）、快速导航不出现遮罩、archive 条目 extract 场景（“正在打开压缩包…”）、目录/通用 generic 场景、`data-loading` 文案覆盖与 `data-loading-scene` 覆盖、慢导航无固定超时（900ms 延迟期间遮罩保持、不创建 15000ms 计时器，落地后才关闭）、pagehide 清理与 history back 无残留、bfcache 恢复。
- 排除规则：download 属性/查询、`data-zip`、`target=_blank`、修饰键（Cmd/Ctrl/Shift/Alt）/中键点击、外部 origin、同页/hash 链接、`data-no-loading`、`data-loading=off|none`、`rel=prefetch`/`rel=prerender`、内部查询标记（`__mirador`/`prepare` 等）与 `/_assets/`；表单 GET/POST、`formtarget`、退出/未标记表单。app-shell 页验证路由与 loading 双排除，另起真实多根选择页（legacy `installNavigationLoading` 路径）用 180ms 定时器计数验证标记链接 arm、排除项不 arm。
- 各操作接入：源码页格式化（format 场景、可取消、取消按钮默认未聚焦、防闪、取消静默恢复并重试）、PNG 导出（居中遮罩、确定性进度条、`role=progressbar`、取消默认未聚焦）、离线包导出（居中遮罩、不确定进度 `aria-valuetext`、取消后无下载/无 toast/按钮恢复）、文件夹 zip（检查与压缩两阶段共用 `compress` 场景：`正在检查文件夹…` → `正在压缩文件夹…`，单页文档向下入盒且无拉锁、`zip-doc` 动画；检查中取消/Esc abort `check` 且不发起 `prepare`、压缩中取消/Esc abort `prepare`，均为 `取消` 默认未聚焦、键盘触发关闭后焦点回触发链接；取消后到达的 check 响应不继续流程；预检失败（500 JSON body.error 或 200 缺 `skipped` 数组）与 prepare 失败都进 error tone、`关闭` 默认未聚焦、保持到关闭/Esc，预检失败不弹确认窗；成功/失败均不触发 token 下载）、文件夹 zip 无固定超时（检查与压缩阶段都不创建 120000ms 计时器、挂起期间保持可取消、不再出现 `压缩超时，请重试`）。
- 场景清单与错误图标：直接导入 `web/src/ui/loading-scenes.ts` 校验 6 个场景与内联 SVG 无外部资源；`compress` 复用 `extract` 的盒子与单页文档，方向相反且无拉锁。

## 动态内容

- 归档解压用 `sample.zip`；格式化用 `format.json`（复制自旧 source 小样例）；文件夹 zip 用 `folder/`。
- 检查中取消同步服务端：`folderZipCheckCancel` 另起 `--verbose` 服务，在临时目录生成 20k 子目录（40k 条目）大文件夹让预检遍历耗时（实测约 200ms+），浏览器点击后延时取消，断言 check fetch signal 被 abort、`--verbose` 日志出现 `directory_zip_check: 请求已取消（客户端断开）`、无 prepare/下载/确认窗/错误、无临时 ZIP 且服务健康；ARC-06 的 `_server-cancel.mjs` 另用原始请求 abort 验证同一日志与后续 check 成功。
- 导航限速通过 harness `setNetworkLatency`，错误态用 CDP `Fetch` 拦截 `*check=1*` / `*prepare=1*` 返回 500 JSON 或 200 缺 `skipped` 数组（不 mock 业务函数）；文件夹 zip 取消/无固定超时用页面内 `window.setTimeout` 代理记录是否创建 `120000ms` 计时器，并在 900/1200ms 网络延迟下分别挂起 `check` 与 `prepare` 验证取消与阶段文案；导出遮罩通过 DOM 变更观察居中位置、全屏 scrim、取消按钮与进度条。

## 运行

```bash
node tests/run-feature.mjs UI-07
cargo test --test unit_ui ui_07
```
