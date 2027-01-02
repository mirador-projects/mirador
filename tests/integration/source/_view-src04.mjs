// SRC-04: find, copy, download, minimap/scrollbar and line targeting.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, sleep, withServer } from '../../support/harness.mjs';
import {
  actionsOf,
  addInitScript,
  boxOf,
  dragFromTo,
  installClipboard,
  mouseDown,
  mouseUp,
  moveMouse,
  near,
  numberedLines,
  pressEnter,
  pressEscape,
  realClick,
  waitIsland,
  waitUntil,
  wheel,
  writeGenerated,
} from './_view-helpers.mjs';

const CANVAS_COUNTER = `(() => {
  window.__canvasCreated = 0;
  const original = Document.prototype.createElement;
  Document.prototype.createElement = function(name, ...rest) {
    if (String(name).toLowerCase() === 'canvas') window.__canvasCreated += 1;
    return original.call(this, name, ...rest);
  };
})();`;

const DELAYED_WORKER = `(() => {
  const RealWorker = window.Worker;
  window.__workerCreated = 0;
  window.Worker = class {
    constructor(url, options) {
      window.__workerCreated += 1;
      this.inner = new RealWorker(url, options);
      this.inner.onmessage = (event) => { setTimeout(() => { if (this.onmessage) this.onmessage(event); }, 800); };
      this.inner.onerror = (event) => { if (this.onerror) this.onerror(event); };
    }
    postMessage(message) { this.inner.postMessage(message); }
    terminate() { this.inner.terminate(); }
  };
})();`;

const NO_CANVAS = `(() => {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, ...rest) {
    if (type === '2d') return null;
    return original.call(this, type, ...rest);
  };
})();`;

async function openFind(page, query) {
  await realClick(page, '#find-open');
  await page.waitFor(`document.getElementById('find-panel')?.hidden === false`, 2500);
  await page.evaluate(`(() => { const input = document.getElementById('find-input'); input.value = ${JSON.stringify(query)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
}

function markState(page) {
  return page.evaluate(`(() => {
    const marks = Array.from(document.querySelectorAll('mark.find-hit'));
    return {
      count: document.getElementById('find-count')?.textContent || '',
      marks: marks.length,
      active: marks.findIndex((mark) => mark.classList.contains('is-active')),
      texts: marks.map((mark) => mark.textContent),
      panelHidden: document.getElementById('find-panel')?.hidden ?? null,
    };
  })()`);
}

export async function runSrc04(t, ctx) {
  const root = ctx.fixtureRoot;
  const highlightLines = Array.from({ length: 520 }, (_, index) => `const token_${index} = "${'w'.repeat(560)}";`);
  await writeGenerated(root, {
    'long.rs': numberedLines(700, (index) => `const value_${index} = ${index}; // line ${index}`),
    'minimap.txt': numberedLines(2500, (index) => `line ${index} text`),
    'minimap-big.txt': numberedLines(9 * 1024 + 100, (index) => `line ${index} text`),
    'many.rs': numberedLines(2100, (index) => `let needle_${index} = ${index};`),
    'tall.txt': `${'x'.repeat(30000)}\nsecond line\nthird line\n`,
    'chunk.txt': numberedLines(1200, (index) => `chunk line ${String(index).padStart(4, '0')} ${'c'.repeat(280)}`),
    'highlight-big.rs': `${highlightLines.join('\n')}\n`,
    'find-doc.md': '# 文档页查找\n\nfind me in doc\n\nfind me second\n',
    'find-big.md': `# 大匹配查找\n\n${Array.from({ length: 3000 }, () => 'needle').join(' ')}\n`,
  });

  await withServer(
    { root, noSettings: true, env: { PATH: '' } },
    async (server) => {
      const pageHtml = await readFile(join(root, 'page.html'));
      const utf8Text = await readFile(join(root, 'utf8.txt'), 'utf8');

      // ---------- HTTP contract for copy/download markup ----------
      const utf8Page = await fetchText(`${server.url}/utf8.txt`);
      t.eq('SRC-04 normal source actions and copy charset', [actionsOf(utf8Page.text), utf8Page.text.includes('id="copy-file" data-tip="复制" data-charset="UTF-8"'), utf8Page.text.includes('data-tip="下载"')], [['搜索', '复制'], true, false]);
      const utf8Download = await fetch(`${server.url}/utf8.txt?download=1`);
      t.eq('SRC-04 normal source ?download=1 still works without a button', [
        (await utf8Download.text()) === utf8Text,
        (utf8Download.headers.get('content-disposition') || '').includes('attachment'),
      ], [true, true]);
      const gbkPage = await fetchText(`${server.url}/gbk.txt`);
      t.eq('SRC-04 GBK copy charset and label', [gbkPage.text.includes('data-charset="GBK"'), gbkPage.text.includes('检测编码：GBK')], [true, true]);
      const gbkDownload = await fetch(`${server.url}/gbk.txt?download=1`);
      t.eq('SRC-04 GBK download charset', gbkDownload.headers.get('content-type'), 'text/plain; charset=gbk');
      const utf16Page = await fetchText(`${server.url}/utf16le.txt`);
      t.eq('SRC-04 UTF-16LE copy charset and label', [utf16Page.text.includes('data-charset="UTF-16LE"'), utf16Page.text.includes('UTF-16LE BOM')], [true, true]);
      const htmlSource = await fetchText(`${server.url}/page.html?raw=1`);
      t.eq('SRC-04 HTML source copy charset', htmlSource.text.includes('data-charset="UTF-8"'), true);
      const htmlDownload = await fetch(`${server.url}/page.html?download=1`);
      t.eq('SRC-04 HTML download header has no charset', htmlDownload.headers.get('content-type'), 'text/html');

      // ---------- find: folding, offsets, cycling, debounce, ignored nodes, cap ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/find.txt`);
        await waitIsland(page, 'filetools');
        await openFind(page, 'find me');
        t.eq('SRC-04 find highlights all matches', await page.waitFor(`document.getElementById('find-count')?.textContent === '1/3'`, 3000), true);
        let state = await markState(page);
        t.eq('SRC-04 first match active', [state.marks, state.active, state.texts], [3, 0, ['find me', 'find me', 'find me']]);

        await pressEnter(page);
        t.eq('SRC-04 Enter moves to next match', await page.waitFor(`document.getElementById('find-count')?.textContent === '2/3'`, 2000), true);
        await pressEnter(page, true);
        t.eq('SRC-04 Shift+Enter moves to previous match', await page.waitFor(`document.getElementById('find-count')?.textContent === '1/3'`, 2000), true);
        await realClick(page, '.find-prev');
        t.eq('SRC-04 previous button wraps from first to last', await page.waitFor(`document.getElementById('find-count')?.textContent === '3/3'`, 2000), true);
        state = await markState(page);
        t.eq('SRC-04 wrapped active mark is the last match', state.active, 2);
        await realClick(page, '.find-next');
        t.eq('SRC-04 next button wraps from last to first', await page.waitFor(`document.getElementById('find-count')?.textContent === '1/3'`, 2000), true);

        await page.evaluate(`(() => { const input = document.getElementById('find-input'); input.value = '6'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        t.eq('SRC-04 find ignores gutter line numbers', await page.waitFor(`document.getElementById('find-count')?.textContent === '0/0'`, 3000), true);
        t.eq('SRC-04 gutter-only query creates no marks', (await markState(page)).marks, 0);

        // Input debounce: measure how long the count takes to change after input.
        const debounce = await page.evaluate(`new Promise((resolve) => {
          const input = document.getElementById('find-input');
          const count = document.getElementById('find-count');
          const old = count.textContent;
          const start = performance.now();
          const observer = new MutationObserver(() => {
            if (count.textContent === old) return;
            observer.disconnect();
            resolve({ elapsed: performance.now() - start, count: count.textContent });
          });
          observer.observe(count, { childList: true, characterData: true, subtree: true });
          input.value = 'hello';
          input.dispatchEvent(new Event('input', { bubbles: true }));
        })`);
        t.eq('SRC-04 find debounces input and then matches case-insensitively', [debounce.count, debounce.elapsed >= 90 && debounce.elapsed <= 1500], ['1/3', true]);
        state = await markState(page);
        t.eq('SRC-04 case-insensitive hello matches all three spellings', state.texts, ['Hello', 'hello', 'HELLO']);

        await realClick(page, '.find-close');
        t.eq('SRC-04 close button clears marks and count', await page.waitFor(`document.getElementById('find-panel')?.hidden === true && document.querySelectorAll('mark.find-hit').length === 0 && document.getElementById('find-count')?.textContent === '0/0'`, 2500), true);

        await openFind(page, 'CAFÉ');
        t.eq('SRC-04 accented case folding matches all three spellings', await page.waitFor(`document.getElementById('find-count')?.textContent === '1/3' && document.querySelector('mark.find-hit')?.textContent === 'Café'`, 3000), true);
        state = await markState(page);
        t.eq('SRC-04 accented marks preserve original text', state.texts, ['Café', 'CAFÉ', 'café']);
        await page.evaluate(`(() => { const input = document.getElementById('find-input'); input.value = 'i\\u0307stanbul'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        t.eq('SRC-04 expanding lowercase (İ) keeps source offsets', await page.waitFor(`document.getElementById('find-count')?.textContent === '1/1'`, 3000), true);
        state = await markState(page);
        t.eq('SRC-04 İ match preserves original text', state.texts, ['İstanbul']);

        await page.evaluate(`(() => { const input = document.getElementById('find-input'); input.value = '  find me  '; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        t.eq('SRC-04 find trims surrounding whitespace from the query', await page.waitFor(`document.getElementById('find-count')?.textContent === '1/3'`, 3000), true);
        t.eq('SRC-04 trimmed query marks all three matches', (await markState(page)).texts, ['find me', 'find me', 'find me']);

        await page.evaluate(`document.getElementById('find-input').focus()`);
        await pressEscape(page);
        t.eq('SRC-04 Esc closes find and clears marks', await page.waitFor(`document.getElementById('find-panel')?.hidden === true && document.querySelectorAll('mark.find-hit').length === 0`, 2500), true);
      });

      // Single text node matching: highlighting splits tokens across nodes, so
      // a phrase spanning two spans is not matched while a token inside a node is.
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/demo.rs`);
        await page.waitFor(`document.querySelectorAll('code.hljs span').length > 0`, 5000);
        await openFind(page, 'pub fn');
        t.eq('SRC-04 find does not match across text nodes', await page.waitFor(`document.getElementById('find-count')?.textContent === '0/0'`, 3000), true);
        await page.evaluate(`(() => { const input = document.getElementById('find-input'); input.value = 'add'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        t.eq('SRC-04 find still matches inside a highlighted node', await page.waitFor(`document.getElementById('find-count')?.textContent === '1/2'`, 3000), true);
        // The documented `mirador:highlighted` event re-runs an open query.
        await page.evaluate(`(() => { const input = document.getElementById('find-input'); input.value = 'println'; })()`);
        await page.evaluate(`document.dispatchEvent(new CustomEvent('mirador:highlighted'))`);
        t.eq('SRC-04 highlighted event re-runs find with current input', await page.waitFor(`document.getElementById('find-count')?.textContent === '1/1'`, 3000), true);
      });

      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/many.rs`);
        await waitIsland(page, 'filetools');
        // Highlighting splits the tokens into per-token text nodes; every match
        // is marked now that the 2000 cap is removed.
        t.eq('SRC-04 many-match source highlights before find', await page.waitFor(`document.querySelectorAll('code.hljs span').length > 100`, 8000), true);
        await openFind(page, 'needle');
        t.eq('SRC-04 find marks all 2100 matches without a cap', await page.waitFor(`document.getElementById('find-count')?.textContent === '1/2100'`, 6000), true);
        t.eq('SRC-04 mark count matches every highlighted match', (await markState(page)).marks, 2100);
        await realClick(page, '.find-close');
        t.eq('SRC-04 closing clears the 2100 marks', await page.waitFor(`document.querySelectorAll('mark.find-hit').length === 0`, 3000), true);
      });

      // A single unhighlighted text node used to be the worst case for find:
      // 2000 marks took tens of seconds and cleanup even longer. The cap is
      // gone, so a large single node must still finish promptly in one batch.
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/find-big.md`);
        await waitIsland(page, 'filetools');
        const started = Date.now();
        await openFind(page, 'needle');
        t.eq('SRC-04 unhighlighted single node finds all 3000 matches', await page.waitFor(`document.getElementById('find-count')?.textContent === '1/3000'`, 5000), true);
        const state = await markState(page);
        t.eq('SRC-04 unhighlighted single node marks the full match set', [state.marks, state.active, state.count], [3000, 0, '1/3000']);
        t.eq('SRC-04 large single-node find stays responsive', Date.now() - started < 5000, true, `elapsed=${Date.now() - started}ms`);
        await realClick(page, '.find-close');
        t.eq('SRC-04 closing clears all 3000 single-node marks', await page.waitFor(`document.querySelectorAll('mark.find-hit').length === 0`, 3000), true);
      });

      // Document pages search the rendered prose (.markdown-body), not a
      // missing source wrapper.
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/find-doc.md`);
        await waitIsland(page, 'filetools');
        await openFind(page, 'find me');
        t.eq('SRC-04 document find matches rendered prose', await page.waitFor(`document.getElementById('find-count')?.textContent === '1/2'`, 3000), true);
        const state = await markState(page);
        t.eq('SRC-04 document find renders both marks in prose', [state.marks, state.active, state.texts], [2, 0, ['find me', 'find me']]);
        t.eq('SRC-04 document find marks only inside .markdown-body', await page.evaluate(`Array.from(document.querySelectorAll('mark.find-hit')).every((mark) => mark.closest('.markdown-body') !== null)`), true);
      });

      // ---------- copy: busy/copied/idle, charset decoding and failure toast ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/gbk.txt`);
        await installClipboard(page);
        await page.evaluate(`(() => {
          const realFetch = window.fetch.bind(window);
          window.fetch = async (url, options) => {
            const response = await realFetch(url, options);
            if (String(url).includes('?download=1')) await new Promise((resolve) => setTimeout(resolve, 600));
            return response;
          };
          const button = document.getElementById('copy-file');
          window.__copyTimes = {};
          const observer = new MutationObserver(() => {
            const state = button.dataset.copyState;
            if (state && !window.__copyTimes[state]) window.__copyTimes[state] = performance.now();
          });
          observer.observe(button, { attributes: true, attributeFilter: ['data-copy-state'] });
        })()`);
        await realClick(page, '#copy-file');
        t.eq('SRC-04 copy enters busy state while reading', await page.waitFor(`(() => { const b = document.getElementById('copy-file'); return b?.dataset.copyState === 'busy' && b.querySelector('span:not(.icon)')?.textContent === '读取中…' && b.getAttribute('aria-busy') === 'true'; })()`, 2500), true);
        t.eq('SRC-04 copy is still busy before the repeat click', await page.evaluate(`document.getElementById('copy-file')?.dataset.copyState`), 'busy');
        await realClick(page, '#copy-file');
        t.eq('SRC-04 repeat click while busy keeps the busy state', await page.evaluate(`document.getElementById('copy-file')?.dataset.copyState`), 'busy');
        t.eq('SRC-04 GBK copy decodes to text and enters copied state', await page.waitFor(`(() => { const b = document.getElementById('copy-file'); return b?.dataset.copyState === 'copied' && b.querySelector('.icon')?.dataset.icon === 'check' && b.querySelector('span:not(.icon)')?.textContent === '已复制' && b.getAttribute('aria-label') === '已复制' && b.dataset.tip === '已复制'; })()`, 4000), true);
        t.eq('SRC-04 GBK copy text is decoded', await page.evaluate(`window.__copied`), '编码测试 GBK 文本\n');
        t.eq('SRC-04 repeat click while busy writes the clipboard only once', await page.evaluate(`window.__clipboardCalls`), 1);
        t.eq('SRC-04 copy returns to idle after ~3s', await page.waitFor(`document.getElementById('copy-file')?.dataset.copyState === 'idle'`, 5000), true);
        const copyStates = await page.evaluate(`({ times: window.__copyTimes, icon: document.querySelector('#copy-file .icon')?.dataset.icon, label: document.querySelector('#copy-file span:not(.icon)')?.textContent, aria: document.getElementById('copy-file')?.getAttribute('aria-label'), tip: document.getElementById('copy-file')?.dataset.tip })`);
        t.eq('SRC-04 idle state restores icon/label/aria/tip', [copyStates.icon, copyStates.label, copyStates.aria, copyStates.tip], ['content_copy', '复制', '复制全文', '复制']);
        t.eq('SRC-04 copied state lasts about 3s', copyStates.times.idle - copyStates.times.copied >= 2800 && copyStates.times.idle - copyStates.times.copied <= 4500, true);
      });

      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/utf16le.txt`);
        await installClipboard(page);
        await realClick(page, '#copy-file');
        t.eq('SRC-04 UTF-16LE copy decodes via detected charset', await page.waitFor(`document.getElementById('copy-file')?.dataset.copyState === 'copied'`, 3000), true);
        t.eq('SRC-04 UTF-16LE copy text', await page.evaluate(`window.__copied`), 'UTF-16LE 文本\n');
      });

      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/utf8.txt`);
        await installClipboard(page);
        await realClick(page, '#copy-file');
        t.eq('SRC-04 UTF-8 copy text', await page.waitFor(`document.getElementById('copy-file')?.dataset.copyState === 'copied'`, 3000), true);
        t.eq('SRC-04 UTF-8 clipboard content', await page.evaluate(`window.__copied`), utf8Text);
      });

      // HTML download header has no charset: use button data-charset, and fall
      // back to UTF-8 when neither header nor button declares a charset.
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/page.html?raw=1`);
        await installClipboard(page);
        await page.evaluate(`document.getElementById('copy-file').removeAttribute('data-charset')`);
        await realClick(page, '#copy-file');
        t.eq('SRC-04 copy without header or button charset falls back to UTF-8', await page.waitFor(`document.getElementById('copy-file')?.dataset.copyState === 'copied'`, 3000), true);
        t.eq('SRC-04 default UTF-8 copy text', await page.evaluate(`window.__copied`), pageHtml.toString('utf8'));
      });
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/page.html?raw=1`);
        await installClipboard(page);
        await realClick(page, '#copy-file');
        t.eq('SRC-04 HTML header without charset falls back to button data-charset', await page.waitFor(`document.getElementById('copy-file')?.dataset.copyState === 'copied'`, 3000), true);
        t.eq('SRC-04 button-charset fallback copy text', await page.evaluate(`window.__copied`), pageHtml.toString('utf8'));
      });

      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/utf8.txt`);
        await installClipboard(page, { fail: true });
        await page.evaluate(`document.execCommand = () => false`);
        await realClick(page, '#copy-file');
        t.eq('SRC-04 failed copy shows failed state and toast', await page.waitFor(`(() => { const b = document.getElementById('copy-file'); const toast = document.getElementById('mirador-toast'); return b?.dataset.copyState === 'failed' && b.querySelector('.icon')?.dataset.icon === 'close' && b.querySelector('span:not(.icon)')?.textContent === '复制失败' && toast?.textContent === '复制失败：请允许剪贴板权限，或使用下载'; })()`, 3000), true);
        t.eq('SRC-04 failed state returns to idle after ~3s', await page.waitFor(`document.getElementById('copy-file')?.dataset.copyState === 'idle'`, 5000), true);
        t.eq('SRC-04 failure restores button label and removes toast', await page.evaluate(`({ icon: document.querySelector('#copy-file .icon')?.dataset.icon, label: document.querySelector('#copy-file span:not(.icon)')?.textContent, toast: document.getElementById('mirador-toast') === null })`), { icon: 'content_copy', label: '复制', toast: true });
      });

      // ---------- minimap: geometry, tile cache, interactions, fade, resize ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await addInitScript(page, CANVAS_COUNTER);
        await page.goto(`${server.url}/minimap.txt`);
        await waitIsland(page, 'minimap');
        await page.waitFor(`document.querySelector('.minimap')?.dataset.lines`, 5000);
        const initial = await page.evaluate(`(() => {
          const box = (selector) => { const el = document.querySelector(selector); if (!el) return null; const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height), display: getComputedStyle(el).display }; };
          const host = document.querySelector('.minimap');
          const canvas = host.querySelector('canvas');
          const ctx = canvas.getContext('2d');
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let nonzero = 0;
          for (let index = 3; index < pixels.length; index += 4) if (pixels[index]) nonzero += 1;
          const rails = Array.from(document.querySelectorAll('.card-scrollbar'));
          return {
            minimap: box('.minimap'), rail: box('.card-scrollbar'), card: box('.content-card'), totop: box('.totop'),
            sourceMargin: getComputedStyle(document.querySelector('.source-wrap')).marginRight,
            reserve: getComputedStyle(document.documentElement).getPropertyValue('--minimap-reserve').trim(),
            lines: host.dataset.lines, start: host.dataset.windowStart, fit: host.dataset.fit,
            aria: host.getAttribute('aria-hidden'), title: host.title,
            viewHidden: document.querySelector('.minimap-view').hidden,
            canvasWidth: canvas.width, canvasHeight: canvas.height,
            canvasClientWidth: Math.round(canvas.getBoundingClientRect().width),
            canvasClientHeight: Math.round(canvas.getBoundingClientRect().height),
            nonzero,
            created: window.__canvasCreated,
            visibleRails: rails.filter((rail) => getComputedStyle(rail).display !== 'none').length,
            railAria: rails[0]?.getAttribute('aria-hidden') || '',
            findRight: document.querySelector('.find-panel')?.style.right || '',
            hasScrollbarClass: document.body.classList.contains('has-card-scrollbar'),
            mounted: window.__miradorIslands?.mounted || [],
          };
        })()`);
        t.eq('SRC-04 source page mounts source/minimap/filetools islands', [initial.mounted.includes('source'), initial.mounted.includes('minimap'), initial.mounted.includes('filetools')], [true, true, true]);
        t.eq('SRC-04 minimap is aria-hidden with a title and non-blank canvas', [initial.aria, initial.title, initial.nonzero > 0, initial.lines, initial.fit, initial.start], ['true', '缩略图：点击或拖动定位', true, '2500', 'proportional', '0']);
        t.eq('SRC-04 minimap and rail stay inside the content island', [
          initial.minimap.left > initial.card.left,
          initial.minimap.right <= initial.card.right - 20,
          initial.rail.left >= initial.card.left + 8,
          initial.rail.right <= initial.card.right - 8,
          initial.totop.right + 10 <= initial.minimap.left,
          initial.sourceMargin === '156px',
          initial.reserve === '156px',
        ], [true, true, true, true, true, true, true]);
        t.eq('SRC-04 minimap owns the desktop source rail and reserves the find/totop offsets', [initial.visibleRails, initial.railAria, initial.hasScrollbarClass, initial.findRight], [1, 'true', true, '162px']);
        t.eq('SRC-04 viewport slider is hidden until scrolling', [initial.viewHidden, near(initial.canvasWidth, initial.canvasClientWidth, 1), near(initial.canvasHeight, initial.canvasClientHeight, 1)], [false, true, true]);
        t.eq('SRC-04 initial minimap tile cache creates host + first tile', initial.created, 2);

        // Tile cache: scrolling to the middle and bottom reuses tiles instead of
        // re-rendering on every scroll event; returning top hits the cache.
        await page.evaluate(`document.querySelector('.content-card').scrollTop = (document.querySelector('.content-card').scrollHeight - document.querySelector('.content-card').clientHeight) * 0.5`);
        t.eq('SRC-04 mid scroll crosses into the second minimap tile', await page.waitFor(`Number(document.querySelector('.minimap').dataset.windowStart) > 1000`, 3000), true);
        await page.waitFor(`window.__canvasCreated >= 3`, 2500);
        const mid = await page.evaluate(`({ created: window.__canvasCreated, start: document.querySelector('.minimap').dataset.windowStart })`);
        await page.evaluate(`document.querySelector('.content-card').scrollTop = 1e9`);
        t.eq('SRC-04 bottom scroll reaches the last tile', await page.waitFor(`Number(document.querySelector('.minimap').dataset.windowStart) >= 2000`, 3000), true);
        await page.waitFor(`window.__canvasCreated >= 4`, 2500);
        const bottom = await page.evaluate(`({ created: window.__canvasCreated, start: document.querySelector('.minimap').dataset.windowStart })`);
        await page.evaluate(`document.querySelector('.content-card').scrollTop = 0`);
        t.eq('SRC-04 returning to top reuses the cached first tile', await page.waitFor(`document.querySelector('.minimap').dataset.windowStart === '0'`, 3000), true);
        await waitUntil(page, `window.__canvasCreated === 4`, { timeout: 1500 });
        const top = await page.evaluate(`window.__canvasCreated`);
        t.eq('SRC-04 minimap tile cache creates one tile per visited tile', [initial.created, mid.created, bottom.created, top], [2, 3, 4, 4]);

        // Pointer click, slider drag, wheel and card-scrollbar interaction.
        const host = await boxOf(page, '.minimap');
        await moveMouse(page, Math.round(host.left + host.width / 2), Math.round(host.top + host.height * 0.8));
        await mouseDown(page, Math.round(host.left + host.width / 2), Math.round(host.top + host.height * 0.8));
        await mouseUp(page, Math.round(host.left + host.width / 2), Math.round(host.top + host.height * 0.8));
        await waitUntil(page, `document.querySelector('.content-card').scrollTop > 8000`, { timeout: 3000 });
        const clickRatio = await page.evaluate(`(() => { const card = document.querySelector('.content-card'); return card.scrollTop / Math.max(1, card.scrollHeight - card.clientHeight); })()`);
        t.eq('SRC-04 clicking the minimap jumps the card to the matching ratio', clickRatio > 0.6 && clickRatio < 0.98, true);
        await page.waitFor(`getComputedStyle(document.querySelector('.minimap-view')).opacity === '1'`, 2000);
        const view = await boxOf(page, '.minimap-view');
        const dragTo = { x: Math.round(host.left + host.width / 2), y: Math.round(host.top + host.height * 0.25) };
        await dragFromTo(page, { x: Math.round(view.left + view.width / 2), y: Math.round(view.top + view.height / 2) }, dragTo, 5);
        await waitUntil(page, `(() => { const card = document.querySelector('.content-card'); return card.scrollTop / Math.max(1, card.scrollHeight - card.clientHeight) < 0.45; })()`, { timeout: 3000 });
        const dragRatio = await page.evaluate(`(() => { const card = document.querySelector('.content-card'); return card.scrollTop / Math.max(1, card.scrollHeight - card.clientHeight); })()`);
        t.eq('SRC-04 dragging the minimap viewport slider moves the card', dragRatio < 0.45 && dragRatio < clickRatio - 0.2, true);

        await page.evaluate(`document.querySelector('.content-card').scrollTop = 0`);
        await waitUntil(page, `document.querySelector('.content-card').scrollTop === 0`, { timeout: 2000 });
        await wheel(page, Math.round(host.left + host.width / 2), Math.round(host.top + host.height / 2), 450);
        t.eq('SRC-04 wheel over the minimap scrolls and lights up the slider', await page.waitFor(`document.querySelector('.content-card').scrollTop >= 400 && document.querySelector('.minimap').classList.contains('is-scrolling') && getComputedStyle(document.querySelector('.minimap-view')).opacity === '1'`, 3000), true);

        // Card scrollbar rail click + wheel.
        await page.evaluate(`document.querySelector('.content-card').scrollTop = 0`);
        await waitUntil(page, `document.querySelector('.content-card').scrollTop === 0`, { timeout: 2000 });
        const rail = await boxOf(page, '.card-scrollbar');
        const railX = Math.round(rail.left + rail.width / 2);
        const railY = Math.round(rail.top + rail.height * 0.7);
        await moveMouse(page, railX, railY);
        await mouseDown(page, railX, railY);
        await mouseUp(page, railX, railY);
        await waitUntil(page, `document.querySelector('.content-card').scrollTop > 5000`, { timeout: 3000 });
        const railRatio = await page.evaluate(`(() => { const card = document.querySelector('.content-card'); return card.scrollTop / Math.max(1, card.scrollHeight - card.clientHeight); })()`);
        t.eq('SRC-04 clicking the card rail jumps proportionally', railRatio > 0.5 && railRatio < 0.95, true);
        await page.evaluate(`document.querySelector('.content-card').scrollTop = 0`);
        await waitUntil(page, `document.querySelector('.content-card').scrollTop === 0`, { timeout: 2000 });
        await wheel(page, railX, railY, 400);
        t.eq('SRC-04 wheel over the card rail scrolls the card', await page.waitFor(`document.querySelector('.content-card').scrollTop >= 350`, 2500), true);

        // Dragging the rail thumb moves the card proportionally.
        await page.evaluate(`document.querySelector('.content-card').scrollTop = 0`);
        await waitUntil(page, `document.querySelector('.content-card').scrollTop === 0`, { timeout: 2000 });
        const dragRail = await boxOf(page, '.card-scrollbar');
        const thumb = await boxOf(page, '.card-scrollbar-thumb');
        const thumbTarget = {
          x: Math.round(dragRail.left + dragRail.width / 2),
          y: Math.round(dragRail.top + dragRail.height * 0.7),
        };
        await dragFromTo(
          page,
          { x: Math.round(thumb.left + thumb.width / 2), y: Math.round(thumb.top + thumb.height / 2) },
          thumbTarget,
          5,
        );
        await waitUntil(page, `document.querySelector('.content-card').scrollTop > 5000`, { timeout: 3000 });
        const thumbRatio = await page.evaluate(`(() => { const card = document.querySelector('.content-card'); return card.scrollTop / Math.max(1, card.scrollHeight - card.clientHeight); })()`);
        t.eq('SRC-04 dragging the card rail thumb scrolls the card proportionally', thumbRatio > 0.5 && thumbRatio < 0.95, true);

        // ~900ms fade: wait for the rail-wheel fade first, then record a fresh
        // scrolling class lifetime on the minimap host.
        await waitUntil(page, `!document.querySelector('.minimap').classList.contains('is-scrolling') && !document.querySelector('.card-scrollbar').classList.contains('is-scrolling')`, { timeout: 3000 });
        await moveMouse(page, 0, 0);
        await page.evaluate(`(() => {
          window.__fade = {};
          const host = document.querySelector('.minimap');
          const observer = new MutationObserver(() => {
            const on = host.classList.contains('is-scrolling');
            if (on && !window.__fade.start) window.__fade.start = performance.now();
            else if (!on && window.__fade.start && !window.__fade.end) window.__fade.end = performance.now();
          });
          observer.observe(host, { attributes: true, attributeFilter: ['class'] });
        })()`);
        await page.evaluate(`document.querySelector('.content-card').scrollTop = 300`);
        t.eq('SRC-04 minimap fades out ~900ms after scrolling stops', await page.waitFor(`window.__fade.end`, 4000), true);
        await page.waitFor(`getComputedStyle(document.querySelector('.minimap-view')).opacity === '0'`, 1500);
        const fade = await page.evaluate(`({ delta: window.__fade.end - window.__fade.start, opacity: getComputedStyle(document.querySelector('.minimap-view')).opacity, hostClass: document.querySelector('.minimap').classList.contains('is-scrolling'), railClass: document.querySelector('.card-scrollbar').classList.contains('is-scrolling') })`);
        t.eq('SRC-04 fade removes scrolling class from minimap and rail', [fade.hostClass, fade.railClass, fade.opacity], [false, false, '0']);
        t.eq('SRC-04 minimap fade window is ~900ms', fade.delta >= 800 && fade.delta <= 2500, true);

        // ResizeObserver: wide re-layout, <900 hide + generic rail takeover, restore.
        const beforeResize = await boxOf(page, '.minimap');
        await page.setViewport(1100, 800);
        t.eq('SRC-04 resize keeps minimap visible but re-lays it out', await page.waitFor(`(() => { const m = document.querySelector('.minimap'); const r = m.getBoundingClientRect(); return getComputedStyle(m).display !== 'none' && Math.abs(Math.round(r.left) - ${beforeResize.left}) > 20 && Math.abs(m.querySelector('canvas').width - Math.round(m.clientWidth)) <= 1; })()`, 4000), true);
        await page.setViewport(800, 800);
        t.eq('SRC-04 below 900px the minimap hides and the generic rail takes over', await page.waitFor(`(() => {
          const minimap = document.querySelector('.minimap');
          const visible = Array.from(document.querySelectorAll('.card-scrollbar')).filter((rail) => getComputedStyle(rail).display !== 'none');
          return getComputedStyle(minimap).display === 'none' && visible.length === 1 && getComputedStyle(document.querySelector('.source-wrap')).marginRight === '0px';
        })()`, 4000), true);
        await page.setViewport(1440, 900);
        t.eq('SRC-04 returning wide restores the minimap rail and reserve', await page.waitFor(`(() => {
          const minimap = document.querySelector('.minimap');
          const visible = Array.from(document.querySelectorAll('.card-scrollbar')).filter((rail) => getComputedStyle(rail).display !== 'none');
          return getComputedStyle(minimap).display !== 'none' && visible.length === 1 && getComputedStyle(document.querySelector('.source-wrap')).marginRight === '156px' && document.documentElement.style.getPropertyValue('--minimap-reserve') === '156px';
        })()`, 4000), true);
        await page.waitFor(`document.querySelector('.minimap')?.dataset.lines === '2500'`, 3000);

        // Palette/theme redraw. The observer watches data-theme, data-theme-mode
        // and data-palette, so a direct palette attribute change redraws the
        // minimap (plain-text colors follow the palette; highlighted tokens keep
        // fixed --hl-* colors).
        const canvasData = () => page.evaluate(`document.querySelector('.minimap-canvas')?.toDataURL() || ''`);
        await page.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
        const baseData = await canvasData();
        const createdBefore = await page.evaluate(`window.__canvasCreated`);
        await page.evaluate(`document.documentElement.dataset.palette = 'fog'`);
        await page.waitFor(`document.documentElement.dataset.palette === 'fog'`, 2000);
        await page.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
        const directPaletteData = await canvasData();
        const createdAfterDirect = await page.evaluate(`window.__canvasCreated`);
        t.eq('SRC-04 direct palette-attribute change redraws the minimap', [directPaletteData !== baseData, createdAfterDirect > createdBefore], [true, true]);
        await page.evaluate(`document.documentElement.dataset.palette = 'tide'`);
        await page.waitFor(`document.documentElement.dataset.palette === 'tide'`, 2000);

        await realClick(page, '#appearance-toggle');
        await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 2000);
        await realClick(page, '[data-palette-opt="fog"]');
        await page.waitFor(`document.documentElement.dataset.palette === 'fog'`, 2000);
        t.eq('SRC-04 UI palette switch redraws plain-text minimap colors', await waitUntil(page, `document.querySelector('.minimap-canvas')?.toDataURL() !== ${JSON.stringify(baseData)}`, { timeout: 3000 }), true);
        const paletteData = await canvasData();
        await realClick(page, '[data-theme-opt="dark"]');
        await page.waitFor(`document.documentElement.dataset.theme === 'dark'`, 2000);
        t.eq('SRC-04 theme switch redraws the minimap canvas', await waitUntil(page, `document.querySelector('.minimap-canvas')?.toDataURL() !== ${JSON.stringify(paletteData)}`, { timeout: 3000 }), true);
        const darkData = await canvasData();
        await realClick(page, '[data-palette-opt="tide"]');
        await page.waitFor(`document.documentElement.dataset.palette === 'tide'`, 2000);
        t.eq('SRC-04 UI palette switch while dark also redraws plain-text minimap colors', await waitUntil(page, `document.querySelector('.minimap-canvas')?.toDataURL() !== ${JSON.stringify(darkData)}`, { timeout: 3000 }), true);
        t.eq('SRC-04 minimap line model survives theme/palette changes', await page.evaluate(`document.querySelector('.minimap').dataset.lines`), '2500');

        // More than eight 1024-line tiles: the LRU cache evicts the oldest tile;
        // revisiting the top renders tile 0 again instead of reusing it.
        const bigLines = 9 * 1024 + 100;
        await page.goto(`${server.url}/minimap-big.txt`);
        await waitIsland(page, 'minimap');
        await page.waitFor(`document.querySelector('.minimap')?.dataset.lines`, 6000);
        await page.waitFor(`window.__canvasCreated >= 2`, 4000);
        const bigStart = await page.evaluate(`window.__canvasCreated`);
        for (let tile = 1; tile <= 8; tile += 1) {
          await page.evaluate(`(() => { const card = document.querySelector('.content-card'); const max = card.scrollHeight - card.clientHeight; card.scrollTop = max * ${((tile * 1024 + 512) / (9 * 1024 + 100))}; })()`);
          await page.waitFor(`window.__canvasCreated >= ${2 + tile}`, 4000);
        }
        const visited = await page.evaluate(`window.__canvasCreated`);
        await page.evaluate(`document.querySelector('.content-card').scrollTop = 0`);
        const backTop = await page.waitFor(`document.querySelector('.minimap').dataset.windowStart === '0'`, 3000);
        await page.waitFor(`window.__canvasCreated > ${visited}`, 3000);
        const afterRevisit = await page.evaluate(`window.__canvasCreated`);
        t.eq('SRC-04 minimap evicts the oldest tile after eight cached tiles and rebuilds it on revisit',
          [bigStart, visited, backTop, afterRevisit],
          [2, 10, true, 11], JSON.stringify({ bigLines, bigStart, visited, afterRevisit }));
      });

      // ---------- minimap: missing 2d context removes the host; no rail ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await addInitScript(page, NO_CANVAS);
        await page.goto(`${server.url}/minimap.txt`);
        await waitIsland(page, 'minimap');
        const state = await page.evaluate(`({
          minimap: document.querySelector('.minimap') !== null,
          visibleRails: Array.from(document.querySelectorAll('.card-scrollbar')).filter((rail) => getComputedStyle(rail).display !== 'none').length,
          hasScrollbarClass: document.body.classList.contains('has-card-scrollbar'),
          mounted: window.__miradorIslands?.mounted || [],
          errors: window.__miradorIslands?.errors || [],
          text: document.querySelector('.source-wrap .code code')?.textContent.includes('line 1 text') || false,
        })`);
        t.eq('SRC-04 missing canvas context removes the minimap host without errors', [state.minimap, state.visibleRails, state.hasScrollbarClass, state.errors.length], [false, 0, false, 0]);
        t.eq('SRC-04 missing canvas context still reads the source', [state.text, state.mounted.includes('minimap')], [true, true]);
      });

      // ---------- minimap: highlight DOM rewrite re-colors cached chunks ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await addInitScript(page, DELAYED_WORKER);
        await page.goto(`${server.url}/highlight-big.rs`);
        await waitIsland(page, 'minimap');
        await page.waitFor(`document.querySelector('.minimap')?.dataset.lines`, 5000);
        const before = await page.evaluate(`({ data: document.querySelector('.minimap-canvas').toDataURL(), created: window.__canvasCreated || 0, lines: document.querySelector('.minimap').dataset.lines })`);
        t.eq('SRC-04 minimap first tile exists before the delayed highlight', before.data.length > 1000, true);
        t.eq('SRC-04 delayed Worker highlight completes', await page.waitFor(`document.querySelector('.source-chunk .code code')?.classList.contains('hljs')`, 12000), true);
        t.eq('SRC-04 minimap redraws after highlighted DOM changes', await waitUntil(page, `document.querySelector('.minimap-canvas').toDataURL() !== ${JSON.stringify(before.data)}`, { timeout: 5000 }), true);
        const after = await page.evaluate(`({ lines: document.querySelector('.minimap').dataset.lines, workerCreated: window.__workerCreated, spans: document.querySelectorAll('.source-chunk .code code span').length })`);
        t.eq('SRC-04 highlight redraw keeps the minimap line model', [after.lines, after.workerCreated >= 1, after.spans > 0], [before.lines, true, true]);
      });

      // ---------- line targeting: small, tall, chunked and formatted views ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/long.rs#L350`);
        t.eq('SRC-04 ordinary target activates', await page.waitFor(`document.querySelector('.gutter span.target')?.id === 'L350' && document.querySelector('.source-target-line') !== null`, 5000), true);
        await page.evaluate(`location.hash = '#L500'`);
        t.eq('SRC-04 hashchange moves the target', await page.waitFor(`document.querySelector('.gutter span.target')?.id === 'L500' && document.querySelectorAll('.source-target-line').length === 1`, 4000), true);
        await page.evaluate(`location.hash = '#L99999'`);
        t.eq('SRC-04 out-of-range hash clears target/overlay', await page.waitFor(`document.querySelector('.gutter span.target') === null && document.querySelectorAll('.source-target-line').length === 0`, 3000), true);
        await page.evaluate(`location.hash = '#L1'`);
        await page.waitFor(`document.querySelector('.gutter span.target')?.id === 'L1'`, 3000);
        await page.evaluate(`location.hash = '#Lfoo'`);
        t.eq('SRC-04 non-numeric hash clears target/overlay', await page.waitFor(`document.querySelector('.gutter span.target') === null && document.querySelectorAll('.source-target-line').length === 0`, 3000), true);

        // Return to the ordinary target and verify centering/overlay.
        await page.evaluate(`location.hash = '#L350'`);
        t.eq('SRC-04 ordinary target re-activates after hash tests', await page.waitFor(`document.querySelector('.gutter span.target')?.id === 'L350' && document.querySelector('.source-target-line') !== null`, 4000), true);
        // Target centering can settle a frame after target activation; wait for
        // the observable centered/aligned state, then assert it (no fixed sleep).
        t.eq('SRC-04 ordinary target reaches a centered observable state', await page.waitFor(`(() => {
          const card = document.querySelector('.content-card');
          const anchor = document.getElementById('L350');
          const overlay = document.querySelector('.source-target-line');
          if (!card || !anchor || !overlay) return false;
          const c = card.getBoundingClientRect();
          const a = anchor.getBoundingClientRect();
          const o = overlay.getBoundingClientRect();
          return Math.abs((a.top + a.height / 2) - (c.top + c.height / 2)) <= 90
            && Math.abs(o.top - a.top) <= 1 && Math.abs(o.height - a.height) <= 1
            && card.scrollTop > 0;
        })()`, 4000), true);
        const center = await page.evaluate(`(() => {
          const card = document.querySelector('.content-card').getBoundingClientRect();
          const anchor = document.getElementById('L350').getBoundingClientRect();
          const overlay = document.querySelector('.source-target-line').getBoundingClientRect();
          return { offset: Math.abs((anchor.top + anchor.height / 2) - (card.top + card.height / 2)), overlay: Math.abs(overlay.top - anchor.top) <= 1 && Math.abs(overlay.height - anchor.height) <= 1, scrollTop: document.querySelector('.content-card').scrollTop };
        })()`);
        t.eq('SRC-04 ordinary target is centered with an aligned overlay', [center.offset <= 90, center.overlay, center.scrollTop > 0], [true, true, true]);

        // Find navigation must scroll the active match into the card viewport
        // (centered by `scrollIntoView({block:'center'})`), not only toggle the
        // `is-active` class.
        await waitIsland(page, 'filetools');
        await openFind(page, 'value_690');
        t.eq('SRC-04 long-file find activates a far match', await page.waitFor(`document.getElementById('find-count')?.textContent === '1/1'`, 3000), true);
        const findCentered = await page.evaluate(`(() => {
          const card = document.querySelector('.content-card');
          const mark = document.querySelector('mark.find-hit.is-active');
          if (!card || !mark) return null;
          const c = card.getBoundingClientRect();
          const m = mark.getBoundingClientRect();
          return {
            visible: m.top >= c.top - 1 && m.bottom <= c.bottom + 1,
            offset: Math.abs((m.top + m.bottom) / 2 - (c.top + c.bottom) / 2),
            cardHeight: c.height,
            scrollTop: card.scrollTop,
          };
        })()`);
        t.eq('SRC-04 active find match scrolls into view and is centered in the card', [
          findCentered.visible,
          findCentered.offset <= findCentered.cardHeight * 0.35,
          findCentered.scrollTop > 100,
        ], [true, true, true]);
        await realClick(page, '.find-close');
      });

      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/tall.txt#L1`);
        t.eq('SRC-04 tall wrapped target falls back to the line-number mark', await page.waitFor(`document.querySelector('.gutter span.target-start')?.id === 'L1' && document.querySelectorAll('.source-target-line').length === 0`, 7000), true);
        await page.waitFor(`document.querySelectorAll('.source-text-line').length >= 3`, 5000);
        await page.waitFor(`(() => { const a = document.getElementById('L1').getBoundingClientRect(); const c = document.querySelector('.content-card').getBoundingClientRect(); return a.top >= c.top && a.top <= c.top + 140; })()`, 4000);
        const tall = await page.evaluate(`(() => { const card = document.querySelector('.content-card').getBoundingClientRect(); const a = document.getElementById('L1').getBoundingClientRect(); const line = document.querySelector('.source-text-line').getBoundingClientRect(); const mark = document.querySelector('.gutter span.target-start'); return { anchorHeight: Math.round(a.height), lineHeight: Math.round(line.height), cardHeight: card.height, overlay: document.querySelectorAll('.source-target-line').length, target: document.querySelectorAll('.gutter span.target').length, markBg: mark ? getComputedStyle(mark).backgroundSize : '', offset: a.top - card.top, scrollTop: document.querySelector('.content-card').scrollTop }; })()`);
        t.eq('SRC-04 a tall target skips the full overlay and marks only the gutter row', [tall.anchorHeight > tall.cardHeight * 2, tall.anchorHeight === tall.lineHeight, tall.overlay, tall.target, tall.markBg, tall.offset >= 40 && tall.offset <= 140, tall.scrollTop === 0], [true, true, 0, 0, '100% 21px', true, true]);
      });

      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/chunk.txt#L750`);
        t.eq('SRC-04 chunked target lazy-generates its gutter', await page.waitFor(`document.getElementById('L750')?.classList.contains('target') && document.querySelector('.source-target-line') !== null`, 6000), true);
        const chunk = await page.evaluate(`(() => {
          const anchor = document.getElementById('L750');
          const section = anchor.closest('.source-chunk');
          const box = anchor.getBoundingClientRect();
          const overlay = section.querySelector('.source-target-line').getBoundingClientRect();
          const card = document.querySelector('.content-card').getBoundingClientRect();
          return {
            start: section.dataset.start,
            anchors: Array.from(document.querySelectorAll('.source-chunk')).map((item) => item.querySelectorAll('.gutter span').length),
            overlay: Math.abs(overlay.top - box.top) <= 1 && Math.abs(overlay.height - box.height) <= 1,
            visible: box.top >= card.top && box.bottom <= card.bottom,
            scrollTop: document.querySelector('.content-card').scrollTop,
          };
        })()`);
        t.eq('SRC-04 chunked target scrolls into its chunk with overlay', [chunk.start, chunk.overlay, chunk.visible, chunk.scrollTop > 0], ['501', true, true, true]);
        t.eq('SRC-04 chunked target only generates nearby gutters', chunk.anchors, [500, 500, 0]);
        // Clicking the current chunked line number is a no-op: hash, target,
        // overlay, scroll and history stay unchanged.
        const chunkBefore = await page.evaluate(`(() => { const card = document.querySelector('.content-card'); return { hash: location.hash, scrollTop: Math.round(card.scrollTop), historyLength: history.length }; })()`);
        await realClick(page, '.gutter span.target#L750');
        await sleep(150);
        const chunkAfter = await page.evaluate(`(() => { const card = document.querySelector('.content-card'); return { hash: location.hash, scrollTop: Math.round(card.scrollTop), historyLength: history.length, focusedLine: document.activeElement?.id || '', path: location.pathname, targets: document.querySelectorAll('.gutter span.target').length, overlays: document.querySelectorAll('.source-target-line').length, links: document.querySelectorAll('.gutter a').length }; })()`);
        t.eq('SRC-04 chunked line number click is a no-op keeping hash, target, overlay, scroll and history', {
          hash: chunkAfter.hash,
          scroll: chunkAfter.scrollTop === chunkBefore.scrollTop,
          history: chunkAfter.historyLength === chunkBefore.historyLength,
          focusedLine: chunkAfter.focusedLine,
          path: chunkAfter.path,
          targets: chunkAfter.targets,
          overlays: chunkAfter.overlays,
          links: chunkAfter.links,
        }, { hash: '#L750', scroll: true, history: true, focusedLine: '', path: '/chunk.txt', targets: 1, overlays: 1, links: 0 });
      });

      // Formatting swaps the active view: minimap lines, target overlay and find
      // marks all rebind; toggling back restores the original anchors.
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/format.json#L1`);
        await waitIsland(page, 'minimap');
        await page.waitFor(`document.querySelector('.minimap')?.dataset.lines`, 5000);
        t.eq('SRC-04 format fixture target L1 active', await page.waitFor(`document.querySelector('.gutter span.target')?.id === 'L1' && document.querySelector('.source-target-line') !== null`, 4000), true);
        const before = await page.evaluate(`({ lines: document.querySelector('.minimap').dataset.lines, anchors: document.querySelectorAll('.source .gutter span').length })`);
        await openFind(page, 'name');
        t.eq('SRC-04 find marks original formatted fixture', await page.waitFor(`document.querySelectorAll('mark.find-hit').length === 1`, 3000), true);
        await realClick(page, '#format-toggle');
        t.eq('SRC-04 formatting switches the active view', await page.waitFor(`document.body.dataset.sourceFormatted === '1' && document.querySelector('.source-format-view') !== null`, 8000), true);
        t.eq('SRC-04 formatted view carries target, find and minimap model', await page.waitFor(`(() => {
          const view = document.querySelector('.source-format-view');
          const anchors = view?.querySelectorAll('.gutter span') || [];
          const target = view?.querySelector('.gutter span.target');
          const overlay = view?.querySelector('.source-target-line');
          const anchor = target?.getBoundingClientRect();
          const overlayBox = overlay?.getBoundingClientRect();
          return target?.id === 'L1' && !!overlay && Math.abs(overlayBox.top - anchor.top) <= 1 && Math.abs(overlayBox.height - anchor.height) <= 1
            && anchors.length > 1 && document.querySelector('.minimap')?.dataset.lines === String(anchors.length)
            && view.querySelectorAll('mark.find-hit').length === 1;
        })()`, 8000), true);
        const formatted = await page.evaluate(`({ lines: document.querySelector('.minimap').dataset.lines, anchors: document.querySelectorAll('.source-format-view .gutter span').length, originalAnchors: document.querySelectorAll('.source-wrap[hidden] [id^="L"]').length, marksInHidden: document.querySelectorAll('.source-wrap[hidden] mark.find-hit').length, marksInView: document.querySelectorAll('.source-format-view mark.find-hit').length, count: document.getElementById('find-count')?.textContent })`);
        t.eq('SRC-04 formatted view rebinds minimap, find and hides original anchors', [formatted.lines, formatted.lines === String(formatted.anchors), formatted.originalAnchors, formatted.marksInHidden, formatted.marksInView, formatted.count], [String(formatted.anchors), true, 0, 0, 1, '1/1']);
        t.eq('SRC-04 formatted view leaves the original view hidden', await page.evaluate(`document.querySelector('.source-wrap[hidden]') !== null`), true);
        const formattedShape = await page.evaluate(`(() => { const n = document.querySelector('.source-format-view .gutter span#L1'); const focused = (() => { n?.focus({ preventScroll: true }); return document.activeElement === n; })(); return { tag: n?.tagName || '', href: n?.getAttribute('href'), tabIndex: n?.tabIndex ?? null, links: document.querySelectorAll('.source-format-view .gutter a').length, focused }; })()`);
        t.eq('SRC-04 small formatted view line numbers are plain unfocusable spans', formattedShape, { tag: 'SPAN', href: null, tabIndex: -1, links: 0, focused: false });
        // Clicking the line number in the small formatted view is a no-op: the
        // persistent target, find marks, scroll and formatted mode stay.
        const styledBefore = await page.evaluate(`(() => { const card = document.querySelector('.content-card'); return { hash: location.hash, scrollTop: Math.round(card.scrollTop), historyLength: history.length }; })()`);
        await realClick(page, '.source-format-view .gutter span#L1');
        await sleep(150);
        const styledAfter = await page.evaluate(`(() => { const view = document.querySelector('.source-format-view'); const card = document.querySelector('.content-card'); return { hash: location.hash, scrollTop: Math.round(card.scrollTop), historyLength: history.length, formatted: document.body.dataset.sourceFormatted || '', marks: view?.querySelectorAll('mark.find-hit').length ?? -1, target: view?.querySelector('.gutter span.target')?.id || '', overlay: view?.querySelectorAll('.source-target-line').length ?? -1, overlayAligned: (() => { const t = view?.querySelector('.gutter span.target')?.getBoundingClientRect(); const o = view?.querySelector('.source-target-line')?.getBoundingClientRect(); return Boolean(t && o) && Math.abs(o.top - t.top) <= 1 && Math.abs(o.height - t.height) <= 1; })(), focusedLine: document.activeElement?.id || '', links: view?.querySelectorAll('.gutter a').length ?? -1 }; })()`);
        t.eq('SRC-04 small formatted view line number click is a no-op keeping hash, target, overlay, find marks and formatted mode', {
          hash: styledAfter.hash,
          scroll: styledAfter.scrollTop === styledBefore.scrollTop,
          history: styledAfter.historyLength === styledBefore.historyLength,
          target: styledAfter.target,
          overlay: styledAfter.overlay,
          overlayAligned: styledAfter.overlayAligned,
          formatted: styledAfter.formatted,
          marks: styledAfter.marks,
          focusedLine: styledAfter.focusedLine,
          links: styledAfter.links,
        }, { hash: '#L1', scroll: true, history: true, target: 'L1', overlay: 1, overlayAligned: true, formatted: '1', marks: 1, focusedLine: '', links: 0 });

        // Toggling format off restores the original view with the same #L1 target.
        await realClick(page, '#format-toggle');
        t.eq('SRC-04 toggling format off restores the original view with the persistent #L1 target', await page.waitFor(`document.querySelector('.source-format-view') === null && document.body.dataset.sourceFormatted === undefined && location.hash === '#L1' && document.querySelector('.source-wrap:not([hidden]) .gutter span.target')?.id === 'L1' && document.querySelectorAll('.source-wrap:not([hidden]) .source-target-line').length === 1`, 5000), true);
        await realClick(page, '#format-toggle');
        t.eq('SRC-04 formatting again re-targets the small formatted view with #L1', await page.waitFor(`document.body.dataset.sourceFormatted === '1' && document.querySelector('.source-format-view') !== null && location.hash === '#L1' && document.querySelector('.source-format-view .gutter span.target')?.id === 'L1' && document.querySelectorAll('.source-format-view .source-target-line').length === 1`, 8000), true);
        await realClick(page, '#format-toggle');
        t.eq('SRC-04 toggling format off restores original view', await page.waitFor(`document.querySelector('.source-format-view') === null && document.querySelector('.source-wrap[hidden]') === null`, 5000), true);
        t.eq('SRC-04 original view gets minimap, target and find marks back', await page.waitFor(`(() => {
          const anchors = document.querySelectorAll('.source .gutter span');
          const target = document.querySelector('.gutter span.target');
          const overlay = document.querySelector('.source-target-line');
          const anchor = target?.getBoundingClientRect();
          const overlayBox = overlay?.getBoundingClientRect();
          return document.querySelector('.minimap')?.dataset.lines === String(anchors.length)
            && target?.id === 'L1' && !!overlay && Math.abs(overlayBox.top - anchor.top) <= 1
            && document.querySelectorAll('mark.find-hit').length === 1;
        })()`, 6000), true);
        const restored = await page.evaluate(`({ lines: document.querySelector('.minimap').dataset.lines, anchors: document.querySelectorAll('.source .gutter span').length })`);
        t.eq('SRC-04 restored minimap lines match the original line numbers', restored, before);
        // Formatting is temporary: reloading returns to the original source.
        // Formatted anchors index the formatted text, so a formatted-only line
        // (the one-line format.json becomes 11 lines; L4 has no original line)
        // has no target after reload, while original #L1 still targets.
        await realClick(page, '#format-toggle');
        t.eq('SRC-04 formatting again creates the small formatted view', await page.waitFor(`document.body.dataset.sourceFormatted === '1' && document.querySelector('.source-format-view') !== null`, 8000), true);
        await page.evaluate(`location.hash = '#L4'`);
        t.eq('SRC-04 setting #L4 targets the small formatted view', await page.waitFor(`location.hash === '#L4' && document.querySelector('.source-format-view .gutter span.target')?.id === 'L4' && document.querySelectorAll('.source-format-view .source-target-line').length === 1`, 4000), true);
        await page.evaluate(`window.__formatReloadMarker = 'kept'`);
        await page.reload();
        await waitIsland(page, 'source');
        t.eq('SRC-04 reload leaves the formatted view and returns to the original source', await page.waitFor(`typeof window.__formatReloadMarker === 'undefined' && document.body.dataset.sourceFormatted === undefined && document.querySelector('.source-format-view') === null && document.querySelector('.source-wrap:not([hidden]) .gutter span')?.id === 'L1'`, 6000), true);
        const afterFormatReload = await page.evaluate(`({ hash: location.hash, lines: document.querySelectorAll('.source-wrap:not([hidden]) .gutter span[id]').length, target: document.querySelector('.gutter span.target')?.id || null, overlay: document.querySelectorAll('.source-target-line').length })`);
        t.eq('SRC-04 formatted-only #L4 does not target the shorter original after reload', afterFormatReload, { hash: '#L4', lines: 1, target: null, overlay: 0 });
        await page.evaluate(`location.hash = '#L1'`);
        t.eq('SRC-04 original line numbers still work after a formatted reload', await page.waitFor(`location.hash === '#L1' && document.querySelector('.gutter span.target')?.id === 'L1' && document.querySelectorAll('.source-target-line').length === 1`, 4000), true);
      });
    },
  );
}
