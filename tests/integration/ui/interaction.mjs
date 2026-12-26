// UI interaction and degradation scenarios (UI-06..UI-11).
//
// Each scenario lives in an underscore-prefixed sibling helper (ignored by the
// runner and the feature map) so every file stays under the test size limit.
import { run as run06 } from './_interaction-06.mjs';
import { run as run07 } from './_interaction-07.mjs';
import { run as run08 } from './_interaction-08.mjs';
import { run as run09 } from './_interaction-09.mjs';
import { run as run10 } from './_interaction-10.mjs';
import { run as run11 } from './_interaction-11.mjs';

export const features = [
  { id: 'UI-06', title: '导航浮层、更多/信息菜单、层叠与焦点', async run(t, ctx) { await run06(t, ctx); } },
  { id: 'UI-07', title: 'Loading 遮罩、场景、生命周期与导航 loading', async run(t, ctx) { await run07(t, ctx); } },
  { id: 'UI-08', title: '无 JS 与 app.js 失败降级', async run(t, ctx) { await run08(t, ctx); } },
  { id: 'UI-09', title: '可访问性、键盘、减少动态效果与打印', async run(t, ctx) { await run09(t, ctx); } },
  { id: 'UI-10', title: '字体、图标、资产按需加载、压缩与零外链', async run(t, ctx) { await run10(t, ctx); } },
  { id: 'UI-11', title: '文案与信息架构', async run(t, ctx) { await run11(t, ctx); } },
];
