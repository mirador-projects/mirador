// EXP-05: offline package export, token lifecycle and security boundary.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withServer, fetchText } from '../../support/harness.mjs';
import { assertOfflineServerCancel } from '../_server-cancel.mjs';
import {
  click,
  installDownloadCapture,
  waitForAnchorDownload,
  startOfflineExport,
  waitUntil,
  captureRequests,
  readZip,
  writeZip,
  waitForToast,
  fixtureBytes,
} from './_web-helpers.mjs';
import { prepareProgressFixtures, runOfflineProgressDetail } from './_web-progress.mjs';

async function mountExport(page, url) {
  await page.goto(url);
  const mounted = await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 6000);
  if (!mounted) throw new Error(`export island did not mount on ${url}`);
}

function fontFaces(css) {
  return css.match(/@font-face\s*\{[^}]*\}/g) || [];
}

async function prepare(server, path) {
  const res = await fetchText(`${server.url}${path}`, { headers: { accept: 'application/json' } });
  let json = null;
  try { json = JSON.parse(res.text); } catch { json = null; }
  return { ...res, json };
}

async function downloadZip(server, path, token) {
  const res = await fetch(`${server.url}${path}?__mirador=offline&token=${encodeURIComponent(token)}`, { headers: { accept: '*/*' } });
  const buffer = Buffer.from(await res.arrayBuffer());
  return { status: res.status, buffer, type: res.headers.get('content-type'), disposition: res.headers.get('content-disposition') || '' };
}

async function packageCheck(t, server) {
  const prep = await prepare(server, '/doc.md?__mirador=offline&prepare=1&theme=dark&palette=rose');
  t.eq('offline prepare returns token metadata', [prep.status, Boolean(prep.json?.token), prep.json?.name, prep.json?.size > 0, prep.json?.files > 0], [200, true, 'doc.zip', true, true]);
  const token = prep.json.token;
  const wrong = await fetch(`${server.url}/guide.md?__mirador=offline&token=${encodeURIComponent(token)}`, { headers: { accept: '*/*' } });
  t.eq('zip token is bound to the entry path and is not consumed by a mismatched path', [wrong.status, (await wrong.text()).includes('下载链接已失效')], [410, true]);
  const zip = await downloadZip(server, '/doc.md', token);
  const entries = readZip(zip.buffer);
  t.eq('zip token downloads a ZIP attachment', [zip.status, zip.type, zip.disposition.includes('doc.zip'), zip.buffer.subarray(0, 2).toString()], [200, 'application/zip', true, 'PK']);
  t.eq('token is single use', (await downloadZip(server, '/doc.md', token)).status, 410);
  t.eq('prepare files count matches the actual ZIP entry count', prep.json.files, entries.size);
  for (const expected of [
    '_mirador/offline.css',
    '_mirador/highlight.min.js',
    'index.html',
    'guide.md.html',
    'sub/index.html',
    'sub/child.md.html',
    'sub/a#b&c.md.html',
    'page.html',
    'collision.md.html',
    'index.1.html',
    'dir-conflict.md.html',
    'pages/index.html',
    'pages/index.1.html',
    'encoding.md.html',
    'gbk.md.html',
    'gbk.html',
    'gbk.css',
    'assets/app.css',
    'assets/imported.css',
    'assets/app.js',
    'pic.png',
    'photo.jpg',
    'anim.gif',
    'vector.svg',
    'pixel.webp',
  ]) {
    t.eq(`offline package contains ${expected}`, entries.has(expected), true);
  }
  for (const forbidden of ['_mirador/app.js', 'app.js', 'sub/.hidden.md', 'sub/.hidden.md.html', 'sub/node_modules/pkg/x.js', 'sub/target/out.txt']) {
    t.eq(`offline package omits ${forbidden}`, entries.has(forbidden), false);
  }

  const text = (name) => entries.get(name)?.toString('utf8') || '';
  const index = text('index.html');
  t.eq('entry page carries theme/palette, offline assets, article only and rewritten links', [
    index.includes('data-theme="dark"') && index.includes('data-palette="rose"'),
    index.includes('lang="zh-CN"') && index.includes('class="no-export-js"') && index.includes('data-mirador-markdown="1"'),
    index.includes('<link rel="stylesheet" href="_mirador/offline.css">'),
    index.includes('<script src="_mirador/highlight.min.js"></script>'),
    index.includes('href="guide.md.html"') && index.includes('href="sub/index.html"') && index.includes('href="page.html"'),
      index.includes('href="collision.md.html"') && index.includes('href="dir-conflict.md.html"') && index.includes('href="encoding.md.html"'),
      index.includes('src="pic.png"') && index.includes('src="pixel.webp"'),
      index.includes('data-table-layout') && index.includes('data-table-nowrap'),
      !index.includes('nav-panel') && !index.includes('data-islands') && !index.includes('toc-rail') && !index.includes('app.js'),
    ], [true, true, true, true, true, true, true, true, true]);
  const sub = text('sub/index.html');
  t.eq('directory page hides dotfiles/node_modules/target and encodes special link names', [
    sub.includes('href="child.md.html"') && sub.includes('href="inner.md.html"'),
    sub.includes('href="a%23b%26c.md.html"'),
    !sub.includes('.hidden.md') && !sub.includes('node_modules') && !sub.includes('target/out.txt') && !sub.includes('pkg/x.js'),
  ], [true, true, true]);
  t.eq('HTML page keeps paths and gets UTF-8 meta + CSS/script/image/link rewrites', [
    text('page.html').includes('<meta charset="utf-8">'),
    text('page.html').includes('href="assets/app.css"'),
    text('page.html').includes('src="assets/app.js"'),
    text('page.html').includes('href="guide.md.html"'),
    text('assets/app.css').includes('@import url("imported.css")') && text('assets/app.css').includes('url("../pic.png")'),
  ], [true, true, true, true, true]);
  t.eq('collisions keep the entry and directory page and rename HTML conflicts to .1', [
    text('index.html').includes('离线包文档') && !text('index.html').includes('Root HTML'),
    text('index.1.html').includes('Root HTML'),
    text('collision.md.html').includes('href="index.1.html"'),
    text('pages/index.html').includes('href="index.1.html"'),
    text('pages/index.1.html').includes('Pages HTML'),
  ], [true, true, true, true, true]);
  t.eq('GBK markdown/html/css are decoded to UTF-8', [
    text('gbk.md.html').includes('中文标题') && text('gbk.md.html').includes('唯一正文标记'),
    text('gbk.html').includes('charset="utf-8"') && !text('gbk.html').includes('charset="gbk"'),
    text('gbk.html').includes('中文页面') && text('gbk.html').includes('href="gbk.css"'),
    ['gbk.md.html', 'gbk.html', 'gbk.css'].every((name) => !text(name).includes('\uFFFD')),
  ], [true, true, true, true]);
  const css = text('_mirador/offline.css');
  const faces = fontFaces(css);
  t.eq('offline CSS embeds Roboto normal/italic/mono only and strips app font faces', [
    faces.length,
    faces.every((face) => face.includes('Roboto')),
    faces.some((face) => face.includes('italic')) && faces.some((face) => face.includes('Roboto Mono')),
    !css.includes('material-symbols-rounded.woff2'),
    !css.includes('mirador.invalid') && !css.includes('/_assets/roboto'),
    css.includes('html.no-export-js .copy-btn') && css.includes('@media print'),
  ], [3, true, true, true, true, true]);
  t.eq('highlight runtime and shared assets are present', [entries.get('_mirador/highlight.min.js').length > 10000, css.length > 10000], [true, true]);
}

async function tokenAndArchiveChecks(t, ctx, server) {
  const missingPrepare = await fetchText(`${server.url}/doc.md?__mirador=offline`);
  t.eq('offline without prepare is 400 JSON', [missingPrepare.status, JSON.parse(missingPrepare.text).error], [400, '缺少 prepare 参数']);
  const head = await fetch(`${server.url}/doc.md?__mirador=offline&prepare=1`, { method: 'HEAD' });
  t.eq('HEAD prepare is 405', head.status, 405);
  for (const uri of ['/page.html?__mirador=offline&prepare=1', '/page.html?__mirador=offline&token=deadbeef']) {
    t.eq(`non-Markdown ${uri} is 404`, (await fetchText(`${server.url}${uri}`)).status, 404);
  }
  const dirMarker = await fetchText(`${server.url}/?__mirador=offline&prepare=1`);
  t.eq('directory marker is ignored and renders the directory page', [dirMarker.status, dirMarker.text.includes('data-page="dir"'), !dirMarker.text.includes('"token"')], [200, true, true]);
  t.eq('unknown token is 410', (await downloadZip(server, '/doc.md', 'deadbeef')).status, 410);

  // Pool: nine prepares keep only the last eight; folder zips share the pool.
  const tokens = [];
  for (let index = 0; index < 9; index += 1) {
    const res = await prepare(server, '/simple.md?__mirador=offline&prepare=1');
    t.eq(`simple prepare ${index} succeeds`, res.status, 200);
    tokens.push(res.json.token);
  }
  t.eq('nine offline prepares evict the oldest token from the 8-entry pool', [(await downloadZip(server, '/simple.md', tokens[0])).status, (await downloadZip(server, '/simple.md', tokens[8])).status], [410, 200]);
  const folderPrep = await prepare(server, '/nested/?download=zip&prepare=1');
  t.eq('folder zip prepare shares the same token pool and name', [folderPrep.status, folderPrep.json?.name, typeof folderPrep.json?.token], [200, 'nested.zip', 'string']);
  // Downloading tokens[8] above consumed one slot; a second folder zip fills the
  // pool and evicts the oldest remaining offline token.
  const folderPrep2 = await prepare(server, '/nested/?download=zip&prepare=1');
  t.eq('second folder zip prepare stays in the shared pool', [folderPrep2.status, folderPrep2.json?.name], [200, 'nested.zip']);
  t.eq('folder zip token evicts the oldest offline token', (await downloadZip(server, '/simple.md', tokens[1])).status, 410);
  const folderZip = await fetch(`${server.url}/nested/?download=zip&token=${encodeURIComponent(folderPrep2.json.token)}`, { headers: { accept: '*/*' } });
  const folderEntries = readZip(Buffer.from(await folderZip.arrayBuffer()));
  t.eq('folder zip token downloads the folder archive', [folderZip.status, folderEntries.has('nested/entry.md')], [200, true]);

  // Archive virtual Markdown entry: export renders and the offline package is
  // built from the archive extraction tree, so the entry page, its linked
  // documents and assets are all in the ZIP.
  const archivePath = '/sample.zip/docs/a.md';
  const archiveExport = await fetchText(`${server.url}${archivePath}?__mirador=export`);
  t.eq('archive Markdown export entry renders a page', [archiveExport.status, archiveExport.text.includes('class="markdown-body"'), archiveExport.text.includes('Archive A')], [200, true, true]);
  const archivePrep = await prepare(server, `${archivePath}?__mirador=offline&prepare=1`);
  t.eq('archive offline prepare keeps the virtual download name and real entry count', [archivePrep.status, archivePrep.json?.name, archivePrep.json?.files], [200, 'a.zip', 7]);
  const archiveZip = await downloadZip(server, archivePath, archivePrep.json.token);
  const archiveEntries = readZip(archiveZip.buffer);
  const archiveNames = [...archiveEntries.keys()].sort();
  t.eq('archive offline package contains the entry page, linked docs and assets', archiveNames, [
    '_mirador/highlight.min.js',
    '_mirador/offline.css',
    'docs/guide.md.html',
    'docs/page.html',
    'docs/pic.png',
    'docs/style.css',
    'index.html',
  ]);
  t.eq('archive offline files count matches the actual ZIP entries', archivePrep.json.files, archiveEntries.size);
  const archiveIndex = archiveEntries.get('index.html')?.toString('utf8') || '';
  t.eq('archive offline entry page carries content and package-relative links', [
    archiveIndex.includes('Archive A'),
    archiveIndex.includes('href="docs/guide.md.html"'),
    archiveIndex.includes('href="docs/page.html"'),
    archiveIndex.includes('src="docs/pic.png"'),
    archiveIndex.includes('<link rel="stylesheet" href="_mirador/offline.css">'),
  ], [true, true, true, true, true]);
  t.eq('archive offline linked documents are rendered with package-relative links', [
    archiveEntries.get('docs/guide.md.html')?.toString('utf8').includes('Archive Guide'),
    archiveEntries.get('docs/guide.md.html')?.toString('utf8').includes('href="../index.html"'),
    archiveEntries.get('docs/page.html')?.toString('utf8').includes('href="style.css"'),
    archiveEntries.get('docs/style.css')?.toString('utf8').includes('color: rgb(1, 2, 3)'),
  ], [true, true, true, true]);
  t.eq('archive zip token is still single use', (await downloadZip(server, archivePath, archivePrep.json.token)).status, 410);
}

async function writeOfflineTree(ctx, entries) {
  const dir = join(ctx.fixtureTempDir, 'offline-tree');
  for (const [name, data] of entries) {
    const target = join(dir, name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
  }
  return pathToFileURL(join(dir, 'index.html')).href;
}

async function offlineBrowserFlow(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    await mountExport(page, `${server.url}/doc.md`);
    await page.evaluate(`localStorage.setItem('mirador-theme', 'dark'); localStorage.setItem('mirador-palette', 'rose')`);
    await page.reload();
    await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 5000);
    await installDownloadCapture(page);
    let held = null;
    let hold = true;
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*prepare=1*', requestStage: 'Request' }] });
    page.cdp.on('Fetch.requestPaused', (params) => {
      if (hold && !held) { held = params.requestId; return; }
      page.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
    });
    await startOfflineExport(page);
    const indeterminate = await page.waitFor(`(() => {
      const overlay = document.querySelector('.loading-overlay');
      const bar = overlay?.querySelector('.loading-progress');
      return Boolean(overlay && !overlay.dataset.dock && overlay.querySelector('.loading-cancel')?.textContent === '取消'
        && overlay.querySelector('.loading-stage')?.dataset.scene === 'export'
        && overlay.querySelector('.loading-message')?.textContent === '正在导出…'
        && overlay.querySelector('.loading-detail')?.textContent === '生成离线包'
        && bar?.classList.contains('is-indeterminate') && bar.getAttribute('aria-valuenow') === null
        && bar.getAttribute('aria-valuetext') === '生成离线包');
    })()`, 4000);
    // Let the card enter animation settle before measuring its centered box.
    await new Promise((resolve) => setTimeout(resolve, 250));
    const busy = await page.evaluate(`({
      animation: getComputedStyle(document.querySelector('.loading-progress.is-indeterminate .loading-progress-fill')).animationName,
      buttons: ['export-png','export-pdf','export-html'].map((id) => document.getElementById(id).disabled),
      menuHidden: document.getElementById('export-menu').hidden,
      cancelFocused: document.activeElement?.classList.contains('loading-cancel') === true,
      centered: (() => { const card = document.querySelector('.loading-overlay .loading-card'); const rect = card?.getBoundingClientRect(); return Boolean(rect && Math.abs(rect.left + rect.width / 2 - innerWidth / 2) <= 2 && Math.abs(rect.top + rect.height / 2 - innerHeight / 2) <= 2); })(),
    })`);
    t.eq('offline export shows an animated indeterminate centered overlay with a cancel button and disabled export buttons', [indeterminate, busy.animation !== 'none', busy.centered, busy.cancelFocused, busy.buttons, busy.menuHidden], [true, true, true, false, [true, true, true], true]);
    t.eq('prepare request is held while the browser shows progress', await waitUntil(() => held !== null, 3000), true);
    await click(page, '.loading-cancel');
    t.eq('cancelling offline prepare removes the overlay and restores buttons without downloading or toasting', [
      await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000),
      await page.evaluate(`window.__anchorDownloads.length`),
      await page.evaluate(`document.getElementById('mirador-toast') === null`),
      await page.evaluate(`['export-png','export-pdf','export-html'].every((id) => document.getElementById(id).disabled === false)`),
    ], [true, 0, true, true]);
    if (held) await page.send('Fetch.failRequest', { requestId: held, errorReason: 'Failed' }).catch(() => {});
    held = null;
    await startOfflineExport(page);
    t.eq('retrying offline export shows the centered cancelable overlay again', await page.waitFor(`Boolean(document.querySelector('.loading-overlay') && !document.querySelector('.loading-overlay').dataset.dock && document.querySelector('.loading-cancel'))`, 4000), true);
    t.eq('retried prepare request is held', await waitUntil(() => held !== null, 3000), true);
    await page.send('Fetch.continueRequest', { requestId: held });
    await page.send('Fetch.disable');
    hold = false;
    held = null;
    await waitForAnchorDownload(page, 1, 15000);
    const anchor = await page.evaluate(`window.__anchorDownloads[0]`);
    t.eq('offline export completes by navigating an anchor with the zip token and doc.zip name', [anchor.href.includes('__mirador=offline&token='), anchor.name, await page.waitFor(`document.querySelector('.loading-overlay') === null`, 4000)], [true, 'doc.zip', true]);
    t.eq('offline export marks the HTML button done then recovers', await page.waitFor(`document.getElementById('export-html').classList.contains('is-done')`, 1500) && await page.waitFor(`document.getElementById('export-html').disabled === false && !document.getElementById('export-html').classList.contains('is-done')`, 2500), true);

    // Download the token URL via fetch (anchor click was captured) and open the
    // resulting package from a file:// index.html.
    const zipResponse = await fetch(anchor.href, { headers: { accept: '*/*' } });
    const entries = readZip(Buffer.from(await zipResponse.arrayBuffer()));
    t.eq('browser-prepared package uses the dark/rose theme', [entries.get('index.html')?.toString('utf8').includes('data-theme="dark"'), entries.get('index.html')?.toString('utf8').includes('data-palette="rose"')], [true, true]);
    t.eq('the browser-consumed zip token is single use', (await fetch(anchor.href, { headers: { accept: '*/*' } })).status, 410);
    const fileUrl = await writeOfflineTree(ctx, entries);
    const offline = await ctx.browser.openPage();
    try {
      await offline.setViewport(1440, 900);
      const requests = await captureRequests(offline);
      await offline.goto(fileUrl);
      await offline.waitFor(`document.body.textContent.includes('离线包文档') && document.querySelector('.copy-btn') !== null`, 6000);
      // Table widths are recomputed after the embedded fonts finish loading.
      await offline.waitFor(`(() => {
        const table = document.querySelector('.markdown-body table[data-table-layout]');
        const wrap = table?.closest('.table-scroll');
        const cell = table?.querySelector('tbody tr td:nth-child(2)');
        const cols = table ? Array.from(table.querySelectorAll(':scope > colgroup[data-table-cols] > col')).map((col) => Math.round(parseFloat(col.style.width))) : [];
        return Boolean(table && wrap && cols.length >= 2 && cols[0] === 96 && cols[1] >= 1000)
          && Math.abs(table.getBoundingClientRect().width - wrap.getBoundingClientRect().width) <= 2
          && Boolean(cell && cell.getBoundingClientRect().height > 40);
      })()`, 5000);
      const state = await offline.evaluate(`(() => {
        const style = getComputedStyle(document.documentElement);
        return {
          theme: document.documentElement.dataset.theme,
          palette: document.documentElement.dataset.palette,
          primary: style.getPropertyValue('--md-sys-color-primary').trim(),
          surface: style.getPropertyValue('--md-sys-color-surface').trim(),
          bodyBg: getComputedStyle(document.body).backgroundColor,
          title: document.title,
          hljs: Boolean(window.hljs) && document.querySelector('code.hljs') !== null,
          copyButtons: document.querySelectorAll('.copy-btn').length,
          links: Array.from(document.querySelectorAll('.markdown-body a[href]')).map((a) => a.getAttribute('href')).filter((href) => href && !href.startsWith('#')),
          fonts: Array.from(document.fonts).map((face) => face.family),
          tables: (() => {
            const table = document.querySelector('.markdown-body table[data-table-layout]');
            const wrap = table?.closest('.table-scroll');
            const cols = table ? Array.from(table.querySelectorAll(':scope > colgroup[data-table-cols] > col')).map((col) => Math.round(parseFloat(col.style.width))) : [];
            const longCell = table?.querySelector('tbody tr td:nth-child(2)');
            return {
              layouts: document.querySelectorAll('.markdown-body table[data-table-layout]').length,
              cols,
              fills: Boolean(table && wrap && Math.abs(table.getBoundingClientRect().width - wrap.getBoundingClientRect().width) <= 2),
              scrollable: Boolean(wrap && wrap.scrollWidth > wrap.clientWidth + 1),
              longWrapped: Boolean(longCell && longCell.getBoundingClientRect().height > 40),
            };
          })(),
        };
      })()`);
      t.eq('offline package opens from file:// with its theme/palette applied', [state.theme, state.palette, state.primary, state.surface, state.bodyBg, state.title], ['dark', 'rose', '#ffb0cb', '#191114', 'rgb(25, 17, 20)', 'doc.md']);
      t.eq('offline page runs highlight.js, builds copy buttons and embeds fonts', [state.hljs, state.copyButtons >= 1, state.fonts.includes('Roboto') && state.fonts.includes('Roboto Mono')], [true, true, true]);
      t.eq('offline page applies the shared table layout and wraps the long URL column', [state.tables.layouts, state.tables.fills, state.tables.scrollable, state.tables.cols[0] === 96, state.tables.cols[1] >= 1000, state.tables.longWrapped], [1, true, false, true, true, true]);
      // Offline documents scroll natively on narrow viewports instead of inheriting
      // the app shell's fixed viewport lock.
      await offline.setViewport(390, 420);
      const narrowScroll = await offline.evaluate(`(() => { const se = document.scrollingElement; const overflowY = getComputedStyle(document.documentElement).overflowY; se.scrollTop = se.scrollHeight; return { overflowY, canScroll: se.scrollHeight > se.clientHeight + 1, scrolledTo: se.scrollTop }; })()`);
      t.eq('offline package keeps native page scrolling at 390px', [narrowScroll.overflowY !== 'hidden', narrowScroll.canScroll, narrowScroll.scrolledTo > 0], [true, true, true]);
      await offline.evaluate(`document.scrollingElement.scrollTop = 0`);
      await offline.setViewport(1440, 900);
      t.eq('offline links stay package-relative', [state.links.includes('guide.md.html'), state.links.includes('sub/index.html'), state.links.includes('page.html')], [true, true, true]);
      await offline.evaluate(`document.execCommand = () => true;`);
      await click(offline, '.copy-btn');
      const copied = await offline.waitFor(`document.querySelector('.copy-btn')?.dataset.copyState === 'copied' && document.querySelector('.copy-label')?.textContent === '已复制'`, 2500);
      const copyState = await offline.evaluate(`(() => { const button = document.querySelector('.copy-btn'); return { path: button?.querySelector('svg path')?.getAttribute('d'), animation: getComputedStyle(button.querySelector('svg')).animationName }; })()`);
      t.eq('offline copy button shows copied state, check glyph and pop animation', [copied, copyState.path, copyState.animation], [true, 'M20 6 9 17l-5-5', 'copy-feedback-pop']);
      t.eq('offline copy button returns to idle', await offline.waitFor(`document.querySelector('.copy-btn')?.dataset.copyState === 'idle' && document.querySelector('.copy-label')?.textContent === '复制'`, 5000), true);
      await offline.evaluate(`document.querySelector('.markdown-body a[href="guide.md.html"]')?.click()`);
      t.eq('offline package links navigate to generated document pages', await offline.waitFor(`location.pathname.endsWith('/guide.md.html') && document.body.textContent.includes('Guide')`, 4000), true);
      const external = requests.filter((url) => !url.startsWith('file:') && !url.startsWith('data:'));
      t.eq('offline package pages make zero external requests', external, []);
    } finally {
      await offline.close();
    }
  });
}

async function clientConfirmAndError(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    await mountExport(page, `${server.url}/doc.md`);
    await installDownloadCapture(page);
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*prepare=1*', requestStage: 'Request' }] });
    let mode = 'giant';
    page.cdp.on('Fetch.requestPaused', (params) => {
      const respond = (status, body) => page.send('Fetch.fulfillRequest', {
        requestId: params.requestId,
        responseCode: status,
        responseHeaders: [{ name: 'content-type', value: 'application/json; charset=utf-8' }],
        body: Buffer.from(JSON.stringify(body)).toString('base64'),
      }).catch(() => {});
      if (mode === 'giant') return respond(200, { token: 'tok-giant', name: 'doc.zip', size: 1073741825, files: 5 });
      if (mode === 'server-error') return respond(500, { error: '无法生成离线包，请稍后重试' });
      return respond(200, { error: 123 });
    });
    await page.evaluate(`window.__confirms = []; window.__confirmResult = false; window.confirm = (message) => { window.__confirms.push(message); return window.__confirmResult; };`);
    await startOfflineExport(page);
    t.eq('over-1GiB package asks for confirmation with the GB size', await page.waitFor(`window.__confirms.length === 1 && window.__confirms[0] === '离线包约 1.0 GB，是否继续导出？'`, 5000), true);
    t.eq('cancelling the >1GiB confirmation downloads nothing', [await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000), await page.evaluate(`window.__anchorDownloads.length`), await page.evaluate(`document.getElementById('export-html').disabled`)], [true, 0, false]);
    await page.evaluate(`window.__confirmResult = true; window.__anchorDownloads = [];`);
    await startOfflineExport(page);
    await waitForAnchorDownload(page, 1, 5000);
    const giant = await page.evaluate(`window.__anchorDownloads[0]`);
    t.eq('confirming the >1GiB package downloads with the returned token and name', [giant.href.includes('__mirador=offline&token=tok-giant'), giant.name, await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000)], [true, 'doc.zip', true]);
    await page.waitFor(`document.getElementById('export-html').disabled === false`, 2500);

    mode = 'server-error';
    await page.evaluate(`window.__anchorDownloads = [];`);
    await startOfflineExport(page);
    t.eq('offline server error shows the server message toast and restores controls', [await waitForToast(page, '无法生成离线包，请稍后重试', 5000), await page.evaluate(`window.__anchorDownloads.length`), await page.evaluate(`document.querySelector('.loading-overlay') === null`), await page.evaluate(`document.getElementById('export-html').disabled`)], [true, 0, true, false]);
    await page.evaluate(`document.getElementById('mirador-toast')?.remove()`);

    mode = 'bad-token';
    await startOfflineExport(page);
    t.eq('malformed prepare payload falls back to the generic offline error toast', await waitForToast(page, '导出离线包失败，请重试', 5000), true);
    await page.send('Fetch.disable');
  });
}

async function entryAndLimits(t, ctx) {
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    t.eq('Markdown export entry is enabled', (await fetchText(`${server.url}/doc.md?__mirador=export`)).status, 200);
    t.eq('Markdown offline prepare is enabled', (await fetchText(`${server.url}/doc.md?__mirador=offline&prepare=1`)).status, 200);
    t.eq('export entry on non-Markdown stays 404', (await fetchText(`${server.url}/page.html?__mirador=export`)).status, 404);
  });

  await withServer({ root: ctx.fixtureRoot, extraArgs: ['--folder-zip-max-bytes', '1'] }, async (server) => {
    const prepared = await fetchText(`${server.url}/doc.md?__mirador=offline&prepare=1`);
    t.eq('offline package over the folder-zip size cap is 413 JSON', [prepared.status, JSON.parse(prepared.text).error], [413, '离线包过大，无法导出']);
  });
}

export async function run(t, ctx) {
  const pic = await fixtureBytes(ctx, 'pic.png');
  await prepareProgressFixtures(ctx);
  await writeFile(join(ctx.fixtureRoot, 'sample.zip'), writeZip([
    ['docs/a.md', '# Archive A\n\n[Guide](guide.md) · [Page](page.html) · ![pic](pic.png)\n'],
    ['docs/guide.md', '# Archive Guide\n\n[Back](a.md)\n'],
    ['docs/page.html', '<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><h1>Archive HTML</h1></body></html>'],
    ['docs/style.css', 'body { color: rgb(1, 2, 3); }\n'],
    ['docs/pic.png', pic],
  ]));
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    await packageCheck(t, server);
    await tokenAndArchiveChecks(t, ctx, server);
    await offlineBrowserFlow(t, ctx, server);
    await clientConfirmAndError(t, ctx, server);
    await runOfflineProgressDetail(t, ctx, server);
  });
  await entryAndLimits(t, ctx);
  await assertOfflineServerCancel(t, ctx);
}
