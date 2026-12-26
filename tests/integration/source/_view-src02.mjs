// SRC-02: large-file chunks, worker highlighting and soft wrap.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, withServer } from '../../support/harness.mjs';
import {
  addInitScript,
  codeOf,
  dataIslandsOf,
  metaLabelsOf,
  near,
  numberedLines,
  wrapTagOf,
  writeGenerated,
} from './_view-helpers.mjs';

const IDLE_INIT = `(() => {
  const real = window.requestIdleCallback.bind(window);
  window.__idleLog = [];
  window.__idleWorst = 0;
  const countReady = () => document.querySelectorAll('.source-chunk[data-highlight-ready="1"]').length;
  window.requestIdleCallback = (cb, opts) => real((deadline) => {
    const before = countReady();
    cb(deadline);
    const after = countReady();
    window.__idleLog.push({ before, after });
    if (after - before > window.__idleWorst) window.__idleWorst = after - before;
  }, opts);
})();`;

const WORKER_WRAP = `(() => {
  const RealWorker = window.Worker;
  window.__workerCreated = 0;
  window.Worker = class {
    constructor(url, options) {
      window.__workerCreated += 1;
      this.inner = new RealWorker(url, options);
      this.inner.onmessage = (event) => { if (this.onmessage) this.onmessage(event); };
      this.inner.onerror = (event) => { if (this.onerror) this.onerror(event); };
    }
    postMessage(message) { this.inner.postMessage(message); }
    terminate() { this.inner.terminate(); }
  };
})();`;

const WORKER_BLOCK = `(() => {
  window.__workerAt = 0;
  window.Worker = class {
    constructor() { window.__workerAt = performance.now(); }
    postMessage() {}
    terminate() {}
  };
})();`;

const WORKER_ERROR = `(() => {
  window.Worker = class {
    set onerror(fn) { this._onerror = fn; }
    postMessage() { setTimeout(() => { if (this._onerror) this._onerror(new Event('error')); }, 10); }
    terminate() {}
  };
})();`;

const CHUNK_TAGS = /<section class="source-chunk" data-start="(\d+)" data-rows="(\d+)" style="--rows:\d+">/g;

function chunkStarts(html) {
  return [...html.matchAll(CHUNK_TAGS)].map((match) => [Number(match[1]), Number(match[2])]);
}

export async function runSrc02(t, ctx) {
  const root = ctx.fixtureRoot;
  const exact256k = `${('a'.repeat(511) + '\n').repeat(512)}`;
  const workerLines = Array.from({ length: 500 }, (_, index) => `const token_${index} = "${'w'.repeat(560)}";`);
  const tall = `${'x'.repeat(30000)}\nsecond line\nthird line\n`;
  await writeGenerated(root, {
    'chunk.txt': numberedLines(1200, (index) => `line ${String(index).padStart(4, '0')} ${'x'.repeat(280)}`),
    'exact500.txt': numberedLines(500, (index) => `line ${String(index).padStart(4, '0')} ${'x'.repeat(600)}`),
    'lines499.txt': numberedLines(499, (index) => `line ${String(index).padStart(4, '0')} ${'x'.repeat(600)}`),
    'lines500-nonl.txt': numberedLines(500, (index) => `line ${String(index).padStart(4, '0')} ${'x'.repeat(600)}`).trimEnd(),
    'large450.txt': numberedLines(450, (index) => `line ${String(index).padStart(4, '0')} ${'x'.repeat(700)}`),
    'smallmany.txt': numberedLines(2000, (index) => `short line ${index}`),
    'exact256k.txt': exact256k,
    'exact256k-plus.txt': `b${exact256k}`,
    'idle-big.rs': numberedLines(2000, (index) => `const value_${index} = ${index}; // ${'x'.repeat(120)}`),
    'worker-big.rs': `${workerLines.join('\n')}\n`,
    'tall.txt': tall,
    'long.rs': numberedLines(700, (index) => `const value_${index} = ${index}; // line ${index}`),
  });
  const softSource = await readFile(join(root, 'soft.rs'), 'utf8');
  const workerExpected = `${workerLines.slice(0, 500).join('\n')}\n`;

  await withServer(
    { root, noSettings: true, env: { PATH: '' } },
    async (server) => {
      // ---------- server-side threshold matrix ----------
      const big = await fetchText(`${server.url}/chunk.txt`);
      t.eq('SRC-02 big file is chunked with full metadata', [
        wrapTagOf(big.text).includes('source-wrap source-chunked'),
        wrapTagOf(big.text).includes('data-source-lines="1201"'),
        wrapTagOf(big.text).includes('data-chunk-lines="500"'),
        wrapTagOf(big.text).includes('--gutter-width: calc(26px + 4ch)'),
        wrapTagOf(big.text).includes('data-source-lite'),
      ], [true, true, true, true, false]);
      t.eq('SRC-02 1201 split lines make 500/500/201 chunks', chunkStarts(big.text), [[1, 500], [501, 500], [1001, 201]]);
      t.eq('SRC-02 chunk markup rows match data attributes', (big.text.match(/<pre class="gutter">/g) || []).length, 3);
      t.eq('SRC-02 full content is not truncated', [big.text.includes('line 0001'), big.text.includes('line 1200'), big.text.includes('已分块加载完整内容'), big.text.includes('1201 行）')], [true, true, true, true]);
      t.eq('SRC-02 chunked server markup has no line anchors or highlight', [
        big.text.includes('<a id="L'),
        big.text.includes('href="#L'),
        big.text.includes('class="hljs"'),
        dataIslandsOf(big.text).includes('source'),
        dataIslandsOf(big.text).includes('minimap'),
      ], [false, false, false, true, true]);
      t.includes('SRC-02 chunked head line count', metaLabelsOf(big.text)[3], '1201 行');

      const exact500 = await fetchText(`${server.url}/exact500.txt`);
      t.eq('SRC-02 500 lines + trailing newline is 501 rows / two chunks (off-by-one)', chunkStarts(exact500.text), [[1, 500], [501, 1]]);
      t.eq('SRC-02 exact500 metadata reflects 501 rows', [wrapTagOf(exact500.text).includes('data-source-lines="501"'), exact500.text.includes('501 行）'), metaLabelsOf(exact500.text)[3]], [true, true, '501 行']);

      for (const [name, expectedRows] of [
        ['lines499.txt', 500],
        ['lines500-nonl.txt', 500],
        ['large450.txt', 451],
        ['smallmany.txt', 2001],
      ]) {
        const page = await fetchText(`${server.url}/${name}`);
        t.eq(`SRC-02 ${name} is not chunked`, [
          page.text.includes('source-chunked'),
          page.text.includes('文件较大'),
          page.text.includes('<a id="L1" href="#L1">1</a>'),
          metaLabelsOf(page.text)[3],
        ], [false, false, true, `${expectedRows} 行`]);
      }

      const atLimit = await fetchText(`${server.url}/exact256k.txt`);
      t.eq('SRC-02 exactly 256 KiB stays un-chunked', [atLimit.text.includes('source-chunked'), atLimit.text.includes('<a id="L1"'), metaLabelsOf(atLimit.text)[3]], [false, true, '513 行']);
      const overLimit = await fetchText(`${server.url}/exact256k-plus.txt`);
      t.eq('SRC-02 one byte over 256 KiB with >500 lines becomes chunked', [overLimit.text.includes('source-chunked'), chunkStarts(overLimit.text), overLimit.text.includes('<a id="L')], [true, [[1, 500], [501, 13]], false]);

      const softMarkup = await fetchText(`${server.url}/soft.rs`);
      t.eq('SRC-02 soft.rs advertises soft wrap and keeps server escaping', [
        wrapTagOf(softMarkup.text).includes('data-soft-wrap="1"'),
        wrapTagOf(softMarkup.text).includes('data-source-lite'),
        codeOf(softMarkup.text).includes('<code class="language-rust">'),
        codeOf(softMarkup.text).includes('/* multi\nline\ncomment */'),
      ], [true, false, true, true]);
      const markdownSource = await fetchText(`${server.url}/emphasis.md?raw=1`);
      t.eq('SRC-02 emphasis.md raw source is Markdown with anchors', [wrapTagOf(markdownSource.text).includes('data-soft-wrap'), codeOf(markdownSource.text).includes('language-markdown'), markdownSource.text.includes('id="L1"')], [false, true, true]);

      // ---------- browser: lazy chunks, one per idle round, alignment, #L ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await addInitScript(page, IDLE_INIT);
        await page.goto(`${server.url}/idle-big.rs`);
        t.eq('SRC-02 page has five source chunks', await page.waitFor(`document.querySelectorAll('.source-chunk').length === 5`, 5000), true);
        t.eq('SRC-02 first visible chunk is highlighted lazily', await page.waitFor(`document.querySelectorAll('.source-chunk')[0]?.dataset.highlightReady === '1'`, 6000), true);
        const initial = await page.evaluate(`(() => {
          const chunks = Array.from(document.querySelectorAll('.source-chunk'));
          const code = chunks[0].querySelector('.code code');
          const anchors = Array.from(chunks[0].querySelectorAll('.gutter a'));
          const codeTop = code.getBoundingClientRect().top;
          return {
            ready: chunks.map((chunk) => chunk.dataset.highlightReady || ''),
            anchors: chunks.map((chunk) => chunk.querySelectorAll('.gutter a').length),
            hljs: chunks.map((chunk) => !!chunk.querySelector('code.hljs')),
            alignment: anchors.slice(0, 10).map((anchor, index) => Math.round((anchor.getBoundingClientRect().top - codeTop - index * 21) * 10) / 10),
            heights: anchors.slice(0, 10).map((anchor) => Math.round(anchor.getBoundingClientRect().height)),
            idleWorst: window.__idleWorst,
            idleDeltas: window.__idleLog.filter((entry) => entry.after > entry.before).map((entry) => entry.after - entry.before),
            docOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
            chunkOverflow: chunks[0].closest('.source-chunked').scrollWidth <= chunks[0].closest('.source-chunked').clientWidth + 1,
            contentVisibility: getComputedStyle(chunks[0]).contentVisibility,
            intrinsicHeight: getComputedStyle(chunks[0]).containIntrinsicHeight,
            supportsGate: CSS.supports('contain-intrinsic-width', 'none') && CSS.supports('contain-intrinsic-height', '1px'),
          };
        })()`);
        t.eq('SRC-02 only the first chunk is enhanced initially', [initial.ready, initial.anchors, initial.hljs], [['1', '', '', '', ''], [500, 0, 0, 0, 0], [true, false, false, false, false]]);
        t.eq('SRC-02 visible chunk gutters align with 21px code lines', [initial.alignment.every((offset) => Math.abs(offset) <= 1.5), initial.heights.every((height) => height === 21)], [true, true]);
        t.eq('SRC-02 one chunk is highlighted per idle round', [initial.idleWorst, initial.idleDeltas.every((delta) => delta === 1)], [1, true]);
        t.eq('SRC-02 chunked page has no horizontal overflow', [initial.docOverflow, initial.chunkOverflow], [true, true]);
        t.eq('SRC-02 chunks use content-visibility with intrinsic height fallback', [initial.contentVisibility, initial.intrinsicHeight !== 'none', initial.supportsGate], ['auto', true, true]);

        // `#L750` scrolls to the second chunk, lazy-generates its gutter and
        // paints the target line overlay aligned with the anchor.
        await page.evaluate(`location.hash = '#L750'`);
        t.eq('SRC-02 #L750 creates the target anchor in the second chunk', await page.waitFor(`document.getElementById('L750')?.classList.contains('target') && document.querySelector('.source-target-line') !== null`, 5000), true);
        await page.waitFor(`document.querySelectorAll('.source-chunk')[1]?.dataset.highlightReady === '1'`, 6000);
        const target = await page.evaluate(`(() => {
          const chunk = document.getElementById('L750').closest('.source-chunk');
          const anchor = document.getElementById('L750').getBoundingClientRect();
          const overlay = chunk.querySelector('.source-target-line').getBoundingClientRect();
          const card = document.querySelector('.content-card').getBoundingClientRect();
          return {
            chunkStart: chunk.dataset.start,
            anchors: Array.from(document.querySelectorAll('.source-chunk')).map((item) => item.querySelectorAll('.gutter a').length),
            overlayAligned: Math.abs(overlay.top - anchor.top) <= 1 && Math.abs(overlay.height - anchor.height) <= 1,
            visible: anchor.top >= card.top && anchor.bottom <= card.bottom,
            centerOffset: Math.abs((anchor.top + anchor.height / 2) - (card.top + card.height / 2)),
            scrollTop: document.querySelector('.content-card').scrollTop,
            hljs: !!chunk.querySelector('code.hljs'),
          };
        })()`);
        t.eq('SRC-02 #L750 lazy-generates only near chunk gutters', target.anchors, [500, 500, 0, 0, 0]);
        t.eq('SRC-02 #L750 target overlay aligns and scrolls into view', [target.chunkStart, target.overlayAligned, target.visible, target.centerOffset <= 90, target.scrollTop > 0, target.hljs], ['501', true, true, true, true, true]);

        // Jumping straight to the bottom skips the middle chunk; scrolling back
        // to it later highlights it on demand.
        await page.evaluate(`document.querySelector('.content-card').scrollTop = 1e9`);
        t.eq('SRC-02 jumping to the bottom highlights chunks 4 and 5 only', await page.waitFor(`document.querySelectorAll('.source-chunk')[3]?.dataset.highlightReady === '1' && document.querySelectorAll('.source-chunk')[4]?.dataset.highlightReady === '1'`, 6000), true);
        const skipped = await page.evaluate(`Array.from(document.querySelectorAll('.source-chunk')).map((chunk) => chunk.dataset.highlightReady || '')`);
        t.eq('SRC-02 middle chunk is skipped by a fast scroll', skipped, ['1', '1', '', '1', '1']);
        await page.evaluate(`(() => {
          const card = document.querySelector('.content-card');
          const chunk = document.querySelectorAll('.source-chunk')[2];
          card.scrollTop += chunk.getBoundingClientRect().top - card.getBoundingClientRect().top;
        })()`);
        t.eq('SRC-02 scrolling to the skipped chunk highlights it later', await page.waitFor(`document.querySelectorAll('.source-chunk')[2]?.dataset.highlightReady === '1'`, 6000), true);
        const finalIdle = await page.evaluate(`({ worst: window.__idleWorst, ready: Array.from(document.querySelectorAll('.source-chunk')).map((chunk) => chunk.dataset.highlightReady || ''), anchors: Array.from(document.querySelectorAll('.source-chunk')).map((chunk) => chunk.querySelectorAll('.gutter a').length) })`);
        t.eq('SRC-02 all chunks become enhanced one idle round at a time', [finalIdle.worst, finalIdle.ready, finalIdle.anchors], [1, ['1', '1', '1', '1', '1'], [500, 500, 500, 500, 1]]);
      });

      // ---------- browser: >256K character chunk uses the real Worker ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await addInitScript(page, WORKER_WRAP);
        await page.goto(`${server.url}/worker-big.rs`);
        t.eq('SRC-02 >256K-char chunk is highlighted through the Worker', await page.waitFor(`document.querySelector('.source-chunk .code code')?.classList.contains('hljs')`, 12000), true);
        const result = await page.evaluate(`(() => {
          const chunk = document.querySelector('.source-chunk');
          const code = chunk.querySelector('.code code');
          return {
            workerCreated: window.__workerCreated,
            ready: chunk.dataset.highlightReady,
            skipped: code.dataset.highlightSkipped || '',
            spans: code.querySelectorAll('span').length,
            textLength: code.textContent.length,
            text: code.textContent,
            docOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
          };
        })()`);
        t.eq('SRC-02 Worker path sets hljs, spans and no skipped marker', [result.workerCreated >= 1, result.ready, result.skipped, result.spans > 0, result.textLength > 256 * 1024], [true, '1', '', true, true]);
        t.eq('SRC-02 Worker path preserves the exact chunk text', result.text, workerExpected);
        t.eq('SRC-02 Worker page has no document-level horizontal overflow', result.docOverflow, true);
      });

      // ---------- browser: Worker timeout (3s) falls back to plain text ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await addInitScript(page, WORKER_BLOCK);
        await page.goto(`${server.url}/worker-big.rs`);
        t.eq('SRC-02 silent Worker times out and marks the chunk skipped', await page.waitFor(`document.querySelector('.source-chunk .code code')?.dataset.highlightSkipped === '1'`, 12000), true);
        const result = await page.evaluate(`(() => {
          const chunk = document.querySelector('.source-chunk');
          const code = chunk.querySelector('.code code');
          return {
            skipped: code.dataset.highlightSkipped,
            hljs: code.classList.contains('hljs'),
            spans: code.querySelectorAll('span').length,
            ready: chunk.dataset.highlightReady,
            elapsed: performance.now() - window.__workerAt,
            textLength: code.textContent.length,
          };
        })()`);
        t.eq('SRC-02 timeout fallback keeps plain text and 3s timeout', [
          result.skipped,
          result.hljs,
          result.spans,
          result.ready,
          result.elapsed >= 2800 && result.elapsed <= 6000,
          result.textLength > 256 * 1024,
          near(Math.round(result.elapsed / 100), 30, 8),
        ], ['1', false, 0, '1', true, true, true]);
      });

      // ---------- browser: Worker error falls back to plain text ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await addInitScript(page, WORKER_ERROR);
        await page.goto(`${server.url}/worker-big.rs`);
        t.eq('SRC-02 errored Worker falls back to plain text', await page.waitFor(`document.querySelector('.source-chunk .code code')?.dataset.highlightSkipped === '1'`, 8000), true);
        const result = await page.evaluate(`(() => {
          const chunk = document.querySelector('.source-chunk');
          const code = chunk.querySelector('.code code');
          return { skipped: code.dataset.highlightSkipped, hljs: code.classList.contains('hljs'), spans: code.querySelectorAll('span').length, ready: chunk.dataset.highlightReady, text: code.textContent.length };
        })()`);
        t.eq('SRC-02 Worker error fallback becomes plain text', [result.skipped, result.hljs, result.spans, result.ready, result.text > 256 * 1024], ['1', false, 0, '1', true]);
      });

      // ---------- browser: Markdown highlights line by line ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/emphasis.md?raw=1`);
        t.eq('SRC-02 Markdown source highlighted', await page.waitFor(`document.querySelector('.source .code code')?.classList.contains('hljs')`, 6000), true);
        const result = await page.evaluate(`(() => {
          const code = document.querySelector('.source .code code');
          const spans = Array.from(code.querySelectorAll('span'));
          const whole = window.hljs.highlight(code.textContent, { language: 'markdown', ignoreIllegals: true }).value;
          return {
            spanCount: spans.length,
            spansWithNewline: spans.filter((span) => span.textContent.includes('\\n')).length,
            html: code.innerHTML,
            wholeHasNewlineSpan: /<span[^>]*>[^<]*\\n[^<]*<\\/span>/.test(whole),
            codeText: code.textContent,
          };
        })()`);
        t.eq('SRC-02 Markdown line highlighting creates no span across newlines', [result.spanCount > 0, result.spansWithNewline], [true, 0]);
        t.eq('SRC-02 whole-file highlight would cross lines (per-line contrast)', result.wholeHasNewlineSpan, true);
        t.includes('SRC-02 Markdown emphasis stays on its line', result.html, '<span class="hljs-emphasis">_italic</span>');
        t.includes('SRC-02 Markdown bold after the line break still highlights', result.html, '<span class="hljs-strong">**bold**</span>');
        t.eq('SRC-02 Markdown text is unchanged', result.codeText, `${await readFile(join(root, 'emphasis.md'), 'utf8')}\n`);
      });

      // ---------- browser: soft wrap, span reopening, gutter heights, resize, #L ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/soft.rs#L3`);
        t.eq('SRC-02 soft-wrap page splits highlighted lines into block spans', await page.waitFor(`document.querySelectorAll('.source-text-line').length >= 7`, 6000), true);
        t.eq('SRC-02 soft-wrap page finishes highlighting', await page.waitFor(`document.querySelector('.source .code code')?.classList.contains('hljs')`, 6000), true);
        await page.waitFor(`document.querySelector('.gutter a.target')?.id === 'L3' && document.querySelector('.source-target-line') !== null`, 5000);
        const state = async () => page.evaluate(`(() => {
          const code = document.querySelector('.source .code code');
          const lines = Array.from(code.querySelectorAll(':scope > .source-text-line'));
          const anchors = Array.from(document.querySelectorAll('.source .gutter a'));
          const overlay = document.querySelector('.source-target-line');
          return {
            wrap: document.querySelector('.source-wrap')?.getAttribute('data-soft-wrap') || '',
            lineCount: lines.length,
            anchorCount: anchors.length,
            heights: lines.map((line) => Math.round(line.getBoundingClientRect().height)),
            anchorHeights: anchors.map((anchor) => Math.round(anchor.getBoundingClientRect().height)),
            anchorTops: anchors.map((anchor) => Math.round(anchor.getBoundingClientRect().top)),
            lineTops: lines.map((line) => Math.round(line.getBoundingClientRect().top)),
            aligned: anchors.every((anchor, index) => Math.abs(anchor.getBoundingClientRect().top - lines[index].getBoundingClientRect().top) <= 1 && Math.abs(anchor.getBoundingClientRect().height - lines[index].getBoundingClientRect().height) <= 1),
            balanced: lines.map((line) => (line.innerHTML.match(/<span/g) || []).length === (line.innerHTML.match(/<\\/span>/g) || []).length),
            line3Html: lines[2]?.innerHTML || '',
            lastEmpty: lines[lines.length - 1]?.textContent === '',
            overlay: overlay ? { top: Math.round(overlay.getBoundingClientRect().top), height: Math.round(overlay.getBoundingClientRect().height) } : null,
            target: document.querySelector('.gutter a.target')?.id || '',
            anchor3: anchors[2] ? { top: Math.round(anchors[2].getBoundingClientRect().top), height: Math.round(anchors[2].getBoundingClientRect().height) } : null,
            codeText: code.textContent,
            overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
          };
        })()`);
        const before = await state();
        t.eq('SRC-02 soft.rs wraps 8 rendered lines over 7 anchors (known trailing line)', [before.wrap, before.lineCount, before.anchorCount, before.lastEmpty], ['1', 8, 7, true]);
        t.eq('SRC-02 wrapped lines keep gutter heights and positions aligned', [before.aligned, before.heights[0] > 100, before.heights.slice(1).every((height) => height === 21)], [true, true, true]);
        t.eq('SRC-02 crossing hljs spans are closed and reopened per line', [before.balanced.every(Boolean), before.line3Html.includes('<span class="hljs-comment">line</span>')], [true, true]);
        t.eq('SRC-02 L3 target overlay follows the wrapped line', [before.target, before.overlay.top === before.anchor3.top, before.overlay.height === before.anchor3.height], ['L3', true, true]);
        t.eq('SRC-02 soft-wrap text stays exact', before.codeText, `${softSource}\n`);
        t.eq('SRC-02 soft-wrap page has no horizontal overflow', before.overflow, true);

        // hashchange moves the target and overlay.
        await page.evaluate(`location.hash = '#L4'`);
        t.eq('SRC-02 hashchange moves the target to L4', await page.waitFor(`document.querySelector('.gutter a.target')?.id === 'L4'`, 4000), true);
        const moved = await page.evaluate(`(() => { const a = document.getElementById('L4').getBoundingClientRect(); const o = document.querySelector('.source-target-line').getBoundingClientRect(); return { aligned: Math.abs(o.top - a.top) <= 1 && Math.abs(o.height - a.height) <= 1, overlays: document.querySelectorAll('.source-target-line').length }; })()`);
        t.eq('SRC-02 hashchange keeps a single aligned target overlay', moved, { aligned: true, overlays: 1 });

        // Resize re-wraps the tall line and resizes gutter anchors + overlay.
        await page.evaluate(`location.hash = '#L3'`);
        await page.waitFor(`document.querySelector('.gutter a.target')?.id === 'L3'`, 4000);
        const beforeHeight = before.heights[0];
        await page.setViewport(760, 800);
        t.eq('SRC-02 resize re-wraps the tall line', await page.waitFor(`(() => { const line = document.querySelector('.source-text-line'); return line && line.getBoundingClientRect().height > ${beforeHeight}; })()`, 5000), true);
        await page.waitFor(`(() => { const a = document.querySelectorAll('.source .gutter a')[2]; const o = document.querySelector('.source-target-line'); const t = document.getElementById('L4'); return o && a && t && Math.abs(o.getBoundingClientRect().top - t.getBoundingClientRect().top) <= 1; })()`, 5000);
        const resized = await state();
        t.eq('SRC-02 resize keeps gutter heights and overlay aligned', [resized.aligned, resized.overlay.top === resized.anchor3.top, resized.overlay.height === resized.anchor3.height], [true, true, true]);
      });

      // ---------- browser: small-source line target centering / tall line / invalid hashes ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/long.rs#L350`);
        t.eq('SRC-02 long source target L350 activates', await page.waitFor(`document.querySelector('.gutter a.target')?.id === 'L350' && document.querySelector('.source-target-line') !== null`, 5000), true);
        await page.waitFor(`(() => { const card = document.querySelector('.content-card'); const anchor = document.getElementById('L350').getBoundingClientRect(); return anchor.top >= card.getBoundingClientRect().top && anchor.bottom <= card.getBoundingClientRect().bottom; })()`, 3000);
        const center = await page.evaluate(`(() => {
          const card = document.querySelector('.content-card').getBoundingClientRect();
          const anchor = document.getElementById('L350').getBoundingClientRect();
          const overlay = document.querySelector('.source-target-line').getBoundingClientRect();
          return {
            centerOffset: Math.abs((anchor.top + anchor.height / 2) - (card.top + card.height / 2)),
            overlayAligned: Math.abs(overlay.top - anchor.top) <= 1 && Math.abs(overlay.height - anchor.height) <= 1,
            scrollTop: document.querySelector('.content-card').scrollTop,
          };
        })()`);
        t.eq('SRC-02 ordinary target line is centered and overlay-aligned', [center.centerOffset <= 90, center.overlayAligned, center.scrollTop > 0], [true, true, true]);

        await page.evaluate(`location.hash = '#L500'`);
        t.eq('SRC-02 small-source hashchange moves target to L500', await page.waitFor(`document.querySelector('.gutter a.target')?.id === 'L500' && document.querySelectorAll('.source-target-line').length === 1`, 4000), true);
        await page.evaluate(`location.hash = '#L99999'`);
        t.eq('SRC-02 out-of-range hash clears target and overlay', await page.waitFor(`document.querySelector('.gutter a.target') === null && document.querySelectorAll('.source-target-line').length === 0`, 3000), true);
        await page.evaluate(`location.hash = '#Lfoo'`);
        await page.evaluate(`location.hash = '#L1'`);
        await page.waitFor(`document.querySelector('.gutter a.target')?.id === 'L1'`, 3000);
        await page.evaluate(`location.hash = '#Lfoo'`);
        t.eq('SRC-02 non-numeric hash is ignored and clears the target', await page.waitFor(`document.querySelector('.gutter a.target') === null && document.querySelectorAll('.source-target-line').length === 0`, 3000), true);
      });

      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/tall.txt#L1`);
        t.eq('SRC-02 tall soft-wrapped line target settles', await page.waitFor(`document.querySelector('.gutter a.target')?.id === 'L1' && document.querySelector('.source-target-line') !== null`, 7000), true);
        await page.waitFor(`document.querySelectorAll('.source-text-line').length >= 3`, 5000);
        await page.waitFor(`(() => { const a = document.getElementById('L1').getBoundingClientRect(); const c = document.querySelector('.content-card').getBoundingClientRect(); return a.top >= c.top && a.top <= c.top + 140; })()`, 4000);
        const tall = await page.evaluate(`(() => {
          const card = document.querySelector('.content-card').getBoundingClientRect();
          const anchor = document.getElementById('L1').getBoundingClientRect();
          const overlay = document.querySelector('.source-target-line').getBoundingClientRect();
          const line = document.querySelector('.source-text-line').getBoundingClientRect();
          return {
            anchorHeight: Math.round(anchor.height),
            lineHeight: Math.round(line.height),
            overlayAligned: Math.abs(overlay.top - anchor.top) <= 1 && Math.abs(overlay.height - anchor.height) <= 1,
            topOffset: anchor.top - card.top,
            cardHeight: card.height,
            scrollTop: document.querySelector('.content-card').scrollTop,
          };
        })()`);
        t.eq('SRC-02 tall target line aligns to its start instead of centering', [
          tall.anchorHeight > tall.cardHeight,
          tall.anchorHeight === tall.lineHeight,
          tall.overlayAligned,
          tall.topOffset >= 40 && tall.topOffset <= 140,
          tall.scrollTop === 0,
        ], [true, true, true, true, true]);
      });

      // ---------- browser: chunked source without JS has no anchors ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.send('Emulation.setScriptExecutionDisabled', { value: true });
        await page.send('Page.enable');
        await page.goto(`${server.url}/chunk.txt#L750`);
        const state = await page.evaluate(`(() => {
          const chunks = Array.from(document.querySelectorAll('.source-chunk'));
          return {
            chunks: chunks.length,
            anchors: document.querySelectorAll('.gutter a').length,
            target: document.querySelector('.gutter a.target') !== null,
            overlay: document.querySelector('.source-target-line') !== null,
            first: chunks[0]?.textContent.includes('line 0001') || false,
            last: chunks[chunks.length - 1]?.textContent.includes('line 1200') || false,
            minimap: document.querySelector('.minimap') !== null,
            ready: chunks.map((chunk) => chunk.dataset.highlightReady || ''),
          };
        })()`);
        t.eq('SRC-02 no-JS chunked source has all chunks but no anchors/target', [state.chunks, state.anchors, state.target, state.overlay], [3, 0, false, false]);
        t.eq('SRC-02 no-JS chunked source is fully readable', [state.first, state.last], [true, true]);
        t.eq('SRC-02 no-JS page mounts no minimap or client highlight', [state.minimap, state.ready], [false, ['', '', '']]);
      });
    },
  );
}
