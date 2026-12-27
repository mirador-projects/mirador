// UI-03: fixed main island, internal scroll, custom scrollbar and back-to-top.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import {
  near, pointOf, realClick, shellGeometry, waitIsland, waitTocSettled, waitUntil, wheel,
} from './_shell-helpers.mjs';

async function railAndCard(page) {
  return page.evaluate(`(() => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const card = document.querySelector('.content-card');
    const rails = Array.from(document.querySelectorAll('.card-scrollbar')).map((el) => ({
      ...box(el), display: getComputedStyle(el).display, opacity: Number.parseFloat(getComputedStyle(el).opacity),
      cls: el.className, pointerEvents: getComputedStyle(el).pointerEvents,
      thumb: box(el.querySelector('.card-scrollbar-thumb')),
      thumbHidden: el.querySelector('.card-scrollbar-thumb')?.hidden ?? null,
    }));
    return {
      card: box(card),
      cardScrollTop: card?.scrollTop ?? 0,
      cardScrollHeight: card?.scrollHeight ?? 0,
      cardClientHeight: card?.clientHeight ?? 0,
      rails,
      visibleRails: rails.filter((rail) => rail.display !== 'none'),
      windowScrollY: window.scrollY,
    };
  })()`);
}

export async function runUi03(t, ctx) {
  const root = ctx.fixtureRoot;
  await mkdir(join(root, 'empty'), { recursive: true });

  await withServer({ root, noSettings: true }, async (server) => {
    await ctx.withPage(async (page) => {
      // ---------- fixed shell + scrollbar lifecycle ----------
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/doc.md`);
      await waitIsland(page, 'scrollbar');
      await waitTocSettled(page);
      await waitIsland(page, 'totop');
      const base = await shellGeometry(page);
      t.eq('UI-03 page body is fixed; .content-card is the unique scroll container with overscroll split',
        base.htmlOverflowY === 'hidden' && base.bodyOverflowY === 'hidden'
        && base.cardOverflowY === 'auto' && base.cardOverscrollX === 'auto' && base.cardOverscrollY === 'none'
        && near(base.app.height, 900, 1) && base.cardScrollHeight > base.cardClientHeight + 1, true, JSON.stringify(base));

      await page.evaluate(`window.scrollTo(0, 400)`);
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 420`);
      await waitUntil(page, `document.querySelector('.card-scrollbar').classList.contains('is-scrolling')`, { timeout: 2500 });
      await page.waitFor(`getComputedStyle(document.querySelector('.card-scrollbar')).opacity === '1'`, 1500);
      const scrollState = await railAndCard(page);
      const rail = scrollState.visibleRails[0];
      t.eq('UI-03 scrolling shows an inset custom rail inside the card; the window never scrolls',
        scrollState.windowScrollY === 0 && scrollState.cardScrollTop === 420
        && scrollState.visibleRails.length === 1 && rail.opacity === 1
        && rail.left >= scrollState.card.left + 8 && rail.right <= scrollState.card.right - 8
        && rail.top >= scrollState.card.top + 4 && rail.bottom <= scrollState.card.bottom - 4
        && rail.thumb && !rail.thumbHidden && rail.thumb.height >= 24 && rail.thumb.height <= rail.height, true);
      t.eq('UI-03 body marks has-card-scrollbar to suppress the native scrollbar',
        await page.evaluate(`document.body.classList.contains('has-card-scrollbar')`), true);

      await page.evaluate(`document.querySelector('.content-card').scrollTop = 1600`);
      await waitUntil(page, `document.querySelector('.card-scrollbar-thumb').style.top !== '0px'`, { timeout: 2500 });
      const thumbMoved = await page.evaluate(`(() => {
        const thumb = document.querySelector('.card-scrollbar-thumb').getBoundingClientRect();
        const rail = document.querySelector('.card-scrollbar').getBoundingClientRect();
        return { top: thumb.top, railTop: rail.top, ratio: (thumb.top - rail.top) / Math.max(1, rail.height - thumb.height) };
      })()`);
      t.eq('UI-03 thumb position follows scroll ratio inside the rail', thumbMoved.top > thumbMoved.railTop && thumbMoved.ratio > 0 && thumbMoved.ratio <= 1, true, JSON.stringify(thumbMoved));

      // Fade out after ~900ms when the pointer is not over the rail.
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 900`);
      await waitUntil(page, `document.querySelector('.card-scrollbar').classList.contains('is-scrolling')`, { timeout: 1500 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0, button: 'none' });
      const faded = await page.waitFor(`!document.querySelector('.card-scrollbar').classList.contains('is-scrolling') && getComputedStyle(document.querySelector('.card-scrollbar')).opacity === '0'`, 3000);
      t.eq('UI-03 scrollbar fades out after the idle window without hover', faded, true);
      // Hovering the rail brings it back.
      const railPoint = await pointOf(page, '.card-scrollbar');
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: railPoint.x, y: railPoint.y, button: 'none' });
      const hovered = await page.waitFor(`getComputedStyle(document.querySelector('.card-scrollbar')).opacity === '1'`, 1500);
      t.eq('UI-03 hovering the rail shows it again (hover-capable pointer)', hovered, true);

      // Wheel over the rail scrolls the card.
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 0`);
      await waitUntil(page, `document.querySelector('.content-card').scrollTop === 0`, { timeout: 1500 });
      await wheel(page, railPoint.x, railPoint.y, 300);
      await waitUntil(page, `document.querySelector('.content-card').scrollTop >= 250`, { timeout: 2000 });
      const afterWheel = await page.evaluate(`document.querySelector('.content-card').scrollTop`);
      t.eq('UI-03 wheel over the rail scrolls the content card', afterWheel >= 250, true, `scrollTop=${afterWheel}`);

      // Track click jumps proportionally.
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 0`);
      await waitUntil(page, `document.querySelector('.content-card').scrollTop === 0`, { timeout: 1500 });
      const railBox = await pointOf(page, '.card-scrollbar');
      const trackY = Math.round(railBox.top + railBox.height * 0.8);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: railBox.x, y: trackY, button: 'none' });
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: railBox.x, y: trackY, button: 'left', buttons: 1, clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: railBox.x, y: trackY, button: 'left', buttons: 0, clickCount: 1 });
      await waitUntil(page, `document.querySelector('.content-card').scrollTop > 0`, { timeout: 1500 });
      const track = await page.evaluate(`(() => { const card = document.querySelector('.content-card'); return card.scrollTop / Math.max(1, card.scrollHeight - card.clientHeight); })()`);
      t.eq('UI-03 clicking the track jumps the card to the matching scroll ratio', track > 0.55 && track < 0.95, true, `ratio=${track}`);

      // Dragging the thumb.
      const thumb = await pointOf(page, '.card-scrollbar-thumb');
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: thumb.x, y: thumb.y, button: 'none' });
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: thumb.x, y: thumb.y, button: 'left', buttons: 1, clickCount: 1 });
      const dragging = await page.waitFor(`document.querySelector('.card-scrollbar').classList.contains('is-dragging')`, 1000);
      const beforeDrag = await page.evaluate(`document.querySelector('.content-card').scrollTop`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: thumb.x, y: thumb.y + 90, button: 'left', buttons: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: thumb.x, y: thumb.y + 90, button: 'left', buttons: 0, clickCount: 1 });
      await waitUntil(page, `document.querySelector('.content-card').scrollTop !== ${beforeDrag}`, { timeout: 1500 });
      const afterDrag = await page.evaluate(`({ top: document.querySelector('.content-card').scrollTop, dragging: document.querySelector('.card-scrollbar').classList.contains('is-dragging') })`);
      t.eq('UI-03 dragging the thumb scrolls the card and releases the dragging state',
        dragging && afterDrag.top !== beforeDrag && !afterDrag.dragging, true, JSON.stringify({ dragging, beforeDrag, afterDrag }));

      // ---------- find panel + back-to-top avoidance ----------
      await page.goto(`${server.url}/doc.md`);
      await waitIsland(page, 'scrollbar');
      await waitTocSettled(page);
      await realClick(page, '#find-open');
      await page.waitFor(`document.getElementById('find-panel')?.hidden === false`, 2000);
      const findWide = await page.evaluate(`(() => {
        const find = document.querySelector('.find-panel').getBoundingClientRect();
        const rail = document.querySelector('.card-scrollbar').getBoundingClientRect();
        const card = document.querySelector('.content-card').getBoundingClientRect();
        return { findLeft: find.left, findRight: find.right, railLeft: rail.left, cardLeft: card.left, cardRight: card.right, searchEntry: Boolean(document.getElementById('search-open')) };
      })()`);
      t.eq('UI-03 find panel sits left of the custom rail and stays inside the island',
        findWide.findRight + 10 <= findWide.railLeft && findWide.findLeft >= findWide.cardLeft && findWide.findRight <= findWide.cardRight && !findWide.searchEntry, true, JSON.stringify(findWide));
      t.eq('UI-03 1440 with TOC hides the global back-to-top in favour of the island top button',
        await page.evaluate(`getComputedStyle(document.querySelector('.totop')).display === 'none'
          && getComputedStyle(document.querySelector('.toc-top')).display === 'flex'`), true);

      await page.setViewport(1200, 800);
      await page.goto(`${server.url}/doc.md`);
      await waitIsland(page, 'scrollbar');
      await waitTocSettled(page);
      await realClick(page, '#find-open');
      await page.waitFor(`document.getElementById('find-panel')?.hidden === false`, 2000);
      const railMode = await page.evaluate(`(() => {
        const box = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
        const card = box('.content-card');
        const rail = box('.card-scrollbar');
        const find = box('.find-panel');
        const totop = box('.totop');
        const tocRail = box('.toc-rail');
        return {
          totopDisplay: getComputedStyle(document.querySelector('.totop')).display,
          totopOffset: innerWidth - totop.right,
          card, rail, find, totop, tocRail,
        };
      })()`);
      t.eq('UI-03 1100–1279 global back-to-top moves left of the card rail and thin TOC rail',
        railMode.totopDisplay !== 'none' && railMode.totopOffset >= 70
        && railMode.totop.right + 8 <= railMode.rail.left
        && railMode.totop.right + 20 <= railMode.tocRail.left
        && railMode.find.right + 10 <= railMode.rail.left
        && railMode.find.right <= railMode.card.right, true, JSON.stringify(railMode));
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 900`);
      await waitUntil(page, `document.querySelector('.content-card').scrollTop > 0`, { timeout: 1500 });
      await realClick(page, '.totop');
      await waitUntil(page, `document.querySelector('.content-card').scrollTop === 0`, { timeout: 2000 });
      t.eq('UI-03 1200 global back-to-top scrolls the card (window stays at 0)',
        await page.evaluate(`document.querySelector('.content-card').scrollTop === 0 && window.scrollY === 0`), true);

      await page.goto(`${server.url}/no-toc.md`);
      await waitIsland(page, 'scrollbar');
      await waitIsland(page, 'totop');
      await page.setViewport(1440, 900);
      await page.reload();
      await waitIsland(page, 'scrollbar');
      await waitIsland(page, 'totop');
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 700`);
      await waitUntil(page, `document.querySelector('.content-card').scrollTop > 0`, { timeout: 1500 });
      const noTocTotop = await page.evaluate(`({ display: getComputedStyle(document.querySelector('.totop')).display })`);
      await realClick(page, '.totop');
      await waitUntil(page, `document.querySelector('.content-card').scrollTop === 0`, { timeout: 2000 });
      t.eq('UI-03 no-TOC page keeps the global back-to-top visible and working',
        noTocTotop.display !== 'none' && await page.evaluate(`document.querySelector('.content-card').scrollTop === 0 && window.scrollY === 0`), true);

      // ---------- source minimap + narrow scrollbar island ----------
      await page.goto(`${server.url}/code.js`);
      await waitIsland(page, 'minimap');
      await waitIsland(page, 'scrollbar');
      await page.waitFor(`document.querySelector('.minimap')?.dataset.lines`, 4000);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0, button: 'none' });
      const sourceWide = await page.evaluate(`(() => {
        const box = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
        const rails = Array.from(document.querySelectorAll('.card-scrollbar')).map((el) => ({ display: getComputedStyle(el).display, left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right }));
        return {
          islands: document.body.dataset.islands,
          page: document.body.dataset.page,
          minimap: box('.minimap'),
          view: box('.minimap-view'),
          card: box('.content-card'),
          rails,
          visibleRails: rails.filter((rail) => rail.display !== 'none').length,
          minimapLines: document.querySelector('.minimap').dataset.lines,
          minimapFit: document.querySelector('.minimap').dataset.fit,
          sourceMargin: getComputedStyle(document.querySelector('.source-wrap')).marginRight,
          reserve: getComputedStyle(document.documentElement).getPropertyValue('--minimap-reserve').trim(),
          totopInline: document.querySelector('.totop').style.right,
        };
      })()`);
      t.eq('UI-03 desktop source page uses minimap-managed rail and reserves the minimap column',
        sourceWide.page === 'source' && sourceWide.islands.split(' ').includes('minimap') && sourceWide.islands.split(' ').includes('source')
        && sourceWide.minimap && sourceWide.minimap.left > sourceWide.card.left && sourceWide.minimap.right <= sourceWide.card.right - 20
        && sourceWide.visibleRails === 1 && sourceWide.minimapFit === 'proportional'
        && Number(sourceWide.minimapLines) >= 300 && near(parseFloat(sourceWide.sourceMargin), 156, 1) && sourceWide.reserve === '156px', true, JSON.stringify(sourceWide));
      await realClick(page, '#find-open');
      await page.waitFor(`document.getElementById('find-panel')?.hidden === false`, 2000);
      const sourceAvoid = await page.evaluate(`(() => {
        const find = document.querySelector('.find-panel').getBoundingClientRect();
        const mm = document.querySelector('.minimap').getBoundingClientRect();
        const totop = document.querySelector('.totop').getBoundingClientRect();
        return { findRight: find.right, mmLeft: mm.left, totopRight: totop.right, totopDisplay: getComputedStyle(document.querySelector('.totop')).display };
      })()`);
      t.eq('UI-03 source find panel and back-to-top stay left of the minimap column',
        sourceAvoid.findRight + 10 <= sourceAvoid.mmLeft && sourceAvoid.totopDisplay !== 'none' && sourceAvoid.totopRight + 10 <= sourceAvoid.mmLeft, true, JSON.stringify(sourceAvoid));
      // Wheel over the minimap scrolls the card and reveals the viewport slider.
      const mmPoint = await pointOf(page, '.minimap');
      await wheel(page, mmPoint.x, mmPoint.y, 400);
      await waitUntil(page, `document.querySelector('.content-card').scrollTop >= 350`, { timeout: 2000 });
      await page.waitFor(`document.querySelector('.minimap').classList.contains('is-scrolling') && getComputedStyle(document.querySelector('.minimap-view')).opacity === '1'`, 1500);
      const minimapScroll = await page.evaluate(`({
        card: document.querySelector('.content-card').scrollTop,
        cls: document.querySelector('.minimap').className,
        viewOpacity: getComputedStyle(document.querySelector('.minimap-view')).opacity,
        viewHidden: document.querySelector('.minimap-view').hidden,
      })`);
      t.eq('UI-03 wheel over minimap scrolls the card and lights up the minimap slider',
        minimapScroll.card >= 350 && minimapScroll.cls.includes('is-scrolling') && minimapScroll.viewOpacity === '1' && !minimapScroll.viewHidden, true, JSON.stringify(minimapScroll));

      await page.setViewport(390, 844);
      await page.goto(`${server.url}/code.js`);
      await waitIsland(page, 'scrollbar');
      await waitUntil(page, `document.querySelectorAll('.card-scrollbar').length >= 1`, { timeout: 2000 });
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 400`);
      await waitUntil(page, `document.querySelector('.content-card').scrollTop > 0`, { timeout: 1500 });
      await page.waitFor(`Array.from(document.querySelectorAll('.card-scrollbar')).some((el) => getComputedStyle(el).display !== 'none' && getComputedStyle(el).opacity === '1' && el.classList.contains('is-scrolling'))`, 1500);
      const sourceNarrow = await page.evaluate(`(() => {
        const card = document.querySelector('.content-card').getBoundingClientRect();
        const rails = Array.from(document.querySelectorAll('.card-scrollbar')).map((el) => ({
          display: getComputedStyle(el).display, opacity: Number.parseFloat(getComputedStyle(el).opacity),
          cls: el.className, left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right,
        }));
        return {
          minimap: getComputedStyle(document.querySelector('.minimap')).display,
          rails,
          visible: rails.filter((rail) => rail.display !== 'none'),
          card: { left: card.left, right: card.right },
          sourceMargin: getComputedStyle(document.querySelector('.source-wrap')).marginRight,
          reserve: getComputedStyle(document.documentElement).getPropertyValue('--minimap-reserve').trim(),
        };
      })()`);
      t.eq('UI-03 narrow source hides minimap and hands the rail to the scrollbar island',
        sourceNarrow.minimap === 'none' && sourceNarrow.visible.length === 1
        && sourceNarrow.visible[0].opacity === 1 && sourceNarrow.visible[0].cls.includes('is-scrolling')
        && sourceNarrow.visible[0].left >= sourceNarrow.card.left + 8 && sourceNarrow.visible[0].right <= sourceNarrow.card.right - 8
        && sourceNarrow.sourceMargin === '0px' && (sourceNarrow.reserve === '' || sourceNarrow.reserve === '0px'), true, JSON.stringify(sourceNarrow));

      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/code.js`);
      await waitIsland(page, 'minimap');
      await waitIsland(page, 'scrollbar');
      await page.waitFor(`document.querySelector('.minimap')?.dataset.lines`, 4000);
      const sourceBack = await page.evaluate(`(() => {
        const rails = Array.from(document.querySelectorAll('.card-scrollbar')).map((el) => getComputedStyle(el).display);
        return {
          minimap: getComputedStyle(document.querySelector('.minimap')).display,
          visibleRails: rails.filter((display) => display !== 'none').length,
          sourceMargin: getComputedStyle(document.querySelector('.source-wrap')).marginRight,
        };
      })()`);
      t.eq('UI-03 resizing back to desktop restores minimap and a single visible rail',
        sourceBack.minimap !== 'none' && sourceBack.visibleRails === 1 && near(parseFloat(sourceBack.sourceMargin), 156, 1), true, JSON.stringify(sourceBack));

      await page.goto(`${server.url}/short.js`);
      await waitIsland(page, 'minimap');
      await waitUntil(page, `document.querySelector('.minimap')?.dataset.lines`, { timeout: 3000 });
      const shortSource = await page.evaluate(`(() => {
        const card = document.querySelector('.content-card');
        const rail = document.querySelector('.card-scrollbar');
        const thumb = rail.querySelector('.card-scrollbar-thumb');
        const view = document.querySelector('.minimap-view');
        return {
          scrollable: card.scrollHeight > card.clientHeight + 1,
          thumbHidden: thumb.hidden,
          pointerEvents: getComputedStyle(rail).pointerEvents,
          viewHidden: view.hidden,
        };
      })()`);
      t.eq('UI-03 short source page hides the thumb, disables rail pointer events and the minimap slider',
        !shortSource.scrollable && shortSource.thumbHidden && shortSource.pointerEvents === 'none' && shortSource.viewHidden, true, JSON.stringify(shortSource));

      await page.goto(`${server.url}/small.md`);
      await waitIsland(page, 'scrollbar');
      const shortDoc = await page.evaluate(`(() => {
        const card = document.querySelector('.content-card');
        const thumb = document.querySelector('.card-scrollbar-thumb');
        return { scrollable: card.scrollHeight > card.clientHeight + 1, thumbHidden: thumb.hidden, pointerEvents: getComputedStyle(document.querySelector('.card-scrollbar')).pointerEvents };
      })()`);
      t.eq('UI-03 short document hides the custom thumb as well',
        !shortDoc.scrollable && shortDoc.thumbHidden && shortDoc.pointerEvents === 'none', true, JSON.stringify(shortDoc));

      // ---------- error / empty / print ----------
      await page.goto(`${server.url}/missing`);
      await waitIsland(page, 'scrollbar');
      const errorPage = await page.evaluate(`(() => {
        const card = document.querySelector('.content-card');
        return {
          page: document.body.dataset.page,
          card: Boolean(card),
          scrollable: card ? card.scrollHeight > card.clientHeight + 1 : null,
          overflowY: card ? getComputedStyle(card).overflowY : null,
          htmlOverflowY: getComputedStyle(document.documentElement).overflowY,
          bodyOverflowY: getComputedStyle(document.body).overflowY,
          totop: Boolean(document.querySelector('.totop')),
          rail: Boolean(document.querySelector('.card-scrollbar')),
          thumbHidden: document.querySelector('.card-scrollbar-thumb')?.hidden ?? null,
        };
      })()`);
      t.eq('UI-03 error page keeps the fixed shell, content card, scrollbar island and hidden thumb',
        errorPage.page === 'other' && errorPage.card && errorPage.overflowY === 'auto'
        && errorPage.htmlOverflowY === 'hidden' && errorPage.bodyOverflowY === 'hidden'
        && errorPage.totop && errorPage.rail && !errorPage.scrollable && errorPage.thumbHidden === true, true, JSON.stringify(errorPage));

      await page.goto(`${server.url}/empty/`);
      await waitIsland(page, 'scrollbar');
      const emptyPage = await page.evaluate(`(() => {
        const card = document.querySelector('.content-card');
        return {
          page: document.body.dataset.page,
          empty: Boolean(document.querySelector('.empty-state')),
          card: Boolean(card),
          scrollable: card ? card.scrollHeight > card.clientHeight + 1 : null,
          rail: Boolean(document.querySelector('.card-scrollbar')),
          thumbHidden: document.querySelector('.card-scrollbar-thumb')?.hidden ?? null,
          totop: Boolean(document.querySelector('.totop')),
        };
      })()`);
      t.eq('UI-03 empty directory page keeps the scroll shell islands without TOC',
        emptyPage.page === 'dir' && emptyPage.empty && emptyPage.card && emptyPage.rail && emptyPage.totop
        && !emptyPage.scrollable && emptyPage.thumbHidden === true, true, JSON.stringify(emptyPage));

      await page.goto(`${server.url}/doc.md`);
      await waitIsland(page, 'scrollbar');
      await waitTocSettled(page);
      await page.send('Emulation.setEmulatedMedia', { media: 'print' });
      const print = await page.evaluate(`(() => {
        const disp = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).display : null; };
        const card = getComputedStyle(document.querySelector('.content-card'));
        const html = getComputedStyle(document.documentElement);
        const body = getComputedStyle(document.body);
        return {
          topbar: disp('.topbar'), gap: disp('.gap-crumb'), islandHead: disp('.island-head'),
          tocRail: disp('.toc-rail'), tocIsland: disp('.toc-island'), totop: disp('.totop'), scrollbar: disp('.card-scrollbar'),
          htmlOverflowY: html.overflowY, htmlHeight: html.height,
          bodyOverflowY: body.overflowY, bodyBackground: body.backgroundColor,
          cardOverflowY: card.overflowY, cardHeight: card.height,
          appDisplay: getComputedStyle(document.querySelector('.app')).display,
          scheme: html.colorScheme,
        };
      })()`);
      t.eq('UI-03 print hides chrome/TOC/totop/scrollbar and returns overflow to the normal document flow',
        print.topbar === 'none' && print.gap === 'none' && print.islandHead === 'none'
        && print.tocRail === 'none' && print.tocIsland === 'none' && print.totop === 'none' && print.scrollbar === 'none'
        && print.htmlOverflowY === 'visible' && print.bodyOverflowY === 'visible'
        && print.cardOverflowY === 'visible' && print.appDisplay === 'block'
        && print.bodyBackground === 'rgb(255, 255, 255)' && print.scheme === 'light', true, JSON.stringify(print));
      await page.send('Emulation.setEmulatedMedia', { media: 'screen' });

      // ---------- app.js failure keeps native scrolling on the card ----------
      const blocked = await ctx.browser.openPage();
      try {
        await blocked.send('Network.enable');
        await blocked.send('Network.setBlockedURLs', { urls: ['*/_assets/app.js*'] });
        await blocked.setViewport(1440, 900);
        await blocked.goto(`${server.url}/doc.md`);
        await waitUntil(blocked, `document.documentElement.classList.contains('js')`, { timeout: 2500 });
        await blocked.evaluate(`document.querySelector('.content-card').scrollTop = 300`);
        await waitUntil(blocked, `document.querySelector('.content-card').scrollTop > 0`, { timeout: 1500 });
        const noJs = await blocked.evaluate(`(() => {
          const card = document.querySelector('.content-card');
          return {
            hasCardScrollbar: document.body.classList.contains('has-card-scrollbar'),
            rail: Boolean(document.querySelector('.card-scrollbar')),
            totop: Boolean(document.querySelector('.totop')),
            cardTop: card.scrollTop,
            windowY: window.scrollY,
            cardOverflowY: getComputedStyle(card).overflowY,
            htmlOverflowY: getComputedStyle(document.documentElement).overflowY,
          };
        })()`);
        t.eq('UI-03 app.js failure leaves native scrolling on the card with no custom rail/totop',
          !noJs.hasCardScrollbar && !noJs.rail && !noJs.totop && noJs.cardTop > 0 && noJs.windowY === 0
          && noJs.cardOverflowY === 'auto' && noJs.htmlOverflowY === 'hidden', true, JSON.stringify(noJs));
      } finally {
        await blocked.close();
      }
    }, { width: 1440, height: 900 });

    // ---------- lightweight source: scrollbar island owns the desktop rail ----------
    await withServer({ root, noSettings: true, extraArgs: ['--max-preview', '300'] }, async (liteServer) => {
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${liteServer.url}/code.js`);
        await waitIsland(page, 'scrollbar');
        await page.evaluate(`document.querySelector('.content-card').scrollTop = 500`);
        await waitUntil(page, `document.querySelector('.content-card').scrollTop > 0`, { timeout: 1500 });
        await page.waitFor(`document.querySelector('.card-scrollbar').classList.contains('is-scrolling') && getComputedStyle(document.querySelector('.card-scrollbar')).opacity === '1'`, 1500);
        const lite = await page.evaluate(`(() => {
          const card = document.querySelector('.content-card').getBoundingClientRect();
          const rails = Array.from(document.querySelectorAll('.card-scrollbar')).map((el) => ({
            display: getComputedStyle(el).display, cls: el.className,
            opacity: Number.parseFloat(getComputedStyle(el).opacity),
            left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right,
          }));
          return {
            lite: document.body.dataset.sourceLite || null,
            islands: document.body.dataset.islands,
            minimap: Boolean(document.querySelector('.minimap')),
            findPanel: Boolean(document.querySelector('.find-panel')),
            rails,
            visibleRails: rails.filter((rail) => rail.display !== 'none').length,
            card: { left: card.left, right: card.right },
            sourceMargin: getComputedStyle(document.querySelector('.source-wrap')).marginRight,
            totopInline: document.querySelector('.totop')?.style.right || '',
            scrollTop: document.querySelector('.content-card').scrollTop,
          };
        })()`);
        t.eq('UI-03 lightweight source drops minimap/find and lets the scrollbar island own the rail',
          lite.lite === '1' && !lite.islands.split(' ').includes('minimap') && !lite.islands.split(' ').includes('source')
          && !lite.islands.split(' ').includes('search')
          && !lite.minimap && !lite.findPanel && lite.visibleRails === 1
          && lite.rails[0].opacity === 1 && lite.rails[0].cls.includes('is-scrolling')
          && lite.rails[0].left >= lite.card.left + 8 && lite.rails[0].right <= lite.card.right - 8
          && lite.sourceMargin === '0px' && lite.totopInline === '48px' && lite.scrollTop > 0, true, JSON.stringify(lite));
      }, { width: 1440, height: 900 });
    });
  });
}
