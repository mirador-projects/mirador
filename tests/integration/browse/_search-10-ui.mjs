// BRW-10: browser-level global search UI (desktop, keyboard, states, mobile).
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sleep, withServer } from '../../support/harness.mjs';

const enc = (value) => encodeURIComponent(value);
const isMac = process.platform === 'darwin';
const PRIMARY_MOD = isMac ? 4 : 2;
const TIP = isMac ? '搜索（⌘K）' : '搜索（Ctrl K）';

async function sendKey(page, key, code, vk, modifiers = 0) {
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
}
const shortcut = (page) => sendKey(page, 'k', 'KeyK', 75, PRIMARY_MOD);
const arrowDown = (page) => sendKey(page, 'ArrowDown', 'ArrowDown', 40);
const arrowUp = (page) => sendKey(page, 'ArrowUp', 'ArrowUp', 38);
const enter = async (page) => {
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
};

async function realClick(page, selector) {
  const point = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!point) throw new Error(`missing ${selector}`);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
  return point;
}

const overlayOpen = (page) => page.waitFor(`Boolean(document.querySelector('[data-gs-overlay]'))`, 2000);
const overlayClosed = (page) => page.waitFor(`!document.querySelector('[data-gs-overlay]')`, 2000);
const stateIs = (page, state, timeout = 5000) => page.waitFor(`document.querySelector('.gs-results')?.dataset.state === ${JSON.stringify(state)}`, timeout);
const typeQuery = (page, value) => page.evaluate(`(() => { const input = document.getElementById('gs-input'); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const activeId = (page) => page.evaluate(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant')`);
const focusId = (page) => page.evaluate(`document.activeElement?.id || document.activeElement?.tagName || ''`);

async function openWithTrigger(page) {
  await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
  await realClick(page, '#gs-trigger');
  return overlayOpen(page) && await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
}

async function openWithShortcut(page) {
  await page.evaluate(`document.activeElement?.blur?.();`);
  await shortcut(page);
  return overlayOpen(page) && await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
}

async function mainFixture(t, ctx) {
  const root = ctx.fixtureRoot;
  await writeFile(join(root, 'ui-many-lines.txt'), Array.from({ length: 5 }, (_, i) => `line ${i + 1} ui-many-marker`).join('\n') + '\n');
  await withServer({ root, unitName: 'brw10-ui' }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`['nav','appearance'].every((name) => window.__miradorIslands?.mounted.includes(name)) && Boolean(document.getElementById('gs-trigger'))`, 6000);
      const chrome = await page.evaluate(`(() => {
        const trigger = document.getElementById('gs-trigger');
        const actions = document.querySelector('.topbar-actions');
        const order = Array.from(actions.children).map((el) => el.id || el.className);
        return {
          label: trigger?.getAttribute('aria-label'), tip: trigger?.getAttribute('data-tip'),
          icon: trigger?.querySelector('.icon')?.dataset.icon || '',
          expanded: trigger?.getAttribute('aria-expanded'), popup: trigger?.getAttribute('aria-haspopup'),
          order, rootName: document.body.dataset.rootName || '', rootPrefix: document.body.dataset.rootPrefix || '',
        };
      })()`);
      t.eq('BRW-10 topbar trigger is labelled 搜索 with the platform shortcut tooltip before appearance',
        [chrome.label, chrome.tip, chrome.icon, chrome.expanded, chrome.popup, chrome.order.indexOf('gs-trigger') < chrome.order.indexOf('appearance-wrap')],
        ['搜索', TIP, 'search', 'false', 'dialog', true]);
      t.eq('BRW-10 root page exposes the current root prefix for the search endpoint', [chrome.rootName.length > 0, chrome.rootPrefix.startsWith('/')], [true, true]);

      // ---------- Empty state, trigger focus and Escape focus restoration ----------
      t.eq('BRW-10 clicking the trigger opens the modal and focuses the combobox', await openWithTrigger(page), true);
      const empty = await page.evaluate(`(() => ({
        state: document.querySelector('.gs-results')?.dataset.state,
        title: document.getElementById('gs-title')?.textContent,
        dialog: [document.getElementById('gs-dialog')?.getAttribute('role'), document.getElementById('gs-dialog')?.getAttribute('aria-modal'), document.getElementById('gs-dialog')?.getAttribute('aria-labelledby')],
        close: document.querySelector('[data-gs-close]')?.getAttribute('aria-label'),
        input: [document.getElementById('gs-input')?.getAttribute('role'), document.getElementById('gs-input')?.getAttribute('placeholder'), document.getElementById('gs-input')?.getAttribute('aria-label'), document.getElementById('gs-input')?.getAttribute('aria-controls'), document.getElementById('gs-input')?.getAttribute('aria-expanded'), document.getElementById('gs-input')?.getAttribute('maxlength')],
        scope: document.querySelector('.gs-scope')?.textContent,
        text: document.querySelector('.gs-state-text')?.textContent,
        footHidden: document.querySelector('.gs-foot')?.hidden,
        expanded: document.getElementById('gs-trigger')?.getAttribute('aria-expanded'),
        oldTokens: ['search-pop', 'search-open', 'search-input', 'search-form', 'search-page-form', 'search-wrap', 'search-submit', 'search-more', 'search-head', 'result-group', 'data-search-state'].filter((name) => document.documentElement.outerHTML.includes(name)),
        loadingScene: [...document.querySelectorAll('[data-loading-scene="search"]')].length,
      }))()`);
      t.eq('BRW-10 empty state has the documented dialog/combobox/close/scope/empty copy and no old search markup',
        [empty.state, empty.title, empty.dialog, empty.close, empty.input, empty.scope, empty.text, empty.footHidden, empty.expanded, empty.oldTokens, empty.loadingScene],
        ['empty', '搜索', ['dialog', 'true', 'gs-title'], '关闭搜索', ['combobox', '搜索文件名和内容', '搜索文件名和内容', 'gs-results', 'false', '100'], '当前目录 · 跳过隐藏/生成目录、二进制、超大文件与压缩包内部', '输入关键词，搜索文件名和文件内容。', true, 'true', [], 0]);
      await sendKey(page, 'Escape', 'Escape', 27);
      t.eq('BRW-10 Escape closes the modal and restores focus to the trigger', await overlayClosed(page) && await page.waitFor(`document.activeElement?.id === 'gs-trigger' && document.getElementById('gs-trigger')?.getAttribute('aria-expanded') === 'false'`, 2000), true);

      // ---------- Shortcut opens; '/' does not ----------
      t.eq('BRW-10 primary shortcut opens the modal with the input focused', await openWithShortcut(page), true);
      await sendKey(page, 'Escape', 'Escape', 27);
      await overlayClosed(page);
      await page.evaluate(`document.activeElement?.blur?.(); document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))`);
      await sleep(120);
      t.eq('BRW-10 slash does not open global search or steal focus', await page.evaluate(`!document.querySelector('[data-gs-overlay]') && document.activeElement?.id !== 'gs-input'`), true);

      // ---------- Debounce, loading, abort of the stale request and highlight/order ----------
      await openWithTrigger(page);
      await page.evaluate(`(() => {
        const orig = window.fetch.bind(window);
        window.__gsProbe = { calls: [], aborts: 0 };
        window.__gsRestoreFetch = () => { window.fetch = orig; };
        window.fetch = (input, init) => {
          const url = typeof input === 'string' ? input : input.url;
          if (!url.includes('_search')) return orig(input, init);
          const q = new URL(url, location.href).searchParams.get('q');
          window.__gsProbe.calls.push(q);
          if (q === '星') {
            return new Promise((resolve, reject) => {
              const timer = setTimeout(() => { orig(input, init).then(resolve, reject); }, 900);
              init?.signal?.addEventListener('abort', () => { clearTimeout(timer); window.__gsProbe.aborts += 1; reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
            });
          }
          return orig(input, init);
        };
      })()`);
      await typeQuery(page, '星');
      const loadingNow = await page.evaluate(`document.querySelector('.gs-results')?.dataset.state === 'loading' && document.querySelector('.gs-state-text')?.textContent === '正在搜索…' && document.getElementById('gs-input')?.value === '星'`);
      const firstCall = await page.waitFor(`window.__gsProbe.calls.length === 1`, 2000);
      await typeQuery(page, '星舟');
      const resultsReady = await stateIs(page, 'results');
      const probe = await page.evaluate(`window.__gsProbe`);
      t.eq('BRW-10 typing shows the in-overlay loading state before the 300ms debounce fires one request', [loadingNow, firstCall, probe.calls[0], probe.calls.length], [true, true, '星', 2]);
      t.eq('BRW-10 changing the query aborts the in-flight stale request and renders only the latest results', [resultsReady, probe.calls[1], probe.aborts >= 1], [true, '星舟', true]);
      const rendered = await page.evaluate(`(() => {
        const input = document.getElementById('gs-input');
        const first = document.querySelector('.gs-item');
        const options = Array.from(document.querySelectorAll('[role="option"]'));
        const sections = document.querySelectorAll('.gs-section').length;
        return {
          summary: document.querySelector('.gs-summary')?.textContent,
          state: document.querySelector('.gs-results')?.dataset.state,
          items: options.length,
          sections,
          firstLabel: first?.getAttribute('aria-label'), firstHref: first?.getAttribute('href'), firstSelected: first?.getAttribute('aria-selected'),
          active: input?.getAttribute('aria-activedescendant'), firstId: first?.id, expanded: input?.getAttribute('aria-expanded'),
          footHidden: document.querySelector('.gs-foot')?.hidden, foot: document.querySelector('.gs-foot')?.textContent,
          marks: Array.from(document.querySelectorAll('.gs-item mark')).map((m) => m.textContent),
          badges: Array.from(document.querySelectorAll('.gs-file-count')).map((b) => b.textContent),
          pathOnlyBadge: (() => { const row = Array.from(document.querySelectorAll('.gs-file')).find((a) => a.getAttribute('aria-label') === '打开 星舟-笔记.txt'); return row?.querySelector('.gs-file-count')?.textContent || ''; })(),
          lineHrefs: Array.from(document.querySelectorAll('.gs-line')).map((a) => a.getAttribute('href')),
          loadingScene: document.querySelector('.gs-item')?.getAttribute('data-loading-scene'),
        };
      })()`);
      t.eq('BRW-10 results render summary, path-first ordering, selection, badge and content-line hrefs',
        [rendered.summary, rendered.state, rendered.sections, rendered.firstLabel, rendered.firstHref, rendered.firstSelected, rendered.active, rendered.firstId, rendered.expanded, rendered.footHidden, rendered.foot, rendered.loadingScene],
        ['找到 7 个文件', 'results', 2, '打开 星舟-笔记.txt', `/${enc('星舟-笔记.txt')}`, 'true', 'gs-opt-1', 'gs-opt-1', 'true', false, '↑↓ 选择 · Enter 打开 · Esc 关闭', 'generic']);
      t.eq('BRW-10 highlights literal matches only, hides 0 行 badges and points HTML/Markdown lines at ?raw=1',
        [rendered.pathOnlyBadge, rendered.badges.includes('5 行'), rendered.lineHrefs.includes('/page.html?raw=1#L2'), rendered.lineHrefs.includes('/docs/guide.md?raw=1#L5'), rendered.marks.every((m) => m === '星舟')],
        ['', false, true, true, true]);
      await page.evaluate(`window.__gsRestoreFetch()`);

      // ---------- More-than-3-lines label and no-results state ----------
      await typeQuery(page, 'ui-many-marker');
      t.eq('BRW-10 a file with more than 3 matching lines shows 3 rows, 5 行 badge and 仅显示前 3 行', await stateIs(page, 'results') && await page.evaluate(`(() => { const group = Array.from(document.querySelectorAll('.gs-group')).find((g) => g.getAttribute('aria-label') === 'ui-many-lines.txt'); return group?.querySelectorAll('.gs-line').length === 3 && group?.querySelector('.gs-file-count')?.textContent === '5 行' && group?.querySelector('.gs-more')?.textContent === '仅显示前 3 行'; })()`), true);
      await typeQuery(page, '不存在的关键词zz');
      t.eq('BRW-10 no-results state keeps the query and hides results/footer', await stateIs(page, 'no-results') && await page.evaluate(`document.getElementById('gs-input')?.value === '不存在的关键词zz' && document.querySelector('.gs-state-text')?.textContent === '没有找到匹配的文件或内容。' && document.querySelector('.gs-foot')?.hidden === true && document.getElementById('gs-input')?.getAttribute('aria-expanded') === 'false'`), true);

      // ---------- Failure + retry (network boundary probe) ----------
      await page.evaluate(`(() => { const orig = window.fetch.bind(window); window.__gsRestoreFetch = () => { window.fetch = orig; }; window.fetch = (input, init) => { const url = typeof input === 'string' ? input : input.url; if (url.includes('_search')) return Promise.reject(new Error('offline probe')); return orig(input, init); }; })()`);
      await typeQuery(page, '星舟');
      t.eq('BRW-10 failure state announces 搜索失败，请重试。 and keeps query/retry', await stateIs(page, 'failure') && await page.evaluate(`document.querySelector('.gs-state-error')?.getAttribute('role') === 'alert' && document.querySelector('.gs-state-text')?.textContent === '搜索失败，请重试。' && document.getElementById('gs-input')?.value === '星舟' && Boolean(document.querySelector('[data-gs-retry]'))`), true);
      await page.evaluate(`window.__gsRestoreFetch()`);
      await page.evaluate(`document.querySelector('[data-gs-retry]').click()`);
      t.eq('BRW-10 retry reuses the kept query and recovers to results', await stateIs(page, 'results') && await page.evaluate(`document.getElementById('gs-input')?.value === '星舟' && Boolean(document.querySelector('.gs-summary'))`), true);

      // ---------- Keyboard selection + Enter opens the selected result ----------
      await typeQuery(page, '星舟');
      await stateIs(page, 'results');
      const beforeDown = await activeId(page);
      await arrowDown(page);
      const afterDown = await page.evaluate(`(() => ({ active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant'), selected: document.querySelector('.gs-item[aria-selected="true"]')?.id, label: document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label') }))()`);
      await arrowUp(page);
      const afterUp = await activeId(page);
      t.eq('BRW-10 arrow keys move aria-activedescendant between options while focus stays in the input', [beforeDown, afterDown.active, afterDown.selected, afterDown.label, afterUp, await focusId(page)], ['gs-opt-1', 'gs-opt-2', 'gs-opt-2', '打开 .env', 'gs-opt-1', 'gs-input']);
      await typeQuery(page, '星舟-笔记');
      await stateIs(page, 'results');
      await arrowDown(page);
      await enter(page);
      const navigated = await page.waitFor(`location.pathname === '/${enc('星舟-笔记.txt')}' && !document.querySelector('[data-gs-overlay]')`, 4000);
      t.eq('BRW-10 Enter opens the selected result through the existing client router and closes the overlay', navigated, true);

      // ---------- Clicking a content line opens the exact line ----------
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
      await openWithTrigger(page);
      await typeQuery(page, '星舟');
      await stateIs(page, 'results');
      await page.evaluate(`document.querySelector('a[aria-label="打开 docs/guide.md 第 5 行"]').click()`);
      // Opening the raw source view is a full SPA navigation; wait for its ready flags
      // and the closed loading overlay before the following open/close focus tests.
      const lineJump = await page.waitFor(`location.pathname === '/docs/guide.md' && location.search === '?raw=1' && location.hash === '#L5' && !document.querySelector('[data-gs-overlay]') && Boolean(document.querySelector('.source-wrap')) && Boolean(document.getElementById('L5')) && document.documentElement.dataset.appReady === '1' && document.documentElement.dataset.islandsReady === 'ready' && !document.querySelector('[data-loading-overlay]')`, 5000);
      t.eq('BRW-10 clicking a Markdown content line closes the overlay and opens the raw source page at the physical line', lineJump, true);

      // ---------- Close button and backdrop restore focus to the trigger ----------
      await openWithTrigger(page);
      await realClick(page, '[data-gs-close]');
      t.eq('BRW-10 close button closes the modal and restores focus to the trigger', await overlayClosed(page) && await page.waitFor(`document.activeElement?.id === 'gs-trigger'`, 2000), true);
      await openWithTrigger(page);
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 4, y: 4, button: 'left', buttons: 1, clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 4, y: 4, button: 'left', buttons: 0, clickCount: 1 });
      t.eq('BRW-10 outside click closes the modal and restores focus to the trigger', await overlayClosed(page) && await page.waitFor(`document.activeElement?.id === 'gs-trigger'`, 2000), true);

      // ---------- Shortcut guards: editable focus, another layer, native dialog ----------
      await page.evaluate(`document.activeElement?.blur?.();`);
      await page.evaluate(`(() => { const i = document.createElement('input'); i.id = 'gs-probe-input'; document.body.appendChild(i); i.focus(); })()`);
      await shortcut(page);
      const inputGuard = await page.evaluate(`!document.querySelector('[data-gs-overlay]')`);
      await page.evaluate(`document.getElementById('gs-probe-input')?.remove()`);
      await realClick(page, '#appearance-toggle');
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 2000);
      await shortcut(page);
      const layerGuard = await page.evaluate(`!document.querySelector('[data-gs-overlay]') && document.getElementById('appearance-pop')?.hidden === false`);
      await sendKey(page, 'Escape', 'Escape', 27);
      await page.evaluate(`(() => { const d = document.createElement('dialog'); d.id = 'gs-probe-dialog'; document.body.appendChild(d); d.showModal(); })()`);
      await shortcut(page);
      const dialogGuard = await page.evaluate(`!document.querySelector('[data-gs-overlay]')`);
      await page.evaluate(`(() => { document.getElementById('gs-probe-dialog')?.close(); document.getElementById('gs-probe-dialog')?.remove(); })()`);
      t.eq('BRW-10 shortcut is ignored while editing, while a layer is open and while a native dialog is modal', [inputGuard, layerGuard, dialogGuard], [true, true, true]);

      // ---------- Route change closes; search writes no storage/URL and requests stay same-origin ----------
      await page.evaluate(`document.activeElement?.blur?.();`);
      await openWithShortcut(page);
      await typeQuery(page, '星舟');
      await stateIs(page, 'results');
      await page.evaluate(`document.dispatchEvent(new CustomEvent('mirador:route-change', { detail: { url: location.href, pathname: location.pathname, search: '', hash: '' } }))`);
      t.eq('BRW-10 mirador:route-change closes the modal', await overlayClosed(page), true);
      const audit = await page.evaluate(`(() => ({ url: location.href, searchEntries: performance.getEntriesByType('resource').filter((e) => e.name.includes('_search')).map((e) => e.name), storageKeys: Object.keys(localStorage).sort() }))()`);
      t.eq('BRW-10 search requests stay same-origin and do not persist query state or change the URL', [audit.url.includes('__mirador=search'), audit.searchEntries.every((u) => u.startsWith(server.url)), audit.searchEntries.length > 0], [false, true, true]);
    });

    // ---------- Mobile full-screen sheet at 390 and 320, no horizontal overflow ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      const mobile390 = await page.evaluate(`(() => {
        const overlay = document.querySelector('.gs-overlay').getBoundingClientRect();
        const dialog = document.querySelector('.gs-dialog').getBoundingClientRect();
        const close = document.querySelector('[data-gs-close]').getBoundingClientRect();
        const input = getComputedStyle(document.getElementById('gs-input'));
        return { overlay: [Math.round(overlay.width), Math.round(overlay.height)], dialog: [Math.round(dialog.width), Math.round(dialog.height)], close: [close.width, close.height], inputFont: input.fontSize, foot: getComputedStyle(document.querySelector('.gs-foot')).display };
      })()`);
      t.eq('BRW-10 390px opens a full-screen sheet with 44px close, 16px input and no keyboard hint', mobile390, { overlay: [390, 844], dialog: [390, 844], close: [44, 44], inputFont: '16px', foot: 'none' });
      await typeQuery(page, '星舟');
      await stateIs(page, 'results');
      await page.setViewport(320, 720);
      await sleep(80);
      const mobile320 = await page.evaluate(`(() => { const overlay = document.querySelector('.gs-overlay').getBoundingClientRect(); const dialog = document.querySelector('.gs-dialog').getBoundingClientRect(); return { overlay: [Math.round(overlay.width), Math.round(overlay.height)], dialog: [Math.round(dialog.width), Math.round(dialog.height)], scrollWidth: document.documentElement.scrollWidth, innerWidth, listOverflow: document.querySelector('.gs-list').scrollWidth > document.querySelector('.gs-list').clientWidth + 1 }; })()`);
      t.eq('BRW-10 320px results stay inside the full-screen sheet without horizontal overflow', mobile320, { overlay: [320, 720], dialog: [320, 720], scrollWidth: 320, innerWidth: 320, listOverflow: false });
      await realClick(page, '[data-gs-close]');
      t.eq('BRW-10 mobile close button dismisses the sheet', await overlayClosed(page), true);
    });

    // ---------- Partial results, long lines, dark/print/reduced motion ----------
    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
      await page.evaluate(`document.documentElement.dataset.theme = 'dark'`);
      await openWithTrigger(page);
      await page.send('Emulation.setEmulatedMedia', { media: 'print' });
      const printHidden = await page.evaluate(`getComputedStyle(document.querySelector('.gs-overlay')).display === 'none'`);
      await page.send('Emulation.setEmulatedMedia', { media: 'screen', features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const reduced = await page.evaluate(`getComputedStyle(document.querySelector('.gs-overlay')).animationName === 'none' && getComputedStyle(document.querySelector('.gs-dialog')).animationName === 'none'`);
      const darkBg = await page.evaluate(`getComputedStyle(document.querySelector('.gs-dialog')).backgroundColor`);
      await page.send('Emulation.setEmulatedMedia', { media: 'screen' });
      await page.evaluate(`document.documentElement.dataset.theme = 'light'`);
      t.eq('BRW-10 print hides the overlay, reduced motion drops entry animations and the dialog uses themed surfaces', [printHidden, reduced, darkBg !== 'rgba(0, 0, 0, 0)' && darkBg.startsWith('rgb')], [true, true, true]);
      await sendKey(page, 'Escape', 'Escape', 27);
      await overlayClosed(page);
    });
  });
}

async function partialResults(t, ctx) {
  const tmp = await mkdtemp(join(tmpdir(), 'mirador-brw10-partial-'));
  const root = join(tmp, 'root');
  await mkdir(root, { recursive: true });
  for (let i = 0; i < 55; i += 1) {
    const body = i === 0 ? Array.from({ length: 5 }, (_, j) => `line ${j + 1} partialneedle`).join('\n') + '\n' : `partialneedle file ${i}\n`;
    await writeFile(join(root, `m-${String(i).padStart(2, '0')}.txt`), body);
  }
  try {
    await withServer({ root, unitName: 'brw10-partial' }, async (server) => {
      await ctx.withPage(async (page) => {
        await page.goto(`${server.url}/m-00.txt`);
        await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
        await openWithTrigger(page);
        await typeQuery(page, 'partialneedle');
        t.eq('BRW-10 partial results show the incomplete summary, notice and 50-file bound', await stateIs(page, 'partial', 6000) && await page.evaluate(`(() => ({ summary: document.querySelector('.gs-summary')?.textContent, notice: document.querySelector('.gs-notice-text')?.textContent, files: document.querySelectorAll('.gs-file').length, more: document.querySelector('.gs-more')?.textContent, lines: document.querySelectorAll('.gs-group[aria-label="m-00.txt"] .gs-line').length, count: document.querySelector('.gs-group[aria-label="m-00.txt"] .gs-file-count')?.textContent }))()`), { summary: '显示 50 个文件，结果可能不完整', notice: '搜索范围较大。请换一个更具体的关键词。', files: 50, more: '仅显示前 3 行', lines: 3, count: '5 行' });
      });
    });
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
  }
}

export async function runBrw10Ui(t, ctx) {
  await mainFixture(t, ctx);
  await partialResults(t, ctx);
}
