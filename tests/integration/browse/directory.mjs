// BRW-01..BRW-06: directory browsing integration scenarios.
import { runBrw01 } from './_directory-01.mjs';
import { runBrw02 } from './_directory-02.mjs';
import { runBrw03 } from './_directory-03.mjs';
import { runBrw04 } from './_directory-04.mjs';
import { runBrw05 } from './_directory-05.mjs';
import { runBrw06 } from './_directory-06.mjs';
import { runBrw09 } from './_directory-09.mjs';

export const features = [
  {
    id: 'BRW-01',
    title: '目录列表、排序与行布局',
    async run(t, ctx) {
      await runBrw01(t, ctx);
    },
  },
  {
    id: 'BRW-02',
    title: '目录行交互、更多菜单与文件图标',
    async run(t, ctx) {
      await runBrw02(t, ctx);
    },
  },
  {
    id: 'BRW-03',
    title: '空目录四态与读取边界',
    async run(t, ctx) {
      await runBrw03(t, ctx);
    },
  },
  {
    id: 'BRW-04',
    title: '面包屑与返回原行定位',
    async run(t, ctx) {
      await runBrw04(t, ctx);
    },
  },
  {
    id: 'BRW-05',
    title: '文件夹打包下载与 token',
    browser: false,
    async run(t, ctx) {
      await runBrw05(t, ctx);
    },
  },
  {
    id: 'BRW-06',
    title: '目录/文件路由、MIME 与下载',
    browser: false,
    async run(t, ctx) {
      await runBrw06(t, ctx);
    },
  },
  {
    id: 'BRW-09',
    title: '多根 URL 前缀、面包屑与导航',
    async run(t, ctx) {
      await runBrw09(t, ctx);
    },
  },
];
