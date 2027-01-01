---
id: SET-11
fixture: tests/fixtures/settings/page/SET-11
unit: tests/unit_settings.rs::page::set_11_root_list_editor
integration: tests/integration/settings/page.mjs
---

# SET-11 设置页根列表编辑器与多根运行状态

## 行为

### 根列表编辑器（「服务 → 根目录」）

「根目录」字段是一个根列表编辑器：列头与占位符为 `名称`、`目录路径`；每行由名称输入、
目录路径输入和删除图标按钮（`aria-label="删除根目录 {根名}"`、`title="删除根目录"`，空名时
为 `删除根目录`）组成；末尾「添加根目录」按钮带 `add` 图标，追加空行并聚焦名称。仅剩 1 行时
删除按钮禁用；服务端仍独立强制至少 1 根。行的显示顺序即保存顺序与选择页顺序（`[roots]`
保序）。增加/删除只改表单 DOM，点击保存/保存并重启后才写入；单根仍是「一行根列表」（这是已
确认的 UI 变化），不再渲染 `name="root"` 输入。

### 表单字段契约

- 每行提交配对字段 `root_name_{id}` / `root_path_{id}`（`id` 为非负十进制整数）。服务端**只**
  读取成对字段并按 `id` 数值升序组成行；不依赖 `HashMap`/multipart 顺序、不信任行数计数；
  额外/孤立字段（只有名称或只有路径）也形成一个带空值的行并按行级错误处理。
- 初始渲染时行 id 为 `0..n-1`（顺序同已保存 `[roots]`）。客户端新增行取当前最大 id + 1，
  并在页面生命周期内单调递增（删除最高 id 后也不复用，允许空洞）。错误重渲染保留提交时的
  数字 id 与顺序。
- **完全空的新增行不忽略**：服务端先报 `根名不能为空。`（`root_name_{id}`）；客户端提交前
  同时在名称与路径行下显示 `根名不能为空。` / `根目录不能为空`，并聚焦该行名称。名称合法而
  路径为空报 `根目录不能为空`（`root_path_{id}`）；路径合法而名称为空报 `根名不能为空。`
  （`root_name_{id}`）。
- **至少 1 根**：提交没有任何根字段（且无旧 `root` 字段）时返回组级错误
  `至少保留一个根目录。`，字段 `root_rows`，普通 POST 重渲染后 `data-confirm-field="root_rows"`，
  `data-roots-editor` 标 `aria-invalid="true"`，`#settings-error-root_rows` 显示在列表下方，
  不渲染行；客户端「添加根目录」按钮为定位目标（`定位到「添加根目录」`）。
- **旧表单兼容**：只有旧 `root` 字段且没有任何配对字段时，按单个 `default` 根处理；旧字段
  路径错误映射到 `root_path_0`，重渲染为一行新编辑器。配对字段与 `root` 同时出现时配对字段
  胜出，旧字段完全忽略。
- 根行输入**不加** `required`，避免浏览器原生气泡绕过自定义行级错误。

### 校验与首错

- 名称与 CLI、已存 `[roots]` 共用 `RootName::parse` 规则与文案（trim 后校验、大小写敏感、
  不归一化）：空/纯空白 `根名不能为空。`；`.`/`..` `根名不能是 . 或 ..。`；超过 24 个
  Unicode 字符 `根名不能超过 24 个字符。`；含 `/`、`\`、`:` 或控制字符
  `根名不能包含 /、\、: 或控制字符。`；其它不在允许集合（中文/字母/数字/空格/`- _ .`，含
  emoji）`根名只能包含中文、字母、数字、空格与 - _ .。`；保留名 `_assets`/`_format`/
  `_nav`/`_archive`/`_search` `根名「{根名}」是保留名称，请换一个名称。`；trim 后重名
  `根名「{根名}」重复，请换一个名称。`，报在后出现的行。同一目录可挂多个不同名称。
- 路径校验沿用设置页文案：`根目录不能为空`、`根目录不存在或无法访问：{原始值}`、
  `根目录不是目录：{原始值}`、`根目录无法读取（权限不足）：{原始值}`（原始值按 trim 后传入）。
- 服务端按 `id` 升序逐行校验：每行先名称（含对前面行的重名检查），再路径；遇到首个错误即
  返回。因此首错顺序与表单可见顺序一致：host → port → 根行（根列表位于内容/预览之前）→
  其余字段；更早行的路径错误优先于更后行的重名错误。host/port/大小/TLS 等既有字段映射不变。
- 客户端镜像名称与空路径校验（码点计数 `Array.from(name).length`，字符集用 Unicode
  `Alphabetic`/`N`），在输入（字段已标错时）、失焦与提交时提示；重名、删除/编辑后即时刷新
  可见行错误；错误 `<p class="settings-field-error settings-root-error"
  id="settings-error-{field}" role="alert">` 显示在对应行下方；`aria-invalid` 标在对应
  输入上。提交时展开「服务」、滚动并聚焦首个错误（空行先聚焦名称；`root_rows` 聚焦添加按钮）。
- 服务端权威：不能只靠前端。JSON 保存失败结构为
  `{ok:false, error, field, dialog:"confirm"}`，根列表的 `field` 为 `root_name_{id}`、
  `root_path_{id}` 或 `root_rows`（不再靠文案子串猜 `root`）；普通表单重渲染写
  `data-open-confirm="1" data-confirm-action="…" data-confirm-field="{field}"`，首错行输入带
  `aria-invalid="true"` 与 `settings-error-{field}`；既有非根字段仍走原有文案映射，行为不变。

### 基线、确认弹窗与回显

- 扁平 `#settings-unit-baseline` 不再包含 `root`；根列表单独存 `#settings-roots-baseline`，
  值为已保存 `[roots]` 的有序 JSON 数组 `[{"name":"…","path":"…"}]`（单根同样）。基线与
  表单行按「trim 后名称 + trim 后路径 + 顺序」比较；修改/新增/删除/重排任一行为都产生一个
  「服务」分组下的 `根目录` 项，值为按当前行顺序的 `名称：路径`，多项用全角 `；` 连接
  （如 `default：/Users/demo/workspace；文档：/Users/demo/docs`）；单根仅改名称也计入。
  确认弹窗标题、说明、按钮与既有字段标签/分组风格不变；根项在清单中跟随「服务」的位置
  （在 host/port 后、内容与预览前）。
- GET 与失败重渲染回显：GET 以已保存根列表为初值（每行 id `0..n-1`）；失败重渲染保留提交的
  原始名称/路径字符串与数字 id；旧 `root` 表单错误重渲染为一行 `default`。保存成功后前端
  把当前行作为新基线（同时刷新 `#settings-roots-baseline` 与分组「已修改」计数）。

### 运行状态

- 运行状态卡固定两行：第一行 `状态` 为绿点 `运行中` 或红点 `未运行`（每次渲染实时检测）；
  第二行 `根目录` **始终展示 `settings.toml` 的 `[roots]`**（运行中或未运行都一样），不再显示
  监听端口，也不使用运行记录/运行实例的 roots。
- 单根：`根目录` 路径行 + 复制按钮（`title`/`aria-label` 均 `复制根目录路径`），无根名 chip。
- 多根：在 `根目录` 标签下逐行显示根名 chip + 路径 + 复制按钮；`根目录` 标签只出现在首行，
  后续行 `<dt aria-hidden="true">` 对齐；路径维持现有省略/`title` 完整路径策略；复制按钮
  `title="复制根目录路径"`、`aria-label="复制「{根名}」的根目录路径"`。行 id 为首行
  `settings-running-root`、后续 `settings-running-root-{index}`。
- **不再渲染「已保存待重启」卡**：页面不比较 `[roots]` 保存值与运行中 `RootSet`，也不生成
  `settings-saved-root`/`settings-saved-root-{index}`。save-only 更新已保存配置、基线与
  `snapshot.effective.roots`，不改 `running.roots`、路由或主服务；表单回显新保存的根名与顺序，
  运行中运行卡根目录仍显示实际服务中的 live roots（旧名/旧顺序），停止后回退到文件 roots；实际运行中的根要等「保存并重启」后才切换。
- 保存并重启沿用 revision 冲突、写锁、TLS、确认弹窗与链接撤销流程；根集合从 1 变 2 时重启后
  首页为选择页、根 URL 加 `/<name>/` 前缀（旧无前缀链接 404）；从 2 变 1 时重启后恢复单根
  直达。`instances`/启动 banner 不变。

### 帮助与文案

`root` 帮助（键保持 `root`）：含义 `mirador 对外提供的根目录。仅这些目录内的文件可被浏览与
导出；有多个根时，先选择目录再进入。`；默认 `启动时所在目录（名称 default）`；建议 `每个根
使用单独的只读资料目录`；备注 `保存后写入运行单元配置；当前运行不改根目录。重启后按新的根
目录列表生效；根数大于 1 时，首页先进入目录选择页。根名支持中文、字母、数字、空格与 - _ .，
不能是 . 或 ..，不能包含 /、\、: 或控制字符，不能使用 _assets、_format、_nav、_archive、_search
这些保留名称，也不能重名；长度不超过 24 个字符。` 监听范围备注改为 `无登录认证；对外开放
（0.0.0.0）时，局域网设备可读取所有根目录（含隐藏文件与 .git）。` 其余帮助/摘要/运行状态
文案不变。删除按钮使用 Material Symbols `delete` 图标（UI 子集新增该字形，见行为边界）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 单根编辑器 | 单根 GET | 一行、列头/占位符、删除禁用与 aria-label、添加按钮、`root_name_0`/`root_path_0`、无 `name="root"` | 单元 + 集成 |
| 多根编辑器 | 多根 GET | 按 `[roots]` 顺序渲染行、删除均可用、基线有序、运行状态 chip/复制标签/单 `根目录` 标签 | 单元 + 集成 |
| 添加/删除 | 点击添加/删除/末行删除 | 追加空行并聚焦名称；删除更新禁用与 aria-label；末行禁用且不可删；id 单调递增不复用 | 集成 |
| 名称校验 | 空/点/25 字/`/`/`\`/`:`/控制字符/emoji/保留名/重名(trim) | 共享文案；`root_name_{id}`；重名只报后行；行下错误与 `aria-invalid` | 单元 + 集成 |
| 有效名称 | 中文/字母/数字/空格/`-_.`/`default`/24 字/首尾空白 | 保存 trim 后名称；24 字符（中英文）接受 | 单元 |
| 路径校验 | 空/不存在/文件/不可读 | 设置页文案；`root_path_{id}`；普通 POST 重渲染行错误 | 单元 + 集成 |
| 空行与零根 | 全空行；删光根字段；旧 `root` 空 | 空行不忽略（名错在前）；`root_rows` 组级错误与添加按钮定位；旧字段映射 `root_path_0` | 单元 + 集成 |
| 旧表单兼容 | 只有 `root`；新旧并存 | 单根 `default`；配对字段胜出且旧字段忽略 | 单元 |
| id 排序/计数 | multipart 乱序 id、`root_rows=0`、id 空洞/重渲染 | 按数值 id 升序保存；计数被忽略；重渲染保留 id | 单元 |
| 首错顺序 | host/port/根/内容同时非法 | host → port → 根行（名称后路径）→ 内容；早行路径先于后行重名 | 单元 |
| 结构化错误 | JSON 400 根错误 | `{ok:false,error,field,dialog:"confirm"}`，动态 `field`；非根字段行为不变 | 单元 + 集成 |
| 基线/确认弹窗 | 单根改名；多根改名/新增/删除/重排 | `#settings-roots-baseline` 有序行；一个 `根目录` 项 `名称：路径`（`；` 连接）；确认/取消/保存 | 单元 + 集成 |
| 失败恢复 | 对话框内 400 根路径错误 | 弹窗保留、行下错误、`定位到「根目录」` 可关闭弹窗展开服务并聚焦行输入 | 集成 |
| 运行状态多根 | 多根 GET/停止态 | 第一行状态（绿点/红点），第二行起 chip + 路径 + 复制；`title` 完整路径；复制 aria-label 按根名；无单根复制标签 | 单元 + 集成 |
| 保存但不重启 | 仅改名单根/多根；改路径；改顺序 | 表单回显新保存的根名/顺序；运行中运行卡仍显示实际服务中的旧 roots，停止后回退到文件 roots；页面不出现「已保存待重启」或 `settings-saved-root*`；save-only 不改 `running.roots`/路由 | 单元 + 集成 |
| 动态运行态 | 运行卡打开后手动停止/启动单元并刷新 | 状态行绿点 `运行中`/红点 `未运行` 切换；运行中根目录取 live roots，停止后取文件 roots；按钮随状态（`保存并重启` 仅运行中）；无监听端口行 | 单元 + 集成（RUN-07） |
| 保存并重启 | 1→2 / 2→1 根 | 旧链接失效并进入结束页；重启后前缀根生效/恢复单根直达；`[roots]` 保序且无旧 `root` | 集成（+单元重启写盘） |
| 保存失败不写 | 根路径错误（save / restart） | 400；`settings.toml` 不变；restart 不产生重启请求、不撤销链接 | 单元 |
| 帮助文案 | 根目录/监听范围帮助 | 多根含义、默认名、建议、备注规则与「所有根目录」 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-11/README.md`](../../../../tests/fixtures/settings/page/SET-11/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_11_root_list_editor`（编辑器/基线/多根运行状态、
  save-only 改名与重排后表单跟随文件、运行卡保持 live roots/停止后回退文件根、无待重启卡、id 数值排序与计数忽略、名称/重名/路径矩阵、空行/零根/组级错误、
  旧 `root` 兼容与优先级、首错顺序、失败 restart 不写盘/有效 restart 写序并撤销链接）。
  受影响的既有 SET 断言已同步更新（SET-05/07/09）。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-11`（真实二进制 + Chrome：单根与多根
  编辑器、增删/末行禁用/聚焦、实时校验与行下错误、空行阻断、确认弹窗根列表与失败恢复定位、
  单根改名/多根改名/删除+追加重排后表单跟随文件、运行卡保持实际服务 roots 且无待重启卡、运行状态 chip/复制标签、1→2 与 2→1 保存并重启；
  帮助文案（多根含义/默认名/只读资料目录/24 字符规则/所有根目录监听备注）、零根
  `root_rows` 组级错误、旧 `root` 表单兼容与 `root_path_0` 字段映射由真实 HTTP POST 覆盖）。
  SET-05/07/08/09 更新为新行字段与根基线，SET-10 无需改动。
- 实现入口：[`src/http/settings_ui/roots.rs`](../../../../src/http/settings_ui/roots.rs)、
  [`form.rs`](../../../../src/http/settings_ui/form.rs)、
  [`save.rs`](../../../../src/http/settings_ui/save.rs)、
  [`page_form.rs`](../../../../src/http/settings_ui/page_form.rs)、
  [`editor.rs`](../../../../src/http/settings_ui/editor.rs)、
  [`form_helpers.rs`](../../../../src/http/settings_ui/form_helpers.rs)、
  [`../settings_runtime.rs`](../../../../src/http/settings_runtime.rs)、
  [`../settings_help.rs`](../../../../src/http/settings_help.rs)、
  [`web/src/islands/settings-roots.ts`](../../../../web/src/islands/settings-roots.ts)、
  [`settings-session.ts`](../../../../web/src/islands/settings-session.ts)、
  [`settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)、
  [`web/src/styles/settings.css`](../../../../web/src/styles/settings.css)。

- 设置页前端模块（A6a 拆分）：[`web/src/islands/settings.ts`](../../../../web/src/islands/settings.ts)（挂载/help/选择控制器）、[`settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)（组合入口：按 `#global-settings-form` 选择运行单元/全局配置并装配状态、对话框、保存与会话）、[`settings-config.ts`](../../../../web/src/islands/settings-config.ts)（`RUN_SETTINGS_CONFIG`/`GLOBAL_SETTINGS_CONFIG`、确认说明与 `settingsLinkCommand`）、[`settings-types.ts`](../../../../web/src/islands/settings-types.ts)/[`settings-state.ts`](../../../../web/src/islands/settings-state.ts)/[`settings-dialog.ts`](../../../../web/src/islands/settings-dialog.ts)/[`settings-pickers.ts`](../../../../web/src/islands/settings-pickers.ts)/[`settings-save.ts`](../../../../web/src/islands/settings-save.ts)/[`settings-events.ts`](../../../../web/src/islands/settings-events.ts)（类型、表单状态、确认/错误对话框、路径与根编辑器、保存编排、事件绑定）、[`settings-session.ts`](../../../../web/src/islands/settings-session.ts)（`showSessionEnded` 与会话生命周期）、[`settings-dom.ts`](../../../../web/src/islands/settings-dom.ts)（一次解析注入）、[`settings-fields.ts`](../../../../web/src/islands/settings-fields.ts)、[`settings-size.ts`](../../../../web/src/islands/settings-size.ts)、[`settings-validation.ts`](../../../../web/src/islands/settings-validation.ts)、[`settings-confirm.ts`](../../../../web/src/islands/settings-confirm.ts)、[`settings-session-lock.ts`](../../../../web/src/islands/settings-session-lock.ts)、[`settings-transport.ts`](../../../../web/src/islands/settings-transport.ts)、[`settings-errors.ts`](../../../../web/src/islands/settings-errors.ts)、[`settings-roots.ts`](../../../../web/src/islands/settings-roots.ts)、[`settings-help.ts`](../../../../web/src/islands/settings-help.ts)。

## 行为边界

- **没有拖拽重排控件**：行的显示/保存顺序由行 id 升序决定；界面上的「重排」通过删除后追加
  实现（新 id 追加到末尾），基线 diff 按 DOM 行顺序比较，因此重排会被确认弹窗计入。手工
  在 DOM 中移动节点而不改 id 时，客户端会报告顺序变化，但服务端仍按 id 数值排序写入。
- **路径校验分两层**：客户端只检查非空（无法访问服务器文件系统）；不存在/不是目录/权限不足
  由服务端返回 400 并在行下显示。客户端名称字符集用 JS Unicode `Alphabetic`/`N` 近似 Rust
  `char::is_alphabetic`/`is_numeric`，服务端为唯一权威。
- **根名 24 字符上限**按 Unicode 标量值计（JS `Array.from().length` 与服务端
  `chars().count()` 对 BMP 与代理对一致）；组合字符不归一化，与 CLI/已存 `[roots]` 相同。
- **空 `[roots]`/外部损坏配置**：设置页每次渲染从 `settings.toml` 读取根列表回显（缺/空时用回退
  根补位），保存任何字段都会校验完整根列表；如果根目录被删除或外部配置不可解析，需先修复/
  移除该行再保存。运行状态卡在运行中显示实际服务中的 live roots，停止后回退到文件 roots；表单始终回显文件值。
- **删除图标进入 UI 子集**：`delete` 已加入 Material Symbols UI 子集；当前子集为 64 个图标
  56,532 字节（含此前加入的 `open_in_full`/`house`/`swap_vert`），并同步
  `src/http/page_icon.rs` 与 `web/src/styles/m3.css` 选择器；UI-10 规范与
  `tests/unit/ui/interaction/ui_10_assets.rs` 已同步该数字。
- **无 JS 降级**：设置页仍以 `js` 外壳输出（无 JS 降级已移除）。原生表单提交带有一行
  `root_name_0`/`root_path_0` 初始行可提交；没有 JS 时不能增删行，错误依赖脚本加载后的
  弹窗恢复流程。
- **保存并重启的根切换**由真实二进制集成覆盖（1→2、2→1）；单元 harness 只验证重启写盘、
  旧链接撤销与请求文件，不实际重启进程。
