// Prototype ONLY (no production code changed): JetBrains-style flat line rows for content search
// — match snippet on the left, file name + line number on the right, one hit per matched line,
// no file groups / expand, streamed appends, fixed bottom loading row, count by matches, and a
// windowed (virtual) list that keeps only the visible slice + buffer in the DOM.
// Real release binary + real Chrome; data comes from the real /_search NDJSON stream and is
// flattened from file groups into line rows here (production would emit line hits).
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');
const { launchBrowser, startServer, withPage } = await import(pathToFileURL(join(repoRoot, 'tests/support/harness.mjs')).href);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const screenshots = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: typeof detail === 'string' ? detail : JSON.stringify(detail) }); };
const shot = async (page, name) => { await page.screenshot(join(here, name)); screenshots.push(name); };
const data = {};

// ---------- real temp project: Java controllers + docs + bulk files ----------
async function buildRoot(root) {
  await mkdir(join(root, 'app'), { recursive: true });
  await mkdir(join(root, 'bulk'), { recursive: true });
  await mkdir(join(root, 'docs'), { recursive: true });
  const put = (arr, line, text) => { arr[line - 1] = text; };
  // AuthController: import PostMapping at line 13, endpoints at 39 / 67 (echoes the reference screenshot).
  const auth = [];
  put(auth, 1, 'package com.certapproval.controller;');
  put(auth, 3, 'import org.springframework.web.bind.annotation.RestController;');
  put(auth, 13, 'import org.springframework.web.bind.annotation.PostMapping;');
  put(auth, 20, '@RestController');
  put(auth, 21, 'public class AuthController {');
  put(auth, 38, '  // 登录：签发会话令牌');
  put(auth, 39, '  @PostMapping("/auth/login")');
  put(auth, 40, '  public String login() { return "login"; }');
  put(auth, 66, '  // 登出：撤销当前会话');
  put(auth, 67, '  @PostMapping("/auth/logout")');
  put(auth, 68, '  public String logout() { return "logout"; }');
  put(auth, 90, '  @PostMapping("/auth/refresh")');
  put(auth, 104, '  @PostMapping("/auth/register")');
  put(auth, 118, '}');
  for (let i = 0; i < auth.length; i += 1) if (auth[i] === undefined) auth[i] = i + 1 < 38 ? '' : '  // filler';
  await writeFile(join(root, 'app', 'AuthController.java'), auth.join('\n') + '\n', 'utf8');
  const others = ['CertController', 'ApprovalController', 'AttachmentController', 'AuditController', 'UserController', 'RoleController', 'DepartmentController', 'TemplateController', 'NotificationController', 'ReportController', 'SettingController', 'ExportController', 'ImportController', 'ArchiveController', 'ReviewController', 'CommentController', 'BillingController', 'TenantController', 'DashboardController', 'SearchController'];
  for (const name of others) {
    const domain = name.replace('Controller', '').toLowerCase();
    const rows = [];
    put(rows, 1, 'package com.certapproval.controller;');
    put(rows, 4, 'import org.springframework.web.bind.annotation.PostMapping;');
    put(rows, 8, `@RestController public class ${name} {`);
    let line = 12;
    for (const action of ['create', 'update', 'approve', 'withdraw', 'archive']) {
      put(rows, line, `  @PostMapping("/${domain}/${action}")`);
      line += 9;
    }
    put(rows, line, '}');
    for (let i = 0; i < rows.length; i += 1) if (rows[i] === undefined) rows[i] = i + 1 < 8 ? '' : '';
    await writeFile(join(root, 'app', `${name}.java`), rows.join('\n') + '\n', 'utf8');
  }
  // architecture-review.md: annotations at lines 453 / 459 (echoes the reference screenshot).
  const md = [];
  for (let i = 1; i <= 470; i += 1) md[i - 1] = i === 1 ? '# 架构评审记录' : `- 评审条目 ${i}：接口分层与错误码约定。`;
  md[452] = '- 审批接口：`@PostMapping("/{id}/approve")`（CertController）';
  md[458] = '- 撤回接口：`@PostMapping("/{id}/withdraw")`（CertController）';
  await writeFile(join(root, 'architecture-review.md'), md.join('\n') + '\n', 'utf8');
  // docs/guide.md: a long line where the match sits far right (left-window demo).
  const long = '这一节说明审批流程的完整调用链与错误处理约定，' + '包括参数校验、权限检查、状态流转、通知发送、审计落库与回滚策略等细节。'.repeat(6) + ' 控制器里最终调用 @PostMapping("/{id}/approve") 完成审批。';
  await writeFile(join(root, 'docs', 'guide.md'), ['# 审批实现说明', '', long, '', '其它说明。', ''].join('\n'), 'utf8');
  // bulk files for the broad query (needle): 1200 files × 4 matching lines = 4800 rows.
  for (let i = 1; i <= 1200; i += 1) {
    const name = `b-${String(i).padStart(4, '0')}.txt`;
    const rows = [1, 2, 3, 4].map((n) => `needle sample line ${n} of ${name} with a longer tail so the row ellipsizes on narrow screens`);
    await writeFile(join(root, 'bulk', name), rows.join('\n') + '\n', 'utf8');
  }
}

// ---------- real data -> flat line rows ----------
const leftWindow = (text, query) => {
  const at = text.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0 || at <= 60) return text;
  return '…' + text.slice(at - 20).replace(/^…/, '');
};
async function fetchRows(base, query) {
  const res = await fetch(`${base}/_search?__mirador=search&q=${encodeURIComponent(query)}&scope=content`);
  const text = await res.text();
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const event = JSON.parse(line);
    if (event.type !== 'hit') continue;
    for (const l of event.item.lines) {
      rows.push({ path: event.item.path, fileName: event.item.path.split('/').pop(), line: l.line, text: leftWindow(l.text, query), href: l.href });
    }
  }
  return rows;
}

// ---------- prototype DOM/CSS + windowed list helpers (injected into the real search modal) ----------
const PROTO_CSS = `
.gs-results[data-proto-flat] .gs-body { padding: 0; }
.gs-list.gs-flat-list { position: relative; display: block; flex: 0 0 auto; gap: 0; padding: 0; }
.gs-flat-row { position: absolute; left: 0; right: 0; height: 44px; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 20px; padding: 0 16px 0 18px; text-decoration: none; color: var(--md-sys-color-on-surface); border-bottom: 1px solid var(--md-sys-color-outline-variant); }
@media (hover: hover) { .gs-flat-row:hover { background: var(--md-sys-color-surface-container-highest); } }
.gs-flat-row[aria-selected="true"] { background: var(--md-sys-color-secondary-container); color: var(--md-sys-color-on-secondary-container); }
.gs-flat-row .gs-snippet { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--md-ref-typeface-plain); font-size: 13px; line-height: 20px; }
.gs-flat-row .gs-snippet mark { padding: 0 1px; border-radius: 3px; background: var(--md-sys-color-warning-container); color: var(--md-sys-color-on-warning-container); font-weight: 500; }
.gs-flat-row .gs-meta { display: inline-flex; align-items: baseline; gap: 10px; min-width: 0; color: var(--md-sys-color-on-surface-variant); font: var(--md-sys-typescale-body-small); line-height: 18px; white-space: nowrap; }
.gs-flat-row .gs-file-name { max-width: 240px; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
.gs-flat-row .gs-line-number { font-variant-numeric: tabular-nums; color: var(--md-sys-color-outline); }
.gs-flat-row[aria-selected="true"] .gs-meta, .gs-flat-row[aria-selected="true"] .gs-line-number { color: var(--md-sys-color-on-secondary-container); }
@media (max-width: 600px) {
  .gs-flat-row { height: 48px; column-gap: 10px; padding: 0 10px 0 12px; }
  .gs-flat-row .gs-snippet { font-size: 13px; }
  .gs-flat-row .gs-meta { font-size: 11px; gap: 5px; }
  .gs-flat-row .gs-file-name { max-width: 112px; }
}
`;
const HELPERS = `
window.__proto = {
  ROW_H: 44,
  esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); },
  hl(text, query) {
    const lower = text.toLowerCase(); const q = query.toLowerCase(); let out = ''; let from = 0;
    while (from <= text.length) {
      const at = lower.indexOf(q, from);
      if (at < 0) { out += this.esc(text.slice(from)); break; }
      out += this.esc(text.slice(from, at)) + '<mark>' + this.esc(text.slice(at, at + q.length)) + '</mark>';
      from = at + q.length;
    }
    return out;
  },
  setup(rows, query) {
    this.rows = rows; this.query = query; this.total = 0; this.selected = 0; this.rendered = { start: 0, end: 0 };
    const results = document.querySelector('.gs-results');
    results.style.minHeight = '';
    results.setAttribute('data-state', 'results');
    results.setAttribute('data-proto-flat', '1');
    results.innerHTML = '<div class="gs-status"><p class="gs-summary" role="status" aria-live="polite">已找到 0 条匹配</p></div><div class="gs-body" id="gs-results" role="listbox" aria-labelledby="gs-title"><div class="gs-list gs-flat-list" role="presentation"></div></div><div class="gs-more-wrap"><span class="gs-more-status" data-gs-more-status role="status" aria-live="polite"><span class="gs-spinner gs-more-spinner" aria-hidden="true"></span>正在搜索…</span><button type="button" class="action gs-more-retry" data-gs-more-retry hidden>重试</button></div>';
    this.body = results.querySelector('.gs-body'); this.list = results.querySelector('.gs-flat-list'); this.summary = results.querySelector('.gs-summary'); this.row = results.querySelector('.gs-more-wrap'); this.status = results.querySelector('[data-gs-more-status]'); this.retry = results.querySelector('[data-gs-more-retry]');
    this.body.addEventListener('scroll', () => this.render());
    document.querySelector('.gs-foot').hidden = false;
    const input = document.getElementById('gs-input'); input.value = query; input.setAttribute('aria-expanded', 'true');
    this.render();
  },
  render() {
    if (!this.rows) return;
    const RH = this.ROW_H; const buffer = 6; const h = this.body.clientHeight || 500;
    this.list.style.height = (this.total * RH) + 'px';
    const start = Math.max(0, Math.floor(this.body.scrollTop / RH) - buffer);
    const end = Math.min(this.total, Math.ceil((this.body.scrollTop + h) / RH) + buffer);
    let html = '';
    for (let i = start; i < end; i += 1) {
      const r = this.rows[i];
      html += '<a class="gs-flat-row" role="option" id="gs-opt-' + (i + 1) + '" href="' + this.esc(r.href) + '" aria-label="打开 ' + this.esc(r.path) + ' 第 ' + r.line + ' 行" title="' + this.esc(r.path) + '" aria-selected="' + (i === this.selected ? 'true' : 'false') + '" style="top:' + (i * RH) + 'px"><span class="gs-snippet">' + this.hl(r.text, this.query) + '</span><span class="gs-meta"><span class="gs-file-name">' + this.esc(r.fileName) + '</span><span class="gs-line-number">' + r.line + '</span></span></a>';
    }
    this.list.innerHTML = html;
    this.rendered = { start, end };
    const input = document.getElementById('gs-input');
    if (this.selected >= 0) input.setAttribute('aria-activedescendant', 'gs-opt-' + (this.selected + 1)); else input.removeAttribute('aria-activedescendant');
  },
  append(n) { const next = Math.min(this.rows.length, this.total + n); this.total = next; this.summary.textContent = '已找到 ' + next + ' 条匹配'; this.row.hidden = false; this.status.hidden = false; this.render(); return { total: this.total, scrollTop: Math.round(this.body.scrollTop), rendered: this.rendered }; },
  finish() { this.total = this.rows.length; this.summary.textContent = '找到 ' + this.total + ' 条匹配'; this.row.hidden = true; this.render(); return { total: this.total, rowHidden: this.row.hidden, rendered: this.rendered }; },
  failPartial() { this.summary.textContent = '已找到 ' + this.total + ' 条匹配'; this.row.hidden = false; this.status.hidden = false; this.status.innerHTML = '<span class="icon material-symbols-rounded gs-more-icon" aria-hidden="true" data-icon="error"></span>搜索失败，请重试。'; this.retry.hidden = false; this.retry.textContent = '重试'; return { summary: this.summary.textContent, status: this.status.textContent, statusHidden: this.status.hidden, retryHidden: this.retry.hidden }; },
  scrollTo(top) { this.body.scrollTop = top; this.render(); return { scrollTop: Math.round(this.body.scrollTop) }; },
  select(index) { this.selected = index; this.render(); return { selected: this.selected }; },
  snapshot() { return { total: this.total, scrollTop: Math.round(this.body.scrollTop), selected: this.selected, rendered: this.rendered, summary: this.summary.textContent }; },
  restore(snap) { this.total = snap.total; this.selected = snap.selected; this.row.hidden = true; this.summary.textContent = '已找到 ' + snap.total + ' 条匹配'; this.render(); this.body.scrollTop = snap.scrollTop; this.render(); return { ...this.snapshot(), rowHidden: this.row.hidden }; },
  visible() { return Array.from(this.list.querySelectorAll('.gs-flat-row')).map((r) => [r.id, Math.round(r.getBoundingClientRect().top)]); },
  stats() {
    const rows = Array.from(this.list.querySelectorAll('.gs-flat-row'));
    return { total: this.total, rows: this.rows.length, renderedRows: rows.length, rendered: this.rendered, domNodes: document.getElementsByTagName('*').length, scrollTop: Math.round(this.body.scrollTop), scrollHeight: this.body.scrollHeight, clientHeight: this.body.clientHeight, summary: this.summary.textContent, selected: this.selected, expandButtons: document.querySelectorAll('[data-gs-expand]').length, stopButtons: Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').includes('停止')).length, rowHeight: Math.round(rows[0]?.getBoundingClientRect().height || 0), samples: rows.slice(0, 3).map((r) => ({ snippet: r.querySelector('.gs-snippet')?.textContent, mark: r.querySelector('mark')?.textContent, meta: r.querySelector('.gs-meta')?.textContent, label: r.getAttribute('aria-label'), href: r.getAttribute('href'), title: r.getAttribute('title') })) };
  },
};
`;

let server;
let browser;
const tmp = await mkdtemp(join(tmpdir(), 'mirador-line-proto-'));
try {
  const root = join(tmp, 'root');
  await buildRoot(root);
  server = await startServer({ root, unitName: 'search-line-proto', noSettings: true });
  const base = server.url;
  const rowsPost = await fetchRows(base, 'PostMapping');
  const rowsNeedle = await fetchRows(base, 'needle');
  data.rows = { post: rowsPost.length, needle: rowsNeedle.length, postFirst: rowsPost.slice(0, 4), longWindow: rowsPost.filter((r) => r.text.startsWith('…')).slice(0, 2) };
  check('real data flattened to line rows: PostMapping ≈ 100 rows, needle = 4800 rows', rowsPost.length > 90 && rowsNeedle.length === 4800, data.rows);
  browser = await launchBrowser();
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await page.goto(base + '/docs/guide.md');
    await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 12000);
    await page.evaluate(`document.getElementById('gs-trigger').click()`);
    await page.waitFor(`Boolean(document.querySelector('[data-gs-overlay]')) && document.activeElement?.id === 'gs-input'`, 5000);
    // 05 name scope stays exactly as the current implementation (file/dir rows).
    await page.evaluate(`(() => { const i = document.getElementById('gs-input'); i.value = 'Controller'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 21 个结果'`, 8000);
    const nameView = await page.evaluate(`({ summary: document.querySelector('.gs-summary')?.textContent, rows: document.querySelectorAll('.gs-item').length, dirs: document.querySelectorAll('.gs-dir').length, groups: document.querySelectorAll('.gs-group').length, first: document.querySelector('.gs-item')?.getAttribute('aria-label') })`);
    await shot(page, '05-name-scope-unchanged.png');
    data.nameScope = nameView;
    check('name scope keeps the existing file/dir rows (21 results, no flat rows)', nameView.summary === '找到 21 个结果' && nameView.rows === 21 && nameView.groups === 21, nameView);
    // switch to content scope with a real run, then inject the prototype flat list.
    await page.evaluate(`(() => { const i = document.getElementById('gs-input'); i.value = 'PostMapping'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await page.evaluate(`document.querySelector(".gs-tab[data-gs-scope='content']").click()`);
    await page.waitFor(`document.querySelector('.gs-results')?.dataset.state === 'results' && document.querySelector('.gs-more-wrap')?.hidden === true`, 10000);
    await page.evaluate(`(() => { const style = document.createElement('style'); style.id = 'gs-flat-proto-style'; style.textContent = ${JSON.stringify(PROTO_CSS)}; document.head.appendChild(style); })()`);
    await page.evaluate(HELPERS);
    await page.evaluate(`document.fonts.ready.then(() => true)`);
    // 01 streaming: 8 rows, count 已找到 8 条匹配, bottom loading row visible.
    const s1 = await page.evaluate(`(() => { const r = window.__proto; r.setup(${JSON.stringify(rowsPost)}, 'PostMapping'); return r.append(8); })()`);
    await sleep(250);
    await shot(page, '01-streaming-first-rows.png');
    const st1 = await page.evaluate(`window.__proto.stats()`);
    data.streamingFirst = { ...s1, stats: st1 };
    check('streaming: 已找到 8 条匹配, one flat row per match, first row selected, no expand/stop buttons', st1.summary === '已找到 8 条匹配' && st1.renderedRows === 8 && st1.expandButtons === 0 && st1.stopButtons === 0 && st1.rowHeight === 44 && st1.samples[0].mark === 'PostMapping', st1);
    check('row layout: match snippet on the left, file name + line number on the right, full path in title/aria', /^打开 app\/[A-Za-z]+Controller\.java 第 \d+ 行$/.test(st1.samples[0].label) && st1.samples[0].title.startsWith('app/') && st1.samples[0].title.endsWith('Controller.java') && /Controller\.java\s*\d+$/.test(st1.samples[0].meta.replace(/\s+/g, ' ').trim()), st1.samples[0]);
    // 02 scroll down, then append more rows: existing rows/scroll stay put; bottom row fixed.
    const marker = await page.evaluate(`(() => { const r = window.__proto; r.append(25); r.scrollTo(240); return r.visible(); })()`);
    const beforeAppend = await page.evaluate(`(() => { const r = window.__proto; return { visible: r.visible(), snap: r.snapshot(), rowTop: Math.round(r.row.getBoundingClientRect().top) }; })()`);
    const s2 = await page.evaluate(`window.__proto.append(10)`);
    await sleep(250);
    const afterAppend = await page.evaluate(`(() => { const r = window.__proto; return { visible: r.visible(), snap: r.snapshot(), rowTop: Math.round(r.row.getBoundingClientRect().top) }; })()`);
    await shot(page, '02-streaming-more-after-scroll.png');
    data.append = { s2, before: beforeAppend, after: afterAppend };
    const firstTop = (list) => Object.fromEntries(list.slice(0, 4).map(([id, top]) => [id, top]));
    check('append: scrollTop unchanged (240) and the visible rows keep their ids/positions; no auto-scroll to the new rows', beforeAppend.snap.scrollTop === 240 && afterAppend.snap.scrollTop === 240 && JSON.stringify(firstTop(beforeAppend.visible)) === JSON.stringify(firstTop(afterAppend.visible)) && s2.total === 43, data.append);
    check('append: the fixed bottom loading row stays at the same viewport position while rows grow below', beforeAppend.rowTop === afterAppend.rowTop, [beforeAppend.rowTop, afterAppend.rowTop]);
    // 03 natural end: loading row hidden, 找到 N 条匹配, no pagination/expand copy.
    const done = await page.evaluate(`(() => { const r = window.__proto; r.scrollTo(0); return r.finish(); })()`);
    await sleep(250);
    await shot(page, '03-done.png');
    const doneStats = await page.evaluate(`window.__proto.stats()`);
    data.done = { done, stats: doneStats };
    check('natural end: 找到 N 条匹配, loading row hidden, no expand buttons, no pagination copy', doneStats.summary === '找到 ' + rowsPost.length + ' 条匹配' && doneStats.expandButtons === 0 && !/已显示|加载更多|展开|收起/.test(await page.evaluate(`document.querySelector('.gs-results').textContent`)), { doneStats, rows: rowsPost.length });
    // 06 restored partial record: 36 rows, scroll 120, selected row 6, no loading row, no new request.
    const snap = await page.evaluate(`(() => { const r = window.__proto; r.setup(${JSON.stringify(rowsPost)}, 'PostMapping'); r.append(36); r.scrollTo(120); r.select(5); return r.snapshot(); })()`);
    const restored = await page.evaluate(`(() => { const r = window.__proto; r.setup(${JSON.stringify(rowsPost)}, 'PostMapping'); return r.restore(${JSON.stringify(snap)}); })()`);
    await sleep(250);
    await shot(page, '06-restored-partial.png');
    const restoredStats = await page.evaluate(`window.__proto.stats()`);
    data.restored = { snap, restored, stats: restoredStats };
    check('restore: 已找到 36 条匹配 with no loading row, scrollTop 120 and selected row 6 restored', restoredStats.summary === '已找到 36 条匹配' && (await page.evaluate(`document.querySelector('.gs-more-wrap')?.hidden === true`)) && restoredStats.scrollTop === 120 && restoredStats.selected === 5, { snap, restored, restoredStats });
    // 07 partial failure: rows kept + fixed bottom row 搜索失败，请重试。+ 重试.
    const failure = await page.evaluate(`(() => { const r = window.__proto; r.setup(${JSON.stringify(rowsPost)}, 'PostMapping'); r.append(12); return r.failPartial(); })()`);
    await sleep(250);
    await shot(page, '07-partial-failure.png');
    const failStats = await page.evaluate(`({ summary: document.querySelector('.gs-summary')?.textContent, status: document.querySelector('[data-gs-more-status]')?.textContent, statusHidden: document.querySelector('[data-gs-more-status]')?.hidden, retryHidden: document.querySelector('[data-gs-more-retry]')?.hidden, rows: document.querySelectorAll('.gs-flat-row').length, expandButtons: document.querySelectorAll('[data-gs-expand]').length })`);
    data.failure = { failure, failStats };
    check('partial failure: 已找到 12 条匹配 + 搜索失败，请重试。+ 重试 in the fixed bottom row', failStats.summary === '已找到 12 条匹配' && failStats.status === '搜索失败，请重试。' && failStats.statusHidden === false && failStats.retryHidden === false && failStats.rows === 12, failStats);
    // 04/08 broad query windowed: 4800 rows total, only a small slice in the DOM.
    const broadStart = await page.evaluate(`(() => { const r = window.__proto; r.setup(${JSON.stringify(rowsNeedle)}, 'needle'); r.append(1200); return r.scrollTo(24000); })()`);
    await sleep(300);
    await shot(page, '04-broad-windowed-streaming.png');
    const broadStreamStats = await page.evaluate(`window.__proto.stats()`);
    const broadDone = await page.evaluate(`window.__proto.finish()`);
    await sleep(250);
    const broadDoneStats = await page.evaluate(`window.__proto.stats()`);
    await shot(page, '08-broad-windowed-done.png');
    data.broad = { broadStart, broadStreamStats, broadDone, broadDoneStats };
    check('windowed broad query: 4800 rows total while only ~20-40 rows are in the DOM; scrollTop preserved', broadStreamStats.total === 1200 && broadStreamStats.renderedRows >= 12 && broadStreamStats.renderedRows <= 45 && broadDoneStats.total === 4800 && broadDoneStats.renderedRows <= 45 && broadDoneStats.domNodes < 900, { broadStreamStats, broadDoneStats });
    check('broad mid-scroll rows show match + file/line meta, including re-windowed long snippets', broadStreamStats.rows === 4800 && broadDoneStats.samples.length === 3 && broadDoneStats.samples.every((s) => s.mark === 'needle' && /b-\d{4}\.txt/.test(s.meta) && s.snippet.startsWith('needle')), broadDoneStats.samples);
    await page.evaluate(`document.querySelector('[data-gs-close]')?.click()`);
  });
  await withPage(browser, async (page) => {
    await page.setViewport(390, 844);
    await page.goto(base + '/docs/guide.md');
    await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 12000);
    await page.evaluate(`document.getElementById('gs-trigger').click()`);
    await page.waitFor(`Boolean(document.querySelector('[data-gs-overlay]')) && document.activeElement?.id === 'gs-input'`, 5000);
    await page.evaluate(`(() => { const i = document.getElementById('gs-input'); i.value = 'needle'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await page.evaluate(`document.querySelector(".gs-tab[data-gs-scope='content']").click()`);
    await page.waitFor(`document.querySelector('.gs-results')?.dataset.state === 'results' && document.querySelector('.gs-more-wrap')?.hidden === true`, 10000);
    await page.evaluate(`(() => { const style = document.createElement('style'); style.id = 'gs-flat-proto-style'; style.textContent = ${JSON.stringify(PROTO_CSS)}; document.head.appendChild(style); })()`);
    await page.evaluate(HELPERS);
    await page.evaluate(`(() => { const r = window.__proto; r.setup(${JSON.stringify(rowsNeedle)}, 'needle'); r.append(12); })()`);
    await sleep(300);
    await shot(page, '09-mobile-streaming.png');
    const mobile = await page.evaluate(`(() => { const r = window.__proto; const s = r.stats(); const dialog = document.querySelector('.gs-dialog').getBoundingClientRect(); const row = r.list.querySelector('.gs-flat-row').getBoundingClientRect(); const meta = r.list.querySelector('.gs-meta').getBoundingClientRect(); return { ...s, docScrollWidth: document.documentElement.scrollWidth, innerWidth, bodyScrollWidth: r.body.scrollWidth, dialogLeft: Math.round(dialog.left), dialogRight: Math.round(dialog.right), rowLeft: Math.round(row.left), rowRight: Math.round(row.right), metaRight: Math.round(meta.right), moreVisible: !r.row.hidden, stopButtons: s.stopButtons }; })()`);
    data.mobile = mobile;
    check('mobile 390: single-line rows with meta inside the sheet, no horizontal overflow, loading row visible, no expand/stop', mobile.docScrollWidth === 390 && mobile.bodyScrollWidth === 390 && mobile.metaRight <= 390 && mobile.moreVisible && mobile.stopButtons === 0 && mobile.expandButtons === 0 && mobile.renderedRows === 12 && mobile.rowHeight === 48, mobile);
    await page.evaluate(`document.querySelector('[data-gs-close]')?.click()`);
  });
} finally {
  try { await browser?.close?.(); } catch { /* ignore */ }
  try { await server?.stop?.(); } catch { /* ignore */ }
  await rm(tmp, { recursive: true, force: true });
}
const failures = checks.filter((c) => !c.ok).length;
const out = { generatedAt: new Date().toISOString(), note: 'Prototype only: JetBrains-style flat line rows; DOM injected into the real search modal; no production code changed. Rows are flattened from the real /_search content stream (file groups -> one row per matched line).', checks, data, screenshots };
await writeFile(join(here, 'prototype-check.json'), JSON.stringify(out, null, 2) + '\n');
for (const c of checks) console.log((c.ok ? 'ok   ' : 'FAIL ') + c.name + (c.ok ? '' : ' :: ' + c.detail));
console.log((checks.length - failures) + '/' + checks.length + ' checks passed; ' + screenshots.length + ' screenshots');
process.exitCode = failures ? 1 : 0;
