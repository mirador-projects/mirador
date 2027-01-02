# 2027-01-02 反馈原型：打包预检确认 · 媒体不支持/失败提示 · 源码行号反选

> **状态**：原型已确认（用户 2027-01-02：看起来没什么问题；补充「正在检查文件夹」的取消必须同步取消后端）。随后已按确认方案实现；同日追加反馈：媒体提示移除独立背景与边框，与媒体舞台背景融为一体（原型 CSS 与截图已同步）。本目录仅保留原型资产，不参与产品运行与测试。
> **审阅入口**：[index.html](index.html)。
> **范围**：原型阶段只新增本目录；实现阶段的产品代码 / 测试 / 规范 / 夹具改动见第 3 节映射与对应功能规范。

## 1. 怎么审阅

四个审阅页（另有总览 `index.html`）都是纯静态 HTML/CSS/JS（无构建、无外部请求；字体与 app.css 拷贝自当前仓库），底部审阅条可切状态与深色；截图模式加 `?capture=1` 会隐藏审阅条。截图由 `node docs/research/2027-01-02-feedback-prototypes/tools/capture.mjs` 重新生成（真实 Chrome for Testing + CDP 视口模拟，390px 为真实移动视口）。

| 看什么 | 打开 | 关键状态 |
|---|---|---|
| 打包预检确认 | [folder-zip-precheck.html](folder-zip-precheck.html) | 确认窗 / 检查中 loading / 压缩中 loading / 长列表（内部滚动）；深色与 390px |
| 媒体查看器提示 | [media-notice.html](media-notice.html) | 类型不支持 / 加载失败 / 图标行（目录行图标保持现状）；深色与 390px |
| 源码页行号反选 | [source-line-toggle.html](source-line-toggle.html) | 已选中（蓝条 + #L4）/ 反选后（无蓝条、地址栏净） |
| Markdown 渲染页现状 | [markdown-line-ref.html](markdown-line-ref.html) | 无可点行号；#L 高亮 2.4 秒自动消失、地址栏保留 hash、刷新仍定位（本次不改） |

截图清单（`shots/`）：`folder-confirm-1440`、`folder-confirm-390`、`folder-confirm-dark-1440`、`folder-checking-1440`、`folder-compress-1440`、`folder-long-1440`、`media-unsupported-1440`、`media-unsupported-390`、`media-unsupported-dark-1440`、`media-failed-1440`、`media-rows-1440`、`source-selected-1440`、`source-deselected-1440`、`source-selected-390`、`markdown-ref-1440`。

## 2. 已确认的行为与文案

### 打包下载（文件夹 zip）

1. 点击文件夹打包 → **先检查**（只遍历识别会被跳过的条目，不压缩、不读文件内容）：「正在检查文件夹…」+「取消」。
2. 有跳过项 → 弹确认窗：标题「部分文件未打包」，说明「以下 N 个文件未能加入压缩包，其余内容不受影响。」；列表（`role="list"`、`aria-label="未打包的文件"`）逐项显示相对路径 + 原因「链接文件」/「特殊文件」（全量、不封顶；列表区内部滚动）；按钮「取消」「继续下载」；初始焦点在弹窗容器，Esc / 点遮罩 = 取消；关闭后焦点回到触发的打包链接。
3. 点「取消」→ 不下载、不显示错误；点「继续下载」→ 进入原「正在压缩文件夹…」loading → 准备 zip → 触发下载；无跳过项 → 直接进入原流程；下载发起后不再弹第二窗。
4. **同步取消**：检查中取消会 abort check 请求；后端预检使用与打包相同的取消标记，在条目边界停止遍历、释放 Package 任务名额，并记录 `directory_zip_check: 请求已取消（客户端断开）`；不进入 prepare、不下载。前端检查/压缩两阶段都可取消；响应竞态用 run 序号守卫。自动化以取消日志早于完整遍历耗时证明在条目边界停止（而非跑完整棵树）。
5. 跳过规则与打包完全一致：软链接（文件/目录，不跟随不递归）→ 链接文件；FIFO/socket/设备等非常规条目 → 特殊文件。读取/遍历/压缩错误仍按现有整包失败处理，不伪装成跳过项。直出 `?download=zip` 与 HEAD 行为不变；离线导出不参与。

### 媒体查看器

- 图标保持现状（不按图标判断支持性；目录/导航图标不变）。
- 图片/音视频类文件不在查看器支持格式内 → 舞台内居中提示（无独立背景、边框或圆角，直接落在舞台背景上；仅图标圆底保留 M3 容器色）：info 图标 +「暂不支持预览这种文件类型」/「可以下载后使用其他应用打开。」（`role=status` / `aria-live=polite`）。
- 支持格式加载/解码失败（坏文件、编码不支持、外链图片失败等）→ error 图标 +「无法预览这个文件」/「文件可能已损坏，或使用了当前浏览器不支持的格式。」（`role=alert`）；原生媒体元素保留挂载、视觉隐藏，切换条目后提示重置。
- 媒体内容在就绪前（图片解码完成、音视频元数据就绪）不显示；坏文件直接出现提示，不先闪出默认尺寸视频黑框、破图或音频卡片；直接打开坏文件也稳定显示提示。
- 提示不自动消失、不自动聚焦、不叠第二个 dialog；工具条/关闭/焦点归还/播放列表规则不变（不支持项与支持媒体共用播放列表、计数、上一项/下一项、PageUp/PageDown；导航入口仍单条）。
- 保留行内下载、忽略区、修饰键/中键直达原文件、无 showModal 回退；直接 URL 仍由浏览器原生处理。

### 源码页行号反选

- 再次点击当前持久普通行号：`preventDefault` → 清范围目标 → `history.replaceState` 去掉地址栏 hash（保留 `?raw=1` 等 query 与 history.state；不刷新、不新增历史、不调用 back）→ 清蓝条/行号高亮与计时；滚动位置与焦点不变。
- 覆盖普通源码、分块源码、小/大格式化视图；未命中（其他行号、修饰键、中键）放行原生行为。
- 搜索范围目标 `#L<n>C<a>-<b>` 保持一次性；Markdown 渲染页保持现状（无点击行号；现有高亮 2.4s、hash 保留、刷新定位）；轻量源码无锚点不适用。
- 格式化是临时视图、刷新回原文；刷新后 `#L<n>` 按原文行号解析：原文存在的行照常定位，格式化后新增的行号（如单行 `format.json` 格式化后的第 4 行）越界不定位。

## 3. 实现映射（已按此落地）

- 打包：`src/http/dirzip.rs`（check 预检接口 + 跳过判定共享 + Cancellation/准入）、`src/http/routing.rs`（归档繁忙时 check 也转 busy JSON）、`web/src/islands/dirzip.ts`、`web/src/styles/base.css`；规范 BRW-05/ARC-04/ARC-06/UI-07/SEC-11，四件套与 UI-07/BRW-05 浏览器场景、`_server-cancel.mjs`。
- 媒体：`src/http/media_files.rs`（`media_open_kind`，不改 `file_types.rs`）、`src/http/browse/rows.rs`、`src/http/nav.rs`、`web/src/contracts/media-contract.ts`、`web/src/islands/media.tsx`（就绪门控）、`web/src/islands/media/notice.tsx`（共享提示与按访问代次的就绪/失败状态）、`web/src/icons.tsx`、`web/src/styles/media.css`（就绪/失败隐藏、无背景提示）；规范 MED-01/02/03、BRW-02/07/08、MD-05、UI-09、`docs/architecture.md`。
- 源码：`web/src/islands/source/line-toggle.ts`（行号点击委托，清除 `:target` 时同位置替换当前行号节点）、`web/src/islands/source/target-range.ts`（`clearPlainLineTargetHash`）、`web/src/islands/source-highlight.ts`、`web/src/islands/source.ts`；规范 SRC-01/02/03/04、PLG-06、MD-06、BRW-10/12；无新增视觉/服务端改动。格式化临时性与刷新锚点边界已写入 PLG-06/SRC-04，并由 SRC-04 `_view-src04.mjs` 覆盖。
- UI-11 文案清单已统一同步；原型文件不参与产品运行与测试。

## 4. 原型资产说明

- `assets/app.css` 拷贝自当前 `web/dist/app.css`，仅把字体 URL 改为本地 `assets/fonts/*`，并移除原型未使用的全量字体 face（UI 子集已含所有使用图标）。
- `assets/proto.css` 仅含审阅条、URL 标注、新确认窗与提示样式（提示直接落在舞台背景上，无独立背景/边框）；`assets/proto.js` 仅含状态/深色切换与截图辅助。
- 基础页面 DOM 由当前 release 二进制对本地临时演示根（`资料库 / 项目资料`）真实渲染后静态化；不支持媒体行按当前 `media_open_kind` 规则带 `data-media="unsupported"`/`data-media-src`/`data-media-name` 且不设 `data-loading-scene`（`media-notice.html` 的脚本只做旧原型兜底）；示例跳过项 `latest`/`old-link`/`pipe.fifo` 与长列表为原型演示数据。
- 原型不加载产品 `app.js`，不复现真实后端逻辑；交互仅用于审阅状态与视觉。
