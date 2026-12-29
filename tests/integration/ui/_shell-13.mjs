// UI-13: multi-root selection page, responsive breakpoints and full-name tooltip.
import { cp } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, startServer } from '../../support/harness.mjs';
import {
  moveMouse,
  noHorizontalOverflow,
  pointOf,
  realClick,
  setTouch,
  waitIsland,
  waitUntil,
} from './_shell-helpers.mjs';

const LONG_CN = '2026 年度归档与发布记录与项目资料汇总最终版';

/** Real Escape keydown/keyup (CDP rawKeyDown does not reach capture key handlers here). */
async function sendEscape(page) {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
}
const LONG_EN = 'docs-2026-annual-archive';
const ROOT_NAMES = ['文档', LONG_EN, LONG_CN, 'Design 2026', 'a_b-c.d', '设计稿'];

async function makeRoots(ctx, names) {
  const roots = [];
  for (let index = 0; index < names.length; index += 1) {
    const dir = join(ctx.fixtureTempDir, `ui13-root-${index}`);
    await cp(ctx.fixtureRoot, dir, { recursive: true });
    roots.push({ name: names[index], path: dir });
  }
  return roots;
}

function encodedName(name) {
  return encodeURIComponent(name);
}

async function gridState(page) {
  return page.evaluate(`(() => {
    const grid = document.querySelector('[data-roots-grid]');
    if (!grid) return null;
    const cs = grid ? getComputedStyle(grid) : null;
    const cards = Array.from(document.querySelectorAll('[data-root-card]'));
    return {
      count: cards.length,
      names: cards.map((card) => card.dataset.rootName || ''),
      hrefs: cards.map((card) => card.getAttribute('href') || ''),
      columns: cs ? cs.gridTemplateColumns.split(' ').filter(Boolean).length : 0,
      dataCount: grid.dataset.rootCount,
      dataColumns: grid.dataset.rootColumns,
      mainWidth: document.querySelector('.roots-main')?.getBoundingClientRect().width || 0,
      topbar: document.querySelectorAll('.topbar').length,
      nav: document.querySelectorAll('.nav-panel, #nav-toggle').length,
      app: document.querySelectorAll('.app, .shell, .content-card').length,
      appShell: document.body.hasAttribute('data-app-shell'),
      heading: document.querySelectorAll('h1').length,
      visibleHeadings: Array.from(document.querySelectorAll('h1, h2, h3, p')).filter((el) => {
        if (el.classList.contains('sr-only')) return false;
        return el.getBoundingClientRect().width > 1 && el.getBoundingClientRect().height > 1;
      }).length,
      title: document.title,
      page: document.body.dataset.page,
      islands: document.body.dataset.islands || '',
      gridScroll: Array.from(document.querySelectorAll('.roots-grid, .roots-main, .root-card')).some((el) => {
        const cs = getComputedStyle(el);
        return ['auto', 'scroll'].includes(cs.overflowY);
      }),
    };
  })()`);
}

async function tooltipState(page) {
  return page.evaluate(`(() => {
    const tip = document.querySelector('[data-roots-tooltip]');
    if (!tip) return { exists: false };
    const rect = tip.getBoundingClientRect();
    const cs = getComputedStyle(tip);
    return {
      exists: true,
      hidden: tip.hidden,
      text: tip.textContent || '',
      parentIsBody: tip.parentElement === document.body,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      pointerEvents: cs.pointerEvents,
      ariaHidden: tip.getAttribute('aria-hidden'),
      role: tip.getAttribute('role'),
      placement: tip.dataset.placement || '',
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
    };
  })()`);
}

async function cardStyles(page, index) {
  return page.evaluate(`(() => {
    const card = document.querySelectorAll('[data-root-card]')[${index}];
    const style = card.style;
    const bg = card.querySelector('.root-card-bg');
    const folder = card.querySelector('.root-card-folder');
    const folderStyle = getComputedStyle(folder, '::before');
    return {
      tilt: style.getPropertyValue('--root-tilt'),
      hue: style.getPropertyValue('--root-hue'),
      bleedX: style.getPropertyValue('--root-bleed-x'),
      bleedY: style.getPropertyValue('--root-bleed-y'),
      cardBg: getComputedStyle(card).backgroundImage,
      bgImage: bg ? getComputedStyle(bg).backgroundImage : '',
      bgColor: bg ? getComputedStyle(bg).backgroundColor : '',
      cardColor: getComputedStyle(card).backgroundColor,
      folderClass: folder?.className || '',
      folderIcon: folder?.getAttribute('data-icon') || '',
      folderFill: folder ? getComputedStyle(folder).fontVariationSettings : '',
      folderPseudoContent: folderStyle.content,
      folderFont: folder ? getComputedStyle(folder).fontFamily : '',
      enterAria: card.querySelector('.root-card-enter')?.getAttribute('aria-hidden') || '',
      folderAria: folder?.getAttribute('aria-hidden') || '',
      nameText: card.querySelector('.root-card-name')?.textContent || '',
      nameWidth: card.querySelector('.root-card-name')?.getBoundingClientRect().width || 0,
      cardHeight: card.getBoundingClientRect().height,
      cardOverflow: getComputedStyle(card).overflow,
    };
  })()`);
}


export async function runUi13(t, ctx) {
  const roots6 = await makeRoots(ctx, ROOT_NAMES);
  const roots2 = roots6.slice(0, 2);

  // ---------- HTTP/SSR contract ----------
  await (async () => {
    const server = await startServer({ roots: roots2, noSettings: true });
    try {
      const page = await fetchText(`${server.url}/`);
      const html = page.text;
      t.eq('UI-13 / answers 200 HTML for a multi-root profile', [page.status, (page.headers.get('content-type') || '').startsWith('text/html')], [200, true]);
      t.eq('UI-13 selection page is no-store with strict CSP', [page.headers.get('cache-control'), page.headers.get('x-content-type-options'), /script-src 'nonce-/.test(page.headers.get('content-security-policy') || '')], ['no-store', 'nosniff', true]);
      t.eq('UI-13 selection page has no application shell, topbar, nav or visible title',
        [html.includes('data-page="roots"'), html.includes('data-app-shell'), html.includes('class="topbar"'), html.includes('id="nav-panel"'), html.includes('content-card'), html.includes('<h1 class="sr-only" id="roots-heading">选择目录</h1>')],
        [true, false, false, false, false, true]);
      t.eq('UI-13 selection page title is 选择目录 · mirador', html.includes('<title>选择目录 · mirador</title>'), true);
      t.eq('UI-13 selection page mounts appearance and roots islands', html.includes('data-islands="appearance roots"'), true);
      const names = [...html.matchAll(/data-root-name="([^"]*)"/g)].map((match) => match[1]);
      const hrefs = [...html.matchAll(/<a class="root-card" href="([^"]*)"/g)].map((match) => match[1]);
      t.eq('UI-13 server renders roots in declaration order with encoded links',
        [names, hrefs],
        [ROOT_NAMES.slice(0, 2), [`/${encodedName(ROOT_NAMES[0])}/`, `/${encodedName(ROOT_NAMES[1])}/`]]);
      t.eq('UI-13 server cards hide the folder and enter pill from assistive tech',
        [html.includes('root-card-folder'), html.includes('data-icon="folder"'), html.includes('class="root-card-enter" aria-hidden="true"')],
        [true, true, true]);
      t.eq('UI-13 server card styles contain no gradient', /style="[^"]*gradient/i.test(html), false);
      const doc = await fetch(`${server.url}/`, { headers: { 'X-Mirador-Page': '1', accept: 'application/json' } });
      const payload = await doc.json();
      t.eq('UI-13 X-Mirador-Page on / returns a native document instruction', [doc.status, payload], [200, { kind: 'document', status: 200 }]);
      t.includes('UI-13 selection-page document instruction sets the shell bypass cookie', doc.headers.get('set-cookie') || '', 'mirador_shell_bypass=');
    } finally {
      await server.stop();
    }
  })();

  // ---------- Single-root profiles never show the selection page ----------
  await (async () => {
    const server = await startServer({ roots: [roots2[0]], noSettings: true });
    try {
      const page = await fetchText(`${server.url}/`);
      t.eq('UI-13 single-root / remains a directory page, not a selection page',
        [page.status, page.text.includes('data-page="dir"'), page.text.includes('data-roots-grid'), page.text.includes('data-page="roots"')],
        [200, true, false, false]);
    } finally {
      await server.stop();
    }
  })();

  // ---------- 2/3/4-root geometry ----------
  for (const count of [2, 3, 4]) {
    const server = await startServer({ roots: roots6.slice(0, count), noSettings: true });
    try {
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/`);
        await waitIsland(page, 'roots');
        const state = await gridState(page);
        t.eq(`UI-13 ${count} roots at 1440 use ${count === 2 || count === 4 ? 'two' : 'three'} columns`,
          [state.count, state.dataCount, state.dataColumns, state.columns],
          [count, String(count), count === 2 || count === 4 ? 'two' : 'three', count === 2 || count === 4 ? 2 : 3]);
        t.eq(`UI-13 ${count} roots keep the selection page free of chrome and horizontal overflow`,
          [state.topbar, state.nav, state.app, state.appShell, state.gridScroll, await noHorizontalOverflow(page)],
          [0, 0, 0, false, false, true]);
      });
    } finally {
      await server.stop();
    }
  }

  // ---------- Main six-root desktop scenarios ----------
  const server6 = await startServer({ roots: roots6, noSettings: true });
  try {
    const base = server6.url;
    const page0 = await ctx.browser.openPage();
    try {
      await page0.setViewport(1440, 900);
      await page0.goto(`${base}/`);
      await waitIsland(page0, 'roots');
      const state = await gridState(page0);
      t.eq('UI-13 six roots render in declaration order with encoded links',
        [state.count, state.names, state.hrefs],
        [6, ROOT_NAMES, ROOT_NAMES.map((name) => `/${encodedName(name)}/`)]);

      t.eq('UI-13 six roots use a three-column grid inside a 1200px bounded main',
        [state.columns, state.dataColumns, state.mainWidth <= 1200.5 && state.mainWidth >= 1000],
        [3, 'three', true]);
      t.eq('UI-13 selection page has no app shell/topbar/nav/content-card and no visible heading',
        [state.topbar, state.nav, state.app, state.appShell, state.heading, state.visibleHeadings, state.title, state.page],
        [0, 0, 0, false, 1, 0, '选择目录 · mirador', 'roots']);
      t.eq('UI-13 selection page islands include appearance and roots', state.islands.split(' ').sort(), ['appearance', 'roots']);
      const registry = await page0.evaluate(`(() => ({
        length: window.__miradorIslands?.registry?.length || 0,
        mounted: window.__miradorIslands?.mounted || [],
        errors: window.__miradorIslands?.errors || [],
      }))()`);
      t.eq('UI-13 roots/appearance mount through the 18-island registry without errors',
        [registry.length, registry.mounted.includes('roots'), registry.mounted.includes('appearance'), registry.errors],
        [18, true, true, []]);

      const styles = await cardStyles(page0, 2);
      const tilt = Number.parseFloat(styles.tilt);
      const hue = Number.parseFloat(styles.hue);
      const bleedX = Number.parseFloat(styles.bleedX);
      const bleedY = Number.parseFloat(styles.bleedY);
      t.eq('UI-13 card derives hue/tilt/bleed deterministically within prototype ranges',
        [tilt >= -20.01 && tilt <= -7.99, hue >= -40.01 && hue <= 40.01, bleedX >= 5.99 && bleedX <= 14.01, bleedY >= 19.99 && bleedY <= 31.01],
        [true, true, true, true]);
      t.eq('UI-13 card background is solid tonal (no gradient) with a clipped filled folder',
        [styles.cardBg, styles.bgImage, styles.cardOverflow.includes('hidden'), styles.folderClass.includes('icon--filled'), styles.folderIcon, styles.folderFill.includes('"FILL" 1'), styles.enterAria, styles.folderAria],
        ['none', 'none', true, true, 'folder', true, 'true', 'true']);
      t.eq('UI-13 folder uses the embedded Material Symbols icon font', /Material Symbols/i.test(styles.folderFont), true);
      const longNameStyle = await cardStyles(page0, 2);
      await page0.reload();
      await waitIsland(page0, 'roots');
      const afterReload = await cardStyles(page0, 2);
      t.eq('UI-13 root-name derived visuals are stable across reloads',
        [afterReload.tilt, afterReload.hue, afterReload.bleedX, afterReload.bleedY, afterReload.nameText],
        [longNameStyle.tilt, longNameStyle.hue, longNameStyle.bleedX, longNameStyle.bleedY, LONG_CN]);

      // Desktop truncation: the 24-character Chinese name is clamped to two lines.
      const clamp = await page0.evaluate(`(() => {
        const el = document.querySelectorAll('[data-root-card]')[2].querySelector('.root-card-name');
        const cs = getComputedStyle(el);
        return {
          lineClamp: cs.webkitLineClamp || cs.getPropertyValue('-webkit-line-clamp'),
          overflow: cs.overflow,
          textOverflow: cs.textOverflow,
        };
      })()`);
      // Whether the fixture text actually overflows depends on the installed
      // CJK font; the clamp + ellipsis declarations are the invariant.
      t.eq('UI-13 desktop long root name is clamped to two lines with ellipsis',
        [clamp.lineClamp, clamp.overflow.includes('hidden'), clamp.textOverflow.includes('ellipsis')],
        ['2', true, true]);

      // The link's accessible name is just the root name: there is no
      // aria-label override and every decorative child is hidden from AT.
      const ax = await page0.evaluate(`(() => Array.from(document.querySelectorAll('[data-root-card]')).map((card) => ({
        name: card.querySelector('.root-card-name')?.textContent || '',
        ariaLabel: card.getAttribute('aria-label'),
        enterHidden: card.querySelector('.root-card-enter')?.getAttribute('aria-hidden'),
        folderHidden: card.querySelector('.root-card-folder')?.getAttribute('aria-hidden'),
        chevronHidden: card.querySelector('.root-card-chevron')?.getAttribute('aria-hidden'),
      })))()`);
      t.eq('UI-13 each root link exposes only its root name to assistive technology',
        ax,
        ROOT_NAMES.map((name) => ({ name, ariaLabel: null, enterHidden: 'true', folderHidden: 'true', chevronHidden: 'true' })));

      // ---------- Desktop tooltip ----------
      let point = await pointOf(page0, '[data-root-card]', 2);
      await moveMouse(page0, point.x, point.y);
      await waitUntil(page0, `document.querySelector('[data-roots-tooltip]') && !document.querySelector('[data-roots-tooltip]').hidden`, { timeout: 2000 });
      let tip = await tooltipState(page0);
      t.eq('UI-13 hovering a long root shows its full name in a body-level Material tooltip',
        [tip.hidden, tip.text, tip.parentIsBody, tip.role, tip.ariaHidden],
        [false, LONG_CN, true, 'tooltip', 'true']);
      t.eq('UI-13 tooltip is outside the clipped card and clamped within the viewport',
        [tip.pointerEvents, tip.left >= 0, tip.right <= tip.viewportWidth + 0.5, tip.top >= 0, tip.bottom <= tip.viewportHeight + 0.5, tip.bottom <= point.y + 1],
        ['none', true, true, true, true, true]);

      // Short names also show the tooltip.
      point = await pointOf(page0, '[data-root-card]', 0);
      await moveMouse(page0, point.x, point.y);
      await waitUntil(page0, `document.querySelector('[data-roots-tooltip]')?.textContent === ${JSON.stringify(ROOT_NAMES[0])}`, { timeout: 2000 });
      tip = await tooltipState(page0);
      t.eq('UI-13 short root names also show the full-name tooltip on hover', [tip.hidden, tip.text], [false, ROOT_NAMES[0]]);
      await moveMouse(page0, 3, 3);
      await waitUntil(page0, `document.querySelector('[data-roots-tooltip]')?.hidden === true`, { timeout: 2000 });
      tip = await tooltipState(page0);
      t.eq('UI-13 pointer leave hides the tooltip', tip.hidden, true);

      // Keyboard focus shows it; Escape/blur hide it.
      await page0.evaluate(`document.querySelectorAll('[data-root-card]')[1].focus()`);
      await waitUntil(page0, `document.querySelector('[data-roots-tooltip]')?.textContent === ${JSON.stringify(LONG_EN)} && !document.querySelector('[data-roots-tooltip]').hidden`, { timeout: 2000 });
      tip = await tooltipState(page0);
      t.eq('UI-13 keyboard focus shows the full name tooltip for a truncated English name', [tip.hidden, tip.text], [false, LONG_EN]);
      await sendEscape(page0);
      await waitUntil(page0, `document.querySelector('[data-roots-tooltip]')?.hidden === true`, { timeout: 2000 });
      tip = await tooltipState(page0);
      t.eq('UI-13 Escape hides the tooltip', tip.hidden, true);

      await page0.evaluate(`document.querySelectorAll('[data-root-card]')[1].focus()`);
      await waitUntil(page0, `document.querySelector('[data-roots-tooltip]')?.hidden === false`, { timeout: 2000 });
      await page0.evaluate(`document.activeElement?.blur()`);
      await waitUntil(page0, `document.querySelector('[data-roots-tooltip]')?.hidden === true`, { timeout: 2000 });
      tip = await tooltipState(page0);
      t.eq('UI-13 blur hides the focus tooltip', tip.hidden, true);

      // Scroll and resize close an open tooltip; a shorter viewport makes the page scroll.
      await page0.setViewport(1440, 600);
      await page0.evaluate(`document.activeElement?.blur(); window.scrollTo(0, 0); document.querySelectorAll('[data-root-card]')[0].focus()`);
      await waitUntil(page0, `document.querySelector('[data-roots-tooltip]')?.hidden === false`, { timeout: 2000 });
      const scrollable = await page0.evaluate('document.scrollingElement.scrollHeight > innerHeight + 20');
      t.eq('UI-13 desktop page can scroll vertically when the viewport is short', scrollable, true);
      await page0.evaluate('window.scrollBy(0, 120)');
      await waitUntil(page0, `document.querySelector('[data-roots-tooltip]')?.hidden === true`, { timeout: 2000 });
      tip = await tooltipState(page0);
      t.eq('UI-13 scrolling hides the tooltip', tip.hidden, true);
      await page0.evaluate('window.scrollTo(0, 0)');
      await page0.evaluate(`document.activeElement?.blur(); document.querySelectorAll('[data-root-card]')[0].focus()`);
      await waitUntil(page0, `document.querySelector('[data-roots-tooltip]')?.hidden === false`, { timeout: 2000 });
      await page0.setViewport(1440, 700);
      await waitUntil(page0, `document.querySelector('[data-roots-tooltip]')?.hidden === true`, { timeout: 2000 });
      tip = await tooltipState(page0);
      t.eq('UI-13 window resize hides the tooltip', tip.hidden, true);

      // ---------- Desktop breakpoints ----------
      await page0.setViewport(1440, 900);
      await page0.goto(`${base}/`);
      await waitIsland(page0, 'roots');
      for (const [width, expectedColumns] of [[1920, 3], [1440, 3], [1024, 3], [768, 3], [760, 3], [759, 2], [641, 2], [640, 1], [390, 1], [320, 1]]) {
        await page0.setViewport(width, 900);
        await page0.waitFor(`getComputedStyle(document.querySelector('[data-roots-grid]')).gridTemplateColumns.split(' ').length === ${expectedColumns}`, 2000);
        const current = await page0.evaluate(`(() => {
          const grid = document.querySelector('[data-roots-grid]');
          const main = document.querySelector('.roots-main').getBoundingClientRect();
          return {
            columns: getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length,
            overflow: document.documentElement.scrollWidth <= innerWidth + 1,
            mainWidth: main.width,
          };
        })()`);
        t.eq(`UI-13 at ${width}px the six-root grid has ${expectedColumns} column(s) and no horizontal overflow`,
          [current.columns, current.overflow, current.mainWidth <= 1200.5], [expectedColumns, true, true]);
      }

      // ---------- Mobile / touch ----------
      await page0.setViewport(390, 844);
      await setTouch(page0, true);
      await page0.goto(`${base}/`);
      await waitIsland(page0, 'roots');
      const mobile = await page0.evaluate(`(() => {
        const cards = Array.from(document.querySelectorAll('[data-root-card]'));
        const name = cards[2].querySelector('.root-card-name');
        const shortName = cards[0].querySelector('.root-card-name');
        const cs = getComputedStyle(name);
        const rects = cards.map((card) => card.getBoundingClientRect());
        return {
          columns: getComputedStyle(document.querySelector('[data-roots-grid]')).gridTemplateColumns.split(' ').filter(Boolean).length,
          text: name.textContent,
          lineClamp: cs.webkitLineClamp || cs.getPropertyValue('-webkit-line-clamp'),
          textOverflow: cs.textOverflow,
          overflow: cs.overflow,
          longHeight: rects[2].height,
          shortHeight: rects[0].height,
          longNameHeight: name.getBoundingClientRect().height,
          shortNameHeight: shortName.getBoundingClientRect().height,
          cardMaxHeight: getComputedStyle(cards[2]).maxHeight,
          cardContentFits: cards[2].scrollHeight <= cards[2].clientHeight + 1,
          nameClipped: name.scrollWidth > name.clientWidth + 1,
          pageScrolls: document.scrollingElement.scrollHeight > innerHeight + 20,
          innerScroll: Array.from(document.querySelectorAll('.roots-main, .roots-grid, .root-card')).some((el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowY)),
          htmlOverflowY: getComputedStyle(document.documentElement).overflowY,
          horizontal: document.documentElement.scrollWidth <= innerWidth + 1,
          whiteSpace: cs.whiteSpace,
          overflowWrap: cs.overflowWrap,
          tooltipExists: Boolean(document.querySelector('[data-roots-tooltip]')),
          tooltipHidden: document.querySelector('[data-roots-tooltip]')?.hidden ?? null,
        };
      })()`);
      t.eq('UI-13 mobile uses one column, full wrapping names, growing cards and no clipping',
        [mobile.columns, mobile.text, mobile.lineClamp, mobile.textOverflow.includes('ellipsis'), mobile.overflow.includes('hidden'), mobile.nameClipped],
        [1, LONG_CN, 'none', false, false, false]);
      // Wrapping is allowed (white-space normal + overflow-wrap anywhere) and
      // the name is never clipped; the line count depends on the CJK font.
      t.eq('UI-13 mobile long name wraps fully without a fixed card height and the page scrolls as a whole',
        [mobile.cardMaxHeight, mobile.cardContentFits, mobile.longHeight >= mobile.shortHeight, mobile.pageScrolls, mobile.innerScroll, ['auto', 'visible'].includes(mobile.htmlOverflowY), mobile.horizontal, mobile.whiteSpace, mobile.overflowWrap],
        ['none', true, true, true, false, true, true, 'normal', 'anywhere']);
      // Touch never shows the tooltip, even when the card receives focus programmatically.
      await page0.evaluate(`document.querySelectorAll('[data-root-card]')[2].focus()`);
      await page0.waitFor('document.activeElement?.dataset.rootName === "2026 年度归档与发布记录与项目资料汇总最终版"', 1000);
      await new Promise((resolve) => setTimeout(resolve, 150));
      tip = await tooltipState(page0);
      t.eq('UI-13 touch/mobile never shows the tooltip', [tip.exists, tip.hidden], [true, true]);
      // Tapping the long root navigates to that root, then home returns to selection.
      point = await pointOf(page0, '[data-root-card]', 2);
      await page0.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y, id: 1, force: 1 }] });
      await page0.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await waitUntil(page0, `location.pathname === ${JSON.stringify(`/${encodedName(LONG_CN)}/`)}`, { timeout: 4000 });
      t.includes('UI-13 tapping a mobile root opens that root page', await page0.evaluate('location.pathname'), `/${encodedName(LONG_CN)}/`);
      await setTouch(page0, false);

      // ---------- Reduced motion ----------
      await page0.setViewport(1440, 900);
      await page0.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await page0.goto(`${base}/`);
      await waitIsland(page0, 'roots');
      const reduced = await page0.evaluate(`(() => {
        const card = document.querySelectorAll('[data-root-card]')[2];
        const cs = getComputedStyle(card);
        return { transition: cs.transitionDuration, animation: cs.animationName, duration: cs.transitionDuration.split(',').every((part) => part.trim() === '0s') };
      })()`);
      t.eq('UI-13 prefers-reduced-motion disables card transitions', [reduced.duration, reduced.animation], [true, 'none']);
      await page0.send('Emulation.setEmulatedMedia', { features: [] });

      // ---------- Appearance popover and theme/palette persistence ----------
      const beforeTheme = await cardStyles(page0, 2);
      await realClick(page0, '#appearance-toggle');
      await page0.waitFor(`document.getElementById('appearance-pop') && !document.getElementById('appearance-pop').hidden`, 2000);
      const popState = await page0.evaluate(`(() => ({
        open: !document.getElementById('appearance-pop').hidden,
        palettes: document.querySelectorAll('[data-palette-opt]').length,
        themes: document.querySelectorAll('[data-theme-opt]').length,
        expanded: document.getElementById('appearance-toggle').getAttribute('aria-expanded'),
        rect: (() => { const r = document.getElementById('appearance-pop').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, viewportWidth: innerWidth, viewportHeight: innerHeight }; })(),
      }))()`);
      t.eq('UI-13 appearance popover opens with six palettes, three theme choices and stays in viewport',
        [popState.open, popState.palettes, popState.themes, popState.expanded, popState.rect.left >= 0, popState.rect.right <= popState.rect.viewportWidth + 0.5, popState.rect.top >= 0, popState.rect.bottom <= popState.rect.viewportHeight + 0.5],
        [true, 6, 3, 'true', true, true, true, true]);
      await realClick(page0, '[data-palette-opt="moss"]');
      await realClick(page0, '[data-theme-opt="dark"]');
      await waitUntil(page0, `document.documentElement.dataset.palette === 'moss' && document.documentElement.dataset.theme === 'dark'`, { timeout: 2000 });
      const afterTheme = await cardStyles(page0, 2);
      t.eq('UI-13 palette/theme selection recolours the root cards', [afterTheme.bgColor !== beforeTheme.bgColor || afterTheme.cardColor !== beforeTheme.cardColor, afterTheme.cardBg], [true, 'none']);
      await sendEscape(page0);
      await waitUntil(page0, `document.getElementById('appearance-pop')?.hidden === true`, { timeout: 2000 });
      const closed = await page0.evaluate(`({ hidden: document.getElementById('appearance-pop').hidden, focus: document.activeElement?.id || '' })`);
      t.eq('UI-13 Escape closes the appearance popover and returns focus to the toggle', [closed.hidden, closed.focus], [true, 'appearance-toggle']);
      await page0.reload();
      await waitIsland(page0, 'roots');
      const persisted = await page0.evaluate(`({ palette: document.documentElement.dataset.palette, theme: document.documentElement.dataset.theme, storedPalette: localStorage.getItem('mirador-palette'), storedTheme: localStorage.getItem('mirador-theme') })`);
      t.eq('UI-13 palette and dark theme persist across reloads on the selection page',
        [persisted.palette, persisted.theme, persisted.storedPalette, persisted.storedTheme], ['moss', 'dark', 'moss', 'dark']);
      const persistedStyle = await cardStyles(page0, 2);
      t.eq('UI-13 persisted dark theme keeps the card solid (no gradient)', persistedStyle.cardBg, 'none');

      // ---------- Enter a root and return home ----------
      await page0.setViewport(1440, 900);
      await page0.goto(`${base}/`);
      await waitIsland(page0, 'roots');
      await realClick(page0, '[data-root-card]', 0);
      await waitUntil(page0, `location.pathname === ${JSON.stringify(`/${encodedName(ROOT_NAMES[0])}/`)} && Boolean(document.querySelector('.topbar'))`, { timeout: 5000 });
      t.includes('UI-13 clicking a root island enters its directory', await page0.evaluate('location.pathname'), `/${encodedName(ROOT_NAMES[0])}/`);
      const rootState = await page0.evaluate(`(() => ({
        page: document.body.dataset.page,
        title: document.title,
        currentPath: document.body.dataset.currentPath,
        rootPrefix: document.body.dataset.rootPrefix,
        navApi: document.body.dataset.navApi,
        topbar: Boolean(document.querySelector('.topbar')),
        dirRows: document.querySelectorAll('.dir-row').length,
        navRoot: document.getElementById('nav-panel')?.dataset.root || '',
        brandHref: document.querySelector('.topbar a.brand')?.getAttribute('href') || '',
        backLabel: document.getElementById('roots-back')?.getAttribute('aria-label') || '',
      }))()`);
      t.eq('UI-13 root page exposes the root context to the shell and lists the fixture files',
        [rootState.page, rootState.currentPath, rootState.rootPrefix, rootState.navApi, rootState.topbar, rootState.dirRows >= 2, rootState.navRoot, rootState.brandHref, rootState.backLabel],
        ['dir', '', `/${encodedName(ROOT_NAMES[0])}/`, `/${encodedName(ROOT_NAMES[0])}/_nav`, true, true, ROOT_NAMES[0], `/${encodedName(ROOT_NAMES[0])}/`, '返回目录页']);
      await realClick(page0, '.topbar a.brand');
      t.eq('UI-13 the root page home button stays on the root home',
        await page0.evaluate('location.pathname'), `/${encodedName(ROOT_NAMES[0])}/`);
      await realClick(page0, '#roots-back');
      await waitUntil(page0, `location.pathname === '/' && document.body.dataset.page === 'roots' && Boolean(document.querySelector('[data-roots-grid]'))`, { timeout: 5000 });
      const home = await gridState(page0);
      t.eq('UI-13 the roots-back button returns to the selection page via native navigation',
        [await page0.evaluate('location.pathname'), home.page, home.count, home.appShell], ['/', 'roots', 6, false]);
    } finally {
      await page0.close();
    }
  } finally {
    await server6.stop();
  }
}
