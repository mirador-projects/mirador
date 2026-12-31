// 生成 BRW-10 全局搜索分页（每页 50 个命中文件）实现前原型截图与布局自检。
// 用法：node docs/testing/evidence/2026-12-31/global-search-pagination/prototype/build.mjs
// - 使用真实 target/release/mirador 与真实 Chrome（tests/support/harness.mjs）；
// - 演示根在系统临时目录生成 55 个真实 Markdown 文件，查询「分页」命中 55 个文件；
// - 第一页使用真实 /_search?q=分页 返回的 50 条真实结果与真实搜索浮层 DOM；
// - 第二页使用真实 /_search?q=续页 返回的 5 条真实文件数据，由拟议分页层按「分页」高亮重新渲染（模拟下一页）；
// - 在真实 DOM 上注入拟议分页层（pagination-layer.js）与样式（pagination.css），不改 web/src、src、tests；
// - 写出 14 张 PNG 与 layout-check.json；演示根与配置目录均在系统临时目录，结束清理。
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../../../..');
const { launchBrowser, startServer, withPage } = await import(
  pathToFileURL(join(repoRoot, 'tests/support/harness.mjs')).href
);

const QUERY = '分页';
const PAGE2_MARKER = '续页';
const PAGE_SIZE = 50;
const TOTAL_FILES = 55;
const NOTE_COUNT = 49;
const EXTRA_COUNT = 5;
const CURRENT_PATH = '产品/全局搜索方案.md';
const EXTRA_PATHS = Array.from({ length: EXTRA_COUNT }, (_, i) => '产品/续页-' + String(i + 1).padStart(2, '0') + '.md');
const LOADING_BUTTON_MODE = 'disabled';

const COPY = {
  summaryFound: '找到 {n} 个文件',
  summaryDisplayed: '已显示 {n} 个文件',
  summaryAll: '已显示全部 {n} 个文件',
  loadMore: '加载更多',
  loadingMore: '正在加载更多…',
  loadError: '加载更多失败，请重试',
  retry: '重试',
  moreLine: '仅显示前 3 行',
  oldPartialSummary: '显示 {n} 个文件，结果可能不完整',
  oldPartialNotice: '搜索范围较大。请换一个更具体的关键词。',
  noResults: '没有找到匹配的文件或内容。',
  keyboardHint: '↑↓ 选择 · Enter 打开 · Esc 关闭',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const expectIncludes = (text, needle) => String(text || '').indexOf(needle) >= 0;

function buildDemoFiles() {
  const files = [];
  files.push({
    path: CURRENT_PATH,
    lines: [
      '# 全局搜索分页方案',
      '搜索分页每页返回 50 个命中文件，滚动到结果列表底部时继续加载下一页。',
      '还有下一页时，列表底部显示「加载更多」按钮。',
      '正在加载更多时显示「正在加载更多…」，按钮禁用但保留焦点。',
      '加载失败时显示「加载更多失败，请重试」，点击「重试」再次请求。',
      '翻到底后显示「已显示全部 N 个文件」，并隐藏加载区。',
    ],
  });
  for (let i = 1; i <= NOTE_COUNT; i += 1) {
    const num = String(i).padStart(2, '0');
    if (i === 1) {
      files.push({
        path: 'docs/notes/记录-01.md',
        lines: [
          '# 分页记录 01',
          '- 分页把命中文件按每页 50 个返回。',
          '- 分页第一页的摘要显示「已显示 50 个文件」。',
          '- 分页在滚动到列表底部时自动加载下一页。',
          '- 分页加载区提供可点击、键盘可达的「加载更多」按钮。',
          '- 分页翻到底后摘要改为「已显示全部 N 个文件」。',
        ],
      });
    } else {
      files.push({
        path: 'docs/notes/记录-' + num + '.md',
        lines: [
          '# 分页记录 ' + num,
          '这是第 ' + num + ' 个分页样例文件，用于展示长列表滚动与加载区的位置。',
        ],
      });
    }
  }
  for (let i = 1; i <= EXTRA_COUNT; i += 1) {
    const num = String(i).padStart(2, '0');
    files.push({
      path: '产品/续页-' + num + '.md',
      lines: [
        '# 下一页样例 ' + num,
        '分页翻到底部后加载的续页样例 ' + num + '，用于模拟下一页数据。',
      ],
    });
  }
  return files;
}

// 页面内几何与无障碍快照。通过 (measureInPage.toString())() 注入页面执行。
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
  return {
    overlayState: overlay ? overlay.getAttribute('data-state') : null,
    dataState: results ? results.getAttribute('data-state') : null,
    hasMore: results ? results.getAttribute('data-gs-has-more') : null,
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
    resultsAriaBusy: results ? results.getAttribute('aria-busy') : null,
    loadArea: wrap ? {
      present: true,
      hidden: Boolean(wrap.hidden),
      visible: wrapVisible,
      rect: wrapRect ? { x: Math.round(wrapRect.x), y: Math.round(wrapRect.y), width: Math.round(wrapRect.width), height: Math.round(wrapRect.height), right: Math.round(wrapRect.right), bottom: Math.round(wrapRect.bottom) } : null,
      state: wrap.getAttribute('data-gs-more-state'),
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
    noticeCount: dialog.querySelectorAll('.gs-notice').length,
    noResultsCount: dialog.querySelectorAll('.gs-state-no-results').length,
    marks: Array.prototype.map.call(dialog.querySelectorAll('.gs-body mark'), function (m) { return m.textContent; }),
    errorColorProbe: errorColor,
    keyboardHint: foot ? foot.textContent : null,
    keyboardHintDisplay: footStyle ? footStyle.display : null,
    keyboardHintHiddenAttr: foot ? foot.hidden : null,
    text: dialog.innerText,
  };
}

function focusButtonInPage() {
  var btn = document.querySelector('[data-gs-more]');
  if (!btn) return false;
  btn.focus();
  return document.activeElement === btn;
}

const outDir = here;
const tempBase = await mkdtemp(join(tmpdir(), 'mirador-search-pagination-proto-'));
const protoRoot = join(tempBase, 'md-preview');
const configDir = join(tempBase, 'config');
await mkdir(configDir, { recursive: true });
const demoFiles = buildDemoFiles();
const demoPaths = demoFiles.map((file) => file.path);
if (demoPaths.length !== TOTAL_FILES) throw new Error('expected 55 demo files, got ' + demoPaths.length);
if (new Set(demoPaths).size !== TOTAL_FILES) throw new Error('demo paths must be unique');
for (const file of demoFiles) {
  const target = join(protoRoot, file.path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, file.lines.join('\n') + '\n', 'utf8');
}

const paginationCss = await readFile(join(here, 'pagination.css'), 'utf8');
const layerJs = await readFile(join(here, 'pagination-layer.js'), 'utf8');
const protoConfig = { query: QUERY, copy: COPY, loadingButton: LOADING_BUTTON_MODE };

const records = [];
const checks = [];
function check(name, pass, detail) {
  const item = { name: name, pass: Boolean(pass), detail: detail === undefined ? null : detail };
  checks.push(item);
  if (!pass) console.error('FAIL ' + name + (detail !== undefined && detail !== null ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
}

async function settle(page, ms) {
  await page.evaluate('document.fonts.ready.then(function () { return true; })');
  await sleep(ms === undefined ? 320 : ms);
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

async function openRealFifty(page) {
  await page.goto(server.url + '/' + encodeURI(CURRENT_PATH));
  await page.mustWaitFor('Boolean(document.getElementById("gs-trigger")) && /K/.test(document.getElementById("gs-trigger").getAttribute("data-tip") || "")', 10000, 'search trigger mounted');
  await page.evaluate('(function(){ var t = document.getElementById("gs-trigger"); t.click(); return true; })()');
  await page.mustWaitFor('document.activeElement && document.activeElement.id === "gs-input"', 4000, 'search input focused');
  await page.evaluate('(function(){ var i = document.getElementById("gs-input"); i.value = ' + JSON.stringify(QUERY) + '; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()');
  await page.mustWaitFor('document.querySelectorAll(".gs-group").length === 50 && Boolean(document.querySelector(".gs-summary")) && !document.querySelector(".gs-state")', 12000, 'real first page with 50 result groups');
  await settle(page, 320);
}

async function injectPrototype(page) {
  await page.evaluate('(function(){ var s = document.createElement("style"); s.id = "gs-pagination-proto-style"; s.textContent = ' + JSON.stringify(paginationCss) + '; document.head.appendChild(s); return true; })()');
  await page.evaluate('window.__GS_PROTO_CONFIG__ = ' + JSON.stringify(protoConfig));
  await page.evaluate(layerJs);
  await sleep(80);
}

const specs = [
  {
    name: 'desktop',
    width: 1440,
    height: 900,
    files: { more: 'desktop-01-more.png', loading: 'desktop-02-loading-more.png', error: 'desktop-03-load-error.png', end: 'desktop-04-end.png' },
  },
  {
    name: 'mobile-390',
    width: 390,
    height: 844,
    files: { more: 'mobile-390-01-more.png', loading: 'mobile-390-02-loading-more.png', error: 'mobile-390-03-load-error.png', end: 'mobile-390-04-end.png' },
  },
  {
    name: 'mobile-320',
    width: 320,
    height: 720,
    files: { more: 'mobile-320-01-more.png', loading: 'mobile-320-02-loading-more.png', error: 'mobile-320-03-load-error.png', end: 'mobile-320-04-end.png' },
  },
];

function checkCommon(prefix, spec, m) {
  check(prefix + ' no page horizontal overflow', !m.pageOverflowX, 'scrollWidth=' + m.pageScrollWidth);
  check(prefix + ' no dialog horizontal overflow', !m.dialogOverflowX, null);
  check(prefix + ' no body/list/load-area horizontal overflow', !m.bodyOverflowX && !m.listOverflowX && !(m.loadArea && m.loadArea.overflowX), JSON.stringify({ body: m.bodyOverflowX, list: m.listOverflowX, loadArea: m.loadArea ? m.loadArea.overflowX : null }));
  check(prefix + ' dialog inside viewport', m.dialog.x >= 0 && m.dialog.y >= 0 && m.dialog.right <= spec.width && m.dialog.bottom <= spec.height, JSON.stringify(m.dialog));
  check(prefix + ' old partial summary/notice copy absent', !expectIncludes(m.text, '结果可能不完整') && !expectIncludes(m.text, '搜索范围较大') && m.noticeCount === 0 && !expectIncludes(m.text, COPY.oldPartialNotice), 'noticeCount=' + m.noticeCount);
  if (spec.name === 'desktop') {
    check(prefix + ' desktop dialog width 720', m.dialog.width === 720, String(m.dialog.width));
    check(prefix + ' desktop keyboard hint visible', m.keyboardHintDisplay !== 'none' && expectIncludes(m.keyboardHint, COPY.keyboardHint) && m.keyboardHintHiddenAttr === false, 'display=' + m.keyboardHintDisplay);
  } else {
    check(prefix + ' mobile fullscreen sheet', m.dialog.x === 0 && m.dialog.y === 0 && m.dialog.width === spec.width && m.dialog.height === spec.height, JSON.stringify(m.dialog));
    check(prefix + ' mobile close target >=44', m.close.width >= 44 && m.close.height >= 44, JSON.stringify(m.close));
    check(prefix + ' mobile input font 16px', m.inputFontSize === '16px', m.inputFontSize);
    check(prefix + ' mobile keyboard hint hidden', m.keyboardHintDisplay === 'none', m.keyboardHintDisplay);
  }
}

function checkLoadArea(prefix, spec, m) {
  check(prefix + ' load area is a fixed footer after the listbox', Boolean(m.loadArea && m.loadArea.present && m.loadArea.insideResults && m.loadArea.afterListbox && !m.loadArea.insideBody && !m.loadArea.insideListbox && !m.loadArea.statusInsideListbox), JSON.stringify(m.loadArea ? { insideResults: m.loadArea.insideResults, afterListbox: m.loadArea.afterListbox, insideBody: m.loadArea.insideBody, insideListbox: m.loadArea.insideListbox } : null));
  check(prefix + ' load area visible in dialog', Boolean(m.loadArea && m.loadArea.visible && m.loadArea.visibleInDialog), JSON.stringify(m.loadArea ? m.loadArea.rect : null));
  check(prefix + ' load area status role=status aria-live=polite', Boolean(m.loadArea && m.loadArea.statusRole === 'status' && m.loadArea.statusLive === 'polite'), JSON.stringify(m.loadArea ? { role: m.loadArea.statusRole, live: m.loadArea.statusLive } : null));
  check(prefix + ' load button outside listbox and live region', Boolean(m.button && !m.button.insideListbox && !m.button.insideLiveRegion && m.loadArea && !m.loadArea.buttonInsideStatus), JSON.stringify(m.button ? { insideListbox: m.button.insideListbox, insideLiveRegion: m.button.insideLiveRegion } : null));
  check(prefix + ' load button is a real button', Boolean(m.button && m.button.tag === 'BUTTON' && m.button.tabIndex === 0), JSON.stringify(m.button ? { tag: m.button.tag, tabIndex: m.button.tabIndex } : null));
  if (spec.name === 'desktop') check(prefix + ' fixed footer sits above desktop keyboard hint', Boolean(m.loadArea && m.loadArea.aboveKeyboardHint === true), JSON.stringify(m.loadArea ? { wrap: m.loadArea.rect, above: m.loadArea.aboveKeyboardHint } : null));
  const minHeight = spec.name === 'desktop' ? 40 : 44;
  check(prefix + ' load button touch target >= ' + minHeight, Boolean(m.button && m.button.visible && m.button.width >= 44 && m.button.height >= minHeight), JSON.stringify(m.button ? { width: m.button.width, height: m.button.height, text: m.button.text } : null));
}

const server = await startServer({ root: protoRoot, unitName: 'proto-pagination', configDir, noSettings: true });
let lightDesktopDialogBg = null;
let lightErrorColor = null;
let page1 = null;
let page2 = null;

try {
  async function getSearch(q) {
    const url = server.url + '/_search?__mirador=search&q=' + encodeURIComponent(q);
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('search request failed: ' + response.status + ' ' + url);
    return response.json();
  }
  page1 = await getSearch(QUERY);
  page2 = await getSearch(PAGE2_MARKER);
  const page1Paths = page1.items.map((item) => item.path);
  const page2Paths = page2.items.map((item) => item.path);
  // 第 2 页数据取自真实 /_search?q=续页；对当前查询「分页」而言这些路径不含「分页」，
  // 因此按内容命中重新标记 pathMatch=false（续页查询里它们才是路径命中），再按分页顺序追加。
  const page2ForProto = page2.items.map((item) => ({ ...item, pathMatch: item.path.toLowerCase().indexOf(QUERY.toLowerCase()) >= 0 }));

  check('data: real /_search?q=' + QUERY + ' returns 50-item page with hasMore=true and nextCursor, stop=results, partial=false', page1.items.length === PAGE_SIZE && page1.stop === 'results' && page1.partial === false && page1.hasMore === true && typeof page1.nextCursor === 'string' && page1.nextCursor.length > 0, JSON.stringify({ items: page1.items.length, stop: page1.stop, partial: page1.partial, hasMore: page1.hasMore, hasCursor: typeof page1.nextCursor === 'string', scannedFiles: page1.scannedFiles }));
  check('data: page 1 are all content matches (no path hits)', page1.items.every((item) => item.pathMatch === false), JSON.stringify(page1.items.filter((item) => item.pathMatch).map((item) => item.path)));
  check('data: page 1 keeps real sorted order (first note, 50th is current page)', page1Paths[0] === 'docs/notes/记录-01.md' && page1Paths[49] === CURRENT_PATH, page1Paths[0] + ' ... ' + page1Paths[49]);
  check('data: real /_search?q=' + PAGE2_MARKER + ' returns the 5 next-page files and is terminal', page2.items.length === EXTRA_COUNT && page2Paths.join('|') === EXTRA_PATHS.join('|') && page2.hasMore === false && page2.nextCursor === null, JSON.stringify({ n: page2.items.length, hasMore: page2.hasMore, paths: page2Paths }));
  check('data: page 1 + page 2 cover all 55 demo files exactly once', new Set(page1Paths.concat(page2Paths)).size === TOTAL_FILES && page1Paths.length + page2Paths.length === TOTAL_FILES, 'unique=' + new Set(page1Paths.concat(page2Paths)).size);
  check('data: first file has 6 line hits, 3 shown and lineCount>3', page1.items[0].lineCount === 6 && page1.items[0].lines.length === 3, JSON.stringify({ lineCount: page1.items[0].lineCount, shown: page1.items[0].lines.length }));
  check('data: page 2 items are content matches for 分页 once re-queried (not path matches)', page2ForProto.every((item) => item.pathMatch === false), JSON.stringify(page2ForProto.map((item) => ({ path: item.path, pathMatch: item.pathMatch }))));
  check('data: page 2 items are single-line hits containing 分页 (real snippets, short)', page2.items.every((item) => item.lineCount === 1 && item.lines.length === 1 && expectIncludes(item.lines[0].text, QUERY) && item.lines[0].text.length < 240), JSON.stringify(page2.items.map((item) => ({ path: item.path, lineCount: item.lineCount, text: item.lines[0].text }))));

  const browser = await launchBrowser();
  try {
    for (const spec of specs) {
      await withPage(browser, async (page) => {
        await openRealFifty(page);
        const realBase = await page.evaluate('(' + measureInPage.toString() + ')()');
        check(spec.name + ' real baseline: 50 real groups from /_search', realBase.groupCount === 50 && realBase.fileCount === 50 && realBase.optionIdsUnique === true, JSON.stringify({ groups: realBase.groupCount, files: realBase.fileCount, options: realBase.optionCount }));
        check(spec.name + ' real baseline: summary is one of the pre-pagination/current first-page summaries', realBase.summary === '找到 50 个文件' || realBase.summary === '已显示 50 个文件', realBase.summary);
        check(spec.name + ' real baseline: real demo paths rendered (first note + current page)', expectIncludes(realBase.text, 'docs/notes/记录-01.md') && expectIncludes(realBase.text, CURRENT_PATH) && expectIncludes(realBase.text, COPY.moreLine), null);
        records.push({ viewportName: spec.name, stateName: 'real-baseline', note: 'real first-page search results before injecting the proposed pagination layer', dataState: realBase.dataState, summary: realBase.summary, noticeCount: realBase.noticeCount, groupCount: realBase.groupCount, fileCount: realBase.fileCount, optionCount: realBase.optionCount, footerPresent: realBase.loadArea ? realBase.loadArea.present : false, inputFocused: realBase.inputFocused });

        await injectPrototype(page);
        const patchInfo = await page.evaluate('window.__gsProto.patchBase()');
        await settle(page, 200);
        const patched = await page.evaluate('(' + measureInPage.toString() + ')()');
        check(spec.name + ' patch: listbox stays .gs-body#gs-results with options only', Boolean(patched.listbox && patched.listbox.id === 'gs-results' && patched.listbox.role === 'listbox' && patched.listbox.ariaLabelledby === 'gs-title' && patched.listbox.containsList && !patched.listbox.containsWrap), JSON.stringify(patched.listbox));
        check(spec.name + ' patch: input aria-controls still resolves to listbox', patched.inputAriaControls === 'gs-results' && Boolean(patched.listbox && patched.listbox.id === 'gs-results'), patched.inputAriaControls);
        check(spec.name + ' patch: footer is outside listbox/scroll body, after it', Boolean(patched.loadArea && patched.loadArea.insideResults && patched.loadArea.afterListbox && !patched.loadArea.insideBody && !patched.loadArea.insideListbox), JSON.stringify(patched.loadArea ? { insideResults: patched.loadArea.insideResults, afterListbox: patched.loadArea.afterListbox, insideBody: patched.loadArea.insideBody, insideListbox: patched.loadArea.insideListbox } : null));
        check(spec.name + ' patch: old notice removed and summary becomes 已显示 50 个文件', patched.noticeCount === 0 && patched.summary === '已显示 50 个文件' && !expectIncludes(patched.text, COPY.oldPartialNotice) && !expectIncludes(patched.text, '结果可能不完整'), patched.summary);
        check(spec.name + ' patch: status live region role=status aria-live=polite', Boolean(patched.loadArea && patched.loadArea.statusRole === 'status' && patched.loadArea.statusLive === 'polite'), JSON.stringify(patched.loadArea ? { role: patched.loadArea.statusRole, live: patched.loadArea.statusLive } : null));
        check(spec.name + ' patch: idle load button 加载更多, enabled, real button', Boolean(patched.button && patched.button.text === '加载更多' && patched.button.disabled === false && patched.button.hidden === false && patched.button.tag === 'BUTTON' && patched.button.ariaDisabled === null), JSON.stringify(patched.button ? { text: patched.button.text, disabled: patched.button.disabled, hidden: patched.button.hidden } : null));
        check(spec.name + ' patch: data-state=results, has-more=true, 50 files loaded', patched.dataState === 'results' && patched.hasMore === 'true' && patchInfo.loaded === 50 && patched.groupCount === 50, JSON.stringify({ dataState: patched.dataState, hasMore: patched.hasMore, loaded: patchInfo.loaded }));

        // 01 有更多：摘要 + 加载更多按钮（固定 footer，列表滚到末尾）。
        await page.evaluate('window.__gsProto.setState("more")');
        await settle(page, 260);
        const more = await snap(page, spec.name, spec.files.more, 'more');
        const pMore = spec.name + ' more:';
        checkCommon(pMore, spec, more);
        checkLoadArea(pMore, spec, more);
        check(pMore + ' summary 已显示 50 个文件 (role=status polite)', more.summary === '已显示 50 个文件' && more.summaryRole === 'status' && more.summaryLive === 'polite', JSON.stringify({ summary: more.summary, role: more.summaryRole, live: more.summaryLive }));
        check(pMore + ' state attrs results / has-more / footer more', more.dataState === 'results' && more.hasMore === 'true' && more.loadArea && more.loadArea.state === 'more', JSON.stringify({ dataState: more.dataState, hasMore: more.hasMore, moreState: more.loadArea ? more.loadArea.state : null }));
        check(pMore + ' button 加载更多 enabled with accessible name, status hidden', Boolean(more.button && more.button.text === '加载更多' && more.button.accessibleName === '加载更多' && more.button.disabled === false && more.loadArea && more.loadArea.statusHidden === true), JSON.stringify(more.button ? { text: more.button.text, disabled: more.button.disabled } : null));
        check(pMore + ' listbox not busy, idle footer only', Boolean(more.listbox && more.listbox.ariaBusy === null && more.resultsAriaBusy === null && more.loadArea && more.loadArea.statusText === ''), JSON.stringify({ busy: more.listbox ? more.listbox.ariaBusy : null, resultsBusy: more.resultsAriaBusy }));
        check(pMore + ' input focused, first option selected and aria-activedescendant kept', more.inputFocused === true && more.inputActiveId === 'gs-opt-1' && more.selectedId === 'gs-opt-1' && more.selectedLabel === '打开 docs/notes/记录-01.md' && more.selectedCount === 1, JSON.stringify({ focused: more.inputFocused, activeId: more.inputActiveId, selected: more.selectedLabel }));
        check(pMore + ' 50 files rendered, option IDs unique', more.groupCount === 50 && more.fileCount === 50 && more.optionIdsUnique === true && more.optionCount > 50, JSON.stringify({ groups: more.groupCount, options: more.optionCount }));
        check(pMore + ' list scrolled to bottom so the last files show above the fixed footer', Boolean(more.bodyScroll && more.bodyScroll.distanceToBottom <= 1), JSON.stringify(more.bodyScroll));

        // 02 加载中：spinner + 正在加载更多…，按钮保留且原生 disabled；焦点先移到输入框；listbox aria-busy=true。
        const focused = await page.evaluate('(' + focusButtonInPage.toString() + ')()');
        check(pMore + ' focus setup: load button can take keyboard focus', focused === true, String(focused));
        await page.evaluate('window.__gsProto.setState("loading")');
        await settle(page, 260);
        const loading = await snap(page, spec.name, spec.files.loading, 'loading');
        const pLoading = spec.name + ' loading:';
        checkCommon(pLoading, spec, loading);
        checkLoadArea(pLoading, spec, loading);
        check(pLoading + ' summary stays 已显示 50 个文件', loading.summary === '已显示 50 个文件', loading.summary);
        check(pLoading + ' status visible: spinner hidden + 正在加载更多… (role=status polite)', Boolean(loading.loadArea && loading.loadArea.statusVisible && loading.loadArea.statusRole === 'status' && loading.loadArea.statusLive === 'polite' && loading.loadArea.statusText === '正在加载更多…' && loading.loadArea.statusHasSpinner === true && loading.loadArea.spinnerHidden === true), JSON.stringify(loading.loadArea ? { visible: loading.loadArea.statusVisible, text: loading.loadArea.statusText, spinner: loading.loadArea.statusHasSpinner, role: loading.loadArea.statusRole } : null));
        check(pLoading + ' button visible + native disabled, label 加载更多', Boolean(loading.button && loading.button.visible === true && loading.button.hidden === false && loading.button.text === '加载更多' && loading.button.disabled === true), JSON.stringify(loading.button ? { visible: loading.button.visible, disabled: loading.button.disabled, text: loading.button.text } : null));
        check(pLoading + ' focus moved off the disabled button to the input', loading.inputFocused === true && Boolean(loading.button && loading.button.focused === false), JSON.stringify({ inputFocused: loading.inputFocused, buttonFocused: loading.button ? loading.button.focused : null, activeElement: loading.activeElement }));
        check(pLoading + ' listbox aria-busy=true; results region keeps no aria-busy', loading.bodyBusy === 'true' && loading.resultsAriaBusy === null, JSON.stringify({ body: loading.bodyBusy, results: loading.resultsAriaBusy }));
        check(pLoading + ' disabled button visibly dimmed (opacity < 0.8, default cursor)', Boolean(loading.button && Number(loading.button.opacity) < 0.8 && loading.button.cursor === 'default'), JSON.stringify(loading.button ? { opacity: loading.button.opacity, cursor: loading.button.cursor } : null));
        check(pLoading + ' 50 files and selection preserved while loading', loading.groupCount === 50 && loading.inputActiveId === 'gs-opt-1' && loading.selectedLabel === '打开 docs/notes/记录-01.md', JSON.stringify({ groups: loading.groupCount, activeId: loading.inputActiveId }));

        // 03 加载失败：error 图标 + 加载更多失败，请重试 + 重试；焦点到重试；aria-busy 清除。
        await page.evaluate('window.__gsProto.setState("error")');
        await settle(page, 260);
        const error = await snap(page, spec.name, spec.files.error, 'error');
        const pError = spec.name + ' error:';
        checkCommon(pError, spec, error);
        checkLoadArea(pError, spec, error);
        check(pError + ' summary stays 已显示 50 个文件', error.summary === '已显示 50 个文件', error.summary);
        check(pError + ' status visible: error icon + 加载更多失败，请重试 (role=status polite)', Boolean(error.loadArea && error.loadArea.statusVisible && error.loadArea.statusRole === 'status' && error.loadArea.statusLive === 'polite' && error.loadArea.statusText === '加载更多失败，请重试' && error.loadArea.statusHasErrorIcon === true && error.loadArea.statusHasSpinner === false), JSON.stringify(error.loadArea ? { visible: error.loadArea.statusVisible, text: error.loadArea.statusText, icon: error.loadArea.statusHasErrorIcon, role: error.loadArea.statusRole } : null));
        check(pError + ' error icon uses the error token color', Boolean(error.loadArea && error.loadArea.errorIconColor === error.errorColorProbe), JSON.stringify(error.loadArea ? { icon: error.loadArea.errorIconColor, token: error.errorColorProbe } : null));
        check(pError + ' retry button visible, labelled 重试, enabled (no icon)', Boolean(error.button && error.button.visible === true && error.button.text === '重试' && error.button.accessibleName === '重试' && error.button.disabled === false && error.button.icons.length === 0), JSON.stringify(error.button ? { text: error.button.text, disabled: error.button.disabled, icons: error.button.icons } : null));
        check(pError + ' focus moves to the 重试 button after keyboard-triggered failure', Boolean(error.button && error.button.focused === true), JSON.stringify(error.button ? { focused: error.button.focused } : null));
        check(pError + ' listbox aria-busy cleared after failure', error.bodyBusy === null, String(error.bodyBusy));
        check(pError + ' 50 files and selection preserved after failure', error.groupCount === 50 && error.inputActiveId === 'gs-opt-1' && error.selectedLabel === '打开 docs/notes/记录-01.md', JSON.stringify({ groups: error.groupCount, activeId: error.inputActiveId }));
        if (spec.name === 'desktop') lightErrorColor = error.errorColorProbe;

        // 04 到底：追加第 2 页 5 个真实文件、摘要改为已显示全部、加载区整体隐藏、焦点回到输入框。
        const endInfo = await page.evaluate('window.__gsProto.setState("end", ' + JSON.stringify(page2ForProto) + ')');
        await settle(page, 340);
        const end = await snap(page, spec.name, spec.files.end, 'end');
        const pEnd = spec.name + ' end:';
        checkCommon(pEnd, spec, end);
        check(pEnd + ' summary 已显示全部 55 个文件', end.summary === '已显示全部 55 个文件', end.summary);
        check(pEnd + ' has-more=false, data-state=results, whole load area hidden', end.hasMore === 'false' && end.dataState === 'results' && end.loadArea && end.loadArea.hidden === true && end.button && end.button.hidden === true && end.button.visible === false, JSON.stringify({ hasMore: end.hasMore, state: end.dataState, wrapHidden: end.loadArea ? end.loadArea.hidden : null, buttonHidden: end.button ? end.button.hidden : null }));
        check(pEnd + ' 55 files rendered once, option IDs unique', end.groupCount === 55 && end.fileCount === 55 && end.optionIdsUnique === true && endInfo.loaded === 55, JSON.stringify({ groups: end.groupCount, files: end.fileCount, unique: end.optionIdsUnique, loaded: endInfo.loaded }));
        check(pEnd + ' page-2 paths rendered with 分页 marks only', expectIncludes(end.text, '产品/续页-01.md') && expectIncludes(end.text, '产品/续页-05.md') && end.marks.length > 0 && end.marks.every((mark) => mark === QUERY), JSON.stringify({ marks: end.marks.length, tail: end.text.slice(-160) }));
        check(pEnd + ' focus returns from hidden load area to the input', endInfo.focusWasInLoadArea === true && endInfo.activeAfter === 'gs-input' && end.inputFocused === true, JSON.stringify({ focusWasInLoadArea: endInfo.focusWasInLoadArea, activeAfter: endInfo.activeAfter, inputFocused: end.inputFocused }));
        check(pEnd + ' selection preserved after append (aria-activedescendant gs-opt-1)', end.inputActiveId === 'gs-opt-1' && end.selectedId === 'gs-opt-1' && end.selectedLabel === '打开 docs/notes/记录-01.md' && end.selectedCount === 1, JSON.stringify({ activeId: end.inputActiveId, selected: end.selectedLabel }));
        check(pEnd + ' append kept scroll position (no jump to top)', endInfo.before.scrollTop > 0 && endInfo.afterAppend.scrollTop >= endInfo.before.scrollTop && endInfo.afterAppend.scrollTop > 0, JSON.stringify({ before: endInfo.before, afterAppend: endInfo.afterAppend }));
        check(pEnd + ' listbox not busy, input expanded after append', end.bodyBusy === null && end.inputAriaExpanded === 'true' && end.resultsAriaBusy === null, JSON.stringify({ bodyBusy: end.bodyBusy, expanded: end.inputAriaExpanded }));
        check(pEnd + ' no end-of-list copy (no 没有更多了 / 全部结果); summary carries the fact', !expectIncludes(end.text, '没有更多') && !expectIncludes(end.text, '全部结果') && !expectIncludes(end.text, COPY.noResults), null);
        check(pEnd + ' scrolled to bottom with load area hidden', Boolean(end.bodyScroll && end.bodyScroll.distanceToBottom <= 1), JSON.stringify(end.bodyScroll));

        records.push({
          viewportName: spec.name,
          stateName: 'copy-assertions',
          copy: {
            moreSummary: more.summary,
            moreButton: more.button ? more.button.text : null,
            loadingSummary: loading.summary,
            loadingStatus: loading.loadArea ? loading.loadArea.statusText : null,
            loadingButton: loading.button ? loading.button.text : null,
            loadingButtonVisible: loading.button ? loading.button.visible : null,
            loadingButtonDisabled: loading.button ? loading.button.disabled : null,
            errorSummary: error.summary,
            errorStatus: error.loadArea ? error.loadArea.statusText : null,
            errorButton: error.button ? error.button.text : null,
            endSummary: end.summary,
            endWrapHidden: end.loadArea ? end.loadArea.hidden : null,
            endButtonHidden: end.button ? end.button.hidden : null,
            keyboardHint: more.keyboardHint,
            oldCopyAbsent: !expectIncludes(more.text, '结果可能不完整') && !expectIncludes(error.text, '搜索范围较大'),
          },
        });

        if (spec.name === 'desktop') lightDesktopDialogBg = more.dialogBackground;
      }, { width: spec.width, height: spec.height });
    }

    // 深色：覆盖 more 与 error 两个加载区状态。
    await withPage(browser, async (page) => {
      await openRealFifty(page);
      await injectPrototype(page);
      await page.evaluate('window.__gsProto.patchBase()');
      await page.evaluate('(function(){ document.documentElement.dataset.theme = "dark"; return true; })()');
      await settle(page, 280);
      await page.evaluate('window.__gsProto.setState("more")');
      await settle(page, 300);
      const darkMore = await snap(page, 'desktop', 'desktop-05-more-dark.png', 'more-dark');
      const pDarkMore = 'desktop dark more:';
      checkCommon(pDarkMore, { name: 'desktop', width: 1440, height: 900 }, darkMore);
      checkLoadArea(pDarkMore, { name: 'desktop', width: 1440, height: 900 }, darkMore);
      check(pDarkMore + ' summary 已显示 50 个文件, button 加载更多 enabled', darkMore.summary === '已显示 50 个文件' && Boolean(darkMore.button && darkMore.button.text === '加载更多' && darkMore.button.disabled === false), JSON.stringify({ summary: darkMore.summary, button: darkMore.button ? darkMore.button.text : null }));
      check(pDarkMore + ' dark dialog background differs from light token', darkMore.dialogBackground !== lightDesktopDialogBg, JSON.stringify({ light: lightDesktopDialogBg, dark: darkMore.dialogBackground }));
      check(pDarkMore + ' 50 files + selection preserved in dark', darkMore.groupCount === 50 && darkMore.inputActiveId === 'gs-opt-1' && darkMore.selectedLabel === '打开 docs/notes/记录-01.md', JSON.stringify({ groups: darkMore.groupCount, activeId: darkMore.inputActiveId }));
      await page.evaluate('(' + focusButtonInPage.toString() + ')()');
      await page.evaluate('window.__gsProto.setState("loading")');
      await settle(page, 200);
      await page.evaluate('window.__gsProto.setState("error")');
      await settle(page, 280);
      const darkError = await snap(page, 'desktop', 'desktop-06-load-error-dark.png', 'error-dark');
      const pDarkError = 'desktop dark error:';
      checkCommon(pDarkError, { name: 'desktop', width: 1440, height: 900 }, darkError);
      checkLoadArea(pDarkError, { name: 'desktop', width: 1440, height: 900 }, darkError);
      check(pDarkError + ' status 加载更多失败，请重试 with dark error token icon', Boolean(darkError.loadArea && darkError.loadArea.statusText === '加载更多失败，请重试' && darkError.loadArea.errorIconColor === darkError.errorColorProbe), JSON.stringify(darkError.loadArea ? { text: darkError.loadArea.statusText, icon: darkError.loadArea.errorIconColor, token: darkError.errorColorProbe } : null));
      check(pDarkError + ' dark error token differs from light error token', darkError.errorColorProbe !== lightErrorColor, JSON.stringify({ light: lightErrorColor, dark: darkError.errorColorProbe }));
      check(pDarkError + ' retry button 重试 visible + focused, summary 已显示 50 个文件', Boolean(darkError.button && darkError.button.text === '重试' && darkError.button.disabled === false && darkError.button.focused === true) && darkError.summary === '已显示 50 个文件', JSON.stringify({ button: darkError.button ? darkError.button.text : null, focused: darkError.button ? darkError.button.focused : null, summary: darkError.summary }));
      check(pDarkError + ' dark dialog keeps dark background', darkError.dialogBackground === darkMore.dialogBackground, JSON.stringify({ more: darkMore.dialogBackground, error: darkError.dialogBackground }));
      check(pDarkError + ' 50 files preserved in dark error', darkError.groupCount === 50, String(darkError.groupCount));
    }, { width: 1440, height: 900 });
  } finally {
    await browser.close();
  }
} finally {
  await server.stop();
  await rm(tempBase, { recursive: true, force: true });
}

const finalPage1Paths = page1.items.map((item) => item.path);
const finalPage2Paths = page2.items.map((item) => item.path);
const screenshots = records
  .filter((record) => record.file)
  .map((record) => ({
    file: record.file,
    viewport: record.viewportName,
    state: record.stateName,
    viewportSize: record.viewport,
    dialog: record.dialog,
    list: record.list,
    loadArea: record.loadArea ? { hidden: record.loadArea.hidden, state: record.loadArea.state, rect: record.loadArea.rect, statusText: record.loadArea.statusText, insideBody: record.loadArea.insideBody, afterListbox: record.loadArea.afterListbox } : null,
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
      kind: 'implementation-pre-prototype',
      feature: 'BRW-10 global search pagination',
      note: 'Implementation-pre prototype archive, not implementation evidence. Real target/release/mirador page + real Chrome; page 1 is real /_search?q=分页 (50 items, hasMore=true); page 2 is simulated from real /_search?q=续页 data; proposed fixed .gs-more-wrap footer state is injected by pagination-layer.js.',
      query: QUERY,
      page2Marker: PAGE2_MARKER,
      pageSize: PAGE_SIZE,
      totalFiles: TOTAL_FILES,
      loadingButtonMode: LOADING_BUTTON_MODE,
      copy: COPY,
      data: {
        demoFiles: demoPaths,
        page1: { items: page1.items.length, stop: page1.stop, partial: page1.partial, hasMore: page1.hasMore, hasNextCursor: typeof page1.nextCursor === 'string', scannedFiles: page1.scannedFiles, first: finalPage1Paths[0], last: finalPage1Paths[49] },
        page2: { items: page2.items.length, hasMore: page2.hasMore, paths: finalPage2Paths },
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
console.log('prototype screenshots written: ' + screenshots.length + ' PNG');
console.log('checks: ' + (checks.length - failed.length) + ' passed, ' + failed.length + ' failed, ' + checks.length + ' total');
for (const item of checks) console.log((item.pass ? 'PASS ' : 'FAIL ') + item.name + (item.detail !== null && item.detail !== undefined ? ' :: ' + String(item.detail) : ''));
if (failed.length) process.exitCode = 1;