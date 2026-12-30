# A6a 工作日志：settings-session.ts 按职责拆分

- 任务：task-16（架构 A6a，与其它架构步并行）
- 仓库：`/Users/hpy/dev/PROJECTS/vibes/md-preview`
- 范围：只改 `web/src/islands/settings*.ts`（含 6 个新建同目录 settings 子模块）+ 本日志；不改测试、文档、契约、Rust；未做 git 提交。
- 基线：`settings-session.ts` 975 行（HEAD `9e7581f4`），`settings-controller.ts` 555 行，`settings.ts` 16 行；`npm --prefix web run typecheck` 改前通过。

## 1. 模块拆分图

```
settings.ts (mountSettings: 初始化 help 提示 + 按表单选择控制器, 显式传入 document)
└─ SettingsController (settings-controller.ts, 554 行)
   │   表单事件 wiring / submit 与 busy row / 路径选择器 / 生命周期 / 保存成功后的基线刷新
   └─ GlobalSettingsController (global-settings-controller.ts, 11 行)
        │   仅覆盖 confirmDescription 的全局确认文案
        └─ SettingsSession (settings-session.ts, 426 行)
             │   会话状态（form/confirm*/baseline/rootsEditor/initialFields/saving/sessionMs…）
             │   确认弹窗开关、handleServerError 编排、validateAll/confirmChanges 入口、lock 入口
             ├─ settings-dom.ts (59 行)           显式根节点 DOM 解析（#settings-page 等 13 个元素）
             ├─ settings-fields.ts (266 行)        字段发现/状态快照/显示文案/变更与摘要/根项合并
             │    ├─ settings-size.ts (129 行)     尺寸字段标签、数值+单位组合、显示格式化、校验
             │    └─ settings-roots.ts (已有)      根列表编辑器（isRootRowFieldName / RootsEditor）
             ├─ settings-validation.ts (296 行)    字段/根行/端口冲突校验、错误定位、TLS 清空状态
             │    ├─ settings-fields.ts
             │    ├─ settings-size.ts
             │    └─ settings-roots.ts
             ├─ settings-confirm.ts (147 行)       确认弹窗变更渲染/内联错误/定位按钮
             │    ├─ settings-fields.ts (fieldLabel)
             │    ├─ settings-dom.ts (byId)
             │    └─ settings-errors.ts (已有)     clearConfirmErrors / 多错误列表 / 行内错误
             ├─ settings-session-lock.ts (40 行)   会话 lock 的 sendBeacon/fetch 传输
             └─ settings-errors.ts (已有)          focusFieldTarget / renderConfirmErrors / setInlineFieldError
```

依赖方向：`settings-dom` / `settings-session-lock` 无依赖；`settings-size` 无依赖；`settings-fields → settings-size + settings-roots`；`settings-validation → settings-fields + settings-size + settings-roots`；`settings-confirm → settings-fields + settings-dom + settings-errors`；`settings-session → 以上全部 + settings-errors + settings-roots`；`settings-controller → settings-session + settings-transport + settings-errors + copy-feedback + utils`。**无循环依赖**（`settings-transport` 仍只从 `settings-session` 导入 3 个类型，保持原状）。

## 2. 职责迁移清单

| 原 `settings-session.ts` 内容（原行号） | 新归属 | 说明 |
|---|---|---|
| `SIZE_FIELD_LABELS/NAMES`、`ZERO_ALLOWED_SIZE_FIELDS`（19-31）、`formatSizeDisplay`（260-270）、`sizeFieldElements`（419-432）、`combineSizeValue`（434-440）、`syncSizeInputs`（442-447）、`validateSizeField`（457-488）、`sizeBaseName`（572-581）、`sizeInputFor`（583-586） | `settings-size.ts` | 纯函数，参数显式传入 `form` |
| `POSITIVE_INTEGER_FIELDS`（32-37）、`validateFieldElement`（490-570）、`validationElements`（588-612）、`revealField`（614-623）、`syncTlsClearState`（696-720）、`fieldElementForName`（722-739）、`revealFieldGroup`（741-748）、`applyServerFieldError`（750-764）、`validateAll` 主流程（632-694） | `settings-validation.ts` | `validateAll` 改为 `runSettingsValidation(ctx)` 返回 `{message, target}`；`lastInvalidTarget` 仍由会话保存 |
| `FieldState`/`FieldEdit`/`FinalChange`/`SettingsFieldElement` 类型、`ignoredFieldNames`（172-179）、`editableFields`（186-212）、`fieldState`（214-232）、`isPickerInput`（234-239）、`statesEqual`（241-249）、`isTlsPickerIgnored`（251-258）、`fieldDisplay`（272-297）、`fieldLabel`（299-320）、`collectFieldEdits`（322-338）、`fieldSection`（340-348）、`collectFinalChanges`（350-392）、`updateSummaryFlags`（394-413）、`extraSummaryEdits` 的根项计数（415-417） | `settings-fields.ts` | 类型改为模块导出；`updateSummaryFlags` 通过 `extraEdits` 回调继续走 `this.extraSummaryEdits` |
| `setGotoButton`（766-779）、`showConfirmError`（781-792）、`showPageError`（794-807）、`clearPageError`（809-814）、`appendDisplayValue`（861-878）、`renderConfirmChanges`（880-923）、默认 `confirmDescription` 文案（925-929 先保留在会话以便子类覆盖） | `settings-confirm.ts` | 渲染/视图函数；会话方法保留同名薄委托；`renderConfirmChanges` 仍调用 `this.confirmDescription(changes)` |
| `lockUrl` 与 `lock` 内的 sendBeacon/fetch 逻辑（116-137） | `settings-session-lock.ts` | `lockSettingsSession({isSuppressed, markLocked}, lockUrl)`；`SETTINGS_LOCK_URL` 常量保持原字符串；会话 `lock` 箭头仍为 protected 属性 |
| `page`、`getElementById` 字段初始化器（115-184 中全部 DOM 查询） | `settings-dom.ts` | `resolveSettingsDom(root)` 一次解析；`SettingsSession` 构造器接收 `root: ParentNode = document` 并赋值到原有 protected 字段 |
| `showSessionEnded`（60-79） | 留在 `settings-session.ts` | 增加可选 `root: ParentNode = document` 参数（默认行为不变），避免改动外部 import |
| `showConfirmError` 清错、`handleServerError` 堆叠逻辑、`openConfirmDialog`/`closeConfirmDialog`/`confirmChanges`/`firstInvalidField`/`renderConfirmChanges` 调用、`confirmDescription` 默认文案 | 留在 `settings-session.ts` | 会话状态与流程编排；`GlobalSettingsController` 的 `confirmDescription` 覆盖继续生效 |

### 死 import 清理

`settings-session.ts` 原导入中以下 4 项全文件未使用，已删除：

- `copyWithFeedback`（`../copy-feedback`）
- `showToast`（`../utils`）
- `enableHelpTips`（`../help-tip`）——任务点名；实际初始化在 `settings.ts:9`，未动
- `mountSettingsHelp`（`./settings-help`）——任务点名；实际初始化在 `settings.ts:10`，未动

另发现并删除 `settings-controller.ts` 中未使用的类型导入 `SaveErrorPayload`（改前仅出现在 import 行；controller 仍保留 `SaveOutcome`/`SaveSuccessOutcome`/`showSessionEnded` 导入及 `copyWithFeedback`/`showToast` 使用）。

### DOM 显式化

- `SettingsSession` 构造器新增 `constructor(root: ParentNode = document)`；`resolveSettingsDom(root)` 统一解析原字段初始化器里的 13 个元素（`#settings-page`、`form.settings-form`、`#settings-confirm-*`、`#settings-unit-baseline`、`details.settings-group` 等），在构造器内赋值给原有 protected 字段（`form`、`confirmDialog`、`confirmDialogForm`、`baselineInput`、`confirmCancel`、`confirmConfirm`、`confirmError`、`confirmGoto`、`sessionMs`）。
- `settings.ts` 的 `mountSettings` 显式传入 `document`：`new GlobalSettingsController(document)` / `new SettingsController(document)`；`showPageError`/`clearPageError` 使用同一 `dom.root`。
- 选择器、元素 ID、`input[name=…]`/`data-*` 读取方式与原文件完全一致（见下节自动核对）；`SettingsController`/`GlobalSettingsController` 的构造方式与 `mount()` 入口不变。

## 3. 行数对比

| 文件 | 改前 | 改后 | 变化 |
|---|---:|---:|---:|
| `settings-session.ts` | 975 | **426** | **-549（-56.3%）** |
| `settings-dom.ts` | — | 59 | 新建 |
| `settings-session-lock.ts` | — | 40 | 新建 |
| `settings-size.ts` | — | 129 | 新建 |
| `settings-fields.ts` | — | 266 | 新建 |
| `settings-validation.ts` | — | 296 | 新建 |
| `settings-confirm.ts` | — | 147 | 新建 |
| `settings-controller.ts` | 555 | 554 | -1（删死 import） |
| `settings.ts` | 16 | 16 | 行数不变（传 `document`） |
| 其余设置模块（errors/help/roots/transport/global） | 1119 | 1119 | 未改 |
| 合计（改前 8 / 改后 14 个设置文件） | 2665 | 3052 | +387（+14.5%） |

- 目标"`settings-session.ts` ≤500 行、尽量小"：达成（426 行）。
- 新模块最大 296 行，均远低于 1000 行生产文件上限；新函数均低于 150 行（`node tests/check-code-standards.mjs` 未报告本批任何文件/函数——仅有一个无关的并行改动 `tests/integration/plugins/format.mjs` 1522 行，见第 5 节）。
- 总量增加的 387 行来自模块头注释、跨模块类型/参数与薄委托方法，未复制业务规则。

## 4. 行为保持核对

### 4.1 自动核对（改前 HEAD `settings-session.ts` vs 改后 7 个模块合集）

- **字符串字面量**：旧 261 项 → 新 288 项；旧有而新文件缺失的仅 4 个死 import 路径与 1 个模板串 `定位到「${this.fieldLabel(target)}」`（新写为 `定位到「${fieldLabel(target)}」`，运行时输出相同）；新增项均为 import 路径、新模块/新 API 名、注释性字符串。**所有用户可见文案、class、`data-*`、选择器相关字符串计数一致**。
- **正则字面量**：旧 12 项 = 新 12 项，逐项一致（含 `/^(\d+)([KkMmGg])?$/`、端口/路径/根名相关的全部正则、`/[\\/]/` 等）。
- **元素 ID**：旧 12 个不同 ID（`settings-inline-error`×3 以及 `settings-page`/`settings-confirm-*`/`settings-unit-baseline`）在新模块中计数完全一致。
- **字面 DOM 选择器**：`.settings-standalone-main`、`.field-help-trigger`、`[data-roots-editor]` 计数一致；模板选择器（`input[name="${name}_value"]`、`select[name="${name}_unit"]`、`input[name="${name}"]`、`input[name="tls_clear"]`、`input[name="port"]`、`input[name="settings_port"]`、`.path-picker*`、`details.settings-group` 等）由字面量核对覆盖，全部保留。
- **类成员 API**：旧 `SettingsSession` 的 22 个 protected 成员全部保留（新增 `dom`）；旧公开方法全部保留（只新增 `constructor`）；旧类成员中仅 `confirmChangesList`/`confirmDesc`/`confirmErrorArea`/`ignoredFieldNames`/`lockUrl`/`page` 这些 private 字段不再出现在会话类中（分别进入 `dom` 或模块常量/状态），无外部访问者（全仓 grep + typecheck 验证）。
- **控制器访问面**：`settings-controller.ts` 中所有 `this.*`（除其自身方法/字段）均可由新 `SettingsSession` 满足，`tsc --noEmit` 通过；`settings-transport.ts`、`global-settings-controller.ts` 的导入路径与符号未变。
- **导出面**：`SettingsSession`、`showSessionEnded`、`SaveErrorPayload`、`SaveOutcome`、`SaveSuccessOutcome`、`FinalChange`、`SettingsFieldElement` 仍从 `settings-session.ts` 导出；`FinalChange`/`SettingsFieldElement` 由 `settings-fields.ts` 定义并 re-export。

### 4.2 语义核对要点

- `validateAll(showErrors)`：先 `rootsEditor.validateGroup(showErrors)`，再按 `validationElements()` 顺序校验并 `setFieldError`，根组错误按文档顺序竞争首个错误，随后做 `port === settings_port` 冲突检查；失败时记录 `lastInvalidTarget`、`revealField`、`focus()`，返回首条消息（无消息时回退「请检查表单填写」）。`showErrors=false` 时不写错误/不滚动聚焦，但仍返回首条错误与 target，与原实现一致。
- `handleServerError`：多错误分支、确认弹窗打开/关闭分支、`confirmFieldTarget` 清空、`renderConfirmErrors` 的 `onLocate`（清错→关弹窗→展开分组→聚焦）、`first ?? confirmConfirm` 聚焦、单错误分支、页面错误分支，均逐行保留。
- 确认弹窗：`openConfirmDialog` 的按钮文案（restart→「确认保存并重启」）、`aria`/`showModal` 回退、`closeConfirmDialog` 的 `saving` 守卫、`confirmChanges` 的校验失败（弹窗内显示错误并聚焦确认按钮）均未变。
- 变更差异：`renderConfirmChanges` 的 `description` 由会话先调用 `this.confirmDescription(changes)` 再传入模块；该函数为纯文案函数（含 `GlobalSettingsController` 覆盖），无副作用，渲染时机与结果一致。
- lock：`pagehide` 时若 `keepUnlocked || skipLockOnUnload` 则不发；否则先把 `keepUnlocked` 置 true，再 `sendBeacon`（返回 false 或不存在时改用 keepalive fetch），异常也走 fetch 备用；字符串 URL 与请求参数不变。
- DOM 注入：默认 `root = document`，`settings.ts` 显式传 `document`；`byId` 用 `root.querySelector('#id')`，在 document 上与 `getElementById` 等价；若 `#settings-page` 缺失，与原先一样在构造时抛出（`page.querySelector`），不改变失败时机/类型。

## 5. 验证结果

| 检查 | 命令 | 结果 |
|---|---|---|
| Web typecheck | `npm --prefix web run typecheck` | **通过**（`tsc --noEmit` 无输出/无错误；改前基线亦通过） |
| Web 构建 | `npm --prefix web run build:web` | **通过**：`dist/app.js 288.9kb`、`dist/app.css 228.8kb`、`dist/tablelayout.js 3.7kb`、`dist/formatworker-core.js 3.0mb`、`dist/formatworker-java.js 262.4kb`（esbuild 正常完成，无告警级错误） |
| 跨层源码契约（附加、只读快检） | `node tests/check-source-contracts.mjs` | **通过**：`source contracts OK (468 checks)`；该脚本不引用 `settings-session/controller/transport/dom/fields/size/validation/confirm/lock` 任一文件 |
| JS 基线（附加） | `node tests/check-js-baseline.mjs` | **通过**：`js baseline: ok (target chrome111, API baseline 111+)` |
| 代码规模（附加） | `node tests/check-code-standards.mjs` | 本批任何文件/函数**无超限**；唯一问题是无关的并行改动 `tests/integration/plugins/format.mjs`（1522 行 > 1500；`git show HEAD` 为 1489 行，工作树被其他工作流修改），不在本任务范围/未触碰 |
| 全量/集成 | — | **按任务要求未运行**（Lead 重建二进制后统一验 `run-all`/设置相关集成） |

未运行 `cargo build`/`tests/run-all.sh`/浏览器集成；未改测试/文档/契约/二进制。

## 6. 需要 Lead 同步的文档/契约/台账项

1. **`docs/architecture.md:43`（设置页段）**：现文写「`settings-controller.ts`/`global-settings-controller.ts`/`settings-session.ts` 处理表单校验、确认弹窗、原地保存、Toast、会话 lock/ping 与重启」。建议改为：`settings-session.ts` 保留会话状态与保存/确认编排；字段状态与变更→`settings-fields.ts`，尺寸字段→`settings-size.ts`，校验→`settings-validation.ts`，确认弹窗渲染→`settings-confirm.ts`，会话 lock→`settings-session-lock.ts`，DOM 解析→`settings-dom.ts`；`settings-controller.ts` 负责 wiring/保存/路径选择器/生命周期，`settings-transport.ts` 仍负责 JSON/NDJSON 保存传输。
2. **功能规范的实现入口**（不改行为，只补模块列表/职责说明）：
   - `docs/features/settings/page/SET-04.md:66-67`（原列 `settings-session.ts`/`settings-controller.ts`）
   - `docs/features/settings/page/SET-07.md:87-88`（同上）
   - `docs/features/settings/page/SET-08.md:91-92`（同上）
   - `docs/features/settings/page/SET-11.md:152-153`（同上，另涉及 `settings-roots.ts`）
   - `docs/features/settings/page/SET-06.md:112`（原列 `settings-errors.ts`、`settings-transport.ts`、`settings-controller.ts`，可补 `settings-confirm.ts`/`settings-validation.ts` 等）
   - 这些链接仍指向存在的 `settings-session.ts`/`settings-controller.ts`，文档链接本身不会断；新增 6 文件未被规范列出属于覆盖说明缺口。
3. **代码规模台账/基线**：新增 6 个生产文件（`web/src/islands/settings-{dom,session-lock,size,fields,validation,confirm}.ts`），生产文件数 +6；`settings-session.ts` 由 975→426，整体设置模块行数 2665→3052。`AGENTS.md`/`CHANGELOG`/测试报告中的「生产 157 文件 / 268 测试文件 / …」等计数与代码地图（`web/src/islands/settings*.ts` 为通配，无需改）应在交付/全量后按 `check-code-standards`/`run-all` 实际输出重算并更新；`tests/code-size-baseline.json` 无需变更（本批无超限项）。
4. **`tests/check-source-contracts.mjs`**：不用改（已确认无设置 TS 模块引用；本次未改任何用户文案/契约字符串，468 项通过）。若后续 A7 瘦身，可考虑将 `settings-roots.ts` 中镜像 `roots.rs` 的根名校验/文案一并纳入共享 manifest（属 A4/A7，不在本步）。
5. **测试报告/证据**：新增 `docs/testing/reports/<日期>-arch-a6-session.md`（或并入 Wave 报告）记录本步范围、命令结果与设置功能点映射；本任务按约定不写文档，留待 Lead 统一。
6. **待提交流程**：6 个新文件目前为 untracked（`web/src/islands/settings-*.ts`），提交时需一并 `git add`；`web/dist/` 已由 `.gitignore` 忽略。

## 7. 残留风险与已知边界

1. **未做浏览器/集成验证**（按任务要求）。虽然 typecheck、build、字符串/正则/ID/选择器/成员 API 静态等价核对全部通过，但设置页交互（确认弹窗、TLS/根列表联动、格式化器多错误列表、保存/重启/会话 lock、路径选择器）最终仍依赖 Lead 重建二进制后的集成场景（建议至少覆盖 SET-04/05/06/07/08/10/11、PLG-04/PLG-10、RUN-07/08/09、UI-11 与设置相关浏览器用例）。
2. **DOM 注入根的语义**：`root` 默认 `document`，生产路径 `settings.ts` 显式传 `document`。未来若传入非 document 的窄根，必须包含 `#settings-page` 及其内的确认弹窗/基线元素（当前服务端模板均位于 `#settings-page` 内）；`showSessionEnded` 的默认仍查 `document` 的 `.settings-standalone-main`（调用方未改）。
3. **薄委托与子类覆盖**：`settings-confirm.ts` 的 `setGotoButton` 内部直接引用模块 `fieldLabel`；`settings-validation.ts` 的 `validateFieldElement` 直接调用模块 `validateSizeField`。现有子类（`SettingsController`/`GlobalSettingsController`）均未覆盖这些方法，故行为不变；若未来出现覆盖，需要把对应调用改为回传回调（`confirmDescription` 已通过会话回调保留动态派发）。
4. **`renderConfirmChanges` 的文案计算时机**：现在先计算 `confirmDescription` 再交给模块；原实现仅在 `confirmChangesList` 存在时计算。该函数为纯字符串函数，无副作用，不影响 DOM/文案；已记录为可接受差异。
5. **lock 抽象**：`lockSettingsSession` 接收 `{isSuppressed, markLocked}` 控制器对象；语义与原 `lock` 相同（先检查、置 `keepUnlocked`、再发 beacon/fetch）。若后续要跨页面复用会话锁，建议在 `settings-session-lock.ts` 继续扩展，而不是把状态放回会话。
6. **并行工作树**：`tests/integration/plugins/format.mjs` 的 1522 行超限与 `tests/check-source-contracts.mjs` 的 468 项通过均来自当前工作树其它工作流；本任务未触碰。行号/计数以本日志记录的当前工作树为准。
7. **未拆分项（有意保留）**：`settings-controller.ts` 仍 554 行，包含表单 wiring、保存 flow、路径选择器与生命周期；`settings-help.ts` 376 行、`settings-roots.ts` 422 行、`settings-errors.ts` 143 行、`settings-transport.ts` 167 行未动。它们与本次拆分边界清晰；若后续继续压缩 controller，可把路径选择器/保存 busy 状态独立成模块（本任务不扩展范围）。

## 8. 改动文件清单

修改：
- `web/src/islands/settings-session.ts`（975 → 426）
- `web/src/islands/settings.ts`（显式传 `document`）
- `web/src/islands/settings-controller.ts`（删除未用 `SaveErrorPayload` 导入；-1 行）

新建：
- `web/src/islands/settings-dom.ts`
- `web/src/islands/settings-session-lock.ts`
- `web/src/islands/settings-size.ts`
- `web/src/islands/settings-fields.ts`
- `web/src/islands/settings-validation.ts`
- `web/src/islands/settings-confirm.ts`

未改：`settings-errors.ts`、`settings-help.ts`、`settings-roots.ts`、`settings-transport.ts`、`global-settings-controller.ts`，以及全部测试/文档/契约/Rust 文件。
