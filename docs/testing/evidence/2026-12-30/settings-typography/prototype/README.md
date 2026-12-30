# 原型：设置页字体层级重设计（2026-12-30，实现前原型，用户已选方案 B 并实现）

> 这是**实现前原型**：截图由旧设置页通过临时 DOM/CSS 注入模拟（`option-a-overrides.css` / `option-b-overrides.css`）。用户已选定**方案 B（卡片/分组标题 18px）**并实现，实现后截图与 DOM 字号审计见 [`../implementation/`](../implementation/)。
> 旧版截图对照：[`../../settings-offline-lifecycle/implementation/03-stopped-runtime-card.png`](../../settings-offline-lifecycle/implementation/03-stopped-runtime-card.png)（顶部卡片）、[`02-form-service.png`](../../settings-offline-lifecycle/implementation/02-running-actions.png)（旧运行态按钮）。

## 现状问题

1. 顶部「实例信息」「运行状态」两张卡：标题 14px、行标签/路径 11px，比下方表单（标签/输入 14px、分组标题 16px）小一档，信息显得又小又挤。
2. 全页同时存在 11 / 12 / 13 / 14 / 16 / 22 / 24 七种字号，其中 11/12/13/14 相邻只差 1–2px，视觉上「看起来差不多」，层次不清。
3. 14px 同时承担字段标签、输入、帮助正文、卡片值等多种角色，缺少主次。

## 新方案公共部分

- 去掉所有 11px 正文与 13px 比例字号，最小正文 12px；13px 只保留给等宽代码（路径、单元名、插件 ID）。
- 顶部两张卡片标题与 6 个折叠组标题统一为同一级（600 字重），不再「卡片 14、分组 16」。
- 卡片行标签 11 → 14px（次要色、500），行值 14px；路径、单元名、插件 ID 等代码 11 → 13px 等宽。
- 表单字段标签 14px（500）、输入/单选/按钮 14px；字段帮助标题、正文、事实值统一 14px；分组说明、帮助触发「?」、帮助事实标签/备注、字段错误、根列表列头、卡片徽章/脚注、插件状态为 12px。
- 页面标题 24px 不变；确认弹窗标题 22px 不变（只在保存确认弹窗出现）。
- 布局微调：卡片行标签列宽 96 → 120px（否则「插件与格式化器」在 14px 下会折行）；行高 34 → 38px；卡片标题行高 24/26px。
- 不改文案、不改结构、不改交互与校验。

## 两套选项（差异只在卡片/分组标题字号）

| | 方案 A（保守，贴合现有类型 token） | 方案 B（推荐，层次更强） |
|---|---|---|
| 字号集合 | 24 / 22(弹窗) / **16** / 14 / 13(等宽) / 12 | 24 / 22(弹窗) / **18** / 14 / 13(等宽) / 12 |
| 卡片/分组标题 | 16px / 600（沿用 `title-medium`） | 18px / 600（自定义字号，脱离 16px token） |
| 体感 | 与现有 Material 3 类型阶梯一致，变化克制 | 分组标题与正文（14px）差 4px，「差不多」的感觉消失得更彻底 |

## 截图

方案 A：

| 截图 | 内容 |
|---|---|
| [`01-top-cards.png`](01-top-cards.png) | 顶部两张卡：标题 16/600、行标签 14、路径 13 等宽、根目录行与复制按钮 |
| [`02-form-service.png`](02-form-service.png) | 「服务」表单：分组标题 16/600、字段标签/输入 14、说明 12、根列表列头 12 |
| [`03-help-popover.png`](03-help-popover.png) | 字段帮助弹层：标题/正文/事实值 14、事实标签/备注 12 |

方案 B：

| 截图 | 内容 |
|---|---|
| [`option-b-01-top-cards.png`](option-b-01-top-cards.png) | 顶部两张卡（标题 18/600） |
| [`option-b-02-form-service.png`](option-b-02-form-service.png) | 「服务」表单（分组标题 18/600） |

## 确认结果

- 用户选定 **方案 B**：卡片/分组标题 18px/600；卡片行标签 14px；确认弹窗标题保持 22px。
- 已实现并验收，见 [`../implementation/`](../implementation/) 与 [`../../../../reports/2026-12-30-settings-typography.md`](../../../../reports/2026-12-30-settings-typography.md)。

确认后实现范围为 `web/src/styles/settings.css`、`settings-help.css`、`loading.css`（fmt 卡插件 ID 字号）与必要的基线/证据同步；不改文案/结构/交互。
