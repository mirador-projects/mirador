// BRW-10 explicit-submit lifecycle + per-tab result pages in real Chrome.
//
// Typing/clearing never request, abort or clear; only Enter or the visible 搜索
// text button (.gs-submit-text) starts a search, always with the current shared
// input and the active tab. Tabs are independent result pages: switching
// snapshots the current page (including an interrupted stream with 0 or more
// received hits), aborts the live request, then restores the target tab's own
// last page regardless of what the input currently contains; the input is
// never read or rewritten by a tab switch. A tab without a page shows its own
// empty state with the input unchanged. A 0-hit interrupted page restores as
// the results frame (已找到 0 …，无 loading/无重试，footer 可见), not as
// no-results. Both tabs' pages survive close/click-jump/route changes in
// memory only (a full page load clears them); reopening restores the last
// active tab (never falls back to the other tab), and the input starts from
// the restored page's query (empty when that tab has no page). Empty-query
// retry clears only the current tab's page. The fetch probe controls real
// response timing only.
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
const waitCalls = (page, count, timeout = 5000) => page.waitFor(`(window.__searchProbe?.calls.length || 0) === ${count}`, timeout);
const waitLatestHeld = (page, hits, timeout = 5000) => page.waitFor(`(() => { const list = window.__searchProbe?.streams || []; const s = list[list.length - 1]; return Boolean(s) && s.held === true && s.holdAt === ${hits} && s.hitsDelivered === ${hits}; })()`, timeout);
const waitAbortsAtLeast = (page, count, timeout = 2000) => page.waitFor(`(window.__searchProbe?.aborts || 0) >= ${count}`, timeout);
const waitRows = (page, selector, count, timeout = 5000) => page.waitFor(`document.querySelectorAll(${JSON.stringify(selector)}).length === ${count}`, timeout);
const rowLabels = (rows) => rows.map((row) => row.label);
const noSelection = (view, rows, win) => [view.selectedId, view.selectedLabel, view.active, view.ariaActiveDescendant, rows.every((row) => row.selected === 'false'), win.selectedIndex, win.hasSelectedRow];
const inputValue = (page) => page.evaluate(`document.getElementById('gs-input')?.value ?? ''`);

async function openSearch(page, server, path = '/docs/guide.md') {
  await page.goto(`${server.url}${path}`);
  await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 8000);
  await installSearchProbe(page);
  await realClick(page, '#gs-trigger');
  await overlayOpen(page);
  const focused = await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
  await waitDialogSettled(page);
  return focused;
}

async function reopenSearch(page) {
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

async function enterSearch(page) {
  await page.evaluate(`document.getElementById('gs-input')?.focus()`);
  await pressEnter(page);
}

async function clickBackdrop(page) {
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 4, y: 4, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 4, y: 4, button: 'left', buttons: 0, clickCount: 1 });
}

// ---------------------------------------------------------------------------
// Drafts never search; explicit Enter/搜索 starts the stream; editing/clearing
// never affects an in-flight stream; Esc/close keeps the received page and
// reopening restores it with the saved query (not the draft); switching during
// a held stream aborts it and caches the received partial; switching back
// restores it with no loading/auto-resume; Enter restarts from 0.
// ---------------------------------------------------------------------------
async function draftAndStreamBasics(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await openSearch(page, server);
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
    await reopenSearch(page);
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
    await enterSearch(page);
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

    // Switching during a held stream aborts and caches the received partial page; switching back restores 已找到 N without loading/auto-resume.
    await switchTab(page, 'name');
    await settle(page);
    const switchedHeld = await viewSnapshot(page);
    const switchedHeldProbe = await readSearchProbe(page);
    t.eq('BRW-10 switching to 名称 during a held stream aborts the stream (aborts 2), caches the received 1-row content page as an interrupted page and shows the name empty state with the input unchanged (no request)', [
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
    await enterSearch(page);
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
    t.eq('BRW-10 switching to 名称 after the settled content search shows the name empty state with the input unchanged (no request, no abort)', [nameFresh.activeTab, nameFresh.state, nameFresh.stateText, nameFresh.value, nameFresh.flatRows, nameFresh.nameRows, nameFresh.summary, nameFresh.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', 'empty', NAME_EMPTY, '星舟', 0, 0, null, 'gs-input', 3, 2]);
    await resetProbeConfig(page);
    await clickSearchTextButton(page);
    await waitStreamCount(page, 4);
    await waitSummary(page, '找到 1 个结果', 6000);
    await waitRows(page, '.gs-name-row', 1, 4000);
    await settle(page);
    await waitWindowStable(page);
    const nameButton = await viewSnapshot(page);
    const nameButtonRows = await rowsSnapshot(page);
    t.eq('BRW-10 the visible 搜索 text button submits the shared input in the active 名称 scope (calls 4), returns focus to the input and renders the single name row with no selection', [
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
    t.eq('BRW-10 switching back to 内容 restores its own cached page (10 content rows, 找到 10 条匹配) with the input unchanged, no request/abort and no selection', [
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
  });
}

// ---------------------------------------------------------------------------
// Shared input + per-tab pages: switching never reads or rewrites the input and
// restores each tab's own last page regardless of the input word; a cached page
// with a different query is shown as-is; Enter replaces only the active tab's
// page using the current shared input; a 0-hit interrupted page is cached and
// restored as the results frame (not no-results) without auto-resume.
// ---------------------------------------------------------------------------
async function sharedInputAndPerTabPages(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await openSearch(page, server);
    await typeSearchQuery(page, '星舟');
    await settle(page);
    await enterSearch(page);
    await waitSummary(page, '找到 1 个结果', 6000);
    await waitRows(page, '.gs-name-row', 1, 4000);
    await settle(page);
    await waitWindowStable(page);
    const nameInitial = await viewSnapshot(page);
    const nameInitialRows = await rowsSnapshot(page);
    t.eq('BRW-10 name search 星舟 renders its own page (1 row, 找到 1 个结果) with no selection', [
      nameInitial.activeTab, nameInitial.state, nameInitial.summary, nameInitial.value, nameInitial.nameRows, nameInitial.flatRows,
      rowLabels(nameInitialRows), (await readSearchProbe(page)).calls.length,
      ...noSelection(nameInitial, nameInitialRows, await windowCheck(page)),
    ], ['名称', 'results', '找到 1 个结果', '星舟', 1, 0, ['打开 星舟-笔记.txt 所在目录'], 1, '', '', '', null, true, -1, false]);

    // Switching to an unsearched tab keeps the shared input exactly and shows that tab's empty state.
    const beforeEmptySwitch = await inputValue(page);
    await switchTab(page, 'content');
    await settle(page);
    const afterEmptySwitch = await inputValue(page);
    const contentInitial = await viewSnapshot(page);
    t.eq('BRW-10 switching from the 名称 result to 内容 keeps the shared input unchanged (星舟) and shows the content empty state (no request/abort)', [
      beforeEmptySwitch, afterEmptySwitch, contentInitial.activeTab, contentInitial.state, contentInitial.stateText, contentInitial.value,
      contentInitial.summary, contentInitial.nameRows, contentInitial.flatRows, contentInitial.focus,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
    ], ['星舟', '星舟', '内容', 'empty', CONTENT_EMPTY, '星舟', null, 0, 0, 'gs-input', 1, 0]);

    // Content searches another word (page -> 0 hits -> no-results).
    await typeSearchQuery(page, 'page');
    await settle(page);
    t.eq('BRW-10 typing page in the content empty page sends no request and keeps the draft', [(await viewSnapshot(page)).state, (await viewSnapshot(page)).value, (await readSearchProbe(page)).calls.length], ['empty', 'page', 1]);
    await enterSearch(page);
    await resultsStateIs(page, 'no-results', 4000);
    await settle(page);
    const contentNone = await viewSnapshot(page);
    t.eq('BRW-10 content searching page yields the 0-hit no-results page (content copy, footer hidden, no request beyond calls 2)', [
      contentNone.activeTab, contentNone.state, contentNone.stateText, contentNone.value, contentNone.footHidden, contentNone.inputAriaExpanded,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[1].q, (await readSearchProbe(page)).calls[1].scope,
    ], ['内容', 'no-results', '没有找到匹配的内容。', 'page', true, 'false', 2, 'page', 'content']);

    // Switching back to 名称 shows its old 星舟 result even though the input now reads page; the input stays page.
    const beforeNameBack = await inputValue(page);
    await switchTab(page, 'name');
    await settle(page);
    await waitWindowStable(page);
    const afterNameBack = await inputValue(page);
    const nameBack = await viewSnapshot(page);
    const nameBackRows = await rowsSnapshot(page);
    const nameBackWindow = await windowCheck(page);
    t.eq('BRW-10 switching back to 名称 restores its old 星舟 page (1 row, 找到 1 个结果) while the input still reads page and is unchanged, with no request/abort', [
      beforeNameBack, afterNameBack, nameBack.activeTab, nameBack.state, nameBack.summary, nameBack.value, nameBack.stateText,
      nameBack.nameRows, nameBack.flatRows, nameBack.focus, rowLabels(nameBackRows),
      nameBackWindow.matches, nameBackWindow.total, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ...noSelection(nameBack, nameBackRows, nameBackWindow),
    ], ['page', 'page', '名称', 'results', '找到 1 个结果', 'page', null, 1, 0, 'gs-input', ['打开 星舟-笔记.txt 所在目录'], true, 1, 2, 0, '', '', '', null, true, -1, false]);

    // Switching back to 内容 still restores its own page for page (no-results), not the name result.
    await switchTab(page, 'content');
    await settle(page);
    const contentStillNone = await viewSnapshot(page);
    t.eq('BRW-10 switching back to 内容 restores its own page for page (no-results copy) with the input unchanged and no request/abort', [
      contentStillNone.activeTab, contentStillNone.state, contentStillNone.summary, contentStillNone.stateText, contentStillNone.value,
      contentStillNone.flatRows, contentStillNone.nameRows, contentStillNone.footHidden,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
    ], ['内容', 'no-results', null, '没有找到匹配的内容。', 'page', 0, 0, true, 2, 0]);

    // Enter in 名称 replaces only the name page with the current shared input (page -> page.html); the content page stays.
    await switchTab(page, 'name');
    await settle(page);
    await waitWindowStable(page);
    await enterSearch(page);
    await waitCalls(page, 3);
    await waitSummary(page, '找到 1 个结果', 6000);
    await waitRows(page, '.gs-name-row', 1, 4000);
    await settle(page);
    await waitWindowStable(page);
    const nameReplaced = await viewSnapshot(page);
    const nameReplacedRows = await rowsSnapshot(page);
    t.eq('BRW-10 Enter in 名称 replaces only the name page with the current shared input page (page.html) and leaves the content no-results page untouched', [
      nameReplaced.activeTab, nameReplaced.state, nameReplaced.summary, nameReplaced.stateText, nameReplaced.value,
      nameReplaced.nameRows, nameReplaced.flatRows, nameReplaced.focus, rowLabels(nameReplacedRows),
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[2].q, (await readSearchProbe(page)).calls[2].scope,
      ...noSelection(nameReplaced, nameReplacedRows, await windowCheck(page)),
    ], ['名称', 'results', '找到 1 个结果', null, 'page', 1, 0, 'gs-input', ['打开 page.html 所在目录'], 3, 'page', 'name', '', '', '', null, true, -1, false]);
    await typeSearchQuery(page, '');
    await settle(page);
    const clearedSettled = await viewSnapshot(page);
    t.eq('BRW-10 clearing the input on a settled name page sends no request, does not clear the page and keeps the summary', [clearedSettled.value, clearedSettled.activeTab, clearedSettled.state, clearedSettled.summary, clearedSettled.nameRows, clearedSettled.flatRows, clearedSettled.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['', '名称', 'results', '找到 1 个结果', 1, 0, 'gs-input', 3, 0]);
    await typeSearchQuery(page, 'page');
    await settle(page);
    await switchTab(page, 'content');
    await settle(page);
    const contentAfterNameEnter = await viewSnapshot(page);
    t.eq('BRW-10 switching to 内容 after the name Enter still shows its own no-results page for page, not the name page.html result, input unchanged', [
      contentAfterNameEnter.activeTab, contentAfterNameEnter.state, contentAfterNameEnter.summary, contentAfterNameEnter.stateText, contentAfterNameEnter.value,
      contentAfterNameEnter.nameRows, contentAfterNameEnter.flatRows, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
    ], ['内容', 'no-results', null, '没有找到匹配的内容。', 'page', 0, 0, 3, 0]);

    // 0-hit in-flight content stream: switching away aborts it and caches the interrupted 0-hit page; switching back restores the results frame (not no-results, not empty).
    await setProbeConfig(page, { holdAfterHits: 0 });
    await typeSearchQuery(page, '不存在zz');
    await enterSearch(page);
    await waitStreamCount(page, 4);
    await waitLatestHeld(page, 0);
    await waitSummary(page, '已找到 0 条匹配');
    await waitWindowStable(page);
    const zeroHeldShell = await viewSnapshot(page);
    t.eq('BRW-10 a held 0-hit content stream shows the streaming shell (已找到 0 条匹配 + loading row, empty list, foot visible)', [
      zeroHeldShell.state, zeroHeldShell.summary, zeroHeldShell.value, zeroHeldShell.activeTab, zeroHeldShell.flatRows, zeroHeldShell.optionCount,
      zeroHeldShell.wrapHidden, zeroHeldShell.spinner, zeroHeldShell.statusText, zeroHeldShell.busy, zeroHeldShell.footHidden,
    ], ['results', '已找到 0 条匹配', '不存在zz', '内容', 0, 0, false, true, '正在搜索…', 'true', false]);
    const beforeZeroSwitch = await inputValue(page);
    await switchTab(page, 'name');
    await settle(page);
    await waitWindowStable(page);
    const afterZeroSwitch = await inputValue(page);
    const zeroSwitched = await viewSnapshot(page);
    const zeroSwitchedProbe = await readSearchProbe(page);
    t.eq('BRW-10 switching to 名称 during a held 0-hit content stream aborts it (aborts 1), caches the interrupted 0-hit page and restores the name page (page.html) with the input unchanged', [
      beforeZeroSwitch, afterZeroSwitch, zeroSwitched.activeTab, zeroSwitched.state, zeroSwitched.summary, zeroSwitched.value, zeroSwitched.nameRows, zeroSwitched.flatRows,
      rowLabels(await rowsSnapshot(page)), zeroSwitchedProbe.calls.length, zeroSwitchedProbe.aborts, zeroSwitchedProbe.streams[3].aborted, zeroSwitchedProbe.streams[3].held,
      zeroSwitchedProbe.streams[3].hitsDelivered,
    ], ['不存在zz', '不存在zz', '名称', 'results', '找到 1 个结果', '不存在zz', 1, 0, ['打开 page.html 所在目录'], 4, 1, true, false, 0]);
    await releaseProbeAll(page);
    await settle(page);
    await switchTab(page, 'content');
    await settle(page);
    await waitWindowStable(page);
    const zeroRestored = await viewSnapshot(page);
    const zeroRestoredRows = await rowsSnapshot(page);
    const zeroRestoredWindow = await windowCheck(page);
    const zeroRestoredProbe = await readSearchProbe(page);
    t.eq('BRW-10 switching back restores the cached 0-hit interrupted content page as an interrupted results frame (已找到 0 条匹配, no loading/retry, empty list, foot visible) with no auto-resume', [
      zeroRestored.activeTab, zeroRestored.state, zeroRestored.summary, zeroRestored.value, zeroRestored.stateText,
      zeroRestored.noResults, zeroRestored.failureBlock, zeroRestored.stateCount, zeroRestored.flatRows, zeroRestored.nameRows, zeroRestored.optionCount,
      zeroRestored.listHeight, zeroRestored.listInlineHeight, zeroRestored.wrapHidden, zeroRestored.spinner, zeroRestored.statusText,
      zeroRestored.retryHidden, zeroRestored.bodyRetry, zeroRestored.visibleButtons, zeroRestored.footHidden, zeroRestored.footText,
      zeroRestored.busy, zeroRestored.inputAriaExpanded, zeroRestored.focus,
      zeroRestoredRows.length, zeroRestoredWindow.matches, zeroRestoredWindow.total,
      zeroRestoredProbe.calls.length, zeroRestoredProbe.aborts, zeroRestoredProbe.streams[3].aborted,
      ...noSelection(zeroRestored, zeroRestoredRows, zeroRestoredWindow),
    ], ['内容', 'results', '已找到 0 条匹配', '不存在zz', null, false, false, 0, 0, 0, 0, 0, '0px', true, false, '', true, false, [], false, FOOT, '', 'true', 'gs-input', 0, true, 0, 4, 1, true, '', '', '', null, true, -1, false]);
    await releaseProbeAll(page);
    await settle(page);
    t.eq('BRW-10 the restored 0-hit interrupted page is not auto-resumed: calls/aborts stay and the summary stays 已找到 0 条匹配', [(await viewSnapshot(page)).summary, (await viewSnapshot(page)).flatRows, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['已找到 0 条匹配', 0, 4, 1]);

    // Enter on the restored 0-hit interrupted page starts a fresh search; its 0-hit done page becomes no-results.
    await resetProbeConfig(page);
    await enterSearch(page);
    await waitCalls(page, 5);
    await resultsStateIs(page, 'no-results', 4000);
    await settle(page);
    const zeroDone = await viewSnapshot(page);
    t.eq('BRW-10 a 0-hit content stream that receives done shows the content no-results copy (not the interrupted 已找到 0 frame), hides the footer and keeps the draft', [
      zeroDone.state, zeroDone.stateText, zeroDone.summary, zeroDone.footHidden, zeroDone.value, zeroDone.activeTab, zeroDone.flatRows,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[4].q, (await readSearchProbe(page)).calls[4].scope,
    ], ['no-results', '没有找到匹配的内容。', null, true, '不存在zz', '内容', 0, 5, '不存在zz', 'content']);

    // 0-hit in-flight name stream: switching away caches it as interrupted; switching back restores the name results frame (已找到 0 个结果).
    await switchTab(page, 'name');
    await settle(page);
    await waitWindowStable(page);
    const nameBeforeZero = await viewSnapshot(page);
    t.eq('BRW-10 the name page (page.html) is restored for the shared draft 不存在zz: input unchanged, old name result shown', [
      nameBeforeZero.activeTab, nameBeforeZero.state, nameBeforeZero.summary, nameBeforeZero.value, nameBeforeZero.nameRows, nameBeforeZero.focus,
    ], ['名称', 'results', '找到 1 个结果', '不存在zz', 1, 'gs-input']);
    await setProbeConfig(page, { holdAfterHits: 0 });
    await enterSearch(page);
    await waitStreamCount(page, 6);
    await waitLatestHeld(page, 0);
    await waitSummary(page, '已找到 0 个结果');
    await switchTab(page, 'content');
    await settle(page);
    const afterZeroNameSwitch = await viewSnapshot(page);
    const afterZeroNameProbe = await readSearchProbe(page);
    t.eq('BRW-10 switching to 内容 during a held 0-hit name stream aborts it (aborts 2), caches the interrupted 0-hit name page and restores the content no-results page with the input unchanged', [
      afterZeroNameSwitch.activeTab, afterZeroNameSwitch.state, afterZeroNameSwitch.stateText, afterZeroNameSwitch.value, afterZeroNameSwitch.flatRows, afterZeroNameSwitch.nameRows,
      afterZeroNameProbe.calls.length, afterZeroNameProbe.aborts, afterZeroNameProbe.streams[5].aborted, afterZeroNameProbe.streams[5].held, afterZeroNameProbe.streams[5].hitsDelivered,
    ], ['内容', 'no-results', '没有找到匹配的内容。', '不存在zz', 0, 0, 6, 2, true, false, 0]);
    await releaseProbeAll(page);
    await settle(page);
    await switchTab(page, 'name');
    await settle(page);
    await waitWindowStable(page);
    const zeroNameRestored = await viewSnapshot(page);
    const zeroNameRestoredRows = await rowsSnapshot(page);
    const zeroNameRestoredWindow = await windowCheck(page);
    t.eq('BRW-10 switching back restores the cached 0-hit interrupted name page as a results frame (已找到 0 个结果, no loading/retry, empty list, foot visible) with no auto-resume', [
      zeroNameRestored.activeTab, zeroNameRestored.state, zeroNameRestored.summary, zeroNameRestored.value, zeroNameRestored.stateText,
      zeroNameRestored.noResults, zeroNameRestored.failureBlock, zeroNameRestored.flatRows, zeroNameRestored.nameRows, zeroNameRestored.optionCount,
      zeroNameRestored.listHeight, zeroNameRestored.listInlineHeight, zeroNameRestored.wrapHidden, zeroNameRestored.spinner, zeroNameRestored.retryHidden,
      zeroNameRestored.footHidden, zeroNameRestored.footText, zeroNameRestored.busy, zeroNameRestored.inputAriaExpanded, zeroNameRestored.focus,
      zeroNameRestoredRows.length, zeroNameRestoredWindow.matches, zeroNameRestoredWindow.total,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, (await readSearchProbe(page)).streams[5].aborted,
      ...noSelection(zeroNameRestored, zeroNameRestoredRows, zeroNameRestoredWindow),
    ], ['名称', 'results', '已找到 0 个结果', '不存在zz', null, false, false, 0, 0, 0, 0, '0px', true, false, true, false, FOOT, '', 'true', 'gs-input', 0, true, 0, 6, 2, true, '', '', '', null, true, -1, false]);
    await releaseProbeAll(page);
    await settle(page);
    t.eq('BRW-10 the restored 0-hit interrupted name page does not auto-resume', [(await viewSnapshot(page)).summary, (await viewSnapshot(page)).nameRows, (await readSearchProbe(page)).calls.length], ['已找到 0 个结果', 0, 6]);
  });
}

// ---------------------------------------------------------------------------
// Close/reopen: restore the last active tab and both pages; input starts from
// the restored page's query; an active tab without a page never falls back to
// the other tab; empty-query retry clears only the current tab; a full reload
// clears the in-memory pages; a 0-hit interrupted page survives close/reopen.
// ---------------------------------------------------------------------------
async function reopenLastTabAndNoFallback(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await openSearch(page, server);
    await typeSearchQuery(page, '星舟');
    await settle(page);
    await enterSearch(page);
    await waitSummary(page, '找到 1 个结果', 6000);
    await waitRows(page, '.gs-name-row', 1, 4000);
    await switchTab(page, 'content');
    await enterSearch(page);
    await waitSummary(page, '找到 10 条匹配', 8000);
    await waitRows(page, '.gs-flat-row', 10, 4000);
    await settle(page);
    await pressEscape(page);
    await overlayClosed(page);
    await reopenSearch(page);
    await waitSummary(page, '找到 10 条匹配');
    await settle(page);
    await waitWindowStable(page);
    const afterReopenContent = await viewSnapshot(page);
    const afterReopenContentRows = await rowsSnapshot(page);
    const afterReopenContentWindow = await windowCheck(page);
    t.eq('BRW-10 closing on the 内容 page and reopening restores the last active 内容 page (10 rows, 找到 10 条匹配, input 星舟) with both pages kept and no new request', [
      afterReopenContent.activeTab, afterReopenContent.state, afterReopenContent.summary, afterReopenContent.value, afterReopenContent.flatRows, afterReopenContent.nameRows,
      afterReopenContent.focus, afterReopenContentWindow.matches, afterReopenContentWindow.total,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ...noSelection(afterReopenContent, afterReopenContentRows, afterReopenContentWindow),
    ], ['内容', 'results', '找到 10 条匹配', '星舟', 10, 0, 'gs-input', true, 10, 2, 0, '', '', '', null, true, -1, false]);
    await switchTab(page, 'name');
    await settle(page);
    await waitWindowStable(page);
    const afterReopenName = await viewSnapshot(page);
    const afterReopenNameRows = await rowsSnapshot(page);
    t.eq('BRW-10 after reopening on 内容, switching to 名称 restores its own saved 星舟 page (1 name row) with input unchanged and no request/abort', [
      afterReopenName.activeTab, afterReopenName.state, afterReopenName.summary, afterReopenName.value, afterReopenName.nameRows, afterReopenName.flatRows,
      rowLabels(afterReopenNameRows), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ...noSelection(afterReopenName, afterReopenNameRows, await windowCheck(page)),
    ], ['名称', 'results', '找到 1 个结果', '星舟', 1, 0, ['打开 星舟-笔记.txt 所在目录'], 2, 0, '', '', '', null, true, -1, false]);

    // A changed draft is not part of any page: switching restores the cached pages and reopening starts the input from the restored page's query.
    await typeSearchQuery(page, 'page');
    await settle(page);
    const beforeDraftSwitch = await inputValue(page);
    await switchTab(page, 'content');
    await settle(page);
    const afterDraftSwitch = await inputValue(page);
    const draftContent = await viewSnapshot(page);
    t.eq('BRW-10 typing a draft on the name page sends no request; switching to 内容 restores its 10-row 星舟 page with the input unchanged (page) and no query-gate empty state', [
      beforeDraftSwitch, afterDraftSwitch, draftContent.activeTab, draftContent.state, draftContent.summary, draftContent.value, draftContent.flatRows, draftContent.nameRows,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
    ], ['page', 'page', '内容', 'results', '找到 10 条匹配', 'page', 10, 0, 2, 0]);
    await switchTab(page, 'name');
    await settle(page);
    await waitWindowStable(page);
    const draftName = await viewSnapshot(page);
    t.eq('BRW-10 switching back to 名称 with the draft page restores the saved 星舟 name page (1 row) and keeps the input unchanged', [draftName.activeTab, draftName.state, draftName.summary, draftName.value, draftName.nameRows, (await readSearchProbe(page)).calls.length], ['名称', 'results', '找到 1 个结果', 'page', 1, 2]);
    await pressEscape(page);
    await overlayClosed(page);
    await reopenSearch(page);
    await waitSummary(page, '找到 1 个结果');
    await settle(page);
    await waitWindowStable(page);
    const reopenAfterDraft = await viewSnapshot(page);
    t.eq('BRW-10 closing on the name page after an unsubmitted draft and reopening restores the saved 星舟 page with the input reset to its query 星舟 (not the draft page)', [
      reopenAfterDraft.activeTab, reopenAfterDraft.state, reopenAfterDraft.summary, reopenAfterDraft.value, reopenAfterDraft.nameRows, reopenAfterDraft.focus,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
    ], ['名称', 'results', '找到 1 个结果', '星舟', 1, 'gs-input', 2, 0]);
  });

  // Active tab has no page: reopening stays on that tab's empty state and never falls back to the other tab's page.
  await ctx.withPage(async (page) => {
    await openSearch(page, server);
    await switchTab(page, 'content');
    await typeSearchQuery(page, '不存在zz');
    await enterSearch(page);
    await resultsStateIs(page, 'no-results', 4000);
    await settle(page);
    await switchTab(page, 'name');
    await settle(page);
    const nameEmptyWithDraft = await viewSnapshot(page);
    t.eq('BRW-10 switching to 名称 with no name page shows the name empty state and keeps the input unchanged', [nameEmptyWithDraft.activeTab, nameEmptyWithDraft.state, nameEmptyWithDraft.stateText, nameEmptyWithDraft.value, nameEmptyWithDraft.flatRows, nameEmptyWithDraft.nameRows], ['名称', 'empty', NAME_EMPTY, '不存在zz', 0, 0]);
    await pressEscape(page);
    await overlayClosed(page);
    await reopenSearch(page);
    await settle(page);
    const reopenedOnEmptyTab = await viewSnapshot(page);
    t.eq('BRW-10 closing on the empty 名称 tab and reopening restores 名称 empty (not the saved 内容 no-results page) and initializes the input to empty', [
      reopenedOnEmptyTab.activeTab, reopenedOnEmptyTab.state, reopenedOnEmptyTab.stateText, reopenedOnEmptyTab.value, reopenedOnEmptyTab.flatRows, reopenedOnEmptyTab.nameRows, reopenedOnEmptyTab.focus,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
    ], ['名称', 'empty', NAME_EMPTY, '', 0, 0, 'gs-input', 1, 0]);
    await switchTab(page, 'content');
    await resultsStateIs(page, 'no-results', 4000);
    await settle(page);
    const contentStillSaved = await viewSnapshot(page);
    t.eq('BRW-10 after reopening on the empty 名称 tab, switching to 内容 still restores its saved no-results page (不存在zz) while the input stays empty', [
      contentStillSaved.activeTab, contentStillSaved.state, contentStillSaved.stateText, contentStillSaved.value, contentStillSaved.footHidden, contentStillSaved.focus,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
    ], ['内容', 'no-results', '没有找到匹配的内容。', '', true, 'gs-input', 1, 0]);
    await switchTab(page, 'name');
    await settle(page);
    const nameEmptyAgain = await viewSnapshot(page);
    t.eq('BRW-10 switching back to 名称 keeps the name empty state and the empty input', [nameEmptyAgain.activeTab, nameEmptyAgain.state, nameEmptyAgain.stateText, nameEmptyAgain.value, (await readSearchProbe(page)).calls.length], ['名称', 'empty', NAME_EMPTY, '', 1]);
    await pressEscape(page);
    await overlayClosed(page);
    await reopenSearch(page);
    await settle(page);
    const reopenedAgain = await viewSnapshot(page);
    t.eq('BRW-10 closing on the empty 名称 tab again still reopens on 名称 empty (no fallback to 内容) with no request', [reopenedAgain.activeTab, reopenedAgain.state, reopenedAgain.stateText, reopenedAgain.value, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', 'empty', NAME_EMPTY, '', 1, 0]);
  });

  // Empty-query retry clears only the current tab's page; the other tab's page survives and reopening stays on the last tab.
  await ctx.withPage(async (page) => {
    await openSearch(page, server);
    await typeSearchQuery(page, '星舟');
    await settle(page);
    await enterSearch(page);
    await waitSummary(page, '找到 1 个结果', 6000);
    await waitRows(page, '.gs-name-row', 1, 4000);
    await switchTab(page, 'content');
    await setProbeConfig(page, { reject: true });
    await typeSearchQuery(page, 'failzz');
    await enterSearch(page);
    await resultsStateIs(page, 'failure', 4000);
    await settle(page);
    const failedContent = await viewSnapshot(page);
    t.eq('BRW-10 a rejected search on 内容 shows the whole-block failure state and replaces only the content page (the saved name page is kept)', [failedContent.state, failedContent.stateText, failedContent.bodyRetry, failedContent.value, failedContent.activeTab, failedContent.footHidden, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[1].q, (await readSearchProbe(page)).calls[1].scope, (await readSearchProbe(page)).aborts], ['failure', '搜索失败，请重试。', true, 'failzz', '内容', true, 2, 'failzz', 'content', 0]);
    await resetProbeConfig(page);
    await typeSearchQuery(page, '');
    await realClick(page, '[data-gs-retry]');
    await settle(page);
    const emptyRetry = await viewSnapshot(page);
    t.eq('BRW-10 重试 with an empty draft clears only the content page (content empty state, no request) and keeps the saved name page', [emptyRetry.state, emptyRetry.stateText, emptyRetry.value, emptyRetry.activeTab, emptyRetry.failureBlock, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['empty', CONTENT_EMPTY, '', '内容', false, 2, 0]);
    await switchTab(page, 'name');
    await settle(page);
    await waitWindowStable(page);
    const nameKept = await viewSnapshot(page);
    const nameKeptRows = await rowsSnapshot(page);
    t.eq('BRW-10 switching to 名称 after the empty-query retry restores its saved 星舟 page (1 row, 找到 1 个结果) with the input unchanged (empty), proving the other tab was not cleared', [
      nameKept.activeTab, nameKept.state, nameKept.summary, nameKept.value, nameKept.nameRows, rowLabels(nameKeptRows), nameKept.focus,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ...noSelection(nameKept, nameKeptRows, await windowCheck(page)),
    ], ['名称', 'results', '找到 1 个结果', '', 1, ['打开 星舟-笔记.txt 所在目录'], 'gs-input', 2, 0, '', '', '', null, true, -1, false]);
    await switchTab(page, 'content');
    await settle(page);
    const contentCleared = await viewSnapshot(page);
    t.eq('BRW-10 switching back to 内容 after the empty-query retry shows the content empty state (its cleared page, not the old failure) with the input unchanged', [contentCleared.activeTab, contentCleared.state, contentCleared.stateText, contentCleared.value, contentCleared.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['内容', 'empty', CONTENT_EMPTY, '', 'gs-input', 2, 0]);
    await pressEscape(page);
    await overlayClosed(page);
    await reopenSearch(page);
    await settle(page);
    const reopenEmptyContent = await viewSnapshot(page);
    t.eq('BRW-10 closing on the cleared 内容 tab and reopening restores 内容 empty (not the saved 名称 page) with the input initialized to empty', [
      reopenEmptyContent.activeTab, reopenEmptyContent.state, reopenEmptyContent.stateText, reopenEmptyContent.value, reopenEmptyContent.focus,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
    ], ['内容', 'empty', CONTENT_EMPTY, '', 'gs-input', 2, 0]);
    await switchTab(page, 'name');
    await settle(page);
    await waitWindowStable(page);
    const nameAfterEmptyReopen = await viewSnapshot(page);
    t.eq('BRW-10 after reopening on the cleared 内容 tab, switching to 名称 restores its saved 星舟 page while the input remains empty', [
      nameAfterEmptyReopen.activeTab, nameAfterEmptyReopen.state, nameAfterEmptyReopen.summary, nameAfterEmptyReopen.value, nameAfterEmptyReopen.nameRows,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
    ], ['名称', 'results', '找到 1 个结果', '', 1, 2, 0]);
  });

  // A full page load clears the in-memory pages; a 0-hit interrupted page survives close/reopen (interrupted results frame, no auto-resume).
  await ctx.withPage(async (page) => {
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
    await setProbeConfig(page, { holdAfterHits: 0 });
    await enterSearch(page);
    await waitStreamCount(page, 1);
    await waitLatestHeld(page, 0);
    await waitSummary(page, '已找到 0 条匹配');
    await pressEscape(page);
    await overlayClosed(page);
    await waitAbortsAtLeast(page, 1);
    await reopenSearch(page);
    await waitSummary(page, '已找到 0 条匹配');
    await settle(page);
    await waitWindowStable(page);
    const zeroReopened = await viewSnapshot(page);
    const zeroReopenedRows = await rowsSnapshot(page);
    const zeroReopenedWindow = await windowCheck(page);
    t.eq('BRW-10 closing during a held 0-hit content stream and reopening restores its interrupted results frame (已找到 0 条匹配, no loading/retry, foot visible, input 不存在zz) without a new request or auto-resume', [
      zeroReopened.activeTab, zeroReopened.state, zeroReopened.summary, zeroReopened.value, zeroReopened.stateText, zeroReopened.noResults, zeroReopened.failureBlock,
      zeroReopened.flatRows, zeroReopened.nameRows, zeroReopened.optionCount, zeroReopened.listHeight, zeroReopened.wrapHidden, zeroReopened.spinner,
      zeroReopened.retryHidden, zeroReopened.footHidden, zeroReopened.footText, zeroReopened.focus,
      zeroReopenedRows.length, zeroReopenedWindow.matches, zeroReopenedWindow.total,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, (await readSearchProbe(page)).streams[0].aborted,
      ...noSelection(zeroReopened, zeroReopenedRows, zeroReopenedWindow),
    ], ['内容', 'results', '已找到 0 条匹配', '不存在zz', null, false, false, 0, 0, 0, 0, true, false, true, false, FOOT, 'gs-input', 0, true, 0, 1, 1, true, '', '', '', null, true, -1, false]);
    await releaseProbeAll(page);
    await settle(page);
    t.eq('BRW-10 the reopened 0-hit interrupted page is not auto-resumed (calls/aborts stay, summary stays 已找到 0 条匹配)', [(await viewSnapshot(page)).summary, (await viewSnapshot(page)).flatRows, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['已找到 0 条匹配', 0, 1, 1]);
    const beforeZeroReopenSwitch = await inputValue(page);
    await switchTab(page, 'name');
    await settle(page);
    const afterZeroReopenSwitch = await inputValue(page);
    const nameEmpty = await viewSnapshot(page);
    t.eq('BRW-10 switching to 名称 (no saved name page) shows the name empty state and keeps the input unchanged (不存在zz)', [beforeZeroReopenSwitch, afterZeroReopenSwitch, nameEmpty.activeTab, nameEmpty.state, nameEmpty.stateText, nameEmpty.value, nameEmpty.flatRows, nameEmpty.nameRows], ['不存在zz', '不存在zz', '名称', 'empty', NAME_EMPTY, '不存在zz', 0, 0]);
    await pressEscape(page);
    await overlayClosed(page);
    await reopenSearch(page);
    await settle(page);
    const reopenOnEmptyName = await viewSnapshot(page);
    t.eq('BRW-10 closing on the empty 名称 tab and reopening restores 名称 empty with an empty input (never falls back to the saved 0-hit content page)', [reopenOnEmptyName.activeTab, reopenOnEmptyName.state, reopenOnEmptyName.stateText, reopenOnEmptyName.value, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', 'empty', NAME_EMPTY, '', 1, 1]);
    await switchTab(page, 'content');
    await waitSummary(page, '已找到 0 条匹配');
    await settle(page);
    await waitWindowStable(page);
    const zeroAfterNameReopen = await viewSnapshot(page);
    t.eq('BRW-10 after reopening on the empty 名称 tab, switching to 内容 restores the saved 0-hit interrupted content page while the input remains empty', [
      zeroAfterNameReopen.activeTab, zeroAfterNameReopen.state, zeroAfterNameReopen.summary, zeroAfterNameReopen.value, zeroAfterNameReopen.wrapHidden,
      zeroAfterNameReopen.spinner, zeroAfterNameReopen.retryHidden, zeroAfterNameReopen.footHidden, zeroAfterNameReopen.flatRows, zeroAfterNameReopen.focus,
      (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
    ], ['内容', 'results', '已找到 0 条匹配', '', true, false, true, false, 0, 'gs-input', 1, 1]);
  });
}

export async function explicitSubmitLifecycle(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'brw10-explicit' }, async (server) => {
    await draftAndStreamBasics(t, ctx, server);
    await sharedInputAndPerTabPages(t, ctx, server);
    await reopenLastTabAndNoFallback(t, ctx, server);
  });
}
