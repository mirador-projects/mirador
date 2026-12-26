// UI-01: page shell, top bar, breadcrumbs, main island and PageHead.
import { fetchText, withServer } from '../../support/harness.mjs';
import {
  islandHeadState, near, pressEscape, realClick, shellGeometry, waitIsland, waitTocSettled, waitUntil,
} from './_shell-helpers.mjs';

function actionLabels(state) {
  return state ? state.actions.map((action) => action.label) : [];
}

export async function runUi01(t, ctx) {
  const root = ctx.fixtureRoot;

  await withServer({ root, unitName: 'ui-shell' }, async (server) => {
    // ---------- HTTP head/CSP/asset contract ----------
    const doc = await fetchText(`${server.url}/plain.md`);
    t.eq('UI-01 doc page answers 200 HTML', doc.status === 200 && (doc.headers.get('content-type') || '').startsWith('text/html'), true);
    t.eq('UI-01 HTML shell responses are no-store with nosniff', doc.headers.get('cache-control') === 'no-store' && doc.headers.get('x-content-type-options') === 'nosniff', true);
    const text = doc.text;
    const head = text.slice(text.indexOf('<head>'), text.indexOf('</head>') + 7);
    t.eq('UI-01 html starts as no-js with default tide palette',
      text.startsWith('<!doctype html><html lang="zh-CN" class="no-js" data-palette="tide">'), true);
    const nonce = /<script nonce="([0-9a-f]{32})">/.exec(head)?.[1] || '';
    t.eq('UI-01 head boot script carries a 32-hex nonce', /^[0-9a-f]{32}$/.test(nonce), true);
    const csp = doc.headers.get('content-security-policy') || '';
    t.eq('UI-01 CSP script-src trusts only the response nonce',
      csp.includes(`script-src 'nonce-${nonce}'`) && !/script-src[^;]*'self'/.test(csp) && !/script-src[^;]*'unsafe-inline'/.test(csp), true);
    t.eq('UI-01 CSP keeps default/frame/base/object locked down',
      ["default-src 'none'", "frame-src 'none'", "base-uri 'none'", "object-src 'none'", "worker-src 'self'"].every((part) => csp.includes(part)), true);

    const fontPreloads = [
      'roboto-latin-wght-normal.woff2',
      'roboto-latin-wght-italic.woff2',
      'roboto-mono-latin-wght-normal.woff2',
      'material-symbols-rounded-ui.woff2',
    ];
    let cursor = 0;
    let preloadOk = true;
    for (const font of fontPreloads) {
      const marker = `<link rel="preload" href="/_assets/${font}?__mirador=asset&v=`;
      const at = head.indexOf(marker);
      if (at < cursor || !head.includes('as="font" type="font/woff2" crossorigin')) preloadOk = false;
      cursor = at;
    }
    t.eq('UI-01 four fonts preload in order with font/woff2 + crossorigin', preloadOk, true);
    t.eq('UI-01 head has viewport/description/title/icon and no robots',
      head.includes('<meta name="viewport" content="width=device-width, initial-scale=1">')
      && head.includes('<meta name="description" content="mirador：单文件、零外部请求的离线只读目录与工作区浏览服务器">')
      && head.includes('<title>plain.md · mirador</title>')
      && head.includes('<link rel="icon" href="data:,">')
      && !head.includes('name="robots"'), true);
    const bootAt = head.indexOf('<script nonce=');
    const markdownCssAt = head.indexOf('/_assets/markdown.css?__mirador=asset&v=');
    const appCssAt = head.indexOf('/_assets/app.css?__mirador=asset&v=');
    const appJsAt = head.indexOf('/_assets/app.js?__mirador=asset&v=');
    t.eq('UI-01 boot script runs before stylesheets; app.js is deferred after CSS',
      bootAt >= 0 && bootAt < markdownCssAt && markdownCssAt < appCssAt && appCssAt < appJsAt
      && head.includes(`<script nonce="${nonce}" src="/_assets/app.js?__mirador=asset&v=`) && head.includes('defer></script>'), true);
    const assetVersions = [...head.matchAll(/\/_assets\/[a-z0-9.-]+\?__mirador=asset&v=([0-9a-f]{16})/g)].map((match) => match[1]);
    t.eq('UI-01 every asset URL shares one 16-hex version and no external request exists',
      assetVersions.length === 7 && new Set(assetVersions).size === 1 && !/https?:\/\//.test(head), true);
    t.eq('UI-01 boot script moves no-js to js and whitelists all six palettes',
      head.includes("d.classList.remove('no-js');d.classList.add('js')")
      && ["'tide'", "'fog'", "'moss'", "'clay'", "'dusk'", "'rose'"].every((id) => head.includes(`p===${id}`))
      && head.includes("else{d.dataset.palette='tide';}")
      && head.includes("if(t==='light'||t==='dark'){d.dataset.theme=t;d.dataset.themeMode=t;}"), true);

    const snippet = await fetchText(`${server.url}/snippet.md`);
    const plainNoHighlight = !text.includes('highlight.css') && !text.includes('highlight.js');
    const snippetHighlight = snippet.text.indexOf('highlight.css') > snippet.text.indexOf('markdown.css')
      && snippet.text.indexOf('highlight.css') < snippet.text.indexOf('app.css')
      && snippet.text.indexOf('highlight.js') > snippet.text.indexOf('app.js');
    t.eq('UI-01 highlight assets load only when rendered content has code', plainNoHighlight && snippetHighlight, true);
    const dirHtml = await fetchText(`${server.url}/`);
    t.eq('UI-01 directory and search pages skip highlight assets',
      !dirHtml.text.includes('highlight.js') && !(await fetchText(`${server.url}/search?__mirador=search&q=Shell`)).text.includes('highlight.js'), true);

    // ---------- Browser contract ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(1600, 900);
      await page.goto(`${server.url}/plain.md`);
      t.eq('UI-01 boot script runs: html becomes js and islands are ready',
        await page.waitFor(`document.documentElement.classList.contains('js') && document.documentElement.dataset.islandsReady === 'ready'`, 5000), true);
      t.eq('UI-01 document has no no-js class after boot',
        await page.evaluate(`!document.documentElement.classList.contains('no-js')`), true);
      t.eq('UI-01 TOC island mounts over the server-rendered TOC slot', await waitTocSettled(page), true);

      const topbar = await page.evaluate(`(() => {
        const bar = document.querySelector('.topbar');
        const r = bar.getBoundingClientRect();
        const brand = bar.querySelector('.brand');
        const brandRect = brand.getBoundingClientRect();
        const title = bar.querySelector('.topbar-title');
        const titleRect = title.getBoundingClientRect();
        const children = Array.from(bar.children).map((el) => el.className || el.id);
        const search = document.getElementById('search-open');
        const toggle = document.getElementById('appearance-toggle');
        const instance = document.getElementById('instance-toggle');
        return {
          left: r.left, right: r.right, top: r.top, position: getComputedStyle(bar).position,
          brandText: brand.textContent.trim(), brandLabel: brand.getAttribute('aria-label'),
          brandIcon: brand.querySelector('.icon')?.dataset.icon || '',
          titleText: title.querySelector('h1')?.textContent || '',
          titleCenter: (titleRect.left + titleRect.right) / 2,
          children,
          searchHref: search?.getAttribute('href') || '',
          searchHidden: document.getElementById('search-pop')?.hidden,
          searchMarker: document.querySelector('#search-form input[name="__mirador"]')?.value || '',
          appearanceControls: toggle?.getAttribute('aria-controls') || '',
          appearanceExpanded: toggle?.getAttribute('aria-expanded'),
          appearancePaletteOpts: document.querySelectorAll('[data-palette-opt]').length,
          appearanceThemeOpts: document.querySelectorAll('[data-theme-opt]').length,
          instancePresent: Boolean(instance),
          brandWidth: brandRect.width,
          brandHasImage: Boolean(brand.querySelector('img, svg')),
          favicon: document.querySelector('link[rel="icon"]')?.getAttribute('href') || '',
        };
      })()`);
      t.eq('UI-01 topbar order is home/nav/title/actions with no brand text or image',
        topbar.children.join('|') === 'icon-btn brand|icon-btn nav-toggle|topbar-title|topbar-actions'
        && topbar.brandText === '' && topbar.brandLabel === '返回首页' && topbar.brandIcon === 'home' && !topbar.brandHasImage
        && topbar.appearancePaletteOpts === 6 && topbar.appearanceThemeOpts === 3, true);
      t.eq('UI-01 topbar title is the centered filename and favicon is empty data URL',
        topbar.titleText === 'plain.md' && near(topbar.titleCenter, 800, 2)
        && topbar.favicon === 'data:,', true);
      t.eq('UI-01 topbar is sticky at 12px and spans the app width',
        topbar.position === 'sticky' && near(topbar.left, 16, 1) && near(topbar.right, 1584, 1) && near(topbar.top, 12, 1), true);
      t.eq('UI-01 topbar search opens the marked search route with a hidden marker',
        topbar.searchHref.startsWith('/search?__mirador=search') && topbar.searchHidden === true
        && topbar.searchMarker === 'search' && topbar.appearanceControls === 'appearance-pop'
        && topbar.appearanceExpanded === 'false', true);
      t.eq('UI-01 instance info renders runtime unit when available', topbar.instancePresent, true);
      await realClick(page, '#instance-toggle');
      t.eq('UI-01 instance popover opens as a dialog with the running unit',
        await page.waitFor(`document.getElementById('instance-pop')?.hidden === false`, 2000)
        && await page.evaluate(`document.getElementById('instance-pop').getAttribute('role') === 'dialog'
          && document.getElementById('instance-pop').getAttribute('aria-label') === '实例信息'
          && document.getElementById('instance-toggle').getAttribute('aria-expanded') === 'true'
          && document.querySelector('.instance-profile')?.textContent === 'ui-shell'
          && document.querySelector('.instance-key')?.textContent === '运行单元'`), true);
      await pressEscape(page);
      t.eq('UI-01 Escape closes the instance popover and restores focus',
        await page.waitFor(`document.getElementById('instance-pop')?.hidden === true && document.activeElement?.id === 'instance-toggle'`, 1500), true);

      const crumbs = await page.evaluate(`(() => {
        const gap = document.querySelector('.gap-crumb').getBoundingClientRect();
        const bar = document.querySelector('.topbar').getBoundingClientRect();
        const card = document.querySelector('.content-card').getBoundingClientRect();
        const nav = document.querySelector('.gap-crumb .crumbs');
        return {
          appClass: document.querySelector('.app').className,
          gapHeight: gap.height,
          gapTop: gap.top, gapBottom: gap.bottom,
          barBottom: bar.bottom, cardTop: card.top,
          rootText: nav.querySelector('a')?.textContent || '',
          rootHref: nav.querySelector('a')?.getAttribute('href') || '',
          current: nav.querySelector('.current')?.textContent || '',
          crumbsInsideCard: Boolean(document.querySelector('.content-card .crumbs')),
        };
      })()`);
      t.eq('UI-01 breadcrumb sits in the gap between topbar and main island',
        crumbs.appClass === 'app has-gap-crumb' && crumbs.barBottom <= crumbs.gapTop + 1
        && crumbs.gapBottom <= crumbs.cardTop + 1 && near(crumbs.gapHeight, 40, 2) && !crumbs.crumbsInsideCard, true);
      t.eq('UI-01 root and document crumbs show root link then current file',
        crumbs.rootText === 'root' && crumbs.rootHref === '/' && crumbs.current === 'plain.md', true);

      const head = await page.evaluate(`(() => {
        const head = document.querySelector('.island-head');
        const r = head.getBoundingClientRect();
        const card = document.querySelector('.content-card').getBoundingClientRect();
        const actions = Array.from(document.querySelectorAll('.island-actions .action')).map((el) => el.textContent.trim());
        const ids = Array.from(document.querySelectorAll('.island-actions .action')).map((el) => el.id || el.getAttribute('href'));
        const meta = Array.from(document.querySelectorAll('.island-meta .island-meta-item')).map((el) => el.textContent.trim());
        const actionsBox = document.querySelector('.island-actions').getBoundingClientRect();
        const metaBox = document.querySelector('.island-meta').getBoundingClientRect();
        return {
          className: head.className,
          position: getComputedStyle(head).position,
          top: r.top, height: r.height,
          cardTop: card.top, cardRight: card.right,
          actions, ids, meta,
          actionsLeft: actionsBox.left, actionsRight: actionsBox.right,
          metaLeft: metaBox.left, metaRight: metaBox.right,
          findPanelHidden: document.getElementById('find-panel')?.hidden,
          findPanelRole: document.getElementById('find-panel')?.getAttribute('role'),
          copyCharset: document.getElementById('copy-file')?.getAttribute('data-charset'),
          exportOffline: document.getElementById('export-html')?.getAttribute('data-export-offline-url'),
          exportFollow: document.getElementById('export-html')?.getAttribute('data-export-follow-links'),
        };
      })()`);
      t.eq('UI-01 doc actions stay in order 搜索/复制/下载/源码/导出*',
        head.actions.join('|') === '搜索|复制|下载|源码|导出图片|导出 PDF|导出 HTML'
        && head.ids.includes('/plain.md?download=1') && head.ids.includes('/plain.md?raw=1'), true);
      t.eq('UI-01 doc metadata chips stay in order Markdown/size/encoding/lines/mtime',
        head.meta.length === 5 && head.meta[0] === 'Markdown' && head.meta[1].endsWith('KB')
        && head.meta[2] === 'UTF-8' && head.meta[3].endsWith(' 行') && /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(head.meta[4]), true);
      t.eq('UI-01 island head is sticky, actions left / metadata right, find panel hidden by default',
        head.position === 'sticky' && near(head.top, head.cardTop, 1) && head.className === 'island-head'
        && head.actionsLeft <= head.metaLeft && head.metaRight <= head.cardRight - 16
        && head.findPanelHidden === true && head.findPanelRole === 'search'
        && head.copyCharset === 'UTF-8' && head.exportOffline === '/plain.md?__mirador=offline'
        && head.exportFollow === '1', true);

      const wide = await shellGeometry(page);
      const island = await page.evaluate(`(() => {
        const r = document.getElementById('toc-island').getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height };
      })()`);
      t.eq('UI-01 wide doc: main island and topbar share left edge; TOC island aligns right edge with 32px gap',
        near(wide.topbar.left, wide.card.left, 1) && near(wide.card.right + 32, wide.tocRail.left, 1)
        && near(wide.tocIsland.right, wide.topbar.right, 1) && near(island.left, wide.tocRail.left, 1)
        && near(island.top, wide.card.top + 2, 1) && near(island.height, wide.card.height - 4, 1), true);
      t.eq('UI-01 wide doc: reading column caps at 1200px and centers inside the main island',
        wide.prose.width <= 1201 && wide.prose.width >= 1199
        && near(wide.prose.left - wide.card.left, wide.card.right - wide.prose.right, 1)
        && wide.prose.left - wide.card.left > 0, true);
      t.eq('UI-01 main island is the scroll container while the page body stays fixed',
        wide.cardOverflowY === 'auto' && wide.htmlOverflowY === 'hidden' && wide.bodyOverflowY === 'hidden', true);

      // ---------- directory, search, no-TOC layouts ----------
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/`);
      t.eq('UI-01 directory page has no PageHead/island-head and keeps only the root crumb',
        await page.evaluate(`!document.querySelector('.dir-list .page-head') && !document.querySelector('.island-head')
          && document.querySelectorAll('.gap-crumb .crumbs > *').length <= 2
          && document.querySelector('.gap-crumb .crumbs a')?.textContent === 'root'
          && !document.querySelector('.gap-crumb .current')`), true);
      const dirLayout = await page.evaluate(`(() => {
        const card = document.querySelector('.content-card').getBoundingClientRect();
        const list = document.querySelector('.dir-list').getBoundingClientRect();
        return { cardLeft: card.left, cardRight: card.right, listLeft: list.left, listRight: list.right, listWidth: list.width };
      })()`);
      t.eq('UI-01 directory list is capped at 1100px and centered in the full-width card',
        near(dirLayout.listWidth, 1100, 1) && near(dirLayout.listLeft - dirLayout.cardLeft, dirLayout.cardRight - dirLayout.listRight, 1)
        && dirLayout.listLeft - dirLayout.cardLeft > 100, true);
      t.eq('UI-01 directory page islands include dirrows/dirzip/media and no TOC',
        await page.evaluate(`document.body.dataset.page === 'dir' && document.body.dataset.islands.includes('dirrows')
          && document.body.dataset.islands.includes('dirzip') && document.body.dataset.islands.includes('media')
          && !document.body.dataset.islands.split(' ').includes('toc') && !document.getElementById('toc-rail')`), true);

      await page.goto(`${server.url}/search?__mirador=search&q=Shell`);
      const search = await page.evaluate(`(() => {
        const r = (sel) => { const el = document.querySelector(sel); const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, width: b.width }; };
        const tw = Math.min(240, Math.max(160, 0.13 * innerWidth));
        const read = Math.min(1200, innerWidth - tw - 108);
        return {
          hasTopbarTitle: Boolean(document.querySelector('.topbar-title')),
          hasIslandHead: Boolean(document.querySelector('.island-head')),
          pageHeadClass: document.querySelector('.page-head')?.className || '',
          h1: document.querySelector('.search-head h1')?.textContent || '',
          hasHiddenMarker: document.querySelector('.search-page-form input[name="__mirador"]')?.value === 'search',
          query: document.querySelector('.search-page-form input[name="q"]')?.value || '',
          groups: document.querySelectorAll('.result-group').length,
          hits: document.querySelectorAll('.hit').length,
          meta: Array.from(document.querySelectorAll('.search-head .badge')).map((el) => el.textContent.trim()),
          card: r('.content-card'),
          inner: r('.search-head .head-inner'),
          body: r('.page-body'),
          expectedGroup: read + 32 + tw,
          gapCurrent: document.querySelector('.gap-crumb .current')?.textContent || '',
        };
      })()`);
      t.eq('UI-01 search page uses PageHead with form, query and result groups',
        search.pageHeadClass === 'page-head search-head' && search.h1 === '搜索 “Shell”'
        && search.hasHiddenMarker && search.query === 'Shell' && search.groups >= 1 && search.hits >= 1
        && search.gapCurrent === '搜索' && !search.hasTopbarTitle && !search.hasIslandHead, true);
      t.eq('UI-01 search page header/results use the centered doc-group width',
        near(search.inner.width, search.expectedGroup, 2) && near(search.body.width, search.expectedGroup, 2)
        && near(search.inner.left, search.body.left, 1)
        && near(search.inner.left - search.card.left, search.card.right - search.inner.right, 2), true);

      await page.goto(`${server.url}/sub/child.md`);
      t.eq('UI-01 nested doc crumbs link parent dirs and show the current file',
        await page.waitFor(`document.querySelector('.gap-crumb .crumbs .current')?.textContent === 'child.md'`, 3000)
        && await page.evaluate(`(() => {
          const links = Array.from(document.querySelectorAll('.gap-crumb .crumbs a')).map((a) => [a.textContent, a.getAttribute('href')]);
          return links.some(([t, h]) => t === 'root' && h === '/') && links.some(([t, h]) => t === 'sub' && h === '/sub/')
            && document.querySelector('.topbar-title h1')?.textContent === 'child.md';
        })()`), true);

      await page.goto(`${server.url}/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/%E5%B8%A6%20%E7%A9%BA%E6%A0%BC.md`);
      t.eq('UI-01 Chinese and space path crumbs keep display text while encoding hrefs',
        await page.waitFor(`document.querySelector('.gap-crumb .crumbs .current')?.textContent === '带 空格.md'`, 3000)
        && await page.evaluate(`(() => {
          const link = Array.from(document.querySelectorAll('.gap-crumb .crumbs a')).find((a) => a.textContent === '中文 目录');
          return link?.getAttribute('href') === '/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/'
            && document.body.dataset.currentPath === '中文 目录/带 空格.md';
        })()`), true);

      await page.goto(`${server.url}/sample.zip/docs/a.md`);
      t.eq('UI-01 archive virtual path crumbs link sample.zip and docs segments',
        await page.waitFor(`document.querySelector('.gap-crumb .crumbs .current')?.textContent === 'a.md'`, 3000)
        && await page.evaluate(`(() => {
          const links = Array.from(document.querySelectorAll('.gap-crumb .crumbs a')).map((a) => [a.textContent, a.getAttribute('href')]);
          return links.some(([t, h]) => t === 'sample.zip' && h === '/sample.zip/')
            && links.some(([t, h]) => t === 'docs' && h === '/sample.zip/docs/')
            && document.body.dataset.currentPath === 'sample.zip/docs/a.md';
        })()`), true);
      await page.goto(`${server.url}/sample.zip/`);
      const archiveDir = await page.evaluate(`(() => ({
        page: document.body.dataset.page,
        current: document.querySelector('.gap-crumb .crumbs .current')?.textContent,
        actions: Array.from(document.querySelectorAll('.island-actions .action')).map((el) => el.textContent.trim()),
        meta: Array.from(document.querySelectorAll('.island-meta .island-meta-item')).map((el) => el.textContent.trim()),
        islands: document.body.dataset.islands,
      }))()`);
      t.eq('UI-01 archive root is a directory page with its own island head actions',
        archiveDir.page === 'dir' && archiveDir.current === 'sample.zip'
        && archiveDir.actions.join('|') === '下载压缩包'
        && archiveDir.meta.some((item) => item.endsWith('个条目'))
        && archiveDir.islands.includes('dirrows') && archiveDir.islands.includes('islandhead'), true);

      // ---------- source / error identity ----------
      await page.goto(`${server.url}/notes.txt`);
      await waitIsland(page, 'islandhead');
      const notesState = await islandHeadState(page);
      t.eq('UI-01 text source page shows 搜索/复制, 文本 metadata and no TOC islands',
        actionLabels(notesState).join('|') === '搜索|复制' && notesState.meta.map((m) => m.text)[0] === '文本'
        && await page.evaluate(`document.body.dataset.page === 'source'
          && !document.getElementById('toc-rail') && !document.getElementById('toc-island')
          && !document.body.dataset.islands.includes('toc')
          && !document.body.dataset.islands.split(' ').includes('code')`), true);
      await page.goto(`${server.url}/snippet.md?raw=1`);
      await waitIsland(page, 'islandhead');
      t.eq('UI-01 Markdown source page action order is 搜索/格式化/复制/预览',
        actionLabels(await islandHeadState(page)).join('|') === '搜索|格式化|复制|预览'
        && await page.evaluate(`document.querySelector('.topbar-title h1')?.textContent === 'snippet.md'
          && document.title === 'snippet.md · 源码 · mirador'
          && document.querySelector('#copy-file')?.getAttribute('data-charset') === 'UTF-8'`), true);

      await page.goto(`${server.url}/missing`);
      const error = await page.evaluate(`(() => ({
        page: document.body.dataset.page,
        appClass: document.querySelector('.app').className,
        gap: Boolean(document.querySelector('.gap-crumb')),
        islandHead: Boolean(document.querySelector('.island-head')),
        errorIcon: Boolean(document.querySelector('.empty-state[data-error-page="1"] .error-icon')),
        trustGone: !document.querySelector('.trust-panel, .trust-path, .trust-actions, .trust-icon'),
        h1: document.querySelector('.empty-state[data-error-page="1"] h1')?.textContent,
        title: document.title,
        actions: Array.from(document.querySelectorAll('.empty-state[data-error-page="1"] .action')).map((a) => ({
          label: a.textContent.trim(), href: a.getAttribute('href'), back: a.hasAttribute('data-history-back'),
          fallback: a.getAttribute('data-history-fallback'), primary: a.classList.contains('primary'),
        })),
      }))()`);
      t.eq('UI-01 error page keeps its own panel, no breadcrumb/topbar title, and ordered home actions',
        error.page === 'other' && error.appClass === 'app' && !error.gap && !error.islandHead
        && error.errorIcon && error.trustGone
        && error.h1 === '页面不存在' && error.title === '页面不存在 · mirador'
        && error.actions.length === 2 && error.actions[0].label === '返回上一页' && error.actions[0].primary
        && error.actions[0].back && error.actions[0].href === '/' && error.actions[0].fallback === '/'
        && error.actions[1].label === '返回首页' && error.actions[1].href === '/', true);

      // ---------- app.js blocked: the inline boot script still runs ----------
      const blocked = await ctx.browser.openPage();
      try {
        await blocked.send('Network.enable');
        await blocked.send('Network.setBlockedURLs', { urls: ['*/_assets/app.js*'] });
        await blocked.setViewport(1440, 900);
        await blocked.goto(`${server.url}/plain.md`);
        t.eq('UI-01 app.js failure still runs the head boot script (no-js -> js) without islands',
          await waitUntil(blocked, `document.documentElement.classList.contains('js')`, { timeout: 2500 })
          && await blocked.evaluate(`!document.documentElement.dataset.islandsReady
            && !document.querySelector('.card-scrollbar') && !document.getElementById('toc-island')
            && document.documentElement.dataset.palette === 'tide'`), true);
      } finally {
        await blocked.close();
      }
    }, { width: 1600, height: 900 });
  });
}
