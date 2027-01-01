---
id: SET-09
fixture: tests/fixtures/settings/page/SET-09
unit: tests/unit_settings.rs::page::set_09_help_disclosure
integration: tests/integration/settings/page.mjs
---

# SET-09 设置帮助与折叠

## 行为

每个字段或插件卡片有一个服务端渲染的 `?` 触发按钮与说明面板：触发器
`<button type="button" class="field-help-trigger" data-help-trigger="<key>">`，带
`aria-label="查看「…」的说明"`、`aria-haspopup="dialog"`、`aria-expanded="false"`、
`aria-controls`/`aria-describedby` 指向面板；面板
`<div class="field-help" id="settings-help-<key>" role="dialog" aria-labelledby="…-title" hidden>`
含标题、含义、`默认`/`建议` 事实、可选 `适用`/注意（空 note 不渲染）。键集合按结构确定：
运行单元页 = 26 个字段键（服务 3、内容与预览 2、导出 3、资源限制 8、连接与并发 7、TLS 与诊断 3）+
每个插件卡片一个 `plugin-<id>` 键；`tls_clear` 仅在配置 TLS 时出现；全局页只有
`format_max_upload_bytes` 1 个键，没有插件卡片、Trust/安全级别帮助或 TLS 帮助。帮助文案是单源：
长说明只在面板内，字段标题只保留短标签；插件卡片按 `plugin-<id>` 键各自输出触发器与面板。
压缩包解压缓存帮助说明真实生命周期：打开压缩包会先解压到系统临时目录，超过上限自动清理最久未用的缓存，
正常退出 mirador 后缓存自动删除；修改上限需保存并重启才生效，重启时也会清空当前缓存（不再写“缓存可随时清理”）。
连接与并发 7 个字段的帮助键为 `max_connections`、`connection_read_timeout_secs`、
`archive_extract_concurrency`、`search_concurrency`、`package_concurrency`、`task_queue_limit`、
`task_wait_timeout_secs`；标题取字段基础名（不含「（秒）」），含义/建议/备注按《文案清单》，
7 个面板的「默认」为实测值：256、15 秒、4、4、1、16、15 秒（键集合与结构不变）；
「修改后需保存并重启生效」只在分组说明写一次，不在每个帮助里重复；不含任何 per-IP 帮助。

帮助浮层交互统一走共享 `web/src/ui/help-surface.ts`（`openHelpLayer` 登记活动层，替代旧 `pushLayer`；桌面浮层与触屏/内联模式共用同一状态机），`settings-help.ts` 只负责装载触发器与面板内容：桌面悬停或键盘聚焦打开浮层（`position: fixed`，贴在当前字段
控件下方，放不下时翻到上方，始终限制在视口内）；指针可移入面板，离开触发/面板 170ms 后
关闭（焦点在字段控件内、文本被选中时不关；触摸滚动守卫避免滑动手势误关）；点击固定，再次点击/关闭按钮/外部点击/Esc/
滚动/缩放/折叠所属 `details` 关闭；同一时刻只开一个；Esc/关闭按钮归还焦点到触发器；打开
后通过共享 `openHelpLayer` 登记活动帮助层，让 Esc 先关帮助层；点击、滚轮不因键盘聚焦打开而误关（聚焦打开后 200ms
忽略滚动）。`≤720px` 时点击改为在字段下方内联展开（`.is-inline`），悬停不打开，仍只开
一个。原生 `<details>` 折叠组由服务端输出全部收起；`插件与能力` 内再嵌套 `核心能力` 与
`格式化器` 两个收起组。无 JS 降级已移除。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 键集合/计数 | 运行单元页 | 触发器键 = 26 字段键（含连接与并发 7 项）+ 每插件卡片键；无重复、面板一一对应 | 单元 + 集成 |
| 连接与并发帮助 | 7 个字段面板 | 标题/含义/建议/备注与《文案清单》一致；默认分别为 256、15 秒、4、4、1、16、15 秒；字段标签不带括号范围；无 per-IP 帮助 | 单元 + 集成 |
| 面板结构 | 全部面板 | role=dialog、hidden、标题/含义/默认/建议非空、空 note 不渲染 | 单元 + 集成 |
| 文案单源 | host/port/archive/TLS | 关键事实在面板；字段标题不重复长说明 | 单元 + 集成 |
| 插件卡片帮助 | `format-prettier` / `core-fs` 卡片 | `plugin-format-prettier` 面板含 JSON/Markdown；`plugin-core-fs` 含目录列表与「始终启用」；无 `plugin-ext-*` 帮助 | 单元 + 集成 |
| 插件分组 | 运行单元页 | `插件与能力` 内只有「核心能力」与「格式化器」两组且默认收起；无「内容与预览」「界面与工具」插件组 | 单元 |
| 依赖状态 | 运行单元设置页 | 卡片依赖全部由核心能力满足：无 `.plugin-deps` 容器、无 `.plugin-dep.is-off`/`.is-missing` 状态 | 单元 + 集成 |
| 悬停浮层 | host 触发器 | `is-floating`/`is-below`，贴在控件下方且在视口内 | 集成 |
| 共享帮助层 | 任意帮助浮层打开/关闭/触摸滚动/文本选区 | 同一时刻仅一个活动层；170ms 延迟关闭；触摸滑动不误关；选区期间不关；Esc 先关帮助层 | 单元 + 集成 |
| 移入/离开延迟 | 移入面板再离开 | 移入保持；离开约 170ms 后关闭 | 集成 |
| 点击固定/外点 | 点击触发器后外点 | 悬停离开不关；外部点击/再次点击关闭 | 集成 |
| 键盘 | focus/Tab/Esc | focus 打开；Tab 进入控件保持；Esc 关闭并归还焦点 | 集成 |
| 单开/关闭按钮 | 先点 A 再点 B；关闭按钮 | 只保留一个；关闭按钮归还焦点 | 集成 |
| 折叠/滚动/缩放 | 折叠 details、scroll、resize | 浮层关闭 | 集成 |
| 翻转 | 视口底部附近 | 空间不足时 `is-above` 且仍在视口内 | 集成 |
| 窄屏 | ≤720px | 悬停不开；点击内联、非 fixed、不横向溢出；单开 | 集成 |
| 全局差异 | 全局设置页 | 只有 `format_max_upload_bytes` 1 个帮助键；无 Trust/安全级别/插件依赖/插件卡片/TLS | 单元 + 集成 |
| 压缩包缓存帮助 | `archive_cache_bytes` 面板 | 说明先解压到系统临时目录、自动清理最久未用、正常退出自动删除、改上限需保存并重启且重启清空缓存；不含“缓存可随时清理” | 单元 |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-09/README.md`](../../../../tests/fixtures/settings/page/SET-09/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_09_help_disclosure`（触发/面板结构、键集合与
  连接与并发 7 项帮助文案与实测默认值、插件卡片帮助（格式化器/核心卡片、无 `plugin-ext-*`）、无 `.plugin-deps` 依赖气泡、文案单源、global 帮助子集、折叠组初始收起与两组插件分组）。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-09`（真实鼠标/键盘、26 字段键与连接/并发帮助文案/标签无范围/无 per-IP 文案、170ms 延迟
  时间线、固定/外点/Esc/滚动/缩放/折叠、翻转、窄屏内联、依赖气泡、全局页）。
- 实现入口：[`src/http/settings_help.rs`](../../../../src/http/settings_help.rs)、
  [`web/src/islands/settings-help.ts`](../../../../web/src/islands/settings-help.ts)、
  [`web/src/help-tip.ts`](../../../../web/src/help-tip.ts)、
  [`web/src/ui/help-surface.ts`](../../../../web/src/ui/help-surface.ts)（170ms 延迟、单活动层、触摸守卫、选区保护、`openHelpLayer`）、
  [`web/src/styles/settings-help.css`](../../../../web/src/styles/settings-help.css)、
  [`web/src/islands/settings.ts`](../../../../web/src/islands/settings.ts)、
  [`src/http/settings_ui/plugins.rs`](../../../../src/http/settings_ui/plugins.rs)。

## 行为边界

- 帮助计数不固定：26 个字段帮助由页面结构决定；插件帮助数 = 当前插件卡片数（内置 +
  探测到的系统工具 + 配置目录中的 manifest 插件）。旧固定 “53 触发器 / 26 卡片” 仅在本机
  默认无外部插件时成立，测试按键集合与卡片遍历计算。
- 已移除的搜索字段不再渲染帮助：`no_search` 与 5 个 `search_*` 键既无触发器也无面板。
- 桌面浮层是 `position: fixed` 的 DOM 节点（非原生 popover），由 `positionFloating` 计算
  below/above；滚动关闭对窄屏内联面板不生效（只关浮动层）。键盘 focus 打开后 200ms 内的
  滚动被忽略以避免聚焦自动滚动误关。
- 悬停打开依赖 `(hover: hover)` 与真实指针；窄屏触摸/≤720px 只走点击内联。同一时刻仅一个
  帮助层，点击另一个触发器会先由共享 layer 关闭前一个。
- 当前插件卡片不产生依赖气泡：6 项核心记录与全部格式化器（Prettier、系统工具、外部 manifest）都只依赖核心能力（`core.fs`/`assets`），`plugin_deps_html` 不输出 `.plugin-deps` 容器；依赖/缺失能力的渲染路径保留为防御代码，自动化不触发。无 JS 时没有 `.help-tip` DOM 升级，`data-tip` 仍由 CSS `::after` 提供基础提示（不参与层级栈）。
- 空 note 的条目完全不输出 `.field-help__note` 节点；测试按 `默认/建议` 必有、note 可有可无
  校验。
- 连接与并发 7 项帮助的「默认」为 2C/2G 最低支持配置压测回填的实测值（256、15 秒、4、4、1、16、15 秒）；上下限与 0 的含义由校验错误与备注说明，不写进字段标签。
