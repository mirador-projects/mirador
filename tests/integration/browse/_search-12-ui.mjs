// BRW-12: search scopes in the browser — default name scope, global name
// ranking, content-only flat line rows, scope switching (focus ring, temporary
// panel min-height during streaming), keyboard tabs, per-scope copy, route
// change record restore and mobile row heights — real Chrome.
import { withServer } from '../../support/harness.mjs';
import { settle } from './_helpers.mjs';
import {
  installSearchProbe,
  overlayClosed,
  overlayOpen,
  pressEnter,
  pressEscape,
  readSearchProbe,
  realClick,
  releaseProbeAll,
  resetProbeConfig,
  resultsStateIs,
  rowsSnapshot,
  sendKey,
  setProbeConfig,
  typeSearchQuery,
  viewSnapshot,
  waitDialogSettled,
  waitWindowStable,
  windowCheck,
} from './_search-probe.mjs';

const waitSummary = (page, text, timeout = 5000) => page.waitFor(`document.querySelector('.gs-summary')?.textContent === ${JSON.stringify(text)}`, timeout);
const waitRows = (page, selector, count, timeout = 5000) => page.waitFor(`document.querySelectorAll(${JSON.stringify(selector)}).length === ${count}`, timeout);
const waitLatestHeldZero = (page, timeout = 5000) => page.waitFor(`(() => { const list = window.__searchProbe?.streams || []; const s = list[list.length - 1]; return Boolean(s) && s.held === true && s.holdAt === 0 && s.hitsDelivered === 0; })()`, timeout);
const focusId = (page) => page.evaluate(`document.activeElement?.id || ''`);
const activeId = (page) => page.evaluate(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') || ''`);
const activeTab = (page) => page.evaluate(`document.querySelector('.gs-tab.is-active')?.textContent || ''`);

const rowInView = (name) => `(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === ${JSON.stringify(name)}); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`;
const dirRows = (page) => page.evaluate(`(() => Array.from(document.querySelectorAll('.gs-dir')).map((a) => [a.getAttribute('data-gs-path'), a.querySelector('.gs-file-path')?.textContent, a.getAttribute('aria-label'), a.getAttribute('href')]))()`);

async function openAt(page, server, path) {
  await page.goto(`${server.url}${path}`);
  await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 8000);
  await installSearchProbe(page);
  await realClick(page, '#gs-trigger');
  await overlayOpen(page);
  const focused = await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
  await waitDialogSettled(page);
  return focused;
}

export async function runBrw12Ui(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'brw12-ui' }, async (server) => {
    await ctx.withPage(async (page) => {
      // ---------- Default name scope: tabs, no hint line, global name ranking ----------
      await openAt(page, server, '/notes.md');
      const emptyCopy = await page.evaluate(`(() => ({ tabs: Array.from(document.querySelectorAll('.gs-tab')).map((b) => [b.textContent, b.getAttribute('role'), b.getAttribute('aria-selected'), b.getAttribute('aria-controls')]), tablist: [document.querySelector('.gs-tabs')?.getAttribute('role'), document.querySelector('.gs-tabs')?.getAttribute('aria-label')], hint: Boolean(document.querySelector('.gs-scope')), placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), maxlength: document.getElementById('gs-input')?.getAttribute('maxlength'), text: document.querySelector('.gs-state-text')?.textContent, footHidden: document.querySelector('.gs-foot')?.hidden }))()`);
      t.eq('BRW-12 default is the name scope with two tabs directly above the results and no hint line or maxlength', [emptyCopy.tabs, emptyCopy.tablist, emptyCopy.hint, emptyCopy.placeholder, emptyCopy.maxlength, emptyCopy.text, emptyCopy.footHidden], [[['名称', 'tab', 'true', 'gs-results'], ['内容', 'tab', 'false', 'gs-results']], ['tablist', '搜索范围'], false, '搜索文件名或目录名', null, '输入关键词，搜索文件名或目录名。', true]);

      await typeSearchQuery(page, 'fixture');
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 4000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      const nameView = await viewSnapshot(page);
      const nameRows = await rowsSnapshot(page);
      const nameWindow = await windowCheck(page);
      t.eq('BRW-12 name scope ranks the matching folder first, returns the globally ranked windowed name rows and excludes content-only notes.md', [
        nameView.summary, nameView.activeTab, nameView.dirRows, nameView.fileRows, nameView.nameRows, nameView.flatRows,
        nameView.groups, nameView.sections, nameView.lines, nameView.expands, nameView.optionCount,
        nameRows.map((row) => row.label), nameView.selectedId, nameView.selectedLabel, nameView.active,
        nameView.rowH, nameView.listHeight, nameView.listInlineHeight, nameWindow.matches, nameWindow.total,
        nameView.sections, nameView.footText, nameRows.some((row) => row.label.includes('notes.md')),
        nameView.summary.includes('个文件'),
      ], ['找到 4 个结果', '名称', 2, 2, 4, 0, 0, 0, 0, 0, 4, [
        '打开 fixture 的上级目录', '打开 tests/fixtures 的上级目录', '打开 fixture/readme.md 所在目录', '打开 tests/fixtures/a.txt 所在目录',
      ], '', '', '', 44, 176, '176px', true, 4, 0, '↑↓ 选择 · Enter 定位 · Esc 关闭', false, false]);
      t.eq('BRW-12 name-scope directory rows carry folder icons, trailing slashes, parent hrefs, data-gs-path and highlighted names', [await dirRows(page), await page.evaluate(`Array.from(document.querySelectorAll('.gs-name-row .gs-file-path mark')).map((m) => m.textContent)`)], [[['fixture', 'fixture/', '打开 fixture 的上级目录', '/'], ['tests/fixtures', 'tests/fixtures/', '打开 tests/fixtures 的上级目录', '/tests/']], ['fixture', 'fixture', 'fixture', 'fixture']]);
      t.eq('BRW-12 name rows keep hrefs and data-gs-path for all file rows', nameRows.map((row) => [row.className, row.href, row.dataGsPath, row.icon]), [
        ['gs-item gs-name-row gs-dir', '/', 'fixture', 'folder'],
        ['gs-item gs-name-row gs-dir', '/tests/', 'tests/fixtures', 'folder'],
        ['gs-item gs-name-row gs-file', '/fixture/', 'fixture/readme.md', 'draft'],
        ['gs-item gs-name-row gs-file', '/tests/fixtures/', 'tests/fixtures/a.txt', 'draft'],
      ]);

      // ---------- Both name rows only locate in the parent: folder and file ----------
      await realClick(page, '.gs-dir[data-gs-path="fixture"]');
      const dirJump = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('fixture')}`, 8000);
      const dirState = await page.evaluate(`(() => ({ record: sessionStorage.getItem('mirador:dir-return'), highlighted: document.querySelector('.dir-row.is-return')?.dataset.name || '', source: Boolean(document.querySelector('.source-wrap')) }))()`);
      t.eq('BRW-12 clicking a name-scope folder locates and highlights it in its parent directory (not entering it)', [dirJump, dirState.highlighted, dirState.record, dirState.source], [true, 'fixture', null, false]);
      await page.waitFor(`document.querySelectorAll('.dir-row.is-return').length === 0`, 5000);
      t.eq('BRW-12 the locate highlight clears after its flash window', await page.evaluate(`document.querySelectorAll('.dir-row.is-return').length`), 0);
      await openAt(page, server, '/notes.md');
      await typeSearchQuery(page, 'fixture');
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      await realClick(page, 'a[aria-label="打开 fixture/readme.md 所在目录"]');
      const fileJump = await page.waitFor(`location.pathname === '/fixture/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('readme.md')}`, 8000);
      t.eq('BRW-12 clicking a name-scope file row locates and highlights it in its parent directory (does not open the file)', [fileJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`), await page.evaluate(`Boolean(document.querySelector('.source-wrap'))`)], [true, null, false]);

      // ---------- Switch to content scope: keeps query, focus, flat line rows only ----------
      await openAt(page, server, '/notes.md');
      await typeSearchQuery(page, 'fixture');
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      // Mouse press on a scope tab keeps focus (and its ring) in the combobox; release switches.
      const tabPoint = await page.evaluate(`(() => { const r = document.querySelector(".gs-tab[data-gs-scope='content']").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tabPoint.x, y: tabPoint.y });
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: tabPoint.x, y: tabPoint.y, button: 'left', buttons: 1, clickCount: 1 });
      await settle(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input' && document.querySelector('.gs-field')?.matches(':focus-within')`, 2000);
      const held = await page.evaluate(`(() => ({ focus: document.activeElement?.id || '', ring: document.querySelector('.gs-field')?.matches(':focus-within'), activeTab: document.querySelector('.gs-tab.is-active')?.textContent, state: document.querySelector('.gs-results')?.dataset.state, summary: document.querySelector('.gs-summary')?.textContent }))()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tabPoint.x, y: tabPoint.y, button: 'left', buttons: 0, clickCount: 1 });
      await waitSummary(page, '找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 4000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      const contentView = await viewSnapshot(page);
      const contentRows = await rowsSnapshot(page);
      const contentWindow = await windowCheck(page);
      t.eq('BRW-12 holding the mouse on a scope tab keeps focus and its ring in the combobox, then switches on release', [held.focus, held.ring, held.activeTab, held.state, held.summary, await activeTab(page), await focusId(page)], ['gs-input', true, '名称', 'results', '找到 4 个结果', '内容', 'gs-input']);
      t.eq('BRW-12 switching to 内容 keeps the query and focus, shows only flat content line rows with 找到 2 条匹配 and no name rows', [
        contentView.summary, contentView.activeTab, contentView.inputPlaceholder, contentView.inputLabel, contentView.value, contentView.focus,
        contentView.flatRows, contentView.nameRows, contentView.dirRows, contentView.fileRows, contentView.groups,
        contentView.lines, contentView.expands, contentView.optionCount, contentView.selectedId, contentView.selectedLabel,
        contentView.active, contentView.footText, contentView.listHeight, contentView.rowH, contentWindow.matches, contentWindow.total,
      ], ['找到 2 条匹配', '内容', '搜索文件内容', '搜索文件内容', 'fixture', 'gs-input', 2, 0, 0, 0, 0, 0, 0, 2, '', '', '', '↑↓ 选择 · Enter 打开 · Esc 关闭', 88, 44, true, 2]);
      t.eq('BRW-12 content scope finds fixture in notes.md and tests/fixtures/a.txt as flat line rows with source hrefs', [
        contentRows.map((row) => [row.label, row.title, row.href, row.fileName, row.lineNumber, row.snippetText, row.marks]),
      ], [[
        ['打开 notes.md 第 1 行', 'notes.md', '/notes.md?raw=1#L1C1-7', 'notes.md', '1', 'fixture 只在内容里。', ['fixture']],
        ['打开 tests/fixtures/a.txt 第 1 行', 'tests/fixtures/a.txt', '/tests/fixtures/a.txt#L1C1-7', 'a.txt', '1', 'fixture 内容。', ['fixture']],
      ]]);
      t.eq('BRW-12 content scope tabs reflect 内容 active and the content placeholder', await page.evaluate(`Array.from(document.querySelectorAll('.gs-tab')).map((b) => [b.textContent, b.getAttribute('aria-selected'), b.tabIndex])`), [['名称', 'false', -1], ['内容', 'true', 0]]);

      // ---------- Per-scope results for a content-only word; per-scope no-results copy ----------
      await typeSearchQuery(page, '内容关键词');
      await waitSummary(page, '找到 1 条匹配');
      await waitRows(page, '.gs-flat-row', 1, 3000);
      const contentWordRows = await rowsSnapshot(page);
      t.eq('BRW-12 the content scope finds a content-only word in docs/guide.md as one flat line row', [contentWordRows.map((row) => [row.label, row.href, row.snippetText, row.marks])], [[['打开 docs/guide.md 第 1 行', '/docs/guide.md?raw=1#L1C1-5', '内容关键词在这里。', ['内容关键词']]]]);
      await realClick(page, ".gs-tab[data-gs-scope='name']");
      await resultsStateIs(page, 'no-results');
      const nameNone = await viewSnapshot(page);
      t.eq('BRW-12 the name scope reports no match for a content-only word with its own copy', [nameNone.stateText, nameNone.inputPlaceholder, nameNone.value, nameNone.footHidden, nameNone.focus, nameNone.state], ['没有找到匹配的文件或目录。', '搜索文件名或目录名', '内容关键词', true, 'gs-input', 'no-results']);
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await waitSummary(page, '找到 1 条匹配');
      await typeSearchQuery(page, '不存在的内容zz');
      await resultsStateIs(page, 'no-results');
      const contentNone = await viewSnapshot(page);
      t.eq('BRW-12 content no-results uses the content copy and hides the footer', [contentNone.stateText, contentNone.footHidden, contentNone.inputAriaExpanded, contentNone.state], ['没有找到匹配的内容。', true, 'false', 'no-results']);

      // ---------- Streaming scope switch keeps panel height (temporary min-height), then aborts stale stream ----------
      await typeSearchQuery(page, 'fixture');
      await waitSummary(page, '找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 3000);
      await realClick(page, ".gs-tab[data-gs-scope='name']");
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      await settle(page);
      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 0 });
      const beforeSwitch = await page.evaluate(`(() => ({ dialog: Math.round(document.querySelector('.gs-dialog').getBoundingClientRect().height), min: document.querySelector('.gs-results').style.minHeight, summary: document.querySelector('.gs-summary')?.textContent }))()`);
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await waitLatestHeldZero(page);
      await waitSummary(page, '已找到 0 条匹配');
      await settle(page);
      const streaming = await page.evaluate(`(() => { const dialog = Math.round(document.querySelector('.gs-dialog').getBoundingClientRect().height); const res = document.querySelector('.gs-results'); const body = document.querySelector('.gs-body'); const wrap = document.querySelector('.gs-more-wrap'); return { dialog, min: res.style.minHeight, state: res?.dataset.state, summary: document.querySelector('.gs-summary')?.textContent, wrapHidden: wrap?.hidden, statusText: document.querySelector('[data-gs-more-status]')?.textContent, spinner: Boolean(wrap?.querySelector('.gs-spinner')), wholeLoading: Boolean(document.querySelector('.gs-state-loading')), flatRows: document.querySelectorAll('.gs-flat-row').length, nameRows: document.querySelectorAll('.gs-name-row').length, focus: document.activeElement?.id || '', activeTab: document.querySelector('.gs-tab.is-active')?.textContent, busy: body?.getAttribute('aria-busy') || '' }; })()`);
      t.eq('BRW-12 switching to content shows the streaming shell (已找到 0 条匹配 + loading row) and keeps the panel height with a temporary min-height', [
        beforeSwitch.min, streaming.state, streaming.summary, streaming.wrapHidden, streaming.statusText, streaming.spinner,
        streaming.wholeLoading, streaming.flatRows, streaming.nameRows, streaming.activeTab, streaming.focus, streaming.busy,
        streaming.min.length > 0, Math.abs(streaming.dialog - beforeSwitch.dialog) <= 1,
      ], ['', 'results', '已找到 0 条匹配', false, '正在搜索…', true, false, 0, 0, '内容', 'gs-input', 'true', true, true]);
      await resetProbeConfig(page);
      await realClick(page, ".gs-tab[data-gs-scope='name']");
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 4000);
      await settle(page);
      const afterSwitch = await viewSnapshot(page);
      const scopeProbe = await readSearchProbe(page);
      const contentStreams = scopeProbe.streams.filter((stream) => stream.scope === 'content');
      const abortedContentStream = Boolean(contentStreams.length) && contentStreams[contentStreams.length - 1].aborted === true;
      t.eq('BRW-12 switching back while a content stream is paused aborts it, clears the temporary min-height and renders no stale content rows', [
        afterSwitch.activeTab, afterSwitch.state, afterSwitch.summary, afterSwitch.nameRows, afterSwitch.dirRows, afterSwitch.fileRows,
        afterSwitch.flatRows, afterSwitch.focus, afterSwitch.min, afterSwitch.wrapHidden, afterSwitch.busy,
        Math.abs(afterSwitch.dialog - beforeSwitch.dialog) <= 1,
        scopeProbe.calls.some((call) => call.scope === 'content'), scopeProbe.calls.some((call) => call.scope === 'name'),
        scopeProbe.aborts >= 1, abortedContentStream,
      ], ['名称', 'results', '找到 4 个结果', 4, 2, 2, 0, 'gs-input', '', true, '', true, true, true, true, true]);

      // ---------- Keyboard: ArrowRight/ArrowLeft on the tablist switches scope and returns focus to the input ----------
      await page.evaluate(`document.getElementById('gs-tab-name').focus()`);
      await sendKey(page, 'ArrowRight', 'ArrowRight', 39);
      const keyRight = await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '内容' && document.activeElement?.id === 'gs-input' && document.querySelector('.gs-summary')?.textContent === '找到 2 条匹配'`, 5000);
      await waitRows(page, '.gs-flat-row', 2, 3000);
      await waitSummary(page, '已找到 2 条匹配', 50).catch(() => false);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      const rightState = await viewSnapshot(page);
      const rightRows = await rowsSnapshot(page);
      t.eq('BRW-12 ArrowRight on the name tab switches to 内容, keeps the query and returns focus to the combobox, clearing the temporary min-height after done', [keyRight, rightState.inputPlaceholder, rightState.value, rightState.selectedLabel, rightState.active, rightState.min, rightRows.map((row) => row.label), rightState.selectedId], [true, '搜索文件内容', 'fixture', '', '', '', ['打开 notes.md 第 1 行', '打开 tests/fixtures/a.txt 第 1 行'], '']);
      await page.evaluate(`document.getElementById('gs-tab-content').focus()`);
      await sendKey(page, 'ArrowLeft', 'ArrowLeft', 37);
      const keyLeft = await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '名称' && document.activeElement?.id === 'gs-input' && document.querySelector('.gs-summary')?.textContent === '找到 4 个结果'`, 5000);
      t.eq('BRW-12 ArrowLeft on the content tab switches back to 名称 and returns focus to the combobox (no auto-selection after the scope switch)', [keyLeft, await activeId(page), await activeTab(page), (await viewSnapshot(page)).selectedLabel, (await viewSnapshot(page)).selectedId], [true, '', '名称', '', '']);

      // ---------- Empty query switching only changes the per-scope copy and sends no request ----------
      await typeSearchQuery(page, '');
      await resultsStateIs(page, 'empty');
      const callsBeforeEmptySwitch = (await readSearchProbe(page)).calls.length;
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '内容'`, 3000);
      const emptyContent = await page.evaluate(`(() => ({ state: document.querySelector('.gs-results')?.dataset.state, placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), text: document.querySelector('.gs-state-text')?.textContent, focus: document.activeElement?.id || '' }))()`);
      await realClick(page, ".gs-tab[data-gs-scope='name']");
      await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '名称'`, 3000);
      const emptyName = await page.evaluate(`(() => ({ state: document.querySelector('.gs-results')?.dataset.state, placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), text: document.querySelector('.gs-state-text')?.textContent }))()`);
      await settle(page);
      const callsAfterEmptySwitch = (await readSearchProbe(page)).calls.length;
      t.eq('BRW-12 switching scope with an empty query only swaps the copy and sends no request', [emptyContent.state, emptyContent.placeholder, emptyContent.text, emptyContent.focus, emptyName.state, emptyName.placeholder, emptyName.text, callsAfterEmptySwitch === callsBeforeEmptySwitch], ['empty', '搜索文件内容', '输入关键词，搜索文件内容。', 'gs-input', 'empty', '搜索文件名或目录名', '输入关键词，搜索文件名或目录名。', true]);

      // ---------- Route change closes, keeps the name data record and writes no query state/storage ----------
      await typeSearchQuery(page, 'fixture');
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      const callsBeforeRoute = (await readSearchProbe(page)).calls.length;
      await page.evaluate(`document.dispatchEvent(new CustomEvent('mirador:route-change', { detail: { url: location.href, pathname: location.pathname, search: '', hash: '' } }))`);
      await overlayClosed(page);
      const audit = await page.evaluate(`(() => ({ closed: !document.querySelector('[data-gs-overlay]'), url: location.href, storageKeys: Object.keys(localStorage).sort(), dirReturn: sessionStorage.getItem('mirador:dir-return') }))()`);
      t.eq('BRW-12 route change closes the modal and search scope state writes no storage or URL', [audit.closed, audit.url.includes('__mirador=search'), audit.storageKeys, audit.dirReturn], [true, false, [], null]);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      await settle(page);
      await waitWindowStable(page);
      const routeRestore = await viewSnapshot(page);
      const routeRows = await rowsSnapshot(page);
      const routeWindow = await windowCheck(page);
      const routeProbe = await readSearchProbe(page);
      t.eq('BRW-12 reopening after a route change restores the name-scope data record (windowed rows, no synthetic selection) without a new request', [
        routeRestore.value, routeRestore.activeTab, routeRows.map((row) => row.label), routeRestore.dirRows, routeRestore.fileRows,
        routeRestore.focus, routeRestore.wrapHidden, routeRestore.selectedId, routeRestore.active,
        routeWindow.matches, routeWindow.total, routeWindow.selectedIndex, routeWindow.selectedInDom,
        routeProbe.calls.length === callsBeforeRoute,
      ], ['fixture', '名称', ['打开 fixture 的上级目录', '打开 tests/fixtures 的上级目录', '打开 fixture/readme.md 所在目录', '打开 tests/fixtures/a.txt 所在目录'], 2, 2, 'gs-input', true, '', '', true, 4, -1, false, true]);
      const callsBeforeRestoredEnter = (await readSearchProbe(page)).calls.length;
      await pressEnter(page);
      await page.waitFor(`(window.__searchProbe?.calls.length || 0) === ${callsBeforeRestoredEnter + 1}`, 3000);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      await settle(page);
      const restoredEnter = await viewSnapshot(page);
      t.eq('BRW-12 Enter on a restored name record re-runs the search (no open/navigation) and clears the selection', [
        await page.evaluate(`location.pathname`), await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
        restoredEnter.value, restoredEnter.summary, restoredEnter.selectedId, restoredEnter.active,
        (await readSearchProbe(page)).calls.length,
      ], ['/notes.md', true, 'fixture', '找到 4 个结果', '', '', callsBeforeRestoredEnter + 1]);
      await pressEscape(page);
      await overlayClosed(page);
    });

    // ---------- Mobile: tabs fit at 390/320, 48px windowed rows, content rows stay inside the sheet ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await openAt(page, server, '/notes.md');
      const tabs390 = await page.evaluate(`(() => ({ labels: Array.from(document.querySelectorAll('.gs-tab')).map((b) => b.textContent), heights: Array.from(document.querySelectorAll('.gs-tab')).map((b) => Math.round(b.getBoundingClientRect().height)), overflow: document.documentElement.scrollWidth > innerWidth }))()`);
      t.eq('BRW-12 390px scope tabs are 44px tall and fit without horizontal overflow', [tabs390.labels, tabs390.heights.every((h) => h >= 44), tabs390.overflow], [['名称', '内容'], true, false]);
      await typeSearchQuery(page, 'fixture');
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      await settle(page);
      const mobileName = await viewSnapshot(page);
      const mobileNameRows = await rowsSnapshot(page);
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await waitSummary(page, '找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 3000);
      await settle(page);
      const mobileContent = await viewSnapshot(page);
      const mobileContentRows = await rowsSnapshot(page);
      t.eq('BRW-12 at 390px both scopes use the 48px mobile row height (name list 4 × 48 = 192, content list 2 × 48 = 96)', [
        mobileName.rowH, mobileName.listHeight, mobileNameRows.map((row) => row.height),
        mobileContent.rowH, mobileContent.listHeight, mobileContentRows.map((row) => row.height), mobileContent.summary,
      ], [48, 192, [48, 48, 48, 48], 48, 96, [48, 48], '找到 2 条匹配']);
      await page.setViewport(320, 720);
      await page.waitFor(`innerWidth === 320`, 2000);
      await settle(page);
      const mobile320 = await page.evaluate(`(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth, listOverflow: document.querySelector('.gs-list').scrollWidth > document.querySelector('.gs-list').clientWidth + 1, tabsOverflow: Array.from(document.querySelectorAll('.gs-tab')).some((b) => b.getBoundingClientRect().right > innerWidth + 0.5), flatRows: document.querySelectorAll('.gs-flat-row').length, rowH: Number.parseFloat(getComputedStyle(document.querySelector('.gs-list')).getPropertyValue('--gs-flat-row-h')) }))()`);
      t.eq('BRW-12 320px content results stay inside the sheet with no horizontal overflow (48px rows)', mobile320, { scrollWidth: 320, innerWidth: 320, listOverflow: false, tabsOverflow: false, flatRows: 2, rowH: 48 });
      await realClick(page, '[data-gs-close]');
      t.eq('BRW-12 mobile close button dismisses the sheet', await overlayClosed(page), true);
    });
  });
}
