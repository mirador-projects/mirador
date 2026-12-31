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
  const guideHref = `/docs/guide.md`;
  const unicodeHref = `/${enc('中文 目录')}/${enc('说明.md')}`;
  const pathMatchHref = `/${enc('星舟-笔记.txt')}`;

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
      scannedFiles: json.scannedFiles,
      tookMs: typeof json.tookMs,
    }, { items: true, partial: false, stop: 'complete', scannedFiles: 8, tookMs: 'number' });
    t.eq('BRW-10 path matches sort before content-only matches, each by lowercased path', pathsOf(json), [
      '星舟-笔记.txt',
      '.env',
      'docs/guide.md',
      'page.html',
      'plain/note.txt',
      'scripts/example.rs',
      '中文 目录/说明.md',
    ]);
    t.excludes('BRW-10 hidden directories are skipped', reply.text, '.hidden');
    t.excludes('BRW-10 node_modules is skipped', reply.text, 'node_modules');
    t.excludes('BRW-10 target is skipped', reply.text, 'target/build.txt');

    const pathMatch = itemOf(json, '星舟-笔记.txt');
    t.eq('BRW-10 path-only hit has lineCount 0 and no lines', [
      pathMatch.pathMatch,
      pathMatch.href,
      pathMatch.lineCount,
      pathMatch.lines.length,
    ], [true, pathMatchHref, 0, 0]);
    const hiddenFile = itemOf(json, '.env');
    t.eq('BRW-10 hidden file is searchable with a line link', [
      hiddenFile.pathMatch,
      hiddenFile.href,
      hiddenFile.lineCount,
      [hiddenFile.lines[0].line, hiddenFile.lines[0].text, hiddenFile.lines[0].href],
    ], [false, '/.env', 1, [1, 'SAMPLE_SEARCH=星舟', '/.env#L1']]);
    const guide = itemOf(json, 'docs/guide.md');
    t.eq('BRW-10 markdown content line opens the raw source page at the physical line', [
      guide.href,
      guide.lineCount,
      [guide.lines[0].line, guide.lines[0].text, guide.lines[0].href],
    ], [guideHref, 1, [5, '关键词：星舟。', '/docs/guide.md?raw=1#L5']]);
    const html = itemOf(json, 'page.html');
    t.eq('BRW-10 HTML content line uses ?raw=1#L and keeps raw text unescaped', [
      html.href,
      html.lineCount,
      html.lines.map((line) => [line.line, line.text, line.href]),
    ], ['/page.html', 1, [[2, '<html><head><title>星舟</title></head><body><p>星舟 HTML 示例</p></body></html>', '/page.html?raw=1#L2']]]);
    const note = itemOf(json, 'plain/note.txt');
    t.eq('BRW-10 multiple content lines are ordered by line number', [
      note.lineCount,
      note.lines.map((line) => [line.line, line.text, line.href]),
    ], [2, [
      [1, '第一行星舟', '/plain/note.txt#L1'],
      [3, '第三行星舟再次出现', '/plain/note.txt#L3'],
    ]]);
    const source = itemOf(json, 'scripts/example.rs');
    t.eq('BRW-10 source line uses #L href', [source.lineCount, source.lines[0].line, source.lines[0].href], [1, 2, '/scripts/example.rs#L2']);
    const unicode = itemOf(json, '中文 目录/说明.md');
    t.eq('BRW-10 unicode path and line hrefs are percent-encoded', [
      unicode.href,
      unicode.lines[0].href,
    ], [`${unicodeHref}`, `${unicodeHref}?raw=1#L3`]);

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
      '星舟-笔记.txt', '.env', 'docs/guide.md', 'page.html', 'plain/note.txt', 'scripts/example.rs', '中文 目录/说明.md',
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
  });
  await writeTree(betaRoot, { 'beta-note.md': '# Beta\n\n多根星舟 beta\n' });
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
    ], ['/alpha/alpha-note.md', '/alpha/alpha-note.md?raw=1#L3']);
    const beta = await rawRequest(server, rootSearchPath('beta', '多根星舟'));
    t.eq('BRW-10 second root searches its own files', pathsOf(parseJson(beta)), ['beta-note.md']);
    const unicodePrefix = `/${enc('文档 空间')}/`;
    const unicode = await rawRequest(server, rootSearchPath('文档 空间', '多根星舟'));
    const unicodeJson = parseJson(unicode);
    t.eq('BRW-10 unicode root prefix is encoded in hrefs', [
      pathsOf(unicodeJson),
      itemOf(unicodeJson, 'multi-note.md').href,
      itemOf(unicodeJson, 'multi-note.md').lines[0].href,
    ], [['multi-note.md'], `${unicodePrefix}multi-note.md`, `${unicodePrefix}multi-note.md?raw=1#L3`]);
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
  });

  // ---------- Result budget over real HTTP: 51st hit stops at 50 ----------
  const budgetRoot = join(ctx.fixtureTempDir, 'brw10-budget');
  await mkdir(budgetRoot, { recursive: true });
  for (let index = 0; index < 51; index += 1) {
    await writeFile(join(budgetRoot, `hit-${String(index).padStart(2, '0')}.txt`), `预算命中 ${index}\n`);
  }
  await withServer({ root: budgetRoot, noSettings: true }, async (server) => {
    const limited = await rawRequest(server, searchPath('预算命中'));
    const json = parseJson(limited);
    t.eq('BRW-10 51 matching files stop at 50 with partial and results', [
      limited.status,
      json.items.length,
      json.partial,
      json.stop,
      json.scannedFiles,
      json.items[0].path,
      json.items[49].path,
    ], [200, 50, true, 'results', 51, 'hit-00.txt', 'hit-49.txt']);
    t.excludes('BRW-10 the 51st file is not returned', limited.text, 'hit-50.txt');
    await rm(join(budgetRoot, 'hit-50.txt'));
    const exact = await rawRequest(server, searchPath('预算命中'));
    const exactJson = parseJson(exact);
    t.eq('BRW-10 exactly 50 matching files complete without partial', [
      exactJson.items.length,
      exactJson.partial,
      exactJson.stop,
      exactJson.scannedFiles,
    ], [50, false, 'complete', 50]);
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
