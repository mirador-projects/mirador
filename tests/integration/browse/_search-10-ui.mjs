// BRW-10: global search base UI in real Chrome — explicit submit only (Enter or
// the visible 搜索 .gs-submit-text button; the leading magnifier icon button is
// gone); typing and clearing never request/abort/clear; tabs are independent
// result pages backed by one shared input (switching snapshots the current
// page, aborts the live stream and restores the target tab's own last page
// regardless of the input, keeping the input unchanged; both pages survive
// close in memory); no keyboard row selection, flat line-level content rows,
// windowed name rows, new copy, right 搜索 button geometry/focus, long
// name-path window (12/160), content snippet window (24/280), source jump,
// guards, mobile and theme. Streaming/recovery/retry/window details live in
// _search-10-stream-ui.mjs.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import { settle } from './_helpers.mjs';
import { runBrw10Stream } from './_search-10-stream-ui.mjs';
import {
  clickSearchTextButton,
  installSearchProbe,
  overlayClosed,
  overlayOpen,
  pressEnter,
  pressEscape,
  readSearchProbe,
  realClick,
  resetProbeConfig,
  resultsStateIs,
  rowsSnapshot,
  searchWithEnter,
  sendKey,
  setProbeConfig,
  submitSearchEnter,
  typeSearchQuery,
  viewSnapshot,
  waitDialogSettled,
  waitWindowStable,
  windowCheck,
} from './_search-probe.mjs';

const isMac = process.platform === 'darwin';
const TIP = isMac ? '搜索（⌘K）' : '搜索（Ctrl K）';
const NAME_EMPTY = '输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。';
const CONTENT_EMPTY = '输入关键词，按 Enter 或点击搜索，搜索文件内容。';
const FOOT = 'Enter 搜索 · Esc 关闭';

const focusId = (page) => page.evaluate(`document.activeElement?.id || document.activeElement?.tagName || ''`);
const rowLabels = (rows) => rows.map((row) => row.label);
const waitSummary = (page, text, timeout = 5000) => page.waitFor(`document.querySelector('.gs-summary')?.textContent === ${JSON.stringify(text)}`, timeout);
const waitRows = (page, selector, count, timeout = 5000) => page.waitFor(`document.querySelectorAll(${JSON.stringify(selector)}).length === ${count}`, timeout);
const noSelection = (view, rows, win) => [view.selectedId, view.selectedLabel, view.active, view.ariaActiveDescendant, rows.every((row) => row.selected === 'false'), win.selectedIndex, win.hasSelectedRow];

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
  const opened = await overlayOpen(page);
  const focused = await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
  await waitDialogSettled(page);
  return opened && focused;
}
async function openWithShortcut(page) {
  await page.evaluate(`document.activeElement?.blur?.();`);
  await sendKey(page, 'k', 'KeyK', 75, isMac ? 4 : 2);
  const opened = await overlayOpen(page);
  const focused = await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
  await waitDialogSettled(page);
  return opened && focused;
}
async function switchScope(page, scope) {
  await realClick(page, `.gs-tab[data-gs-scope='${scope}']`);
  await page.waitFor(`document.querySelector('.gs-tab.is-active')?.getAttribute('data-gs-scope') === ${JSON.stringify(scope)} && document.activeElement?.id === 'gs-input'`, 3000);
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

      // ---------- Empty state, tabs, search button, trigger focus, Escape restoration ----------
      t.eq('BRW-10 clicking the trigger opens the modal and focuses the combobox', await openWithTrigger(page), true);
      const empty = await page.evaluate(`(() => ({ state: document.querySelector('.gs-results')?.dataset.state, title: document.getElementById('gs-title')?.textContent, dialog: [document.getElementById('gs-dialog')?.getAttribute('role'), document.getElementById('gs-dialog')?.getAttribute('aria-modal'), document.getElementById('gs-dialog')?.getAttribute('aria-labelledby')], close: document.querySelector('[data-gs-close]')?.getAttribute('aria-label'), input: [document.getElementById('gs-input')?.getAttribute('role'), document.getElementById('gs-input')?.getAttribute('placeholder'), document.getElementById('gs-input')?.getAttribute('aria-label'), document.getElementById('gs-input')?.getAttribute('aria-controls'), document.getElementById('gs-input')?.getAttribute('aria-expanded'), document.getElementById('gs-input')?.getAttribute('type'), document.getElementById('gs-input')?.hasAttribute('maxlength'), document.getElementById('gs-input')?.getAttribute('aria-activedescendant')], tabs: { role: document.querySelector('.gs-tabs')?.getAttribute('role'), label: document.querySelector('.gs-tabs')?.getAttribute('aria-label'), items: Array.from(document.querySelectorAll('.gs-tab')).map((b) => [b.textContent, b.getAttribute('role'), b.getAttribute('aria-selected'), b.getAttribute('aria-controls'), b.tabIndex]) }, scopeHint: Boolean(document.querySelector('.gs-scope')), text: document.querySelector('.gs-state-text')?.textContent, footHidden: document.querySelector('.gs-foot')?.hidden, expanded: document.getElementById('gs-trigger')?.getAttribute('aria-expanded'), oldTokens: ['search-pop', 'search-open', 'search-input', 'search-form', 'search-page-form', 'search-wrap', 'search-more', 'search-head', 'result-group', 'data-search-state', 'gs-group', 'gs-expand', 'gs-cap', 'gs-line', 'gs-section', 'data-gs-expand', 'data-gs-cap'].filter((name) => document.documentElement.outerHTML.includes(name)), loadingScene: [...document.querySelectorAll('[data-loading-scene="search"]')].length }))()`);
      t.eq('BRW-10 empty state: name scope default, tabs, combobox without maxlength, close and the new Enter/click-search empty copy with no old markup', [empty.state, empty.title, empty.dialog, empty.close, empty.input, empty.tabs, empty.scopeHint, empty.text, empty.footHidden, empty.expanded, empty.oldTokens, empty.loadingScene], ['empty', '搜索', ['dialog', 'true', 'gs-title'], '关闭搜索', ['combobox', '搜索文件名或目录名', '搜索文件名或目录名', 'gs-results', 'false', 'search', false, null], { role: 'tablist', label: '搜索范围', items: [['名称', 'tab', 'true', 'gs-results', 0], ['内容', 'tab', 'false', 'gs-results', -1]] }, false, NAME_EMPTY, true, 'true', [], 0]);
      const button = await viewSnapshot(page);
      t.eq('BRW-10 the search field has no leading magnifier button or data-gs-search: only the input and the right 搜索 text button', [
        await page.evaluate(`Boolean(document.querySelector('.gs-submit'))`),
        await page.evaluate(`Boolean(document.querySelector('[data-gs-search]'))`),
        button.fieldFirstChildClass, button.fieldChildren, button.searchTextButton, button.searchTextInField, button.searchTextAfterInput,
        button.searchTextData,
      ], [false, false, 'gs-input', ['gs-input', 'action primary gs-submit-text'], true, true, true, true]);
      t.eq('BRW-10 a visible 搜索 text button sits after the input inside the field (action primary gs-submit-text, type=button, data-gs-submit-text, 40px high, right-aligned)', [
        button.searchTextClass, button.searchTextTag, button.searchTextType, button.searchTextLabel,
        await page.evaluate(`(() => { const b = document.querySelector('.gs-submit-text').getBoundingClientRect(); const f = document.querySelector('.gs-field').getBoundingClientRect(); const i = document.getElementById('gs-input').getBoundingClientRect(); const s = getComputedStyle(document.querySelector('.gs-submit-text')); const gap = Math.round(f.right - b.right); return { h: Math.round(b.height), inside: b.left >= f.left - 0.5 && b.right <= f.right + 0.5 && b.top >= f.top - 0.5 && b.bottom <= f.bottom + 0.5, rightOfInput: b.left >= i.right - 0.5, gapOk: gap >= 12 && gap <= 17, visible: b.width > 0 && b.height > 0, padX: s.paddingLeft + '/' + s.paddingRight }; })()`),
      ], ['action primary gs-submit-text', 'BUTTON', 'button', '搜索', { h: 40, inside: true, rightOfInput: true, gapOk: true, visible: true, padX: '18px/18px' }]);
      await pressEscape(page);
      t.eq('BRW-10 Escape closes the modal and restores focus to the trigger', await overlayClosed(page) && await page.waitFor(`document.activeElement?.id === 'gs-trigger' && document.getElementById('gs-trigger')?.getAttribute('aria-expanded') === 'false'`, 2000), true);
      t.eq('BRW-10 primary shortcut opens the modal with the input focused', await openWithShortcut(page), true);
      await pressEscape(page);
      await overlayClosed(page);
      await page.evaluate(`document.activeElement?.blur?.(); document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))`);
      await settle(page);
      t.eq('BRW-10 slash does not open global search or steal focus', await page.evaluate(`!document.querySelector('[data-gs-overlay]') && document.activeElement?.id !== 'gs-input'`), true);

      // ---------- Explicit submit only: typing/clearing/tab switches/empty Enter|button never request ----------
      await openWithTrigger(page);
      await typeSearchQuery(page, '星舟');
      await settle(page);
      const draftOnly = await viewSnapshot(page);
      const draftProbe = await readSearchProbe(page);
      t.eq('BRW-10 typing a query sends no request, keeps the empty state and shows the new name empty copy', [
        draftOnly.state, draftOnly.summary, draftOnly.value, draftOnly.activeTab, draftOnly.inputPlaceholder, draftOnly.stateText,
        draftProbe.calls.length, draftProbe.aborts, Boolean(await page.evaluate(`document.querySelector('.gs-results')?.querySelector('.gs-state')`)),
      ], ['empty', null, '星舟', '名称', '搜索文件名或目录名', NAME_EMPTY, 0, 0, true]);
      await typeSearchQuery(page, '');
      await settle(page);
      t.eq('BRW-10 clearing the input sends no request and keeps the empty name state', [(await viewSnapshot(page)).state, (await viewSnapshot(page)).value, (await viewSnapshot(page)).stateText, (await readSearchProbe(page)).calls.length], ['empty', '', NAME_EMPTY, 0]);
      await switchScope(page, 'content');
      const emptyContent = await viewSnapshot(page);
      t.eq('BRW-10 switching to 内容 with an empty query only updates the active tab/placeholder and content empty copy (no request)', [
        emptyContent.activeTab, emptyContent.inputPlaceholder, emptyContent.inputLabel, emptyContent.stateText, emptyContent.state,
        (await readSearchProbe(page)).calls.length,
      ], ['内容', '搜索文件内容', '搜索文件内容', CONTENT_EMPTY, 'empty', 0]);
      await switchScope(page, 'name');
      t.eq('BRW-10 switching back to 名称 with an empty query restores the name empty copy (no request)', [(await viewSnapshot(page)).activeTab, (await viewSnapshot(page)).stateText, (await readSearchProbe(page)).calls.length], ['名称', NAME_EMPTY, 0]);
      await pressEnter(page);
      await clickSearchTextButton(page);
      await settle(page);
      const emptySubmit = await viewSnapshot(page);
      t.eq('BRW-10 Enter and the 搜索 text button on an empty query do nothing (no request, focus stays in the input, no navigation)', [
        emptySubmit.state, emptySubmit.stateText, emptySubmit.value, emptySubmit.focus, (await readSearchProbe(page)).calls.length,
        await page.evaluate(`location.pathname`), await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
      ], ['empty', NAME_EMPTY, '', 'gs-input', 0, '/docs/guide.md', true]);

      // ---------- 搜索 text button submits, returns focus to the input, no auto-selection ----------
      await typeSearchQuery(page, '星舟');
      await clickSearchTextButton(page);
      await waitSummary(page, '找到 1 个结果');
      await waitRows(page, '.gs-name-row', 1, 3000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const nameView = await viewSnapshot(page);
      const nameRows = await rowsSnapshot(page);
      const nameWindow = await windowCheck(page);
      const probeAfterButton = await readSearchProbe(page);
      t.eq('BRW-10 clicking the 搜索 text button submits the draft query (name scope), returns focus to the input and renders one name row', [
        nameView.summary, nameView.state, nameView.activeTab, nameView.value, nameView.focus,
        probeAfterButton.calls.length, probeAfterButton.calls[0].q, probeAfterButton.calls[0].scope,
        await page.evaluate(`location.pathname`), await page.evaluate(`Boolean(document.querySelector('[data-gs-overlay]'))`),
      ], ['找到 1 个结果', 'results', '名称', '星舟', 'gs-input', 1, '星舟', 'name', '/docs/guide.md', true]);
      t.eq('BRW-10 name scope renders one windowed row (no group/section wrapper) with the new keyboard hint and no selected row', [
        nameView.rowH, nameView.listHeight, nameView.listInlineHeight, nameView.optionCount, nameView.nameRows, nameView.fileRows,
        nameView.dirRows, nameView.flatRows, nameView.groups, nameView.sections, nameView.lines, nameView.expands, nameView.caps,
        nameView.footHidden, nameView.footText, nameView.selectedId, nameView.active, nameView.ariaActiveDescendant,
        nameWindow.matches, nameWindow.total, nameWindow.actual, nameWindow.selectedIndex, nameWindow.hasSelectedRow,
      ], [44, 44, '44px', 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, false, FOOT, '', '', null, true, 1, [0], -1, false]);
      t.eq('BRW-10 the name row keeps id/href/aria-label/data-gs-path/icon/highlight, gains title=full path and is unselected', [nameRows[0], ...noSelection(nameView, nameRows, nameWindow), await page.evaluate(`Array.from(document.querySelectorAll('.gs-name-row .gs-file-path mark')).map((m) => m.textContent)`)], [{
        id: 'gs-opt-1', label: '打开 星舟-笔记.txt 所在目录', title: '星舟-笔记.txt', href: '/', className: 'gs-item gs-name-row gs-file', selected: 'false', top: '0px', rectTop: nameRows[0].rectTop, height: 44, snippetText: null, snippetMarkup: null, marks: [], fileName: null, lineNumber: null, pathText: '星舟-笔记.txt', pathMarks: ['星舟'], icon: 'draft', dataGsPath: '星舟-笔记.txt', children: ['icon material-symbols-rounded gs-file-icon', 'gs-file-path'],
      }, '', '', '', null, true, -1, false, ['星舟']]);
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      await sendKey(page, 'ArrowDown', 'ArrowDown', 40);
      await sendKey(page, 'ArrowUp', 'ArrowUp', 38);
      await settle(page);
      const arrowsName = await viewSnapshot(page);
      const arrowsProbe = await readSearchProbe(page);
      t.eq('BRW-10 ArrowDown/ArrowUp do not select a name row, set aria-activedescendant or send a request', [
        arrowsName.summary, arrowsName.selectedId, arrowsName.active, arrowsName.ariaActiveDescendant,
        (await rowsSnapshot(page)).every((row) => row.selected === 'false'), (await windowCheck(page)).hasSelectedRow,
        arrowsProbe.calls.length, arrowsProbe.aborts, arrowsName.focus,
      ], ['找到 1 个结果', '', '', null, true, false, 1, 0, 'gs-input']);

      // ---------- Switching to 内容 caches the settled name page and opens that tab's own empty page (draft kept) ----------
      await switchScope(page, 'content');
      await settle(page);
      const contentFresh = await viewSnapshot(page);
      const contentFreshProbe = await readSearchProbe(page);
      t.eq('BRW-10 switching to 内容 after a settled name search caches the name page and shows the content empty state with the draft kept (no request, no abort, no old name rows)', [
        contentFresh.activeTab, contentFresh.inputPlaceholder, contentFresh.footText, contentFresh.state, contentFresh.stateText,
        contentFresh.value, contentFresh.summary, contentFresh.nameRows, contentFresh.flatRows, contentFresh.focus, contentFresh.footHidden,
        contentFreshProbe.calls.length, contentFreshProbe.aborts, contentFreshProbe.streams.length,
      ], ['内容', '搜索文件内容', FOOT, 'empty', CONTENT_EMPTY, '星舟', null, 0, 0, 'gs-input', true, 1, 0, 1]);

      // ---------- The visible 搜索 text button submits the draft in the active scope ----------
      await clickSearchTextButton(page);
      await waitSummary(page, '找到 10 条匹配');
      await waitRows(page, '.gs-flat-row', 10, 4000);
      await page.waitFor(`document.querySelector('.gs-more-wrap')?.hidden === true`, 3000);
      await settle(page);
      await waitWindowStable(page);
      const contentView = await viewSnapshot(page);
      const contentRows = await rowsSnapshot(page);
      const contentWindow = await windowCheck(page);
      const contentProbe = await readSearchProbe(page);
      t.eq('BRW-10 clicking the visible 搜索 text button submits the draft in the active content scope, returns focus to the input and shows 10 flat line rows with no selection', [
        contentProbe.calls.length, contentProbe.calls[1].q, contentProbe.calls[1].scope,
        contentView.summary, contentView.activeTab, contentView.inputPlaceholder, contentView.value, contentView.focus,
        contentView.rowH, contentView.listHeight, contentView.listInlineHeight, contentView.optionCount, contentView.flatRows,
        contentView.groups, contentView.sections, contentView.lines, contentView.expands, contentView.caps, contentView.extras,
        contentView.nameRows, contentView.fileRows, contentView.dirRows, contentView.footText, contentView.wrapHidden,
        contentView.selectedId, contentView.active, contentView.ariaActiveDescendant,
        contentWindow.matches, contentWindow.total, contentWindow.actual, contentWindow.selectedIndex, contentWindow.hasSelectedRow,
      ], [2, '星舟', 'content', '找到 10 条匹配', '内容', '搜索文件内容', '星舟', 'gs-input', 44, 440, '440px', 10, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, FOOT, true, '', '', null, true, 10, Array.from({ length: 10 }, (_, i) => i), -1, false]);
      t.eq('BRW-10 content rows carry full-line hrefs, aria-label/title and the right-side file name + line number, unselected', [
        contentRows.map((row) => [row.id, row.className, row.label, row.title, row.href, row.selected]),
        contentRows.map((row) => [row.fileName, row.lineNumber]),
        contentRows.map((row) => row.top),
        contentRows.every((row) => row.children.length === 2 && row.children[0] === 'gs-snippet' && row.children[1] === 'gs-meta' && row.icon === null && row.dataGsPath === null),
      ], [
        CONTENT_ROWS.map((row, index) => [`gs-opt-${index + 1}`, 'gs-item gs-flat-row', row.label, row.path, row.href, 'false']),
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

      // ---------- Per-tab pages: switching back restores each tab's own cached settled page for the same draft ----------
      await switchScope(page, 'name');
      await settle(page);
      await waitWindowStable(page);
      const cachedName = await viewSnapshot(page);
      const cachedNameRows = await rowsSnapshot(page);
      const cachedNameWindow = await windowCheck(page);
      t.eq('BRW-10 switching back to 名称 restores the cached name page for the same query (1 row, 找到 1 个结果) with no request, no abort and no selection', [
        cachedName.activeTab, cachedName.state, cachedName.value, cachedName.summary, cachedName.inputPlaceholder,
        cachedName.nameRows, cachedName.flatRows, cachedName.focus, cachedName.listHeight,
        cachedNameWindow.matches, cachedNameWindow.total,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts, (await readSearchProbe(page)).streams.length,
        ...noSelection(cachedName, cachedNameRows, cachedNameWindow),
      ], ['名称', 'results', '星舟', '找到 1 个结果', '搜索文件名或目录名', 1, 0, 'gs-input', 44, true, 1, 2, 0, 2, '', '', '', null, true, -1, false]);
      await switchScope(page, 'content');
      await settle(page);
      await waitWindowStable(page);
      const cachedContent = await viewSnapshot(page);
      const cachedContentRows = await rowsSnapshot(page);
      const cachedContentWindow = await windowCheck(page);
      t.eq('BRW-10 switching back to 内容 restores the cached content page for the same query (10 line rows, 找到 10 条匹配) with no request, no abort and no selection', [
        cachedContent.activeTab, cachedContent.state, cachedContent.value, cachedContent.summary, cachedContent.inputPlaceholder,
        cachedContent.flatRows, cachedContent.nameRows, cachedContent.focus, cachedContent.listHeight, cachedContent.scrollTop,
        cachedContentWindow.matches, cachedContentWindow.total,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
        ...noSelection(cachedContent, cachedContentRows, cachedContentWindow),
      ], ['内容', 'results', '星舟', '找到 10 条匹配', '搜索文件内容', 10, 0, 'gs-input', 440, 0, true, 10, 2, 0, '', '', '', null, true, -1, false]);

      // ---------- Display window (24/280), multi-match line and 5-line file (all via Enter submit) ----------
      await typeSearchQuery(page, 'ui-long-marker');
      await settle(page);
      t.eq('BRW-10 typing a new query after results sends no request and leaves the old 10 content rows untouched', [(await readSearchProbe(page)).calls.length, (await viewSnapshot(page)).summary, (await viewSnapshot(page)).flatRows, (await readSearchProbe(page)).aborts], [2, '找到 10 条匹配', 10, 0]);
      await pressEnter(page);
      await waitSummary(page, '找到 1 条匹配');
      await waitRows(page, '.gs-flat-row', 1, 4000);
      await settle(page);
      const longRows = await rowsSnapshot(page);
      const longExpected = `…${longText.slice(77, 357)}…`;
      t.eq('BRW-10 a long content line keeps the 24/280 display window starting before the first match and uses the full-line href range', [
        longRows[0].snippetText, longRows[0].snippetText === longExpected, longRows[0].snippetText.length,
        longRows[0].snippetText.startsWith('…'), longRows[0].snippetText.endsWith('…'), longRows[0].marks,
        longRows[0].snippetMarkup.includes('<mark>ui-long-marker</mark>'), longRows[0].href,
        longRows[0].label, longRows[0].title, longRows[0].fileName, longRows[0].lineNumber,
      ], [longExpected, true, longExpected.length, true, true, ['ui-long-marker'], true, firstMatchHref('/ui-long-line.txt', 1, longText, 'ui-long-marker'), '打开 ui-long-line.txt 第 1 行', 'ui-long-line.txt', 'ui-long-line.txt', '1']);
      t.eq('BRW-10 the long-line href uses the full physical line match span (not the display window)', longRows[0].href, '/ui-long-line.txt#L1C102-115');
      await typeSearchQuery(page, 'ui-multi-marker');
      await pressEnter(page);
      await waitSummary(page, '找到 1 条匹配');
      await waitRows(page, '.gs-flat-row', 1, 3000);
      const multiRows = await rowsSnapshot(page);
      t.eq('BRW-10 a line with two matches is one result; both occurrences are marked and the href uses the first span', [multiRows.length, multiRows[0].snippetText, multiRows[0].marks, multiRows[0].href], [1, multiText, ['ui-multi-marker', 'ui-multi-marker'], '/ui-multi-marker.txt#L1C1-15']);
      await typeSearchQuery(page, 'ui-many-marker');
      await pressEnter(page);
      await waitSummary(page, '找到 5 条匹配');
      await waitRows(page, '.gs-flat-row', 5, 3000);
      const manyView = await viewSnapshot(page);
      const manyRows = await rowsSnapshot(page);
      t.eq('BRW-10 a file with 5 matching lines yields 5 flat line rows with line numbers 1..5 and no expand/group/cap markup', [
        manyRows.length, manyRows.map((row) => row.fileName), manyRows.map((row) => row.lineNumber),
        manyRows.map((row) => row.label), manyRows.map((row) => row.snippetText),
        manyView.groups, manyView.expands, manyView.caps, manyView.extras, manyView.lines,
      ], [5, Array(5).fill('ui-many-lines.txt'), ['1', '2', '3', '4', '5'], Array.from({ length: 5 }, (_, i) => `打开 ui-many-lines.txt 第 ${i + 1} 行`), Array.from({ length: 5 }, (_, i) => `line ${i + 1} ui-many-marker`), 0, 0, 0, 0, 0]);
      t.eq('BRW-10 each of the 5 line rows links to its own #L range', manyRows.map((row) => row.href), Array.from({ length: 5 }, (_, i) => `/ui-many-lines.txt#L${i + 1}C8-21`));

      // ---------- Shared input + per-tab pages: switching restores each tab's own last page regardless of the input, keeping the input unchanged ----------
      await switchScope(page, 'name');
      await settle(page);
      await waitWindowStable(page);
      const nameOldPage = await viewSnapshot(page);
      const nameOldRows = await rowsSnapshot(page);
      t.eq('BRW-10 switching to 名称 after the draft changed still restores the name page last searched with 星舟 (1 row, 找到 1 个结果) while the input keeps ui-many-marker, with no query gate and no request or abort', [
        nameOldPage.activeTab, nameOldPage.inputPlaceholder, nameOldPage.state, nameOldPage.summary, nameOldPage.value,
        nameOldPage.nameRows, nameOldPage.flatRows, nameOldPage.focus, rowLabels(nameOldRows),
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
        ...noSelection(nameOldPage, nameOldRows, await windowCheck(page)),
      ], ['名称', '搜索文件名或目录名', 'results', '找到 1 个结果', 'ui-many-marker', 1, 0, 'gs-input', ['打开 星舟-笔记.txt 所在目录'], 5, 0, '', '', '', null, true, -1, false]);
      await pressEnter(page);
      await resultsStateIs(page, 'no-results', 4000);
      const nameNoResults = await viewSnapshot(page);
      t.eq('BRW-10 Enter in 名称 replaces only the name page with the current shared input ui-many-marker and uses the name no-results copy', [nameNoResults.activeTab, nameNoResults.state, nameNoResults.stateText, nameNoResults.footHidden, nameNoResults.inputAriaExpanded, nameNoResults.inputPlaceholder, nameNoResults.value, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).calls[5].scope], ['名称', 'no-results', '没有找到匹配的文件或目录。', true, 'false', '搜索文件名或目录名', 'ui-many-marker', 6, 'name']);

      // ---------- Switching back restores the content page (5 rows for ui-many-marker); a content no-results page replaces only content ----------
      await switchScope(page, 'content');
      await settle(page);
      await waitWindowStable(page);
      const restoredMany = await viewSnapshot(page);
      const restoredManyRows = await rowsSnapshot(page);
      t.eq('BRW-10 switching to 内容 restores the content page last searched for ui-many-marker (5 rows, 找到 5 条匹配) instead of the name no-results, with the input unchanged and no request or abort', [
        restoredMany.activeTab, restoredMany.state, restoredMany.value, restoredMany.summary, restoredMany.flatRows, restoredMany.nameRows,
        restoredMany.focus, rowLabels(restoredManyRows),
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
        ...noSelection(restoredMany, restoredManyRows, await windowCheck(page)),
      ], ['内容', 'results', 'ui-many-marker', '找到 5 条匹配', 5, 0, 'gs-input', Array.from({ length: 5 }, (_, i) => `打开 ui-many-lines.txt 第 ${i + 1} 行`), 6, 0, '', '', '', null, true, -1, false]);
      await typeSearchQuery(page, '不存在的内容zz');
      await pressEnter(page);
      await resultsStateIs(page, 'no-results', 4000);
      const contentNone = await viewSnapshot(page);
      t.eq('BRW-10 content no-results uses the content copy and hides the footer', [contentNone.stateText, contentNone.footHidden, contentNone.inputAriaExpanded, contentNone.state, contentNone.activeTab], ['没有找到匹配的内容。', true, 'false', 'no-results', '内容']);
      await switchScope(page, 'name');
      await settle(page);
      const afterNoResultsName = await viewSnapshot(page);
      t.eq('BRW-10 switching to 名称 after content no-results (changed draft) still restores the name page for ui-many-marker (name no-results copy) while the input stays 不存在的内容zz, with no request or abort', [
        afterNoResultsName.activeTab, afterNoResultsName.state, afterNoResultsName.stateText, afterNoResultsName.value, afterNoResultsName.flatRows, afterNoResultsName.nameRows, afterNoResultsName.focus,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['名称', 'no-results', '没有找到匹配的文件或目录。', '不存在的内容zz', 0, 0, 'gs-input', 7, 0]);
      await switchScope(page, 'content');
      await resultsStateIs(page, 'no-results', 4000);
      await settle(page);
      const restoredNone = await viewSnapshot(page);
      t.eq('BRW-10 switching back to 内容 restores the content no-results page for 不存在的内容zz (content copy, footer hidden) with the input unchanged and no request or abort', [
        restoredNone.activeTab, restoredNone.state, restoredNone.stateText, restoredNone.value, restoredNone.focus, restoredNone.footHidden,
        restoredNone.selectedId, restoredNone.active, restoredNone.ariaActiveDescendant,
        (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts,
      ], ['内容', 'no-results', '没有找到匹配的内容。', '不存在的内容zz', 'gs-input', true, '', '', null, 7, 0]);
      // ---------- Failure + retry (network boundary probe), keeping the query, no selection ----------
      await setProbeConfig(page, { reject: true });
      await typeSearchQuery(page, '星舟');
      await pressEnter(page);
      await resultsStateIs(page, 'failure', 4000);
      const failedBlock = await viewSnapshot(page);
      const failedProbe = await readSearchProbe(page);
      t.eq('BRW-10 failure state announces 搜索失败，请重试。 with role=alert, keeps the query and offers 重试 (no selection)', [
        failedBlock.state, failedBlock.failureBlock, failedBlock.stateText, failedBlock.bodyRetry, failedBlock.value, failedBlock.activeTab,
        await page.evaluate(`document.querySelector('.gs-state-error')?.getAttribute('role')`), failedBlock.visibleButtons,
        failedBlock.selectedId, failedBlock.active, failedBlock.ariaActiveDescendant, failedProbe.calls.length, failedProbe.calls[7].q, failedProbe.calls[7].scope,
      ], ['failure', true, '搜索失败，请重试。', true, '星舟', '内容', 'alert', ['重试'], '', '', null, 8, '星舟', 'content']);
      await resetProbeConfig(page);
      await realClick(page, '[data-gs-retry]');
      await waitSummary(page, '找到 10 条匹配', 6000);
      await waitRows(page, '.gs-flat-row', 10, 4000);
      await settle(page);
      const retryView = await viewSnapshot(page);
      const retryRows = await rowsSnapshot(page);
      const retryWindow = await windowCheck(page);
      t.eq('BRW-10 retry reuses the kept query in the active scope, recovers to the 10 line results with focus in the combobox and no selection', [
        (await readSearchProbe(page)).calls.length, retryView.value, retryView.focus, retryView.summary,
        retryRows.map((row) => row.label), ...noSelection(retryView, retryRows, retryWindow),
      ], [9, '星舟', 'gs-input', '找到 10 条匹配', CONTENT_ROWS.map((row) => row.label), '', '', '', null, true, -1, false]);
      await page.evaluate(`document.getElementById('gs-input').focus()`);
      await sendKey(page, 'ArrowDown', 'ArrowDown', 40);
      await sendKey(page, 'ArrowUp', 'ArrowUp', 38);
      await settle(page);
      t.eq('BRW-10 ArrowDown/ArrowUp after content results do not select a row, set aria-activedescendant or send a request', [
        (await viewSnapshot(page)).selectedId, (await viewSnapshot(page)).active, (await viewSnapshot(page)).ariaActiveDescendant,
        (await rowsSnapshot(page)).every((row) => row.selected === 'false'), (await windowCheck(page)).hasSelectedRow,
        (await readSearchProbe(page)).calls.length, (await viewSnapshot(page)).focus,
      ], ['', '', null, true, false, 9, 'gs-input']);

      // ---------- Click a content row: opens the source page at the matched line, highlights it once and strips the range hash ----------
      await realClick(page, 'a.gs-flat-row[aria-label="打开 docs/guide.md 第 5 行"]');
      const lineJump = await page.waitFor(`location.pathname === '/docs/guide.md' && location.search === '?raw=1' && location.hash === '' && !document.querySelector('[data-gs-overlay]') && Boolean(document.querySelector('.source-wrap')) && Boolean(document.getElementById('L5')) && document.querySelectorAll('.source-target-match').length === 1 && document.documentElement.dataset.appReady === '1' && document.documentElement.dataset.islandsReady === 'ready' && !document.querySelector('[data-loading-overlay]')`, 6000);
      t.eq('BRW-10 clicking a Markdown content line opens the raw source page at the physical line with the range hash stripped', lineJump, true);
      const rangeTarget = await page.evaluate(`(() => { const band = document.querySelector('.source-target-line'); const mark = document.querySelector('.source-target-match'); const card = document.querySelector('.content-card'); const b = band?.getBoundingClientRect(); const m = mark?.getBoundingClientRect(); const c = card?.getBoundingClientRect(); const a = document.getElementById('L5')?.getBoundingClientRect(); return { hash: location.hash, bandH: b ? Math.round(b.height) : 0, bandAligned: Boolean(b && a && Math.abs(b.top - a.top) <= 1), marks: document.querySelectorAll('.source-target-match').length, matchVisible: Boolean(m && c && m.top >= c.top && m.bottom <= c.bottom), matchW: m ? Math.round(m.width) : 0, matchH: m ? Math.round(m.height) : 0, gutter: document.querySelector('.gutter span.target')?.id || '', overlays: document.querySelectorAll('.source-target-line').length, scrollTop: card ? Math.round(card.scrollTop) : 0 }; })()`);
      t.eq('BRW-10 the content-line jump strips the URL hash and highlights a full 21px row band and the exact match, covering the gutter row (no separate gutter target)', [rangeTarget.hash, rangeTarget.overlays, rangeTarget.bandH, rangeTarget.bandAligned, rangeTarget.marks, rangeTarget.matchW > 0, rangeTarget.matchH, rangeTarget.matchVisible, rangeTarget.gutter], ['', 1, 21, true, 1, true, 21, true, '']);
      const rangeCleared = await page.waitFor(`document.querySelectorAll('.source-target-line, .source-target-match').length === 0`, 5000);
      const afterClear = await page.evaluate(`(() => ({ hash: location.hash, overlays: document.querySelectorAll('.source-target-line, .source-target-match').length, scrollTop: Math.round(document.querySelector('.content-card')?.scrollTop ?? 0) }))()`);
      t.eq('BRW-10 the content-line range highlight auto-clears after 2.4s while the URL stays clean and the scroll position does not move', [rangeCleared, afterClear.hash, afterClear.overlays, afterClear.scrollTop === rangeTarget.scrollTop], [true, '', 0, true]);
      await page.reload();
      await page.waitFor(`document.documentElement.dataset.appReady === '1' && document.documentElement.dataset.islandsReady === 'ready'`, 6000);
      t.eq('BRW-10 refreshing the source page does not replay the stripped range target or highlight', [await page.evaluate(`location.hash`), await page.evaluate(`document.querySelectorAll('.source-target-line, .source-target-match').length`)], ['', 0]);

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
      await pressEnter(page);
      await waitSummary(page, '找到 1 个结果', 5000);
      await page.evaluate(`document.dispatchEvent(new CustomEvent('mirador:route-change', { detail: { url: location.href, pathname: location.pathname, search: '', hash: '' } }))`);
      t.eq('BRW-10 mirador:route-change closes the modal', await overlayClosed(page), true);
      const audit = await page.evaluate(`(() => ({ url: location.href, searchEntries: performance.getEntriesByType('resource').filter((e) => e.name.includes('_search')).map((e) => e.name), storageKeys: Object.keys(localStorage).sort(), dirReturn: sessionStorage.getItem('mirador:dir-return') }))()`);
      t.eq('BRW-10 search requests are same-origin with scope, URL unchanged, no query state or pending dir-return record', [audit.url.includes('__mirador=search'), audit.searchEntries.length > 0, audit.searchEntries.every((u) => u.startsWith(server.url) && new URL(u).searchParams.get('scope') !== null), audit.storageKeys, audit.dirReturn], [false, true, true, [], null]);
    });

    // ---------- Mobile full-screen sheet at 390 and 320: search button, 48px rows, no overflow ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/docs/guide.md`);
      await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
      await installSearchProbe(page);
      await realClick(page, '#gs-trigger');
      await overlayOpen(page);
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await waitDialogSettled(page);
      const mobile390 = await page.evaluate(`(() => { const overlay = document.querySelector('.gs-overlay').getBoundingClientRect(); const dialog = document.querySelector('.gs-dialog').getBoundingClientRect(); const close = document.querySelector('[data-gs-close]').getBoundingClientRect(); const input = getComputedStyle(document.getElementById('gs-input')); const tabs = Array.from(document.querySelectorAll('.gs-tab')).map((b) => Math.round(b.getBoundingClientRect().height)); const text = document.querySelector('.gs-submit-text').getBoundingClientRect(); const field = document.querySelector('.gs-field').getBoundingClientRect(); const inputRect = document.getElementById('gs-input').getBoundingClientRect(); return { overlay: [Math.round(overlay.width), Math.round(overlay.height)], dialog: [Math.round(dialog.width), Math.round(dialog.height)], close: [close.width, close.height], inputFont: input.fontSize, foot: getComputedStyle(document.querySelector('.gs-foot')).display, tabs, text: [Math.round(text.height), Math.round(text.width)], textLabel: document.querySelector('.gs-submit-text')?.textContent, textInside: text.left >= field.left - 0.5 && text.right <= field.right + 0.5 && text.width > 0, textAfterInput: text.left >= inputRect.right - 0.5, fieldInside: field.left >= 0 && field.right <= innerWidth + 0.5, leadingIcon: Boolean(document.querySelector('.gs-submit')), leadingSearchData: Boolean(document.querySelector('[data-gs-search]')) }; })()`);
      t.eq('BRW-10 390px opens a full-screen sheet with 44px close, 16px input, 44px tabs, no keyboard hint, the 44px-tall 搜索 text button inside the field after the input and no leading icon button', [mobile390.overlay, mobile390.dialog, mobile390.close, mobile390.inputFont, mobile390.foot, mobile390.tabs.every((h) => h >= 44), mobile390.text[0], mobile390.text[1] > 0, mobile390.textLabel, mobile390.textInside, mobile390.textAfterInput, mobile390.fieldInside, mobile390.leadingIcon, mobile390.leadingSearchData], [[390, 844], [390, 844], [44, 44], '16px', 'none', true, 44, true, '搜索', true, true, true, false, false]);
      await typeSearchQuery(page, '星舟');
      await clickSearchTextButton(page);
      await waitSummary(page, '找到 1 个结果', 5000);
      await waitRows(page, '.gs-name-row', 1, 3000);
      await settle(page);
      const mobileName = await viewSnapshot(page);
      const mobileNameRows = await rowsSnapshot(page);
      t.eq('BRW-10 at 390px clicking the 搜索 text button submits the name query, returns focus to the input and renders the 48px windowed row with no selected row', [mobileName.rowH, mobileName.listHeight, mobileName.listInlineHeight, mobileNameRows.length, mobileNameRows[0].height, mobileNameRows[0].className, mobileName.focus, mobileName.selectedId, mobileName.active, mobileName.ariaActiveDescendant, (await readSearchProbe(page)).calls.length], [48, 48, '48px', 1, 48, 'gs-item gs-name-row gs-file', 'gs-input', '', '', null, 1]);
      await switchScope(page, 'content');
      await settle(page);
      const mobileFresh = await viewSnapshot(page);
      t.eq('BRW-10 at 390px switching to 内容 caches the name page and shows the content empty state with the draft kept (no request, no abort, no name rows)', [mobileFresh.activeTab, mobileFresh.state, mobileFresh.stateText, mobileFresh.value, mobileFresh.nameRows, mobileFresh.flatRows, mobileFresh.focus, (await readSearchProbe(page)).calls.length, (await readSearchProbe(page)).aborts], ['内容', 'empty', CONTENT_EMPTY, '星舟', 0, 0, 'gs-input', 1, 0]);
      await pressEnter(page);
      await waitSummary(page, '找到 10 条匹配', 6000);
      await waitRows(page, '.gs-flat-row', 10, 4000);
      await settle(page);
      await waitWindowStable(page);
      const mobileContent = await viewSnapshot(page);
      const mobileRows = await rowsSnapshot(page);
      const mobileWindow = await windowCheck(page);
      const mobileOverflow = await page.evaluate(`(() => { const body = document.querySelector('.gs-body'); const row = document.querySelector('.gs-flat-row'); const rect = row?.getBoundingClientRect(); return { scrollWidth: document.documentElement.scrollWidth, innerWidth, bodyOverflow: body.scrollWidth > body.clientWidth + 1, rowInside: Boolean(rect && rect.left >= 0 && rect.right <= innerWidth + 0.5), metaInside: Boolean((() => { const m = row?.querySelector('.gs-meta')?.getBoundingClientRect(); return m && m.right <= innerWidth + 0.5; })()), snippetH: Math.round(row?.querySelector('.gs-snippet')?.getBoundingClientRect().height || 0) }; })()`);
      t.eq('BRW-10 at 390px content rows use the 48px mobile row height, list height = total × 48, stay inside the sheet and have no selected row', [
        mobileContent.rowH, mobileContent.listHeight, mobileContent.listInlineHeight, mobileContent.flatRows,
        mobileRows.every((row) => row.height === 48), mobileWindow.matches, mobileWindow.total,
        mobileContent.selectedId, mobileContent.active, mobileContent.ariaActiveDescendant,
        mobileOverflow.scrollWidth, mobileOverflow.innerWidth, mobileOverflow.bodyOverflow, mobileOverflow.rowInside, mobileOverflow.metaInside, mobileOverflow.snippetH,
      ], [48, 480, '480px', 10, true, true, 10, '', '', null, 390, 390, false, true, true, 20]);
      await page.setViewport(320, 720);
      await page.waitFor(`innerWidth === 320`, 2000);
      await settle(page);
      const mobile320 = await viewSnapshot(page);
      const narrow = await page.evaluate(`(() => { const overlay = document.querySelector('.gs-overlay').getBoundingClientRect(); const dialog = document.querySelector('.gs-dialog').getBoundingClientRect(); const body = document.querySelector('.gs-body'); const row = document.querySelector('.gs-flat-row'); const rect = row?.getBoundingClientRect(); const text = document.querySelector('.gs-submit-text').getBoundingClientRect(); const field = document.querySelector('.gs-field').getBoundingClientRect(); return { overlay: [Math.round(overlay.width), Math.round(overlay.height)], dialog: [Math.round(dialog.width), Math.round(dialog.height)], scrollWidth: document.documentElement.scrollWidth, innerWidth, bodyOverflow: body.scrollWidth > body.clientWidth + 1, rowInside: Boolean(rect && rect.left >= 0 && rect.right <= innerWidth + 0.5), tabsOverflow: Array.from(document.querySelectorAll('.gs-tab')).some((b) => b.getBoundingClientRect().right > innerWidth + 0.5), textHeight: Math.round(text.height), textInside: text.left >= field.left - 0.5 && text.right <= field.right + 0.5, textLabel: document.querySelector('.gs-submit-text')?.textContent, fieldInside: field.left >= 0 && field.right <= innerWidth + 0.5, leadingIcon: Boolean(document.querySelector('.gs-submit')), leadingSearchData: Boolean(document.querySelector('[data-gs-search]')) }; })()`);
      t.eq('BRW-10 at 320px content results/tabs and the 搜索 text button stay inside the full-screen sheet without horizontal overflow (48px rows, 44px 搜索 button, no leading icon)', [narrow.overlay, narrow.dialog, narrow.scrollWidth, narrow.innerWidth, narrow.bodyOverflow, narrow.rowInside, narrow.tabsOverflow, narrow.textHeight, narrow.textInside, narrow.textLabel, narrow.fieldInside, narrow.leadingIcon, narrow.leadingSearchData, mobile320.rowH, mobile320.flatRows], [[320, 720], [320, 720], 320, 320, false, true, false, 44, true, '搜索', true, false, false, 48, 10]);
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
      await pressEnter(page);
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

// ---------------------------------------------------------------------------
// Long name-path window: 12 chars before the first match, at most 160 chars
// (first match kept whole and may extend the window), leading/trailing …, mark
// visible, row title/aria/data keep the full path, and parent-directory locate
// still works on desktop 1440 and mobile 390.
// ---------------------------------------------------------------------------
async function namePathWindow(t, ctx) {
  const root = join(ctx.fixtureTempDir, 'brw10-name-window');
  await mkdir(root, { recursive: true });
  const longDir = `very-long-directory-name-that-pushes-the-match-far-to-the-right-${'z'.repeat(120)}`;
  await mkdir(join(root, longDir), { recursive: true });
  const earlyName = `needle-${'y'.repeat(200)}.txt`;
  const nestedName = 'target-needle-file.txt';
  const nestedPath = `${longDir}/${nestedName}`;
  const longQuery = 'q'.repeat(170);
  const longQueryName = `${longQuery}.txt`;
  await writeFile(join(root, earlyName), 'content\n');
  await writeFile(join(root, nestedPath), 'content\n');
  await writeFile(join(root, longQueryName), 'content\n');
  const expectedEarly = `${earlyName.slice(0, 160)}…`;
  const matchIndex = nestedPath.indexOf('needle');
  const windowStart = matchIndex - 12;
  const expectedNested = `…${nestedPath.slice(windowStart)}`;
  const expectedLongQuery = `${longQuery}…`;
  const parentPath = `/${encodeURIComponent(longDir)}/`;
  const nameMetrics = (page) => page.evaluate(`(() => {
    const rect = (el) => { const r = el.getBoundingClientRect(); return { left: +r.left.toFixed(2), right: +r.right.toFixed(2), top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) }; };
    return Array.from(document.querySelectorAll('.gs-name-row')).map((row) => {
      const path = row.querySelector('.gs-file-path');
      const style = getComputedStyle(path);
      const marks = Array.from(row.querySelectorAll('.gs-file-path mark'));
      const rowRect = rect(row);
      return {
        id: row.id, label: row.getAttribute('aria-label'), title: row.getAttribute('title'), href: row.getAttribute('href'),
        dataGsPath: row.getAttribute('data-gs-path'), className: row.className, selected: row.getAttribute('aria-selected'),
        row: rowRect, path: rect(path), pathText: path.textContent,
        pathMarks: marks.map((m) => m.textContent), markRects: marks.map((m) => rect(m)),
        pathOverflow: style.overflow, pathEllipsis: style.textOverflow, pathWhiteSpace: style.whiteSpace,
        pathScrollWidth: path.scrollWidth, pathClientWidth: path.clientWidth,
        visible: rowRect.bottom > 0 && rowRect.top < innerHeight,
      };
    });
  })()`);
  await withServer({ root, unitName: 'brw10-name-window' }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/`);
      await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 8000);
      await installSearchProbe(page);
      await openWithTrigger(page);
      await typeSearchQuery(page, 'needle');
      await pressEnter(page);
      await waitSummary(page, '找到 2 个结果', 6000);
      await waitRows(page, '.gs-name-row', 2, 4000);
      await settle(page);
      await waitWindowStable(page);
      const rows = await nameMetrics(page);
      t.eq('BRW-10 desktop long name paths show a 12/160 window with leading/trailing ellipsis, visible marks and full title/aria/data', [
        rows.length,
        rows[0].pathText, rows[0].pathText === expectedEarly, rows[0].pathText.startsWith('needle'), rows[0].pathText.endsWith('…'),
        rows[0].pathMarks, rows[0].title, rows[0].label, rows[0].dataGsPath, rows[0].href, rows[0].className,
        rows[1].pathText, rows[1].pathText === expectedNested, rows[1].pathText.startsWith('…'), rows[1].pathText.endsWith('-file.txt'),
        rows[1].pathMarks, rows[1].title, rows[1].label, rows[1].dataGsPath, rows[1].href,
      ], [
        2,
        expectedEarly, true, true, true,
        ['needle'], earlyName, `打开 ${earlyName} 所在目录`, earlyName, '/', 'gs-item gs-name-row gs-file',
        expectedNested, true, true, true,
        ['needle'], nestedPath, `打开 ${nestedPath} 所在目录`, nestedPath, parentPath,
      ]);
      t.eq('BRW-10 the name-path window keeps the match position (12 chars before needle) and mark rects visible inside the path/row/desktop viewport', [
        rows[0].markRects.length, rows[1].markRects.length,
        rows.every((row) => row.markRects.every((mark) => mark.left >= row.path.left - 0.5 && mark.left < row.path.right && mark.right > row.path.left && mark.width > 0 && mark.top >= row.row.top - 0.5 && mark.bottom <= row.row.bottom + 0.5 && mark.bottom <= 900)),
        rows.every((row) => row.visible),
        rows[0].pathOverflow, rows[0].pathEllipsis, rows[0].pathWhiteSpace,
        rows[0].pathScrollWidth > rows[0].pathClientWidth,
        rows[1].pathText.indexOf('needle') >= 0,
        rows[0].pathText.length, rows[1].pathText.length,
      ], [
        1, 1, true, true,
        'hidden', 'ellipsis', 'nowrap', true, true,
        expectedEarly.length, expectedNested.length,
      ]);
      await realClick(page, `a.gs-name-row[data-gs-path="${nestedPath}"]`);
      await overlayClosed(page);
      const nestedLocate = await page.waitFor(`location.pathname === ${JSON.stringify(parentPath)} && document.documentElement.dataset.appReady === '1' && (() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === ${JSON.stringify(nestedName)}); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`, 8000);
      t.eq('BRW-10 clicking a long-path name row still opens its parent directory and centers + highlights the file row', [
        nestedLocate, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`), await page.evaluate(`Boolean(document.querySelector('.source-wrap'))`),
      ], [true, null, false]);

      // Long query (>160 chars): the first match stays whole and visible at the window start.
      await page.goto(`${server.url}/`);
      await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 8000);
      await installSearchProbe(page);
      await openWithTrigger(page);
      await typeSearchQuery(page, longQuery);
      await pressEnter(page);
      await waitSummary(page, '找到 1 个结果', 6000);
      await waitRows(page, '.gs-name-row', 1, 4000);
      await settle(page);
      const longRows = await nameMetrics(page);
      t.eq('BRW-10 a >160-character query keeps the whole first match in the name-path window (mark text = query, visible at the row start, trailing …)', [
        longRows.length, longRows[0].pathText, longRows[0].pathText === expectedLongQuery,
        longRows[0].pathMarks, longRows[0].pathMarks[0] === longQuery, longRows[0].pathMarks[0].length,
        longRows[0].markRects.length, longRows[0].markRects[0].left >= longRows[0].row.left - 0.5,
        longRows[0].markRects[0].left < longRows[0].row.right, longRows[0].markRects[0].width > 0,
        longRows[0].title, longRows[0].label, longRows[0].pathText.endsWith('…'),
      ], [1, expectedLongQuery, true, [longQuery], true, 170, 1, true, true, true, longQueryName, `打开 ${longQueryName} 所在目录`, true]);
    });

    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/`);
      await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 8000);
      await installSearchProbe(page);
      await openWithTrigger(page);
      await typeSearchQuery(page, 'needle');
      await pressEnter(page);
      await waitSummary(page, '找到 2 个结果', 6000);
      await waitRows(page, '.gs-name-row', 2, 4000);
      await settle(page);
      await waitWindowStable(page);
      const rows = await nameMetrics(page);
      const mobileLayout = await page.evaluate(`(() => { const list = document.querySelector('.gs-list'); const body = document.querySelector('.gs-body'); return { scrollWidth: document.documentElement.scrollWidth, innerWidth, bodyOverflow: body.scrollWidth > body.clientWidth + 1, rowH: Number.parseFloat(getComputedStyle(list).getPropertyValue('--gs-flat-row-h')) }; })()`);
      t.eq('BRW-10 at 390px long name-path rows keep the 12/160 window and marks visible inside the row/sheet with 48px rows and no horizontal overflow', [
        mobileLayout.scrollWidth, mobileLayout.innerWidth, mobileLayout.bodyOverflow, mobileLayout.rowH,
        rows[0].row.height, rows[1].row.height, rows[0].pathText === expectedEarly, rows[1].pathText === expectedNested,
        rows.every((row) => row.markRects.length === 1),
        rows.every((row) => row.markRects.every((mark) => mark.left >= row.row.left - 0.5 && mark.left < row.row.right && mark.right > row.row.left && mark.width > 0 && mark.top >= row.row.top - 0.5 && mark.bottom <= row.row.bottom + 0.5 && mark.left >= 0 && mark.right <= 390)),
        rows.map((row) => row.title), rows.map((row) => row.label),
      ], [
        390, 390, false, 48,
        48, 48, true, true, true, true,
        [earlyName, nestedPath], [`打开 ${earlyName} 所在目录`, `打开 ${nestedPath} 所在目录`],
      ]);
      await realClick(page, `a.gs-name-row[data-gs-path="${earlyName}"]`);
      await overlayClosed(page);
      const mobileLocate = await page.waitFor(`location.pathname === '/' && document.documentElement.dataset.appReady === '1' && (() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === ${JSON.stringify(earlyName)}); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`, 8000);
      t.eq('BRW-10 clicking a long-name row on mobile still locates and highlights it in its parent directory', [mobileLocate, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], [true, null]);
    }, { width: 390, height: 844 });
  });
}

export async function runBrw10Ui(t, ctx) {
  await mainFixture(t, ctx);
  await namePathWindow(t, ctx);
  await runBrw10Stream(t, ctx);
}
