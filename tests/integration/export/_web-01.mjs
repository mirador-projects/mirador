// EXP-01: export entry points, menu, more-panel hand-off and permission combos.
import { withServer } from '../../support/harness.mjs';
import {
  click,
  press,
  mouseClick,
  installDownloadCapture,
  waitForDownload,
  downloadMeta,
  openExportMenu,
  startSingleExport,
  waitUntil,
  sleep,
} from './_web-helpers.mjs';

async function mountExport(page, url) {
  await page.goto(url);
  const mounted = await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 5000);
  if (!mounted) throw new Error(`export island did not mount on ${url}`);
}

async function menuAndFocus(t, page, server) {
  await page.setViewport(1440, 900);
  await mountExport(page, `${server.url}/doc.md`);
  const actions = await page.evaluate(`Array.from(document.querySelectorAll('.island-actions .action')).map((el) => el.id || el.getAttribute('href'))`);
  t.eq('Markdown actions keep the server order up to the export buttons', actions, [
    'find-open',
    'copy-file',
    '/doc.md?download=1',
    '/doc.md?raw=1',
    'export-png',
    'export-pdf',
    'export-html',
  ]);
  t.eq('export buttons carry the expected labels', await page.evaluate(`['export-png','export-pdf','export-html'].map((id) => document.getElementById(id)?.textContent.trim())`), ['导出图片', '导出 PDF', '导出 HTML']);

  await click(page, '#export-html');
  const opened = await page.waitFor(`document.getElementById('export-menu')?.hidden === false && document.activeElement?.id === 'export-single'`, 2500);
  const menu = await page.evaluate(`(() => {
    const root = document.getElementById('export-menu');
    const button = document.getElementById('export-html');
    return {
      role: root?.getAttribute('role'),
      label: root?.getAttribute('aria-label'),
      items: Array.from(root?.querySelectorAll('[role="menuitem"]') || []).map((item) => ({ id: item.id, text: item.textContent.trim(), disabled: item.disabled, ariaDisabled: item.getAttribute('aria-disabled') })),
      haspopup: button?.getAttribute('aria-haspopup'),
      controls: button?.getAttribute('aria-controls'),
      expanded: button?.getAttribute('aria-expanded'),
    };
  })()`);
  t.eq('export menu opens as a labelled menu and focuses the first item', [opened, menu.role, menu.label, menu.items.map((item) => item.id), menu.haspopup, menu.controls, menu.expanded], [
    true,
    'menu',
    '导出 HTML',
    ['export-single', 'export-offline'],
    'menu',
    'export-menu',
    'true',
  ]);
  t.eq('menu items describe single-file HTML and the offline package', [menu.items[0].text.includes('单文件 HTML'), menu.items[1].text.includes('离线包')], [true, true]);
  t.eq('menu keeps the offline item enabled with no disabled branch or copy', [menu.items[1].disabled, menu.items[1].ariaDisabled, menu.items[1].text.includes('不可用')], [false, null, false]);

  await press(page, 'ArrowDown');
  t.eq('ArrowDown moves to the offline item', await page.waitFor(`document.activeElement?.id === 'export-offline'`, 1000), true);
  await press(page, 'ArrowDown');
  t.eq('ArrowDown wraps back to the first item', await page.waitFor(`document.activeElement?.id === 'export-single'`, 1000), true);
  await press(page, 'ArrowUp');
  t.eq('ArrowUp wraps to the last item', await page.waitFor(`document.activeElement?.id === 'export-offline'`, 1000), true);
  await press(page, 'Escape');
  t.eq('Escape closes the menu and returns focus to the export button', await page.waitFor(`document.getElementById('export-menu')?.hidden === true && document.activeElement?.id === 'export-html'`, 1500), true);
  t.eq('aria-expanded returns to false after Escape', await page.evaluate(`document.getElementById('export-html')?.getAttribute('aria-expanded')`), 'false');

  await openExportMenu(page);
  await mouseClick(page, 1400, 880);
  t.eq('outside click closes the menu', await page.waitFor(`document.getElementById('export-menu')?.hidden === true`, 1500), true);
  t.eq('outside click leaves focus outside the hidden menu', await page.evaluate(`Boolean(document.activeElement?.closest('#export-menu'))`), false);

  await openExportMenu(page);
  await page.setViewport(1200, 900);
  t.eq('window resize closes the menu', await page.waitFor(`document.getElementById('export-menu')?.hidden === true`, 1500), true);
  await page.evaluate(`(() => { window.__resizeSeen = false; window.addEventListener('resize', () => { window.__resizeSeen = true; }, { once: true }); return true; })()`);
  await page.setViewport(1440, 900);
  await page.waitFor(`window.__resizeSeen === true`, 2000);
  await openExportMenu(page);
  await page.evaluate(`document.querySelector('.content-card')?.dispatchEvent(new Event('scroll'))`);
  t.eq('scrolling the page closes the menu', await page.waitFor(`document.getElementById('export-menu')?.hidden === true`, 1500), true);
}

async function busyBlocksReopenAndRestores(t, page, server) {
  await page.setViewport(1440, 900);
  await mountExport(page, `${server.url}/doc.md`);
  await installDownloadCapture(page);

  let held = null;
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*__mirador=export*', requestStage: 'Request' }] });
  page.cdp.on('Fetch.requestPaused', (params) => {
    if (params.request.url.includes('/guide.md') && !held) {
      held = params.requestId;
      return;
    }
    page.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
  });

  await startSingleExport(page);
  const showing = await page.waitFor(`(() => { const overlay = document.querySelector('.loading-overlay'); const card = overlay?.querySelector('.loading-card'); const rect = card?.getBoundingClientRect(); return Boolean(overlay && !overlay.dataset.dock && overlay.querySelector('.loading-stage')?.dataset.scene === 'export' && overlay.querySelector('.loading-cancel')?.textContent === '取消' && rect && Math.abs(rect.left + rect.width / 2 - innerWidth / 2) <= 2 && Math.abs(rect.top + rect.height / 2 - innerHeight / 2) <= 2); })()`, 5000);
  t.eq('busy export shows a centered cancellable overlay', showing, true);
  t.eq('export overlay opens without focusing the cancel button', await page.evaluate(`document.activeElement?.classList.contains('loading-cancel') !== true`), true);
  t.eq('linked-document fetch is held while busy', await waitUntil(() => held !== null, 3000), true);
  t.eq('all export buttons are disabled while busy', await page.evaluate(`['export-png','export-pdf','export-html'].every((id) => document.getElementById(id).disabled === true)`), true);
  t.eq('busy export keeps the export menu closed', await page.evaluate(`document.getElementById('export-menu')?.hidden === true`), true);
  await page.evaluate(`document.getElementById('export-html').click()`);
  await sleep(80);
  t.eq('clicking the disabled export button cannot reopen the menu', await page.evaluate(`document.getElementById('export-menu')?.hidden === true`), true);

  await page.send('Fetch.continueRequest', { requestId: held });
  await page.send('Fetch.disable');
  held = null;
  await waitForDownload(page, 1, 12000);
  const meta = await downloadMeta(page, 0);
  t.eq('export completes with a single HTML blob', [meta.name, meta.type.includes('text/html'), meta.size > 1000], ['doc.html', true, true]);
  t.eq('completion removes the export overlay', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000), true);
  t.eq('the HTML button shows its done lock after export', await page.evaluate(`document.getElementById('export-html').classList.contains('is-done') && document.getElementById('export-html').disabled`), true);
  t.eq('the HTML button recovers after the done lock', await page.waitFor(`document.getElementById('export-html').disabled === false && !document.getElementById('export-html').classList.contains('is-done')`, 2000), true);
}

async function htmlExportCancelAndRetry(t, page, server) {
  await page.setViewport(1440, 900);
  await mountExport(page, `${server.url}/doc.md`);
  await installDownloadCapture(page);

  let held = null;
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*__mirador=export*', requestStage: 'Request' }] });
  page.cdp.on('Fetch.requestPaused', (params) => {
    if (params.request.url.includes('/guide.md') && !held) {
      held = params.requestId;
      return;
    }
    page.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
  });

  await startSingleExport(page);
  t.eq('linked-document wait shows the current path in the export overlay', await page.waitFor(`(() => { const overlay = document.querySelector('.loading-overlay'); const detail = overlay?.querySelector('.loading-detail')?.textContent || ''; return Boolean(overlay && !overlay.dataset.dock && detail.includes('收集链接文档') && detail.includes('/guide.md')); })()`, 5000), true);
  t.eq('linked-document fetch is held before cancel', await waitUntil(() => held !== null, 3000), true);
  await click(page, '.loading-cancel');
  t.eq('cancelling single-file HTML export removes the overlay and restores buttons without downloading', [
    await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000),
    await page.evaluate(`window.__downloads.length`),
    await page.evaluate(`document.querySelector('.export-confirm') === null`),
    await page.evaluate(`document.getElementById('mirador-toast') === null`),
    await page.evaluate(`['export-png','export-pdf','export-html'].every((id) => document.getElementById(id).disabled === false)`),
  ], [true, 0, true, true, true]);
  if (held) await page.send('Fetch.failRequest', { requestId: held, errorReason: 'Aborted' }).catch(() => {});
  await page.send('Fetch.disable');
  held = null;

  await startSingleExport(page);
  await waitForDownload(page, 1, 12000);
  t.eq('retrying after cancel completes the single-file export', [
    (await downloadMeta(page, 0)).name,
    await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000),
    await page.evaluate(`document.querySelector('.export-confirm') === null`),
  ], ['doc.html', true, true]);
  await page.waitFor(`document.getElementById('export-html').disabled === false && !document.getElementById('export-html').classList.contains('is-done')`, 3000);
}

async function morePanelExportButtons(t, page, server) {
  await page.setViewport(760, 900);
  await mountExport(page, `${server.url}/doc.md`);
  const collapsed = await page.waitFor(`document.querySelector('.island-head')?.classList.contains('is-collapsed')`, 2500);
  t.eq('narrow header folds actions into the more panel', collapsed, true);
  t.eq('export buttons move into the more panel', await page.evaluate(`['export-png','export-pdf','export-html'].every((id) => document.getElementById(id).parentElement.classList.contains('page-actions'))`), true);
  await installDownloadCapture(page);

  await click(page, '.island-more .more-btn');
  await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 2000);
  await click(page, '#export-png');
  await waitForDownload(page, 1, 12000);
  t.eq('PNG in the more panel keeps the panel open while exporting', await page.evaluate(`document.querySelector('.island-more .more-panel').hidden === false && document.querySelector('.island-more .more-btn').getAttribute('aria-expanded') === 'true'`), true);
  t.eq('PNG completes with doc.png', (await downloadMeta(page, 0)).name, 'doc.png');
  t.eq('PNG button recovers while the more panel stays open', await page.waitFor(`document.getElementById('export-png').disabled === false && document.querySelector('.island-more .more-panel').hidden === false`, 2500), true);

  await page.evaluate(`window.__printCalls = 0; window.print = () => { window.__printCalls += 1; };`);
  await click(page, '#export-pdf');
  t.eq('PDF in the more panel closes the panel and calls window.print()', await page.waitFor(`document.querySelector('.island-more .more-panel').hidden === true && document.querySelector('.island-more .more-btn').getAttribute('aria-expanded') === 'false' && window.__printCalls === 1`, 2000), true);

  await click(page, '.island-more .more-btn');
  await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 2000);
  const delayed = await page.evaluate(`(async () => {
    const link = document.querySelector('.island-more .more-panel a[href*="?download=1"]');
    link.addEventListener('click', (event) => event.preventDefault(), { once: true });
    const start = performance.now();
    link.click();
    const immediate = document.querySelector('.island-more .more-panel').hidden;
    const immediateDone = link.classList.contains('is-done');
    while (performance.now() - start < 2500) {
      if (document.querySelector('.island-more .more-panel').hidden) return { immediate, immediateDone, elapsed: performance.now() - start };
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return { immediate, immediateDone, elapsed: -1 };
  })()`);
  t.eq('download link in the more panel stays open briefly, flashes done, then closes after about 650ms', [delayed.immediate, delayed.immediateDone, delayed.elapsed >= 480 && delayed.elapsed <= 2500], [false, true, true]);

  // Export HTML inside the more panel is a child menu: the parent stays open and
  // its trigger remains visible while the submenu is open.
  await click(page, '.island-more .more-btn');
  await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 2000);
  await click(page, '#export-html');
  t.eq('export menu opens from the more panel while the panel stays open', await page.waitFor(`document.getElementById('export-menu')?.hidden === false`, 2000), true);
  const menuPos = await page.evaluate(`(() => { const menu = document.getElementById('export-menu'); const button = document.getElementById('export-html'); const r = button.getBoundingClientRect(); const m = menu.getBoundingClientRect(); return { left: m.left, top: m.top, right: m.right, bottom: m.bottom, vw: innerWidth, vh: innerHeight, panelHidden: document.querySelector('.island-more .more-panel').hidden, buttonWidth: Math.round(r.width), active: document.activeElement?.id, expanded: document.getElementById('export-html').getAttribute('aria-expanded') }; })()`);
  t.eq('export submenu stays inside the visible more panel and focuses its first item', [menuPos.panelHidden, menuPos.buttonWidth > 0, menuPos.active, menuPos.expanded, menuPos.left >= 7 && menuPos.top >= 7 && menuPos.right <= menuPos.vw - 7 && menuPos.bottom <= menuPos.vh - 7, menuPos.right > menuPos.left && menuPos.bottom > menuPos.top], [false, true, 'export-single', 'true', true, true]);
  await press(page, 'Escape');
  t.eq('Esc closes only the export submenu and returns focus to the visible export trigger', await page.waitFor(`document.getElementById('export-menu')?.hidden === true && document.querySelector('.island-more .more-panel').hidden === false && document.activeElement?.id === 'export-html'`, 1500), true);
  await press(page, 'Escape');
  t.eq('a second Esc closes the more panel', await page.waitFor(`document.querySelector('.island-more .more-panel').hidden === true`, 1500), true);

  // Choosing an export command closes the child submenu and its parent panel.
  await click(page, '.island-more .more-btn');
  await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 2000);
  await click(page, '#export-html');
  await page.waitFor(`document.getElementById('export-menu')?.hidden === false`, 2000);
  await click(page, '#export-single');
  t.eq('choosing single-file export closes the export submenu and the more panel together', await page.evaluate(`document.getElementById('export-menu').hidden && document.querySelector('.island-more .more-panel').hidden`), true);
  const confirm = await page.waitFor(`document.getElementById('export-confirm-continue') !== null`, 1500);
  if (confirm) await click(page, '#export-confirm-continue');
  await waitForDownload(page, 2, 15000);
  t.eq('single-file export from the more panel completes with doc.html', (await downloadMeta(page, 1)).name, 'doc.html');
  await page.waitFor(`document.querySelector('.loading-overlay') === null`, 4000);

  // Outside click dismisses the submenu and its parent together.
  await click(page, '.island-more .more-btn');
  await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 2000);
  await click(page, '#export-html');
  await page.waitFor(`document.getElementById('export-menu')?.hidden === false`, 2000);
  await mouseClick(page, 400, 700);
  t.eq('outside click closes the export submenu and its parent more panel', await page.waitFor(`document.getElementById('export-menu')?.hidden === true && document.querySelector('.island-more .more-panel').hidden === true`, 1500), true);
  await page.setViewport(1440, 900);
}

async function nonMarkdownPages(t, ctx, server) {
  await ctx.withPage(async (page) => {
    for (const uri of ['/', '/sub/', '/page.html', '/plain.txt', '/doc.md?raw=1']) {
      await page.goto(`${server.url}${uri}`);
      const state = await page.evaluate(`({ actions: document.querySelectorAll('.export-action').length, menu: Boolean(document.getElementById('export-menu')), text: document.body.textContent.trim().length })`);
      t.eq(`non-Markdown or source page ${uri} exposes no export controls`, [state.actions, state.menu], [0, false]);
      t.eq(`non-Markdown or source page ${uri} still has content`, state.text > 0, true);
    }
  });
}

export async function run(t, ctx) {
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    await ctx.withPage(async (page) => {
      await menuAndFocus(t, page, server);
      await busyBlocksReopenAndRestores(t, page, server);
      await htmlExportCancelAndRetry(t, page, server);
      await morePanelExportButtons(t, page, server);
    });
    await nonMarkdownPages(t, ctx, server);
  });
}
