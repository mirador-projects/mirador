// UI-12: client application shell, client-side routing, first-load skeleton and
// always-on built-in features.
import { join } from 'node:path';
import { installLoadingRecorder, readLoadingEvents, setNetworkLatency, withPage, withServer } from '../../support/harness.mjs';

async function firstLoad(t, ctx, server) {
  await withPage(ctx.browser, async (page) => {
    await page.setViewport(1440, 900);
    // Observe the shell before the page API answers.
    await setNetworkLatency(page, 700);
    await page.send('Page.enable');
    await page.send('Page.navigate', { url: `${server.url}/sample.zip/` });
    t.eq(
      'UI-12 first load renders the fast shell skeleton before extraction',
      await page.waitFor(
        `document.body.dataset.appShell === '1' && document.querySelector('.skeleton') !== null && document.querySelectorAll('.dir-row').length === 0`,
        5000,
      ),
      true,
    );
    t.eq(
      'UI-12 archive shell carries the extract route scene and real breadcrumb',
      await page.evaluate(
        `document.body.dataset.routeScene === 'extract' && document.body.dataset.skeleton === 'dir' && document.querySelector('.gap-crumb')?.textContent.includes('sample.zip')`,
      ),
      true,
    );
    t.eq(
      'UI-12 slow page API shows the shared loading card after the anti-flash delay',
      await page.waitFor(
        `document.querySelector('.loading-overlay .loading-message')?.textContent === '正在打开压缩包…'`,
        5000,
      ),
      true,
    );
    await page.screenshot(join(ctx.fixtureTempDir, 'ui12-initial-loading.png'));
    await setNetworkLatency(page, 0);
    t.eq(
      'UI-12 archive content replaces the skeleton after the page API returns',
      await page.waitFor(
        `document.documentElement.dataset.appReady === '1' && document.querySelectorAll('.dir-row').length >= 2 && document.querySelector('.skeleton') === null && document.querySelector('.loading-overlay') === null`,
        8000,
      ),
      true,
    );
    t.eq(
      'UI-12 mount diagnostics stay clean after first load',
      await page.evaluate(`window.__miradorIslands?.errors.length === 0`),
      true,
    );
  });
}

async function firstLoadDirectoryAndDocument(t, ctx, server) {
  // Slow directory first visit: the shell shows a generic directory skeleton
  // and the loading card before job rows arrive; the payload then fills rows.
  await withPage(ctx.browser, async (page) => {
    await page.setViewport(1440, 900);
    await setNetworkLatency(page, 700);
    await page.send('Page.enable');
    await page.send('Page.navigate', { url: `${server.url}/` });
    const skeleton = await page.waitFor(
      `document.body.dataset.appShell === '1' && document.body.dataset.skeleton === 'dir'
        && document.querySelector('.skeleton') !== null && document.querySelectorAll('.dir-row').length === 0`,
      5000,
    );
    const shell = await page.evaluate(`({
      appShell: document.body.dataset.appShell || '',
      skeleton: document.body.dataset.skeleton || '',
      routeScene: document.body.dataset.routeScene || '',
      rows: document.querySelectorAll('.dir-row').length,
    })`);
    const loading = await page.waitFor(`document.querySelector('.loading-overlay .loading-message')?.textContent === '正在加载…'`, 5000);
    await setNetworkLatency(page, 0);
    const loaded = await page.waitFor(
      `document.documentElement.dataset.appReady === '1' && document.querySelectorAll('.dir-row').length > 0
        && document.querySelector('.skeleton') === null && document.querySelector('.loading-overlay') === null`,
      8000,
    );
    t.eq('UI-12 slow directory first load shows the generic directory skeleton and loading card before rows',
      [skeleton, shell.appShell, shell.skeleton, shell.routeScene, shell.rows, loading],
      [true, '1', 'dir', 'generic', 0, true], JSON.stringify(shell));
    t.eq('UI-12 directory first-load payload replaces the skeleton with directory rows', loaded, true);
  });
  // Slow document first visit: document skeleton with real title, no body and
  // no highlight asset in the shell, then the rendered body.
  await withPage(ctx.browser, async (page) => {
    await page.setViewport(1440, 900);
    await setNetworkLatency(page, 700);
    await page.send('Page.enable');
    await page.send('Page.navigate', { url: `${server.url}/home.md` });
    const skeleton = await page.waitFor(
      `document.body.dataset.appShell === '1' && document.body.dataset.skeleton === 'doc'
        && document.querySelector('.skeleton') !== null && document.querySelector('.markdown-body') === null
        && !document.querySelector('script[src*="highlight.js"]')`,
      5000,
    );
    const shell = await page.evaluate(`({
      skeleton: document.body.dataset.skeleton || '',
      routeScene: document.body.dataset.routeScene || '',
      body: Boolean(document.querySelector('.markdown-body')),
      highlight: Boolean(document.querySelector('script[src*="highlight.js"]')),
      title: document.querySelector('.topbar-title h1')?.textContent || '',
    })`);
    const loading = await page.waitFor(`document.querySelector('.loading-overlay .loading-message')?.textContent === '正在加载…'`, 5000);
    await setNetworkLatency(page, 0);
    const loaded = await page.waitFor(
      `document.documentElement.dataset.appReady === '1' && document.querySelector('.markdown-body') !== null
        && document.querySelector('.skeleton') === null && document.querySelector('.loading-overlay') === null`,
      8000,
    );
    t.eq('UI-12 slow document first load shows the document skeleton with the real title and no body/highlight',
      [skeleton, shell.skeleton, shell.routeScene, shell.body, shell.highlight, shell.title, loading],
      [true, 'doc', 'preview', false, false, 'home.md', true], JSON.stringify(shell));
    t.eq('UI-12 document first-load payload replaces the skeleton with the rendered body', loaded, true);
  });
}

async function slowNavigationWithoutTimeout(t, ctx, server) {
  await withPage(ctx.browser, async (page) => {
    await page.setViewport(1440, 900);
    await page.goto(`${server.url}/home.md`);
    await page.mustWaitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.querySelector('.markdown-body'))`, 8000, 'home ready');
    await installLoadingRecorder(page);
    await setNetworkLatency(page, 900);
    await page.evaluate(`(() => {
      const real = window.setTimeout.bind(window);
      window.__navTimerRequests = [];
      window.setTimeout = (fn, ms, ...args) => {
        if (ms === 15000) window.__navTimerRequests.push(ms);
        return real(fn, ms, ...args);
      };
      window.__miradorShell.navigate('/notes.txt', 'generic');
    })()`);
    await page.mustWaitFor(`document.querySelector('.loading-overlay') !== null`, 2500, 'slow navigation overlay');
    t.eq('UI-12 slow navigation keeps the loading overlay while the request is pending',
      await page.evaluate(`document.querySelector('.loading-overlay') !== null && document.documentElement.dataset.appReady === undefined`),
      true);
    await page.mustWaitFor(`location.pathname === '/notes.txt' && document.documentElement.dataset.appReady === '1' && Boolean(document.querySelector('.source-wrap')) && document.querySelector('.loading-overlay') === null`, 6000, 'source route landed');
    await setNetworkLatency(page, 0);
    const log = await readLoadingEvents(page);
    const show = log.events.find((event) => event.type === 'show') || null;
    const hide = log.events.find((event) => event.type === 'hide') || null;
    const state = await page.evaluate(`({
      overlay: document.querySelector('.loading-overlay') !== null,
      requests: window.__navTimerRequests || [],
      error: document.querySelector('[data-error-page]') !== null,
      source: document.querySelector('.source-wrap') !== null,
    })`);
    t.eq('UI-12 slow navigation schedules no 15000ms client timeout and lands without an error page',
      [state.overlay, state.error, state.source, state.requests],
      [false, false, true, []],
      JSON.stringify({ state, show: show && { t: show.t }, hide: hide && { t: hide.t } }));
    t.eq('UI-12 slow navigation keeps the overlay until the page lands',
      [Boolean(show && hide), Boolean(hide && show && hide.t - show.t >= 200)],
      [true, true], JSON.stringify({ show: show && { t: show.t }, hide: hide && { t: hide.t } }));
  });
}

async function inAppRouting(t, ctx, server) {
  await withPage(ctx.browser, async (page) => {
    await page.setViewport(1440, 900);
    await page.goto(`${server.url}/`);
    await page.waitFor(`document.documentElement.dataset.appReady === '1' && document.querySelectorAll('.dir-row').length > 0`, 8000);
    await page.evaluate(`window.__spaMarker = 'kept'`);
    await page.evaluate(`document.querySelector('.dir-row[data-file="home.md"] a.nm').click()`);
    t.eq(
      'UI-12 clicking a document swaps content without a full page load',
      await page.waitFor(
        `location.pathname === '/home.md' && document.querySelector('.markdown-body h1')?.textContent === '应用壳测试文档' && document.documentElement.dataset.appReady === '1'`,
        8000,
      ),
      true,
    );
    t.eq(
      'UI-12 client navigation keeps the JS context and updates title/TOC/URL',
      await page.waitFor(
        `window.__spaMarker === 'kept' && document.title === 'home.md · mirador' && document.querySelector('#toc-rail .toc-link') !== null && location.search === ''`,
        3000,
      ),
      true,
    );
    await page.evaluate(`document.querySelector('a.action[href="/home.md?raw=1"]').click()`);
    t.eq(
      'UI-12 source view loads through the same client route',
      await page.waitFor(
        `location.pathname === '/home.md' && location.search === '?raw=1' && document.querySelector('.source-wrap') !== null && document.documentElement.dataset.appReady === '1'`,
        8000,
      ),
      true,
    );
    t.eq(
      'UI-12 source route loads highlight assets on demand and keeps the shell marker',
      await page.waitFor(`window.hljs !== undefined && document.querySelector('script[src*="highlight.js"]') !== null`, 5000),
      true,
    );
    t.eq(
      'UI-12 source navigation keeps the JS context',
      await page.evaluate(`window.__spaMarker === 'kept' && document.body.dataset.page === 'source'`),
      true,
    );
    await page.evaluate(`history.back()`);
    t.eq(
      'UI-12 browser back restores the previous client route',
      await page.waitFor(
        `location.pathname === '/home.md' && location.search === '' && document.querySelector('.markdown-body') !== null && document.documentElement.dataset.appReady === '1'`,
        8000,
      ),
      true,
    );
    t.eq(
      'UI-12 back restores the document title and keeps the JS context',
      await page.evaluate(`document.title === 'home.md · mirador' && window.__spaMarker === 'kept' && document.body.dataset.page === 'doc'`),
      true,
    );
    await page.evaluate(`history.forward()`);
    t.eq(
      'UI-12 browser forward restores the source route',
      await page.waitFor(
        `location.pathname === '/home.md' && location.search === '?raw=1' && document.querySelector('.source-wrap') !== null`,
        8000,
      ),
      true,
    );
    await page.evaluate(`document.querySelector('.brand').click()`);
    t.eq(
      'UI-12 brand link returns to the root through the client router',
      await page.waitFor(
        `location.pathname === '/' && document.querySelectorAll('.dir-row').length > 0 && document.documentElement.dataset.appReady === '1'`,
        8000,
      ),
      true,
    );
    // Strict rule mirror: rel=prefetch links stay native, so the JS context is
    // not kept across the click (unlike client-routed document links).
    await page.evaluate(`window.__prefetchMarker = 'kept'`);
    await page.evaluate(`(() => {
      const a = document.createElement('a');
      a.id = 'probe-prefetch';
      a.rel = 'prefetch';
      a.href = '/home.md';
      a.textContent = 'prefetch';
      document.body.appendChild(a);
      a.click();
    })()`);
    t.eq(
      'UI-12 rel=prefetch links bypass the client router and load natively',
      await page.waitFor(
        `window.__prefetchMarker === undefined && location.pathname === '/home.md' && document.documentElement.dataset.appReady === '1' && document.querySelector('.markdown-body') !== null`,
        8000,
      ),
      true,
    );
  });
}

async function nativeDocumentsAndErrors(t, ctx, server) {
  await withPage(ctx.browser, async (page) => {
    await page.setViewport(1440, 900);
    await page.goto(`${server.url}/sample.zip/docs/page.html`);
    t.eq(
      'UI-12 archive raw HTML still runs as a native same-origin document',
      await page.waitFor(
        `document.querySelector('h1')?.textContent === 'Archive HTML' && document.getElementById('probe')?.textContent === 'script ok'`,
        8000,
      ),
      true,
    );
    t.eq(
      'UI-12 archive raw HTML is not wrapped by the application shell',
      await page.evaluate(`document.body.dataset.appShell === undefined && document.querySelector('.topbar') === null`),
      true,
    );
    const archiveCookies = await page.send('Network.getCookies', { urls: [`${server.url}/sample.zip/docs/page.html`] });
    t.eq('UI-12 archive native HTML navigation clears the one-time bypass cookie',
      (archiveCookies.cookies || []).some((cookie) => cookie.name === 'mirador_shell_bypass'), false,
      JSON.stringify(archiveCookies.cookies || []));

    await page.goto(`${server.url}/page.html`);
    t.eq(
      'UI-12 non-archive raw HTML opens directly',
      await page.waitFor(`document.querySelector('#raw-doc')?.textContent === 'Raw document'`, 5000),
      true,
    );
    const rawCookies = await page.send('Network.getCookies', { urls: [`${server.url}/page.html`] });
    t.eq('UI-12 non-archive native HTML clears the one-time bypass cookie',
      (rawCookies.cookies || []).some((cookie) => cookie.name === 'mirador_shell_bypass'), false,
      JSON.stringify(rawCookies.cookies || []));
    await page.goto(`${server.url}/home.md`);
    await page.waitFor(
      `document.documentElement.dataset.appReady === '1' && document.querySelector('.markdown-body') !== null`,
      8000,
    );
    await page.evaluate(`window.__spaErrorMarker = 'kept'`);
    await page.evaluate(`(() => {
      const a = document.createElement('a');
      a.id = 'probe-missing';
      a.href = '/missing-page';
      a.textContent = 'missing';
      document.body.appendChild(a);
      a.click();
    })()`);
    t.eq(
      'UI-12 client route to a missing page renders the error page payload',
      await page.waitFor(
        `location.pathname === '/missing-page' && document.querySelector('.empty-state h1')?.textContent === '页面不存在'`,
        8000,
      ),
      true,
    );
    await page.evaluate(`document.querySelector('a.action[href="/"]:not([data-history-back])').click()`);
    t.eq(
      'UI-12 error page home action returns to the root through the client router',
      await page.waitFor(
        `location.pathname === '/' && document.querySelectorAll('.dir-row').length > 0 && document.documentElement.dataset.appReady === '1'`,
        8000,
      ),
      true,
    );
    t.eq(
      'UI-12 error route keeps the JS context',
      await page.evaluate(`window.__spaErrorMarker === 'kept'`),
      true,
    );
  });
  await withPage(ctx.browser, async (page) => {
    await page.goto(`${server.url}/missing-page`);
    t.eq(
      'UI-12 direct URL to a missing page shows the shell then the error page',
      await page.waitFor(
        `document.documentElement.dataset.appReady === '1' && document.title === '页面不存在 · mirador' && document.querySelector('.empty-state h1')?.textContent === '页面不存在'`,
        8000,
      ),
      true,
    );
  });
  await withPage(ctx.browser, async (page) => {
    await page.goto(`${server.url}/sub`);
    t.eq(
      'UI-12 directory URL without trailing slash redirects and loads the directory',
      await page.waitFor(
        `location.pathname === '/sub/' && document.querySelectorAll('.dir-row').length > 0 && document.documentElement.dataset.appReady === '1'`,
        8000,
      ),
      true,
    );
  });
}

async function errorPageFallback(t, ctx, server) {
  await withPage(ctx.browser, async (page) => {
    await page.setViewport(1440, 900);
    await page.goto(`${server.url}/home.md`);
    await page.waitFor(
      `document.documentElement.dataset.appReady === '1' && document.querySelector('.markdown-body') !== null`,
      8000,
    );
    // Simulate a page-API failure (network error and a server error envelope)
    // for two probe URLs only; every other request stays untouched.
    await page.evaluate(`(() => {
      const nativeFetch = window.fetch.bind(window);
      window.__errorProbeCalls = 0;
      window.fetch = async (input, init) => {
        const headers = new Headers(init && init.headers);
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (headers.get('X-Mirador-Page') === '1' && url.endsWith('/home.md?__probe=offline')) {
          window.__errorProbeCalls += 1;
          throw new TypeError('simulated offline');
        }
        if (headers.get('X-Mirador-Page') === '1' && url.endsWith('/home.md?__probe=envelope')) {
          return new Response(JSON.stringify({ kind: 'error', status: 503, message: '服务暂时不可用' }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          });
        }
        const statusProbe = /\\/home\\.md\\?__probe=status-(\\d+)$/.exec(url);
        if (headers.get('X-Mirador-Page') === '1' && statusProbe) {
          const status = Number(statusProbe[1]);
          return new Response(JSON.stringify({ kind: 'error', status, message: 'probe ' + status }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          });
        }
        return nativeFetch(input, init);
      };
    })()`);

    await page.evaluate(`window.__spaErrorFallbackMarker = 'kept'`);
    await page.evaluate(`window.__miradorShell.navigate('/home.md?__probe=offline', 'generic')`);
    t.eq(
      'UI-12 failed page API request renders the server-owned error page fallback',
      await page.waitFor(
        `location.search === '?__probe=offline' && document.documentElement.dataset.appReady === '1' && document.querySelector('[data-error-page]') !== null`,
        8000,
      ),
      true,
    );
    const fallback = await page.evaluate(`(() => {
      const card = document.querySelector('[data-error-page]');
      const links = card
        ? [...card.querySelectorAll('.page-actions a')].map((a) => ({
            label: a.textContent.trim(),
            href: a.getAttribute('href'),
            back: a.hasAttribute('data-history-back'),
            fallback: a.getAttribute('data-history-fallback'),
          }))
        : [];
      return {
        title: document.title,
        heading: card?.querySelector('h1')?.textContent,
        message: card?.querySelector('p')?.textContent,
        advice: card?.querySelector('.error-advice') !== null,
        icon: card?.querySelector('.error-icon [data-icon="error"]') !== null,
        backIcon: card?.querySelector('[data-history-back] [data-icon="arrow_back"]') !== null,
        homeIcon: card?.querySelector('.page-actions a:not([data-history-back]) [data-icon="home"]') !== null,
        links,
        islands: (document.body.dataset.islands || '').split(/\\s+/).filter(Boolean),
        currentPath: document.body.dataset.currentPath,
        probeCalls: window.__errorProbeCalls,
        kept: window.__spaErrorFallbackMarker === 'kept',
        errors: window.__miradorIslands.errors,
        mounted: window.__miradorIslands.mounted,
      };
    })()`);
    t.eq(
      'UI-12 network failure fallback uses the server error title, copy, icons and actions',
      [fallback.title, fallback.heading, fallback.message, fallback.advice, fallback.icon, fallback.backIcon, fallback.homeIcon],
      ['请求无法处理 · mirador', '请求无法处理', '页面加载失败，请稍后重试', false, true, true, true],
    );
    t.eq(
      'UI-12 network failure fallback keeps the server-owned chrome islands and home actions',
      [fallback.islands, fallback.links, fallback.currentPath, fallback.probeCalls, fallback.kept],
      [
        ['appearance', 'nav', 'totop', 'scrollbar'],
        [
          { label: '返回上一页', href: '/', back: true, fallback: '/' },
          { label: '返回首页', href: '/', back: false, fallback: null },
        ],
        'home.md',
        1,
        true,
      ],
    );
    t.eq(
      'UI-12 network failure fallback mounts its islands without diagnostics errors',
      [fallback.errors, ['appearance', 'nav', 'totop', 'scrollbar'].every((name) => fallback.mounted.includes(name))],
      [[], true],
    );

    await page.evaluate(`window.__miradorShell.navigate('/home.md?__probe=envelope', 'generic')`);
    t.eq(
      'UI-12 server error envelope fallback maps the status through the server title table',
      await page.waitFor(
        `location.search === '?__probe=envelope' && document.documentElement.dataset.appReady === '1' && document.querySelector('[data-error-page] h1')?.textContent === '当前操作较多' && document.querySelector('[data-error-page] p')?.textContent === '服务暂时不可用'`,
        8000,
      ),
      true,
    );
    // Generic status mapping: exact 4xx titles plus the 5xx class fallback,
    // all consumed from the server-owned title table.
    const titleCases = [[400, '请求无法处理'], [403, '无法访问'], [404, '页面不存在'], [405, '请求无法处理'], [413, '无法预览'], [500, '服务异常'], [502, '服务异常']];
    const mapped = [];
    for (const [status, expected] of titleCases) {
      await page.evaluate(`window.__miradorShell.navigate('/home.md?__probe=status-${status}', 'generic')`);
      await page.waitFor(`location.search === '?__probe=status-${status}' && document.documentElement.dataset.appReady === '1' && document.querySelector('[data-error-page] h1') !== null`, 8000);
      const got = await page.evaluate(`({ heading: document.querySelector('[data-error-page] h1')?.textContent || '', message: document.querySelector('[data-error-page] p')?.textContent || '' })`);
      mapped.push([status, got.heading === expected, got.message === 'probe ' + status]);
    }
    t.eq('UI-12 error envelope maps 400/403/404/405/413/500/502 through the server title table', mapped, titleCases.map(([status]) => [status, true, true]));
    await page.evaluate(`window.__miradorShell.navigate('/', 'generic')`);
    t.eq(
      'UI-12 navigation recovers from the error-page fallback',
      await page.waitFor(
        `location.pathname === '/' && document.querySelectorAll('.dir-row').length > 0 && document.querySelector('[data-error-page]') === null && document.documentElement.dataset.appReady === '1'`,
        8000,
      ),
      true,
    );
  });
}

async function alwaysOnCapabilities(t, ctx, server) {
  await withPage(ctx.browser, async (page) => {
    await page.setViewport(1440, 900);
    await page.goto(`${server.url}/home.md`);
    await page.waitFor(`document.documentElement.dataset.appReady === '1' && document.querySelector('.markdown-body') !== null`, 8000);
    t.eq(
      'UI-12 built-in TOC/file-tools/navigation/appearance entry points are always present',
      await page.evaluate(
        `document.querySelector('#toc-rail') !== null && document.querySelector('.toc-inline') !== null && document.querySelector('#find-open') !== null && document.querySelector('#copy-file') !== null && document.querySelector('#nav-toggle') !== null && document.querySelector('#appearance-toggle') !== null`,
      ),
      true,
    );
    t.eq(
      'UI-12 document islands cover TOC/code/line-target/export while source and media stay off the page',
      await page.evaluate(`(() => {
        const islands = (document.body.dataset.islands || '').split(/\\s+/);
        return ['filetools', 'toc', 'code', 'linetarget', 'export'].every((name) => islands.includes(name))
          && ['source', 'minimap', 'media'].every((name) => !islands.includes(name));
      })()`),
      true,
    );
    t.eq(
      'UI-12 global media viewer host is present on a document page without a media island',
      await page.evaluate(`({ hosts: document.querySelectorAll('.media-viewer-host').length, mediaIsland: window.__miradorIslands.mounted.includes('media') })`),
      { hosts: 1, mediaIsland: false },
    );
    await page.goto(`${server.url}/notes.txt`);
    await page.waitFor(`document.documentElement.dataset.appReady === '1' && document.querySelector('.source-wrap') !== null`, 8000);
    const sourceState = await page.evaluate(`({
      hljsScript: [...document.scripts].some((script) => (script.getAttribute('src') || '').includes('highlight.js')),
      islands: (document.body.dataset.islands || '').split(/\\s+/),
      hosts: document.querySelectorAll('.media-viewer-host').length,
      mediaIsland: window.__miradorIslands.mounted.includes('media'),
    })`);
    t.eq(
      'UI-12 source pages always keep highlight assets and the global viewer host',
      [sourceState.hljsScript, sourceState.hosts, sourceState.mediaIsland],
      [true, 1, false],
    );
    t.eq(
      'UI-12 source islands cover source/minimap without document or media islands',
      [['filetools', 'source', 'minimap'].every((name) => sourceState.islands.includes(name)),
        ['toc', 'code', 'linetarget', 'export', 'media'].every((name) => !sourceState.islands.includes(name))],
      [true, true],
    );
    await page.goto(`${server.url}/`);
    await page.waitFor(`document.documentElement.dataset.appReady === '1' && document.querySelectorAll('.dir-row').length > 0`, 8000);
    t.eq(
      'UI-12 directories always expose folder zip entry points and directory islands without media',
      await page.evaluate(`(() => {
        const islands = (document.body.dataset.islands || '').split(/\\s+/);
        return document.querySelector('a[data-zip]') !== null
          && ['dirrows', 'dirzip'].every((name) => islands.includes(name))
          && ['toc', 'media'].every((name) => !islands.includes(name));
      })()`),
      true,
    );
    await page.evaluate(`window.__miradorShell.navigate('/missing-page', 'generic')`);
    await page.waitFor(`location.pathname === '/missing-page' && document.documentElement.dataset.appReady === '1' && document.querySelector('[data-error-page]') !== null`, 8000);
    t.eq(
      'UI-12 error pages keep the global media viewer host and the always-on chrome islands',
      await page.evaluate(`(() => {
        const islands = (document.body.dataset.islands || '').split(/\\s+/);
        return {
          chrome: ['appearance', 'nav', 'totop', 'scrollbar'].every((name) => islands.includes(name)),
          pageIslands: ['toc', 'code', 'linetarget', 'export', 'source', 'minimap', 'dirrows', 'dirzip', 'filetools', 'islandhead']
            .filter((name) => islands.includes(name)),
          mediaToken: islands.includes('media'),
          hosts: document.querySelectorAll('.media-viewer-host').length,
          mediaIsland: window.__miradorIslands.mounted.includes('media'),
          navToggle: document.querySelector('#nav-toggle') !== null,
          appearance: document.querySelector('#appearance-toggle') !== null,
        };
      })()`),
      { chrome: true, pageIslands: [], mediaToken: false, hosts: 1, mediaIsland: false, navToggle: true, appearance: true },
    );
  });
}

export async function run(t, ctx) {
  await withServer({ root: ctx.fixtureRoot, noSettings: true, unitName: 'ui12-main' }, async (server) => {
    await firstLoad(t, ctx, server);
    await firstLoadDirectoryAndDocument(t, ctx, server);
    await slowNavigationWithoutTimeout(t, ctx, server);
    await inAppRouting(t, ctx, server);
    await nativeDocumentsAndErrors(t, ctx, server);
    await errorPageFallback(t, ctx, server);
    await alwaysOnCapabilities(t, ctx, server);
  });
}
