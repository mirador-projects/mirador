---
id: PLG-07
fixture: tests/fixtures/plugins/format/PLG-07
unit: tests/unit_plugins.rs::format::plg_07_format_contract_errors
integration: tests/integration/plugins/format.mjs
---

# PLG-07 /_format 契约、系统格式化与错误分类

## 行为

内部路由 `/_format` 只处理带 `__mirador=format` 标记的 `POST`：

- 无标记时按普通文件路径走正常路由（GET 缺失即 404；非 GET/HEAD 方法按路由方法错误处理）；带标记但方法不是 POST → 405 文本「这个操作暂时不支持」。
- 请求体经 `axum::body::to_bytes` 限制 33 MiB；超过 → 413「请求体过大」。JSON 解析失败或缺少必填字段 → 400「请求格式不正确」；`provider` 未知 → 400「找不到对应的格式化器」；provider 引擎不是 System（浏览器 Prettier）→ 400「该格式化器在浏览器端运行」。
- 内容长度限制：`max_preview > 0` 时取 `min(max_preview, 32 MiB)`，否则取硬上限 32 MiB；超过 → 413「文件超过预览上限，无法格式化」。注意请求体 33 MiB 上限先于内容限制生效。
- 成功 → 200 `text/plain` 返回格式化文本；失败 → 422 `application/json`，固定 `{kind, message, hint}` 三个字段，原始 stderr 绝不外泄。

`execute_format_provider` 对 System provider 执行：获取共享 `FormatGate`（`max_concurrency` 信号量 + `max_output_bytes` 上限）；`try_acquire` 失败立即 `busy`（不排队）；创建临时目录作为 cwd；`env_clear()` 后仅注入 `PATH`/`HOME`（+ Windows `SystemRoot`）、`NO_COLOR=1`、`TERM=dumb`、`CLICOLOR=0` 与该 provider 的 `env`；stdin 写入内容；在预算内等待并收集 stdout/stderr，超时则失败并由 `kill_on_drop` 终止子进程；非零退出按 stderr 分类；stdout 超过输出上限 → `output`；非 UTF-8 → `invalid`；若 stdin 写入失败且 stdout 为空 → `invalid`。**预算来源**：外部 manifest 使用可配置的固定 `timeout_ms`（缺省 5000、clamp 100–60000）；PATH 探测的系统工具使用 `system_formatter_timeout_ms(content)`（`8000 + 2000 × ceil(chars / 262144)`，封顶 `30000` ms；chars 按字符数计）。浏览器不再设置自身超时，只通过取消中止请求。

失败分类（`kind` → message / hint）：

- `busy`：当前有格式化任务正在进行。/ 请等当前任务完成后再试。
- `timeout`：格式化超时（N ms）。/ 文件可能过大，或格式化器没有响应。
- `output`：格式化输出超过上限（X）。/ 可在设置页调高「格式化输出上限」。
- `invalid`：格式化器返回了无法识别的内容。/ 可在设置页更换格式化器。
- `unavailable`：格式化器无法启动。/ 请在设置页确认工具路径可用，或更换其他格式化器。（浏览器 engine 被服务端调用时也归为 unavailable，文案「该格式化器在浏览器中运行。/ 请使用页面上的格式化操作。」）
- `incompatible`：当前格式化器的语言版本与这个文件不匹配。/ 可在设置页选择兼容该语言版本的格式化器。
- `offline`：格式化器尝试联网获取配置，已被阻止。/ 请改用不需要联网的格式化器。
- `parse`：当前格式化器无法解析这个文件。/ 文件可能使用了它暂不支持的语法或版本。
- `unknown`：格式化器没有返回结果。/ 可在设置页检查工具配置。

stderr 分类为：含 `let chains`/`unsupported edition`/`edition`/`unsupported rust` → incompatible；含 `host is not trusted`/`network is unreachable`/`schema catalog`/`failed to fetch` → offline；含 `error`/`expected`/`unexpected`/`parse`/`syntax` → parse；其余 unknown。`fallback_args`（当前只有 rustfmt 的 `--emit stdout --edition 2021`）仅在失败可重试（非 timeout/output/busy/unavailable）且还有尝试次数时执行；全部失败返回**第一个**失败。`{filename}` 在参数中全部替换为 basename，空文件名回退 `source.txt`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 方法与标记 | GET（带/不带标记）、POST（不带标记）、非 POST（带标记） | 未标记 GET `/ _format` 404；未标记 POST 405；带标记 GET 405「这个操作暂时不支持」 | 集成 |
| 请求校验 | 非 JSON、缺 provider、未知 provider、Prettier provider | 400 分别给出「请求格式不正确」「找不到对应的格式化器」「该格式化器在浏览器端运行」 | 集成 |
| 成功响应 | echo provider、带嵌套文件名 | 200 `text/plain`；内容原样；`{filename}` 只传 basename | 集成 |
| 内容上限 | `--max-preview 64`，内容 65/8 字节 | 65 → 413「文件超过预览上限，无法格式化」；8 → 200 | 集成 |
| 硬上限与 body | `--max-preview 64M`：32 MiB+1 内容 / 33 MiB+1 body | 前者 413 preview 文案；后者 413「请求体过大」 | 跨层契约脚本 + 集成 |
| 输出上限 | `--format-max-output-bytes 8`：8/9 字节 stdout | 8 通过；9 → 422 `output` + 包含 8 字节的上限文案 | 单元（独立输出上限测试）+ 集成 |
| 并发 gate | 并发 1 时持有一个慢请求再发第二个 | 立即 422 `busy`，不排队；首个请求完成后正常返回 | 单元（独立 busy gate 与双槽并发测试）+ 集成 |
| 超时 | manifest `timeout_ms=100` + 2 秒休眠 | 约 100ms 返回 422 `timeout`，消息「格式化超时（100 ms）。」；子进程被杀 | 单元（独立超时测试）+ 集成 |
| 失败分类 | parse/offline/incompatible/unknown/invalid/unavailable | 422 JSON 三字段与文案精确匹配；响应不含原始 stderr/工具名/敏感串 | 单元（按错误类别/分支各自独立，含浏览器 provider 的 unavailable）+ 集成 |
| 系统工具预算 | 空内容 / 256KiB / 256KiB+1 / 足够大内容 | `system_formatter_timeout_ms` 分别为 8000 / 10000 / 12000 / 30000 ms；外部 manifest 的固定 `timeout_ms` 不受影响 | 单元 |
| 请求/响应字段与客户端解析 | 服务端 `/_format` 与 `web/src/format.ts` | 请求字段 `provider`/`filename`/`content`、POST + 同源 + `__mirador=format`、422 字段 `kind`/`message`/`hint` 与客户端解析/取消中止一致 | 单元（`FormatFailure` 序列化）+ 集成 |
| 重试策略 | rustfmt 2024 失败回退 2021；output/timeout/unavailable 不重试；invalid/parse 可重试 | 回退成功输出；不可重试只执行一次；全部失败返回首个失败 | 单元（成功回退、全失败保首因、不可重试、invalid 重试各自独立）+ 集成 |
| 执行沙箱 | 泄漏环境变量、cwd、NO_COLOR、工具 env | 临时 cwd；泄漏变量为空；PATH/HOME 保留；NO_COLOR=1/TERM=dumb/CLICOLOR=0；provider 显式 env 生效，无工具 env 时不注入 `TOMBI_OFFLINE` | 单元（cwd/env 与 `{filename}` 各自独立；内置 tombi/rustfmt 的参数与环境规格归 PLG-03） |

## 验证映射

- 夹具：[`tests/fixtures/plugins/format/PLG-07/README.md`](../../../../tests/fixtures/plugins/format/PLG-07/README.md)（`data.json`、`sample.txt`、`sample.sh`、`sample.rs`；假格式化器与 manifest 动态生成）。
- 单元测试：`tests/unit_plugins.rs::format::plg_07_format_contract_errors`（`tests/unit/plugins/format/plg_07_format_contract_errors.rs`）：stderr 分类按 parse/offline/incompatible/unknown 各自独立并校验脱敏，invalid/unavailable（缺失命令、浏览器 provider）各自独立；输出上限、超时、busy gate、双槽并发各自独立；`system_formatter_timeout_ms` 预算边界（8000/10000/12000/30000）独立；fallback 按成功回退、全失败保首因、output/timeout/unavailable 不可重试、invalid 可重试各自独立；临时 cwd 与最小环境（含无工具 env 时不注入 `TOMBI_OFFLINE`）和 `{filename}` basename/空文件名回退各自独立；`FormatFailure` 序列化固定恒为 `kind`/`message`/`hint` 三字段。
- 集成测试：`tests/integration/plugins/format.mjs` 的 `PLG-07`：真实二进制验证方法/标记/JSON 字段、成功与 422 分类、busy、超时、rustfmt 回退、max-preview/输出上限/硬上限/body 上限区分；body 上限用 `node:http` 原始请求分阶段发送以避开提前关闭连接的 TCP RST 竞态。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 的 PLG-07 组（A7 收敛后 1 项）只固定 33 MiB 请求体与 32 MiB 内容硬上限，防止资源上限静默放宽；`/_format` 路由挂载与 `format` 标记、仅 POST、请求字段 `provider`/`filename`/`content`、422 失败字段 `kind`/`message`/`hint` 与 `web/src/format.ts` 的 POST/同源/失败字段校验/取消中止由 PLG-07 HTTP 与浏览器集成覆盖。
- 实现入口：[`src/http/format_route.rs`](../../../../src/http/format_route.rs)（`format_source`）、[`src/domain/plugin/format.rs`](../../../../src/domain/plugin/format.rs)（`execute_format_provider`、`run_system_formatter`、`apply_formatter_env` 共享沙箱环境、`FormatFailure`）、[`src/domain/plugin/mod.rs`](../../../../src/domain/plugin/mod.rs)（`FormatGate`）、[`web/src/format.ts`](../../../../web/src/format.ts)（客户端请求与失败解析）。

## 实现入口

- `format_source`：标记/方法/body/JSON/provider/内容限制/响应构造。
- `execute_format_provider`：gate、临时 cwd、fallback 循环、`{filename}` 替换与失败首因。
- `run_system_formatter`：`Command` 配置、stdin 写入与超时、stdout 上限、非 UTF-8 判定。
- `FormatFailure::{from_stderr,busy,timeout,output_too_large,invalid_output,unavailable,unknown}`：分类与产品文案。
- `FormatGate::new`：并发信号量与输出上限（`FormatLimits`）。

## 行为边界

- **并发 gate 是立即拒绝**：`FormatGate` 使用 `try_acquire`，没有 5ms 等待/重试；槽位占满时当次请求立刻返回 `busy`，不会排队或等待前一个完成。旧描述里的「5ms」在当前实现中不存在（实测立即返回）。
- **瞬态 spawn 忙会短暂重试**：系统格式化器启动遇到 `ExecutableFileBusy`（Linux 上刚写入或仍被打开的可执行文件会返回 `ETXTBSY`）、`Interrupted` 或 `WouldBlock` 时，最多重试 9 次 × 10ms；仍失败才归 `unavailable`。`NotFound`/权限等其余启动错误不重试；`fallback_args` 语义不变（`unavailable` 不触发回退）。定向测试 `formatter_output_survives_a_transiently_open_executable` 在 Linux 覆盖该窗口，macOS 走直接成功路径。
- **两个 400 文案不同**：非 System provider 经 `/_format` 直接检查时为「该格式化器在浏览器端运行」；若绕过检查直接调用 `execute_format_provider` 则是 `unavailable`「该格式化器在浏览器中运行。……」。前端正常不会触发后者。
- **stderr 分类是关键词启发式**：同一 stderr 同时命中多类时按 incompatibility → offline → parse → unknown 的顺序归并（edition 优先于 error）；未命中的报错归为 unknown。分类只影响文案与前端动作，不会重试业务错误（只有 fallback 参数会重试可重试类）。
- **输出上限按 stdout 字节数**：等于上限通过，超过 1 字节即失败；错误消息用 `size_label`（如 8 → 「8 字节」，32M → 「32 MB」）。stdin 写入失败但 stdout 非空时仍按 stdout 判定（不额外报 invalid）。
- **body/内容边界**：body 由 axum 在 33 MiB 拦截，内容限制在解析后检查，所以 32 MiB–33 MiB 的内容会命中 hard/`max_preview` 文案，超过 33 MiB 的 body 命中「请求体过大」。当 `max_preview > 32 MiB` 时实际内容上限仍是 32 MiB；`max_preview = 0` 也使用 32 MiB 硬上限。
- **静态源码契约边界**：`format_source` 的方法/校验分支与方法名、错误文案位置不再逐字断言；源码契约只保留 33 MiB/32 MiB 内容上限，路由/标记/请求与响应字段/客户端请求由 PLG-07 集成真实请求覆盖，状态码/文案/分类/并发/超时/回退/沙箱行为由本页单元与集成覆盖。
- **超限 body 的响应可能被 RST 丢弃**：服务端在 extractor 达到 33 MiB 时立即返回 413 并停止读取/关闭连接；若客户端此时仍在发送，内核未读数据会触发 TCP RST，客户端可能只看到 `fetch failed`/`EPIPE` 而拿不到 413。服务端文案与状态码本身是确定的；集成测试先送满 33 MiB、待服务端吸收后再补 1 字节，以稳定观察该 413。
- 超时只到毫秒精度且不重试；外部 manifest 的超时固定、系统工具按 8–30 秒动态预算；`kill_on_drop` 依赖子进程句柄释放，无法在单元测试里直接断言信号类型，自动化以「响应在超时附近返回且后续尝试计数为 1」验证未重试/未等待完整休眠。系统工具预算公式由 `system_formatter_timeout_ms` 单元边界测试覆盖；浏览器取消会中断请求，由 PLG-06/PLG-08 浏览器场景验证。
- 系统格式化器执行时 cwd 是 `tempfile::tempdir()` 创建的临时目录（每次请求一个），测试无法预知具体路径；环境变量白名单意味着代理、locale、自定义工具 env 不会继承，只有 provider 显式 `env` 与 tombi 内置 `TOMBI_OFFLINE=true` 可见。通用执行环境契约（临时 cwd、env 白名单、`{filename}` basename 与空文件名回退）的单元断言归 PLG-07（吸收原 PLG-03 `manifest_execution_*` 中的等价断言）；PLG-03 单元保留 manifest 命令解析/参数透传与内置 tombi env、rustfmt 回退，manifest `{filename}` 的集成断言保留在 PLG-03 场景。
- manifest 没有 `fallback_args`；只有 rustfmt 系统工具有 2021 回退。自定义 manifest 若需多尝试只能拆多个 provider/候选链。
- 内容保持门拒绝（前端 `preservesContent`/Worker `content` 错误）不是 `/_format` 失败：服务端仍返回 200 文本，由浏览器侧判定并显示内容失败弹窗（见 PLG-09）；本页的失败分类只覆盖服务端执行与校验错误。
