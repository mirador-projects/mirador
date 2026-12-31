// BRW-11: directory-name search hits — real binary, real HTTP, no browser.
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import { rawRequest } from './_helpers.mjs';

const enc = (value) => encodeURIComponent(value);
const searchPath = (query) => `/_search?__mirador=search&q=${enc(query)}`;
const rootSearchPath = (rootName, query) => `/${enc(rootName)}/_search?__mirador=search&q=${enc(query)}`;
const parse = (reply) => JSON.parse(reply.text);
const pathsOf = (json) => json.items.map((item) => item.path);
const kindsOf = (json) => json.items.map((item) => item.kind);
const itemOf = (json, path) => json.items.find((item) => item.path === path);

async function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, rel);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
}

export async function runBrw11Http(t, ctx) {
  const root = ctx.fixtureRoot;
  await mkdir(join(root, 'docs/empty'), { recursive: true });
  await mkdir(join(root, '中文 目录/空 子目录'), { recursive: true });

  // ---------- Directory hits beside file hits, parent-directory hrefs and shape ----------
  await withServer({ root, noSettings: true }, async (server) => {
    const docsReply = await rawRequest(server, searchPath('docs'));
    const docs = parse(docsReply);
    t.eq('BRW-11 directory and file hits share the path-match section in lowercased path order', [docsReply.status, pathsOf(docs), kindsOf(docs)], [200, ['docs', 'docs/empty', 'docs/features', 'docs/features/a.txt', 'docs/guide.md'], ['dir', 'dir', 'dir', 'file', 'file']]);
    t.eq('BRW-11 directory hits carry kind=dir and the parent directory href with no content lines', docs.items.slice(0, 3).map((item) => [item.kind, item.pathMatch, item.href, item.lineCount, item.lines.length]), [['dir', true, '/', 0, 0], ['dir', true, '/docs/', 0, 0], ['dir', true, '/docs/', 0, 0]]);
    t.eq('BRW-11 file rows keep kind=file and the same parent-directory href rule', [itemOf(docs, 'docs/guide.md').kind, itemOf(docs, 'docs/guide.md').href, itemOf(docs, 'docs/features/a.txt').href], ['file', '/docs/', '/docs/features/']);
    t.eq('BRW-11 an item carries exactly the BRW-10 fields plus kind', Object.keys(itemOf(docs, 'docs')).sort(), ['href', 'kind', 'lineCount', 'lines', 'path', 'pathMatch']);
    t.eq('BRW-11 a directory hit serializes lines as an empty array', itemOf(docs, 'docs/empty').lines, []);

    // Empty directories are searchable: that is the point of directory hits.
    const empty = parse(await rawRequest(server, searchPath('empty')));
    t.eq('BRW-11 an empty directory is a directory hit with a parent href', [pathsOf(empty), kindsOf(empty), empty.items[0].pathMatch, empty.items[0].href, empty.items[0].lineCount, empty.items[0].lines.length], [['docs/empty'], ['dir'], true, '/docs/', 0, 0]);

    // Unicode directory names: href points at the encoded parent page.
    const unicode = parse(await rawRequest(server, searchPath('中文')));
    const unicodeDirHref = `/${enc('中文 目录')}/`;
    t.eq('BRW-11 unicode directory hits use the encoded parent directory href', [pathsOf(unicode), kindsOf(unicode), unicode.items[0].href, unicode.items[1].href, unicode.items[2].href, unicode.items[2].lineCount], [['中文 目录', '中文 目录/空 子目录', '中文 目录/说明.md'], ['dir', 'dir', 'file'], '/', unicodeDirHref, unicodeDirHref, 0]);

    // The root itself is not a hit; a file-only query still returns kind=file.
    const top = parse(await rawRequest(server, searchPath('top')));
    t.eq('BRW-11 a file-only query still returns kind=file', [pathsOf(top), kindsOf(top), top.items[0].href], [['top.md'], ['file'], '/']);
    const none = parse(await rawRequest(server, searchPath('不存在的目录zz')));
    t.eq('BRW-11 a no-match query stays an empty complete page', [none.items.length, none.stop, none.hasMore, none.nextCursor], [0, 'complete', false, null]);
  });

  // ---------- Multi-root: parent-directory hrefs carry the current root prefix ----------
  const multiBase = join(ctx.fixtureTempDir, 'brw11-multi');
  const alphaRoot = join(multiBase, 'alpha');
  const betaRoot = join(multiBase, 'beta');
  await mkdir(join(alphaRoot, 'docs/empty'), { recursive: true });
  await writeTree(alphaRoot, { 'alpha-note.md': '# Alpha\n\n普通文件。\n' });
  await mkdir(betaRoot, { recursive: true });
  await writeTree(betaRoot, { 'beta-note.md': '# Beta\n\n普通文件。\n' });
  await withServer({ roots: [{ name: 'alpha', path: alphaRoot }, { name: 'beta', path: betaRoot }], noSettings: true }, async (server) => {
    const alpha = parse(await rawRequest(server, rootSearchPath('alpha', 'docs')));
    t.eq('BRW-11 multi-root directory hits carry the root prefix in their hrefs', [pathsOf(alpha), kindsOf(alpha), alpha.items[0].href, alpha.items[1].href], [['docs', 'docs/empty'], ['dir', 'dir'], '/alpha/', '/alpha/docs/']);
    const empty = parse(await rawRequest(server, rootSearchPath('alpha', 'empty')));
    t.eq('BRW-11 a nested empty directory hit links to its parent under the same root', [pathsOf(empty), empty.items[0].href], [['docs/empty'], '/alpha/docs/']);
    const beta = parse(await rawRequest(server, rootSearchPath('beta', 'docs')));
    t.eq('BRW-11 multi-root directory search stays scoped to its own root', [pathsOf(beta), beta.items.length], [[], 0]);
    const alphaFile = parse(await rawRequest(server, rootSearchPath('alpha', 'alpha')));
    t.eq('BRW-11 a multi-root file hit keeps kind=file and the prefixed parent href', [pathsOf(alphaFile), alphaFile.items[0].kind, alphaFile.items[0].href], [['alpha-note.md'], 'file', '/alpha/']);
    const origin = await rawRequest(server, searchPath('docs'));
    t.eq('BRW-11 the origin-level search is not an endpoint under multiple roots', [origin.status, origin.text.includes('"items"')], [404, false]);
  });

  // ---------- Pagination over directory hits: 55 directories -> 50 + 5 ----------
  const pageRoot = join(ctx.fixtureTempDir, 'brw11-dirs');
  await mkdir(pageRoot, { recursive: true });
  for (let index = 0; index < 55; index += 1) {
    await mkdir(join(pageRoot, `m-${String(index).padStart(2, '0')}`), { recursive: true });
  }
  await writeFile(join(pageRoot, 'zz.txt'), 'unrelated\n');
  await withServer({ root: pageRoot, noSettings: true }, async (server) => {
    const first = parse(await rawRequest(server, searchPath('m-')));
    t.eq('BRW-11 directory hits fill a 50-entry page with a cursor and no scanned files', [first.items.length, first.stop, first.partial, first.hasMore, typeof first.nextCursor, String(first.nextCursor).startsWith('v2.all.51.'), first.scannedFiles, first.items.every((item) => item.kind === 'dir' && item.pathMatch === true && item.lineCount === 0 && item.lines.length === 0)], [50, 'results', false, true, 'string', true, 0, true]);
    const second = parse(await rawRequest(server, `${searchPath('m-')}&cursor=${enc(first.nextCursor)}`));
    t.eq('BRW-11 the cursor resumes directory hits without duplicates or gaps', [pathsOf(second), second.stop, second.hasMore, second.nextCursor, second.scannedFiles], [Array.from({ length: 5 }, (_, index) => `m-${50 + index}`), 'complete', false, null, 1]);
  });

  // ---------- Path-only entries stay file rows: binaries, symlinks and symlinked dirs ----------
  const scopeRoot = join(ctx.fixtureTempDir, 'brw11-scope');
  const outside = join(ctx.fixtureTempDir, 'brw11-outside');
  await mkdir(join(scopeRoot, 'real'), { recursive: true });
  await mkdir(join(outside, 'nested'), { recursive: true });
  await writeFile(join(scopeRoot, 'real/inside.md'), 'needle inside real\n');
  await writeFile(join(scopeRoot, 'blob.bin'), Buffer.concat([Buffer.from([0, 1, 2, 3]), Buffer.from('needle inside binary')]));
  await writeFile(join(scopeRoot, 'image.png'), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('needle inside png')]));
  await writeFile(join(outside, 'nested/secret.txt'), 'needle outside secret\n');
  await writeFile(join(outside, 'direct.md'), 'needle outside direct\n');
  await symlink(join(outside, 'direct.md'), join(scopeRoot, 'linkfile.md'));
  await symlink(outside, join(scopeRoot, 'linkdir'));
  await withServer({ root: scopeRoot, noSettings: true }, async (server) => {
    const content = parse(await rawRequest(server, searchPath('needle')));
    t.eq('BRW-11 binary files and symlink targets never contribute content hits', pathsOf(content), ['real/inside.md']);
    const binary = parse(await rawRequest(server, searchPath('blob')));
    t.eq('BRW-11 a binary file is a path-only file hit', [pathsOf(binary), kindsOf(binary), binary.items[0].pathMatch, binary.items[0].lineCount, binary.items[0].lines.length], [['blob.bin'], ['file'], true, 0, 0]);
    const image = parse(await rawRequest(server, searchPath('image')));
    t.eq('BRW-11 a media file is a path-only file hit', [pathsOf(image), kindsOf(image), image.items[0].lineCount, image.items[0].lines.length], [['image.png'], ['file'], 0, 0]);
    const links = parse(await rawRequest(server, searchPath('link')));
    t.eq('BRW-11 symlinked files and directories are path-only file rows, not directory hits', [pathsOf(links), kindsOf(links), links.items.every((item) => item.lineCount === 0 && item.lines.length === 0)], [['linkdir', 'linkfile.md'], ['file', 'file'], true]);
    const inside = parse(await rawRequest(server, searchPath('inside')));
    t.eq('BRW-11 a symlinked directory is not traversed for names or content', [pathsOf(inside), inside.items[0].kind, inside.items[0].lineCount], [['real/inside.md'], 'file', 1]);
  });
}
