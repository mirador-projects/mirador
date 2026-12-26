// Export category integration scenarios (EXP-01..EXP-05).
//
// Each scenario lives in an underscore-prefixed sibling helper (ignored by the
// runner and feature map) so every file stays under the test size limit.
import { run as run01 } from './_web-01.mjs';
import { run as run02 } from './_web-02.mjs';
import { run as run03 } from './_web-03.mjs';
import { run as run04 } from './_web-04.mjs';
import { run as run05 } from './_web-05.mjs';

export const features = [
  { id: 'EXP-01', title: '导出入口、按钮、菜单与权限', async run(t, ctx) { await run01(t, ctx); } },
  { id: 'EXP-02', title: 'PNG/PDF 导出与打印样式', async run(t, ctx) { await run02(t, ctx); } },
  { id: 'EXP-03', title: '单文件 HTML：资源内嵌、主题字体与离线运行', async run(t, ctx) { await run03(t, ctx); } },
  { id: 'EXP-04', title: '单文件 HTML：链接文档递归、部分确认与复制反馈', async run(t, ctx) { await run04(t, ctx); } },
  { id: 'EXP-05', title: '离线包导出、token 与安全边界', async run(t, ctx) { await run05(t, ctx); } },
];
