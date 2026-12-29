// UI shell scenarios: UI-01..UI-05 and UI-13.
//
// Each scenario lives in `_shell-0N.mjs` (helper modules are skipped by the
// feature runner and the feature-map check) and is aggregated here.
import { runUi01 } from './_shell-01.mjs';
import { runUi02 } from './_shell-02.mjs';
import { runUi03 } from './_shell-03.mjs';
import { runUi04 } from './_shell-04.mjs';
import { runUi05 } from './_shell-05.mjs';
import { runUi13 } from './_shell-13.mjs';

export const features = [
  { id: 'UI-01', title: '页面外壳、顶栏、面包屑、主岛与 PageHead', async run(t, ctx) { await runUi01(t, ctx); } },
  { id: 'UI-02', title: '响应式断点、移动折叠与触屏', async run(t, ctx) { await runUi02(t, ctx); } },
  { id: 'UI-03', title: '固定主岛、内部滚动、自定义滚动条与回顶', async run(t, ctx) { await runUi03(t, ctx); } },
  { id: 'UI-04', title: '主题、六色板与外观浮层', async run(t, ctx) { await runUi04(t, ctx); } },
  { id: 'UI-05', title: 'TOC 三形态、scroll-spy 与细轨', async run(t, ctx) { await runUi05(t, ctx); } },
  { id: 'UI-13', title: '多根选择页、响应式断点与完整根名提示', async run(t, ctx) { await runUi13(t, ctx); } },
];
