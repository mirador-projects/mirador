import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { copyFixture, launchBrowser, sleep, startServer } from '/Users/hpy/dev/PROJECTS/vibes/md-preview/tests/support/harness.mjs';

const REPO = '/Users/hpy/dev/PROJECTS/vibes/md-preview';
const OUT = join(REPO, 'docs/testing/evidence/2026-12-28/tester-feedback-batch2');
const STRESS = 'src_04_copy_download_minimap_scroll_and_line_target_with_extra_context_for_mobile_title_wrapping_stress_test.rs';
const longFixtureName = '这是一个非常非常长的文件名用来测试移动端目录名称不会被截断.md';
const longPath = '/非常长的目录名称用来验证移动端面包屑自动换行/another-very-long-directory-name/very-long-document-name-for-breadcrumb.md';

const browser = await launchBrowser();
const measurements = { capturedAt: new Date().toISOString(), binary: 'target/release/mirador', title: {}, dirsort: {} };

const box = `(el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: +r.left.toFixed(1), right: +r.right.toFixed(1), top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) }; }`;

// ---------------- title (UI-02 fixture copy + long stress file) ----------------
{
  const fixture = await copyFixture(join(REPO, 'tests/fixtures/ui/shell/UI-02'), 'evidence-title');
  await writeFile(join(fixture.root, STRESS), 'fn main() {}\n');
  const server = await startServer({ root: fixture.root, noSettings: true });
  measurements.title.base = server.url;
  const page = await browser.openPage();
  try {
    const titleState = () => page.evaluate(`(() => {
      const box = ${box};
      const bar = document.querySelector('.topbar');
      const host = document.querySelector('.topbar-title');
      const h1 = host?.querySelector('h1');
      const tip = document.querySelector('[data-title-tooltip]');
      const tr = box(tip);
      const barBox = box(bar);
      const cs = tip ? getComputedStyle(tip) : null;
      return {
        truncated: Boolean(h1 && h1.scrollWidth > h1.clientWidth),
        h1: box(h1), bar: barBox,
        tooltip: { exists: Boolean(tip), hidden: tip?.hidden ?? null, text: tip?.textContent || '', ...tr,
          parentIsBody: tip?.parentElement === document.body, role: tip?.getAttribute('role'),
          ariaHidden: tip?.getAttribute('aria-hidden'), placement: tip?.dataset.placement || '',
          pointerEvents: cs?.pointerEvents || '', maxWidth: cs?.maxWidth || '', whiteSpace: cs?.whiteSpace || '',
          overflowWrap: cs?.overflowWrap || '', lineHeight: cs ? parseFloat(cs.lineHeight) : 0,
          lines: tr && cs ? +(tr.height / parseFloat(cs.lineHeight)).toFixed(2) : 0,
          belowBar: Boolean(tr && tr.top >= barBox.bottom - 0.5),
          withinViewport: Boolean(tr && tr.left >= 0 && tr.right <= innerWidth + 0.5 && tr.top >= 0 && tr.bottom <= innerHeight + 0.5),
        },
      };
    })()`);

    // PC truncated hover at 1440.
    await page.setViewport(1440, 900);
    await page.goto(`${server.url}/${encodeURIComponent(STRESS)}`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('scrollbar')`, 6000);
    await page.evaluate(`document.fonts.ready.then(() => true)`);
    let state = await titleState();
    const h1 = state.h1;
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round((h1.left + h1.right) / 2), y: Math.round((h1.top + h1.bottom) / 2), button: 'none' });
    await page.waitFor(`document.querySelector('[data-title-tooltip]') && !document.querySelector('[data-title-tooltip]').hidden`, 2000);
    await sleep(120);
    state = await titleState();
    measurements.title.pcTruncatedHover = { file: STRESS, viewport: { width: 1440, height: 900 }, ...state };
    await page.screenshot(`${OUT}/title-pc-truncated-hover-1440.png`);

    // PC untruncated: doc.md.
    await page.goto(`${server.url}/doc.md`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('scrollbar')`, 6000);
    await page.evaluate(`document.fonts.ready.then(() => true)`);
    state = await titleState();
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round((state.h1.left + state.h1.right) / 2), y: Math.round((state.h1.top + state.h1.bottom) / 2), button: 'none' });
    await page.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    state = await titleState();
    measurements.title.pcUntruncatedHover = { file: 'doc.md', viewport: { width: 1440, height: 900 }, ...state };
    await page.screenshot(`${OUT}/title-pc-untruncated-1440.png`);

    // Mobile 390 / 320: long stress name and nested long path.
    const readMobileTitle = () => page.evaluate(`(() => {
      const box = ${box};
      const bar = document.querySelector('.topbar');
      const host = document.querySelector('.topbar-title');
      const currentEl = document.querySelector('.crumbs .current');
      const crumb = document.querySelector('.gap-crumb');
      const shell = document.querySelector('.shell');
      const current = box(currentEl);
      const cs = currentEl ? getComputedStyle(currentEl) : null;
      const barBox = box(bar);
      const crumbBox = box(crumb);
      const shellBox = box(shell);
      const buttons = Array.from(bar.querySelectorAll('.icon-btn, .brand')).map(box);
      return {
        topbarHeight: +barBox.height.toFixed(1),
        topbarTitleDisplay: host ? getComputedStyle(host).display : 'absent',
        currentText: currentEl?.textContent || '',
        currentBox: current,
        currentLines: current && cs ? +(current.height / parseFloat(cs.lineHeight)).toFixed(2) : 0,
        whiteSpace: cs?.whiteSpace || '', overflowWrap: cs?.overflowWrap || '', lineClamp: cs?.webkitLineClamp || '',
        currentNoClip: Boolean(currentEl && currentEl.scrollWidth <= currentEl.clientWidth + 1 && currentEl.scrollHeight <= currentEl.clientHeight + 1),
        crumbBox, shellTop: shellBox.top, gapUnderCrumb: +(shellBox.top - (current?.bottom ?? 0)).toFixed(1),
        docScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth,
        innerWidth,
        buttonsInsideBar: buttons.every((b) => b.left >= barBox.left - 0.5 && b.right <= barBox.right + 0.5 && b.top >= barBox.top - 0.5 && b.bottom <= barBox.bottom + 0.5),
        buttonsOrdered: buttons.every((b, i) => i === 0 || buttons[i - 1].right <= b.left + 0.5),
        belowBar: Boolean(crumbBox && crumbBox.top >= barBox.bottom - 0.5),
      };
    })()`);
    for (const [width, height] of [[390, 844], [320, 700]]) {
      await page.setViewport(width, height);
      await page.goto(`${server.url}/${encodeURIComponent(STRESS)}`);
      await page.waitFor(`window.__miradorIslands?.mounted.includes('scrollbar')`, 6000);
      await page.evaluate(`document.fonts.ready.then(() => true)`);
      const m = await readMobileTitle();
      measurements.title[`mobile${width}`] = { file: STRESS, viewport: { width, height }, ...m };
      await page.screenshot(`${OUT}/title-mobile-${width}-long.png`);
    }
    // Nested long path at 390 (breadcrumb links + current on its own row).
    await page.setViewport(390, 844);
    await page.goto(server.url + longPath.split('/').map(encodeURIComponent).join('/'));
    await page.waitFor(`window.__miradorIslands?.mounted.includes('scrollbar')`, 6000);
    await page.evaluate(`document.fonts.ready.then(() => true)`);
    measurements.title.mobile390LongPath = { path: longPath, ...(await readMobileTitle()) };
    await page.screenshot(`${OUT}/title-mobile-390-longpath.png`);

    // SPA navigation updates the title/current across file, directory and error pages.
    await page.setViewport(390, 844);
    await page.goto(`${server.url}/doc.md`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('scrollbar')`, 6000);
    const steps = [];
    const snapshot = async (label, path) => {
      const m = await readMobileTitle();
      steps.push({ label, path, topbarHeight: m.topbarHeight, topbarTitleDisplay: m.topbarTitleDisplay, currentText: m.currentText, currentLines: m.currentLines, currentNoClip: m.currentNoClip, docScrollWidth: m.docScrollWidth, belowBar: m.belowBar });
    };
    await snapshot('initial', '/doc.md');
    await page.evaluate(`window.__miradorShell.navigate('/sub/child.md')`);
    await page.waitFor(`document.querySelector('.crumbs .current')?.textContent === 'child.md' && document.body.dataset.currentPath === 'sub/child.md'`, 5000);
    await snapshot('nested-doc', '/sub/child.md');
    await page.evaluate(`window.__miradorShell.navigate('/')`);
    await page.waitFor(`location.pathname === '/' && document.querySelectorAll('.dir-row').length > 0`, 5000);
    await snapshot('directory-root', '/');
    await page.evaluate(`window.__miradorShell.navigate('/missing')`);
    await page.waitFor(`document.querySelector('.empty-state[data-error-page="1"]') !== null`, 5000);
    await snapshot('error-page', '/missing');
    await page.evaluate(`window.__miradorShell.navigate('/${encodeURIComponent(STRESS)}')`);
    await page.waitFor(`document.querySelector('.crumbs .current')?.textContent === ${JSON.stringify(STRESS)}`, 5000);
    await snapshot('long-file-after-spa', `/${STRESS}`);
    measurements.title.spa = steps;
    await page.screenshot(`${OUT}/title-mobile-390-spa-long.png`);
  } finally {
    await page.close();
    await server.stop();
  }
}

// ---------------- directory sorting (BRW-01 fixture copy) ----------------
{
  const fixture = await copyFixture(join(REPO, 'tests/fixtures/browse/directory/BRW-01'), 'evidence-dirsort');
  // Deterministic mtimes so 修改时间 · 降序 shows a meaningful non-name order.
  const { readdir, utimes } = await import('node:fs/promises');
  const entries = await readdir(fixture.root, { withFileTypes: true });
  const sortedDirs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const sortedFiles = entries.filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
  for (const [index, name] of sortedDirs.entries()) {
    const date = new Date(Date.UTC(2024, 0, 1 + index));
    await utimes(join(fixture.root, name), date, date);
  }
  for (const [index, name] of sortedFiles.entries()) {
    const date = new Date(Date.UTC(2024, 1, 1 + index));
    await utimes(join(fixture.root, name), date, date);
  }
  const server = await startServer({ root: fixture.root, noSettings: true });
  measurements.dirsort.base = server.url;
  const page = await browser.openPage();
  try {
    const clickAt = async (x, y) => {
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    };
    const sheetState = () => page.evaluate(`(() => {
      const box = ${box};
      const sheet = document.getElementById('dir-sort-sheet');
      const scrim = document.querySelector('[data-dir-scrim]');
      const open = document.querySelector('.dir-sort-open');
      const field = sheet.querySelector('[data-sort-field][aria-checked="true"]');
      const dir = sheet.querySelector('[data-sort-dir][aria-checked="true"]');
      const rows = Array.from(document.querySelectorAll('.dir-row'));
      const fieldButtons = Array.from(sheet.querySelectorAll('[data-sort-field]'));
      const dirButtons = Array.from(sheet.querySelectorAll('[data-sort-dir]'));
      return {
        sheetHidden: sheet.hidden, scrimHidden: scrim.hidden, expanded: open.getAttribute('aria-expanded'),
        title: document.getElementById('dir-sort-title')?.textContent,
        closeLabel: sheet.querySelector('.dir-sheet-close')?.getAttribute('aria-label'),
        closeBox: box(sheet.querySelector('.dir-sheet-close')), doneBox: box(sheet.querySelector('.dir-sheet-done')),
        sheetBox: box(sheet), scrimBox: box(scrim), viewport: { width: innerWidth, height: innerHeight },
        fieldLabels: fieldButtons.map((el) => el.textContent.trim()),
        fieldHeights: fieldButtons.map((el) => +el.getBoundingClientRect().height.toFixed(1)),
        dirLabels: dirButtons.map((el) => el.textContent.trim()),
        dirHeights: dirButtons.map((el) => +el.getBoundingClientRect().height.toFixed(1)),
        selectedField: field?.textContent.trim() || '', selectedDir: dir?.textContent.trim() || '',
        hint: document.getElementById('dir-sort-hint')?.textContent,
        focus: document.activeElement?.id || document.activeElement?.className || '',
        rows: { dirs: rows.filter((r) => r.dataset.kind === 'dir').map((r) => r.dataset.name), files: rows.filter((r) => r.dataset.kind === 'file').map((r) => r.dataset.file) },
      };
    })()`);
    const closeState = () => page.evaluate(`(() => {
      const card = document.querySelector('.content-card');
      return { sheetHidden: document.getElementById('dir-sort-sheet').hidden, scrimHidden: document.querySelector('[data-dir-scrim]').hidden,
        expanded: document.querySelector('.dir-sort-open').getAttribute('aria-expanded'),
        focus: document.activeElement?.className || '', scrollTop: card.scrollTop,
        summary: document.querySelector('[data-dir-sort-value]')?.textContent };
    })()`);
    const waitSheetOpen = () => page.waitFor(`(() => { const s = document.getElementById('dir-sort-sheet'); return s && !s.hidden && s.classList.contains('is-open') && s.getAnimations().every((a) => a.playState === 'finished'); })()`, 2500);
    const waitSheetClosed = () => page.waitFor(`document.getElementById('dir-sort-sheet')?.hidden === true && document.querySelector('[data-dir-scrim]')?.hidden === true`, 2500);

    await page.setViewport(390, 760);
    await page.goto(`${server.url}/`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('dirrows') && !document.querySelector('.dir-sort-open')?.disabled`, 6000);
    measurements.dirsort.mobile390Default = await page.evaluate(`(() => {
      const box = ${box};
      const open = document.querySelector('.dir-sort-open');
      const head = document.querySelector('.dir-head');
      const toolbar = document.querySelector('.dir-toolbar');
      const card = document.querySelector('.content-card');
      return {
        headDisplay: getComputedStyle(head).display, toolbarDisplay: getComputedStyle(toolbar).display,
        toolbarBox: box(toolbar), cardTop: +card.getBoundingClientRect().top.toFixed(1),
        summaryCaption: document.querySelector('.dir-sort-caption')?.textContent,
        summaryValue: document.querySelector('[data-dir-sort-value]')?.textContent,
        sortButton: { ...box(open), disabled: open.disabled, text: open.textContent.trim(), icon: open.querySelector('.icon')?.dataset.icon, expanded: open.getAttribute('aria-expanded') },
        sheetHidden: document.getElementById('dir-sort-sheet').hidden, scrimHidden: document.querySelector('[data-dir-scrim]').hidden,
        headSorts: Array.from(document.querySelectorAll('.head-col')).slice(0, 3).map((col) => col.getAttribute('aria-sort')),
        overflow: document.documentElement.scrollWidth <= innerWidth + 1,
      };
    })()`);
    await page.screenshot(`${OUT}/dirsort-mobile-390-default.png`);

    await page.evaluate(`document.querySelector('.dir-sort-open').click()`);
    await waitSheetOpen();
    await sleep(120);
    measurements.dirsort.sheetOpened390 = { viewport: { width: 390, height: 760 }, ...(await sheetState()) };
    await page.screenshot(`${OUT}/dirsort-mobile-390-sheet.png`);

    const appliedState = async () => ({
      headSorts: await page.evaluate(`Array.from(document.querySelectorAll('.head-col')).slice(0, 3).map((col) => col.getAttribute('aria-sort'))`),
      toolbarText: await page.evaluate(`document.querySelector('[data-dir-sort-value]')?.textContent`),
      firstFiles: await page.evaluate(`Array.from(document.querySelectorAll('.dir-row[data-kind="file"] .nm')).slice(0, 4).map((el) => el.textContent)`),
    });
    const stage = async (field, dir, hint) => {
      await page.evaluate(`document.querySelector('[data-sort-field="${field}"]').click(); document.querySelector('[data-sort-dir="${dir}"]').click()`);
      await page.waitFor(`document.getElementById('dir-sort-hint')?.textContent === ${JSON.stringify(hint)}`, 2000);
    };
    await stage('size', 'desc', '大小：大 → 小');
    await sleep(100);
    // Selecting inside the sheet only stages the choice; list and toolbar keep
    // the applied sort until 完成.
    measurements.dirsort.pendingSizeDesc390 = { ...(await sheetState()), ...(await appliedState()) };
    await page.screenshot(`${OUT}/dirsort-mobile-390-size-desc-sheet.png`);

    // 完成 commits the staged choice, closes, returns the list to the top and focuses 排序.
    await page.evaluate(`document.querySelector('.content-card').scrollTop = 320`);
    await page.waitFor(`document.querySelector('.content-card').scrollTop > 0`, 1500);
    await page.evaluate(`document.querySelector('.dir-sheet-done').click()`);
    await waitSheetClosed();
    await page.waitFor(`document.querySelector('[data-dir-sort-value]')?.textContent === '大小 · 降序'`, 2000);
    await sleep(80);
    measurements.dirsort.done390 = { ...(await closeState()), ...(await appliedState()) };
    await page.screenshot(`${OUT}/dirsort-mobile-390-size-desc.png`);

    // Reopen echo.
    await page.evaluate(`document.querySelector('.dir-sort-open').click()`);
    await waitSheetOpen();
    await sleep(120);
    measurements.dirsort.reopen390 = await sheetState();
    await page.screenshot(`${OUT}/dirsort-mobile-390-reopen.png`);
    // Esc close: stage a different choice first; dismissal must discard it.
    await stage('time', 'asc', '修改时间：最早在前');
    measurements.dirsort.pendingBeforeEsc390 = await appliedState();
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await waitSheetClosed();
    await sleep(80);
    measurements.dirsort.esc390 = { ...(await closeState()), ...(await appliedState()) };
    await page.evaluate(`document.querySelector('.dir-sort-open').click()`);
    await waitSheetOpen();
    measurements.dirsort.reopenAfterEsc390 = await sheetState();
    await page.evaluate(`document.querySelector('.dir-sheet-close').click()`);
    await waitSheetClosed();
    await sleep(80);
    // Scrim close: stage 修改时间 + 降序, then dismiss; applied sort must stay 大小 · 降序.
    await page.evaluate(`document.querySelector('.dir-sort-open').click()`);
    await waitSheetOpen();
    await stage('time', 'desc', '修改时间：最新在前');
    await clickAt(12, 12);
    await waitSheetClosed();
    await sleep(80);
    measurements.dirsort.scrim390 = { ...(await closeState()), ...(await appliedState()) };
    // Close button: stage 名称 + 降序, then dismiss; applied sort must stay 大小 · 降序.
    await page.evaluate(`document.querySelector('.dir-sort-open').click()`);
    await waitSheetOpen();
    await stage('name', 'desc', '名称：Z → A');
    await page.evaluate(`document.querySelector('.dir-sheet-close').click()`);
    await waitSheetClosed();
    await sleep(80);
    measurements.dirsort.closeButton390 = { ...(await closeState()), ...(await appliedState()) };

    // 320: longest summary 修改时间 · 降序 + sheet fit + sticky.
    await page.setViewport(320, 760);
    await page.goto(`${server.url}/`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('dirrows') && !document.querySelector('.dir-sort-open')?.disabled`, 6000);
    await page.evaluate(`document.querySelector('.dir-sort-open').click()`);
    await waitSheetOpen();
    await sleep(120);
    measurements.dirsort.sheetOpened320 = { viewport: { width: 320, height: 760 }, ...(await sheetState()) };
    await page.screenshot(`${OUT}/dirsort-mobile-320-sheet.png`);
    await page.evaluate(`document.querySelector('[data-sort-field="time"]').click(); document.querySelector('[data-sort-dir="desc"]').click()`);
    await page.waitFor(`document.getElementById('dir-sort-hint')?.textContent === '修改时间：最新在前'`, 2000);
    measurements.dirsort.pendingTimeDesc320 = {
      ...(await appliedState()),
      selectedField: await page.evaluate(`document.querySelector('#dir-sort-sheet [data-sort-field][aria-checked="true"]')?.textContent.trim() || ''`),
      selectedDir: await page.evaluate(`document.querySelector('#dir-sort-sheet [data-sort-dir][aria-checked="true"]')?.textContent.trim() || ''`),
    };
    await page.evaluate(`document.querySelector('.dir-sheet-done').click()`);
    await waitSheetClosed();
    await page.waitFor(`document.querySelector('[data-dir-sort-value]')?.textContent === '修改时间 · 降序'`, 2000);
    await sleep(80);
    const narrow = await page.evaluate(`(() => {
      const box = ${box};
      const summary = document.querySelector('.dir-sort-summary');
      const open = document.querySelector('.dir-sort-open');
      const toolbar = document.querySelector('.dir-toolbar');
      const card = document.querySelector('.content-card');
      return {
        summary: document.querySelector('[data-dir-sort-value]')?.textContent,
        summaryBox: box(summary), buttonBox: box(open),
        fits: summary.getBoundingClientRect().right <= open.getBoundingClientRect().left,
        toolbarScrollWidth: toolbar.scrollWidth, toolbarClientWidth: toolbar.clientWidth,
        overflow: document.documentElement.scrollWidth <= innerWidth + 1,
        bodyScrollWidth: document.body.scrollWidth, innerWidth,
        rows: { dirs: Array.from(document.querySelectorAll('.dir-row[data-kind="dir"]')).map((r) => r.dataset.name), files: Array.from(document.querySelectorAll('.dir-row[data-kind="file"]')).map((r) => r.dataset.file) },
        cardTop: +card.getBoundingClientRect().top.toFixed(1),
        toolbarTop: +toolbar.getBoundingClientRect().top.toFixed(1),
      };
    })()`);
    await page.evaluate(`document.querySelector('.content-card').scrollTop = 220`);
    await page.waitFor(`document.querySelector('.content-card').scrollTop > 0`, 1500);
    await sleep(100);
    narrow.sticky = await page.evaluate(`(() => {
      const toolbar = document.querySelector('.dir-toolbar').getBoundingClientRect();
      const card = document.querySelector('.content-card');
      return { toolbarTop: +toolbar.top.toFixed(1), cardTop: +(card.getBoundingClientRect().top + card.clientTop).toFixed(1), scrollTop: card.scrollTop };
    })()`);
    measurements.dirsort.mobile320TimeDesc = narrow;
    await page.screenshot(`${OUT}/dirsort-mobile-320-time-desc.png`);

    // Desktop unchanged.
    await page.setViewport(1440, 900);
    await page.goto(`${server.url}/`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('dirrows') && !document.querySelector('.dir-sort')?.disabled`, 6000);
    measurements.dirsort.desktop1440 = await page.evaluate(`(() => {
      const box = ${box};
      const head = document.querySelector('.dir-head');
      const toolbar = document.querySelector('.dir-toolbar');
      return {
        headDisplay: getComputedStyle(head).display, headBox: box(head),
        headColumns: getComputedStyle(head).gridTemplateColumns.split(' ').filter(Boolean).length,
        headSorts: Array.from(head.querySelectorAll('.head-col')).slice(0, 3).map((col) => col.getAttribute('aria-sort')),
        headLabels: Array.from(head.querySelectorAll('.head-col')).map((col) => col.textContent.trim()),
        toolbarDisplay: getComputedStyle(toolbar).display, toolbarBox: box(toolbar),
        sheetHidden: document.getElementById('dir-sort-sheet').hidden, scrimHidden: document.querySelector('[data-dir-scrim]').hidden,
        rows: { dirs: Array.from(document.querySelectorAll('.dir-row[data-kind="dir"]')).map((r) => r.dataset.name), files: Array.from(document.querySelectorAll('.dir-row[data-kind="file"]')).map((r) => r.dataset.file) },
      };
    })()`);
    await page.screenshot(`${OUT}/dirsort-desktop-1440-header.png`);
  } finally {
    await page.close();
  }

  // No-JS full SSR page (app.js blocked, ?download=1 bypasses the app-shell fast path).
  const noJs = await browser.openPage();
  try {
    await noJs.send('Network.enable');
    await noJs.send('Network.setBlockedURLs', { urls: ['*/_assets/app.js*'] });
    await noJs.setViewport(390, 760);
    await noJs.goto(`${server.url}/?download=1`);
    await noJs.waitFor(`document.querySelectorAll('.dir-row').length > 0 && document.querySelector('.dir-toolbar')`, 5000);
    await noJs.evaluate(`document.fonts.ready.then(() => true)`);
    measurements.dirsort.noJs = await noJs.evaluate(`(() => {
      const box = ${box};
      return {
        islandsReady: document.documentElement.dataset.islandsReady || '',
        toolbarDisplay: getComputedStyle(document.querySelector('.dir-toolbar')).display,
        toolbarBox: box(document.querySelector('.dir-toolbar')),
        headDisplay: getComputedStyle(document.querySelector('.dir-head')).display,
        summary: document.querySelector('[data-dir-sort-value]')?.textContent,
        sortButton: { ...box(document.querySelector('.dir-sort-open')), disabled: document.querySelector('.dir-sort-open')?.disabled, text: document.querySelector('.dir-sort-open')?.textContent.trim() },
        sheetHidden: document.getElementById('dir-sort-sheet').hidden, scrimHidden: document.querySelector('[data-dir-scrim]').hidden,
        rows: { dirs: Array.from(document.querySelectorAll('.dir-row[data-kind="dir"]')).map((r) => r.dataset.name), files: Array.from(document.querySelectorAll('.dir-row[data-kind="file"]')).map((r) => r.dataset.file) },
        overflow: document.documentElement.scrollWidth <= innerWidth + 1,
      };
    })()`);
    await noJs.screenshot(`${OUT}/dirsort-mobile-390-noscript.png`);
  } finally {
    await noJs.close();
    await server.stop();
  }
}

await writeFile(join(OUT, 'title-dirsort-measurements.json'), JSON.stringify(measurements, null, 2) + '\n');
await browser.close();
console.log('wrote measurements and screenshots to', OUT);
