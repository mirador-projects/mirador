# UI-12 · 前端应用壳、客户端路由与首访加载

规范：[`docs/features/ui/interaction/UI-12.md`](../../../../../docs/features/ui/interaction/UI-12.md)。

## 覆盖分支

- 首访 URL：浏览器导航返回快速外壳（顶栏、面包屑、骨架），不在首屏同步解压/渲染；随后 `X-Mirador-Page` 接口返回结构化页面并替换骨架。
- 应用内路由：点击同源页面链接局部替换内容、更新历史与标题，不整页刷新；前进/后退恢复页面；下载/外部链接/新标签/hash/`rel=prefetch` 不拦截（`rel=prefetch` 走原生整页加载）。
- 首访慢操作：接口超过约 180ms 显示加载卡（归档 `extract`、目录/文档 `generic`/`preview` 场景）；快速路径不闪遮罩；实测 700ms 延迟下 `/` 目录骨架与 `/home.md` 文档骨架（含真实标题、无正文/无 highlight）先出现，再替换为内容；慢导航无固定超时在 UI-12 用 900ms 网络延迟与 15000ms 计时器探针验证（期间遮罩保持、不自动消失，页面落地后才关闭、无错误页）。
- 原生文档：非归档 HTML 直接返回原字节；归档内 HTML 先由接口触发解压（显示加载），再携带一次性就绪标记打开原文件；下载与媒体不被应用壳拦截；浏览器 `Network.getCookies` 验证最终原生页面不再保留 `mirador_shell_bypass`；严格导航规则（iframe/frame/object/embed、预取/预渲染不进壳/不消耗 bypass）由服务端 header 矩阵单测与 UI-12/EXP 集成联调。
- 错误与重定向：缺失页面返回错误页载荷；目录缺尾斜杠由接口返回重定向指令；应用内错误页可返回上一页/首页。
- 固定内置能力与设置页：内置功能全部固定启用（无关闭/回退分支）；设置页插件区（跨功能点，真实断言在 SET-05/PLG-04）只剩「核心能力」（6 项只读）与「格式化器」两组，摘要副标题「核心能力与可选格式化器」，无旧 12 张卡片与「内容与预览」「界面与工具」插件分组（顶层运行设置分组「内容与预览」保留）。
- 媒体查看器：主站页面启动后存在 `.media-viewer-host` 全局单例，页面 `data-islands` 不含 `media`；客户端路由切换保持同一实例。
- 岛生命周期：共享岛运行时按清单挂载/清理，单例仅挂一次，idle/visible 岛延迟挂载；注册表↔清单交叉校验与延迟调度由 UI-10 的运行时探针覆盖。
- 无 JS 降级已移除：页面不再提供无脚本文档阅读承诺；单元 `no_js_feature_artifacts_are_removed` 核对 taxonomy/规范/夹具/helper 中无 UI-08 残留。

## 动态内容

- `sample.zip` 复制自 UI-07 小样例，用于压缩包首访骨架与归档内原生 HTML；`page.html` 用于非归档原生文档。
- 慢操作通过 harness `setNetworkLatency` 延迟外壳/接口响应观察骨架与加载卡；不 mock 业务。首访截图写入 `ctx.fixtureTempDir`（随临时目录清理，不写固定 `/tmp` 路径）。

## 运行

```bash
node tests/run-feature.mjs UI-12
cargo test --test unit_ui ui_12
```
