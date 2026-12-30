// BRW-10: root-scoped global search endpoint, budgets, log redaction and UI.
import { runBrw10Http } from './_search-10-http.mjs';
import { runBrw10Ui } from './_search-10-ui.mjs';

export const features = [
  {
    id: 'BRW-10',
    title: '全局搜索',
    async run(t, ctx) {
      await runBrw10Http(t, ctx);
      await runBrw10Ui(t, ctx);
    },
  },
];
