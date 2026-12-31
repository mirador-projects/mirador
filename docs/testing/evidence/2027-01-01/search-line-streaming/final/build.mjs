// Final evidence (2027-01-01, review 4): visible 搜索 text button + left icon submit, per-tab result pages
// (a streaming tab switch aborts but KEEPS the received partial rows as that tab page; switching back restores them;
// settled and partial pages are kept per tab across closing, result clicks, route changes and reopening; a new search
// or a queried retry replaces only the current tab page; an empty-query retry clears only the current page; closing on
// a tab with no saved page falls back to the other tab, and with no pages at all the search opens on the 名称 empty
// state), no keyboard row selection, long-name path window, line-level streaming windowed list, limits removed +
// over-max-preview open mode (BRW-10/11/12, SRC-01/02).
// Real target/release/mirador + real Chrome via tests/support/harness.mjs; roots are real temp dirs generated here.
// The only browser probe is final/flow-probe.js: it wraps window.fetch for /_search only, calls the real endpoint
// and controls the delivery pace of the real NDJSON bytes (pause / advance / cut before done). It never rewrites
// events or injects DOM; clicks, keys, wheel and text input go through CDP Input.*. Searches start ONLY through real
// Enter key presses, real clicks on the visible 搜索 text button (.gs-submit-text) or the left magnifier
// (.gs-submit); typing/clearing are real input and never search or abort the current stream. Tab switches are
// real clicks: a streaming tab switch aborts and keeps the received rows/items as that tab saved page; settled
// pages cache per tab/query; both pages survive close/jump/route changes (in memory only; a full page load clears them).


import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../../../..');
const { findBinary, launchBrowser, startServer, withPage } = await import(pathToFileURL(join(repoRoot, 'tests/support/harness.mjs')).href);
const probeSource = await readFile(join(here, 'flow-probe.js'), 'utf8');

const checks = [];
const screenshots = [];
let failures = 0;
const check = (name, ok, detail = '') => {
  const passed = Boolean(ok);
  checks.push({ name, ok: passed, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
  if (!passed) failures += 1;
  return passed;
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const j = (value) => JSON.stringify(value);
const data = {};

// ---------- fixture facts (kept in sync with buildMainRoot/buildOverRoot) ----------
const MAIN_FILE_COUNT = 340;
const NEEDLE_HITS = 60;
const BULK_HITS = 3000;
const MANY_HITS = 260;
const NAME_HITS = 304;
const BIG_FILLER_LINES = 28000;
const BIG_LONG_LINE_NO = 1 + BIG_FILLER_LINES + 1; // 28002
const BIG_LONG_TEXT_LEN = 300 + 'bigtoken'.length + 400; // 708
const LONG_QUERY = 'longquery-' + 'z'.repeat(120); // 130 chars (> old 100 limit)
const COL_SHORT_NAME = 'a-short-name.txt';
const COL_LONG_NAME = 'very-long-file-name-that-should-truncate-with-ellipsis-in-the-fixed-file-column.txt';
const COL_LINE_NOS = [1, 250, 1000];
const COL_HITS = 4;
// Name-scope long-path window fixtures (2027-01-01 review 2): first match after >12 chars and a >160-char query.
const NAME_PATH_PREFIX = 'namewindow-' + 'a'.repeat(89); // 100 chars before the token
const NAME_PATH_TOKEN = 'namewindowtoken'; // 15 chars; match starts at index 100
const NAME_PATH_LONG_NAME = NAME_PATH_PREFIX + NAME_PATH_TOKEN + 'b'.repeat(130) + '.txt'; // 249 chars
const NAME_LONG_QUERY = 'q'.repeat(170); // > SEARCH_NAME_CHARS (160)
const NAME_LONG_QUERY_NAME = 'name-long-' + NAME_LONG_QUERY + '.txt'; // 184 chars; match 10..180
const NAME_PATH_EXPECTED_TEXT_LEN = 162; // 1 (…) + 160 + 1 (…)
const NAME_LONG_QUERY_EXPECTED_TEXT_LEN = 181; // 180 (first match kept whole) + 1 (…)

const LONG_QUERY_LINE = 'prefix ' + LONG_QUERY + ' suffix';
const EXPECTED_NAME_ORDER_HEAD = ['dir:result', 'file:result-001.txt', 'file:result-002.txt', 'file:result-003.txt'];
const EXPECTED_NAME_ORDER_TAIL = ['dir:result-archive', 'file:result-archive/log.txt', 'file:result/summary.txt'];
const EXPECTED_NAME_ORDER = (() => {
  const order = ['dir:result'];
  for (let i = 1; i <= 300; i += 1) order.push('file:result-' + String(i).padStart(3, '0') + '.txt');
  order.push(...EXPECTED_NAME_ORDER_TAIL);
  return order;
})();


// ---------- real temp roots ----------
async function buildMainRoot(root) {
  await mkdir(join(root, 'large'), { recursive: true });
  await mkdir(join(root, 'result'), { recursive: true });
  await mkdir(join(root, 'result-archive'), { recursive: true });
  // 30 files x 2 lines = 60 needle hits, walk order a-01..a-30, line order 1..2.
  for (let i = 1; i <= 30; i += 1) {
    const name = 'a-' + String(i).padStart(2, '0') + '.txt';
    await writeFile(join(root, name), 'needle first line of ' + name + '\nneedle second line of ' + name + '\n', 'utf8');
  }
  // 3000 matching lines in one file (windowed large result; no 200-line cap).
  const bulk = [];
  for (let i = 1; i <= BULK_HITS; i += 1) bulk.push('bulkmark row ' + String(i).padStart(4, '0') + ' padding text for the flat list');
  await writeFile(join(root, 'bulk-lines.txt'), bulk.join('\n') + '\n', 'utf8');
  // 260 matching lines in one file (> old 200-line cap).
  const many = [];
  for (let i = 1; i <= MANY_HITS; i += 1) many.push('manytoken line ' + String(i).padStart(3, '0') + ' padding text');
  await writeFile(join(root, 'many-lines.txt'), many.join('\n') + '\n', 'utf8');
  // One 130-char query (> old 100-char query limit) on a 144-char line.
  await writeFile(join(root, 'long-query.txt'), LONG_QUERY_LINE + '\n', 'utf8');
  // > 2 MiB file: line 1 matches, the long line 28002 matches after the first 2 MiB.
  const big = ['bigtoken begins the large file'];
  for (let i = 1; i <= BIG_FILLER_LINES; i += 1) big.push('filler-line-' + String(i).padStart(6, '0') + ' ' + 'x'.repeat(60));
  big.push('p'.repeat(300) + 'bigtoken' + 'q'.repeat(400));
  await writeFile(join(root, 'large', 'big-above-2m.txt'), big.join('\n') + '\n', 'utf8');
  // Fixed three-column checks: short vs long file name + line numbers 1/250/1000.
  const shortLines = [];
  for (let i = 1; i <= 1000; i += 1) shortLines.push(COL_LINE_NOS.includes(i) ? 'coltoken at line ' + i : 'plain column filler line ' + i);
  await writeFile(join(root, COL_SHORT_NAME), shortLines.join('\n') + '\n', 'utf8');
  await writeFile(join(root, COL_LONG_NAME), 'coltoken long file name line\n', 'utf8');
  await writeFile(join(root, NAME_PATH_LONG_NAME), 'name path fixture line', 'utf8');
  await writeFile(join(root, NAME_LONG_QUERY_NAME), 'name long query fixture line', 'utf8');
  // 300 result-*.txt files + result/ + result-archive/ for name-scope windowing (304 name hits).
  const jobs = [];
  for (let i = 1; i <= 300; i += 1) jobs.push(writeFile(join(root, 'result-' + String(i).padStart(3, '0') + '.txt'), 'plain file ' + i + '\n', 'utf8'));
  jobs.push(writeFile(join(root, 'result', 'summary.txt'), 'summary only\n', 'utf8'));
  jobs.push(writeFile(join(root, 'result-archive', 'log.txt'), 'archive log only\n', 'utf8'));
  await Promise.all(jobs);
}

async function buildSmallRoot(root) {
  await mkdir(join(root, 'docs'), { recursive: true });
  await writeFile(join(root, 'docs', 'readme.md'), '# Small docs\n\nhello small world\n', 'utf8');
  await writeFile(join(root, 'notes.txt'), 'small note text\n', 'utf8');
}

async function buildOverRoot(root) {
  await mkdir(root, { recursive: true });
  const lines = ['overlimit first oversized line', 'padding '.repeat(40).trim(), 'overlimit second oversized line'];
  await writeFile(join(root, 'oversized.txt'), lines.join('\n') + '\n', 'utf8');
  await writeFile(join(root, 'small.txt'), 'overlimit small line\n', 'utf8');
}


// ---------- CDP interaction helpers (real mouse / keyboard / wheel / input) ----------
async function settle(page, waitMs = 70) {
  await page.evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, ' + waitMs + '))))');
}
async function pointOf(page, selector) {
  const point = await page.evaluate('(() => { const el = document.querySelector(' + j(selector) + '); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
  if (!point) throw new Error('missing element: ' + selector);
  return point;
}
async function clickAt(page, point) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
}
async function realClick(page, selector) { await clickAt(page, await pointOf(page, selector)); }
async function typeQuery(page, value) {
  await page.evaluate('(() => { const input = document.getElementById("gs-input"); if (!input) throw new Error("missing gs-input"); input.focus(); input.setSelectionRange(0, input.value.length); })()');
  await page.send('Input.insertText', { text: value });
}
async function pressKey(page, key, code, vk) {
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
}
async function wheelBody(page, deltaY) {
  const point = await page.evaluate('(() => { const r = document.querySelector(".gs-body").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: point.x, y: point.y, deltaX: 0, deltaY });
  await settle(page, 90);
}
async function setScrollTop(page, top) {
  await page.evaluate('(() => { const b = document.querySelector(".gs-body"); b.scrollTop = ' + top + '; })()');
  await settle(page, 90);
}
async function shot(page, name) {
  await page.evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))) : Promise.resolve()');
  await settle(page, 80);
  await page.screenshot(join(here, name));
  screenshots.push(name);
}
async function mustWait(page, expression, label, timeout = 8000) {
  const ok = await page.waitFor('Boolean(' + expression + ')', timeout);
  if (!ok) {
    const diag = await page.evaluate('(() => ({ url: location.href, state: document.querySelector(".gs-results")?.dataset.state || null, summary: document.querySelector(".gs-summary")?.textContent || null, text: document.querySelector(".gs-state-text")?.textContent || null, rows: document.querySelectorAll(".gs-list [role=option]").length, flow: window.__flow ? window.__flow.brief() : null }))()');
    throw new Error('wait timeout: ' + label + ' :: ' + JSON.stringify(diag));
  }
}
async function freshPage(page, server, path = '/') {
  await page.goto(server.url + path);
  await page.waitFor('document.documentElement.dataset.appReady === "1" && Boolean(document.getElementById("gs-trigger"))', 10000);
}
async function openSearch(page) {
  await realClick(page, '#gs-trigger');
  await mustWait(page, 'Boolean(document.querySelector("[data-gs-overlay]")) && document.activeElement?.id === "gs-input"', 'search overlay open with focus in input', 5000);
  await settle(page, 100);
}
async function installProbe(page) {
  await page.evaluate(probeSource);
  await mustWait(page, 'Boolean(window.__flow)', 'flow probe installed', 3000);
}
async function clickTab(page, scope) {
  await realClick(page, ".gs-tab[data-gs-scope='" + scope + "']");
  await mustWait(page, 'document.querySelector(".gs-tab.is-active")?.getAttribute("data-gs-scope") === ' + j(scope), 'active tab ' + scope, 4000);
  await settle(page, 100);
}
async function flowBrief(page) { return page.evaluate('window.__flow.brief()'); }
async function flowState(page) { return page.evaluate('window.__flow.state()'); }
async function heap(page) {
  try {
    const h = await page.send('Runtime.getHeapUsage');
    return { usedBytes: h.usedSize, totalBytes: h.totalSize, embedderBytes: h.embedderHeapUsedSize, backingBytes: h.backingStorageSize };
  } catch {
    return null;
  }
}
const mb = (bytes) => bytes === null || bytes === undefined ? null : Math.round((bytes / 1048576) * 100) / 100;

async function clearInput(page) {
  await page.evaluate('(() => { const i = document.getElementById("gs-input"); i.focus(); i.setSelectionRange(0, i.value.length); })()');
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
  await settle(page, 90);
}
async function pressEnter(page) {
  // Enter must carry text "\r": a rawKeyDown without text leaves Chrome's input pipeline in a state where
  // every following CDP mouseMoved takes ~5s (leads to timeouts). Real key presses send the character too.
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
}
async function clickSubmit(page) { await realClick(page, '.gs-submit'); }
async function clickSubmitText(page) { await realClick(page, '.gs-submit-text'); }
async function submitQuery(page, query) { await typeQuery(page, query); await pressEnter(page); }
const BUTTON_EXPR = '(() => { const field = document.querySelector(".gs-field"); const input = document.getElementById("gs-input"); const box = (el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100, left: Math.round(r.left * 100) / 100, right: Math.round(r.right * 100) / 100, top: Math.round(r.top * 100) / 100, bottom: Math.round(r.bottom * 100) / 100 }; }; const read = (sel) => { const b = document.querySelector(sel); if (!b) return null; const r = box(b); const cs = getComputedStyle(b); const icon = b.querySelector(".icon"); return { exists: true, tag: b.tagName, type: b.getAttribute("type"), cls: b.className, ariaLabel: b.getAttribute("aria-label"), title: b.getAttribute("title"), dataSearch: b.hasAttribute("data-gs-search"), dataSubmitText: b.hasAttribute("data-gs-submit-text"), text: b.textContent, w: r.w, h: r.h, left: r.left, right: r.right, top: r.top, bottom: r.bottom, icon: icon ? icon.getAttribute("data-icon") : null, iconW: icon ? box(icon).w : 0, iconH: icon ? box(icon).h : 0, cursor: cs.cursor, background: cs.backgroundColor, color: cs.color, borderTopWidth: cs.borderTopWidth, paddingLeft: cs.paddingLeft, paddingRight: cs.paddingRight, fontSize: cs.fontSize, fontWeight: cs.fontWeight, borderRadius: cs.borderRadius, childCount: b.children.length, childTags: Array.from(b.children).map((c) => c.tagName), inField: Boolean(field && field.contains(b)) }; }; const icon = read(".gs-submit"); const text = read(".gs-submit-text"); const ir = input ? box(input) : null; const fr = field ? box(field) : null; return { icon, text, input: ir, field: fr, beforeInput: Boolean(icon && ir && icon.right <= ir.left + 1), afterInput: Boolean(text && ir && text.left >= ir.right - 1), docScrollWidth: document.documentElement.scrollWidth, innerWidth, innerHeight }; })()';
async function buttonInfo(page) { return page.evaluate(BUTTON_EXPR); }
const NAME_ROW_EXPR = '(() => { const row = document.querySelector(".gs-list .gs-name-row"); if (!row) return null; const path = row.querySelector(".gs-file-path"); const mark = path ? path.querySelector("mark") : null; const pr = path ? path.getBoundingClientRect() : null; const mr = mark ? mark.getBoundingClientRect() : null; const rr = row.getBoundingClientRect(); const ps = path ? getComputedStyle(path) : null; const pathText = path ? path.textContent : null; const markText = mark ? mark.textContent : null; const markIndex = pathText !== null && markText !== null ? pathText.indexOf(markText) : -1; const beforeMark = pathText !== null && markIndex >= 0 ? pathText.slice(0, markIndex) : null; const afterMark = pathText !== null && markIndex >= 0 ? pathText.slice(markIndex + markText.length) : null; const list = document.querySelector(".gs-list"); const body = document.querySelector(".gs-body"); return { rowRect: { top: rr.top, bottom: rr.bottom, left: rr.left, right: rr.right, height: rr.height }, pathRect: pr ? { top: pr.top, bottom: pr.bottom, left: pr.left, right: pr.right, width: pr.width, height: pr.height } : null, markRect: mr ? { top: mr.top, bottom: mr.bottom, left: mr.left, right: mr.right, width: mr.width, height: mr.height } : null, pathText, markText, markIndex, beforeMark, afterMark, title: row.getAttribute("title"), ariaLabel: row.getAttribute("aria-label"), href: row.getAttribute("href"), dataGsPath: row.getAttribute("data-gs-path"), icon: row.querySelector(".gs-file-icon") ? row.querySelector(".gs-file-icon").getAttribute("data-icon") : null, rowClass: row.className, overflow: ps ? ps.overflow : null, whiteSpace: ps ? ps.whiteSpace : null, textOverflow: ps ? ps.textOverflow : null, pathScrollWidth: path ? path.scrollWidth : null, pathClientWidth: path ? path.clientWidth : null, rowScrollWidth: row.scrollWidth, rowClientWidth: row.clientWidth, listScrollWidth: list ? list.scrollWidth : null, listClientWidth: list ? list.clientWidth : null, bodyScrollWidth: body ? body.scrollWidth : null, bodyClientWidth: body ? body.clientWidth : null, docScrollWidth: document.documentElement.scrollWidth, innerWidth, innerHeight, markVisible: Boolean(pr && mr) && mr.left >= pr.left - 1 && mr.left < pr.right - 5 && mr.top >= rr.top - 1 && mr.bottom <= rr.bottom + 1, markFullyInsidePath: Boolean(pr && mr) && mr.left >= pr.left - 1 && mr.right <= pr.right + 1 }; })()';
async function nameRowDetails(page) { return page.evaluate(NAME_ROW_EXPR); }


// ---------- page snapshot ----------
const SNAP_EXPR = `(() => {
  const results = document.querySelector('.gs-results');
  const dialog = document.querySelector('.gs-dialog');
  const body = document.querySelector('.gs-body');
  const list = document.querySelector('.gs-list');
  const more = document.querySelector('.gs-more-wrap');
  const status = document.querySelector('.gs-summary');
  const foot = document.querySelector('.gs-foot');
  const input = document.getElementById('gs-input');
  const rows = Array.from(document.querySelectorAll('.gs-list [role="option"]'));
  const rowH = list ? Number.parseFloat(getComputedStyle(list).getPropertyValue('--gs-flat-row-h')) || 44 : 44;
  const br = body ? body.getBoundingClientRect() : null;
  const scrollTop = body ? body.scrollTop : -1;
  const clientHeight = body ? body.clientHeight : -1;
  const rowInfo = rows.map((r) => {
    const rect = r.getBoundingClientRect();
    const cls = r.className;
    const meta = r.querySelector('.gs-meta');
    const snippet = r.querySelector('.gs-snippet');
    const path = r.querySelector('.gs-file-path');
    return {
      id: r.id,
      index: Number(r.id.replace('gs-opt-', '')) - 1,
      topStyle: r.style.top,
      rectTop: br ? Math.round((rect.top - br.top + scrollTop) * 100) / 100 : 0,
      viewportTop: Math.round(rect.top * 100) / 100,
      h: Math.round(rect.height * 100) / 100,
      selected: r.getAttribute('aria-selected'),
      ariaLabel: r.getAttribute('aria-label'),
      title: r.getAttribute('title'),
      href: r.getAttribute('href'),
      className: cls,
      isFlat: cls.includes('gs-flat-row'),
      isName: cls.includes('gs-name-row'),
      isDir: cls.includes('gs-dir'),
      isFile: cls.includes('gs-file'),
      hasSnippet: Boolean(snippet),
      snippetText: snippet ? snippet.textContent : null,
      snippetMarks: snippet ? Array.from(snippet.querySelectorAll('mark')).map((m) => m.textContent) : [],
      hasMeta: Boolean(meta),
      fileName: r.querySelector('.gs-file-name') ? r.querySelector('.gs-file-name').textContent : null,
      lineNumber: r.querySelector('.gs-line-number') ? r.querySelector('.gs-line-number').textContent : null,
      hasPath: Boolean(path),
      pathText: path ? path.textContent : null,
      pathMarks: path ? Array.from(path.querySelectorAll('mark')).map((m) => m.textContent) : [],
      icon: r.querySelector('.gs-file-icon') ? r.querySelector('.gs-file-icon').getAttribute('data-icon') : null,
      dataGsPath: r.getAttribute('data-gs-path'),
      borderBottom: getComputedStyle(r).borderBottomWidth,
      bg: getComputedStyle(r).backgroundColor,
    };
  });
  const selectedRow = rows.find((r) => r.getAttribute('aria-selected') === 'true');
  const moreStatus = document.querySelector('[data-gs-more-status]');
  const retry = document.querySelector('[data-gs-more-retry]');
  const stateRetry = document.querySelector('[data-gs-retry]');
  const dialogText = dialog ? dialog.innerText : '';
  const searchButtonEl = document.querySelector('.gs-submit');
  const searchButton = searchButtonEl ? (() => { const r = searchButtonEl.getBoundingClientRect(); return { ariaLabel: searchButtonEl.getAttribute('aria-label'), title: searchButtonEl.getAttribute('title'), dataSearch: searchButtonEl.hasAttribute('data-gs-search'), w: Math.round(r.width), h: Math.round(r.height), icon: searchButtonEl.querySelector('.icon') ? searchButtonEl.querySelector('.icon').getAttribute('data-icon') : null }; })() : null;
  return {
    overlayOpen: Boolean(document.querySelector('[data-gs-overlay]')),
    state: results ? results.dataset.state : null,
    summary: status ? status.textContent : null,
    activeTab: document.querySelector('.gs-tab.is-active') ? document.querySelector('.gs-tab.is-active').textContent : null,
    activeTabScope: document.querySelector('.gs-tab.is-active') ? document.querySelector('.gs-tab.is-active').getAttribute('data-gs-scope') : null,
    inputValue: input ? input.value : null,
    inputMaxLength: input ? input.getAttribute('maxlength') : null,
    inputExpanded: input ? input.getAttribute('aria-expanded') : null,
    active: input ? input.getAttribute('aria-activedescendant') : null,
    hasActiveDescendant: input ? input.hasAttribute('aria-activedescendant') : null,
    activeDescendantCount: document.querySelectorAll('[aria-activedescendant]').length,
    focus: document.activeElement ? document.activeElement.id : '',
    rowH, scrollTop, clientHeight,
    scrollHeight: body ? body.scrollHeight : -1,
    listHeight: list ? list.style.height : null,
    listRectHeight: list ? Math.round(list.getBoundingClientRect().height) : -1,
    listClass: list ? list.className : null,
    rows: rowInfo,
    rowCount: rowInfo.length,
    selectedIdx: selectedRow ? Number(selectedRow.id.replace('gs-opt-', '')) - 1 : -1,
    selectedId: selectedRow ? selectedRow.id : null,
    selectedRowCount: document.querySelectorAll('.gs-list [role="option"][aria-selected="true"]').length,
    rowBgs: rowInfo.map((r) => r.bg),
    moreHidden: more ? more.hidden : null,
    moreStatusHidden: moreStatus ? moreStatus.hidden : null,
    moreStatusText: moreStatus ? moreStatus.textContent : '',
    moreErrorIcon: Boolean(document.querySelector('.gs-more-icon')),
    retryHidden: retry ? retry.hidden : null,
    retryText: retry ? retry.textContent : '',
    spinner: document.querySelectorAll('.gs-more-wrap .gs-spinner').length,
    moreVisibleButtons: Array.from(document.querySelectorAll('.gs-more-wrap button:not([hidden])')).map((b) => b.textContent.trim()),
    stateBlocks: document.querySelectorAll('.gs-state').length,
    loadingBlocks: document.querySelectorAll('.gs-state-loading').length,
    noResultsCopy: Boolean(document.querySelector('.gs-state-no-results')),
    failureBlock: Boolean(document.querySelector('.gs-state-error')),
    stateText: document.querySelector('.gs-state-text') ? document.querySelector('.gs-state-text').textContent : null,
    errorRetry: stateRetry ? stateRetry.textContent : null,
    errorRetryVisible: Boolean(stateRetry && stateRetry.getClientRects().length > 0),
    footHidden: foot ? foot.hidden : null,
    footText: foot ? foot.textContent : '',
    footDisplay: foot ? getComputedStyle(foot).display : null,
    bodyBusy: body ? body.getAttribute('aria-busy') : null,
    resultsBusy: results ? results.getAttribute('aria-busy') : null,
    bodyRect: br ? { top: br.top, bottom: br.bottom, height: br.height, width: br.width } : null,
    moreRect: more ? (() => { const r = more.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; })() : null,
    footRect: foot ? (() => { const r = foot.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; })() : null,
    bodyAfterMore: Boolean(body && more && (body.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING)),
    moreBeforeFoot: Boolean(more && foot && (more.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING)),
    moreInResults: Boolean(more && results && results.contains(more)),
    oldClasses: {
      groups: document.querySelectorAll('.gs-group').length,
      sections: document.querySelectorAll('.gs-section').length,
      lines: document.querySelectorAll('.gs-line').length,
      expand: document.querySelectorAll('[data-gs-expand]').length,
      cap: document.querySelectorAll('[data-gs-cap]').length,
    },
    stopButtons: Array.from(document.querySelectorAll('button')).filter((b) => b.getClientRects().length > 0 && /停止|取消搜索|继续/.test(b.textContent)).length,
    stopAttrs: document.querySelectorAll('[data-gs-stop]').length,
    paginationCopy: dialog ? /已显示|正在加载更多|加载更多失败|下一页|上一页|展开全部|收起|仅显示前/.test(dialog.innerText) : false,
    oldHintCopy: dialog ? /↑↓|Enter 打开|Enter 定位/.test(dialog.innerText) : false,
    dialogText,
    searchButton,
    dom: {
      listAll: list ? list.querySelectorAll('*').length : 0,
      listRows: rows.length,
      bodyAll: body ? body.querySelectorAll('*').length : 0,
      totalAll: document.querySelectorAll('*').length,
      resultsAll: results ? results.querySelectorAll('*').length : 0,
    },
  };
})()`;
const snap = (page) => page.evaluate(SNAP_EXPR);

// Expected windowed row indices: viewport ±6 only; rows are passive (there is no selected row).
function expectedWindow(total, scrollTop, clientHeight, rowH) {
  const start = Math.max(0, Math.floor(scrollTop / rowH) - 6);
  const end = Math.min(total, Math.ceil((scrollTop + clientHeight) / rowH) + 6);
  const indices = [];
  for (let index = start; index < end; index += 1) indices.push(index);
  return { start, end, indices };
}
function windowCheck(snapshot, total) {
  const expected = expectedWindow(total, snapshot.scrollTop, snapshot.clientHeight, snapshot.rowH);
  const actual = snapshot.rows.map((row) => row.index).sort((a, b) => a - b);
  return { expected, actual, ok: JSON.stringify(actual) === JSON.stringify(expected.indices) };
}
function countOf(summary) {
  const match = /(\d+)/.exec(summary || '');
  return match ? Number(match[1]) : -1;
}

// ---------- unprobed HTTP stream reader (Node fetch) ----------
async function rawStream(url) {
  const started = performance.now();
  const response = await fetch(url, { headers: { accept: 'application/x-ndjson' } });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const events = [];
  let firstHitMs = null;
  const pushLine = (line) => {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    events.push(event);
    if (event.type === 'hit' && firstHitMs === null) firstHitMs = Math.round((performance.now() - started) * 100) / 100;
  };
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      pushLine(line);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) pushLine(buffer);
  const wallMs = Math.round((performance.now() - started) * 100) / 100;
  return { status: response.status, contentType: response.headers.get('content-type') || '', cacheControl: response.headers.get('cache-control') || '', events, wallMs, firstHitMs };
}
function summarizeStream(stream) {
  const hits = stream.events.filter((e) => e.type === 'hit').map((e) => e.item);
  return {
    hits,
    done: stream.events.find((e) => e.type === 'done') || null,
    progress: stream.events.filter((e) => e.type === 'progress').length,
    lastType: stream.events.length ? stream.events[stream.events.length - 1].type : null,
    eventTypes: stream.events.slice(0, 8).map((e) => e.type).concat(stream.events.length > 8 ? ['…'] : []),
  };
}
const hitKeys = (hit) => Object.keys(hit || {}).sort().join(',');


async function binaryFreshnessCheck() {
  const binary = findBinary();
  const sources = [
    'src/server/search.rs', 'src/server/search/scan.rs', 'src/server/search/query.rs', 'src/server/search/snippet.rs', 'src/server/search/text.rs',
    'web/src/global-search/index.ts', 'web/src/global-search/view.ts', 'web/src/styles/search.css',
  ];
  const binaryStat = await stat(binary);
  const sourceStats = await Promise.all(sources.map(async (rel) => ({ rel, mtimeMs: (await stat(join(repoRoot, rel))).mtimeMs })));
  const newestSource = sourceStats.reduce((a, b) => (a.mtimeMs > b.mtimeMs ? a : b));
  const appJsResponse = await fetch(serverMain.url + '/_assets/app.js?__mirador=asset');
  const appJsRaw = await appJsResponse.text();
  // The served bundle double-escapes search copy (backslash-u XXXX / backslash-x XX); decode one or more
  // backslashes before u/x so copy assertions read the real text (theme labels use a single escape).
  const bs = String.fromCharCode(92);
  const appJs = appJsRaw
    .replace(new RegExp(bs + bs + '+u([0-9a-fA-F]{4})', 'g'), (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(new RegExp(bs + bs + '+x([0-9a-fA-F]{2})', 'g'), (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  const head = await fetch(serverMain.url + '/_search?__mirador=search&q=needle&scope=content', { method: 'HEAD' });
  data.build = {
    binary,
    binaryMtime: new Date(binaryStat.mtimeMs).toISOString(),
    newestSource: { path: newestSource.rel, mtime: new Date(newestSource.mtimeMs).toISOString() },
    appJs: {
      status: appJsResponse.status,
      hasLineCopy: appJs.includes('条匹配'),
      hasFlatRow: appJs.includes('gs-flat-row'),
      hasNameRow: appJs.includes('gs-name-row'),
      hasLocateFalseCopy: appJs.includes('文件过大，仅打开文件'),
      hasExplicitSubmitCopy: appJs.includes('按 Enter 或点击搜索，'),
      hasOldIconEmptyCopy: appJs.includes('按 Enter 或点击搜索图标'),
      hasFootCopy: appJs.includes('Enter 搜索 · Esc 关闭'),
      hasSearchButton: appJs.includes('gs-submit'),
      hasSubmitTextButton: appJs.includes('gs-submit-text') && appJs.includes('data-gs-submit-text'),
      hasOldSelectionCopy: appJs.includes('↑↓') || appJs.includes('Enter 打开') || appJs.includes('Enter 定位'),
      hasOldEmptyCopy: appJs.includes('输入关键词，搜索'),
      hasOldExpandCopy: appJs.includes('展开全部') || appJs.includes('仅显示前'),
      hasOldPagingCopy: appJs.includes('已显示') || appJs.includes('正在加载更多'),
    },
    head: { status: head.status, contentType: head.headers.get('content-type'), contentLength: head.headers.get('content-length') },
  };
  check('build: release binary is newer than the search sources and serves the visible-搜索 + per-tab page frontend (.gs-submit-text, new copy) + NDJSON endpoint',
    binaryStat.mtimeMs >= newestSource.mtimeMs
      && data.build.appJs.hasLineCopy && data.build.appJs.hasFlatRow && data.build.appJs.hasNameRow && data.build.appJs.hasLocateFalseCopy
      && data.build.appJs.hasExplicitSubmitCopy && data.build.appJs.hasFootCopy && data.build.appJs.hasSearchButton && data.build.appJs.hasSubmitTextButton && !data.build.appJs.hasOldIconEmptyCopy
      && !data.build.appJs.hasOldSelectionCopy && !data.build.appJs.hasOldEmptyCopy && !data.build.appJs.hasOldExpandCopy && !data.build.appJs.hasOldPagingCopy
      && head.status === 200 && (head.headers.get('content-type') || '').includes('application/x-ndjson'),
    data.build);
}


async function apiChecks(mainRoot, overRoot) {
  const bigStat = await stat(join(mainRoot, 'large', 'big-above-2m.txt'));
  const oversizedStat = await stat(join(overRoot, 'oversized.txt'));
  const smallStat = await stat(join(overRoot, 'small.txt'));

  const needle = await rawStream(serverMain.url + '/_search?__mirador=search&q=needle&scope=content');
  const n = summarizeStream(needle);
  const needleExpected = [];
  for (let i = 1; i <= 30; i += 1) {
    const name = 'a-' + String(i).padStart(2, '0') + '.txt';
    needleExpected.push({ path: name, line: 1, text: 'needle first line of ' + name, href: '/' + name + '#L1C1-6' });
    needleExpected.push({ path: name, line: 2, text: 'needle second line of ' + name, href: '/' + name + '#L2C1-6' });
  }
  check('API content needle: 60 line hits in walk+line order, full text, #L<n>C1-6 hrefs, locate=true, no file-group fields',
    needle.status === 200 && needle.contentType.includes('application/x-ndjson') && needle.cacheControl.includes('no-store') && needle.firstHitMs !== null && needle.firstHitMs <= needle.wallMs
      && n.hits.length === 60 && n.lastType === 'done' && n.done && n.done.stop === 'complete' && n.done.scannedFiles === MAIN_FILE_COUNT
      && n.hits.every((hit, i) => hit.kind === 'line' && hit.path === needleExpected[i].path && hit.line === needleExpected[i].line && hit.text === needleExpected[i].text
        && hit.href === needleExpected[i].href && hit.locate === true && hitKeys(hit) === 'href,kind,line,locate,path,text'),
    { status: needle.status, contentType: needle.contentType, cacheControl: needle.cacheControl, firstHitMs: needle.firstHitMs, wallMs: needle.wallMs, hits: n.hits.length, done: n.done, firstHit: n.hits[0], lastHit: n.hits[n.hits.length - 1], keys: hitKeys(n.hits[0]) });

  const nameStream = await rawStream(serverMain.url + '/_search?__mirador=search&q=result&scope=name');
  const nm = summarizeStream(nameStream);
  const nameOrder = nm.hits.map((hit) => hit.kind + ':' + hit.path);
  check('API name result: 304 ranked rows (folders first by tier/depth/path), unchanged name item shape, no line hits',
    nameStream.status === 200 && nm.hits.length === NAME_HITS && nm.lastType === 'done' && nm.done && nm.done.stop === 'complete' && nm.done.scannedFiles === MAIN_FILE_COUNT
      && JSON.stringify(nameOrder) === JSON.stringify(EXPECTED_NAME_ORDER)
      && nm.hits.every((hit) => hitKeys(hit) === 'href,kind,lineCount,lines,path,pathMatch' && hit.pathMatch === true && hit.lineCount === 0 && Array.isArray(hit.lines) && hit.lines.length === 0),
    { hits: nm.hits.length, orderHead: nameOrder.slice(0, 5), orderTail: nameOrder.slice(-3), done: nm.done, firstHit: nm.hits[0], keys: hitKeys(nm.hits[0]) });

  const bulk = await rawStream(serverMain.url + '/_search?__mirador=search&q=bulkmark&scope=content');
  const bm = summarizeStream(bulk);
  check('API limits (per-file lines): bulkmark streams all 3000 matching lines of one file (old 200-line cap removed)',
    bulk.status === 200 && bm.hits.length === BULK_HITS && bm.lastType === 'done' && bm.done && bm.done.scannedFiles === MAIN_FILE_COUNT
      && bm.hits.every((hit, i) => hit.kind === 'line' && hit.path === 'bulk-lines.txt' && hit.line === i + 1 && hit.locate === true
        && hit.href === '/bulk-lines.txt#L' + (i + 1) + 'C1-8' && hit.text === 'bulkmark row ' + String(i + 1).padStart(4, '0') + ' padding text for the flat list'),
    { firstHitMs: bulk.firstHitMs, wallMs: bulk.wallMs, hits: bm.hits.length, done: bm.done, firstHit: bm.hits[0], lastHit: bm.hits[bm.hits.length - 1] });

  const many = await rawStream(serverMain.url + '/_search?__mirador=search&q=manytoken&scope=content');
  const mn = summarizeStream(many);
  check('API limits (per-file lines): manytoken streams 260 lines (201..260 present; old 200-line cap removed)',
    many.status === 200 && mn.hits.length === MANY_HITS && mn.lastType === 'done' && mn.hits.every((hit, i) => hit.kind === 'line' && hit.path === 'many-lines.txt' && hit.line === i + 1 && hit.locate === true)
      && mn.hits[259].line === 260 && mn.hits[259].href === '/many-lines.txt#L260C1-9',
    { hits: mn.hits.length, lastHit: mn.hits[mn.hits.length - 1], done: mn.done });

  const big = await rawStream(serverMain.url + '/_search?__mirador=search&q=bigtoken&scope=content');
  const bg = summarizeStream(big);
  const longHit = bg.hits.find((hit) => hit.line === BIG_LONG_LINE_NO);
  check('API limits (big file + long line): >2MiB file is scanned, match after 2 MiB keeps the full 708-char line and #L' + BIG_LONG_LINE_NO + 'C301-308, locate=true',
    bigStat.size > 2 * 1024 * 1024 && big.status === 200 && bg.hits.length === 2 && bg.lastType === 'done' && bg.done && bg.done.scannedFiles === MAIN_FILE_COUNT
      && bg.hits[0].path === 'large/big-above-2m.txt' && bg.hits[0].line === 1 && bg.hits[0].href === '/large/big-above-2m.txt#L1C1-8'
      && longHit && longHit.kind === 'line' && longHit.locate === true && longHit.href === '/large/big-above-2m.txt#L' + BIG_LONG_LINE_NO + 'C301-308'
      && longHit.text.length === BIG_LONG_TEXT_LEN && longHit.text === 'p'.repeat(300) + 'bigtoken' + 'q'.repeat(400),
    { fileSize: bigStat.size, firstHitMs: big.firstHitMs, wallMs: big.wallMs, hits: bg.hits.length, done: bg.done, firstHit: bg.hits[0], longHit: longHit ? { line: longHit.line, textLength: longHit.text.length, href: longHit.href, locate: longHit.locate, head: longHit.text.slice(0, 8), tail: longHit.text.slice(-8) } : null });

  const long = await rawStream(serverMain.url + '/_search?__mirador=search&q=' + encodeURIComponent(LONG_QUERY) + '&scope=content');
  const lq = summarizeStream(long);
  check('API limits (query length): a 130-char query is accepted and matches long-query.txt line 1 with #L1C8-137 (old 100-char limit removed)',
    long.status === 200 && lq.hits.length === 1 && lq.lastType === 'done' && lq.hits[0].kind === 'line' && lq.hits[0].path === 'long-query.txt' && lq.hits[0].line === 1
      && lq.hits[0].text === LONG_QUERY_LINE && lq.hits[0].href === '/long-query.txt#L1C8-137' && lq.hits[0].locate === true,
    { queryLength: LONG_QUERY.length, status: long.status, hits: lq.hits.length, hit: lq.hits[0], done: lq.done });

  const over = await rawStream(serverOver.url + '/_search?__mirador=search&q=overlimit&scope=content');
  const ov = summarizeStream(over);
  check('API --max-preview=300: oversized.txt rows get locate=false and plain file href (no #L), small.txt keeps #L1C1-9 locate=true',
    oversizedStat.size > 300 && smallStat.size <= 300 && over.status === 200 && ov.hits.length === 3 && ov.lastType === 'done' && ov.done && ov.done.scannedFiles === 2
      && ov.hits[0].path === 'oversized.txt' && ov.hits[0].line === 1 && ov.hits[0].href === '/oversized.txt' && ov.hits[0].locate === false
      && ov.hits[1].path === 'oversized.txt' && ov.hits[1].line === 3 && ov.hits[1].href === '/oversized.txt' && ov.hits[1].locate === false
      && ov.hits[2].path === 'small.txt' && ov.hits[2].line === 1 && ov.hits[2].href === '/small.txt#L1C1-9' && ov.hits[2].locate === true,
    { oversizedSize: oversizedStat.size, smallSize: smallStat.size, hits: ov.hits, done: ov.done });

  const overZero = await rawStream(serverOverZero.url + '/_search?__mirador=search&q=overlimit&scope=content');
  const oz = summarizeStream(overZero);
  check('API --max-preview=0: no limit — oversized.txt rows keep locate=true and #L hrefs',
    overZero.status === 200 && oz.hits.length === 3 && oz.hits.every((hit) => hit.locate === true)
      && oz.hits[0].href === '/oversized.txt#L1C1-9' && oz.hits[1].href === '/oversized.txt#L3C1-9' && oz.hits[2].href === '/small.txt#L1C1-9',
    { hits: oz.hits });

  data.api = {
    contentNeedle: { status: needle.status, contentType: needle.contentType, cacheControl: needle.cacheControl, firstHitMs: needle.firstHitMs, wallMs: needle.wallMs, hits: n.hits.length, scannedFiles: n.done ? n.done.scannedFiles : null, tookMs: n.done ? n.done.tookMs : null, firstHit: n.hits[0], lastHit: n.hits[59] },
    nameResult: { firstHitMs: nameStream.firstHitMs, wallMs: nameStream.wallMs, hits: nm.hits.length, scannedFiles: nm.done ? nm.done.scannedFiles : null, tookMs: nm.done ? nm.done.tookMs : null, orderHead: nameOrder.slice(0, 5), orderTail: nameOrder.slice(-3) },
    bulkmark: { firstHitMs: bulk.firstHitMs, wallMs: bulk.wallMs, hits: bm.hits.length, scannedFiles: bm.done ? bm.done.scannedFiles : null, tookMs: bm.done ? bm.done.tookMs : null },
    manytoken: { hits: mn.hits.length, lastLine: mn.hits[259].line, href: mn.hits[259].href },
    bigFile: { fileSize: bigStat.size, firstHitMs: big.firstHitMs, wallMs: big.wallMs, hits: bg.hits.length, longLine: BIG_LONG_LINE_NO, longTextLength: BIG_LONG_TEXT_LEN, longHref: longHit ? longHit.href : null, locate: longHit ? longHit.locate : null },
    longQuery: { queryLength: LONG_QUERY.length, hits: lq.hits.length, href: lq.hits[0].href },
    maxPreview: { oversizedSize: oversizedStat.size, smallSize: smallStat.size, hits: ov.hits.map((hit) => ({ path: hit.path, line: hit.line, href: hit.href, locate: hit.locate })), zeroLimitHits: oz.hits.map((hit) => ({ path: hit.path, line: hit.line, href: hit.href, locate: hit.locate })) },
  };
}


// ---------- scenario 1 (review 3): empty state, visible 搜索 text button + left icon button, explicit submits ----------
async function emptyAndButtonsScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    const emptyName = await snap(page);
    const btn = await buttonInfo(page);
    await shot(page, '01-empty-name.png');
    await clickTab(page, 'content');
    await settle(page, 120);
    const emptyContent = await snap(page);
    const emptyFlow = await flowBrief(page);
    await shot(page, '02-empty-content.png');
    check('empty state: copy asks for Enter or clicking 搜索; foot hint hidden; both submit buttons present (left .gs-submit icon + right .gs-submit-text 搜索); empty tab switch starts nothing; no old copy',
      emptyName.state === 'empty' && emptyName.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。' && emptyName.activeTab === '名称' && emptyName.activeTabScope === 'name'
        && emptyName.footHidden === true && emptyName.footText === 'Enter 搜索 · Esc 关闭' && emptyName.rowCount === 0 && emptyName.summary === null && emptyName.moreHidden === null
        && emptyName.inputValue === '' && emptyName.overlayOpen === true && emptyName.focus === 'gs-input' && emptyName.inputExpanded === 'false'
        && emptyName.hasActiveDescendant === false && emptyName.oldHintCopy === false && emptyName.dialogText.includes('按 Enter 或点击搜索，') && !emptyName.dialogText.includes('按 Enter 或点击搜索图标') && !emptyName.dialogText.includes('↑↓')
        && Boolean(btn && btn.icon && btn.text && btn.icon.exists && btn.text.exists)
        && emptyContent.state === 'empty' && emptyContent.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件内容。' && emptyContent.activeTab === '内容' && emptyContent.activeTabScope === 'content'
        && emptyContent.footHidden === true && emptyContent.rowCount === 0 && emptyContent.summary === null && emptyContent.inputValue === '' && emptyContent.focus === 'gs-input'
        && emptyFlow.requests.length === 0 && emptyFlow.allSearchCalls === 0,
      { emptyName: { state: emptyName.state, text: emptyName.stateText, footHidden: emptyName.footHidden, footText: emptyName.footText, focus: emptyName.focus, requests: emptyFlow.requests.length }, emptyContent: { state: emptyContent.state, text: emptyContent.stateText, activeTab: emptyContent.activeTab }, buttons: { icon: Boolean(btn && btn.icon && btn.icon.exists), text: Boolean(btn && btn.text && btn.text.exists) } });

    const iconOk = btn && btn.icon && btn.icon.exists && btn.icon.tag === 'BUTTON' && btn.icon.type === 'button'
      && btn.icon.ariaLabel === '搜索' && btn.icon.title === '搜索' && btn.icon.dataSearch === true && btn.icon.inField === true && btn.beforeInput === true
      && btn.icon.icon === 'search' && Math.abs(btn.icon.iconW - 20) <= 0.5 && Math.abs(btn.icon.iconH - 20) <= 0.5 && Math.abs(btn.icon.w - 32) <= 0.5 && Math.abs(btn.icon.h - 40) <= 0.7
      && btn.icon.cursor === 'pointer' && btn.icon.childCount === 1;
    const textOk = btn && btn.text && btn.text.exists && btn.text.tag === 'BUTTON' && btn.text.type === 'button'
      && String(btn.text.cls).split(' ').includes('action') && String(btn.text.cls).split(' ').includes('primary') && String(btn.text.cls).includes('gs-submit-text')
      && btn.text.text === '搜索' && btn.text.dataSubmitText === true && btn.text.ariaLabel === null && btn.text.inField === true
      && Math.abs(btn.text.h - 40) <= 0.7 && btn.afterInput === true && btn.input && btn.text.left >= btn.input.right - 1
      && Math.abs(parseFloat(btn.text.paddingLeft) - 18) <= 0.5 && Math.abs(parseFloat(btn.text.paddingRight) - 18) <= 0.5
      && btn.text.cursor === 'pointer' && btn.text.childCount === 0;
    check('visible 搜索 button: .gs-submit-text is action primary, type=button, data-gs-submit-text, text 搜索, right of the input, 40px tall (padding 0 18), inside .gs-field; left .gs-submit icon button stays 32×40 with search icon/aria/title',
      iconOk && textOk && btn.input && btn.field && btn.field.left <= btn.icon.left && btn.text.right <= btn.field.right + 1 && btn.text.dataSearch === false,
      { icon: btn.icon, text: btn.text, input: btn.input, field: btn.field, afterInput: btn.afterInput, beforeInput: btn.beforeInput });

    // Empty draft: both visible submit controls and Enter must start nothing.
    await clickSubmit(page);
    await settle(page, 150);
    const iconEmpty = await snap(page);
    const iconEmptyFlow = await flowBrief(page);
    await clickSubmitText(page);
    await settle(page, 150);
    const textEmpty = await snap(page);
    const textEmptyFlow = await flowBrief(page);
    await pressEnter(page);
    await settle(page, 150);
    const enterEmptyFlow = await flowBrief(page);
    check('empty draft: clicking the left icon, clicking the visible 搜索 button and pressing Enter all start zero requests and keep focus in the input',
      iconEmptyFlow.requests.length === 0 && textEmptyFlow.requests.length === 0 && enterEmptyFlow.requests.length === 0
        && iconEmpty.state === 'empty' && textEmpty.state === 'empty' && iconEmpty.focus === 'gs-input' && textEmpty.focus === 'gs-input' && textEmpty.inputValue === '' && textEmpty.overlayOpen === true && textEmpty.hasActiveDescendant === false,
      { iconClick: { state: iconEmpty.state, focus: iconEmpty.focus, requests: iconEmptyFlow.requests.length }, textClick: { state: textEmpty.state, focus: textEmpty.focus, requests: textEmptyFlow.requests.length }, enter: { requests: enterEmptyFlow.requests.length } });

    // Typing alone sends nothing; the visible 搜索 button submits the trimmed draft.
    await typeQuery(page, 'needle');
    await settle(page, 140);
    const typedFlow = await flowBrief(page);
    await page.evaluate('window.__flow.set({ pauseAtHits: 2, cutAfterHits: null })');
    await clickSubmitText(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 1 && window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 2', 'text 搜索 submit paused at 2', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 2 条匹配"', 'text submit summary 2', 5000);
    await settle(page, 150);
    const textSub = await snap(page);
    const textSubFlow = await flowBrief(page);
    await shot(page, '03-search-button-submit.png');
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'text submit completes 60', 12000);
    await settle(page, 150);
    const textDone = await snap(page);
    const textDoneFlow = await flowBrief(page);
    check('clicking the visible 搜索 button submits the trimmed draft (needle/content paused at 2) with focus kept in the input; typing alone sent no request; empty click sent none',
      typedFlow.requests.length === 0
        && textSubFlow.requests.length === 1 && textSubFlow.requests[0].id === 1 && textSubFlow.requests[0].query === 'needle' && textSubFlow.requests[0].scope === 'content' && textSubFlow.requests[0].paused === true && textSubFlow.requests[0].deliveredHits === 2
        && textSub.summary === '已找到 2 条匹配' && textSub.rowCount === 2 && textSub.rows.every((row) => row.isFlat) && textSub.listHeight === '88px' && textSub.moreHidden === false && textSub.spinner === 1
        && textSub.activeTab === '内容' && textSub.focus === 'gs-input' && textSub.footHidden === false && textSub.footText === 'Enter 搜索 · Esc 关闭' && textSub.selectedId === null && textSub.active === null && textSub.hasActiveDescendant === false && textSub.selectedRowCount === 0
        && textDone.summary === '找到 60 条匹配' && textDone.rowCount === 19 && textDone.moreHidden === true && textDoneFlow.requests.length === 1 && textDoneFlow.requests[0].done === true,
      { typedRequests: typedFlow.requests.length, submit: { summary: textSub.summary, rows: textSub.rowCount, listHeight: textSub.listHeight, focus: textSub.focus, activeTab: textSub.activeTab, request: { id: textSubFlow.requests[0].id, query: textSubFlow.requests[0].query, scope: textSubFlow.requests[0].scope, deliveredHits: textSubFlow.requests[0].deliveredHits, paused: textSubFlow.requests[0].paused } }, done: { summary: textDone.summary, rows: textDone.rowCount, request: { done: textDoneFlow.requests[0].done, deliveredHits: textDoneFlow.requests[0].deliveredHits } } });

    // Clearing the input while 60 results are shown starts nothing and keeps them; the left icon still submits.
    await clearInput(page);
    await settle(page, 140);
    const clearedInDone = await snap(page);
    const clearedFlow = await flowBrief(page);
    await typeQuery(page, 'needle');
    await settle(page, 140);
    const retypedFlow = await flowBrief(page);
    await page.evaluate('window.__flow.set({ pauseAtHits: 2, cutAfterHits: null })');
    await clickSubmit(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.paused === true && window.__flow.brief().requests[1]?.deliveredHits === 2', 'icon 搜索 submit paused at 2', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 2 条匹配"', 'icon submit summary 2', 5000);
    await settle(page, 150);
    const iconSub = await snap(page);
    const iconSubFlow = await flowBrief(page);
    await shot(page, '51-search-icon-button.png');
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && window.__flow.brief().requests[1]?.done === true', 'icon submit completes 60', 12000);
    await settle(page, 140);
    const iconDone = await snap(page);
    const iconDoneFlow = await flowBrief(page);
    check('the left magnifier .gs-submit still submits (request 2, needle/content paused at 2); clearing the input while 60 results are shown starts no request and keeps the current 60 results',
      clearedInDone.inputValue === '' && clearedInDone.summary === '找到 60 条匹配' && clearedInDone.rowCount === 19 && clearedFlow.requests.length === 1 && clearedFlow.requests[0].done === true && clearedFlow.requests[0].aborted === false
        && retypedFlow.requests.length === 1
        && iconSubFlow.requests.length === 2 && iconSubFlow.requests[1].id === 2 && iconSubFlow.requests[1].query === 'needle' && iconSubFlow.requests[1].scope === 'content' && iconSubFlow.requests[1].paused === true && iconSubFlow.requests[1].deliveredHits === 2
        && iconSub.summary === '已找到 2 条匹配' && iconSub.rowCount === 2 && iconSub.focus === 'gs-input' && iconSub.activeTab === '内容' && iconSub.selectedId === null && iconSub.active === null
        && iconDone.summary === '找到 60 条匹配' && iconDone.rowCount === 19 && iconDoneFlow.requests[1].done === true && iconDoneFlow.requests[0].done === true,
      { cleared: { input: clearedInDone.inputValue, summary: clearedInDone.summary, rows: clearedInDone.rowCount, requests: clearedFlow.requests.length, done: clearedFlow.requests[0].done, aborted: clearedFlow.requests[0].aborted }, retypedRequests: retypedFlow.requests.length, submit: { summary: iconSub.summary, rows: iconSub.rowCount, focus: iconSub.focus, request: { id: iconSubFlow.requests[1].id, query: iconSubFlow.requests[1].query, scope: iconSubFlow.requests[1].scope, deliveredHits: iconSubFlow.requests[1].deliveredHits, paused: iconSubFlow.requests[1].paused } }, done: { summary: iconDone.summary, rows: iconDone.rowCount, done: iconDoneFlow.requests[1].done } });

    // Mobile 390: visible 搜索 button is 44px tall, left icon stays 40px.
    await page.setViewport(390, 844);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    const mBtn = await buttonInfo(page);
    const mEmpty = await snap(page);
    await shot(page, '52-mobile-search-buttons.png');
    check('mobile 390: the visible 搜索 button is 44px tall (padding 0 16), the left icon button stays 40px, both sit inside the field around the input, empty copy is the new one, no horizontal overflow',
      Boolean(mBtn && mBtn.icon && mBtn.text && mBtn.input && mBtn.field)
        && Math.abs(mBtn.text.h - 44) <= 0.5 && Math.abs(parseFloat(mBtn.text.paddingLeft) - 16) <= 0.5 && Math.abs(parseFloat(mBtn.text.paddingRight) - 16) <= 0.5
        && Math.abs(mBtn.icon.h - 40) <= 0.5 && Math.abs(mBtn.icon.w - 32) <= 0.5
        && mBtn.afterInput === true && mBtn.beforeInput === true && mBtn.text.inField === true && mBtn.icon.inField === true
        && mBtn.icon.left >= mBtn.field.left - 1 && mBtn.text.right <= mBtn.field.right + 1
        && mEmpty.state === 'empty' && mEmpty.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。' && mEmpty.focus === 'gs-input' && mEmpty.footHidden === true && mEmpty.overlayOpen === true
        && mBtn.docScrollWidth <= 391,
      { icon: mBtn.icon, text: mBtn.text, input: mBtn.input, field: mBtn.field, docScrollWidth: mBtn.docScrollWidth, innerWidth: mBtn.innerWidth, afterInput: mBtn.afterInput, beforeInput: mBtn.beforeInput, empty: { state: mEmpty.state, text: mEmpty.stateText, focus: mEmpty.focus, footHidden: mEmpty.footHidden, overlayOpen: mEmpty.overlayOpen, inputValue: mEmpty.inputValue } });

    data.emptyAndButtons = {
      empty: { name: { text: emptyName.stateText, footHidden: emptyName.footHidden, footText: emptyName.footText, focus: emptyName.focus }, content: { text: emptyContent.stateText, activeTab: emptyContent.activeTab, footHidden: emptyContent.footHidden }, requests: emptyFlow.requests.length },
      buttons: { icon: btn ? btn.icon : null, text: btn ? btn.text : null, input: btn ? btn.input : null, field: btn ? btn.field : null },
      emptyClicks: { icon: { state: iconEmpty.state, focus: iconEmpty.focus, requests: iconEmptyFlow.requests.length }, text: { state: textEmpty.state, focus: textEmpty.focus, requests: textEmptyFlow.requests.length }, enterRequests: enterEmptyFlow.requests.length },
      textSubmit: { summary: textSub.summary, rows: textSub.rowCount, listHeight: textSub.listHeight, focus: textSub.focus, activeTab: textSub.activeTab, request: { id: textSubFlow.requests[0].id, query: textSubFlow.requests[0].query, scope: textSubFlow.requests[0].scope, deliveredHits: textSubFlow.requests[0].deliveredHits, paused: textSubFlow.requests[0].paused }, done: { summary: textDone.summary, rows: textDone.rowCount, done: textDoneFlow.requests[0].done, deliveredHits: textDoneFlow.requests[0].deliveredHits } },
      iconSubmit: { cleared: { input: clearedInDone.inputValue, summary: clearedInDone.summary, rows: clearedInDone.rowCount, requests: clearedFlow.requests.length }, summary: iconSub.summary, rows: iconSub.rowCount, focus: iconSub.focus, request: { id: iconSubFlow.requests[1].id, query: iconSubFlow.requests[1].query, scope: iconSubFlow.requests[1].scope, deliveredHits: iconSubFlow.requests[1].deliveredHits, paused: iconSubFlow.requests[1].paused }, done: { summary: iconDone.summary, rows: iconDone.rowCount, done: iconDoneFlow.requests[1].done } },
      mobile: { icon: mBtn ? mBtn.icon : null, text: mBtn ? mBtn.text : null, docScrollWidth: mBtn ? mBtn.docScrollWidth : null, emptyText: mEmpty.stateText },
    };
  });
}

// ---------- scenario 2 (review 4): input/clear never abort; a streaming tab switch aborts and KEEPS the received partial rows as that tab page; switching back restores them ----------
async function streamingPartialTabScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    const noSel = (s) => s.selectedId === null && s.active === null && s.hasActiveDescendant === false && s.selectedRowCount === 0 && s.activeDescendantCount === 0 && s.rows.every((row) => row.selected === 'false');
    await page.evaluate('window.__flow.set({ pauseAtHits: 5, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 5', 'streaming paused at 5', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 5 条匹配" && document.querySelectorAll(".gs-list [role=option]").length === 5', 'streaming 5 rows', 6000);
    await settle(page, 140);
    const paused = await snap(page);
    const pausedFlow = await flowBrief(page);
    // Draft typing / clearing / re-typing while the stream is paused: no search, no abort, results stay.
    await typeQuery(page, 'result');
    await settle(page, 150);
    const drafted = await snap(page);
    const draftedFlow = await flowBrief(page);
    await clearInput(page);
    await settle(page, 120);
    const cleared = await snap(page);
    const clearedFlow = await flowBrief(page);
    await typeQuery(page, 'result');
    await settle(page, 150);
    const ready = await snap(page);
    const readyFlow = await flowBrief(page);
    const singlePaused = (flow) => flow.requests.length === 1 && flow.requests[0].paused === true && flow.requests[0].aborted === false && flow.requests[0].deliveredHits === 5 && flow.requests[0].done === false;
    check('typing, clearing and re-typing never search, abort the running stream or clear the current results',
      pausedFlow.requests.length === 1 && paused.summary === '已找到 5 条匹配' && paused.rowCount === 5 && paused.rows.every((row) => row.isFlat) && paused.listHeight === '220px' && paused.footText === 'Enter 搜索 · Esc 关闭'
        && drafted.inputValue === 'result' && singlePaused(draftedFlow) && drafted.summary === '已找到 5 条匹配' && drafted.rowCount === 5 && drafted.listHeight === '220px' && drafted.activeTab === '内容'
        && cleared.inputValue === '' && singlePaused(clearedFlow) && cleared.summary === '已找到 5 条匹配' && cleared.rowCount === 5 && cleared.listHeight === '220px'
        && ready.inputValue === 'result' && singlePaused(readyFlow) && readyFlow.allSearchCalls === 1 && ready.summary === '已找到 5 条匹配' && ready.rowCount === 5 && ready.listHeight === '220px' && ready.activeTab === '内容'
        && paused.selectedId === null && paused.active === null && paused.hasActiveDescendant === false && drafted.selectedId === null && drafted.active === null && drafted.hasActiveDescendant === false && ready.selectedId === null && ready.active === null && ready.hasActiveDescendant === false,
      { paused: { summary: paused.summary, rows: paused.rowCount, request: { paused: pausedFlow.requests[0].paused, aborted: pausedFlow.requests[0].aborted, deliveredHits: pausedFlow.requests[0].deliveredHits } }, drafted: { input: drafted.inputValue, summary: drafted.summary, rows: drafted.rowCount, requests: draftedFlow.requests.length, aborted: draftedFlow.requests[0].aborted, deliveredHits: draftedFlow.requests[0].deliveredHits }, cleared: { input: cleared.inputValue, summary: cleared.summary, rows: cleared.rowCount, requests: clearedFlow.requests.length, aborted: clearedFlow.requests[0].aborted }, ready: { input: ready.inputValue, summary: ready.summary, rows: ready.rowCount, requests: readyFlow.requests.length, allSearchCalls: readyFlow.allSearchCalls } });

    // Switch to 名称 while streaming: abort, KEEP the 5 received rows as the content tab page, target 名称 shows its empty state with the draft kept.
    await clickTab(page, 'name');
    await settle(page, 180);
    const afterSwitch = await snap(page);
    const switchFlow = await flowBrief(page);
    await shot(page, '42-streaming-tab-switch-aborts.png');
    check('switching tabs while a stream is running aborts it immediately and keeps the received partial rows as that tab page (target 名称 empty state with the draft kept, no request)',
      switchFlow.requests.length === 1 && switchFlow.requests[0].aborted === true && switchFlow.requests[0].deliveredAtAbort === 5 && switchFlow.requests[0].readerCancelled === true && switchFlow.requests[0].done === false && switchFlow.requests[0].paused === false
        && afterSwitch.overlayOpen === true && afterSwitch.activeTab === '名称' && afterSwitch.activeTabScope === 'name' && afterSwitch.inputValue === 'result' && afterSwitch.state === 'empty'
        && afterSwitch.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。' && afterSwitch.rowCount === 0 && afterSwitch.summary === null && afterSwitch.moreHidden === null && afterSwitch.footHidden === true
        && noSel(afterSwitch) && afterSwitch.focus === 'gs-input',
      { request: { aborted: switchFlow.requests[0].aborted, deliveredAtAbort: switchFlow.requests[0].deliveredAtAbort, readerCancelled: switchFlow.requests[0].readerCancelled, done: switchFlow.requests[0].done, paused: switchFlow.requests[0].paused }, ui: { activeTab: afterSwitch.activeTab, input: afterSwitch.inputValue, state: afterSwitch.state, text: afterSwitch.stateText, rows: afterSwitch.rowCount, summary: afterSwitch.summary, footHidden: afterSwitch.footHidden, focus: afterSwitch.focus }, requests: switchFlow.requests.length });

    // Switch back with a changed draft: the cached partial belongs to query needle, not to the draft result -> content empty state.
    await clickTab(page, 'content');
    await settle(page, 160);
    const mismatch = await snap(page);
    const mismatchFlow = await flowBrief(page);
    check('switching back with a changed draft shows the content empty state (the cached partial belongs to query needle, not the draft result); no request, no loading, no old rows',
      mismatch.overlayOpen === true && mismatch.activeTab === '内容' && mismatch.activeTabScope === 'content' && mismatch.inputValue === 'result' && mismatch.state === 'empty'
        && mismatch.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件内容。' && mismatch.rowCount === 0 && mismatch.summary === null && mismatch.moreHidden === null && mismatch.footHidden === true && mismatch.listHeight === null
        && noSel(mismatch) && mismatch.focus === 'gs-input'
        && mismatchFlow.requests.length === 1 && mismatchFlow.requests[0].aborted === true && mismatchFlow.requests[0].deliveredHits === 5 && mismatchFlow.requests[0].done === false && mismatchFlow.allSearchCalls === 1,
      { ui: { activeTab: mismatch.activeTab, input: mismatch.inputValue, state: mismatch.state, text: mismatch.stateText, rows: mismatch.rowCount, summary: mismatch.summary, footHidden: mismatch.footHidden, listHeight: mismatch.listHeight, focus: mismatch.focus }, request: { aborted: mismatchFlow.requests[0].aborted, deliveredHits: mismatchFlow.requests[0].deliveredHits, done: mismatchFlow.requests[0].done }, requests: mismatchFlow.requests.length });

    // Restore: type the cached query needle, switch away and back -> the content partial page is restored (no loading, no auto-resume, no new request).
    await typeQuery(page, 'needle');
    await settle(page, 140);
    await clickTab(page, 'name');
    await settle(page, 140);
    await clickTab(page, 'content');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 5 条匹配" && document.querySelectorAll(".gs-list [role=option]").length === 5', 'partial page restored on return', 6000);
    await settle(page, 180);
    const restoredPartial = await snap(page);
    const restoredPartialFlow = await flowBrief(page);
    await shot(page, '43-partial-restored-on-return.png');
    check('switching back to the tab whose cached query matches the draft restores its received partial rows: 已找到 5 条匹配, 5 rows, no loading row, no auto-resume, no selection, old request still aborted, no new request',
      restoredPartial.overlayOpen === true && restoredPartial.activeTab === '内容' && restoredPartial.activeTabScope === 'content' && restoredPartial.inputValue === 'needle' && restoredPartial.state === 'results' && restoredPartial.summary === '已找到 5 条匹配'
        && restoredPartial.rowCount === 5 && restoredPartial.rows.every((row) => row.isFlat) && restoredPartial.listHeight === '220px' && restoredPartial.moreHidden === true && restoredPartial.footHidden === false && restoredPartial.footText === 'Enter 搜索 · Esc 关闭'
        && noSel(restoredPartial) && restoredPartial.focus === 'gs-input'
        && restoredPartialFlow.requests.length === 1 && restoredPartialFlow.requests[0].aborted === true && restoredPartialFlow.requests[0].deliveredAtAbort === 5 && restoredPartialFlow.requests[0].done === false && restoredPartialFlow.allSearchCalls === 1,
      { ui: { activeTab: restoredPartial.activeTab, input: restoredPartial.inputValue, state: restoredPartial.state, summary: restoredPartial.summary, rows: restoredPartial.rowCount, listHeight: restoredPartial.listHeight, moreHidden: restoredPartial.moreHidden, footHidden: restoredPartial.footHidden, focus: restoredPartial.focus }, request: { aborted: restoredPartialFlow.requests[0].aborted, deliveredAtAbort: restoredPartialFlow.requests[0].deliveredAtAbort, done: restoredPartialFlow.requests[0].done }, requests: restoredPartialFlow.requests.length });

    // Enter on the restored partial starts a brand-new stream from zero.
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.paused === true && window.__flow.brief().requests[1]?.deliveredHits === 5', 'new search after partial paused at 5', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 5 条匹配" && document.querySelectorAll(".gs-list [role=option]").length === 5', 'new search after partial 5 rows', 6000);
    await settle(page, 150);
    const fresh = await snap(page);
    const freshFlow = await flowBrief(page);
    await shot(page, '44-partial-new-search-from-zero.png');
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && window.__flow.brief().requests[1]?.done === true', 'new search after partial completes 60', 12000);
    await settle(page, 150);
    const freshDone = await snap(page);
    const freshDoneFlow = await flowBrief(page);
    check('after restoring a partial page, explicit Enter starts a brand-new stream from zero (old request stays aborted; 5 → 60) and replaces the partial page instead of merging',
      freshFlow.requests.length === 2 && freshFlow.requests[0].aborted === true && freshFlow.requests[0].deliveredAtAbort === 5 && freshFlow.requests[0].done === false
        && freshFlow.requests[1].id === 2 && freshFlow.requests[1].query === 'needle' && freshFlow.requests[1].scope === 'content' && freshFlow.requests[1].paused === true && freshFlow.requests[1].deliveredHits === 5 && freshFlow.requests[1].aborted === false
        && fresh.overlayOpen === true && fresh.activeTab === '内容' && fresh.inputValue === 'needle' && fresh.state === 'results' && fresh.summary === '已找到 5 条匹配' && fresh.rowCount === 5 && fresh.rows.every((row) => row.isFlat) && fresh.listHeight === '220px'
        && noSel(fresh) && fresh.focus === 'gs-input'
        && freshDone.summary === '找到 60 条匹配' && freshDone.rowCount === 19 && freshDone.moreHidden === true && freshDoneFlow.requests[1].done === true && freshDoneFlow.requests[1].deliveredHits === 60 && freshDoneFlow.requests[0].aborted === true,
      { requests: freshFlow.requests.map((req) => ({ id: req.id, query: req.query, scope: req.scope, paused: req.paused, aborted: req.aborted, deliveredHits: req.deliveredHits, deliveredAtAbort: req.deliveredAtAbort, readerCancelled: req.readerCancelled, done: req.done })), fresh: { summary: fresh.summary, rows: fresh.rowCount, activeTab: fresh.activeTab, input: fresh.inputValue }, done: { summary: freshDone.summary, rows: freshDone.rowCount, done: freshDoneFlow.requests[1].done, deliveredHits: freshDoneFlow.requests[1].deliveredHits } });

    // A restored partial keeps its scroll position and window: stream 40 rows, scroll to 500, switch away and back.
    await page.evaluate('window.__flow.set({ pauseAtHits: 40, cutAfterHits: null })');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 3 && window.__flow.brief().requests[2]?.paused === true && window.__flow.brief().requests[2]?.deliveredHits === 40', 'streaming paused at 40', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 40 条匹配" && document.querySelectorAll(".gs-list [role=option]").length >= 15', 'streaming 40 rows', 6000);
    await settle(page, 140);
    await setScrollTop(page, 500);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-6]"))', 'row gs-opt-6 rendered at scroll 500', 4000);
    await settle(page, 140);
    const beforeSwitch40 = await snap(page);
    await clickTab(page, 'name');
    await settle(page, 160);
    const nameEmpty40 = await snap(page);
    const nameEmpty40Flow = await flowBrief(page);
    await clickTab(page, 'content');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 40 条匹配" && document.querySelectorAll(".gs-list [role=option]").length >= 20', 'partial 40 restored', 6000);
    await settle(page, 180);
    const restored40 = await snap(page);
    const restored40Window = windowCheck(restored40, 40);
    const restored40Flow = await flowBrief(page);
    await shot(page, '62-partial-restored-scroll.png');
    check('a restored partial page keeps its rows, scroll position and window: 已找到 40 条匹配 at scrollTop 500 (25 rows), no loading, no selection, old stream aborted at 40, no new request',
      beforeSwitch40.summary === '已找到 40 条匹配' && Math.abs(beforeSwitch40.scrollTop - 500) <= 1 && beforeSwitch40.rowCount >= 24
        && nameEmpty40.activeTab === '名称' && nameEmpty40.state === 'empty' && nameEmpty40.inputValue === 'needle' && nameEmpty40.rowCount === 0 && nameEmpty40Flow.requests.length === 3
        && restored40.activeTab === '内容' && restored40.inputValue === 'needle' && restored40.state === 'results' && restored40.summary === '已找到 40 条匹配'
        && Math.abs(restored40.scrollTop - 500) <= 1 && restored40Window.ok && restored40Window.expected.indices.length === 25 && restored40.rowCount === restored40Window.expected.indices.length
        && restored40.listHeight === (40 * 44) + 'px' && restored40.moreHidden === true && restored40.footHidden === false && restored40.footText === 'Enter 搜索 · Esc 关闭' && restored40.focus === 'gs-input' && noSel(restored40)
        && restored40.rows.some((row) => row.id === 'gs-opt-6') && !restored40.rows.some((row) => row.id === 'gs-opt-1')
        && restored40Flow.requests.length === 3 && restored40Flow.requests[2].aborted === true && restored40Flow.requests[2].deliveredAtAbort === 40 && restored40Flow.requests[2].done === false && restored40Flow.allSearchCalls === 3,
      { before: { summary: beforeSwitch40.summary, scrollTop: beforeSwitch40.scrollTop, rows: beforeSwitch40.rowCount }, nameEmpty: { activeTab: nameEmpty40.activeTab, state: nameEmpty40.state, input: nameEmpty40.inputValue, rows: nameEmpty40.rowCount }, restored: { summary: restored40.summary, scrollTop: restored40.scrollTop, window: restored40Window.expected, rows: restored40.rowCount, listHeight: restored40.listHeight, moreHidden: restored40.moreHidden, selectedId: restored40.selectedId, active: restored40.active, focus: restored40.focus }, request: { aborted: restored40Flow.requests[2].aborted, deliveredAtAbort: restored40Flow.requests[2].deliveredAtAbort, done: restored40Flow.requests[2].done }, requests: restored40Flow.requests.length });

    // Streaming name page: switch away -> abort + keep the 20 received items; switch back -> 已找到 20 个结果 (no loading, no request).
    await clickTab(page, 'name');
    await settle(page, 160);
    await page.evaluate('window.__flow.set({ pauseAtHits: 20, cutAfterHits: null })');
    await typeQuery(page, 'result');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 4 && window.__flow.brief().requests[3]?.paused === true && window.__flow.brief().requests[3]?.deliveredHits === 20', 'name streaming paused at 20', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 20 个结果" && document.querySelectorAll(".gs-list [role=option]").length >= 15', 'name streaming 20 rows', 6000);
    await settle(page, 140);
    const namePartial = await snap(page);
    const namePartialFlow = await flowBrief(page);
    await clickTab(page, 'content');
    await settle(page, 160);
    const contentMismatch = await snap(page);
    const contentMismatchFlow = await flowBrief(page);
    await clickTab(page, 'name');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 20 个结果" && document.querySelectorAll(".gs-list [role=option]").length >= 15', 'name partial restored', 6000);
    await settle(page, 180);
    const nameRestored20 = await snap(page);
    const nameRestored20Window = windowCheck(nameRestored20, 20);
    const nameRestored20Flow = await flowBrief(page);
    await shot(page, '63-name-partial-restored.png');
    check('a streaming name page is kept the same way: switching away aborts and caches the received 20 items, switching back restores 已找到 20 个结果 with no loading row, no selection, old stream aborted at 20 and no new request',
      namePartial.summary === '已找到 20 个结果' && namePartial.rowCount >= 15 && namePartial.rows.every((row) => row.isName) && namePartialFlow.requests.length === 4
        && contentMismatch.activeTab === '内容' && contentMismatch.state === 'empty' && contentMismatch.inputValue === 'result' && contentMismatch.rowCount === 0 && contentMismatchFlow.requests.length === 4
        && nameRestored20.activeTab === '名称' && nameRestored20.inputValue === 'result' && nameRestored20.state === 'results' && nameRestored20.summary === '已找到 20 个结果'
        && nameRestored20Window.ok && nameRestored20.rowCount === nameRestored20Window.expected.indices.length && nameRestored20.rows.every((row) => row.isName && row.h === 44)
        && nameRestored20.listHeight === (20 * 44) + 'px' && nameRestored20.moreHidden === true && nameRestored20.footHidden === false && nameRestored20.footText === 'Enter 搜索 · Esc 关闭' && nameRestored20.focus === 'gs-input' && noSel(nameRestored20)
        && nameRestored20Flow.requests.length === 4 && nameRestored20Flow.requests[3].aborted === true && nameRestored20Flow.requests[3].deliveredAtAbort === 20 && nameRestored20Flow.requests[3].done === false && nameRestored20Flow.allSearchCalls === 4,
      { namePartial: { summary: namePartial.summary, rows: namePartial.rowCount, request: { paused: namePartialFlow.requests[3].paused, deliveredHits: namePartialFlow.requests[3].deliveredHits } }, contentMismatch: { activeTab: contentMismatch.activeTab, state: contentMismatch.state, input: contentMismatch.inputValue, rows: contentMismatch.rowCount }, restored: { summary: nameRestored20.summary, rows: nameRestored20.rowCount, window: nameRestored20Window.expected, listHeight: nameRestored20.listHeight, moreHidden: nameRestored20.moreHidden, focus: nameRestored20.focus }, request: { aborted: nameRestored20Flow.requests[3].aborted, deliveredAtAbort: nameRestored20Flow.requests[3].deliveredAtAbort, done: nameRestored20Flow.requests[3].done }, requests: nameRestored20Flow.requests.length });

    // Enter on the restored name partial starts a brand-new request from zero.
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 5 && window.__flow.brief().requests[4]?.paused === true && window.__flow.brief().requests[4]?.deliveredHits === 20', 'name new search paused at 20', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 20 个结果"', 'name new search summary 20', 6000);
    await settle(page, 140);
    const nameFresh = await snap(page);
    const nameFreshFlow = await flowBrief(page);
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 304 个结果" && window.__flow.brief().requests[4]?.done === true', 'name new search done 304', 12000);
    await settle(page, 150);
    const nameFreshDone = await snap(page);
    const nameFreshDoneFlow = await flowBrief(page);
    check('Enter on a restored name partial also starts a brand-new request from zero (5th request paused at 20 → 304 results); the old partial request stays aborted',
      nameFreshFlow.requests.length === 5 && nameFreshFlow.requests[3].aborted === true && nameFreshFlow.requests[3].deliveredAtAbort === 20 && nameFreshFlow.requests[3].done === false
        && nameFreshFlow.requests[4].id === 5 && nameFreshFlow.requests[4].query === 'result' && nameFreshFlow.requests[4].scope === 'name' && nameFreshFlow.requests[4].paused === true && nameFreshFlow.requests[4].deliveredHits === 20 && nameFreshFlow.requests[4].aborted === false
        && nameFresh.state === 'results' && nameFresh.summary === '已找到 20 个结果' && nameFresh.activeTab === '名称' && nameFresh.rows.every((row) => row.isName)
        && nameFreshDone.summary === '找到 304 个结果' && nameFreshDone.rowCount === 19 && nameFreshDone.moreHidden === true && nameFreshDoneFlow.requests[4].done === true && nameFreshDoneFlow.requests[4].deliveredHits === 304,
      { requests: nameFreshFlow.requests.map((req) => ({ id: req.id, query: req.query, scope: req.scope, paused: req.paused, aborted: req.aborted, deliveredHits: req.deliveredHits, deliveredAtAbort: req.deliveredAtAbort, done: req.done })), fresh: { summary: nameFresh.summary, rows: nameFresh.rowCount, activeTab: nameFresh.activeTab, input: nameFresh.inputValue }, done: { summary: nameFreshDone.summary, rows: nameFreshDone.rowCount, done: nameFreshDoneFlow.requests[4].done, deliveredHits: nameFreshDoneFlow.requests[4].deliveredHits } });

    data.streamingPartialTab = {
      paused: { summary: paused.summary, rows: paused.rowCount, request: { query: pausedFlow.requests[0].query, scope: pausedFlow.requests[0].scope, paused: pausedFlow.requests[0].paused, aborted: pausedFlow.requests[0].aborted, deliveredHits: pausedFlow.requests[0].deliveredHits } },
      afterSwitch: { request: { aborted: switchFlow.requests[0].aborted, deliveredAtAbort: switchFlow.requests[0].deliveredAtAbort, readerCancelled: switchFlow.requests[0].readerCancelled, done: switchFlow.requests[0].done, paused: switchFlow.requests[0].paused }, ui: { activeTab: afterSwitch.activeTab, input: afterSwitch.inputValue, state: afterSwitch.state, text: afterSwitch.stateText, rows: afterSwitch.rowCount, summary: afterSwitch.summary, footHidden: afterSwitch.footHidden, focus: afterSwitch.focus }, requests: switchFlow.requests.length },
      mismatch: { ui: { activeTab: mismatch.activeTab, input: mismatch.inputValue, state: mismatch.state, text: mismatch.stateText, rows: mismatch.rowCount, summary: mismatch.summary }, requests: mismatchFlow.requests.length },
      restoredPartial: { ui: { activeTab: restoredPartial.activeTab, input: restoredPartial.inputValue, state: restoredPartial.state, summary: restoredPartial.summary, rows: restoredPartial.rowCount, listHeight: restoredPartial.listHeight, moreHidden: restoredPartial.moreHidden, footHidden: restoredPartial.footHidden, focus: restoredPartial.focus }, request: { aborted: restoredPartialFlow.requests[0].aborted, deliveredAtAbort: restoredPartialFlow.requests[0].deliveredAtAbort, done: restoredPartialFlow.requests[0].done }, requests: restoredPartialFlow.requests.length },
      newSearch: { requests: freshFlow.requests.map((req) => ({ id: req.id, query: req.query, scope: req.scope, paused: req.paused, aborted: req.aborted, deliveredHits: req.deliveredHits, deliveredAtAbort: req.deliveredAtAbort, done: req.done })), ui: { summary: fresh.summary, rows: fresh.rowCount, activeTab: fresh.activeTab, input: fresh.inputValue }, done: { summary: freshDone.summary, rows: freshDone.rowCount, done: freshDoneFlow.requests[1].done, deliveredHits: freshDoneFlow.requests[1].deliveredHits } },
      restoredScroll: { before: { summary: beforeSwitch40.summary, scrollTop: beforeSwitch40.scrollTop, rows: beforeSwitch40.rowCount }, restored: { summary: restored40.summary, scrollTop: restored40.scrollTop, window: restored40Window.expected, rows: restored40.rowCount, listHeight: restored40.listHeight }, request: { aborted: restored40Flow.requests[2].aborted, deliveredAtAbort: restored40Flow.requests[2].deliveredAtAbort, done: restored40Flow.requests[2].done } },
      namePartial: { summary: namePartial.summary, rows: namePartial.rowCount, restored: { summary: nameRestored20.summary, rows: nameRestored20.rowCount, window: nameRestored20Window.expected, listHeight: nameRestored20.listHeight }, request: { aborted: nameRestored20Flow.requests[3].aborted, deliveredAtAbort: nameRestored20Flow.requests[3].deliveredAtAbort, done: nameRestored20Flow.requests[3].done }, newSearch: { summary: nameFreshDone.summary, rows: nameFreshDone.rowCount, done: nameFreshDoneFlow.requests[4].done, deliveredHits: nameFreshDoneFlow.requests[4].deliveredHits } },
    };
  });
}

// ---------- scenario 3 (review 4): settled pages are cached per tab; after a name row jump (route change) both pages survive reopen ----------
async function perTabPagesScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'content needle completed 60', 12000);
    await settle(page, 140);
    await setScrollTop(page, 500);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-6]"))', 'content row gs-opt-6 rendered at scroll 500', 4000);
    await settle(page, 140);
    const contentBefore = await snap(page);
    const contentBeforeWindow = windowCheck(contentBefore, 60);
    const noSel = (s) => s.selectedId === null && s.active === null && s.hasActiveDescendant === false && s.selectedRowCount === 0 && s.activeDescendantCount === 0 && s.rows.every((row) => row.selected === 'false');
    // Switch to 名称: content page is cached; there is no 名称 cache for needle -> 名称 empty state, draft kept, no request.
    await clickTab(page, 'name');
    await settle(page, 160);
    const nameEmpty = await snap(page);
    const nameEmptyFlow = await flowBrief(page);
    await shot(page, '45-settled-switch-name-empty.png');
    check('switching away from a settled content page caches it and shows the target tab empty state (draft kept, no request, no old content rows)',
      nameEmpty.overlayOpen === true && nameEmpty.activeTab === '名称' && nameEmpty.activeTabScope === 'name' && nameEmpty.inputValue === 'needle' && nameEmpty.state === 'empty'
        && nameEmpty.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。' && nameEmpty.rowCount === 0 && nameEmpty.summary === null && nameEmpty.moreHidden === null && nameEmpty.footHidden === true
        && noSel(nameEmpty) && nameEmpty.focus === 'gs-input'
        && nameEmptyFlow.requests.length === 1 && nameEmptyFlow.requests[0].done === true && nameEmptyFlow.requests[0].aborted === false && nameEmptyFlow.allSearchCalls === 1,
      { ui: { activeTab: nameEmpty.activeTab, input: nameEmpty.inputValue, state: nameEmpty.state, text: nameEmpty.stateText, rows: nameEmpty.rowCount, summary: nameEmpty.summary, footHidden: nameEmpty.footHidden, focus: nameEmpty.focus }, request: { done: nameEmptyFlow.requests[0].done, aborted: nameEmptyFlow.requests[0].aborted }, requests: nameEmptyFlow.requests.length });

    // Switch back to 内容: the cached content page for the same query is restored (scrollTop 500, 25 rows, no request).
    await clickTab(page, 'content');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && document.querySelectorAll(".gs-flat-row").length >= 20', 'content restored from cache', 6000);
    await settle(page, 180);
    const contentRestored = await snap(page);
    const contentRestoredWindow = windowCheck(contentRestored, 60);
    const contentRestoredFlow = await flowBrief(page);
    await shot(page, '50-settled-content-restored.png');
    check('switching back to the same-query tab restores that tab own cached results without a request (content 60 rows at scrollTop 500, 25 rows, no loading, no selection)',
      contentRestored.overlayOpen === true && contentRestored.activeTab === '内容' && contentRestored.activeTabScope === 'content' && contentRestored.inputValue === 'needle' && contentRestored.state === 'results'
        && contentRestored.summary === '找到 60 条匹配' && contentRestored.rowCount === 25 && contentRestoredWindow.ok && contentRestoredWindow.expected.indices.length === 25 && Math.abs(contentRestored.scrollTop - 500) <= 1
        && contentRestored.rows.every((row) => row.isFlat) && contentRestored.listHeight === (60 * 44) + 'px' && contentRestored.moreHidden === true && contentRestored.footHidden === false && contentRestored.footText === 'Enter 搜索 · Esc 关闭' && contentRestored.focus === 'gs-input'
        && noSel(contentRestored) && contentRestored.rows.some((row) => row.id === 'gs-opt-6') && !contentRestored.rows.some((row) => row.id === 'gs-opt-1')
        && contentRestoredFlow.requests.length === 1 && contentRestoredFlow.allSearchCalls === 1 && contentRestoredFlow.requests[0].done === true && contentRestoredFlow.requests[0].aborted === false,
      { ui: { activeTab: contentRestored.activeTab, input: contentRestored.inputValue, state: contentRestored.state, summary: contentRestored.summary, scrollTop: contentRestored.scrollTop, window: contentRestoredWindow.expected, rows: contentRestored.rowCount, listHeight: contentRestored.listHeight, selectedId: contentRestored.selectedId, active: contentRestored.active, focus: contentRestored.focus }, requests: contentRestoredFlow.requests.length });

    // Per-tab separation with the same query 'big': content has 2 flat rows, 名称 has 1 file row.
    await typeQuery(page, 'big');
    await settle(page, 150);
    const typedBig = await snap(page);
    const typedBigFlow = await flowBrief(page);
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.done === true && document.querySelector(".gs-summary")?.textContent === "找到 2 条匹配"', 'content big done', 12000);
    await settle(page, 150);
    const contentBig = await snap(page);
    const contentBigFlow = await flowBrief(page);
    await clickTab(page, 'name');
    await settle(page, 160);
    const nameBigEmpty = await snap(page);
    const nameBigEmptyFlow = await flowBrief(page);
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 3 && window.__flow.brief().requests[2]?.done === true && document.querySelector(".gs-summary")?.textContent === "找到 1 个结果" && document.querySelectorAll(".gs-name-row").length === 1', 'name big done', 12000);
    await settle(page, 160);
    const nameBig = await snap(page);
    const nameBigFlow = await flowBrief(page);
    await shot(page, '53-name-big-result.png');
    await clickTab(page, 'content');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 2 条匹配" && document.querySelectorAll(".gs-flat-row").length === 2 && document.querySelectorAll(".gs-name-row").length === 0', 'content big restored', 6000);
    await settle(page, 160);
    const contentBigRestored = await snap(page);
    const contentBigRestoredFlow = await flowBrief(page);
    await shot(page, '54-content-big-restored.png');
    await clickTab(page, 'name');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 1 个结果" && document.querySelectorAll(".gs-name-row").length === 1 && document.querySelectorAll(".gs-flat-row").length === 0', 'name big restored', 6000);
    await settle(page, 160);
    const nameBigRestored = await snap(page);
    const nameBigRestoredFlow = await flowBrief(page);
    await shot(page, '55-name-big-restored.png');
    const bigRow = nameBig.rows[0];
    check('each tab keeps its own results for the same query: content big (2 flat rows) and 名称 big (1 big-above-2m.txt name row) restore separately with no new request',
      typedBig.inputValue === 'big' && typedBig.summary === '找到 60 条匹配' && typedBig.rowCount === 25 && typedBigFlow.requests.length === 1
        && contentBig.summary === '找到 2 条匹配' && contentBig.rowCount === 2 && contentBig.rows.every((row) => row.isFlat) && JSON.stringify(contentBig.rows.map((row) => row.ariaLabel)) === JSON.stringify(['打开 large/big-above-2m.txt 第 1 行', '打开 large/big-above-2m.txt 第 28002 行'])
        && JSON.stringify(contentBig.rows.map((row) => row.href)) === JSON.stringify(['/large/big-above-2m.txt#L1C1-3', '/large/big-above-2m.txt#L28002C301-303']) && contentBig.listHeight === '88px' && contentBig.activeTab === '内容' && noSel(contentBig)
        && contentBigFlow.requests.length === 2 && contentBigFlow.requests[1].id === 2 && contentBigFlow.requests[1].query === 'big' && contentBigFlow.requests[1].scope === 'content' && contentBigFlow.requests[1].done === true && contentBigFlow.requests[1].deliveredHits === 2
        && nameBigEmpty.activeTab === '名称' && nameBigEmpty.state === 'empty' && nameBigEmpty.inputValue === 'big' && nameBigEmpty.rowCount === 0 && nameBigEmptyFlow.requests.length === 2
        && nameBig.summary === '找到 1 个结果' && nameBig.rowCount === 1 && bigRow && bigRow.isName && !bigRow.isFlat && bigRow.dataGsPath === 'large/big-above-2m.txt' && bigRow.pathText === 'large/big-above-2m.txt' && bigRow.title === 'large/big-above-2m.txt'
        && bigRow.ariaLabel === '打开 large/big-above-2m.txt 所在目录' && bigRow.href === '/large/' && bigRow.icon === 'draft' && nameBig.listHeight === '44px' && nameBig.activeTab === '名称' && noSel(nameBig)
        && nameBigFlow.requests.length === 3 && nameBigFlow.requests[2].id === 3 && nameBigFlow.requests[2].query === 'big' && nameBigFlow.requests[2].scope === 'name' && nameBigFlow.requests[2].done === true && nameBigFlow.requests[2].deliveredHits === 1
        && contentBigRestored.activeTab === '内容' && contentBigRestored.state === 'results' && contentBigRestored.summary === '找到 2 条匹配' && contentBigRestored.rowCount === 2 && contentBigRestored.rows.every((row) => row.isFlat) && !contentBigRestored.rows.some((row) => row.isName)
        && contentBigRestored.inputValue === 'big' && contentBigRestoredFlow.requests.length === 3 && noSel(contentBigRestored)
        && nameBigRestored.activeTab === '名称' && nameBigRestored.state === 'results' && nameBigRestored.summary === '找到 1 个结果' && nameBigRestored.rowCount === 1 && nameBigRestored.rows.every((row) => row.isName) && !nameBigRestored.rows.some((row) => row.isFlat)
        && nameBigRestored.inputValue === 'big' && nameBigRestoredFlow.requests.length === 3 && nameBigRestoredFlow.allSearchCalls === 3 && noSel(nameBigRestored) && nameBigRestored.focus === 'gs-input',
      { typedBig: { input: typedBig.inputValue, summary: typedBig.summary, rows: typedBig.rowCount, requests: typedBigFlow.requests.length }, contentBig: { summary: contentBig.summary, rows: contentBig.rows.map((row) => ({ label: row.ariaLabel, href: row.href, flat: row.isFlat })), listHeight: contentBig.listHeight }, nameBigEmpty: { activeTab: nameBigEmpty.activeTab, state: nameBigEmpty.state, input: nameBigEmpty.inputValue, rows: nameBigEmpty.rowCount }, nameBig: { summary: nameBig.summary, rows: nameBig.rows.map((row) => ({ label: row.ariaLabel, path: row.pathText, title: row.title, href: row.href, name: row.isName })), listHeight: nameBig.listHeight }, contentBigRestored: { activeTab: contentBigRestored.activeTab, state: contentBigRestored.state, summary: contentBigRestored.summary, rows: contentBigRestored.rowCount, flatRows: contentBigRestored.rows.filter((row) => row.isFlat).length, nameRows: contentBigRestored.rows.filter((row) => row.isName).length, requests: contentBigRestoredFlow.requests.length }, nameBigRestored: { activeTab: nameBigRestored.activeTab, state: nameBigRestored.state, summary: nameBigRestored.summary, rows: nameBigRestored.rowCount, flatRows: nameBigRestored.rows.filter((row) => row.isFlat).length, nameRows: nameBigRestored.rows.filter((row) => row.isName).length, requests: nameBigRestoredFlow.requests.length }, requests: nameBigRestoredFlow.requests.map((req) => ({ id: req.id, query: req.query, scope: req.scope, paused: req.paused, aborted: req.aborted, deliveredHits: req.deliveredHits, done: req.done })) });

    // Click the name row: parent locate navigates (client route) to /large/ and closes the overlay. Both pages are kept for the next open.
    await realClick(page, '.gs-name-row[data-gs-path="large/big-above-2m.txt"]');
    await mustWait(page, 'location.pathname === "/large/" && document.documentElement.dataset.appReady === "1"', 'name row click navigated to /large/', 10000);
    await mustWait(page, 'Boolean(document.querySelector(".dir-row.is-return"))', 'name parent row located after jump', 6000);
    await sleep(250);
    const afterJump = await page.evaluate('(() => { const row = document.querySelector(".dir-row.is-return"); return { pathname: location.pathname, overlayClosed: !document.querySelector("[data-gs-overlay]"), returnRow: Boolean(row), returnName: row ? (row.dataset.name || row.dataset.file || null) : null }; })()');
    await openSearch(page);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 1 个结果"', 'reopened name page after jump', 5000);
    await settle(page, 180);
    const afterJumpReopen = await snap(page);
    const afterJumpReopenFlow = await flowBrief(page);
    await shot(page, '64-two-pages-after-jump-name.png');
    check('clicking a name result (route change to /large/) closes the overlay and saves both pages; reopening restores the active 名称 page (找到 1 个结果, big-above-2m.txt, input big, no request, no selection)',
      afterJump.pathname === '/large/' && afterJump.overlayClosed === true && afterJump.returnRow === true && afterJump.returnName === 'big-above-2m.txt'
        && afterJumpReopen.overlayOpen === true && afterJumpReopen.activeTab === '名称' && afterJumpReopen.activeTabScope === 'name' && afterJumpReopen.inputValue === 'big' && afterJumpReopen.state === 'results' && afterJumpReopen.summary === '找到 1 个结果'
        && afterJumpReopen.rowCount === 1 && afterJumpReopen.rows.every((row) => row.isName) && afterJumpReopen.rows[0].dataGsPath === 'large/big-above-2m.txt' && afterJumpReopen.listHeight === '44px'
        && afterJumpReopen.moreHidden === true && afterJumpReopen.footHidden === false && afterJumpReopen.footText === 'Enter 搜索 · Esc 关闭' && afterJumpReopen.focus === 'gs-input' && noSel(afterJumpReopen)
        && afterJumpReopenFlow.requests.length === 3 && afterJumpReopenFlow.allSearchCalls === 3 && afterJumpReopenFlow.requests[2].done === true && afterJumpReopenFlow.requests[2].aborted === false,
      { jump: afterJump, reopened: { activeTab: afterJumpReopen.activeTab, input: afterJumpReopen.inputValue, state: afterJumpReopen.state, summary: afterJumpReopen.summary, rows: afterJumpReopen.rowCount, path: afterJumpReopen.rows[0] ? afterJumpReopen.rows[0].dataGsPath : null, listHeight: afterJumpReopen.listHeight, selectedId: afterJumpReopen.selectedId, active: afterJumpReopen.active, focus: afterJumpReopen.focus }, requests: afterJumpReopenFlow.requests.length, allSearchCalls: afterJumpReopenFlow.allSearchCalls });

    // Switch to 内容 after the jump: its own cached big page (2 flat rows) is restored, no request, no mixing. Switch back: the 名称 page again.
    await clickTab(page, 'content');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 2 条匹配" && document.querySelectorAll(".gs-flat-row").length === 2 && document.querySelectorAll(".gs-name-row").length === 0', 'content page restored after jump', 6000);
    await settle(page, 180);
    const contentAfterJump = await snap(page);
    const contentAfterJumpWindow = windowCheck(contentAfterJump, 2);
    const contentAfterJumpFlow = await flowBrief(page);
    await shot(page, '65-two-pages-after-jump-content.png');
    await clickTab(page, 'name');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 1 个结果" && document.querySelectorAll(".gs-name-row").length === 1 && document.querySelectorAll(".gs-flat-row").length === 0', 'name page restored again after jump', 6000);
    await settle(page, 160);
    const nameAgain = await snap(page);
    const nameAgainFlow = await flowBrief(page);
    check('after the jump the other tab is still its own cached data: switching to 内容 restores the 2 flat big rows (找到 2 条匹配, scrollTop 0, no loading, no selection, no name rows) and switching back restores the 名称 row — no new requests, no mixing',
      contentAfterJump.overlayOpen === true && contentAfterJump.activeTab === '内容' && contentAfterJump.activeTabScope === 'content' && contentAfterJump.inputValue === 'big' && contentAfterJump.state === 'results' && contentAfterJump.summary === '找到 2 条匹配'
        && contentAfterJump.rowCount === 2 && contentAfterJump.rows.every((row) => row.isFlat) && !contentAfterJump.rows.some((row) => row.isName)
        && JSON.stringify(contentAfterJump.rows.map((row) => row.href)) === JSON.stringify(['/large/big-above-2m.txt#L1C1-3', '/large/big-above-2m.txt#L28002C301-303'])
        && contentAfterJump.scrollTop === 0 && contentAfterJumpWindow.ok && contentAfterJump.listHeight === '88px' && contentAfterJump.moreHidden === true && contentAfterJump.footHidden === false && noSel(contentAfterJump) && contentAfterJump.focus === 'gs-input'
        && contentAfterJumpFlow.requests.length === 3 && contentAfterJumpFlow.allSearchCalls === 3
        && nameAgain.overlayOpen === true && nameAgain.activeTab === '名称' && nameAgain.inputValue === 'big' && nameAgain.state === 'results' && nameAgain.summary === '找到 1 个结果' && nameAgain.rowCount === 1 && nameAgain.rows.every((row) => row.isName)
        && nameAgain.listHeight === '44px' && nameAgain.moreHidden === true && noSel(nameAgain)
        && nameAgainFlow.requests.length === 3 && nameAgainFlow.allSearchCalls === 3,
      { contentAfterJump: { activeTab: contentAfterJump.activeTab, input: contentAfterJump.inputValue, state: contentAfterJump.state, summary: contentAfterJump.summary, rows: contentAfterJump.rows.map((row) => ({ href: row.href, flat: row.isFlat })), scrollTop: contentAfterJump.scrollTop, window: contentAfterJumpWindow.expected, listHeight: contentAfterJump.listHeight, selectedId: contentAfterJump.selectedId, active: contentAfterJump.active, focus: contentAfterJump.focus }, nameAgain: { activeTab: nameAgain.activeTab, summary: nameAgain.summary, rows: nameAgain.rowCount, listHeight: nameAgain.listHeight, selectedId: nameAgain.selectedId, active: nameAgain.active }, requests: nameAgainFlow.requests.length, allSearchCalls: nameAgainFlow.allSearchCalls });

    data.perTabPages = {
      settledSwitch: { contentBefore: { summary: contentBefore.summary, scrollTop: contentBefore.scrollTop, window: contentBeforeWindow.expected, rows: contentBefore.rowCount }, nameEmpty: { activeTab: nameEmpty.activeTab, state: nameEmpty.state, text: nameEmpty.stateText, input: nameEmpty.inputValue, rows: nameEmpty.rowCount, requests: nameEmptyFlow.requests.length }, contentRestored: { activeTab: contentRestored.activeTab, state: contentRestored.state, summary: contentRestored.summary, scrollTop: contentRestored.scrollTop, window: contentRestoredWindow.expected, rows: contentRestored.rowCount, listHeight: contentRestored.listHeight, selectedId: contentRestored.selectedId, active: contentRestored.active, requests: contentRestoredFlow.requests.length } },
      separation: { typedBig: { input: typedBig.inputValue, summary: typedBig.summary, rows: typedBig.rowCount, requests: typedBigFlow.requests.length }, contentBig: { summary: contentBig.summary, rows: contentBig.rows.map((row) => ({ label: row.ariaLabel, href: row.href, flat: row.isFlat })), listHeight: contentBig.listHeight }, nameBigEmpty: { activeTab: nameBigEmpty.activeTab, state: nameBigEmpty.state, input: nameBigEmpty.inputValue, rows: nameBigEmpty.rowCount }, nameBig: { summary: nameBig.summary, rows: nameBig.rows.map((row) => ({ label: row.ariaLabel, path: row.pathText, title: row.title, href: row.href, name: row.isName })), listHeight: nameBig.listHeight }, contentBigRestored: { activeTab: contentBigRestored.activeTab, state: contentBigRestored.state, summary: contentBigRestored.summary, rows: contentBigRestored.rowCount, flatRows: contentBigRestored.rows.filter((row) => row.isFlat).length, nameRows: contentBigRestored.rows.filter((row) => row.isName).length }, nameBigRestored: { activeTab: nameBigRestored.activeTab, state: nameBigRestored.state, summary: nameBigRestored.summary, rows: nameBigRestored.rowCount, flatRows: nameBigRestored.rows.filter((row) => row.isFlat).length, nameRows: nameBigRestored.rows.filter((row) => row.isName).length }, requests: nameBigRestoredFlow.requests.map((req) => ({ id: req.id, query: req.query, scope: req.scope, paused: req.paused, aborted: req.aborted, deliveredHits: req.deliveredHits, done: req.done })) },
      afterJump: { jump: afterJump, reopenedName: { activeTab: afterJumpReopen.activeTab, input: afterJumpReopen.inputValue, state: afterJumpReopen.state, summary: afterJumpReopen.summary, rows: afterJumpReopen.rowCount, path: afterJumpReopen.rows[0] ? afterJumpReopen.rows[0].dataGsPath : null, listHeight: afterJumpReopen.listHeight, requests: afterJumpReopenFlow.requests.length, allSearchCalls: afterJumpReopenFlow.allSearchCalls }, contentRestored: { activeTab: contentAfterJump.activeTab, input: contentAfterJump.inputValue, state: contentAfterJump.state, summary: contentAfterJump.summary, rows: contentAfterJump.rowCount, hrefs: contentAfterJump.rows.map((row) => row.href), scrollTop: contentAfterJump.scrollTop, window: contentAfterJumpWindow.expected, listHeight: contentAfterJump.listHeight, requests: contentAfterJumpFlow.requests.length }, nameAgain: { activeTab: nameAgain.activeTab, summary: nameAgain.summary, rows: nameAgain.rowCount, requests: nameAgainFlow.requests.length, allSearchCalls: nameAgainFlow.allSearchCalls } },
    };
  });
}

// ---------- scenario 4 (review 4): draft mismatch; new search replaces only the current page; both pages survive close; empty-query retry clears only the current page; empty-tab close falls back to the other page; no pages = default 名称 empty ----------
async function tabPagesCloseScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'content needle completed 60 (pages/close scenario)', 12000);
    await settle(page, 140);
    await setScrollTop(page, 500);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-6]"))', 'row gs-opt-6 rendered', 4000);
    await settle(page, 140);
    const noSel = (s) => s.selectedId === null && s.active === null && s.hasActiveDescendant === false && s.selectedRowCount === 0 && s.activeDescendantCount === 0 && s.rows.every((row) => row.selected === 'false');
    // Type a new draft: current results stay, no request, no abort.
    await typeQuery(page, 'result');
    await settle(page, 150);
    const drafted = await snap(page);
    const draftedFlow = await flowBrief(page);
    // Switch to 名称: the settled content page is cached under its real query needle; 名称 has no cache -> empty with the draft kept.
    await clickTab(page, 'name');
    await settle(page, 160);
    const nameDraft = await snap(page);
    const nameDraftFlow = await flowBrief(page);
    // Switch back to 内容: cached query needle != draft result -> content empty state with the draft kept, no old rows; the cached page stays.
    await clickTab(page, 'content');
    await settle(page, 160);
    const mismatch = await snap(page);
    const mismatchFlow = await flowBrief(page);
    await shot(page, '56-query-mismatch-empty.png');
    check('typing a new draft keeps the current results and never searches or aborts; switching tabs with a changed draft does not match the cached page — the target tab shows its empty state with the draft kept',
      drafted.inputValue === 'result' && drafted.summary === '找到 60 条匹配' && drafted.rowCount === 25 && Math.abs(drafted.scrollTop - 500) <= 1 && drafted.rows.every((row) => row.isFlat) && noSel(drafted)
        && draftedFlow.requests.length === 1 && draftedFlow.requests[0].done === true && draftedFlow.requests[0].aborted === false
        && nameDraft.activeTab === '名称' && nameDraft.state === 'empty' && nameDraft.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。' && nameDraft.inputValue === 'result' && nameDraft.rowCount === 0 && nameDraft.summary === null && nameDraft.footHidden === true && nameDraftFlow.requests.length === 1
        && mismatch.activeTab === '内容' && mismatch.state === 'empty' && mismatch.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件内容。' && mismatch.inputValue === 'result' && mismatch.rowCount === 0 && mismatch.summary === null && mismatch.moreHidden === null && mismatch.footHidden === true
        && noSel(mismatch) && mismatch.focus === 'gs-input' && mismatchFlow.requests.length === 1 && mismatchFlow.requests[0].done === true && mismatchFlow.requests[0].aborted === false && mismatchFlow.allSearchCalls === 1,
      { drafted: { input: drafted.inputValue, summary: drafted.summary, rows: drafted.rowCount, scrollTop: drafted.scrollTop, requests: draftedFlow.requests.length, done: draftedFlow.requests[0].done }, nameDraft: { activeTab: nameDraft.activeTab, state: nameDraft.state, text: nameDraft.stateText, input: nameDraft.inputValue, rows: nameDraft.rowCount, requests: nameDraftFlow.requests.length }, mismatch: { activeTab: mismatch.activeTab, state: mismatch.state, text: mismatch.stateText, input: mismatch.inputValue, rows: mismatch.rowCount, summary: mismatch.summary, requests: mismatchFlow.requests.length } });

    // Enter on content with draft 'result': new search replaces ONLY this page (0 hits -> content no-results); 名称 has no page yet.
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.done === true && document.querySelector(".gs-results")?.dataset.state === "no-results" && document.querySelector(".gs-state-text")?.textContent === "没有找到匹配的内容。"', 'content result no-results', 10000);
    await settle(page, 150);
    const contentNo = await snap(page);
    const contentNoFlow = await flowBrief(page);
    await shot(page, '57-content-result-no-results.png');
    // 名称 result: 304 results (new request); then switching back restores each tab's own page.
    await clickTab(page, 'name');
    await settle(page, 160);
    const nameBefore = await snap(page);
    const nameBeforeFlow = await flowBrief(page);
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 3 && window.__flow.brief().requests[2]?.done === true && document.querySelector(".gs-summary")?.textContent === "找到 304 个结果" && document.querySelectorAll(".gs-name-row").length === 19', 'name result 304', 12000);
    await settle(page, 160);
    const nameResult = await snap(page);
    const nameResultFlow = await flowBrief(page);
    await shot(page, '58-name-304-restored.png');
    await clickTab(page, 'content');
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "no-results" && document.querySelector(".gs-state-text")?.textContent === "没有找到匹配的内容。" && document.querySelector(".gs-tab.is-active")?.textContent === "内容"', 'content no-results restored', 6000);
    await settle(page, 160);
    const contentRestored = await snap(page);
    const contentRestoredFlow = await flowBrief(page);
    await clickTab(page, 'name');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 304 个结果" && document.querySelector(".gs-tab.is-active")?.textContent === "名称" && document.querySelectorAll(".gs-name-row").length === 19', 'name 304 restored', 6000);
    await settle(page, 160);
    const nameRestored = await snap(page);
    const nameRestoredFlow = await flowBrief(page);
    check('a new search replaces only the current tab page; per-tab caches keep 内容 no-results and 名称 304 results apart (same query result, both restore on switching with no requests)',
      contentNo.activeTab === '内容' && contentNo.state === 'no-results' && contentNo.stateText === '没有找到匹配的内容。' && contentNo.noResultsCopy === true && contentNo.footHidden === true && contentNo.summary === null && contentNo.rowCount === 0
        && contentNoFlow.requests.length === 2 && contentNoFlow.requests[1].id === 2 && contentNoFlow.requests[1].query === 'result' && contentNoFlow.requests[1].scope === 'content' && contentNoFlow.requests[1].done === true && contentNoFlow.requests[1].deliveredHits === 0
        && contentNoFlow.requests[0].id === 1 && contentNoFlow.requests[0].query === 'needle' && contentNoFlow.requests[0].done === true && contentNoFlow.requests[0].aborted === false
        && nameBefore.activeTab === '名称' && nameBefore.state === 'empty' && nameBefore.inputValue === 'result' && nameBefore.rowCount === 0 && nameBeforeFlow.requests.length === 2
        && nameResult.summary === '找到 304 个结果' && nameResult.rowCount === 19 && nameResult.rows.every((row) => row.isName) && nameResult.activeTab === '名称' && nameResult.inputValue === 'result' && noSel(nameResult)
        && nameResultFlow.requests.length === 3 && nameResultFlow.requests[2].id === 3 && nameResultFlow.requests[2].query === 'result' && nameResultFlow.requests[2].scope === 'name' && nameResultFlow.requests[2].done === true && nameResultFlow.requests[2].deliveredHits === 304
        && contentRestored.activeTab === '内容' && contentRestored.state === 'no-results' && contentRestored.stateText === '没有找到匹配的内容。' && contentRestored.noResultsCopy === true && contentRestored.footHidden === true && contentRestored.summary === null && contentRestored.rowCount === 0
        && contentRestored.inputValue === 'result' && noSel(contentRestored) && contentRestored.focus === 'gs-input' && contentRestoredFlow.requests.length === 3 && contentRestoredFlow.requests[2].done === true
        && nameRestored.activeTab === '名称' && nameRestored.state === 'results' && nameRestored.summary === '找到 304 个结果' && nameRestored.rowCount === 19 && nameRestored.rows.every((row) => row.isName) && nameRestored.listHeight === (304 * 44) + 'px'
        && nameRestored.inputValue === 'result' && noSel(nameRestored) && nameRestored.focus === 'gs-input' && nameRestoredFlow.requests.length === 3 && nameRestoredFlow.allSearchCalls === 3 && nameRestoredFlow.requests[2].done === true,
      { contentNo: { state: contentNo.state, text: contentNo.stateText, rows: contentNo.rowCount, requests: contentNoFlow.requests.length, newRequest: { id: contentNoFlow.requests[1].id, query: contentNoFlow.requests[1].query, scope: contentNoFlow.requests[1].scope, done: contentNoFlow.requests[1].done, deliveredHits: contentNoFlow.requests[1].deliveredHits } }, nameBefore: { activeTab: nameBefore.activeTab, state: nameBefore.state, input: nameBefore.inputValue, rows: nameBefore.rowCount }, nameResult: { summary: nameResult.summary, rows: nameResult.rowCount, activeTab: nameResult.activeTab, requests: nameResultFlow.requests.length, newRequest: { id: nameResultFlow.requests[2].id, query: nameResultFlow.requests[2].query, scope: nameResultFlow.requests[2].scope, done: nameResultFlow.requests[2].done, deliveredHits: nameResultFlow.requests[2].deliveredHits } }, contentRestored: { activeTab: contentRestored.activeTab, state: contentRestored.state, text: contentRestored.stateText, rows: contentRestored.rowCount, requests: contentRestoredFlow.requests.length }, nameRestored: { activeTab: nameRestored.activeTab, state: nameRestored.state, summary: nameRestored.summary, rows: nameRestored.rowCount, listHeight: nameRestored.listHeight, requests: nameRestoredFlow.requests.length } });

    // Draft on the restored 名称 page, switch to an empty 内容 page (draft mismatch), close: reopening restores the ACTIVE tab own saved page (内容 result no-results), not the draft; 名称 304 is still there.
    await typeQuery(page, 'draft-query');
    await settle(page, 150);
    const draftOnName = await snap(page);
    const draftOnNameFlow = await flowBrief(page);
    await clickTab(page, 'content');
    await settle(page, 160);
    const emptyDraft = await snap(page);
    const emptyDraftFlow = await flowBrief(page);
    await shot(page, '59-draft-tab-before-close.png');
    await pressKey(page, 'Escape', 'Escape', 27);
    await mustWait(page, '!document.querySelector("[data-gs-overlay]")', 'closed on empty page with draft', 4000);
    await sleep(200);
    const closedFlow = await flowBrief(page);
    await realClick(page, '#gs-trigger');
    await mustWait(page, 'Boolean(document.querySelector("[data-gs-overlay]")) && document.activeElement?.id === "gs-input"', 'reopened after close on empty page', 5000);
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "no-results" && document.querySelector(".gs-state-text")?.textContent === "没有找到匹配的内容。"', 'reopened active content no-results page', 5000);
    await settle(page, 180);
    const reopened = await snap(page);
    const reopenedFlow = await flowBrief(page);
    await shot(page, '60-reopened-active-page.png');
    await clickTab(page, 'name');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 304 个结果" && document.querySelectorAll(".gs-name-row").length === 19', 'reopened other name page', 6000);
    await settle(page, 160);
    const reopenedName = await snap(page);
    const reopenedNameFlow = await flowBrief(page);
    await shot(page, '61-reopened-other-page.png');
    check('closing on an empty page with an unsubmitted draft restores the active tab own saved page (内容 result no-results, draft ignored) and the other tab page survives too (switching to 名称 restores its 304 results; no requests)',
      draftOnName.inputValue === 'draft-query' && draftOnName.summary === '找到 304 个结果' && draftOnName.rowCount === 19 && draftOnName.state === 'results' && draftOnNameFlow.requests.length === 3 && draftOnNameFlow.requests[2].done === true && draftOnNameFlow.requests[2].aborted === false
        && emptyDraft.activeTab === '内容' && emptyDraft.state === 'empty' && emptyDraft.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件内容。' && emptyDraft.inputValue === 'draft-query' && emptyDraft.rowCount === 0 && emptyDraft.summary === null && emptyDraft.footHidden === true && emptyDraftFlow.requests.length === 3
        && closedFlow.requests.length === 3 && closedFlow.requests[2].done === true && closedFlow.requests[2].aborted === false
        && reopened.overlayOpen === true && reopened.activeTab === '内容' && reopened.activeTabScope === 'content' && reopened.inputValue === 'result' && reopened.state === 'no-results' && reopened.stateText === '没有找到匹配的内容。' && reopened.noResultsCopy === true && reopened.rowCount === 0 && reopened.summary === null && reopened.footHidden === true && reopened.focus === 'gs-input' && noSel(reopened)
        && reopenedFlow.requests.length === 3 && reopenedFlow.allSearchCalls === 3 && reopenedFlow.requests[2].done === true && reopenedFlow.requests[2].aborted === false
        && reopenedName.overlayOpen === true && reopenedName.activeTab === '名称' && reopenedName.activeTabScope === 'name' && reopenedName.inputValue === 'result' && reopenedName.state === 'results' && reopenedName.summary === '找到 304 个结果' && reopenedName.rowCount === 19 && reopenedName.rows.every((row) => row.isName)
        && reopenedName.listHeight === (304 * 44) + 'px' && reopenedName.moreHidden === true && reopenedName.footHidden === false && reopenedName.footText === 'Enter 搜索 · Esc 关闭' && reopenedName.focus === 'gs-input' && noSel(reopenedName)
        && reopenedNameFlow.requests.length === 3 && reopenedNameFlow.allSearchCalls === 3,
      { draftOnName: { input: draftOnName.inputValue, summary: draftOnName.summary, rows: draftOnName.rowCount, state: draftOnName.state, requests: draftOnNameFlow.requests.length }, emptyDraft: { activeTab: emptyDraft.activeTab, state: emptyDraft.state, text: emptyDraft.stateText, input: emptyDraft.inputValue, rows: emptyDraft.rowCount, requests: emptyDraftFlow.requests.length }, closed: { requests: closedFlow.requests.length, done: closedFlow.requests[2].done, aborted: closedFlow.requests[2].aborted }, reopened: { activeTab: reopened.activeTab, input: reopened.inputValue, state: reopened.state, text: reopened.stateText, rows: reopened.rowCount, summary: reopened.summary, footHidden: reopened.footHidden, focus: reopened.focus, requests: reopenedFlow.requests.length }, reopenedName: { activeTab: reopenedName.activeTab, input: reopenedName.inputValue, state: reopenedName.state, summary: reopenedName.summary, rows: reopenedName.rowCount, listHeight: reopenedName.listHeight, requests: reopenedNameFlow.requests.length } });

    // New search replaces ONLY the current tab page; the other tab page survives the search and a close/reopen.
    // (on 名称 304, input result) -> switch to 内容 (restores its no-results cache), type needle + Enter -> new content page 60 rows; 名称 304 stays cached.
    await clickTab(page, 'content');
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "no-results"', 'content no-results restored before new search', 6000);
    await settle(page, 160);
    await typeQuery(page, 'needle');
    await settle(page, 140);
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 4 && window.__flow.brief().requests[3]?.done === true && document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配"', 'content needle restarted 60', 12000);
    await settle(page, 150);
    const contentNew = await snap(page);
    const contentNewFlow = await flowBrief(page);
    await pressKey(page, 'Escape', 'Escape', 27);
    await mustWait(page, '!document.querySelector("[data-gs-overlay]")', 'closed after new content search', 4000);
    await sleep(200);
    await realClick(page, '#gs-trigger');
    await mustWait(page, 'Boolean(document.querySelector("[data-gs-overlay]")) && document.activeElement?.id === "gs-input"', 'reopened after new content search', 5000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配"', 'reopened content needle 60', 6000);
    await settle(page, 180);
    const reopenedContentNew = await snap(page);
    const reopenedContentNewFlow = await flowBrief(page);
    await typeQuery(page, 'result');
    await settle(page, 150);
    await clickTab(page, 'name');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 304 个结果" && document.querySelectorAll(".gs-name-row").length === 19', 'name page kept after content new search and reopen', 6000);
    await settle(page, 160);
    const nameKept = await snap(page);
    const nameKeptFlow = await flowBrief(page);
    await shot(page, '66-new-search-other-page-kept.png');
    check('a new search replaces only the current tab page: content needle 60 replaces the content page; the 名称 304 page survives in-session AND across a close/reopen — after reopen content needle 60 is restored, and switching to 名称 with draft result restores the 名称 304 page (no request, allSearchCalls 4)',
      contentNew.activeTab === '内容' && contentNew.state === 'results' && contentNew.summary === '找到 60 条匹配' && contentNew.rowCount === 19 && contentNew.rows.every((row) => row.isFlat)
        && contentNewFlow.requests.length === 4 && contentNewFlow.requests[3].id === 4 && contentNewFlow.requests[3].query === 'needle' && contentNewFlow.requests[3].scope === 'content' && contentNewFlow.requests[3].done === true && contentNewFlow.requests[3].deliveredHits === 60
        && contentNewFlow.requests[2].scope === 'name' && contentNewFlow.requests[2].query === 'result' && contentNewFlow.requests[2].done === true
        && reopenedContentNew.overlayOpen === true && reopenedContentNew.activeTab === '内容' && reopenedContentNew.inputValue === 'needle' && reopenedContentNew.state === 'results' && reopenedContentNew.summary === '找到 60 条匹配' && reopenedContentNew.rowCount === 19 && reopenedContentNew.rows.every((row) => row.isFlat) && noSel(reopenedContentNew) && reopenedContentNew.focus === 'gs-input'
        && reopenedContentNewFlow.requests.length === 4 && reopenedContentNewFlow.allSearchCalls === 4
        && nameKept.activeTab === '名称' && nameKept.activeTabScope === 'name' && nameKept.inputValue === 'result' && nameKept.state === 'results' && nameKept.summary === '找到 304 个结果' && nameKept.rowCount === 19 && nameKept.rows.every((row) => row.isName) && !nameKept.rows.some((row) => row.isFlat) && nameKept.listHeight === (304 * 44) + 'px'
        && nameKept.moreHidden === true && nameKept.footHidden === false && nameKept.focus === 'gs-input' && noSel(nameKept)
        && nameKeptFlow.requests.length === 4 && nameKeptFlow.allSearchCalls === 4,
      { contentNew: { state: contentNew.state, summary: contentNew.summary, rows: contentNew.rowCount, requests: contentNewFlow.requests.length }, reopened: { activeTab: reopenedContentNew.activeTab, input: reopenedContentNew.inputValue, state: reopenedContentNew.state, summary: reopenedContentNew.summary, rows: reopenedContentNew.rowCount, requests: reopenedContentNewFlow.requests.length, allSearchCalls: reopenedContentNewFlow.allSearchCalls }, nameKept: { activeTab: nameKept.activeTab, input: nameKept.inputValue, state: nameKept.state, summary: nameKept.summary, rows: nameKept.rowCount, flatRows: nameKept.rows.filter((row) => row.isFlat).length, listHeight: nameKept.listHeight, requests: nameKeptFlow.requests.length, allSearchCalls: nameKeptFlow.allSearchCalls } });

    // Empty-query retry clears ONLY the current tab page. (on 名称 304, input result) -> switch to 内容: its cached query is needle, so draft result mismatches -> empty; type needle, cut the stream after 4 hits -> partial failure; clear the input, click 重试 -> current page cleared to empty, no request, 0 hits kept.
    await clickTab(page, 'content');
    await settle(page, 160);
    await typeQuery(page, 'needle');
    await settle(page, 140);
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: 4 })');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 5 && document.querySelector(".gs-results")?.dataset.state === "results" && Boolean(document.querySelector(".gs-more-retry:not([hidden])")) && document.querySelector(".gs-summary")?.textContent === "已找到 4 条匹配"', 'partial failure before empty retry', 10000);
    await settle(page, 150);
    const failPartial = await snap(page);
    const failPartialFlow = await flowBrief(page);
    await clearInput(page);
    await settle(page, 140);
    const failCleared = await snap(page);
    await realClick(page, '[data-gs-more-retry]');
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "empty"', 'empty-query retry cleared the content page', 5000);
    await settle(page, 160);
    const retryEmpty = await snap(page);
    const retryEmptyFlow = await flowBrief(page);
    await shot(page, '67-empty-query-retry-current-page.png');
    // The 名称 page is still in savedPages: type its query result and switch -> restored 304, no request.
    await typeQuery(page, 'result');
    await settle(page, 140);
    await clickTab(page, 'name');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 304 个结果" && document.querySelectorAll(".gs-name-row").length === 19', 'name page still restorable after empty retry', 6000);
    await settle(page, 160);
    const nameAfterEmptyRetry = await snap(page);
    const nameAfterEmptyRetryFlow = await flowBrief(page);
    check('empty-query retry clears only the current tab page: a content partial failure (4 rows) + cleared input + 重试 → content empty state with no request and no rows kept; the 名称 304 page is still in memory and restores on switching (allSearchCalls stays 5)',
      failPartial.summary === '已找到 4 条匹配' && failPartial.rowCount === 4 && failPartial.moreHidden === false && failPartial.retryHidden === false && failPartial.retryText === '重试'
        && failPartialFlow.requests.length === 5 && failPartialFlow.requests[4].cut === true && failPartialFlow.requests[4].done === false && failPartialFlow.requests[4].deliveredHits === 4
        && failCleared.inputValue === '' && failCleared.summary === '已找到 4 条匹配' && failCleared.rowCount === 4
        && retryEmpty.overlayOpen === true && retryEmpty.activeTab === '内容' && retryEmpty.inputValue === '' && retryEmpty.state === 'empty' && retryEmpty.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件内容。' && retryEmpty.rowCount === 0 && retryEmpty.summary === null && retryEmpty.footHidden === true && retryEmpty.listHeight === null
        && noSel(retryEmpty)
        && retryEmptyFlow.requests.length === 5 && retryEmptyFlow.requests[4].cut === true && retryEmptyFlow.requests[4].done === false && retryEmptyFlow.requests[4].aborted === false && retryEmptyFlow.allSearchCalls === 5
        && nameAfterEmptyRetry.activeTab === '名称' && nameAfterEmptyRetry.inputValue === 'result' && nameAfterEmptyRetry.state === 'results' && nameAfterEmptyRetry.summary === '找到 304 个结果' && nameAfterEmptyRetry.rowCount === 19 && nameAfterEmptyRetry.rows.every((row) => row.isName) && nameAfterEmptyRetry.listHeight === (304 * 44) + 'px'
        && nameAfterEmptyRetryFlow.requests.length === 5 && nameAfterEmptyRetryFlow.allSearchCalls === 5,
      { failPartial: { summary: failPartial.summary, rows: failPartial.rowCount, moreHidden: failPartial.moreHidden, retryText: failPartial.retryText, request: { cut: failPartialFlow.requests[4].cut, done: failPartialFlow.requests[4].done, deliveredHits: failPartialFlow.requests[4].deliveredHits } }, failCleared: { input: failCleared.inputValue, summary: failCleared.summary, rows: failCleared.rowCount }, retryEmpty: { activeTab: retryEmpty.activeTab, state: retryEmpty.state, text: retryEmpty.stateText, input: retryEmpty.inputValue, rows: retryEmpty.rowCount, footHidden: retryEmpty.footHidden, listHeight: retryEmpty.listHeight, focus: retryEmpty.focus, requests: retryEmptyFlow.requests.length, allSearchCalls: retryEmptyFlow.allSearchCalls }, nameAfterRetry: { activeTab: nameAfterEmptyRetry.activeTab, input: nameAfterEmptyRetry.inputValue, state: nameAfterEmptyRetry.state, summary: nameAfterEmptyRetry.summary, rows: nameAfterEmptyRetry.rowCount, requests: nameAfterEmptyRetryFlow.requests.length } });

    // Fallback: the empty 内容 tab has NO page (cleared by the empty-query retry); closing on it falls back to the other tab (名称 304) on reopen; the cleared 内容 stays empty.
    await clickTab(page, 'content');
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "empty"', 'content empty after switching from name (no cached page)', 5000);
    await settle(page, 160);
    const contentStillEmpty = await snap(page);
    const contentStillEmptyFlow = await flowBrief(page);
    await pressKey(page, 'Escape', 'Escape', 27);
    await mustWait(page, '!document.querySelector("[data-gs-overlay]")', 'closed on empty content tab (fallback)', 4000);
    await sleep(200);
    const fallbackClosedFlow = await flowBrief(page);
    await realClick(page, '#gs-trigger');
    await mustWait(page, 'Boolean(document.querySelector("[data-gs-overlay]")) && document.activeElement?.id === "gs-input"', 'reopened fallback name page', 5000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 304 个结果"', 'reopened fallback 名称 304', 6000);
    await settle(page, 180);
    const fallbackReopened = await snap(page);
    const fallbackReopenedFlow = await flowBrief(page);
    await shot(page, '68-fallback-reopened-name.png');
    await clickTab(page, 'content');
    await settle(page, 160);
    const fallbackContent = await snap(page);
    const fallbackContentFlow = await flowBrief(page);
    await shot(page, '69-fallback-content-empty.png');
    check('closing on an empty tab whose scope has no saved page falls back to the other tab page on reopen (名称 304 restored, input result, no request); the cleared 内容 page is still empty after switching back (no old results)',
      contentStillEmpty.activeTab === '内容' && contentStillEmpty.state === 'empty' && contentStillEmpty.inputValue === 'result' && contentStillEmpty.rowCount === 0 && contentStillEmptyFlow.requests.length === 5
        && fallbackClosedFlow.requests.length === 5 && fallbackClosedFlow.allSearchCalls === 5
        && fallbackReopened.overlayOpen === true && fallbackReopened.activeTab === '名称' && fallbackReopened.activeTabScope === 'name' && fallbackReopened.inputValue === 'result' && fallbackReopened.state === 'results' && fallbackReopened.summary === '找到 304 个结果' && fallbackReopened.rowCount === 19 && fallbackReopened.rows.every((row) => row.isName)
        && fallbackReopened.listHeight === (304 * 44) + 'px' && fallbackReopened.moreHidden === true && fallbackReopened.footHidden === false && fallbackReopened.footText === 'Enter 搜索 · Esc 关闭' && fallbackReopened.focus === 'gs-input' && noSel(fallbackReopened)
        && fallbackReopenedFlow.requests.length === 5 && fallbackReopenedFlow.allSearchCalls === 5
        && fallbackContent.activeTab === '内容' && fallbackContent.inputValue === 'result' && fallbackContent.state === 'empty' && fallbackContent.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件内容。' && fallbackContent.rowCount === 0 && fallbackContent.summary === null && fallbackContent.footHidden === true
        && fallbackContentFlow.requests.length === 5 && fallbackContentFlow.allSearchCalls === 5,
      { contentStillEmpty: { activeTab: contentStillEmpty.activeTab, state: contentStillEmpty.state, input: contentStillEmpty.inputValue, rows: contentStillEmpty.rowCount, requests: contentStillEmptyFlow.requests.length }, fallbackReopened: { activeTab: fallbackReopened.activeTab, input: fallbackReopened.inputValue, state: fallbackReopened.state, summary: fallbackReopened.summary, rows: fallbackReopened.rowCount, listHeight: fallbackReopened.listHeight, requests: fallbackReopenedFlow.requests.length, allSearchCalls: fallbackReopenedFlow.allSearchCalls }, fallbackContent: { activeTab: fallbackContent.activeTab, input: fallbackContent.inputValue, state: fallbackContent.state, text: fallbackContent.stateText, rows: fallbackContent.rowCount, requests: fallbackContentFlow.requests.length } });

    // No saved pages: a full page load clears the in-memory pages (never persisted); opening, closing and reopening all default to the 名称 empty state with zero requests.
    await freshPage(page, serverMain);
    await installProbe(page);
    await openSearch(page);
    await settle(page, 120);
    const noPages = await snap(page);
    const noPagesFlow = await flowBrief(page);
    await shot(page, '70-no-pages-default-empty.png');
    await pressKey(page, 'Escape', 'Escape', 27);
    await mustWait(page, '!document.querySelector("[data-gs-overlay]")', 'closed empty search (no pages)', 4000);
    await sleep(160);
    await realClick(page, '#gs-trigger');
    await mustWait(page, 'Boolean(document.querySelector("[data-gs-overlay]")) && document.activeElement?.id === "gs-input"', 'reopened with no pages', 5000);
    await settle(page, 140);
    const noPagesAgain = await snap(page);
    const noPagesAgainFlow = await flowBrief(page);
    check('no saved pages: after a full page load (which clears the in-memory pages) the search opens on the default 名称 empty state; closing and reopening without a search stays empty with zero requests',
      noPages.overlayOpen === true && noPages.activeTab === '名称' && noPages.activeTabScope === 'name' && noPages.state === 'empty' && noPages.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。' && noPages.inputValue === '' && noPages.rowCount === 0 && noPages.summary === null && noPages.footHidden === true && noPages.focus === 'gs-input'
        && noPagesFlow.requests.length === 0 && noPagesFlow.allSearchCalls === 0
        && noPagesAgain.overlayOpen === true && noPagesAgain.activeTab === '名称' && noPagesAgain.state === 'empty' && noPagesAgain.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。' && noPagesAgain.inputValue === '' && noPagesAgain.rowCount === 0 && noPagesAgain.footHidden === true
        && noPagesAgainFlow.requests.length === 0 && noPagesAgainFlow.allSearchCalls === 0,
      { first: { activeTab: noPages.activeTab, state: noPages.state, text: noPages.stateText, input: noPages.inputValue, rows: noPages.rowCount, requests: noPagesFlow.requests.length, allSearchCalls: noPagesFlow.allSearchCalls }, afterReopen: { activeTab: noPagesAgain.activeTab, state: noPagesAgain.state, text: noPagesAgain.stateText, input: noPagesAgain.inputValue, rows: noPagesAgain.rowCount, requests: noPagesAgainFlow.requests.length, allSearchCalls: noPagesAgainFlow.allSearchCalls } });

    // A settled whole-block failure page is also kept: closing and reopening restores 搜索失败，请重试。 + 重试.
    await clickTab(page, 'content');
    await settle(page, 140);
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: 0 })');
    await typeQuery(page, 'zzz-fail');
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "failure" && Boolean(document.querySelector("[data-gs-retry]")) && document.querySelector(".gs-state-text")?.textContent === "搜索失败，请重试。"', 'zero-hit failure before close', 8000);
    await settle(page, 150);
    const failBeforeClose = await snap(page);
    const failBeforeCloseFlow = await flowBrief(page);
    await pressKey(page, 'Escape', 'Escape', 27);
    await mustWait(page, '!document.querySelector("[data-gs-overlay]")', 'closed on failure page', 4000);
    await sleep(180);
    await realClick(page, '#gs-trigger');
    await mustWait(page, 'Boolean(document.querySelector("[data-gs-overlay]")) && document.activeElement?.id === "gs-input"', 'reopened failure page', 5000);
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "failure" && Boolean(document.querySelector("[data-gs-retry]")) && document.querySelector(".gs-state-text")?.textContent === "搜索失败，请重试。"', 'restored failure page', 6000);
    await settle(page, 180);
    const failRestored = await snap(page);
    const failRestoredFlow = await flowBrief(page);
    await shot(page, '74-failure-reopened.png');
    check('a settled whole-block failure page is kept like any settled page: closing and reopening restores 搜索失败，请重试。 + 重试 (data-state failure, input zzz-fail, no rows, foot hidden, no loading, no new request)',
      failBeforeClose.state === 'failure' && failBeforeClose.stateText === '搜索失败，请重试。' && failBeforeClose.failureBlock === true && failBeforeClose.errorRetryVisible === true
        && failBeforeCloseFlow.requests.length === 1 && failBeforeCloseFlow.requests[0].cut === true && failBeforeCloseFlow.requests[0].done === false && failBeforeCloseFlow.requests[0].deliveredHits === 0
        && failRestored.overlayOpen === true && failRestored.activeTab === '内容' && failRestored.inputValue === 'zzz-fail' && failRestored.state === 'failure' && failRestored.stateText === '搜索失败，请重试。' && failRestored.failureBlock === true && failRestored.stateBlocks === 1 && failRestored.errorRetryVisible === true && failRestored.errorRetry === '重试'
        && failRestored.rowCount === 0 && failRestored.summary === null && failRestored.moreHidden === null && failRestored.footHidden === true && failRestored.focus === 'gs-input'
        && failRestored.selectedId === null && failRestored.active === null && failRestored.hasActiveDescendant === false
        && failRestoredFlow.requests.length === 1 && failRestoredFlow.allSearchCalls === 1 && failRestoredFlow.requests[0].cut === true && failRestoredFlow.requests[0].done === false,
      { beforeClose: { state: failBeforeClose.state, text: failBeforeClose.stateText, failureBlock: failBeforeClose.failureBlock, retry: failBeforeClose.errorRetry, rowCount: failBeforeClose.rowCount, request: { cut: failBeforeCloseFlow.requests[0].cut, done: failBeforeCloseFlow.requests[0].done, deliveredHits: failBeforeCloseFlow.requests[0].deliveredHits } }, restored: { activeTab: failRestored.activeTab, input: failRestored.inputValue, state: failRestored.state, text: failRestored.stateText, failureBlock: failRestored.failureBlock, stateBlocks: failRestored.stateBlocks, retry: failRestored.errorRetry, retryVisible: failRestored.errorRetryVisible, rowCount: failRestored.rowCount, summary: failRestored.summary, footHidden: failRestored.footHidden, focus: failRestored.focus }, requests: failRestoredFlow.requests.length, allSearchCalls: failRestoredFlow.allSearchCalls });

    data.tabPagesClose = {
      mismatch: { drafted: { input: drafted.inputValue, summary: drafted.summary, rows: drafted.rowCount, scrollTop: drafted.scrollTop, requests: draftedFlow.requests.length }, nameDraft: { activeTab: nameDraft.activeTab, state: nameDraft.state, text: nameDraft.stateText, input: nameDraft.inputValue, rows: nameDraft.rowCount }, mismatch: { activeTab: mismatch.activeTab, state: mismatch.state, text: mismatch.stateText, input: mismatch.inputValue, rows: mismatch.rowCount, requests: mismatchFlow.requests.length } },
      newSearch: { contentNo: { state: contentNo.state, text: contentNo.stateText, rows: contentNo.rowCount, requests: contentNoFlow.requests.length, newRequest: { id: contentNoFlow.requests[1].id, query: contentNoFlow.requests[1].query, scope: contentNoFlow.requests[1].scope, done: contentNoFlow.requests[1].done, deliveredHits: contentNoFlow.requests[1].deliveredHits } }, nameBefore: { activeTab: nameBefore.activeTab, state: nameBefore.state, input: nameBefore.inputValue, rows: nameBefore.rowCount }, nameResult: { summary: nameResult.summary, rows: nameResult.rowCount, activeTab: nameResult.activeTab, requests: nameResultFlow.requests.length, newRequest: { id: nameResultFlow.requests[2].id, query: nameResultFlow.requests[2].query, scope: nameResultFlow.requests[2].scope, done: nameResultFlow.requests[2].done, deliveredHits: nameResultFlow.requests[2].deliveredHits } }, contentRestored: { activeTab: contentRestored.activeTab, state: contentRestored.state, text: contentRestored.stateText, rows: contentRestored.rowCount, requests: contentRestoredFlow.requests.length }, nameRestored: { activeTab: nameRestored.activeTab, state: nameRestored.state, summary: nameRestored.summary, rows: nameRestored.rowCount, listHeight: nameRestored.listHeight, requests: nameRestoredFlow.requests.length } },
      closeOnEmpty: { draftOnName: { input: draftOnName.inputValue, summary: draftOnName.summary, rows: draftOnName.rowCount, requests: draftOnNameFlow.requests.length }, emptyDraft: { activeTab: emptyDraft.activeTab, state: emptyDraft.state, text: emptyDraft.stateText, input: emptyDraft.inputValue, rows: emptyDraft.rowCount, requests: emptyDraftFlow.requests.length }, closed: { requests: closedFlow.requests.length, done: closedFlow.requests[2].done, aborted: closedFlow.requests[2].aborted }, reopened: { activeTab: reopened.activeTab, input: reopened.inputValue, state: reopened.state, text: reopened.stateText, rows: reopened.rowCount, summary: reopened.summary, footHidden: reopened.footHidden, focus: reopened.focus, requests: reopenedFlow.requests.length }, reopenedOther: { activeTab: reopenedName.activeTab, input: reopenedName.inputValue, state: reopenedName.state, summary: reopenedName.summary, rows: reopenedName.rowCount, listHeight: reopenedName.listHeight, requests: reopenedNameFlow.requests.length } },
      newSearchScope: { contentNew: { summary: contentNew.summary, rows: contentNew.rowCount, requests: contentNewFlow.requests.length }, reopened: { activeTab: reopenedContentNew.activeTab, input: reopenedContentNew.inputValue, state: reopenedContentNew.state, summary: reopenedContentNew.summary, rows: reopenedContentNew.rowCount, requests: reopenedContentNewFlow.requests.length }, nameKept: { activeTab: nameKept.activeTab, input: nameKept.inputValue, state: nameKept.state, summary: nameKept.summary, rows: nameKept.rowCount, requests: nameKeptFlow.requests.length, allSearchCalls: nameKeptFlow.allSearchCalls } },
      emptyRetry: { failPartial: { summary: failPartial.summary, rows: failPartial.rowCount, request: { cut: failPartialFlow.requests[4].cut, done: failPartialFlow.requests[4].done, deliveredHits: failPartialFlow.requests[4].deliveredHits } }, retryEmpty: { activeTab: retryEmpty.activeTab, state: retryEmpty.state, text: retryEmpty.stateText, input: retryEmpty.inputValue, rows: retryEmpty.rowCount, requests: retryEmptyFlow.requests.length, allSearchCalls: retryEmptyFlow.allSearchCalls }, nameAfterRetry: { activeTab: nameAfterEmptyRetry.activeTab, input: nameAfterEmptyRetry.inputValue, state: nameAfterEmptyRetry.state, summary: nameAfterEmptyRetry.summary, rows: nameAfterEmptyRetry.rowCount, requests: nameAfterEmptyRetryFlow.requests.length } },
      fallback: { contentStillEmpty: { activeTab: contentStillEmpty.activeTab, state: contentStillEmpty.state, input: contentStillEmpty.inputValue, rows: contentStillEmpty.rowCount }, fallbackReopened: { activeTab: fallbackReopened.activeTab, input: fallbackReopened.inputValue, state: fallbackReopened.state, summary: fallbackReopened.summary, rows: fallbackReopened.rowCount, requests: fallbackReopenedFlow.requests.length }, fallbackContent: { activeTab: fallbackContent.activeTab, input: fallbackContent.inputValue, state: fallbackContent.state, text: fallbackContent.stateText, rows: fallbackContent.rowCount, requests: fallbackContentFlow.requests.length } },
      noPages: { first: { activeTab: noPages.activeTab, state: noPages.state, text: noPages.stateText, requests: noPagesFlow.requests.length }, afterReopen: { activeTab: noPagesAgain.activeTab, state: noPagesAgain.state, text: noPagesAgain.stateText, requests: noPagesAgainFlow.requests.length } },
      failureReopen: { beforeClose: { state: failBeforeClose.state, text: failBeforeClose.stateText, failureBlock: failBeforeClose.failureBlock, rowCount: failBeforeClose.rowCount, request: { cut: failBeforeCloseFlow.requests[0].cut, done: failBeforeCloseFlow.requests[0].done, deliveredHits: failBeforeCloseFlow.requests[0].deliveredHits } }, restored: { activeTab: failRestored.activeTab, input: failRestored.inputValue, state: failRestored.state, text: failRestored.stateText, failureBlock: failRestored.failureBlock, retry: failRestored.errorRetry, retryVisible: failRestored.errorRetryVisible, rowCount: failRestored.rowCount, summary: failRestored.summary, footHidden: failRestored.footHidden, focus: failRestored.focus }, requests: failRestoredFlow.requests.length, allSearchCalls: failRestoredFlow.allSearchCalls },
    };
  });
}

// ---------- scenario 5 (review 4): a content partial page + a settled 名称 page are both kept across close/reopen; Enter restarts the partial page from 0 and the 名称 page is still restorable ----------
async function partialCloseReopenScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    const noSel = (s) => s.selectedId === null && s.active === null && s.hasActiveDescendant === false && s.selectedRowCount === 0 && s.activeDescendantCount === 0 && s.rows.every((row) => row.selected === 'false');
    await page.evaluate('window.__flow.set({ pauseAtHits: 5, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 5', 'content partial paused at 5', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 5 条匹配" && document.querySelectorAll(".gs-list [role=option]").length === 5', 'content partial 5 rows', 6000);
    await settle(page, 140);
    // Switch to 名称: content partial is cached (aborted at 5); 名称 empty with draft needle; then run a settled 名称 result search.
    await clickTab(page, 'name');
    await settle(page, 160);
    const afterSwitch = await snap(page);
    const switchFlow = await flowBrief(page);
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'result');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.done === true && document.querySelector(".gs-summary")?.textContent === "找到 304 个结果"', 'name result 304 settled (with content partial cached)', 12000);
    await settle(page, 150);
    const nameBeforeClose = await snap(page);
    const nameBeforeCloseFlow = await flowBrief(page);
    // Close on 名称: both pages are kept (content needle partial 5 rows; 名称 result 304).
    await pressKey(page, 'Escape', 'Escape', 27);
    await mustWait(page, '!document.querySelector("[data-gs-overlay]")', 'closed on settled name page with content partial cached', 4000);
    await sleep(200);
    const closedFlow = await flowBrief(page);
    await realClick(page, '#gs-trigger');
    await mustWait(page, 'Boolean(document.querySelector("[data-gs-overlay]")) && document.activeElement?.id === "gs-input"', 'reopened after closing partial + settled', 5000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 304 个结果"', 'reopened name 304', 6000);
    await settle(page, 180);
    const reopenedName = await snap(page);
    const reopenedNameFlow = await flowBrief(page);
    // Type the content page query needle (does not search), switch to 内容: its cached partial page is restored.
    await typeQuery(page, 'needle');
    await settle(page, 140);
    await clickTab(page, 'content');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 5 条匹配" && document.querySelectorAll(".gs-list [role=option]").length === 5', 'content partial restored after close/reopen', 6000);
    await settle(page, 180);
    const partialRestored = await snap(page);
    const partialRestoredFlow = await flowBrief(page);
    await shot(page, '71-partial-after-close-reopen.png');
    check('closing on the settled 名称 page keeps both pages: reopen restores the active 名称 304 page (input result, no request); typing needle and switching to 内容 restores the interrupted content partial (已找到 5 条匹配, 5 rows, no loading, no selection, old request aborted at 5, no new request)',
      afterSwitch.activeTab === '名称' && afterSwitch.state === 'empty' && afterSwitch.inputValue === 'needle' && afterSwitch.rowCount === 0 && switchFlow.requests.length === 1 && switchFlow.requests[0].aborted === true && switchFlow.requests[0].deliveredAtAbort === 5
        && nameBeforeClose.activeTab === '名称' && nameBeforeClose.state === 'results' && nameBeforeClose.summary === '找到 304 个结果' && nameBeforeClose.rowCount === 19 && nameBeforeClose.rows.every((row) => row.isName) && nameBeforeCloseFlow.requests.length === 2 && nameBeforeCloseFlow.requests[1].done === true
        && closedFlow.requests.length === 2 && closedFlow.requests[0].aborted === true && closedFlow.requests[0].deliveredAtAbort === 5 && closedFlow.requests[1].done === true && closedFlow.requests[1].aborted === false
        && reopenedName.overlayOpen === true && reopenedName.activeTab === '名称' && reopenedName.inputValue === 'result' && reopenedName.state === 'results' && reopenedName.summary === '找到 304 个结果' && reopenedName.rowCount === 19 && reopenedName.rows.every((row) => row.isName) && reopenedName.listHeight === (304 * 44) + 'px' && reopenedName.moreHidden === true && reopenedName.focus === 'gs-input' && noSel(reopenedName)
        && reopenedNameFlow.requests.length === 2 && reopenedNameFlow.allSearchCalls === 2
        && partialRestored.overlayOpen === true && partialRestored.activeTab === '内容' && partialRestored.inputValue === 'needle' && partialRestored.state === 'results' && partialRestored.summary === '已找到 5 条匹配' && partialRestored.rowCount === 5 && partialRestored.rows.every((row) => row.isFlat) && partialRestored.listHeight === '220px'
        && partialRestored.moreHidden === true && partialRestored.footHidden === false && partialRestored.footText === 'Enter 搜索 · Esc 关闭' && partialRestored.focus === 'gs-input' && noSel(partialRestored)
        && partialRestoredFlow.requests.length === 2 && partialRestoredFlow.requests[0].aborted === true && partialRestoredFlow.requests[0].deliveredAtAbort === 5 && partialRestoredFlow.requests[0].done === false && partialRestoredFlow.requests[1].done === true && partialRestoredFlow.allSearchCalls === 2,
      { afterSwitch: { activeTab: afterSwitch.activeTab, state: afterSwitch.state, input: afterSwitch.inputValue, rows: afterSwitch.rowCount, request: { aborted: switchFlow.requests[0].aborted, deliveredAtAbort: switchFlow.requests[0].deliveredAtAbort } }, nameBeforeClose: { summary: nameBeforeClose.summary, rows: nameBeforeClose.rowCount, requests: nameBeforeCloseFlow.requests.length }, closed: { requests: closedFlow.requests.length, firstAborted: closedFlow.requests[0].aborted, firstDeliveredAtAbort: closedFlow.requests[0].deliveredAtAbort, secondDone: closedFlow.requests[1].done }, reopenedName: { activeTab: reopenedName.activeTab, input: reopenedName.inputValue, state: reopenedName.state, summary: reopenedName.summary, rows: reopenedName.rowCount, requests: reopenedNameFlow.requests.length }, partialRestored: { activeTab: partialRestored.activeTab, input: partialRestored.inputValue, state: partialRestored.state, summary: partialRestored.summary, rows: partialRestored.rowCount, listHeight: partialRestored.listHeight, moreHidden: partialRestored.moreHidden, footHidden: partialRestored.footHidden, focus: partialRestored.focus, requests: partialRestoredFlow.requests.length, allSearchCalls: partialRestoredFlow.allSearchCalls } });

    // Enter on the restored content partial restarts content from 0; the 名称 304 page is retained and restorable afterwards.
    await page.evaluate('window.__flow.set({ pauseAtHits: 5, cutAfterHits: null })');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 3 && window.__flow.brief().requests[2]?.paused === true && window.__flow.brief().requests[2]?.deliveredHits === 5', 'content restart paused at 5', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 5 条匹配" && document.querySelectorAll(".gs-list [role=option]").length === 5', 'content restart 5 rows', 6000);
    await settle(page, 140);
    const restarted = await snap(page);
    const restartedFlow = await flowBrief(page);
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && window.__flow.brief().requests[2]?.done === true', 'content restart completes 60', 12000);
    await settle(page, 150);
    const restartedDone = await snap(page);
    const restartedDoneFlow = await flowBrief(page);
    await typeQuery(page, 'result');
    await settle(page, 150);
    const draftAfterRestart = await snap(page);
    const draftAfterRestartFlow = await flowBrief(page);
    await clickTab(page, 'name');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 304 个结果" && document.querySelectorAll(".gs-name-row").length === 19', 'name 304 restored after content restart', 6000);
    await settle(page, 160);
    const nameAfterRestart = await snap(page);
    const nameAfterRestartFlow = await flowBrief(page);
    await shot(page, '72-name-page-after-content-restart.png');
    check('Enter on the restored content partial starts a brand-new stream from zero (第 3 个请求 paused at 5 → 60 results; old partial request stays aborted); the 名称 304 page is still its own cached data and restores when switching with draft result (no request, allSearchCalls 3)',
      restartedFlow.requests.length === 3 && restartedFlow.requests[0].aborted === true && restartedFlow.requests[0].deliveredAtAbort === 5 && restartedFlow.requests[0].done === false
        && restartedFlow.requests[2].id === 3 && restartedFlow.requests[2].query === 'needle' && restartedFlow.requests[2].scope === 'content' && restartedFlow.requests[2].paused === true && restartedFlow.requests[2].deliveredHits === 5 && restartedFlow.requests[2].aborted === false
        && restarted.overlayOpen === true && restarted.activeTab === '内容' && restarted.inputValue === 'needle' && restarted.state === 'results' && restarted.summary === '已找到 5 条匹配' && restarted.rowCount === 5 && restarted.rows.every((row) => row.isFlat) && restarted.listHeight === '220px' && noSel(restarted) && restarted.focus === 'gs-input'
        && restartedDone.summary === '找到 60 条匹配' && restartedDone.rowCount === 19 && restartedDone.moreHidden === true && restartedDoneFlow.requests[2].done === true && restartedDoneFlow.requests[2].deliveredHits === 60 && restartedDoneFlow.requests[0].aborted === true && restartedDoneFlow.requests[1].done === true
        && draftAfterRestart.inputValue === 'result' && draftAfterRestart.summary === '找到 60 条匹配' && draftAfterRestart.rowCount === 19 && draftAfterRestartFlow.requests.length === 3
        && nameAfterRestart.overlayOpen === true && nameAfterRestart.activeTab === '名称' && nameAfterRestart.inputValue === 'result' && nameAfterRestart.state === 'results' && nameAfterRestart.summary === '找到 304 个结果' && nameAfterRestart.rowCount === 19 && nameAfterRestart.rows.every((row) => row.isName) && !nameAfterRestart.rows.some((row) => row.isFlat)
        && nameAfterRestart.listHeight === (304 * 44) + 'px' && nameAfterRestart.moreHidden === true && nameAfterRestart.footHidden === false && nameAfterRestart.focus === 'gs-input' && noSel(nameAfterRestart)
        && nameAfterRestartFlow.requests.length === 3 && nameAfterRestartFlow.allSearchCalls === 3 && nameAfterRestartFlow.requests[2].done === true,
      { restarted: { summary: restarted.summary, rows: restarted.rowCount, listHeight: restarted.listHeight, requests: restartedFlow.requests.length, request: { id: restartedFlow.requests[2].id, paused: restartedFlow.requests[2].paused, deliveredHits: restartedFlow.requests[2].deliveredHits } }, done: { summary: restartedDone.summary, rows: restartedDone.rowCount, done: restartedDoneFlow.requests[2].done, deliveredHits: restartedDoneFlow.requests[2].deliveredHits, oldAborted: restartedDoneFlow.requests[0].aborted, nameDone: restartedDoneFlow.requests[1].done }, draftAfterRestart: { input: draftAfterRestart.inputValue, summary: draftAfterRestart.summary, rows: draftAfterRestart.rowCount }, nameAfterRestart: { activeTab: nameAfterRestart.activeTab, input: nameAfterRestart.inputValue, state: nameAfterRestart.state, summary: nameAfterRestart.summary, rows: nameAfterRestart.rowCount, flatRows: nameAfterRestart.rows.filter((row) => row.isFlat).length, requests: nameAfterRestartFlow.requests.length, allSearchCalls: nameAfterRestartFlow.allSearchCalls } });

    data.partialCloseReopen = {
      beforeClose: { name: { summary: nameBeforeClose.summary, rows: nameBeforeClose.rowCount, requests: nameBeforeCloseFlow.requests.length }, contentPartial: { summary: '已找到 5 条匹配', rows: 5 } },
      reopenedName: { activeTab: reopenedName.activeTab, input: reopenedName.inputValue, state: reopenedName.state, summary: reopenedName.summary, rows: reopenedName.rowCount, requests: reopenedNameFlow.requests.length, allSearchCalls: reopenedNameFlow.allSearchCalls },
      partialRestored: { activeTab: partialRestored.activeTab, input: partialRestored.inputValue, state: partialRestored.state, summary: partialRestored.summary, rows: partialRestored.rowCount, listHeight: partialRestored.listHeight, moreHidden: partialRestored.moreHidden, focus: partialRestored.focus, requests: partialRestoredFlow.requests.length, request: { aborted: partialRestoredFlow.requests[0].aborted, deliveredAtAbort: partialRestoredFlow.requests[0].deliveredAtAbort, done: partialRestoredFlow.requests[0].done } },
      restarted: { summary: restartedDone.summary, rows: restartedDone.rowCount, requests: restartedDoneFlow.requests.length, request: { id: restartedDoneFlow.requests[2].id, done: restartedDoneFlow.requests[2].done, deliveredHits: restartedDoneFlow.requests[2].deliveredHits }, oldAborted: restartedDoneFlow.requests[0].aborted, nameDone: restartedDoneFlow.requests[1].done },
      nameAfterRestart: { activeTab: nameAfterRestart.activeTab, input: nameAfterRestart.inputValue, state: nameAfterRestart.state, summary: nameAfterRestart.summary, rows: nameAfterRestart.rowCount, requests: nameAfterRestartFlow.requests.length, allSearchCalls: nameAfterRestartFlow.allSearchCalls },
    };
  });
}

// ---------- scenario 3 (explicit submit): Enter always submits; no keyboard row selection / Enter-opens-row path ----------
async function enterAlwaysScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'Enter search completed 60', 12000);
    await settle(page, 160);
    const done = await snap(page);
    const doneFlow = await flowBrief(page);
    const donePath = await page.evaluate('location.pathname');
    // ArrowDown / ArrowUp do not select any row, do not move the window, do not start/abort anything.
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await settle(page, 160);
    const afterDown = await snap(page);
    await pressKey(page, 'ArrowUp', 'ArrowUp', 38);
    await settle(page, 160);
    const afterUp = await snap(page);
    const arrowsFlow = await flowBrief(page);
    const arrowsPath = await page.evaluate('location.pathname');
    // Enter is only ever a submit: new request from 0, no navigation, no selection.
    await page.evaluate('window.__flow.set({ pauseAtHits: 0, cutAfterHits: null })');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.paused === true && window.__flow.brief().requests[1]?.deliveredHits === 0', 'second Enter starts a search', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 0 条匹配"', 'second Enter summary zero', 5000);
    await settle(page, 160);
    const enter = await snap(page);
    const enterFlow = await flowBrief(page);
    const enterPath = await page.evaluate('location.pathname');
    const enterOverlay = await page.evaluate('Boolean(document.querySelector("[data-gs-overlay]"))');
    await shot(page, '46-enter-always-searches.png');
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && window.__flow.brief().requests[1]?.done === true', 'second Enter search completes 60', 12000);
    await settle(page, 150);
    const done2 = await snap(page);
    const done2Flow = await flowBrief(page);
    const sameRows = (a, b) => a.rowCount === b.rowCount && a.rows.every((row, i) => row.id === b.rows[i].id && row.topStyle === b.rows[i].topStyle && Math.abs(row.rectTop - b.rows[i].rectTop) <= 0.5 && row.selected === 'false');
    const noSelection = (s) => s.selectedId === null && s.active === null && s.hasActiveDescendant === false && s.selectedRowCount === 0 && s.activeDescendantCount === 0 && s.rows.every((row) => row.selected === 'false');
    check('Enter always submits a search; there is no keyboard row selection or Enter-opens-row path',
      done.summary === '找到 60 条匹配' && done.rowCount === 19 && done.listHeight === (60 * 44) + 'px' && done.footHidden === false && done.footText === 'Enter 搜索 · Esc 关闭' && done.oldHintCopy === false
        && noSelection(done) && done.focus === 'gs-input' && donePath === '/' && doneFlow.requests.length === 1
        && afterDown.scrollTop === done.scrollTop && sameRows(afterDown, done) && noSelection(afterDown) && JSON.stringify(afterDown.rowBgs) === JSON.stringify(done.rowBgs) && new Set(afterDown.rowBgs).size === 1 && afterDown.focus === 'gs-input' && afterDown.summary === '找到 60 条匹配'
        && afterUp.scrollTop === done.scrollTop && sameRows(afterUp, done) && noSelection(afterUp) && JSON.stringify(afterUp.rowBgs) === JSON.stringify(done.rowBgs) && afterUp.focus === 'gs-input' && afterUp.summary === '找到 60 条匹配'
        && arrowsFlow.requests.length === 1 && arrowsFlow.requests[0].done === true && arrowsFlow.requests[0].aborted === false && arrowsPath === '/'
        && enterFlow.requests.length === 2 && enterFlow.requests[1].id === 2 && enterFlow.requests[1].query === 'needle' && enterFlow.requests[1].scope === 'content' && enterFlow.requests[1].paused === true && enterFlow.requests[1].deliveredHits === 0
        && enter.summary === '已找到 0 条匹配' && enter.state === 'results' && enter.rowCount === 0 && enter.listHeight === '0px' && enter.moreHidden === false && enter.spinner === 1 && enter.retryHidden === true
        && noSelection(enter) && enter.focus === 'gs-input' && enter.inputValue === 'needle' && enter.activeTab === '内容' && enter.footHidden === false && enter.footText === 'Enter 搜索 · Esc 关闭' && enterPath === '/' && enterOverlay === true
        && done2.summary === '找到 60 条匹配' && done2.rowCount === 19 && noSelection(done2) && done2Flow.requests.length === 2 && done2Flow.requests[0].done === true && done2Flow.requests[1].done === true && done2Flow.requests[1].deliveredHits === 60,
      { done: { summary: done.summary, rows: done.rowCount, scrollTop: done.scrollTop, selectedId: done.selectedId, active: done.active, hasActiveDescendant: done.hasActiveDescendant, selectedRowCount: done.selectedRowCount, footText: done.footText, oldHintCopy: done.oldHintCopy, focus: done.focus }, afterDown: { scrollTop: afterDown.scrollTop, rowIds: afterDown.rows.map((row) => row.id), selectedId: afterDown.selectedId, active: afterDown.active, selectedRowCount: afterDown.selectedRowCount, hasActiveDescendant: afterDown.hasActiveDescendant, rowBgs: afterDown.rowBgs, focus: afterDown.focus, summary: afterDown.summary }, afterUp: { selectedId: afterUp.selectedId, active: afterUp.active, selectedRowCount: afterUp.selectedRowCount, hasActiveDescendant: afterUp.hasActiveDescendant, summary: afterUp.summary, focus: afterUp.focus, requests: arrowsFlow.requests.length, path: arrowsPath }, enter: { summary: enter.summary, rows: enter.rowCount, listHeight: enter.listHeight, selectedId: enter.selectedId, active: enter.active, hasActiveDescendant: enter.hasActiveDescendant, path: enterPath, overlay: enterOverlay, request: { id: enterFlow.requests[1].id, query: enterFlow.requests[1].query, scope: enterFlow.requests[1].scope, deliveredHits: enterFlow.requests[1].deliveredHits, paused: enterFlow.requests[1].paused } }, done2: { summary: done2.summary, rows: done2.rowCount, done: done2Flow.requests[1].done, deliveredHits: done2Flow.requests[1].deliveredHits } });
    data.enter = { done: { summary: done.summary, rows: done.rowCount, scrollTop: done.scrollTop, selectedId: done.selectedId, active: done.active, hasActiveDescendant: done.hasActiveDescendant, selectedRowCount: done.selectedRowCount, oldHintCopy: done.oldHintCopy, footText: done.footText }, afterDown: { scrollTop: afterDown.scrollTop, rowIds: afterDown.rows.map((row) => row.id), selectedId: afterDown.selectedId, active: afterDown.active, selectedRowCount: afterDown.selectedRowCount, hasActiveDescendant: afterDown.hasActiveDescendant, rowBgs: afterDown.rowBgs, summary: afterDown.summary, focus: afterDown.focus }, afterUp: { selectedId: afterUp.selectedId, active: afterUp.active, selectedRowCount: afterUp.selectedRowCount, hasActiveDescendant: afterUp.hasActiveDescendant, summary: afterUp.summary, focus: afterUp.focus, requests: arrowsFlow.requests.length, path: arrowsPath }, enter: { summary: enter.summary, rows: enter.rowCount, listHeight: enter.listHeight, selectedId: enter.selectedId, active: enter.active, hasActiveDescendant: enter.hasActiveDescendant, path: enterPath, overlay: enterOverlay, request: { id: enterFlow.requests[1].id, query: enterFlow.requests[1].query, scope: enterFlow.requests[1].scope, deliveredHits: enterFlow.requests[1].deliveredHits, paused: enterFlow.requests[1].paused } }, done2: { summary: done2.summary, rows: done2.rowCount, done: done2Flow.requests[1].done, deliveredHits: done2Flow.requests[1].deliveredHits } };
  });
}


// ---------- scenario 4: content flat streaming + append-not-push + natural end ----------
async function contentStreamingScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: 3, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    const typedFlow = await flowBrief(page);
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 3', 'content paused after 3 hits', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 3 条匹配" && document.querySelectorAll(".gs-list [role=option]").length === 3', 'summary 已找到 3 条匹配');
    await settle(page);
    const s3 = await snap(page);
    await shot(page, '04-content-flat-streaming.png');
    const r0 = s3.rows[0]; const r1 = s3.rows[1]; const r2 = s3.rows[2];
    const noSelection = (s) => s.selectedId === null && s.active === null && s.hasActiveDescendant === false && s.selectedRowCount === 0 && s.activeDescendantCount === 0 && s.rows.every((row) => row.selected === 'false');
    check('content flat stream: 已找到 3 条匹配, one row per matched line with left snippet (mark) + right file name/line number, 44px rows with 1px separator, fixed three columns, no groups/expand/stop/whole-block loading, no selected row, new foot hint',
      s3.state === 'results' && s3.summary === '已找到 3 条匹配' && s3.rowCount === 3 && s3.rowH === 44 && s3.listClass.includes('gs-flat-list')
        && typedFlow.requests.length === 0 && typedFlow.allSearchCalls === 0
        && JSON.stringify(s3.rows.map((row) => row.index)) === '[0,1,2]' && s3.rows.every((row) => row.isFlat && !row.isName && row.h === 44 && row.borderBottom === '1px')
        && s3.rows.every((row, i) => row.id === 'gs-opt-' + (i + 1) && row.topStyle === (i * 44) + 'px')
        && r0.snippetText === 'needle first line of a-01.txt' && JSON.stringify(r0.snippetMarks) === '["needle"]' && r0.fileName === 'a-01.txt' && r0.lineNumber === '1' && r0.hasMeta && r0.hasSnippet
        && r0.ariaLabel === '打开 a-01.txt 第 1 行' && r0.title === 'a-01.txt' && r0.href === '/a-01.txt#L1C1-6'
        && r1.snippetText === 'needle second line of a-01.txt' && r1.fileName === 'a-01.txt' && r1.lineNumber === '2' && r1.href === '/a-01.txt#L2C1-6'
        && r2.snippetText === 'needle first line of a-02.txt' && r2.fileName === 'a-02.txt' && r2.lineNumber === '1' && r2.href === '/a-02.txt#L1C1-6'
        && noSelection(s3)
        && s3.oldClasses.groups === 0 && s3.oldClasses.sections === 0 && s3.oldClasses.lines === 0 && s3.oldClasses.expand === 0 && s3.oldClasses.cap === 0
        && s3.paginationCopy === false && s3.stopButtons === 0 && s3.stopAttrs === 0 && s3.inputMaxLength === null
        && s3.stateBlocks === 0 && s3.loadingBlocks === 0 && s3.overlayOpen === true && s3.footHidden === false && s3.footText === 'Enter 搜索 · Esc 关闭' && s3.oldHintCopy === false
        && s3.listHeight === '132px' && s3.listRectHeight === 132,
      { state: s3.state, summary: s3.summary, rowH: s3.rowH, listHeight: s3.listHeight, rows: s3.rows.map((row) => ({ id: row.id, top: row.topStyle, h: row.h, border: row.borderBottom, snippet: row.snippetText, marks: row.snippetMarks, file: row.fileName, line: row.lineNumber, label: row.ariaLabel, title: row.title, href: row.href, selected: row.selected })), selectedId: s3.selectedId, active: s3.active, hasActiveDescendant: s3.hasActiveDescendant, selectedRowCount: s3.selectedRowCount, footText: s3.footText, oldHintCopy: s3.oldHintCopy, oldClasses: s3.oldClasses, paginationCopy: s3.paginationCopy, stopButtons: s3.stopButtons, inputMaxLength: s3.inputMaxLength });

    const moreOrder = s3.moreHidden === false && s3.bodyAfterMore && s3.moreBeforeFoot && s3.moreInResults
      && s3.moreRect && s3.bodyRect && s3.footRect && s3.moreRect.top >= s3.bodyRect.bottom - 1 && s3.moreRect.bottom <= s3.footRect.top + 1;
    check('content stream: fixed bottom loading row (spinner + 正在搜索…) sits after .gs-body and before .gs-foot while counts rise; no retry/stop button visible',
      s3.moreHidden === false && s3.moreStatusHidden === false && s3.moreStatusText === '正在搜索…' && s3.spinner === 1 && s3.retryHidden === true && s3.moreVisibleButtons.length === 0
        && s3.bodyBusy === 'true' && s3.resultsBusy === null && s3.bodyRect.height > 100 && moreOrder,
      { moreHidden: s3.moreHidden, moreStatusHidden: s3.moreStatusHidden, moreStatusText: s3.moreStatusText, spinner: s3.spinner, retryHidden: s3.retryHidden, moreVisibleButtons: s3.moreVisibleButtons, bodyBusy: s3.bodyBusy, resultsBusy: s3.resultsBusy, bodyRect: s3.bodyRect, moreRect: s3.moreRect, footRect: s3.footRect, moreInResults: s3.moreInResults, bodyAfterMore: s3.bodyAfterMore, moreBeforeFoot: s3.moreBeforeFoot });

    // count grows 3 -> 6 while rows append in order; rows stay passive.
    await page.evaluate('window.__flow.advanceTo(6)');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 6', 'paused after 6 hits', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 6 条匹配" && document.querySelectorAll(".gs-list [role=option]").length === 6', 'summary 已找到 6 条匹配');
    await settle(page);
    const s6 = await snap(page);
    await shot(page, '05-content-flat-6.png');
    check('content stream grows 已找到 3 → 已找到 6 条匹配; rows append in walk/line order at scrollTop 0 and no hit is selected (no aria-activedescendant / aria-selected=true)',
      s6.summary === '已找到 6 条匹配' && s6.rowCount === 6 && noSelection(s6) && s6.scrollTop === 0
        && JSON.stringify(s6.rows.map((row) => row.ariaLabel)) === JSON.stringify(['打开 a-01.txt 第 1 行', '打开 a-01.txt 第 2 行', '打开 a-02.txt 第 1 行', '打开 a-02.txt 第 2 行', '打开 a-03.txt 第 1 行', '打开 a-03.txt 第 2 行'])
        && s6.listHeight === '264px',
      { summary: s6.summary, rows: s6.rows.map((row) => row.ariaLabel), selectedId: s6.selectedId, active: s6.active, hasActiveDescendant: s6.hasActiveDescendant, selectedRowCount: s6.selectedRowCount, scrollTop: s6.scrollTop, listHeight: s6.listHeight });

    // ---- append stability: 40 hits -> real wheel scroll -> 50 hits ----
    await page.evaluate('window.__flow.advanceTo(40)');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 40', 'paused after 40 hits', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 40 条匹配"', 'summary 已找到 40 条匹配');
    await settle(page, 100);
    await wheelBody(page, 260);
    await sleep(160);
    await settle(page);
    const scrolled = await snap(page);
    const scrolledWindow = windowCheck(scrolled, 40);
    await shot(page, '06-append-scrolled-40.png');
    await page.evaluate('window.__flow.advanceTo(50)');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 50', 'paused after 50 hits', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 50 条匹配"', 'summary 已找到 50 条匹配');
    await settle(page, 100);
    const after = await snap(page);
    await shot(page, '07-append-after-50-same-scroll.png');
    const sameRows = scrolled.rowCount === after.rowCount && scrolled.rows.every((row, i) => row.id === after.rows[i].id && row.topStyle === after.rows[i].topStyle && Math.abs(row.rectTop - after.rows[i].rectTop) <= 0.5 && row.selected === after.rows[i].selected);
    check('append (40 → 50 hits): scrollTop stays 260, rendered rows/ids/positions are untouched (no selected row), list height + summary grow, loading row does not move',
      scrolled.scrollTop > 0 && scrolled.scrollTop === after.scrollTop && noSelection(scrolled) && noSelection(after)
        && sameRows && scrolledWindow.ok && windowCheck(after, 50).ok
        && scrolled.listHeight === (40 * 44) + 'px' && after.listHeight === (50 * 44) + 'px' && after.scrollHeight > scrolled.scrollHeight
        && Math.abs(after.moreRect.top - scrolled.moreRect.top) <= 0.5 && Math.abs(after.moreRect.bottom - scrolled.moreRect.bottom) <= 0.5
        && after.summary === '已找到 50 条匹配' && after.moreHidden === false && after.moreStatusText === '正在搜索…',
      { scrollTop: { scrolled: scrolled.scrollTop, after: after.scrollTop }, selected: { scrolled: scrolled.selectedId, after: after.selectedId }, rowCount: { scrolled: scrolled.rowCount, after: after.rowCount }, sameRows, scrolledWindow: scrolledWindow.expected, listHeight: { scrolled: scrolled.listHeight, after: after.listHeight }, scrollHeight: { scrolled: scrolled.scrollHeight, after: after.scrollHeight }, loadingRect: { scrolled: scrolled.moreRect, after: after.moreRect }, summary: after.summary, rects: after.rows.map((row) => ({ id: row.id, top: row.rectTop })) });

    // scroll to bottom: newly appended rows 41..50 are revealed; there is no selected row.
    await page.evaluate('(() => { const b = document.querySelector(".gs-body"); b.scrollTop = b.scrollHeight; })()');
    await settle(page, 120);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-50]"))', 'last appended row gs-opt-50 rendered');
    await sleep(120);
    await settle(page);
    const bottom = await snap(page);
    const bottomWindow = windowCheck(bottom, 50);
    await shot(page, '08-append-scrolled-to-new.png');
    const lastRow = bottom.rows.find((row) => row.id === 'gs-opt-50');
    check('append: scrolling down reveals the new rows at the end (gs-opt-50 = a-25.txt line 2); window is viewport ±6 only and no row is selected',
      bottomWindow.ok && bottom.scrollTop > scrolled.scrollTop && lastRow && lastRow.index === 49 && lastRow.ariaLabel === '打开 a-25.txt 第 2 行'
        && lastRow.fileName === 'a-25.txt' && lastRow.lineNumber === '2' && bottom.rowCount === bottomWindow.expected.indices.length
        && noSelection(bottom) && !bottom.rows.some((row) => row.id === 'gs-opt-1')
        && Math.abs(bottom.moreRect.top - scrolled.moreRect.top) <= 0.5,
      { scrollTop: bottom.scrollTop, scrollHeight: bottom.scrollHeight, clientHeight: bottom.clientHeight, window: bottomWindow, lastRow: lastRow && { id: lastRow.id, index: lastRow.index, label: lastRow.ariaLabel, file: lastRow.fileName, line: lastRow.lineNumber }, selectedId: bottom.selectedId, active: bottom.active, renderedIds: bottom.rows.map((row) => row.id), loadingRect: bottom.moreRect });

    // ---- natural end ----
    const scrollBeforeRelease = bottom.scrollTop;
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'natural end 找到 60 条匹配', 12000);
    await settle(page, 140);
    const doneBottom = await snap(page);
    const doneBottomWindow = windowCheck(doneBottom, 60);
    await setScrollTop(page, 0);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-1]"))', 'top rows rendered after scroll to 0');
    const doneTop = await snap(page);
    await shot(page, '09-content-done.png');
    const doneTopWindow = windowCheck(doneTop, 60);
    check('natural end: 找到 60 条匹配, loading row hides, no pagination/expand copy or old nodes, list height = 60 × 44, scroll position did not jump on completion',
      doneBottom.state === 'results' && doneBottom.summary === '找到 60 条匹配' && doneBottom.moreHidden === true && doneBottom.moreStatusHidden === true && doneBottom.spinner === 0
        && doneBottom.retryHidden === true && doneBottom.moreVisibleButtons.length === 0 && doneBottom.paginationCopy === false && doneBottom.stopButtons === 0
        && doneBottom.listHeight === (60 * 44) + 'px' && doneBottomWindow.ok && Math.abs(doneBottom.scrollTop - scrollBeforeRelease) <= 1
        && doneTop.summary === '找到 60 条匹配' && doneTop.scrollTop === 0 && doneTopWindow.ok && doneTop.rows[0].id === 'gs-opt-1' && doneTop.rows[0].ariaLabel === '打开 a-01.txt 第 1 行'
        && noSelection(doneTop) && noSelection(doneBottom)
        && doneTop.footHidden === false && doneTop.footText === 'Enter 搜索 · Esc 关闭' && doneTop.oldHintCopy === false
        && doneTop.oldClasses.groups === 0 && doneTop.oldClasses.expand === 0 && doneTop.oldClasses.lines === 0 && doneTop.state === 'results',
      { doneBottom: { summary: doneBottom.summary, scrollTop: doneBottom.scrollTop, window: doneBottomWindow.expected, rowCount: doneBottom.rowCount, listHeight: doneBottom.listHeight, moreHidden: doneBottom.moreHidden, spinner: doneBottom.spinner, paginationCopy: doneBottom.paginationCopy, footText: doneBottom.footText }, doneTop: { scrollTop: doneTop.scrollTop, window: doneTopWindow.expected, rowCount: doneTop.rowCount, rows: doneTop.rows.slice(0, 3).map((row) => row.ariaLabel), footText: doneTop.footText, oldHintCopy: doneTop.oldHintCopy }, scrollBeforeRelease, oldClasses: doneTop.oldClasses, stopButtons: doneTop.stopButtons });

    data.contentStream = {
      countSamples: [s3.summary, s6.summary, after.summary, doneTop.summary],
      flatLayout: { rowH: s3.rowH, firstRows: s3.rows.map((row) => ({ id: row.id, top: row.topStyle, h: row.h, borderBottom: row.borderBottom, snippet: row.snippetText, marks: row.snippetMarks, file: row.fileName, line: row.lineNumber, label: row.ariaLabel, title: row.title, href: row.href })), listHeight: s3.listHeight, footText: s3.footText },
      loadingRow: { bodyRect: s3.bodyRect, moreRect: s3.moreRect, footRect: s3.footRect, moreInResults: s3.moreInResults, bodyAfterMore: s3.bodyAfterMore, moreBeforeFoot: s3.moreBeforeFoot },
      append: { scrollTop: { scrolled: scrolled.scrollTop, after: after.scrollTop, bottom: bottom.scrollTop }, rowCount: { scrolled: scrolled.rowCount, after: after.rowCount, bottom: bottom.rowCount }, renderedIds: { scrolled: scrolled.rows.map((row) => row.id), after: after.rows.map((row) => row.id) }, listHeight: { scrolled: scrolled.listHeight, after: after.listHeight, bottom: bottom.listHeight }, loadingRect: { scrolled: scrolled.moreRect, after: after.moreRect, bottom: bottom.moreRect }, lastRow: lastRow && { id: lastRow.id, label: lastRow.ariaLabel, file: lastRow.fileName, line: lastRow.lineNumber } },
      done: { summary: doneTop.summary, scrollTopBeforeRelease: scrollBeforeRelease, scrollTopAfterDone: doneBottom.scrollTop, windowTop: doneTopWindow.expected, windowBottom: doneBottomWindow.expected, rowCountTop: doneTop.rowCount, rowCountBottom: doneBottom.rowCount, listHeight: doneTop.listHeight, dom: doneTop.dom, footText: doneTop.footText, oldHintCopy: doneTop.oldHintCopy },
      noSelection: { s3: { selectedId: s3.selectedId, active: s3.active, hasActiveDescendant: s3.hasActiveDescendant, selectedRowCount: s3.selectedRowCount }, s6: { selectedId: s6.selectedId, active: s6.active, selectedRowCount: s6.selectedRowCount }, scrolled: scrolled.selectedId, after: after.selectedId, bottom: bottom.selectedId, doneBottom: doneBottom.selectedId, doneTop: doneTop.selectedId },
      bottomWindowRows: bottomWindow.expected,
      inputMaxLength: s3.inputMaxLength,
    };
  });
}

// ---------- scenario 5: windowed large result (3000 lines), DOM/heap/scroll/time ----------
async function broadWindowScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    const heapBefore = await heap(page);
    const noSelection = (s) => s.selectedId === null && s.active === null && s.hasActiveDescendant === false && s.selectedRowCount === 0 && s.activeDescendantCount === 0 && s.rows.every((row) => row.selected === 'false');
    await page.evaluate('window.__flow.set({ pauseAtHits: 1200, cutAfterHits: null })');
    const t0 = Date.now();
    await typeQuery(page, 'bulkmark');
    const typedFlow = await flowBrief(page);
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 1200', 'broad paused after 1200 hits', 20000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 1200 条匹配"', 'broad summary 1200', 8000);
    const t1200 = Date.now();
    await settle(page, 140);
    const top = await snap(page);
    const heap1200 = await heap(page);
    const topWindow = windowCheck(top, 1200);
    await shot(page, '10-broad-windowed-1200.png');
    check('windowed large result (streaming 1200/3000, no selected row): only viewport ±6 rows exist in DOM — rows 0..17, 18 options, small DOM, list height = 1200 × 44, selectedId/active empty',
      typedFlow.requests.length === 0 && top.summary === '已找到 1200 条匹配' && top.rowH === 44 && topWindow.ok && top.rowCount <= 20 && top.rows[0].id === 'gs-opt-1' && top.rows[0].ariaLabel === '打开 bulk-lines.txt 第 1 行'
        && top.rows[0].snippetText === 'bulkmark row 0001 padding text for the flat list'
        && top.rows[0].fileName === 'bulk-lines.txt' && top.rows[0].lineNumber === '1' && top.rows[0].href === '/bulk-lines.txt#L1C1-8'
        && top.listHeight === (1200 * 44) + 'px' && top.scrollHeight === 1200 * 44 && top.moreHidden === false && top.moreStatusText === '正在搜索…'
        && noSelection(top)
        && top.dom.bodyAll < 500 && top.dom.resultsAll < 300 && top.dom.totalAll < 9000,
      { summary: top.summary, rowCount: top.rowCount, rowH: top.rowH, window: topWindow, firstRow: top.rows[0], lastRendered: top.rows[top.rows.length - 1].id, listHeight: top.listHeight, scrollHeight: top.scrollHeight, dom: top.dom, heapMB: { before: mb(heapBefore && heapBefore.usedBytes), at1200: mb(heap1200 && heap1200.usedBytes) } });

    // scroll to the middle of the received list: window follows scrollTop; no row is selected.
    await setScrollTop(page, 600 * 44);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-601]"))', 'row 601 rendered after scroll', 4000);
    await settle(page, 120);
    const mid1200 = await snap(page);
    const mid1200Window = windowCheck(mid1200, 1200);
    const heapMid = await heap(page);
    const midIds = mid1200.rows.map((row) => row.id);
    check('windowing follows scroll: at scrollTop 26400 only rows 594..617 render (24 rows, no selected row); gs-opt-601 is bulk-lines.txt line 601',
      mid1200.scrollTop === 600 * 44 && mid1200Window.ok && mid1200.rowCount === mid1200Window.expected.indices.length && mid1200.rowCount <= 25
        && mid1200.rows.some((row) => row.id === 'gs-opt-601' && row.ariaLabel === '打开 bulk-lines.txt 第 601 行' && row.lineNumber === '601')
        && noSelection(mid1200) && !mid1200.rows.some((row) => row.id === 'gs-opt-1')
        && mid1200.listHeight === (1200 * 44) + 'px' && mid1200.dom.bodyAll < 500 && mid1200.moreHidden === false,
      { scrollTop: mid1200.scrollTop, window: mid1200Window, rowCount: mid1200.rowCount, renderedIds: midIds, selectedId: mid1200.selectedId, active: mid1200.active, dom: mid1200.dom, heapMB: mb(heapMid && heapMid.usedBytes) });

    // advance stream 1200 -> 2200 while scrolled: count/height grow; rendered window rows are untouched.
    await page.evaluate('window.__flow.advanceTo(2200)');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 2200', 'broad paused after 2200 hits', 15000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 2200 条匹配"', 'broad summary 2200', 8000);
    await settle(page, 140);
    const mid2200 = await snap(page);
    const mid2200Window = windowCheck(mid2200, 2200);
    const heap2200 = await heap(page);
    check('append while scrolled (1200 → 2200 hits): scrollTop 26400 and rendered rows stay identical, list height 96800 and summary 已找到 2200 条匹配 grow, loading row stays fixed',
      mid2200.scrollTop === mid1200.scrollTop && mid2200Window.ok && JSON.stringify(mid2200.rows.map((row) => row.id)) === JSON.stringify(midIds)
        && mid2200.rows.every((row, i) => row.rectTop === mid1200.rows[i].rectTop)
        && mid2200.summary === '已找到 2200 条匹配' && mid2200.listHeight === (2200 * 44) + 'px' && mid2200.scrollHeight === 2200 * 44
        && Math.abs(mid2200.moreRect.top - mid1200.moreRect.top) <= 0.5 && Math.abs(mid2200.moreRect.bottom - mid1200.moreRect.bottom) <= 0.5
        && mid2200.rowCount === mid1200.rowCount && noSelection(mid2200),
      { scrollTop: { before: mid1200.scrollTop, after: mid2200.scrollTop }, rowsBefore: midIds, rowsAfter: mid2200.rows.map((row) => row.id), summary: mid2200.summary, listHeight: { before: mid1200.listHeight, after: mid2200.listHeight }, loadingRect: { before: mid1200.moreRect, after: mid2200.moreRect }, window: mid2200Window, dom: { before: mid1200.dom, after: mid2200.dom }, heapMB: { before: mb(heapMid && heapMid.usedBytes), after: mb(heap2200 && heap2200.usedBytes) } });

    // finish: 3000 hits; window unchanged at mid scroll; DOM stays small.
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 3000 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'broad done 3000', 20000);
    await settle(page, 160);
    const doneMid = await snap(page);
    const doneMidWindow = windowCheck(doneMid, 3000);
    const doneIds = doneMid.rows.map((row) => row.id);
    const keptAfterDone = midIds.every((id) => doneIds.includes(id));
    const heapDone = await heap(page);
    await shot(page, '11-broad-windowed-done-3000.png');
    check('windowed large result done (3000 matches, no selection): 找到 3000 条匹配, loading hides (body grows by one row), mid-scroll window stays 594..618 (25 rows), list height 132000, DOM remains bounded',
      doneMid.summary === '找到 3000 条匹配' && doneMid.moreHidden === true && doneMid.moreStatusHidden === true && doneMid.spinner === 0
        && doneMid.scrollTop === 600 * 44 && doneMidWindow.ok && keptAfterDone && doneMid.rows.length <= midIds.length + 2 && doneMid.rowCount === doneMidWindow.expected.indices.length
        && doneMid.listHeight === (3000 * 44) + 'px' && doneMid.scrollHeight === 3000 * 44 && doneMid.rowCount <= 26
        && noSelection(doneMid)
        && doneMid.dom.bodyAll < 500 && doneMid.dom.resultsAll < 300 && doneMid.dom.totalAll < 9000 && doneMid.paginationCopy === false && doneMid.stopButtons === 0,
      { summary: doneMid.summary, scrollTop: doneMid.scrollTop, listHeight: doneMid.listHeight, scrollHeight: doneMid.scrollHeight, window: doneMidWindow, rowCount: doneMid.rowCount, renderedIds: doneIds, midIds, keptAfterDone, dom: doneMid.dom, heapMB: mb(heapDone && heapDone.usedBytes) });

    // scroll to the very bottom: last row gs-opt-3000 is rendered; no selected row.
    await page.evaluate('(() => { const b = document.querySelector(".gs-body"); b.scrollTop = b.scrollHeight; })()');
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-3000]"))', 'last row gs-opt-3000 rendered at bottom', 5000);
    await sleep(140);
    await settle(page);
    const bottom = await snap(page);
    const bottomWindow = windowCheck(bottom, 3000);
    const heapBottom = await heap(page);
    const lastRow = bottom.rows.find((row) => row.id === 'gs-opt-3000');
    await shot(page, '12-broad-windowed-bottom.png');
    check('windowing at the bottom (no selection): only rows 2981..2999 render; gs-opt-3000 is bulk-lines.txt line 3000 and nothing is selected',
      bottomWindow.ok && bottom.rowCount === bottomWindow.expected.indices.length && lastRow && lastRow.index === 2999 && lastRow.selected === 'false'
        && lastRow.ariaLabel === '打开 bulk-lines.txt 第 3000 行' && lastRow.fileName === 'bulk-lines.txt' && lastRow.lineNumber === '3000'
        && lastRow.snippetText === 'bulkmark row 3000 padding text for the flat list' && lastRow.href === '/bulk-lines.txt#L3000C1-8'
        && noSelection(bottom) && !bottom.rows.some((row) => row.id === 'gs-opt-1')
        && bottom.scrollTop > 600 * 44 && bottom.rowCount <= 20 && bottom.dom.bodyAll < 500,
      { scrollTop: bottom.scrollTop, scrollHeight: bottom.scrollHeight, clientHeight: bottom.clientHeight, window: bottomWindow, rowCount: bottom.rowCount, lastRow: lastRow && { id: lastRow.id, label: lastRow.ariaLabel, snippet: lastRow.snippetText, href: lastRow.href }, selectedId: bottom.selectedId, active: bottom.active, dom: bottom.dom, heapMB: mb(heapBottom && heapBottom.usedBytes) });

    // ArrowDown/ArrowUp on the input never select a row, never scroll, never start/abort a request.
    if (await page.evaluate('document.activeElement?.id') !== 'gs-input') await realClick(page, '#gs-input');
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await settle(page, 160);
    const keysDown = await snap(page);
    await pressKey(page, 'ArrowUp', 'ArrowUp', 38);
    await settle(page, 160);
    const keysUp = await snap(page);
    const keysFlow = await flowBrief(page);
    const keysPath = await page.evaluate('location.pathname');
    const sameRows = (a, b) => a.rowCount === b.rowCount && a.rows.every((row, i) => row.id === b.rows[i].id && row.topStyle === b.rows[i].topStyle && Math.abs(row.rectTop - b.rows[i].rectTop) <= 0.5 && row.selected === 'false');
    check('keyboard on a windowed list: ArrowDown/ArrowUp never select, never scroll and never start a request — 19 rows stay at the bottom (2981..2999) with no aria-activedescendant',
      keysDown.scrollTop === bottom.scrollTop && sameRows(keysDown, bottom) && noSelection(keysDown) && JSON.stringify(keysDown.rowBgs) === JSON.stringify(bottom.rowBgs) && new Set(keysDown.rowBgs).size === 1
        && keysUp.scrollTop === bottom.scrollTop && sameRows(keysUp, bottom) && noSelection(keysUp) && JSON.stringify(keysUp.rowBgs) === JSON.stringify(bottom.rowBgs)
        && keysFlow.requests.length === 1 && keysFlow.requests[0].done === true && keysFlow.requests[0].aborted === false && keysPath === '/' && keysUp.overlayOpen === true && keysUp.focus === 'gs-input'
        && keysUp.summary === '找到 3000 条匹配' && keysUp.moreHidden === true,
      { before: { scrollTop: bottom.scrollTop, rowIds: bottom.rows.map((row) => row.id), selectedId: bottom.selectedId, active: bottom.active, hasActiveDescendant: bottom.hasActiveDescendant, selectedRowCount: bottom.selectedRowCount, rowBgs: bottom.rowBgs }, afterDown: { scrollTop: keysDown.scrollTop, rowIds: keysDown.rows.map((row) => row.id), selectedId: keysDown.selectedId, active: keysDown.active, hasActiveDescendant: keysDown.hasActiveDescendant, selectedRowCount: keysDown.selectedRowCount, activeDescendantCount: keysDown.activeDescendantCount, rowBgs: keysDown.rowBgs, summary: keysDown.summary }, afterUp: { scrollTop: keysUp.scrollTop, selectedId: keysUp.selectedId, active: keysUp.active, hasActiveDescendant: keysUp.hasActiveDescendant, selectedRowCount: keysUp.selectedRowCount, summary: keysUp.summary, focus: keysUp.focus }, requests: keysFlow.requests.length, path: keysPath });

    const brief = await flowBrief(page);
    const req = brief.requests[0];
    data.broad = {
      rowH: top.rowH,
      counts: { paused1200: 1200, afterAdvance: 2200, done: 3000 },
      summarySamples: [top.summary, mid2200.summary, doneMid.summary],
      window: { top: topWindow.expected, mid1200: mid1200Window.expected, mid2200: mid2200Window.expected, doneMid: doneMidWindow.expected, bottom: bottomWindow.expected },
      rendered: { top: top.rowCount, mid1200: mid1200.rowCount, mid2200: mid2200.rowCount, doneMid: doneMid.rowCount, bottom: bottom.rowCount },
      dom: { top: top.dom, mid1200: mid1200.dom, mid2200: mid2200.dom, doneMid: doneMid.dom, bottom: bottom.dom },
      heapMB: { before: mb(heapBefore && heapBefore.usedBytes), at1200: mb(heap1200 && heap1200.usedBytes), afterScroll: mb(heapMid && heapMid.usedBytes), at2200: mb(heap2200 && heap2200.usedBytes), done: mb(heapDone && heapDone.usedBytes), bottom: mb(heapBottom && heapBottom.usedBytes) },
      scroll: { mid1200: mid1200.scrollTop, mid2200: mid2200.scrollTop, doneMid: doneMid.scrollTop, bottom: bottom.scrollTop, scrollHeightDone: doneMid.scrollHeight, clientHeight: mid1200.clientHeight },
      listHeight: { at1200: top.listHeight, at2200: mid2200.listHeight, done: doneMid.listHeight },
      probeTiming: { startedAt: req.startedAt, firstHitAt: req.firstHitAt, doneAt: req.doneAt, firstHitMs: req.firstHitAt === null ? null : req.firstHitAt - req.startedAt, streamWallMs: req.doneAt === null ? null : req.doneAt - req.startedAt, pumpPausedAt1200NodeMs: t1200 - t0 },
      eventCounts: req.eventCounts,
      loadingRect: { top: top.moreRect, mid1200: mid1200.moreRect, mid2200: mid2200.moreRect, doneMid: null },
      noSelection: { top: top.selectedId, mid1200: mid1200.selectedId, mid2200: mid2200.selectedId, doneMid: doneMid.selectedId, bottom: bottom.selectedId, keysDown: keysDown.selectedId, keysUp: keysUp.selectedId },
      keyboard: { afterDown: { scrollTop: keysDown.scrollTop, selectedId: keysDown.selectedId, active: keysDown.active, hasActiveDescendant: keysDown.hasActiveDescendant, selectedRowCount: keysDown.selectedRowCount, activeDescendantCount: keysDown.activeDescendantCount, rowIds: keysDown.rows.map((row) => row.id), rowBgs: keysDown.rowBgs }, afterUp: { scrollTop: keysUp.scrollTop, selectedId: keysUp.selectedId, active: keysUp.active, hasActiveDescendant: keysUp.hasActiveDescendant, selectedRowCount: keysUp.selectedRowCount, rowIds: keysUp.rows.map((row) => row.id), focus: keysUp.focus }, requests: keysFlow.requests.length, path: keysPath },
    };
  });
}

// ---------- scenario 6: big file (>2MiB + long line) and >100-char query in the UI ----------
async function limitsUiScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'bigtoken');
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 2 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelectorAll(".gs-list [role=option]").length === 2', 'big file UI done', 12000);
    await settle(page, 140);
    const big = await snap(page);
    await shot(page, '13-big-file-long-line.png');
    const bigRow = big.rows.find((row) => row.lineNumber === String(BIG_LONG_LINE_NO));
    check('big file UI: >2MiB file yields 2 rows; the line after 2 MiB shows a display window with … and the hit mark, while href/aria/title locate the full source line',
      big.summary === '找到 2 条匹配' && big.rowCount === 2 && big.rows[0].lineNumber === '1' && big.rows[0].href === '/large/big-above-2m.txt#L1C1-8'
        && bigRow && bigRow.id === 'gs-opt-2' && bigRow.fileName === 'big-above-2m.txt' && bigRow.ariaLabel === '打开 large/big-above-2m.txt 第 ' + BIG_LONG_LINE_NO + ' 行'
        && bigRow.title === 'large/big-above-2m.txt' && bigRow.href === '/large/big-above-2m.txt#L' + BIG_LONG_LINE_NO + 'C301-308'
        && bigRow.snippetText.startsWith('…') && bigRow.snippetText.endsWith('…') && bigRow.snippetText.includes('bigtoken')
        && JSON.stringify(bigRow.snippetMarks) === '["bigtoken"]' && bigRow.snippetText.length > 100 && bigRow.snippetText.length < BIG_LONG_TEXT_LEN
        && big.oldClasses.groups === 0 && big.paginationCopy === false && big.selectedId === null && big.active === null && big.activeDescendantCount === 0,
      { summary: big.summary, rowCount: big.rowCount, rows: big.rows.map((row) => ({ id: row.id, file: row.fileName, line: row.lineNumber, label: row.ariaLabel, title: row.title, href: row.href, snippetLength: row.snippetText ? row.snippetText.length : null, snippetHead: row.snippetText ? row.snippetText.slice(0, 30) : null, snippetTail: row.snippetText ? row.snippetText.slice(-30) : null, marks: row.snippetMarks })) });

    // 130-char query (> old 100 limit) in the UI; input has no maxlength.
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, LONG_QUERY);
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 1 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelectorAll(".gs-list [role=option]").length === 1', 'long query UI done', 12000);
    await settle(page, 140);
    const long = await snap(page);
    await shot(page, '14-long-query-match.png');
    const longRow = long.rows[0];
    check('long query UI: 130-char query accepted with no input maxlength; single row shows the complete 144-char line, a 130-char mark and href #L1C8-137',
      long.inputValue === LONG_QUERY && long.inputMaxLength === null && long.summary === '找到 1 条匹配' && long.rowCount === 1
        && longRow.snippetText === LONG_QUERY_LINE && longRow.snippetText.length === LONG_QUERY_LINE.length && !longRow.snippetText.includes('…')
        && JSON.stringify(longRow.snippetMarks) === JSON.stringify([LONG_QUERY]) && longRow.ariaLabel === '打开 long-query.txt 第 1 行'
        && longRow.href === '/long-query.txt#L1C8-137' && longRow.title === 'long-query.txt' && longRow.fileName === 'long-query.txt' && longRow.lineNumber === '1'
        && long.selectedId === null && long.active === null && long.hasActiveDescendant === false && long.selectedRowCount === 0,
      { queryLength: LONG_QUERY.length, inputMaxLength: long.inputMaxLength, summary: long.summary, row: { label: longRow.ariaLabel, href: longRow.href, snippetLength: longRow.snippetText.length, marksLength: longRow.snippetMarks.map((m) => m.length), hasEllipsis: longRow.snippetText.includes('…') } });
    data.limitsUi = {
      bigFile: { summary: big.summary, rows: big.rows.map((row) => ({ id: row.id, file: row.fileName, line: row.lineNumber, href: row.href, snippetLength: row.snippetText ? row.snippetText.length : null, marks: row.snippetMarks })) },
      longQuery: { queryLength: LONG_QUERY.length, summary: long.summary, row: { href: longRow.href, snippetLength: longRow.snippetText.length } },
    };
  });
}


// ---------- scenario 7: name scope windowing (304 results), restore, parent locate ----------
async function nameScopeScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    const noSelection = (s) => s.selectedId === null && s.active === null && s.hasActiveDescendant === false && s.selectedRowCount === 0 && s.activeDescendantCount === 0 && s.rows.every((row) => row.selected === 'false');
    await page.evaluate('window.__flow.set({ pauseAtHits: 20, cutAfterHits: null })');
    await typeQuery(page, 'result');
    const typedFlow = await flowBrief(page);
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 20', 'name paused after 20 hits', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 20 个结果" && document.querySelectorAll(".gs-list [role=option]").length >= 15', 'name streaming summary');
    await settle(page, 120);
    const stream = await snap(page);
    const streamWindow = windowCheck(stream, 20);
    await shot(page, '15-name-streaming.png');
    const firstDir = stream.rows[0]; const firstFile = stream.rows[1]; const secondFile = stream.rows[2];
    check('name stream: windowed folder/file rows (no .gs-group/.gs-section wrappers, no selected row) — 已找到 20 个结果, folder row first with folder icon + trailing slash, file rows with draft icon + highlighted path + full-path title, no right meta, loading row visible, new foot hint',
      typedFlow.requests.length === 0 && stream.state === 'results' && stream.summary === '已找到 20 个结果' && stream.rowH === 44 && streamWindow.ok && stream.rowCount <= 20
        && stream.rows.every((row) => row.isName && !row.isFlat && row.h === 44 && row.borderBottom === '0px' && !row.hasSnippet && !row.hasMeta && row.fileName === null && row.lineNumber === null)
        && firstDir.id === 'gs-opt-1' && firstDir.isDir && !firstDir.isFile && firstDir.className.includes('gs-dir') && firstDir.icon === 'folder'
        && firstDir.pathText === 'result/' && JSON.stringify(firstDir.pathMarks) === '["result"]' && firstDir.ariaLabel === '打开 result 的上级目录' && firstDir.title === 'result/' && firstDir.dataGsPath === 'result' && firstDir.href === '/'
        && firstFile.id === 'gs-opt-2' && firstFile.isFile && !firstFile.isDir && firstFile.icon === 'draft' && firstFile.pathText === 'result-001.txt' && JSON.stringify(firstFile.pathMarks) === '["result"]'
        && firstFile.ariaLabel === '打开 result-001.txt 所在目录' && firstFile.title === 'result-001.txt' && firstFile.dataGsPath === 'result-001.txt' && firstFile.href === '/'
        && secondFile.pathText === 'result-002.txt' && secondFile.id === 'gs-opt-3'
        && noSelection(stream)
        && stream.oldClasses.groups === 0 && stream.oldClasses.sections === 0 && stream.oldClasses.lines === 0 && stream.oldClasses.expand === 0
        && stream.moreHidden === false && stream.moreStatusText === '正在搜索…' && stream.spinner === 1 && stream.paginationCopy === false && stream.stopButtons === 0
        && stream.footHidden === false && stream.footText === 'Enter 搜索 · Esc 关闭' && stream.oldHintCopy === false
        && stream.listHeight === (20 * 44) + 'px',
      { summary: stream.summary, rowH: stream.rowH, rowCount: stream.rowCount, window: streamWindow, rows: stream.rows.slice(0, 3).map((row) => ({ id: row.id, cls: row.className, icon: row.icon, path: row.pathText, marks: row.pathMarks, label: row.ariaLabel, title: row.title, dataPath: row.dataGsPath, href: row.href, h: row.h, borderBottom: row.borderBottom, hasMeta: row.hasMeta, hasSnippet: row.hasSnippet })), oldClasses: stream.oldClasses, loading: { moreHidden: stream.moreHidden, moreStatusText: stream.moreStatusText, spinner: stream.spinner }, footText: stream.footText, listHeight: stream.listHeight });

    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 304 个结果" && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelectorAll(".gs-list [role=option]").length <= 20', 'name done 304', 12000);
    await settle(page, 150);
    const doneTop = await snap(page);
    const doneTopWindow = windowCheck(doneTop, NAME_HITS);
    await shot(page, '16-name-windowed-done-304.png');
    await setScrollTop(page, 150 * 44);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-151]"))', 'name row gs-opt-151 rendered', 4000);
    await settle(page, 140);
    const mid = await snap(page);
    const midWindow = windowCheck(mid, NAME_HITS);
    const midRow = mid.rows.find((row) => row.id === 'gs-opt-151');
    await shot(page, '17-name-windowed-scrolled-304.png');
    await page.evaluate('(() => { const b = document.querySelector(".gs-body"); b.scrollTop = b.scrollHeight; })()');
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-304]"))', 'name last row gs-opt-304 rendered', 4000);
    await settle(page, 150);
    const bottom = await snap(page);
    const bottomWindow = windowCheck(bottom, NAME_HITS);
    const row302 = bottom.rows.find((row) => row.id === 'gs-opt-302');
    const row303 = bottom.rows.find((row) => row.id === 'gs-opt-303');
    const row304 = bottom.rows.find((row) => row.id === 'gs-opt-304');
    check('name done windowed (304 results, no selection): 找到 304 个结果, list height 304 × 44, DOM stays ≤19/25/19 rows at top/mid/bottom, folder/file visuals unchanged, tail order result-archive → log → result/summary.txt',
      doneTop.summary === '找到 304 个结果' && doneTop.listHeight === (NAME_HITS * 44) + 'px' && doneTopWindow.ok && doneTop.rowCount <= 20
        && doneTop.rows[0].isDir && doneTop.rows[0].dataGsPath === 'result' && doneTop.rows[1].isFile && doneTop.rows[1].dataGsPath === 'result-001.txt'
        && doneTop.oldClasses.groups === 0 && doneTop.moreHidden === true && doneTop.spinner === 0 && doneTop.paginationCopy === false && doneTop.stopButtons === 0
        && mid.scrollTop === 150 * 44 && midWindow.ok && midRow && midRow.index === 150 && midRow.isFile && midRow.pathText === 'result-150.txt' && midRow.ariaLabel === '打开 result-150.txt 所在目录' && midRow.href === '/'
        && mid.rowCount === midWindow.expected.indices.length && mid.rowCount <= 25 && noSelection(mid) && !mid.rows.some((row) => row.id === 'gs-opt-1')
        && bottomWindow.ok && bottom.scrollTop > mid.scrollTop && bottom.rowCount === bottomWindow.expected.indices.length && bottom.rowCount <= 20 && noSelection(bottom)
        && noSelection(doneTop)
        && row302 && row302.isDir && row302.dataGsPath === 'result-archive'
        && row303 && row303.isFile && row303.dataGsPath === 'result-archive/log.txt' && row303.href === '/result-archive/'
        && row304 && row304.isFile && row304.dataGsPath === 'result/summary.txt' && row304.pathText === 'result/summary.txt' && row304.ariaLabel === '打开 result/summary.txt 所在目录' && row304.title === 'result/summary.txt' && row304.href === '/result/'
        && doneTop.dom.bodyAll < 500 && doneTop.dom.resultsAll < 300 && doneTop.dom.totalAll < 9000 && mid.dom.bodyAll < 600 && mid.dom.resultsAll < 300 && bottom.dom.bodyAll < 600,
      { doneTop: { summary: doneTop.summary, rowCount: doneTop.rowCount, window: doneTopWindow.expected, listHeight: doneTop.listHeight, dom: doneTop.dom }, mid: { scrollTop: mid.scrollTop, rowCount: mid.rowCount, window: midWindow.expected, midRow: midRow && { id: midRow.id, path: midRow.pathText, label: midRow.ariaLabel }, dom: mid.dom }, bottom: { scrollTop: bottom.scrollTop, rowCount: bottom.rowCount, window: bottomWindow.expected, row302: row302 && { kind: row302.className, path: row302.dataGsPath, text: row302.pathText }, row303: row303 && { path: row303.dataGsPath, href: row303.href }, row304: row304 && { path: row304.dataGsPath, text: row304.pathText, label: row304.ariaLabel, href: row304.href } } });

    // completed name restore: data snapshot rebuild (windowed), no selection to restore, no new request.
    await setScrollTop(page, 150 * 44);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-151]"))', 'name row gs-opt-151 rendered before close', 4000);
    await settle(page, 140);
    const beforeClose = await snap(page);
    const beforeCloseWindow = windowCheck(beforeClose, NAME_HITS);
    const callsBefore = (await flowBrief(page)).allSearchCalls;
    const scrollBeforeClose = beforeClose.scrollTop;
    await pressKey(page, 'Escape', 'Escape', 27);
    await mustWait(page, '!document.querySelector("[data-gs-overlay]")', 'name done closed by Escape', 4000);
    await sleep(180);
    await realClick(page, '#gs-trigger');
    await mustWait(page, 'Boolean(document.querySelector("[data-gs-overlay]")) && document.activeElement?.id === "gs-input"', 'reopened completed name record', 5000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 304 个结果"', 'restored name summary 找到 304 个结果', 5000);
    await settle(page, 180);
    const restored = await snap(page);
    const restoredWindow = windowCheck(restored, NAME_HITS);
    const flowAfter = await flowBrief(page);
    await shot(page, '18-name-restored-done.png');
    check('name restore (completed): reopened record rebuilds from data as a window (25 rows at scrollTop 6600), keeps 找到 304 个结果, scrollTop and focus, no selected row and no new _search request',
      noSelection(beforeClose) && beforeCloseWindow.ok && beforeCloseWindow.expected.indices.length === 25
        && restored.overlayOpen === true && restored.inputValue === 'result' && restored.activeTab === '名称' && restored.state === 'results' && restored.summary === '找到 304 个结果'
        && scrollBeforeClose === 150 * 44 && Math.abs(restored.scrollTop - scrollBeforeClose) <= 1 && restoredWindow.ok && restored.rowCount === restoredWindow.expected.indices.length && restored.rowCount <= 26 && restored.listHeight === (NAME_HITS * 44) + 'px'
        && restored.rows.some((row) => row.id === 'gs-opt-151' && row.dataGsPath === 'result-150.txt')
        && noSelection(restored)
        && restored.moreHidden === true && restored.footHidden === false && restored.footText === 'Enter 搜索 · Esc 关闭' && restored.focus === 'gs-input'
        && flowAfter.allSearchCalls === callsBefore && flowAfter.requests.length === 1 && flowAfter.requests[0].completed === true && flowAfter.requests[0].done === true,
      { restored: { inputValue: restored.inputValue, activeTab: restored.activeTab, state: restored.state, summary: restored.summary, scrollTop: restored.scrollTop, scrollBeforeClose, rowCount: restored.rowCount, window: restoredWindow.expected, selectedId: restored.selectedId, active: restored.active, hasActiveDescendant: restored.hasActiveDescendant, moreHidden: restored.moreHidden, focus: restored.focus }, flow: { callsBefore, callsAfter: flowAfter.allSearchCalls, requests: flowAfter.requests.length } });

    // interrupted name restore (no selected row to restore; the window grows by one row when the loading row hides).
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await page.evaluate('window.__flow.set({ pauseAtHits: 30, cutAfterHits: null })');
    await typeQuery(page, 'result');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 30', 'name paused again after 30 hits', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 30 个结果"', 'name streaming summary 2');
    await settle(page, 120);
    await setScrollTop(page, 500);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-6]"))', 'name interrupted window rows rendered', 4000);
    await settle(page, 140);
    const before = await snap(page);
    const beforeWindow = windowCheck(before, 30);
    const callsBeforeInterrupted = (await flowBrief(page)).allSearchCalls;
    await pressKey(page, 'Escape', 'Escape', 27);
    await mustWait(page, '!document.querySelector("[data-gs-overlay]")', 'name interrupted closed by Escape', 4000);
    await sleep(200);
    const closedFlow = await flowBrief(page);
    await realClick(page, '#gs-trigger');
    await mustWait(page, 'Boolean(document.querySelector("[data-gs-overlay]")) && document.activeElement?.id === "gs-input"', 'reopened interrupted name record', 5000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 30 个结果"', 'restored interrupted name summary', 5000);
    await settle(page, 180);
    const restored2 = await snap(page);
    const restored2Window = windowCheck(restored2, 30);
    const flowAfter2 = await flowBrief(page);
    await shot(page, '19-name-restored-interrupted.png');
    check('name restore (interrupted): 已找到 30 个结果 without loading row; scrollTop 500, window grows from 24 to 25 rows when the loading row hides, no selected row, focus restored; no new request',
      before.selectedId === null && before.active === null && before.hasActiveDescendant === false && before.scrollTop === 500 && beforeWindow.ok && beforeWindow.expected.indices.length === 24
        && closedFlow.requests[0].aborted === true && closedFlow.requests[0].deliveredAtAbort === 30
        && restored2.overlayOpen === true && restored2.inputValue === 'result' && restored2.activeTab === '名称' && restored2.state === 'results' && restored2.summary === '已找到 30 个结果'
        && restored2.scrollTop === 500 && restored2Window.ok && restored2Window.expected.indices.length === 25 && restored2.rowCount === restored2Window.expected.indices.length && restored2.rowCount <= 30 && restored2.listHeight === (30 * 44) + 'px'
        && noSelection(restored2)
        && restored2.rows.some((row) => row.id === 'gs-opt-6') && !restored2.rows.some((row) => row.id === 'gs-opt-5')
        && restored2.moreHidden === true && restored2.footHidden === false && restored2.footText === 'Enter 搜索 · Esc 关闭' && restored2.focus === 'gs-input'
        && flowAfter2.allSearchCalls === callsBeforeInterrupted && flowAfter2.requests.length === 1,
      { before: { selectedId: before.selectedId, active: before.active, hasActiveDescendant: before.hasActiveDescendant, scrollTop: before.scrollTop, window: beforeWindow.expected, rowCount: before.rowCount }, closed: { aborted: closedFlow.requests[0].aborted, deliveredAtAbort: closedFlow.requests[0].deliveredAtAbort }, restored: { summary: restored2.summary, scrollTop: restored2.scrollTop, window: restored2Window.expected, rowCount: restored2.rowCount, selectedId: restored2.selectedId, active: restored2.active, hasActiveDescendant: restored2.hasActiveDescendant, moreHidden: restored2.moreHidden, focus: restored2.focus }, flow: { callsBefore: callsBeforeInterrupted, callsAfter: flowAfter2.allSearchCalls, requests: flowAfter2.requests.length } });

    // parent-directory locate from a windowed name row (unchanged behavior).
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'result');
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 304 个结果" && document.querySelector(".gs-more-wrap")?.hidden === true', 'name done for parent locate', 12000);
    await settle(page, 140);
    await realClick(page, '.gs-dir[data-gs-path="result"]');
    await mustWait(page, '!document.querySelector("[data-gs-overlay]") && Boolean(document.querySelector(".dir-row.is-return"))', 'name folder click locates parent row', 8000);
    await sleep(300);
    const locate = await page.evaluate('(() => { const row = document.querySelector(".dir-row.is-return"); const r = row ? row.getBoundingClientRect() : null; return { overlayClosed: !document.querySelector("[data-gs-overlay]"), name: row ? (row.dataset.name || row.dataset.file || null) : null, inView: Boolean(r) && r.top >= 0 && r.bottom <= innerHeight, record: sessionStorage.getItem("mirador:dir-return") }; })()');
    await shot(page, '20-name-parent-locate.png');
    check('name scope parent locate: clicking the folder row closes the overlay and locates/highlights result/ in the parent directory (unchanged)',
      locate.overlayClosed === true && locate.name === 'result' && locate.inView === true,
      locate);

    data.nameScope = {
      streaming: { summary: stream.summary, rowCount: stream.rowCount, window: streamWindow.expected, listHeight: stream.listHeight, footText: stream.footText, firstRows: stream.rows.slice(0, 3).map((row) => ({ id: row.id, cls: row.className, icon: row.icon, path: row.pathText, marks: row.pathMarks, label: row.ariaLabel, title: row.title, dataPath: row.dataGsPath, href: row.href, h: row.h, borderBottom: row.borderBottom })) },
      done: { summary: doneTop.summary, rowCount: doneTop.rowCount, window: doneTopWindow.expected, listHeight: doneTop.listHeight, domTop: doneTop.dom, domMid: mid.dom, domBottom: bottom.dom, midWindow: midWindow.expected, bottomWindow: bottomWindow.expected, midRow: midRow && { id: midRow.id, path: midRow.pathText, label: midRow.ariaLabel }, tail: { row302: row302 && { cls: row302.className, path: row302.dataGsPath, text: row302.pathText, label: row302.ariaLabel }, row303: row303 && { path: row303.dataGsPath, href: row303.href }, row304: row304 && { path: row304.dataGsPath, text: row304.pathText, label: row304.ariaLabel, href: row304.href } } },
      restoredDone: { summary: restored.summary, scrollTop: restored.scrollTop, scrollBeforeClose, rowCount: restored.rowCount, window: restoredWindow.expected, selectedId: restored.selectedId, active: restored.active, calls: flowAfter.allSearchCalls },
      restoredInterrupted: { summary: restored2.summary, scrollTop: restored2.scrollTop, rowCount: restored2.rowCount, window: restored2Window.expected, selectedId: restored2.selectedId, active: restored2.active, beforeWindowRows: beforeWindow.expected.indices.length, calls: flowAfter2.allSearchCalls },
      parentLocate: locate,
    };
  });
}

// ---------- scenario 8: long name path window (12/160), long query (>160) keeps the first match whole, long row parent locate ----------
async function namePathScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'namewindowtoken');
    const typedFlow = await flowBrief(page);
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 1 && window.__flow.brief().requests[0]?.done === true && document.querySelector(".gs-summary")?.textContent === "找到 1 个结果" && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelectorAll(".gs-list [role=option]").length === 1', 'name long path done', 10000);
    await settle(page, 160);
    const longPath = await snap(page);
    const d = await nameRowDetails(page);
    await shot(page, '21-name-long-path-window.png');
    const tokenStart = NAME_PATH_PREFIX.length;
    const tokenEnd = tokenStart + NAME_PATH_TOKEN.length;
    const winStart = tokenStart - 12;
    const winEnd = winStart + 160;
    const expectedBefore = '…' + NAME_PATH_LONG_NAME.slice(winStart, tokenStart);
    const expectedAfter = NAME_PATH_LONG_NAME.slice(tokenEnd, winEnd) + '…';
    check('name long path window (desktop): 12 chars before the first match, 160-char window with leading/trailing …, mark visible inside the path, full path in title/aria/href',
      typedFlow.requests.length === 0 && longPath.summary === '找到 1 个结果' && longPath.rowCount === 1 && longPath.listHeight === '44px' && longPath.footHidden === false && longPath.footText === 'Enter 搜索 · Esc 关闭' && longPath.focus === 'gs-input' && longPath.activeDescendantCount === 0
        && d && d.rowClass.includes('gs-name-row') && d.icon === 'draft' && d.pathText.length === NAME_PATH_EXPECTED_TEXT_LEN && d.pathText.startsWith('…') && d.pathText.endsWith('…')
        && d.markText === NAME_PATH_TOKEN && d.markIndex === 13 && d.beforeMark === expectedBefore && d.afterMark === expectedAfter
        && d.title === NAME_PATH_LONG_NAME && d.ariaLabel === '打开 ' + NAME_PATH_LONG_NAME + ' 所在目录' && d.href === '/' && d.dataGsPath === NAME_PATH_LONG_NAME
        && d.markVisible === true && d.markFullyInsidePath === true && d.markRect.left >= d.pathRect.left - 1 && d.markRect.right <= d.pathRect.right + 1
        && d.overflow === 'hidden' && d.whiteSpace === 'nowrap' && d.textOverflow === 'ellipsis' && d.docScrollWidth <= d.innerWidth + 1,
      { snap: { summary: longPath.summary, rows: longPath.rowCount, listHeight: longPath.listHeight, footText: longPath.footText, selectedId: longPath.selectedId, active: longPath.active }, row: { pathText: d && d.pathText, pathLength: d && d.pathText.length, markText: d && d.markText, markIndex: d && d.markIndex, beforeMark: d && d.beforeMark, afterMark: d && d.afterMark, title: d && d.title, ariaLabel: d && d.ariaLabel, href: d && d.href, dataGsPath: d && d.dataGsPath, markVisible: d && d.markVisible, markFullyInsidePath: d && d.markFullyInsidePath, markRect: d && d.markRect, pathRect: d && d.pathRect } });

    // >160-char query in a name: the first match stays whole and the window extends past 160.
    await typeQuery(page, NAME_LONG_QUERY);
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.done === true && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelector(".gs-list .gs-name-row")?.getAttribute("data-gs-path") === ' + j(NAME_LONG_QUERY_NAME), 'name long query done', 10000);
    await settle(page, 160);
    const longQuery = await snap(page);
    const d2 = await nameRowDetails(page);
    await shot(page, '22-name-long-query-window.png');
    check('name long query (>160) window (desktop): first match kept whole and the window extends past 160; mark starts inside the visible path, title/aria/href hold the full path',
      longQuery.summary === '找到 1 个结果' && longQuery.rowCount === 1 && longQuery.listHeight === '44px' && longQuery.selectedId === null && longQuery.active === null && longQuery.hasActiveDescendant === false && longQuery.activeDescendantCount === 0
        && d2 && d2.pathText.length === NAME_LONG_QUERY_EXPECTED_TEXT_LEN && d2.pathText.startsWith('name-long-' + NAME_LONG_QUERY) && d2.pathText.endsWith('…') && !d2.pathText.startsWith('…')
        && d2.markText === NAME_LONG_QUERY && d2.markText.length === NAME_LONG_QUERY.length && d2.markIndex === 10 && d2.beforeMark === 'name-long-' && d2.afterMark === '…'
        && d2.title === NAME_LONG_QUERY_NAME && d2.ariaLabel === '打开 ' + NAME_LONG_QUERY_NAME + ' 所在目录' && d2.href === '/' && d2.dataGsPath === NAME_LONG_QUERY_NAME
        && d2.markVisible === true && d2.markFullyInsidePath === false && d2.markRect.left >= d2.pathRect.left - 1 && d2.markRect.left < d2.pathRect.right - 5 && d2.markRect.right > d2.pathRect.right
        && d2.pathScrollWidth > d2.pathClientWidth && d2.docScrollWidth <= d2.innerWidth + 1
        && longQuery.rows.every((row) => row.isName),
      { snap: { summary: longQuery.summary, rows: longQuery.rowCount, listHeight: longQuery.listHeight, selectedId: longQuery.selectedId, active: longQuery.active }, row: { pathText: d2 && d2.pathText, pathLength: d2 && d2.pathText.length, markTextLength: d2 && d2.markText && d2.markText.length, markIndex: d2 && d2.markIndex, beforeMark: d2 && d2.beforeMark, afterMark: d2 && d2.afterMark, title: d2 && d2.title, href: d2 && d2.href, markVisible: d2 && d2.markVisible, markFullyInsidePath: d2 && d2.markFullyInsidePath, markRect: d2 && d2.markRect, pathRect: d2 && d2.pathRect, pathScrollWidth: d2 && d2.pathScrollWidth, pathClientWidth: d2 && d2.pathClientWidth } });

    // clicking the long-named row still locates it in its parent directory.
    await realClick(page, '.gs-name-row');
    await mustWait(page, '!document.querySelector("[data-gs-overlay]") && Boolean(document.querySelector(".dir-row.is-return"))', 'long row click locates parent row', 8000);
    await sleep(300);
    const locate = await page.evaluate('(() => { const row = document.querySelector(".dir-row.is-return"); const r = row ? row.getBoundingClientRect() : null; return { overlayClosed: !document.querySelector("[data-gs-overlay]"), name: row ? (row.dataset.name || row.dataset.file || null) : null, inView: Boolean(r) && r.top >= 0 && r.bottom <= innerHeight, record: sessionStorage.getItem("mirador:dir-return"), pathname: location.pathname }; })()');
    await shot(page, '23-name-long-parent-locate.png');
    check('name long row parent locate: clicking the long-named file row closes the overlay and returns to the parent directory with that file row highlighted',
      locate.overlayClosed === true && locate.name === NAME_LONG_QUERY_NAME && locate.inView === true && locate.record === null && locate.pathname === '/',
      locate);

    // mobile 390: the same 12/160 window with the mark visible and no horizontal overflow.
    await page.setViewport(390, 844);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'namewindowtoken');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests[0]?.done === true && document.querySelector(".gs-summary")?.textContent === "找到 1 个结果" && document.querySelector(".gs-list .gs-name-row")?.getAttribute("data-gs-path") === ' + j(NAME_PATH_LONG_NAME), 'mobile name long path done', 10000);
    await settle(page, 160);
    const mobilePath = await snap(page);
    const d3 = await nameRowDetails(page);
    await shot(page, '24-name-long-path-mobile.png');
    check('name long path window (mobile 390): same 12/160 window, mark visible, full-path title, no horizontal overflow',
      mobilePath.summary === '找到 1 个结果' && mobilePath.rowCount === 1 && mobilePath.listHeight === '48px' && mobilePath.footDisplay === 'none' && mobilePath.selectedId === null && mobilePath.active === null && mobilePath.activeDescendantCount === 0
        && d3 && d3.pathText.length === NAME_PATH_EXPECTED_TEXT_LEN && d3.markText === NAME_PATH_TOKEN && d3.markIndex === 13 && d3.beforeMark === expectedBefore && d3.afterMark === expectedAfter
        && d3.title === NAME_PATH_LONG_NAME && d3.ariaLabel === '打开 ' + NAME_PATH_LONG_NAME + ' 所在目录' && d3.href === '/' && d3.dataGsPath === NAME_PATH_LONG_NAME
        && d3.markVisible === true && d3.markFullyInsidePath === true && d3.rowRect.left >= -1 && d3.rowRect.right <= d3.innerWidth + 1
        && d3.docScrollWidth <= 390 && d3.bodyScrollWidth <= d3.bodyClientWidth + 1 && d3.listScrollWidth <= d3.listClientWidth + 1 && d3.overflow === 'hidden' && d3.textOverflow === 'ellipsis',
      { snap: { summary: mobilePath.summary, rows: mobilePath.rowCount, listHeight: mobilePath.listHeight, footDisplay: mobilePath.footDisplay }, row: { pathText: d3 && d3.pathText, markText: d3 && d3.markText, markIndex: d3 && d3.markIndex, title: d3 && d3.title, markVisible: d3 && d3.markVisible, markFullyInsidePath: d3 && d3.markFullyInsidePath, rowRect: d3 && d3.rowRect, markRect: d3 && d3.markRect, pathRect: d3 && d3.pathRect, docScrollWidth: d3 && d3.docScrollWidth, bodyScrollWidth: d3 && d3.bodyScrollWidth, bodyClientWidth: d3 && d3.bodyClientWidth, listScrollWidth: d3 && d3.listScrollWidth, listClientWidth: d3 && d3.listClientWidth } });

    // mobile >160-char query: first match kept whole and visible at the left; no overflow.
    await typeQuery(page, NAME_LONG_QUERY);
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.done === true && document.querySelector(".gs-list .gs-name-row")?.getAttribute("data-gs-path") === ' + j(NAME_LONG_QUERY_NAME), 'mobile name long query done', 10000);
    await settle(page, 160);
    const mobileLongQuery = await snap(page);
    const d4 = await nameRowDetails(page);
    await shot(page, '25-name-long-query-mobile.png');
    check('name long query (>160) window (mobile 390): first match kept whole and visible at the left, full-path title, no horizontal overflow',
      mobileLongQuery.summary === '找到 1 个结果' && mobileLongQuery.rowCount === 1 && mobileLongQuery.listHeight === '48px' && mobileLongQuery.selectedId === null && mobileLongQuery.active === null && mobileLongQuery.activeDescendantCount === 0
        && d4 && d4.pathText.length === NAME_LONG_QUERY_EXPECTED_TEXT_LEN && d4.pathText.startsWith('name-long-' + NAME_LONG_QUERY) && d4.pathText.endsWith('…')
        && d4.markText === NAME_LONG_QUERY && d4.markIndex === 10 && d4.beforeMark === 'name-long-' && d4.afterMark === '…'
        && d4.title === NAME_LONG_QUERY_NAME && d4.ariaLabel === '打开 ' + NAME_LONG_QUERY_NAME + ' 所在目录' && d4.href === '/' && d4.dataGsPath === NAME_LONG_QUERY_NAME
        && d4.markVisible === true && d4.markFullyInsidePath === false && d4.markRect.left >= d4.pathRect.left - 1 && d4.markRect.left < d4.pathRect.right - 5
        && d4.docScrollWidth <= 390 && d4.bodyScrollWidth <= d4.bodyClientWidth + 1 && d4.listScrollWidth <= d4.listClientWidth + 1,
      { snap: { summary: mobileLongQuery.summary, rows: mobileLongQuery.rowCount, listHeight: mobileLongQuery.listHeight }, row: { pathText: d4 && d4.pathText, pathLength: d4 && d4.pathText.length, markTextLength: d4 && d4.markText && d4.markText.length, markIndex: d4 && d4.markIndex, beforeMark: d4 && d4.beforeMark, afterMark: d4 && d4.afterMark, title: d4 && d4.title, markVisible: d4 && d4.markVisible, markFullyInsidePath: d4 && d4.markFullyInsidePath, markRect: d4 && d4.markRect, pathRect: d4 && d4.pathRect, docScrollWidth: d4 && d4.docScrollWidth, listScrollWidth: d4 && d4.listScrollWidth, listClientWidth: d4 && d4.listClientWidth } });

    data.namePath = {
      desktop: { longPath: { row: { pathText: d && d.pathText, pathLength: d && d.pathText.length, markText: d && d.markText, markIndex: d && d.markIndex, beforeMark: d && d.beforeMark, afterMark: d && d.afterMark, title: d && d.title, ariaLabel: d && d.ariaLabel, href: d && d.href, dataGsPath: d && d.dataGsPath, markVisible: d && d.markVisible, markFullyInsidePath: d && d.markFullyInsidePath, markRect: d && d.markRect, pathRect: d && d.pathRect }, rows: longPath.rowCount }, longQuery: { row: { pathText: d2 && d2.pathText, pathLength: d2 && d2.pathText.length, markTextLength: d2 && d2.markText && d2.markText.length, markIndex: d2 && d2.markIndex, beforeMark: d2 && d2.beforeMark, afterMark: d2 && d2.afterMark, title: d2 && d2.title, href: d2 && d2.href, markVisible: d2 && d2.markVisible, markFullyInsidePath: d2 && d2.markFullyInsidePath, markRect: d2 && d2.markRect, pathRect: d2 && d2.pathRect, pathScrollWidth: d2 && d2.pathScrollWidth, pathClientWidth: d2 && d2.pathClientWidth }, rows: longQuery.rowCount }, locate },
      mobile: { longPath: { row: { pathText: d3 && d3.pathText, markText: d3 && d3.markText, markIndex: d3 && d3.markIndex, title: d3 && d3.title, markVisible: d3 && d3.markVisible, markFullyInsidePath: d3 && d3.markFullyInsidePath, rowRect: d3 && d3.rowRect, markRect: d3 && d3.markRect, pathRect: d3 && d3.pathRect, docScrollWidth: d3 && d3.docScrollWidth }, rows: mobilePath.rowCount }, longQuery: { row: { pathText: d4 && d4.pathText, markTextLength: d4 && d4.markText && d4.markText.length, markIndex: d4 && d4.markIndex, title: d4 && d4.title, markVisible: d4 && d4.markVisible, markFullyInsidePath: d4 && d4.markFullyInsidePath, markRect: d4 && d4.markRect, pathRect: d4 && d4.pathRect, docScrollWidth: d4 && d4.docScrollWidth }, rows: mobileLongQuery.rowCount } },
      fixture: { longName: NAME_PATH_LONG_NAME, longNameLength: NAME_PATH_LONG_NAME.length, token: NAME_PATH_TOKEN, tokenStart: 100, longQueryLength: NAME_LONG_QUERY.length, longQueryName: NAME_LONG_QUERY_NAME, longQueryNameLength: NAME_LONG_QUERY_NAME.length, longQueryMatchStart: 10 },
    };
  });
}


// ---------- scenario 9: partial failure + retry (content) ----------
async function failureRetryScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    const noSelection = (s) => s.selectedId === null && s.active === null && s.hasActiveDescendant === false && s.selectedRowCount === 0 && s.activeDescendantCount === 0 && s.rows.every((row) => row.selected === 'false');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: 4 })');
    await typeQuery(page, 'needle');
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "results" && Boolean(document.querySelector(".gs-more-retry:not([hidden])")) && document.querySelector(".gs-summary")?.textContent === "已找到 4 条匹配"', 'partial failure row visible', 10000);
    await settle(page, 140);
    const failed = await snap(page);
    const failedFlow = await flowState(page);
    const failedReq = failedFlow.requests[0];
    const failedWindow = windowCheck(failed, 4);
    await shot(page, '26-partial-failure.png');
    check('partial failure (stream cut after 4 hits, no done): 4 rows kept as 已找到 4 条匹配 with bottom error icon + 搜索失败，请重试。 + 重试 (visible), no whole-block failure, no selected row',
      failed.state === 'results' && failed.summary === '已找到 4 条匹配' && failed.rowCount === 4 && failedWindow.ok && failed.listHeight === (4 * 44) + 'px'
        && failed.moreHidden === false && failed.moreStatusHidden === false && failed.moreStatusText === '搜索失败，请重试。' && failed.moreErrorIcon === true
        && failed.retryHidden === false && failed.retryText === '重试' && JSON.stringify(failed.moreVisibleButtons) === '["重试"]' && failed.spinner === 0
        && failed.stateBlocks === 0 && failed.failureBlock === false && noSelection(failed)
        && failed.footHidden === false && failed.footText === 'Enter 搜索 · Esc 关闭' && failed.oldHintCopy === false
        && failedReq.cut === true && failedReq.done === false && failedReq.deliveredHits === 4 && failedReq.linesSeen === 5 && failedReq.eventCounts.hit === 5 && failedFlow.requests.length === 1,
      { ui: { state: failed.state, summary: failed.summary, rowCount: failed.rowCount, window: failedWindow.expected, moreHidden: failed.moreHidden, moreStatusHidden: failed.moreStatusHidden, moreStatusText: failed.moreStatusText, moreErrorIcon: failed.moreErrorIcon, retryHidden: failed.retryHidden, retryText: failed.retryText, moreVisibleButtons: failed.moreVisibleButtons, spinner: failed.spinner, selectedId: failed.selectedId, active: failed.active, footText: failed.footText }, request: { cut: failedReq.cut, done: failedReq.done, deliveredHits: failedReq.deliveredHits, linesSeen: failedReq.linesSeen, eventCounts: failedReq.eventCounts } });

    await page.evaluate('window.__flow.set({ pauseAtHits: 0, cutAfterHits: null })');
    await realClick(page, '[data-gs-more-retry]');
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.paused === true && window.__flow.brief().requests[1]?.deliveredHits === 0', 'retry paused at zero hits', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 0 条匹配"', 'retry summary zero', 5000);
    await settle(page, 140);
    const retryStart = await snap(page);
    const retryFlow = await flowBrief(page);
    const retryReq = retryFlow.requests[1];
    await shot(page, '27-retry-streaming.png');
    check('retry: rows/list clear, count returns to 已找到 0 条匹配, loading row returns and a new same-query/same-scope request starts from zero',
      retryStart.state === 'results' && retryStart.summary === '已找到 0 条匹配' && retryStart.rowCount === 0 && retryStart.listHeight === '0px' && retryStart.moreHidden === false
        && retryStart.moreStatusText === '正在搜索…' && retryStart.spinner === 1 && retryStart.retryHidden === true && noSelection(retryStart)
        && retryReq.id === 2 && retryReq.query === 'needle' && retryReq.scope === 'content' && retryReq.paused === true && retryReq.deliveredHits === 0
        && retryFlow.requests.length === 2 && retryFlow.requests[0].cut === true && retryFlow.requests[0].done === false,
      { ui: { state: retryStart.state, summary: retryStart.summary, rowCount: retryStart.rowCount, listHeight: retryStart.listHeight, moreHidden: retryStart.moreHidden, moreStatusText: retryStart.moreStatusText, spinner: retryStart.spinner }, request: { id: retryReq.id, query: retryReq.query, scope: retryReq.scope, paused: retryReq.paused, deliveredHits: retryReq.deliveredHits }, requests: retryFlow.requests.length });

    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'retry completes 60', 12000);
    await settle(page, 160);
    const retryDone = await snap(page);
    const retryDoneFlow = await flowBrief(page);
    const retryDoneWindow = windowCheck(retryDone, 60);
    await shot(page, '28-retry-done.png');
    check('retry completes: 找到 60 条匹配, windowed rows render from the same data order (row 60 = a-30.txt line 2), loading hides, new request done',
      retryDone.state === 'results' && retryDone.summary === '找到 60 条匹配' && retryDone.listHeight === (60 * 44) + 'px' && retryDone.moreHidden === true && retryDone.spinner === 0
        && retryDoneWindow.ok && noSelection(retryDone)
        && retryDoneFlow.requests.length === 2 && retryDoneFlow.requests[1].done === true && retryDoneFlow.requests[1].deliveredHits === 60 && retryDoneFlow.requests[1].completed === true,
      { summary: retryDone.summary, rowCount: retryDone.rowCount, window: retryDoneWindow.expected, listHeight: retryDone.listHeight, rows: retryDone.rows.map((row) => row.ariaLabel), req: { done: retryDoneFlow.requests[1].done, deliveredHits: retryDoneFlow.requests[1].deliveredHits } });

    data.failureRetry = {
      failure: { summary: failed.summary, rowCount: failed.rowCount, window: failedWindow.expected, statusText: failed.moreStatusText, retry: failed.retryText, moreErrorIcon: failed.moreErrorIcon, footText: failed.footText, request: { cut: failedReq.cut, done: failedReq.done, deliveredHits: failedReq.deliveredHits, linesSeen: failedReq.linesSeen } },
      retryStart: { summary: retryStart.summary, rowCount: retryStart.rowCount, listHeight: retryStart.listHeight, request: { id: retryReq.id, query: retryReq.query, scope: retryReq.scope, deliveredHits: retryReq.deliveredHits } },
      retryDone: { summary: retryDone.summary, window: retryDoneWindow.expected, listHeight: retryDone.listHeight, request: { id: retryDoneFlow.requests[1].id, done: retryDoneFlow.requests[1].done, deliveredHits: retryDoneFlow.requests[1].deliveredHits } },
    };
  });
}

// ---------- scenario 10: zero hits / no-results / whole-block failure + retry (small root); 0-hit in-flight switch keeps nothing; settled 0-hit page restores ----------
async function zeroScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverSmall);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: 0, cutAfterHits: null })');
    await typeQuery(page, 'zzz-no-match-zzz');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 0', 'zero-hit stream paused before lines', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 0 条匹配"', 'zero streaming summary', 5000);
    await settle(page, 140);
    const zeroStream = await snap(page);
    await shot(page, '33-zero-streaming.png');
    check('zero-hit stream: 已找到 0 条匹配 + loading row; no no-results copy, no rows, no whole-block state',
      zeroStream.state === 'results' && zeroStream.summary === '已找到 0 条匹配' && zeroStream.rowCount === 0 && zeroStream.listHeight === '0px' && zeroStream.moreHidden === false && zeroStream.moreStatusHidden === false
        && zeroStream.moreStatusText === '正在搜索…' && zeroStream.spinner === 1 && zeroStream.retryHidden === true && zeroStream.noResultsCopy === false && zeroStream.stateBlocks === 0 && zeroStream.loadingBlocks === 0 && zeroStream.footHidden === false
        && zeroStream.selectedId === null && zeroStream.active === null && zeroStream.hasActiveDescendant === false,
      { state: zeroStream.state, summary: zeroStream.summary, rowCount: zeroStream.rowCount, moreHidden: zeroStream.moreHidden, moreStatusText: zeroStream.moreStatusText, spinner: zeroStream.spinner, noResultsCopy: zeroStream.noResultsCopy, stateBlocks: zeroStream.stateBlocks, loadingBlocks: zeroStream.loadingBlocks, footHidden: zeroStream.footHidden });

    // 0-hit stream in flight has no content to keep: switching to 名称 aborts at 0, caches no content page, and switching back shows the content empty state (no loading, no request).
    await clickTab(page, 'name');
    await settle(page, 160);
    const inflightName = await snap(page);
    const inflightNameFlow = await flowBrief(page);
    await shot(page, '73-zero-inflight-switch-empty.png');
    await clickTab(page, 'content');
    await settle(page, 160);
    const inflightBack = await snap(page);
    const inflightBackFlow = await flowBrief(page);
    check('a 0-hit stream in flight has nothing to keep: switching away aborts it at 0 with no content page cached, the target 名称 is empty with the draft; switching back shows the content empty state (no loading, no rows, no new request)',
      inflightNameFlow.requests.length === 1 && inflightNameFlow.requests[0].aborted === true && inflightNameFlow.requests[0].deliveredAtAbort === 0 && inflightNameFlow.requests[0].done === false
        && inflightName.activeTab === '名称' && inflightName.state === 'empty' && inflightName.inputValue === 'zzz-no-match-zzz' && inflightName.rowCount === 0 && inflightName.summary === null && inflightName.footHidden === true
        && inflightBack.overlayOpen === true && inflightBack.activeTab === '内容' && inflightBack.activeTabScope === 'content' && inflightBack.inputValue === 'zzz-no-match-zzz' && inflightBack.state === 'empty' && inflightBack.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件内容。'
        && inflightBack.rowCount === 0 && inflightBack.summary === null && inflightBack.moreHidden === null && inflightBack.footHidden === true && inflightBack.listHeight === null && inflightBack.focus === 'gs-input'
        && inflightBack.selectedId === null && inflightBack.active === null && inflightBack.hasActiveDescendant === false
        && inflightBackFlow.requests.length === 1 && inflightBackFlow.requests[0].aborted === true && inflightBackFlow.requests[0].deliveredHits === 0 && inflightBackFlow.requests[0].done === false && inflightBackFlow.allSearchCalls === 1,
      { inflightName: { activeTab: inflightName.activeTab, state: inflightName.state, input: inflightName.inputValue, rows: inflightName.rowCount, request: { aborted: inflightNameFlow.requests[0].aborted, deliveredAtAbort: inflightNameFlow.requests[0].deliveredAtAbort, done: inflightNameFlow.requests[0].done } }, inflightBack: { activeTab: inflightBack.activeTab, state: inflightBack.state, text: inflightBack.stateText, input: inflightBack.inputValue, rows: inflightBack.rowCount, summary: inflightBack.summary, footHidden: inflightBack.footHidden, focus: inflightBack.focus }, requests: inflightBackFlow.requests.length });

    // Enter from the empty content tab starts a fresh 0-hit stream; its settled no-results page is then cached.
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.paused === true && window.__flow.brief().requests[1]?.deliveredHits === 0', 'zero-hit content restarted paused at 0', 8000);
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "no-results" && window.__flow.brief().requests[1]?.done === true', 'zero-hit content done', 8000);
    await settle(page, 140);
    const zeroDone = await snap(page);
    const zeroDoneFlow = await flowBrief(page);
    await shot(page, '34-zero-no-results.png');
    // Switching to 名称 alone starts nothing: no cached 名称 page for this query -> the 名称 empty state with the draft kept; Enter runs the name search.
    await clickTab(page, 'name');
    await settle(page, 160);
    const nameTab = await snap(page);
    const nameTabFlow = await flowBrief(page);
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests.length === 3 && window.__flow.brief().requests[2]?.done === true && document.querySelector(".gs-results")?.dataset.state === "no-results" && document.querySelector(".gs-state-text")?.textContent === "没有找到匹配的文件或目录。"', 'name no-results done', 8000);
    await settle(page, 140);
    const nameNo = await snap(page);
    const nameNoFlow = await flowBrief(page);
    await shot(page, '35-name-no-results.png');
    check('zero-hit completion: content shows 没有找到匹配的内容。 and name shows 没有找到匹配的文件或目录。 with foot hidden and no summary/loading row (switching to 名称 shows its empty state; Enter runs the name search)',
      zeroDone.state === 'no-results' && zeroDone.stateText === '没有找到匹配的内容。' && zeroDone.noResultsCopy === true && zeroDone.footHidden === true && zeroDone.summary === null && zeroDone.moreHidden === null
        && zeroDoneFlow.requests.length === 2 && zeroDoneFlow.requests[1].query === 'zzz-no-match-zzz' && zeroDoneFlow.requests[1].scope === 'content' && zeroDoneFlow.requests[1].done === true && zeroDoneFlow.requests[1].deliveredHits === 0
        && nameTab.activeTab === '名称' && nameTab.state === 'empty' && nameTab.stateText === '输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。' && nameTab.rowCount === 0 && nameTab.summary === null && nameTab.footHidden === true && nameTabFlow.requests.length === 2 && nameTabFlow.requests[1].done === true
        && nameNo.state === 'no-results' && nameNo.stateText === '没有找到匹配的文件或目录。' && nameNo.noResultsCopy === true && nameNo.footHidden === true && nameNo.summary === null && nameNo.moreHidden === null && nameNo.activeTab === '名称'
        && nameNoFlow.requests.length === 3 && nameNoFlow.requests[2].query === 'zzz-no-match-zzz' && nameNoFlow.requests[2].scope === 'name' && nameNoFlow.requests[2].done === true,
      { content: { state: zeroDone.state, text: zeroDone.stateText, footHidden: zeroDone.footHidden, summary: zeroDone.summary, moreHidden: zeroDone.moreHidden, requests: zeroDoneFlow.requests.length }, nameTab: { activeTab: nameTab.activeTab, state: nameTab.state, text: nameTab.stateText, requests: nameTabFlow.requests.length }, name: { state: nameNo.state, text: nameNo.stateText, footHidden: nameNo.footHidden, summary: nameNo.summary, requests: nameNoFlow.requests.length } });

    // Switching back to 内容 with the same query restores its cached settled no-results page (0 hits are still a saved page); no request.
    await clickTab(page, 'content');
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "no-results" && document.querySelector(".gs-state-text")?.textContent === "没有找到匹配的内容。" && document.querySelector(".gs-tab.is-active")?.textContent === "内容"', 'content no-results restored from cache', 6000);
    await settle(page, 160);
    const contentNoRestored = await snap(page);
    const contentNoRestoredFlow = await flowBrief(page);
    check('a settled 0-hit page is cached like any settled page: switching back to 内容 with the same query restores 没有找到匹配的内容。 (no summary, foot hidden, no request, no loading), while the 名称 no-results page stays cached too',
      contentNoRestored.overlayOpen === true && contentNoRestored.activeTab === '内容' && contentNoRestored.inputValue === 'zzz-no-match-zzz' && contentNoRestored.state === 'no-results' && contentNoRestored.stateText === '没有找到匹配的内容。' && contentNoRestored.noResultsCopy === true
        && contentNoRestored.rowCount === 0 && contentNoRestored.summary === null && contentNoRestored.moreHidden === null && contentNoRestored.footHidden === true && contentNoRestored.focus === 'gs-input'
        && contentNoRestoredFlow.requests.length === 3 && contentNoRestoredFlow.allSearchCalls === 3 && contentNoRestoredFlow.requests[2].done === true && contentNoRestoredFlow.requests[1].done === true,
      { restored: { activeTab: contentNoRestored.activeTab, state: contentNoRestored.state, text: contentNoRestored.stateText, input: contentNoRestored.inputValue, rows: contentNoRestored.rowCount, summary: contentNoRestored.summary, footHidden: contentNoRestored.footHidden, focus: contentNoRestored.focus }, requests: contentNoRestoredFlow.requests.length, allSearchCalls: contentNoRestoredFlow.allSearchCalls });

    // type a failing query and submit: cut before any hit -> whole-block failure.
    await typeQuery(page, 'qqq-zero-fail-qqq');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: 0 })');
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "failure" && Boolean(document.querySelector("[data-gs-retry]"))', 'zero-hit failure state', 8000);
    await settle(page, 160);
    const fail = await snap(page);
    const failFlow = await flowBrief(page);
    const failReq = failFlow.requests[failFlow.requests.length - 1];
    await shot(page, '36-zero-failure.png');
    const failOk = fail.state === 'failure' && fail.stateText === '搜索失败，请重试。' && fail.failureBlock === true && fail.stateBlocks === 1 && fail.errorRetryVisible === true && fail.errorRetry === '重试'
      && fail.rowCount === 0 && fail.moreHidden === null && fail.spinner === 0 && fail.footHidden === true
      && failReq.query === 'qqq-zero-fail-qqq' && failReq.scope === 'content' && failReq.cut === true && failReq.done === false && failReq.deliveredHits === 0;
    const beforeRetry = failFlow.requests.length;
    await page.evaluate('window.__flow.set({ pauseAtHits: 0, cutAfterHits: null })');
    await realClick(page, '[data-gs-retry]');
    await mustWait(page, 'window.__flow.brief().requests.length === ' + (beforeRetry + 1) + ' && window.__flow.brief().requests[' + beforeRetry + ']?.paused === true && window.__flow.brief().requests[' + beforeRetry + ']?.deliveredHits === 0', 'zero-hit retry paused at 0', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 0 条匹配"', 'zero-hit retry streaming summary', 5000);
    await settle(page, 160);
    const retryStream = await snap(page);
    const retryFlow = await flowBrief(page);
    const retryReq = retryFlow.requests[beforeRetry];
    await shot(page, '37-zero-retry-streaming.png');
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "no-results" && window.__flow.brief().requests[' + beforeRetry + ']?.done === true', 'zero-hit retry done', 8000);
    await settle(page, 140);
    const retryDone = await snap(page);
    const retryDoneFlow = await flowBrief(page);
    await shot(page, '38-zero-retry-done.png');
    check('zero-hit failure: whole-block 搜索失败，请重试。/重试; retry restarts from 已找到 0 条匹配 + loading row and completes to the content no-results copy',
      failOk && retryStream.state === 'results' && retryStream.summary === '已找到 0 条匹配' && retryStream.rowCount === 0 && retryStream.listHeight === '0px' && retryStream.moreHidden === false && retryStream.spinner === 1
        && retryReq.query === 'qqq-zero-fail-qqq' && retryReq.scope === 'content' && retryReq.paused === true && retryReq.deliveredHits === 0 && retryReq.id > failReq.id
        && retryDone.state === 'no-results' && retryDone.stateText === '没有找到匹配的内容。' && retryDoneFlow.requests[beforeRetry].done === true,
      { fail: { state: fail.state, text: fail.stateText, failureBlock: fail.failureBlock, stateBlocks: fail.stateBlocks, errorRetry: fail.errorRetry, errorRetryVisible: fail.errorRetryVisible, rowCount: fail.rowCount, moreHidden: fail.moreHidden, footHidden: fail.footHidden }, failReq: { query: failReq.query, scope: failReq.scope, cut: failReq.cut, done: failReq.done, deliveredHits: failReq.deliveredHits }, retryStream: { state: retryStream.state, summary: retryStream.summary, rowCount: retryStream.rowCount, moreHidden: retryStream.moreHidden, spinner: retryStream.spinner }, retryReq: { id: retryReq.id, query: retryReq.query, scope: retryReq.scope, paused: retryReq.paused, deliveredHits: retryReq.deliveredHits }, retryDone: { state: retryDone.state, text: retryDone.stateText, done: retryDoneFlow.requests[beforeRetry].done } });

    data.zero = {
      streaming: { summary: zeroStream.summary, rowCount: zeroStream.rowCount, moreHidden: zeroStream.moreHidden, spinner: zeroStream.spinner, noResultsCopy: zeroStream.noResultsCopy },
      inflightSwitch: { nameEmpty: { activeTab: inflightName.activeTab, state: inflightName.state, input: inflightName.inputValue, rows: inflightName.rowCount, request: { aborted: inflightNameFlow.requests[0].aborted, deliveredAtAbort: inflightNameFlow.requests[0].deliveredAtAbort, done: inflightNameFlow.requests[0].done } }, backEmpty: { activeTab: inflightBack.activeTab, state: inflightBack.state, text: inflightBack.stateText, input: inflightBack.inputValue, rows: inflightBack.rowCount, summary: inflightBack.summary, footHidden: inflightBack.footHidden, focus: inflightBack.focus }, requests: inflightBackFlow.requests.length },
      contentDone: { state: zeroDone.state, text: zeroDone.stateText, footHidden: zeroDone.footHidden, requests: zeroDoneFlow.requests.length },
      nameTabBeforeEnter: { activeTab: nameTab.activeTab, state: nameTab.state, text: nameTab.stateText, requests: nameTabFlow.requests.length },
      nameDone: { state: nameNo.state, text: nameNo.stateText, footHidden: nameNo.footHidden, requests: nameNoFlow.requests.length },
      contentNoRestored: { activeTab: contentNoRestored.activeTab, state: contentNoRestored.state, text: contentNoRestored.stateText, input: contentNoRestored.inputValue, rows: contentNoRestored.rowCount, summary: contentNoRestored.summary, footHidden: contentNoRestored.footHidden, requests: contentNoRestoredFlow.requests.length },
      failure: { state: fail.state, text: fail.stateText, retry: fail.errorRetry, rowCount: fail.rowCount, moreHidden: fail.moreHidden, footHidden: fail.footHidden, request: { query: failReq.query, scope: failReq.scope, cut: failReq.cut, done: failReq.done, deliveredHits: failReq.deliveredHits } },
      retryStart: { state: retryStream.state, summary: retryStream.summary, rowCount: retryStream.rowCount, request: { id: retryReq.id, query: retryReq.query, scope: retryReq.scope, deliveredHits: retryReq.deliveredHits } },
      retryDone: { state: retryDone.state, text: retryDone.stateText, done: retryDoneFlow.requests[beforeRetry].done },
    };
  });
}

// ---------- scenario 11: click a row (no keyboard selection) -> interrupt + navigate + source range highlight + restore ----------
async function clickInterruptScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: 5, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 5', 'click scenario paused after 5 hits', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 5 条匹配" && document.querySelectorAll(".gs-list [role=option]").length === 5', 'click scenario 5 rows', 6000);
    await settle(page, 140);
    const before = await snap(page);
    const beforeWindow = windowCheck(before, 5);
    const targetRow = before.rows.find((row) => row.id === 'gs-opt-3');
    const callsBeforeClick = (await flowBrief(page)).allSearchCalls;
    // The rows are click-only: click gs-opt-3 (a-02.txt line 1) directly, with no keyboard selection first.
    await clickAt(page, await pointOf(page, '#gs-opt-3'));
    await mustWait(page, 'location.pathname === "/a-02.txt" && location.hash === "#L1C1-6"', 'navigated to /a-02.txt#L1C1-6', 10000);
    await mustWait(page, 'document.querySelectorAll(".source-target-match").length === 1', 'source match highlight present', 8000);
    await sleep(450);
    const live = await flowState(page);
    const archive = await page.evaluate('window.__flow.readArchive()');
    const abortedReq = live.requests[0];
    await sleep(250);
    const liveAfter = await flowState(page);
    const closed = await page.evaluate('!document.querySelector("[data-gs-overlay]")');
    await shot(page, '29-source-range-highlight.png');
    const highlight = await page.evaluate('(() => { const card = document.querySelector(".content-card")?.getBoundingClientRect(); const mark = document.querySelector(".source-target-match"); const mr = mark?.getBoundingClientRect(); const band = document.querySelector(".source-target-line")?.getBoundingClientRect(); const anchor = document.getElementById("L1")?.getBoundingClientRect(); return { pathname: location.pathname, hash: location.hash, matches: document.querySelectorAll(".source-target-match").length, bands: document.querySelectorAll(".source-target-line").length, markH: mr ? Math.round(mr.height) : 0, markW: mr ? Math.round(mr.width) : 0, bandH: band ? Math.round(band.height) : 0, anchorH: anchor ? Math.round(anchor.height) : 0, markVisible: Boolean(mr && card) && mr.top >= card.top && mr.bottom <= card.bottom, bandAligned: Boolean(band && anchor) ? Math.abs(band.top - anchor.top) <= 1 : false, markAligned: Boolean(mr && anchor) ? Math.abs(mr.top - anchor.top) <= 1 : false, pageText: document.querySelector(".content-card") ? document.querySelector(".content-card").textContent : "" }; })()');
    check('click interrupt: a real click on row gs-opt-3 (a-02.txt line 1) — with no keyboard selection — closes the overlay, navigates to /a-02.txt#L1C1-6, aborts the fetch signal, cancels the reader and delivers no further hits',
      before.selectedId === null && before.active === null && before.hasActiveDescendant === false && before.selectedRowCount === 0 && before.activeDescendantCount === 0 && before.rows.every((row) => row.selected === 'false') && beforeWindow.ok
        && targetRow && targetRow.href === '/a-02.txt#L1C1-6' && targetRow.ariaLabel === '打开 a-02.txt 第 1 行'
        && closed && highlight.pathname === '/a-02.txt' && highlight.hash === '#L1C1-6' && abortedReq.aborted === true && abortedReq.abortAt !== null && abortedReq.abortAt > abortedReq.startedAt
        && abortedReq.readerCancelled === true && abortedReq.cut === false && abortedReq.done === false && abortedReq.deliveredHits === 5 && abortedReq.deliveredAtAbort === 5
        && liveAfter.requests[0].deliveredHits === 5 && liveAfter.allSearchCalls === 1 && liveAfter.requests.length === 1 && liveAfter.allSearchCalls === callsBeforeClick,
      { before: { selectedId: before.selectedId, active: before.active, hasActiveDescendant: before.hasActiveDescendant, selectedRowCount: before.selectedRowCount, window: beforeWindow.expected, target: targetRow && { id: targetRow.id, href: targetRow.href, label: targetRow.ariaLabel } }, closed, pathname: highlight.pathname, hash: highlight.hash, abortedReq: { aborted: abortedReq.aborted, abortAt: abortedReq.abortAt, startedAt: abortedReq.startedAt, deliveredHits: abortedReq.deliveredHits, deliveredAtAbort: abortedReq.deliveredAtAbort, readerCancelled: abortedReq.readerCancelled, cut: abortedReq.cut, done: abortedReq.done, eventCounts: abortedReq.eventCounts }, afterWait: liveAfter.requests[0] ? liveAfter.requests[0].deliveredHits : null, archiveSavedAt: archive ? archive.savedAt : null });
    check('jump target: source page shows the 21px match box and 21px row band for #L1C1-6, aligned with the #L1 line anchor; page text contains the clicked line',
      highlight.matches === 1 && highlight.bands === 1 && highlight.markH === 21 && highlight.markW > 0 && highlight.bandH === 21 && highlight.anchorH === 21
        && highlight.markVisible === true && highlight.bandAligned === true && highlight.markAligned === true && highlight.pageText.includes('needle first line of a-02.txt'),
      highlight);

    const health = await rawStream(serverMain.url + '/_search?__mirador=search&q=needle&scope=content');
    const healthHits = health.events.filter((e) => e.type === 'hit').length;
    const healthDone = health.events.find((e) => e.type === 'done') || null;
    data.healthAfterAbort = { status: health.status, hits: healthHits, done: healthDone, wallMs: health.wallMs, firstHitMs: health.firstHitMs, abortAt: abortedReq.abortAt };
    check('server health after abort: a subsequent unprobed stream still completes with 60 hits + done',
      health.status === 200 && healthHits === 60 && Boolean(healthDone) && healthDone.stop === 'complete' && healthDone.scannedFiles === MAIN_FILE_COUNT,
      data.healthAfterAbort);

    const beforeReopen = await flowBrief(page);
    await installProbe(page);
    await page.evaluate('window.__flow.clearArchive()');
    await realClick(page, '#gs-trigger');
    await mustWait(page, 'Boolean(document.querySelector("[data-gs-overlay]")) && document.activeElement?.id === "gs-input"', 'reopened after jump', 5000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 5 条匹配"', 'restored interrupted summary', 5000);
    await settle(page, 180);
    const restored = await snap(page);
    const restoredWindow = windowCheck(restored, 5);
    const flowAfter = await flowBrief(page);
    await shot(page, '30-restored-after-click-jump.png');
    check('restore after jump (content): reopened interrupted record has 5 rows, 已找到 5 条匹配, no loading row, no selected row and no aria-activedescendant, same scrollTop and focus; no new _search request',
      restored.overlayOpen === true && restored.inputValue === 'needle' && restored.activeTab === '内容' && restored.activeTabScope === 'content' && restored.state === 'results' && restored.summary === '已找到 5 条匹配'
        && restored.rowCount === 5 && restoredWindow.ok && restored.listHeight === (5 * 44) + 'px'
        && restored.selectedId === null && restored.active === null && restored.hasActiveDescendant === false && restored.selectedRowCount === 0 && restored.activeDescendantCount === 0 && restored.rows.every((row) => row.selected === 'false')
        && restored.rows.some((row) => row.id === 'gs-opt-3' && row.href === '/a-02.txt#L1C1-6')
        && Math.abs(restored.scrollTop - before.scrollTop) <= 1 && restored.moreHidden === true && restored.footHidden === false && restored.footText === 'Enter 搜索 · Esc 关闭' && restored.focus === 'gs-input'
        && flowAfter.allSearchCalls === beforeReopen.allSearchCalls && flowAfter.requests.length === beforeReopen.requests.length && flowAfter.requests[0].aborted === true,
      { restored: { summary: restored.summary, rowCount: restored.rowCount, window: restoredWindow.expected, selectedId: restored.selectedId, active: restored.active, hasActiveDescendant: restored.hasActiveDescendant, selectedRowCount: restored.selectedRowCount, scrollTop: restored.scrollTop, beforeScrollTop: before.scrollTop, moreHidden: restored.moreHidden, footText: restored.footText, focus: restored.focus }, before: { selectedId: before.selectedId, scrollTop: before.scrollTop, window: beforeWindow.expected }, flow: { callsBefore: beforeReopen.allSearchCalls, callsAfter: flowAfter.allSearchCalls, requestsBefore: beforeReopen.requests.length, requestsAfter: flowAfter.requests.length } });

    data.interrupt = {
      targetHref: '/a-02.txt#L1C1-6',
      abort: { aborted: abortedReq.aborted, abortAt: abortedReq.abortAt, startedAt: abortedReq.startedAt, deliveredHits: abortedReq.deliveredHits, deliveredAtAbort: abortedReq.deliveredAtAbort, readerCancelled: abortedReq.readerCancelled, cut: abortedReq.cut, done: abortedReq.done, eventCounts: abortedReq.eventCounts },
      highlight,
      before: { selectedId: before.selectedId, active: before.active, hasActiveDescendant: before.hasActiveDescendant, selectedRowCount: before.selectedRowCount, scrollTop: before.scrollTop, window: beforeWindow.expected },
      restored: { summary: restored.summary, rowCount: restored.rowCount, window: restoredWindow.expected, selectedId: restored.selectedId, active: restored.active, hasActiveDescendant: restored.hasActiveDescendant, scrollTop: restored.scrollTop, calls: flowAfter.allSearchCalls, requests: flowAfter.requests.length },
    };
  });
}

// ---------- scenario 12: interrupted content restore with scroll (no selected row; window grows by one row) ----------
async function interruptedScrollRestoreScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    const noSelection = (s) => s.selectedId === null && s.active === null && s.hasActiveDescendant === false && s.selectedRowCount === 0 && s.activeDescendantCount === 0 && s.rows.every((row) => row.selected === 'false');
    await page.evaluate('window.__flow.set({ pauseAtHits: 35, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 35', 'paused after 35 hits', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 35 条匹配"', 'summary 已找到 35 条匹配', 5000);
    await settle(page, 140);
    const preSelect = await snap(page);
    const preSelectWindow = windowCheck(preSelect, 35);
    await setScrollTop(page, 300);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-1]")) && Boolean(document.querySelector(".gs-list [id=gs-opt-25]"))', 'interrupted window rows rendered', 4000);
    await settle(page, 140);
    const before = await snap(page);
    const beforeWindow = windowCheck(before, 35);
    const callsBefore = (await flowBrief(page)).allSearchCalls;
    await pressKey(page, 'Escape', 'Escape', 27);
    await mustWait(page, '!document.querySelector("[data-gs-overlay]")', 'interrupted content closed by Escape', 4000);
    await sleep(200);
    const closedFlow = await flowBrief(page);
    await realClick(page, '#gs-trigger');
    await mustWait(page, 'Boolean(document.querySelector("[data-gs-overlay]")) && document.activeElement?.id === "gs-input"', 'reopened interrupted content record', 5000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 35 条匹配"', 'restored interrupted content summary', 5000);
    await settle(page, 180);
    const restored = await snap(page);
    const restoredWindow = windowCheck(restored, 35);
    const flowAfter = await flowBrief(page);
    await shot(page, '31-restored-interrupted-scroll.png');
    check('restore (interrupted content, scroll): no selected row before or after; 已找到 35 条匹配 with no loading row; scrollTop 300; window grows from 25 to 26 rows when the loading row hides; no new request',
      noSelection(preSelect) && preSelectWindow.ok && preSelect.scrollTop === 0
        && noSelection(before) && before.scrollTop === 300 && beforeWindow.ok && beforeWindow.expected.indices.length === 25
        && closedFlow.requests[0].aborted === true && closedFlow.requests[0].deliveredAtAbort === 35
        && restored.overlayOpen === true && restored.inputValue === 'needle' && restored.activeTab === '内容' && restored.state === 'results' && restored.summary === '已找到 35 条匹配'
        && restored.scrollTop === 300 && restoredWindow.ok && restoredWindow.expected.indices.length === 26 && restored.rowCount === restoredWindow.expected.indices.length && restored.rowCount <= 27 && restored.listHeight === (35 * 44) + 'px'
        && noSelection(restored)
        && restored.rows.some((row) => row.id === 'gs-opt-1') && restored.rows.some((row) => row.id === 'gs-opt-26') && !restored.rows.some((row) => row.id === 'gs-opt-27')
        && restored.moreHidden === true && restored.footHidden === false && restored.footText === 'Enter 搜索 · Esc 关闭' && restored.focus === 'gs-input'
        && flowAfter.allSearchCalls === callsBefore && flowAfter.requests.length === 1,
      { preSelect: { selectedId: preSelect.selectedId, active: preSelect.active, hasActiveDescendant: preSelect.hasActiveDescendant, window: preSelectWindow.expected, rowCount: preSelect.rowCount }, before: { selectedId: before.selectedId, active: before.active, hasActiveDescendant: before.hasActiveDescendant, scrollTop: before.scrollTop, window: beforeWindow.expected, rowCount: before.rowCount }, closed: { aborted: closedFlow.requests[0].aborted, deliveredAtAbort: closedFlow.requests[0].deliveredAtAbort }, restored: { summary: restored.summary, scrollTop: restored.scrollTop, window: restoredWindow.expected, rowCount: restored.rowCount, selectedId: restored.selectedId, active: restored.active, hasActiveDescendant: restored.hasActiveDescendant, moreHidden: restored.moreHidden, footText: restored.footText, focus: restored.focus }, flow: { callsBefore, callsAfter: flowAfter.allSearchCalls, requests: flowAfter.requests.length } });

    data.interruptedRestore = {
      preSelect: { selectedId: preSelect.selectedId, active: preSelect.active, hasActiveDescendant: preSelect.hasActiveDescendant, window: preSelectWindow.expected, rowCount: preSelect.rowCount },
      before: { selectedId: before.selectedId, active: before.active, hasActiveDescendant: before.hasActiveDescendant, scrollTop: before.scrollTop, window: beforeWindow.expected, rowCount: before.rowCount },
      restored: { summary: restored.summary, scrollTop: restored.scrollTop, selectedId: restored.selectedId, active: restored.active, hasActiveDescendant: restored.hasActiveDescendant, window: restoredWindow.expected, rowCount: restored.rowCount, renderedIds: restored.rows.map((row) => row.id), calls: flowAfter.allSearchCalls, requests: flowAfter.requests.length },
    };
  });
}

// ---------- scenario 13: completed content restore with scroll (no selected row) ----------
async function completedScrollRestoreScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    const noSelection = (s) => s.selectedId === null && s.active === null && s.hasActiveDescendant === false && s.selectedRowCount === 0 && s.activeDescendantCount === 0 && s.rows.every((row) => row.selected === 'false');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'completed content search', 12000);
    await settle(page, 150);
    const donePre = await snap(page);
    const donePreWindow = windowCheck(donePre, 60);
    await setScrollTop(page, 500);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-6]"))', 'row gs-opt-6 rendered after scroll', 4000);
    await settle(page, 140);
    const before = await snap(page);
    const beforeWindow = windowCheck(before, 60);
    const callsBefore = (await flowBrief(page)).allSearchCalls;
    await pressKey(page, 'Escape', 'Escape', 27);
    await mustWait(page, '!document.querySelector("[data-gs-overlay]")', 'completed content closed by Escape', 4000);
    await sleep(180);
    await realClick(page, '#gs-trigger');
    await mustWait(page, 'Boolean(document.querySelector("[data-gs-overlay]")) && document.activeElement?.id === "gs-input"', 'reopened completed content record', 5000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配"', 'restored completed content summary', 5000);
    await settle(page, 180);
    const restored = await snap(page);
    const restoredWindow = windowCheck(restored, 60);
    const flowAfter = await flowBrief(page);
    await shot(page, '32-restored-completed-scroll.png');
    check('restore (completed content): reopened record shows 找到 60 条匹配, window at scrollTop 500 (25 rows), no selected row/aria-activedescendant, focus restored, no loading row and no new _search request',
      noSelection(donePre) && donePre.scrollTop === 0 && donePreWindow.ok && donePreWindow.expected.indices.length === 19
        && noSelection(before) && before.scrollTop === 500 && beforeWindow.ok && beforeWindow.expected.indices.length === 25
        && restored.overlayOpen === true && restored.inputValue === 'needle' && restored.activeTab === '内容' && restored.state === 'results' && restored.summary === '找到 60 条匹配'
        && Math.abs(restored.scrollTop - 500) <= 1 && restoredWindow.ok && restoredWindow.expected.indices.length === 25 && restored.rowCount === restoredWindow.expected.indices.length && restored.rowCount <= 26 && restored.listHeight === (60 * 44) + 'px'
        && noSelection(restored)
        && restored.rows.some((row) => row.id === 'gs-opt-6') && !restored.rows.some((row) => row.id === 'gs-opt-1') && !restored.rows.some((row) => row.id === 'gs-opt-5')
        && restored.moreHidden === true && restored.footHidden === false && restored.footText === 'Enter 搜索 · Esc 关闭' && restored.focus === 'gs-input'
        && flowAfter.allSearchCalls === callsBefore && flowAfter.requests.length === 1,
      { donePre: { selectedId: donePre.selectedId, active: donePre.active, hasActiveDescendant: donePre.hasActiveDescendant, window: donePreWindow.expected, rowCount: donePre.rowCount }, before: { selectedId: before.selectedId, active: before.active, hasActiveDescendant: before.hasActiveDescendant, scrollTop: before.scrollTop, window: beforeWindow.expected, rowCount: before.rowCount }, restored: { summary: restored.summary, scrollTop: restored.scrollTop, window: restoredWindow.expected, rowCount: restored.rowCount, selectedId: restored.selectedId, active: restored.active, hasActiveDescendant: restored.hasActiveDescendant, moreHidden: restored.moreHidden, footText: restored.footText, focus: restored.focus }, flow: { callsBefore, callsAfter: flowAfter.allSearchCalls, requests: flowAfter.requests.length } });

    data.completedRestore = {
      donePre: { selectedId: donePre.selectedId, active: donePre.active, hasActiveDescendant: donePre.hasActiveDescendant, window: donePreWindow.expected, rowCount: donePre.rowCount },
      before: { selectedId: before.selectedId, active: before.active, hasActiveDescendant: before.hasActiveDescendant, scrollTop: before.scrollTop, window: beforeWindow.expected, rowCount: before.rowCount },
      restored: { summary: restored.summary, scrollTop: restored.scrollTop, window: restoredWindow.expected, rowCount: restored.rowCount, selectedId: restored.selectedId, active: restored.active, hasActiveDescendant: restored.hasActiveDescendant, calls: flowAfter.allSearchCalls, requests: flowAfter.requests.length },
    };
  });
}


// ---------- scenario 12: fixed three-column flat layout (desktop 220/56/16, mobile 104/40/8) ----------
const COLS_EXPR = '(() => { const list = document.querySelector(".gs-list"); const listCs = getComputedStyle(list); const rows = Array.from(document.querySelectorAll(".gs-flat-row")); const row = rows[0]; const rowCs = getComputedStyle(row); const rowRect = row.getBoundingClientRect(); const snippetEls = rows.map((r) => r.querySelector(".gs-snippet")); const snippetRects = snippetEls.map((el) => { const b = el.getBoundingClientRect(); return { left: +b.left.toFixed(2), right: +b.right.toFixed(2), width: +b.width.toFixed(2) }; }); const files = rows.map((r) => r.querySelector(".gs-file-name")); const lines = rows.map((r) => r.querySelector(".gs-line-number")); const fileRects = files.map((el) => { const b = el.getBoundingClientRect(); return { left: +b.left.toFixed(2), right: +b.right.toFixed(2), width: +b.width.toFixed(2) }; }); const lineRects = lines.map((el) => { const b = el.getBoundingClientRect(); return { left: +b.left.toFixed(2), right: +b.right.toFixed(2), width: +b.width.toFixed(2) }; }); const meta = row.querySelector(".gs-meta"); const firstFileCs = getComputedStyle(files[0]); const firstLineCs = getComputedStyle(lines[0]); const snippetCs = getComputedStyle(snippetEls[0]); const bodyCs = getComputedStyle(document.body); return { rowH: listCs.getPropertyValue("--gs-flat-row-h").trim(), fileCol: listCs.getPropertyValue("--gs-flat-file-col").trim(), lineCol: listCs.getPropertyValue("--gs-flat-line-col").trim(), gapCol: listCs.getPropertyValue("--gs-flat-col-gap").trim(), gridTemplateColumns: rowCs.gridTemplateColumns, columnGap: rowCs.columnGap, metaDisplay: meta ? getComputedStyle(meta).display : null, rowRect: { left: +rowRect.left.toFixed(2), right: +rowRect.right.toFixed(2), width: +rowRect.width.toFixed(2) }, snippetRects, fileRects, lineRects, bodyFont: bodyCs.fontFamily, snippet: { textOverflow: snippetCs.textOverflow, whiteSpace: snippetCs.whiteSpace, overflow: snippetCs.overflow, fontSize: snippetCs.fontSize, lineHeight: snippetCs.lineHeight, fontFamily: snippetCs.fontFamily }, fileNameStyle: { textAlign: firstFileCs.textAlign, textOverflow: firstFileCs.textOverflow, whiteSpace: firstFileCs.whiteSpace, overflow: firstFileCs.overflow }, lineNumberStyle: { textAlign: firstLineCs.textAlign, fontVariantNumeric: firstLineCs.fontVariantNumeric, overflow: firstLineCs.overflow, whiteSpace: firstLineCs.whiteSpace }, fileTruncation: files.map((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, truncated: el.scrollWidth > el.clientWidth + 1, title: el.closest("a") ? el.closest("a").getAttribute("title") : "", text: el.textContent })), lineFit: lines.map((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, fits: el.scrollWidth <= el.clientWidth + 1, text: el.textContent })), rowLabels: rows.map((r) => r.getAttribute("aria-label")), rowHrefs: rows.map((r) => r.getAttribute("href")), rowTitles: rows.map((r) => r.getAttribute("title")), rowHeights: rows.map((r) => Math.round(r.getBoundingClientRect().height)), rowSelected: rows.map((r) => r.getAttribute("aria-selected")), selectedId: document.querySelector(".gs-item[aria-selected=true]") ? document.querySelector(".gs-item[aria-selected=true]").id : null, active: document.getElementById("gs-input") ? document.getElementById("gs-input").getAttribute("aria-activedescendant") : null, rowCount: rows.length, listHeight: list.style.height, docScrollWidth: document.documentElement.scrollWidth, innerWidth, bodyScrollWidth: document.body.scrollWidth, listClientWidth: list.clientWidth, listScrollWidth: list.scrollWidth }; })()';

function columnSummary(cols) {
  const spreadOf = (values) => Math.max(...values) - Math.min(...values);
  const tracks = cols.gridTemplateColumns.split(' ').map((token) => token.trim()).filter(Boolean);
  return {
    tracks,
    fileWidths: cols.fileRects.map((rect) => rect.width),
    lineWidths: cols.lineRects.map((rect) => rect.width),
    snippetWidths: cols.snippetRects.map((rect) => rect.width),
    fileSpread: Math.round(spreadOf(cols.fileRects.map((rect) => rect.left)) * 100) / 100,
    lineSpread: Math.round(spreadOf(cols.lineRects.map((rect) => rect.left)) * 100) / 100,
    snippetSpread: Math.round(spreadOf(cols.snippetRects.map((rect) => rect.width)) * 100) / 100,
    gapSnippetToFile: cols.fileRects.map((rect, i) => Math.round((rect.left - cols.snippetRects[i].right) * 100) / 100),
    gapFileToLine: cols.lineRects.map((rect, i) => Math.round((rect.left - cols.fileRects[i].right) * 100) / 100),
    padLeft: Math.round((cols.snippetRects[0].left - cols.rowRect.left) * 100) / 100,
    padRight: Math.round((cols.rowRect.right - cols.lineRects[0].right) * 100) / 100,
    rowH: cols.rowH, fileCol: cols.fileCol, lineCol: cols.lineCol, gapCol: cols.gapCol,
    gridTemplateColumns: cols.gridTemplateColumns, columnGap: cols.columnGap, metaDisplay: cols.metaDisplay,
    snippet: cols.snippet, fileNameStyle: cols.fileNameStyle, lineNumberStyle: cols.lineNumberStyle, bodyFont: cols.bodyFont,
    fileTruncation: cols.fileTruncation, lineFit: cols.lineFit,
  };
}

// ---------- scenario 14: rows over --max-preview (locate:false; click opens lightweight page at top) ----------
async function maxPreviewScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverOver);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'overlimit');
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 3 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelectorAll(".gs-list [role=option]").length === 3', 'over-limit rows done', 10000);
    await settle(page, 140);
    const rows = await snap(page);
    await shot(page, '39-locate-false-rows.png');
    const [over1, over3, small] = rows.rows;
    check('--max-preview=300 rows: oversized.txt rows carry locate:false aria/title copy (仅打开文件 / 文件过大，仅打开文件) and a plain file href without #L; small.txt row keeps #L1C1-9 with 第 1 行 copy',
      rows.summary === '找到 3 条匹配' && rows.rowCount === 3 && rows.listHeight === (3 * 44) + 'px'
        && over1.href === '/oversized.txt' && !over1.href.includes('#') && !over1.href.includes('?raw') && over1.ariaLabel === '打开 oversized.txt（仅打开文件）' && over1.title === 'oversized.txt（文件过大，仅打开文件）' && over1.fileName === 'oversized.txt' && over1.lineNumber === '1' && JSON.stringify(over1.snippetMarks) === '["overlimit"]'
        && over3.href === '/oversized.txt' && over3.ariaLabel === '打开 oversized.txt（仅打开文件）' && over3.title === 'oversized.txt（文件过大，仅打开文件）' && over3.lineNumber === '3'
        && small.href === '/small.txt#L1C1-9' && small.ariaLabel === '打开 small.txt 第 1 行' && small.title === 'small.txt' && small.fileName === 'small.txt' && small.lineNumber === '1' && small.snippetText === 'overlimit small line' && JSON.stringify(small.snippetMarks) === '["overlimit"]'
        && rows.selectedId === null && rows.active === null && rows.hasActiveDescendant === false && rows.selectedRowCount === 0 && rows.footText === 'Enter 搜索 · Esc 关闭',
      { rows: rows.rows.map((row) => ({ id: row.id, href: row.href, label: row.ariaLabel, title: row.title, file: row.fileName, line: row.lineNumber, snippet: row.snippetText, marks: row.snippetMarks })), selectedId: rows.selectedId, active: rows.active, footText: rows.footText });

    await realClick(page, '#gs-opt-1');
    await mustWait(page, 'location.pathname === "/oversized.txt" && location.hash === "" && !document.querySelector("[data-gs-overlay]")', 'oversized row opens /oversized.txt without hash', 10000);
    await mustWait(page, 'Boolean(document.querySelector("[data-source-lite]"))', 'lightweight source page rendered', 8000);
    await sleep(400);
    const lite = await page.evaluate('(() => { const card = document.querySelector(".content-card"); const notice = document.querySelector(".source-lite-notice"); return { pathname: location.pathname, hash: location.hash, overlayClosed: !document.querySelector("[data-gs-overlay]"), lite: Boolean(document.querySelector("[data-source-lite]")), notice: notice ? notice.textContent : "", matches: document.querySelectorAll(".source-target-match").length, bands: document.querySelectorAll(".source-target-line").length, gutterAnchors: document.querySelectorAll(".gutter a").length, cardScrollTop: card ? Math.round(card.scrollTop) : -1, sourceWrap: Boolean(document.querySelector(".source-wrap")) }; })()');
    await shot(page, '40-locate-false-lightweight-top.png');
    check('over --max-preview click: opens /oversized.txt with no hash, lightweight source page (data-source-lite=1 + notice) at the top, no range highlight and no #L anchors',
      lite.pathname === '/oversized.txt' && lite.hash === '' && lite.overlayClosed === true && lite.lite === true && lite.sourceWrap === true
        && lite.notice.includes('轻量源码模式') && lite.notice.includes('文件超过预览上限')
        && lite.matches === 0 && lite.bands === 0 && lite.gutterAnchors === 0 && lite.cardScrollTop === 0,
      lite);

    // small (locatable) row still opens the source page at the matched line with a 21px range highlight.
    await freshPage(page, serverOver);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'overlimit');
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 3 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'over-limit rows done again', 10000);
    await settle(page, 140);
    await realClick(page, '#gs-opt-3');
    await mustWait(page, 'location.pathname === "/small.txt" && location.hash === "#L1C1-9" && !document.querySelector("[data-gs-overlay]")', 'small row opens /small.txt#L1C1-9', 10000);
    await mustWait(page, 'document.querySelectorAll(".source-target-match").length === 1', 'small source match highlight', 8000);
    await sleep(400);
    const smallHighlight = await page.evaluate('(() => { const card = document.querySelector(".content-card")?.getBoundingClientRect(); const mark = document.querySelector(".source-target-match"); const mr = mark?.getBoundingClientRect(); const band = document.querySelector(".source-target-line")?.getBoundingClientRect(); const anchor = document.getElementById("L1")?.getBoundingClientRect(); return { pathname: location.pathname, hash: location.hash, matches: document.querySelectorAll(".source-target-match").length, bands: document.querySelectorAll(".source-target-line").length, markH: mr ? Math.round(mr.height) : 0, markW: mr ? Math.round(mr.width) : 0, bandH: band ? Math.round(band.height) : 0, anchorH: anchor ? Math.round(anchor.height) : 0, markVisible: Boolean(mr && card) && mr.top >= card.top && mr.bottom <= card.bottom, bandAligned: Boolean(band && anchor) ? Math.abs(band.top - anchor.top) <= 1 : false, markAligned: Boolean(mr && anchor) ? Math.abs(mr.top - anchor.top) <= 1 : false, pageText: document.querySelector(".content-card") ? document.querySelector(".content-card").textContent : "" }; })()');
    await shot(page, '41-locate-true-small-highlight.png');
    check('under --max-preview row click: opens /small.txt#L1C1-9 with the 21px match box and 21px row band aligned to #L1',
      smallHighlight.pathname === '/small.txt' && smallHighlight.hash === '#L1C1-9' && smallHighlight.matches === 1 && smallHighlight.bands === 1
        && smallHighlight.markH === 21 && smallHighlight.markW > 0 && smallHighlight.bandH === 21 && smallHighlight.anchorH === 21
        && smallHighlight.markVisible === true && smallHighlight.bandAligned === true && smallHighlight.markAligned === true && smallHighlight.pageText.includes('overlimit small line'),
      smallHighlight);

    data.maxPreviewUi = {
      rows: rows.rows.map((row) => ({ id: row.id, href: row.href, label: row.ariaLabel, title: row.title, file: row.fileName, line: row.lineNumber })),
      lightweight: lite,
      smallHighlight,
    };
  });
}

// ---------- scenario 15: fixed three-column flat layout (desktop 220/56/16, mobile 104/40/8) — no selected row ----------
async function fixedColumnsScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'coltoken');
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 4 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelectorAll(".gs-flat-row").length === 4', 'fixed columns desktop done', 12000);
    await settle(page, 160);
    const cols = await page.evaluate(COLS_EXPR);
    const sum = columnSummary(cols);
    const snapCols = await snap(page);
    await shot(page, '47-fixed-columns-desktop.png');
    const expectedLabels = ['打开 ' + COL_SHORT_NAME + ' 第 1 行', '打开 ' + COL_SHORT_NAME + ' 第 250 行', '打开 ' + COL_SHORT_NAME + ' 第 1000 行', '打开 ' + COL_LONG_NAME + ' 第 1 行'];
    const expectedHrefs = ['/' + COL_SHORT_NAME + '#L1C1-8', '/' + COL_SHORT_NAME + '#L250C1-8', '/' + COL_SHORT_NAME + '#L1000C1-8', '/' + COL_LONG_NAME + '#L1C1-8'];
    const geometrySame = (a, b) => JSON.stringify(a.fileRects) === JSON.stringify(b.fileRects) && JSON.stringify(a.lineRects) === JSON.stringify(b.lineRects) && JSON.stringify(a.snippetRects) === JSON.stringify(b.snippetRects) && a.gridTemplateColumns === b.gridTemplateColumns && a.rowH === b.rowH;
    const desktopOk = sum.rowH === '44px' && cols.fileCol === '220px' && cols.lineCol === '56px' && cols.gapCol === '16px'
      && sum.tracks.length === 3 && sum.tracks[1] === '220px' && sum.tracks[2] === '56px'
      && sum.fileWidths.every((w) => Math.abs(w - 220) <= 1) && sum.lineWidths.every((w) => Math.abs(w - 56) <= 1)
      && sum.fileSpread <= 0.5 && sum.lineSpread <= 0.5 && sum.snippetSpread <= 0.5 && sum.snippetWidths.every((w) => w > 300)
      && sum.columnGap === '16px' && sum.gapSnippetToFile.every((g) => Math.abs(g - 16) <= 1) && sum.gapFileToLine.every((g) => Math.abs(g - 16) <= 1) && Math.abs(sum.padRight - 16) <= 1 && Math.abs(sum.padLeft - 18) <= 1
      && sum.metaDisplay === 'contents'
      && sum.snippet.textOverflow === 'ellipsis' && sum.snippet.whiteSpace === 'nowrap' && sum.snippet.overflow === 'hidden' && sum.snippet.fontSize === '13px' && sum.snippet.lineHeight === '20px' && sum.snippet.fontFamily === sum.bodyFont
      && sum.fileNameStyle.textAlign === 'right' && sum.fileNameStyle.textOverflow === 'ellipsis' && sum.fileNameStyle.whiteSpace === 'nowrap' && sum.fileNameStyle.overflow === 'hidden'
      && sum.lineNumberStyle.textAlign === 'right' && sum.lineNumberStyle.fontVariantNumeric === 'tabular-nums' && sum.lineNumberStyle.overflow === 'hidden' && sum.lineNumberStyle.whiteSpace === 'nowrap'
      && sum.fileTruncation[0].truncated === false && sum.fileTruncation[1].truncated === false && sum.fileTruncation[2].truncated === false && sum.fileTruncation[3].truncated === true
      && sum.fileTruncation[3].title === COL_LONG_NAME && sum.fileTruncation[0].title === COL_SHORT_NAME
      && sum.lineFit.every((item) => item.fits === true) && sum.lineFit.map((item) => item.text).join(',') === '1,250,1000,1'
      && JSON.stringify(cols.rowLabels) === JSON.stringify(expectedLabels) && JSON.stringify(cols.rowHrefs) === JSON.stringify(expectedHrefs) && JSON.stringify(cols.rowTitles) === JSON.stringify([COL_SHORT_NAME, COL_SHORT_NAME, COL_SHORT_NAME, COL_LONG_NAME])
      && cols.rowHeights.every((h) => h === 44) && cols.rowSelected.every((value) => value === 'false') && cols.selectedId === null && cols.active === null
      && cols.rowCount === 4 && cols.listHeight === (4 * 44) + 'px'
      && snapCols.hasActiveDescendant === false && snapCols.selectedRowCount === 0 && snapCols.activeDescendantCount === 0 && snapCols.footText === 'Enter 搜索 · Esc 关闭';
    check('fixed columns (desktop 1440): 3 tracks 1fr / 220px / 56px with 16px gaps, .gs-meta display:contents, snippet in plain 13/20 ellipsis, file name right-aligned ellipsis, line number right-aligned tabular; same column edges for short/long names and lines 1/250/1000 (long name truncated, title = full path)',
      desktopOk,
      { columns: sum, labels: cols.rowLabels, hrefs: cols.rowHrefs, titles: cols.rowTitles, selectedId: cols.selectedId, active: cols.active, rowSelected: cols.rowSelected, footText: snapCols.footText });

    // ArrowDown / ArrowUp must not select a row and must not change any column geometry or row background.
    const rowBgsBefore = snapCols.rowBgs;
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await settle(page, 160);
    const colsDown = await page.evaluate(COLS_EXPR);
    const sumDown = columnSummary(colsDown);
    const snapDown = await snap(page);
    await pressKey(page, 'ArrowUp', 'ArrowUp', 38);
    await settle(page, 160);
    const colsUp = await page.evaluate(COLS_EXPR);
    const snapUp = await snap(page);
    check('ArrowDown/ArrowUp never select a row and change no column geometry — no aria-activedescendant, no aria-selected=true, idle row backgrounds, identical file/line/snippet rects and grid tracks on desktop',
      colsDown.selectedId === null && colsDown.active === null && colsDown.rowSelected.every((value) => value === 'false')
        && snapDown.hasActiveDescendant === false && snapDown.selectedRowCount === 0 && snapDown.activeDescendantCount === 0 && snapDown.focus === 'gs-input'
        && JSON.stringify(snapDown.rowBgs) === JSON.stringify(rowBgsBefore) && new Set(snapDown.rowBgs).size === 1
        && geometrySame(cols, colsDown) && sumDown.fileWidths.every((w) => Math.abs(w - 220) <= 1) && sumDown.lineWidths.every((w) => Math.abs(w - 56) <= 1)
        && colsUp.selectedId === null && colsUp.active === null && colsUp.rowSelected.every((value) => value === 'false')
        && snapUp.hasActiveDescendant === false && snapUp.selectedRowCount === 0 && snapUp.focus === 'gs-input' && JSON.stringify(snapUp.rowBgs) === JSON.stringify(rowBgsBefore)
        && geometrySame(cols, colsUp) && snapUp.rows.length === 4,
      { before: { rowBgs: rowBgsBefore, fileRects: cols.fileRects, lineRects: cols.lineRects, snippetRects: cols.snippetRects }, afterDown: { selectedId: colsDown.selectedId, active: colsDown.active, rowSelected: colsDown.rowSelected, hasActiveDescendant: snapDown.hasActiveDescendant, selectedRowCount: snapDown.selectedRowCount, focus: snapDown.focus, rowBgs: snapDown.rowBgs, geometrySame: geometrySame(cols, colsDown) }, afterUp: { selectedId: colsUp.selectedId, active: colsUp.active, rowSelected: colsUp.rowSelected, hasActiveDescendant: snapUp.hasActiveDescendant, selectedRowCount: snapUp.selectedRowCount, focus: snapUp.focus, rowBgs: snapUp.rowBgs, geometrySame: geometrySame(cols, colsUp) } });

    // mobile: 390x844 -> 104px / 40px / 8px, 48px rows, no overflow, same fixed edges, no selection.
    await page.setViewport(390, 844);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'coltoken');
    await pressEnter(page);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 4 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelectorAll(".gs-flat-row").length === 4', 'fixed columns mobile done', 12000);
    await settle(page, 160);
    const mcols = await page.evaluate(COLS_EXPR);
    const msum = columnSummary(mcols);
    const snapM = await snap(page);
    await shot(page, '48-fixed-columns-mobile.png');
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await settle(page, 160);
    const mcolsDown = await page.evaluate(COLS_EXPR);
    const snapMDown = await snap(page);
    const mobileOk = msum.rowH === '48px' && mcols.fileCol === '104px' && mcols.lineCol === '40px' && mcols.gapCol === '8px'
      && msum.tracks.length === 3 && msum.tracks[1] === '104px' && msum.tracks[2] === '40px'
      && msum.fileWidths.every((w) => Math.abs(w - 104) <= 1) && msum.lineWidths.every((w) => Math.abs(w - 40) <= 1)
      && msum.fileSpread <= 0.5 && msum.lineSpread <= 0.5 && msum.snippetSpread <= 0.5 && msum.snippetWidths.every((w) => w > 190)
      && msum.columnGap === '8px' && msum.gapSnippetToFile.every((g) => Math.abs(g - 8) <= 1) && msum.gapFileToLine.every((g) => Math.abs(g - 8) <= 1)
      && msum.metaDisplay === 'contents'
      && msum.fileNameStyle.textAlign === 'right' && msum.fileNameStyle.textOverflow === 'ellipsis' && msum.lineNumberStyle.textAlign === 'right' && msum.lineNumberStyle.fontVariantNumeric === 'tabular-nums'
      && msum.fileTruncation[0].truncated === false && msum.fileTruncation[3].truncated === true && msum.fileTruncation[3].title === COL_LONG_NAME
      && msum.lineFit.every((item) => item.fits === true) && mcols.rowHeights.every((h) => h === 48)
      && JSON.stringify(mcols.rowLabels) === JSON.stringify(expectedLabels) && JSON.stringify(mcols.rowHrefs) === JSON.stringify(expectedHrefs)
      && mcols.selectedId === null && mcols.active === null && mcols.rowSelected.every((value) => value === 'false')
      && snapM.hasActiveDescendant === false && snapM.selectedRowCount === 0 && snapM.activeDescendantCount === 0
      && mcols.docScrollWidth <= 390 && mcols.bodyScrollWidth <= 390 && mcols.listScrollWidth <= mcols.listClientWidth + 1
      && mcols.listHeight === (4 * 48) + 'px'
      && mcolsDown.selectedId === null && mcolsDown.active === null && mcolsDown.rowSelected.every((value) => value === 'false') && snapMDown.hasActiveDescendant === false && snapMDown.selectedRowCount === 0
      && geometrySame(mcols, mcolsDown);
    check('fixed columns (mobile 390): 3 tracks 1fr / 104px / 40px with 8px gaps, 48px rows, no horizontal overflow; long name truncated with full-path title, lines 1/250/1000 fit the 40px column, no selected row and no geometry change after ArrowDown',
      mobileOk,
      { columns: msum, labels: mcols.rowLabels, hrefs: mcols.rowHrefs, selectedId: mcols.selectedId, active: mcols.active, docScrollWidth: mcols.docScrollWidth, innerWidth: mcols.innerWidth, bodyScrollWidth: mcols.bodyScrollWidth, listScrollWidth: mcols.listScrollWidth, listClientWidth: mcols.listClientWidth, afterArrowDown: { selectedId: mcolsDown.selectedId, active: mcolsDown.active, hasActiveDescendant: snapMDown.hasActiveDescendant, selectedRowCount: snapMDown.selectedRowCount, geometrySame: geometrySame(mcols, mcolsDown) } });

    data.fixedColumns = {
      desktop: { columns: sum, labels: cols.rowLabels, hrefs: cols.rowHrefs, titles: cols.rowTitles, arrowKeys: { afterDown: { selectedId: colsDown.selectedId, active: colsDown.active, rowSelected: colsDown.rowSelected, hasActiveDescendant: snapDown.hasActiveDescendant, selectedRowCount: snapDown.selectedRowCount, focus: snapDown.focus, rowBgs: snapDown.rowBgs, geometrySame: geometrySame(cols, colsDown) }, afterUp: { selectedId: colsUp.selectedId, active: colsUp.active, rowSelected: colsUp.rowSelected, hasActiveDescendant: snapUp.hasActiveDescendant, selectedRowCount: snapUp.selectedRowCount, focus: snapUp.focus, rowBgs: snapUp.rowBgs, geometrySame: geometrySame(cols, colsUp) } } },
      mobile: { columns: msum, labels: mcols.rowLabels, hrefs: mcols.rowHrefs, afterArrowDown: { selectedId: mcolsDown.selectedId, active: mcolsDown.active, hasActiveDescendant: snapMDown.hasActiveDescendant, selectedRowCount: snapMDown.selectedRowCount, geometrySame: geometrySame(mcols, mcolsDown) } },
      fixture: { shortName: COL_SHORT_NAME, longName: COL_LONG_NAME, lineNumbers: COL_LINE_NOS, hits: COL_HITS },
    };
  });
}

// ---------- scenario 16: mobile 390 streaming ----------
async function mobileScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(390, 844);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: 2, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await pressEnter(page);
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 2', 'mobile paused 2 hits', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 2 条匹配" && document.querySelectorAll(".gs-list [role=option]").length === 2', 'mobile summary', 5000);
    await settle(page, 160);
    const mobile = await snap(page);
    const geom = await page.evaluate('(() => { const body = document.querySelector(".gs-body"); const list = document.querySelector(".gs-list"); const more = document.querySelector(".gs-more-wrap"); const dialog = document.querySelector(".gs-dialog"); const br = body.getBoundingClientRect(); const mr = more.getBoundingClientRect(); const dr = dialog.getBoundingClientRect(); return { innerWidth, innerHeight, docScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth, bodyScrollWidthInner: body.scrollWidth, bodyClientWidth: body.clientWidth, listClientWidth: list.clientWidth, listScrollWidth: list.scrollWidth, dialogLeft: dr.left, dialogRight: dr.right, dialogWidth: dr.width, dialogHeight: dr.height, moreRect: { top: mr.top, bottom: mr.bottom, height: mr.height }, bodyRect: { top: br.top, bottom: br.bottom, height: br.height }, footDisplay: document.querySelector(".gs-foot") ? getComputedStyle(document.querySelector(".gs-foot")).display : null }; })()');
    await shot(page, '49-mobile-streaming.png');
    check('mobile 390: content flat rows are 48px tall with snippet + file/line meta, bottom loading row visible, no horizontal overflow, no stop button, no selected row',
      mobile.summary === '已找到 2 条匹配' && mobile.rowH === 48 && mobile.rowCount === 2 && mobile.rows.every((row) => row.h === 48 && row.isFlat && row.borderBottom === '1px')
        && mobile.rows[0].topStyle === '0px' && mobile.rows[1].topStyle === '48px' && mobile.rows[0].fileName === 'a-01.txt' && mobile.rows[0].lineNumber === '1' && mobile.rows[1].lineNumber === '2'
        && mobile.listHeight === '96px' && mobile.moreHidden === false && mobile.spinner === 1 && mobile.moreStatusText === '正在搜索…' && mobile.stopButtons === 0 && mobile.paginationCopy === false && mobile.oldClasses.groups === 0
        && geom.moreRect.bottom <= geom.innerHeight + 1 && geom.moreRect.top >= geom.bodyRect.bottom - 1 && geom.bodyRect.height > 200
        && geom.docScrollWidth <= geom.innerWidth + 1 && geom.bodyScrollWidth <= geom.innerWidth + 1 && geom.bodyScrollWidthInner <= geom.bodyClientWidth + 1
        && geom.listScrollWidth <= geom.listClientWidth + 1 && geom.dialogLeft >= -1 && geom.dialogRight <= geom.innerWidth + 1 && geom.dialogWidth <= geom.innerWidth + 1
        && geom.dialogHeight <= geom.innerHeight + 1 && geom.footDisplay === 'none'
        && mobile.selectedId === null && mobile.active === null && mobile.hasActiveDescendant === false && mobile.selectedRowCount === 0 && mobile.activeDescendantCount === 0 && mobile.rows.every((row) => row.selected === 'false'),
      { snap: { summary: mobile.summary, rowH: mobile.rowH, rowCount: mobile.rowCount, rows: mobile.rows.map((row) => ({ id: row.id, top: row.topStyle, h: row.h, file: row.fileName, line: row.lineNumber, snippet: row.snippetText, marks: row.snippetMarks, label: row.ariaLabel, href: row.href })), listHeight: mobile.listHeight, moreHidden: mobile.moreHidden, spinner: mobile.spinner, moreStatusText: mobile.moreStatusText, stopButtons: mobile.stopButtons, selectedId: mobile.selectedId, active: mobile.active, hasActiveDescendant: mobile.hasActiveDescendant }, geom });
    data.mobile = { ...geom, rowH: mobile.rowH, rowCount: mobile.rowCount, summary: mobile.summary, listHeight: mobile.listHeight, selectedId: mobile.selectedId, active: mobile.active, hasActiveDescendant: mobile.hasActiveDescendant, rows: mobile.rows.map((row) => ({ id: row.id, top: row.topStyle, h: row.h, file: row.fileName, line: row.lineNumber, snippet: row.snippetText, label: row.ariaLabel, href: row.href })) };
  });
}


// ---------- final screenshot dimension check ----------
async function screenshotsCheck() {
  const meta = [];
  for (const name of screenshots) {
    const buffer = await readFile(join(here, name));
    meta.push({ file: name, width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), bytes: buffer.length });
  }
  const mobileMeta = meta.filter((m) => m.file.includes('mobile'));
  const desktopMeta = meta.filter((m) => !m.file.includes('mobile'));
  const mobileOk = mobileMeta.every((m) => m.width === 390 && m.height === 844);
  const desktopOk = desktopMeta.every((m) => m.width === 1440 && m.height === 900);
  data.screenshotMeta = meta;
  check('screenshots: ' + meta.length + ' PNGs — ' + desktopMeta.length + ' desktop 1440×900, ' + mobileMeta.length + ' mobile 390×844', meta.length === screenshots.length && desktopOk && mobileOk && mobileMeta.length === 5 && desktopMeta.length === 69, meta);
}

// ---------- run all checks ----------
let serverMain;
let serverSmall;
let serverOver;
let serverOverZero;
let browser;
const tmp = await mkdtemp(join(tmpdir(), 'mirador-line-search-evidence-'));
let repoInfo = { branch: '', head: '' };
try {
  repoInfo = {
    branch: execFileSync('git', ['branch', '--show-current'], { cwd: repoRoot }).toString().trim(),
    head: execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot }).toString().trim(),
  };
} catch { /* informational only */ }
try {
  const mainRoot = join(tmp, 'main-root');
  const smallRoot = join(tmp, 'small-root');
  const overRoot = join(tmp, 'over-root');
  await buildMainRoot(mainRoot);
  await buildSmallRoot(smallRoot);
  await buildOverRoot(overRoot);
  serverMain = await startServer({ root: mainRoot, unitName: 'line-main', noSettings: true });
  serverSmall = await startServer({ root: smallRoot, unitName: 'line-small', noSettings: true });
  serverOver = await startServer({ root: overRoot, unitName: 'line-over', noSettings: true, extraArgs: ['--max-preview', '300'] });
  serverOverZero = await startServer({ root: overRoot, unitName: 'line-over0', noSettings: true, extraArgs: ['--max-preview', '0'] });
  browser = await launchBrowser();
  await binaryFreshnessCheck();
  await apiChecks(mainRoot, overRoot);
  const scenarios = [
    ['explicit submit: empty state, visible 搜索 text button + left icon, empty drafts', emptyAndButtonsScenario],
    ['streaming tab switch: abort + keep partial rows; switch back restores; 0-hit in-flight keeps nothing', streamingPartialTabScenario],
    ['settled tab pages: cache restore, name/content separation, two pages after a name-row jump', perTabPagesScenario],
    ['draft mismatch, new search per tab, both pages across close, empty-query retry, fallback', tabPagesCloseScenario],
    ['content partial + settled name page both kept across close/reopen', partialCloseReopenScenario],
    ['explicit submit: Enter always searches, no keyboard row selection', enterAlwaysScenario],
    ['content flat streaming + append + natural end', contentStreamingScenario],
    ['windowed large result (3000 lines) + DOM/heap/scroll/time', broadWindowScenario],
    ['big file + long line + >100-char query UI', limitsUiScenario],
    ['name scope windowing + restore + parent locate', nameScopeScenario],
    ['name long path window + long query + parent locate (desktop + mobile)', namePathScenario],
    ['partial failure + retry', failureRetryScenario],
    ['zero hits: 0-hit in-flight switch keeps nothing; settled 0-hit restore; failure + retry', zeroScenario],
    ['click row interrupt + source highlight + restore', clickInterruptScenario],
    ['interrupted content restore with scroll', interruptedScrollRestoreScenario],
    ['completed content restore with scroll', completedScrollRestoreScenario],
    ['rows over --max-preview (locate:false) + lightweight page', maxPreviewScenario],
    ['fixed three-column flat layout (desktop + mobile)', fixedColumnsScenario],
    ['mobile 390 streaming', mobileScenario],
  ];
  for (const [name, run] of scenarios) {
    try {
      await run();
    } catch (error) {
      check('scenario failed: ' + name, false, String(error && error.stack ? error.stack : error));
    }
  }
  await screenshotsCheck();
} finally {
  try { await browser?.close?.(); } catch { /* ignore */ }
  try { await serverMain?.stop?.(); } catch { /* ignore */ }
  try { await serverSmall?.stop?.(); } catch { /* ignore */ }
  try { await serverOver?.stop?.(); } catch { /* ignore */ }
  try { await serverOverZero?.stop?.(); } catch { /* ignore */ }
  await rm(tmp, { recursive: true, force: true });
}

const output = {
  generatedAt: new Date().toISOString(),
  note: "Real target/release/mirador + real Chrome; all roots are real temp directories generated by build.mjs. The only probe is final/flow-probe.js: it wraps window.fetch for /_search only, calls the real endpoint and controls the delivery pace of the real NDJSON bytes (pause/advance/cut before done). It never rewrites an event or injects DOM; clicks/keys/wheel/text go through CDP Input.*. Searches start ONLY through real Enter key presses or real clicks on the visible 搜索 text button (.gs-submit-text) or the left magnifier icon (.gs-submit). Typing/clearing never search or abort the running stream. Tab switches are real clicks: a streaming tab switch aborts the stream but keeps the received partial rows as that tab page (switching back restores it); settled and partial pages cache per tab/query; both pages survive closing, result clicks and route changes in memory (a full page load clears them); a new search or a queried retry replaces only the current tab page, an empty-query retry clears only the current page; closing on a tab with no saved page falls back to the other tab; with no saved pages the search opens on the 名称 empty state. No production code was changed.",
  repo: repoInfo,
  binary: data.build ? data.build.binary : findBinary(),
  binaryMtime: data.build ? data.build.binaryMtime : null,
  roots: {
    main: 'temp main-root: 30 a-*.txt (60 needle lines) + a-short-name.txt (1000 lines; coltoken at 1/250/1000) + very-long-file-name...txt (coltoken line 1) + bulk-lines.txt (3000 bulkmark lines) + many-lines.txt (260 manytoken lines) + long-query.txt (130-char query line) + large/big-above-2m.txt (>2MiB, bigtoken line 1 + 708-char line 28002) + namewindow-aaa...namewindowtoken...txt (249-char name, match at index 100) + name-long-qqq...txt (184-char name, 170-char query at index 10) + result-001..300.txt + result/ + result-archive/ = 340 files',
    small: 'temp small-root: docs/readme.md + notes.txt',
    over: 'temp over-root: oversized.txt (~383 bytes, overlimit lines 1/3) + small.txt (21 bytes, overlimit line 1); servers with --max-preview 300 and --max-preview 0',
  },
  checks,
  data,
  screenshots,
};
await writeFile(join(here, 'stream-check.json'), JSON.stringify(output, null, 2) + '\n');
for (const entry of checks) console.log((entry.ok ? 'ok   ' : 'FAIL ') + entry.name + (entry.ok ? '' : ' :: ' + entry.detail));
console.log((checks.length - failures) + '/' + checks.length + ' checks passed; ' + screenshots.length + ' screenshots');
process.exitCode = failures ? 1 : 0;
