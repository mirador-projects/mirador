// UI-01: page shell, top bar, breadcrumbs, main island and PageHead.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, withServer } from '../../support/harness.mjs';
import {
  islandHeadState, moveMouse, near, pointOf, pressEscape, realClick, setTouch, shellGeometry, waitIsland, waitTocSettled, waitUntil,
} from './_shell-helpers.mjs';

const STRESS_NAME = 'src_04_copy_download_minimap_scroll_and_line_target_with_extra_context_for_mobile_title_wrapping_stress_test.rs';

function actionLabels(state) {
  return state ? state.actions.map((action) => action.label) : [];
}

export async function runUi01(t, ctx) {
  const root = ctx.fixtureRoot;

  await withServer({ root, unitName: 'ui-shell' }, async (server) => {
    // Real long source name for the desktop title tooltip (truncated at 420px).
    await writeFile(join(root, STRESS_NAME), `${Array.from({ length: 220 }, (_, index) => `// filler line ${index + 1}`).join('\n')}\nfn main() {}\n`);
    // ---------- HTTP head/CSP/asset contract ----------
    const doc = await fetchText(`${server.url}/plain.md`);
    t.eq('UI-01 doc page answers 200 HTML', doc.status === 200 && (doc.headers.get('content-type') || '').startsWith('text/html'), true);
    t.eq('UI-01 HTML shell responses are no-store with nosniff', doc.headers.get('cache-control') === 'no-store' && doc.headers.get('x-content-type-options') === 'nosniff', true);
    const text = doc.text;
    const head = text.slice(text.indexOf('<head>'), text.indexOf('</head>') + 7);
    t.eq('UI-01 html starts in the js shell with default tide palette',
      text.startsWith('<!doctype html><html lang="zh-CN" class="js" data-palette="tide">'), true);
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
    t.eq('UI-01 boot script whitelists all six palettes and validates stored theme',
      ["'tide'", "'fog'", "'moss'", "'clay'", "'dusk'", "'rose'"].every((id) => head.includes(`p===${id}`))
      && head.includes("else{d.dataset.palette='tide';}")
      && head.includes("if(t==='light'||t==='dark'){d.dataset.theme=t;d.dataset.themeMode=t;}"), true);

    const snippet = await fetchText(`${server.url}/snippet.md`);
    const plainNoHighlight = !text.includes('highlight.css') && !text.includes('highlight.js');
    const snippetHighlight = snippet.text.indexOf('highlight.css') > snippet.text.indexOf('markdown.css')
      && snippet.text.indexOf('highlight.css') < snippet.text.indexOf('app.css')
      && snippet.text.indexOf('highlight.js') > snippet.text.indexOf('app.js');
    t.eq('UI-01 highlight assets load only when rendered content has code', plainNoHighlight && snippetHighlight, true);
    const dirHtml = await fetchText(`${server.url}/`);
    const missingHtml = await fetchText(`${server.url}/missing`);
    t.eq('UI-01 directory and error pages skip highlight assets',
      !dirHtml.text.includes('highlight.js') && !missingHtml.text.includes('highlight.js'), true);

    // ---------- Browser contract ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(1600, 900);
      await page.goto(`${server.url}/plain.md`);
      t.eq('UI-01 boot script runs: js shell is ready and islands mount',
        await page.waitFor(`document.documentElement.classList.contains('js') && document.documentElement.dataset.islandsReady === 'ready'`, 5000), true);
      t.eq('UI-01 document keeps the js shell class after boot',
        await page.evaluate(`document.documentElement.classList.contains('js')`), true);
      t.eq('UI-01 TOC island mounts over the server-rendered TOC slot', await waitTocSettled(page), true);

      const topbar = await page.evaluate(`(() => {
        const bar = document.querySelector('.topbar');
        const r = bar.getBoundingClientRect();
        const brand = bar.querySelector('.brand');
        const brandRect = brand.getBoundingClientRect();
        const title = bar.querySelector('.topbar-title');
        const titleRect = title.getBoundingClientRect();
        const children = Array.from(bar.children).map((el) => el.className || el.id);
        const toggle = document.getElementById('appearance-toggle');
        const instance = document.getElementById('instance-toggle');
        return {
          left: r.left, right: r.right, top: r.top, position: getComputedStyle(bar).position,
          brandText: brand.textContent.trim(), brandLabel: brand.getAttribute('aria-label'),
          brandIcon: brand.querySelector('.icon')?.dataset.icon || '',
          brandTip: brand.getAttribute('data-tip') || '',
          titleText: title.querySelector('h1')?.textContent || '',
          titleCenter: (titleRect.left + titleRect.right) / 2,
          children,
          searchTrigger: (() => {
            const b = document.getElementById('gs-trigger');
            const actions = document.querySelector('.topbar-actions');
            const order = actions ? Array.from(actions.children).map((el) => el.id || el.className) : [];
            return b ? { label: b.getAttribute('aria-label'), tip: b.getAttribute('data-tip'), icon: b.querySelector('.icon')?.dataset.icon || '', expanded: b.getAttribute('aria-expanded'), order } : null;
          })(),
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
        && topbar.brandText === '' && topbar.brandLabel === '返回首页' && topbar.brandIcon === 'house'
        && topbar.brandTip === '返回首页' && !topbar.brandHasImage
        && topbar.appearancePaletteOpts === 6 && topbar.appearanceThemeOpts === 3, true);
      t.eq('UI-01 topbar title is the centered filename and favicon is empty data URL',
        topbar.titleText === 'plain.md' && near(topbar.titleCenter, 800, 2)
        && topbar.favicon === 'data:,', true);
      t.eq('UI-01 topbar is sticky at 12px and spans the app width',
        topbar.position === 'sticky' && near(topbar.left, 16, 1) && near(topbar.right, 1584, 1) && near(topbar.top, 12, 1), true);
      t.eq('UI-01 topbar exposes the global search trigger before appearance and keeps appearance controls',
        topbar.searchTrigger?.label === '搜索' && topbar.searchTrigger?.icon === 'search'
        && topbar.searchTrigger?.expanded === 'false'
        && topbar.searchTrigger?.order[0] === 'gs-trigger'
        && topbar.searchTrigger.order.indexOf('gs-trigger') < topbar.searchTrigger.order.indexOf('appearance-wrap')
        && topbar.appearanceControls === 'appearance-pop'
        && topbar.appearanceExpanded === 'false', true);
      t.eq('UI-01 instance info renders runtime unit when available', topbar.instancePresent, true);

      // ---------- PC topbar title tooltip: only while actually truncated ----------
      const titleHoverState = () => page.evaluate(`(() => {
        const host = document.querySelector('.topbar-title');
        const tip = document.querySelector('[data-title-tooltip]');
        const bar = document.querySelector('.topbar');
        if (!host) return null;
        const r = host.getBoundingClientRect();
        const h1 = host.querySelector('h1');
        const tr = tip?.getBoundingClientRect();
        const cs = tip ? getComputedStyle(tip) : null;
        return {
          x: r.left + r.width / 2, y: r.top + r.height / 2, barBottom: bar.getBoundingClientRect().bottom,
          truncated: h1.scrollWidth > h1.clientWidth, titleText: h1.textContent,
          exists: Boolean(tip), hidden: tip?.hidden ?? null, text: tip?.textContent || '',
          parentIsBody: tip?.parentElement === document.body, role: tip?.getAttribute('role'),
          ariaHidden: tip?.getAttribute('aria-hidden'), placement: tip?.dataset.placement || '',
          pointerEvents: cs?.pointerEvents, whiteSpace: cs?.whiteSpace, overflowWrap: cs?.overflowWrap,
          lineHeight: cs ? Number.parseFloat(cs.lineHeight) : 0, maxWidth: cs?.maxWidth || '',
          width: tr?.width || 0, height: tr?.height || 0, left: tr?.left || 0, right: tr?.right || 0,
          top: tr?.top || 0, viewportWidth: innerWidth,
        };
      })()`);
      await page.goto(`${server.url}/plain.md`);
      await waitIsland(page, 'scrollbar');
      const shortTitle = await titleHoverState();
      await moveMouse(page, shortTitle.x, shortTitle.y);
      await page.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
      const shortHover = await titleHoverState();
      t.eq('UI-01 hovering an untruncated topbar title shows no tooltip',
        shortTitle.truncated === false && shortHover.exists === true && shortHover.hidden === true, true, JSON.stringify({ shortTitle, shortHover }));

      await page.goto(`${server.url}/${encodeURIComponent(STRESS_NAME)}`);
      await waitIsland(page, 'scrollbar');
      const longTitle = await titleHoverState();
      await moveMouse(page, longTitle.x, longTitle.y);
      await waitUntil(page, `document.querySelector('[data-title-tooltip]')?.hidden === false`, { timeout: 2000 });
      const longHover = await titleHoverState();
      const maxWidthPx = Number.parseFloat(longHover.maxWidth);
      const titleLines = longHover.height > 0 ? longHover.height / longHover.lineHeight : 0;
      t.eq('UI-01 truncated topbar title hover shows the full file name in a body-level tooltip below the bar',
        longTitle.truncated === true && longHover.hidden === false && longHover.text === STRESS_NAME
        && longHover.parentIsBody && longHover.role === 'tooltip' && longHover.ariaHidden === 'true'
        && longHover.pointerEvents === 'none' && longHover.placement === 'bottom'
        && longHover.top >= longHover.barBottom - 0.5 && longHover.top > longTitle.y, true, JSON.stringify({ longTitle, longHover }));
      t.eq('UI-01 title tooltip keeps a 360–420px max width, wraps the long name and clamps inside the viewport',
        maxWidthPx >= 360 && maxWidthPx <= 420 && longHover.width <= maxWidthPx + 1
        && longHover.whiteSpace === 'normal' && longHover.overflowWrap === 'anywhere'
        && titleLines >= 2 && longHover.left >= 0 && longHover.right <= longHover.viewportWidth + 0.5, true,
        JSON.stringify({ maxWidthPx, titleLines, left: longHover.left, right: longHover.right }));
      await pressEscape(page);
      t.eq('UI-01 Escape hides the title tooltip', await waitUntil(page, `document.querySelector('[data-title-tooltip]')?.hidden === true`, { timeout: 2000 }), true);
      await moveMouse(page, 3, 3);
      await moveMouse(page, longTitle.x, longTitle.y);
      await waitUntil(page, `document.querySelector('[data-title-tooltip]')?.hidden === false`, { timeout: 2000 });
      await moveMouse(page, 3, 3);
      t.eq('UI-01 pointer leave hides the title tooltip', await waitUntil(page, `document.querySelector('[data-title-tooltip]')?.hidden === true`, { timeout: 2000 }), true);
      const showTitleTip = async () => {
        const state = await titleHoverState();
        await moveMouse(page, 3, 3);
        await moveMouse(page, state.x, state.y);
        const shown = await waitUntil(page, `document.querySelector('[data-title-tooltip]')?.hidden === false`, { timeout: 2000 });
        return { shown, state };
      };
      // Scrolling the scroll container closes the bubble.
      const scrollShown = await showTitleTip();
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 160`);
      const scrollHidden = await waitUntil(page, `document.querySelector('[data-title-tooltip]')?.hidden === true`, { timeout: 2000 });
      t.eq('UI-01 scrolling the content card hides the title tooltip',
        [scrollShown.shown, scrollHidden, await page.evaluate(`document.querySelector('.content-card').scrollTop > 0`)], [true, true, true]);
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 0`);
      // Resizing the window closes the bubble.
      const resizeShown = await showTitleTip();
      await page.setViewport(1500, 900);
      const resizeHidden = await waitUntil(page, `document.querySelector('[data-title-tooltip]')?.hidden === true`, { timeout: 2000 });
      t.eq('UI-01 window resize hides the title tooltip', [resizeShown.shown, resizeHidden], [true, true]);
      await page.setViewport(1600, 900);
      // Window blur closes the bubble.
      const blurShown = await showTitleTip();
      await page.evaluate(`window.dispatchEvent(new Event('blur'))`);
      const blurHidden = await waitUntil(page, `document.querySelector('[data-title-tooltip]')?.hidden === true`, { timeout: 2000 });
      t.eq('UI-01 window blur hides the title tooltip', [blurShown.shown, blurHidden], [true, true]);
      // SPA route changes replace the topbar title and close the old bubble.
      const routeShown = await showTitleTip();
      await page.evaluate(`window.__miradorShell.navigate('/plain.md')`);
      const routeHidden = await waitUntil(page, `document.querySelector('.topbar-title h1')?.textContent === 'plain.md' && document.querySelector('[data-title-tooltip]')?.hidden === true`, { timeout: 5000 });
      t.eq('UI-01 SPA route change closes the title tooltip', [routeShown.shown, routeHidden], [true, true]);
      await moveMouse(page, 3, 3);
      await page.goto(`${server.url}/${encodeURIComponent(STRESS_NAME)}`);
      await waitIsland(page, 'scrollbar');
      // Narrow viewports move the full name under the bar; no hover tooltip exists there.
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/${encodeURIComponent(STRESS_NAME)}`);
      await waitIsland(page, 'scrollbar');
      const narrowTitle = await page.evaluate(`(() => {
        const host = document.querySelector('.topbar-title');
        const current = document.querySelector('.gap-crumb .crumbs .current');
        return { display: host ? getComputedStyle(host).display : 'absent', current: current?.textContent || '' };
      })()`);
      await moveMouse(page, 195, 38);
      await page.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
      const narrowTip = await page.evaluate(`document.querySelector('[data-title-tooltip]')?.hidden`);
      t.eq('UI-01 ≤900px hides the topbar title and never shows the title tooltip',
        narrowTitle.display === 'none' && narrowTitle.current === STRESS_NAME && narrowTip === true, true, JSON.stringify({ narrowTitle, narrowTip }));
      // 901/900 hover boundary: the title tooltip is available at 901 and gone at 900.
      await page.setViewport(901, 900);
      await page.goto(`${server.url}/${encodeURIComponent(STRESS_NAME)}`);
      await waitIsland(page, 'scrollbar');
      const at901 = await titleHoverState();
      await moveMouse(page, 3, 3);
      await moveMouse(page, at901.x, at901.y);
      const shown901 = await waitUntil(page, `document.querySelector('[data-title-tooltip]')?.hidden === false`, { timeout: 2000 });
      const tip901 = await titleHoverState();
      await moveMouse(page, 3, 3);
      await page.setViewport(900, 900);
      await page.goto(`${server.url}/${encodeURIComponent(STRESS_NAME)}`);
      await waitIsland(page, 'scrollbar');
      const at900 = await page.evaluate(`(() => {
        const host = document.querySelector('.topbar-title');
        return {
          titleDisplay: host ? getComputedStyle(host).display : 'absent',
          current: document.querySelector('.gap-crumb .crumbs .current')?.textContent || '',
        };
      })()`);
      await moveMouse(page, 195, 38);
      await page.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
      const tip900 = await page.evaluate(`document.querySelector('[data-title-tooltip]')?.hidden`);
      t.eq('UI-01 title tooltip follows the 901/900 hover boundary',
        [at901.truncated, shown901, tip901.hidden, tip901.placement, at900.titleDisplay, at900.current, tip900],
        [true, true, false, 'bottom', 'none', STRESS_NAME, true],
        JSON.stringify({ at901, shown901, tip901: { hidden: tip901.hidden, placement: tip901.placement }, at900, tip900 }));
      // Touch-capable desktops are not "hover" devices, so the tooltip stays away.
      await page.setViewport(1440, 900);
      await setTouch(page, true);
      await page.goto(`${server.url}/${encodeURIComponent(STRESS_NAME)}`);
      await waitIsland(page, 'scrollbar');
      const touchTitle = await titleHoverState();
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: touchTitle.x, y: touchTitle.y, button: 'none' });
      await page.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
      const touchTip = await page.evaluate(`({ hidden: document.querySelector('[data-title-tooltip]')?.hidden, hover: matchMedia('(hover: hover)').matches })`);
      t.eq('UI-01 touch-capable 1440px still suppresses the title tooltip',
        touchTip.hover === false && touchTip.hidden === true, true, JSON.stringify(touchTip));
      await setTouch(page, false);
      await page.setViewport(1600, 900);
      await page.goto(`${server.url}/plain.md`);
      await waitIsland(page, 'scrollbar');
      await waitTocSettled(page);
      await realClick(page, '#instance-toggle');
      t.eq('UI-01 instance popover opens as a dialog with the running unit',
        await page.waitFor(`document.getElementById('instance-pop')?.hidden === false`, 2000)
        && await page.evaluate(`document.getElementById('instance-pop').getAttribute('role') === 'dialog'
          && document.getElementById('instance-pop').getAttribute('aria-label') === '运行信息'
          && document.getElementById('instance-toggle').getAttribute('aria-label') === '运行信息'
          && document.getElementById('instance-toggle').getAttribute('data-tip') === '运行信息'
          && document.querySelector('.instance-title')?.textContent === '运行信息'
          && document.getElementById('instance-toggle').getAttribute('aria-expanded') === 'true'
          && document.querySelector('.instance-profile')?.textContent === 'ui-shell'
          && document.querySelector('.instance-key')?.textContent === '运行单元'`), true);
      const instanceRows = await page.evaluate(`Array.from(document.querySelectorAll('#instance-pop .instance-row')).map((row) => ({
        key: row.querySelector('.instance-key')?.textContent || '',
        value: row.querySelector('.instance-value')?.textContent || '',
      }))`);
      t.eq('UI-01 instance popover shows the running unit and the current directory',
        instanceRows,
        [{ key: '运行单元', value: 'ui-shell' }, { key: '目录', value: 'root' }]);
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
          findOpen: Boolean(document.getElementById('find-open')),
          searchTrigger: Boolean(document.getElementById('gs-trigger')),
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
        && head.findOpen === true && head.findPanelHidden === true && head.findPanelRole === 'search'
        && head.searchTrigger === true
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

      // ---------- directory, removed-search and no-TOC layouts ----------
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/`);
      await page.waitFor(`document.documentElement.dataset.appReady === '1' && document.querySelectorAll('.dir-row').length > 0`, 8000);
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
      t.eq('UI-01 directory page mounts dirrows/dirzip islands with no TOC or media',
        await page.evaluate(`(() => {
          const islands = (document.body.dataset.islands || '').split(/\\s+/);
          return document.body.dataset.page === 'dir'
            && ['dirrows', 'dirzip'].every((name) => islands.includes(name))
            && ['toc', 'media'].every((name) => !islands.includes(name))
            && !document.getElementById('toc-rail');
        })()`), true);
      t.eq('UI-01 directory page without media rows still mounts the global media viewer host',
        await page.evaluate(`({ hosts: document.querySelectorAll('.media-viewer-host').length, mediaRows: document.querySelectorAll('.dir-row[data-media]').length, mediaIsland: window.__miradorIslands.mounted.includes('media') })`),
        { hosts: 1, mediaRows: 0, mediaIsland: false });

      await page.goto(`${server.url}/search?__mirador=search&q=Shell`);
      const removedSearch = await page.evaluate(`(() => ({
        page: document.body.dataset.page,
        title: document.title,
        h1: document.querySelector('.empty-state h1')?.textContent || '',
        islands: (document.body.dataset.islands || '').split(/\\s+/),
        hasTopbarTitle: Boolean(document.querySelector('.topbar-title')),
        hasIslandHead: Boolean(document.querySelector('.island-head')),
        hasGapCrumb: Boolean(document.querySelector('.gap-crumb')),
        searchChrome: document.querySelectorAll('.result-group, .search-head, .search-page-form, .page-body, #search-open, #search-pop').length,
      }))()`);
      t.eq('UI-01 removed /search route renders the plain 404 error page without search chrome',
        removedSearch.page === 'other' && removedSearch.title === '页面不存在 · mirador' && removedSearch.h1 === '页面不存在'
        && !removedSearch.hasTopbarTitle && !removedSearch.hasIslandHead && !removedSearch.hasGapCrumb
        && removedSearch.searchChrome === 0
        && ['appearance', 'nav', 'totop', 'scrollbar'].every((name) => removedSearch.islands.includes(name))
        && ['toc', 'islandhead', 'source', 'dirrows', 'filetools', 'media'].every((name) => !removedSearch.islands.includes(name)),
        true, JSON.stringify(removedSearch));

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
        islands: (document.body.dataset.islands || '').split(/\\s+/),
      }))()`);
      t.eq('UI-01 archive root is a directory page with its own island head actions',
        archiveDir.page === 'dir' && archiveDir.current === 'sample.zip'
        && archiveDir.actions.join('|') === '下载压缩包'
        && archiveDir.meta.some((item) => item.endsWith('个条目'))
        && ['dirrows', 'dirzip', 'islandhead'].every((name) => archiveDir.islands.includes(name))
        && ['toc', 'media'].every((name) => !archiveDir.islands.includes(name)), true);

      // ---------- source / error identity ----------
      await page.goto(`${server.url}/notes.txt`);
      await waitIsland(page, 'islandhead');
      const notesState = await islandHeadState(page);
      t.eq('UI-01 text source page shows 搜索/复制, 文本 metadata and no TOC islands',
        actionLabels(notesState).join('|') === '搜索|复制' && notesState.meta.map((m) => m.text)[0] === '文本'
        && await page.evaluate(`document.body.dataset.page === 'source'
          && !document.getElementById('toc-rail') && !document.getElementById('toc-island')
          && !document.body.dataset.islands.includes('toc')
          && !document.body.dataset.islands.split(' ').includes('code')
          && !document.body.dataset.islands.split(' ').includes('media')
          && ['filetools', 'source', 'minimap'].every((name) => document.body.dataset.islands.split(' ').includes(name))`), true);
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

      // ---------- resting surfaces share the same elevation-1 shadow ----------
      const elevations = [];
      for (const [kind, path] of [['doc', '/plain.md'], ['dir', '/'], ['source', '/notes.txt'], ['error', '/missing-page']]) {
        await page.goto(`${server.url}${path}`);
        await page.waitFor(`document.querySelector('.topbar') && document.querySelector('.content-card')`, 5000);
        elevations.push({ kind, ...await page.evaluate(`(() => {
          const toc = document.getElementById('toc-island');
          return {
            topbar: getComputedStyle(document.querySelector('.topbar')).boxShadow,
            card: getComputedStyle(document.querySelector('.content-card')).boxShadow,
            toc: toc ? getComputedStyle(toc).boxShadow : null,
          };
        })()`) });
      }
      t.eq('UI-01 main islands share the topbar elevation-1 shadow on every page kind',
        elevations.every((entry) => entry.topbar !== 'none' && entry.card === entry.topbar), true);
      const docElevation = elevations.find((entry) => entry.kind === 'doc');
      t.eq('UI-01 TOC island uses the same elevation-1 shadow as the main surface',
        [Boolean(docElevation.toc), docElevation.toc === docElevation.topbar], [true, true], JSON.stringify(elevations));

      // ---------- app.js blocked: the inline boot script still runs ----------
      const blocked = await ctx.browser.openPage();
      try {
        await blocked.send('Network.enable');
        await blocked.send('Network.setBlockedURLs', { urls: ['*/_assets/app.js*'] });
        await blocked.setViewport(1440, 900);
        await blocked.goto(`${server.url}/plain.md`);
        t.eq('UI-01 app.js failure keeps the js shell without islands',
          await waitUntil(blocked, `document.documentElement.classList.contains('js')`, { timeout: 2500 })
          && await blocked.evaluate(`!document.documentElement.dataset.islandsReady
            && !document.querySelector('.card-scrollbar') && !document.getElementById('toc-island')
            && document.documentElement.dataset.palette === 'tide'`), true);
      } finally {
        await blocked.close();
      }
    }, { width: 1600, height: 900 });
  });

  // ---------- Multi-root: the instance popover follows the current directory ----------
  await withServer({
    roots: [
      { name: '文档', path: root },
      { name: 'Design 2026', path: root },
    ],
    unitName: 'ui-shell',
    noSettings: true,
  }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 900);
      const enc = (name) => encodeURIComponent(name);
      const rows = () => page.evaluate(`Array.from(document.querySelectorAll('#instance-pop .instance-row')).map((row) => ({
        key: row.querySelector('.instance-key')?.textContent || '',
        value: row.querySelector('.instance-value')?.textContent || '',
      }))`);
      const openInfo = async () => {
        await page.waitFor(`document.getElementById('instance-toggle') && window.__miradorIslands?.mounted.includes('appearance')`, 6000);
        await realClick(page, '#instance-toggle');
        await page.waitFor(`document.getElementById('instance-pop')?.hidden === false`, 2000);
        return rows();
      };
      const closeInfo = async () => {
        await realClick(page, '#instance-toggle');
        await page.waitFor(`document.getElementById('instance-pop')?.hidden === true`, 2000);
      };

      await page.goto(`${server.url}/${enc('文档')}/plain.md`);
      const multiTopbar = await page.evaluate(`(() => {
        const bar = document.querySelector('.topbar');
        return {
          children: Array.from(bar.children).slice(0, 3).map((el) => el.className),
          brandHref: bar.querySelector('.brand')?.getAttribute('href') || '',
          brandTip: bar.querySelector('.brand')?.getAttribute('data-tip') || '',
          backHref: document.getElementById('roots-back')?.getAttribute('href') || '',
          backLabel: document.getElementById('roots-back')?.getAttribute('aria-label') || '',
          backTip: document.getElementById('roots-back')?.getAttribute('data-tip') || '',
          backIcon: document.querySelector('#roots-back .icon')?.dataset.icon || '',
        };
      })()`);
      t.eq('UI-01 multi-root topbar adds 返回目录页 before the brand and homes at the root',
        multiTopbar,
        { children: ['icon-btn roots-back', 'icon-btn brand', 'icon-btn nav-toggle'], brandHref: `/${enc('文档')}/`, brandTip: '返回首页', backHref: '/', backLabel: '返回目录页', backTip: '返回目录页', backIcon: 'arrow_back' });
      // The leftmost button's tooltip opens from its left edge so it cannot be
      // clipped by the viewport edge.
      const backPoint = await pointOf(page, '#roots-back');
      await moveMouse(page, backPoint.x, backPoint.y);
      await waitUntil(page, `getComputedStyle(document.getElementById('roots-back'), '::after').opacity === '1'`, { timeout: 2000 });
      const backTip = await page.evaluate(`(() => {
        const el = document.getElementById('roots-back');
        const cs = getComputedStyle(el, '::after');
        return { text: cs.content, left: cs.left, right: cs.right, transform: cs.transform };
      })()`);
      // Anchored to the button's left edge. The used width depends on the
      // installed CJK font, so `right` is either auto or a negative used offset
      // and is asserted as such instead of a fixed pixel value.
      t.eq('UI-01 roots-back tooltip is 返回目录页 and opens rightward from the button edge',
        { text: backTip.text, left: backTip.left, transform: backTip.transform },
        { text: '"返回目录页"', left: '0px', transform: 'none' });
      t.eq('UI-01 roots-back tooltip does not right-align its bubble',
        [backTip.right === 'auto' || Number.parseFloat(backTip.right) <= 0, backTip.right !== '0px'], [true, true], JSON.stringify(backTip));
      await moveMouse(page, 3, 3);
      await waitUntil(page, `getComputedStyle(document.getElementById('roots-back'), '::after').opacity === '0'`, { timeout: 2000 });
      // The brand tooltip uses the same left-anchored placement.
      const brandPoint = await pointOf(page, '.topbar a.brand');
      await moveMouse(page, brandPoint.x, brandPoint.y);
      await waitUntil(page, `getComputedStyle(document.querySelector('.topbar a.brand'), '::after').opacity === '1'`, { timeout: 2000 });
      const brandTip = await page.evaluate(`(() => {
        const el = document.querySelector('.topbar a.brand');
        const cs = getComputedStyle(el, '::after');
        return { text: cs.content, left: cs.left, right: cs.right, transform: cs.transform };
      })()`);
      t.eq('UI-01 brand tooltip is 返回首页 and opens rightward from the button edge',
        { text: brandTip.text, left: brandTip.left, transform: brandTip.transform },
        { text: '"返回首页"', left: '0px', transform: 'none' });
      t.eq('UI-01 brand tooltip does not right-align its bubble',
        [brandTip.right === 'auto' || Number.parseFloat(brandTip.right) <= 0, brandTip.right !== '0px'], [true, true], JSON.stringify(brandTip));
      await moveMouse(page, 3, 3);
      await waitUntil(page, `getComputedStyle(document.querySelector('.topbar a.brand'), '::after').opacity === '0'`, { timeout: 2000 });

      // Mobile: the full name is the breadcrumb current item under the bar.
      // The topbar title is hidden, so the four buttons stay in order on one
      // 56px row without overlap or horizontal overflow.
      const measureTopbar = () => page.evaluate(`(() => {
        const rect = (sel) => document.querySelector(sel)?.getBoundingClientRect();
        const bar = rect('.topbar'), back = rect('#roots-back'), brand = rect('.topbar a.brand'), nav = rect('#nav-toggle'), title = rect('.topbar-title'), actions = rect('.topbar-actions');
        const titleEl = document.querySelector('.topbar-title');
        const currentEl = document.querySelector('.gap-crumb .crumbs .current');
        const crumb = rect('.gap-crumb');
        const current = currentEl?.getBoundingClientRect();
        const cs = currentEl ? getComputedStyle(currentEl) : null;
        return {
          order: [back, brand, nav, actions].every((r, i, a) => r && (i === 0 || a[i - 1].right <= r.left + 0.5)),
          insideBar: back.left >= bar.left - 0.5 && actions.right <= bar.right + 0.5
            && actions.top >= bar.top - 0.5 && actions.bottom <= bar.bottom + 0.5,
          titleDisplay: titleEl ? getComputedStyle(titleEl).display : 'absent',
          titleBoxWidth: title?.width || 0,
          barHeight: bar.height,
          barBottom: bar.bottom,
          wrap: getComputedStyle(document.querySelector('.topbar')).flexWrap,
          currentText: currentEl?.textContent || '',
          currentBox: current ? { left: current.left, right: current.right, top: current.top, bottom: current.bottom, width: current.width, height: current.height } : null,
          crumbBox: crumb ? { left: crumb.left, right: crumb.right, top: crumb.top, bottom: crumb.bottom } : null,
          currentInside: Boolean(current && crumb && current.left >= crumb.left - 0.5 && current.right <= crumb.right + 0.5
            && current.top >= crumb.top - 0.5 && current.bottom <= crumb.bottom + 0.5),
          currentNoClip: Boolean(currentEl && currentEl.scrollWidth <= currentEl.clientWidth + 1 && currentEl.scrollHeight <= currentEl.clientHeight + 1),
          currentWhiteSpace: cs?.whiteSpace, currentOverflowWrap: cs?.overflowWrap, currentClamp: cs?.webkitLineClamp,
          currentLines: current ? Math.round(current.height / Number.parseFloat(cs.lineHeight) * 10) / 10 : 0,
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
        };
      })()`);
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/${enc('文档')}/sub/child.md`);
      await page.waitFor(`document.querySelector('.topbar-title h1')?.textContent === 'child.md' && window.__miradorIslands?.mounted.includes('nav')`, 8000);
      const childMobile = await measureTopbar();
      t.eq('UI-01 multi-root mobile moves the full name under the bar and keeps roots-back, brand, nav and actions in order',
        childMobile.order && childMobile.insideBar && near(childMobile.barHeight, 56, 0.5) && childMobile.titleDisplay === 'none'
        && childMobile.titleBoxWidth === 0 && childMobile.wrap === 'nowrap'
        && childMobile.currentText === 'child.md' && childMobile.currentInside && childMobile.currentNoClip
        && childMobile.currentWhiteSpace === 'normal' && childMobile.currentOverflowWrap === 'anywhere'
        && childMobile.currentClamp === 'none' && childMobile.crumbBox.top >= childMobile.barBottom - 0.5
        && !childMobile.overflow, true, JSON.stringify(childMobile));
      await page.setViewport(320, 700);
      await page.goto(`${server.url}/${enc('文档')}/${enc('中文 目录')}/${enc('带 空格.md')}`);
      await page.waitFor(`document.querySelector('.topbar-title h1')?.textContent === '带 空格.md' && window.__miradorIslands?.mounted.includes('nav')`, 8000);
      const spacedMobile = await measureTopbar();
      t.eq('UI-01 multi-root 320px shows the full name in the breadcrumb current row without topbar title, overlap or overflow',
        spacedMobile.order && spacedMobile.insideBar && near(spacedMobile.barHeight, 56, 0.5) && spacedMobile.titleDisplay === 'none'
        && spacedMobile.wrap === 'nowrap' && spacedMobile.currentText === '带 空格.md'
        && spacedMobile.currentInside && spacedMobile.currentNoClip
        && spacedMobile.currentWhiteSpace === 'normal' && spacedMobile.currentOverflowWrap === 'anywhere'
        && spacedMobile.currentClamp === 'none' && spacedMobile.crumbBox.top >= spacedMobile.barBottom - 0.5
        && !spacedMobile.overflow, true, JSON.stringify(spacedMobile));
      await page.setViewport(1440, 900);

      t.eq('UI-01 multi-root instance info names the current root',
        await openInfo(),
        [{ key: '运行单元', value: 'ui-shell' }, { key: '目录', value: '文档' }]);
      await closeInfo();

      await page.goto(`${server.url}/${enc('Design 2026')}/plain.md`);
      t.eq('UI-01 instance info follows a root with spaces',
        await openInfo(),
        [{ key: '运行单元', value: 'ui-shell' }, { key: '目录', value: 'Design 2026' }]);
      await closeInfo();

      await page.goto(`${server.url}/nope/`);
      t.eq('UI-01 site-level error keeps only the unit row',
        await openInfo(),
        [{ key: '运行单元', value: 'ui-shell' }]);
      await closeInfo();
      const rootless = await page.evaluate(`({
        navToggle: Boolean(document.getElementById('nav-toggle')),
        navPanel: Boolean(document.getElementById('nav-panel')),
        rootsBack: Boolean(document.getElementById('roots-back')),
        islands: document.body.dataset.islands || '',
        brandHref: document.querySelector('.topbar a.brand')?.getAttribute('href') || '',
      })`);
      t.eq('UI-01 rootless site-level error omits navigation and roots-back while homing at /',
        [rootless.navToggle, rootless.navPanel, rootless.rootsBack, rootless.islands, rootless.brandHref],
        [false, false, false, 'appearance totop scrollbar', '/'], JSON.stringify(rootless));
    });
  });
}
