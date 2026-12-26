// SEC-06 integration scenario: HTML/XHTML top-level documents on the main
// origin, source/download, archives/EPUB and same-origin script execution.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readRuntimeRecords, startServer } from '../../support/harness.mjs';
import { get, hasHeader, header } from './_http-helpers.mjs';

const SVG_CSP = 'sandbox allow-top-navigation-by-user-activation';

export async function runSec06(t, ctx) {
  const root = ctx.fixtureRoot;
  // Hidden files and tooling caches are generated in the temp copy: the main
  // origin serves them like any other file (there is no second origin hiding
  // them), and archive virtual paths follow the same rules.
  await mkdir(join(root, '.git'), { recursive: true });
  await writeFile(join(root, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n');
  await writeFile(join(root, '.hidden', 'extra.txt'), 'extra hidden root file\n');
  await mkdir(join(root, 'node_modules'), { recursive: true });
  await writeFile(join(root, 'node_modules', 'pkg.js'), 'module.exports = 1;\n');
  await mkdir(join(root, '__pycache__'), { recursive: true });
  await writeFile(join(root, '__pycache__', 'cached.pyc'), 'compiled\n');
  await mkdir(join(root, 'visible'), { recursive: true });
  await writeFile(join(root, 'visible', 'nested.txt'), 'visible nested file\n');

  const server = await startServer({ root, noSettings: true });
  try {
    const indexBytes = await readFile(join(root, 'index.html'));
    const raw = await get(server.port, '/index.html', { headers: { Accept: 'text/html' } });
    t.eq('SEC-06 html returns 200', raw.status, 200);
    t.eq('SEC-06 html MIME has no charset', header(raw.headers, 'content-type'), 'text/html');
    t.eq('SEC-06 html has no CSP', hasHeader(raw.headers, 'content-security-policy'), false);
    t.eq('SEC-06 html has no disposition', hasHeader(raw.headers, 'content-disposition'), false);
    t.eq('SEC-06 html body is the original bytes', raw.body.equals(indexBytes), true);
    t.includes('SEC-06 html script present in body', raw.text, 'app.js');
    t.excludes('SEC-06 html has no mirador shell', raw.text, 'source-wrap');
    t.excludes('SEC-06 html has no mirador toolbar', raw.text, 'more-btn');
    t.eq('SEC-06 html has no Location redirect', hasHeader(raw.headers, 'location'), false);
    t.eq('SEC-06 html is no-store', header(raw.headers, 'cache-control'), 'no-store');
    t.eq('SEC-06 html is nosniff', header(raw.headers, 'x-content-type-options'), 'nosniff');

    const view = await get(server.port, '/index.html?view=1', { headers: { Accept: 'text/html' } });
    t.eq('SEC-06 ?view=1 has no separate semantics', view.status, 200);
    t.eq('SEC-06 ?view=1 stays raw html', view.body.equals(indexBytes), true);

    // Old one-shot open tokens no longer gate Markdown or HTML.
    const openedMd = await get(server.port, '/guide.md?open=deadbeef', { headers: { Accept: 'text/html' } });
    t.includes('SEC-06 Markdown renders regardless of open query', openedMd.text, 'class="markdown-body"');
    const openedHtml = await get(server.port, '/index.html?open=deadbeef', { headers: { Accept: 'text/html' } });
    t.eq('SEC-06 HTML is raw regardless of open query', openedHtml.body.equals(indexBytes), true);

    for (const [name, mime, needle] of [
      ['page.xhtml', 'application/xhtml+xml', 'xhtmlneedle'],
      ['page.xht', 'application/xhtml+xml', 'xhtneedle'],
      ['UPPER.HTML', 'text/html', 'Upper HTML'],
      ['UPPER.XHTML', 'application/xhtml+xml', 'upperxhtmlneedle'],
    ]) {
      const response = await get(server.port, `/${name}`, { headers: { Accept: 'text/html' } });
      t.eq(`SEC-06 ${name} status`, response.status, 200);
      t.eq(`SEC-06 ${name} MIME`, header(response.headers, 'content-type'), mime);
      t.eq(`SEC-06 ${name} has no CSP`, hasHeader(response.headers, 'content-security-policy'), false);
      t.includes(`SEC-06 ${name} raw content`, response.text, needle);
      t.excludes(`SEC-06 ${name} is not a source page`, response.text, 'source-wrap');
      t.eq(
        `SEC-06 ${name} matches disk bytes`,
        response.body.equals(await readFile(join(root, name))),
        true,
      );
    }

    const source = await get(server.port, '/index.html?raw=1', { headers: { Accept: 'text/html' } });
    t.eq('SEC-06 ?raw=1 returns the source page', source.status, 200);
    t.includes('SEC-06 raw source page keeps CSP', header(source.headers, 'content-security-policy') || '', "script-src 'nonce-");
    t.includes('SEC-06 raw source page is a source page', source.text, 'class="source-wrap"');
    t.includes('SEC-06 raw source page has line anchors', source.text, 'id="L1"');
    t.includes('SEC-06 raw source page preview points at same origin', source.text, 'href="/index.html"');
    t.includes('SEC-06 raw source page shows HTML kind', source.text, '>HTML<');
    t.excludes('SEC-06 raw source page has no iframe', source.text, '<iframe');
    const sourceXhtml = await get(server.port, '/page.xhtml?raw=1', { headers: { Accept: 'text/html' } });
    t.includes('SEC-06 xhtml source shows XHTML kind', sourceXhtml.text, '>XHTML<');
    t.includes('SEC-06 xhtml source preview points at same origin', sourceXhtml.text, 'href="/page.xhtml"');
    t.includes('SEC-06 xhtml source has line anchors', sourceXhtml.text, 'id="L1"');
    for (const path of ['/index.html?raw=1', '/page.xhtml?raw=1']) {
      const response = await get(server.port, path, { headers: { Accept: 'text/html' } });
      t.eq(`SEC-06 ${path} preview link stays relative`, /href="https?:\/\//.test(response.text), false);
    }

    const mf = await get(server.port, '/manifest.mf', { headers: { Accept: 'text/html' } });
    t.eq('SEC-06 .mf status', mf.status, 200);
    t.includes('SEC-06 .mf stays a source page', mf.text, 'class="source-wrap"');
    t.includes('SEC-06 .mf content', mf.text, 'Manifest-Version');
    t.excludes('SEC-06 .mf has no preview action', mf.text, 'data-tip="预览"');

    // Hidden paths and tooling dirs are ordinary files on the main origin.
    for (const path of ['/.hidden/inside.txt', '/.hidden/extra.txt', '/.git/config', '/node_modules/pkg.js', '/__pycache__/cached.pyc', '/visible/nested.txt']) {
      const response = await get(server.port, path, { headers: { Accept: 'text/html' } });
      t.eq(`SEC-06 main origin serves hidden ${path}`, response.status, 200);
    }

    const listing = await get(server.port, '/', { headers: { Accept: 'text/html' } });
    t.includes('SEC-06 dir html source entry', listing.text, 'href="/index.html?raw=1"');
    t.includes('SEC-06 dir xhtml source entry', listing.text, 'href="/page.xhtml?raw=1"');
    t.includes('SEC-06 dir xht source entry', listing.text, 'href="/page.xht?raw=1"');
    t.includes('SEC-06 dir html source label', listing.text, '查看 index.html 源码');
    t.excludes('SEC-06 dir mf has no source entry', listing.text, 'manifest.mf?raw=1');

    const searchHtml = await get(server.port, '/search?__mirador=search&q=HTML', { headers: { Accept: 'text/html' } });
    t.includes('SEC-06 html search hit opens raw source line', searchHtml.text, 'href="/index.html?raw=1#L');
    const searchXhtml = await get(server.port, '/search?__mirador=search&q=xhtmlneedle', { headers: { Accept: 'text/html' } });
    t.includes('SEC-06 xhtml search hit opens raw source line', searchXhtml.text, 'href="/page.xhtml?raw=1#L');

    for (const [name, mime] of [
      ['index.html', 'text/html'],
      ['page.xhtml', 'application/xhtml+xml'],
      ['page.xht', 'application/xhtml+xml'],
    ]) {
      const disk = await readFile(join(root, name));
      const downloaded = await get(server.port, `/${name}?download=1`, { headers: { Accept: 'text/html' } });
      t.eq(`SEC-06 ${name} download status`, downloaded.status, 200);
      t.eq(`SEC-06 ${name} download MIME has no charset`, header(downloaded.headers, 'content-type'), mime);
      t.eq(`SEC-06 ${name} download has no CSP`, hasHeader(downloaded.headers, 'content-security-policy'), false);
      t.eq(`SEC-06 ${name} download is no-store`, header(downloaded.headers, 'cache-control'), 'no-store');
      t.eq(`SEC-06 ${name} download is nosniff`, header(downloaded.headers, 'x-content-type-options'), 'nosniff');
      const disposition = header(downloaded.headers, 'content-disposition') || '';
      t.includes(`SEC-06 ${name} download is an attachment`, disposition, 'attachment');
      t.includes(`SEC-06 ${name} download keeps ASCII filename`, disposition, `filename="${name}"`);
      t.includes(`SEC-06 ${name} download carries RFC 5987 name`, disposition, "filename*=UTF-8''");
      t.eq(`SEC-06 ${name} download returns original bytes`, downloaded.body.equals(disk), true);
      const both = await get(server.port, `/${name}?raw=1&download=1`, { headers: { Accept: 'text/html' } });
      t.eq(`SEC-06 ${name} ?download=1 wins over ?raw=1`, both.body.equals(disk), true);
      t.includes(`SEC-06 ${name} ?download=1 wins attachment`, header(both.headers, 'content-disposition') || '', 'attachment');
      t.excludes(`SEC-06 ${name} ?download=1 wins no CSP`, header(both.headers, 'content-security-policy') || '', 'script-src');
    }

    // ---------------- archive / EPUB on the main origin ----------------
    const archiveHtml = await get(server.port, '/bundle.zip/docs/page.html', { headers: { Accept: 'text/html' } });
    t.eq('SEC-06 archive html raw', archiveHtml.status, 200);
    t.eq('SEC-06 archive html MIME', header(archiveHtml.headers, 'content-type'), 'text/html');
    t.eq('SEC-06 archive html has no CSP', hasHeader(archiveHtml.headers, 'content-security-policy'), false);
    t.includes('SEC-06 archive html content', archiveHtml.text, '<h1>Archive HTML</h1>');
    const archiveXhtml = await get(server.port, '/bundle.zip/docs/page.xhtml', { headers: { Accept: 'text/html' } });
    t.eq('SEC-06 archive xhtml MIME', header(archiveXhtml.headers, 'content-type'), 'application/xhtml+xml');
    t.includes('SEC-06 archive xhtml content', archiveXhtml.text, 'xhtmlzipneedle');
    const archiveSource = await get(server.port, '/bundle.zip/docs/page.html?raw=1', { headers: { Accept: 'text/html' } });
    t.includes('SEC-06 archive html raw=1 stays source page', archiveSource.text, 'class="source-wrap"');
    t.includes('SEC-06 archive html source preview points at archive path', archiveSource.text, 'href="/bundle.zip/docs/page.html"');
    const archiveDownload = await get(server.port, '/bundle.zip/docs/page.html?download=1', { headers: { Accept: 'text/html' } });
    t.includes('SEC-06 archive html download attachment', header(archiveDownload.headers, 'content-disposition') || '', 'attachment');
    t.eq('SEC-06 archive html download MIME', header(archiveDownload.headers, 'content-type'), 'text/html');
    const archiveMf = await get(server.port, '/bundle.zip/manifest.mf', { headers: { Accept: 'text/html' } });
    t.includes('SEC-06 archive mf stays source page', archiveMf.text, 'class="source-wrap"');
    const archiveSvg = await get(server.port, '/bundle.zip/docs/evil.svg', { headers: { Accept: 'text/html' } });
    t.eq('SEC-06 archive svg keeps sandbox CSP', header(archiveSvg.headers, 'content-security-policy'), SVG_CSP);

    const epub = await get(server.port, '/reader.epub', { headers: { Accept: 'text/html' } });
    t.eq('SEC-06 epub container redirects to archive listing', epub.status, 301);
    t.eq('SEC-06 epub listing location', header(epub.headers, 'location'), '/reader.epub/');
    const epubListing = await get(server.port, '/reader.epub/', { headers: { Accept: 'text/html' } });
    t.includes('SEC-06 epub listing has OEBPS', epubListing.text, 'href="/reader.epub/OEBPS/"');
    t.includes('SEC-06 epub listing is an archive container', epubListing.text, '下载压缩包');
    t.excludes('SEC-06 epub has no dedicated reader UI', epubListing.text, 'epub-reader');
    const chapter = await get(server.port, '/reader.epub/OEBPS/chapter1.xhtml', { headers: { Accept: 'text/html' } });
    t.eq('SEC-06 epub chapter raw status', chapter.status, 200);
    t.eq('SEC-06 epub chapter raw MIME', header(chapter.headers, 'content-type'), 'application/xhtml+xml');
    t.eq('SEC-06 epub chapter has no CSP', hasHeader(chapter.headers, 'content-security-policy'), false);
    t.includes('SEC-06 epub chapter raw content', chapter.text, 'xhtmlneedle');
    t.excludes('SEC-06 epub chapter is not a reader page', chapter.text, 'source-wrap');
    const chapterSource = await get(server.port, '/reader.epub/OEBPS/chapter1.xhtml?raw=1', { headers: { Accept: 'text/html' } });
    t.includes('SEC-06 epub chapter raw=1 source page', chapterSource.text, 'class="source-wrap"');

    // Encrypted archive entries need a same-origin unlock; the main origin
    // answers 403 with the unlock hint instead of redirecting anywhere.
    for (const path of ['/locked.zip/', '/locked.zip/secret.txt']) {
      const locked = await get(server.port, path, { headers: { Accept: 'text/html' } });
      t.eq(`SEC-06 encrypted archive asks for the password: ${path}`, locked.status, 200);
      t.includes(`SEC-06 encrypted archive renders the unlock dialog: ${path}`, locked.text, 'id="archive-unlock-dialog"');
      t.excludes(`SEC-06 encrypted archive leaks no payload: ${path}`, locked.text, 'secret payload');
    }

    // The runtime record carries no second HTML origin anymore.
    const records = await readRuntimeRecords(server.configDir);
    const record = records.find((entry) => entry.main_port === server.port);
    t.eq('SEC-06 runtime record has no html_port', record?.html_port ?? null, null);

    // ---------------- browser: same-origin documents execute ----------------
    const page = await ctx.browser.openPage();
    try {
      await page.goto(`${server.url}/index.html`);
      t.eq('SEC-06 browser html executes module', await page.waitFor(`document.getElementById('module')?.textContent === 'module: ok'`, 6000), true);
      t.eq('SEC-06 browser html storage works', await page.waitFor(`document.getElementById('storage')?.textContent === 'storage: ok'`, 4000), true);
      t.eq('SEC-06 browser html same-origin fetch works', await page.waitFor(`document.getElementById('fetch')?.textContent === 'fetch: ok'`, 4000), true);
      t.eq('SEC-06 browser html CSS MIME works', await page.waitFor(`document.getElementById('mime')?.textContent === 'mime: ok'`, 4000), true);
      t.eq('SEC-06 browser html title probe', await page.waitFor(`document.getElementById('title')?.textContent === 'HTML main origin ok'`, 4000), true);
      t.eq('SEC-06 browser html content type', await page.evaluate(`document.contentType`), 'text/html');
      t.eq(
        'SEC-06 browser html runs on the main origin',
        await page.evaluate(`location.origin === ${JSON.stringify(new URL(server.url).origin)}`),
        true,
      );
      t.eq(
        'SEC-06 browser same-origin localStorage',
        await page.evaluate(`(() => { localStorage.setItem('sec06', 'main'); return localStorage.getItem('sec06'); })()`),
        'main',
      );

      await page.goto(`${server.url}/page.xhtml`);
      t.eq('SEC-06 browser xhtml classic script', await page.waitFor(`document.getElementById('script')?.textContent === 'script: classic'`, 6000), true);
      t.eq('SEC-06 browser xhtml storage', await page.waitFor(`document.getElementById('storage')?.textContent === 'storage: ok'`, 4000), true);
      t.eq('SEC-06 browser xhtml fetch', await page.waitFor(`document.getElementById('fetch')?.textContent === 'fetch: ok'`, 4000), true);
      t.eq('SEC-06 browser xhtml CSS MIME', await page.waitFor(`document.getElementById('mime')?.textContent === 'mime: ok'`, 4000), true);
      t.eq('SEC-06 browser xhtml document title', await page.waitFor(`document.getElementById('title')?.textContent === 'XHTML main origin ok'`, 4000), true);
      t.eq('SEC-06 browser xhtml content type', await page.evaluate(`document.contentType`), 'application/xhtml+xml');
      await page.goto(`${server.url}/page.xht`);
      t.eq('SEC-06 browser xht inline script', await page.waitFor(`document.getElementById('xht')?.textContent === 'xht script ok'`, 5000), true);
      await page.goto(`${server.url}/legacy.html`);
      t.eq('SEC-06 browser legacy script runs', await page.waitFor(`document.getElementById('app')?.textContent === 'ok'`, 5000), true);
    } finally {
      await page.close();
    }
  } finally {
    await server.stop();
  }
}
