// Export pure-function behaviour (EXP-02 filename/limits, EXP-03 embedding).
//
// The reachable cross-origin CORS-success image path cannot be exercised from
// the headless Chrome page (EXP-03 documents this test-environment limit), so
// the real TS export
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
      contents: [
        "export * from './base.ts';",
        "export * from './mime.ts';",
        "export * from './images.ts';",
        "export * from './runtime.ts';",
        "export * from './issues.ts';",
        "export * from './issue-groups.ts';",
        "export * from './links.ts';",
        "export * from './render.ts';",
        "export * from './progress.ts';",
        "export * from '../../contracts/dom.ts';",
      ].join('\n'),
      resolveDir: join(REPO, 'web/src/islands/export'),
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    loader: { '.txt': 'text' },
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
  const limitButton = (attr, value) => ({ getAttribute: (name) => (name === attr ? value : null) });
  t.eq('invalid export limits fall back while zero stays allowed', [
    pure.readExportMaxBytes(limitButton(pure.DATA_ATTRS.exportMaxBytes, 'abc')),
    pure.readExportMaxBytes(limitButton(pure.DATA_ATTRS.exportMaxBytes, '0')),
    pure.readExportMaxPages(limitButton(pure.DATA_ATTRS.exportMaxPages, '-1')),
    pure.readExportMaxDepth(limitButton(pure.DATA_ATTRS.exportMaxDepth, '7')),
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

export function assertExportProgressPure(t, pure) {
  t.eq('progress constants keep the 80ms coalescing window and the 72-code-point detail bound', [pure.PROGRESS_MIN_INTERVAL_MS, pure.PROGRESS_DETAIL_MAX_CHARS], [80, 72]);
  t.eq('progressDetail collapses whitespace, trims and keeps short labels intact', [pure.progressDetail('  等待   图片： a.png  '), pure.progressDetail('收集样式')], ['等待 图片： a.png', '收集样式']);
  const longLabel = '资源'.repeat(50);
  const truncated = pure.progressDetail(longLabel);
  t.eq('progressDetail bounds long labels to 72 code points and ends with an ellipsis', [Array.from(truncated).length, truncated.endsWith('…'), truncated.startsWith('资源资源')], [72, true, true]);
  const inline = pure.progressDetail('内嵌资源（1/1）：data:image/png;base64,QUJDRA==');
  t.eq('progressDetail folds an inline data URI to data:… without exposing prefix or payload', [inline, inline.includes('image/png'), inline.includes('base64'), inline.includes('QUJDRA')], ['内嵌资源（1/1）：data:…', false, false, false]);
  t.eq('progressDetail folds a bare shorter-than-cap data URI to data:…', pure.progressDetail('data:text/plain;base64,QUJD'), 'data:…');
  t.eq('progressMessage keeps the approved determinate and indeterminate copy', [pure.progressMessage(false, 0.36), pure.progressMessage(true, 0.36), pure.progressMessage(false, 0)], ['正在导出… 36%', '正在导出…', '正在导出… 0%']);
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

/** Pure issue report composition: subtitles, group order, path labels and feedback. */
export function assertExportIssuesPure(t, pure) {
  const originalWindow = globalThis.window;
  globalThis.window = { location: { origin: 'http://site.invalid', pathname: '/doc.md' } };
  try {
    const empty = pure.createExportIssues();
    t.eq('no issues produces no confirmation report', pure.exportIssuesMessage(empty, 50 * 1024 * 1024, 200, 16), null);

    const issues = pure.createExportIssues();
    pure.recordResourceFailure(issues, 'image', 'assets/arch.png');
    pure.recordResourceFailure(issues, 'image', 'assets/diagram.svg');
    pure.recordResourceFailure(issues, 'script', 'assets/demo.js');
    pure.recordLinkIssue(issues, { path: 'guide/missing.md', reason: 'http', status: 404 });
    const report = pure.exportIssuesMessage(issues, 50 * 1024 * 1024, 200, 16);
    t.eq('subtitle counts images, scripts and linked documents in order', report.subtitle, '有 2 张图片、1 个脚本、1 篇链接文档未内嵌。');
    t.eq('approved message tells users skipped content keeps its original URL', report.message, '继续导出会跳过未内嵌内容并保留原地址，离线打开会缺失；也可改用导出离线包。仍要继续吗？');
    t.eq('resource groups come before linked-document groups', report.groups.map((group) => `${group.label}（${group.count}）`), [
      '未能内嵌的图片（2）',
      '未能内嵌的脚本（1）',
      '文档不存在或已移动（1）',
    ]);
    t.eq('resource group copy matches the approved help text', [
      report.groups[0].reason,
      report.groups[0].advice,
      report.groups[0].code,
      report.groups[0].pathLabel,
    ], [
      '导出时无法读取或内嵌这些图片。',
      '请检查图片地址是否可以访问；继续导出会跳过这些图片并保留原地址。',
      '',
      '未内嵌内容：',
    ]);
    t.eq('linked-document groups keep the link path label', report.groups[2].pathLabel, '未内嵌链接：');
    t.eq('copied feedback uses the new path labels', [
      report.feedback.startsWith('单文件 HTML 导出未内嵌内容反馈'),
      report.feedback.includes('【未能内嵌的图片】\n原因：导出时无法读取或内嵌这些图片。\n建议：请检查图片地址是否可以访问；继续导出会跳过这些图片并保留原地址。\n未内嵌内容：\n- assets/arch.png'),
      report.feedback.includes('未内嵌链接：\n- guide/missing.md'),
      report.feedback.includes('未内嵌汇总：2 张图片、1 个脚本、1 篇链接文档'),
    ], [true, true, true, true]);

    const media = pure.createExportIssues();
    pure.recordResourceFailure(media, 'media', 'media/demo.mp4');
    pure.recordResourceFailure(media, 'embed', 'sub/child.md');
    pure.recordResourceFailure(media, 'style', 'styles/custom.css');
    pure.recordResourceFailure(media, 'font', 'roboto-latin-wght-normal.woff2');
    const mediaReport = pure.exportIssuesMessage(media, 50 * 1024 * 1024, 200, 16);
    t.eq('media and iframe share one group and summary wording avoids calling iframe audio/video', [
      mediaReport.subtitle,
      mediaReport.groups.map((group) => group.label),
      mediaReport.groups[1].paths,
    ], [
      '有 1 项样式资源、2 个媒体或嵌入内容、1 个字体资源未内嵌。',
      ['未能内嵌的样式资源', '无法离线内嵌的媒体或 iframe', '未能内嵌的字体'],
      ['media/demo.mp4', 'sub/child.md'],
    ]);
    t.eq('media/iframe and font help copy matches the approved text', [
      mediaReport.groups[1].reason,
      mediaReport.groups[1].advice,
      mediaReport.groups[2].reason,
      mediaReport.groups[2].advice,
    ], [
      '音视频、iframe、frame、object、embed 等外部内容无法在单文件 HTML 中离线内嵌。',
      '请改为普通链接或移除后重试；继续导出会保留原地址。',
      '导出时无法读取或内嵌正文所需的字体。',
      '请检查字体资源是否可以访问；继续导出会改用系统字体显示。',
    ]);
    t.eq('audio/video-only summaries keep the original wording', pure.exportIssuesMessage(
      Object.assign(pure.createExportIssues(), { media: 2 }), 50 * 1024 * 1024, 200, 16,
    ).subtitle, '有 2 个音视频未内嵌。');

    const budgeted = pure.createExportIssues();
    pure.recordResourceFailure(budgeted, 'image', 'pic.png', { budget: true });
    budgeted.budgetExceeded = true;
    const budgetReport = pure.exportIssuesMessage(budgeted, 1, 200, 16);
    t.eq('budget-caused resources are attributed to the budget group only', [
      budgetReport.subtitle,
      budgetReport.groups.map((group) => `${group.label}（${group.count}）`),
      budgetReport.groups[0].paths,
      budgetReport.groups[0].pathLabel,
      budgetReport.groups[0].hint,
    ], [
      '有 1 张图片未内嵌（超出导出大小上限）。',
      ['部分资源超出导出资源上限（1）'],
      ['pic.png'],
      '未内嵌内容：',
      '导出资源上限：当前 1 B（可在设置页「导出」分组调整）',
    ]);
    t.eq('budgeted feedback lists the resource under the content label', budgetReport.feedback.includes('未内嵌内容：\n- pic.png'), true);

    const budgetLink = pure.createExportIssues();
    pure.recordLinkIssue(budgetLink, { path: '/chain2.md', reason: 'budget' });
    budgetLink.budgetExceeded = true;
    const budgetLinkReport = pure.exportIssuesMessage(budgetLink, 1, 200, 16);
    t.eq('budget-caused linked documents stay in the link budget group', [
      budgetLinkReport.groups.map((group) => `${group.label}（${group.count}）`),
      budgetLinkReport.groups[0].pathLabel,
    ], [['超出导出资源上限（1）'], '未内嵌链接：']);

    const pageLimit = pure.createExportIssues();
    pure.recordLinkIssue(pageLimit, { path: '/chain3.md', reason: 'page-limit' });
    pageLimit.limitReached = true;
    const pageLimitReport = pure.exportIssuesMessage(pageLimit, 50 * 1024 * 1024, 1, 16);
    t.eq('page-limit report keeps the existing group copy, hint and reason', [
      pageLimitReport.subtitle,
      pageLimitReport.groups[0].label,
      pageLimitReport.groups[0].hint,
      pageLimitReport.feedback.includes('未内嵌链接：\n- /chain3.md'),
    ], [
      '有 1 篇链接文档未内嵌（超过链接文档页数或深度限制）。',
      '超过单文件页数上限',
      '导出最大页数：当前 1（可在设置页「导出」分组调整）',
      true,
    ]);
  } finally {
    globalThis.window = originalWindow;
  }
}

/** Pure link classification/key normalization: shared contract and page mapping. */
export function assertExportLinksPure(t, pure) {
  const originalWindow = globalThis.window;
  globalThis.window = { location: { origin: 'http://site.invalid', pathname: '/doc.md' } };
  try {
    t.eq('doc keys normalize percent-encoding and a leading slash', [
      pure.normalizeDocKey('/docs/%E4%B8%AD.md'),
      pure.normalizeDocKey('docs/a.md'),
      pure.normalizeDocKey('/bad/%E0%A4%A'),
    ], ['/docs/中.md', '/docs/a.md', '/bad/%E0%A4%A']);
    t.eq('doc kinds follow the shared extension contract', [
      pure.docKindFromPath('/a.md'),
      pure.docKindFromPath('/a.MARKDOWN'),
      pure.docKindFromPath('/a.html'),
      pure.docKindFromPath('/a.HTM'),
      pure.docKindFromPath('/a.txt'),
    ], ['markdown', 'markdown', 'html', 'html', null]);
    t.eq('page hashes encode fragments and preserve anchors', [
      pure.pageHash(1), pure.pageHash(2, 'details'), pure.pageHash(2, 'a b'), pure.pageHash(2, '%E4%B8%AD'),
    ], ['#p1', '#p2-details', '#p2-a%20b', '#p2-%E4%B8%AD']);
    const short = pure.parseDocLink('guide.md', 'http://site.invalid/sub/doc.md');
    t.eq('same-origin document links classify with normalized keys',
      [short.kind, short.key, short.docKind, short.fragment], ['doc', '/sub/guide.md', 'markdown', '']);
    const anchored = pure.parseDocLink('guide.md#a%20b', 'http://site.invalid/sub/doc.md');
    t.eq('document fragments are kept for page-hash mapping',
      [anchored.fragment, pure.pageHash(3, anchored.fragment || '')], ['a%20b', '#p3-a%20b']);
    const dir = pure.parseDocLink('sub', 'http://site.invalid/doc.md');
    const dirSlash = pure.parseDocLink('sub/', 'http://site.invalid/doc.md');
    t.eq('extensionless and trailing-slash links share one directory key',
      [dir.kind, dir.key, dirSlash.kind, dirSlash.key], ['directory', '/sub/', 'directory', '/sub/']);
    t.eq('root link is not followed as a directory', pure.parseDocLink('/', 'http://site.invalid/doc.md').kind, 'url');
    t.eq('internal query markers stay external URLs',
      ['?raw=1', '?download=1', '?view=1', '?__mirador=export'].map((query) => pure.parseDocLink(`guide.md${query}`, 'http://site.invalid/doc.md').kind),
      ['url', 'url', 'url', 'url']);
    t.eq('external and non-http links keep browser semantics', [
      pure.parseDocLink('https://example.com/x', 'http://site.invalid/doc.md').kind,
      pure.parseDocLink('mailto:a@b.c', 'http://site.invalid/doc.md').kind,
    ], ['url', 'keep']);
  } finally {
    globalThis.window = originalWindow;
  }
}