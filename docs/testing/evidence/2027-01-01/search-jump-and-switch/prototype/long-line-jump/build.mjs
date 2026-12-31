// Prototype: long-line precise jump (keep soft wrap; jump to the match inside a >4096-char line).
// Real demo page + real Chrome; 'before' = current production build; 'after' = behavior simulated
// on the real source page by injecting the proposed highlight-scroll (no production code changed).
import { writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');
const { launchBrowser, withPage } = await import(pathToFileURL(join(repoRoot, 'tests/support/harness.mjs')).href);
const base = 'http://127.0.0.1:8010';
const QUERY = '.source-target-line';
const CSS_FILE = '/.logs/triage/export/artifacts/long-offline.css';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function center(page, selector) { return page.evaluate('(() => { const el = document.querySelector(' + JSON.stringify(selector) + '); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()'); }
async function realClick(page, selector) { const p = await center(page, selector); if (!p) throw new Error('missing ' + selector); await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 }); await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 }); }
const HELPERS = `
window.__sim = {
  code() { return document.querySelector('.source pre.code code') || document.querySelector('.source .code code'); },
  lineInfo() { const lines = this.code().textContent.split('\\n'); let off = 0; const starts = []; for (let i = 0; i < lines.length; i++) { starts.push(off); off += lines[i].length + 1; } return { lines, starts }; },
  range(start, end) { const code = this.code(); const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT); let pos = 0, sNode = null, sOff = 0, eNode = null, eOff = 0; while (walker.nextNode()) { const node = walker.currentNode; const len = node.nodeValue.length; if (!sNode && start >= pos && start <= pos + len) { sNode = node; sOff = start - pos; } if (end >= pos && end <= pos + len) { eNode = node; eOff = end - pos; } pos += len; if (sNode && eNode) break; } if (!sNode || !eNode) return null; const range = document.createRange(); range.setStart(sNode, sOff); range.setEnd(eNode, eOff); const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0).map((r) => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height })); return { text: range.toString(), rects }; },
  rows(rects) { const map = new Map(); for (const r of rects) { const key = Math.round(r.top); const cur = map.get(key); if (!cur) map.set(key, { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }); else { cur.left = Math.min(cur.left, r.left); cur.right = Math.max(cur.right, r.right); cur.bottom = Math.max(cur.bottom, r.bottom); cur.height = Math.max(cur.height, r.height); } } return Array.from(map.values()); },
  snap() { const card = document.querySelector('.content-card'); const overlay = document.querySelector('.source-target-line'); const anchor = document.querySelector('.gutter a.target'); const startMark = document.querySelector('.gutter a.sim-target-start'); const info = this.lineInfo(); const matchStart = info.lines[3].indexOf('.source-target-line'); const mr = this.range(info.starts[3] + matchStart, info.starts[3] + matchStart + '.source-target-line'.length); const c = card ? card.getBoundingClientRect() : { top: 0, bottom: 0 }; const first = mr && mr.rects[0]; return { url: location.pathname + location.hash, scrollTop: card ? Math.round(card.scrollTop) : null, cardH: card ? Math.round(c.getBoundingClientRect ? c.height : c.bottom - c.top) : null, scrollH: card ? card.scrollHeight : null, overlayH: overlay ? Math.round(overlay.getBoundingClientRect().height) : 0, anchorH: anchor ? Math.round(anchor.getBoundingClientRect().height) : 0, startMarkH: startMark ? Math.round(startMark.getBoundingClientRect().height) : 0, startMarkBg: startMark ? getComputedStyle(startMark).backgroundSize : '', matchVisible: first ? (first.top >= c.top && first.bottom <= c.bottom) : null, matchTopRelCard: first ? Math.round(first.top - c.top) : null, matchLen: mr ? mr.text.length : null, matchText: mr ? mr.text : null }; },
  applyLongJump() { const { lines, starts } = this.lineInfo(); const matchText = '.source-target-line'; const matchStart = lines[3].indexOf(matchText); const lineLen = lines[3].length; const matchRects = this.range(starts[3] + matchStart, starts[3] + matchStart + matchText.length); const center = matchStart + matchText.length / 2; let wStart = Math.max(0, Math.floor(center - 120)); wStart = Math.min(wStart, Math.max(0, lineLen - 240)); const wEnd = Math.min(lineLen, wStart + 240); const winRects = this.range(starts[3] + wStart, starts[3] + wEnd); document.querySelectorAll('.source-target-line').forEach((n) => n.remove()); document.querySelectorAll('.gutter a.target').forEach((a) => a.classList.remove('target')); const source = document.querySelector('.source'); const sBox = source.getBoundingClientRect(); const band = document.createElement('div'); band.className = 'source-target-line'; const top = Math.min(...winRects.rects.map((r) => r.top)); const bottom = Math.max(...winRects.rects.map((r) => r.bottom)); band.style.top = (top - sBox.top) + 'px'; band.style.height = (bottom - top) + 'px'; source.appendChild(band); const rows = this.rows(matchRects.rects); for (const r of rows) { const m = document.createElement('div'); m.className = 'sim-match'; m.style.top = (r.top - sBox.top) + 'px'; m.style.left = (r.left - sBox.left) + 'px'; m.style.width = (r.right - r.left) + 'px'; m.style.height = r.height + 'px'; source.appendChild(m); } const card = document.querySelector('.content-card'); const cBox = card.getBoundingClientRect(); card.scrollTop += Math.round(matchRects.rects[0].top - cBox.top - 180); return { matchStart, matchLen: matchText.length, wStart, wEnd, bandH: bottom - top, matchRows: rows.length, scrollTop: Math.round(card.scrollTop) }; },
  applyDirectFallback() { document.querySelectorAll('.source-target-line').forEach((n) => n.remove()); const anchors = Array.from(document.querySelectorAll('.gutter a.target')); for (const a of anchors) { a.classList.remove('target'); a.classList.add('sim-target-start'); } const card = document.querySelector('.content-card'); const anchor = document.querySelector('.gutter a.sim-target-start') || document.getElementById('L4'); if (card && anchor) { const c = card.getBoundingClientRect(); const a = anchor.getBoundingClientRect(); card.scrollTop += Math.round(a.top - c.top - 140); } return { anchors: anchors.length, overlay: Boolean(document.querySelector('.source-target-line')) }; }
};
`;
const CSS_INJECT = "(() => { const style = document.createElement('style'); style.id = 'sim-long-line-style'; style.textContent = '.sim-match{position:absolute;background:var(--md-sys-color-warning-container);border-radius:2px;pointer-events:none;z-index:0;} .sim-target-start{background:linear-gradient(var(--md-sys-color-primary-container) 0 0) top / 100% 21px no-repeat !important;color:var(--md-sys-color-on-primary-container) !important;}'; (document.head || document.documentElement).appendChild(style); })()";
const browser = await launchBrowser();
const data = {};
try {
  await withPage(browser, async (page) => {
    await page.goto(base + '/AGENTS.md');
    await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 10000);
    await realClick(page, '#gs-trigger');
    await page.waitFor(`Boolean(document.querySelector('[data-gs-overlay]')) && document.activeElement?.id === 'gs-input'`, 4000);
    await realClick(page, ".gs-tab[data-gs-scope='content']");
    await page.evaluate("(() => { const i = document.getElementById('gs-input'); i.value = " + JSON.stringify(QUERY) + "; i.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await page.waitFor(`document.querySelector('.gs-results')?.dataset.state === 'results'`, 8000);
    await sleep(400);
    await page.evaluate("(() => { const g = Array.from(document.querySelectorAll('.gs-group')).find((x) => (x.getAttribute('aria-label') || '').endsWith('triage/export/artifacts/long-offline.css')); g.scrollIntoView({ block: 'center' }); })()");
    await sleep(500);
    data.resultInfo = await page.evaluate("(() => { const g = Array.from(document.querySelectorAll('.gs-group')).find((x) => (x.getAttribute('aria-label') || '').endsWith('triage/export/artifacts/long-offline.css')); const line = g.querySelector('.gs-line'); return { label: g.getAttribute('aria-label'), lines: g.querySelectorAll('.gs-line').length, lineNo: line.querySelector('.gs-line-no').textContent, snippetLen: line.querySelector('.gs-line-text').textContent.length, snippet: line.querySelector('.gs-line-text').textContent, href: line.getAttribute('href'), aria: line.getAttribute('aria-label') }; })()");
    await page.screenshot(join(here, '01-search-results.png'));
    // click the line 4 hit (current production behavior = before)
    await page.evaluate("(() => { const g = Array.from(document.querySelectorAll('.gs-group')).find((x) => (x.getAttribute('aria-label') || '').endsWith('triage/export/artifacts/long-offline.css')); g.querySelector('.gs-line').click(); })()");
    await page.waitFor(`location.pathname.endsWith('long-offline.css')`, 8000);
    await page.waitFor(`Boolean(document.querySelector('.source-target-line'))`, 6000);
    await sleep(700);
    await page.evaluate(HELPERS);
    data.before = await page.evaluate('window.__sim.snap()');
    await page.screenshot(join(here, '02-before-source.png'));
    // simulate the proposed after: bounded 240-char context band + yellow match, scrolled to the match
    await page.evaluate(CSS_INJECT);
    data.sim = await page.evaluate('window.__sim.applyLongJump()');
    await sleep(500);
    data.after = await page.evaluate('window.__sim.snap()');
    await page.screenshot(join(here, '03-after-source.png'));
    // direct #L4 (gutter line-number link / old link / manual URL): no position → fallback without the giant overlay
    await page.goto(base + CSS_FILE + '#L4');
    await page.waitFor(`document.documentElement.dataset.appReady === '1'`, 10000);
    await page.waitFor(`Boolean(document.querySelector('.source-target-line'))`, 6000);
    await sleep(700);
    await page.evaluate(HELPERS);
    await page.evaluate(CSS_INJECT);
    data.directSim = await page.evaluate('window.__sim.applyDirectFallback()');
    await sleep(500);
    data.direct = await page.evaluate('window.__sim.snap()');
    await page.screenshot(join(here, '04-after-direct-L4.png'));
    // short line (<= 4096 chars): unchanged whole-line highlight
    await page.goto(base + '/web/src/styles/base.css#L354');
    await page.waitFor(`document.documentElement.dataset.appReady === '1'`, 10000);
    await page.waitFor(`Boolean(document.querySelector('.source-target-line'))`, 6000);
    await sleep(700);
    data.shortLine = await page.evaluate("(() => { const overlay = document.querySelector('.source-target-line'); const anchor = document.querySelector('.gutter a.target'); const card = document.querySelector('.content-card'); return { url: location.pathname + location.hash, overlayH: overlay ? Math.round(overlay.getBoundingClientRect().height) : 0, anchorH: anchor ? Math.round(anchor.getBoundingClientRect().height) : 0, anchorId: anchor ? anchor.id : '', lineText: document.querySelector('.source .code code').textContent.split('\\n')[353], scrollTop: card ? Math.round(card.scrollTop) : null }; })()");
    await page.screenshot(join(here, '05-short-line-unchanged.png'));
  });
} finally { await browser.close?.(); }
data.generatedAt = new Date().toISOString();
data.base = base;
data.note = 'before = current production build f3e1990; after = injected simulation of the proposed long-line jump on the real source page; no production code changed';
await writeFile(join(here, 'prototype-check.json'), JSON.stringify(data, null, 2) + '\n');
const line4 = data.resultInfo && data.resultInfo.lineNo;
console.log('result:', JSON.stringify(data.resultInfo));
console.log('before:', JSON.stringify(data.before));
console.log('sim:', JSON.stringify(data.sim));
console.log('after:', JSON.stringify(data.after));
console.log('direct:', JSON.stringify(data.direct));
console.log('shortLine:', JSON.stringify(data.shortLine));
const checks = [
  ['before: whole line highlighted (33075px) and match not visible', data.before.overlayH > 30000 && data.before.matchVisible === false],
  ['after: bounded band + match visible after scroll', data.after.overlayH > 21 && data.after.overlayH < 300 && data.after.matchVisible === true && data.after.matchText === '.source-target-line'],
  ['after: no tall gutter target', data.after.anchorH === 0],
  ['direct #L4 fallback: no giant overlay, small line-number mark only', data.direct.overlayH === 0 && data.direct.startMarkBg === '100% 21px' && data.direct.anchorH === 0],
  ['short line unchanged: 21px whole-line highlight + 21px gutter mark', data.shortLine.overlayH === 21 && data.shortLine.anchorH === 21 && data.shortLine.anchorId === 'L354'],
];
for (const [name, ok] of checks) console.log((ok ? 'ok   ' : 'FAIL ') + name);
const failed = checks.filter(([, ok]) => !ok).length;
console.log((checks.length - failed) + '/' + checks.length + ' prototype checks');
process.exitCode = failed ? 1 : 0;
