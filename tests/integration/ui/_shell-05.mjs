// UI-05: TOC three modes, scroll-spy and thin rail.
import { withServer } from '../../support/harness.mjs';
import {
  near, pressEscape, pressKey, realClick, setTouch, tapSelector, tocState,
  waitTocSettled, waitUntil,
} from './_shell-helpers.mjs';

const tocTargets = (page) => page.evaluate(`Array.from(document.querySelectorAll('#toc-island .toc-link')).map((a) => ({
  target: a.dataset.target, text: a.textContent.trim(), cls: a.className,
}))`);

async function cardScroll(page) {
  return page.evaluate(`(() => {
    const card = document.querySelector('.content-card');
    const head = document.querySelector('.island-head');
    return {
      cardTop: card.getBoundingClientRect().top,
      scrollTop: card.scrollTop,
      max: card.scrollHeight - card.clientHeight,
      headHeight: head ? head.getBoundingClientRect().height : 0,
    };
  })()`);
}

async function targetOffset(page, id) {
  return page.evaluate(`(() => {
    const card = document.querySelector('.content-card');
    const target = document.getElementById(${JSON.stringify(id)});
    return target ? target.getBoundingClientRect().top - card.getBoundingClientRect().top : null;
  })()`);
}

export async function runUi05(t, ctx) {
  const root = ctx.fixtureRoot;

  await withServer({ root, noSettings: true }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/doc.md`);
      t.eq('UI-05 TOC island mounts and sets body data-has-toc/split',
        await waitTocSettled(page)
        && await page.evaluate(`document.body.dataset.hasToc === '1' && document.body.dataset.split === '1'
          && document.getElementById('shell').classList.contains('has-toc')`), true);
      const links = await tocTargets(page);
      t.eq('UI-05 TOC collects h1–h6 in order with their level classes',
        links.map((link) => link.target).join('|') === 'ui-toc|section-a|sub-a|detail-a|note-a|tiny-a|section-b'
        && links.map((link) => link.cls.split(' ')[1]).join('|') === 'toc-h1|toc-h2|toc-h3|toc-h4|toc-h5|toc-h6|toc-h2', true, JSON.stringify(links));
      const geometry = await page.evaluate(`(() => {
        const box = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
        const card = box('.content-card');
        const island = box('#toc-island');
        const rail = box('.toc-rail');
        const topbar = box('.topbar');
        return {
          card, island, rail, topbar,
          listOverflow: getComputedStyle(document.querySelector('.toc-island-list')).overflowY,
          totop: getComputedStyle(document.querySelector('.totop')).display,
          tocTop: getComputedStyle(document.querySelector('.toc-top')).display,
          inline: getComputedStyle(document.querySelector('.toc-inline')).display,
          animationName: getComputedStyle(document.getElementById('toc-island')).animationName,
          animationDuration: getComputedStyle(document.getElementById('toc-island')).animationDuration,
          slotSummary: document.querySelector('#toc-slot summary')?.textContent,
          inlineLinks: document.querySelectorAll('.toc-inline .toc-link').length,
          active: document.querySelector('#toc-island .toc-link.active')?.dataset.target || null,
          railOwner: document.documentElement.dataset.railOwner,
        };
      })()`);
      t.eq('UI-05 ≥1280 persistent island aligns right with topbar and matches card height',
        near(geometry.island.right, geometry.topbar.right, 1) && near(geometry.island.left, geometry.card.right + 32, 2)
        && near(geometry.island.height, geometry.card.height - 4, 1) && near(geometry.island.top, geometry.card.top + 2, 1)
        && geometry.listOverflow === 'auto' && geometry.active === 'ui-toc', true, JSON.stringify(geometry));
      t.eq('UI-05 persistent island fades in over 240ms and owns back-to-top instead of the global button',
        geometry.animationName === 'toc-island-in' && geometry.animationDuration === '0.24s'
        && geometry.totop === 'none' && geometry.tocTop === 'flex' && geometry.inline === 'none', true, JSON.stringify(geometry));
      t.eq('UI-05 document pages are owned by the generic scroll rail', geometry.railOwner, 'scrollbar');
      t.eq('UI-05 inline TOC receives the same link portal and updates its summary count',
        geometry.inlineLinks === 7 && geometry.slotSummary === '本页目录（7）', true, JSON.stringify({ inlineLinks: geometry.inlineLinks, summary: geometry.slotSummary }));

      // Real click on an island link scrolls under the sticky head, keeps the
      // active target and writes the heading hash so the URL is deep-linkable.
      await realClick(page, '#toc-island .toc-link[data-target="section-b"]');
      await waitUntil(page, `document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'section-b'`, { timeout: 2500 });
      const clicked = await cardScroll(page);
      const clickedTop = await targetOffset(page, 'section-b');
      t.eq('UI-05 island click scrolls to the heading offset and writes the heading hash',
        clicked.scrollTop > 0 && near(clickedTop, clicked.headHeight + 20, 4)
        && await page.evaluate(`location.hash === '#section-b'`), true,
        JSON.stringify({ clicked, clickedTop, hash: await page.evaluate(`location.hash`) }));

      await page.evaluate(`document.querySelector('#toc-island .toc-link[data-target="section-a"]').focus()`);
      await pressKey(page, 'Enter', 'Enter');
      await waitUntil(page, `document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'section-a'`, { timeout: 2500 });
      const enterTop = await targetOffset(page, 'section-a');
      const afterEnter = await cardScroll(page);
      t.eq('UI-05 keyboard Enter on an island link navigates and updates the heading hash',
        near(enterTop, afterEnter.headHeight + 20, 4) && await page.evaluate(`location.hash === '#section-a'`), true,
        JSON.stringify({ enterTop, afterEnter }));

      // Back/forward traverse heading hashes and re-apply the sticky offset.
      await page.evaluate(`history.back()`);
      const backHash = await waitUntil(page, `location.hash === '#section-b' && document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'section-b'`, { timeout: 3000 });
      const backTop = await targetOffset(page, 'section-b');
      const backScroll = await cardScroll(page);
      t.eq('UI-05 history back returns to the previous heading hash at the sticky offset',
        backHash && near(backTop, backScroll.headHeight + 20, 4), true, JSON.stringify({ backTop, backScroll }));
      await page.evaluate(`history.forward()`);
      const forwardHash = await waitUntil(page, `location.hash === '#section-a' && document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'section-a'`, { timeout: 3000 });
      const forwardTop = await targetOffset(page, 'section-a');
      t.eq('UI-05 history forward returns to the next heading hash at the sticky offset',
        forwardHash && near(forwardTop, backScroll.headHeight + 20, 4), true, JSON.stringify({ forwardTop }));

      // Deep link on first load: the heading lands clear of the sticky head.
      await page.goto(`${server.url}/doc.md#section-b`);
      await waitTocSettled(page);
      const deepActive = await waitUntil(page, `document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'section-b'`, { timeout: 3000 });
      const deepTop = await targetOffset(page, 'section-b');
      const deepScroll = await cardScroll(page);
      t.eq('UI-05 deep link to a heading lands below the sticky island head',
        deepActive && near(deepTop, deepScroll.headHeight + 20, 4), true, JSON.stringify({ deepTop, deepScroll }));
      await page.goto(`${server.url}/doc.md`);
      await waitTocSettled(page);

      // ---------- long TOC: independent list scroll, spy, auto-visible, bottom ----------
      await page.goto(`${server.url}/long.md`);
      await waitTocSettled(page);
      const longList = await page.evaluate(`(() => {
        const list = document.querySelector('.toc-island-list');
        const card = document.querySelector('.content-card');
        list.scrollTop = 400;
        return { listScroll: list.scrollTop, cardScroll: card.scrollTop, scrollable: list.scrollHeight > list.clientHeight, links: document.querySelectorAll('#toc-island .toc-link').length };
      })()`);
      t.eq('UI-05 long TOC scrolls independently from the main island',
        longList.scrollable && longList.links === 60 && longList.listScroll === 400 && longList.cardScroll === 0, true, JSON.stringify(longList));

      await page.evaluate(`(() => {
        const card = document.querySelector('.content-card');
        const target = document.getElementById('long-section-30');
        card.scrollTop += target.getBoundingClientRect().top - card.getBoundingClientRect().top - 60;
      })()`);
      await waitUntil(page, `document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'long-section-30'`, { timeout: 3000 });
      await page.waitFor(`(() => {
        const list = document.querySelector('.toc-island-list').getBoundingClientRect();
        const link = document.querySelector('#toc-island .toc-link.active')?.getBoundingClientRect();
        return Boolean(link && link.top >= list.top - 0.5 && link.bottom <= list.bottom + 0.5);
      })()`, 2000);
      const spy = await page.evaluate(`(() => {
        const list = document.querySelector('.toc-island-list').getBoundingClientRect();
        const link = document.querySelector('#toc-island .toc-link.active').getBoundingClientRect();
        return {
          active: document.querySelector('#toc-island .toc-link.active')?.dataset.target,
          listScrollTop: document.querySelector('.toc-island-list').scrollTop,
          visible: link.top >= list.top - 0.5 && link.bottom <= list.bottom + 0.5,
        };
      })()`);
      t.eq('UI-05 scroll-spy follows the card and keeps the active long-TOC item auto-visible',
        spy.active === 'long-section-30' && spy.visible && spy.listScrollTop > 0, true, JSON.stringify(spy));

      // visibilitychange must re-run the spy from the current layout, not wait
      // for a scroll event (e.g. returning from a hidden tab after layout moved).
      const visibilityBefore = await page.evaluate(`document.querySelector('#toc-island .toc-link.active')?.dataset.target || ''`);
      const visibilitySetup = await page.evaluate(`(() => {
        const card = document.querySelector('.content-card');
        card.style.overflowAnchor = 'none';
        const body = document.querySelector('.markdown-body');
        const spacer = document.createElement('div');
        spacer.id = 'toc-visibility-spacer';
        spacer.style.height = '12000px';
        body.insertBefore(spacer, body.firstChild);
        document.dispatchEvent(new Event('visibilitychange'));
        return { hidden: document.hidden, active: document.querySelector('#toc-island .toc-link.active')?.dataset.target || '', scrollTop: card.scrollTop };
      })()`);
      const visibilityHiddenActive = await waitUntil(page, `document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'long-section-01'`, { timeout: 3000 });
      const visibilityHidden = await page.evaluate(`document.querySelector('#toc-island .toc-link.active')?.dataset.target || ''`);
      await page.evaluate(`(() => { document.getElementById('toc-visibility-spacer')?.remove(); const card = document.querySelector('.content-card'); card.style.overflowAnchor = ''; document.dispatchEvent(new Event('visibilitychange')); })()`);
      const visibilityVisibleActive = await waitUntil(page, `document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'long-section-30'`, { timeout: 3000 });
      const visibilityVisible = await page.evaluate(`document.querySelector('#toc-island .toc-link.active')?.dataset.target || ''`);
      t.eq('UI-05 visibilitychange recomputes the active heading from the current layout',
        [visibilitySetup.hidden, visibilityBefore, visibilityHiddenActive, visibilityHidden, visibilityVisibleActive, visibilityVisible],
        [false, 'long-section-30', true, 'long-section-01', true, 'long-section-30'],
        JSON.stringify({ visibilitySetup, visibilityHidden, visibilityVisible }));

      await page.evaluate(`(() => { const card = document.querySelector('.content-card'); card.scrollTop = card.scrollHeight - card.clientHeight; })()`);
      const bottomReached = await waitUntil(page, `document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'long-section-60'`, { timeout: 3000 });
      const bottomState = await page.evaluate(`(() => {
        const card = document.querySelector('.content-card');
        return {
          active: document.querySelector('#toc-island .toc-link.active')?.dataset.target || '',
          scrollTop: card.scrollTop,
          max: card.scrollHeight - card.clientHeight,
          hash: location.hash,
        };
      })()`);
      t.eq('UI-05 reaching the page bottom activates the last heading',
        [bottomReached, bottomState.active, Math.abs(bottomState.scrollTop - bottomState.max) <= 1, bottomState.hash],
        [true, 'long-section-60', true, ''], JSON.stringify(bottomState));

      // The spy's keep-active-visible effect scrolls the TOC list after React
      // commits the new active item. Wait for that effect to settle before
      // centering the next link; otherwise the list can move between
      // realClick's point lookup and the mouse press, and the click misses.
      await page.waitFor(`(() => {
        const list = document.querySelector('.toc-island-list').getBoundingClientRect();
        const link = document.querySelector('#toc-island .toc-link[data-target="long-section-60"]')?.getBoundingClientRect();
        return Boolean(link && link.top >= list.top - 0.5 && link.bottom <= list.bottom + 0.5);
      })()`, 2000);
      await page.evaluate(`(() => { const link = document.querySelector('#toc-island .toc-link[data-target="long-section-05"]'); link.scrollIntoView({ block: 'center' }); })()`);
      await page.waitFor(`(() => {
        const list = document.querySelector('.toc-island-list').getBoundingClientRect();
        const link = document.querySelector('#toc-island .toc-link[data-target="long-section-05"]')?.getBoundingClientRect();
        return Boolean(link && link.top >= list.top - 0.5 && link.bottom <= list.bottom + 0.5);
      })()`, 2000);
      await realClick(page, '#toc-island .toc-link[data-target="long-section-05"]');
      await waitUntil(page, `document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'long-section-05'`, { timeout: 2500 });
      const longClick = await cardScroll(page);
      const longClickTop = await targetOffset(page, 'long-section-05');
      const longClickOk = near(longClickTop, longClick.headHeight + 20, 4) && await page.evaluate(`location.hash === '#long-section-05'`);
      t('UI-05 clicking a long-TOC item lands at the same sticky offset and updates the hash',
        longClickOk,
        JSON.stringify({ longClick, longClickTop, hash: await page.evaluate(`location.hash`), active: await page.evaluate(`document.querySelector('#toc-island .toc-link.active')?.dataset.target || ''`) }));

      await realClick(page, '.toc-top');
      await waitUntil(page, `document.querySelector('.content-card').scrollTop === 0`, { timeout: 2000 });
      await waitUntil(page, `document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'long-section-01'`, { timeout: 2000 });
      t.eq('UI-05 back-to-top clears the heading hash', await page.evaluate(`location.hash`), '');
      t.eq('UI-05 island back-to-top button scrolls the card to top and reactivates the first heading',
        await page.evaluate(`document.querySelector('.content-card').scrollTop === 0 && document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'long-section-01'`), true);

      // Reduced motion disables the fade-in.
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await page.goto(`${server.url}/doc.md`);
      await waitTocSettled(page);
      t.eq('UI-05 reduced motion removes the TOC fade-in animation',
        await page.evaluate(`getComputedStyle(document.getElementById('toc-island')).animationName === 'none'`), true);
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });

      // ---------- special headings: existing id / generated id / duplicate suffix ----------
      await page.goto(`${server.url}/special.md`);
      await waitTocSettled(page);
      const special = await tocTargets(page);
      t.eq('UI-05 TOC keeps existing ids, generates toc-N for id-less raw headings, suffixes duplicates and avoids id conflicts',
        special.map((link) => link.target).join('|') === 'special|custom-id|toc-3-3|duplicate|duplicate-1|level-2|level-4|level-5|level-6'
        && special[2].text === 'Raw heading without id'
        && special[1].text === 'Existing ID'
        && special[3].text === 'Duplicate' && special[4].text === 'Duplicate', true, JSON.stringify(special));
      const conflictState = await page.evaluate(`({
        headingId: document.querySelector('.markdown-body h3')?.id || '',
        occupied: Boolean(document.getElementById('toc-3')) && Boolean(document.getElementById('toc-3-2')),
        conflicts: Array.from(document.querySelectorAll('[id="toc-3"], [id="toc-3-2"], [id="toc-3-3"]')).map((el) => [el.tagName, el.id]),
      })`);
      t.eq('UI-05 generated id skips every occupied toc-N candidate',
        [conflictState.headingId, conflictState.occupied, conflictState.conflicts],
        ['toc-3-3', true, [['SPAN', 'toc-3'], ['SPAN', 'toc-3-2'], ['H3', 'toc-3-3']]], JSON.stringify(conflictState));
      t.eq('UI-05 special document summary counts every collected heading',
        await page.evaluate(`document.querySelector('#toc-slot summary')?.textContent === '本页目录（9）'`), true);

      // ---------- no headings -> .no-toc ----------
      await page.goto(`${server.url}/no-toc.md`);
      await waitTocSettled(page);
      const noToc = await tocState(page);
      t.eq('UI-05 document without headings degrades to .no-toc and hides rail/slot',
        noToc.hasToc === null && noToc.shellNoToc && noToc.tocRailHidden === true && noToc.slotHidden === true
        && noToc.rail.display === 'none' && noToc.inline.display === 'none'
        && noToc.links === 0 && await page.evaluate(`!document.getElementById('toc-island')`), true, JSON.stringify(noToc));
      t.eq('UI-05 .no-toc page shows the global back-to-top again at 1440',
        noToc.totopDisplay === 'block', true, JSON.stringify({ totop: noToc.totopDisplay }));

      // ---------- inline TOC <1100 ----------
      await page.setViewport(1000, 850);
      await page.goto(`${server.url}/doc.md`);
      await waitTocSettled(page);
      const inline = await tocState(page);
      t.eq('UI-05 <1100 shows the inline TOC while hiding rail and island',
        inline.inline.display === 'block' && inline.rail.display === 'none' && (inline.island === null || inline.island.display === 'none')
        && inline.inlineLinks === 7, true, JSON.stringify(inline));
      await page.evaluate(`(() => { const details = document.querySelector('.toc-inline details'); details.open = true; details.scrollIntoView({ block: 'center' }); })()`);
      await realClick(page, '.toc-inline .toc-link[data-target="section-b"]');
      await waitUntil(page, `document.querySelector('.toc-inline .toc-link.active')?.dataset.target === 'section-b'`, { timeout: 2500 });
      const inlineClick = await cardScroll(page);
      const inlineTop = await targetOffset(page, 'section-b');
      t.eq('UI-05 inline TOC click scrolls the card, reuses the active state and updates the hash',
        inlineClick.scrollTop > 0 && near(inlineTop, inlineClick.headHeight + 20, 4)
        && await page.evaluate(`location.hash === '#section-b'`), true, JSON.stringify({ inlineClick, inlineTop }));

      // Crossing the 900px breakpoint re-runs onLayout/bindScroller; the spy
      // must keep following the content card after the breakpoint change.
      await page.setViewport(800, 850);
      await waitTocSettled(page);
      const afterBreakpoint = await page.evaluate(`({
        inline: getComputedStyle(document.querySelector('.toc-inline')).display,
        rail: getComputedStyle(document.querySelector('.toc-rail')).display,
      })`);
      await page.evaluate(`(() => {
        const card = document.querySelector('.content-card');
        const target = document.getElementById('section-b');
        card.scrollTop = Math.max(0, card.scrollTop + target.getBoundingClientRect().top - card.getBoundingClientRect().top - 80);
      })()`);
      const breakpointSpy = await waitUntil(page, `document.querySelector('.toc-inline .toc-link.active')?.dataset.target === 'section-b'`, { timeout: 3000 });
      const breakpointState = await page.evaluate(`(() => {
        const card = document.querySelector('.content-card');
        return {
          active: document.querySelector('.toc-inline .toc-link.active')?.dataset.target || '',
          scrollTop: card.scrollTop,
          inlineLinks: document.querySelectorAll('.toc-inline .toc-link').length,
        };
      })()`);
      t.eq('UI-05 crossing the 900px breakpoint keeps the TOC spy bound to the content card',
        [afterBreakpoint.inline, afterBreakpoint.rail, breakpointSpy, breakpointState.active, breakpointState.scrollTop > 0, breakpointState.inlineLinks],
        ['block', 'none', true, 'section-b', true, 7], JSON.stringify({ afterBreakpoint, breakpointState }));

      // ---------- thin rail 1100–1279 ----------
      await page.setViewport(1200, 800);
      await page.goto(`${server.url}/long.md`);
      await waitTocSettled(page);
      const rail = await page.evaluate(`(() => {
        const box = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, display: cs.display }; };
        const btn = document.querySelector('.toc-rail-btn');
        const tick = document.querySelector('.toc-tick[data-target="long-section-20"]');
        return {
          rail: box('.toc-rail'), island: box('#toc-island'), inline: box('.toc-inline'), btn: box('.toc-rail-btn'),
          ticks: box('.toc-ticks'), totop: box('.totop'),
          aria: { label: btn?.getAttribute('aria-label'), expanded: btn?.getAttribute('aria-expanded'), pressed: btn?.getAttribute('aria-pressed'), title: btn?.title },
          tickCount: document.querySelectorAll('.toc-tick').length,
          tickAria: { label: tick?.getAttribute('aria-label'), title: tick?.title, cls: tick?.className },
          active: document.querySelector('.toc-tick.is-active')?.dataset.target || null,
        };
      })()`);
      t.eq('UI-05 1100–1279 shows the 24px rail with accessible trigger/ticks and visible global back-to-top',
        near(rail.rail.width, 24, 0.5) && rail.rail.display === 'block' && rail.island.display === 'none' && rail.inline.display === 'none'
        && near(rail.btn.width, 24, 0.5) && near(rail.btn.height, 28, 0.5)
        && rail.aria.label === '本页目录' && rail.aria.expanded === 'false' && rail.aria.pressed === 'false' && rail.aria.title === '展开本页目录'
        && rail.tickCount === 60 && rail.tickAria.label === 'Long Section 20' && rail.tickAria.title === 'Long Section 20'
        && rail.tickAria.cls.includes('is-h2') && rail.active === 'long-section-01'
        && rail.totop.display !== 'none', true, JSON.stringify(rail));

      // Hover a tick -> single-line floating tip inside the viewport.
      const tick20 = await page.evaluate(`(() => { const r = document.querySelector('.toc-tick[data-target="long-section-20"]').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tick20.x, y: tick20.y, button: 'none' });
      await page.waitFor(`document.querySelector('.toc-tip')`, 2000);
      const tip = await page.evaluate(`(() => {
        const el = document.querySelector('.toc-tip');
        const r = el.getBoundingClientRect();
        const rail = document.querySelector('.toc-rail').getBoundingClientRect();
        return { text: el.textContent.trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom, railLeft: rail.left,
          inViewport: r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5,
          role: el.getAttribute('role') };
      })()`);
      t.eq('UI-05 hovering a rail tick shows a single heading tip inside the viewport',
        tip.text === 'Long Section 20' && tip.inViewport && tip.right <= tip.railLeft - 8 && tip.role === 'tooltip', true, JSON.stringify(tip));
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0, button: 'none' });
      t.eq('UI-05 moving off the tick hides the tip', await waitUntil(page, `!document.querySelector('.toc-tip')`, { timeout: 1500 }), true);

      // Keyboard focus on a tick also shows the tip.
      await page.evaluate(`document.querySelector('.toc-tick[data-target="long-section-15"]').focus()`);
      await page.waitFor(`document.querySelector('.toc-tip')`, 1500);
      t.eq('UI-05 focusing a tick with the keyboard shows its tip',
        await page.evaluate(`document.querySelector('.toc-tip')?.textContent.trim() === 'Long Section 15' && document.activeElement?.dataset.target === 'long-section-15'`), true);
      await page.evaluate(`document.activeElement.blur()`);
      await waitUntil(page, `!document.querySelector('.toc-tip')`, { timeout: 1500 });

      // Click a tick -> scroll, active, hash stays empty.
      await realClick(page, '.toc-tick[data-target="long-section-20"]');
      await waitUntil(page, `document.querySelector('.toc-tick.is-active')?.dataset.target === 'long-section-20'`, { timeout: 2500 });
      const tickScroll = await cardScroll(page);
      const tickTop = await targetOffset(page, 'long-section-20');
      t.eq('UI-05 clicking a rail tick scrolls to the heading offset and updates the hash',
        tickScroll.scrollTop > 0 && near(tickTop, tickScroll.headHeight + 20, 4)
        && await page.evaluate(`location.hash === '#long-section-20'`), true, JSON.stringify({ tickScroll, tickTop }));

      // Popover open, active visible, real link click, close/Esc/outside/focus.
      await realClick(page, '.toc-rail-btn');
      await page.waitFor(`document.querySelector('.toc-pop')`, 2000);
      await page.waitFor(`(() => {
        const el = document.querySelector('.toc-pop');
        const active = el?.querySelector('.toc-link.active')?.getBoundingClientRect();
        const box = el?.getBoundingClientRect();
        return Boolean(active && box && active.top >= box.top + 4 && active.bottom <= box.bottom - 4);
      })()`, 2000);
      const pop = await page.evaluate(`(() => {
        const el = document.querySelector('.toc-pop');
        const r = el.getBoundingClientRect();
        const btn = document.querySelector('.toc-rail-btn');
        const active = el.querySelector('.toc-link.active')?.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return {
          left: r.left, top: r.top, width: r.width, height: r.height,
          inViewport: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5,
          links: el.querySelectorAll('.toc-link').length,
          closeLabel: el.querySelector('.toc-close')?.getAttribute('aria-label'),
          expanded: btn.getAttribute('aria-expanded'), pressed: btn.getAttribute('aria-pressed'), title: btn.title,
          activeVisible: Boolean(active && active.top >= box.top + 4 && active.bottom <= box.bottom - 4),
          active: el.querySelector('.toc-link.active')?.dataset.target || null,
          scrollable: el.scrollHeight > el.clientHeight,
        };
      })()`);
      t('UI-05 rail popover opens inside the viewport with active item visible and updated trigger aria',
        pop.inViewport && pop.links === 60 && pop.closeLabel === '收起本页目录'
        && pop.expanded === 'true' && pop.pressed === 'true' && pop.title === '收起本页目录'
        && pop.active === 'long-section-20' && pop.activeVisible && pop.scrollable, JSON.stringify(pop));

      await page.evaluate(`(() => { const link = document.querySelector('.toc-pop .toc-link[data-target="long-section-12"]'); link.scrollIntoView({ block: 'center' }); })()`);
      await page.waitFor(`(() => {
        const link = document.querySelector('.toc-pop .toc-link[data-target="long-section-12"]'); const p = document.querySelector('.toc-pop').getBoundingClientRect();
        if (!link) return false;
        const r = link.getBoundingClientRect();
        return r.top >= p.top && r.bottom <= p.bottom && r.top >= 0 && r.bottom <= innerHeight;
      })()`, 1500);
      const popLink = await page.evaluate(`(() => { const link = document.querySelector('.toc-pop .toc-link[data-target="long-section-12"]'); const r = link.getBoundingClientRect(); const p = document.querySelector('.toc-pop').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), inPop: r.top >= p.top && r.bottom <= p.bottom, inViewport: r.top >= 0 && r.bottom <= innerHeight }; })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: popLink.x, y: popLink.y, button: 'none' });
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: popLink.x, y: popLink.y, button: 'left', buttons: 1, clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: popLink.x, y: popLink.y, button: 'left', buttons: 0, clickCount: 1 });
      await waitUntil(page, `document.querySelector('.toc-tick.is-active')?.dataset.target === 'long-section-12'`, { timeout: 2500 });
      const popScroll = await cardScroll(page);
      const popTop = await targetOffset(page, 'long-section-12');
      t.eq('UI-05 clicking a popover link scrolls, closes the popover and updates the hash',
        popLink.inPop && popLink.inViewport && !(await page.evaluate(`Boolean(document.querySelector('.toc-pop'))`))
        && near(popTop, popScroll.headHeight + 20, 4) && await page.evaluate(`location.hash === '#long-section-12'`), true,
        JSON.stringify({ popLink, popTop, popScroll }));

      await realClick(page, '.toc-rail-btn');
      await page.waitFor(`document.querySelector('.toc-pop')`, 2000);
      await realClick(page, '.toc-close');
      t.eq('UI-05 popover close button removes the panel and returns focus to the rail trigger',
        await page.waitFor(`!document.querySelector('.toc-pop') && document.activeElement?.classList.contains('toc-rail-btn') && document.querySelector('.toc-rail-btn').getAttribute('aria-expanded') === 'false'`, 2000), true);
      await realClick(page, '.toc-rail-btn');
      await page.waitFor(`document.querySelector('.toc-pop')`, 2000);
      await pressEscape(page);
      t.eq('UI-05 Escape closes the rail popover and restores focus',
        await page.waitFor(`!document.querySelector('.toc-pop') && document.activeElement?.classList.contains('toc-rail-btn')`, 2000), true);
      await realClick(page, '.toc-rail-btn');
      await page.waitFor(`document.querySelector('.toc-pop')`, 2000);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 600, y: 450, button: 'none' });
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 600, y: 450, button: 'left', buttons: 1, clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 600, y: 450, button: 'left', buttons: 0, clickCount: 1 });
      t.eq('UI-05 outside click dismisses the rail popover', await waitUntil(page, `!document.querySelector('.toc-pop')`, { timeout: 1500 }), true);

      await realClick(page, '.toc-rail-btn');
      await page.waitFor(`document.querySelector('.toc-pop')`, 2000);
      await page.setViewport(1000, 850);
      t.eq('UI-05 shrinking below 1100 closes the rail popover and swaps to inline TOC',
        await page.waitFor(`!document.querySelector('.toc-pop') && getComputedStyle(document.querySelector('.toc-inline')).display === 'block' && getComputedStyle(document.querySelector('.toc-rail')).display === 'none'`, 2000), true);
      await page.setViewport(1200, 800);
      await page.waitFor(`getComputedStyle(document.querySelector('.toc-rail')).display === 'block'`, 2000);
      t.eq('UI-05 returning to the rail range does not reopen the dismissed popover',
        await page.evaluate(`!document.querySelector('.toc-pop') && document.querySelector('.toc-rail-btn').getAttribute('aria-expanded') === 'false'`), true);

      // Scrolling the article keeps the active tick auto-visible in the tick strip.
      await page.evaluate(`(() => {
        const card = document.querySelector('.content-card');
        const target = document.getElementById('long-section-45');
        card.scrollTop += target.getBoundingClientRect().top - card.getBoundingClientRect().top - 60;
      })()`);
      await waitUntil(page, `document.querySelector('.toc-tick.is-active')?.dataset.target === 'long-section-45'`, { timeout: 3000 });
      await page.waitFor(`(() => {
        const ticks = document.querySelector('.toc-ticks').getBoundingClientRect();
        const tick = document.querySelector('.toc-tick.is-active')?.getBoundingClientRect();
        return Boolean(tick && tick.top >= ticks.top - 0.5 && tick.bottom <= ticks.bottom + 0.5);
      })()`, 2000);
      const tickVisible = await page.evaluate(`(() => {
        const ticks = document.querySelector('.toc-ticks');
        const box = ticks.getBoundingClientRect();
        const tick = document.querySelector('.toc-tick.is-active').getBoundingClientRect();
        return { active: document.querySelector('.toc-tick.is-active')?.dataset.target, visible: tick.top >= box.top - 0.5 && tick.bottom <= box.bottom + 0.5, scrollTop: ticks.scrollTop };
      })()`);
      t.eq('UI-05 long thin rail auto-scrolls the active tick into view',
        tickVisible.active === 'long-section-45' && tickVisible.visible && tickVisible.scrollTop > 0, true, JSON.stringify(tickVisible));

      // Long heading tip stays inside a 1200px viewport.
      await page.goto(`${server.url}/long-heading.md`);
      await waitTocSettled(page);
      await page.waitFor(`document.querySelector('.toc-tick')?.getBoundingClientRect().height > 0`, 2000);
      const longTick = await page.evaluate(`(() => { const r = document.querySelector('.toc-tick').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: longTick.x, y: longTick.y, button: 'none' });
      await page.waitFor(`document.querySelector('.toc-tip')`, 2000);
      const longTip = await page.evaluate(`(() => {
        const el = document.querySelector('.toc-tip'); const r = el.getBoundingClientRect(); const rail = document.querySelector('.toc-rail').getBoundingClientRect();
        return { text: el.textContent.trim(), width: r.width, left: r.left, right: r.right, railLeft: rail.left, inViewport: r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5 };
      })()`);
      t.eq('UI-05 long heading tip wraps within 260px and stays inside the viewport',
        longTip.text.startsWith('这是一个非常非常长的目录标题') && longTip.width <= 260.5
        && longTip.right <= longTip.railLeft - 8 && longTip.inViewport, true, JSON.stringify(longTip));
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0, button: 'none' });

      // ---------- short page: pendingSelect keeps the clicked target active ----------
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/short-toc.md`);
      await waitTocSettled(page);
      await realClick(page, '#toc-island .toc-link[data-target="second"]');
      await waitUntil(page, `document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'second'`, { timeout: 2000 });
      const short = await page.evaluate(`(() => {
        const card = document.querySelector('.content-card');
        return {
          active: document.querySelector('#toc-island .toc-link.active')?.dataset.target,
          max: card.scrollHeight - card.clientHeight,
          scrollTop: card.scrollTop,
          hash: location.hash,
        };
      })()`);
      t.eq('UI-05 short-page click keeps the selected item active even though no scrolling is possible (pendingSelect)',
        short.active === 'second' && short.max === 0 && short.scrollTop === 0 && short.hash === '#second', true, JSON.stringify(short));

      // ---------- non-doc pages never mount TOC ----------
      // The removed /search route is now an ordinary other/error page.
      for (const [uri, pageKind] of [['/code.js', 'source'], ['/', 'dir'], ['/search?__mirador=search&q=Section', 'other'], ['/missing', 'other']]) {
        await page.goto(`${server.url}${uri}`);
        await page.waitFor(`document.documentElement.dataset.islandsReady === 'ready'`, 4000);
        const state = await page.evaluate(`({
          page: document.body.dataset.page,
          islands: document.body.dataset.islands.split(' '),
          rail: Boolean(document.getElementById('toc-rail')),
          slot: Boolean(document.getElementById('toc-slot')),
          island: Boolean(document.getElementById('toc-island')),
          links: document.querySelectorAll('.toc-link').length,
        })`);
        t.eq(`UI-05 ${pageKind} page mounts no TOC rail, slot, island or links`,
          state.page === pageKind && !state.islands.includes('toc') && !state.rail && !state.slot && !state.island && state.links === 0, true, JSON.stringify(state));
      }
      const sourceIslands = await page.goto(`${server.url}/code.js`).then(() => page.evaluate(`document.body.dataset.islands.split(' ')`));
      t.eq('UI-05 source page also skips code/linetarget islands', !sourceIslands.includes('code') && !sourceIslands.includes('linetarget'), true, JSON.stringify(sourceIslands));

      // ---------- rail touch: tap scrolls without sticky tip; button/close work ----------
      await page.setViewport(1200, 800);
      await setTouch(page, true);
      await page.goto(`${server.url}/long.md`);
      await waitTocSettled(page);
      await page.waitFor(`document.querySelector('.toc-tick[data-target="long-section-08"]')?.getBoundingClientRect().height > 0`, 2000);
      await tapSelector(page, '.toc-tick[data-target="long-section-08"]');
      await waitUntil(page, `document.querySelector('.toc-tick.is-active')?.dataset.target === 'long-section-08'`, { timeout: 2500 });
      const touchTick = await page.evaluate(`({
        scrollTop: document.querySelector('.content-card').scrollTop,
        active: document.querySelector('.toc-tick.is-active')?.dataset.target,
        tip: Boolean(document.querySelector('.toc-tip')),
        hash: location.hash,
      })`);
      t.eq('UI-05 touch tap on a rail tick scrolls without leaving a sticky tip and updates the hash',
        touchTick.scrollTop > 0 && touchTick.active === 'long-section-08' && !touchTick.tip && touchTick.hash === '#long-section-08', true, JSON.stringify(touchTick));
      await tapSelector(page, '.toc-rail-btn');
      await page.waitFor(`document.querySelector('.toc-pop')`, 2000);
      const touchPop = await page.evaluate(`Boolean(document.querySelector('.toc-pop')) && document.querySelector('.toc-rail-btn').getAttribute('aria-expanded') === 'true'`);
      await tapSelector(page, '.toc-close');
      await waitUntil(page, `!document.querySelector('.toc-pop')`, { timeout: 2000 });
      t.eq('UI-05 touch tap opens the rail popover and its close button dismisses it',
        touchPop && await page.evaluate(`document.querySelector('.toc-rail-btn').getAttribute('aria-expanded') === 'false'`), true);
      await setTouch(page, false);

    }, { width: 1440, height: 900 });
  });
}
