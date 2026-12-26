// BRW-04: breadcrumbs and return-to-row positioning (real Chrome history).
import { join } from 'node:path';
import { withServer, fetchText, sleep } from '../../support/harness.mjs';
import {
  realClick,
  waitForMounted,
  seedTree,
  writeZipFile,
  encodePath,
  readStorage,
  writeStorage,
  clearStorage,
} from './_helpers.mjs';

const STORAGE_KEY = 'mirador:dir-return';

async function readReturn(page) {
  const raw = await readStorage(page, STORAGE_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return raw; }
}

async function goRoot(page, base) {
  await page.goto(`${base}/`);
  await waitForMounted(page, 'dirrows');
}

async function scrollRowCenter(page, selector) {
  return page.evaluate(`(() => {
    const row = document.querySelector(${JSON.stringify(selector)});
    if (!row) return null;
    row.scrollIntoView({ block: 'center' });
    return new Promise((resolve) => requestAnimationFrame(() => {
      const card = document.querySelector('.content-card');
      const rect = row.getBoundingClientRect();
      resolve({ y: Math.round(card.scrollTop), visible: rect.top >= 0 && rect.bottom <= window.innerHeight, top: Math.round(rect.top) });
    }));
  })()`);
}

async function waitForReturn(page, selector) {
  return page.waitFor(`document.querySelector(${JSON.stringify(selector)})?.classList.contains('is-return') === true`, 3000);
}

async function waitForReturnCleared(page, selector) {
  return page.waitFor(`document.querySelector(${JSON.stringify(selector)})?.classList.contains('is-return') === false`, 4000);
}

async function waitPath(page, pathname, timeout = 5000) {
  return page.waitFor(`location.pathname === ${JSON.stringify(pathname)} && document.readyState === 'complete'`, timeout);
}

async function waitBack(page, timeout = 5000) {
  return page.waitFor(`document.readyState === 'complete'`, timeout);
}

export async function runBrw04(t, ctx) {
  const root = ctx.fixtureRoot;
  const rows = {};
  for (let index = 0; index < 40; index += 1) {
    rows[`row-${String(index).padStart(2, '0')}.md`] = `# row ${index}\n`;
  }
  await seedTree(root, rows);
  await seedTree(root, {
    'sub/other.md': '# other\n',
    'sub/needle-fallback.txt': Buffer.from([0xff, 0xfe, 0x00, 0x00, 0x41, 0x00, 0x00, 0x00]),
  });
  await writeZipFile(join(root, 'bundle.zip'), [
    { name: 'docs/a.md', data: '# Archive A\n' },
    { name: 'docs/sub/b.md', data: '# Archive B\n' },
    { name: 'docs/empty/', dir: true },
  ]);

  await withServer({ root, noSettings: true }, async (server) => {
    const base = server.url;

    // ---------- HTTP/browser breadcrumb contract ----------
    const search = await fetchText(`${base}/search?__mirador=search&q=needle`);
    t.eq('BRW-04 search crumbs end with the 搜索 tail', search.text.includes('<span class="current">搜索</span>'), true);
    const fallbackHead = /<a class="result-head"[^>]*data-return-dir="\/sub\/" data-return-file="needle-fallback\.txt"[^>]*>/.exec(search.text);
    t.eq('BRW-04 search fallback result exposes data-return-dir/file', Boolean(fallbackHead), true);

    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 620);

      // Directory crumbs render encoded ancestor links and a text current segment.
      await page.goto(`${base}/alpha/nested/`);
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 nested directory crumbs link encoded ancestors and keep current text', await page.evaluate(`({
        links: Array.from(document.querySelectorAll('.gap-crumb .crumbs a')).map((a) => [a.textContent, a.getAttribute('href')]),
        current: document.querySelector('.gap-crumb .crumbs .current')?.textContent,
        currentLink: document.querySelector('.gap-crumb .crumbs .current')?.tagName,
      })`), { links: [['root', '/'], ['alpha', '/alpha/']], current: 'nested', currentLink: 'SPAN' });

      // ---- 1. File row -> browser back restores scroll and highlights the row ----
      await goRoot(page, base);
      const beforeFile = await scrollRowCenter(page, '.dir-row[data-file="row-20.md"]');
      t.eq('BRW-04 a lower file row was scrolled into view before clicking', Boolean(beforeFile && beforeFile.y > 100 && beforeFile.visible), true, JSON.stringify(beforeFile));
      await realClick(page, '.dir-row[data-file="row-20.md"] a.nm');
      t.eq('BRW-04 clicking the file row opens the file page', await waitPath(page, '/row-20.md'), true);
      t.eq('BRW-04 click records source directory, row name and scroll offset serially', await page.evaluate(`(() => {
        const raw = sessionStorage.getItem('mirador:dir-return');
        try { const parsed = JSON.parse(raw || '[]'); return { dir: parsed[0]?.dir, file: parsed[0]?.file, y: parsed[0]?.y, at: typeof parsed[0]?.at }; } catch { return null; }
      })()`), { dir: '/', file: 'row-20.md', y: beforeFile.y, at: 'number' });
      await page.evaluate(`history.back()`);
      t.eq('BRW-04 browser back from a file returns to the directory', await waitPath(page, '/'), true);
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 browser back highlights the source file row and restores scroll', await waitForReturn(page, '.dir-row[data-file="row-20.md"]'), true);
      const afterBack = await page.evaluate(`(() => {
        const row = document.querySelector('.dir-row[data-file="row-20.md"]');
        const card = document.querySelector('.content-card');
        return { y: Math.round(card.scrollTop), highlighted: row?.classList.contains('is-return'), storage: sessionStorage.getItem('mirador:dir-return') };
      })()`);
      t.eq('BRW-04 scroll offset is restored to the saved value and the record is consumed', {
        yClose: Math.abs(afterBack.y - beforeFile.y) <= 2,
        highlighted: afterBack.highlighted,
        consumed: afterBack.storage,
      }, { yClose: true, highlighted: true, consumed: null });
      t.eq('BRW-04 is-return paints a visible highlight', await page.waitFor(`getComputedStyle(document.querySelector('.dir-row[data-file="row-20.md"]')).backgroundColor !== 'rgba(0, 0, 0, 0)'`, 1200), true);
      const flashStart = Date.now();
      await waitForReturnCleared(page, '.dir-row[data-file="row-20.md"]');
      const flashMs = Date.now() - flashStart;
      t.eq('BRW-04 is-return clears after roughly 2200ms', flashMs >= 1900 && flashMs <= 3400, true, `${flashMs}ms`);

      // Browser forward/back: forward reopens the file; the consumed record is not re-applied.
      await page.evaluate(`history.forward()`);
      t.eq('BRW-04 browser forward returns to the file page', await waitPath(page, '/row-20.md'), true);
      await page.evaluate(`history.back()`);
      t.eq('BRW-04 second back returns to the directory', await waitPath(page, '/'), true);
      await waitForMounted(page, 'dirrows');
      await sleep(250);
      t.eq('BRW-04 consumed return record is not applied again on a second back', await page.evaluate(`({ highlights: document.querySelectorAll('.dir-row.is-return').length, storage: sessionStorage.getItem('mirador:dir-return') })`), { highlights: 0, storage: null });

      // ---- 2. Directory row -> back; encoded directory; nested isolation ----
      await goRoot(page, base);
      const beforeDir = await scrollRowCenter(page, '.dir-row[data-name="alpha"]');
      await realClick(page, '.dir-row[data-name="alpha"] a.nm');
      t.eq('BRW-04 clicking a folder row opens the subdirectory', await waitPath(page, '/alpha/'), true);
      t.eq('BRW-04 folder click records the folder row', await page.evaluate(`(() => {
        const parsed = JSON.parse(sessionStorage.getItem('mirador:dir-return') || '[]');
        return { dir: parsed[0]?.dir, file: parsed[0]?.file, y: parsed[0]?.y, at: typeof parsed[0]?.at };
      })()`), { dir: '/', file: 'alpha', y: beforeDir.y, at: 'number' });
      await page.evaluate(`history.back()`);
      t.eq('BRW-04 back from a folder returns to the parent', await waitPath(page, '/'), true);
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 back from a folder highlights the folder row', await waitForReturn(page, '.dir-row[data-name="alpha"]'), true);
      t.eq('BRW-04 folder scroll offset restored', await page.evaluate(`Math.abs(Math.round(document.querySelector('.content-card').scrollTop) - ${beforeDir.y}) <= 2`), true);

      await goRoot(page, base);
      await realClick(page, '.dir-row[data-name="中文 目录"] a.nm');
      t.eq('BRW-04 encoded folder name opens its encoded URL', await waitPath(page, `/${encodeURIComponent('中文 目录')}/`), true);
      await page.evaluate(`history.back()`);
      await waitPath(page, '/');
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 back from an encoded folder relocates the encoded row', await waitForReturn(page, '.dir-row[data-name="中文 目录"]'), true);

      // Nested directory record is independent from the root record.
      await page.goto(`${base}/alpha/`);
      await waitForMounted(page, 'dirrows');
      await realClick(page, '.dir-row[data-name="nested"] a.nm');
      t.eq('BRW-04 nested directory opens', await waitPath(page, '/alpha/nested/'), true);
      await page.evaluate(`history.back()`);
      await waitPath(page, '/alpha/');
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 nested record highlights the nested directory row', await waitForReturn(page, '.dir-row[data-name="nested"]'), true);
      // ---- 3. File breadcrumb return (records file name, no y; centers the row) ----
      await goRoot(page, base);
      await page.evaluate(`sessionStorage.removeItem('mirador:dir-return')`);
      const beforeCrumb = await scrollRowCenter(page, '.dir-row[data-file="row-30.md"]');
      await realClick(page, '.dir-row[data-file="row-30.md"] a.nm');
      await waitPath(page, '/row-30.md');
      await waitForMounted(page, 'filetools');
      t.eq('BRW-04 file page crumbs link root and parent directory', await page.evaluate(`Array.from(document.querySelectorAll('.gap-crumb .crumbs a')).map((a) => [a.textContent, a.getAttribute('href')])`), [['root', '/']]);
      await realClick(page, '.gap-crumb .crumbs a[href="/"]');
      await waitPath(page, '/');
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 file breadcrumb return highlights the source file row', await waitForReturn(page, '.dir-row[data-file="row-30.md"]'), true);
      const centered = await page.evaluate(`(() => {
        const row = document.querySelector('.dir-row[data-file="row-30.md"]');
        const r = row.getBoundingClientRect();
        const card = document.querySelector('.content-card').getBoundingClientRect();
        return {
          visible: r.top >= Math.max(0, card.top) && r.bottom <= Math.min(innerHeight, card.bottom) && r.height > 0,
          scrollTop: Math.round(document.querySelector('.content-card').scrollTop),
          centered: Math.abs((r.top + r.bottom) / 2 - (card.top + card.bottom) / 2) <= 80,
          storage: sessionStorage.getItem('mirador:dir-return'),
        };
      })()`);
      t.eq('BRW-04 breadcrumb return centers the row without an explicit y and consumes the record', {
        visible: centered.visible,
        moved: centered.scrollTop > 0,
        consumed: centered.storage,
      }, { visible: true, moved: true, consumed: null });
      t.eq('BRW-04 breadcrumb return centres the source row in the scroll container', centered.centered, true, JSON.stringify(centered));

      // Archive file breadcrumb returns to its virtual directory and highlights the entry.
      await page.goto(`${base}/bundle.zip/docs/a.md`);
      await waitForMounted(page, 'filetools');
      t.eq('BRW-04 archive file crumbs link virtual ancestors', await page.evaluate(`Array.from(document.querySelectorAll('.gap-crumb .crumbs a')).map((a) => [a.textContent, a.getAttribute('href')])`), [['root', '/'], ['bundle.zip', '/bundle.zip/'], ['docs', '/bundle.zip/docs/']]);
      await realClick(page, '.gap-crumb .crumbs a[href="/bundle.zip/docs/"]');
      await waitPath(page, '/bundle.zip/docs/');
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 archive breadcrumb return highlights the archive file row', await waitForReturn(page, '.dir-row[data-file="a.md"]'), true);

      // ---- 4. Real directory and archive virtual directory records never cross ----
      await goRoot(page, base);
      await clearStorage(page, STORAGE_KEY);
      await realClick(page, '.dir-row[data-file="bundle.zip"] a.nm');
      await waitPath(page, '/bundle.zip/');
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 entering an archive keeps the real-directory record', (await readReturn(page))?.map((entry) => entry.dir), ['/']);
      await realClick(page, '.dir-row[data-name="docs"] a.nm');
      await waitPath(page, '/bundle.zip/docs/');
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 archive virtual directory saves its own record alongside the real one', (await readReturn(page))?.map((entry) => entry.dir).sort(), ['/', '/bundle.zip/']);
      await page.evaluate(`history.back()`);
      await waitPath(page, '/bundle.zip/');
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 returning to the archive root highlights docs and keeps the real record', { highlight: await waitForReturn(page, '.dir-row[data-name="docs"]'), dirs: (await readReturn(page))?.map((entry) => entry.dir) }, { highlight: true, dirs: ['/'] });
      await page.evaluate(`history.back()`);
      await waitPath(page, '/');
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 returning to the real root highlights the archive row and consumes everything', { highlight: await waitForReturn(page, '.dir-row[data-file="bundle.zip"]'), storage: await readStorage(page, STORAGE_KEY) }, { highlight: true, storage: null });

      // ---- 5. Search fallback result -> directory row highlight ----
      await page.goto(`${base}/search?__mirador=search&q=needle`);
      await waitForMounted(page, 'search');
      t.eq('BRW-04 search page crumbs end with 搜索 and the fallback link exposes return data', await page.evaluate(`({
        tail: document.querySelector('.gap-crumb .crumbs .current')?.textContent,
        tailLink: document.querySelector('.gap-crumb .crumbs .current')?.tagName,
        dir: document.querySelector('a.result-head[data-return-dir]')?.dataset.returnDir,
        file: document.querySelector('a.result-head[data-return-dir]')?.dataset.returnFile,
        scene: document.querySelector('a.result-head[data-return-dir]')?.getAttribute('data-loading-scene'),
      })`), { tail: '搜索', tailLink: 'SPAN', dir: '/sub/', file: 'needle-fallback.txt', scene: 'generic' });
      await realClick(page, 'a.result-head[data-return-dir]');
      t.eq('BRW-04 search fallback returns to the containing directory', await waitPath(page, '/sub/'), true);
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 search fallback highlights the matched file row', await waitForReturn(page, '.dir-row[data-file="needle-fallback.txt"]'), true);
      t.eq('BRW-04 search fallback record is consumed', await readStorage(page, STORAGE_KEY), null);

      // ---- 6. Non-navigating interactions never record ----
      await goRoot(page, base);
      await clearStorage(page, STORAGE_KEY);
      await waitForMounted(page, 'media');
      await realClick(page, '.dir-row[data-file="pixel.png"] a.nm');
      t.eq('BRW-04 media preview opens without recording', await page.waitFor(`document.querySelector('dialog.media-viewer')?.open === true`, 3000), true);
      t.eq('BRW-04 media row click writes no return record', await readStorage(page, STORAGE_KEY), null);
      await realClick(page, 'dialog.media-viewer button[data-media="close"]');
      await page.waitFor(`document.querySelector('dialog.media-viewer')?.open !== true`, 2000);

      await clearStorage(page, STORAGE_KEY);
      await realClick(page, '.dir-row[data-file="home.md"] .dl[href*="download=1"]');
      await sleep(200);
      t.eq('BRW-04 download action writes no return record and stays on the page', { storage: await readStorage(page, STORAGE_KEY), path: await page.evaluate(`location.pathname`) }, { storage: null, path: '/' });

      await clearStorage(page, STORAGE_KEY);
      await realClick(page, '.dir-row[data-name="alpha"] .dl.zip');
      await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000);
      t.eq('BRW-04 folder-zip action writes no return record', await readStorage(page, STORAGE_KEY), null);
      t.eq('BRW-04 folder-zip action keeps the directory page', await page.evaluate(`location.pathname`), '/');

      await clearStorage(page, STORAGE_KEY);
      await realClick(page, '.dir-row[data-file="home.md"] .meta-size', { modifiers: 4 });
      await sleep(120);
      t.eq('BRW-04 modified click writes no record and does not navigate', { storage: await readStorage(page, STORAGE_KEY), path: await page.evaluate(`location.pathname`) }, { storage: null, path: '/' });
      const middle = await page.evaluate(`(() => { const r = document.querySelector('.dir-row[data-file="home.md"] .meta-size').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: middle.x, y: middle.y, button: 'middle', buttons: 4, clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: middle.x, y: middle.y, button: 'middle', buttons: 0, clickCount: 1 });
      await sleep(120);
      t.eq('BRW-04 middle click writes no record', await readStorage(page, STORAGE_KEY), null);

      // ---- 7. Storage format: legacy object, corrupt, expired, missing row, max 24, cleanup ----
      await clearStorage(page, STORAGE_KEY);
      await writeStorage(page, STORAGE_KEY, JSON.stringify({ dir: '/', file: 'row-05.md', y: 140, at: await page.evaluate(`Date.now()`) }));
      await goRoot(page, base);
      t.eq('BRW-04 legacy single-object storage is still consumed', { highlight: await waitForReturn(page, '.dir-row[data-file="row-05.md"]'), storage: await readStorage(page, STORAGE_KEY) }, { highlight: true, storage: null });
      t.eq('BRW-04 legacy record y restores scroll', await page.evaluate(`Math.abs(Math.round(document.querySelector('.content-card').scrollTop) - 140) <= 2`), true);

      await writeStorage(page, STORAGE_KEY, '{broken json');
      await goRoot(page, base);
      t.eq('BRW-04 corrupt storage is ignored, cleared and produces no island errors', await page.evaluate(`({ storage: sessionStorage.getItem('mirador:dir-return'), errors: window.__miradorIslands.errors, highlights: document.querySelectorAll('.dir-row.is-return').length })`), { storage: null, errors: [], highlights: 0 });

      await writeStorage(page, STORAGE_KEY, JSON.stringify([{ dir: '/', file: 'row-05.md', y: 140, at: await page.evaluate(`Date.now() - 11 * 60 * 1000`) }]));
      await goRoot(page, base);
      t.eq('BRW-04 expired records (>10 minutes) are dropped without highlighting', await page.evaluate(`({ storage: sessionStorage.getItem('mirador:dir-return'), highlights: document.querySelectorAll('.dir-row.is-return').length })`), { storage: null, highlights: 0 });

      await writeStorage(page, STORAGE_KEY, JSON.stringify([{ dir: '/', file: 'missing-row.md', y: 240, at: await page.evaluate(`Date.now()`) }]));
      await goRoot(page, base);
      t.eq('BRW-04 a missing row still restores y without highlighting anything', await page.waitFor(`(() => {
        return Math.abs(Math.round(document.querySelector('.content-card').scrollTop) - 240) <= 2 && document.querySelectorAll('.dir-row.is-return').length === 0;
      })()`, 2000), true);
      t.eq('BRW-04 missing-row record is consumed', await readStorage(page, STORAGE_KEY), null);

      // Per-directory records: visiting /alpha/ consumes only its own record.
      await clearStorage(page, STORAGE_KEY);
      await writeStorage(page, STORAGE_KEY, JSON.stringify([
        { dir: '/', file: 'row-05.md', y: 140, at: await page.evaluate(`Date.now()`) },
        { dir: '/alpha/', file: 'child.md', y: 0, at: await page.evaluate(`Date.now()`) },
      ]));
      await page.goto(`${base}/alpha/`);
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 visiting /alpha/ consumes only its own record', { highlight: await waitForReturn(page, '.dir-row[data-file="child.md"]'), dirs: (await readReturn(page))?.map((entry) => entry.dir) }, { highlight: true, dirs: ['/'] });
      await page.goto(`${base}/`);
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 the root record survives the nested visit and applies later', { highlight: await waitForReturn(page, '.dir-row[data-file="row-05.md"]'), storage: await readStorage(page, STORAGE_KEY) }, { highlight: true, storage: null });

      // Maximum 24 records: a new click drops the oldest record.
      await clearStorage(page, STORAGE_KEY);
      const now = await page.evaluate(`Date.now()`);
      const seeded = Array.from({ length: 24 }, (_, index) => ({
        dir: `/x-${String(index).padStart(2, '0')}/`,
        file: `f-${index}.md`,
        y: 0,
        at: now,
      }));
      await writeStorage(page, STORAGE_KEY, JSON.stringify(seeded));
      await goRoot(page, base);
      await realClick(page, '.dir-row[data-file="home.md"] a.nm');
      await waitPath(page, '/home.md');
      const capped = await readReturn(page);
      t.eq('BRW-04 return storage keeps at most 24 records', { length: capped.length, oldestDropped: !capped.some((entry) => entry.dir === '/x-00/'), newestKept: capped.some((entry) => entry.dir === '/x-23/'), currentSaved: capped.some((entry) => entry.dir === '/' && entry.file === 'home.md') }, { length: 24, oldestDropped: true, newestKept: true, currentSaved: true });

      // Same-directory saves replace the previous record.
      await clearStorage(page, STORAGE_KEY);
      await page.evaluate(`sessionStorage.setItem('mirador:dir-return', JSON.stringify([{ dir: '/alpha/', file: 'old.md', y: 5, at: Date.now() }]))`);
      await page.goto(`${base}/alpha/`);
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-04 the seeded /alpha/ record is consumed on entry', await readStorage(page, STORAGE_KEY), null);
      await realClick(page, '.dir-row[data-file="child.md"] a.nm');
      await waitPath(page, '/alpha/child.md');
      const savedOne = await readReturn(page);
      t.eq('BRW-04 one record per directory is stored', { length: savedOne.length, dir: savedOne[0].dir, file: savedOne[0].file }, { length: 1, dir: '/alpha/', file: 'child.md' });

      // bfcache pageshow re-applies the return target for the current directory.
      await goRoot(page, base);
      await writeStorage(page, STORAGE_KEY, JSON.stringify([{ dir: '/', file: 'row-05.md', y: 120, at: await page.evaluate(`Date.now()`) }]));
      await page.evaluate(`window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))`);
      t.eq('BRW-04 persisted pageshow applies the pending record', await waitForReturn(page, '.dir-row[data-file="row-05.md"]'), true);
      t.eq('BRW-04 pageshow restores scroll and consumes the record', await page.evaluate(`({ y: Math.round(document.querySelector('.content-card').scrollTop), storage: sessionStorage.getItem('mirador:dir-return') })`), { y: 120, storage: null });
      t.eq('BRW-04 all interactions leave no island errors', await page.evaluate(`window.__miradorIslands.errors`), []);
    });
  });
}
