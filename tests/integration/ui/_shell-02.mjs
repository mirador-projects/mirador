// UI-02: responsive breakpoints, mobile collapse and touch behaviour.
import { withServer } from '../../support/harness.mjs';
import {
  near, pointOf, pressEscape, realClick, setTouch, shellGeometry, tapSelector, waitIsland,
  waitTocSettled, waitUntil,
} from './_shell-helpers.mjs';

const DOC_WIDTHS = [320, 360, 390, 420, 720, 900, 901, 1099, 1100, 1279, 1280, 1440];
const DIR_WIDTHS = [320, 360, 390, 420, 720, 900, 901, 1440];

function allRows(rows, predicate) {
  return rows.every(predicate);
}

export async function runUi02(t, ctx) {
  const root = ctx.fixtureRoot;

  await withServer({ root, noSettings: true }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/doc.md`);
      await waitIsland(page, 'scrollbar');

      const rows = [];
      for (const width of DOC_WIDTHS) {
        await page.setViewport(width, 800);
        await page.goto(`${server.url}/doc.md`);
        await waitIsland(page, 'islandhead');
        await waitIsland(page, 'scrollbar');
        await waitTocSettled(page);
        const state = await page.evaluate(`(() => {
          const box = (sel) => {
            const el = document.querySelector(sel);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height, display: cs.display, position: cs.position };
          };
          const card = document.querySelector('.content-card');
          const head = document.querySelector('.island-head');
          const more = document.querySelector('.island-more .more-btn');
          const info = document.querySelector('.island-meta-menu .more-btn');
          const actions = document.querySelector('.island-actions');
          const meta = document.querySelector('.island-meta');
          const btn = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { left: r.left, top: r.top, width: r.width, height: r.height, display: cs.display }; };
          return {
            w: innerWidth,
            htmlOverflowY: getComputedStyle(document.documentElement).overflowY,
            bodyOverflowY: getComputedStyle(document.body).overflowY,
            cardOverflowY: getComputedStyle(card).overflowY,
            cardOverscrollY: getComputedStyle(card).overscrollBehaviorY,
            cardOverscrollX: getComputedStyle(card).overscrollBehaviorX,
            cardScrollable: card.scrollHeight > card.clientHeight + 1,
            windowY: window.scrollY,
            overflow: document.documentElement.scrollWidth <= innerWidth + 1,
            tocIsland: box('#toc-island'),
            tocRail: box('.toc-rail'),
            tocInline: box('.toc-inline'),
            tickBox: box('.toc-ticks'),
            railBtn: box('.toc-rail-btn'),
            totop: box('.totop'),
            totopOffset: document.querySelector('.totop') ? innerWidth - document.querySelector('.totop').getBoundingClientRect().right : null,
            scrollbar: box('.card-scrollbar'),
            card: box('.content-card'),
            headClass: head.className,
            headHeight: head.getBoundingClientRect().height,
            actions: btn(actions),
            meta: btn(meta),
            more: btn(more),
            info: btn(info),
            moreLabel: more ? getComputedStyle(more.querySelector('.more-label')).display : null,
            infoLabel: info ? getComputedStyle(info.querySelector('.more-label')).display : null,
            chips: Array.from(document.querySelectorAll('.island-meta .island-meta-item')).map((el) => ({ w: el.getBoundingClientRect().width, display: getComputedStyle(el).display })),
            metaParent: meta.parentElement?.className || '',
          };
        })()`);

        // Fixed shell + internal scrolling on both sides of the 900 breakpoint.
        await page.evaluate(`document.querySelector('.content-card').scrollTop = 240`);
        await waitUntil(page, `document.querySelector('.content-card').scrollTop > 0`);
        const scrolled = await page.evaluate(`({ card: document.querySelector('.content-card').scrollTop, window: window.scrollY })`);
        state.internalScroll = state.htmlOverflowY === 'hidden' && state.bodyOverflowY === 'hidden'
          && state.cardOverflowY === 'auto' && state.cardOverscrollY === 'none'
          && state.cardOverscrollX === 'auto' && state.cardScrollable && scrolled.card > 0 && scrolled.window === 0;
        rows.push(state);
      }

      t.eq('UI-02 every width uses fixed page body with internal .content-card scrolling',
        allRows(rows, (row) => row.internalScroll), true, JSON.stringify(rows.filter((row) => !row.internalScroll).map((row) => [row.w, row.internalScroll])));
      t.eq('UI-02 fixed shell never scrolls the window and never overflows horizontally',
        allRows(rows, (row) => row.overflow), true, JSON.stringify(rows.filter((row) => !row.overflow).map((row) => row.w)));

      const mobile = rows.filter((row) => row.w <= 900);
      const desktop = rows.filter((row) => row.w > 900);
      t.eq('UI-02 ≤900 collapses island head into labeled 36px 更多/信息 buttons of equal size',
        allRows(mobile, (row) => row.headClass.includes('is-collapsed') && row.headClass.includes('is-meta-collapsed')
          && row.actions.display === 'none' && row.meta.width === 0
          && row.more.display === 'flex' && row.info.display === 'flex'
          && row.more.height === 36 && row.info.height === 36
          && near(row.more.top, row.info.top, 0.5)
          && near(row.more.left, row.info.left, 0.5) === false
          && near(row.more.width, row.info.width, 0.5)
          && row.moreLabel === 'block' && row.infoLabel === 'block'
          && row.metaParent === 'meta-panel-body'), true,
        JSON.stringify(mobile.map((row) => [row.w, row.headClass, row.more, row.info, row.metaParent])));
      t.eq('UI-02 >900 keeps full actions and metadata inline without the more/info buttons',
        allRows(desktop, (row) => !row.headClass.includes('is-collapsed') && !row.headClass.includes('is-meta-collapsed')
          && row.actions.display === 'flex' && row.actions.width > 0
          && row.meta.display === 'flex' && row.metaParent === 'island-head'
          && row.more.width === 0 && row.info.width === 0
          && row.chips.length === 5 && row.chips.every((chip) => chip.w > 0 && chip.display !== 'none')), true,
        JSON.stringify(desktop.map((row) => [row.w, row.headClass, row.actions, row.meta, row.more, row.chips])));

      const islandRows = rows.filter((row) => row.w >= 1280);
      const railRows = rows.filter((row) => row.w >= 1100 && row.w <= 1279);
      const inlineRows = rows.filter((row) => row.w < 1100);
      t.eq('UI-02 ≥1280 uses the persistent TOC island and hides the global back-to-top',
        allRows(islandRows, (row) => row.tocIsland && row.tocIsland.display === 'flex' && row.tocIsland.width > 100
          && row.tocInline.display === 'none' && row.railBtn.display === 'none' && row.tickBox.display === 'none'
          && row.totop.display === 'none'), true,
        JSON.stringify(islandRows.map((row) => [row.w, row.tocIsland, row.tocInline, row.totop])));
      t.eq('UI-02 1100–1279 uses the 24px thin TOC rail and moves the global back-to-top left',
        allRows(railRows, (row) => row.tocRail && row.tocRail.display === 'block' && near(row.tocRail.width, 24, 0.5)
          && row.tocIsland.display === 'none' && row.tocInline.display === 'none'
          && row.railBtn.display !== 'none' && row.tickBox.display === 'flex' && row.tickBox.width > 0
          && row.totop.display !== 'none' && row.totopOffset >= 70
          && row.totop.right + 8 <= row.scrollbar.left
          && row.totop.right + 20 <= row.tocRail.left), true,
        JSON.stringify(railRows.map((row) => [row.w, row.tocRail, row.railBtn, row.totop, row.totopOffset, row.scrollbar, row.scrollbar?.left])));
      t.eq('UI-02 <1100 renders the inline TOC in one column and keeps the global back-to-top at the right',
        allRows(inlineRows, (row) => row.tocInline && row.tocInline.display === 'block' && row.tocInline.width > 100
          && row.tocRail.display === 'none' && row.tocIsland.display === 'none'
          && row.totop.display !== 'none' && row.totopOffset < 60
          && row.totop.right + 8 <= row.scrollbar.left), true,
        JSON.stringify(inlineRows.map((row) => [row.w, row.tocInline, row.tocRail, row.totopOffset, row.scrollbar?.left])));
      t.eq('UI-02 1100–1279 back-to-top sits visibly left of both the TOC rail and the card scrollbar',
        railRows.length === 2 && inlineRows.every((row) => row.totopOffset < railRows[0].totopOffset - 30), true,
        JSON.stringify({ rail: railRows.map((row) => row.totopOffset), inline: inlineRows.map((row) => [row.w, row.totopOffset]) }));

      // ---------- directory matrix ----------
      const dirRows = [];
      for (const width of DIR_WIDTHS) {
        await page.setViewport(width, 800);
        await page.goto(`${server.url}/`);
        await page.waitFor(`document.querySelector('.dir-row') && document.querySelector('.dir-head')`, 4000);
        const state = await page.evaluate(`(() => {
          const rows = Array.from(document.querySelectorAll('.dir-row'));
          const longRow = rows.find((row) => row.querySelector('.nm')?.textContent.includes('这是一个非常非常长'));
          const nm = longRow?.querySelector('.nm');
          const nmRect = nm?.getBoundingClientRect();
          const cs = nm ? getComputedStyle(nm) : null;
          const visibleDl = longRow?.querySelector('.row-actions .dl:not([hidden])');
          const dlLabel = visibleDl?.querySelector('.dl-label');
          const dlRect = visibleDl?.getBoundingClientRect();
          const dlCs = visibleDl ? getComputedStyle(visibleDl) : null;
          const head = document.querySelector('.dir-head');
          return {
            w: innerWidth,
            rowColumns: longRow ? getComputedStyle(longRow).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
            headColumns: getComputedStyle(head).gridTemplateColumns.split(' ').filter(Boolean).length,
            nameHeight: nmRect?.height || 0,
            nameLineHeight: Number.parseFloat(cs?.lineHeight || '') || 0,
            nameWhiteSpace: cs?.whiteSpace || '',
            nameOverflowWrap: cs?.overflowWrap || '',
            nameVisible: Boolean(nmRect && nmRect.width > 0 && nmRect.left >= 0),
            dlOpacity: dlCs ? Number.parseFloat(dlCs.opacity) : null,
            dlWidth: dlRect?.width || 0,
            dlHeight: dlRect?.height || 0,
            dlLabelDisplay: dlLabel ? getComputedStyle(dlLabel).display : null,
            dlLabelText: dlLabel?.textContent.trim() || '',
            overflow: document.documentElement.scrollWidth <= innerWidth + 1,
          };
        })()`);
        dirRows.push(state);
      }
      t.eq('UI-02 directory matrix stays inside the viewport with row download actions always visible',
        allRows(dirRows, (row) => row.overflow && row.nameVisible && row.dlOpacity === 1 && row.dlWidth >= 36 && row.dlHeight >= 36), true,
        JSON.stringify(dirRows.filter((row) => !(row.overflow && row.nameVisible && row.dlOpacity === 1 && row.dlWidth >= 36 && row.dlHeight >= 36))));
      const mobileDir = dirRows.filter((row) => row.w <= 720);
      const desktopDir = dirRows.filter((row) => row.w > 720);
      t.eq('UI-02 ≤720 directory switches to 3 columns and shows the 下载 label on row actions',
        allRows(mobileDir, (row) => row.rowColumns === 3 && row.headColumns === 4 && row.dlLabelDisplay === 'block' && row.dlLabelText === '下载'), true,
        JSON.stringify(mobileDir.map((row) => [row.w, row.rowColumns, row.headColumns, row.dlLabelDisplay, row.dlLabelText])));
      t.eq('UI-02 >720 directory keeps 5 columns and hides row action labels',
        allRows(desktopDir, (row) => row.rowColumns === 5 && row.headColumns === 5 && row.dlLabelDisplay === 'none'), true,
        JSON.stringify(desktopDir.map((row) => [row.w, row.rowColumns, row.headColumns, row.dlLabelDisplay])));
      const narrowWraps = allRows(dirRows.filter((row) => row.w <= 360), (row) => row.nameHeight > row.nameLineHeight && row.nameWhiteSpace === 'normal' && row.nameOverflowWrap === 'anywhere');
      const narrowAllowsWrap = allRows(dirRows.filter((row) => row.w === 390 || row.w === 420), (row) => row.nameWhiteSpace === 'normal' && row.nameOverflowWrap === 'anywhere');
      const tabletAllowsWrap = allRows(dirRows.filter((row) => row.w === 720), (row) => row.nameWhiteSpace === 'normal' && row.nameOverflowWrap === 'anywhere');
      const wideNowrap = allRows(dirRows.filter((row) => row.w > 720), (row) => row.nameWhiteSpace === 'nowrap');
      t('UI-02 long file names wrap on narrow widths and never push the page wider',
        narrowWraps && narrowAllowsWrap && tabletAllowsWrap && wideNowrap,
        JSON.stringify(dirRows.map((row) => [row.w, row.nameHeight, row.nameLineHeight, row.nameWhiteSpace, row.nameOverflowWrap])));

      // ---------- long breadcrumb + mobile search header ----------
      const longPath = '/非常长的目录名称用来验证移动端面包屑自动换行/another-very-long-directory-name/very-long-document-name-for-breadcrumb.md';
      const longUrl = `${server.url}${longPath.split('/').map(encodeURIComponent).join('/')}`;
      for (const width of [320, 390]) {
        await page.setViewport(width, 800);
        await page.goto(longUrl);
        await waitTocSettled(page);
        const crumb = await page.evaluate(`(() => {
          const gap = document.querySelector('.gap-crumb').getBoundingClientRect();
          const crumbs = document.querySelector('.crumbs').getBoundingClientRect();
          const current = document.querySelector('.crumbs .current').getBoundingClientRect();
          const card = document.querySelector('.content-card').getBoundingClientRect();
          return {
            gapHeight: gap.height,
            fullName: document.querySelector('.crumbs .current')?.textContent.includes('very-long-document-name-for-breadcrumb.md'),
            inside: current.top >= gap.top - 0.5 && current.bottom <= gap.bottom + 0.5 && crumbs.bottom <= gap.bottom + 0.5,
            overlap: gap.bottom <= card.top + 0.5,
            overflow: document.documentElement.scrollWidth <= innerWidth + 1,
            cardTop: card.top,
          };
        })()`);
        t.eq(`UI-02 ${width}px long breadcrumb grows instead of clipping or overlapping the island`,
          crumb.gapHeight > 38 && crumb.fullName && crumb.inside && crumb.overlap && crumb.overflow, true, JSON.stringify(crumb));
      }
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/search?__mirador=search&q=Section`);
      await page.waitFor(`document.querySelector('.search-head')`, 3000);
      const search = await page.evaluate(`(() => {
        const h = document.querySelector('.search-head h1').getBoundingClientRect();
        const form = document.querySelector('.search-page-form').getBoundingClientRect();
        const inner = getComputedStyle(document.querySelector('.search-head .head-inner'));
        return {
          alignItems: inner.alignItems,
          hLeft: h.left, formLeft: form.left, hWidth: h.width,
          overflow: document.documentElement.scrollWidth <= innerWidth + 1,
        };
      })()`);
      t.eq('UI-02 mobile search header stacks left-aligned with the form',
        search.alignItems === 'stretch' && near(search.hLeft, search.formLeft, 1) && search.hWidth > 250 && search.overflow, true, JSON.stringify(search));

      // ---------- nav overlay at mobile/desktop ----------
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/doc.md`);
      await waitIsland(page, 'nav');
      const shellBefore = (await shellGeometry(page)).card.width;
      await realClick(page, '#nav-toggle');
      await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'false'`, 3000);
      await page.waitFor(`document.querySelector('.nav-row')`, 4000);
      const drawer = await page.evaluate(`(() => {
        const panel = document.getElementById('nav-panel').getBoundingClientRect();
        const scrim = getComputedStyle(document.getElementById('nav-scrim'));
        return {
          left: panel.left, top: panel.top, width: panel.width, height: panel.height,
          position: getComputedStyle(document.getElementById('nav-panel')).position,
          scrim: scrim.display,
          shellWidth: document.querySelector('.shell').getBoundingClientRect().width,
          rows: document.querySelectorAll('.nav-row').length,
        };
      })()`);
      t.eq('UI-02 ≤900 navigation opens as a full-height left drawer with scrim and no reflow',
        near(drawer.left, 0, 1) && near(drawer.top, 0, 1) && near(drawer.width, 292, 1)
        && near(drawer.height, 844, 1) && drawer.position === 'fixed' && drawer.scrim === 'block'
        && near(drawer.shellWidth, shellBefore, 1) && drawer.rows > 0, true, JSON.stringify({ drawer, shellBefore }));
      await pressEscape(page);
      await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true'`, 3000);

      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/doc.md`);
      await waitIsland(page, 'nav');
      const desktopShellBefore = (await shellGeometry(page)).card.width;
      await realClick(page, '#nav-toggle');
      await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'false'`, 3000);
      await page.waitFor(`document.querySelector('.nav-row')`, 4000);
      const floating = await page.evaluate(`(() => {
        const panel = document.getElementById('nav-panel').getBoundingClientRect();
        return {
          left: panel.left, top: panel.top, width: panel.width,
          position: getComputedStyle(document.getElementById('nav-panel')).position,
          scrim: getComputedStyle(document.getElementById('nav-scrim')).display,
          shellWidth: document.querySelector('.content-card').getBoundingClientRect().width,
        };
      })()`);
      t.eq('UI-02 >900 navigation floats beside the content without reflow',
        near(floating.left, 16, 1) && near(floating.top, 84, 1) && near(floating.width, 300, 1)
        && floating.position === 'fixed' && floating.scrim === 'none'
        && near(floating.shellWidth, desktopShellBefore, 1), true, JSON.stringify({ floating, desktopShellBefore }));
      await pressEscape(page);
      await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true'`, 3000);

      // ---------- touch ----------
      await page.setViewport(390, 844);
      await setTouch(page, true);
      await page.goto(`${server.url}/doc.md`);
      await waitIsland(page, 'more');
      await waitTocSettled(page);
      const touchMedia = await page.evaluate(`({
        hoverNone: matchMedia('(hover: none)').matches,
        hoverHover: matchMedia('(hover: hover)').matches,
        tap: getComputedStyle(document.documentElement).webkitTapHighlightColor,
      })`);
      t.eq('UI-02 touch emulation disables hover and tap highlight',
        touchMedia.hoverNone && !touchMedia.hoverHover && touchMedia.tap === 'rgba(0, 0, 0, 0)', true, JSON.stringify(touchMedia));
      // Press-and-hold feedback: pointerdown starts the ripple even without hover.
      const pressPoint = await pointOf(page, '#appearance-toggle');
      await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pressPoint.x, y: pressPoint.y, id: 1, force: 1 }] });
      const pressed = await waitUntil(page, `document.getElementById('appearance-toggle').classList.contains('is-rippling') && document.querySelectorAll('.md-ripple').length === 1`, { timeout: 1500 });
      await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      t.eq('UI-02 touch press shows ripple feedback and opens the tapped control',
        pressed && await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 1500), true);
      await pressEscape(page);
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === true`, 1500);
      await tapSelector(page, '.island-more .more-btn');
      const afterTap = await page.evaluate(`(() => {
        const btn = document.querySelector('.island-more .more-btn');
        const panel = document.querySelector('.island-more .more-panel');
        return {
          open: panel?.hidden === false,
          tooltipOpacity: getComputedStyle(btn, '::after').opacity,
          btnHover: btn.matches(':hover'),
          actions: panel ? Array.from(panel.querySelectorAll('.action')).map((el) => el.textContent.trim()) : [],
        };
      })()`);
      t.eq('UI-02 touch tap opens the more menu without a sticky hover tooltip',
        afterTap.open && afterTap.tooltipOpacity === '0'
        && afterTap.actions.join('|') === '搜索|复制|下载|源码|导出图片|导出 PDF|导出 HTML', true, JSON.stringify(afterTap));
      await tapSelector(page, '.island-more .more-btn');
      const totopBefore = await page.evaluate(`getComputedStyle(document.querySelector('.totop')).boxShadow`);
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 320`);
      await waitUntil(page, `document.querySelector('.content-card').scrollTop > 0`);
      await tapSelector(page, '.totop');
      await waitUntil(page, `document.querySelector('.content-card').scrollTop === 0`);
      const afterTotopTap = await page.evaluate(`({
        card: document.querySelector('.content-card').scrollTop,
        shadow: getComputedStyle(document.querySelector('.totop')).boxShadow,
      })`);
      t.eq('UI-02 touch tap on back-to-top scrolls the card without leaving a hover shadow',
        afterTotopTap.card === 0 && afterTotopTap.shadow === totopBefore, true, JSON.stringify({ totopBefore, afterTotopTap }));
      await page.goto(`${server.url}/`);
      await page.waitFor(`document.querySelector('.dir-row') && document.querySelector('.dir-head')`, 3000);
      const touchDir = await page.evaluate(`(() => {
        const row = Array.from(document.querySelectorAll('.dir-row')).find((el) => el.querySelector('.nm')?.textContent.includes('这是一个非常非常长'));
        const dl = row?.querySelector('.row-actions .dl:not([hidden])');
        const label = dl?.querySelector('.dl-label');
        return {
          visible: Boolean(dl && dl.getBoundingClientRect().width >= 36 && getComputedStyle(dl).opacity === '1'),
          label: label ? getComputedStyle(label).display : null,
          text: label?.textContent.trim() || '',
          overflow: document.documentElement.scrollWidth <= innerWidth + 1,
        };
      })()`);
      t.eq('UI-02 touch directory keeps row download actions and 下载 label visible without hover',
        touchDir.visible && touchDir.label === 'block' && touchDir.text === '下载' && touchDir.overflow, true, JSON.stringify(touchDir));
      await setTouch(page, false);

      // ---------- resize rebinds state ----------
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/doc.md`);
      await waitIsland(page, 'islandhead');
      await waitTocSettled(page);
      const beforeResize = await page.evaluate(`({
        collapsed: document.querySelector('.island-head').classList.contains('is-collapsed'),
        island: getComputedStyle(document.getElementById('toc-island')).display,
        inline: getComputedStyle(document.querySelector('.toc-inline')).display,
      })`);
      await page.setViewport(390, 844);
      await waitUntil(page, `document.querySelector('.island-head').classList.contains('is-collapsed')`, 2500);
      await page.waitFor(`getComputedStyle(document.querySelector('.toc-inline')).display === 'block'`, 2500);
      const narrowed = await page.evaluate(`(() => {
        const card = document.querySelector('.content-card').getBoundingClientRect();
        const rail = document.querySelector('.card-scrollbar').getBoundingClientRect();
        return {
          collapsed: document.querySelector('.island-head').classList.contains('is-collapsed'),
          metaCollapsed: document.querySelector('.island-head').classList.contains('is-meta-collapsed'),
          island: getComputedStyle(document.getElementById('toc-island')).display,
          inline: getComputedStyle(document.querySelector('.toc-inline')).display,
          railInside: rail.left >= card.left + 8 && rail.right <= card.right - 8,
          overflow: document.documentElement.scrollWidth <= innerWidth + 1,
        };
      })()`);
      t.eq('UI-02 shrinking to mobile rebinds island head, TOC inline and scrollbar geometry',
        !beforeResize.collapsed && beforeResize.island === 'flex' && beforeResize.inline === 'none'
        && narrowed.collapsed && narrowed.metaCollapsed && narrowed.island === 'none' && narrowed.inline === 'block'
        && narrowed.railInside && narrowed.overflow, true, JSON.stringify({ beforeResize, narrowed }));
      await page.setViewport(1200, 800);
      await waitUntil(page, `!document.querySelector('.island-head').classList.contains('is-collapsed')`, 2500);
      await page.waitFor(`getComputedStyle(document.querySelector('.toc-rail')).display === 'block'`, 2500);
      const widenedBack = await page.evaluate(`({
        collapsed: document.querySelector('.island-head').classList.contains('is-collapsed'),
        rail: getComputedStyle(document.querySelector('.toc-rail')).display,
        island: getComputedStyle(document.getElementById('toc-island')).display,
        inline: getComputedStyle(document.querySelector('.toc-inline')).display,
        chips: Array.from(document.querySelectorAll('.island-meta .island-meta-item')).filter((el) => el.getBoundingClientRect().width > 0).length,
      })`);
      t.eq('UI-02 widening back to the thin-rail range restores actions, metadata and rail TOC',
        !widenedBack.collapsed && widenedBack.rail === 'block' && widenedBack.island === 'none'
        && widenedBack.inline === 'none' && widenedBack.chips === 5, true, JSON.stringify(widenedBack));

      // Navigation stays open and changes form when the viewport shrinks.
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/doc.md`);
      await waitIsland(page, 'nav');
      await realClick(page, '#nav-toggle');
      await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'false'`, 3000);
      await page.setViewport(800, 800);
      await waitUntil(page, `document.getElementById('nav-panel')?.getBoundingClientRect().left === 0`, 2500);
      const navResized = await page.evaluate(`(() => {
        const panel = document.getElementById('nav-panel').getBoundingClientRect();
        return {
          open: document.getElementById('nav-panel').getAttribute('aria-hidden') === 'false',
          left: panel.left, top: panel.top, width: panel.width, height: panel.height,
          scrim: getComputedStyle(document.getElementById('nav-scrim')).display,
        };
      })()`);
      t.eq('UI-02 open navigation rebinds from floating island to mobile drawer on shrink',
        navResized.open && near(navResized.left, 0, 1) && near(navResized.top, 0, 1)
        && near(navResized.width, 292, 1) && near(navResized.height, 800, 1) && navResized.scrim === 'block', true, JSON.stringify(navResized));
      await pressEscape(page);
    }, { width: 1440, height: 900 });
  });
}
