// ARC-01: format detection, virtual paths, archive directories and downloads.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, withServer } from '../../support/harness.mjs';
import {
  browserDownload,
  docRequest,
  rawFetch,
  zipNames,
} from './_browse-helpers.mjs';

const FORMATS = [
  'sample.zip', 'sample.tar', 'sample.tar.gz', 'sample.tar.bz2', 'sample.tar.xz',
  'sample.7z', 'sample.jar', 'sample.epub', 'sample.cbz', 'sample.apk',
  'alias.tgz', 'alias.tbz2', 'alias.tbz', 'alias.txz', 'UPPER.ZIP', 'UPPER.TAR.GZ', 'UPPER.7Z',
];

export async function arc01(t, ctx) {
  const root = ctx.fixtureRoot;

  await withServer({ root, noSettings: true }, async (server) => {
    // Every whitelisted format (and tar alias/case variant) is a virtual root.
    for (const name of FORMATS) {
      const res = await fetchText(`${server.url}/${name}/`);
      t.eq(`${name} virtual root status`, res.status, 200);
      t.includes(`${name} virtual root renders dir-list`, res.text, 'dir-list');
      t.includes(`${name} title keeps the archive name`, res.text, `<title>${name} · mirador</title>`);
    }
    for (const [name, entries] of [
      ['sample.apk', ['AndroidManifest.xml', 'classes.dex']],
      ['sample.tar', ['docs/', 'inner.zip']],
      ['sample.jar', ['META-INF', 'docs/']],
    ]) {
      const res = await fetchText(`${server.url}/${name}/`);
      for (const entry of entries) t.includes(`${name} lists ${entry}`, res.text, entry);
    }

    // Bare URLs and virtual directories redirect; container downloads stay raw.
    const bare = await docRequest(`${server.url}/sample.zip`);
    t.eq('bare archive root redirects 301', bare.status, 301);
    t.eq('bare archive root location', bare.headers.get('location'), '/sample.zip/');
    const rawQuery = await docRequest(`${server.url}/sample.zip?raw=1`);
    t.eq('bare archive root with raw keeps query on redirect', rawQuery.headers.get('location'), '/sample.zip/?raw=1');
    const viewQuery = await docRequest(`${server.url}/sample.zip?view=1`);
    t.eq('bare archive root with view keeps query on redirect', viewQuery.headers.get('location'), '/sample.zip/?view=1');
    const dirNoSlash = await docRequest(`${server.url}/sample.zip/docs`);
    t.eq('virtual directory without slash redirects 301', dirNoSlash.status, 301);
    t.eq('virtual directory redirect location', dirNoSlash.headers.get('location'), '/sample.zip/docs/');
    const dirZipNoSlash = await docRequest(`${server.url}/sample.zip/docs?download=zip`);
    t.eq('folder zip URL without slash keeps query', dirZipNoSlash.headers.get('location'), '/sample.zip/docs/?download=zip');
    const nestedBare = await docRequest(`${server.url}/sample.zip/inner.zip`);
    t.eq('nested container bare URL redirects', [nestedBare.status, nestedBare.headers.get('location')], [301, '/sample.zip/inner.zip/']);

    const rootPage = await fetchText(`${server.url}/sample.zip/`);
    t.includes('archive root shows the container download', rootPage.text, 'href="/sample.zip?download=1"');
    t.includes('archive root shows entry count', rootPage.text, '5 个条目');
    t.includes('archive root shows the extract scene', rootPage.text, 'data-loading-scene="extract"');
    t.excludes('archive root without limit shows no depth notice', rootPage.text, 'archive-depth-notice');

    const container = await rawFetch(`${server.url}/sample.zip?download=1`);
    t.eq('container download status', container.status, 200);
    t.includes('container download is an attachment', container.headers.get('content-disposition') || '', 'filename="sample.zip"');
    t.eq('container download keeps ZIP bytes', container.buffer.subarray(0, 2).toString('latin1'), 'PK');
    const innerDownload = await rawFetch(`${server.url}/sample.zip/inner.zip?download=1`);
    t.includes('nested container download names the inner archive', innerDownload.headers.get('content-disposition') || '', 'filename="inner.zip"');
    t.eq('nested container download bytes', innerDownload.buffer.subarray(0, 2).toString('latin1'), 'PK');
    const containerRawRedirect = await rawFetch(`${server.url}/sample.zip?raw=1`, { redirect: 'manual' });
    t.eq('container ?raw=1 redirects into the virtual root with the query', [containerRawRedirect.status, containerRawRedirect.headers.get('location')], [301, '/sample.zip/?raw=1']);
    const containerRaw = await rawFetch(`${server.url}/sample.zip/?raw=1`);
    t.eq('container ?raw=1 falls back to the virtual root listing', [containerRaw.status, containerRaw.text.includes('dir-list')], [200, true]);
    t.excludes('container ?raw=1 has no source shell', containerRaw.text, 'class="source-wrap"');

    // Virtual file dispatch.
    const md = await fetchText(`${server.url}/sample.zip/docs/a.md`);
    t.eq('archive Markdown status', md.status, 200);
    t.includes('archive Markdown renders an article', md.text, '<article');
    t.includes('archive Markdown rewrites the image', md.text, 'src="/sample.zip/docs/pic.png"');
    const mdRaw = await fetchText(`${server.url}/sample.zip/docs/a.md?raw=1`);
    t.includes('archive Markdown ?raw=1 is a source page', mdRaw.text, 'class="source-wrap"');
    t.includes('archive Markdown ?raw=1 has line anchors', mdRaw.text, 'id="L1"');
    const mdView = await fetchText(`${server.url}/sample.zip/docs/a.md?view=1`);
    t.includes('archive Markdown ?view=1 keeps the rendered page', mdView.text, '<article');
    const mdDownload = await rawFetch(`${server.url}/sample.zip/docs/a.md?download=1`);
    t.includes('archive entry download is an attachment', mdDownload.headers.get('content-disposition') || '', 'filename="a.md"');
    t.eq('archive entry download body', mdDownload.text, '# Archive A\n\n![pic](pic.png)\n');

    for (const [rel, mime, needle] of [
      ['note.md', 'text/html; charset=utf-8', '<article'],
      ['plain.txt', 'text/html; charset=utf-8', 'plain text entry'],
      ['snippet.py', 'text/html; charset=utf-8', 'python source'],
      ['data.json', 'text/html; charset=utf-8', 'kind'],
      ['manifest.mf', 'text/html; charset=utf-8', 'Manifest-Version'],
    ]) {
      const res = await fetchText(`${server.url}/types.zip/${rel}`);
      t.eq(`types ${rel} status`, res.status, 200);
      t.includes(`types ${rel} preview kind`, res.headers.get('content-type') || '', mime);
      t.includes(`types ${rel} content`, res.text, needle);
    }
    const mf = await fetchText(`${server.url}/types.zip/manifest.mf`);
    t.includes('manifest.mf is a source page', mf.text, 'class="source-wrap"');
    t.excludes('manifest.mf has no preview action', mf.text, '>预览<');

    for (const [rel, mime, needle] of [
      ['page.html', 'text/html', 'html-entry'],
      ['page.xhtml', 'application/xhtml+xml', 'xhtml-entry'],
      ['page.xht', 'application/xhtml+xml', 'xht-entry'],
    ]) {
      const res = await rawFetch(`${server.url}/types.zip/${rel}`);
      t.eq(`types ${rel} raw status`, res.status, 200);
      t.eq(`types ${rel} raw mime`, res.headers.get('content-type'), mime);
      t.eq(`types ${rel} raw has no CSP`, res.headers.get('content-security-policy'), null);
      t.includes(`types ${rel} raw content`, res.text, needle);
      t.excludes(`types ${rel} raw is not a source page`, res.text, 'class="source-wrap"');
      const source = await fetchText(`${server.url}/types.zip/${rel}?raw=1`);
      t.includes(`types ${rel} ?raw=1 is a source page`, source.text, 'class="source-wrap"');
      t.includes(`types ${rel} source preview points to the archive path`, source.text, `href="/types.zip/${rel}"`);
      const download = await rawFetch(`${server.url}/types.zip/${rel}?download=1`);
      t.includes(`types ${rel} download is an attachment`, download.headers.get('content-disposition') || '', 'attachment');
      t.eq(`types ${rel} download keeps the raw mime`, download.headers.get('content-type'), mime);
    }

    for (const [rel, mime, magic] of [
      ['pic.png', 'image/png', 'PNG'],
      ['clip.mp3', 'audio/mpeg', 'ID3'],
      ['clip.mp4', 'video/mp4', 'ftyp'],
    ]) {
      const res = await rawFetch(`${server.url}/types.zip/${rel}`);
      t.eq(`types ${rel} inline status`, res.status, 200);
      t.eq(`types ${rel} inline mime`, res.headers.get('content-type'), mime);
      t.eq(`types ${rel} inline is not an attachment`, res.headers.get('content-disposition'), null);
      t.includes(`types ${rel} bytes`, res.buffer.toString('latin1'), magic);
      t.includes(`types ${rel} download is an attachment`, (await rawFetch(`${server.url}/types.zip/${rel}?download=1`)).headers.get('content-disposition') || '', 'attachment');
    }
    const blob = await rawFetch(`${server.url}/types.zip/blob.bin`);
    t.eq('unknown binary inside archive stays octet-stream inline', [blob.headers.get('content-type'), blob.headers.get('content-disposition')], ['application/octet-stream', null]);
    t.eq('unknown binary bytes stay intact', blob.buffer.includes(Buffer.from('binary-entry')), true);

    // .epub / .jar / .apk are browsed as archives, not executed or opened in a reader.
    const epub = await fetchText(`${server.url}/sample.epub/`);
    t.includes('epub virtual root lists OEBPS', epub.text, 'OEBPS');
    t.excludes('epub has no dedicated reader shell', epub.text, 'epub-reader');
    const chapter = await rawFetch(`${server.url}/sample.epub/OEBPS/chapter1.xhtml`);
    t.eq('epub xhtml stays raw xhtml', [chapter.status, chapter.headers.get('content-type'), chapter.headers.get('content-security-policy')], [200, 'application/xhtml+xml', null]);
    t.includes('epub xhtml raw content', chapter.text, 'xhtmlneedle');
    const chapterSource = await fetchText(`${server.url}/sample.epub/OEBPS/chapter1.xhtml?raw=1`);
    t.includes('epub xhtml ?raw=1 is a source page', chapterSource.text, 'class="source-wrap"');
    t.includes('epub xhtml source preview points to the archive path', chapterSource.text, 'href="/sample.epub/OEBPS/chapter1.xhtml"');
    const jar = await fetchText(`${server.url}/sample.jar/`);
    t.includes('jar virtual root lists META-INF', jar.text, 'META-INF');
    const jarManifest = await fetchText(`${server.url}/sample.jar/META-INF/MANIFEST.MF`);
    t.includes('jar manifest stays a source page', jarManifest.text, 'class="source-wrap"');
    t.includes('jar manifest content', jarManifest.text, 'Manifest-Version');
    const apk = await fetchText(`${server.url}/sample.apk/`);
    t.includes('apk lists AndroidManifest.xml', apk.text, 'AndroidManifest.xml');
    t.includes('apk lists classes.dex', apk.text, 'classes.dex');
    const dex = await rawFetch(`${server.url}/sample.apk/classes.dex`);
    t.eq('apk dex is a binary entry, not executed', [dex.headers.get('content-type'), dex.headers.get('content-disposition')], ['application/octet-stream', null]);
    t.eq('apk dex bytes', dex.buffer.subarray(0, 4).toString('latin1'), 'dex\n');
    t.includes('apk manifest is a source page', (await fetchText(`${server.url}/sample.apk/AndroidManifest.xml`)).text, 'class="source-wrap"');

    // Real directories win over archive detection; nested archives below them
    // become the outermost archive at their own segment.
    const realDir = await fetchText(`${server.url}/real.zip/`);
    t.includes('real directory named .zip lists real files', realDir.text, 'inside.md');
    t.excludes('real directory named .zip is not an archive page', realDir.text, '下载压缩包');
    const realInside = await fetchText(`${server.url}/real.zip/inside.md`);
    t.includes('file inside real .zip directory renders as Markdown', realInside.text, 'real directory wins');
    const realNested = await fetchText(`${server.url}/real.zip/nested-real.zip/`);
    t.includes('archive below a real directory is a virtual root', realNested.text, '下载压缩包');
    t.includes('archive below a real directory keeps its virtual prefix', realNested.text, 'href="/real.zip/nested-real.zip/docs/"');
    t.includes('archive below a real directory keeps real breadcrumb', realNested.text, 'href="/real.zip/"');
    const realNestedMd = await fetchText(`${server.url}/real.zip/nested-real.zip/docs/a.md`);
    t.includes('archive below a real directory renders entries', realNestedMd.text, 'Archive A');

    // Unsupported extensions are ordinary files, never virtual paths.
    for (const rel of ['archive.rar', 'unsupported.tar.zst', 'word.docx', 'word.zipx', 'plain.gz']) {
      const res = await rawFetch(`${server.url}/${rel}`);
      t.eq(`unsupported ${rel} is a plain file`, res.status, 200);
      t.eq(`unsupported ${rel} has no virtual directory`, (await docRequest(`${server.url}/${rel}/`)).status, 404);
      t.eq(`unsupported ${rel} is not HTML`, res.text.startsWith('<'), false);
    }
    const notes = await fetchText(`${server.url}/notes.txt`);
    t.includes('ordinary text file renders its source page', notes.text, 'ordinary text file');

    // Folder zips work from archive virtual directories.
    const folderZip = await rawFetch(`${server.url}/folders.zip/docs/?download=zip`);
    t.eq('folder zip from archive directory status', folderZip.status, 200);
    t.includes('folder zip filename', folderZip.headers.get('content-disposition') || '', 'docs.zip');
    const names = zipNames(folderZip.buffer);
    for (const entry of ['docs/a.md', 'docs/pic.png', 'docs/sub/b.md']) {
      t.eq(`folder zip contains ${entry}`, names.includes(entry), true);
    }

    // Browser: real directory navigation inside the virtual tree + real downloads.
    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/sample.zip/`);
      t.eq('browser archive root loads rows', await page.waitFor(`document.querySelectorAll('.dir-row').length >= 2`, 3000), true);
      await page.evaluate(`document.querySelector('.dir-row[data-name="docs"] a.nm').click()`);
      t.eq('browser virtual directory navigation lands', await page.waitFor(`location.pathname === '/sample.zip/docs/' && document.readyState === 'complete'`, 6000), true);
      await page.evaluate(`document.querySelector('.dir-row[data-file="a.md"] a.nm').click()`);
      t.eq('browser archive Markdown opens', await page.waitFor(`location.pathname === '/sample.zip/docs/a.md' && document.querySelector('article') !== null`, 6000), true);
      t.eq('browser archive Markdown image resolves', await page.waitFor(`(() => { const img = document.querySelector('article img'); return !!img && img.getAttribute('src') === '/sample.zip/docs/pic.png' && img.complete && img.naturalWidth > 0; })()`, 5000), true);
      await page.goto(`${server.url}/sample.zip/`);
      const containerDownload = await browserDownload(ctx.browser, page, { click: 'a.action[href="/sample.zip?download=1"]', expected: 'sample.zip' });
      t.eq('browser container download filename', containerDownload.name, 'sample.zip');
      t.eq('browser container download bytes', containerDownload.buffer.subarray(0, 2).toString('latin1'), 'PK');
      await containerDownload.cleanup();
      const folderDownload = await browserDownload(ctx.browser, page, { url: `${server.url}/folders.zip/docs/?download=zip`, expected: 'docs.zip' });
      t.eq('browser folder zip download filename', folderDownload.name, 'docs.zip');
      t.eq('browser folder zip download contains the entry', zipNames(folderDownload.buffer).includes('docs/a.md'), true);
      await folderDownload.cleanup();
    });
  });

  // HTML/XHTML entries are raw same-origin documents: no second origin, no
  // shell, scripts run in place; Markdown renders directly without an open token.
  await withServer({ root, noSettings: true }, async (server) => {
    const pageHtml = await rawFetch(`${server.url}/sample.zip/docs/page.html`);
    t.eq('archive HTML is a raw same-origin document', [pageHtml.status, pageHtml.headers.get('content-type'), pageHtml.headers.get('content-security-policy')], [200, 'text/html', null]);
    t.includes('archive HTML content', pageHtml.text, '<h1>Archive HTML</h1>');
    t.excludes('archive HTML has no mirador shell', pageHtml.text, 'more-btn');
    t.excludes('archive HTML has no second-origin redirect', pageHtml.text, '8001');
    const pageMd = await fetchText(`${server.url}/sample.zip/docs/a.md`);
    t.includes('archive Markdown renders without an interstitial', pageMd.text, '<article');
    t.excludes('archive Markdown has no open token', pageMd.text, '?open=');
    t.excludes('archive Markdown has no trust panel', pageMd.text, '此目录尚未受信任');

    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/sample.zip/docs/page.html`);
      t.eq('browser archive HTML opens on the main origin', await page.waitFor(`location.pathname === '/sample.zip/docs/page.html' && document.querySelector('h1')?.textContent === 'Archive HTML'`, 8000), true);
      t.eq('browser archive HTML scripts run in place', await page.waitFor(`document.getElementById('probe')?.textContent === 'script ok'`, 5000), true);
      await page.goto(`${server.url}/sample.zip/docs/a.md`);
      t.eq('browser archive Markdown renders directly', await page.waitFor(`location.pathname === '/sample.zip/docs/a.md' && document.querySelector('article') !== null`, 6000), true);
    });
  });

  // Archive preview plugin disabled: virtual paths disappear; the container is
  // only reachable as an ordinary file.
  await withServer({
    root,
    noSettings: true,
    unitName: 'arc01-noplugin',
    setupConfig: async (configDir) => {
      const dir = join(configDir, 'instances', 'arc01-noplugin');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'settings.toml'), '[plugins]\next-archive = false\n');
    },
  }, async (server) => {
    for (const uri of ['/sample.zip/', '/sample.zip/docs/a.md', '/sample.zip/inner.zip/', '/real.zip/nested-real.zip/', '/folders.zip/docs/?download=zip']) {
      t.eq(`plugin off hides virtual path ${uri}`, (await docRequest(`${server.url}${uri}`)).status, 404);
    }
    const rawContainer = await rawFetch(`${server.url}/sample.zip`);
    t.eq('plugin off keeps the container reachable as a file', [rawContainer.status, rawContainer.headers.get('content-type')], [200, 'application/zip']);
    t.eq('plugin off container bytes stay raw', rawContainer.buffer.subarray(0, 2).toString('latin1'), 'PK');
    const realDoc = await fetchText(`${server.url}/docs/a.md`);
    t.eq('plugin off leaves real Markdown previews alone', realDoc.status, 200);
    t.includes('plugin off real Markdown still renders', realDoc.text, '<article');
    const home = await fetchText(`${server.url}/`);
    t.excludes('plugin off removes the archive extract loading scene', home.text, 'data-loading-scene="extract"');
    const nav = await fetchText(`${server.url}/_nav?__mirador=nav`, { headers: { accept: 'application/json' } });
    const nodes = [];
    const walk = (items) => { for (const item of items || []) { nodes.push(item); walk(item.children); } };
    walk(JSON.parse(nav.text).tree);
    const node = nodes.find((item) => item.name === 'sample.zip');
    t.eq('plugin off nav lists the archive as a plain file without extract scene', [node?.type, node?.file_kind, node?.loading_scene ?? null], ['file', 'binary', null]);
  });
}
