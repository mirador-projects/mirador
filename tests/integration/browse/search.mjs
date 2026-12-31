// BRW-10: root-scoped global search endpoint, budgets, log redaction and UI.
import { runBrw10Http } from './_search-10-http.mjs';
import { runBrw10Ui } from './_search-10-ui.mjs';
import { runBrw11Http } from './_search-11-http.mjs';
import { runBrw11Ui } from './_search-11-ui.mjs';

export const features = [
  {
    id: 'BRW-10',
    title: '全局搜索',
    async run(t, ctx) {
      await runBrw10Http(t, ctx);
      await runBrw10Ui(t, ctx);
    },
  },
  {
    id: 'BRW-11',
    title: '搜索目录名',
    async run(t, ctx) {
      await runBrw11Http(t, ctx);
      await runBrw11Ui(t, ctx);
    },
  },
];
