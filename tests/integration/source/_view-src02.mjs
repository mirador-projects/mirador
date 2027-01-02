// SRC-02: large-file chunks, worker highlighting and soft wrap.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, sleep, withServer } from '../../support/harness.mjs';
import { writeZipFile } from '../browse/_helpers.mjs';
import {
  addInitScript,
  codeOf,
  dataIslandsOf,
  metaLabelsOf,
  moveMouse,
  numberedLines,
  pressEnter,
  realClick,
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

const MODIFIER_BITS = { alt: 1, ctrl: 2, meta: 4, shift: 8 };

/** Real pointer click with modifiers/middle/right button plus a guard for native menu/default effects. */
async function guardedLineClick(page, selector, { modifiers = 0, button = 'left', buttons = 1 } = {}) {
  const point = await page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(r.height / 2, 10)) };
  })()`);
  if (!point) throw new Error(`guardedLineClick: missing ${selector}`);
  await page.evaluate(`(() => {
    if (!window.__lineClickGuardInstalled) {
      window.__lineClickGuardInstalled = true;
      window.__lineClickGuard = null;
      window.__lineClickGuardArmed = false;
      const record = (event) => {
        if (!window.__lineClickGuardArmed || window.__lineClickGuard) return;
        window.__lineClickGuard = { type: event.type, button: event.button, prevented: event.defaultPrevented };
        event.preventDefault();
      };
      for (const type of ['click', 'auxclick', 'contextmenu']) window.addEventListener(type, record);
    }
    window.__lineClickGuard = null;
    window.__lineClickGuardArmed = true;
  })()`);
  await moveMouse(page, point.x, point.y);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button, buttons, clickCount: 1, modifiers });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button, buttons: 0, clickCount: 1, modifiers });
  const seen = await page.waitFor('window.__lineClickGuard !== null', 1500);
  await page.evaluate('window.__lineClickGuardArmed = false');
  return { seen, guard: await page.evaluate('window.__lineClickGuard') };
}

/** Observable line-target and gutter clickability state. */
function lineState(page) {
  return page.evaluate(`(() => {
    const card = document.querySelector('.content-card');
    const numbers = Array.from(document.querySelectorAll('.source .gutter span[id], .source-chunk .gutter span[id]'));
    return {
      hash: location.hash,
      path: location.pathname + location.search,
      historyLength: history.length,
      scrollTop: card ? Math.round(card.scrollTop) : Math.round(window.scrollY),
      targets: document.querySelectorAll('.gutter span.target').length,
      starts: document.querySelectorAll('.gutter span.target-start').length,
      overlays: document.querySelectorAll('.source-target-line').length,
      matches: document.querySelectorAll('.source-target-match').length,
      gutterLinks: document.querySelectorAll('.gutter a').length,
      focusableNumbers: numbers.filter((n) => n.tabIndex >= 0 || n.hasAttribute('href')).length,
      focusedLine: document.activeElement?.id || '',
      readyState: document.readyState,
    };
  })()`);
}
function chunkStarts(html) {
  return [...html.matchAll(CHUNK_TAGS)].map((match) => [Number(match[1]), Number(match[2])]);
}

export async function runSrc02(t, ctx) {
  const root = ctx.fixtureRoot;
  const exact256k = `${('a'.repeat(511) + '\n').repeat(512)}`;
  const workerLines = Array.from({ length: 520 }, (_, index) => `const token_${index} = "${'w'.repeat(560)}";`);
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
    'chunk-long.txt': numberedLines(600, (index) => (index === 550 ? 'x'.repeat(30000) : `line ${String(index).padStart(4, '0')} ${'y'.repeat(400)}`)),
    'long.rs': numberedLines(700, (index) => `const value_${index} = ${index}; // line ${index}`),
    'page.html': '<!doctype html>\n<html>\n<body>\n<p>line 2</p>\n<p>line 5</p>\n</body>\n</html>\n',
  });
  await writeZipFile(join(root, 'bundle.zip'), [
    { name: 'inside.txt', data: numberedLines(8, (index) => `archive line ${index}`) },
  ]);
  const softSource = await readFile(join(root, 'soft.rs'), 'utf8');
  const workerExpected = `${workerLines.slice(0, 500).join('\n')}\n`;

  await withServer(
    { root, noSettings: true, env: { PATH: '' } },
    async (server) => {
      // ---------- server-side threshold matrix ----------
      const big = await fetchText(`${server.url}/chunk.txt`);
      t.eq('SRC-02 big file is chunked with full metadata', [
        wrapTagOf(big.text).includes('source-wrap source-chunked'),
        wrapTagOf(big.text).includes('data-source-lines="1200"'),
        wrapTagOf(big.text).includes('data-chunk-lines="500"'),
        wrapTagOf(big.text).includes('--gutter-width: calc(26px + 4ch)'),
        wrapTagOf(big.text).includes('data-source-lite'),
      ], [true, true, true, true, false]);
      t.eq('SRC-02 1200 physical lines make 500/500/200 chunks', chunkStarts(big.text), [[1, 500], [501, 500], [1001, 200]]);
      t.eq('SRC-02 chunk markup rows match data attributes', (big.text.match(/<pre class="gutter">/g) || []).length, 3);
      t.eq('SRC-02 full content is not truncated', [big.text.includes('line 0001'), big.text.includes('line 1200'), big.text.includes('已分块加载完整内容'), big.text.includes('1200 行）')], [true, true, true, true]);
      t.eq('SRC-02 chunked server markup has no line positions, clickable links or highlight', [
        big.text.includes('<span id="L'),
        big.text.includes('<a id="L'),
        big.text.includes('href="#L'),
        big.text.includes('class="hljs"'),
        dataIslandsOf(big.text).includes('source'),
        dataIslandsOf(big.text).includes('minimap'),
      ], [false, false, false, false, true, true]);
      t.includes('SRC-02 chunked head line count', metaLabelsOf(big.text)[3], '1200 行');

      const exact500 = await fetchText(`${server.url}/exact500.txt`);
      t.eq('SRC-02 500 lines + trailing newline counts as 500 physical rows and stays un-chunked', [chunkStarts(exact500.text), exact500.text.includes('文件较大'), metaLabelsOf(exact500.text)[3]], [[], false, '500 行']);
      t.eq('SRC-02 exact500 keeps line numbers without chunk metadata', [wrapTagOf(exact500.text).includes('source-chunked'), wrapTagOf(exact500.text).includes('data-source-lines'), exact500.text.includes('<span id="L500"'), exact500.text.includes('<span id="L501"')], [false, false, true, false]);

      for (const [name, expectedRows] of [
        ['lines499.txt', 499],
        ['lines500-nonl.txt', 500],
        ['large450.txt', 450],
        ['smallmany.txt', 2000],
      ]) {
        const page = await fetchText(`${server.url}/${name}`);
        t.eq(`SRC-02 ${name} is not chunked`, [
          page.text.includes('source-chunked'),
          page.text.includes('文件较大'),
          page.text.includes('<span id="L1">1</span>'),
          metaLabelsOf(page.text)[3],
        ], [false, false, true, `${expectedRows} 行`]);
      }

      const atLimit = await fetchText(`${server.url}/exact256k.txt`);
      t.eq('SRC-02 exactly 256 KiB stays un-chunked', [atLimit.text.includes('source-chunked'), atLimit.text.includes('<span id="L1"'), metaLabelsOf(atLimit.text)[3]], [false, true, '512 行']);
      const overLimit = await fetchText(`${server.url}/exact256k-plus.txt`);
      t.eq('SRC-02 one byte over 256 KiB with >500 lines becomes chunked', [overLimit.text.includes('source-chunked'), chunkStarts(overLimit.text), overLimit.text.includes('<span id="L')], [true, [[1, 500], [501, 12]], false]);

      const softMarkup = await fetchText(`${server.url}/soft.rs`);
      t.eq('SRC-02 soft.rs advertises soft wrap and keeps server escaping', [
        wrapTagOf(softMarkup.text).includes('data-soft-wrap="1"'),
        wrapTagOf(softMarkup.text).includes('data-source-lite'),
        codeOf(softMarkup.text).includes('<code class="language-rust">'),
        codeOf(softMarkup.text).includes('/* multi\nline\ncomment */'),
      ], [true, false, true, true]);
      const markdownSource = await fetchText(`${server.url}/emphasis.md?raw=1`);
      t.eq('SRC-02 emphasis.md raw source is Markdown with line numbers', [wrapTagOf(markdownSource.text).includes('data-soft-wrap'), codeOf(markdownSource.text).includes('language-markdown'), markdownSource.text.includes('id="L1"')], [false, true, true]);

      // ---------- browser: lazy chunks, one per idle round, alignment, #L ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await addInitScript(page, IDLE_INIT);
        await page.goto(`${server.url}/idle-big.rs`);
        t.eq('SRC-02 page has four source chunks', await page.waitFor(`document.querySelectorAll('.source-chunk').length === 4`, 5000), true);
        t.eq('SRC-02 first visible chunk is highlighted lazily', await page.waitFor(`document.querySelectorAll('.source-chunk')[0]?.dataset.highlightReady === '1'`, 6000), true);
        const initial = await page.evaluate(`(() => {
          const chunks = Array.from(document.querySelectorAll('.source-chunk'));
          const code = chunks[0].querySelector('.code code');
          const anchors = Array.from(chunks[0].querySelectorAll('.gutter span'));
          const codeTop = code.getBoundingClientRect().top;
          return {
            ready: chunks.map((chunk) => chunk.dataset.highlightReady || ''),
            anchors: chunks.map((chunk) => chunk.querySelectorAll('.gutter span').length),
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
        t.eq('SRC-02 only the first chunk is enhanced initially', [initial.ready, initial.anchors, initial.hljs], [['1', '', '', ''], [500, 0, 0, 0], [true, false, false, false]]);
        t.eq('SRC-02 visible chunk gutters align with 21px code lines', [initial.alignment.every((offset) => Math.abs(offset) <= 1.5), initial.heights.every((height) => height === 21)], [true, true]);
        t.eq('SRC-02 one chunk is highlighted per idle round', [initial.idleWorst, initial.idleDeltas.every((delta) => delta === 1)], [1, true]);
        t.eq('SRC-02 chunked page has no horizontal overflow', [initial.docOverflow, initial.chunkOverflow], [true, true]);
        t.eq('SRC-02 chunks use content-visibility with intrinsic height fallback', [initial.contentVisibility, initial.intrinsicHeight !== 'none', initial.supportsGate], ['auto', true, true]);

        // `#L750` scrolls to the second chunk, lazy-generates its gutter and
        // paints the target line overlay aligned with the anchor.
        await page.evaluate(`location.hash = '#L750'`);
        t.eq('SRC-02 #L750 creates the line-number target in the second chunk', await page.waitFor(`document.getElementById('L750')?.classList.contains('target') && document.querySelector('.source-target-line') !== null`, 5000), true);
        await page.waitFor(`document.querySelectorAll('.source-chunk')[1]?.dataset.highlightReady === '1'`, 6000);
        const target = await page.evaluate(`(() => {
          const chunk = document.getElementById('L750').closest('.source-chunk');
          const anchor = document.getElementById('L750').getBoundingClientRect();
          const overlay = chunk.querySelector('.source-target-line').getBoundingClientRect();
          const card = document.querySelector('.content-card').getBoundingClientRect();
          return {
            chunkStart: chunk.dataset.start,
            anchors: Array.from(document.querySelectorAll('.source-chunk')).map((item) => item.querySelectorAll('.gutter span').length),
            overlayAligned: Math.abs(overlay.top - anchor.top) <= 1 && Math.abs(overlay.height - anchor.height) <= 1,
            visible: anchor.top >= card.top && anchor.bottom <= card.bottom,
            centerOffset: Math.abs((anchor.top + anchor.height / 2) - (card.top + card.height / 2)),
            scrollTop: document.querySelector('.content-card').scrollTop,
            hljs: !!chunk.querySelector('code.hljs'),
          };
        })()`);
        t.eq('SRC-02 #L750 lazy-generates only near chunk gutters', target.anchors, [500, 500, 0, 0]);
        t.eq('SRC-02 #L750 target overlay aligns and scrolls into view', [target.chunkStart, target.overlayAligned, target.visible, target.centerOffset <= 90, target.scrollTop > 0, target.hljs], ['501', true, true, true, true, true]);

        // Jumping straight to the bottom skips the middle chunk; scrolling back
        // to it later highlights it on demand.
        await page.evaluate(`document.querySelector('.content-card').scrollTop = 1e9`);
        t.eq('SRC-02 jumping to the bottom highlights the last chunk only', await page.waitFor(`document.querySelectorAll('.source-chunk')[3]?.dataset.highlightReady === '1'`, 6000), true);
        const skipped = await page.evaluate(`Array.from(document.querySelectorAll('.source-chunk')).map((chunk) => chunk.dataset.highlightReady || '')`);
        t.eq('SRC-02 middle chunk is skipped by a fast scroll', skipped, ['1', '1', '', '1']);
        await page.evaluate(`(() => {
          const card = document.querySelector('.content-card');
          const chunk = document.querySelectorAll('.source-chunk')[2];
          card.scrollTop += chunk.getBoundingClientRect().top - card.getBoundingClientRect().top;
        })()`);
        t.eq('SRC-02 scrolling to the skipped chunk highlights it later', await page.waitFor(`document.querySelectorAll('.source-chunk')[2]?.dataset.highlightReady === '1'`, 6000), true);
        const finalIdle = await page.evaluate(`({ worst: window.__idleWorst, ready: Array.from(document.querySelectorAll('.source-chunk')).map((chunk) => chunk.dataset.highlightReady || ''), anchors: Array.from(document.querySelectorAll('.source-chunk')).map((chunk) => chunk.querySelectorAll('.gutter span').length) })`);
        t.eq('SRC-02 all chunks become enhanced one idle round at a time', [finalIdle.worst, finalIdle.ready, finalIdle.anchors], [1, ['1', '1', '1', '1'], [500, 500, 500, 500]]);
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

      // ---------- browser: a silent Worker is no longer timed out ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await addInitScript(page, WORKER_BLOCK);
        await page.goto(`${server.url}/worker-big.rs`);
        await page.waitFor('window.__workerAt > 0', 4000);
        await sleep(3300);
        const result = await page.evaluate(`(() => {
          const chunk = document.querySelector('.source-chunk');
          const code = chunk.querySelector('.code code');
          return {
            skipped: code.dataset.highlightSkipped || '',
            hljs: code.classList.contains('hljs'),
            spans: code.querySelectorAll('span').length,
            ready: chunk.dataset.highlightReady,
            elapsed: performance.now() - window.__workerAt,
            textLength: code.textContent.length,
          };
        })()`);
        t.eq('SRC-02 silent Worker stays plain without a 3s timeout or skipped marker', [
          result.skipped,
          result.hljs,
          result.spans,
          result.ready,
          result.elapsed >= 3200,
          result.textLength > 256 * 1024,
        ], ['', false, 0, '1', true, true]);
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
        t.eq('SRC-02 Markdown text is unchanged', result.codeText, await readFile(join(root, 'emphasis.md'), 'utf8'));
      });

      // ---------- browser: soft wrap, span reopening, gutter heights, resize, #L ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/soft.rs#L3`);
        t.eq('SRC-02 soft-wrap page splits highlighted lines into block spans', await page.waitFor(`document.querySelectorAll('.source-text-line').length >= 6`, 6000), true);
        t.eq('SRC-02 soft-wrap page finishes highlighting', await page.waitFor(`document.querySelector('.source .code code')?.classList.contains('hljs')`, 6000), true);
        await page.waitFor(`document.querySelector('.gutter span.target')?.id === 'L3' && document.querySelector('.source-target-line') !== null`, 5000);
        const state = async () => page.evaluate(`(() => {
          const code = document.querySelector('.source .code code');
          const lines = Array.from(code.querySelectorAll(':scope > .source-text-line'));
          const anchors = Array.from(document.querySelectorAll('.source .gutter span'));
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
            target: document.querySelector('.gutter span.target')?.id || '',
            anchor3: anchors[2] ? { top: Math.round(anchors[2].getBoundingClientRect().top), height: Math.round(anchors[2].getBoundingClientRect().height) } : null,
            codeText: code.textContent,
            overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
          };
        })()`);
        const before = await state();
        t.eq('SRC-02 soft.rs wraps 6 physical lines over 6 line numbers (no trailing empty wrapper)', [before.wrap, before.lineCount, before.anchorCount, before.lastEmpty], ['1', 6, 6, false]);
        t.eq('SRC-02 wrapped lines keep gutter heights and positions aligned', [before.aligned, before.heights[0] > 100, before.heights.slice(1).every((height) => height === 21)], [true, true, true]);
        t.eq('SRC-02 crossing hljs spans are closed and reopened per line', [before.balanced.every(Boolean), before.line3Html.includes('<span class="hljs-comment">line</span>')], [true, true]);
        t.eq('SRC-02 L3 target overlay follows the wrapped line', [before.target, before.overlay.top === before.anchor3.top, before.overlay.height === before.anchor3.height], ['L3', true, true]);
        t.eq('SRC-02 soft-wrap text stays exact', before.codeText, softSource);
        t.eq('SRC-02 soft-wrap page has no horizontal overflow', before.overflow, true);

        // hashchange moves the target and overlay.
        await page.evaluate(`location.hash = '#L4'`);
        t.eq('SRC-02 hashchange moves the target to L4', await page.waitFor(`document.querySelector('.gutter span.target')?.id === 'L4'`, 4000), true);
        const moved = await page.evaluate(`(() => { const a = document.getElementById('L4').getBoundingClientRect(); const o = document.querySelector('.source-target-line').getBoundingClientRect(); return { aligned: Math.abs(o.top - a.top) <= 1 && Math.abs(o.height - a.height) <= 1, overlays: document.querySelectorAll('.source-target-line').length }; })()`);
        t.eq('SRC-02 hashchange keeps a single aligned target overlay', moved, { aligned: true, overlays: 1 });

        // Resize re-wraps the tall line and resizes gutter line numbers + overlay.
        await page.evaluate(`location.hash = '#L3'`);
        await page.waitFor(`document.querySelectorAll('.source-target-line').length === 1`, 4000);
        const beforeHeight = before.heights[0];
        await page.setViewport(760, 800);
        t.eq('SRC-02 resize re-wraps the tall line', await page.waitFor(`(() => { const line = document.querySelector('.source-text-line'); return line && line.getBoundingClientRect().height > ${beforeHeight}; })()`, 5000), true);
        // Resize re-layouts every gutter line number and the target overlay; poll
        // until both the overlay and the full gutter reach their new geometry.
        t.eq('SRC-02 resize keeps the target overlay aligned to L3', await page.waitFor(`(() => { const a = document.querySelectorAll('.source .gutter span')[2]; const o = document.querySelector('.source-target-line'); const t = document.getElementById('L3'); return o && a && t && Math.abs(o.getBoundingClientRect().top - t.getBoundingClientRect().top) <= 1; })()`, 5000), true);
        await page.waitFor(`(() => { const lines = Array.from(document.querySelectorAll('.source .code code > .source-text-line')); const anchors = Array.from(document.querySelectorAll('.source .gutter span')); return lines.length === anchors.length && lines.every((line, index) => Math.abs(anchors[index].getBoundingClientRect().top - line.getBoundingClientRect().top) <= 1 && Math.abs(anchors[index].getBoundingClientRect().height - line.getBoundingClientRect().height) <= 1); })()`, 3000);
        const resized = await state();
        t.eq('SRC-02 resize keeps gutter heights and overlay aligned', [resized.aligned, resized.overlay.top === resized.anchor3.top, resized.overlay.height === resized.anchor3.height], [true, true, true]);
      });

      // ---------- browser: small-source line target centering / tall line / invalid hashes ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/long.rs#L350`);
        t.eq('SRC-02 long source target L350 activates', await page.waitFor(`document.querySelector('.gutter span.target')?.id === 'L350' && document.querySelector('.source-target-line') !== null`, 5000), true);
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
        t.eq('SRC-02 small-source hashchange moves target to L500', await page.waitFor(`document.querySelector('.gutter span.target')?.id === 'L500' && document.querySelectorAll('.source-target-line').length === 1`, 4000), true);
        await page.evaluate(`location.hash = '#L99999'`);
        t.eq('SRC-02 out-of-range hash clears target and overlay', await page.waitFor(`document.querySelector('.gutter span.target') === null && document.querySelectorAll('.source-target-line').length === 0`, 3000), true);
        await page.evaluate(`location.hash = '#Lfoo'`);
        await page.evaluate(`location.hash = '#L1'`);
        await page.waitFor(`document.querySelector('.gutter span.target')?.id === 'L1'`, 3000);
        await page.evaluate(`location.hash = '#Lfoo'`);
        t.eq('SRC-02 non-numeric hash is ignored and clears the target', await page.waitFor(`document.querySelector('.gutter span.target') === null && document.querySelectorAll('.source-target-line').length === 0`, 3000), true);
      });

      // ---------- browser: direct #L on a very tall wrapped line falls back; range targets stay bounded ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/tall.txt#L1`);
        t.eq('SRC-02 a very tall wrapped #L target only marks the line number', await page.waitFor(`document.querySelector('.gutter span.target-start')?.id === 'L1' && document.querySelectorAll('.source-target-line').length === 0 && document.querySelectorAll('.source-target-match').length === 0`, 7000), true);
        await page.waitFor(`document.querySelectorAll('.source-text-line').length >= 3`, 5000);
        await page.waitFor(`(() => { const a = document.getElementById('L1').getBoundingClientRect(); const c = document.querySelector('.content-card').getBoundingClientRect(); return a.top >= c.top && a.top <= c.top + 140; })()`, 4000);
        const tall = await page.evaluate(`(() => {
          const card = document.querySelector('.content-card').getBoundingClientRect();
          const anchor = document.getElementById('L1');
          const box = anchor.getBoundingClientRect();
          const line = document.querySelector('.source-text-line').getBoundingClientRect();
          const mark = document.querySelector('.gutter span.target-start');
          return {
            anchorHeight: Math.round(box.height),
            lineHeight: Math.round(line.height),
            cardHeight: card.height,
            classes: anchor.className,
            target: document.querySelectorAll('.gutter span.target').length,
            overlayCount: document.querySelectorAll('.source-target-line').length,
            markBg: mark ? getComputedStyle(mark).backgroundSize : '',
            topOffset: box.top - card.top,
            scrollTop: document.querySelector('.content-card').scrollTop,
          };
        })()`);
        t.eq('SRC-02 a tall line taller than two viewports skips the full overlay and marks only the gutter row', [
          tall.anchorHeight > tall.cardHeight * 2,
          tall.anchorHeight === tall.lineHeight,
          tall.classes,
          tall.target,
          tall.overlayCount,
          tall.markBg,
          tall.topOffset >= 40 && tall.topOffset <= 140,
          tall.scrollTop === 0,
        ], [true, true, 'target-start', 0, 0, '100% 21px', true, true]);

        // Range jump inside the tall line: bounded 240-char band + yellow match, scrolled to the match.
        await page.evaluate(`location.hash = '#L1C15001-15006'`);
        await page.waitFor(`document.querySelectorAll('.source-target-match').length === 1`, 5000);
        await page.waitFor(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const mark = document.querySelector('.source-target-match')?.getBoundingClientRect(); const band = document.querySelector('.source-target-line')?.getBoundingClientRect(); if (!mark || !band) return false; return mark.top >= card.top && mark.bottom <= card.bottom && mark.top >= band.top - 1 && mark.bottom <= band.bottom + 1; })()`, 5000);
        const range = await page.evaluate(`(() => {
          const card = document.querySelector('.content-card').getBoundingClientRect();
          const anchor = document.getElementById('L1').getBoundingClientRect();
          const band = document.querySelector('.source-target-line').getBoundingClientRect();
          const match = document.querySelector('.source-target-match').getBoundingClientRect();
          return {
            bandHeight: Math.round(band.height),
            bandRowsBounded: band.height > 0 && band.height <= 21 * 4 && band.height % 21 === 0 && band.height < anchor.height,
            matchRowAligned: Array.from(document.querySelectorAll('.source-target-match')).every((mark) => Math.round(mark.getBoundingClientRect().height) === 21),
            anchorsTall: Math.round(anchor.height) > Math.round(card.height * 2),
            matchVisible: match.top >= card.top && match.bottom <= card.bottom,
            matchW: Math.round(match.width),
            matchCount: document.querySelectorAll('.source-target-match').length,
            gutterTarget: document.querySelectorAll('.gutter span.target').length,
            gutterStart: document.querySelectorAll('.gutter span.target-start').length,
            overlays: document.querySelectorAll('.source-target-line').length,
            scrollTop: Math.round(document.querySelector('.content-card').scrollTop),
            hash: location.hash,
          };
        })()`);
        t.eq('SRC-02 a range target in a tall line scrolls to the match with a bounded band and yellow match boxes', [
          range.hash, range.overlays, range.matchCount, range.matchW > 0, range.matchVisible, range.bandRowsBounded, range.matchRowAligned, range.anchorsTall, range.gutterTarget, range.gutterStart, range.scrollTop > 0,
        ], ['', 1, 1, true, true, true, true, true, 0, 0, true]);

        // Resize within the 2.4s highlight window re-wraps the tall line and keeps
        // the stripped range target aligned; re-arm the window right before resizing.
        await page.evaluate(`location.hash = '#L1C15001-15006'`);
        await page.waitFor(`location.hash === '' && document.querySelectorAll('.source-target-match').length === 1`, 4000);
        await page.setViewport(760, 800);
        await page.waitFor(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const mark = document.querySelector('.source-target-match')?.getBoundingClientRect(); const band = document.querySelector('.source-target-line')?.getBoundingClientRect(); return Boolean(mark && band) && mark.top >= card.top && mark.bottom <= card.bottom && mark.top >= band.top - 1 && mark.bottom <= band.bottom + 1; })()`, 6000);
        const resized = await page.evaluate(`(() => ({ marks: document.querySelectorAll('.source-target-match').length, bands: document.querySelectorAll('.source-target-line').length, hash: location.hash, matchVisible: (() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const mark = document.querySelector('.source-target-match')?.getBoundingClientRect(); return Boolean(mark) && mark.top >= card.top && mark.bottom <= card.bottom; })() }))()`);
        t.eq('SRC-02 resizing a tall soft-wrapped line keeps the range match and band aligned after the hash was stripped', [resized.marks, resized.bands, resized.hash, resized.matchVisible], [1, 1, '', true]);
        const cleared = await page.waitFor(`document.querySelectorAll('.source-target-line, .source-target-match').length === 0`, 5000);
        t.eq('SRC-02 the resized range highlight auto-clears after 2.4s with the URL clean', [cleared, await page.evaluate(`location.hash`), await page.evaluate(`document.querySelectorAll('.source-target-line, .source-target-match').length`)], [true, '', 0]);
        await page.reload();
        await page.waitFor(`document.documentElement.dataset.islandsReady === 'ready'`, 6000);
        t.eq('SRC-02 refreshing after the one-shot range target shows the plain source page with no replayed highlight', [await page.evaluate(`location.hash`), await page.evaluate(`document.querySelectorAll('.source-target-line, .source-target-match').length`)], ['', 0]);
      });

      // ---------- browser: short/wrapped range targets (whole-line vs bounded band, gutter target) ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/soft.rs#L3C1-4`);
        await page.waitFor(`location.hash === '' && document.querySelectorAll('.source-target-match').length === 1`, 6000);
        await page.waitFor(`document.querySelectorAll('.source-target-line').length === 1`, 4000);
        const shortRange = await page.evaluate(`(() => { const band = document.querySelector('.source-target-line').getBoundingClientRect(); const mark = document.querySelector('.source-target-match').getBoundingClientRect(); const card = document.querySelector('.content-card').getBoundingClientRect(); const anchor = document.getElementById('L3').getBoundingClientRect(); return { hash: location.hash, bandH: Math.round(band.height), bandAligned: Math.abs(band.top - anchor.top) <= 1, matchW: Math.round(mark.width), matchH: Math.round(mark.height), matchVisible: mark.top >= card.top && mark.bottom <= card.bottom, gutterTarget: document.querySelectorAll('.gutter span.target').length, bands: document.querySelectorAll('.source-target-line').length, marks: document.querySelectorAll('.source-target-match').length }; })()`);
        t.eq('SRC-02 a short line range target strips the hash and paints one full 21px row (band covers the gutter, match row 21px)', [shortRange.hash, shortRange.bands, shortRange.marks, shortRange.bandH, shortRange.bandAligned, shortRange.matchW > 0, shortRange.matchH, shortRange.matchVisible, shortRange.gutterTarget], ['', 1, 1, 21, true, true, 21, true, 0]);

        await page.evaluate(`location.hash = '#L1C2501-2506'`);
        await page.waitFor(`location.hash === '' && document.querySelectorAll('.source-target-match').length === 1`, 5000);
        await page.waitFor(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const mark = document.querySelector('.source-target-match')?.getBoundingClientRect(); return Boolean(mark) && mark.top >= card.top && mark.bottom <= card.bottom; })()`, 5000);
        const wrapped = await page.evaluate(`(() => { const anchor = document.getElementById('L1').getBoundingClientRect(); const band = document.querySelector('.source-target-line').getBoundingClientRect(); return { hash: location.hash, anchorH: Math.round(anchor.height), bandH: Math.round(band.height), bounded: band.height <= 21 * 4 && band.height % 21 === 0 && band.height < anchor.height, gutterTarget: document.querySelectorAll('.gutter span.target').length, marks: document.querySelectorAll('.source-target-match').length, bands: document.querySelectorAll('.source-target-line').length }; })()`);
        t.eq('SRC-02 a wrapped-line range target uses whole-row band(s) and no full-height gutter target, replacing the target on a new range hashchange', [wrapped.hash, wrapped.bounded, wrapped.bands, wrapped.marks, wrapped.gutterTarget, wrapped.anchorH > 100], ['', true, 1, 1, 0, true]);
      });

      // ---------- browser: a new range hashchange inside the 2.4s window resets the highlight timer ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/long.rs#L350C1-2`);
        await page.waitFor(`location.hash === '' && document.querySelectorAll('.source-target-match').length === 1`, 6000);
        await page.evaluate(`new Promise((r) => setTimeout(r, 1200))`);
        await page.evaluate(`location.hash = '#L351C1-2'`);
        await page.waitFor(`location.hash === '' && document.querySelectorAll('.source-target-match').length === 1`, 4000);
        await page.evaluate(`new Promise((r) => setTimeout(r, 1600))`);
        const stillArmed = await page.evaluate(`(() => ({ hash: location.hash, bands: document.querySelectorAll('.source-target-line').length, matches: document.querySelectorAll('.source-target-match').length }))()`);
        t.eq('SRC-02 a new range hashchange inside the 2.4s window replaces the target and resets the highlight timer', [stillArmed.hash, stillArmed.bands, stillArmed.matches], ['', 1, 1]);
        t.eq('SRC-02 the reset range highlight clears 2.4s after the new target', await page.waitFor(`document.querySelectorAll('.source-target-line, .source-target-match').length === 0`, 4000), true);
      });

      // ---------- browser: chunked source range targets and tall-line fallback in a chunk ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/chunk.txt#L750C1-4`);
        await page.waitFor(`location.hash === '' && document.querySelectorAll('.source-target-match').length === 1`, 6000);
        await page.waitFor(`document.querySelectorAll('.source-target-line').length === 1`, 4000);
        await page.waitFor(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const mark = document.querySelector('.source-target-match')?.getBoundingClientRect(); return Boolean(mark) && mark.top >= card.top && mark.bottom <= card.bottom; })()`, 5000);
        const chunked = await page.evaluate(`(() => { const chunks = Array.from(document.querySelectorAll('.source-chunk')); const second = chunks[1]; return { hash: location.hash, chunk: chunks.indexOf(document.querySelector('.source-chunk .source-target-line')?.closest('.source-chunk')), bands: document.querySelectorAll('.source-target-line').length, marks: document.querySelectorAll('.source-target-match').length, gutterTarget: document.querySelectorAll('.gutter span.target').length, bandH: Math.round(document.querySelector('.source-target-line').getBoundingClientRect().height), inChunk: Boolean(second?.querySelector('.source-target-line')) && Boolean(second?.querySelector('.source-target-match')) }; })()`);
        t.eq('SRC-02 a chunked source range target lands in the target chunk with a 21px band, match, no gutter target and a stripped hash', [chunked.hash, chunked.chunk, chunked.bands, chunked.marks, chunked.bandH, chunked.gutterTarget, chunked.inChunk], ['', 1, 1, 1, 21, 0, true]);
        const chunkScroll = await page.evaluate(`Math.round(document.querySelector('.content-card').scrollTop)`);
        const chunkCleared = await page.waitFor(`document.querySelectorAll('.source-target-line, .source-target-match').length === 0`, 5000);
        t.eq('SRC-02 the chunked range highlight auto-clears after 2.4s while the URL stays clean and the scroll position does not move', [chunkCleared, await page.evaluate(`location.hash`), await page.evaluate(`Math.round(document.querySelector('.content-card').scrollTop)`)], [true, '', chunkScroll]);
        await page.reload();
        await page.waitFor(`document.documentElement.dataset.islandsReady === 'ready'`, 6000);
        t.eq('SRC-02 refreshing after the chunked one-shot range target shows the plain source page with no replayed highlight', [await page.evaluate(`location.hash`), await page.evaluate(`document.querySelectorAll('.source-target-line, .source-target-match').length`)], ['', 0]);

        await page.goto(`${server.url}/chunk-long.txt#L550`);
        t.eq('SRC-02 a very tall line in a chunked source falls back to the line-number mark', await page.waitFor(`document.querySelector('.gutter span.target-start')?.id === 'L550' && document.querySelectorAll('.source-target-line').length === 0`, 7000), true);
        await page.evaluate(`location.hash = '#L550C15001-15006'`);
        await page.waitFor(`location.hash === '' && document.querySelectorAll('.source-target-match').length === 1`, 6000);
        await page.waitFor(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const mark = document.querySelector('.source-target-match')?.getBoundingClientRect(); const band = document.querySelector('.source-target-line')?.getBoundingClientRect(); return Boolean(mark && band) && mark.top >= card.top && mark.bottom <= card.bottom && mark.top >= band.top - 1 && mark.bottom <= band.bottom + 1; })()`, 6000);
        const chunkLong = await page.evaluate(`(() => { const chunk = document.querySelector('.source-target-line')?.closest('.source-chunk'); const mark = document.querySelector('.source-target-match')?.getBoundingClientRect(); const card = document.querySelector('.content-card').getBoundingClientRect(); const anchor = document.getElementById('L550'); const band = document.querySelector('.source-target-line').getBoundingClientRect(); return { hash: location.hash, chunkStart: chunk?.getAttribute('data-start') || '', bands: document.querySelectorAll('.source-target-line').length, marks: document.querySelectorAll('.source-target-match').length, bandH: Math.round(band.height), matchVisible: Boolean(mark) && mark.top >= card.top && mark.bottom <= card.bottom, tall: Boolean(anchor) && anchor.getBoundingClientRect().height > card.height * 2, gutterTarget: document.querySelectorAll('.gutter span.target').length, gutterStart: document.querySelectorAll('.gutter span.target-start').length, scrollTop: Math.round(document.querySelector('.content-card').scrollTop) }; })()`);
        t.eq('SRC-02 a range target in a chunked tall line uses a bounded band, skips the tall gutter highlight and strips the hash', [chunkLong.hash, chunkLong.chunkStart, chunkLong.bands, chunkLong.marks, chunkLong.bandH > 0 && chunkLong.bandH < 200, chunkLong.matchVisible, chunkLong.tall, chunkLong.gutterTarget, chunkLong.gutterStart, chunkLong.scrollTop > 0], ['', '501', 1, 1, true, true, true, 0, 0, true]);
      });

      // ---------- plain #L line-number targets stay persistent and reload-targeted (not one-shot) ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/chunk.txt#L750`);
        await page.waitFor(`document.querySelector('.gutter span.target')?.id === 'L750' && document.querySelectorAll('.source-target-line').length === 1`, 6000);
        const initial = await page.evaluate(`(() => ({ hash: location.hash, bands: document.querySelectorAll('.source-target-line').length, targets: document.querySelectorAll('.gutter span.target').length }))()`);
        await page.evaluate(`new Promise((r) => setTimeout(r, 3000))`);
        const later = await page.evaluate(`(() => ({ hash: location.hash, bands: document.querySelectorAll('.source-target-line').length, targets: document.querySelectorAll('.gutter span.target').length }))()`);
        await page.reload();
        await page.waitFor(`document.documentElement.dataset.islandsReady === 'ready'`, 6000);
        await page.waitFor(`document.querySelector('.gutter span.target')?.id === 'L750' && document.querySelectorAll('.source-target-line').length === 1`, 4000);
        const reloaded = await page.evaluate(`(() => ({ hash: location.hash, bands: document.querySelectorAll('.source-target-line').length, targets: document.querySelectorAll('.gutter span.target').length }))()`);
        t.eq('SRC-02 plain #L line-number targets keep their hash, persistent highlight and reload targeting (not one-shot)', [initial.hash, later.hash, later.bands, later.targets, reloaded.hash, reloaded.bands, reloaded.targets], ['#L750', '#L750', 1, 1, '#L750', 1, 1]);
        // Clicking the current #L750 line number is a no-op: hash, target,
        // overlay, scroll, history and the lazy gutter stay unchanged.
        await page.waitFor(`(() => { const a = document.getElementById('L750'); const c = document.querySelector('.content-card').getBoundingClientRect(); if (!a) return false; const r = a.getBoundingClientRect(); return r.top >= c.top && r.bottom <= c.bottom; })()`, 4000);
        const chunkBefore = await lineState(page);
        const chunkNumbersBefore = await page.evaluate(`Array.from(document.querySelectorAll('.source-chunk')).map((chunk) => chunk.querySelectorAll('.gutter span').length)`);
        await realClick(page, '.gutter span.target#L750');
        await sleep(150);
        const chunkAfter = await lineState(page);
        const chunkNumbersAfter = await page.evaluate(`Array.from(document.querySelectorAll('.source-chunk')).map((chunk) => chunk.querySelectorAll('.gutter span').length)`);
        t.eq('SRC-02 clicking the current chunked line number does nothing', {
          hash: chunkAfter.hash,
          scroll: chunkAfter.scrollTop === chunkBefore.scrollTop,
          history: chunkAfter.historyLength === chunkBefore.historyLength,
          targets: chunkAfter.targets,
          starts: chunkAfter.starts,
          overlays: chunkAfter.overlays + chunkAfter.matches,
          focusedLine: chunkAfter.focusedLine,
          numbers: chunkNumbersAfter.join(',') === chunkNumbersBefore.join(','),
        }, { hash: '#L750', scroll: true, history: true, targets: 1, starts: 0, overlays: 1, focusedLine: '', numbers: true });
        const chunkShape = await page.evaluate(`(() => { const n = document.getElementById('L750'); return { tag: n?.tagName || '', href: n?.getAttribute('href'), tabIndex: n?.tabIndex ?? null, links: document.querySelectorAll('.gutter a').length }; })()`);
        t.eq('SRC-02 chunked gutter line numbers are plain unfocusable spans', chunkShape, { tag: 'SPAN', href: null, tabIndex: -1, links: 0 });
      });

      // ---------- browser: deep-linked and clean line numbers are non-clickable ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/long.rs#L350`);
        await page.mustWaitFor(`document.querySelector('.gutter span.target')?.id === 'L350' && document.querySelectorAll('.source-target-line').length === 1`, 5000, 'long.rs deep link target');
        await page.waitFor(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const a = document.getElementById('L350').getBoundingClientRect(); return a.top >= card.top && a.bottom <= card.bottom && Math.abs((a.top + a.height / 2) - (card.top + card.height / 2)) <= 90; })()`, 4000);
        const shape = await page.evaluate(`(() => { const n = document.getElementById('L350'); return { tag: n?.tagName || '', href: n?.getAttribute('href'), tabIndex: n?.tabIndex ?? null, anchors: document.querySelectorAll('.gutter a').length, target: n?.classList.contains('target') }; })()`);
        t.eq('SRC-02 gutter line numbers are plain spans without links or focus', shape, { tag: 'SPAN', href: null, tabIndex: -1, anchors: 0, target: true });
        const before = await lineState(page);
        await realClick(page, '#L350');
        await sleep(150);
        const after = await lineState(page);
        t.eq('SRC-02 clicking the current plain line number leaves hash, target, overlay, history, scroll and focus untouched', {
          hash: after.hash,
          path: after.path,
          history: after.historyLength === before.historyLength,
          scroll: after.scrollTop === before.scrollTop,
          targets: after.targets,
          starts: after.starts,
          overlays: after.overlays,
          matches: after.matches,
          focusedLine: after.focusedLine,
          ready: after.readyState,
        }, { hash: '#L350', path: '/long.rs', history: true, scroll: true, targets: 1, starts: 0, overlays: 1, matches: 0, focusedLine: '', ready: 'complete' });

        // Clicking a different line while #L350 is active is also a no-op.
        await realClick(page, '#L351');
        await sleep(150);
        const otherLine = await lineState(page);
        t.eq('SRC-02 clicking another gutter line leaves the active #L350 target untouched', {
          hash: otherLine.hash,
          targets: otherLine.targets,
          overlays: otherLine.overlays,
          scroll: otherLine.scrollTop === after.scrollTop,
          history: otherLine.historyLength === after.historyLength,
          focusedLine: otherLine.focusedLine,
        }, { hash: '#L350', targets: 1, overlays: 1, scroll: true, history: true, focusedLine: '' });

        // Modifier/middle/right clicks are no-ops; no native link/default action runs.
        await page.evaluate(`window.__lineClickGuard = null; window.__lineClickGuardArmed = false; window.__lineClickGuardInstalled = false`);
        const modifierStart = await lineState(page);
        const modifierResults = [];
        for (const [label, modifiers] of [['meta', MODIFIER_BITS.meta], ['ctrl', MODIFIER_BITS.ctrl], ['shift', MODIFIER_BITS.shift], ['alt', MODIFIER_BITS.alt]]) {
          const guard = await guardedLineClick(page, '.gutter span.target#L350', { modifiers });
          const state = await lineState(page);
          modifierResults.push({ label, seen: guard.seen, hash: state.hash, targets: state.targets, overlays: state.overlays, history: state.historyLength === modifierStart.historyLength, scroll: state.scrollTop === modifierStart.scrollTop, focusedLine: state.focusedLine });
        }
        t.eq('SRC-02 modified clicks on a line number are no-ops keeping hash, target, overlay, scroll and history', modifierResults, [
          { label: 'meta', seen: true, hash: '#L350', targets: 1, overlays: 1, history: true, scroll: true, focusedLine: '' },
          { label: 'ctrl', seen: true, hash: '#L350', targets: 1, overlays: 1, history: true, scroll: true, focusedLine: '' },
          { label: 'shift', seen: true, hash: '#L350', targets: 1, overlays: 1, history: true, scroll: true, focusedLine: '' },
          { label: 'alt', seen: true, hash: '#L350', targets: 1, overlays: 1, history: true, scroll: true, focusedLine: '' },
        ]);
        const middle = await guardedLineClick(page, '.gutter span.target#L350', { button: 'middle', buttons: 4 });
        await sleep(150);
        const afterMiddle = await lineState(page);
        t.eq('SRC-02 middle click on a line number is a no-op', {
          seen: middle.seen,
          hash: afterMiddle.hash,
          targets: afterMiddle.targets,
          overlays: afterMiddle.overlays,
          history: afterMiddle.historyLength === modifierStart.historyLength,
          scroll: afterMiddle.scrollTop === modifierStart.scrollTop,
          focusedLine: afterMiddle.focusedLine,
        }, { seen: true, hash: '#L350', targets: 1, overlays: 1, history: true, scroll: true, focusedLine: '' });
        const rightClick = await guardedLineClick(page, '.gutter span.target#L350', { button: 'right', buttons: 2 });
        await sleep(150);
        const afterRight = await lineState(page);
        t.eq('SRC-02 right click on a line number is a no-op', {
          seen: rightClick.seen,
          hash: afterRight.hash,
          targets: afterRight.targets,
          overlays: afterRight.overlays,
          history: afterRight.historyLength === modifierStart.historyLength,
          scroll: afterRight.scrollTop === modifierStart.scrollTop,
          focusedLine: afterRight.focusedLine,
        }, { seen: true, hash: '#L350', targets: 1, overlays: 1, history: true, scroll: true, focusedLine: '' });

        // Clean page: clicking any line number neither selects nor navigates.
        await page.goto(`${server.url}/long.rs`);
        await page.mustWaitFor(`document.documentElement.dataset.islandsReady === 'ready' && document.getElementById('L5') !== null`, 6000, 'long.rs clean ready');
        const cleanBefore = await lineState(page);
        await realClick(page, '#L5');
        await sleep(150);
        const cleanAfter = await lineState(page);
        t.eq('SRC-02 clicking a gutter line number on a clean source page does nothing', {
          hash: cleanAfter.hash,
          history: cleanAfter.historyLength === cleanBefore.historyLength,
          targets: cleanAfter.targets,
          overlays: cleanAfter.overlays,
          focusedLine: cleanAfter.focusedLine,
          scroll: cleanAfter.scrollTop === cleanBefore.scrollTop,
          links: cleanAfter.gutterLinks,
        }, { hash: '', history: true, targets: 0, overlays: 0, focusedLine: '', scroll: true, links: 0 });

        // Another clean line and Enter/focus probes stay no-ops.
        await realClick(page, '#L6');
        await sleep(150);
        const otherClean = await lineState(page);
        t.eq('SRC-02 clicking another clean line number does nothing', [otherClean.hash, otherClean.targets, otherClean.overlays, otherClean.historyLength === cleanBefore.historyLength, otherClean.focusedLine], ['', 0, 0, true, '']);
        const focusAttempt = await page.evaluate(`(() => { const n = document.getElementById('L5'); n.focus({ preventScroll: true }); return document.activeElement === n; })()`);
        t.eq('SRC-02 gutter line numbers cannot receive keyboard focus', focusAttempt, false);
        const enterBefore = await lineState(page);
        await page.evaluate(`document.activeElement?.blur?.()`);
        await pressEnter(page);
        await sleep(150);
        const enterAfter = await lineState(page);
        t.eq('SRC-02 pressing Enter never selects a gutter line number', {
          hash: enterAfter.hash,
          targets: enterAfter.targets,
          overlays: enterAfter.overlays,
          history: enterAfter.historyLength === enterBefore.historyLength,
          focusedLine: enterAfter.focusedLine,
          path: enterAfter.path,
        }, { hash: '', targets: 0, overlays: 0, history: true, focusedLine: '', path: '/long.rs' });

        // Hash navigation (deep links, address edits, history) still drives the target.
        await page.evaluate(`location.hash = '#L5'`);
        t.eq('SRC-02 setting a #L hash still selects the line', await page.waitFor(`location.hash === '#L5' && document.querySelector('.gutter span.target')?.id === 'L5' && document.querySelectorAll('.source-target-line').length === 1`, 4000), true);
        await page.evaluate(`history.back()`);
        t.eq('SRC-02 going back to a clean entry clears the persistent target', await page.waitFor(`location.hash === '' && document.querySelectorAll('.gutter span.target, .gutter span.target-start, .source-target-line').length === 0`, 4000), true);
        await page.evaluate(`history.forward()`);
        t.eq('SRC-02 going forward restores the persistent target', await page.waitFor(`location.hash === '#L5' && document.querySelector('.gutter span.target')?.id === 'L5' && document.querySelectorAll('.source-target-line').length === 1`, 4000), true);
      });

      // ---------- browser: range targets stay one-shot; line-number clicks never convert them ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/long.rs#L350C1-2`);
        await page.mustWaitFor(`location.hash === '' && document.querySelectorAll('.source-target-match').length === 1 && document.querySelectorAll('.source-target-line').length === 1`, 6000, 'range target landed');
        await page.evaluate(`location.hash = '#L350C1-2'`);
        await page.mustWaitFor(`location.hash === '' && document.querySelectorAll('.source-target-match').length === 1`, 4000, 'range target re-armed');
        await page.waitFor(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const a = document.getElementById('L350').getBoundingClientRect(); return a.top >= card.top && a.bottom <= card.bottom; })()`, 4000);
        const rangeBefore = await lineState(page);
        await realClick(page, '#L350');
        await sleep(150);
        const rangeAfter = await lineState(page);
        t.eq('SRC-02 clicking a line number during an active range target does nothing', {
          hash: rangeAfter.hash,
          targets: rangeAfter.targets,
          starts: rangeAfter.starts,
          bands: rangeAfter.overlays,
          matches: rangeAfter.matches,
          history: rangeAfter.historyLength === rangeBefore.historyLength,
          focusedLine: rangeAfter.focusedLine,
        }, { hash: '', targets: 0, starts: 0, bands: 1, matches: 1, history: true, focusedLine: '' });

        // Invalid ranges fall back to a persistent plain line target; the hash stays.
        await page.goto(`${server.url}/long.rs#L4C0-5`);
        t.eq('SRC-02 invalid range #L4C0-5 falls back to a plain L4 target and keeps its hash', await page.waitFor(`location.hash === '#L4C0-5' && document.querySelector('.gutter span.target')?.id === 'L4' && document.querySelectorAll('.source-target-line').length === 1 && document.querySelectorAll('.source-target-match').length === 0`, 4000), true);
        await page.evaluate(`location.hash = '#L4C5-2'`);
        t.eq('SRC-02 reversed invalid range #L4C5-2 also falls back to a plain L4 target', await page.waitFor(`location.hash === '#L4C5-2' && document.querySelector('.gutter span.target')?.id === 'L4' && document.querySelectorAll('.source-target-line').length === 1`, 4000), true);

        // Out-of-range and non-numeric hashes clear the target without any click.
        await page.evaluate(`location.hash = '#L99999'`);
        t.eq('SRC-02 out-of-range hashes clear the target and overlay', await page.waitFor(`location.hash === '#L99999' && document.querySelectorAll('.gutter span.target, .gutter span.target-start, .source-target-line').length === 0`, 3000), true);
        await page.evaluate(`location.hash = '#Lfoo'`);
        t.eq('SRC-02 non-numeric hashes clear the target and overlay', await page.waitFor(`location.hash === '#Lfoo' && document.querySelectorAll('.gutter span.target, .gutter span.target-start, .source-target-line').length === 0`, 3000), true);
      });

      // ---------- browser: tall and soft-wrapped line numbers are not clickable ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/tall.txt#L1`);
        await page.mustWaitFor(`document.querySelector('.gutter span.target-start')?.id === 'L1' && document.querySelectorAll('.source-target-line, .source-target-match').length === 0`, 7000, 'tall target-start');
        await page.waitFor(`document.querySelectorAll('.source-text-line').length >= 3`, 5000);
        await page.waitFor(`(() => { const a = document.getElementById('L1').getBoundingClientRect(); const c = document.querySelector('.content-card').getBoundingClientRect(); return a.top >= c.top && a.top <= c.top + 140; })()`, 4000);
        const tallBefore = await lineState(page);
        await realClick(page, '#L1');
        await sleep(150);
        const tallAfter = await lineState(page);
        t.eq('SRC-02 clicking a tall target-start line number leaves the target untouched', {
          hash: tallAfter.hash,
          path: tallAfter.path,
          scroll: tallAfter.scrollTop === tallBefore.scrollTop,
          starts: tallAfter.starts,
          targets: tallAfter.targets,
          overlays: tallAfter.overlays,
          history: tallAfter.historyLength === tallBefore.historyLength,
          focusedLine: tallAfter.focusedLine,
        }, { hash: '#L1', path: '/tall.txt', scroll: true, starts: 1, targets: 0, overlays: 0, history: true, focusedLine: '' });

        await page.goto(`${server.url}/soft.rs#L3`);
        await page.mustWaitFor(`document.querySelector('.gutter span.target')?.id === 'L3' && document.querySelectorAll('.source-target-line').length === 1`, 6000, 'soft target ready');
        await page.waitFor(`document.querySelectorAll('.source-text-line').length >= 6`, 5000);
        await page.waitFor(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const a = document.getElementById('L3').getBoundingClientRect(); return a.top >= card.top && a.bottom <= card.bottom; })()`, 4000);
        const softBefore = await lineState(page);
        await realClick(page, '.gutter span.target#L3');
        await sleep(150);
        const softAfter = await lineState(page);
        t.eq('SRC-02 clicking a soft-wrapped line number leaves hash, target, overlay and scroll untouched', {
          hash: softAfter.hash,
          path: softAfter.path,
          scroll: softAfter.scrollTop === softBefore.scrollTop,
          targets: softAfter.targets,
          overlays: softAfter.overlays,
          history: softAfter.historyLength === softBefore.historyLength,
          lines: await page.evaluate(`document.querySelectorAll('.source-text-line').length`),
          numbers: await page.evaluate(`document.querySelectorAll('.source .gutter span').length`),
          focusedLine: softAfter.focusedLine,
        }, { hash: '#L3', path: '/soft.rs', scroll: true, targets: 1, overlays: 1, history: true, lines: 6, numbers: 6, focusedLine: '' });
      });

      // ---------- browser: Markdown/HTML ?raw=1 and archive line numbers are not clickable ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        for (const [label, path, line, expectedPath] of [
          ['Markdown ?raw=1', '/emphasis.md?raw=1#L2', 2, '/emphasis.md?raw=1'],
          ['HTML ?raw=1', '/page.html?raw=1#L2', 2, '/page.html?raw=1'],
          ['archive text', '/bundle.zip/inside.txt#L3', 3, '/bundle.zip/inside.txt'],
        ]) {
          await page.goto(`${server.url}${path}`);
          await page.mustWaitFor(`document.querySelector('.gutter span.target')?.id === 'L${line}' && document.querySelectorAll('.source-target-line').length === 1`, 6000, `${label} target ready`);
          await page.waitFor(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const a = document.getElementById('L${line}').getBoundingClientRect(); return a.top >= card.top && a.bottom <= card.bottom; })()`, 4000);
          const before = await lineState(page);
          await realClick(page, `#L${line}`);
          await sleep(150);
          const after = await lineState(page);
          t.eq(`SRC-02 ${label} line number click is a no-op and keeps query/path, hash, target and scroll`, {
            hash: after.hash,
            path: after.path,
            scroll: after.scrollTop === before.scrollTop,
            history: after.historyLength === before.historyLength,
            targets: after.targets,
            overlays: after.overlays,
            links: after.gutterLinks,
            focusable: after.focusableNumbers,
            focusedLine: after.focusedLine,
            pathMatches: after.path === expectedPath,
          }, {
            hash: `#L${line}`,
            path: expectedPath,
            scroll: true,
            history: true,
            targets: 1,
            overlays: 1,
            links: 0,
            focusable: 0,
            focusedLine: '',
            pathMatches: true,
          });
        }
      });

    },
  );

  // Multi-root source pages keep hash targeting with non-clickable line numbers.
  const multiAlpha = join(ctx.fixtureTempDir, 'multi-alpha');
  const multiBeta = join(ctx.fixtureTempDir, 'multi-beta');
  await mkdir(multiAlpha, { recursive: true });
  await mkdir(multiBeta, { recursive: true });
  await writeFile(join(multiAlpha, 'note.txt'), numberedLines(12, (index) => `alpha note ${index}`));
  await writeFile(join(multiBeta, 'note.txt'), numberedLines(12, (index) => `beta note ${index}`));
  await withServer(
    {
      roots: [{ name: 'alpha', path: multiAlpha }, { name: 'beta', path: multiBeta }],
      noSettings: true,
      env: { PATH: '' },
    },
    async (server) => {
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/alpha/note.txt#L4`);
        t.eq('SRC-02 multi-root source target L4 activates under the root prefix', await page.waitFor(`document.querySelector('.gutter span.target')?.id === 'L4' && document.querySelectorAll('.source-target-line').length === 1`, 5000), true);
        await page.waitFor(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const a = document.getElementById('L4').getBoundingClientRect(); return a.top >= card.top && a.bottom <= card.bottom; })()`, 4000);
        const before = await lineState(page);
        await realClick(page, '#L4');
        await sleep(150);
        const after = await lineState(page);
        t.eq('SRC-02 multi-root line number click is a no-op with path, hash, target and scroll kept', {
          hash: after.hash,
          path: after.path,
          history: after.historyLength === before.historyLength,
          scroll: after.scrollTop === before.scrollTop,
          targets: after.targets,
          overlays: after.overlays,
          focusedLine: after.focusedLine,
          links: after.gutterLinks,
        }, { hash: '#L4', path: '/alpha/note.txt', history: true, scroll: true, targets: 1, overlays: 1, focusedLine: '', links: 0 });
      });
    },
  );
}
