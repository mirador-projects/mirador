// BRW-10: root-scoped global search endpoint — single NDJSON stream over real
// HTTP (real binary, no browser). Covers headers, line-level content hits,
// name rows, full-line text/hrefs, removed limits (query/file/line/snippet),
// chunked decoding (GBK/UTF-16/CRLF/large files), --max-preview locate:false,
// errors, HEAD, methods, real _search files, log redaction, multi-root,
// >5,000 files without auto-stop, progress, scope=all rejection, ignored
// cursor and client disconnect.
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { freePort, sleep, withServer } from '../../support/harness.mjs';
import { rawRequest, writeZipFile } from './_helpers.mjs';
import {
  NDJSON_TYPE,
  JSON_TYPE,
  abortSearchAfterFirstChunk,
  expectedLineHref,
  firstMatchRange,
  itemOf,
  lineHitAt,
  lineHitsOf,
  parseNdjsonReply,
  pathsOf,
  rootSearchPath,
  searchPath,
  uniquePathsOf,
} from './_search-ndjson.mjs';

const enc = (value) => encodeURIComponent(value);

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

const jsonError = (reply) => {
  try {
    return JSON.parse(reply.text);
  } catch {
    return null;
  }
};

/** GBK bytes for 中文测试 (used to build a real GBK text file without external tools). */
const GBK_ZHONGWEN_CESHI = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4]);

function utf16be(text) {
  const le = Buffer.from(text, 'utf16le');
  const be = Buffer.alloc(le.length);
  for (let index = 0; index < le.length; index += 2) {
    be[index] = le[index + 1];
    be[index + 1] = le[index];
  }
  return Buffer.concat([Buffer.from([0xfe, 0xff]), be]);
}

function utf32le(text) {
  const parts = [Buffer.from([0xff, 0xfe, 0x00, 0x00])];
  for (const ch of text) {
    const unit = Buffer.alloc(4);
    unit.writeUInt32LE(ch.codePointAt(0), 0);
    parts.push(unit);
  }
  return Buffer.concat(parts);
}

// Content-scope hits for query 星舟 in the BRW-10 fixture: one hit per matched
// physical line in walk order, complete displayed text and first-match range.
const CONTENT_HITS = [
  [' .env', 1, 'SAMPLE_SEARCH=星舟', '/.env#L1C15-16'],
  ['.hidden/secret.md', 3, '星舟在隐藏目录里也能命中。', '/.hidden/secret.md?raw=1#L3C1-2'],
  ['docs/guide.md', 5, '关键词：星舟。', '/docs/guide.md?raw=1#L5C5-6'],
  ['node_modules/pkg/index.js', 1, '// 星舟在生成目录里也能命中', '/node_modules/pkg/index.js#L1C4-5'],
  ['page.html', 2, '<html><head><title>星舟</title></head><body><p>星舟 HTML 示例</p></body></html>', '/page.html?raw=1#L2C20-21'],
  ['plain/note.txt', 1, '第一行星舟', '/plain/note.txt#L1C4-5'],
  ['plain/note.txt', 3, '第三行星舟再次出现', '/plain/note.txt#L3C4-5'],
  ['scripts/example.rs', 2, '    println!("星舟");', '/scripts/example.rs#L2C15-16'],
  ['target/build.txt', 1, '星舟在生成目录里也能命中', '/target/build.txt#L1C1-2'],
  ['中文 目录/说明.md', 3, '星舟 中文路径', '/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/%E8%AF%B4%E6%98%8E.md?raw=1#L3C1-2'],
].map(([path, line, text, href]) => ({ path: path.trim(), line, text, href }));

export async function runBrw10Http(t, ctx) {
  const root = ctx.fixtureRoot;
  const unicodeDirHref = `/${enc('中文 目录')}/`;

  // ---------- Single-root endpoint: headers and the NDJSON stream shape ----------
  await withServer({ root, noSettings: true, extraArgs: ['--verbose'] }, async (server) => {
    // Default scope is name: files and directories ranked by name/path, no content.
    const nameReply = await rawRequest(server, searchPath('星舟'));
    t.eq('BRW-10 search streams NDJSON with no-store, nosniff, chunked and no content-length', [
      nameReply.status,
      nameReply.header('content-type'),
      nameReply.header('cache-control'),
      nameReply.header('x-content-type-options'),
      nameReply.header('content-length'),
      nameReply.header('transfer-encoding'),
    ], [200, NDJSON_TYPE, 'no-store', 'nosniff', '', 'chunked']);
    const name = parseNdjsonReply(nameReply, { scope: 'name', label: 'BRW-10 name 星舟' });
    t.eq('BRW-10 default name scope returns only the path-matching file, with no pagination fields', [pathsOf(name), name.kinds, name.hits.every((hit) => hit.item.kind === 'file' && hit.item.pathMatch === true && hit.item.lineCount === 0 && hit.item.lines.length === 0)], [['星舟-笔记.txt'], ['file'], true]);
    t.eq('BRW-10 name scope ends with one complete done event and scannedFiles=11', [name.events.map((event) => event.type), name.progress, name.done.stop, name.done.scannedFiles, typeof name.done.tookMs], [['hit', 'done'], [], 'complete', 11, 'number']);
    for (const legacy of ['hasMore', 'nextCursor', 'partial', '"items"', 'invalid_cursor', 'cursor']) {
      t.excludes(`BRW-10 NDJSON name stream never carries legacy pagination field ${legacy}`, nameReply.text, legacy);
    }
    const nameHit = itemOf(name, '星舟-笔记.txt');
    t.eq('BRW-10 name-scope hit keeps the file-row fields (kind, path, href, pathMatch, lineCount 0, lines [])', [
      Object.keys(nameHit).sort(), nameHit.kind, nameHit.pathMatch, nameHit.href, nameHit.lineCount, nameHit.lines.length,
    ], [['href', 'kind', 'lineCount', 'lines', 'path', 'pathMatch'], 'file', true, '/', 0, 0]);

    // Content scope: one hit per matched physical line in walk order, full text.
    const contentReply = await rawRequest(server, searchPath('星舟', 'content'));
    t.eq('BRW-10 content scope streams NDJSON with the same headers', [
      contentReply.status,
      contentReply.header('content-type'),
      contentReply.header('cache-control'),
      contentReply.header('x-content-type-options'),
      contentReply.header('content-length'),
    ], [200, NDJSON_TYPE, 'no-store', 'nosniff', '']);
    const content = parseNdjsonReply(contentReply, { scope: 'content', label: 'BRW-10 content 星舟' });
    t.eq('BRW-10 content scope streams 10 matched lines in walk order (occurrences within a line are one hit)', [
      content.hits.length,
      content.items.map((item) => [item.path, item.line]),
      content.done.stop,
      content.done.scannedFiles,
      content.progress,
    ], [10, CONTENT_HITS.map((hit) => [hit.path, hit.line]), 'complete', 11, []]);
    t.eq('BRW-10 content line hits carry kind=line, complete text, href and locate=true with exactly six fields', [
      content.items.map((item) => [item.kind, item.text, item.href, item.locate]),
      content.items.every((item) => JSON.stringify(Object.keys(item).sort()) === JSON.stringify(['href', 'kind', 'line', 'locate', 'path', 'text'])),
    ], [CONTENT_HITS.map((hit) => ['line', hit.text, hit.href, true]), true]);
    t.eq('BRW-10 the HTML line matches once even though 星舟 appears twice on it, using the first match span', [
      lineHitsOf(content, 'page.html').map((hit) => [hit.line, hit.href]),
      content.items.some((item) => item.kind === 'file' || item.kind === 'dir'),
    ], [[[2, '/page.html?raw=1#L2C20-21']], false]);
    for (const legacy of ['"lineCount"', '"lines"', '"pathMatch"', 'hasMore', 'nextCursor', 'partial', '"items"', '仅显示前']) {
      t.excludes(`BRW-10 content stream carries no legacy file-group/pagination field ${legacy}`, contentReply.text, legacy);
    }
    // Hidden and generated directories are searched like the directory listing.
    t.eq('BRW-10 hidden and generated directories are searched at every depth like the directory listing', [
      lineHitAt(content, '.hidden/secret.md', 3)?.text,
      lineHitAt(content, 'node_modules/pkg/index.js', 1)?.text,
      lineHitAt(content, 'target/build.txt', 1)?.text,
    ], ['星舟在隐藏目录里也能命中。', '// 星舟在生成目录里也能命中', '星舟在生成目录里也能命中']);
    t.eq('BRW-10 file headers are gone in content scope: hidden file, raw markdown and raw HTML lines use their parent/source hrefs', [
      lineHitAt(content, '.env', 1)?.href,
      lineHitAt(content, 'docs/guide.md', 5)?.href,
      lineHitAt(content, 'page.html', 2)?.href,
      lineHitAt(content, 'plain/note.txt', 1)?.href,
      lineHitAt(content, 'plain/note.txt', 3)?.href,
      lineHitAt(content, 'scripts/example.rs', 2)?.href,
      lineHitAt(content, '中文 目录/说明.md', 3)?.href,
    ], ['/.env#L1C15-16', '/docs/guide.md?raw=1#L5C5-6', '/page.html?raw=1#L2C20-21', '/plain/note.txt#L1C4-5', '/plain/note.txt#L3C4-5', '/scripts/example.rs#L2C15-16', `${unicodeDirHref}${enc('说明.md')}?raw=1#L3C1-2`]);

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
    t.eq('BRW-10 marked endpoint wins over the real _search file', uniquePathsOf(content).includes('_search') || pathsOf(name).includes('_search'), false);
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

    // Query/scope validation and JSON error envelopes.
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
        jsonError(res),
      ], [400, JSON_TYPE, 'no-store', 'nosniff', true, { error: 'empty_query' }]);
    }
    for (const raw of ['%ZZ', '%E4', '%']) {
      const res = await rawRequest(server, `/_search?__mirador=search&q=${raw}`);
      t.eq(`BRW-10 malformed q=${raw} is a JSON invalid_query`, [res.status, jsonError(res)], [400, { error: 'invalid_query' }]);
    }
    for (const scope of ['all', 'bad', '']) {
      const res = await rawRequest(server, searchPath('星舟', scope));
      t.eq(`BRW-10 scope=${JSON.stringify(scope)} is a JSON 400 invalid_scope`, [
        res.status,
        res.header('content-type'),
        res.header('cache-control'),
        res.header('x-content-type-options'),
        jsonError(res),
      ], [400, JSON_TYPE, 'no-store', 'nosniff', { error: 'invalid_scope' }]);
    }
    // Removed 100-char query limit: long queries are accepted and complete.
    for (const length of [101, 300]) {
      const longQuery = '长'.repeat(length);
      const reply = await rawRequest(server, searchPath(longQuery));
      const parsed = parseNdjsonReply(reply, { scope: 'name', label: `BRW-10 ${length}-char query` });
      t.eq(`BRW-10 a ${length}-character query is accepted (no query_too_long) and completes with zero hits`, [
        reply.status, parsed.hits.length, parsed.done.stop, parsed.done.scannedFiles,
      ], [200, 0, 'complete', 11]);
    }

    // A legacy cursor parameter is ignored: the stream is always the full scan.
    for (const [label, scope] of [['name', 'name'], ['content', 'content']]) {
      const reply = await rawRequest(server, `${searchPath('星舟', scope)}&cursor=${enc('v2.all.50.deadbeefdeadbeef')}`);
      const parsed = parseNdjsonReply(reply, { scope, label: `BRW-10 ignored cursor ${label}` });
      t.eq(`BRW-10 a legacy cursor is ignored on the ${label} scope`, [
        reply.status, reply.header('content-type'), scope === 'name' ? pathsOf(parsed) : parsed.items.map((item) => [item.path, item.line]), parsed.done.scannedFiles,
      ], [200, NDJSON_TYPE, scope === 'name' ? ['星舟-笔记.txt'] : CONTENT_HITS.map((hit) => [hit.path, hit.line]), 11]);
    }
    const emptyCursor = await rawRequest(server, `${searchPath('星舟')}&cursor=`);
    t.eq('BRW-10 an empty cursor is ignored too', [emptyCursor.status, pathsOf(parseNdjsonReply(emptyCursor, { scope: 'name' }))], [200, ['星舟-笔记.txt']]);

    const trimmed = await rawRequest(server, searchPath('  星舟  '));
    t.eq('BRW-10 query is trimmed before matching (name scope)', pathsOf(parseNdjsonReply(trimmed, { scope: 'name' })), ['星舟-笔记.txt']);
    const trimmedContent = await rawRequest(server, searchPath('  星舟  ', 'content'));
    t.eq('BRW-10 query is trimmed before matching (content scope)', parseNdjsonReply(trimmedContent, { scope: 'content' }).items.map((item) => [item.path, item.line]), CONTENT_HITS.map((hit) => [hit.path, hit.line]));

    // HEAD validates query/scope and returns stream headers, Content-Length 0
    // and an empty body without starting a scan.
    const head = await rawRequest(server, searchPath('星舟'), { method: 'HEAD' });
    t.eq('BRW-10 HEAD success returns NDJSON headers, Content-Length 0 and empty body', [
      head.status,
      head.header('content-type'),
      head.header('cache-control'),
      head.header('x-content-type-options'),
      head.header('content-length'),
      head.body.length,
    ], [200, NDJSON_TYPE, 'no-store', 'nosniff', '0', 0]);
    const headContent = await rawRequest(server, searchPath('星舟', 'content'), { method: 'HEAD' });
    t.eq('BRW-10 HEAD content scope returns the same stream headers and an empty body', [
      headContent.status,
      headContent.header('content-type'),
      headContent.header('content-length'),
      headContent.body.length,
    ], [200, NDJSON_TYPE, '0', 0]);
    const headCursor = await rawRequest(server, `${searchPath('星舟')}&cursor=ignored`, { method: 'HEAD' });
    t.eq('BRW-10 HEAD ignores a legacy cursor and still returns stream headers', [headCursor.status, headCursor.header('content-type'), headCursor.header('content-length'), headCursor.body.length], [200, NDJSON_TYPE, '0', 0]);
    for (const path of ['/_search?__mirador=search', '/_search?__mirador=search&q=%ZZ', searchPath('星舟', 'all')]) {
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
    t.eq('BRW-10 secret-log query still answers with a complete NDJSON stream', [secretQ.status, secretQ.header('content-type'), parseNdjsonReply(secretQ, { scope: 'name' }).done.scannedFiles], [200, NDJSON_TYPE, 11]);
    const encodedQ = await rawRequest(server, '/_search?__mirador=search&%71=encoded_q_secret');
    t.eq('BRW-10 %71 parameter name reaches q', [encodedQ.status, parseNdjsonReply(encodedQ, { scope: 'name' }).hits.length], [200, 0]);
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
  await writeTree(betaRoot, {
    'beta-note.md': '# Beta\n\n多根星舟 beta\n',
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
    const alphaContent = parseNdjsonReply(await rawRequest(server, rootSearchPath('alpha', '多根星舟', 'content')), { scope: 'content' });
    t.eq('BRW-10 multi-root content search is scoped to the current root and streams the matched line', [pathsOf(alphaContent), alphaContent.items[0].line, alphaContent.items[0].text, alphaContent.items[0].locate, alphaContent.done.scannedFiles], [['alpha-note.md'], 3, '多根星舟 alpha', true, 2]);
    t.eq('BRW-10 multi-root hrefs carry the root prefix', [
      alphaContent.items[0].href,
      expectedLineHref('/alpha/alpha-note.md', 3, '多根星舟 alpha', '多根星舟', { raw: true }),
    ], ['/alpha/alpha-note.md?raw=1#L3C1-4', '/alpha/alpha-note.md?raw=1#L3C1-4']);
    const alphaName = parseNdjsonReply(await rawRequest(server, rootSearchPath('alpha', 'alpha-note')), { scope: 'name' });
    t.eq('BRW-10 multi-root name search is path-only and prefixed', [pathsOf(alphaName), alphaName.kinds, itemOf(alphaName, 'alpha-note.md').href, itemOf(alphaName, 'alpha-note.md').lineCount], [['alpha-note.md'], ['file'], '/alpha/', 0]);
    const beta = parseNdjsonReply(await rawRequest(server, rootSearchPath('beta', '多根星舟', 'content')), { scope: 'content' });
    t.eq('BRW-10 second root searches its own files', [pathsOf(beta), beta.items[0].href, beta.items[0].line, beta.items[0].text], [['beta-note.md'], '/beta/beta-note.md?raw=1#L3C1-4', 3, '多根星舟 beta']);
    const unicodePrefix = `/${enc('文档 空间')}/`;
    const unicode = parseNdjsonReply(await rawRequest(server, rootSearchPath('文档 空间', '多根星舟', 'content')), { scope: 'content' });
    t.eq('BRW-10 unicode root prefix is encoded in line hrefs', [
      pathsOf(unicode),
      unicode.items[0].href,
      unicode.items[0].text,
      unicode.items[0].line,
    ], [['multi-note.md'], `${unicodePrefix}multi-note.md?raw=1#L3C1-4`, '多根星舟 中文根', 3]);
    for (const path of [
      searchPath('多根星舟', 'content'),
      '/unknown/_search?__mirador=search&q=needle',
    ]) {
      const res = await rawRequest(server, path);
      t.eq(`BRW-10 multi-root origin ${path} is not a search endpoint`, [res.status, res.text.includes('"items"'), res.text.includes('"type":"hit"')], [404, false, false]);
    }
    const originPost = await rawRequest(server, searchPath('多根星舟'), { method: 'POST' });
    t.eq('BRW-10 multi-root origin POST is a framework 405 like origin _nav', [originPost.status, originPost.header('allow'), originPost.body.length], [405, 'GET,HEAD', 0]);

    const alphaReal = await rawRequest(server, '/alpha/_search');
    t.eq('BRW-10 multi-root real _search file wins without the marker', [alphaReal.status, alphaReal.text.includes('alpha 真实 _search 文件')], [200, true]);
    const alphaRealWrong = await rawRequest(server, '/alpha/_search?__mirador=wrong');
    t.eq('BRW-10 multi-root real _search file wins with a wrong marker', alphaRealWrong.text.includes('alpha 真实 _search 文件'), true);
    const alphaMarked = await rawRequest(server, rootSearchPath('alpha', 'alpha-note', 'content'));
    const alphaMarkedParsed = parseNdjsonReply(alphaMarked, { scope: 'content' });
    t.eq('BRW-10 marked multi-root endpoint wins over the real file', [
      alphaMarked.status,
      alphaMarkedParsed.paths.includes('_search'),
      alphaMarked.text.includes('alpha 真实 _search 文件'),
      alphaMarked.header('content-type'),
    ], [200, false, false, NDJSON_TYPE]);
    const encodedMarker = await rawRequest(server, `/${enc('alpha')}/_search?%5F%5Fmirador=search&q=${enc('alpha-note')}`);
    t.eq('BRW-10 encoded marker name selects the multi-root endpoint', [encodedMarker.status, pathsOf(parseNdjsonReply(encodedMarker, { scope: 'name' }))], [200, ['alpha-note.txt'].length ? ['alpha-note.md'] : []]);
  });

  // ---------- Removed limits: >2MiB text, >200 lines, long lines, >100-char query, encodings ----------
  const limitsRoot = join(ctx.fixtureTempDir, 'brw10-limits');
  await mkdir(limitsRoot, { recursive: true });
  const longQuery = '长'.repeat(120);
  const longLineText = `${'A'.repeat(70000)} needle-long`;
  const longQueryLine = `前缀 ${longQuery} 后缀 needle`;
  const indentLine = '\tneedle indented  ';
  const fillerLine = `${'padding '.repeat(6)}xxxxxxxxxx`;
  const fillerCount = Math.ceil((2 * 1024 * 1024 + 1000) / (fillerLine.length + 1));
  const bigText = ['needle early', ...Array.from({ length: fillerCount }, () => fillerLine), 'needle late'].join('\n') + '\n';
  const bigLateLine = fillerCount + 2;
  const multiText = Array.from({ length: 250 }, (_, index) => `line ${index + 1} needle`).join('\n') + '\n';
  const gbkFirstLine = Buffer.concat(Array.from({ length: 400 }, () => GBK_ZHONGWEN_CESHI));
  const gbkBytes = Buffer.concat([gbkFirstLine, Buffer.from('\nneedle '), GBK_ZHONGWEN_CESHI, Buffer.from('\n')]);
  const utf16leText = '第一行\nneedle 第二行\n';
  await writeFile(join(limitsRoot, 'multi-hits.txt'), multiText);
  await writeFile(join(limitsRoot, 'long-line.txt'), `${longLineText}\n`);
  await writeFile(join(limitsRoot, 'indented-crlf.txt'), `  first line\r\n${indentLine}\r\nlast\r\n`);
  await writeFile(join(limitsRoot, 'big-text.txt'), bigText);
  await writeFile(join(limitsRoot, 'gbk.txt'), gbkBytes);
  await writeFile(join(limitsRoot, 'utf16le.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(utf16leText, 'utf16le')]));
  await writeFile(join(limitsRoot, 'utf16be.txt'), utf16be(utf16leText));
  await writeFile(join(limitsRoot, 'utf32.txt'), utf32le('needle utf32\n'));
  await writeFile(join(limitsRoot, 'long-query.txt'), `${longQueryLine}\n`);
  await writeFile(join(limitsRoot, 'blob.bin'), Buffer.concat([Buffer.from([0, 1, 2, 3]), Buffer.from('needle inside binary')]));
  await writeFile(join(limitsRoot, 'image.png'), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('needle inside png')]));
  await writeZipFile(join(limitsRoot, 'bundle.zip'), [{ name: 'nested/secret.txt', data: 'needle inside archive\n' }]);
  t.eq('BRW-10 generated limits fixture exceeds 2 MiB and 250 matching lines', [Buffer.byteLength(bigText) > 2 * 1024 * 1024, multiText.split('\n').length - 1, bigText.split('\n')[0], bigText.split('\n')[bigLateLine - 1]], [true, 250, 'needle early', 'needle late']);
  const LIMIT_FILE_COUNT = 12;
  await withServer({ root: limitsRoot, noSettings: true }, async (server) => {
    const fullReply = await rawRequest(server, searchPath('needle', 'content'));
    const full = parseNdjsonReply(fullReply, { scope: 'content', label: 'BRW-10 limits content' });
    const multiHits = lineHitsOf(full, 'multi-hits.txt');
    t.eq('BRW-10 a file with 250 matching lines streams all 250 line hits in ascending order (no 200-line cap)', [
      multiHits.length,
      multiHits[0].line,
      multiHits[199].line,
      multiHits[200].line,
      multiHits[249].line,
      multiHits[249].text,
      multiHits[249].href,
    ], [250, 1, 200, 201, 250, 'line 250 needle', expectedLineHref('/multi-hits.txt', 250, 'line 250 needle', 'needle')]);
    const longLineHit = lineHitAt(full, 'long-line.txt', 1);
    t.eq('BRW-10 a >70k-character line is returned complete as text with a full-line match span (no 240-char snippet limit)', [
      longLineHit.text === longLineText,
      longLineHit.text.length,
      longLineHit.href,
    ], [true, longLineText.length, expectedLineHref('/long-line.txt', 1, longLineText, 'needle')]);
    const crlfHit = lineHitAt(full, 'indented-crlf.txt', 2);
    t.eq('BRW-10 CRLF lines drop only the trailing CR and keep leading tab + trailing spaces in the full text', [
      crlfHit.text,
      crlfHit.text === indentLine,
      crlfHit.href,
    ], [indentLine, true, '/indented-crlf.txt#L2C2-7']);
    const early = lineHitAt(full, 'big-text.txt', 1);
    const late = lineHitAt(full, 'big-text.txt', bigLateLine);
    t.eq('BRW-10 a >2 MiB text file is read in chunks and streams hits both early and after the 2 MiB boundary', [
      early?.text,
      early?.href,
      late?.text,
      late?.line,
      late?.href,
      late?.locate,
    ], ['needle early', '/big-text.txt#L1C1-6', 'needle late', bigLateLine, `/big-text.txt#L${bigLateLine}C1-6`, true]);
    const gbkHit = lineHitAt(full, 'gbk.txt', 2);
    t.eq('BRW-10 a GBK text file is detected once and decoded line by line', [
      gbkHit?.text,
      gbkHit?.line,
      gbkHit?.href,
    ], ['needle 中文测试', 2, '/gbk.txt#L2C1-6']);
    for (const [path, label] of [['utf16le.txt', 'UTF-16LE BOM'], ['utf16be.txt', 'UTF-16BE BOM']]) {
      const hit = lineHitAt(full, path, 2);
      t.eq(`BRW-10 a ${label} file is decoded line by line`, [hit?.text, hit?.line, hit?.href], ['needle 第二行', 2, `/${path}#L2C1-6`]);
    }
    t.eq('BRW-10 binary, media, archive containers and UTF-32 BOM files never contribute content hits', [
      full.paths.includes('blob.bin'),
      full.paths.includes('image.png'),
      full.paths.includes('bundle.zip'),
      full.paths.includes('utf32.txt'),
      full.hits.length,
      full.done.scannedFiles,
    ], [false, false, false, false, 258, LIMIT_FILE_COUNT]);
    t.eq('BRW-10 content lines are in walk order and ascending within each file', full.paths.slice(0, 6), ['big-text.txt', 'big-text.txt', 'gbk.txt', 'indented-crlf.txt', 'long-line.txt', 'long-query.txt']);

    // >100-char query matches content (no query length limit).
    const longQueryReply = await rawRequest(server, searchPath(longQuery, 'content'));
    const longQueryParsed = parseNdjsonReply(longQueryReply, { scope: 'content', label: 'BRW-10 120-char content query' });
    t.eq('BRW-10 a 120-character query is accepted and matches the full line in content scope', [
      longQueryReply.status,
      pathsOf(longQueryParsed),
      longQueryParsed.items[0].text,
      longQueryParsed.items[0].href,
      longQueryParsed.items[0].locate,
    ], [200, ['long-query.txt'], longQueryLine, expectedLineHref('/long-query.txt', 1, longQueryLine, longQuery), true]);
    const longName = parseNdjsonReply(await rawRequest(server, searchPath('查'.repeat(250))), { scope: 'name' });
    t.eq('BRW-10 a 250-character query is accepted in name scope with zero hits', [longName.hits.length, longName.done.stop, longName.done.scannedFiles], [0, 'complete', LIMIT_FILE_COUNT]);

    // Path-only rules still hold for binary/media/archive/UTF-32 names.
    for (const [query, path] of [['blob', 'blob.bin'], ['image', 'image.png'], ['bundle', 'bundle.zip'], ['utf32', 'utf32.txt']]) {
      const parsed = parseNdjsonReply(await rawRequest(server, searchPath(query)), { scope: 'name' });
      t.eq(`BRW-10 ${path} is a path-only file hit in name scope`, [pathsOf(parsed), parsed.kinds, parsed.items[0].lineCount, parsed.items[0].lines.length], [[path], ['file'], 0, 0]);
    }
  });

  // ---------- --max-preview: oversized files stay searchable but locate:false ----------
  const previewRoot = join(ctx.fixtureTempDir, 'brw10-preview');
  await mkdir(join(previewRoot, 'big'), { recursive: true });
  await writeFile(join(previewRoot, 'small.txt'), 'needle small\n');
  await writeFile(join(previewRoot, 'exact.txt'), 'needle exact 123456\n');
  await writeFile(join(previewRoot, 'large.txt'), 'needle large padded line\n');
  await writeFile(join(previewRoot, 'large.md'), '# H\n\nneedle markdown line\n');
  await writeFile(join(previewRoot, 'large.html'), '<p>needle html line</p>\n');
  await writeFile(join(previewRoot, 'big/deep.txt'), 'needle deep nested line\n');
  const exactSize = Buffer.byteLength('needle exact 123456\n');
  t.eq('BRW-10 --max-preview fixture has an exact-size file and larger files', [exactSize, Buffer.byteLength('needle small\n') <= exactSize, Buffer.byteLength('needle large padded line\n') > exactSize, Buffer.byteLength('needle deep nested line\n') > exactSize], [20, true, true, true]);
  await withServer({ root: previewRoot, noSettings: true, extraArgs: ['--max-preview', String(exactSize)] }, async (server) => {
    const reply = await rawRequest(server, searchPath('needle', 'content'));
    const parsed = parseNdjsonReply(reply, { scope: 'content', label: 'BRW-10 max-preview 20' });
    t.eq('BRW-10 files over --max-preview still stream line hits (not skipped) in walk order', parsed.items.map((item) => [item.path, item.line, item.locate]), [
      ['big/deep.txt', 1, false], ['exact.txt', 1, true], ['large.html', 1, false], ['large.md', 3, false], ['large.txt', 1, false], ['small.txt', 1, true],
    ]);
    t.eq('BRW-10 over --max-preview line hrefs are the ordinary file page URL with locate:false (no ?raw=1, no #L)', [
      lineHitAt(parsed, 'big/deep.txt', 1).href,
      lineHitAt(parsed, 'large.html', 1).href,
      lineHitAt(parsed, 'large.md', 3).href,
      lineHitAt(parsed, 'large.txt', 1).href,
      lineHitAt(parsed, 'large.txt', 1).locate,
    ], ['/big/deep.txt', '/large.html', '/large.md', '/large.txt', false]);
    t.eq('BRW-10 files at or under --max-preview keep exact #L spans and locate:true', [
      lineHitAt(parsed, 'exact.txt', 1).href,
      lineHitAt(parsed, 'exact.txt', 1).locate,
      lineHitAt(parsed, 'small.txt', 1).href,
      lineHitAt(parsed, 'small.txt', 1).locate,
    ], ['/exact.txt#L1C1-6', true, '/small.txt#L1C1-6', true]);
    t.eq('BRW-10 over-limit lines keep full text and the right-side line number', [
      lineHitAt(parsed, 'large.md', 3).text,
      lineHitAt(parsed, 'large.md', 3).line,
      lineHitAt(parsed, 'big/deep.txt', 1).text,
    ], ['needle markdown line', 3, 'needle deep nested line']);
    const name = parseNdjsonReply(await rawRequest(server, searchPath('large', 'name')), { scope: 'name' });
    t.eq('BRW-10 name scope rows are unaffected by --max-preview (lineCount 0, lines [])', [pathsOf(name), name.items.every((item) => item.lineCount === 0 && item.lines.length === 0)], [['large.html', 'large.md', 'large.txt'], true]);
  });
  await withServer({ root: previewRoot, noSettings: true, extraArgs: ['--max-preview', '0'] }, async (server) => {
    const parsed = parseNdjsonReply(await rawRequest(server, searchPath('needle', 'content')), { scope: 'content', label: 'BRW-10 max-preview 0' });
    t.eq('BRW-10 --max-preview=0 means unlimited: every line locates with its exact href', parsed.items.map((item) => [item.path, item.line, item.locate, item.href]), [
      ['big/deep.txt', 1, true, '/big/deep.txt#L1C1-6'],
      ['exact.txt', 1, true, '/exact.txt#L1C1-6'],
      ['large.html', 1, true, expectedLineHref('/large.html', 1, '<p>needle html line</p>', 'needle', { raw: true })],
      ['large.md', 3, true, '/large.md?raw=1#L3C1-6'],
      ['large.txt', 1, true, '/large.txt#L1C1-6'],
      ['small.txt', 1, true, '/small.txt#L1C1-6'],
    ]);
  });

  // ---------- >5,000 files: no automatic stop, progress heartbeats, client abort ----------
  const bigRoot = join(ctx.fixtureTempDir, 'brw10-big');
  await mkdir(bigRoot, { recursive: true });
  const BIG_COUNT = 5100;
  const bigNames = Array.from({ length: BIG_COUNT }, (_, index) => `bulk-${String(index).padStart(4, '0')}.txt`);
  const writes = bigNames.map((name, index) => writeFile(join(bigRoot, name), `bulk needle ${index}\n`));
  await Promise.all(writes);
  const expectedProgress = Array.from({ length: 10 }, (_, index) => (index + 1) * 500);
  await withServer({ root: bigRoot, noSettings: true }, async (server) => {
    const nameReply = await rawRequest(server, searchPath('bulk'));
    const bigName = parseNdjsonReply(nameReply, { scope: 'name', label: 'BRW-10 5100 name' });
    t.eq('BRW-10 name scope scans all 5,100 matching files without an automatic stop', [
      bigName.hits.length,
      bigName.paths[0],
      bigName.paths[bigName.paths.length - 1],
      bigName.done.stop,
      bigName.done.scannedFiles,
      bigName.events.length,
    ], [5100, 'bulk-0000.txt', 'bulk-5099.txt', 'complete', 5100, 5111]);
    t.eq('BRW-10 name scope emits progress every 500 ordinary files before the ranked hits', [
      bigName.events.slice(0, 10).map((event) => event.type),
      bigName.progress,
      bigName.events.slice(10, 20).map((event) => event.type),
      bigName.events[bigName.events.length - 1].type,
    ], [Array(10).fill('progress'), expectedProgress, Array(10).fill('hit'), 'done']);
    for (const legacy of ['hasMore', 'nextCursor', 'partial', '"items"']) {
      t.excludes(`BRW-10 5,100-file stream carries no pagination field ${legacy}`, nameReply.text, legacy);
    }

    const contentReply = await rawRequest(server, searchPath('bulk needle', 'content'));
    const bigContent = parseNdjsonReply(contentReply, { scope: 'content', label: 'BRW-10 5100 content' });
    const contentProgressIndexes = bigContent.events.map((event, index) => (event.type === 'progress' ? index : -1)).filter((index) => index >= 0);
    t.eq('BRW-10 content scope streams all 5,100 matched lines in walk order without an automatic stop', [
      bigContent.hits.length,
      bigContent.paths[0],
      bigContent.paths[bigContent.paths.length - 1],
      bigContent.done.stop,
      bigContent.done.scannedFiles,
    ], [5100, 'bulk-0000.txt', 'bulk-5099.txt', 'complete', 5100]);
    t.eq('BRW-10 content scope interleaves progress heartbeats at every 500th file and streams full line text with #L range', [
      bigContent.progress,
      contentProgressIndexes[0],
      bigContent.items[0].line,
      bigContent.items[0].text,
      bigContent.items[0].href,
      bigContent.items[5100 - 1].text,
      bigContent.items[5100 - 1].href,
      bigContent.items[5100 - 1].locate,
    ], [expectedProgress, 499, 1, 'bulk needle 0', '/bulk-0000.txt#L1C1-11', 'bulk needle 5099', '/bulk-5099.txt#L1C1-11', true]);
    t.eq('BRW-10 a 5,100-file stream ends with one done event and no pagination fields', [
      bigContent.events.filter((event) => event.type === 'done').length,
      bigContent.events[bigContent.events.length - 1].type,
      ['hasMore', 'nextCursor', 'partial', '"items"'].filter((needle) => contentReply.text.includes(needle)),
    ], [1, 'done', []]);

    // Client disconnect: read the first raw chunk and destroy the socket; the
    // server must stay healthy and serve later searches normally.
    const aborted = await abortSearchAfterFirstChunk(server, searchPath('bulk needle', 'content'));
    t.eq('BRW-10 client can read the first streamed chunk and abort the connection', [
      aborted.status,
      aborted.contentType,
      aborted.cacheControl,
      aborted.chunks >= 1,
      aborted.bytes > 0,
    ], [200, NDJSON_TYPE, 'no-store', true, true]);
    const afterAbort = parseNdjsonReply(await rawRequest(server, searchPath('bulk needle 5099', 'content')), { scope: 'content', label: 'BRW-10 after abort' });
    t.eq('BRW-10 the server stays healthy after a client disconnect (next search completes)', [pathsOf(afterAbort), afterAbort.items[0].line, afterAbort.items[0].text, afterAbort.done.scannedFiles, afterAbort.done.stop], [['bulk-5099.txt'], 1, 'bulk needle 5099', 5100, 'complete']);
    const afterAbortName = parseNdjsonReply(await rawRequest(server, searchPath('bulk-5099')), { scope: 'name', label: 'BRW-10 after abort name' });
    t.eq('BRW-10 the server also serves a full name-scope stream after a disconnect', [pathsOf(afterAbortName), afterAbortName.done.scannedFiles], [['bulk-5099.txt'], 5100]);
    t.excludes('BRW-10 a client disconnect does not log a scan failure', server.log(), '扫描任务失败');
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
