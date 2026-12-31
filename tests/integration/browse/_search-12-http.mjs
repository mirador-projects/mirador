// BRW-12: search scopes (name / content) — real binary, real HTTP, no browser.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import { rawRequest } from './_helpers.mjs';

const enc = (value) => encodeURIComponent(value);
const searchPath = (query, scope) => `/_search?__mirador=search&q=${enc(query)}${scope === undefined ? '' : `&scope=${enc(scope)}`}`;
const rootSearchPath = (rootName, query, scope) => `/${enc(rootName)}/_search?__mirador=search&q=${enc(query)}${scope === undefined ? '' : `&scope=${enc(scope)}`}`;
const parse = (reply) => JSON.parse(reply.text);
const pathsOf = (json) => json.items.map((item) => item.path);
const kindsOf = (json) => json.items.map((item) => item.kind);
const itemOf = (json, path) => json.items.find((item) => item.path === path);
const encDir = (rel) => `/${rel.split('/').map(enc).join('/')}/`;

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
    // Default scope stays the legacy mixed list; explicit all matches it.
    const all = parse(await rawRequest(server, searchPath('fixture')));
    const allExplicit = parse(await rawRequest(server, searchPath('fixture', 'all')));
    t.eq('BRW-12 default scope remains the legacy mixed list and scope=all is identical', [pathsOf(all), pathsOf(allExplicit), kindsOf(all)], [['fixture', 'fixture/readme.md', 'tests/fixtures', 'tests/fixtures/a.txt', 'notes.md'], ['fixture', 'fixture/readme.md', 'tests/fixtures', 'tests/fixtures/a.txt', 'notes.md'], ['dir', 'file', 'dir', 'file', 'file']]);

    // Name scope: global name/path rank, both rows locate in their parent.
    const name = parse(await rawRequest(server, searchPath('fixture', 'name')));
    t.eq('BRW-12 name scope ranks the folder first and returns no content-only file', [pathsOf(name), kindsOf(name), itemOf(name, 'fixture')?.href, itemOf(name, 'tests/fixtures')?.href, itemOf(name, 'fixture/readme.md')?.href, itemOf(name, 'tests/fixtures/a.txt')?.href], [['fixture', 'tests/fixtures', 'fixture/readme.md', 'tests/fixtures/a.txt'], ['dir', 'dir', 'file', 'file'], '/', '/tests/', '/fixture/', '/tests/fixtures/']);
    t.eq('BRW-12 every name-scope item is a path match with no content lines', [name.items.every((item) => item.pathMatch === true && item.lineCount === 0 && item.lines.length === 0), name.items.some((item) => item.path === 'notes.md')], [true, false]);

    // Name scope matches paths only; content scope matches content only.
    const nameContentWord = parse(await rawRequest(server, searchPath('内容关键词', 'name')));
    const contentWord = parse(await rawRequest(server, searchPath('内容关键词', 'content')));
    t.eq('BRW-12 a content-only word finds nothing in name scope but finds the file in content scope', [pathsOf(nameContentWord), nameContentWord.stop, pathsOf(contentWord), kindsOf(contentWord), contentWord.items[0].lineCount, contentWord.items[0].lines[0].text, contentWord.items[0].lines[0].href], [[], 'complete', ['docs/guide.md'], ['file'], 1, '内容关键词在这里。', '/docs/guide.md?raw=1#L1C1-5']);

    // Content scope: only content hits (no dirs, no path-only files), ordered by path.
    const content = parse(await rawRequest(server, searchPath('fixture', 'content')));
    t.eq('BRW-12 content scope returns only files with matched content lines, ordered by path', [pathsOf(content), kindsOf(content), content.items.every((item) => item.lineCount > 0 && item.lines.length > 0)], [['notes.md', 'tests/fixtures/a.txt'], ['file', 'file'], true]);
    t.eq('BRW-12 content scope excludes directory rows and path-only files', [content.items.some((item) => item.kind === 'dir'), content.items.some((item) => item.path === 'fixture/readme.md')], [false, false]);
    t.eq('BRW-12 content-scope file headers keep the parent-directory href while lines point at the source line', [itemOf(content, 'notes.md').href, itemOf(content, 'notes.md').lines[0].href, itemOf(content, 'tests/fixtures/a.txt').href, itemOf(content, 'tests/fixtures/a.txt').lines[0].href], ['/', '/notes.md?raw=1#L1C1-7', '/tests/fixtures/', '/tests/fixtures/a.txt#L1C1-7']);

    // Scope validation: invalid/empty scope is a JSON 400; HEAD keeps headers and an empty body.
    const bad = await rawRequest(server, searchPath('fixture', 'bad'));
    t.eq('BRW-12 an unknown scope is a JSON 400 invalid_scope', [bad.status, bad.header('content-type'), parse(bad)], [400, 'application/json; charset=utf-8', { error: 'invalid_scope' }]);
    const emptyScope = await rawRequest(server, `/_search?__mirador=search&q=fixture&scope=`);
    t.eq('BRW-12 an empty scope value is invalid_scope', [emptyScope.status, parse(emptyScope)], [400, { error: 'invalid_scope' }]);
    const badHead = await rawRequest(server, searchPath('fixture', 'bad'), { method: 'HEAD' });
    t.eq('BRW-12 HEAD rejects an invalid scope with JSON headers and an empty body', [badHead.status, badHead.header('content-type'), badHead.header('content-length'), badHead.body.length], [400, 'application/json; charset=utf-8', '0', 0]);
    const encodedName = await rawRequest(server, '/_search?__mirador=search&q=fixture&%73cope=name');
    t.eq('BRW-12 an encoded scope parameter name selects the name scope', [encodedName.status, pathsOf(parse(encodedName))], [200, ['fixture', 'tests/fixtures', 'fixture/readme.md', 'tests/fixtures/a.txt']]);
    const dupScope = await rawRequest(server, '/_search?__mirador=search&q=fixture&scope=name&scope=content');
    t.eq('BRW-12 a duplicate scope keeps the last value', [pathsOf(parse(dupScope)), kindsOf(parse(dupScope))], [['notes.md', 'tests/fixtures/a.txt'], ['file', 'file']]);
    const malformed = await rawRequest(server, '/_search?__mirador=search&q=fixture&scope=%ZZ');
    t.eq('BRW-12 malformed scope encoding stays invalid_query', [malformed.status, parse(malformed)], [400, { error: 'invalid_query' }]);
  });

  // ---------- Cursor binding: name offset cursor vs content walk cursor; scope/legacy/tamper rejection ----------
  const pageRoot = join(ctx.fixtureTempDir, 'brw12-pages');
  await mkdir(pageRoot, { recursive: true });
  for (let index = 0; index < 55; index += 1) {
    await writeFile(join(pageRoot, `m-${String(index).padStart(2, '0')}.txt`), `hit ${index}\n`);
  }
  await withServer({ root: pageRoot, noSettings: true }, async (server) => {
    const nameOne = parse(await rawRequest(server, searchPath('m-', 'name')));
    const nameCursor = nameOne.nextCursor;
    t.eq('BRW-12 name scope pages 55 files as 50 + 5 with a v2.name offset cursor', [nameOne.items.length, nameOne.stop, nameOne.hasMore, typeof nameCursor, String(nameCursor).startsWith('v2.name.50.'), nameOne.items[0].path, nameOne.items[49].path, nameOne.items.every((item) => item.kind === 'file' && item.lineCount === 0 && item.lines.length === 0)], [50, 'results', true, 'string', true, 'm-00.txt', 'm-49.txt', true]);
    const nameTwo = parse(await rawRequest(server, `${searchPath('m-', 'name')}&cursor=${enc(nameCursor)}`));
    t.eq('BRW-12 the name cursor returns the remaining 5 files and ends complete', [pathsOf(nameTwo), nameTwo.stop, nameTwo.hasMore, nameTwo.nextCursor], [['m-50.txt', 'm-51.txt', 'm-52.txt', 'm-53.txt', 'm-54.txt'], 'complete', false, null]);
    const contentOne = parse(await rawRequest(server, searchPath('hit', 'content')));
    const contentCursor = contentOne.nextCursor;
    t.eq('BRW-12 content scope pages 55 files as 50 + 5 with a v2.content walk cursor', [contentOne.items.length, contentOne.stop, contentOne.hasMore, String(contentCursor).startsWith('v2.content.51.'), contentOne.items[0].lines[0].href], [50, 'results', true, true, '/m-00.txt#L1C1-3']);
    const contentTwo = parse(await rawRequest(server, `${searchPath('hit', 'content')}&cursor=${enc(contentCursor)}`));
    t.eq('BRW-12 the content cursor returns the remaining 5 files and ends complete', [contentTwo.items.length, contentTwo.stop, contentTwo.hasMore, contentTwo.nextCursor, contentTwo.scannedFiles], [5, 'complete', false, null, 5]);
    const crossNameOnContent = await rawRequest(server, `${searchPath('hit', 'content')}&cursor=${enc(nameCursor)}`);
    const crossContentOnName = await rawRequest(server, `${searchPath('m-', 'name')}&cursor=${enc(contentCursor)}`);
    const legacy = await rawRequest(server, `${searchPath('hit', 'content')}&cursor=${enc(String(contentCursor).replace('v2.content.', 'v1.'))}`);
    const tamperedScope = await rawRequest(server, `${searchPath('hit', 'content')}&cursor=${enc(String(contentCursor).replace('v2.content.', 'v2.name.'))}`);
    t.eq('BRW-12 cursors are bound to their scope and v1 tokens are rejected', [crossNameOnContent.status, parse(crossNameOnContent), crossContentOnName.status, parse(crossContentOnName), legacy.status, parse(legacy), tamperedScope.status, parse(tamperedScope)], [400, { error: 'invalid_cursor' }, 400, { error: 'invalid_cursor' }, 400, { error: 'invalid_cursor' }, 400, { error: 'invalid_cursor' }]);
  });

  // ---------- Multi-root: name hrefs carry the root prefix; content scope stays in its root ----------
  const multiBase = join(ctx.fixtureTempDir, 'brw12-multi');
  const alphaRoot = join(multiBase, 'alpha');
  const betaRoot = join(multiBase, 'beta');
  await writeTree(alphaRoot, { 'docs/empty/.keep': 'x\n', 'alpha-note.md': 'needle alpha\n', 'docs/guide.md': 'only path\n' });
  await writeTree(betaRoot, { 'docs/empty/.keep': 'x\n', 'beta-note.md': 'needle beta\n' });
  await withServer({ roots: [{ name: 'alpha', path: alphaRoot }, { name: 'beta', path: betaRoot }], noSettings: true }, async (server) => {
    const alphaName = parse(await rawRequest(server, rootSearchPath('alpha', 'docs', 'name')));
    const alphaDocs = alphaName.items.filter((item) => item.kind === 'dir');
    t.eq('BRW-12 multi-root name-scope directory hits carry the root prefix in their hrefs', [alphaDocs.map((item) => item.path), alphaDocs.map((item) => item.kind), alphaDocs.map((item) => item.href)], [['docs', 'docs/empty'], ['dir', 'dir'], ['/alpha/', '/alpha/docs/']]);
    const alphaContent = parse(await rawRequest(server, rootSearchPath('alpha', 'needle', 'content')));
    const betaContent = parse(await rawRequest(server, rootSearchPath('beta', 'needle', 'content')));
    t.eq('BRW-12 multi-root content scope stays in its root and prefixes line hrefs', [pathsOf(alphaContent), pathsOf(betaContent), alphaContent.items[0].href, alphaContent.items[0].lines[0].href, betaContent.items[0].href, betaContent.items[0].lines[0].href], [['alpha-note.md'], ['beta-note.md'], '/alpha/', '/alpha/alpha-note.md?raw=1#L1C1-6', '/beta/', '/beta/beta-note.md?raw=1#L1C1-6']);
    const originName = await rawRequest(server, searchPath('docs', 'name'));
    t.eq('BRW-12 origin-level search with a scope is not an endpoint under multiple roots', [originName.status, originName.text.includes('"items"')], [404, false]);
  });
}
