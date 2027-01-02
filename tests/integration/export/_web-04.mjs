// EXP-04: recursive linked-document export, partial confirmation and copy feedback.
import { withServer } from '../../support/harness.mjs';
import {
  click,
  press,
  mouseClick,
  installDownloadCapture,
  resetDownloadCapture,
  waitForDownload,
  downloadMeta,
  downloadText,
  writeExportFile,
  startSingleExport,
  waitForExportDialog,
  dialogSnapshot,
  installClipboardMock,
  waitForToast,
  captureRequests,
  parseRuntimePages,
  exportLinks,
} from './_web-helpers.mjs';
import { loadExportPure, assertExportIssuesPure, assertExportLinksPure } from './_web-pure.mjs';
import { runConfirmResumeProgress } from './_web-progress.mjs';

async function mountExport(page, url) {
  await page.goto(url);
  const mounted = await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 6000);
  if (!mounted) throw new Error(`export island did not mount on ${url}`);
}

async function openMissingOnlyDialog(page, url) {
  await mountExport(page, url);
  await resetDownloadCapture(page);
  await startSingleExport(page);
  await waitForExportDialog(page, 12000);
  return dialogSnapshot(page);
}

async function recursionAndOfflinePage(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    await mountExport(page, `${server.url}/doc.md`);
    await installDownloadCapture(page);
    const requests = await captureRequests(page);
    await startSingleExport(page);
    await waitForDownload(page, 1, 15000);
    const meta = await downloadMeta(page, 0);
    const html = await downloadText(page, 0);
    t.eq('recursive clean export completes without a dialog', [meta.name, meta.type.includes('text/html'), await page.evaluate(`document.querySelector('.export-confirm') === null`)], ['doc.html', true, true]);
    const pages = parseRuntimePages(html);
    t.eq('BFS embeds seven deduplicated pages: six Markdown and one HTML', [
      pages?.length,
      pages?.filter((page) => page.kind === 'markdown').length,
      pages?.filter((page) => page.kind === 'html').length,
      pages?.map((page) => page.id),
    ], [7, 6, 1, [1, 2, 3, 4, 5, 6, 7]]);

    const markdownRequests = requests.filter((url) => url.includes('?__mirador=export'));
    t.eq('linked Markdown is fetched through ?__mirador=export', [
      markdownRequests.some((url) => url.includes('/guide.md?__mirador=export')),
      markdownRequests.some((url) => url.includes('/deep/one.md?__mirador=export')),
      markdownRequests.some((url) => url.includes('/deep/two.md?__mirador=export')),
      markdownRequests.some((url) => url.includes('/sub/child.md?__mirador=export')),
      requests.some((url) => url.endsWith('/page.html')),
      requests.some((url) => /\/sub\/?$/.test(url)),
    ], [true, true, true, true, true, true]);
    t.eq('raw/download/view/root/external/text links are never fetched', [
      requests.filter((url) => /raw=1|download=1|view=1|example\.com|\/note\.txt/.test(url)),
      requests.filter((url) => url === `${server.url}/`),
    ], [[], []]);

    const fileUrl = await writeExportFile(ctx, 'recursive.html', html);
    const fileRequests = await captureRequests(page);
    await page.goto(fileUrl);
    await page.waitFor(`document.body.textContent.includes('Export Root')`, 5000);
    const links = await exportLinks(page);
    t.eq('root links map to in-file pages/anchors while preserved links stay absolute', [
      links['Guide'],
      links['Guide again'],
      links['Deep One'],
      links['Deep Two'],
      links['Dir'],
      links['HTML'],
      links['Anchor'],
      links['External'],
      links['Home'],
      links['Raw'],
      links['Download'],
      links['View'],
      links['Marker'],
      links['Text'],
    ], [
      '#p2',
      '#p2-details',
      '#p3',
      '#p4',
      '#p5',
      '#p6-section',
      '#p1-root-section',
      'https://example.com/docs',
      `${server.url}/`,
      `${server.url}/guide.md?raw=1`,
      `${server.url}/guide.md?download=1`,
      `${server.url}/guide.md?view=1`,
      `${server.url}/guide.md?__mirador=export`,
      `${server.url}/note.txt`,
    ]);

    await page.evaluate(`document.querySelector('a[href="#p1-root-section"]')?.click()`);
    t.eq('in-page anchor navigates to #p1-anchor', await page.waitFor(`location.hash === '#p1-root-section' && Math.abs(document.getElementById('root-section').getBoundingClientRect().top) < 300`, 2000), true);

    await page.evaluate(`document.querySelector('a[href="#p2-details"]')?.click()`);
    t.eq('cross-page anchor opens the linked page at its anchor', await page.waitFor(`location.hash === '#p2-details' && document.body.textContent.includes('详情内容') && document.getElementById('details') && Math.abs(document.getElementById('details').getBoundingClientRect().top) < 300`, 3000), true);
    await page.evaluate(`document.querySelector('a[href="#p1"]')?.click()`);
    t.eq('back link returns to the root page', await page.waitFor(`document.body.textContent.includes('Export Root') && location.hash === '#p1'`, 2500), true);

    await page.evaluate(`document.querySelector('a[href="#p6-section"]')?.click()`);
    const htmlPage = await page.waitFor(`document.body.classList.contains('embedded-html') && document.getElementById('page-marker') !== null`, 3000);
    const htmlState = await page.evaluate(`(() => ({
      title: document.title,
      ran: document.body.dataset.htmlScript,
      color: getComputedStyle(document.getElementById('page-marker')).color,
      hash: location.hash,
      guideHref: Array.from(document.querySelectorAll('a')).find((a) => a.textContent.trim() === 'Guide from HTML')?.getAttribute('href'),
    }))()`);
    t.eq('HTML page switch restores head/body/scripts and its own anchor', [htmlPage, htmlState.title, htmlState.ran, htmlState.color, htmlState.hash, htmlState.guideHref], [true, 'Export HTML Page', 'ran', 'rgb(12, 34, 56)', '#p6-section', '#p2']);

    await page.evaluate(`Array.from(document.querySelectorAll('a')).find((a) => a.textContent.trim() === 'Guide from HTML')?.click()`);
    t.eq('HTML page link switches back to a Markdown page and restores head/title', await page.waitFor(`!document.body.classList.contains('embedded-html') && document.body.textContent.includes('详情内容') && document.title === 'doc' && location.hash === '#p2'`, 3000), true);
    await page.evaluate(`history.back()`);
    t.eq('history.back re-renders the HTML page with its script state', await page.waitFor(`document.body.classList.contains('embedded-html') && document.body.dataset.htmlScript === 'ran' && document.title === 'Export HTML Page'`, 3000), true);
    await page.evaluate(`history.back()`);
    t.eq('history.back returns to the root Markdown page', await page.waitFor(`!document.body.classList.contains('embedded-html') && document.body.textContent.includes('Export Root') && document.title === 'doc'`, 3000), true);
    t.eq('clean offline document makes no external requests', fileRequests.filter((url) => !url.startsWith('file:') && !url.startsWith('data:')), []);

    // Direct deep link to the HTML page, then root navigation via #p1.
    await page.goto(`${fileUrl}#p6-section`);
    t.eq('deep link opens the HTML page directly', await page.waitFor(`document.body.classList.contains('embedded-html') && document.body.dataset.htmlScript === 'ran' && location.hash === '#p6-section'`, 4000), true);
    await page.evaluate(`location.hash = '#p1'`);
    t.eq('hash navigation back to #p1 restores the root Markdown page', await page.waitFor(`!document.body.classList.contains('embedded-html') && document.body.textContent.includes('Export Root') && document.title === 'doc'`, 3000), true);
  });

}

async function installIssueInterception(page) {
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*__mirador=export*', requestStage: 'Request' }] });
  page.cdp.on('Fetch.requestPaused', (params) => {
    const url = params.request.url;
    const fulfill = (status, body) => page.send('Fetch.fulfillRequest', {
      requestId: params.requestId,
      responseCode: status,
      responseHeaders: [{ name: 'content-type', value: 'text/html; charset=utf-8' }],
      body: Buffer.from(body).toString('base64'),
    }).catch(() => {});
    if (url.includes('/forbidden.md')) return fulfill(403, '<html><body>forbidden</body></html>');
    if (url.includes('/boom.md')) return fulfill(500, '<html><body>boom</body></html>');
    if (url.includes('/teapot.md')) return fulfill(418, '<html><body>teapot</body></html>');
    if (url.includes('/nocontent.md')) return fulfill(200, '<html><body><p>no article here</p></body></html>');
    if (url.includes('/net.md')) return page.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Failed' }).catch(() => {});
    if (url.includes('/slow.md')) {
      return fulfill(200, '<html><body><article class="markdown-body"><h1>Slow</h1><p>Slow doc</p></article></body></html>');
    }
    return page.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
  });
}

async function issuesDialogAndCopy(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    await mountExport(page, `${server.url}/issues.md`);
    await installDownloadCapture(page);
    await installIssueInterception(page);
    await startSingleExport(page);
    await waitForExportDialog(page, 12000);
    t.eq('dialog opens before any download', await page.evaluate(`window.__downloads.length`), 0);
    const dialog = await dialogSnapshot(page);
    t.eq('confirmation is a labelled aria-modal dialog focused on its container', [dialog.title, dialog.role, dialog.modal, dialog.labelledby, dialog.describedby, dialog.focus, dialog.copy], ['部分内容未内嵌', 'dialog', 'true', 'export-confirm-title', 'export-confirm-subtitle export-confirm-message', 'export-confirm', true]);
    t.eq('subtitle counts all eight failed link documents', dialog.subtitle, '有 8 篇链接文档未内嵌。');
    t.eq('dialog uses the approved skip-and-export message', dialog.message, '继续导出会跳过未内嵌内容并保留原地址，离线打开会缺失；也可改用导出离线包。仍要继续吗？');
    t.eq('dialog actions are copy feedback, cancel and skip-and-export', dialog.buttons, [
      ['export-confirm-copy', '复制反馈信息'],
      ['export-confirm-cancel', '取消'],
      ['export-confirm-continue', '跳过并导出'],
    ]);
    t.eq('issue groups cover 404/403/500/418/network/no-content/not-directory in order', dialog.groups.map((group) => group.title), [
      '文档不存在或已移动（2）',
      '没有访问权限（1）',
      '服务器暂时无法响应（1）',
      '链接暂时无法访问（1）',
      '网络连接失败（1）',
      '页面中没有可导出的正文（1）',
      '链接目标不是文档或目录（1）',
    ]);
    t.eq('404 group lists both distinct paths', dialog.groups[0].paths, ['/missing-a.md', '/missing-b.md']);
    t.eq('not-directory group reports the normalized directory path', dialog.groups[6].paths, ['/plain/']);

    const trap = [];
    for (let index = 0; index < 11; index += 1) {
      await press(page, 'Tab');
      trap.push(await page.evaluate(`document.activeElement?.id || ''`));
    }
    t.eq('Tab from the dialog container cycles through every focusable control and wraps back to the first', trap, [
      'export-confirm-info-0',
      'export-confirm-info-1',
      'export-confirm-info-2',
      'export-confirm-info-3',
      'export-confirm-info-4',
      'export-confirm-info-5',
      'export-confirm-info-6',
      'export-confirm-copy',
      'export-confirm-cancel',
      'export-confirm-continue',
      'export-confirm-info-0',
    ]);
    t.eq('Tab trap never lands on background rows or links', trap.every((id) => id.startsWith('export-confirm-')), true);
    await page.evaluate(`document.getElementById('export-confirm-info-0')?.focus()`);
    await press(page, 'Tab', { shift: true });
    const shiftWrap = await page.evaluate(`document.activeElement?.id || ''`);
    t.eq('Shift+Tab from the first focusable wraps to the last dialog control', shiftWrap, 'export-confirm-continue');
    await press(page, 'Tab');
    t.eq('Tab from the last control wraps back to the first focusable', await page.evaluate(`document.activeElement?.id || ''`), 'export-confirm-info-0');

    const titlePoint = await page.evaluate(`(() => { const rect = document.querySelector('.export-confirm-title').getBoundingClientRect(); return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }; })()`);
    await mouseClick(page, titlePoint.x, titlePoint.y);
    await page.waitFor(`document.querySelector('.export-confirm-info')?.classList.contains('is-open') !== true`, 1000);
    await page.evaluate(`document.querySelector('.export-confirm-info')?.focus()`);
    await page.waitFor(`document.querySelector('.export-confirm-info')?.classList.contains('is-open') === true`, 2000);
    const tip = await page.evaluate(`(() => { const host = document.querySelector('.export-confirm-info'); const tip = host?.querySelector('.help-tip'); return { role: tip?.getAttribute('role'), described: host?.getAttribute('aria-describedby') === tip?.id, text: tip?.textContent || '' }; })()`);
    t.eq('404 help tip explains cause, advice and diagnostic code', [tip.role, tip.described, tip.text.includes('服务器上没有找到它'), tip.text.includes('请检查文档中的链接是否正确'), tip.text.includes('与导出设置无关'), tip.text.includes('诊断信息：HTTP 404'), tip.text.includes('建议：')], ['tooltip', true, true, true, true, true, true]);
    // Rapidly moving between info icons never leaves the previous help layer on
    // the stack: one active tip only, and a single Escape closes it.
    await page.evaluate(`document.getElementById('export-confirm-info-1')?.focus()`);
    t.eq('rapidly switching help tips keeps exactly the current tip open', await page.waitFor(`document.querySelectorAll('.export-confirm-info.is-open').length === 1 && document.getElementById('export-confirm-info-1')?.classList.contains('is-open')`, 2000), true);
    await press(page, 'Escape');
    t.eq('first Escape closes the current help tip and leaves the dialog open', await page.evaluate(`document.querySelectorAll('.export-confirm-info.is-open').length === 0 && document.querySelector('.export-confirm') !== null`), true);
    t.eq('no stale help layer blocks the next dialog dismissal', await page.evaluate(`document.querySelector('.export-confirm-info')?.classList.contains('is-open') !== true`), true);
    t.eq('no download happened while the dialog was open', await page.evaluate(`window.__downloads.length`), 0);

    await installClipboardMock(page);
    await click(page, '#export-confirm-copy');
    const copied = await page.waitFor(`document.getElementById('export-confirm-copy')?.dataset.copyState === 'copied' && document.querySelector('#export-confirm-copy .copy-label')?.textContent === '已复制'`, 2500);
    const copyState = await page.evaluate(`(() => { const button = document.getElementById('export-confirm-copy'); return { state: button?.dataset.copyState, label: button?.querySelector('.copy-label')?.textContent, aria: button?.getAttribute('aria-label'), icon: button?.querySelector('.icon')?.dataset.icon, text: window.__copied }; })()`);
    t.eq('copy feedback button enters copied state with check icon and label', [copied, copyState.label, copyState.aria, copyState.icon], [true, '已复制', '已复制', 'check']);
    const feedback = copyState.text;
    t.eq('feedback text names source, every group, paths, summary and settings', [
      feedback.startsWith('单文件 HTML 导出未内嵌内容反馈'),
      feedback.includes(`来源页面：${server.url}/issues.md`),
      feedback.includes('【文档不存在或已移动】'),
      feedback.includes('原因：导出时需要读取该链接指向的文档，但服务器上没有找到它。该情况与导出设置无关。'),
      feedback.includes('建议：请检查文档中的链接是否正确。如果这是站点内容问题，可反馈给文档维护者或站点管理员。'),
      feedback.includes('诊断信息：HTTP 404'),
      feedback.includes('未内嵌链接：\n- /missing-a.md') && feedback.includes('- /missing-b.md'),
      feedback.includes('诊断信息：HTTP 403') && feedback.includes('诊断信息：HTTP 500') && feedback.includes('诊断信息：HTTP 418'),
      feedback.includes('【网络连接失败】'),
      feedback.includes('【页面中没有可导出的正文】'),
      feedback.includes('【链接目标不是文档或目录】'),
      feedback.includes('未内嵌汇总：8 篇链接文档'),
      feedback.includes('导出设置：导出资源上限 50 MB；导出最大页数 200；导出最大深度 16'),
    ], [true, true, true, true, true, true, true, true, true, true, true, true, true]);
    t.eq('copy feedback returns to idle after its timer', await page.waitFor(`document.getElementById('export-confirm-copy')?.dataset.copyState === 'idle' && document.querySelector('#export-confirm-copy .copy-label')?.textContent === '复制反馈信息'`, 5000), true);

    await press(page, 'Escape');
    t.eq('Escape closes the dialog, restores focus and still downloads nothing', [await page.waitFor(`document.querySelector('.export-confirm') === null`, 2000), await page.waitFor(`document.activeElement?.id === 'export-html'`, 2000), await page.evaluate(`window.__downloads.length`)], [true, true, 0]);

    // Outside click also cancels; reopening and continuing downloads once.
    await startSingleExport(page);
    await waitForExportDialog(page, 12000);
    await mouseClick(page, 20, 800);
    t.eq('outside click cancels without downloading', [await page.waitFor(`document.querySelector('.export-confirm') === null`, 2000), await page.evaluate(`window.__downloads.length`)], [true, 0]);
    await startSingleExport(page);
    await waitForExportDialog(page, 12000);
    await click(page, '#export-confirm-continue');
    await waitForDownload(page, 1, 15000);
    const meta = await downloadMeta(page, 0);
    const html = await downloadText(page, 0);
    t.eq('continue downloads one partial HTML and leaves no toast', [meta.name, await page.evaluate(`document.querySelector('.loading-overlay') === null`), await page.evaluate(`document.getElementById('mirador-toast') === null`)], ['issues.html', true, true]);
    t.eq('partial HTML keeps failed links absolute and embeds the reachable pages', [
      html.includes(`href="${server.url}/missing-a.md"`),
      html.includes(`href="${server.url}/missing-b.md"`),
      html.includes(`href="${server.url}/forbidden.md"`),
      html.includes(`href="${server.url}/teapot.md"`),
      html.includes(`href="${server.url}/nocontent.md"`),
      html.includes(`href="${server.url}/plain"`),
      parseRuntimePages(html).length >= 2,
    ], [true, true, true, true, true, true, true]);
  });
}

async function limitsAndUnlimited(t, ctx) {
  // Page limit.
  await withServer({ root: ctx.fixtureRoot, extraArgs: ['--export-max-pages', '1'] }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 900);
      await mountExport(page, `${server.url}/chain.md`);
      await installDownloadCapture(page);
      await installClipboardMock(page);
      await startSingleExport(page);
      await waitForExportDialog(page, 12000);
      const dialog = await dialogSnapshot(page);
      t.eq('--export-max-pages 1 groups the skipped document with the page setting', [
        dialog.subtitle,
        dialog.groups.map((group) => group.title),
        dialog.groups[0]?.paths,
        dialog.groups[0]?.hint,
      ], [
        '有 1 篇链接文档未内嵌（超过链接文档页数或深度限制）。',
        ['超过单文件页数上限（1）'],
        ['/chain3.md'],
        '导出最大页数：当前 1（可在设置页「导出」分组调整）',
      ]);
      const tip = await page.evaluate(`document.querySelector('.export-confirm-info')?.getAttribute('aria-label')`);
      t.eq('page-limit help trigger is labelled', tip, '超过单文件页数上限：查看原因与建议');
      await click(page, '#export-confirm-copy');
      await page.waitFor(`window.__copied.length > 0`, 3000);
      const feedback = await page.evaluate(`window.__copied`);
      t.eq('page-limit feedback states reason, advice, path and current limits', [
        feedback.includes('最多内嵌指定数量的链接文档'),
        feedback.includes('可在设置页「导出」调高「导出最大页数」后重试，或改用导出离线包。'),
        feedback.includes('- /chain3.md'),
        feedback.includes('导出设置：导出资源上限 50 MB；导出最大页数 1；导出最大深度 16'),
      ], [true, true, true, true]);
      await click(page, '#export-confirm-continue');
      await waitForDownload(page, 1, 15000);
      const html = await downloadText(page, 0);
      t.eq('after confirming the page limit, skipped docs keep absolute URLs and only two pages embed', [
        html.includes(`${server.url}/chain3.md`),
        !html.includes('#p3'),
        parseRuntimePages(html).length,
      ], [true, true, 2]);
    });
  });

  // Depth limit.
  await withServer({ root: ctx.fixtureRoot, extraArgs: ['--export-max-depth', '1'] }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 900);
      await mountExport(page, `${server.url}/chain.md`);
      await installDownloadCapture(page);
      await startSingleExport(page);
      await waitForExportDialog(page, 12000);
      const dialog = await dialogSnapshot(page);
      t.eq('--export-max-depth 1 groups the nested document with the depth setting', [
        dialog.subtitle,
        dialog.groups.map((group) => group.title),
        dialog.groups[0]?.paths,
        dialog.groups[0]?.hint,
      ], [
        '有 1 篇链接文档未内嵌（超过链接文档页数或深度限制）。',
        ['超过导出深度上限（1）'],
        ['/chain3.md'],
        '导出最大深度：当前 1（可在设置页「导出」分组调整）',
      ]);
      await click(page, '#export-confirm-cancel');
      t.eq('cancelling depth-limit export closes without downloading and restores focus', [await page.waitFor(`document.querySelector('.export-confirm') === null`, 2000), await page.waitFor(`document.activeElement?.id === 'export-html'`, 2000), await page.evaluate(`window.__downloads.length`)], [true, true, 0]);
    });
  });

  // Budget limit.
  await withServer({ root: ctx.fixtureRoot, extraArgs: ['--export-max-bytes', '1'] }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 900);
      await mountExport(page, `${server.url}/chain.md`);
      await installDownloadCapture(page);
      await installClipboardMock(page);
      await startSingleExport(page);
      await waitForExportDialog(page, 12000);
      const dialog = await dialogSnapshot(page);
      t.eq('--export-max-bytes 1 reports the budget group in B units', [
        dialog.subtitle,
        dialog.groups.map((group) => group.title),
        dialog.groups[0]?.paths,
        dialog.groups[0]?.hint,
      ], [
        '有 1 篇链接文档未内嵌（超出导出大小上限）。',
        ['超出导出资源上限（1）'],
        ['/chain2.md'],
        '导出资源上限：当前 1 B（可在设置页「导出」分组调整）',
      ]);
      await click(page, '#export-confirm-copy');
      await page.waitFor(`window.__copied.length > 0`, 3000);
      const feedback = await page.evaluate(`window.__copied`);
      t.eq('budget feedback names the 1 B limit and offline-package fallback', [
        feedback.includes('导出时内嵌资源的总大小超过了导出资源上限，超出部分将保留原地址。'),
        feedback.includes('可在设置页「导出」调高「导出资源上限」后重试，或改用导出离线包。'),
        feedback.includes('导出设置：导出资源上限 1 B；导出最大页数 200；导出最大深度 16'),
      ], [true, true, true]);
      await click(page, '#export-confirm-continue');
      await waitForDownload(page, 1, 15000);
      const html = await downloadText(page, 0);
      t.eq('budget-skipped linked document keeps an absolute URL and only the root embeds', [html.includes(`href="${server.url}/chain2.md"`), parseRuntimePages(html).length], [true, 1]);
    });
  });

  // Unlimited values (0) are rendered as 不限制 in feedback.
  await withServer({ root: ctx.fixtureRoot, extraArgs: ['--export-max-pages', '0', '--export-max-depth', '0', '--export-max-bytes', '0'] }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 900);
      await mountExport(page, `${server.url}/missing-only.md`);
      await installDownloadCapture(page);
      await installClipboardMock(page);
      await startSingleExport(page);
      await waitForExportDialog(page, 12000);
      await click(page, '#export-confirm-copy');
      await page.waitFor(`window.__copied.length > 0`, 3000);
      const feedback = await page.evaluate(`window.__copied`);
      t.eq('zero limits are described as 不限制 in copied feedback', feedback.includes('导出设置：导出资源上限 不限制；导出最大页数 不限制；导出最大深度 不限制'), true);
      await click(page, '#export-confirm-cancel');
      await page.waitFor(`document.querySelector('.export-confirm') === null`, 2000);
    });
  });
}

async function failureAndCancelStates(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    await mountExport(page, `${server.url}/doc.md`);
    await page.evaluate(`URL.createObjectURL = () => { throw new Error('blob unavailable'); };`);
    await startSingleExport(page);
    t.eq('a failing HTML download shows the failure toast and restores controls', [await waitForToast(page, '导出失败，请重试', 5000), await page.evaluate(`document.querySelector('.loading-overlay') === null`), await page.waitFor(`document.getElementById('export-html').disabled === false`, 2000)], [true, true, true]);
    await page.evaluate(`document.getElementById('mirador-toast')?.remove()`);
  });

  // Copy failure path, cancel button, layout and completion state.
  await ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    await mountExport(page, `${server.url}/missing-only.md`);
    await installDownloadCapture(page);
    await installClipboardMock(page, { fail: true });
    await startSingleExport(page);
    await waitForExportDialog(page, 12000);
    const dialog = await dialogSnapshot(page);
    t.eq('single missing link dialog keeps one group and focuses its container', [dialog.groups.map((group) => group.title), dialog.focus], [['文档不存在或已移动（1）'], 'export-confirm']);
    await click(page, '#export-confirm-copy');
    const failed = await page.waitFor(`document.getElementById('export-confirm-copy')?.dataset.copyState === 'failed' && document.querySelector('#export-confirm-copy .copy-label')?.textContent === '复制失败'`, 3000);
    const failedState = await page.evaluate(`(() => { const button = document.getElementById('export-confirm-copy'); return { label: button?.querySelector('.copy-label')?.textContent, aria: button?.getAttribute('aria-label'), icon: button?.querySelector('.icon')?.dataset.icon, toast: document.getElementById('mirador-toast')?.textContent }; })()`);
    t.eq('failed copy feedback marks the button and shows the toast', [failed, failedState.label, failedState.aria, failedState.icon, failedState.toast], [true, '复制失败', '复制失败', 'close', '复制失败，请重试']);
    const failedRecovered = await page.waitFor(`document.getElementById('export-confirm-copy')?.dataset.copyState === 'idle' && document.querySelector('#export-confirm-copy .copy-label')?.textContent === '复制反馈信息' && document.getElementById('export-confirm-copy')?.getAttribute('aria-label') === '复制反馈信息'`, 5000);
    t.eq('failed copy feedback returns to idle after its timer', failedRecovered, true);
    await click(page, '#export-confirm-cancel');
    t.eq('cancel closes the dialog without downloading and restores focus', [await page.waitFor(`document.querySelector('.export-confirm') === null`, 2000), await page.waitFor(`document.activeElement?.id === 'export-html'`, 2000), await page.evaluate(`window.__downloads.length`)], [true, true, 0]);
    await page.evaluate(`document.getElementById('mirador-toast')?.remove()`);

    await installClipboardMock(page);
    await startSingleExport(page);
    await waitForExportDialog(page, 12000);
    await click(page, '#export-confirm-continue');
    await waitForDownload(page, 1, 12000);
    t.eq('continuing the missing-link export downloads once and clears the export overlay', [await downloadMeta(page, 0).then((meta) => meta.name), await page.waitFor(`document.querySelector('.loading-overlay') === null`, 2500), await page.evaluate(`document.getElementById('mirador-toast') === null`)], ['missing-only.html', true, true]);
  });

  // Missing export trigger: returnFocus is disconnected, so closing the dialog
  // does not restore focus to a control that no longer exists.
  await ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    await mountExport(page, `${server.url}/missing-only.md`);
    await installDownloadCapture(page);
    await startSingleExport(page);
    await waitForExportDialog(page, 12000);
    await page.evaluate(`document.getElementById('export-html')?.remove()`);
    await click(page, '#export-confirm-cancel');
    const closed = await page.waitFor(`document.querySelector('.export-confirm') === null`, 2000);
    t.eq('cancelling after the export trigger is removed closes without restoring the removed control',
      [closed, await page.evaluate(`document.getElementById('export-html') === null && document.activeElement?.id !== 'export-html' && window.__downloads.length === 0`)],
      [true, true]);
  });
}

export async function run(t, ctx) {
  const pure = await loadExportPure(ctx.fixtureTempDir);
  assertExportIssuesPure(t, pure);
  assertExportLinksPure(t, pure);
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    await recursionAndOfflinePage(t, ctx, server);
    await issuesDialogAndCopy(t, ctx, server);
    await failureAndCancelStates(t, ctx, server);
    await runConfirmResumeProgress(t, ctx, server);
  });
  await limitsAndUnlimited(t, ctx);
}
