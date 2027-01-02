// EXP-02: PNG/PDF export, centered cancelable overlay, scaling degradation and print CSS.
import { writeFile } from 'node:fs/promises';
import { loadExportPure, assertExportProgressPure, assertExportRenderPure } from './_web-pure.mjs';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import {
  click,
  press,
  installDownloadCapture,
  waitForDownload,
  downloadMeta,
  inspectPng,
  startSingleExport,
  waitUntil,
} from './_web-helpers.mjs';
import { prepareProgressFixtures, runSingleFileProgressDetail } from './_web-progress.mjs';

async function mountExport(page, url) {
  await page.goto(url);
  const mounted = await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 6000);
  if (!mounted) throw new Error(`export island did not mount on ${url}`);
}

async function waitRecovery(page, selector) {
  return page.evaluate(`(async () => {
    const el = document.querySelector(${JSON.stringify(selector)});
    const start = performance.now();
    while (performance.now() - start < 3000) {
      if (!el.classList.contains('is-done') && !el.disabled) return performance.now() - start;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return -1;
  })()`);
}

async function writeLongDocs(root) {
  const paragraph = '这是一段用于撑高正文的段落，包含中文文本与一些说明，确保每一行都足够长以填充导出画布的高度。\n\n';
  const sections = (count) => `# Tall\n\n${('## Section\n\n' + paragraph.repeat(3)).repeat(count)}`;
  await writeFile(join(root, 'mid.md'), sections(40));
  await writeFile(join(root, 'tall.md'), sections(55));
  await writeFile(join(root, 'huge.md'), sections(280));
}

async function pngPaletteProbe(t, page, server) {
  await page.setViewport(1440, 900);
  await mountExport(page, `${server.url}/doc.md`);
  await page.evaluate(`localStorage.setItem('mirador-theme', 'dark'); localStorage.setItem('mirador-palette', 'moss')`);
  await page.reload();
  await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 5000);
  t.eq('PNG probe starts from a dark screen theme with the moss palette', await page.evaluate(`({ theme: document.documentElement.dataset.theme, palette: document.documentElement.dataset.palette })`), { theme: 'dark', palette: 'moss' });
  await installDownloadCapture(page);
  const probe = await page.evaluate(`(() => {
    const article = document.querySelector('.markdown-body');
    article.insertAdjacentHTML('afterbegin', '<div id="palette-probe" style="width:300px;height:40px;background:var(--md-sys-color-primary);margin:0 0 12px"></div>');
    const image = document.createElement('img');
    image.id = 'red-probe';
    image.src = '/red.png';
    image.alt = 'red';
    article.appendChild(image);
    const ar = article.getBoundingClientRect();
    const pr = document.getElementById('palette-probe').getBoundingClientRect();
    return { left: pr.left - ar.left + pr.width / 2, top: pr.top - ar.top + pr.height / 2, articleWidth: ar.width };
  })()`);
  await page.waitFor(`(() => { const img = document.getElementById('red-probe'); return Boolean(img && img.complete && img.naturalWidth > 0); })()`, 3000);
  const articleWidth = await page.evaluate(`document.querySelector('.markdown-body').getBoundingClientRect().width`);
  // Record the done lock from the moment it starts; measuring "remaining" time
  // after PNG pixel inspection is sensitive to how long that inspection takes.
  await page.evaluate(`(() => {
    const el = document.getElementById('export-png');
    window.__pngDone = { start: 0, end: 0 };
    const observer = new MutationObserver(() => {
      const now = performance.now();
      if (el.classList.contains('is-done') && !window.__pngDone.start) window.__pngDone.start = now;
      if (window.__pngDone.start && !el.classList.contains('is-done') && !el.disabled && !window.__pngDone.end) window.__pngDone.end = now;
    });
    observer.observe(el, { attributes: true, attributeFilter: ['class', 'disabled'] });
  })()`);
  await click(page, '#export-png');
  await waitForDownload(page, 1, 12000);
  const meta = await downloadMeta(page, 0);
  t.eq('PNG download is doc.png with PNG magic and image/png type', [meta.name, meta.type, JSON.stringify(meta.magic)], ['doc.png', 'image/png', JSON.stringify([137, 80, 78, 71, 13, 10, 26, 10])]);
  const done = await page.evaluate(`({ done: document.getElementById('export-png').classList.contains('is-done'), disabled: document.getElementById('export-png').disabled, icon: document.querySelector('#export-png .icon')?.dataset.icon })`);
  t.eq('PNG enters the 500ms done lock with a check glyph', done, { done: true, disabled: true, icon: 'check' });
  const png = await inspectPng(page, { probe });
  t.eq('PNG is rendered at 2x the article width', [Math.abs(png.width - Math.round(2 * articleWidth)) <= 2, png.height > 200], [true, true]);
  t.eq('PNG uses a white opaque background', png.corner, [255, 255, 255, 255]);
  t.eq('PNG uses light tokens in the current moss palette even in dark mode', png.probePixel, [47, 106, 67, 255]);
  t.eq('PNG redraws article images (red probe pixels present)', png.redPixels > 100, true);
  t.eq('PNG output has rendered content beyond the background', png.coloredPixels > 500, true);
  await page.evaluate(`document.getElementById('export-png').click()`);
  t.eq('the done lock blocks a second PNG run', await page.evaluate(`window.__downloads.length`), 1);
  const lock = await page.evaluate(`(async () => {
    const started = performance.now();
    while (performance.now() - started < 3000) {
      if (window.__pngDone && window.__pngDone.end) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return window.__pngDone;
  })()`);
  const lockMs = lock && lock.start > 0 && lock.end > 0 ? lock.end - lock.start : -1;
  t.eq('PNG button recovers after the done lock', [lockMs >= 400 && lockMs <= 2500, await page.evaluate(`({ disabled: document.getElementById('export-png').disabled, icon: document.querySelector('#export-png .icon')?.dataset.icon })`)], [true, { disabled: false, icon: 'image' }]);
}

async function pngFilename(t, page, server) {
  await mountExport(page, `${server.url}/${encodeURIComponent('导出 笔记.md')}`);
  await installDownloadCapture(page);
  await click(page, '#export-png');
  await waitForDownload(page, 1, 12000);
  t.eq('CJK and space filenames are kept in the PNG download name', (await downloadMeta(page, 0)).name, '导出 笔记.png');
  await waitRecovery(page, '#export-png');
}

async function pngStagesAndCenteredOverlay(t, page, server) {
  await page.setViewport(1440, 900);
  await mountExport(page, `${server.url}/doc.md`);
  await installDownloadCapture(page);
  // The progress reporter coalesces intermediate paints (~80ms). Hold a real
  // image request (anim.gif) so the 4%/等待图片 frame stays observable, and
  // delay canvas.toBlob's callback so the 90%/编码图片 frame is painted before
  // the export finishes.
  let held = null;
  await page.send('Network.enable');
  await page.send('Network.setCacheDisabled', { cacheDisabled: true });
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*anim.gif*', requestStage: 'Request' }] });
  page.cdp.on('Fetch.requestPaused', (params) => {
    if (params.request.url.includes('/anim.gif') && !held) { held = params.requestId; return; }
    page.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
  });
  await page.evaluate(`(() => { const img = document.createElement('img'); img.id = 'stage-held-img'; img.src = '/anim.gif'; img.alt = 'held'; document.querySelector('.markdown-body').appendChild(img); })()`);
  await page.evaluate(`(() => {
    window.__toBlobOriginal = HTMLCanvasElement.prototype.toBlob;
    window.__toBlobCalls = 0;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      window.__toBlobCalls += 1;
      return window.__toBlobOriginal.call(this, (blob) => { window.setTimeout(() => callback(blob), 250); }, type, quality);
    };
    window.__overlaySamples = [];
    const record = () => {
      const overlay = document.querySelector('.loading-overlay');
      if (!overlay) return;
      const bar = overlay.querySelector('.loading-progress');
      const detail = overlay.querySelector('.loading-detail')?.textContent || '';
      const now = bar?.getAttribute('aria-valuenow');
      window.__overlaySamples.push({ detail, value: now === null ? null : Number(now), dock: overlay.dataset.dock || '' });
    };
    record();
    window.__overlayObserver = new MutationObserver(record);
    window.__overlayObserver.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-valuenow', 'class', 'style'] });
  })()`);
  await click(page, '#export-png');
  const centered = await page.waitFor(`(() => {
    const overlay = document.querySelector('.loading-overlay');
    const box = overlay?.getBoundingClientRect();
    return Boolean(overlay && !overlay.dataset.dock && overlay.querySelector('.loading-stage')?.dataset.scene === 'export'
      && overlay.querySelector('.loading-cancel')?.textContent === '取消'
      && box && Math.abs(box.left) <= 1 && Math.abs(box.top) <= 1
      && Math.abs(box.width - innerWidth) <= 1 && Math.abs(box.height - innerHeight) <= 1);
  })()`, 3000);
  t.eq('PNG export uses a centered full-screen overlay with a cancel button', centered, true);
  t.eq('PNG overlay opens without focusing the cancel button', await page.evaluate(`document.activeElement?.classList.contains('loading-cancel') !== true`), true);
  const waiting = await page.waitFor(`(() => {
    const overlay = document.querySelector('.loading-overlay');
    const detail = overlay?.querySelector('.loading-detail')?.textContent || '';
    const bar = overlay?.querySelector('.loading-progress');
    return Boolean(detail.includes('等待图片：') && detail.includes('/anim.gif')
      && bar && bar.getAttribute('aria-valuenow') === '4' && !bar.classList.contains('is-indeterminate'));
  })()`, 5000);
  t.eq('throttled PNG progress still exposes the held 等待图片 4% stage', waiting, true);
  if (held) { await page.send('Fetch.continueRequest', { requestId: held }); held = null; }
  await page.send('Fetch.disable').catch(() => {});
  t.eq('released held image loads as a real image before rendering continues', await page.waitFor(`(() => { const img = document.getElementById('stage-held-img'); return Boolean(img && img.complete && img.naturalWidth > 0); })()`, 4000), true);
  await waitForDownload(page, 1, 12000);
  const samples = await page.evaluate(`(() => { window.__overlayObserver?.disconnect(); return window.__overlaySamples || []; })()`);
  const details = [...new Set(samples.map((sample) => sample.detail).filter(Boolean))];
  const values = samples.map((sample) => sample.value).filter((value) => typeof value === 'number');
  const monotonic = values.every((value, index) => index === 0 || value >= values[index - 1]);
  t.eq('PNG overlay walks through stages with monotonic progress and no bottom dock', [
    samples.every((sample) => sample.dock === ''),
    details.some((detail) => detail.includes('等待图片')),
    details.includes('编码图片'),
    monotonic,
    values.includes(4),
    values.some((value) => value >= 50),
    samples.every((sample) => Array.from(sample.detail).length <= 72),
  ], [true, true, true, true, true, true, true]);
  t.eq('PNG overlay is removed after completion', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000), true);
  await page.evaluate(`(() => {
    if (window.__toBlobOriginal) { HTMLCanvasElement.prototype.toBlob = window.__toBlobOriginal; window.__toBlobOriginal = null; }
    document.getElementById('stage-held-img')?.remove();
  })()`);
  await page.send('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => {});
  await waitRecovery(page, '#export-png');
}

async function pngSlowImageWaitAndCancel(t, page, server) {
  await page.setViewport(1440, 900);
  await mountExport(page, `${server.url}/doc.md`);
  await installDownloadCapture(page);
  let held = null;
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*slow.png*', requestStage: 'Request' }] });
  page.cdp.on('Fetch.requestPaused', (params) => { held = params.requestId; });
  await page.evaluate(`(() => { const img = document.createElement('img'); img.id = 'slow-img'; img.src = '/slow.png'; img.alt = 'slow'; document.querySelector('.markdown-body').appendChild(img); })()`);
  await click(page, '#export-png');
  const waiting = await page.waitFor(`(() => {
    const overlay = document.querySelector('.loading-overlay');
    const card = overlay?.querySelector('.loading-card');
    const rect = card?.getBoundingClientRect();
    const bar = overlay?.querySelector('.loading-progress');
    const detail = overlay?.querySelector('.loading-detail')?.textContent || '';
    return Boolean(overlay && !overlay.dataset.dock && overlay.querySelector('.loading-stage')?.dataset.scene === 'export'
      && detail.includes('等待图片：') && detail.includes('/slow.png')
      && bar && bar.getAttribute('aria-valuenow') === '4' && !bar.classList.contains('is-indeterminate')
      && rect && Math.abs(rect.left + rect.width / 2 - innerWidth / 2) <= 2
      && Math.abs(rect.top + rect.height / 2 - innerHeight / 2) <= 2);
  })()`, 4000);
  t.eq('PNG shows the current slow image while waiting', [waiting, await waitUntil(() => held !== null, 2500)], [true, true]);
  const busyState = await page.evaluate(`({ message: document.querySelector('.loading-overlay .loading-message')?.textContent, buttons: ['export-png','export-pdf','export-html'].map((id) => document.getElementById(id).disabled), fill: document.querySelector('.loading-progress-fill')?.style.width })`);
  t.eq('PNG wait reports 4% with every export button disabled', [busyState.message, busyState.buttons, busyState.fill], ['正在导出… 4%', [true, true, true], '4%']);
  await page.send('Emulation.setEmulatedMedia', { media: 'print' });
  t.eq('print media hides the export loading overlay', await page.evaluate(`getComputedStyle(document.querySelector('.loading-overlay')).display`), 'none');
  await page.send('Emulation.setEmulatedMedia', { media: '' });
  await new Promise((resolve) => setTimeout(resolve, 3300));
  t.eq('PNG still waits past three seconds without timing out or downloading', await page.evaluate(`Boolean(document.querySelector('.loading-overlay')) && window.__downloads.length === 0`), true);
  await click(page, '.loading-cancel');
  t.eq('cancelling PNG wait removes the overlay, restores buttons and shows no toast', [
    await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000),
    await page.evaluate(`window.__downloads.length`),
    await page.evaluate(`document.getElementById('mirador-toast') === null`),
    await page.evaluate(`['export-png','export-pdf','export-html'].every((id) => document.getElementById(id).disabled === false)`),
  ], [true, 0, true, true]);
  if (held) await page.send('Fetch.failRequest', { requestId: held, errorReason: 'Failed' }).catch(() => {});
  await page.send('Fetch.disable');
  held = null;
  await page.evaluate(`document.getElementById('slow-img')?.remove()`);
  await click(page, '#export-png');
  await waitForDownload(page, 1, 12000);
  t.eq('retrying PNG after cancel completes doc.png', (await downloadMeta(page, 0)).name, 'doc.png');
  await waitRecovery(page, '#export-png');
}

async function pngMissingImage(t, page, server) {
  await page.setViewport(1440, 900);
  await mountExport(page, `${server.url}/media.md`);
  await installDownloadCapture(page);
  await click(page, '#export-png');
  await page.waitFor(`document.querySelector('.export-confirm') !== null`, 8000);
  const dialog = await page.evaluate(`(() => {
    const root = document.querySelector('.export-confirm');
    return {
      title: root?.querySelector('#export-confirm-title')?.textContent || '',
      subtitle: root?.querySelector('#export-confirm-subtitle')?.textContent || '',
      message: root?.querySelector('#export-confirm-message')?.textContent || '',
      focus: document.activeElement?.id || '',
      copy: Boolean(document.getElementById('export-confirm-copy')),
      overlayGone: document.querySelector('.loading-overlay') === null,
      groups: Array.from(root?.querySelectorAll('.export-confirm-group') || []).map((group) => ({
        title: group.querySelector('.export-confirm-group-title')?.textContent || '',
        paths: Array.from(group.querySelectorAll('.export-confirm-paths li')).map((item) => item.textContent || ''),
      })),
      downloads: window.__downloads.length,
      buttons: ['export-png','export-pdf','export-html'].map((id) => document.getElementById(id).disabled),
    };
  })()`);
  t.eq('PNG missing images open a labelled confirmation listing the missing paths', [
    dialog.title, dialog.subtitle, dialog.message, dialog.groups, dialog.copy, dialog.overlayGone,
  ], [
    '部分图片未能加载',
    '有 2 张图片未能加载，导出后将不会显示。',
    '继续导出会缺少这些图片，仍要导出吗？',
    [{ title: '未能加载的图片（2）', paths: ['missing.png', 'missing.png'] }],
    false,
    true,
  ]);
  t.eq('PNG missing-image dialog focuses its container rather than the cancel button and downloads nothing yet', [dialog.focus, dialog.downloads, dialog.buttons], ['export-confirm', 0, [false, false, false]]);
  await click(page, '#export-confirm-cancel');
  t.eq('cancelling the missing-image dialog closes it without downloading or toasting', [
    await page.waitFor(`document.querySelector('.export-confirm') === null`, 2000),
    await page.evaluate(`window.__downloads.length`),
    await page.evaluate(`document.getElementById('mirador-toast') === null`),
    await page.evaluate(`document.getElementById('export-png').disabled`),
  ], [true, 0, true, false]);
  await click(page, '#export-png');
  await page.waitFor(`document.querySelector('.export-confirm') !== null`, 8000);
  await click(page, '#export-confirm-continue');
  await waitForDownload(page, 1, 10000);
  t.eq('continuing with missing images downloads media.png and leaves no toast', [
    (await downloadMeta(page, 0)).name,
    await page.evaluate(`document.getElementById('mirador-toast') === null`),
    await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000),
  ], ['media.png', true, true]);
  await waitRecovery(page, '#export-png');
}

async function pngWideTable(t, page, server) {
  await page.setViewport(1440, 900);
  await mountExport(page, `${server.url}/wide-table.md`);
  await page.waitFor(`document.querySelectorAll('.markdown-body table[data-table-layout]').length === 1`, 4000);
  const layout = await page.evaluate(`(() => {
    const article = document.querySelector('.markdown-body');
    const table = article.querySelector('table');
    const wrap = table.closest('.table-scroll');
    return {
      articleWidth: Math.round(article.getBoundingClientRect().width),
      tableWidth: Math.round(table.getBoundingClientRect().width),
      wrapWidth: Math.round(wrap.getBoundingClientRect().width),
      scrollable: wrap.scrollWidth > wrap.clientWidth + 1,
    };
  })()`);
  t.eq('PNG wide-table page starts with a table wider than the prose', [layout.tableWidth > layout.wrapWidth, layout.scrollable], [true, true]);
  await installDownloadCapture(page);
  await click(page, '#export-png');
  await waitForDownload(page, 1, 15000);
  const png = await inspectPng(page);
  await waitRecovery(page, '#export-png');
  const expectedCanvas = layout.articleWidth + (layout.tableWidth - layout.wrapWidth);
  const extension = await page.evaluate(`(async () => {
    const entry = window.__downloads[0];
    const bitmap = await createImageBitmap(entry.blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const scale = bitmap.width / ${expectedCanvas};
    const startX = Math.min(bitmap.width - 1, Math.round(${layout.articleWidth} * scale) + 4);
    const data = context.getImageData(startX, 0, bitmap.width - startX, bitmap.height).data;
    let ink = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) ink += 1;
    }
    return { width: bitmap.width, ink };
  })()`);
  t.eq('PNG widens its canvas to include the full wide table', [
    png.width > Math.round(layout.articleWidth * 2),
    png.width >= Math.round(expectedCanvas * 1.5),
    png.height > 200,
  ], [true, true, true]);
  t.eq('PNG renders table content in the widened right-hand area', extension.ink > 100, true);
}

async function pngScaling(t, page, server) {
  const measure = async (name) => {
    await mountExport(page, `${server.url}/${name}`);
    const articleWidth = await page.evaluate(`document.querySelector('.markdown-body').getBoundingClientRect().width`);
    await installDownloadCapture(page);
    await click(page, '#export-png');
    await waitForDownload(page, 1, 15000);
    const meta = await downloadMeta(page, 0);
    const png = await inspectPng(page);
    await waitRecovery(page, '#export-png');
    return { articleWidth, png, meta };
  };
  const mid = await measure('mid.md');
  const tall = await measure('tall.md');
  t.eq('mid-length document decreases the PNG scale below 2x', [mid.png.width >= mid.articleWidth * 1.35 && mid.png.width <= mid.articleWidth * 1.65, mid.png.height <= 16000], [true, true]);
  t.eq('tall document falls back to 1x while staying within MAX_SIDE', [tall.png.width >= tall.articleWidth * 0.95 && tall.png.width < tall.articleWidth * 1.2, tall.png.width < mid.png.width, tall.png.height <= 16000], [true, true, true]);
  t.eq('degraded PNG files still use the requested names', [mid.meta.name, tall.meta.name], ['mid.png', 'tall.png']);
}

async function pngTooLong(t, page, server) {
  await mountExport(page, `${server.url}/huge.md`);
  await installDownloadCapture(page);
  await click(page, '#export-png');
  const toast = await page.waitFor(`document.getElementById('mirador-toast')?.textContent === '文档太长，请改用导出 PDF'`, 8000);
  t.eq('over-limit document shows the PDF suggestion toast and downloads nothing', [toast, await page.evaluate(`window.__downloads.length`), await page.evaluate(`document.querySelector('.loading-overlay') === null`), await page.evaluate(`document.getElementById('export-png').disabled`)], [true, 0, true, false]);
}

async function singleHtmlDoneLock(t, page, server) {
  await mountExport(page, `${server.url}/doc.md`);
  await installDownloadCapture(page);
  await startSingleExport(page);
  await waitForDownload(page, 1, 12000);
  const meta = await downloadMeta(page, 0);
  t.eq('single HTML export downloads doc.html as text/html', [meta.name, meta.type.includes('text/html'), meta.size > 5000], ['doc.html', true, true]);
  t.eq('single HTML export removes the export overlay and locks the button', [await page.waitFor(`document.querySelector('.loading-overlay') === null`, 2500), await page.evaluate(`document.getElementById('export-html').classList.contains('is-done') && document.getElementById('export-html').disabled`)], [true, true]);
  const recovered = await waitRecovery(page, '#export-html');
  t.eq('single HTML button recovers after the done lock', recovered >= 400 && recovered <= 2500, true);
}

async function printPdf(t, page, server) {
  await page.setViewport(1440, 900);
  await mountExport(page, `${server.url}/doc.md`);
  await page.evaluate(`localStorage.setItem('mirador-theme', 'dark'); localStorage.setItem('mirador-palette', 'moss')`);
  await page.reload();
  await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 5000);
  await page.evaluate(`window.__printCalls = 0; window.print = () => { window.__printCalls += 1; };`);
  await click(page, '#export-pdf');
  t.eq('PDF button hands off to window.print()', await page.evaluate(`window.__printCalls`), 1);

  // Media viewer is hidden by print media even while open.
  await click(page, '.markdown-body img');
  await page.waitFor(`document.querySelector('dialog.media-viewer')?.open === true`, 3000);
  await page.send('Emulation.setEmulatedMedia', { media: 'print' });
  t.eq('print media hides an open media viewer', await page.evaluate(`getComputedStyle(document.querySelector('dialog.media-viewer')).display`), 'none');
  await page.send('Emulation.setEmulatedMedia', { media: '' });
  await press(page, 'Escape');
  await page.waitFor(`document.querySelector('dialog.media-viewer')?.open !== true`, 2000).catch(() => {});

  // Print metrics on the rich document under the dark/moss screen theme.
  await page.setViewport(688, 1000);
  await page.send('Emulation.setEmulatedMedia', { media: 'print' });
  await page.goto(`${server.url}/doc.md`);
  const ready = await page.waitFor(`Boolean(document.querySelector('.code-bar') && document.querySelector('.totop') && document.querySelector('.card-scrollbar') && document.querySelector('.toc-island') && document.querySelector('.media-viewer'))`, 5000);
  t.eq('print test page mounts the client chrome targets', ready, true);
  const metrics = await page.evaluate(`(() => {
    const hidden = (selector) => { const el = document.querySelector(selector); return !el || getComputedStyle(el).display === 'none'; };
    const article = document.querySelector('.markdown-body');
    const rgb = (value) => (value.match(/\\d+/g) || []).slice(0, 3).map(Number);
    const textColor = rgb(getComputedStyle(article).color);
    const style = (selector, prop) => { const el = article.querySelector(selector); return el ? getComputedStyle(el)[prop] : ''; };
    return {
      hidden: {
        topbar: hidden('.topbar'),
        crumbs: hidden('.gap-crumb'),
        nav: hidden('.nav-panel'),
        tocRail: hidden('.toc-rail'),
        tocInline: hidden('.toc-inline'),
        tocIsland: hidden('.toc-island'),
        islandHead: hidden('.island-head'),
        totop: hidden('.totop'),
        scrollbar: hidden('.card-scrollbar'),
        codebar: hidden('.code-bar'),
        find: hidden('.find-panel'),
        media: hidden('.media-viewer'),
      },
      htmlTheme: document.documentElement.dataset.theme,
      colorScheme: getComputedStyle(document.documentElement).colorScheme,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      cardBg: getComputedStyle(document.querySelector('.content-card')).backgroundColor,
      textColor,
      breaks: { pre: style('pre', 'breakInside'), blockquote: style('blockquote', 'breakInside'), img: style('img', 'breakInside'), table: style('table', 'breakInside'), tr: style('tr', 'breakInside'), li: style('li', 'breakInside'), h1: style('h1', 'breakAfter') },
    };
  })()`);
  t.eq('print hides topbar, crumbs, nav, TOC, island head, totop, scrollbar, code bar, find panel and media', Object.values(metrics.hidden), [true, true, true, true, true, true, true, true, true, true, true, true]);
  t.eq('print forces the light color scheme and white surfaces under a dark screen theme', [metrics.htmlTheme, metrics.colorScheme, metrics.bodyBg, metrics.cardBg], ['dark', 'light', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)']);
  t.eq('print text falls back to dark light-theme ink', metrics.textColor.every((channel) => channel < 100), true);
  t.eq('code, quotes, images, list items and rows avoid page breaks; tables may split; headings keep with the next block', metrics.breaks, { pre: 'avoid', blockquote: 'avoid', img: 'avoid', table: 'auto', tr: 'avoid', li: 'avoid', h1: 'avoid' });
  const pdf = await page.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
  const pdfBytes = Buffer.from(pdf.data, 'base64');
  t.eq('document print produces a PDF', [pdfBytes.subarray(0, 5).toString(), pdfBytes.length > 5000], ['%PDF-', true]);

  // Wide table with a long JDBC URL.
  await page.goto(`${server.url}/jdbc-table.md`);
  await page.waitFor(`document.querySelector('.markdown-body table') !== null`, 4000);
  const table = await page.evaluate(`(() => {
    const table = document.querySelector('.markdown-body table');
    const scroll = table?.closest('.table-scroll');
    const wrap = table?.closest('.markdown-body');
    const wr = wrap.getBoundingClientRect();
    const tr = table.getBoundingClientRect();
    const cells = Array.from(table.querySelectorAll('th, td'));
    const ths = Array.from(table.querySelectorAll('thead th'));
    const firstRow = Array.from(table.querySelectorAll('tbody tr:first-child td'));
    return {
      tableLayout: getComputedStyle(table).tableLayout,
      overflowX: getComputedStyle(scroll).overflowX,
      docOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
      contentWidth: Math.round(wr.width),
      tableFits: tr.left >= wr.left - 1 && tr.right <= wr.right + 1,
      cellsFit: cells.every((cell) => cell.scrollWidth <= cell.clientWidth + 1 && cell.getBoundingClientRect().right <= wr.right + 1),
      thNormalWrap: ths.every((th) => getComputedStyle(th).whiteSpace === 'normal' && getComputedStyle(th).overflowWrap === 'anywhere'),
      cellsAnywhere: cells.every((cell) => getComputedStyle(cell).overflowWrap === 'anywhere' && getComputedStyle(cell).wordBreak === 'break-word' && getComputedStyle(cell).minWidth === '0px'),
      urlWrapped: firstRow[4].getBoundingClientRect().height > 60,
    };
  })()`);
  t.eq('print keeps the wide table fixed-layout without clipping cells', [table.tableLayout, table.overflowX, table.tableFits, table.cellsFit, table.docOverflow, table.contentWidth >= 600], ['fixed', 'visible', true, true, true, true]);
  t.eq('print relaxes header/cell wrapping to anywhere and wraps the long JDBC URL', [table.thNormalWrap, table.cellsAnywhere, table.urlWrapped], [true, true, true]);
  const tablePdf = await page.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
  t.eq('wide-table print produces a PDF', Buffer.from(tablePdf.data, 'base64').subarray(0, 5).toString(), '%PDF-');

  // Directory and error pages keep content on white while hiding chrome.
  await page.goto(`${server.url}/`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('dirrows')`, 4000);
  const dir = await page.evaluate(`(() => { const hidden = (sel) => { const el = document.querySelector(sel); return !el || getComputedStyle(el).display === 'none'; }; return { topbar: hidden('.topbar'), nav: hidden('.nav-panel'), head: hidden('.island-head'), totop: hidden('.totop'), scrollbar: hidden('.card-scrollbar'), rows: Array.from(document.querySelectorAll('.dir-row')).filter((row) => row.getBoundingClientRect().height > 0).length, bg: getComputedStyle(document.body).backgroundColor }; })()`);
  t.eq('directory print hides chrome and keeps visible rows on white', [dir.topbar, dir.nav, dir.head, dir.totop, dir.scrollbar, dir.rows >= 1, dir.bg], [true, true, true, true, true, true, 'rgb(255, 255, 255)']);
  const dirPdf = await page.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
  t.eq('directory print produces a PDF', Buffer.from(dirPdf.data, 'base64').subarray(0, 5).toString(), '%PDF-');

  await page.goto(`${server.url}/missing-export.md`);
  const error = await page.evaluate(`(() => { const hidden = (sel) => { const el = document.querySelector(sel); return !el || getComputedStyle(el).display === 'none'; }; return { topbar: hidden('.topbar'), nav: hidden('.nav-panel'), card: Boolean(document.querySelector('.content-card')), title: document.querySelector('h1')?.textContent, bg: getComputedStyle(document.body).backgroundColor }; })()`);
  t.eq('error print hides chrome and keeps the error card on white', [error.topbar, error.nav, error.card, error.title, error.bg], [true, true, true, '页面不存在', 'rgb(255, 255, 255)']);
  const errorPdf = await page.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
  t.eq('error page print produces a PDF', Buffer.from(errorPdf.data, 'base64').subarray(0, 5).toString(), '%PDF-');
  await page.send('Emulation.setEmulatedMedia', { media: '' });
  await page.setViewport(1440, 900);
}

export async function run(t, ctx) {
  const pure = await loadExportPure(ctx.fixtureTempDir);
  assertExportRenderPure(t, pure);
  assertExportProgressPure(t, pure);
  await writeLongDocs(ctx.fixtureRoot);
  await prepareProgressFixtures(ctx);
  await withServer({ root: ctx.fixtureRoot, }, async (server) => {
    await ctx.withPage(async (page) => {
      await pngPaletteProbe(t, page, server);
      await pngFilename(t, page, server);
      await pngStagesAndCenteredOverlay(t, page, server);
      await pngSlowImageWaitAndCancel(t, page, server);
      await pngMissingImage(t, page, server);
      await pngScaling(t, page, server);
      await pngWideTable(t, page, server);
      await pngTooLong(t, page, server);
      await singleHtmlDoneLock(t, page, server);
      await printPdf(t, page, server);
    });
    await runSingleFileProgressDetail(t, ctx, server);
  });
}
