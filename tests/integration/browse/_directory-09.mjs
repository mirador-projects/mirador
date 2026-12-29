// BRW-09: multi-root URL prefixes, breadcrumbs, empty states, archive links
// and navigation. Real binary + real Chrome.
import { copyFile, cp, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchText, withServer } from '../../support/harness.mjs';
import {
  encodePath,
  installNavProbe,
  readNavLog,
  realClick,
  realClickAt,
  seedEmptyDirs,
  waitForMounted,
  writeZipFile,
} from './_helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENCRYPTED_ZIP = join(HERE, '..', '..', 'fixtures', 'archives', 'browse', 'ARC-05', 'root', 'encrypted.zip');

const enc = (name) => encodeURIComponent(name);
const prefix = (name) => `/${enc(name)}/`;
const rootUrl = (name, rel = '') => `/${enc(name)}/${rel}`;

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function navNode(nodes, name) {
  for (const node of nodes || []) {
    if (node.name === name) return node;
    const found = navNode(node.children, name);
    if (found) return found;
  }
  return null;
}

function navNodePath(nodes, path) {
  for (const node of nodes || []) {
    if (node.path === path) return node;
    const found = navNodePath(node.children, path);
    if (found) return found;
  }
  return null;
}

function navHrefs(nodes, out = []) {
  for (const node of nodes || []) {
    if (node.href) out.push(node.href);
    navHrefs(node.children, out);
  }
  return out;
}

function emptySection(html) {
  const match = /<section class="empty-state[\s\S]*?<\/section>/.exec(html);
  return match ? match[0] : '';
}

async function clickText(page, selector, text) {
  const point = await page.evaluate(`(() => {
    const nodes = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
    const el = nodes.find((node) => node.textContent.trim() === ${JSON.stringify(text)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  if (!point) throw new Error(`click target missing: ${selector} ${text}`);
  await realClickAt(page, point);
}

async function seed(ctx) {
  const shared = ctx.fixtureRoot;
  const temp = ctx.fixtureTempDir;
  const design = join(temp, 'design');
  const emptyroot = join(temp, 'emptyroot');
  await cp(shared, design, { recursive: true });
  await mkdir(emptyroot, { recursive: true });
  await writeFile(join(design, 'design-only.md'), '# Design\n\ndesign_only_marker\n');
  await seedEmptyDirs(shared, ['empty', 'parent/child-empty', '中文 目录/空']);
  await copyFile(ENCRYPTED_ZIP, join(shared, 'encrypted.zip'));
  await copyFile(ENCRYPTED_ZIP, join(shared, 'sub', 'encrypted.zip'));
  await writeZipFile(join(shared, 'bundle.zip'), [
    { name: 'docs/', dir: true },
    { name: 'docs/sub/', dir: true },
    { name: 'empty/', dir: true },
    { name: 'docs/a.md', data: '# Archive A\n\narchive_a_marker\n\n- [guide](/guide.md)\n' },
    { name: 'docs/sub/b.md', data: '# Archive B\n\narchive_b_marker\n' },
    { name: 'root.txt', data: 'archive root marker\n' },
  ]);
  await writeZipFile(join(shared, 'void.zip'), []);
  return { shared, design, emptyroot };
}

export async function runBrw09(t, ctx) {
  const dirs = await seed(ctx);
  const doc = prefix('文档');
  const designPrefix = prefix('设计');
  const roots = [
    { name: '文档', path: dirs.shared },
    { name: '设计', path: dirs.design },
    { name: 'emptyroot', path: dirs.emptyroot },
  ];

  await withServer({ roots, noSettings: true }, async (server) => {
    const base = server.url;

    // ---------- Selection page and root routing ----------
    const selection = await fetchText(`${base}/`);
    t.eq('BRW-09 selection page status', selection.status, 200);
    t.includes('BRW-09 selection page title', selection.text, '<title>选择目录 · mirador</title>');
    t.includes('BRW-09 selection page marker', selection.text, 'data-page="roots"');
    t.eq('BRW-09 selection page is not the app shell', selection.text.includes('data-app-shell') || selection.text.includes('class="topbar"') || selection.text.includes('id="nav-panel"'), false);
    const links = [prefix('文档'), prefix('设计'), '/emptyroot/'].map((href) => selection.text.indexOf(`href="${href}"`));
    t.eq('BRW-09 selection links follow root order', links.every((position, index) => position >= 0 && (index === 0 || links[index - 1] < position)), true);
    for (const [path, location] of [
      ['/%E6%96%87%E6%A1%A3', '/%E6%96%87%E6%A1%A3/'],
      ['/%E6%96%87%E6%A1%A3?x=1', '/%E6%96%87%E6%A1%A3/?x=1'],
    ]) {
      const res = await fetch(`${base}${path}`, { redirect: 'manual' });
      t.eq(`BRW-09 ${path} redirects to the root home`, [res.status, res.headers.get('location')], [301, location]);
    }

    const rootHome = await fetchText(`${base}${doc}`);
    t.eq('BRW-09 root page status', rootHome.status, 200);
    for (const needle of [
      'data-page="dir"',
      `data-root-name="文档"`,
      `data-root-prefix="${doc}"`,
      `data-root-home="${doc}"`,
      'data-multi-root="1"',
      `data-nav-api="${doc}_nav"`,
      `<a class="nm" href="${doc}sub/"`,
      `href="${doc}sub/?download=zip"`,
      `<a class="nm" href="${doc}README.md"`,
      `<a class="dl" href="${doc}README.md?download=1"`,
      `<a class="dl" href="${doc}page.html?raw=1"`,
      `href="${doc}bundle.zip?download=1"`,
      `<a href="${doc}" data-loading-scene="generic">文档</a>`,
      `<a class="icon-btn brand" href="${doc}" aria-label="返回首页"`,
      '<a class="icon-btn roots-back" id="roots-back" href="/" aria-label="返回目录页" data-tip="返回目录页" data-loading-scene="generic">',
    ]) {
      t.includes(`BRW-09 root page has ${needle}`, rootHome.text, needle);
    }
    t.excludes('BRW-09 root page has no unprefixed row link', rootHome.text, 'href="/README.md"');
    t.excludes('BRW-09 root page has no unprefixed zip link', rootHome.text, 'href="/sub/?download=zip"');

    const subPage = await fetchText(`${base}${rootUrl('文档', 'sub/')}`);
    t.eq('BRW-09 subdirectory page status', subPage.status, 200);
    t.includes('BRW-09 subdirectory rows are prefixed', subPage.text, `class="nm" href="${doc}sub/child.md"`);
    t.includes('BRW-09 subdirectory keeps root-relative currentPath', subPage.text, 'data-current-path="sub"');
    t.includes('BRW-09 subdirectory crumb root links the root home', subPage.text, `<a href="${doc}" data-loading-scene="generic">文档</a>`);
    t.includes('BRW-09 subdirectory crumb current is text', subPage.text, '<span class="current">sub</span>');

    // ---------- Breadcrumbs (multi-root) ----------
    const deepDoc = await fetchText(`${base}${rootUrl('文档', 'sub/deep/leaf.md')}`);
    t.eq('BRW-09 deep file status', deepDoc.status, 200);
    for (const needle of [
      `<a href="${doc}" data-loading-scene="generic">文档</a>`,
      `<a href="${doc}sub/" data-loading-scene="generic">sub</a>`,
      `<a href="${doc}sub/deep/" data-loading-scene="generic">deep</a>`,
      '<span class="current">leaf.md</span>',
    ]) {
      t.includes(`BRW-09 deep crumbs have ${needle}`, deepDoc.text, needle);
    }
    t.excludes('BRW-09 deep crumbs do not link the current file', deepDoc.text, `href="${doc}sub/deep/leaf.md"`);
    const zhName = encodePath('中文 目录');
    const zhDoc = await fetchText(`${base}${rootUrl('文档', `${zhName}/${encodePath('说明.md')}`)}`);
    t.eq('BRW-09 encoded crumbs status', zhDoc.status, 200);
    t.includes('BRW-09 encoded ancestor crumb uses the prefixed encoded URL', zhDoc.text, `<a href="${doc}${zhName}/" data-loading-scene="generic">中文 目录</a>`);
    t.includes('BRW-09 encoded current crumb stays text', zhDoc.text, '<span class="current">说明.md</span>');
    const designHome = await fetchText(`${base}${designPrefix}`);
    t.includes('BRW-09 second root crumb uses its display name', designHome.text, `<a href="${designPrefix}" data-loading-scene="generic">设计</a>`);

    // ---------- Empty states (multi-root vs single-root) ----------
    const shallow = await fetchText(`${base}${rootUrl('文档', 'empty/')}`);
    let section = emptySection(shallow.text);
    t.eq('BRW-09 multi shallow empty state', {
      state: /data-empty-state="([^"]*)"/.exec(section)?.[1],
      root: section.includes('data-empty-root'),
      title: section.includes('<h1 id="empty-title">此目录为空</h1>'),
      parent: section.includes(`href="${doc}" data-empty-action="parent"`),
      home: section.includes('data-empty-action="home"'),
      primary: section.includes(`class="action primary" href="${doc}"`),
    }, { state: 'shallow', root: false, title: true, parent: true, home: false, primary: true });
    const deepEmpty = await fetchText(`${base}${rootUrl('文档', 'parent/child-empty/')}`);
    section = emptySection(deepEmpty.text);
    t.eq('BRW-09 multi deep empty state', {
      state: /data-empty-state="([^"]*)"/.exec(section)?.[1],
      parent: section.includes(`href="${doc}parent/" data-empty-action="parent"`),
      home: section.includes(`href="${doc}" data-empty-action="home"`),
    }, { state: 'deep', parent: true, home: true });
    const zhEmpty = await fetchText(`${base}${rootUrl('文档', `${zhName}/${encodePath('空')}/`)}`);
    section = emptySection(zhEmpty.text);
    t.eq('BRW-09 encoded empty parent is prefixed and encoded', {
      state: /data-empty-state="([^"]*)"/.exec(section)?.[1],
      parent: section.includes(`href="${doc}${zhName}/" data-empty-action="parent"`),
      home: section.includes(`href="${doc}" data-empty-action="home"`),
    }, { state: 'deep', parent: true, home: true });
    const rootEmpty = await fetchText(`${base}/emptyroot/`);
    section = emptySection(rootEmpty.text);
    t.eq('BRW-09 multi root-home empty state', {
      state: /data-empty-state="([^"]*)"/.exec(section)?.[1],
      root: section.includes('data-empty-root="1"'),
      actions: section.includes('data-empty-action'),
      title: section.includes('<h1 id="empty-title">根目录为空</h1>'),
    }, { state: 'root', root: true, actions: false, title: true });
    const archiveEmpty = await fetchText(`${base}${rootUrl('文档', 'bundle.zip/empty/')}`);
    section = emptySection(archiveEmpty.text);
    t.eq('BRW-09 archive virtual empty directory', {
      state: /data-empty-state="([^"]*)"/.exec(section)?.[1],
      parent: section.includes(`href="${doc}bundle.zip/" data-empty-action="parent" data-loading-scene="extract"`),
      home: section.includes(`href="${doc}" data-empty-action="home"`),
    }, { state: 'deep', parent: true, home: true });
    const voidEmpty = await fetchText(`${base}${rootUrl('文档', 'void.zip/')}`);
    section = emptySection(voidEmpty.text);
    t.eq('BRW-09 empty archive root is shallow with only the parent action', {
      state: /data-empty-state="([^"]*)"/.exec(section)?.[1],
      parent: section.includes(`href="${doc}" data-empty-action="parent" data-loading-scene="generic"`),
      home: section.includes('data-empty-action="home"'),
    }, { state: 'shallow', parent: true, home: false });

    // ---------- Archive browsing links ----------
    const zipPage = await fetchText(`${base}${rootUrl('文档', 'bundle.zip/')}`);
    t.eq('BRW-09 archive directory status', zipPage.status, 200);
    t.includes('BRW-09 archive island download carries the prefix', zipPage.text, `href="${doc}bundle.zip?download=1"`);
    t.includes('BRW-09 archive directory row link is prefixed', zipPage.text, `class="nm" href="${doc}bundle.zip/docs/"`);
    t.includes('BRW-09 archive directory row zip link is prefixed', zipPage.text, `href="${doc}bundle.zip/docs/?download=zip"`);
    t.includes('BRW-09 archive root file link is prefixed', zipPage.text, `class="nm" href="${doc}bundle.zip/root.txt"`);
    const zipFile = await fetchText(`${base}${rootUrl('文档', 'bundle.zip/docs/a.md')}`);
    t.eq('BRW-09 archive file status', zipFile.status, 200);
    for (const needle of [
      `<a href="${doc}bundle.zip/" data-loading-scene="generic">bundle.zip</a>`,
      `<a href="${doc}bundle.zip/docs/" data-loading-scene="generic">docs</a>`,
      '<span class="current">a.md</span>',
      `href="${doc}guide.md"`,
      'archive_a_marker',
    ]) {
      t.includes(`BRW-09 archive file has ${needle}`, zipFile.text, needle);
    }
    t.excludes('BRW-09 archive root-relative markdown link is not unprefixed', zipFile.text, 'href="/guide.md"');

    // ---------- Encrypted archive prompt prefix/cancel ----------
    const prompt = await fetchText(`${base}${rootUrl('文档', 'encrypted.zip/')}`);
    for (const needle of [
      `data-archive-endpoint="${doc}_archive?__mirador=archive"`,
      'data-archive-path="encrypted.zip/"',
      `data-archive-cancel="${doc}"`,
      'id="archive-unlock-dialog"',
    ]) {
      t.includes(`BRW-09 encrypted prompt has ${needle}`, prompt.text, needle);
    }
    t.excludes('BRW-09 encrypted prompt hides entries', prompt.text, 'secret.txt');
    const nestedPrompt = await fetchText(`${base}${rootUrl('文档', 'sub/encrypted.zip/')}`);
    t.includes('BRW-09 nested encrypted prompt path is root relative', nestedPrompt.text, 'data-archive-path="sub/encrypted.zip/"');
    t.includes('BRW-09 nested encrypted prompt cancel is prefixed', nestedPrompt.text, `data-archive-cancel="${doc}sub/"`);
    t.includes('BRW-09 nested encrypted prompt endpoint is root scoped', nestedPrompt.text, `data-archive-endpoint="${doc}_archive?__mirador=archive"`);

    // ---------- Markdown links and cache isolation ----------
    const readme = await fetchText(`${base}${rootUrl('文档', 'README.md')}`);
    t.eq('BRW-09 README status', readme.status, 200);
    for (const needle of [
      `href="${doc}guide.md"`,
      `href="${doc}docs/intro.md"`,
      `href="${doc}"`,
      `src="${doc}media/pic.png"`,
      `href="${doc}README.md?download=1"`,
      `href="${doc}README.md?raw=1"`,
      `data-export-offline-url="${doc}README.md?__mirador=offline"`,
      'data-current-path="README.md"',
      '<img src="media/pic.png" alt="raw_html_image">',
    ]) {
      t.includes(`BRW-09 README has ${needle}`, readme.text, needle);
    }
    t.excludes('BRW-09 README has no unprefixed markdown link', readme.text, 'href="/guide.md"');
    const intro = await fetchText(`${base}${rootUrl('文档', 'docs/intro.md')}`);
    t.includes('BRW-09 relative ../ link maps to the root prefix', intro.text, `href="${doc}README.md"`);
    t.includes('BRW-09 root-relative link from a nested document maps to the prefix', intro.text, `href="${doc}guide.md"`);
    const designReadme = await fetchText(`${base}${rootUrl('设计', 'README.md')}`);
    t.eq('BRW-09 second root markdown uses its own prefix', {
      guide: designReadme.text.includes(`href="${designPrefix}guide.md"`),
      leak: designReadme.text.includes(`href="${doc}`),
    }, { guide: true, leak: false });
    const readmeAgain = await fetchText(`${base}${rootUrl('文档', 'README.md')}`);
    t.eq('BRW-09 markdown cache alternation stays root scoped', {
      own: readmeAgain.text.includes(`href="${doc}guide.md"`),
      leak: readmeAgain.text.includes(`href="${designPrefix}`),
    }, { own: true, leak: false });

    // ---------- Navigation API ----------
    const navRes = await fetchText(`${base}${doc}_nav?__mirador=nav`);
    const nav = parseJson(navRes.text);
    t.eq('BRW-09 nav payload names the root', [navRes.status, nav?.root], [200, '文档']);
    t.eq('BRW-09 nav dir node has relative path and no href', [navNode(nav?.tree, 'sub')?.type, navNode(nav?.tree, 'sub')?.path, navNode(nav?.tree, 'sub')?.href], ['dir', 'sub', undefined]);
    t.eq('BRW-09 nav file node is prefixed and relative', [navNodePath(nav?.tree, 'sub/child.md')?.href, navNodePath(nav?.tree, 'sub/child.md')?.path], [`${doc}sub/child.md`, 'sub/child.md']);
    t.eq('BRW-09 nav media node keeps the prefixed href', [navNodePath(nav?.tree, 'media/pic.png')?.href, navNodePath(nav?.tree, 'media/pic.png')?.media], [`${doc}media/pic.png`, 'image']);
    const navHrefList = navHrefs(nav?.tree);
    t.eq('BRW-09 all nav hrefs carry the current root prefix', navHrefList.length > 0 && navHrefList.every((href) => href.startsWith(doc)), true);
    t.eq('BRW-09 nav paths stay root relative', navHrefList.every((href) => !href.includes('/%E6%96%87%E6%A1%A3/%E6%96%87%E6%A1%A3/')), true);
    const activeNav = parseJson((await fetchText(`${base}${doc}_nav?__mirador=nav&active=sub/deep/leaf.md`)).text);
    t.eq('BRW-09 nav active spine expands the root-relative file', [navNodePath(activeNav?.tree, 'sub/deep/leaf.md')?.href], [`${doc}sub/deep/leaf.md`]);
    const lazy = parseJson((await fetchText(`${base}${doc}_nav?__mirador=nav&dir=sub/deep/more`)).text);
    t.eq('BRW-09 lazy nav is root scoped', [lazy?.root, lazy?.dir, navNode(lazy?.nodes, 'last.md')?.href, navNode(lazy?.nodes, 'last.md')?.path], ['文档', 'sub/deep/more', `${doc}sub/deep/more/last.md`, 'sub/deep/more/last.md']);
    const designNav = parseJson((await fetchText(`${base}${designPrefix}_nav?__mirador=nav`)).text);
    t.eq('BRW-09 second root nav uses its own prefix', [designNav?.root, navHrefs(designNav?.tree).every((href) => href.startsWith(designPrefix)), navHrefs(designNav?.tree).some((href) => href.startsWith(doc))], ['设计', true, false]);
    t.eq('BRW-09 origin nav is 404 in multi-root', (await fetchText(`${base}/_nav?__mirador=nav`)).status, 404);

    // ---------- Browser: selection → root → row → crumbs → nav → empty → archive → README ----------
    await ctx.withPage(async (page) => {
      await installNavProbe(page);
      await page.goto(`${base}/`);
      t.eq('BRW-09 browser selection page renders', await page.waitFor(`document.body.dataset.page === 'roots' && document.title === '选择目录 · mirador'`, 5000), true);
      await realClick(page, `a[href="${doc}"]`);
      t.eq('BRW-09 browser enters the root from the selection page', await page.waitFor(`location.pathname === '${doc}' && document.body.dataset.page === 'dir' && !!document.querySelector('.dir-row')`, 8000), true);
      t.eq('BRW-09 root body exposes the root context', await page.evaluate(`({ rootName: document.body.dataset.rootName, rootPrefix: document.body.dataset.rootPrefix, rootHome: document.body.dataset.rootHome, multi: document.body.dataset.multiRoot, navApi: document.body.dataset.navApi })`), {
        rootName: '文档',
        rootPrefix: doc,
        rootHome: doc,
        multi: '1',
        navApi: `${doc}_nav`,
      });
      t.eq('BRW-09 root rows are prefixed in the browser', await page.evaluate(`Array.from(document.querySelectorAll('.dir-row .nm')).every((a) => a.getAttribute('href').startsWith(${JSON.stringify(doc)}))`), true);
      t.eq('BRW-09 root crumb links the root home', await page.evaluate(`document.querySelector('.gap-crumb a[href="${doc}"]')?.textContent`), '文档');
      t.eq('BRW-09 multi-root topbar puts roots-back before brand and points home at the root', await page.evaluate(`(() => {
        const bar = document.querySelector('.topbar');
        const back = document.getElementById('roots-back');
        const brand = bar?.querySelector('.brand');
        return {
          children: Array.from(bar.children).slice(0, 3).map((el) => el.className),
          backHref: back?.getAttribute('href'),
          backLabel: back?.getAttribute('aria-label'),
          backTip: back?.getAttribute('data-tip'),
          backIcon: back?.querySelector('.icon')?.dataset.icon,
          brandHref: brand?.getAttribute('href'),
          brandLabel: brand?.getAttribute('aria-label'),
        };
      })()`), { children: ['icon-btn roots-back', 'icon-btn brand', 'icon-btn nav-toggle'], backHref: '/', backLabel: '返回目录页', backTip: '返回目录页', backIcon: 'arrow_back', brandHref: doc, brandLabel: '返回首页' });

      // Directory row click navigates inside the root with the prefixed URL.
      await realClick(page, '.dir-row[data-name="sub"] .nm');
      t.eq('BRW-09 directory row click navigates to the prefixed directory', await page.waitFor(`location.pathname === '${doc}sub/' && document.body.dataset.currentPath === 'sub' && !!document.querySelector('.dir-row[data-file="child.md"]')`, 8000), true);
      t.eq('BRW-09 row click keeps the root prefix in body data', await page.evaluate(`document.body.dataset.rootPrefix`), doc);
      t.eq('BRW-09 directory page rows stay prefixed after SPA navigation', await page.evaluate(`Array.from(document.querySelectorAll('.dir-row .nm')).every((a) => a.getAttribute('href').startsWith(${JSON.stringify(doc)}))`), true);
      t.eq('BRW-09 directory page crumb root links the root home and current is text', await page.evaluate(`({ root: document.querySelector('.gap-crumb a[href="${doc}"]')?.textContent, current: document.querySelector('.gap-crumb .current')?.textContent })`), { root: '文档', current: 'sub' });

      // Breadcrumb root link returns to the root home (SPA), not the selection page.
      await realClick(page, `.gap-crumb a[href="${doc}"]`);
      t.eq('BRW-09 crumb root link returns to the root home', await page.waitFor(`location.pathname === '${doc}' && document.body.dataset.page === 'dir' && !!document.querySelector('.dir-row[data-name="sub"]')`, 8000), true);

      // The explicit roots-back button is the only in-root entry to the selection page.
      await realClick(page, '#roots-back');
      t.eq('BRW-09 roots-back opens the selection page', await page.waitFor(`location.pathname === '/' && document.body.dataset.page === 'roots'`, 8000), true);
      t.eq('BRW-09 selection page after roots-back click', await page.evaluate(`document.title`), '选择目录 · mirador');

      // Topbar brand home on a nested page returns to the root home, not the selection page.
      await page.goto(`${base}${rootUrl('文档', 'sub/')}`);
      t.eq('BRW-09 nested page renders for the brand home click', await page.waitFor(`document.body.dataset.page === 'dir' && !!document.querySelector('.topbar a.brand')`, 8000), true);
      await realClick(page, '.topbar a.brand');
      t.eq('BRW-09 topbar home returns to the root home', await page.waitFor(`location.pathname === '${doc}' && document.body.dataset.page === 'dir'`, 8000), true);

      // Navigation panel: root display name is a non-link, endpoints and hrefs
      // are prefixed, expansion state is namespaced per root and lazy dir loads.
      await page.evaluate(`localStorage.clear()`);
      await page.goto(`${base}${doc}`);
      await waitForMounted(page, 'nav');
      await realClick(page, '#nav-toggle');
      t.eq('BRW-09 nav panel opens with the root tree', await page.waitFor(`document.querySelector('.nav-tree') && document.querySelector('.nav-root')`, 6000), true);
      t.eq('BRW-09 nav root name is a non-link span', await page.evaluate(`({ text: document.querySelector('.nav-root')?.textContent, tag: document.querySelector('.nav-root')?.tagName, links: document.querySelectorAll('.nav-root a').length })`), { text: '文档', tag: 'SPAN', links: 0 });
      t.eq('BRW-09 nav links are prefixed', await page.evaluate(`Array.from(document.querySelectorAll('.nav-tree a.nav-file')).every((a) => a.getAttribute('href').startsWith(${JSON.stringify(doc)}))`), true);
      await clickText(page, '.nav-dir > button.nav-row', 'sub');
      t.eq('BRW-09 nav expands the sub directory', await page.waitFor(`Array.from(document.querySelectorAll('.nav-dir.is-open > button.nav-row')).some((b) => b.textContent.trim() === 'sub')`, 4000), true);
      t.eq('BRW-09 nav expansion is document-scoped and writes no localStorage key', await page.evaluate(`({
        legacy: localStorage.getItem('mirador-nav-expanded'),
        namespaced: localStorage.getItem(${JSON.stringify(`mirador-nav-expanded:${doc}`)}),
      })`), { legacy: null, namespaced: null });
      await clickText(page, '.nav-dir > button.nav-row', 'deep');
      t.eq('BRW-09 nav expands the nested deep directory', await page.waitFor(`Array.from(document.querySelectorAll('.nav-dir.is-open > button.nav-row')).some((b) => b.textContent.trim() === 'deep')`, 4000), true);
      await clickText(page, '.nav-dir > button.nav-row', 'more');
      t.eq('BRW-09 nav lazily loads the fourth level with a prefixed request', await page.waitFor(`Array.from(document.querySelectorAll('.nav-tree a.nav-file')).some((a) => a.textContent.trim() === 'last.md' && a.getAttribute('href') === '${doc}sub/deep/more/last.md')`, 6000), true);
      const navLog = await readNavLog(page);
      t.eq('BRW-09 every browser nav request goes to the root-scoped endpoint', navLog.length > 0 && navLog.every((url) => url.startsWith(`${doc}_nav`)), true);
      t.eq('BRW-09 lazy dir request is root relative', navLog.some((url) => url.includes('dir=sub%2Fdeep%2Fmore')), true);

      // Active file page: all directories stay collapsed until the user expands them.
      await page.evaluate(`localStorage.clear()`);
      await page.goto(`${base}${rootUrl('文档', 'sub/child.md')}`);
      await waitForMounted(page, 'nav');
      await realClick(page, '#nav-toggle');
      t.eq('BRW-09 nav opens with every directory collapsed on an active file page', await page.waitFor(`Boolean(document.querySelector('.nav-tree')) && document.querySelectorAll('.nav-dir.is-open').length === 0 && !document.querySelector('.nav-tree a.nav-file.is-active')`, 6000), true);
      await clickText(page, '.nav-dir > button.nav-row', 'sub');
      t.eq('BRW-09 active nav file is marked with aria-current', await page.waitFor(`document.querySelector('.nav-tree a.nav-file.is-active')?.getAttribute('aria-current') === 'page'`, 6000), true);
      t.eq('BRW-09 active nav file is the root-relative current file', await page.evaluate(`({ text: document.querySelector('.nav-tree a.nav-file.is-active')?.textContent.trim(), href: document.querySelector('.nav-tree a.nav-file.is-active')?.getAttribute('href'), open: Array.from(document.querySelectorAll('.nav-dir.is-open > button.nav-row')).map((b) => b.textContent.trim()) })`), { text: 'child.md', href: `${doc}sub/child.md`, open: ['sub'] });

      // Empty-state links stay inside the root and follow the single-root rules.
      await page.goto(`${base}${rootUrl('文档', 'empty/')}`);
      t.eq('BRW-09 browser shallow empty state renders', await page.waitFor(`document.querySelector('.empty-state[data-empty-state="shallow"]')`, 5000), true);
      t.eq('BRW-09 browser shallow empty state offers only the root-home parent link', await page.evaluate(`({ parent: document.querySelector('[data-empty-action="parent"]')?.getAttribute('href'), hasHome: Boolean(document.querySelector('[data-empty-action="home"]')), actions: document.querySelectorAll('[data-empty-action]').length })`), { parent: doc, hasHome: false, actions: 1 });
      await realClick(page, '[data-empty-action="parent"]');
      t.eq('BRW-09 empty parent link returns to the root home', await page.waitFor(`location.pathname === '${doc}' && document.body.dataset.page === 'dir'`, 8000), true);
      await page.goto(`${base}${rootUrl('文档', 'parent/child-empty/')}`);
      t.eq('BRW-09 browser deep empty state renders', await page.waitFor(`document.querySelector('.empty-state[data-empty-state="deep"]')`, 5000), true);
      t.eq('BRW-09 browser deep empty parent link is prefixed', await page.evaluate(`document.querySelector('[data-empty-action="parent"]')?.getAttribute('href')`), `${doc}parent/`);
      t.eq('BRW-09 browser deep empty home link is the root home', await page.evaluate(`document.querySelector('[data-empty-action="home"]')?.getAttribute('href')`), doc);
      await realClick(page, '[data-empty-action="home"]');
      t.eq('BRW-09 empty home link returns to the root home', await page.waitFor(`location.pathname === '${doc}' && document.body.dataset.page === 'dir'`, 8000), true);

      // Archive browsing: directory → docs → file, crumbs and prefixed links.
      await page.goto(`${base}${rootUrl('文档', 'bundle.zip/')}`);
      t.eq('BRW-09 browser archive directory renders', await page.waitFor(`document.body.dataset.page === 'dir' && !!document.querySelector('.dir-row[data-name="docs"]')`, 6000), true);
      t.eq('BRW-09 browser archive rows are prefixed', await page.evaluate(`Array.from(document.querySelectorAll('.dir-row .nm')).every((a) => a.getAttribute('href').startsWith(${JSON.stringify(`${doc}bundle.zip/`)}))`), true);
      await realClick(page, '.dir-row[data-name="docs"] .nm');
      t.eq('BRW-09 browser archive directory click stays inside the archive', await page.waitFor(`location.pathname === '${doc}bundle.zip/docs/' && !!document.querySelector('.dir-row[data-file="a.md"]')`, 8000), true);
      await realClick(page, '.dir-row[data-file="a.md"] .nm');
      t.eq('BRW-09 browser archive file renders with a doc shell', await page.waitFor(`location.pathname === '${doc}bundle.zip/docs/a.md' && document.body.dataset.page === 'doc' && !!document.querySelector('.markdown-body')`, 8000), true);
      t.eq('BRW-09 browser archive file keeps a root-relative currentPath and prefixed links', await page.evaluate(`({ current: document.body.dataset.currentPath, rootPrefix: document.body.dataset.rootPrefix, link: document.querySelector('.markdown-body a[href="${doc}guide.md"]')?.getAttribute('href'), crumb: Array.from(document.querySelectorAll('.gap-crumb a')).map((a) => a.getAttribute('href')), currentCrumb: document.querySelector('.gap-crumb .current')?.textContent })`), {
        current: 'bundle.zip/docs/a.md',
        rootPrefix: doc,
        link: `${doc}guide.md`,
        crumb: [doc, `${doc}bundle.zip/`, `${doc}bundle.zip/docs/`],
        currentCrumb: 'a.md',
      });

      // Encrypted archive prompt: prefixed cancel navigates to the parent.
      await page.goto(`${base}${rootUrl('文档', 'sub/encrypted.zip/')}`);
      t.eq('BRW-09 browser encrypted prompt renders', await page.waitFor(`document.querySelector('#archive-unlock-dialog')`, 6000), true);
      await waitForMounted(page, 'archive');
      t.eq('BRW-09 browser encrypted prompt attributes are root scoped', await page.evaluate(`(() => {
        const dialog = document.querySelector('#archive-unlock-dialog');
        return { endpoint: dialog?.getAttribute('data-archive-endpoint'), cancel: dialog?.getAttribute('data-archive-cancel'), toolbar: document.querySelector('.topbar a.brand')?.getAttribute('href') };
      })()`), { endpoint: `${doc}_archive?__mirador=archive`, cancel: `${doc}sub/`, toolbar: doc });
      await realClick(page, '#archive-unlock-cancel');
      t.eq('BRW-09 encrypted cancel returns to the prefixed parent directory', await page.waitFor(`location.pathname === '${doc}sub/' && document.body.dataset.page === 'dir'`, 8000), true);

      // README Markdown links: root-relative + relative navigate with the prefix.
      await page.goto(`${base}${rootUrl('文档', 'README.md')}`);
      t.eq('BRW-09 browser README renders', await page.waitFor(`document.body.dataset.page === 'doc' && !!document.querySelector('.markdown-body')`, 6000), true);
      await realClick(page, `.markdown-body a[href="${doc}guide.md"]`);
      t.eq('BRW-09 README root-relative link navigates under the prefix', await page.waitFor(`location.pathname === '${doc}guide.md' && document.body.dataset.page === 'doc' && document.querySelector('.markdown-body')?.textContent.includes('brw09_guide_marker')`, 8000), true);
      t.eq('BRW-09 SPA navigation keeps the root context', await page.evaluate(`({ rootPrefix: document.body.dataset.rootPrefix, rootName: document.body.dataset.rootName, current: document.body.dataset.currentPath })`), { rootPrefix: doc, rootName: '文档', current: 'guide.md' });
      await page.goto(`${base}${rootUrl('文档', 'docs/intro.md')}`);
      t.eq('BRW-09 browser intro renders', await page.waitFor(`document.body.dataset.page === 'doc' && !!document.querySelector('.markdown-body')`, 6000), true);
      await realClick(page, `.markdown-body a[href="${doc}README.md"]`);
      t.eq('BRW-09 README relative link navigates to the prefixed parent document', await page.waitFor(`location.pathname === '${doc}README.md' && document.body.dataset.page === 'doc'`, 8000), true);

      // Client-side route to a missing path keeps the prefix out of currentPath.
      await page.evaluate(`window.__miradorShell.navigate('${doc}missing-brw09')`);
      t.eq('BRW-09 client 404 renders the error page with root context', await page.waitFor(`location.pathname === '${doc}missing-brw09' && !!document.querySelector('[data-error-page="1"]')`, 8000), true);
      t.eq('BRW-09 client 404 keeps home links, brand and roots-back in the root', await page.evaluate(`(() => {
        const page = document.querySelector('[data-error-page="1"]');
        return {
          current: document.body.dataset.currentPath,
          rootPrefix: document.body.dataset.rootPrefix,
          rootName: document.body.dataset.rootName,
          home: page?.querySelector('a[href="${doc}"]')?.getAttribute('href'),
          fallback: page?.querySelector('[data-history-back]')?.getAttribute('data-history-fallback'),
          back: Boolean(document.getElementById('roots-back')),
          brand: document.querySelector('.topbar a.brand')?.getAttribute('href'),
        };
      })()`), { current: '', rootPrefix: doc, rootName: '文档', home: doc, fallback: doc, back: true, brand: doc });

      t.eq('BRW-09 browser islands report no errors', await page.evaluate(`window.__miradorIslands.errors`), []);
    });
  });

  // ---------- Single-root regression ----------
  await withServer({ root: dirs.shared, noSettings: true }, async (server) => {
    const base = server.url;
    const home = await fetchText(`${base}/`);
    t.eq('BRW-09 single root / stays the directory page', [home.status, home.text.includes('data-page="dir"'), home.text.includes('data-page="roots"')], [200, true, false]);
    for (const needle of [
      'data-root-name="root"',
      'data-root-prefix="/"',
      'data-root-home="/"',
      'data-multi-root="0"',
      'data-nav-api="/_nav"',
      'id="nav-panel" data-root="root"',
      'href="/sub/"',
      'href="/sub/?download=zip"',
      'href="/README.md"',
      'href="/README.md?download=1"',
      'href="/bundle.zip?download=1"',
    ]) {
      t.includes(`BRW-09 single root page has ${needle}`, home.text, needle);
    }
    t.excludes('BRW-09 single root page has no root prefix', home.text, 'href="/root/');
    t.excludes('BRW-09 single root page has no roots-back button', home.text, 'roots-back');
    const readme = await fetchText(`${base}/README.md`);
    for (const needle of ['href="/guide.md"', 'href="/docs/intro.md"', 'href="/"', 'src="/media/pic.png"', 'href="/README.md?download=1"', 'href="/README.md?raw=1"']) {
      t.includes(`BRW-09 single root README has ${needle}`, readme.text, needle);
    }
    t.excludes('BRW-09 single root README has no root prefix', readme.text, 'href="/root/');
    const nav = parseJson((await fetchText(`${base}/_nav?__mirador=nav`)).text);
    t.eq('BRW-09 single root nav is unprefixed', [nav?.root, navNodePath(nav?.tree, 'sub/child.md')?.href, navHrefs(nav?.tree).every((href) => !href.startsWith('/root/'))], ['root', '/sub/child.md', true]);
    const shallow = emptySection((await fetchText(`${base}/empty/`)).text);
    t.eq('BRW-09 single root shallow empty state keeps only the parent action', {
      state: /data-empty-state="([^"]*)"/.exec(shallow)?.[1],
      parent: shallow.includes('href="/" data-empty-action="parent"'),
      home: shallow.includes('data-empty-action="home"'),
    }, { state: 'shallow', parent: true, home: false });
    const deep = emptySection((await fetchText(`${base}/parent/child-empty/`)).text);
    t.eq('BRW-09 single root deep empty state keeps parent + home', {
      state: /data-empty-state="([^"]*)"/.exec(deep)?.[1],
      parent: deep.includes('href="/parent/" data-empty-action="parent"'),
      home: deep.includes('href="/" data-empty-action="home"'),
    }, { state: 'deep', parent: true, home: true });
    t.eq('BRW-09 single root never parses a root name as a prefix', (await fetchText(`${base}/root/`)).status, 404);
  });
}
