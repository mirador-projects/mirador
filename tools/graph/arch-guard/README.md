# DSH arch-guard（改文件前强制门禁）

`@local/dsh-arch-guard` 是一个 DSH Host 插件 bundle：在一个会话内记住已经通过 `mcp__repowise__get_context` / `mcp__repowise__get_risk`，或带 `--format json` / `--full` 的成功命令行 `repowise context` / `repowise risk --target` 查询、**且返回结果确认该目标已解析**的路径，并在 `write` / `edit` / `apply_patch` 以及可识别的 shell 写仓命令执行前检查这些路径是否已被覆盖。查询成功但目标不存在、未解析或结果未返回 targets 时不会记录覆盖；被 `exclude_patterns` 排除或在 private path 下的目标在显式查询后计为覆盖例外（见「覆盖语义」）。工作树干净时额外放行 `git switch` / `git cherry-pick` 两类迁移命令（不需要路径覆盖；见「工作树干净时放行」）。状态只在成功的 `git commit`（或检测到 HEAD 变化）后重置，**不按用户消息或 turn 重置**。

按当前安装的 DSH `0.4.1-alpha.1` 源码实现：

- 守卫注册在 `ctx.tools.guard()`（`tools/pre-execute` 之后、工具执行之前的单调同步拒绝层）。
- 观察 `tools/result`（`{ global: true }`）记录查询结果、提问豁免和 commit 重置。
- `run_code` 的 PTC 嵌套子调用会经过 `executor.prepare`（pre-execute/guards）和 `executor.complete`（`tools/result`），因此嵌套的 `write`/`edit`/`apply_patch`/`bash` 同样被守卫；`run_code` 外层本身不是写工具。
- `exec.agent.id` 是 SessionId（子 agent 有自己的 SessionId），状态按它隔离；没有 agent 的调用落入共享的 `global` 桶。

> 这是**工具层闸门**，不是 OS 沙箱。边界见下文。

## 安装（由 lead / 用户在 DSH 中执行）

本仓库只保存插件源码；安装/更新用 `plugin_manager`（或 Plugins 页面）。当前本机已安装到 DSH profile，并通过 link 指向本目录。Repowise MCP 是 DSH Connectors 直连，不是本插件的一部分，也没有额外的 MCP 配置包。

1. 用 `plugin_manager` 安装（需要 danger-full-access 或审批；`target` 用绝对路径）：

   ```json
   { "action": "install_bundle", "target": "/path/to/repo/tools/graph/arch-guard" }
   ```

   安装后 `install_bundle` 会把该 bundle 写入 profile 依赖并选中其 patch 行；结果中的 `application` 与 `warnings` 才是生效依据。

2. 或者在 **Plugins** 页面用 **Add plugin** 选择本地目录。

3. 安装后确认：

   - `plugin_manager` `list_bundles` / `list_plugins` 出现 `@local/dsh-arch-guard` 与行 id `arch-guard`；
   - `cordis_inspect` 的 `Config.listConfigs` 能查到 `arch-guard`（如显示 `unsupported` 或 `absent`，见下方 Config 说明；功能不依赖该状态）；
   - 新建会话：直接 `write` 一个仓库文件应被拒绝；调用 `mcp__repowise__get_context`（targets 包含该路径，返回 targets 中该路径已解析）或成功运行 `repowise context <路径> --format json` / `repowise risk --target <路径> --format json`（结果已解析该路径）后再写应通过；`git commit` 成功后再次写应被拒绝；
   - 子 agent 的查询不应放行父 agent 的写入；
   - `run_code` 内部调用 `write` 应被同样拦截；
   - `ask_user_question` 提问中明确说明阻塞原因（如 `repowise 索引不可用`）后，写入应被豁免，commit 后重新被拦截。

### 安装兼容性说明

- `package.json` 的 `engines.dsh` 为 `^0.4.1-alpha.1`（写入时运行版本为 `0.4.1-alpha.1`）。DSH 升级后若版本不匹配，需更新范围或申请版本豁免。
- 无 npm 依赖、无构建步骤、无 postinstall 脚本；只有 ESM 源码与静态资源。
- `Config` 在 DSH 内尝试动态加载安装自带的 `@deepseek-ai/schemastery` 以导出可内省的 Schemastery schema；在普通 Node（单元测试）或解析失败时退化为零依赖 Standard Schema 校验器。两条路径的默认值、字段与校验一致。若 `Config.listConfigs` 报告 `unsupported`，以本 README 的配置表为准。
- 已知需要实机验证的点见文末「实机验证清单」。

源码、测试、`docs/DETAIL*.md`、`locale/` 与图标都在 `tools/graph/arch-guard/`；本文件中的 `index.js`、`lib/...`、`test/...` 均指该目录。

## 行为与状态机

状态保存在插件实例内存中，按会话键隔离（`Map<sessionKey, state>`）：

```
state = {
  covered: Set<绝对路径>,        // 已查过的路径；目录路径按前缀覆盖
  exempt: null | { keyword, questions }, // ask_user_question 豁免
  lastHead: undefined | null | string,   // 最近观察到的 HEAD；undefined=未知/不可用，null=仓库尚无提交
  resetCount, lastResetReason,
}
```

事件与状态迁移：

| 触发 | 条件 | 状态变化 |
|---|---|---|
| `tools/result` 的查询工具 | 工具名在 `queryTools`、`result.isError !== true`、`targets`/`changed_files` 至少有一个有效目标，且结果 `targets` 映射确认该目标已解析（无 `error` 且 `resolved !== false`），或明确为 excluded/private 路径 | 先做 HEAD 变化检查；把确认后的归一化路径加入 `covered`（目录/模块前缀覆盖其下文件） |
| `tools/result` 的查询工具 | 调用失败、目标为空、目标全部无效、结果缺少可解析的 `targets` 映射，或目标为 `Target not found` / `resolved:false` / 条目缺失 | 不记录、不重置 |
| `tools/result` 的 bash 工具 | 成功的前台执行且命令含 `repowise context <targets...>` 或 `repowise risk --target/-t`（含配套 `--changed-file`），`value.stdout.text` 为未截断的可解析 JSON（一个或多个 JSON 文档），结果 `targets` 映射确认至少一个路径目标已解析或明确 excluded/private，且同一命令不触发 commit 重置 | 先做 HEAD 变化检查；把确认后的路径加入 `covered`（与 MCP 查询相同的归一化/前缀覆盖） |
| `tools/result` 的 bash 工具 | CLI 查询失败、后台/`promoted`、裸 `repowise risk`（无显式 path target）、没有有效目标、stdout 缺失/截断、表格或非 JSON 输出、目标未解析 | 不记录、不重置 |
| `tools/result` 的 ask 工具 | 工具名在 `askTools`、调用成功、`questions[].question` 命中任一关键词 | 先做 HEAD 变化检查；设置 `exempt`（整个会话域，直到重置） |
| `tools/result` 的 ask 工具 | 调用失败、问题文本未命中关键词（`header`/`options` 不算） | 不豁免、不重置 |
| `tools/result` 的 bash 工具 | 成功且命令含 `git commit`（排除 `--dry-run`/`--help`/`-h`），且 bash 结果为成功的前台执行（`exitCode === 0` 且未 `timedOut`/`aborted`） | 清空 `covered` 与 `exempt`；记录新的 HEAD |
| 守卫检查到写仓目标 | 本次调用含仓内写入或无法安全判断的写入；HEAD 可读且与 `lastHead` 不同 | 先清空 `covered` 与 `exempt`，再按本表后续规则判定本次写入 |
| 守卫检查到写仓目标 | 本次调用含仓内写入或无法安全判断的写入，且 `exempt !== null` | 放行（HEAD 检查在豁免之前，所以 commit 之后豁免失效） |
| 守卫检查到写仓目标（仅 `git switch` / `git cherry-pick`） | 工作树干净，且无其他未覆盖/无法安全判断的目标 | 放行，不要求路径覆盖（HEAD 检查与豁免判断在前） |
| 守卫检查到写仓目标（仅 `git switch` / `git cherry-pick`） | 工作树不干净 | 拒绝，`code: ARCH_GUARD_DIRTY_WORKTREE`，返回 `cleanBlocked`；提示清理/提交或提问豁免 |
| 写入目标全部在工作区外或命令无写仓行为 | — | 不要求覆盖；不做 HEAD 探测（只读 bash 无额外 git 开销） |
| CLI 结束、插件卸载、DSH 重启 | — | 内存状态丢失，重新要求查询；插件不持久化状态 |

**不按用户消息/turn 重置**：插件不监听 `user/message`、`turn/*`、`agent/pre-step`，也不按模型消息计数；唯一重置条件是成功 `git commit` 与 HEAD 变化。

### 覆盖语义

- 查询工具默认 `mcp__repowise__get_context`（`targets`）与 `mcp__repowise__get_risk`（`targets` / `changed_files`）；可配置。
- **真实结果结构**（2027-01-01 实测 Repowise 0.66.0 + DSH 0.4.1-alpha.1）：成功的 MCP 查询 `result.value` 为 `{ content, structuredContent }`，其中 `structuredContent.result.targets` 是以请求 target 原串为键的映射：`get_context` 的条目是 `{ type, ... }` 或 `{ error: "Target not found: '...'" }` / `{ error: "'...' is excluded by exclude_patterns configuration" }` / `{ error: "'...' is a private path (...), which repowise tools do not read." }`；`get_risk` 的已解析条目是风险字段（无 `error`、无 `resolved:false`），不存在目标是 `{ resolved:false, unresolved_reason: "no_such_path" }`，被排除目标通常直接从 `targets` 中消失（空映射）。成功 bash 前台结果的 `result.value` 含 `stdout: { text, truncated }` 与 `exitCode`。
- **校验规则**：只记录请求参数（`targets`/`changed_files` 或 CLI 参数）里、且结果 `targets` 映射确实确认的目标。MCP 结果优先读 `structuredContent.result.targets`（或工具直接返回的 `{ targets }`），缺失结构化结果时回退解析 `content` 的 JSON 文本块；CLI 只解析完整（未截断）的 JSON stdout。`Target not found`、`resolved:false`、结果里没有该条目、结果缺少可解析的 `targets` 映射都不记录。
- **可覆盖例外（显式查询才生效）**：Repowise 明确声明不读取的路径在**先查询**后计为覆盖：`exclude_patterns` 排除的路径（当前如 `tests/fixtures/**`）与 private path（如 `.repowise/**`），以 `get_context` 返回的 excluded / private error 识别。没有查询仍会被拦截；`get_risk` 对被排除路径返回空 `targets`，不授予覆盖——改夹具请用 `mcp__repowise__get_context` 或 `repowise context <夹具路径> --format json`（或 `tests/fixtures/` 带尾斜杠的目录）；`.repowise/config.yaml` 用 `get_context` 查询后覆盖。其余 error 一律按未解析处理。
- **命令行查询**（内置识别，无需配置开关）：成功的**前台** bash 执行（`exitCode === 0`、未超时/中止）中，`repowise context <targets...>` 取位置参数 targets；`repowise risk --target/-t <path>` 与配套 `--changed-file <path>` 作为候选目标。必须让 stdout 是 JSON（`context` 用 `--format json` 或 `--full`；`risk` 用 `--format json` 或 `--full`）；默认表格输出不记录覆盖。单条 bash 命令里多个 repowise JSON 输出（如 `&&` 链）会合并解析；带非 JSON 文本、stdout 缺失/截断、输出被重定向到文件或被管道截断、格式错误一律不记录。支持绝对路径可执行文件、`env`/`sudo`/`command`/`nohup`/`time`/`exec` 包装、`bash -c`/`sh -lc`、`&&` 命令链与管道，嵌套最多 4 层；`--include`/`--symptom`/`--path`/`--repo`/`--format`/`--exclude` 等选项值不会被当作 target。裸 `repowise risk`（仅评分变更、无显式 path target）不授予覆盖，必须带 `--target`；失败、后台/`promoted` 结果不记录。实际工具名来自 DSH MCP 桥的 `mcp__<serverName>__<rawName>`（见 `dsh-mcp-client/src/tools.ts::publicToolName`）；当前会话中实际工具名为 `mcp__repowise__get_context` / `mcp__repowise__get_risk`，参数与默认一致。若名称被截断/哈希或服务器名不同，把实际 `exec.name` 配进 `queryTools`。
- 目标归一化（MCP 与 CLI 查询共用同一规则）：去掉 `path::Symbol` 的 `::...` 后缀，只记 path；`module:<x>` / `package:<x>` 取 `<x>` 作工作区相对路径前缀；`component:` / `change:` 不是路径目标，不产生覆盖；绝对路径与相对路径都按查询时的会话工作区根解析，工作区外目标忽略；空字符串、空数组不记录。
- 匹配是**字典序路径前缀**：文件等于条目，或位于 `条目/` 之下；`src/feat` 不会覆盖 `src/features2`；目录 target 覆盖其下所有文件；`.` / 工作区根覆盖整个工作区。
- 只记录**结果确认已解析的请求 target**：不解析返回正文里出现的其他文件路径；一次查询目录并解析成功即视为查过该目录下的文件；未在请求中出现的路径不自动覆盖；裸 `repowise risk` 不解析变更文件、不授予覆盖。`get_risk` 的 `changed_files` 只有出现在结果 `targets` 且已解析时才计覆盖（只传 `changed_files` 时通常会出现；同时传 `targets` 与 `changed_files` 时 changed 文件常只进入 `directive`，不授予覆盖，需另查）；CLI `--changed-file` 同理不单独授予覆盖。
- 校验语义固定，不提供关闭开关：结果未确认解析的目标一律不记录；exclude/private 例外是固定且已文档化的语义。
- 不解析符号链接（`realpath`）；见边界。

### 写入拦截

`write` / `edit`（默认）读取 `file_path`（兼容 `path`）；`apply_patch` 解析 `input`（兼容 `patch`）中的 Add / Update / Delete / Move to 全部目标；任何目标未覆盖则整次调用拒绝（多文件 patch 不会部分执行）。`apply_patch` 解析失败直接拒绝。

bash 识别下列**明显写仓**形式，并尽量提取目标：

- 重定向：`>`、`>>`、`>|`、`&>`、`&>>`、`<>`、`>& file`（`2>&1` 之类的 fd 复制不算文件写入）；`/dev/null` 与工作区外路径不拦。
- `tee`、`cp`、`mv`、`rm`、`rmdir`、`unlink`、`mkdir`、`touch`、`ln`、`truncate`、`install`、`dd`（`of=`）。
- `sed -i` / `--in-place` 与 `perl -i`（解析文件操作数；`-e`/`-f` 脚本参数不当作文件）。
- `git apply`、`git checkout`、`git restore`、`git reset`、`git switch`、`git clean`、`git stash`（非 list/show）、`git merge`/`rebase`/`pull`/`cherry-pick`/`revert`/`am`、`git mv`/`rm`、`git clone`/`init`、`git worktree`（非 list）、`git submodule`（非 status/summary）。`git add`、`git commit`、`git status`/`diff`/`log`/`show` 等只读或索引操作不拦；`git commit` 本身放行并在成功后重置。
- 其中 `git switch`、`git cherry-pick` 只在工作树干净时放行（见下节）；其余上述命令仍按覆盖/无法安全判断规则处理。
- `bash -c` / `sh -c` 等嵌套 shell 递归分析；`cd`/`pushd`/`popd` 跟踪命令内工作目录；子 shell `( ... )` 保存/恢复 cwd；heredoc 正文先剥离，避免把正文里的 `>` 当成命令；`find -delete`、`find -exec <写命令>`、`xargs <写命令>` 标为无法安全判断。
- 无法安全判断时按未覆盖拒绝：目标含 `$`/反引号/通配符、cwd 未知、`git apply`、`patch`、`git merge`/`rebase`、`git reset --hard`、`git checkout <branch>` 等。拒绝理由提示改用 `write`/`edit`/`apply_patch`，或先查询，或用 `ask_user_question` 说明阻塞。

### 工作树干净时放行 `git switch` / `git cherry-pick`

- **适用范围**：只针对 `git switch` 与 `git cherry-pick`（含 `-c`、`--continue`、`--abort` 等参数形式）；不扩大到 `git checkout` 分支切换、`git merge`、`git rebase`、`git reset --hard/--merge/--keep`、`git clean`、`git stash`（非 list/show）、`git revert`、`git am`、`git pull` 等，它们仍按 unknown / 既有规则拒绝。
- **干净判定**：对会话根执行 `git -C <root> status --porcelain --untracked-files=normal`，成功且输出为空才算干净。已暂存、未暂存、未跟踪（未被 `.gitignore` 忽略）的改动都算脏；被忽略文件不算。
- **失败关闭**：探针缺失或抛错、git 不可用、超时（1.5s）、非 git 仓库、输出非空，一律视为不干净并拒绝；没有新增配置开关。
- **豁免优先**：`ask_user_question` 说明阻塞后的会话豁免仍可放行，包括脏工作树（HEAD 检查仍在豁免之前）。
- **同命令其他写目标**：`git switch main && echo hi > web/src/app.ts` 中未覆盖的 `web/src/app.ts` 仍按常规拒绝；同时存在未覆盖/无法判断项与脏工作树阻塞时，`code` 为 `ARCH_GUARD_UNCOVERED`，并同时返回 `cleanBlocked`。
- **拒绝提示**：工作树不干净时提示先提交、暂存或清理工作树后再执行，或调用 `ask_user_question` 说明阻塞原因。

### 豁免（ask_user_question）

- 只有 `ask_user_question` 调用**成功**，且 `questions[].question` 文本（不区分大小写）包含任一 `exemptionKeywords`，才设置会话级豁免。默认关键词：`阻塞`、`repowise`、`get_context`、`get_risk`、`索引`、`blocked`、`blocking`、`block`。
- 豁免覆盖该会话后续所有受守卫的写入（包括未覆盖路径与无法安全判断的 bash），直到 commit/HEAD 重置；不会写入 `covered`，所以重置后仍需查询或重新提问。
- 用户跳过问题（answer 为空）但工具调用成功、问题文本说明了阻塞原因的，仍会设置豁免（豁免针对「已提问说明阻塞」这一动作）；失败/取消的 ask 不设置。
- 问题未说明原因（仅 header/options 含关键词、question 不含）不豁免。

### 重置（git commit / HEAD）

1. 监听 `tools/result` 中成功 bash 的 `git commit`：命令识别支持 `git [-C dir] commit`、`env`/`sudo`/`command` 包装、`bash -c`、`&&` 链；排除 `--dry-run`、`--help`、`-h`。要求 bash 结果为成功前台执行（`exitCode === 0`、非 `timedOut`/`aborted`）；后台/`promoted` 结果和失败 commit 不重置。
2. 守卫兜底：每次需要判断仓内写入时，同步执行 `git -C <会话根> rev-parse --verify --quiet HEAD`；若失败再用 `git -C <root> rev-parse --git-dir` 判断是否「仓库尚无提交」。HEAD 为字符串/null 且与 `lastHead` 不同则重置；git 不可用或不在仓库返回 `undefined`，不重置。这样 `run_code` 里 `child_process` 直接 `git commit`、其他会话/终端的 commit、`git pull`/`rebase` 等改变 HEAD 的操作也能在下一次写前被识别。
3. 不监听用户消息/轮次；没有「按消息重置」的配置项。

## 配置项

在 bundle 行的 `config` 中覆盖；未写字段使用默认值。`cordis.patch.yml` 默认传 `config: {}`。

| 字段 | 默认 | 说明 |
|---|---|---|
| `queryTools` | `["mcp__repowise__get_context", "mcp__repowise__get_risk"]` | 记录覆盖的查询工具名（`exec.name` 精确匹配） |
| `queryArgumentKeys` | `["targets", "changed_files"]` | 从查询参数中读取目标的键；值为字符串或字符串数组 |
| `writeTools` | `["write", "edit", "apply_patch"]` | 写工具名；名字匹配 `apply_patch` 的走 patch 解析，其余读 `file_path`/`path` |
| `bashTools` | `["bash"]` | 需要分析写命令并观察 commit 的 shell 工具名 |
| `askTools` | `["ask_user_question"]` | 记录豁免的提问工具名 |
| `exemptionKeywords` | `["阻塞", "repowise", "get_context", "get_risk", "索引", "blocked", "blocking", "block"]` | 问题文本命中的阻塞关键词（大小写不敏感的子串匹配；空数组=禁用豁免） |
| `guardBash` | `true` | 是否分析 `bashTools` 的写仓命令；`false` 时仅保留 commit 重置观察 |
| `resetOnCommit` | `true` | 成功 `git commit` 后是否重置 |
| `resetOnHeadChange` | `true` | 是否在守卫时比较 HEAD 兜底重置 |
| `gitCommand` | `git` | 读取 HEAD 与工作树干净状态用的 git 可执行文件 |

示例：

```yaml
- id: arch-guard
  name: '@local/dsh-arch-guard'
  config:
    queryTools:
      - mcp__repowise__get_context
      - mcp__repowise__get_risk
    exemptionKeywords:
      - 阻塞
      - 索引
      - blocked
```

## 维护与 DSH 升级

- **唯一需要维护的 DSH 插件就是本目录**：Repowise MCP 通过 Plugins → 连接器直连（profile 行 `mcp-server-repowise`），不在仓库或 profile 里额外安装插件/配置包。
- 升级 DSH 前：
  1. 先跑 `node --test tools/graph/arch-guard/test/*.test.mjs` 与 `node tools/graph/arch-index/selftest.mjs`，确认当前基线；
  2. 查看 DSH 升级说明；本插件依赖 `ctx.tools.guard()`、`tools/result` 与 `exec` 结构。若接口或 `engines.dsh` 不匹配，按新 API 修改本目录，或临时在 Plugins 关闭“架构守卫”；不要让它在不兼容时静默失效；
  3. 重新安装/重载：`plugin_manager` 的 `install_bundle` 指向本目录，确认 `application: applied` 且无 warnings；
  4. 新会话按文末「实机验证清单」复核：未查询写入被拒、查询后放行、`git commit` 后重置、bash/嵌套写入被拦。
- 不升级 DSH 时无需日常维护；插件不写 profile、不持久化状态、无 npm 依赖与构建步骤。关闭或卸载后工具照常使用，只是不再强制“先查后写”。

## 边界与残余风险

- **不是 OS 沙箱**：只覆盖 DSH 工具管线内的 `write`/`edit`/`apply_patch` 和可识别的 `bash`。`run_code` 里直接 `node:fs`/`child_process` 写文件、`bash script.sh` 内部写入、`python`/`node`/`cargo fmt`/`rustfmt`/`npm run` 等外部程序、`find -exec`/`xargs` 的间接写入、shell 函数/别名/unknown 包装、`bash` 从 stdin 读脚本等无法保证拦住；`plugin_manager`、CUA 等其他工具写文件也不在守卫范围。
- **bash 解析是启发式**：处理常见重定向、命令、`sed -i`/`perl -i`、`cd`、子 shell、`bash -c`、heredoc；不完整的 shell 语法、反引号/复杂命令替换、`eval` 之外的动态构造可能漏判或误判。无法安全判断时保守拒绝（可用提问豁免）。
- **路径是字典序判断**：不调用 `realpath`。工作区外但指向工作区内的符号链接会被当作「工作区外」放行；工作区内指向外部的符号链接仍按仓内路径要求覆盖。以实际写入路径落在 `resolve` 后的词法工作区内为准。
- **覆盖依赖结果确认**：`component:`/`change:` 不授予覆盖；`module:`/`package:`/裸模块名按工作区相对路径前缀处理，若实际包目录不在该前缀下需改查显式路径；结果正文里其他路径不参与匹配。只要求「查过且确认已解析」，不判断查询是否 stale。MCP 结果必须带可解析的 `targets` 映射；CLI 只认成功前台执行、JSON 输出且 stdout 未截断；默认表格输出、缺失/截断/畸形输出、裸 `repowise risk`、失败或后台命令不授予覆盖。excluded/private 例外只识别当前 Repowise 的两种 error 文案；文案变化只会让改写夹具/本地配置需要改用提问豁免，不会误放行。CLI `--path`/`--repo` 指向其他根时仍按会话工作区根归一化，只在当前工作区根下执行 repowise 查询。
- **ask 豁免是会话级**：一次说明阻塞的提问会放行该会话直到重置的所有写入；不按单路径或单次写入绑定。问题文本必须在 `questions[].question` 中说明原因。
- **commit 识别**：只认 `git commit` 前台成功；后台任务中的 commit 依赖下一次守卫的 HEAD 兜底；git 不可用/非仓库/HEAD 读取失败时不重置；在别处（其他仓库、外部终端）commit 也会使本会话在下一次写前重置（保守）。`git add` 不拦截（只改索引）；`git commit` 放行。
- **干净工作树判定**：`git switch` / `git cherry-pick` 的放行依赖执行前一次 `git status --porcelain`；检查与实际执行之间存在时间窗口（TOCTOU），期间变脏不会再次拦截。只探当前会话根，不解析子目录或额外 worktree；未跟踪的非忽略文件也算脏（`--untracked-files=normal`）。git 不可用、超时（1.5s）、非仓库或输出异常一律按不干净拒绝。
- **状态是进程内内存**：DSH 重启、插件重载、agent 重建后覆盖与豁免丢失；无跨进程协调；agentless 调用共享 `global` 桶；插件不写自己的持久化状态。
- **多会话/工作树**：按会话工作区根解析；工作区切换后旧覆盖仍是旧路径，不会映射到新根；新根下的写入需要重新查询。非本地 exec host 的路径按 `exec.host.cwd` 检查，HEAD 兜底读取本机该路径（通常失败）；commit 结果观察仍生效。
- **并发**：`get_context` 与写入并发发起时，写守卫可能先于查询结果到达而拒绝；按顺序等待查询完成即可。

## 测试

纯逻辑测试不需要安装 DSH 或启动应用，直接运行：

```bash
node --test tools/graph/arch-guard/test/*.test.mjs
```

当前结果：**79 tests / 79 pass / 0 fail**（2027-01-01，Node v22.23.5 本地）。测试从 Host 入口 `../index.js` 导入 `decide`、`handleToolResult` 等，并用 mock ctx 验证 `apply()` 注册与接线。覆盖：

- 无查询写拒绝（write/edit/apply_patch）；`get_context` 精确路径放行；目录前缀覆盖；兄弟路径/相似前缀拒绝；`path::Symbol`、`module:`/`package:`、`component:`/`change:`；`get_risk` 的 `changed_files` 与 `targets`；失败调用/空 targets 不记录；**结果确认**：`Target not found`、`resolved:false`、结果缺失/空 targets 映射、缺少 structuredContent 时的 JSON 文本回退、混合批次只记录已解析项、`changed_files` 仅在结果 targets 中出现时记录、excluded 夹具与 private path 显式查询例外、excluded 例外仍需先查询。
- `apply_patch` Add/Update/Delete/Move 多目标全部覆盖才放行、部分覆盖拒绝、Move 目标单独检查、畸形 patch 拒绝、工作区外目标不拦。
- bash：重定向、`tee`、`cp`/`mv`/`rm`/`mkdir`/`touch`/`ln`、`sed -i`、`perl -i`、`git checkout/restore/reset/apply`、未覆盖拒绝、覆盖放行、工作区外路径放行、含变量/通配符保守拒绝、`bash -c`、`cd`、子 shell、heredoc、`git commit` 放行。
- **干净工作树 git**（`clean-git.test.mjs`）：干净时 `git switch` / `git cherry-pick`（含 `-c`、`--continue`）放行；脏工作树（未暂存/已暂存/未跟踪）拒绝并返回 `ARCH_GUARD_DIRTY_WORKTREE` 与 `cleanBlocked`；clean 探针缺失或抛错 fail closed；干净时 `merge`/`rebase`/`reset --hard`/`checkout <branch>`/`clean`/`stash` 仍拒绝；同命令其他写目标仍需覆盖；与未覆盖路径并存时 `code` 为 `ARCH_GUARD_UNCOVERED`；提问豁免优先；write 工具不受 clean 探针影响。另含真实 git 临时仓库经 Host `apply()` 验证 clean 探针（干净放行、修改/暂存/未跟踪拒绝、非仓库拒绝）。
- `ask_user_question` 成功+关键词豁免、未说明原因/失败/仅 header 不豁免。
- 会话内跨任意调用与无关结果不重置（只由 commit/HEAD 重置）；成功 commit 清空覆盖与豁免；失败 commit、`--dry-run`、回显字符串不重置；后台 commit 由 HEAD 兜底；无提交仓库（`null` HEAD）首次 commit 重置；HEAD 变化兜底重置；子 agent/不同会话隔离。
- 配置覆盖（工具名、关键词、`guardBash`、`resetOnCommit`、`resetOnHeadChange`、workdir、workspace 外 workdir）；Host 入口 `apply()` 的 guard 与全局 `tools/result` 监听注册。
- **命令行查询**：`repowise context` 位置参数与 `--include`/`--symptom`/`--format` 等选项值；`repowise risk --target/-t`、`--changed-file`、`--target=`；绝对路径 `repowise`、`env`/`sudo`、`&&` 链、`bash -c`/`sh -lc`、管道；裸 `repowise risk`、失败/后台/`promoted`、无有效目标不记录；目录/`path::Symbol`/`module:` 归一化；commit 重置优先于同命令 CLI 查询；会话隔离与 HEAD 变化重置；**JSON 校验**：`--format json` 已解析目标才记录，`Target not found` / `resolved:false` / excluded / private、`--changed-file` 不单独计覆盖、stdout 缺失/截断/表格/前后带非 JSON 文本不记录、多个 JSON 输出合并。

## 文件清单与源码布局

| 文件 | 作用 |
|---|---|
| `package.json` | bundle 清单：`dsh.bundle.patch`、`engines.dsh`、exports（`.`、locale、icon、package.json） |
| `cordis.patch.yml` | 插入 `arch-guard` 行，指向 `@local/dsh-arch-guard` |
| `index.js` | Host 入口：`Config`、`inject = ['tools']`、`apply()`（`ctx.tools.guard` + `tools/result` 全局监听 + HEAD 与工作树干净探测） |
| `lib/guard.js` | 纯状态机：`createSessionState`、`decide`、`handleToolResult`、`sessionKey`、重置、clean 放行与理由生成 |
| `lib/repowise-cli.js` | 纯解析：识别 bash 命令中的 `repowise context` / `repowise risk`，提取显式 target（不执行命令） |
| `lib/repowise-result.js` | 纯解析：从 MCP/CLI 结果提取 `targets` 映射，校验目标已解析或明确 excluded/private，返回可覆盖/跳过的目标 |
| `lib/shell.js` | 纯 shell 词法/命令分析：写目标提取、`git` 写子命令、`git commit` 检测、heredoc/`cd`/嵌套 shell |
| `lib/paths.js` | 路径归一化、覆盖匹配、`apply_patch` 解析 |
| `lib/config.js` | 默认配置、归一化、零依赖 Standard Schema 校验 |
| `locale/en.json`、`locale/zh.json` | 插件标题/描述/detail 路径 |
| `docs/DETAIL.md`、`docs/DETAIL.zh.md`、`docs/preview.svg` | 插件详情页单图与说明 |
| `icon.svg` | 36×36 原创盾牌勾选图标 |
| `test/*.test.mjs` | node:test 纯逻辑与 Host mock 测试（含 `cli-query.test.mjs`、`clean-git.test.mjs`） |

## 实机验证清单（需 lead 在 DSH 中完成）

1. `plugin_manager` `install_bundle` 成功，`application` 为 `applied`（或按返回的下一步处理）；`list_bundles` 出现 bundle、`list_plugins` 出现 `arch-guard` 行；`warnings` 为空。
2. 实际运行中 `exec.agent.id` 确实按会话隔离（本实现基于 0.4.1-alpha.1 源码的 `Agent.id = SessionId`），且 `tools/result` 能收到 `mcp__repowise__get_context`/`get_risk`、`ask_user_question`、`bash` 的结果（含 `run_code` 嵌套调用）。
3. `ctx.get('workingDirectory').get(session)` 在真实 profile 中可用并返回当前工作目录；`exec.host` 为空时能正确解析工作区根。
4. `Config` 在 DSH 中是否被识别为 Schemastery schema（`Config.listConfigs` 状态 `schema`）；若为 `unsupported`/`absent`，确认默认配置仍生效（功能不依赖内省）。
5. 实机验证：未查询写入被拒；`get_context` 目录/文件覆盖后放行；`get_risk(changed_files)` 放行；`apply_patch` 多文件；bash 常见写命令；`ask_user_question` 说明阻塞豁免；`git commit` 成功后重置；`run_code` 内嵌套写入被拦；子 agent 隔离；HEAD 变化兜底（可用 `run_code` 内 `git commit` 或外部终端提交）；工作树干净时 `git switch` / `git cherry-pick` 放行、脏工作树拒绝。
6. 结果校验实机验证：`get_context` 对不存在/被排除/未解析目标的返回与「覆盖语义」一致；查询不存在的路径后再写仍被拒；`repowise context <不存在路径> --format json` 退出 0 但目标未解析，仍被拒；`--format json` 的已解析目标放行；`tests/fixtures/<夹具>` 查询（excluded）后改夹具放行；`get_risk` 对被排除目标不授予覆盖。
6. 若实机报模块解析问题（仅当 `@deepseek-ai/schemastery` 不可解析时）；本插件会退化为零依赖 Standard Schema，仍应能激活；若整个插件未激活，查看 profile 诊断中 `@local/dsh-arch-guard` 的导入错误。
