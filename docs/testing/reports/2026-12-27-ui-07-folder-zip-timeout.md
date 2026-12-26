# 2026-12-27 UI-07：文件夹打包下载 120 秒超时用例 + 全量偶发失败修复

## 1. 范围与用户需求

用户要求把「文件夹打包下载」的 **120 秒超时分支** 做成真正可执行的用例。此前 [UI-07 规范](../../features/ui/interaction/UI-07.md) 只把它列为「未在集成场景中动态触发」的已知边界；代码已有 120 秒超时、错误态文案「压缩超时，请重试」与「关闭」按钮。

全量验收过程中又暴露了两处既有的浏览器测试偶发失败（ARC-06 下载目录碰撞、UI-05 长 TOC 粘性偏移断言），用户要求一并修复，避免 CI 不稳定。

本批次只改测试、规范与文档，**不改生产代码、不改真实 120 秒超时值、不改文案与动画**。新增 4 条浏览器断言，UI-07 由 60 条增至 **64** 条；功能分支矩阵由 1467 增至 **1468** 行。

## 2. 改动与测试映射

| 文件 | 改动 |
|---|---|
| [`tests/integration/ui/_interaction-07.mjs`](../../../tests/integration/ui/_interaction-07.mjs) | 新增 `folderZipTimeout` 场景，并在 `run()` 中排在取消/失败场景之后执行 |
| [`tests/unit/ui/interaction/ui_07_loading.rs`](../../../tests/unit/ui/interaction/ui_07_loading.rs) | 引入 `dirzip.ts` 静态契约，断言 `const ZIP_TIMEOUT = 120000;`（加在既有常量测试中，Rust 测试总数不变） |
| [`docs/features/ui/interaction/UI-07.md`](../../features/ui/interaction/UI-07.md) | 分支矩阵新增「文件夹 zip 超时」行；验证映射补充 120s 超时常量；已知边界更新为已动态覆盖 |
| [`tests/fixtures/ui/interaction/UI-07/README.md`](../../../tests/fixtures/ui/interaction/UI-07/README.md) | 补充超时用例数据、计时器缩短方式与动态内容说明 |
| [`tests/integration/archives/_browse-helpers.mjs`](../../../tests/integration/archives/_browse-helpers.mjs) | `browserDownload` 新增 `expected`：等待预期文件名，不再取目录里第一份完成文件；失败信息列出实际看到的文件 |
| [`tests/integration/archives/_browse-01.mjs`](../../../tests/integration/archives/_browse-01.mjs)、[`tests/integration/archives/_browse-06.mjs`](../../../tests/integration/archives/_browse-06.mjs) | 调用 `browserDownload` 时传入 `expected: 'sample.zip'` / `'docs.zip'` / `'sub.zip'` |
| [`tests/integration/ui/_shell-05.mjs`](../../../tests/integration/ui/_shell-05.mjs) | 在长 TOC 点击前等待 keep-active-visible 把列表稳定下来、目标链接可见；该断言失败时输出 `cardScroll`/`targetOffset`/`hash`/`active` 明细 |

### 2.1 测试怎么触发真实超时分支

`dirzip.ts` 里真实的 `ZIP_TIMEOUT` 是 120000 ms，等待真实 120 秒不合适。用例沿用 UI-07 导航 15s 超时测试的既有做法：

1. 在页面内包装 `window.setTimeout`：只把 `ms === 120000` 的计时器缩短为 **300 ms**，并记录生产代码确实请求了 `120000`；
2. 用 `setNetworkLatency(page, 1500)` 让 `prepare=1` 请求保持挂起，保证超时先于响应触发；
3. 真实点击 `a[data-zip]`（不 mock `dirzip` 业务函数，不调用内部 API）；
4. 超时后断言：`data-tone="error"`、文案「压缩超时，请重试」、按钮「关闭」且获得焦点、静态 error 图标、无 `.scene` 场景动画；
5. 恢复网络、等 320ms 确认错误卡片**不会自动消失**，再按 Esc 通过遮罩层关闭；
6. 断言页面记录到的计时器请求是 `[120000]`；真实 120000 由单元静态断言固定。

### 2.2 偶发失败修复

**ARC 浏览器下载取错文件。** `browserDownload` 原来以临时下载目录中第一份完成文件为准。Chrome 后台组件下载（`downloads.html` / `downloads.html (1).crdownload`，CRX 文件）有时会落入同一目录，导致 ARC-06 报 `expected "sub.zip", got "downloads.html"`。现在 helper 按调用方传入的 `expected` 文件名等待（ARC-01：`sample.zip` / `docs.zip`；ARC-06：`sub.zip`），无关文件不再影响选择；超时时错误信息会列出目录里实际看到的文件名。

**UI-05 长 TOC 点击偶发落空。** 滚到页底后 scroll-spy 会把 active 切到最后一项，React 的 keep-active-visible 副作用随后滚动 TOC 列表。测试此前在 active 一变化就调用 `link.scrollIntoView({ block: 'center' })` 立刻 `realClick`；该副作用可能在取点击坐标与按下鼠标之间再次滚动列表，造成点击落空或落在别处。现在先等最后一项在列表内可见（副作用已结算），再居中目标链接并等其可见，然后点击；探测失败时输出完整明细。产品滚动逻辑未改。

## 3. 环境

- macOS 27.2.1 arm64
- Rust 1.101.0（`rustc 1.101.0 (4fe83d837 2026-12-22)`）
- Node.js 22.23.5
- Google Chrome 159.0.8154.113（headless 真实浏览器）
- 目标二进制：`target/release/mirador`

## 4. 命令与结果

| 验证 | 结果 |
|---|---|
| `node tests/run-feature.mjs UI-07 --jobs 1`（连续 2 次） | 两次均 **64 passed / 0 failed**，17.2s；新增 4 条超时断言全部通过 |
| `cargo test --test unit_ui ui_07` | **5 passed / 0 failed**；含 `const ZIP_TIMEOUT = 120000;` 静态断言 |
| `node tests/run-feature.mjs ARC-01 ARC-06 --jobs 1`（修复后连续 2 次） | 两次均 **377 passed / 0 failed**（ARC-01 217、ARC-06 160） |
| `node tests/run-feature.mjs UI-05 --jobs 1`（修复后） | **21/21** 次通过（9 次并行压力 + 12 次并行压力） |
| 定向并行压力（2 轮：每轮 6 个 UI-05 + 3 个 ARC-06 并行） | **18/18** 通过 |
| `cargo fmt --all --check` | 通过 |
| `node tests/check-doc-links.mjs` | **1420** 条通过（第 5/6 次全量时为 1417；最终第 7 次全量已含本报告修复链接） |
| `node tests/check-feature-map.mjs` | 93 功能点 / **1468** 分支行 / 93 场景 |
| `node tests/check-code-standards.mjs` | 生产 135 文件 / 测试 266 文件 / 生产函数 1820；超限 0，与基线一致 |
| 全量 `bash tests/run-all.sh`（修复后连续 3 次） | **均为 exit 0，`ALL LOCAL CHECKS PASSED`**（第 5/6/7 次：119.7s / 117.4s / 119.6s） |
| Rust 单元/集成 | **578 passed / 0 failed / 9 ignored** |
| 功能集成 | **93 features / 9146 assertions passed / 0 failed / 0 zero-assertion** |
| 源码性能（100KB/1MB/10MB 文本、1MB Rust，第 7 次） | 142 / 133 / 164 / 90 ms，均在预算内 |
| 产物冒烟 | `PASS=7 FAIL=0` |

### 4.1 全量稳定性时间线

| 阶段 | 运行 | 结果 | 失败点 |
|---|---|---|---|
| 修复前 | run 1 | exit 1：9124 passed / 2 failed | ARC-06 下载目录碰撞 `downloads.html` |
| 修复前 | run 2 | **exit 0：9146 passed / 0 failed** | — |
| 修复前 | run 3 | exit 1：9145 passed / 1 failed | UI-05 长 TOC 粘性偏移偶发失败 |
| 修复前 | run 4 | exit 1：9124 passed / 2 failed | ARC-06 下载目录碰撞再次出现 |
| 修复后 | run 5 | **exit 0：9146 passed / 0 failed，`ALL LOCAL CHECKS PASSED`** | — |
| 修复后 | run 6 | **exit 0：9146 passed / 0 failed，`ALL LOCAL CHECKS PASSED`** | — |
| 修复后（最终状态） | run 7 | **exit 0：9146 passed / 0 failed，`ALL LOCAL CHECKS PASSED`**，1420 文档链接 | — |

- **UI-07 在全部 6 次全量中均为 64 passed / 0 failed**；UI-07 定向连续 2 次也为 64/64。超时用例本身稳定。
- ARC-06 修复后累计 8 次通过（2 次定向 + 6 次并行压力）；ARC-01 修复后 2 次通过。
- UI-05 修复后累计 21 次通过（含并行压力）；修复前单独复跑为 1 次通过、1 次失败。
- 第 5/6 次全量时 `check-doc-links` 为 1417（当时本报告尚未补充修复文件链接）；补链后单独复查为 1420，随后第 7 次全量在最终文档状态再次通过（1420 文档链接），功能与断言数不变。

完整输出见证据目录。

## 5. 证据

证据目录：[`docs/testing/evidence/2026-12-27/ui-07-zip-timeout/`](../evidence/2026-12-27/ui-07-zip-timeout/)。

- [ui-07-timeout.txt](../evidence/2026-12-27/ui-07-zip-timeout/ui-07-timeout.txt)：UI-07 定向 64 条断言明细与 `unit_ui ui_07` 5 项通过记录。
- [run-all-summary.txt](../evidence/2026-12-27/ui-07-zip-timeout/run-all-summary.txt)：最终状态第 7 次全量验收摘要（exit 0 / 93 features / 9146 assertions / 1420 doc links / ALL LOCAL CHECKS PASSED）。
- [stability-reruns.txt](../evidence/2026-12-27/ui-07-zip-timeout/stability-reruns.txt)：修复前 4 次全量、修复内容、修复后 3 次全量与 ARC/UI 定向压力复跑的实测记录。
- [ui-07-zip-timeout-evidence.json](../evidence/2026-12-27/ui-07-zip-timeout/ui-07-zip-timeout-evidence.json)：命令、结果、计时器加速参数、偶发失败修复与稳定性说明。

本批次无 UI 布局/文案变化，未新增截图或 GIF；动态证据来自真实 Chrome 对加载卡片 DOM、焦点、动画与错误态保持行为的断言，以及全量与压力复跑记录。

## 6. 已知边界与未覆盖项

- **不等待真实 120 秒**：集成测试把 120000ms 计时器在测试页内缩短为 300ms 并挂起 `prepare`；真实值由 `ui_07_loading` 单元静态断言固定，其他 120000ms 计时器不受影响。
- **超时只覆盖客户端分支**：断言中止 `prepare` 后的 error 卡片行为；客户端中止后服务端临时 ZIP/token 的最终处理不在本用例断言范围内（生产逻辑未改）。
- **`browserDownload` 依赖预期文件名**：调用方传 `expected` 后，下载名需与 Content-Disposition 给出的名字一致；若未来下载名规则变化，需同步更新调用方。未传 `expected` 时仍回退到第一份完成文件，本仓库当前调用点均已传入。
- **UI-05 修复只改测试同步**：等待的是产品已有的 keep-active-visible 行为；若未来滚动/布局逻辑改动，这些等待条件可能需要调整，产品滚动落点逻辑与断言本身未变。
- 未改生产代码、未改 `dirzip.ts` 的 120s 值、文案、取消与错误态行为。
