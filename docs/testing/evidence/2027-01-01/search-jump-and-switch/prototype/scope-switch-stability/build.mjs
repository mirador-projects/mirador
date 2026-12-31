// Prototype: before/after comparison for scope-switch focus + panel height stability.
// Real demo page + real Chrome; the 'after' scenario injects the proposed fix behavior
// (mousedown preventDefault on tabs + loading keeps the previous dialog height) as a simulation.
// No production code is modified by this script.
import { mkdir, rm, writeFile, copyFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');
const { launchBrowser, withPage } = await import(pathToFileURL(join(repoRoot, 'tests/support/harness.mjs')).href);
const base = 'http://127.0.0.1:8010';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PRESS_AT = 340;
const HOLD = 170;
const DURATION = 2400;
async function center(page, selector) {
  return page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
}
async function mouseDown(page, p) { await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 }); }
async function mouseUp(page, p) { await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 }); }
const typeQuery = (page, value) => page.evaluate(`(() => { const i = document.getElementById('gs-input'); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
async function openSearch(page) {
  await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 10000);
  const trig = await center(page, '#gs-trigger');
  await mouseDown(page, trig); await mouseUp(page, trig);
  await page.waitFor(`Boolean(document.querySelector('[data-gs-overlay]')) && document.activeElement?.id === 'gs-input'`, 4000);
  await sleep(450);
}
const INJECT_FIX = `(() => {
  // Fix A (simulated): mouse-down on a scope tab must not move focus out of the input.
  document.addEventListener('mousedown', (event) => {
    const target = event.target instanceof Element ? event.target.closest('.gs-tab') : null;
    if (target) event.preventDefault();
  }, true);
  // Fix B (simulated): while loading, keep the dialog at its previous height.
  const dialog = document.querySelector('.gs-dialog');
  const results = dialog.querySelector('.gs-results');
  let lastHeight = 0;
  const tick = () => {
    const state = results.dataset.state || '';
    if (state && state !== 'loading') lastHeight = dialog.getBoundingClientRect().height;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  new MutationObserver(() => {
    const state = results.dataset.state || '';
    if (state === 'loading') {
      if (lastHeight > 0) {
        const grow = lastHeight - dialog.getBoundingClientRect().height;
        if (grow > 0) results.style.minHeight = Math.ceil(results.getBoundingClientRect().height + grow) + 'px';
      }
    } else if (state !== '') {
      results.style.minHeight = '';
    }
  }).observe(results, { attributes: true, attributeFilter: ['data-state'] });
})()`;
const SAMPLE = `(() => { const field = document.querySelector('.gs-field'); const dialog = document.querySelector('.gs-dialog'); const results = document.querySelector('.gs-results'); const input = document.getElementById('gs-input'); return { focusWithin: Boolean(field?.matches(':focus-within')), active: document.activeElement?.id || '', state: results?.dataset.state || '', dialogH: Math.round(dialog?.getBoundingClientRect().height || 0), resultsH: Math.round(results?.getBoundingClientRect().height || 0), fieldY: Math.round(field?.getBoundingClientRect().top || 0), fieldH: Math.round(field?.getBoundingClientRect().height || 0), tabActive: document.querySelector('.gs-tab.is-active')?.textContent || '', value: input?.value || '', placeholder: input?.getAttribute('placeholder') || '', dirs: document.querySelectorAll('.gs-dir').length, groups: document.querySelectorAll('.gs-group').length, hint: Boolean(document.querySelector('.gs-scope')) } })()`;
async function runScenario(page, label, inject) {
  const framesDir = join(here, `frames-${label}`);
  await rm(framesDir, { recursive: true, force: true });
  await mkdir(framesDir, { recursive: true });
  await page.goto(`${base}/AGENTS.md`);
  await openSearch(page);
  await typeQuery(page, 'fixture');
  await page.waitFor(`document.querySelector('.gs-summary')?.textContent === '已显示 50 个结果'`, 8000);
  await sleep(500);
  if (inject) await page.evaluate(INJECT_FIX);
  const beforeClick = await page.evaluate(SAMPLE);
  await page.evaluate(`(() => { window.__tl = []; window.__tlStop = false; const start = performance.now(); const snap = () => { const s = ${SAMPLE}; window.__tl.push({ t: Math.round(performance.now() - start), ...s }); if (!window.__tlStop && window.__tl.length < 600) requestAnimationFrame(snap); }; requestAnimationFrame(snap); })()`);
  const point = await center(page, ".gs-tab[data-gs-scope='content']");
  if (!point) throw new Error('missing content tab');
  const t0 = Date.now();
  const pressAt = PRESS_AT;
  const releaseAt = PRESS_AT + HOLD;
  const clicker = (async () => {
    await sleep(pressAt);
    await mouseDown(page, point);
    await sleep(HOLD);
    await mouseUp(page, point);
  })();
  const frames = [];
  let i = 0;
  while (Date.now() - t0 < DURATION) {
    // Sample right before the screenshot so frame metadata matches the captured pixels.
    const state = await page.evaluate(SAMPLE);
    const t = Date.now() - t0;
    const shot = await page.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(framesDir, `frame-${String(i).padStart(3, '0')}.png`), Buffer.from(shot.data, 'base64'));
    frames.push({ i, t, ...state });
    i += 1;
    await sleep(15);
  }
  await clicker;
  await page.evaluate(`window.__tlStop = true`);
  await sleep(120);
  const timeline = await page.evaluate(`window.__tl`);
  // pick key frames
  const hold = frames.filter((f) => f.t >= pressAt + 20 && f.t <= releaseAt - 30 && f.state === 'results');
  const holdFrame = inject ? hold.find((f) => f.focusWithin && f.active === 'gs-input') || hold[0] : hold.find((f) => !f.focusWithin) || hold[0];
  const loadingFrame = frames.find((f) => f.state === 'loading' && f.t >= releaseAt - 10);
  const resultsFrame = frames.filter((f) => f.state === 'results' && f.t > releaseAt + 150 && f.tabActive === '内容').pop();
  const picks = { hold: holdFrame, loading: loadingFrame, results: resultsFrame };
  for (const [key, frame] of Object.entries(picks)) {
    if (frame) await copyFile(join(framesDir, `frame-${String(frame.i).padStart(3, '0')}.png`), join(here, `${label}-${key}.png`));
  }
  // dedupe timeline for readability
  const changes = [];
  let prev = '';
  for (const row of timeline) { const key = `${row.focusWithin}|${row.active}|${row.state}|${row.dialogH}|${row.fieldY}|${row.tabActive}|${row.placeholder}`; if (key !== prev) { changes.push(row); prev = key; } }
  const deltas = frames.slice(1).map((f, idx) => f.t - frames[idx].t);
  const avgDelta = deltas.reduce((a, b) => a + b, 0) / Math.max(1, deltas.length);
  return { label, inject, pressAt, releaseAt, beforeClick, frames: frames.length, avgDelta, picks, changes, last: frames[frames.length - 1], timeline };
}
const browser = await launchBrowser();
const data = {};
try {
  await withPage(browser, async (page) => {
    data.before = await runScenario(page, 'before', false);
  });
  await withPage(browser, async (page) => {
    data.after = await runScenario(page, 'after', true);
  });
} finally { await browser.close?.(); }
await writeFile(join(here, 'prototype-check.json'), JSON.stringify({ generatedAt: new Date().toISOString(), base, note: 'before = current production build; after = injected simulation of the proposed fix (no production code changed)', scenarios: { before: { ...data.before, timeline: undefined }, after: { ...data.after, timeline: undefined } } }, null, 2) + '\n');
for (const key of ['before', 'after']) {
  const s = data[key];
  console.log(`== ${key}: frames=${s.frames} avgDelta=${Math.round(s.avgDelta)}ms pressAt=${s.pressAt} releaseAt=${s.releaseAt}`);
  console.log('   hold:', JSON.stringify(s.picks.hold && { i: s.picks.hold.i, t: s.picks.hold.t, focusWithin: s.picks.hold.focusWithin, active: s.picks.hold.active, dialogH: s.picks.hold.dialogH }));
  console.log('   loading:', JSON.stringify(s.picks.loading && { i: s.picks.loading.i, t: s.picks.loading.t, focusWithin: s.picks.loading.focusWithin, dialogH: s.picks.loading.dialogH, resultsH: s.picks.loading.resultsH, state: s.picks.loading.state, fieldY: s.picks.loading.fieldY, fieldH: s.picks.loading.fieldH }));
  console.log('   results:', JSON.stringify(s.picks.results && { i: s.picks.results.i, t: s.picks.results.t, dialogH: s.picks.results.dialogH, tabActive: s.picks.results.tabActive, dirs: s.picks.results.dirs, groups: s.picks.results.groups, value: s.picks.results.value, placeholder: s.picks.results.placeholder, hint: s.picks.results.hint }));
  console.log('   changes:');
  for (const c of s.changes) console.log('    ', JSON.stringify({ t: c.t, focusWithin: c.focusWithin, active: c.active, state: c.state, dialogH: c.dialogH, resultsH: c.resultsH, tabActive: c.tabActive }));
}
