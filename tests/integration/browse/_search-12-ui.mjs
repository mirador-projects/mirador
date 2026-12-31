// BRW-12: search scopes in the browser (tabs, name ranking, content-only results,
// scope switching/abort/reset, keyboard tabs, per-scope copy, mobile).
import { sleep, withServer } from '../../support/harness.mjs';

const overlayOpen = (page) => page.waitFor(`Boolean(document.querySelector('[data-gs-overlay]'))`, 2000);
const overlayClosed = (page) => page.waitFor(`!document.querySelector('[data-gs-overlay]')`, 2000);
const stateIs = (page, state, timeout = 5000) => page.waitFor(`document.querySelector('.gs-results')?.dataset.state === ${JSON.stringify(state)}`, timeout);
const typeQuery = (page, value) => page.evaluate(`(() => { const input = document.getElementById('gs-input'); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const focusId = (page) => page.evaluate(`document.activeElement?.id || ''`);
const activeId = (page) => page.evaluate(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') || ''`);
const activeTab = (page) => page.evaluate(`document.querySelector('.gs-tab.is-active')?.textContent || ''`);

async function sendKey(page, key, code, vk) {
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
}
async function realClick(page, selector) {
  const point = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!point) throw new Error(`missing ${selector}`);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
}
async function openAt(page, server, path) {
  await page.goto(`${server.url}${path}`);
  await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 8000);
  await realClick(page, '#gs-trigger');
  await overlayOpen(page);
  await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
}
const rowInView = (name) => `(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === ${JSON.stringify(name)}); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`;
const dirRows = (page) => page.evaluate(`(() => Array.from(document.querySelectorAll('.gs-dir')).map((a) => [a.getAttribute('data-gs-path'), a.querySelector('.gs-file-path')?.textContent, a.getAttribute('aria-label'), a.getAttribute('href')]))()`);

export async function runBrw12Ui(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'brw12-ui' }, async (server) => {
    await ctx.withPage(async (page) => {
      // ---------- Default name scope: tabs, no hint line, folder-first name ranking ----------
      await openAt(page, server, '/notes.md');
      const emptyCopy = await page.evaluate(`(() => ({ tabs: Array.from(document.querySelectorAll('.gs-tab')).map((b) => [b.textContent, b.getAttribute('role'), b.getAttribute('aria-selected'), b.getAttribute('aria-controls')]), tablist: [document.querySelector('.gs-tabs')?.getAttribute('role'), document.querySelector('.gs-tabs')?.getAttribute('aria-label')], hint: Boolean(document.querySelector('.gs-scope')), placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), text: document.querySelector('.gs-state-text')?.textContent, footHidden: document.querySelector('.gs-foot')?.hidden }))()`);
      t.eq('BRW-12 default is the name scope with two tabs directly above the results and no hint line', [emptyCopy.tabs, emptyCopy.tablist, emptyCopy.hint, emptyCopy.placeholder, emptyCopy.text, emptyCopy.footHidden], [[['名称', 'tab', 'true', 'gs-results'], ['内容', 'tab', 'false', 'gs-results']], ['tablist', '搜索范围'], false, '搜索文件名或目录名', '输入关键词，搜索文件名或目录名。', true]);

      await typeQuery(page, 'fixture');
      await stateIs(page, 'results');
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 4 个结果'`, 5000);
      const nameView = await page.evaluate(`(() => ({ summary: document.querySelector('.gs-summary')?.textContent, activeTab: document.querySelector('.gs-tab.is-active')?.textContent, dirs: document.querySelectorAll('.gs-dir').length, groups: Array.from(document.querySelectorAll('.gs-group')).map((g) => g.getAttribute('aria-label')), lines: document.querySelectorAll('.gs-line').length, expands: document.querySelectorAll('[data-gs-expand]').length, options: document.querySelectorAll('[role=option]').length, selected: document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label'), active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant'), marks: Array.from(document.querySelectorAll('.gs-item mark')).map((m) => m.textContent), sections: Array.from(document.querySelectorAll('.gs-section')).map((s) => s.getAttribute('data-gs-section')), foot: document.querySelector('.gs-foot')?.textContent, hasNotes: Boolean(Array.from(document.querySelectorAll('.gs-group')).find((g) => g.getAttribute('aria-label') === 'notes.md')), hasFileWord: (document.querySelector('.gs-summary')?.textContent || '').includes('个文件') }))()`);
      t.eq('BRW-12 name scope ranks the matching folder first and excludes content-only notes.md', [nameView.summary, nameView.activeTab, nameView.dirs, nameView.selected, nameView.active, nameView.groups, nameView.lines, nameView.expands, nameView.options, nameView.sections, nameView.foot, nameView.hasNotes, nameView.hasFileWord], ['找到 4 个结果', '名称', 2, '打开 fixture 的上级目录', 'gs-opt-1', ['fixture/readme.md', 'tests/fixtures/a.txt'], 0, 0, 4, ['path'], '↑↓ 选择 · Enter 定位 · Esc 关闭', false, false]);
      t.eq('BRW-12 name-scope directory rows carry folder icons, trailing slashes, parent hrefs and highlighted names', [await dirRows(page), nameView.marks.every((m) => m === 'fixture')], [[['fixture', 'fixture/', '打开 fixture 的上级目录', '/'], ['tests/fixtures', 'tests/fixtures/', '打开 tests/fixtures 的上级目录', '/tests/']], true]);

      // ---------- Both name rows only locate in the parent: folder and file ----------
      await realClick(page, '.gs-dir[data-gs-path="fixture"]');
      const dirJump = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('fixture')}`, 8000);
      const dirState = await page.evaluate(`(() => ({ record: sessionStorage.getItem('mirador:dir-return'), highlighted: document.querySelector('.dir-row.is-return')?.dataset.name || '', source: Boolean(document.querySelector('.source-wrap')) }))()`);
      t.eq('BRW-12 clicking a name-scope folder locates and highlights it in its parent directory (not entering it)', [dirJump, dirState.highlighted, dirState.record, dirState.source], [true, 'fixture', null, false]);
      await sleep(2400);
      t.eq('BRW-12 the locate highlight clears after its flash window', await page.evaluate(`document.querySelectorAll('.dir-row.is-return').length`), 0);
      await openAt(page, server, '/notes.md');
      await typeQuery(page, 'fixture');
      await stateIs(page, 'results');
      await realClick(page, 'a[aria-label="打开 fixture/readme.md 所在目录"]');
      const fileJump = await page.waitFor(`location.pathname === '/fixture/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('readme.md')}`, 8000);
      t.eq('BRW-12 clicking a name-scope file row locates and highlights it in its parent directory (does not open the file)', [fileJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`), await page.evaluate(`Boolean(document.querySelector('.source-wrap'))`)], [true, null, false]);

      // ---------- Switch to content scope: keeps query, focus, only content hits with lines ----------
      await openAt(page, server, '/notes.md');
      await typeQuery(page, 'fixture');
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 4 个结果'`, 5000);
      // Mouse press on a scope tab keeps focus (and its ring) in the combobox; release switches.
      const tabPoint = await page.evaluate(`(() => { const r = document.querySelector(".gs-tab[data-gs-scope='content']").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: tabPoint.x, y: tabPoint.y, button: 'left', buttons: 1, clickCount: 1 });
      await sleep(140);
      const held = await page.evaluate(`(() => ({ focus: document.activeElement?.id || '', ring: document.querySelector('.gs-field')?.matches(':focus-within'), activeTab: document.querySelector('.gs-tab.is-active')?.textContent, state: document.querySelector('.gs-results')?.dataset.state }))()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tabPoint.x, y: tabPoint.y, button: 'left', buttons: 0, clickCount: 1 });
      await stateIs(page, 'results');
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 2 个文件'`, 8000);
      t.eq('BRW-12 holding the mouse on a scope tab keeps focus and its ring in the combobox, then switches on release', [held.focus, held.ring, held.activeTab, held.state, await activeTab(page), await focusId(page)], ['gs-input', true, '名称', 'results', '内容', 'gs-input']);
      const contentView = await page.evaluate(`(() => ({ summary: document.querySelector('.gs-summary')?.textContent, activeTab: document.querySelector('.gs-tab.is-active')?.textContent, placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), label: document.getElementById('gs-input')?.getAttribute('aria-label'), value: document.getElementById('gs-input')?.value, focus: document.activeElement?.id || '', groups: Array.from(document.querySelectorAll('.gs-group')).map((g) => g.getAttribute('aria-label')), dirs: document.querySelectorAll('.gs-dir').length, lines: document.querySelectorAll('.gs-line').length, options: document.querySelectorAll('[role=option]').length, selected: document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label'), active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant'), foot: document.querySelector('.gs-foot')?.textContent, tabs: Array.from(document.querySelectorAll('.gs-tab')).map((b) => [b.textContent, b.getAttribute('aria-selected'), b.tabIndex]) }))()`);
      t.eq('BRW-12 switching to 内容 keeps the query and focus, shows content-only files with lines and no folders', [contentView.summary, contentView.activeTab, contentView.placeholder, contentView.label, contentView.value, contentView.focus, contentView.groups, contentView.dirs, contentView.lines, contentView.options, contentView.selected, contentView.active, contentView.foot, contentView.tabs], ['找到 2 个文件', '内容', '搜索文件内容', '搜索文件内容', 'fixture', 'gs-input', ['notes.md', 'tests/fixtures/a.txt'], 0, 2, 4, '打开 notes.md 所在目录', 'gs-opt-1', '↑↓ 选择 · Enter 打开 · Esc 关闭', [['名称', 'false', -1], ['内容', 'true', 0]]]);

      // ---------- Per-scope results for a content-only word; per-scope no-results copy ----------
      await typeQuery(page, '内容关键词');
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 1 个文件'`, 5000);
      t.eq('BRW-12 the content scope finds a content-only word in docs/guide.md', await page.evaluate(`Array.from(document.querySelectorAll('.gs-group')).map((g) => g.getAttribute('aria-label'))`), ['docs/guide.md']);
      await realClick(page, ".gs-tab[data-gs-scope='name']");
      await stateIs(page, 'no-results');
      const nameNone = await page.evaluate(`(() => ({ text: document.querySelector('.gs-state-text')?.textContent, placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), value: document.getElementById('gs-input')?.value, footHidden: document.querySelector('.gs-foot')?.hidden, focus: document.activeElement?.id || '' }))()`);
      t.eq('BRW-12 the name scope reports no match for a content-only word with its own copy', [nameNone.text, nameNone.placeholder, nameNone.value, nameNone.footHidden, nameNone.focus], ['没有找到匹配的文件或目录。', '搜索文件名或目录名', '内容关键词', true, 'gs-input']);
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 1 个文件'`, 5000);
      await typeQuery(page, '不存在的内容zz');
      await stateIs(page, 'no-results');
      t.eq('BRW-12 content no-results uses the content copy and hides the footer', await page.evaluate(`document.querySelector('.gs-state-text')?.textContent === '没有找到匹配的内容。' && document.querySelector('.gs-foot')?.hidden === true && document.getElementById('gs-input')?.getAttribute('aria-expanded') === 'false'`), true);

      // ---------- Switching scopes cancels an in-flight request and never appends stale results ----------
      await typeQuery(page, 'fixture');
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 2 个文件'`, 5000);
      await realClick(page, ".gs-tab[data-gs-scope='name']");
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 4 个结果'`, 5000);
      await page.evaluate(`(() => { const orig = window.fetch.bind(window); window.__scopeProbe = { urls: [], aborts: 0 }; window.__restoreFetch = () => { window.fetch = orig; }; window.fetch = (input, init) => { const url = typeof input === 'string' ? input : input.url; if (!url.includes('_search')) return orig(input, init); window.__scopeProbe.urls.push(url); const scope = new URL(url, location.href).searchParams.get('scope'); if (scope === 'content' && window.__scopeProbe.urls.filter((u) => u.includes('scope=content')).length === 1) { return new Promise((resolve, reject) => { const timer = setTimeout(() => { orig(input, init).then(resolve, reject); }, 800); init?.signal?.addEventListener('abort', () => { clearTimeout(timer); window.__scopeProbe.aborts += 1; reject(new DOMException('Aborted', 'AbortError')); }, { once: true }); }); } return orig(input, init); }; })()`);
      const beforeLoading = await page.evaluate(`(() => ({ dialog: Math.round(document.querySelector('.gs-dialog').getBoundingClientRect().height), min: document.querySelector('.gs-results').style.minHeight }))()`);
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await stateIs(page, 'loading');
      const whileLoading = await page.evaluate(`(() => ({ dialog: Math.round(document.querySelector('.gs-dialog').getBoundingClientRect().height), min: document.querySelector('.gs-results').style.minHeight, focus: document.activeElement?.id || '', state: document.querySelector('.gs-results')?.dataset.state }))()`);
      await realClick(page, ".gs-tab[data-gs-scope='name']");
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 4 个结果' && document.querySelector('.gs-tab.is-active')?.textContent === '名称'`, 5000);
      await sleep(1000);
      const afterSwitch = await page.evaluate(`(() => ({ activeTab: document.querySelector('.gs-tab.is-active')?.textContent, state: document.querySelector('.gs-results')?.dataset.state, summary: document.querySelector('.gs-summary')?.textContent, dirs: document.querySelectorAll('.gs-dir').length, groups: document.querySelectorAll('.gs-group').length, lines: document.querySelectorAll('.gs-line').length, focus: document.activeElement?.id || '' }))()`);
      const settledState = await page.evaluate(`(() => ({ min: document.querySelector('.gs-results').style.minHeight }))()`);
      const scopeProbe = await page.evaluate('window.__scopeProbe');
      t.eq('BRW-12 loading keeps the panel height steady and the settled state clears the temporary min-height', [beforeLoading.min, whileLoading.state, whileLoading.focus, whileLoading.dialog === beforeLoading.dialog, whileLoading.min.length > 0, settledState.min], ['', 'loading', 'gs-input', true, true, '']);
      t.eq('BRW-12 switching scope cancels the in-flight request, resets state and appends no stale content results', [afterSwitch.activeTab, afterSwitch.state, afterSwitch.summary, afterSwitch.dirs, afterSwitch.groups, afterSwitch.lines, afterSwitch.focus, scopeProbe.urls.some((u) => u.includes('scope=content')), scopeProbe.urls.some((u) => u.includes('scope=name')), scopeProbe.aborts >= 1], ['名称', 'results', '找到 4 个结果', 2, 2, 0, 'gs-input', true, true, true]);
      await page.evaluate('window.__restoreFetch()');

      // ---------- Keyboard: ArrowRight/ArrowLeft on the tablist switches scope and returns focus to the input ----------
      await page.evaluate(`document.getElementById('gs-tab-name').focus()`);
      await sendKey(page, 'ArrowRight', 'ArrowRight', 39);
      const keyRight = await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '内容' && document.activeElement?.id === 'gs-input' && document.querySelector('.gs-summary')?.textContent === '找到 2 个文件'`, 5000);
      const rightState = await page.evaluate(`(() => ({ placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), value: document.getElementById('gs-input')?.value, selected: document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label'), active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant') }))()`);
      t.eq('BRW-12 ArrowRight on the name tab switches to 内容, keeps the query and returns focus to the combobox', [keyRight, rightState.placeholder, rightState.value, rightState.selected, rightState.active], [true, '搜索文件内容', 'fixture', '打开 notes.md 所在目录', 'gs-opt-1']);
      await page.evaluate(`document.getElementById('gs-tab-content').focus()`);
      await sendKey(page, 'ArrowLeft', 'ArrowLeft', 37);
      const keyLeft = await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '名称' && document.activeElement?.id === 'gs-input' && document.querySelector('.gs-summary')?.textContent === '找到 4 个结果'`, 5000);
      t.eq('BRW-12 ArrowLeft on the content tab switches back to 名称 and returns focus to the combobox', [keyLeft, await activeId(page), await activeTab(page)], [true, 'gs-opt-1', '名称']);

      // ---------- Empty query switching only changes the per-scope copy and sends no request ----------
      const urlsBefore = await page.evaluate(`performance.getEntriesByType('resource').filter((e) => e.name.includes('_search')).length`);
      await typeQuery(page, '');
      await stateIs(page, 'empty');
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      const emptyContent = await page.evaluate(`(() => ({ state: document.querySelector('.gs-results')?.dataset.state, placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), text: document.querySelector('.gs-state-text')?.textContent, focus: document.activeElement?.id || '' }))()`);
      await realClick(page, ".gs-tab[data-gs-scope='name']");
      const emptyName = await page.evaluate(`(() => ({ state: document.querySelector('.gs-results')?.dataset.state, placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), text: document.querySelector('.gs-state-text')?.textContent }))()`);
      await sleep(400);
      const urlsAfter = await page.evaluate(`performance.getEntriesByType('resource').filter((e) => e.name.includes('_search')).length`);
      t.eq('BRW-12 switching scope with an empty query only swaps the copy and sends no request', [emptyContent.state, emptyContent.placeholder, emptyContent.text, emptyContent.focus, emptyName.state, emptyName.placeholder, emptyName.text, urlsAfter === urlsBefore], ['empty', '搜索文件内容', '输入关键词，搜索文件内容。', 'gs-input', 'empty', '搜索文件名或目录名', '输入关键词，搜索文件名或目录名。', true]);

      // ---------- Route change closes and the page keeps no query state or pending dir-return record ----------
      await typeQuery(page, 'fixture');
      await stateIs(page, 'results');
      await page.evaluate(`document.dispatchEvent(new CustomEvent('mirador:route-change', { detail: { url: location.href, pathname: location.pathname, search: '', hash: '' } }))`);
      const audit = await page.evaluate(`(() => ({ closed: !document.querySelector('[data-gs-overlay]'), url: location.href, storageKeys: Object.keys(localStorage).sort(), dirReturn: sessionStorage.getItem('mirador:dir-return') }))()`);
      t.eq('BRW-12 route change closes the modal and search scope state writes no storage or URL', [audit.closed, audit.url.includes('__mirador=search'), audit.storageKeys, audit.dirReturn], [true, false, [], null]);
    });

    // ---------- Mobile: tabs fit at 390/320, content results stay inside the sheet ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await openAt(page, server, '/notes.md');
      const tabs390 = await page.evaluate(`(() => ({ labels: Array.from(document.querySelectorAll('.gs-tab')).map((b) => b.textContent), heights: Array.from(document.querySelectorAll('.gs-tab')).map((b) => Math.round(b.getBoundingClientRect().height)), overflow: document.documentElement.scrollWidth > innerWidth }))()`);
      t.eq('BRW-12 390px scope tabs are 44px tall and fit without horizontal overflow', [tabs390.labels, tabs390.heights.every((h) => h >= 44), tabs390.overflow], [['名称', '内容'], true, false]);
      await typeQuery(page, 'fixture');
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 4 个结果'`, 5000);
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 2 个文件'`, 5000);
      await page.setViewport(320, 720);
      await sleep(100);
      const mobile320 = await page.evaluate(`(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth, listOverflow: document.querySelector('.gs-list').scrollWidth > document.querySelector('.gs-list').clientWidth + 1, tabsOverflow: Array.from(document.querySelectorAll('.gs-tab')).some((b) => b.getBoundingClientRect().right > innerWidth + 0.5), groups: document.querySelectorAll('.gs-group').length }))()`);
      t.eq('BRW-12 320px content results stay inside the sheet with no horizontal overflow', mobile320, { scrollWidth: 320, innerWidth: 320, listOverflow: false, tabsOverflow: false, groups: 2 });
      await realClick(page, '[data-gs-close]');
      t.eq('BRW-12 mobile close button dismisses the sheet', await overlayClosed(page), true);
    });
  });
}
