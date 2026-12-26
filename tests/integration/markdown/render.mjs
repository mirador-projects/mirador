// MD-01..MD-04: Markdown rendering semantics, links/URL safety, raw HTML and
// extension routing. The per-feature scenarios live in _render-*.mjs so each
// file stays below the test size limit.
import { runMd01 } from './_render-01.mjs';
import { runMd02 } from './_render-02.mjs';
import { runMd03 } from './_render-03.mjs';
import { runMd04 } from './_render-04.mjs';

export const features = [
  {
    id: 'MD-01',
    title: 'CommonMark 基础语义与代码/列表/引用',
    browser: false,
    async run(t, ctx) {
      await runMd01(t, ctx);
    },
  },
  {
    id: 'MD-02',
    title: '表格、删除线、任务、脚注、告警、定义、emoji/上下标/高亮/数学',
    async run(t, ctx) {
      await runMd02(t, ctx);
    },
  },
  {
    id: 'MD-03',
    title: '链接/图片 URL 重写、协议白名单与自动链接',
    browser: false,
    async run(t, ctx) {
      await runMd03(t, ctx);
    },
  },
  {
    id: 'MD-04',
    title: '裸 HTML 透传、标题锚点、front matter 与扩展名',
    async run(t, ctx) {
      await runMd04(t, ctx);
    },
  },
];
