// ARC-02: nested depth limits, lazy expansion and depth-limit page notices.
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freePort, withServer } from '../../support/harness.mjs';
import { docRequest, rawFetch, rawRequest, zipNames } from './_browse-helpers.mjs';

function rowLink(html, href) {
  const start = html.indexOf(`<a class="nm" href="${href}"`);
  if (start < 0) return '';
  return html.slice(start, html.indexOf('>', start) + 1);
}

export async function arc02(t, ctx) {
  const root = ctx.fixtureRoot;
  const binary = ctx.binary;

  // Depth flag is range-checked by the CLI before any server starts.
  const cliConfig = await mkdtemp(join(tmpdir(), 'mirador-arc02-cli-'));
  try {
    for (const bad of ['0', '6']) {
      const run = spawnSync(
        binary,
        ['run', 'bad-depth', '--root', root, '--host', '127.0.0.1', '--port', String(await freePort()), '--archive-max-depth', bad],
        { env: { ...process.env, MIRADOR_CONFIG_DIR: cliConfig }, encoding: 'utf8', timeout: 8000 },
      );
      t.eq(`--archive-max-depth ${bad} is rejected`, run.status !== 0, true);
      t.includes(`--archive-max-depth ${bad} error names the flag`, `${run.stderr}${run.stdout}`, '--archive-max-depth');
    }
  } finally {
    await rm(cliConfig, { recursive: true, force: true }).catch(() => {});
  }

  // Default depth 2: outer + one nested layer, third archive is a plain file.
  await withServer({ root, noSettings: true }, async (server) => {
    const outer = await rawFetch(`${server.url}/nested.zip/`);
    t.eq('default depth outer root status', outer.status, 200);
    t.includes('outer archive row enters the nested layer', rowLink(outer.text, '/nested.zip/inner.zip'), 'data-loading-scene="extract"');
    t.excludes('outer root below the limit has no depth notice', outer.text, 'archive-depth-notice');
    const outerMd = await docRequest(`${server.url}/nested.zip/outer.md`);
    t.includes('outer Markdown link rewrites into the nested archive', outerMd.text, 'href="/nested.zip/inner.zip/note.md"');

    const narrow = await docRequest(`${server.url}/nested.zip/inner.zip`);
    t.eq('nested container without slash redirects', [narrow.status, narrow.headers.get('location')], [301, '/nested.zip/inner.zip/']);
    const innerDownload = await rawFetch(`${server.url}/nested.zip/inner.zip?download=1`);
    t.includes('nested container download filename', innerDownload.headers.get('content-disposition') || '', 'inner.zip');
    t.eq('nested container download bytes', innerDownload.buffer.subarray(0, 2).toString('latin1'), 'PK');

    const inner = await rawFetch(`${server.url}/nested.zip/inner.zip/`);
    t.eq('nested layer root status', inner.status, 200);
    for (const needle of [
      'note.md', 'href="/nested.zip/inner.zip/docs/"', 'href="/nested.zip/"',
      'class="current">inner.zip', 'href="/nested.zip/inner.zip?download=1"',
      'archive-depth-notice', '已达到压缩包最大嵌套层数（2 层）；此目录中的压缩包按普通文件提供下载。',
      '已达到最深嵌套层', 'archive-notices-count" aria-hidden="true">1<',
    ]) {
      t.includes(`nested layer page has ${needle}`, inner.text, needle);
    }
    t.eq('nested archive row at the limit has no extract scene', rowLink(inner.text, '/nested.zip/inner.zip/deep.zip').includes('data-loading-scene'), false);
    t.includes('regular nested entry keeps the extract scene', rowLink(inner.text, '/nested.zip/inner.zip/note.md'), 'data-loading-scene="extract"');

    const innerMd = await docRequest(`${server.url}/nested.zip/inner.zip/note.md`);
    t.includes('nested Markdown renders', innerMd.text, '<article');
    t.includes('nested Markdown content', innerMd.text, 'Inner note');
    t.includes('nested Markdown image rewrite', innerMd.text, 'src="/nested.zip/inner.zip/pic.png"');
    t.includes('nested Markdown link to a deeper archive', innerMd.text, 'href="/nested.zip/inner.zip/deep.zip/deep.md"');
    t.includes('nested Markdown sibling link', innerMd.text, 'href="/nested.zip/inner.zip/docs/sub/b.md"');
    t.includes('nested Markdown breadcrumb keeps the outer archive', innerMd.text, 'href="/nested.zip/"');
    t.includes('nested Markdown breadcrumb keeps the inner archive', innerMd.text, 'href="/nested.zip/inner.zip/"');

    const image = await rawFetch(`${server.url}/nested.zip/inner.zip/pic.png`);
    t.eq('nested media image', [image.status, image.headers.get('content-type')], [200, 'image/png']);
    const nestedHtml = await rawFetch(`${server.url}/nested.zip/inner.zip/page.html`);
    t.eq('nested HTML raw', [nestedHtml.status, nestedHtml.headers.get('content-type')], [200, 'text/html']);
    t.includes('nested HTML content', nestedHtml.text, '<h1>Nested HTML</h1>');
    const nestedCss = await rawFetch(`${server.url}/nested.zip/inner.zip/style.css`, { headers: { 'sec-fetch-dest': 'style' } });
    t.eq('nested CSS subresource remains raw', nestedCss.text, 'body { color: blue; }\n');

    const docs = await rawFetch(`${server.url}/nested.zip/inner.zip/docs/`);
    t.eq('nested directory status', docs.status, 200);
    t.includes('nested directory lists its subdir', docs.text, 'href="/nested.zip/inner.zip/docs/sub/"');
    t.includes('nested directory folder zip link', docs.text, 'href="/nested.zip/inner.zip/docs/sub/?download=zip"');
    const nestedZip = await rawFetch(`${server.url}/nested.zip/inner.zip/docs/?download=zip`);
    t.includes('nested folder zip filename', nestedZip.headers.get('content-disposition') || '', 'docs.zip');
    for (const entry of ['docs/a.md', 'docs/pic.png', 'docs/sub/b.md']) {
      t.eq(`nested folder zip contains ${entry}`, zipNames(nestedZip.buffer).includes(entry), true);
    }

    // Boundary: third archive is an ordinary inline ZIP with no children.
    const boundary = await rawFetch(`${server.url}/nested.zip/inner.zip/deep.zip`);
    t.eq('depth-limited archive is an ordinary file', [boundary.status, boundary.headers.get('content-type'), boundary.headers.get('content-disposition')], [200, 'application/zip', null]);
    t.eq('depth-limited archive bytes', boundary.buffer.subarray(0, 2).toString('latin1'), 'PK');
    const boundaryDownload = await rawFetch(`${server.url}/nested.zip/inner.zip/deep.zip?download=1`);
    t.includes('depth-limited archive still downloads', boundaryDownload.headers.get('content-disposition') || '', 'filename="deep.zip"');
    for (const uri of ['/nested.zip/inner.zip/deep.zip/', '/nested.zip/inner.zip/deep.zip/deep.md']) {
      t.eq(`depth limit rejects ${uri}`, (await rawFetch(`${server.url}${uri}`)).status, 404);
    }

    // Path traversal is rejected before any lookup.
    for (const uri of [
      '/nested.zip/inner.zip/../outer.md',
      '/nested.zip/inner.zip/docs/../../note.md',
      '/nested.zip/inner.zip/%2e%2e/outer.md',
      '/nested.zip/../nested-tar.zip/',
    ]) {
      const res = await rawRequest(server.port, uri);
      t.eq(`nested traversal ${uri} is 400`, res.status, 400);
    }

    // Other nested directions and lazy/failure boundaries.
    for (const [uri, needle, sourceShell] of [
      ['/nested-tar.zip/inner.tar.gz/inside.md', 'Tar inside', false],
      ['/nested-tar.zip/inner.tar.gz/sub/x.md', 'Tar sub', false],
      ['/sample.tar/inner.zip/inner.txt', 'inner', true],
    ]) {
      const res = await docRequest(`${server.url}${uri}`);
      t.eq(`nested direction ${uri} status`, res.status, 200);
      t.includes(`nested direction ${uri} content`, res.text, needle);
      if (sourceShell) t.includes(`nested direction ${uri} renders as source`, res.text, 'class="source-wrap"');
    }
    const lazyRoot = await rawFetch(`${server.url}/lazy-broken.zip/`);
    t.eq('lazy outer root lists a broken inner archive', lazyRoot.status, 200);
    t.includes('lazy outer lists good.md', lazyRoot.text, 'good.md');
    const lazyBad = await rawFetch(`${server.url}/lazy-broken.zip/bad.zip/`);
    t.eq('lazy broken inner archive fails only when entered', lazyBad.status, 400);
    t.includes('lazy broken error is classified corrupt', lazyBad.text, '压缩包已损坏或不完整');
    t.excludes('lazy broken error hides raw decoder text', lazyBad.text, 'ZIP 格式错误');
    const lazyGood = await rawFetch(`${server.url}/lazy-broken.zip/inner.zip/inner.txt`);
    t.eq('lazy valid inner archive still works', lazyGood.status, 200);
    t.includes('lazy valid inner content', lazyGood.text, 'lazy inner');
    t.eq('lazy outer root remains usable after inner failure', (await rawFetch(`${server.url}/lazy-broken.zip/`)).status, 200);

    // Per-layer budget, safety, link policy and password prompts.
    t.eq('outer archive before a nested budget failure still previews', (await rawFetch(`${server.url}/nested-budget.zip/`)).status, 200);
    const budget = await rawFetch(`${server.url}/nested-budget.zip/big.tar/`);
    t.eq('nested layer keeps the single-entry budget', budget.status, 413);
    t.includes('nested budget error keeps the concrete size', budget.text, '压缩包单个条目超过 100 MB 上限');
    t.includes('nested budget error keeps the back action', budget.text, 'data-history-back');
    const evilOuter = await rawFetch(`${server.url}/evil-nested.zip/`);
    t.eq('outer archive with an escaping inner still previews', evilOuter.status, 200);
    t.includes('outer lists the escaping inner archive', evilOuter.text, 'inner-evil.zip');
    const evilInner = await rawFetch(`${server.url}/evil-nested.zip/inner-evil.zip/`);
    t.eq('inner traversal archive rejected', evilInner.status, 400);
    t.includes('inner traversal error explains the escape', evilInner.text, '越界路径');

    // Out-of-root links in nested layers are skipped and counted; the skip
    // notice aggregates across layers and never reads a host path.
    const linksRoot = await rawFetch(`${server.url}/nested-links.zip/`);
    t.includes('nested outer skip notice counts the escaping link', linksRoot.text, '已跳过 1 个无法处理的文件（链接文件 1）');
    t.excludes('nested outer page has no link hint', linksRoot.text, 'archive-link-notice');
    const linksInner = await rawFetch(`${server.url}/nested-links.zip/inner-links.zip/`);
    t.includes('nested skip notice aggregates layers', linksInner.text, '已跳过 3 个无法处理的文件（链接文件 2、特殊文件 1）；其余内容可正常预览。');
    t.excludes('nested inner page has no link hint', linksInner.text, '链接文件已按信任模式处理');
    for (const uri of ['/nested-links.zip/outer-link', '/nested-links.zip/inner-links.zip/leak', '/nested-links.zip/inner-links.zip/pipe']) {
      t.eq(`nested skipped ${uri} is 404`, (await rawFetch(`${server.url}${uri}`)).status, 404);
    }
    const innerOk = await rawFetch(`${server.url}/nested-links.zip/inner-links.zip/ok.md`);
    t.eq('nested regular entry still renders', [innerOk.status, innerOk.text.includes('Safe inner entry')], [200, true]);

    const plainOuter = await rawFetch(`${server.url}/plain-outer-encrypted.zip/`);
    t.eq('plain outer archive lists without a prompt', [plainOuter.status, plainOuter.text.includes('archive-unlock-dialog')], [200, false]);
    t.includes('plain outer lists its inner archive', plainOuter.text, 'inner.zip');
    const plainInner = await rawFetch(`${server.url}/plain-outer-encrypted.zip/inner.zip/`);
    t.includes('encrypted inner layer prompts only when entered', plainInner.text, 'id="archive-unlock-layer">inner.zip<');
    t.includes('encrypted inner prompt cancels to the outer root', plainInner.text, 'data-archive-cancel="/plain-outer-encrypted.zip/"');
    t.excludes('encrypted inner prompt leaks no entries', plainInner.text, 'inner.md');
    t.eq('plain outer root still needs no password', (await rawFetch(`${server.url}/plain-outer-encrypted.zip/`)).status, 200);

    // Search scope fallback (virtual dirs are not search scopes).
    const stale = await docRequest(`${server.url}/search?__mirador=search&q=Inner%20note&dir=nested.zip%2Finner.zip`);
    t.eq('stale archive search scope redirects', stale.status, 302);
    t.eq('stale archive search scope drops dir', stale.headers.get('location'), '/search?__mirador=search&q=Inner%20note');
    const archivedDir = await rawFetch(`${server.url}/nested.zip/inner.zip/`);
    t.excludes('archive directory page has no virtual dir search input', archivedDir.text, 'name="dir"');
    t.includes('archive directory search opens global scope', archivedDir.text, 'id="search-open" href="/search?__mirador=search"');

    // Browser: nested navigation, depth notice and relative image rendering.
    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/nested.zip/`);
      await page.waitFor(`document.querySelector('.dir-row[data-file="inner.zip"] a.nm') !== null`, 3000);
      await page.evaluate(`document.querySelector('.dir-row[data-file="inner.zip"] a.nm').click()`);
      t.eq('browser opens the nested layer root', await page.waitFor(`location.pathname === '/nested.zip/inner.zip/' && document.readyState === 'complete'`, 6000), true);
      const nestedPage = await page.evaluate(`({
        depthNotice: document.querySelector('.archive-depth-notice .archive-notice-body')?.textContent || '',
        deepLink: document.querySelector('.dir-row[data-file="deep.zip"] a.nm')?.getAttribute('data-loading-scene') ?? null,
        noteScene: document.querySelector('.dir-row[data-file="note.md"] a.nm')?.getAttribute('data-loading-scene') || '',
      })`);
      t.includes('browser nested page shows the depth notice', nestedPage.depthNotice, '已达到压缩包最大嵌套层数（2 层）');
      t.eq('browser depth-limited archive row has no extract scene', nestedPage.deepLink, null);
      t.eq('browser regular file row keeps the extract scene', nestedPage.noteScene, 'extract');
      await page.evaluate(`document.querySelector('.dir-row[data-file="note.md"] a.nm').click()`);
      t.eq('browser opens the nested Markdown entry', await page.waitFor(`location.pathname === '/nested.zip/inner.zip/note.md' && document.querySelector('article') !== null`, 6000), true);
      t.eq('browser nested Markdown loads its relative image', await page.waitFor(`(() => { const img = document.querySelector('article img'); return !!img && img.getAttribute('src') === '/nested.zip/inner.zip/pic.png' && img.complete && img.naturalWidth > 0; })()`, 5000), true);
      const crumbs = await page.evaluate(`Array.from(document.querySelectorAll('.crumbs a')).map((a) => a.getAttribute('href'))`);
      t.eq('browser nested Markdown breadcrumb chain', crumbs, ['/', '/nested.zip/', '/nested.zip/inner.zip/']);
    });
  });

  // Depth 1, 3, 4 and 5: only the boundary moves.
  for (const [depth, checks] of [
    [1, async (server) => {
      const inner = await rawFetch(`${server.url}/nested.zip/inner.zip`);
      t.eq('depth 1 keeps inner.zip as an ordinary file', [inner.status, inner.headers.get('content-type'), inner.headers.get('content-disposition')], [200, 'application/zip', null]);
      t.eq('depth 1 blocks the nested root', (await rawFetch(`${server.url}/nested.zip/inner.zip/`)).status, 404);
      t.eq('depth 1 blocks nested entries', (await rawFetch(`${server.url}/nested.zip/inner.zip/note.md`)).status, 404);
      const outer = await rawFetch(`${server.url}/nested.zip/`);
      t.includes('depth 1 explains the limit on the outer root', outer.text, '已达到压缩包最大嵌套层数（1 层）');
      t.eq('depth 1 archive row has no extract scene', rowLink(outer.text, '/nested.zip/inner.zip').includes('data-loading-scene'), false);
    }],
    [3, async (server) => {
      const root3 = await rawFetch(`${server.url}/nested.zip/inner.zip/deep.zip/`);
      t.eq('depth 3 opens the third layer', root3.status, 200);
      t.includes('depth 3 lists the next boundary archive', root3.text, 'deeper.zip');
      t.includes('depth 3 explains the boundary', root3.text, '已达到压缩包最大嵌套层数（3 层）');
      const deepMd = await docRequest(`${server.url}/nested.zip/inner.zip/deep.zip/deep.md`);
      t.eq('depth 3 renders deep Markdown', deepMd.status, 200);
      t.includes('depth 3 deep Markdown content', deepMd.text, 'Deep markdown');
      t.includes('depth 3 parent link returns to the inner layer', deepMd.text, 'href="/nested.zip/inner.zip/note.md"');
      const boundary = await rawFetch(`${server.url}/nested.zip/inner.zip/deep.zip/deeper.zip`);
      t.eq('depth 3 boundary is an ordinary zip', [boundary.status, boundary.headers.get('content-type')], [200, 'application/zip']);
      t.eq('depth 3 blocks the fourth layer', (await rawFetch(`${server.url}/nested.zip/inner.zip/deep.zip/deeper.zip/deeper.md`)).status, 404);
    }],
    [4, async (server) => {
      const root4 = await rawFetch(`${server.url}/nested.zip/inner.zip/deep.zip/deeper.zip/`);
      t.eq('depth 4 opens the fourth layer', root4.status, 200);
      t.includes('depth 4 lists the boundary archive', root4.text, 'deepest.zip');
      t.includes('depth 4 explains the boundary', root4.text, '已达到压缩包最大嵌套层数（4 层）');
      const deeperMd = await docRequest(`${server.url}/nested.zip/inner.zip/deep.zip/deeper.zip/deeper.md`);
      t.eq('depth 4 renders the fourth-layer Markdown', deeperMd.status, 200);
      t.includes('depth 4 deeper Markdown content', deeperMd.text, 'Deeper markdown');
      const boundary = await rawFetch(`${server.url}/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip`);
      t.eq('depth 4 boundary is an ordinary zip', [boundary.status, boundary.headers.get('content-type')], [200, 'application/zip']);
      t.eq('depth 4 blocks the fifth layer', (await rawFetch(`${server.url}/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/deepest.md`)).status, 404);
    }],
    [5, async (server) => {
      const root5 = await rawFetch(`${server.url}/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/`);
      t.eq('depth 5 opens the fifth layer', root5.status, 200);
      t.includes('depth 5 lists the boundary archive', root5.text, 'beyond.zip');
      t.includes('depth 5 explains the boundary', root5.text, '已达到压缩包最大嵌套层数（5 层）');
      const deepestMd = await docRequest(`${server.url}/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/deepest.md`);
      t.eq('depth 5 renders the deepest Markdown', [deepestMd.status, deepestMd.text.includes('Deepest markdown')], [200, true]);
      const boundary = await rawFetch(`${server.url}/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/beyond.zip`);
      t.eq('depth 5 boundary is an ordinary zip', [boundary.status, boundary.headers.get('content-type')], [200, 'application/zip']);
      t.eq('depth 5 blocks the sixth layer', (await rawFetch(`${server.url}/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/beyond.zip/beyond.md`)).status, 404);
      const notAtLimit = await rawFetch(`${server.url}/nested.zip/inner.zip/`);
      t.excludes('depth 5 layer 2 has no depth notice', notAtLimit.text, 'archive-depth-notice');
    }],
  ]) {
    await withServer({ root, noSettings: true, extraArgs: ['--archive-max-depth', String(depth)] }, async (server) => {
      await checks(server);
    });
  }
}
