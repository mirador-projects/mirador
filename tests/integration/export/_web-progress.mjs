// Focused browser scenarios for the shared export progress card (EXP-02/EXP-04/EXP-05).
// Underscore prefix keeps this file out of the runner/feature-map discovery.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  click,
  installDownloadCapture,
  resetDownloadCapture,
  waitForDownload,
  waitForAnchorDownload,
  startSingleExport,
  startOfflineExport,
  waitForExportDialog,
  waitUntil,
  sleep,
} from './_web-helpers.mjs';

const LONG_ASSET_DIR = 'progress-long-assets';
const LONG_PREFIX = '内嵌资源（1/1）：';
const LONG_IMAGES = {
  p1: 'p1-detail-probe-image-with-a-very-long-file-name-for-export-progress.png',
  p2: 'p2-detail-probe-image-with-a-very-long-file-name-for-export-progress.png',
  p3: 'p3-detail-probe-image-with-a-very-long-file-name-for-export-progress.png',
  p5: 'p5-detail-probe-image-with-a-very-long-file-name-for-export-progress.png',
};

async function mountExport(page, url) {
  await page.goto(url);
  const mounted = await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 6000);
  if (!mounted) throw new Error(`export island did not mount on ${url}`);
}

function longImage(name, alt) {
  return `<img src="${LONG_ASSET_DIR}/${name}" alt="${alt}">`;
}

/** Write the dynamic long-progress fixtures before the test server starts. */
export async function prepareProgressFixtures(ctx) {
  const pic = await readFile(join(ctx.fixtureRoot, 'pic.png'));
  await mkdir(join(ctx.fixtureRoot, LONG_ASSET_DIR), { recursive: true });
  for (const name of Object.values(LONG_IMAGES)) {
    await writeFile(join(ctx.fixtureRoot, LONG_ASSET_DIR, name), pic);
  }
  const dataUri = `data:image/png;base64,${pic.toString('base64')}`;
  await writeFile(join(ctx.fixtureRoot, 'progress-long.md'), [
    '# 导出进度长明细',
    '',
    '用于检查单文件导出进度卡片的 detail 截断、更新合并与布局稳定。',
    '',
    longImage(LONG_IMAGES.p1, 'p1'),
    '',
    longImage(LONG_IMAGES.p2, 'p2'),
    '',
    longImage(LONG_IMAGES.p3, 'p3'),
    '',
    `![inline](${dataUri})`,
    '',
    longImage(LONG_IMAGES.p5, 'p5'),
    '',
  ].join('\n'));
  await writeFile(join(ctx.fixtureRoot, 'progress-offline-long.md'), [
    '# 离线包长内容文档',
    '',
    '页面含长路径图片，离线包导出进度仍为固定 detail。',
    '',
    longImage(LONG_IMAGES.p1, 'p1'),
    '',
    longImage(LONG_IMAGES.p2, 'p2'),
    '',
  ].join('\n'));
}

// ---------------------------------------------------------------------------
// EXP-02: single-file progress detail truncation, 80ms coalescing, monotonic
// values and a stable card/progress layout while detail text changes.
// ---------------------------------------------------------------------------
export async function runSingleFileProgressDetail(t, ctx, server) {
  const pic = await readFile(join(ctx.fixtureRoot, 'pic.png'));
  const dataUri = `data:image/png;base64,${pic.toString('base64')}`;
  const labels = Object.fromEntries(
    Object.entries(LONG_IMAGES).map(([key, name]) => [key, `${LONG_PREFIX}${LONG_ASSET_DIR}/${name}`]),
  );
  t.eq('long-path resource labels exceed the 72-code-point detail cap', Object.values(labels).map((label) => Array.from(label).length > 72), [true, true, true, true]);
  t.eq('the inline data URI label is far longer than the detail cap', Array.from(`${LONG_PREFIX}${dataUri}`).length > 200, true);

  await ctx.withPage(async (page) => {
    const held = [];
    let observerInstalled = false;
    try {
      await page.setViewport(1440, 900);
      await mountExport(page, `${server.url}/progress-long.md`);
      const loaded = await page.waitFor(`Array.from(document.querySelectorAll('.markdown-body img')).every((img) => img.complete && img.naturalWidth > 0)`, 5000);
      t.eq('long-path probe images load before the export starts', loaded, true);
      await installDownloadCapture(page);
      await resetDownloadCapture(page);

      await page.send('Network.enable');
      await page.send('Network.setCacheDisabled', { cacheDisabled: true });
      await page.send('Fetch.enable', {
        patterns: [
          { urlPattern: '*detail-probe*', requestStage: 'Request' },
          { urlPattern: '*tablelayout*', requestStage: 'Request' },
        ],
      });
      page.cdp.on('Fetch.requestPaused', (params) => {
        const url = params.request.url;
        // Cloning the exported article makes Chrome load image copies as Image
        // requests; only hold the export's real fetch() calls (XHR/Fetch) so
        // releases target the sequential embed loop in order.
        const exportFetch = params.resourceType === 'XHR' || params.resourceType === 'Fetch';
        if (exportFetch && (url.includes('detail-probe') || url.includes('tablelayout'))) {
          held.push({ requestId: params.requestId, url });
          return;
        }
        page.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
      });
      const waitHeld = async (marker, timeout = 5000) => {
        const ok = await waitUntil(() => held.some((entry) => entry.url.includes(marker)), timeout);
        if (!ok) throw new Error(`request ${marker} was not paused`);
      };
      const release = async (marker) => {
        const index = held.findIndex((entry) => entry.url.includes(marker));
        if (index < 0) throw new Error(`no held request for ${marker}`);
        const [entry] = held.splice(index, 1);
        await page.send('Fetch.continueRequest', { requestId: entry.requestId });
      };
      const waitDetail = (marker, timeout = 5000) => page.waitFor(`(() => { const el = document.querySelector('.loading-overlay .loading-detail'); return Boolean(el && (el.textContent || '').includes(${JSON.stringify(marker)})); })()`, timeout);

      await page.evaluate(`(() => {
        window.__progressRecords = [];
        window.__layoutStarted = false;
        window.__sampleProgress = () => {
          const overlay = document.querySelector('.loading-overlay');
          if (!overlay) return null;
          const card = overlay.querySelector('.loading-card');
          const progress = overlay.querySelector('.loading-progress');
          const detailEl = overlay.querySelector('.loading-detail');
          const messageEl = overlay.querySelector('.loading-message');
          const cardRect = card ? card.getBoundingClientRect() : null;
          const progressRect = progress ? progress.getBoundingClientRect() : null;
          const detailRect = detailEl ? detailEl.getBoundingClientRect() : null;
          const detail = detailEl ? detailEl.textContent || '' : '';
          const now = progress ? progress.getAttribute('aria-valuenow') : null;
          const detailStyle = detailEl ? getComputedStyle(detailEl) : null;
          const entry = {
            at: performance.now(),
            message: messageEl ? messageEl.textContent || '' : '',
            detail,
            detailLength: Array.from(detail).length,
            value: now === null ? null : Number(now),
            indeterminate: progress ? progress.classList.contains('is-indeterminate') : false,
            cardTop: cardRect ? cardRect.top : null,
            cardHeight: cardRect ? cardRect.height : null,
            progressTop: progressRect ? progressRect.top : null,
            progressHeight: progressRect ? progressRect.height : null,
            detailHeight: detailRect ? detailRect.height : null,
            detailScrollWidth: detailEl ? detailEl.scrollWidth : null,
            detailClientWidth: detailEl ? detailEl.clientWidth : null,
            detailStyle: detailStyle ? {
              whiteSpace: detailStyle.whiteSpace,
              textOverflow: detailStyle.textOverflow,
              overflow: detailStyle.overflow,
              overflowWrap: detailStyle.overflowWrap,
              minHeight: detailStyle.minHeight,
            } : null,
            settled: window.__layoutStarted === true,
          };
          const last = window.__progressRecords[window.__progressRecords.length - 1];
          if (!last || last.detail !== entry.detail || last.value !== entry.value || last.message !== entry.message || last.indeterminate !== entry.indeterminate || last.settled !== entry.settled) {
            window.__progressRecords.push(entry);
          }
          return entry;
        };
        if (window.__progressObserver) window.__progressObserver.disconnect();
        window.__progressObserver = new MutationObserver(() => window.__sampleProgress());
        window.__progressObserver.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-valuenow', 'class', 'style', 'hidden', 'aria-valuetext'] });
      })()`);
      observerInstalled = true;

      await startSingleExport(page);
      await waitHeld('p1-detail-probe');
      t.eq('first long-path image request is paused during single-file export', held.some((entry) => entry.url.includes('p1-detail-probe')), true);
      t.eq('first long-path resource detail is painted while its fetch is held', await waitDetail('p1-detail-probe'), true);
      const settled = await page.waitFor(`(() => { const card = document.querySelector('.loading-overlay .loading-card'); return Boolean(card && card.getAnimations().every((animation) => animation.playState !== 'running')); })()`, 2500);
      t.eq('loading card entrance animation settles before layout samples', settled, true);
      await page.evaluate(`window.__layoutStarted = true`);
      const baseline = await page.evaluate(`window.__sampleProgress()`);
      t.eq('first settled detail sample shows the truncated long resource label', [
        baseline?.settled,
        baseline?.detail.includes('p1-detail-probe'),
        baseline?.detail.endsWith('…'),
      ], [true, true, true]);

      await release('p1-detail-probe');
      await waitHeld('p2-detail-probe');
      t.eq('second long-path resource detail replaces the first', await waitDetail('p2-detail-probe'), true);
      await page.evaluate(`window.__sampleProgress()`);

      await release('p2-detail-probe');
      await waitHeld('p3-detail-probe');
      t.eq('third long-path resource detail replaces the second', await waitDetail('p3-detail-probe'), true);
      await page.evaluate(`window.__sampleProgress()`);

      await release('p3-detail-probe');
      await waitHeld('p5-detail-probe');
      t.eq('fifth long-path resource detail is painted after the coalesced inline data URI', await waitDetail('p5-detail-probe'), true);
      await page.evaluate(`window.__sampleProgress()`);

      await release('p5-detail-probe');
      await waitHeld('tablelayout');
      t.eq('short stage detail follows the long resource details', await waitDetail('内嵌字体'), true);
      await page.evaluate(`window.__sampleProgress()`);

      await release('tablelayout');
      await waitForDownload(page, 1, 15000);
      t.eq('single-file export completes after every held request is released', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 5000), true);
      const records = await page.evaluate(`(() => { window.__progressObserver?.disconnect(); window.__progressObserver = null; return window.__progressRecords || []; })()`);
      observerInstalled = false;

      const details = records.map((record) => record.detail);
      const values = records.map((record) => record.value).filter((value) => typeof value === 'number');
      const byImage = Object.fromEntries(
        Object.keys(LONG_IMAGES).map((key) => [key, details.filter((detail) => detail.includes(`${key}-detail-probe`))]),
      );
      const longDetails = [...new Set(Object.values(byImage).flat())];
      t.eq('every painted progress detail stays within the 72-code-point cap', records.every((record) => record.detailLength <= 72), true);
      t.eq('long-path resource details are truncated with an ellipsis at the cap', [
        byImage.p1.length > 0 && byImage.p1.every((detail) => detail.endsWith('…')),
        byImage.p2.length > 0 && byImage.p2.every((detail) => detail.endsWith('…')),
        byImage.p3.length > 0 && byImage.p3.every((detail) => detail.endsWith('…')),
        byImage.p5.length > 0 && byImage.p5.every((detail) => detail.endsWith('…')),
        longDetails.every((detail) => Array.from(detail).length === 72),
        longDetails.every((detail) => detail.startsWith(`${LONG_PREFIX}${LONG_ASSET_DIR}/`)),
      ], [true, true, true, true, true, true]);
      t.eq('the inline data URI label never reaches the detail DOM and no base64 payload is exposed', [
        details.every((detail) => !detail.includes('data:image')),
        details.every((detail) => !detail.includes('base64')),
        details.every((detail) => !detail.includes(dataUri)),
        records.every((record) => !/base64,[A-Za-z0-9+/=]+/.test(record.detail)),
      ], [true, true, true, true]);
      t.eq('resource detail changes across four long-path images and then to the short font stage', [
        byImage.p1.length > 0,
        byImage.p2.length > 0,
        byImage.p3.length > 0,
        byImage.p5.length > 0,
        details.includes('内嵌字体'),
        longDetails.length >= 4,
      ], [true, true, true, true, true, true]);
      const monotonic = values.every((value, index) => index === 0 || value >= values[index - 1]);
      t.eq('painted aria-valuenow only moves forward and reaches the held resource and font stages', [
        monotonic,
        values.includes(0),
        values.includes(36),
        values.includes(86),
      ], [true, true, true, true]);
      t.eq('progress messages keep the approved 正在导出… N% copy', records.every((record) => record.message === `正在导出… ${record.value}%`), true);

      const settledRecords = records.filter((record) => record.settled && record.cardTop !== null && record.progressTop !== null);
      const base = settledRecords[0];
      const maxDrift = (key) => Math.max(...settledRecords.map((record) => Math.abs(record[key] - base[key])));
      const longSettled = settledRecords.filter((record) => record.detail.includes('detail-probe'));
      const shortSettled = settledRecords.filter((record) => record.detail === '内嵌字体');
      t.eq('card height and progress position stay stable across long and short details', [
        settledRecords.length >= 5,
        longSettled.length >= 4,
        shortSettled.length >= 1,
        maxDrift('cardTop') <= 1,
        maxDrift('cardHeight') <= 1,
        maxDrift('progressTop') <= 1,
        maxDrift('progressHeight') <= 1,
        maxDrift('detailHeight') <= 1,
        settledRecords.every((record) => Math.abs(record.detailHeight - 18) <= 1),
      ], [true, true, true, true, true, true, true, true, true]);
      const longStyle = longSettled[longSettled.length - 1]?.detailStyle;
      const shortStyle = shortSettled[shortSettled.length - 1]?.detailStyle;
      t.eq('detail slot renders as a single fixed-height ellipsized line', [
        longStyle?.whiteSpace,
        longStyle?.textOverflow,
        longStyle?.overflow,
        longStyle?.minHeight,
        longStyle?.overflowWrap !== 'anywhere',
        shortStyle?.whiteSpace,
        shortStyle?.textOverflow,
        shortStyle?.overflow,
        shortStyle?.minHeight,
      ], ['nowrap', 'ellipsis', 'hidden', '18px', true, 'nowrap', 'ellipsis', 'hidden', '18px']);
      t.eq('long detail overflows inside the single-line slot while the short stage fits', [
        longSettled.some((record) => record.detailScrollWidth > record.detailClientWidth + 8),
        shortSettled.every((record) => record.detailScrollWidth <= record.detailClientWidth + 1),
      ], [true, true]);
    } finally {
      for (const entry of held.splice(0)) {
        await page.send('Fetch.continueRequest', { requestId: entry.requestId }).catch(() => {});
      }
      await page.send('Fetch.disable').catch(() => {});
      await page.send('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => {});
      if (observerInstalled) {
        await page.evaluate(`(() => { window.__progressObserver?.disconnect(); window.__progressObserver = null; })()`).catch(() => {});
      }
    }
  });
}

// ---------------------------------------------------------------------------
// EXP-04: confirming 跳过并导出 resumes the overlay from the last progress
// value instead of restarting at 0%; a fresh run still starts at 0%.
// ---------------------------------------------------------------------------
export async function runConfirmResumeProgress(t, ctx, server) {
  await ctx.withPage(async (page) => {
    const held = [];
    try {
      await page.setViewport(1440, 900);
      await mountExport(page, `${server.url}/missing-only.md`);
      await installDownloadCapture(page);
      await resetDownloadCapture(page);

      await page.send('Fetch.enable', { patterns: [{ urlPattern: '*__mirador=export*', requestStage: 'Request' }] });
      page.cdp.on('Fetch.requestPaused', (params) => {
        if (params.request.url.includes('/missing-a.md') && held.length === 0) {
          held.push(params.requestId);
          return;
        }
        page.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
      });

      await page.evaluate(`(() => {
        window.__progressOverlays = [];
        if (window.__overlayAddObserver) window.__overlayAddObserver.disconnect();
        window.__overlayAddObserver = new MutationObserver((records) => {
          for (const record of records) {
            for (const node of record.addedNodes) {
              if (node.nodeType !== 1) continue;
              const overlay = node.matches && node.matches('.loading-overlay')
                ? node
                : node.querySelector && node.querySelector('.loading-overlay');
              if (!overlay) continue;
              const progress = overlay.querySelector('.loading-progress');
              const now = progress ? progress.getAttribute('aria-valuenow') : null;
              window.__progressOverlays.push({
                message: overlay.querySelector('.loading-message')?.textContent || '',
                detail: overlay.querySelector('.loading-detail')?.textContent || '',
                now: now === null ? null : Number(now),
                indeterminate: progress ? progress.classList.contains('is-indeterminate') : false,
                at: performance.now(),
              });
            }
          }
        });
        window.__overlayAddObserver.observe(document.body, { childList: true, subtree: true });
      })()`);

      await startSingleExport(page);
      t.eq('linked missing document request is paused while export progress is visible', await waitUntil(() => held.length === 1, 4000), true);
      const beforeVisible = await page.waitFor(`(() => {
        const overlay = document.querySelector('.loading-overlay');
        const detail = overlay?.querySelector('.loading-detail')?.textContent || '';
        const now = Number(overlay?.querySelector('.loading-progress')?.getAttribute('aria-valuenow'));
        return Boolean(overlay && detail.includes('收集链接文档') && detail.includes('/missing-a.md') && now > 0);
      })()`, 4000);
      t.eq('progress before confirming is painted and above zero', beforeVisible, true);
      const before = await page.evaluate(`(() => {
        const overlay = document.querySelector('.loading-overlay');
        return {
          value: Number(overlay.querySelector('.loading-progress').getAttribute('aria-valuenow')),
          message: overlay.querySelector('.loading-message')?.textContent || '',
          detail: overlay.querySelector('.loading-detail')?.textContent || '',
        };
      })()`);
      t.eq('pre-confirm progress reports the linked-document stage within the detail cap', [
        before.message,
        before.value > 0,
        Array.from(before.detail).length <= 72,
      ], [`正在导出… ${before.value}%`, true, true]);

      await page.send('Fetch.continueRequest', { requestId: held.shift() });
      await waitForExportDialog(page, 12000);
      t.eq('partial export dialog opens after the overlay closes', [
        await page.evaluate(`document.querySelector('.loading-overlay') === null`),
        await page.evaluate(`document.querySelector('.export-confirm') !== null`),
      ], [true, true]);
      const freshRun = await page.evaluate(`window.__progressOverlays.slice()`);
      t.eq('a fresh single-file run starts its overlay at 0%', [
        freshRun.length,
        freshRun[0]?.now,
        freshRun[0]?.detail,
        freshRun[0]?.message,
      ], [1, 0, '打包文件', '正在导出… 0%']);

      await click(page, '#export-confirm-continue');
      await waitForDownload(page, 1, 15000);
      t.eq('confirmed partial export downloads once and removes the overlay', [
        await page.evaluate(`window.__downloads.length`),
        await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000),
      ], [1, true]);
      const overlays = await page.evaluate(`(() => { window.__overlayAddObserver?.disconnect(); window.__overlayAddObserver = null; return window.__progressOverlays || []; })()`);
      const resumed = overlays[overlays.length - 1] || null;
      t.eq('confirmation resumes a new overlay from the last progress instead of 0%', [
        overlays.length,
        resumed?.detail,
        resumed?.message,
        typeof resumed?.now,
        resumed?.now > 0,
        resumed?.now >= before.value,
        resumed?.now >= 90,
        resumed?.indeterminate,
      ], [2, '写入文件', `正在导出… ${resumed?.now}%`, 'number', true, true, true, false]);
    } finally {
      for (const requestId of held.splice(0)) {
        await page.send('Fetch.continueRequest', { requestId }).catch(() => {});
      }
      await page.send('Fetch.disable').catch(() => {});
      await page.evaluate(`(() => { window.__overlayAddObserver?.disconnect(); window.__overlayAddObserver = null; })()`).catch(() => {});
    }
  });
}

// ---------------------------------------------------------------------------
// EXP-05: the offline package keeps its indeterminate bar and fixed detail
// even when the page contains long-path images; no single-file resource
// detail, ellipsis or data URI leaks into the progress card.
// ---------------------------------------------------------------------------
export async function runOfflineProgressDetail(t, ctx, server) {
  await ctx.withPage(async (page) => {
    const held = [];
    try {
      await page.setViewport(1440, 900);
      await mountExport(page, `${server.url}/progress-offline-long.md`);
      await installDownloadCapture(page);
      await resetDownloadCapture(page);
      await page.send('Fetch.enable', { patterns: [{ urlPattern: '*prepare=1*', requestStage: 'Request' }] });
      page.cdp.on('Fetch.requestPaused', (params) => {
        if (params.request.url.includes('progress-offline-long.md') && held.length === 0) {
          held.push(params.requestId);
          return;
        }
        page.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
      });

      await startOfflineExport(page);
      t.eq('offline package prepare request is held while progress is visible', await waitUntil(() => held.length === 1, 4000), true);
      const shown = await page.waitFor(`(() => {
        const overlay = document.querySelector('.loading-overlay');
        const bar = overlay?.querySelector('.loading-progress');
        return Boolean(overlay && bar && bar.classList.contains('is-indeterminate')
          && overlay.querySelector('.loading-message')?.textContent === '正在导出…'
          && overlay.querySelector('.loading-detail')?.textContent === '生成离线包'
          && bar.getAttribute('aria-valuenow') === null
          && bar.getAttribute('aria-valuetext') === '生成离线包');
      })()`, 4000);
      t.eq('offline progress stays indeterminate with the fixed 生成离线包 detail', shown, true);
      const readOffline = () => page.evaluate(`(() => {
        const overlay = document.querySelector('.loading-overlay');
        const detail = overlay?.querySelector('.loading-detail');
        const style = detail ? getComputedStyle(detail) : null;
        return {
          detail: detail?.textContent || '',
          now: overlay?.querySelector('.loading-progress')?.getAttribute('aria-valuenow') ?? null,
          valueText: overlay?.querySelector('.loading-progress')?.getAttribute('aria-valuetext') || '',
          style: style ? { whiteSpace: style.whiteSpace, textOverflow: style.textOverflow, overflow: style.overflow, minHeight: style.minHeight } : null,
        };
      })()`);
      const firstSample = await readOffline();
      await sleep(240);
      const secondSample = await readOffline();
      t.eq('offline detail stays fixed without long paths, data URIs or ellipsis across samples', [
        firstSample.detail,
        secondSample.detail,
        firstSample.now,
        secondSample.now,
        Array.from(firstSample.detail).length <= 72,
        !firstSample.detail.includes('…') && !firstSample.detail.includes('data:') && !firstSample.detail.includes('detail-probe'),
        firstSample.valueText,
        firstSample.style?.whiteSpace,
        firstSample.style?.textOverflow,
        firstSample.style?.overflow,
        firstSample.style?.minHeight,
      ], ['生成离线包', '生成离线包', null, null, true, true, '生成离线包', 'nowrap', 'ellipsis', 'hidden', '18px']);

      await page.send('Fetch.continueRequest', { requestId: held.shift() });
      await page.send('Fetch.disable').catch(() => {});
      await waitForAnchorDownload(page, 1, 15000);
      t.eq('released offline prepare still downloads the package and removes the overlay', [
        await page.evaluate(`window.__anchorDownloads.length`),
        await page.evaluate(`window.__anchorDownloads[0]?.name`),
        await page.waitFor(`document.querySelector('.loading-overlay') === null`, 4000),
      ], [1, 'progress-offline-long.zip', true]);
    } finally {
      for (const requestId of held.splice(0)) {
        await page.send('Fetch.continueRequest', { requestId }).catch(() => {});
      }
      await page.send('Fetch.disable').catch(() => {});
    }
  });
}
