// SCH-05 (part 1): result links, line targets, highlight, search popover,
// loading scene, no-JS and mobile navigation.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  withServer, fetchText as fetchPage, installLoadingRecorder, readLoadingEvents, setNetworkLatency,
} from '../../support/harness.mjs';
import { search, pageForm, topbarForm, makeTempRoot } from './_query-helpers.mjs';

async function pressEscape(page) {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
}

async function pressEnter(page) {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
}

async function slash(page, init = '') {
  await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true${init} }))`);
}

export async function runLinksAndPopup(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, unitName: 'search-05' }, async (server) => {
    // ---------- HTTP: result structure, links, aria and loading scenes ----------
    const needle = await search(server, { q: 'needle' });
    t.eq('SCH-05 result groups link to docs/text/files with line anchors', JSON.stringify(needle.names) === JSON.stringify([
      'A&B #tag.md', 'doc.md', '结果 目录/inside.md', 'code.rs', 'manual.html', 'manual.xhtml', 'plain.txt',
    ]) && JSON.stringify(needle.meta.labels) === JSON.stringify(['7 个文件', '8 条结果']), true, JSON.stringify({ names: needle.names, meta: needle.meta }));
    t.eq('SCH-05 doc/text hits link to /path#L<n>; HTML/XHTML hits link to ?raw=1#L<n>', JSON.stringify(needle.groups.flatMap((group) => group.hits.map((hit) => hit.href))) === JSON.stringify([
      '/A&B%20%23tag.md#L1', '/doc.md#L3', '/doc.md#L5', '/%E7%BB%93%E6%9E%9C%20%E7%9B%AE%E5%BD%95/inside.md#L1',
      '/code.rs#L2', '/manual.html?raw=1#L2', '/manual.xhtml?raw=1#L2', '/plain.txt#L2',
    ]), true, JSON.stringify(needle.groups.flatMap((group) => group.hits.map((hit) => hit.href))));
    t.eq('SCH-05 result/head/hit aria labels describe the target', needle.groups[0].aria === '打开 A&B #tag.md' && needle.groups[1].aria === '打开 doc.md' && needle.groups[1].hits[0].aria === '打开 doc.md 第 3 行' && needle.groups[4].hits[0].aria === '打开 manual.html 第 2 行', true, JSON.stringify(needle.groups.map((group) => [group.aria, group.hits.map((hit) => hit.aria)])));
    t.eq('SCH-05 doc/text/folder/file results carry expected loading scenes', needle.groups.every((group) => group.scene === 'preview' && group.hits.every((hit) => hit.scene === 'preview')), true);
    t.eq('SCH-05 no standalone open-document/source buttons or old wording', !needle.html.includes('打开文档') && !needle.html.includes('打开源码') && !needle.html.includes('源码 Ln') && !needle.html.includes('命中') && !needle.html.includes('实时扫描'), true);

    const folder = await search(server, { q: '目录' });
    t.eq('SCH-05 folder result links to a percent-encoded directory with generic scene and no hit rows', folder.names.join('|') === '结果 目录/' && folder.groups[0].kind === 'folder' && folder.groups[0].href === '/%E7%BB%93%E6%9E%9C%20%E7%9B%AE%E5%BD%95/' && folder.groups[0].scene === 'generic' && folder.groups[0].aria === '打开 结果 目录/' && folder.groups[0].hits.length === 0, true, JSON.stringify(folder.groups[0]));
    const image = await search(server, { q: 'image' });
    t.eq('SCH-05 image File result links to the file with preview scene', image.groups[0].kind === 'file' && image.groups[0].href === '/image.png' && image.groups[0].scene === 'preview' && image.groups[0].hits.length === 0, true);
    const blob = await search(server, { q: 'blob' });
    t.eq('SCH-05 binary download File result has no loading scene', blob.groups[0].kind === 'file' && blob.groups[0].href === '/blob.dat' && blob.groups[0].scene === null && !blob.groups[0].raw.includes('data-loading-scene'), true);
    const broken = await search(server, { q: 'broken' });
    t.eq('SCH-05 fallback basename hit links to parent dir with return-dir/file attributes', broken.groups[0].kind === 'doc' && broken.groups[0].match === 'name' && broken.groups[0].href === '/sub/' && broken.groups[0].returnDir === '/sub/' && broken.groups[0].returnFile === 'broken-utf32.md' && broken.groups[0].scene === 'generic' && broken.groups[0].aria === '打开 sub/broken-utf32.md', true, JSON.stringify(broken.groups[0]));
    const html = await search(server, { q: 'htmlneedle' });
    t.eq('SCH-05 HTML and XHTML content hits stay raw-source lines', JSON.stringify(html.groups.map((group) => group.hits.map((hit) => hit.href))) === JSON.stringify([['/manual.html?raw=1#L2'], ['/manual.xhtml?raw=1#L2']]), true);
    const zip = await search(server, { q: 'sample' });
    t.eq('SCH-05 archive container File result uses the extract scene', zip.groups[0].kind === 'file' && zip.groups[0].href === '/sample.zip' && zip.groups[0].scene === 'extract', true);

    const docPage = await fetchPage(`${server.url}/doc.md`);
    const docTopbar = topbarForm(docPage.text);
    t.eq('SCH-05 non-search doc page topbar form keeps marker, no dir, filename+content placeholder', docTopbar.marker === 'search' && docTopbar.dir === null && docTopbar.openHref === '/search?__mirador=search' && docTopbar.openScene === 'generic' && docTopbar.placeholder === '搜索文件名和内容' && docTopbar.html.includes('data-loading-scene="search"'), true, JSON.stringify(docTopbar));
    const subPage = await fetchPage(`${server.url}/sub/`);
    t.eq('SCH-05 real directory page topbar carries dir in link and hidden input', topbarForm(subPage.text).dir === 'sub' && topbarForm(subPage.text).openHref === '/search?__mirador=search&dir=sub', true);
    const chineseDirPage = await fetchPage(`${server.url}/${encodeURIComponent('结果 目录')}/`);
    t.eq('SCH-05 Unicode/space directory topbar scope is percent-encoded in the link and raw in the input', topbarForm(chineseDirPage.text).dir === '结果 目录' && topbarForm(chineseDirPage.text).openHref === '/search?__mirador=search&dir=%E7%BB%93%E6%9E%9C%20%E7%9B%AE%E5%BD%95', true, JSON.stringify(topbarForm(chineseDirPage.text)));

    // ---------- Browser: hit/title clicks and line-target landings ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/search?__mirador=search&q=needle`);
      await page.waitFor(`document.querySelectorAll('.result-group').length === 7`, 5000);

      await page.evaluate(`document.querySelector('a.hit[href="/doc.md#L3"]').click()`);
      t.eq('SCH-05 markdown hit lands on /doc.md#L3', await page.waitFor(`location.pathname === '/doc.md' && location.hash === '#L3' && document.readyState === 'complete'`, 6000), true);
      t.eq('SCH-05 markdown #L3 highlights the source-pos block', await page.waitFor(`document.querySelector('.markdown-body .line-target') !== null`, 4000), true);
      const mdTarget = await page.evaluate(`({ text: document.querySelector('.markdown-body .line-target')?.textContent, sourcepos: document.querySelector('.markdown-body .line-target')?.getAttribute('data-sourcepos') })`);
      t.eq('SCH-05 markdown line target is the needle paragraph', mdTarget.text === 'first needle line' && (mdTarget.sourcepos || '').startsWith('3:'), true, JSON.stringify(mdTarget));

      await page.goto(`${server.url}/search?__mirador=search&q=needle`);
      await page.evaluate(`document.querySelector('a.hit[href="/plain.txt#L2"]').click()`);
      t.eq('SCH-05 text hit lands on /plain.txt#L2', await page.waitFor(`location.pathname === '/plain.txt' && location.hash === '#L2' && document.readyState === 'complete'`, 6000), true);
      t.eq('SCH-05 text source line gets target class and overlay', await page.waitFor(`document.querySelector('.gutter a#L2.target') !== null && document.querySelector('.source-target-line') !== null`, 4000), true);

      await page.goto(`${server.url}/search?__mirador=search&q=needle`);
      await page.evaluate(`document.querySelector('a.hit[href="/code.rs#L2"]').click()`);
      t.eq('SCH-05 source hit lands on /code.rs#L2 with target line', await page.waitFor(`location.pathname === '/code.rs' && location.hash === '#L2' && document.querySelector('.gutter a#L2.target') !== null`, 6000), true);

      await page.goto(`${server.url}/search?__mirador=search&q=htmlneedle`);
      await page.evaluate(`document.querySelector('a.hit[href="/manual.html?raw=1#L2"]').click()`);
      t.eq('SCH-05 HTML hit lands on ?raw=1 source page line 2', await page.waitFor(`location.pathname === '/manual.html' && location.search === '?raw=1' && location.hash === '#L2' && document.readyState === 'complete'`, 6000), true);
      t.eq('SCH-05 HTML raw source line is targeted', await page.waitFor(`document.querySelector('.gutter a#L2.target') !== null && document.querySelector('.source-target-line') !== null`, 4000), true);
      const htmlSource = await page.evaluate(`({ title: document.title, wrap: document.querySelector('.source-wrap') !== null })`);
      t.eq('SCH-05 HTML raw hit opens the source page, not the rendered document', htmlSource.wrap && htmlSource.title.includes('源码'), true, JSON.stringify(htmlSource));

      await page.goto(`${server.url}/search?__mirador=search&q=xhtmlneedle`);
      await page.evaluate(`document.querySelector('a.hit').click()`);
      t.eq('SCH-05 XHTML hit lands on /manual.xhtml?raw=1#L2 with target', await page.waitFor(`location.pathname === '/manual.xhtml' && location.search === '?raw=1' && location.hash === '#L2' && document.querySelector('.gutter a#L2.target') !== null`, 6000), true);

      await page.goto(`${server.url}/search?__mirador=search&q=${encodeURIComponent('目录')}`);
      await page.evaluate(`document.querySelector('a.result-head').click()`);
      t.eq('SCH-05 folder title link opens the directory', await page.waitFor(`decodeURIComponent(location.pathname) === '/结果 目录/' && document.readyState === 'complete'`, 6000), true);
      t.eq('SCH-05 opened directory lists the matched child', await page.evaluate(`document.body.textContent.includes('inside.md') && document.querySelectorAll('.dir-row').length >= 1`), true);

      await page.goto(`${server.url}/search?__mirador=search&q=needle`);
      await page.evaluate(`document.querySelector('a.result-head[href="/doc.md"]').click()`);
      t.eq('SCH-05 doc title link opens the rendered document without a hash', await page.waitFor(`location.pathname === '/doc.md' && location.hash === '' && document.querySelector('.markdown-body h1')?.textContent === 'Doc'`, 6000), true);

      await page.goto(`${server.url}/search?__mirador=search&q=broken`);
      await page.evaluate(`document.querySelector('a.result-head').click()`);
      t.eq('SCH-05 fallback title link opens the parent directory', await page.waitFor(`location.pathname === '/sub/' && document.readyState === 'complete'`, 6000), true);
      t.eq('SCH-05 fallback return target highlights the matched directory row', await page.waitFor(`document.querySelector('.dir-row.is-return') !== null`, 4000), true);
      const returnState = await page.evaluate(`({ name: document.querySelector('.dir-row.is-return')?.getAttribute('data-file') || document.querySelector('.dir-row.is-return')?.getAttribute('data-name'), stored: sessionStorage.getItem('mirador:dir-return') })`);
      t.eq('SCH-05 return target names the fallback file and is consumed', returnState.name === 'broken-utf32.md' && returnState.stored === null, true, JSON.stringify(returnState));
    });

    // ---------- Browser: search popover on desktop, slash, modifier keys, Esc/outside ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(1200, 900);
      await page.goto(`${server.url}/doc.md`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('search')`, 3000);

      await page.evaluate(`document.getElementById('search-open').click()`);
      t.eq('SCH-05 desktop search button opens the popover without navigating', await page.waitFor(`document.getElementById('search-pop')?.hidden === false && document.activeElement?.id === 'search-input' && location.pathname === '/doc.md'`, 2000), true);
      t.eq('SCH-05 open popover sets aria-expanded=true', await page.evaluate(`document.getElementById('search-open')?.getAttribute('aria-expanded') === 'true'`), true);
      await pressEscape(page);
      t.eq('SCH-05 Escape closes the popover and resets aria-expanded', await page.waitFor(`document.getElementById('search-pop')?.hidden === true && document.getElementById('search-open')?.getAttribute('aria-expanded') === 'false'`, 2000), true);

      await page.evaluate(`document.getElementById('appearance-toggle').click()`);
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 1500);
      await slash(page);
      t.eq('SCH-05 slash opens search above the appearance popover', await page.waitFor(`document.getElementById('search-pop')?.hidden === false && document.getElementById('appearance-pop')?.hidden === false`, 2000), true);
      await pressEscape(page);
      t.eq('SCH-05 first Escape closes only the top search layer', await page.waitFor(`document.getElementById('search-pop')?.hidden === true && document.getElementById('appearance-pop')?.hidden === false`, 2000), true);
      await pressEscape(page);
      t.eq('SCH-05 second Escape closes the appearance layer', await page.waitFor(`document.getElementById('appearance-pop')?.hidden === true`, 2000), true);

      for (const modifier of ['ctrlKey: true', 'metaKey: true', 'altKey: true']) {
        await slash(page, `, ${modifier}`);
        t.eq(`SCH-05 modified slash (${modifier}) is not hijacked`, await page.evaluate(`document.getElementById('search-pop')?.hidden === true`), true);
      }
      await slash(page);
      t.eq('SCH-05 plain slash opens search and focuses the input', await page.waitFor(`document.getElementById('search-pop')?.hidden === false && document.activeElement?.id === 'search-input'`, 2000), true);
      await page.evaluate(`document.getElementById('search-input').dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))`);
      t.eq('SCH-05 slash typed inside the search input does not re-trigger the shortcut', await page.evaluate(`document.getElementById('search-pop')?.hidden === false && document.activeElement?.id === 'search-input'`), true);
      await page.evaluate(`document.body.click()`);
      t.eq('SCH-05 outside click closes the popover', await page.waitFor(`document.getElementById('search-pop')?.hidden === true`, 2000), true);

      // Form marker + scope submission from a non-search page.
      await page.goto(`${server.url}/sub/`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('search')`, 3000);
      await page.evaluate(`document.getElementById('search-open').click()`);
      await page.waitFor(`document.getElementById('search-pop')?.hidden === false && document.activeElement?.id === 'search-input'`, 2000);
      const formState = await page.evaluate(`({
        marker: document.querySelector('#search-form input[name="__mirador"]')?.value,
        dir: document.querySelector('#search-form input[name="dir"]')?.value,
        action: document.getElementById('search-form')?.getAttribute('action'),
        method: document.getElementById('search-form')?.getAttribute('method'),
        scene: document.getElementById('search-form')?.getAttribute('data-loading-scene'),
      })`);
      t.eq('SCH-05 popover form carries marker, dir scope and GET search action', JSON.stringify(formState) === JSON.stringify({ marker: 'search', dir: 'sub', action: '/search', method: 'get', scene: 'search' }), true, JSON.stringify(formState));
      await page.send('Input.insertText', { text: 'ok body' });
      await pressEnter(page);
      t.eq('SCH-05 submitting from /sub/ lands on scoped search', await page.waitFor(`location.pathname === '/search' && document.readyState === 'complete' && new URLSearchParams(location.search).get('q') === 'ok body' && new URLSearchParams(location.search).get('dir') === 'sub' && new URLSearchParams(location.search).get('__mirador') === 'search'`, 6000), true);
      t.eq('SCH-05 scoped submission keeps dir in form/topbar and ranks in-scope first', await page.waitFor(`document.querySelector('.result-group .result-name')?.textContent === 'ok.md' && document.querySelector('.search-head .page-meta') !== null`, 3000) && pageForm(await page.html()).dir === 'sub' && topbarForm(await page.html()).dir === 'sub' && pageForm(await page.html()).q === 'ok body', true);
    });

    // ---------- Browser: highlight contract (folder name, basename, dir segment, snippets, unicode) ----------
    const highlightRoot = await makeTempRoot('sch05-highlight', {
      'needle-folder/inside.md': 'inside needle body\n',
      'needle-notes.md': '# Notes\n\nplain notes\n',
      'doc.md': 'first needle line\nsecond NEEDLE line\nneedle 😀 needle end\n',
      '中文needle.md': '中文needle 内容\n',
    });
    try {
      await withServer({ root: highlightRoot.root, noSettings: true, unitName: 'search-05-highlight' }, async (highlightServer) => {
        await ctx.withPage(async (page) => {
          await page.setViewport(1280, 900);
          await page.goto(`${highlightServer.url}/search?__mirador=search&q=needle`);
          await page.waitFor(`window.__miradorIslands?.mounted.includes('search')`, 3000);
          const highlight = await page.evaluate(`(() => {
            const groups = Array.from(document.querySelectorAll('.result-group')).map((group) => ({
              name: group.querySelector('.result-name')?.textContent,
              kind: group.dataset.kind,
              match: group.dataset.match,
              nameMarks: Array.from(group.querySelectorAll('.result-name mark')).map((mark) => mark.textContent),
              dirMarks: Array.from(group.querySelectorAll('.result-dir mark')).map((mark) => mark.textContent),
              snippets: Array.from(group.querySelectorAll('.hit-snippet')).map((item) => item.textContent),
              snippetMarks: Array.from(group.querySelectorAll('.hit-snippet mark')).map((mark) => mark.textContent),
            }));
            return {
              groups,
              iconMarks: document.querySelectorAll('.result-head .icon mark').length,
              iconText: document.querySelector('.result-head .icon')?.textContent || '',
              badgeMarks: document.querySelectorAll('.result-head .badge mark').length,
              nestedMarks: document.querySelectorAll('mark mark').length,
            };
          })()`);
          const folder = highlight.groups.find((group) => group.kind === 'folder');
          const base = highlight.groups.find((group) => group.name === 'needle-notes.md');
          const chinese = highlight.groups.find((group) => group.name === '中文needle.md');
          const inside = highlight.groups.find((group) => group.name === 'inside.md');
          const doc = highlight.groups.find((group) => group.name === 'doc.md');
          t.eq('SCH-05 highlight marks folder name hit', JSON.stringify(folder.nameMarks) === JSON.stringify(['needle']), true, JSON.stringify(folder));
          t.eq('SCH-05 highlight marks file basename hit', JSON.stringify(base.nameMarks) === JSON.stringify(['needle']), true, JSON.stringify(base));
          t.eq('SCH-05 highlight marks matching directory segment in a content result', JSON.stringify(inside.dirMarks) === JSON.stringify(['needle']) && inside.nameMarks.length === 0, true, JSON.stringify(inside));
          t.eq('SCH-05 highlight marks Unicode name and snippet occurrences after CJK', JSON.stringify(chinese.nameMarks) === JSON.stringify(['needle']) && JSON.stringify(chinese.snippetMarks) === JSON.stringify(['needle']), true, JSON.stringify(chinese));
          t.eq('SCH-05 highlight covers uppercase occurrences case-insensitively', JSON.stringify(doc.snippetMarks.map((mark) => mark.toLowerCase())) === JSON.stringify(['needle', 'needle', 'needle', 'needle']), true, JSON.stringify(doc.snippetMarks));
          t.eq('SCH-05 highlight keeps astral emoji offsets correct on one snippet', doc.snippets.includes('needle 😀 needle end') && doc.snippetMarks.length === 4, true, JSON.stringify(doc.snippets));
          t.eq('SCH-05 highlight never rewrites icons, badges or existing marks', highlight.iconMarks === 0 && highlight.iconText === '' && highlight.badgeMarks === 0 && highlight.nestedMarks === 0, true, JSON.stringify(highlight));
          t.eq('SCH-05 five highlighted groups include folder, basename and content tiers', highlight.groups.length === 5 && Boolean(folder && base && chinese && inside && doc), true, JSON.stringify(highlight.groups.map((group) => group.name)));

          await page.goto(`${highlightServer.url}/search?__mirador=search&q=NEEDLE`);
          await page.waitFor(`window.__miradorIslands?.mounted.includes('search')`, 3000);
          const upper = await page.evaluate(`(() => {
            const marks = Array.from(document.querySelectorAll('.result-group mark')).map((mark) => mark.textContent.toLowerCase());
            return { count: marks.length, all: marks.every((text) => text === 'needle'), iconMarks: document.querySelectorAll('.result-head .icon mark').length, badgeMarks: document.querySelectorAll('.result-head .badge mark').length };
          })()`);
          t.eq('SCH-05 uppercase query highlights every occurrence case-insensitively without touching icons/badges', upper.all && upper.count > 3 && upper.iconMarks === 0 && upper.badgeMarks === 0, true, JSON.stringify(upper));
        });
      });
    } finally {
      await highlightRoot.cleanup();
    }

    // ---------- Browser: loading scene for topbar and search-page submits ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 900);
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await page.goto(`${server.url}/doc.md`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('search')`, 3000);
      await installLoadingRecorder(page);
      await setNetworkLatency(page, 900);
      await page.evaluate(`(() => {
        sessionStorage.setItem('__loadingClickAt', String(Math.round(performance.now())));
        document.getElementById('search-input').value = 'needle';
        document.getElementById('search-form').requestSubmit();
      })()`);
      t.eq('SCH-05 topbar submit lands on search results', await page.waitFor(`location.pathname === '/search' && new URLSearchParams(location.search).get('q') === 'needle' && document.readyState === 'complete'`, 9000), true);
      await setNetworkLatency(page, 0);
      let log = await readLoadingEvents(page);
      let shows = log.events.filter((event) => event.type === 'show');
      const show = shows[0] || null;
      const settled = (show && show.settled) || show;
      const delay = show && log.clickAt ? show.t - log.clickAt : 0;
      t.eq('SCH-05 search submit shows the unified loading card with 正在搜索 and the search scene', Boolean(show && show.text.includes('正在搜索') && show.role === 'status' && show.live === 'polite' && show.stage && show.scene === 'search' && show.sceneAnimations.includes('se-lens')), true, JSON.stringify(show && { text: show.text, scene: show.scene, animations: show.sceneAnimations }));
      t.eq('SCH-05 search loading card appears after the anti-flash delay', delay >= 150 && delay <= 900, true, `delay=${delay}ms`);
      t.eq('SCH-05 search loading card is compact and centered over the viewport', Boolean(settled && settled.position === 'fixed' && settled.full && settled.overlayOpacity === '1' && settled.card && settled.card.width < Math.min(settled.viewport.width * 0.45, 420) && settled.card.height < 140 && Math.abs((settled.card.left + settled.card.width / 2) - settled.viewport.width / 2) <= 2 && Math.abs((settled.card.top + settled.card.height / 2) - settled.viewport.height / 2) <= 2), true, JSON.stringify(settled));
      t.eq('SCH-05 result page has no leftover loading overlay', await page.evaluate(`document.querySelector('.loading-overlay') === null`), true);

      await installLoadingRecorder(page);
      await setNetworkLatency(page, 900);
      await page.evaluate(`(() => {
        sessionStorage.setItem('__loadingClickAt', String(Math.round(performance.now())));
        const form = document.querySelector('.search-page-form');
        form.querySelector('input[name="q"]').value = 'plain';
        form.requestSubmit();
      })()`);
      t.eq('SCH-05 search-page form submit lands on the new query', await page.waitFor(`new URLSearchParams(location.search).get('q') === 'plain' && document.readyState === 'complete'`, 9000), true);
      await setNetworkLatency(page, 0);
      log = await readLoadingEvents(page);
      shows = log.events.filter((event) => event.type === 'show');
      t.eq('SCH-05 search-page form submit shows the 正在搜索 loading card', Boolean(shows[0] && shows[0].text.includes('正在搜索') && shows[0].scene === 'search' && shows[0].sceneAnimations.includes('se-lens')), true, JSON.stringify(shows[0] && { text: shows[0].text, scene: shows[0].scene }));
      t.eq('SCH-05 search-page form submit removes the loading card', await page.evaluate(`document.querySelector('.loading-overlay') === null`), true);
    });

    // ---------- Browser: no-JS search links and mobile navigation ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(1280, 900);
      await page.send('Emulation.setScriptExecutionDisabled', { value: true });
      await page.goto(`${server.url}/doc.md`);
      const noJsLink = await page.evaluate(`document.getElementById('search-open')?.getAttribute('href')`);
      t.eq('SCH-05 no-JS document page keeps a real search link', noJsLink === '/search?__mirador=search', true, String(noJsLink));
      await page.evaluate(`document.getElementById('search-open').click()`);
      t.eq('SCH-05 no-JS search link opens the search page', await page.waitFor(`location.pathname === '/search' && new URLSearchParams(location.search).get('__mirador') === 'search' && document.readyState === 'complete'`, 6000), true);
      const noJsSearch = await page.evaluate(`({ form: !!document.querySelector('.search-page-form'), marker: document.querySelector('.search-page-form input[name="__mirador"]')?.value, overlay: document.querySelector('.loading-overlay') !== null, marks: document.querySelectorAll('mark').length })`);
      t.eq('SCH-05 no-JS search page is functional native HTML without overlay/highlight', noJsSearch.form && noJsSearch.marker === 'search' && noJsSearch.overlay === false && noJsSearch.marks === 0, true, JSON.stringify(noJsSearch));

      await page.goto(`${server.url}/sub/`);
      await page.evaluate(`document.getElementById('search-open').click()`);
      t.eq('SCH-05 no-JS scoped search link carries dir', await page.waitFor(`location.pathname === '/search' && new URLSearchParams(location.search).get('dir') === 'sub' && document.readyState === 'complete'`, 6000), true);
    });

    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/sub/`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('search')`, 3000);
      await slash(page);
      t.eq('SCH-05 mobile slash navigates to the global search page (no dir)', await page.waitFor(`location.pathname === '/search' && new URLSearchParams(location.search).get('__mirador') === 'search' && !location.search.includes('dir=') && document.readyState === 'complete'`, 6000), true);
      await page.goto(`${server.url}/sub/`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('search')`, 3000);
      await page.evaluate(`document.getElementById('search-open').click()`);
      t.eq('SCH-05 mobile search button follows its scoped link instead of opening the popover', await page.waitFor(`location.pathname === '/search' && new URLSearchParams(location.search).get('dir') === 'sub' && document.readyState === 'complete'`, 6000), true);
      t.eq('SCH-05 mobile search page has no open popover', await page.evaluate(`document.getElementById('search-pop')?.hidden === true && document.querySelector('.search-page-form') !== null`), true);
    });
  });

  // ---------- content-search plugin off: popover/page wording ----------
  const offUnit = 'search-05-off';
  await withServer({
    root,
    unitName: offUnit,
    setupConfig: async (configDir) => {
      await mkdir(join(configDir, 'instances', offUnit), { recursive: true });
      await writeFile(join(configDir, 'instances', offUnit, 'settings.toml'), '[plugins]\next-search-content = false\n');
    },
  }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(1200, 900);
      await page.goto(`${server.url}/doc.md`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('search')`, 3000);
      const placeholder = await page.evaluate(`({ top: document.getElementById('search-input')?.getAttribute('placeholder'), aria: document.getElementById('search-input')?.getAttribute('aria-label') })`);
      t.eq('SCH-05 content plugin off topbar popover says filename-only', placeholder.top === '搜索文件名' && placeholder.aria === '搜索文件名', true, JSON.stringify(placeholder));
      await page.evaluate(`document.getElementById('search-open').click()`);
      await page.waitFor(`document.getElementById('search-pop')?.hidden === false`, 2000);
      await page.send('Input.insertText', { text: 'doc' });
      await pressEnter(page);
      t.eq('SCH-05 content plugin off search page keeps filename-only placeholder', await page.waitFor(`location.pathname === '/search' && new URLSearchParams(location.search).get('q') === 'doc' && document.readyState === 'complete'`, 6000) && pageForm(await page.html()).placeholder === '搜索文件名' && topbarForm(await page.html()).placeholder === '搜索文件名', true);
      const offEmpty = await fetchPage(`${server.url}/search?__mirador=search`);
      t.eq('SCH-05 content plugin off empty search page swaps the subtitle', offEmpty.text.includes('只搜索文件名；启用内容搜索插件后会同时扫描可识别文本内容。'), true);
      const result = await page.evaluate(`({ names: Array.from(document.querySelectorAll('.result-name')).map((el) => el.textContent), kind: document.querySelector('.result-group')?.dataset.kind, match: document.querySelector('.result-group')?.dataset.match })`);
      t.eq('SCH-05 content plugin off matches basenames as File kind without content hits', result.names.includes('doc.md') && result.kind === 'file' && result.match === 'name', true, JSON.stringify(result));
    });
  });
}
