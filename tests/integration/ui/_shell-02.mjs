// UI-02: responsive breakpoints, mobile collapse and touch behaviour.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import {
  near, pointOf, pressEscape, realClick, setTouch, shellGeometry, tapSelector, waitIsland,
  waitTocSettled, waitUntil,
} from './_shell-helpers.mjs';

const STRESS_NAME = 'src_04_copy_download_minimap_scroll_and_line_target_with_extra_context_for_mobile_title_wrapping_stress_test.rs';
const DOC_WIDTHS = [320, 360, 390, 420, 720, 900, 901, 1099, 1100, 1279, 1280, 1440];
const DIR_WIDTHS = [320, 360, 390, 420, 720, 900, 901, 1440];

function allRows(rows, predicate) {
  return rows.every(predicate);
}

export async function runUi02(t, ctx) {
  const root = ctx.fixtureRoot;
  await writeFile(join(root, STRESS_NAME), 'fn main() {}\n');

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
        await waitIsland(page, 'dirrows');
        await page.waitFor(`!document.querySelector('.dir-sort-open')?.disabled`, 2000);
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
          const headCs = getComputedStyle(head);
          const toolbar = document.querySelector('.dir-toolbar');
          const toolbarCs = toolbar ? getComputedStyle(toolbar) : null;
          const sortButton = document.querySelector('.dir-sort-open');
          const sortRect = sortButton?.getBoundingClientRect();
          const sortCs = sortButton ? getComputedStyle(sortButton) : null;
          const cardRect = document.querySelector('.content-card').getBoundingClientRect();
          const toolbarRect = toolbar?.getBoundingClientRect();
          return {
            w: innerWidth,
            rowColumns: longRow ? getComputedStyle(longRow).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
            headDisplay: headCs.display,
            headColumns: headCs.display === 'none' ? 0 : headCs.gridTemplateColumns.split(' ').filter(Boolean).length,
            toolbarDisplay: toolbarCs?.display || 'absent',
            toolbarHeight: toolbarRect?.height || 0,
            toolbarTop: toolbarRect?.top ?? null,
            cardTop: cardRect.top,
            toolbarFits: Boolean(toolbar && toolbar.scrollWidth <= toolbar.clientWidth + 1 && toolbarRect.right <= innerWidth + 0.5),
            summary: document.querySelector('[data-dir-sort-value]')?.textContent || '',
            sortButtonDisplay: sortCs?.display || 'absent',
            sortButtonHeight: sortRect?.height || 0,
            sortButtonWidth: sortRect?.width || 0,
            sortButtonText: sortButton?.textContent.trim() || '',
            sortButtonIcon: sortButton?.querySelector('.icon')?.dataset.icon || '',
            sortButtonDisabled: sortButton?.disabled ?? null,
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
        allRows(mobileDir, (row) => row.rowColumns === 3 && row.headDisplay === 'none' && row.dlLabelDisplay === 'block' && row.dlLabelText === '下载'
          && row.toolbarDisplay === 'flex' && row.toolbarHeight >= 56 && row.toolbarFits
          && row.summary === '名称 · 升序' && row.sortButtonDisplay === 'flex'
          && row.sortButtonHeight >= 44 && row.sortButtonWidth >= 44
          && row.sortButtonText === '排序' && row.sortButtonIcon === 'swap_vert'
          && row.sortButtonDisabled === false
          && Math.abs(row.toolbarTop - row.cardTop) <= 1), true,
        JSON.stringify(mobileDir.map((row) => [row.w, row.rowColumns, row.headDisplay, row.dlLabelDisplay, row.toolbarDisplay, row.toolbarHeight, row.summary, row.sortButtonHeight, row.sortButtonText, row.sortButtonIcon, row.sortButtonDisabled])));
      t.eq('UI-02 >720 directory keeps the 5-column header and hides the mobile toolbar and row action labels',
        allRows(desktopDir, (row) => row.rowColumns === 5 && row.headDisplay === 'grid' && row.headColumns === 5
          && row.toolbarDisplay === 'none' && row.dlLabelDisplay === 'none'), true,
        JSON.stringify(desktopDir.map((row) => [row.w, row.rowColumns, row.headDisplay, row.headColumns, row.toolbarDisplay, row.dlLabelDisplay])));
      const narrowWraps = allRows(dirRows.filter((row) => row.w <= 420), (row) => row.nameHeight > row.nameLineHeight && row.nameWhiteSpace === 'normal' && row.nameOverflowWrap === 'anywhere');
      const tabletAllowsWrap = allRows(dirRows.filter((row) => row.w === 720), (row) => row.nameWhiteSpace === 'normal' && row.nameOverflowWrap === 'anywhere');
      const wideNowrap = allRows(dirRows.filter((row) => row.w > 720), (row) => row.nameWhiteSpace === 'nowrap');
      t('UI-02 long file names wrap to multiple lines at 320–420 and never push the page wider',
        narrowWraps && tabletAllowsWrap && wideNowrap,
        JSON.stringify(dirRows.map((row) => [row.w, row.nameHeight, row.nameLineHeight, row.nameWhiteSpace, row.nameOverflowWrap])));

      // ---------- long breadcrumb bounds ----------
      const longPath = '/非常长的目录名称用来验证移动端面包屑自动换行/another-very-long-directory-name/very-long-document-name-for-breadcrumb.md';
      const longUrl = `${server.url}${longPath.split('/').map(encodeURIComponent).join('/')}`;
      for (const width of [320, 390]) {
        await page.setViewport(width, 800);
        await page.goto(longUrl);
        await waitTocSettled(page);
        const crumb = await page.evaluate(`(() => {
          const bar = document.querySelector('.topbar').getBoundingClientRect();
          const gap = document.querySelector('.gap-crumb').getBoundingClientRect();
          const crumbs = document.querySelector('.crumbs').getBoundingClientRect();
          const currentEl = document.querySelector('.crumbs .current');
          const current = currentEl.getBoundingClientRect();
          const cs = getComputedStyle(currentEl);
          const card = document.querySelector('.content-card').getBoundingClientRect();
          const titleEl = document.querySelector('.topbar-title');
          return {
            barHeight: bar.height,
            barBottom: bar.bottom,
            gapHeight: gap.height,
            gapTop: gap.top,
            titleDisplay: titleEl ? getComputedStyle(titleEl).display : 'absent',
            fullName: document.querySelector('.crumbs .current')?.textContent.includes('very-long-document-name-for-breadcrumb.md'),
            inside: current.top >= gap.top - 0.5 && current.bottom <= gap.bottom + 0.5 && crumbs.bottom <= gap.bottom + 0.5,
            overlap: gap.bottom <= card.top + 0.5,
            belowBar: gap.top >= bar.bottom - 0.5,
            currentNoClip: currentEl.scrollWidth <= currentEl.clientWidth + 1 && currentEl.scrollHeight <= currentEl.clientHeight + 1,
            currentLines: Math.round(current.height / Number.parseFloat(cs.lineHeight) * 10) / 10,
            whiteSpace: cs.whiteSpace,
            overflowWrap: cs.overflowWrap,
            lineClamp: cs.webkitLineClamp || cs.getPropertyValue('-webkit-line-clamp'),
            overflow: document.documentElement.scrollWidth <= innerWidth + 1,
            cardTop: card.top,
          };
        })()`);
        t.eq(`UI-02 ${width}px long breadcrumb grows under the 56px bar instead of clipping or overlapping the island`,
          near(crumb.barHeight, 56, 0.5) && crumb.titleDisplay === 'none' && crumb.belowBar
          && crumb.gapHeight > 38 && crumb.fullName && crumb.inside && crumb.overlap && crumb.overflow, true, JSON.stringify(crumb));
        t.eq(`UI-02 ${width}px breadcrumb current keeps the whole file name with no line clamp and anywhere wrapping`,
          crumb.currentNoClip && crumb.currentLines >= (width === 320 ? 2 : 1) && crumb.whiteSpace === 'normal'
          && crumb.overflowWrap === 'anywhere' && crumb.lineClamp === 'none', true, JSON.stringify(crumb));
      }

      // ---------- mobile page title: full file name under the topbar ----------
      const stressUrl = `${server.url}/${encodeURIComponent(STRESS_NAME)}`;
      const readMobileTitle = () => page.evaluate(`(() => {
        const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
        const bar = document.querySelector('.topbar');
        const titleEl = document.querySelector('.topbar-title');
        const currentEl = document.querySelector('.crumbs .current');
        const crumb = document.querySelector('.gap-crumb');
        const shell = document.querySelector('.shell');
        const current = currentEl?.getBoundingClientRect();
        const cs = currentEl ? getComputedStyle(currentEl) : null;
        const barRect = bar.getBoundingClientRect();
        const buttons = Array.from(bar.querySelectorAll('.icon-btn, .brand')).map((el) => box(el));
        return {
          viewport: { width: innerWidth, height: innerHeight },
          docScrollWidth: document.documentElement.scrollWidth,
          bodyScrollWidth: document.body.scrollWidth,
          bar: box(bar),
          titleDisplay: titleEl ? getComputedStyle(titleEl).display : 'absent',
          titleText: titleEl?.querySelector('h1')?.textContent || '',
          currentText: currentEl?.textContent || '',
          current: current ? { left: current.left, right: current.right, top: current.top, bottom: current.bottom, width: current.width, height: current.height } : null,
          crumb: box(crumb),
          shellTop: shell?.getBoundingClientRect().top ?? null,
          currentNoClip: Boolean(currentEl && currentEl.scrollWidth <= currentEl.clientWidth + 1 && currentEl.scrollHeight <= currentEl.clientHeight + 1),
          currentLines: current ? Math.round(current.height / Number.parseFloat(cs.lineHeight) * 10) / 10 : 0,
          whiteSpace: cs?.whiteSpace || '', overflowWrap: cs?.overflowWrap || '', lineClamp: cs?.webkitLineClamp || '',
          buttonsInsideBar: buttons.length > 0 && buttons.every((b) => b.left >= barRect.left - 0.5 && b.right <= barRect.right + 0.5 && b.top >= barRect.top - 0.5 && b.bottom <= barRect.bottom + 0.5),
          buttonsOrdered: buttons.every((b, index) => index === 0 || buttons[index - 1].right <= b.left + 0.5),
          buttons: buttons.map((b) => ({ left: b.left, right: b.right, top: b.top, bottom: b.bottom })),
        };
      })()`);
      for (const [width, height] of [[390, 844], [320, 700]]) {
        await page.setViewport(width, height);
        await page.goto(stressUrl);
        await waitIsland(page, 'scrollbar');
        const state = await readMobileTitle();
        t.eq(`UI-02 ${width}px hides the topbar title, keeps the bar 56px and puts the complete file name in the breadcrumb current item`,
          state.titleDisplay === 'none' && near(state.bar.height, 56, 0.5) && state.currentText === STRESS_NAME
          && state.currentNoClip && state.whiteSpace === 'normal' && state.overflowWrap === 'anywhere'
          && state.lineClamp === 'none' && state.docScrollWidth <= width + 1 && state.bodyScrollWidth <= width + 1
          && state.crumb.top >= state.bar.bottom - 0.5, true, JSON.stringify(state));
        t.eq(`UI-02 ${width}px stress file name wraps through multiple lines without overlap or horizontal scroll`,
          state.currentLines >= 2 && state.current.right >= state.current.left && state.current.right <= state.crumb.right - 7.5
          && state.shellTop >= state.current.bottom - 0.5 && state.buttonsInsideBar && state.buttonsOrdered
          && state.buttons.every((b) => b.bottom <= state.bar.bottom + 0.5), true, JSON.stringify(state));
      }
      // Short name stays on one title row, and the directory page without a
      // current crumb item simply has neither title nor current item.
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/doc.md`);
      await waitTocSettled(page);
      const shortMobile = await readMobileTitle();
      t.eq('UI-02 390px short file name shows in the breadcrumb current item on one row',
        shortMobile.titleDisplay === 'none' && shortMobile.currentText === 'doc.md' && shortMobile.currentLines < 1.5
        && shortMobile.currentNoClip && shortMobile.docScrollWidth <= 391, true, JSON.stringify(shortMobile));
      await page.goto(`${server.url}/`);
      await waitIsland(page, 'dirrows');
      const rootMobile = await readMobileTitle();
      t.eq('UI-02 390px directory root has no breadcrumb current item and no topbar title',
        rootMobile.titleDisplay === 'absent' && rootMobile.current === null && near(rootMobile.bar.height, 56, 0.5)
        && rootMobile.docScrollWidth <= 391, true, JSON.stringify(rootMobile));

      // SPA navigation keeps the title/crumb contract across file, directory
      // and error pages (including creating the fallback title host again).
      await page.goto(`${server.url}/doc.md`);
      await waitTocSettled(page);
      const spaInitial = await readMobileTitle();
      await page.evaluate(`window.__miradorShell.navigate('/sub/child.md')`);
      await waitUntil(page, `location.pathname === '/sub/child.md' && document.querySelector('.crumbs .current')?.textContent === 'child.md' && document.body.dataset.currentPath === 'sub/child.md'`, { timeout: 5000 });
      const spaChild = await readMobileTitle();
      await page.evaluate(`window.__miradorShell.navigate('/')`);
      await waitUntil(page, `location.pathname === '/' && document.body.dataset.page === 'dir' && document.querySelectorAll('.dir-row').length > 0`, { timeout: 5000 });
      const spaDir = await readMobileTitle();
      await page.evaluate(`window.__miradorShell.navigate('/missing')`);
      await waitUntil(page, `document.querySelector('.empty-state[data-error-page="1"]') !== null`, { timeout: 5000 });
      const spaError = await readMobileTitle();
      await page.evaluate(`window.__miradorShell.navigate('/${encodeURIComponent(STRESS_NAME)}')`);
      await waitUntil(page, `document.querySelector('.crumbs .current')?.textContent === ${JSON.stringify(STRESS_NAME)}`, { timeout: 5000 });
      const spaStress = await readMobileTitle();
      t.eq('UI-02 SPA navigation updates the mobile title and hides the topbar title on every target page',
        spaInitial.titleDisplay === 'none' && spaInitial.currentText === 'doc.md'
        && spaChild.titleDisplay === 'none' && spaChild.currentText === 'child.md' && spaChild.titleText === 'child.md'
        && spaDir.titleDisplay === 'absent' && spaDir.current === null
        && spaError.titleDisplay === 'absent' && spaError.current === null
        && spaStress.titleDisplay === 'none' && spaStress.currentText === STRESS_NAME
        && spaStress.titleText === STRESS_NAME, true, JSON.stringify({ spaInitial, spaChild, spaDir, spaError, spaStress }));
      t.eq('UI-02 SPA stress file title wraps completely without horizontal overflow or overlap',
        spaStress.currentLines >= 2 && spaStress.currentNoClip && spaStress.current.right <= spaStress.crumb.right - 7.5
        && spaStress.shellTop >= spaStress.current.bottom - 0.5 && spaStress.docScrollWidth <= 391
        && near(spaStress.bar.height, 56, 0.5), true, JSON.stringify(spaStress));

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
      // F15: a component opts into the shared ripple with `data-ripple` even
      // when its class is not in the central target list.
      await page.evaluate(`(() => {
        const b = document.createElement('button');
        b.id = 'ripple-probe';
        b.type = 'button';
        b.dataset.ripple = '';
        b.textContent = 'ripple';
        b.style.cssText = 'position:fixed;left:24px;top:120px;width:88px;height:32px;z-index:9999';
        document.body.appendChild(b);
      })()`);
      const probePoint = await pointOf(page, '#ripple-probe');
      await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: probePoint.x, y: probePoint.y, id: 2, force: 1 }] });
      const optInRipple = await waitUntil(page, `document.querySelector('#ripple-probe')?.classList.contains('is-rippling') === true && document.querySelectorAll('#ripple-probe .md-ripple').length === 1`, { timeout: 1500 });
      await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.evaluate(`document.getElementById('ripple-probe')?.remove()`);
      t.eq('UI-02 an element with data-ripple opts into the shared ripple without a listed class', optInRipple, true);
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
      await waitIsland(page, 'dirrows');
      await page.waitFor(`!document.querySelector('.dir-sort-open')?.disabled`, 2000);
      const touchDir = await page.evaluate(`(() => {
        const row = Array.from(document.querySelectorAll('.dir-row')).find((el) => el.querySelector('.nm')?.textContent.includes('这是一个非常非常长'));
        const dl = row?.querySelector('.row-actions .dl:not([hidden])');
        const label = dl?.querySelector('.dl-label');
        const sortButton = document.querySelector('.dir-sort-open');
        const sortRect = sortButton?.getBoundingClientRect();
        return {
          visible: Boolean(dl && dl.getBoundingClientRect().width >= 36 && getComputedStyle(dl).opacity === '1'),
          label: label ? getComputedStyle(label).display : null,
          text: label?.textContent.trim() || '',
          toolbarDisplay: getComputedStyle(document.querySelector('.dir-toolbar')).display,
          sortVisible: Boolean(sortRect && sortRect.width >= 44 && sortRect.height >= 44 && getComputedStyle(sortButton).display === 'flex'),
          sortDisabled: sortButton?.disabled,
          sortText: sortButton?.textContent.trim() || '',
          overflow: document.documentElement.scrollWidth <= innerWidth + 1,
        };
      })()`);
      t.eq('UI-02 touch directory keeps row download actions, 下载 label and the 44px 排序 button visible without hover',
        touchDir.visible && touchDir.label === 'block' && touchDir.text === '下载' && touchDir.overflow
        && touchDir.toolbarDisplay === 'flex' && touchDir.sortVisible && touchDir.sortDisabled === false
        && touchDir.sortText === '排序', true, JSON.stringify(touchDir));
      await tapSelector(page, '.dir-sort-open');
      const touchSheetOpen = await page.waitFor(`!document.getElementById('dir-sort-sheet').hidden
        && document.getElementById('dir-sort-sheet').classList.contains('is-open')`, 2500);
      const touchSheet = await page.evaluate(`(() => {
        const sheet = document.getElementById('dir-sort-sheet');
        const title = document.getElementById('dir-sort-title')?.textContent || '';
        const rows = Array.from(sheet.querySelectorAll('.dir-radio-row')).map((el) => el.getBoundingClientRect().height);
        return { title, rows, done: sheet.querySelector('.dir-sheet-done')?.getBoundingClientRect().height || 0, overflow: document.documentElement.scrollWidth <= innerWidth + 1 };
      })()`);
      t.eq('UI-02 touch tap on 排序 opens the bottom sheet with 48px rows and 完成 button',
        touchSheetOpen && touchSheet.title === '排序' && touchSheet.rows.length === 3
        && touchSheet.rows.every((height) => height >= 48) && touchSheet.done >= 48 && touchSheet.overflow,
        true, JSON.stringify(touchSheet));
      await pressEscape(page);
      t.eq('UI-02 touch-opened sheet closes on Escape', await page.waitFor(`document.getElementById('dir-sort-sheet').hidden === true`, 2000), true);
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
      // The same resize must also recompute find/totop avoidance against the
      // custom rail; open find from the collapsed menu and verify the geometry.
      await realClick(page, '.island-more .more-btn');
      await page.mustWaitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 2000, 'mobile more panel');
      await realClick(page, '.island-more .more-panel #find-open');
      await page.mustWaitFor(`document.getElementById('find-panel')?.hidden === false`, 2000, 'mobile find panel');
      const resizedAvoid = await page.evaluate(`(() => {
        const card = document.querySelector('.content-card').getBoundingClientRect();
        const railEl = Array.from(document.querySelectorAll('.card-scrollbar')).find((el) => getComputedStyle(el).display !== 'none');
        const rail = railEl?.getBoundingClientRect();
        const find = document.querySelector('.find-panel')?.getBoundingClientRect();
        const totop = document.querySelector('.totop')?.getBoundingClientRect();
        return {
          findOpen: document.getElementById('find-panel')?.hidden === false,
          findInside: Boolean(find && rail && find.left >= card.left && find.right <= rail.left),
          totopLeft: Boolean(totop && rail && totop.right + 8 <= rail.left),
          windowY: window.scrollY,
        };
      })()`);
      t.eq('UI-02 resizing to mobile recomputes find/totop avoidance against the custom rail',
        [resizedAvoid.findOpen, resizedAvoid.findInside, resizedAvoid.totopLeft, resizedAvoid.windowY],
        [true, true, true, 0], JSON.stringify(resizedAvoid));
      await realClick(page, '#find-panel .find-close');
      await page.mustWaitFor(`document.getElementById('find-panel')?.hidden === true`, 2000, 'find panel closed');
      // A second narrow resize rebinds the already-collapsed head: opening 更多
      // afterwards must still show its actions (the inner `.page-actions` slot
      // must not stay hidden).
      await page.setViewport(360, 844);
      await waitUntil(page, `document.querySelector('.island-head').classList.contains('is-collapsed')`, 2500);
      await realClick(page, '.island-more .more-btn');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 2000);
      const moreAfterRebind = await page.evaluate(`(() => {
        const panel = document.querySelector('.island-more .more-panel');
        const actions = Array.from(panel?.querySelectorAll('.action') ?? []);
        const visible = actions.filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
        });
        return {
          count: actions.length,
          visible: visible.length,
          labels: visible.map((el) => el.textContent.trim()),
          slotHidden: panel?.querySelector('.page-actions')?.hidden === true,
          panelHeight: Math.round(panel?.getBoundingClientRect().height ?? 0),
          expanded: document.querySelector('.island-more .more-btn')?.getAttribute('aria-expanded'),
        };
      })()`);
      t.eq('UI-02 reopening 更多 after a second mobile resize keeps all seven actions visible',
        moreAfterRebind.count === 7 && moreAfterRebind.visible === 7
        && moreAfterRebind.labels.join('|') === '搜索|复制|下载|源码|导出图片|导出 PDF|导出 HTML'
        && moreAfterRebind.slotHidden === false && moreAfterRebind.panelHeight > 100
        && moreAfterRebind.expanded === 'true', true, JSON.stringify(moreAfterRebind));
      await pressEscape(page);
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === true`, 2000);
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
