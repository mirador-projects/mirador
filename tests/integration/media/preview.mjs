// Media preview scenarios: MED-01..MED-03.
//
// Each scenario lives in `_preview-med0N.mjs` (helper modules are skipped by
// the feature runner and the feature-map check) and is aggregated here.
import { runMed01 } from './_preview-med01.mjs';
import { runMed02 } from './_preview-med02.mjs';
import { runMed03 } from './_preview-med03.mjs';

export const features = [
  { id: 'MED-01', title: '媒体识别、原字节、MIME 与安全边界', async run(t, ctx) { await runMed01(t, ctx); } },
  { id: 'MED-02', title: '媒体预览岛、目录播放列表与图片/音视频控制', async run(t, ctx) { await runMed02(t, ctx); } },
  { id: 'MED-03', title: '键盘、焦点、全屏、关闭动画与减动效', async run(t, ctx) { await runMed03(t, ctx); } },
];
