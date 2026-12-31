// BRW-11: directory-name hits in the global search UI — real Chrome. Name
// rows are windowed flat-list rows (icon + path, no group/section wrapper);
// searching happens only on explicit submit (Enter, the leading .gs-submit icon
// or the visible 搜索 .gs-submit-text button; typing never requests); hits are
// never selected and arrows do not select rows; all 55 directory hits stream
// in one ranked response; clicking a directory row locates+highlights the
// folder in its parent; long directory paths use the 12/160 window with a
// visible mark and full-path title on desktop and mobile.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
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

const NAME_EMPTY = '输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。';
const FOOT = 'Enter 搜索 · Esc 关闭';
const waitSummary = (page, text, timeout = 5000) => page.waitFor(`document.querySelector('.gs-summary')?.textContent === ${JSON.stringify(text)}`, timeout);
const waitRows = (page, selector, count, timeout = 5000) => page.waitFor(`document.querySelectorAll(${JSON.stringify(selector)}).length === ${count}`, timeout);
const waitLatestHeld = (page, hits, timeout = 5000) => page.waitFor(`(() => { const list = window.__searchProbe?.streams || []; const s = list[list.length - 1]; return Boolean(s) && s.held === true && s.holdAt === ${hits} && s.hitsDelivered === ${hits}; })()`, timeout);
const selectedLabel = (page) => page.evaluate(`document.querySelector('.gs-list [aria-selected="true"]')?.getAttribute('aria-label') || ''`);
const selectedCount = (page) => page.evaluate(`document.querySelectorAll('.gs-list [aria-selected="true"]').length`);
const ariaDesc = (page) => page.evaluate(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant')`);
const noSelectionFields = (view, rows, win) => [view.selectedId, view.selectedLabel, view.active, view.ariaActiveDescendant, rows.every((row) => row.selected === 'false'), win.selectedIndex, win.hasSelectedRow];
const rowInView = (name) => `(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === ${JSON.stringify(name)}); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`;
const dirRows = (page) => page.evaluate(`(() => Array.from(document.querySelectorAll('.gs-dir')).map((a) => ({ label: a.getAttribute('aria-label'), href: a.getAttribute('href'), path: a.getAttribute('data-gs-path'), title: a.getAttribute('title'), icon: a.querySelector('.icon')?.getAttribute('data-icon'), text: a.querySelector('.gs-file-path')?.textContent, role: a.getAttribute('role'), lines: a.querySelectorAll('.gs-line').length, expand: a.querySelectorAll('[data-gs-expand]').length, fileClass: a.classList.contains('gs-file'), dirClass: a.classList.contains('gs-dir'), scene: a.getAttribute('data-loading-scene') })))()`);
const clickDir = (page, path) => realClick(page, `.gs-dir[data-gs-path='${path}']`);
const rowLabels = (rows) => rows.map((row) => row.label);
const arrowDown = (page) => sendKey(page, 'ArrowDown', 'ArrowDown', 40);
const arrowUp = (page) => sendKey(page, 'ArrowUp', 'ArrowUp', 38);

export async function runBrw11Ui(t, ctx) {
  const root = ctx.fixtureRoot;
  await mkdir(join(root, 'docs/empty'), { recursive: true });
  await mkdir(join(root, '中文 目录/空 子目录'), { recursive: true });
  for (let index = 0; index < 55; index += 1) {
    await mkdir(join(root, `m-${String(index).padStart(2, '0')}`), { recursive: true });
  }
  const longParent = `parent-${'p'.repeat(70)}`;
  const longDirName = `target-needle-dir-${'q'.repeat(90)}`;
  const longPath = `${longParent}/${longDirName}`;
  await mkdir(join(root, longParent, longDirName), { recursive: true });
  const needleIndex = longPath.indexOf('needle');
  const expectedLongDir = `…${longPath.slice(needleIndex - 12)}/`;
  const longParentHref = `/${encodeURIComponent(longParent)}/`;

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

      // ---------- New name-scope copy, search button, no request while typing ----------
      await openAt('/top.md');
      const copy = await page.evaluate(`(() => { const field = document.querySelector('.gs-field').getBoundingClientRect(); const input = document.getElementById('gs-input').getBoundingClientRect(); const text = document.querySelector('.gs-submit-text').getBoundingClientRect(); return { placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), label: document.getElementById('gs-input')?.getAttribute('aria-label'), scopeHint: Boolean(document.querySelector('.gs-scope')), tabs: Array.from(document.querySelectorAll('.gs-tab')).map((b) => [b.textContent, b.getAttribute('aria-selected')]), empty: document.querySelector('.gs-state-text')?.textContent, footHidden: document.querySelector('.gs-foot')?.hidden, footText: document.querySelector('.gs-foot')?.textContent, submit: [document.querySelector('.gs-submit')?.getAttribute('aria-label'), document.querySelector('.gs-submit')?.getAttribute('title'), Boolean(document.querySelector('.gs-submit'))], submitText: [document.querySelector('.gs-submit-text')?.textContent, document.querySelector('.gs-submit-text')?.getAttribute('type'), document.querySelector('.gs-submit-text')?.className, document.querySelector('.gs-submit-text')?.hasAttribute('data-gs-submit-text')], textH: Math.round(text.height), textInside: text.left >= field.left - 0.5 && text.right <= field.right + 0.5 && text.top >= field.top - 0.5 && text.bottom <= field.bottom + 0.5, textAfterInput: text.left >= input.right - 0.5, ariaDesc: document.getElementById('gs-input')?.getAttribute('aria-activedescendant') }; })()`);
      t.eq('BRW-11 name scope uses the new Enter/click-search empty copy, the Enter 搜索 hint, the icon button and the visible 搜索 text button, with no scope hint or selected row', copy, { placeholder: '搜索文件名或目录名', label: '搜索文件名或目录名', scopeHint: false, tabs: [['名称', 'true'], ['内容', 'false']], empty: NAME_EMPTY, footHidden: true, footText: FOOT, submit: ['搜索', '搜索', true], submitText: ['搜索', 'button', 'action primary gs-submit-text', true], textH: 40, textInside: true, textAfterInput: true, ariaDesc: null });
      await typeSearchQuery(page, 'docs');
      await settle(page);
      t.eq('BRW-11 typing docs in 名称 sends no request and keeps the empty state', [(await viewSnapshot(page)).state, (await viewSnapshot(page)).summary, (await viewSnapshot(page)).value, (await readSearchProbe(page)).calls.length, await selectedCount(page), await ariaDesc(page)], ['empty', null, 'docs', 0, 0, null]);

      // ---------- The visible 搜索 text button submits; directory hits render as single folder rows beside file rows ----------
      await clickSearchTextButton(page);
      await waitSummary(page, '找到 5 个结果');
      await page.waitFor(`document.querySelectorAll('.gs-dir').length === 3 && document.querySelectorAll('.gs-name-row.gs-file').length === 2`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const view = await viewSnapshot(page);
      const docsRows = await rowsSnapshot(page);
      const docsWindow = await windowCheck(page);
      t.eq('BRW-11 directory hits render as folder rows in the windowed name list beside file rows in global rank order, with no selection', [
        view.summary, view.optionCount, view.rowCount, view.dirRows, view.fileRows, view.nameRows, view.groups, view.sections,
        view.lines, view.expands, view.rowH, view.listHeight, view.listInlineHeight, docsWindow.matches, docsWindow.total,
        docsWindow.actual, view.selectedId, view.selectedLabel, view.active, view.ariaActiveDescendant, docsWindow.hasSelectedRow,
        view.focus, (await readSearchProbe(page)).calls[0].q, (await readSearchProbe(page)).calls[0].scope, (await readSearchProbe(page)).calls.length,
      ], ['找到 5 个结果', 5, 5, 3, 2, 5, 0, 0, 0, 0, 44, 220, '220px', true, 5, [0, 1, 2, 3, 4], '', '', '', null, false, 'gs-input', 'docs', 'name', 1]);
      t.eq('BRW-11 the streamed path rows keep global rank order (dirs before deeper path-only files) and full-path titles (dir title with trailing slash)', docsRows.map((row) => [row.label, row.title, row.href]), [
        ['打开 docs 的上级目录', 'docs/', '/'],
        ['打开 docs/empty 的上级目录', 'docs/empty/', '/docs/'],
        ['打开 docs/features 的上级目录', 'docs/features/', '/docs/'],
        ['打开 docs/guide.md 所在目录', 'docs/guide.md', '/docs/'],
        ['打开 docs/features/a.txt 所在目录', 'docs/features/a.txt', '/docs/features/'],
      ]);
      t.eq('BRW-11 directory rows are folder-link options with a trailing slash, icon, data-gs-path and no content lines or expand button', await dirRows(page), [
        { label: '打开 docs 的上级目录', href: '/', path: 'docs', title: 'docs/', icon: 'folder', text: 'docs/', role: 'option', lines: 0, expand: 0, fileClass: false, dirClass: true, scene: 'generic' },
        { label: '打开 docs/empty 的上级目录', href: '/docs/', path: 'docs/empty', title: 'docs/empty/', icon: 'folder', text: 'docs/empty/', role: 'option', lines: 0, expand: 0, fileClass: false, dirClass: true, scene: 'generic' },
        { label: '打开 docs/features 的上级目录', href: '/docs/', path: 'docs/features', title: 'docs/features/', icon: 'folder', text: 'docs/features/', role: 'option', lines: 0, expand: 0, fileClass: false, dirClass: true, scene: 'generic' },
      ]);
      t.eq('BRW-11 directory rows highlight the matched name with mark and file rows keep the file icon + data-gs-path', [
        await page.evaluate(`Array.from(document.querySelectorAll('.gs-dir mark')).map((m) => m.textContent)`),
        docsRows.slice(3).map((row) => [row.className, row.icon, row.dataGsPath, row.label]),
        await selectedLabel(page), await selectedCount(page), await ariaDesc(page), (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[0].scope,
      ], [['docs', 'docs', 'docs'], [['gs-item gs-name-row gs-file', 'draft', 'docs/guide.md', '打开 docs/guide.md 所在目录'], ['gs-item gs-name-row gs-file', 'draft', 'docs/features/a.txt', '打开 docs/features/a.txt 所在目录']], '', 0, null, 1, 'name']);

      // ---------- Click a root-level directory hit: parent directory + centered highlight ----------
      await clickDir(page, 'docs');
      const rootJump = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('docs')}`, 8000);
      const rootState = await page.evaluate(`(() => ({ highlighted: document.querySelectorAll('.dir-row.is-return').length, name: document.querySelector('.dir-row.is-return')?.dataset.name || '', record: sessionStorage.getItem('mirador:dir-return'), source: Boolean(document.querySelector('.source-wrap')), overlay: Boolean(document.querySelector('[data-gs-overlay]')) }))()`);
      t.eq('BRW-11 clicking a root-level directory hit opens its parent directory and centers + highlights the folder row, not the directory', [rootJump, rootState.highlighted, rootState.name, rootState.record, rootState.source, rootState.overlay], [true, 1, 'docs', null, false, false]);
      await page.waitFor(`document.querySelectorAll('.dir-row.is-return').length === 0`, 5000);
      t.eq('BRW-11 the directory highlight clears after its flash window', await page.evaluate(`document.querySelectorAll('.dir-row.is-return').length`), 0);

      // ---------- Nested directory hit: parent is /docs/, folder row features highlighted ----------
      await openAt('/top.md');
      await typeSearchQuery(page, 'features');
      await pressEnter(page);
      await waitSummary(page, '找到 1 个结果');
      await waitRows(page, '.gs-dir', 1, 3000);
      const nestedRows = await dirRows(page);
      t.eq('BRW-11 a nested directory hit carries its relative path and the parent directory href', nestedRows.map((row) => [row.path, row.href, row.text]), [['docs/features', '/docs/', 'docs/features/']]);
      await clickDir(page, 'docs/features');
      const nestedJump = await page.waitFor(`location.pathname === '/docs/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('features')}`, 8000);
      t.eq('BRW-11 clicking a nested directory hit opens its parent directory and highlights the folder row instead of entering it', [nestedJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`), await page.evaluate(`Boolean(document.querySelector('.dir-row.is-return')) && !location.pathname.startsWith('/docs/features')`)], [true, null, true]);

      // ---------- Empty directory hit: searchable and highlighted in its parent listing ----------
      await openAt('/top.md');
      await typeSearchQuery(page, 'empty');
      await pressEnter(page);
      await waitSummary(page, '找到 1 个结果');
      await waitRows(page, '.gs-dir', 1, 3000);
      t.eq('BRW-11 an empty directory is rendered as a directory row', (await dirRows(page)).map((row) => [row.path, row.href]), [['docs/empty', '/docs/']]);
      await clickDir(page, 'docs/empty');
      const emptyJump = await page.waitFor(`location.pathname === '/docs/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('empty')}`, 8000);
      t.eq('BRW-11 clicking an empty-directory hit highlights the empty folder row in its parent listing', [emptyJump, await page.evaluate(`Boolean(document.querySelector('.dir-row.is-return[data-name="empty"]'))`), await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], [true, true, null]);

      // ---------- Unicode directory hit ----------
      await openAt('/top.md');
      await typeSearchQuery(page, '中文');
      await pressEnter(page);
      await waitSummary(page, '找到 3 个结果');
      await waitRows(page, '.gs-dir', 2, 3000);
      t.eq('BRW-11 unicode directory hits render with encoded parent hrefs', (await dirRows(page)).map((row) => [row.path, row.text]), [['中文 目录', '中文 目录/'], ['中文 目录/空 子目录', '中文 目录/空 子目录/']]);
      const unicodeDirHref = `/${encodeURIComponent('中文 目录')}/`;
      t.eq('BRW-11 unicode query also matches the file path row beside the directory rows', (await rowsSnapshot(page)).map((row) => [row.label, row.href]), [['打开 中文 目录 的上级目录', '/'], ['打开 中文 目录/空 子目录 的上级目录', unicodeDirHref], ['打开 中文 目录/说明.md 所在目录', unicodeDirHref]]);
      await clickDir(page, '中文 目录');
      const unicodeJump = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('中文 目录')}`, 8000);
      t.eq('BRW-11 clicking a unicode directory hit highlights its folder row in the root listing', [unicodeJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], [true, null]);

      // ---------- Far-down directory hit: scrolled into view and highlighted ----------
      await openAt('/top.md');
      await typeSearchQuery(page, 'm-35');
      await pressEnter(page);
      await waitSummary(page, '找到 1 个结果');
      await waitRows(page, '.gs-dir', 1, 3000);
      t.eq('BRW-11 a far-down directory is a directory hit', (await dirRows(page)).map((row) => row.path), ['m-35']);
      await clickDir(page, 'm-35');
      const farReady = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('m-35')}`, 8000);
      const farState = await page.evaluate(`(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => r.dataset.name === 'm-35'); const rect = row?.getBoundingClientRect(); const card = document.querySelector('.content-card'); return { highlighted: Boolean(row), visible: Boolean(rect && rect.top >= 0 && rect.bottom <= innerHeight), scrollTop: card ? Math.round(card.scrollTop) : -1, record: sessionStorage.getItem('mirador:dir-return'), source: Boolean(document.querySelector('.source-wrap')) }; })()`);
      t.eq('BRW-11 clicking a far-down directory hit scrolls the folder row into view and highlights it', [farReady, farState.highlighted, farState.visible, farState.scrollTop > 0, farState.record, farState.source], [true, true, true, true, null, false]);
      await page.waitFor(`document.querySelectorAll('.dir-row.is-return').length === 0`, 5000);
      t.eq('BRW-11 the far-down directory highlight clears after its flash window', await page.evaluate(`document.querySelectorAll('.dir-row.is-return').length`), 0);

      // ---------- Enter always searches; arrows never select; click still locates ----------
      await openAt('/top.md');
      await typeSearchQuery(page, 'docs');
      await settle(page);
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      await arrowDown(page);
      await arrowUp(page);
      await settle(page);
      t.eq('BRW-11 ArrowDown/ArrowUp on the empty state select nothing, set no aria-activedescendant and send no request', [await selectedLabel(page), await selectedCount(page), await ariaDesc(page), (await viewSnapshot(page)).state, (await readSearchProbe(page)).calls.length], ['', 0, null, 'empty', 0]);
      await pressEnter(page);
      await waitSummary(page, '找到 5 个结果');
      await waitRows(page, '.gs-dir', 3, 3000);
      await settle(page);
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      await arrowDown(page);
      await arrowUp(page);
      await settle(page);
      const noSelection = await selectedLabel(page);
      const callsBeforeNoSelectionEnter = (await readSearchProbe(page)).calls.length;
      t.eq('BRW-11 results arrive unselected and ArrowDown/ArrowUp never select a directory row or move aria-activedescendant', [noSelection, await selectedCount(page), await ariaDesc(page), callsBeforeNoSelectionEnter], ['', 0, null, 1]);
      await pressEnter(page);
      await page.waitFor(`(window.__searchProbe?.streams.length || 0) === ${callsBeforeNoSelectionEnter + 1}`, 3000);
      await waitSummary(page, '找到 5 个结果');
      await waitRows(page, '.gs-dir', 3, 3000);
      await settle(page);
      const afterNoSelectionEnter = await page.evaluate(`(() => ({ path: location.pathname, overlay: Boolean(document.querySelector('[data-gs-overlay]')), active: document.querySelector('.gs-list [aria-selected="true"]')?.id || '', selectedCount: document.querySelectorAll('.gs-list [aria-selected="true"]').length, focus: document.activeElement?.id || '' }))()`);
      t.eq('BRW-11 Enter without any selection re-runs the name search (request +1, same page, no selection, focus in the input) instead of opening the first directory row', [
        noSelection, afterNoSelectionEnter.path, afterNoSelectionEnter.overlay, afterNoSelectionEnter.active,
        afterNoSelectionEnter.selectedCount, afterNoSelectionEnter.focus, await ariaDesc(page),
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[1].q, (await readSearchProbe(page)).calls[1].scope, (await readSearchProbe(page)).aborts,
      ], ['', '/top.md', true, '', 0, 'gs-input', null, callsBeforeNoSelectionEnter + 1, 'docs', 'name', 0]);
      await clickDir(page, 'docs');
      const clickAfterEnter = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('docs')}`, 8000);
      t.eq('BRW-11 clicking the directory row still opens its parent directory and highlights the folder row after the Enter re-search', [clickAfterEnter, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`), await page.evaluate(`Boolean(document.querySelector('.source-wrap'))`)], [true, null, false]);

      // ---------- File rows in the same query keep their parent-directory navigation ----------
      await openAt('/top.md');
      await typeSearchQuery(page, 'docs');
      await pressEnter(page);
      await waitSummary(page, '找到 5 个结果');
      await waitRows(page, '.gs-name-row.gs-file', 2, 3000);
      await realClick(page, `a[aria-label='打开 docs/guide.md 所在目录']`);
      const fileJump = await page.waitFor(`location.pathname === '/docs/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('guide.md')}`, 8000);
      t.eq('BRW-11 file rows beside directory rows still open the parent directory and highlight the file row', [fileJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], [true, null]);

      // ---------- Clicking a directory row during a paused name stream interrupts it and restores the data record ----------
      await openAt('/top.md');
      await setProbeConfig(page, { holdAfterHits: 3 });
      await typeSearchQuery(page, 'docs');
      await settle(page);
      t.eq('BRW-11 typing docs before a held stream sends no request', [(await viewSnapshot(page)).state, (await readSearchProbe(page)).calls.length], ['empty', 0]);
      await pressEnter(page);
      await waitLatestHeld(page, 3);
      await waitSummary(page, '已找到 3 个结果');
      await waitRows(page, '.gs-dir', 3, 3000);
      await settle(page);
      const dirClickBefore = await readSearchProbe(page);
      t.eq('BRW-11 the held directory stream shows 3 unselected rows and a loading row', [(await viewSnapshot(page)).summary, await selectedCount(page), await ariaDesc(page), (await viewSnapshot(page)).wrapHidden, (await viewSnapshot(page)).spinner], ['已找到 3 个结果', 0, null, false, true]);
      await clickDir(page, 'docs');
      const dirClickClosed = await overlayClosed(page);
      const dirClickNav = await page.waitFor(`location.pathname === '/' && document.documentElement.dataset.appReady === '1' && ${rowInView('docs')}`, 8000);
      const dirClickProbe = await readSearchProbe(page);
      t.eq('BRW-11 clicking a streamed directory row aborts the stream, closes the overlay and locates the folder row', [
        dirClickClosed, dirClickNav, dirClickProbe.aborts > dirClickBefore.aborts, dirClickProbe.streams[0].aborted, dirClickProbe.calls.length,
      ], [true, true, true, true, 1]);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitDialogSettled(page);
      await waitSummary(page, '已找到 3 个结果');
      await waitRows(page, '.gs-dir', 3, 3000);
      await settle(page);
      await waitWindowStable(page);
      const dirRestored = await viewSnapshot(page);
      const dirRestoredRows = await rowsSnapshot(page);
      const dirRestoredWindow = await windowCheck(page);
      t.eq('BRW-11 reopening after a streamed directory click restores the interrupted 3 directory rows from data without a new request or selection', [
        dirRestored.state, dirRestored.summary, dirRestoredRows.map((row) => row.label), dirRestored.value, dirRestored.activeTab,
        dirRestored.wrapHidden, dirRestored.focus, dirRestoredWindow.matches, dirRestoredWindow.total,
        (await readSearchProbe(page)).calls.length, ...noSelectionFields(dirRestored, dirRestoredRows, dirRestoredWindow),
      ], ['results', '已找到 3 个结果', ['打开 docs 的上级目录', '打开 docs/empty 的上级目录', '打开 docs/features 的上级目录'], 'docs', '名称', true, 'gs-input', true, 3, 1, '', '', '', null, true, -1, false]);
      await releaseProbeAll(page);
      await settle(page);
      t.eq('BRW-11 an aborted directory stream appends no late rows to the restored list', [(await viewSnapshot(page)).summary, (await rowsSnapshot(page)).length, (await readSearchProbe(page)).calls.length, await selectedCount(page)], ['已找到 3 个结果', 3, 1, 0]);
      await pressEscape(page);
      await overlayClosed(page);

      // ---------- 55 directory hits stream in full, windowed DOM only (explicit Enter) ----------
      await openAt('/top.md');
      await setProbeConfig(page, { holdAfterHits: 10 });
      await typeSearchQuery(page, 'm-');
      await settle(page);
      t.eq('BRW-11 typing m- sends no request until Enter', [(await viewSnapshot(page)).state, (await readSearchProbe(page)).calls.length], ['empty', 0]);
      await pressEnter(page);
      await waitLatestHeld(page, 10);
      await waitSummary(page, '已找到 10 个结果');
      await waitRows(page, '.gs-dir', 10, 3000);
      await settle(page);
      const streamingDirs = await viewSnapshot(page);
      const streamingRows = await rowsSnapshot(page);
      t.eq('BRW-11 the name directory stream grows 已找到 N 个结果 in rank order with the fixed loading row and no stop/continue button or selection', [
        streamingDirs.state, streamingDirs.summary, streamingDirs.dirRows, streamingRows.map((row) => row.dataGsPath),
        streamingDirs.wrapHidden, streamingDirs.statusText, streamingDirs.spinner, streamingDirs.hasStopButton, streamingDirs.hasContinueButton,
        streamingDirs.rowH, streamingDirs.listHeight, streamingDirs.selectedId, streamingDirs.active, streamingDirs.ariaActiveDescendant,
      ], ['results', '已找到 10 个结果', 10, Array.from({ length: 10 }, (_, index) => `m-${String(index).padStart(2, '0')}`), false, '正在搜索…', true, false, false, 44, 440, '', '', null]);
      const dirsBeforeRelease = streamingRows.map((row) => row.dataGsPath);
      await resetProbeConfig(page);
      await releaseProbeAll(page);
      await waitSummary(page, '找到 55 个结果');
      await page.waitFor(`document.querySelectorAll('.gs-dir').length > 0 && document.querySelector('.gs-more-wrap')?.hidden === true`, 5000);
      await settle(page);
      await waitWindowStable(page);
      const allDirs = await viewSnapshot(page);
      const allWindow = await windowCheck(page);
      const allRows = await rowsSnapshot(page);
      const expectedDirs = Array.from({ length: 55 }, (_, index) => `m-${String(index).padStart(2, '0')}`);
      const probe = await readSearchProbe(page);
      t.eq('BRW-11 releasing the stream appends the remaining 45 directory rows into a single windowed ranked list (55 data rows, 2420px list, DOM window < 55) with no selection', [
        allDirs.state, allDirs.summary, allDirs.listHeight, allDirs.listInlineHeight, allDirs.groups, allDirs.sections,
        allWindow.matches, allWindow.total, allWindow.count < 55, allRows[0].label, allRows[0].id,
        allRows.slice(0, 10).every((row, index) => row.dataGsPath === dirsBeforeRelease[index]),
        allDirs.wrapHidden, allDirs.busy, allDirs.selectedId, allDirs.active, allDirs.ariaActiveDescendant,
      ], ['results', '找到 55 个结果', 2420, '2420px', 0, 0, true, 55, true, '打开 m-00 的上级目录', 'gs-opt-1', true, true, '', '', '', null]);
      t.eq('BRW-11 the 55-directory stream is one name-scope request without a legacy cursor', [
        probe.calls.length, probe.calls[0].q, probe.calls[0].scope,
        new URL(probe.calls[0].url, server.url).searchParams.has('cursor'),
        probe.streams.length, probe.streams[0].hitsDelivered, probe.streams[0].finished,
        allDirs.optionCount === allWindow.count, expectedDirs.length, allRows.every((row) => row.selected === 'false'), allWindow.hasSelectedRow,
      ], [1, 'm-', 'name', false, 1, 55, true, true, 55, true, false]);
      await page.evaluate(`(() => { const body = document.querySelector('.gs-body'); body.scrollTop = body.scrollHeight; })()`);
      await page.waitFor(`(() => { const b = document.querySelector('.gs-body'); return Math.abs(b.scrollTop - (b.scrollHeight - b.clientHeight)) <= 2; })()`, 2000);
      await settle(page);
      await waitWindowStable(page);
      const bottomWindow = await windowCheck(page);
      const bottomRows = await rowsSnapshot(page);
      t.eq('BRW-11 scrolling the 55-directory list to the bottom re-windows the last folder rows with no selected row in the DOM', [
        bottomWindow.matches, bottomWindow.total, bottomWindow.selectedIndex, bottomWindow.selectedOutside, bottomWindow.selectedInDom,
        bottomWindow.hasSelectedRow, bottomWindow.activeDescendant,
        bottomRows[bottomRows.length - 1].label, bottomRows[bottomRows.length - 1].id,
        bottomRows[bottomRows.length - 1].dataGsPath === 'm-54',
        rowLabels(bottomRows).includes('打开 m-00 的上级目录'),
      ], [true, 55, -1, false, false, false, '', '打开 m-54 的上级目录', 'gs-opt-55', true, false]);

      // ---------- Long directory path: 12/160 window, visible mark, full title, parent locate (desktop 1440) ----------
      await typeSearchQuery(page, 'needle');
      await settle(page);
      t.eq('BRW-11 typing needle over the 55 directories sends no request until Enter', [(await viewSnapshot(page)).summary, (await readSearchProbe(page)).calls.length], ['找到 55 个结果', 1]);
      await pressEnter(page);
      await page.waitFor(`(window.__searchProbe?.streams.length || 0) === 2`, 3000);
      await waitSummary(page, '找到 1 个结果');
      await waitRows(page, '.gs-dir', 1, 3000);
      await settle(page);
      await waitWindowStable(page);
      const longMetrics = await page.evaluate(`(() => {
        const row = document.querySelector('.gs-name-row');
        const path = row.querySelector('.gs-file-path');
        const style = getComputedStyle(path);
        const rect = (el) => { const b = el.getBoundingClientRect(); return { left: +b.left.toFixed(2), right: +b.right.toFixed(2), top: +b.top.toFixed(2), bottom: +b.bottom.toFixed(2), width: +b.width.toFixed(2), height: +b.height.toFixed(2) }; };
        const marks = Array.from(path.querySelectorAll('mark'));
        return {
          row: rect(row), path: rect(path), pathText: path.textContent, pathMarks: marks.map((m) => m.textContent), marks: marks.map(rect),
          title: row.getAttribute('title'), label: row.getAttribute('aria-label'), href: row.getAttribute('href'), dataGsPath: row.getAttribute('data-gs-path'), selected: row.getAttribute('aria-selected'),
          overflow: style.overflow, ellipsis: style.textOverflow, whiteSpace: style.whiteSpace, scrollWidth: path.scrollWidth, clientWidth: path.clientWidth,
          viewport: { w: innerWidth, h: innerHeight },
        };
      })()`);
      t.eq('BRW-11 a long directory path keeps the first match visible with a leading ellipsis (12 chars before needle, <=160), full title/aria/data and the parent href, unselected', [
        longMetrics.pathText, longMetrics.pathText === expectedLongDir, longMetrics.pathText.startsWith('…'),
        longMetrics.pathMarks, longMetrics.pathMarks[0] === 'needle',
        longMetrics.marks[0].left >= longMetrics.path.left - 0.5, longMetrics.marks[0].left < longMetrics.path.right, longMetrics.marks[0].right > longMetrics.path.left, longMetrics.marks[0].width > 0,
        longMetrics.marks[0].top >= longMetrics.row.top - 0.5, longMetrics.marks[0].bottom <= longMetrics.row.bottom + 0.5, longMetrics.marks[0].bottom <= longMetrics.viewport.h,
        longMetrics.title, longMetrics.label, longMetrics.href, longMetrics.dataGsPath, longMetrics.selected,
        longMetrics.row.height, longMetrics.overflow, longMetrics.ellipsis, longMetrics.whiteSpace,
        longMetrics.scrollWidth > longMetrics.clientWidth,
      ], [expectedLongDir, true, true, ['needle'], true, true, true, true, true, true, true, true, `${longPath}/`, `打开 ${longPath} 的上级目录`, longParentHref, longPath, 'false', 44, 'hidden', 'ellipsis', 'nowrap', true]);
      t.eq('BRW-11 the long directory row is the only result, with no selection or aria-activedescendant', [await selectedLabel(page), await selectedCount(page), await ariaDesc(page), (await viewSnapshot(page)).dirRows, (await viewSnapshot(page)).fileRows, (await readSearchProbe(page)).calls[1].scope], ['', 0, null, 1, 0, 'name']);
      await clickDir(page, longPath);
      const longJump = await page.waitFor(`location.pathname === ${JSON.stringify(longParentHref)} && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView(longDirName)}`, 8000);
      const longLocate = await page.evaluate(`(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => r.dataset.name === ${JSON.stringify(longDirName)}); const rect = row?.getBoundingClientRect(); return { highlighted: Boolean(row), visible: Boolean(rect && rect.top >= 0 && rect.bottom <= innerHeight), record: sessionStorage.getItem('mirador:dir-return'), source: Boolean(document.querySelector('.source-wrap')), overlay: Boolean(document.querySelector('[data-gs-overlay]')) }; })()`);
      t.eq('BRW-11 clicking the long-path directory row still opens its parent directory and centers + highlights the folder row', [longJump, longLocate.highlighted, longLocate.visible, longLocate.record, longLocate.source, longLocate.overlay], [true, true, true, null, false, false]);
    });

    // ---------- Mobile 390: long directory path window, mark visibility, 48px rows and parent locate ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/top.md`);
      await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
      await installSearchProbe(page);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitDialogSettled(page);
      await typeSearchQuery(page, 'needle');
      await settle(page);
      t.eq('BRW-11 at 390px typing needle sends no request until Enter', [(await viewSnapshot(page)).state, (await readSearchProbe(page)).calls.length], ['empty', 0]);
      await clickSearchTextButton(page);
      await waitSummary(page, '找到 1 个结果');
      await waitRows(page, '.gs-dir', 1, 3000);
      await settle(page);
      await waitWindowStable(page);
      const mobile = await page.evaluate(`(() => {
        const row = document.querySelector('.gs-name-row');
        const path = row.querySelector('.gs-file-path');
        const list = document.querySelector('.gs-list');
        const body = document.querySelector('.gs-body');
        const field = document.querySelector('.gs-field');
        const fieldRect = field.getBoundingClientRect();
        const text = document.querySelector('.gs-submit-text').getBoundingClientRect();
        const inputRect = document.getElementById('gs-input').getBoundingClientRect();
        const rect = (el) => { const b = el.getBoundingClientRect(); return { left: +b.left.toFixed(2), right: +b.right.toFixed(2), top: +b.top.toFixed(2), bottom: +b.bottom.toFixed(2), width: +b.width.toFixed(2), height: +b.height.toFixed(2) }; };
        const marks = Array.from(path.querySelectorAll('mark'));
        return {
          row: rect(row), path: rect(path), marks: marks.map(rect), pathText: path.textContent, pathMarks: marks.map((m) => m.textContent),
          title: row.getAttribute('title'), label: row.getAttribute('aria-label'), href: row.getAttribute('href'), selected: row.getAttribute('aria-selected'),
          rowH: Number.parseFloat(getComputedStyle(list).getPropertyValue('--gs-flat-row-h')),
          innerWidth, scrollWidth: document.documentElement.scrollWidth, bodyOverflow: body.scrollWidth > body.clientWidth + 1, listOverflow: list.scrollWidth > list.clientWidth + 1,
          overflow: getComputedStyle(path).overflow, ellipsis: getComputedStyle(path).textOverflow,
          textButton: [Math.round(text.height), document.querySelector('.gs-submit-text')?.textContent], textInside: text.left >= fieldRect.left - 0.5 && text.right <= fieldRect.right + 0.5 && text.height > 0, textAfterInput: text.left >= inputRect.right - 0.5, fieldInside: fieldRect.left >= 0 && fieldRect.right <= innerWidth + 0.5,
          focus: document.activeElement?.id || '',
        };
      })()`);
      t.eq('BRW-11 at 390px a long directory path keeps the 12/160 window and mark inside the 48px row and sheet with no overflow, full title and no selection', [
        mobile.rowH, mobile.row.height, mobile.pathText, mobile.pathText === expectedLongDir, mobile.pathMarks, mobile.title, mobile.label, mobile.href, mobile.selected,
        mobile.marks[0].left >= mobile.row.left - 0.5, mobile.marks[0].left < mobile.row.right, mobile.marks[0].right > mobile.row.left, mobile.marks[0].width > 0,
        mobile.marks[0].top >= mobile.row.top - 0.5, mobile.marks[0].bottom <= mobile.row.bottom + 0.5, mobile.marks[0].left >= 0, mobile.marks[0].right <= 390,
        mobile.row.left >= -0.5, mobile.row.right <= mobile.innerWidth + 0.5, mobile.scrollWidth, mobile.innerWidth, mobile.bodyOverflow, mobile.listOverflow,
        mobile.overflow, mobile.ellipsis, mobile.textButton, mobile.textInside, mobile.textAfterInput, mobile.fieldInside, mobile.focus, await selectedCount(page), await ariaDesc(page),
      ], [48, 48, expectedLongDir, true, ['needle'], `${longPath}/`, `打开 ${longPath} 的上级目录`, longParentHref, 'false', true, true, true, true, true, true, true, true, true, true, 390, 390, false, false, 'hidden', 'ellipsis', [44, '搜索'], true, true, true, 'gs-input', 0, null]);
      await clickDir(page, longPath);
      const mobileJump = await page.waitFor(`location.pathname === ${JSON.stringify(longParentHref)} && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView(longDirName)}`, 8000);
      t.eq('BRW-11 clicking the long-path directory row on mobile still opens its parent directory and highlights the folder row', [mobileJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], [true, null]);
    });
  });
}
