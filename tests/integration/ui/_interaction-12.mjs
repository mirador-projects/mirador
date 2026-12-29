// UI-12: client application shell, client-side routing, first-load skeleton and
// always-on built-in features.
import { setNetworkLatency, withPage, withServer } from '../../support/harness.mjs';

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
    await page.screenshot('/tmp/ui12-initial-loading.png');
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

    await page.goto(`${server.url}/page.html`);
    t.eq(
      'UI-12 non-archive raw HTML opens directly',
      await page.waitFor(`document.querySelector('#raw-doc')?.textContent === 'Raw document'`, 5000),
      true,
    );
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
    await inAppRouting(t, ctx, server);
    await nativeDocumentsAndErrors(t, ctx, server);
    await alwaysOnCapabilities(t, ctx, server);
  });
}
