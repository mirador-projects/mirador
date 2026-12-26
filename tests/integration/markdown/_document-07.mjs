// MD-07: oversized Markdown falls back to a lightweight source page. Checks
// `--max-preview` boundaries, HTML/media exceptions, chunking, UTF-16 labels,
// search skipping, copy/download and no-JS readability with the real binary.

import { utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, withPage, withServer } from '../../support/harness.mjs';
import { settle, stubClipboard } from './_markdown-helpers.mjs';

const LITE_ISLANDS = 'appearance nav search islandhead more totop scrollbar filetools';

function sizedMarkdown(bytes) {
  const prefix = '# Exact\n\n';
  return prefix + 'x'.repeat(bytes - prefix.length - 1) + '\n';
}

export async function runMd07(t, ctx) {
  const root = ctx.fixtureRoot;

  // --- generated corpus ---------------------------------------------------
  const bigText = `# Big\n\nbigonlyneedle\n\n${'filler filler filler filler filler\n'.repeat(80)}BIG_END_MARKER\n`;
  const exactText = sizedMarkdown(1024);
  const overText = sizedMarkdown(1025);
  const htmlBig = `<!doctype html>\n<html><body><h1>Page</h1><p>${'html content '.repeat(150)}</p><p>HTML_END_MARKER</p></body></html>\n`;
  const pngBytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(4096, 0xab)]);

  const chunkedLines = ['# Chunked'];
  for (let i = 0; i < 600; i += 1) chunkedLines.push(`line ${String(i).padStart(3, '0')} ${'x'.repeat(430)}`);
  chunkedLines.push('CHUNK_END_MARKER');
  const chunkedText = `${chunkedLines.join('\n')}\n`;
  const chunkedSplitLines = chunkedText.split('\n').length;
  const wideText = `# Wide\n\n${'x'.repeat(270000)}\nWIDE_END_MARKER\n`;
  const tallLines = ['# Tall'];
  for (let i = 0; i < 700; i += 1) tallLines.push(`line ${String(i).padStart(3, '0')} ${'y'.repeat(80)}`);
  tallLines.push('TALL_END_MARKER');
  const tallText = `${tallLines.join('\n')}\n`;
  const edgeLines = ['# Edge'];
  for (let i = 0; i < 497; i += 1) edgeLines.push(`line ${String(i).padStart(3, '0')} ${'z'.repeat(530)}`);
  edgeLines.push('EDGE_END_MARKER');
  const edgeText = `${edgeLines.join('\n')}\n`;

  const utf16Text = `# 中文标题\n\n${'中文内容 filler\n'.repeat(80)}UTF16_END_MARKER\n`;
  const utf16Bytes = Buffer.alloc(2 + utf16Text.length * 2);
  utf16Bytes.writeUInt16LE(0xfeff, 0);
  for (let i = 0; i < utf16Text.length; i += 1) utf16Bytes.writeUInt16LE(utf16Text.charCodeAt(i), 2 + i * 2);

  const mutableOld = `# Mutable\n\nOLD_MARKER\n\n${'mutable filler line\n'.repeat(60)}`;
  const mutableNew = mutableOld.replace('OLD_MARKER', 'NEW_MARKER');
  if (Buffer.byteLength(mutableOld) !== Buffer.byteLength(mutableNew)) throw new Error('mutable fixture must keep its size');

  await writeFile(join(root, 'big.md'), bigText);
  await writeFile(join(root, 'exact.md'), exactText);
  await writeFile(join(root, 'over.md'), overText);
  await writeFile(join(root, 'page-big.html'), htmlBig);
  await writeFile(join(root, 'big.png'), pngBytes);
  await writeFile(join(root, 'chunked.md'), chunkedText);
  await writeFile(join(root, 'wide.md'), wideText);
  await writeFile(join(root, 'tall.md'), tallText);
  await writeFile(join(root, 'edge.md'), edgeText);
  await writeFile(join(root, 'utf16big.md'), utf16Bytes);
  const mutablePath = join(root, 'mutable.md');
  await writeFile(mutablePath, mutableOld);
  const fixed = new Date(Date.now() - 90_000);
  await utimes(mutablePath, fixed, fixed);

  // --- server with --max-preview 1K ---------------------------------------
  await withServer({ root, extraArgs: ['--max-preview', '1K'] }, async (server) => {
    // Oversized Markdown -> light source page.
    const big = await fetchText(`${server.url}/big.md`);
    t.eq('MD-07 oversized markdown responds 200', big.status, 200);
    t.eq('MD-07 oversized markdown is not a download', big.headers.get('content-disposition'), null);
    t.includes('MD-07 oversized markdown is a source page', big.text, 'data-page="source"');
    t.includes('MD-07 oversized markdown marks light source', big.text, 'data-source-lite="1"');
    t.eq('MD-07 light source island manifest', (big.text.match(/data-islands="([^"]*)"/) || [])[1], LITE_ISLANDS);
    t.excludes('MD-07 light source has no markdown body', big.text, 'class="markdown-body"');
    t.excludes('MD-07 light source has no TOC rail', big.text, 'id="toc-rail"');
    t.excludes('MD-07 light source has no TOC slot', big.text, 'id="toc-slot"');
    t.excludes('MD-07 light source has no export buttons', big.text, 'id="export-png"');
    t.excludes('MD-07 light source has no find entry', big.text, 'id="find-open"');
    t.excludes('MD-07 light source has no find panel', big.text, 'id="find-panel"');
    t.excludes('MD-07 light source has no format button', big.text, 'format-toggle');
    t.excludes('MD-07 light source has no preview action', big.text, 'aria-label="预览"');
    t.excludes('MD-07 light source does not load highlight.js', big.text, 'highlight.js');
    t.excludes('MD-07 light source does not load highlight.css', big.text, 'highlight.css');
    t.excludes('MD-07 light source has no line anchors', big.text, 'id="L1"');
    t.includes('MD-07 light source shows full text escaped', big.text, '# Big');
    t.includes('MD-07 light source keeps end marker', big.text, 'BIG_END_MARKER');
    t.includes('MD-07 light source explains the fallback', big.text, '已改用轻量源码模式');
    t.includes('MD-07 light source still offers copy', big.text, 'id="copy-file"');
    t.includes('MD-07 light source still offers download', big.text, 'href="/big.md?download=1"');
    t.includes('MD-07 light source title', big.text, '<title>big.md · 源码 · mirador</title>');
    t.includes('MD-07 light source metadata says Markdown', big.text, '>Markdown<');

    const rawBig = await fetchText(`${server.url}/big.md?raw=1`);
    t.includes('MD-07 raw=1 on oversized markdown is also light', rawBig.text, 'data-source-lite="1"');
    t.eq('MD-07 raw=1 light island manifest', (rawBig.text.match(/data-islands="([^"]*)"/) || [])[1], LITE_ISLANDS);
    t.includes('MD-07 raw=1 keeps full source', rawBig.text, 'BIG_END_MARKER');

    const download = await fetchText(`${server.url}/big.md?download=1`);
    t.includes('MD-07 download of oversized markdown is an attachment', download.headers.get('content-disposition') || '', 'attachment');
    t.eq('MD-07 download returns original bytes', download.text, bigText);
    t.includes('MD-07 download has markdown content type', download.headers.get('content-type') || '', 'text/markdown');

    // Exact boundary: equal renders Markdown, one byte over is light.
    const exact = await fetchText(`${server.url}/exact.md`);
    t.includes('MD-07 size equal to max-preview still renders markdown', exact.text, 'class="markdown-body"');
    t.excludes('MD-07 size equal to max-preview is not light', exact.text, 'data-source-lite');
    const over = await fetchText(`${server.url}/over.md`);
    t.includes('MD-07 size over max-preview is light', over.text, 'data-source-lite="1"');
    t.excludes('MD-07 size over max-preview is not markdown', over.text, 'class="markdown-body"');
    const rawExact = await fetchText(`${server.url}/exact.md?raw=1`);
    t.includes('MD-07 raw=1 at the limit is the normal source page', rawExact.text, 'data-page="source"');
    t.excludes('MD-07 raw=1 at the limit is not light', rawExact.text, 'data-source-lite');
    t.includes('MD-07 raw=1 at the limit still offers preview', rawExact.text, 'aria-label="预览"');
    t.includes('MD-07 raw=1 at the limit loads highlight assets', rawExact.text, 'highlight.js');
    const rawOver = await fetchText(`${server.url}/over.md?raw=1`);
    t.includes('MD-07 raw=1 over the limit is light', rawOver.text, 'data-source-lite="1"');
    t.eq('MD-07 raw=1 over the limit island manifest', (rawOver.text.match(/data-islands="([^"]*)"/) || [])[1], LITE_ISLANDS);

    // HTML renders raw while its source page is light.
    const html = await fetchText(`${server.url}/page-big.html`);
    t.eq('MD-07 oversized HTML keeps raw content type', html.headers.get('content-type'), 'text/html');
    t.eq('MD-07 oversized HTML has no CSP', html.headers.get('content-security-policy'), null);
    t.includes('MD-07 oversized HTML renders raw document', html.text, '<h1>Page</h1>');
    t.includes('MD-07 oversized HTML keeps end marker', html.text, 'HTML_END_MARKER');
    t.excludes('MD-07 oversized HTML is not wrapped in light shell', html.text, 'data-source-lite');
    const htmlRaw = await fetchText(`${server.url}/page-big.html?raw=1`);
    t.includes('MD-07 oversized HTML source is light', htmlRaw.text, 'data-source-lite="1"');
    t.eq('MD-07 oversized HTML source island manifest', (htmlRaw.text.match(/data-islands="([^"]*)"/) || [])[1], LITE_ISLANDS);
    t.includes('MD-07 oversized HTML source keeps full text', htmlRaw.text, 'HTML_END_MARKER');
    t.includes('MD-07 oversized HTML source still offers preview', htmlRaw.text, 'aria-label="预览"');
    t.includes('MD-07 oversized HTML source still offers download', htmlRaw.text, 'href="/page-big.html?download=1"');
    t.excludes('MD-07 oversized HTML source has no highlight assets', htmlRaw.text, 'highlight.js');

    // Media is not limited by --max-preview.
    const image = await fetchText(`${server.url}/big.png`);
    t.eq('MD-07 oversized image status', image.status, 200);
    t.eq('MD-07 oversized image keeps MIME', image.headers.get('content-type'), 'image/png');
    t.eq('MD-07 oversized image is not an attachment', image.headers.get('content-disposition'), null);
    const imageBytes = Buffer.from(await (await fetch(`${server.url}/big.png`)).arrayBuffer());
    t.eq('MD-07 oversized image bytes match the file', imageBytes.equals(pngBytes), true);
    const imageDownload = await fetch(`${server.url}/big.png?download=1`);
    t.includes('MD-07 oversized image download is an attachment', imageDownload.headers.get('content-disposition') || '', 'attachment');
    t.eq('MD-07 oversized image download bytes match', Buffer.from(await imageDownload.arrayBuffer()).equals(pngBytes), true);

    // Search skips oversized content but keeps filename matches.
    const contentOnly = await fetchText(`${server.url}/search?__mirador=search&q=bigonlyneedle`);
    t.excludes('MD-07 search skips oversized markdown content', contentOnly.text, 'big.md');
    const nameHit = await fetchText(`${server.url}/search?__mirador=search&q=big`);
    t.includes('MD-07 search still returns oversized file by name', nameHit.text, 'href="/big.md"');
    t.excludes('MD-07 search oversized name hit has no content lines', nameHit.text, 'big.md#L');
    const normalHit = await fetchText(`${server.url}/search?__mirador=search&q=smallneedle`);
    t.includes('MD-07 normal markdown search hit lands on line', normalHit.text, 'href="/normal.md#L3"');

    // Encoding label and download bytes for an oversized UTF-16LE document.
    const utf16 = await fetchText(`${server.url}/utf16big.md`);
    t.includes('MD-07 oversized UTF-16 markdown is light', utf16.text, 'data-source-lite="1"');
    t.includes('MD-07 oversized UTF-16 markdown decodes heading', utf16.text, '中文标题');
    t.includes('MD-07 oversized UTF-16 markdown decodes end marker', utf16.text, 'UTF16_END_MARKER');
    t.includes('MD-07 oversized UTF-16 label is shown', utf16.text, 'UTF-16LE BOM');
    t.includes('MD-07 oversized UTF-16 copy charset', utf16.text, 'data-charset="UTF-16LE"');
    const utf16Download = await fetch(`${server.url}/utf16big.md?download=1`);
    const utf16DownloadBytes = Buffer.from(await utf16Download.arrayBuffer());
    t.eq('MD-07 oversized UTF-16 download returns original bytes', utf16DownloadBytes.equals(utf16Bytes), true);
    t.includes('MD-07 oversized UTF-16 download charset', (utf16Download.headers.get('content-type') || '').toLowerCase(), 'charset=utf-16le');

    // Chunking rules: >256KB AND >500 lines.
    const chunked = await fetchText(`${server.url}/chunked.md`);
    t.includes('MD-07 chunked light source is marked', chunked.text, 'data-source-lite="1"');
    t.includes('MD-07 chunked light source uses source-chunked', chunked.text, 'source-wrap source-chunked');
    t.eq('MD-07 chunked light source has two chunks', (chunked.text.match(/class="source-chunk"/g) || []).length, Math.ceil(chunkedSplitLines / 500));
    t.includes('MD-07 chunked light source reports total lines', chunked.text, `data-source-lines="${chunkedSplitLines}"`);
    t.includes('MD-07 chunked light source reports chunk lines', chunked.text, 'data-chunk-lines="500"');
    t.includes('MD-07 chunked light source keeps full text', chunked.text, 'CHUNK_END_MARKER');
    t.excludes('MD-07 chunked light source has no line anchors', chunked.text, 'id="L1"');
    const wide = await fetchText(`${server.url}/wide.md`);
    t.includes('MD-07 >256KB few-line markdown is light', wide.text, 'data-source-lite="1"');
    t.excludes('MD-07 >256KB few-line markdown is not chunked', wide.text, 'source-chunked');
    t.includes('MD-07 >256KB few-line markdown keeps end marker', wide.text, 'WIDE_END_MARKER');
    const tall = await fetchText(`${server.url}/tall.md`);
    t.includes('MD-07 >500-line markdown is light', tall.text, 'data-source-lite="1"');
    t.excludes('MD-07 >500-line markdown under 256KB is not chunked', tall.text, 'source-chunked');
    t.includes('MD-07 >500-line markdown keeps end marker', tall.text, 'TALL_END_MARKER');
    const edge = await fetchText(`${server.url}/edge.md`);
    t.includes('MD-07 500 split-lines markdown is light', edge.text, 'data-source-lite="1"');
    t.excludes('MD-07 500 split-lines markdown is not chunked', edge.text, 'source-chunked');
    t.includes('MD-07 500 split-lines markdown keeps end marker', edge.text, 'EDGE_END_MARKER');

    // Lightweight source reads the file directly: same size + restored mtime edits show up.
    const oldPage = await fetchText(`${server.url}/mutable.md`);
    t.includes('MD-07 mutable light source shows old marker', oldPage.text, 'OLD_MARKER');
    await writeFile(mutablePath, mutableNew);
    await utimes(mutablePath, fixed, fixed);
    const newPage = await fetchText(`${server.url}/mutable.md`);
    t.includes('MD-07 mutable light source reflects same-size same-mtime edit', newPage.text, 'NEW_MARKER');
    t.excludes('MD-07 mutable light source is not stale', newPage.text, 'OLD_MARKER');

    // --- real browser: no markdown islands, full text, copy, no-JS ---------
    await withPage(ctx.browser, async (page) => {
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/big.md`);
      t.eq('MD-07 browser loads light source', await page.waitFor(`document.body.dataset.sourceLite === '1'`, 3000), true);
      await settle(page, 150);
      const state = await page.evaluate(`(() => ({
        page: document.body.dataset.page,
        islands: document.body.dataset.islands,
        mounted: (window.__miradorIslands && window.__miradorIslands.mounted) || [],
        errors: (window.__miradorIslands && window.__miradorIslands.errors) || [],
        markdownBody: document.querySelector('.markdown-body') !== null,
        codeBlock: document.querySelector('.code-block') !== null,
        codeBar: document.querySelector('.code-bar') !== null,
        copyBtn: document.querySelector('.copy-btn') !== null,
        tocRail: document.querySelector('#toc-rail') !== null,
        exportPng: document.querySelector('#export-png') !== null,
        findOpen: document.querySelector('#find-open') !== null,
        highlightScript: document.querySelector('script[src*="highlight"]') !== null,
        highlightStyle: document.querySelector('link[href*="highlight"]') !== null,
        copyFile: document.querySelector('#copy-file') !== null,
        downloadHref: document.querySelector('a[href="/big.md?download=1"]') !== null,
        text: document.body.textContent || '',
        preText: document.querySelector('.source-wrap pre.code code')?.textContent || '',
      }))()`);
      t.eq('MD-07 browser light page kind', state.page, 'source');
      t.eq('MD-07 browser light island manifest', state.islands, LITE_ISLANDS);
      t.eq('MD-07 browser mounts no source/minimap/toc/code/linetarget/media/export islands', ['source', 'minimap', 'toc', 'code', 'linetarget', 'media', 'export'].every((name) => !state.mounted.includes(name)), true, JSON.stringify(state.mounted));
      t.eq('MD-07 browser island bootstrap has no errors', state.errors.length, 0);
      t.eq('MD-07 browser light source has no markdown body/code bar/toc/export/find', [state.markdownBody, state.codeBlock, state.codeBar, state.copyBtn, state.tocRail, state.exportPng, state.findOpen], [false, false, false, false, false, false, false]);
      t.eq('MD-07 browser light source loads no highlight assets', [state.highlightScript, state.highlightStyle], [false, false]);
      t.eq('MD-07 browser light source still offers copy and download', [state.copyFile, state.downloadHref], [true, true]);
      t.includes('MD-07 browser can read the whole source in the DOM', state.preText, '# Big');
      t.includes('MD-07 browser source text keeps the end marker', state.preText, 'BIG_END_MARKER');
      t.includes('MD-07 browser body text keeps the end marker', state.text, 'BIG_END_MARKER');

      // Copy-full-text still works on the lightweight page.
      await stubClipboard(page);
      await page.evaluate(`document.querySelector('#copy-file').click()`);
      const copied = await page.waitFor(`document.querySelector('#copy-file')?.dataset.copyState === 'copied'`, 4000);
      t.eq('MD-07 light source copy button reaches copied state', copied, true);
      const copiedText = await page.evaluate(`window.__copiedTexts[0] || ''`);
      t.includes('MD-07 light source copy returns the whole markdown', copiedText, '# Big');
      t.includes('MD-07 light source copy keeps the end marker', copiedText, 'BIG_END_MARKER');
      t.eq('MD-07 light source copy length matches source', copiedText, bigText);

      // Encoding label in the browser.
      await page.goto(`${server.url}/utf16big.md`);
      t.eq('MD-07 browser UTF-16 light page loads', await page.waitFor(`document.body.dataset.sourceLite === '1'`, 3000), true);
      const encoding = await page.evaluate(`({ label: document.querySelector('.source-encoding')?.textContent || '', body: document.body.textContent || '', markdownBody: document.querySelector('.markdown-body') !== null })`);
      t.includes('MD-07 browser encoding chip shows UTF-16LE BOM', encoding.label, 'UTF-16LE BOM');
      t.includes('MD-07 browser UTF-16 content is decoded', encoding.body, '中文标题');
      t.eq('MD-07 browser UTF-16 light page has no markdown body', encoding.markdownBody, false);
    }, { width: 1440, height: 900 });

    // No-JS: the light source page remains fully readable.
    const noJs = await ctx.browser.openPage();
    try {
      await noJs.setViewport(1440, 900);
      await noJs.send('Emulation.setScriptExecutionDisabled', { value: true });
      await noJs.goto(`${server.url}/big.md`);
      const state = await noJs.evaluate(`(() => ({
        noJs: document.documentElement.classList.contains('no-js'),
        lite: document.body.dataset.sourceLite || '',
        markdownBody: document.querySelector('.markdown-body') !== null,
        codeBlock: document.querySelector('.code-block') !== null,
        tocRail: document.querySelector('#toc-rail') !== null,
        exportPng: document.querySelector('#export-png') !== null,
        preText: document.querySelector('.source-wrap pre.code code')?.textContent || '',
        gutter: document.querySelector('.source-wrap pre.gutter')?.textContent || '',
        highlightScript: document.querySelector('script[src*="highlight"]') !== null,
      }))()`);
      t.eq('MD-07 no-JS keeps no-js class and light attr', [state.noJs, state.lite], [true, '1']);
      t.eq('MD-07 no-JS has no markdown body/code bar/TOC/export', [state.markdownBody, state.codeBlock, state.tocRail, state.exportPng], [false, false, false, false]);
      t.includes('MD-07 no-JS full source readable (head)', state.preText, '# Big');
      t.includes('MD-07 no-JS full source readable (end)', state.preText, 'BIG_END_MARKER');
      t.includes('MD-07 no-JS gutter shows line numbers', state.gutter, '1\n2\n');
      t.eq('MD-07 no-JS loads no highlight script', state.highlightScript, false);
    } finally {
      await noJs.close();
    }
  });

  // --- --max-preview=0 disables the limit ---------------------------------
  await withServer({ root, extraArgs: ['--max-preview', '0'] }, async (server) => {
    const big = await fetchText(`${server.url}/big.md`);
    t.includes('MD-07 max-preview=0 renders markdown normally', big.text, 'class="markdown-body"');
    t.excludes('MD-07 max-preview=0 never uses light source', big.text, 'data-source-lite');
    t.includes('MD-07 max-preview=0 keeps full content', big.text, 'BIG_END_MARKER');
    const chunked = await fetchText(`${server.url}/chunked.md`);
    t.includes('MD-07 max-preview=0 renders huge markdown', chunked.text, 'class="markdown-body"');
    t.excludes('MD-07 max-preview=0 huge markdown is not light', chunked.text, 'data-source-lite');
    const raw = await fetchText(`${server.url}/big.md?raw=1`);
    t.includes('MD-07 max-preview=0 raw is the normal source page', raw.text, 'data-page="source"');
    t.excludes('MD-07 max-preview=0 raw is not light', raw.text, 'data-source-lite');
    t.includes('MD-07 max-preview=0 raw loads source islands', raw.text, 'source minimap');
    t.includes('MD-07 max-preview=0 raw offers preview', raw.text, 'aria-label="预览"');
  });
}
