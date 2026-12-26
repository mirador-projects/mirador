// SCH-01: entry, scope, scanning and name/content matching.
import { symlink, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import { parseSearch, search, pageForm, topbarForm, writeZip, fetchText } from './_query-helpers.mjs';

export async function run(t, ctx) {
  const root = ctx.fixtureRoot;
  // Dynamic archive container and symlinks for the scan boundary.
  await writeZip(join(root, 'sample.zip'), [['docs/a.md', 'archiveproof inner\n']]);
  let hasSymlinks = false;
  if (process.platform !== 'win32') {
    const outside = join(ctx.fixtureTempDir, 'outside');
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'out.md'), 'needleoutside\n');
    await symlink(outside, join(root, 'outside-link'));
    await symlink(join(root, 'doc.md'), join(root, 'linked.md'));
    hasSymlinks = true;
  }

  await withServer({ root, unitName: 'search-01' }, async (server) => {
    // ---------- entry, real-file priority, methods, HEAD ----------
    const real = await fetchText(`${server.url}/search`);
    t.eq('SCH-01 marker-less /search serves the real file', real.status === 200 && real.text.includes('real search file') && !real.text.includes('search-page-form'), true);
    const wrongMarker = await fetchText(`${server.url}/search?__mirador=foo&q=needle`);
    t.eq('SCH-01 wrong marker also falls back to the real file', wrongMarker.status === 200 && wrongMarker.text.includes('real search file') && !wrongMarker.text.includes('search-page-form'), true);
    const marker = await fetchText(`${server.url}/search?__mirador=search&q=needle`);
    t.eq('SCH-01 marker route wins over the real file', marker.status === 200 && marker.text.includes('class="search-page-form"') && !marker.text.includes('real search file'), true);

    const trailing = await fetchText(`${server.url}/search/`, { redirect: 'manual' });
    t.eq('SCH-01 /search/ has no route and returns the 404 error page', trailing.status === 404 && trailing.text.includes('data-error-page="1"'), true);

    const getSearch = await fetchText(`${server.url}/search?__mirador=search&q=needle`);
    const headSearch = await fetch(`${server.url}/search?__mirador=search&q=needle`, { method: 'HEAD', redirect: 'manual' });
    const headLength = Number(headSearch.headers.get('content-length') || 0);
    t.eq('SCH-01 HEAD /search returns headers and no body', headSearch.status === 200 && (await headSearch.text()) === '' && (headSearch.headers.get('content-type') || '').startsWith('text/html'), true);
    t.eq('SCH-01 HEAD content-length matches the GET page size', headLength === Buffer.byteLength(getSearch.text), true);
    const headReal = await fetch(`${server.url}/search`, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
    });
    t.eq('SCH-01 HEAD on the real file keeps its length and empty body', headReal.status === 200 && (await headReal.text()) === '' && Number(headReal.headers.get('content-length') || 0) === Buffer.byteLength(real.text), true);

    for (const method of ['POST', 'PUT', 'OPTIONS']) {
      const response = await fetch(`${server.url}/search?__mirador=search&q=needle`, { method, redirect: 'manual' });
      t.eq(`SCH-01 ${method} /search is framework 405`, response.status === 405 && response.headers.get('allow') === 'GET,HEAD' && (await response.text()) === '', true);
    }

    // ---------- q trim/empty/multiword/Chinese/special chars ----------
    const needle = await search(server, { q: 'needle' });
    t.eq('SCH-01 full needle scan reports exact file/folder/result counts', JSON.stringify(needle.meta?.labels) === JSON.stringify(['12 个文件', '1 个文件夹', '15 条结果']) && needle.meta.exact === '1', true, JSON.stringify(needle.meta));
    t.eq('SCH-01 needle groups are folder, basename, then content by kind and path', JSON.stringify(needle.names) === JSON.stringify([
      'needle-folder/', 'needle-notes.md', '.hidden-note.md', 'big.md', 'CaseFile.md', 'doc.md',
      'needle-folder/inside.md', 'nested/child.md', 'small.md', 'data.json', 'notes.foo', 'plain.txt', 'utf16.txt',
    ]), true, JSON.stringify(needle.names));
    t.eq('SCH-01 hidden files are searched but hidden dirs and node_modules are skipped', needle.names.includes('.hidden-note.md') && !needle.names.some((name) => name.includes('secret.md') || name.includes('skip.md')), true);
    t.eq('SCH-01 binary/blob and utf-32 files do not yield content hits', !needle.names.some((name) => ['blob.dat', 'broken-utf32.md', 'utf16-nobom.dat', 'image.png'].some((part) => name.includes(part))), true);
    t.eq('SCH-01 needle hits link to decoded lines', needle.groups.find((group) => group.name === 'doc.md')?.hits.map((hit) => hit.href).join('|') === '/doc.md#L3|/doc.md#L7|/doc.md#L11', true);
    t.eq('SCH-01 folder results have no hit rows', needle.groups[0].hits.length === 0 && needle.groups[0].kind === 'folder', true);

    const padded = await fetchText(`${server.url}/search?__mirador=search&q=${encodeURIComponent('  needle  ')}`);
    const paddedParsed = parseSearch(padded.text);
    t.eq('SCH-01 q is trimmed and reflected in title/input/links', padded.text.includes('<h1>搜索 “needle”</h1>') && pageForm(padded.text).q === 'needle' && topbarForm(padded.text).q === 'needle' && JSON.stringify(paddedParsed.names) === JSON.stringify(needle.names), true);

    const upper = await search(server, { q: 'NEEDLE' });
    t.eq('SCH-01 matching is case-insensitive', JSON.stringify(upper.names) === JSON.stringify(needle.names) && upper.html.includes('<h1>搜索 “NEEDLE”</h1>'), true);
    const mixed = await search(server, { q: 'CaseNeedle' });
    t.eq('SCH-01 basename/body matching is case-insensitive', mixed.names.join('|') === 'CaseFile.md' && mixed.groups[0].match === 'content' && mixed.groups[0].hits[0].href === '/CaseFile.md#L1', true);
    const both = await search(server, { q: 'case' });
    t.eq('SCH-01 basename + content hits count as one group in the name tier', both.names.join('|') === 'CaseFile.md|doc.md' && both.groups[0].match === 'name' && both.groups[0].hitsCount === 2 && both.groups[0].count === '2 条结果', true);

    for (const [label, query] of [['absent', undefined], ['empty', ''], ['spaces', '   ']]) {
      const url = query === undefined
        ? `${server.url}/search?__mirador=search`
        : `${server.url}/search?__mirador=search&q=${encodeURIComponent(query)}`;
      const page = await fetchText(url);
      const parsed = parseSearch(page.text);
      t.eq(`SCH-01 empty query (${label}) renders the initial page`, parsed.meta === null && parsed.body['data-search-state'] === undefined && parsed.empty === '在上方输入关键词开始搜索。' && page.text.includes('<h1>搜索</h1>') && page.text.includes('<title>搜索 · mirador</title>'), true);
      t.eq(`SCH-01 empty query (${label}) keeps the marker form`, pageForm(page.text).marker === 'search' && pageForm(page.text).q === '', true);
    }

    const multiword = await search(server, { q: 'needle line' });
    t.eq('SCH-01 multiword query matches within one line only', multiword.names.join('|') === 'doc.md' && multiword.groups[0].hits[0].href === '/doc.md#L3', true);
    const noCross = await search(server, { q: 'needle folder' });
    t.eq('SCH-01 multiword query does not match across fields/lines', noCross.groups.length === 0 && noCross.empty === '没有找到相关内容。请换一个更短的关键词。', true);

    const chinese = await search(server, { q: '关键词' });
    t.eq('SCH-01 Chinese name + content matching and encoded links', chinese.names.join('|') === '中文 关键词.md' && chinese.groups[0].hitsCount === 3 && chinese.groups[0].href === `/${encodeURIComponent('中文 关键词.md')}` && chinese.groups[0].hits.map((hit) => hit.href).join('|') === `/${encodeURIComponent('中文 关键词.md')}#L1|/${encodeURIComponent('中文 关键词.md')}#L3`, true, JSON.stringify(chinese.groups[0]));

    const hostile = await fetchText(`${server.url}/search?__mirador=search&q=${encodeURIComponent('" <b>&\'')}`);
    t.eq('SCH-01 special query chars are HTML-escaped in h1/input/title', hostile.text.includes('<h1>搜索 “&quot; &lt;b&gt;&amp;&#39;”</h1>') && hostile.text.includes('value="&quot; &lt;b&gt;&amp;&#39;"') && hostile.text.includes('<title>搜索 &quot; &lt;b&gt;&amp;&#39; · mirador</title>') && !hostile.text.includes('<b>'), true);

    // ---------- scanning rules ----------
    for (const [q, expected] of [
      ['HIDDENNEEDLE', []],
      ['hiddenfileneedle', ['.hidden-note.md']],
      ['UnknownExtNeedle', ['notes.foo']],
      ['编码', ['gbk.txt']],
      ['检索', ['utf16.txt']],
      ['utf16bomtoken', ['utf16-bom.dat']],
      ['utf16nobomtoken', ['utf16-nobom.txt']],
      ['utf32only', []],
      ['htmltoken', ['manual.html', 'manual.xhtml']],
      ['mdxtoken', ['code.mdx']],
      ['rstoken', ['code.rs']],
      ['image', ['image.png']],
      ['blob', ['blob.dat']],
    ]) {
      const page = await search(server, { q });
      t.eq(`SCH-01 scanning rule for q=${q}`, JSON.stringify(page.names) === JSON.stringify(expected), true, JSON.stringify(page.names));
    }
    const hiddenDir = await search(server, { q: 'HIDDENNEEDLE' });
    t.eq('SCH-01 hidden and skipped directories never leak content', hiddenDir.groups.length === 0, true);
    const html = await search(server, { q: 'htmltoken' });
    t.eq('SCH-01 HTML/XHTML content hits open ?raw=1 source lines', html.groups[0].kind === 'text' && html.groups[0].hits.map((hit) => hit.href).join('|') === '/manual.html?raw=1#L1|/manual.html?raw=1#L2' && html.groups[1].hits[0].href === '/manual.xhtml?raw=1#L1', true);
    const foo = await search(server, { q: 'UnknownExtNeedle' });
    t.eq('SCH-01 unknown-extension ASCII text is sniffed and searched', foo.groups[0]?.kind === 'text' && foo.groups[0]?.hits[0]?.href === '/notes.foo#L1', true);
    const blob = await search(server, { q: 'blob' });
    t.eq('SCH-01 NUL-binary content is skipped but its basename still matches', blob.names.join('|') === 'blob.dat' && blob.groups[0].kind === 'file' && blob.groups[0].hits.length === 0, true);
    const bothBlob = await search(server, { q: 'Needle' });
    t.eq('SCH-01 binary file never yields a content hit for Needle', !bothBlob.names.some((name) => name.includes('blob.dat')), true);
    const broken = await search(server, { q: 'broken' });
    t.eq('SCH-01 UTF-32 decode failure keeps the name hit on the parent directory', broken.names.join('|') === 'broken-utf32.md' && broken.groups[0].href === '/' && broken.groups[0].returnDir === '/' && broken.groups[0].returnFile === 'broken-utf32.md' && broken.groups[0].scene === 'generic', true, JSON.stringify(broken.groups[0]));
    const brokenContent = await search(server, { q: 'utf32only' });
    t.eq('SCH-01 undecodable UTF-32 content is not searchable', brokenContent.groups.length === 0, true);

    if (hasSymlinks) {
      const outside = await search(server, { q: 'needleoutside' });
      t.eq('SCH-01 symlinked directory target is not walked', outside.groups.length === 0, true);
      const linked = await search(server, { q: 'linked' });
      t.eq('SCH-01 symlinked file is not indexed', linked.groups.length === 0, true);
      const scoped = await search(server, { q: 'needle', dir: 'outside-link', raw: true });
      t.eq('SCH-01 symlink scope outside the root is rejected', scoped.status === 302 && scoped.headers.get('location') === '/search?__mirador=search&q=needle', true);
    }

    // ---------- archive container: name only, never a scope ----------
    const archiveContent = await search(server, { q: 'archiveproof' });
    t.eq('SCH-01 archive inner files are not indexed, only real files match', archiveContent.names.join('|') === 'archive-real.md', true);
    const zipName = await search(server, { q: 'sample' });
    t.eq('SCH-01 archive container is a name-only File result with extract scene', zipName.names.join('|') === 'sample.zip' && zipName.groups[0].kind === 'file' && zipName.groups[0].scene === 'extract', true);
    const innerDocs = await search(server, { q: 'docs' });
    t.eq('SCH-01 archive virtual folder names are not searchable', innerDocs.groups.length === 0, true);
    const archiveScope = await search(server, { q: 'archiveproof', dir: 'sample.zip/docs', raw: true });
    t.eq('SCH-01 archive virtual path is rejected as a scope with a 302', archiveScope.status === 302 && archiveScope.headers.get('location') === '/search?__mirador=search&q=archiveproof', true);
    const archiveDir = await fetchText(`${server.url}/sample.zip/docs/`);
    t.eq('SCH-01 archive virtual pages carry no scope in the topbar search', archiveDir.status === 200 && topbarForm(archiveDir.text).dir === null && topbarForm(archiveDir.text).openHref === '/search?__mirador=search', true);

    // ---------- dir scope parsing ----------
    for (const [uri, dir, href] of [
      ['/', null, '/search?__mirador=search'],
      ['/nested/', 'nested', '/search?__mirador=search&dir=nested'],
      ['/nested/child.md', 'nested', '/search?__mirador=search&dir=nested'],
      ['/doc.md', null, '/search?__mirador=search'],
      ['/needle-folder/', 'needle-folder', '/search?__mirador=search&dir=needle%2Dfolder'],
      ['/.hidden/secret.md', null, '/search?__mirador=search'],
      ['/node_modules/skip.md', null, '/search?__mirador=search'],
    ]) {
      const page = await fetchText(`${server.url}${uri}`);
      const top = topbarForm(page.text);
      t.eq(`SCH-01 topbar scope for ${uri}`, top.dir === dir && top.openHref === href, true, JSON.stringify({ dir: top.dir, href: top.openHref }));
    }
    const scoped = await search(server, { q: 'needle', dir: 'nested' });
    t.eq('SCH-01 scope subtree ranks first without filtering global results', scoped.names[0] === 'nested/child.md' && scoped.names.length === needle.names.length && JSON.stringify(scoped.meta.labels) === JSON.stringify(needle.meta.labels), true);
    t.eq('SCH-01 scope is normalized in form/topbar links', pageForm(scoped.html).dir === 'nested' && topbarForm(scoped.html).dir === 'nested', true);
    for (const dir of ['nested/', '/nested']) {
      const page = await fetchText(`${server.url}/search?__mirador=search&q=needle&dir=${encodeURIComponent(dir)}`);
      t.eq(`SCH-01 scope ${JSON.stringify(dir)} trims slashes`, page.status === 200 && pageForm(page.text).dir === 'nested', true);
    }
    const selfScoped = await search(server, { q: 'needle', dir: 'needle-folder' });
    t.eq('SCH-01 scoped folder result is hidden for its own scope', selfScoped.names[0] === 'needle-folder/inside.md' && !selfScoped.names.includes('needle-folder/'), true);
    const nestedInNested = await search(server, { q: 'nested', dir: 'nested' });
    t.eq('SCH-01 ancestor-only name yields nothing when scoped to that folder', nestedInNested.groups.length === 0 && nestedInNested.empty === '没有找到相关内容。请换一个更短的关键词。', true);

    for (const dir of ['..', 'nested/..', '.hidden', 'node_modules', 'doc.md', 'missing', 'nested/child.md', 'nested\\..', 'nested\0', '', '/', '.', 'sample.zip/docs', 'search']) {
      const response = await fetchText(`${server.url}/search?__mirador=search&q=needle&dir=${encodeURIComponent(dir)}`, { redirect: 'manual' });
      t.eq(`SCH-01 invalid scope ${JSON.stringify(dir)} redirects and drops dir`, response.status === 302 && response.headers.get('location') === '/search?__mirador=search&q=needle', true, `${response.status} ${response.headers.get('location')}`);
    }
    const redirectCursor = await fetchText(`${server.url}/search?__mirador=search&q=${encodeURIComponent('  needle  ')}&dir=missing&cursor=12`, { redirect: 'manual' });
    t.eq('SCH-01 redirect keeps trimmed q and parsed cursor', redirectCursor.status === 302 && redirectCursor.headers.get('location') === '/search?__mirador=search&q=needle&cursor=12', true);
    const redirectEmpty = await fetchText(`${server.url}/search?__mirador=search&q=%20%20&dir=missing&cursor=7`, { redirect: 'manual' });
    t.eq('SCH-01 redirect with empty q keeps q= and cursor', redirectEmpty.headers.get('location') === '/search?__mirador=search&q=&cursor=7', true);
    const redirectSpecial = await fetchText(`${server.url}/search?__mirador=search&q=${encodeURIComponent('a&b=c d')}&dir=missing&cursor=12`, { redirect: 'manual' });
    t.eq('SCH-01 redirect percent-encodes q with NON_ALPHANUMERIC', redirectSpecial.headers.get('location') === '/search?__mirador=search&q=a%26b%3Dc%20d&cursor=12', true, redirectSpecial.headers.get('location'));
    const redirectBadCursor = await fetchText(`${server.url}/search?__mirador=search&q=needle&dir=missing&cursor=abc`, { redirect: 'manual' });
    t.eq('SCH-01 redirect drops an unparseable cursor', redirectBadCursor.headers.get('location') === '/search?__mirador=search&q=needle', true);
  });

  // ---------- max-preview ----------
  await withServer({ root, extraArgs: ['--max-preview', '20'], unitName: 'search-01-preview' }, async (server) => {
    t.eq('SCH-01 oversize content is skipped', (await search(server, { q: 'bigproof' })).groups.length === 0 && (await search(server, { q: 'overproof' })).groups.length === 0, true);
    t.eq('SCH-01 files at the exact preview limit are still scanned', (await search(server, { q: 'edgeproof' })).names.join('|') === 'edge.md' && (await search(server, { q: 'smallproof' })).names.join('|') === 'small.md', true);
    const bigName = await search(server, { q: 'big' });
    t.eq('SCH-01 oversize file keeps a name hit without content rows', bigName.names.join('|') === 'big.md' && bigName.groups[0].match === 'name' && bigName.groups[0].hitsCount === 1 && bigName.groups[0].count === '1 条结果', true);
    const needle = await search(server, { q: 'needle' });
    t.eq('SCH-01 preview-limited scan omits oversize content hits but keeps names', !needle.names.includes('big.md') && !needle.names.includes('doc.md') && needle.names.includes('small.md') && needle.names.includes('needle-notes.md') && needle.names.includes('CaseFile.md') && needle.names.includes('plain.txt'), true, JSON.stringify(needle.names));
    t.eq('SCH-01 preview skipping never marks truncation', !needle.html.includes('data-search-truncated') && !needle.html.includes('已显示'), true);
  });

  // ---------- content-search plugin off ----------
  const offUnit = 'search-01-off';
  await withServer({
    root,
    unitName: offUnit,
    setupConfig: async (configDir) => {
      await mkdir(join(configDir, 'instances', offUnit), { recursive: true });
      await writeFile(join(configDir, 'instances', offUnit, 'settings.toml'), '[plugins]\next-search-content = false\n');
    },
  }, async (server) => {
    const page = await search(server, { q: 'needle' });
    t.eq('SCH-01 content plugin off searches names only', page.names.join('|') === 'needle-folder/|needle-notes.md' && JSON.stringify(page.meta.labels) === JSON.stringify(['1 个文件', '1 个文件夹', '2 条结果']), true, JSON.stringify({ names: page.names, meta: page.meta }));
    t.eq('SCH-01 content plugin off reclassifies basename hits as File', page.groups[1].kind === 'file' && page.groups[1].match === 'name', true);
    const contentOnly = await search(server, { q: 'UnknownExtNeedle' });
    t.eq('SCH-01 content plugin off hides content-only matches', contentOnly.groups.length === 0, true);
    t.eq('SCH-01 content plugin off swaps page/topbar placeholders', pageForm(page.html).placeholder === '搜索文件名' && topbarForm(page.html).placeholder === '搜索文件名', true);
    const emptyPage = await fetchText(`${server.url}/search?__mirador=search`);
    t.eq('SCH-01 content plugin off swaps the empty-page subtitle', emptyPage.text.includes('只搜索文件名；启用内容搜索插件后会同时扫描可识别文本内容。'), true);
  });

  // ---------- no-search ----------
  await withServer({ root, extraArgs: ['--no-search'], unitName: 'search-01-nosearch' }, async (server) => {
    const blocked = await fetchText(`${server.url}/search?__mirador=search&q=needle`, { redirect: 'manual' });
    t.eq('SCH-01 --no-search route returns the shared 404 page', blocked.status === 404 && blocked.text.includes('data-error-page="1"') && blocked.text.includes('搜索功能未开启') && !blocked.text.includes('search-page-form'), true);
    const realUnderNoSearch = await fetchText(`${server.url}/search`);
    t.eq('SCH-01 --no-search still serves a real file named search without the marker', realUnderNoSearch.status === 200 && realUnderNoSearch.text.includes('real search file') && !realUnderNoSearch.text.includes('search-page-form'), true);
    for (const uri of ['/', '/nested/', '/nested/child.md', '/missing-page']) {
      const page = await fetchText(`${server.url}${uri}`);
      t.eq(`SCH-01 --no-search page ${uri} has no search entry/link/popup/form`, !page.text.includes('search-wrap') && !page.text.includes('search-open') && !page.text.includes('search-pop') && !page.text.includes('id="search-form"') && !page.text.includes('class="search-page-form"'), true);
      const islands = /data-islands="([^"]*)"/.exec(page.text)?.[1] || '';
      t.eq(`SCH-01 --no-search page ${uri} omits the search island`, !islands.split(' ').includes('search'), true, islands);
    }
  });
}
