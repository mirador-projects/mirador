// BRW-11: directory-name search hits — single NDJSON stream over real HTTP
// (real binary, no browser). Directory hits are streamed with the full ranked
// list (no pagination/cursor), parent hrefs, empty dirs, unicode and path-only
// symlink/binary/archive rows.
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import { rawRequest, writeZipFile } from './_helpers.mjs';
import { itemOf, parseNdjsonReply, pathsOf, rootSearchPath, searchPath } from './_search-ndjson.mjs';

const enc = (value) => encodeURIComponent(value);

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

  // ---------- Directory hits beside file hits, global rank, parent hrefs and shape ----------
  await withServer({ root, noSettings: true }, async (server) => {
    const docsReply = await rawRequest(server, searchPath('docs'));
    const docs = parseNdjsonReply(docsReply, { scope: 'name', label: 'BRW-11 docs' });
    // Global name rank: exact basename docs first; then path-only matches by
    // depth (docs/empty, docs/features, docs/guide.md) and deepest last
    // (docs/features/a.txt).
    t.eq('BRW-11 directory and file hits share the name stream in global rank order (tier, depth, path)', [
      docsReply.status,
      pathsOf(docs),
      docs.kinds,
      docs.done.stop,
      docs.done.scannedFiles,
    ], [200, ['docs', 'docs/empty', 'docs/features', 'docs/guide.md', 'docs/features/a.txt'], ['dir', 'dir', 'dir', 'file', 'file'], 'complete', 4]);
    t.eq('BRW-11 directory hits carry kind=dir and the parent directory href with no content lines', docs.items.slice(0, 3).map((item) => [item.kind, item.pathMatch, item.href, item.lineCount, item.lines.length]), [['dir', true, '/', 0, 0], ['dir', true, '/docs/', 0, 0], ['dir', true, '/docs/', 0, 0]]);
    t.eq('BRW-11 file rows keep kind=file and the same parent-directory href rule', [itemOf(docs, 'docs/guide.md').kind, itemOf(docs, 'docs/guide.md').href, itemOf(docs, 'docs/features/a.txt').href], ['file', '/docs/', '/docs/features/']);
    t.eq('BRW-11 an item carries exactly the BRW-10 fields plus kind', Object.keys(itemOf(docs, 'docs')).sort(), ['href', 'kind', 'lineCount', 'lines', 'path', 'pathMatch']);
    t.eq('BRW-11 a directory hit serializes lines as an empty array', itemOf(docs, 'docs/empty').lines, []);

    // Empty directories are searchable: that is the point of directory hits.
    const empty = parseNdjsonReply(await rawRequest(server, searchPath('empty')), { scope: 'name', label: 'BRW-11 empty' });
    t.eq('BRW-11 an empty directory is a directory hit with a parent href', [pathsOf(empty), empty.kinds, empty.items[0].pathMatch, empty.items[0].href, empty.items[0].lineCount, empty.items[0].lines.length], [['docs/empty'], ['dir'], true, '/docs/', 0, 0]);

    // Unicode directory names: href points at the encoded parent page.
    const unicode = parseNdjsonReply(await rawRequest(server, searchPath('中文')), { scope: 'name', label: 'BRW-11 unicode' });
    const unicodeDirHref = `/${enc('中文 目录')}/`;
    t.eq('BRW-11 unicode directory hits use the encoded parent directory href', [pathsOf(unicode), unicode.kinds, unicode.items[0].href, unicode.items[1].href, unicode.items[2].href, unicode.items[2].lineCount], [['中文 目录', '中文 目录/空 子目录', '中文 目录/说明.md'], ['dir', 'dir', 'file'], '/', unicodeDirHref, unicodeDirHref, 0]);

    // The root itself is not a hit; a file-only query still returns kind=file.
    const top = parseNdjsonReply(await rawRequest(server, searchPath('top')), { scope: 'name', label: 'BRW-11 top' });
    t.eq('BRW-11 a file-only query still returns kind=file', [pathsOf(top), top.kinds, top.items[0].href], [['top.md'], ['file'], '/']);
    const noneReply = await rawRequest(server, searchPath('不存在的目录zz'));
    const none = parseNdjsonReply(noneReply, { scope: 'name', label: 'BRW-11 none' });
    t.eq('BRW-11 a no-match query completes with zero hits and no pagination fields', [none.hits.length, none.done.stop, none.done.scannedFiles, ['hasMore', 'nextCursor', 'partial', '"items"'].filter((needle) => noneReply.text.includes(needle))], [0, 'complete', 4, []]);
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
    const alpha = parseNdjsonReply(await rawRequest(server, rootSearchPath('alpha', 'docs')), { scope: 'name', label: 'BRW-11 multi alpha docs' });
    t.eq('BRW-11 multi-root directory hits carry the root prefix in their hrefs', [pathsOf(alpha), alpha.kinds, alpha.items[0].href, alpha.items[1].href], [['docs', 'docs/empty'], ['dir', 'dir'], '/alpha/', '/alpha/docs/']);
    const empty = parseNdjsonReply(await rawRequest(server, rootSearchPath('alpha', 'empty')), { scope: 'name' });
    t.eq('BRW-11 a nested empty directory hit links to its parent under the same root', [pathsOf(empty), empty.items[0].href], [['docs/empty'], '/alpha/docs/']);
    const beta = parseNdjsonReply(await rawRequest(server, rootSearchPath('beta', 'docs')), { scope: 'name' });
    t.eq('BRW-11 multi-root directory search stays scoped to its own root', [pathsOf(beta), beta.hits.length, beta.done.scannedFiles], [[], 0, 1]);
    const alphaFile = parseNdjsonReply(await rawRequest(server, rootSearchPath('alpha', 'alpha')), { scope: 'name' });
    t.eq('BRW-11 a multi-root file hit keeps kind=file and the prefixed parent href', [pathsOf(alphaFile), alphaFile.items[0].kind, alphaFile.items[0].href], [['alpha-note.md'], 'file', '/alpha/']);
    const origin = await rawRequest(server, searchPath('docs'));
    t.eq('BRW-11 the origin-level search is not an endpoint under multiple roots', [origin.status, origin.text.includes('"type":"hit"'), origin.text.includes('"items"')], [404, false, false]);
  });

  // ---------- 55 directories stream in full rank order (no pagination/cursor) ----------
  const dirRoot = join(ctx.fixtureTempDir, 'brw11-dirs');
  await mkdir(dirRoot, { recursive: true });
  for (let index = 0; index < 55; index += 1) {
    await mkdir(join(dirRoot, `m-${String(index).padStart(2, '0')}`), { recursive: true });
  }
  await writeFile(join(dirRoot, 'zz.txt'), 'unrelated\n');
  await withServer({ root: dirRoot, noSettings: true }, async (server) => {
    const reply = await rawRequest(server, searchPath('m-'));
    const full = parseNdjsonReply(reply, { scope: 'name', label: 'BRW-11 55 dirs' });
    const expected = Array.from({ length: 55 }, (_, index) => `m-${String(index).padStart(2, '0')}`);
    t.eq('BRW-11 all 55 directory hits stream in one ranked response without pagination, cursor or progress', [
      reply.status,
      full.hits.length,
      full.paths[0],
      full.paths[54],
      pathsOf(full),
      full.kinds.every((kind) => kind === 'dir'),
      full.items.every((item) => item.pathMatch === true && item.lineCount === 0 && item.lines.length === 0),
      full.progress,
      full.done.stop,
      full.done.scannedFiles,
    ], [200, 55, 'm-00', 'm-54', expected, true, true, [], 'complete', 1]);
    for (const legacy of ['hasMore', 'nextCursor', 'partial', '"items"', 'cursor']) {
      t.excludes(`BRW-11 the 55-directory stream carries no legacy pagination field ${legacy}`, reply.text, legacy);
    }
    // A legacy cursor parameter is ignored: the same full directory stream.
    const withCursor = parseNdjsonReply(await rawRequest(server, `${searchPath('m-')}&cursor=${enc('v2.all.51.0000000000000001')}`), { scope: 'name', label: 'BRW-11 dir cursor' });
    t.eq('BRW-11 a legacy cursor does not page directory hits (all 55 return again)', [pathsOf(withCursor).length, pathsOf(withCursor)[0], pathsOf(withCursor)[54], withCursor.done.scannedFiles], [55, 'm-00', 'm-54', 1]);
  });

  // ---------- Path-only entries stay file rows: binaries, media, archives, symlinks ----------
  const scopeRoot = join(ctx.fixtureTempDir, 'brw11-scope');
  const outside = join(ctx.fixtureTempDir, 'brw11-outside');
  await mkdir(join(scopeRoot, 'real'), { recursive: true });
  await mkdir(join(outside, 'nested'), { recursive: true });
  await writeFile(join(scopeRoot, 'real/inside.md'), 'needle inside real\n');
  await writeFile(join(scopeRoot, 'blob.bin'), Buffer.concat([Buffer.from([0, 1, 2, 3]), Buffer.from('needle inside binary')]));
  await writeFile(join(scopeRoot, 'image.png'), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('needle inside png')]));
  await writeZipFile(join(scopeRoot, 'bundle.zip'), [{ name: 'nested/secret.txt', data: 'needle inside archive\n' }]);
  await writeFile(join(outside, 'nested/secret.txt'), 'needle outside secret\n');
  await writeFile(join(outside, 'direct.md'), 'needle outside direct\n');
  await symlink(join(outside, 'direct.md'), join(scopeRoot, 'linkfile.md'));
  await symlink(outside, join(scopeRoot, 'linkdir'));
  await withServer({ root: scopeRoot, noSettings: true }, async (server) => {
    const content = parseNdjsonReply(await rawRequest(server, searchPath('needle', 'content')), { scope: 'content', label: 'BRW-11 content' });
    t.eq('BRW-11 binary/archive/media files and symlink targets never contribute content hits', [pathsOf(content), content.items[0].line, content.items[0].text, content.items[0].href, content.items[0].locate, content.done.scannedFiles], [['real/inside.md'], 1, 'needle inside real', '/real/inside.md?raw=1#L1C1-6', true, 4]);
    const binary = parseNdjsonReply(await rawRequest(server, searchPath('blob')), { scope: 'name' });
    t.eq('BRW-11 a binary file is a path-only file hit', [pathsOf(binary), binary.kinds, binary.items[0].pathMatch, binary.items[0].lineCount, binary.items[0].lines.length], [['blob.bin'], ['file'], true, 0, 0]);
    const image = parseNdjsonReply(await rawRequest(server, searchPath('image')), { scope: 'name' });
    t.eq('BRW-11 a media file is a path-only file hit', [pathsOf(image), image.kinds, image.items[0].lineCount, image.items[0].lines.length], [['image.png'], ['file'], 0, 0]);
    const archive = parseNdjsonReply(await rawRequest(server, searchPath('bundle')), { scope: 'name' });
    t.eq('BRW-11 an archive container is a path-only file hit and its entries are not searched', [pathsOf(archive), archive.kinds, archive.items[0].lineCount, archive.items[0].lines.length, pathsOf(content).includes('bundle.zip')], [['bundle.zip'], ['file'], 0, 0, false]);
    const links = parseNdjsonReply(await rawRequest(server, searchPath('link')), { scope: 'name' });
    t.eq('BRW-11 symlinked files and directories are path-only file rows, not directory hits', [pathsOf(links), links.kinds, links.items.every((item) => item.lineCount === 0 && item.lines.length === 0)], [['linkdir', 'linkfile.md'], ['file', 'file'], true]);
    const insideName = parseNdjsonReply(await rawRequest(server, searchPath('inside')), { scope: 'name' });
    t.eq('BRW-11 a symlinked directory is not traversed for names: the real file is a path-only row', [pathsOf(insideName), insideName.kinds, insideName.items[0].lineCount, insideName.items[0].lines.length], [['real/inside.md'], ['file'], 0, 0]);
    const insideContent = parseNdjsonReply(await rawRequest(server, searchPath('inside', 'content')), { scope: 'content' });
    t.eq('BRW-11 a symlinked directory is not traversed for content either', [pathsOf(insideContent), insideContent.items[0].line, insideContent.items[0].text], [['real/inside.md'], 1, 'needle inside real']);
  });
}
