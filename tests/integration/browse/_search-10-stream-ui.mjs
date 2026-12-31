// BRW-10: streaming line-level search UI, explicit-submit semantics (Enter or
// .gs-submit only), draft/tab switches that never search/abort/clear,
// no keyboard row selection, windowed flat/name lists (viewport ±6, no selected
// row), append-not-push, data-snapshot restore, failure/retry, locate:false open
// mode, fixed three-column geometry and mobile 48px rows in real Chrome.
//
// The window.fetch probe (see _search-probe.mjs) receives the real NDJSON
// response and only controls delivery timing of real lines (pause/release) or
// ends the stream after real hits for failure coverage; it never rewrites hit
// content or builds DOM. Waits poll observable DOM/probe state (including the
// requestAnimationFrame-coalesced summary/window flush).
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import { settle } from './_helpers.mjs';
import {
  clickSearchButton,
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
].map(([path, line, text, href]) => ({ path, line, text, href, label: `打开 ${path} 第 ${line} 行`, fileName: path.slice(path.lastIndexOf('/') + 1) }));

const NAME_EMPTY = '输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。';
const CONTENT_EMPTY = '输入关键词，按 Enter 或点击搜索图标，搜索文件内容。';
const FOOT = 'Enter 搜索 · Esc 关闭';

const waitSummary = (page, text, timeout = 5000) => page.waitFor(`document.querySelector('.gs-summary')?.textContent === ${JSON.stringify(text)}`, timeout);
const waitStreamCount = (page, count, timeout = 5000) => page.waitFor(`(window.__searchProbe?.streams.length || 0) === ${count}`, timeout);
const waitLatestHeld = (page, hits, timeout = 5000) => page.waitFor(`(() => { const list = window.__searchProbe?.streams || []; const s = list[list.length - 1]; return Boolean(s) && s.held === true && s.holdAt === ${hits} && s.hitsDelivered === ${hits}; })()`, timeout);
const waitAbortsAtLeast = (page, count, timeout = 2000) => page.waitFor(`(window.__searchProbe?.aborts || 0) >= ${count}`, timeout);
const waitRows = (page, selector, count, timeout = 5000) => page.waitFor(`document.querySelectorAll(${JSON.stringify(selector)}).length === ${count}`, timeout);
const rowLabels = (rows) => rows.map((row) => row.label);
const noSelection = (view, rows, win) => [view.selectedId, view.selectedLabel, view.active, view.ariaActiveDescendant, rows.every((row) => row.selected === 'false'), win.selectedIndex, win.hasSelectedRow];
const firstMatchHref = (base, line, text, query) => {
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  const start = Array.from(text.slice(0, index)).length + 1;
  const end = start + Array.from(query).length - 1;
  return `${base}#L${line}C${start}-${end}`;
};

async function openSearchAt(page, server, path, options = {}) {
  await page.goto(`${server.url}${path}`);
  await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 8000);
  if (options.install !== false) await installSearchProbe(page);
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

async function enterSearch(page) {
  await page.evaluate(`document.getElementById('gs-input')?.focus()`);
  await pressEnter(page);
}

async function scrollBodyTo(page, top) {
  await page.evaluate(`document.querySelector('.gs-body').scrollTop = ${top}`);
  await page.waitFor(`Math.round(document.querySelector('.gs-body').scrollTop) === ${top}`, 2000);
  await settle(page);
  await waitWindowStable(page);
}

async function scrollBodyToBottom(page) {
  await page.evaluate(`(() => { const b = document.querySelector('.gs-body'); b.scrollTop = b.scrollHeight; })()`);
  await page.waitFor(`(() => { const b = document.querySelector('.gs-body'); return Math.abs(b.scrollTop - (b.scrollHeight - b.clientHeight)) <= 2; })()`, 2000);
  await settle(page);
  await waitWindowStable(page);
}

async function clickBackdrop(page) {
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 4, y: 4, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 4, y: 4, button: 'left', buttons: 0, clickCount: 1 });
}

async function switchTab(page, scope) {
  await realClick(page, `.gs-tab[data-gs-scope='${scope}']`);
  await page.waitFor(`document.querySelector('.gs-tab.is-active')?.getAttribute('data-gs-scope') === ${JSON.stringify(scope)} && document.activeElement?.id === 'gs-input'`, 3000);
}

// ---------------------------------------------------------------------------
// Explicit-submit lifecycle: typing/clearing/tab switches never request, abort
// or clear the displayed results; an in-flight stream keeps growing while the
// draft/tab changes; only Enter / .gs-submit starts the next search
// (aborting the old stream); closing saves the last real search, not the draft
// or active tab; restored records re-search on Enter; 0-hit streams keep the
// streaming shell until done. Hits are never auto-selected and arrows do not
// select rows.
// ---------------------------------------------------------------------------
async function explicitSubmitLifecycle(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'brw10-explicit' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/docs/guide.md');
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

      await switchTab(page, 'name');
      await settle(page);
      const tabbed = await viewSnapshot(page);
      const tabbedProbe = await readSearchProbe(page);
      t.eq('BRW-10 switching to 名称 during a held stream only switches the active tab/placeholder; the old content stream, rows and summary stay (active tab != lastScope)', [
        tabbed.activeTab, tabbed.inputPlaceholder, tabbed.footText, tabbed.summary, tabbed.flatRows, tabbed.nameRows, tabbed.value,
        tabbedProbe.calls.length, tabbedProbe.aborts, tabbedProbe.streams[0].held, (await windowCheck(page)).matches,
        ...noSelection(tabbed, await rowsSnapshot(page), await windowCheck(page)),
      ], ['名称', '搜索文件名或目录名', FOOT, '已找到 3 条匹配', 3, 0, 'page', 1, 0, true, true, '', '', '', null, true, -1, false]);
      await releaseProbeHits(page, 0, 1);
      await waitSummary(page, '已找到 4 条匹配');
      await waitRows(page, '.gs-flat-row', 4, 3000);
      await settle(page);
      t.eq('BRW-10 the in-flight stream keeps growing after the tab switch (4 rows, summary 已找到 4 条匹配, still 1 call/0 aborts)', [
        (await viewSnapshot(page)).summary, (await viewSnapshot(page)).flatRows, (await viewSnapshot(page)).activeTab,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['已找到 4 条匹配', 4, '名称', 1, 0]);

      await typeSearchQuery(page, '');
      await settle(page);
      const cleared = await viewSnapshot(page);
      const clearedProbe = await readSearchProbe(page);
      t.eq('BRW-10 clearing the input during a held stream sends no request, does not abort and keeps the old results and count', [
        cleared.value, cleared.activeTab, cleared.summary, cleared.flatRows,
        clearedProbe.calls.length, clearedProbe.aborts, clearedProbe.streams[0].held,
      ], ['', '名称', '已找到 4 条匹配', 4, 1, 0, true]);
      await releaseProbeHits(page, 0, 1);
      await waitSummary(page, '已找到 5 条匹配');
      await waitRows(page, '.gs-flat-row', 5, 3000);
      await settle(page);

      await pressEscape(page);
      await overlayClosed(page);
      await waitAbortsAtLeast(page, 1);
      t.eq('BRW-10 closing an in-flight stream (Esc) aborts it once', (await readSearchProbe(page)).aborts, 1);
      await reopenSearch(page);
      await waitSummary(page, '已找到 5 条匹配');
      await settle(page);
      await waitWindowStable(page);
      const restored = await viewSnapshot(page);
      const restoredRows = await rowsSnapshot(page);
      const restoredWindow = await windowCheck(page);
      const restoredProbe = await readSearchProbe(page);
      t.eq('BRW-10 reopening after an unsubmitted draft/tab/clear restores the last real search (query 星舟, 内容, 5 rows, scrollTop 0), not the draft or active tab', [
        restored.state, restored.value, restored.activeTab, restored.inputPlaceholder, restored.summary, restored.flatRows,
        restored.wrapHidden, restored.busy, restored.focus, restored.footText, restored.listHeight,
        restoredProbe.calls.length, restoredProbe.streams.length,
        restoredWindow.matches, restoredWindow.total, ...noSelection(restored, restoredRows, restoredWindow),
      ], ['results', '星舟', '内容', '搜索文件内容', '已找到 5 条匹配', 5, true, '', 'gs-input', FOOT, 220, 1, 1, true, 5, '', '', '', null, true, -1, false]);
      await releaseProbeAll(page);
      await settle(page);
      t.eq('BRW-10 late hits from the aborted stream never reach the restored list', [(await viewSnapshot(page)).summary, (await viewSnapshot(page)).flatRows, (await readSearchProbe(page)).calls.length], ['已找到 5 条匹配', 5, 1]);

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
      await switchTab(page, 'name');
      await typeSearchQuery(page, 'page');
      await settle(page);
      const pending = await viewSnapshot(page);
      const pendingProbe = await readSearchProbe(page);
      t.eq('BRW-10 the old content stream keeps its 1 row and summary while the tab and draft change; no request and no abort until a new explicit submit', [
        pending.activeTab, pending.value, pending.summary, pending.flatRows, pending.nameRows,
        pendingProbe.calls.length, pendingProbe.aborts, pendingProbe.streams[1].held,
      ], ['名称', 'page', '已找到 1 条匹配', 1, 0, 2, 1, true]);
      await resetProbeConfig(page);
      await pressEnter(page);
      await waitStreamCount(page, 3);
      await waitSummary(page, '找到 1 个结果');
      await waitRows(page, '.gs-name-row', 1, 4000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const replaced = await viewSnapshot(page);
      const replacedRows = await rowsSnapshot(page);
      const replacedProbe = await readSearchProbe(page);
      t.eq('BRW-10 the next explicit Enter aborts the in-flight content stream and replaces the old rows with the draft+active-tab search (page in 名称)', [
        replacedProbe.calls.length, replacedProbe.calls[2].q, replacedProbe.calls[2].scope, replacedProbe.aborts,
        replaced.summary, replaced.activeTab, replaced.flatRows, replaced.nameRows, replacedRows[0].label, replacedRows[0].title,
        replaced.focus, await page.evaluate(`location.pathname`),
        ...noSelection(replaced, replacedRows, await windowCheck(page)),
      ], [3, 'page', 'name', 2, '找到 1 个结果', '名称', 0, 1, '打开 page.html 所在目录', 'page.html', 'gs-input', '/docs/guide.md', '', '', '', null, true, -1, false]);

      await switchTab(page, 'content');
      await settle(page);
      const beforeButton = await viewSnapshot(page);
      t.eq('BRW-10 switching to 内容 with old name results only changes the tab (no request, old rows stay)', [beforeButton.activeTab, beforeButton.summary, beforeButton.nameRows, beforeButton.flatRows, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['内容', '找到 1 个结果', 1, 0, 3, 2]);
      await typeSearchQuery(page, '星舟');
      await settle(page);
      t.eq('BRW-10 typing 星舟 while the old name result is shown keeps the old row and sends no request', [(await viewSnapshot(page)).summary, (await viewSnapshot(page)).nameRows, (await viewSnapshot(page)).value, (await readSearchProbe(page)).calls.length], ['找到 1 个结果', 1, '星舟', 3]);
      await clickSearchButton(page);
      await waitSummary(page, '找到 10 条匹配', 8000);
      await waitRows(page, '.gs-flat-row', 10, 5000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const buttonView = await viewSnapshot(page);
      const buttonRows = await rowsSnapshot(page);
      const buttonProbe = await readSearchProbe(page);
      t.eq('BRW-10 clicking the .gs-submit button submits the draft in the active content scope, returns focus to the input and replaces the old rows', [
        buttonProbe.calls.length, buttonProbe.calls[3].q, buttonProbe.calls[3].scope, buttonView.summary, buttonView.activeTab,
        buttonView.focus, buttonView.flatRows, buttonView.nameRows, buttonView.value,
        rowLabels(buttonRows), buttonView.listHeight, buttonView.wrapHidden,
        await page.evaluate(`location.pathname`), await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
        ...noSelection(buttonView, buttonRows, await windowCheck(page)),
      ], [4, '星舟', 'content', '找到 10 条匹配', '内容', 'gs-input', 10, 0, '星舟', CONTENT_ROWS.map((row) => row.label), 440, true, '/docs/guide.md', true, '', '', '', null, true, -1, false]);
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      await sendKey(page, 'ArrowDown', 'ArrowDown', 40);
      await sendKey(page, 'ArrowUp', 'ArrowUp', 38);
      await settle(page);
      const arrows = await viewSnapshot(page);
      const arrowsRows = await rowsSnapshot(page);
      t.eq('BRW-10 ArrowDown/ArrowUp never select a row, never set aria-activedescendant and never send a request', [
        arrows.focus, arrows.selectedId, arrows.selectedLabel, arrows.active, arrows.ariaActiveDescendant,
        arrowsRows.every((row) => row.selected === 'false'), (await windowCheck(page)).hasSelectedRow, (await windowCheck(page)).selectedIndex,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, arrows.summary,
      ], ['gs-input', '', '', '', null, true, false, -1, 4, 2, '找到 10 条匹配']);

      await pressEscape(page);
      await overlayClosed(page);
      await reopenSearch(page);
      await waitSummary(page, '找到 10 条匹配');
      await settle(page);
      await waitWindowStable(page);
      const doneRestored = await viewSnapshot(page);
      t.eq('BRW-10 closing a completed search and reopening restores the 10 content rows without a new request and with no selection', [
        doneRestored.state, doneRestored.value, doneRestored.activeTab, doneRestored.summary, doneRestored.flatRows,
        doneRestored.focus, doneRestored.wrapHidden, (await readSearchProbe(page)).calls.length,
        ...noSelection(doneRestored, await rowsSnapshot(page), await windowCheck(page)),
      ], ['results', '星舟', '内容', '找到 10 条匹配', 10, 'gs-input', true, 4, '', '', '', null, true, -1, false]);
      await pressEnter(page);
      await waitStreamCount(page, 5);
      await waitSummary(page, '找到 10 条匹配', 8000);
      await waitRows(page, '.gs-flat-row', 10, 5000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const restoredEnter = await viewSnapshot(page);
      const restoredEnterProbe = await readSearchProbe(page);
      t.eq('BRW-10 Enter on a restored content record starts a new search (calls 5, same query/scope, scrollTop 0, no navigation) and selects nothing', [
        restoredEnterProbe.calls.length, restoredEnterProbe.calls[4].q, restoredEnterProbe.calls[4].scope,
        restoredEnter.summary, restoredEnter.scrollTop, restoredEnter.focus, restoredEnter.flatRows,
        await page.evaluate(`location.pathname`), await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
        ...noSelection(restoredEnter, await rowsSnapshot(page), await windowCheck(page)),
      ], [5, '星舟', 'content', '找到 10 条匹配', 0, 'gs-input', 10, '/docs/guide.md', true, '', '', '', null, true, -1, false]);

      await typeSearchQuery(page, '');
      await settle(page);
      const emptyDraftKeep = await viewSnapshot(page);
      t.eq('BRW-10 clearing the input with completed results sends no request and leaves all 10 rows and the summary untouched', [emptyDraftKeep.value, emptyDraftKeep.summary, emptyDraftKeep.flatRows, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['', '找到 10 条匹配', 10, 5, 2]);
      await pressEnter(page);
      await clickSearchButton(page);
      await settle(page);
      const emptySubmitKeep = await viewSnapshot(page);
      t.eq('BRW-10 Enter and the search button on an empty draft send no request, keep the old rows/summary and leave focus in the input', [emptySubmitKeep.value, emptySubmitKeep.summary, emptySubmitKeep.flatRows, emptySubmitKeep.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['', '找到 10 条匹配', 10, 'gs-input', 5, 2]);
      await pressEscape(page);
      await overlayClosed(page);
      await reopenSearch(page);
      await waitSummary(page, '找到 10 条匹配');
      await settle(page);
      await waitWindowStable(page);
      t.eq('BRW-10 closing after clearing the draft restores the last real search again (value 星舟, 内容, 10 rows), not the empty draft', [(await viewSnapshot(page)).value, (await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).summary, (await viewSnapshot(page)).flatRows, (await readSearchProbe(page)).calls.length], ['星舟', '内容', '找到 10 条匹配', 10, 5]);

      await typeSearchQuery(page, '不存在zz');
      await setProbeConfig(page, { holdAfterHits: 0 });
      await enterSearch(page);
      await waitStreamCount(page, 6);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 条匹配');
      const zeroShell = await viewSnapshot(page);
      t.eq('BRW-10 a 0-hit content stream shows the streaming shell (已找到 0 条匹配 + loading row), not the no-results copy, until done', [
        zeroShell.state, zeroShell.summary, zeroShell.noResults, zeroShell.flatRows, zeroShell.wrapHidden, zeroShell.spinner,
        zeroShell.statusText, zeroShell.stateText, zeroShell.focus, (await readSearchProbe(page)).calls.length,
      ], ['results', '已找到 0 条匹配', false, 0, false, true, '正在搜索…', null, 'gs-input', 6]);
      await releaseProbeAll(page);
      await resultsStateIs(page, 'no-results', 4000);
      const zeroDone = await viewSnapshot(page);
      t.eq('BRW-10 a 0-hit content stream that receives done shows the content no-results copy, hides the footer and keeps the draft, with no selection', [zeroDone.state, zeroDone.stateText, zeroDone.footHidden, zeroDone.value, zeroDone.activeTab, zeroDone.flatRows, zeroDone.selectedId, zeroDone.selectedLabel, zeroDone.active, zeroDone.ariaActiveDescendant], ['no-results', '没有找到匹配的内容。', true, '不存在zz', '内容', 0, '', '', '', null]);
      await switchTab(page, 'name');
      await settle(page);
      const zeroMismatch = await viewSnapshot(page);
      t.eq('BRW-10 switching tabs while content no-results is shown keeps the old copy/state and sends no request', [zeroMismatch.activeTab, zeroMismatch.state, zeroMismatch.stateText, zeroMismatch.inputPlaceholder, zeroMismatch.focus, (await readSearchProbe(page)).calls.length], ['名称', 'no-results', '没有找到匹配的内容。', '搜索文件名或目录名', 'gs-input', 6]);
      await pressEnter(page);
      await waitStreamCount(page, 7);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 个结果');
      const zeroNameShell = await viewSnapshot(page);
      t.eq('BRW-10 the next explicit Enter searches the draft in 名称 and shows the 0-hit name streaming shell', [zeroNameShell.state, zeroNameShell.summary, zeroNameShell.noResults, zeroNameShell.flatRows, zeroNameShell.wrapHidden, zeroNameShell.spinner, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[6].q, (await readSearchProbe(page)).calls[6].scope], ['results', '已找到 0 个结果', false, 0, false, true, 7, '不存在zz', 'name']);
      await releaseProbeAll(page);
      await resultsStateIs(page, 'no-results', 4000);
      t.eq('BRW-10 a 0-hit name stream that receives done shows the name no-results copy', [(await viewSnapshot(page)).state, (await viewSnapshot(page)).stateText, (await viewSnapshot(page)).footHidden, (await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).value], ['no-results', '没有找到匹配的文件或目录。', true, '名称', '不存在zz']);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await pressEnter(page);
      await waitStreamCount(page, 8);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 个结果');
      const zeroNameAgain = await viewSnapshot(page);
      t.eq('BRW-10 Entering again after name no-results starts another 0-hit name stream (已找到 0 个结果 + loading row, no no-results yet)', [zeroNameAgain.state, zeroNameAgain.summary, zeroNameAgain.noResults, zeroNameAgain.wrapHidden, zeroNameAgain.spinner, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[7].scope], ['results', '已找到 0 个结果', false, false, true, 8, 'name']);
      await releaseProbeAll(page);
      await resultsStateIs(page, 'no-results', 4000);
      t.eq('BRW-10 the second 0-hit name stream settles to the name no-results copy', [(await viewSnapshot(page)).stateText, (await viewSnapshot(page)).footHidden, (await readSearchProbe(page)).calls.length], ['没有找到匹配的文件或目录。', true, 8]);
    });
  });
}

// ---------------------------------------------------------------------------
// Windowed lists for both scopes: only the viewport ±6 rows exist in the DOM
// (no selected row), list height = total × row height, appends grow the list
// without rebuilding kept rows, moving scrollTop or auto-scrolling, completed
// and interrupted records restore from data at the saved scroll position, and
// Enter on a restored record starts a new search.
// ---------------------------------------------------------------------------
async function windowingAndRestore(t, ctx) {
  const root = join(ctx.fixtureTempDir, 'brw10-window');
  await mkdir(root, { recursive: true });
  const nameFiles = Array.from({ length: 40 }, (_, index) => `streamhit-${String(index).padStart(2, '0')}.txt`);
  await Promise.all([
    ...nameFiles.map((name) => writeFile(join(root, name), 'streamhit content\n')),
    writeFile(join(root, 'contenthit-lines.txt'), Array.from({ length: 120 }, (_, index) => `line ${index + 1} contenthit`).join('\n') + '\n'),
  ]);
  await withServer({ root, unitName: 'brw10-window' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/');
      await setProbeConfig(page, { holdAfterHits: 25 });
      await typeSearchQuery(page, 'streamhit');
      await settle(page);
      t.eq('BRW-10 typing a name query sends no request until Enter', [(await viewSnapshot(page)).state, (await readSearchProbe(page)).calls.length], ['empty', 0]);
      await enterSearch(page);
      await waitStreamCount(page, 1);
      await waitLatestHeld(page, 25);
      await waitSummary(page, '已找到 25 个结果');
      await waitWindowStable(page);
      const held25 = await viewSnapshot(page);
      const win25 = await windowCheck(page);
      const rows25 = await rowsSnapshot(page);
      const expected25 = Array.from({ length: win25.count }, (_, index) => win25.min + index);
      t.eq('BRW-10 the name stream at 25 rows renders only the viewport ±6 window (no selected row) with list height 25 × 44', [
        held25.summary, held25.listHeight, held25.listInlineHeight, win25.total, win25.matches, win25.count, win25.expected.length,
        win25.actual, expected25, win25.selectedIndex, win25.hasSelectedRow, win25.activeDescendant,
        ...noSelection(held25, rows25, win25),
      ], ['已找到 25 个结果', 1100, '1100px', 25, true, win25.count, win25.count, expected25, expected25, -1, false, '', '', '', '', null, true, -1, false]);
      await page.evaluate(`document.querySelectorAll('.gs-list [role=option]').forEach((row) => { row.dataset.gsKeep = '1'; })`);
      const heldCount = win25.count;
      const heldWrapTop = held25.wrapTop;
      await scrollBodyTo(page, 150);
      const win150 = await windowCheck(page);
      const view150 = await viewSnapshot(page);
      t.eq('BRW-10 scrolling the 25-row name window renders the viewport ±6 slice at scrollTop 150 with no selection', [view150.scrollTop, win150.scrollTop, win150.total, win150.matches, win150.selectedIndex, win150.hasSelectedRow, win150.activeDescendant], [150, 150, 25, true, -1, false, '']);
      await releaseProbeHits(page, 0, 5);
      await waitSummary(page, '已找到 30 个结果');
      await waitWindowStable(page);
      const win30 = await windowCheck(page);
      const view30 = await viewSnapshot(page);
      const kept30 = await page.evaluate(`document.querySelectorAll('.gs-list [role=option][data-gs-keep="1"]').length`);
      t.eq('BRW-10 appending 5 name hits grows 已找到 25→30 and the list 1100→1320px without rebuilding kept rows, moving scrollTop or auto-scrolling', [
        view30.summary, view30.listHeight, view30.listInlineHeight, win30.total, win30.matches, win30.scrollTop,
        kept30, heldCount, view30.wrapTop === heldWrapTop, view30.scrollTop, win30.hasSelectedRow, win30.activeDescendant,
      ], ['已找到 30 个结果', 1320, '1320px', 30, true, 150, heldCount, heldCount, true, 150, false, '']);
      t.eq('BRW-10 the 5 appended name rows (gs-opt-26..30) stay out of the DOM while off-screen and no existing row is rebuilt', [win30.max < 25, ['gs-opt-26', 'gs-opt-27', 'gs-opt-28', 'gs-opt-29', 'gs-opt-30'].every((id) => !view30.rowIds.includes(id)), kept30 === heldCount], [true, true, true]);
      await scrollBodyToBottom(page);
      const win30Bottom = await windowCheck(page);
      const rows30Bottom = await rowsSnapshot(page);
      const last30 = rows30Bottom[rows30Bottom.length - 1];
      t.eq('BRW-10 scrolling the 30-row name window to the bottom renders the tail (gs-opt-30 streamhit-29) and drops the head', [
        win30Bottom.matches, win30Bottom.total, win30Bottom.scrollTop > 150, win30Bottom.actual[win30Bottom.actual.length - 1],
        last30.id, last30.label, win30Bottom.actual.includes(0), win30Bottom.hasSelectedRow, win30Bottom.activeDescendant,
      ], [true, 30, true, 29, 'gs-opt-30', '打开 streamhit-29.txt 所在目录', false, false, '']);
      const bottom30 = win30Bottom.scrollTop;
      await releaseProbeAll(page);
      await waitSummary(page, '找到 40 个结果', 8000);
      await waitWindowStable(page);
      const win40 = await windowCheck(page);
      const view40 = await viewSnapshot(page);
      t.eq('BRW-10 the final 10 hits grow the list to 40 × 44 = 1760px while the scroll position stays at the old bottom, not the new end', [
        view40.summary, view40.listHeight, view40.listInlineHeight, win40.total, win40.matches, win40.scrollTop, bottom30,
        win40.scrollTop === bottom30, win40.scrollTop < 1760 - win40.height, view40.flatRows, view40.nameRows,
        win40.hasSelectedRow, win40.activeDescendant,
      ], ['找到 40 个结果', 1760, '1760px', 40, true, bottom30, bottom30, true, true, 0, win40.count, false, '']);
      await scrollBodyToBottom(page);
      const win40Bottom = await windowCheck(page);
      const rows40Bottom = await rowsSnapshot(page);
      const last40 = rows40Bottom[rows40Bottom.length - 1];
      t.eq('BRW-10 scrolling the completed 40-row name window to the bottom renders the last row gs-opt-40 and drops the head', [
        win40Bottom.matches, win40Bottom.total, win40Bottom.scrollTop, last40.id, last40.label, last40.title, last40.href,
        win40Bottom.actual.includes(0), win40Bottom.hasSelectedRow, win40Bottom.activeDescendant,
      ], [true, 40, 1760 - win40Bottom.height, 'gs-opt-40', '打开 streamhit-39.txt 所在目录', 'streamhit-39.txt', '/', false, false, '']);

      await scrollBodyTo(page, 400);
      await realClick(page, '[data-gs-close]');
      await overlayClosed(page);
      await reopenSearch(page);
      await waitSummary(page, '找到 40 个结果');
      await settle(page);
      await waitWindowStable(page);
      const restored40 = await viewSnapshot(page);
      const restored40Window = await windowCheck(page);
      t.eq('BRW-10 closing a completed 40-row name search at scrollTop 400 and reopening restores the data window at that scroll position without a new request or selection', [
        restored40.state, restored40.value, restored40.activeTab, restored40.summary, restored40.scrollTop, restored40.listHeight, restored40.focus,
        restored40.nameRows, restored40.flatRows, restored40.wrapHidden,
        restored40Window.matches, restored40Window.total, restored40Window.scrollTop, restored40Window.hasSelectedRow, restored40Window.activeDescendant,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).streams.length,
      ], ['results', 'streamhit', '名称', '找到 40 个结果', 400, 1760, 'gs-input', restored40Window.count, 0, true, true, 40, 400, false, '', 1, 1]);
      await settle(page);
      t.eq('BRW-10 restoring a name record never issues a new search request or abort', [(await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], [1, 0]);
      await resetProbeConfig(page);
      await pressEnter(page);
      await waitStreamCount(page, 2);
      await waitSummary(page, '找到 40 个结果', 8000);
      await settle(page);
      await waitWindowStable(page);
      const reSearch = await viewSnapshot(page);
      const reSearchWindow = await windowCheck(page);
      const reProbe = await readSearchProbe(page);
      t.eq('BRW-10 Enter on the restored name record re-searches (calls 2, same query/scope), resets scrollTop to 0 and stays on the page with no selection', [
        reProbe.calls.length, reProbe.calls[1].q, reProbe.calls[1].scope, reSearch.summary, reSearch.scrollTop, reSearch.focus,
        reSearchWindow.matches, reSearchWindow.total, reSearchWindow.hasSelectedRow, reSearchWindow.activeDescendant,
        await page.evaluate(`location.pathname`), await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
      ], [2, 'streamhit', 'name', '找到 40 个结果', 0, 'gs-input', true, 40, false, '', '/', true]);

      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 20 });
      await typeSearchQuery(page, 'streamhit');
      await enterSearch(page);
      await waitStreamCount(page, 3);
      await waitLatestHeld(page, 20);
      await waitSummary(page, '已找到 20 个结果');
      await waitWindowStable(page);
      await scrollBodyTo(page, 100);
      const held20 = await viewSnapshot(page);
      t.eq('BRW-10 an interrupted name stream keeps 20 received rows at scrollTop 100 before closing', [held20.summary, held20.listHeight, held20.scrollTop, held20.activeTab, (await readSearchProbe(page)).calls.length], ['已找到 20 个结果', 880, 100, '名称', 3]);
      await pressEscape(page);
      await overlayClosed(page);
      await waitAbortsAtLeast(page, 1);
      await reopenSearch(page);
      await waitSummary(page, '已找到 20 个结果');
      await settle(page);
      await waitWindowStable(page);
      const restoreInterrupted = await viewSnapshot(page);
      const restoreInterruptedRows = await rowsSnapshot(page);
      const restoreInterruptedWindow = await windowCheck(page);
      t.eq('BRW-10 reopening after an interrupted name stream restores the 20 received rows, scrollTop 100 and the interrupted phase without a new request or selection', [
        restoreInterrupted.state, restoreInterrupted.value, restoreInterrupted.activeTab, restoreInterrupted.summary, restoreInterrupted.scrollTop,
        restoreInterrupted.listHeight, restoreInterrupted.wrapHidden, restoreInterrupted.busy, restoreInterrupted.focus,
        restoreInterruptedWindow.matches, restoreInterruptedWindow.total, ...noSelection(restoreInterrupted, restoreInterruptedRows, restoreInterruptedWindow),
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['results', 'streamhit', '名称', '已找到 20 个结果', 100, 880, true, '', 'gs-input', true, 20, '', '', '', null, true, -1, false, 3, 1]);
      const restoredNameCount = restoreInterruptedWindow.count;
      await releaseProbeAll(page);
      await settle(page);
      t.eq('BRW-10 releasing the aborted name stream late adds nothing to the restored list', [(await viewSnapshot(page)).summary, (await viewSnapshot(page)).nameRows, (await readSearchProbe(page)).calls.length], ['已找到 20 个结果', restoredNameCount, 3]);

      await switchTab(page, 'content');
      await settle(page);
      const contentDraft = await viewSnapshot(page);
      t.eq('BRW-10 switching to 内容 after the interrupted name restore only changes the tab: old name rows/copy stay and no request/abort happens', [contentDraft.activeTab, contentDraft.summary, contentDraft.nameRows, contentDraft.flatRows, contentDraft.inputPlaceholder, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['内容', '已找到 20 个结果', restoredNameCount, 0, '搜索文件内容', 3, 1]);
      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 60 });
      await typeSearchQuery(page, 'contenthit');
      await settle(page);
      t.eq('BRW-10 typing the content query keeps the 20 restored name rows and sends no request', [(await viewSnapshot(page)).summary, (await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).value, (await readSearchProbe(page)).calls.length], ['已找到 20 个结果', '内容', 'contenthit', 3]);
      await pressEnter(page);
      await waitStreamCount(page, 4);
      await waitLatestHeld(page, 60);
      await waitSummary(page, '已找到 60 条匹配');
      await waitWindowStable(page);
      const held60 = await viewSnapshot(page);
      const win60 = await windowCheck(page);
      t.eq('BRW-10 the content stream at 60 rows renders only the viewport ±6 window with list height 60 × 44 and no selection', [
        held60.summary, held60.listHeight, held60.listInlineHeight, held60.flatRows, held60.nameRows, win60.total, win60.matches,
        win60.count, win60.expected.length, win60.hasSelectedRow, win60.activeDescendant,
        ...noSelection(held60, await rowsSnapshot(page), win60),
      ], ['已找到 60 条匹配', 2640, '2640px', win60.count, 0, 60, true, win60.expected.length, win60.expected.length, false, '', '', '', '', null, true, -1, false]);
      await page.evaluate(`document.querySelectorAll('.gs-list [role=option]').forEach((row) => { row.dataset.gsKeep = '1'; })`);
      const held60Count = win60.count;
      const held60WrapTop = held60.wrapTop;
      await scrollBodyTo(page, 200);
      const win200 = await windowCheck(page);
      t.eq('BRW-10 scrolling the 60-row content window keeps the viewport ±6 window at scrollTop 200 with no selection', [(await viewSnapshot(page)).scrollTop, win200.matches, win200.total, win200.scrollTop, win200.hasSelectedRow, win200.selectedIndex], [200, true, 60, 200, false, -1]);
      await releaseProbeHits(page, 3, 20);
      await waitSummary(page, '已找到 80 条匹配');
      await waitWindowStable(page);
      const win80 = await windowCheck(page);
      const view80 = await viewSnapshot(page);
      const kept80 = await page.evaluate(`document.querySelectorAll('.gs-list [role=option][data-gs-keep="1"]').length`);
      t.eq('BRW-10 appending 20 content hits grows 已找到 60→80 and the list 2640→3520px without rebuilding kept rows, moving scrollTop or auto-scrolling', [
        view80.summary, view80.listHeight, view80.listInlineHeight, win80.total, win80.matches, win80.scrollTop, view80.wrapTop === held60WrapTop,
        kept80, held60Count, view80.flatRows, win80.hasSelectedRow, win80.activeDescendant,
      ], ['已找到 80 条匹配', 3520, '3520px', 80, true, 200, true, held60Count, held60Count, win80.count, false, '']);
      t.eq('BRW-10 the 20 appended content rows (gs-opt-61..80) stay out of the DOM while off-screen', [win80.max < 60, view80.rowIds.includes('gs-opt-61'), view80.rowIds.length], [true, false, win80.count]);
      await scrollBodyToBottom(page);
      const win80Bottom = await windowCheck(page);
      const rows80Bottom = await rowsSnapshot(page);
      const last80 = rows80Bottom[rows80Bottom.length - 1];
      t.eq('BRW-10 scrolling the 80-row content window to the bottom renders gs-opt-80 and drops the head rows', [win80Bottom.matches, win80Bottom.total, last80.id, last80.label, win80Bottom.actual.includes(0), win80Bottom.hasSelectedRow, win80Bottom.activeDescendant], [true, 80, 'gs-opt-80', '打开 contenthit-lines.txt 第 80 行', false, false, '']);
      const bottom80 = win80Bottom.scrollTop;
      await releaseProbeAll(page);
      await waitSummary(page, '找到 120 条匹配', 8000);
      await waitWindowStable(page);
      const win120 = await windowCheck(page);
      const view120 = await viewSnapshot(page);
      t.eq('BRW-10 the final 40 hits grow the list to 120 × 44 = 5280px while the scroll position stays at the old bottom, not the new end', [
        view120.summary, view120.listHeight, view120.listInlineHeight, win120.total, win120.matches, win120.scrollTop, bottom80,
        win120.scrollTop === bottom80, win120.scrollTop < 5280 - win120.height, view120.flatRows, win120.hasSelectedRow, win120.activeDescendant,
      ], ['找到 120 条匹配', 5280, '5280px', 120, true, bottom80, bottom80, true, true, win120.count, false, '']);
      await scrollBodyToBottom(page);
      const win120Bottom = await windowCheck(page);
      const rows120Bottom = await rowsSnapshot(page);
      const last120 = rows120Bottom[rows120Bottom.length - 1];
      t.eq('BRW-10 scrolling the completed 120-row content window to the bottom renders gs-opt-120 (line 120, full snippet) and drops gs-opt-1', [
        win120Bottom.matches, win120Bottom.total, last120.id, last120.label, last120.snippetText, last120.lineNumber,
        win120Bottom.actual.includes(0), win120Bottom.hasSelectedRow, win120Bottom.activeDescendant,
      ], [true, 120, 'gs-opt-120', '打开 contenthit-lines.txt 第 120 行', 'line 120 contenthit', '120', false, false, '']);

      await scrollBodyTo(page, 500);
      await realClick(page, '[data-gs-close]');
      await overlayClosed(page);
      await reopenSearch(page);
      await waitSummary(page, '找到 120 条匹配');
      await settle(page);
      await waitWindowStable(page);
      const restored120 = await viewSnapshot(page);
      const restored120Window = await windowCheck(page);
      t.eq('BRW-10 closing a completed 120-row content search at scrollTop 500 and reopening restores the data window there without a new request or selection', [
        restored120.state, restored120.value, restored120.activeTab, restored120.summary, restored120.scrollTop, restored120.listHeight,
        restored120.focus, restored120.flatRows, restored120.nameRows, restored120.wrapHidden,
        restored120Window.matches, restored120Window.total, restored120Window.hasSelectedRow, restored120Window.activeDescendant,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).streams.length,
      ], ['results', 'contenthit', '内容', '找到 120 条匹配', 500, 5280, 'gs-input', restored120Window.count, 0, true, true, 120, false, '', 4, 4]);
      await resetProbeConfig(page);
      await pressEnter(page);
      await waitStreamCount(page, 5);
      await waitSummary(page, '找到 120 条匹配', 8000);
      await settle(page);
      await waitWindowStable(page);
      const reContent = await viewSnapshot(page);
      const reContentWindow = await windowCheck(page);
      t.eq('BRW-10 Enter on the restored content record starts a new search (calls 5, scrollTop 0, same query/scope, no navigation, no selection)', [
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[4].q, (await readSearchProbe(page)).calls[4].scope,
        reContent.summary, reContent.scrollTop, reContent.focus, reContentWindow.matches, reContentWindow.total,
        reContentWindow.hasSelectedRow, reContentWindow.activeDescendant,
        await page.evaluate(`location.pathname`), await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
      ], [5, 'contenthit', 'content', '找到 120 条匹配', 0, 'gs-input', true, 120, false, '', '/', true]);

      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 60 });
      await typeSearchQuery(page, 'contenthit');
      await enterSearch(page);
      await waitStreamCount(page, 6);
      await waitLatestHeld(page, 60);
      await waitSummary(page, '已找到 60 条匹配');
      await waitWindowStable(page);
      await scrollBodyTo(page, 180);
      await pressEscape(page);
      await overlayClosed(page);
      await waitAbortsAtLeast(page, 2);
      await reopenSearch(page);
      await waitSummary(page, '已找到 60 条匹配');
      await settle(page);
      await waitWindowStable(page);
      const restore60 = await viewSnapshot(page);
      const restore60Window = await windowCheck(page);
      t.eq('BRW-10 reopening after an interrupted content stream restores the 60 received rows at scrollTop 180 without a new request or selection', [
        restore60.state, restore60.value, restore60.activeTab, restore60.summary, restore60.scrollTop, restore60.listHeight, restore60.wrapHidden, restore60.busy, restore60.focus,
        restore60Window.matches, restore60Window.total, restore60Window.hasSelectedRow, restore60Window.activeDescendant,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['results', 'contenthit', '内容', '已找到 60 条匹配', 180, 2640, true, '', 'gs-input', true, 60, false, '', 6, 2]);
      await releaseProbeAll(page);
      await settle(page);
      t.eq('BRW-10 releasing the aborted content stream late adds nothing to the restored list', [(await viewSnapshot(page)).summary, (await viewSnapshot(page)).flatRows, (await readSearchProbe(page)).calls.length], ['已找到 60 条匹配', restore60Window.count, 6]);
    });
  });
}

// ---------------------------------------------------------------------------
// Interruptions and failures: Esc/backdrop/route-change/row-click interrupt an
// in-flight stream but save the received rows; Enter during a stream always
// starts a new search; rejected, truncated, error-event and network failures
// keep the whole-block or partial retry states; 重试 restarts from scratch (or
// clears the record for an empty draft). No state ever selects a row.
// ---------------------------------------------------------------------------
async function interruptionAndFailures(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'brw10-interrupt' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/docs/guide.md');
      await switchTab(page, 'content');
      await setProbeConfig(page, { holdAfterHits: 3 });
      await typeSearchQuery(page, '星舟');
      await enterSearch(page);
      await waitStreamCount(page, 1);
      await waitLatestHeld(page, 3);
      await waitSummary(page, '已找到 3 条匹配');
      await pressEscape(page);
      await overlayClosed(page);
      await waitAbortsAtLeast(page, 1);
      await reopenSearch(page);
      await waitSummary(page, '已找到 3 条匹配');
      await settle(page);
      await waitWindowStable(page);
      const escRestore = await viewSnapshot(page);
      const escRestoreRows = await rowsSnapshot(page);
      const escRestoreWindow = await windowCheck(page);
      t.eq('BRW-10 Esc during a content stream aborts it, and reopening restores the 3 received rows with the interrupted phase and no new request', [
        escRestore.state, escRestore.summary, escRestore.value, escRestore.activeTab, escRestore.wrapHidden, escRestore.busy, escRestore.focus,
        rowLabels(escRestoreRows), escRestoreWindow.matches, escRestoreWindow.total, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
        ...noSelection(escRestore, escRestoreRows, escRestoreWindow),
      ], ['results', '已找到 3 条匹配', '星舟', '内容', true, '', 'gs-input', CONTENT_ROWS.slice(0, 3).map((row) => row.label), true, 3, 1, 1, '', '', '', null, true, -1, false]);
      await releaseProbeAll(page);
      await settle(page);
      t.eq('BRW-10 late hits from the Esc-interrupted stream never reach the restored list', [(await viewSnapshot(page)).summary, (await viewSnapshot(page)).flatRows, (await readSearchProbe(page)).calls.length], ['已找到 3 条匹配', 3, 1]);

      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 4 });
      await pressEnter(page);
      await waitStreamCount(page, 2);
      await waitLatestHeld(page, 4);
      await waitSummary(page, '已找到 4 条匹配');
      await clickBackdrop(page);
      await overlayClosed(page);
      await waitAbortsAtLeast(page, 2);
      await reopenSearch(page);
      await waitSummary(page, '已找到 4 条匹配');
      await settle(page);
      await waitWindowStable(page);
      const backdropRestore = await viewSnapshot(page);
      const backdropRows = await rowsSnapshot(page);
      t.eq('BRW-10 a backdrop click during a stream aborts it and reopening restores the 4 received rows with no selection or new request', [
        backdropRestore.state, backdropRestore.summary, backdropRestore.flatRows, backdropRestore.value, backdropRestore.activeTab, backdropRestore.focus,
        rowLabels(backdropRows), backdropRestore.wrapHidden, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
        ...noSelection(backdropRestore, backdropRows, await windowCheck(page)),
      ], ['results', '已找到 4 条匹配', 4, '星舟', '内容', 'gs-input', CONTENT_ROWS.slice(0, 4).map((row) => row.label), true, 2, 2, '', '', '', null, true, -1, false]);
      await releaseProbeAll(page);
      await settle(page);

      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 2 });
      await pressEnter(page);
      await waitStreamCount(page, 3);
      await waitLatestHeld(page, 2);
      await waitSummary(page, '已找到 2 条匹配');
      await page.evaluate(`document.dispatchEvent(new CustomEvent('mirador:route-change', { detail: { url: location.href, pathname: location.pathname, search: '', hash: '' } }))`);
      await overlayClosed(page);
      await waitAbortsAtLeast(page, 3);
      await reopenSearch(page);
      await waitSummary(page, '已找到 2 条匹配');
      await settle(page);
      await waitWindowStable(page);
      const routeRestore = await viewSnapshot(page);
      const routeRows = await rowsSnapshot(page);
      t.eq('BRW-10 a route change during a held stream closes it, aborts the stream and reopening restores the 2 received rows with no selection', [
        routeRestore.state, routeRestore.summary, routeRestore.flatRows, routeRestore.focus, routeRestore.wrapHidden,
        rowLabels(routeRows), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
        ...noSelection(routeRestore, routeRows, await windowCheck(page)),
      ], ['results', '已找到 2 条匹配', 2, 'gs-input', true, CONTENT_ROWS.slice(0, 2).map((row) => row.label), 3, 3, '', '', '', null, true, -1, false]);
      await releaseProbeAll(page);
    });

    // ---------- Row click during a held stream interrupts and navigates; reopen restores; Enter searches ----------
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/docs/guide.md');
      await switchTab(page, 'content');
      await setProbeConfig(page, { holdAfterHits: 2 });
      await typeSearchQuery(page, '星舟');
      await enterSearch(page);
      await waitStreamCount(page, 1);
      await waitLatestHeld(page, 2);
      await waitSummary(page, '已找到 2 条匹配');
      await realClick(page, `a.gs-flat-row[aria-label='打开 .env 第 1 行']`);
      const jumped = await page.waitFor(`location.pathname === '/.env' && location.hash === '#L1C15-16' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1'`, 8000);
      t.eq('BRW-10 clicking a content row during a held stream interrupts the stream, closes the overlay and opens the row target', [jumped, await page.evaluate(`location.search`), (await readSearchProbe(page)).aborts, (await readSearchProbe(page)).streams[0].aborted, (await readSearchProbe(page)).streams[0].held], [true, '', 1, true, false]);
      await reopenSearch(page);
      await waitSummary(page, '已找到 2 条匹配');
      await settle(page);
      await waitWindowStable(page);
      const rowRestore = await viewSnapshot(page);
      const rowRestoreRows = await rowsSnapshot(page);
      const rowRestoreWindow = await windowCheck(page);
      t.eq('BRW-10 reopening after the streaming row click restores the 2 saved content rows with no new request and no selection', [
        rowRestore.state, rowRestore.value, rowRestore.activeTab, rowRestore.summary, rowRestore.flatRows, rowRestore.focus,
        rowRestoreWindow.matches, rowRestoreWindow.total, (await readSearchProbe(page)).calls.length,
        ...noSelection(rowRestore, rowRestoreRows, rowRestoreWindow),
      ], ['results', '星舟', '内容', '已找到 2 条匹配', 2, 'gs-input', true, 2, 1, '', '', '', null, true, -1, false]);
      await switchTab(page, 'name');
      await settle(page);
      t.eq('BRW-10 switching to 名称 after the row click restore keeps the content rows and sends no request', [(await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).summary, (await viewSnapshot(page)).flatRows, (await viewSnapshot(page)).nameRows, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', '已找到 2 条匹配', 2, 0, 1, 1]);
      await pressEnter(page);
      await waitStreamCount(page, 2);
      await waitSummary(page, '找到 1 个结果', 6000);
      await waitRows(page, '.gs-name-row', 1, 4000);
      await settle(page);
      const rowName = await viewSnapshot(page);
      t.eq('BRW-10 Enter then searches 星舟 in the active 名称 scope, replacing the old content rows with the single name result', [
        rowName.summary, rowName.activeTab, rowName.nameRows, rowName.flatRows, (await rowsSnapshot(page))[0].label, rowName.focus,
        await page.evaluate(`location.pathname`), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[1].scope,
      ], ['找到 1 个结果', '名称', 1, 0, '打开 星舟-笔记.txt 所在目录', 'gs-input', '/.env', 2, 'name']);
    });

    // ---------- Enter during a stream always searches; whole-block and partial failures + retry ----------
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/docs/guide.md');
      await switchTab(page, 'content');
      await setProbeConfig(page, { holdAfterHits: 1 });
      await typeSearchQuery(page, '星舟');
      await enterSearch(page);
      await waitStreamCount(page, 1);
      await waitLatestHeld(page, 1);
      await waitSummary(page, '已找到 1 条匹配');
      await pressEnter(page);
      await waitStreamCount(page, 2);
      await waitLatestHeld(page, 1);
      await waitSummary(page, '已找到 1 条匹配');
      const secondStream = await viewSnapshot(page);
      const secondsProbe = await readSearchProbe(page);
      t.eq('BRW-10 Enter during a held stream always submits a new search: aborts the old stream (aborts 1), calls 2, same query/scope, 已找到 1 条匹配, no navigation', [
        secondsProbe.calls.length, secondsProbe.aborts, secondsProbe.calls[1].q, secondsProbe.calls[1].scope,
        secondsProbe.streams[0].aborted, secondsProbe.streams[1].held, secondStream.summary, secondStream.flatRows, secondStream.focus,
        await page.evaluate(`location.pathname`), await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
        ...noSelection(secondStream, await rowsSnapshot(page), await windowCheck(page)),
      ], [2, 1, '星舟', 'content', true, true, '已找到 1 条匹配', 1, 'gs-input', '/docs/guide.md', true, '', '', '', null, true, -1, false]);
      await resetProbeConfig(page);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 10 条匹配', 8000);
      await waitRows(page, '.gs-flat-row', 10, 5000);
      await settle(page);
      await waitWindowStable(page);
      const done10 = await viewSnapshot(page);
      const done10Rows = await rowsSnapshot(page);
      t.eq('BRW-10 the replacement stream completes to the full 10 content lines with no selection', [done10.summary, rowLabels(done10Rows), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, ...noSelection(done10, done10Rows, await windowCheck(page))], ['找到 10 条匹配', CONTENT_ROWS.map((row) => row.label), 2, 1, '', '', '', null, true, -1, false]);

      await setProbeConfig(page, { reject: true });
      await typeSearchQuery(page, '星舟');
      await pressEnter(page);
      await resultsStateIs(page, 'failure', 4000);
      const failureView = await viewSnapshot(page);
      const failureProbe = await readSearchProbe(page);
      t.eq('BRW-10 a rejected search shows the whole-block failure state (搜索失败，请重试。, role=alert, 重试) with no results, foot or selection', [
        failureView.state, failureView.stateText, failureView.failureBlock, failureView.bodyRetry, failureView.visibleButtons,
        failureView.value, failureView.activeTab, failureView.focus, failureView.wrapHidden, failureView.footHidden,
        await page.evaluate(`document.querySelector('.gs-state-error')?.getAttribute('role')`),
        failureView.selectedId, failureView.active, failureView.ariaActiveDescendant,
        failureProbe.calls.length, failureProbe.calls[2].q, failureProbe.calls[2].scope,
      ], ['failure', '搜索失败，请重试。', true, true, ['重试'], '星舟', '内容', 'gs-input', null, true, 'alert', '', '', null, 3, '星舟', 'content']);
      await pressEscape(page);
      await overlayClosed(page);
      await reopenSearch(page);
      await resultsStateIs(page, 'failure', 4000);
      await settle(page);
      const restoredFailure = await viewSnapshot(page);
      t.eq('BRW-10 reopening restores the failed search block with 重试 and no new request or selection', [
        restoredFailure.state, restoredFailure.stateText, restoredFailure.failureBlock, restoredFailure.bodyRetry, restoredFailure.visibleButtons,
        restoredFailure.value, restoredFailure.activeTab, restoredFailure.focus, restoredFailure.footHidden,
        restoredFailure.selectedId, restoredFailure.active, restoredFailure.ariaActiveDescendant,
        (await readSearchProbe(page)).calls.length,
      ], ['failure', '搜索失败，请重试。', true, true, ['重试'], '星舟', '内容', 'gs-input', true, '', '', null, 3]);
      await typeSearchQuery(page, '');
      await realClick(page, '[data-gs-retry]');
      await settle(page);
      const emptyRetry = await viewSnapshot(page);
      t.eq('BRW-10 重试 with an empty draft clears the record and returns to the content empty state without a request', [
        emptyRetry.state, emptyRetry.stateText, emptyRetry.value, emptyRetry.activeTab, emptyRetry.failureBlock,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['empty', CONTENT_EMPTY, '', '内容', false, 3, 1]);
      await pressEscape(page);
      await overlayClosed(page);
      await reopenSearch(page);
      await settle(page);
      t.eq('BRW-10 reopening after an empty-query retry starts fresh in the default name empty state (the cleared record is not restored)', [
        (await viewSnapshot(page)).state, (await viewSnapshot(page)).stateText, (await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).value,
        (await readSearchProbe(page)).calls.length,
      ], ['empty', NAME_EMPTY, '名称', '', 3]);
      await switchTab(page, 'content');

      await setProbeConfig(page, { reject: true });
      await typeSearchQuery(page, '星舟');
      await pressEnter(page);
      await resultsStateIs(page, 'failure', 4000);
      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await realClick(page, '[data-gs-retry]');
      await waitStreamCount(page, 3);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 条匹配');
      const retryShell = await viewSnapshot(page);
      const retryShellProbe = await readSearchProbe(page);
      t.eq('BRW-10 重试 restarts the current draft in the active scope: clears rows back to 已找到 0 条匹配 with the loading row and focus in the input', [
        retryShellProbe.calls.length, retryShellProbe.calls[4].q, retryShellProbe.calls[4].scope,
        retryShell.summary, retryShell.flatRows, retryShell.wrapHidden, retryShell.spinner, retryShell.focus, retryShell.value,
      ], [5, '星舟', 'content', '已找到 0 条匹配', 0, false, true, 'gs-input', '星舟']);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 10 条匹配', 8000);
      await waitRows(page, '.gs-flat-row', 10, 5000);
      await settle(page);
      await waitWindowStable(page);
      const retried10 = await viewSnapshot(page);
      const retried10Rows = await rowsSnapshot(page);
      t.eq('BRW-10 the retried stream completes to the same 10 content rows with no selection', [retried10.summary, rowLabels(retried10Rows), ...noSelection(retried10, retried10Rows, await windowCheck(page))], ['找到 10 条匹配', CONTENT_ROWS.map((row) => row.label), '', '', '', null, true, -1, false]);

      await resetProbeConfig(page);
      await setProbeConfig(page, { failAfterHits: 4, failMode: 'truncate' });
      await typeSearchQuery(page, '星舟');
      await pressEnter(page);
      await waitSummary(page, '已找到 4 条匹配', 6000);
      await page.waitFor(`document.querySelector('[data-gs-more-retry]')?.hidden === false && document.querySelector('[data-gs-more-wrap]')?.hidden === false`, 4000);
      await settle(page);
      const partial = await viewSnapshot(page);
      const partialRows = await rowsSnapshot(page);
      t.eq('BRW-10 a truncated content stream keeps the 4 received rows, 已找到 4 条匹配 and a failed bottom row (error icon, status, 重试) with no selection', [
        partial.state, partial.summary, partial.statusText, partial.statusErrorIcon, partial.retryHidden, partial.retryText, partial.spinner, partial.busy,
        rowLabels(partialRows), partial.flatRows, partial.selectedId, partial.active, partial.ariaActiveDescendant,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[5].q, (await readSearchProbe(page)).calls[5].scope,
      ], ['results', '已找到 4 条匹配', '搜索失败，请重试。', true, false, '重试', false, '', CONTENT_ROWS.slice(0, 4).map((row) => row.label), 4, '', '', null, 6, '星舟', 'content']);
      await pressEscape(page);
      await overlayClosed(page);
      await reopenSearch(page);
      await waitSummary(page, '已找到 4 条匹配');
      await settle(page);
      await waitWindowStable(page);
      const partialRestore = await viewSnapshot(page);
      const partialRestoreRows = await rowsSnapshot(page);
      t.eq('BRW-10 reopening restores the partial failure: 4 rows, 已找到 4 条匹配 and the failed bottom row with 重试, no new request or selection', [
        partialRestore.state, partialRestore.summary, partialRestore.statusText, partialRestore.statusErrorIcon, partialRestore.retryHidden, partialRestore.retryText,
        rowLabels(partialRestoreRows), partialRestore.focus, partialRestore.wrapHidden, partialRestore.busy,
        ...noSelection(partialRestore, partialRestoreRows, await windowCheck(page)),
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['results', '已找到 4 条匹配', '搜索失败，请重试。', true, false, '重试', CONTENT_ROWS.slice(0, 4).map((row) => row.label), 'gs-input', false, '', '', '', '', null, true, -1, false, 6, 1]);
      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await realClick(page, '[data-gs-more-retry]');
      await waitStreamCount(page, 5);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 条匹配');
      const partialRetryShell = await viewSnapshot(page);
      t.eq('BRW-10 重试 on the failed bottom row restarts from scratch: rows cleared back to 0, 已找到 0 条匹配, loading row and focus in the input', [
        partialRetryShell.summary, partialRetryShell.flatRows, partialRetryShell.wrapHidden, partialRetryShell.spinner, partialRetryShell.focus,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[6].q, (await readSearchProbe(page)).calls[6].scope,
      ], ['已找到 0 条匹配', 0, false, true, 'gs-input', 7, '星舟', 'content']);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 10 条匹配', 8000);
      await waitRows(page, '.gs-flat-row', 10, 5000);
      await settle(page);
      await waitWindowStable(page);
      const partialRetried = await viewSnapshot(page);
      const partialRetriedRows = await rowsSnapshot(page);
      t.eq('BRW-10 the retried partial failure completes with exactly the 10 fresh rows (no merged duplicates) and no selection', [rowLabels(partialRetriedRows), partialRetriedRows.length, partialRetried.summary, ...noSelection(partialRetried, partialRetriedRows, await windowCheck(page))], [CONTENT_ROWS.map((row) => row.label), 10, '找到 10 条匹配', '', '', '', null, true, -1, false]);

      await resetProbeConfig(page);
      await setProbeConfig(page, { failAfterHits: 2, failMode: 'errorEvent' });
      await typeSearchQuery(page, '星舟');
      await pressEnter(page);
      await waitSummary(page, '已找到 2 条匹配', 6000);
      await page.waitFor(`document.querySelector('[data-gs-more-retry]')?.hidden === false`, 4000);
      await settle(page);
      const errorPartial = await viewSnapshot(page);
      const errorPartialRows = await rowsSnapshot(page);
      t.eq('BRW-10 an error event after 2 hits keeps 2 rows, 已找到 2 条匹配 and the failed bottom row with no selection', [errorPartial.summary, errorPartial.statusText, errorPartial.statusErrorIcon, errorPartial.retryHidden, errorPartial.retryText, rowLabels(errorPartialRows), errorPartial.selectedId, errorPartial.active, errorPartial.ariaActiveDescendant, (await readSearchProbe(page)).calls.length], ['已找到 2 条匹配', '搜索失败，请重试。', true, false, '重试', CONTENT_ROWS.slice(0, 2).map((row) => row.label), '', '', null, 8]);
      await resetProbeConfig(page);
      await realClick(page, '[data-gs-more-retry]');
      await waitStreamCount(page, 7);
      await waitSummary(page, '找到 10 条匹配', 8000);
      await waitRows(page, '.gs-flat-row', 10, 5000);
      await settle(page);
      await waitWindowStable(page);
      const errorRetried = await viewSnapshot(page);
      const errorRetriedRows = await rowsSnapshot(page);
      t.eq('BRW-10 retrying the error-event partial failure completes with the 10 fresh rows and no selection', [(await readSearchProbe(page)).calls.length, rowLabels(errorRetriedRows), errorRetried.summary, ...noSelection(errorRetried, errorRetriedRows, await windowCheck(page))], [9, CONTENT_ROWS.map((row) => row.label), '找到 10 条匹配', '', '', '', null, true, -1, false]);

      await resetProbeConfig(page);
      await setProbeConfig(page, { failAfterHits: 2, failMode: 'network' });
      await typeSearchQuery(page, '星舟');
      await pressEnter(page);
      await waitSummary(page, '已找到 2 条匹配', 6000);
      await page.waitFor(`document.querySelector('[data-gs-more-retry]')?.hidden === false`, 4000);
      await settle(page);
      const networkView = await viewSnapshot(page);
      const networkRows = await rowsSnapshot(page);
      t.eq('BRW-10 a network failure after 2 hits keeps 2 rows, 已找到 2 条匹配 and the failed bottom row with no selection', [networkView.summary, networkView.statusText, networkView.statusErrorIcon, networkView.retryHidden, networkView.retryText, rowLabels(networkRows), networkView.selectedId, networkView.active, networkView.ariaActiveDescendant, (await readSearchProbe(page)).calls.length], ['已找到 2 条匹配', '搜索失败，请重试。', true, false, '重试', CONTENT_ROWS.slice(0, 2).map((row) => row.label), '', '', null, 10]);
      await resetProbeConfig(page);
      await realClick(page, '[data-gs-more-retry]');
      await waitStreamCount(page, 9);
      await waitSummary(page, '找到 10 条匹配', 8000);
      await waitRows(page, '.gs-flat-row', 10, 5000);
      await settle(page);
      await waitWindowStable(page);
      const networkRetried = await viewSnapshot(page);
      const networkRetriedRows = await rowsSnapshot(page);
      t.eq('BRW-10 retrying the network partial failure completes with the 10 fresh rows and no selection', [(await readSearchProbe(page)).calls.length, rowLabels(networkRetriedRows), networkRetried.summary, ...noSelection(networkRetried, networkRetriedRows, await windowCheck(page))], [11, CONTENT_ROWS.map((row) => row.label), '找到 10 条匹配', '', '', '', null, true, -1, false]);
    });
  });
}

// ---------------------------------------------------------------------------
// locate:false open mode at --max-preview: over-limit rows keep full line
// text but open the ordinary file page without a hash/locate highlight;
// --max-preview=0 restores exact #L spans and highlights; Enter always
// re-searches instead of opening the first row; rows open only by click.
// ---------------------------------------------------------------------------
async function locateFalseOpenMode(t, ctx) {
  const root = join(ctx.fixtureTempDir, 'brw10-preview-ui');
  await mkdir(join(root, 'big'), { recursive: true });
  await writeFile(join(root, 'small.txt'), 'needle small\n');
  await writeFile(join(root, 'exact.txt'), 'needle exact 123456\n');
  await writeFile(join(root, 'large.txt'), 'needle large padded line\n');
  await writeFile(join(root, 'large.md'), '# H\n\nneedle markdown line\n');
  await writeFile(join(root, 'large.html'), '<p>needle html line</p>\n');
  await writeFile(join(root, 'big/deep.txt'), 'needle deep nested line\n');
  const rows = [
    { path: 'big/deep.txt', line: 1, text: 'needle deep nested line', href: '/big/deep.txt', locate: false, file: 'deep.txt' },
    { path: 'exact.txt', line: 1, text: 'needle exact 123456', href: '/exact.txt#L1C1-6', locate: true, file: 'exact.txt' },
    { path: 'large.html', line: 1, text: '<p>needle html line</p>', href: '/large.html', locate: false, file: 'large.html' },
    { path: 'large.md', line: 3, text: 'needle markdown line', href: '/large.md', locate: false, file: 'large.md' },
    { path: 'large.txt', line: 1, text: 'needle large padded line', href: '/large.txt', locate: false, file: 'large.txt' },
    { path: 'small.txt', line: 1, text: 'needle small', href: '/small.txt#L1C1-6', locate: true, file: 'small.txt' },
  ];
  const labelFor = (row) => (row.locate ? `打开 ${row.path} 第 ${row.line} 行` : `打开 ${row.path}（仅打开文件）`);
  const titleFor = (row) => (row.locate ? row.path : `${row.path}（文件过大，仅打开文件）`);
  await withServer({ root, noSettings: true, extraArgs: ['--max-preview', '20'], unitName: 'brw10-preview-ui' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/');
      await switchTab(page, 'content');
      await typeSearchQuery(page, 'needle');
      await enterSearch(page);
      await waitSummary(page, '找到 6 条匹配', 8000);
      await waitRows(page, '.gs-flat-row', 6, 4000);
      await settle(page);
      await waitWindowStable(page);
      const view = await viewSnapshot(page);
      const previewRows = await rowsSnapshot(page);
      const win = await windowCheck(page);
      t.eq('BRW-10 --max-preview 20 rows keep full line text and right-side file/line, with locate:false rows labelled/titled as open-file-only and plain hrefs', [
        previewRows.map((row) => row.label), previewRows.map((row) => row.title), previewRows.map((row) => row.href),
        previewRows.map((row) => [row.fileName, row.lineNumber]), previewRows.map((row) => row.snippetText), previewRows.map((row) => row.marks),
        previewRows.every((row) => row.selected === 'false'), view.summary, view.listHeight, win.matches, win.total,
        ...noSelection(view, previewRows, win),
      ], [
        rows.map(labelFor), rows.map(titleFor), rows.map((row) => row.href),
        rows.map((row) => [row.file, String(row.line)]), rows.map((row) => row.text), rows.map(() => ['needle']),
        true, '找到 6 条匹配', 264, true, 6, '', '', '', null, true, -1, false,
      ]);
      await pressEnter(page);
      await waitStreamCount(page, 2);
      await waitSummary(page, '找到 6 条匹配', 8000);
      await settle(page);
      await waitWindowStable(page);
      const reSearch = await page.evaluate(`(() => ({ sourceLite: document.body.dataset.sourceLite || '', pathname: location.pathname, search: location.search, hash: location.hash, overlay: Boolean(document.querySelector('[data-gs-overlay]')), targets: document.querySelectorAll('.source-target-line').length }))()`);
      t.eq('BRW-10 Enter on a content result re-searches the same query instead of opening the first (locate:false) row and stays in the overlay', [reSearch.pathname, reSearch.search, reSearch.hash, reSearch.overlay, reSearch.sourceLite, reSearch.targets, (await readSearchProbe(page)).calls.length, (await viewSnapshot(page)).flatRows, (await readSearchProbe(page)).calls[1].q, ...noSelection(await viewSnapshot(page), await rowsSnapshot(page), await windowCheck(page))], ['/', '', '', true, '', 0, 2, 6, 'needle', '', '', '', null, true, -1, false]);
      await realClick(page, `a.gs-flat-row[aria-label='打开 large.txt（仅打开文件）']`);
      const largeTxtJump = await page.waitFor(`location.pathname === '/large.txt' && location.search === '' && location.hash === '' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && document.documentElement.dataset.islandsReady === 'ready' && !document.querySelector('[data-loading-overlay]') && Boolean(document.querySelector('.source-wrap'))`, 8000);
      const largeTxt = await page.evaluate(`(() => ({ sourceLite: document.body.dataset.sourceLite || '', targets: document.querySelectorAll('.source-target-line').length, matches: document.querySelectorAll('.source-target-match').length }))()`);
      t.eq('BRW-10 clicking the locate:false large.txt row opens the ordinary file page with no hash, no locate highlight and the lightweight source page', [largeTxtJump, largeTxt.sourceLite, largeTxt.targets, largeTxt.matches, await page.evaluate(`location.search + location.hash`)], [true, '1', 0, 0, '']);
      await reopenSearch(page);
      await waitSummary(page, '找到 6 条匹配');
      await settle(page);
      await waitWindowStable(page);
      const afterLarge = await viewSnapshot(page);
      const afterLargeRows = await rowsSnapshot(page);
      t.eq('BRW-10 reopening after opening a locate:false row restores the 6 result rows without a new request or selection', [afterLarge.state, afterLarge.summary, afterLarge.flatRows, afterLarge.value, afterLarge.activeTab, afterLarge.scrollTop, (await readSearchProbe(page)).calls.length, rowLabels(afterLargeRows), ...noSelection(afterLarge, afterLargeRows, await windowCheck(page))], ['results', '找到 6 条匹配', 6, 'needle', '内容', 0, 2, rows.map(labelFor), '', '', '', null, true, -1, false]);
      await realClick(page, `a.gs-flat-row[aria-label='打开 large.md（仅打开文件）']`);
      const largeMdJump = await page.waitFor(`location.pathname === '/large.md' && location.search === '' && location.hash === '' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && Boolean(document.querySelector('.source-wrap')) && !document.querySelector('[data-loading-overlay]')`, 8000);
      const largeMd = await page.evaluate(`(() => ({ targets: document.querySelectorAll('.source-target-line').length, matches: document.querySelectorAll('.source-target-match').length, sourceLite: document.body.dataset.sourceLite || '' }))()`);
      t.eq('BRW-10 clicking the locate:false large.md row opens the ordinary file page as a lightweight source page without raw/hash or locate highlight', [largeMdJump, largeMd.targets, largeMd.matches, largeMd.sourceLite, await page.evaluate(`location.search + location.hash`)], [true, 0, 0, '1', '']);
      await reopenSearch(page);
      await waitSummary(page, '找到 6 条匹配');
      await settle(page);
      t.eq('BRW-10 reopening after the Markdown row restores the same 6 rows and sends no request', [(await viewSnapshot(page)).state, (await viewSnapshot(page)).flatRows, (await readSearchProbe(page)).calls.length], ['results', 6, 2]);
      await realClick(page, `a.gs-flat-row[aria-label='打开 small.txt 第 1 行']`);
      await page.waitFor(`location.pathname === '/small.txt' && location.hash === '#L1C1-6' && Boolean(document.querySelector('.source-wrap')) && document.documentElement.dataset.islandsReady === 'ready' && !document.querySelector('[data-loading-overlay]')`, 8000);
      await page.waitFor(`document.querySelectorAll('.source-target-match').length === 1`, 4000);
      const smallTarget = await page.evaluate(`(() => { const band = document.querySelector('.source-target-line'); const mark = document.querySelector('.source-target-match'); const line = document.getElementById('L1'); const b = band?.getBoundingClientRect(); const l = line?.getBoundingClientRect(); return { sourceLite: document.body.dataset.sourceLite || '', targets: document.querySelectorAll('.source-target-line').length, matches: document.querySelectorAll('.source-target-match').length, bandH: b ? Math.round(b.height) : 0, aligned: Boolean(b && l && Math.abs(b.top - l.top) <= 1), markVisible: Boolean(mark && mark.getBoundingClientRect().width > 0) }; })()`);
      t.eq('BRW-10 clicking an under-limit small.txt row still opens the source page at #L1C1-6 with a 21px band and a rendered needle highlight (not lightweight)', [smallTarget.sourceLite, smallTarget.targets, smallTarget.matches, smallTarget.bandH, smallTarget.aligned, smallTarget.markVisible], ['', 1, 1, 21, true, true]);
    });
  });
  const allRows = rows.map((row) => ({ ...row, locate: true, href: row.path === 'large.html' ? '/large.html?raw=1#L1C4-9' : row.path === 'large.md' ? '/large.md?raw=1#L3C1-6' : row.path === 'big/deep.txt' ? '/big/deep.txt#L1C1-6' : row.path === 'large.txt' ? '/large.txt#L1C1-6' : row.href }));
  await withServer({ root, noSettings: true, extraArgs: ['--max-preview', '0'], unitName: 'brw10-preview-all' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/');
      await switchTab(page, 'content');
      await typeSearchQuery(page, 'needle');
      await enterSearch(page);
      await waitSummary(page, '找到 6 条匹配', 8000);
      await waitRows(page, '.gs-flat-row', 6, 4000);
      await settle(page);
      await waitWindowStable(page);
      const view = await viewSnapshot(page);
      const allPreviewRows = await rowsSnapshot(page);
      t.eq('BRW-10 --max-preview=0 means every row locates: exact #L (or ?raw=1) hrefs, line labels and full-path titles, no selection', [
        allPreviewRows.map((row) => row.href), allPreviewRows.map((row) => row.label), allPreviewRows.map((row) => row.title),
        ...noSelection(view, allPreviewRows, await windowCheck(page)),
      ], [allRows.map((row) => row.href), allRows.map((row) => `打开 ${row.path} 第 ${row.line} 行`), allRows.map((row) => row.path), '', '', '', null, true, -1, false]);
      await realClick(page, `a.gs-flat-row[aria-label='打开 large.txt 第 1 行']`);
      await page.waitFor(`location.pathname === '/large.txt' && location.hash === '#L1C1-6' && Boolean(document.querySelector('.source-wrap')) && document.documentElement.dataset.islandsReady === 'ready' && !document.querySelector('[data-loading-overlay]')`, 8000);
      await page.waitFor(`document.querySelectorAll('.source-target-match').length === 1`, 4000);
      const allTarget = await page.evaluate(`(() => { const band = document.querySelector('.source-target-line'); const mark = document.querySelector('.source-target-match'); const line = document.getElementById('L1'); const b = band?.getBoundingClientRect(); const l = line?.getBoundingClientRect(); return { sourceLite: document.body.dataset.sourceLite || '', targets: document.querySelectorAll('.source-target-line').length, matches: document.querySelectorAll('.source-target-match').length, bandH: b ? Math.round(b.height) : 0, aligned: Boolean(b && l && Math.abs(b.top - l.top) <= 1), markVisible: Boolean(mark && mark.getBoundingClientRect().width > 0) }; })()`);
      t.eq('BRW-10 clicking large.txt under --max-preview=0 opens #L1C1-6 with the 21px locate band and a rendered needle highlight (not lightweight)', [allTarget.sourceLite, allTarget.targets, allTarget.matches, allTarget.bandH, allTarget.aligned, allTarget.markVisible], ['', 1, 1, 21, true, true]);
    });
  });
}

// ---------------------------------------------------------------------------
// 2,400-row content scale: 120 files × 20 matching lines render only the
// viewport ±6 window (list height 105,600px), jump to a middle window, and the
// same list switches to 120 name rows on the next explicit Enter.
// ---------------------------------------------------------------------------
async function domScale(t, ctx) {
  const root = join(ctx.fixtureTempDir, 'brw10-scale');
  await mkdir(root, { recursive: true });
  const writes = [];
  for (let i = 0; i < 120; i += 1) {
    const name = `scale-${String(i).padStart(3, '0')}.txt`;
    const text = Array.from({ length: 20 }, (_, j) => `scale needle ${i}-${j}`).join('\n') + '\n';
    writes.push(writeFile(join(root, name), text));
  }
  await Promise.all(writes);
  await withServer({ root, unitName: 'brw10-scale' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/');
      await switchTab(page, 'content');
      await typeSearchQuery(page, 'scale needle');
      await settle(page);
      t.eq('BRW-10 typing the scale query sends no request until Enter', [(await viewSnapshot(page)).state, (await readSearchProbe(page)).calls.length], ['empty', 0]);
      await enterSearch(page);
      await waitSummary(page, '找到 2400 条匹配', 15000);
      await settle(page);
      await waitWindowStable(page);
      const top = await viewSnapshot(page);
      const topWindow = await windowCheck(page);
      const topRows = await rowsSnapshot(page);
      t.eq('BRW-10 2,400 content rows render only a small viewport ±6 window (list height 105,600px) with no selection', [
        top.summary, top.flatRows, top.listHeight, top.listInlineHeight, topWindow.total, topWindow.matches, topWindow.count,
        topRows.length, topRows[0].id, topRows[0].label, topRows[0].snippetText, topRows[0].marks, topRows[0].selected,
        topWindow.hasSelectedRow, topWindow.activeDescendant, top.rowH,
      ], ['找到 2400 条匹配', topWindow.count, 105600, '105600px', 2400, true, topWindow.count, topWindow.count, 'gs-opt-1', '打开 scale-000.txt 第 1 行', 'scale needle 0-0', ['scale needle'], 'false', false, '', 44]);
      await scrollBodyTo(page, 300 * 44);
      const midWindow = await windowCheck(page);
      const midRows = await rowsSnapshot(page);
      const midRow = midRows.find((row) => row.id === 'gs-opt-301');
      t.eq('BRW-10 scrolling to 300 × 44 renders the middle window: gs-opt-301 = scale-015.txt line 1, gs-opt-1 gone, no selection', [
        midWindow.matches, midWindow.total, midWindow.scrollTop, midWindow.actual.includes(0), midRow?.label, midRow?.snippetText, midRow?.lineNumber,
        (await viewSnapshot(page)).flatRows, midWindow.hasSelectedRow, midWindow.activeDescendant,
      ], [true, 2400, 300 * 44, false, '打开 scale-015.txt 第 1 行', 'scale needle 15-0', '1', midWindow.count, false, '']);
      await scrollBodyToBottom(page);
      const bottomWindow = await windowCheck(page);
      const bottomRows = await rowsSnapshot(page);
      const last = bottomRows[bottomRows.length - 1];
      t.eq('BRW-10 scrolling the 2,400-row content list to the bottom renders gs-opt-2400 = scale-119.txt line 20 and drops gs-opt-1', [
        bottomWindow.matches, bottomWindow.total, last.id, last.label, last.snippetText, bottomWindow.actual.includes(0),
        bottomWindow.hasSelectedRow, bottomWindow.activeDescendant,
      ], [true, 2400, 'gs-opt-2400', '打开 scale-119.txt 第 20 行', 'scale needle 119-19', false, false, '']);
      await switchTab(page, 'name');
      await settle(page);
      const nameDraft = await viewSnapshot(page);
      t.eq('BRW-10 switching to 名称 after 2,400 content hits keeps the old content rows/active mismatch and sends no request or abort', [nameDraft.activeTab, nameDraft.summary, nameDraft.listHeight, nameDraft.flatRows, nameDraft.nameRows, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['名称', '找到 2400 条匹配', 105600, bottomWindow.count, 0, 1, 0]);
      await typeSearchQuery(page, 'scale-');
      await settle(page);
      t.eq('BRW-10 typing scale- over the old content results sends no request and keeps the list', [(await viewSnapshot(page)).summary, (await viewSnapshot(page)).flatRows, (await readSearchProbe(page)).calls.length], ['找到 2400 条匹配', bottomWindow.count, 1]);
      await pressEnter(page);
      await waitStreamCount(page, 2);
      await waitSummary(page, '找到 120 个结果', 10000);
      await settle(page);
      await waitWindowStable(page);
      const nameTop = await viewSnapshot(page);
      const nameTopWindow = await windowCheck(page);
      const nameTopRows = await rowsSnapshot(page);
      t.eq('BRW-10 the next explicit Enter aborts nothing live and renders 120 windowed name rows (list height 5,280px) with no selection', [
        nameTop.summary, nameTop.activeTab, nameTop.listHeight, nameTop.listInlineHeight, nameTop.nameRows, nameTop.flatRows, nameTop.scrollTop,
        nameTopWindow.total, nameTopWindow.matches, nameTopRows[0].id, nameTopRows[0].label, nameTopRows[0].href, nameTopRows[0].title,
        ...noSelection(nameTop, nameTopRows, nameTopWindow), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['找到 120 个结果', '名称', 5280, '5280px', nameTopWindow.count, 0, 0, 120, true, 'gs-opt-1', '打开 scale-000.txt 所在目录', '/', 'scale-000.txt', '', '', '', null, true, -1, false, 2, 0]);
      await scrollBodyToBottom(page);
      const nameBottomWindow = await windowCheck(page);
      const nameBottomRows = await rowsSnapshot(page);
      const nameLast = nameBottomRows[nameBottomRows.length - 1];
      t.eq('BRW-10 scrolling the 120 name rows to the bottom renders gs-opt-120 = scale-119.txt and drops gs-opt-1, with no selection', [
        nameBottomWindow.matches, nameBottomWindow.total, nameLast.id, nameLast.label, nameLast.dataGsPath, nameLast.href,
        nameBottomWindow.actual.includes(0), nameBottomWindow.hasSelectedRow, nameBottomWindow.activeDescendant,
      ], [true, 120, 'gs-opt-120', '打开 scale-119.txt 所在目录', 'scale-119.txt', '/', false, false, '']);
    });
  });
}

// ---------------------------------------------------------------------------
// Fixed three-column content layout: snippet 1fr + file column + line column
// with fixed gaps/padding (desktop 220/56/16, mobile 104/40/8). Column widths
// and boundaries stay identical across different file-name lengths and line
// numbers 1/250/1000, long names ellipsize with the full path in title, and
// arrow keys never select a row or change column geometry.
// ---------------------------------------------------------------------------
async function columnLayout(t, ctx) {
  const root = join(ctx.fixtureTempDir, 'brw10-columns');
  await mkdir(root, { recursive: true });
  const longName = 'this-is-a-very-long-file-name-that-must-ellipsize-in-the-fixed-file-column.txt';
  const aLines = Array.from({ length: 250 }, (_, index) => (index === 0 ? 'colhit alpha one' : index === 249 ? 'colhit alpha 250' : `filler a ${index + 1}`));
  const bLines = Array.from({ length: 1000 }, (_, index) => (index === 0 ? 'colhit bravo one' : index === 999 ? 'colhit bravo 1000' : `filler b ${index + 1}`));
  await writeFile(join(root, 'a.txt'), aLines.join('\n') + '\n');
  await writeFile(join(root, 'b.txt'), bLines.join('\n') + '\n');
  await writeFile(join(root, longName), 'colhit long file name\n');
  const labels = ['打开 a.txt 第 1 行', '打开 a.txt 第 250 行', '打开 b.txt 第 1 行', '打开 b.txt 第 1000 行', `打开 ${longName} 第 1 行`];
  const fileTexts = ['a.txt', 'a.txt', 'b.txt', 'b.txt', longName];
  const lineTexts = ['1', '250', '1', '1000', '1'];
  const snippetTexts = ['colhit alpha one', 'colhit alpha 250', 'colhit bravo one', 'colhit bravo 1000', 'colhit long file name'];
  const columnMetrics = (page) => page.evaluate(`(() => {
    const list = document.querySelector('.gs-list');
    const listStyle = getComputedStyle(list);
    const px = (value) => Math.round(Number.parseFloat(value) * 10) / 10;
    const rect = (el) => { const r = el.getBoundingClientRect(); return { left: px(r.left), right: px(r.right), top: px(r.top), bottom: px(r.bottom), width: px(r.width), height: px(r.height) }; };
    const body = document.querySelector('.gs-body');
    return {
      rowH: listStyle.getPropertyValue('--gs-flat-row-h').trim(),
      fileCol: listStyle.getPropertyValue('--gs-flat-file-col').trim(),
      lineCol: listStyle.getPropertyValue('--gs-flat-line-col').trim(),
      colGap: listStyle.getPropertyValue('--gs-flat-col-gap').trim(),
      innerWidth, scrollWidth: document.documentElement.scrollWidth,
      bodyOverflow: body.scrollWidth > body.clientWidth + 1,
      listOverflow: list.scrollWidth > list.clientWidth + 1,
      rows: Array.from(document.querySelectorAll('.gs-flat-row')).map((row) => {
        const style = getComputedStyle(row);
        const snippet = row.querySelector('.gs-snippet');
        const file = row.querySelector('.gs-file-name');
        const line = row.querySelector('.gs-line-number');
        const meta = row.querySelector('.gs-meta');
        const fileStyle = getComputedStyle(file);
        const lineStyle = getComputedStyle(line);
        return {
          id: row.id, label: row.getAttribute('aria-label'), title: row.getAttribute('title'), href: row.getAttribute('href'), selected: row.getAttribute('aria-selected'),
          row: rect(row), snippet: rect(snippet), file: rect(file), line: rect(line),
          grid: style.gridTemplateColumns, gap: style.columnGap, padL: style.paddingLeft, padR: style.paddingRight,
          metaDisplay: getComputedStyle(meta).display,
          fileAlign: fileStyle.textAlign, lineAlign: lineStyle.textAlign,
          fileOverflow: fileStyle.overflow, fileEllipsis: fileStyle.textOverflow, fileWhiteSpace: fileStyle.whiteSpace, lineWhiteSpace: lineStyle.whiteSpace,
          fileScrollWidth: file.scrollWidth, fileClientWidth: file.clientWidth,
          lineScrollWidth: line.scrollWidth, lineClientWidth: line.clientWidth,
          snippetText: snippet.textContent, marks: Array.from(snippet.querySelectorAll('mark')).map((mark) => mark.textContent), fileText: file.textContent, lineText: line.textContent,
        };
      }),
    };
  })()`);
  const spread = (values) => Math.max(...values) - Math.min(...values);
  const close = (left, right, tolerance = 0.6) => Math.abs(left - right) <= tolerance;
  const pxTokens = (grid) => grid.match(/-?\d+(?:\.\d+)?px/g) || [];
  const fixedColumns = (metrics) => metrics.rows.map((row) => pxTokens(row.grid).slice(-2));
  await withServer({ root, unitName: 'brw10-columns' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/');
      await switchTab(page, 'content');
      await typeSearchQuery(page, 'colhit');
      await enterSearch(page);
      await waitSummary(page, '找到 5 条匹配', 8000);
      await waitRows(page, '.gs-flat-row', 5, 4000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const m = await columnMetrics(page);
      const cols = fixedColumns(m);
      const snippetWidths = m.rows.map((row) => row.snippet.width);
      const expectedSnippet = m.rows[0].row.width - 18 - 16 - 220 - 56 - 2 * 16;
      t.eq('BRW-10 desktop content rows use fixed 220px file / 56px line columns with a 16px gap and 18/16 padding (44px row height)', [
        m.rowH, m.fileCol, m.lineCol, m.colGap,
        m.rows.length, m.rows.map((row) => row.id), m.rows.map((row) => row.label), m.rows.map((row) => row.row.height),
        cols.every((tokens) => tokens.length === 2), cols.map((tokens) => tokens[0]), cols.map((tokens) => tokens[1]),
        m.rows.map((row) => row.gap), m.rows.map((row) => row.padL), m.rows.map((row) => row.padR),
        m.rows.map((row) => row.metaDisplay), m.rows.map((row) => row.selected),
        m.rows.every((row) => close(row.file.width, 220) && close(row.line.width, 56)),
        m.rows.every((row) => close(row.snippet.width, expectedSnippet)),
      ], [
        '44px', '220px', '56px', '16px',
        5, ['gs-opt-1', 'gs-opt-2', 'gs-opt-3', 'gs-opt-4', 'gs-opt-5'], labels, [44, 44, 44, 44, 44],
        true, Array(5).fill('220px'), Array(5).fill('56px'),
        Array(5).fill('16px'), Array(5).fill('18px'), Array(5).fill('16px'),
        Array(5).fill('contents'), Array(5).fill('false'), true, true,
      ]);
      t.eq('BRW-10 the snippet column keeps one width across different file-name lengths and line numbers (1/250/1000), with aligned column boundaries', [
        m.rows.map((row) => row.fileText), m.rows.map((row) => row.lineText), m.rows.map((row) => row.snippetText), m.rows.map((row) => row.marks),
        spread(snippetWidths) <= 0.6, snippetWidths.every((width) => close(width, expectedSnippet)),
        spread(m.rows.map((row) => row.snippet.left)) <= 0.5, spread(m.rows.map((row) => row.snippet.right)) <= 0.5,
        spread(m.rows.map((row) => row.file.left)) <= 0.5, spread(m.rows.map((row) => row.file.right)) <= 0.5,
        spread(m.rows.map((row) => row.line.left)) <= 0.5, spread(m.rows.map((row) => row.line.right)) <= 0.5,
        m.rows.every((row) => close(row.snippet.left, row.row.left + 18)),
        m.rows.every((row) => close(row.file.left, row.snippet.right + 16) && close(row.line.left, row.file.right + 16) && close(row.line.right, row.row.right - 16)),
        m.rows.map((row) => row.fileAlign), m.rows.map((row) => row.lineAlign),
        m.rows.map((row) => row.fileWhiteSpace), m.rows.map((row) => row.lineWhiteSpace),
      ], [
        fileTexts, lineTexts, snippetTexts, Array(5).fill(['colhit']),
        true, true, true, true, true, true, true, true, true, true,
        Array(5).fill('right'), Array(5).fill('right'), Array(5).fill('nowrap'), Array(5).fill('nowrap'),
      ]);
      t.eq('BRW-10 long file names use ellipsis in the fixed 220px column while the row title keeps the full path; line numbers 1/250/1000 fit', [
        m.rows[4].fileOverflow, m.rows[4].fileEllipsis, m.rows[4].fileScrollWidth > m.rows[4].fileClientWidth,
        m.rows[4].title, m.rows[4].label, m.rows[4].href, m.rows[4].selected,
        m.rows.every((row) => row.lineScrollWidth <= row.lineClientWidth + 1),
      ], ['hidden', 'ellipsis', true, longName, labels[4], `/${longName}#L1C1-6`, 'false', true]);
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      await sendKey(page, 'ArrowDown', 'ArrowDown', 40);
      await sendKey(page, 'ArrowUp', 'ArrowUp', 38);
      await settle(page);
      const afterArrows = await columnMetrics(page);
      const arrowView = await viewSnapshot(page);
      t.eq('BRW-10 ArrowDown/ArrowUp do not select a row, set aria-activedescendant, send a request or change the fixed column geometry', [
        arrowView.selectedId, arrowView.selectedLabel, arrowView.active, arrowView.ariaActiveDescendant,
        afterArrows.rows.every((row) => row.selected === 'false'), arrowView.focus, arrowView.summary,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
        afterArrows.rows.map((row) => row.grid).join('|') === m.rows.map((row) => row.grid).join('|'),
        afterArrows.rows.every((row, index) => close(row.file.left, m.rows[index].file.left) && close(row.line.left, m.rows[index].line.left) && close(row.snippet.width, m.rows[index].snippet.width)),
      ], ['', '', '', null, true, 'gs-input', '找到 5 条匹配', 1, 0, true, true]);

      await page.setViewport(390, 844);
      await page.waitFor(`innerWidth === 390`, 2000);
      await settle(page);
      await waitWindowStable(page);
      const mobile = await columnMetrics(page);
      const mobileCols = fixedColumns(mobile);
      const mobileSnippet = mobile.rows.map((row) => row.snippet.width);
      const expectedMobileSnippet = mobile.rows[0].row.width - 12 - 10 - 104 - 40 - 2 * 8;
      t.eq('BRW-10 at 390px content rows use 48px rows and fixed 104px file / 40px line columns with an 8px gap and 12/10 padding', [
        mobile.rowH, mobile.fileCol, mobile.lineCol, mobile.colGap,
        mobile.rows.length, mobile.rows.map((row) => row.row.height),
        mobileCols.length === 5 && mobileCols.every((tokens) => tokens.length === 2), mobileCols.map((tokens) => tokens[0]), mobileCols.map((tokens) => tokens[1]),
        mobile.rows.map((row) => row.gap), mobile.rows.map((row) => row.padL), mobile.rows.map((row) => row.padR),
        mobile.rows.map((row) => row.metaDisplay),
        mobile.rows.every((row) => close(row.file.width, 104) && close(row.line.width, 40)),
        mobile.rows.every((row) => close(row.snippet.width, expectedMobileSnippet)),
        spread(mobileSnippet) <= 0.6,
        mobile.rows.every((row) => close(row.file.left, row.snippet.right + 8) && close(row.line.left, row.file.right + 8) && close(row.line.right, row.row.right - 10) && close(row.snippet.left, row.row.left + 12)),
        spread(mobile.rows.map((row) => row.file.left)) <= 0.5, spread(mobile.rows.map((row) => row.line.left)) <= 0.5,
      ], [
        '48px', '104px', '40px', '8px',
        5, [48, 48, 48, 48, 48],
        true, Array(5).fill('104px'), Array(5).fill('40px'),
        Array(5).fill('8px'), Array(5).fill('12px'), Array(5).fill('10px'),
        Array(5).fill('contents'), true, true, true, true, true, true,
      ]);
      t.eq('BRW-10 at 390px long file names ellipsize in the 104px column with the full path in title, line numbers fit, rows stay inside the sheet and no row is selected', [
        mobile.rows[4].fileOverflow, mobile.rows[4].fileEllipsis, mobile.rows[4].fileScrollWidth > mobile.rows[4].fileClientWidth,
        mobile.rows[4].title, mobile.rows[4].label,
        mobile.rows.every((row) => row.lineScrollWidth <= row.lineClientWidth + 1),
        mobile.rows.map((row) => row.lineText),
        mobile.scrollWidth, mobile.innerWidth, mobile.bodyOverflow, mobile.listOverflow,
        mobile.rows.every((row) => row.row.left >= -0.5 && row.row.right <= mobile.innerWidth + 0.5),
        mobile.rows.every((row) => row.snippet.width > 0 && row.selected === 'false'),
        (await viewSnapshot(page)).ariaActiveDescendant,
      ], [
        'hidden', 'ellipsis', true, longName, labels[4], true, lineTexts,
        390, 390, false, false, true, true, null,
      ]);
    });
  });
}

// ---------------------------------------------------------------------------
// Mobile 390: the held content stream keeps the 48px rows, loading row and
// 32×40 search button inside the full-screen sheet with no selection/overflow.
// ---------------------------------------------------------------------------
async function mobileStreaming(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'brw10-stream-mobile' }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await openSearchAt(page, server, '/docs/guide.md');
      await setProbeConfig(page, { holdAfterHits: 2 });
      await switchTab(page, 'content');
      await typeSearchQuery(page, '星舟');
      await settle(page);
      t.eq('BRW-10 at 390px typing the content query sends no request', [(await viewSnapshot(page)).state, (await readSearchProbe(page)).calls.length], ['empty', 0]);
      await enterSearch(page);
      await waitStreamCount(page, 1);
      await waitLatestHeld(page, 2);
      await waitSummary(page, '已找到 2 条匹配');
      await waitWindowStable(page);
      const streaming = await viewSnapshot(page);
      const streamingWindow = await windowCheck(page);
      const layout = await page.evaluate(`(() => { const overlay = document.querySelector('.gs-overlay').getBoundingClientRect(); const dialog = document.querySelector('.gs-dialog').getBoundingClientRect(); const list = document.querySelector('.gs-list'); const body = document.querySelector('.gs-body'); const wrap = document.querySelector('.gs-more-wrap').getBoundingClientRect(); const field = document.querySelector('.gs-field').getBoundingClientRect(); const submit = document.querySelector('.gs-submit').getBoundingClientRect(); return { overlay: [Math.round(overlay.width), Math.round(overlay.height)], dialog: [Math.round(dialog.width), Math.round(dialog.height)], scrollWidth: document.documentElement.scrollWidth, innerWidth, bodyOverflow: body.scrollWidth > body.clientWidth + 1, listOverflow: list.scrollWidth > list.clientWidth + 1, wrap: [Math.round(wrap.left), Math.round(wrap.top), Math.round(wrap.right), Math.round(wrap.bottom)], submit: [Math.round(submit.width), Math.round(submit.height)], submitInside: submit.left >= field.left - 0.5 && submit.right <= field.right + 0.5, foot: getComputedStyle(document.querySelector('.gs-foot')).display }; })()`);
      t.eq('BRW-10 at 390px the held content stream shows 48px rows, list height 96, the fixed loading row inside the full-screen sheet and the 32×40 search button, with no selection or overflow', [
        streaming.state, streaming.summary, streaming.flatRows, streaming.rowH, streaming.listHeight, streaming.listInlineHeight,
        streaming.wrapHidden, streaming.spinner, streaming.statusText, streaming.footHidden,
        ...noSelection(streaming, await rowsSnapshot(page), streamingWindow),
        layout.overlay, layout.dialog, layout.scrollWidth, layout.innerWidth, layout.bodyOverflow, layout.listOverflow,
        layout.wrap[0] >= 0 && layout.wrap[2] <= 390 && layout.wrap[1] >= 0 && layout.wrap[3] <= 844, layout.submit, layout.submitInside, layout.foot,
      ], ['results', '已找到 2 条匹配', 2, 48, 96, '96px', false, true, '正在搜索…', false, '', '', '', null, true, -1, false, [390, 844], [390, 844], 390, 390, false, false, true, [32, 40], true, 'none']);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 10 条匹配', 8000);
      await waitRows(page, '.gs-flat-row', 10, 5000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const done = await viewSnapshot(page);
      const doneWindow = await windowCheck(page);
      t.eq('BRW-10 at 390px the completed stream uses 48px rows (list height 480), hides the loading row and selects nothing', [done.summary, done.rowH, done.listHeight, done.listInlineHeight, done.flatRows, done.wrapHidden, doneWindow.matches, doneWindow.total, ...noSelection(done, await rowsSnapshot(page), doneWindow)], ['找到 10 条匹配', 48, 480, '480px', doneWindow.count, true, true, 10, '', '', '', null, true, -1, false]);
      await realClick(page, '[data-gs-close]');
      t.eq('BRW-10 the mobile close button dismisses the sheet', await overlayClosed(page), true);
    });
  });
}

export async function runBrw10Stream(t, ctx) {
  await explicitSubmitLifecycle(t, ctx);
  await windowingAndRestore(t, ctx);
  await interruptionAndFailures(t, ctx);
  await locateFalseOpenMode(t, ctx);
  await domScale(t, ctx);
  await columnLayout(t, ctx);
  await mobileStreaming(t, ctx);
}
