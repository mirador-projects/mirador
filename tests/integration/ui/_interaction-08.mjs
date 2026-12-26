// UI-08: no-JS baseline, app.js failure intermediate state and CSP boundary.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer, sleep } from '../../support/harness.mjs';
import { click } from './_interaction-common.mjs';

async function prepare(ctx) {
  await mkdir(join(ctx.fixtureRoot, 'empty', 'deep'), { recursive: true });
  await mkdir(join(ctx.fixtureRoot, 'filtered', '.hidden'), { recursive: true });
  await writeFile(join(ctx.fixtureRoot, 'filtered', '.hidden', 'keep.md'), '# hidden\n');
  for (let i = 0; i < 45; i += 1) {
    await writeFile(join(ctx.fixtureRoot, `needle-${String(i).padStart(2, '0')}.md`), `# needle ${i}\n\nneedle 内容 ${i}\n`);
  }
  await writeFile(join(ctx.fixtureRoot, 'long.md'), `# 长文档\n\n${Array.from({ length: 120 }, (_, index) => `第 ${index} 段正文。`).join('\n\n')}\n`);
}

async function noJsBaseline(t, ctx, server) {
  const page = await ctx.browser.openPage();
  try {
    await page.send('Emulation.setScriptExecutionDisabled', { value: true });
    await page.setViewport(1440, 900);
    await page.goto(`${server.url}/doc.md`);
    const doc = await page.evaluate(`(() => {
      const hidden = (selector) => { const el = document.querySelector(selector); return !el || getComputedStyle(el).display === 'none'; };
      const img = document.querySelector('.markdown-body img');
      return {
        nojs: document.documentElement.classList.contains('no-js'), js: document.documentElement.classList.contains('js'),
        diagnostics: window.__miradorIslands === undefined,
        h1: document.querySelector('.markdown-body h1')?.textContent, paragraph: document.querySelector('.markdown-body p')?.textContent,
        hidden: { nav: hidden('#nav-toggle'), appearance: hidden('#appearance-toggle'), exportPng: hidden('#export-png'), exportHtml: hidden('#export-html'), tocRail: hidden('.toc-rail'), tocInline: hidden('.toc-inline'), searchPop: hidden('#search-pop') },
        visible: { searchOpen: !hidden('#search-open'), copy: !hidden('#copy-file'), find: !hidden('#find-open') },
        overlay: document.querySelector('.loading-overlay'), scrollbar: document.querySelector('.card-scrollbar'),
        img: { src: img?.getAttribute('src'), href: img?.closest('a')?.getAttribute('href'), cls: img?.closest('a')?.className },
      };
    })()`);
    t.eq('no-JS keeps the document readable with html.no-js', [doc.nojs, doc.js, doc.h1, doc.paragraph.includes('正文段落')], [true, false, '无脚本文档', true]);
    t.eq('no-JS hides dead navigation, appearance, export, TOC and search-pop controls', Object.values(doc.hidden), [true, true, true, true, true, true, true]);
    t.eq('no-JS keeps the search entry, copy and find buttons in the server markup', [doc.visible.searchOpen, doc.visible.copy, doc.visible.find], [true, true, true]);
    t.eq('no-JS pages carry no loading overlay or custom scrollbar', [doc.overlay === null, doc.scrollbar === null], [true, true]);
    t.eq('no-JS markdown image link degrades to the original file URL', [doc.img.src, doc.img.href, doc.img.cls], ['/pic.png', '/pic.png', 'zoom']);

    // Copy/find buttons are visible but dead without app.js (recorded behavior).
    await click(page, '#copy-file');
    await sleep(160);
    const deadCopy = await page.evaluate(`({ state: document.getElementById('copy-file')?.dataset.copyState || null, text: document.getElementById('copy-file')?.textContent.trim(), live: document.querySelector('#mirador-copy-status') !== null })`);
    t.eq('recorded: no-JS copy button stays visible but has no behavior', [deadCopy.state, deadCopy.text, deadCopy.live], [null, '复制', false]);

    // Clicking the image opens the raw image file.
    await click(page, '.markdown-body img');
    t.eq('no-JS image click opens the raw image file', await page.waitFor(`location.pathname === '/pic.png' && document.readyState === 'complete'`, 5000), true);
    t.eq('raw image response is an image document', await page.evaluate(`document.contentType === 'image/png' && document.querySelector('img') !== null`), true);

    // Source page stays fully readable.
    await page.goto(`${server.url}/code.rs`);
    const source = await page.evaluate(`({ wrap: !!document.querySelector('.source-wrap'), text: document.querySelector('.source-wrap code')?.textContent || '', nojs: document.documentElement.classList.contains('no-js') })`);
    t.eq('no-JS source page renders the full decoded text', [source.nojs, source.wrap, source.text.includes('hello from no-js fixture')], [true, true, true]);

    // Directory rows are real links and breadcrumbs navigate back.
    await page.goto(`${server.url}/`);
    t.eq('no-JS directory rows keep real links', await page.evaluate(`!!document.querySelector('.dir-row[data-name="sub"] a.nm[href="/sub/"]') && document.documentElement.classList.contains('no-js')`), true);
    await click(page, '.dir-row[data-name="sub"] a.nm');
    t.eq('no-JS folder row opens the subdirectory', await page.waitFor(`location.pathname === '/sub/' && document.readyState === 'complete'`, 5000), true);
    await click(page, '.crumbs a[href="/"]');
    t.eq('no-JS breadcrumb returns to the parent directory', await page.waitFor(`location.pathname === '/' && document.readyState === 'complete'`, 5000), true);

    // Search page: native form + no-JS continue-search link.
    await page.goto(`${server.url}/search?__mirador=search&q=needle`);
    const search = await page.evaluate(`({ form: !!document.querySelector('.search-page-form'), results: document.querySelectorAll('.result-group').length, more: !!document.querySelector('.search-more'), href: document.querySelector('.search-more')?.getAttribute('href'), state: document.querySelector('.page-body')?.dataset.searchState, nojs: document.documentElement.classList.contains('no-js') })`);
    t.eq('no-JS search page shows results and a native continue-search link', [search.nojs, search.form, search.results, search.more, search.href.includes('cursor='), search.state], [true, true, 40, true, true, 'partial']);
    await click(page, '.search-more');
    t.eq('no-JS continue-search link opens the next batch page', await page.waitFor(`location.search.includes('cursor=') && document.querySelectorAll('.result-group').length === 5`, 6000), true);
    t.eq('no-JS cursor page reports no remaining batch', await page.evaluate(`document.querySelector('.search-more') === null && document.querySelector('.page-body')?.dataset.searchState === 'partial'`), true);
    await page.goto(`${server.url}/search?__mirador=search`);
    await page.evaluate(`(() => { const input = document.querySelector('.search-page-form input[name="q"]'); input.value = 'needle'; document.querySelector('.search-page-form').requestSubmit(); })()`);
    t.eq('no-JS native search form submits to the results page', await page.waitFor(`location.search.includes('q=needle') && document.querySelectorAll('.result-group').length > 0`, 6000), true);

    // Empty states are server-rendered and navigable.
    await page.goto(`${server.url}/empty/deep/`);
    const emptyState = await page.evaluate(`({ state: document.querySelector('.empty-state')?.dataset.emptyState, title: document.querySelector('.empty-state h1')?.textContent, parent: document.querySelector('[data-empty-action="parent"]')?.getAttribute('href'), home: document.querySelector('[data-empty-action="home"]')?.getAttribute('href') })`);
    t.eq('no-JS deep empty state keeps server copy and parent/home links', [emptyState.state, emptyState.title, emptyState.parent, emptyState.home], ['deep', '此目录为空', '/empty/', '/']);
    await click(page, '[data-empty-action="parent"]');
    t.eq('no-JS empty-state parent link navigates', await page.waitFor(`location.pathname === '/empty/' && document.readyState === 'complete'`, 5000), true);
    await page.goto(`${server.url}/filtered/`);
    t.eq('no-JS filtered empty state explains the hidden count', await page.evaluate(`document.querySelector('.empty-state')?.dataset.emptyState === 'filtered' && document.querySelector('.empty-chip')?.textContent.trim() === '1 项未显示'`), true);

    // Error page keeps usable fallback links.
    await page.goto(`${server.url}/missing-page`);
    const error = await page.evaluate(`({ title: document.querySelector('.empty-state h1')?.textContent, icon: Boolean(document.querySelector('.empty-state[data-error-page="1"] .error-icon')), trust: Boolean(document.querySelector('.trust-panel, .trust-path, .trust-actions, .trust-icon')), actions: Array.from(document.querySelectorAll('.empty-state .action')).map((a) => [a.textContent.trim(), a.getAttribute('href')]) })`);
    t.eq('no-JS error page keeps .error-icon and usable 返回上一页/返回首页 links', [error.title, error.icon, error.trust, error.actions], ['页面不存在', true, false, [['返回上一页', '/'], ['返回首页', '/']]]);
    await click(page, '.empty-state [data-history-back]');
    t.eq('no-JS 返回上一页 falls back to the home page link', await page.waitFor(`location.pathname === '/' && document.readyState === 'complete'`, 5000), true);

    // Encrypted archive: native <dialog open> + plain POST form still works.
    await page.goto(`${server.url}/encrypted.zip/`);
    const archive = await page.evaluate(`(() => { const d = document.getElementById('archive-unlock-dialog'); return { exists: !!d, open: d?.open === true, modal: d?.matches(':modal') === true, title: document.getElementById('archive-unlock-title')?.textContent, hint: document.querySelector('.archive-lock-hint')?.textContent, method: document.getElementById('archive-unlock-form')?.method, action: document.getElementById('archive-unlock-form')?.getAttribute('action'), cancel: document.getElementById('archive-unlock-cancel')?.getAttribute('href'), focus: document.activeElement?.id, hasRows: document.querySelectorAll('.dir-row').length }; })()`);
    t.eq('no-JS encrypted archive shows the server-rendered dialog with the native POST form', [archive.exists, archive.open, archive.modal, archive.title, archive.method, archive.action, archive.cancel, archive.hasRows], [true, true, false, '压缩包已加密', 'post', '/_archive?__mirador=archive', '/', 0]);
    t.includes('no-JS archive dialog explains the one-time password policy', archive.hint, '密码只用于本次解锁，不会保存');
    await page.evaluate(`(() => { document.getElementById('archive-unlock-password').value = 'wrong'; document.getElementById('archive-unlock-form').requestSubmit(); })()`);
    t.eq('no-JS wrong archive password re-renders the dialog with its inline error', await page.waitFor(`document.getElementById('archive-unlock-dialog') !== null && document.readyState === 'complete'`, 6000), true);
    const wrong = await page.evaluate(`({ open: document.getElementById('archive-unlock-dialog')?.open === true, error: document.getElementById('archive-unlock-error')?.textContent || '', hidden: document.getElementById('archive-unlock-error')?.hidden, rows: document.querySelectorAll('.dir-row').length })`);
    t.eq('no-JS wrong password keeps the prompt open and shows no entries', [wrong.open, wrong.hidden, wrong.rows, wrong.error.includes('密码不正确')], [true, false, 0, true]);
    await page.evaluate(`(() => { document.getElementById('archive-unlock-password').value = 'secret'; document.getElementById('archive-unlock-form').requestSubmit(); })()`);
    t.eq('no-JS correct password opens the archive listing', await page.waitFor(`document.querySelector('.dir-row a.nm[href="/encrypted.zip/secret.txt"]') !== null`, 6000), true);
  } finally {
    await page.close();
  }
}

async function appJsFailure(t, ctx, server) {
  const page = await ctx.browser.openPage();
  try {
    await page.setViewport(1440, 900);
    await page.send('Network.enable');
    await page.send('Network.setBlockedURLs', { urls: ['*/_assets/app.js*'] });
    await page.goto(`${server.url}/long.md`);
    await page.waitFor(`document.documentElement.classList.contains('js')`, 3000);
    await sleep(350);
    const state = await page.evaluate(`(() => {
      const hidden = (selector) => { const el = document.querySelector(selector); return !el || getComputedStyle(el).display === 'none'; };
      const toc = document.querySelector('.toc-inline');
      return {
        nojs: document.documentElement.classList.contains('no-js'), js: document.documentElement.classList.contains('js'),
        ready: document.documentElement.dataset.islandsReady || null, diagnostics: window.__miradorIslands === undefined,
        navVisible: !hidden('#nav-toggle'), appearanceVisible: !hidden('#appearance-toggle'), exportVisible: !hidden('#export-png'),
        tocDetails: !!toc?.querySelector('details'), tocLinks: toc?.querySelectorAll('.toc-link').length || 0,
        moreVisible: !hidden('.island-more .more-btn'), morePanelHidden: document.querySelector('.island-more .more-panel')?.hidden,
        scrollbar: document.querySelector('.card-scrollbar'), copyVisible: !hidden('#copy-file'),
        canScroll: (() => { const card = document.querySelector('.content-card'); if (card.scrollHeight <= card.clientHeight) return false; card.scrollTop = 300; return card.scrollTop > 0; })(),
      };
    })()`);
    t.eq('blocked app.js leaves html.js from the inline boot script but no islands mounted', [state.nojs, state.js, state.ready, state.diagnostics], [false, true, null, true]);
    t.eq('blocked app.js leaves server controls visible but inert (recorded intermediate state)', [state.navVisible, state.appearanceVisible, state.exportVisible, state.moreVisible, state.copyVisible], [true, true, true, true, true]);
    t.eq('blocked app.js leaves an empty TOC details and no custom scrollbar (recorded)', [state.tocDetails, state.tocLinks, state.scrollbar === null, state.canScroll], [true, 0, true, true]);
    await click(page, '#nav-toggle');
    await click(page, '.island-more .more-btn');
    await click(page, '#appearance-toggle');
    await click(page, '#export-png');
    await sleep(300);
    const dead = await page.evaluate(`({ navOpen: document.documentElement.dataset.navOpen ?? null, navHidden: document.getElementById('nav-panel')?.getAttribute('aria-hidden'), navDisplay: getComputedStyle(document.getElementById('nav-panel')).display, moreHidden: document.querySelector('.island-more .more-panel')?.hidden, moreExpanded: document.querySelector('.island-more .more-btn')?.getAttribute('aria-expanded'), moreActions: document.querySelectorAll('.island-more .more-panel .action').length, appearanceHidden: document.getElementById('appearance-pop')?.hidden, overlay: document.querySelector('.loading-overlay') !== null })`);
    t.eq('blocked app.js controls are dead: nav, more, appearance and export do nothing', [dead.navOpen, dead.navHidden, dead.navDisplay, dead.moreHidden, dead.moreExpanded, dead.moreActions, dead.appearanceHidden, dead.overlay], [null, 'true', 'none', true, 'false', 0, true, false]);
  } finally {
    await page.close();
  }
}

async function cspBoundary(t, ctx, server) {
  const page = await ctx.browser.openPage();
  try {
    page.cdp.on('Fetch.requestPaused', async (params) => {
      try {
        const { body, base64Encoded } = await page.send('Fetch.getResponseBody', { requestId: params.requestId });
        let html = Buffer.from(body, base64Encoded ? 'base64' : 'utf8').toString('utf8');
        html = html.replace(/nonce="[0-9a-f]+"/g, 'nonce="blocked"');
        const headers = (params.responseHeaders || []).filter((header) => ['content-security-policy', 'content-type'].includes(header.name.toLowerCase()));
        await page.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: params.responseStatusCode || 200, responseHeaders: headers, body: Buffer.from(html).toString('base64') });
      } catch {
        try { await page.send('Fetch.continueRequest', { requestId: params.requestId }); } catch { /* ignore */ }
      }
    });
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*/doc.md', requestStage: 'Response' }] });
    await page.setViewport(1440, 900);
    await page.goto(`${server.url}/doc.md`);
    await sleep(400);
    const state = await page.evaluate(`({ nojs: document.documentElement.classList.contains('no-js'), js: document.documentElement.classList.contains('js'), ready: document.documentElement.dataset.islandsReady || null, diagnostics: window.__miradorIslands === undefined, navDisplay: getComputedStyle(document.getElementById('nav-toggle')).display, body: document.querySelector('.markdown-body h1')?.textContent })`);
    t.eq('when CSP blocks the nonced scripts the page stays on the no-js baseline', [state.nojs, state.js, state.ready, state.diagnostics], [true, false, null, true]);
    t.eq('CSP fallback keeps content readable and hides JS-only chrome', [state.body, state.navDisplay], ['无脚本文档', 'none']);
  } finally {
    await page.close();
  }
}

export async function run(t, ctx) {
  await prepare(ctx);
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    await noJsBaseline(t, ctx, server);
    await appJsFailure(t, ctx, server);
    await cspBoundary(t, ctx, server);
  });
}
