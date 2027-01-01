// SEC-10: multi-root prefix routing, root-name parsing and cross-root
// isolation. Real binary + raw HTTP; no browser required.
import { cp, mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fetchText, withServer } from '../../support/harness.mjs';
import { navHrefs, navNode, navNodePath, parseJson, writeEncryptedZip } from '../browse/_helpers.mjs';
import { IS_WINDOWS, rawRequest } from './_boundary-helpers.mjs';

const enc = (name) => encodeURIComponent(name);
const prefix = (name) => `/${enc(name)}/`;
const pageUrl = (name, rel = '') => `/${enc(name)}/${rel}`;

async function write(root, rel, content) {
  const path = join(root, rel);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

async function seed(ctx) {
  const shared = ctx.fixtureRoot;
  const temp = ctx.fixtureTempDir;
  const design = join(temp, 'design');
  const space = join(temp, 'space root');
  const dotted = join(temp, 'v1.2-a_b');
  const upper = join(temp, 'case-upper');
  const lower = join(temp, 'case-lower');
  const outside = join(temp, 'outside');
  const sibling = join(temp, 'shared-sibling');

  // Real ZipCrypto archives are generated in-domain (password `secret`) so the
  // scenario does not depend on another category's fixture.
  await writeEncryptedZip(join(shared, 'encrypted.zip'), [{ name: 'secret.txt', data: 'secret payload\n' }], 'secret');
  await writeEncryptedZip(join(shared, 'sub', 'encrypted.zip'), [{ name: 'secret.txt', data: 'secret payload\n' }], 'secret');
  await cp(shared, design, { recursive: true });
  await cp(shared, space, { recursive: true });
  await write(shared, 'shared-only.md', 'shared_only_marker\n');
  await write(design, 'secret.txt', 'design_secret_marker\n');
  await write(design, 'design-only.md', 'design_only_marker\n');
  await write(space, 'space-only.md', 'space_only_marker\n');
  await write(space, '_nav', 'real_nav_file_marker\n');
  await write(space, '_archive', 'real_archive_file_marker\n');
  await write(dotted, 'doc.md', '# Dotted\n\ndotted_root_marker\n');
  await write(dotted, '_nav/inside.md', '# Inside\n\ndotted_inside_marker\n');
  await write(dotted, '_archive/note.md', '# Note\n\ndotted_note_marker\n');
  await write(upper, 'which.txt', 'upper_root_marker\n');
  await write(lower, 'which.txt', 'lower_root_marker\n');
  await write(outside, 'outside_secret.txt', 'outside_secret_marker\n');
  await write(sibling, 'secret.txt', 'sibling_secret_marker\n');
  if (!IS_WINDOWS) {
    const links = [
      ['alias.md', join(shared, 'doc.md')],
      ['aliasdir', join(shared, 'sub')],
      ['escape-design', join(design, 'secret.txt')],
      ['escape-design-dir', design],
      ['escape-outside', join(outside, 'outside_secret.txt')],
      ['escape-outside-dir', outside],
      ['escape-sibling', join(sibling, 'secret.txt')],
    ];
    for (const [name, target] of links) await symlink(target, join(shared, name));
  }
  return { shared, design, space, dotted, upper, lower, outside, sibling };
}

function cookieOf(headers) {
  const raw = headers.get ? headers.get('set-cookie') : headers['set-cookie'];
  return (raw || '').split(';')[0].trim();
}

export async function runSec10(t, ctx) {
  const roots = await seed(ctx);
  const shared = roots.shared;
  const allRoots = [
    { name: '文档', path: shared },
    { name: '副本', path: shared },
    { name: '设计', path: roots.design },
    { name: 'space root', path: roots.space },
    { name: 'v1.2-a_b', path: roots.dotted },
    { name: 'Docs', path: roots.upper },
    { name: 'docs', path: roots.lower },
  ];
  const doc = prefix('文档');
  const copy = prefix('副本');
  const designPrefix = prefix('设计');
  const spacePrefix = prefix('space root');
  const dottedPrefix = prefix('v1.2-a_b');

  await withServer({ roots: allRoots, noSettings: true }, async (server) => {
    const base = server.url;

    // ---------- Selection page ----------
    const home = await fetchText(`${base}/`);
    t.eq('SEC-10 selection page status', home.status, 200);
    t.includes('SEC-10 selection page title', home.text, '<title>选择目录 · mirador</title>');
    t.includes('SEC-10 selection page is the roots document', home.text, 'data-page="roots"');
    t.includes('SEC-10 selection page mounts appearance and roots only', home.text, 'data-islands="appearance roots"');
    t.eq('SEC-10 selection page has no app shell', home.text.includes('data-app-shell') || home.text.includes('class="topbar"') || home.text.includes('id="nav-panel"'), false);
    t.includes('SEC-10 selection page uses origin assets', home.text, 'href="/_assets/app.css?__mirador=asset');
    t.excludes('SEC-10 selection page has no root-prefixed assets', home.text, `/${enc('文档')}/_assets`);
    const order = ['文档', '副本', '设计', 'space root', 'v1.2-a_b', 'Docs', 'docs'].map((name) => home.text.indexOf(`href="${prefix(name)}"`));
    t.eq('SEC-10 selection page lists every root', order.every((position) => position >= 0), true);
    t.eq('SEC-10 selection page keeps declaration order', order.every((position, index) => index === 0 || order[index - 1] < position), true);
    t.eq('SEC-10 selection page CSP stays nonce based', /script-src 'nonce-[0-9a-f]{32}'/.test(home.headers.get('content-security-policy') || ''), true);

    const apiRoot = await fetch(`${base}/`, { headers: { 'x-mirador-page': '1' }, redirect: 'manual' });
    const apiRootJson = parseJson(await apiRoot.text());
    t.eq('SEC-10 page API / is a document instruction', [apiRoot.status, apiRootJson?.kind, apiRootJson?.status], [200, 'document', 200]);
    const bypassSet = apiRoot.headers.get('set-cookie') || '';
    for (const needle of ['mirador_shell_bypass=', 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=30']) {
      t.includes(`SEC-10 bypass cookie has ${needle}`, bypassSet, needle);
    }
    const bypass = bypassSet.split(';')[0];
    t.eq('SEC-10 bypass token is 16 hex chars', /^mirador_shell_bypass=[0-9a-f]{16}$/.test(bypass), true);
    const strictNav = { accept: 'text/html', 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
    const bypassed = await rawRequest(server.port, '/', {
      headers: { ...strictNav, cookie: bypass },
    });
    t.eq('SEC-10 bypass cookie yields the selection document', [bypassed.status, bypassed.text.includes('data-page="roots"')], [200, true]);
    t.includes('SEC-10 bypass cookie is cleared after the document', bypassed.headers['set-cookie'] || '', 'Max-Age=0');

    // Strict top-level navigation enters the shell; missing dest and prefetch/
    // prerender/iframe hints stay direct and never consume the bypass cookie.
    const rootHomeUrl = prefix('文档');
    const shelled = await rawRequest(server.port, rootHomeUrl, { headers: strictNav });
    t.eq('SEC-10 strict top-level navigation enters the shell', shelled.status, 200);
    t.includes('SEC-10 shelled root page carries the app shell', shelled.text, 'data-app-shell');
    const noDest = { ...strictNav };
    delete noDest['sec-fetch-dest'];
    for (const [label, headers] of [
      ['missing dest', noDest],
      ['prefetch', { ...strictNav, 'sec-purpose': 'prefetch' }],
      ['prerender', { ...strictNav, purpose: 'prerender' }],
      ['iframe', { ...strictNav, 'sec-fetch-dest': 'iframe' }],
    ]) {
      const direct = await rawRequest(server.port, rootHomeUrl, { headers, fetchDefaults: false });
      t.eq('SEC-10 ' + label + ' stays direct', [direct.status, direct.text.includes('data-app-shell')], [200, false]);
      const notConsumed = await rawRequest(server.port, '/', { headers: { ...headers, cookie: bypass }, fetchDefaults: false });
      t.eq('SEC-10 ' + label + ' does not consume the bypass cookie', notConsumed.headers['set-cookie'] || '', '');
    }

    // ---------- Root routes, encoding and unknown roots ----------
    for (const [path, location] of [
      ['/%E6%96%87%E6%A1%A3?x=1&y=2', '/%E6%96%87%E6%A1%A3/?x=1&y=2'],
      ['/space%20root', '/space%20root/'],
      ['/v1.2-a_b', '/v1.2-a_b/'],
      ['/Docs?q=1', '/Docs/?q=1'],
    ]) {
      const res = await rawRequest(server.port, path);
      t.eq(`SEC-10 ${path} redirects to its root home`, [res.status, res.headers.location], [301, location]);
    }
    const docHome = await fetchText(`${base}${doc}`);
    t.eq('SEC-10 root home page status', docHome.status, 200);
    for (const needle of [
      'data-page="dir"',
      'data-current-path=""',
      'data-current-dir="1"',
      'data-root-name="文档"',
      `data-root-prefix="${doc}"`,
      `data-root-home="${doc}"`,
      'data-multi-root="1"',
      `data-nav-api="${doc}_nav"`,
      `id="nav-panel" data-root="文档"`,
      `<a class="nm" href="${doc}sub/"`,
      `href="${doc}sub/?download=zip"`,
      `<a class="dl" href="${doc}doc.md?download=1"`,
      `data-media-src="${doc}pic.png"`,
      `<a href="${doc}" data-loading-scene="generic">文档</a>`,
      `<a class="icon-btn brand" href="${doc}" aria-label="返回首页"`,
      '<a class="icon-btn roots-back" id="roots-back" href="/" aria-label="返回目录页" data-tip="返回目录页" data-loading-scene="generic">',
    ]) {
      t.includes(`SEC-10 文档 root page has ${needle}`, docHome.text, needle);
    }
    t.excludes('SEC-10 文档 root page has no unprefixed row links', docHome.text, 'href="/sub/"');
    t.excludes('SEC-10 文档 root page has no double prefix', docHome.text, `"${doc}${doc}`);

    const subPage = await fetchText(`${base}${pageUrl('文档', 'sub/')}`);
    t.eq('SEC-10 root subdirectory status', subPage.status, 200);
    t.includes('SEC-10 root subdirectory current path is root relative', subPage.text, 'data-current-path="sub" data-current-dir="1"');
    t.includes('SEC-10 root subdirectory rows are prefixed', subPage.text, `href="${doc}sub/child.md"`);
    t.includes('SEC-10 root subdirectory crumbs keep the root home', subPage.text, `<a href="${doc}" data-loading-scene="generic">文档</a><span class="icon material-symbols-rounded" data-icon="chevron_right" aria-hidden="true"></span><span class="current">sub</span>`);

    for (const [path, name, marker] of [
      ['/Docs/', 'Docs', 'data-file="which.txt"'],
      ['/docs/', 'docs', 'data-file="which.txt"'],
      ['/space%20root/', 'space root', 'data-file="space-only.md"'],
      ['/v1.2-a_b/', 'v1.2-a_b', 'data-file="doc.md"'],
    ]) {
      const res = await fetchText(`${base}${path}`);
      t.eq(`SEC-10 ${path} resolves its own root`, [res.status, res.text.includes(`data-root-name="${name}"`), res.text.includes(marker)], [200, true, true]);
    }
    const upperDoc = await fetchText(`${base}${pageUrl('Docs', 'which.txt')}`);
    const lowerDoc = await fetchText(`${base}${pageUrl('docs', 'which.txt')}`);
    t.eq('SEC-10 case-sensitive roots keep distinct files', [upperDoc.text.includes('upper_root_marker'), upperDoc.text.includes('lower_root_marker'), lowerDoc.text.includes('lower_root_marker'), lowerDoc.text.includes('upper_root_marker')], [true, false, true, false]);
    for (const path of ['/DOCS/', '/space+root/', '/%E6%96%87%E6%A1%A3%20/', '/%20%E6%96%87%E6%A1%A3/']) {
      const res = await rawRequest(server.port, path);
      t.eq(`SEC-10 ${path} is an unknown root`, res.status, 404);
    }

    for (const path of ['/unknown/', '/unknown/doc.md', '/%E2%98%83/']) {
      const res = await rawRequest(server.port, path);
      t.eq(`SEC-10 unknown root ${path} is 404`, res.status, 404);
      t.includes(`SEC-10 unknown root ${path} renders the error page`, res.text, 'data-error-page="1"');
      t.eq(`SEC-10 unknown root ${path} has no root chrome`, {
        rootName: res.text.includes('data-root-name=""'),
        prefix: res.text.includes('data-root-prefix="/"'),
        multi: res.text.includes('data-multi-root="0"'),
        navPanel: res.text.includes('id="nav-panel"'),
        navToggle: res.text.includes('id="nav-toggle"'),
        crumbs: res.text.includes('class="crumbs"'),
        navIsland: /data-islands="[^"]*\bnav\b/.test(res.text),
        home: res.text.includes('href="/"'),
      }, { rootName: true, prefix: true, multi: true, navPanel: false, navToggle: false, crumbs: false, navIsland: false, home: true });
    }

    // ---------- Traversal and symlink boundaries ----------
    for (const [path, marker] of [
      [`/${enc('文档')}/../${enc('设计')}/secret.txt`, 'design_secret_marker'],
      ['/%E6%96%87%E6%A1%A3/%2e%2e/%E8%AE%BE%E8%AE%A1/secret.txt', 'design_secret_marker'],
      [`/${enc('文档')}/sub/..%2F..%2F${enc('设计')}%2Fsecret.txt`, 'design_secret_marker'],
      [`/${enc('文档')}/..%2F..%2Fetc%2Fpasswd`, 'root:x:'],
    ]) {
      const res = await rawRequest(server.port, path);
      t.eq(`SEC-10 traversal ${path} is forbidden`, res.status, 403);
      t.excludes(`SEC-10 traversal ${path} leaks no bytes`, res.text, marker);
    }
    for (const path of [`/../${enc('文档')}/secret.txt`, '/%2e%2e/%E6%96%87%E6%A1%A3/secret.txt', '/%2e%2e/%2e%2e/etc/passwd', '/%2Fetc%2Fpasswd']) {
      const res = await rawRequest(server.port, path);
      t.eq(`SEC-10 top-level escape ${path} is 404`, res.status, 404);
      t.excludes(`SEC-10 top-level escape ${path} leaks no bytes`, res.text, 'root:x:');
    }
    for (const path of [`/${enc('文档')}/sub%5Cchild.md`, `/${enc('文档')}/doc.md%00.png`, `/${enc('文档')}/%FF`, '/%FF/']) {
      const res = await rawRequest(server.port, path);
      t.eq(`SEC-10 malformed ${path} is 400`, res.status, 400);
      t.includes(`SEC-10 malformed ${path} explains the error`, res.text, '地址格式不正确');
    }
    const encodedSlash = await rawRequest(server.port, '/%E6%96%87%E6%A1%A3%2Fdoc.md');
    t.eq('SEC-10 encoded slash after the root resolves as a path separator', [encodedSlash.status, encodedSlash.text.includes('sec10_doc_marker')], [200, true]);
    const encodedEscape = await rawRequest(server.port, '/%E6%96%87%E6%A1%A3%2F..%2F%E8%AE%BE%E8%AE%A1%2Fsecret.txt');
    t.eq('SEC-10 encoded slash traversal is forbidden', encodedEscape.status, 403);
    t.excludes('SEC-10 encoded slash traversal leaks no bytes', encodedEscape.text, 'design_secret_marker');

    const docPage = await fetchText(`${base}${pageUrl('文档', 'doc.md')}`);
    t.eq('SEC-10 root document status', docPage.status, 200);
    t.includes('SEC-10 root document serves its own root', docPage.text, 'sec10_doc_marker');
    t.excludes('SEC-10 root document does not serve another root', docPage.text, 'design_secret_marker');
    const designSecret = await fetchText(`${base}${pageUrl('设计', 'secret.txt')}`);
    t.eq('SEC-10 second root secret belongs to 设计', [designSecret.status, designSecret.text.includes('design_secret_marker'), designSecret.text.includes('sec10_secret_marker')], [200, true, false]);
    const designHome = await fetchText(`${base}${designPrefix}`);
    t.eq('SEC-10 设计 lists its own entries', [designHome.text.includes('data-file="design-only.md"'), designHome.text.includes('data-file="shared-only.md"')], [true, false]);

    const noSlash = await rawRequest(server.port, '/%E6%96%87%E6%A1%A3/sub');
    t.eq('SEC-10 root subdirectory without slash redirects', [noSlash.status, noSlash.headers.location], [301, '/%E6%96%87%E6%A1%A3/sub/']);
    const withQuery = await rawRequest(server.port, '/%E6%96%87%E6%A1%A3/sub?x=1&y=2');
    t.eq('SEC-10 root subdirectory redirect keeps the query', [withQuery.status, withQuery.headers.location], [301, '/%E6%96%87%E6%A1%A3/sub/?x=1&y=2']);
    t.eq('SEC-10 file trailing slash in a root is 404', (await rawRequest(server.port, '/%E6%96%87%E6%A1%A3/doc.md/')).status, 404);

    if (!IS_WINDOWS) {
      for (const [rel, marker] of [
        ['alias.md', 'sec10_doc_marker'],
        ['aliasdir/child.md', 'sec10_child_marker'],
      ]) {
        const res = await rawRequest(server.port, `/${enc('文档')}/${rel}`);
        t.eq(`SEC-10 in-root symlink ${rel} works`, [res.status, res.text.includes(marker)], [200, true]);
      }
      for (const [rel, marker] of [
        ['escape-design', 'design_secret_marker'],
        ['escape-design-dir/secret.txt', 'design_secret_marker'],
        ['escape-design-dir', 'design_secret_marker'],
        ['escape-outside', 'outside_secret_marker'],
        ['escape-outside-dir/outside_secret.txt', 'outside_secret_marker'],
        ['escape-sibling', 'sibling_secret_marker'],
      ]) {
        const res = await rawRequest(server.port, `/${enc('文档')}/${rel}`);
        t.eq(`SEC-10 cross-root/outside symlink ${rel} is 403`, res.status, 403);
        t.excludes(`SEC-10 symlink ${rel} leaks no bytes`, res.text, marker);
      }
    }

    // ---------- Root-scoped endpoints vs origin services ----------
    for (const path of ['/_nav?__mirador=nav', '/_archive?__mirador=archive', '/_search?__mirador=search&q=needle', '/unknown/_nav?__mirador=nav', '/unknown/_archive?__mirador=archive', '/unknown/_search?__mirador=search&q=needle']) {
      const res = await rawRequest(server.port, path);
      t.eq(`SEC-10 origin/unknown ${path} is 404`, res.status, 404);
      t.eq(`SEC-10 origin/unknown ${path} is not a JSON payload`, res.text.includes('"tree"'), false);
    }
    const originArchivePost = await rawRequest(server.port, '/_archive?__mirador=archive', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: 'path=encrypted.zip%2F&query=&password=secret',
    });
    t.eq('SEC-10 origin archive POST is 404 without a cookie', [originArchivePost.status, originArchivePost.headers['set-cookie'] || ''], [404, '']);
    const unknownArchivePost = await rawRequest(server.port, '/unknown/_archive?__mirador=archive', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'path=encrypted.zip%2F&query=&password=secret',
    });
    t.eq('SEC-10 unknown-root archive POST is 404', unknownArchivePost.status, 404);

    const nav = parseJson((await fetchText(`${base}${doc}_nav?__mirador=nav`)).text);
    t.eq('SEC-10 root nav payload names the root', [nav?.root, nav?.partial], ['文档', false]);
    const navSub = navNode(nav?.tree, 'sub');
    t.eq('SEC-10 nav dir node stays relative and unlinked', [navSub?.type, navSub?.path, navSub?.href], ['dir', 'sub', undefined]);
    const navChild = navNode(nav?.tree, 'child.md');
    t.eq('SEC-10 nav file node has a prefixed href and relative path', [navChild?.href, navChild?.path, navChild?.type, navChild?.loading_scene], [`${doc}sub/child.md`, 'sub/child.md', 'file', 'preview']);
    const navDoc = navNode(nav?.tree, 'doc.md');
    t.eq('SEC-10 nav root file href is prefixed', navDoc?.href, `${doc}doc.md`);
    const navPic = navNode(nav?.tree, 'pic.png');
    t.eq('SEC-10 nav media node keeps its prefixed href', [navPic?.href, navPic?.media], [`${doc}pic.png`, 'image']);
    const hrefs = navHrefs(nav?.tree);
    t.eq('SEC-10 all root nav hrefs are prefixed', hrefs.length > 0 && hrefs.every((href) => href.startsWith(doc)), true);
    t.excludes('SEC-10 root nav paths are not prefixed', JSON.stringify(nav?.tree || []), `"path":"${enc('文档')}/`);
    const activeNav = parseJson((await fetchText(`${base}${doc}_nav?__mirador=nav&active=sub/child.md`)).text);
    t.eq('SEC-10 active spine expands the root-relative path', Boolean(navNode(activeNav?.tree, 'child.md')), true);
    const lazy = parseJson((await fetchText(`${base}${doc}_nav?__mirador=nav&dir=sub`)).text);
    t.eq('SEC-10 lazy nav is root scoped', [lazy?.root, lazy?.dir, navNode(lazy?.nodes, 'child.md')?.href, navNode(lazy?.nodes, 'child.md')?.path], ['文档', 'sub', `${doc}sub/child.md`, 'sub/child.md']);
    for (const bad of ['..', '../%E8%AE%BE%E8%AE%A1', '/etc', 'sub/child.md']) {
      const res = await rawRequest(server.port, `/%E6%96%87%E6%A1%A3/_nav?__mirador=nav&dir=${bad}`);
      t.eq(`SEC-10 nav rejects dir=${bad}`, res.status, 404);
      t.excludes(`SEC-10 nav dir=${bad} leaks no bytes`, res.text, 'secret_marker');
    }
    const designNav = parseJson((await fetchText(`${base}${designPrefix}_nav?__mirador=nav`)).text);
    t.eq('SEC-10 second root nav names 设计', designNav?.root, '设计');
    const designHrefs = navHrefs(designNav?.tree);
    t.eq('SEC-10 second root nav hrefs are prefixed with 设计 only', [designHrefs.length > 0 && designHrefs.every((href) => href.startsWith(designPrefix)), designHrefs.some((href) => href.startsWith(doc))], [true, false]);

    t.eq('SEC-10 missing root _nav without marker is 404', (await rawRequest(server.port, '/%E6%96%87%E6%A1%A3/_nav')).status, 404);
    const archiveGet = await rawRequest(server.port, '/%E6%96%87%E6%A1%A3/_archive?__mirador=archive');
    t.eq('SEC-10 root _archive GET is 405 text', [archiveGet.status, archiveGet.headers['content-type']?.startsWith('text/plain'), archiveGet.text.includes('这个操作暂时不支持')], [405, true, true]);
    const archiveEmptyPost = await rawRequest(server.port, '/%E6%96%87%E6%A1%A3/_archive?__mirador=archive', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: '',
    });
    t.eq('SEC-10 root _archive empty form is a 400 error page', [archiveEmptyPost.status, archiveEmptyPost.text.includes('data-error-page="1"')], [400, true]);

    // Real _nav/_archive files win without the marker; real directories keep
    // their redirect/list semantics while the exact marker still targets the API.
    const realNav = await fetchText(`${base}${pageUrl('space root', '_nav')}`);
    t.eq('SEC-10 real _nav file wins without marker', [realNav.status, realNav.text.includes('real_nav_file_marker')], [200, true]);
    const realNavWrong = await fetchText(`${base}${pageUrl('space root', '_nav?__mirador=wrong')}`);
    t.eq('SEC-10 real _nav file wins with a wrong marker', [realNavWrong.status, realNavWrong.text.includes('real_nav_file_marker')], [200, true]);
    const realNavMarked = parseJson((await fetchText(`${base}${pageUrl('space root', '_nav?__mirador=nav')}`)).text);
    t.eq('SEC-10 marked nav wins over the real _nav file', [realNavMarked?.root, realNavMarked?.tree?.some((node) => node.name === '_nav')], ['space root', true]);
    const realArchive = await fetchText(`${base}${pageUrl('space root', '_archive')}`);
    t.eq('SEC-10 real _archive file wins without marker', [realArchive.status, realArchive.text.includes('real_archive_file_marker')], [200, true]);
    const realArchiveMarked = await rawRequest(server.port, '/space%20root/_archive?__mirador=archive');
    t.eq('SEC-10 marked archive endpoint wins over the real file', [realArchiveMarked.status, realArchiveMarked.text.includes('real_archive_file_marker'), realArchiveMarked.text.includes('这个操作暂时不支持')], [405, false, true]);
    const realArchiveUnmarkedPost = await rawRequest(server.port, '/space%20root/_archive', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: '',
    });
    t.eq('SEC-10 unmarked POST on a real _archive file stays an error page', [realArchiveUnmarkedPost.status, realArchiveUnmarkedPost.text.includes('data-error-page="1"')], [405, true]);

    const navDir = await rawRequest(server.port, '/v1.2-a_b/_nav');
    t.eq('SEC-10 real _nav directory redirects to its listing', [navDir.status, navDir.headers.location], [301, '/v1.2-a_b/_nav/']);
    const navDirList = await fetchText(`${base}${pageUrl('v1.2-a_b', '_nav/')}`);
    t.eq('SEC-10 real _nav directory lists children', [navDirList.status, navDirList.text.includes('data-file="inside.md"')], [200, true]);
    const navDirMarkerList = await fetchText(`${base}${pageUrl('v1.2-a_b', '_nav/?__mirador=nav')}`);
    t.eq('SEC-10 trailing-slash _nav/ ignores the marker', [navDirMarkerList.status, navDirMarkerList.text.includes('data-file="inside.md"'), navDirMarkerList.text.includes('"tree"')], [200, true, false]);
    const navDirMarked = parseJson((await fetchText(`${base}${pageUrl('v1.2-a_b', '_nav?__mirador=nav')}`)).text);
    t.eq('SEC-10 exact _nav marker still returns JSON over a real directory', [navDirMarked?.root, navNode(navDirMarked?.tree, '_nav')?.type, navNodePath(navDirMarked?.tree, '_nav/inside.md')?.href], ['v1.2-a_b', 'dir', '/v1.2-a_b/_nav/inside.md']);
    const archDir = await rawRequest(server.port, '/v1.2-a_b/_archive');
    t.eq('SEC-10 real _archive directory redirects to its listing', [archDir.status, archDir.headers.location], [301, '/v1.2-a_b/_archive/']);
    const archDirList = await fetchText(`${base}${pageUrl('v1.2-a_b', '_archive/')}`);
    t.eq('SEC-10 real _archive directory lists children', [archDirList.status, archDirList.text.includes('data-file="note.md"')], [200, true]);
    const archDirMarker = await rawRequest(server.port, '/v1.2-a_b/_archive?__mirador=archive');
    t.eq('SEC-10 exact _archive marker stays the endpoint over a real directory', [archDirMarker.status, archDirMarker.text.includes('这个操作暂时不支持')], [405, true]);
    const archDirMarkerList = await fetchText(`${base}${pageUrl('v1.2-a_b', '_archive/?__mirador=archive')}`);
    t.eq('SEC-10 trailing-slash _archive/ ignores the marker', [archDirMarkerList.status, archDirMarkerList.text.includes('data-file="note.md"')], [200, true]);

    // Origin-level assets and formatter never take a root prefix.
    const asset = await rawRequest(server.port, '/_assets/app.css?__mirador=asset');
    t.eq('SEC-10 origin asset works in multi-root', [asset.status, asset.headers['content-type']?.startsWith('text/css'), asset.headers['cache-control']], [200, true, 'public, max-age=31536000, immutable']);
    t.eq('SEC-10 root-prefixed asset path is ordinary content', (await rawRequest(server.port, '/%E6%96%87%E6%A1%A3/_assets/app.css?__mirador=asset')).status, 404);
    t.eq('SEC-10 unknown origin asset is 404', (await rawRequest(server.port, '/_assets/unknown.js?__mirador=asset')).status, 404);
    const formatGet = await rawRequest(server.port, '/_format?__mirador=format');
    t.eq('SEC-10 origin formatter GET is 405 text', [formatGet.status, formatGet.headers['content-type']?.startsWith('text/plain')], [405, true]);
    const formatPost = await rawRequest(server.port, '/_format?__mirador=format', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{bad',
    });
    t.eq('SEC-10 origin formatter rejects malformed JSON', [formatPost.status, formatPost.text.includes('请求格式不正确')], [400, true]);
    t.eq('SEC-10 root-prefixed formatter path is 404', (await rawRequest(server.port, '/%E6%96%87%E6%A1%A3/_format?__mirador=format')).status, 404);

    // ---------- Page API for root pages and errors ----------
    const apiHome = await fetch(`${base}${doc}`, { headers: { 'x-mirador-page': '1' }, redirect: 'manual' });
    const apiHomeJson = parseJson(await apiHome.text());
    const expectedRootFields = {
      kind: 'page',
      status: 200,
      rootName: '文档',
      rootPrefix: doc,
      rootHome: doc,
      multiRoot: true,
      navApi: `${doc}_nav`,
      rel: '',
      currentPath: '',
      currentIsDir: true,
      pageKind: 'dir',
    };
    t.eq('SEC-10 root page API payload carries the root context', Object.fromEntries(Object.keys(expectedRootFields).map((key) => [key, apiHomeJson?.[key]])), expectedRootFields);
    t.eq('SEC-10 root page API payload mounts nav and dirrows', [Array.isArray(apiHomeJson?.islands) && apiHomeJson.islands.includes('nav') && apiHomeJson.islands.includes('dirrows'), apiHomeJson?.body?.includes(`href="${doc}sub/"`)], [true, true]);
    t.includes('SEC-10 root page API gap crumb links the root home', apiHomeJson?.gapCrumb || '', `<a href="${doc}" data-loading-scene="generic">文档</a>`);
    t.eq('SEC-10 root page API payload has no legacy homeHref field', Object.prototype.hasOwnProperty.call(apiHomeJson || {}, 'homeHref'), false);

    const apiSub = parseJson(await (await fetch(`${base}${pageUrl('文档', 'sub/')}`, { headers: { 'x-mirador-page': '1' } })).text());
    t.eq('SEC-10 root subdirectory API keeps rel relative', [apiSub?.rel, apiSub?.currentPath, apiSub?.currentIsDir, apiSub?.rootPrefix, apiSub?.body?.includes(`href="${doc}sub/child.md"`)], ['sub', 'sub', true, doc, true]);
    const apiRedirect = await fetch(`${base}/${enc('文档')}?x=1`, { headers: { 'x-mirador-page': '1' }, redirect: 'manual' });
    const apiRedirectJson = parseJson(await apiRedirect.text());
    t.eq('SEC-10 root redirect API directive is a 200 JSON envelope', [apiRedirect.status, apiRedirectJson?.kind, apiRedirectJson?.status, apiRedirectJson?.location], [200, 'redirect', 301, `${doc}?x=1`]);
    const apiSubRedirect = parseJson(await (await fetch(`${base}${pageUrl('文档', 'sub')}`, { headers: { 'x-mirador-page': '1' }, redirect: 'manual' })).text());
    t.eq('SEC-10 directory redirect API directive carries the prefix', [apiSubRedirect?.kind, apiSubRedirect?.location], ['redirect', `${doc}sub/`]);

    const missing = await rawRequest(server.port, '/%E6%96%87%E6%A1%A3/missing.md');
    t.eq('SEC-10 missing file inside a root keeps root chrome', [missing.status, missing.text.includes('data-root-name="文档"'), missing.text.includes('id="nav-panel"'), missing.text.includes('data-islands="appearance nav totop scrollbar"')], [404, true, true, true]);
    t.includes('SEC-10 missing file inside a root links home to its root', missing.text, `data-history-fallback="${doc}"`);
    t.eq('SEC-10 missing file inside a root keeps roots-back and brand on the root', [missing.text.includes('id="roots-back"'), missing.text.includes(`<a class="icon-btn brand" href="${doc}"`)], [true, true]);
    const missingApi = await fetch(`${base}${pageUrl('文档', 'missing.md')}`, { headers: { 'x-mirador-page': '1' } });
    const missingApiJson = parseJson(await missingApi.text());
    t.eq('SEC-10 missing file API is a root 404 page payload', [missingApi.status, missingApiJson?.kind, missingApiJson?.status, missingApiJson?.rootName, missingApiJson?.rootPrefix, missingApiJson?.islands?.includes('nav')], [404, 'page', 404, '文档', doc, true]);
    const unknownApi = await fetch(`${base}/unknown/`, { headers: { 'x-mirador-page': '1' } });
    const unknownApiJson = parseJson(await unknownApi.text());
    t.eq('SEC-10 unknown root API is a rootless 404 page payload', [unknownApi.status, unknownApiJson?.kind, unknownApiJson?.status, unknownApiJson?.rootName, unknownApiJson?.rootPrefix, unknownApiJson?.rootHome, Object.prototype.hasOwnProperty.call(unknownApiJson || {}, 'homeHref'), unknownApiJson?.multiRoot, unknownApiJson?.navApi, unknownApiJson?.islands?.includes('nav')], [404, 'page', 404, '', '/', '/', false, false, '', false]);
    t.eq('SEC-10 unknown root API body has no nav panel', [unknownApiJson?.body?.includes('data-error-page="1"'), unknownApiJson?.body?.includes('nav-panel')], [true, false]);

    // ---------- Markdown cache isolation across a shared physical directory ----------
    const mdDoc = await fetchText(`${base}${pageUrl('文档', 'doc.md')}`);
    const mdCopy = await fetchText(`${base}${pageUrl('副本', 'doc.md')}`);
    t.eq('SEC-10 文档 markdown maps root-relative and relative links', {
      doc: mdDoc.text.includes(`href="${doc}doc.md"`),
      sub: mdDoc.text.includes(`href="${doc}sub/child.md"`),
      home: mdDoc.text.includes(`href="${doc}"`),
      pic: mdDoc.text.includes(`src="${doc}pic.png"`),
      other: mdDoc.text.includes(`href="${copy}`),
    }, { doc: true, sub: true, home: true, pic: true, other: false });
    t.eq('SEC-10 副本 markdown uses its own prefix', {
      doc: mdCopy.text.includes(`href="${copy}doc.md"`),
      sub: mdCopy.text.includes(`href="${copy}sub/child.md"`),
      home: mdCopy.text.includes(`href="${copy}"`),
      leak: mdCopy.text.includes(`href="${doc}`),
    }, { doc: true, sub: true, home: true, leak: false });
    t.includes('SEC-10 raw HTML in markdown is not rewritten', mdDoc.text, '<img src="pic.png" alt="raw_html_image">');
    t.includes('SEC-10 raw markdown script is kept verbatim', mdDoc.text, '<script>window.__sec10RawHtml = 1</script>');
    const mdDocAgain = await fetchText(`${base}${pageUrl('文档', 'doc.md')}`);
    t.eq('SEC-10 alternation keeps the 文档 cache isolated', [mdDocAgain.text.includes(`href="${doc}doc.md"`), mdDocAgain.text.includes(`href="${copy}`)], [true, false]);

    // ---------- One-time tokens are bound to root + rel ----------
    const folderPrepare = parseJson((await fetchText(`${base}${pageUrl('文档', 'sub/?download=zip&prepare=1')}`)).text);
    const folderToken = folderPrepare?.token || '';
    t.eq('SEC-10 folder zip prepare returns a 32-hex token', /^[0-9a-f]{32}$/.test(folderToken), true);
    const folderCross = await rawRequest(server.port, `/${enc('副本')}/sub/?download=zip&token=${folderToken}`);
    t.eq('SEC-10 folder zip token is rejected on another root', [folderCross.status, folderCross.text.includes('下载链接已失效，请重新点击下载')], [410, true]);
    const folderOwn = await rawRequest(server.port, `/${enc('文档')}/sub/?download=zip&token=${folderToken}`);
    t.eq('SEC-10 cross-root mismatch did not burn the folder token', [folderOwn.status, folderOwn.headers['content-type'], folderOwn.body.subarray(0, 2).toString('latin1')], [200, 'application/zip', 'PK']);
    const folderReuse = await rawRequest(server.port, `/${enc('文档')}/sub/?download=zip&token=${folderToken}`);
    t.eq('SEC-10 folder zip token is one-time', folderReuse.status, 410);

    const offlinePrepare = parseJson((await fetchText(`${base}${pageUrl('文档', 'doc.md?__mirador=offline&prepare=1')}`)).text);
    const offlineToken = offlinePrepare?.token || '';
    t.eq('SEC-10 offline prepare returns a token and file count', [/^[0-9a-f]{32}$/.test(offlineToken), Number.isInteger(offlinePrepare?.files) && offlinePrepare.files > 0], [true, true]);
    const offlineCross = await rawRequest(server.port, `/${enc('副本')}/doc.md?__mirador=offline&token=${offlineToken}`);
    t.eq('SEC-10 offline token is rejected on another root', offlineCross.status, 410);
    const offlineOwn = await rawRequest(server.port, `/${enc('文档')}/doc.md?__mirador=offline&token=${offlineToken}`);
    t.eq('SEC-10 offline token works on its own root', [offlineOwn.status, offlineOwn.headers['content-type'], offlineOwn.body.subarray(0, 2).toString('latin1')], [200, 'application/zip', 'PK']);
    t.eq('SEC-10 offline token is one-time', (await rawRequest(server.port, `/${enc('文档')}/doc.md?__mirador=offline&token=${offlineToken}`)).status, 410);

    // ---------- Archive unlock grants are scoped to one root ----------
    const prompt = await fetchText(`${base}${pageUrl('文档', 'encrypted.zip/')}`);
    t.eq('SEC-10 archive prompt is root scoped', prompt.status, 200);
    for (const needle of [
      `data-archive-endpoint="${doc}_archive?__mirador=archive"`,
      `data-archive-path="encrypted.zip/"`,
      `data-archive-cancel="${doc}"`,
      `action="${doc}_archive?__mirador=archive"`,
      'id="archive-unlock-dialog"',
    ]) {
      t.includes(`SEC-10 archive prompt has ${needle}`, prompt.text, needle);
    }
    t.excludes('SEC-10 archive prompt leaks no entry names', prompt.text, 'secret.txt');
    t.excludes('SEC-10 archive prompt leaks no entry bytes', prompt.text, 'secret payload');
    const copyPrompt = await fetchText(`${base}${pageUrl('副本', 'encrypted.zip/')}`);
    t.includes('SEC-10 second root archive prompt uses its own prefix', copyPrompt.text, `data-archive-endpoint="${copy}_archive?__mirador=archive"`);
    t.includes('SEC-10 second root archive cancel points at its root home', copyPrompt.text, `data-archive-cancel="${copy}"`);
    const nestedPrompt = await fetchText(`${base}${pageUrl('文档', 'sub/encrypted.zip/')}`);
    t.includes('SEC-10 nested archive path stays root relative', nestedPrompt.text, 'data-archive-path="sub/encrypted.zip/"');
    t.includes('SEC-10 nested archive cancel uses the prefixed parent', nestedPrompt.text, `data-archive-cancel="${doc}sub/"`);
    t.includes('SEC-10 nested archive endpoint stays root scoped', nestedPrompt.text, `data-archive-endpoint="${doc}_archive?__mirador=archive"`);

    const unlock = await fetch(`${base}${doc}_archive?__mirador=archive`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: 'path=encrypted.zip%2F&query=&password=secret',
    });
    const unlockJson = parseJson(await unlock.text());
    t.eq('SEC-10 archive unlock in 文档 redirects under its prefix', [unlock.status, unlockJson?.status, unlockJson?.redirect], [200, 'ready', `${doc}encrypted.zip/`]);
    const unlockCookie = cookieOf(unlock.headers);
    const unlockSet = unlock.headers.get('set-cookie') || '';
    t.eq('SEC-10 archive unlock sets an opaque HTTP-only cookie', [/^mirador_archive_unlock=[0-9a-f]{64}$/.test(unlockCookie), unlockSet.includes('HttpOnly'), unlockSet.includes('SameSite=Lax'), unlockSet.includes('Path=/')], [true, true, true, true]);
    t.eq('SEC-10 unlock cookie carries no password or Secure over HTTP', [unlockSet.includes('secret'), unlockSet.includes('Secure')], [false, false]);
    const landing = await rawRequest(server.port, '/%E6%96%87%E6%A1%A3/encrypted.zip/', { headers: { cookie: unlockCookie } });
    t.eq('SEC-10 unlocked landing in 文档 lists entries', [landing.status, landing.text.includes('secret.txt'), landing.text.includes('archive-unlock-dialog')], [200, true, false]);
    const entry = await rawRequest(server.port, '/%E6%96%87%E6%A1%A3/encrypted.zip/secret.txt', {
      headers: { cookie: unlockCookie, referer: `${base}/%E6%96%87%E6%A1%A3/encrypted.zip/` },
    });
    t.eq('SEC-10 in-archive Referer under the encoded root reuses the grant', [entry.status, entry.text.includes('secret payload'), entry.text.includes('archive-unlock-dialog')], [200, true, false]);
    const crossReferer = await rawRequest(server.port, '/%E6%96%87%E6%A1%A3/encrypted.zip/secret.txt', {
      headers: { cookie: unlockCookie, referer: `${base}/%E5%89%AF%E6%9C%AC/encrypted.zip/` },
    });
    t.eq('SEC-10 a Referer from another root does not reuse the grant', [crossReferer.text.includes('archive-unlock-dialog'), crossReferer.text.includes('secret payload')], [true, false]);
    const otherRoot = await rawRequest(server.port, '/%E5%89%AF%E6%9C%AC/encrypted.zip/', { headers: { cookie: unlockCookie } });
    t.eq('SEC-10 same cookie on 副本 (same physical archive) still asks for the password', [otherRoot.status, otherRoot.text.includes('archive-unlock-dialog'), otherRoot.text.includes('secret.txt'), otherRoot.text.includes('secret payload')], [200, true, false, false]);
    const otherEntry = await rawRequest(server.port, '/%E5%89%AF%E6%9C%AC/encrypted.zip/secret.txt', {
      headers: { cookie: unlockCookie, referer: `${base}/%E5%89%AF%E6%9C%AC/encrypted.zip/` },
    });
    t.eq('SEC-10 another root entry never leaks archive bytes', [otherEntry.text.includes('archive-unlock-dialog'), otherEntry.text.includes('secret payload')], [true, false]);

    const formUnlock = await fetch(`${base}${copy}_archive?__mirador=archive`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'path=encrypted.zip%2F&query=&password=secret',
      redirect: 'manual',
    });
    t.eq('SEC-10 native form unlock 303 keeps the root prefix', [formUnlock.status, formUnlock.headers.get('location'), (formUnlock.headers.get('set-cookie') || '').includes('mirador_archive_unlock=')], [303, `${copy}encrypted.zip/`, true]);
    const wrong = await fetch(`${base}${doc}_archive?__mirador=archive`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: 'path=encrypted.zip%2F&query=&password=nope',
    });
    const wrongText = await wrong.text();
    const wrongJson = parseJson(wrongText);
    t.eq('SEC-10 wrong password is a 401 JSON error without a cookie', [wrong.status, wrongJson?.status, wrongJson?.title, (wrong.headers.get('set-cookie') || '') === ''], [401, 'error', '密码不正确', true]);
    t.eq('SEC-10 wrong password leaks nothing', [wrongText.includes('secret payload'), wrongText.includes('secret.txt')], [false, false]);
    const missingArchive = await fetch(`${base}${doc}_archive?__mirador=archive`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: 'path=missing.zip%2F&query=&password=x',
    });
    t.eq('SEC-10 unlock of an unknown archive is a 404 JSON error', [missingArchive.status, parseJson(await missingArchive.text())?.status], [404, 'error']);

    // ---------- Single-root regression ----------
  });

  await withServer({ root: shared, noSettings: true }, async (server) => {
    const base = server.url;
    const home = await fetchText(`${base}/`);
    t.eq('SEC-10 single root / stays the directory page', [home.status, home.text.includes('data-page="dir"'), home.text.includes('data-page="roots"')], [200, true, false]);
    for (const needle of [
      'data-root-name="root"',
      'data-root-prefix="/"',
      'data-root-home="/"',
      'data-multi-root="0"',
      'data-nav-api="/_nav"',
      'id="nav-panel" data-root="root"',
      '<a href="/" data-loading-scene="generic">root</a>',
      'href="/sub/"',
      'href="/doc.md"',
      'data-media-src="/pic.png"',
    ]) {
      t.includes(`SEC-10 single root page has ${needle}`, home.text, needle);
    }
    t.excludes('SEC-10 single root page has no root prefix', home.text, 'href="/root/');
    t.excludes('SEC-10 single root page has no roots-back button', home.text, 'roots-back');
    const nav = parseJson((await fetchText(`${base}/_nav?__mirador=nav`)).text);
    t.eq('SEC-10 single root origin nav still works', [nav?.root, navNode(nav?.tree, 'doc.md')?.href, navHrefs(nav?.tree).every((href) => !href.startsWith('/root/'))], ['root', '/doc.md', true]);
    t.eq('SEC-10 single root origin archive GET still answers 405', (await rawRequest(server.port, '/_archive?__mirador=archive')).status, 405);
    t.eq('SEC-10 single root never parses the root name', (await rawRequest(server.port, '/root/')).status, 404);
    const doc = await fetchText(`${base}/doc.md`);
    t.eq('SEC-10 single root markdown stays unprefixed', [doc.text.includes('href="/doc.md"'), doc.text.includes('href="/sub/child.md"'), doc.text.includes('href="/"'), doc.text.includes('src="/pic.png"'), doc.text.includes('href="/root/')], [true, true, true, true, false]);
    t.includes('SEC-10 single root raw HTML stays untouched', doc.text, '<img src="pic.png" alt="raw_html_image">');
  });

  await withServer({ roots: [{ name: '文档', path: shared }], noSettings: true }, async (server) => {
    const base = server.url;
    const home = await fetchText(`${base}/`);
    t.eq('SEC-10 named single root / is still a directory page', [home.status, home.text.includes('data-page="dir"'), home.text.includes('data-root-name="文档"'), home.text.includes('data-root-prefix="/"'), home.text.includes('data-multi-root="0"')], [200, true, true, true, true]);
    t.excludes('SEC-10 named single root has no selection page', home.text, 'data-page="roots"');
    t.excludes('SEC-10 named single root links are unprefixed', home.text, 'href="/%E6%96%87%E6%A1%A3/');
    const named404 = await rawRequest(server.port, '/%E6%96%87%E6%A1%A3/');
    t.eq('SEC-10 named single root does not expose a root prefix', [named404.status, named404.text.includes('data-root-name="文档"'), named404.text.includes('id="nav-panel"'), named404.text.includes('data-file="doc.md"')], [404, true, true, false]);
    t.eq('SEC-10 named single root document works unprefixed', (await rawRequest(server.port, '/doc.md')).status, 200);
  });
}
