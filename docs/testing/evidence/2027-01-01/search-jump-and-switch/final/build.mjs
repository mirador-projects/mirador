// Final evidence: unified match-range jump + scope-switch stability (BRW-10/12, SRC-01/02).
// Real release binary + real Chrome, temp root generated here; no DOM injection.
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../../../..');
const { launchBrowser, startServer, withPage } = await import(pathToFileURL(join(repoRoot, 'tests/support/harness.mjs')).href);
const checks = [];
const screenshots = [];
let failures = 0;
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: String(detail) }); if (!ok) failures += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = await mkdtemp(join(tmpdir(), 'mirador-search-evidence-'));
const root = join(tmp, 'root');
await cp(join(repoRoot, 'tests/fixtures/browse/search/BRW-12/root'), root, { recursive: true });
const matchAt = 39819;
const rule = '.source-target-line{position:absolute;left:0;right:0;height:21px;background:var(--mark);pointer-events:none;z-index:0}';
const prefix = ':root{' + 'a'.repeat(matchAt - ':root{'.length);
const line4 = prefix + rule + 'b'.repeat(223279 - prefix.length - rule.length);
const fontLines = [1, 2, 3].map((n) => '@font-face{font-family:"Roboto ' + n + '";src:url("data:font/woff2;base64,' + 'A'.repeat(50000) + '");}');
const rest = Array.from({ length: 12 }, (_, i) => '.filler-' + i + '{color:#123456;margin:' + i + 'px}');
await writeFile(join(root, 'offline-artifact.css'), [...fontLines, line4, ...rest].join('\n') + '\n', 'utf8');
const server = await startServer({ root, unitName: 'range-switch-evidence', noSettings: true });
const browser = await launchBrowser();
const shot = async (page, name) => { await page.screenshot(join(here, name)); screenshots.push(name); };
async function realClick(page, selector) {
  const p = await page.evaluate('(() => { const el = document.querySelector(' + JSON.stringify(selector) + '); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
  if (!p) throw new Error('missing ' + selector);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 });
}
const typeQuery = (page, value) => page.evaluate('(() => { const i = document.getElementById("gs-input"); i.value = ' + JSON.stringify(value) + '; i.dispatchEvent(new Event("input", { bubbles: true })); })()');
async function openSearch(page, path) {
  await page.goto(server.url + path);
  await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 10000);
  await realClick(page, '#gs-trigger');
  await page.waitFor(`Boolean(document.querySelector('[data-gs-overlay]')) && document.activeElement?.id === 'gs-input'`, 4000);
  await sleep(450);
}
async function contentSearch(page, query, summary) {
  await realClick(page, ".gs-tab[data-gs-scope='content']");
  await typeQuery(page, query);
  await page.waitFor(`document.querySelector('.gs-results')?.dataset.state === 'results' && document.querySelector('.gs-summary')?.textContent === ${JSON.stringify(summary)}`, 8000);
  await sleep(350);
}
const data = {};
try {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    // ---------- 1) long minified line: search hit carries the match range; click jumps to it ----------
    await openSearch(page, '/notes.md');
    await contentSearch(page, '.source-target-line', '找到 1 个文件');
    const group = await page.evaluate(`(() => { const g = document.querySelector('.gs-group'); const line = g?.querySelector('.gs-line'); return g ? { label: g.getAttribute('aria-label'), lineNo: line?.querySelector('.gs-line-no')?.textContent || '', snippetLen: line?.querySelector('.gs-line-text')?.textContent?.length || 0, href: line?.getAttribute('href') || '' } : null; })()`);
    data.longResult = group;
    await shot(page, '01-search-result.png');
    await page.evaluate(`document.querySelector('.gs-group .gs-line').click()`);
    await page.waitFor(`location.pathname === '/offline-artifact.css'`, 8000);
    await page.waitFor(`document.querySelectorAll('.source-target-match').length === 1`, 6000);
    await page.waitFor(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const m = document.querySelector('.source-target-match')?.getBoundingClientRect(); return Boolean(m) && m.top >= card.top && m.bottom <= card.bottom; })()`, 5000);
    await sleep(400);
    const long = await page.evaluate(`(() => {
      const card = document.querySelector('.content-card'); const c = card.getBoundingClientRect();
      const anchor = document.getElementById('L4'); const a = anchor.getBoundingClientRect();
      const band = document.querySelector('.source-target-line')?.getBoundingClientRect();
      const mark = document.querySelector('.source-target-match')?.getBoundingClientRect();
      const m = document.querySelector('.source-target-match');
      return { hash: location.hash, bands: document.querySelectorAll('.source-target-line').length, marks: document.querySelectorAll('.source-target-match').length, bandH: band ? Math.round(band.height) : 0, markH: document.querySelector('.source-target-match') ? Math.round(document.querySelector('.source-target-match').getBoundingClientRect().height) : 0, markVisible: Boolean(mark) && mark.top >= c.top && mark.bottom <= c.bottom, markW: m ? Math.round(mark.width) : 0, markBg: m ? getComputedStyle(m).backgroundColor : '', anchorH: Math.round(a.height), tall: a.height > c.height * 2, gutterTarget: document.querySelectorAll('.gutter a.target').length, gutterStart: document.querySelectorAll('.gutter a.target-start').length, scrollTop: Math.round(card.scrollTop), cardH: Math.round(c.height) };
    })()`);
    data.long = long;
    await shot(page, '02-long-line-match.png');
    check('long result line carries line 4 and a 240-char snippet', group && group.lineNo === '4' && group.snippetLen === 242 && group.href.endsWith('#L4C39820-39838'), JSON.stringify(group));
    check('long-line jump URL is #L4C39820-39838 (1-based inclusive columns)', long.hash === '#L4C39820-39838', long.hash);
    check('long line: whole-row band + visible yellow match boxes, no tall overlay/gutter target', long.bands === 1 && long.marks >= 1 && long.marks <= 4 && long.bandH > 0 && long.bandH <= 84 && long.bandH % 21 === 0 && long.markH === 21 && long.markVisible && long.markW > 0 && long.tall && long.gutterTarget === 0 && long.gutterStart === 0 && long.scrollTop > 0, JSON.stringify(long));

    // ---------- 2) direct #L4 on the very tall line: only the line-number mark ----------
    await page.goto(server.url + '/offline-artifact.css#L4');
    await page.waitFor(`document.querySelector('.gutter a.target-start')?.id === 'L4' && document.querySelectorAll('.source-target-line').length === 0`, 8000);
    await sleep(500);
    const direct = await page.evaluate(`(() => { const anchor = document.getElementById('L4'); const mark = document.querySelector('.gutter a.target-start'); const card = document.querySelector('.content-card'); const c = card.getBoundingClientRect(); const a = anchor.getBoundingClientRect(); return { hash: location.hash, bands: document.querySelectorAll('.source-target-line').length, marks: document.querySelectorAll('.source-target-match').length, target: document.querySelectorAll('.gutter a.target').length, startMark: Boolean(mark), markBg: mark ? getComputedStyle(mark).backgroundSize : '', anchorH: Math.round(a.height), tall: a.height > c.height * 2, scrollTop: Math.round(card.scrollTop), topOffset: Math.round(a.top - c.top) }; })()`);
    data.direct = direct;
    await shot(page, '03-direct-L4-fallback.png');
    check('direct #L4 on a >2-viewport line only marks the gutter row and scrolls to the line start', direct.bands === 0 && direct.marks === 0 && direct.target === 0 && direct.startMark && direct.markBg === '100% 21px' && direct.tall && direct.scrollTop > 0 && direct.topOffset >= 40 && direct.topOffset <= 140, JSON.stringify(direct));

    // ---------- 3) short line: whole-line band + yellow match, gutter target kept ----------
    await openSearch(page, '/notes.md');
    await contentSearch(page, 'fixture', '找到 2 个文件');
    await page.evaluate(`(() => { const g = Array.from(document.querySelectorAll('.gs-group')).find((x) => x.getAttribute('aria-label') === 'notes.md'); g.querySelector('.gs-line').click(); })()`);
    await page.waitFor(`location.pathname === '/notes.md' && location.search === '?raw=1'`, 8000);
    await page.waitFor(`document.querySelectorAll('.source-target-match').length === 1`, 6000);
    await sleep(500);
    const short = await page.evaluate(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const band = document.querySelector('.source-target-line')?.getBoundingClientRect(); const mark = document.querySelector('.source-target-match')?.getBoundingClientRect(); const anchor = document.getElementById('L1'); const a = anchor.getBoundingClientRect(); return { hash: location.hash, bands: document.querySelectorAll('.source-target-line').length, marks: document.querySelectorAll('.source-target-match').length, bandH: band ? Math.round(band.height) : 0, bandAligned: band ? Math.abs(band.top - a.top) <= 1 : false, markH: mark ? Math.round(mark.height) : 0, markVisible: Boolean(mark) && mark.top >= card.top && mark.bottom <= card.bottom, markW: mark ? Math.round(mark.width) : 0, gutterTarget: document.querySelectorAll('.gutter a.target').length, anchorH: Math.round(a.height) }; })()`);
    data.short = short;
    await shot(page, '04-short-line-match.png');
    check('short line: one aligned 21px row band (covers the gutter) + 21px match row, no gutter target', short.hash === '#L1C1-7' && short.bands === 1 && short.marks === 1 && short.bandH === 21 && short.bandAligned && short.markH === 21 && short.markVisible && short.markW > 0 && short.gutterTarget === 0, JSON.stringify(short));

    // ---------- 4) plain #L1 on a short line: unchanged whole-line target, no match box ----------
    await page.goto(server.url + '/notes.md?raw=1#L1');
    await page.waitFor(`document.querySelector('.gutter a.target')?.id === 'L1' && document.querySelectorAll('.source-target-line').length === 1`, 6000);
    await sleep(400);
    const plain = await page.evaluate(`(() => { const band = document.querySelector('.source-target-line').getBoundingClientRect(); return { hash: location.hash, bandH: Math.round(band.height), marks: document.querySelectorAll('.source-target-match').length, target: document.querySelector('.gutter a.target')?.id || '' }; })()`);
    data.plain = plain;
    check('plain short #L1 keeps the 21px whole-line target and adds no match box', plain.hash === '#L1' && plain.bandH === 21 && plain.marks === 0 && plain.target === 'L1', JSON.stringify(plain));

    // ---------- 5) scope-switch stability: hold tab keeps focus; loading keeps dialog height ----------
    await openSearch(page, '/notes.md');
    await typeQuery(page, 'fixture');
    await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 4 个结果'`, 8000);
    await sleep(400);
    await page.evaluate(`(() => { const orig = window.fetch.bind(window); window.__restoreDelay = () => { window.fetch = orig; }; window.fetch = (input, init) => { const url = typeof input === 'string' ? input : input.url; if (url.includes('_search') && url.includes('scope=content')) { return new Promise((resolve, reject) => { const timer = setTimeout(() => { orig(input, init).then(resolve, reject); }, 600); init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); }, { once: true }); }); } return orig(input, init); }; })()`);
    const point = await page.evaluate(`(() => { const r = document.querySelector(".gs-tab[data-gs-scope='content']").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const before = await page.evaluate(`(() => ({ dialog: Math.round(document.querySelector('.gs-dialog').getBoundingClientRect().height), min: document.querySelector('.gs-results').style.minHeight, tab: document.querySelector('.gs-tab.is-active')?.textContent }))()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(150);
    const held = await page.evaluate(`(() => ({ focus: document.activeElement?.id || '', ring: document.querySelector('.gs-field')?.matches(':focus-within'), tab: document.querySelector('.gs-tab.is-active')?.textContent, state: document.querySelector('.gs-results')?.dataset.state }))()`);
    await shot(page, '05-hold-tab-focus.png');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
    await page.waitFor(`document.querySelector('.gs-results')?.dataset.state === 'loading'`, 4000);
    const loading = await page.evaluate(`(() => ({ dialog: Math.round(document.querySelector('.gs-dialog').getBoundingClientRect().height), min: document.querySelector('.gs-results').style.minHeight, focus: document.activeElement?.id || '', tab: document.querySelector('.gs-tab.is-active')?.textContent }))()`);
    await shot(page, '06-loading-kept-height.png');
    await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '找到 2 个文件' && document.querySelector('.gs-results')?.dataset.state === 'results'`, 8000);
    await sleep(300);
    const settled = await page.evaluate(`(() => ({ dialog: Math.round(document.querySelector('.gs-dialog').getBoundingClientRect().height), min: document.querySelector('.gs-results').style.minHeight, focus: document.activeElement?.id || '', tab: document.querySelector('.gs-tab.is-active')?.textContent, files: document.querySelectorAll('.gs-group').length }))()`);
    data.flicker = { before, held, loading, settled };
    await page.evaluate('window.__restoreDelay()');
    await shot(page, '07-switched-results.png');
    check('holding the mouse on the content tab keeps focus/ring in the combobox and does not switch yet', held.focus === 'gs-input' && held.ring === true && held.tab === '名称' && held.state === 'results', JSON.stringify(held));
    check('switching scope keeps the dialog height through loading and clears the temporary min-height', loading.tab === '内容' && loading.focus === 'gs-input' && loading.dialog === before.dialog && loading.min.length > 0 && before.min === '' && settled.min === '' && settled.tab === '内容' && settled.focus === 'gs-input' && settled.files === 2 && settled.dialog <= before.dialog, JSON.stringify({ before, loading, settled }));
  });
} finally {
  await browser.close?.(); await server.stop?.(); await rm(tmp, { recursive: true, force: true });
}
data.generatedAt = new Date().toISOString();
data.note = 'real release binary + real Chrome, temp root generated by build.mjs; no DOM injection';
await writeFile(join(here, 'layout-check.json'), JSON.stringify({ checks, data, screenshots }, null, 2) + '\n');
for (const c of checks) console.log((c.ok ? 'ok   ' : 'FAIL ') + c.name + (c.ok ? '' : ' :: ' + c.detail));
console.log((checks.length - failures) + '/' + checks.length + ' checks passed; ' + screenshots.length + ' screenshots');
process.exitCode = failures ? 1 : 0;
