// BRW-12: search scopes in the browser — default name scope, global name
// ranking, explicit submit only (Enter or the visible 搜索 .gs-submit-text
// button; the leading icon button is gone and typing never requests/aborts/clears),
// per-tab result pages backed by one shared input (switching aborts the live
// stream and restores the target tab's own last page regardless of the input,
// keeping the input unchanged; both tabs' pages survive close/click-jump;
// switching never searches), content-only flat line rows, per-scope copy,
// route-change record restore, Enter re-search and mobile row heights, with no
// keyboard row selection — real Chrome.
import { withServer } from '../../support/harness.mjs';
import { settle } from './_helpers.mjs';
import {
  clickSearchTextButton,
  installSearchProbe,
  overlayClosed,
  overlayOpen,
  pressEnter,
  pressEscape,
  readSearchProbe,
  realClick,
  releaseProbeAll,
  releaseProbeHits,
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

const NAME_EMPTY = '输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。';
const CONTENT_EMPTY = '输入关键词，按 Enter 或点击搜索，搜索文件内容。';
const FOOT = 'Enter 搜索 · Esc 关闭';
const waitSummary = (page, text, timeout = 5000) => page.waitFor(`document.querySelector('.gs-summary')?.textContent === ${JSON.stringify(text)}`, timeout);
const waitRows = (page, selector, count, timeout = 5000) => page.waitFor(`document.querySelectorAll(${JSON.stringify(selector)}).length === ${count}`, timeout);
const waitCalls = (page, count, timeout = 5000) => page.waitFor(`(window.__searchProbe?.calls.length || 0) === ${count}`, timeout);
const waitLatestHeldZero = (page, timeout = 5000) => page.waitFor(`(() => { const list = window.__searchProbe?.streams || []; const s = list[list.length - 1]; return Boolean(s) && s.held === true && s.holdAt === 0 && s.hitsDelivered === 0; })()`, timeout);
const waitLatestHeld = (page, hits, timeout = 5000) => page.waitFor(`(() => { const list = window.__searchProbe?.streams || []; const s = list[list.length - 1]; return Boolean(s) && s.held === true && s.holdAt === ${hits} && s.hitsDelivered === ${hits}; })()`, timeout);
const focusId = (page) => page.evaluate(`document.activeElement?.id || ''`);
const ariaDesc = (page) => page.evaluate(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant')`);
const activeTab = (page) => page.evaluate(`document.querySelector('.gs-tab.is-active')?.textContent || ''`);
const selectedCount = (page) => page.evaluate(`document.querySelectorAll('.gs-list [aria-selected="true"]').length`);
const noSelection = (view, rows, win) => [view.selectedId, view.selectedLabel, view.active, view.ariaActiveDescendant, rows.every((row) => row.selected === 'false'), win.selectedIndex, win.hasSelectedRow];
const rowLabels = (rows) => rows.map((row) => row.label);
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
      const emptyCopy = await page.evaluate(`(() => { const field = document.querySelector('.gs-field').getBoundingClientRect(); const input = document.getElementById('gs-input').getBoundingClientRect(); const text = document.querySelector('.gs-submit-text').getBoundingClientRect(); return { tabs: Array.from(document.querySelectorAll('.gs-tab')).map((b) => [b.textContent, b.getAttribute('role'), b.getAttribute('aria-selected'), b.getAttribute('aria-controls')]), tablist: [document.querySelector('.gs-tabs')?.getAttribute('role'), document.querySelector('.gs-tabs')?.getAttribute('aria-label')], hint: Boolean(document.querySelector('.gs-scope')), placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), maxlength: document.getElementById('gs-input')?.getAttribute('maxlength'), text: document.querySelector('.gs-state-text')?.textContent, footHidden: document.querySelector('.gs-foot')?.hidden, footText: document.querySelector('.gs-foot')?.textContent, leadingIcon: Boolean(document.querySelector('.gs-submit')) || Boolean(document.querySelector('[data-gs-search]')), submitText: [document.querySelector('.gs-submit-text')?.textContent, document.querySelector('.gs-submit-text')?.getAttribute('type'), document.querySelector('.gs-submit-text')?.className, document.querySelector('.gs-submit-text')?.hasAttribute('data-gs-submit-text')], textH: Math.round(text.height), textInside: text.left >= field.left - 0.5 && text.right <= field.right + 0.5 && text.top >= field.top - 0.5 && text.bottom <= field.bottom + 0.5, textAfterInput: text.left >= input.right - 0.5, ariaDesc: document.getElementById('gs-input')?.getAttribute('aria-activedescendant') }; })()`);
      t.eq('BRW-12 default is the name scope with two tabs, the new Enter/click-search empty copy, the Enter 搜索 hint and only the right 搜索 text button (no leading icon button), with no hint line or maxlength', [emptyCopy.tabs, emptyCopy.tablist, emptyCopy.hint, emptyCopy.placeholder, emptyCopy.maxlength, emptyCopy.text, emptyCopy.footHidden, emptyCopy.footText, emptyCopy.leadingIcon, emptyCopy.submitText, emptyCopy.textH, emptyCopy.textInside, emptyCopy.textAfterInput, emptyCopy.ariaDesc], [[['名称', 'tab', 'true', 'gs-results'], ['内容', 'tab', 'false', 'gs-results']], ['tablist', '搜索范围'], false, '搜索文件名或目录名', null, NAME_EMPTY, true, FOOT, false, ['搜索', 'button', 'action primary gs-submit-text', true], 40, true, true, null]);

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

      // ---------- Releasing a scope tab caches the settled name page and opens the content empty page (draft kept) until the next explicit Enter ----------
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
      t.eq('BRW-12 holding the mouse on a scope tab keeps focus and its ring in the combobox; releasing caches the name page and switches to the content empty state with the draft kept (no request or abort)', [held.focus, held.ring, held.activeTab, held.state, held.summary, held.nameRows, held.calls, switched.activeTab, switched.inputPlaceholder, switched.state, switched.stateText, switched.value, switched.summary, switched.nameRows, switched.flatRows, switched.focus, switched.selectedId, switched.active, await ariaDesc(page), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['gs-input', true, '名称', 'results', '找到 4 个结果', 4, 1, '内容', '搜索文件内容', 'empty', CONTENT_EMPTY, 'fixture', null, 0, 0, 'gs-input', '', '', null, 1, 0]);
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

      // ---------- Per-scope results for a content-only word; each tab restores its own last page regardless of the shared input ----------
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
      await waitWindowStable(page);
      const nameRestored = await viewSnapshot(page);
      const nameRestoredRows = await rowsSnapshot(page);
      t.eq('BRW-12 switching to 名称 restores its own last page for fixture (4 rows, 找到 4 个结果) even though the input now reads 内容关键词; the input is unchanged and no request or abort happens', [nameRestored.activeTab, nameRestored.state, nameRestored.summary, nameRestored.value, nameRestored.inputPlaceholder, nameRestored.nameRows, nameRestored.flatRows, nameRestored.focus, rowLabels(nameRestoredRows), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, ...noSelection(nameRestored, nameRestoredRows, await windowCheck(page))], ['名称', 'results', '找到 4 个结果', '内容关键词', '搜索文件名或目录名', 4, 0, 'gs-input', ['打开 fixture 的上级目录', '打开 tests/fixtures 的上级目录', '打开 fixture/readme.md 所在目录', '打开 tests/fixtures/a.txt 所在目录'], 3, 0, '', '', '', null, true, -1, false]);
      await pressEnter(page);
      await resultsStateIs(page, 'no-results', 4000);
      const nameNone = await viewSnapshot(page);
      t.eq('BRW-12 the next Enter in 名称 reports no match for the content-only word with the name copy and no selection', [nameNone.stateText, nameNone.inputPlaceholder, nameNone.value, nameNone.footHidden, nameNone.focus, nameNone.state, nameNone.selectedId, nameNone.active, nameNone.ariaActiveDescendant, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[3].scope], ['没有找到匹配的文件或目录。', '搜索文件名或目录名', '内容关键词', true, 'gs-input', 'no-results', '', '', null, 4, 'name']);
      await switchTab(page, 'content');
      await settle(page);
      const noResultsMismatch = await viewSnapshot(page);
      t.eq('BRW-12 switching back to 内容 restores the cached 1-row content page for 内容关键词 (找到 1 条匹配) instead of the name no-results, with no request or abort', [noResultsMismatch.activeTab, noResultsMismatch.state, noResultsMismatch.summary, noResultsMismatch.value, noResultsMismatch.stateText, noResultsMismatch.flatRows, noResultsMismatch.nameRows, noResultsMismatch.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, ...noSelection(noResultsMismatch, await rowsSnapshot(page), await windowCheck(page))], ['内容', 'results', '找到 1 条匹配', '内容关键词', null, 1, 0, 'gs-input', 4, 0, '', '', '', null, true, -1, false]);
      await typeSearchQuery(page, '不存在的内容zz');
      await pressEnter(page);
      await resultsStateIs(page, 'no-results', 4000);
      const contentNone = await viewSnapshot(page);
      t.eq('BRW-12 content no-results uses the content copy and hides the footer, with no selection', [contentNone.stateText, contentNone.footHidden, contentNone.inputAriaExpanded, contentNone.state, contentNone.selectedId, contentNone.active, contentNone.ariaActiveDescendant, (await readSearchProbe(page)).calls.length], ['没有找到匹配的内容。', true, 'false', 'no-results', '', '', null, 5]);

      // ---------- Starting a content search keeps the fixed 520px panel height (no temporary min-height); a settled content page is cached; switching restores each tab's own cached page regardless of the input; switching during a stream aborts it, caches the partial and restores the partial on return; Enter restarts from 0 ----------
      await typeSearchQuery(page, 'fixture');
      await switchTab(page, 'name');
      await settle(page);
      const nameCachedStale = await viewSnapshot(page);
      t.eq('BRW-12 switching to 名称 with the draft fixture restores its cached no-results page for 内容关键词 (name copy) and keeps the input fixture, with no request or abort', [nameCachedStale.activeTab, nameCachedStale.state, nameCachedStale.stateText, nameCachedStale.value, nameCachedStale.flatRows, nameCachedStale.nameRows, nameCachedStale.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', 'no-results', '没有找到匹配的文件或目录。', 'fixture', 0, 0, 'gs-input', 5, 0]);
      await switchTab(page, 'content');
      await settle(page);
      const contentFresh = await viewSnapshot(page);
      t.eq('BRW-12 switching to 内容 with the draft fixture restores its cached no-results page for 不存在的内容zz (content copy) and keeps the input fixture, with no request or abort', [contentFresh.activeTab, contentFresh.state, contentFresh.stateText, contentFresh.value, contentFresh.flatRows, contentFresh.nameRows, contentFresh.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['内容', 'no-results', '没有找到匹配的内容。', 'fixture', 0, 0, 'gs-input', 5, 0]);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await pressEnter(page);
      await waitLatestHeldZero(page);
      await waitSummary(page, '已找到 0 条匹配');
      await settle(page);
      const beforeSwitch = await page.evaluate(`(() => ({ dialog: Math.round(document.querySelector('.gs-dialog').getBoundingClientRect().height), minHeight: document.querySelector('.gs-results').style.minHeight, state: document.querySelector('.gs-results')?.dataset.state, summary: document.querySelector('.gs-summary')?.textContent, wrapHidden: document.querySelector('.gs-more-wrap')?.hidden, spinner: Boolean(document.querySelector('.gs-more-wrap .gs-spinner')), busy: document.querySelector('.gs-body')?.getAttribute('aria-busy') || '', flatRows: document.querySelectorAll('.gs-flat-row').length, nameRows: document.querySelectorAll('.gs-name-row').length, focus: document.activeElement?.id || '' }))()`);
      t.eq('BRW-12 starting a content search keeps the fixed 520px panel height with no inline min-height workaround and shows the streaming shell (已找到 0 条匹配 + loading row, no old rows)', [
        beforeSwitch.state, beforeSwitch.summary, beforeSwitch.wrapHidden, beforeSwitch.spinner, beforeSwitch.busy, beforeSwitch.flatRows, beforeSwitch.nameRows, beforeSwitch.focus,
        beforeSwitch.minHeight, beforeSwitch.dialog,
      ], ['results', '已找到 0 条匹配', false, true, 'true', 0, 0, 'gs-input', '', 520]);
      await resetProbeConfig(page);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 4000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const afterStream = await viewSnapshot(page);
      const afterStreamRows = await rowsSnapshot(page);
      t.eq('BRW-12 once the content stream is done 2 rows stay with no selection and the dialog keeps the same fixed 520px height with no inline min-height', [
        afterStream.activeTab, afterStream.summary, afterStream.dialog, afterStream.wrapHidden, afterStream.busy, afterStream.focus, afterStream.flatRows, afterStream.rowH,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, ...noSelection(afterStream, afterStreamRows, await windowCheck(page)),
      ], ['内容', '找到 2 条匹配', 520, true, '', 'gs-input', 2, 44, 6, 0, '', '', '', null, true, -1, false]);
      await switchTab(page, 'name');
      await settle(page);
      const nameMismatchFixture = await viewSnapshot(page);
      t.eq('BRW-12 switching to 名称 with the draft fixture restores its cached no-results page for 内容关键词 (name copy) while the settled content page stays cached, with no request or abort', [nameMismatchFixture.activeTab, nameMismatchFixture.state, nameMismatchFixture.stateText, nameMismatchFixture.value, nameMismatchFixture.flatRows, nameMismatchFixture.nameRows, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', 'no-results', '没有找到匹配的文件或目录。', 'fixture', 0, 0, 6, 0]);
      await pressEnter(page);
      await waitCalls(page, 7);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 4000);
      await settle(page);
      await waitWindowStable(page);
      const nameFresh = await viewSnapshot(page);
      const nameFreshRows = await rowsSnapshot(page);
      t.eq('BRW-12 Enter on the name empty page searches the draft in 名称 (calls 7, 4 name rows, no selection)', [nameFresh.activeTab, nameFresh.summary, nameFresh.nameRows, nameFresh.flatRows, nameFresh.focus, nameFreshRows.map((row) => row.label), (await readSearchProbe(page)).calls[6].scope, (await readSearchProbe(page)).aborts, ...noSelection(nameFresh, nameFreshRows, await windowCheck(page))], ['名称', '找到 4 个结果', 4, 0, 'gs-input', ['打开 fixture 的上级目录', '打开 tests/fixtures 的上级目录', '打开 fixture/readme.md 所在目录', '打开 tests/fixtures/a.txt 所在目录'], 'name', 0, '', '', '', null, true, -1, false]);
      await switchTab(page, 'content');
      await settle(page);
      await waitWindowStable(page);
      const cachedContent = await viewSnapshot(page);
      const cachedContentRows = await rowsSnapshot(page);
      t.eq('BRW-12 switching to 内容 restores its own cached page (2 content rows, 找到 2 条匹配) with no request, no abort and no selection', [cachedContent.activeTab, cachedContent.state, cachedContent.summary, cachedContent.value, cachedContent.flatRows, cachedContent.nameRows, cachedContent.focus, cachedContentRows.map((row) => row.label), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, ...noSelection(cachedContent, cachedContentRows, await windowCheck(page))], ['内容', 'results', '找到 2 条匹配', 'fixture', 2, 0, 'gs-input', ['打开 notes.md 第 1 行', '打开 tests/fixtures/a.txt 第 1 行'], 7, 0, '', '', '', null, true, -1, false]);
      await switchTab(page, 'name');
      await settle(page);
      await waitWindowStable(page);
      const cachedName = await viewSnapshot(page);
      const cachedNameRows = await rowsSnapshot(page);
      t.eq('BRW-12 switching back to 名称 restores its own cached page (4 name rows, 找到 4 个结果), keeping the tabs isolated with no request or abort', [cachedName.activeTab, cachedName.state, cachedName.summary, cachedName.value, cachedName.nameRows, cachedName.flatRows, cachedName.focus, cachedNameRows.map((row) => row.label), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, ...noSelection(cachedName, cachedNameRows, await windowCheck(page))], ['名称', 'results', '找到 4 个结果', 'fixture', 4, 0, 'gs-input', ['打开 fixture 的上级目录', '打开 tests/fixtures 的上级目录', '打开 fixture/readme.md 所在目录', '打开 tests/fixtures/a.txt 所在目录'], 7, 0, '', '', '', null, true, -1, false]);
      await switchTab(page, 'content');
      await settle(page);
      await waitWindowStable(page);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await pressEnter(page);
      await waitLatestHeldZero(page);
      await waitSummary(page, '已找到 0 条匹配');
      await settle(page);
      const beforeAbort = await viewSnapshot(page);
      t.eq('BRW-12 a new content search after the cached restore deletes that cache and streams from 已找到 0 条匹配 with the loading row', [beforeAbort.state, beforeAbort.summary, beforeAbort.flatRows, beforeAbort.nameRows, beforeAbort.focus, beforeAbort.wrapHidden, beforeAbort.spinner, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['results', '已找到 0 条匹配', 0, 0, 'gs-input', false, true, 8, 0]);
      await releaseProbeHits(page, 7, 1);
      await waitSummary(page, '已找到 1 条匹配');
      await waitRows(page, '.gs-flat-row', 1, 4000);
      await settle(page);
      await switchTab(page, 'name');
      await settle(page);
      await waitWindowStable(page);
      const abortedSwitch = await viewSnapshot(page);
      const abortedSwitchRows = await rowsSnapshot(page);
      const abortedSwitchWindow = await windowCheck(page);
      t.eq('BRW-12 switching tabs during a held content stream with 1 received hit aborts it (aborts 1), caches that partial content page and restores the cached 名称 page (4 name rows, input unchanged, no request)', [
        abortedSwitch.activeTab, abortedSwitch.state, abortedSwitch.summary, abortedSwitch.value, abortedSwitch.nameRows, abortedSwitch.flatRows, abortedSwitch.dialog, abortedSwitch.focus,
        abortedSwitchWindow.matches, abortedSwitchWindow.total, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, (await readSearchProbe(page)).streams[7].aborted, (await readSearchProbe(page)).streams[7].held,
        ...noSelection(abortedSwitch, abortedSwitchRows, abortedSwitchWindow),
      ], ['名称', 'results', '找到 4 个结果', 'fixture', 4, 0, 520, 'gs-input', true, 4, 8, 1, true, false, '', '', '', null, true, -1, false]);
      await releaseProbeAll(page);
      await settle(page);
      t.eq('BRW-12 releasing the aborted stream adds nothing to the name page and does not auto-resume the cached content partial', [(await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).summary, (await viewSnapshot(page)).nameRows, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', '找到 4 个结果', 4, 8, 1]);
      await switchTab(page, 'content');
      await settle(page);
      await waitWindowStable(page);
      const restoredPartial = await viewSnapshot(page);
      const restoredPartialRows = await rowsSnapshot(page);
      const restoredPartialWindow = await windowCheck(page);
      t.eq('BRW-12 switching back to 内容 restores the cached partial page (1 row, 已找到 1 条匹配, no loading row, no auto-resume, no request/abort) and the old stream stays aborted', [
        restoredPartial.activeTab, restoredPartial.state, restoredPartial.value, restoredPartial.summary, restoredPartial.flatRows, restoredPartial.nameRows,
        restoredPartial.wrapHidden, restoredPartial.spinner, restoredPartial.statusText, restoredPartial.busy, restoredPartial.footHidden, restoredPartial.footText,
        restoredPartial.focus, restoredPartial.listHeight, restoredPartial.scrollTop,
        restoredPartialWindow.matches, restoredPartialWindow.total, restoredPartialRows.map((row) => row.label),
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, (await readSearchProbe(page)).streams[7].aborted,
        ...noSelection(restoredPartial, restoredPartialRows, restoredPartialWindow),
      ], ['内容', 'results', 'fixture', '已找到 1 条匹配', 1, 0, true, false, '', '', false, FOOT, 'gs-input', 44, 0, true, 1, ['打开 notes.md 第 1 行'], 8, 1, true, '', '', '', null, true, -1, false]);
      await resetProbeConfig(page);
      await pressEnter(page);
      await waitCalls(page, 9);
      await waitSummary(page, '找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 4000);
      await settle(page);
      await waitWindowStable(page);
      const partialEnter = await viewSnapshot(page);
      const partialEnterRows = await rowsSnapshot(page);
      t.eq('BRW-12 Enter on the restored partial page restarts the content search from 0 (calls 9, 2 fresh rows, old stream stays aborted, no selection)', [partialEnter.activeTab, partialEnter.state, partialEnter.summary, partialEnter.flatRows, partialEnter.nameRows, partialEnter.wrapHidden, partialEnter.focus, partialEnterRows.map((row) => row.label), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[8].scope, (await readSearchProbe(page)).aborts, (await readSearchProbe(page)).streams[7].aborted, ...noSelection(partialEnter, partialEnterRows, await windowCheck(page))], ['内容', 'results', '找到 2 条匹配', 2, 0, true, 'gs-input', ['打开 notes.md 第 1 行', '打开 tests/fixtures/a.txt 第 1 行'], 9, 'content', 1, true, '', '', '', null, true, -1, false]);
      // ---------- Keyboard ArrowLeft/ArrowRight only switch tabs: cached pages restore, no request/abort; Enter still searches ----------
      await page.evaluate(`document.getElementById('gs-tab-content').focus()`);
      await sendKey(page, 'ArrowLeft', 'ArrowLeft', 37);
      await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '名称' && document.activeElement?.id === 'gs-input'`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const leftState = await viewSnapshot(page);
      const leftRows = await rowsSnapshot(page);
      t.eq('BRW-12 ArrowLeft on the content tab switches to 名称 and restores its cached page (4 rows, 找到 4 个结果) with no request, abort or selection', [leftState.activeTab, leftState.state, leftState.summary, leftState.value, leftState.nameRows, leftState.flatRows, leftState.focus, leftRows.map((row) => row.label), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, await ariaDesc(page), await selectedCount(page)], ['名称', 'results', '找到 4 个结果', 'fixture', 4, 0, 'gs-input', ['打开 fixture 的上级目录', '打开 tests/fixtures 的上级目录', '打开 fixture/readme.md 所在目录', '打开 tests/fixtures/a.txt 所在目录'], 9, 1, null, 0]);
      await page.evaluate(`document.getElementById('gs-tab-name').focus()`);
      await sendKey(page, 'ArrowRight', 'ArrowRight', 39);
      await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '内容' && document.activeElement?.id === 'gs-input'`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const rightState = await viewSnapshot(page);
      const rightRows = await rowsSnapshot(page);
      t.eq('BRW-12 ArrowRight on the name tab switches to 内容 and restores its cached page (2 rows, 找到 2 条匹配) with no request, abort or selection', [rightState.activeTab, rightState.state, rightState.summary, rightState.value, rightState.flatRows, rightState.nameRows, rightState.focus, rightRows.map((row) => row.label), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, await ariaDesc(page), await selectedCount(page)], ['内容', 'results', '找到 2 条匹配', 'fixture', 2, 0, 'gs-input', ['打开 notes.md 第 1 行', '打开 tests/fixtures/a.txt 第 1 行'], 9, 1, null, 0]);
      await pressEnter(page);
      await page.waitFor(`(window.__searchProbe?.calls.length || 0) === 10 && document.querySelector('.gs-summary')?.textContent === '找到 2 条匹配'`, 6000);
      await settle(page);
      await waitWindowStable(page);
      const rightEnter = await viewSnapshot(page);
      const rightEnterRows = await rowsSnapshot(page);
      t.eq('BRW-12 Enter after the keyboard switch searches the active 内容 scope (calls 10) and keeps 2 content rows with no selection', [rightEnter.activeTab, rightEnter.summary, rightEnter.flatRows, rightEnter.nameRows, rightEnter.focus, rightEnterRows.map((row) => row.label), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[9].scope, (await readSearchProbe(page)).aborts, ...noSelection(rightEnter, rightEnterRows, await windowCheck(page))], ['内容', '找到 2 条匹配', 2, 0, 'gs-input', ['打开 notes.md 第 1 行', '打开 tests/fixtures/a.txt 第 1 行'], 10, 'content', 1, '', '', '', null, true, -1, false]);
      await page.evaluate(`document.getElementById('gs-tab-content').focus()`);
      await sendKey(page, 'ArrowLeft', 'ArrowLeft', 37);
      await page.waitFor(`document.querySelector('.gs-tab.is-active')?.textContent === '名称' && document.activeElement?.id === 'gs-input'`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const leftAgain = await viewSnapshot(page);
      t.eq('BRW-12 ArrowLeft after the content search restores the cached 名称 page (4 rows) with no request or abort', [leftAgain.activeTab, leftAgain.state, leftAgain.summary, leftAgain.nameRows, leftAgain.flatRows, leftAgain.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', 'results', '找到 4 个结果', 4, 0, 'gs-input', 10, 1]);
      await pressEnter(page);
      await page.waitFor(`(window.__searchProbe?.calls.length || 0) === 11 && document.querySelector('.gs-summary')?.textContent === '找到 4 个结果'`, 6000);
      await settle(page);
      await waitWindowStable(page);
      const leftEnter = await viewSnapshot(page);
      const leftEnterRows = await rowsSnapshot(page);
      t.eq('BRW-12 Enter after ArrowLeft searches 名称 (calls 11) and keeps 4 name rows with no selection', [leftEnter.activeTab, leftEnter.summary, leftEnter.nameRows, leftEnter.flatRows, leftEnter.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[10].scope, (await readSearchProbe(page)).aborts, ...noSelection(leftEnter, leftEnterRows, await windowCheck(page))], ['名称', '找到 4 个结果', 4, 0, 'gs-input', 11, 'name', 1, '', '', '', null, true, -1, false]);

      // ---------- Close/reopen keeps both tabs' saved result pages: active tab restored, other tab available ----------
      await pressEscape(page);
      await overlayClosed(page);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitDialogSettled(page);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      await settle(page);
      await waitWindowStable(page);
      const afterCloseName = await viewSnapshot(page);
      const afterCloseNameRows = await rowsSnapshot(page);
      const afterCloseNameWindow = await windowCheck(page);
      t.eq('BRW-12 closing on the name page and reopening restores the active name page (4 rows, 找到 4 个结果) with no new request or selection', [afterCloseName.activeTab, afterCloseName.state, afterCloseName.summary, afterCloseName.value, afterCloseName.nameRows, afterCloseName.flatRows, afterCloseName.focus, afterCloseNameRows.map((row) => row.label), afterCloseNameWindow.matches, afterCloseNameWindow.total, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, ...noSelection(afterCloseName, afterCloseNameRows, afterCloseNameWindow)], ['名称', 'results', '找到 4 个结果', 'fixture', 4, 0, 'gs-input', ['打开 fixture 的上级目录', '打开 tests/fixtures 的上级目录', '打开 fixture/readme.md 所在目录', '打开 tests/fixtures/a.txt 所在目录'], true, 4, 11, 1, '', '', '', null, true, -1, false]);
      await switchTab(page, 'content');
      await settle(page);
      await waitWindowStable(page);
      const afterCloseContent = await viewSnapshot(page);
      const afterCloseContentRows = await rowsSnapshot(page);
      const afterCloseContentWindow = await windowCheck(page);
      t.eq('BRW-12 after reopening, switching to 内容 restores its own saved content page (2 rows, 找到 2 条匹配) with no request, no abort and no selection', [afterCloseContent.activeTab, afterCloseContent.state, afterCloseContent.summary, afterCloseContent.value, afterCloseContent.flatRows, afterCloseContent.nameRows, afterCloseContent.focus, afterCloseContentRows.map((row) => row.label), afterCloseContentWindow.matches, afterCloseContentWindow.total, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, ...noSelection(afterCloseContent, afterCloseContentRows, afterCloseContentWindow)], ['内容', 'results', '找到 2 条匹配', 'fixture', 2, 0, 'gs-input', ['打开 notes.md 第 1 行', '打开 tests/fixtures/a.txt 第 1 行'], true, 2, 11, 1, '', '', '', null, true, -1, false]);
      await switchTab(page, 'name');
      await settle(page);
      await waitWindowStable(page);
      t.eq('BRW-12 switching back to 名称 after reopening restores its own saved name page (4 rows) with no request or abort', [(await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).state, (await viewSnapshot(page)).summary, (await viewSnapshot(page)).nameRows, (await viewSnapshot(page)).flatRows, (await viewSnapshot(page)).focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', 'results', '找到 4 个结果', 4, 0, 'gs-input', 11, 1]);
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
      const tabs390 = await page.evaluate(`(() => { const t = document.querySelector('.gs-submit-text').getBoundingClientRect(); const f = document.querySelector('.gs-field').getBoundingClientRect(); const i = document.getElementById('gs-input').getBoundingClientRect(); return { labels: Array.from(document.querySelectorAll('.gs-tab')).map((x) => x.textContent), heights: Array.from(document.querySelectorAll('.gs-tab')).map((x) => Math.round(x.getBoundingClientRect().height)), overflow: document.documentElement.scrollWidth > innerWidth, leadingIcon: Boolean(document.querySelector('.gs-submit')) || Boolean(document.querySelector('[data-gs-search]')), text: [Math.round(t.height), document.querySelector('.gs-submit-text')?.textContent, t.left >= f.left - 0.5 && t.right <= f.right + 0.5, t.left >= i.right - 0.5] }; })()`);
      t.eq('BRW-12 390px scope tabs are 44px tall, only the 44px-tall 搜索 text button stays inside the field after the input (no leading icon button), and nothing overflows horizontally', [tabs390.labels, tabs390.heights.every((h) => h >= 44), tabs390.overflow, tabs390.leadingIcon, tabs390.text], [['名称', '内容'], true, false, false, [44, '搜索', true, true]]);
      await typeSearchQuery(page, 'fixture');
      await settle(page);
      t.eq('BRW-12 at 390px typing the name query sends no request', [(await viewSnapshot(page)).state, (await readSearchProbe(page)).calls.length], ['empty', 0]);
      await clickSearchTextButton(page);
      await waitSummary(page, '找到 4 个结果');
      await waitRows(page, '.gs-name-row', 4, 3000);
      await settle(page);
      const mobileName = await viewSnapshot(page);
      const mobileNameRows = await rowsSnapshot(page);
      t.eq('BRW-12 at 390px the 44px 搜索 text button submits the name query and returns focus to the combobox', [(await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[0].scope, mobileName.focus, mobileName.summary], [1, 'name', 'gs-input', '找到 4 个结果']);
      await switchTab(page, 'content');
      await settle(page);
      const mobileFresh = await viewSnapshot(page);
      t.eq('BRW-12 at 390px switching to 内容 caches the name page and shows the content empty state with the draft kept (no request, no abort, no name rows)', [mobileFresh.activeTab, mobileFresh.state, mobileFresh.stateText, mobileFresh.value, mobileFresh.nameRows, mobileFresh.flatRows, mobileFresh.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['内容', 'empty', CONTENT_EMPTY, 'fixture', 0, 0, 'gs-input', 1, 0]);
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
      const mobile320 = await page.evaluate(`(() => { const f = document.querySelector('.gs-field').getBoundingClientRect(); const t = document.querySelector('.gs-submit-text').getBoundingClientRect(); return { scrollWidth: document.documentElement.scrollWidth, innerWidth, listOverflow: document.querySelector('.gs-list').scrollWidth > document.querySelector('.gs-list').clientWidth + 1, tabsOverflow: Array.from(document.querySelectorAll('.gs-tab')).some((x) => x.getBoundingClientRect().right > innerWidth + 0.5), flatRows: document.querySelectorAll('.gs-flat-row').length, rowH: Number.parseFloat(getComputedStyle(document.querySelector('.gs-list')).getPropertyValue('--gs-flat-row-h')), textHeight: Math.round(t.height), textInside: t.left >= f.left - 0.5 && t.right <= f.right + 0.5 && t.width > 0, leadingIcon: Boolean(document.querySelector('.gs-submit')) || Boolean(document.querySelector('[data-gs-search]')), fieldInside: f.left >= 0 && f.right <= innerWidth + 0.5 }; })()`);
      t.eq('BRW-12 320px content results, tabs and the 搜索 text button stay inside the sheet with no horizontal overflow and no leading icon (48px rows, 44px 搜索 button)', mobile320, { scrollWidth: 320, innerWidth: 320, listOverflow: false, tabsOverflow: false, flatRows: 2, rowH: 48, textHeight: 44, textInside: true, leadingIcon: false, fieldInside: true });
      await realClick(page, '[data-gs-close]');
      t.eq('BRW-12 mobile close button dismisses the sheet', await overlayClosed(page), true);
    });
  });
}
