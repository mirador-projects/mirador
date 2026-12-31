// Final implementation evidence for BRW-12 dual-scope search: real release binary
// + real Chrome, real clicks/typing on a clean fixture root (no DOM injection).
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../../../..');
const { launchBrowser, startServer, withPage } = await import(pathToFileURL(join(repoRoot, 'tests/support/harness.mjs')).href);
const OUT = here;
const checks = [];
const screenshots = [];
let failures = 0;
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: String(detail) }); if (!ok) failures += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = await mkdtemp(join(tmpdir(), 'mirador-scopes-final-'));
const root = join(tmp, 'root');
const configDir = join(tmp, 'config');
await cp(join(repoRoot, 'tests/fixtures/browse/search/BRW-12/root'), root, { recursive: true });
await writeFile(join(root, 'notes-many.md'), Array.from({ length: 5 }, (_, i) => `fixture line ${i + 1}`).join('\n') + '\n', 'utf8');
await mkdir(join(root, 'docs/empty'), { recursive: true });
const server = await startServer({ root, unitName: 'scopes-final', configDir, noSettings: true });
const browser = await launchBrowser();
const waitFor = (page, expression, timeout = 8000) => page.waitFor(expression, timeout);
const shot = async (page, name) => { await page.screenshot(join(OUT, name)); screenshots.push(name); };
async function realClick(page, selector) {
  const point = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!point) throw new Error(`missing ${selector}`);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
}
async function openAt(page, server, p) {
  await page.goto(`${server.url}${p}`);
  await page.waitFor(`document.documentElement.dataset.appReady === '1' && Boolean(document.getElementById('gs-trigger'))`, 10000);
  await realClick(page, '#gs-trigger');
  await waitFor(page, `document.activeElement?.id === 'gs-input'`, 3000);
}
const typeQuery = (page, value) => page.evaluate(`(() => { const i = document.getElementById('gs-input'); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const rowInView = (name) => `(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === ${JSON.stringify(name)}); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`;

try {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    await openAt(page, server, '/notes.md');
    const empty = await page.evaluate(`(() => ({ tabs: Array.from(document.querySelectorAll('.gs-tab')).map((b) => b.textContent), active: document.querySelector('.gs-tab.is-active')?.textContent, hint: Boolean(document.querySelector('.gs-scope')), placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), text: document.querySelector('.gs-state-text')?.textContent, footHidden: document.querySelector('.gs-foot')?.hidden }))()`);
    check('default name scope: tabs, no hint line, name empty copy and hidden footer', empty.tabs.join(',') === '名称,内容' && empty.active === '名称' && !empty.hint && empty.placeholder === '搜索文件名或目录名' && empty.text === '输入关键词，搜索文件名或目录名。' && empty.footHidden === true, JSON.stringify(empty));
    await shot(page, 'desktop-01-name-empty.png');

    await typeQuery(page, 'fixture');
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 4 个结果'`);
    const nameView = await page.evaluate(`(() => ({ summary: document.querySelector('.gs-summary')?.textContent, dirs: Array.from(document.querySelectorAll('.gs-dir')).map((a) => [a.getAttribute('data-gs-path'), a.querySelector('.gs-file-path')?.textContent, a.getAttribute('href')]), files: Array.from(document.querySelectorAll('.gs-file')).map((a) => a.getAttribute('aria-label')), lines: document.querySelectorAll('.gs-line').length, buttonsInRows: document.querySelectorAll('.gs-dir button, .gs-file button').length, selected: document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label'), foot: document.querySelector('.gs-foot')?.textContent, active: document.querySelector('.gs-tab.is-active')?.textContent }))()`);
    check('name scope ranks the folder first, keeps file rows single and has no row buttons', nameView.summary === '找到 4 个结果' && JSON.stringify(nameView.dirs) === JSON.stringify([['fixture', 'fixture/', '/'], ['tests/fixtures', 'tests/fixtures/', '/tests/']]) && JSON.stringify(nameView.files) === JSON.stringify(['打开 fixture/readme.md 所在目录', '打开 tests/fixtures/a.txt 所在目录']) && nameView.lines === 0 && nameView.buttonsInRows === 0 && nameView.selected === '打开 fixture 的上级目录' && nameView.foot === '↑↓ 选择 · Enter 定位 · Esc 关闭' && nameView.active === '名称', JSON.stringify(nameView));
    await shot(page, 'desktop-02-name-results.png');

    await realClick(page, '.gs-dir[data-gs-path="fixture"]');
    const jumped = await waitFor(page, `location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('fixture')}`);
    const locate = await page.evaluate(`(() => ({ record: sessionStorage.getItem('mirador:dir-return'), name: document.querySelector('.dir-row.is-return')?.dataset.name || '', source: Boolean(document.querySelector('.source-wrap')) }))()`);
    check('clicking the name-scope folder locates and highlights it in the parent listing', jumped && locate.name === 'fixture' && locate.record === null && !locate.source, JSON.stringify(locate));
    await shot(page, 'desktop-03-name-locate.png');
    await sleep(2400);

    await openAt(page, server, '/notes.md');
    await typeQuery(page, 'fixture');
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 4 个结果'`);
    await realClick(page, ".gs-tab[data-gs-scope='content']");
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 3 个文件'`);
    const contentView = await page.evaluate(`(() => ({ summary: document.querySelector('.gs-summary')?.textContent, active: document.querySelector('.gs-tab.is-active')?.textContent, placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), value: document.getElementById('gs-input')?.value, focus: document.activeElement?.id || '', dirs: document.querySelectorAll('.gs-dir').length, groups: Array.from(document.querySelectorAll('.gs-group')).map((g) => g.getAttribute('aria-label')), lines: document.querySelectorAll('.gs-line').length, expand: document.querySelector('[data-gs-expand]')?.textContent, foot: document.querySelector('.gs-foot')?.textContent, selected: document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label') }))()`);
    check('content scope keeps the query/focus and lists only content files with lines and expand', contentView.summary === '找到 3 个文件' && contentView.active === '内容' && contentView.placeholder === '搜索文件内容' && contentView.value === 'fixture' && contentView.focus === 'gs-input' && contentView.dirs === 0 && JSON.stringify(contentView.groups) === JSON.stringify(['notes-many.md', 'notes.md', 'tests/fixtures/a.txt']) && contentView.lines === 7 && contentView.expand === '展开全部' && contentView.foot === '↑↓ 选择 · Enter 打开 · Esc 关闭' && contentView.selected === '打开 notes-many.md 所在目录', JSON.stringify(contentView));
    await shot(page, 'desktop-04-content-results.png');

    await realClick(page, '.gs-group[aria-label="notes-many.md"] [data-gs-expand]');
    const expanded = await page.waitFor(`document.querySelector('.gs-group[aria-label="notes-many.md"]')?.querySelector('[data-gs-expand]')?.textContent === '收起' && document.querySelectorAll('.gs-group[aria-label="notes-many.md"] .gs-line:not([hidden])').length === 5`, 3000);
    const expandState = await page.evaluate(`(() => { const g = document.querySelector('.gs-group[aria-label="notes-many.md"]'); const b = g?.querySelector('[data-gs-expand]'); const lines = Array.from(g?.querySelectorAll('.gs-line:not([hidden])') || []); return { expanded: b?.getAttribute('aria-expanded'), lastChild: g?.lastElementChild === b, afterLastLine: Boolean(lines.length && (lines[lines.length - 1].compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)), lines: lines.length }; })()`);
    check('展开全部 shows all matched lines with 收起 at the end of the expanded group', expanded && expandState.expanded === 'true' && expandState.lastChild && expandState.afterLastLine && expandState.lines === 5, JSON.stringify(expandState));
    await shot(page, 'desktop-05-content-expanded.png');

    await typeQuery(page, '内容关键词');
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 1 个文件'`);
    await realClick(page, ".gs-tab[data-gs-scope='name']");
    const noName = await page.waitFor(`document.querySelector('.gs-results')?.dataset.state === 'no-results' && document.querySelector('.gs-state-text')?.textContent === '没有找到匹配的文件或目录。'`);
    const noNameState = await page.evaluate(`(() => ({ placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), value: document.getElementById('gs-input')?.value, footHidden: document.querySelector('.gs-foot')?.hidden, focus: document.activeElement?.id || '' }))()`);
    check('a content-only word has no name-scope match, with name copy and focus kept in the input', noName && noNameState.placeholder === '搜索文件名或目录名' && noNameState.value === '内容关键词' && noNameState.footHidden && noNameState.focus === 'gs-input', JSON.stringify(noNameState));
    await realClick(page, ".gs-tab[data-gs-scope='content']");
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 1 个文件'`);
    await typeQuery(page, '不存在的内容zz');
    const noContent = await page.waitFor(`document.querySelector('.gs-results')?.dataset.state === 'no-results' && document.querySelector('.gs-state-text')?.textContent === '没有找到匹配的内容。'`);
    check('content no-results uses the content copy', noContent, '');

    await page.evaluate(`document.documentElement.dataset.theme = 'dark'`);
    await typeQuery(page, 'fixture');
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 4 个结果'`);
    await shot(page, 'desktop-06-dark-name.png');
    await page.evaluate(`document.documentElement.dataset.theme = 'light'`);
    const audit = await page.evaluate(`(() => ({ url: location.href, storage: Object.keys(localStorage).sort(), dirReturn: sessionStorage.getItem('mirador:dir-return') }))()`);
    check('search keeps the URL clean and stores no query state or pending dir-return record after locate was consumed', !audit.url.includes('__mirador=search') && audit.storage.length === 0 && audit.dirReturn === null, JSON.stringify(audit));
  });

  await withPage(browser, async (page) => {
    await page.setViewport(390, 844);
    await openAt(page, server, '/notes.md');
    await typeQuery(page, 'fixture');
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 4 个结果'`);
    const mobile = await page.evaluate(`(() => ({ tabs: Array.from(document.querySelectorAll('.gs-tab')).map((b) => Math.round(b.getBoundingClientRect().height)), overflow: document.documentElement.scrollWidth > innerWidth }))()`);
    check('390px name results keep 44px tabs and no horizontal overflow', mobile.tabs.every((h) => h >= 44) && !mobile.overflow, JSON.stringify(mobile));
    await shot(page, 'mobile-390-01-name-results.png');
    await realClick(page, ".gs-tab[data-gs-scope='content']");
    await waitFor(page, `document.querySelector('.gs-summary')?.textContent === '找到 3 个文件'`);
    await page.setViewport(320, 720);
    await sleep(120);
    const narrow = await page.evaluate(`(() => ({ overflow: document.documentElement.scrollWidth > innerWidth, listOverflow: document.querySelector('.gs-list').scrollWidth > document.querySelector('.gs-list').clientWidth + 1, groups: document.querySelectorAll('.gs-group').length }))()`);
    check('320px content results stay inside the sheet without horizontal overflow', !narrow.overflow && !narrow.listOverflow && narrow.groups === 3, JSON.stringify(narrow));
    await shot(page, 'mobile-320-01-content-results.png');
  });

  await writeFile(join(OUT, 'layout-check.json'), JSON.stringify({ checks, screenshots, failures, generatedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
  for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.ok ? '' : ' :: ' + c.detail}`);
  console.log(`\n${checks.filter((c) => c.ok).length}/${checks.length} checks passed; ${screenshots.length} screenshots`);
} finally {
  await browser.close().catch(() => {});
  await server.stop().catch(() => {});
  await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
}
if (failures > 0) process.exit(1);
