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
// Native button activation on Enter needs a keyDown carrying text (rawKeyDown
// alone only fires keydown listeners; it does not run the button default action).
const pressButtonEnter = async (page) => {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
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
        ['empty', '搜索', ['dialog', 'true', 'gs-title'], '关闭搜索', ['combobox', '搜索文件名、目录名和内容', '搜索文件名、目录名和内容', 'gs-results', 'false', '100'], '当前目录 · 含隐藏/生成目录 · 文件名、目录名与文本内容', '输入关键词，搜索文件名、目录名和文件内容。', true, 'true', [], 0]);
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
        const fileByLabel = (label) => Array.from(document.querySelectorAll('.gs-file')).find((a) => a.getAttribute('aria-label') === label);
        const guideHeader = fileByLabel('打开 docs/guide.md 所在目录');
        const envHeader = fileByLabel('打开 .env 所在目录');
        return {
          summary: document.querySelector('.gs-summary')?.textContent,
          state: document.querySelector('.gs-results')?.dataset.state,
          items: options.length,
          sections,
          firstLabel: first?.getAttribute('aria-label'), firstHref: first?.getAttribute('href'), firstSelected: first?.getAttribute('aria-selected'),
          active: input?.getAttribute('aria-activedescendant'), firstId: first?.id, expanded: input?.getAttribute('aria-expanded'),
          footHidden: document.querySelector('.gs-foot')?.hidden, foot: document.querySelector('.gs-foot')?.textContent,
          marks: Array.from(document.querySelectorAll('.gs-item mark')).map((m) => m.textContent),
          badgeCount: document.querySelectorAll('.gs-file-count').length,
          guideHeaderHref: guideHeader?.getAttribute('href') || '',
          envHeaderHref: envHeader?.getAttribute('href') || '',
          lineHrefs: Array.from(document.querySelectorAll('.gs-line')).map((a) => a.getAttribute('href')),
          loadingScene: document.querySelector('.gs-item')?.getAttribute('data-loading-scene'),
        };
      })()`);
      t.eq('BRW-10 results render summary, path-first ordering, selection, directory header href and content-line hrefs',
        [rendered.summary, rendered.state, rendered.sections, rendered.firstLabel, rendered.firstHref, rendered.firstSelected, rendered.active, rendered.firstId, rendered.expanded, rendered.footHidden, rendered.foot, rendered.loadingScene],
        ['找到 10 个结果', 'results', 2, '打开 星舟-笔记.txt 所在目录', '/', 'true', 'gs-opt-1', 'gs-opt-1', 'true', false, '↑↓ 选择 · Enter 打开 · Esc 关闭', 'generic']);
      t.eq('BRW-10 file headers link to their parent directory, no line-count badge is shown, and HTML/Markdown lines point at ?raw=1',
        [rendered.guideHeaderHref, rendered.envHeaderHref, rendered.badgeCount, rendered.lineHrefs.includes('/page.html?raw=1#L2'), rendered.lineHrefs.includes('/docs/guide.md?raw=1#L5'), rendered.marks.every((m) => m === '星舟')],
        ['/docs/', '/', 0, true, true, true]);
      const completeFooter = await page.evaluate(`(() => {
        const wrap = document.querySelector('.gs-more-wrap');
        const retry = document.querySelector('[data-gs-more-retry]');
        const status = document.querySelector('[data-gs-more-status]');
        const dialogText = document.querySelector('.gs-dialog')?.innerText || '';
        return {
          summary: document.querySelector('.gs-summary')?.textContent,
          wrapHidden: wrap?.hidden === true,
          retryHidden: retry?.hidden === true,
          loadMoreButtons: document.querySelectorAll('[data-gs-more], .gs-more-btn').length,
          insideBody: retry?.closest('.gs-body') !== null || status?.closest('.gs-body') !== null,
          statusRole: status?.getAttribute('role'),
          statusLive: status?.getAttribute('aria-live'),
          oldNotice: [Boolean(document.querySelector('.gs-notice')), dialogText.includes('结果可能不完整'), dialogText.includes('搜索范围较大')],
        };
      })()`);
      t.eq('BRW-10 a complete result set shows no pagination area or load-more button and no retired partial notice',
        [completeFooter.summary, completeFooter.wrapHidden, completeFooter.retryHidden, completeFooter.loadMoreButtons, completeFooter.insideBody, completeFooter.statusRole, completeFooter.statusLive, completeFooter.oldNotice],
        ['找到 10 个结果', true, true, 0, false, 'status', 'polite', [false, false, false]]);
      await page.evaluate(`window.__gsRestoreFetch()`);

      // ---------- Default 3 matched lines + 展开全部 / 收起; no line-count badge; no-results state ----------
      await typeQuery(page, 'ui-many-marker');
      const manyState = (page) => page.evaluate(`(() => {
        const g = Array.from(document.querySelectorAll('.gs-group')).find((g) => g.getAttribute('aria-label') === 'ui-many-lines.txt');
        const visible = g ? Array.from(g.querySelectorAll('.gs-line:not([hidden])')) : [];
        const hidden = g ? Array.from(g.querySelectorAll('.gs-line[hidden]')) : [];
        const expand = g?.querySelector('[data-gs-expand]');
        const lastVisible = visible[visible.length - 1];
        const options = Array.from(document.querySelectorAll('[role=option]'));
        return {
          visible: visible.length, hidden: hidden.length,
          lines: visible.map((a) => a.querySelector('.gs-line-no')?.textContent || ''),
          expand: expand?.textContent, expanded: expand?.getAttribute('aria-expanded'),
          buttonLast: Boolean(g && expand && g.lastElementChild === expand),
          afterLastVisible: Boolean(lastVisible && expand && (lastVisible.compareDocumentPosition(expand) & Node.DOCUMENT_POSITION_FOLLOWING)),
          badgeCount: document.querySelectorAll('.gs-file-count').length,
          hint: g?.querySelector('.gs-more')?.textContent || '',
          options: options.length, visibleOptions: options.filter((o) => !o.hidden).length,
        };
      })()`);
      await stateIs(page, 'results');
      t.eq('BRW-10 a file with more than 3 matching lines shows 3 rows by default with 展开全部 at the end, no line-count badge and no 仅显示前 3 行 hint', await manyState(page), { visible: 3, hidden: 2, lines: ['1', '2', '3'], expand: '展开全部', expanded: 'false', buttonLast: true, afterLastVisible: true, badgeCount: 0, hint: '', options: 6, visibleOptions: 4 });
      await realClick(page, '.gs-group[aria-label="ui-many-lines.txt"] [data-gs-expand]');
      const expandedMany = await page.waitFor(`(() => { const g = Array.from(document.querySelectorAll('.gs-group')).find((g) => g.getAttribute('aria-label') === 'ui-many-lines.txt'); return g && g.querySelectorAll('.gs-line:not([hidden])').length === 5 && g.querySelector('[data-gs-expand]')?.textContent === '收起'; })()`, 3000);
      t.eq('BRW-10 展开全部 reveals every matched line and 收起 sits at the end of the expanded group (after line 5)', [expandedMany, await manyState(page)], [true, { visible: 5, hidden: 0, lines: ['1', '2', '3', '4', '5'], expand: '收起', expanded: 'true', buttonLast: true, afterLastVisible: true, badgeCount: 0, hint: '', options: 6, visibleOptions: 6 }]);
      // Arrow keys reach the revealed lines; collapsing a selected revealed line falls back to the file header.
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      for (let step = 0; step < 5; step += 1) await arrowDown(page);
      const selectedExtra = await activeId(page);
      await realClick(page, '.gs-group[aria-label="ui-many-lines.txt"] [data-gs-expand]');
      await page.waitFor(`document.querySelector('.gs-group[aria-label="ui-many-lines.txt"]')?.querySelector('[data-gs-expand]')?.textContent === '展开全部'`, 3000);
      const collapsedMany = await manyState(page);
      t.eq('BRW-10 arrows reach expanded lines; 收起 hides them again and a selected hidden line falls back to the file header',
        [selectedExtra, collapsedMany.visible, collapsedMany.hidden, collapsedMany.expand, collapsedMany.expanded, await activeId(page), await page.evaluate(`document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label')`)],
        ['gs-opt-6', 3, 2, '展开全部', 'false', 'gs-opt-1', '打开 ui-many-lines.txt 所在目录']);
      await typeQuery(page, '不存在的关键词zz');
      t.eq('BRW-10 no-results state keeps the query and hides results/footer', await stateIs(page, 'no-results') && await page.evaluate(`document.getElementById('gs-input')?.value === '不存在的关键词zz' && document.querySelector('.gs-state-text')?.textContent === '没有找到匹配的文件、目录或内容。' && document.querySelector('.gs-foot')?.hidden === true && document.getElementById('gs-input')?.getAttribute('aria-expanded') === 'false'`), true);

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
      // Clicking 展开全部 earlier may have left focus on a now-removed control;
      // arrow selection is defined for input focus, so focus the combobox first.
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      const beforeDown = await activeId(page);
      await arrowDown(page);
      const afterDown = await page.evaluate(`(() => ({ active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant'), selected: document.querySelector('.gs-item[aria-selected="true"]')?.id, label: document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label') }))()`);
      await arrowUp(page);
      const afterUp = await activeId(page);
      t.eq('BRW-10 arrow keys move aria-activedescendant between options while focus stays in the input', [beforeDown, afterDown.active, afterDown.selected, afterDown.label, afterUp, await focusId(page)], ['gs-opt-1', 'gs-opt-2', 'gs-opt-2', '打开 .env 所在目录', 'gs-opt-1', 'gs-input']);
      await typeQuery(page, '星舟-笔记');
      await stateIs(page, 'results');
      await arrowDown(page);
      await enter(page);
      const navigated = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && (() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === '星舟-笔记.txt'); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`, 6000);
      const returnRecord = await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`);
      t.eq('BRW-10 Enter on a file hit opens the parent directory with the file row highlighted, in view and the return record consumed', [navigated, returnRecord], [true, null]);

      // ---------- Clicking a nested file header opens its directory; only a content line opens the file ----------
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
      await openWithTrigger(page);
      await typeQuery(page, '星舟');
      await stateIs(page, 'results');
      await page.evaluate(`document.querySelector('a[aria-label="打开 docs/guide.md 所在目录"]').click()`);
      const dirJump = await page.waitFor(`location.pathname === '/docs/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && (() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === 'guide.md'); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`, 6000);
      const dirRecord = await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`);
      t.eq('BRW-10 clicking a file header opens the parent directory, scrolls to the file row and highlights it (not the file)', [dirJump, dirRecord, await page.evaluate(`Boolean(document.querySelector('.source-wrap'))`)], [true, null, false]);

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
      const audit = await page.evaluate(`(() => ({ url: location.href, searchEntries: performance.getEntriesByType('resource').filter((e) => e.name.includes('_search')).map((e) => e.name), storageKeys: Object.keys(localStorage).sort(), dirReturn: sessionStorage.getItem('mirador:dir-return') }))()`);
      t.eq('BRW-10 search requests stay same-origin, the URL is unchanged and no query state or pending dir-return record is left behind', [audit.url.includes('__mirador=search'), audit.searchEntries.every((u) => u.startsWith(server.url)), audit.searchEntries.length > 0, audit.storageKeys, audit.dirReturn], [false, true, true, [], null]);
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

async function paginationResults(t, ctx) {
  const tmp = await mkdtemp(join(tmpdir(), 'mirador-brw10-pagination-'));
  const root = join(tmp, 'root');
  await mkdir(root, { recursive: true });
  for (let i = 0; i < 55; i += 1) {
    const body = i === 0
      ? Array.from({ length: 5 }, (_, j) => `line ${j + 1} pagehitneedle`).join('\n') + '\n'
      : `pagehitneedle file ${i}\n`;
    await writeFile(join(root, `m-${String(i).padStart(2, '0')}.txt`), body);
  }
  const snapshot = (page) => page.evaluate(`(() => {
    const body = document.querySelector('.gs-body');
    const options = Array.from(document.querySelectorAll('[role=option]'));
    const wrap = document.querySelector('.gs-more-wrap');
    const retry = document.querySelector('[data-gs-more-retry]');
    const status = document.querySelector('[data-gs-more-status]');
    return {
      state: document.querySelector('.gs-results')?.dataset.state,
      summary: document.querySelector('.gs-summary')?.textContent,
      files: document.querySelectorAll('.gs-file').length,
      optionIds: options.map((o) => o.id),
      visibleOptionIds: options.filter((o) => !o.hidden).map((o) => o.id),
      hiddenOptions: options.filter((o) => o.hidden).length,
      selected: document.querySelector('.gs-item[aria-selected=true]')?.id || '',
      active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant') || '',
      busy: body?.getAttribute('aria-busy') || '',
      wrapHidden: wrap?.hidden ?? null,
      retryHidden: retry?.hidden ?? null,
      retryText: retry?.textContent ?? '',
      loadMoreButtons: document.querySelectorAll('[data-gs-more], .gs-more-btn').length,
      statusHidden: status?.hidden ?? null,
      statusText: status?.textContent ?? '',
      scrollTop: body ? Math.round(body.scrollTop) : -1,
      scrollHeight: body ? Math.round(body.scrollHeight) : -1,
      clientHeight: body ? Math.round(body.clientHeight) : -1,
      groups: Array.from(document.querySelectorAll('.gs-group')).map((g) => g.getAttribute('aria-label')),
      badgeCount: document.querySelectorAll('.gs-file-count').length,
    };
  })()`);
  const waitForPageOne = (page) => page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示 50 个结果' && document.querySelectorAll('.gs-file').length === 50`, 8000);
  const waitForAll = (page) => page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示全部 55 个结果' && document.querySelectorAll('.gs-file').length === 55`, 8000);
  const scrollBottom = (page) => page.evaluate(`(() => { const b = document.querySelector('.gs-body'); b.scrollTop = b.scrollHeight; b.dispatchEvent(new Event('scroll')); return Math.round(b.scrollTop); })()`);
  try {
    await withServer({ root, unitName: 'brw10-pagination' }, async (server) => {
      await ctx.withPage(async (page) => {
        await page.goto(`${server.url}/m-00.txt`);
        await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
        await openWithTrigger(page);
        // Record every search request; tests can delay or fail a cursor request.
        await page.evaluate(`(() => {
          const orig = window.fetch.bind(window);
          window.__gsPageProbe = { urls: [], aborts: 0 };
          window.__gsPageState = { delayMs: 0, failCursor: false };
          window.__gsRestoreFetch = () => { window.fetch = orig; };
          window.fetch = (input, init) => {
            const url = typeof input === 'string' ? input : input.url;
            if (!url.includes('_search')) return orig(input, init);
            window.__gsPageProbe.urls.push(url);
            const cursor = new URL(url, location.href).searchParams.get('cursor');
            if (cursor !== null && window.__gsPageState.failCursor) {
              window.__gsPageState.failCursor = false;
              return Promise.reject(new Error('load-more probe'));
            }
            if (cursor !== null && window.__gsPageState.delayMs > 0) {
              const delay = window.__gsPageState.delayMs;
              window.__gsPageState.delayMs = 0;
              return new Promise((resolve, reject) => {
                const timer = setTimeout(() => { orig(input, init).then(resolve, reject); }, delay);
                init?.signal?.addEventListener('abort', () => {
                  clearTimeout(timer);
                  window.__gsPageProbe.aborts += 1;
                  reject(new DOMException('Aborted', 'AbortError'));
                }, { once: true });
              });
            }
            return orig(input, init);
          };
        })()`);

        // ---------- Page one: 50 files, hidden status row, no load-more button/badge ----------
        await typeQuery(page, 'pagehitneedle');
        const pageOneReady = await waitForPageOne(page);
        const first = await snapshot(page);
        const firstShape = await page.evaluate(`(() => {
          const body = document.querySelector('.gs-body');
          const wrap = document.querySelector('.gs-more-wrap');
          const status = document.querySelector('[data-gs-more-status]');
          const retry = document.querySelector('[data-gs-more-retry]');
          const g = Array.from(document.querySelectorAll('.gs-group')).find((g) => g.getAttribute('aria-label') === 'm-00.txt');
          const visible = g ? Array.from(g.querySelectorAll('.gs-line:not([hidden])')) : [];
          const hidden = g ? Array.from(g.querySelectorAll('.gs-line[hidden]')) : [];
          const expand = g?.querySelector('[data-gs-expand]');
          return {
            listbox: [body?.getAttribute('role'), body?.id, body?.getAttribute('aria-labelledby')],
            statusOutside: status?.closest('.gs-body') === null && retry?.closest('.gs-body') === null,
            statusAfter: wrap ? body?.compareDocumentPosition(wrap) === Node.DOCUMENT_POSITION_FOLLOWING : false,
            status: [status?.getAttribute('role'), status?.getAttribute('aria-live')],
            loadMoreButtons: document.querySelectorAll('[data-gs-more], .gs-more-btn').length,
            badgeCount: document.querySelectorAll('.gs-file-count').length,
            five: { visible: visible.length, hidden: hidden.length, expand: expand?.textContent, expanded: expand?.getAttribute('aria-expanded'), buttonLast: Boolean(g && expand && g.lastElementChild === expand), hint: g?.querySelector('.gs-more')?.textContent || '' },
            oldNotice: [Boolean(document.querySelector('.gs-notice')), (document.querySelector('.gs-dialog')?.innerText || '').includes('结果可能不完整'), (document.querySelector('.gs-dialog')?.innerText || '').includes('搜索范围较大')],
          };
        })()`);
        t.eq('BRW-10 pagination first page loads 50 files with 已显示 copy, no load-more button and no line-count badge',
          [pageOneReady, first.state, first.summary, first.files, first.groups.includes('m-50.txt'), first.wrapHidden, first.retryHidden, first.loadMoreButtons, first.statusHidden, first.statusText, first.busy, first.badgeCount],
          [true, 'results', '已显示 50 个结果', 50, false, true, true, 0, true, '', '', 0]);
        t.eq('BRW-10 page one has 104 options (2 collapsed extras), 102 selectable, and defaults to 3 lines + 展开全部',
          [first.optionIds.length, first.optionIds.every((id, i) => id === `gs-opt-${i + 1}`), first.hiddenOptions, first.visibleOptionIds.length, first.selected, first.active, firstShape.five.visible, firstShape.five.hidden, firstShape.five.expand, firstShape.five.expanded, firstShape.five.buttonLast, firstShape.five.hint],
          [104, true, 2, 102, 'gs-opt-1', 'gs-opt-1', 3, 2, '展开全部', 'false', true, '']);
        t.eq('BRW-10 the hidden status row stays outside the listbox, with no load-more button and no retired notice',
          [firstShape.listbox, firstShape.statusOutside, firstShape.statusAfter, firstShape.status, firstShape.loadMoreButtons, firstShape.badgeCount, firstShape.oldNotice],
          [['listbox', 'gs-results', 'gs-title'], true, true, ['status', 'polite'], 0, 0, [false, false, false]]);

        // ---------- 展开全部 / 收起 on page one, including keyboard selection ----------
        await realClick(page, '.gs-group[aria-label="m-00.txt"] [data-gs-expand]');
        const expandedReady = await page.waitFor(`(() => { const g = Array.from(document.querySelectorAll('.gs-group')).find((g) => g.getAttribute('aria-label') === 'm-00.txt'); return g && g.querySelectorAll('.gs-line:not([hidden])').length === 5 && g.querySelector('[data-gs-expand]')?.textContent === '收起'; })()`, 3000);
        const expanded = await snapshot(page);
        t.eq('BRW-10 展开全部 reveals all 5 matched lines and joins them to keyboard selection without changing ids',
          [expandedReady, expanded.visibleOptionIds.length, expanded.hiddenOptions, expanded.optionIds.length, expanded.optionIds.every((id, i) => id === `gs-opt-${i + 1}`), expanded.selected, expanded.active],
          [true, 104, 0, 104, true, 'gs-opt-1', 'gs-opt-1']);
        await page.evaluate(`document.getElementById('gs-input').focus()`);
        for (let step = 0; step < 5; step += 1) await arrowDown(page);
        const extraSelected = await activeId(page);
        await realClick(page, '.gs-group[aria-label="m-00.txt"] [data-gs-expand]');
        await page.waitFor(`document.querySelector('.gs-group[aria-label="m-00.txt"] [data-gs-expand]')?.textContent === '展开全部'`, 3000);
        const collapsed = await snapshot(page);
        t.eq('BRW-10 collapsing hides the extra lines again and a selected collapsed line falls back to the file header',
          [extraSelected, collapsed.visibleOptionIds.length, collapsed.hiddenOptions, collapsed.active, collapsed.selected, collapsed.optionIds.length],
          ['gs-opt-6', 102, 2, 'gs-opt-1', 'gs-opt-1', 104]);

        // ---------- Scrolling to the bottom auto-loads page two in place (no button) ----------
        const scrollAtBottom = await scrollBottom(page);
        const autoLoaded = await waitForAll(page);
        const second = await snapshot(page);
        const afterScroll = await page.evaluate('window.__gsPageProbe');
        t.eq('BRW-10 scrolling to the bottom auto-loads the next page into the same list with no button or footer',
          [autoLoaded, second.state, second.summary, second.files, second.groups.includes('m-50.txt'), second.groups.includes('m-54.txt'), second.wrapHidden, second.retryHidden, second.loadMoreButtons, second.statusHidden, second.busy, second.badgeCount, second.optionIds.length, second.optionIds.every((id, i) => id === `gs-opt-${i + 1}`), second.hiddenOptions, second.visibleOptionIds.length, second.active, second.selected, second.visibleOptionIds.slice(0, 102).join(',') === first.visibleOptionIds.join(','), Math.abs(second.scrollTop - scrollAtBottom) <= 2, second.scrollTop < second.scrollHeight - second.clientHeight],
          [true, 'results', '已显示全部 55 个结果', 55, true, true, true, true, 0, true, '', 0, 114, true, 2, 112, 'gs-opt-1', 'gs-opt-1', true, true, true]);
        const autoCursor = new URL(afterScroll.urls[1], 'http://localhost').searchParams.get('cursor');
        t.eq('BRW-10 auto-load requests page two with the opaque cursor and no aborts',
          [afterScroll.urls.length, new URL(afterScroll.urls[0], 'http://localhost').searchParams.get('cursor'), /^v1\.51\.[0-9a-f]{16}$/.test(autoCursor || ''), afterScroll.aborts],
          [2, null, true, 0]);

        // ---------- Loading state: transient row with spinner + 正在加载更多…, no button ----------
        await typeQuery(page, 'pagehitneedle');
        await waitForPageOne(page);
        await page.evaluate(`window.__gsPageState.delayMs = 450`);
        await scrollBottom(page);
        const loadingShown = await page.waitFor(`document.querySelector('.gs-more-status')?.textContent === '正在加载更多…' && document.querySelector('.gs-body')?.getAttribute('aria-busy') === 'true' && document.querySelector('.gs-more-wrap')?.hidden === false`, 1500);
        const during = await snapshot(page);
        const duringShape = await page.evaluate(`(() => ({ retryHidden: document.querySelector('[data-gs-more-retry]')?.hidden, statusHidden: document.querySelector('.gs-more-status')?.hidden, loadMoreButtons: document.querySelectorAll('[data-gs-more], .gs-more-btn').length }))()`);
        t.eq('BRW-10 auto-load shows 正在加载更多…, marks the listbox busy and shows no button while keeping loaded results',
          [loadingShown, during.state, during.summary, during.files, during.statusHidden, during.statusText, during.wrapHidden, during.retryHidden, during.loadMoreButtons, during.busy, during.selected, during.active, duringShape.retryHidden, duringShape.statusHidden, duringShape.loadMoreButtons],
          [true, 'results', '已显示 50 个结果', 50, false, '正在加载更多…', false, true, 0, 'true', 'gs-opt-1', 'gs-opt-1', true, false, 0]);
        const delayedLoaded = await waitForAll(page);
        const delayed = await snapshot(page);
        t.eq('BRW-10 the delayed page appends and hides the status row at the end',
          [delayedLoaded, delayed.summary, delayed.files, delayed.wrapHidden, delayed.busy, delayed.statusHidden, delayed.loadMoreButtons],
          [true, '已显示全部 55 个结果', 55, true, '', true, 0]);

        // ---------- Auto-load failure keeps 50 files; scrolling does not auto-retry; 重试 recovers ----------
        await typeQuery(page, 'pagehitneedle');
        await waitForPageOne(page);
        await page.evaluate(`document.getElementById('gs-input').focus()`);
        await page.evaluate(`window.__gsPageState.failCursor = true`);
        await scrollBottom(page);
        const failed = await page.waitFor(`document.querySelector('.gs-more-status')?.textContent === '加载更多失败，请重试' && document.querySelector('[data-gs-more-retry]')?.hidden === false && document.querySelector('[data-gs-more-retry]')?.textContent === '重试'`, 4000);
        const error = await snapshot(page);
        const errorShape = await page.evaluate(`(() => ({ statusRole: document.querySelector('.gs-more-status')?.getAttribute('role'), bodyBusy: document.querySelector('.gs-body')?.getAttribute('aria-busy'), notice: Boolean(document.querySelector('.gs-notice')), state: document.querySelector('.gs-results')?.dataset.state, focus: document.activeElement?.id || '' }))()`);
        t.eq('BRW-10 a failed auto-load keeps the 50 loaded files, shows 加载更多失败，请重试 + 重试 and does not steal focus',
          [failed, error.state, error.summary, error.files, error.statusText, error.retryHidden, error.retryText, error.wrapHidden, error.loadMoreButtons, error.statusHidden, errorShape.statusRole, errorShape.bodyBusy, errorShape.notice, errorShape.focus, error.visibleOptionIds.length, error.hiddenOptions],
          [true, 'results', '已显示 50 个结果', 50, '加载更多失败，请重试', false, '重试', false, 0, false, 'status', null, false, 'gs-input', 102, 2]);
        const attemptsBefore = await page.evaluate('window.__gsPageProbe.urls.length');
        await scrollBottom(page);
        await sleep(500);
        const afterFailedScroll = await snapshot(page);
        const attemptsAfter = await page.evaluate('window.__gsPageProbe.urls.length');
        t.eq('BRW-10 a failed auto-load does not retry by itself when the list reaches the bottom again',
          [afterFailedScroll.files, afterFailedScroll.summary, afterFailedScroll.statusText, afterFailedScroll.retryHidden, attemptsAfter === attemptsBefore],
          [50, '已显示 50 个结果', '加载更多失败，请重试', false, true]);
        await realClick(page, '[data-gs-more-retry]');
        const retried = await waitForAll(page);
        const afterRetry = await snapshot(page);
        t.eq('BRW-10 重试 loads the remaining page, hides the status row and returns focus to the input',
          [retried, afterRetry.summary, afterRetry.files, afterRetry.statusText, afterRetry.wrapHidden, afterRetry.retryHidden, afterRetry.busy, await focusId(page)],
          [true, '已显示全部 55 个结果', 55, '', true, true, '', 'gs-input']);

        // ---------- A new query aborts an in-flight page and resets pagination ----------
        await typeQuery(page, 'pagehitneedle');
        await waitForPageOne(page);
        const abortsBeforeQuery = await page.evaluate('window.__gsPageProbe.aborts');
        await page.evaluate(`window.__gsPageState.delayMs = 700`);
        await scrollBottom(page);
        await page.waitFor(`document.querySelector('.gs-body')?.getAttribute('aria-busy') === 'true'`, 1500);
        await typeQuery(page, 'm-00');
        const resetReady = await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 1 个结果' && document.querySelectorAll('.gs-file').length === 1`, 8000);
        await sleep(900);
        const afterReset = await snapshot(page);
        const abortsAfterQuery = await page.evaluate('window.__gsPageProbe.aborts');
        t.eq('BRW-10 a new query aborts the in-flight page and starts from its own first page',
          [resetReady, afterReset.state, afterReset.summary, afterReset.files, afterReset.groups.join(','), afterReset.wrapHidden, afterReset.loadMoreButtons, afterReset.groups.includes('m-50.txt') === false, abortsAfterQuery > abortsBeforeQuery, afterReset.active, afterReset.selected],
          [true, 'results', '找到 1 个结果', 1, 'm-00.txt', true, 0, true, true, 'gs-opt-1', 'gs-opt-1']);

        // ---------- Route change closes and aborts an in-flight page ----------
        await typeQuery(page, 'pagehitneedle');
        await waitForPageOne(page);
        const abortsBeforeRoute = await page.evaluate('window.__gsPageProbe.aborts');
        await page.evaluate(`window.__gsPageState.delayMs = 700`);
        await scrollBottom(page);
        await page.waitFor(`document.querySelector('.gs-body')?.getAttribute('aria-busy') === 'true'`, 1500);
        await page.evaluate(`document.dispatchEvent(new CustomEvent('mirador:route-change', { detail: { url: location.href, pathname: location.pathname, search: '', hash: '' } }))`);
        const routedClosed = await overlayClosed(page);
        await sleep(900);
        const abortsAfterRoute = await page.evaluate('window.__gsPageProbe.aborts');
        t.eq('BRW-10 route change closes the modal and aborts an in-flight page without appending',
          [routedClosed, abortsAfterRoute > abortsBeforeRoute, await overlayClosed(page)],
          [true, true, true]);

        // ---------- Synthetic responses: zero-item pages with hasMore are not 无结果 ----------
        await page.evaluate('window.__gsRestoreFetch()');
        await openWithTrigger(page);
        await page.evaluate(`(() => {
          const orig = window.fetch.bind(window);
          window.__gsRestoreSynthetic = () => { window.fetch = orig; };
          window.__gsSynthProbe = { urls: [] };
          const reply = (payload) => Promise.resolve(new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } }));
          const late = { kind: 'file', path: 'late.txt', href: '/', pathMatch: true, lineCount: 0, lines: [] };
          window.fetch = (input, init) => {
            const url = typeof input === 'string' ? input : input.url;
            if (!url.includes('_search')) return orig(input, init);
            const cursor = new URL(url, location.href).searchParams.get('cursor');
            window.__gsSynthProbe.urls.push(url);
            if (cursor === null) return reply({ items: [], partial: true, stop: 'files', hasMore: true, nextCursor: 'v1.51.0000000000000001', scannedFiles: 5000, tookMs: 1 });
            return reply({ items: [late], partial: false, stop: 'complete', hasMore: false, nextCursor: null, scannedFiles: 1, tookMs: 1 });
          };
        })()`);
        await typeQuery(page, 'latehit');
        const lateReady = await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 1 个结果' && Boolean(document.querySelector('.gs-group[aria-label="late.txt"]'))`, 8000);
        const lateState = await page.evaluate(`(() => ({ state: document.querySelector('.gs-results')?.dataset.state, noResults: Boolean(document.querySelector('.gs-state-no-results')), files: document.querySelectorAll('.gs-file').length, wrapHidden: document.querySelector('.gs-more-wrap')?.hidden, label: document.querySelector('.gs-file')?.getAttribute('aria-label'), href: document.querySelector('.gs-file')?.getAttribute('href') }))()`);
        const synthOne = await page.evaluate('window.__gsSynthProbe');
        t.eq('BRW-10 an initial zero-item page with hasMore continues loading instead of reporting no results',
          [lateReady, lateState.state, lateState.noResults, lateState.files, lateState.wrapHidden, lateState.label, lateState.href, synthOne.urls.length, synthOne.urls.length === 2 && new URL(synthOne.urls[1], 'http://localhost').searchParams.get('q') === 'latehit'],
          [true, 'results', false, 1, true, '打开 late.txt 所在目录', '/', 2, true]);

        // ---------- Synthetic responses: scroll auto-load follows an empty page to the end ----------
        await page.evaluate(`(() => {
          const realFetch = window.fetch;
          window.__gsSynthProbe = { urls: [] };
          const reply = (payload) => Promise.resolve(new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } }));
          const mk = (i) => ({ kind: 'file', path: 'p-' + String(i).padStart(2, '0') + '.txt', href: '/', pathMatch: true, lineCount: 0, lines: [] });
          window.fetch = (input, init) => {
            const url = typeof input === 'string' ? input : input.url;
            if (!url.includes('_search')) return realFetch(input, init);
            const cursor = new URL(url, location.href).searchParams.get('cursor');
            window.__gsSynthProbe.urls.push(url);
            if (cursor === null) return reply({ items: Array.from({ length: 50 }, (_, i) => mk(i)), partial: false, stop: 'results', hasMore: true, nextCursor: 'v1.51.aaaa000000000001', scannedFiles: 51, tookMs: 1 });
            if (cursor === 'v1.51.aaaa000000000001') return reply({ items: [], partial: true, stop: 'files', hasMore: true, nextCursor: 'v1.52.bbbb000000000002', scannedFiles: 5000, tookMs: 1 });
            return reply({ items: [mk(50)], partial: false, stop: 'complete', hasMore: false, nextCursor: null, scannedFiles: 1, tookMs: 1 });
          };
        })()`);
        await typeQuery(page, 'needle-synthetic');
        const synthFirst = await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示 50 个结果' && document.querySelectorAll('.gs-file').length === 50`, 8000);
        const synthBeforeScroll = await snapshot(page);
        await scrollBottom(page);
        const synthDone = await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示全部 51 个结果' && document.querySelectorAll('.gs-file').length === 51`, 8000);
        const synthEnd = await snapshot(page);
        const synthTwo = await page.evaluate('window.__gsSynthProbe');
        t.eq('BRW-10 scroll auto-load follows an empty page and appends the final page without an error state',
          [synthFirst, synthBeforeScroll.wrapHidden, synthBeforeScroll.loadMoreButtons, synthBeforeScroll.statusHidden, synthDone, synthEnd.summary, synthEnd.files, synthEnd.wrapHidden, synthEnd.loadMoreButtons, synthEnd.statusText, synthEnd.optionIds.length, synthTwo.urls.length, synthTwo.urls.map((u) => new URL(u, 'http://localhost').searchParams.get('cursor'))],
          [true, true, 0, true, true, '已显示全部 51 个结果', 51, true, 0, '', 51, 3, [null, 'v1.51.aaaa000000000001', 'v1.52.bbbb000000000002']]);
        await page.evaluate('window.__gsRestoreSynthetic()');

        // ---------- File header → directory: scrolls the file row into view and highlights it ----------
        await page.goto(`${server.url}/m-00.txt`);
        await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
        await openWithTrigger(page);
        await typeQuery(page, 'pagehitneedle');
        await waitForPageOne(page);
        await scrollBottom(page);
        await waitForAll(page);
        await page.evaluate(`document.querySelector('a[aria-label="打开 m-50.txt 所在目录"]').click()`);
        const returnReady = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && (() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === 'm-50.txt'); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`, 8000);
        const returnState = await page.evaluate(`(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === 'm-50.txt'); const rect = row?.getBoundingClientRect(); const card = document.querySelector('.content-card'); return { highlighted: Boolean(row), visible: Boolean(rect && rect.top >= 0 && rect.bottom <= innerHeight), scrollTop: card ? Math.round(card.scrollTop) : -1, record: sessionStorage.getItem('mirador:dir-return'), hasSource: Boolean(document.querySelector('.source-wrap')) }; })()`);
        t.eq('BRW-10 clicking a file header on page two opens the directory, scrolls the far-down file row into view and highlights it', [returnReady, returnState.highlighted, returnState.visible, returnState.scrollTop > 0, returnState.hasSource, returnState.record], [true, true, true, true, false, null]);
        await sleep(2400);
        t.eq('BRW-10 the directory return highlight clears after its flash window', await page.evaluate(`document.querySelectorAll('.dir-row.is-return').length`), 0);
      });

      // ---------- Mobile: no load-more button, 44px 展开全部, scroll auto-load inside the sheet ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(390, 844);
        await page.goto(`${server.url}/m-00.txt`);
        await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
        await realClick(page, '#gs-trigger');
        await overlayOpen(page);
        await typeQuery(page, 'pagehitneedle');
        const mobileOne = await waitForPageOne(page);
        const mobileGeometry = await page.evaluate(`(() => { const body = document.querySelector('.gs-body'); const expand = document.querySelector('.gs-group[aria-label="m-00.txt"] [data-gs-expand]'); const e = expand?.getBoundingClientRect(); return { expandHeight: Math.round(e?.height || 0), loadMoreButtons: document.querySelectorAll('[data-gs-more], .gs-more-btn').length, wrapHidden: document.querySelector('.gs-more-wrap')?.hidden, scrollable: body.scrollHeight > body.clientHeight, overflow: document.documentElement.scrollWidth > innerWidth }; })()`);
        t.eq('BRW-10 mobile page one has no load-more button, a 44px 展开全部 control and a scrollable list inside the sheet',
          [mobileOne, mobileGeometry.loadMoreButtons, mobileGeometry.wrapHidden, mobileGeometry.expandHeight >= 44, mobileGeometry.scrollable, mobileGeometry.overflow],
          [true, 0, true, true, true, false]);
        await scrollBottom(page);
        const mobileDone = await waitForAll(page);
        await page.setViewport(320, 720);
        await sleep(80);
        const mobile320 = await page.evaluate(`(() => ({ files: document.querySelectorAll('.gs-file').length, wrapHidden: document.querySelector('.gs-more-wrap')?.hidden, loadMoreButtons: document.querySelectorAll('[data-gs-more], .gs-more-btn').length, scrollWidth: document.documentElement.scrollWidth, innerWidth, listOverflow: document.querySelector('.gs-list').scrollWidth > document.querySelector('.gs-list').clientWidth + 1 }))()`);
        t.eq('BRW-10 mobile scroll auto-load appends to 55 files with no horizontal overflow at 320px',
          [mobileDone, mobile320.files, mobile320.wrapHidden, mobile320.loadMoreButtons, mobile320.scrollWidth, mobile320.innerWidth, mobile320.listOverflow],
          [true, 55, true, 0, 320, 320, false]);
      });
    });
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
  }
}
export async function runBrw10Ui(t, ctx) {
  await mainFixture(t, ctx);
  await paginationResults(t, ctx);
}
