// PLG-06 real large-file formatting scenario.
//
// Kept in a `_` helper (runner/feature-map skip it, same split as
// archives/_browse-*.mjs) so tests/integration/plugins/format.mjs stays under
// the 1500-line test-file budget. The main PLG-06 scenario calls
// runLargeFormatScenario() after its fake-rustfmt server block.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import {
  clickFormat,
  formatFetchLog,
  installFetchLog,
  installOverlayRecorder,
  makeDir,
  overlayEvents,
  postFormat,
  writeText,
} from './_support.mjs';

/** Real pointer click on a selector (move, press, release). */
async function realClick(page, selector) {
  const point = await page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(r.height / 2, 10)) };
  })()`);
  if (!point) throw new Error(`realClick: missing ${selector}`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none' });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
  return point;
}

// The large result is not a committed fixture and is not padded with blank
// lines: this scenario generates real Rust source at runtime in a temp root
// and formats it with the real rustfmt from the Rust toolchain (PATH). The
// default rustfmt config is used (no rustfmt.toml); the system-rustfmt
// provider runs `rustfmt --emit stdout --edition 2024` (server fallback: 2021).
const LARGE_FORMAT_ITEMS = 5400;
const LARGE_FORMAT_MARKER = 'LARGE_FORMAT_END_MARKER';
const LARGE_SOURCE_MIN_BYTES = 350 * 1024;
const LARGE_RESULT_MIN_CHARS = 256 * 1024;
const LARGE_RESULT_MIN_LINES = 5000;
const LARGE_RESULT_CHUNK_LINES = 500;

/**
 * Real Rust source: 5403 non-empty lines (421,361 bytes, ~411 KiB). Every one
 * of the 5400 `pub const` item lines is deliberately misformatted, and the
 * header function is unformatted too, so real rustfmt rewrites content across
 * the whole file instead of only the first line. The unique marker is the last
 * line. Real rustfmt output is 5408 lines / 394,409 bytes (~385 KiB), so it
 * crosses BOTH chunk thresholds (>256 KiB and >5000 lines) without lowering
 * anything.
 */
function generateLargeRustSource() {
  const lines = [
    '//! Generated large Rust source for PLG-06; formatted end-to-end by real rustfmt.',
    'fn main(){let first=ITEM_0001;println!("{first}");}',
  ];
  for (let index = 1; index <= LARGE_FORMAT_ITEMS; index += 1) {
    const id = String(index).padStart(4, '0');
    lines.push(`pub   const   ITEM_${id} : &str ="large-format-fixture-item-${id}-0123456789" ;`);
  }
  lines.push(`// ${LARGE_FORMAT_MARKER}`);
  return `${lines.join('\n')}\n`;
}

/**
 * Locate the real rustfmt on the test runner's PATH. The large-file scenario
 * must never silently skip or fall back to a stub: a missing rustfmt fails loudly.
 */
function findRealRustfmt() {
  const name = process.platform === 'win32' ? 'rustfmt.exe' : 'rustfmt';
  for (const dir of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
    const candidate = join(dir, name);
    if (!existsSync(candidate)) continue;
    const version = spawnSync(candidate, ['--version'], { encoding: 'utf8', timeout: 15000 });
    if (version.status === 0) {
      return { dir, version: version.stdout.trim() };
    }
  }
  throw new Error(
    'PLG-06 requires the real rustfmt from the Rust toolchain on PATH (for example `rustup component add rustfmt`); the large-file formatting case must not be skipped.',
  );
}

/**
 * Run the real large-file E2E: real rustfmt over /_format (asserting both
 * chunk thresholds on the real output) and through the real Chrome source page
 * (system-rustfmt entry, chunked formatted view, complete content, gutter,
 * minimap refresh, no overlay flash, toggle back).
 */
export async function runLargeFormatScenario(t, ctx, { bin, configDir }) {
  const realRustfmt = findRealRustfmt();
  const largeRoot = join(ctx.fixtureTempDir, 'large-root');
  await makeDir(largeRoot);
  const largeSource = generateLargeRustSource();
  const largePath = join(largeRoot, 'large.rs');
  await writeText(largePath, largeSource);
  const largeFile = await stat(largePath);
  const generatedLines = largeSource.split('\n').slice(0, -1);
  t.eq('generated large Rust source is a real file over 350 KiB', largeFile.size > LARGE_SOURCE_MIN_BYTES, true);
  t.eq(
    'generated large Rust source has over 5400 non-empty lines',
    [generatedLines.length > 5400, generatedLines.every((line) => line.trim().length > 0)],
    [true, true],
  );
  t.eq('generated large Rust source ends with the unique marker', generatedLines[generatedLines.length - 1], `// ${LARGE_FORMAT_MARKER}`);
  t.includes('large-file scenario uses the real toolchain rustfmt', realRustfmt.version, 'rustfmt');

  await withServer(
    {
      root: largeRoot,
      configDir,
      env: { PATH: `${realRustfmt.dir}${delimiter}${bin}` },
      unitName: 'plg06large',
      noSettings: true,
    },
    async (server) => {
      // Warm the real rustfmt process and pin the real formatting result:
      // it must cross BOTH the 256 KiB and the 5000-line chunk thresholds.
      const direct = await postFormat(server, {
        provider: 'system-rustfmt',
        filename: 'large.rs',
        content: largeSource,
      });
      t.eq('real rustfmt formats the generated large source over /_format', direct.status, 200);
      const formattedBody = direct.text.replace(/\r?\n$/, '');
      const formattedLines = formattedBody.split('\n');
      t.eq('real rustfmt output exceeds 256 KiB', direct.text.length > LARGE_RESULT_MIN_CHARS, true);
      t.eq('real rustfmt output exceeds 5000 lines', formattedLines.length > LARGE_RESULT_MIN_LINES, true);
      t.eq('real rustfmt output has no blank-line padding', formattedLines.every((line) => line.trim().length > 0), true);
      t.eq('real rustfmt output ends with the unique marker', formattedLines[formattedLines.length - 1], `// ${LARGE_FORMAT_MARKER}`);
      const inputLineSet = new Set(largeSource.split('\n'));
      const changedOutputLines = formattedLines.filter((line) => !inputLineSet.has(line)).length;
      t.eq(
        'real rustfmt rewrites item lines across the whole file, not just the header',
        [
          changedOutputLines > 5000,
          formattedLines.filter((line) => /^pub const ITEM_\d{4}: &str = /.test(line)).length,
          largeSource.split('\n').filter((line) => line.startsWith('pub   const')).length,
          formattedBody.includes('pub   const'),
        ],
        [true, LARGE_FORMAT_ITEMS, LARGE_FORMAT_ITEMS, false],
      );
      t.includes(
        'real rustfmt rewrites a middle item',
        formattedBody,
        'pub const ITEM_2700: &str = "large-format-fixture-item-2700-0123456789";',
      );
      t.eq(
        'real rustfmt output keeps the real const items',
        [
          formattedBody.includes('pub const ITEM_0001: &str = "large-format-fixture-item-0001-0123456789";'),
          formattedBody.includes('pub const ITEM_5400: &str = "large-format-fixture-item-5400-0123456789";'),
        ],
        [true, true],
      );
      t.eq(
        'real rustfmt rewrites the unformatted header instead of echoing the input',
        [
          direct.text !== largeSource,
          formattedBody.startsWith(
            '//! Generated large Rust source for PLG-06; formatted end-to-end by real rustfmt.\nfn main() {\n    let first = ITEM_0001;\n    println!("{first}");\n}',
          ),
        ],
        [true, true],
      );

      await ctx.withPage(async (page) => {
        await page.goto(`${server.url}/large.rs`);
        await page.waitFor("document.querySelector('.source-wrap.source-chunked') !== null", 6000);
        await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
        const entry = await page.evaluate(`(() => {
          const source = document.querySelector('.source-wrap');
          const button = document.getElementById('format-toggle');
          return {
            provider: source?.dataset.formatProvider || '',
            engine: source?.dataset.formatEngine || '',
            family: source?.dataset.formatFamily || '',
            candidates: Array.from(JSON.parse(source?.dataset.formatCandidates || '[]')).map((item) => item.provider),
            candidateFamilies: Array.from(JSON.parse(source?.dataset.formatCandidates || '[]')).map((item) => item.family),
            button: !!button,
            label: button?.querySelector('span:not(.icon)')?.textContent || '',
            sourceLines: Number(source?.dataset.sourceLines || 0),
            originalChunks: document.querySelectorAll('.source-wrap:not(.source-format-view) .source-chunk').length,
          };
        })()`);
        t.eq('large source page exposes system-rustfmt with rust family', [entry.provider, entry.engine, entry.family, entry.candidates, entry.candidateFamilies], ['system-rustfmt', 'system', 'rust', ['system-rustfmt'], ['rust']]);
        t.eq('large source page renders the format button', [entry.button, entry.label], [true, '格式化']);
        t.eq(
          'large original source page is chunked as well',
          [
            entry.sourceLines > LARGE_RESULT_MIN_LINES,
            entry.originalChunks,
            entry.originalChunks === Math.ceil(entry.sourceLines / LARGE_RESULT_CHUNK_LINES),
          ],
          [true, Math.ceil(entry.sourceLines / LARGE_RESULT_CHUNK_LINES), true],
        );

        // Wait until the minimap has painted the original source, then snapshot.
        const minimapPainted = `(() => {
          const canvas = document.querySelector('.minimap canvas');
          if (!canvas || !canvas.width || !canvas.height) return false;
          const probe = document.createElement('canvas');
          probe.width = canvas.width;
          probe.height = canvas.height;
          return canvas.toDataURL() !== probe.toDataURL();
        })()`;
        t.eq('large source minimap paints before formatting', await page.waitFor(minimapPainted, 5000), true);
        const beforeMini = await page.evaluate("document.querySelector('.minimap canvas')?.toDataURL() || ''");
        await installFetchLog(page);
        await installOverlayRecorder(page);
        await page.evaluate(`(() => {
          window.__formatEvents = 0;
          document.addEventListener('mirador:source-format-change', () => { window.__formatEvents += 1; });
        })()`);
        await clickFormat(page);
        t.eq('real large format renders a chunked formatted view', await page.waitFor("document.querySelector('.source-format-view.source-chunked') !== null", 12000), true);
        const expectedChunks = Math.ceil(formattedLines.length / LARGE_RESULT_CHUNK_LINES);
        t.eq(
          'chunked formatted view is complete',
          await page.waitFor(`document.querySelectorAll('.source-format-view .source-chunk').length === ${expectedChunks}`, 5000),
          true,
        );
        const largeInfo = await page.evaluate(`(() => {
          const view = document.querySelector('.source-format-view');
          const chunks = Array.from(view.querySelectorAll('.source-chunk'));
          const fullText = chunks.map((chunk) => chunk.querySelector('.code code')?.textContent || '').join('\\n');
          const original = document.querySelector('.source-wrap:not(.source-format-view)');
          const originalText = Array.from(original?.querySelectorAll('.source-chunk .code code') || []).map((code) => code.textContent || '').join('');
          const button = document.getElementById('format-toggle');
          return {
            classes: view.className,
            chunks: chunks.length,
            starts: chunks.slice(0, 3).map((chunk) => chunk.dataset.start),
            rows: chunks.slice(0, 3).map((chunk) => chunk.dataset.rows),
            lastStart: chunks[chunks.length - 1]?.dataset.start,
            lastRows: chunks[chunks.length - 1]?.dataset.rows,
            firstGutterAnchors: chunks[0].querySelectorAll('.gutter a[id^="L"]').length,
            firstAnchor: (() => {
              const anchor = chunks[0].querySelector('.gutter a[id]');
              return anchor ? [anchor.id, anchor.textContent, anchor.getAttribute('href')] : null;
            })(),
            firstChunkLastAnchor: (() => {
              const list = chunks[0].querySelectorAll('.gutter a[id]');
              const anchor = list[list.length - 1];
              return anchor ? [anchor.id, anchor.textContent] : null;
            })(),
            firstAnchorGlobal: view.querySelector('.gutter a[id]')?.id || '',
            lastAnchorGlobal: (() => {
              const list = view.querySelectorAll('.gutter a[id]');
              const anchor = list[list.length - 1];
              return anchor ? [anchor.id, anchor.textContent] : null;
            })(),
            gutterReady: Array.from(view.querySelectorAll('.source-chunk')).every((chunk) => chunk.dataset.gutterReady === '1'),
            fullText,
            chars: fullText.length,
            lines: fullText.split('\\n').length,
            anchors: view.querySelectorAll('.gutter a[id^="L"]').length,
            sourceFormatted: document.body.dataset.sourceFormatted || '',
            originalHidden: original?.hidden === true,
            originalChunks: original?.querySelectorAll('.source-chunk').length ?? -1,
            originalText,
            label: button?.querySelector('span:not(.icon)')?.textContent || '',
            pressed: button?.getAttribute('aria-pressed') || '',
            tip: button?.dataset.tip || '',
            ariaDisabled: button?.getAttribute('aria-disabled') || '',
            events: window.__formatEvents,
          };
        })()`);
        t.eq('real large formatted view has the expected classes', largeInfo.classes, 'source-wrap source-format-view source-chunked');
        t.eq('real large formatted view sets the formatted marker', largeInfo.sourceFormatted, '1');
        t.eq('real large formatted view uses 500-line chunks', [largeInfo.starts[0], largeInfo.starts[1], largeInfo.rows[0], largeInfo.rows[1]], ['1', '501', '500', '500']);
        t.eq('chunk count matches the real formatted line count', [largeInfo.chunks, largeInfo.lines, expectedChunks], [expectedChunks, formattedLines.length, expectedChunks]);
        t.eq(
          'last chunk records its start line and row count',
          [largeInfo.lastStart, largeInfo.lastRows],
          [
            String((expectedChunks - 1) * LARGE_RESULT_CHUNK_LINES + 1),
            String(formattedLines.length - (expectedChunks - 1) * LARGE_RESULT_CHUNK_LINES),
          ],
        );
        t.eq('first formatted chunk gutter anchors 500 line numbers', [largeInfo.firstGutterAnchors, largeInfo.firstAnchor, largeInfo.firstChunkLastAnchor], [500, ['L1', '1', '#L1'], ['L500', '500']]);
        t.eq('formatted view pre-generates an anchor for every formatted line', [largeInfo.anchors, largeInfo.firstAnchorGlobal, largeInfo.lastAnchorGlobal], [formattedLines.length, 'L1', [`L${formattedLines.length}`, String(formattedLines.length)]]);
        t.eq('formatted chunk gutters are marked ready', largeInfo.gutterReady, true);
        t.eq('real formatted DOM exceeds 256 KiB and 5000 lines', [largeInfo.chars > LARGE_RESULT_MIN_CHARS, largeInfo.lines > LARGE_RESULT_MIN_LINES], [true, true]);
        t.eq('real formatted DOM matches the /_format rustfmt result completely', largeInfo.fullText, formattedBody);
        t.eq('real formatted DOM ends with the unique marker', largeInfo.fullText.endsWith(`\n// ${LARGE_FORMAT_MARKER}`), true);
        t.eq(
          'formatted view contains normalized lines throughout the file',
          [
            largeInfo.fullText.includes('pub const ITEM_2700: &str = "large-format-fixture-item-2700-0123456789";'),
            largeInfo.fullText.includes('pub const ITEM_5400: &str = "large-format-fixture-item-5400-0123456789";'),
            largeInfo.fullText.includes('pub   const'),
          ],
          [true, true, false],
        );
        t.eq('original source is hidden while formatted', largeInfo.originalHidden, true);
        t.eq(
          'large source stays present under the formatted view',
          [
            largeInfo.originalChunks > 5,
            largeInfo.originalText.includes(`// ${LARGE_FORMAT_MARKER}`),
            largeInfo.originalText.includes('pub   const   ITEM_5400 : &str ='),
          ],
          [true, true, true],
        );
        t.eq('toggle switches to original with the large result', [largeInfo.label, largeInfo.pressed, largeInfo.tip, largeInfo.ariaDisabled], ['原文', 'true', '原文', '']);
        t.eq('large format change event dispatches once', largeInfo.events, 1);
        const largeFetch = await formatFetchLog(page);
        t.eq('large format issues exactly one server request', largeFetch.length, 1);
        t.includes('large format request uses the internal format marker', largeFetch[0]?.url || '', '/_format?__mirador=format');
        t.eq('large format request is a POST', largeFetch[0]?.method, 'POST');
        t.includes('large format request names system-rustfmt', largeFetch[0]?.body || '', '"provider":"system-rustfmt"');
        t.includes('large format request names large.rs', largeFetch[0]?.body || '', '"filename":"large.rs"');
        t.eq(
          'large format uploads the whole generated source',
          [largeFetch[0]?.body.length > LARGE_SOURCE_MIN_BYTES, largeFetch[0]?.body.includes(LARGE_FORMAT_MARKER)],
          [true, true],
        );
        t.eq('real large format never flashes an overlay', (await overlayEvents(page)).length, 0);
        t.eq(
          'first visible formatted chunk is lazily highlighted',
          await page.waitFor("document.querySelector('.source-format-view .source-chunk')?.dataset.highlightReady === '1'", 5000),
          true,
        );
        t.eq('large formatted view refreshes the minimap', await page.waitFor(`(document.querySelector('.minimap canvas')?.toDataURL() || '') !== ${JSON.stringify(beforeMini)}`, 5000), true);

        // Large formatted view resolves #L hashes through its pre-built anchors.
        await page.evaluate("location.hash = '#L2700'");
        t.eq('large formatted view resolves a #L hash to its target anchor', await page.waitFor("document.querySelector('.source-format-view .gutter a.target')?.id === 'L2700'", 4000), true);
        t.eq('large formatted view draws the target line overlay', await page.waitFor("document.querySelector('.source-format-view .source-target-line') !== null", 4000), true);
        const targetInfo = await page.evaluate(`(() => ({
          hash: window.location.hash,
          target: document.querySelector('.source-format-view .gutter a.target')?.id || '',
          overlayChunk: document.querySelector('.source-format-view .source-target-line')?.closest('.source-chunk')?.dataset.start || '',
          originalTargets: document.querySelectorAll('.source-wrap:not(.source-format-view) .gutter a.target').length,
        }))()`);
        t.eq('large formatted target lands in the 2700 chunk', [targetInfo.hash, targetInfo.target, targetInfo.overlayChunk, targetInfo.originalTargets], ['#L2700', 'L2700', '2501', 0]);

        // Clicking the current formatted line number again clears the persistent
        // target; the formatted view is not left and scroll/history stay put.
        // Native hash navigation scrolls the target into view first; the
        // product's rAF then centers it. Wait for the settled centered state
        // (and aligned overlay) before computing the click point, otherwise a
        // click issued in between hits a neighbouring line after the re-center.
        await page.mustWaitFor(`(() => { const a = document.querySelector('.source-format-view .gutter a#L2700'); const c = document.querySelector('.content-card'); if (!a || !c) return false; const r = a.getBoundingClientRect(); const box = c.getBoundingClientRect(); const o = document.querySelector('.source-format-view .source-target-line')?.getBoundingClientRect(); return r.top >= box.top && r.bottom <= box.bottom && Math.abs((r.top + r.height / 2) - (box.top + box.height / 2)) <= 90 && !!o && Math.abs(o.top - r.top) <= 1; })()`, 4000, 'large formatted L2700 centered');
        await page.evaluate(`window.__largeToggleMarker = 'kept'`);
        const largeToggleBefore = await page.evaluate(`(() => { const card = document.querySelector('.content-card'); return { hash: location.hash, scrollTop: Math.round(card.scrollTop), historyLength: history.length }; })()`);
        await realClick(page, '.source-format-view .gutter a#L2700');
        t.eq('large formatted line number toggles off hash, target, overlay and :target', await page.waitFor(`location.hash === '' && document.querySelectorAll('.source-format-view .gutter a.target, .source-format-view .gutter a.target-start, .source-format-view .source-target-line, .source-format-view .source-target-match').length === 0 && document.querySelector('.gutter a:target') === null`, 4000), true);
        const largeToggleAfter = await page.evaluate(`(() => { const card = document.querySelector('.content-card'); const view = document.querySelector('.source-format-view'); return { hash: location.hash, path: location.pathname, scrollTop: Math.round(card.scrollTop), historyLength: history.length, marker: window.__largeToggleMarker || '', focus: document.activeElement?.id || document.activeElement?.tagName || '', formatted: document.body.dataset.sourceFormatted || '', originalHidden: document.querySelector('.source-wrap:not(.source-format-view)')?.hidden === true, viewPresent: view !== null, target: view?.querySelector('.gutter a.target')?.id || '', overlay: view?.querySelectorAll('.source-target-line').length ?? -1, chunks: document.querySelectorAll('.source-format-view .source-chunk').length, anchors: document.querySelectorAll('.source-format-view .gutter a[id^="L"]').length }; })()`);
        t.eq('large formatted toggle keeps scroll, history, focus, formatted mode, hidden original and no-reload marker', {
          hash: largeToggleAfter.hash,
          path: largeToggleAfter.path,
          scroll: largeToggleAfter.scrollTop === largeToggleBefore.scrollTop,
          history: largeToggleAfter.historyLength === largeToggleBefore.historyLength,
          focus: largeToggleAfter.focus,
          formatted: largeToggleAfter.formatted,
          originalHidden: largeToggleAfter.originalHidden,
          viewPresent: largeToggleAfter.viewPresent,
          target: largeToggleAfter.target,
          overlay: largeToggleAfter.overlay,
          marker: largeToggleAfter.marker,
        }, { hash: '', path: '/large.rs', scroll: true, history: true, focus: 'L2700', formatted: '1', originalHidden: true, viewPresent: true, target: '', overlay: 0, marker: 'kept' });
        t.eq('large formatted toggle leaves the view in place with its chunks and anchors', [largeToggleAfter.chunks === expectedChunks, largeToggleAfter.anchors], [true, formattedLines.length]);
        await page.evaluate("location.hash = '#L2700'");
        await page.waitFor("document.querySelector('.source-format-view .gutter a.target')?.id === 'L2700'", 4000);

        // One-shot search range targets on the large formatted view: the range hash is
        // stripped, band + match land in the target chunk and clear after 2.4s.
        await page.evaluate("location.hash = '#L2700C1-2'");
        t.eq('large formatted view resolves a range hash once, strips it and paints band + match', await page.waitFor("location.hash === '' && document.querySelectorAll('.source-format-view .source-target-line').length === 1 && document.querySelectorAll('.source-format-view .source-target-match').length === 1", 4000), true);
        const rangeInfo = await page.evaluate(`(() => ({ hash: location.hash, bands: document.querySelectorAll('.source-format-view .source-target-line').length, matches: document.querySelectorAll('.source-format-view .source-target-match').length, gutterTargets: document.querySelectorAll('.source-format-view .gutter a.target').length, overlayChunk: document.querySelector('.source-format-view .source-target-line')?.closest('.source-chunk')?.dataset.start || '' }))()`);
        t.eq('large formatted range target lands in the 2700 chunk without a plain gutter target', [rangeInfo.hash, rangeInfo.bands, rangeInfo.matches, rangeInfo.gutterTargets, rangeInfo.overlayChunk], ['', 1, 1, 0, '2501']);
        t.eq('large formatted range highlight auto-clears after 2.4s', await page.waitFor("document.querySelectorAll('.source-format-view .source-target-line, .source-format-view .source-target-match').length === 0", 4000), true);
        await page.evaluate("location.hash = '#L2700'");
        await page.waitFor("document.querySelector('.source-format-view .gutter a.target')?.id === 'L2700'", 4000);

        await clickFormat(page);
        t.eq(
          'large formatted view toggles back to the original source',
          await page.waitFor("document.querySelector('.source-format-view') === null && document.querySelector('.source-wrap')?.hidden === false", 4000),
          true,
        );
        const restored = await page.evaluate(`(() => {
          const original = document.querySelector('.source-wrap');
          const chunks = Array.from(original.querySelectorAll('.source-chunk'));
          const text = chunks.map((chunk) => chunk.querySelector('.code code')?.textContent || '').join('');
          const button = document.getElementById('format-toggle');
          return {
            formatted: document.body.dataset.sourceFormatted || '',
            chunks: chunks.length,
            text,
            label: button?.querySelector('span:not(.icon)')?.textContent || '',
            pressed: button?.getAttribute('aria-pressed') || '',
            events: window.__formatEvents,
            target: original.querySelector('.gutter a.target')?.id || '',
            overlay: !!original.querySelector('.source-target-line'),
          };
        })()`);
        t.eq('toggling off clears formatted mode and restores the button', [restored.formatted, restored.label, restored.pressed, restored.events], ['', '格式化', 'false', 2]);
        t.eq('hash target returns to the original large source', [restored.target, restored.overlay], ['L2700', true]);
        t.eq(
          'toggling off restores the original large source',
          [
            restored.chunks,
            restored.text.length > LARGE_SOURCE_MIN_BYTES,
            restored.text.includes(`// ${LARGE_FORMAT_MARKER}`),
            restored.text.includes('pub   const   ITEM_5400 : &str ='),
          ],
          [entry.originalChunks, true, true, true],
        );
        t.eq('toggling off issues no new format request', (await formatFetchLog(page)).length, 1);
      }, { width: 1440, height: 900 });
    },
  );
}
