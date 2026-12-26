// BRW-07..BRW-08: site-wide navigation payload/security and browser interaction.
import { runBrw07 } from './_nav-07.mjs';
import { runBrw08 } from './_nav-08.mjs';

export const features = [
  {
    id: 'BRW-07',
    title: '导航分层预载、脊柱与安全校验',
    browser: false,
    async run(t, ctx) {
      await runBrw07(t, ctx);
    },
  },
  {
    id: 'BRW-08',
    title: '导航交互、缓存、懒加载与容错',
    async run(t, ctx) {
      await runBrw08(t, ctx);
    },
  },
];
