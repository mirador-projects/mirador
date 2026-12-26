// SRC-03: oversized files switch to lightweight source mode.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, withServer } from '../../support/harness.mjs';
import {
  actionsOf,
  dataIslandsOf,
  metaLabelsOf,
  navFetch,
  numberedLines,
  sourceCodeText,
  waitIsland,
  wrapTagOf,
} from './_view-helpers.mjs';

const LITE_ISLANDS = ['appearance', 'nav', 'search', 'islandhead', 'more', 'totop', 'scrollbar', 'filetools'];
const NORMAL_ISLANDS = [...LITE_ISLANDS, 'source', 'minimap'];

export async function runSrc03(t, ctx) {
  const root = ctx.fixtureRoot;
  // >256 KiB and >500 lines: exercise chunked lightweight mode without writing
  // a generated file into the repository.
  const chunkLitePath = join(root, 'chunk-lite.txt');
  await writeFile(
    chunkLitePath,
    numberedLines(600, (index) => `lite chunk ${String(index).padStart(4, '0')} ${'l'.repeat(500)}`),
  );
  const chunkLiteText = await readFile(chunkLitePath, 'utf8');
  const media = {
    'img.png': await readFile(join(root, 'img.png')),
    'clip.mp4': await readFile(join(root, 'clip.mp4')),
    'tone.wav': await readFile(join(root, 'tone.wav')),
    'gbk-lite.txt': await readFile(join(root, 'gbk-lite.txt')),
    'page.html': await readFile(join(root, 'page.html')),
    'big.md': await readFile(join(root, 'big.md')),
    'over.txt': await readFile(join(root, 'over.txt')),
  };

  // ---------- --max-preview 32: boundary files ----------
  await withServer(
    { root, noSettings: true, env: { PATH: '' }, extraArgs: ['--max-preview', '32'] },
    async (server) => {
      for (const name of ['small.txt', 'exact.txt']) {
        const page = await fetchText(`${server.url}/${name}`);
        t.eq(`SRC-03 ${name} at/below the limit stays normal source`, [
          page.status,
          page.text.includes('data-source-lite'),
          dataIslandsOf(page.text),
          page.text.includes('id="L1"'),
          page.text.includes('id="find-panel"'),
          page.text.includes('/_assets/highlight.js'),
        ], [200, false, NORMAL_ISLANDS, true, true, true]);
      }

      const over = await fetchText(`${server.url}/over.txt`);
      t.eq('SRC-03 over-limit body and wrap carry data-source-lite', [
        /<body[^>]*data-source-lite="1"/.test(over.text),
        wrapTagOf(over.text),
      ], [true, '<div class="source-wrap" data-source-lite="1">']);
      t.includes('SRC-03 lightweight notice copy', over.text, '文件超过预览上限（&lt;1 KB），已改用轻量源码模式：关闭语法高亮、缩略图、页内搜索和行锚点。');
      t.eq('SRC-03 lightweight islands drop source/minimap', dataIslandsOf(over.text), LITE_ISLANDS);
      t.eq('SRC-03 lightweight actions are copy + download', actionsOf(over.text), ['复制', '下载']);
      t.includes('SRC-03 lightweight download links ?download=1', over.text, 'href="/over.txt?download=1"');
      t.includes('SRC-03 lightweight copy keeps charset', over.text, 'data-charset="UTF-8"');
      t.eq('SRC-03 lightweight markup has no anchors/find/format/highlight', [
        over.text.includes('id="L1"'),
        over.text.includes('find-panel'),
        over.text.includes('find-open'),
        over.text.includes('format-toggle'),
        over.text.includes('data-format-provider'),
        over.text.includes('language-'),
        over.text.includes('data-soft-wrap'),
        over.text.includes('/_assets/highlight.js'),
        over.text.includes('/_assets/highlight.css'),
        over.text.includes('class="minimap"'),
      ], [false, false, false, false, false, false, false, false, false, false]);
      t.eq('SRC-03 lightweight gutter is plain text', [over.text.includes('<pre class="gutter">1</pre>'), sourceCodeText(over.text)], [true, '0123456789abcdef0123456789abcdef!\n']);

      const empty = await fetchText(`${server.url}/empty.txt`);
      t.eq('SRC-03 empty file never becomes lightweight', [metaLabelsOf(empty.text)[1], metaLabelsOf(empty.text)[3], empty.text.includes('data-source-lite')], ['0 KB', '1 行', false]);

      const longline = await fetchText(`${server.url}/longline.txt`);
      t.eq('SRC-03 lightweight long line has no soft wrap but keeps full text', [
        wrapTagOf(longline.text).includes('data-source-lite="1"'),
        wrapTagOf(longline.text).includes('data-soft-wrap'),
        longline.text.includes('y'.repeat(5000)),
        longline.text.includes('id="L1"'),
      ], [true, false, true, false]);

      const gbk = await fetchText(`${server.url}/gbk-lite.txt`);
      t.eq('SRC-03 GBK lightweight page keeps detected label and text', [
        metaLabelsOf(gbk.text)[2],
        gbk.text.includes('title="检测编码：GBK"'),
        gbk.text.includes('data-charset="GBK"'),
        gbk.text.includes('编码测试 GBK 文本'),
        gbk.text.includes('id="L1"'),
      ], ['GBK', true, true, true, false]);

      // Chunked lightweight source: full text in chunks, no anchors/highlight.
      const chunk = await fetchText(`${server.url}/chunk-lite.txt`);
      t.eq('SRC-03 oversized chunked file is chunked and lightweight', [
        wrapTagOf(chunk.text).includes('source-chunked'),
        wrapTagOf(chunk.text).includes('data-source-lite="1"'),
        /data-source-lines="601"/.test(chunk.text),
        /data-chunk-lines="500"/.test(chunk.text),
        (chunk.text.match(/<section class="source-chunk"/g) || []).length,
        chunk.text.includes('lite chunk 0600'),
        chunk.text.includes('已分块加载完整内容'),
        chunk.text.includes('轻量源码模式'),
        chunk.text.includes('id="L'),
        chunk.text.includes('/_assets/highlight.js'),
        dataIslandsOf(chunk.text),
      ], [true, true, true, true, 2, true, true, true, false, false, LITE_ISLANDS]);
      t.eq('SRC-03 chunked lite actions', actionsOf(chunk.text), ['复制', '下载']);

      // Markdown over the limit opens directly as lightweight source.
      const md = await fetchText(`${server.url}/big.md`);
      t.eq('SRC-03 oversized Markdown is direct lightweight source', [
        md.status,
        md.text.includes('data-source-lite="1"'),
        md.text.includes('markdown-body'),
        md.text.includes('data-tip="预览"'),
        actionsOf(md.text),
        md.text.includes('# Big Guide'),
        md.text.includes('id="L1"'),
      ], [200, true, false, false, ['复制', '下载'], true, false]);
      const guide = await fetchText(`${server.url}/guide.md`);
      t.includes('SRC-03 Markdown under the limit still renders', guide.text, 'markdown-body');
      t.eq('SRC-03 Markdown under the limit is not lite', guide.text.includes('data-source-lite'), false);

      // HTML over the limit renders normally; its source page is lightweight and
      // keeps the preview action.
      const htmlDirect = await navFetch(`${server.url}/page.html`);
      const htmlDirectBytes = Buffer.from(await htmlDirect.arrayBuffer());
      t.eq('SRC-03 oversized HTML direct open is raw original bytes', [
        htmlDirect.status,
        htmlDirect.headers.get('content-type'),
        htmlDirectBytes.equals(media['page.html']),
      ], [200, 'text/html', true]);
      const htmlSource = await fetchText(`${server.url}/page.html?raw=1`);
      t.eq('SRC-03 oversized HTML source page is lightweight with preview', [
        htmlSource.text.includes('data-source-lite="1"'),
        htmlSource.text.includes('language-xml'),
        htmlSource.text.includes('id="L1"'),
        actionsOf(htmlSource.text),
        /href="\/page\.html"[^>]*data-tip="预览"/.test(htmlSource.text),
      ], [true, false, false, ['复制', '下载', '预览'], true]);

      // Media ignores --max-preview: original bytes inline, attachment only on download.
      const mediaMime = { 'img.png': 'image/png', 'clip.mp4': 'video/', 'tone.wav': 'audio/' };
      for (const [name, mime] of Object.entries(mediaMime)) {
        const response = await navFetch(`${server.url}/${name}`);
        const bytes = Buffer.from(await response.arrayBuffer());
        t.eq(`SRC-03 media ${name} ignores max-preview`, [
          response.status,
          (response.headers.get('content-type') || '').startsWith(mime),
          response.headers.get('content-disposition'),
          bytes.equals(media[name]),
        ], [200, true, null, true]);
        const download = await navFetch(`${server.url}/${name}?download=1`);
        const dlBytes = Buffer.from(await download.arrayBuffer());
        t.eq(`SRC-03 media ${name} downloads as attachment`, [
          (download.headers.get('content-disposition') || '').includes('attachment'),
          dlBytes.equals(media[name]),
        ], [true, true]);
      }
      const listing = await fetchText(`${server.url}/`);
      t.eq('SRC-03 directory keeps media markers for oversized media', [
        listing.text.includes('data-media="image" data-media-src="/img.png"'),
        listing.text.includes('data-media="video" data-media-src="/clip.mp4"'),
        listing.text.includes('data-media="audio" data-media-src="/tone.wav"'),
      ], [true, true, true]);

      // Explicit downloads keep original bytes and detected charsets.
      for (const [name, expected, contentType] of [
        ['over.txt', media['over.txt'], 'text/plain; charset=utf-8'],
        ['big.md', media['big.md'], 'text/markdown; charset=utf-8'],
        ['gbk-lite.txt', media['gbk-lite.txt'], 'text/plain; charset=gbk'],
        ['page.html', media['page.html'], 'text/html'],
      ]) {
        const response = await navFetch(`${server.url}/${name}?download=1`);
        const bytes = Buffer.from(await response.arrayBuffer());
        t.eq(`SRC-03 ${name} ?download=1 stays an attachment with original bytes`, [
          response.status,
          (response.headers.get('content-disposition') || '').includes('attachment'),
          response.headers.get('content-type'),
          bytes.equals(expected),
        ], [200, true, contentType, true]);
      }
      const head = await navFetch(`${server.url}/over.txt?download=1`, { method: 'HEAD' });
      t.eq('SRC-03 lite file HEAD download has disposition and no body', [
        head.status,
        (await head.text()).length,
        Number(head.headers.get('content-length')),
        (head.headers.get('content-disposition') || '').includes('attachment'),
      ], [200, 0, media['over.txt'].length, true]);

      // Browser: lightweight page mounts neither source nor minimap and keeps
      // the full text readable.
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/over.txt`);
        await waitIsland(page, 'scrollbar');
        const state = await page.evaluate(`(() => ({
          bodyLite: document.body.dataset.sourceLite || '',
          wrapLite: document.querySelector('.source-wrap')?.getAttribute('data-source-lite') || '',
          mounted: window.__miradorIslands?.mounted || [],
          minimap: document.querySelector('.minimap') !== null,
          spans: document.querySelectorAll('.source-wrap .code span').length,
          text: document.querySelector('.source-wrap .code code')?.textContent || '',
          findPanel: document.getElementById('find-panel') !== null,
          anchors: document.querySelectorAll('.source-wrap [id^="L"]').length,
          actions: Array.from(document.querySelectorAll('.island-actions .action')).map((el) => el.textContent.trim()),
        }))()`);
        t.eq('SRC-03 browser marks the body and wrap lightweight', [state.bodyLite, state.wrapLite], ['1', '1']);
        t.eq('SRC-03 browser mounts neither source nor minimap island', [state.mounted.includes('source'), state.mounted.includes('minimap'), state.minimap], [false, false, false]);
        t.eq('SRC-03 browser keeps full text with no highlight, no find, no anchors', [state.text, state.spans, state.findPanel, state.anchors], ['0123456789abcdef0123456789abcdef!\n', 0, false, 0]);
        t.eq('SRC-03 browser lite actions', state.actions, ['复制', '下载']);
        t.eq('SRC-03 lightweight page has no horizontal document overflow', await page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`), true);
      });

      // No-JS: chunked lightweight markup is fully readable and has no chunk
      // anchors for `#L` because the server never emits them.
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.send('Emulation.setScriptExecutionDisabled', { value: true });
        await page.send('Page.enable');
        await page.goto(`${server.url}/chunk-lite.txt`);
        const state = await page.evaluate(`(() => {
          const wrap = document.querySelector('.source-wrap');
          return {
            chunks: document.querySelectorAll('.source-chunk').length,
            anchors: document.querySelectorAll('.gutter a').length,
            text: wrap?.textContent || '',
            lite: wrap?.getAttribute('data-source-lite') || '',
            minimap: document.querySelector('.minimap') !== null,
            findPanel: document.getElementById('find-panel') !== null,
            codeText: Array.from(document.querySelectorAll('.source-chunk .code code')).map((el) => el.textContent).join(''),
          };
        })()`);
        t.eq('SRC-03 no-JS chunked lite markup has both chunks and plain gutters', [state.chunks, state.anchors], [2, 0]);
        t.eq('SRC-03 no-JS reads every chunk row', [
          state.text.includes('lite chunk 0001'),
          state.text.includes('lite chunk 0600'),
          state.codeText.includes('lite chunk 0600'),
        ], [true, true, true]);
        t.eq('SRC-03 no-JS lite page has no minimap or find panel', [state.lite, state.minimap, state.findPanel], ['1', false, false]);
        t.eq('SRC-03 no-JS chunked lite page has no chunk anchors', state.anchors, 0);
      });
    },
  );

  // ---------- --max-preview=0 disables the limit entirely ----------
  await withServer(
    { root, noSettings: true, env: { PATH: '' }, extraArgs: ['--max-preview', '0'] },
    async (server) => {
      for (const name of ['over.txt', 'longline.txt', 'gbk-lite.txt']) {
        const page = await fetchText(`${server.url}/${name}`);
        t.eq(`SRC-03 --max-preview=0 keeps ${name} normal`, [
          page.text.includes('data-source-lite'),
          page.text.includes('轻量源码模式'),
          dataIslandsOf(page.text),
          page.text.includes('id="L1"'),
          page.text.includes('id="find-panel"'),
          page.text.includes('/_assets/highlight.js'),
        ], [false, false, NORMAL_ISLANDS, true, true, true]);
      }
      const longline = await fetchText(`${server.url}/longline.txt`);
      t.includes('SRC-03 --max-preview=0 restores soft wrap', wrapTagOf(longline.text), 'data-soft-wrap="1"');
      const chunk = await fetchText(`${server.url}/chunk-lite.txt`);
      t.eq('SRC-03 --max-preview=0 keeps chunked normal source', [
        wrapTagOf(chunk.text).includes('source-chunked'),
        wrapTagOf(chunk.text).includes('data-source-lite'),
        chunk.text.includes('/_assets/highlight.js'),
        dataIslandsOf(chunk.text),
        actionsOf(chunk.text),
      ], [true, false, true, NORMAL_ISLANDS, ['搜索', '复制']]);
    },
  );
}
