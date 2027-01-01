// BRW-08: navigation island interaction, caching, lazy loading and error recovery.
import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer, sleep } from '../../support/harness.mjs';
import { assertNavServerCancel } from '../_server-cancel.mjs';
import {
  realClick,
  realClickAt,
  waitForMounted,
  pressEscape,
  installNavProbe,
  setNavControl,
  readNavLog,
  readNavTimeLog,
  clearNavLog,
  touchStart,
  touchEnd,
  seedTree,
  seedEmptyDirs,
} from './_helpers.mjs';

async function waitForLog(page, predicate, timeout = 4000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const log = await readNavLog(page);
    if (predicate(log)) return log;
    await sleep(25);
  }
  return null;
}

async function waitForTimes(page, predicate, timeout = 4000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const times = await readNavTimeLog(page);
    if (predicate(times)) return times;
    await sleep(25);
  }
  return null;
}

async function openNav(page) {
  await realClick(page, '#nav-toggle');
  return page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'false'`, 2000);
}

async function navRowPoint(page, name) {
  return page.evaluate(`(() => {
    const rows = Array.from(document.querySelectorAll('#nav-panel .nav-row'));
    const el = rows.find((row) => row.textContent.trim() === ${JSON.stringify(name)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height), text: el.textContent.trim() };
  })()`);
}

async function waitNavRow(page, name, timeout = 3000) {
  return page.waitFor(`Array.from(document.querySelectorAll('#nav-panel .nav-row')).some((row) => row.textContent.trim() === ${JSON.stringify(name)})`, timeout);
}

async function clickNav(page, name) {
  await waitNavRow(page, name);
  const point = await navRowPoint(page, name);
  if (!point || point.w === 0) throw new Error(`nav row not visible: ${name}`);
  await realClickAt(page, point);
  return point;
}

async function tapNav(page, name) {
  await waitNavRow(page, name);
  const point = await navRowPoint(page, name);
  if (!point || point.w === 0) throw new Error(`nav row not visible: ${name}`);
  await touchStart(page, point);
  await sleep(20);
  await touchEnd(page);
  return point;
}

async function openDirs(page) {
  return page.evaluate(`Array.from(document.querySelectorAll('#nav-panel .nav-dir.is-open > .nav-row > span:not(.icon):not(.md-ripple)')).map((el) => el.textContent)`);
}

async function closeNav(page) {
  await pressEscape(page);
  return page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true'`, 1500);
}

async function outsidePoint(page) {
  return page.evaluate(`(() => {
    const host = document.querySelector('.markdown-body') || document.querySelector('.content-card');
    if (!host) return { x: 2, y: 2 };
    const r = host.getBoundingClientRect();
    for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.25], [0.25, 0.7]]) {
      const x = Math.round(r.left + r.width * fx);
      const y = Math.round(r.top + r.height * fy);
      const el = document.elementFromPoint(x, y);
      if (el && !el.closest('a, button, .nav-panel')) return { x, y };
    }
    return { x: 2, y: 2 };
  })()`);
}

export async function runBrw08(t, ctx) {
  const root = ctx.fixtureRoot;
  await seedEmptyDirs(root, ['other1/other2/other3/empty3', 'l1/l2/l3/empty3']);
  const extraMany = {};
  for (let index = 3; index < 40; index += 1) {
    extraMany[`many/file-${String(index).padStart(2, '0')}.md`] = `# f${index}\n`;
  }
  await seedTree(root, extraMany);

  try {
    await withServer({ root, noSettings: true }, async (server) => {
      const base = server.url;

      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await installNavProbe(page);

        // ---------- Default closed, open focus, aria, fixed overlay ----------
        await page.goto(`${base}/root.md`);
        await waitForMounted(page, 'nav');
        t.eq('BRW-08 nav island is in the shell manifest and reports no errors', await page.evaluate(`({ inManifest: document.body.dataset.islands.split(' ').includes('nav'), mounted: window.__miradorIslands.mounted.includes('nav'), errors: window.__miradorIslands.errors })`), { inManifest: true, mounted: true, errors: [] });
        t.eq('BRW-08 nav starts closed without data-nav-open', await page.evaluate(`({
          ariaHidden: document.getElementById('nav-panel').getAttribute('aria-hidden'),
          display: getComputedStyle(document.getElementById('nav-panel')).display,
          expanded: document.getElementById('nav-toggle').getAttribute('aria-expanded'),
          dataOpen: document.documentElement.hasAttribute('data-nav-open'),
        })`), { ariaHidden: 'true', display: 'none', expanded: 'false', dataOpen: false });
        const cardBefore = await page.evaluate(`Math.round(document.querySelector('.content-card').getBoundingClientRect().width)`);
        await openNav(page);
        t.eq('BRW-08 opening focuses the close button', await page.waitFor(`document.activeElement?.id === 'nav-close'`, 1500), true);
        t.eq('BRW-08 opening updates aria/html state', await page.evaluate(`({
          focus: document.activeElement?.id,
          dataOpen: document.documentElement.dataset.navOpen,
          expanded: document.getElementById('nav-toggle').getAttribute('aria-expanded'),
          hidden: document.getElementById('nav-panel').getAttribute('aria-hidden'),
          tree: document.querySelector('#nav-panel .nav-tree')?.getAttribute('role'),
          root: document.querySelector('#nav-panel .nav-root')?.textContent,
          position: getComputedStyle(document.getElementById('nav-panel')).position,
        })`), { focus: 'nav-close', dataOpen: '1', expanded: 'true', hidden: 'false', tree: 'tree', root: 'root', position: 'fixed' });
        t.eq('BRW-08 desktop nav is a fixed overlay that does not squeeze content', await page.evaluate(`Math.round(document.querySelector('.content-card').getBoundingClientRect().width)`), cardBefore);
        await pressEscape(page);
        t.eq('BRW-08 Escape closes and returns focus to the toggle', await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true' && document.documentElement.dataset.navOpen === '0' && document.activeElement?.id === 'nav-toggle'`, 2000), true);

        await openNav(page);
        await realClick(page, '#nav-toggle');
        t.eq('BRW-08 clicking the toggle while open closes it and focuses the toggle', await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true' && document.activeElement?.id === 'nav-toggle'`, 2000), true);

        await openNav(page);
        const outside = await outsidePoint(page);
        await realClickAt(page, outside);
        t.eq('BRW-08 outside click closes the nav panel', await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true' && document.documentElement.dataset.navOpen === '0'`, 2000), true);
        t.eq('BRW-08 outside click leaves focus off the toggle (recorded boundary)', await page.evaluate(`document.activeElement?.id === 'nav-toggle'`), false);

        // ---------- Idle prefetch root + spine; directories stay collapsed ----------
        await page.goto(`${base}/l1/other.md`);
        await waitForMounted(page, 'nav');
        const idleLog = await waitForLog(page, (log) => log.some((url) => url.includes('active=l1%2Fother.md')));
        t.eq('BRW-08 nav requests the active spine at idle before the panel is opened', Boolean(idleLog && idleLog.some((url) => url.includes('active=l1%2Fother.md'))), true);
        t.eq('BRW-08 panel is still closed when the idle request is observed', await page.evaluate(`document.getElementById('nav-panel').getAttribute('aria-hidden')`), 'true');
        await openNav(page);
        t.eq('BRW-08 opening on a file keeps every directory collapsed', await page.waitFor(`(() => {
          const open = Array.from(document.querySelectorAll('#nav-panel .nav-dir.is-open > .nav-row > span:not(.icon):not(.md-ripple)')).map((el) => el.textContent);
          return Boolean(document.querySelector('#nav-panel .nav-tree')) && open.length === 0 && !document.querySelector('#nav-panel .nav-file.is-active');
        })()`, 3000), true);
        await clickNav(page, 'l1');
        t.eq('BRW-08 expanding the current directory reveals and marks the active file', await page.waitFor(`(() => {
          const open = Array.from(document.querySelectorAll('#nav-panel .nav-dir.is-open > .nav-row > span:not(.icon):not(.md-ripple)')).map((el) => el.textContent);
          const active = document.querySelector('#nav-panel .nav-file.is-active');
          return open.includes('l1') && active?.textContent.includes('other.md') && active?.getAttribute('aria-current') === 'page';
        })()`, 3000), true);
        const logBeforeDirClick = (await readNavLog(page)).length;
        await clickNav(page, 'l2');
        t.eq('BRW-08 clicking a directory expands it without navigating', await page.waitFor(`(() => {
          const rows = Array.from(document.querySelectorAll('#nav-panel .nav-dir > .nav-row'));
          const l2 = rows.find((row) => row.textContent.trim() === 'l2');
          return l2?.getAttribute('aria-expanded') === 'true' && Array.from(document.querySelectorAll('#nav-panel .nav-dir > .nav-row')).some((row) => row.textContent.trim() === 'l3');
        })()`, 2000), true);
        t.eq('BRW-08 expanding a preloaded directory issues no new nav request', await page.evaluate(`location.pathname`), '/l1/other.md');
        t.eq('BRW-08 no extra request was made for preloaded children', (await readNavLog(page)).length, logBeforeDirClick);
        await clickNav(page, 'l1');
        t.eq('BRW-08 clicking an open directory collapses it without navigating', await page.waitFor(`(() => {
          const rows = Array.from(document.querySelectorAll('#nav-panel .nav-dir > .nav-row'));
          const l1 = rows.find((row) => row.textContent.trim() === 'l1');
          return l1?.getAttribute('aria-expanded') === 'false' && !rows.some((row) => row.textContent.trim() === 'l2');
        })()`, 2000), true);
        t.eq('BRW-08 collapsing a directory keeps the current page', await page.evaluate(`location.pathname`), '/l1/other.md');

        // File links navigate and close the drawer.
        await clickNav(page, 'root.md');
        t.eq('BRW-08 clicking a file navigates to it', await page.waitFor(`location.pathname === '/root.md' && document.readyState === 'complete'`, 5000), true);
        await waitForMounted(page, 'nav');
        t.eq('BRW-08 navigation leaves the new page nav closed', await page.evaluate(`({ hidden: document.getElementById('nav-panel').getAttribute('aria-hidden'), open: document.documentElement.hasAttribute('data-nav-open') })`), { hidden: 'true', open: false });

        // ---------- Media file click opens the media viewer, not the raw file ----------
        await page.goto(`${base}/root.md?raw=1`);
        await waitForMounted(page, 'nav');
        await openNav(page);
        await clickNav(page, 'cover.png');
        t.eq('BRW-08 clicking a media file in nav opens the media viewer', await page.waitFor(`document.querySelector('dialog.media-viewer')?.open === true && document.querySelector('dialog.media-viewer .media-name')?.textContent === 'cover.png'`, 3000), true);
        t.eq('BRW-08 nav media preview stays on the source page with a single item and closed nav', await page.evaluate(`({
          path: location.pathname,
          search: location.search,
          page: document.body.dataset.page,
          mediaIsland: window.__miradorIslands.mounted.includes('media'),
          hosts: document.querySelectorAll('.media-viewer-host').length,
          playlistNav: !!document.querySelector('dialog.media-viewer .media-nav'),
          navHidden: document.getElementById('nav-panel').getAttribute('aria-hidden'),
          errors: window.__miradorIslands.errors,
        })`), { path: '/root.md', search: '?raw=1', page: 'source', mediaIsland: false, hosts: 1, playlistNav: false, navHidden: 'true', errors: [] });
        await pressEscape(page);
        t.eq('BRW-08 Esc after a nav media preview returns focus to the nav toggle', await page.waitFor(`document.querySelector('dialog.media-viewer')?.open !== true && document.activeElement?.id === 'nav-toggle'`, 2500), true);
        // Closing a modal dialog leaves headless Chrome backgrounded; later
        // real pointer input would otherwise stall and rAF focus would not run.
        await page.send('Page.bringToFront');

        // ---------- Lazy single-level request + empty placeholder ----------
        await page.goto(`${base}/root.md`);
        await waitForMounted(page, 'nav');
        await clearNavLog(page);
        await openNav(page);
        await clickNav(page, 'other1');
        await clickNav(page, 'other2');
        t.eq('BRW-08 placeholder children are not requested before expansion', (await readNavLog(page)).some((url) => url.includes('dir=other1')), false);
        await clickNav(page, 'other3');
        const lazyLog = await waitForLog(page, (log) => log.some((url) => url.includes('dir=other1%2Fother2%2Fother3')));
        t.eq('BRW-08 expanding a placeholder requests exactly one dir level', [Boolean(lazyLog), lazyLog?.filter((url) => url.includes('dir=other1%2Fother2%2Fother3')).length], [true, 1]);
        t.eq('BRW-08 lazy response loads only direct children (other4 placeholder, no leaf.md)', await page.waitFor(`(() => {
          const rows = Array.from(document.querySelectorAll('#nav-panel .nav-row')).map((row) => row.textContent.trim());
          return rows.includes('empty3') && rows.includes('other4') && !rows.includes('leaf.md');
        })()`, 3000), true);
        await clickNav(page, 'other4');
        await waitForLog(page, (log) => log.some((url) => url.includes('dir=other1%2Fother2%2Fother3%2Fother4')));
        t.eq('BRW-08 expanding the next level loads leaf.md', await page.waitFor(`Array.from(document.querySelectorAll('#nav-panel .nav-row')).some((row) => row.textContent.trim() === 'leaf.md')`, 3000), true);
        await clickNav(page, 'empty3');
        t.eq('BRW-08 empty lazy directory shows the 空目录 state', await page.waitFor(`document.querySelector('#nav-panel .nav-empty')?.textContent.includes('空目录')`, 3000), true);

        // ---------- In-flight request merging ----------
        await page.goto(`${base}/root.md`);
        await waitForMounted(page, 'nav');
        await clearNavLog(page);
        await openNav(page);
        await clickNav(page, 'other1');
        await clickNav(page, 'other2');
        await setNavControl(page, { slow: 350 });
        await clickNav(page, 'other3');
        t.eq('BRW-08 loading state is shown while a dir request is in flight', await page.waitFor(`Array.from(document.querySelectorAll('#nav-panel .nav-status')).some((el) => el.textContent.includes('加载中'))`, 1500), true);
        await page.evaluate(`(() => {
          const row = Array.from(document.querySelectorAll('#nav-panel .nav-dir > .nav-row')).find((el) => el.textContent.trim() === 'other3');
          row.click(); row.click();
        })()`);
        await waitForLog(page, (log) => log.some((url) => url.includes('dir=other1%2Fother2%2Fother3')));
        await page.waitFor(`Array.from(document.querySelectorAll('#nav-panel .nav-row')).some((row) => row.textContent.trim() === 'other4')`, 3000);
        t.eq('BRW-08 rapid open/close/open merges into one in-flight dir request', (await readNavLog(page)).filter((url) => url.includes('dir=other1%2Fother2%2Fother3')).length, 1);
        await setNavControl(page, {});

        // ---------- Desktop hover preheat (150ms, hover:hover only) ----------
        // Timing is asserted from browser-side performance.now() records (not Node
        // sleeps): the preheat request must not be dispatched before the threshold.
        // The real HOVER_DELAY constant is pinned by check-source-contracts.
        await page.goto(`${base}/root.md`);
        await waitForMounted(page, 'nav');
        t.eq('BRW-08 desktop reports hover:hover', await page.evaluate(`matchMedia('(hover: hover)').matches`), true);
        await openNav(page);
        await clickNav(page, 'other1');
        await clickNav(page, 'other2');
        const hoverPoint = await navRowPoint(page, 'other3');
        // Clear any hover/click-induced request before timing the hover subcases.
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 });
        await sleep(250);
        await clearNavLog(page);

        // Enter and leave immediately: the pending preheat must be cancelled.
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hoverPoint.x, y: hoverPoint.y });
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 });
        await sleep(350);
        t.eq('BRW-08 leaving before the hover threshold cancels the preheat',
          (await readNavTimeLog(page)).some((entry) => entry.url.includes('dir=other1%2Fother2%2Fother3')), false);

        // Enter and stay: preheat must fire, and only after the real 150ms threshold.
        await clearNavLog(page);
        const hoverEnteredAt = await page.evaluate('performance.now()');
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hoverPoint.x, y: hoverPoint.y });
        const hoverTimes = await waitForTimes(page, (times) => times.some((entry) => entry.url.includes('dir=other1%2Fother2%2Fother3')), 3000);
        const preheat = hoverTimes ? hoverTimes.find((entry) => entry.url.includes('dir=other1%2Fother2%2Fother3')) : null;
        const preheatDelay = preheat ? preheat.t - hoverEnteredAt : -1;
        t.eq('BRW-08 hovering past 150ms preheats the placeholder children', Boolean(preheat), true, JSON.stringify({ hoverTimes }));
        t.eq('BRW-08 hover preheat is not dispatched before the 150ms threshold', preheatDelay >= 120 && preheatDelay <= 1500, true, JSON.stringify({ preheatDelay, hoverEnteredAt, preheat }));
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 });

        // ---------- Touch: no hover preheat, tap expands normally ----------
        await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
        await page.setViewport(390, 844);
        await page.goto(`${base}/root.md`);
        await waitForMounted(page, 'nav');
        t.eq('BRW-08 touch emulation reports hover:none and touch support', await page.evaluate(`({ none: matchMedia('(hover: none)').matches, hover: matchMedia('(hover: hover)').matches, touch: 'ontouchstart' in window })`), { none: true, hover: false, touch: true });
        await clearNavLog(page);
        await openNav(page);
        await tapNav(page, 'other1');
        await tapNav(page, 'other2');
        await page.waitFor(`Array.from(document.querySelectorAll('#nav-panel .nav-row')).some((row) => row.textContent.trim() === 'other3')`, 2500);
        const touchPoint = await navRowPoint(page, 'other3');
        await touchStart(page, touchPoint);
        await sleep(350);
        t.eq('BRW-08 touch hold does not hover-preheat', (await readNavLog(page)).some((url) => url.includes('dir=other1%2Fother2%2Fother3')), false);
        await touchEnd(page);
        t.eq('BRW-08 touch tap expands the placeholder through a normal click request', Boolean(await waitForLog(page, (log) => log.some((url) => url.includes('dir=other1%2Fother2%2Fother3')), 2500)), true);
        await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
        await page.setViewport(1440, 900);

        // ---------- Document-scoped expansion: fixed until refresh, then all collapsed ----------
        await page.evaluate(`localStorage.clear()`);
        await page.goto(`${base}/root.md`);
        await waitForMounted(page, 'nav');
        await clearNavLog(page);
        await openNav(page);
        t.eq('BRW-08 a freshly loaded page opens with every directory collapsed', await page.waitFor(`Boolean(document.querySelector('#nav-panel .nav-tree .nav-row')) && document.querySelectorAll('#nav-panel .nav-dir.is-open').length === 0`, 4000), true);
        await clickNav(page, 'other1');
        await clickNav(page, 'other2');
        await clickNav(page, 'other3');
        await waitForLog(page, (log) => log.some((url) => url.includes('dir=other1%2Fother2%2Fother3')));
        await page.waitFor(`Array.from(document.querySelectorAll('#nav-panel .nav-row')).some((row) => row.textContent.trim() === 'other4')`, 3000);
        t.eq('BRW-08 manual expansion stays in memory without writing localStorage', await page.evaluate(`({
          legacy: localStorage.getItem('mirador-nav-expanded'),
          keys: Object.keys(localStorage).filter((key) => key.startsWith('mirador-nav-expanded')),
        })`), { legacy: null, keys: [] });

        // Client-side page swap remounts the nav island: same-document expansion stays fixed.
        await clearNavLog(page);
        await page.evaluate(`window.__miradorShell.navigate('/l1/other.md')`);
        t.eq('BRW-08 SPA swap for the expansion test lands on another document', await page.waitFor(`location.pathname === '/l1/other.md' && document.body.dataset.page === 'doc'`, 8000), true);
        await waitForMounted(page, 'nav');
        await openNav(page);
        const spaRefetch = await waitForLog(page, (log) => log.some((url) => url.includes('dir=other1%2Fother2%2Fother3')), 4000);
        t.eq('BRW-08 SPA swap keeps manually expanded directories and refetches their children', {
          refetched: Boolean(spaRefetch && spaRefetch.some((url) => url.includes('dir=other1%2Fother2%2Fother3'))),
          open: await page.evaluate(`(() => { const rows = Array.from(document.querySelectorAll('#nav-panel .nav-dir.is-open > .nav-row > span:not(.icon):not(.md-ripple)')).map((el) => el.textContent); return rows.includes('other1') && rows.includes('other2') && rows.includes('other3'); })()`),
        }, { refetched: true, open: true });
        t.eq('BRW-08 SPA-refetched children render after reopening the nav', await page.waitFor(`Array.from(document.querySelectorAll('#nav-panel .nav-row')).some((row) => row.textContent.trim() === 'other4')`, 3000), true);

        // A full refresh starts from an empty expansion set and ignores legacy storage.
        await page.evaluate(`localStorage.setItem('mirador-nav-expanded', '["other1","other1/other2"]')`);
        await page.reload();
        await waitForMounted(page, 'nav');
        await openNav(page);
        await sleep(120);
        t.eq('BRW-08 full refresh collapses every directory and ignores legacy expanded storage', await page.evaluate(`({
          open: Array.from(document.querySelectorAll('#nav-panel .nav-dir.is-open > .nav-row > span:not(.icon):not(.md-ripple)')).map((el) => el.textContent),
          legacy: localStorage.getItem('mirador-nav-expanded'),
          errors: window.__miradorIslands.errors,
        })`), { open: [], legacy: '["other1","other1/other2"]', errors: [] });

        // Corrupt legacy storage is ignored without errors too.
        await page.evaluate(`localStorage.setItem('mirador-nav-expanded', '{broken')`);
        await page.reload();
        await waitForMounted(page, 'nav');
        await openNav(page);
        await sleep(120);
        t.eq('BRW-08 corrupt legacy storage is ignored, leaving every directory collapsed', await page.evaluate(`({
          open: Array.from(document.querySelectorAll('#nav-panel .nav-dir.is-open > .nav-row > span:not(.icon):not(.md-ripple)')).map((el) => el.textContent),
          errors: window.__miradorIslands.errors,
        })`), { open: [], errors: [] });

        // ---------- Loading, dir failure retry, root failure retry ----------
        await setNavControl(page, { slow: 400 });
        await page.reload();
        await waitForMounted(page, 'nav');
        await openNav(page);
        t.eq('BRW-08 root loading shows 加载中…', await page.waitFor(`Array.from(document.querySelectorAll('#nav-panel .nav-status')).some((el) => el.textContent.includes('加载中'))`, 1800), true);
        t.eq('BRW-08 root tree appears after slow response', await page.waitFor(`document.querySelectorAll('#nav-panel .nav-row').length > 0`, 3000), true);
        await setNavControl(page, {});

        await clearNavLog(page);
        await setNavControl(page, { failOnce: ['dir=other1%2Fother2%2Fother3'] });
        await page.reload();
        await waitForMounted(page, 'nav');
        await openNav(page);
        await clickNav(page, 'other1');
        await clickNav(page, 'other2');
        await clickNav(page, 'other3');
        t.eq('BRW-08 dir failure shows 加载失败 with a retry button', await page.waitFor(`(() => {
          const status = Array.from(document.querySelectorAll('#nav-panel .nav-status')).find((el) => el.textContent.includes('加载失败'));
          return Boolean(status && status.querySelector('.nav-retry'));
        })()`, 2500), true);
        await realClick(page, '#nav-panel .nav-retry');
        t.eq('BRW-08 dir retry refetches and renders the children', await page.waitFor(`Array.from(document.querySelectorAll('#nav-panel .nav-row')).some((row) => row.textContent.trim() === 'other4')`, 3000), true);
        t.eq('BRW-08 dir failure then retry issues two dir requests in total', (await readNavLog(page)).filter((url) => url.includes('dir=other1%2Fother2%2Fother3')).length, 2);

        await setNavControl(page, { fail: ['__mirador=nav'] });
        await page.reload();
        await waitForMounted(page, 'nav');
        await openNav(page);
        t.eq('BRW-08 root failure shows 导航加载失败 with a retry button', await page.waitFor(`(() => {
          const status = Array.from(document.querySelectorAll('#nav-panel .nav-status')).find((el) => el.textContent.includes('导航加载失败'));
          return Boolean(status && status.querySelector('.nav-retry')) && document.querySelectorAll('#nav-panel .nav-row').length === 0;
        })()`, 3000), true);
        await setNavControl(page, {});
        await realClick(page, '#nav-panel .nav-retry');
        t.eq('BRW-08 root retry clears the error and loads the tree', await page.waitFor(`document.querySelectorAll('#nav-panel .nav-row').length > 0 && !Array.from(document.querySelectorAll('#nav-panel .nav-status')).some((el) => el.textContent.includes('失败'))`, 3000), true);
        t.eq('BRW-08 root retry leaves no island errors', await page.evaluate(`window.__miradorIslands.errors`), []);

        // ---------- Active file scrolls into view ----------
        await page.goto(`${base}/many/file-39.md`);
        await waitForMounted(page, 'nav');
        await openNav(page);
        t.eq('BRW-08 deep current file starts hidden while every directory is collapsed', await page.evaluate(`({
          open: Array.from(document.querySelectorAll('#nav-panel .nav-dir.is-open > .nav-row > span:not(.icon):not(.md-ripple)')).map((el) => el.textContent),
          active: Boolean(document.querySelector('#nav-panel .nav-file.is-active')),
        })`), { open: [], active: false });
        await clickNav(page, 'many');
        t.eq('BRW-08 current file is marked active once its directory is expanded', await page.waitFor(`document.querySelector('#nav-panel .nav-file.is-active')?.textContent.includes('file-39.md')`, 3000), true);
        t.eq('BRW-08 active file scrolls into the visible panel area', await page.waitFor(`(() => {
          const panel = document.getElementById('nav-panel');
          const active = panel.querySelector('.nav-file.is-active');
          if (!active) return false;
          const pr = panel.getBoundingClientRect();
          const ar = active.getBoundingClientRect();
          return panel.scrollTop > 0 && ar.top >= pr.top && ar.bottom <= pr.bottom && ar.height > 0;
        })()`, 3000), true);
        t.eq('BRW-08 current directory ancestor is expanded after the click', (await openDirs(page)).includes('many'), true);

        // ---------- Mobile drawer + scrim ----------
        await page.setViewport(390, 844);
        await page.goto(`${base}/root.md`);
        await waitForMounted(page, 'nav');
        const mobileCardBefore = await page.evaluate(`Math.round(document.querySelector('.content-card').getBoundingClientRect().width)`);
        await openNav(page);
        const mobileOpen = await page.evaluate(`(() => {
          const panel = document.getElementById('nav-panel');
          const pr = panel.getBoundingClientRect();
          return {
            panelLeft: Math.round(pr.left), panelWidth: Math.round(pr.width),
            scrimDisplay: getComputedStyle(document.getElementById('nav-scrim')).display,
            cardWidth: Math.round(document.querySelector('.content-card').getBoundingClientRect().width),
            dataOpen: document.documentElement.dataset.navOpen,
          };
        })()`);
        t.eq('BRW-08 mobile opens a left drawer over a scrim without resizing content', mobileOpen, { panelLeft: 0, panelWidth: 292, scrimDisplay: 'block', cardWidth: mobileCardBefore, dataOpen: '1' });
        const scrimPoint = { x: mobileOpen.panelWidth + 40, y: 300 };
        await realClickAt(page, scrimPoint);
        t.eq('BRW-08 clicking the scrim closes the mobile drawer', await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true' && document.documentElement.dataset.navOpen === '0' && getComputedStyle(document.getElementById('nav-scrim')).display === 'none'`, 2000), true);
        await page.setViewport(1440, 900);

        // ---------- Opening on a directory keeps every directory collapsed ----------
        await page.goto(`${base}/l1/l2/`);
        await waitForMounted(page, 'nav');
        await openNav(page);
        t.eq('BRW-08 opening on a directory keeps every directory collapsed', await page.waitFor(`(() => {
          const open = Array.from(document.querySelectorAll('#nav-panel .nav-dir.is-open > .nav-row > span:not(.icon):not(.md-ripple)')).map((el) => el.textContent);
          return Boolean(document.querySelector('#nav-panel .nav-tree')) && open.length === 0 && !Array.from(document.querySelectorAll('#nav-panel .nav-row')).some((row) => row.textContent.trim() === 'l3');
        })()`, 3000), true);
        await clickNav(page, 'l1');
        await clickNav(page, 'l2');
        t.eq('BRW-08 manually expanding the directory path reveals its children', await page.waitFor(`(() => {
          const open = Array.from(document.querySelectorAll('#nav-panel .nav-dir.is-open > .nav-row > span:not(.icon):not(.md-ripple)')).map((el) => el.textContent);
          return open.includes('l1') && open.includes('l2') && Array.from(document.querySelectorAll('#nav-panel .nav-row')).some((row) => row.textContent.trim() === 'l3');
        })()`, 3000), true);
        await closeNav(page);

        // ---------- Partial tree from an unreadable child dir ----------
        await chmod(join(root, 'alpha'), 0o000);
        const alphaRestricted = await readdir(join(root, 'alpha')).then(() => false, () => true);
        if (alphaRestricted) {
          await page.goto(`${base}/root.md`);
          await waitForMounted(page, 'nav');
          await openNav(page);
          t.eq('BRW-08 unreadable child dir surfaces the partial notice', await page.waitFor(`document.querySelector('#nav-panel .nav-note')?.textContent.includes('部分目录无法读取，内容未显示')`, 3000), true);
          t.eq('BRW-08 partial tree keeps the unreadable directory node without children', await page.evaluate(`(() => {
            const rows = Array.from(document.querySelectorAll('#nav-panel .nav-dir > .nav-row')).map((row) => row.textContent.trim());
            const alpha = Array.from(document.querySelectorAll('#nav-panel .nav-dir > .nav-row')).find((row) => row.textContent.trim() === 'alpha');
            return { rows, alphaExpanded: alpha?.getAttribute('aria-expanded') };
          })()`), { rows: ['alpha', 'l1', 'many', 'other1'], alphaExpanded: 'false' });
        } else {
          t('BRW-08 partial-notice state skipped (process can read mode-000 dir as root)', true);
        }
        await chmod(join(root, 'alpha'), 0o755);
      });

    });
  } finally {
    await chmod(join(root, 'alpha'), 0o755).catch(() => {});
  }
  // Aborting /_nav (leaving/refreshing) must stop the server-side blocking tree
  // build too, not let it run to completion in the background.
  await assertNavServerCancel(t, ctx);
}
