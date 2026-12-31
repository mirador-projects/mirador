// 最终分页 UI 证据（2026-12-31 复核调整后）：滚动自动加载、无「加载更多」按钮、
// 无行数徽标、默认 3 行 + 展开全部/收起、文件头→父目录页、失败重试。
// 真实 target/release/mirador + 真实 Chrome（tests/support/harness.mjs）；临时根 55 文件。
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../../../..');
const { launchBrowser, startServer, withPage } = await import(
  pathToFileURL(join(repoRoot, 'tests/support/harness.mjs')).href,
);
const OUT = here;
const QUERY = 'pagehitneedle';
const checks = [];
const screenshots = [];
let failures = 0;
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  if (!ok) failures += 1;
};
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

const tmp = await mkdtemp(join(tmpdir(), 'mirador-pagination-final-'));
const root = join(tmp, 'root');
const configDir = join(tmp, 'config');
await mkdir(root, { recursive: true });
for (let index = 0; index < 55; index += 1) {
  const body = index === 0
    ? Array.from({ length: 6 }, (_, j) => `line ${j + 1} ${QUERY}`).join('\n') + '\n'
    : `${QUERY} file ${index}\n`;
  await writeFile(join(root, `m-${String(index).padStart(2, '0')}.txt`), body, 'utf8');
}

const server = await startServer({ root, unitName: 'pagination-final', configDir, noSettings: true });
const browser = await launchBrowser();
const snap = (page) => page.evaluate(`(() => {
  const body = document.querySelector('.gs-body');
  const options = Array.from(document.querySelectorAll('[role=option]'));
  const group = Array.from(document.querySelectorAll('.gs-group')).find((g) => g.getAttribute('aria-label') === 'm-00.txt');
  const visible = group ? Array.from(group.querySelectorAll('.gs-line:not([hidden])')) : [];
  const hidden = group ? Array.from(group.querySelectorAll('.gs-line[hidden]')) : [];
  const expand = group?.querySelector('[data-gs-expand]');
  const head = document.querySelector('.gs-file');
  const wrap = document.querySelector('.gs-more-wrap');
  const retry = document.querySelector('[data-gs-more-retry]');
  const status = document.querySelector('[data-gs-more-status]');
  return {
    state: document.querySelector('.gs-results')?.dataset.state,
    summary: document.querySelector('.gs-summary')?.textContent,
    files: document.querySelectorAll('.gs-file').length,
    options: options.length,
    visibleOptions: options.filter((o) => !o.hidden).length,
    hiddenOptions: options.filter((o) => o.hidden).length,
    wrapHidden: wrap?.hidden,
    statusHidden: status?.hidden,
    statusText: status?.textContent ?? '',
    retryHidden: retry?.hidden,
    retryText: retry?.textContent ?? '',
    busy: body?.getAttribute('aria-busy') || '',
    badgeCount: document.querySelectorAll('.gs-file-count').length,
    loadMoreButtons: document.querySelectorAll('[data-gs-more], .gs-more-btn').length,
    visibleLines: visible.length,
    hiddenLines: hidden.length,
    expandText: expand?.textContent ?? '',
    expandExpanded: expand?.getAttribute('aria-expanded') ?? '',
    expandLast: Boolean(group && expand && group.lastElementChild === expand),
    firstHeaderLabel: head?.getAttribute('aria-label') || '',
    firstHeaderHref: head?.getAttribute('href') || '',
    firstLineHref: group?.querySelector('.gs-line')?.getAttribute('href') || '',
    active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant') || '',
    scrollTop: body ? Math.round(body.scrollTop) : -1,
    scrollHeight: body ? Math.round(body.scrollHeight) : -1,
    clientHeight: body ? Math.round(body.clientHeight) : -1,
    focus: document.activeElement?.id || document.activeElement?.tagName || '',
  };
})()`);
const waitFor = (page, expression, timeout = 8000) => page.waitFor(expression, timeout);
const scrollBottom = (page) => page.evaluate(`(() => { const b = document.querySelector('.gs-body'); b.scrollTop = b.scrollHeight; b.dispatchEvent(new Event('scroll')); return Math.round(b.scrollTop); })()`);
const openSearch = async (page) => {
  await page.waitFor(`Boolean(document.getElementById('gs-trigger')) && /K/.test(document.getElementById('gs-trigger').getAttribute('data-tip') || '')`, 10000);
  await page.evaluate(`document.getElementById('gs-trigger').click()`);
  await waitFor(page, `document.activeElement?.id === 'gs-input'`, 4000);
};
const typeQuery = async (page, value = QUERY) => {
  await page.evaluate(`(() => { const i = document.getElementById('gs-input'); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
};
const shot = async (page, name) => { await page.screenshot(join(OUT, name)); screenshots.push(name); };
const PAGE1 = `document.querySelector('.gs-summary')?.textContent === '已显示 50 个文件' && document.querySelectorAll('.gs-file').length === 50`;
const ALL = `document.querySelector('.gs-summary')?.textContent === '已显示全部 55 个文件' && document.querySelectorAll('.gs-file').length === 55`;

try {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await page.goto(server.url + '/m-00.txt');
    await openSearch(page);
    await page.evaluate(`(() => {
      const orig = window.fetch.bind(window);
      window.__probe = { delayMs: 0, failCursor: false };
      window.fetch = (input, init) => {
        const url = typeof input === 'string' ? input : input.url;
        if (!url.includes('_search')) return orig(input, init);
        const cursor = new URL(url, location.href).searchParams.get('cursor');
        if (cursor !== null && window.__probe.failCursor) { window.__probe.failCursor = false; return Promise.reject(new Error('probe fail')); }
        if (cursor !== null && window.__probe.delayMs > 0) {
          const delay = window.__probe.delayMs; window.__probe.delayMs = 0;
          return new Promise((res, rej) => setTimeout(() => orig(input, init).then(res, rej), delay));
        }
        return orig(input, init);
      };
    })()`);
    await typeQuery(page);
    await waitFor(page, PAGE1);
    const first = await snap(page);
    check('first page: 50 files, 已显示 50 个文件', first.summary === '已显示 50 个文件' && first.files === 50, JSON.stringify({ summary: first.summary, files: first.files }));
    check('no load-more button / no pagination row in the idle state', first.loadMoreButtons === 0 && first.wrapHidden === true, JSON.stringify({ loadMoreButtons: first.loadMoreButtons, wrapHidden: first.wrapHidden }));
    check('no line-count badge (N 行) anywhere', first.badgeCount === 0, String(first.badgeCount));
    check('default 3 matched lines with 展开全部 after line 3 and 3 collapsed extras (6 matches)', first.visibleLines === 3 && first.hiddenLines === 3 && first.expandText === '展开全部' && first.expandExpanded === 'false' && first.expandLast === true, JSON.stringify({ visible: first.visibleLines, hidden: first.hiddenLines, expand: first.expandText }));
    check('file header links to parent directory (/) and is labelled 所在目录; content line keeps source #L', first.firstHeaderLabel === '打开 m-00.txt 所在目录' && first.firstHeaderHref === '/' && first.firstLineHref === '/m-00.txt#L1', JSON.stringify({ label: first.firstHeaderLabel, href: first.firstHeaderHref, line: first.firstLineHref }));
    check('105 DOM options / 102 selectable / 3 hidden; first selected', first.options === 105 && first.visibleOptions === 102 && first.hiddenOptions === 3 && first.active === 'gs-opt-1', JSON.stringify({ options: first.options, visible: first.visibleOptions, hidden: first.hiddenOptions }));
    await shot(page, 'desktop-01-default-3-lines.png');

    await page.evaluate(`document.querySelector('.gs-group[aria-label="m-00.txt"] [data-gs-expand]').click()`);
    await waitFor(page, `(() => { const g = Array.from(document.querySelectorAll('.gs-group')).find((g) => g.getAttribute('aria-label') === 'm-00.txt'); return g && g.querySelectorAll('.gs-line:not([hidden])').length === 6 && g.querySelector('[data-gs-expand]')?.textContent === '收起'; })()`, 3000);
    const expanded = await snap(page);
    check('展开全部 shows all 6 matched lines with 收起 at the end of the group, 105 selectable, aria-activedescendant kept', expanded.visibleLines === 6 && expanded.hiddenLines === 0 && expanded.expandText === '收起' && expanded.expandExpanded === 'true' && expanded.expandLast === true && expanded.visibleOptions === 105 && expanded.hiddenOptions === 0 && expanded.active === 'gs-opt-1', JSON.stringify({ visible: expanded.visibleLines, expand: expanded.expandText, visibleOptions: expanded.visibleOptions, active: expanded.active }));
    await shot(page, 'desktop-02-expanded-all.png');
    await page.evaluate(`document.querySelector('.gs-group[aria-label="m-00.txt"] [data-gs-expand]').click()`);
    await waitFor(page, `document.querySelector('.gs-group[aria-label="m-00.txt"] [data-gs-expand]')?.textContent === '展开全部'`, 3000);

    await page.evaluate(`window.__probe.delayMs = 600`);
    await scrollBottom(page);
    const loading = await waitFor(page, `document.querySelector('.gs-more-status')?.textContent === '正在加载更多…' && document.querySelector('.gs-body')?.getAttribute('aria-busy') === 'true' && document.querySelector('.gs-more-wrap')?.hidden === false`, 2000);
    const during = await snap(page);
    check('loading: transient spinner + 正在加载更多…, aria-busy, no button, retry hidden, 50 files kept', loading && during.statusText === '正在加载更多…' && during.busy === 'true' && during.wrapHidden === false && during.loadMoreButtons === 0 && during.retryHidden === true && during.files === 50, JSON.stringify({ status: during.statusText, busy: during.busy, buttons: during.loadMoreButtons, files: during.files }));
    await shot(page, 'desktop-03-loading.png');
    await waitFor(page, ALL);
    const end = await snap(page);
    check('scroll auto-load: 55 files, 已显示全部 55 个文件, status row hidden, no button', end.summary === '已显示全部 55 个文件' && end.files === 55 && end.wrapHidden === true && end.loadMoreButtons === 0 && end.busy === '' && end.badgeCount === 0, JSON.stringify({ summary: end.summary, files: end.files, wrapHidden: end.wrapHidden }));
    await shot(page, 'desktop-04-end.png');

    await typeQuery(page);
    await waitFor(page, PAGE1);
    await page.evaluate(`document.getElementById('gs-input').focus()`);
    await page.evaluate(`window.__probe.failCursor = true`);
    await scrollBottom(page);
    const failed = await waitFor(page, `document.querySelector('.gs-more-status')?.textContent === '加载更多失败，请重试' && document.querySelector('[data-gs-more-retry]')?.hidden === false`, 4000);
    const error = await snap(page);
    check('failed auto-load: keeps 50 files, shows 加载更多失败，请重试 + 重试, no button, focus stays in input', failed && error.files === 50 && error.summary === '已显示 50 个文件' && error.retryText === '重试' && error.loadMoreButtons === 0 && error.focus === 'gs-input' && error.busy === '', JSON.stringify({ files: error.files, retry: error.retryText, focus: error.focus, busy: error.busy }));
    await shot(page, 'desktop-05-error-retry.png');
    await page.evaluate(`document.querySelector('[data-gs-more-retry]').click()`);
    await waitFor(page, ALL);
    const afterRetry = await snap(page);
    check('重试 recovers to 55 files and hides the error row', afterRetry.files === 55 && afterRetry.summary === '已显示全部 55 个文件' && afterRetry.wrapHidden === true && afterRetry.retryHidden === true, JSON.stringify({ files: afterRetry.files, wrapHidden: afterRetry.wrapHidden }));

    // Page-two file header: the directory scrolls the far-down row into view and highlights it.
    await page.evaluate(`document.querySelector('a[aria-label="打开 m-50.txt 所在目录"]').click()`);
    const dirJump = await waitFor(page, `location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && (() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === 'm-50.txt'); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`, 8000);
    const dirState = await page.evaluate(`(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === 'm-50.txt'); const rect = row?.getBoundingClientRect(); const card = document.querySelector('.content-card'); return { path: location.pathname, hasSource: Boolean(document.querySelector('.source-wrap')), overlay: Boolean(document.querySelector('[data-gs-overlay]')), highlighted: Boolean(row), visible: Boolean(rect && rect.top >= 0 && rect.bottom <= innerHeight), scrollTop: card ? Math.round(card.scrollTop) : -1, record: sessionStorage.getItem('mirador:dir-return') }; })()`);
    check('file header opens the parent directory, scrolls the far-down file row into view and highlights it (not the file)', dirJump && dirState.path === '/' && dirState.hasSource === false && dirState.overlay === false && dirState.highlighted === true && dirState.visible === true && dirState.scrollTop > 0 && dirState.record === null, JSON.stringify(dirState));
    await shot(page, 'desktop-06-directory-listing.png');
    await sleep(2400);
    check('the directory return highlight clears after its flash window', await page.evaluate(`document.querySelectorAll('.dir-row.is-return').length`) === 0, '');

    await page.goto(server.url + '/m-00.txt');
    await openSearch(page);
    await page.evaluate(`document.documentElement.dataset.theme = 'dark'`);
    await typeQuery(page);
    await waitFor(page, PAGE1);
    await shot(page, 'desktop-07-dark.png');
  });

  await withPage(browser, async (page) => {
    await page.setViewport(390, 844);
    await page.goto(server.url + '/m-00.txt');
    await openSearch(page);
    await typeQuery(page);
    await waitFor(page, PAGE1);
    const mobile = await page.evaluate(`(() => { const e = document.querySelector('.gs-group[aria-label="m-00.txt"] [data-gs-expand]')?.getBoundingClientRect(); return { expandHeight: Math.round(e?.height || 0), buttons: document.querySelectorAll('[data-gs-more], .gs-more-btn').length, overflow: document.documentElement.scrollWidth > innerWidth }; })()`);
    check('mobile 390: 44px 展开全部, no load-more button, no horizontal overflow', mobile.expandHeight >= 44 && mobile.buttons === 0 && mobile.overflow === false, JSON.stringify(mobile));
    await shot(page, 'mobile-390-01-page1.png');
    await scrollBottom(page);
    await waitFor(page, ALL);
    await page.setViewport(320, 720);
    await sleep(120);
    const mobile320 = await page.evaluate(`(() => ({ files: document.querySelectorAll('.gs-file').length, wrapHidden: document.querySelector('.gs-more-wrap')?.hidden, buttons: document.querySelectorAll('[data-gs-more], .gs-more-btn').length, width: document.documentElement.scrollWidth, innerWidth }))()`);
    check('mobile 320: scroll auto-load to 55 files, status row hidden, no overflow', mobile320.files === 55 && mobile320.wrapHidden === true && mobile320.buttons === 0 && mobile320.width === 320 && mobile320.innerWidth === 320, JSON.stringify(mobile320));
    await shot(page, 'mobile-320-01-end.png');
  });
} finally {
  await browser.close().catch(() => {});
  await server.stop().catch(() => {});
  await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
}

const result = { generatedAt: new Date().toISOString(), query: QUERY, total: checks.length, failed: failures, screenshots, checks };
await writeFile(join(OUT, 'layout-check.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.ok ? '' : ' :: ' + c.detail}`);
console.log(`\n${checks.length - failures}/${checks.length} checks passed; ${screenshots.length} screenshots`);
process.exitCode = failures === 0 ? 0 : 1;
