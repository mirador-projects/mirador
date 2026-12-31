// BRW-10 explicit-submit lifecycle + per-tab result pages in real Chrome.
//
// Typing/clearing never request, abort or clear; only Enter or a search button
// (leading .gs-submit icon / visible 搜索 .gs-submit-text) starts a search.
// Tabs are separate result pages: switching aborts the live stream but caches
// the rows/items already received (phase interrupted) before switching; a page
// is restored only when its cached query matches the current trimmed draft (no
// request, no selection, no auto-resume); Enter on a restored partial page
// starts a fresh search from 0. Both tabs' pages survive close/click-jump/route
// changes (in memory only; a full page load clears them); closing on an empty
// tab falls back to the other saved tab, and with no saved page opens the
// default name empty state. 0-hit in-flight pages are not cached. The fetch
// probe controls real response timing only.
import { withServer } from '../../support/harness.mjs';
import { settle } from './_helpers.mjs';
import {
  clickSearchButton,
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
const CONTENT_ROWS = [
  ['.env', 1, 'SAMPLE_SEARCH=星舟', '/.env#L1C15-16'],
  ['.hidden/secret.md', 3, '星舟在隐藏目录里也能命中。', '/.hidden/secret.md?raw=1#L3C1-2'],
  ['docs/guide.md', 5, '关键词：星舟。', '/docs/guide.md?raw=1#L5C5-6'],
  ['node_modules/pkg/index.js', 1, '// 星舟在生成目录里也能命中', '/node_modules/pkg/index.js#L1C4-5'],
  ['page.html', 2, '<html><head><title>星舟</title></head><body><p>星舟 HTML 示例</p></body></html>', '/page.html?raw=1#L2C20-21'],
  ['plain/note.txt', 1, '第一行星舟', '/plain/note.txt#L1C4-5'],
  ['plain/note.txt', 3, '第三行星舟再次出现', '/plain/note.txt#L3C4-5'],
  ['scripts/example.rs', 2, '    println!("星舟");', '/scripts/example.rs#L2C15-16'],
  ['target/build.txt', 1, '星舟在生成目录里也能命中', '/target/build.txt#L1C1-2'],
  ['中文 目录/说明.md', 3, '星舟 中文路径', '/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/%E8%AF%B4%E6%98%8E.md?raw=1#L3C1-2'],
].map(([path, line, text, href]) => ({ path, line, text, href, label: `打开 ${path} 第 ${line} 行` }));

const waitSummary = (page, text, timeout = 5000) => page.waitFor(`document.querySelector('.gs-summary')?.textContent === ${JSON.stringify(text)}`, timeout);
const waitStreamCount = (page, count, timeout = 5000) => page.waitFor(`(window.__searchProbe?.streams.length || 0) === ${count}`, timeout);
const waitLatestHeld = (page, hits, timeout = 5000) => page.waitFor(`(() => { const list = window.__searchProbe?.streams || []; const s = list[list.length - 1]; return Boolean(s) && s.held === true && s.holdAt === ${hits} && s.hitsDelivered === ${hits}; })()`, timeout);
const waitAbortsAtLeast = (page, count, timeout = 2000) => page.waitFor(`(window.__searchProbe?.aborts || 0) >= ${count}`, timeout);
const waitRows = (page, selector, count, timeout = 5000) => page.waitFor(`document.querySelectorAll(${JSON.stringify(selector)}).length === ${count}`, timeout);
const rowLabels = (rows) => rows.map((row) => row.label);
const noSelection = (view, rows, win) => [view.selectedId, view.selectedLabel, view.active, view.ariaActiveDescendant, rows.every((row) => row.selected === 'false'), win.selectedIndex, win.hasSelectedRow];

async function switchTab(page, scope) {
  await realClick(page, `.gs-tab[data-gs-scope='${scope}']`);
  await page.waitFor(`document.querySelector('.gs-tab.is-active')?.getAttribute('data-gs-scope') === ${JSON.stringify(scope)} && document.activeElement?.id === 'gs-input'`, 3000);
}

async function enterSearch(page) {
  await page.evaluate(`document.getElementById('gs-input')?.focus()`);
  await pressEnter(page);
}

async function clickBackdrop(page) {
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 4, y: 4, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 4, y: 4, button: 'left', buttons: 0, clickCount: 1 });
}

export async function explicitSubmitLifecycle(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'brw10-explicit' }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 8000);
      await installSearchProbe(page);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitDialogSettled(page);
      await switchTab(page, 'content');
      await typeSearchQuery(page, '星舟');
      await settle(page);
      const draft = await viewSnapshot(page);
      t.eq('BRW-10 typing in 内容 sends no request, keeps the empty state and shows the content empty copy', [
        draft.state, draft.summary, draft.value, draft.activeTab, draft.inputPlaceholder, draft.stateText,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, draft.focus,
      ], ['empty', null, '星舟', '内容', '搜索文件内容', CONTENT_EMPTY, 0, 0, 'gs-input']);

      await setProbeConfig(page, { holdAfterHits: 0 });
      await enterSearch(page);
      await waitStreamCount(page, 1);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 条匹配');
      await waitWindowStable(page);
      const shell = await viewSnapshot(page);
      const shellWindow = await windowCheck(page);
      t.eq('BRW-10 Enter starts the request immediately and shows the streaming shell: 已找到 0 条匹配, fixed loading row, no whole-block loading and no selection', [
        shell.state, shell.summary, shell.flatRows, shell.optionCount, shell.wrapHidden, shell.wrapInBody, shell.spinner,
        shell.statusText, shell.busy, shell.wholeLoading, shell.stateCount, shell.footText, shell.footHidden,
        shell.hasStopButton, shell.hasContinueButton, shell.focus, shell.listHeight,
        shell.selectedId, shell.selectedLabel, shell.active, shell.ariaActiveDescendant,
        shellWindow.matches, shellWindow.total, shellWindow.count, shellWindow.hasSelectedRow,
      ], ['results', '已找到 0 条匹配', 0, 0, false, false, true, '正在搜索…', 'true', false, 0, FOOT, false, false, false, 'gs-input', 0, '', '', '', null, true, 0, 0, false]);
      const firstCall = (await readSearchProbe(page)).calls[0];
      t.eq('BRW-10 the explicit Enter request carries the draft query and the active content scope', [firstCall.q, firstCall.scope, firstCall.status], ['星舟', 'content', 200]);

      await releaseProbeHits(page, 0, 1);
      await waitSummary(page, '已找到 1 条匹配');
      await waitRows(page, '.gs-flat-row', 1, 3000);
      await settle(page);
      await waitWindowStable(page);
      const one = await viewSnapshot(page);
      const oneRows = await rowsSnapshot(page);
      const oneWindow = await windowCheck(page);
      t.eq('BRW-10 the first streamed line hit appends one flat row in place: label/title/href/mark, 已找到 1 条匹配, list height 44, no selection', [
        one.summary, oneRows.length, oneRows[0].label, oneRows[0].title, oneRows[0].href, oneRows[0].marks,
        oneRows[0].selected, one.listHeight, one.listInlineHeight, one.wrapHidden, one.spinner,
        oneWindow.matches, oneWindow.total, oneWindow.actual, ...noSelection(one, oneRows, oneWindow),
      ], ['已找到 1 条匹配', 1, '打开 .env 第 1 行', '.env', '/.env#L1C15-16', ['星舟'], 'false', 44, '44px', false, true, true, 1, [0], '', '', '', null, true, -1, false]);

      await releaseProbeHits(page, 0, 1);
      await waitSummary(page, '已找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 3000);
      await settle(page);
      await waitWindowStable(page);
      const twoRows = await rowsSnapshot(page);
      const twoWindow = await windowCheck(page);
      t.eq('BRW-10 the second hit appends below without moving the first row (window [0,1], list height 88)', [
        rowLabels(twoRows), twoRows[1].href, twoRows[1].marks, twoWindow.matches, twoWindow.total, twoWindow.actual,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], [['打开 .env 第 1 行', '打开 .hidden/secret.md 第 3 行'], '/.hidden/secret.md?raw=1#L3C1-2', ['星舟'], true, 2, [0, 1], 1, 0]);

      await typeSearchQuery(page, 'page');
      await settle(page);
      const edited = await viewSnapshot(page);
      const editedProbe = await readSearchProbe(page);
      t.eq('BRW-10 editing the draft during a held stream sends no request, does not abort and leaves the old results growing', [
        edited.value, edited.activeTab, edited.summary, edited.flatRows, edited.focus,
        editedProbe.calls.length, editedProbe.aborts, editedProbe.streams[0].held, editedProbe.streams[0].hitsDelivered,
      ], ['page', '内容', '已找到 2 条匹配', 2, 'gs-input', 1, 0, true, 2]);
      await releaseProbeHits(page, 0, 1);
      await waitSummary(page, '已找到 3 条匹配');
      await waitRows(page, '.gs-flat-row', 3, 3000);
      await settle(page);
      const editedGrow = await viewSnapshot(page);
      t.eq('BRW-10 the in-flight stream keeps appending after the draft changed (row 3 = docs/guide.md)', [
        editedGrow.summary, (await rowsSnapshot(page)).map((row) => row.label)[2], editedGrow.value,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['已找到 3 条匹配', '打开 docs/guide.md 第 5 行', 'page', 1, 0]);

      await typeSearchQuery(page, '');
      await settle(page);
      const cleared = await viewSnapshot(page);
      const clearedProbe = await readSearchProbe(page);
      t.eq('BRW-10 clearing the input during a held stream sends no request, does not abort and keeps the old results and count', [
        cleared.value, cleared.activeTab, cleared.summary, cleared.flatRows,
        clearedProbe.calls.length, clearedProbe.aborts, clearedProbe.streams[0].held,
      ], ['', '内容', '已找到 3 条匹配', 3, 1, 0, true]);
      await releaseProbeHits(page, 0, 1);
      await waitSummary(page, '已找到 4 条匹配');
      await waitRows(page, '.gs-flat-row', 4, 3000);
      await settle(page);

      await pressEscape(page);
      await overlayClosed(page);
      await waitAbortsAtLeast(page, 1);
      t.eq('BRW-10 closing an in-flight stream (Esc) aborts it once', (await readSearchProbe(page)).aborts, 1);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitDialogSettled(page);
      await waitSummary(page, '已找到 4 条匹配');
      await settle(page);
      await waitWindowStable(page);
      const restored = await viewSnapshot(page);
      const restoredRows = await rowsSnapshot(page);
      const restoredWindow = await windowCheck(page);
      const restoredProbe = await readSearchProbe(page);
      t.eq('BRW-10 reopening after an unsubmitted draft/clear restores the last real search (query 星舟, 内容, 4 rows, scrollTop 0), not the draft', [
        restored.state, restored.value, restored.activeTab, restored.inputPlaceholder, restored.summary, restored.flatRows,
        restored.wrapHidden, restored.busy, restored.focus, restored.footText, restored.listHeight,
        restoredProbe.calls.length, restoredProbe.streams.length,
        restoredWindow.matches, restoredWindow.total, ...noSelection(restored, restoredRows, restoredWindow),
      ], ['results', '星舟', '内容', '搜索文件内容', '已找到 4 条匹配', 4, true, '', 'gs-input', FOOT, 176, 1, 1, true, 4, '', '', '', null, true, -1, false]);
      await releaseProbeAll(page);
      await settle(page);
      t.eq('BRW-10 late hits from the aborted stream never reach the restored list', [(await viewSnapshot(page)).summary, (await viewSnapshot(page)).flatRows, (await readSearchProbe(page)).calls.length], ['已找到 4 条匹配', 4, 1]);

      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await pressEnter(page);
      await waitStreamCount(page, 2);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 条匹配');
      const second = await readSearchProbe(page);
      t.eq('BRW-10 Enter on a restored record still starts a fresh search (calls 2, same query/scope, streaming shell 已找到 0 条匹配, no navigation)', [
        second.calls.length, second.calls[1].q, second.calls[1].scope, second.streams.length,
        (await viewSnapshot(page)).summary, (await viewSnapshot(page)).flatRows, (await viewSnapshot(page)).focus,
        await page.evaluate(`location.pathname`), await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
      ], [2, '星舟', 'content', 2, '已找到 0 条匹配', 0, 'gs-input', '/docs/guide.md', true]);
      await releaseProbeHits(page, 1, 1);
      await waitSummary(page, '已找到 1 条匹配');
      await waitRows(page, '.gs-flat-row', 1, 3000);
      await settle(page);

      // ---------- Switching during a held stream aborts the stream but caches the received partial page (phase interrupted); switching back restores 已找到 N with no loading/auto-resume; Enter restarts from 0 ----------
      await switchTab(page, 'name');
      await settle(page);
      const switchedHeld = await viewSnapshot(page);
      const switchedHeldProbe = await readSearchProbe(page);
      t.eq('BRW-10 switching to 名称 during a held stream aborts the stream (aborts 2), caches the received 1-row content page as an interrupted page and shows the name empty state with the draft kept (no request)', [
        switchedHeld.activeTab, switchedHeld.inputPlaceholder, switchedHeld.state, switchedHeld.stateText, switchedHeld.value,
        switchedHeld.summary, switchedHeld.flatRows, switchedHeld.nameRows, switchedHeld.focus, switchedHeld.footHidden,
        switchedHeldProbe.calls.length, switchedHeldProbe.aborts, switchedHeldProbe.streams[1].aborted, switchedHeldProbe.streams[1].held,
      ], ['名称', '搜索文件名或目录名', 'empty', NAME_EMPTY, '星舟', null, 0, 0, 'gs-input', true, 2, 2, true, false]);
      await releaseProbeAll(page);
      await settle(page);
      t.eq('BRW-10 releasing the aborted stream adds nothing to the name page (the cached partial 1-row content page is not auto-resumed)', [(await viewSnapshot(page)).state, (await viewSnapshot(page)).flatRows, (await viewSnapshot(page)).summary, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, (await readSearchProbe(page)).streams[1].aborted], ['empty', 0, null, 2, 2, true]);
      await switchTab(page, 'content');
      await settle(page);
      await waitWindowStable(page);
      const restoredPartial = await viewSnapshot(page);
      const restoredPartialRows = await rowsSnapshot(page);
      const restoredPartialWindow = await windowCheck(page);
      t.eq('BRW-10 switching back to 内容 restores the cached partial page (1 row, 已找到 1 条匹配, no loading row, no auto-resume, no request/abort) and the old stream stays aborted', [
        restoredPartial.activeTab, restoredPartial.state, restoredPartial.value, restoredPartial.summary, restoredPartial.flatRows, restoredPartial.nameRows,
        restoredPartial.wrapHidden, restoredPartial.spinner, restoredPartial.statusText, restoredPartial.busy, restoredPartial.footHidden, restoredPartial.footText,
        restoredPartial.focus, restoredPartial.listHeight, restoredPartial.scrollTop,
        restoredPartialWindow.matches, restoredPartialWindow.total, rowLabels(restoredPartialRows),
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, (await readSearchProbe(page)).streams[1].aborted, (await readSearchProbe(page)).streams.length,
        ...noSelection(restoredPartial, restoredPartialRows, restoredPartialWindow),
      ], ['内容', 'results', '星舟', '已找到 1 条匹配', 1, 0, true, false, '', '', false, FOOT, 'gs-input', 44, 0, true, 1, ['打开 .env 第 1 行'], 2, 2, true, 2, '', '', '', null, true, -1, false]);
      await pressEnter(page);
      await waitStreamCount(page, 3);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 条匹配');
      const partialEnter = await viewSnapshot(page);
      t.eq('BRW-10 Enter on the restored partial page starts a fresh search from 0 (old partial rows cleared, loading row back, calls 3, aborts stay 2, old stream stays aborted)', [
        partialEnter.state, partialEnter.summary, partialEnter.flatRows, partialEnter.nameRows, partialEnter.wrapHidden, partialEnter.spinner, partialEnter.statusText,
        partialEnter.value, partialEnter.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, (await readSearchProbe(page)).streams[1].aborted,
      ], ['results', '已找到 0 条匹配', 0, 0, false, true, '正在搜索…', '星舟', 'gs-input', 3, 2, true]);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 10 条匹配', 8000);
      await waitRows(page, '.gs-flat-row', 10, 5000);
      await settle(page);
      await switchTab(page, 'name');
      await settle(page);
      const nameFresh = await viewSnapshot(page);
      t.eq('BRW-10 switching to 名称 after the settled content search caches the content page and shows the name empty state with the draft kept (no request, no abort)', [nameFresh.activeTab, nameFresh.state, nameFresh.stateText, nameFresh.value, nameFresh.flatRows, nameFresh.nameRows, nameFresh.summary, nameFresh.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', 'empty', NAME_EMPTY, '星舟', 0, 0, null, 'gs-input', 3, 2]);
      await resetProbeConfig(page);
      await clickSearchTextButton(page);
      await waitStreamCount(page, 4);
      await waitSummary(page, '找到 1 个结果', 6000);
      await waitRows(page, '.gs-name-row', 1, 4000);
      await settle(page);
      await waitWindowStable(page);
      const nameButton = await viewSnapshot(page);
      const nameButtonRows = await rowsSnapshot(page);
      t.eq('BRW-10 the visible 搜索 text button submits the draft in the active 名称 scope (calls 4), returns focus to the input and renders the single name row with no selection', [
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[3].q, (await readSearchProbe(page)).calls[3].scope,
        nameButton.summary, nameButton.activeTab, nameButton.value, nameButton.focus, nameButton.nameRows, nameButton.flatRows, nameButton.wrapHidden,
        rowLabels(nameButtonRows), ...noSelection(nameButton, nameButtonRows, await windowCheck(page)),
      ], [4, '星舟', 'name', '找到 1 个结果', '名称', '星舟', 'gs-input', 1, 0, true, ['打开 星舟-笔记.txt 所在目录'], '', '', '', null, true, -1, false]);
      await switchTab(page, 'content');
      await settle(page);
      await waitWindowStable(page);
      const cachedContent = await viewSnapshot(page);
      const cachedContentRows = await rowsSnapshot(page);
      const cachedContentWindow = await windowCheck(page);
      t.eq('BRW-10 switching back to 内容 restores its own cached page (10 content rows, 找到 10 条匹配) with no request, no abort and no selection', [
        cachedContent.activeTab, cachedContent.state, cachedContent.value, cachedContent.summary, cachedContent.flatRows, cachedContent.nameRows, cachedContent.scrollTop, cachedContent.focus,
        cachedContentWindow.matches, cachedContentWindow.total, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
        ...noSelection(cachedContent, cachedContentRows, cachedContentWindow),
      ], ['内容', 'results', '星舟', '找到 10 条匹配', 10, 0, 0, 'gs-input', true, 10, 4, 2, '', '', '', null, true, -1, false]);
      await switchTab(page, 'name');
      await settle(page);
      await waitWindowStable(page);
      const cachedName = await viewSnapshot(page);
      const cachedNameRows = await rowsSnapshot(page);
      t.eq('BRW-10 switching back to 名称 restores its own cached page (1 name row, 找到 1 个结果), keeping the two tabs isolated with no request or abort', [
        cachedName.activeTab, cachedName.state, cachedName.value, cachedName.summary, cachedName.nameRows, cachedName.flatRows, cachedName.focus,
        rowLabels(cachedNameRows), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
        ...noSelection(cachedName, cachedNameRows, await windowCheck(page)),
      ], ['名称', 'results', '星舟', '找到 1 个结果', 1, 0, 'gs-input', ['打开 星舟-笔记.txt 所在目录'], 4, 2, '', '', '', null, true, -1, false]);

      // ---------- A changed draft makes cached queries mismatch -> target empty page keeps the draft; matching again restores ----------
      await typeSearchQuery(page, 'page');
      await settle(page);
      t.eq('BRW-10 typing a new draft on the restored name page sends no request and keeps its 1 row and summary', [(await viewSnapshot(page)).value, (await viewSnapshot(page)).summary, (await viewSnapshot(page)).nameRows, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['page', '找到 1 个结果', 1, 4, 2]);
      await switchTab(page, 'content');
      await settle(page);
      const mismatchContent = await viewSnapshot(page);
      t.eq('BRW-10 switching to 内容 after the draft changed shows the content empty state with the new draft kept: the cached content query (星舟) does not match page and no request or abort happens', [
        mismatchContent.activeTab, mismatchContent.state, mismatchContent.stateText, mismatchContent.value, mismatchContent.summary,
        mismatchContent.flatRows, mismatchContent.nameRows, mismatchContent.footHidden, mismatchContent.focus,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['内容', 'empty', CONTENT_EMPTY, 'page', null, 0, 0, true, 'gs-input', 4, 2]);
      await switchTab(page, 'name');
      await settle(page);
      const mismatchName = await viewSnapshot(page);
      t.eq('BRW-10 switching back to 名称 with the mismatched draft shows the name empty state (cache query 星舟 != page) and sends no request', [
        mismatchName.activeTab, mismatchName.state, mismatchName.stateText, mismatchName.value, mismatchName.flatRows, mismatchName.nameRows,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['名称', 'empty', NAME_EMPTY, 'page', 0, 0, 4, 2]);
      await typeSearchQuery(page, '星舟');
      await settle(page);
      await switchTab(page, 'content');
      await settle(page);
      await waitWindowStable(page);
      const restoredAgain = await viewSnapshot(page);
      t.eq('BRW-10 clearing the draft back to the cached query and switching to 内容 restores the 10-row content page with no request or abort', [
        restoredAgain.activeTab, restoredAgain.state, restoredAgain.value, restoredAgain.summary, restoredAgain.flatRows,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
        ...noSelection(restoredAgain, await rowsSnapshot(page), await windowCheck(page)),
      ], ['内容', 'results', '星舟', '找到 10 条匹配', 10, 4, 2, '', '', '', null, true, -1, false]);
      await typeSearchQuery(page, '');
      await settle(page);
      const clearedSettled = await viewSnapshot(page);
      t.eq('BRW-10 clearing the input with completed results sends no request, does not abort and keeps all 10 rows, the summary and the active tab', [
        clearedSettled.value, clearedSettled.activeTab, clearedSettled.summary, clearedSettled.flatRows, clearedSettled.focus,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['', '内容', '找到 10 条匹配', 10, 'gs-input', 4, 2]);
      await typeSearchQuery(page, '星舟');
      await settle(page);

      // ---------- A new search deletes the current tab cache; 0-hit content/name streams keep the shell until done ----------
      await typeSearchQuery(page, '不存在zz');
      await setProbeConfig(page, { holdAfterHits: 0 });
      await enterSearch(page);
      await waitStreamCount(page, 5);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 条匹配');
      const zeroShell = await viewSnapshot(page);
      t.eq('BRW-10 a 0-hit content stream shows the streaming shell (已找到 0 条匹配 + loading row), not the no-results copy, until done', [
        zeroShell.state, zeroShell.summary, zeroShell.noResults, zeroShell.flatRows, zeroShell.wrapHidden, zeroShell.spinner,
        zeroShell.statusText, zeroShell.stateText, zeroShell.focus, (await readSearchProbe(page)).calls.length,
      ], ['results', '已找到 0 条匹配', false, 0, false, true, '正在搜索…', null, 'gs-input', 5]);
      await releaseProbeAll(page);
      await resultsStateIs(page, 'no-results', 4000);
      const zeroDone = await viewSnapshot(page);
      t.eq('BRW-10 a 0-hit content stream that receives done shows the content no-results copy, hides the footer and keeps the draft, with no selection', [zeroDone.state, zeroDone.stateText, zeroDone.footHidden, zeroDone.value, zeroDone.activeTab, zeroDone.flatRows, zeroDone.selectedId, zeroDone.selectedLabel, zeroDone.active, zeroDone.ariaActiveDescendant], ['no-results', '没有找到匹配的内容。', true, '不存在zz', '内容', 0, '', '', '', null]);
      await switchTab(page, 'name');
      await settle(page);
      const zeroMismatch = await viewSnapshot(page);
      t.eq('BRW-10 switching to 名称 after content no-results (changed draft) caches the content no-results page and shows the name empty state for the mismatched draft with no request', [zeroMismatch.activeTab, zeroMismatch.state, zeroMismatch.stateText, zeroMismatch.value, zeroMismatch.flatRows, zeroMismatch.nameRows, zeroMismatch.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', 'empty', NAME_EMPTY, '不存在zz', 0, 0, 'gs-input', 5, 2]);
      await switchTab(page, 'content');
      await resultsStateIs(page, 'no-results', 4000);
      await settle(page);
      const restoredNone = await viewSnapshot(page);
      t.eq('BRW-10 switching back to 内容 restores the cached content no-results page (the new search replaced the old 星舟 cache; content copy, footer hidden) with no request', [
        restoredNone.activeTab, restoredNone.state, restoredNone.stateText, restoredNone.value, restoredNone.focus, restoredNone.footHidden,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['内容', 'no-results', '没有找到匹配的内容。', '不存在zz', 'gs-input', true, 5, 2]);
      await switchTab(page, 'name');
      await settle(page);
      const nameEmptyAgain = await viewSnapshot(page);
      t.eq('BRW-10 switching to 名称 with the mismatched draft keeps the name empty state (cached 星舟 name page not shown) and sends no request', [nameEmptyAgain.activeTab, nameEmptyAgain.state, nameEmptyAgain.stateText, nameEmptyAgain.value, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', 'empty', NAME_EMPTY, '不存在zz', 5, 2]);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await enterSearch(page);
      await waitStreamCount(page, 6);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 个结果');
      const zeroNameShell = await viewSnapshot(page);
      t.eq('BRW-10 a 0-hit name stream shows the name streaming shell (已找到 0 个结果 + loading row), not the no-results copy, until done', [zeroNameShell.state, zeroNameShell.summary, zeroNameShell.noResults, zeroNameShell.flatRows, zeroNameShell.wrapHidden, zeroNameShell.spinner, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[5].q, (await readSearchProbe(page)).calls[5].scope], ['results', '已找到 0 个结果', false, 0, false, true, 6, '不存在zz', 'name']);
      await releaseProbeAll(page);
      await resultsStateIs(page, 'no-results', 4000);
      t.eq('BRW-10 a 0-hit name stream that receives done shows the name no-results copy', [(await viewSnapshot(page)).state, (await viewSnapshot(page)).stateText, (await viewSnapshot(page)).footHidden, (await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).value], ['no-results', '没有找到匹配的文件或目录。', true, '名称', '不存在zz']);

      // ---------- Close/reopen keeps BOTH tabs' result pages: the active tab is restored, and switching to the other tab restores its own saved page ----------
      await pressEscape(page);
      await overlayClosed(page);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitDialogSettled(page);
      await resultsStateIs(page, 'no-results', 4000);
      await settle(page);
      t.eq('BRW-10 closing on the name no-results page and reopening restores that settled search (名称, 不存在zz, name copy) with no new request', [(await viewSnapshot(page)).state, (await viewSnapshot(page)).stateText, (await viewSnapshot(page)).value, (await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).focus, (await readSearchProbe(page)).calls.length], ['no-results', '没有找到匹配的文件或目录。', '不存在zz', '名称', 'gs-input', 6]);
      await switchTab(page, 'content');
      await resultsStateIs(page, 'no-results', 4000);
      await settle(page);
      const otherAfterClose = await viewSnapshot(page);
      t.eq('BRW-10 after reopening, switching to 内容 restores its own saved no-results page (不存在zz, content copy, footer hidden) with no request or abort', [otherAfterClose.activeTab, otherAfterClose.state, otherAfterClose.stateText, otherAfterClose.value, otherAfterClose.focus, otherAfterClose.footHidden, otherAfterClose.selectedId, otherAfterClose.active, otherAfterClose.ariaActiveDescendant, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['内容', 'no-results', '没有找到匹配的内容。', '不存在zz', 'gs-input', true, '', '', null, 6, 2]);
      await switchTab(page, 'name');
      await resultsStateIs(page, 'no-results', 4000);
      await settle(page);
      const nameAgain = await viewSnapshot(page);
      t.eq('BRW-10 switching back to 名称 restores its saved no-results page (不存在zz, name copy) with no request or abort', [nameAgain.activeTab, nameAgain.state, nameAgain.stateText, nameAgain.value, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', 'no-results', '没有找到匹配的文件或目录。', '不存在zz', 6, 2]);

      // ---------- A route change keeps both pages: reopening restores the active tab and the other tab is still available ----------
      await page.evaluate(`document.dispatchEvent(new CustomEvent('mirador:route-change', { detail: { url: location.href, pathname: location.pathname, search: '', hash: '' } }))`);
      await overlayClosed(page);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitDialogSettled(page);
      await resultsStateIs(page, 'no-results', 4000);
      await settle(page);
      t.eq('BRW-10 a route change closes the search and reopening restores the active 名称 no-results page (不存在zz) with no new request', [(await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).state, (await viewSnapshot(page)).stateText, (await viewSnapshot(page)).value, (await viewSnapshot(page)).focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', 'no-results', '没有找到匹配的文件或目录。', '不存在zz', 'gs-input', 6, 2]);
      await switchTab(page, 'content');
      await resultsStateIs(page, 'no-results', 4000);
      await settle(page);
      const contentAfterRoute = await viewSnapshot(page);
      t.eq('BRW-10 after the route change and reopen, switching to 内容 still restores its saved no-results page (不存在zz, content copy) with no request', [contentAfterRoute.activeTab, contentAfterRoute.state, contentAfterRoute.stateText, contentAfterRoute.value, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['内容', 'no-results', '没有找到匹配的内容。', '不存在zz', 6, 2]);

      // ---------- A new search replaces only the current tab's page; the other tab's page survives close ----------
      await switchTab(page, 'name');
      await settle(page);
      await resetProbeConfig(page);
      await typeSearchQuery(page, '星舟');
      await pressEnter(page);
      await waitStreamCount(page, 7);
      await waitSummary(page, '找到 1 个结果', 6000);
      await waitRows(page, '.gs-name-row', 1, 4000);
      await settle(page);
      const nameReplaced = await viewSnapshot(page);
      const nameReplacedRows = await rowsSnapshot(page);
      t.eq('BRW-10 a new search on 名称 replaces only the name page (call 7, 1 row, 找到 1 个结果) while the content page is kept for later', [nameReplaced.activeTab, nameReplaced.state, nameReplaced.summary, nameReplaced.value, nameReplaced.nameRows, nameReplaced.flatRows, nameReplaced.focus, rowLabels(nameReplacedRows), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[6].scope, (await readSearchProbe(page)).aborts, ...noSelection(nameReplaced, nameReplacedRows, await windowCheck(page))], ['名称', 'results', '找到 1 个结果', '星舟', 1, 0, 'gs-input', ['打开 星舟-笔记.txt 所在目录'], 7, 'name', 2, '', '', '', null, true, -1, false]);
      await realClick(page, '[data-gs-close]');
      await overlayClosed(page);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitDialogSettled(page);
      await waitSummary(page, '找到 1 个结果');
      await settle(page);
      await waitWindowStable(page);
      const nameAfterClose = await viewSnapshot(page);
      t.eq('BRW-10 closing after the name re-search and reopening restores the active 名称 page (星舟, 1 row) with no request', [nameAfterClose.activeTab, nameAfterClose.summary, nameAfterClose.value, nameAfterClose.nameRows, nameAfterClose.flatRows, nameAfterClose.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', '找到 1 个结果', '星舟', 1, 0, 'gs-input', 7, 2]);
      await typeSearchQuery(page, '不存在zz');
      await settle(page);
      await switchTab(page, 'content');
      await resultsStateIs(page, 'no-results', 4000);
      await settle(page);
      const contentKept = await viewSnapshot(page);
      t.eq('BRW-10 switching to 内容 with the draft 不存在zz restores the content page saved before the name re-search and close (不存在zz no-results) with no request or abort', [contentKept.activeTab, contentKept.state, contentKept.stateText, contentKept.value, contentKept.flatRows, contentKept.nameRows, contentKept.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['内容', 'no-results', '没有找到匹配的内容。', '不存在zz', 0, 0, 'gs-input', 7, 2]);

      // ---------- Empty-query retry clears only the current tab's page; closing that empty tab falls back to the other saved page ----------
      await typeSearchQuery(page, '星舟');
      await settle(page);
      await switchTab(page, 'name');
      await waitSummary(page, '找到 1 个结果', 6000);
      await settle(page);
      await setProbeConfig(page, { reject: true });
      await typeSearchQuery(page, 'failzz');
      await pressEnter(page);
      await resultsStateIs(page, 'failure', 4000);
      const failedName = await viewSnapshot(page);
      t.eq('BRW-10 a rejected search on 名称 shows the whole-block failure state and replaces only the name page (the content page is still saved)', [failedName.state, failedName.stateText, failedName.bodyRetry, failedName.value, failedName.activeTab, failedName.footHidden, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[7].q, (await readSearchProbe(page)).calls[7].scope, (await readSearchProbe(page)).aborts], ['failure', '搜索失败，请重试。', true, 'failzz', '名称', true, 8, 'failzz', 'name', 2]);
      await resetProbeConfig(page);
      await typeSearchQuery(page, '');
      await realClick(page, '[data-gs-retry]');
      await settle(page);
      const retryEmpty = await viewSnapshot(page);
      t.eq('BRW-10 重试 with an empty draft clears only the name page (name empty state, no request) and leaves the saved content page untouched', [retryEmpty.state, retryEmpty.stateText, retryEmpty.value, retryEmpty.activeTab, retryEmpty.failureBlock, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['empty', NAME_EMPTY, '', '名称', false, 8, 2]);
      await clickBackdrop(page);
      await overlayClosed(page);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitDialogSettled(page);
      await resultsStateIs(page, 'no-results', 4000);
      await settle(page);
      const fallbackContent = await viewSnapshot(page);
      t.eq('BRW-10 closing on the empty name tab falls back to the other saved tab: reopening restores the content no-results page (不存在zz), which the empty retry did not clear', [fallbackContent.activeTab, fallbackContent.state, fallbackContent.stateText, fallbackContent.value, fallbackContent.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['内容', 'no-results', '没有找到匹配的内容。', '不存在zz', 'gs-input', 8, 2]);
      await switchTab(page, 'name');
      await settle(page);
      const clearedName = await viewSnapshot(page);
      t.eq('BRW-10 the empty-query retry cleared the name page: switching to 名称 shows the name empty state with the draft kept (no cached name page, no request)', [clearedName.activeTab, clearedName.state, clearedName.stateText, clearedName.value, clearedName.flatRows, clearedName.nameRows, clearedName.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', 'empty', NAME_EMPTY, '不存在zz', 0, 0, 'gs-input', 8, 2]);
      await pressEscape(page);
      await overlayClosed(page);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitDialogSettled(page);
      await resultsStateIs(page, 'no-results', 4000);
      await settle(page);
      t.eq('BRW-10 closing on the still-empty name tab again falls back to the saved content page (不存在zz) with no request', [(await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).state, (await viewSnapshot(page)).value, (await readSearchProbe(page)).calls.length], ['内容', 'no-results', '不存在zz', 8]);

      // ---------- A full page load clears the in-memory saved pages; a 0-hit in-flight page is not cached and closing with nothing saved opens the default name empty state ----------
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 8000);
      await installSearchProbe(page);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitDialogSettled(page);
      await settle(page);
      const afterReload = await viewSnapshot(page);
      t.eq('BRW-10 a full page load clears the saved pages: opening search after reload shows the default name empty state, writes no storage and sends no request', [afterReload.state, afterReload.stateText, afterReload.activeTab, afterReload.value, afterReload.flatRows, afterReload.nameRows, afterReload.focus, (await readSearchProbe(page)).calls.length, await page.evaluate(`Object.keys(localStorage).sort().join(',')`), await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], ['empty', NAME_EMPTY, '名称', '', 0, 0, 'gs-input', 0, '', null]);
      await switchTab(page, 'content');
      await typeSearchQuery(page, '不存在zz');
      await settle(page);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await enterSearch(page);
      await waitStreamCount(page, 1);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 条匹配');
      await switchTab(page, 'name');
      await settle(page);
      const zeroSwitch = await viewSnapshot(page);
      t.eq('BRW-10 switching to 名称 during a 0-hit content stream aborts it (aborts 1) and caches nothing: the name page is empty with the draft kept (no request)', [zeroSwitch.activeTab, zeroSwitch.state, zeroSwitch.stateText, zeroSwitch.value, zeroSwitch.flatRows, zeroSwitch.nameRows, zeroSwitch.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, (await readSearchProbe(page)).streams[0].aborted], ['名称', 'empty', NAME_EMPTY, '不存在zz', 0, 0, 'gs-input', 1, 1, true]);
      await releaseProbeAll(page);
      await settle(page);
      await switchTab(page, 'content');
      await settle(page);
      const zeroBack = await viewSnapshot(page);
      t.eq('BRW-10 switching back to 内容 after the 0-hit abort shows the content empty state (the 0-hit in-flight page was not cached, draft kept)', [zeroBack.activeTab, zeroBack.state, zeroBack.stateText, zeroBack.value, zeroBack.flatRows, zeroBack.nameRows, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['内容', 'empty', CONTENT_EMPTY, '不存在zz', 0, 0, 1, 1]);
      await pressEscape(page);
      await overlayClosed(page);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitDialogSettled(page);
      await settle(page);
      const zeroClose = await viewSnapshot(page);
      t.eq('BRW-10 with no saved page (0-hit in-flight discarded, nothing settled in this session), closing and reopening shows the default name empty state', [zeroClose.state, zeroClose.stateText, zeroClose.activeTab, zeroClose.value, zeroClose.flatRows, zeroClose.nameRows, zeroClose.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['empty', NAME_EMPTY, '名称', '', 0, 0, 'gs-input', 1, 1]);
    });
  });
}
