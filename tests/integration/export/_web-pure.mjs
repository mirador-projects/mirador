// Export pure-function behaviour (EXP-02 filename/limits, EXP-03 embedding).
//
// The reachable cross-origin CORS-success image path cannot be exercised from
// the headless Chrome page (see EXP-03 known boundary), so the real TS export
// modules are bundled and run in Node with only the network boundary stubbed.
// This replaces source-literal contracts for image sniffing, embedding
// fallback, script escaping and download filename sanitisation with executed
// assertions against the same modules the browser uses.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = join(fileURLToPath(new URL('.', import.meta.url)), '../../..');

export async function loadExportPure(workDir) {
  const esbuild = await import(pathToFileURL(join(REPO, 'web/node_modules/esbuild/lib/main.js')).href);
  const result = await esbuild.build({
    stdin: {
      contents: ["export * from './embed.ts';", "export * from './render.ts';"].join('\n'),
      resolveDir: join(REPO, 'web/src/islands/export'),
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    write: false,
  });
  const file = join(workDir, `export-pure-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  await writeFile(file, result.outputFiles[0].text);
  return import(pathToFileURL(file).href);
}

function withStubbedBrowserGlobals(fn) {
  const originalFileReader = globalThis.FileReader;
  const originalFetch = globalThis.fetch;
  globalThis.FileReader = class {
    constructor() {
      this.result = null;
      this.error = null;
      this.onload = null;
      this.onerror = null;
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then(
        (buffer) => {
          this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`;
          this.onload?.();
        },
        (error) => {
          this.error = error;
          this.onerror?.();
        },
      );
    }
  };
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.FileReader = originalFileReader;
      globalThis.fetch = originalFetch;
    });
}

const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4];
const PNG_DATA_URI = `data:image/png;base64,${Buffer.from(PNG_BYTES).toString('base64')}`;

export function assertExportRenderPure(t, pure) {
  // Download filenames: path/control characters are replaced, empty falls back.
  t.eq('safeName replaces path and control characters', pure.safeName('a/b:c*d?"e<f>g|h\\i\u0001.md'), 'a_b_c_d__e_f_g_h_i_.md');
  t.eq('safeName keeps CJK and spaces after trimming', [pure.safeName('  导出 笔记  '), pure.safeName('   '), pure.safeName('')], ['导出 笔记', 'document', 'document']);
  // Client defaults mirror the server's export limits when the button carries no data.
  t.eq('export limit defaults are 50 MiB / 200 pages / 16 depth', [
    pure.readExportMaxBytes(null),
    pure.readExportMaxPages(null),
    pure.readExportMaxDepth(null),
    pure.DEFAULT_EXPORT_MAX_BYTES,
    pure.DEFAULT_EXPORT_MAX_PAGES,
    pure.DEFAULT_EXPORT_MAX_DEPTH,
  ], [50 * 1024 * 1024, 200, 16, 50 * 1024 * 1024, 200, 16]);
  t.eq('invalid export limits fall back while zero stays allowed', [
    pure.readExportMaxBytes({ dataset: { exportMaxBytes: 'abc' } }),
    pure.readExportMaxBytes({ dataset: { exportMaxBytes: '0' } }),
    pure.readExportMaxPages({ dataset: { exportMaxPages: '-1' } }),
    pure.readExportMaxDepth({ dataset: { exportMaxDepth: '7' } }),
  ], [50 * 1024 * 1024, 0, 200, 7]);
  // Budget accounting: reserve/release and the over-limit callback.
  let exceeded = 0;
  const budget = pure.createExportBudget(10, () => { exceeded += 1; });
  t.eq('budget reserves within the limit and rejects beyond it', [pure.reserveExportBytes(budget, 6), budget.used, pure.reserveExportBytes(budget, 5), exceeded, budget.used], [true, 6, false, 1, 6]);
  pure.releaseExportBytes(budget, 4);
  t.eq('released budget can be reused', [budget.used, pure.reserveExportBytes(budget, 8), budget.used], [2, true, 10]);
  const unlimited = pure.createExportBudget(0);
  t.eq('zero budget limit means unlimited', [pure.reserveExportBytes(unlimited, 999), unlimited.used], [true, 999]);
  // PNG limits are exported constants used by both the canvas renderer and
  // the embedder; waiting/fetching has no fixed timeout anymore.
  t.eq('PNG export limits keep their real values and no timeout constants remain', [
    pure.MAX_SIDE, pure.MAX_AREA, pure.MAX_SCALE, pure.IMAGE_WAIT_MS, pure.EXPORT_FETCH_TIMEOUT_MS,
  ], [16000, 120_000_000, 2, undefined, undefined]);
}

export async function assertExportEmbedPure(t, pure) {
  // Image MIME sniffing covers the formats the browser integration exports.
  const bytes = (...values) => new Uint8Array(values);
  t.eq('sniffImageMime detects png/gif/jpeg/webp/bmp/ico/svg', [
    pure.sniffImageMime(bytes(...PNG_BYTES)),
    pure.sniffImageMime(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61)),
    pure.sniffImageMime(bytes(0xff, 0xd8, 0xff, 0xe0)),
    pure.sniffImageMime(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50)),
    pure.sniffImageMime(bytes(0x42, 0x4d, 0)),
    pure.sniffImageMime(bytes(0, 0, 1, 0)),
    pure.sniffImageMime(new TextEncoder().encode('  <svg xmlns="http://www.w3.org/2000/svg"></svg>')),
  ], ['image/png', 'image/gif', 'image/jpeg', 'image/webp', 'image/bmp', 'image/x-icon', 'image/svg+xml']);
  t.eq('image MIME helpers normalize response types and URL extensions', [
    pure.normalizeImageMime('image/webp; charset=binary'),
    pure.normalizeImageMime('application/octet-stream'),
    pure.imageMimeFromUrl('http://site.invalid/a/b.svg?x=1'),
    pure.imageMimeFromUrl('http://site.invalid/noext'),
  ], ['image/webp', '', 'image/svg+xml', '']);

  // exportRuntimeScript embeds page data as JSON inside a <script> tag; `<` and
  // line separators must be escaped so document content cannot close it.
  const runtime = pure.exportRuntimeScript(['</script><script>alert(1)</script>\u2028\u2029']);
  const inner = runtime.slice('<script>'.length, -'</script>'.length);
  t.eq('exportRuntimeScript wraps the pages list in one script element', [runtime.startsWith('<script>var __MIRADOR_PAGES_LIST = '), runtime.endsWith('</script>')], [true, true]);
  t.eq('exportRuntimeScript escapes < and JS line separators', [inner.includes('\\u003c/script'), inner.includes('\\u2028'), inner.includes('\\u2029'), inner.includes('</script>')], [true, true, true, false]);

  await withStubbedBrowserGlobals(async () => {
    const calls = [];
    let mode = 'success';
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init: init || {} });
      if (mode === 'error') throw new Error('network down');
      return new Response(bytes(...PNG_BYTES), { status: 200, headers: { 'content-type': 'image/png' } });
    };

    // Data URIs, fragments and non-http schemes are never fetched.
    const preserved = [
      await pure.rewriteImageUrl(`data:image/png;base64,AAAA`, 'http://site.invalid/doc.md', pure.createExportBudget(0)),
      await pure.rewriteImageUrl('#icon', 'http://site.invalid/doc.md', pure.createExportBudget(0)),
      await pure.rewriteImageUrl('javascript:alert(1)', 'http://site.invalid/doc.md', pure.createExportBudget(0)),
    ];
    t.eq('data URIs, fragments and non-http schemes are kept unchanged', [preserved, calls.length], [[`data:image/png;base64,AAAA`, '#icon', 'javascript:alert(1)'], 0]);

    // Cross-origin image with a reachable CORS response: the CORS-success branch.
    const budget = pure.createExportBudget(0);
    const crossOrigin = await pure.rewriteImageUrl('http://images.other-origin.invalid/ok.png', 'http://site.invalid/docs/doc.md', budget);
    t.eq('reachable cross-origin image becomes a data URI', [crossOrigin, budget.used > 0], [PNG_DATA_URI, true]);
    t.eq('cross-origin image fetch asks same-origin credentials only and adds no timer signal by default', [
      calls.length,
      calls[0].url,
      calls[0].init.credentials,
      calls[0].init.signal,
    ], [1, 'http://images.other-origin.invalid/ok.png', 'same-origin', undefined]);

    const callerController = new AbortController();
    await pure.rewriteImageUrl('http://images.other-origin.invalid/signal.png', 'http://site.invalid/docs/doc.md', pure.createExportBudget(0), undefined, { signal: callerController.signal });
    t.eq('caller abort signal is forwarded to the image fetch', calls[calls.length - 1].init.signal === callerController.signal, true);

    const abortedController = new AbortController();
    abortedController.abort();
    let abortCaught = false;
    try {
      await pure.rewriteImageUrl('/pic.png', 'http://site.invalid/doc.md', pure.createExportBudget(0), undefined, { signal: abortedController.signal });
    } catch (error) {
      abortCaught = pure.isAbortError(error);
    }
    t.eq('already-aborted image embedding rejects with an AbortError', abortCaught, true);

    // HTTP error / network failure / non-image bytes fall back to the resolved URL.
    mode = 'error';
    let missing = 0;
    const failed = await pure.rewriteImageUrl('../missing.png', 'http://site.invalid/docs/doc.md', pure.createExportBudget(0), () => { missing += 1; });
    t.eq('failed image fetch keeps the resolved absolute URL', [failed, missing], ['http://site.invalid/missing.png', 1]);

    mode = 'success';
    globalThis.fetch = async () => new Response(bytes(...PNG_BYTES), { status: 200, headers: { 'content-type': 'application/octet-stream' } });
    const sniffed = await pure.rewriteImageUrl('/raw.bin', 'http://site.invalid/doc.md', pure.createExportBudget(0));
    t.eq('image without a MIME hint is sniffed from its bytes', sniffed, PNG_DATA_URI);

    globalThis.fetch = async () => new Response('not an image', { status: 200, headers: { 'content-type': 'text/plain' } });
    missing = 0;
    const notImage = await pure.rewriteImageUrl('/note.txt', 'http://site.invalid/doc.md', pure.createExportBudget(0), () => { missing += 1; });
    t.eq('non-image response falls back to the resolved URL and reports missing', [notImage, missing], ['http://site.invalid/note.txt', 1]);

    // Over-budget images fall back and notify the budget callback.
    globalThis.fetch = async () => new Response(bytes(...PNG_BYTES), { status: 200, headers: { 'content-type': 'image/png' } });
    let overBudget = 0;
    let overMissing = 0;
    const tinyBudget = pure.createExportBudget(1, () => { overBudget += 1; });
    const budgeted = await pure.rewriteImageUrl('/pic.png', 'http://site.invalid/doc.md', tinyBudget, () => { overMissing += 1; });
    t.eq('over-budget image falls back to the resolved URL', [budgeted, overBudget, overMissing, tinyBudget.used], ['http://site.invalid/pic.png', 1, 1, 0]);

    // Exhausted budget must not keep previously embedded bytes.
    const spent = pure.createExportBudget(10);
    const overspent = await pure.rewriteImageUrl('/pic.png', 'http://site.invalid/doc.md', spent);
    t.eq('budget rejection leaves no partial usage', [overspent, spent.used], ['http://site.invalid/pic.png', 0]);
  });
}
