// 生成 Issue #284「全局搜索」实现前原型截图。
// 用法：node docs/testing/evidence/2026-12-30/global-search/prototype/build.mjs
// - 启动真实 target/release/mirador，演示根在临时目录生成（含中文文件与真实内容）；
// - 在真实页面上注入拟议顶栏按钮、原型 search.css 与 search-overlay.js（不修改 web/src、src）；
// - 用真实 Chrome 渲染桌面 1440 与移动 390 / 320 的全部关键状态；
// - 写出 layout-check.json 记录横向溢出、触屏关闭按钮尺寸、输入框字号等检查。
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
      '.search-overlay {',
      '  position: fixed;',
      '  inset: 0;',
      '  background: rgba(0, 0, 0, 0.42);',
      '}',
      '',
      '/* 搜索浮层在移动端（≤900px）改为全屏 sheet，顶部保留关闭按钮。 */',
      '@media screen and (max-width: 900px) {',
      '  .search-overlay { padding: 0; }',
      '}',
      '',
      '/* 搜索结果里的查询高亮复用 warning-container 色对。 */',
      '.search-item mark {',
      '  background: var(--md-sys-color-warning-container);',
      '  color: var(--md-sys-color-on-warning-container);',
      '}',
    ],
  },
];

// 部分结果状态额外追加的 7 个模拟内容命中（仅用于展示返回 12 个文件的滚动列表）。
const partialExtras = [];
for (let i = 1; i <= 7; i += 1) {
  const num = String(i).padStart(2, '0');
  partialExtras.push({
    path: 'docs/notes/记录-' + num + '.md',
    lines: ['# 记录 ' + num, '', '- 搜索只返回当前根目录内的文件。', '- 内容命中最多显示前 3 行。'],
  });
}

function scan(file, query) {
  const needle = query.toLowerCase();
  const hits = [];
  file.lines.forEach((line, index) => {
    if (line.toLowerCase().includes(needle)) hits.push({ line: index + 1, text: line.trim() });
  });
  return hits;
}

function snippet(text, query, width) {
  const trimmed = text.trim();
  if (trimmed.length <= width) return trimmed;
  const at = trimmed.toLowerCase().indexOf(query.toLowerCase());
  const start = Math.max(0, at - Math.floor((width - query.length) / 2));
  const end = Math.min(trimmed.length, start + width);
  return (start > 0 ? '…' : '') + trimmed.slice(start, end) + (end < trimmed.length ? '…' : '');
}

function hrefFor(path, line) {
  const base = '/' + encodeURI(path);
  return line ? base + '#L' + line : base;
}

function buildGroups(files, query) {
  const groups = files.map((file) => {
    const hits = scan(file, query);
    const pathMatch = file.path.toLowerCase().includes(query.toLowerCase());
    return {
      path: file.path,
      href: hrefFor(file.path),
      pathMatch,
      lineCount: hits.length,
      lines: hits.slice(0, 3).map((hit) => ({
        line: hit.line,
        text: snippet(hit.text, query, 240),
        href: hrefFor(file.path, hit.line),
      })),
    };
  });
  groups.sort((a, b) => {
    if (a.pathMatch !== b.pathMatch) return a.pathMatch ? -1 : 1;
    const left = a.path.toLowerCase();
    const right = b.path.toLowerCase();
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return groups;
}

const completeGroups = buildGroups(demoFiles, QUERY);
const expectedCounts = {
  '产品/全局搜索方案.md': 5,
  'docs/搜索使用说明.md': 2,
  '产品/搜索笔记.md': 0,
  'docs/guide.md': 1,
  'web/src/styles/search.css': 3,
};
if (completeGroups.length !== 5) throw new Error('expected 5 complete groups, got ' + completeGroups.length);
for (const group of completeGroups) {
  if (group.lineCount !== expectedCounts[group.path]) {
    throw new Error('unexpected lineCount for ' + group.path + ': ' + group.lineCount);
  }
}
if (completeGroups.map((g) => g.path).join('|') !== [
  'docs/搜索使用说明.md',
  '产品/全局搜索方案.md',
  '产品/搜索笔记.md',
  'docs/guide.md',
  'web/src/styles/search.css',
].join('|')) throw new Error('unexpected complete order: ' + completeGroups.map((g) => g.path).join('|'));

const partialGroups = buildGroups(demoFiles.concat(partialExtras), QUERY);
if (partialGroups.length !== 12) throw new Error('expected 12 partial groups, got ' + partialGroups.length);

const overlayConfig = {
  title: '搜索',
  closeLabel: '关闭搜索',
  inputLabel: '搜索文件名和内容',
  placeholder: '搜索文件名和内容',
  scope: '当前目录 · 跳过隐藏/生成目录、二进制、超大文件与压缩包内部',
  emptyLabel: '输入关键词，搜索文件名和文件内容。',
  loadingLabel: '正在搜索…',
  noResultsLabel: '没有找到匹配的文件或内容。',
  failureLabel: '搜索失败，请重试。',
  retryLabel: '重试',
  moreLabel: '仅显示前 3 行',
  keyboardHint: '↑↓ 选择 · Enter 打开 · Esc 关闭',
  states: {
    empty: { query: '' },
    loading: { query: QUERY },
    noResults: { query: '不存在的关键词' },
    failure: { query: QUERY },
    results: {
      query: QUERY,
      summary: '找到 ' + completeGroups.length + ' 个文件',
      groups: completeGroups,
      activeIndex: 0,
    },
    partial: {
      query: QUERY,
      summary: '显示 ' + partialGroups.length + ' 个文件，结果可能不完整',
      notice: '搜索范围较大。请换一个更具体的关键词。',
      groups: partialGroups,
      activeIndex: 1,
    },
  },
};

const searchCss = await (await import('node:fs/promises')).readFile(join(here, 'search.css'), 'utf8');
const overlayJs = await (await import('node:fs/promises')).readFile(join(here, 'search-overlay.js'), 'utf8');

const addTopbarButton = [
  '(function () {',
  '  var actions = document.querySelector(".topbar-actions");',
  '  if (!actions || document.getElementById("search-toggle")) return;',
  '  var btn = document.createElement("button");',
  '  btn.className = "icon-btn search-toggle";',
  '  btn.id = "search-toggle";',
  '  btn.type = "button";',
  '  btn.setAttribute("aria-label", "搜索");',
  '  btn.setAttribute("aria-haspopup", "dialog");',
  '  btn.setAttribute("aria-controls", "search-dialog");',
  '  btn.setAttribute("aria-expanded", "false");',
  '  btn.setAttribute("data-tip", "搜索");',
  '  btn.innerHTML = "<span class=\\"icon material-symbols-rounded\\" data-icon=\\"search\\" aria-hidden=\\"true\\"></span>";',
  '  var appearance = actions.querySelector(".appearance-wrap");',
  '  if (appearance) actions.insertBefore(btn, appearance); else actions.prepend(btn);',
  '  var mac = /Mac|iPhone|iPad/.test(navigator.platform || "");',
  '  btn.setAttribute("data-tip", mac ? "搜索（⌘K）" : "搜索（Ctrl K）");',
  '})()',
].join('\n');

const measure = [
  '(function () {',
  '  var overlay = document.querySelector("[data-search-overlay]");',
  '  var dialog = document.querySelector(".search-dialog");',
  '  var close = document.querySelector(".search-close");',
  '  var input = document.querySelector("#search-input");',
  '  var body = document.querySelector(".search-body");',
  '  var foot = document.querySelector(".search-foot");',
  '  var dialogRect = dialog.getBoundingClientRect();',
  '  var closeRect = close.getBoundingClientRect();',
  '  var selected = dialog.querySelector("[role=option][aria-selected=true]");',
  '  var scroll = document.querySelector(".search-list");',
  '  var listRect = scroll ? scroll.getBoundingClientRect() : null;',
  '  return {',
  '    state: overlay.getAttribute("data-state"),',
  '    viewport: [window.innerWidth, window.innerHeight],',
  '    pageScrollWidth: document.documentElement.scrollWidth,',
  '    pageOverflowX: document.documentElement.scrollWidth > window.innerWidth,',
  '    dialog: { x: Math.round(dialogRect.x), y: Math.round(dialogRect.y), width: Math.round(dialogRect.width), height: Math.round(dialogRect.height), right: Math.round(dialogRect.right), bottom: Math.round(dialogRect.bottom) },',
  '    dialogOverflowX: dialog.scrollWidth > dialog.clientWidth + 1,',
  '    bodyOverflowX: body ? body.scrollWidth > body.clientWidth + 1 : false,',
  '    listOverflowX: scroll ? scroll.scrollWidth > scroll.clientWidth + 1 : false,',
  '    close: { width: Math.round(closeRect.width), height: Math.round(closeRect.height) },',
  '    inputFontSize: getComputedStyle(input).fontSize,',
  '    footerDisplay: foot ? getComputedStyle(foot).display : null,',
  '    activeId: input.getAttribute("aria-activedescendant"),',
  '    selectedText: selected ? selected.getAttribute("aria-label") : null,',
  '    optionCount: dialog.querySelectorAll("[role=option]").length,',
  '    text: dialog.innerText,',
  '  };',
  '})()',
].join('\n');

const outDir = here;
await mkdir(outDir, { recursive: true });
const tempBase = await mkdtemp(join(tmpdir(), 'mirador-search-proto-'));
const protoRoot = join(tempBase, 'md-preview');
const configDir = join(tempBase, 'config');
await mkdir(configDir, { recursive: true });
for (const file of demoFiles) {
  const target = join(protoRoot, file.path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, file.lines.join('\n') + '\n', 'utf8');
}

const server = await startServer({ root: protoRoot, unitName: 'proto', configDir, noSettings: true });
const records = [];
const checks = [];
function check(name, pass, detail) {
  checks.push({ name, pass: Boolean(pass), detail: detail === undefined ? null : detail });
  if (!pass) throw new Error('prototype check failed: ' + name + (detail ? ' (' + detail + ')' : ''));
}

async function settle(page, ms) {
  await page.evaluate('document.fonts.ready.then(function () { return true; })');
  await sleep(ms === undefined ? 380 : ms);
}

async function snap(page, viewportName, name, state) {
  const metrics = await page.evaluate(measure);
  metrics.file = name;
  metrics.viewportName = viewportName;
  records.push(metrics);
  await page.screenshot(join(outDir, name));
  return metrics;
}

try {
  const browser = await launchBrowser();
  try {
    for (const spec of [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile-390', width: 390, height: 844 },
      { name: 'mobile-320', width: 320, height: 720 },
    ]) {
      const page = await browser.openPage();
      try {
        await page.setViewport(spec.width, spec.height);
        await page.goto(server.url + '/' + encodeURI('产品/全局搜索方案.md'));
        await page.waitFor('document.querySelector(".topbar-actions") !== null', 8000);
        await settle(page, 350);
        await page.evaluate(addTopbarButton);
        await settle(page, 150);
        const style = await page.evaluate('window.__SEARCH_PROTO_CSS__ = ' + JSON.stringify(searchCss));
        await page.evaluate('window.__SEARCH_PROTO__ = ' + JSON.stringify(overlayConfig));
        await page.evaluate(overlayJs);
        await page.evaluate('(function(){var s=document.createElement("style");s.id="search-proto-style";s.textContent=window.__SEARCH_PROTO_CSS__;document.head.appendChild(s);})()');
        await sleep(150);

        // 顶栏入口与 tooltip：关闭态。
        const entryMetrics = await page.evaluate(['(function () {',
          'var actions = document.querySelector(".topbar-actions");',
          'var btn = document.getElementById("search-toggle");',
          'return { order: Array.prototype.map.call(actions.children, function (n) { return n.id || n.className; }), label: btn.getAttribute("aria-label"), tip: btn.getAttribute("data-tip"), rect: (function (r) { return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; })(btn.getBoundingClientRect()) };',
        '})()'].join('\n'));
        if (spec.name === 'desktop') {
          await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: entryMetrics.rect.x + entryMetrics.rect.width / 2, y: entryMetrics.rect.y + entryMetrics.rect.height / 2 });
          await sleep(320);
          const tipState = await page.evaluate('(function(){var btn=document.getElementById("search-toggle");var cs=getComputedStyle(btn,"::after");return {opacity:cs.opacity,content:cs.content};})()');
          check('desktop topbar tooltip visible', tipState.opacity === '1' && tipState.content.indexOf('⌘K') >= 0, JSON.stringify(tipState));
          entryMetrics.tooltip = tipState;
          const entryFile = 'desktop-01-entry-tooltip.png';
          await page.screenshot(join(outDir, entryFile));
          records.push({ file: entryFile, viewportName: spec.name, state: 'entry', topbarButton: entryMetrics, pageOverflowX: false });
          check('search button before appearance', entryMetrics.order.indexOf('search-toggle') === 0 && entryMetrics.order.indexOf('appearance-wrap') === 1, JSON.stringify(entryMetrics.order));
          await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 720, y: 450 });
          await sleep(150);
        } else {
          entryMetrics.tooltip = null;
          const entryFile = spec.name + '-01-topbar-entry.png';
          await page.screenshot(join(outDir, entryFile));
          records.push({ file: entryFile, viewportName: spec.name, state: 'entry', topbarButton: entryMetrics, pageOverflowX: false });
          check(spec.name + ' search button before appearance', entryMetrics.order.indexOf('search-toggle') === 0 && entryMetrics.order.indexOf('appearance-wrap') === 1, JSON.stringify(entryMetrics.order));
          check(spec.name + ' topbar entry no page overflow', await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), null);
        }

        const states = spec.name === 'desktop'
          ? [['empty', 'desktop-02-empty-input.png'], ['loading', 'desktop-03-loading.png'], ['results', 'desktop-04-results.png'], ['noResults', 'desktop-05-no-results.png'], ['partial', 'desktop-06-partial-results.png'], ['failure', 'desktop-07-failure.png']]
          : spec.name === 'mobile-390'
            ? [['empty', 'mobile-390-02-empty.png'], ['loading', 'mobile-390-03-loading.png'], ['results', 'mobile-390-04-results.png'], ['noResults', 'mobile-390-05-no-results.png'], ['partial', 'mobile-390-06-partial.png'], ['failure', 'mobile-390-07-failure.png']]
            : [['empty', 'mobile-320-02-empty.png'], ['results', 'mobile-320-03-results.png'], ['noResults', 'mobile-320-04-no-results.png'], ['partial', 'mobile-320-05-partial.png'], ['failure', 'mobile-320-06-failure.png']];

        for (const [kind, file] of states) {
          await page.evaluate('window.__searchProto.mount(' + JSON.stringify(kind) + ')');
          await settle(page, 420);
          const metrics = await snap(page, spec.name, file, kind);
          check(file + ' no page overflow', !metrics.pageOverflowX, 'scrollWidth=' + metrics.pageScrollWidth);
          check(file + ' no dialog overflow', !metrics.dialogOverflowX && !metrics.bodyOverflowX && !metrics.listOverflowX, JSON.stringify({ dialog: metrics.dialogOverflowX, body: metrics.bodyOverflowX, list: metrics.listOverflowX }));
          check(file + ' dialog inside viewport', metrics.dialog.x >= 0 && metrics.dialog.y >= 0 && metrics.dialog.right <= spec.width && metrics.dialog.bottom <= spec.height, JSON.stringify(metrics.dialog));
          if (spec.name === 'desktop') {
            check(file + ' desktop dialog width 720', metrics.dialog.width === 720, metrics.dialog.width);
            if (kind === 'results' || kind === 'partial') check(file + ' desktop keyboard hint visible', metrics.footerDisplay !== 'none' && metrics.text.indexOf('↑↓ 选择 · Enter 打开 · Esc 关闭') >= 0, metrics.footerDisplay);
            else check(file + ' no keyboard hint without results', metrics.footerDisplay === null, metrics.footerDisplay);
          } else {
            check(file + ' mobile fullscreen sheet', metrics.dialog.x === 0 && metrics.dialog.y === 0 && metrics.dialog.width === spec.width && metrics.dialog.height === spec.height, JSON.stringify(metrics.dialog));
            check(file + ' touch close target >=44', metrics.close.width >= 44 && metrics.close.height >= 44, JSON.stringify(metrics.close));
            check(file + ' input font 16px', metrics.inputFontSize === '16px', metrics.inputFontSize);
            if (kind === 'results' || kind === 'partial') check(file + ' no mobile keyboard hint', metrics.footerDisplay === 'none', metrics.footerDisplay);
            else check(file + ' footer absent without results', metrics.footerDisplay === null, metrics.footerDisplay);
          }
        }

        if (spec.name === 'desktop') {
          await page.evaluate('document.documentElement.dataset.theme = "dark"');
          await sleep(250);
          await page.evaluate('window.__searchProto.mount("results")');
          await settle(page, 420);
          await snap(page, spec.name, 'desktop-08-results-dark.png', 'results-dark');
          await page.evaluate('delete document.documentElement.dataset.theme');
          await sleep(150);
        }

        // 文案与关键结构断言：以渲染后的 DOM 文本为准，防止原型与文案清单不一致。
        const textChecks = await page.evaluate(['(function () {',
          'var out = {};',
          'window.__searchProto.mount("results");',
          'out.results = document.querySelector(".search-dialog").innerText;',
          'out.ariaLabels = Array.prototype.map.call(document.querySelectorAll(".search-item"), function (a) { return a.getAttribute("aria-label"); });',
          'out.marks = Array.prototype.map.call(document.querySelectorAll(".search-item mark"), function (m) { return m.textContent; });',
          'out.active = document.querySelector("#search-input").getAttribute("aria-activedescendant");',
          'out.selected = document.querySelector("[role=option][aria-selected=true]").getAttribute("aria-label");',
          'out.roles = { input: document.querySelector("#search-input").getAttribute("role"), results: document.querySelector("#search-results").getAttribute("role"), summary: document.querySelector(".search-summary").getAttribute("role") };',
          'out.live = document.querySelector(".search-summary").getAttribute("aria-live");',
          'out.icons = Array.prototype.map.call(document.querySelectorAll(".search-dialog [data-icon]"), function (n) { return n.getAttribute("data-icon"); });',
          'window.__searchProto.mount("partial");',
          'out.partial = document.querySelector(".search-dialog").innerText;',
          'window.__searchProto.mount("empty");',
          'out.empty = document.querySelector(".search-dialog").innerText;',
          'window.__searchProto.mount("loading");',
          'out.loading = document.querySelector(".search-dialog").innerText;',
          'window.__searchProto.mount("noResults");',
          'out.noResults = document.querySelector(".search-dialog").innerText;',
          'window.__searchProto.mount("failure");',
          'out.failure = document.querySelector(".search-dialog").innerText;',
          'out.failureRole = document.querySelector(".search-state-error").getAttribute("role");',
          'out.retry = document.querySelector(".search-retry").innerText.trim();',
          'window.__searchProto.dismiss();',
          'return out;',
        '})()'].join('\n'));
        if (spec.name === 'desktop') {
          check('copy: scope line', textChecks.results.indexOf('当前目录 · 跳过隐藏/生成目录、二进制、超大文件与压缩包内部') >= 0, null);
          check('copy: empty hint', textChecks.empty.indexOf('输入关键词，搜索文件名和文件内容。') >= 0, null);
          check('copy: loading', textChecks.loading.indexOf('正在搜索…') >= 0, null);
          check('copy: no results', textChecks.noResults.indexOf('没有找到匹配的文件或内容。') >= 0, null);
          check('copy: failure + retry', textChecks.failure.indexOf('搜索失败，请重试。') >= 0 && textChecks.retry === '重试' && textChecks.failureRole === 'alert', textChecks.retry);
          check('copy: results summary', textChecks.results.indexOf('找到 5 个文件') >= 0, null);
          check('copy: more label', textChecks.results.indexOf('仅显示前 3 行') >= 0, null);
          check('copy: partial summary', textChecks.partial.indexOf('显示 12 个文件，结果可能不完整') >= 0, null);
          check('copy: partial notice', textChecks.partial.indexOf('搜索范围较大。请换一个更具体的关键词。') >= 0, null);
          check('copy: keyboard hint', textChecks.results.indexOf('↑↓ 选择 · Enter 打开 · Esc 关闭') >= 0, null);
          check('aria: link names', textChecks.ariaLabels.indexOf('打开 docs/搜索使用说明.md') >= 0 && textChecks.ariaLabels.indexOf('打开 docs/搜索使用说明.md 第 3 行') >= 0, JSON.stringify(textChecks.ariaLabels));
          check('aria: combobox/listbox/status', textChecks.roles.input === 'combobox' && textChecks.roles.results === 'listbox' && textChecks.roles.summary === 'status' && textChecks.live === 'polite', JSON.stringify(textChecks.roles));
          check('aria: active descendant matches selection', textChecks.active === 'search-opt-1' && textChecks.selected === '打开 docs/搜索使用说明.md', textChecks.active + ' / ' + textChecks.selected);
          check('highlight: marks rendered', textChecks.marks.indexOf('搜索') >= 0 && textChecks.marks.every((m) => m === '搜索'), JSON.stringify(textChecks.marks));
          check('icons: only existing subset icons', ['search', 'close', 'draft', 'info', 'error', 'refresh'].indexOf(textChecks.icons[0]) >= 0 && textChecks.icons.every((n) => ['search', 'close', 'draft', 'info', 'error', 'refresh'].indexOf(n) >= 0), JSON.stringify(Array.from(new Set(textChecks.icons))));
          records.push({ viewportName: spec.name, state: 'copy-assertions', textChecks });
        }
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
await writeFile(join(outDir, 'layout-check.json'), JSON.stringify({ generatedAt: new Date().toISOString(), checks, records }, null, 2) + '\n', 'utf8');
console.log('prototype screenshots written: ' + records.filter((r) => r.file).length + ' PNG');
console.log('checks: ' + checks.length + ' passed, ' + failed.length + ' failed');
for (const item of checks) console.log((item.pass ? 'PASS ' : 'FAIL ') + item.name + (item.detail && item.pass === false ? ' :: ' + item.detail : ''));
if (failed.length) process.exitCode = 1;
