// SCH-02: current-directory priority, sorting and grouping.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import { search, fetchText, writeZip, pageForm, topbarForm } from './_query-helpers.mjs';

const GLOBAL_ORDER = [
  'rankneedle-folder/',
  'scope/rankneedle-dir/',
  'zzz-rankneedle-folder/',
  'both-rankneedle.md',
  'rankneedle-name.md',
  'rankneedle-name.txt',
  'scope/scope-rankneedle.txt',
  'rankneedle-blob.bin',
  'alpha-content.md',
  'Beta-content.md',
  'scope/content-scope.md',
  'Zeta-content.md',
  'content-only.txt',
];

const SCOPED_ORDER = [
  'scope/rankneedle-dir/',
  'scope/scope-rankneedle.txt',
  'scope/content-scope.md',
  'rankneedle-folder/',
  'zzz-rankneedle-folder/',
  'both-rankneedle.md',
  'rankneedle-name.md',
  'rankneedle-name.txt',
  'rankneedle-blob.bin',
  'alpha-content.md',
  'Beta-content.md',
  'Zeta-content.md',
  'content-only.txt',
];

export async function run(t, ctx) {
  const root = ctx.fixtureRoot;
  await writeZip(join(root, 'sample.zip'), [['docs/a.md', 'rankneedle inner\n']]);

  await withServer({ root, unitName: 'search-02' }, async (server) => {
    const page = await search(server, { q: 'rankneedle' });
    t.eq('SCH-02 full order: folders, basename hits by kind, then content by kind/path', JSON.stringify(page.names) === JSON.stringify(GLOBAL_ORDER), true, JSON.stringify(page.names));
    t.eq('SCH-02 exact counts include folders and all name/content hits', JSON.stringify(page.meta.labels) === JSON.stringify(['10 个文件', '3 个文件夹', '15 条结果']) && page.meta.exact === '1', true, JSON.stringify(page.meta));
    const shape = page.groups.map((group) => `${group.kind}/${group.match}/${group.hitsCount}`);
    t.eq('SCH-02 group kinds and match tiers are explicit in data attributes', JSON.stringify(shape) === JSON.stringify([
      'folder/folder/1', 'folder/folder/1', 'folder/folder/1',
      'doc/name/3', 'doc/name/1', 'text/name/1', 'text/name/1', 'file/name/1',
      'doc/content/1', 'doc/content/1', 'doc/content/1', 'doc/content/1', 'text/content/1',
    ]), true, JSON.stringify(shape));
    t.eq('SCH-02 name+content hit stays in the basename tier with combined count', page.groups[3].count === '3 条结果' && page.groups[3].hits.map((hit) => hit.href).join('|') === '/both-rankneedle.md#L1|/both-rankneedle.md#L2', true);
    t.eq('SCH-02 folder groups have no hit rows and link to the directory', page.groups[0].hits.length === 0 && page.groups[0].href === '/rankneedle-folder/' && page.groups[0].scene === 'generic' && page.groups[0].aria === '打开 rankneedle-folder/', true);
    t.eq('SCH-02 no folder badge when a query has no folder results', (await search(server, { q: 'pathneedle' })).meta.labels.join('|') === '5 个文件|5 条结果', true);

    const scoped = await search(server, { q: 'rankneedle', dir: 'scope' });
    t.eq('SCH-02 scoped order puts all in-scope groups before globals', JSON.stringify(scoped.names) === JSON.stringify(SCOPED_ORDER), true, JSON.stringify(scoped.names));
    t.eq('SCH-02 scope is priority not filter: counts match the global scan', JSON.stringify(scoped.meta.labels) === JSON.stringify(page.meta.labels) && scoped.groups.length === page.groups.length, true);
    t.eq('SCH-02 in-scope folder/name/content tiers outrank global folder/name hits', scoped.groups[0].kind === 'folder' && scoped.groups[1].match === 'name' && scoped.groups[2].match === 'content' && scoped.names[2] === 'scope/content-scope.md', true);
    t.eq('SCH-02 topbar and hidden input keep the normalized scope', topbarForm(scoped.html).dir === 'scope' && pageForm(scoped.html).dir === 'scope' && topbarForm(scoped.html).openHref === '/search?__mirador=search&dir=scope', true);

    // The scope directory itself never becomes a folder result.
    const selfScoped = await search(server, { q: 'scope', dir: 'scope' });
    t.eq('SCH-02 scope root folder is excluded when scoped to itself', JSON.stringify(selfScoped.names) === JSON.stringify(['scope/content-scope.md', 'scope/scope-rankneedle.txt']), true, JSON.stringify(selfScoped.names));
    const globalScope = await search(server, { q: 'scope' });
    t.eq('SCH-02 same query without dir includes the folder result', JSON.stringify(globalScope.names) === JSON.stringify(['scope/', 'scope/content-scope.md', 'scope/scope-rankneedle.txt']), true, JSON.stringify(globalScope.names));

    const twin = await search(server, { q: 'twin' });
    t.eq('SCH-02 same-name folder sorts before the file basename', JSON.stringify(twin.names) === JSON.stringify(['twin/', 'twin.md']) && twin.groups[0].kind === 'folder' && twin.groups[0].hits.length === 0, true);
    t.eq('SCH-02 same-name file keeps name+content rows and count', twin.groups[1].match === 'name' && twin.groups[1].hitsCount === 2 && twin.groups[1].count === '2 条结果' && twin.groups[1].hits[0].href === '/twin.md#L1', true);
    t.eq('SCH-02 twin counts include folder and both file hits', JSON.stringify(twin.meta.labels) === JSON.stringify(['1 个文件', '1 个文件夹', '3 条结果']), true);

    const nested = await search(server, { q: 'nested' });
    t.eq('SCH-02 ancestor directory name yields only the folder result', JSON.stringify(nested.names) === JSON.stringify(['nested/']) && !nested.html.includes('child.md') && nested.groups[0].hits.length === 0, true);
    const child = await search(server, { q: 'child' });
    t.eq('SCH-02 file matches by its own basename and content', JSON.stringify(child.names) === JSON.stringify(['nested/child.md']) && child.groups[0].match === 'name' && child.groups[0].hitsCount === 3, true, JSON.stringify(child.groups[0]));

    const pathNeedle = await search(server, { q: 'pathneedle' });
    t.eq('SCH-02 path sort is case-insensitive and UTF-8 ordered', JSON.stringify(pathNeedle.names) === JSON.stringify([
      'apathneedle.md', 'Bpathneedle.md', 'Zpathneedle.md', '中文pathneedle.md', '阿pathneedle.md',
    ]), true, JSON.stringify(pathNeedle.names));
    const upper = await search(server, { q: 'RANKNEEDLE' });
    t.eq('SCH-02 query case does not change ordering', JSON.stringify(upper.names) === JSON.stringify(GLOBAL_ORDER), true);
    const again = await search(server, { q: 'rankneedle' });
    t.eq('SCH-02 ordering is stable across identical requests', JSON.stringify(again.groups.map((group) => [group.name, group.kind, group.match, group.hitsCount])) === JSON.stringify(page.groups.map((group) => [group.name, group.kind, group.match, group.hitsCount])), true);

    // Archive virtual paths: inner entries are not indexed and never a scope.
    const inner = await search(server, { q: 'inner' });
    t.eq('SCH-02 archive inner content is not searched', inner.groups.length === 0, true);
    const zip = await search(server, { q: 'sample' });
    t.eq('SCH-02 archive container appears as a File name hit with extract scene', zip.names.join('|') === 'sample.zip' && zip.groups[0].kind === 'file' && zip.groups[0].scene === 'extract', true);
    for (const dir of ['sample.zip', 'sample.zip/docs', 'sample.zip/docs/a.md']) {
      const stale = await search(server, { q: 'rankneedle', dir, raw: true });
      t.eq(`SCH-02 archive scope ${dir} redirects to canonical global search`, stale.status === 302 && stale.headers.get('location') === '/search?__mirador=search&q=rankneedle', true, `${stale.status} ${stale.headers.get('location')}`);
    }
    const archiveDir = await fetchText(`${server.url}/sample.zip/docs/`);
    t.eq('SCH-02 archive virtual directory topbar search has no dir', archiveDir.status === 200 && topbarForm(archiveDir.text).dir === null && topbarForm(archiveDir.text).openHref === '/search?__mirador=search', true);
    const canonical = await search(server, { q: 'rankneedle' });
    t.eq('SCH-02 canonical fallback renders global results without dir input', pageForm(canonical.html).dir === null && canonical.names.includes('rankneedle-folder/') && !canonical.names.some((name) => name.includes('sample.zip')), true);
  });

  // ---------- content search plugin off ----------
  const offUnit = 'search-02-off';
  await withServer({
    root,
    unitName: offUnit,
    setupConfig: async (configDir) => {
      await mkdir(join(configDir, 'instances', offUnit), { recursive: true });
      await writeFile(join(configDir, 'instances', offUnit, 'settings.toml'), '[plugins]\next-search-content = false\n');
    },
  }, async (server) => {
    const page = await search(server, { q: 'rankneedle' });
    t.eq('SCH-02 content plugin off drops content-only tiers and reclassifies files', JSON.stringify(page.names) === JSON.stringify([
      'rankneedle-folder/', 'scope/rankneedle-dir/', 'zzz-rankneedle-folder/',
      'both-rankneedle.md', 'rankneedle-blob.bin', 'rankneedle-name.md', 'rankneedle-name.txt', 'scope/scope-rankneedle.txt',
    ]), true, JSON.stringify(page.names));
    t.eq('SCH-02 content plugin off counts only folder and name groups', JSON.stringify(page.meta.labels) === JSON.stringify(['5 个文件', '3 个文件夹', '8 条结果']) && page.meta.exact === '1', true, JSON.stringify(page.meta));
    t.eq('SCH-02 content plugin off gives every non-folder group File kind with one name hit', page.groups.slice(3).every((group) => group.kind === 'file' && group.match === 'name' && group.hitsCount === 1 && group.hits.length === 0), true);
    t.eq('SCH-02 content plugin off hides content-only basenames/results', !page.names.some((name) => name.includes('content')), true);
    t.eq('SCH-02 content plugin off swaps placeholders to filename-only', pageForm(page.html).placeholder === '搜索文件名' && topbarForm(page.html).placeholder === '搜索文件名', true);
  });
}
