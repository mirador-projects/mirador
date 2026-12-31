// BRW-11: directory-name hits in the global search UI — real Chrome.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { sleep, withServer } from '../../support/harness.mjs';

const stateIs = (page, state, timeout = 5000) => page.waitFor(`document.querySelector('.gs-results')?.dataset.state === ${JSON.stringify(state)}`, timeout);
const typeQuery = (page, value) => page.evaluate(`(() => { const input = document.getElementById('gs-input'); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const overlayClosed = (page) => page.waitFor(`!document.querySelector('[data-gs-overlay]')`, 2000);
const activeLabel = (page) => page.evaluate(`document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label') || ''`);

async function realClick(page, selector) {
  const point = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!point) throw new Error(`missing ${selector}`);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
  return point;
}

async function enter(page) {
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
}

const rowInView = (name) => `(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => (r.dataset.file || r.dataset.name) === ${JSON.stringify(name)}); if (!row) return false; const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; })()`;

const dirRows = (page) => page.evaluate(`(() => Array.from(document.querySelectorAll('.gs-dir')).map((a) => ({ label: a.getAttribute('aria-label'), href: a.getAttribute('href'), path: a.getAttribute('data-gs-path'), icon: a.querySelector('.icon')?.getAttribute('data-icon'), text: a.querySelector('.gs-file-path')?.textContent, role: a.getAttribute('role'), lines: a.querySelectorAll('.gs-line').length, expand: a.querySelectorAll('[data-gs-expand]').length, fileClass: a.classList.contains('gs-file'), dirClass: a.classList.contains('gs-dir'), scene: a.getAttribute('data-loading-scene') })))()`);

export async function runBrw11Ui(t, ctx) {
  const root = ctx.fixtureRoot;
  await mkdir(join(root, 'docs/empty'), { recursive: true });
  await mkdir(join(root, '中文 目录/空 子目录'), { recursive: true });
  for (let index = 0; index < 40; index += 1) {
    await mkdir(join(root, `m-${String(index).padStart(2, '0')}`), { recursive: true });
  }

  await withServer({ root, unitName: 'brw11-ui' }, async (server) => {
    await ctx.withPage(async (page) => {
      const openAt = async (path) => {
        await page.goto(`${server.url}${path}`);
        await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
        await realClick(page, '#gs-trigger');
        return page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      };

      // ---------- Copy names directory hits and the aligned search scope ----------
      await openAt('/top.md');
      const copy = await page.evaluate(`(() => ({ placeholder: document.getElementById('gs-input')?.getAttribute('placeholder'), label: document.getElementById('gs-input')?.getAttribute('aria-label'), scopeHint: Boolean(document.querySelector('.gs-scope')), tabs: Array.from(document.querySelectorAll('.gs-tab')).map((b) => [b.textContent, b.getAttribute('aria-selected')]), empty: document.querySelector('.gs-state-text')?.textContent }))()`);
      t.eq('BRW-11 name scope copy and tabs, with no scope hint line', copy, { placeholder: '搜索文件名或目录名', label: '搜索文件名或目录名', scopeHint: false, tabs: [['名称', 'true'], ['内容', 'false']], empty: '输入关键词，搜索文件名或目录名。' });

      // ---------- Directory hits render as single folder rows beside file groups ----------
      await typeQuery(page, 'docs');
      await stateIs(page, 'results');
      const view = await page.evaluate(`(() => ({ summary: document.querySelector('.gs-summary')?.textContent, options: Array.from(document.querySelectorAll('[role=option]')).length, dirs: document.querySelectorAll('.gs-dir').length, groups: Array.from(document.querySelectorAll('.gs-group')).map((g) => g.getAttribute('aria-label')), sections: Array.from(document.querySelectorAll('.gs-section')).map((s) => s.getAttribute('data-gs-section')), marks: Array.from(document.querySelectorAll('.gs-dir mark')).map((m) => m.textContent), selected: document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label'), active: document.getElementById('gs-input')?.getAttribute('aria-activedescendant'), lineCount: document.querySelectorAll('.gs-line').length, badgeCount: document.querySelectorAll('.gs-file-count').length }))()`);
      t.eq('BRW-11 directory hits render as folder rows mixed into the path match section beside file groups', [view.summary, view.options, view.dirs, view.groups, view.sections, view.selected, view.active, view.lineCount, view.badgeCount], ['找到 5 个结果', 5, 3, ['docs/guide.md', 'docs/features/a.txt'], ['path'], '打开 docs 的上级目录', 'gs-opt-1', 0, 0]);
      t.eq('BRW-11 directory rows are folder-link options with a trailing slash and no content lines or expand button', await dirRows(page), [
        { label: '打开 docs 的上级目录', href: '/', path: 'docs', icon: 'folder', text: 'docs/', role: 'option', lines: 0, expand: 0, fileClass: false, dirClass: true, scene: 'generic' },
        { label: '打开 docs/empty 的上级目录', href: '/docs/', path: 'docs/empty', icon: 'folder', text: 'docs/empty/', role: 'option', lines: 0, expand: 0, fileClass: false, dirClass: true, scene: 'generic' },
        { label: '打开 docs/features 的上级目录', href: '/docs/', path: 'docs/features', icon: 'folder', text: 'docs/features/', role: 'option', lines: 0, expand: 0, fileClass: false, dirClass: true, scene: 'generic' },
      ]);
      t.eq('BRW-11 the matched directory name is highlighted with mark in directory rows', view.marks, ['docs', 'docs', 'docs']);

      // ---------- Click a root-level directory hit: parent directory + centered highlight ----------
      await realClick(page, '.gs-dir[data-gs-path="docs"]');
      const rootJump = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('docs')}`, 8000);
      const rootState = await page.evaluate(`(() => ({ highlighted: document.querySelectorAll('.dir-row.is-return').length, name: document.querySelector('.dir-row.is-return')?.dataset.name || '', record: sessionStorage.getItem('mirador:dir-return'), source: Boolean(document.querySelector('.source-wrap')), overlay: Boolean(document.querySelector('[data-gs-overlay]')) }))()`);
      t.eq('BRW-11 clicking a root-level directory hit opens its parent directory and centers + highlights the folder row, not the directory', [rootJump, rootState.highlighted, rootState.name, rootState.record, rootState.source, rootState.overlay], [true, 1, 'docs', null, false, false]);
      await sleep(2400);
      t.eq('BRW-11 the directory highlight clears after its flash window', await page.evaluate(`document.querySelectorAll('.dir-row.is-return').length`), 0);

      // ---------- Nested directory hit: parent is /docs/, folder row features highlighted ----------
      await openAt('/top.md');
      await typeQuery(page, 'features');
      await stateIs(page, 'results');
      const nestedRows = await dirRows(page);
      t.eq('BRW-11 a nested directory hit carries its relative path and the parent directory href', nestedRows.map((row) => [row.path, row.href, row.text]), [['docs/features', '/docs/', 'docs/features/']]);
      await realClick(page, '.gs-dir[data-gs-path="docs/features"]');
      const nestedJump = await page.waitFor(`location.pathname === '/docs/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('features')}`, 8000);
      t.eq('BRW-11 clicking a nested directory hit opens its parent directory and highlights the folder row instead of entering it', [nestedJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`), await page.evaluate(`Boolean(document.querySelector('.dir-row.is-return')) && !location.pathname.startsWith('/docs/features')`)], [true, null, true]);

      // ---------- Empty directory hit: searchable and highlighted in its parent listing ----------
      await openAt('/top.md');
      await typeQuery(page, 'empty');
      await stateIs(page, 'results');
      t.eq('BRW-11 an empty directory is rendered as a directory row', (await dirRows(page)).map((row) => [row.path, row.href]), [['docs/empty', '/docs/']]);
      await realClick(page, '.gs-dir[data-gs-path="docs/empty"]');
      const emptyJump = await page.waitFor(`location.pathname === '/docs/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('empty')}`, 8000);
      t.eq('BRW-11 clicking an empty-directory hit highlights the empty folder row in its parent listing', [emptyJump, await page.evaluate(`Boolean(document.querySelector('.dir-row.is-return[data-name="empty"]'))`), await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], [true, true, null]);

      // ---------- Unicode directory hit ----------
      await openAt('/top.md');
      await typeQuery(page, '中文');
      await stateIs(page, 'results');
      t.eq('BRW-11 unicode directory hits render with encoded parent hrefs', (await dirRows(page)).map((row) => [row.path, row.text]), [['中文 目录', '中文 目录/'], ['中文 目录/空 子目录', '中文 目录/空 子目录/']]);
      await realClick(page, '.gs-dir[data-gs-path="中文 目录"]');
      const unicodeJump = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('中文 目录')}`, 8000);
      t.eq('BRW-11 clicking a unicode directory hit highlights its folder row in the root listing', [unicodeJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], [true, null]);

      // ---------- Far-down directory hit: scrolled into view and highlighted ----------
      await openAt('/top.md');
      await typeQuery(page, 'm-35');
      await stateIs(page, 'results');
      t.eq('BRW-11 a far-down directory is a directory hit', (await dirRows(page)).map((row) => row.path), ['m-35']);
      await realClick(page, '.gs-dir[data-gs-path="m-35"]');
      const farReady = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('m-35')}`, 8000);
      const farState = await page.evaluate(`(() => { const row = Array.from(document.querySelectorAll('.dir-row.is-return')).find((r) => r.dataset.name === 'm-35'); const rect = row?.getBoundingClientRect(); const card = document.querySelector('.content-card'); return { highlighted: Boolean(row), visible: Boolean(rect && rect.top >= 0 && rect.bottom <= innerHeight), scrollTop: card ? Math.round(card.scrollTop) : -1, record: sessionStorage.getItem('mirador:dir-return'), source: Boolean(document.querySelector('.source-wrap')) }; })()`);
      t.eq('BRW-11 clicking a far-down directory hit scrolls the folder row into view and highlights it', [farReady, farState.highlighted, farState.visible, farState.scrollTop > 0, farState.record, farState.source], [true, true, true, true, null, false]);
      await sleep(2400);
      t.eq('BRW-11 the far-down directory highlight clears after its flash window', await page.evaluate(`document.querySelectorAll('.dir-row.is-return').length`), 0);

      // ---------- Keyboard Enter on a selected directory row ----------
      await openAt('/top.md');
      await typeQuery(page, 'docs');
      await stateIs(page, 'results');
      const selectedBefore = await activeLabel(page);
      await enter(page);
      const keyJump = await page.waitFor(`location.pathname === '/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('docs')}`, 8000);
      t.eq('BRW-11 Enter on the selected directory option opens its parent directory and highlights the folder row', [selectedBefore, keyJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], ['打开 docs 的上级目录', true, null]);

      // ---------- File results in the same query keep their existing navigation ----------
      await openAt('/top.md');
      await typeQuery(page, 'docs');
      await stateIs(page, 'results');
      await realClick(page, 'a[aria-label="打开 docs/guide.md 所在目录"]');
      const fileJump = await page.waitFor(`location.pathname === '/docs/' && !document.querySelector('[data-gs-overlay]') && document.documentElement.dataset.appReady === '1' && ${rowInView('guide.md')}`, 8000);
      t.eq('BRW-11 file headers beside directory rows still open the parent directory and highlight the file row', [fileJump, await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`)], [true, null]);
    });

    // ---------- Mobile: directory rows stay inside the sheet at 390px ----------
    await ctx.withPage(async (page) => {
      await page.setViewport(390, 844);
      await page.goto(`${server.url}/top.md`);
      await page.waitFor(`Boolean(document.getElementById('gs-trigger'))`, 4000);
      await realClick(page, '#gs-trigger');
      await page.waitFor(`document.activeElement?.id === 'gs-input'`, 2000);
      await typeQuery(page, 'docs');
      await stateIs(page, 'results');
      const mobile = await page.evaluate(`(() => { const list = document.querySelector('.gs-list'); const dir = document.querySelector('.gs-dir'); const rect = dir?.getBoundingClientRect(); return { dirs: document.querySelectorAll('.gs-dir').length, scrollWidth: document.documentElement.scrollWidth, innerWidth, listOverflow: list.scrollWidth > list.clientWidth + 1, dirInside: Boolean(rect && rect.left >= 0 && rect.right <= innerWidth + 0.5), overflowY: getComputedStyle(document.querySelector('.gs-file-path')).overflow === 'hidden' }; })()`);
      t.eq('BRW-11 mobile directory rows stay inside the full-screen sheet without horizontal overflow', [mobile.dirs, mobile.scrollWidth, mobile.innerWidth, mobile.listOverflow, mobile.dirInside], [3, 390, 390, false, true]);
    });
  });
}
