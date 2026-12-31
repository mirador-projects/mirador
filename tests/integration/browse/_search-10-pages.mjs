// BRW-10: pagination in the dual-scope UI (name offset pages, content walk pages,
// scroll auto-load, loading/failure/retry, abort on new query/route change, synthetic empty pages).
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sleep, withServer } from '../../support/harness.mjs';

const QUERY = 'pagehitneedle';

const overlayOpen = (page) => page.waitFor(`Boolean(document.querySelector('[data-gs-overlay]'))`, 2000);
const overlayClosed = (page) => page.waitFor(`!document.querySelector('[data-gs-overlay]')`, 2000);
const typeQuery = (page, value) => page.evaluate(`(() => { const input = document.getElementById('gs-input'); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const focusId = (page) => page.evaluate(`document.activeElement?.id || document.activeElement?.tagName || ''`);
const activeId = (page) => page.evaluate(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') || ''`);

async function realClick(page, selector) {
  const point = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!point) throw new Error(`missing ${selector}`);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
}

const snapshot = (page) => page.evaluate(`(() => { const body = document.querySelector('.gs-body'); const options = Array.from(document.querySelectorAll('[role=option]')); const wrap = document.querySelector('.gs-more-wrap'); const retry = document.querySelector('[data-gs-more-retry]'); const status = document.querySelector('[data-gs-more-status]'); return { state: document.querySelector('.gs-results')?.dataset.state, summary: document.querySelector('.gs-summary')?.textContent, files: document.querySelectorAll('.gs-file').length, groups: document.querySelectorAll('.gs-group').length, dirs: document.querySelectorAll('.gs-dir').length, lines: document.querySelectorAll('.gs-line').length, optionIds: options.map((o) => o.id), hiddenOptions: options.filter((o) => o.hidden).length, selected: document.querySelector('.gs-item[aria-selected=true]')?.id || '', active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant') || '', busy: body?.getAttribute('aria-busy') || '', wrapHidden: wrap?.hidden ?? null, retryHidden: retry?.hidden ?? null, retryText: retry?.textContent ?? '', loadMoreButtons: document.querySelectorAll('[data-gs-more], .gs-more-btn').length, statusHidden: status?.hidden ?? null, statusText: status?.textContent ?? '', scrollTop: body ? Math.round(body.scrollTop) : -1, scrollHeight: body ? Math.round(body.scrollHeight) : -1, clientHeight: body ? Math.round(body.clientHeight) : -1, badgeCount: document.querySelectorAll('.gs-file-count').length, expands: document.querySelectorAll('[data-gs-expand]').length, activeTab: document.querySelector('.gs-tab.is-active')?.textContent || '', focus: document.activeElement?.id || '' }; })()`);
const scrollBottom = (page) => page.evaluate(`(() => { const b = document.querySelector('.gs-body'); b.scrollTop = b.scrollHeight; b.dispatchEvent(new Event('scroll')); return Math.round(b.scrollTop); })()`);

export async function runBrw10Pages(t, ctx) {
  const tmp = await mkdtemp(join(tmpdir(), 'mirador-brw10-pages-'));
  const root = join(tmp, 'root');
  await mkdir(root, { recursive: true });
  for (let i = 0; i < 55; i += 1) {
    const body = i === 0 ? Array.from({ length: 5 }, (_, j) => `line ${j + 1} ${QUERY}`).join('\n') + '\n' : `${QUERY} file ${i}\n`;
    await writeFile(join(root, `pagehitneedle-${String(i).padStart(2, '0')}.txt`), body);
  }
  try {
    await withServer({ root, unitName: 'brw10-pages' }, async (server) => {
      await ctx.withPage(async (page) => {
        await page.goto(`${server.url}/pagehitneedle-00.txt`);
        await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
        await realClick(page, '#gs-trigger');
        await overlayOpen(page);
        await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
        await page.evaluate(`(() => { const orig = window.fetch.bind(window); window.__probe = { urls: [], aborts: 0 }; window.__state = { delayMs: 0, failCursor: false }; window.__restore = () => { window.fetch = orig; }; window.fetch = (input, init) => { const url = typeof input === 'string' ? input : input.url; if (!url.includes('_search')) return orig(input, init); window.__probe.urls.push(url); const cursor = new URL(url, location.href).searchParams.get('cursor'); if (cursor !== null && window.__state.failCursor) { window.__state.failCursor = false; return Promise.reject(new Error('load-more probe')); } if (cursor !== null && window.__state.delayMs > 0) { const delay = window.__state.delayMs; window.__state.delayMs = 0; return new Promise((resolve, reject) => { const timer = setTimeout(() => { orig(input, init).then(resolve, reject); }, delay); init?.signal?.addEventListener('abort', () => { clearTimeout(timer); window.__probe.aborts += 1; reject(new DOMException('Aborted', 'AbortError')); }, { once: true }); }); } return orig(input, init); }; })()`);

        // ---------- Name scope: 50 + 5 offset pages, scroll auto-load ----------
        await typeQuery(page, QUERY);
        const namePageOne = await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示 50 个结果' && document.querySelectorAll('.gs-file').length === 50`, 8000);
        const first = await snapshot(page);
        t.eq('BRW-10 name scope page one shows 50 file rows, 已显示 50 个结果 and no load-more button or badge', [namePageOne, first.state, first.summary, first.files, first.groups, first.dirs, first.lines, first.expands, first.wrapHidden, first.retryHidden, first.statusHidden, first.loadMoreButtons, first.badgeCount, first.selected, first.active, first.optionIds.length, first.optionIds.every((id, i) => id === `gs-opt-${i + 1}`)], [true, 'results', '已显示 50 个结果', 50, 50, 0, 0, 0, true, true, true, 0, 0, 'gs-opt-1', 'gs-opt-1', 50, true]);
        const scrollAtBottom = await scrollBottom(page);
        const nameAll = await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示全部 55 个结果' && document.querySelectorAll('.gs-file').length === 55`, 8000);
        const second = await snapshot(page);
        const nameProbe = await page.evaluate('window.__probe');
        const nameCursor = new URL(nameProbe.urls[1], 'http://localhost').searchParams.get('cursor');
        t.eq('BRW-10 name scope scroll auto-load appends the remaining 5 rows with a v2.name offset cursor', [nameAll, second.state, second.summary, second.files, second.groups, second.optionIds.length, second.optionIds.every((id, i) => id === `gs-opt-${i + 1}`), second.wrapHidden, second.statusHidden, second.loadMoreButtons, second.selected, second.active, Math.abs(second.scrollTop - scrollAtBottom) <= 2, second.scrollTop < second.scrollHeight - second.clientHeight, new URL(nameProbe.urls[0], 'http://localhost').searchParams.get('scope'), new URL(nameProbe.urls[0], 'http://localhost').searchParams.get('cursor'), /^v2\.name\.50\.[0-9a-f]{16}$/.test(nameCursor || ''), nameProbe.urls.length, nameProbe.aborts], [true, 'results', '已显示全部 55 个结果', 55, 55, 55, true, true, true, 0, 'gs-opt-1', 'gs-opt-1', true, true, 'name', null, true, 2, 0]);

        // ---------- Content scope: 50 + 5 walk pages with lines, expand, cursor v2.content ----------
        await realClick(page, ".gs-tab[data-gs-scope='content']");
        await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '内容' && document.querySelector('.gs-summary')?.textContent === '已显示 50 个文件' && document.querySelectorAll('.gs-group').length === 50`, 8000);
        const contentFirst = await snapshot(page);
        t.eq('BRW-10 content scope page one shows 50 content groups with lines (3 visible + 2 hidden for m-00) and no folders', [contentFirst.state, contentFirst.summary, contentFirst.groups, contentFirst.files, contentFirst.dirs, contentFirst.lines, contentFirst.hiddenOptions, contentFirst.options === undefined ? 0 : 0, contentFirst.badgeCount, contentFirst.expands, contentFirst.wrapHidden, contentFirst.statusHidden, contentFirst.selected, contentFirst.active], ['results', '已显示 50 个文件', 50, 50, 0, 54, 2, 0, 0, 1, true, true, 'gs-opt-1', 'gs-opt-1']);
        const contentPageCount = await page.evaluate(`document.querySelectorAll('[role=option]').length`);
        t.eq('BRW-10 content scope page one has 104 options (50 headers + 54 lines) with contiguous ids', [contentPageCount, await page.evaluate(`Array.from(document.querySelectorAll('[role=option]')).every((o, i) => o.id === 'gs-opt-' + (i + 1))`)], [104, true]);
        await scrollBottom(page);
        const contentAll = await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示全部 55 个文件' && document.querySelectorAll('.gs-group').length === 55`, 8000);
        const contentSecond = await snapshot(page);
        const contentProbe = await page.evaluate('window.__probe');
        const contentCursorUrl = contentProbe.urls[contentProbe.urls.length - 1];
        const contentCursor = new URL(contentCursorUrl, 'http://localhost').searchParams.get('cursor');
        t.eq('BRW-10 content scope scroll auto-load appends to 55 groups with a v2.content walk cursor', [contentAll, contentSecond.summary, contentSecond.groups, contentSecond.files, contentSecond.lines, contentSecond.hiddenOptions, contentSecond.wrapHidden, contentSecond.statusHidden, contentSecond.loadMoreButtons, contentSecond.selected, contentSecond.active, new URL(contentCursorUrl, 'http://localhost').searchParams.get('scope'), /^v2\.content\.51\.[0-9a-f]{16}$/.test(contentCursor || ''), contentProbe.urls.length], [true, '已显示全部 55 个文件', 55, 55, 59, 2, true, true, 0, 'gs-opt-1', 'gs-opt-1', 'content', true, contentProbe.urls.length]);

        // ---------- Loading row while a delayed page is in flight ----------
        await typeQuery(page, QUERY);
        await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示 50 个文件'`, 8000);
        await page.evaluate(`window.__state.delayMs = 450`);
        await scrollBottom(page);
        const loadingShown = await page.waitFor(`document.querySelector('.gs-more-status')?.textContent === '正在加载更多…' && document.querySelector('.gs-body')?.getAttribute('aria-busy') === 'true' && document.querySelector('.gs-more-wrap')?.hidden === false`, 1500);
        const during = await snapshot(page);
        t.eq('BRW-10 auto-load shows 正在加载更多…, marks the listbox busy and shows no button while keeping loaded results', [loadingShown, during.state, during.summary, during.groups, during.wrapHidden, during.retryHidden, during.loadMoreButtons, during.busy, during.selected, during.active], [true, 'results', '已显示 50 个文件', 50, false, true, 0, 'true', 'gs-opt-1', 'gs-opt-1']);
        const delayedDone = await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示全部 55 个文件'`, 8000);
        const delayed = await snapshot(page);
        t.eq('BRW-10 the delayed page appends and hides the status row at the end', [delayedDone, delayed.summary, delayed.groups, delayed.wrapHidden, delayed.busy, delayed.statusHidden, delayed.loadMoreButtons], [true, '已显示全部 55 个文件', 55, true, '', true, 0]);

        // ---------- Failed auto-load keeps 50; scrolling does not retry; 重试 recovers ----------
        await typeQuery(page, QUERY);
        await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示 50 个文件'`, 8000);
        await page.evaluate(`document.getElementById('gs-input').focus()`);
        await page.evaluate(`window.__state.failCursor = true`);
        await scrollBottom(page);
        const failed = await page.waitFor(`document.querySelector('.gs-more-status')?.textContent === '加载更多失败，请重试' && document.querySelector('[data-gs-more-retry]')?.hidden === false && document.querySelector('[data-gs-more-retry]')?.textContent === '重试'`, 4000);
        const error = await snapshot(page);
        const errorShape = await page.evaluate(`(() => ({ statusRole: document.querySelector('.gs-more-status')?.getAttribute('role'), bodyBusy: document.querySelector('.gs-body')?.getAttribute('aria-busy'), state: document.querySelector('.gs-results')?.dataset.state, focus: document.activeElement?.id || '' }))()`);
        t.eq('BRW-10 a failed auto-load keeps the 50 loaded files, shows 加载更多失败，请重试 + 重试 and does not steal focus', [failed, error.state, error.summary, error.groups, error.statusText, error.retryHidden, error.retryText, error.wrapHidden, error.loadMoreButtons, error.statusHidden, errorShape.statusRole, errorShape.bodyBusy, errorShape.focus], [true, 'results', '已显示 50 个文件', 50, '加载更多失败，请重试', false, '重试', false, 0, false, 'status', null, 'gs-input']);
        const attemptsBefore = await page.evaluate('window.__probe.urls.length');
        await scrollBottom(page);
        await sleep(500);
        const afterFailedScroll = await snapshot(page);
        const attemptsAfter = await page.evaluate('window.__probe.urls.length');
        t.eq('BRW-10 a failed auto-load does not retry by itself when the list reaches the bottom again', [afterFailedScroll.groups, afterFailedScroll.summary, afterFailedScroll.statusText, afterFailedScroll.retryHidden, attemptsAfter === attemptsBefore], [50, '已显示 50 个文件', '加载更多失败，请重试', false, true]);
        await realClick(page, '[data-gs-more-retry]');
        const retried = await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示全部 55 个文件'`, 8000);
        const afterRetry = await snapshot(page);
        t.eq('BRW-10 重试 loads the remaining page, hides the status row and returns focus to the input', [retried, afterRetry.summary, afterRetry.groups, afterRetry.statusText, afterRetry.wrapHidden, afterRetry.retryHidden, afterRetry.busy, await focusId(page)], [true, '已显示全部 55 个文件', 55, '', true, true, '', 'gs-input']);

        // ---------- A new query aborts an in-flight page and resets selection/scroll ----------
        await typeQuery(page, QUERY);
        await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示 50 个文件'`, 8000);
        const abortsBeforeQuery = await page.evaluate('window.__probe.aborts');
        await page.evaluate(`window.__state.delayMs = 700`);
        await scrollBottom(page);
        await page.waitFor(`document.querySelector('.gs-body')?.getAttribute('aria-busy') === 'true'`, 1500);
        await typeQuery(page, 'm-00');
        await page.waitFor(`document.querySelector('.gs-results')?.dataset.state === 'no-results'`, 8000);
        await sleep(900);
        const afterReset = await snapshot(page);
        const abortsAfterQuery = await page.evaluate('window.__probe.aborts');
        t.eq('BRW-10 a new query aborts the in-flight page and resets to its own result state', [afterReset.state, afterReset.summary, afterReset.groups, afterReset.wrapHidden, afterReset.loadMoreButtons, abortsAfterQuery > abortsBeforeQuery, afterReset.focus], ['no-results', null, 0, null, 0, true, 'gs-input']);

        // ---------- Route change closes and aborts an in-flight page ----------
        await typeQuery(page, QUERY);
        await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示 50 个文件'`, 8000);
        const abortsBeforeRoute = await page.evaluate('window.__probe.aborts');
        await page.evaluate(`window.__state.delayMs = 700`);
        await scrollBottom(page);
        await page.waitFor(`document.querySelector('.gs-body')?.getAttribute('aria-busy') === 'true'`, 1500);
        await page.evaluate(`document.dispatchEvent(new CustomEvent('mirador:route-change', { detail: { url: location.href, pathname: location.pathname, search: '', hash: '' } }))`);
        const routedClosed = await overlayClosed(page);
        await sleep(900);
        const abortsAfterRoute = await page.evaluate('window.__probe.aborts');
        t.eq('BRW-10 route change closes the modal and aborts an in-flight page without appending', [routedClosed, abortsAfterRoute > abortsBeforeRoute, await overlayClosed(page)], [true, true, true]);

        // ---------- Synthetic content-scope responses: zero-item page with hasMore is not 无结果; empty page during scroll ----------
        await page.evaluate('window.__restore()');
        await realClick(page, '#gs-trigger');
        await overlayOpen(page);
        await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
        // Synthetic content-scope pages: switch scope with an empty query first (no request).
        await realClick(page, ".gs-tab[data-gs-scope='content']");
        await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '内容'`, 3000);
        await page.evaluate(`(() => { const orig = window.fetch.bind(window); window.__restoreSynth = () => { window.fetch = orig; }; window.__synth = { urls: [] }; const reply = (payload) => Promise.resolve(new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })); const late = { kind: 'file', path: 'late.txt', href: '/', pathMatch: false, lineCount: 1, lines: [{ line: 1, text: 'latehit', href: '/late.txt#L1' }] }; window.fetch = (input, init) => { const url = typeof input === 'string' ? input : input.url; if (!url.includes('_search')) return orig(input, init); const cursor = new URL(url, location.href).searchParams.get('cursor'); window.__synth.urls.push(url); if (cursor === null) return reply({ items: [], partial: true, stop: 'files', hasMore: true, nextCursor: 'v2.content.51.0000000000000001', scannedFiles: 5000, tookMs: 1 }); return reply({ items: [late], partial: false, stop: 'complete', hasMore: false, nextCursor: null, scannedFiles: 1, tookMs: 1 }); }; })()`);
        await typeQuery(page, 'latehit');
        const lateReady = await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 1 个文件' && Boolean(document.querySelector('.gs-group[aria-label="late.txt"]'))`, 8000);
        const lateState = await page.evaluate(`(() => ({ state: document.querySelector('.gs-results')?.dataset.state, noResults: Boolean(document.querySelector('.gs-state-no-results')), groups: document.querySelectorAll('.gs-group').length, lines: document.querySelectorAll('.gs-line').length, wrapHidden: document.querySelector('.gs-more-wrap')?.hidden, selected: document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label') }))()`);
        const synthOne = await page.evaluate('window.__synth');
        t.eq('BRW-10 an initial zero-item content page with hasMore continues loading instead of reporting no results', [lateReady, lateState.state, lateState.noResults, lateState.groups, lateState.lines, lateState.wrapHidden, lateState.selected, synthOne.urls.length, synthOne.urls.length === 2 && new URL(synthOne.urls[1], 'http://localhost').searchParams.get('q') === 'latehit' && new URL(synthOne.urls[1], 'http://localhost').searchParams.get('scope') === 'content'], [true, 'results', false, 1, 1, true, '打开 late.txt 所在目录', 2, true]);
        await page.evaluate(`(() => { const realFetch = window.fetch; window.__synth = { urls: [] }; const reply = (payload) => Promise.resolve(new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })); const mk = (i) => ({ kind: 'file', path: 'p-' + String(i).padStart(2, '0') + '.txt', href: '/', pathMatch: false, lineCount: 1, lines: [{ line: 1, text: 'needle-synthetic', href: '/p-' + String(i).padStart(2, '0') + '.txt#L1' }] }); window.fetch = (input, init) => { const url = typeof input === 'string' ? input : input.url; if (!url.includes('_search')) return realFetch(input, init); const cursor = new URL(url, location.href).searchParams.get('cursor'); window.__synth.urls.push(url); if (cursor === null) return reply({ items: Array.from({ length: 50 }, (_, i) => mk(i)), partial: false, stop: 'results', hasMore: true, nextCursor: 'v2.content.51.aaaa000000000001', scannedFiles: 51, tookMs: 1 }); if (cursor === 'v2.content.51.aaaa000000000001') return reply({ items: [], partial: true, stop: 'files', hasMore: true, nextCursor: 'v2.content.52.bbbb000000000002', scannedFiles: 5000, tookMs: 1 }); return reply({ items: [mk(50)], partial: false, stop: 'complete', hasMore: false, nextCursor: null, scannedFiles: 1, tookMs: 1 }); }; })()`);
        await typeQuery(page, 'needle-synthetic');
        const synthFirst = await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示 50 个文件' && document.querySelectorAll('.gs-group').length === 50`, 8000);
        await scrollBottom(page);
        const synthDone = await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示全部 51 个文件' && document.querySelectorAll('.gs-group').length === 51`, 8000);
        const synthEnd = await snapshot(page);
        const synthTwo = await page.evaluate('window.__synth');
        t.eq('BRW-10 scroll auto-load follows an empty content page and appends the final page without an error state', [synthFirst, synthDone, synthEnd.summary, synthEnd.groups, synthEnd.wrapHidden, synthEnd.statusText, synthEnd.loadMoreButtons, synthEnd.optionIds.length, synthTwo.urls.length, synthTwo.urls.map((u) => new URL(u, 'http://localhost').searchParams.get('cursor'))], [true, true, '已显示全部 51 个文件', 51, true, '', 0, 102, 3, [null, 'v2.content.51.aaaa000000000001', 'v2.content.52.bbbb000000000002']]);
        await page.evaluate('window.__restoreSynth()');
      });
    });
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
  }
}
