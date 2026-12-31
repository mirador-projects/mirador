// 搜索范围对齐 + 目录名命中（BRW-10 范围 / BRW-11）证据：真实 target/release/mirador
// + 真实 Chrome（tests/support/harness.mjs）；临时根含隐藏/生成目录、空目录、
// 符号链接、二进制与中文目录。产出 PNG、layout-check.json 与 checks 输出。
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../../..');
const { launchBrowser, startServer, withPage } = await import(pathToFileURL(join(repoRoot, 'tests/support/harness.mjs')).href);
const OUT = here;
const checks = [];
const screenshots = [];
let failures = 0;
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: String(detail) }); if (!ok) failures += 1; };
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

const tmp = await mkdtemp(join(tmpdir(), 'mirador-search-scope-'));
const root = join(tmp, 'root');
const configDir = join(tmp, 'config');
const outside = join(tmp, 'outside');
await mkdir(join(root, 'docs/features'), { recursive: true });
await mkdir(join(root, 'docs/empty'), { recursive: true });
await mkdir(join(root, '.hidden'), { recursive: true });
await mkdir(join(root, 'node_modules/pkg'), { recursive: true });
await mkdir(join(root, '中文 目录'), { recursive: true });
await mkdir(outside, { recursive: true });
await writeFile(join(root, 'docs/guide.md'), '# 目录指南\n\n这里介绍目录搜索。\n', 'utf8');
await writeFile(join(root, 'docs/features/a.txt'), '特性说明。\n', 'utf8');
await writeFile(join(root, 'top.md'), '# Top\n\n普通文件。\n', 'utf8');
await writeFile(join(root, '中文 目录/说明.md'), '# 说明\n\n普通说明。\n', 'utf8');
await writeFile(join(root, '.hidden/secret.md'), '# 隐藏目录\n\nneedle 在隐藏目录里也能命中。\n', 'utf8');
await writeFile(join(root, 'node_modules/pkg/index.js'), '// needle 在生成目录里也能命中\n', 'utf8');
await writeFile(join(root, 'image.png'), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('needle inside png')]));
await writeFile(join(outside, 'secret.md'), 'needle 根外内容\n', 'utf8');
await symlink(join(outside, 'secret.md'), join(root, 'link-out.md'));
await symlink(outside, join(root, 'linkdir'));

const server = await startServer({ root, unitName: 'search-scope-evidence', configDir, noSettings: true });
const browser = await launchBrowser();
const waitFor = (page, expression, timeout = 8000) => page.waitFor(expression, timeout);
const shot = async (page, name) => { await page.screenshot(join(OUT, name)); screenshots.push(name); };
async function realClick(page, selector) {
  const point = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!point) throw new Error(`missing ${selector}`);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
}
const openAt = async (page, path) => {
  await page.goto(server.url + path);
  await page.waitFor(`Boolean(document.getElementById('gs-trigger')) && /K/.test(document.getElementById('gs-trigger').getAttribute('data-tip') || '')`, 10000);
  await realClick(page, '#gs-trigger');
  await waitFor(page, `document.activeElement?.id === 'gs-input'`, 4000);
};
const typeQuery = (page, value) => page.evaluate(`(() => { const i = document.getElementById('gs-input'); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const rowInView = (name) => `(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === ${JSON.stringify(name)}); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`;

try {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await openAt(page, '/top.md');
    const copy = await page.evaluate(`(() => ({ placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), label: document.getElementById('gs-input')?.getAttribute('aria-label'), scope: document.querySelector('.gs-scope')?.textContent, empty: document.querySelector('.gs-state-text')?.textContent }))()`);
    check('copy names directory names and the aligned scope', copy.placeholder === '搜索文件名、目录名和内容' && copy.label === '搜索文件名、目录名和内容' && copy.scope === '当前目录 · 含隐藏/生成目录 · 文件名、目录名与文本内容' && copy.empty === '输入关键词，搜索文件名、目录名和文件内容。', JSON.stringify(copy));

    // Directory hits beside file hits (query docs -> 3 dirs + 2 files).
    await typeQuery(page, 'docs');
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 5 个结果'`);
    const docsView = await page.evaluate(`(() => { const dirs = Array.from(document.querySelectorAll('.gs-dir')); return { summary: document.querySelector('.gs-summary')?.textContent, dirs: dirs.length, groups: document.querySelectorAll('.gs-group').length, lines: document.querySelectorAll('.gs-line').length, rows: dirs.map((a) => [a.getAttribute('aria-label'), a.getAttribute('href'), a.getAttribute('data-gs-path'), a.querySelector('.gs-file-path')?.textContent, a.querySelector('.icon')?.getAttribute('data-icon')]), marks: Array.from(document.querySelectorAll('.gs-dir mark')).map((m) => m.textContent), selected: document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label'), noFileWord: !(document.querySelector('.gs-summary')?.textContent || '').includes('个文件') } })()`);
    check('query docs shows 3 directory rows beside 2 file groups with 5 results', docsView.summary === '找到 5 个结果' && docsView.dirs === 3 && docsView.groups === 2 && docsView.lines === 0 && docsView.noFileWord, JSON.stringify(docsView));
    check('directory rows are folder options with parent href, trailing slash and highlighted name', JSON.stringify(docsView.rows) === JSON.stringify([['打开 docs 的上级目录', '/', 'docs', 'docs/', 'folder'], ['打开 docs/empty 的上级目录', '/docs/', 'docs/empty', 'docs/empty/', 'folder'], ['打开 docs/features 的上级目录', '/docs/', 'docs/features', 'docs/features/', 'folder']]) && JSON.stringify(docsView.marks) === JSON.stringify(['docs', 'docs', 'docs']) && docsView.selected === '打开 docs 的上级目录', JSON.stringify({ rows: docsView.rows, marks: docsView.marks, selected: docsView.selected }));
    await shot(page, 'desktop-01-dir-hit.png');

    // Click nested directory hit -> /docs/ with features highlighted and centered.
    await realClick(page, '.gs-dir[data-gs-path="docs/features"]');
    const jumped = await waitFor(page, `location.pathname === '/docs/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('features')}`);
    const highlight = await page.evaluate(`(() => ({ record: sessionStorage.getItem('mirador:dir-return'), rows: document.querySelectorAll('.dir-row.is-return').length, name: document.querySelector('.dir-row.is-return')?.dataset.name || '', source: Boolean(document.querySelector('.source-wrap')), overlay: Boolean(document.querySelector('[data-gs-overlay]')) }))()`);
    check('clicking docs/features opens /docs/ and centers + highlights the features folder row (not the directory itself)', jumped && highlight.rows === 1 && highlight.name === 'features' && highlight.record === null && !highlight.source && !highlight.overlay, JSON.stringify(highlight));
    await shot(page, 'desktop-02-dir-highlight.png');
    await sleep(2400);
    check('the directory highlight clears after its flash window', (await page.evaluate(`document.querySelectorAll('.dir-row.is-return').length`)) === 0, '');

    // Empty directory hit -> /docs/ with empty highlighted.
    await openAt(page, '/top.md');
    await typeQuery(page, 'empty');
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 1 个结果'`);
    const emptyRows = await page.evaluate(`(() => Array.from(document.querySelectorAll('.gs-dir')).map((a) => [a.getAttribute('data-gs-path'), a.getAttribute('href')]))()`);
    await realClick(page, '.gs-dir[data-gs-path="docs/empty"]');
    const emptyJumped = await waitFor(page, `location.pathname === '/docs/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('empty')}`);
    const emptyState = await page.evaluate(`(() => ({ record: sessionStorage.getItem('mirador:dir-return'), emptyRow: Boolean(document.querySelector('.dir-row.is-return[data-name="empty"]')) }))()`);
    check('an empty directory is searchable and its row is highlighted in the parent listing', JSON.stringify(emptyRows) === JSON.stringify([['docs/empty', '/docs/']]) && emptyJumped && emptyState.emptyRow && emptyState.record === null, JSON.stringify({ emptyRows, emptyState }));

    // Hidden/generated directories are searched like the directory listing.
    await openAt(page, '/top.md');
    await typeQuery(page, 'needle');
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 2 个结果'`);
    const scopeView = await page.evaluate(`(() => ({ summary: document.querySelector('.gs-summary')?.textContent, files: Array.from(document.querySelectorAll('.gs-file')).map((a) => a.getAttribute('aria-label')), dirs: document.querySelectorAll('.gs-dir').length, lines: document.querySelectorAll('.gs-line').length }))()`);
    check('hidden and generated directories are searched: needle hits .hidden/secret.md and node_modules/pkg/index.js', scopeView.summary === '找到 2 个结果' && scopeView.dirs === 0 && scopeView.lines === 2 && scopeView.files.includes('打开 .hidden/secret.md 所在目录') && scopeView.files.includes('打开 node_modules/pkg/index.js 所在目录'), JSON.stringify(scopeView));
    await shot(page, 'desktop-03-scope-hidden-generated.png');

    // Path-only rows: binary and symlinks have no content lines and no expand button.
    await typeQuery(page, 'image');
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 1 个结果'`);
    const imageView = await page.evaluate(`(() => ({ summary: document.querySelector('.gs-summary')?.textContent, files: document.querySelectorAll('.gs-file').length, lines: document.querySelectorAll('.gs-line').length, expands: document.querySelectorAll('[data-gs-expand]').length, label: document.querySelector('.gs-file')?.getAttribute('aria-label'), href: document.querySelector('.gs-file')?.getAttribute('href') }))()`);
    check('a binary file is a path-only file row with no content lines or expand button', imageView.summary === '找到 1 个结果' && imageView.files === 1 && imageView.lines === 0 && imageView.expands === 0 && imageView.label === '打开 image.png 所在目录' && imageView.href === '/', JSON.stringify(imageView));
    await typeQuery(page, 'link');
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 2 个结果'`);
    const linkView = await page.evaluate(`(() => ({ summary: document.querySelector('.gs-summary')?.textContent, files: document.querySelectorAll('.gs-file').length, dirs: document.querySelectorAll('.gs-dir').length, lines: document.querySelectorAll('.gs-line').length, labels: Array.from(document.querySelectorAll('.gs-file')).map((a) => a.getAttribute('aria-label')) }))()`);
    check('symlinked file and directory are path-only file rows (not directory rows), with target content unread', linkView.summary === '找到 2 个结果' && linkView.files === 2 && linkView.dirs === 0 && linkView.lines === 0 && JSON.stringify(linkView.labels) === JSON.stringify(['打开 link-out.md 所在目录', '打开 linkdir 所在目录']), JSON.stringify(linkView));
    await shot(page, 'desktop-04-path-only.png');

    await typeQuery(page, '不存在zz');
    await waitFor(page, `document.querySelector('.gs-results')?.dataset.state === 'no-results'`);
    check('no-results copy names files, directories and content', (await page.evaluate(`document.querySelector('.gs-state-text')?.textContent`)) === '没有找到匹配的文件、目录或内容。', '');

    // Dark theme screenshot of the directory-hit view.
    await page.evaluate(`document.documentElement.dataset.theme = 'dark'`);
    await typeQuery(page, 'docs');
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 5 个结果'`);
    await shot(page, 'desktop-05-dark.png');
    await page.evaluate(`document.documentElement.dataset.theme = 'light'`);
  });

  // Mobile 390: directory rows inside the full-screen sheet without overflow.
  await withPage(browser, async (page) => {
    await page.setViewport(390, 844);
    await openAt(page, '/top.md');
    await typeQuery(page, 'docs');
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 5 个结果'`);
    const mobile = await page.evaluate(`(() => { const list = document.querySelector('.gs-list'); const dir = document.querySelector('.gs-dir'); const rect = dir?.getBoundingClientRect(); return { dirs: document.querySelectorAll('.gs-dir').length, scrollWidth: document.documentElement.scrollWidth, innerWidth, listOverflow: list.scrollWidth > list.clientWidth + 1, dirInside: Boolean(rect && rect.left >= 0 && rect.right <= innerWidth + 0.5) } })()`);
    check('390px directory rows stay inside the sheet without horizontal overflow', mobile.dirs === 3 && mobile.scrollWidth === 390 && mobile.innerWidth === 390 && !mobile.listOverflow && mobile.dirInside, JSON.stringify(mobile));
    await shot(page, 'mobile-390-01-dir-hit.png');
  });

  await writeFile(join(OUT, 'layout-check.json'), JSON.stringify({ checks, screenshots, failures, generatedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
  for (const item of checks) console.log(`${item.ok ? 'ok  ' : 'FAIL'} ${item.name}${item.ok ? '' : ' :: ' + item.detail}`);
  console.log(`\n${checks.filter((c) => c.ok).length}/${checks.length} checks passed; ${screenshots.length} screenshots`);
} finally {
  await browser.close().catch(() => {});
  await server.stop().catch(() => {});
  await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
}
if (failures > 0) process.exit(1);
