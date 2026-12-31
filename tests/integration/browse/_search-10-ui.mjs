// BRW-10: global search base UI in real Chrome — flat line-level content rows,
// windowed name rows, full-line snippet window, counts, keyboard, source jump,
// guards, mobile row heights and theme. Streaming/recovery/retry coverage lives
// in _search-10-stream-ui.mjs.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import { settle } from './_helpers.mjs';
import { runBrw10Stream } from './_search-10-stream-ui.mjs';
import {
  installSearchProbe,
  overlayClosed,
  overlayOpen,
  pressEscape,
  readSearchProbe,
  realClick,
  resetProbeConfig,
  resultsStateIs,
  rowsSnapshot,
  sendKey,
  setProbeConfig,
  typeSearchQuery,
  viewSnapshot,
  windowCheck,
} from './_search-probe.mjs';

const isMac = process.platform === 'darwin';
const TIP = isMac ? '搜索（⌘K）' : '搜索（Ctrl K）';

const arrowDown = (page) => sendKey(page, 'ArrowDown', 'ArrowDown', 40);
const arrowUp = (page) => sendKey(page, 'ArrowUp', 'ArrowUp', 38);
const focusId = (page) => page.evaluate(`document.activeElement?.id || document.activeElement?.tagName || ''`);
const activeId = (page) => page.evaluate(`document.getElementById('gs-input')?.getAttribute('aria-activedescendant') || ''`);
const waitSummary = (page, text, timeout = 5000) => page.waitFor(`document.querySelector('.gs-summary')?.textContent === ${JSON.stringify(text)}`, timeout);
const waitRows = (page, selector, count, timeout = 5000) => page.waitFor(`document.querySelectorAll(${JSON.stringify(selector)}).length === ${count}`, timeout);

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
].map(([path, line, text, href]) => ({
  path,
  line,
  text,
  href,
  fileName: path.slice(path.lastIndexOf('/') + 1),
  label: `打开 ${path} 第 ${line} 行`,
}));

const firstMatchHref = (base, line, text, query) => {
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  const start = Array.from(text.slice(0, index)).length + 1;
  const end = start + Array.from(query).length - 1;
  return `${base}#L${line}C${start}-${end}`;
};

async function openWithTrigger(page) {
  await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 6000);
  await realClick(page, '#gs-trigger');
  return overlayOpen(page) && await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
}
async function openWithShortcut(page) {
  await page.evaluate(`document.activeElement?.blur?.();`);
  await sendKey(page, 'k', 'KeyK', 75, isMac ? 4 : 2);
  return overlayOpen(page) && await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
}
async function switchScope(page, scope) {
  await realClick(page, `.gs-tab[data-gs-scope='${scope}']`);
  await page.waitFor(`document.querySelector('.gs-tab.is-active')?.getAttribute('data-gs-scope') === ${JSON.stringify(scope)} && document.activeElement?.id === 'gs-input'`, 3000);
}
async function contentScopeResults(page, query, summary) {
  await switchScope(page, 'content');
  await resultsStateIs(page, 'results');
  await waitSummary(page, summary, 8000);
}

async function mainFixture(t, ctx) {
  const root = ctx.fixtureRoot;
  await writeFile(join(root, 'ui-many-lines.txt'), Array.from({ length: 5 }, (_, i) => `line ${i + 1} ui-many-marker`).join('\n') + '\n');
  const longText = `${'A'.repeat(100)} ui-long-marker ${'B'.repeat(300)}`;
  await writeFile(join(root, 'ui-long-line.txt'), `${longText}\n`);
  const multiText = 'ui-multi-marker and ui-multi-marker';
  await writeFile(join(root, 'ui-multi-marker.txt'), `${multiText}\n`);
  await withServer({ root, unitName: 'brw10-ui' }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`['nav','appearance'].every((name) => window.__miradorIslands?.mounted.includes(name)) && Boolean(document.getElementById('gs-trigger'))`, 6000);
      await installSearchProbe(page);
      const chrome = await page.evaluate(`(() => { const trigger = document.getElementById('gs-trigger'); const actions = document.querySelector('.topbar-actions'); const order = Array.from(actions.children).map((el) => el.id || el.className); return { label: trigger?.getAttribute('aria-label'), tip: trigger?.getAttribute('data-tip'), icon: trigger?.querySelector('.icon')?.dataset.icon || '', expanded: trigger?.getAttribute('aria-expanded'), popup: trigger?.getAttribute('aria-haspopup'), order, rootName: document.body.dataset.rootName || '', rootPrefix: document.body.dataset.rootPrefix || '' }; })()`);
      t.eq('BRW-10 topbar trigger is labelled 搜索 with the platform shortcut tooltip and sits first', [chrome.label, chrome.tip, chrome.icon, chrome.expanded, chrome.popup, chrome.order.indexOf('gs-trigger') < chrome.order.indexOf('appearance-wrap')], ['搜索', TIP, 'search', 'false', 'dialog', true]);
      t.eq('BRW-10 root page exposes the current root prefix for the search endpoint', [chrome.rootName.length > 0, chrome.rootPrefix.startsWith('/')], [true, true]);

      // ---------- Empty state, tabs, trigger focus, Escape focus restoration ----------
      t.eq('BRW-10 clicking the trigger opens the modal and focuses the combobox', await openWithTrigger(page), true);
      const empty = await page.evaluate(`(() => ({ state: document.querySelector('.gs-results')?.dataset.state, title: document.getElementById('gs-title')?.textContent, dialog: [document.getElementById('gs-dialog')?.getAttribute('role'), document.getElementById('gs-dialog')?.getAttribute('aria-modal'), document.getElementById('gs-dialog')?.getAttribute('aria-labelledby')], close: document.querySelector('[data-gs-close]')?.getAttribute('aria-label'), input: [document.getElementById('gs-input')?.getAttribute('role'), document.getElementById('gs-input')?.getAttribute('placeholder'), document.getElementById('gs-input')?.getAttribute('aria-label'), document.getElementById('gs-input')?.getAttribute('aria-controls'), document.getElementById('gs-input')?.getAttribute('aria-expanded'), document.getElementById('gs-input')?.getAttribute('type'), document.getElementById('gs-input')?.hasAttribute('maxlength')], tabs: { role: document.querySelector('.gs-tabs')?.getAttribute('role'), label: document.querySelector('.gs-tabs')?.getAttribute('aria-label'), items: Array.from(document.querySelectorAll('.gs-tab')).map((b) => [b.textContent, b.getAttribute('role'), b.getAttribute('aria-selected'), b.getAttribute('aria-controls'), b.tabIndex]) }, scopeHint: Boolean(document.querySelector('.gs-scope')), text: document.querySelector('.gs-state-text')?.textContent, footHidden: document.querySelector('.gs-foot')?.hidden, expanded: document.getElementById('gs-trigger')?.getAttribute('aria-expanded'), oldTokens: ['search-pop', 'search-open', 'search-input', 'search-form', 'search-page-form', 'search-wrap', 'search-submit', 'search-more', 'search-head', 'result-group', 'data-search-state', 'gs-group', 'gs-expand', 'gs-cap'].filter((name) => document.documentElement.outerHTML.includes(name)), loadingScene: [...document.querySelectorAll('[data-loading-scene="search"]')].length }))()`);
      t.eq('BRW-10 empty state: name scope default, tabs, combobox without maxlength, close and empty copy with no scope hint or old markup', [empty.state, empty.title, empty.dialog, empty.close, empty.input, empty.tabs, empty.scopeHint, empty.text, empty.footHidden, empty.expanded, empty.oldTokens, empty.loadingScene], ['empty', '搜索', ['dialog', 'true', 'gs-title'], '关闭搜索', ['combobox', '搜索文件名或目录名', '搜索文件名或目录名', 'gs-results', 'false', 'search', false], { role: 'tablist', label: '搜索范围', items: [['名称', 'tab', 'true', 'gs-results', 0], ['内容', 'tab', 'false', 'gs-results', -1]] }, false, '输入关键词，搜索文件名或目录名。', true, 'true', [], 0]);
      await pressEscape(page);
      t.eq('BRW-10 Escape closes the modal and restores focus to the trigger', await overlayClosed(page) && await page.waitFor(`document.activeElement?.id === 'gs-trigger' && document.getElementById('gs-trigger')?.getAttribute('aria-expanded') === 'false'`, 2000), true);
      t.eq('BRW-10 primary shortcut opens the modal with the input focused', await openWithShortcut(page), true);
      await pressEscape(page);
      await overlayClosed(page);
      await page.evaluate(`document.activeElement?.blur?.(); document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))`);
      await settle(page);
      t.eq('BRW-10 slash does not open global search or steal focus', await page.evaluate(`!document.querySelector('[data-gs-overlay]') && document.activeElement?.id !== 'gs-input'`), true);

      // ---------- Debounce, streaming shell before any request, stale abort; name rows ----------
      await openWithTrigger(page);
      await setProbeConfig(page, { delayMs: 900 });
      const loadingNow = await page.evaluate(`(() => { const input = document.getElementById('gs-input'); input.value = '星'; input.dispatchEvent(new Event('input', { bubbles: true })); const wrap = document.querySelector('.gs-more-wrap'); return { state: document.querySelector('.gs-results')?.dataset.state, summary: document.querySelector('.gs-summary')?.textContent, wrapHidden: wrap?.hidden, statusText: document.querySelector('[data-gs-more-status]')?.textContent, spinner: Boolean(wrap?.querySelector('.gs-spinner')), wholeLoading: Boolean(document.querySelector('.gs-state-loading')), stateCount: document.querySelectorAll('.gs-state').length, stopButtons: Array.from(document.querySelectorAll('.gs-results button')).filter((b) => !b.hidden && b.textContent.includes('停止')).length, calls: window.__searchProbe.calls.length, value: input.value, activeTab: document.querySelector('.gs-tab.is-active')?.textContent, rows: document.querySelectorAll('.gs-list [role=option]').length, footHidden: document.querySelector('.gs-foot')?.hidden }; })()`);
      const firstCall = await page.waitFor(`window.__searchProbe.calls.length === 1`, 2000);
      await resetProbeConfig(page);
      await typeSearchQuery(page, '星舟');
      await waitSummary(page, '找到 1 个结果', 6000);
      const probe = await readSearchProbe(page);
      t.eq('BRW-10 typing shows the streaming shell (已找到 0 个结果 + loading row) before the 300ms debounce sends anything', [loadingNow.state, loadingNow.summary, loadingNow.wrapHidden, loadingNow.statusText, loadingNow.spinner, loadingNow.wholeLoading, loadingNow.stateCount, loadingNow.stopButtons, loadingNow.calls, loadingNow.value, loadingNow.activeTab, loadingNow.rows, loadingNow.footHidden], ['results', '已找到 0 个结果', false, '正在搜索…', true, false, 0, 0, 0, '星', '名称', 0, false]);
      t.eq('BRW-10 a new query during the delayed request aborts the stale stream and renders the latest name result', [firstCall, probe.calls.length, probe.calls[0].q, probe.calls[1].q, probe.aborts >= 1, probe.calls.every((call) => new URL(call.url, server.url).searchParams.get('scope') === 'name')], [true, 2, '星', '星舟', true, true]);
      const nameView = await viewSnapshot(page);
      const nameRows = await rowsSnapshot(page);
      const nameWindow = await windowCheck(page);
      t.eq('BRW-10 name scope renders one windowed flat-list row: icon + path, no group/section wrapper, summary 找到 1 个结果', [
        nameView.summary, nameView.state, nameView.activeTab, nameView.rowH, nameView.listHeight, nameView.listInlineHeight,
        nameView.optionCount, nameView.nameRows, nameView.fileRows, nameView.dirRows, nameView.flatRows, nameView.groups,
        nameView.sections, nameView.lines, nameView.expands, nameView.caps, nameView.extras, nameView.footHidden, nameView.footText,
      ], ['找到 1 个结果', 'results', '名称', 44, 44, '44px', 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, false, '↑↓ 选择 · Enter 定位 · Esc 关闭']);
      t.eq('BRW-10 the name row keeps id/href/aria-label/data-gs-path/icon/highlight and starts unselected (hits never auto-select)', [nameRows[0], nameView.selectedId, nameView.selectedLabel, nameView.active, nameView.listPosition, nameView.overflowAnchorBody, nameView.overflowAnchorList], [{
        id: 'gs-opt-1', label: '打开 星舟-笔记.txt 所在目录', title: null, href: '/', className: 'gs-item gs-name-row gs-file', selected: 'false', top: '0px', rectTop: nameRows[0].rectTop, height: 44, snippetText: null, snippetMarkup: null, marks: [], fileName: null, lineNumber: null, pathText: '星舟-笔记.txt', icon: 'draft', dataGsPath: '星舟-笔记.txt', children: ['icon material-symbols-rounded gs-file-icon', 'gs-file-path'],
      }, '', '', '', 'relative', 'none', 'none']);
      t.eq('BRW-10 a small name result renders the full window at top with no selected row and no active option', [nameWindow.matches, nameWindow.total, nameWindow.actual, nameWindow.selectedIndex, nameWindow.selectedInDom, nameWindow.selectedOutside, await page.evaluate(`Boolean(document.querySelector('.gs-list [aria-selected="true"]'))`)], [true, 1, [0], -1, false, false, false]);
      t.eq('BRW-10 the name row highlights the matched name part', await page.evaluate(`Array.from(document.querySelectorAll('.gs-name-row .gs-file-path mark')).map((m) => m.textContent)`), ['星舟']);

      // ---------- Content scope: flat line-level rows ----------
      await contentScopeResults(page, '星舟', '找到 10 条匹配');
      await waitRows(page, '.gs-flat-row', 10, 5000);
      const contentView = await viewSnapshot(page);
      const contentRows = await rowsSnapshot(page);
      const contentWindow = await windowCheck(page);
      t.eq('BRW-10 content scope is a flat windowed lines list: 10 matched lines, no groups/headers/expand/cap/sections', [
        contentView.summary, contentView.activeTab, contentView.inputPlaceholder, contentView.inputLabel, contentView.value, contentView.focus,
        contentView.rowH, contentView.listHeight, contentView.listInlineHeight, contentView.optionCount, contentView.flatRows,
        contentView.groups, contentView.sections, contentView.lines, contentView.expands, contentView.caps, contentView.extras,
        contentView.nameRows, contentView.fileRows, contentView.dirRows, contentView.selectedId, contentView.selectedLabel,
        contentView.active, contentView.footText, contentView.wrapHidden,
      ], ['找到 10 条匹配', '内容', '搜索文件内容', '搜索文件内容', '星舟', 'gs-input', 44, 440, '440px', 10, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, '', '', '', '↑↓ 选择 · Enter 打开 · Esc 关闭', true]);
      t.eq('BRW-10 content rows carry full-line hrefs, aria-label/title and the right-side file name + line number', [
        contentRows.map((row) => [row.id, row.className, row.label, row.title, row.href]),
        contentRows.map((row) => [row.fileName, row.lineNumber]),
        contentRows.map((row) => row.top),
        contentRows.every((row) => row.children.length === 2 && row.children[0] === 'gs-snippet' && row.children[1] === 'gs-meta' && row.icon === null && row.dataGsPath === null),
      ], [
        CONTENT_ROWS.map((row, index) => [`gs-opt-${index + 1}`, 'gs-item gs-flat-row', row.label, row.path, row.href]),
        CONTENT_ROWS.map((row) => [row.fileName, String(row.line)]),
        CONTENT_ROWS.map((row, index) => `${index * 44}px`),
        true,
      ]);
      t.eq('BRW-10 content snippets show the complete line for short lines and highlight every occurrence within the display window', [
        contentRows.map((row) => row.snippetText),
        contentRows.map((row) => row.marks),
        contentRows[4].snippetMarkup,
      ], [
        CONTENT_ROWS.map((row) => row.text),
        CONTENT_ROWS.map((row) => (row.path === 'page.html' ? ['星舟', '星舟'] : ['星舟'])),
        '<html><head><title><mark>星舟</mark></title></head><body><p><mark>星舟</mark> HTML 示例</p></body></html>',
      ]);
      t.eq('BRW-10 the 10-line content window matches the viewport ±6 formula with no selected row, and the list is the only scroller', [contentWindow.matches, contentWindow.total, contentWindow.selectedIndex, contentWindow.selectedInDom, contentWindow.ascending, contentView.listPosition, contentView.bodyOverflowY, contentView.overflowAnchorBody, contentView.overflowAnchorList], [true, 10, -1, false, true, 'relative', 'auto', 'none', 'none']);

      // ---------- Display window: long line starts 24 chars before the first match and ends with … ----------
      await typeSearchQuery(page, 'ui-long-marker');
      await waitSummary(page, '找到 1 条匹配');
      await waitRows(page, '.gs-flat-row', 1, 3000);
      const longRows = await rowsSnapshot(page);
      const longExpected = `…${longText.slice(77, 357)}…`;
      t.eq('BRW-10 a long line is shown through a ~280-char display window starting 24 chars before the first match, with full-line href range', [
        longRows[0].snippetText,
        longRows[0].snippetText === longExpected,
        longRows[0].snippetText.length,
        longRows[0].snippetText.startsWith('…'),
        longRows[0].snippetText.endsWith('…'),
        longRows[0].marks,
        longRows[0].snippetMarkup.includes('<mark>ui-long-marker</mark>'),
        longRows[0].href,
        longRows[0].label,
        longRows[0].title,
        longRows[0].fileName,
        longRows[0].lineNumber,
      ], [longExpected, true, longExpected.length, true, true, ['ui-long-marker'], true, firstMatchHref('/ui-long-line.txt', 1, longText, 'ui-long-marker'), '打开 ui-long-line.txt 第 1 行', 'ui-long-line.txt', 'ui-long-line.txt', '1']);
      t.eq('BRW-10 the long-line href uses the full physical line match span (not the display window)', longRows[0].href, '/ui-long-line.txt#L1C102-115');

      // Multiple matches on one line: all marked in the snippet, href uses the first match.
      await typeSearchQuery(page, 'ui-multi-marker');
      await waitSummary(page, '找到 1 条匹配');
      await waitRows(page, '.gs-flat-row', 1, 3000);
      const multiRows = await rowsSnapshot(page);
      t.eq('BRW-10 a line with two matches is one result; both occurrences are marked and the href uses the first span', [
        multiRows.length, multiRows[0].snippetText, multiRows[0].marks, multiRows[0].href,
      ], [1, multiText, ['ui-multi-marker', 'ui-multi-marker'], '/ui-multi-marker.txt#L1C1-15']);

      // Five matching lines in one file are five flat rows (no group / expand / 3-line default).
      await typeSearchQuery(page, 'ui-many-marker');
      await waitSummary(page, '找到 5 条匹配');
      await waitRows(page, '.gs-flat-row', 5, 3000);
      const manyView = await viewSnapshot(page);
      const manyRows = await rowsSnapshot(page);
      t.eq('BRW-10 a file with 5 matching lines yields 5 flat line rows with line numbers 1..5 and no expand button', [
        manyRows.length, manyRows.map((row) => row.fileName), manyRows.map((row) => row.lineNumber),
        manyRows.map((row) => row.label), manyRows.map((row) => row.snippetText),
        manyView.groups, manyView.expands, manyView.caps, manyView.extras, manyView.lines,
      ], [5, Array(5).fill('ui-many-lines.txt'), ['1', '2', '3', '4', '5'], Array.from({ length: 5 }, (_, i) => `打开 ui-many-lines.txt 第 ${i + 1} 行`), Array.from({ length: 5 }, (_, i) => `line ${i + 1} ui-many-marker`), 0, 0, 0, 0, 0]);
      t.eq('BRW-10 each of the 5 line rows links to its own #L range', manyRows.map((row) => row.href), Array.from({ length: 5 }, (_, i) => `/ui-many-lines.txt#L${i + 1}C8-21`));

      // ---------- The same query in name scope has no matches ----------
      await switchScope(page, 'name');
      await resultsStateIs(page, 'no-results');
      const nameNoResults = await viewSnapshot(page);
      t.eq('BRW-10 名称 does not return content-only matches and uses the name no-results copy', [nameNoResults.state, nameNoResults.stateText, nameNoResults.footHidden, nameNoResults.inputAriaExpanded, nameNoResults.inputPlaceholder], ['no-results', '没有找到匹配的文件或目录。', true, 'false', '搜索文件名或目录名']);
      await switchScope(page, 'content');
      await waitSummary(page, '找到 5 条匹配');
      await waitRows(page, '.gs-flat-row', 5, 3000);
      t.eq('BRW-10 switching back to 内容 reruns the kept query and finds the 5 line hits', await page.evaluate(`document.getElementById('gs-input')?.value === 'ui-many-marker' && document.querySelectorAll('.gs-flat-row').length === 5`), true);

      // ---------- Failure + retry (network boundary probe), keeping the query ----------
      await setProbeConfig(page, { reject: true });
      await typeSearchQuery(page, '星舟');
      await resultsStateIs(page, 'failure', 4000);
      const failedBlock = await viewSnapshot(page);
      t.eq('BRW-10 failure state announces 搜索失败，请重试。 with role=alert, keeps the query and offers 重试', [failedBlock.state, failedBlock.failureBlock, failedBlock.stateText, failedBlock.bodyRetry, failedBlock.value, await page.evaluate(`document.querySelector('.gs-state-error')?.getAttribute('role')`), failedBlock.visibleButtons], ['failure', true, '搜索失败，请重试。', true, '星舟', 'alert', ['重试']]);
      await resetProbeConfig(page);
      await realClick(page, '[data-gs-retry]');
      await waitSummary(page, '找到 10 条匹配', 6000);
      await waitRows(page, '.gs-flat-row', 10, 4000);
      t.eq('BRW-10 retry reuses the kept query and recovers to the 10 line results with focus in the combobox and no selected row', [await page.evaluate(`document.getElementById('gs-input')?.value`), await focusId(page), await activeId(page), (await viewSnapshot(page)).selectedId, (await rowsSnapshot(page)).every((row) => row.selected === 'false')], ['星舟', 'gs-input', '', '', true]);

      // ---------- Keyboard selection: arrows move aria-activedescendant, wrap and keep focus in the input ----------
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      const beforeDown = await activeId(page);
      await arrowDown(page);
      const afterDown = await page.evaluate(`(() => ({ active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant'), selected: document.querySelector('.gs-list [aria-selected="true"]')?.id, label: document.querySelector('.gs-list [aria-selected="true"]')?.getAttribute('aria-label') }))()`);
      await arrowDown(page);
      const secondDown = await page.evaluate(`(() => ({ active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant'), selected: document.querySelector('.gs-list [aria-selected="true"]')?.id, label: document.querySelector('.gs-list [aria-selected="true"]')?.getAttribute('aria-label') }))()`);
      await arrowUp(page);
      await arrowUp(page);
      const wrappedUp = await page.evaluate(`(() => ({ active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant'), selected: document.querySelector('.gs-list [aria-selected="true"]')?.getAttribute('aria-label'), focus: document.activeElement?.id || '' }))()`);
      const wrapWindow = await windowCheck(page);
      await arrowDown(page);
      t.eq('BRW-10 ArrowDown from no selection selects row 0, arrows move aria-activedescendant while focus stays in the input and wrap at both ends', [beforeDown, afterDown.active, afterDown.selected, afterDown.label, secondDown.active, secondDown.selected, secondDown.label, wrappedUp.active, wrappedUp.selected, wrappedUp.focus, wrapWindow.matches, wrapWindow.selectedInDom, await activeId(page), await focusId(page)], ['', 'gs-opt-1', 'gs-opt-1', '打开 .env 第 1 行', 'gs-opt-2', 'gs-opt-2', '打开 .hidden/secret.md 第 3 行', 'gs-opt-10', '打开 中文 目录/说明.md 第 3 行', 'gs-input', true, true, 'gs-opt-1', 'gs-input']);

      // ---------- Click a content row: opens the source page at the matched line and highlights it ----------
      await realClick(page, 'a.gs-flat-row[aria-label="打开 docs/guide.md 第 5 行"]');
      const lineJump = await page.waitFor(`location.pathname === '/docs/guide.md' && location.search === '?raw=1' && location.hash === '#L5C5-6' && !document.querySelector('[data-gs-overlay]') && Boolean(document.querySelector('.source-wrap')) && Boolean(document.getElementById('L5')) && document.documentElement.dataset.appReady === '1' && document.documentElement.dataset.islandsReady === 'ready' && !document.querySelector('[data-loading-overlay]')`, 6000);
      t.eq('BRW-10 clicking a Markdown content line opens the raw source page at the physical line', lineJump, true);
      await page.waitFor(`document.querySelectorAll('.source-target-match').length === 1`, 4000);
      const rangeTarget = await page.evaluate(`(() => { const band = document.querySelector('.source-target-line'); const mark = document.querySelector('.source-target-match'); const card = document.querySelector('.content-card'); const b = band?.getBoundingClientRect(); const m = mark?.getBoundingClientRect(); const c = card?.getBoundingClientRect(); const a = document.getElementById('L5')?.getBoundingClientRect(); return { bandH: b ? Math.round(b.height) : 0, bandAligned: Boolean(b && a && Math.abs(b.top - a.top) <= 1), marks: document.querySelectorAll('.source-target-match').length, matchVisible: Boolean(m && c && m.top >= c.top && m.bottom <= c.bottom), matchW: m ? Math.round(m.width) : 0, matchH: m ? Math.round(m.height) : 0, gutter: document.querySelector('.gutter a.target')?.id || '', overlays: document.querySelectorAll('.source-target-line').length }; })()`);
      t.eq('BRW-10 the content-line jump highlights a full 21px row band and the exact match, covering the gutter row (no separate gutter target)', [rangeTarget.overlays, rangeTarget.bandH, rangeTarget.bandAligned, rangeTarget.marks, rangeTarget.matchW > 0, rangeTarget.matchH, rangeTarget.matchVisible, rangeTarget.gutter], [1, 21, true, 1, true, 21, true, '']);

      // ---------- Close button, backdrop, shortcut guards, route change and storage audit ----------
      await openWithTrigger(page);
      await realClick(page, '[data-gs-close]');
      t.eq('BRW-10 close button closes the modal and restores focus to the trigger', await overlayClosed(page) && await page.waitFor(`document.activeElement?.id === 'gs-trigger'`, 2000), true);
      await openWithTrigger(page);
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 4, y: 4, button: 'left', buttons: 1, clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 4, y: 4, button: 'left', buttons: 0, clickCount: 1 });
      t.eq('BRW-10 outside click closes the modal and restores focus to the trigger', await overlayClosed(page) && await page.waitFor(`document.activeElement?.id === 'gs-trigger'`, 2000), true);
      await page.evaluate(`document.activeElement?.blur?.();`);
      await page.evaluate(`(() => { const i = document.createElement('input'); i.id = 'gs-probe-input'; document.body.appendChild(i); i.focus(); })()`);
      await sendKey(page, 'k', 'KeyK', 75, isMac ? 4 : 2);
      const inputGuard = await page.evaluate(`!document.querySelector('[data-gs-overlay]')`);
      await page.evaluate(`document.getElementById('gs-probe-input')?.remove()`);
      await realClick(page, '#appearance-toggle');
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 2000);
      await sendKey(page, 'k', 'KeyK', 75, isMac ? 4 : 2);
      const layerGuard = await page.evaluate(`!document.querySelector('[data-gs-overlay]') && document.getElementById('appearance-pop')?.hidden === false`);
      await pressEscape(page);
      await page.evaluate(`(() => { const d = document.createElement('dialog'); d.id = 'gs-probe-dialog'; document.body.appendChild(d); d.showModal(); })()`);
      await sendKey(page, 'k', 'KeyK', 75, isMac ? 4 : 2);
      const dialogGuard = await page.evaluate(`!document.querySelector('[data-gs-overlay]')`);
      await page.evaluate(`(() => { document.getElementById('gs-probe-dialog')?.close(); document.getElementById('gs-probe-dialog')?.remove(); })()`);
      t.eq('BRW-10 shortcut is ignored while editing, while a layer is open and while a native dialog is modal', [inputGuard, layerGuard, dialogGuard], [true, true, true]);
      await page.evaluate(`document.activeElement?.blur?.();`);
      await openWithShortcut(page);
      await typeSearchQuery(page, '星舟');
      await waitSummary(page, '找到 1 个结果', 5000);
      await page.evaluate(`document.dispatchEvent(new CustomEvent('mirador:route-change', { detail: { url: location.href, pathname: location.pathname, search: '', hash: '' } }))`);
      t.eq('BRW-10 mirador:route-change closes the modal', await overlayClosed(page), true);
      const audit = await page.evaluate(`(() => ({ url: location.href, searchEntries: performance.getEntriesByType('resource').filter((e) => e.name.includes('_search')).map((e) => e.name), storageKeys: Object.keys(localStorage).sort(), dirReturn: sessionStorage.getItem('mirador:dir-return') }))()`);
      t.eq('BRW-10 search requests are same-origin with scope, URL unchanged, no query state or pending dir-return record', [audit.url.includes('__mirador=search'), audit.searchEntries.length > 0, audit.searchEntries.every((u) => u.startsWith(server.url) && new URL(u).searchParams.get('scope') !== null), audit.storageKeys, audit.dirReturn], [false, true, true, [], null]);
    });

    // ---------- Mobile full-screen sheet at 390 and 320: 48px rows, flat meta inside, no overflow ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
      await installSearchProbe(page);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      const mobile390 = await page.evaluate(`(() => { const overlay = document.querySelector('.gs-overlay').getBoundingClientRect(); const dialog = document.querySelector('.gs-dialog').getBoundingClientRect(); const close = document.querySelector('[data-gs-close]').getBoundingClientRect(); const input = getComputedStyle(document.getElementById('gs-input')); const tabs = Array.from(document.querySelectorAll('.gs-tab')).map((b) => Math.round(b.getBoundingClientRect().height)); return { overlay: [Math.round(overlay.width), Math.round(overlay.height)], dialog: [Math.round(dialog.width), Math.round(dialog.height)], close: [close.width, close.height], inputFont: input.fontSize, foot: getComputedStyle(document.querySelector('.gs-foot')).display, tabs }; })()`);
      t.eq('BRW-10 390px opens a full-screen sheet with 44px close, 16px input, 44px tabs and no keyboard hint', [mobile390.overlay, mobile390.dialog, mobile390.close, mobile390.inputFont, mobile390.foot, mobile390.tabs.every((h) => h >= 44)], [[390, 844], [390, 844], [44, 44], '16px', 'none', true]);
      await typeSearchQuery(page, '星舟');
      await waitSummary(page, '找到 1 个结果', 5000);
      await waitRows(page, '.gs-name-row', 1, 3000);
      const mobileName = await viewSnapshot(page);
      const mobileNameRows = await rowsSnapshot(page);
      t.eq('BRW-10 at 390px the windowed name row uses the 48px mobile row height (list height 48)', [mobileName.rowH, mobileName.listHeight, mobileName.listInlineHeight, mobileNameRows.length, mobileNameRows[0].height, mobileNameRows[0].className], [48, 48, '48px', 1, 48, 'gs-item gs-name-row gs-file']);
      await realClick(page, ".gs-tab[data-gs-scope='content']");
      await waitSummary(page, '找到 10 条匹配', 6000);
      await waitRows(page, '.gs-flat-row', 10, 4000);
      await settle(page);
      const mobileContent = await viewSnapshot(page);
      const mobileRows = await rowsSnapshot(page);
      const mobileWindow = await windowCheck(page);
      const mobileOverflow = await page.evaluate(`(() => { const body = document.querySelector('.gs-body'); const row = document.querySelector('.gs-flat-row'); const rect = row?.getBoundingClientRect(); return { scrollWidth: document.documentElement.scrollWidth, innerWidth, bodyOverflow: body.scrollWidth > body.clientWidth + 1, rowInside: Boolean(rect && rect.left >= 0 && rect.right <= innerWidth + 0.5), metaInside: Boolean((() => { const m = row?.querySelector('.gs-meta')?.getBoundingClientRect(); return m && m.right <= innerWidth + 0.5; })()), snippetH: Math.round(row?.querySelector('.gs-snippet')?.getBoundingClientRect().height || 0) }; })()`);
      t.eq('BRW-10 at 390px content rows use the 48px mobile row height, list height = total × 48 and stay inside the sheet without overflow', [
        mobileContent.rowH, mobileContent.listHeight, mobileContent.listInlineHeight, mobileContent.flatRows,
        mobileRows.every((row) => row.height === 48), mobileWindow.matches, mobileWindow.total,
        mobileOverflow.scrollWidth, mobileOverflow.innerWidth, mobileOverflow.bodyOverflow, mobileOverflow.rowInside, mobileOverflow.metaInside, mobileOverflow.snippetH,
      ], [48, 480, '480px', 10, true, true, 10, 390, 390, false, true, true, 20]);
      await page.setViewport(320, 720);
      await page.waitFor(`innerWidth === 320`, 2000);
      await settle(page);
      const mobile320 = await viewSnapshot(page);
      const narrow = await page.evaluate(`(() => { const overlay = document.querySelector('.gs-overlay').getBoundingClientRect(); const dialog = document.querySelector('.gs-dialog').getBoundingClientRect(); const body = document.querySelector('.gs-body'); const row = document.querySelector('.gs-flat-row'); const rect = row?.getBoundingClientRect(); return { overlay: [Math.round(overlay.width), Math.round(overlay.height)], dialog: [Math.round(dialog.width), Math.round(dialog.height)], scrollWidth: document.documentElement.scrollWidth, innerWidth, bodyOverflow: body.scrollWidth > body.clientWidth + 1, rowInside: Boolean(rect && rect.left >= 0 && rect.right <= innerWidth + 0.5), tabsOverflow: Array.from(document.querySelectorAll('.gs-tab')).some((b) => b.getBoundingClientRect().right > innerWidth + 0.5) }; })()`);
      t.eq('BRW-10 at 320px content results and tabs stay inside the full-screen sheet without horizontal overflow (48px rows)', [narrow.overlay, narrow.dialog, narrow.scrollWidth, narrow.innerWidth, narrow.bodyOverflow, narrow.rowInside, narrow.tabsOverflow, mobile320.rowH, mobile320.flatRows], [[320, 720], [320, 720], 320, 320, false, true, false, 48, 10]);
      await realClick(page, '[data-gs-close]');
      t.eq('BRW-10 mobile close button dismisses the sheet', await overlayClosed(page), true);
    }, { width: 390, height: 844 });

    // ---------- Dark theme, print, reduced motion ----------
    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
      await page.evaluate(`document.documentElement.dataset.theme = 'dark'`);
      await openWithTrigger(page);
      await typeSearchQuery(page, '星舟');
      await waitSummary(page, '找到 1 个结果', 5000);
      await page.send('Emulation.setEmulatedMedia', { media: 'print' });
      const printHidden = await page.evaluate(`getComputedStyle(document.querySelector('.gs-overlay')).display === 'none'`);
      await page.send('Emulation.setEmulatedMedia', { media: 'screen', features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const reduced = await page.evaluate(`getComputedStyle(document.querySelector('.gs-overlay')).animationName === 'none' && getComputedStyle(document.querySelector('.gs-dialog')).animationName === 'none'`);
      const darkBg = await page.evaluate(`getComputedStyle(document.querySelector('.gs-dialog')).backgroundColor`);
      const tabColor = await page.evaluate(`getComputedStyle(document.querySelector('.gs-tab.is-active')).color`);
      await page.send('Emulation.setEmulatedMedia', { media: 'screen' });
      t.eq('BRW-10 print hides the overlay, reduced motion drops animations and dark theme styles the dialog and tabs', [printHidden, reduced, darkBg !== 'rgba(0, 0, 0, 0)' && darkBg.startsWith('rgb'), tabColor !== darkBg], [true, true, true, true]);
    });
  });
}

export async function runBrw10Ui(t, ctx) {
  await mainFixture(t, ctx);
  await runBrw10Stream(t, ctx);
}
