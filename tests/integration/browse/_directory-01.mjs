// BRW-01: directory listing, sorting and row layout (real binary + Chrome).
import { utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer, fetchText } from '../../support/harness.mjs';
import {
  realClick,
  pressEscape,
  waitForMounted,
  seedEmptyDirs,
  seedTree,
  writeZipFile,
  encodePath,
} from './_helpers.mjs';

const DIRS = ['.hidden', 'alpha', 'beta', 'fake.zip', 'img dir', 'node_modules', '中文目录'];
const FILES = [
  '.DS_Store',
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
  '2024-02-13T00:00:00Z',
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
  '.DS_Store',
];
const SIZE_ASC_FILES = [
  'a&b.txt',
  'a.md',
  '.DS_Store',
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
  '.DS_Store',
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
  '.DS_Store',
];
const TIME_DESC_FILES = [
  '.DS_Store',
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

  // Deterministic mtimes: directories 01..07, files 01..13 with explicit ties.
  const dirTimes = {
    '.hidden': '2024-01-06T00:00:00Z',
    alpha: '2024-01-01T00:00:00Z',
    beta: '2024-01-02T00:00:00Z',
    'img dir': '2024-01-03T00:00:00Z',
    中文目录: '2024-01-04T00:00:00Z',
    'fake.zip': '2024-01-05T00:00:00Z',
    node_modules: '2024-01-07T00:00:00Z',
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
    t.eq('BRW-01 .DS_Store is listed as a file row', rootPage.text.includes('data-file=".DS_Store"'), true);
    t.eq('BRW-01 hidden directories and SKIP_DIRS are listed', [rootPage.text.includes('data-name=".hidden"'), rootPage.text.includes('data-name="node_modules"')], [true, true]);
    t.eq('BRW-01 hidden file is visible', rootPage.text.includes('data-file=".env"'), true);
    t.eq('BRW-01 three sortable headers start with name ascending aligned to the mobile summary', [...rootPage.text.matchAll(/aria-sort="([^"]*)"/g)].map((m) => m[1]), ['ascending', 'none', 'none']);
    t.eq('BRW-01 sort buttons are server-disabled in the initial HTML', (rootPage.text.match(/class="dir-sort" type="button"/g) || []).length, 3);
    t.eq('BRW-01 sort buttons carry disabled attribute', (rootPage.text.match(/disabled>/g) || []).length >= 3, true);
    // Mobile sort toolbar + bottom sheet skeleton are server-rendered; the
    // 排序 button stays disabled until the dirrows island mounts.
    t.eq('BRW-01 server renders the mobile sort toolbar with default summary and disabled 排序 button', [
      rootPage.text.includes('class="dir-toolbar" data-dir-toolbar role="region" aria-label="目录排序"'),
      rootPage.text.includes('<span class="dir-sort-caption">当前排序：</span><span class="dir-sort-value" data-dir-sort-value>名称 · 升序</span>'),
      rootPage.text.includes('class="dir-sort-open" type="button" aria-haspopup="dialog" aria-controls="dir-sort-sheet" aria-expanded="false" disabled'),
      rootPage.text.includes('data-icon="swap_vert" aria-hidden="true"></span><span>排序</span>'),
    ], [true, true, true, true]);
    t.eq('BRW-01 server renders the hidden sorting sheet with every approved label', [
      rootPage.text.includes('class="dir-sheet-scrim" data-dir-scrim hidden'),
      rootPage.text.includes('class="dir-sheet" id="dir-sort-sheet" role="dialog" aria-modal="true" aria-labelledby="dir-sort-title" hidden'),
      rootPage.text.includes('<h2 id="dir-sort-title" tabindex="-1">排序</h2>'),
      rootPage.text.includes('class="dir-sheet-close" type="button" aria-label="关闭排序"'),
      rootPage.text.includes('id="dir-field-label">排序依据</div>'),
      rootPage.text.includes('id="dir-dir-label">排列顺序</div>'),
      rootPage.text.includes('class="dir-sort-hint" id="dir-sort-hint">名称：A → Z</p>'),
      rootPage.text.includes('class="dir-sheet-done" type="button">完成</button>'),
      (rootPage.text.match(/data-sort-field="/g) || []).length === 3,
      (rootPage.text.match(/data-sort-dir="/g) || []).length === 2,
    ], [true, true, true, true, true, true, true, true, true, true]);
    t.eq('BRW-01 toolbar lists 名称/大小/修改时间 and 升序/降序 with default radio state', [
      rootPage.text.includes('role="radio" aria-checked="true" data-sort-field="name"'),
      rootPage.text.includes('role="radio" aria-checked="false" data-sort-field="size"'),
      rootPage.text.includes('role="radio" aria-checked="false" data-sort-field="time"'),
      rootPage.text.includes('role="radio" aria-checked="true" data-sort-dir="asc">升序</button>'),
      rootPage.text.includes('role="radio" aria-checked="false" data-sort-dir="desc">降序</button>'),
    ], [true, true, true, true, true]);
    t.eq('BRW-01 toolbar sits above the list, sheet follows it; desktop header markup stays', [
      rootPage.text.indexOf('data-dir-toolbar') < rootPage.text.indexOf('class="dir-list"'),
      rootPage.text.indexOf('class="dir-list"') < rootPage.text.indexOf('class="dir-head"'),
      rootPage.text.indexOf('class="dir-head"') < rootPage.text.indexOf('id="dir-sort-sheet"'),
    ], [true, true, true]);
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
      t.eq('BRW-01 initial aria-sort marks name ascending', await sorts(), { name: 'ascending', size: 'none', time: 'none' });
      const desktopChrome = await page.evaluate(`({
        headDisplay: getComputedStyle(document.querySelector('.dir-head')).display,
        toolbarDisplay: getComputedStyle(document.querySelector('.dir-toolbar')).display,
        sheetHidden: document.getElementById('dir-sort-sheet').hidden,
        scrimHidden: document.querySelector('[data-dir-scrim]').hidden,
      })`);
      t.eq('BRW-01 desktop keeps the table header and hides the mobile toolbar and sheet',
        desktopChrome.headDisplay === 'grid' && desktopChrome.toolbarDisplay === 'none'
        && desktopChrome.sheetHidden && desktopChrome.scrimHidden, true, JSON.stringify(desktopChrome));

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
      t.eq('BRW-01 reload resets aria-sort to name ascending', await sorts(), { name: 'ascending', size: 'none', time: 'none' });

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
      checkOrder(t, 'BRW-01 time asc', await rows(), TIME_ASC_FILES, ['alpha', 'beta', 'img dir', '中文目录', 'fake.zip', '.hidden', 'node_modules']);
      await realClick(page, '.dir-sort[data-sort="time"]');
      t.eq('BRW-01 second time click sorts descending', await page.waitFor(`document.querySelector('.head-time')?.getAttribute('aria-sort') === 'descending'`, 2000), true);
      const timeDesc = await rows();
      checkOrder(t, 'BRW-01 time desc', timeDesc, TIME_DESC_FILES, ['node_modules', '.hidden', 'fake.zip', '中文目录', 'img dir', 'beta', 'alpha']);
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

      // ---------- mobile ≤720: no table header; sticky toolbar + bottom sheet ----------
      const clickAt = async (x, y) => {
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
        await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
        await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
      };
      const waitSheetOpen = () => page.waitFor(`(() => {
        const sheet = document.getElementById('dir-sort-sheet');
        return Boolean(sheet && !sheet.hidden && sheet.classList.contains('is-open')
          && sheet.getAnimations().every((animation) => animation.playState === 'finished'));
      })()`, 2500);
      const waitSheetClosed = () => page.waitFor(`document.getElementById('dir-sort-sheet')?.hidden === true
        && document.querySelector('[data-dir-scrim]')?.hidden === true`, 2500);
      const stageChoice = async (field, dir, hint) => {
        await realClick(page, `[data-sort-field="${field}"]`);
        await realClick(page, `[data-sort-dir="${dir}"]`);
        await page.waitFor(`document.getElementById('dir-sort-hint')?.textContent === ${JSON.stringify(hint)}`, 2000);
      };
      const sheetState = () => page.evaluate(`(() => {
        const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
        const sheet = document.getElementById('dir-sort-sheet');
        const scrim = document.querySelector('[data-dir-scrim]');
        const open = document.querySelector('.dir-sort-open');
        const field = sheet.querySelector('[data-sort-field][aria-checked="true"]');
        const dir = sheet.querySelector('[data-sort-dir][aria-checked="true"]');
        return {
          sheetHidden: sheet.hidden, scrimHidden: scrim.hidden, scrimDisplay: getComputedStyle(scrim).display,
          expanded: open.getAttribute('aria-expanded'),
          sheetBox: box(sheet), scrimBox: box(scrim),
          title: document.getElementById('dir-sort-title')?.textContent,
          closeLabel: sheet.querySelector('.dir-sheet-close')?.getAttribute('aria-label'),
          closeBox: box(sheet.querySelector('.dir-sheet-close')),
          doneBox: box(sheet.querySelector('.dir-sheet-done')),
          hasHandle: Boolean(sheet.querySelector('.dir-sheet-handle')),
          fieldLabels: Array.from(sheet.querySelectorAll('[data-sort-field]')).map((el) => el.textContent.trim()),
          fieldHeights: Array.from(sheet.querySelectorAll('[data-sort-field]')).map((el) => el.getBoundingClientRect().height),
          dirLabels: Array.from(sheet.querySelectorAll('[data-sort-dir]')).map((el) => el.textContent.trim()),
          dirHeights: Array.from(sheet.querySelectorAll('[data-sort-dir]')).map((el) => el.getBoundingClientRect().height),
          selectedField: field?.textContent.trim() || '', selectedDir: dir?.textContent.trim() || '',
          hint: document.getElementById('dir-sort-hint')?.textContent,
          focus: document.activeElement?.id || document.activeElement?.className || '',
          overflow: document.documentElement.scrollWidth <= innerWidth + 1,
          viewportWidth: innerWidth, viewportHeight: innerHeight,
        };
      })()`);

      await page.setViewport(390, 844);
      await page.goto(`${server.url}/`);
      await waitForMounted(page, 'dirrows');
      await page.waitFor(`!document.querySelector('.dir-sort-open')?.disabled`, 2000);
      const mobileDefault = await page.evaluate(`(() => {
        const box = (sel) => { const el = document.querySelector(sel); const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, display: cs.display }; };
        const open = document.querySelector('.dir-sort-open');
        const longRow = Array.from(document.querySelectorAll('.dir-row')).find((row) => (row.dataset.file || '').includes('非常非常长'));
        const nm = longRow?.querySelector('.nm');
        const dl = longRow?.querySelector('.row-actions .dl');
        return {
          head: box('.dir-head'), toolbar: box('.dir-toolbar'), cardTop: document.querySelector('.content-card').getBoundingClientRect().top,
          summary: document.querySelector('[data-dir-sort-value]')?.textContent,
          open: box('.dir-sort-open'), openDisabled: open.disabled, openText: open.textContent.trim(),
          openIcon: open.querySelector('.icon')?.dataset.icon, expanded: open.getAttribute('aria-expanded'),
          sheetHidden: document.getElementById('dir-sort-sheet').hidden, scrimHidden: document.querySelector('[data-dir-scrim]').hidden,
          sizeDisplay: getComputedStyle(document.querySelector('.dir-row .meta-size')).display,
          timeDisplay: getComputedStyle(document.querySelector('.dir-row .meta-time')).display,
          labelsVisible: Array.from(document.querySelectorAll('.dir-row > .row-actions .dl-label')).every((el) => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0),
          longFits: Boolean(nm && nm.scrollHeight <= nm.clientHeight + 1 && nm.scrollWidth <= nm.clientWidth + 1),
          downloadLabel: dl?.getAttribute('aria-label') || '',
          downloadVisible: Boolean(dl && dl.getBoundingClientRect().width >= 36 && getComputedStyle(dl).opacity === '1'),
          overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
        };
      })()`);
      t.eq('BRW-01 ≤720 hides the table header and shows the sticky sort toolbar with the default summary and enabled 排序 button',
        mobileDefault.head.display === 'none' && mobileDefault.toolbar.display === 'flex'
        && mobileDefault.toolbar.height >= 56 && Math.abs(mobileDefault.toolbar.top - mobileDefault.cardTop) <= 1
        && mobileDefault.summary === '名称 · 升序' && mobileDefault.openDisabled === false
        && mobileDefault.open.height >= 44 && mobileDefault.open.width >= 44
        && mobileDefault.openText === '排序' && mobileDefault.openIcon === 'swap_vert'
        && mobileDefault.expanded === 'false' && mobileDefault.sheetHidden && mobileDefault.scrimHidden
        && mobileDefault.sizeDisplay !== 'none' && mobileDefault.timeDisplay !== 'none'
        && mobileDefault.labelsVisible && mobileDefault.longFits && mobileDefault.downloadVisible
        && mobileDefault.downloadLabel === '下载 这是一个非常非常长的文件名用来测试移动端目录名称不会被截断.md'
        && mobileDefault.overflow, true, JSON.stringify(mobileDefault));
      const defaultFiles = await page.evaluate(`Array.from(document.querySelectorAll('.dir-row[data-kind="file"] .nm')).map((el) => el.textContent)`);

      await realClick(page, '.dir-sort-open');
      t.eq('BRW-01 tapping 排序 opens the bottom sheet with scrim, title, close button and default selection',
        await waitSheetOpen(), true);
      const opened = await sheetState();
      t.eq('BRW-01 sorting sheet is a labelled modal with 排序 title, 关闭排序 button and a handle',
        opened.sheetHidden === false && opened.scrimHidden === false && opened.scrimDisplay === 'block'
        && opened.expanded === 'true' && opened.title === '排序' && opened.closeLabel === '关闭排序' && opened.hasHandle
        && opened.focus === 'dir-sort-title', true, JSON.stringify(opened));
      t.eq('BRW-01 sorting sheet fits 390px with 44px close and 48px rows, segments and 完成 button',
        opened.sheetBox.left >= -0.5 && opened.sheetBox.right <= opened.viewportWidth + 0.5
        && opened.sheetBox.bottom <= opened.viewportHeight + 0.5 && opened.sheetBox.top >= 0
        && opened.closeBox.width >= 44 && opened.closeBox.height >= 44
        && opened.fieldHeights.length === 3 && opened.fieldHeights.every((height) => height >= 48)
        && opened.dirHeights.length === 2 && opened.dirHeights.every((height) => height >= 48)
        && opened.doneBox.height >= 48 && opened.overflow, true, JSON.stringify(opened));
      t.eq('BRW-01 sorting sheet lists 排序依据 名称/大小/修改时间 and 排列顺序 升序/降序 with current selections',
        opened.fieldLabels.join('|') === '名称|大小|修改时间' && opened.dirLabels.join('|') === '升序|降序'
        && opened.selectedField === '名称' && opened.selectedDir === '升序'
        && opened.hint === '名称：A → Z', true, JSON.stringify(opened));

      await realClick(page, '[data-sort-field="size"]');
      await realClick(page, '[data-sort-dir="desc"]');
      await page.waitFor(`(() => {
        const sheet = document.getElementById('dir-sort-sheet');
        return sheet?.querySelector('[data-sort-field][aria-checked="true"]')?.textContent.trim() === '大小'
          && sheet?.querySelector('[data-sort-dir][aria-checked="true"]')?.textContent.trim() === '降序'
          && document.getElementById('dir-sort-hint')?.textContent === '大小：大 → 小';
      })()`, 2000);
      const pending = await page.evaluate(`(() => {
        const sheet = document.getElementById('dir-sort-sheet');
        return {
          summary: document.querySelector('[data-dir-sort-value]')?.textContent,
          hint: document.getElementById('dir-sort-hint')?.textContent,
          selectedField: sheet.querySelector('[data-sort-field][aria-checked="true"]')?.textContent.trim() || '',
          selectedDir: sheet.querySelector('[data-sort-dir][aria-checked="true"]')?.textContent.trim() || '',
          sheetHidden: sheet.hidden, expanded: document.querySelector('.dir-sort-open').getAttribute('aria-expanded'),
          headSorts: Array.from(document.querySelectorAll('.head-col')).slice(0, 3).map((col) => col.getAttribute('aria-sort')),
          firstFile: Array.from(document.querySelectorAll('.dir-row[data-kind="file"] .nm'))[0]?.textContent,
        };
      })()`);
      t.eq('BRW-01 selecting 大小 + 降序 only stages the choice inside the sheet until 完成',
        pending.summary === '名称 · 升序' && pending.hint === '大小：大 → 小'
        && pending.selectedField === '大小' && pending.selectedDir === '降序'
        && pending.sheetHidden === false && pending.expanded === 'true'
        && pending.headSorts.join('|') === 'ascending|none|none'
        && pending.firstFile === defaultFiles[0], true, JSON.stringify(pending));
      checkOrder(t, 'BRW-01 pending mobile selection keeps the applied order', await rows(), NAME_ASC_FILES, DIRS);

      // 完成 commits the staged choice, closes, returns the list to the top and focuses 排序.
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 320`);
      await page.waitFor(`document.querySelector('.content-card').scrollTop > 0`, 1500);
      await realClick(page, '.dir-sheet-done');
      const doneClosed = await waitSheetClosed();
      const afterDone = await page.evaluate(`({
        scrollTop: document.querySelector('.content-card').scrollTop,
        focus: document.activeElement?.className || '',
        expanded: document.querySelector('.dir-sort-open').getAttribute('aria-expanded'),
        summary: document.querySelector('[data-dir-sort-value]')?.textContent,
        headSorts: Array.from(document.querySelectorAll('.head-col')).slice(0, 3).map((col) => col.getAttribute('aria-sort')),
      })`);
      t.eq('BRW-01 完成 commits the sort, closes the sheet, scrolls the list to the top and restores focus to 排序',
        doneClosed && afterDone.scrollTop === 0 && afterDone.expanded === 'false'
        && afterDone.focus.includes('dir-sort-open') && afterDone.summary === '大小 · 降序'
        && afterDone.headSorts.join('|') === 'none|descending|none', true, JSON.stringify(afterDone));
      checkOrder(t, 'BRW-01 mobile size desc after 完成', await rows(), SIZE_DESC_FILES, DIRS);

      // Reopening echoes the applied selection; dismissing cancels staged changes.
      await realClick(page, '.dir-sort-open');
      await waitSheetOpen();
      const reopened = await sheetState();
      t.eq('BRW-01 reopening the sheet echoes 大小 · 降序 and its direction hint',
        reopened.selectedField === '大小' && reopened.selectedDir === '降序' && reopened.hint === '大小：大 → 小'
        && reopened.sheetHidden === false, true, JSON.stringify(reopened));
      await stageChoice('time', 'asc', '修改时间：最早在前');
      const escPending = await page.evaluate(`({
        summary: document.querySelector('[data-dir-sort-value]')?.textContent,
        firstFile: Array.from(document.querySelectorAll('.dir-row[data-kind="file"] .nm'))[0]?.textContent,
        headSorts: Array.from(document.querySelectorAll('.head-col')).slice(0, 3).map((col) => col.getAttribute('aria-sort')),
      })`);
      t.eq('BRW-01 staging 修改时间 in the open sheet leaves the applied list, toolbar and aria-sort unchanged',
        escPending.summary === '大小 · 降序' && escPending.firstFile === 'image.png'
        && escPending.headSorts.join('|') === 'none|descending|none', true, JSON.stringify(escPending));
      await pressEscape(page);
      const escClosed = await waitSheetClosed();
      const escFocus = await page.evaluate(`({ focus: document.activeElement?.className || '', expanded: document.querySelector('.dir-sort-open').getAttribute('aria-expanded') })`);
      t.eq('BRW-01 Escape closes the sheet, discards the staged choice and returns focus to 排序',
        escClosed && escFocus.focus.includes('dir-sort-open') && escFocus.expanded === 'false'
        && (await page.evaluate(`document.querySelector('[data-dir-sort-value]')?.textContent`)) === '大小 · 降序', true, JSON.stringify(escFocus));
      checkOrder(t, 'BRW-01 Escape discard keeps the applied mobile size desc order', await rows(), SIZE_DESC_FILES, DIRS);
      await realClick(page, '.dir-sort-open');
      await waitSheetOpen();
      const reopenedAfterEsc = await sheetState();
      t.eq('BRW-01 reopening after Escape echoes the applied 大小 · 降序, not the discarded 修改时间',
        reopenedAfterEsc.selectedField === '大小' && reopenedAfterEsc.selectedDir === '降序'
        && reopenedAfterEsc.hint === '大小：大 → 小' && reopenedAfterEsc.sheetHidden === false,
        true, JSON.stringify(reopenedAfterEsc));
      await pressEscape(page);
      await waitSheetClosed();

      // Scrim click and the close button discard staged choices and restore focus.
      await realClick(page, '.dir-sort-open');
      await waitSheetOpen();
      await stageChoice('time', 'desc', '修改时间：最新在前');
      await clickAt(12, 12);
      const scrimClosed = await waitSheetClosed();
      const scrimFocus = await page.evaluate(`({ focus: document.activeElement?.className || '', summary: document.querySelector('[data-dir-sort-value]')?.textContent })`);
      t.eq('BRW-01 clicking the scrim discards the staged choice, keeps the applied sort and restores focus to 排序',
        scrimClosed && scrimFocus.focus.includes('dir-sort-open') && scrimFocus.summary === '大小 · 降序',
        true, JSON.stringify({ scrimClosed, scrimFocus }));
      checkOrder(t, 'BRW-01 scrim discard keeps the applied mobile size desc order', await rows(), SIZE_DESC_FILES, DIRS);
      await realClick(page, '.dir-sort-open');
      await waitSheetOpen();
      await stageChoice('name', 'desc', '名称：Z → A');
      await realClick(page, '.dir-sheet-close');
      const closeClosed = await waitSheetClosed();
      const closeFocus = await page.evaluate(`({ focus: document.activeElement?.className || '', expanded: document.querySelector('.dir-sort-open').getAttribute('aria-expanded'), summary: document.querySelector('[data-dir-sort-value]')?.textContent })`);
      t.eq('BRW-01 close button discards the staged choice, keeps the applied sort and restores focus to 排序',
        closeClosed && closeFocus.focus.includes('dir-sort-open') && closeFocus.expanded === 'false'
        && closeFocus.summary === '大小 · 降序', true, JSON.stringify(closeFocus));
      checkOrder(t, 'BRW-01 close-button discard keeps the applied mobile size desc order', await rows(), SIZE_DESC_FILES, DIRS);
      await realClick(page, '.dir-sort-open');
      await waitSheetOpen();
      const afterCancels = await sheetState();
      t.eq('BRW-01 reopening after cancelled changes echoes the applied 大小 · 降序',
        afterCancels.selectedField === '大小' && afterCancels.selectedDir === '降序'
        && afterCancels.hint === '大小：大 → 小' && afterCancels.sheetHidden === false,
        true, JSON.stringify(afterCancels));
      await pressEscape(page);
      await waitSheetClosed();

      // 320px: longest summary 修改时间 · 降序 fits, sheet fits, no horizontal scroll,
      // and the sticky toolbar stays pinned to the card top while rows scroll.
      await page.setViewport(320, 760);
      await page.goto(`${server.url}/`);
      await waitForMounted(page, 'dirrows');
      await page.waitFor(`!document.querySelector('.dir-sort-open')?.disabled`, 2000);
      await realClick(page, '.dir-sort-open');
      await waitSheetOpen();
      const sheet320 = await sheetState();
      t.eq('BRW-01 320px sorting sheet fits the viewport with 44/48px touch targets and no horizontal scroll',
        sheet320.sheetHidden === false && sheet320.sheetBox.left >= -0.5 && sheet320.sheetBox.right <= 320.5
        && sheet320.sheetBox.width <= 320 && sheet320.closeBox.width >= 44 && sheet320.closeBox.height >= 44
        && sheet320.fieldHeights.every((height) => height >= 48)
        && sheet320.dirHeights.every((height) => height >= 48) && sheet320.doneBox.height >= 48
        && sheet320.overflow, true, JSON.stringify(sheet320));
      await realClick(page, '[data-sort-field="time"]');
      await realClick(page, '[data-sort-dir="desc"]');
      await page.waitFor(`document.getElementById('dir-sort-hint')?.textContent === '修改时间：最新在前'`, 2000);
      const pending320 = await page.evaluate(`({
        summary: document.querySelector('[data-dir-sort-value]')?.textContent,
        firstFile: Array.from(document.querySelectorAll('.dir-row[data-kind="file"] .nm'))[0]?.textContent,
      })`);
      t.eq('BRW-01 320px selecting 修改时间 + 降序 stays pending before 完成',
        pending320.summary === '名称 · 升序' && pending320.firstFile === NAME_ASC_FILES[0],
        true, JSON.stringify(pending320));
      checkOrder(t, 'BRW-01 320px pending selection keeps the default order', await rows(), NAME_ASC_FILES, DIRS);
      await realClick(page, '.dir-sheet-done');
      await waitSheetClosed();
      await page.waitFor(`document.querySelector('[data-dir-sort-value]')?.textContent === '修改时间 · 降序'`, 2000);
      checkOrder(t, 'BRW-01 320px mobile time desc after 完成', await rows(), TIME_DESC_FILES,
        ['node_modules', '.hidden', 'fake.zip', '中文目录', 'img dir', 'beta', 'alpha']);
      const narrow = await page.evaluate(`(() => {
        const summary = document.querySelector('.dir-sort-summary').getBoundingClientRect();
        const open = document.querySelector('.dir-sort-open').getBoundingClientRect();
        const toolbar = document.querySelector('.dir-toolbar');
        const longRow = Array.from(document.querySelectorAll('.dir-row')).find((row) => (row.dataset.file || '').includes('非常非常长'));
        const nm = longRow?.querySelector('.nm');
        const dl = longRow?.querySelector('.row-actions .dl');
        return {
          value: document.querySelector('[data-dir-sort-value]')?.textContent,
          summaryRight: summary.right, buttonLeft: open.left, buttonRight: open.right,
          buttonHeight: open.height,
          toolbarScrollWidth: toolbar.scrollWidth, toolbarClientWidth: toolbar.clientWidth,
          longFits: Boolean(nm && nm.scrollHeight <= nm.clientHeight + 1 && nm.scrollWidth <= nm.clientWidth + 1),
          downloadVisible: Boolean(dl && dl.getBoundingClientRect().width >= 36 && getComputedStyle(dl).opacity === '1'),
          downloadLabel: dl?.getAttribute('aria-label') || '',
          overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
        };
      })()`);
      t.eq('BRW-01 320px 修改时间 · 降序 summary fits beside 排序 with no overlap or horizontal scroll',
        narrow.value === '修改时间 · 降序' && narrow.summaryRight <= narrow.buttonLeft
        && narrow.buttonRight <= 320 + 0.5 && narrow.buttonHeight >= 44
        && narrow.toolbarScrollWidth <= narrow.toolbarClientWidth + 1
        && narrow.longFits && narrow.downloadVisible
        && narrow.downloadLabel === '下载 这是一个非常非常长的文件名用来测试移动端目录名称不会被截断.md'
        && narrow.overflow, true, JSON.stringify(narrow));
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 220`);
      await page.waitFor(`document.querySelector('.content-card').scrollTop > 0`, 1500);
      const sticky = await page.evaluate(`(() => {
        const toolbar = document.querySelector('.dir-toolbar').getBoundingClientRect();
        const card = document.querySelector('.content-card').getBoundingClientRect();
        return { toolbarTop: toolbar.top, cardTop: card.top + document.querySelector('.content-card').clientTop, scrollTop: document.querySelector('.content-card').scrollTop };
      })()`);
      t.eq('BRW-01 mobile toolbar stays pinned to the card top while the list scrolls',
        sticky.scrollTop > 0 && Math.abs(sticky.toolbarTop - sticky.cardTop) <= 1, true, JSON.stringify(sticky));

      // One shared state: sort on the desktop header, then resize to mobile.
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/`);
      await waitForMounted(page, 'dirrows');
      await page.waitFor(`!document.querySelector('.dir-sort')?.disabled`, 3000);
      await realClick(page, '.dir-sort[data-sort="size"]');
      await page.waitFor(`document.querySelector('.head-size')?.getAttribute('aria-sort') === 'ascending'`, 2000);
      await realClick(page, '.dir-sort[data-sort="size"]');
      await page.waitFor(`document.querySelector('.head-size')?.getAttribute('aria-sort') === 'descending'`, 2000);
      await page.setViewport(390, 844);
      await page.waitFor(`(() => {
        const toolbar = document.querySelector('.dir-toolbar');
        return toolbar && getComputedStyle(toolbar).display === 'flex'
          && document.querySelector('[data-dir-sort-value]')?.textContent === '大小 · 降序';
      })()`, 2500);
      checkOrder(t, 'BRW-01 desktop-to-mobile shared sort state', await rows(), SIZE_DESC_FILES, DIRS);
      t.eq('BRW-01 desktop header sort is reflected in the mobile toolbar and sheet after resize',
        await page.evaluate(`(() => {
          const head = document.querySelector('.head-size');
          return head?.getAttribute('aria-sort') === 'descending'
            && document.querySelector('[data-dir-sort-value]')?.textContent === '大小 · 降序';
        })()`), true);
    });

    // First paint with app.js blocked (D10): a real browser navigation to `/`
    // is served the app-shell (no JS fallback has been removed; see UI-12),
    // while `?download=1` / non-navigation HTTP requests receive the full
    // server-rendered page. Both paths are asserted separately.
    const noJs = await ctx.browser.openPage();
    try {
      await noJs.send('Network.enable');
      await noJs.send('Network.setBlockedURLs', { urls: ['*/_assets/app.js*'] });
      await noJs.setViewport(390, 844);
      // Real navigation on `/`: app-shell skeleton only, no rows/toolbar.
      await noJs.goto(`${server.url}/`);
      t.eq('BRW-01 real browser navigation with app.js blocked receives the app-shell',
        await noJs.waitFor(`document.body?.dataset.appShell === '1' && document.body?.dataset.islands === ''`, 5000), true);
      const shell = await noJs.evaluate(`({
        appShell: document.body?.dataset.appShell,
        islands: document.body?.dataset.islands,
        skeleton: document.body?.dataset.skeleton,
        rows: document.querySelectorAll('.dir-row').length,
        toolbar: Boolean(document.querySelector('.dir-toolbar')),
      })`);
      t.eq('BRW-01 app-shell first paint has data-skeleton=dir, no rows and no toolbar',
        shell, { appShell: '1', islands: '', skeleton: 'dir', rows: 0, toolbar: false });
      // `?download=1` on a directory is a no-op listing request but bypasses
      // the app-shell fast path, so the full server-rendered page renders with
      // app.js blocked. This is the direct SSR first paint, not a no-JS path.
      await noJs.goto(`${server.url}/?download=1`);
      await noJs.waitFor(`document.querySelectorAll('.dir-row').length > 0 && document.querySelector('.dir-toolbar')`, 5000);
      const blocked = await noJs.evaluate(`(() => ({
        islandsReady: document.documentElement.dataset.islandsReady || '',
        toolbarDisplay: getComputedStyle(document.querySelector('.dir-toolbar')).display,
        headDisplay: getComputedStyle(document.querySelector('.dir-head')).display,
        summary: document.querySelector('[data-dir-sort-value]')?.textContent,
        disabled: document.querySelector('.dir-sort-open')?.disabled,
        sheetHidden: document.getElementById('dir-sort-sheet').hidden,
        scrimHidden: document.querySelector('[data-dir-scrim]').hidden,
        rows: Array.from(document.querySelectorAll('.dir-row')).map((row) => row.dataset.name || row.dataset.file),
      }))()`);
      t.eq('BRW-01 direct SSR first paint (?download=1) keeps the mobile toolbar with default summary and disabled 排序 button',
        blocked.islandsReady === '' && blocked.toolbarDisplay === 'flex' && blocked.headDisplay === 'none'
        && blocked.summary === '名称 · 升序' && blocked.disabled === true
        && blocked.sheetHidden && blocked.scrimHidden, true, JSON.stringify(blocked));
      t.eq('BRW-01 direct SSR first paint (?download=1) keeps the server order folders first then name ascending',
        blocked.rows.join('|'), [...DIRS, ...FILES].join('|'));
    } finally {
      await noJs.close();
    }
  });
}
