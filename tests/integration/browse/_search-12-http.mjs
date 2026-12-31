// BRW-12: search scopes (name / content) — single NDJSON stream over real HTTP
// (real binary, no browser). Default scope is name; content only returns files
// with matched lines; scope=all is rejected; there is no pagination/cursor.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import { rawRequest } from './_helpers.mjs';
import { JSON_TYPE, parseNdjsonReply, pathsOf, itemOf, rootSearchPath, searchPath } from './_search-ndjson.mjs';

const enc = (value) => encodeURIComponent(value);

async function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, rel);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
}

export async function runBrw12Http(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, noSettings: true }, async (server) => {
    // Default scope is name: path matches only, ranked by basename tier/depth.
    const defaultReply = await rawRequest(server, searchPath('fixture'));
    const byDefault = parseNdjsonReply(defaultReply, { scope: 'name', label: 'BRW-12 default name' });
    const explicitName = parseNdjsonReply(await rawRequest(server, searchPath('fixture', 'name')), { scope: 'name', label: 'BRW-12 explicit name' });
    t.eq('BRW-12 default scope is name and scope=name is the same ranked path-only stream', [
      pathsOf(byDefault), byDefault.kinds, pathsOf(explicitName), byDefault.done.scannedFiles, byDefault.done.stop,
    ], [['fixture', 'tests/fixtures', 'fixture/readme.md', 'tests/fixtures/a.txt'], ['dir', 'dir', 'file', 'file'], ['fixture', 'tests/fixtures', 'fixture/readme.md', 'tests/fixtures/a.txt'], 4, 'complete']);
    t.eq('BRW-12 name scope ranks exact/prefix/substring basenames before path-only, then depth and path', pathsOf(byDefault), ['fixture', 'tests/fixtures', 'fixture/readme.md', 'tests/fixtures/a.txt']);
    t.eq('BRW-12 every name-scope item is a path match with no content lines', [byDefault.items.every((item) => item.pathMatch === true && item.lineCount === 0 && item.lines.length === 0), byDefault.items.some((item) => item.path === 'notes.md')], [true, false]);
    t.eq('BRW-12 name-scope hrefs point at each parent directory', [itemOf(byDefault, 'fixture').href, itemOf(byDefault, 'tests/fixtures').href, itemOf(byDefault, 'fixture/readme.md').href, itemOf(byDefault, 'tests/fixtures/a.txt').href], ['/', '/tests/', '/fixture/', '/tests/fixtures/']);

    // scope=all (and any unknown/empty scope) is rejected with invalid_scope.
    const all = await rawRequest(server, searchPath('fixture', 'all'));
    t.eq('BRW-12 the removed scope=all is a JSON 400 invalid_scope', [all.status, all.header('content-type'), all.header('cache-control'), all.header('x-content-type-options'), JSON.parse(all.text)], [400, JSON_TYPE, 'no-store', 'nosniff', { error: 'invalid_scope' }]);

    // Name scope matches paths only; content scope matches content only.
    const nameContentWord = parseNdjsonReply(await rawRequest(server, searchPath('内容关键词', 'name')), { scope: 'name' });
    const contentWord = parseNdjsonReply(await rawRequest(server, searchPath('内容关键词', 'content')), { scope: 'content', label: 'BRW-12 content word' });
    t.eq('BRW-12 a content-only word finds nothing in name scope but finds the matched line in content scope', [
      pathsOf(nameContentWord), nameContentWord.done.stop, nameContentWord.hits.length,
      pathsOf(contentWord), contentWord.kinds, contentWord.items[0].line,
      contentWord.items[0].text, contentWord.items[0].href, contentWord.items[0].locate, contentWord.done.scannedFiles,
    ], [[], 'complete', 0, ['docs/guide.md'], ['line'], 1, '内容关键词在这里。', '/docs/guide.md?raw=1#L1C1-5', true, 4]);

    // Content scope: only content hits (no dirs, no path-only files), walk order.
    const content = parseNdjsonReply(await rawRequest(server, searchPath('fixture', 'content')), { scope: 'content', label: 'BRW-12 content fixture' });
    t.eq('BRW-12 content scope returns one hit per matched line in walk order (no file rows or line arrays)', [pathsOf(content), content.kinds, content.items.every((item) => item.kind === 'line' && item.locate === true && typeof item.text === 'string'), content.done.scannedFiles], [['notes.md', 'tests/fixtures/a.txt'], ['line', 'line'], true, 4]);
    t.eq('BRW-12 content scope excludes directory rows and path-only files', [content.items.some((item) => item.kind === 'dir'), content.items.some((item) => item.path === 'fixture/readme.md'), content.items.some((item) => 'lines' in item || 'lineCount' in item)], [false, false, false]);
    t.eq('BRW-12 content-scope line hrefs point at the source line (raw for Markdown, plain for text) with full line text', [
      itemOf(content, 'notes.md').line, itemOf(content, 'notes.md').text, itemOf(content, 'notes.md').href,
      itemOf(content, 'tests/fixtures/a.txt').line, itemOf(content, 'tests/fixtures/a.txt').text, itemOf(content, 'tests/fixtures/a.txt').href,
    ], [1, 'fixture 只在内容里。', '/notes.md?raw=1#L1C1-7', 1, 'fixture 内容。', '/tests/fixtures/a.txt#L1C1-7']);

    // Scope validation: invalid/empty scope is a JSON 400; HEAD keeps headers and an empty body.
    for (const [label, scope] of [['unknown', 'bad'], ['empty', '']]) {
      const bad = await rawRequest(server, searchPath('fixture', scope));
      t.eq(`BRW-12 an ${label} scope is a JSON 400 invalid_scope`, [bad.status, bad.header('content-type'), JSON.parse(bad.text)], [400, JSON_TYPE, { error: 'invalid_scope' }]);
    }
    const badHead = await rawRequest(server, searchPath('fixture', 'bad'), { method: 'HEAD' });
    t.eq('BRW-12 HEAD rejects an invalid scope with JSON headers and an empty body', [badHead.status, badHead.header('content-type'), badHead.header('content-length'), badHead.body.length], [400, JSON_TYPE, '0', 0]);
    const encodedName = await rawRequest(server, '/_search?__mirador=search&q=fixture&%73cope=name');
    t.eq('BRW-12 an encoded scope parameter name selects the name scope', [encodedName.status, pathsOf(parseNdjsonReply(encodedName, { scope: 'name' }))], [200, ['fixture', 'tests/fixtures', 'fixture/readme.md', 'tests/fixtures/a.txt']]);
    const dupScope = await rawRequest(server, '/_search?__mirador=search&q=fixture&scope=name&scope=content');
    t.eq('BRW-12 a duplicate scope keeps the last value', [pathsOf(parseNdjsonReply(dupScope, { scope: 'content' })), parseNdjsonReply(dupScope, { scope: 'content' }).kinds], [['notes.md', 'tests/fixtures/a.txt'], ['line', 'line']]);
    const malformed = await rawRequest(server, '/_search?__mirador=search&q=fixture&scope=%ZZ');
    t.eq('BRW-12 malformed scope encoding stays invalid_query', [malformed.status, JSON.parse(malformed.text)], [400, { error: 'invalid_query' }]);
    for (const [scope, label] of [['name', 'name'], ['content', 'content']]) {
      const reply = await rawRequest(server, searchPath('fixture', scope));
      t.eq(`BRW-12 the ${label} stream carries no pagination fields`, ['hasMore', 'nextCursor', 'partial', '"items"', 'cursor'].filter((needle) => reply.text.includes(needle)), []);
    }
  });

  // ---------- 55 files stream in full for both scopes (no pagination/cursor) ----------
  const pageRoot = join(ctx.fixtureTempDir, 'brw12-pages');
  await mkdir(pageRoot, { recursive: true });
  for (let index = 0; index < 55; index += 1) {
    await writeFile(join(pageRoot, `m-${String(index).padStart(2, '0')}.txt`), `hit ${index}\n`);
  }
  const allNames = Array.from({ length: 55 }, (_, index) => `m-${String(index).padStart(2, '0')}.txt`);
  await withServer({ root: pageRoot, noSettings: true }, async (server) => {
    const nameReply = await rawRequest(server, searchPath('m-', 'name'));
    const nameFull = parseNdjsonReply(nameReply, { scope: 'name', label: 'BRW-12 55 name' });
    t.eq('BRW-12 name scope streams all 55 files in one response with no pagination or progress', [
      nameFull.hits.length, nameFull.paths[0], nameFull.paths[54], nameFull.kinds.every((kind) => kind === 'file'),
      nameFull.items.every((item) => item.lineCount === 0 && item.lines.length === 0), nameFull.progress, nameFull.done.stop, nameFull.done.scannedFiles,
      ['hasMore', 'nextCursor', 'partial', '"items"', 'cursor'].filter((needle) => nameReply.text.includes(needle)),
    ], [55, 'm-00.txt', 'm-54.txt', true, true, [], 'complete', 55, []]);

    const contentReply = await rawRequest(server, searchPath('hit', 'content'));
    const contentFull = parseNdjsonReply(contentReply, { scope: 'content', label: 'BRW-12 55 content' });
    t.eq('BRW-12 content scope streams all 55 matched lines in walk order with line ranges and no pagination', [
      contentFull.hits.length, contentFull.paths[0], contentFull.paths[54], contentFull.kinds.every((kind) => kind === 'line'),
      contentFull.items[0].text, contentFull.items[0].href, contentFull.items[54].text, contentFull.items[54].href, contentFull.done.scannedFiles,
      ['hasMore', 'nextCursor', 'partial', '"items"', 'cursor'].filter((needle) => contentReply.text.includes(needle)),
    ], [55, 'm-00.txt', 'm-54.txt', true, 'hit 0', '/m-00.txt#L1C1-3', 'hit 54', '/m-54.txt#L1C1-3', 55, []]);
    t.eq('BRW-12 the 55-file name stream keeps the filename walk/rank order', JSON.stringify(nameFull.paths) === JSON.stringify(allNames), true);
  });

  // ---------- Multi-root: name hrefs carry the root prefix; content scope stays in its root ----------
  const multiBase = join(ctx.fixtureTempDir, 'brw12-multi');
  const alphaRoot = join(multiBase, 'alpha');
  const betaRoot = join(multiBase, 'beta');
  await writeTree(alphaRoot, { 'docs/empty/.keep': 'x\n', 'alpha-note.md': 'needle alpha\n', 'docs/guide.md': 'only path\n' });
  await writeTree(betaRoot, { 'docs/empty/.keep': 'x\n', 'beta-note.md': 'needle beta\n' });
  await withServer({ roots: [{ name: 'alpha', path: alphaRoot }, { name: 'beta', path: betaRoot }], noSettings: true }, async (server) => {
    const alphaName = parseNdjsonReply(await rawRequest(server, rootSearchPath('alpha', 'docs', 'name')), { scope: 'name' });
    const alphaDocs = alphaName.items.filter((item) => item.kind === 'dir');
    t.eq('BRW-12 multi-root name-scope directory hits carry the root prefix in their hrefs', [alphaDocs.map((item) => item.path), alphaDocs.map((item) => item.kind), alphaDocs.map((item) => item.href), pathsOf(alphaName)], [['docs', 'docs/empty'], ['dir', 'dir'], ['/alpha/', '/alpha/docs/'], ['docs', 'docs/empty', 'docs/guide.md', 'docs/empty/.keep']]);
    const alphaContent = parseNdjsonReply(await rawRequest(server, rootSearchPath('alpha', 'needle', 'content')), { scope: 'content' });
    const betaContent = parseNdjsonReply(await rawRequest(server, rootSearchPath('beta', 'needle', 'content')), { scope: 'content' });
    t.eq('BRW-12 multi-root content scope stays in its root and prefixes line hrefs', [pathsOf(alphaContent), pathsOf(betaContent), alphaContent.kinds, alphaContent.items[0].text, alphaContent.items[0].href, betaContent.items[0].text, betaContent.items[0].href], [['alpha-note.md'], ['beta-note.md'], ['line'], 'needle alpha', '/alpha/alpha-note.md?raw=1#L1C1-6', 'needle beta', '/beta/beta-note.md?raw=1#L1C1-6']);
    const originName = await rawRequest(server, searchPath('docs', 'name'));
    t.eq('BRW-12 origin-level search with a scope is not an endpoint under multiple roots', [originName.status, originName.text.includes('"type":"hit"'), originName.text.includes('"items"')], [404, false, false]);
  });
}
