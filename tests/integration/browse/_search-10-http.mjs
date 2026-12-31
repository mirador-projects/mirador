// BRW-10: root-scoped global search endpoint — real binary, real HTTP, no browser.
import { spawnSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { freePort, sleep, withServer } from '../../support/harness.mjs';
import { rawRequest } from './_helpers.mjs';

const enc = (value) => encodeURIComponent(value);
const searchPath = (query) => `/_search?__mirador=search&q=${enc(query)}`;
const rootSearchPath = (rootName, query) => `/${enc(rootName)}/_search?__mirador=search&q=${enc(query)}`;
const JSON_TYPE = 'application/json; charset=utf-8';

function pathsOf(json) {
  return (json.items || []).map((item) => item.path);
}

function itemOf(json, path) {
  return (json.items || []).find((item) => item.path === path);
}

function parseJson(reply) {
  return JSON.parse(reply.text);
}

async function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, rel);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
}

function numberedFiles(prefix, count, content) {
  return Object.fromEntries(Array.from({ length: count }, (_, index) => [
    `${prefix}-${String(index).padStart(2, '0')}.txt`,
    `${content} ${index}\n`,
  ]));
}

async function waitForLog(server, predicate, timeout = 5000) {
  const deadline = Date.now() + timeout;
  let log = server.log();
  while (Date.now() < deadline) {
    if (predicate(log)) return log;
    await sleep(25);
    log = server.log();
  }
  return log;
}

export async function runBrw10Http(t, ctx) {
  const root = ctx.fixtureRoot;
  const unicodeHref = `/${enc('中文 目录')}/${enc('说明.md')}`;
  const unicodeDirHref = `/${enc('中文 目录')}/`;

  // ---------- Single-root endpoint, matching, ordering and hrefs ----------
  await withServer({ root, noSettings: true, extraArgs: ['--verbose'] }, async (server) => {
    const reply = await rawRequest(server, searchPath('星舟'));
    t.eq('BRW-10 search returns JSON with no-store and nosniff', [
      reply.status,
      reply.header('content-type'),
      reply.header('cache-control'),
      reply.header('x-content-type-options'),
    ], [200, JSON_TYPE, 'no-store', 'nosniff']);
    t.eq('BRW-10 search content-length equals the body bytes', reply.header('content-length'), String(reply.body.length));
    const json = parseJson(reply);
    t.eq('BRW-10 top-level response shape', {
      items: Array.isArray(json.items),
      partial: json.partial,
      stop: json.stop,
      hasMore: json.hasMore,
      nextCursor: json.nextCursor,
      scannedFiles: json.scannedFiles,
      tookMs: typeof json.tookMs,
    }, { items: true, partial: false, stop: 'complete', hasMore: false, nextCursor: null, scannedFiles: 11, tookMs: 'number' });
    t.eq('BRW-10 path matches sort before content-only matches, each by lowercased path', pathsOf(json), [
      '星舟-笔记.txt',
      '.env',
      '.hidden/secret.md',
      'docs/guide.md',
      'node_modules/pkg/index.js',
      'page.html',
      'plain/note.txt',
      'scripts/example.rs',
      'target/build.txt',
      '中文 目录/说明.md',
    ]);
    t.eq('BRW-10 every hit is a file row for this query (directory hits are covered by BRW-11)', json.items.every((item) => item.kind === 'file'), true);
    // Search scope matches the directory listing: hidden and generated
    // directories are searched at every depth instead of being skipped.
    t.eq('BRW-10 hidden and generated directories are searched like the directory listing', [
      [itemOf(json, '.hidden/secret.md')?.kind, itemOf(json, '.hidden/secret.md')?.lineCount, itemOf(json, '.hidden/secret.md')?.lines?.[0]?.line],
      [itemOf(json, 'node_modules/pkg/index.js')?.kind, itemOf(json, 'node_modules/pkg/index.js')?.lines?.[0]?.text],
      [itemOf(json, 'target/build.txt')?.kind, itemOf(json, 'target/build.txt')?.lineCount],
      json.scannedFiles,
    ], [
      ['file', 1, 3],
      ['file', '// 星舟在生成目录里也能命中'],
      ['file', 1],
      11,
    ]);

    const pathMatch = itemOf(json, '星舟-笔记.txt');
    t.eq('BRW-10 path-only hit has kind=file, lineCount 0 and no lines', [
      pathMatch.kind,
      pathMatch.pathMatch,
      pathMatch.href,
      pathMatch.lineCount,
      pathMatch.lines.length,
    ], ['file', true, '/', 0, 0]);
    const hiddenFile = itemOf(json, '.env');
    t.eq('BRW-10 hidden file is searchable with a line link', [
      hiddenFile.kind,
      hiddenFile.pathMatch,
      hiddenFile.href,
      hiddenFile.lineCount,
      [hiddenFile.lines[0].line, hiddenFile.lines[0].text, hiddenFile.lines[0].href],
    ], ['file', false, '/', 1, [1, 'SAMPLE_SEARCH=星舟', '/.env#L1C15-16']]);
    const guide = itemOf(json, 'docs/guide.md');
    t.eq('BRW-10 file header points at the parent directory while a markdown content line opens the raw source page', [
      guide.href,
      guide.lineCount,
      [guide.lines[0].line, guide.lines[0].text, guide.lines[0].href],
    ], ['/docs/', 1, [5, '关键词：星舟。', '/docs/guide.md?raw=1#L5C5-6']]);
    const html = itemOf(json, 'page.html');
    t.eq('BRW-10 HTML content line uses ?raw=1#L and keeps raw text unescaped', [
      html.href,
      html.lineCount,
      html.lines.map((line) => [line.line, line.text, line.href]),
    ], ['/', 1, [[2, '<html><head><title>星舟</title></head><body><p>星舟 HTML 示例</p></body></html>', '/page.html?raw=1#L2C20-21']]]);
    const note = itemOf(json, 'plain/note.txt');
    t.eq('BRW-10 multiple content lines are ordered by line number', [
      note.lineCount,
      note.lines.map((line) => [line.line, line.text, line.href]),
    ], [2, [
      [1, '第一行星舟', '/plain/note.txt#L1C4-5'],
      [3, '第三行星舟再次出现', '/plain/note.txt#L3C4-5'],
    ]]);
    const source = itemOf(json, 'scripts/example.rs');
    t.eq('BRW-10 source line uses #L href', [source.lineCount, source.lines[0].line, source.lines[0].href], [1, 2, '/scripts/example.rs#L2C15-16']);
    const unicode = itemOf(json, '中文 目录/说明.md');
    t.eq('BRW-10 unicode path and line hrefs are percent-encoded', [
      unicode.href,
      unicode.lines[0].href,
    ], [unicodeDirHref, `${unicodeHref}?raw=1#L3C1-2`]);

    // Real `_search` file priority, `/search` ordinary path and markers.
    const real = await rawRequest(server, '/_search');
    t.eq('BRW-10 real _search file wins without the marker', [
      real.status,
      real.header('content-type')?.startsWith('text/html'),
      real.text.includes('真实 _search 文件'),
    ], [200, true, true]);
    const realWrong = await rawRequest(server, '/_search?__mirador=wrong');
    t.eq('BRW-10 real _search file wins with a wrong marker', [
      realWrong.status,
      realWrong.text.includes('真实 _search 文件'),
    ], [200, true]);
    t.eq('BRW-10 marked endpoint wins over the real _search file', json.items.some((item) => item.path === '_search'), false);
    for (const path of ['/search', '/search?__mirador=search', `/search?__mirador=search&q=${enc('星舟')}`]) {
      const res = await rawRequest(server, path);
      t.eq(`BRW-10 ${path} stays an ordinary missing path`, res.status, 404);
    }
    const markedPage = await rawRequest(server, `/docs/guide.md?__mirador=search&q=${enc('星舟')}`);
    t.eq('BRW-10 marker on a normal page path is ignored', [
      markedPage.status,
      markedPage.header('content-type')?.startsWith('text/html'),
      markedPage.text.includes('关键词：星舟。'),
    ], [200, true, true]);

    // Query validation and JSON errors.
    for (const path of [
      '/_search?__mirador=search',
      '/_search?__mirador=search&q=',
      '/_search?__mirador=search&q=+++',
      '/_search?__mirador=search&q=%20%20',
    ]) {
      const res = await rawRequest(server, path);
      t.eq(`BRW-10 empty query ${path} is a JSON 400`, [
        res.status,
        res.header('content-type'),
        res.header('cache-control'),
        res.header('x-content-type-options'),
        res.header('content-length') === String(res.body.length),
        parseJson(res),
      ], [400, JSON_TYPE, 'no-store', 'nosniff', true, { error: 'empty_query' }]);
    }
    const tooLong = await rawRequest(server, searchPath('长'.repeat(101)));
    t.eq('BRW-10 101-character query is rejected', [tooLong.status, parseJson(tooLong)], [400, { error: 'query_too_long' }]);
    const allowed = await rawRequest(server, searchPath('长'.repeat(100)));
    t.eq('BRW-10 100-character query is accepted', [allowed.status, parseJson(allowed).items.length, parseJson(allowed).partial], [200, 0, false]);
    for (const raw of ['%ZZ', '%E4', '%']) {
      const res = await rawRequest(server, `/_search?__mirador=search&q=${raw}`);
      t.eq(`BRW-10 malformed q=${raw} is a JSON invalid_query`, [res.status, parseJson(res)], [400, { error: 'invalid_query' }]);
    }
    const trimmed = await rawRequest(server, searchPath('  星舟  '));
    t.eq('BRW-10 query is trimmed before matching', pathsOf(parseJson(trimmed)), [
      '星舟-笔记.txt', '.env', '.hidden/secret.md', 'docs/guide.md', 'node_modules/pkg/index.js', 'page.html',
      'plain/note.txt', 'scripts/example.rs', 'target/build.txt', '中文 目录/说明.md',
    ]);

    // HEAD validates the query but returns headers, Content-Length 0 and no scan.
    const head = await rawRequest(server, searchPath('星舟'), { method: 'HEAD' });
    t.eq('BRW-10 HEAD success returns JSON headers, Content-Length 0 and empty body', [
      head.status,
      head.header('content-type'),
      head.header('cache-control'),
      head.header('x-content-type-options'),
      head.header('content-length'),
      head.body.length,
    ], [200, JSON_TYPE, 'no-store', 'nosniff', '0', 0]);
    for (const path of ['/_search?__mirador=search', '/_search?__mirador=search&q=%ZZ']) {
      const res = await rawRequest(server, path, { method: 'HEAD' });
      t.eq(`BRW-10 HEAD error ${path} keeps JSON headers with an empty body`, [
        res.status,
        res.header('content-type'),
        res.header('cache-control'),
        res.header('x-content-type-options'),
        res.header('content-length'),
        res.body.length,
      ], [400, JSON_TYPE, 'no-store', 'nosniff', '0', 0]);
    }

    // Non-GET/HEAD methods are rejected by the axum MethodRouter.
    for (const method of ['POST', 'OPTIONS', 'PUT', 'DELETE']) {
      const res = await rawRequest(server, `/_search?__mirador=search&q=${enc('星舟')}`, { method });
      t.eq(`BRW-10 ${method} _search is a framework 405`, [
        res.status,
        res.header('allow'),
        res.body.length,
        res.header('content-type'),
        res.header('cache-control'),
      ], [405, 'GET,HEAD', 0, '', '']);
    }

    // Verbose access log redaction: q, token, access and encoded parameter names.
    const secretQ = await rawRequest(server, searchPath('searchlogsecretvalue'));
    t.eq('BRW-10 secret-log query still answers', secretQ.status, 200);
    const encodedQ = await rawRequest(server, '/_search?__mirador=search&%71=encoded_q_secret');
    t.eq('BRW-10 %71 parameter name reaches q', [encodedQ.status, parseJson(encodedQ).items.length], [200, 0]);
    await rawRequest(server, '/_search?__mirador=search&q=%ZZ');
    await rawRequest(server, '/_nav?__mirador=nav&token=token_secret_value&access=access_secret_value');
    await rawRequest(server, '/_nav?__mirador=nav&%74oken=encoded_token_secret');
    await rawRequest(server, '/docs/guide.md?q=normal_q_secret');
    const log = await waitForLog(
      server,
      (text) => text.includes('%71=***') && text.includes('%74oken=***') && text.includes('access=***') && text.includes('q=***'),
    );
    t.includes('BRW-10 verbose log keeps the route with q redacted', log, 'GET /_search?__mirador=search&q=***');
    t.includes('BRW-10 verbose log redacts an encoded q parameter name', log, '%71=***');
    t.includes('BRW-10 verbose log still redacts token and access', [
      log.includes('token=***'),
      log.includes('access=***'),
      log.includes('%74oken=***'),
    ], [true, true, true]);
    for (const secret of ['searchlogsecretvalue', 'encoded_q_secret', 'token_secret_value', 'access_secret_value', 'encoded_token_secret', 'normal_q_secret', 'q=%ZZ']) {
      t.excludes(`BRW-10 verbose log never contains ${secret}`, log, secret);
    }
    t.excludes('BRW-10 verbose log never prints file content or the query word', log, '星舟');
  });

  // ---------- Multi-root scope, origin fallback and real files ----------
  const multiBase = join(ctx.fixtureTempDir, 'brw10-multi');
  const alphaRoot = join(multiBase, 'alpha');
  const betaRoot = join(multiBase, 'beta');
  const docsRoot = join(multiBase, 'docs');
  await writeTree(alphaRoot, {
    'alpha-note.md': '# Alpha\n\n多根星舟 alpha\n',
    '_search': 'alpha 真实 _search 文件\n',
    ...numberedFiles('cursor', 55, '游标根 alpha'),
  });
  await writeTree(betaRoot, {
    'beta-note.md': '# Beta\n\n多根星舟 beta\n',
    ...numberedFiles('cursor', 55, '游标根 beta'),
  });
  await writeTree(docsRoot, { 'multi-note.md': '# Docs\n\n多根星舟 中文根\n' });
  await withServer({
    roots: [
      { name: 'alpha', path: alphaRoot },
      { name: 'beta', path: betaRoot },
      { name: '文档 空间', path: docsRoot },
    ],
    noSettings: true,
  }, async (server) => {
    const alpha = await rawRequest(server, rootSearchPath('alpha', '多根星舟'));
    const alphaJson = parseJson(alpha);
    t.eq('BRW-10 multi-root search is scoped to the current root', pathsOf(alphaJson), ['alpha-note.md']);
    t.eq('BRW-10 multi-root hrefs carry the root prefix', [
      itemOf(alphaJson, 'alpha-note.md').href,
      itemOf(alphaJson, 'alpha-note.md').lines[0].href,
    ], ['/alpha/', '/alpha/alpha-note.md?raw=1#L3C1-4']);
    const beta = await rawRequest(server, rootSearchPath('beta', '多根星舟'));
    t.eq('BRW-10 second root searches its own files', pathsOf(parseJson(beta)), ['beta-note.md']);
    const unicodePrefix = `/${enc('文档 空间')}/`;
    const unicode = await rawRequest(server, rootSearchPath('文档 空间', '多根星舟'));
    const unicodeJson = parseJson(unicode);
    t.eq('BRW-10 unicode root prefix is encoded in hrefs', [
      pathsOf(unicodeJson),
      itemOf(unicodeJson, 'multi-note.md').href,
      itemOf(unicodeJson, 'multi-note.md').lines[0].href,
    ], [['multi-note.md'], unicodePrefix, `${unicodePrefix}multi-note.md?raw=1#L3C1-4`]);
    for (const path of [
      searchPath('多根星舟'),
      '/unknown/_search?__mirador=search&q=needle',
    ]) {
      const res = await rawRequest(server, path);
      t.eq(`BRW-10 multi-root origin ${path} is not a search endpoint`, [res.status, res.text.includes('"items"')], [404, false]);
    }
    const originPost = await rawRequest(server, searchPath('多根星舟'), { method: 'POST' });
    t.eq('BRW-10 multi-root origin POST is a framework 405 like origin _nav', [originPost.status, originPost.header('allow'), originPost.body.length], [405, 'GET,HEAD', 0]);

    const alphaReal = await rawRequest(server, '/alpha/_search');
    t.eq('BRW-10 multi-root real _search file wins without the marker', [alphaReal.status, alphaReal.text.includes('alpha 真实 _search 文件')], [200, true]);
    const alphaRealWrong = await rawRequest(server, '/alpha/_search?__mirador=wrong');
    t.eq('BRW-10 multi-root real _search file wins with a wrong marker', alphaRealWrong.text.includes('alpha 真实 _search 文件'), true);
    const alphaMarked = await rawRequest(server, rootSearchPath('alpha', '多根星舟'));
    t.eq('BRW-10 marked multi-root endpoint wins over the real file', [
      alphaMarked.status,
      alphaMarked.text.includes('alpha 真实 _search 文件'),
      pathsOf(parseJson(alphaMarked)).includes('_search'),
    ], [200, false, false]);
    const encodedMarker = await rawRequest(server, `/${enc('alpha')}/_search?%5F%5Fmirador=search&q=${enc('alpha-note')}`);
    t.eq('BRW-10 encoded marker name selects the multi-root endpoint', [encodedMarker.status, pathsOf(parseJson(encodedMarker))], [200, ['alpha-note.md']]);

    // Pagination cursors are bound to the current root: a cursor minted under
    // alpha must not resume beta's walk, while replaying it on alpha works.
    const alphaPageOne = await rawRequest(server, rootSearchPath('alpha', '游标根'));
    const alphaPageOneJson = parseJson(alphaPageOne);
    t.eq('BRW-10 multi-root page one is scoped to its root and returns a cursor', [
      alphaPageOneJson.items.length,
      alphaPageOneJson.stop,
      alphaPageOneJson.partial,
      alphaPageOneJson.hasMore,
      typeof alphaPageOneJson.nextCursor,
      alphaPageOneJson.items[0].path,
      alphaPageOneJson.items[49].path,
    ], [50, 'results', false, true, 'string', 'cursor-00.txt', 'cursor-49.txt']);
    const alphaCursor = alphaPageOneJson.nextCursor;
    const alphaPageTwo = await rawRequest(server, `${rootSearchPath('alpha', '游标根')}&cursor=${enc(alphaCursor)}`);
    const alphaPageTwoJson = parseJson(alphaPageTwo);
    t.eq('BRW-10 multi-root cursor resumes in the same root without duplicates', [
      alphaPageTwo.status,
      alphaPageTwoJson.items.length,
      alphaPageTwoJson.items[0].path,
      alphaPageTwoJson.stop,
      alphaPageTwoJson.hasMore,
      alphaPageTwoJson.nextCursor,
      alphaPageTwoJson.scannedFiles,
    ], [200, 5, 'cursor-50.txt', 'complete', false, null, 5]);
    const crossRoot = await rawRequest(server, `${rootSearchPath('beta', '游标根')}&cursor=${enc(alphaCursor)}`);
    t.eq('BRW-10 cursor is rejected on a different root', [crossRoot.status, parseJson(crossRoot)], [400, { error: 'invalid_cursor' }]);
    const crossQuery = await rawRequest(server, `${rootSearchPath('alpha', '多根星舟')}&cursor=${enc(alphaCursor)}`);
    t.eq('BRW-10 multi-root cursor is rejected for another query', [crossQuery.status, parseJson(crossQuery)], [400, { error: 'invalid_cursor' }]);
  });

  // ---------- Pagination over real HTTP: 51 → 50 + 1, then 120 → 50/50/20 ----------
  const budgetRoot = join(ctx.fixtureTempDir, 'brw10-budget');
  await mkdir(budgetRoot, { recursive: true });
  for (let index = 0; index < 51; index += 1) {
    await writeFile(join(budgetRoot, `hit-${String(index).padStart(2, '0')}.txt`), `预算命中 ${index}\n`);
  }
  await withServer({ root: budgetRoot, noSettings: true }, async (server) => {
    const pageOne = await rawRequest(server, searchPath('预算命中'));
    const one = parseJson(pageOne);
    t.eq('BRW-10 51 matching files return a 50-file page with hasMore and a cursor', [
      pageOne.status,
      one.items.length,
      one.partial,
      one.stop,
      one.hasMore,
      typeof one.nextCursor,
      one.scannedFiles,
      one.items[0].path,
      one.items[49].path,
    ], [200, 50, false, 'results', true, 'string', 51, 'hit-00.txt', 'hit-49.txt']);
    t.excludes('BRW-10 the 51st file is not on the first page', pageOne.text, 'hit-50.txt');

    const cursor = one.nextCursor;
    const pageTwo = await rawRequest(server, `${searchPath('预算命中')}&cursor=${enc(cursor)}`);
    const two = parseJson(pageTwo);
    t.eq('BRW-10 the cursor returns the 51st file as a complete final page', [
      pageTwo.status,
      pathsOf(two),
      two.partial,
      two.stop,
      two.hasMore,
      two.nextCursor,
      two.scannedFiles,
    ], [200, ['hit-50.txt'], false, 'complete', false, null, 1]);

    // Invalid cursors: malformed, empty, tampered skip, or bound to another query.
    for (const [label, bad] of [
      ['empty', ''],
      ['malformed', 'not-a-cursor'],
      ['wrong checksum', 'v1.1.deadbeefdeadbeef'],
      ['legacy version', cursor.replace('v2.all.', 'v1.')],
      ['tampered skip', cursor.replace('v2.all.51.', 'v2.all.52.')],
      ['tampered scope', cursor.replace('v2.all.', 'v2.content.')],
    ]) {
      const res = await rawRequest(server, `${searchPath('预算命中')}&cursor=${enc(bad)}`);
      t.eq(`BRW-10 ${label} cursor is a JSON invalid_cursor`, [res.status, res.header('content-type'), parseJson(res)], [400, JSON_TYPE, { error: 'invalid_cursor' }]);
    }
    const wrongQuery = await rawRequest(server, `${searchPath('其他查询')}&cursor=${enc(cursor)}`);
    t.eq('BRW-10 cursor is bound to its query', [wrongQuery.status, parseJson(wrongQuery)], [400, { error: 'invalid_cursor' }]);
    // URL-level percent-decoding damage keeps the shared invalid_query error;
    // only cursor content is invalid_cursor.
    const brokenEscape = await rawRequest(server, `${searchPath('预算命中')}&cursor=%ZZ`);
    t.eq('BRW-10 malformed cursor percent-encoding stays invalid_query', [brokenEscape.status, parseJson(brokenEscape)], [400, { error: 'invalid_query' }]);

    // HEAD validates the cursor without scanning: JSON headers, empty body.
    const headOk = await rawRequest(server, `${searchPath('预算命中')}&cursor=${enc(cursor)}`, { method: 'HEAD' });
    t.eq('BRW-10 HEAD accepts a valid cursor with JSON headers and an empty body', [
      headOk.status,
      headOk.header('content-type'),
      headOk.header('cache-control'),
      headOk.header('x-content-type-options'),
      headOk.header('content-length'),
      headOk.body.length,
    ], [200, JSON_TYPE, 'no-store', 'nosniff', '0', 0]);
    const headBad = await rawRequest(server, `${searchPath('预算命中')}&cursor=${enc('v1.1.deadbeefdeadbeef')}`, { method: 'HEAD' });
    t.eq('BRW-10 HEAD rejects an invalid cursor with JSON headers and an empty body', [
      headBad.status,
      headBad.header('content-type'),
      headBad.header('cache-control'),
      headBad.header('x-content-type-options'),
      headBad.header('content-length'),
      headBad.body.length,
    ], [400, JSON_TYPE, 'no-store', 'nosniff', '0', 0]);

    // Exactly 50 matching files complete the walk without a cursor.
    await rm(join(budgetRoot, 'hit-50.txt'));
    const exact = await rawRequest(server, searchPath('预算命中'));
    const exactJson = parseJson(exact);
    t.eq('BRW-10 exactly 50 matching files complete without partial or cursor', [
      exactJson.items.length,
      exactJson.partial,
      exactJson.stop,
      exactJson.hasMore,
      exactJson.nextCursor,
      exactJson.scannedFiles,
    ], [50, false, 'complete', false, null, 50]);
  });

  // ---------- 120 matching files: three pages of 50/50/20, no gaps or duplicates ----------
  const pageRoot = join(ctx.fixtureTempDir, 'brw10-pages');
  await mkdir(pageRoot, { recursive: true });
  for (let index = 0; index < 120; index += 1) {
    await writeFile(join(pageRoot, `hit-${String(index).padStart(3, '0')}.txt`), `分页命中 ${index}\n`);
  }
  await withServer({ root: pageRoot, noSettings: true }, async (server) => {
    const seen = [];
    const pageSizes = [];
    let cursor = null;
    let pages = 0;
    let last = null;
    while (pages < 5) {
      const uri = cursor === null ? searchPath('分页命中') : `${searchPath('分页命中')}&cursor=${enc(cursor)}`;
      const res = await rawRequest(server, uri);
      const json = parseJson(res);
      pages += 1;
      last = json;
      pageSizes.push(json.items.length);
      seen.push(...pathsOf(json));
      const cursorOk = json.hasMore
        ? typeof json.nextCursor === 'string' && json.nextCursor.length > 0
        : json.nextCursor === null;
      t.eq(`BRW-10 pagination page ${pages} has consistent hasMore and nextCursor`, [res.status, json.partial, cursorOk], [200, false, true]);
      cursor = json.nextCursor;
      if (!json.hasMore) break;
    }
    t.eq('BRW-10 120 matches page as 50/50/20 and end with a complete last page', [pageSizes, pages, last.stop, last.partial, last.hasMore], [[50, 50, 20], 3, 'complete', false, false]);
    t.eq('BRW-10 pagination returns every matching file exactly once in walk order', seen, Array.from({ length: 120 }, (_, index) => `hit-${String(index).padStart(3, '0')}.txt`));
  });

  // ---------- Reserved root name `_search` is rejected by the real CLI ----------
  const configDir = join(ctx.fixtureTempDir, 'brw10-reserved-config');
  const cli = spawnSync(ctx.binary, [
    'run',
    'brw10-reserved',
    '--root',
    `_search:${root}`,
    '--host',
    '127.0.0.1',
    '--port',
    String(await freePort()),
  ], {
    env: { ...process.env, MIRADOR_CONFIG_DIR: configDir },
    encoding: 'utf8',
    timeout: 15000,
  });
  t.eq('BRW-10 reserved root name _search is rejected by the CLI', [
    cli.status !== 0,
    `${cli.stdout || ''}${cli.stderr || ''}`.includes('根名「_search」是保留名称，请换一个名称。'),
  ], [true, true]);
}
