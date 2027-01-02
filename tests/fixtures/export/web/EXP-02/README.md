# EXP-02 · PNG/PDF 导出与打印样式

规范：[`docs/features/export/web/EXP-02.md`](../../../../../docs/features/export/web/EXP-02.md)。

## 覆盖分支

- PNG：真实 Blob 下载、`image/png` 魔数、2x 尺寸、白底与当前色板浅色 token（深色页面仍是浅色导出）、图片重画（`red.png` 像素）、文件名（CJK/空格、`.markdown` 词干）、`.is-done` 500ms 锁与恢复。
- 图片加载无固定超时：在临时副本中注入慢图并暂停其请求，PNG 保持等待超过 3 秒且不下载，可取消后重试；缺失图片（`media.md`）走 load-error 后弹出缺图确认。
- 缩放降级：集成场景在临时 root 中生成 `mid.md`（≈8k 高）/ `tall.md`（≈11k 高）/ `huge.md`（≈55k 高），验证 1.5x/1x 降级以及超长文档 toast「文档太长，请改用导出 PDF」；`MAX_SCALE=2`、`MAX_SIDE=16000`、`MAX_AREA=120000000` 由跨层契约脚本与 `_web-pure.mjs` 纯函数行为断言覆盖。
- PNG 宽表：`wide-table.md`（12 列，实际宽 > 正文）导出前按共享列宽重算；画布加宽到表格完整宽度，右侧扩展区域有表格内容，不裁列。
- 导出 loading 卡片：居中全屏遮罩、`正在导出… N%`、阶段文案（如「等待图片」「编码图片」，80ms 合并下用挂起慢图与延迟编码观察）、数值进度单调不回退、detail 单行截断（≤72 码点 + `…`）且卡片/进度条位置稳定、按钮禁用与完成恢复；打印媒体下 loading 隐藏。
- PDF：`#export-pdf` 调用 `window.print()`；`Page.printToPDF` 生成 `%PDF-`；打印媒体隐藏顶栏/面包屑/导航/岛头/TOC/媒体/回顶/滚动条/代码条/loading，强制浅色白底，宽表 fixed、列宽重置 + `overflow-wrap:anywhere` + 不裁列，长 URL 折行，代码/引用/图片/表格行避免跨页；目录、错误页打印保留内容并隐藏外壳。表格打印规则与预览/离线导出共用 `tables.css`。

## 动态生成

- 集成场景向夹具副本写入 `mid.md`、`tall.md`、`huge.md`（长正文）与 `slow.png` 请求拦截；不写入仓库。
- 宽表 `jdbc-table.md` 复制自旧导出样例并规范化；`wide-table.md` 为 12 列 PNG 宽表夹具；`red.png` 为 40×40 纯红 PNG。

## 运行

```bash
cargo test --test unit_export exp_02
node tests/run-feature.mjs EXP-02
```
