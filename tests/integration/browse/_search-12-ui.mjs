// BRW-12: search scopes in the browser — default name scope, global name
// ranking, explicit submit only (typing/tab switches never search, abort or
// clear old results), content-only flat line rows, next explicit search uses
// the active tab + current draft, keyboard tabs only switch scope, per-scope
// copy, route-change record restore, Enter re-search and mobile row heights,
// with no keyboard row selection — real Chrome.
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

const NAME_EMPTY = '输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。';
const CONTENT_EMPTY = '输入关键词，按 Enter 或点击搜索图标，搜索文件内容。';
const FOOT = 'Enter 搜索 · Esc 关闭';
const waitSummary = (page, text, timeout = 5000) => page.waitFor(`document.querySelector('.gs-summary')?.textContent === ${JSON.stringify(text)}`, timeout);
const waitRows = (page, selector, count, timeout = 5000) => page.waitFor(`document.querySelectorAll(${JSON.stringify(selector)}).length === ${count}`, timeout);
const waitLatestHeldZero = (page, timeout = 5000) => page.waitFor(`(() => { const list = window.__searchProbe?.streams || []; const s = list[list.length - 1]; return Boolean(s) && s.held === true && s.holdAt === 0 && s.hitsDelivered === 0; })()`, timeout);
const focusId = (page) => page.evaluate(`document.activeElement?.id || ''`);
const ariaDesc = (page) => page.evaluate(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant')`);
const activeTab = (page) => page.evaluate(`document.querySelector('.gs-tab.is-active')?.textContent || ''`);
const selectedCount = (page) => page.evaluate(`document.querySelectorAll('.gs-list [aria-selected="true"]').length`);
const noSelection = (view, rows, win) => [view.selectedId, view.selectedLabel, view.active, view.ariaActiveDescendant, rows.every((row) => row.selected === 'false'), win.selectedIndex, win.hasSelectedRow];
const rowInView = (name) => `(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === ${JSON.stringify(name)}); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`;
const dirRows = (page) => page.evaluate(`(() => Array.from(document.querySelectorAll('.gs-dir')).map((a) => [a.getAttribute('data-gs-path'), a.querySelector('.gs-file-path')?.textContent, a.getAttribute('aria-label'), a.getAttribute('href'), a.getAttribute('title')]))()`);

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

async function switchTab(page, scope) {
  await realClick(page, `.gs-tab[data-gs-scope='${scope}']`);
  await page.waitFor(`document.querySelector('.gs-tab.is-active')?.getAttribute('data-gs-scope') === ${JSON.stringify(scope)} && document.activeElement?.id === 'gs-input'`, 3000);
}

export async function runBrw12Ui(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'brw12-ui' }, async (server) => {
    await ctx.withPage(async (page) => {
      // ---------- Default name scope: tabs, new copy, no hint line, explicit Enter only ----------
      await openAt(page, server, '/notes.md');
      const emptyCopy = await page.evaluate(`(() => ({ tabs: Array.from(document.querySelectorAll('.gs-tab')).map((b) => [b.textContent, b.getAttribute('role'), b.getAttribute('aria-selected'), b.getAttribute('aria-controls')]), tablist: [document.querySelector('.gs-tabs')?.getAttribute('role'), document.querySelector('.gs-tabs')?.getAttribute('aria-label')], hint: Boolean(document.querySelector('.gs-scope')), placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), maxlength: document.getElementById('gs-input')?.getAttribute('maxlength'), text: document.querySelector('.gs-state-text')?.textContent, footHidden: document.querySelector('.gs-foot')?.hidden, footText: document.querySelector('.gs-foot')?.textContent, submit: Boolean(document.querySelector('.gs-submit')), ariaDesc: document.getElementById('gs-input')?.getAttribute('aria-activedescendant') }))()`);
      t.eq('BRW-12 default is the name scope with two tabs, the new Enter/icon empty copy, the Enter 搜索 hint, the search button and no hint line or maxlength', [emptyCopy.tabs, emptyCopy.tablist, emptyCopy.hint, emptyCopy.placeholder, emptyCopy.maxlength, emptyCopy.text, emptyCopy.footHidden, emptyCopy.footText, emptyCopy.submit, emptyCopy.ariaDesc], [[['名称', 'tab', 'true', 'gs-results'], ['内容', 'tab', 'false', 'gs-results']], ['tablist', '搜索范围'], false, '搜索文件名或目录名', null, NAME_EMPTY, true, FOOT, true, null]);

      await typeSearchQuery(page, 'fixture');
      await settle(page);
      t.eq('BRW-12 typing the query sends no request and leaves the empty name state', [(await viewSnapshot(page)).state, (await viewSnapshot(page)).summary, (await readSearchProbe(page)).calls.length], ['empty', null, 0]);
      await pressEnter(page);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 4000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const nameView = await viewSnapshot(page);
      const nameRows = await rowsSnapshot(page);
      const nameWindow = await windowCheck(page);
      t.eq('BRW-12 name scope ranks the matching folder first, returns the globally ranked windowed name rows and excludes content-only notes.md, with no selection', [
        nameView.summary, nameView.activeTab, nameView.dirRows, nameView.fileRows, nameView.nameRows, nameView.flatRows,
        nameView.groups, nameView.sections, nameView.lines, nameView.expands, nameView.optionCount,
        nameRows.map((row) => row.label), nameRows.map((row) => row.title), nameView.selectedId, nameView.selectedLabel, nameView.active,
        nameView.rowH, nameView.listHeight, nameView.listInlineHeight, nameWindow.matches, nameWindow.total,
        nameView.sections, nameView.footText, nameRows.some((row) => row.label.includes('notes.md')),
        nameView.summary.includes('个文件'), await ariaDesc(page), await selectedCount(page), (await readSearchProbe(page)).calls[0].scope,
      ], ['找到 4 个结果', '名称', 2, 2, 4, 0, 0, 0, 0, 0, 4, [
        '打开 fixture 的上级目录', '打开 tests/fixtures 的上级目录', '打开 fixture/readme.md 所在目录', '打开 tests/fixtures/a.txt 所在目录',
      ], ['fixture/', 'tests/fixtures/', 'fixture/readme.md', 'tests/fixtures/a.txt'], '', '', '', 44, 176, '176px', true, 4, 0, FOOT, false, false, null, 0, 'name']);
      t.eq('BRW-12 name-scope directory rows carry folder icons, trailing slashes, parent hrefs, full-path titles, data-gs-path and highlighted names', [await dirRows(page), await page.evaluate(`Array.from(document.querySelectorAll('.gs-name-row .gs-file-path mark')).map((m) => m.textContent)`)], [[['fixture', 'fixture/', '打开 fixture 的上级目录', '/', 'fixture/'], ['tests/fixtures', 'tests/fixtures/', '打开 tests/fixtures 的上级目录', '/tests/', 'tests/fixtures/']], ['fixture', 'fixture', 'fixture', 'fixture']]);
      t.eq('BRW-12 name rows keep hrefs and data-gs-path for all file rows', nameRows.map((row) => [row.className, row.href, row.dataGsPath, row.icon]), [
        ['gs-item gs-name-row gs-dir', '/', 'fixture', 'folder'],
        ['gs-item gs-name-row gs-dir', '/tests/', 'tests/fixtures', 'folder'],
        ['gs-item gs-name-row gs-file', '/fixture/', 'fixture/readme.md', 'draft'],
        ['gs-item gs-name-row gs-file', '/tests/fixtures/', 'tests/fixtures/a.txt', 'draft'],
      ]);

      // ---------- Both name rows only locate in the parent: folder and file ----------
      await realClick(page, `.gs-dir[data-gs-path='fixture']`);
      const dirJump = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('fixture')}`, 8000);
      const dirState = await page.evaluate(`(() => ({ record: sessionStorage.getItem('mirador:dir-return'), highlighted: document.querySelector('.dir-row.is-return')?.dataset.name || '', source: Boolean(document.querySelector('.source-wrap')) }))()`);
      t.eq('BRW-12 clicking a name-scope folder locates and highlights it in its parent directory (not entering it)', [dirJump, dirState.highlighted, dirState.record, dirState.source], [true, 'fixture', null, false]);
      await page.waitFor(`document.querySelectorAll('.dir-row.is-return').length === 0`, 5000);
      t.eq('BRW-12 the locate highlight clears after its flash window', await page.evaluate(`document.querySelectorAll('.dir-row.is-return').length`), 0);
      await openAt(page, server, '/notes.md');
      await typeSearchQuery(page, 'fixture');
      await pressEnter(page);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      await realClick(page, `a[aria-label='打开 fixture/readme.md 所在目录']`);
      const fileJump = await page.waitFor(`location.pathname === '/fixture/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('readme.md')}`, 8000);
      t.eq('BRW-12 clicking a name-scope file row locates and highlights it in its parent directory (does not open the file)', [fileJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`), await page.evaluate(`Boolean(document.querySelector('.source-wrap'))`)], [true, null, false]);

      // ---------- Switching to 内容 only switches the tab: old name results stay until the next explicit Enter ----------
      await openAt(page, server, '/notes.md');
      await typeSearchQuery(page, 'fixture');
      await pressEnter(page);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      const tabPoint = await page.evaluate(`(() => { const r = document.querySelector(".gs-tab[data-gs-scope='content']").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tabPoint.x, y: tabPoint.y });
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: tabPoint.x, y: tabPoint.y, button: 'left', buttons: 1, clickCount: 1 });
      await settle(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input' && document.querySelector('.gs-field')?.matches(':focus-within')`, 2000);
      const held = await page.evaluate(`(() => ({ focus: document.activeElement?.id || '', ring: document.querySelector('.gs-field')?.matches(':focus-within'), activeTab: document.querySelector('.gs-tab.is-active')?.textContent, state: document.querySelector('.gs-results')?.dataset.state, summary: document.querySelector('.gs-summary')?.textContent, nameRows: document.querySelectorAll('.gs-name-row').length, calls: window.__searchProbe?.calls.length || 0 }))()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tabPoint.x, y: tabPoint.y, button: 'left', buttons: 0, clickCount: 1 });
      await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '内容' && document.activeElement?.id === 'gs-input'`, 3000);
      await settle(page);
      const switched = await viewSnapshot(page);
      t.eq('BRW-12 holding the mouse on a scope tab keeps focus and its ring in the combobox; releasing only switches the active tab (old name results stay, no request or abort)', [held.focus, held.ring, held.activeTab, held.state, held.summary, held.nameRows, held.calls, switched.activeTab, switched.inputPlaceholder, switched.summary, switched.nameRows, switched.flatRows, switched.focus, switched.selectedId, switched.active, await ariaDesc(page), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['gs-input', true, '名称', 'results', '找到 4 个结果', 4, 1, '内容', '搜索文件内容', '找到 4 个结果', 4, 0, 'gs-input', '', '', null, 1, 0]);
      await pressEnter(page);
      await waitSummary(page, '找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 4000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const contentView = await viewSnapshot(page);
      const contentRows = await rowsSnapshot(page);
      const contentWindow = await windowCheck(page);
      t.eq('BRW-12 the next explicit Enter searches the draft in 内容, replacing the old name rows with only flat content line rows and 找到 2 条匹配, no selection', [
        contentView.summary, contentView.activeTab, contentView.inputPlaceholder, contentView.inputLabel, contentView.value, contentView.focus,
        contentView.flatRows, contentView.nameRows, contentView.dirRows, contentView.fileRows, contentView.groups,
        contentView.lines, contentView.expands, contentView.optionCount,
        contentView.footText, contentView.listHeight, contentView.rowH, contentWindow.matches, contentWindow.total,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[1].scope, ...noSelection(contentView, contentRows, contentWindow),
      ], ['找到 2 条匹配', '内容', '搜索文件内容', '搜索文件内容', 'fixture', 'gs-input', 2, 0, 0, 0, 0, 0, 0, 2, FOOT, 88, 44, true, 2, 2, 'content', '', '', '', null, true, -1, false]);
      t.eq('BRW-12 content scope finds fixture in notes.md and tests/fixtures/a.txt as flat line rows with full-path titles and source hrefs', [
        contentRows.map((row) => [row.label, row.title, row.href, row.fileName, row.lineNumber, row.snippetText, row.marks]),
      ], [[
        ['打开 notes.md 第 1 行', 'notes.md', '/notes.md?raw=1#L1C1-7', 'notes.md', '1', 'fixture 只在内容里。', ['fixture']],
        ['打开 tests/fixtures/a.txt 第 1 行', 'tests/fixtures/a.txt', '/tests/fixtures/a.txt#L1C1-7', 'a.txt', '1', 'fixture 内容。', ['fixture']],
      ]]);
      t.eq('BRW-12 content scope tabs reflect 内容 active and the content placeholder', await page.evaluate(`Array.from(document.querySelectorAll('.gs-tab')).map((b) => [b.textContent, b.getAttribute('aria-selected'), b.tabIndex])`), [['名称', 'false', -1], ['内容', 'true', 0]]);

      // ---------- Per-scope results for a content-only word; tab switches keep old results; next Enter searches the new scope ----------
      await typeSearchQuery(page, '内容关键词');
      await settle(page);
      t.eq('BRW-12 typing the content-only word with content results shown sends no request and keeps the 2 old rows', [(await readSearchProbe(page)).calls.length, (await viewSnapshot(page)).summary, (await viewSnapshot(page)).flatRows, (await readSearchProbe(page)).aborts], [2, '找到 2 条匹配', 2, 0]);
      await pressEnter(page);
      await waitSummary(page, '找到 1 条匹配');
      await waitRows(page, '.gs-flat-row', 1, 3000);
      const contentWordRows = await rowsSnapshot(page);
      t.eq('BRW-12 the content scope finds a content-only word in docs/guide.md as one flat line row', [contentWordRows.map((row) => [row.label, row.href, row.snippetText, row.marks])], [[['打开 docs/guide.md 第 1 行', '/docs/guide.md?raw=1#L1C1-5', '内容关键词在这里。', ['内容关键词']]]]);
      await switchTab(page, 'name');
      await settle(page);
      const nameMismatch = await viewSnapshot(page);
      t.eq('BRW-12 switching to 名称 with content results keeps the old content row and copy, sends no request and does not abort', [nameMismatch.activeTab, nameMismatch.inputPlaceholder, nameMismatch.summary, nameMismatch.state, nameMismatch.flatRows, nameMismatch.nameRows, nameMismatch.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', '搜索文件名或目录名', '找到 1 条匹配', 'results', 1, 0, 'gs-input', 3, 0]);
      await pressEnter(page);
      await resultsStateIs(page, 'no-results', 4000);
      const nameNone = await viewSnapshot(page);
      t.eq('BRW-12 the next Enter in 名称 reports no match for the content-only word with the name copy and no selection', [nameNone.stateText, nameNone.inputPlaceholder, nameNone.value, nameNone.footHidden, nameNone.focus, nameNone.state, nameNone.selectedId, nameNone.active, nameNone.ariaActiveDescendant, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[3].scope], ['没有找到匹配的文件或目录。', '搜索文件名或目录名', '内容关键词', true, 'gs-input', 'no-results', '', '', null, 4, 'name']);
      await switchTab(page, 'content');
      await settle(page);
      const noResultsMismatch = await viewSnapshot(page);
      t.eq('BRW-12 switching back to 内容 while name no-results is shown keeps the old name copy until the next explicit search, with no request', [noResultsMismatch.activeTab, noResultsMismatch.state, noResultsMismatch.stateText, noResultsMismatch.inputPlaceholder, noResultsMismatch.focus, (await readSearchProbe(page)).calls.length], ['内容', 'no-results', '没有找到匹配的文件或目录。', '搜索文件内容', 'gs-input', 4]);
      await typeSearchQuery(page, '不存在的内容zz');
      await pressEnter(page);
      await resultsStateIs(page, 'no-results', 4000);
      const contentNone = await viewSnapshot(page);
      t.eq('BRW-12 content no-results uses the content copy and hides the footer, with no selection', [contentNone.stateText, contentNone.footHidden, contentNone.inputAriaExpanded, contentNone.state, contentNone.selectedId, contentNone.active, contentNone.ariaActiveDescendant, (await readSearchProbe(page)).calls.length], ['没有找到匹配的内容。', true, 'false', 'no-results', '', '', null, 5]);

      // ---------- Starting a content search keeps the panel height (temporary min-height); tab switches neither abort nor search; next Enter replaces the old rows ----------
      await typeSearchQuery(page, 'fixture');
      await switchTab(page, 'name');
      await pressEnter(page);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 4000);
      await settle(page);
      await switchTab(page, 'content');
      await settle(page);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await pressEnter(page);
      await waitLatestHeldZero(page);
      await waitSummary(page, '已找到 0 条匹配');
      await settle(page);
      const beforeSwitch = await page.evaluate(`(() => ({ dialog: Math.round(document.querySelector('.gs-dialog').getBoundingClientRect().height), min: document.querySelector('.gs-results').style.minHeight, state: document.querySelector('.gs-results')?.dataset.state, summary: document.querySelector('.gs-summary')?.textContent }))()`);
      await switchTab(page, 'name');
      await settle(page);
      const streamingTab = await viewSnapshot(page);
      const streamingShell = await page.evaluate(`(() => { const dialog = Math.round(document.querySelector('.gs-dialog').getBoundingClientRect().height); const wrap = document.querySelector('.gs-more-wrap'); return { dialog, min: document.querySelector('.gs-results').style.minHeight, wrapHidden: wrap?.hidden, spinner: Boolean(wrap?.querySelector('.gs-spinner')), statusText: document.querySelector('[data-gs-more-status]')?.textContent, busy: document.querySelector('.gs-body')?.getAttribute('aria-busy') || '', flatRows: document.querySelectorAll('.gs-flat-row').length, nameRows: document.querySelectorAll('.gs-name-row').length }; })()`);
      t.eq('BRW-12 switching tabs while a content stream is paused keeps the streaming shell, the temporary min-height and panel height, and neither aborts nor starts a request', [
        beforeSwitch.state, beforeSwitch.summary, beforeSwitch.min, streamingTab.activeTab, streamingTab.inputPlaceholder, streamingTab.summary, streamingTab.focus,
        streamingShell.min === beforeSwitch.min, streamingShell.min.length > 0, Math.abs(streamingShell.dialog - beforeSwitch.dialog) <= 1,
        streamingShell.wrapHidden, streamingShell.spinner, streamingShell.statusText, streamingShell.busy, streamingShell.flatRows, streamingShell.nameRows,
        streamingTab.selectedId, streamingTab.active, streamingTab.ariaActiveDescendant,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, (await readSearchProbe(page)).streams[6].held,
      ], ['results', '已找到 0 条匹配', beforeSwitch.min, '名称', '搜索文件名或目录名', '已找到 0 条匹配', 'gs-input', true, true, true, false, true, '正在搜索…', 'true', 0, 0, '', '', null, 7, 0, true]);
      await resetProbeConfig(page);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 4000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const afterStream = await viewSnapshot(page);
      const afterStreamRows = await rowsSnapshot(page);
      t.eq('BRW-12 the old content stream keeps growing to 找到 2 条匹配 while the active tab is 名称; once done the temporary min-height clears and nothing is selected', [
        afterStream.activeTab, afterStream.summary, afterStream.nameRows, afterStream.flatRows, afterStream.min, afterStream.wrapHidden, afterStream.busy, afterStream.focus,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, ...noSelection(afterStream, afterStreamRows, await windowCheck(page)),
      ], ['名称', '找到 2 条匹配', 0, 2, '', true, '', 'gs-input', 7, 0, '', '', '', null, true, -1, false]);
      await pressEnter(page);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 4000);
      await settle(page);
      await waitWindowStable(page);
      const nextName = await viewSnapshot(page);
      const nextNameRows = await rowsSnapshot(page);
      t.eq('BRW-12 the next explicit Enter uses the active 名称 tab and current draft, replacing the content rows with the 4 name rows and no selection', [
        nextName.activeTab, nextName.summary, nextName.nameRows, nextName.flatRows, nextName.min, nextName.focus,
        nextNameRows.map((row) => row.label), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[7].scope, (await readSearchProbe(page)).aborts,
        ...noSelection(nextName, nextNameRows, await windowCheck(page)),
      ], ['名称', '找到 4 个结果', 4, 0, '', 'gs-input', ['打开 fixture 的上级目录', '打开 tests/fixtures 的上级目录', '打开 fixture/readme.md 所在目录', '打开 tests/fixtures/a.txt 所在目录'], 8, 'name', 0, '', '', '', null, true, -1, false]);

      // ---------- Keyboard: ArrowRight/ArrowLeft on the tablist only switches scope (no search, abort or selection) ----------
      await page.evaluate(`document.getElementById('gs-tab-name').focus()`);
      await sendKey(page, 'ArrowRight', 'ArrowRight', 39);
      await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '内容' && document.activeElement?.id === 'gs-input'`, 3000);
      await settle(page);
      const rightState = await viewSnapshot(page);
      const rightRows = await rowsSnapshot(page);
      t.eq('BRW-12 ArrowRight on the name tab only switches to 内容 and returns focus to the combobox: old name rows stay, no request/abort/selection', [
        rightState.activeTab, rightState.inputPlaceholder, rightState.value, rightState.summary, rightState.nameRows, rightState.flatRows, rightState.focus,
        rightState.selectedId, rightState.active, rightState.ariaActiveDescendant, rightRows.every((row) => row.selected === 'false'),
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['内容', '搜索文件内容', 'fixture', '找到 4 个结果', 4, 0, 'gs-input', '', '', null, true, 8, 0]);
      await pressEnter(page);
      await waitSummary(page, '找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 4000);
      await settle(page);
      await waitWindowStable(page);
      const rightEnter = await viewSnapshot(page);
      const rightEnterRows = await rowsSnapshot(page);
      t.eq('BRW-12 Enter after the keyboard tab switch searches 内容 and replaces the old name rows with 2 content rows, no selection', [rightEnter.activeTab, rightEnter.summary, rightEnter.flatRows, rightEnter.nameRows, rightEnter.focus, rightEnterRows.map((row) => row.label), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[8].scope, ...noSelection(rightEnter, rightEnterRows, await windowCheck(page))], ['内容', '找到 2 条匹配', 2, 0, 'gs-input', ['打开 notes.md 第 1 行', '打开 tests/fixtures/a.txt 第 1 行'], 9, 'content', '', '', '', null, true, -1, false]);
      await page.evaluate(`document.getElementById('gs-tab-content').focus()`);
      await sendKey(page, 'ArrowLeft', 'ArrowLeft', 37);
      await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '名称' && document.activeElement?.id === 'gs-input'`, 3000);
      await settle(page);
      const leftState = await viewSnapshot(page);
      t.eq('BRW-12 ArrowLeft on the content tab only switches back to 名称: old content rows stay, no request/abort/selection', [leftState.activeTab, leftState.summary, leftState.nameRows, leftState.flatRows, leftState.focus, leftState.selectedId, leftState.active, leftState.ariaActiveDescendant, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', '找到 2 条匹配', 0, 2, 'gs-input', '', '', null, 9, 0]);
      await pressEnter(page);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 4000);
      await settle(page);
      t.eq('BRW-12 Enter after ArrowLeft searches 名称 and replaces the content rows with the 4 name rows, no selection', [(await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).summary, (await viewSnapshot(page)).nameRows, (await viewSnapshot(page)).flatRows, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[9].scope, await ariaDesc(page), await selectedCount(page)], ['名称', '找到 4 个结果', 4, 0, 10, 'name', null, 0]);

      // ---------- Fresh page: switching with an empty query only swaps the per-scope copy and sends no request ----------
      await openAt(page, server, '/notes.md');
      const callsBeforeEmptySwitch = (await readSearchProbe(page)).calls.length;
      await switchTab(page, 'content');
      const emptyContent = await viewSnapshot(page);
      await switchTab(page, 'name');
      const emptyName = await viewSnapshot(page);
      await settle(page);
      t.eq('BRW-12 switching scope with an empty query only swaps the active tab, placeholder and new empty copy, and sends no request', [emptyContent.state, emptyContent.activeTab, emptyContent.inputPlaceholder, emptyContent.stateText, emptyContent.focus, emptyName.state, emptyName.activeTab, emptyName.inputPlaceholder, emptyName.stateText, emptyName.focus, (await readSearchProbe(page)).calls.length === callsBeforeEmptySwitch, callsBeforeEmptySwitch], ['empty', '内容', '搜索文件内容', CONTENT_EMPTY, 'gs-input', 'empty', '名称', '搜索文件名或目录名', NAME_EMPTY, 'gs-input', true, 0]);

      // ---------- Route change closes, keeps the name data record and writes no query state/storage; Enter on restore re-searches ----------
      await typeSearchQuery(page, 'fixture');
      await pressEnter(page);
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
      await waitDialogSettled(page);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      await settle(page);
      await waitWindowStable(page);
      const routeRestore = await viewSnapshot(page);
      const routeRows = await rowsSnapshot(page);
      const routeWindow = await windowCheck(page);
      const routeProbe = await readSearchProbe(page);
      t.eq('BRW-12 reopening after a route change restores the name-scope data record (windowed rows at scrollTop 0, no synthetic selection) without a new request', [
        routeRestore.value, routeRestore.activeTab, routeRows.map((row) => row.label), routeRestore.dirRows, routeRestore.fileRows,
        routeRestore.focus, routeRestore.wrapHidden, routeRestore.scrollTop,
        routeWindow.matches, routeWindow.total, routeWindow.selectedIndex, routeWindow.selectedInDom, routeWindow.hasSelectedRow, routeWindow.activeDescendant,
        routeProbe.calls.length === callsBeforeRoute, routeProbe.calls.length, routeProbe.aborts,
      ], ['fixture', '名称', ['打开 fixture 的上级目录', '打开 tests/fixtures 的上级目录', '打开 fixture/readme.md 所在目录', '打开 tests/fixtures/a.txt 所在目录'], 2, 2, 'gs-input', true, 0, true, 4, -1, false, false, '', true, callsBeforeRoute, 0]);
      const callsBeforeRestoredEnter = (await readSearchProbe(page)).calls.length;
      await pressEnter(page);
      await page.waitFor(`(window.__searchProbe?.calls.length || 0) === ${callsBeforeRestoredEnter + 1}`, 3000);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      await settle(page);
      const restoredEnter = await viewSnapshot(page);
      t.eq('BRW-12 Enter on a restored name record re-runs the search (no open/navigation, stays on the page) with no selection', [
        await page.evaluate(`location.pathname`), await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
        restoredEnter.value, restoredEnter.summary, restoredEnter.focus, restoredEnter.selectedId, restoredEnter.active, restoredEnter.ariaActiveDescendant,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[callsBeforeRestoredEnter].q, (await readSearchProbe(page)).calls[callsBeforeRestoredEnter].scope,
      ], ['/notes.md', true, 'fixture', '找到 4 个结果', 'gs-input', '', '', null, callsBeforeRestoredEnter + 1, 'fixture', 'name']);
      await pressEscape(page);
      await overlayClosed(page);
    });

    // ---------- Mobile: tabs fit at 390/320, 48px windowed rows, content rows stay inside the sheet ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await openAt(page, server, '/notes.md');
      const tabs390 = await page.evaluate(`(() => ({ labels: Array.from(document.querySelectorAll('.gs-tab')).map((b) => b.textContent), heights: Array.from(document.querySelectorAll('.gs-tab')).map((b) => Math.round(b.getBoundingClientRect().height)), overflow: document.documentElement.scrollWidth > innerWidth, submit: (() => { const b = document.querySelector('.gs-submit').getBoundingClientRect(); const f = document.querySelector('.gs-field').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height), b.left >= f.left - 0.5 && b.right <= f.right + 0.5]; })() }))()`);
      t.eq('BRW-12 390px scope tabs are 44px tall, the 32×40 search button stays inside the field and nothing overflows horizontally', [tabs390.labels, tabs390.heights.every((h) => h >= 44), tabs390.overflow, tabs390.submit], [['名称', '内容'], true, false, [32, 40, true]]);
      await typeSearchQuery(page, 'fixture');
      await settle(page);
      t.eq('BRW-12 at 390px typing the name query sends no request', [(await viewSnapshot(page)).state, (await readSearchProbe(page)).calls.length], ['empty', 0]);
      await pressEnter(page);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      await settle(page);
      const mobileName = await viewSnapshot(page);
      const mobileNameRows = await rowsSnapshot(page);
      await switchTab(page, 'content');
      await settle(page);
      t.eq('BRW-12 at 390px switching to 内容 keeps the 4 old name rows and sends no request', [(await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).summary, (await viewSnapshot(page)).nameRows, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['内容', '找到 4 个结果', 4, 1, 0]);
      await pressEnter(page);
      await waitSummary(page, '找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 3000);
      await settle(page);
      await waitWindowStable(page);
      const mobileContent = await viewSnapshot(page);
      const mobileContentRows = await rowsSnapshot(page);
      t.eq('BRW-12 at 390px both scopes use the 48px mobile row height (name list 4 × 48 = 192, content list 2 × 48 = 96) with no selection', [
        mobileName.rowH, mobileName.listHeight, mobileNameRows.map((row) => row.height),
        mobileContent.rowH, mobileContent.listHeight, mobileContentRows.map((row) => row.height), mobileContent.summary,
        mobileName.selectedId, mobileName.active, mobileContent.selectedId, mobileContent.active, await ariaDesc(page),
      ], [48, 192, [48, 48, 48, 48], 48, 96, [48, 48], '找到 2 条匹配', '', '', '', '', null]);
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
