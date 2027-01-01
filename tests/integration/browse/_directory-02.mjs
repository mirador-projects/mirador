// BRW-02: row interaction, row/head more menus, file icons and metadata (real Chrome).
import { withServer, fetchText, sleep } from '../../support/harness.mjs';
import {
  realClick,
  realClickAt,
  pointOf,
  waitForMounted,
  pressEscape,
  touchStart,
  touchEnd,
  settle,
} from './_helpers.mjs';

async function outsidePoint(page) {
  return page.evaluate(`(() => {
    const hosts = [document.querySelector('.markdown-body'), document.querySelector('.content-card'), document.querySelector('.topbar')];
    const fractions = [[0.5, 0.12], [0.5, 0.5], [0.25, 0.8], [0.75, 0.8], [0.5, 0.9]];
    for (const host of hosts) {
      if (!host) continue;
      const r = host.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) continue;
      for (const [fx, fy] of fractions) {
        const x = Math.round(r.left + r.width * fx);
        const y = Math.round(r.top + r.height * fy);
        if (x < 1 || y < 1 || x > innerWidth - 1 || y > innerHeight - 1) continue;
        const el = document.elementFromPoint(x, y);
        if (el && !el.closest('a, button, .more-panel, .more-btn, .dir-row, .island-head') && (host.contains(el) || el === host)) {
          return { x, y };
        }
      }
    }
    return { x: 2, y: 2 };
  })()`);
}

async function waitForExtraTarget(page, knownUrls, timeout = 1500) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const { targetInfos } = await page.cdp.send('Target.getTargets');
      const extra = targetInfos.find((target) => target.type === 'page'
        && target.url.startsWith('http://127.0.0.1')
        && !knownUrls.includes(target.url));
      if (extra) return extra;
    } catch { /* target list can race */ }
    await sleep(40);
  }
  return null;
}

export async function runBrw02(t, ctx) {
  await withServer({ root: ctx.fixtureRoot, noSettings: true }, async (server) => {
    // ---------- HTTP markup contract ----------
    const rootPage = await fetchText(`${server.url}/`);
    const root = rootPage.text;
    t.eq('BRW-02 root renders rows', rootPage.status, 200);
    const mdRow = /<div class="dir-row" data-file="a\.md"[\s\S]*?(?=<div class="dir-row"|<\/div><\/div><\/div>)/.exec(root)?.[0] || '';
    t.eq('BRW-02 markdown row has one download action and a hidden more wrapper', [
      mdRow.includes('href="/a.md?download=1"'),
      !mdRow.includes('?raw=1'),
      (mdRow.match(/class="dl"/g) || []).length >= 1,
      mdRow.includes('class="row-more more-menu" hidden'),
    ], [true, true, true, true]);
    const subPage = await fetchText(`${server.url}/sub/`);
    const sub = subPage.text;
    const htmlRow = /<div class="dir-row" data-file="index\.html"[\s\S]*?(?=<div class="dir-row"|<\/div><\/div><\/div>)/.exec(sub)?.[0] || '';
    const xhtmlRow = /<div class="dir-row" data-file="page\.xhtml"[\s\S]*?(?=<div class="dir-row"|<\/div><\/div><\/div>)/.exec(sub)?.[0] || '';
    t.eq('BRW-02 HTML row keeps source + download slots before the hidden more slot', [
      htmlRow.includes('href="/sub/index.html?raw=1"'),
      htmlRow.includes('title="查看 index.html 源码"'),
      htmlRow.includes('aria-label="查看 index.html 源码"'),
      htmlRow.includes('data-loading-scene="preview"'),
      htmlRow.includes('href="/sub/index.html?download=1"'),
      htmlRow.indexOf('?raw=1') < htmlRow.indexOf('?download=1'),
      htmlRow.includes('class="row-more more-menu" hidden'),
    ], [true, true, true, true, true, true, true]);
    t.eq('BRW-02 XHTML row also exposes the source entry', [xhtmlRow.includes('href="/sub/page.xhtml?raw=1"'), xhtmlRow.includes('href="/sub/page.xhtml?download=1"'), xhtmlRow.includes('file-type-icon-html')].join('|'), 'true|true|true');
    for (const [file, kind, icon] of [
      ['pixel.png', 'image', 'image'],
      ['wide.png', 'image', 'image'],
      ['clip.mp4', 'video', 'video'],
      ['tone.wav', 'audio', 'audio'],
    ]) {
      const row = new RegExp(`<div class="dir-row" data-file="${file.replaceAll('.', '\\.')}"[\\s\\S]*?(?=<div class="dir-row"|<\\/div><\\/div><\\/div>)`).exec(root)?.[0] || '';
      t.eq(`BRW-02 media row ${file} is marked ${kind} without a source entry`, {
        media: row.includes(`data-media="${kind}"`),
        src: row.includes(`data-media-src="/${file}"`),
        name: row.includes(`data-media-name="${file}"`),
        raw: row.includes('?raw=1'),
        download: row.includes(`href="/${file}?download=1"`),
        icon: row.includes(`file-type-icon-${icon}`),
      }, { media: true, src: true, name: true, raw: false, download: true, icon: true });
    }
    t.eq('BRW-02 non-media rows have no data-media attribute', [/data-media="[^"]+"/.test(mdRow), /data-media="[^"]+"/.test(htmlRow)], [false, false]);
    for (const [file, icon] of [
      ['sample.rs', 'rust'],
      ['sample.pdf', 'pdf'],
      ['Dockerfile', 'docker'],
      ['Makefile', 'makefile'],
      ['.env', 'settings'],
      ['UPPER.MD', 'markdown'],
      ['图标 文件.md', 'markdown'],
      ['notes.txt', 'document'],
    ]) {
      const row = root.includes(`data-file="${file}"`) ? root : '';
      t.includes(`BRW-02 row ${file} uses the ${icon} icon`, row, `file-type-icon-${icon}`);
    }
    for (const file of ['unknown.xyz', 'bin.dat']) {
      const row = new RegExp(`<div class="dir-row" data-file="${file.replaceAll('.', '\\.')}"[\\s\\S]*?(?=<div class="dir-row"|<\\/div><\\/div><\\/div>)`).exec(root)?.[0] || '';
      t.eq(`BRW-02 row ${file} falls back to the draft icon`, [row.includes('data-icon="draft"'), row.includes('file-type-icon')], [true, false]);
    }
    const dirRow = /<div class="dir-row" data-kind="dir" data-name="icons"[\s\S]*?(?=<div class="dir-row"|<\/div><\/div><\/div>)/.exec(root)?.[0] || '';
    t.eq('BRW-02 folder row uses the folder icon and a neutral base block', [dirRow.includes('class="file-icon folder"'), dirRow.includes('data-icon="folder"'), dirRow.includes('file-type-icon'), dirRow.includes('download=zip')], [true, true, false, true]);

    const metaPage = await fetchText(`${server.url}/notes.txt`);
    t.eq('BRW-02 file page exposes kind, size, encoding, lines and time metadata', [
      metaPage.status,
      metaPage.text.includes('source-kind meta-chip meta-chip--primary" data-icon="code">文本</span>'),
      metaPage.text.includes('data-icon="database">&lt;1 KB</span>'),
      metaPage.text.includes('检测编码：UTF-8'),
      metaPage.text.includes('data-icon="format_list_numbered">2 行</span>'),
      metaPage.text.includes('data-icon="schedule"'),
    ], [200, true, true, true, true, true]);

    // ---------- Browser row interactions ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 700);
      const goRoot = async () => {
        await page.goto(`${server.url}/`);
        await waitForMounted(page, 'dirrows');
      };

      await goRoot();
      // Icon click follows the row name.
      await realClick(page, '.dir-row[data-file="a.md"] .file-icon');
      t.eq('BRW-02 clicking a row icon opens the file', await page.waitFor(`location.pathname === '/a.md' && document.readyState === 'complete'`, 5000), true);

      // Metadata click follows the row name.
      await goRoot();
      await realClick(page, '.dir-row[data-file="b.md"] .meta-size');
      t.eq('BRW-02 clicking row metadata opens the file', await page.waitFor(`location.pathname === '/b.md' && document.readyState === 'complete'`, 5000), true);

      // Blank row space follows the row name.
      await goRoot();
      const blank = await page.evaluate(`(() => {
        const row = document.querySelector('.dir-row[data-file="a.md"]');
        row.scrollIntoView({ block: 'center' });
        const r = row.getBoundingClientRect();
        for (const x of [r.left + 3, r.right - 3, r.left + r.width * 0.5]) {
          const el = document.elementFromPoint(x, r.top + r.height / 2);
          if (el && el.closest('.dir-row') === row && !el.closest('a, button, .row-actions')) {
            return { x: Math.round(x), y: Math.round(r.top + r.height / 2) };
          }
        }
        return null;
      })()`);
      t('BRW-02 row has a blank clickable area outside links', Boolean(blank), JSON.stringify(blank));
      if (blank) {
        await realClickAt(page, blank);
        t.eq('BRW-02 clicking row blank space follows the name link', await page.waitFor(`location.pathname === '/a.md' && document.readyState === 'complete'`, 5000), true);
      }

      // Download action never navigates.
      await goRoot();
      await page.evaluate(`sessionStorage.removeItem('mirador:dir-return')`);
      await realClick(page, '.dir-row[data-file="a.md"] .dl[href*="download=1"]');
      await settle(page);
      t.eq('BRW-02 clicking the download action keeps the directory page', await page.evaluate(`location.pathname`), '/');

      // Source action keeps its own target.
      await page.goto(`${server.url}/sub/`);
      await waitForMounted(page, 'dirrows');
      await realClick(page, '.dir-row[data-file="index.html"] .row-actions a[href*="?raw=1"]');
      t.eq('BRW-02 source action opens the raw source page', await page.waitFor(`location.pathname === '/sub/index.html' && location.search.includes('raw=1') && document.readyState === 'complete'`, 5000), true);
      t.eq('BRW-02 source page is the source view', await page.evaluate(`document.querySelector('.source-wrap') !== null && document.querySelector('.markdown-body') === null`), true);

      // Media rows open the viewer from icon/metadata; download does not.
      await goRoot();
      await waitForMounted(page, 'media');
      await realClick(page, '.dir-row[data-file="pixel.png"] .meta-time');
      t.eq('BRW-02 media row metadata opens the viewer without navigating', await page.waitFor(`document.querySelector('dialog.media-viewer')?.open === true && location.pathname === '/'`, 3000), true);
      t.eq('BRW-02 media viewer shows the image row', await page.evaluate(`document.querySelector('dialog.media-viewer img') !== null`), true);
      await realClick(page, 'dialog.media-viewer button[data-media="close"]');
      t.eq('BRW-02 media viewer closes', await page.waitFor(`document.querySelector('dialog.media-viewer')?.open !== true`, 2000), true);
      await realClick(page, '.dir-row[data-file="clip.mp4"] .file-icon');
      t.eq('BRW-02 media row icon opens the viewer for a video', await page.waitFor(`document.querySelector('dialog.media-viewer')?.open === true && document.querySelector('dialog.media-viewer .media-video') !== null`, 3000), true);
      await realClick(page, 'dialog.media-viewer button[data-media="close"]');
      await page.waitFor(`document.querySelector('dialog.media-viewer')?.open !== true`, 2000);
      await realClick(page, '.dir-row[data-file="pixel.png"] .dl[href*="download=1"]');
      await settle(page);
      t.eq('BRW-02 media row download neither navigates nor opens the viewer', await page.evaluate(`location.pathname === '/' && document.querySelector('dialog.media-viewer')?.open !== true`), true);

      // Modifier / middle clicks are never hijacked by row navigation.
      await goRoot();
      await realClick(page, '.dir-row[data-file="a.md"] .meta-size', { modifiers: 4 });
      await settle(page);
      t.eq('BRW-02 Cmd/Ctrl click on row metadata does not navigate', await page.evaluate(`location.pathname`), '/');
      const middle = await pointOf(page, '.dir-row[data-file="a.md"] .meta-size');
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: middle.x, y: middle.y });
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: middle.x, y: middle.y, button: 'middle', buttons: 4, clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: middle.x, y: middle.y, button: 'middle', buttons: 0, clickCount: 1 });
      await settle(page);
      t.eq('BRW-02 middle click on row metadata does not navigate', await page.evaluate(`location.pathname`), '/');

      // A modifier click on the name keeps native new-tab semantics and the current page.
      await goRoot();
      const known = (await page.cdp.send('Target.getTargets')).targetInfos
        .filter((target) => target.type === 'page')
        .map((target) => target.url);
      // Real modifier click with the platform's native "open in new tab" key:
      // Ctrl on Linux/Windows, Cmd (Meta) on macOS. The synthetic metaKey event
      // navigated the current page on Linux instead of staying put.
      await realClick(page, '.dir-row[data-file="a.md"] a.nm', { modifiers: process.platform === 'darwin' ? 4 : 2 });
      const extra = await waitForExtraTarget(page, known);
      t.eq('BRW-02 modified name click opens a new target at the file', Boolean(extra && extra.url === `${server.url}/a.md`), true);
      t.eq('BRW-02 modified name click keeps the current directory page', await page.evaluate(`location.pathname`), '/');
      if (extra) {
        try { await page.cdp.send('Target.closeTarget', { targetId: extra.targetId }); } catch { /* closed */ }
      }

      // Text selection suppresses the row click target.
      await goRoot();
      await page.evaluate(`(() => {
        const nm = document.querySelector('.dir-row[data-file="b.md"] a.nm');
        const range = document.createRange();
        range.selectNodeContents(nm);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      })()`);
      await page.evaluate(`document.querySelector('.dir-row[data-file="b.md"] .meta-time').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))`);
      await settle(page);
      t.eq('BRW-02 clicking row metadata with selected text does not navigate', await page.evaluate(`location.pathname`), '/');
      await page.evaluate(`getSelection().removeAllRanges()`);
      await realClick(page, '.dir-row[data-file="b.md"] .meta-time');
      t.eq('BRW-02 the same click navigates once the selection is cleared', await page.waitFor(`location.pathname === '/b.md' && document.readyState === 'complete'`, 5000), true);

      // ---------- Touch press + tooltip state ----------
      // The short waits below observe real UX timers (pressed highlight ~450ms,
      // hover-only tooltip); they are timing semantics, not synchronization.
      await page.setViewport(390, 844);
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      await goRoot();
      await page.evaluate(`(() => {
        window.__blockAnchors = (event) => { if (event.target.closest && event.target.closest('a')) event.preventDefault(); };
        document.addEventListener('click', window.__blockAnchors, true);
      })()`);
      const touchState = await page.evaluate(`({ hoverNone: matchMedia('(hover: none)').matches, hoverHover: matchMedia('(hover: hover)').matches })`);
      t.eq('BRW-02 touch emulation reports hover:none', touchState, { hoverNone: true, hoverHover: false });
      const pressPoint = await pointOf(page, '.dir-row[data-file="a.md"] .meta-size');
      await touchStart(page, pressPoint);
      await sleep(80);
      t.eq('BRW-02 touch press highlights the whole row', await page.evaluate(`(() => {
        const row = document.querySelector('.dir-row[data-file="a.md"]');
        return { pressed: row.classList.contains('is-pressed'), bg: getComputedStyle(row).backgroundColor !== 'rgba(0, 0, 0, 0)', actionsVisible: getComputedStyle(row.querySelector('.dl')).opacity === '1' };
      })()`), { pressed: true, bg: true, actionsVisible: true });
      await touchEnd(page);
      await sleep(120);
      t.eq('BRW-02 press highlight stays briefly after release', await page.evaluate(`document.querySelector('.dir-row[data-file="a.md"]').classList.contains('is-pressed')`), true);
      t.eq('BRW-02 press highlight clears after the short hold', await page.waitFor(`!document.querySelector('.dir-row[data-file="a.md"]').classList.contains('is-pressed')`, 1500), true);

      const actionPoint = await pointOf(page, '.dir-row[data-file="a.md"] .dl[href*="download=1"]');
      await touchStart(page, actionPoint);
      await sleep(60);
      t.eq('BRW-02 touching a row action does not mark the row pressed', await page.evaluate(`document.querySelector('.dir-row[data-file="a.md"]').classList.contains('is-pressed')`), false);
      await touchEnd(page);
      await sleep(120);
      t.eq('BRW-02 touch tap leaves no hover tooltip visible or sticky', await page.evaluate(`(() => {
        const dl = document.querySelector('.dir-row[data-file="a.md"] .dl[data-tip="下载"]');
        return {
          tip: getComputedStyle(dl, '::after').opacity,
          hoverMedia: matchMedia('(hover: hover)').matches,
          visible: getComputedStyle(dl).opacity === '1' && dl.getBoundingClientRect().width > 0,
          labelVisible: getComputedStyle(dl.querySelector('.dl-label')).display !== 'none',
        };
      })()`), { tip: '0', hoverMedia: false, visible: true, labelVisible: true });
      await page.evaluate(`document.removeEventListener('click', window.__blockAnchors, true)`);
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      await page.setViewport(1440, 700);

      // ---------- Shared row-state geometry (neutral icon block) ----------
      await goRoot();
      const icons = await page.evaluate(`(() => {
        const rowOf = (file) => document.querySelector('.dir-row[data-file="' + file + '"]');
        const dirRow = document.querySelector('.dir-row[data-kind="dir"][data-name="icons"]');
        const pick = (row) => {
          const el = row.querySelector('.file-icon');
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return { w: r.width, h: r.height, bg: s.backgroundColor, color: s.color, html: el.innerHTML.slice(0, 160) };
        };
        return { file: pick(rowOf('a.md')), folder: pick(dirRow), unknown: pick(rowOf('unknown.xyz')) };
      })()`);
      t.eq('BRW-02 file and folder icons share the same neutral 40px base block', [
        icons.file.w, icons.file.h, icons.folder.w, icons.folder.h,
        icons.file.bg, icons.folder.bg, icons.file.bg !== 'rgba(0, 0, 0, 0)',
      ], [40, 40, 40, 40, icons.file.bg, icons.file.bg, true]);
      t.eq('BRW-02 row icons keep their type markup', [
        icons.file.html.includes('file-type-icon-markdown'),
        icons.folder.html.includes('data-icon="folder"'),
        icons.unknown.html.includes('data-icon="draft"'),
      ], [true, true, true]);

      // ---------- Media playlist follows DOM order ----------
      await goRoot();
      await waitForMounted(page, 'media');
      await realClick(page, '.dir-sort[data-sort="name"]');
      await page.waitFor(`document.querySelector('.head-name')?.getAttribute('aria-sort') === 'descending'`, 2000);
      t.eq('BRW-02 name sort reorders media rows in the DOM', await page.evaluate(`Array.from(document.querySelectorAll('.dir-row[data-media]')).map((row) => row.dataset.file)`), ['wide.png', 'tone.wav', 'pixel.png', 'clip.mp4']);
      await realClick(page, '.dir-row[data-file="pixel.png"] a.nm');
      t.eq('BRW-02 media viewer opened from the sorted row', await page.waitFor(`document.querySelector('dialog.media-viewer')?.open === true`, 3000), true);
      t.eq('BRW-02 playlist position follows the sorted DOM order', await page.evaluate(`({ name: document.querySelector('.media-name')?.textContent, count: document.querySelector('.media-count')?.textContent.replace(/\\s+/g, ' ').trim() })`), { name: 'pixel.png', count: '3 / 4' });
      await realClick(page, 'dialog.media-viewer button[data-media="next"]');
      t.eq('BRW-02 next follows the sorted playlist', await page.waitFor(`document.querySelector('.media-name')?.textContent === 'clip.mp4' && document.querySelector('.media-count')?.textContent.replace(/\\s+/g, ' ').trim() === '4 / 4'`, 2000), true);
      await realClick(page, 'dialog.media-viewer button[data-media="close"]');
      await page.waitFor(`document.querySelector('dialog.media-viewer')?.open !== true`, 2000);

      // ---------- Head more menu: Esc / outside / download delay / export-png keep-open ----------
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/a.md`);
      await waitForMounted(page, 'islandhead');
      await waitForMounted(page, 'more');
      t.eq('BRW-02 mobile head collapses actions into the more menu', await page.waitFor(`document.querySelector('.island-more .more-btn')?.getBoundingClientRect().width > 0 && document.querySelectorAll('.island-more .more-panel .action').length >= 5`, 3000), true);
      t.eq('BRW-02 head more panel starts closed', await page.evaluate(`({ hidden: document.querySelector('.island-more .more-panel').hidden, expanded: document.querySelector('.island-more .more-btn').getAttribute('aria-expanded') })`), { hidden: true, expanded: 'false' });

      await realClick(page, '.island-more .more-btn');
      t.eq('BRW-02 head more menu opens with aria-expanded', await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false && document.querySelector('.island-more .more-btn').getAttribute('aria-expanded') === 'true'`, 1500), true);
      // export-png keeps the panel open for the completion check.
      await page.evaluate(`(() => {
        const panel = document.querySelector('.island-more .more-panel .page-actions');
        const real = panel.querySelector('#export-png');
        if (real) real.id = 'export-png-real';
        const fake = document.createElement('button');
        fake.className = 'action';
        fake.id = 'export-png';
        fake.textContent = '导出图片';
        panel.appendChild(fake);
        fake.click();
      })()`);
      await settle(page);
      t.eq('BRW-02 export-png leaves the more menu open', await page.evaluate(`document.querySelector('.island-more .more-panel').hidden`), false);
      await pressEscape(page);
      t.eq('BRW-02 Escape closes the head menu and keeps focus on the trigger', await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === true && document.activeElement?.classList.contains('more-btn')`, 1500), true);

      await realClick(page, '.island-more .more-btn');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 1500);
      await realClick(page, '.island-more .more-panel #copy-file');
      t.eq('BRW-02 non-download action closes the head menu immediately', await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === true`, 1000), true);

      await realClick(page, '.island-more .more-btn');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 1500);
      const outside = await outsidePoint(page);
      t('BRW-02 has an outside click target for the head menu', Boolean(outside), JSON.stringify(outside));
      await realClickAt(page, outside);
      t.eq('BRW-02 outside click closes the head menu', await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === true`, 1500), true);
      t.eq('BRW-02 outside click returns focus to the head menu trigger (unified focus policy)', await page.evaluate(`document.activeElement?.classList.contains('more-btn') || false`), true);

      await realClick(page, '.island-more .more-btn');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false`, 1500);
      const started = Date.now();
      await realClick(page, '.island-more .more-panel a[href*="?download=1"]');
      await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === true`, 1800);
      const elapsed = Date.now() - started;
      t.eq('BRW-02 head-menu download closes after the ~650ms delay', elapsed >= 500 && elapsed <= 1500, true, `${elapsed}ms`);

      // Metadata info menu collapses on mobile and lists every chip.
      await realClick(page, '.island-meta-menu .more-btn');
      t.eq('BRW-02 mobile info menu lists all metadata chips', await page.waitFor(`(() => {
        const panel = document.querySelector('.island-meta-menu .meta-panel');
        if (!panel || panel.hidden) return false;
        const chips = Array.from(panel.querySelectorAll('.island-meta-item'));
        return chips.length >= 5 && chips.every((chip) => getComputedStyle(chip).display !== 'none' && chip.getBoundingClientRect().width > 0);
      })()`, 1500), true);
      await pressEscape(page);
      t.eq('BRW-02 info menu closes with Escape', await page.waitFor(`document.querySelector('.island-meta-menu .meta-panel')?.hidden === true`, 1000), true);
      await page.setViewport(1440, 700);

      // ---------- Row more menu via >2 actions ----------
      await goRoot();
      await page.evaluate(`(() => {
        const row = document.querySelector('.dir-row[data-file="a.md"]');
        const actions = row.querySelector('.row-actions');
        for (const [label, href] of [['额外一', '/a.md?download=1'], ['额外二', '/a.md?download=1']]) {
          const a = document.createElement('a');
          a.className = 'dl';
          a.href = href;
          a.dataset.tip = label;
          a.innerHTML = '<span>' + label + '</span>';
          actions.appendChild(a);
        }
        window.dispatchEvent(new Event('resize'));
      })()`);
      t.eq('BRW-02 >2 actions collapse to one inline slot plus the more button', await page.waitFor(`(() => {
        const row = document.querySelector('.dir-row[data-file="a.md"]');
        const more = row.querySelector('.row-more');
        return more && more.hidden === false && more.querySelector('.more-btn').getBoundingClientRect().width > 0 && row.querySelectorAll('.row-actions > .dl:not(.more-btn)').length === 1 && row.querySelectorAll('.more-panel .dl').length === 2;
      })()`, 2000), true);
      t.eq('BRW-02 row action column keeps a fixed two-slot width', await page.evaluate(`getComputedStyle(document.querySelector('.dir-row[data-file="a.md"] .row-actions')).width`), '96px');
      await realClick(page, '.dir-row[data-file="a.md"] .row-more .more-btn');
      t.eq('BRW-02 row more menu opens without navigating', await page.waitFor(`document.querySelector('.dir-row[data-file="a.md"] .more-panel')?.hidden === false && location.pathname === '/'`, 1500), true);
      // Regression: the row menu must open with real, clickable items. The shared
      // action-menu protocol keeps the `.page-actions` body visible at all times
      // and stores open state only on the panel/trigger/data-menu-open, so a row
      // with >2 actions can never reopen with an empty popup.
      const rowPanel = await page.evaluate(`(() => {
        const row = document.querySelector('.dir-row[data-file="a.md"]');
        const panel = row.querySelector('.more-panel');
        const actions = panel.querySelector('.page-actions');
        return {
          panelHidden: panel.hidden,
          panelHeight: Math.round(panel.getBoundingClientRect().height),
          actionsHidden: actions.hidden,
          actionsDisplay: getComputedStyle(actions).display,
          itemWidths: Array.from(panel.querySelectorAll('.dl')).map((el) => Math.round(el.getBoundingClientRect().width)),
          expanded: row.querySelector('.row-more .more-btn').getAttribute('aria-expanded'),
          menuOpen: row.querySelector('.row-more').dataset.menuOpen,
        };
      })()`);
      t.eq('BRW-02 row more panel opens with visible clickable items', {
        panelHidden: rowPanel.panelHidden,
        actionsHidden: rowPanel.actionsHidden,
        actionsDisplay: rowPanel.actionsDisplay,
        itemsVisible: rowPanel.itemWidths.length === 2 && rowPanel.itemWidths.every((width) => width > 0),
        expanded: rowPanel.expanded,
        menuOpen: rowPanel.menuOpen,
        compactPanel: rowPanel.panelHeight <= 20,
      }, { panelHidden: false, actionsHidden: false, actionsDisplay: 'flex', itemsVisible: true, expanded: 'true', menuOpen: 'true', compactPanel: false });
      // The delegated more/menu handlers still work when an item is activated
      // programmatically: export-png keeps the panel open.
      await page.evaluate(`(() => {
        const row = document.querySelector('.dir-row[data-file="a.md"]');
        const panel = row.querySelector('.more-panel .page-actions');
        const fake = document.createElement('a');
        fake.className = 'dl';
        fake.id = 'export-png';
        fake.href = '#';
        fake.textContent = '导出图片';
        panel.appendChild(fake);
        fake.click();
      })()`);
      await settle(page);
      t.eq('BRW-02 row-menu export-png keeps the row menu open', await page.evaluate(`document.querySelector('.dir-row[data-file="a.md"] .more-panel').hidden`), false);
      await pressEscape(page);
      t.eq('BRW-02 Escape closes the row menu and keeps focus on its trigger', await page.waitFor(`document.querySelector('.dir-row[data-file="a.md"] .more-panel')?.hidden === true && document.activeElement?.classList.contains('more-btn')`, 1500), true);
      const rowClosed = await page.evaluate(`(() => { const row = document.querySelector('.dir-row[data-file="a.md"]'); return { menuOpen: row.querySelector('.row-more').dataset.menuOpen, bodyHidden: row.querySelector('.more-panel .page-actions').hidden, expanded: row.querySelector('.row-more .more-btn').getAttribute('aria-expanded'), triggers: row.querySelectorAll('.row-more .more-btn').length, items: row.querySelectorAll('.more-panel .dl').length }; })()`);
      t.eq('BRW-02 Escape leaves the row menu explicitly closed with its body slot and items intact', rowClosed, { menuOpen: 'false', bodyHidden: false, expanded: 'false', triggers: 1, items: 3 });

      await realClick(page, '.dir-row[data-file="a.md"] .row-more .more-btn');
      await page.waitFor(`document.querySelector('.dir-row[data-file="a.md"] .more-panel')?.hidden === false`, 1500);
      const rowOutside = await outsidePoint(page);
      await realClickAt(page, rowOutside);
      t.eq('BRW-02 outside click closes the row menu', await page.waitFor(`document.querySelector('.dir-row[data-file="a.md"] .more-panel')?.hidden === true`, 1500), true);
      t.eq('BRW-02 outside click stays on the directory page', await page.evaluate(`location.pathname`), '/');

      await realClick(page, '.dir-row[data-file="a.md"] .row-more .more-btn');
      await page.waitFor(`document.querySelector('.dir-row[data-file="a.md"] .more-panel')?.hidden === false`, 1500);
      const rowStarted = Date.now();
      await page.evaluate(`document.querySelector('.dir-row[data-file="a.md"] .more-panel .dl[href*="?download=1"]').click()`);
      await page.waitFor(`document.querySelector('.dir-row[data-file="a.md"] .more-panel')?.hidden === true`, 1800);
      const rowElapsed = Date.now() - rowStarted;
      t.eq('BRW-02 row-menu download closes after the ~650ms delay', rowElapsed >= 500 && rowElapsed <= 1500, true, `${rowElapsed}ms`);
      t.eq('BRW-02 row-menu download keeps the page', await page.evaluate(`location.pathname`), '/');
    });
  });
}
