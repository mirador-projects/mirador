// UI-09: accessibility, keyboard/focus, reduced motion and print media.
import { withServer, withPage, installLoadingRecorder, readLoadingEvents, setNetworkLatency, sleep } from '../../support/harness.mjs';
import { click, press, mouseClick, inject } from './_interaction-common.mjs';

async function keyboardAndAria(t, page, server) {
  await page.setViewport(1440, 900);
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`['nav','appearance','toc','export'].every((name) => window.__miradorIslands?.mounted.includes(name)) && document.querySelector('.media-viewer-host') !== null`, 4000);
  await page.evaluate(`document.body.focus(); if (document.activeElement !== document.body) document.activeElement.blur();`);
  const stops = [];
  for (let i = 0; i < 9; i += 1) {
    await press(page, 'Tab');
    await sleep(45);
    stops.push(await page.evaluate(`(() => { const el = document.activeElement; const cs = getComputedStyle(el); return { tag: el?.tagName, id: el?.id || '', cls: typeof el?.className === 'string' ? el.className : '', label: el?.getAttribute('aria-label') || (el?.textContent || '').trim().slice(0, 12), visible: el.matches(':focus-visible'), style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), offset: cs.outlineOffset }; })()`));
  }
  t.eq('Tab order starts with brand, navigation, global search, appearance and instance info', stops.slice(0, 5).map((stop) => stop.id || stop.label), ['返回首页', 'nav-toggle', 'gs-trigger', 'appearance-toggle', 'instance-toggle']);
  t.eq('every topbar tab stop matches :focus-visible with a solid 2px inset ring', stops.slice(0, 5).every((stop) => stop.visible && stop.style === 'solid' && stop.width >= 2 && stop.offset === '-2px'), true);
  t.eq('breadcrumb and island actions follow in the same tab order', [stops[5].label, stops[6].id, stops[7].id, stops[8].label], ['root', 'find-open', 'copy-file', '下载']);
  t.eq('non-topbar focus rings use a 2px offset', [stops[5].visible, stops[5].style, stops[5].offset], [true, 'solid', '2px']);
  t.eq('global search trigger is a reachable topbar stop; old search controls and find-open order stay intact', stops.some((stop) => stop.id === 'gs-trigger' && stop.label === '搜索') && stops.every((stop) => !['search-open', 'search-input'].includes(stop.id) && stop.label !== '全局搜索' && stop.label !== '搜索文件名和内容') && stops[6].id === 'find-open', true, JSON.stringify(stops));

  const aria = await page.evaluate(`({
    lang: document.documentElement.lang,
    nav: [document.getElementById('nav-toggle')?.getAttribute('aria-label'), document.getElementById('nav-toggle')?.getAttribute('aria-expanded')],
    appearance: [document.getElementById('appearance-toggle')?.getAttribute('aria-label'), document.getElementById('appearance-toggle')?.getAttribute('aria-expanded')],
    copy: [document.getElementById('copy-file')?.getAttribute('aria-label'), document.getElementById('copy-file')?.dataset.tip],
    find: document.getElementById('find-open')?.getAttribute('aria-label'),
    searchTrigger: [document.getElementById('gs-trigger')?.getAttribute('aria-label'), document.getElementById('gs-trigger')?.getAttribute('aria-haspopup'), document.getElementById('gs-trigger')?.getAttribute('aria-expanded')],
    exportPng: document.getElementById('export-png')?.getAttribute('aria-label'),
    live: [document.getElementById('appearance-status')?.getAttribute('role'), document.getElementById('appearance-status')?.getAttribute('aria-live'), document.getElementById('find-count')?.getAttribute('role'), document.getElementById('find-count')?.getAttribute('aria-live')],
    toc: [document.querySelector('#toc-island .toc-island-list')?.getAttribute('aria-label'), document.querySelectorAll('#toc-island .toc-link').length],
    absent: { searchOpen: document.getElementById('search-open') === null, searchInput: document.getElementById('search-input') === null, searchPop: document.getElementById('search-pop') === null },
  })`);
  t.eq('document language, icon labels and aria-expanded defaults are present', [aria.lang, aria.nav, aria.appearance[0].startsWith('外观：'), aria.appearance[1], aria.copy, aria.find, aria.exportPng], ['zh-CN', ['打开全站导航', 'false'], true, 'false', ['复制全文', '复制'], '在文件中搜索', '导出图片']);
  t.eq('theme status and find counter are polite live regions', aria.live, ['status', 'polite', 'status', 'polite']);
  t.eq('global search trigger exposes a labelled dialog trigger; old search controls expose no accessible markup', [aria.searchTrigger, ...Object.values(aria.absent)], [['搜索', 'dialog', 'false'], true, true, true]);
  t.eq('persistent TOC island is a labelled list of anchor links', [aria.toc[0], aria.toc[1] >= 2], ['本页目录', true]);

  // Enter activates the nav button and moves focus into the panel.
  await page.evaluate(`document.getElementById('nav-toggle').focus()`);
  await press(page, 'Enter');
  const navOpened = await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'false' && document.activeElement?.id === 'nav-close'`, 2000);
  const current = await page.evaluate(`document.querySelector('.nav-file.is-active')?.getAttribute('aria-current')`);
  t.eq('Enter opens navigation, focuses the close button and marks the current file', [navOpened, current], [true, 'page']);
  await press(page, 'Escape');
  t.eq('Escape returns focus to the navigation toggle', await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true' && document.activeElement?.id === 'nav-toggle'`, 2000), true);

  // Space activates the appearance button.
  await page.evaluate(`document.getElementById('appearance-toggle').focus()`);
  await press(page, ' ');
  t.eq('Space opens the appearance popover', await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false && document.getElementById('appearance-toggle')?.getAttribute('aria-expanded') === 'true'`, 2000), true);
  await click(page, '.appearance-opt[data-theme-opt="dark"]');
  t.eq('theme status live region announces the selected mode', await page.waitFor(`document.getElementById('appearance-status')?.textContent === '主题：深色' && document.getElementById('appearance-status')?.getAttribute('aria-live') === 'polite'`, 2000), true);
  await press(page, 'Escape');
  t.eq('Escape closes the appearance popover and restores focus', await page.waitFor(`document.getElementById('appearance-pop')?.hidden === true && document.activeElement?.id === 'appearance-toggle'`, 2000), true);
  await click(page, '#appearance-toggle');
  await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 1500);
  await click(page, '.appearance-opt[data-theme-opt="light"]');
  await press(page, 'Escape');

  // "/" no longer opens a search popover or steals focus.
  await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))`);
  t.eq('plain slash no longer opens global search or steals focus',
    await page.evaluate(`!document.querySelector('[data-gs-overlay]') && !document.getElementById('search-pop') && !document.getElementById('search-open') && document.activeElement?.id !== 'gs-input'`), true);

  // Copy feedback updates label/aria and announces via the shared live region.
  await page.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.__copied = text; } } });`);
  const copyAt = Date.now();
  await click(page, '#copy-file');
  t.eq('copy feedback announces 已复制 in a polite status region', await page.waitFor(`document.getElementById('mirador-copy-status')?.textContent === '已复制' && document.getElementById('mirador-copy-status')?.getAttribute('role') === 'status' && document.getElementById('mirador-copy-status')?.getAttribute('aria-live') === 'polite'`, 3000), true);
  const copied = await page.evaluate(`({ state: document.getElementById('copy-file')?.dataset.copyState, label: document.getElementById('copy-file')?.getAttribute('aria-label'), text: document.getElementById('copy-file')?.textContent.trim(), icon: document.querySelector('#copy-file .icon')?.dataset.icon, tip: document.getElementById('copy-file')?.dataset.tip })`);
  t.eq('copy button flips to copied state with an accessible label, tip and check glyph', [copied.state, copied.label, copied.text, copied.icon, copied.tip], ['copied', '已复制', '已复制', 'check', '已复制']);
  const copyRestored = await page.waitFor(`(() => {
    const b = document.getElementById('copy-file');
    return b?.dataset.copyState === 'idle' && b?.getAttribute('aria-label') === '复制全文' && b?.dataset.tip === '复制'
      && b?.textContent.trim() === '复制' && b?.querySelector('.icon')?.dataset.icon === 'content_copy';
  })()`, 6000);
  const copyElapsed = Date.now() - copyAt;
  t.eq('copy feedback restores label, tip and glyph after the feedback window',
    [copyRestored, copyElapsed >= 2500], [true, true], `elapsed=${copyElapsed}`);

  // Find counter live region.
  await click(page, '#find-open');
  await page.waitFor(`document.getElementById('find-panel')?.hidden === false`, 1500);
  await page.evaluate(`(() => { const input = document.getElementById('find-input'); input.value = '第一节'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  t.eq('find counter reports matches in a polite live region', await page.waitFor(`document.getElementById('find-count')?.textContent !== '0/0'`, 3000), true);
  await click(page, '#find-panel .find-close');

  // Media dialog: aria-modal, media live regions, native cancel + focus restore.
  await click(page, '.markdown-body img');
  t.eq('media dialog opens as an aria-modal labelled dialog', await page.waitFor(`(() => { const d = document.querySelector('dialog.media-viewer'); return d?.open === true && d?.getAttribute('aria-modal') === 'true' && d?.getAttribute('aria-label')?.startsWith('预览 '); })()`, 3000), true);
  t.eq('media toolbar exposes polite live regions for scale and position', await page.evaluate(`document.querySelectorAll('dialog.media-viewer [aria-live="polite"]').length >= 1 && document.querySelector('dialog.media-viewer button[aria-label="关闭"]') !== null`), true);
  const mediaIcons = await page.evaluate(`(() => {
    const icon = document.querySelector('dialog.media-viewer [data-media="webfull"] .icon');
    return { glyph: icon?.dataset.icon || '', oldKey: Boolean(document.querySelector('dialog.media-viewer [data-icon="open-in-full"]')) };
  })()`);
  t.eq('media toolbar maps the old open-in-full icon key to the embedded open_in_full Symbols glyph',
    [mediaIcons.glyph, mediaIcons.oldKey], ['open_in_full', false], JSON.stringify(mediaIcons));
  await press(page, 'Escape');
  const mediaClosed = await page.waitFor(`document.querySelector('dialog.media-viewer')?.open !== true`, 2000);
  const mediaFocus = await page.evaluate(`Boolean(document.activeElement?.closest('.markdown-body'))`);
  t.eq('native dialog cancel closes the media viewer and restores focus into the document', [mediaClosed, mediaFocus], [true, true]);
}

async function reducedMotion(t, page, server) {
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await page.setViewport(1440, 900);
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`['appearance','toc'].every((name) => window.__miradorIslands?.mounted.includes(name)) && document.querySelector('.media-viewer-host') !== null`, 4000);
  const motion = await page.evaluate(`(() => {
    const card = getComputedStyle(document.querySelector('.content-card'));
    const btn = getComputedStyle(document.getElementById('appearance-toggle'));
    const toc = document.querySelector('.toc-island');
    return { matches: matchMedia('(prefers-reduced-motion: reduce)').matches, cardAnimation: card.animationName, cardTransition: card.transitionDuration, btnTransition: btn.transitionDuration, tocAnimation: toc ? getComputedStyle(toc).animationName : 'absent', scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior };
  })()`);
  t.eq('reduced motion zeroes transitions/animations and disables the TOC island fade', [motion.matches, motion.cardAnimation, parseFloat(motion.cardTransition), parseFloat(motion.btnTransition), motion.tocAnimation, motion.scrollBehavior], [true, 'none', 0, 0, 'none', 'auto']);
  await page.evaluate(`(() => { const r = document.getElementById('appearance-toggle').getBoundingClientRect(); document.getElementById('appearance-toggle').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: r.left + 4, clientY: r.top + 4 })); })()`);
  t.eq('reduced motion does not insert the ripple element', await page.evaluate(`document.querySelector('.md-ripple') === null`), true);

  // Loading overlay keeps its static scene frame without animations.
  await inject(page, '<a id="probe-motion" href="/sub/child.md" data-loading-scene="preview">motion</a>');
  await installLoadingRecorder(page);
  await setNetworkLatency(page, 900);
  await page.evaluate(`document.getElementById('probe-motion').click()`);
  t.eq('reduced-motion navigation lands', await page.waitFor(`location.pathname === '/sub/child.md' && document.readyState === 'complete'`, 9000), true);
  await setNetworkLatency(page, 0);
  const log = await readLoadingEvents(page);
  const show = log.events.find((event) => event.type === 'show') || null;
  const settled = (show && show.settled) || show;
  t.eq('reduced motion still reveals the loading card as a static preview frame', Boolean(settled && settled.scene === 'preview' && settled.overlayAnimation === 'none' && settled.cardAnimation === 'none' && settled.sceneAnimations.length === 0 && settled.sceneVisible >= 10 && settled.overlayOpacity === '1'), true);

  // Media closes immediately without the closing animation.
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`document.documentElement.dataset.appReady === '1' && document.querySelector('.media-viewer-host') !== null && document.querySelector('.markdown-body img') !== null`, 5000);
  // The global viewer attaches its click listeners in a Preact effect; give
  // the effect flush a beat before clicking (timers still tick in headless
  // while rAF can be throttled).
  await page.evaluate(`new Promise((resolve) => setTimeout(() => resolve(true), 150))`);
  await click(page, '.markdown-body img');
  const mediaOpen = await page.waitFor(`document.querySelector('dialog.media-viewer')?.open === true`, 3000);
  t.eq('reduced motion still opens the media viewer from an image click', mediaOpen, true);
  // Measure the in-page gap between the Escape keydown and dialog.close() so a
  // loaded machine's CDP round-trip latency cannot look like a closing animation.
  await page.evaluate(`(() => {
    window.__mediaClose = { start: 0, end: 0 };
    window.addEventListener('keydown', () => { if (!window.__mediaClose.start) window.__mediaClose.start = performance.now(); }, { capture: true });
    const dialog = document.querySelector('dialog.media-viewer');
    const observer = new MutationObserver(() => {
      if (!dialog.open && !window.__mediaClose.end) {
        window.__mediaClose.end = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(dialog, { attributes: true, attributeFilter: ['open', 'class'] });
  })()`);
  await press(page, 'Escape');
  const closed = await page.waitFor(`document.querySelector('dialog.media-viewer')?.open !== true`, 1500);
  const closeTiming = await page.evaluate(`({ elapsed: window.__mediaClose.end - window.__mediaClose.start, open: document.querySelector('dialog.media-viewer')?.open === true })`);
  t.eq('reduced motion closes the media viewer immediately', [closed, closeTiming.open, closeTiming.elapsed >= 0 && closeTiming.elapsed < 80], [true, false, true]);
  await page.send('Emulation.setEmulatedMedia', { features: [] });
}

async function printMedia(t, page, server) {
  await page.setViewport(688, 1000);
  await page.evaluate(`localStorage.setItem('mirador-theme', 'dark')`).catch(() => {});
  await page.goto(`${server.url}/jdbc-table.md`);
  // Wait for the real code island/code-bar before switching to print, then
  // open the find panel so both dynamic surfaces are present when printing.
  await page.mustWaitFor(`['toc', 'code'].every((name) => window.__miradorIslands?.mounted.includes(name)) && Boolean(document.querySelector('.code-bar'))`, 6000, 'print fixture code bar');
  await click(page, '#find-open');
  await page.mustWaitFor(`document.getElementById('find-panel')?.hidden === false`, 2000, 'find panel open before print');
  await page.send('Emulation.setEmulatedMedia', { media: 'print' });
  await page.mustWaitFor(`getComputedStyle(document.getElementById('find-panel')).display === 'none'`, 2000, 'print media applied');
  const print = await page.evaluate(`(() => {
    const hidden = (selector) => { const el = document.querySelector(selector); return !el || getComputedStyle(el).display === 'none'; };
    const table = document.querySelector('.markdown-body table');
    const scroll = table?.closest('.table-scroll');
    const wrap = table?.closest('.markdown-body');
    const wr = wrap.getBoundingClientRect();
    const tr = table.getBoundingClientRect();
    const cells = Array.from(table.querySelectorAll('th, td'));
    const ths = Array.from(table.querySelectorAll('thead th'));
    const firstRow = Array.from(table.querySelectorAll('tbody tr:first-child td'));
    return {
      hidden: { topbar: hidden('.topbar'), crumbs: hidden('.gap-crumb'), nav: hidden('.nav-panel'), toc: hidden('.toc-island') && hidden('.toc-rail') && hidden('.toc-inline'), islandHead: hidden('.island-head'), totop: hidden('.totop'), scrollbar: hidden('.card-scrollbar'), media: hidden('.media-viewer'), find: hidden('#find-panel'), codeBar: hidden('.code-bar') },
      theme: document.documentElement.dataset.theme, colorScheme: getComputedStyle(document.documentElement).colorScheme,
      bodyBg: getComputedStyle(document.body).backgroundColor, cardBg: getComputedStyle(document.querySelector('.content-card')).backgroundColor,
      cardShadow: getComputedStyle(document.querySelector('.content-card')).boxShadow,
      tableLayout: getComputedStyle(table).tableLayout, overflowX: getComputedStyle(scroll).overflowX,
      thWrap: getComputedStyle(ths[0]).whiteSpace, tdWrap: getComputedStyle(cells[0]).overflowWrap, tdBreak: getComputedStyle(cells[0]).wordBreak, tdMinWidth: getComputedStyle(cells[0]).minWidth,
      fits: tr.left >= wr.left - 1 && tr.right <= wr.right + 1 && cells.every((cell) => cell.scrollWidth <= cell.clientWidth + 1 && cell.getBoundingClientRect().right <= wr.right + 1),
      docOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
      urlWrapped: firstRow[4].getBoundingClientRect().height > 60,
      bodyOverflow: getComputedStyle(document.body).overflowY,
    };
  })()`);
  t.eq('print hides topbar, breadcrumbs, navigation, TOC, island head, totop, scrollbar, media, open find panel and code bar', Object.values(print.hidden), [true, true, true, true, true, true, true, true, true, true]);
  t.eq('print forces light colors even when the screen theme is dark', [print.theme, print.colorScheme, print.bodyBg, print.cardBg], ['dark', 'light', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)']);
  t.eq('print removes the content-card elevation shadow', print.cardShadow, 'none');
  t.eq('print keeps a wide table fixed-layout without clipping cells', [print.tableLayout, print.overflowX, print.fits, print.docOverflow, print.urlWrapped], ['fixed', 'visible', true, true, true]);
  t.eq('print lets headers and cells wrap long URLs anywhere', [print.thWrap, print.tdWrap, print.tdBreak], ['normal', 'anywhere', 'break-word']);
  const pdf = await page.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
  const pdfBytes = Buffer.from(pdf.data, 'base64');
  t.eq('document print produces a PDF', pdfBytes.subarray(0, 5).toString() === '%PDF-' && pdfBytes.length > 5000, true);

  // Non-document page print hides the shell chrome but keeps the listing.
  await page.goto(`${server.url}/`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('dirrows')`, 3000);
  await page.mustWaitFor(`Array.from(document.querySelectorAll('.dir-row')).some((row) => row.getBoundingClientRect().height > 0)`, 3000, 'directory rows visible');
  const dirPrint = await page.evaluate(`(() => { const hidden = (selector) => { const el = document.querySelector(selector); return !el || getComputedStyle(el).display === 'none'; }; return { topbar: hidden('.topbar'), nav: hidden('.nav-panel'), islandHead: hidden('.island-head'), totop: hidden('.totop'), scrollbar: hidden('.card-scrollbar'), rows: document.querySelectorAll('.dir-row:not([hidden])').length, visibleRows: Array.from(document.querySelectorAll('.dir-row')).filter((row) => row.getBoundingClientRect().height > 0).length, bg: getComputedStyle(document.body).backgroundColor }; })()`);
  t.eq('directory print hides shell chrome and keeps visible rows on white', [dirPrint.topbar, dirPrint.nav, dirPrint.islandHead, dirPrint.totop, dirPrint.scrollbar, dirPrint.visibleRows >= 1, dirPrint.bg], [true, true, true, true, true, true, 'rgb(255, 255, 255)']);
  const dirPdf = await page.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
  t.eq('directory print produces a PDF', Buffer.from(dirPdf.data, 'base64').subarray(0, 5).toString() === '%PDF-', true);
  await page.send('Emulation.setEmulatedMedia', { media: '' });
  await page.setViewport(1440, 900);
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 3000);
  const printed = await page.evaluate(`(() => { let called = 0; const original = window.print; window.print = () => { called += 1; }; document.getElementById('export-pdf')?.click(); window.print = original; return called; })()`);
  t.eq('导出 PDF button calls window.print()', printed, 1);
  await page.evaluate(`localStorage.setItem('mirador-theme', 'system')`);
}

async function exportConfirmModal(t, page, server) {
  await page.setViewport(1440, 900);
  await page.goto(`${server.url}/export-confirm.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 3000);
  await page.evaluate(`HTMLAnchorElement.prototype.click = function () { window.__lastSyntheticAnchor = this.href; };`);
  await click(page, '#export-html');
  t.eq('export HTML opens a labelled menu and focuses the single-file choice', await page.waitFor(`document.getElementById('export-menu')?.hidden === false && document.activeElement?.id === 'export-single'`, 2500), true);
  await click(page, '#export-single');
  const opened = await page.waitFor(`document.querySelector('.export-confirm[role="dialog"]') !== null`, 6000);
  const dialog = await page.evaluate(`(() => {
    const d = document.querySelector('.export-confirm');
    return { title: d.querySelector('#export-confirm-title')?.textContent, subtitle: d.querySelector('#export-confirm-subtitle')?.textContent, message: d.querySelector('#export-confirm-message')?.textContent, group: d.querySelector('.export-confirm-group-title')?.textContent, modal: d.getAttribute('aria-modal'), labelledby: d.getAttribute('aria-labelledby'), describedby: d.getAttribute('aria-describedby'), focus: document.activeElement?.id, overlay: !!document.querySelector('.export-confirm-overlay') };
  })()`);
  t.eq('partial export confirm is a labelled aria-modal dialog with explanatory copy', [opened, dialog.title, dialog.modal, dialog.labelledby, dialog.describedby, dialog.overlay], [true, '部分内容未内嵌', 'true', 'export-confirm-title', 'export-confirm-subtitle export-confirm-message', true]);
  t.includes('partial export confirm names the missing link count', dialog.subtitle, '1 篇链接文档未内嵌');
  t.includes('partial export confirm lists the missing-document group', dialog.group, '文档不存在或已移动（1）');
  t.eq('partial export confirm focuses the dialog container instead of a button', dialog.focus, 'export-confirm');

  // Tab is trapped inside the dialog and cycles through info → copy → cancel → continue.
  const trap = [];
  for (let i = 0; i < 5; i += 1) {
    await press(page, 'Tab');
    await sleep(45);
    trap.push(await page.evaluate(`document.activeElement?.id || document.activeElement?.className || document.activeElement?.tagName`));
  }
  t.eq('Tab trap cycles through every control inside the export confirm dialog', trap, ['export-confirm-info-0', 'export-confirm-copy', 'export-confirm-cancel', 'export-confirm-continue', 'export-confirm-info-0']);
  t.eq('Tab trap keeps focus inside the dialog', await page.evaluate(`Boolean(document.activeElement?.closest('.export-confirm'))`), true);

  // Help tip layer sits above the modal; clicking inside the dialog closes only the tip.
  await page.evaluate(`document.querySelector('.export-confirm-info').focus()`);
  await page.waitFor(`document.querySelector('.help-tip') !== null`, 1500);
  const tip = await page.evaluate(`({ role: document.querySelector('.help-tip')?.getAttribute('role'), text: document.querySelector('.help-tip')?.textContent || '', described: document.querySelector('.export-confirm-info')?.getAttribute('aria-describedby') === document.querySelector('.help-tip')?.id, open: document.querySelector('.export-confirm-info')?.classList.contains('is-open') })`);
  t.eq('export help tip is an accessible tooltip wired via aria-describedby', [tip.role, tip.open, tip.described, tip.text.includes('原因：') && tip.text.includes('建议：')], ['tooltip', true, true, true]);
  const point = await page.evaluate(`(() => { const r = document.querySelector('.export-confirm-title').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  await mouseClick(page, point.x, point.y);
  const tipClosedByClick = await page.waitFor(`document.querySelector('.export-confirm-info')?.classList.contains('is-open') !== true`, 1500);
  t.eq('click inside the modal closes the tip layer but keeps the modal open', [tipClosedByClick, await page.evaluate(`document.querySelector('.export-confirm') !== null`)], [true, true]);
  await page.evaluate(`document.querySelector('.export-confirm-info').focus()`);
  await page.waitFor(`document.querySelector('.export-confirm-info')?.classList.contains('is-open') === true`, 1500);
  await press(page, 'Escape');
  const tipClosedByEscape = await page.waitFor(`document.querySelector('.export-confirm-info')?.classList.contains('is-open') !== true && document.querySelector('.export-confirm') !== null`, 1500);
  t.eq('first Escape closes only the help tip above the modal', tipClosedByEscape, true);
  await press(page, 'Escape');
  const closed = await page.waitFor(`document.querySelector('.export-confirm') === null`, 2000);
  const focusBack = await page.waitFor(`document.activeElement?.id === 'export-html'`, 1500);
  t.eq('second Escape closes the modal and restores focus to the export button', [closed, focusBack], [true, true]);
}

export async function run(t, ctx) {
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    await withPage(ctx.browser, async (page) => {
      await keyboardAndAria(t, page, server);
      await reducedMotion(t, page, server);
      await printMedia(t, page, server);
      await exportConfirmModal(t, page, server);
    });
  });
}
