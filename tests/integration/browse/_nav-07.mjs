// BRW-07: /_nav payload, preload depth, active spine and path safety.
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer, fetchText, freePort } from '../../support/harness.mjs';
import { seedTree, seedEmptyDirs, writeZipFile } from './_helpers.mjs';

async function navJson(base, query = '') {
  const response = await fetch(`${base}/_nav?__mirador=nav${query}`);
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, headers: response.headers, text, json };
}

async function rawNav(base, query) {
  const response = await fetch(`${base}/_nav?__mirador=nav${query}`);
  return { status: response.status, headers: response.headers, text: await response.text() };
}

function nodeNames(nodes) {
  return (nodes || []).map((node) => node.name);
}

function findNode(nodes, name) {
  return (nodes || []).find((node) => node.name === name);
}

export async function runBrw07(t, ctx) {
  const root = ctx.fixtureRoot;
  const outside = join(ctx.fixtureTempDir, 'outside-nav');
  const lockedRoot = join(ctx.fixtureTempDir, 'root-nav-locked');
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, 'secret.md'), '# outside secret\n');
  await seedTree(root, {
    '.DS_Store': 'junk\n',
    'l1/.DS_Store': 'junk\n',
    'l1/l2/.hidden-deep/secret.md': '# deep hidden\n',
    '.other-hidden/secret.md': '# hidden\n',
    'my dir/中文.md': '# 中文\n',
    'my dir/note.txt': 'notes\n',
    'my dir/.env': 'MODE=test\n',
    'archive.zip': '',
  });
  await writeZipFile(join(root, 'archive.zip'), [{ name: 'docs/a.md', data: '# archive\n' }]);
  let linksOk = true;
  try {
    await symlink('l1', join(root, 'link-dir'));
    await symlink('root.md', join(root, 'link-file.md'));
    await symlink(outside, join(root, 'outside'));
  } catch {
    linksOk = false;
  }
  await seedEmptyDirs(root, ['empty-dir']);
  await mkdir(lockedRoot, { recursive: true });
  await writeFile(join(lockedRoot, 'root.md'), '# root\n');
  await chmod(lockedRoot, 0o000);
  const rootRestricted = await readdir(lockedRoot).then(() => false, () => true);

  const restore = async () => {
    await chmod(join(root, 'alpha'), 0o755).catch(() => {});
    await chmod(join(root, '.hidden-dir'), 0o755).catch(() => {});
    await rm(join(root, '_nav'), { recursive: true, force: true }).catch(() => {});
    await chmod(lockedRoot, 0o755).catch(() => {});
  };

  try {
    await withServer({ root, noSettings: true }, async (server) => {
      const base = server.url;

      // ---------- Root payload: structure, depth, ordering, file kinds ----------
      const rootReply = await navJson(base);
      t.eq('BRW-07 root nav payload is JSON with no-store (and no nosniff header, current boundary)', [rootReply.status, rootReply.headers.get('content-type')?.startsWith('application/json'), rootReply.headers.get('cache-control'), rootReply.headers.get('x-content-type-options')], [200, true, 'no-store', null]);
      t.eq('BRW-07 root payload shape', { root: rootReply.json?.root, partial: rootReply.json?.partial, treeIsArray: Array.isArray(rootReply.json?.tree) }, { root: 'root', partial: false, treeIsArray: true });
      const tree = rootReply.json.tree;
      t.eq('BRW-07 tree orders directories first then files by lowercased name', nodeNames(tree), [
        '.hidden-dir', '.other-hidden', 'alpha', 'empty-dir', 'l1', 'my dir', 'node_modules',
        '.DS_Store', '.env', 'archive.zip', 'bin.dat', 'clip.mp4', 'Dockerfile', 'image.png',
        'link-dir', 'link-file.md', 'outside', 'page.html', 'page.xhtml', 'root.md', 'sample.pdf',
      ]);
      const hiddenDir = findNode(tree, '.hidden-dir');
      t.eq('BRW-07 hidden directory is listed and preloaded', { type: hiddenDir?.type, children: nodeNames(hiddenDir?.children) }, { type: 'dir', children: ['secret.md'] });
      const otherHidden = findNode(tree, '.other-hidden');
      t.eq('BRW-07 deeper hidden directory is listed', { type: otherHidden?.type, children: nodeNames(otherHidden?.children) }, { type: 'dir', children: ['secret.md'] });
      const modules = findNode(tree, 'node_modules');
      const pkg = findNode(modules?.children, 'pkg');
      t.eq('BRW-07 node_modules is listed and preloaded', { type: modules?.type, pkgType: pkg?.type, pkgChildren: nodeNames(pkg?.children) }, { type: 'dir', pkgType: 'dir', pkgChildren: ['index.js'] });
      const dsStore = findNode(tree, '.DS_Store');
      t.eq('BRW-07 .DS_Store is listed as a file node', { type: dsStore?.type, href: dsStore?.href }, { type: 'file', href: '/.DS_Store' });
      t.eq('BRW-07 symlink setup was exercised', linksOk, true);
      if (linksOk) {
        for (const [name, href, fileKind] of [['link-dir', '/link-dir', 'binary'], ['link-file.md', '/link-file.md', 'doc'], ['outside', '/outside', 'binary']]) {
          const node = findNode(tree, name);
          t.eq(`BRW-07 symlink ${name} is a file node without expansion`, {
            type: node?.type,
            href: node?.href,
            fileKind: node?.file_kind,
            hasLoadingScene: Object.prototype.hasOwnProperty.call(node || {}, 'loading_scene'),
            hasChildren: Object.prototype.hasOwnProperty.call(node || {}, 'children'),
          }, { type: 'file', href, fileKind, hasLoadingScene: false, hasChildren: false });
        }
      }

      const emptyDir = findNode(tree, 'empty-dir');
      t.eq('BRW-07 loaded empty directory keeps children: [] (distinct from placeholder)', {
        type: emptyDir?.type,
        hasChildren: Object.prototype.hasOwnProperty.call(emptyDir || {}, 'children'),
        children: emptyDir?.children,
      }, { type: 'dir', hasChildren: true, children: [] });
      const l1 = findNode(tree, 'l1');
      const l2 = findNode(l1.children, 'l2');
      const l3 = findNode(l2.children, 'l3');
      t.eq('BRW-07 preload covers three levels and leaves level 3 as a placeholder', {
        l1Dir: l1.type === 'dir',
        l2Present: Boolean(l2),
        l3Type: l3?.type,
        l3HasChildren: Object.prototype.hasOwnProperty.call(l3 || {}, 'children'),
        deepAbsent: !rootReply.text.includes('deep.md'),
        l4Absent: !rootReply.text.includes('"l4"'),
        alphaChildren: nodeNames(findNode(tree, 'alpha').children),
      }, { l1Dir: true, l2Present: true, l3Type: 'dir', l3HasChildren: false, deepAbsent: true, l4Absent: true, alphaChildren: ['leaf.md'] });

      const expectedKinds = [
        ['root.md', 'doc', 'preview', '/root.md', null],
        ['image.png', 'image', 'preview', '/image.png', 'image'],
        ['sample.pdf', 'pdf', 'preview', '/sample.pdf', null],
        ['page.html', 'text', 'preview', '/page.html', null],
        ['page.xhtml', 'text', 'preview', '/page.xhtml', null],
        ['Dockerfile', 'text', 'preview', '/Dockerfile', null],
        ['clip.mp4', 'binary', 'preview', '/clip.mp4', 'video'],
        ['archive.zip', 'binary', 'extract', '/archive.zip', null],
        ['.env', 'text', 'preview', '/.env', null],
        ['bin.dat', 'binary', null, '/bin.dat', null],
      ];
      for (const [name, kind, scene, href, media] of expectedKinds) {
        const node = findNode(tree, name);
        t.eq(`BRW-07 file node ${name} exposes kind/scene/href/media`, {
          type: node?.type,
          fileKind: node?.file_kind,
          scene: node?.loading_scene ?? null,
          href: node?.href,
          media: node?.media ?? null,
          dirHref: node?.href === undefined ? Object.prototype.hasOwnProperty.call(node || {}, 'href') : false,
        }, { type: 'file', fileKind: kind, scene, href, media, dirHref: false });
      }
      t.eq('BRW-07 directory nodes omit href/file_kind/loading_scene/media', {
        href: Object.prototype.hasOwnProperty.call(l1, 'href'),
        fileKind: Object.prototype.hasOwnProperty.call(l1, 'file_kind'),
        scene: Object.prototype.hasOwnProperty.call(l1, 'loading_scene'),
        media: Object.prototype.hasOwnProperty.call(l1, 'media'),
      }, { href: false, fileKind: false, scene: false, media: false });

      // ---------- Lazy dir: one level only, encoded names ----------
      const lazy = await navJson(base, '&dir=l1/l2/l3');
      t.eq('BRW-07 lazy dir response shape', { root: lazy.json?.root, dir: lazy.json?.dir, partial: lazy.json?.partial, names: nodeNames(lazy.json?.nodes) }, { root: 'root', dir: 'l1/l2/l3', partial: false, names: ['l4', 'sibling.md'] });
      t.eq('BRW-07 lazy dir does not recurse or leak deeper files', { l4Children: Object.prototype.hasOwnProperty.call(findNode(lazy.json.nodes, 'l4'), 'children'), deep: lazy.text.includes('deep.md'), env: lazy.text.includes('.env') }, { l4Children: false, deep: false, env: false });
      const leaf = await navJson(base, '&dir=l1/l2/l3/l4');
      t.eq('BRW-07 lazy dir reaches the deepest entries', nodeNames(leaf.json?.nodes), ['.env', 'deep.md']);
      t.eq('BRW-07 deepest file keeps its kind and encoded href', [findNode(leaf.json.nodes, 'deep.md')?.file_kind, findNode(leaf.json.nodes, 'deep.md')?.href], ['doc', '/l1/l2/l3/l4/deep.md']);
      const encodedDir = await navJson(base, '&dir=my%20dir');
      t.eq('BRW-07 percent-encoded lazy dir is decoded and sorted', [encodedDir.status, nodeNames(encodedDir.json?.nodes)], [200, ['.env', 'note.txt', '中文.md']]);
      t.eq('BRW-07 lazy dir response also sets no-store', encodedDir.headers.get('cache-control'), 'no-store');
      const hiddenLazy = await navJson(base, '&dir=.hidden-dir');
      t.eq('BRW-07 hidden directory lazy loads its children', { status: hiddenLazy.status, names: nodeNames(hiddenLazy.json?.nodes) }, { status: 200, names: ['secret.md'] });
      const otherHiddenLazy = await navJson(base, '&dir=.other-hidden');
      t.eq('BRW-07 deeper hidden directory lazy loads its children', { status: otherHiddenLazy.status, names: nodeNames(otherHiddenLazy.json?.nodes) }, { status: 200, names: ['secret.md'] });
      const modulesLazy = await navJson(base, '&dir=node_modules');
      t.eq('BRW-07 node_modules lazy loads one level', {
        status: modulesLazy.status,
        names: nodeNames(modulesLazy.json?.nodes),
        pkgChildren: Object.prototype.hasOwnProperty.call(findNode(modulesLazy.json?.nodes, 'pkg') || {}, 'children'),
      }, { status: 200, names: ['pkg'], pkgChildren: false });
      const pkgLazy = await navJson(base, '&dir=node_modules/pkg');
      t.eq('BRW-07 nested node_modules lazy load lists index.js', { status: pkgLazy.status, names: nodeNames(pkgLazy.json?.nodes) }, { status: 200, names: ['index.js'] });
      const l1Lazy = await navJson(base, '&dir=l1');
      t.eq('BRW-07 lazy dir lists .DS_Store with its siblings', { status: l1Lazy.status, names: nodeNames(l1Lazy.json?.nodes) }, { status: 200, names: ['l2', '.DS_Store', 'other.md'] });

      // ---------- Active spine ----------
      const active = await navJson(base, '&active=l1%2Fl2%2Fl3%2Fl4%2Fdeep.md');
      const activeTree = active.json.tree;
      const a1 = findNode(activeTree, 'l1');
      const a2 = findNode(a1.children, 'l2');
      const a3 = findNode(a2.children, 'l3');
      const a4 = findNode(a3.children, 'l4');
      t.eq('BRW-07 active spine reveals the current deep file in one request', {
        l4Children: nodeNames(a4?.children),
        deep: Boolean(findNode(a4?.children, 'deep.md')),
      }, { l4Children: ['.env', 'deep.md'], deep: true });
      const activeHidden = await navJson(base, '&active=l1%2Fl2%2Fl3%2Fl4%2F.env');
      const hiddenTree = activeHidden.json.tree;
      const h4 = findNode(findNode(findNode(findNode(hiddenTree, 'l1').children, 'l2').children, 'l3').children, 'l4');
      t.eq('BRW-07 active spine allows a hidden last segment', { status: activeHidden.status, children: nodeNames(h4?.children) }, { status: 200, children: ['.env', 'deep.md'] });
      const activeHiddenDir = await navJson(base, '&active=l1%2Fl2%2F.hidden-deep%2Fsecret.md');
      const hiddenDirTree = activeHiddenDir.json.tree;
      const hiddenDeep = findNode(findNode(findNode(hiddenDirTree, 'l1').children, 'l2').children, '.hidden-deep');
      t.eq('BRW-07 active spine reveals a hidden directory beyond the preload depth', {
        status: activeHiddenDir.status,
        children: nodeNames(hiddenDeep?.children),
      }, { status: 200, children: ['secret.md'] });
      for (const badActive of ['../../outside.md', 'l1/../root.md', 'a/'.repeat(2049)]) {
        const reply = await navJson(base, `&active=${encodeURIComponent(badActive)}`);
        t.eq(`BRW-07 illegal/over-long active is ignored (${badActive.slice(0, 18)})`, { status: reply.status, leaked: reply.text.includes('outside.md'), deep: reply.text.includes('deep.md') }, { status: 200, leaked: false, deep: false });
      }

      // ---------- Lazy dir security ----------
      const badDirs = [
        '..', '../', 'l1/../../', '/etc', 'root.md', 'l1\\..', 'l1\0', 'link-dir', 'outside', 'link-file.md',
      ];
      for (const dir of badDirs) {
        const response = await rawNav(base, `&dir=${encodeURIComponent(dir)}`);
        t.eq(`BRW-07 lazy dir rejects ${JSON.stringify(dir)} with 404`, {
          status: response.status,
          type: response.headers.get('content-type'),
          message: response.text.includes('目录不存在'),
          leakedSecret: response.text.includes('secret'),
          leakedChild: response.text.includes('sibling'),
        }, { status: 404, type: 'text/plain; charset=utf-8', message: true, leakedSecret: false, leakedChild: false });
      }
      const huge = 'l1/' + 'a'.repeat(4094);
      t.eq('BRW-07 dir over the 4096-byte limit is rejected', (await rawNav(base, `&dir=${encodeURIComponent(huge)}`)).status, 404);
      const goodDir = await navJson(base, '&dir=alpha');
      t.eq('BRW-07 normal lazy dir still works alongside rejections', nodeNames(goodDir.json?.nodes), ['leaf.md']);

      // ---------- Real files/directories named _nav win without the marker ----------
      await writeFile(join(root, '_nav'), 'a real nav file\n');
      const realFileUnmarked = await fetchText(`${base}/_nav`);
      t.eq('BRW-07 real _nav file renders without the marker', [realFileUnmarked.status, realFileUnmarked.text.includes('a real nav file'), realFileUnmarked.text.includes('class="source-wrap"')], [200, true, true]);
      const realFileWrong = await fetchText(`${base}/_nav?__mirador=search`);
      t.eq('BRW-07 real _nav file wins with a wrong marker', [realFileWrong.status, realFileWrong.text.includes('a real nav file')], [200, true]);
      const realFileMarked = await navJson(base);
      t.eq('BRW-07 nav marker still activates the route despite the real file', [realFileMarked.status, Array.isArray(realFileMarked.json?.tree), realFileMarked.text.includes('a real nav file')], [200, true, false]);
      t.eq('BRW-07 real _nav file with trailing slash is 404', (await fetchText(`${base}/_nav/`)).status, 404);
      await rm(join(root, '_nav'));

      await mkdir(join(root, '_nav'), { recursive: true });
      await writeFile(join(root, '_nav', 'inside.md'), '# inside\n');
      const dirRedirect = await fetch(`${base}/_nav`, { redirect: 'manual' });
      t.eq('BRW-07 real _nav directory redirects to its slash URL', [dirRedirect.status, dirRedirect.headers.get('location')], [301, '/_nav/']);
      const dirListing = await fetchText(`${base}/_nav/`);
      t.eq('BRW-07 real _nav directory lists its rows', [dirListing.status, dirListing.text.includes('data-file="inside.md"')], [200, true]);
      const dirMarkedIgnored = await fetchText(`${base}/_nav/?__mirador=nav`);
      t.eq('BRW-07 /_nav/ ignores the marker and stays a directory listing', [dirMarkedIgnored.status, dirMarkedIgnored.text.includes('data-file="inside.md"')], [200, true]);
      const dirMarkedRoute = await navJson(base);
      t.eq('BRW-07 /_nav with marker still answers the nav route', [dirMarkedRoute.status, Array.isArray(dirMarkedRoute.json?.tree)], [200, true]);
      await rm(join(root, '_nav'), { recursive: true, force: true });

      // ---------- Partial and unreadable boundaries ----------
      await chmod(join(root, '.hidden-dir'), 0o000).catch(() => {});
      const hiddenLocked = await stat(join(root, '.hidden-dir', 'secret.md')).then(() => false, () => true);
      if (hiddenLocked) {
        const reply = await navJson(base);
        const hiddenNode = findNode(reply.json?.tree, '.hidden-dir');
        t.eq('BRW-07 unreadable hidden directory marks the tree partial and omits its children', {
          status: reply.status,
          partial: reply.json?.partial,
          hiddenPresent: Boolean(hiddenNode),
          hiddenChildren: Object.prototype.hasOwnProperty.call(hiddenNode || {}, 'children'),
          otherRootFile: Boolean(findNode(reply.json?.tree, 'root.md')),
        }, { status: 200, partial: true, hiddenPresent: true, hiddenChildren: false, otherRootFile: true });
        const hiddenLazyLocked = await rawNav(base, '&dir=.hidden-dir');
        t.eq('BRW-07 unreadable hidden lazy dir returns 500 with plain text', [hiddenLazyLocked.status, hiddenLazyLocked.headers.get('content-type'), hiddenLazyLocked.text.includes('导航加载失败')], [500, 'text/plain; charset=utf-8', true]);
      } else {
        t('BRW-07 locked hidden directory branch skipped (process can read mode-000 dir as root)', true);
      }
      await chmod(join(root, '.hidden-dir'), 0o755).catch(() => {});
      await chmod(join(root, 'alpha'), 0o000);
      const alphaRestricted = await readdir(join(root, 'alpha')).then(() => false, () => true);
      if (alphaRestricted) {
        const partial = await navJson(base);
        const alphaNode = findNode(partial.json?.tree, 'alpha');
        t.eq('BRW-07 unreadable child dir marks the tree partial and omits its children', {
          status: partial.status,
          partial: partial.json?.partial,
          alphaPresent: Boolean(alphaNode),
          alphaChildren: Object.prototype.hasOwnProperty.call(alphaNode || {}, 'children'),
          otherRootFile: Boolean(findNode(partial.json?.tree, 'root.md')),
        }, { status: 200, partial: true, alphaPresent: true, alphaChildren: false, otherRootFile: true });
        const lazyLocked = await rawNav(base, '&dir=alpha');
        t.eq('BRW-07 unreadable lazy dir returns 500 with plain text', [lazyLocked.status, lazyLocked.headers.get('content-type'), lazyLocked.text.includes('导航加载失败')], [500, 'text/plain; charset=utf-8', true]);
        t.eq('BRW-07 nav error responses currently omit no-store/nosniff (recorded boundary)', [lazyLocked.headers.get('cache-control'), lazyLocked.headers.get('x-content-type-options')], [null, null]);
      } else {
        t('BRW-07 partial/500 state skipped (process can read mode-000 dir as root)', true);
      }
      await chmod(join(root, 'alpha'), 0o755);

      if (rootRestricted) {
        // The CLI now rejects an unreadable root before serving, so the old
        // "nav returns 500 for an unreadable root" state is unreachable via
        // startup. Child directories can still become unreadable (covered
        // above) and keep their 500/partial behaviour.
        const lockedCfg = join(ctx.fixtureTempDir, 'cfg-nav-locked');
        const locked = spawnSync(
          ctx.binary,
          ['run', 'nav-locked-root', '--root', lockedRoot, '--port', String(await freePort())],
          {
            env: { ...process.env, MIRADOR_CONFIG_DIR: lockedCfg },
            encoding: 'utf8',
            timeout: 15000,
          },
        );
        t.eq('BRW-07 unreadable root fails CLI startup', locked.status !== 0, true);
        t.includes(
          'BRW-07 unreadable root reports the permission error',
          `${locked.stderr || ''}`,
          '根目录无法读取（权限不足）',
        );
      } else {
        t('BRW-07 unreadable-root state skipped (process can read mode-000 root as root)', true);
      }
    });
  } finally {
    await restore();
  }
}
