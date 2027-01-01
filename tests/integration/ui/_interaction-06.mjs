// UI-06: navigation overlay, more/info menus, shared dismiss stack and focus.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer, withPage, sleep } from '../../support/harness.mjs';
import { click, mouseClick, press, inject } from './_interaction-common.mjs';

/** Contract test for the shared dismiss stack module (no DOM framework needed). */
async function layersContract(t) {
  const originalDocument = globalThis.document;
  const originalNode = globalThis.Node;
  const listeners = new Map();
  globalThis.document = {
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
  };
  globalThis.Node = class Node {};
  try {
  const { pushLayer, closeTopLayer, layerIdContaining, dismissLayerContaining } = await import('../../../web/src/ui/layers.ts');
  const node = () => new globalThis.Node();
  const keydown = (key) => {
    const event = { key, defaultPrevented: false, prevented: false, stopped: false, preventDefault() { this.prevented = true; this.defaultPrevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
    listeners.get('keydown')?.(event);
    return event;
  };
  const outside = (target) => listeners.get('click')?.({ target });

  const log = [];
  const aNode = node();
  const bNode = node();
  const offA = pushLayer({ id: 'a', contains: (target) => target === aNode, onDismiss: (reason) => log.push(`a:${reason}`) });
  const ev1 = keydown('Escape');
  t.eq('pushLayer single layer: Escape dismisses and consumes the event', [log.join(','), ev1.prevented, ev1.stopped], ['a:escape', true, true]);
  t.eq('pushLayer removes its document listeners when the stack empties', [listeners.has('keydown'), listeners.has('click')], [false, false]);
  t.eq('returned unregister function is a function', typeof offA, 'function');
  offA();

  log.length = 0;
  pushLayer({ id: 'no-esc', dismissOnEscape: false, contains: () => false, onDismiss: (reason) => log.push(`no-esc:${reason}`) });
  const ev2 = keydown('Escape');
  t.eq('dismissOnEscape=false leaves the layer and the key untouched', [log.length, ev2.prevented], [0, false]);
  t.eq('closeTopLayer(escape) respects dismissOnEscape=false', closeTopLayer('escape'), false);
  t.eq('closeTopLayer(outside) still dismisses a non-Esc layer', [closeTopLayer('outside'), log.join(',')], [true, 'no-esc:outside']);

  log.length = 0;
  pushLayer({ id: 'one', onDismiss: (reason) => log.push(`one:${reason}`) });
  pushLayer({ id: 'two', onDismiss: (reason) => log.push(`two:${reason}`) });
  keydown('Escape');
  t.eq('multi-layer Escape closes only the top layer', log.join(','), 'two:escape');
  keydown('Escape');
  t.eq('second Escape closes the remaining layer', log.join(','), 'two:escape,one:escape');
  keydown('Escape');
  t.eq('Escape with an empty stack is a no-op', [log.length, listeners.has('keydown')], [2, false]);

  log.length = 0;
  const offA2 = pushLayer({ id: 'lower', contains: (target) => target === aNode, onDismiss: (reason) => log.push(`lower:${reason}`) });
  const offB2 = pushLayer({ id: 'upper', contains: (target) => target === bNode, onDismiss: (reason) => log.push(`upper:${reason}`) });
  outside(aNode);
  t.eq('outside click inside a lower layer first dismisses the upper layer', log.join(','), 'upper:outside');
  outside(node());
  t.eq('outside click dismisses remaining non-modal layers top-down', log.join(','), 'upper:outside,lower:outside');
  offA2(); offB2();

  log.length = 0;
  pushLayer({ id: 'under-modal', contains: () => false, onDismiss: (reason) => log.push(`under:${reason}`) });
  pushLayer({ id: 'modal', modal: true, contains: (target) => target === bNode, onDismiss: (reason) => log.push(`modal:${reason}`) });
  outside(bNode);
  t.eq('outside click inside the modal does not dismiss it', log.join(','), '');
  outside(node());
  t.eq('modal layer blocks an outside click from reaching layers below', log.join(','), 'modal:outside');
  t.eq('the layer under a dismissed modal is still registered', closeTopLayer('escape'), true);
  t.eq('dismissing the modal reveals the layer below', log.join(','), 'modal:outside,under:escape');

  log.length = 0;
  pushLayer({ id: 'dup', onDismiss: (reason) => log.push(`first:${reason}`) });
  pushLayer({ id: 'dup', onDismiss: (reason) => log.push(`second:${reason}`) });
  keydown('Escape');
  t.eq('duplicate layer id replaces the earlier registration', log.join(','), 'second:escape');
  keydown('Escape');
  t.eq('duplicate replacement leaves only one layer to dismiss', log.length, 1);

  log.length = 0;
  pushLayer({ id: 'pass-through', contains: () => false, dismissOnOutside: false, onDismiss: (reason) => log.push(`pass:${reason}`) });
  pushLayer({ id: 'below', contains: (target) => target === aNode, onDismiss: (reason) => log.push(`below:${reason}`) });
  outside(node());
  t.eq('dismissOnOutside=false keeps its layer but lets the click continue to lower layers', log.join(','), 'below:outside');
  t.eq('cleanup: the remaining pass-through layer is dismissible and detaches listeners',
    [closeTopLayer('escape'), listeners.has('keydown'), listeners.has('click')], [true, false, false]);

  // ---- parentId / cascade / lookup helpers / callback re-entrancy ----
  log.length = 0;
  const pNode = node();
  const cNode = node();
  const gNode = node();
  pushLayer({ id: 'parent', contains: (target) => target === pNode, onDismiss: (reason) => log.push(`parent:${reason}`) });
  pushLayer({ id: 'child', parentId: 'parent', contains: (target) => target === cNode, onDismiss: (reason) => log.push(`child:${reason}`) });
  pushLayer({ id: 'grandchild', parentId: 'child', contains: (target) => target === gNode, onDismiss: (reason) => log.push(`grandchild:${reason}`) });
  t.eq('layerIdContaining resolves the topmost matching layer',
    [layerIdContaining(gNode), layerIdContaining(cNode), layerIdContaining(pNode), layerIdContaining(node())],
    ['grandchild', 'child', 'parent', undefined]);
  keydown('Escape');
  t.eq('parentId: Escape closes only the top child layer', log.join(','), 'grandchild:escape');
  t.eq('dismissLayerContaining closes the matching layer with the requested reason',
    [dismissLayerContaining(cNode, 'parent'), log.join(',')], [true, 'grandchild:escape,child:parent']);
  keydown('Escape');
  t.eq('the remaining parent closes on the next Escape', log.join(','), 'grandchild:escape,child:parent,parent:escape');

  log.length = 0;
  const offParent = pushLayer({ id: 'p', contains: (target) => target === pNode, onDismiss: (reason) => log.push(`p:${reason}`) });
  pushLayer({ id: 'c', parentId: 'p', contains: (target) => target === cNode, onDismiss: (reason) => log.push(`c:${reason}`) });
  pushLayer({ id: 'g', parentId: 'c', contains: (target) => target === gNode, onDismiss: (reason) => log.push(`g:${reason}`) });
  offParent();
  t.eq('closing a parent unregisters its child chain first with reason parent', log.join(','), 'g:parent,c:parent');

  log.length = 0;
  pushLayer({
    id: 'solo',
    onDismiss: (reason) => {
      log.push(`solo:${reason}`);
      pushLayer({ id: 'after', onDismiss: (next) => log.push(`after:${next}`) });
    },
  });
  keydown('Escape');
  t.eq('a dismissal callback runs after removal and may push a new layer',
    [log.join(','), listeners.has('keydown'), listeners.has('click')], ['solo:escape', true, true]);
  keydown('Escape');
  t.eq('the layer pushed from a dismissal callback becomes the next top layer', log.join(','), 'solo:escape,after:escape');

  log.length = 0;
  pushLayer({ id: 'low', onDismiss: (reason) => log.push(`low:${reason}`) });
  pushLayer({
    id: 'top',
    onDismiss: (reason) => {
      log.push(`top:${reason}`);
      log.push(`nested:${closeTopLayer('escape')}`);
    },
  });
  keydown('Escape');
  t.eq('a dismissal callback runs after removal so a nested closeTopLayer reaches the lower layer',
    log.join(','), 'top:escape,low:escape,nested:true');
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
    if (originalNode === undefined) delete globalThis.Node;
    else globalThis.Node = originalNode;
  }
}

export async function run(t, ctx) {
  await layersContract(t);
  for (let i = 0; i < 40; i += 1) {
    await writeFile(join(ctx.fixtureRoot, `m${String(i).padStart(2, '0')}.md`), `# m${i}\n`);
  }
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    await withPage(ctx.browser, async (page) => {
      // ---- desktop navigation overlay -------------------------------------------------
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/doc.md`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('nav') && window.__miradorIslands?.mounted.includes('islandhead')`, 3000);
      const before = await page.evaluate(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const panel = document.getElementById('nav-panel'); return { card: { width: card.width, left: card.left, top: card.top }, display: getComputedStyle(panel).display, hidden: panel.getAttribute('aria-hidden'), expanded: document.getElementById('nav-toggle').getAttribute('aria-expanded'), navOpen: document.documentElement.dataset.navOpen ?? null }; })()`);
      t.eq('closed navigation is hidden and not marked open', [before.display, before.hidden, before.expanded, before.navOpen], ['none', 'true', 'false', null]);
      await click(page, '#nav-toggle');
      const opened = await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'false' && document.documentElement.dataset.navOpen === '1' && document.activeElement?.id === 'nav-close'`, 3000);
      t.eq('opening navigation focuses the close button and marks html[data-nav-open]', opened, true);
      await page.waitFor(`document.querySelector('.nav-file.is-active') !== null`, 3000);
      const openState = await page.evaluate(`(() => {
        const panel = document.getElementById('nav-panel');
        const rect = panel.getBoundingClientRect();
        const style = getComputedStyle(panel);
        const card = document.querySelector('.content-card').getBoundingClientRect();
        const active = panel.querySelector('.nav-file.is-active');
        return {
          width: Math.round(rect.width), left: Math.round(rect.left), top: Math.round(rect.top), height: Math.round(rect.height),
          position: style.position, display: style.display, maxHeight: style.maxHeight,
          card: { width: card.width, left: card.left, top: card.top },
          expanded: document.getElementById('nav-toggle').getAttribute('aria-expanded'),
          active: active?.textContent.trim(), current: active?.getAttribute('aria-current'), scene: active?.getAttribute('data-loading-scene'),
          closeLabel: document.getElementById('nav-close')?.getAttribute('aria-label'),
        };
      })()`);
      t.eq('desktop navigation is a 300px fixed island at 16/84', [openState.width, openState.left, openState.top, openState.position, openState.display], [300, 16, 84, 'fixed', 'flex']);
      t.eq('opening navigation does not squeeze the content card', [openState.card.width, openState.card.left, openState.card.top], [before.card.width, before.card.left, before.card.top]);
      t.eq('toggle reports aria-expanded and the active file is aria-current=page', [openState.expanded, openState.active, openState.current, openState.scene], ['true', 'doc.md', 'page', 'preview']);
      t.eq('navigation close button has an accessible label', openState.closeLabel, '关闭导航');
      await press(page, 'Escape');
      const closed = await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true' && document.documentElement.dataset.navOpen === '0' && document.activeElement?.id === 'nav-toggle'`, 2000);
      t.eq('Escape closes navigation and returns focus to the toggle', closed, true);

      await click(page, '#nav-toggle');
      await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'false'`, 2000);
      await mouseClick(page, 1000, 500);
      const outsideClosed = await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true'`, 2000);
      const outsideFocus = await page.evaluate(`document.activeElement?.id === 'nav-toggle'`);
      t.eq('outside click closes the navigation overlay', outsideClosed, true);
      t.eq('outside click returns focus to the navigation toggle (unified focus policy)', outsideFocus, true);

      await click(page, '#nav-toggle');
      await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'false'`, 2000);
      await click(page, '#nav-close');
      t.eq('close button closes navigation and returns focus to the toggle', await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true' && document.activeElement?.id === 'nav-toggle'`, 2000), true);

      // ---- mobile drawer + scrim ------------------------------------------------------
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/doc.md`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('nav')`, 3000);
      const mobileBefore = await page.evaluate(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); return { width: card.width, left: card.left }; })()`);
      await click(page, '#nav-toggle');
      await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'false'`, 2000);
      await page.waitFor(`getComputedStyle(document.getElementById('nav-scrim')).display === 'block'`, 1500);
      const mobile = await page.evaluate(`(() => {
        const panel = document.getElementById('nav-panel');
        const rect = panel.getBoundingClientRect();
        const scrim = document.getElementById('nav-scrim');
        const card = document.querySelector('.content-card').getBoundingClientRect();
        return { width: Math.round(rect.width), left: Math.round(rect.left), top: Math.round(rect.top), height: Math.round(rect.height), scrim: getComputedStyle(scrim).display, scrimBg: getComputedStyle(scrim).backgroundColor, z: Number(getComputedStyle(panel).zIndex), scrimZ: Number(getComputedStyle(scrim).zIndex), card: { width: card.width, left: card.left } };
      })()`);
      t.eq('mobile navigation is a 292px left drawer with scrim above the page', [mobile.width, mobile.left, mobile.top, mobile.height, mobile.scrim, mobile.scrimBg], [292, 0, 0, 844, 'block', 'rgba(0, 0, 0, 0.32)']);
      t.eq('mobile drawer stacks above the scrim without squeezing the content', [mobile.z > mobile.scrimZ, mobile.card.width, mobile.card.left], [true, mobileBefore.width, mobileBefore.left]);
      await mouseClick(page, 370, 800);
      t.eq('clicking the mobile scrim closes the drawer', await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true'`, 2000), true);

      // ---- active file is scrolled into view ------------------------------------------
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/m39.md`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('nav')`, 3000);
      await click(page, '#nav-toggle');
      await page.waitFor(`document.querySelector('.nav-file.is-active')?.textContent.trim() === 'm39.md'`, 3000);
      const scrolled = await page.waitFor(`(() => {
        const panel = document.getElementById('nav-panel');
        const active = panel.querySelector('.nav-file.is-active');
        if (!active || panel.scrollTop <= 0) return false;
        const pr = panel.getBoundingClientRect();
        const ar = active.getBoundingClientRect();
        return ar.top >= pr.top - 1 && ar.bottom <= pr.bottom + 1;
      })()`, 3000);
      t.eq('current file is scrolled into the visible navigation area', scrolled, true);
      await press(page, 'Escape');
      await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true'`, 1500);

      // ---- more / info menus on mobile ------------------------------------------------
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/doc.md`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('islandhead') && window.__miradorIslands?.mounted.includes('more')`, 3000);
      await page.waitFor(`document.querySelector('.island-head')?.classList.contains('is-collapsed')`, 2500);
      const head = await page.evaluate(`(() => {
        const el = document.querySelector('.island-head');
        const more = el.querySelector('.island-more');
        const info = el.querySelector('.island-meta-menu');
        return {
          collapsed: el.classList.contains('is-collapsed'), metaCollapsed: el.classList.contains('is-meta-collapsed'),
          inlineActions: el.querySelectorAll('.island-actions .action').length,
          panelActions: Array.from(more.querySelectorAll('.more-panel .action')).map((node) => node.textContent.trim()),
          moreDisplay: getComputedStyle(more).display, infoDisplay: getComputedStyle(info).display,
          moreLabel: more.querySelector('.more-btn')?.getAttribute('aria-label'), infoLabel: info.querySelector('.more-btn')?.getAttribute('aria-label'),
          metaPanel: Array.from(info.querySelectorAll('.meta-panel-body .island-meta-item')).map((node) => node.textContent.trim()),
          moreExpanded: more.querySelector('.more-btn')?.getAttribute('aria-expanded'), panelHidden: more.querySelector('.more-panel')?.hidden,
          moreMenuOpen: more.dataset.menuOpen, metaMenuOpen: info.dataset.menuOpen, metaBodyHidden: info.querySelector('.meta-panel-body')?.hidden,
        };
      })()`);
      t.eq('narrow island head pre-collapses actions and metadata into labeled menus', [head.collapsed, head.metaCollapsed, head.inlineActions, head.moreDisplay, head.infoDisplay, head.moreLabel, head.infoLabel], [true, true, 0, 'flex', 'flex', '更多', '文件信息']);
      t.eq('collapsed menu lists every action in order', head.panelActions, ['搜索', '复制', '下载', '源码', '导出图片', '导出 PDF', '导出 HTML']);
      t.eq('collapsed menus declare their closed state explicitly and keep the action body visible',
        [head.moreMenuOpen, head.metaMenuOpen, head.panelHidden, head.metaBodyHidden], ['false', 'false', true, false]);
      t.eq('info menu carries every metadata chip', [head.metaPanel.length, head.metaPanel[0], head.metaPanel.some((chip) => chip === 'UTF-8'), head.metaPanel.some((chip) => chip.endsWith(' 行'))], [5, 'Markdown', true, true]);

      await click(page, '.island-more .more-btn');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 1500);
      const moreOpen = await page.evaluate(`(() => {
        const panel = document.querySelector('.island-more .more-panel');
        const rect = panel.getBoundingClientRect();
        const actions = Array.from(panel.querySelectorAll('.action'));
        const visible = actions.filter((node) => {
          const box = node.getBoundingClientRect();
          return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility !== 'hidden';
        });
        return {
          expanded: document.querySelector('.island-more .more-btn').getAttribute('aria-expanded'),
          menuOpen: document.querySelector('.island-more').dataset.menuOpen,
          labels: actions.map((node) => node.textContent.trim()),
          inside: rect.left >= -0.5 && rect.right <= innerWidth + 0.5,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          slotHidden: panel.querySelector('.page-actions')?.hidden === true,
          visible: visible.length,
        };
      })()`);
      t.eq('more menu opens with aria-expanded and stays inside the viewport',
        [moreOpen.expanded, moreOpen.menuOpen, moreOpen.labels.length, moreOpen.inside, moreOpen.width > 0, moreOpen.height > 0, moreOpen.slotHidden, moreOpen.visible],
        ['true', 'true', 7, true, true, true, false, 7]);

      await click(page, '.island-meta-menu .more-btn');
      const exclusive = await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === true && document.querySelector('.island-meta-menu .meta-panel')?.hidden === false`, 1500);
      t.eq('opening the info menu dismisses the more menu (mutually exclusive)', exclusive, true);
      await page.evaluate(`document.querySelector('.island-meta-menu .more-btn').focus()`);
      await press(page, 'Escape');
      const infoClosed = await page.waitFor(`document.querySelector('.island-meta-menu .meta-panel')?.hidden === true && document.querySelector('.island-meta-menu .more-btn')?.getAttribute('aria-expanded') === 'false'`, 1500);
      const infoFocus = await page.evaluate(`document.activeElement?.matches('.island-meta-menu .more-btn') === true`);
      t.eq('Escape closes the info menu and keeps focus on its trigger', [infoClosed, infoFocus], [true, true]);
      const infoClosedState = await page.evaluate(`({ menuOpen: document.querySelector('.island-meta-menu')?.dataset.menuOpen, bodyHidden: document.querySelector('.island-meta-menu .meta-panel-body')?.hidden === true })`);
      t.eq('closed info menu keeps its explicit state and visible body slot', [infoClosedState.menuOpen, infoClosedState.bodyHidden], ['false', false]);

      // Escape while focus sits inside the panel: focus returns to the trigger.
      await click(page, '.island-more .more-btn');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 1500);
      await page.evaluate(`document.querySelector('.island-more .more-panel #find-open').focus()`);
      await press(page, 'Escape');
      const focusRestored = await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === true && document.activeElement?.matches('.island-more .more-btn') === true`, 1500);
      t.eq('Escape with focus inside the more panel closes it and restores focus to its trigger', focusRestored, true);

      await click(page, '.island-more .more-btn');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 1500);
      await click(page, '.island-more .more-panel #find-open');
      const normalAction = await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === true && document.getElementById('find-panel')?.hidden === false`, 1500);
      t.eq('a normal action inside the more menu runs and closes the menu', normalAction, true);
      await click(page, '#find-panel .find-close');

      // Download action keeps the menu open for 650ms before closing.
      await click(page, '.island-more .more-btn');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 1500);
      const downloadAt = Date.now();
      await click(page, '.island-more .more-panel a.action[href*="download=1"]');
      await sleep(300);
      const stillOpen = await page.evaluate(`document.querySelector('.island-more .more-panel')?.hidden === false`);
      const closedDelay = await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === true`, 2000);
      const elapsed = Date.now() - downloadAt;
      t.eq('download action delays closing the more menu by about 650ms', [stillOpen, closedDelay, elapsed >= 600 && elapsed <= 1800], [true, true, true]);

      // export-png keeps the menu open until the synthetic download anchor click
      // would otherwise count as an outside click; pause that anchor here.
      await page.evaluate(`window.__origAnchorClick = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { window.__lastSyntheticAnchor = this.href; };`);
      await click(page, '.island-more .more-btn');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 1500);
      await click(page, '.island-more .more-panel #export-png');
      // Snapshot the overlay, panel state and progress text together: under
      // load the overlay can exist for a frame before its message renders.
      let pngState = null;
      for (let attempt = 0; attempt < 100 && pngState === null; attempt += 1) {
        const current = await page.evaluate(`({ hidden: document.querySelector('.island-more .more-panel')?.hidden, message: document.querySelector('.loading-message')?.textContent || '', dock: document.querySelector('.loading-overlay')?.dataset.dock || '', overlay: document.querySelector('.loading-overlay') !== null })`);
        if (current.overlay && !current.dock && current.message.includes('正在导出')) pngState = current;
        else await sleep(20);
      }
      t.eq('export-png starts the centered export overlay without closing the more menu', [Boolean(pngState), pngState?.hidden, pngState?.dock, Boolean(pngState?.message.includes('正在导出'))], [true, false, '', true]);
      await page.waitFor(`document.querySelector('.loading-overlay') === null`, 8000);
      await press(page, 'Escape');
      t.eq('Escape closes the more menu left open by export-png', await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === true`, 2000), true);
      await page.evaluate(`HTMLAnchorElement.prototype.click = window.__origAnchorClick;`);
      // flashDone locks export buttons for 500ms after completion.
      await page.waitFor(`(() => { const btn = document.querySelector('.island-more #export-png'); return btn && !btn.disabled && !btn.classList.contains('is-done'); })()`, 2500);

      // Completing the export clicks a body-level download anchor; the shared
      // download helper stops propagation so the dismiss stack does not treat
      // it as an outside click and the menu stays open.
      await click(page, '.island-more .more-btn');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 1500);
      await click(page, '.island-more .more-panel #export-png');
      const stayedOpen = await page.waitFor(`(() => { const btn = document.querySelector('.island-more .more-panel #export-png'); return !!btn && btn.classList.contains('is-done') && document.querySelector('.island-more .more-panel')?.hidden === false; })()`, 8000);
      t.eq('synthetic download anchor no longer closes the more menu when export completes', stayedOpen, true);
      await press(page, 'Escape');
      t.eq('Escape closes the more menu after export completes and restores focus to its trigger', await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === true && document.activeElement?.matches('.island-more .more-btn') === true`, 2000), true);

      // Outside click and resize round-trip.
      await click(page, '.island-more .more-btn');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 1500);
      await mouseClick(page, 320, 500);
      t.eq('outside click closes the more menu', await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === true`, 1500), true);
      const outsideMenuFocus = await page.evaluate(`document.activeElement?.matches('.island-more .more-btn') === true`);
      const outsideMenuClosed = await page.evaluate(`({ menuOpen: document.querySelector('.island-more')?.dataset.menuOpen, aria: document.querySelector('.island-more .more-btn')?.getAttribute('aria-expanded'), bodyHidden: document.querySelector('.island-more .page-actions')?.hidden === true })`);
      t.eq('outside click leaves the menu explicitly closed with the body slot intact', [outsideMenuClosed.menuOpen, outsideMenuClosed.aria, outsideMenuClosed.bodyHidden], ['false', 'false', false]);
      t.eq('outside click returns focus to the more menu trigger', outsideMenuFocus, true);

      await click(page, '.island-more .more-btn');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 1500);
      await page.setViewport(1440, 900);
      const wide = await page.waitFor(`(() => { const head = document.querySelector('.island-head'); return !head.classList.contains('is-collapsed') && !head.classList.contains('is-meta-collapsed'); })()`, 2000);
      const wideState = await page.evaluate(`(() => { const head = document.querySelector('.island-head'); const more = head.querySelector('.island-more'); return { inline: head.querySelectorAll('.island-actions .action').length, panel: more.querySelectorAll('.more-panel .action').length, moreDisplay: getComputedStyle(more).display, moreWidth: Math.round(more.getBoundingClientRect().width), expanded: more.querySelector('.more-btn').getAttribute('aria-expanded'), metaInline: head.querySelectorAll('.island-meta .island-meta-item').length }; })()`);
      t.eq('resizing wide restores inline actions and metadata and hides the collapsed menu', [wide, wideState.inline, wideState.panel, wideState.moreDisplay, wideState.moreWidth, wideState.metaInline], [true, 7, 0, 'none', 0, 5]);
      await page.setViewport(390, 844);
      const narrow = await page.waitFor(`document.querySelector('.island-head')?.classList.contains('is-collapsed') && document.querySelector('.island-head')?.classList.contains('is-meta-collapsed')`, 2000);
      const narrowState = await page.evaluate(`(() => { const head = document.querySelector('.island-head'); const more = head.querySelector('.island-more'); const actions = more.querySelector('.page-actions'); return { inline: head.querySelectorAll('.island-actions .action').length, panel: more.querySelectorAll('.more-panel .action').length, metaPanel: head.querySelectorAll('.island-meta-menu .meta-panel-body .island-meta-item').length, actionsHidden: actions.hidden, panelHeight: Math.round(more.querySelector('.more-panel').getBoundingClientRect().height), expanded: more.querySelector('.more-btn').getAttribute('aria-expanded'), moreMenuOpen: more.dataset.menuOpen, metaMenuOpen: head.querySelector('.island-meta-menu').dataset.menuOpen }; })()`);
      t.eq('resizing narrow moves actions and metadata back into the collapsed menus', [narrow, narrowState.inline, narrowState.panel, narrowState.metaPanel], [true, 0, 7, 5]);
      t.eq('resizing narrow resets both menus to the explicit closed state', [narrowState.moreMenuOpen, narrowState.metaMenuOpen, narrowState.actionsHidden], ['false', 'false', false]);
      // Regression: narrow → wide → narrow used to leave `.page-actions[hidden]`
      // so reopening 更多 showed an empty body. Opening it after the round trip
      // must reveal all seven actions again.
      await click(page, '.island-more .more-btn');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 1500);
      const roundTripOpen = await page.evaluate(`(() => {
        const panel = document.querySelector('.island-more .more-panel');
        const slot = panel.querySelector('.page-actions');
        const actions = Array.from(panel.querySelectorAll('.action'));
        const visible = actions.filter((node) => {
          const box = node.getBoundingClientRect();
          return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility !== 'hidden';
        });
        return {
          slotHidden: slot?.hidden === true,
          panelHeight: Math.round(panel.getBoundingClientRect().height),
          visible: visible.length,
          menuOpen: document.querySelector('.island-more')?.dataset.menuOpen,
          expanded: document.querySelector('.island-more .more-btn')?.getAttribute('aria-expanded'),
        };
      })()`);
      t.eq('narrow→wide→narrow keeps the more menu action body visible when reopened',
        [narrowState.actionsHidden, roundTripOpen.slotHidden, roundTripOpen.panelHeight > 100, roundTripOpen.visible, roundTripOpen.expanded, roundTripOpen.menuOpen],
        [false, false, true, 7, 'true', 'true']);

      // ---- overlay stack through real overlays ---------------------------------------
      await page.setViewport(1200, 900);
      await page.goto(`${server.url}/doc.md`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('appearance') && window.__miradorIslands?.mounted.includes('toc')`, 3000);
      t.eq('removed search entry and layer are absent from the page',
        await page.evaluate(`!document.getElementById('search-open') && !document.getElementById('search-pop') && !document.getElementById('search-input')`), true);
      await click(page, '#appearance-toggle');
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 1500);
      await press(page, 'Escape');
      const appearanceEsc = await page.waitFor(`document.getElementById('appearance-pop')?.hidden === true && document.activeElement?.id === 'appearance-toggle'`, 1500);
      t.eq('appearance layer closes on Escape and restores focus to its toggle', appearanceEsc, true);

      await click(page, '.toc-rail-btn');
      await page.waitFor(`document.querySelector('.toc-pop') !== null`, 1500);
      const tocOpen = await page.evaluate(`(() => { const pop = document.querySelector('.toc-pop').getBoundingClientRect(); return { expanded: document.querySelector('.toc-rail-btn').getAttribute('aria-expanded'), inside: pop.left >= 0 && pop.right <= innerWidth + 0.5 && pop.top >= -0.5 && pop.bottom <= innerHeight + 0.5, links: document.querySelectorAll('.toc-pop .toc-link').length }; })()`);
      t.eq('TOC popover opens as its own layer inside the viewport', [tocOpen.expanded, tocOpen.inside, tocOpen.links >= 2], ['true', true, true]);
      await press(page, 'Escape');
      const tocClosed = await page.waitFor(`document.querySelector('.toc-pop') === null && document.activeElement?.classList.contains('toc-rail-btn')`, 1500);
      t.eq('Escape closes the TOC popover and restores focus to the rail button', [tocClosed, await page.evaluate(`document.querySelector('.toc-rail-btn')?.getAttribute('aria-expanded') === 'false'`)], [true, true]);
      await click(page, '.toc-rail-btn');
      await page.waitFor(`document.querySelector('.toc-pop') !== null`, 1500);
      await mouseClick(page, 600, 500);
      t.eq('outside click closes the TOC popover', await page.waitFor(`document.querySelector('.toc-pop') === null`, 1500), true);
    });
  });
}
