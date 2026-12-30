// 生成 Issue #284「全局搜索」实现后证据截图（真实二进制 + 真实 Chrome + 真实 /_search）。
// 用法：node docs/testing/evidence/2026-12-30/global-search/implementation/build.mjs
// - 启动真实 target/release/mirador（多根：demo 演示根 + many 55 文件部分结果根）；
// - 不注入任何 CSS/JS 原型：只操作正式实现（顶栏 .gs-trigger、Ctrl/Cmd+K、浮层与 /_search）；
// - 用真实 Chrome 渲染桌面 1440 与移动 390 / 320 的关键状态并写出 layout-check.json。
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../../../..');
const { launchBrowser, startServer } = await import(pathToFileURL(join(repoRoot, 'tests/support/harness.mjs')).href);

const QUERY = '搜索';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const demoFiles = [
  {
    path: '产品/全局搜索方案.md',
    lines: [
      '# 查找方案',
      '',
      '在顶栏放置统一的搜索入口：桌面悬停显示快捷键，移动端直接打开全屏搜索浮层；按 Ctrl/Cmd+K 也能发起搜索。',
      '',
      '## 目标',
      '',
      '- 一个入口：顶栏放大镜或快捷键。',
      '- 一个输入框：同时搜索文件名、路径和文件内容。',
      '- 一次请求：结果按文件分组，点击即可打开。',
      '',
      '## 操作',
      '',
      '- 输入停顿 300 毫秒后发起搜索，按 Esc 关闭搜索。',
      '- 键盘 ↑ / ↓ 在文件和内容行之间移动，Enter 打开选中项。',
      '- 搜索浮层打开后，输入框始终保持焦点。',
      '',
      '## 部分结果',
      '',
      '如果目录较大，搜索会在固定预算内返回部分结果，并提示结果可能不完整。',
      '换一个更具体的关键词通常能得到完整结果。',
    ],
  },
  {
    path: 'docs/搜索使用说明.md',
    lines: [
      '# 使用说明',
      '',
      '全局搜索只扫描当前根目录，不跨根，也不进入压缩包内部。',
      '',
      '## 使用',
      '',
      '1. 点击顶栏放大镜，或按 Ctrl/Cmd+K。',
      '2. 输入关键词，等待结果出现。',
      '3. 点击文件打开文件，点击内容行跳到对应行。',
      '',
      '## 范围',
      '',
      '搜索会跳过隐藏目录、生成目录、二进制、超大文件与压缩包内部。',
    ],
  },
  {
    path: '产品/搜索笔记.md',
    lines: [
      '# 笔记',
      '',
      '- 文件名或路径命中的文件排在最前面。',
      '- 内容命中按相对路径升序排列。',
    ],
  },
  {
    path: 'docs/guide.md',
    lines: [
      '# 使用指南',
      '',
      '在目录页点击放大镜，或者按快捷键，打开全局搜索。',
      '',
      '## 结果',
      '',
      '结果按文件分组展示，每个文件最多显示 3 行内容命中。',
    ],
  },
  {
    path: 'web/src/styles/search.css',
    lines: [
      '/* 全局搜索浮层：使用 M3 token，跟随六套色板与深色模式。 */',
      '.gs-overlay {',
      '  position: fixed;',
      '  inset: 0;',
      '  background: rgba(0, 0, 0, 0.42);',
      '}',
      '',
      '/* 搜索浮层在移动端（≤900px）改为全屏 sheet，顶部保留关闭按钮。 */',
      '@media screen and (max-width: 900px) {',
      '  .gs-overlay { padding: 0; }',
      '}',
      '',
      '/* 搜索结果里的查询高亮复用 warning-container 色对。 */',
      '.gs-item mark {',
      '  background: var(--md-sys-color-warning-container);',
      '  color: var(--md-sys-color-on-warning-container);',
      '}',
    ],
  },
];

const MANY_COUNT = 55;
const manyFiles = [];
for (let i = 1; i <= MANY_COUNT; i += 1) {
  const num = String(i).padStart(2, '0');
  manyFiles.push({
    path: 'docs/记录-' + num + '.md',
    lines: ['# 记录 ' + num, '', '- 搜索只返回当前根目录内的文件。', '- 内容命中最多显示前 3 行。'],
  });
}

const measure = [
  '(function () {',
  '  var overlay = document.querySelector("[data-gs-overlay]");',
  '  var dialog = document.querySelector(".gs-dialog");',
  '  var close = document.querySelector("[data-gs-close]");',
  '  var input = document.querySelector("#gs-input");',
  '  var results = document.querySelector(".gs-results");',
  '  var foot = document.querySelector(".gs-foot");',
  '  var list = document.querySelector(".gs-list");',
  '  var body = document.querySelector(".gs-body");',
  '  var dialogRect = dialog.getBoundingClientRect();',
  '  var closeRect = close.getBoundingClientRect();',
  '  var selected = dialog.querySelector("[role=option][aria-selected=true]");',
  '  var listRect = list ? list.getBoundingClientRect() : null;',
  '  var state = results.getAttribute("data-state");',
  '  return {',
  '    state: state,',
  '    viewport: [window.innerWidth, window.innerHeight],',
  '    pageScrollWidth: document.documentElement.scrollWidth,',
  '    pageOverflowX: document.documentElement.scrollWidth > window.innerWidth,',
  '    dialog: { x: Math.round(dialogRect.x), y: Math.round(dialogRect.y), width: Math.round(dialogRect.width), height: Math.round(dialogRect.height), right: Math.round(dialogRect.right), bottom: Math.round(dialogRect.bottom) },',
  '    dialogOverflowX: dialog.scrollWidth > dialog.clientWidth + 1,',
  '    bodyOverflowX: body ? body.scrollWidth > body.clientWidth + 1 : false,',
  '    listOverflowX: list ? list.scrollWidth > list.clientWidth + 1 : false,',
  '    listBottom: listRect ? Math.round(listRect.bottom) : null,',
  '    dialogBottom: Math.round(dialogRect.bottom),',
  '    close: { width: Math.round(closeRect.width), height: Math.round(closeRect.height) },',
  '    closeLabel: close.getAttribute("aria-label"),',
  '    inputFontSize: getComputedStyle(input).fontSize,',
  '    footerDisplay: foot ? getComputedStyle(foot).display : null,',
  '    footHidden: foot ? foot.hidden : null,',
  '    activeId: input.getAttribute("aria-activedescendant"),',
  '    selectedText: selected ? selected.getAttribute("aria-label") : null,',
  '    optionCount: dialog.querySelectorAll("[role=option]").length,',
  '    dialogBackground: getComputedStyle(dialog).backgroundColor,',
  '    stateText: (document.querySelector(".gs-state-text") || {}).textContent || "",',
  '    summaryText: (document.querySelector(".gs-summary") || {}).textContent || "",',
  '    text: dialog.innerText,',
  '  };',
  '})()',
].join('\n');

const outDir = here;
await mkdir(outDir, { recursive: true });
const tempBase = await mkdtemp(join(tmpdir(), 'mirador-search-evidence-'));
const demoRoot = join(tempBase, 'demo');
const manyRoot = join(tempBase, 'many');
const configDir = join(tempBase, 'config');
await mkdir(configDir, { recursive: true });
for (const file of demoFiles) {
  const target = join(demoRoot, file.path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, file.lines.join('\n') + '\n', 'utf8');
}
for (const file of manyFiles) {
  const target = join(manyRoot, file.path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, file.lines.join('\n') + '\n', 'utf8');
}

const server = await startServer({
  roots: [{ name: 'demo', path: demoRoot }, { name: 'many', path: manyRoot }],
  unitName: 'evidence',
  configDir,
  noSettings: true,
});
const records = [];
const checks = [];
function check(name, pass, detail) {
  checks.push({ name, pass: Boolean(pass), detail: detail === undefined ? null : detail });
  if (!pass) throw new Error('implementation check failed: ' + name + (detail ? ' (' + detail + ')' : ''));
}

const DEMO_PAGE = server.url + '/demo/' + encodeURI('产品/全局搜索方案.md');
const MANY_PAGE = server.url + '/many/';

async function settle(page, ms) {
  await page.evaluate('document.fonts.ready.then(function () { return true; })');
  await sleep(ms === undefined ? 300 : ms);
}

async function waitReady(page) {
  await page.waitFor('Boolean(document.getElementById("gs-trigger")) && /K/.test(document.getElementById("gs-trigger").getAttribute("data-tip") || "")', 8000);
}

async function openSearch(page) {
  // Focus first so the modal's previousFocus is the trigger (real click/tap does this too).
  await page.evaluate('(function(){ var trigger = document.getElementById("gs-trigger"); trigger.focus(); trigger.click(); })()');
  await page.waitFor('document.activeElement && document.activeElement.id === "gs-input"', 3000);
}

async function typeQuery(page, query) {
  await page.evaluate('(function () { var input = document.getElementById("gs-input"); input.value = ' + JSON.stringify(query) + '; input.dispatchEvent(new Event("input", { bubbles: true })); })()');
}

async function waitState(page, state, timeout = 8000) {
  const ok = await page.waitFor('document.querySelector(".gs-results") && document.querySelector(".gs-results").getAttribute("data-state") === ' + JSON.stringify(state), timeout);
  if (!ok) {
    const actual = await page.evaluate('document.querySelector(".gs-results") && document.querySelector(".gs-results").getAttribute("data-state")');
    throw new Error('waitState: expected ' + state + ', got ' + actual);
  }
}

async function snap(page, viewportName, name, state) {
  const metrics = await page.evaluate(measure);
  metrics.file = name;
  metrics.viewportName = viewportName;
  metrics.expectedState = state;
  records.push(metrics);
  await page.screenshot(join(outDir, name));
  return metrics;
}

function checkLayout(label, spec, metrics, state) {
  check(label + ' state is ' + state, metrics.state === state, metrics.state);
  check(label + ' no page overflow', !metrics.pageOverflowX, 'scrollWidth=' + metrics.pageScrollWidth);
  check(label + ' no dialog/body/list overflow', !metrics.dialogOverflowX && !metrics.bodyOverflowX && !metrics.listOverflowX, JSON.stringify({ dialog: metrics.dialogOverflowX, body: metrics.bodyOverflowX, list: metrics.listOverflowX }));
  check(label + ' dialog inside viewport', metrics.dialog.x >= 0 && metrics.dialog.y >= 0 && metrics.dialog.right <= spec.width && metrics.dialog.bottom <= spec.height, JSON.stringify(metrics.dialog));
  if (spec.name === 'desktop') {
    check(label + ' desktop dialog width 720', metrics.dialog.width === 720, metrics.dialog.width);
    if (state === 'results' || state === 'partial') {
      check(label + ' keyboard hint visible with results', metrics.footerDisplay !== 'none' && metrics.footHidden === false && metrics.text.indexOf('↑↓ 选择 · Enter 打开 · Esc 关闭') >= 0, metrics.footerDisplay + '/' + metrics.footHidden);
    } else {
      check(label + ' keyboard hint hidden without results', metrics.footHidden === true && metrics.footerDisplay === 'none', metrics.footerDisplay);
    }
  } else {
    check(label + ' mobile fullscreen sheet', metrics.dialog.x === 0 && metrics.dialog.y === 0 && metrics.dialog.width === spec.width && metrics.dialog.height === spec.height, JSON.stringify(metrics.dialog));
    check(label + ' touch close target 44x44', metrics.close.width === 44 && metrics.close.height === 44, JSON.stringify(metrics.close));
    check(label + ' input font 16px', metrics.inputFontSize === '16px', metrics.inputFontSize);
    check(label + ' keyboard hint hidden on mobile', metrics.footerDisplay === 'none', metrics.footerDisplay);
  }
}

try {
  const browser = await launchBrowser();
  try {
    // ---------- 桌面 1440×900 ----------
    const desktop = await browser.openPage();
    await desktop.setViewport(1440, 900);
    await desktop.goto(DEMO_PAGE);
    await waitReady(desktop);
    await settle(desktop, 350);

    const entry = await desktop.evaluate(['(function () {',
      '  var actions = document.querySelector(".topbar-actions");',
      '  var btn = document.getElementById("gs-trigger");',
      '  var rect = btn.getBoundingClientRect();',
      '  return { order: Array.prototype.map.call(actions.children, function (n) { return n.id || n.className; }), label: btn.getAttribute("aria-label"), tip: btn.getAttribute("data-tip"), expanded: btn.getAttribute("aria-expanded"), haspopup: btn.getAttribute("aria-haspopup"), icon: (btn.querySelector(".icon") || {}).getAttribute("data-icon"), rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) } };',
      '})()'].join('\n'));
    check('desktop trigger is first topbar action, before appearance', entry.order.indexOf('gs-trigger') === 0 && entry.order.indexOf('gs-trigger') < entry.order.indexOf('appearance-wrap'), JSON.stringify(entry.order));
    check('desktop trigger aria/icon contract', entry.label === '搜索' && entry.icon === 'search' && entry.expanded === 'false' && entry.haspopup === 'dialog', JSON.stringify(entry));
    check('desktop trigger tip includes platform shortcut', /(⌘K|Ctrl K)/.test(entry.tip), entry.tip);
    await desktop.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: entry.rect.x + entry.rect.width / 2, y: entry.rect.y + entry.rect.height / 2 });
    await sleep(350);
    const tipState = await desktop.evaluate('(function(){var btn=document.getElementById("gs-trigger");var cs=getComputedStyle(btn,"::after");return {opacity:cs.opacity,content:cs.content};})()');
    check('desktop topbar tooltip visible', tipState.opacity === '1' && (tipState.content.indexOf('⌘K') >= 0 || tipState.content.indexOf('Ctrl K') >= 0), JSON.stringify(tipState));
    await desktop.screenshot(join(outDir, 'desktop-01-entry-tooltip.png'));
    records.push({ file: 'desktop-01-entry-tooltip.png', viewportName: 'desktop', state: 'entry', topbarButton: entry, tooltip: tipState, pageOverflowX: false });
    await desktop.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 720, y: 450 });
    await sleep(150);

    await openSearch(desktop);
    await settle(desktop, 300);
    let m = await snap(desktop, 'desktop', 'desktop-02-empty.png', 'empty');
    checkLayout('desktop-02-empty.png', { name: 'desktop', width: 1440, height: 900 }, m, 'empty');
    check('empty copy and scope', m.stateText === '输入关键词，搜索文件名和文件内容。' && m.text.indexOf('当前目录 · 跳过隐藏/生成目录、二进制、超大文件与压缩包内部') >= 0, m.stateText);
    check('empty aria collapsed', await desktop.evaluate('document.getElementById("gs-input").getAttribute("aria-expanded") === "false" && !document.getElementById("gs-input").getAttribute("aria-activedescendant")'), null);

    // 加载态：在页面内给真实 /_search 请求加 1400ms 延迟，仅用于截到 loading；不改服务端行为。
    await desktop.evaluate('(function(){ var orig = window.fetch.bind(window); window.__gsOrigFetch = orig; window.fetch = function (input, init) { var url = typeof input === "string" ? input : input.url; if (String(url).indexOf("_search") >= 0) { return new Promise(function (resolve, reject) { setTimeout(function () { orig(input, init).then(resolve, reject); }, 1400); }); } return orig(input, init); }; })()');
    await typeQuery(desktop, QUERY);
    await waitState(desktop, 'loading');
    m = await snap(desktop, 'desktop', 'desktop-03-loading.png', 'loading');
    checkLayout('desktop-03-loading.png', { name: 'desktop', width: 1440, height: 900 }, m, 'loading');
    check('loading copy and busy', m.stateText === '正在搜索…' && await desktop.evaluate('document.querySelector(".gs-results").getAttribute("aria-busy") === "true" && document.querySelector(".gs-state-loading").getAttribute("role") === "status"'), m.stateText);
    await waitState(desktop, 'results');
    await desktop.evaluate('window.fetch = window.__gsOrigFetch');
    await settle(desktop, 250);

    m = await snap(desktop, 'desktop', 'desktop-04-results.png', 'results');
    checkLayout('desktop-04-results.png', { name: 'desktop', width: 1440, height: 900 }, m, 'results');
    check('results copy: summary, scope, keyboard hint', m.summaryText === '找到 5 个文件' && m.text.indexOf('当前目录 · 跳过隐藏/生成目录、二进制、超大文件与压缩包内部') >= 0 && m.text.indexOf('↑↓ 选择 · Enter 打开 · Esc 关闭') >= 0, m.summaryText);
    check('results default selection is first option', m.activeId === 'gs-opt-1' && m.selectedText === '打开 docs/搜索使用说明.md' && m.optionCount === 14, m.activeId + ' / ' + m.selectedText + ' / ' + m.optionCount);
    check('results keyboard hint only in results (foot hidden false)', m.footHidden === false, String(m.footHidden));

    // 键盘选择：↓ 两次（第二项为 产品/全局搜索方案.md 文件头）。
    await desktop.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40 });
    await desktop.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40 });
    await desktop.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40 });
    await desktop.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40 });
    await sleep(160);
    const keyboard = await desktop.evaluate('({ activeId: document.getElementById("gs-input").getAttribute("aria-activedescendant"), selected: (document.querySelector("[role=option][aria-selected=true]") || {}).id, selectedLabel: (document.querySelector("[role=option][aria-selected=true]") || {}).getAttribute("aria-label"), focus: document.activeElement.id })');
    check('arrow down moves aria-activedescendant, focus stays in input', keyboard.activeId === 'gs-opt-3' && keyboard.selected === 'gs-opt-3' && keyboard.focus === 'gs-input', JSON.stringify(keyboard));
    m = await snap(desktop, 'desktop', 'desktop-05-results-keyboard.png', 'results');
    check('keyboard selection screenshot shows selected option', m.selectedText === keyboard.selectedLabel, m.selectedText);

    // 无结果。
    await typeQuery(desktop, '不存在的关键词');
    await waitState(desktop, 'no-results');
    await settle(desktop, 180);
    m = await snap(desktop, 'desktop', 'desktop-06-no-results.png', 'no-results');
    checkLayout('desktop-06-no-results.png', { name: 'desktop', width: 1440, height: 900 }, m, 'no-results');
    check('no-results copy', m.stateText === '没有找到匹配的文件或内容。' && m.stateText.length > 0, m.stateText);

    // 失败 + 重试：页面内 fetch 探针拒绝 /_search，随后恢复并点击重试。
    await desktop.evaluate('(function(){ var orig = window.fetch.bind(window); window.__gsOrigFetch2 = orig; window.fetch = function (input, init) { var url = typeof input === "string" ? input : input.url; if (String(url).indexOf("_search") >= 0) return Promise.reject(new Error("evidence offline probe")); return orig(input, init); }; })()');
    await typeQuery(desktop, QUERY);
    await waitState(desktop, 'failure');
    await settle(desktop, 180);
    m = await snap(desktop, 'desktop', 'desktop-07-failure.png', 'failure');
    checkLayout('desktop-07-failure.png', { name: 'desktop', width: 1440, height: 900 }, m, 'failure');
    check('failure copy, alert role, query kept and retry button', m.stateText === '搜索失败，请重试。' && m.text.indexOf('重试') >= 0 && await desktop.evaluate('document.querySelector(".gs-state-error").getAttribute("role") === "alert" && Boolean(document.querySelector("[data-gs-retry]")) && document.getElementById("gs-input").value === ' + JSON.stringify(QUERY)), m.stateText);
    await desktop.evaluate('window.fetch = window.__gsOrigFetch2');
    await desktop.evaluate('document.querySelector("[data-gs-retry]").click()');
    await waitState(desktop, 'results');
    check('retry recovers to real results', await desktop.evaluate('document.querySelector(".gs-results").getAttribute("data-state") === "results" && document.querySelectorAll(".gs-group").length === 5'), null);

    // 深色主题结果。
    await desktop.evaluate('document.documentElement.dataset.theme = "dark"');
    await sleep(260);
    m = await snap(desktop, 'desktop', 'desktop-08-results-dark.png', 'results');
    checkLayout('desktop-08-results-dark.png', { name: 'desktop', width: 1440, height: 900 }, m, 'results');
    const darkBg = await desktop.evaluate('(function(){ var c = getComputedStyle(document.querySelector(".gs-dialog")).backgroundColor; var m = c.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/); return { color: c, rgb: m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null }; })()');
    check('dark dialog uses dark surface token', darkBg.rgb && darkBg.rgb[0] < 80 && darkBg.rgb[1] < 80 && darkBg.rgb[2] < 80, JSON.stringify(darkBg));
    records.push({ viewportName: 'desktop', state: 'dark-assertion', darkBackground: darkBg });
    await desktop.evaluate('delete document.documentElement.dataset.theme');
    await sleep(180);

    // 文案 / ARIA / 高亮断言（以真实渲染 DOM 为准）。
    const textChecks = await desktop.evaluate(['(function () {',
      '  var dialog = document.querySelector(".gs-dialog");',
      '  var out = {};',
      '  out.results = dialog.innerText;',
      '  out.ariaLabels = Array.prototype.map.call(document.querySelectorAll(".gs-item"), function (a) { return a.getAttribute("aria-label"); });',
      '  out.marks = Array.prototype.map.call(document.querySelectorAll(".gs-item mark"), function (m) { return m.textContent; });',
      '  out.active = document.getElementById("gs-input").getAttribute("aria-activedescendant");',
      '  out.selected = document.querySelector("[role=option][aria-selected=true]").getAttribute("aria-label");',
      '  out.roles = { input: document.getElementById("gs-input").getAttribute("role"), results: document.getElementById("gs-results").getAttribute("role"), summary: document.querySelector(".gs-summary").getAttribute("role") };',
      '  out.live = document.querySelector(".gs-summary").getAttribute("aria-live");',
      '  out.icons = Array.prototype.map.call(document.querySelectorAll(".gs-dialog [data-icon]"), function (n) { return n.getAttribute("data-icon"); });',
      '  out.groupLabels = Array.prototype.map.call(document.querySelectorAll(".gs-group"), function (g) { return g.getAttribute("aria-label"); });',
      '  out.lineHrefs = Array.prototype.map.call(document.querySelectorAll(".gs-line"), function (a) { return a.getAttribute("href"); });',
      '  out.loadingScene = Array.prototype.map.call(document.querySelectorAll(".gs-item"), function (a) { return a.getAttribute("data-loading-scene"); });',
      '  out.files = Array.prototype.map.call(document.querySelectorAll(".gs-file"), function (a) { return a.innerText.replace(/\\s+/g, " ").trim(); });',
      '  out.moreCount = document.querySelectorAll(".gs-more").length;',
      '  out.moreText = (document.querySelector(".gs-more") || {}).textContent || "";',
      '  return out;',
      '})()'].join('\n'));
    check('copy: results summary', textChecks.results.indexOf('找到 5 个文件') >= 0, null);
    check('copy: more label after >3 hits', textChecks.moreCount === 1 && textChecks.moreText === '仅显示前 3 行', String(textChecks.moreCount) + ':' + textChecks.moreText);
    check('copy: file badge and path-only no zero badge', textChecks.files.indexOf('docs/搜索使用说明.md 2 行') >= 0 && textChecks.files.indexOf('产品/搜索笔记.md') >= 0 && textChecks.files.every((t) => t.indexOf('0 行') < 0), JSON.stringify(textChecks.files));
    check('aria: link names', textChecks.ariaLabels.indexOf('打开 docs/搜索使用说明.md') >= 0 && textChecks.ariaLabels.indexOf('打开 docs/搜索使用说明.md 第 3 行') >= 0, JSON.stringify(textChecks.ariaLabels.slice(0, 4)));
    check('aria: combobox/listbox/status', textChecks.roles.input === 'combobox' && textChecks.roles.results === 'listbox' && textChecks.roles.summary === 'status' && textChecks.live === 'polite', JSON.stringify(textChecks.roles));
    check('aria: active descendant matches selection', textChecks.active === 'gs-opt-1' && textChecks.selected === '打开 docs/搜索使用说明.md', textChecks.active + ' / ' + textChecks.selected);
    check('aria: group labels are relative paths', textChecks.groupLabels.length === 5 && textChecks.groupLabels.indexOf('产品/全局搜索方案.md') >= 0, JSON.stringify(textChecks.groupLabels));
    check('highlight: marks rendered only for query literal', textChecks.marks.length > 0 && textChecks.marks.every((x) => x === QUERY), JSON.stringify(textChecks.marks.slice(0, 5)));
    check('icons: only existing subset icons', ['search', 'close', 'draft', 'info', 'error', 'refresh'].indexOf(textChecks.icons[0]) >= 0 && textChecks.icons.every((n) => ['search', 'close', 'draft', 'info', 'error', 'refresh'].indexOf(n) >= 0), JSON.stringify(Array.from(new Set(textChecks.icons))));
    check('hrefs: line links carry #L<n>, HTML raw links covered by BRW-10 integration', textChecks.lineHrefs.length > 0 && textChecks.lineHrefs.every((h) => /#L\d+$/.test(h)), JSON.stringify(textChecks.lineHrefs.slice(0, 3)));
    check('loading scene generic on result links', textChecks.loadingScene.length === 14 && textChecks.loadingScene.every((s) => s === 'generic'), JSON.stringify(Array.from(new Set(textChecks.loadingScene))));
    records.push({ viewportName: 'desktop', state: 'copy-assertions', textChecks });

    // 关闭后焦点回到触发按钮。
    await desktop.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await desktop.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await sleep(200);
    check('Escape closes overlay and restores focus to trigger', await desktop.evaluate('!document.querySelector("[data-gs-overlay]") && document.activeElement && document.activeElement.id === "gs-trigger" && document.getElementById("gs-trigger").getAttribute("aria-expanded") === "false"'), null);

    // 部分结果：在 many 根（55 个命中文件）搜索，服务端返回 50 个并停止。
    await desktop.goto(MANY_PAGE);
    await waitReady(desktop);
    await settle(desktop, 300);
    await openSearch(desktop);
    await typeQuery(desktop, QUERY);
    await waitState(desktop, 'partial');
    await settle(desktop, 320);
    m = await snap(desktop, 'desktop', 'desktop-09-partial-results.png', 'partial');
    checkLayout('desktop-09-partial-results.png', { name: 'desktop', width: 1440, height: 900 }, m, 'partial');
    check('partial copy: summary, notice, no retry button', m.summaryText === '显示 50 个文件，结果可能不完整' && m.text.indexOf('搜索范围较大。请换一个更具体的关键词。') >= 0 && await desktop.evaluate('!document.querySelector("[data-gs-retry]") && document.querySelectorAll(".gs-group").length === 50'), m.summaryText);
    records.push({ viewportName: 'desktop', state: 'partial-server-facts', summary: m.summaryText, groups: 50, manyFiles: MANY_COUNT });
    await desktop.close();

    // ---------- 移动 390×844 与 320×720 ----------
    for (const spec of [
      { name: 'mobile-390', width: 390, height: 844, partial: true, dark: true, keyboard: true },
      { name: 'mobile-320', width: 320, height: 720, partial: true, dark: false, keyboard: false },
    ]) {
      const page = await browser.openPage();
      try {
        await page.setViewport(spec.width, spec.height);
        await page.goto(DEMO_PAGE);
        await waitReady(page);
        await settle(page, 320);
        const mobileEntry = await page.evaluate(['(function () {',
          '  var actions = document.querySelector(".topbar-actions");',
          '  var btn = document.getElementById("gs-trigger");',
          '  return { order: Array.prototype.map.call(actions.children, function (n) { return n.id || n.className; }), label: btn.getAttribute("aria-label"), tip: btn.getAttribute("data-tip"), rect: (function (r) { return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; })(btn.getBoundingClientRect()) };',
          '})()'].join('\n'));
        check(spec.name + ' trigger before appearance', mobileEntry.order.indexOf('gs-trigger') === 0 && mobileEntry.order.indexOf('gs-trigger') < mobileEntry.order.indexOf('appearance-wrap'), JSON.stringify(mobileEntry.order));
        check(spec.name + ' topbar entry no page overflow', await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), null);
        await page.screenshot(join(outDir, spec.name + '-01-topbar-entry.png'));
        records.push({ file: spec.name + '-01-topbar-entry.png', viewportName: spec.name, state: 'entry', topbarButton: mobileEntry, pageOverflowX: false });

        await openSearch(page);
        await settle(page, 280);
        m = await snap(page, spec.name, spec.name + '-02-empty.png', 'empty');
        checkLayout(spec.name + '-02-empty.png', spec, m, 'empty');
        check(spec.name + ' empty copy', m.stateText === '输入关键词，搜索文件名和文件内容。', m.stateText);

        await page.evaluate('(function(){ var orig = window.fetch.bind(window); window.__gsOrigFetch = orig; window.fetch = function (input, init) { var url = typeof input === "string" ? input : input.url; if (String(url).indexOf("_search") >= 0) { return new Promise(function (resolve, reject) { setTimeout(function () { orig(input, init).then(resolve, reject); }, 1200); }); } return orig(input, init); }; })()');
        await typeQuery(page, QUERY);
        await waitState(page, 'loading');
        m = await snap(page, spec.name, spec.name + '-03-loading.png', 'loading');
        checkLayout(spec.name + '-03-loading.png', spec, m, 'loading');
        await waitState(page, 'results');
        await page.evaluate('window.fetch = window.__gsOrigFetch');
        await settle(page, 260);
        m = await snap(page, spec.name, spec.name + '-04-results.png', 'results');
        checkLayout(spec.name + '-04-results.png', spec, m, 'results');
        check(spec.name + ' results summary 5 files and scope copy', m.summaryText === '找到 5 个文件' && m.text.indexOf('当前目录 · 跳过隐藏/生成目录、二进制、超大文件与压缩包内部') >= 0, m.summaryText);
        check(spec.name + ' results default selection + combobox expanded', m.activeId === 'gs-opt-1' && m.selectedText === '打开 docs/搜索使用说明.md' && await page.evaluate('document.getElementById("gs-input").getAttribute("aria-expanded") === "true"'), m.activeId + ' / ' + m.selectedText);

        if (spec.keyboard) {
          await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40 });
          await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40 });
          await sleep(160);
          m = await snap(page, spec.name, spec.name + '-05-results-keyboard.png', 'results');
          check('mobile-390 keyboard selection moves to the next option (first content line)', m.selectedText === '打开 docs/搜索使用说明.md 第 3 行' && m.activeId === 'gs-opt-2', m.selectedText + ' / ' + m.activeId);
        }

        await typeQuery(page, '不存在的关键词');
        await waitState(page, 'no-results');
        await settle(page, 180);
        m = await snap(page, spec.name, spec.name + '-06-no-results.png', 'no-results');
        checkLayout(spec.name + '-06-no-results.png', spec, m, 'no-results');
        check(spec.name + ' no-results copy', m.stateText === '没有找到匹配的文件或内容。', m.stateText);

        await page.evaluate('(function(){ var orig = window.fetch.bind(window); window.__gsOrigFetch2 = orig; window.fetch = function (input, init) { var url = typeof input === "string" ? input : input.url; if (String(url).indexOf("_search") >= 0) return Promise.reject(new Error("evidence offline probe")); return orig(input, init); }; })()');
        await typeQuery(page, QUERY);
        await waitState(page, 'failure');
        await settle(page, 180);
        m = await snap(page, spec.name, spec.name + '-07-failure.png', 'failure');
        checkLayout(spec.name + '-07-failure.png', spec, m, 'failure');
        check(spec.name + ' failure copy + alert', m.stateText === '搜索失败，请重试。' && await page.evaluate('document.querySelector(".gs-state-error").getAttribute("role") === "alert" && Boolean(document.querySelector("[data-gs-retry]"))'), m.stateText);
        await page.evaluate('window.fetch = window.__gsOrigFetch2');
        await page.evaluate('document.querySelector("[data-gs-retry]").click()');
        await waitState(page, 'results');

        if (spec.dark) {
          await page.evaluate('document.documentElement.dataset.theme = "dark"');
          await sleep(240);
          m = await snap(page, spec.name, spec.name + '-08-results-dark.png', 'results');
          checkLayout(spec.name + '-08-results-dark.png', spec, m, 'results');
          const darkBg = await page.evaluate('(function(){ var c = getComputedStyle(document.querySelector(".gs-dialog")).backgroundColor; var m = c.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/); return { color: c, rgb: m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null }; })()');
          check('mobile-390 dark dialog uses dark surface token', darkBg.rgb && darkBg.rgb[0] < 80 && darkBg.rgb[1] < 80 && darkBg.rgb[2] < 80, JSON.stringify(darkBg));
          await page.evaluate('delete document.documentElement.dataset.theme');
          await sleep(160);
        }

        await page.evaluate('document.querySelector("[data-gs-close]").click()');
        await sleep(180);
        check(spec.name + ' close button dismisses and restores focus', await page.evaluate('!document.querySelector("[data-gs-overlay]") && document.activeElement && document.activeElement.id === "gs-trigger"'), null);

        // 部分结果（many 根）。
        await page.goto(MANY_PAGE);
        await waitReady(page);
        await settle(page, 300);
        await openSearch(page);
        await typeQuery(page, QUERY);
        await waitState(page, 'partial');
        await settle(page, 300);
        const suffix = spec.name === 'mobile-390' ? '-09-partial.png' : '-08-partial.png';
        m = await snap(page, spec.name, spec.name + suffix, 'partial');
        checkLayout(spec.name + suffix, spec, m, 'partial');
        check(spec.name + ' partial summary/notice/no retry', m.summaryText === '显示 50 个文件，结果可能不完整' && m.text.indexOf('搜索范围较大。请换一个更具体的关键词。') >= 0 && await page.evaluate('!document.querySelector("[data-gs-retry]")'), m.summaryText);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await server.stop();
  await rm(tempBase, { recursive: true, force: true });
}

const failed = checks.filter((item) => !item.pass);
await writeFile(join(outDir, 'layout-check.json'), JSON.stringify({ generatedAt: new Date().toISOString(), query: QUERY, checks, records }, null, 2) + '\n', 'utf8');
console.log('implementation screenshots written: ' + records.filter((r) => r.file).length + ' PNG');
console.log('checks: ' + checks.length + ' passed, ' + failed.length + ' failed');
for (const item of checks) console.log((item.pass ? 'PASS ' : 'FAIL ') + item.name + (item.detail && item.pass === false ? ' :: ' + item.detail : ''));
if (failed.length) process.exitCode = 1;
