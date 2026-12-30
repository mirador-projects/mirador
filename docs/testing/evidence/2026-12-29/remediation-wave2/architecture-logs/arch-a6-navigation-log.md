# A6c 工作日志：导航拦截/加载场景判定单一化

- 任务：task-18（架构 A6c；A6a/A6b 已完成）
- 仓库：`/Users/hpy/dev/PROJECTS/vibes/md-preview`
- 范围：`web/src/shell/app-shell.ts`、`web/src/ui/loading.ts`、`web/src/ui/loading-scenes.ts`、新增 `web/src/ui/navigation-intent.ts` + 本日志。未改测试、文档、契约、`ui/layers.ts`、`settings-*`、`island-events.ts`；未做 git 提交。
- 说明：工作树中 `app-shell.ts` 已含 A6b 未提交改动（route-change 常量/类型），本步在其上继续；`title-tooltip.ts` 等 A6b 文件本步未触碰。
- 基线：A6c 改前（A6b 之后）`app-shell.ts` 629 行、`loading.ts` 444 行、`loading-scenes.ts` 137 行；`npm --prefix web run typecheck` 与 `build:web` 通过；`tests/check-source-contracts.mjs` 471 项通过（Lead 已更新 A6b 契约）。

## 1. 改动文件与行数

| 文件 | 改前→改后 | 说明 |
|---|---:|---|
| `web/src/ui/navigation-intent.ts` | 0→**198**（新建） | 共享导航意图分类：锚点/表单的接管/排除、目标、加载场景与显式文案归一化 |
| `web/src/shell/app-shell.ts` | 629→**563**（-66） | 删除 `parseScene`/`sceneMessage`/`shouldHandleLink` 及内联表单规则；路由/提交改用共享 intent、共享文案与 `NAVIGATION_DELAY` |
| `web/src/ui/loading.ts` | 444→**403**（-41） | legacy 点击/提交规则改用共享 intent；`navigationMessage` → 导出的 `loadingSceneMessage`；`NAVIGATION_DELAY` 导出供 app-shell 复用；删除 `samePageTarget` |
| `web/src/ui/loading-scenes.ts` | 137→**142**（+5） | 新增 `resolveLoadingScene()`（基于 `isLoadingScene`），统一 `parseScene` 语义 |

A6c 净变化：四个文件合计 1210→1306 行（+96；新增共享模块的注释/类型与模式参数）；`app-shell` + `loading` 共删 107 行重复规则。
（`git diff --stat` 中 `app-shell.ts` 的 146 行变化同时包含 A6b 未提交改动；A6c 净减 66 行。）

## 2. 共享模块 `web/src/ui/navigation-intent.ts`

放在 `ui/`（而非 `shell/`）以保持现有方向：`shell → ui`，`ui/loading → ui/navigation-intent`；`navigation-intent` 只依赖 `ui/loading-scenes`，无循环依赖。

```ts
export type NavigationIntentMode = "router" | "overlay";
export interface NavigationIntent { url: URL; scene: LoadingScene; message?: string; }
export interface FormNavigationIntent extends NavigationIntent { method: "get" | "post"; }
export function resolveAnchorIntent(anchor, event, mode): NavigationIntent | null;
export function resolveFormIntent(form, submitter): FormNavigationIntent | null;
```

内部组成：
- `isPrimaryClick(event)`：`!event.defaultPrevented && event.button === 0 && !meta/ctrl/shift/alt`——原两处各写一份的修饰键/非左键规则。
- `allowsTarget(target)`：空值或 `_self`/`_top`/`_parent` 允许；`target`（锚点）与 `formtarget || target`（表单）共用。
- `resolveAnchorUrl(rawHref, mode)`：解析、同源、协议 http(s)、同页/纯 hash（`pathname + search` 相同）为两模式共有；差异由模式参数保留（见第 3 节）。
- `resolveAnchorHint(anchor, mode)`：`data-loading` / `data-loading-scene` 的 opt-in 与显式文案归一化（两模式对 `off`/`none`/空白/大小写等既有语义分别保留）。
- `resolveAnchorIntent`：按原顺序判定 primary click → 锚点排除（`download`/`data-no-loading`/`data-zip`）→ target → URL → hint；返回 `{url, scene, message}`。
- `resolveFormIntent`：`data-no-loading`（form/submitter）→ `data-loading="off|none"` → scene/显式文案 opt-in → `formtarget || target` → `formmethod || method`（仅 get/post）→ `formaction || action || location.href` → 同源校验；返回 `{url, scene, message, method}`。表单两种模式规则原本完全一致，因此不需要模式参数，文档中已注明。

## 3. 有意差异的保留（未悄悄改变拦截范围）

| 规则 | `router`（app-shell 点击拦截） | `overlay`（legacy loading 反馈） |
|---|---|---|
| 是否要求 `data-loading`/`data-loading-scene` | **不要求**：所有通过排除规则的同源 `<a>` 都由客户端路由接管（未标记用 generic + 默认文案） | **要求**：只有显式标记（已知 scene 或非空 `data-loading`）才安排遮罩；未标记链接不拦截、不显示 |
| `/_assets/` 路径 | 排除 | 不排除（原逻辑无此分支） |
| 内部 query `__mirador`/`download`/`prepare`/`token` | 排除 | 仅排除 `download`（原逻辑无其余三项） |
| 表达式 `data-loading="off"|"none"` | 仍拦截；文案不覆盖（回退场景文案） | 直接不显示遮罩（返回 null） |
| `data-loading=" off "`（带空白） | trim 后视为 off → 文案回退场景文案 | 原样比较不算 off；显式文案 trim 为 `"off"`（保留原语义） |
| `data-zip` | 排除 | 排除 |
| `target` 非 `_self`/`_top`/`_parent` | 排除 | 排除 |
| 修饰键/非左键/`defaultPrevented` | 排除 | 排除 |
| 外部 origin、非 http(s) 协议、同页/纯 hash | 排除 | 排除（原 legacy 同样有协议检查） |
| 表单 opt-in/目标/方法/同源规则 | 相同 | 相同 |
| 接管后的动作 | `event.preventDefault()` + `loadRoute`（GET 表单把字段写入 `url.search`；POST 用 `FormData` 生成 urlencoded body） | **不调用** `preventDefault`；仅 `scheduleNavigation` 在 180ms 后显示遮罩，浏览器自行导航 |

上表中 `off/none`、空白、内部 query、`_assets` 与"是否要求 opt-in"等差异均由 `mode`/各自调用路径保留，未合并成单一行为。`router` 原有的 `url.href === location.href` 检查在逻辑上被 `pathname + search` 同页检查覆盖（`href` 相等 ⇒ pathname/search 相等；反向 hash 差异也已被同页检查排除），因此共享实现只保留同页检查，无行为变化。

## 4. 文案与场景统一

- **场景解析**：删除 `app-shell.ts` 的 `parseScene`；新增 `loading-scenes.ts:140-142` 的 `resolveLoadingScene(value)`（`isLoadingScene(value) ? value : 'generic'`，与旧 `parseScene` 完全等价）。app-shell 的 `bootShell`（`window.__miradorShell.navigate` 与首访 `data-route-scene`）改用 `resolveLoadingScene`（`app-shell.ts:554,561`）；`loading-scenes.ts` 仍是 `LoadingScene` 类型/清单/`isLoadingScene` 的唯一定义。
- **文案**：删除 `app-shell.ts` 的 `sceneMessage` 重复 switch；`loading.ts:318` 的 `navigationMessage` 改名为导出的 `loadingSceneMessage`，函数体与 4 条文案（`正在打开压缩包…`/`正在格式化…`/`正在导出…`/`正在加载…`）逐字不变。两个调用方统一使用它：
  - app-shell `loadRoute`：`options.message || loadingSceneMessage(scene)`（`app-shell.ts:420`），替代原来的 `sceneMessage(scene)`；
  - legacy loading：`intent.message || loadingSceneMessage(intent.scene)`（`loading.ts:365,379`），替代原来的 `explicit || navigationMessage(resolvedScene)`。
  - 选择在 `loading.ts` 保留文案函数（而非移入 `navigation-intent.ts`）的原因：现有 `tests/check-source-contracts.mjs` UI-07 组和 Rust `tests/unit/ui/interaction/ui_11_copy.rs:425-431`（`include_str!("web/src/ui/loading.ts")`）都以 `loading.ts` 为文案锚点；保留在原地可让它们零改动继续通过，同时文案实现唯一。若后续 A7 要移除这两处源码字面量锁，可再把函数移到 `navigation-intent.ts`/`loading-scenes.ts` 并同步更新。
- **延迟/超时常量**：`NAVIGATION_DELAY` 由 `loading.ts:28` 导出（值仍 180），app-shell `loadRoute` 的 `delay: 180` 改为 `delay: NAVIGATION_DELAY`（`app-shell.ts:421`）；`NAVIGATION_TIMEOUT = 15000` 本就共用。契约脚本对 `'const NAVIGATION_DELAY = 180;'` 的子串检查仍命中 `export const NAVIGATION_DELAY = 180;`。

## 5. 行为等价性核对

### 5.1 规则矩阵自动比对（纯函数，无浏览器）

用 esbuild 将 `navigation-intent.ts` 打包到临时文件后，在 Node 中把共享函数与"改前规则逐行复刻"的参考实现对比（临时脚本 `/tmp/a6c-matrix.mjs`，不写仓库；`location` 设为 `http://example.com/current/page?x=1`）：

- **锚点**：23 个 href（同页/相对/绝对/query 标记/download/prepare/token/`_assets`/`#hash`/外部/`mailto:`/`javascript:`/`data:`/`blob:`/`file:`/协议相对/中文/带 fragment）× 24 组属性（scene 各值/未知；`data-loading` 各值含 off/none/空白/自定义/组合；download/data-no-loading/data-zip/target 各值）× 7 种事件（正常、meta/ctrl/shift/alt、非左键、`defaultPrevented`）= **3864 个用例 × 2 模式（router + overlay）**，与旧规则输出逐项一致，**0 差异**。
- **表单**：6 个 action（相对/带 query/外部/`javascript:`/中文/协议相对）× 18 组 form 属性（scene/文案/off/none/空白/未知/no-loading/target/method/post/get/dialog/组合）× 14 种 submitter（无、各文案、scene、no-loading、formtarget、formmethod、formaction、组合）= **1512 个用例**，**0 差异**。
- 说明：参考实现直接按改前 `app-shell.ts` 与 `loading.ts` 的条件逐句转写；矩阵覆盖分支组合，不替代真实浏览器集成。

### 5.2 其他静态核对

- 文案字符串 4 条逐字未变；`loadingSceneMessage` 与原 `navigationMessage`/`sceneMessage` 的 case 与默认值完全相同（见第 4 节）。
- `loading.ts` 的 `installNavigationLoading` 仍不调用 `preventDefault`；app-shell 仍在通过全部校验后调用 `preventDefault` 并走 `loadRoute`，两者动作边界未变。
- DOM 选择器/属性名（`a[href]`、`data-loading`、`data-loading-scene`、`data-no-loading`、`data-zip`、`target`、`formtarget`、`formmethod`、`formaction`、`data-loading-scene` 等）与 `data-*` 读取方式逐项保留。
- 无行为相关的隐藏状态：intent 函数纯读 DOM/URL/事件，不修改事件或 DOM；所有 `event.defaultPrevented`/修饰键检查保留，调用方只在 intent 返回后执行原动作。
- 新增 `resolveLoadingScene` 被 typecheck/build 接受；UI-07 集成对 `loading-scenes.ts` 的 Node 直接导入（`LOADING_SCENES`/`isLoadingScene`/`loadingSceneSvg`）不受影响（已实测 Node 直接 import `loading-scenes.ts` 返回 `resolveLoadingScene('preview') === 'preview'`、`resolveLoadingScene('bad') === 'generic'`）。
- 无循环依赖：`shell/app-shell → ui/loading → ui/navigation-intent → ui/loading-scenes`、`shell/app-shell → ui/loading-scenes`、`shell/app-shell → ui/navigation-intent`；`ui/navigation-intent` 不 import `shell`。

## 6. 验证结果

| 检查 | 命令 | 结果 |
|---|---|---|
| Web typecheck | `npm --prefix web run typecheck` | **通过**（`tsc --noEmit` 无错误） |
| Web 构建 | `npm --prefix web run build:web` | **通过**：`dist/app.js 287.7kb`、`dist/app.css 228.8kb`、`dist/tablelayout.js 3.7kb`、`dist/formatworker-core.js 3.0mb`、`dist/formatworker-java.js 262.4kb` |
| 跨层源码契约 | `node tests/check-source-contracts.mjs` | **471 项全部通过**（无需更新契约；Lead 已更新 A6b 契约后的当前版本；UI-07 的 loading 文案/NAVIGATION_DELAY 检查仍命中 `loading.ts`） |
| JS 基线 | `node tests/check-js-baseline.mjs` | **通过**（target chrome111，无新 API） |
| 代码规模 | `node tests/check-code-standards.mjs` | **通过**：`生产文件169个、测试文件269个、生产函数2257个；超限文件0项、超限函数0项，与基线一致`（含本步新增 `navigation-intent.ts`；`navigation-intent` 最长的 `resolveFormIntent` 远低于 150 行） |
| 空白检查 | `git diff --check -- web/src/shell/app-shell.ts web/src/ui/loading.ts web/src/ui/loading-scenes.ts` | 通过 |
| 行为矩阵 | 临时 Node 脚本（见 5.1） | 3864 锚点用例×2 模式 + 1512 表单用例，**0 差异** |
| 全量/集成 | — | **按任务要求未运行**（Lead 重建二进制后统一验） |

未运行 `run-all.sh`/浏览器集成/`cargo test`/`cargo build`；未改测试、文档、契约。

## 7. 需要 Lead 同步的契约/文档/台账项

1. **契约/测试：无需改动（重要）**。`tests/check-source-contracts.mjs` 保持 **471 项通过**；Rust `ui_11_copy.rs` 的 loading 文案 `include_str!` 仍能在 `loading.ts` 找到 4 条文案；`UI-07` 契约对 `NAVIGATION_DELAY = 180`、`NAVIGATION_TIMEOUT = 15000`、loading 文案、`loading-scenes.ts` 清单的检查均通过。没有因本次移动而需更新的契约项。
   - 可选后续（非本步必需）：若 A7 移除源码字面量锁并把 `loadingSceneMessage` 迁到 `navigation-intent.ts`/`loading-scenes.ts`，届时需同步 `tests/check-source-contracts.mjs:169-186` 与 `ui_11_copy.rs:425-431`。
2. **文档**（行为未变，仅实现/模块归属可补）：
   - `docs/architecture.md:44`：可在「`ui/loading.ts` 管理各操作与导航场景」旁补一句「`web/src/ui/navigation-intent.ts` 统一 app shell 与 legacy loading 的锚点/表单导航意图判定（模式参数保留 router/overlay 排除差异）；`loading-scenes.ts` 提供 `resolveLoadingScene`/`isLoadingScene`」。
   - `docs/features/ui/interaction/UI-07.md:48` 实现入口：建议补 `web/src/ui/navigation-intent.ts`；`:14` 的排除规则文字仍准确（可注明 router/overlay 差异由共享 `navigation-intent` 参数化保留）；`:57` 关于 `loading.ts` 私有实现不锁定的描述继续成立。
   - `docs/features/ui/interaction/UI-12.md:22`（180ms/15s/表单规则）不变，无需改。
   - `docs/features/ui/interaction/UI-11.md:54` 实现入口当前列 `ui/loading.ts`，可选补 `navigation-intent.ts`（若 UI-11 涉及导航 loading 行为）。
3. **规模台账**：新增 1 个生产文件 `web/src/ui/navigation-intent.ts`；`app-shell.ts` 629→563、`loading.ts` 444→403、`loading-scenes.ts` 137→142。`check-code-standards` 当前报告生产文件 169 / 测试文件 269 / 生产函数 2257（已含本步与其他并行改动），请按全量实际输出更新 `AGENTS.md`/`CHANGELOG`/Wave 报告；`tests/code-size-baseline.json` 无需变。
4. **Backlog/Wave 报告**：A6c 完成状态与证据由 Lead 登记；`tests/README`/`docs/testing` 如需列 A6c 报告请由 Lead 统一补（本任务不改文档）。
5. **无契约/端点/文案变更**：事件/DOM/`data-*`/HTTP 契约均未变；`ui/loading.ts` 仍是 loading 唯一实现，`ui/loading-scenes.ts` 仍是场景清单唯一来源。

## 8. 残留风险与边界

1. **未做浏览器/集成验证**（按任务要求）。规则等价已由矩阵（5376 组用例）与静态对比覆盖，但真实事件时序（document capture vs window bubble、`event.defaultPrevented` 由第三方处理器设置、真实表单 `FormData`/`requestSubmit`、bfcache/pageshow）仍应由 Lead 重建二进制后跑：`tests/integration/ui/_interaction-07.mjs`（UI-07：防闪、超时、排除、自定义文案、GET/POST 表单、formtarget、各操作场景）、`_interaction-12.mjs`（UI-12 应用壳/错误页/骨架）、`_interaction-06/09/10/11`、必要时设置页（legacy loading 路径）相关场景，以及全量 `run-all`。
2. **`loadingSceneMessage` 位置**：为避免破坏现有契约/Rust include_str! 文案断言，文案函数保留在 `loading.ts` 并导出，未放进 `navigation-intent.ts`；功能上已是单一实现、两处共用。若 Lead 更看重模块命名（意图+文案都在 navigation-intent），可按第 7.1 条后续迁移并同步两处断言。
3. **模式差异表**：见第 3 节；其中 `router` 不再单独执行 `url.href === location.href`（被同页 `pathname+search` 检查覆盖）与 `overlay` 不带 `_assets`/`__mirador`/`prepare`/`token` 排除是既有语义，已保留并注释；新增内部路由参数时需同时评估两种模式（router 列表在 `navigation-intent.ts:31-36`）。
4. **直接 Node 导入**：`navigation-intent.ts` 含相对无扩展名 import（`./loading-scenes`），若后续要在 Node 测试里**直接** `import('.../navigation-intent.ts')`（而非经浏览器 bundle）会遇到 ESM 解析问题；现有测试只直接导入无内部 import 的 `loading-scenes.ts`/`layers.ts`，不受影响。可将纯函数通过小 bundle 或把测试放在浏览器集成中。
5. **调用方对 intent 的依赖**：`app-shell` 点击/提交、legacy loading 点击/提交全部经由两个入口函数；若未来新增第三个导航入口，应复用 `resolveAnchorIntent`/`resolveFormIntent`，避免再次分叉。`loading.ts` 与 `app-shell.ts` 的调度差异（延迟定时器 vs `showLoading({delay})`）保持不变，未在本步合并。
6. **并行工作树**：`app-shell.ts` 同时含 A6b 未提交改动；`title-tooltip.ts` 等 A6b 文件未在本步改动；完整提交时需一并 `git add` 新建的 `island-events.ts`（A6b）与 `navigation-intent.ts`（A6c）。

## 9. 改动文件清单（A6c）

修改：
- `web/src/shell/app-shell.ts`（A6c 净 -66 行）
- `web/src/ui/loading.ts`（-41 行）
- `web/src/ui/loading-scenes.ts`（+5 行）

新建：
- `web/src/ui/navigation-intent.ts`（198 行）

日志：
- `.logs/audit/arch-a6-navigation-log.md`
