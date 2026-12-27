// BRW-05: folder zip streaming, prepare/token, limits and archive virtual folders.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { symlink } from 'node:fs/promises';
import { withServer, fetchText } from '../../support/harness.mjs';
import {
  rawRequest,
  zipNames,
  makeZip,
  writeZipFile,
  seedTree,
  seedEmptyDirs,
  encodePath,
} from './_helpers.mjs';

async function jsonReply(url, opts) {
  const response = await fetch(url, opts);
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, headers: response.headers, text, json };
}

async function prepareFolder(base, rel) {
  const path = rel ? `/${encodePath(rel)}/?download=zip&prepare=1` : '/?download=zip&prepare=1';
  const reply = await jsonReply(`${base}${path}`);
  return { ...reply, token: reply.json?.token, name: reply.json?.name };
}

export async function runBrw05(t, ctx) {
  const root = ctx.fixtureRoot;

  await seedTree(root, {
    '.env': 'MODE=test\n',
    '.dotfile': 'root hidden\n',
    '.git/config': '[core]\n',
    'node_modules/pkg/index.js': 'module.exports = 1;\n',
    'docs/.hidden': 'secret\n',
    'docs/.hidden-dir/h.md': '# hidden\n',
    'docs/node_modules/pkg/index.js': 'module.exports = 1;\n',
    'docs/.git/config': '[core]\n',
    'q"x;y/z.txt': 'z\n',
  });
  await seedEmptyDirs(root, ['docs/empty', 'empty-root', 'void']);
  let linksOk = true;
  try {
    await symlink('a.md', join(root, 'docs', 'link-file'));
    await symlink('sub', join(root, 'docs', 'link-dir'));
    await symlink('root.txt', join(root, 'root-link'));
  } catch {
    linksOk = false;
  }
  const fifoOk = spawnSync('mkfifo', [join(root, 'docs', 'pipe.fifo')], { encoding: 'utf8' }).status === 0;

  const innerZip = makeZip([
    { name: 'docs/a.md', data: '# Inner A\n' },
    { name: 'docs/sub/b.md', data: '# Inner B\n' },
    { name: 'root.txt', data: 'root\n' },
  ]);
  await writeZipFile(join(root, 'bundle.zip'), [
    { name: 'docs/', dir: true },
    { name: 'docs/sub/', dir: true },
    { name: 'docs/empty/', dir: true },
    { name: 'docs/a.md', data: '# Archive A\n' },
    { name: 'docs/sub/b.md', data: '# Archive B\n' },
    { name: 'root.txt', data: 'root\n' },
  ]);
  await writeZipFile(join(root, 'nested.zip'), [
    { name: 'inner.zip', data: innerZip },
    { name: 'root.txt', data: 'outer root\n' },
  ]);

  // ---------- Default server: streaming, contents, tokens, archives ----------
  await withServer({ root, noSettings: true }, async (server) => {
    const base = server.url;

    // Server-rendered folder-zip links (the dirzip island upgrades the click).
    const rootHtml = (await fetchText(`${base}/`)).text;
    t.eq('BRW-05 directory rows render server-rendered folder-zip links', {
      docsZip: rootHtml.includes('href="/docs/?download=zip"'),
      dataZip: rootHtml.includes('data-zip="1"'),
      archiveRow: rootHtml.includes('href="/bundle.zip"'),
    }, { docsZip: true, dataZip: true, archiveRow: true });

    // Direct streaming of a real folder.
    const docs = await fetch(`${base}/docs/?download=zip`);
    const docsBytes = Buffer.from(await docs.arrayBuffer());
    t.eq('BRW-05 ?download=zip streams application/zip with hardened headers', {
      status: docs.status,
      type: docs.headers.get('content-type'),
      noStore: docs.headers.get('cache-control'),
      nosniff: docs.headers.get('x-content-type-options'),
      disposition: docs.headers.get('content-disposition'),
      magic: docsBytes.subarray(0, 2).toString('latin1'),
    }, {
      status: 200,
      type: 'application/zip',
      noStore: 'no-store',
      nosniff: 'nosniff',
      disposition: 'attachment; filename="docs.zip"; filename*=UTF-8\'\'docs%2Ezip',
      magic: 'PK',
    });
    const names = zipNames(docsBytes);
    for (const expected of [
      'docs/',
      'docs/a.md',
      'docs/sub/',
      'docs/sub/b.md',
      'docs/.hidden',
      'docs/.hidden-dir/',
      'docs/.hidden-dir/h.md',
      'docs/node_modules/',
      'docs/node_modules/pkg/index.js',
      'docs/.git/',
      'docs/.git/config',
      'docs/empty/',
    ]) {
      t.includes(`BRW-05 folder zip includes ${expected}`, names, expected);
    }
    for (const forbidden of ['docs/link-file', 'docs/link-dir', 'docs/link-dir/', 'docs/link-dir/b.md', 'docs/pipe.fifo']) {
      t.eq(`BRW-05 folder zip skips ${forbidden}`, names.includes(forbidden), false);
    }
    t.eq('BRW-05 folder zip names are all inside the top-level prefix', {
      prefix: names.every((name) => name.startsWith('docs/')),
      traversal: names.every((name) => !name.includes('..') && !name.startsWith('/')),
    }, { prefix: true, traversal: true });
    t.eq('BRW-05 symlink/fifo setup was exercised', linksOk && fifoOk, true);

    // Root zip uses the served root name as prefix and includes root hidden content.
    const rootZip = await fetch(`${base}/?download=zip`);
    const rootBytes = Buffer.from(await rootZip.arrayBuffer());
    const rootNames = zipNames(rootBytes);
    t.eq('BRW-05 root zip uses the root directory name and includes hidden/real content', {
      disposition: rootZip.headers.get('content-disposition'),
      prefix: rootNames.every((name) => name.startsWith('root/')),
      dotenv: rootNames.includes('root/.env'),
      dotfile: rootNames.includes('root/.dotfile'),
      nestedHidden: rootNames.includes('root/docs/.hidden'),
      nodeModules: rootNames.includes('root/node_modules/pkg/index.js'),
      git: rootNames.includes('root/.git/config'),
      emptyDir: rootNames.includes('root/empty-root/'),
      symlink: rootNames.includes('root/root-link'),
    }, {
      disposition: 'attachment; filename="root.zip"; filename*=UTF-8\'\'root%2Ezip',
      prefix: true,
      dotenv: true,
      dotfile: true,
      nestedHidden: true,
      nodeModules: true,
      git: true,
      emptyDir: true,
      symlink: false,
    });

    // Empty folders still contain their own top-level directory entry.
    const voidZip = await fetch(`${base}/void/?download=zip`);
    const voidNames = zipNames(Buffer.from(await voidZip.arrayBuffer()));
    t.eq('BRW-05 empty folder zip contains only its top-level directory entry', [voidZip.status, voidNames, voidZip.headers.get('content-disposition')], [200, ['void/'], 'attachment; filename="void.zip"; filename*=UTF-8\'\'void%2Ezip']);

    // Chinese/space and quote/semicolon folder names are encoded and sanitized.
    const chineseZip = await fetch(`${base}/${encodePath('中文 目录')}/?download=zip`);
    const chineseDisposition = chineseZip.headers.get('content-disposition') || '';
    t.eq('BRW-05 Chinese folder zip keeps an ASCII fallback plus RFC5987 name', {
      fallback: chineseDisposition.includes('filename="__ __.zip"'),
      rfc5987: chineseDisposition.includes("filename*=UTF-8''%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95%2Ezip"),
      names: zipNames(Buffer.from(await chineseZip.arrayBuffer())).includes('中文 目录/文件.md'),
    }, { fallback: true, rfc5987: true, names: true });
    const quoteZip = await fetch(`${base}/${encodePath('q"x;y')}/?download=zip`);
    const quoteDisposition = quoteZip.headers.get('content-disposition') || '';
    t.eq('BRW-05 quote/semicolon folder zip sanitizes the header', {
      noBreaks: !quoteDisposition.includes('\r') && !quoteDisposition.includes('\n'),
      fallback: quoteDisposition.includes('filename="q_x_y.zip"'),
      encoded: quoteDisposition.includes("filename*=UTF-8''q%22x%3By%2Ezip"),
    }, { noBreaks: true, fallback: true, encoded: true });

    // prepare -> token: single use, bound to the normalized folder, wrong path does not consume.
    const prepared = await prepareFolder(base, 'docs');
    t.eq('BRW-05 prepare returns {token,name} as JSON', {
      status: prepared.status,
      type: prepared.headers.get('content-type'),
      noStore: prepared.headers.get('cache-control'),
      name: prepared.name,
      token: typeof prepared.token === 'string' && prepared.token.length >= 16,
    }, { status: 200, type: 'application/json; charset=utf-8', noStore: 'no-store', name: 'docs.zip', token: true });
    const wrongRoot = await fetch(`${base}/?download=zip&token=${encodeURIComponent(prepared.token)}`);
    const wrongRootText = await wrongRoot.text();
    t.eq('BRW-05 token on a different folder returns 410 without consuming', {
      status: wrongRoot.status,
      type: wrongRoot.headers.get('content-type'),
      message: wrongRootText.includes('下载链接已失效，请重新点击下载'),
      noStore: wrongRoot.headers.get('cache-control'),
    }, { status: 410, type: 'text/plain; charset=utf-8', message: true, noStore: 'no-store' });
    const right = await fetch(`${base}/docs/?download=zip&token=${encodeURIComponent(prepared.token)}`);
    const rightBytes = Buffer.from(await right.arrayBuffer());
    t.eq('BRW-05 token stays valid after a mismatched attempt and streams the zip', [right.status, right.headers.get('content-type'), rightBytes.subarray(0, 2).toString('latin1'), zipNames(rightBytes).includes('docs/a.md')], [200, 'application/zip', 'PK', true]);
    const reuse = await fetch(`${base}/docs/?download=zip&token=${encodeURIComponent(prepared.token)}`);
    t.eq('BRW-05 token is single-use', reuse.status, 410);
    const prepareZero = await jsonReply(`${base}/docs/?download=zip&prepare=0`);
    t.eq('BRW-05 any prepare key (not only =1) prepares a token', [prepareZero.status, typeof prepareZero.json?.token], [200, 'string']);
    t.eq('BRW-05 unknown token is rejected', (await fetch(`${base}/docs/?download=zip&token=bogus`)).status, 410);

    // Path normalization: /docs/../ normalizes to the root folder.
    const rawPrepared = await rawRequest(server, '/docs/../?download=zip&prepare=1');
    t.eq('BRW-05 raw /docs/../ prepare normalizes to the root folder', [rawPrepared.status, JSON.parse(rawPrepared.text).name], [200, 'root.zip']);
    const rawToken = JSON.parse(rawPrepared.text).token;
    const normalizedUse = await fetch(`${base}/?download=zip&token=${encodeURIComponent(rawToken)}`);
    t.eq('BRW-05 normalized token is usable on /', [normalizedUse.status, Buffer.from(await normalizedUse.arrayBuffer()).subarray(0, 2).toString('latin1')], [200, 'PK']);
    const rawPrepared2 = await rawRequest(server, '/docs/../?download=zip&prepare=1');
    const rawToken2 = JSON.parse(rawPrepared2.text).token;
    t.eq('BRW-05 normalized token is not valid for /docs/', (await fetch(`${base}/docs/?download=zip&token=${encodeURIComponent(rawToken2)}`)).status, 410);

    // Token pool: 8 max, shared with offline packages; the 9th evicts the oldest.
    const folderTokens = [];
    for (let index = 0; index < 8; index += 1) {
      const reply = await prepareFolder(base, 'docs');
      t.eq(`BRW-05 folder token ${index} prepared`, reply.status, 200);
      folderTokens.push(reply.token);
    }
    const offline = await jsonReply(`${base}/offline.md?__mirador=offline&prepare=1`);
    t.eq('BRW-05 offline package prepare mints a token in the shared pool', [offline.status, offline.json?.name, typeof offline.json?.token], [200, 'offline.zip', 'string']);
    t.eq('BRW-05 shared pool evicts the oldest folder token on the 9th token', (await fetch(`${base}/docs/?download=zip&token=${encodeURIComponent(folderTokens[0])}`)).status, 410);
    const newestFolder = await fetch(`${base}/docs/?download=zip&token=${encodeURIComponent(folderTokens[7])}`);
    t.eq('BRW-05 newest folder token survives the shared-pool eviction', [newestFolder.status, Buffer.from(await newestFolder.arrayBuffer()).subarray(0, 2).toString('latin1')], [200, 'PK']);
    const offlineDownload = await fetch(`${base}/offline.md?__mirador=offline&token=${encodeURIComponent(offline.json.token)}`);
    t.eq('BRW-05 offline token downloads its zip', [offlineDownload.status, offlineDownload.headers.get('content-disposition')?.includes('offline.zip'), Buffer.from(await offlineDownload.arrayBuffer()).subarray(0, 2).toString('latin1')], [200, true, 'PK']);

    // HEAD semantics.
    const headPrepare = await fetch(`${base}/docs/?download=zip&prepare=1`, { method: 'HEAD' });
    t.eq('BRW-05 HEAD prepare returns 405', [headPrepare.status, headPrepare.headers.get('content-type'), headPrepare.headers.get('content-length'), await headPrepare.text()], [405, 'text/plain; charset=utf-8', '18', '']);
    const tokenForHead = (await prepareFolder(base, 'docs')).token;
    const headToken = await fetch(`${base}/docs/?download=zip&token=${encodeURIComponent(tokenForHead)}`, { method: 'HEAD' });
    const headTokenLength = Number(headToken.headers.get('content-length') || 0);
    t.eq('BRW-05 HEAD token returns zip headers without a body and consumes the token', {
      status: headToken.status,
      type: headToken.headers.get('content-type'),
      length: headTokenLength > 0,
      body: (await headToken.text()) === '',
      disposition: headToken.headers.get('content-disposition')?.includes('docs.zip'),
    }, { status: 200, type: 'application/zip', length: true, body: true, disposition: true });
    t.eq('BRW-05 GET after HEAD-token is 410', (await fetch(`${base}/docs/?download=zip&token=${encodeURIComponent(tokenForHead)}`)).status, 410);
    const headDirect = await fetch(`${base}/docs/?download=zip`, { method: 'HEAD' });
    t.eq('BRW-05 direct HEAD builds the zip headers and drops the body', {
      status: headDirect.status,
      type: headDirect.headers.get('content-type'),
      length: Number(headDirect.headers.get('content-length') || 0) > 0,
      body: (await headDirect.text()) === '',
      nextGet: (await fetch(`${base}/docs/?download=zip`)).status,
    }, { status: 200, type: 'application/zip', length: true, body: true, nextGet: 200 });

    // Archive virtual folders and roots.
    const archiveRoot = (await fetchText(`${base}/bundle.zip/`)).text;
    t.eq('BRW-05 archive virtual rows link virtual folder zips and the container', {
      docsZip: archiveRoot.includes('href="/bundle.zip/docs/?download=zip"'),
      dataZip: archiveRoot.includes('data-zip="1"'),
      container: archiveRoot.includes('href="/bundle.zip?download=1"'),
    }, { docsZip: true, dataZip: true, container: true });
    const virtualZip = await fetch(`${base}/bundle.zip/docs/?download=zip`);
    const virtualBytes = Buffer.from(await virtualZip.arrayBuffer());
    const virtualNames = zipNames(virtualBytes);
    t.eq('BRW-05 archive virtual folder zip is built from the virtual subtree', {
      status: virtualZip.status,
      disposition: virtualZip.headers.get('content-disposition'),
      prefix: virtualNames.every((name) => name.startsWith('docs/')),
      a: virtualNames.includes('docs/a.md'),
      nested: virtualNames.includes('docs/sub/b.md'),
      empty: virtualNames.includes('docs/empty/'),
      outside: virtualNames.includes('root.txt'),
    }, {
      status: 200,
      disposition: 'attachment; filename="docs.zip"; filename*=UTF-8\'\'docs%2Ezip',
      prefix: true,
      a: true,
      nested: true,
      empty: true,
      outside: false,
    });
    const virtualRootZip = await fetch(`${base}/bundle.zip/?download=zip`);
    const virtualRootNames = zipNames(Buffer.from(await virtualRootZip.arrayBuffer()));
    t.eq('BRW-05 archive virtual root zip is named bundle.zip.zip with a virtual-root prefix', {
      disposition: virtualRootZip.headers.get('content-disposition'),
      prefix: virtualRootNames.every((name) => name.startsWith('bundle.zip/')),
      a: virtualRootNames.includes('bundle.zip/docs/a.md'),
      root: virtualRootNames.includes('bundle.zip/root.txt'),
    }, {
      disposition: 'attachment; filename="bundle.zip.zip"; filename*=UTF-8\'\'bundle%2Ezip%2Ezip',
      prefix: true,
      a: true,
      root: true,
    });
    const virtualPrepared = await prepareFolder(base, 'bundle.zip/docs');
    t.eq('BRW-05 archive virtual folder prepare returns the virtual folder name', [virtualPrepared.status, virtualPrepared.name], [200, 'docs.zip']);
    t.eq('BRW-05 virtual token is not consumed by the archive root or a subfolder', [
      (await fetch(`${base}/bundle.zip/?download=zip&token=${encodeURIComponent(virtualPrepared.token)}`)).status,
      (await fetch(`${base}/bundle.zip/docs/sub/?download=zip&token=${encodeURIComponent(virtualPrepared.token)}`)).status,
    ], [410, 410]);
    const virtualUse = await fetch(`${base}/bundle.zip/docs/?download=zip&token=${encodeURIComponent(virtualPrepared.token)}`);
    t.eq('BRW-05 virtual token downloads the matching virtual folder zip', [virtualUse.status, Buffer.from(await virtualUse.arrayBuffer()).subarray(0, 2).toString('latin1')], [200, 'PK']);
    t.eq('BRW-05 virtual token is single-use', (await fetch(`${base}/bundle.zip/docs/?download=zip&token=${encodeURIComponent(virtualPrepared.token)}`)).status, 410);

    // Nested archive virtual folders share the same flow.
    const nestedZip = await fetch(`${base}/nested.zip/inner.zip/docs/?download=zip`);
    const nestedNames = zipNames(Buffer.from(await nestedZip.arrayBuffer()));
    t.eq('BRW-05 nested archive virtual folder zip uses the innermost folder', {
      status: nestedZip.status,
      disposition: nestedZip.headers.get('content-disposition')?.includes('docs.zip'),
      prefix: nestedNames.every((name) => name.startsWith('docs/')),
      a: nestedNames.includes('docs/a.md'),
    }, { status: 200, disposition: true, prefix: true, a: true });

    // ?download=1 on the archive container itself; ineffective on virtual directories.
    const originalArchive = Buffer.from(await (await fetch(`${base}/bundle.zip?download=1`)).arrayBuffer());
    for (const uri of ['/bundle.zip?download=1', '/bundle.zip/?download=1']) {
      const container = await fetch(`${base}${uri}`);
      const bytes = Buffer.from(await container.arrayBuffer());
      t.eq(`BRW-05 ${uri} downloads the archive container itself`, {
        status: container.status,
        type: container.headers.get('content-type'),
        disposition: container.headers.get('content-disposition')?.includes('filename="bundle.zip"'),
        sameBytes: bytes.equals(originalArchive),
      }, { status: 200, type: 'application/zip', disposition: true, sameBytes: true });
    }
    for (const uri of ['/bundle.zip/docs/?download=1', '/bundle.zip/docs/?zip=1', '/docs/?download=1', '/docs/?zip=1']) {
      const listing = await fetchText(`${base}${uri}`);
      t.eq(`BRW-05 ${uri} stays a directory listing`, { status: listing.status, html: listing.text.includes('class="dir-head"'), pk: listing.text.startsWith('PK') }, { status: 200, html: true, pk: false });
    }
  });

  // ---------- --folder-zip-max-bytes cap ----------
  await withServer({ root, extraArgs: ['--folder-zip-max-bytes', '1'], noSettings: true }, async (server) => {
    const base = server.url;
    const direct = await fetch(`${base}/docs/?download=zip`);
    const directText = await direct.text();
    t.eq('BRW-05 --folder-zip-max-bytes caps direct folder zip with a 413 page', {
      status: direct.status,
      html: (direct.headers.get('content-type') || '').includes('text/html'),
      message: directText.includes('文件夹过大，无法打包下载'),
      pk: directText.startsWith('PK'),
    }, { status: 413, html: true, message: true, pk: false });
    const prepared = await jsonReply(`${base}/docs/?download=zip&prepare=1`);
    t.eq('BRW-05 --folder-zip-max-bytes caps prepare with a 413 JSON error', [prepared.status, prepared.headers.get('content-type')?.startsWith('application/json'), prepared.json?.error], [413, true, '文件夹过大，无法打包下载']);
  });
}
