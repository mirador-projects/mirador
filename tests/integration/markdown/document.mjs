// MD-05..MD-07: document page layout/code bar/image zoom, line targeting and
// search landing, and the lightweight source mode for oversized Markdown.
import { runMd05 } from './_document-05.mjs';
import { runMd06 } from './_document-06.mjs';
import { runMd07 } from './_document-07.mjs';

export const features = [
  {
    id: 'MD-05',
    title: '文档页布局、代码条与图片放大',
    async run(t, ctx) {
      await runMd05(t, ctx);
    },
  },
  {
    id: 'MD-06',
    title: '文档行定位与搜索落点',
    async run(t, ctx) {
      await runMd06(t, ctx);
    },
  },
  {
    id: 'MD-07',
    title: '大 Markdown 轻量源码',
    async run(t, ctx) {
      await runMd07(t, ctx);
    },
  },
];
