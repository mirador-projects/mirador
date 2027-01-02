// ARC-04: link/special entries and the archive-root containment boundary.
import { fetchText, withServer } from '../../support/harness.mjs';
import { rawFetch, zipNames, IS_WINDOWS } from './_browse-helpers.mjs';

const SKIP_NOTICES = (windows) => [
  ['links.tar.gz', '已跳过 5 个无法处理的文件（链接文件 2、特殊文件 3）；其余内容可正常预览。', ['link-sym', 'escape-link', 'pipe', 'dev-null', 'block-dev']],
  ['links.tar.xz', '已跳过 5 个无法处理的文件（链接文件 2、特殊文件 3）；其余内容可正常预览。', ['link-sym', 'escape-link', 'pipe', 'dev-null', 'block-dev']],
  ['links.zip', '已跳过 5 个无法处理的文件（链接文件 2、特殊文件 3）；其余内容可正常预览。', ['link-sym', 'escape-link', 'pipe', 'dev-null', 'block-dev']],
  ['links.7z', '已跳过 3 个无法处理的文件（链接文件 2、特殊文件 1）；其余内容可正常预览。', ['leak', 'escape-link', 'pipe']],
  ['trusted-links.tar.gz', windows ? '已跳过 9 个无法处理的文件（链接文件 6、特殊文件 3）；其余内容可正常预览。' : '已跳过 6 个无法处理的文件（链接文件 3、特殊文件 3）；其余内容可正常预览。', ['host-link', 'escape-link', 'missing-hard', 'pipe', 'dev-null', 'block-dev']],
  ['trusted-links.tar.xz', windows ? '已跳过 9 个无法处理的文件（链接文件 6、特殊文件 3）；其余内容可正常预览。' : '已跳过 6 个无法处理的文件（链接文件 3、特殊文件 3）；其余内容可正常预览。', ['host-link', 'escape-link', 'missing-hard', 'pipe', 'dev-null', 'block-dev']],
  ['trusted-links.zip', windows ? '已跳过 8 个无法处理的文件（链接文件 4、特殊文件 4）；其余内容可正常预览。' : '已跳过 6 个无法处理的文件（链接文件 2、特殊文件 4）；其余内容可正常预览。', ['host-link', 'escape-link', 'pipe', 'dev-null', 'block-dev', 'socket']],
  ['trusted-links.7z', windows ? '已跳过 5 个无法处理的文件（链接文件 4、特殊文件 1）；其余内容可正常预览。' : '已跳过 3 个无法处理的文件（链接文件 2、特殊文件 1）；其余内容可正常预览。', ['host-link', 'escape-link', 'pipe']],
];

export async function arc04(t, ctx) {
  const root = ctx.fixtureRoot;

  // One unified policy for every root: relative targets that normalize inside
  // the archive root materialize; absolute/escaping targets and specials are
  // skipped and counted. No Trust/Skip switch and no host reads remain.
  await withServer({ root, noSettings: true }, async (server) => {
    for (const [name, notice, skippedPaths] of SKIP_NOTICES(IS_WINDOWS)) {
      const page = await rawFetch(`${server.url}/${name}/`);
      t.eq(`unified ${name} previews`, page.status, 200);
      t.includes(`unified ${name} skip notice`, page.text, notice);
      t.includes(`unified ${name} uses the archive notice class`, page.text, 'class="archive-notice"');
      t.excludes(`unified ${name} has no link-notice class`, page.text, 'archive-link-notice');
      t.excludes(`unified ${name} has no trust hint`, page.text, '链接文件已按信任模式处理');
      t.excludes(`unified ${name} never exposes a host path`, page.text, '/etc/passwd');
      const ok = await rawFetch(`${server.url}/${name}/docs/ok.md`);
      t.eq(`unified ${name} keeps regular entries`, [ok.status, ok.text.includes('Safe entry')], [200, true]);
      for (const absent of skippedPaths) {
        t.eq(`unified ${name} skips ${absent}`, (await rawFetch(`${server.url}/${name}/${absent}`)).status, 404);
      }
    }

    // In-root hardlinks are ordinary files and stay readable in every container.
    for (const [name, path] of [
      ['links.tar.gz', 'link-hard'],
      ['links.tar.xz', 'link-hard'],
      ['trusted-links.tar.gz', 'hard-copy.md'],
      ['trusted-links.tar.xz', 'hard-copy.md'],
    ]) {
      const hard = await fetchText(`${server.url}/${name}/${path}`);
      t.eq(`in-root hardlink ${name}/${path} is readable`, [hard.status, hard.text.includes('Safe entry')], [200, true]);
    }

    // Folder-zip preflight lists only links materialized in the extraction cache;
    // links/specials rejected during extraction are never repeated as skipped.
    const linksCheck = await rawFetch(`${server.url}/links.tar.gz/?download=zip&check=1`);
    t.eq('folder-zip check does not repeat extraction-skipped links', { status: linksCheck.status, body: JSON.parse(linksCheck.text) }, { status: 200, body: { skipped: [] } });

    if (!IS_WINDOWS) {
      // In-root relative and directory symlinks render and browse through the
      // virtual prefix in every container.
      for (const name of ['trusted-links.tar.gz', 'trusted-links.tar.xz', 'trusted-links.zip', 'trusted-links.7z']) {
        const alias = await fetchText(`${server.url}/${name}/alias.md`);
        t.eq(`${name} relative symlink renders Markdown`, [alias.status, alias.text.includes('Safe entry')], [200, true]);
        const sub = await rawFetch(`${server.url}/${name}/docs/sub-link/`);
        t.eq(`${name} directory symlink lists its target`, [sub.status, sub.text.includes('x.md')], [200, true]);
        const subEntry = await rawFetch(`${server.url}/${name}/docs/sub-link/x.md`);
        t.eq(`${name} directory symlink entry reads through`, [subEntry.status, subEntry.text.includes('Sub entry')], [200, true]);
      }
      for (const name of ['trusted-links.tar.gz', 'trusted-links.tar.xz']) {
        const relMd = await fetchText(`${server.url}/${name}/docs/rel.md`);
        t.eq(`${name} sibling-relative symlink reads its target`, [relMd.status, relMd.text.includes('Safe entry')], [200, true]);
      }

      // Preflight lists the materialized links (files and directory links,
      // sorted, relative to the selected folder, no trailing slash) and the
      // folder-zip path still skips exactly those entries.
      for (const [name, expected] of [
        ['trusted-links.tar.gz', [{ path: 'alias.md', reason: '链接文件' }, { path: 'docs/rel.md', reason: '链接文件' }, { path: 'docs/sub-link', reason: '链接文件' }]],
        ['trusted-links.tar.xz', [{ path: 'alias.md', reason: '链接文件' }, { path: 'docs/rel.md', reason: '链接文件' }, { path: 'docs/sub-link', reason: '链接文件' }]],
        ['trusted-links.zip', [{ path: 'alias.md', reason: '链接文件' }, { path: 'docs/sub-link', reason: '链接文件' }]],
        ['trusted-links.7z', [{ path: 'alias.md', reason: '链接文件' }, { path: 'docs/sub-link', reason: '链接文件' }]],
      ]) {
        const check = await rawFetch(`${server.url}/${name}/?download=zip&check=1`);
        t.eq(`${name} folder-zip check lists only the materialized links`, { status: check.status, skipped: JSON.parse(check.text).skipped }, { status: 200, skipped: expected });
      }
      const docsCheck = await rawFetch(`${server.url}/trusted-links.tar.gz/docs/?download=zip&check=1`);
      t.eq('folder-zip check paths are relative to the archive virtual folder', { status: docsCheck.status, skipped: JSON.parse(docsCheck.text).skipped }, { status: 200, skipped: [{ path: 'rel.md', reason: '链接文件' }, { path: 'sub-link', reason: '链接文件' }] });

      // Listings use non-following metadata: directory symlinks are rows
      // without a trailing slash and the slash URL redirects.
      const listing = await rawFetch(`${server.url}/trusted-links.tar.gz/docs/`);
      t.includes('directory symlink row has no trailing slash', listing.text, 'href="/trusted-links.tar.gz/docs/sub-link"');
      const noSlash = await rawFetch(`${server.url}/trusted-links.tar.xz/docs/sub-link`);
      t.eq('directory symlink without slash redirects', [noSlash.status, noSlash.headers.get('location')], [301, '/trusted-links.tar.xz/docs/sub-link/']);

      // Nested notices: skip counts aggregate across layers; no link hint.
      const outerNotices = await rawFetch(`${server.url}/all-notices.zip/`);
      t.includes('outer notices show the skip count', outerNotices.text, '已跳过 1 个无法处理的文件（链接文件 1）');
      t.excludes('outer notices have no depth notice', outerNotices.text, 'archive-depth-notice');
      const innerNotices = await rawFetch(`${server.url}/all-notices.zip/inner.zip/`);
      t.includes('inner notices merge two items', innerNotices.text, 'archive-notices-count" aria-hidden="true">2<');
      for (const needle of [
        '已跳过部分条目',
        '已跳过 3 个无法处理的文件（链接文件 2、特殊文件 1）；其余内容可正常预览。',
        '已达到最深嵌套层',
        '已达到压缩包最大嵌套层数（2 层）；此目录中的压缩包按普通文件提供下载。',
      ]) {
        t.includes(`merged notice has ${needle}`, innerNotices.text, needle);
      }
      const skipAt = innerNotices.text.indexOf('已跳过部分条目');
      const depthAt = innerNotices.text.indexOf('已达到最深嵌套层');
      t.eq('merged notice order keeps skip before depth', skipAt >= 0 && skipAt < depthAt, true);
      t.excludes('inner notices have no link hint', innerNotices.text, 'archive-link-notice');

      // Browser: in-root link rows, Markdown through a symlink, directory
      // symlink navigation and the merged notice bubble.
      await ctx.withPage(async (page) => {
        await page.goto(`${server.url}/trusted-links.tar.gz/`);
        const rows = await page.evaluate(`({
          alias: !!document.querySelector('a.nm[href="/trusted-links.tar.gz/alias.md"]'),
          hard: !!document.querySelector('a.nm[href="/trusted-links.tar.gz/hard-copy.md"]'),
          notice: document.querySelector('.archive-notice .archive-notice-body')?.textContent || '',
          count: document.querySelector('.archive-notices-count')?.textContent || '',
          linkNotice: !!document.querySelector('.archive-link-notice'),
        })`);
        t.eq('browser archive shows in-root link rows and the hardlink', rows.alias && rows.hard, true);
        t.includes('browser archive notice names links and specials', rows.notice, '链接文件 3、特殊文件 3');
        t.eq('browser archive notice count', rows.count, '1');
        t.eq('browser archive has no link hint', rows.linkNotice, false);
        await page.evaluate(`document.querySelector('a.nm[href="/trusted-links.tar.gz/alias.md"]').click()`);
        t.eq('browser relative symlink renders Markdown in place', await page.waitFor(`location.pathname === '/trusted-links.tar.gz/alias.md' && document.querySelector('article')?.textContent.includes('Safe entry')`, 6000), true);
        await page.goto(`${server.url}/trusted-links.tar.gz/docs/`);
        await page.evaluate(`document.querySelector('a.nm[href="/trusted-links.tar.gz/docs/sub-link"]').click()`);
        t.eq('browser directory symlink navigates with the virtual prefix', await page.waitFor(`location.pathname === '/trusted-links.tar.gz/docs/sub-link/' && document.body.textContent.includes('x.md')`, 6000), true);
        await page.goto(`${server.url}/all-notices.zip/inner.zip/`);
        t.eq('browser merged notice marker lists two entries', await page.evaluate(`document.querySelectorAll('.archive-notices-panel .archive-notice').length`), 2);
        await page.evaluate(`document.querySelector('.archive-notices-trigger').click()`);
        t.eq('browser notice bubble opens on click', await page.evaluate(`document.querySelector('.archive-notices').open === true`), true);
      });
    } else {
      // Windows cannot create Unix symlinks: every link entry stays skipped.
      for (const uri of [
        '/trusted-links.tar.gz/alias.md',
        '/trusted-links.tar.gz/docs/sub-link/',
        '/trusted-links.tar.gz/docs/rel.md',
        '/trusted-links.tar.xz/alias.md',
        '/trusted-links.zip/alias.md',
        '/trusted-links.7z/alias.md',
      ]) {
        t.eq(`windows skips ${uri}`, (await rawFetch(`${server.url}${uri}`)).status, 404);
      }
      for (const name of ['trusted-links.tar.gz', 'trusted-links.tar.xz', 'trusted-links.zip', 'trusted-links.7z']) {
        const check = await rawFetch(`${server.url}/${name}/?download=zip&check=1`);
        t.eq(`windows ${name} folder-zip check has no materialized links`, [check.status, JSON.parse(check.text).skipped], [200, []]);
      }
    }

    // Cross-platform nested skip aggregation for the out-of-root fixtures.
    const nested = await rawFetch(`${server.url}/nested-links.zip/`);
    t.includes('outer nested-links notice', nested.text, '已跳过 1 个无法处理的文件（链接文件 1）');
    const nestedInner = await rawFetch(`${server.url}/nested-links.zip/inner-links.zip/`);
    t.includes('nested link notice aggregates layers', nestedInner.text, '已跳过 3 个无法处理的文件（链接文件 2、特殊文件 1）；其余内容可正常预览。');
    for (const uri of ['/nested-links.zip/outer-link', '/nested-links.zip/inner-links.zip/leak', '/nested-links.zip/inner-links.zip/pipe']) {
      t.eq(`nested skipped ${uri}`, (await rawFetch(`${server.url}${uri}`)).status, 404);
    }
    const nestedDir = await rawFetch(`${server.url}/links.tar.gz/docs/`);
    t.includes('nested directory repeats the skip notice', nestedDir.text, '已跳过 5 个无法处理的文件（链接文件 2、特殊文件 3）');

    // Folder zips skip cache symlinks but include materialized hardlinks.
    const folder = await rawFetch(`${server.url}/trusted-links.tar.gz/?download=zip`);
    t.eq('folder zip status', folder.status, 200);
    const names = zipNames(folder.buffer);
    t.eq('folder zip includes the materialized hardlink', names.includes('trusted-links.tar.gz/hard-copy.md'), true);
    for (const absent of [
      'trusted-links.tar.gz/host-link',
      'trusted-links.tar.gz/escape-link',
      'trusted-links.tar.gz/alias.md',
      'trusted-links.tar.gz/docs/sub-link',
      'trusted-links.tar.gz/docs/rel.md',
    ]) {
      t.eq(`folder zip skips link ${absent}`, names.includes(absent), false);
    }
    const linksFolder = await rawFetch(`${server.url}/links.tar.gz/?download=zip`);
    const linksNames = zipNames(linksFolder.buffer);
    t.eq('links folder zip includes the hardlink file', linksNames.includes('links.tar.gz/link-hard'), true);
    t.eq('links folder zip skips the symlink', linksNames.includes('links.tar.gz/link-sym'), false);
    t.eq('links folder zip skips the escaping link', linksNames.includes('links.tar.gz/escape-link'), false);
  });
}
