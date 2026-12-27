---
id: SET-09
fixture: tests/fixtures/settings/page/SET-09
unit: tests/unit_settings.rs::page::set_09_help_disclosure
integration: tests/integration/settings/page.mjs
---

# SET-09 设置帮助、折叠与无 JS

## 行为

每个字段或插件卡片有一个服务端渲染的 `?` 触发按钮与说明面板：触发器
`<button type="button" class="field-help-trigger" data-help-trigger="<key>">`，带
`aria-label="查看「…」的说明"`、`aria-haspopup="dialog"`、`aria-expanded="false"`、
`aria-controls`/`aria-describedby` 指向面板；面板
`<div class="field-help" id="settings-help-<key>" role="dialog" aria-labelledby="…-title" hidden>`
含标题、含义、`默认`/`建议` 事实、可选 `适用`/注意（空 note 不渲染）。键集合按结构确定：
运行单元页 = 19 个字段键（服务 3、内容与预览 2、导出 3、资源限制 8、TLS 与诊断 3）+
每个插件卡片一个 `plugin-<id>` 键；`tls_clear` 仅在配置 TLS 时出现；全局页只有
`format_max_upload_bytes` 1 个键，没有插件卡片、Trust/安全级别帮助或 TLS 帮助。帮助文案是单源：
长说明只在面板内，字段标题只保留短标签；插件依赖用 `.plugin-deps .settings-help[data-tip]`
（`role=note`、`tabindex=0`、`aria-label` 带完整说明），由 `help-tip` 升级为真实 DOM
气泡并挂共享层级栈。

交互（`settings-help.ts`）：桌面悬停或键盘聚焦打开浮层（`position: fixed`，贴在当前字段
控件下方，放不下时翻到上方，始终限制在视口内）；指针可移入面板，离开触发/面板 170ms 后
关闭（焦点在字段控件内、文本被选中时不关）；点击固定，再次点击/关闭按钮/外部点击/Esc/
滚动/缩放/折叠所属 `details` 关闭；同一时刻只开一个；Esc/关闭按钮归还焦点到触发器；打开
后通过 `pushLayer` 让 Esc 先关帮助层；点击、滚轮不因键盘聚焦打开而误关（聚焦打开后 200ms
忽略滚动）。`≤720px` 时点击改为在字段下方内联展开（`.is-inline`），悬停不打开，仍只开
一个。原生 `<details>` 折叠组由服务端输出全部收起；`插件与能力` 内再嵌套 `核心能力/内容与
预览/格式化器` 三个收起组。无 JS 时触发器被 `html.no-js` 样式隐藏，服务端说明仍存在于
HTML 中。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 键集合/计数 | 运行单元页 | 触发器键 = 19 字段键 + 每插件卡片键；无重复、面板一一对应 | 单元 + 集成 |
| 面板结构 | 全部面板 | role=dialog、hidden、标题/含义/默认/建议非空、空 note 不渲染 | 单元 + 集成 |
| 文案单源 | host/port/archive/TLS | 关键事实在面板；字段标题不重复长说明 | 单元 + 集成 |
| 依赖气泡 | ext-export 卡片 | `.plugin-deps` 含 Markdown 渲染/HTML 文件处理；真实 `.help-tip` | 单元 + 集成 |
| 悬停浮层 | host 触发器 | `is-floating`/`is-below`，贴在控件下方且在视口内 | 集成 |
| 移入/离开延迟 | 移入面板再离开 | 移入保持；离开约 170ms 后关闭 | 集成 |
| 点击固定/外点 | 点击触发器后外点 | 悬停离开不关；外部点击/再次点击关闭 | 集成 |
| 键盘 | focus/Tab/Esc | focus 打开；Tab 进入控件保持；Esc 关闭并归还焦点 | 集成 |
| 单开/关闭按钮 | 先点 A 再点 B；关闭按钮 | 只保留一个；关闭按钮归还焦点 | 集成 |
| 折叠/滚动/缩放 | 折叠 details、scroll、resize | 浮层关闭 | 集成 |
| 翻转 | 视口底部附近 | 空间不足时 `is-above` 且仍在视口内 | 集成 |
| 窄屏 | ≤720px | 悬停不开；点击内联、非 fixed、不横向溢出；单开 | 集成 |
| 无 JS | 禁用脚本 | `no-js` 类保留；原生 details 可用；触发器隐藏、面板仍 hidden（见已知边界） | 单元 + 集成 |
| 全局差异 | 全局设置页 | 只有 `format_max_upload_bytes` 1 个帮助键；无 Trust/安全级别/插件依赖/插件卡片/TLS | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-09/README.md`](../../../../tests/fixtures/settings/page/SET-09/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_09_help_disclosure`（触发/面板结构、键集合与
  插件卡片数、文案单源、依赖 tooltip 标记、global 帮助子集、折叠组初始收起）。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-09`（真实鼠标/键盘、170ms 延迟
  时间线、固定/外点/Esc/滚动/缩放/折叠、翻转、窄屏内联、无 JS 边界、依赖气泡、全局页）。
- 实现入口：[`src/server/settings_help.rs`](../../../../src/server/settings_help.rs)、
  [`web/src/islands/settings-help.ts`](../../../../web/src/islands/settings-help.ts)、
  [`web/src/help-tip.ts`](../../../../web/src/help-tip.ts)、
  [`web/src/styles/settings-help.css`](../../../../web/src/styles/settings-help.css)、
  [`web/src/islands/settings.ts`](../../../../web/src/islands/settings.ts)、
  [`src/server/settings_ui/plugins.rs`](../../../../src/server/settings_ui/plugins.rs)。

## 已知边界

- **无 JS 内联帮助不可见（实测，疑似缺陷）**：服务端给面板输出 `hidden` 属性，CSS
  `html.no-js .field-help { display: block }` 被 `hidden` 的浏览器默认 `display:none`
  覆盖；`mountSettingsHelp` 也不会在无脚本时移除 `hidden`。实测禁用脚本后：`html` 保留
  `no-js settings-standalone-html`、所有触发器 `display:none`、所有面板仍 `hidden` 且高度 0，
  因此当前无 JS 用户既看不到触发器也看不到内联帮助。集成测试按实测行为断言并记录。
- 帮助计数不固定：19 个字段帮助由页面结构决定；插件帮助数 = 当前插件卡片数（内置 +
  探测到的系统工具 + 配置目录中的 manifest 插件）。旧固定 “53 触发器 / 26 卡片” 仅在本机
  默认无外部插件时成立，测试按键集合与卡片遍历计算。
- 已移除的搜索字段不再渲染帮助：`no_search` 与 5 个 `search_*` 键既无触发器也无面板。
- 桌面浮层是 `position: fixed` 的 DOM 节点（非原生 popover），由 `positionFloating` 计算
  below/above；滚动关闭对窄屏内联面板不生效（只关浮动层）。键盘 focus 打开后 200ms 内的
  滚动被忽略以避免聚焦自动滚动误关。
- 悬停打开依赖 `(hover: hover)` 与真实指针；窄屏触摸/≤720px 只走点击内联。同一时刻仅一个
  帮助层，点击另一个触发器会先由共享 layer 关闭前一个。
- 依赖 tooltip 只存在于插件卡片的 `.plugin-deps`；无 JS 时没有 `.help-tip` DOM 升级，
  `.settings-help[data-tip]` 仍由 CSS `::after` 提供基础提示（不参与层级栈）。
- 空 note 的条目完全不输出 `.field-help__note` 节点；测试按 `默认/建议` 必有、note 可有可无
  校验。
