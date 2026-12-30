// Deterministic full-page screenshot capture for the Wave 4 CSS refactor.
// Usage: node visual-capture.mjs <outDir>   (uses the current release binary or MIRADOR_BIN)
import { cp, mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const outDir = process.argv[2];
if (!outDir) throw new Error('out dir required');
await mkdir(outDir, { recursive: true });
const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const FIX = join(REPO, 'tests/fixtures');
const { launchBrowser, newSettingsLink, newGlobalSettingsLink, startServer } =
  await import(pathToFileURL(join(REPO, 'tests/support/harness.mjs')).href);

const FIXED_TIME = new Date('2026-12-01T00:00:00Z');
async function pinTimes(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) await pinTimes(full);
    await utimes(full, FIXED_TIME, FIXED_TIME);
  }
  await utimes(dir, FIXED_TIME, FIXED_TIME);
}
async function buildRoot(dir) {
  await cp(join(FIX, 'media/preview/MED-02/root'), dir, { recursive: true, preserveTimestamps: true });
  await cp(join(FIX, 'ui/shell/UI-05/root/long.md'), join(dir, 'long.md'), { preserveTimestamps: true });
  await cp(join(FIX, 'ui/shell/UI-05/root/doc.md'), join(dir, 'doc.md'), { preserveTimestamps: true });
  await cp(join(FIX, 'ui/shell/UI-13/root'), join(dir, 'sub'), { recursive: true, preserveTimestamps: true });
  await cp(join(FIX, 'archives/browse/ARC-05/root/encrypted.zip'), join(dir, 'encrypted.zip'), { preserveTimestamps: true });
  await mkdir(join(dir, 'src'), { recursive: true });
  await writeFile(join(dir, 'src', 'sample.rs'), Array.from({ length: 48 }, (_, i) => `fn line_${i + 1}() -> usize { ${i + 1} }`).join('\n') + '\n');
  await pinTimes(dir);
  return dir;
}

async function settle(page, { ready = null, quiet = 450 } = {}) {
  await page.waitFor('document.readyState === "complete"', 10000);
  await page.waitFor("document.documentElement.dataset.islandsReady === 'ready' || document.body.dataset.page === 'roots' || document.body.dataset.page === 'settings'", 8000).catch(() => {});
  await page.evaluate('document.fonts.ready.then(() => true)').catch(() => {});
  if (ready) await page.waitFor(ready, 8000);
  await new Promise((r) => setTimeout(r, quiet));
  await page.evaluate('window.scrollTo(0, 0)');
}

async function shot(browser, name, url, { width = 1440, height = 900, ready = null, prepare = null, quiet = 450 } = {}) {
  const page = await browser.openPage();
  const errors = [];
  try {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await page.setViewport(width, height);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await page.goto(url);
    await settle(page, { ready, quiet });
    if (prepare) { await prepare(page); await new Promise((r) => setTimeout(r, 350)); }
    await page.screenshot(join(outDir, `${name}.png`));
    const info = await page.evaluate(`({ title: document.title, errors: window.__miradorIslands?.errors || [], ready: document.documentElement.dataset.islandsReady || '', scroll: document.querySelector('.content-card')?.scrollHeight || 0 })`);
    errors.push(...(info.errors || []));
    return info;
  } finally {
    await page.close();
  }
}

const base = await mkdtemp(join(tmpdir(), 'wave4-visual-root-'));
await rm(base, { recursive: true, force: true });
const rootA = join(base, 'media-root');
const rootB = join(base, 'code-root');
await mkdir(rootA, { recursive: true });
await buildRoot(rootA);
await cp(join(FIX, 'ui/shell/UI-13/root'), rootB, { recursive: true, preserveTimestamps: true });
await pinTimes(rootB);

let browser;
const results = [];
const servers = [];
try {
  browser = await launchBrowser();
  const server = await startServer({ root: rootA, unitName: 'wave4-visual' });
  servers.push(server);

  results.push(['dir-1440', await shot(browser, 'dir-1440', `${server.url}/`, { ready: `document.querySelectorAll('.dir-row').length > 0` })]);
  results.push(['dir-390', await shot(browser, 'dir-390', `${server.url}/`, { width: 390, height: 844, ready: `document.querySelectorAll('.dir-row').length > 0` })]);

  // Media viewer with playlist navigation (.media-nav/.media-count/.media-btn live in the media layer).
  const openMedia = async (page) => {
    await page.evaluate(`(() => {
      const row = document.querySelector('.dir-row[data-media-src="/b-wide.png"]');
      const link = row.querySelector('.nm');
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    })()`);
    await page.waitFor(`document.querySelector('dialog.media-viewer')?.open === true && document.querySelector('.media-image') !== null`, 5000);
  };
  results.push(['media-viewer-1440', await shot(browser, 'media-viewer-1440', `${server.url}/`, { ready: `document.querySelectorAll('.dir-row').length > 0`, prepare: openMedia })]);
  results.push(['media-viewer-390', await shot(browser, 'media-viewer-390', `${server.url}/`, { width: 390, height: 844, ready: `document.querySelectorAll('.dir-row').length > 0`, prepare: openMedia })]);

  results.push(['doc-1440', await shot(browser, 'doc-1440', `${server.url}/long.md`, { ready: `document.querySelector('#toc-rail') !== null && document.querySelectorAll('.toc-link').length > 0` })]);
  results.push(['doc-390', await shot(browser, 'doc-390', `${server.url}/long.md`, { width: 390, height: 844, ready: `document.querySelectorAll('.toc-link').length > 0` })]);

  const sourceReady = `document.querySelector('.minimap')?.dataset.lines && document.querySelector('.minimap')?.dataset.fit === 'proportional'`;
  results.push(['source-1440', await shot(browser, 'source-1440', `${server.url}/src/sample.rs`, { ready: sourceReady })]);
  const openFind = async (page) => {
    await page.evaluate(`(() => { const btn = document.querySelector('#find-open'); if (btn) btn.click(); })()`);
    await page.waitFor(`document.querySelector('#find-panel') !== null && !document.querySelector('#find-panel').hidden`, 4000);
    await page.evaluate(`document.querySelector('.content-card').scrollTop = 60`);
    await page.waitFor(`document.querySelector('.totop') !== null`, 3000);
  };
  results.push(['source-find-1440', await shot(browser, 'source-find-1440', `${server.url}/src/sample.rs`, { ready: sourceReady, prepare: openFind })]);

  // Formatting "is-active" state (the .action.is-active rule moved out of settings.css).
  const markFormat = async (page) => {
    await page.evaluate(`(() => { const btn = document.querySelector('.island-actions .action[data-format-provider], .island-actions .action.is-active, .island-actions .action'); if (btn) btn.classList.add('is-active'); })()`);
  };
  results.push(['source-format-active-1440', await shot(browser, 'source-format-active-1440', `${server.url}/src/sample.rs`, { ready: sourceReady, prepare: markFormat })]);

  const settingsLink = newSettingsLink(server);
  results.push(['settings-run-1440', await shot(browser, 'settings-run-1440', settingsLink, { ready: `document.querySelector('#settings-page') !== null` })]);
  const globalLink = newGlobalSettingsLink(server);
  results.push(['settings-global-1440', await shot(browser, 'settings-global-1440', globalLink, { ready: `document.querySelector('#settings-page') !== null` })]);

  // Archive lock page: dialog upgraded to a modal by the archive island.
  results.push(['archive-lock-1440', await shot(browser, 'archive-lock-1440', `${server.url}/encrypted.zip/`, { ready: `document.querySelector('#archive-unlock-dialog')?.open === true` })]);

  results.push(['error-404', await shot(browser, 'error-404', `${server.url}/missing-file.md`)]);

  // Multi-root selection page.
  const rootsServer = await startServer({ roots: [{ name: '文档', path: rootA }, { name: '代码', path: rootB }], unitName: 'wave4-roots' });
  servers.push(rootsServer);
  results.push(['roots-1440', await shot(browser, 'roots-1440', `${rootsServer.url}/`, { ready: `document.querySelectorAll('[data-root-card]').length === 2` })]);
  results.push(['roots-390', await shot(browser, 'roots-390', `${rootsServer.url}/`, { width: 390, height: 844, ready: `document.querySelectorAll('[data-root-card]').length === 2` })]);

  await writeFile(join(outDir, 'capture.json'), JSON.stringify(Object.fromEntries(results), null, 2) + '\n');
  const bad = results.filter(([, r]) => (r.errors || []).length);
  console.log(`captured ${results.length} screenshots -> ${outDir}${bad.length ? `; island errors: ${JSON.stringify(bad.map(([n, r]) => [n, r.errors]))}` : ''}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  for (const s of servers) await s.stop().catch(() => {});
  await rm(base, { recursive: true, force: true }).catch(() => {});
}
