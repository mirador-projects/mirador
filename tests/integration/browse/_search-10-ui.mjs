// BRW-10: global search base UI (trigger, states, debounce, name/content result lists,
// expand/collapse, content-line navigation, keyboard, guards, mobile, theme) in real Chrome.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sleep, withServer } from '../../support/harness.mjs';
import { runBrw10Pages } from './_search-10-pages.mjs';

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
async function switchScope(page, scope) {
  await realClick(page, `.gs-tab[data-gs-scope='${scope}']`);
  await page.waitFor(`document.querySelector('.gs-tab.is-active')?.getAttribute('data-gs-scope') === ${JSON.stringify(scope)} && document.activeElement?.id === 'gs-input'`, 3000);
}
async function contentScopeResults(page, query, summary) {
  await switchScope(page, 'content');
  await stateIs(page, 'results');
  await page.waitFor(`document.querySelector('.gs-summary')?.textContent === ${JSON.stringify(summary)}`, 8000);
}

async function mainFixture(t, ctx) {
  const root = ctx.fixtureRoot;
  await writeFile(join(root, 'ui-many-lines.txt'), Array.from({ length: 5 }, (_, i) => `line ${i + 1} ui-many-marker`).join('\n') + '\n');
  await withServer({ root, unitName: 'brw10-ui' }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`['nav','appearance'].every((name) => window.__miradorIslands?.mounted.includes(name)) && Boolean(document.getElementById('gs-trigger'))`, 6000);
      const chrome = await page.evaluate(`(() => { const trigger = document.getElementById('gs-trigger'); const actions = document.querySelector('.topbar-actions'); const order = Array.from(actions.children).map((el) => el.id || el.className); return { label: trigger?.getAttribute('aria-label'), tip: trigger?.getAttribute('data-tip'), icon: trigger?.querySelector('.icon')?.dataset.icon || '', expanded: trigger?.getAttribute('aria-expanded'), popup: trigger?.getAttribute('aria-haspopup'), order, rootName: document.body.dataset.rootName || '', rootPrefix: document.body.dataset.rootPrefix || '' }; })()`);
      t.eq('BRW-10 topbar trigger is labelled 搜索 with the platform shortcut tooltip and sits first', [chrome.label, chrome.tip, chrome.icon, chrome.expanded, chrome.popup, chrome.order.indexOf('gs-trigger') < chrome.order.indexOf('appearance-wrap')], ['搜索', TIP, 'search', 'false', 'dialog', true]);
      t.eq('BRW-10 root page exposes the current root prefix for the search endpoint', [chrome.rootName.length > 0, chrome.rootPrefix.startsWith('/')], [true, true]);

      // ---------- Empty state, tabs, trigger focus and Escape focus restoration ----------
      t.eq('BRW-10 clicking the trigger opens the modal and focuses the combobox', await openWithTrigger(page), true);
      const empty = await page.evaluate(`(() => ({ state: document.querySelector('.gs-results')?.dataset.state, title: document.getElementById('gs-title')?.textContent, dialog: [document.getElementById('gs-dialog')?.getAttribute('role'), document.getElementById('gs-dialog')?.getAttribute('aria-modal'), document.getElementById('gs-dialog')?.getAttribute('aria-labelledby')], close: document.querySelector('[data-gs-close]')?.getAttribute('aria-label'), input: [document.getElementById('gs-input')?.getAttribute('role'), document.getElementById('gs-input')?.getAttribute('placeholder'), document.getElementById('gs-input')?.getAttribute('aria-label'), document.getElementById('gs-input')?.getAttribute('aria-controls'), document.getElementById('gs-input')?.getAttribute('aria-expanded'), document.getElementById('gs-input')?.getAttribute('maxlength')], tabs: { role: document.querySelector('.gs-tabs')?.getAttribute('role'), label: document.querySelector('.gs-tabs')?.getAttribute('aria-label'), items: Array.from(document.querySelectorAll('.gs-tab')).map((b) => [b.textContent, b.getAttribute('role'), b.getAttribute('aria-selected'), b.getAttribute('aria-controls'), b.tabIndex]) }, scopeHint: Boolean(document.querySelector('.gs-scope')), text: document.querySelector('.gs-state-text')?.textContent, footHidden: document.querySelector('.gs-foot')?.hidden, expanded: document.getElementById('gs-trigger')?.getAttribute('aria-expanded'), oldTokens: ['search-pop', 'search-open', 'search-input', 'search-form', 'search-page-form', 'search-wrap', 'search-submit', 'search-more', 'search-head', 'result-group', 'data-search-state'].filter((name) => document.documentElement.outerHTML.includes(name)), loadingScene: [...document.querySelectorAll('[data-loading-scene="search"]')].length }))()`);
      t.eq('BRW-10 empty state: name scope default, tabs, combobox, close and empty copy with no scope hint or old markup', [empty.state, empty.title, empty.dialog, empty.close, empty.input, empty.tabs, empty.scopeHint, empty.text, empty.footHidden, empty.expanded, empty.oldTokens, empty.loadingScene], ['empty', '搜索', ['dialog', 'true', 'gs-title'], '关闭搜索', ['combobox', '搜索文件名或目录名', '搜索文件名或目录名', 'gs-results', 'false', '100'], { role: 'tablist', label: '搜索范围', items: [['名称', 'tab', 'true', 'gs-results', 0], ['内容', 'tab', 'false', 'gs-results', -1]] }, false, '输入关键词，搜索文件名或目录名。', true, 'true', [], 0]);
      await sendKey(page, 'Escape', 'Escape', 27);
      t.eq('BRW-10 Escape closes the modal and restores focus to the trigger', await overlayClosed(page) && await page.waitFor(`document.activeElement?.id === 'gs-trigger' && document.getElementById('gs-trigger')?.getAttribute('aria-expanded') === 'false'`, 2000), true);
      t.eq('BRW-10 primary shortcut opens the modal with the input focused', await openWithShortcut(page), true);
      await sendKey(page, 'Escape', 'Escape', 27);
      await overlayClosed(page);
      await page.evaluate(`document.activeElement?.blur?.(); document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))`);
      await sleep(120);
      t.eq('BRW-10 slash does not open global search or steal focus', await page.evaluate(`!document.querySelector('[data-gs-overlay]') && document.activeElement?.id !== 'gs-input'`), true);

      // ---------- Debounce, loading, stale abort; name scope results ----------
      await openWithTrigger(page);
      await page.evaluate(`(() => { const orig = window.fetch.bind(window); window.__gsProbe = { calls: [], aborts: 0, urls: [] }; window.__gsRestoreFetch = () => { window.fetch = orig; }; window.fetch = (input, init) => { const url = typeof input === 'string' ? input : input.url; if (!url.includes('_search')) return orig(input, init); const q = new URL(url, location.href).searchParams.get('q'); window.__gsProbe.calls.push(q); window.__gsProbe.urls.push(url); if (q === '星') { return new Promise((resolve, reject) => { const timer = setTimeout(() => { orig(input, init).then(resolve, reject); }, 900); init?.signal?.addEventListener('abort', () => { clearTimeout(timer); window.__gsProbe.aborts += 1; reject(new DOMException('Aborted', 'AbortError')); }, { once: true }); }); } return orig(input, init); }; })()`);
      await typeQuery(page, '星');
      const loadingNow = await page.evaluate(`document.querySelector('.gs-results')?.dataset.state === 'loading' && document.querySelector('.gs-state-text')?.textContent === '正在搜索…' && document.getElementById('gs-input')?.value === '星'`);
      const firstCall = await page.waitFor(`window.__gsProbe.calls.length === 1`, 2000);
      await typeQuery(page, '星舟');
      const resultsReady = await stateIs(page, 'results');
      const probe = await page.evaluate(`window.__gsProbe`);
      t.eq('BRW-10 typing shows loading before the 300ms debounce and a new query aborts the stale request', [loadingNow, firstCall, probe.calls[0], probe.calls.length, probe.calls[1], probe.aborts >= 1, resultsReady], [true, true, '星', 2, '星舟', true, true]);
      const nameView = await page.evaluate(`(() => { const first = document.querySelector('.gs-item'); const options = Array.from(document.querySelectorAll('[role=option]')); return { summary: document.querySelector('.gs-summary')?.textContent, state: document.querySelector('.gs-results')?.dataset.state, sections: document.querySelectorAll('.gs-section').length, sectionKinds: Array.from(document.querySelectorAll('.gs-section')).map((s) => s.getAttribute('data-gs-section')), options: options.length, firstLabel: first?.getAttribute('aria-label'), firstHref: first?.getAttribute('href'), firstSelected: first?.getAttribute('aria-selected'), active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant'), firstId: first?.id, dirs: document.querySelectorAll('.gs-dir').length, groups: document.querySelectorAll('.gs-group').length, lines: document.querySelectorAll('.gs-line').length, expands: document.querySelectorAll('[data-gs-expand]').length, badgeCount: document.querySelectorAll('.gs-file-count').length, marks: Array.from(document.querySelectorAll('.gs-item mark')).map((m) => m.textContent), footHidden: document.querySelector('.gs-foot')?.hidden, foot: document.querySelector('.gs-foot')?.textContent, loadingScene: first?.getAttribute('data-loading-scene'), hasFileWord: (document.querySelector('.gs-summary')?.textContent || '').includes('个文件') }; })()`);
      t.eq('BRW-10 name scope shows only name hits: 星舟-笔记.txt, no content lines and Enter locates', [nameView.summary, nameView.state, nameView.sections, nameView.sectionKinds, nameView.options, nameView.firstLabel, nameView.firstHref, nameView.firstSelected, nameView.active, nameView.firstId, nameView.dirs, nameView.groups, nameView.lines, nameView.expands, nameView.badgeCount, nameView.marks, nameView.footHidden, nameView.foot, nameView.loadingScene, nameView.hasFileWord], ['找到 1 个结果', 'results', 1, ['path'], 1, '打开 星舟-笔记.txt 所在目录', '/', 'true', 'gs-opt-1', 'gs-opt-1', 0, 1, 0, 0, 0, ['星舟'], false, '↑↓ 选择 · Enter 定位 · Esc 关闭', 'generic', false]);
      t.eq('BRW-10 search requests carry the active scope', probe.urls.every((url) => new URL(url, server.url).searchParams.get('scope') === 'name'), true);

      // ---------- Switch to content scope: only files with matched lines, no folders ----------
      await contentScopeResults(page, '星舟', '找到 9 个文件');
      const contentView = await page.evaluate(`(() => { const first = document.querySelector('.gs-item'); const options = Array.from(document.querySelectorAll('[role=option]')); return { summary: document.querySelector('.gs-summary')?.textContent, activeTab: document.querySelector('.gs-tab.is-active')?.textContent, placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), label: document.getElementById('gs-input')?.getAttribute('aria-label'), value: document.getElementById('gs-input')?.value, focus: document.activeElement?.id || '', groups: document.querySelectorAll('.gs-group').length, dirs: document.querySelectorAll('.gs-dir').length, lines: document.querySelectorAll('.gs-line').length, expands: document.querySelectorAll('[data-gs-expand]').length, options: options.length, firstLabel: first?.getAttribute('aria-label'), firstSelected: first?.getAttribute('aria-selected'), active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant'), marks: Array.from(document.querySelectorAll('.gs-item mark')).map((m) => m.textContent), lineHrefs: Array.from(document.querySelectorAll('.gs-line')).map((a) => a.getAttribute('href')), sections: Array.from(document.querySelectorAll('.gs-section')).map((s) => s.getAttribute('data-gs-section')), foot: document.querySelector('.gs-foot')?.textContent, badgeCount: document.querySelectorAll('.gs-file-count').length, loadMore: document.querySelectorAll('[data-gs-more], .gs-more-btn').length, oldNotice: Boolean(document.querySelector('.gs-notice')) }; })()`);
      t.eq('BRW-10 switching to 内容 keeps the query, shows only content matches and no directory rows', [contentView.summary, contentView.activeTab, contentView.placeholder, contentView.label, contentView.value, contentView.focus, contentView.groups, contentView.dirs, contentView.lines, contentView.expands, contentView.options, contentView.firstLabel, contentView.firstSelected, contentView.active, contentView.sections, contentView.foot, contentView.badgeCount, contentView.loadMore, contentView.oldNotice], ['找到 9 个文件', '内容', '搜索文件内容', '搜索文件内容', '星舟', 'gs-input', 9, 0, 10, 0, 19, '打开 .env 所在目录', 'true', 'gs-opt-1', ['content'], '↑↓ 选择 · Enter 打开 · Esc 关闭', 0, 0, false]);
      t.eq('BRW-10 content scope covers hidden/generated files and keeps raw source line links and highlighting', [contentView.lineHrefs.includes('/page.html?raw=1#L2C20-21'), contentView.lineHrefs.includes('/docs/guide.md?raw=1#L5C5-6'), contentView.lineHrefs.includes('/.hidden/secret.md?raw=1#L3C1-2'), contentView.lineHrefs.includes('/target/build.txt#L1C1-2'), contentView.lineHrefs.includes('/node_modules/pkg/index.js#L1C4-5'), contentView.marks.every((m) => m === '星舟')], [true, true, true, true, true, true]);

      // ---------- Content scope: default 3 lines + 展开全部/收起, arrows, no badge ----------
      await typeQuery(page, 'ui-many-marker');
      await stateIs(page, 'results');
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 1 个文件'`, 5000);
      const manyState = (page) => page.evaluate(`(() => { const g = Array.from(document.querySelectorAll('.gs-group')).find((g) => g.getAttribute('aria-label') === 'ui-many-lines.txt'); const visible = g ? Array.from(g.querySelectorAll('.gs-line:not([hidden])')) : []; const hidden = g ? Array.from(g.querySelectorAll('.gs-line[hidden]')) : []; const expand = g?.querySelector('[data-gs-expand]'); const lastVisible = visible[visible.length - 1]; const options = Array.from(document.querySelectorAll('[role=option]')); return { visible: visible.length, hidden: hidden.length, lines: visible.map((a) => a.querySelector('.gs-line-no')?.textContent || ''), expand: expand?.textContent, expanded: expand?.getAttribute('aria-expanded'), buttonLast: Boolean(g && expand && g.lastElementChild === expand), afterLastVisible: Boolean(lastVisible && expand && (lastVisible.compareDocumentPosition(expand) & Node.DOCUMENT_POSITION_FOLLOWING)), badgeCount: document.querySelectorAll('.gs-file-count').length, hint: g?.querySelector('.gs-more')?.textContent || '', options: options.length, visibleOptions: options.filter((o) => !o.hidden).length }; })()`);
      t.eq('BRW-10 a file with >3 matched lines shows 3 rows by default with 展开全部 at the end', await manyState(page), { visible: 3, hidden: 2, lines: ['1', '2', '3'], expand: '展开全部', expanded: 'false', buttonLast: true, afterLastVisible: true, badgeCount: 0, hint: '', options: 6, visibleOptions: 4 });
      await realClick(page, '.gs-group[aria-label="ui-many-lines.txt"] [data-gs-expand]');
      const expandedMany = await page.waitFor(`(() => { const g = Array.from(document.querySelectorAll('.gs-group')).find((g) => g.getAttribute('aria-label') === 'ui-many-lines.txt'); return g && g.querySelectorAll('.gs-line:not([hidden])').length === 5 && g.querySelector('[data-gs-expand]')?.textContent === '收起'; })()`, 3000);
      t.eq('BRW-10 展开全部 shows all matched lines and 收起 is at the end of the expanded group', [expandedMany, await manyState(page)], [true, { visible: 5, hidden: 0, lines: ['1', '2', '3', '4', '5'], expand: '收起', expanded: 'true', buttonLast: true, afterLastVisible: true, badgeCount: 0, hint: '', options: 6, visibleOptions: 6 }]);
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      for (let step = 0; step < 5; step += 1) await arrowDown(page);
      const selectedExtra = await activeId(page);
      await realClick(page, '.gs-group[aria-label="ui-many-lines.txt"] [data-gs-expand]');
      await page.waitFor(`document.querySelector('.gs-group[aria-label="ui-many-lines.txt"]')?.querySelector('[data-gs-expand]')?.textContent === '展开全部'`, 3000);
      const collapsedMany = await manyState(page);
      t.eq('BRW-10 arrows reach expanded lines; 收起 hides them again and a selected hidden line falls back to the file header', [selectedExtra, collapsedMany.visible, collapsedMany.hidden, collapsedMany.expand, collapsedMany.expanded, await activeId(page), await page.evaluate(`document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label')`)], ['gs-opt-6', 3, 2, '展开全部', 'false', 'gs-opt-1', '打开 ui-many-lines.txt 所在目录']);

      // ---------- The same query in 名称 does not return content-only files ----------
      await typeQuery(page, 'ui-many-marker');
      await switchScope(page, 'name');
      await stateIs(page, 'no-results');
      const nameNoResults = await page.evaluate(`(() => ({ state: document.querySelector('.gs-results')?.dataset.state, text: document.querySelector('.gs-state-text')?.textContent, footHidden: document.querySelector('.gs-foot')?.hidden, expanded: document.getElementById('gs-input')?.getAttribute('aria-expanded'), placeholder: document.getElementById('gs-input')?.getAttribute('placeholder') }))()`);
      t.eq('BRW-10 名称 does not return content-only matches and uses the name no-results copy', [nameNoResults.state, nameNoResults.text, nameNoResults.footHidden, nameNoResults.expanded, nameNoResults.placeholder], ['no-results', '没有找到匹配的文件或目录。', true, 'false', '搜索文件名或目录名']);
      await switchScope(page, 'content');
      await stateIs(page, 'results');
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 1 个文件'`, 5000);
      t.eq('BRW-10 switching back to 内容 reruns the kept query and finds the content-only file', await page.evaluate(`document.getElementById('gs-input')?.value === 'ui-many-marker' && document.querySelectorAll('.gs-group').length === 1`), true);

      // ---------- Failure + retry (network boundary probe), keeping the query ----------
      await typeQuery(page, '星舟');
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 9 个文件'`, 5000);
      await page.evaluate(`(() => { const orig = window.fetch.bind(window); window.__gsRestoreFetch = () => { window.fetch = orig; }; window.fetch = (input, init) => { const url = typeof input === 'string' ? input : input.url; if (url.includes('_search')) return Promise.reject(new Error('offline probe')); return orig(input, init); }; })()`);
      await typeQuery(page, '星舟');
      t.eq('BRW-10 failure state announces 搜索失败，请重试。 and keeps query/retry', await stateIs(page, 'failure') && await page.evaluate(`document.querySelector('.gs-state-error')?.getAttribute('role') === 'alert' && document.querySelector('.gs-state-text')?.textContent === '搜索失败，请重试。' && document.getElementById('gs-input')?.value === '星舟' && Boolean(document.querySelector('[data-gs-retry]'))`), true);
      await page.evaluate(`window.__gsRestoreFetch()`);
      await page.evaluate(`document.querySelector('[data-gs-retry]').click()`);
      t.eq('BRW-10 retry reuses the kept query and recovers to results', await stateIs(page, 'results') && await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 9 个文件'`, 5000), true);

      // ---------- Keyboard selection stays in the combobox; content lines open the source -----------------
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      const beforeDown = await activeId(page);
      await arrowDown(page);
      const afterDown = await page.evaluate(`(() => ({ active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant'), selected: document.querySelector('.gs-item[aria-selected="true"]')?.id, label: document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label') }))()`);
      await arrowUp(page);
      t.eq('BRW-10 arrow keys move aria-activedescendant between options while focus stays in the input', [beforeDown, afterDown.active, afterDown.selected, afterDown.label, await activeId(page), await focusId(page)], ['gs-opt-1', 'gs-opt-2', 'gs-opt-2', '打开 .env 第 1 行', 'gs-opt-1', 'gs-input']);
      await realClick(page, 'a[aria-label="打开 docs/guide.md 所在目录"]');
      const dirJump = await page.waitFor(`location.pathname === '/docs/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && (() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === 'guide.md'); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`, 6000);
      t.eq('BRW-10 content-scope file headers open the parent directory, scroll to the file row and highlight it', [dirJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`), await page.evaluate(`Boolean(document.querySelector('.source-wrap'))`)], [true, null, false]);
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
      await openWithTrigger(page);
      await typeQuery(page, '星舟');
      await contentScopeResults(page, '星舟', '找到 9 个文件');
      await realClick(page, 'a[aria-label="打开 docs/guide.md 第 5 行"]');
      const lineJump = await page.waitFor(`location.pathname === '/docs/guide.md' && location.search === '?raw=1' && location.hash === '#L5C5-6' && !document.querySelector('[data-gs-overlay]') && Boolean(document.querySelector('.source-wrap')) && Boolean(document.getElementById('L5')) && document.documentElement.dataset.appReady === '1' && document.documentElement.dataset.islandsReady === 'ready' && !document.querySelector('[data-loading-overlay]')`, 5000);
      t.eq('BRW-10 clicking a Markdown content line opens the raw source page at the physical line', lineJump, true);
      await page.waitFor(`document.querySelectorAll('.source-target-match').length === 1`, 4000);
      const rangeTarget = await page.evaluate(`(() => { const band = document.querySelector('.source-target-line'); const mark = document.querySelector('.source-target-match'); const card = document.querySelector('.content-card'); const b = band?.getBoundingClientRect(); const m = mark?.getBoundingClientRect(); const c = card?.getBoundingClientRect(); const a = document.getElementById('L5')?.getBoundingClientRect(); return { bandH: b ? Math.round(b.height) : 0, bandAligned: Boolean(b && a && Math.abs(b.top - a.top) <= 1), marks: document.querySelectorAll('.source-target-match').length, matchVisible: Boolean(m && c && m.top >= c.top && m.bottom <= c.bottom), matchW: m ? Math.round(m.width) : 0, matchH: m ? Math.round(m.height) : 0, gutter: document.querySelector('.gutter a.target')?.id || '', overlays: document.querySelectorAll('.source-target-line').length }; })()`);
      t.eq('BRW-10 the content-line jump highlights a full 21px row band and the exact match, covering the gutter row (no separate gutter target)', [rangeTarget.overlays, rangeTarget.bandH, rangeTarget.bandAligned, rangeTarget.marks, rangeTarget.matchW > 0, rangeTarget.matchH, rangeTarget.matchVisible, rangeTarget.gutter], [1, 21, true, 1, true, 21, true, '']);

      // ---------- Close button, backdrop, shortcut guards, route change and storage audit ----------
      await openWithTrigger(page);
      await realClick(page, '[data-gs-close]');
      t.eq('BRW-10 close button closes the modal and restores focus to the trigger', await overlayClosed(page) && await page.waitFor(`document.activeElement?.id === 'gs-trigger'`, 2000), true);
      await openWithTrigger(page);
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 4, y: 4, button: 'left', buttons: 1, clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 4, y: 4, button: 'left', buttons: 0, clickCount: 1 });
      t.eq('BRW-10 outside click closes the modal and restores focus to the trigger', await overlayClosed(page) && await page.waitFor(`document.activeElement?.id === 'gs-trigger'`, 2000), true);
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
      await page.evaluate(`document.activeElement?.blur?.();`);
      await openWithShortcut(page);
      await typeQuery(page, '星舟');
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 1 个结果'`, 5000);
      await page.evaluate(`document.dispatchEvent(new CustomEvent('mirador:route-change', { detail: { url: location.href, pathname: location.pathname, search: '', hash: '' } }))`);
      t.eq('BRW-10 mirador:route-change closes the modal', await overlayClosed(page), true);
      const audit = await page.evaluate(`(() => ({ url: location.href, searchEntries: performance.getEntriesByType('resource').filter((e) => e.name.includes('_search')).map((e) => e.name), storageKeys: Object.keys(localStorage).sort(), dirReturn: sessionStorage.getItem('mirador:dir-return') }))()`);
      t.eq('BRW-10 search requests are same-origin with scope, URL unchanged, no query state or pending dir-return record', [audit.url.includes('__mirador=search'), audit.searchEntries.length > 0, audit.searchEntries.every((u) => u.startsWith(server.url) && new URL(u).searchParams.get('scope') !== null), audit.storageKeys, audit.dirReturn], [false, true, true, [], null]);
    });

    // ---------- Mobile full-screen sheet at 390 and 320, tabs, no overflow ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      const mobile390 = await page.evaluate(`(() => { const overlay = document.querySelector('.gs-overlay').getBoundingClientRect(); const dialog = document.querySelector('.gs-dialog').getBoundingClientRect(); const close = document.querySelector('[data-gs-close]').getBoundingClientRect(); const input = getComputedStyle(document.getElementById('gs-input')); const tabs = Array.from(document.querySelectorAll('.gs-tab')).map((b) => Math.round(b.getBoundingClientRect().height)); return { overlay: [Math.round(overlay.width), Math.round(overlay.height)], dialog: [Math.round(dialog.width), Math.round(dialog.height)], close: [close.width, close.height], inputFont: input.fontSize, foot: getComputedStyle(document.querySelector('.gs-foot')).display, tabs }; })()`);
      t.eq('BRW-10 390px opens a full-screen sheet with 44px close, 16px input, 44px tabs and no keyboard hint', [mobile390.overlay, mobile390.dialog, mobile390.close, mobile390.inputFont, mobile390.foot, mobile390.tabs.every((h) => h >= 44)], [[390, 844], [390, 844], [44, 44], '16px', 'none', true]);
      await typeQuery(page, '星舟');
      await stateIs(page, 'results');
      await contentScopeResults(page, '星舟', '找到 9 个文件');
      await page.setViewport(320, 720);
      await sleep(100);
      const mobile320 = await page.evaluate(`(() => { const overlay = document.querySelector('.gs-overlay').getBoundingClientRect(); const dialog = document.querySelector('.gs-dialog').getBoundingClientRect(); return { overlay: [Math.round(overlay.width), Math.round(overlay.height)], dialog: [Math.round(dialog.width), Math.round(dialog.height)], scrollWidth: document.documentElement.scrollWidth, innerWidth, listOverflow: document.querySelector('.gs-list').scrollWidth > document.querySelector('.gs-list').clientWidth + 1, tabsOverflow: Array.from(document.querySelectorAll('.gs-tab')).some((b) => b.getBoundingClientRect().right > innerWidth + 0.5) }; })()`);
      t.eq('BRW-10 320px content results and tabs stay inside the full-screen sheet without horizontal overflow', mobile320, { overlay: [320, 720], dialog: [320, 720], scrollWidth: 320, innerWidth: 320, listOverflow: false, tabsOverflow: false });
      await realClick(page, '[data-gs-close]');
      t.eq('BRW-10 mobile close button dismisses the sheet', await overlayClosed(page), true);
    });

    // ---------- Dark theme, print, reduced motion ----------
    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
      await page.evaluate(`document.documentElement.dataset.theme = 'dark'`);
      await openWithTrigger(page);
      await typeQuery(page, '星舟');
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 1 个结果'`, 5000);
      await page.send('Emulation.setEmulatedMedia', { media: 'print' });
      const printHidden = await page.evaluate(`getComputedStyle(document.querySelector('.gs-overlay')).display === 'none'`);
      await page.send('Emulation.setEmulatedMedia', { media: 'screen', features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const reduced = await page.evaluate(`getComputedStyle(document.querySelector('.gs-overlay')).animationName === 'none' && getComputedStyle(document.querySelector('.gs-dialog')).animationName === 'none'`);
      const darkBg = await page.evaluate(`getComputedStyle(document.querySelector('.gs-dialog')).backgroundColor`);
      const tabColor = await page.evaluate(`getComputedStyle(document.querySelector('.gs-tab.is-active')).color`);
      await page.send('Emulation.setEmulatedMedia', { media: 'screen' });
      t.eq('BRW-10 print hides the overlay, reduced motion drops animations and dark theme styles the dialog and tabs', [printHidden, reduced, darkBg !== 'rgba(0, 0, 0, 0)' && darkBg.startsWith('rgb'), tabColor !== darkBg], [true, true, true, true]);
    });
  });
}

export async function runBrw10Ui(t, ctx) {
  await mainFixture(t, ctx);
  await runBrw10Pages(t, ctx);
}
