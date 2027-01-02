// BRW-05: folder zip streaming, prepare/token, limits and archive virtual folders.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { symlink } from 'node:fs/promises';
import { withServer, fetchText, sleep } from '../../support/harness.mjs';
import {
  rawRequest,
  zipNames,
  makeZip,
  writeZipFile,
  seedTree,
  seedEmptyDirs,
  encodePath,
  realClickAt,
  pressEscape,
  waitForMounted,
} from './_helpers.mjs';
import { browserDownload } from '../archives/_browse-helpers.mjs';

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

function zipLinkSelector(folder) {
  return `.dir-row[data-name="${folder}"] a[data-zip]`;
}

async function clickZipLink(page, folder) {
  return page.evaluate(`(() => {
    const link = document.querySelector(${JSON.stringify(zipLinkSelector(folder))});
    if (!link) return false;
    link.click();
    return true;
  })()`);
}

// Observe the zip island's fetches, token-download anchors and confirm dialogs
// without changing the flow (browser boundary probe).
async function installZipProbe(page) {
  await page.evaluate(`(() => {
    window.__zipRequests = [];
    window.__zipTokenAnchors = [];
    window.__zipConfirmSeen = 0;
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init = {}) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('download=zip')) window.__zipRequests.push(url);
      return realFetch(input, init);
    };
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (String(this.href).includes('token=')) window.__zipTokenAnchors.push(this.href);
      return realClick.apply(this, arguments);
    };
    const observer = new MutationObserver(() => {
      if (document.querySelector('.zip-confirm-overlay')) window.__zipConfirmSeen += 1;
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.__zipConfirmObserver = observer;
  })()`);
}

async function installZipLoadingProbe(page) {
  await page.evaluate(`(() => {
    window.__zipLoadingMessages = [];
    const observer = new MutationObserver(() => {
      const message = document.querySelector('.loading-overlay .loading-message')?.textContent;
      if (message && window.__zipLoadingMessages[window.__zipLoadingMessages.length - 1] !== message) {
        window.__zipLoadingMessages.push(message);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    window.__zipLoadingObserver = observer;
  })()`);
}

async function zipProbeState(page, folder) {
  return page.evaluate(`(() => ({
    requests: window.__zipRequests.slice(),
    tokenAnchors: window.__zipTokenAnchors.slice(),
    confirmSeen: window.__zipConfirmSeen,
    focusOnTrigger: document.activeElement?.matches(${JSON.stringify(zipLinkSelector(folder))}) === true,
    dialog: document.querySelector('.zip-confirm-overlay') !== null,
    loading: document.querySelector('.loading-overlay') !== null,
    errorTone: document.querySelector('.loading-overlay[data-tone="error"]') !== null,
  }))()`);
}

const nonCheckRequests = (requests) => requests.filter((url) => !url.includes('check=1'));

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
    'clean/note.md': '# clean\n',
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
  const isWindows = process.platform === 'win32';

  // The skipped list the preflight must return for the generated fixture. The
  // confirmation dialog lists exactly this full, sorted, folder-relative list.
  const expectedDocsSkipped = [];
  if (linksOk) {
    expectedDocsSkipped.push({ path: 'link-dir', reason: '链接文件' }, { path: 'link-file', reason: '链接文件' });
  }
  if (fifoOk) expectedDocsSkipped.push({ path: 'pipe.fifo', reason: '特殊文件' });
  const byPath = (left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  expectedDocsSkipped.sort(byPath);
  const expectedRootSkipped = [
    ...expectedDocsSkipped.map((entry) => ({ path: `docs/${entry.path}`, reason: entry.reason })),
    ...(linksOk ? [{ path: 'root-link', reason: '链接文件' }] : []),
  ].sort(byPath);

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
    t.eq('BRW-05 symlink/fifo setup was exercised', isWindows || (linksOk && fifoOk), true);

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

    // ---------- Preflight check: skipped list, sorting, priority, HEAD ----------
    const checkDocs = await jsonReply(`${base}/docs/?download=zip&check=1`);
    t.eq('BRW-05 check lists skipped paths and reasons sorted relative to the folder', {
      status: checkDocs.status,
      type: checkDocs.headers.get('content-type'),
      noStore: checkDocs.headers.get('cache-control'),
      nosniff: checkDocs.headers.get('x-content-type-options'),
      shape: checkDocs.json && Object.keys(checkDocs.json).join(','),
      skipped: checkDocs.json?.skipped,
    }, {
      status: 200,
      type: 'application/json; charset=utf-8',
      noStore: 'no-store',
      nosniff: 'nosniff',
      shape: 'skipped',
      skipped: expectedDocsSkipped,
    });
    t.eq('BRW-05 check paths are folder-relative with no host path, prefix, recursion or trailing slash', {
      noHostPath: !checkDocs.text.includes(root),
      noPrefix: !checkDocs.text.includes('docs/'),
      noTrailingSlash: !checkDocs.text.includes('link-dir/'),
      noRecursion: !checkDocs.text.includes('b.md'),
      relative: (checkDocs.json?.skipped || []).every((entry) => !entry.path.startsWith('/') && !entry.path.includes('\\')),
    }, { noHostPath: true, noPrefix: true, noTrailingSlash: true, noRecursion: true, relative: true });
    const checkRoot = await jsonReply(`${base}/?download=zip&check=1`);
    t.eq('BRW-05 root check keeps the docs/ segment and lists root links', {
      status: checkRoot.status,
      skipped: checkRoot.json?.skipped,
      noHostPath: !checkRoot.text.includes(root),
    }, { status: 200, skipped: expectedRootSkipped, noHostPath: true });
    const checkClean = await jsonReply(`${base}/clean/?download=zip&check=1`);
    const checkVoid = await jsonReply(`${base}/void/?download=zip&check=1`);
    t.eq('BRW-05 check returns an empty skipped array for clean and empty folders', [checkClean.status, checkClean.json, checkVoid.status, checkVoid.json], [200, { skipped: [] }, 200, { skipped: [] }]);
    const checkBoth = await jsonReply(`${base}/docs/?download=zip&check=1&prepare=1`);
    t.eq('BRW-05 check wins over prepare in the same request', {
      status: checkBoth.status,
      skipped: checkBoth.json?.skipped,
      hasToken: typeof checkBoth.json?.token === 'string',
    }, { status: 200, skipped: expectedDocsSkipped, hasToken: false });
    const checkTokenPrepared = await prepareFolder(base, 'docs');
    t.eq('BRW-05 prepare still returns {token,name} without skipped', Object.keys(checkTokenPrepared.json || {}).sort().join(','), 'name,token');
    const checkWithToken = await jsonReply(`${base}/docs/?download=zip&check=0&token=${encodeURIComponent(checkTokenPrepared.token)}`);
    t.eq('BRW-05 check=0 still triggers preflight and ignores the token', {
      status: checkWithToken.status,
      skipped: checkWithToken.json?.skipped,
      hasToken: typeof checkWithToken.json?.token === 'string',
    }, { status: 200, skipped: expectedDocsSkipped, hasToken: false });
    const tokenAfterCheck = await fetch(`${base}/docs/?download=zip&token=${encodeURIComponent(checkTokenPrepared.token)}`);
    t.eq('BRW-05 a token passed with check is not consumed', [tokenAfterCheck.status, Buffer.from(await tokenAfterCheck.arrayBuffer()).subarray(0, 2).toString('latin1')], [200, 'PK']);
    const headCheck = await fetch(`${base}/docs/?download=zip&check=1`, { method: 'HEAD' });
    t.eq('BRW-05 HEAD check returns 405 without a body', [headCheck.status, headCheck.headers.get('content-type'), headCheck.headers.get('content-length'), await headCheck.text()], [405, 'text/plain; charset=utf-8', '18', '']);
    const headCheckVirtual = await fetch(`${base}/bundle.zip/docs/?download=zip&check=1`, { method: 'HEAD' });
    t.eq('BRW-05 HEAD check on a virtual folder returns 405', [headCheckVirtual.status, await headCheckVirtual.text()], [405, '']);
    const checkVirtual = await jsonReply(`${base}/bundle.zip/docs/?download=zip&check=1`);
    t.eq('BRW-05 archive virtual folder check returns folder-relative skips', [checkVirtual.status, checkVirtual.json], [200, { skipped: [] }]);
    const checkVirtualRoot = await jsonReply(`${base}/bundle.zip/?download=zip&check=1`);
    t.eq('BRW-05 archive virtual root check returns folder-relative skips', [checkVirtualRoot.status, checkVirtualRoot.json], [200, { skipped: [] }]);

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

    // ---------- Real Chrome: precheck confirm, cancel/Esc/backdrop, continue download ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 900);

      // 1) A folder with zero skipped entries downloads directly with no dialog.
      await page.goto(`${base}/`);
      await waitForMounted(page, 'dirzip');
      await installZipProbe(page);
      await installZipLoadingProbe(page);
      const cleanDownload = await browserDownload(ctx.browser, page, { click: zipLinkSelector('clean'), expected: 'clean.zip' });
      const cleanNames = zipNames(cleanDownload.buffer);
      const cleanState = await page.evaluate(`(() => {
        window.__zipLoadingObserver?.disconnect();
        return {
          messages: window.__zipLoadingMessages.slice(),
          requests: window.__zipRequests.slice(),
          tokenAnchors: window.__zipTokenAnchors.slice(),
          confirmSeen: window.__zipConfirmSeen,
          dialog: document.querySelector('.zip-confirm-overlay') !== null,
          loading: document.querySelector('.loading-overlay') !== null,
        };
      })()`);
      t.eq('BRW-05 zero-skip folder downloads directly without a confirm dialog', {
        name: cleanDownload.name,
        names: cleanNames,
        confirmSeen: cleanState.confirmSeen,
        dialog: cleanState.dialog,
      }, { name: 'clean.zip', names: ['clean/', 'clean/note.md'], confirmSeen: 0, dialog: false });
      const cleanCheckAt = cleanState.requests.findIndex((url) => url.includes('clean/?download=zip&check=1'));
      const cleanPrepareAt = cleanState.requests.findIndex((url) => url.includes('clean/?download=zip&prepare=1'));
      const cleanCheckMessageAt = cleanState.messages.indexOf('正在检查文件夹…');
      const cleanCompressMessageAt = cleanState.messages.indexOf('正在压缩文件夹…');
      t.eq('BRW-05 zero-skip folder runs check then prepare, shows the compress loading and downloads with a token', {
        checkThenPrepare: cleanCheckAt >= 0 && cleanPrepareAt > cleanCheckAt,
        compressMessage: cleanCompressMessageAt >= 0 && (cleanCheckMessageAt < 0 || cleanCheckMessageAt < cleanCompressMessageAt),
        loadingGone: cleanState.loading === false,
        token: cleanState.tokenAnchors.some((url) => url.includes('clean/') && url.includes('token=')),
      }, { checkThenPrepare: true, compressMessage: true, loadingGone: true, token: true });
      await cleanDownload.cleanup();

      if (expectedDocsSkipped.length > 0) {
        // 2) Skipped folder: dialog lists every skip; cancel/Esc/backdrop never download.
        await page.goto(`${base}/`);
        await waitForMounted(page, 'dirzip');
        await installZipProbe(page);
        const openDocsDialog = async () => {
          const clicked = await clickZipLink(page, 'docs');
          const opened = await page.waitFor(`document.querySelector('.zip-confirm-overlay .zip-confirm') !== null`, 4000);
          return clicked && opened;
        };
        t.eq('BRW-05 clicking a folder with skipped entries opens the confirmation dialog', await openDocsDialog(), true);
        const dialogState = await page.evaluate(`(() => {
          const overlay = document.querySelector('.zip-confirm-overlay');
          const dialog = overlay?.querySelector('.zip-confirm');
          const list = dialog?.querySelector('.zip-confirm-list');
          return {
            role: dialog?.getAttribute('role'),
            modal: dialog?.getAttribute('aria-modal'),
            labelledby: dialog?.getAttribute('aria-labelledby'),
            describedby: dialog?.getAttribute('aria-describedby'),
            title: dialog?.querySelector('.zip-confirm-title')?.textContent,
            desc: dialog?.querySelector('.zip-confirm-desc')?.textContent,
            items: Array.from(dialog?.querySelectorAll('.zip-confirm-item') || []).map((item) => [item.querySelector('.zip-confirm-path')?.textContent, item.querySelector('.zip-confirm-reason')?.textContent]),
            buttons: Array.from(dialog?.querySelectorAll('.zip-confirm-actions button') || []).map((button) => [button.textContent, button.className]),
            focusDialog: document.activeElement === dialog,
            focusButton: document.activeElement?.tagName === 'BUTTON',
            listOverflow: list ? getComputedStyle(list).overflowY : '',
            listMaxHeight: list ? getComputedStyle(list).maxHeight : '',
            loadingClosed: document.querySelector('.loading-overlay') === null,
            requests: window.__zipRequests.slice(),
            tokenAnchors: window.__zipTokenAnchors.slice(),
          };
        })()`);
        t.eq('BRW-05 confirm dialog is labelled, lists every skipped path and reason, and focuses its container', {
          role: dialogState.role,
          modal: dialogState.modal,
          labelledby: dialogState.labelledby,
          describedby: dialogState.describedby,
          title: dialogState.title,
          desc: dialogState.desc,
          items: dialogState.items,
          focusDialog: dialogState.focusDialog,
          focusButton: dialogState.focusButton,
        }, {
          role: 'dialog',
          modal: 'true',
          labelledby: 'zip-confirm-title',
          describedby: 'zip-confirm-desc',
          title: '部分文件未打包',
          desc: `以下 ${expectedDocsSkipped.length} 个文件未能加入压缩包，其余内容不受影响。`,
          items: expectedDocsSkipped.map((entry) => [entry.path, entry.reason]),
          focusDialog: true,
          focusButton: false,
        });
        t.eq('BRW-05 confirm dialog buttons keep the approved order and the list scrolls internally', {
          buttons: dialogState.buttons,
          listOverflow: dialogState.listOverflow,
          listMaxHeight: dialogState.listMaxHeight,
          loadingClosed: dialogState.loadingClosed,
        }, {
          buttons: [['取消', 'action'], ['继续下载', 'action primary']],
          listOverflow: 'auto',
          listMaxHeight: '216px',
          loadingClosed: true,
        });
        t.eq('BRW-05 opening the dialog sends only the check request (no prepare, no token download)', {
          checks: dialogState.requests.filter((url) => url.includes('/docs/?download=zip&check=1')).length,
          extra: nonCheckRequests(dialogState.requests),
          tokenAnchors: dialogState.tokenAnchors,
        }, { checks: 1, extra: [], tokenAnchors: [] });

        await page.evaluate(`document.querySelector('.zip-confirm-actions button:not(.primary)').click()`);
        t.eq('BRW-05 取消 closes the confirm dialog and loading without error', await page.waitFor(`document.querySelector('.zip-confirm-overlay') === null && document.querySelector('.loading-overlay') === null`, 2000), true);
        await sleep(250);
        const afterCancel = await zipProbeState(page, 'docs');
        t.eq('BRW-05 取消 does not prepare, download or show an error and returns focus to the trigger', {
          focusOnTrigger: afterCancel.focusOnTrigger,
          extra: nonCheckRequests(afterCancel.requests),
          tokenAnchors: afterCancel.tokenAnchors,
          dialog: afterCancel.dialog,
          loading: afterCancel.loading,
          errorTone: afterCancel.errorTone,
        }, { focusOnTrigger: true, extra: [], tokenAnchors: [], dialog: false, loading: false, errorTone: false });

        t.eq('BRW-05 confirm dialog reopens after cancel', await openDocsDialog(), true);
        await pressEscape(page);
        t.eq('BRW-05 Escape closes the confirm dialog', await page.waitFor(`document.querySelector('.zip-confirm-overlay') === null && document.querySelector('.loading-overlay') === null`, 2000), true);
        await sleep(200);
        const afterEsc = await zipProbeState(page, 'docs');
        t.eq('BRW-05 Escape cancels without prepare/download and returns focus to the trigger', {
          focusOnTrigger: afterEsc.focusOnTrigger,
          extra: nonCheckRequests(afterEsc.requests),
          tokenAnchors: afterEsc.tokenAnchors,
          dialog: afterEsc.dialog,
          loading: afterEsc.loading,
          errorTone: afterEsc.errorTone,
        }, { focusOnTrigger: true, extra: [], tokenAnchors: [], dialog: false, loading: false, errorTone: false });

        t.eq('BRW-05 confirm dialog reopens for the backdrop check', await openDocsDialog(), true);
        await realClickAt(page, { x: 8, y: 8 });
        t.eq('BRW-05 clicking the backdrop closes the confirm dialog', await page.waitFor(`document.querySelector('.zip-confirm-overlay') === null && document.querySelector('.loading-overlay') === null`, 2000), true);
        await sleep(200);
        const afterBackdrop = await zipProbeState(page, 'docs');
        t.eq('BRW-05 backdrop cancel does not prepare/download and returns focus to the trigger', {
          focusOnTrigger: afterBackdrop.focusOnTrigger,
          extra: nonCheckRequests(afterBackdrop.requests),
          tokenAnchors: afterBackdrop.tokenAnchors,
          dialog: afterBackdrop.dialog,
          loading: afterBackdrop.loading,
          errorTone: afterBackdrop.errorTone,
        }, { focusOnTrigger: true, extra: [], tokenAnchors: [], dialog: false, loading: false, errorTone: false });

        // 3) Continue: closes the dialog, shows the compress loading, downloads the real zip.
        t.eq('BRW-05 confirm dialog reopens before continuing', await openDocsDialog(), true);
        await installZipLoadingProbe(page);
        const docsDownload = await browserDownload(ctx.browser, page, { click: '.zip-confirm-actions .action.primary', expected: 'docs.zip' });
        const docsNames = zipNames(docsDownload.buffer);
        const continueState = await page.evaluate(`(() => {
          window.__zipLoadingObserver?.disconnect();
          return {
            messages: window.__zipLoadingMessages.slice(),
            requests: window.__zipRequests.slice(),
            tokenAnchors: window.__zipTokenAnchors.slice(),
            dialog: document.querySelector('.zip-confirm-overlay') !== null,
            loading: document.querySelector('.loading-overlay') !== null,
          };
        })()`);
        t.eq('BRW-05 继续下载 compresses and downloads the real zip after the dialog closes', {
          name: docsDownload.name,
          hasA: docsNames.includes('docs/a.md'),
          hasSubB: docsNames.includes('docs/sub/b.md'),
          skipped: docsNames.some((name) => name.includes('link-') || name.includes('pipe.fifo')),
          dialog: continueState.dialog,
          loadingGone: continueState.loading === false,
        }, { name: 'docs.zip', hasA: true, hasSubB: true, skipped: false, dialog: false, loadingGone: true });
        t.eq('BRW-05 继续下载 shows the compress loading and performs check, prepare and token download in order', {
          checks: continueState.requests.filter((url) => url.includes('/docs/?download=zip&check=1')).length,
          prepares: continueState.requests.filter((url) => url.includes('/docs/?download=zip&prepare=1')).length,
          token: continueState.tokenAnchors.some((url) => url.includes('/docs/?download=zip&token=')),
          compressMessage: continueState.messages.includes('正在压缩文件夹…'),
        }, { checks: 4, prepares: 1, token: true, compressMessage: true });
        await docsDownload.cleanup();
      } else {
        // Platforms without symlink/FIFO support have no skipped entries: the
        // same folder must go straight to compress/download without a dialog.
        const docsDownload = await browserDownload(ctx.browser, page, { click: zipLinkSelector('docs'), expected: 'docs.zip' });
        const state = await zipProbeState(page, 'docs');
        t.eq('BRW-05 folder without skips downloads directly without a confirm dialog', {
          name: docsDownload.name,
          dialog: state.dialog,
          confirmSeen: state.confirmSeen,
          token: state.tokenAnchors.length > 0,
        }, { name: 'docs.zip', dialog: false, confirmSeen: 0, token: true });
        await docsDownload.cleanup();
      }
    });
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
    const checkTight = await jsonReply(`${base}/docs/?download=zip&check=1`);
    t.eq('BRW-05 check ignores --folder-zip-max-bytes (preflight never builds a zip)', [checkTight.status, checkTight.json?.skipped], [200, expectedDocsSkipped]);
  });
}
