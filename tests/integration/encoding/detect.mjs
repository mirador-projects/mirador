// ENC-01..ENC-02 integration scenarios; see the _detect-*.mjs modules.
import { runEnc01 } from './_detect-01.mjs';
import { runEnc02 } from './_detect-02.mjs';

export const features = [
  {
    id: 'ENC-01',
    title: '编码检测顺序、解码、标签与预览/搜索',
    async run(t, ctx) {
      await runEnc01(t, ctx);
    },
  },
  {
    id: 'ENC-02',
    title: 'raw/下载/子资源 charset 与二进制嗅探',
    browser: false,
    async run(t, ctx) {
      await runEnc02(t, ctx);
    },
  },
];
