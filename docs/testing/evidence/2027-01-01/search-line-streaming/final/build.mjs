// Final evidence (2027-01-01): line-level streaming search + flat windowed list + limits removed
// + over-max-preview open mode (BRW-10/11/12, SRC-01/02, 2027-01-01).
// Real target/release/mirador + real Chrome via tests/support/harness.mjs; roots are real temp dirs
// generated here. The only browser probe is final/flow-probe.js: it wraps window.fetch for /_search
// only, calls the real endpoint and controls the delivery pace of the real NDJSON bytes
// (pause / advance / cut before done). It never rewrites events or injects DOM; clicks, keys, wheel
// and text input go through CDP Input.*.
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
const MAIN_FILE_COUNT = 338;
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
  return {
    overlayOpen: Boolean(document.querySelector('[data-gs-overlay]')),
    state: results ? results.dataset.state : null,
    summary: status ? status.textContent : null,
    activeTab: document.querySelector('.gs-tab.is-active') ? document.querySelector('.gs-tab.is-active').textContent : null,
    inputValue: input ? input.value : null,
    inputMaxLength: input ? input.getAttribute('maxlength') : null,
    inputExpanded: input ? input.getAttribute('aria-expanded') : null,
    active: input ? input.getAttribute('aria-activedescendant') : null,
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

// Expected windowed row indices: viewport slice ±6 plus the selected row.
function expectedWindow(total, scrollTop, clientHeight, rowH, selected) {
  const start = Math.max(0, Math.floor(scrollTop / rowH) - 6);
  const end = Math.min(total, Math.ceil((scrollTop + clientHeight) / rowH) + 6);
  const indices = [];
  for (let index = start; index < end; index += 1) indices.push(index);
  if (selected >= 0 && selected < total && (selected < start || selected >= end)) {
    indices.push(selected);
    indices.sort((a, b) => a - b);
  }
  return { start, end, indices };
}
function windowCheck(snapshot, total, selected) {
  const expected = expectedWindow(total, snapshot.scrollTop, snapshot.clientHeight, snapshot.rowH, selected);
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
  // esbuild emits non-ASCII copy as \uXXXX escapes; decode before copy assertions.
  const appJs = appJsRaw.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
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
      hasOldExpandCopy: appJs.includes('展开全部') || appJs.includes('仅显示前'),
      hasOldPagingCopy: appJs.includes('已显示') || appJs.includes('正在加载更多'),
    },
    head: { status: head.status, contentType: head.headers.get('content-type'), contentLength: head.headers.get('content-length') },
  };
  check('build: release binary is newer than the line-search sources and serves the flat/windowed frontend + NDJSON endpoint',
    binaryStat.mtimeMs >= newestSource.mtimeMs && data.build.appJs.hasLineCopy && data.build.appJs.hasFlatRow && data.build.appJs.hasNameRow && data.build.appJs.hasLocateFalseCopy
      && !data.build.appJs.hasOldExpandCopy && !data.build.appJs.hasOldPagingCopy && head.status === 200 && (head.headers.get('content-type') || '').includes('application/x-ndjson'),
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

// ---------- scenario 1: content flat streaming + flat layout + append-not-push + natural end ----------
async function contentStreamingScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: 3, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 3', 'paused after 3 hits', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 3 条匹配" && document.querySelectorAll(".gs-list [role=option]").length === 3', 'summary 已找到 3 条匹配');
    await settle(page);
    const s3 = await snap(page);
    await shot(page, '01-content-flat-streaming.png');
    const r0 = s3.rows[0]; const r1 = s3.rows[1]; const r2 = s3.rows[2];
    check('content flat stream: 已找到 3 条匹配, one row per matched line with left snippet (mark) + right file name/line number, 44px rows with 1px separator, no groups/expand/stop/whole-block loading, and no default selection',
      s3.state === 'results' && s3.summary === '已找到 3 条匹配' && s3.rowCount === 3 && s3.rowH === 44 && s3.listClass.includes('gs-flat-list')
        && JSON.stringify(s3.rows.map((row) => row.index)) === '[0,1,2]' && s3.rows.every((row) => row.isFlat && !row.isName && row.h === 44 && row.borderBottom === '1px')
        && s3.rows.every((row, i) => row.id === 'gs-opt-' + (i + 1) && row.topStyle === (i * 44) + 'px')
        && r0.snippetText === 'needle first line of a-01.txt' && JSON.stringify(r0.snippetMarks) === '["needle"]' && r0.fileName === 'a-01.txt' && r0.lineNumber === '1' && r0.hasMeta && r0.hasSnippet
        && r0.ariaLabel === '打开 a-01.txt 第 1 行' && r0.title === 'a-01.txt' && r0.href === '/a-01.txt#L1C1-6' && r0.selected === 'false'
        && s3.rows.every((row) => row.selected === 'false')
        && r1.snippetText === 'needle second line of a-01.txt' && r1.fileName === 'a-01.txt' && r1.lineNumber === '2' && r1.href === '/a-01.txt#L2C1-6'
        && r2.snippetText === 'needle first line of a-02.txt' && r2.fileName === 'a-02.txt' && r2.lineNumber === '1' && r2.href === '/a-02.txt#L1C1-6'
        && s3.selectedId === null && s3.active === null && s3.selectedIdx === -1
        && s3.oldClasses.groups === 0 && s3.oldClasses.sections === 0 && s3.oldClasses.lines === 0 && s3.oldClasses.expand === 0 && s3.oldClasses.cap === 0
        && s3.paginationCopy === false && s3.stopButtons === 0 && s3.stopAttrs === 0 && s3.inputMaxLength === null
        && s3.stateBlocks === 0 && s3.loadingBlocks === 0 && s3.overlayOpen === true && s3.footHidden === false && s3.footText === '↑↓ 选择 · Enter 打开 · Esc 关闭'
        && s3.listHeight === '132px' && s3.listRectHeight === 132,
      { state: s3.state, summary: s3.summary, rowH: s3.rowH, listHeight: s3.listHeight, rows: s3.rows.map((row) => ({ id: row.id, top: row.topStyle, h: row.h, border: row.borderBottom, snippet: row.snippetText, marks: row.snippetMarks, file: row.fileName, line: row.lineNumber, label: row.ariaLabel, title: row.title, href: row.href, selected: row.selected })), selectedId: s3.selectedId, active: s3.active, oldClasses: s3.oldClasses, paginationCopy: s3.paginationCopy, stopButtons: s3.stopButtons, inputMaxLength: s3.inputMaxLength });

    const moreOrder = s3.moreHidden === false && s3.bodyAfterMore && s3.moreBeforeFoot && s3.moreInResults
      && s3.moreRect && s3.bodyRect && s3.footRect && s3.moreRect.top >= s3.bodyRect.bottom - 1 && s3.moreRect.bottom <= s3.footRect.top + 1;
    check('content stream: fixed bottom loading row (spinner + 正在搜索…) sits after .gs-body and before .gs-foot while counts rise; no retry/stop button visible',
      s3.moreHidden === false && s3.moreStatusHidden === false && s3.moreStatusText === '正在搜索…' && s3.spinner === 1 && s3.retryHidden === true && s3.moreVisibleButtons.length === 0
        && s3.bodyBusy === 'true' && s3.resultsBusy === null && s3.bodyRect.height > 100 && moreOrder,
      { moreHidden: s3.moreHidden, moreStatusHidden: s3.moreStatusHidden, moreStatusText: s3.moreStatusText, spinner: s3.spinner, retryHidden: s3.retryHidden, moreVisibleButtons: s3.moreVisibleButtons, bodyBusy: s3.bodyBusy, resultsBusy: s3.resultsBusy, bodyRect: s3.bodyRect, moreRect: s3.moreRect, footRect: s3.footRect, moreInResults: s3.moreInResults, bodyAfterMore: s3.bodyAfterMore, moreBeforeFoot: s3.moreBeforeFoot });

    // count grows 3 -> 6 while rows append in order; no row is auto-selected
    await page.evaluate('window.__flow.advanceTo(6)');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 6', 'paused after 6 hits', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 6 条匹配" && document.querySelectorAll(".gs-list [role=option]").length === 6', 'summary 已找到 6 条匹配');
    await settle(page);
    const s6 = await snap(page);
    await shot(page, '02-content-flat-6.png');
    check('content stream grows 已找到 3 → 已找到 6 条匹配; rows append in walk/line order at scrollTop 0 and no hit auto-selects (selectedId/aria-activedescendant stay empty)',
      s6.summary === '已找到 6 条匹配' && s6.rowCount === 6 && s6.selectedId === null && s6.active === null && s6.scrollTop === 0 && s6.rows.every((row) => row.selected === 'false')
        && JSON.stringify(s6.rows.map((row) => row.ariaLabel)) === JSON.stringify(['打开 a-01.txt 第 1 行', '打开 a-01.txt 第 2 行', '打开 a-02.txt 第 1 行', '打开 a-02.txt 第 2 行', '打开 a-03.txt 第 1 行', '打开 a-03.txt 第 2 行'])
        && s6.listHeight === '264px',
      { summary: s6.summary, rows: s6.rows.map((row) => row.ariaLabel), selectedId: s6.selectedId, active: s6.active, scrollTop: s6.scrollTop, listHeight: s6.listHeight });

    // ---- append stability: 40 hits -> real wheel scroll -> 50 hits ----
    await page.evaluate('window.__flow.advanceTo(40)');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 40', 'paused after 40 hits', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 40 条匹配"', 'summary 已找到 40 条匹配');
    await settle(page, 100);
    await wheelBody(page, 260);
    await sleep(160);
    await settle(page);
    const scrolled = await snap(page);
    const scrolledWindow = windowCheck(scrolled, 40, -1);
    await shot(page, '03-append-scrolled-40.png');
    await page.evaluate('window.__flow.advanceTo(50)');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 50', 'paused after 50 hits', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 50 条匹配"', 'summary 已找到 50 条匹配');
    await settle(page, 100);
    const after = await snap(page);
    await shot(page, '04-append-after-50-same-scroll.png');
    const sameRows = scrolled.rowCount === after.rowCount && scrolled.rows.every((row, i) => row.id === after.rows[i].id && row.topStyle === after.rows[i].topStyle && Math.abs(row.rectTop - after.rows[i].rectTop) <= 0.5 && row.selected === after.rows[i].selected);
    check('append (40 → 50 hits): scrollTop stays 260, rendered rows/ids/positions and selection are untouched, list height + summary grow, loading row does not move',
      scrolled.scrollTop > 0 && scrolled.scrollTop === after.scrollTop && scrolled.selectedId === null && after.selectedId === null && scrolled.active === null && after.active === null
        && sameRows && scrolledWindow.ok && windowCheck(after, 50, -1).ok
        && scrolled.listHeight === (40 * 44) + 'px' && after.listHeight === (50 * 44) + 'px' && after.scrollHeight > scrolled.scrollHeight
        && Math.abs(after.moreRect.top - scrolled.moreRect.top) <= 0.5 && Math.abs(after.moreRect.bottom - scrolled.moreRect.bottom) <= 0.5
        && after.summary === '已找到 50 条匹配' && after.moreHidden === false && after.moreStatusText === '正在搜索…',
      { scrollTop: { scrolled: scrolled.scrollTop, after: after.scrollTop }, selected: { scrolled: scrolled.selectedId, after: after.selectedId }, rowCount: { scrolled: scrolled.rowCount, after: after.rowCount }, sameRows, scrolledWindow: scrolledWindow.expected, listHeight: { scrolled: scrolled.listHeight, after: after.listHeight }, scrollHeight: { scrolled: scrolled.scrollHeight, after: after.scrollHeight }, loadingRect: { scrolled: scrolled.moreRect, after: after.moreRect }, summary: after.summary, rects: after.rows.map((row) => ({ id: row.id, top: row.rectTop })) });

    // scroll to bottom: newly appended rows 41..50 are revealed; there is no default selection
    await page.evaluate('(() => { const b = document.querySelector(".gs-body"); b.scrollTop = b.scrollHeight; })()');
    await settle(page, 120);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-50]"))', 'last appended row gs-opt-50 rendered');
    await sleep(120);
    await settle(page);
    const bottom = await snap(page);
    const bottomWindow = windowCheck(bottom, 50, -1);
    await shot(page, '05-append-scrolled-to-new.png');
    const lastRow = bottom.rows.find((row) => row.id === 'gs-opt-50');
    check('append: scrolling down reveals the new rows at the end (gs-opt-50 = a-25.txt line 2); window is viewport ±6 only and no row is selected by default',
      bottomWindow.ok && bottom.scrollTop > scrolled.scrollTop && lastRow && lastRow.index === 49 && lastRow.ariaLabel === '打开 a-25.txt 第 2 行'
        && lastRow.fileName === 'a-25.txt' && lastRow.lineNumber === '2' && bottom.rowCount === bottomWindow.expected.indices.length
        && bottom.selectedId === null && bottom.active === null && bottom.rows.every((row) => row.selected === 'false') && !bottom.rows.some((row) => row.id === 'gs-opt-1')
        && Math.abs(bottom.moreRect.top - scrolled.moreRect.top) <= 0.5,
      { scrollTop: bottom.scrollTop, scrollHeight: bottom.scrollHeight, clientHeight: bottom.clientHeight, window: bottomWindow, lastRow: lastRow && { id: lastRow.id, index: lastRow.index, label: lastRow.ariaLabel, file: lastRow.fileName, line: lastRow.lineNumber }, selectedId: bottom.selectedId, active: bottom.active, renderedIds: bottom.rows.map((row) => row.id), loadingRect: bottom.moreRect });

    // ---- natural end ----
    const scrollBeforeRelease = bottom.scrollTop;
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'natural end 找到 60 条匹配', 12000);
    await settle(page, 140);
    const doneBottom = await snap(page);
    const doneBottomWindow = windowCheck(doneBottom, 60, -1);
    await setScrollTop(page, 0);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-1]"))', 'top rows rendered after scroll to 0');
    const doneTop = await snap(page);
    await shot(page, '06-content-done.png');
    const doneTopWindow = windowCheck(doneTop, 60, -1);
    check('natural end: 找到 60 条匹配, loading row hides, no pagination/expand copy or old nodes, list height = 60 × 44, scroll position did not jump on completion',
      doneBottom.state === 'results' && doneBottom.summary === '找到 60 条匹配' && doneBottom.moreHidden === true && doneBottom.moreStatusHidden === true && doneBottom.spinner === 0
        && doneBottom.retryHidden === true && doneBottom.moreVisibleButtons.length === 0 && doneBottom.paginationCopy === false && doneBottom.stopButtons === 0
        && doneBottom.listHeight === (60 * 44) + 'px' && doneBottomWindow.ok && Math.abs(doneBottom.scrollTop - scrollBeforeRelease) <= 1
        && doneTop.summary === '找到 60 条匹配' && doneTop.scrollTop === 0 && doneTopWindow.ok && doneTop.rows[0].id === 'gs-opt-1' && doneTop.rows[0].ariaLabel === '打开 a-01.txt 第 1 行'
        && doneTop.selectedId === null && doneTop.active === null && doneTop.rows.every((row) => row.selected === 'false') && doneBottom.selectedId === null && doneBottom.active === null
        && doneTop.oldClasses.groups === 0 && doneTop.oldClasses.expand === 0 && doneTop.oldClasses.lines === 0 && doneTop.state === 'results',
      { doneBottom: { summary: doneBottom.summary, scrollTop: doneBottom.scrollTop, window: doneBottomWindow.expected, rowCount: doneBottom.rowCount, listHeight: doneBottom.listHeight, moreHidden: doneBottom.moreHidden, spinner: doneBottom.spinner, paginationCopy: doneBottom.paginationCopy }, doneTop: { scrollTop: doneTop.scrollTop, window: doneTopWindow.expected, rowCount: doneTop.rowCount, rows: doneTop.rows.slice(0, 3).map((row) => row.ariaLabel) }, scrollBeforeRelease, oldClasses: doneTop.oldClasses, stopButtons: doneTop.stopButtons });

    data.contentStream = {
      countSamples: [s3.summary, s6.summary, after.summary, doneTop.summary],
      flatLayout: { rowH: s3.rowH, firstRows: s3.rows.map((row) => ({ id: row.id, top: row.topStyle, h: row.h, borderBottom: row.borderBottom, snippet: row.snippetText, marks: row.snippetMarks, file: row.fileName, line: row.lineNumber, label: row.ariaLabel, title: row.title, href: row.href })), listHeight: s3.listHeight },
      loadingRow: { bodyRect: s3.bodyRect, moreRect: s3.moreRect, footRect: s3.footRect, moreInResults: s3.moreInResults, bodyAfterMore: s3.bodyAfterMore, moreBeforeFoot: s3.moreBeforeFoot },
      append: { scrollTop: { scrolled: scrolled.scrollTop, after: after.scrollTop, bottom: bottom.scrollTop }, rowCount: { scrolled: scrolled.rowCount, after: after.rowCount, bottom: bottom.rowCount }, renderedIds: { scrolled: scrolled.rows.map((row) => row.id), after: after.rows.map((row) => row.id) }, listHeight: { scrolled: scrolled.listHeight, after: after.listHeight, bottom: bottom.listHeight }, loadingRect: { scrolled: scrolled.moreRect, after: after.moreRect, bottom: bottom.moreRect }, lastRow: lastRow && { id: lastRow.id, label: lastRow.ariaLabel, file: lastRow.fileName, line: lastRow.lineNumber } },
      done: { summary: doneTop.summary, scrollTopBeforeRelease: scrollBeforeRelease, scrollTopAfterDone: doneBottom.scrollTop, windowTop: doneTopWindow.expected, windowBottom: doneBottomWindow.expected, rowCountTop: doneTop.rowCount, rowCountBottom: doneBottom.rowCount, listHeight: doneTop.listHeight, dom: doneTop.dom },
      noDefaultSelection: { s3: s3.selectedId, s6: s6.selectedId, scrolled: scrolled.selectedId, after: after.selectedId, bottom: bottom.selectedId, doneBottom: doneBottom.selectedId, doneTop: doneTop.selectedId },
      bottomWindowRows: bottomWindow.expected,
      inputMaxLength: s3.inputMaxLength,
    };
  });
}

// ---------- scenario 2: windowed large result (3000 lines), DOM/heap/scroll/time ----------
async function broadWindowScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    const heapBefore = await heap(page);
    await page.evaluate('window.__flow.set({ pauseAtHits: 1200, cutAfterHits: null })');
    const t0 = Date.now();
    await typeQuery(page, 'bulkmark');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 1200', 'broad paused after 1200 hits', 20000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 1200 条匹配"', 'broad summary 1200', 8000);
    const t1200 = Date.now();
    await settle(page, 140);
    const top = await snap(page);
    const heap1200 = await heap(page);
    const topWindow = windowCheck(top, 1200, -1);
    await shot(page, '07-broad-windowed-1200.png');
    check('windowed large result (streaming 1200/3000, no default selection): only viewport ±6 rows exist in DOM — rows 0..17, 18 options, small DOM, list height = 1200 × 44, selectedId/active empty',
      top.summary === '已找到 1200 条匹配' && top.rowH === 44 && topWindow.ok && top.rowCount <= 20 && top.rows[0].id === 'gs-opt-1' && top.rows[0].ariaLabel === '打开 bulk-lines.txt 第 1 行'
        && top.rows[0].snippetText === 'bulkmark row 0001 padding text for the flat list'
        && top.rows[0].fileName === 'bulk-lines.txt' && top.rows[0].lineNumber === '1' && top.rows[0].href === '/bulk-lines.txt#L1C1-8'
        && top.listHeight === (1200 * 44) + 'px' && top.scrollHeight === 1200 * 44 && top.moreHidden === false && top.moreStatusText === '正在搜索…'
        && top.selectedId === null && top.active === null && top.rows.every((row) => row.selected === 'false')
        && top.dom.bodyAll < 500 && top.dom.resultsAll < 300 && top.dom.totalAll < 9000,
      { summary: top.summary, rowCount: top.rowCount, rowH: top.rowH, window: topWindow, firstRow: top.rows[0], lastRendered: top.rows[top.rows.length - 1].id, listHeight: top.listHeight, scrollHeight: top.scrollHeight, dom: top.dom, heapMB: { before: mb(heapBefore && heapBefore.usedBytes), at1200: mb(heap1200 && heap1200.usedBytes) } });

    // scroll to the middle of the received list: window follows scrollTop; no row is selected
    await setScrollTop(page, 600 * 44);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-601]"))', 'row 601 rendered after scroll', 4000);
    await settle(page, 120);
    const mid1200 = await snap(page);
    const mid1200Window = windowCheck(mid1200, 1200, -1);
    const heapMid = await heap(page);
    const midIds = mid1200.rows.map((row) => row.id);
    check('windowing follows scroll: at scrollTop 26400 only rows 594..617 render (24 rows, no selected row); gs-opt-601 is bulk-lines.txt line 601',
      mid1200.scrollTop === 600 * 44 && mid1200Window.ok && mid1200.rowCount === mid1200Window.expected.indices.length && mid1200.rowCount <= 25
        && mid1200.rows.some((row) => row.id === 'gs-opt-601' && row.ariaLabel === '打开 bulk-lines.txt 第 601 行' && row.lineNumber === '601')
        && mid1200.selectedId === null && mid1200.active === null && mid1200.rows.every((row) => row.selected === 'false') && !mid1200.rows.some((row) => row.id === 'gs-opt-1')
        && mid1200.listHeight === (1200 * 44) + 'px' && mid1200.dom.bodyAll < 500 && mid1200.moreHidden === false,
      { scrollTop: mid1200.scrollTop, window: mid1200Window, rowCount: mid1200.rowCount, renderedIds: midIds, selectedId: mid1200.selectedId, active: mid1200.active, dom: mid1200.dom, heapMB: mb(heapMid && heapMid.usedBytes) });

    // advance stream 1200 -> 2200 while scrolled: count/height grow; rendered window rows are untouched
    await page.evaluate('window.__flow.advanceTo(2200)');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 2200', 'broad paused after 2200 hits', 15000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 2200 条匹配"', 'broad summary 2200', 8000);
    await settle(page, 140);
    const mid2200 = await snap(page);
    const mid2200Window = windowCheck(mid2200, 2200, -1);
    const heap2200 = await heap(page);
    check('append while scrolled (1200 → 2200 hits): scrollTop 26400 and rendered rows stay identical, list height 96800 and summary 已找到 2200 条匹配 grow, loading row stays fixed',
      mid2200.scrollTop === mid1200.scrollTop && mid2200Window.ok && JSON.stringify(mid2200.rows.map((row) => row.id)) === JSON.stringify(midIds)
        && mid2200.rows.every((row, i) => row.rectTop === mid1200.rows[i].rectTop)
        && mid2200.summary === '已找到 2200 条匹配' && mid2200.listHeight === (2200 * 44) + 'px' && mid2200.scrollHeight === 2200 * 44
        && Math.abs(mid2200.moreRect.top - mid1200.moreRect.top) <= 0.5 && Math.abs(mid2200.moreRect.bottom - mid1200.moreRect.bottom) <= 0.5
        && mid2200.rowCount === mid1200.rowCount,
      { scrollTop: { before: mid1200.scrollTop, after: mid2200.scrollTop }, rowsBefore: midIds, rowsAfter: mid2200.rows.map((row) => row.id), summary: mid2200.summary, listHeight: { before: mid1200.listHeight, after: mid2200.listHeight }, loadingRect: { before: mid1200.moreRect, after: mid2200.moreRect }, window: mid2200Window, dom: { before: mid1200.dom, after: mid2200.dom }, heapMB: { before: mb(heapMid && heapMid.usedBytes), after: mb(heap2200 && heap2200.usedBytes) } });

    // finish: 3000 hits; window unchanged at mid scroll; DOM stays small
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 3000 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'broad done 3000', 20000);
    await settle(page, 160);
    const doneMid = await snap(page);
    const doneMidWindow = windowCheck(doneMid, 3000, -1);
    const doneIds = doneMid.rows.map((row) => row.id);
    const keptAfterDone = midIds.every((id) => doneIds.includes(id));
    const heapDone = await heap(page);
    await shot(page, '08-broad-windowed-done-3000.png');
    check('windowed large result done (3000 matches, no selection): 找到 3000 条匹配, loading hides (body grows by one row), mid-scroll window stays 594..618 (25 rows), list height 132000, DOM remains bounded',
      doneMid.summary === '找到 3000 条匹配' && doneMid.moreHidden === true && doneMid.moreStatusHidden === true && doneMid.spinner === 0
        && doneMid.scrollTop === 600 * 44 && doneMidWindow.ok && keptAfterDone && doneMid.rows.length <= midIds.length + 2 && doneMid.rowCount === doneMidWindow.expected.indices.length
        && doneMid.listHeight === (3000 * 44) + 'px' && doneMid.scrollHeight === 3000 * 44 && doneMid.rowCount <= 26
        && doneMid.selectedId === null && doneMid.active === null && doneMid.rows.every((row) => row.selected === 'false')
        && doneMid.dom.bodyAll < 500 && doneMid.dom.resultsAll < 300 && doneMid.dom.totalAll < 9000 && doneMid.paginationCopy === false && doneMid.stopButtons === 0,
      { summary: doneMid.summary, scrollTop: doneMid.scrollTop, listHeight: doneMid.listHeight, scrollHeight: doneMid.scrollHeight, window: doneMidWindow, rowCount: doneMid.rowCount, renderedIds: doneIds, midIds, keptAfterDone, dom: doneMid.dom, heapMB: mb(heapDone && heapDone.usedBytes) });

    // scroll to the very bottom: last row gs-opt-3000 is rendered (window = last rows; no selection yet)
    await page.evaluate('(() => { const b = document.querySelector(".gs-body"); b.scrollTop = b.scrollHeight; })()');
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-3000]"))', 'last row gs-opt-3000 rendered at bottom', 5000);
    await sleep(140);
    await settle(page);
    const bottom = await snap(page);
    const bottomWindow = windowCheck(bottom, 3000, -1);
    const heapBottom = await heap(page);
    const lastRow = bottom.rows.find((row) => row.id === 'gs-opt-3000');
    check('windowing at the bottom (no selection): only rows 2981..2999 render; gs-opt-3000 is bulk-lines.txt line 3000 and nothing is selected',
      bottomWindow.ok && bottom.rowCount === bottomWindow.expected.indices.length && lastRow && lastRow.index === 2999 && lastRow.selected === 'false'
        && lastRow.ariaLabel === '打开 bulk-lines.txt 第 3000 行' && lastRow.fileName === 'bulk-lines.txt' && lastRow.lineNumber === '3000'
        && lastRow.snippetText === 'bulkmark row 3000 padding text for the flat list' && lastRow.href === '/bulk-lines.txt#L3000C1-8'
        && bottom.selectedId === null && bottom.active === null && bottom.rows.every((row) => row.selected === 'false') && !bottom.rows.some((row) => row.id === 'gs-opt-1')
        && bottom.scrollTop > 600 * 44 && bottom.rowCount <= 20 && bottom.dom.bodyAll < 500,
      { scrollTop: bottom.scrollTop, scrollHeight: bottom.scrollHeight, clientHeight: bottom.clientHeight, window: bottomWindow, rowCount: bottom.rowCount, lastRow: lastRow && { id: lastRow.id, label: lastRow.ariaLabel, snippet: lastRow.snippetText, href: lastRow.href }, selectedId: bottom.selectedId, active: bottom.active, dom: bottom.dom, heapMB: mb(heapBottom && heapBottom.usedBytes) });

    // ArrowUp from no selection selects the last row (index 2999); scroll is already at the bottom
    if (await page.evaluate('document.activeElement?.id') !== 'gs-input') await realClick(page, '#gs-input');
    await pressKey(page, 'ArrowUp', 'ArrowUp', 38);
    await mustWait(page, 'document.getElementById("gs-input")?.getAttribute("aria-activedescendant") === "gs-opt-3000" && document.querySelector(".gs-item[aria-selected=true]")?.id === "gs-opt-3000"', 'ArrowUp from no selection selects gs-opt-3000', 4000);
    await settle(page, 140);
    const keyboard = await snap(page);
    const keyboardWindow = windowCheck(keyboard, 3000, 2999);
    const kbLast = keyboard.rows.find((row) => row.id === 'gs-opt-3000');
    await shot(page, '09-broad-windowed-last-selected.png');
    check('keyboard in a windowed list: ArrowUp from no selection selects the last row (gs-opt-3000), scrolls it into view and keeps the selected row rendered and active',
      keyboard.selectedId === 'gs-opt-3000' && keyboard.selectedIdx === 2999 && keyboard.active === 'gs-opt-3000' && kbLast && kbLast.selected === 'true'
        && keyboardWindow.ok && keyboard.scrollTop > 600 * 44 && keyboard.summary === '找到 3000 条匹配' && keyboard.moreHidden === true,
      { selectedId: keyboard.selectedId, selectedIdx: keyboard.selectedIdx, active: keyboard.active, scrollTop: keyboard.scrollTop, window: keyboardWindow, lastRow: kbLast && { id: kbLast.id, selected: kbLast.selected }, summary: keyboard.summary });

    // explicit selection persists outside the window: scroll back to 26400 with gs-opt-3000 selected
    await setScrollTop(page, 600 * 44);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-601]")) && Boolean(document.querySelector(".gs-list [id=gs-opt-3000]"))', 'selected row gs-opt-3000 kept after scrolling back', 4000);
    await settle(page, 140);
    const kept = await snap(page);
    const keptWindow = windowCheck(kept, 3000, 2999);
    const keptSelected = kept.rows.find((row) => row.id === 'gs-opt-3000');
    const heapKept = await heap(page);
    check('selected-row persistence: after an explicit ArrowUp selection, scrolling back to 26400 keeps gs-opt-3000 rendered/aria-selected/active outside the viewport while the window stays viewport ±6 + selected (594..618 + 2999 = 26 rows)',
      kept.scrollTop === 600 * 44 && keptWindow.ok && kept.rowCount === keptWindow.expected.indices.length && kept.rowCount === 26
        && keptSelected && keptSelected.selected === 'true' && kept.selectedId === 'gs-opt-3000' && kept.selectedIdx === 2999 && kept.active === 'gs-opt-3000'
        && kept.rows.some((row) => row.id === 'gs-opt-601') && !kept.rows.some((row) => row.id === 'gs-opt-1')
        && kept.summary === '找到 3000 条匹配' && kept.listHeight === (3000 * 44) + 'px' && kept.dom.bodyAll < 600,
      { scrollTop: kept.scrollTop, window: keptWindow, rowCount: kept.rowCount, renderedIds: kept.rows.map((row) => row.id), selected: keptSelected && { id: keptSelected.id, selected: keptSelected.selected }, active: kept.active, dom: kept.dom, heapMB: mb(heapKept && heapKept.usedBytes) });

    const brief = await flowBrief(page);
    const req = brief.requests[0];
    data.broad = {
      rowH: top.rowH,
      counts: { paused1200: 1200, afterAdvance: 2200, done: 3000 },
      summarySamples: [top.summary, mid2200.summary, doneMid.summary],
      window: { top: topWindow.expected, mid1200: mid1200Window.expected, mid2200: mid2200Window.expected, doneMid: doneMidWindow.expected, bottom: bottomWindow.expected, keyboard: keyboardWindow.expected, kept: keptWindow.expected },
      rendered: { top: top.rowCount, mid1200: mid1200.rowCount, mid2200: mid2200.rowCount, doneMid: doneMid.rowCount, bottom: bottom.rowCount, keyboard: keyboard.rowCount, kept: kept.rowCount },
      dom: { top: top.dom, mid1200: mid1200.dom, mid2200: mid2200.dom, doneMid: doneMid.dom, bottom: bottom.dom, kept: kept.dom },
      heapMB: { before: mb(heapBefore && heapBefore.usedBytes), at1200: mb(heap1200 && heap1200.usedBytes), afterScroll: mb(heapMid && heapMid.usedBytes), at2200: mb(heap2200 && heap2200.usedBytes), done: mb(heapDone && heapDone.usedBytes), bottom: mb(heapBottom && heapBottom.usedBytes), kept: mb(heapKept && heapKept.usedBytes) },
      scroll: { mid1200: mid1200.scrollTop, mid2200: mid2200.scrollTop, doneMid: doneMid.scrollTop, bottom: bottom.scrollTop, keyboard: keyboard.scrollTop, kept: kept.scrollTop, scrollHeightDone: doneMid.scrollHeight, clientHeight: mid1200.clientHeight },
      listHeight: { at1200: top.listHeight, at2200: mid2200.listHeight, done: doneMid.listHeight },
      probeTiming: { startedAt: req.startedAt, firstHitAt: req.firstHitAt, doneAt: req.doneAt, firstHitMs: req.firstHitAt === null ? null : req.firstHitAt - req.startedAt, streamWallMs: req.doneAt === null ? null : req.doneAt - req.startedAt, pumpPausedAt1200NodeMs: t1200 - t0 },
      eventCounts: req.eventCounts,
      loadingRect: { top: top.moreRect, mid1200: mid1200.moreRect, mid2200: mid2200.moreRect, doneMid: null },
      noDefaultSelection: { top: top.selectedId, mid1200: mid1200.selectedId, mid2200: mid2200.selectedId, doneMid: doneMid.selectedId, bottom: bottom.selectedId, keyboard: keyboard.selectedId, kept: kept.selectedId },
    };
  });
}

// ---------- scenario 3: big file (>2MiB + long line) and >100-char query in the UI ----------
async function limitsUiScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'bigtoken');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 2 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelectorAll(".gs-list [role=option]").length === 2', 'big file UI done', 12000);
    await settle(page, 140);
    const big = await snap(page);
    await shot(page, '10-big-file-long-line.png');
    const bigRow = big.rows.find((row) => row.lineNumber === String(BIG_LONG_LINE_NO));
    check('big file UI: >2MiB file yields 2 rows; the line after 2 MiB shows a display window with … and the hit mark, while href/aria/title locate the full source line',
      big.summary === '找到 2 条匹配' && big.rowCount === 2 && big.rows[0].lineNumber === '1' && big.rows[0].href === '/large/big-above-2m.txt#L1C1-8'
        && bigRow && bigRow.id === 'gs-opt-2' && bigRow.fileName === 'big-above-2m.txt' && bigRow.ariaLabel === '打开 large/big-above-2m.txt 第 ' + BIG_LONG_LINE_NO + ' 行'
        && bigRow.title === 'large/big-above-2m.txt' && bigRow.href === '/large/big-above-2m.txt#L' + BIG_LONG_LINE_NO + 'C301-308'
        && bigRow.snippetText.startsWith('…') && bigRow.snippetText.endsWith('…') && bigRow.snippetText.includes('bigtoken')
        && JSON.stringify(bigRow.snippetMarks) === '["bigtoken"]' && bigRow.snippetText.length > 100 && bigRow.snippetText.length < BIG_LONG_TEXT_LEN
        && big.oldClasses.groups === 0 && big.paginationCopy === false,
      { summary: big.summary, rowCount: big.rowCount, rows: big.rows.map((row) => ({ id: row.id, file: row.fileName, line: row.lineNumber, label: row.ariaLabel, title: row.title, href: row.href, snippetLength: row.snippetText ? row.snippetText.length : null, snippetHead: row.snippetText ? row.snippetText.slice(0, 30) : null, snippetTail: row.snippetText ? row.snippetText.slice(-30) : null, marks: row.snippetMarks })) });

    // 130-char query (> old 100 limit) in the UI; input has no maxlength
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, LONG_QUERY);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 1 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelectorAll(".gs-list [role=option]").length === 1', 'long query UI done', 12000);
    await settle(page, 140);
    const long = await snap(page);
    await shot(page, '11-long-query-match.png');
    const longRow = long.rows[0];
    check('long query UI: 130-char query accepted with no input maxlength; single row shows the complete 144-char line, a 130-char mark and href #L1C8-137',
      long.inputValue === LONG_QUERY && long.inputMaxLength === null && long.summary === '找到 1 条匹配' && long.rowCount === 1
        && longRow.snippetText === LONG_QUERY_LINE && longRow.snippetText.length === LONG_QUERY_LINE.length && !longRow.snippetText.includes('…')
        && JSON.stringify(longRow.snippetMarks) === JSON.stringify([LONG_QUERY]) && longRow.ariaLabel === '打开 long-query.txt 第 1 行'
        && longRow.href === '/long-query.txt#L1C8-137' && longRow.title === 'long-query.txt' && longRow.fileName === 'long-query.txt' && longRow.lineNumber === '1',
      { queryLength: LONG_QUERY.length, inputMaxLength: long.inputMaxLength, summary: long.summary, row: { label: longRow.ariaLabel, href: longRow.href, snippetLength: longRow.snippetText.length, marksLength: longRow.snippetMarks.map((m) => m.length), hasEllipsis: longRow.snippetText.includes('…') } });
    data.limitsUi = {
      bigFile: { summary: big.summary, rows: big.rows.map((row) => ({ id: row.id, file: row.fileName, line: row.lineNumber, href: row.href, snippetLength: row.snippetText ? row.snippetText.length : null, marks: row.snippetMarks })) },
      longQuery: { queryLength: LONG_QUERY.length, summary: long.summary, row: { href: longRow.href, snippetLength: longRow.snippetText.length } },
    };
  });
}

// ---------- scenario 4: name scope windowing (304 results), restore, parent locate ----------
async function nameScopeScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await page.evaluate('window.__flow.set({ pauseAtHits: 20, cutAfterHits: null })');
    await typeQuery(page, 'result');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 20', 'name paused after 20 hits', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 20 个结果" && document.querySelectorAll(".gs-list [role=option]").length >= 15', 'name streaming summary');
    await settle(page, 120);
    const stream = await snap(page);
    const streamWindow = windowCheck(stream, 20, -1);
    await shot(page, '12-name-streaming.png');
    const firstDir = stream.rows[0]; const firstFile = stream.rows[1]; const secondFile = stream.rows[2];
    check('name stream: windowed folder/file rows (no .gs-group/.gs-section wrappers, no default selection) — 已找到 20 个结果, folder row first with folder icon + trailing slash, file rows with draft icon + highlighted path, no right meta, loading row visible',
      stream.state === 'results' && stream.summary === '已找到 20 个结果' && stream.rowH === 44 && streamWindow.ok && stream.rowCount <= 20
        && stream.rows.every((row) => row.isName && !row.isFlat && row.h === 44 && row.borderBottom === '0px' && !row.hasSnippet && !row.hasMeta && row.fileName === null && row.lineNumber === null)
        && firstDir.id === 'gs-opt-1' && firstDir.isDir && !firstDir.isFile && firstDir.className.includes('gs-dir') && firstDir.icon === 'folder'
        && firstDir.pathText === 'result/' && JSON.stringify(firstDir.pathMarks) === '["result"]' && firstDir.ariaLabel === '打开 result 的上级目录' && firstDir.dataGsPath === 'result' && firstDir.href === '/' && firstDir.selected === 'false'
        && firstFile.id === 'gs-opt-2' && firstFile.isFile && !firstFile.isDir && firstFile.icon === 'draft' && firstFile.pathText === 'result-001.txt' && JSON.stringify(firstFile.pathMarks) === '["result"]'
        && firstFile.ariaLabel === '打开 result-001.txt 所在目录' && firstFile.dataGsPath === 'result-001.txt' && firstFile.href === '/' && firstFile.selected === 'false'
        && secondFile.pathText === 'result-002.txt' && secondFile.id === 'gs-opt-3'
        && stream.selectedId === null && stream.active === null && stream.rows.every((row) => row.selected === 'false')
        && stream.oldClasses.groups === 0 && stream.oldClasses.sections === 0 && stream.oldClasses.lines === 0 && stream.oldClasses.expand === 0
        && stream.moreHidden === false && stream.moreStatusText === '正在搜索…' && stream.spinner === 1 && stream.paginationCopy === false && stream.stopButtons === 0
        && stream.listHeight === (20 * 44) + 'px',
      { summary: stream.summary, rowH: stream.rowH, rowCount: stream.rowCount, window: streamWindow, rows: stream.rows.slice(0, 3).map((row) => ({ id: row.id, cls: row.className, icon: row.icon, path: row.pathText, marks: row.pathMarks, label: row.ariaLabel, dataPath: row.dataGsPath, href: row.href, h: row.h, borderBottom: row.borderBottom, hasMeta: row.hasMeta, hasSnippet: row.hasSnippet })), oldClasses: stream.oldClasses, loading: { moreHidden: stream.moreHidden, moreStatusText: stream.moreStatusText, spinner: stream.spinner }, listHeight: stream.listHeight });

    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 304 个结果" && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelectorAll(".gs-list [role=option]").length <= 20', 'name done 304', 12000);
    await settle(page, 150);
    const doneTop = await snap(page);
    const doneTopWindow = windowCheck(doneTop, NAME_HITS, -1);
    await shot(page, '13-name-windowed-done-304.png');
    await setScrollTop(page, 150 * 44);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-151]"))', 'name row gs-opt-151 rendered', 4000);
    await settle(page, 140);
    const mid = await snap(page);
    const midWindow = windowCheck(mid, NAME_HITS, -1);
    const midRow = mid.rows.find((row) => row.id === 'gs-opt-151');
    await shot(page, '14-name-windowed-scrolled-304.png');
    await page.evaluate('(() => { const b = document.querySelector(".gs-body"); b.scrollTop = b.scrollHeight; })()');
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-304]"))', 'name last row gs-opt-304 rendered', 4000);
    await settle(page, 150);
    const bottom = await snap(page);
    const bottomWindow = windowCheck(bottom, NAME_HITS, -1);
    const row302 = bottom.rows.find((row) => row.id === 'gs-opt-302');
    const row303 = bottom.rows.find((row) => row.id === 'gs-opt-303');
    const row304 = bottom.rows.find((row) => row.id === 'gs-opt-304');
    check('name done windowed (304 results, no selection): 找到 304 个结果, list height 304 × 44, DOM stays ≤19/25/19 rows at top/mid/bottom, folder/file visuals unchanged, tail order result-archive → log → result/summary.txt',
      doneTop.summary === '找到 304 个结果' && doneTop.listHeight === (NAME_HITS * 44) + 'px' && doneTopWindow.ok && doneTop.rowCount <= 20
        && doneTop.rows[0].isDir && doneTop.rows[0].dataGsPath === 'result' && doneTop.rows[1].isFile && doneTop.rows[1].dataGsPath === 'result-001.txt'
        && doneTop.oldClasses.groups === 0 && doneTop.moreHidden === true && doneTop.spinner === 0 && doneTop.paginationCopy === false && doneTop.stopButtons === 0
        && mid.scrollTop === 150 * 44 && midWindow.ok && midRow && midRow.index === 150 && midRow.isFile && midRow.pathText === 'result-150.txt' && midRow.ariaLabel === '打开 result-150.txt 所在目录' && midRow.href === '/'
        && mid.rowCount === midWindow.expected.indices.length && mid.rowCount <= 25 && mid.selectedId === null && mid.active === null && mid.rows.every((row) => row.selected === 'false') && !mid.rows.some((row) => row.id === 'gs-opt-1')
        && bottomWindow.ok && bottom.scrollTop > mid.scrollTop && bottom.rowCount === bottomWindow.expected.indices.length && bottom.rowCount <= 20 && bottom.selectedId === null && bottom.active === null && bottom.rows.every((row) => row.selected === 'false')
        && doneTop.selectedId === null && doneTop.active === null && doneTop.rows.every((row) => row.selected === 'false')
        && row302 && row302.isDir && row302.dataGsPath === 'result-archive' // placeholder replaced below
        && row303 && row303.isFile && row303.dataGsPath === 'result-archive/log.txt' && row303.href === '/result-archive/'
        && row304 && row304.isFile && row304.dataGsPath === 'result/summary.txt' && row304.pathText === 'result/summary.txt' && row304.ariaLabel === '打开 result/summary.txt 所在目录' && row304.href === '/result/'
        && doneTop.dom.bodyAll < 500 && doneTop.dom.resultsAll < 300 && doneTop.dom.totalAll < 9000 && mid.dom.bodyAll < 600 && mid.dom.resultsAll < 300 && bottom.dom.bodyAll < 600,
      { doneTop: { summary: doneTop.summary, rowCount: doneTop.rowCount, window: doneTopWindow.expected, listHeight: doneTop.listHeight, dom: doneTop.dom }, mid: { scrollTop: mid.scrollTop, rowCount: mid.rowCount, window: midWindow.expected, midRow: midRow && { id: midRow.id, path: midRow.pathText, label: midRow.ariaLabel }, dom: mid.dom }, bottom: { scrollTop: bottom.scrollTop, rowCount: bottom.rowCount, window: bottomWindow.expected, row302: row302 && { kind: row302.className, path: row302.dataGsPath, text: row302.pathText }, row303: row303 && { path: row303.dataGsPath, href: row303.href }, row304: row304 && { path: row304.dataGsPath, text: row304.pathText, label: row304.ariaLabel, href: row304.href } } });

    // completed name restore: data snapshot rebuild (windowed) with explicit selection + scroll, no new request
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await mustWait(page, 'document.getElementById("gs-input")?.getAttribute("aria-activedescendant") === "gs-opt-1"', 'name done ArrowDown selects gs-opt-1', 4000);
    await settle(page, 120);
    await setScrollTop(page, 150 * 44);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-151]")) && Boolean(document.querySelector(".gs-list [id=gs-opt-1]"))', 'name row gs-opt-151 rendered before close', 4000);
    await settle(page, 140);
    const beforeClose = await snap(page);
    const beforeCloseWindow = windowCheck(beforeClose, NAME_HITS, 0);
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
    const restoredWindow = windowCheck(restored, NAME_HITS, 0);
    const flowAfter = await flowBrief(page);
    await shot(page, '15-name-restored-done.png');
    check('name restore (completed): reopened record rebuilds from data as a window (26 rows at scrollTop 6600), keeps 找到 304 个结果, scrollTop, selected row and focus with no new _search request',
      beforeClose.selectedId === 'gs-opt-1' && beforeClose.active === 'gs-opt-1' && beforeCloseWindow.ok && beforeCloseWindow.expected.indices.length === 26
        && restored.overlayOpen === true && restored.inputValue === 'result' && restored.activeTab === '名称' && restored.state === 'results' && restored.summary === '找到 304 个结果'
        && scrollBeforeClose === 150 * 44 && Math.abs(restored.scrollTop - scrollBeforeClose) <= 1 && restoredWindow.ok && restored.rowCount === restoredWindow.expected.indices.length && restored.rowCount <= 26 && restored.listHeight === (NAME_HITS * 44) + 'px'
        && restored.rows.some((row) => row.id === 'gs-opt-151' && row.dataGsPath === 'result-150.txt')
        && restored.selectedId === 'gs-opt-1' && restored.active === 'gs-opt-1' && restored.rows.some((row) => row.id === 'gs-opt-1' && row.selected === 'true')
        && restored.moreHidden === true && restored.footHidden === false && restored.focus === 'gs-input'
        && flowAfter.allSearchCalls === callsBefore && flowAfter.requests.length === 1 && flowAfter.requests[0].completed === true && flowAfter.requests[0].done === true,
      { restored: { inputValue: restored.inputValue, activeTab: restored.activeTab, state: restored.state, summary: restored.summary, scrollTop: restored.scrollTop, scrollBeforeClose, rowCount: restored.rowCount, window: restoredWindow.expected, selectedId: restored.selectedId, active: restored.active, moreHidden: restored.moreHidden, focus: restored.focus }, flow: { callsBefore, callsAfter: flowAfter.allSearchCalls, requests: flowAfter.requests.length } });

    // interrupted name restore with selection + scroll (fresh page)
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await page.evaluate('window.__flow.set({ pauseAtHits: 30, cutAfterHits: null })');
    await typeQuery(page, 'result');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 30', 'name paused again after 30 hits', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 30 个结果"', 'name streaming summary 2');
    await settle(page, 120);
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await mustWait(page, 'document.getElementById("gs-input")?.getAttribute("aria-activedescendant") === "gs-opt-3"', 'name keyboard selection gs-opt-3', 4000);
    await settle(page, 120);
    await setScrollTop(page, 500);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-6]")) && Boolean(document.querySelector(".gs-list [id=gs-opt-3]"))', 'name interrupted window rows rendered', 4000);
    await settle(page, 140);
    const before = await snap(page);
    const beforeWindow = windowCheck(before, 30, 2);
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
    const restored2Window = windowCheck(restored2, 30, 2);
    const flowAfter2 = await flowBrief(page);
    await shot(page, '16-name-restored-interrupted.png');
    check('name restore (interrupted): 已找到 30 个结果 without loading row; scrollTop 500, selected gs-opt-3 (rendered even outside the window), aria-activedescendant and focus restored; no new request',
      before.selectedId === 'gs-opt-3' && before.active === 'gs-opt-3' && before.scrollTop === 500 && beforeWindow.ok
        && closedFlow.requests[0].aborted === true && closedFlow.requests[0].deliveredAtAbort === 30
        && restored2.overlayOpen === true && restored2.inputValue === 'result' && restored2.activeTab === '名称' && restored2.state === 'results' && restored2.summary === '已找到 30 个结果'
        && restored2.scrollTop === 500 && restored2Window.ok && restored2.rowCount === restored2Window.expected.indices.length && restored2.rowCount <= 30 && restored2.listHeight === (30 * 44) + 'px'
        && restored2.selectedId === 'gs-opt-3' && restored2.active === 'gs-opt-3' && restored2.rows.some((row) => row.id === 'gs-opt-3' && row.selected === 'true')
        && restored2.rows.some((row) => row.id === 'gs-opt-6') && !restored2.rows.some((row) => row.id === 'gs-opt-5')
        && restored2.moreHidden === true && restored2.footHidden === false && restored2.focus === 'gs-input'
        && flowAfter2.allSearchCalls === callsBeforeInterrupted && flowAfter2.requests.length === 1,
      { before: { selectedId: before.selectedId, active: before.active, scrollTop: before.scrollTop, window: beforeWindow.expected, rowCount: before.rowCount }, closed: { aborted: closedFlow.requests[0].aborted, deliveredAtAbort: closedFlow.requests[0].deliveredAtAbort }, restored: { summary: restored2.summary, scrollTop: restored2.scrollTop, selectedId: restored2.selectedId, active: restored2.active, window: restored2Window.expected, rowCount: restored2.rowCount, moreHidden: restored2.moreHidden, focus: restored2.focus }, flow: { callsBefore: callsBeforeInterrupted, callsAfter: flowAfter2.allSearchCalls, requests: flowAfter2.requests.length } });

    // parent-directory locate from a windowed name row (unchanged behavior)
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'result');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 304 个结果" && document.querySelector(".gs-more-wrap")?.hidden === true', 'name done for parent locate', 12000);
    await settle(page, 140);
    await realClick(page, '.gs-dir[data-gs-path="result"]');
    await mustWait(page, '!document.querySelector("[data-gs-overlay]") && Boolean(document.querySelector(".dir-row.is-return"))', 'name folder click locates parent row', 8000);
    await sleep(300);
    const locate = await page.evaluate('(() => { const row = document.querySelector(".dir-row.is-return"); const r = row ? row.getBoundingClientRect() : null; return { overlayClosed: !document.querySelector("[data-gs-overlay]"), name: row ? (row.dataset.name || row.dataset.file || null) : null, inView: Boolean(r) && r.top >= 0 && r.bottom <= innerHeight, record: sessionStorage.getItem("mirador:dir-return") }; })()');
    await shot(page, '17-name-parent-locate.png');
    check('name scope parent locate: clicking the folder row closes the overlay and locates/highlights result/ in the parent directory (unchanged)',
      locate.overlayClosed === true && locate.name === 'result' && locate.inView === true,
      locate);

    data.nameScope = {
      streaming: { summary: stream.summary, rowCount: stream.rowCount, window: streamWindow.expected, listHeight: stream.listHeight, firstRows: stream.rows.slice(0, 3).map((row) => ({ id: row.id, cls: row.className, icon: row.icon, path: row.pathText, marks: row.pathMarks, label: row.ariaLabel, dataPath: row.dataGsPath, href: row.href, h: row.h, borderBottom: row.borderBottom })) },
      done: { summary: doneTop.summary, rowCount: doneTop.rowCount, window: doneTopWindow.expected, listHeight: doneTop.listHeight, domTop: doneTop.dom, domMid: mid.dom, domBottom: bottom.dom, midWindow: midWindow.expected, bottomWindow: bottomWindow.expected, midRow: midRow && { id: midRow.id, path: midRow.pathText, label: midRow.ariaLabel }, tail: { row302: row302 && { cls: row302.className, path: row302.dataGsPath, text: row302.pathText, label: row302.ariaLabel }, row303: row303 && { path: row303.dataGsPath, href: row303.href }, row304: row304 && { path: row304.dataGsPath, text: row304.pathText, label: row304.ariaLabel, href: row304.href } } },
      restoredDone: { summary: restored.summary, scrollTop: restored.scrollTop, scrollBeforeClose, rowCount: restored.rowCount, window: restoredWindow.expected, selectedId: restored.selectedId, calls: flowAfter.allSearchCalls },
      restoredInterrupted: { summary: restored2.summary, scrollTop: restored2.scrollTop, selectedId: restored2.selectedId, active: restored2.active, rowCount: restored2.rowCount, window: restored2Window.expected, calls: flowAfter2.allSearchCalls },
      parentLocate: locate,
    };
  });
}

// ---------- scenario 5: partial failure + retry (content) ----------
async function failureRetryScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: 4 })');
    await typeQuery(page, 'needle');
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "results" && Boolean(document.querySelector(".gs-more-retry:not([hidden])")) && document.querySelector(".gs-summary")?.textContent === "已找到 4 条匹配"', 'partial failure row visible', 10000);
    await settle(page, 140);
    const failed = await snap(page);
    const failedFlow = await flowState(page);
    const failedReq = failedFlow.requests[0];
    const failedWindow = windowCheck(failed, 4, -1);
    await shot(page, '18-partial-failure.png');
    check('partial failure (stream cut after 4 hits, no done): 4 rows kept as 已找到 4 条匹配 with bottom error icon + 搜索失败，请重试。 + 重试 (visible), no whole-block failure',
      failed.state === 'results' && failed.summary === '已找到 4 条匹配' && failed.rowCount === 4 && failedWindow.ok && failed.listHeight === (4 * 44) + 'px'
        && failed.moreHidden === false && failed.moreStatusHidden === false && failed.moreStatusText === '搜索失败，请重试。' && failed.moreErrorIcon === true
        && failed.retryHidden === false && failed.retryText === '重试' && JSON.stringify(failed.moreVisibleButtons) === '["重试"]' && failed.spinner === 0
        && failed.stateBlocks === 0 && failed.failureBlock === false && failed.selectedId === null && failed.active === null && failed.rows.every((row) => row.selected === 'false')
        && failedReq.cut === true && failedReq.done === false && failedReq.deliveredHits === 4 && failedReq.linesSeen === 5 && failedReq.eventCounts.hit === 5 && failedFlow.requests.length === 1,
      { ui: { state: failed.state, summary: failed.summary, rowCount: failed.rowCount, window: failedWindow.expected, moreHidden: failed.moreHidden, moreStatusHidden: failed.moreStatusHidden, moreStatusText: failed.moreStatusText, moreErrorIcon: failed.moreErrorIcon, retryHidden: failed.retryHidden, retryText: failed.retryText, moreVisibleButtons: failed.moreVisibleButtons, spinner: failed.spinner }, request: { cut: failedReq.cut, done: failedReq.done, deliveredHits: failedReq.deliveredHits, linesSeen: failedReq.linesSeen, eventCounts: failedReq.eventCounts } });

    await page.evaluate('window.__flow.set({ pauseAtHits: 0, cutAfterHits: null })');
    await realClick(page, '[data-gs-more-retry]');
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.paused === true && window.__flow.brief().requests[1]?.deliveredHits === 0', 'retry paused at zero hits', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 0 条匹配"', 'retry summary zero', 5000);
    await settle(page, 140);
    const retryStart = await snap(page);
    const retryFlow = await flowBrief(page);
    const retryReq = retryFlow.requests[1];
    await shot(page, '19-retry-streaming.png');
    check('retry: rows/list clear, count returns to 已找到 0 条匹配, loading row returns and a new same-query/same-scope request starts from zero',
      retryStart.state === 'results' && retryStart.summary === '已找到 0 条匹配' && retryStart.rowCount === 0 && retryStart.listHeight === '0px' && retryStart.moreHidden === false
        && retryStart.moreStatusText === '正在搜索…' && retryStart.spinner === 1 && retryStart.retryHidden === true && retryStart.active === null
        && retryReq.id === 2 && retryReq.query === 'needle' && retryReq.scope === 'content' && retryReq.paused === true && retryReq.deliveredHits === 0
        && retryFlow.requests.length === 2 && retryFlow.requests[0].cut === true && retryFlow.requests[0].done === false,
      { ui: { state: retryStart.state, summary: retryStart.summary, rowCount: retryStart.rowCount, listHeight: retryStart.listHeight, moreHidden: retryStart.moreHidden, moreStatusText: retryStart.moreStatusText, spinner: retryStart.spinner }, request: { id: retryReq.id, query: retryReq.query, scope: retryReq.scope, paused: retryReq.paused, deliveredHits: retryReq.deliveredHits }, requests: retryFlow.requests.length });

    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'retry completes 60', 12000);
    await settle(page, 160);
    const retryDone = await snap(page);
    const retryDoneFlow = await flowBrief(page);
    const retryDoneWindow = windowCheck(retryDone, 60, -1);
    await shot(page, '20-retry-done.png');
    check('retry completes: 找到 60 条匹配, windowed rows render from the same data order (row 60 = a-30.txt line 2), loading hides, new request done',
      retryDone.state === 'results' && retryDone.summary === '找到 60 条匹配' && retryDone.listHeight === (60 * 44) + 'px' && retryDone.moreHidden === true && retryDone.spinner === 0
        && retryDoneWindow.ok && retryDone.selectedId === null && retryDone.active === null && retryDone.rows.every((row) => row.selected === 'false')
        && retryDoneFlow.requests.length === 2 && retryDoneFlow.requests[1].done === true && retryDoneFlow.requests[1].deliveredHits === 60 && retryDoneFlow.requests[1].completed === true,
      { summary: retryDone.summary, rowCount: retryDone.rowCount, window: retryDoneWindow.expected, listHeight: retryDone.listHeight, rows: retryDone.rows.map((row) => row.ariaLabel), req: { done: retryDoneFlow.requests[1].done, deliveredHits: retryDoneFlow.requests[1].deliveredHits } });

    data.failureRetry = {
      failure: { summary: failed.summary, rowCount: failed.rowCount, window: failedWindow.expected, statusText: failed.moreStatusText, retry: failed.retryText, moreErrorIcon: failed.moreErrorIcon, request: { cut: failedReq.cut, done: failedReq.done, deliveredHits: failedReq.deliveredHits, linesSeen: failedReq.linesSeen } },
      retryStart: { summary: retryStart.summary, rowCount: retryStart.rowCount, listHeight: retryStart.listHeight, request: { id: retryReq.id, query: retryReq.query, scope: retryReq.scope, deliveredHits: retryReq.deliveredHits } },
      retryDone: { summary: retryDone.summary, window: retryDoneWindow.expected, listHeight: retryDone.listHeight, request: { id: retryDoneFlow.requests[1].id, done: retryDoneFlow.requests[1].done, deliveredHits: retryDoneFlow.requests[1].deliveredHits } },
    };
  });
}

// ---------- scenario 6: zero hits / no-results / whole-block failure + retry (small root) ----------
async function zeroScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverSmall);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: 0, cutAfterHits: null })');
    await typeQuery(page, 'zzz-no-match-zzz');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 0', 'zero-hit stream paused before lines', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 0 条匹配"', 'zero streaming summary', 5000);
    await settle(page, 140);
    const zeroStream = await snap(page);
    await shot(page, '25-zero-streaming.png');
    check('zero-hit stream: 已找到 0 条匹配 + loading row; no no-results copy, no rows, no whole-block state',
      zeroStream.state === 'results' && zeroStream.summary === '已找到 0 条匹配' && zeroStream.rowCount === 0 && zeroStream.listHeight === '0px' && zeroStream.moreHidden === false && zeroStream.moreStatusHidden === false
        && zeroStream.moreStatusText === '正在搜索…' && zeroStream.spinner === 1 && zeroStream.retryHidden === true && zeroStream.noResultsCopy === false && zeroStream.stateBlocks === 0 && zeroStream.loadingBlocks === 0 && zeroStream.footHidden === false,
      { state: zeroStream.state, summary: zeroStream.summary, rowCount: zeroStream.rowCount, moreHidden: zeroStream.moreHidden, moreStatusText: zeroStream.moreStatusText, spinner: zeroStream.spinner, noResultsCopy: zeroStream.noResultsCopy, stateBlocks: zeroStream.stateBlocks, loadingBlocks: zeroStream.loadingBlocks });

    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "no-results"', 'zero-hit content done', 8000);
    await settle(page, 140);
    const zeroDone = await snap(page);
    await shot(page, '26-zero-no-results.png');
    await clickTab(page, 'name');
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.done === true && document.querySelector(".gs-results")?.dataset.state === "no-results"', 'name no-results done', 8000);
    await settle(page, 140);
    const nameNo = await snap(page);
    await shot(page, '27-name-no-results.png');
    check('zero-hit completion: content shows 没有找到匹配的内容。 and name shows 没有找到匹配的文件或目录。 with foot hidden and no summary/loading row',
      zeroDone.state === 'no-results' && zeroDone.stateText === '没有找到匹配的内容。' && zeroDone.noResultsCopy === true && zeroDone.footHidden === true && zeroDone.summary === null && zeroDone.moreHidden === null
        && nameNo.state === 'no-results' && nameNo.stateText === '没有找到匹配的文件或目录。' && nameNo.footHidden === true && nameNo.summary === null && nameNo.activeTab === '名称',
      { content: { state: zeroDone.state, text: zeroDone.stateText, footHidden: zeroDone.footHidden, summary: zeroDone.summary, moreHidden: zeroDone.moreHidden }, name: { state: nameNo.state, text: nameNo.stateText, footHidden: nameNo.footHidden, summary: nameNo.summary } });

    // back to content (same zero query re-runs and completes), then cut the stream before done -> whole-block failure
    await clickTab(page, 'content');
    await mustWait(page, 'window.__flow.brief().requests.length === 3 && window.__flow.brief().requests[2]?.done === true && document.querySelector(".gs-results")?.dataset.state === "no-results"', 'content zero no-results done', 8000);
    await settle(page, 120);
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: 0 })');
    await typeQuery(page, 'qqq-zero-fail-qqq');
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "failure" && Boolean(document.querySelector("[data-gs-retry]"))', 'zero-hit failure state', 8000);
    await settle(page, 160);
    const fail = await snap(page);
    const failFlow = await flowBrief(page);
    const failReq = failFlow.requests[failFlow.requests.length - 1];
    await shot(page, '28-zero-failure.png');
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
    await shot(page, '29-zero-retry-streaming.png');
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-results")?.dataset.state === "no-results" && window.__flow.brief().requests[' + beforeRetry + ']?.done === true', 'zero-hit retry done', 8000);
    await settle(page, 140);
    const retryDone = await snap(page);
    const retryDoneFlow = await flowBrief(page);
    await shot(page, '30-zero-retry-done.png');
    check('zero-hit failure: whole-block 搜索失败，请重试。/重试; retry restarts from 已找到 0 条匹配 + loading row and completes to the content no-results copy',
      failOk && retryStream.state === 'results' && retryStream.summary === '已找到 0 条匹配' && retryStream.rowCount === 0 && retryStream.listHeight === '0px' && retryStream.moreHidden === false && retryStream.spinner === 1
        && retryReq.query === 'qqq-zero-fail-qqq' && retryReq.scope === 'content' && retryReq.paused === true && retryReq.deliveredHits === 0 && retryReq.id > failReq.id
        && retryDone.state === 'no-results' && retryDone.stateText === '没有找到匹配的内容。' && retryDoneFlow.requests[beforeRetry].done === true,
      { fail: { state: fail.state, text: fail.stateText, failureBlock: fail.failureBlock, stateBlocks: fail.stateBlocks, errorRetry: fail.errorRetry, errorRetryVisible: fail.errorRetryVisible, rowCount: fail.rowCount, moreHidden: fail.moreHidden, footHidden: fail.footHidden }, failReq: { query: failReq.query, scope: failReq.scope, cut: failReq.cut, done: failReq.done, deliveredHits: failReq.deliveredHits }, retryStream: { state: retryStream.state, summary: retryStream.summary, rowCount: retryStream.rowCount, moreHidden: retryStream.moreHidden, spinner: retryStream.spinner }, retryReq: { id: retryReq.id, query: retryReq.query, scope: retryReq.scope, paused: retryReq.paused, deliveredHits: retryReq.deliveredHits }, retryDone: { state: retryDone.state, text: retryDone.stateText, done: retryDoneFlow.requests[beforeRetry].done } });

    data.zero = {
      streaming: { summary: zeroStream.summary, rowCount: zeroStream.rowCount, moreHidden: zeroStream.moreHidden, spinner: zeroStream.spinner, noResultsCopy: zeroStream.noResultsCopy },
      contentDone: { state: zeroDone.state, text: zeroDone.stateText, footHidden: zeroDone.footHidden },
      nameDone: { state: nameNo.state, text: nameNo.stateText, footHidden: nameNo.footHidden },
      failure: { state: fail.state, text: fail.stateText, retry: fail.errorRetry, rowCount: fail.rowCount, moreHidden: fail.moreHidden, request: { query: failReq.query, scope: failReq.scope, cut: failReq.cut, done: failReq.done, deliveredHits: failReq.deliveredHits } },
      retryStart: { state: retryStream.state, summary: retryStream.summary, rowCount: retryStream.rowCount, request: { id: retryReq.id, query: retryReq.query, scope: retryReq.scope, deliveredHits: retryReq.deliveredHits } },
      retryDone: { state: retryDone.state, text: retryDone.stateText, done: retryDoneFlow.requests[beforeRetry].done },
    };
  });
}

// ---------- scenario 7: click a row → interrupt + navigate + source range highlight + restore ----------
async function clickInterruptScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: 5, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 5', 'paused after 5 hits', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 5 条匹配"', 'summary 已找到 5 条匹配', 5000);
    await settle(page, 140);
    const unselected = await snap(page);
    const unselectedWindow = windowCheck(unselected, 5, -1);
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await mustWait(page, 'document.getElementById("gs-input")?.getAttribute("aria-activedescendant") === "gs-opt-1"', 'first ArrowDown selects gs-opt-1', 4000);
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await mustWait(page, 'document.getElementById("gs-input")?.getAttribute("aria-activedescendant") === "gs-opt-3"', 'keyboard selection gs-opt-3', 4000);
    await settle(page, 140);
    const before = await snap(page);
    const beforeWindow = windowCheck(before, 5, 2);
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
    await shot(page, '21-source-range-highlight.png');
    const highlight = await page.evaluate('(() => { const card = document.querySelector(".content-card")?.getBoundingClientRect(); const mark = document.querySelector(".source-target-match"); const mr = mark?.getBoundingClientRect(); const band = document.querySelector(".source-target-line")?.getBoundingClientRect(); const anchor = document.getElementById("L1")?.getBoundingClientRect(); return { pathname: location.pathname, hash: location.hash, matches: document.querySelectorAll(".source-target-match").length, bands: document.querySelectorAll(".source-target-line").length, markH: mr ? Math.round(mr.height) : 0, markW: mr ? Math.round(mr.width) : 0, bandH: band ? Math.round(band.height) : 0, anchorH: anchor ? Math.round(anchor.height) : 0, markVisible: Boolean(mr && card) && mr.top >= card.top && mr.bottom <= card.bottom, bandAligned: Boolean(band && anchor) ? Math.abs(band.top - anchor.top) <= 1 : false, markAligned: Boolean(mr && anchor) ? Math.abs(mr.top - anchor.top) <= 1 : false, pageText: document.querySelector(".content-card") ? document.querySelector(".content-card").textContent : "" }; })()');
    check('click interrupt: real click on selected row gs-opt-3 (a-02.txt line 1) closes the overlay, navigates to /a-02.txt#L1C1-6, aborts the fetch signal, cancels the reader and delivers no further hits',
      unselected.selectedId === null && unselected.active === null && unselected.rows.every((row) => row.selected === 'false') && unselectedWindow.ok
        && closed && highlight.pathname === '/a-02.txt' && highlight.hash === '#L1C1-6' && abortedReq.aborted === true && abortedReq.abortAt !== null && abortedReq.abortAt > abortedReq.startedAt
        && abortedReq.readerCancelled === true && abortedReq.cut === false && abortedReq.done === false && abortedReq.deliveredHits === 5 && abortedReq.deliveredAtAbort === 5
        && liveAfter.requests[0].deliveredHits === 5 && liveAfter.allSearchCalls === 1 && liveAfter.requests.length === 1,
      { unselected: { selectedId: unselected.selectedId, active: unselected.active, window: unselectedWindow.expected }, closed, pathname: highlight.pathname, hash: highlight.hash, abortedReq: { aborted: abortedReq.aborted, abortAt: abortedReq.abortAt, startedAt: abortedReq.startedAt, deliveredHits: abortedReq.deliveredHits, deliveredAtAbort: abortedReq.deliveredAtAbort, readerCancelled: abortedReq.readerCancelled, cut: abortedReq.cut, done: abortedReq.done, eventCounts: abortedReq.eventCounts }, afterWait: liveAfter.requests[0] ? liveAfter.requests[0].deliveredHits : null, archiveSavedAt: archive ? archive.savedAt : null });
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
    const restoredWindow = windowCheck(restored, 5, 2);
    const flowAfter = await flowBrief(page);
    await shot(page, '22-restored-after-click-jump.png');
    check('restore after jump (content): reopened interrupted record has 5 rows, 已找到 5 条匹配, no loading row, selected gs-opt-3 and aria-activedescendant, same scrollTop and focus; no new _search request',
      restored.overlayOpen === true && restored.inputValue === 'needle' && restored.activeTab === '内容' && restored.state === 'results' && restored.summary === '已找到 5 条匹配'
        && restored.rowCount === 5 && restoredWindow.ok && restored.listHeight === (5 * 44) + 'px'
        && restored.selectedId === 'gs-opt-3' && restored.active === 'gs-opt-3' && restored.rows.some((row) => row.id === 'gs-opt-3' && row.selected === 'true' && row.href === '/a-02.txt#L1C1-6')
        && Math.abs(restored.scrollTop - before.scrollTop) <= 1 && restored.moreHidden === true && restored.footHidden === false && restored.focus === 'gs-input'
        && flowAfter.allSearchCalls === beforeReopen.allSearchCalls && flowAfter.requests.length === beforeReopen.requests.length && flowAfter.requests[0].aborted === true,
      { restored: { summary: restored.summary, rowCount: restored.rowCount, window: restoredWindow.expected, selectedId: restored.selectedId, active: restored.active, scrollTop: restored.scrollTop, beforeScrollTop: before.scrollTop, moreHidden: restored.moreHidden, focus: restored.focus }, before: { selectedId: before.selectedId, scrollTop: before.scrollTop, window: beforeWindow.expected }, flow: { callsBefore: beforeReopen.allSearchCalls, callsAfter: flowAfter.allSearchCalls, requestsBefore: beforeReopen.requests.length, requestsAfter: flowAfter.requests.length } });

    // Enter on a restored record still searches (history highlight is not a fresh choice)
    await page.evaluate('window.__flow.set({ pauseAtHits: 0, cutAfterHits: null })');
    await pressKey(page, 'Enter', 'Enter', 13);
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.paused === true && window.__flow.brief().requests[1]?.deliveredHits === 0', 'restored record Enter starts a fresh request', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 0 条匹配"', 'restored record Enter search summary zero', 5000);
    await settle(page, 160);
    const enterAfter = await snap(page);
    const enterFlow = await flowBrief(page);
    const enterReq = enterFlow.requests[1];
    const enterPath = await page.evaluate('location.pathname');
    const enterOverlayOpen = await page.evaluate('Boolean(document.querySelector("[data-gs-overlay]"))');
    await shot(page, '38-restored-enter-researches.png');
    check('restore + Enter: Enter on a restored record (highlighted row from history) starts a fresh search from 0 instead of opening the row — no navigation, selection cleared, 已找到 0 条匹配 + loading row',
      enterAfter.overlayOpen === true && enterAfter.inputValue === 'needle' && enterAfter.activeTab === '内容' && enterAfter.summary === '已找到 0 条匹配'
        && enterAfter.state === 'results' && enterAfter.rowCount === 0 && enterAfter.listHeight === '0px' && enterAfter.moreHidden === false && enterAfter.spinner === 1
        && enterAfter.selectedId === null && enterAfter.active === null && enterAfter.rows.every((row) => row.selected === 'false')
        && enterPath === '/a-02.txt' && enterOverlayOpen === true
        && enterReq.query === 'needle' && enterReq.scope === 'content' && enterReq.paused === true && enterReq.deliveredHits === 0
        && enterFlow.requests.length === 2 && enterFlow.requests[0].aborted === true,
      { summary: enterAfter.summary, rowCount: enterAfter.rowCount, selectedId: enterAfter.selectedId, active: enterAfter.active, moreHidden: enterAfter.moreHidden, spinner: enterAfter.spinner, pathname: enterPath, overlayOpen: enterOverlayOpen, requests: enterFlow.requests.map((req) => ({ id: req.id, query: req.query, scope: req.scope, deliveredHits: req.deliveredHits, paused: req.paused, aborted: req.aborted })) });

    data.interrupt = {
      targetHref: '/a-02.txt#L1C1-6',
      abort: { aborted: abortedReq.aborted, abortAt: abortedReq.abortAt, startedAt: abortedReq.startedAt, deliveredHits: abortedReq.deliveredHits, deliveredAtAbort: abortedReq.deliveredAtAbort, readerCancelled: abortedReq.readerCancelled, cut: abortedReq.cut, done: abortedReq.done, eventCounts: abortedReq.eventCounts },
      highlight,
      before: { selectedId: before.selectedId, scrollTop: before.scrollTop, window: beforeWindow.expected },
      restored: { summary: restored.summary, rowCount: restored.rowCount, window: restoredWindow.expected, selectedId: restored.selectedId, active: restored.active, scrollTop: restored.scrollTop, calls: flowAfter.allSearchCalls, requests: flowAfter.requests.length },
      unselectedBeforeArrow: { selectedId: unselected.selectedId, active: unselected.active, window: unselectedWindow.expected },
      enterSearch: { summary: enterAfter.summary, rowCount: enterAfter.rowCount, selectedId: enterAfter.selectedId, active: enterAfter.active, pathname: enterPath, overlayOpen: enterOverlayOpen, calls: enterFlow.allSearchCalls, requests: enterFlow.requests.length, request: { id: enterReq.id, query: enterReq.query, scope: enterReq.scope, deliveredHits: enterReq.deliveredHits } },
    };
  });
}

// ---------- scenario 8: interrupted content restore with scroll + off-screen selected row ----------
async function interruptedScrollRestoreScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: 35, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 35', 'paused after 35 hits', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 35 条匹配"', 'summary 已找到 35 条匹配', 5000);
    await settle(page, 140);
    const preSelect = await snap(page);
    const preSelectWindow = windowCheck(preSelect, 35, -1);
    for (let i = 0; i < 5; i += 1) await pressKey(page, 'ArrowUp', 'ArrowUp', 38);
    await mustWait(page, 'document.getElementById("gs-input")?.getAttribute("aria-activedescendant") === "gs-opt-31"', 'keyboard selection gs-opt-31', 4000);
    await settle(page, 140);
    await setScrollTop(page, 300);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-1]")) && Boolean(document.querySelector(".gs-list [id=gs-opt-31]"))', 'interrupted restored window rows rendered', 4000);
    await settle(page, 140);
    const before = await snap(page);
    const beforeWindow = windowCheck(before, 35, 30);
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
    const restoredWindow = windowCheck(restored, 35, 30);
    const flowAfter = await flowBrief(page);
    await shot(page, '23-restored-interrupted-scroll.png');
    check('restore (interrupted content, scroll + off-screen selection): no default selection before ArrowUp (window = viewport ±6); after 5×ArrowUp from none, 已找到 35 条匹配 with no loading row, scrollTop 300, selected gs-opt-31 (a-16.txt line 1) rendered outside the window and active, window = viewport ±6 + selected; no new request',
      preSelect.selectedId === null && preSelect.active === null && preSelect.rows.every((row) => row.selected === 'false') && preSelectWindow.ok
        && before.selectedId === 'gs-opt-31' && before.active === 'gs-opt-31' && before.scrollTop === 300 && beforeWindow.ok
        && closedFlow.requests[0].aborted === true && closedFlow.requests[0].deliveredAtAbort === 35
        && restored.overlayOpen === true && restored.inputValue === 'needle' && restored.activeTab === '内容' && restored.state === 'results' && restored.summary === '已找到 35 条匹配'
        && restored.scrollTop === 300 && restoredWindow.ok && restored.rowCount === restoredWindow.expected.indices.length && restored.listHeight === (35 * 44) + 'px'
        && restored.selectedId === 'gs-opt-31' && restored.selectedIdx === 30 && restored.active === 'gs-opt-31'
        && restored.rows.some((row) => row.id === 'gs-opt-31' && row.selected === 'true' && row.ariaLabel === '打开 a-16.txt 第 1 行')
        && restored.rows.some((row) => row.id === 'gs-opt-1') && restored.rows.some((row) => row.index === 30) && restored.rows.filter((row) => row.index !== 30).length === restoredWindow.expected.end - restoredWindow.expected.start
        && restored.moreHidden === true && restored.footHidden === false && restored.focus === 'gs-input'
        && flowAfter.allSearchCalls === callsBefore && flowAfter.requests.length === 1,
      { preSelect: { selectedId: preSelect.selectedId, active: preSelect.active, window: preSelectWindow.expected, rowCount: preSelect.rowCount }, before: { selectedId: before.selectedId, active: before.active, scrollTop: before.scrollTop, window: beforeWindow.expected, rowCount: before.rowCount }, closed: { aborted: closedFlow.requests[0].aborted, deliveredAtAbort: closedFlow.requests[0].deliveredAtAbort }, restored: { summary: restored.summary, scrollTop: restored.scrollTop, selectedId: restored.selectedId, selectedIdx: restored.selectedIdx, active: restored.active, window: restoredWindow.expected, rowCount: restored.rowCount, renderedIds: restored.rows.map((row) => row.id), moreHidden: restored.moreHidden, focus: restored.focus }, flow: { callsBefore, callsAfter: flowAfter.allSearchCalls, requests: flowAfter.requests.length } });
    data.interruptedRestore = {
      preSelect: { selectedId: preSelect.selectedId, active: preSelect.active, window: preSelectWindow.expected, rowCount: preSelect.rowCount },
      before: { selectedId: before.selectedId, scrollTop: before.scrollTop, window: beforeWindow.expected, rowCount: before.rowCount },
      restored: { summary: restored.summary, scrollTop: restored.scrollTop, selectedId: restored.selectedId, active: restored.active, window: restoredWindow.expected, rowCount: restored.rowCount, renderedIds: restored.rows.map((row) => row.id), calls: flowAfter.allSearchCalls, requests: flowAfter.requests.length },
    };
  });
}

// ---------- scenario 9: completed content restore with scroll ----------
async function completedScrollRestoreScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'completed content search', 12000);
    await settle(page, 150);
    const donePre = await snap(page);
    const donePreWindow = windowCheck(donePre, 60, -1);
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await mustWait(page, 'document.getElementById("gs-input")?.getAttribute("aria-activedescendant") === "gs-opt-1" && document.querySelector(".gs-item[aria-selected=true]")?.id === "gs-opt-1"', 'completed content ArrowDown selects gs-opt-1', 4000);
    await settle(page, 120);
    await setScrollTop(page, 500);
    await mustWait(page, 'Boolean(document.querySelector(".gs-list [id=gs-opt-6]")) && Boolean(document.querySelector(".gs-list [id=gs-opt-1]"))', 'row gs-opt-6 rendered after scroll', 4000);
    await settle(page, 140);
    const before = await snap(page);
    const beforeWindow = windowCheck(before, 60, 0);
    const callsBefore = (await flowBrief(page)).allSearchCalls;
    await pressKey(page, 'Escape', 'Escape', 27);
    await mustWait(page, '!document.querySelector("[data-gs-overlay]")', 'completed content closed by Escape', 4000);
    await sleep(180);
    await realClick(page, '#gs-trigger');
    await mustWait(page, 'Boolean(document.querySelector("[data-gs-overlay]")) && document.activeElement?.id === "gs-input"', 'reopened completed content record', 5000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配"', 'restored completed content summary', 5000);
    await settle(page, 180);
    const restored = await snap(page);
    const restoredWindow = windowCheck(restored, 60, 0);
    const flowAfter = await flowBrief(page);
    await shot(page, '24-restored-completed-scroll.png');
    check('restore (completed content): no default selection at done; ArrowDown selects gs-opt-1, scroll to 500 keeps it rendered outside the window (viewport ±6 + selected = 26 rows); reopened record shows 找到 60 条匹配, keeps scrollTop/selection/focus, no loading and no new _search request',
      donePre.selectedId === null && donePre.active === null && donePre.rows.every((row) => row.selected === 'false') && donePreWindow.ok
        && before.selectedId === 'gs-opt-1' && before.active === 'gs-opt-1' && before.scrollTop === 500 && beforeWindow.ok && restored.overlayOpen === true && restored.inputValue === 'needle' && restored.activeTab === '内容' && restored.state === 'results' && restored.summary === '找到 60 条匹配'
        && restored.scrollTop === 500 && restoredWindow.ok && restored.rowCount === restoredWindow.expected.indices.length && restored.listHeight === (60 * 44) + 'px'
        && restored.selectedId === 'gs-opt-1' && restored.active === 'gs-opt-1' && restored.rows.some((row) => row.id === 'gs-opt-1' && row.selected === 'true')
        && restored.rows.some((row) => row.id === 'gs-opt-6') && restored.moreHidden === true && restored.footHidden === false && restored.focus === 'gs-input'
        && flowAfter.allSearchCalls === callsBefore && flowAfter.requests.length === 1 && flowAfter.requests[0].done === true,
      { donePre: { selectedId: donePre.selectedId, active: donePre.active, window: donePreWindow.expected, rowCount: donePre.rowCount }, before: { selectedId: before.selectedId, active: before.active, scrollTop: before.scrollTop, window: beforeWindow.expected, rowCount: before.rowCount }, restored: { summary: restored.summary, scrollTop: restored.scrollTop, window: restoredWindow.expected, rowCount: restored.rowCount, renderedIds: restored.rows.map((row) => row.id), selectedId: restored.selectedId, active: restored.active, moreHidden: restored.moreHidden, focus: restored.focus }, flow: { callsBefore, callsAfter: flowAfter.allSearchCalls, requests: flowAfter.requests.length, done: flowAfter.requests[0].done } });
    data.completedRestore = {
      donePre: { selectedId: donePre.selectedId, active: donePre.active, window: donePreWindow.expected, rowCount: donePre.rowCount },
      before: { selectedId: before.selectedId, active: before.active, scrollTop: before.scrollTop, window: beforeWindow.expected, rowCount: before.rowCount },
      restored: { summary: restored.summary, scrollTop: restored.scrollTop, window: restoredWindow.expected, rowCount: restored.rowCount, selectedId: restored.selectedId, active: restored.active, calls: flowAfter.allSearchCalls, requests: flowAfter.requests.length },
    };
  });
}

// ---------- scenario 10: rows over --max-preview (locate:false; click opens lightweight page at top) ----------
async function maxPreviewScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverOver);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'overlimit');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 3 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelectorAll(".gs-list [role=option]").length === 3', 'over-limit rows done', 10000);
    await settle(page, 140);
    const rows = await snap(page);
    await shot(page, '31-locate-false-rows.png');
    const [over1, over3, small] = rows.rows;
    check('--max-preview=300 rows: oversized.txt rows carry locate:false aria/title copy (仅打开文件 / 文件过大，仅打开文件) and a plain file href without #L; small.txt row keeps #L1C1-9 with 第 1 行 copy',
      rows.summary === '找到 3 条匹配' && rows.rowCount === 3 && rows.listHeight === (3 * 44) + 'px'
        && over1.href === '/oversized.txt' && !over1.href.includes('#') && !over1.href.includes('?raw') && over1.ariaLabel === '打开 oversized.txt（仅打开文件）' && over1.title === 'oversized.txt（文件过大，仅打开文件）' && over1.fileName === 'oversized.txt' && over1.lineNumber === '1' && JSON.stringify(over1.snippetMarks) === '["overlimit"]'
        && over3.href === '/oversized.txt' && over3.ariaLabel === '打开 oversized.txt（仅打开文件）' && over3.title === 'oversized.txt（文件过大，仅打开文件）' && over3.lineNumber === '3'
        && small.href === '/small.txt#L1C1-9' && small.ariaLabel === '打开 small.txt 第 1 行' && small.title === 'small.txt' && small.fileName === 'small.txt' && small.lineNumber === '1' && small.snippetText === 'overlimit small line' && JSON.stringify(small.snippetMarks) === '["overlimit"]',
      { rows: rows.rows.map((row) => ({ id: row.id, href: row.href, label: row.ariaLabel, title: row.title, file: row.fileName, line: row.lineNumber, snippet: row.snippetText, marks: row.snippetMarks })) });

    await realClick(page, '#gs-opt-1');
    await mustWait(page, 'location.pathname === "/oversized.txt" && location.hash === "" && !document.querySelector("[data-gs-overlay]")', 'oversized row opens /oversized.txt without hash', 10000);
    await mustWait(page, 'Boolean(document.querySelector("[data-source-lite]"))', 'lightweight source page rendered', 8000);
    await sleep(400);
    const lite = await page.evaluate('(() => { const card = document.querySelector(".content-card"); const notice = document.querySelector(".source-lite-notice"); return { pathname: location.pathname, hash: location.hash, overlayClosed: !document.querySelector("[data-gs-overlay]"), lite: Boolean(document.querySelector("[data-source-lite]")), notice: notice ? notice.textContent : "", matches: document.querySelectorAll(".source-target-match").length, bands: document.querySelectorAll(".source-target-line").length, gutterAnchors: document.querySelectorAll(".gutter a").length, cardScrollTop: card ? Math.round(card.scrollTop) : -1, sourceWrap: Boolean(document.querySelector(".source-wrap")) }; })()');
    await shot(page, '32-locate-false-lightweight-top.png');
    check('over --max-preview click: opens /oversized.txt with no hash, lightweight source page (data-source-lite=1 + notice) at the top, no range highlight and no #L anchors',
      lite.pathname === '/oversized.txt' && lite.hash === '' && lite.overlayClosed === true && lite.lite === true && lite.sourceWrap === true
        && lite.notice.includes('轻量源码模式') && lite.notice.includes('文件超过预览上限')
        && lite.matches === 0 && lite.bands === 0 && lite.gutterAnchors === 0 && lite.cardScrollTop === 0,
      lite);

    // small (locatable) row still opens the source page at the matched line with a 21px range highlight
    await freshPage(page, serverOver);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'overlimit');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 3 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true', 'over-limit rows done again', 10000);
    await settle(page, 140);
    await realClick(page, '#gs-opt-3');
    await mustWait(page, 'location.pathname === "/small.txt" && location.hash === "#L1C1-9" && !document.querySelector("[data-gs-overlay]")', 'small row opens /small.txt#L1C1-9', 10000);
    await mustWait(page, 'document.querySelectorAll(".source-target-match").length === 1', 'small source match highlight', 8000);
    await sleep(400);
    const smallHighlight = await page.evaluate('(() => { const card = document.querySelector(".content-card")?.getBoundingClientRect(); const mark = document.querySelector(".source-target-match"); const mr = mark?.getBoundingClientRect(); const band = document.querySelector(".source-target-line")?.getBoundingClientRect(); const anchor = document.getElementById("L1")?.getBoundingClientRect(); return { pathname: location.pathname, hash: location.hash, matches: document.querySelectorAll(".source-target-match").length, bands: document.querySelectorAll(".source-target-line").length, markH: mr ? Math.round(mr.height) : 0, markW: mr ? Math.round(mr.width) : 0, bandH: band ? Math.round(band.height) : 0, anchorH: anchor ? Math.round(anchor.height) : 0, markVisible: Boolean(mr && card) && mr.top >= card.top && mr.bottom <= card.bottom, bandAligned: Boolean(band && anchor) ? Math.abs(band.top - anchor.top) <= 1 : false, markAligned: Boolean(mr && anchor) ? Math.abs(mr.top - anchor.top) <= 1 : false, pageText: document.querySelector(".content-card") ? document.querySelector(".content-card").textContent : "" }; })()');
    await shot(page, '33-locate-true-small-highlight.png');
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

// ---------- scenario 11: mobile 390 streaming ----------
async function mobileScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(390, 844);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: 2, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 2', 'mobile paused 2 hits', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 2 条匹配" && document.querySelectorAll(".gs-list [role=option]").length === 2', 'mobile summary', 5000);
    await settle(page, 160);
    const mobile = await snap(page);
    const geom = await page.evaluate('(() => { const body = document.querySelector(".gs-body"); const list = document.querySelector(".gs-list"); const more = document.querySelector(".gs-more-wrap"); const dialog = document.querySelector(".gs-dialog"); const br = body.getBoundingClientRect(); const mr = more.getBoundingClientRect(); const dr = dialog.getBoundingClientRect(); return { innerWidth, innerHeight, docScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth, bodyScrollWidthInner: body.scrollWidth, bodyClientWidth: body.clientWidth, listClientWidth: list.clientWidth, listScrollWidth: list.scrollWidth, dialogLeft: dr.left, dialogRight: dr.right, dialogWidth: dr.width, dialogHeight: dr.height, moreRect: { top: mr.top, bottom: mr.bottom, height: mr.height }, bodyRect: { top: br.top, bottom: br.bottom, height: br.height }, footDisplay: document.querySelector(".gs-foot") ? getComputedStyle(document.querySelector(".gs-foot")).display : null }; })()');
    await shot(page, '34-mobile-streaming.png');
    check('mobile 390: content flat rows are 48px tall with snippet + file/line meta, bottom loading row visible, no horizontal overflow, no stop button',
      mobile.summary === '已找到 2 条匹配' && mobile.rowH === 48 && mobile.rowCount === 2 && mobile.rows.every((row) => row.h === 48 && row.isFlat && row.borderBottom === '1px')
        && mobile.rows[0].topStyle === '0px' && mobile.rows[1].topStyle === '48px' && mobile.rows[0].fileName === 'a-01.txt' && mobile.rows[0].lineNumber === '1' && mobile.rows[1].lineNumber === '2'
        && mobile.listHeight === '96px' && mobile.moreHidden === false && mobile.spinner === 1 && mobile.moreStatusText === '正在搜索…' && mobile.stopButtons === 0 && mobile.paginationCopy === false && mobile.oldClasses.groups === 0
        && geom.moreRect.bottom <= geom.innerHeight + 1 && geom.moreRect.top >= geom.bodyRect.bottom - 1 && geom.bodyRect.height > 200
        && geom.docScrollWidth <= geom.innerWidth + 1 && geom.bodyScrollWidth <= geom.innerWidth + 1 && geom.bodyScrollWidthInner <= geom.bodyClientWidth + 1
        && geom.listScrollWidth <= geom.listClientWidth + 1 && geom.dialogLeft >= -1 && geom.dialogRight <= geom.innerWidth + 1 && geom.dialogWidth <= geom.innerWidth + 1
        && geom.dialogHeight <= geom.innerHeight + 1 && geom.footDisplay === 'none'
        && mobile.selectedId === null && mobile.active === null && mobile.rows.every((row) => row.selected === 'false'),
      { snap: { summary: mobile.summary, rowH: mobile.rowH, rowCount: mobile.rowCount, rows: mobile.rows.map((row) => ({ id: row.id, top: row.topStyle, h: row.h, file: row.fileName, line: row.lineNumber, snippet: row.snippetText, marks: row.snippetMarks, label: row.ariaLabel, href: row.href })), listHeight: mobile.listHeight, moreHidden: mobile.moreHidden, spinner: mobile.spinner, moreStatusText: mobile.moreStatusText, stopButtons: mobile.stopButtons }, geom });
    data.mobile = { ...geom, rowH: mobile.rowH, rowCount: mobile.rowCount, summary: mobile.summary, listHeight: mobile.listHeight, rows: mobile.rows.map((row) => ({ id: row.id, top: row.topStyle, h: row.h, file: row.fileName, line: row.lineNumber, snippet: row.snippetText, label: row.ariaLabel, href: row.href })) };
  });
}

// ---------- scenario 11: Enter semantics (debounce / no selection / ArrowDown+Enter) ----------
async function enterSearchScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: 0, cutAfterHits: null })');
    // Record the real input/keydown timestamps in-page to prove Enter beat the 300ms debounce.
    await page.evaluate('(() => { const i = document.getElementById("gs-input"); i.addEventListener("input", () => { window.__typedAt = performance.now(); }, { once: true }); i.addEventListener("keydown", (event) => { if (event.key === "Enter") window.__enterAt = performance.now(); }, true); })()');
    await typeQuery(page, 'needle');
    await pressKey(page, 'Enter', 'Enter', 13);
    await mustWait(page, 'window.__flow.brief().requests.length === 1 && window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 0', 'Enter during debounce starts the search immediately', 3000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 0 条匹配"', 'Enter search summary zero', 3000);
    await settle(page, 140);
    const debounce = await snap(page);
    const debounceFlow = await flowBrief(page);
    const debounceReq = debounceFlow.requests[0];
    const timings = await page.evaluate('({ typedAt: window.__typedAt, enterAt: window.__enterAt, startedAt: window.__flow.brief().requests[0].startedAt, pathname: location.pathname, overlayOpen: Boolean(document.querySelector("[data-gs-overlay]")), count: window.__flow.brief().requests.length })');
    const enterDelta = timings.startedAt - timings.enterAt;
    const pendingBeforeEnter = timings.enterAt - timings.typedAt;
    await shot(page, '39-enter-debounce-search.png');
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && window.__flow.brief().requests[0]?.done === true', 'debounce Enter search completes', 12000);
    await settle(page, 140);
    const afterDebounce = await snap(page);
    const afterDebounceFlow = await flowBrief(page);
    check('Enter during the 300ms debounce: Enter starts the search immediately (<150ms after keydown, while the debounce is still pending) with one request only, no navigation and no selection; results then complete to 找到 60 条匹配',
      pendingBeforeEnter >= 0 && pendingBeforeEnter < 300 && enterDelta >= 0 && enterDelta < 150
        && timings.count === 1 && afterDebounceFlow.requests.length === 1
        && debounce.state === 'results' && debounce.summary === '已找到 0 条匹配' && debounce.rowCount === 0 && debounce.moreHidden === false && debounce.spinner === 1
        && debounce.selectedId === null && debounce.active === null && timings.pathname === '/' && timings.overlayOpen === true
        && afterDebounce.summary === '找到 60 条匹配' && afterDebounce.rowCount === 19 && afterDebounce.selectedId === null && afterDebounce.active === null,
      { pendingDebounceMs: Math.round(pendingBeforeEnter * 100) / 100, enterToRequestMs: Math.round(enterDelta * 100) / 100, timings, requests: afterDebounceFlow.requests.length, debounce: { summary: debounce.summary, rowCount: debounce.rowCount, moreHidden: debounce.moreHidden, spinner: debounce.spinner, selectedId: debounce.selectedId, active: debounce.active }, after: { summary: afterDebounce.summary, rowCount: afterDebounce.rowCount, selectedId: afterDebounce.selectedId, active: afterDebounce.active } });

    // Enter with no explicit selection on completed results: re-runs the search from zero, does not navigate
    await page.evaluate('window.__flow.set({ pauseAtHits: 0, cutAfterHits: null })');
    await pressKey(page, 'Enter', 'Enter', 13);
    await mustWait(page, 'window.__flow.brief().requests.length === 2 && window.__flow.brief().requests[1]?.paused === true && window.__flow.brief().requests[1]?.deliveredHits === 0', 'Enter with no selection starts a new request', 8000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 0 条匹配"', 'no-selection Enter summary zero', 5000);
    await settle(page, 160);
    const reSearch = await snap(page);
    const reFlow = await flowBrief(page);
    const reReq = reFlow.requests[1];
    const rePath = await page.evaluate('location.pathname');
    const reOverlay = await page.evaluate('Boolean(document.querySelector("[data-gs-overlay]"))');
    await shot(page, '40-enter-no-selection-research.png');
    await page.evaluate('window.__flow.releaseAll()');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 60 条匹配" && window.__flow.brief().requests[1]?.done === true', 'no-selection Enter re-search completes', 12000);
    await settle(page, 160);
    const reDone = await snap(page);
    const reDoneFlow = await flowBrief(page);
    check('Enter with no explicit selection (completed results): re-runs the same query/scope from zero as a new request (0 rows, 已找到 0 条匹配 + loading → 找到 60 条匹配), never navigates and leaves the selection empty',
      reSearch.state === 'results' && reSearch.summary === '已找到 0 条匹配' && reSearch.rowCount === 0 && reSearch.listHeight === '0px' && reSearch.moreHidden === false && reSearch.spinner === 1
        && reSearch.selectedId === null && reSearch.active === null && rePath === '/' && reOverlay === true
        && reReq.id === 2 && reReq.query === 'needle' && reReq.scope === 'content' && reReq.paused === true && reReq.deliveredHits === 0
        && reFlow.requests.length === 2 && reFlow.requests[0].done === true && reFlow.requests[0].deliveredHits === 60
        && reDone.summary === '找到 60 条匹配' && reDone.selectedId === null && reDone.active === null && reDoneFlow.requests[1].done === true && reDoneFlow.requests[1].deliveredHits === 60 && reDoneFlow.requests.length === 2,
      { reSearch: { summary: reSearch.summary, rowCount: reSearch.rowCount, moreHidden: reSearch.moreHidden, spinner: reSearch.spinner, selectedId: reSearch.selectedId, active: reSearch.active }, pathname: rePath, overlayOpen: reOverlay, request: { id: reReq.id, query: reReq.query, scope: reReq.scope, deliveredHits: reReq.deliveredHits, paused: reReq.paused }, requests: reDoneFlow.requests.map((req) => ({ id: req.id, done: req.done, deliveredHits: req.deliveredHits })) });

    // ArrowDown selection + Enter opens the chosen row (and interrupts the paused stream)
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: 5, cutAfterHits: null })');
    await typeQuery(page, 'needle');
    await mustWait(page, 'window.__flow.brief().requests[0]?.paused === true && window.__flow.brief().requests[0]?.deliveredHits === 5', 'paused after 5 hits for Enter', 10000);
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "已找到 5 条匹配"', 'summary 已找到 5 条匹配 for Enter', 5000);
    await settle(page, 140);
    const preEnter = await snap(page);
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await mustWait(page, 'document.getElementById("gs-input")?.getAttribute("aria-activedescendant") === "gs-opt-1" && document.querySelector(".gs-item[aria-selected=true]")?.id === "gs-opt-1"', 'ArrowDown selects gs-opt-1', 4000);
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await mustWait(page, 'document.getElementById("gs-input")?.getAttribute("aria-activedescendant") === "gs-opt-2" && document.querySelector(".gs-item[aria-selected=true]")?.id === "gs-opt-2"', 'second ArrowDown selects gs-opt-2', 4000);
    await settle(page, 140);
    const selected = await snap(page);
    await pressKey(page, 'Enter', 'Enter', 13);
    await mustWait(page, 'location.pathname === "/a-01.txt" && location.hash === "#L2C1-6"', 'Enter opens selected row /a-01.txt#L2C1-6', 10000);
    await mustWait(page, 'document.querySelectorAll(".source-target-match").length === 1', 'Enter jump source highlight present', 8000);
    await sleep(420);
    const enterLive = await flowState(page);
    const enterAborted = enterLive.requests[0];
    const enterHighlight = await page.evaluate('(() => { const card = document.querySelector(".content-card")?.getBoundingClientRect(); const mark = document.querySelector(".source-target-match"); const mr = mark?.getBoundingClientRect(); const band = document.querySelector(".source-target-line")?.getBoundingClientRect(); const anchor = document.getElementById("L2")?.getBoundingClientRect(); return { pathname: location.pathname, hash: location.hash, overlayClosed: !document.querySelector("[data-gs-overlay]"), matches: document.querySelectorAll(".source-target-match").length, bands: document.querySelectorAll(".source-target-line").length, markH: mr ? Math.round(mr.height) : 0, markW: mr ? Math.round(mr.width) : 0, bandH: band ? Math.round(band.height) : 0, anchorH: anchor ? Math.round(anchor.height) : 0, markVisible: Boolean(mr && card) && mr.top >= card.top && mr.bottom <= card.bottom, bandAligned: Boolean(band && anchor) ? Math.abs(band.top - anchor.top) <= 1 : false, markAligned: Boolean(mr && anchor) ? Math.abs(mr.top - anchor.top) <= 1 : false, pageText: document.querySelector(".content-card") ? document.querySelector(".content-card").textContent : "" }; })()');
    await shot(page, '41-enter-opens-selected-row.png');
    check('Enter with ArrowDown selection: ArrowDown from no selection selects gs-opt-1 then gs-opt-2 (a-01.txt line 2); Enter opens it at /a-01.txt#L2C1-6, closes the overlay, aborts the stream (5 hits delivered) and lands on the 21px range highlight',
      preEnter.selectedId === null && preEnter.active === null && preEnter.rows.every((row) => row.selected === 'false')
        && selected.selectedId === 'gs-opt-2' && selected.active === 'gs-opt-2' && selected.rows.some((row) => row.id === 'gs-opt-2' && row.selected === 'true' && row.ariaLabel === '打开 a-01.txt 第 2 行' && row.href === '/a-01.txt#L2C1-6')
        && enterHighlight.pathname === '/a-01.txt' && enterHighlight.hash === '#L2C1-6' && enterHighlight.overlayClosed === true
        && enterAborted.aborted === true && enterAborted.deliveredAtAbort === 5 && enterAborted.readerCancelled === true && enterAborted.done === false
        && enterHighlight.matches === 1 && enterHighlight.bands === 1 && enterHighlight.markH === 21 && enterHighlight.markW > 0 && enterHighlight.bandH === 21 && enterHighlight.anchorH === 21
        && enterHighlight.markVisible === true && enterHighlight.bandAligned === true && enterHighlight.markAligned === true && enterHighlight.pageText.includes('needle second line of a-01.txt'),
      { preEnter: { selectedId: preEnter.selectedId, active: preEnter.active }, selected: { selectedId: selected.selectedId, active: selected.active, label: selected.rows.find((row) => row.id === 'gs-opt-2')?.ariaLabel }, aborted: { aborted: enterAborted.aborted, deliveredAtAbort: enterAborted.deliveredAtAbort, readerCancelled: enterAborted.readerCancelled, done: enterAborted.done }, highlight: enterHighlight });

    data.enter = {
      debounce: { pendingDebounceMs: Math.round(pendingBeforeEnter * 100) / 100, enterToRequestMs: Math.round(enterDelta * 100) / 100, requests: afterDebounceFlow.requests.length, summary: debounce.summary, afterSummary: afterDebounce.summary, selectedId: debounce.selectedId, active: debounce.active, pathname: timings.pathname, overlayOpen: timings.overlayOpen },
      noSelectionReSearch: { summary: reSearch.summary, rowCount: reSearch.rowCount, request: { id: reReq.id, query: reReq.query, scope: reReq.scope, deliveredHits: reReq.deliveredHits }, afterSummary: reDone.summary, pathname: rePath, overlayOpen: reOverlay, requests: reDoneFlow.requests.length },
      arrowEnterOpen: { preSelected: preEnter.selectedId, selectedId: selected.selectedId, active: selected.active, aborted: enterAborted.aborted, deliveredAtAbort: enterAborted.deliveredAtAbort, highlight: enterHighlight },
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

async function fixedColumnsScenario() {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'coltoken');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 4 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelectorAll(".gs-flat-row").length === 4', 'fixed columns desktop done', 12000);
    await settle(page, 160);
    const cols = await page.evaluate(COLS_EXPR);
    const sum = columnSummary(cols);
    const row0 = await snap(page);
    await shot(page, '35-fixed-columns-desktop.png');
    const expectedLabels = ['打开 ' + COL_SHORT_NAME + ' 第 1 行', '打开 ' + COL_SHORT_NAME + ' 第 250 行', '打开 ' + COL_SHORT_NAME + ' 第 1000 行', '打开 ' + COL_LONG_NAME + ' 第 1 行'];
    const expectedHrefs = ['/' + COL_SHORT_NAME + '#L1C1-8', '/' + COL_SHORT_NAME + '#L250C1-8', '/' + COL_SHORT_NAME + '#L1000C1-8', '/' + COL_LONG_NAME + '#L1C1-8'];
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
      && cols.rowCount === 4 && cols.listHeight === (4 * 44) + 'px';
    check('fixed columns (desktop 1440): 3 tracks 1fr / 220px / 56px with 16px gaps, .gs-meta display:contents, snippet in plain 13/20 ellipsis, file name right-aligned ellipsis, line number right-aligned tabular; same column edges for short/long names and lines 1/250/1000 (long name truncated, title = full path)',
      desktopOk,
      { columns: sum, labels: cols.rowLabels, hrefs: cols.rowHrefs, titles: cols.rowTitles, selectedId: cols.selectedId, active: cols.active });

    // selection must not change any column geometry
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await mustWait(page, 'document.getElementById("gs-input")?.getAttribute("aria-activedescendant") === "gs-opt-1" && document.querySelector(".gs-item[aria-selected=true]")?.id === "gs-opt-1"', 'columns desktop ArrowDown selects gs-opt-1', 4000);
    await settle(page, 140);
    const colsSelected = await page.evaluate(COLS_EXPR);
    const sumSelected = columnSummary(colsSelected);
    await shot(page, '36-fixed-columns-desktop-selected.png');
    const geometrySame = (a, b) => JSON.stringify(a.fileRects) === JSON.stringify(b.fileRects) && JSON.stringify(a.lineRects) === JSON.stringify(b.lineRects) && JSON.stringify(a.snippetRects) === JSON.stringify(b.snippetRects) && a.gridTemplateColumns === b.gridTemplateColumns && a.rowH === b.rowH;
    check('fixed columns: selecting gs-opt-1 (ArrowDown, selected secondary-container) changes no column geometry — file/line/snippet rects and grid tracks stay identical on desktop',
      colsSelected.selectedId === 'gs-opt-1' && colsSelected.active === 'gs-opt-1' && colsSelected.rowSelected[0] === 'true' && colsSelected.rowSelected.slice(1).every((value) => value === 'false')
        && geometrySame(cols, colsSelected) && sumSelected.fileWidths.every((w) => Math.abs(w - 220) <= 1) && sumSelected.lineWidths.every((w) => Math.abs(w - 56) <= 1),
      { before: { fileRects: cols.fileRects, lineRects: cols.lineRects, snippetRects: cols.snippetRects }, after: { fileRects: colsSelected.fileRects, lineRects: colsSelected.lineRects, snippetRects: colsSelected.snippetRects }, selectedId: colsSelected.selectedId, active: colsSelected.active, rowSelected: colsSelected.rowSelected });

    // mobile: 390x844 -> 104px / 40px / 8px, 48px rows, no overflow, same fixed edges
    await page.setViewport(390, 844);
    await freshPage(page, serverMain);
    await openSearch(page);
    await installProbe(page);
    await clickTab(page, 'content');
    await page.evaluate('window.__flow.set({ pauseAtHits: null, cutAfterHits: null })');
    await typeQuery(page, 'coltoken');
    await mustWait(page, 'document.querySelector(".gs-summary")?.textContent === "找到 4 条匹配" && document.querySelector(".gs-more-wrap")?.hidden === true && document.querySelectorAll(".gs-flat-row").length === 4', 'fixed columns mobile done', 12000);
    await settle(page, 160);
    const mcols = await page.evaluate(COLS_EXPR);
    const msum = columnSummary(mcols);
    await shot(page, '37-fixed-columns-mobile.png');
    await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
    await mustWait(page, 'document.getElementById("gs-input")?.getAttribute("aria-activedescendant") === "gs-opt-1"', 'columns mobile ArrowDown selects gs-opt-1', 4000);
    await settle(page, 140);
    const mcolsSelected = await page.evaluate(COLS_EXPR);
    const msumSelected = columnSummary(mcolsSelected);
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
      && mcols.docScrollWidth <= 390 && mcols.bodyScrollWidth <= 390 && mcols.listScrollWidth <= mcols.listClientWidth + 1
      && mcols.listHeight === (4 * 48) + 'px'
      && mcolsSelected.selectedId === 'gs-opt-1' && mcolsSelected.active === 'gs-opt-1' && geometrySame(mcols, mcolsSelected);
    check('fixed columns (mobile 390): 3 tracks 1fr / 104px / 40px with 8px gaps, 48px rows, no horizontal overflow; long name truncated with full-path title, lines 1/250/1000 fit the 40px column, column geometry unchanged after ArrowDown selection',
      mobileOk,
      { columns: msum, labels: mcols.rowLabels, hrefs: mcols.rowHrefs, selectedId: mcols.selectedId, active: mcols.active, docScrollWidth: mcols.docScrollWidth, innerWidth: mcols.innerWidth, bodyScrollWidth: mcols.bodyScrollWidth, listScrollWidth: mcols.listScrollWidth, listClientWidth: mcols.listClientWidth, selectedAfter: { selectedId: mcolsSelected.selectedId, active: mcolsSelected.active, geometrySame: geometrySame(mcols, mcolsSelected) } });

    data.fixedColumns = {
      desktop: { columns: sum, labels: cols.rowLabels, hrefs: cols.rowHrefs, titles: cols.rowTitles, selectedAfter: { selectedId: colsSelected.selectedId, active: colsSelected.active, geometrySame: geometrySame(cols, colsSelected) } },
      mobile: { columns: msum, labels: mcols.rowLabels, hrefs: mcols.rowHrefs, selectedAfter: { selectedId: mcolsSelected.selectedId, active: mcolsSelected.active, geometrySame: geometrySame(mcols, mcolsSelected) } },
      fixture: { shortName: COL_SHORT_NAME, longName: COL_LONG_NAME, lineNumbers: COL_LINE_NOS, hits: COL_HITS },
    };
  });
}

// ---------- final screenshot dimension check ----------
async function screenshotsCheck() {
  const meta = [];
  for (const name of screenshots) {
    const buffer = await readFile(join(here, name));
    meta.push({ file: name, width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), bytes: buffer.length });
  }
  const mobileOk = meta.filter((m) => m.file.includes('mobile')).every((m) => m.width === 390 && m.height === 844);
  const desktopOk = meta.filter((m) => !m.file.includes('mobile')).every((m) => m.width === 1440 && m.height === 900);
  data.screenshotMeta = meta;
  check('screenshots: ' + meta.length + ' PNGs — desktop 1440×900, mobile 390×844', meta.length === screenshots.length && desktopOk && mobileOk, meta);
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
    ['content flat streaming + append + natural end', contentStreamingScenario],
    ['windowed large result (3000 lines) + DOM/heap/scroll/time', broadWindowScenario],
    ['big file + long line + >100-char query UI', limitsUiScenario],
    ['name scope windowing + restore + parent locate', nameScopeScenario],
    ['partial failure + retry', failureRetryScenario],
    ['zero hits / no-results / whole-block failure + retry', zeroScenario],
    ['click row interrupt + source highlight + restore', clickInterruptScenario],
    ['interrupted content restore with scroll + off-screen selection', interruptedScrollRestoreScenario],
    ['completed content restore with scroll', completedScrollRestoreScenario],
    ['rows over --max-preview (locate:false) + lightweight page', maxPreviewScenario],
    ['Enter search semantics (debounce / no selection / ArrowDown+Enter)', enterSearchScenario],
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
  note: 'Real target/release/mirador + real Chrome; all roots are real temp directories generated by build.mjs. The only probe is final/flow-probe.js: it wraps window.fetch for /_search only, calls the real endpoint and controls the delivery pace of the real NDJSON bytes (pause/advance/cut before done). It never rewrites an event or injects DOM; clicks/keys/wheel/text go through CDP Input.*. No production code was changed.',
  repo: repoInfo,
  binary: data.build ? data.build.binary : findBinary(),
  binaryMtime: data.build ? data.build.binaryMtime : null,
  roots: {
    main: 'temp main-root: 30 a-*.txt (60 needle lines) + a-short-name.txt (1000 lines; coltoken at 1/250/1000) + very-long-file-name...txt (coltoken line 1) + bulk-lines.txt (3000 bulkmark lines) + many-lines.txt (260 manytoken lines) + long-query.txt (130-char query line) + large/big-above-2m.txt (>2MiB, bigtoken line 1 + 708-char line 28002) + result-001..300.txt + result/ + result-archive/ = 338 files',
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
