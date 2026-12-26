// BRW-01: directory listing, sorting and row layout (real binary + Chrome).
import { utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer, fetchText, sleep } from '../../support/harness.mjs';
import {
  realClick,
  waitForMounted,
  seedEmptyDirs,
  seedTree,
  writeZipFile,
  encodePath,
  sleepMs,
} from './_helpers.mjs';

const DIRS = ['alpha', 'beta', 'fake.zip', 'img dir', '中文目录'];
const FILES = [
  '.env',
  'a#b.md',
  'a&b.txt',
  'a.md',
  'b.md',
  'image.png',
  'notes.txt',
  'tie-a.txt',
  'tie-b.txt',
  'z.rs',
  '中文 名称.md',
  '带 空格.png',
  '这是一个非常非常长的文件名用来测试移动端目录名称不会被截断.md',
];
const FILE_TIMES = [
  '2024-02-01T00:00:00Z',
  '2024-02-02T00:00:00Z',
  '2024-02-03T00:00:00Z',
  '2024-02-04T00:00:00Z',
  '2024-02-05T00:00:00Z',
  '2024-02-12T00:00:00Z',
  '2024-02-06T00:00:00Z',
  '2024-02-10T00:00:00Z',
  '2024-02-10T00:00:00Z',
  '2024-02-07T00:00:00Z',
  '2024-02-08T00:00:00Z',
  '2024-02-09T00:00:00Z',
  '2024-02-11T00:00:00Z',
];
const NAME_ASC_FILES = FILES;
const NAME_DESC_FILES = [
  '这是一个非常非常长的文件名用来测试移动端目录名称不会被截断.md',
  '带 空格.png',
  '中文 名称.md',
  'z.rs',
  'tie-b.txt',
  'tie-a.txt',
  'notes.txt',
  'image.png',
  'b.md',
  'a.md',
  'a&b.txt',
  'a#b.md',
  '.env',
];
const SIZE_ASC_FILES = [
  'a&b.txt',
  'a.md',
  'notes.txt',
  'a#b.md',
  '这是一个非常非常长的文件名用来测试移动端目录名称不会被截断.md',
  '中文 名称.md',
  '.env',
  'tie-a.txt',
  'tie-b.txt',
  'z.rs',
  'b.md',
  '带 空格.png',
  'image.png',
];
const SIZE_DESC_FILES = [
  'image.png',
  '带 空格.png',
  'b.md',
  'z.rs',
  'tie-a.txt',
  'tie-b.txt',
  '.env',
  '中文 名称.md',
  'a#b.md',
  '这是一个非常非常长的文件名用来测试移动端目录名称不会被截断.md',
  'notes.txt',
  'a&b.txt',
  'a.md',
];
const TIME_ASC_FILES = [
  '.env',
  'a#b.md',
  'a&b.txt',
  'a.md',
  'b.md',
  'notes.txt',
  'z.rs',
  '中文 名称.md',
  '带 空格.png',
  'tie-a.txt',
  'tie-b.txt',
  '这是一个非常非常长的文件名用来测试移动端目录名称不会被截断.md',
  'image.png',
];
const TIME_DESC_FILES = [
  'image.png',
  '这是一个非常非常长的文件名用来测试移动端目录名称不会被截断.md',
  'tie-a.txt',
  'tie-b.txt',
  '带 空格.png',
  '中文 名称.md',
  'z.rs',
  'notes.txt',
  'b.md',
  'a.md',
  'a&b.txt',
  'a#b.md',
  '.env',
];

async function prepareRoot(root) {
  await seedTree(root, {
    '.DS_Store': 'junk\n',
    'fake.zip/note.md': '# real directory named zip\n',
  });
  await writeZipFile(join(root, 'alpha', 'bundle.zip'), [
    { name: 'docs/a.md', data: '# Archive A\n' },
    { name: 'docs/sub/b.md', data: '# Archive B\n' },
  ]);
  const many = {};
  for (let index = 0; index < 30; index += 1) {
    many[`alpha/many/file-${String(index).padStart(2, '0')}.md`] = `# ${index}\n`;
  }
  await seedTree(root, many);

  // Deterministic mtimes: directories 01..05, files 01..12 with explicit ties.
  const dirTimes = {
    alpha: '2024-01-01T00:00:00Z',
    beta: '2024-01-02T00:00:00Z',
    'img dir': '2024-01-03T00:00:00Z',
    中文目录: '2024-01-04T00:00:00Z',
    'fake.zip': '2024-01-05T00:00:00Z',
  };
  for (const [name, time] of Object.entries(dirTimes)) {
    const date = new Date(time);
    await utimes(join(root, name), date, date);
  }
  for (let index = 0; index < FILES.length; index += 1) {
    const date = new Date(FILE_TIMES[index]);
    await utimes(join(root, FILES[index]), date, date);
  }
}

function checkOrder(t, label, rows, expectedFiles, expectedDirs) {
  t.eq(
    `${label}: directories sort first, name ascending`,
    rows.filter((row) => row.kind === 'dir').map((row) => row.name),
    expectedDirs,
  );
  t.eq(
    `${label}: files follow in the expected order`,
    rows.filter((row) => row.kind === 'file').map((row) => row.name),
    expectedFiles,
  );
  t.eq(
    `${label}: no file row precedes a directory row`,
    rows.every((row, index) => index === 0 || row.kind !== 'dir' || rows[index - 1].kind === 'dir'),
    true,
  );
}

export async function runBrw01(t, ctx) {
  const root = ctx.fixtureRoot;
  await prepareRoot(root);

  await withServer({ root, noSettings: true }, async (server) => {
    // ---------- HTTP contract ----------
    const rootPage = await fetchText(`${server.url}/`);
    t.eq('BRW-01 root listing is 200 HTML', [rootPage.status, rootPage.text.includes('class="dir-head"')], [200, true]);
    t.eq('BRW-01 server order: folders first then files', [...rootPage.text.matchAll(/data-(?:kind="dir" data-name|file)="([^"]+)"/g)].map((m) => m[1]), [...DIRS, ...FILES.map((name) => name.replaceAll("&", "&amp;"))]);
    t.eq('BRW-01 .DS_Store is not a row', rootPage.text.includes('data-file=".DS_Store"'), false);
    t.eq('BRW-01 hidden directories and SKIP_DIRS are filtered', [rootPage.text.includes('data-name=".hidden"'), rootPage.text.includes('data-name="node_modules"')], [false, false]);
    t.eq('BRW-01 hidden file is visible', rootPage.text.includes('data-file=".env"'), true);
    t.eq('BRW-01 three sortable headers start unsorted', [...rootPage.text.matchAll(/aria-sort="([^"]*)"/g)].map((m) => m[1]), ['none', 'none', 'none']);
    t.eq('BRW-01 sort buttons are server-disabled without JS', (rootPage.text.match(/class="dir-sort" type="button"/g) || []).length, 3);
    t.eq('BRW-01 sort buttons carry disabled attribute', (rootPage.text.match(/disabled>/g) || []).length >= 3, true);
    const alphaRow = /<div class="dir-row" data-kind="dir" data-name="alpha"[\s\S]*?<\/div>/.exec(rootPage.text)?.[0] || '';
    t.eq('BRW-01 folder rows show an em dash for size', [alphaRow.includes('class="meta-size">—</span>'), alphaRow.includes('data-size=')], [true, false]);
    t.eq('BRW-01 folder rows carry data-name, zip action and generic scene', [alphaRow.includes('data-name="alpha"'), alphaRow.includes('href="/alpha/?download=zip"'), alphaRow.includes('data-zip="1"'), alphaRow.includes('data-loading-scene="generic"')], [true, true, true, true]);
    t.eq('BRW-01 special hrefs are encoded', [
      rootPage.text.includes('href="/a%23b.md"'),
      rootPage.text.includes('href="/a&amp;b.txt"'),
      rootPage.text.includes('href="/%E4%B8%AD%E6%96%87%20%E5%90%8D%E7%A7%B0.md"'),
      rootPage.text.includes('href="/%E5%B8%A6%20%E7%A9%BA%E6%A0%BC.png"'),
    ], [true, true, true, true]);
    t.eq('BRW-01 hrefs never contain double slashes', rootPage.text.includes('href="//'), false);

    // No pagination: all 30 generated files are rendered at once.
    const manyPage = await fetchText(`${server.url}/alpha/many/`);
    t.eq('BRW-01 large directory lists every row', (manyPage.text.match(/class="dir-row"/g) || []).length, 30);
    t.eq('BRW-01 large directory has no pagination controls', ['cursor=', '分页', '下一页', '加载更多', 'pagination'].filter((marker) => manyPage.text.includes(marker)), []);
    t.eq('BRW-01 large directory includes first and last entries', [manyPage.text.includes('data-file="file-00.md"'), manyPage.text.includes('data-file="file-29.md"')], [true, true]);

    // Special paths and archive virtual directories.
    for (const rel of ['中文目录', 'img dir', 'a#b.md', 'a&b.txt']) {
      const reply = await fetchText(`${server.url}/${encodePath(rel)}${rel.includes('.') ? '' : '/'}`);
      t.eq(`BRW-01 special path ${rel} is reachable`, reply.status, 200);
    }
    const nestedImage = await fetchText(`${server.url}/img%20dir/`);
    t.eq('BRW-01 nested special path href is encoded without double slash', nestedImage.text.includes('href="/img%20dir/nested%20pic.png"'), true);

    const redirect = await fetch(`${server.url}/alpha?x=1&y=a%20b`, { redirect: 'manual' });
    t.eq('BRW-01 directory without slash redirects 301 and keeps query', [redirect.status, redirect.headers.get('location')], [301, '/alpha/?x=1&y=a%20b']);
    const encodedRedirect = await fetch(`${server.url}/${encodePath('中文目录')}?download=1`, { redirect: 'manual' });
    t.eq('BRW-01 encoded directory redirect keeps encoded path and query', [encodedRedirect.status, encodedRedirect.headers.get('location')], [301, `/${encodePath('中文目录')}/?download=1`]);
    t.eq('BRW-01 file with trailing slash is 404', [(await fetch(`${server.url}/a.md/`)).status, (await fetch(`${server.url}/a.md%2f`)).status], [404, 404]);

    // `?zip=1` / `?download=1` are not folder downloads.
    const zipFalse = await fetch(`${server.url}/alpha/?zip=1`);
    const zipFalseText = await zipFalse.text();
    t.eq('BRW-01 ?zip=1 renders the listing, not a zip', [zipFalse.status, zipFalse.headers.get('content-type')?.startsWith('text/html'), zipFalseText.includes('class="dir-head"'), zipFalseText.startsWith('PK')], [200, true, true, false]);
    const downloadOne = await fetchText(`${server.url}/alpha/?download=1`);
    t.eq('BRW-01 ?download=1 on a directory renders the listing', [downloadOne.status, downloadOne.text.includes('data-file="child.md"'), downloadOne.text.includes('class="dir-head"')], [200, true, true]);
    const realZip = await fetch(`${server.url}/alpha/?download=zip`);
    const zipBytes = Buffer.from(await realZip.arrayBuffer());
    t.eq('BRW-01 ?download=zip downloads a zip', [realZip.status, realZip.headers.get('content-type'), zipBytes.subarray(0, 2).toString('latin1')], [200, 'application/zip', 'PK']);

    const archiveRoot = await fetchText(`${server.url}/alpha/bundle.zip/`);
    t.eq('BRW-01 archive virtual root reuses the listing shell', [archiveRoot.status, archiveRoot.text.includes('class="island-head"'), archiveRoot.text.includes('下载压缩包'), archiveRoot.text.includes('class="dir-head"')], [200, true, true, true]);
    const archiveDocs = await fetchText(`${server.url}/alpha/bundle.zip/docs/`);
    t.eq('BRW-01 archive rows use extract scenes and virtual hrefs', [
      archiveDocs.text.includes('data-file="a.md"'),
      archiveDocs.text.includes('href="/alpha/bundle.zip/docs/sub/"'),
      archiveDocs.text.includes('href="/alpha/bundle.zip/docs/sub/?download=zip"'),
      archiveDocs.text.includes('data-loading-scene="extract"'),
    ], [true, true, true, true]);
    const fakeZip = await fetchText(`${server.url}/fake.zip/`);
    t.eq('BRW-01 real directory named *.zip stays a real listing', [fakeZip.status, fakeZip.text.includes('data-file="note.md"'), fakeZip.text.includes('下载压缩包')], [200, true, false]);
    const fakeNote = await fetchText(`${server.url}/fake.zip/note.md`);
    t.eq('BRW-01 file inside a real *.zip directory renders normally', [fakeNote.status, fakeNote.text.includes('class="markdown-body"')], [200, true]);

    // ---------- Browser layout & sorting ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/`);
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-01 dirrows island enables the sort buttons', await page.waitFor(`!document.querySelector('.dir-sort')?.disabled`, 3000), true);
      t.eq('BRW-01 islands report no errors', await page.evaluate(`window.__miradorIslands.errors`), []);
      t.eq('BRW-01 mounted dirrows', await page.evaluate(`window.__miradorIslands.mounted.includes('dirrows')`), true);

      const rows = () => page.evaluate(`Array.from(document.querySelectorAll('.dir-row')).map((row) => ({
        kind: row.dataset.kind,
        name: row.dataset.file || row.dataset.name,
        size: row.dataset.size ?? null,
        mtime: Number(row.dataset.mtime || 0),
      }))`);
      const sorts = () => page.evaluate(`({ name: document.querySelector('.head-name').getAttribute('aria-sort'), size: document.querySelector('.head-size').getAttribute('aria-sort'), time: document.querySelector('.head-time').getAttribute('aria-sort') })`);

      const initial = await rows();
      checkOrder(t, 'BRW-01 initial', initial, NAME_ASC_FILES, DIRS);
      t.eq('BRW-01 initial aria-sort is none', await sorts(), { name: 'none', size: 'none', time: 'none' });

      // Five-column geometry: header and rows share the same grid; icon block 40px.
      const geometry = await page.evaluate(`(() => {
        const head = document.querySelector('.dir-head');
        const row = document.querySelector('.dir-row');
        const cols = (el) => getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length;
        const pos = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height }; };
        const headerName = pos(head.querySelector('.head-name'));
        const headerSize = pos(head.querySelector('.head-size'));
        const headerTime = pos(head.querySelector('.head-time'));
        const rowName = pos(row.querySelector('.nm'));
        const rowSize = pos(row.querySelector('.meta-size'));
        const rowTime = pos(row.querySelector('.meta-time'));
        const icon = row.querySelector('.file-icon');
        return {
          headCols: cols(head), rowCols: cols(row),
          headChildren: head.children.length, rowChildren: row.children.length,
          nameAligned: Math.abs(headerName.left - rowName.left) <= 2,
          sizeRightAligned: Math.abs(headerSize.right - rowSize.right) <= 2,
          timeRightAligned: Math.abs(headerTime.right - rowTime.right) <= 2,
          icon: pos(icon),
        };
      })()`);
      t.eq('BRW-01 header has five cells and rows five columns', [geometry.headCols, geometry.rowCols, geometry.headChildren, geometry.rowChildren], [5, 5, 5, 5]);
      t.eq('BRW-01 name/size/time columns align between head and rows', [geometry.nameAligned, geometry.sizeRightAligned, geometry.timeRightAligned], [true, true, true]);
      t.eq('BRW-01 desktop file icon uses a 40px neutral block', [geometry.icon.width, geometry.icon.height], [40, 40]);

      // Name: first click descends; folders stay first; URL never changes and sorting is not persisted.
      const urlBefore = await page.evaluate(`location.href`);
      await realClick(page, '.dir-sort[data-sort="name"]');
      t.eq('BRW-01 first name click sorts descending', await page.waitFor(`document.querySelector('.head-name')?.getAttribute('aria-sort') === 'descending'`, 2000), true);
      const nameDesc = await rows();
      checkOrder(t, 'BRW-01 name desc', nameDesc, NAME_DESC_FILES, [...DIRS].reverse());
      t.eq('BRW-01 sorting marks only the active column', await sorts(), { name: 'descending', size: 'none', time: 'none' });
      t.eq('BRW-01 sorting does not modify the URL', await page.evaluate(`location.href`), urlBefore);
      t.eq('BRW-01 sorting does not write localStorage/sessionStorage', await page.evaluate(`[localStorage.length, sessionStorage.length]`), [0, 0]);

      await page.reload();
      await waitForMounted(page, 'dirrows');
      await page.waitFor(`!document.querySelector('.dir-sort')?.disabled`, 3000);
      checkOrder(t, 'BRW-01 reload resets', await rows(), NAME_ASC_FILES, DIRS);
      t.eq('BRW-01 reload resets aria-sort', await sorts(), { name: 'none', size: 'none', time: 'none' });

      // Size: first click asc, second desc; folder-first and tie-by-name always hold.
      await realClick(page, '.dir-sort[data-sort="size"]');
      t.eq('BRW-01 first size click sorts ascending', await page.waitFor(`document.querySelector('.head-size')?.getAttribute('aria-sort') === 'ascending'`, 2000), true);
      checkOrder(t, 'BRW-01 size asc', await rows(), SIZE_ASC_FILES, DIRS);
      await realClick(page, '.dir-sort[data-sort="size"]');
      t.eq('BRW-01 second size click sorts descending', await page.waitFor(`document.querySelector('.head-size')?.getAttribute('aria-sort') === 'descending'`, 2000), true);
      const sizeDesc = await rows();
      checkOrder(t, 'BRW-01 size desc', sizeDesc, SIZE_DESC_FILES, DIRS);
      const sizeNames = sizeDesc.map((row) => row.name);
      t.eq('BRW-01 size ties fall back to name ascending in both directions', [
        sizeNames.indexOf('a&b.txt') < sizeNames.indexOf('a.md'),
        sizeNames.indexOf('tie-a.txt') < sizeNames.indexOf('tie-b.txt'),
        sizeNames.indexOf('a#b.md') < sizeNames.indexOf('这是一个非常非常长的文件名用来测试移动端目录名称不会被截断.md'),
      ], [true, true, true]);

      // Time: first click asc, second desc; same-mtime rows tie by name ascending.
      await realClick(page, '.dir-sort[data-sort="time"]');
      t.eq('BRW-01 switching to time starts ascending and clears size', await page.waitFor(`document.querySelector('.head-time')?.getAttribute('aria-sort') === 'ascending' && document.querySelector('.head-size')?.getAttribute('aria-sort') === 'none'`, 2000), true);
      checkOrder(t, 'BRW-01 time asc', await rows(), TIME_ASC_FILES, ['alpha', 'beta', 'img dir', '中文目录', 'fake.zip']);
      await realClick(page, '.dir-sort[data-sort="time"]');
      t.eq('BRW-01 second time click sorts descending', await page.waitFor(`document.querySelector('.head-time')?.getAttribute('aria-sort') === 'descending'`, 2000), true);
      const timeDesc = await rows();
      checkOrder(t, 'BRW-01 time desc', timeDesc, TIME_DESC_FILES, ['fake.zip', '中文目录', 'img dir', 'beta', 'alpha']);
      const timeNames = timeDesc.map((row) => row.name);
      t.eq('BRW-01 equal mtimes still tie by name ascending', timeNames.indexOf('tie-a.txt') < timeNames.indexOf('tie-b.txt'), true);
      t.eq('BRW-01 still on the root URL after sorting', await page.evaluate(`location.pathname + location.search`), '/');

      // Switching keys always starts ascending.
      await realClick(page, '.dir-sort[data-sort="name"]');
      t.eq('BRW-01 switching back to name starts ascending', await page.waitFor(`document.querySelector('.head-name')?.getAttribute('aria-sort') === 'ascending'`, 2000), true);
      t.eq('BRW-01 switching key clears the previous column', await sorts(), { name: 'ascending', size: 'none', time: 'none' });
      checkOrder(t, 'BRW-01 name asc after switch', await rows(), NAME_ASC_FILES, DIRS);

      // Desktop: sticky header stays flush at the card top after scrolling.
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 320`);
      t.eq('BRW-01 sticky dir head stays at the card top after scroll', await page.waitFor(`(() => {
        const card = document.querySelector('.content-card');
        const head = document.querySelector('.dir-head');
        if (!head) return false;
        const cr = card.getBoundingClientRect();
        const hr = head.getBoundingClientRect();
        return card.scrollTop > 0 && Math.abs(hr.top - (cr.top + card.clientTop)) <= 1;
      })()`, 2000), true);

      // Mobile layout: all fields stay visible, labels show, long names wrap, no overflow.
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/`);
      await waitForMounted(page, 'dirrows');
      const mobile = await page.evaluate(`(() => {
        const style = (sel) => getComputedStyle(document.querySelector(sel));
        const rect = (sel) => document.querySelector(sel).getBoundingClientRect();
        const longRow = Array.from(document.querySelectorAll('.dir-row')).find((row) => (row.dataset.file || '').includes('非常非常长'));
        const nm = longRow?.querySelector('.nm');
        return {
          sizeDisplay: style('.dir-row .meta-size').display,
          timeDisplay: style('.dir-row .meta-time').display,
          headSizeDisplay: style('.dir-head .head-size').display,
          headTimeDisplay: style('.dir-head .head-time').display,
          sortSizeWidth: rect('.dir-head [data-sort="size"]').width,
          sortTimeWidth: rect('.dir-head [data-sort="time"]').width,
          labelsVisible: Array.from(document.querySelectorAll('.dir-row > .row-actions .dl-label')).every((el) => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0),
          longFits: Boolean(nm && nm.scrollHeight <= nm.clientHeight + 1 && nm.scrollWidth <= nm.clientWidth + 1),
          overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
        };
      })()`);
      t.eq('BRW-01 mobile keeps size/time fields and sort controls visible', [mobile.sizeDisplay !== 'none', mobile.timeDisplay !== 'none', mobile.headSizeDisplay !== 'none', mobile.headTimeDisplay !== 'none', mobile.sortSizeWidth > 0, mobile.sortTimeWidth > 0], [true, true, true, true, true, true]);
      t.eq('BRW-01 mobile row actions show text labels', mobile.labelsVisible, true);
      t.eq('BRW-01 mobile long filename wraps without clipping', mobile.longFits, true);
      t.eq('BRW-01 mobile directory has no horizontal overflow', mobile.overflow, true);
      await realClick(page, '.dir-head [data-sort="size"]');
      t.eq('BRW-01 mobile size sort reorders rows and marks the header', await page.waitFor(`document.querySelector('.head-size')?.getAttribute('aria-sort') === 'ascending' && Array.from(document.querySelectorAll('.dir-row[data-kind="file"] .nm'))[0]?.textContent === 'a&b.txt'`, 2000), true);

      // No-JS: sort controls are inert, rows keep server order and real links work.
      const noJs = await ctx.browser.openPage();
      try {
        await noJs.send('Emulation.setScriptExecutionDisabled', { value: true });
        await noJs.goto(`${server.url}/`);
        t.eq('BRW-01 no-JS keeps html.no-js, disabled sort controls and server order', await noJs.evaluate(`({
          noJs: document.documentElement.classList.contains('no-js'),
          disabled: Array.from(document.querySelectorAll('.dir-sort')).every((b) => b.disabled),
          pointerEvents: getComputedStyle(document.querySelector('.dir-sort')).pointerEvents,
          firstFile: document.querySelector('.dir-row[data-kind="file"] .nm')?.textContent,
        })`), { noJs: true, disabled: true, pointerEvents: 'none', firstFile: '.env' });
        await noJs.evaluate(`document.querySelector('.dir-sort[data-sort="size"]').click()`);
        t.eq('BRW-01 no-JS click on sort does not reorder', await noJs.evaluate(`document.querySelector('.dir-row[data-kind="file"] .nm')?.textContent`), '.env');
        await noJs.evaluate(`document.querySelector('.dir-row[data-name="alpha"] a.nm').click()`);
        t.eq('BRW-01 no-JS row link navigates', await noJs.waitFor(`location.pathname === '/alpha/' && document.readyState === 'complete'`, 5000), true);
        t.eq('BRW-01 no-JS subdirectory keeps a real parent breadcrumb', await noJs.evaluate(`document.querySelector('.crumbs a[href="/"]') !== null`), true);
      } finally {
        await noJs.close();
      }

      // 320px: fields remain visible without horizontal overflow.
      await page.setViewport(320, 640);
      await page.goto(`${server.url}/`);
      await waitForMounted(page, 'dirrows');
      t.eq('BRW-01 320px keeps fields and stays inside the viewport', await page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1 && getComputedStyle(document.querySelector('.dir-row .meta-size')).display !== 'none' && getComputedStyle(document.querySelector('.dir-row .meta-time')).display !== 'none' && document.querySelector('.dir-head .head-size').getBoundingClientRect().width > 0`), true);
    });
  });
}
