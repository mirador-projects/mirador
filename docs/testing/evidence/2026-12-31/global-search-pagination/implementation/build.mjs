// BRW-10 全局搜索分页：实现后真实浏览器证据（真实实现，不注入原型层）。
// 用法：node docs/testing/evidence/2026-12-31/global-search-pagination/implementation/build.mjs
// - 使用当前 target/release/mirador（真实 cursor/hasMore 分页实现）与真实 Chrome（tests/support/harness.mjs）；
// - 演示根在系统临时目录生成 55 个真实文本文件：m-00.txt 有 5 行命中，m-01..m-54 各 1 行命中；
// - 查询 pagehitneedle：第一页真实返回 50 个文件（已显示 50 个文件 + 加载更多），第二页真实 cursor 返回 5 个文件；
// - 加载中/失败用页面内 window.fetch 探针（仅对 cursor 请求延迟一次 / 失败一次），不改变业务实现；
// - 真实触发路径：首屏、点击「加载更多」延迟加载、失败后点击「重试」恢复、滚动到底自动加载；
// - 写出 8 张 PNG 与 layout-check.json；临时目录结束清理，不写仓库其他路径。
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../../../..');
const { launchBrowser, startServer, withPage } = await import(
  pathToFileURL(join(repoRoot, 'tests/support/harness.mjs')).href
);

const QUERY = 'pagehitneedle';
const PAGE_SIZE = 50;
const TOTAL_FILES = 55;
const COPY = {
  summaryShowing: '已显示 50 个文件',
  summaryAll: '已显示全部 55 个文件',
  loadMore: '加载更多',
  loadingMore: '正在加载更多…',
  loadError: '加载更多失败，请重试',
  retry: '重试',
  moreLine: '仅显示前 3 行',
  keyboardHint: '↑↓ 选择 · Enter 打开 · Esc 关闭',
  noResults: '没有找到匹配的文件或内容。',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const expectIncludes = (text, needle) => String(text || '').indexOf(needle) >= 0;

function pageFiles() {
  const files = [];
  files.push({
    name: 'm-00.txt',
    body: Array.from({ length: 5 }, (_, i) => 'line ' + (i + 1) + ' ' + QUERY).join('\n') + '\n',
  });
  for (let i = 1; i < TOTAL_FILES; i += 1) {
    files.push({ name: 'm-' + String(i).padStart(2, '0') + '.txt', body: QUERY + ' file ' + i + '\n' });
  }
  return files;
}

// 页面内几何与无障碍快照。
function measureInPage() {
  var overlay = document.querySelector('[data-gs-overlay]');
  var dialog = document.querySelector('.gs-dialog');
  var close = document.querySelector('.gs-close');
  var input = document.querySelector('#gs-input');
  var results = document.querySelector('.gs-results');
  var summary = document.querySelector('.gs-summary');
  var body = document.querySelector('.gs-body');
  var list = document.querySelector('.gs-list');
  var wrap = results ? results.querySelector('.gs-more-wrap') : null;
  var status = wrap ? wrap.querySelector('.gs-more-status') : null;
  var btn = wrap ? wrap.querySelector('[data-gs-more]') : null;
  var foot = document.querySelector('.gs-foot');
  var selected = document.querySelector('.gs-body [role="option"][aria-selected="true"]');
  var probe = document.createElement('span');
  probe.style.color = 'var(--md-sys-color-error)';
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  document.body.appendChild(probe);
  var errorColor = getComputedStyle(probe).color;
  probe.remove();
  function rect(el) {
    if (!el) return null;
    var r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) };
  }
  var dialogRect = dialog ? dialog.getBoundingClientRect() : null;
  var bodyRect = body ? body.getBoundingClientRect() : null;
  var wrapVisible = Boolean(wrap && !wrap.hidden);
  var btnVisible = Boolean(btn && !btn.hidden && wrapVisible);
  var wrapRect = wrapVisible ? wrap.getBoundingClientRect() : null;
  var btnRect = btnVisible ? btn.getBoundingClientRect() : null;
  var footStyle = foot ? getComputedStyle(foot) : null;
  var footVisible = Boolean(foot && footStyle && footStyle.display !== 'none');
  var footRect = footVisible ? foot.getBoundingClientRect() : null;
  var statusVisible = Boolean(status && !status.hidden && wrapVisible);
  var dialogStyle = getComputedStyle(dialog);
  var optionEls = dialog.querySelectorAll('.gs-body [role="option"]');
  var seen = {};
  var duplicateIds = [];
  Array.prototype.forEach.call(optionEls, function (option) {
    if (seen[option.id]) duplicateIds.push(option.id);
    seen[option.id] = true;
  });
  var firstGroup = document.querySelector('.gs-group[aria-label="m-00.txt"]');
  return {
    dataState: results ? results.getAttribute('data-state') : null,
    viewport: [window.innerWidth, window.innerHeight],
    pageScrollWidth: document.documentElement.scrollWidth,
    pageOverflowX: document.documentElement.scrollWidth > window.innerWidth,
    dialog: rect(dialog),
    dialogOverflowX: dialog.scrollWidth > dialog.clientWidth + 1,
    dialogOverflowY: dialog.scrollHeight > dialog.clientHeight + 1,
    dialogBackground: dialogStyle.backgroundColor,
    dialogColor: dialogStyle.color,
    close: rect(close),
    inputFontSize: getComputedStyle(input).fontSize,
    inputAriaControls: input.getAttribute('aria-controls'),
    inputAriaExpanded: input.getAttribute('aria-expanded'),
    inputActiveId: input.getAttribute('aria-activedescendant') || null,
    inputFocused: document.activeElement === input,
    bodyId: body ? body.getAttribute('id') : null,
    bodyRole: body ? body.getAttribute('role') : null,
    body: rect(body),
    bodyOverflowX: body ? body.scrollWidth > body.clientWidth + 1 : null,
    bodyBusy: body ? body.getAttribute('aria-busy') : null,
    bodyScroll: body ? { top: Math.round(body.scrollTop), clientHeight: body.clientHeight, scrollHeight: body.scrollHeight, distanceToBottom: Math.round(body.scrollHeight - body.scrollTop - body.clientHeight) } : null,
    list: rect(list),
    listOverflowX: list ? list.scrollWidth > list.clientWidth + 1 : null,
    listbox: body ? { id: body.id, role: body.getAttribute('role'), ariaLabelledby: body.getAttribute('aria-labelledby'), ariaBusy: body.getAttribute('aria-busy'), containsList: Boolean(list && body.contains(list)), containsWrap: Boolean(wrap && body.contains(wrap)) } : null,
    loadArea: wrap ? {
      present: true,
      hidden: Boolean(wrap.hidden),
      visible: wrapVisible,
      rect: wrapRect ? { x: Math.round(wrapRect.x), y: Math.round(wrapRect.y), width: Math.round(wrapRect.width), height: Math.round(wrapRect.height), right: Math.round(wrapRect.right), bottom: Math.round(wrapRect.bottom) } : null,
      insideResults: Boolean(results && results.contains(wrap)),
      insideBody: Boolean(body && body.contains(wrap)),
      insideListbox: Boolean(wrap.closest('[role="listbox"]')),
      afterListbox: Boolean(body && wrap && (body.compareDocumentPosition(wrap) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0),
      visibleInDialog: Boolean(wrapRect && dialogRect && wrapRect.top >= dialogRect.top - 1 && wrapRect.bottom <= dialogRect.bottom + 1),
      aboveKeyboardHint: footRect ? Boolean(wrapRect && wrapRect.bottom <= footRect.top + 1) : null,
      overflowX: wrapVisible ? wrap.scrollWidth > wrap.clientWidth + 1 : false,
      statusHidden: status ? Boolean(status.hidden) : null,
      statusVisible: statusVisible,
      statusRole: status ? status.getAttribute('role') : null,
      statusLive: status ? status.getAttribute('aria-live') : null,
      statusText: statusVisible ? status.textContent.trim() : '',
      statusHasSpinner: Boolean(status && status.querySelector('.gs-spinner')),
      spinnerHidden: status && status.querySelector('.gs-spinner') ? status.querySelector('.gs-spinner').getAttribute('aria-hidden') === 'true' : null,
      statusHasErrorIcon: Boolean(status && status.querySelector('.gs-more-icon')),
      errorIconColor: status && status.querySelector('.gs-more-icon') ? getComputedStyle(status.querySelector('.gs-more-icon')).color : null,
      statusInsideListbox: Boolean(status && status.closest('[role="listbox"]')),
      buttonInsideStatus: Boolean(btn && btn.closest('[role="status"]')),
    } : null,
    button: btn ? {
      tag: btn.tagName,
      text: btn.textContent.trim(),
      hidden: Boolean(btn.hidden),
      visible: btnVisible,
      disabled: btn.disabled,
      ariaDisabled: btn.getAttribute('aria-disabled'),
      tabIndex: btn.tabIndex,
      accessibleName: btn.getAttribute('aria-label') || btn.textContent.trim(),
      rect: btnRect ? { x: Math.round(btnRect.x), y: Math.round(btnRect.y), width: Math.round(btnRect.width), height: Math.round(btnRect.height), right: Math.round(btnRect.right), bottom: Math.round(btnRect.bottom) } : null,
      width: btnVisible ? Math.round(btnRect.width) : 0,
      height: btnVisible ? Math.round(btnRect.height) : 0,
      insideListbox: Boolean(btn.closest('[role="listbox"]')),
      insideLiveRegion: Boolean(btn.closest('[role="status"]') || btn.closest('[aria-live]')),
      focused: document.activeElement === btn,
      icons: Array.prototype.map.call(btn.querySelectorAll('[data-icon]'), function (n) { return n.getAttribute('data-icon'); }),
      cursor: btnVisible ? getComputedStyle(btn).cursor : null,
      opacity: btnVisible ? getComputedStyle(btn).opacity : null,
      borderColor: btnVisible ? getComputedStyle(btn).borderColor : null,
      color: btnVisible ? getComputedStyle(btn).color : null,
    } : null,
    activeElement: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : null,
    summary: summary ? summary.textContent : null,
    summaryRole: summary ? summary.getAttribute('role') : null,
    summaryLive: summary ? summary.getAttribute('aria-live') : null,
    selectedId: selected ? selected.id : null,
    selectedLabel: selected ? selected.getAttribute('aria-label') : null,
    selectedCount: document.querySelectorAll('.gs-body [role="option"][aria-selected="true"]').length,
    optionCount: optionEls.length,
    optionIdsUnique: duplicateIds.length === 0,
    duplicateIds: duplicateIds,
    groupCount: dialog.querySelectorAll('.gs-group').length,
    fileCount: dialog.querySelectorAll('.gs-file').length,
    sectionCount: dialog.querySelectorAll('.gs-section').length,
    sections: Array.prototype.map.call(dialog.querySelectorAll('.gs-section'), function (s) { var cs = getComputedStyle(s); return { kind: s.getAttribute('data-gs-section'), borderTopWidth: cs.borderTopWidth, marginTop: cs.marginTop, paddingTop: cs.paddingTop }; }),
    hasM50: Boolean(dialog.querySelector('.gs-group[aria-label="m-50.txt"]')),
    hasM54: Boolean(dialog.querySelector('.gs-group[aria-label="m-54.txt"]')),
    firstFileShape: firstGroup ? { lines: firstGroup.querySelectorAll('.gs-line').length, count: firstGroup.querySelector('.gs-file-count') ? firstGroup.querySelector('.gs-file-count').textContent : null, more: firstGroup.querySelector('.gs-more') ? firstGroup.querySelector('.gs-more').textContent : null } : null,
    noticeCount: dialog.querySelectorAll('.gs-notice').length,
    noResultsCount: dialog.querySelectorAll('.gs-state-no-results').length,
    marks: Array.prototype.map.call(dialog.querySelectorAll('.gs-body mark'), function (m) { return m.textContent; }),
    errorColorProbe: errorColor,
    keyboardHint: foot ? foot.textContent : null,
    keyboardHintDisplay: footStyle ? footStyle.display : null,
    text: dialog.innerText,
  };
}

function contentSectionsClean(m) {
  if (!m.sections || m.sections.length === 0) return false;
  if (!m.sections.every((s) => s.kind === 'content')) return false;
  for (let i = 1; i < m.sections.length; i += 1) {
    const s = m.sections[i];
    if (s.borderTopWidth !== '0px' || s.marginTop !== '0px' || s.paddingTop !== '0px') return false;
  }
  return true;
}

async function pressButtonEnter(page) {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
}

async function realClick(page, selector) {
  const point = await page.evaluate('(function(){ var el = document.querySelector(' + JSON.stringify(selector) + '); if (!el) return null; var r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
  if (!point) throw new Error('missing ' + selector);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
  return point;
}

const outDir = here;
const tempBase = await mkdtemp(join(tmpdir(), 'mirador-search-pagination-impl-'));
const root = join(tempBase, 'root');
const configDir = join(tempBase, 'config');
await mkdir(root, { recursive: true });
await mkdir(configDir, { recursive: true });
const demoFiles = pageFiles();
for (const file of demoFiles) await writeFile(join(root, file.name), file.body, 'utf8');

const records = [];
const checks = [];
function check(name, pass, detail) {
  const item = { name: name, pass: Boolean(pass), detail: detail === undefined ? null : detail };
  checks.push(item);
  if (!pass) console.error('FAIL ' + name + (detail !== undefined && detail !== null ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
}

async function settle(page, ms) {
  await page.evaluate('document.fonts.ready.then(function () { return true; })');
  await sleep(ms === undefined ? 250 : ms);
}

async function snap(page, viewportName, file, stateName) {
  const metrics = await page.evaluate('(' + measureInPage.toString() + ')()');
  metrics.file = file;
  metrics.viewportName = viewportName;
  metrics.stateName = stateName;
  records.push(metrics);
  await page.screenshot(join(outDir, file));
  return metrics;
}

async function installProbe(page) {
  await page.evaluate('(function(){' +
    'var orig = window.fetch.bind(window);' +
    'window.__implProbe = { urls: [], aborts: 0 };' +
    'window.__implState = { delayMs: 0, failCursor: false };' +
    'window.fetch = function (input, init) {' +
    '  var url = typeof input === "string" ? input : input.url;' +
    '  if (!url || url.indexOf("_search") < 0) return orig(input, init);' +
    '  window.__implProbe.urls.push(url);' +
    '  var cursor = new URL(url, location.href).searchParams.get("cursor");' +
    '  if (cursor !== null && window.__implState.failCursor) {' +
    '    window.__implState.failCursor = false;' +
    '    return Promise.reject(new Error("impl probe load-more failure"));' +
    '  }' +
    '  if (cursor !== null && window.__implState.delayMs > 0) {' +
    '    var delay = window.__implState.delayMs;' +
    '    window.__implState.delayMs = 0;' +
    '    return new Promise(function (resolve, reject) {' +
    '      var timer = setTimeout(function () { orig(input, init).then(resolve, reject); }, delay);' +
    '      if (init && init.signal) init.signal.addEventListener("abort", function () { clearTimeout(timer); window.__implProbe.aborts += 1; reject(new DOMException("Aborted", "AbortError")); }, { once: true });' +
    '    });' +
    '  }' +
    '  return orig(input, init);' +
    '};' +
    '})()');
}

const FIRST_READY = 'document.querySelector(".gs-results") && document.querySelector(".gs-results").dataset.state === "results" && document.querySelector(".gs-summary") && document.querySelector(".gs-summary").textContent === "已显示 50 个文件" && document.querySelectorAll(".gs-file").length === 50 && document.querySelector(".gs-more-wrap") && document.querySelector(".gs-more-wrap").hidden === false && document.querySelector("[data-gs-more]") && document.querySelector("[data-gs-more]").textContent === "加载更多"';
const END_READY = 'document.querySelector(".gs-summary") && document.querySelector(".gs-summary").textContent === "已显示全部 55 个文件" && document.querySelectorAll(".gs-file").length === 55 && document.querySelector(".gs-more-wrap") && document.querySelector(".gs-more-wrap").hidden === true';
const LOADING_READY = 'document.querySelector(".gs-more-status") && document.querySelector(".gs-more-status").textContent === "正在加载更多…" && document.querySelector(".gs-body") && document.querySelector(".gs-body").getAttribute("aria-busy") === "true" && document.querySelector("[data-gs-more]") && document.querySelector("[data-gs-more]").hidden === false && document.querySelector("[data-gs-more]").disabled === true';
const ERROR_READY = 'document.querySelector(".gs-more-status") && document.querySelector(".gs-more-status").textContent === "加载更多失败，请重试" && document.querySelector("[data-gs-more]") && document.querySelector("[data-gs-more]").textContent === "重试" && document.querySelector("[data-gs-more]").hidden === false && document.querySelector("[data-gs-more]").disabled === false';

async function openFirstPage(page, expectFirst) {
  await page.goto(server.url + '/m-00.txt');
  await page.mustWaitFor('Boolean(document.getElementById("gs-trigger")) && /K/.test(document.getElementById("gs-trigger").getAttribute("data-tip") || "")', 10000, 'search trigger mounted');
  await realClick(page, '#gs-trigger');
  await page.mustWaitFor('document.activeElement && document.activeElement.id === "gs-input"', 4000, 'search input focused');
  await installProbe(page);
  await page.evaluate('(function(){ var i = document.getElementById("gs-input"); i.value = ' + JSON.stringify(QUERY) + '; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()');
  await page.mustWaitFor(FIRST_READY, 12000, 'real first page (50 files, 已显示 50 个文件, 加载更多)');
  await settle(page, 300);
  if (expectFirst) await assertFirstPage(page, expectFirst);
}

function checkCommon(prefix, spec, m) {
  check(prefix + ' no page horizontal overflow', !m.pageOverflowX, 'scrollWidth=' + m.pageScrollWidth);
  check(prefix + ' no dialog horizontal overflow', !m.dialogOverflowX, null);
  check(prefix + ' no body/list/load-area horizontal overflow', !m.bodyOverflowX && !m.listOverflowX && !(m.loadArea && m.loadArea.overflowX), JSON.stringify({ body: m.bodyOverflowX, list: m.listOverflowX, loadArea: m.loadArea ? m.loadArea.overflowX : null }));
  check(prefix + ' dialog inside viewport', m.dialog.x >= 0 && m.dialog.y >= 0 && m.dialog.right <= spec.width && m.dialog.bottom <= spec.height, JSON.stringify(m.dialog));
  check(prefix + ' old partial summary/notice copy absent', !expectIncludes(m.text, '结果可能不完整') && !expectIncludes(m.text, '搜索范围较大') && m.noticeCount === 0, 'noticeCount=' + m.noticeCount);
  if (spec.name === 'desktop') {
    check(prefix + ' desktop dialog width 720', m.dialog.width === 720, String(m.dialog.width));
    check(prefix + ' desktop keyboard hint visible', m.keyboardHintDisplay !== 'none' && expectIncludes(m.keyboardHint, COPY.keyboardHint), 'display=' + m.keyboardHintDisplay);
  } else {
    check(prefix + ' mobile fullscreen sheet', m.dialog.x === 0 && m.dialog.y === 0 && m.dialog.width === spec.width && m.dialog.height === spec.height, JSON.stringify(m.dialog));
    check(prefix + ' mobile close target >=44', m.close.width >= 44 && m.close.height >= 44, JSON.stringify(m.close));
    check(prefix + ' mobile input font 16px', m.inputFontSize === '16px', m.inputFontSize);
    check(prefix + ' mobile keyboard hint hidden', m.keyboardHintDisplay === 'none', m.keyboardHintDisplay);
  }
}

async function assertFirstPage(page, spec) {
  const m = await page.evaluate('(' + measureInPage.toString() + ')()');
  const p = spec.name + ' first page:';
  checkCommon(p, spec, m);
  check(p + ' summary 已显示 50 个文件 (role=status polite)', m.summary === COPY.summaryShowing && m.summaryRole === 'status' && m.summaryLive === 'polite', JSON.stringify({ summary: m.summary, role: m.summaryRole, live: m.summaryLive }));
  check(p + ' 50 files, m-00..m-49 present, m-50 absent, single content section', m.groupCount === 50 && m.fileCount === 50 && m.optionIdsUnique === true && !m.hasM50 && !m.hasM54 && m.sectionCount === 1 && contentSectionsClean(m), JSON.stringify({ groups: m.groupCount, files: m.fileCount, hasM50: m.hasM50, options: m.optionCount, sections: m.sections }));
  check(p + ' m-00 shows 5 行, 3 lines and 仅显示前 3 行', Boolean(m.firstFileShape && m.firstFileShape.lines === 3 && m.firstFileShape.count === '5 行' && m.firstFileShape.more === COPY.moreLine), JSON.stringify(m.firstFileShape));
  check(p + ' footer fixed after listbox, outside scroll body/listbox', Boolean(m.loadArea && m.loadArea.insideResults && m.loadArea.afterListbox && !m.loadArea.insideBody && !m.loadArea.insideListbox && !m.loadArea.statusInsideListbox), JSON.stringify(m.loadArea ? { insideResults: m.loadArea.insideResults, afterListbox: m.loadArea.afterListbox, insideBody: m.loadArea.insideBody, insideListbox: m.loadArea.insideListbox } : null));
  check(p + ' footer visible in dialog, above desktop keyboard hint', Boolean(m.loadArea && m.loadArea.visible && m.loadArea.visibleInDialog && (spec.name !== 'desktop' || m.loadArea.aboveKeyboardHint === true)), JSON.stringify(m.loadArea ? { visible: m.loadArea.visible, inDialog: m.loadArea.visibleInDialog, above: m.loadArea.aboveKeyboardHint } : null));
  check(p + ' status role=status aria-live=polite, hidden while idle', Boolean(m.loadArea && m.loadArea.statusRole === 'status' && m.loadArea.statusLive === 'polite' && m.loadArea.statusHidden === true && m.loadArea.statusText === ''), JSON.stringify(m.loadArea ? { role: m.loadArea.statusRole, live: m.loadArea.statusLive, hidden: m.loadArea.statusHidden } : null));
  check(p + ' load button 加载更多 visible + enabled, outside listbox/live region', Boolean(m.button && m.button.tag === 'BUTTON' && m.button.tabIndex === 0 && m.button.visible === true && m.button.hidden === false && m.button.disabled === false && m.button.text === '加载更多' && m.button.accessibleName === '加载更多' && !m.button.insideListbox && !m.button.insideLiveRegion), JSON.stringify(m.button ? { text: m.button.text, disabled: m.button.disabled, hidden: m.button.hidden, insideListbox: m.button.insideListbox, insideLiveRegion: m.button.insideLiveRegion } : null));
  const minHeight = spec.name === 'desktop' ? 40 : 44;
  check(p + ' load button touch target >= ' + minHeight, Boolean(m.button && m.button.width >= 44 && m.button.height >= minHeight), JSON.stringify(m.button ? { width: m.button.width, height: m.button.height } : null));
  check(p + ' listbox not busy on idle results', m.bodyBusy === null && Boolean(m.listbox && m.listbox.id === 'gs-results' && m.listbox.role === 'listbox' && m.listbox.ariaLabelledby === 'gs-title' && m.listbox.containsList && !m.listbox.containsWrap), JSON.stringify({ busy: m.bodyBusy, listbox: m.listbox }));
  check(p + ' input focused, first option selected, aria-controls resolves', m.inputFocused === true && m.inputActiveId === 'gs-opt-1' && m.selectedId === 'gs-opt-1' && m.selectedLabel === '打开 m-00.txt' && m.selectedCount === 1 && m.inputAriaControls === 'gs-results' && m.inputAriaExpanded === 'true', JSON.stringify({ focused: m.inputFocused, activeId: m.inputActiveId, selected: m.selectedLabel, controls: m.inputAriaControls }));
  const probe = await page.evaluate('(function(){ return { urls: window.__implProbe.urls.slice(), aborts: window.__implProbe.aborts }; })()');
  check(p + ' real first request uses page query with no cursor', probe.urls.length === 1 && new URL(probe.urls[0], 'http://localhost').searchParams.get('q') === QUERY && new URL(probe.urls[0], 'http://localhost').searchParams.get('cursor') === null, JSON.stringify(probe.urls));
  records.push({ viewportName: spec.name, stateName: 'first-page-assertions', summary: m.summary, groupCount: m.groupCount, optionCount: m.optionCount, footer: m.loadArea ? m.loadArea.rect : null, button: m.button ? { text: m.button.text, width: m.button.width, height: m.button.height } : null, probe: probe });
}

const server = await startServer({ root, unitName: 'impl-pagination', configDir, noSettings: true });
let lightDesktopDialogBg = null;
let lightErrorColor = null;
let page1Response = null;
let page2Response = null;

try {
  async function getSearch(q, cursor) {
    const url = server.url + '/_search?__mirador=search&q=' + encodeURIComponent(q) + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('search request failed: ' + response.status + ' ' + url);
    return response.json();
  }
  page1Response = await getSearch(QUERY, null);
  const page1Paths = page1Response.items.map((item) => item.path);
  check('api: first page returns 50 items, hasMore=true with nextCursor, stop=results, partial=false', page1Response.items.length === PAGE_SIZE && page1Response.hasMore === true && typeof page1Response.nextCursor === 'string' && page1Response.nextCursor.length > 0 && page1Response.stop === 'results' && page1Response.partial === false, JSON.stringify({ items: page1Response.items.length, hasMore: page1Response.hasMore, hasCursor: typeof page1Response.nextCursor === 'string', stop: page1Response.stop, partial: page1Response.partial }));
  check('api: first page is m-00..m-49 in order; m-00 has 5 line hits, 3 shown', page1Paths[0] === 'm-00.txt' && page1Paths[49] === 'm-49.txt' && page1Response.items[0].lineCount === 5 && page1Response.items[0].lines.length === 3, JSON.stringify({ first: page1Paths[0], last: page1Paths[49], lineCount: page1Response.items[0].lineCount, shown: page1Response.items[0].lines.length }));
  page2Response = await getSearch(QUERY, page1Response.nextCursor);
  const page2Paths = page2Response.items.map((item) => item.path);
  check('api: cursor page returns the 5 remaining files, hasMore=false, nextCursor=null', page2Response.items.length === 5 && page2Paths.join(',') === ['m-50.txt', 'm-51.txt', 'm-52.txt', 'm-53.txt', 'm-54.txt'].join(',') && page2Response.hasMore === false && page2Response.nextCursor === null, JSON.stringify({ n: page2Response.items.length, paths: page2Paths, hasMore: page2Response.hasMore }));
  check('api: page 1 + page 2 cover m-00..m-54 exactly once', new Set(page1Paths.concat(page2Paths)).size === TOTAL_FILES, 'unique=' + new Set(page1Paths.concat(page2Paths)).size);

  const browser = await launchBrowser();
  try {
    const desktop = { name: 'desktop', width: 1440, height: 900 };

    // A. 桌面：有更多 → 点击「加载更多」延迟抓取加载中 → 真实第二页追加到到底。
    await withPage(browser, async (page) => {
      await openFirstPage(page, desktop);
      await settle(page, 200);
      const more = await snap(page, 'desktop', 'desktop-01-more.png', 'more');
      const pMore = 'desktop more:';
      checkCommon(pMore, desktop, more);
      check(pMore + ' summary 已显示 50 个文件, footer visible, button 加载更多', more.summary === COPY.summaryShowing && Boolean(more.loadArea && more.loadArea.visible) && Boolean(more.button && more.button.text === COPY.loadMore && more.button.visible && more.button.disabled === false), JSON.stringify({ summary: more.summary, button: more.button ? { text: more.button.text, disabled: more.button.disabled } : null }));
      check(pMore + ' at top of list (no auto-load triggered yet), footer still visible', more.bodyScroll && more.bodyScroll.top === 0 && more.groupCount === 50 && more.loadArea.visibleInDialog === true, JSON.stringify({ scroll: more.bodyScroll, groups: more.groupCount }));
      lightDesktopDialogBg = more.dialogBackground;

      await page.evaluate('window.__implState.delayMs = 1600');
      await realClick(page, '[data-gs-more]');
      await page.mustWaitFor(LOADING_READY, 1500, 'loading-more state (delayed cursor request)');
      await sleep(70);
      const loading = await snap(page, 'desktop', 'desktop-02-loading-more.png', 'loading-more');
      const pLoading = 'desktop loading:';
      checkCommon(pLoading, desktop, loading);
      check(pLoading + ' summary stays 已显示 50 个文件', loading.summary === COPY.summaryShowing, loading.summary);
      check(pLoading + ' status visible: spinner + 正在加载更多… (role=status polite)', Boolean(loading.loadArea && loading.loadArea.statusVisible && loading.loadArea.statusRole === 'status' && loading.loadArea.statusLive === 'polite' && loading.loadArea.statusText === COPY.loadingMore && loading.loadArea.statusHasSpinner === true && loading.loadArea.spinnerHidden === true), JSON.stringify(loading.loadArea ? { visible: loading.loadArea.statusVisible, text: loading.loadArea.statusText, spinner: loading.loadArea.statusHasSpinner, role: loading.loadArea.statusRole } : null));
      check(pLoading + ' button stays visible, text 加载更多, native disabled', Boolean(loading.button && loading.button.visible === true && loading.button.hidden === false && loading.button.text === COPY.loadMore && loading.button.disabled === true && loading.button.ariaDisabled === null), JSON.stringify(loading.button ? { visible: loading.button.visible, hidden: loading.button.hidden, text: loading.button.text, disabled: loading.button.disabled } : null));
      check(pLoading + ' focus moved off the disabled button to the input', loading.inputFocused === true && Boolean(loading.button && loading.button.focused === false), JSON.stringify({ inputFocused: loading.inputFocused, buttonFocused: loading.button ? loading.button.focused : null, activeElement: loading.activeElement }));
      check(pLoading + ' listbox aria-busy=true during load-more', loading.bodyBusy === 'true' && Boolean(loading.listbox && loading.listbox.ariaBusy === 'true'), JSON.stringify({ body: loading.bodyBusy, listbox: loading.listbox ? loading.listbox.ariaBusy : null }));
      check(pLoading + ' disabled button is visually dimmed (opacity < 0.8, default cursor)', Boolean(loading.button && Number(loading.button.opacity) < 0.8 && loading.button.cursor === 'default'), JSON.stringify(loading.button ? { opacity: loading.button.opacity, cursor: loading.button.cursor, color: loading.button.color, border: loading.button.borderColor } : null));
      check(pLoading + ' 50 files and selection preserved while loading', loading.groupCount === 50 && loading.inputActiveId === 'gs-opt-1' && loading.selectedLabel === '打开 m-00.txt', JSON.stringify({ groups: loading.groupCount, activeId: loading.inputActiveId }));
      check(pLoading + ' footer still fixed after listbox and visible', Boolean(loading.loadArea && loading.loadArea.insideResults && loading.loadArea.afterListbox && !loading.loadArea.insideBody && loading.loadArea.visibleInDialog), JSON.stringify(loading.loadArea ? { afterListbox: loading.loadArea.afterListbox, insideBody: loading.loadArea.insideBody } : null));

      await page.mustWaitFor(END_READY, 8000, 'delayed cursor page appended to 55 files');
      await settle(page, 250);
      const afterLoading = await page.evaluate('(' + measureInPage.toString() + ')()');
      const pAfterLoading = 'desktop after delayed load:';
      check(pAfterLoading + ' summary 已显示全部 55 个文件, 55 files, footer hidden', afterLoading.summary === COPY.summaryAll && afterLoading.groupCount === 55 && afterLoading.fileCount === 55 && afterLoading.hasM50 && afterLoading.hasM54 && afterLoading.loadArea && afterLoading.loadArea.hidden === true && afterLoading.button && afterLoading.button.hidden === true, JSON.stringify({ summary: afterLoading.summary, groups: afterLoading.groupCount, wrapHidden: afterLoading.loadArea ? afterLoading.loadArea.hidden : null, buttonHidden: afterLoading.button ? afterLoading.button.hidden : null }));
      check(pAfterLoading + ' listbox busy cleared, option IDs unique, no duplicate divider between page-1/page-2 content sections', afterLoading.bodyBusy === null && afterLoading.optionIdsUnique === true && afterLoading.optionCount === 112 && contentSectionsClean(afterLoading), JSON.stringify({ busy: afterLoading.bodyBusy, unique: afterLoading.optionIdsUnique, options: afterLoading.optionCount, sections: afterLoading.sections }));
      check(pAfterLoading + ' focus back on input, selection preserved', afterLoading.inputFocused === true && afterLoading.inputActiveId === 'gs-opt-1' && afterLoading.selectedLabel === '打开 m-00.txt', JSON.stringify({ focused: afterLoading.inputFocused, activeId: afterLoading.inputActiveId }));
      check(pAfterLoading + ' real cursor request was sent exactly once, no aborts', await page.evaluate('(function(){ return window.__implProbe.urls.length === 2 && window.__implProbe.aborts === 0 && new URL(window.__implProbe.urls[1], "http://localhost").searchParams.get("cursor") !== null; })()'), await page.evaluate('JSON.stringify(window.__implProbe)'));
      records.push({ viewportName: 'desktop', stateName: 'after-delayed-load', summary: afterLoading.summary, groupCount: afterLoading.groupCount, optionCount: afterLoading.optionCount, bodyScroll: afterLoading.bodyScroll, wrapHidden: afterLoading.loadArea ? afterLoading.loadArea.hidden : null });
    }, desktop);

    // B. 桌面：失败态（键盘触发，cursor 请求失败一次）→ 重试恢复 → 到底。
    await withPage(browser, async (page) => {
      await openFirstPage(page, desktop);
      await settle(page, 200);
      await page.evaluate('window.__implState.failCursor = true');
      await page.evaluate('document.querySelector("[data-gs-more]").focus()');
      await pressButtonEnter(page);
      await page.mustWaitFor(ERROR_READY, 4000, 'load-more error state (cursor request failed once)');
      await settle(page, 150);
      const error = await snap(page, 'desktop', 'desktop-03-load-error.png', 'load-error');
      const pError = 'desktop error:';
      checkCommon(pError, desktop, error);
      check(pError + ' summary stays 已显示 50 个文件, 50 files kept', error.summary === COPY.summaryShowing && error.groupCount === 50 && error.fileCount === 50, JSON.stringify({ summary: error.summary, groups: error.groupCount }));
      check(pError + ' status visible: error icon + 加载更多失败，请重试 (role=status polite)', Boolean(error.loadArea && error.loadArea.statusVisible && error.loadArea.statusRole === 'status' && error.loadArea.statusLive === 'polite' && error.loadArea.statusText === COPY.loadError && error.loadArea.statusHasErrorIcon === true && error.loadArea.statusHasSpinner === false), JSON.stringify(error.loadArea ? { visible: error.loadArea.statusVisible, text: error.loadArea.statusText, icon: error.loadArea.statusHasErrorIcon } : null));
      check(pError + ' error icon uses the error token color', Boolean(error.loadArea && error.loadArea.errorIconColor === error.errorColorProbe), JSON.stringify(error.loadArea ? { icon: error.loadArea.errorIconColor, token: error.errorColorProbe } : null));
      check(pError + ' retry button visible, labelled 重试, enabled', Boolean(error.button && error.button.visible === true && error.button.hidden === false && error.button.text === COPY.retry && error.button.disabled === false && error.button.accessibleName === COPY.retry), JSON.stringify(error.button ? { text: error.button.text, disabled: error.button.disabled, visible: error.button.visible } : null));
      check(pError + ' focus moves to the 重试 button after keyboard-triggered failure', Boolean(error.button && error.button.focused === true), JSON.stringify(error.button ? { focused: error.button.focused } : null));
      check(pError + ' listbox aria-busy cleared after failure', error.bodyBusy === null, String(error.bodyBusy));
      check(pError + ' 50 files, selection and footer position preserved', error.groupCount === 50 && error.inputActiveId === 'gs-opt-1' && error.selectedLabel === '打开 m-00.txt' && Boolean(error.loadArea && error.loadArea.afterListbox && !error.loadArea.insideBody), JSON.stringify({ groups: error.groupCount, activeId: error.inputActiveId }));
      check(pError + ' retry button touch target >=40 and visible in dialog', Boolean(error.button && error.button.height >= 40 && error.button.width >= 44 && error.loadArea && error.loadArea.visibleInDialog), JSON.stringify(error.button ? { width: error.button.width, height: error.button.height } : null));
      const errorAttempts = await page.evaluate('window.__implProbe.urls.length');
      check(pError + ' failed cursor request recorded once (2 requests total), no aborts', errorAttempts === 2 && await page.evaluate('window.__implProbe.aborts === 0'), await page.evaluate('JSON.stringify(window.__implProbe)'));
      lightErrorColor = error.errorColorProbe;

      await realClick(page, '[data-gs-more]');
      await page.mustWaitFor(END_READY, 8000, 'retry loads the remaining page to 55 files');
      await settle(page, 250);
      await page.evaluate('(function(){ var b = document.querySelector(".gs-body"); b.scrollTop = b.scrollHeight; return true; })()');
      await settle(page, 150);
      const end = await snap(page, 'desktop', 'desktop-04-end.png', 'end-after-retry');
      const pEnd = 'desktop end (after retry):';
      checkCommon(pEnd, desktop, end);
      check(pEnd + ' summary 已显示全部 55 个文件, 55 files', end.summary === COPY.summaryAll && end.groupCount === 55 && end.fileCount === 55 && end.hasM50 && end.hasM54, JSON.stringify({ summary: end.summary, groups: end.groupCount, hasM50: end.hasM50, hasM54: end.hasM54 }));
      check(pEnd + ' whole load area hidden (wrap + button hidden, no 加载更多/重试 visible)', Boolean(end.loadArea && end.loadArea.hidden === true && end.button && end.button.hidden === true && end.button.visible === false), JSON.stringify({ wrapHidden: end.loadArea ? end.loadArea.hidden : null, buttonHidden: end.button ? end.button.hidden : null }));
      check(pEnd + ' no end-of-list copy; no old partial copy; keyed summary carries the fact', !expectIncludes(end.text, '没有更多') && !expectIncludes(end.text, '全部结果') && !expectIncludes(end.text, '结果可能不完整') && !expectIncludes(end.text, '搜索范围较大') && end.noticeCount === 0, null);
      check(pEnd + ' 55 files, option IDs unique (112), no duplicate divider between page-1/page-2 content sections, marks only pagehitneedle, m-50..m-54 rendered', end.optionIdsUnique === true && end.optionCount === 112 && contentSectionsClean(end) && end.marks.length > 0 && end.marks.every((mark) => mark === QUERY), JSON.stringify({ unique: end.optionIdsUnique, options: end.optionCount, sections: end.sections, marks: end.marks.length }));
      check(pEnd + ' input focused, selection preserved (gs-opt-1), listbox not busy', end.inputFocused === true && end.inputActiveId === 'gs-opt-1' && end.selectedLabel === '打开 m-00.txt' && end.bodyBusy === null, JSON.stringify({ focused: end.inputFocused, activeId: end.inputActiveId, busy: end.bodyBusy }));
      check(pEnd + ' retry sent a second cursor request and recovered (3 requests total, no aborts)', await page.evaluate('(function(){ var u = window.__implProbe.urls; return u.length === 3 && new URL(u[1], "http://localhost").searchParams.get("cursor") !== null && new URL(u[2], "http://localhost").searchParams.get("cursor") !== null && window.__implProbe.aborts === 0; })()'), await page.evaluate('JSON.stringify(window.__implProbe)'));
      check(pEnd + ' scrolled to bottom, keyboard hint visible, no overflow', Boolean(end.bodyScroll && end.bodyScroll.distanceToBottom <= 1) && end.pageOverflowX === false && end.keyboardHintDisplay !== 'none', JSON.stringify(end.bodyScroll));
    }, desktop);

    // C. 桌面：滚动到底自动加载（真实 scroll 触发）→ 追加保持滚动位置 → 到底。
    await withPage(browser, async (page) => {
      await openFirstPage(page, desktop);
      await settle(page, 200);
      const scrollAtBottom = await page.evaluate('(function(){ var b = document.querySelector(".gs-body"); b.scrollTop = b.scrollHeight; return Math.round(b.scrollTop); })()');
      await page.mustWaitFor(END_READY, 8000, 'scroll-to-bottom auto-load appends to 55 files');
      await settle(page, 250);
      const afterAuto = await page.evaluate('(' + measureInPage.toString() + ')()');
      const pAuto = 'desktop auto-load:';
      checkCommon(pAuto, desktop, afterAuto);
      check(pAuto + ' summary 已显示全部 55 个文件, 55 files, footer hidden', afterAuto.summary === COPY.summaryAll && afterAuto.groupCount === 55 && afterAuto.fileCount === 55 && afterAuto.hasM50 && afterAuto.hasM54 && afterAuto.loadArea && afterAuto.loadArea.hidden === true, JSON.stringify({ summary: afterAuto.summary, groups: afterAuto.groupCount, wrapHidden: afterAuto.loadArea ? afterAuto.loadArea.hidden : null }));
      check(pAuto + ' auto-load kept scroll position (no jump to top; not at new bottom)', afterAuto.bodyScroll && scrollAtBottom > 0 && Math.abs(afterAuto.bodyScroll.top - scrollAtBottom) <= 2 && afterAuto.bodyScroll.top > 0 && afterAuto.bodyScroll.top < afterAuto.bodyScroll.scrollHeight - afterAuto.bodyScroll.clientHeight, JSON.stringify({ scrollAtBottom: scrollAtBottom, after: afterAuto.bodyScroll }));
      check(pAuto + ' selection/active descendant preserved, option IDs unique (112), no duplicate divider between page-1/page-2 content sections', afterAuto.inputActiveId === 'gs-opt-1' && afterAuto.selectedLabel === '打开 m-00.txt' && afterAuto.optionIdsUnique === true && afterAuto.optionCount === 112 && contentSectionsClean(afterAuto), JSON.stringify({ activeId: afterAuto.inputActiveId, options: afterAuto.optionCount, sections: afterAuto.sections }));
      check(pAuto + ' exactly two real requests (no cursor then cursor), no aborts', await page.evaluate('(function(){ var u = window.__implProbe.urls; return u.length === 2 && new URL(u[0], "http://localhost").searchParams.get("cursor") === null && /^v1\\.[0-9]+\\.[0-9a-f]{16}$/.test(new URL(u[1], "http://localhost").searchParams.get("cursor") || "") && window.__implProbe.aborts === 0; })()'), await page.evaluate('JSON.stringify(window.__implProbe)'));
      check(pAuto + ' focus stays in input during auto-load/end', afterAuto.inputFocused === true && afterAuto.bodyBusy === null, JSON.stringify({ focused: afterAuto.inputFocused, busy: afterAuto.bodyBusy }));
      await page.evaluate('(function(){ var b = document.querySelector(".gs-body"); b.scrollTop = b.scrollHeight; return true; })()');
      await settle(page, 150);
      const endAuto = await snap(page, 'desktop', 'desktop-05-end-auto.png', 'end-after-auto-load');
      const pEndAuto = 'desktop end (auto-load):';
      checkCommon(pEndAuto, desktop, endAuto);
      check(pEndAuto + ' summary 已显示全部 55 个文件, 55 files, load area hidden; scrolled to show m-50..m-54', endAuto.summary === COPY.summaryAll && endAuto.groupCount === 55 && endAuto.loadArea && endAuto.loadArea.hidden === true && Boolean(endAuto.bodyScroll && endAuto.bodyScroll.distanceToBottom <= 1), JSON.stringify({ summary: endAuto.summary, groups: endAuto.groupCount }));
      check(pEndAuto + ' m-50..m-54 rendered with marks, no duplicate page divider; keyboard hint visible', endAuto.hasM50 && endAuto.hasM54 && endAuto.marks.length > 0 && endAuto.marks.every((mark) => mark === QUERY) && contentSectionsClean(endAuto) && endAuto.keyboardHintDisplay !== 'none', JSON.stringify({ marks: endAuto.marks.length, sections: endAuto.sections }));
    }, desktop);

    // D. 桌面深色：第一页（有更多）。
    await withPage(browser, async (page) => {
      await openFirstPage(page, desktop);
      await page.evaluate('(function(){ document.documentElement.dataset.theme = "dark"; return true; })()');
      await settle(page, 280);
      const darkMore = await snap(page, 'desktop', 'desktop-06-more-dark.png', 'more-dark');
      const pDark = 'desktop dark more:';
      checkCommon(pDark, desktop, darkMore);
      check(pDark + ' summary 已显示 50 个文件, button 加载更多 enabled, footer visible', darkMore.summary === COPY.summaryShowing && Boolean(darkMore.button && darkMore.button.text === COPY.loadMore && darkMore.button.visible && darkMore.button.disabled === false) && Boolean(darkMore.loadArea && darkMore.loadArea.visibleInDialog), JSON.stringify({ summary: darkMore.summary, button: darkMore.button ? darkMore.button.text : null }));
      check(pDark + ' dark dialog background differs from light token', darkMore.dialogBackground !== lightDesktopDialogBg, JSON.stringify({ light: lightDesktopDialogBg, dark: darkMore.dialogBackground }));
      check(pDark + ' 50 files, m-00 shape and selection preserved in dark', darkMore.groupCount === 50 && darkMore.inputActiveId === 'gs-opt-1' && darkMore.selectedLabel === '打开 m-00.txt' && Boolean(darkMore.firstFileShape && darkMore.firstFileShape.count === '5 行'), JSON.stringify({ groups: darkMore.groupCount, activeId: darkMore.inputActiveId }));
    }, desktop);

    // E. 移动 390：第一页 + 加载更多（固定 footer、44px 按钮、无桌面键盘提示）。
    const mobile390 = { name: 'mobile-390', width: 390, height: 844 };
    await withPage(browser, async (page) => {
      await openFirstPage(page, mobile390);
      await settle(page, 200);
      const m = await snap(page, 'mobile-390', 'mobile-390-01-more.png', 'more');
      const p = 'mobile-390 more:';
      checkCommon(p, mobile390, m);
      check(p + ' summary 已显示 50 个文件, footer visible, button 加载更多 44px', m.summary === COPY.summaryShowing && Boolean(m.loadArea && m.loadArea.visibleInDialog) && Boolean(m.button && m.button.text === COPY.loadMore && m.button.visible && m.button.height >= 44 && m.button.width >= 44 && m.button.disabled === false), JSON.stringify({ summary: m.summary, button: m.button ? { text: m.button.text, width: m.button.width, height: m.button.height } : null }));
      check(p + ' footer outside scroll body, after listbox, no keyboard hint', Boolean(m.loadArea && m.loadArea.insideResults && m.loadArea.afterListbox && !m.loadArea.insideBody && !m.loadArea.insideListbox) && m.keyboardHintDisplay === 'none', JSON.stringify(m.loadArea ? { afterListbox: m.loadArea.afterListbox, insideBody: m.loadArea.insideBody } : null));
      check(p + ' 50 files, first option selected, input focused', m.groupCount === 50 && m.fileCount === 50 && m.inputActiveId === 'gs-opt-1' && m.inputFocused === true, JSON.stringify({ groups: m.groupCount, activeId: m.inputActiveId }));
    }, mobile390);

    // F. 移动 320：滚动到底自动加载 → 到底（无按钮、无横向溢出）。
    const mobile320 = { name: 'mobile-320', width: 320, height: 720 };
    await withPage(browser, async (page) => {
      await openFirstPage(page, mobile320);
      await settle(page, 200);
      await page.evaluate('(function(){ var b = document.querySelector(".gs-body"); b.scrollTop = b.scrollHeight; return true; })()');
      await page.mustWaitFor(END_READY, 8000, 'mobile 320 auto-load appends to 55 files');
      await settle(page, 250);
      await page.evaluate('(function(){ var b = document.querySelector(".gs-body"); b.scrollTop = b.scrollHeight; return true; })()');
      await settle(page, 150);
      const m = await snap(page, 'mobile-320', 'mobile-320-01-end.png', 'end-after-auto-load');
      const p = 'mobile-320 end:';
      checkCommon(p, mobile320, m);
      check(p + ' summary 已显示全部 55 个文件, 55 files, load area hidden', m.summary === COPY.summaryAll && m.groupCount === 55 && m.fileCount === 55 && m.hasM50 && m.hasM54 && m.loadArea && m.loadArea.hidden === true && m.button && m.button.hidden === true, JSON.stringify({ summary: m.summary, groups: m.groupCount, wrapHidden: m.loadArea ? m.loadArea.hidden : null }));
      check(p + ' 320px width: page scrollWidth 320, no list/listbox overflow', m.pageScrollWidth === 320 && m.pageOverflowX === false && !m.listOverflowX && !m.bodyOverflowX, JSON.stringify({ page: m.pageScrollWidth, list: m.listOverflowX, body: m.bodyOverflowX }));
      check(p + ' 55-file option IDs unique (112), no duplicate page divider, selection preserved, input focused', m.optionIdsUnique === true && m.optionCount === 112 && contentSectionsClean(m) && m.inputActiveId === 'gs-opt-1' && m.selectedLabel === '打开 m-00.txt' && m.inputFocused === true, JSON.stringify({ options: m.optionCount, sections: m.sections, activeId: m.inputActiveId }));
      check(p + ' scrolled to bottom showing m-50..m-54, no end copy, no overflow at bottom', Boolean(m.bodyScroll && m.bodyScroll.distanceToBottom <= 1) && !expectIncludes(m.text, '没有更多') && m.dialogOverflowX === false && m.bodyOverflowX === false, JSON.stringify(m.bodyScroll));
    }, mobile320);
  } finally {
    await browser.close();
  }
} finally {
  await server.stop();
  await rm(tempBase, { recursive: true, force: true });
}

const screenshots = records
  .filter((record) => record.file)
  .map((record) => ({
    file: record.file,
    viewport: record.viewportName,
    state: record.stateName,
    viewportSize: record.viewport,
    dialog: record.dialog,
    list: record.list,
    loadArea: record.loadArea ? { hidden: record.loadArea.hidden, rect: record.loadArea.rect, statusText: record.loadArea.statusText, insideBody: record.loadArea.insideBody, afterListbox: record.loadArea.afterListbox } : null,
    button: record.button ? { text: record.button.text, visible: record.button.visible, hidden: record.button.hidden, disabled: record.button.disabled, width: record.button.width, height: record.button.height } : null,
    bodyScroll: record.bodyScroll,
    summary: record.summary,
    pageOverflowX: record.pageOverflowX,
  }));
const failed = checks.filter((item) => !item.pass);
await writeFile(
  join(outDir, 'layout-check.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      kind: 'implementation-evidence',
      feature: 'BRW-10 global search pagination',
      note: 'Post-implementation real-browser evidence: current target/release/mirador + real Chrome; real cursor/hasMore pagination; loading/error states captured via in-page fetch probe (one delayed cursor request / one failed cursor request); no prototype layer or CSS injection.',
      query: QUERY,
      pageSize: PAGE_SIZE,
      totalFiles: TOTAL_FILES,
      copy: COPY,
      data: {
        demoFiles: demoFiles.map((file) => file.name),
        page1: { items: page1Response.items.length, stop: page1Response.stop, partial: page1Response.partial, hasMore: page1Response.hasMore, hasNextCursor: typeof page1Response.nextCursor === 'string', scannedFiles: page1Response.scannedFiles, first: page1Response.items[0].path, last: page1Response.items[49].path },
        page2: { items: page2Response.items.length, hasMore: page2Response.hasMore, nextCursor: page2Response.nextCursor, paths: page2Response.items.map((item) => item.path) },
      },
      screenshots: screenshots,
      checks: checks,
      records: records,
    },
    null,
    2,
  ) + '\n',
  'utf8',
);
console.log('implementation screenshots written: ' + screenshots.length + ' PNG');
console.log('checks: ' + (checks.length - failed.length) + ' passed, ' + failed.length + ' failed, ' + checks.length + ' total');
for (const item of checks) console.log((item.pass ? 'PASS ' : 'FAIL ') + item.name + (item.detail !== null && item.detail !== undefined ? ' :: ' + String(item.detail) : ''));