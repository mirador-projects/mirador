// ARC-06: archive-entry previews, search/nav boundaries and folder packaging.
import { withServer } from '../../support/harness.mjs';
import {
  browserDownload,
  docRequest,
  rawFetch,
  zipEntries,
  zipNames,
  zipText,
} from './_browse-helpers.mjs';
import {
  KIB,
  MIB,
  buildStoredZip,
  highEntropyTextOfSize,
  makeRealMarkdown,
  makeRealText,
  writeFixtureFiles,
} from './_browse-large-fixtures.mjs';

function resultCount(html) {
  return (html.match(/class="result-head"/g) || []).length;
}

function navNodes(json) {
  const nodes = [];
  const walk = (items) => {
    for (const item of items || []) { nodes.push(item); walk(item.children); }
  };
  walk(json.tree);
  return nodes;
}

export async function arc06(t, ctx) {
  const root = ctx.fixtureRoot;

  // Real large entries and a real large folder are generated into the temp
  // fixture root at run time (never committed). Sizes vs thresholds:
  //   large-entries.zip  stored ZIP: docs/large.md (~330 KiB, 600+ lines) and
  //                      docs/large.txt (~370 KiB, 600+ lines), end markers.
  //                      Default --max-preview is 20M; the lowered run uses
  //                      --max-preview 100K so both become lightweight sources.
  //   large-folder/      big.txt (~3 MiB) + second.txt (~1 MiB) high-entropy
  //                      text; the deflated folder ZIP is ~2.6 MiB, so
  //                      --folder-zip-max-bytes 2M rejects and 8M succeeds.
  const largeMd = makeRealMarkdown();
  const largeTxt = makeRealText();
  const largeEntriesZip = buildStoredZip([
    { name: 'docs/large.md', data: largeMd },
    { name: 'docs/large.txt', data: largeTxt },
  ]);
  const folderBig = highEntropyTextOfSize({ targetBytes: Math.round(3 * MIB), seed: 201, prefix: 'large-folder/big', endMarker: 'LARGE_BIG_TXT_END' });
  const folderSecond = highEntropyTextOfSize({ targetBytes: Math.round(1 * MIB), seed: 202, prefix: 'second', endMarker: 'LARGE_SECOND_TXT_END' });
  await writeFixtureFiles(root, {
    'large-entries.zip': largeEntriesZip,
    'large-folder/big.txt': folderBig,
    'large-folder/second.txt': folderSecond,
  });
  const mdText = largeMd.toString('utf8');
  const txtText = largeTxt.toString('utf8');
  t.eq('generated real large Markdown is >300 KiB, 600+ lines, with an end marker', [largeMd.length > 300 * KIB && largeMd.length < 400 * KIB, mdText.split('\n').length >= 600, mdText.endsWith('LARGE_MD_END_MARKER')], [true, true, true]);
  t.eq('generated real large text is >300 KiB, 500+ lines, with an end marker', [largeTxt.length > 300 * KIB && largeTxt.length < 420 * KIB, txtText.split('\n').length > 500, txtText.endsWith('LARGE_TXT_END_MARKER')], [true, true, true]);
  t.eq('generated real large folder holds ~4 MiB of real text with end markers', [folderBig.length > 2.9 * MIB && folderBig.length < 3.2 * MIB, folderSecond.length > 0.9 * MIB && folderSecond.length < 1.2 * MIB, folderBig.toString('utf8').endsWith('END LARGE_BIG_TXT_END'), folderSecond.toString('utf8').endsWith('END LARGE_SECOND_TXT_END')], [true, true, true, true]);
  // Large responses are transparently compressed by the server, which drops
  // Content-Length; `identity` requests assert the server's own exact length.
  const identity = { headers: { 'accept-encoding': 'identity' } };

  await withServer({ root, noSettings: true }, async (server) => {
    // Archive Markdown renders with rewrites; ?raw=1 is the source page.
    const md = await docRequest(`${server.url}/sample.zip/docs/a.md`);
    t.eq('archive Markdown renders an article', [md.status, md.text.includes('<article'), md.text.includes('Archive A')], [200, true, true]);
    t.includes('archive Markdown rewrites its relative image', md.text, 'src="/sample.zip/docs/pic.png"');
    t.includes('archive Markdown keeps its download action', md.text, 'href="/sample.zip/docs/a.md?download=1"');
    const mdSource = await docRequest(`${server.url}/sample.zip/docs/a.md?raw=1`);
    t.includes('archive Markdown ?raw=1 source page', mdSource.text, 'class="source-wrap"');
    t.includes('archive Markdown ?raw=1 anchors lines', mdSource.text, 'id="L1"');

    // HTML/XHTML: raw same-origin documents, source preview on ?raw=1.
    const htmlPage = await rawFetch(`${server.url}/sample.zip/docs/page.html`);
    t.eq('HTML entry stays raw', [htmlPage.status, htmlPage.headers.get('content-type'), htmlPage.headers.get('content-security-policy'), htmlPage.text.includes('<h1>Archive HTML</h1>')], [200, 'text/html', null, true]);
    t.excludes('HTML entry has no mirador shell', htmlPage.text, 'more-btn');
    t.excludes('HTML entry redirects nowhere', htmlPage.text, '8001');
    const htmlSource = await docRequest(`${server.url}/sample.zip/docs/page.html?raw=1`);
    t.includes('HTML entry ?raw=1 source page', htmlSource.text, 'class="source-wrap"');
    t.includes('HTML entry source preview points at the main archive path', htmlSource.text, 'href="/sample.zip/docs/page.html"');
    t.excludes('HTML entry source preview has no second-origin link', htmlSource.text, 'http://127.0.0.1:');
    for (const [uri, needle] of [
      ['/xhtml.zip/page.xhtml', 'xhtmlzipneedle'],
      ['/xhtml.zip/page.xht', 'xhtzipneedle'],
      ['/sample.epub/OEBPS/chapter1.xhtml', 'xhtmlneedle'],
    ]) {
      const raw = await rawFetch(`${server.url}${uri}`);
      t.eq(`${uri} raw xhtml`, [raw.status, raw.headers.get('content-type'), raw.headers.get('content-security-policy')], [200, 'application/xhtml+xml', null]);
      t.includes(`${uri} raw content`, raw.text, needle);
      const source = await docRequest(`${server.url}${uri}?raw=1`);
      t.includes(`${uri} ?raw=1 is a source page`, source.text, 'class="source-wrap"');
      t.includes(`${uri} source preview points to the archive path`, source.text, `href="${uri}"`);
      t.includes(`${uri} source label`, source.text, '>XHTML<');
    }

    // .mf stays source-only; source/text entries keep their shells.
    const mf = await docRequest(`${server.url}/xhtml.zip/manifest.mf`);
    t.eq('manifest.mf stays source-only', [mf.status, mf.text.includes('class="source-wrap"'), mf.text.includes('Manifest-Version'), mf.text.includes('>预览<')], [200, true, true, false]);
    for (const [rel, needle] of [['snippet.py', 'python source'], ['plain.txt', 'plain text entry'], ['data.json', 'kind']]) {
      const source = await docRequest(`${server.url}/types.zip/${rel}`);
      t.eq(`types ${rel} is a source page`, [source.status, source.text.includes('class="source-wrap"'), source.text.includes(needle)], [200, true, true]);
    }

    // Media stays inline with real MIME; unknown binaries stay octet-stream.
    for (const [rel, mime] of [['pic.png', 'image/png'], ['clip.mp3', 'audio/mpeg'], ['clip.mp4', 'video/mp4']]) {
      const res = await rawFetch(`${server.url}/types.zip/${rel}`);
      t.eq(`types ${rel} inline media`, [res.status, res.headers.get('content-type'), res.headers.get('content-disposition')], [200, mime, null]);
    }
    const blob = await rawFetch(`${server.url}/types.zip/blob.bin`);
    t.eq('types blob.bin is inline octet-stream', [blob.headers.get('content-type'), blob.headers.get('content-disposition')], ['application/octet-stream', null]);
    const listing = await rawFetch(`${server.url}/types.zip/`);
    t.includes('archive listing exposes the audio media hook', listing.text, 'data-media="audio"');
    t.includes('archive listing exposes the video media hook', listing.text, 'data-media="video"');

    // Folder zip: root prefix, hidden content, cache subtree, nested dirs.
    const foldersPage = await rawFetch(`${server.url}/folders.zip/`);
    t.includes('folder row offers folder zip', foldersPage.text, 'href="/folders.zip/docs/?download=zip"');
    t.includes('folder row keeps the data-zip hook', foldersPage.text, 'data-zip="1"');
    t.includes('folder page lists hidden files', foldersPage.text, 'data-file=".env"');
    t.excludes('folder page filters hidden directories', foldersPage.text, '.hidden');
    const rootZip = await rawFetch(`${server.url}/folders.zip/?download=zip`);
    t.eq('archive root folder zip downloads', [rootZip.status, rootZip.headers.get('content-type'), (rootZip.headers.get('content-disposition') || '').includes('filename="folders.zip.zip"')], [200, 'application/zip', true]);
    const rootNames = zipNames(rootZip.buffer);
    for (const entry of [
      'folders.zip/', 'folders.zip/docs/', 'folders.zip/docs/a.md', 'folders.zip/docs/sub/b.md',
      'folders.zip/empty/', 'folders.zip/.hidden/', 'folders.zip/.hidden/secret.md',
      'folders.zip/.env', 'folders.zip/root.txt',
    ]) {
      t.eq(`root folder zip contains ${entry}`, rootNames.includes(entry), true);
    }
    t.eq('root folder zip keeps hidden-dir content', zipText(rootZip.buffer, 'folders.zip/.hidden/secret.md'), '# Hidden dir secret\n');
    t.eq('root folder zip keeps dotfile content', zipText(rootZip.buffer, 'folders.zip/.env'), 'SECRET=dotenv-value\n');
    t.eq('root folder zip entries share the archive prefix', rootNames.every((name) => name.startsWith('folders.zip/')), true);

    const docsZip = await rawFetch(`${server.url}/folders.zip/docs/?download=zip`);
    t.eq('virtual folder zip downloads as its folder name', [docsZip.status, (docsZip.headers.get('content-disposition') || '').includes('filename="docs.zip"')], [200, true]);
    const docsNames = zipNames(docsZip.buffer);
    for (const entry of ['docs/', 'docs/a.md', 'docs/pic.png', 'docs/sub/', 'docs/sub/b.md']) {
      t.eq(`docs folder zip contains ${entry}`, docsNames.includes(entry), true);
    }
    t.eq('docs folder zip comes from the cache subtree, not the real docs dir', docsNames.some((name) => name.includes('real-only')), false);
    t.eq('docs folder zip entries share the folder prefix', docsNames.every((name) => name.startsWith('docs/')), true);
    const nestedZip = await rawFetch(`${server.url}/nested.zip/inner.zip/docs/?download=zip`);
    t.eq('nested virtual folder zip contains its subtree', [nestedZip.status, zipNames(nestedZip.buffer).includes('docs/sub/b.md'), zipNames(nestedZip.buffer).every((name) => name.startsWith('docs/'))], [200, true, true]);
    const emptyZip = await rawFetch(`${server.url}/folders.zip/empty/?download=zip`);
    t.eq('empty virtual folder zip contains only its prefix', [emptyZip.status, zipNames(emptyZip.buffer)], [200, ['empty/']]);

    // Prepare/token flow: single use and bound to the virtual folder spelling.
    const prepared = await rawFetch(`${server.url}/folders.zip/docs/?download=zip&prepare=1`);
    const preparedJson = JSON.parse(prepared.text);
    t.eq('folder zip prepare returns name and token', [prepared.status, preparedJson.name, Boolean(preparedJson.token)], [200, 'docs.zip', true]);
    const token = encodeURIComponent(preparedJson.token);
    for (const wrong of [
      `/folders.zip/?download=zip&token=${token}`,
      `/folders.zip/docs/sub/?download=zip&token=${token}`,
      `/docs/?download=zip&token=${token}`,
    ]) {
      t.eq(`folder zip token is bound to its folder (${wrong})`, (await rawFetch(`${server.url}${wrong}`)).status, 410);
    }
    const tokenDownload = await rawFetch(`${server.url}/folders.zip/docs/?download=zip&token=${token}`);
    t.eq('folder zip token download succeeds', [tokenDownload.status, tokenDownload.buffer.subarray(0, 2).toString('latin1')], [200, 'PK']);
    t.eq('folder zip token is single use', (await rawFetch(`${server.url}/folders.zip/docs/?download=zip&token=${token}`)).status, 410);
    const single = await rawFetch(`${server.url}/folders.zip/docs/a.md?download=1`);
    t.eq('single archive entry download stays an attachment', [single.status, (single.headers.get('content-disposition') || '').includes('filename="a.md"'), single.text], [200, true, '# Docs A\n']);

    // Search never scans archive contents; virtual scopes fall back (302) and
    // the top-bar search form omits a virtual dir.
    for (const query of ['Inner%20note', 'Deepest%20markdown', 'hidden%20dir%20secret']) {
      const res = await rawFetch(`${server.url}/search?__mirador=search&q=${query}`);
      t.eq(`search for archive-only content ${query} yields no results`, [res.status, resultCount(res.text)], [200, 0]);
      t.eq(`search for archive-only content ${query} does not mention archives`, res.text.includes('nested.zip') || res.text.includes('sample.zip') || res.text.includes('folders.zip'), false);
    }
    const realSearch = await rawFetch(`${server.url}/search?__mirador=search&q=Archive%20A`);
    t.eq('real files still match search', [realSearch.status, resultCount(realSearch.text), realSearch.text.includes('href="/docs/a.md"'), realSearch.text.includes('sample.zip/docs')], [200, 1, true, false]);
    const stale = await rawFetch(`${server.url}/search?__mirador=search&q=Archive%20A&dir=sample.zip%2Fdocs`);
    t.eq('stale archive search scope redirects to canonical global search', [stale.status, stale.headers.get('location')], [302, '/search?__mirador=search&q=Archive%20A']);
    const canonical = await rawFetch(`${server.url}/search?__mirador=search&q=Archive%20A`);
    t.eq('canonical search form has no dir input', [canonical.status, canonical.text.includes('name="dir"'), resultCount(canonical.text)], [200, false, 1]);
    for (const uri of ['/sample.zip/docs/', '/sample.zip/docs/a.md', '/nested.zip/inner.zip/']) {
      const page = await docRequest(`${server.url}${uri}`);
      t.eq(`archive page ${uri} has no virtual dir search input`, [page.text.includes('name="dir"'), page.text.includes('id="search-open" href="/search?__mirador=search"')], [false, true]);
    }
    const realDocs = await rawFetch(`${server.url}/docs/`);
    t.includes('real directory page keeps its search scope', realDocs.text, '<input type="hidden" name="dir" value="docs">');

    // Navigation lists archive files as leaves with the extract scene and never
    // exposes archive-only entries or virtual paths.
    const nav = await rawFetch(`${server.url}/_nav?__mirador=nav`, { headers: { accept: 'application/json' } });
    const nodes = navNodes(JSON.parse(nav.text));
    for (const archive of ['sample.zip', 'folders.zip', 'nested.zip', 'types.zip', 'trusted-links.tar.gz']) {
      const node = nodes.find((candidate) => candidate.name === archive);
      t.eq(`nav archive node ${archive} is a real binary leaf`, [node?.type, node?.path, node?.href, node?.file_kind, node?.loading_scene], ['file', archive, `/${archive}`, 'binary', 'extract']);
    }
    for (const archiveOnly of ['inner.zip', 'deep.zip', 'deepest.zip', 'note.md', 'inside.md', 'manifest.mf', 'secret.md', 'classes.dex']) {
      t.eq(`nav never contains archive-only entry ${archiveOnly}`, nodes.some((node) => node.name === archiveOnly), false);
    }
    t.eq('nav has no virtual archive paths', nodes.some((node) => String(node.path || '').includes('.zip/')), false);
    t.eq('nav still contains real docs', nodes.some((node) => node.path === 'docs/a.md'), true);

    // Export works for archive Markdown; the offline package is built from the
    // archive extraction tree and contains the entry page plus referenced assets.
    const exportPage = await docRequest(`${server.url}/sample.zip/docs/a.md?__mirador=export`);
    t.eq('archive Markdown export renders a page', [exportPage.status, exportPage.text.includes('<article'), exportPage.text.includes('Archive A')], [200, true, true]);
    t.eq('non-Markdown archive export is 404', (await rawFetch(`${server.url}/sample.zip/docs/page.html?__mirador=export`)).status, 404);
    const offlineNoPrepare = await rawFetch(`${server.url}/sample.zip/docs/a.md?__mirador=offline`);
    t.eq('archive offline without prepare is 400 JSON', [offlineNoPrepare.status, JSON.parse(offlineNoPrepare.text).error], [400, '缺少 prepare 参数']);
    const offlinePrepare = await rawFetch(`${server.url}/sample.zip/docs/a.md?__mirador=offline&prepare=1`);
    const offlineJson = JSON.parse(offlinePrepare.text);
    t.eq('archive offline prepare reports the entry and image count', [offlinePrepare.status, offlineJson.name, offlineJson.files], [200, 'a.zip', 4]);
    const offlineDownload = await rawFetch(`${server.url}/sample.zip/docs/a.md?__mirador=offline&token=${encodeURIComponent(offlineJson.token)}`);
    const offlineNames = zipNames(offlineDownload.buffer).sort();
    t.eq('archive offline zip contains the entry page and its referenced image', offlineNames, ['_mirador/highlight.min.js', '_mirador/offline.css', 'docs/pic.png', 'index.html']);
    t.eq('archive offline prepare files count matches the zip entries', offlineJson.files, offlineNames.length);
    const offlineIndex = zipText(offlineDownload.buffer, 'index.html');
    t.eq('archive offline entry page carries content and package-relative links', [offlineIndex.includes('Archive A'), offlineIndex.includes('src="docs/pic.png"'), offlineIndex.includes('href="_mirador/offline.css"')], [true, true, true]);
    t.eq('archive offline zip stays isolated from the real root and unreferenced entries', offlineNames.some((name) => name.includes('real-only') || name === 'inner.zip' || name === 'docs/page.html' || name === 'docs/style.css'), false);
    t.eq('archive offline token is single use', (await rawFetch(`${server.url}/sample.zip/docs/a.md?__mirador=offline&token=${encodeURIComponent(offlineJson.token)}`)).status, 410);

    // Nested archives build from the innermost extraction tree: the entry is
    // relative to that tree and its linked doc/image come from the same tree.
    const nestedOfflinePrepare = await rawFetch(`${server.url}/nested.zip/inner.zip/docs/a.md?__mirador=offline&prepare=1`);
    const nestedOfflineJson = JSON.parse(nestedOfflinePrepare.text);
    t.eq('nested archive offline prepare uses the innermost extraction tree', [nestedOfflinePrepare.status, nestedOfflineJson.name, nestedOfflineJson.files], [200, 'a.zip', 5]);
    const nestedOfflineDownload = await rawFetch(`${server.url}/nested.zip/inner.zip/docs/a.md?__mirador=offline&token=${encodeURIComponent(nestedOfflineJson.token)}`);
    const nestedOfflineNames = zipNames(nestedOfflineDownload.buffer).sort();
    t.eq('nested archive offline zip contains entry, linked doc and image', nestedOfflineNames, ['_mirador/highlight.min.js', '_mirador/offline.css', 'docs/pic.png', 'docs/sub/b.md.html', 'index.html']);
    t.eq('nested archive offline files count matches the zip entries', nestedOfflineJson.files, nestedOfflineNames.length);
    const nestedOfflineIndex = zipText(nestedOfflineDownload.buffer, 'index.html');
    t.eq('nested archive offline links stay package-relative', [nestedOfflineIndex.includes('Nested A'), nestedOfflineIndex.includes('href="docs/sub/b.md.html"'), nestedOfflineIndex.includes('src="docs/pic.png"'), zipText(nestedOfflineDownload.buffer, 'docs/sub/b.md.html').includes('Nested B')], [true, true, true, true]);
    t.eq('nested archive offline zip omits unreferenced inner/outer entries', nestedOfflineNames.some((name) => name === 'note.md' || name === 'outer.md' || name === 'page.html'), false);
    t.eq('nested archive offline token is single use', (await rawFetch(`${server.url}/nested.zip/inner.zip/docs/a.md?__mirador=offline&token=${encodeURIComponent(nestedOfflineJson.token)}`)).status, 410);

    // Empty state, breadcrumbs and merged notices.
    const empty = await rawFetch(`${server.url}/folders.zip/empty/`);
    t.eq('empty virtual folder reuses the shared direction-A state', [empty.status, empty.text.includes('class="empty-state empty-a"'), empty.text.includes('data-empty-state="deep"'), empty.text.includes('<h1 id="empty-title">此目录为空</h1>'), empty.text.includes('href="/folders.zip/"'), empty.text.includes('data-empty-action="home"'), empty.text.includes('data-empty-root')], [200, true, true, true, true, true, false]);
    t.eq('empty virtual folder keeps the archive container download', empty.text.includes('href="/folders.zip?download=1"'), true);
    const deepEntry = await docRequest(`${server.url}/nested.zip/inner.zip/docs/sub/b.md`);
    for (const crumb of ['href="/"', 'href="/nested.zip/"', 'href="/nested.zip/inner.zip/"', 'href="/nested.zip/inner.zip/docs/"', 'href="/nested.zip/inner.zip/docs/sub/"', '<span class="current">b.md</span>']) {
      t.includes(`deep nested entry breadcrumb ${crumb}`, deepEntry.text, crumb);
    }
    t.includes('deep nested entry renders content', deepEntry.text, 'Nested B');
    const linkNotices = await rawFetch(`${server.url}/trusted-links.tar.gz/`);
    t.eq('archive with out-of-root links shows one skip notice and no link hint', [linkNotices.text.includes('data-archive-notices'), linkNotices.text.includes('已跳过 5 个无法处理的文件（链接文件 2、特殊文件 3）'), linkNotices.text.includes('archive-link-notice'), linkNotices.text.includes('archive-notices-count" aria-hidden="true">1<')], [true, true, false, true]);
    const cleanArchive = await rawFetch(`${server.url}/sample.zip/`);
    t.eq('clean archive renders no notice marker', cleanArchive.text.includes('data-archive-notices'), false);

    // Real large archive entries under the default --max-preview (20M): the
    // ~330 KiB Markdown renders to the end, the ~370 KiB text source page
    // keeps every 500-line chunk server-side, and downloads are exact bytes.
    const largeDoc = await docRequest(`${server.url}/large-entries.zip/docs/large.md`, identity);
    t.eq('real 330 KiB archive Markdown renders fully under the default preview limit', [largeDoc.status, largeDoc.headers.get('content-disposition'), largeDoc.headers.get('content-length'), largeDoc.text.includes('<article'), largeDoc.text.includes('LARGE_MD_END_MARKER'), largeDoc.text.includes('第 300 条'), largeDoc.buffer.length > largeMd.length && largeDoc.buffer.length < largeMd.length * 3], [200, null, String(largeDoc.buffer.length), true, true, true, true]);
    const largeSource = await docRequest(`${server.url}/large-entries.zip/docs/large.txt`, identity);
    t.eq('real 370 KiB archive text page is chunked and carries the end marker', [largeSource.status, largeSource.headers.get('content-disposition'), largeSource.headers.get('content-length'), largeSource.text.includes('class="source-wrap source-chunked"'), largeSource.text.includes('data-chunk-lines="500"'), largeSource.text.includes('data-source-lines="601"'), (largeSource.text.match(/class="source-chunk"/g) || []).length, largeSource.text.includes('LARGE_TXT_END_MARKER'), largeSource.buffer.length > largeTxt.length && largeSource.buffer.length < largeTxt.length * 3], [200, null, String(largeSource.buffer.length), true, true, true, 2, true, true]);
    const largeMdDownload = await rawFetch(`${server.url}/large-entries.zip/docs/large.md?download=1`, identity);
    t.eq('real 330 KiB Markdown download returns the exact entry bytes', [largeMdDownload.status, (largeMdDownload.headers.get('content-disposition') || '').includes('attachment'), largeMdDownload.headers.get('content-length'), largeMdDownload.buffer.equals(largeMd)], [200, true, String(largeMd.length), true]);
    const largeTxtDownload = await rawFetch(`${server.url}/large-entries.zip/docs/large.txt?download=1`, identity);
    t.eq('real 370 KiB text download returns the exact entry bytes', [largeTxtDownload.status, (largeTxtDownload.headers.get('content-disposition') || '').includes('attachment'), largeTxtDownload.headers.get('content-length'), largeTxtDownload.buffer.equals(largeTxt)], [200, true, String(largeTxt.length), true]);
    t.eq('real large entries ZIP container download matches generated bytes', (await rawFetch(`${server.url}/large-entries.zip?download=1`)).buffer.equals(largeEntriesZip), true);

    // Browser: archive entry navigation, folder-zip click/download, empty state.
    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/sample.zip/docs/`);
      await page.waitFor(`document.querySelector('.dir-row[data-file="a.md"] a.nm') !== null`, 3000);
      await page.evaluate(`document.querySelector('.dir-row[data-file="a.md"] a.nm').click()`);
      t.eq('browser archive Markdown opens from the virtual directory', await page.waitFor(`location.pathname === '/sample.zip/docs/a.md' && document.querySelector('article') !== null`, 6000), true);
      t.eq('browser archive Markdown image resolves', await page.waitFor(`(() => { const img = document.querySelector('article img'); return !!img && img.getAttribute('src') === '/sample.zip/docs/pic.png' && img.complete && img.naturalWidth > 0; })()`, 5000), true);
      const crumbs = await page.evaluate(`Array.from(document.querySelectorAll('.crumbs a')).map((a) => a.getAttribute('href'))`);
      t.eq('browser archive Markdown breadcrumb chain', crumbs, ['/', '/sample.zip/', '/sample.zip/docs/']);

      await page.goto(`${server.url}/sample.zip/docs/page.html`);
      t.eq('browser archive HTML opens on the main origin', await page.waitFor(`location.pathname === '/sample.zip/docs/page.html' && document.querySelector('h1')?.textContent === 'Archive HTML'`, 8000), true);
      t.eq('browser archive HTML scripts run in place', await page.waitFor(`document.getElementById('probe')?.textContent === 'script ok'`, 5000), true);

      await page.goto(`${server.url}/folders.zip/docs/`);
      t.eq('browser folder row exposes the dirzip wiring', await page.waitFor(`window.__miradorIslands?.mounted.includes('dirzip') && document.querySelector('a[data-zip]')?.getAttribute('href') === '/folders.zip/docs/sub/?download=zip'`, 4000), true);
      const subDownload = await browserDownload(ctx.browser, page, { click: 'a[data-zip]', expected: 'sub.zip' });
      t.eq('browser folder-zip click downloads the nested subtree', subDownload.name, 'sub.zip');
      t.eq('browser folder-zip download content', zipNames(subDownload.buffer).sort(), ['sub/', 'sub/b.md']);
      await subDownload.cleanup();
      t.eq('browser folder-zip loading overlay is removed afterwards', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 4000), true);

      await page.goto(`${server.url}/folders.zip/empty/`);
      t.eq('browser empty virtual folder shows the shared empty state', await page.waitFor(`document.querySelector('.empty-state')?.dataset.emptyState === 'deep' && document.querySelector('h1')?.textContent === '此目录为空'`, 4000), true);
      await page.evaluate(`document.querySelector('[data-empty-action="parent"]').click()`);
      t.eq('browser empty-folder parent returns to the virtual root', await page.waitFor(`location.pathname === '/folders.zip/' && document.readyState === 'complete' && document.querySelector('.dir-row[data-kind="dir"]') !== null`, 6000), true);
    });
  });

  // --max-preview applies to archive entries; folder-zip size limit returns 413.
  await withServer({ root, noSettings: true, extraArgs: ['--max-preview', '20', '--folder-zip-max-bytes', '1'] }, async (server) => {
    const md = await docRequest(`${server.url}/sample.zip/docs/a.md`);
    t.eq('--max-preview turns oversized archive Markdown into the lightweight source page', [md.status, md.headers.get('content-disposition'), md.text.includes('data-source-lite="1"'), md.text.includes('Archive A'), md.text.includes('<article')], [200, null, true, true, false]);
    const mdDownload = await rawFetch(`${server.url}/sample.zip/docs/a.md?download=1`);
    t.eq('oversized archive entry still downloads explicitly', [mdDownload.status, (mdDownload.headers.get('content-disposition') || '').includes('attachment')], [200, true]);
    const zipTooBig = await rawFetch(`${server.url}/folders.zip/docs/?download=zip`);
    t.eq('folder zip over the limit is 413 HTML', [zipTooBig.status, zipTooBig.text.includes('文件夹过大，无法打包下载')], [413, true]);
    const prepareTooBig = await rawFetch(`${server.url}/folders.zip/docs/?download=zip&prepare=1`);
    t.eq('folder zip prepare over the limit is 413 JSON', [prepareTooBig.status, JSON.parse(prepareTooBig.text).error], [413, '文件夹过大，无法打包下载']);
    t.eq('real folder zip over the limit is also 413', (await rawFetch(`${server.url}/docs/?download=zip`)).status, 413);
  });

  // Real ~330 KiB / ~370 KiB entries under --max-preview 100K: Markdown and
  // text drop to the lightweight source page with their end marker, while
  // explicit downloads stay exact. The real ~4 MiB folder generates a ~2.6
  // MiB ZIP, over --folder-zip-max-bytes 2M (413 HTML / 413 JSON).
  await withServer({ root, noSettings: true, extraArgs: ['--max-preview', '100K', '--folder-zip-max-bytes', '2M'] }, async (server) => {
    const md = await docRequest(`${server.url}/large-entries.zip/docs/large.md`, identity);
    t.eq('--max-preview 100K turns the real 330 KiB archive Markdown into the lightweight source page', [md.status, md.headers.get('content-disposition'), md.text.includes('data-source-lite="1"'), md.text.includes('LARGE_MD_END_MARKER'), md.buffer.length > largeMd.length && md.buffer.length < largeMd.length * 3, md.text.includes('<article')], [200, null, true, true, true, false]);
    const mdDownload = await rawFetch(`${server.url}/large-entries.zip/docs/large.md?download=1`, identity);
    t.eq('oversized real Markdown still downloads the exact original bytes', [mdDownload.status, mdDownload.headers.get('content-length'), mdDownload.buffer.equals(largeMd)], [200, String(largeMd.length), true]);
    const txt = await docRequest(`${server.url}/large-entries.zip/docs/large.txt`, identity);
    t.eq('oversized real text stays complete in the lightweight source page', [txt.status, txt.text.includes('data-source-lite="1"'), txt.text.includes('LARGE_TXT_END_MARKER'), txt.buffer.length > largeTxt.length], [200, true, true, true]);
    const txtDownload = await rawFetch(`${server.url}/large-entries.zip/docs/large.txt?download=1`, identity);
    t.eq('oversized real text still downloads the exact original bytes', [txtDownload.status, txtDownload.headers.get('content-length'), txtDownload.buffer.equals(largeTxt)], [200, String(largeTxt.length), true]);
    const zipTooBig = await rawFetch(`${server.url}/large-folder/?download=zip`);
    t.eq('real large folder zip over --folder-zip-max-bytes 2M is 413 HTML', [zipTooBig.status, zipTooBig.text.includes('文件夹过大，无法打包下载')], [413, true]);
    const prepareTooBig = await rawFetch(`${server.url}/large-folder/?download=zip&prepare=1`);
    t.eq('real large folder zip prepare over 2M is 413 JSON', [prepareTooBig.status, JSON.parse(prepareTooBig.text).error], [413, '文件夹过大，无法打包下载']);
  });

  // The same real ~4 MiB folder under --folder-zip-max-bytes 8M: the ZIP is
  // ~2.6 MiB and every real entry round-trips byte for byte.
  await withServer({ root, noSettings: true, extraArgs: ['--folder-zip-max-bytes', '8M'] }, async (server) => {
    const res = await rawFetch(`${server.url}/large-folder/?download=zip`, identity);
    t.eq('real large folder zip under 8M downloads as a ZIP attachment', [res.status, res.headers.get('content-type'), (res.headers.get('content-disposition') || '').includes('filename="large-folder.zip"'), res.headers.get('content-length'), String(res.buffer.length)], [200, 'application/zip', true, String(res.buffer.length), String(res.buffer.length)]);
    t.eq('real large folder zip is above the rejected 2M limit and below 8M', [res.buffer.length > 2 * MIB, res.buffer.length < 8 * MIB], [true, true]);
    const entries = zipEntries(res.buffer);
    const byName = new Map(entries.map((entry) => [entry.name, entry]));
    t.eq('real large folder zip lists the folder and both real files', ['large-folder/', 'large-folder/big.txt', 'large-folder/second.txt'].map((name) => byName.has(name)), [true, true, true]);
    const bigEntry = byName.get('large-folder/big.txt');
    const secondEntry = byName.get('large-folder/second.txt');
    t.eq('real large folder zip keeps big.txt size, bytes and end marker', [bigEntry?.size, bigEntry?.data.equals(folderBig), bigEntry?.text.includes('END LARGE_BIG_TXT_END')], [folderBig.length, true, true]);
    t.eq('real large folder zip keeps second.txt size, bytes and end marker', [secondEntry?.size, secondEntry?.data.equals(folderSecond), secondEntry?.text.includes('END LARGE_SECOND_TXT_END')], [folderSecond.length, true, true]);
    t.eq('real large folder zip contains only the large-folder subtree', entries.every((entry) => entry.name.startsWith('large-folder/')), true);
  });
}
