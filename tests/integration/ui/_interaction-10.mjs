// UI-10: fonts, icons, on-demand assets, compression and zero external requests.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer, withPage, fetchText, newSettingsLink, sleep } from '../../support/harness.mjs';
import { click, rawRequest, captureRequests } from './_interaction-common.mjs';
import { islandRegistryContract, islandRuntimeDiagnostics, lazyIslandScheduling } from './_island-runtime.mjs';

const ASSET_SPECS = [
  ['app.js', 'text/javascript; charset=utf-8'],
  ['app.css', 'text/css; charset=utf-8'],
  ['tablelayout.js', 'text/javascript; charset=utf-8'],
  ['markdown.css', 'text/css; charset=utf-8'],
  ['highlight.js', 'text/javascript; charset=utf-8'],
  ['highlight.css', 'text/css; charset=utf-8'],
  ['hlworker.js', 'text/javascript; charset=utf-8'],
  ['formatworker-core.js', 'text/javascript; charset=utf-8'],
  ['formatworker-java.js', 'text/javascript; charset=utf-8'],
  ['web-tree-sitter.wasm', 'application/wasm'],
  ['tree-sitter-java_orchard.wasm', 'application/wasm'],
  ['roboto-latin-wght-normal.woff2', 'font/woff2'],
  ['roboto-latin-wght-italic.woff2', 'font/woff2'],
  ['roboto-mono-latin-wght-normal.woff2', 'font/woff2'],
  ['material-symbols-rounded.woff2', 'font/woff2'],
  ['material-symbols-rounded-ui.woff2', 'font/woff2'],
];
const PRELOADS = [
  'roboto-latin-wght-normal.woff2',
  'roboto-latin-wght-italic.woff2',
  'roboto-mono-latin-wght-normal.woff2',
  'material-symbols-rounded-ui.woff2',
];

const islandsOf = (html) => /data-islands="([^"]*)"/.exec(html)?.[1] ?? '';
const assetsRequested = (urls, server) => urls.filter((url) => url.startsWith(server.url)).map((url) => url.slice(server.url.length));

async function headAndAssets(t, server) {
  const { text: html } = await fetchText(`${server.url}/doc-plain.md`);
  const version = /v=([0-9a-f]{16})/.exec(html)?.[1] || '';
  const head = /<head>([\s\S]*?)<\/head>/.exec(html)?.[1] || '';
  t.eq('document head preloads the four UI fonts', PRELOADS.map((name) => head.includes(`<link rel="preload" href="/_assets/${name}?__mirador=asset&v=${version}" as="font" type="font/woff2" crossorigin>`)), [true, true, true, true]);
  t.eq('head loads app/markdown styles and app.js through marked asset URLs', [head.includes(`href="/_assets/markdown.css?__mirador=asset&v=${version}"`), head.includes(`href="/_assets/app.css?__mirador=asset&v=${version}"`), head.includes(`nonce="`) && head.includes(`src="/_assets/app.js?__mirador=asset&v=${version}"`)], [true, true, true]);
  t.eq('head has no external script, stylesheet, font or placeholder host', [/<script[^>]+src="https?:/.test(head), /<link[^>]+href="https?:/.test(head), /@font-face[^}]*url\(["']?https?:/.test(head), head.includes('mirador.invalid')], [false, false, false, false]);

  const css = (await rawRequest(`${server.url}/_assets/app.css?__mirador=asset&v=${version}`)).body.toString('utf8');
  t.eq('app.css substitutes the asset version into every @font-face URL', [css.includes('__MIRADOR_ASSET_VERSION__'), css.includes('mirador.invalid'), css.includes(`/_assets/roboto-latin-wght-normal.woff2?__mirador=asset&v=${version}`), css.includes(`/_assets/material-symbols-rounded-ui.woff2?__mirador=asset&v=${version}`)], [false, false, true, true]);
  t.eq('app.css declares every font-face and UI icon family', ['font-family:Roboto;', 'font-family:Roboto Mono;', 'font-family:Material Symbols Rounded;', 'font-family:Material Symbols Rounded UI;', '.icon.material-symbols-rounded:before', 'content:attr(data-icon)'].every((needle) => css.includes(needle)), true);
  t.eq('app.css contains no external http(s) resource URL', /url\(\s*["']?https?:/.test(css), false);

  for (const [name, mime] of ASSET_SPECS) {
    const response = await rawRequest(`${server.url}/_assets/${name}?__mirador=asset&v=${version}`);
    const magic = response.body.subarray(0, 4).toString('hex');
    let bodyOk = response.body.length > 0;
    if (mime === 'font/woff2') bodyOk = magic === '774f4632' && response.body.length > 10_000;
    if (mime === 'application/wasm') bodyOk = magic === '0061736d';
    if (name === 'app.css') bodyOk = response.body.includes(Buffer.from(`v=${version}`));
    if (name === 'tablelayout.js') bodyOk = response.body.includes(Buffer.from('data-table-layout')) && response.body.includes(Buffer.from('data-table-nowrap'));
    t.eq(`asset ${name} has MIME, immutable cache, nosniff and a real payload`, [response.status, response.headers['content-type'], response.headers['cache-control'], response.headers['x-content-type-options'], bodyOk], [200, mime, 'public, max-age=31536000, immutable', 'nosniff', true]);
  }
  const fullFont = await rawRequest(`${server.url}/_assets/material-symbols-rounded.woff2?__mirador=asset&v=${version}`);
  t.eq('the full Material Symbols fallback font is a large ~5MB woff2', fullFont.headers['content-type'] === 'font/woff2' && fullFont.body.length > 5_000_000, true);

  t.eq('asset URL without the internal marker is an ordinary missing file path', (await rawRequest(`${server.url}/_assets/app.js`)).status, 404);
  t.eq('asset URL with the wrong internal marker is 404 too', (await rawRequest(`${server.url}/_assets/app.css?__mirador=nav`)).status, 404);

  const gzipDoc = await rawRequest(`${server.url}/doc-plain.md`, { 'accept-encoding': 'gzip' });
  t.eq('HTML pages are gzip-compressed with Vary: accept-encoding', [gzipDoc.headers['content-encoding'], gzipDoc.headers.vary, gzipDoc.body.subarray(0, 2).toString('hex')], ['gzip', 'accept-encoding', '1f8b']);
  const brCss = await rawRequest(`${server.url}/_assets/app.css?__mirador=asset&v=${version}`, { 'accept-encoding': 'br' });
  const gzCss = await rawRequest(`${server.url}/_assets/app.css?__mirador=asset&v=${version}`, { 'accept-encoding': 'gzip' });
  const plainCss = await rawRequest(`${server.url}/_assets/app.css?__mirador=asset&v=${version}`);
  t.eq('assets negotiate brotli/gzip and keep Vary: accept-encoding', [brCss.headers['content-encoding'], gzCss.headers['content-encoding'], brCss.headers.vary, gzCss.headers.vary, brCss.body.length < plainCss.body.length, gzCss.body.length < plainCss.body.length], ['br', 'gzip', 'accept-encoding', 'accept-encoding', true, true]);
}

async function islandsMatrix(t, server) {
  const expected = [
    ['/doc-plain.md', 'appearance nav islandhead more totop scrollbar filetools toc code linetarget export'],
    ['/doc-code.md', 'appearance nav islandhead more totop scrollbar filetools toc code linetarget export'],
    ['/code.rs', 'appearance nav islandhead more totop scrollbar filetools source minimap'],
    ['/code.rs?raw=1', 'appearance nav islandhead more totop scrollbar filetools source minimap'],
    ['/', 'appearance nav dirrows dirzip more totop scrollbar'],
    ['/icons/', 'appearance nav dirrows dirzip more totop scrollbar'],
    ['/sample.zip/', 'appearance nav islandhead more dirrows dirzip totop scrollbar'],
    ['/encrypted.zip/', 'appearance nav archive totop scrollbar'],
  ];
  for (const [path, manifest] of expected) {
    const { text } = await fetchText(`${server.url}${path}`);
    t.eq(`island manifest for ${path}`, islandsOf(text), manifest);
  }
  for (const path of ['/code.rs', '/code.rs?raw=1', '/', '/icons/']) {
    const { text } = await fetchText(`${server.url}${path}`);
    const manifest = islandsOf(text);
    t.eq(`${path} never mounts document-only islands`, ['toc', 'code', 'linetarget', 'export'].some((name) => manifest.split(' ').includes(name)), false);
  }
  const all = (await Promise.all(expected.slice(0, 7).map(([path]) => fetchText(`${server.url}${path}`)))).map(({ text }) => islandsOf(text)).join(' ');
  t.eq('settings island is never mounted on main-origin pages', all.includes('settings'), false);
  t.eq('archive island appears only on the encrypted password prompt', [islandsOf((await fetchText(`${server.url}/sample.zip/`)).text).includes('archive'), islandsOf((await fetchText(`${server.url}/encrypted.zip/`)).text).includes('archive')], [false, true]);

  const link = newSettingsLink(server);
  const headers = { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
  const exchange = await fetch(link, { redirect: 'manual', headers });
  const cookie = (exchange.headers.get('set-cookie') || '').split(';')[0];
  const location = new URL(exchange.headers.get('location'), link).toString();
  const { text: settings } = await fetchText(location, { headers: { ...headers, cookie } });
  t.eq('settings page is the only page carrying the settings island', [islandsOf(settings), /<title>设置 · mirador<\/title>/.test(settings), /<html[^>]*lang="zh-CN"/.test(settings)], ['settings', true, true]);
}

async function highlightAndIcons(t, ctx, server) {
  await withPage(ctx.browser, async (page) => {
    await page.setViewport(1440, 900);
    const reqs = await captureRequests(page);

    // Directory icons.
    await page.goto(`${server.url}/icons/`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('dirrows')`, 3000);
    const icons = await page.evaluate(`(() => Array.from(document.querySelectorAll('.dir-row')).map((row) => {
      const wrap = row.querySelector('.file-icon');
      const svg = wrap?.querySelector('svg');
      const glyph = wrap?.querySelector('.icon');
      const style = wrap ? getComputedStyle(wrap) : null;
      return { file: row.dataset.file || 'folder', kind: row.dataset.kind, svgClass: svg?.getAttribute('class') || null, svgColor: svg ? svg.outerHTML.includes('fill="currentColor"') : false, glyph: glyph?.dataset.icon || null, bg: style?.backgroundColor || '', size: wrap ? [Math.round(wrap.getBoundingClientRect().width), Math.round(wrap.getBoundingClientRect().height)] : null, script: svg ? /<script|href="http/.test(svg.outerHTML) : false };
    }))()`);
    const byFile = Object.fromEntries(icons.map((icon) => [icon.file, icon]));
    t.eq('known extensions and names map to embedded SVG file icons', [['a.md', 'markdown'], ['b.json', 'json'], ['c.js', 'javascript'], ['d.rs', 'rust'], ['e.css', 'css'], ['Dockerfile', 'docker'], ['Makefile', 'makefile'], ['.env', 'settings'], ['.gitignore', 'settings'], ['.gitmodules', 'settings'], ['.gitattributes', 'settings'], ['.editorconfig', 'settings'], ['.npmrc', 'settings'], ['.nvmrc', 'settings'], ['Cargo.lock', 'toml']].every(([file, icon]) => byFile[file]?.svgClass === `file-type-icon file-type-icon-${icon}` && byFile[file]?.svgColor), true);
    t.eq('unknown file types fall back to the draft Material Symbols glyph', [byFile['unknown.xyz']?.svgClass, byFile['unknown.xyz']?.glyph], [null, 'draft']);
    t.eq('folders use the folder Material Symbols glyph inside the same 40px block', [byFile.folder?.glyph, byFile.folder?.size, byFile.folder?.bg, byFile['a.md']?.bg, byFile.folder?.bg === byFile['a.md']?.bg], ['folder', [40, 40], byFile['a.md']?.bg, byFile['a.md']?.bg, true]);
    t.eq('every file icon block is 40px on the shared neutral background', icons.every((icon) => icon.size?.[0] === 40 && icon.size?.[1] === 40 && icon.bg === icons[0].bg), true);
    t.eq('embedded file icons never contain scripts or external references', icons.every((icon) => icon.script === false), true);
    // Directory sorting icon: swap_vert is part of the UI subset, so the page
    // never falls back to the 5MB full Material Symbols font.
    await page.evaluate(`document.fonts.ready.then(() => true)`);
    const dirRequests = assetsRequested(reqs, server);
    const sortIcon = await page.evaluate(`(() => {
      const el = document.querySelector('.dir-sort-open .icon');
      const button = document.querySelector('.dir-sort-open');
      return {
        icon: el?.dataset.icon || '',
        glyph: el ? getComputedStyle(el, '::before').content : '',
        family: el ? getComputedStyle(el).fontFamily : '',
        text: button?.textContent.trim() || '',
      };
    })()`);
    t.eq('directory sort 排序 uses swap_vert from the embedded UI subset and never requests the 5MB fallback',
      [sortIcon.icon, sortIcon.glyph, sortIcon.text, /Material Symbols Rounded UI/.test(sortIcon.family),
        dirRequests.some((url) => url.startsWith('/_assets/material-symbols-rounded-ui.woff2')),
        dirRequests.some((url) => url.startsWith('/_assets/material-symbols-rounded.woff2'))],
      ['swap_vert', '"swap_vert"', '排序', true, true, false]);

    // Source page: highlight assets + on-demand workers.
    reqs.length = 0;
    await page.goto(`${server.url}/code.rs`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('source')`, 3000);
    await page.waitFor(`document.querySelector('.source-wrap code')?.classList.contains('hljs')`, 5000);
    const sourceRequests = assetsRequested(reqs, server);
    t.eq('normal source page loads highlight.js/css and highlights the code', [sourceRequests.some((url) => url.startsWith('/_assets/highlight.js')), sourceRequests.some((url) => url.startsWith('/_assets/highlight.css')), await page.evaluate(`document.querySelector('.source-wrap code')?.className.includes('language-rust') && document.querySelector('.source-wrap code')?.className.includes('hljs')`)], [true, true, true]);
    t.eq('normal source page does not preload the highlight or format workers', [sourceRequests.some((url) => url.includes('hlworker.js')), sourceRequests.some((url) => url.includes('formatworker')), sourceRequests.some((url) => url.includes('.wasm'))], [false, false, false]);

    // Text-safe icons render through ::before ligatures.
    const iconState = await page.evaluate(`({
      clean: Array.from(document.querySelectorAll('.icon.material-symbols-rounded')).every((el) => el.textContent.trim() === ''),
      appearanceText: document.getElementById('appearance-toggle')?.textContent.trim(),
      appearanceGlyph: getComputedStyle(document.querySelector('#appearance-toggle .icon'), '::before').content,
      navGlyph: getComputedStyle(document.querySelector('#nav-toggle .icon'), '::before').content,
      copyText: document.getElementById('copy-file')?.textContent.trim(),
      copyGlyph: getComputedStyle(document.querySelector('#copy-file .icon'), '::before').content,
      copyIcon: document.querySelector('#copy-file .icon')?.dataset.icon,
      glyphAttr: getComputedStyle(document.querySelector('.icon.material-symbols-rounded'), '::before').content,
    })`);
    t.eq('icon glyphs render via data-icon/::before and keep button text clean', [iconState.clean, iconState.appearanceText, iconState.appearanceGlyph, iconState.navGlyph, iconState.copyText, iconState.copyGlyph, iconState.copyIcon], [true, '', '"palette"', '"menu"', '复制', '"content_copy"', 'content_copy']);
    t.eq('every icon carries an explicit data-icon text for the pseudo-element', await page.evaluate(`Array.from(document.querySelectorAll('.icon.material-symbols-rounded')).every((el) => (el.dataset.icon || '').length > 0)`), true);

    // Document with/without code.
    reqs.length = 0;
    await page.goto(`${server.url}/doc-code.md`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('code')`, 3000);
    await page.waitFor(`document.querySelector('.markdown-body pre code.hljs') !== null`, 5000);
    t.eq('document with a <pre> loads highlight assets and highlights it', [assetsRequested(reqs, server).some((url) => url.startsWith('/_assets/highlight.js')), await page.evaluate(`document.querySelector('.markdown-body pre code')?.classList.contains('hljs')`)], [true, true]);
    reqs.length = 0;
    await page.goto(`${server.url}/doc-plain.md`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 3000);
    const plainRequests = assetsRequested(reqs, server);
    t.eq('document without code never requests highlight assets', [plainRequests.some((url) => url.includes('highlight')), await page.evaluate(`document.querySelectorAll('.markdown-body pre').length === 0`)], [false, true]);

    // Zero external requests and font preload behaviour on a document page.
    t.eq('document page makes only same-origin (or data:) requests', reqs.filter((url) => /^https?:/.test(url)).every((url) => url.startsWith(server.url)), true);
    t.eq('document page fetches only the four preloaded UI fonts, not the full 5MB fallback', [PRELOADS.every((name) => plainRequests.some((url) => url.startsWith(`/_assets/${name}`))), plainRequests.some((url) => url.startsWith('/_assets/material-symbols-rounded.woff2'))], [true, false]);
    t.eq('every asset request carries the internal marker and version', plainRequests.filter((url) => url.startsWith('/_assets/')).every((url) => url.includes('__mirador=asset&v=')), true);

    // Format worker is requested only when formatting runs.
    reqs.length = 0;
    await page.goto(`${server.url}/icons/b.json`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('source')`, 3000);
    await click(page, '#format-toggle');
    await page.waitFor(`document.querySelector('.source-format-view code') !== null`, 6000);
    const formatRequests = assetsRequested(reqs, server);
    t.eq('formatting loads the format worker on demand', [formatRequests.some((url) => url.startsWith('/_assets/formatworker-core.js')), formatRequests.some((url) => url.includes('hlworker.js'))], [true, false]);

    // Oversized single code block hands highlight to the worker.
    await writeFile(join(ctx.fixtureRoot, 'huge.rs'), 'fn huge() {\n' + '    let value = 1; // ' + 'x'.repeat(270 * 1024) + '\n}\n');
    reqs.length = 0;
    await page.goto(`${server.url}/huge.rs`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('source')`, 3000);
    const hugeDone = await page.waitFor(`document.querySelector('.source-wrap code')?.classList.contains('hljs') === true || document.querySelector('.source-wrap code')?.dataset.highlightSkipped === '1'`, 10000);
    const hugeAssets = assetsRequested(reqs, server);
    t.eq('oversized single-block source requests hlworker.js on demand', [hugeDone, hugeAssets.some((url) => url.startsWith('/_assets/hlworker.js')), hugeAssets.some((url) => url.includes('formatworker'))], [true, true, false]);
  });
}

async function liteAndAlwaysOn(t, ctx, server) {
  // Lightweight source mode: no source/minimap islands and no highlight assets.
  const bigLines = [...Array.from({ length: 59 }, (_, index) => `line ${index + 1}`), 'END-OF-BIG-FILE'];
  await writeFile(join(ctx.fixtureRoot, 'big.txt'), `${bigLines.join('\n')}\n`);
  await withServer({ root: ctx.fixtureRoot, noSettings: true, extraArgs: ['--max-preview', '150'] }, async (lite) => {
    const { text } = await fetchText(`${lite.url}/big.txt`);
    t.eq('oversized text source switches to lightweight mode without source/minimap islands', [/data-source-lite="1"/.test(text), islandsOf(text), text.includes('/_assets/highlight.js'), text.includes('END-OF-BIG-FILE')], [true, 'appearance nav islandhead more totop scrollbar filetools', false, true]);
    await withPage(ctx.browser, async (page) => {
      const reqs = await captureRequests(page);
      await page.goto(`${lite.url}/big.txt`);
      await page.mustWaitFor(`document.body.dataset.sourceLite === '1' && Boolean(document.querySelector('.source-wrap pre.code'))`, 5000, 'lightweight source page');
      const state = await page.evaluate(`(() => {
        const code = document.querySelector('.source-wrap pre.code');
        const text = code?.textContent || '';
        return {
          lite: document.body.dataset.sourceLite || '',
          text,
          lines: text.split('\\n').filter((line) => line.length > 0).length,
          startsAtFirst: text.startsWith('line 1'),
          hasLastNumbered: text.includes('line 59'),
          hasEndMarker: text.includes('END-OF-BIG-FILE'),
          actions: Array.from(document.querySelectorAll('.island-head .action')).map((el) => el.textContent.trim()),
          findOpen: Boolean(document.getElementById('find-open')),
          formatToggle: Boolean(document.getElementById('format-toggle')),
          minimap: Boolean(document.querySelector('.minimap')),
          sourceWrap: Boolean(document.querySelector('.source-wrap')),
        };
      })()`);
      const requests = assetsRequested(reqs, lite);
      t.eq('UI-10 lightweight source renders every generated line in the browser with copy/download actions only',
        [state.lite, state.startsAtFirst, state.hasLastNumbered, state.hasEndMarker, state.lines, state.actions.join('|'),
          state.findOpen, state.formatToggle, state.minimap, state.sourceWrap, requests.some((url) => url.includes('highlight'))],
        ['1', true, true, true, 60, '复制|下载', false, false, false, true, false], JSON.stringify(state));
    });
  });
}

export async function run(t, ctx) {
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    await headAndAssets(t, server);
    await islandsMatrix(t, server);
    await highlightAndIcons(t, ctx, server);
    await liteAndAlwaysOn(t, ctx, server);
    await islandRegistryContract(t, ctx, server);
    await islandRuntimeDiagnostics(t, ctx, server);
    await lazyIslandScheduling(t, ctx, server);
  });
}
