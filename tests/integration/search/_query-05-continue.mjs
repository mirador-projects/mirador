// SCH-05 (part 2): continued-search fetch mechanics — busy state, failure retry,
// 8s timeout, pageshow reset, URL/refresh and from-cursor append.
import { withServer } from '../../support/harness.mjs';
import { search } from './_query-helpers.mjs';

const labelState = `(() => {
  const link = document.querySelector('a.search-more');
  if (!link) return null;
  const spans = Array.from(link.querySelectorAll('span'));
  return {
    cls: link.className,
    disabled: link.getAttribute('aria-disabled'),
    href: link.getAttribute('href'),
    iconText: spans[0]?.textContent ?? null,
    visibleLabel: spans[1]?.textContent ?? null,
  };
})()`;

const resultState = `(() => ({
  groups: document.querySelectorAll('.result-group').length,
  names: Array.from(document.querySelectorAll('.result-name')).map((el) => el.textContent),
  labels: Array.from(document.querySelectorAll('.badge-label')).map((el) => el.textContent),
  exact: document.querySelector('.page-meta')?.getAttribute('data-search-exact'),
  state: document.querySelector('.page-body')?.getAttribute('data-search-state'),
  fromCursor: document.querySelector('.page-body')?.getAttribute('data-search-from-cursor'),
  moreAttr: document.querySelector('.page-body')?.getAttribute('data-search-more'),
  wrap: document.querySelector('.search-more-wrap') !== null,
  url: location.search,
}))()`;

export async function runContinue(t, ctx) {
  await withServer({
    root: ctx.fixtureRoot,
    noSettings: true,
    unitName: 'search-05-continue',
    extraArgs: ['--search-max-groups', '1', '--search-scan-time-ms', '60000'],
  }, async (server) => {
    // ---------- busy anti-reentry, fetch options, append, URL and refresh ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(1280, 900);
      await page.goto(`${server.url}/search?__mirador=search&q=needle`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('search') && document.querySelectorAll('.result-group').length === 1`, 4000);
      await page.evaluate(`(() => {
        const orig = window.fetch;
        window.__origFetch = orig;
        window.__calls = [];
        window.fetch = (url, init) => new Promise((resolve, reject) => {
          window.__calls.push({
            url: String(url),
            accept: init?.headers?.Accept ?? init?.headers?.accept ?? null,
            hasSignal: Boolean(init?.signal),
          });
          setTimeout(() => orig(url, init).then(resolve, reject), 300);
        });
      })()`);
      await page.evaluate(`document.querySelector('a.search-more').click()`);
      t.eq('SCH-05 continue click enters busy state with is-loading and aria-disabled', await page.waitFor(`document.querySelector('a.search-more')?.classList.contains('is-loading') && document.querySelector('a.search-more')?.getAttribute('aria-disabled') === 'true'`, 2000), true);
      const busy = await page.evaluate(labelState);
      // Observed boundary: search.ts targets the first span (the icon span) for
      // busy/error copy, so the icon is replaced by text while the visible
      // label span stays 继续搜索.
      t.eq('SCH-05 busy copy lands on the icon span; visible label span stays 继续搜索', busy.iconText === '正在加载…' && busy.visibleLabel === '继续搜索', true, JSON.stringify(busy));
      await page.evaluate(`document.querySelector('a.search-more').click()`);
      const calls = await page.evaluate(`window.__calls`);
      t.eq('SCH-05 second click while busy is ignored (single fetch)', calls.length === 1, true, JSON.stringify(calls));
      t.eq('SCH-05 continue fetch asks for text/html with an abort signal', calls[0]?.accept === 'text/html' && calls[0]?.hasSignal === true && calls[0]?.url.includes('cursor=10000002'), true, JSON.stringify(calls[0]));

      t.eq('SCH-05 busy append adds the next batch and replaces the continue link', await page.waitFor(`document.querySelectorAll('.result-group').length === 2 && document.querySelector('.search-more-wrap') !== null && document.querySelector('a.search-more')?.getAttribute('href') === '/search?__mirador=search&q=needle&cursor=10000004'`, 6000), true);
      const after = await page.evaluate(resultState);
      t.eq('SCH-05 append recomputes shown counts and stays partial', after.names.join('|') === 'A&B #tag.md|code.rs' && after.labels.join('|') === '已显示 2 个文件|已显示 2 条结果' && after.exact === '0' && after.state === 'partial', true, JSON.stringify(after));
      t.eq('SCH-05 appended page keeps the original URL', after.url === '?__mirador=search&q=needle', true, after.url);
      t.eq('SCH-05 appended continue link is a fresh non-busy link', await page.evaluate(`document.querySelector('a.search-more')?.classList.contains('is-loading') === false && document.querySelector('a.search-more')?.getAttribute('aria-disabled') === null`), true);
      await page.evaluate(`window.fetch = window.__origFetch`);

      await page.reload();
      await page.waitFor(`document.querySelector('.page-meta') !== null`, 4000);
      const reloaded = await page.evaluate(resultState);
      t.eq('SCH-05 refreshing returns to the first batch only', reloaded.groups === 1 && reloaded.names.join('|') === 'A&B #tag.md' && reloaded.wrap === true && reloaded.labels.join('|') === '已显示 1 个文件|已显示 1 条结果' && reloaded.url === '?__mirador=search&q=needle', true, JSON.stringify(reloaded));
    });

    // ---------- fetch 500 failure, retry, pageshow reset ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(1280, 900);
      await page.goto(`${server.url}/search?__mirador=search&q=needle`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('search') && document.querySelectorAll('.result-group').length === 1`, 4000);
      await page.evaluate(`window.__origFetch = window.fetch; window.fetch = () => Promise.resolve(new Response('fail', { status: 500 }))`);
      await page.evaluate(`document.querySelector('a.search-more').click()`);
      t.eq('SCH-05 failed continue shows retry copy and re-enables the link', await page.waitFor(`document.querySelector('a.search-more span')?.textContent === '加载失败，重试'`, 3000), true);
      const failed = await page.evaluate(labelState);
      t.eq('SCH-05 failure text lands on the icon span; link is no longer loading/disabled', failed.cls === 'action search-more' && failed.disabled === null && failed.iconText === '加载失败，重试' && failed.visibleLabel === '继续搜索', true, JSON.stringify(failed));
      t.eq('SCH-05 failed append does not add groups or remove the continue area', await page.evaluate(`document.querySelectorAll('.result-group').length === 1 && document.querySelector('.search-more-wrap') !== null`), true);
      await page.evaluate(`window.fetch = window.__origFetch`);
      await page.evaluate(`document.querySelector('a.search-more').click()`);
      t.eq('SCH-05 clicking again after failure retries and appends', await page.waitFor(`document.querySelectorAll('.result-group').length === 2`, 6000), true);
      t.eq('SCH-05 retried link is a fresh link with restored label', await page.evaluate(`(() => { const spans = Array.from(document.querySelector('a.search-more').querySelectorAll('span')); return spans[0]?.textContent === '' && spans[1]?.textContent === '继续搜索'; })()`), true);

      // Simulate a bfcache restore while the link carries the real busy state.
      await page.evaluate(`(() => {
        const link = document.querySelector('a.search-more');
        link.classList.add('is-loading');
        link.setAttribute('aria-disabled', 'true');
        link.querySelector('span').textContent = '正在加载…';
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      })()`);
      t.eq('SCH-05 pageshow clears is-loading and aria-disabled', await page.waitFor(`!document.querySelector('a.search-more').classList.contains('is-loading') && document.querySelector('a.search-more').getAttribute('aria-disabled') === null`, 2000), true);
      const restored = await page.evaluate(labelState);
      // Observed boundary: the pageshow handler resets the first (icon) span,
      // so both spans read 继续搜索 after restoring a busy link.
      t.eq('SCH-05 pageshow resets the icon span to 继续搜索 (observed boundary)', restored.iconText === '继续搜索' && restored.visibleLabel === '继续搜索', true, JSON.stringify(restored));
    });

    // ---------- 8s abort timeout and retry ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(1280, 900);
      await page.goto(`${server.url}/search?__mirador=search&q=needle`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('search') && document.querySelectorAll('.result-group').length === 1`, 4000);
      await page.evaluate(`(() => {
        window.__aborted = false;
        window.__startedAt = performance.now();
        window.__elapsed = 0;
        window.__origFetch = window.fetch;
        window.fetch = (url, init) => new Promise((resolve, reject) => {
          const abort = () => {
            window.__aborted = true;
            window.__elapsed = performance.now() - window.__startedAt;
            reject(new DOMException('aborted', 'AbortError'));
          };
          if (init?.signal?.aborted) abort();
          else init?.signal?.addEventListener('abort', abort, { once: true });
        });
      })()`);
      await page.evaluate(`document.querySelector('a.search-more').click()`);
      t.eq('SCH-05 timeout attempt enters busy state', await page.waitFor(`document.querySelector('a.search-more')?.classList.contains('is-loading') && document.querySelector('a.search-more span')?.textContent === '正在加载…'`, 2000), true);
      t.eq('SCH-05 fetch aborts after about 8 seconds and shows retry copy', await page.waitFor(`document.querySelector('a.search-more span')?.textContent === '加载失败，重试'`, 12000), true);
      const timed = await page.evaluate(`({ aborted: window.__aborted, elapsed: window.__elapsed, spans: Array.from(document.querySelector('a.search-more').querySelectorAll('span')).map((el) => el.textContent), cls: document.querySelector('a.search-more').className, disabled: document.querySelector('a.search-more').getAttribute('aria-disabled') })`);
      t.eq('SCH-05 abort signal fires on the 8s abortAfter timer', timed.aborted === true && timed.elapsed >= 7600 && timed.elapsed <= 10500, true, JSON.stringify(timed));
      t.eq('SCH-05 timed-out link is re-enabled with the visible label retained', timed.cls === 'action search-more' && timed.disabled === null && timed.spans[0] === '加载失败，重试' && timed.spans[1] === '继续搜索', true, JSON.stringify(timed));
      t.eq('SCH-05 timed-out append added no groups', await page.evaluate(`document.querySelectorAll('.result-group').length === 1 && document.querySelector('.search-more-wrap') !== null`), true);
      await page.evaluate(`window.fetch = window.__origFetch`);
      await page.evaluate(`document.querySelector('a.search-more').click()`);
      t.eq('SCH-05 retry after timeout succeeds', await page.waitFor(`document.querySelectorAll('.result-group').length === 2 && document.querySelector('a.search-more')?.getAttribute('href') === '/search?__mirador=search&q=needle&cursor=10000004'`, 6000), true);
    });

    // ---------- starting directly on a cursor page keeps exact=0 after append ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(1280, 900);
      const first = await search(server, { q: 'needle' });
      const cursorHref = first.more.href;
      await page.goto(`${server.url}${cursorHref}`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('search') && document.querySelectorAll('.result-group').length === 1`, 4000);
      const cursorPage = await page.evaluate(resultState);
      t.eq('SCH-05 cursor page starts partial with one batch and a continuation', cursorPage.names.join('|') === 'code.rs' && cursorPage.fromCursor === '1' && cursorPage.exact === '0' && cursorPage.wrap === true && cursorPage.url === '?__mirador=search&q=needle&cursor=10000002', true, JSON.stringify(cursorPage));
      await page.evaluate(`document.querySelector('a.search-more').click()`);
      t.eq('SCH-05 from-cursor append reaches the next batch', await page.waitFor(`document.querySelectorAll('.result-group').length === 2`, 6000), true);
      const after = await page.evaluate(resultState);
      t.eq('SCH-05 from-cursor append never promotes counts to exact', after.names.join('|') === 'code.rs|doc.md' && after.labels.join('|') === '已显示 2 个文件|已显示 3 条结果' && after.exact === '0' && after.state === 'partial' && after.fromCursor === '1', true, JSON.stringify(after));
      t.eq('SCH-05 from-cursor append keeps cursor URL and stale body more attribute', after.url === '?__mirador=search&q=needle&cursor=10000002' && after.moreAttr === '1', true, JSON.stringify({ url: after.url, moreAttr: after.moreAttr }));
    });
  });
}
