// SRC-01..SRC-04: source and text pages.
//
// Each feature has one scenario backed by its own fixture root. The feature
// modules under `_view-*.mjs` hold the assertions; this file only declares the
// scenarios so the runner and feature-map checker can discover them.
import { runSrc01 } from './_view-src01.mjs';
import { runSrc02 } from './_view-src02.mjs';
import { runSrc03 } from './_view-src03.mjs';
import { runSrc04 } from './_view-src04.mjs';

export const features = [
  {
    id: 'SRC-01',
    title: '源码页入口、页头、操作与行号/行锚点',
    async run(t, ctx) {
      await runSrc01(t, ctx);
    },
  },
  {
    id: 'SRC-02',
    title: '大文件分块、Worker 高亮与软换行',
    async run(t, ctx) {
      await runSrc02(t, ctx);
    },
  },
  {
    id: 'SRC-03',
    title: '超大文件轻量模式',
    async run(t, ctx) {
      await runSrc03(t, ctx);
    },
  },
  {
    id: 'SRC-04',
    title: '查找、复制、下载、minimap 与滚动条',
    async run(t, ctx) {
      await runSrc04(t, ctx);
    },
  },
];
