// BRW-10: root-scoped global search endpoint, budgets and log redaction.
import { runBrw10Http } from './_search-10-http.mjs';

export const features = [
  {
    id: 'BRW-10',
    title: '全局搜索',
    browser: false,
    async run(t, ctx) {
      await runBrw10Http(t, ctx);
    },
  },
];
