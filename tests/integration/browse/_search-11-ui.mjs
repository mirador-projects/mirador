// BRW-11: directory-name hits in the global search UI — real Chrome. Name
// rows are windowed flat-list rows (icon + path, no group/section wrapper);
// all 55 directory hits stream in one ranked response (no pagination/cursor),
// and clicking a directory row locates+highlights the folder in its parent.
import { mkdir } from 'node:fs/promises';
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
  resetProbeConfig,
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
const activeLabel = (page) => page.evaluate(`document.querySelector('.gs-list [aria-selected="true"]')?.getAttribute('aria-label') || ''`);
const waitLatestHeld = (page, hits, timeout = 5000) => page.waitFor(`(() => { const list = window.__searchProbe?.streams || []; const s = list[list.length - 1]; return Boolean(s) && s.held === true && s.holdAt === ${hits} && s.hitsDelivered === ${hits}; })()`, timeout);

const rowInView = (name) => `(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === ${JSON.stringify(name)}); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`;

const dirRows = (page) => page.evaluate(`(() => Array.from(document.querySelectorAll('.gs-dir')).map((a) => ({ label: a.getAttribute('aria-label'), href: a.getAttribute('href'), path: a.getAttribute('data-gs-path'), icon: a.querySelector('.icon')?.getAttribute('data-icon'), text: a.querySelector('.gs-file-path')?.textContent, role: a.getAttribute('role'), lines: a.querySelectorAll('.gs-line').length, expand: a.querySelectorAll('[data-gs-expand]').length, fileClass: a.classList.contains('gs-file'), dirClass: a.classList.contains('gs-dir'), scene: a.getAttribute('data-loading-scene') })))()`);

const clickDir = (page, path) => realClick(page, `.gs-dir[data-gs-path="${path}"]`);
const rowInViewExpr = (name) => rowInView(name);
const rowLabels = (rows) => rows.map((row) => row.label);

export async function runBrw11Ui(t, ctx) {
  const root = ctx.fixtureRoot;
  await mkdir(join(root, 'docs/empty'), { recursive: true });
  await mkdir(join(root, '中文 目录/空 子目录'), { recursive: true });
  for (let index = 0; index < 55; index += 1) {
    await mkdir(join(root, `m-${String(index).padStart(2, '0')}`), { recursive: true });
  }

  await withServer({ root, unitName: 'brw11-ui' }, async (server) => {
    await ctx.withPage(async (page) => {
      const openAt = async (path) => {
        await page.goto(`${server.url}${path}`);
        await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 8000);
        await installSearchProbe(page);
        await realClick(page, '#gs-trigger');
        await overlayOpen(page);
        const focused = await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
        await waitDialogSettled(page);
        return focused;
      };

      // ---------- Copy names directory hits and the aligned search scope ----------
      await openAt('/top.md');
      const copy = await page.evaluate(`(() => ({ placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), label: document.getElementById('gs-input')?.getAttribute('aria-label'), scopeHint: Boolean(document.querySelector('.gs-scope')), tabs: Array.from(document.querySelectorAll('.gs-tab')).map((b) => [b.textContent, b.getAttribute('aria-selected')]), empty: document.querySelector('.gs-state-text')?.textContent }))()`);
      t.eq('BRW-11 name scope copy and tabs, with no scope hint line', copy, { placeholder: '搜索文件名或目录名', label: '搜索文件名或目录名', scopeHint: false, tabs: [['名称', 'true'], ['内容', 'false']], empty: '输入关键词，搜索文件名或目录名。' });

      // ---------- Directory hits render as single folder rows beside file rows ----------
      await typeSearchQuery(page, 'docs');
      await waitSummary(page, '找到 5 个结果');
      await page.waitFor(`document.querySelectorAll('.gs-dir').length === 3 && document.querySelectorAll('.gs-name-row.gs-file').length === 2`, 3000);
      const view = await viewSnapshot(page);
      const docsRows = await rowsSnapshot(page);
      const docsWindow = await windowCheck(page);
      t.eq('BRW-11 directory hits render as folder rows in the windowed name list beside file rows in global rank order', [
        view.summary, view.optionCount, view.rowCount, view.dirRows, view.fileRows, view.nameRows, view.groups, view.sections,
        view.lines, view.expands, view.rowH, view.listHeight, view.listInlineHeight, docsWindow.matches, docsWindow.total,
        docsWindow.actual,
      ].map((value) => value), ['找到 5 个结果', 5, 5, 3, 2, 5, 0, 0, 0, 0, 44, 220, '220px', true, 5, [0, 1, 2, 3, 4]]);
      t.eq('BRW-11 the streamed path rows keep global rank order (dirs before deeper path-only files)', docsRows.map((row) => row.label), [
        '打开 docs 的上级目录', '打开 docs/empty 的上级目录', '打开 docs/features 的上级目录', '打开 docs/guide.md 所在目录', '打开 docs/features/a.txt 所在目录',
      ]);
      t.eq('BRW-11 directory rows are folder-link options with a trailing slash, icon, data-gs-path and no content lines or expand button', await dirRows(page), [
        { label: '打开 docs 的上级目录', href: '/', path: 'docs', icon: 'folder', text: 'docs/', role: 'option', lines: 0, expand: 0, fileClass: false, dirClass: true, scene: 'generic' },
        { label: '打开 docs/empty 的上级目录', href: '/docs/', path: 'docs/empty', icon: 'folder', text: 'docs/empty/', role: 'option', lines: 0, expand: 0, fileClass: false, dirClass: true, scene: 'generic' },
        { label: '打开 docs/features 的上级目录', href: '/docs/', path: 'docs/features', icon: 'folder', text: 'docs/features/', role: 'option', lines: 0, expand: 0, fileClass: false, dirClass: true, scene: 'generic' },
      ]);
      t.eq('BRW-11 directory rows highlight the matched name with mark and file rows keep the file icon + data-gs-path', [
        await page.evaluate(`Array.from(document.querySelectorAll('.gs-dir mark')).map((m) => m.textContent)`),
        docsRows.slice(3).map((row) => [row.className, row.icon, row.dataGsPath, row.label]),
        view.selectedId, view.selectedLabel, view.active,
      ], [['docs', 'docs', 'docs'], [['gs-item gs-name-row gs-file', 'draft', 'docs/guide.md', '打开 docs/guide.md 所在目录'], ['gs-item gs-name-row gs-file', 'draft', 'docs/features/a.txt', '打开 docs/features/a.txt 所在目录']], '', '', '']);

      // ---------- Click a root-level directory hit: parent directory + centered highlight ----------
      await clickDir(page, 'docs');
      const rootJump = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInViewExpr('docs')}`, 8000);
      const rootState = await page.evaluate(`(() => ({ highlighted: document.querySelectorAll('.dir-row.is-return').length, name: document.querySelector('.dir-row.is-return')?.dataset.name || '', record: sessionStorage.getItem('mirador:dir-return'), source: Boolean(document.querySelector('.source-wrap')), overlay: Boolean(document.querySelector('[data-gs-overlay]')) }))()`);
      t.eq('BRW-11 clicking a root-level directory hit opens its parent directory and centers + highlights the folder row, not the directory', [rootJump, rootState.highlighted, rootState.name, rootState.record, rootState.source, rootState.overlay], [true, 1, 'docs', null, false, false]);
      await page.waitFor(`document.querySelectorAll('.dir-row.is-return').length === 0`, 5000);
      t.eq('BRW-11 the directory highlight clears after its flash window', await page.evaluate(`document.querySelectorAll('.dir-row.is-return').length`), 0);

      // ---------- Nested directory hit: parent is /docs/, folder row features highlighted ----------
      await openAt('/top.md');
      await typeSearchQuery(page, 'features');
      await waitSummary(page, '找到 1 个结果');
      await waitRows(page, '.gs-dir', 1, 3000);
      const nestedRows = await dirRows(page);
      t.eq('BRW-11 a nested directory hit carries its relative path and the parent directory href', nestedRows.map((row) => [row.path, row.href, row.text]), [['docs/features', '/docs/', 'docs/features/']]);
      await clickDir(page, 'docs/features');
      const nestedJump = await page.waitFor(`location.pathname === '/docs/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInViewExpr('features')}`, 8000);
      t.eq('BRW-11 clicking a nested directory hit opens its parent directory and highlights the folder row instead of entering it', [nestedJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`), await page.evaluate(`Boolean(document.querySelector('.dir-row.is-return')) && !location.pathname.startsWith('/docs/features')`)], [true, null, true]);

      // ---------- Empty directory hit: searchable and highlighted in its parent listing ----------
      await openAt('/top.md');
      await typeSearchQuery(page, 'empty');
      await waitSummary(page, '找到 1 个结果');
      await waitRows(page, '.gs-dir', 1, 3000);
      t.eq('BRW-11 an empty directory is rendered as a directory row', (await dirRows(page)).map((row) => [row.path, row.href]), [['docs/empty', '/docs/']]);
      await clickDir(page, 'docs/empty');
      const emptyJump = await page.waitFor(`location.pathname === '/docs/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInViewExpr('empty')}`, 8000);
      t.eq('BRW-11 clicking an empty-directory hit highlights the empty folder row in its parent listing', [emptyJump, await page.evaluate(`Boolean(document.querySelector('.dir-row.is-return[data-name="empty"]'))`), await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], [true, true, null]);

      // ---------- Unicode directory hit ----------
      await openAt('/top.md');
      await typeSearchQuery(page, '中文');
      await waitSummary(page, '找到 3 个结果');
      await waitRows(page, '.gs-dir', 2, 3000);
      t.eq('BRW-11 unicode directory hits render with encoded parent hrefs', (await dirRows(page)).map((row) => [row.path, row.text]), [['中文 目录', '中文 目录/'], ['中文 目录/空 子目录', '中文 目录/空 子目录/']]);
      const unicodeDirHref = `/${encodeURIComponent('中文 目录')}/`;
      t.eq('BRW-11 unicode query also matches the file path row beside the directory rows', (await rowsSnapshot(page)).map((row) => [row.label, row.href]), [['打开 中文 目录 的上级目录', '/'], ['打开 中文 目录/空 子目录 的上级目录', unicodeDirHref], ['打开 中文 目录/说明.md 所在目录', unicodeDirHref]]);
      await clickDir(page, '中文 目录');
      const unicodeJump = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInViewExpr('中文 目录')}`, 8000);
      t.eq('BRW-11 clicking a unicode directory hit highlights its folder row in the root listing', [unicodeJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], [true, null]);

      // ---------- Far-down directory hit: scrolled into view and highlighted ----------
      await openAt('/top.md');
      await typeSearchQuery(page, 'm-35');
      await waitSummary(page, '找到 1 个结果');
      await waitRows(page, '.gs-dir', 1, 3000);
      t.eq('BRW-11 a far-down directory is a directory hit', (await dirRows(page)).map((row) => row.path), ['m-35']);
      await clickDir(page, 'm-35');
      const farReady = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInViewExpr('m-35')}`, 8000);
      const farState = await page.evaluate(`(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => r.dataset.name === 'm-35'); const rect = row?.getBoundingClientRect(); const card = document.querySelector('.content-card'); return { highlighted: Boolean(row), visible: Boolean(rect && rect.top >= 0 && rect.bottom <= innerHeight), scrollTop: card ? Math.round(card.scrollTop) : -1, record: sessionStorage.getItem('mirador:dir-return'), source: Boolean(document.querySelector('.source-wrap')) }; })()`);
      t.eq('BRW-11 clicking a far-down directory hit scrolls the folder row into view and highlights it', [farReady, farState.highlighted, farState.visible, farState.scrollTop > 0, farState.record, farState.source], [true, true, true, true, null, false]);
      await page.waitFor(`document.querySelectorAll('.dir-row.is-return').length === 0`, 5000);
      t.eq('BRW-11 the far-down directory highlight clears after its flash window', await page.evaluate(`document.querySelectorAll('.dir-row.is-return').length`), 0);

      // ---------- Keyboard Enter on a selected directory row ----------
      await openAt('/top.md');
      await typeSearchQuery(page, 'docs');
      await waitSummary(page, '找到 5 个结果');
      await waitRows(page, '.gs-dir', 3, 3000);
      const noSelection = await activeLabel(page);
      const callsBeforeNoSelectionEnter = (await readSearchProbe(page)).calls.length;
      await pressEnter(page);
      await page.waitFor(`(window.__searchProbe?.calls.length || 0) === ${callsBeforeNoSelectionEnter + 1}`, 3000);
      await waitSummary(page, '找到 5 个结果');
      await waitRows(page, '.gs-dir', 3, 3000);
      const afterNoSelectionEnter = await page.evaluate(`(() => ({ path: location.pathname, overlay: Boolean(document.querySelector('[data-gs-overlay]')), active: document.querySelector('.gs-list [aria-selected="true"]')?.id || '', selectedCount: document.querySelectorAll('.gs-list [aria-selected="true"]').length }))()`);
      t.eq('BRW-11 Enter without an explicit selection re-runs the name search instead of opening the first directory row', [
        noSelection, afterNoSelectionEnter.path, afterNoSelectionEnter.overlay, afterNoSelectionEnter.active,
        afterNoSelectionEnter.selectedCount, (await readSearchProbe(page)).calls.length,
      ], ['', '/top.md', true, '', 0, callsBeforeNoSelectionEnter + 1]);
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      await sendKey(page, 'ArrowDown', 'ArrowDown', 40);
      await page.waitFor(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') === 'gs-opt-1'`, 2000);
      const selectedBefore = await activeLabel(page);
      await pressEnter(page);
      const keyJump = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInViewExpr('docs')}`, 8000);
      t.eq('BRW-11 Enter on the selected directory option opens its parent directory and highlights the folder row', [selectedBefore, keyJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], ['打开 docs 的上级目录', true, null]);

      // ---------- File rows in the same query keep their parent-directory navigation ----------
      await openAt('/top.md');
      await typeSearchQuery(page, 'docs');
      await waitSummary(page, '找到 5 个结果');
      await waitRows(page, '.gs-name-row.gs-file', 2, 3000);
      await realClick(page, 'a[aria-label="打开 docs/guide.md 所在目录"]');
      const fileJump = await page.waitFor(`location.pathname === '/docs/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInViewExpr('guide.md')}`, 8000);
      t.eq('BRW-11 file rows beside directory rows still open the parent directory and highlight the file row', [fileJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], [true, null]);

      // ---------- Clicking a directory row during a paused name stream interrupts it and restores the data record ----------
      await openAt('/top.md');
      await setProbeConfig(page, { holdAfterHits: 3 });
      await typeSearchQuery(page, 'docs');
      await waitLatestHeld(page, 3);
      await waitSummary(page, '已找到 3 个结果');
      await waitRows(page, '.gs-dir', 3, 3000);
      const dirClickBefore = await readSearchProbe(page);
      await clickDir(page, 'docs');
      const dirClickClosed = await overlayClosed(page);
      const dirClickNav = await page.waitFor(`location.pathname === '/' && document.documentElement.dataset.appReady === '1' && ${rowInViewExpr('docs')}`, 8000);
      const dirClickProbe = await readSearchProbe(page);
      t.eq('BRW-11 clicking a streamed directory row aborts the stream, closes the overlay and locates the folder row', [
        dirClickClosed, dirClickNav, dirClickProbe.aborts > dirClickBefore.aborts, dirClickProbe.streams[0].aborted, dirClickProbe.calls.length,
      ], [true, true, true, true, 1]);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitSummary(page, '已找到 3 个结果');
      await waitRows(page, '.gs-dir', 3, 3000);
      await settle(page);
      const dirRestored = await viewSnapshot(page);
      const dirRestoredRows = await rowsSnapshot(page);
      const dirRestoredWindow = await windowCheck(page);
      t.eq('BRW-11 reopening after a streamed directory click restores the interrupted 3 directory rows from data without a new request', [
        dirRestored.state, dirRestored.summary, dirRestoredRows.map((row) => row.label), dirRestored.value, dirRestored.activeTab,
        dirRestored.wrapHidden, dirRestored.focus, dirRestoredWindow.matches, dirRestoredWindow.total,
        (await readSearchProbe(page)).calls.length,
      ], ['results', '已找到 3 个结果', ['打开 docs 的上级目录', '打开 docs/empty 的上级目录', '打开 docs/features 的上级目录'], 'docs', '名称', true, 'gs-input', true, 3, 1]);
      await releaseProbeAll(page);
      await settle(page);
      t.eq('BRW-11 an aborted directory stream appends no late rows to the restored list', [(await viewSnapshot(page)).summary, (await rowsSnapshot(page)).length, (await readSearchProbe(page)).calls.length], ['已找到 3 个结果', 3, 1]);
      await pressEscape(page);
      await overlayClosed(page);

      // ---------- 55 directory hits stream in full, windowed DOM only ----------
      await openAt('/top.md');
      await setProbeConfig(page, { holdAfterHits: 10 });
      await typeSearchQuery(page, 'm-');
      await waitLatestHeld(page, 10);
      await waitSummary(page, '已找到 10 个结果');
      await waitRows(page, '.gs-dir', 10, 3000);
      const streamingDirs = await viewSnapshot(page);
      const streamingRows = await rowsSnapshot(page);
      t.eq('BRW-11 the name directory stream grows 已找到 N 个结果 in rank order with the fixed loading row and no stop/continue button', [
        streamingDirs.state, streamingDirs.summary, streamingDirs.dirRows, streamingRows.map((row) => row.dataGsPath),
        streamingDirs.wrapHidden, streamingDirs.statusText, streamingDirs.spinner, streamingDirs.hasStopButton, streamingDirs.hasContinueButton,
        streamingDirs.rowH, streamingDirs.listHeight,
      ], ['results', '已找到 10 个结果', 10, Array.from({ length: 10 }, (_, index) => `m-${String(index).padStart(2, '0')}`), false, '正在搜索…', true, false, false, 44, 440]);
      const dirsBeforeRelease = streamingRows.map((row) => row.dataGsPath);
      await resetProbeConfig(page);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 55 个结果');
      await page.waitFor(`document.querySelectorAll('.gs-dir').length > 0 && document.querySelector('.gs-more-wrap')?.hidden === true`, 5000);
      await settle(page);
      const allDirs = await viewSnapshot(page);
      const allWindow = await windowCheck(page);
      const allRows = await rowsSnapshot(page);
      const expectedDirs = Array.from({ length: 55 }, (_, index) => `m-${String(index).padStart(2, '0')}`);
      const probe = await readSearchProbe(page);
      t.eq('BRW-11 releasing the stream appends the remaining 45 directory rows into a single windowed ranked list (55 data rows, 2420px list, DOM window < 55)', [
        allDirs.state, allDirs.summary, allDirs.listHeight, allDirs.listInlineHeight, allDirs.groups, allDirs.sections,
        allWindow.matches, allWindow.total, allWindow.count < 55, allRows[0].label, allRows[0].id,
        allRows.slice(0, 10).every((row, index) => row.dataGsPath === dirsBeforeRelease[index]),
        allDirs.wrapHidden, allDirs.busy,
      ], ['results', '找到 55 个结果', 2420, '2420px', 0, 0, true, 55, true, '打开 m-00 的上级目录', 'gs-opt-1', true, true, '']);
      t.eq('BRW-11 the 55-directory stream is one name-scope request without a legacy cursor', [
        probe.calls.length, probe.calls[0].q, probe.calls[0].scope,
        new URL(probe.calls[0].url, server.url).searchParams.has('cursor'),
        probe.streams.length, probe.streams[0].hitsDelivered, probe.streams[0].finished,
        allDirs.optionCount === allWindow.count,
      ], [1, 'm-', 'name', false, 1, 55, true, true]);

      await page.evaluate(`(() => { const body = document.querySelector('.gs-body'); body.scrollTop = body.scrollHeight; })()`);
      await page.waitFor(`(() => { const b = document.querySelector('.gs-body'); return Math.abs(b.scrollTop - (b.scrollHeight - b.clientHeight)) <= 2; })()`, 2000);
      await settle(page);
      await waitWindowStable(page);
      const bottomWindow = await windowCheck(page);
      const bottomRows = await rowsSnapshot(page);
      t.eq('BRW-11 scrolling the 55-directory list to the bottom re-windows the last folder rows with no selected row in the DOM', [
        bottomWindow.matches, bottomWindow.total, bottomWindow.selectedOutside, bottomWindow.selectedInDom,
        bottomRows[bottomRows.length - 1].label, bottomRows[bottomRows.length - 1].id,
        bottomRows[bottomRows.length - 1].dataGsPath === 'm-54',
        rowLabels(bottomRows).includes('打开 m-00 的上级目录'),
      ], [true, 55, false, false, '打开 m-54 的上级目录', 'gs-opt-55', true, false]);
    });

    // ---------- Mobile: directory rows stay inside the sheet at 390px with 48px rows ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/top.md`);
      await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
      await installSearchProbe(page);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await typeSearchQuery(page, 'docs');
      await waitSummary(page, '找到 5 个结果');
      await waitRows(page, '.gs-dir', 3, 3000);
      await settle(page);
      const mobile = await page.evaluate(`(() => { const list = document.querySelector('.gs-list'); const dir = document.querySelector('.gs-dir'); const rect = dir?.getBoundingClientRect(); return { dirs: document.querySelectorAll('.gs-dir').length, files: document.querySelectorAll('.gs-name-row.gs-file').length, scrollWidth: document.documentElement.scrollWidth, innerWidth, listOverflow: list.scrollWidth > list.clientWidth + 1, dirInside: Boolean(rect && rect.left >= 0 && rect.right <= innerWidth + 0.5), dirHeight: rect ? Math.round(rect.height) : 0, rowH: Number.parseFloat(getComputedStyle(list).getPropertyValue('--gs-flat-row-h')), overflowY: getComputedStyle(document.querySelector('.gs-file-path')).overflow === 'hidden' }; })()`);
      t.eq('BRW-11 mobile directory rows stay inside the full-screen sheet at 390px with 48px windowed row height and no horizontal overflow', [mobile.dirs, mobile.files, mobile.scrollWidth, mobile.innerWidth, mobile.listOverflow, mobile.dirInside, mobile.dirHeight, mobile.rowH, mobile.overflowY], [3, 2, 390, 390, false, true, 48, 48, true]);
    });
  });
}
