// MED-01: media recognition, raw bytes, MIME and security boundaries.
//
// Real binary + real HTTP + real Chrome. Fixture: MED-01/root with real image,
// audio and video samples; the dynamic ZIP is created in temp.
import { withServer } from '../../support/harness.mjs';
import {
  fetchBytes, fetchHtml, fixtureBytes, islandTokens, navigate, openRow, parseDirRows,
  realClick, VIEWPORT, waitClosed, waitMediaMounted, waitOpen, waitSettled, viewerState,
} from './_preview-helpers.mjs';

const SVG_CSP = 'sandbox allow-top-navigation-by-user-activation';

const IMAGE_MEDIA = [
  ['pixel.png', 'image'], ['sample.gif', 'image'], ['sample.jpg', 'image'],
  ['sample.jpeg', 'image'], ['sample.webp', 'image'], ['sample.avif', 'image'],
  ['sample.bmp', 'image'], ['sample.ico', 'image'], ['sample.svg', 'image'],
  ['evil.svg', 'image'], ['fake.png', 'image'], ['UPPER.PNG', 'image'],
  ['Mixed.JpG', 'image'], ['A&B 图.png', 'image'],
];
const VIDEO_MEDIA = [
  ['clip.mp4', 'video'], ['clip.m4v', 'video'], ['clip.webm', 'video'],
  ['clip.ogv', 'video'], ['clip.mov', 'video'], ['UPPER.MP4', 'video'],
  ['textlike.mp4', 'video'],
];
const AUDIO_MEDIA = [
  ['tone.mp3', 'audio'], ['tone.wav', 'audio'], ['tone.ogg', 'audio'],
  ['tone.oga', 'audio'], ['tone.flac', 'audio'], ['tone.m4a', 'audio'],
  ['tone.aac', 'audio'], ['tone.opus', 'audio'], ['Mixed.WaV', 'audio'],
];
const MEDIA_FILES = [...IMAGE_MEDIA, ...VIDEO_MEDIA, ...AUDIO_MEDIA];
const NON_MEDIA = ['sample.pdf', 'embed.xhtml', 'notes.txt', 'readme.md', 'big.md', 'big.txt', 'svg-embed.md', 'bundle.zip'];

// Binary-class extensions with image/audio/video MIME guesses: viewer entries
// marked `unsupported`; their class, icon, MIME and raw bytes stay unchanged.
const UNSUPPORTED = [
  ['book.m4b', 'audio/m4b', 'audio'],
  ['clip.avi', 'video/x-msvideo', 'video'],
  ['clip.mkv', 'video/x-matroska', 'video'],
  ['photo.heic', 'image/heic', 'image'],
  ['scan.tif', 'image/tiff', 'image'],
  ['tone.wma', 'audio/x-ms-wma', 'audio'],
];

const MIME_BY_FILE = [
  ['pixel.png', 'image/png'], ['sample.gif', 'image/gif'], ['sample.jpg', 'image/jpeg'],
  ['sample.jpeg', 'image/jpeg'], ['sample.webp', 'image/webp'], ['sample.avif', 'image/avif'],
  ['sample.bmp', 'image/bmp'], ['sample.ico', 'image/x-icon'], ['sample.svg', 'image/svg+xml'],
  ['evil.svg', 'image/svg+xml'], ['clip.mp4', 'video/mp4'], ['clip.m4v', 'video/x-m4v'],
  ['clip.webm', 'video/webm'], ['clip.ogv', 'video/ogg'], ['clip.mov', 'video/quicktime'],
  ['tone.mp3', 'audio/mpeg'], ['tone.wav', 'audio/wav'], ['tone.ogg', 'audio/ogg'],
  ['tone.oga', 'audio/ogg'], ['tone.flac', 'audio/flac'], ['tone.m4a', 'audio/m4a'],
  ['tone.aac', 'audio/aac'], ['tone.opus', 'audio/ogg'], ['sample.pdf', 'application/pdf'],
  ['UPPER.PNG', 'image/png'], ['Mixed.JpG', 'image/jpeg'], ['UPPER.MP4', 'video/mp4'],
  ['Mixed.WaV', 'audio/wav'], ['fake.png', 'image/png'],
];

const sameBytes = (left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)) === 0;

export async function runMed01(t, ctx) {
  const root = ctx.fixtureRoot;

  // -------------------------------------------------------------------------
  // Main origin: rows, raw bytes, headers, SVG CSP, archive, Range.
  // -------------------------------------------------------------------------
  await withServer({ root, noSettings: true }, async (server) => {
    const dir = await fetchHtml(`${server.url}/`);
    t.eq('MED-01 directory answers 200 HTML', dir.status === 200 && (dir.headers.get('content-type') || '').startsWith('text/html'), true);
    const dirIslands = islandTokens(dir.text);
    t.eq('MED-01 directory page mounts dirrows/dirzip islands without document, source or media islands',
      [['dirrows', 'dirzip'].every((name) => dirIslands.includes(name)),
        ['toc', 'filetools', 'source', 'minimap', 'media'].every((name) => !dirIslands.includes(name))],
      [true, true]);
    const rows = parseDirRows(dir.text);
    const byFile = new Map(rows.map((row) => [row['data-file'], row]));
    const mediaRows = rows.filter((row) => row['data-media']);

    for (const [file, kind] of MEDIA_FILES) {
      const row = byFile.get(file);
      const expectedSrc = file === 'A&B 图.png' ? '/A&B%20%E5%9B%BE.png' : `/${file}`;
      t.eq(`MED-01 row ${file} is marked data-media=${kind}`, row?.['data-media'], kind);
      t.eq(`MED-01 row ${file} carries its own src`, row?.['data-media-src'], expectedSrc);
      t.eq(`MED-01 row ${file} carries its display name`, row?.['data-media-name'], file);
    }
    for (const file of NON_MEDIA) {
      const row = byFile.get(file);
      t.eq(`MED-01 row ${file} is not a media row`, row && row['data-media'] === undefined, Boolean(row));
    }
    t.eq('MED-01 media rows are exactly the 30 expected files', mediaRows.length, MEDIA_FILES.length);
    t.eq('MED-01 .svg is an image row', byFile.get('sample.svg')?.['data-media'], 'image');
    t.eq('MED-01 PDF is not a media row', byFile.get('sample.pdf')?.['data-media'] ?? null, null);
    t.eq('MED-01 .xhtml is not a media row', byFile.get('embed.xhtml')?.['data-media'] ?? null, null);
    t.includes('MED-01 .xhtml keeps the source entry', dir.text, 'data-file="embed.xhtml"');
    const xAt = dir.text.indexOf('data-file="embed.xhtml"');
    const nextRow = dir.text.indexOf('data-file="', xAt + 10);
    const xhtmlChunk = dir.text.slice(xAt, nextRow > 0 ? nextRow : dir.text.length);
    t.includes('MED-01 .xhtml row includes ?raw=1', xhtmlChunk, '?raw=1');
    t.eq('MED-01 only the xhtml row exposes a source entry', (dir.text.match(/\?raw=1/g) || []).length, 1);
    for (const [file] of MEDIA_FILES) {
      const at = dir.text.indexOf(`data-file="${file.replace('&', '&amp;')}"`);
      if (at < 0) continue;
      const chunk = dir.text.slice(at, at + 900);
      const tagEnd = chunk.indexOf('</div>');
      t.excludes(`MED-01 media row ${file} has no source entry`, tagEnd > 0 ? chunk.slice(0, tagEnd) : chunk, '?raw=1');
    }
    // Special characters: name is HTML-escaped, src segments are percent-encoded.
    t.includes('MED-01 special name is HTML-escaped', dir.text, 'data-media-name="A&amp;B 图.png"');
    t.includes('MED-01 special src encodes space and CJK but not &', dir.text, 'data-media-src="/A&amp;B%20%E5%9B%BE.png"');
    t.eq('MED-01 special row decodes back to its real name', byFile.get('A&B 图.png')?.['data-media-name'], 'A&B 图.png');

    // Unsupported viewer entries live in `unsupported/` so the root media-row
    // count stays unchanged. Rows/nav mark `unsupported`; icons, class, MIME,
    // raw bytes, download and security headers are untouched.
    const unsupportedDir = await fetchHtml(`${server.url}/unsupported/`);
    t.eq('MED-01 unsupported directory answers 200 HTML', unsupportedDir.status === 200 && (unsupportedDir.headers.get('content-type') || '').startsWith('text/html'), true);
    const unsupportedRows = parseDirRows(unsupportedDir.text);
    const unsupportedByFile = new Map(unsupportedRows.map((row) => [row['data-file'], row]));
    const unsupportedMediaRows = unsupportedRows.filter((row) => row['data-media']);
    t.eq('MED-01 unsupported directory media rows are the six media-class files in display order',
      unsupportedMediaRows.map((row) => row['data-file']), UNSUPPORTED.map(([file]) => file));
    for (const [file, mime, icon] of UNSUPPORTED) {
      const row = unsupportedByFile.get(file);
      t.eq(`MED-01 unsupported row ${file} is marked data-media=unsupported`, row?.['data-media'], 'unsupported');
      t.eq(`MED-01 unsupported row ${file} carries its own src/name/kind`,
        [row?.['data-media-src'], row?.['data-media-name'], row?.['data-kind']],
        [`/unsupported/${file}`, file, 'file']);
      const at = unsupportedDir.text.indexOf(`data-file="${file}"`);
      const nextAt = unsupportedDir.text.indexOf('<div class="dir-row" ', at + 10);
      const chunk = unsupportedDir.text.slice(at, nextAt > 0 ? nextAt : unsupportedDir.text.length);
      t.eq(`MED-01 unsupported row ${file} keeps its file icon, download and no source entry`,
        [chunk.includes(`file-type-icon-${icon}`), chunk.includes(`href="/unsupported/${file}?download=1"`), chunk.includes('?raw=1')],
        [true, true, false]);
      const expected = await fixtureBytes(root, `unsupported/${file}`);
      const reply = await fetchBytes(`${server.url}/unsupported/${file}`);
      t.eq(`MED-01 unsupported ${file} still serves ${mime} raw bytes`,
        [reply.status, reply.headers.get('content-type'), sameBytes(reply.bytes, expected)], [200, mime, true]);
      t.eq(`MED-01 unsupported ${file} keeps inline/no-charset/no-store/no-range headers`,
        [reply.headers.get('content-disposition'), /charset/i.test(reply.headers.get('content-type') || ''), reply.headers.get('cache-control'), reply.headers.get('accept-ranges')],
        [null, false, 'no-store', null]);
      const dl = await fetchBytes(`${server.url}/unsupported/${file}?download=1`);
      t.eq(`MED-01 unsupported ${file} download keeps attachment, MIME and bytes`,
        [dl.status, dl.headers.get('content-type'), (dl.headers.get('content-disposition') || '').startsWith('attachment;'), sameBytes(dl.bytes, expected)],
        [200, mime, true, true]);
    }
    for (const file of ['notes.txt', 'sample.pdf', 'note.ts', 'note.mts']) {
      t.eq(`MED-01 non-media ${file} has no data-media`, unsupportedByFile.get(file)?.['data-media'] ?? null, null);
    }
    t.eq('MED-01 unsupported PDF stays non-media and application/pdf',
      [unsupportedByFile.get('sample.pdf')?.['data-media'] ?? null, (await fetchBytes(`${server.url}/unsupported/sample.pdf`)).headers.get('content-type')],
      [null, 'application/pdf']);
    for (const file of ['note.ts', 'note.mts']) {
      const reply = await fetchHtml(`${server.url}/unsupported/${file}`);
      t.eq(`MED-01 ${file} stays a non-media text source page (mime_guess video is ignored for Text)`,
        [reply.status, (reply.headers.get('content-type') || '').startsWith('text/html'), reply.text.includes('source-wrap')], [200, true, true]);
    }
    const navReply = await fetchBytes(`${server.url}/_nav?__mirador=nav`);
    const nav = JSON.parse(Buffer.from(navReply.bytes).toString('utf8'));
    const unsupportedDirNode = nav.tree?.find((node) => node.name === 'unsupported');
    t.eq('MED-01 nav preloads the unsupported directory children',
      unsupportedDirNode?.type === 'dir' && Array.isArray(unsupportedDirNode.children), true);
    const navByFile = new Map((unsupportedDirNode?.children || []).map((node) => [node.name, node]));
    for (const [file] of UNSUPPORTED) {
      const node = navByFile.get(file);
      t.eq(`MED-01 nav ${file} keeps binary kind, marks unsupported media and adds no loading scene`,
        { fileKind: node?.file_kind, media: node?.media ?? null, scene: node?.loading_scene ?? null },
        { fileKind: 'binary', media: 'unsupported', scene: null });
    }
    for (const [file, kind, scene] of [['notes.txt', 'text', 'preview'], ['sample.pdf', 'pdf', 'preview'], ['note.ts', 'text', 'preview'], ['note.mts', 'text', 'preview']]) {
      const node = navByFile.get(file);
      t.eq(`MED-01 nav non-media ${file} keeps its kind/scene and omits media`,
        { fileKind: node?.file_kind, media: node?.media ?? null, scene: node?.loading_scene ?? null },
        { fileKind: kind, media: null, scene });
    }

    // Raw bytes and extension MIME: no sniffing, no transcoding, no charset.
    for (const [file, mime] of MIME_BY_FILE) {
      const expected = await fixtureBytes(root, file === 'A&B 图.png' ? 'A&B 图.png' : file);
      const url = `${server.url}/${encodeURIComponent(file)}`;
      const reply = await fetchBytes(url);
      t.eq(`MED-01 GET ${file} status`, reply.status, 200);
      t.eq(`MED-01 GET ${file} content-type ${mime}`, reply.headers.get('content-type'), mime);
      t.eq(`MED-01 GET ${file} has no charset`, /charset/i.test(reply.headers.get('content-type') || ''), false);
      t.eq(`MED-01 GET ${file} bytes are untouched`, sameBytes(reply.bytes, expected), true);
      t.eq(`MED-01 GET ${file} is inline`, reply.headers.get('content-disposition'), null);
      t.eq(`MED-01 GET ${file} does not redirect`, reply.headers.get('location'), null);
      t.eq(`MED-01 GET ${file} is no-store/nosniff`, reply.headers.get('cache-control') === 'no-store' && reply.headers.get('x-content-type-options') === 'nosniff', true);
      t.eq(`MED-01 GET ${file} advertises no Accept-Ranges`, reply.headers.get('accept-ranges'), null);
    }
    // Image bytes that look like text still go out raw under the image MIME.
    const fakePng = await fetchBytes(`${server.url}/fake.png`);
    t.eq('MED-01 text-like .png stays image/png original bytes', fakePng.headers.get('content-type') === 'image/png' && sameBytes(fakePng.bytes, await fixtureBytes(root, 'fake.png')), true);
    // Audio/video extensions are forced binary by extension: text-looking bytes
    // are served as raw media bytes with the media MIME, never a source page.
    const textlike = await fetchBytes(`${server.url}/textlike.mp4`);
    t.eq('MED-01 text-like .mp4 is served as raw video bytes', [
      textlike.status,
      textlike.headers.get('content-type'),
      sameBytes(textlike.bytes, await fixtureBytes(root, 'textlike.mp4')),
    ], [200, 'video/mp4', true]);

    // HEAD keeps length/type but drops the body.
    const pixelBytes = await fixtureBytes(root, 'pixel.png');
    const head = await fetchBytes(`${server.url}/pixel.png`, { method: 'HEAD' });
    t.eq('MED-01 HEAD pixel status', head.status, 200);
    t.eq('MED-01 HEAD pixel content-type', head.headers.get('content-type'), 'image/png');
    t.eq('MED-01 HEAD pixel content-length matches file size', head.headers.get('content-length'), String(pixelBytes.length));
    t.eq('MED-01 HEAD pixel body is empty', head.bytes.length, 0);
    t.eq('MED-01 HEAD pixel is inline', head.headers.get('content-disposition'), null);

    // ?download=1 forces attachment while keeping MIME and original bytes.
    for (const [file, mime] of [['pixel.png', 'image/png'], ['clip.mp4', 'video/mp4'], ['tone.wav', 'audio/wav']]) {
      const expected = await fixtureBytes(root, file);
      const dl = await fetchBytes(`${server.url}/${file}?download=1`);
      t.eq(`MED-01 download ${file} status`, dl.status, 200);
      t.eq(`MED-01 download ${file} MIME unchanged`, dl.headers.get('content-type'), mime);
      t.includes(`MED-01 download ${file} is attachment`, dl.headers.get('content-disposition') || '', 'attachment;');
      t.includes(`MED-01 download ${file} keeps filename`, dl.headers.get('content-disposition') || '', file);
      t.eq(`MED-01 download ${file} bytes unchanged`, sameBytes(dl.bytes, expected), true);
      t.eq(`MED-01 download ${file} has no charset`, /charset/i.test(dl.headers.get('content-type') || ''), false);
    }

    // SVG direct open: sandbox CSP, original bytes, ?download=1 keeps CSP too.
    const evil = await fetchHtml(`${server.url}/evil.svg`);
    t.eq('MED-01 SVG direct status', evil.status, 200);
    t.eq('MED-01 SVG direct MIME', evil.headers.get('content-type'), 'image/svg+xml');
    t.eq('MED-01 SVG direct CSP is sandbox only', evil.headers.get('content-security-policy'), SVG_CSP);
    t.includes('MED-01 SVG bytes keep their script', evil.text, '<script>');
    const evilDownload = await fetchBytes(`${server.url}/evil.svg?download=1`);
    t.includes('MED-01 SVG download is attachment', evilDownload.headers.get('content-disposition') || '', 'attachment;');
    t.eq('MED-01 SVG download keeps sandbox CSP', evilDownload.headers.get('content-security-policy'), SVG_CSP);
    t.eq('MED-01 SVG download keeps MIME', evilDownload.headers.get('content-type'), 'image/svg+xml');
    t.eq('MED-01 SVG download bytes unchanged', sameBytes(evilDownload.bytes, await fixtureBytes(root, 'evil.svg')), true);
    const svgEmbed = await fetchHtml(`${server.url}/svg-embed.md`);
    t.eq('MED-01 SVG embed markdown page status', svgEmbed.status, 200);
    t.eq('MED-01 markdown page manifest never lists media', islandTokens(svgEmbed.text).includes('media'), false);
    t.eq('MED-01 markdown page manifest keeps appearance/nav and document islands', ['appearance', 'nav', 'toc', 'export'].every((name) => islandTokens(svgEmbed.text).includes(name)), true);
    const pageCsp = svgEmbed.headers.get('content-security-policy') || '';
    t.eq('MED-01 embed page CSP allows self/data https images and media',
      pageCsp.includes("img-src 'self' https: data:") && pageCsp.includes("media-src 'self' https: data:"), true);
    t.includes('MED-01 embed page loads SVG through <img>', svgEmbed.text, '<img src="/evil.svg"');
    t.excludes('MED-01 embed page does not inline SVG script', svgEmbed.text, 'document.documentElement.dataset.x');

    // Accept: */* and Range current boundary.
    const star = await fetchBytes(`${server.url}/pixel.png`, { headers: { accept: '*/*' } });
    t.eq('MED-01 Accept:*/* returns original image bytes', star.status === 200 && sameBytes(star.bytes, pixelBytes) && star.headers.get('content-type') === 'image/png', true);
    const range = await fetchBytes(`${server.url}/pixel.png`, { headers: { range: 'bytes=0-9' } });
    t.eq('MED-01 Range currently returns 200 (not 206)', range.status, 200);
    t.eq('MED-01 Range returns the full body', sameBytes(range.bytes, pixelBytes), true);
    t.eq('MED-01 Range response has no Content-Range', range.headers.get('content-range'), null);
    t.eq('MED-01 no Accept-Ranges header', range.headers.get('accept-ranges'), null);
    const rangeVideo = await fetchBytes(`${server.url}/clip.mp4`, { headers: { range: 'bytes=0-99' } });
    t.eq('MED-01 Range on video also returns full 200 bytes', rangeVideo.status === 200 && sameBytes(rangeVideo.bytes, await fixtureBytes(root, 'clip.mp4')), true);

    // Archive: media rows inside a ZIP and raw inner bytes.
    const archive = await fetchHtml(`${server.url}/bundle.zip/`);
    t.eq('MED-01 archive inner directory status', archive.status, 200);
    const archiveRows = parseDirRows(archive.text);
    const innerPixel = archiveRows.find((row) => row['data-file'] === 'pixel.png');
    const innerTone = archiveRows.find((row) => row['data-file'] === 'tone.wav');
    t.eq('MED-01 archive image row kind', innerPixel?.['data-media'], 'image');
    t.eq('MED-01 archive image row src', innerPixel?.['data-media-src'], '/bundle.zip/pixel.png');
    t.eq('MED-01 archive audio row kind', innerTone?.['data-media'], 'audio');
    t.eq('MED-01 archive audio row src', innerTone?.['data-media-src'], '/bundle.zip/tone.wav');
    const innerRaw = await fetchBytes(`${server.url}/bundle.zip/pixel.png`);
    t.eq('MED-01 archive inner bytes and MIME',
      innerRaw.status === 200 && innerRaw.headers.get('content-type') === 'image/png' && sameBytes(innerRaw.bytes, pixelBytes), true);

    // Browser: SVG direct sandbox, <img> embed, archive media viewer.
    await ctx.withPage(async (page) => {
      await page.setViewport(VIEWPORT.width, VIEWPORT.height);
      await navigate(page, `${server.url}/evil.svg`, '/evil.svg');
      const directSvg = await page.evaluate(`({ type: document.contentType, x: document.documentElement.dataset.x ?? null, scripts: document.querySelectorAll('script').length })`);
      t.eq('MED-01 browser direct SVG is an image document', directSvg.type, 'image/svg+xml');
      t.eq('MED-01 browser direct SVG keeps its script element', directSvg.scripts >= 1, true);
      t.eq('MED-01 browser direct SVG script is blocked by sandbox CSP', directSvg.x, null);

      await navigate(page, `${server.url}/svg-embed.md`, '/svg-embed.md');
      await waitMediaMounted(page);
      const embedLoaded = await page.waitFor(`(() => { const img = document.querySelector('.markdown-body img[src="/evil.svg"]'); return !!img && img.complete && img.naturalWidth > 0; })()`, 4000);
      t.eq('MED-01 browser <img> embed of sandboxed SVG loads', embedLoaded, true);
      t.eq('MED-01 browser embedded SVG script does not run in the page', await page.evaluate(`document.documentElement.dataset.x ?? null`), null);
      await realClick(page, '.markdown-body img[src="/evil.svg"]');
      t.eq('MED-01 browser clicking embedded SVG opens the media viewer', await waitOpen(page), true);
      await waitSettled(page);
      const svgView = await viewerState(page);
      t.eq('MED-01 browser viewer shows the embedded SVG image', svgView.name === 'evil svg' && svgView.image?.src === '/evil.svg' && svgView.image?.naturalWidth > 0, true);
      await pressEscapeKey(page);
      t.eq('MED-01 browser closes embedded SVG viewer', await waitClosed(page), true);

      await navigate(page, `${server.url}/bundle.zip/`, '/bundle.zip/');
      await waitMediaMounted(page);
      await openRow(page, '/bundle.zip/pixel.png');
      await waitSettled(page);
      const archiveView = await viewerState(page);
      t.eq('MED-01 browser archive media opens from the virtual directory', archiveView.open && archiveView.name === 'pixel.png' && archiveView.image?.naturalWidth === 64, true);
      t.eq('MED-01 browser archive viewer starts at 1 / 2 with the inner audio row in the playlist', archiveView.count, '1 / 2');
      await pressEscapeKey(page);
      t.eq('MED-01 browser closes archive viewer', await waitClosed(page), true);

      await navigate(page, `${server.url}/pixel.png`, '/pixel.png');
      const directMedia = await page.evaluate(`({ type: document.contentType, images: document.images.length, width: document.images[0]?.naturalWidth ?? 0 })`);
      t.eq('MED-01 browser media opens directly as image', directMedia.type === 'image/png' && directMedia.images >= 1 && directMedia.width === 64, true);
    });
  });

  // -------------------------------------------------------------------------
  // --max-preview: media bypasses the light-source path entirely.
  // -------------------------------------------------------------------------
  await withServer({ root, extraArgs: ['--max-preview', '64'], noSettings: true }, async (server) => {
    for (const file of ['big.md', 'big.txt']) {
      const res = await fetchHtml(`${server.url}/${file}`);
      t.eq(`MED-01 max-preview ${file} switches to lightweight source`, res.headers.get('content-type'), 'text/html; charset=utf-8');
      t.includes(`MED-01 max-preview ${file} marks source-lite`, res.text, 'data-source-lite="1"');
      t.includes(`MED-01 max-preview ${file} shows the lite notice`, res.text, '轻量源码模式');
    }
    for (const [file, mime] of [['pixel.png', 'image/png'], ['sample.bmp', 'image/bmp'], ['clip.mp4', 'video/mp4'], ['tone.wav', 'audio/wav']]) {
      const expected = await fixtureBytes(root, file);
      const res = await fetchBytes(`${server.url}/${file}`);
      t.eq(`MED-01 max-preview ${file} stays raw media`, res.status === 200 && sameBytes(res.bytes, expected) && res.headers.get('content-type') === mime, true);
      t.eq(`MED-01 max-preview ${file} stays inline`, res.headers.get('content-disposition'), null);
      const text = res.bytes.toString('utf8');
      t.excludes(`MED-01 max-preview ${file} never enters lite mode`, text, 'data-source-lite');
      t.excludes(`MED-01 max-preview ${file} never shows a source page`, text, '轻量源码模式');
    }
    const dl = await fetchBytes(`${server.url}/sample.bmp?download=1`);
    t.includes('MED-01 max-preview media download still attachment', dl.headers.get('content-disposition') || '', 'attachment;');
  });

}

async function pressEscapeKey(page) {
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
}
