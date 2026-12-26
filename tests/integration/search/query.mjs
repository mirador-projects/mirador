// Search category scenarios (SCH-01..SCH-05).
//
// Each scenario lives in an underscore-prefixed sibling helper (ignored by the
// runner and the feature map) so every file stays under the test size limit.
import { run as run01 } from './_query-01.mjs';
import { run as run02 } from './_query-02.mjs';
import { run as run03 } from './_query-03.mjs';
import { run as run04 } from './_query-04.mjs';
import { run as run05 } from './_query-05.mjs';

export const features = [
  {
    id: 'SCH-01',
    title: '入口、范围、扫描与名称/内容匹配',
    browser: false,
    async run(t, ctx) { await run01(t, ctx); },
  },
  {
    id: 'SCH-02',
    title: '当前目录优先、排序与分组',
    browser: false,
    async run(t, ctx) { await run02(t, ctx); },
  },
  {
    id: 'SCH-03',
    title: '分批扫描、游标、限制与继续搜索',
    browser: false,
    async run(t, ctx) { await run03(t, ctx); },
  },
  {
    id: 'SCH-04',
    title: '计数、截断、空态与无 JS',
    async run(t, ctx) { await run04(t, ctx); },
  },
  {
    id: 'SCH-05',
    title: '结果链接、行定位与搜索交互',
    async run(t, ctx) { await run05(t, ctx); },
  },
];
