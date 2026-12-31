// BRW-10: streaming line-level search UI, windowed flat/name lists (viewport
// ±6 + selected row), append-not-push, interruption, data-snapshot restore,
// whole-block/partial failure, full-restart retry, locate:false open mode and
// mobile row heights in real Chrome.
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
  ['中文 目录/说明.md', 3, '星舟 中文路径', '/中文%20目录/说明.md?raw=1#L3C1-2'],
].map(([path, line, text, href]) => ({ path, line, text, href, label: `打开 ${path} 第 ${line} 行`, fileName: path.slice(path.lastIndexOf('/') + 1) }));

const waitSummary = (page, text, timeout = 5000) => page.waitFor(`document.querySelector('.gs-summary')?.textContent === ${JSON.stringify(text)}`, timeout);
const waitStreamCount = (page, count, timeout = 5000) => page.waitFor(`(window.__searchProbe?.streams.length || 0) === ${count}`, timeout);
const waitLatestHeld = (page, hits, timeout = 5000) => page.waitFor(`(() => { const list = window.__searchProbe?.streams || []; const s = list[list.length - 1]; return Boolean(s) && s.held === true && s.holdAt === ${hits} && s.hitsDelivered === ${hits}; })()`, timeout);
const waitAbortsAtLeast = (page, count, timeout = 2000) => page.waitFor(`(window.__searchProbe?.aborts || 0) >= ${count}`, timeout);
const waitRows = (page, selector, count, timeout = 5000) => page.waitFor(`document.querySelectorAll(${JSON.stringify(selector)}).length === ${count}`, timeout);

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

async function arrowDownTimes(page, times) {
  await page.evaluate(`document.getElementById('gs-input')?.focus()`);
  for (let index = 0; index < times; index += 1) await sendKey(page, 'ArrowDown', 'ArrowDown', 40);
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

const rowLabels = (rows) => rows.map((row) => row.label);
const firstMatchHref = (base, line, text, query) => {
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  const start = Array.from(text.slice(0, index)).length + 1;
  const end = start + Array.from(query).length - 1;
  return `${base}#L${line}C${start}-${end}`;
};

// ---------------------------------------------------------------------------
// Streaming lifecycle: shell, 已找到 N 条匹配 growth, one hit per line, 0-hit
// stream vs finished no-results, and the content window formula.
// ---------------------------------------------------------------------------
async function streamingLifecycle(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'brw10-stream-ui' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/docs/guide.md');
      await setProbeConfig(page, { holdAfterHits: 0 });
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await typeSearchQuery(page, '星舟');
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 条匹配');
      const zero = await viewSnapshot(page);
      t.eq('BRW-10 streaming starts as a normal results list with 已找到 0 条匹配, fixed loading row and no whole-block loading/stop button', [
        zero.state, zero.summary, zero.wrapHidden, zero.wrapInBody, zero.bodyBeforeWrap, zero.wrapBeforeFoot,
        zero.spinner, zero.statusText, zero.statusHidden, zero.busy, zero.wholeLoading, zero.stateCount,
        zero.noResults, zero.failureBlock, zero.hasStopButton, zero.hasContinueButton, zero.footHidden,
        zero.rowCount, zero.flatRows, zero.value, zero.focus, zero.visibleButtons, zero.retryHidden,
      ], ['results', '已找到 0 条匹配', false, false, true, true, true, '正在搜索…', false, 'true', false, 0, false, false, false, false, false, 0, 0, '星舟', 'gs-input', [], true]);

      // Release hits one by one: each line hit appends as its own flat row.
      await releaseProbeHits(page, 0, 1);
      await waitSummary(page, '已找到 1 条匹配');
      await waitRows(page, '.gs-flat-row', 1, 3000);
      const one = await viewSnapshot(page);
      const oneRows = await rowsSnapshot(page);
      const oneWindow = await windowCheck(page);
      t.eq('BRW-10 the first streamed line hit renders one flat row with 已找到 1 条匹配 and the fixed loading row still visible', [
        one.summary, one.flatRows, one.groups, one.optionCount, one.rowIds, one.selectedId, one.selectedLabel, one.active,
        one.wrapHidden, one.statusText, one.busy, one.listHeight, one.listInlineHeight, one.rowH,
        oneRows[0].label, oneRows[0].snippetText, oneRows[0].marks, oneRows[0].fileName, oneRows[0].lineNumber,
        oneWindow.matches, oneWindow.total, oneWindow.actual, oneWindow.selectedInDom,
      ], ['已找到 1 条匹配', 1, 0, 1, ['gs-opt-1'], '', '', '', false, '正在搜索…', 'true', 44, '44px', 44, '打开 .env 第 1 行', 'SAMPLE_SEARCH=星舟', ['星舟'], '.env', '1', true, 1, [0], false]);

      await releaseProbeHits(page, 0, 1);
      await waitSummary(page, '已找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 3000);
      const two = await viewSnapshot(page);
      const twoRows = await rowsSnapshot(page);
      const twoWindow = await windowCheck(page);
      t.eq('BRW-10 the second line hit appends below the first without moving the selection or scrollTop', [
        rowLabels(twoRows), two.selectedId, two.active, two.scrollTop, two.summary, two.listHeight, two.listInlineHeight,
        twoWindow.matches, twoWindow.total, twoWindow.actual, two.rowIds,
      ].map((value) => value), [
        CONTENT_ROWS.slice(0, 2).map((row) => row.label), '', '', 0, '已找到 2 条匹配', 88, '88px', true, 2, [0, 1], ['gs-opt-1', 'gs-opt-2'],
      ]);

      await releaseProbeHits(page, 0, 5);
      await waitSummary(page, '已找到 7 条匹配');
      await waitRows(page, '.gs-flat-row', 7, 3000);
      const seven = await viewSnapshot(page);
      const sevenRows = await rowsSnapshot(page);
      const sevenWindow = await windowCheck(page);
      t.eq('BRW-10 streamed line hits keep walk/line order as 已找到 N 条匹配 grows to 7 with no auto-selection', [rowLabels(sevenRows), seven.summary, seven.selectedId, seven.active, seven.listHeight, seven.groups, seven.expands, seven.caps, sevenWindow.matches], [CONTENT_ROWS.slice(0, 7).map((row) => row.label), '已找到 7 条匹配', '', '', 308, 0, 0, 0, true]);

      await releaseProbeAll(page);
      await waitSummary(page, '找到 10 条匹配');
      await waitRows(page, '.gs-flat-row', 10, 4000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      const done = await viewSnapshot(page);
      const doneRows = await rowsSnapshot(page);
      const doneWindow = await windowCheck(page);
      const probeDone = await readSearchProbe(page);
      t.eq('BRW-10 natural done swaps the summary to 找到 10 条匹配, hides the bottom row and clears aria-busy', [
        done.state, done.summary, done.flatRows, done.rowIds, rowLabels(doneRows), done.wrapHidden, done.statusHidden,
        done.retryHidden, done.busy, done.footHidden, done.selectedId, done.selectedLabel, done.spinner,
        done.hasStopButton, done.listHeight, done.listInlineHeight, doneWindow.matches, doneWindow.total,
      ], ['results', '找到 10 条匹配', 10, Array.from({ length: 10 }, (_, i) => `gs-opt-${i + 1}`), CONTENT_ROWS.map((row) => row.label), true, true, true, '', false, '', '', false, false, 440, '440px', true, 10]);
      t.eq('BRW-10 a naturally completed stream is not aborted and its reader is cancelled after done', [probeDone.aborts, probeDone.streams.length, probeDone.streams[0].aborted, probeDone.streams[0].cancelled, probeDone.streams[0].finished, probeDone.streams[0].hitsDelivered], [0, 1, false, true, true, 10]);

      // 0-hit content stream: only 已找到 0 条匹配 + loading row until done.
      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await typeSearchQuery(page, '不存在zz');
      await waitStreamCount(page, 2);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 条匹配');
      const zeroStream = await viewSnapshot(page);
      t.eq('BRW-10 a 0-hit content stream shows 已找到 0 条匹配 and the fixed loading row, not the no-results copy', [
        zeroStream.state, zeroStream.summary, zeroStream.noResults, zeroStream.stateCount, zeroStream.rowCount,
        zeroStream.wrapHidden, zeroStream.statusText, zeroStream.spinner, zeroStream.busy, zeroStream.footHidden,
      ], ['results', '已找到 0 条匹配', false, 0, 0, false, '正在搜索…', true, 'true', false]);
      await releaseProbeAll(page);
      await resultsStateIs(page, 'no-results', 4000);
      const zeroDone = await viewSnapshot(page);
      t.eq('BRW-10 only a finished 0-hit stream renders the content no-results copy and removes the loading row', [
        zeroDone.state, zeroDone.noResults, zeroDone.stateText, zeroDone.summary, zeroDone.wrapHidden, zeroDone.footHidden, zeroDone.value, zeroDone.flatRows,
      ], ['no-results', true, '没有找到匹配的内容。', null, null, true, '不存在zz', 0]);

      // Same for the name scope (count copy stays 个结果).
      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await realClick(page, ".gs-tab[data-gs-scope='name']");
      await waitStreamCount(page, 3);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 个结果');
      const zeroNameStream = await viewSnapshot(page);
      t.eq('BRW-10 a 0-hit name stream shows 已找到 0 个结果 and the loading row, not the no-results copy', [
        zeroNameStream.state, zeroNameStream.summary, zeroNameStream.noResults, zeroNameStream.wrapHidden, zeroNameStream.statusText, zeroNameStream.activeTab,
      ], ['results', '已找到 0 个结果', false, false, '正在搜索…', '名称']);
      await releaseProbeAll(page);
      await resultsStateIs(page, 'no-results', 4000);
      const zeroNameDone = await viewSnapshot(page);
      t.eq('BRW-10 the finished 0-hit name stream shows the name no-results copy', [zeroNameDone.state, zeroNameDone.stateText, zeroNameDone.wrapHidden, zeroNameDone.footHidden, zeroNameDone.value], ['no-results', '没有找到匹配的文件或目录。', null, true, '不存在zz']);
    });
  });
}

// ---------------------------------------------------------------------------
// Windowing + append-not-push + data-snapshot restore in the name scope (40
// files) and the content scope (120 matching lines in one file).
// ---------------------------------------------------------------------------
async function appendAndWindow(t, ctx) {
  const nameRoot = join(ctx.fixtureTempDir, 'brw10-append-name');
  await mkdir(nameRoot, { recursive: true });
  const names = Array.from({ length: 40 }, (_, index) => `streamhit-${String(index).padStart(2, '0')}.txt`);
  await Promise.all(names.map((name, index) => writeFile(join(nameRoot, name), `streamhit file ${index}\n`)));
  await withServer({ root: nameRoot, unitName: 'brw10-window-name' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/');
      await setProbeConfig(page, { holdAfterHits: 25 });
      await typeSearchQuery(page, 'streamhit');
      await waitLatestHeld(page, 25);
      await waitSummary(page, '已找到 25 个结果');
      await page.waitFor(`document.querySelectorAll('.gs-name-row').length > 0`, 4000);
      await settle(page);
      const initial = await viewSnapshot(page);
      const initialWindow = await windowCheck(page);
      t.eq('BRW-10 25 streamed name hits render only the viewport ±6 window with list height 25 × 44', [
        initial.rowH, initial.listHeight, initial.listInlineHeight, initial.nameRows, initial.fileRows, initial.dirRows,
        initial.groups, initial.sections, initial.optionCount, initialWindow.matches, initialWindow.total,
        initialWindow.actual, initial.rowIds, initialWindow.count === initialWindow.expected.length,
        initialWindow.count < 25, initial.wrapHidden, initial.busy,
      ], [44, 1100, '1100px', initialWindow.expected.length, initialWindow.expected.length, 0, 0, 0, initialWindow.expected.length, true, 25, initialWindow.expected, initialWindow.expected.map((i) => `gs-opt-${i + 1}`), true, true, false, 'true']);

      await arrowDownTimes(page, 4);
      await page.waitFor(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') === 'gs-opt-4'`, 2000);
      const selected = await viewSnapshot(page);
      const rowsMid = await rowsSnapshot(page);
      t.eq('BRW-10 arrows select the name row gs-opt-4 inside the window', [selected.selectedId, selected.selectedLabel, selected.active, rowsMid[3].label, rowsMid[3].className], ['gs-opt-4', '打开 streamhit-03.txt 所在目录', 'gs-opt-4', '打开 streamhit-03.txt 所在目录', 'gs-item gs-name-row gs-file']);

      await scrollBodyTo(page, 150);
      const midView = await viewSnapshot(page);
      const midWindow = await windowCheck(page);
      const midRows = await rowsSnapshot(page);
      const rowRefs = await page.evaluate(`(() => { window.__rowRefs = new Map(Array.from(document.querySelectorAll('.gs-list [role=option]')).map((r) => [r.id, r])); return window.__rowRefs.size; })()`);
      t.eq('BRW-10 scrolling the name window keeps the selected row, list height and fixed loading row; the window matches the formula', [midView.scrollTop, midView.listHeight, midWindow.matches, midWindow.total, midWindow.count, midWindow.selectedInDom, midWindow.selectedOutside, midView.selectedId, midView.wrapTop === initial.wrapTop, midView.wrapHidden, rowRefs], [150, 1100, true, 25, midWindow.expected.length, true, false, 'gs-opt-4', true, false, midWindow.expected.length]);
      const midExpected = midWindow.expected;

      await releaseProbeHits(page, 0, 5);
      await waitSummary(page, '已找到 30 个结果');
      await waitWindowStable(page);
      const afterView = await viewSnapshot(page);
      const afterWindow = await windowCheck(page);
      const afterRows = await rowsSnapshot(page);
      const identity = await page.evaluate(`(() => { const rows = Array.from(document.querySelectorAll('.gs-list [role=option]')); return rows.every((r) => window.__rowRefs.get(r.id) === r); })()`);
      t.eq('BRW-10 appending 5 name hits grows total/list height/height only: existing row nodes are reused, DOM stays windowed and scrollTop/selection are untouched', [
        afterView.summary, afterView.listHeight, afterView.listInlineHeight, afterWindow.total, afterWindow.matches,
        afterWindow.count, JSON.stringify(afterWindow.actual) === JSON.stringify(midExpected), afterView.scrollTop, afterView.selectedId,
        afterView.active, identity, afterView.wrapTop === midView.wrapTop, afterView.wrapHidden, afterView.busy,
        afterRows.some((row) => row.label === '打开 streamhit-25.txt 所在目录'),
      ], ['已找到 30 个结果', 1320, '1320px', 30, true, midExpected.length, true, 150, 'gs-opt-4', 'gs-opt-4', true, true, false, 'true', false]);

      await scrollBodyToBottom(page);
      const bottomView = await viewSnapshot(page);
      const bottomWindow = await windowCheck(page);
      const bottomRows = await rowsSnapshot(page);
      t.eq('BRW-10 scrolling the window to the bottom renders the last rows and keeps the off-screen selected row in the DOM', [
        bottomWindow.matches, bottomWindow.total, bottomWindow.selectedOutside, bottomWindow.selectedInDom,
        bottomRows[bottomRows.length - 1].label, bottomRows[bottomRows.length - 1].id, rowLabels(bottomRows).includes('打开 streamhit-29.txt 所在目录'),
        rowLabels(bottomRows).includes('打开 streamhit-00.txt 所在目录'), bottomView.selectedId, bottomView.wrapTop === midView.wrapTop,
      ], [true, 30, true, true, '打开 streamhit-29.txt 所在目录', 'gs-opt-30', true, false, 'gs-opt-4', true]);
      const bottomScrollTop = bottomView.scrollTop;

      await releaseProbeAll(page);
      await waitSummary(page, '找到 40 个结果');
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await waitWindowStable(page);
      const finished = await viewSnapshot(page);
      const finishedWindow = await windowCheck(page);
      const finishedRows = await rowsSnapshot(page);
      t.eq('BRW-10 after done the name stream has 40 rows of data, list height 1760 and does not jump to the new bottom or move scrollTop', [
        finished.summary, finished.listHeight, finished.listInlineHeight, finishedWindow.matches, finishedWindow.total,
        finished.scrollTop === bottomScrollTop, finished.scrollTop < finished.scrollHeight - finished.clientHeight,
        finished.selectedId, finished.active, finished.wrapHidden, finished.busy,
        rowLabels(finishedRows).includes('打开 streamhit-39.txt 所在目录'),
      ], ['找到 40 个结果', 1760, '1760px', true, 40, true, true, 'gs-opt-4', 'gs-opt-4', true, '', false]);

      // Completed name record: data snapshot restore (windowed, scroll + selection, no re-search).
      await scrollBodyTo(page, 400);
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      for (let step = 0; step < 10; step += 1) await sendKey(page, 'ArrowDown', 'ArrowDown', 40);
      await page.waitFor(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') === 'gs-opt-14'`, 3000);
      const beforeCompletedClose = await viewSnapshot(page);
      const callsBeforeCompleted = (await readSearchProbe(page)).calls.length;
      await realClick(page, '[data-gs-close]');
      await overlayClosed(page);
      await reopenSearch(page);
      await waitSummary(page, '找到 40 个结果');
      await page.waitFor(`document.querySelectorAll('.gs-name-row').length > 0`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const restored = await viewSnapshot(page);
      const restoredWindow = await windowCheck(page);
      const restoredRows = await rowsSnapshot(page);
      const probeRestored = await readSearchProbe(page);
      t.eq('BRW-10 reopening a completed name search restores the 40-item data snapshot, windowed DOM, scroll, selection and summary without a request', [
        restored.summary, restored.value, restored.activeTab, restored.listHeight, restored.listInlineHeight,
        restored.nameRows, restored.groups, restored.sections, restoredWindow.matches, restoredWindow.total,
        restored.scrollTop, beforeCompletedClose.scrollTop, restored.selectedId, beforeCompletedClose.selectedId,
        restored.selectedLabel, restored.active, restored.wrapHidden, restored.focus,
        restoredRows.find((row) => row.id === restored.selectedId)?.label,
        probeRestored.calls.length, probeRestored.calls.length === callsBeforeCompleted,
      ], ['找到 40 个结果', 'streamhit', '名称', 1760, '1760px', restoredWindow.expected.length, 0, 0, true, 40, beforeCompletedClose.scrollTop, beforeCompletedClose.scrollTop, 'gs-opt-14', 'gs-opt-14', '打开 streamhit-13.txt 所在目录', 'gs-opt-14', true, 'gs-input', '打开 streamhit-13.txt 所在目录', callsBeforeCompleted, true]);

      // Streaming-interrupted name record: 已找到 N 个结果, no loading row, windowed restore, no re-search.
      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 20 });
      await typeSearchQuery(page, 'streamhit');
      await waitStreamCount(page, 2);
      await waitLatestHeld(page, 20);
      await waitSummary(page, '已找到 20 个结果');
      await page.waitFor(`document.querySelectorAll('.gs-name-row').length > 0`, 3000);
      await arrowDownTimes(page, 6);
      await page.waitFor(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') === 'gs-opt-6'`, 2000);
      await scrollBodyTo(page, 100);
      const beforeInterruptedClose = await viewSnapshot(page);
      const probeBeforeInterrupted = await readSearchProbe(page);
      await realClick(page, '[data-gs-close]');
      await overlayClosed(page);
      await waitAbortsAtLeast(page, probeBeforeInterrupted.aborts + 1);
      const probeInterruptedClosed = await readSearchProbe(page);
      t.eq('BRW-10 closing during a name stream aborts the request and keeps a 已找到 20 个结果 data record', [
        probeInterruptedClosed.aborts > probeBeforeInterrupted.aborts,
        probeInterruptedClosed.streams[probeInterruptedClosed.streams.length - 1].aborted,
        probeInterruptedClosed.streams[probeInterruptedClosed.streams.length - 1].hitsDelivered,
        probeInterruptedClosed.calls.length,
      ], [true, true, 20, probeBeforeInterrupted.calls.length]);
      await reopenSearch(page);
      await waitSummary(page, '已找到 20 个结果');
      await page.waitFor(`document.querySelectorAll('.gs-name-row').length > 0`, 3000);
      await page.waitFor(`document.querySelector('.gs-body')?.scrollTop === 100`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const interruptedRestored = await viewSnapshot(page);
      const interruptedWindow = await windowCheck(page);
      const probeInterruptedRestored = await readSearchProbe(page);
      t.eq('BRW-10 reopening an interrupted name stream restores 已找到 20 个结果, scroll/selection, windowed rows and hides the loading row with no request', [
        interruptedRestored.state, interruptedRestored.summary, interruptedRestored.value, interruptedRestored.activeTab,
        interruptedRestored.listHeight, interruptedRestored.scrollTop, interruptedRestored.selectedId, interruptedRestored.active,
        interruptedRestored.selectedLabel, interruptedRestored.wrapHidden, interruptedRestored.busy, interruptedRestored.focus,
        interruptedWindow.matches, interruptedWindow.total, interruptedWindow.selectedInDom,
        probeInterruptedRestored.calls.length, probeInterruptedRestored.calls.length === probeBeforeInterrupted.calls.length,
      ], ['results', '已找到 20 个结果', 'streamhit', '名称', 880, 100, 'gs-opt-6', 'gs-opt-6', '打开 streamhit-05.txt 所在目录', true, '', 'gs-input', true, 20, true, probeBeforeInterrupted.calls.length, true]);
      await releaseProbeAll(page);
      await settle(page);
      t.eq('BRW-10 an aborted name stream appends no late hits to the restored list', [(await viewSnapshot(page)).summary, (await windowCheck(page)).total, (await readSearchProbe(page)).calls.length], ['已找到 20 个结果', 20, probeBeforeInterrupted.calls.length]);
    });
  });

  // Content window: one file with 120 matching lines.
  const contentRoot = join(ctx.fixtureTempDir, 'brw10-append-content');
  await mkdir(contentRoot, { recursive: true });
  const contentLines = Array.from({ length: 120 }, (_, index) => `line ${index + 1} contenthit`);
  await writeFile(join(contentRoot, 'contenthit-lines.txt'), contentLines.join('\n') + '\n');
  await withServer({ root: contentRoot, unitName: 'brw10-window-content' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/');
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await setProbeConfig(page, { holdAfterHits: 60 });
      await typeSearchQuery(page, 'contenthit');
      await waitLatestHeld(page, 60);
      await waitSummary(page, '已找到 60 条匹配');
      await page.waitFor(`document.querySelectorAll('.gs-flat-row').length > 0`, 4000);
      await settle(page);
      const initial = await viewSnapshot(page);
      const initialWindow = await windowCheck(page);
      const initialRows = await rowsSnapshot(page);
      t.eq('BRW-10 60 streamed content line hits render only the viewport ±6 flat window, list height 60 × 44', [
        initial.rowH, initial.listHeight, initial.listInlineHeight, initial.flatRows, initial.groups, initial.expands,
        initial.caps, initial.lines, initialWindow.matches, initialWindow.total, initialWindow.actual,
        initialRows[0].label, initialRows[0].snippetText, initialRows[0].marks, initialRows[0].fileName, initialRows[0].lineNumber,
        initialWindow.count < 60, initialWindow.count === initialWindow.expected.length,
      ], [44, 2640, '2640px', initialWindow.expected.length, 0, 0, 0, 0, true, 60, initialWindow.expected, '打开 contenthit-lines.txt 第 1 行', 'line 1 contenthit', ['contenthit'], 'contenthit-lines.txt', '1', true, true]);

      await arrowDownTimes(page, 6);
      await page.waitFor(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') === 'gs-opt-6'`, 2000);
      await scrollBodyTo(page, 200);
      const midView = await viewSnapshot(page);
      const midWindow = await windowCheck(page);
      const midRows = await rowsSnapshot(page);
      const rowRefs = await page.evaluate(`(() => { window.__rowRefs = new Map(Array.from(document.querySelectorAll('.gs-list [role=option]')).map((r) => [r.id, r])); return window.__rowRefs.size; })()`);
      t.eq('BRW-10 scrolling the content window keeps gs-opt-6 selected and the window matches the formula', [midView.scrollTop, midWindow.matches, midWindow.total, midWindow.count, midWindow.selectedInDom, midWindow.selectedOutside, midView.selectedId, midRows[5].label, midRows[5].snippetText, rowRefs], [200, true, 60, midWindow.expected.length, true, false, 'gs-opt-6', '打开 contenthit-lines.txt 第 6 行', 'line 6 contenthit', midWindow.expected.length]);
      const midExpected = midWindow.expected;

      await releaseProbeHits(page, 0, 20);
      await waitSummary(page, '已找到 80 条匹配');
      await waitWindowStable(page);
      const afterView = await viewSnapshot(page);
      const afterRows = await rowsSnapshot(page);
      const afterWindow = await windowCheck(page);
      const identity = await page.evaluate(`(() => { const rows = Array.from(document.querySelectorAll('.gs-list [role=option]')); return rows.every((r) => window.__rowRefs.get(r.id) === r); })()`);
      t.eq('BRW-10 appending 20 content lines grows total/list height only: existing nodes reused, DOM stays windowed, scrollTop and selection unchanged', [
        afterView.summary, afterView.listHeight, afterView.listInlineHeight, afterWindow.total, afterWindow.matches,
        afterWindow.count, JSON.stringify(afterWindow.actual) === JSON.stringify(midExpected), afterView.scrollTop,
        afterView.selectedId, afterView.active, identity, afterView.wrapHidden, afterRows.some((row) => row.label === '打开 contenthit-lines.txt 第 61 行'),
      ], ['已找到 80 条匹配', 3520, '3520px', 80, true, midExpected.length, true, 200, 'gs-opt-6', 'gs-opt-6', true, false, false]);

      await scrollBodyToBottom(page);
      const bottomView = await viewSnapshot(page);
      const bottomWindow = await windowCheck(page);
      const bottomRows = await rowsSnapshot(page);
      t.eq('BRW-10 scrolling the content window to the bottom renders the newest rows and keeps the off-screen selected row in the DOM', [
        bottomWindow.matches, bottomWindow.total, bottomWindow.selectedOutside, bottomWindow.selectedInDom,
        bottomRows[bottomRows.length - 1].label, bottomRows[bottomRows.length - 1].id,
        rowLabels(bottomRows).includes('打开 contenthit-lines.txt 第 80 行'), bottomView.selectedId,
      ], [true, 80, true, true, '打开 contenthit-lines.txt 第 80 行', 'gs-opt-80', true, 'gs-opt-6']);
      const bottomScrollTop = bottomView.scrollTop;

      await releaseProbeAll(page);
      await waitSummary(page, '找到 120 条匹配');
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await waitWindowStable(page);
      const finished = await viewSnapshot(page);
      const finishedWindow = await windowCheck(page);
      t.eq('BRW-10 after done the content stream has 120 rows of data, list height 5280 and does not jump scrollTop to the new bottom', [
        finished.summary, finished.listHeight, finished.listInlineHeight, finishedWindow.matches, finishedWindow.total,
        finished.scrollTop === bottomScrollTop, finished.scrollTop < finished.scrollHeight - finished.clientHeight,
        finished.selectedId, finished.active, finished.wrapHidden, finished.busy,
      ], ['找到 120 条匹配', 5280, '5280px', true, 120, true, true, 'gs-opt-6', 'gs-opt-6', true, '']);
      await scrollBodyToBottom(page);
      const endRows = await rowsSnapshot(page);
      const endWindow = await windowCheck(page);
      t.eq('BRW-10 scrolling the finished content list to the bottom shows the last line row with its full text', [
        endWindow.matches, endWindow.total, endWindow.selectedInDom, endRows[endRows.length - 1].id,
        endRows[endRows.length - 1].label, endRows[endRows.length - 1].snippetText, endRows[endRows.length - 1].marks,
        rowLabels(endRows).includes('打开 contenthit-lines.txt 第 6 行'),
      ], [true, 120, true, 'gs-opt-120', '打开 contenthit-lines.txt 第 120 行', 'line 120 contenthit', ['contenthit'], true]);

      // Interrupted content record: data snapshot with full rows, scroll and selection, no loading row, no request.
      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 60 });
      await typeSearchQuery(page, 'contenthit');
      await waitStreamCount(page, 2);
      await waitLatestHeld(page, 60);
      await waitSummary(page, '已找到 60 条匹配');
      await arrowDownTimes(page, 6);
      await page.waitFor(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') === 'gs-opt-6'`, 2000);
      await scrollBodyTo(page, 180);
      const beforeInterrupted = await viewSnapshot(page);
      const probeBeforeInterrupted = await readSearchProbe(page);
      await pressEscape(page);
      await overlayClosed(page);
      await waitAbortsAtLeast(page, probeBeforeInterrupted.aborts + 1);
      await reopenSearch(page);
      await waitSummary(page, '已找到 60 条匹配');
      await page.waitFor(`document.querySelector('.gs-body')?.scrollTop === 180`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const restoredInterrupted = await viewSnapshot(page);
      const restoredInterruptedWindow = await windowCheck(page);
      const restoredInterruptedRows = await rowsSnapshot(page);
      const probeAfterInterrupted = await readSearchProbe(page);
      t.eq('BRW-10 reopening an interrupted content stream restores 已找到 60 条匹配, windowed rows, scroll and selection with no loading row or request', [
        restoredInterrupted.state, restoredInterrupted.summary, restoredInterrupted.value, restoredInterrupted.activeTab,
        restoredInterrupted.listHeight, restoredInterrupted.scrollTop, beforeInterrupted.scrollTop,
        restoredInterrupted.selectedId, restoredInterrupted.active, restoredInterrupted.selectedLabel,
        restoredInterrupted.wrapHidden, restoredInterrupted.busy, restoredInterrupted.focus,
        restoredInterruptedWindow.matches, restoredInterruptedWindow.total, restoredInterruptedWindow.selectedInDom,
        restoredInterruptedRows.find((row) => row.id === 'gs-opt-6')?.snippetText,
        probeAfterInterrupted.calls.length, probeAfterInterrupted.calls.length === probeBeforeInterrupted.calls.length,
      ], ['results', '已找到 60 条匹配', 'contenthit', '内容', 2640, 180, 180, 'gs-opt-6', 'gs-opt-6', '打开 contenthit-lines.txt 第 6 行', true, '', 'gs-input', true, 60, true, 'line 6 contenthit', probeBeforeInterrupted.calls.length, true]);
      await releaseProbeAll(page);
      await settle(page);
      t.eq('BRW-10 an aborted content stream appends no late hits to the restored list', [(await viewSnapshot(page)).summary, (await windowCheck(page)).total, (await readSearchProbe(page)).calls.length], ['已找到 60 条匹配', 60, probeBeforeInterrupted.calls.length]);

      // Completed content record: full 120 rows restored by data, scroll/selection, no request.
      await resetProbeConfig(page);
      await typeSearchQuery(page, 'contenthit');
      await waitStreamCount(page, 3);
      await waitSummary(page, '找到 120 条匹配', 6000);
      await arrowDownTimes(page, 7);
      await page.waitFor(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') === 'gs-opt-7'`, 2000);
      await scrollBodyTo(page, 500);
      const beforeCompleted = await viewSnapshot(page);
      const callsBeforeCompleted = (await readSearchProbe(page)).calls.length;
      await realClick(page, '[data-gs-close]');
      await overlayClosed(page);
      await reopenSearch(page);
      await waitSummary(page, '找到 120 条匹配');
      await page.waitFor(`document.querySelector('.gs-body')?.scrollTop === 500`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const completedRestored = await viewSnapshot(page);
      const completedWindow = await windowCheck(page);
      const completedRows = await rowsSnapshot(page);
      const probeCompleted = await readSearchProbe(page);
      t.eq('BRW-10 reopening a completed content search restores 找到 120 条匹配, full row data, scroll, selection and windowed DOM without a request', [
        completedRestored.summary, completedRestored.value, completedRestored.activeTab, completedRestored.listHeight,
        completedRestored.scrollTop, beforeCompleted.scrollTop, completedRestored.selectedId, beforeCompleted.selectedId,
        completedRestored.selectedLabel, completedRestored.active, completedRestored.wrapHidden, completedRestored.focus,
        completedWindow.matches, completedWindow.total, completedWindow.selectedInDom,
        completedRows.find((row) => row.id === 'gs-opt-7')?.snippetText,
        probeCompleted.calls.length, probeCompleted.calls.length === callsBeforeCompleted,
      ], ['找到 120 条匹配', 'contenthit', '内容', 5280, 500, 500, 'gs-opt-7', 'gs-opt-7', '打开 contenthit-lines.txt 第 7 行', 'gs-opt-7', true, 'gs-input', true, 120, true, 'line 7 contenthit', callsBeforeCompleted, true]);
    });
  });
}

// ---------------------------------------------------------------------------
// Interruption by Esc/backdrop/route change/content row click/Enter, then
// data-snapshot restore without a new request; new requests work afterwards.
// ---------------------------------------------------------------------------
async function interruptionRestore(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'brw10-interrupt' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/docs/guide.md');
      // --- Esc during content stream ---
      await setProbeConfig(page, { holdAfterHits: 3 });
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await typeSearchQuery(page, '星舟');
      await waitLatestHeld(page, 3);
      await waitSummary(page, '已找到 3 条匹配');
      await waitRows(page, '.gs-flat-row', 3, 3000);
      const escBefore = await readSearchProbe(page);
      await pressEscape(page);
      await overlayClosed(page);
      await waitAbortsAtLeast(page, escBefore.aborts + 1);
      const escProbe = await readSearchProbe(page);
      t.eq('BRW-10 pressing Esc during a content stream aborts the request and closes the modal', [escProbe.aborts > escBefore.aborts, escProbe.calls.length, escProbe.streams[0].aborted, escProbe.streams[0].held, escProbe.streams[0].hitsDelivered], [true, 1, true, false, 3]);
      await reopenSearch(page);
      await waitSummary(page, '已找到 3 条匹配');
      await waitRows(page, '.gs-flat-row', 3, 3000);
      await settle(page);
      const escRestored = await viewSnapshot(page);
      const escRows = await rowsSnapshot(page);
      t.eq('BRW-10 reopening after Esc restores the interrupted line rows with 已找到 3 条匹配 and the loading row hidden', [
        escRestored.state, escRestored.summary, rowLabels(escRows), escRestored.value, escRestored.activeTab,
        escRestored.wrapHidden, escRestored.busy, escRestored.selectedId, escRestored.active, escRestored.focus,
        escRestored.footHidden, (await readSearchProbe(page)).calls.length,
      ], ['results', '已找到 3 条匹配', CONTENT_ROWS.slice(0, 3).map((row) => row.label), '星舟', '内容', true, '', '', '', 'gs-input', false, 1]);
      await releaseProbeAll(page);
      await settle(page);
      t.eq('BRW-10 an aborted content stream appends no late hits to the restored list', [(await viewSnapshot(page)).summary, (await rowsSnapshot(page)).length, (await readSearchProbe(page)).calls.length], ['已找到 3 条匹配', 3, 1]);
      await pressEscape(page);
      await overlayClosed(page);
      await reopenSearch(page);
      await waitSummary(page, '已找到 3 条匹配');
      t.eq('BRW-10 closing and reopening a restored interrupted content record keeps its 已找到 3 条匹配 data without a request', [(await viewSnapshot(page)).summary, (await viewSnapshot(page)).wrapHidden, (await rowsSnapshot(page)).length, (await readSearchProbe(page)).calls.length], ['已找到 3 条匹配', true, 3, 1]);

      // --- Backdrop click during stream with a non-first selection ---
      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 4 });
      await typeSearchQuery(page, '星舟');
      await waitStreamCount(page, 2);
      await waitLatestHeld(page, 4);
      await waitSummary(page, '已找到 4 条匹配');
      await arrowDownTimes(page, 2);
      await page.waitFor(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') === 'gs-opt-2'`, 2000);
      const backdropBefore = await viewSnapshot(page);
      const backdropProbe = await readSearchProbe(page);
      await clickBackdrop(page);
      await overlayClosed(page);
      await waitAbortsAtLeast(page, backdropProbe.aborts + 1);
      await reopenSearch(page);
      await waitSummary(page, '已找到 4 条匹配');
      await waitRows(page, '.gs-flat-row', 4, 3000);
      const backdropRestored = await viewSnapshot(page);
      const backdropRows = await rowsSnapshot(page);
      t.eq('BRW-10 clicking the backdrop during a stream aborts and restores the received rows with selection', [
        backdropBefore.selectedLabel, backdropRestored.summary, rowLabels(backdropRows), backdropRestored.selectedId,
        backdropRestored.selectedLabel, backdropRestored.active, backdropRestored.wrapHidden, backdropRestored.value,
        backdropRestored.activeTab, (await readSearchProbe(page)).calls.length,
      ], [backdropBefore.selectedLabel, '已找到 4 条匹配', CONTENT_ROWS.slice(0, 4).map((row) => row.label), 'gs-opt-2', '打开 .hidden/secret.md 第 3 行', 'gs-opt-2', true, '星舟', '内容', 2]);

      // --- Route change during stream ---
      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 2 });
      await typeSearchQuery(page, '星舟');
      await waitStreamCount(page, 3);
      await waitLatestHeld(page, 2);
      await waitSummary(page, '已找到 2 条匹配');
      const routeBefore = await readSearchProbe(page);
      await page.evaluate(`document.dispatchEvent(new CustomEvent('mirador:route-change', { detail: { url: location.href, pathname: location.pathname, search: '', hash: '' } }))`);
      await overlayClosed(page);
      await waitAbortsAtLeast(page, routeBefore.aborts + 1);
      await reopenSearch(page);
      await waitSummary(page, '已找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 3000);
      const routeRestored = await viewSnapshot(page);
      t.eq('BRW-10 a route change during a stream closes/aborts it and reopening restores the partial line rows', [
        routeRestored.state, routeRestored.summary, routeRestored.value, routeRestored.activeTab, routeRestored.wrapHidden,
        routeRestored.focus, (await readSearchProbe(page)).calls.length,
      ], ['results', '已找到 2 条匹配', '星舟', '内容', true, 'gs-input', 3]);

      // --- Click a content row during a stream: abort, close, navigate to the line, restore ---
      await openSearchAt(page, server, '/docs/guide.md');
      await setProbeConfig(page, { holdAfterHits: 2 });
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await typeSearchQuery(page, '星舟');
      await waitLatestHeld(page, 2);
      await waitSummary(page, '已找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 3000);
      const lineBefore = await readSearchProbe(page);
      await realClick(page, 'a.gs-flat-row[aria-label="打开 .env 第 1 行"]');
      await overlayClosed(page);
      const lineNav = await page.waitFor(`location.pathname === '/.env' && location.hash === '#L1C15-16' && document.documentElement.dataset.appReady === '1' && !document.querySelector('[data-gs-overlay]')`, 8000);
      const lineProbe = await readSearchProbe(page);
      t.eq('BRW-10 clicking a streamed content row aborts the stream, closes the overlay and navigates to the source line', [lineNav, lineProbe.aborts > lineBefore.aborts, lineProbe.streams[0].aborted, lineProbe.calls.length], [true, true, true, 1]);
      await reopenSearch(page);
      await waitSummary(page, '已找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 3000);
      const lineRestored = await viewSnapshot(page);
      t.eq('BRW-10 reopening on the source page after a content-row click restores the interrupted rows without a request', [lineRestored.state, lineRestored.summary, lineRestored.value, lineRestored.activeTab, lineRestored.wrapHidden, lineRestored.focus, (await readSearchProbe(page)).calls.length], ['results', '已找到 2 条匹配', '星舟', '内容', true, 'gs-input', 1]);
      await realClick(page, ".gs-tab[data-gs-scope='name']");
      await waitSummary(page, '找到 1 个结果', 5000);
      await waitRows(page, '.gs-name-row', 1, 3000);
      t.eq('BRW-10 a new request after an interrupted stream completes normally', [await page.evaluate(`document.querySelector('.gs-tab.is-active')?.textContent`), (await viewSnapshot(page)).summary, (await rowsSnapshot(page))[0].label, (await viewSnapshot(page)).wrapHidden, (await readSearchProbe(page)).calls.length], ['名称', '找到 1 个结果', '打开 星舟-笔记.txt 所在目录', true, 2]);

      // --- Press Enter on the selected content row during a stream ---
      await openSearchAt(page, server, '/docs/guide.md');
      await setProbeConfig(page, { holdAfterHits: 1 });
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await typeSearchQuery(page, '星舟');
      await waitLatestHeld(page, 1);
      await waitSummary(page, '已找到 1 条匹配');
      await arrowDownTimes(page, 1);
      await page.waitFor(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') === 'gs-opt-1'`, 2000);
      const enterBefore = await viewSnapshot(page);
      const enterProbeBefore = await readSearchProbe(page);
      await pressEnter(page);
      await overlayClosed(page);
      const enterNav = await page.waitFor(`location.pathname === '/.env' && location.hash === '#L1C15-16' && document.documentElement.dataset.appReady === '1'`, 8000);
      const enterProbe = await readSearchProbe(page);
      t.eq('BRW-10 pressing Enter on the selected streamed content row aborts the stream and opens the source line', [enterBefore.selectedLabel, enterNav, enterProbe.aborts > enterProbeBefore.aborts, enterProbe.streams[0].aborted], ['打开 .env 第 1 行', true, true, true]);
      await reopenSearch(page);
      await waitSummary(page, '已找到 1 条匹配');
      await waitRows(page, '.gs-flat-row', 1, 3000);
      t.eq('BRW-10 reopening after an Enter navigation restores the received row without a request', [(await viewSnapshot(page)).summary, (await rowsSnapshot(page))[0].label, (await viewSnapshot(page)).wrapHidden, (await readSearchProbe(page)).calls.length], ['已找到 1 条匹配', '打开 .env 第 1 行', true, 1]);
    });
  });
}

// ---------------------------------------------------------------------------
// Failure and full-restart retry: 0-hit whole-block failure, partial failure
// after received lines (missing done / protocol error event / network error),
// failed record restore and no old-row merging on retry.
// ---------------------------------------------------------------------------
async function failureRetry(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'brw10-failure' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/docs/guide.md');
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      // --- 0-hit failure: whole-block failure state ---
      await setProbeConfig(page, { reject: true });
      await typeSearchQuery(page, '星舟');
      await resultsStateIs(page, 'failure', 4000);
      const block = await viewSnapshot(page);
      const blockProbe = await readSearchProbe(page);
      t.eq('BRW-10 a 0-hit search failure renders the whole-block failure state with 搜索失败，请重试。and 重试', [
        block.state, block.failureBlock, block.stateText, block.bodyRetry, block.noResults, block.stateCount,
        block.wrapHidden, block.footHidden, block.value, block.activeTab, block.focus, block.hasContinueButton,
        block.visibleButtons, blockProbe.calls.length, blockProbe.streams.length,
      ], ['failure', true, '搜索失败，请重试。', true, false, 1, null, true, '星舟', '内容', 'gs-input', false, ['重试'], 1, 0]);
      t.eq('BRW-10 the whole-block failure state uses role=alert', await page.evaluate(`document.querySelector('.gs-state-error')?.getAttribute('role')`), 'alert');
      // Whole-block failure record restores without a request.
      await pressEscape(page);
      await overlayClosed(page);
      await reopenSearch(page);
      await resultsStateIs(page, 'failure', 3000);
      const blockRestore = await viewSnapshot(page);
      const blockRestoreProbe = await readSearchProbe(page);
      t.eq('BRW-10 reopening a whole-block failed search restores the failure state, query and 重试 without a request', [
        blockRestore.state, blockRestore.failureBlock, blockRestore.stateText, blockRestore.bodyRetry, blockRestore.value,
        blockRestore.activeTab, blockRestore.focus, blockRestore.wrapHidden, blockRestoreProbe.calls.length, blockRestoreProbe.streams.length,
      ], ['failure', true, '搜索失败，请重试。', true, '星舟', '内容', 'gs-input', null, 1, 0]);

      // Retry = start over: 已找到 0 条匹配 + loading row + a fresh same-query stream.
      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await realClick(page, '[data-gs-retry]');
      await waitStreamCount(page, 1);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 条匹配');
      const retryStart = await viewSnapshot(page);
      const retryStartProbe = await readSearchProbe(page);
      t.eq('BRW-10 clicking 重试 clears the failure block, restores 已找到 0 条匹配 + loading row and starts a fresh same-query stream', [
        retryStart.state, retryStart.summary, retryStart.rowCount, retryStart.flatRows, retryStart.wrapHidden,
        retryStart.statusText, retryStart.statusHidden, retryStart.spinner, retryStart.busy, retryStart.focus,
        retryStart.bodyRetry, retryStartProbe.calls.length, retryStartProbe.calls[1].q, retryStartProbe.calls[1].scope,
        retryStartProbe.calls[0].q === retryStartProbe.calls[1].q && retryStartProbe.calls[0].scope === retryStartProbe.calls[1].scope,
      ], ['results', '已找到 0 条匹配', 0, 0, false, '正在搜索…', false, true, 'true', 'gs-input', false, 2, '星舟', 'content', true]);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 10 条匹配');
      await waitRows(page, '.gs-flat-row', 10, 4000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      const retryDone = await viewSnapshot(page);
      const retryDoneRows = await rowsSnapshot(page);
      t.eq('BRW-10 the retried stream completes to the full 10 content lines with no duplicates and no auto-selection', [retryDone.summary, rowLabels(retryDoneRows), retryDone.wrapHidden, retryDone.busy, retryDone.selectedId, retryDone.state], ['找到 10 条匹配', CONTENT_ROWS.map((row) => row.label), true, '', '', 'results']);

      // --- Partial failure after 4 hits: missing done (stream truncated) ---
      await resetProbeConfig(page);
      await setProbeConfig(page, { failAfterHits: 4, failMode: 'truncate' });
      await typeSearchQuery(page, '星舟');
      await waitSummary(page, '已找到 4 条匹配');
      await page.waitFor(`document.querySelector('[data-gs-more-status]')?.textContent === '搜索失败，请重试。' && document.querySelector('[data-gs-more-retry]')?.hidden === false`, 4000);
      const partial = await viewSnapshot(page);
      const partialRows = await rowsSnapshot(page);
      const partialProbe = await readSearchProbe(page);
      t.eq('BRW-10 a stream ending without done keeps the received line rows, 已找到 4 条匹配 and switches the fixed bottom row to 搜索失败，请重试。+ 重试', [
        partial.state, partial.summary, rowLabels(partialRows), partial.wrapHidden, partial.statusText, partial.statusHidden,
        partial.statusErrorIcon, partial.retryHidden, partial.retryText, partial.bodyRetry, partial.busy, partial.wholeLoading,
        partial.stateCount, partial.value, partial.focus, partial.hasContinueButton, partial.visibleButtons,
        partialProbe.calls.length, partialProbe.streams.length,
      ], ['results', '已找到 4 条匹配', CONTENT_ROWS.slice(0, 4).map((row) => row.label), false, '搜索失败，请重试。', false, true, false, '重试', false, '', false, 0, '星舟', 'gs-input', false, ['重试'], 3, 2]);
      // Partial failure record restores rows + failed bottom row + 重试.
      await pressEscape(page);
      await overlayClosed(page);
      await reopenSearch(page);
      await waitSummary(page, '已找到 4 条匹配');
      await waitRows(page, '.gs-flat-row', 4, 3000);
      await settle(page);
      const partialRestore = await viewSnapshot(page);
      const partialRestoreRows = await rowsSnapshot(page);
      const partialRestoreProbe = await readSearchProbe(page);
      t.eq('BRW-10 reopening a partially failed search restores the received rows, 已找到 4 条匹配 and the failed bottom row', [
        partialRestore.state, partialRestore.summary, rowLabels(partialRestoreRows), partialRestore.wrapHidden,
        partialRestore.statusText, partialRestore.statusHidden, partialRestore.statusErrorIcon, partialRestore.retryHidden,
        partialRestore.bodyRetry, partialRestore.value, partialRestore.activeTab, partialRestore.focus,
        partialRestoreProbe.calls.length, partialRestoreProbe.streams.length,
      ], ['results', '已找到 4 条匹配', CONTENT_ROWS.slice(0, 4).map((row) => row.label), false, '搜索失败，请重试。', false, true, false, false, '星舟', '内容', 'gs-input', 3, 2]);

      // Retrying clears the 4 old rows and starts over from 已找到 0 条匹配.
      await resetProbeConfig(page);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await realClick(page, '[data-gs-more-retry]');
      await waitStreamCount(page, 3);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 条匹配');
      const partialRetryStart = await viewSnapshot(page);
      const partialRetryProbe = await readSearchProbe(page);
      t.eq('BRW-10 retrying a partial failure empties the old rows back to 已找到 0 条匹配 and starts a new stream', [
        partialRetryStart.state, partialRetryStart.summary, partialRetryStart.rowCount, partialRetryStart.flatRows,
        partialRetryStart.listHeight, partialRetryStart.listInlineHeight, partialRetryStart.wrapHidden,
        partialRetryStart.statusText, partialRetryStart.statusHidden, partialRetryStart.retryHidden,
        partialRetryStart.busy, partialRetryStart.focus,
        partialRetryProbe.calls.length, partialRetryProbe.calls[3].q, partialRetryProbe.calls[3].scope,
      ], ['results', '已找到 0 条匹配', 0, 0, 0, '0px', false, '正在搜索…', false, true, 'true', 'gs-input', 4, '星舟', 'content']);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 10 条匹配');
      await waitRows(page, '.gs-flat-row', 10, 4000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      const partialRetryDone = await viewSnapshot(page);
      const partialRetryDoneRows = await rowsSnapshot(page);
      t.eq('BRW-10 after retrying a partial failure the list has exactly the 10 fresh rows (old 4 not merged)', [
        rowLabels(partialRetryDoneRows), partialRetryDone.summary, partialRetryDone.wrapHidden, partialRetryDone.busy,
        partialRetryDone.selectedId, partialRetryDone.listHeight,
      ], [CONTENT_ROWS.map((row) => row.label), '找到 10 条匹配', true, '', '', 440]);

      // --- Partial failure via a protocol error event after 2 real hits ---
      await resetProbeConfig(page);
      await setProbeConfig(page, { failAfterHits: 2, failMode: 'errorEvent' });
      await typeSearchQuery(page, '星舟');
      await waitSummary(page, '已找到 2 条匹配');
      await page.waitFor(`document.querySelector('[data-gs-more-status]')?.textContent === '搜索失败，请重试。' && document.querySelector('[data-gs-more-retry]')?.hidden === false`, 4000);
      const errorEvent = await viewSnapshot(page);
      const errorEventRows = await rowsSnapshot(page);
      t.eq('BRW-10 a protocol error event after received rows updates the fixed row, keeps the rows and offers 重试', [
        errorEvent.state, errorEvent.summary, rowLabels(errorEventRows), errorEvent.statusText, errorEvent.statusHidden,
        errorEvent.statusErrorIcon, errorEvent.retryHidden, errorEvent.retryText, errorEvent.bodyRetry, errorEvent.busy,
        errorEvent.visibleButtons,
      ], ['results', '已找到 2 条匹配', CONTENT_ROWS.slice(0, 2).map((row) => row.label), '搜索失败，请重试。', false, true, false, '重试', false, '', ['重试']]);
      await resetProbeConfig(page);
      await realClick(page, '[data-gs-more-retry]');
      await waitSummary(page, '找到 10 条匹配', 6000);
      await waitRows(page, '.gs-flat-row', 10, 4000);
      const errorEventDone = await viewSnapshot(page);
      t.eq('BRW-10 retrying after an error event completes with the 10 fresh rows', [rowLabels(await rowsSnapshot(page)), errorEventDone.wrapHidden, errorEventDone.busy, errorEventDone.selectedId], [CONTENT_ROWS.map((row) => row.label), true, '', '']);

      // --- Partial failure via a network error after 2 real hits ---
      await resetProbeConfig(page);
      await setProbeConfig(page, { failAfterHits: 2, failMode: 'network' });
      await typeSearchQuery(page, '星舟');
      await waitSummary(page, '已找到 2 条匹配');
      await page.waitFor(`document.querySelector('[data-gs-more-status]')?.textContent === '搜索失败，请重试。' && document.querySelector('[data-gs-more-retry]')?.hidden === false`, 4000);
      const networkFail = await viewSnapshot(page);
      t.eq('BRW-10 a network error after received rows keeps the partial rows and shows the failed bottom row', [
        networkFail.state, networkFail.summary, rowLabels(await rowsSnapshot(page)), networkFail.statusText, networkFail.statusHidden,
        networkFail.statusErrorIcon, networkFail.retryHidden, networkFail.bodyRetry, networkFail.value,
      ], ['results', '已找到 2 条匹配', CONTENT_ROWS.slice(0, 2).map((row) => row.label), '搜索失败，请重试。', false, true, false, false, '星舟']);
      await resetProbeConfig(page);
      await realClick(page, '[data-gs-more-retry]');
      await waitSummary(page, '找到 10 条匹配', 6000);
      await waitRows(page, '.gs-flat-row', 10, 4000);
      const networkDone = await viewSnapshot(page);
      t.eq('BRW-10 retrying after a network error completes with the 10 fresh rows and hides the bottom row', [rowLabels(await rowsSnapshot(page)), networkDone.wrapHidden, networkDone.busy, networkDone.selectedId, networkDone.hasStopButton, networkDone.hasContinueButton], [CONTENT_ROWS.map((row) => row.label), true, '', '', false, false]);
    });
  });
}

// ---------------------------------------------------------------------------
// locate:false open mode when a file exceeds --max-preview: row href is the
// ordinary file page, aria/title explain it, click/Enter open without locating;
// --max-preview=0 keeps exact #L locate links.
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
  await withServer({ root, noSettings: true, extraArgs: ['--max-preview', '20'] }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/');
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await typeSearchQuery(page, 'needle');
      await waitSummary(page, '找到 6 条匹配');
      await waitRows(page, '.gs-flat-row', 6, 4000);
      const view = await viewSnapshot(page);
      const rows = await rowsSnapshot(page);
      t.eq('BRW-10 over --max-preview rows use locate:false aria-label/title while keeping the ordinary file href and right-side line number', [
        rows.map((row) => row.label),
        rows.map((row) => row.title),
        rows.map((row) => row.href),
        rows.map((row) => [row.fileName, row.lineNumber]),
        rows.map((row) => row.snippetText),
        rows.map((row) => row.marks),
        view.flatRows, view.groups, view.expands, view.caps,
      ], [
        ['打开 big/deep.txt（仅打开文件）', '打开 exact.txt 第 1 行', '打开 large.html（仅打开文件）', '打开 large.md（仅打开文件）', '打开 large.txt（仅打开文件）', '打开 small.txt 第 1 行'],
        ['big/deep.txt（文件过大，仅打开文件）', 'exact.txt', 'large.html（文件过大，仅打开文件）', 'large.md（文件过大，仅打开文件）', 'large.txt（文件过大，仅打开文件）', 'small.txt'],
        ['/big/deep.txt', '/exact.txt#L1C1-6', '/large.html', '/large.md', '/large.txt', '/small.txt#L1C1-6'],
        [['deep.txt', '1'], ['exact.txt', '1'], ['large.html', '1'], ['large.md', '3'], ['large.txt', '1'], ['small.txt', '1']],
        ['needle deep nested line', 'needle exact 123456', '<p>needle html line</p>', 'needle markdown line', 'needle large padded line', 'needle small'],
        [['needle'], ['needle'], ['needle'], ['needle'], ['needle'], ['needle']],
        6, 0, 0, 0,
      ]);
      t.eq('BRW-10 the first (locate:false) row starts unselected (hits never auto-select)', [view.selectedId, view.selectedLabel, view.active], ['', '', '']);
      await arrowDownTimes(page, 1);
      await page.waitFor(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') === 'gs-opt-1'`, 2000);
      const selectedRow = await viewSnapshot(page);
      t.eq('BRW-10 ArrowDown explicitly selects the locate:false first row before Enter opens it', [selectedRow.selectedId, selectedRow.selectedLabel, selectedRow.active], ['gs-opt-1', '打开 big/deep.txt（仅打开文件）', 'gs-opt-1']);
      await pressEnter(page);
      await overlayClosed(page);
      const enterOpen = await page.waitFor(`location.pathname === '/big/deep.txt' && location.search === '' && location.hash === '' && document.documentElement.dataset.appReady === '1'`, 8000);
      const enterPage = await page.evaluate(`(() => ({ source: Boolean(document.querySelector('.source-wrap')), targetLine: document.querySelectorAll('.source-target-line').length, targetMatch: document.querySelectorAll('.source-target-match').length, lite: Boolean(document.querySelector('[data-source-lite]')) }))()`);
      t.eq('BRW-10 Enter on a locate:false row opens the ordinary (lite) file page at the top with no #L/anchor highlight', [enterOpen, enterPage.source, enterPage.targetLine, enterPage.targetMatch, enterPage.lite], [true, true, 0, 0, true]);
      // Record saved; click the large.txt row after reopening restores the rows.
      await reopenSearch(page);
      await waitSummary(page, '找到 6 条匹配');
      await waitRows(page, '.gs-flat-row', 6, 3000);
      const restored = await rowsSnapshot(page);
      t.eq('BRW-10 the record of a locate:false search restores its rows and hrefs without a request', [restored.length, restored.map((row) => row.href), (await readSearchProbe(page)).calls.length], [6, ['/big/deep.txt', '/exact.txt#L1C1-6', '/large.html', '/large.md', '/large.txt', '/small.txt#L1C1-6'], 1]);
      await realClick(page, 'a.gs-flat-row[aria-label="打开 large.txt（仅打开文件）"]');
      await overlayClosed(page);
      const largeOpen = await page.waitFor(`location.pathname === '/large.txt' && location.search === '' && location.hash === '' && document.documentElement.dataset.appReady === '1'`, 8000);
      const largePage = await page.evaluate(`(() => ({ source: Boolean(document.querySelector('.source-wrap')), targetLine: document.querySelectorAll('.source-target-line').length, targetMatch: document.querySelectorAll('.source-target-match').length, lite: Boolean(document.querySelector('[data-source-lite]')) }))()`);
      t.eq('BRW-10 clicking a locate:false large text row opens the ordinary file page without a hash or locate highlight', [largeOpen, largePage.source, largePage.targetLine, largePage.targetMatch, largePage.lite], [true, true, 0, 0, true]);
      await reopenSearch(page);
      await waitSummary(page, '找到 6 条匹配');
      await waitRows(page, '.gs-flat-row', 6, 3000);
      await realClick(page, 'a.gs-flat-row[aria-label="打开 large.md（仅打开文件）"]');
      await overlayClosed(page);
      const mdOpen = await page.waitFor(`location.pathname === '/large.md' && location.search === '' && location.hash === '' && document.documentElement.dataset.appReady === '1'`, 8000);
      const mdPage = await page.evaluate(`(() => ({ targetLine: document.querySelectorAll('.source-target-line').length, targetMatch: document.querySelectorAll('.source-target-match').length }))()`);
      t.eq('BRW-10 clicking a locate:false large Markdown row opens the ordinary file page (no ?raw=1, no hash, no locate highlight)', [mdOpen, mdPage.targetLine, mdPage.targetMatch], [true, 0, 0]);
      // Locatable small row still opens the exact source line with range highlight.
      await reopenSearch(page);
      await waitSummary(page, '找到 6 条匹配');
      await waitRows(page, '.gs-flat-row', 6, 3000);
      await realClick(page, 'a.gs-flat-row[aria-label="打开 small.txt 第 1 行"]');
      await overlayClosed(page);
      const smallOpen = await page.waitFor(`location.pathname === '/small.txt' && location.hash === '#L1C1-6' && document.documentElement.dataset.appReady === '1'`, 8000);
      await page.waitFor(`document.querySelectorAll('.source-target-match').length === 1`, 4000);
      const smallTarget = await page.evaluate(`(() => ({ targetLine: document.querySelectorAll('.source-target-line').length, targetMatch: document.querySelectorAll('.source-target-match').length, bandH: Math.round(document.querySelector('.source-target-line')?.getBoundingClientRect().height || 0) }))()`);
      t.eq('BRW-10 under --max-preview small rows still locate exactly with #L range and the 21px row band', [smallOpen, smallTarget.targetLine, smallTarget.targetMatch, smallTarget.bandH], [true, 1, 1, 21]);
    });
  });
  await withServer({ root, noSettings: true, extraArgs: ['--max-preview', '0'] }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/');
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await typeSearchQuery(page, 'needle');
      await waitSummary(page, '找到 6 条匹配');
      await waitRows(page, '.gs-flat-row', 6, 4000);
      const rows = await rowsSnapshot(page);
      t.eq('BRW-10 --max-preview=0 keeps every row locatable with exact #L hrefs, normal aria-label/title and raw source hrefs for Markdown/HTML', [
        rows.map((row) => row.label),
        rows.map((row) => row.title),
        rows.map((row) => row.href),
      ], [
        ['打开 big/deep.txt 第 1 行', '打开 exact.txt 第 1 行', '打开 large.html 第 1 行', '打开 large.md 第 3 行', '打开 large.txt 第 1 行', '打开 small.txt 第 1 行'],
        ['big/deep.txt', 'exact.txt', 'large.html', 'large.md', 'large.txt', 'small.txt'],
        ['/big/deep.txt#L1C1-6', '/exact.txt#L1C1-6', '/large.html?raw=1#L1C4-9', '/large.md?raw=1#L3C1-6', '/large.txt#L1C1-6', '/small.txt#L1C1-6'],
      ]);
      await realClick(page, 'a.gs-flat-row[aria-label="打开 large.txt 第 1 行"]');
      await overlayClosed(page);
      const openLine = await page.waitFor(`location.pathname === '/large.txt' && location.hash === '#L1C1-6' && document.documentElement.dataset.appReady === '1'`, 8000);
      await page.waitFor(`document.querySelectorAll('.source-target-match').length === 1`, 4000);
      const target = await page.evaluate(`(() => ({ targetLine: document.querySelectorAll('.source-target-line').length, targetMatch: document.querySelectorAll('.source-target-match').length, lite: Boolean(document.querySelector('[data-source-lite]')) }))()`);
      t.eq('BRW-10 with --max-preview=0 clicking a large file row locates the line with the source highlight and no lite page', [openLine, target.targetLine, target.targetMatch, target.lite], [true, 1, 1, false]);
    });
  });
}

// ---------------------------------------------------------------------------
// Broad results: 120 files × 20 lines = 2,400 line hits stay a constant-size
// windowed DOM; name scope 120 rows are windowed too.
// ---------------------------------------------------------------------------
async function domScale(t, ctx) {
  const root = join(ctx.fixtureTempDir, 'brw10-window-scale');
  await mkdir(root, { recursive: true });
  for (let index = 0; index < 120; index += 1) {
    const lines = Array.from({ length: 20 }, (_, line) => `scale needle ${index}-${line}`).join('\n') + '\n';
    await writeFile(join(root, `scale-${String(index).padStart(3, '0')}.txt`), lines);
  }
  await withServer({ root, unitName: 'brw10-window-scale' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/');
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await typeSearchQuery(page, 'scale needle');
      await waitSummary(page, '找到 2400 条匹配');
      await page.waitFor(`document.querySelectorAll('.gs-flat-row').length > 0`, 5000);
      await settle(page);
      await waitWindowStable(page);
      const topView = await viewSnapshot(page);
      const topWindow = await windowCheck(page);
      const topRows = await rowsSnapshot(page);
      t.eq('BRW-10 2,400 matched lines render only the viewport ±6 window (no 2,400-row DOM), list height 2,400 × 44', [
        topView.summary, topView.listHeight, topView.listInlineHeight, topView.flatRows, topView.groups,
        topView.expands, topView.caps, topView.lines, topWindow.matches, topWindow.total, topWindow.count,
        topWindow.count <= Math.ceil(topView.clientHeight / 44) + 2 * 6 + 1, topRows[0].label, topRows[0].snippetText,
      ], ['找到 2400 条匹配', 105600, '105600px', topWindow.expected.length, 0, 0, 0, 0, true, 2400, topWindow.expected.length, true, '打开 scale-000.txt 第 1 行', 'scale needle 0-0']);
      await scrollBodyTo(page, 300 * 44);
      const midView = await viewSnapshot(page);
      const midWindow = await windowCheck(page);
      const midRows = await rowsSnapshot(page);
      t.eq('BRW-10 scrolling into the middle of 2,400 lines re-windows around the viewport with no selected row in the DOM', [
        midWindow.matches, midWindow.total, midWindow.selectedIndex, midWindow.selectedOutside, midWindow.selectedInDom,
        midRows[0].id === `gs-opt-${midWindow.min + 1}`,
        midRows[0].label === `打开 scale-${String(Math.floor(midWindow.min / 20)).padStart(3, '0')}.txt 第 ${(midWindow.min % 20) + 1} 行`,
        midRows.find((row) => row.id === 'gs-opt-301')?.label,
        midRows.some((row) => row.id === 'gs-opt-1'),
        midView.scrollTop,
      ], [true, 2400, -1, false, false, true, true, '打开 scale-015.txt 第 1 行', false, 300 * 44]);
      await scrollBodyToBottom(page);
      const endWindow = await windowCheck(page);
      const endRows = await rowsSnapshot(page);
      t.eq('BRW-10 scrolling to the bottom shows the last line row (scale-119.txt line 20) with no selected row kept in the DOM', [
        endWindow.matches, endWindow.total, endWindow.selectedIndex, endWindow.selectedInDom, endRows[endRows.length - 1].id,
        endRows[endRows.length - 1].label, endRows[endRows.length - 1].snippetText,
      ], [true, 2400, -1, false, 'gs-opt-2400', '打开 scale-119.txt 第 20 行', 'scale needle 119-19']);

      // Name scope broad results (120 file rows) are windowed as well.
      await realClick(page, ".gs-tab[data-gs-scope='name']");
      await typeSearchQuery(page, 'scale-');
      await waitSummary(page, '找到 120 个结果');
      await page.waitFor(`document.querySelectorAll('.gs-name-row').length > 0`, 5000);
      await settle(page);
      await waitWindowStable(page);
      const nameTop = await viewSnapshot(page);
      const nameTopWindow = await windowCheck(page);
      t.eq('BRW-10 120 name hits render only the viewport ±6 name-row window with list height 120 × 44', [
        nameTop.listHeight, nameTop.listInlineHeight, nameTop.nameRows, nameTop.fileRows, nameTop.groups, nameTop.sections,
        nameTopWindow.matches, nameTopWindow.total, nameTopWindow.count, nameTop.selectedId,
      ], [5280, '5280px', nameTopWindow.expected.length, nameTopWindow.expected.length, 0, 0, true, 120, nameTopWindow.expected.length, '']);
      await scrollBodyToBottom(page);
      const nameBottom = await viewSnapshot(page);
      const nameBottomWindow = await windowCheck(page);
      const nameBottomRows = await rowsSnapshot(page);
      t.eq('BRW-10 scrolling the broad name list to the bottom re-windows the last file rows with no selected row in the DOM', [
        nameBottomWindow.matches, nameBottomWindow.total, nameBottomWindow.selectedOutside, nameBottomWindow.selectedInDom,
        nameBottomRows[nameBottomRows.length - 1].label, nameBottomRows[nameBottomRows.length - 1].id,
        rowLabels(nameBottomRows).includes('打开 scale-000.txt 所在目录'), nameBottom.selectedId,
      ], [true, 120, false, false, '打开 scale-119.txt 所在目录', 'gs-opt-120', false, '']);
    });
  });
}

// ---------------------------------------------------------------------------
// Mobile 390: 48px content rows and loading row inside the sheet, no overflow.
// ---------------------------------------------------------------------------
async function mobileStreaming(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'brw10-stream-mobile' }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await openSearchAt(page, server, '/docs/guide.md');
      await setProbeConfig(page, { holdAfterHits: 2 });
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await typeSearchQuery(page, '星舟');
      await waitLatestHeld(page, 2);
      await waitSummary(page, '已找到 2 条匹配');
      await waitRows(page, '.gs-flat-row', 2, 3000);
      await settle(page);
      const streaming = await viewSnapshot(page);
      const streamingRows = await rowsSnapshot(page);
      const layout = await page.evaluate(`(() => { const overlay = document.querySelector('.gs-overlay').getBoundingClientRect(); const dialog = document.querySelector('.gs-dialog').getBoundingClientRect(); const list = document.querySelector('.gs-list'); return { overlay: [Math.round(overlay.width), Math.round(overlay.height)], dialog: [Math.round(dialog.width), Math.round(dialog.height)], scrollWidth: document.documentElement.scrollWidth, innerWidth, listOverflow: list.scrollWidth > list.clientWidth + 1 }; })()`);
      t.eq('BRW-10 at 390px the streaming flat rows use 48px rows and the loading row stays inside the full-screen sheet without horizontal overflow', [
        layout.overlay, layout.dialog, layout.scrollWidth, layout.innerWidth, layout.listOverflow,
        streaming.state, streaming.summary, streaming.rowH, streaming.listHeight, streaming.listInlineHeight,
        streamingRows.map((row) => row.height), streaming.wrapHidden, streaming.spinner, streaming.statusText,
        streaming.wrapLeft >= 0, streaming.wrapRight <= 390, streaming.wrapBottom <= 844,
      ], [[390, 844], [390, 844], 390, 390, false, 'results', '已找到 2 条匹配', 48, 96, '96px', [48, 48], false, true, '正在搜索…', true, true, true]);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 10 条匹配');
      await waitRows(page, '.gs-flat-row', 10, 4000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      const done = await viewSnapshot(page);
      const doneLayout = await page.evaluate(`(() => { const list = document.querySelector('.gs-list'); return { scrollWidth: document.documentElement.scrollWidth, innerWidth, listOverflow: list.scrollWidth > list.clientWidth + 1 }; })()`);
      t.eq('BRW-10 at 390px completed content results use 48px rows, list height 480 and keep no horizontal overflow', [
        done.state, done.summary, done.rowH, done.listHeight, done.listInlineHeight, done.flatRows, done.wrapHidden,
        doneLayout.scrollWidth, doneLayout.innerWidth, doneLayout.listOverflow,
      ], ['results', '找到 10 条匹配', 48, 480, '480px', 10, true, 390, 390, false]);
      await realClick(page, '[data-gs-close]');
      t.eq('BRW-10 mobile close button dismisses the streaming-capable sheet', await overlayClosed(page), true);
    });
  });
}

// ---------------------------------------------------------------------------
// Enter semantics: hits never auto-select; Enter searches (immediately during
// debounce / after done / on a restored record), and opens a row only after an
// explicit ↑/↓ selection. Empty-query Enter does nothing.
// ---------------------------------------------------------------------------
async function enterSemantics(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'brw10-enter' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/docs/guide.md');
      // Empty query Enter: no action.
      await pressEnter(page);
      await settle(page);
      const emptyEnter = await viewSnapshot(page);
      const emptyProbe = await readSearchProbe(page);
      t.eq('BRW-10 Enter on an empty query does nothing (no request, no navigation, stays in the empty state)', [
        emptyEnter.state, emptyEnter.value, emptyEnter.focus, emptyProbe.calls.length,
        await page.evaluate(`location.pathname`), await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
      ], ['empty', '', 'gs-input', 0, '/docs/guide.md', true]);

      // Enter during the 300ms debounce starts the search immediately.
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await resultsStateIs(page, 'empty', 2000);
      await setProbeConfig(page, { holdAfterHits: 0 });
      await typeSearchQuery(page, '星舟');
      const beforeEnterCalls = await page.evaluate(`window.__searchProbe.calls.length`);
      await pressEnter(page);
      const rightAfterEnterCalls = await page.evaluate(`window.__searchProbe.calls.length`);
      await waitLatestHeld(page, 0);
      const debounceEnter = await viewSnapshot(page);
      t.eq('BRW-10 Enter during the debounce starts the search immediately (request fires before the 300ms timer, no navigation)', [
        beforeEnterCalls, rightAfterEnterCalls, debounceEnter.state, debounceEnter.summary, debounceEnter.inputAriaExpanded,
        await page.evaluate(`location.pathname`), await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
      ], [0, 1, 'results', '已找到 0 条匹配', 'true', '/docs/guide.md', true]);
      await resetProbeConfig(page);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 10 条匹配');
      await waitRows(page, '.gs-flat-row', 10, 4000);
      await settle(page);
      const done = await viewSnapshot(page);
      t.eq('BRW-10 after the Enter-started search completes the rows are shown with no auto-selection', [
        done.summary, done.selectedId, done.selectedLabel, done.active,
        (await rowsSnapshot(page)).every((row) => row.selected === 'false'),
      ], ['找到 10 条匹配', '', '', '', true]);

      // Enter without an explicit selection re-runs the same query (calls + 1, no navigation).
      await setProbeConfig(page, { holdAfterHits: 0 });
      const callsBeforeReenter = (await readSearchProbe(page)).calls.length;
      await pressEnter(page);
      await page.waitFor(`(window.__searchProbe?.calls.length || 0) === ${callsBeforeReenter + 1}`, 3000);
      await waitStreamCount(page, 2);
      await waitLatestHeld(page, 0);
      await waitSummary(page, '已找到 0 条匹配');
      const reenterStreaming = await viewSnapshot(page);
      const reenterProbe = await readSearchProbe(page);
      t.eq('BRW-10 Enter with no explicit selection re-runs the current query from scratch (calls + 1, list cleared, no navigation)', [
        reenterStreaming.state, reenterStreaming.summary, reenterStreaming.flatRows, reenterStreaming.selectedId,
        reenterStreaming.active, await page.evaluate(`location.pathname`),
        await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
        reenterProbe.calls.length, reenterProbe.calls[1].q, reenterProbe.calls[1].scope,
        reenterProbe.calls[0].q === reenterProbe.calls[1].q && reenterProbe.calls[0].scope === reenterProbe.calls[1].scope,
      ], ['results', '已找到 0 条匹配', 0, '', '', '/docs/guide.md', true, 2, '星舟', 'content', true]);
      await resetProbeConfig(page);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 10 条匹配');
      await waitRows(page, '.gs-flat-row', 10, 4000);
      await settle(page);

      // ArrowDown from -1 selects row 0; Enter then opens that row.
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      await arrowDownTimes(page, 1);
      await page.waitFor(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') === 'gs-opt-1'`, 2000);
      const selected = await viewSnapshot(page);
      t.eq('BRW-10 ArrowDown from no selection selects row 0 (gs-opt-1)', [selected.selectedId, selected.selectedLabel, selected.active], ['gs-opt-1', '打开 .env 第 1 行', 'gs-opt-1']);
      await pressEnter(page);
      await overlayClosed(page);
      const opened = await page.waitFor(`location.pathname === '/.env' && location.hash === '#L1C15-16' && document.documentElement.dataset.appReady === '1'`, 8000);
      t.eq('BRW-10 ArrowDown followed by Enter opens the explicitly selected content row', opened, true);

      // Restored record keeps the highlighted row + aria-activedescendant, but Enter still searches.
      await reopenSearch(page);
      await waitSummary(page, '找到 10 条匹配');
      await waitRows(page, '.gs-flat-row', 10, 4000);
      await settle(page);
      const restored = await viewSnapshot(page);
      t.eq('BRW-10 a restored content record shows its saved selected row and aria-activedescendant', [restored.selectedId, restored.selectedLabel, restored.active], ['gs-opt-1', '打开 .env 第 1 行', 'gs-opt-1']);
      const callsBeforeRestoredEnter = (await readSearchProbe(page)).calls.length;
      await pressEnter(page);
      await page.waitFor(`(window.__searchProbe?.calls.length || 0) === ${callsBeforeRestoredEnter + 1}`, 3000);
      await waitStreamCount(page, 3);
      await waitSummary(page, '找到 10 条匹配');
      await waitRows(page, '.gs-flat-row', 10, 4000);
      await settle(page);
      const restoredEnter = await viewSnapshot(page);
      t.eq('BRW-10 Enter on a restored record still re-runs the search (restored highlight is not an explicit selection)', [
        await page.evaluate(`location.pathname`), await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
        restoredEnter.value, restoredEnter.summary, restoredEnter.selectedId, restoredEnter.active,
        (await readSearchProbe(page)).calls.length,
      ], ['/.env', true, '星舟', '找到 10 条匹配', '', '', callsBeforeRestoredEnter + 1]);

      // ArrowUp from -1 (fresh results, no selection) selects the last row.
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      const beforeUp = await page.evaluate(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') || ''`);
      await sendKey(page, 'ArrowUp', 'ArrowUp', 38);
      await page.waitFor(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') === 'gs-opt-10'`, 2000);
      const upFromNone = await viewSnapshot(page);
      const upWindow = await windowCheck(page);
      t.eq('BRW-10 ArrowUp from no selection selects the last row (gs-opt-10) and keeps it in the DOM', [beforeUp, upFromNone.selectedId, upFromNone.selectedLabel, upFromNone.active, upWindow.matches, upWindow.selectedIndex, upWindow.selectedInDom], ['', 'gs-opt-10', '打开 中文 目录/说明.md 第 3 行', 'gs-opt-10', true, 9, true]);
    });
  });
}

// ---------------------------------------------------------------------------
// Fixed three-column content layout: snippet 1fr + file column + line column
// with fixed gaps/padding (desktop 220/56/16, mobile 104/40/8). Column widths
// and boundaries stay identical across different file-name lengths and line
// numbers 1/250/1000, long names ellipsize with the full path in title, and
// selection never changes column geometry.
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
  const columnMetrics = (page) => page.evaluate(`(() => {
    const list = document.querySelector('.gs-list');
    const cs = getComputedStyle(list);
    const rows = Array.from(document.querySelectorAll('.gs-flat-row'));
    const rect = (el) => { const r = el.getBoundingClientRect(); return { left: +r.left.toFixed(2), right: +r.right.toFixed(2), width: +r.width.toFixed(2), top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), height: +r.height.toFixed(2) }; };
    const data = rows.map((row) => {
      const style = getComputedStyle(row);
      const snippet = row.querySelector('.gs-snippet');
      const meta = row.querySelector('.gs-meta');
      const file = row.querySelector('.gs-file-name');
      const line = row.querySelector('.gs-line-number');
      const fileStyle = getComputedStyle(file);
      const lineStyle = getComputedStyle(line);
      return {
        id: row.id, label: row.getAttribute('aria-label'), title: row.getAttribute('title'), selected: row.getAttribute('aria-selected'),
        row: rect(row), grid: style.gridTemplateColumns, gap: style.columnGap, padL: style.paddingLeft, padR: style.paddingRight, height: style.height,
        snippet: rect(snippet), file: rect(file), line: rect(line),
        metaDisplay: meta ? getComputedStyle(meta).display : null,
        fileText: file.textContent, fileAlign: fileStyle.textAlign, lineAlign: lineStyle.textAlign,
        fileOverflow: fileStyle.overflow, fileEllipsis: fileStyle.textOverflow, fileWhiteSpace: fileStyle.whiteSpace,
        fileScrollWidth: file.scrollWidth, fileClientWidth: file.clientWidth,
        lineText: line.textContent, lineWhiteSpace: lineStyle.whiteSpace, lineOverflow: lineStyle.overflow,
        lineScrollWidth: line.scrollWidth, lineClientWidth: line.clientWidth,
      };
    });
    return {
      rowH: cs.getPropertyValue('--gs-flat-row-h').trim(), fileCol: cs.getPropertyValue('--gs-flat-file-col').trim(),
      lineCol: cs.getPropertyValue('--gs-flat-line-col').trim(), colGap: cs.getPropertyValue('--gs-flat-col-gap').trim(),
      rows: data, scrollWidth: document.documentElement.scrollWidth, innerWidth,
      bodyOverflow: document.querySelector('.gs-body').scrollWidth > document.querySelector('.gs-body').clientWidth + 1,
      listOverflow: list.scrollWidth > list.clientWidth + 1,
    };
  })()`);
  const spread = (values) => Math.max(...values) - Math.min(...values);
  const close = (left, right, tolerance = 0.6) => Math.abs(left - right) <= tolerance;
  const pxTokens = (grid) => (grid.match(/-?\d+(?:\.\d+)?px/g) || []);
  const fixedColumns = (metrics) => metrics.rows.map((row) => pxTokens(row.grid).slice(-2));
  await withServer({ root, unitName: 'brw10-columns' }, async (server) => {
    await ctx.withPage(async (page) => {
      await openSearchAt(page, server, '/');
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await typeSearchQuery(page, 'colhit');
      await waitSummary(page, '找到 5 条匹配');
      await waitRows(page, '.gs-flat-row', 5, 4000);
      await settle(page);
      await waitWindowStable(page);
      const m = await columnMetrics(page);
      const labels = [
        '打开 a.txt 第 1 行', '打开 a.txt 第 250 行', '打开 b.txt 第 1 行', '打开 b.txt 第 1000 行', `打开 ${longName} 第 1 行`,
      ];
      const sizes = m.rows.map((row) => row.snippet.width);
      const expectedSnippet = m.rows[0].row.width - 18 - 16 - 16 * 2 - 220 - 56;
      t.eq('BRW-10 desktop content rows use fixed 220px file / 56px line columns with a 16px gap and 18/16 padding (44px row height)', [
        m.rowH, m.fileCol, m.lineCol, m.colGap,
        m.rows.map((row) => row.row.height),
        fixedColumns(m).every((columns) => columns.length === 2),
        fixedColumns(m).map((columns) => columns[0]),
        fixedColumns(m).map((columns) => columns[1]),
        m.rows.map((row) => row.gap),
        m.rows.map((row) => row.padL),
        m.rows.map((row) => row.padR),
        m.rows.map((row) => row.metaDisplay),
      ], [
        '44px', '220px', '56px', '16px',
        Array(5).fill(44), true, Array(5).fill('220px'), Array(5).fill('56px'),
        Array(5).fill('16px'), Array(5).fill('18px'), Array(5).fill('16px'), Array(5).fill('contents'),
      ]);
      t.eq('BRW-10 the snippet column has the same width for different file-name lengths and line numbers (1/250/1000)', [
        m.rows.map((row) => row.id),
        m.rows.map((row) => row.label),
        m.rows.map((row) => row.lineText),
        m.rows.map((row) => row.fileText),
        spread(sizes) <= 0.5,
        sizes.every((width) => width > 0 && close(width, expectedSnippet)),
        m.rows.map((row) => row.file.width),
        m.rows.map((row) => row.line.width),
      ], [
        ['gs-opt-1', 'gs-opt-2', 'gs-opt-3', 'gs-opt-4', 'gs-opt-5'],
        labels,
        ['1', '250', '1', '1000', '1'],
        ['a.txt', 'a.txt', 'b.txt', 'b.txt', longName],
        true, true, Array(5).fill(220), Array(5).fill(56),
      ]);
      t.eq('BRW-10 column boundaries are identical across rows: snippet | 16 | file 220 | 16 | line 56 | 16 padding, right-aligned file/line', [
        m.rows.every((row) => close(row.snippet.left, row.row.left + 18)),
        m.rows.every((row) => close(row.snippet.right + 16, row.file.left)),
        m.rows.every((row) => close(row.file.right + 16, row.line.left)),
        m.rows.every((row) => close(row.line.right, row.row.right - 16)),
        spread(m.rows.map((row) => row.file.left)) <= 0.5,
        spread(m.rows.map((row) => row.line.left)) <= 0.5,
        m.rows.map((row) => row.fileAlign),
        m.rows.map((row) => row.lineAlign),
        m.rows.map((row) => row.fileWhiteSpace),
        m.rows.map((row) => row.lineWhiteSpace),
      ], [
        true, true, true, true, true, true,
        Array(5).fill('right'), Array(5).fill('right'), Array(5).fill('nowrap'), Array(5).fill('nowrap'),
      ]);
      t.eq('BRW-10 long file names use ellipsis in the fixed 220px column while the row title keeps the full path; line numbers 1/250/1000 fit', [
        m.rows[4].fileOverflow, m.rows[4].fileEllipsis,
        m.rows[4].fileScrollWidth > m.rows[4].fileClientWidth,
        m.rows[4].title, m.rows[4].label,
        m.rows.every((row) => row.lineScrollWidth <= row.lineClientWidth + 1),
        m.rows[3].lineText,
      ], [
        'hidden', 'ellipsis', true, longName, labels[4], true, '1000',
      ]);
      t.eq('BRW-10 content rows start unselected; selecting one row does not change any column width or boundary', [
        m.rows.every((row) => row.selected === 'false'),
        await page.evaluate(`document.querySelectorAll('.gs-flat-row [aria-selected="true"]').length + document.querySelectorAll('.gs-flat-row[aria-selected="true"]').length`),
      ], [true, 0]);
      await arrowDownTimes(page, 1);
      await page.waitFor(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') === 'gs-opt-1'`, 2000);
      await settle(page);
      const selectedMetrics = await columnMetrics(page);
      const geometry = (metrics) => metrics.rows.map((row) => [row.id, row.snippet.left, row.snippet.width, row.file.left, row.file.width, row.line.left, row.line.width, row.row.height, row.grid]);
      t.eq('BRW-10 selection changes only the selected style: columns, boundaries and snippet widths stay identical', [
        selectedMetrics.rows[0].selected,
        selectedMetrics.rows.slice(1).every((row) => row.selected === 'false'),
        JSON.stringify(geometry(selectedMetrics)) === JSON.stringify(geometry(m)),
        spread(selectedMetrics.rows.map((row) => row.snippet.width)) <= 0.5,
      ], ['true', true, true, true]);

      // Mobile (≤600px): 104/40/8 fixed columns, 48px rows, 12/10 padding, no horizontal overflow.
      await page.setViewport(390, 844);
      await page.waitFor(`innerWidth === 390`, 2000);
      await settle(page);
      await waitWindowStable(page);
      const mobile = await columnMetrics(page);
      const mobileSizes = mobile.rows.map((row) => row.snippet.width);
      const mobileExpectedSnippet = mobile.rows[0].row.width - 12 - 10 - 8 * 2 - 104 - 40;
      t.eq('BRW-10 at 390px content rows use 48px rows and fixed 104px file / 40px line columns with an 8px gap and 12/10 padding', [
        mobile.rowH, mobile.fileCol, mobile.lineCol, mobile.colGap,
        mobile.rows.map((row) => row.row.height),
        fixedColumns(mobile).length === 5 && fixedColumns(mobile).every((columns) => columns.length === 2),
        fixedColumns(mobile).map((columns) => columns[0]),
        fixedColumns(mobile).map((columns) => columns[1]),
        mobile.rows.map((row) => row.gap),
        mobile.rows.map((row) => row.padL),
        mobile.rows.map((row) => row.padR),
        mobile.rows.map((row) => row.file.width),
        mobile.rows.map((row) => row.line.width),
      ], [
        '48px', '104px', '40px', '8px',
        Array(5).fill(48), true, Array(5).fill('104px'), Array(5).fill('40px'),
        Array(5).fill('8px'), Array(5).fill('12px'), Array(5).fill('10px'),
        Array(5).fill(104), Array(5).fill(40),
      ]);
      t.eq('BRW-10 at 390px the snippet column stays equal across rows, long names still ellipsize, line numbers fit and nothing overflows horizontally', [
        spread(mobileSizes) <= 0.5,
        mobileSizes.every((width) => width > 0 && close(width, mobileExpectedSnippet)),
        mobile.rows.every((row) => close(row.snippet.left, row.row.left + 12)),
        mobile.rows.every((row) => close(row.snippet.right + 8, row.file.left)),
        mobile.rows.every((row) => close(row.file.right + 8, row.line.left)),
        mobile.rows.every((row) => close(row.line.right, row.row.right - 10)),
        mobile.rows[4].fileScrollWidth > mobile.rows[4].fileClientWidth,
        mobile.rows.every((row) => row.lineScrollWidth <= row.lineClientWidth + 1),
        mobile.rows.every((row) => row.row.right <= mobile.innerWidth + 0.5 && row.row.left >= -0.5),
        mobile.scrollWidth, mobile.innerWidth, mobile.bodyOverflow, mobile.listOverflow,
        mobile.rows[4].title,
      ], [
        true, true, true, true, true, true, true, true, true,
        390, 390, false, false, longName,
      ]);
    });
  });
}

export async function runBrw10Stream(t, ctx) {
  await streamingLifecycle(t, ctx);
  await appendAndWindow(t, ctx);
  await interruptionRestore(t, ctx);
  await failureRetry(t, ctx);
  await locateFalseOpenMode(t, ctx);
  await domScale(t, ctx);
  await mobileStreaming(t, ctx);
  await enterSemantics(t, ctx);
  await columnLayout(t, ctx);
}
