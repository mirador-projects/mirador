// MD-05: document page shell, TOC placeholder, reading layout, code bar
// (lazy highlight/copy) and image zoom / media viewer entry.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withPage, withServer } from '../../support/harness.mjs';
import {
  clickLocator,
  guardedClick,
  installDocProbes,
  pressEscape,
  settle,
  stubClipboard,
  stubLegacyClipboard,
  waitDialogClosed,
} from './_markdown-helpers.mjs';

const DOC_ACTIONS = ['在文件中搜索', '复制全文', '下载', '源码', '导出图片', '导出 PDF', '导出 HTML'];

export async function runMd05(t, ctx) {
  const root = ctx.fixtureRoot;

  // Dynamic long document with three code blocks and plenty of scrolling.
  const longLines = ['# Long Code Doc', '', 'near paragraph', ''];
  // Keep the first code block comfortably inside the 1200px root margin so it
  // highlights on load even when font metrics differ slightly between runs.
  for (let i = 0; i < 10; i += 1) longLines.push(`filler one ${i}`, '');
  longLines.push('```rust', 'fn near_code() {}', '```', '');
  for (let i = 0; i < 80; i += 1) longLines.push(`filler two ${i}`, '');
  longLines.push('```python', 'def far1():', '    return 1', '```', '');
  for (let i = 0; i < 120; i += 1) longLines.push(`filler three ${i}`, '');
  longLines.push('```js', 'const far2 = 2;', '```', '');
  const longText = `${longLines.join('\n')}\n`;
  const far1Line = longLines.indexOf('def far1():') + 1;
  const far2Line = longLines.indexOf('const far2 = 2;') + 1;
  await writeFile(join(root, 'long.md'), longText);

  // >256K single code block: highlighting is skipped but copying still works.
  const bigLines = Array.from({ length: 9000 }, (_, i) => `print("line ${i} padding padding")`);
  const bigText = `# Big Code\n\n\`\`\`python\n${bigLines.join('\n')}\n\`\`\`\n`;
  await writeFile(join(root, 'bigcode.md'), bigText);

  await withServer({ root }, async (server) => {
    await withPage(ctx.browser, async (page) => {
      await page.setViewport(1440, 900);
      await installDocProbes(page);
      await page.goto(`${server.url}/doc.md`);
      await page.waitFor(`document.querySelectorAll('.code-block').length === 4`, 4000);
      await page.waitFor(`document.querySelector('#toc-island .toc-link') !== null`, 4000);

      // --- shell / TOC / actions / CSS ------------------------------------
      const shell = await page.evaluate(`(() => {
        const md = document.querySelector('.markdown-body');
        const card = document.querySelector('.content-card');
        const head = document.querySelector('.island-head');
        const bq = md.querySelector('blockquote');
        const first = bq?.firstElementChild;
        const last = bq?.lastElementChild;
        return {
          page: document.body.dataset.page,
          islands: document.body.dataset.islands,
          shellClass: document.getElementById('shell').className,
          cardClass: card.className,
          topbar: document.querySelector('.topbar-title h1')?.textContent,
          hasToc: document.body.dataset.hasToc,
          tocLinks: document.querySelectorAll('#toc-island .toc-link').length,
          tocTargets: Array.from(document.querySelectorAll('#toc-island .toc-link')).map((a) => a.dataset.target),
          tocSummary: document.querySelector('#toc-slot summary')?.textContent,
          tocRailDisplay: getComputedStyle(document.getElementById('toc-rail')).display,
          mdWidth: Math.round(md.getBoundingClientRect().width),
          cardOverflow: getComputedStyle(card).overflowY,
          headPosition: getComputedStyle(head).position,
          headHeight: Math.round(head.getBoundingClientRect().height),
          bqPaddingTop: getComputedStyle(bq).paddingTop,
          bqPaddingBottom: getComputedStyle(bq).paddingBottom,
          bqFirstMargin: first ? getComputedStyle(first).marginTop : null,
          bqLastMargin: last ? getComputedStyle(last).marginBottom : null,
          tables: md.querySelectorAll('table').length,
          tableScrolls: md.querySelectorAll('.table-scroll').length,
          rawTableWrapped: Boolean(document.querySelector('#raw-table')?.closest('.table-scroll')),
          rawHeadingId: document.querySelector('h2[id="custom-raw"]')?.id || '',
          codeBlocks: document.querySelectorAll('.code-block').length,
          codeBars: document.querySelectorAll('.code-bar').length,
          copyButtons: document.querySelectorAll('.copy-btn').length,
          actions: Array.from(document.querySelectorAll('.island-actions .action')).map((a) => a.getAttribute('aria-label')),
          exportIds: ['export-png', 'export-pdf', 'export-html'].map((id) => ({ id, display: getComputedStyle(document.getElementById(id)).display })),
          preOverflow: getComputedStyle(document.querySelector('.markdown-body .code-block pre')).overflowX,
          zoomAnchor: document.querySelector('.markdown-body a.zoom')?.getAttribute('href') || '',
          bodyText: document.body.textContent.includes('DOC_END.'),
        };
      })()`);
      t.eq('MD-05 body page kind is doc', shell.page, 'doc');
      t.eq('MD-05 doc island manifest order', shell.islands, 'appearance nav search islandhead more totop scrollbar filetools toc code linetarget media export');
      t.eq('MD-05 shell has-toc class', shell.shellClass, 'shell has-toc');
      t.eq('MD-05 main card is doc-card', shell.cardClass, 'content-card doc-card');
      t.eq('MD-05 topbar shows file name', shell.topbar, 'doc.md');
      t.eq('MD-05 toc island mounted with headings', shell.hasToc, '1');
      t.eq('MD-05 toc lists all headings including raw HTML heading', shell.tocLinks, 9);
      t.eq('MD-05 toc keeps existing raw heading id', shell.tocTargets.includes('custom-raw'), true);
      t.eq('MD-05 toc lists heading slugs in order', shell.tocTargets.slice(0, 3), ['文档页布局', 'section-a', 'sub-a']);
      t.eq('MD-05 inline toc summary shows count', shell.tocSummary, '本页目录（9）');
      t.eq('MD-05 toc rail visible at 1440', shell.tocRailDisplay, 'block');
      t.eq('MD-05 reading width capped at 1200', shell.mdWidth <= 1201 && shell.mdWidth >= 700, true, `width=${shell.mdWidth}`);
      t.eq('MD-05 content card is the scroll container', shell.cardOverflow, 'auto');
      t.eq('MD-05 island head is sticky', shell.headPosition, 'sticky');
      t.eq('MD-05 blockquote padding symmetric', shell.bqPaddingTop === shell.bqPaddingBottom && parseFloat(shell.bqPaddingTop) > 0, true);
      t.eq('MD-05 blockquote first child margin top is collapsed', shell.bqFirstMargin, '0px');
      t.eq('MD-05 blockquote last child margin bottom is collapsed', shell.bqLastMargin, '0px');
      t.eq('MD-05 markdown and raw tables are both wrapped after boot', [shell.tables, shell.tableScrolls, shell.rawTableWrapped], [2, 2, true]);
      t.eq('MD-05 raw heading keeps existing id', shell.rawHeadingId, 'custom-raw');
      t.eq('MD-05 code bar wraps every pre>code', [shell.codeBlocks, shell.codeBars, shell.copyButtons], [4, 4, 4]);
      t.eq('MD-05 code block pre scrolls horizontally', shell.preOverflow, 'auto');
      t.eq('MD-05 action order on doc page', shell.actions, DOC_ACTIONS);
      t.eq('MD-05 export buttons are visible on desktop', shell.exportIds.every((item) => item.display !== 'none'), true);
      t.eq('MD-05 server zooms markdown image', shell.zoomAnchor, '/pixel.svg');
      t.eq('MD-05 end marker readable in browser', shell.bodyText, true);

      // TOC click scrolls the main island and sets the active heading.
      await clickLocator(page, '#toc-island .toc-link[data-target="section-b"]');
      const tocClicked = await page.waitFor(
        `document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'section-b' && document.querySelector('.content-card').scrollTop > 0`,
        2500,
      );
      t.eq('MD-05 TOC click scrolls and activates target', tocClicked, true);
      const tocOffset = await page.evaluate(`(() => {
        const card = document.querySelector('.content-card');
        const head = document.querySelector('.island-head');
        const target = document.getElementById('section-b');
        return {
          relTop: Math.round(target.getBoundingClientRect().top - card.getBoundingClientRect().top),
          headHeight: Math.round(head.getBoundingClientRect().height),
        };
      })()`);
      t.eq('MD-05 TOC target lands below the sticky island head', tocOffset.relTop >= tocOffset.headHeight - 2, true, JSON.stringify(tocOffset));
      await page.evaluate(`document.querySelector('.content-card').scrollTop = 0`);

      // --- code bar: labels, lazy highlight, events ------------------------
      const codeState = await page.waitFor(
        `window.__highlighted.some((event) => event.cls.includes('language-python')) && window.__highlighted.some((event) => event.cls.includes('language-unknownlang'))`,
        5000,
      );
      t.eq('MD-05 explicit-language code blocks dispatch mirador:highlighted', codeState, true);
      const bars = await page.evaluate(`(() => {
        const blocks = Array.from(document.querySelectorAll('.code-block'));
        return {
          labels: blocks.map((block) => block.querySelector('.code-bar .lang')?.textContent.trim()),
          copyLabels: blocks.map((block) => block.querySelector('.copy-label')?.textContent),
          copyAria: blocks.map((block) => block.querySelector('.copy-btn')?.getAttribute('aria-label')),
          codeClasses: blocks.map((block) => block.querySelector('code')?.className || ''),
          highlighted: blocks.map((block) => block.querySelector('code')?.classList.contains('hljs')),
          skipped: blocks.map((block) => block.querySelector('code')?.dataset.highlightSkipped || ''),
          events: window.__highlighted.map((event) => event.cls),
          io: window.__io.map((entry) => ({ root: entry.root, margin: entry.rootMargin, targets: entry.targets })),
        };
      })()`);
      t.eq('MD-05 language labels and no-language fallback', bars.labels, ['python', '代码', 'unknownlang', '代码']);
      t.eq('MD-05 copy buttons start idle', [bars.copyLabels.every((label) => label === '复制'), bars.copyAria.every((label) => label === '复制代码')], [true, true]);
      t.eq('MD-05 python code is highlighted', bars.highlighted[0], true);
      t.eq('MD-05 no-language block is not auto-highlighted', bars.highlighted[1], false);
      t.eq('MD-05 unknown language keeps language class without hljs', [bars.codeClasses[2].includes('language-unknownlang'), bars.highlighted[2]], [true, false]);
      t.eq('MD-05 explicit language blocks observe with content-card root and 1200px margin', bars.io.length === 2 && bars.io.every((entry) => entry.root === 'content-card doc-card' && entry.margin === '1200px 0px'), true, JSON.stringify(bars.io));
      t.eq('MD-05 no-language blocks create no observer', bars.io.every((entry) => entry.targets.length === 1 && entry.targets[0] === 'code-block'), true);
      t.includes('MD-05 python highlight event fired', bars.events.join(','), 'language-python hljs');
      t.includes('MD-05 unknown language still emits highlighted event', bars.events.join(','), 'language-unknownlang');

      // --- copy success / failure / legacy fallback ------------------------
      const codeText = await page.evaluate(`document.querySelectorAll('.markdown-body pre > code')[0].innerText`);
      await stubClipboard(page);
      const copyStart = Date.now();
      await page.evaluate(`document.querySelectorAll('.copy-btn')[0].click()`);
      const copied = await page.waitFor(
        `(() => { const b = document.querySelectorAll('.copy-btn')[0]; return b.dataset.copyState === 'copied' && b.querySelector('.copy-label')?.textContent === '已复制' && b.querySelector('.icon')?.dataset.icon === 'check' && b.getAttribute('aria-label') === '已复制'; })()`,
        4000,
      );
      t.eq('MD-05 code copy enters copied state', copied, true);
      const copiedText = await page.evaluate(`window.__copiedTexts[0] || ''`);
      t.eq('MD-05 code copy writes the code text', copiedText, codeText);
      t.includes('MD-05 copied code keeps both lines', copiedText, 'def greet(name):');
      const anim = await page.evaluate(`getComputedStyle(document.querySelectorAll('.copy-btn')[0].querySelector('.icon')).animationName`);
      t.includes('MD-05 copy success runs pop animation', anim, 'copy-feedback-pop');
      const idleAfterCopy = await page.waitFor(`document.querySelectorAll('.copy-btn')[0].dataset.copyState === 'idle'`, 9000);
      t.eq('MD-05 copy success returns to idle', idleAfterCopy, true);
      t.eq('MD-05 copy success stays about 3 seconds', Date.now() - copyStart >= 2500 && Date.now() - copyStart <= 9000, true, `elapsed=${Date.now() - copyStart}`);
      const idleLabel = await page.evaluate(`(() => { const b = document.querySelectorAll('.copy-btn')[0]; return [b.querySelector('.copy-label')?.textContent, b.querySelector('.icon')?.dataset.icon, b.getAttribute('aria-label')]; })()`);
      t.eq('MD-05 copy idle restores icon/label/aria', idleLabel, ['复制', 'content_copy', '复制代码']);

      await stubClipboard(page, { fails: true });
      await stubLegacyClipboard(page, { succeeds: false });
      const failStart = Date.now();
      await page.evaluate(`document.querySelectorAll('.copy-btn')[0].click()`);
      const failed = await page.waitFor(
        `(() => { const b = document.querySelectorAll('.copy-btn')[0]; return b.dataset.copyState === 'failed' && b.querySelector('.copy-label')?.textContent === '复制失败' && b.querySelector('.icon')?.dataset.icon === 'close' && b.getAttribute('aria-label') === '复制失败'; })()`,
        4000,
      );
      t.eq('MD-05 copy failure shows failed state', failed, true);
      const failedIdle = await page.waitFor(`document.querySelectorAll('.copy-btn')[0].dataset.copyState === 'idle'`, 9000);
      t.eq('MD-05 copy failure recovers to idle', failedIdle, true);
      t.eq('MD-05 copy failure stays about 3 seconds', Date.now() - failStart >= 2500 && Date.now() - failStart <= 9000, true, `elapsed=${Date.now() - failStart}`);

      await page.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })`);
      await stubLegacyClipboard(page, { succeeds: true });
      await page.evaluate(`document.querySelectorAll('.copy-btn')[1].click()`);
      const legacyCopied = await page.waitFor(`document.querySelectorAll('.copy-btn')[1].dataset.copyState === 'copied'`, 4000);
      t.eq('MD-05 legacy clipboard fallback copies', legacyCopied, true);
      const legacyText = await page.evaluate(`window.__legacyCopied || ''`);
      t.includes('MD-05 legacy fallback writes the no-language code', legacyText, 'plain fence without language');

      // --- image zoom / media viewer --------------------------------------
      await page.goto(`${server.url}/images.md`);
      await page.waitFor(`document.querySelectorAll('.markdown-body img').length >= 5`, 3000);
      await settle(page, 200);
      const images = await page.evaluate(`(() => ({
        zooms: Array.from(document.querySelectorAll('.markdown-body a.zoom')).map((a) => ({ href: a.getAttribute('href'), alt: a.querySelector('img')?.alt })),
        rawInAnchor: Boolean(document.querySelector('.markdown-body img[alt="裸像素"]')?.closest('a')),
        rawSrc: document.querySelector('.markdown-body img[alt="裸像素"]')?.getAttribute('src') || '',
        focusableZoom: document.querySelector('.markdown-body a.zoom')?.tagName || '',
      }))()`);
      t.eq('MD-05 images fixture has 3 zoom wrappers', images.zooms.length, 3);
      t.eq('MD-05 badge image is not wrapped', images.zooms.some((item) => item.alt === '徽章'), false);
      t.eq('MD-05 raw html image is not wrapped', images.rawInAnchor, false);
      t.eq('MD-05 raw html image src is not rewritten', images.rawSrc, 'pixel.svg');
      t.eq('MD-05 zoom hrefs preserved for data/external', images.zooms.map((item) => item.alt), ['像素', '数据', '外部']);

      // Normal zoom anchor: opens with href + alt, focus moves into dialog, Esc restores focus.
      await clickLocator(page, '.markdown-body a.zoom img[alt="像素"]');
      const opened = await page.waitFor(`document.querySelector('dialog.media-viewer')?.open === true`, 2500);
      t.eq('MD-05 clicking a.zoom opens media viewer', opened, true);
      const viewer = await page.evaluate(`(() => { const d = document.querySelector('dialog.media-viewer'); return { src: d?.querySelector('img')?.getAttribute('src'), name: d?.querySelector('.media-name')?.textContent, focusIn: Boolean(d?.contains(document.activeElement)), active: document.activeElement?.tagName, ariaModal: d?.getAttribute('aria-modal') }; })()`);
      t.eq('MD-05 media viewer uses zoom href as src', viewer.src, '/pixel.svg');
      t.eq('MD-05 media viewer uses image alt as name', viewer.name, '像素');
      t.eq('MD-05 media viewer focuses the dialog', viewer.focusIn, true);
      t.eq('MD-05 media viewer is aria-modal', viewer.ariaModal, 'true');
      await pressEscape(page);
      t.eq('MD-05 Esc closes media viewer', await waitDialogClosed(page), true);
      const focusRestored = await page.evaluate(`({ active: document.activeElement?.tagName, href: document.activeElement?.getAttribute?.('href') })`);
      t.eq('MD-05 Esc restores focus to the zoom anchor', focusRestored, { active: 'A', href: '/pixel.svg' });

      // Raw HTML image is clickable (media island handles .markdown-body img).
      await clickLocator(page, '.markdown-body img[alt="裸像素"]');
      t.eq('MD-05 raw html image opens media viewer', await page.waitFor(`document.querySelector('dialog.media-viewer')?.open === true`, 2500), true);
      const rawViewer = await page.evaluate(`(() => { const d = document.querySelector('dialog.media-viewer'); return { src: d?.querySelector('img')?.getAttribute('src'), name: d?.querySelector('.media-name')?.textContent }; })()`);
      t.eq('MD-05 raw image uses currentSrc (absolute URL)', rawViewer.src.startsWith(server.url) && rawViewer.src.endsWith('/pixel.svg'), true, rawViewer.src);
      t.eq('MD-05 raw image name is alt', rawViewer.name, '裸像素');
      await pressEscape(page);
      await waitDialogClosed(page);

      // Data URI image opens; the close button closes the dialog.
      await clickLocator(page, '.markdown-body a.zoom img[alt="数据"]');
      t.eq('MD-05 data URI image opens media viewer', await page.waitFor(`document.querySelector('dialog.media-viewer')?.open === true`, 2500), true);
      const dataViewer = await page.evaluate(`(() => { const d = document.querySelector('dialog.media-viewer'); return { src: d?.querySelector('img')?.getAttribute('src') || '', name: d?.querySelector('.media-name')?.textContent }; })()`);
      t.includes('MD-05 data URI viewer src is the data URI', dataViewer.src, 'data:image/svg+xml;base64,');
      t.eq('MD-05 data URI viewer name is alt', dataViewer.name, '数据');
      await page.evaluate(`document.querySelector('dialog.media-viewer [data-media="close"]')?.click()`);
      t.eq('MD-05 close button closes media viewer', await waitDialogClosed(page), true);

      // Badge image inside a link: the link is not hijacked and no viewer opens.
      await page.evaluate(`window.__badge = null; document.addEventListener('click', (e) => { const a = e.target.closest?.('a'); if (a && a.getAttribute('href') === '/guide.md') { window.__badge = { preventedBefore: e.defaultPrevented }; e.preventDefault(); } });`);
      await clickLocator(page, '.markdown-body img[alt="徽章"]');
      await settle(page, 160);
      const badge = await page.evaluate(`({ badge: window.__badge, open: document.querySelector('dialog.media-viewer')?.open === true, path: location.pathname })`);
      t.eq('MD-05 linked badge click is not intercepted by media viewer', badge.open, false);
      t.eq('MD-05 linked badge keeps link default un-prevented by viewer', badge.badge?.preventedBefore, false);
      t.eq('MD-05 linked badge still stays on the document', badge.path, '/images.md');

      // Modifier clicks never open the viewer and are not prevented by it.
      const modifiers = await page.evaluate(`(() => {
        const a = document.querySelector('.markdown-body a.zoom');
        const out = {};
        for (const mod of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) {
          const event = new MouseEvent('click', { bubbles: true, cancelable: true, [mod]: true });
          let seen = null;
          const guard = (e) => { seen = e.defaultPrevented; e.preventDefault(); };
          document.addEventListener('click', guard, { once: true });
          a.dispatchEvent(event);
          out[mod] = { seen, open: document.querySelector('dialog.media-viewer')?.open === true };
        }
        return out;
      })()`);
      await settle(page, 160);
      const modifierDialog = await page.evaluate(`document.querySelector('dialog.media-viewer')?.open === true`);
      for (const mod of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) {
        t.eq(`MD-05 ${mod} click does not open viewer`, modifiers[mod].open, false);
        t.eq(`MD-05 ${mod} click is not prevented by viewer`, modifiers[mod].seen, false);
      }
      t.eq('MD-05 settle after modifier clicks keeps viewer closed', modifierDialog, false);

      // External image: CSP blocks the load, but the viewer still receives the href.
      const extClick = await guardedClick(page, '.markdown-body a.zoom img[alt="外部"]');
      t.eq('MD-05 external zoom click is handled by viewer', extClick.seen, true);
      t.eq('MD-05 external zoom opens viewer', await page.waitFor(`document.querySelector('dialog.media-viewer')?.open === true`, 2500), true);
      const extViewer = await page.evaluate(`(() => { const d = document.querySelector('dialog.media-viewer'); return { src: d?.querySelector('img')?.getAttribute('src'), name: d?.querySelector('.media-name')?.textContent }; })()`);
      t.eq('MD-05 external viewer src is the external href', extViewer.src, 'http://127.0.0.1:9/ext.svg');
      t.eq('MD-05 external viewer name is alt', extViewer.name, '外部');
      await pressEscape(page);
      await waitDialogClosed(page);

      // --- table width rules: one wrap threshold, long column wraps, many columns scroll ---
      await page.goto(`${server.url}/wide-table.md`);
      await page.waitFor(`document.querySelector('.table-scroll table[data-table-layout]') !== null`, 3000);
      const wide = await page.evaluate(`(() => {
        const wrap = document.querySelector('.table-scroll');
        const table = wrap.querySelector('table');
        const cols = Array.from(table.querySelectorAll(':scope > colgroup[data-table-cols] > col')).map((col) => Math.round(parseFloat(col.style.width)));
        const headers = Array.from(table.querySelectorAll('thead th'));
        const longCell = table.querySelector('tbody tr td:nth-child(2)');
        return {
          overflow: getComputedStyle(wrap).overflowX,
          scrollable: wrap.scrollWidth > wrap.clientWidth,
          tableFills: Math.abs(table.getBoundingClientRect().width - wrap.getBoundingClientRect().width) <= 2,
          tableWider: table.getBoundingClientRect().width > wrap.clientWidth + 1,
          cols,
          shortNowrap: headers[0].hasAttribute('data-table-nowrap'),
          longNowrap: headers[1].hasAttribute('data-table-nowrap'),
          longWrapped: longCell.getBoundingClientRect().height > 40,
          docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
        };
      })()`);
      t.eq('MD-05 long table fills prose width without horizontal overflow', [wide.overflow, wide.scrollable, wide.tableFills, wide.tableWider], ['auto', false, true, false]);
      t.eq('MD-05 long table keeps the short column narrow and gives the remaining width to the long column', [wide.cols[0] === 96, wide.cols[1] >= 900, wide.shortNowrap, wide.longNowrap], [true, true, true, false]);
      t.eq('MD-05 long URL wraps inside its column instead of scrolling the table', wide.longWrapped, true);
      t.eq('MD-05 wide table does not overflow the document', wide.docOverflow, false);

      await page.goto(`${server.url}/many-columns.md`);
      await page.waitFor(`document.querySelector('.table-scroll table[data-table-layout]') !== null`, 3000);
      const many = await page.evaluate(`(() => {
        const wrap = document.querySelector('.table-scroll');
        const table = wrap.querySelector('table');
        const cols = Array.from(table.querySelectorAll(':scope > colgroup[data-table-cols] > col')).map((col) => Math.round(parseFloat(col.style.width)));
        const cells = Array.from(table.querySelectorAll('thead th'));
        wrap.scrollLeft = 160;
        return {
          overflow: getComputedStyle(wrap).overflowX,
          scrollable: wrap.scrollWidth > wrap.clientWidth,
          tableWider: table.getBoundingClientRect().width > wrap.clientWidth + 1,
          scrolled: wrap.scrollLeft > 0,
          cols,
          allNowrap: cells.every((cell) => cell.hasAttribute('data-table-nowrap')),
          docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
        };
      })()`);
      t.eq('MD-05 many-column table scrolls horizontally only inside the table wrapper', [many.overflow, many.scrollable, many.tableWider, many.scrolled, many.docOverflow], ['auto', true, true, true, false]);
      t.eq('MD-05 many-column table keeps every short column at least 96px and single-line', [many.cols.length, many.cols.every((width) => width >= 96), many.allNowrap], [12, true, true]);

      // --- notoc document hides TOC placeholders ---------------------------
      await page.goto(`${server.url}/notoc.md`);
      const notoc = await page.waitFor(
        `document.getElementById('shell').classList.contains('no-toc') && getComputedStyle(document.getElementById('toc-rail')).display === 'none'`,
        3000,
      );
      t.eq('MD-05 no-heading document hides TOC rail', notoc, true);
      const notocState = await page.evaluate(`({ hasToc: document.body.dataset.hasToc ?? null, railHidden: document.getElementById('toc-rail').hidden, slotHidden: document.getElementById('toc-slot').hidden, inlineDisplay: getComputedStyle(document.getElementById('toc-slot')).display })`);
      t.eq('MD-05 no-heading document clears has-toc', notocState.hasToc, null);
      t.eq('MD-05 no-heading document hides inline TOC slot', [notocState.railHidden, notocState.slotHidden, notocState.inlineDisplay], [true, true, 'none']);
    }, { width: 1440, height: 900 });

    // The lazy-highlight / big-code checks use a fresh page: after a modal
    // <dialog> in the same headless page, subsequent navigations do not fire
    // IntersectionObserver callbacks (test-harness artifact, not app code).
    await withPage(ctx.browser, async (page) => {
      await page.setViewport(1440, 900);
      await installDocProbes(page);

      // --- lazy highlight: far blocks highlight on scroll, re-observe <=900 -
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/long.md`);
      await page.waitFor(`document.querySelectorAll('.code-block').length === 3`, 4000);
      const near = await page.waitFor(`document.querySelectorAll('.markdown-body pre > code')[0]?.classList.contains('hljs')`, 5000);
      t.eq('MD-05 near code block highlights on load', near, true);
      const initial = await page.evaluate(`(() => ({
        hl: Array.from(document.querySelectorAll('.markdown-body pre > code')).map((code) => code.classList.contains('hljs')),
        io: window.__io.map((entry) => ({ root: entry.root, margin: entry.rootMargin, targets: entry.targets })),
      }))()`);
      t.eq('MD-05 far code blocks are not highlighted before scrolling', initial.hl, [true, false, false]);
      t.eq('MD-05 three pending blocks observe content-card with 1200px margin', initial.io.length === 3 && initial.io.every((entry) => entry.root === 'content-card doc-card' && entry.margin === '1200px 0px'), true, JSON.stringify(initial.io));
      await page.evaluate(`(() => { const card = document.querySelector('.content-card'); const code = document.querySelectorAll('.markdown-body pre > code')[1]; card.scrollTop = code.getBoundingClientRect().top - card.getBoundingClientRect().top + card.scrollTop - 300; })()`);
      const far1 = await page.waitFor(`document.querySelectorAll('.markdown-body pre > code')[1]?.classList.contains('hljs') && document.getElementById('L${far1Line}') !== null`, 5000);
      t.eq('MD-05 scrolling highlights the first far block', far1, true);
      t.eq('MD-05 first far block highlighted event has python class', await page.evaluate(`window.__highlighted.some((event) => event.cls.includes('language-python'))`), true);
      t.eq('MD-05 third block still pending after first far scroll', await page.evaluate(`document.querySelectorAll('.markdown-body pre > code')[2]?.classList.contains('hljs')`), false);
      t.eq('MD-05 first far block is line-targetable', await page.evaluate(`document.getElementById('L${far1Line}') !== null`), true);

      // Narrowing to <=900 re-observes remaining pending blocks.
      await page.setViewport(800, 900);
      const reobserved = await page.waitFor(`window.__io.length === 4`, 3000);
      t.eq('MD-05 narrow breakpoint re-observes pending blocks', reobserved, true);
      const afterNarrow = await page.evaluate(`(() => { const entry = window.__io[window.__io.length - 1]; return { root: entry.root, margin: entry.rootMargin, targets: entry.targets }; })()`);
      t.eq('MD-05 re-observe keeps content-card root and 1200px margin', afterNarrow.root === 'content-card doc-card' && afterNarrow.margin === '1200px 0px' && afterNarrow.targets.length === 1, true, JSON.stringify(afterNarrow));
      await page.evaluate(`document.querySelectorAll('.markdown-body pre > code')[2].scrollIntoView({ block: 'center' })`);
      const far2 = await page.waitFor(`document.querySelectorAll('.markdown-body pre > code')[2]?.classList.contains('hljs') && document.getElementById('L${far2Line}') !== null`, 5000);
      t.eq('MD-05 pending block highlights after re-observe', far2, true);
      t.eq('MD-05 third block anchor exists after highlight', await page.evaluate(`document.getElementById('L${far2Line}') !== null`), true);
      t.eq('MD-05 all three long-doc code blocks highlighted', await page.evaluate(`Array.from(document.querySelectorAll('.markdown-body pre > code')).map((code) => code.classList.contains('hljs')).join(',')`), 'true,true,true');

      // --- >256K code block: highlight skipped, label notes it -------------
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/bigcode.md`);
      await page.waitFor(`document.querySelector('.code-block .copy-btn') !== null`, 4000);
      const big = await page.evaluate(`(() => {
        const code = document.querySelector('.markdown-body pre > code');
        const bar = document.querySelector('.code-bar');
        return {
          length: code.textContent.length,
          skipped: code.dataset.highlightSkipped || '',
          hl: code.classList.contains('hljs'),
          lang: bar.querySelector('.lang')?.textContent.trim(),
          copy: bar.querySelector('.copy-label')?.textContent,
          io: window.__io.length,
          highlighted: window.__highlighted.length,
        };
      })()`);
      t.eq('MD-05 big code block exceeds 256K characters', big.length > 256 * 1024, true, `len=${big.length}`);
      t.eq('MD-05 big code block is marked highlight-skipped', big.skipped, '1');
      t.eq('MD-05 big code block is not highlighted', big.hl, false);
      t.eq('MD-05 big code block label notes highlight disabled', big.lang, 'python · 高亮已关闭');
      t.eq('MD-05 big code block still offers copy', big.copy, '复制');
      t.eq('MD-05 skipped code block creates no observer', big.io, 0);
      t.eq('MD-05 skipped code block dispatches no highlighted event', big.highlighted, 0);
      await stubClipboard(page);
      await page.evaluate(`document.querySelector('.copy-btn').click()`);
      t.eq('MD-05 skipped code block copy still works', await page.waitFor(`document.querySelector('.copy-btn').dataset.copyState === 'copied'`, 6000), true);
      const bigCopied = await page.evaluate(`(window.__copiedTexts[0] || '').length`);
      t.eq('MD-05 skipped code block copies full text', bigCopied > 256 * 1024, true, `copied=${bigCopied}`);
    }, { width: 1440, height: 900 });

    // --- no-JS fallback: readable content, no code bar/zoom/viewer ---------
    const noJs = await ctx.browser.openPage();
    try {
      await noJs.setViewport(1440, 900);
      await noJs.send('Emulation.setScriptExecutionDisabled', { value: true });
      await noJs.goto(`${server.url}/doc.md`);
      const state = await noJs.evaluate(`(() => {
        const hidden = (selector) => { const el = document.querySelector(selector); return !el || getComputedStyle(el).display === 'none'; };
        const rawTable = document.getElementById('raw-table');
        return {
          noJsClass: document.documentElement.classList.contains('no-js'),
          heading: document.querySelector('.markdown-body h1')?.textContent || '',
          endMarker: document.body.textContent.includes('DOC_END.'),
          codeBlocks: document.querySelectorAll('.code-block').length,
          codeBars: document.querySelectorAll('.code-bar').length,
          copyButtons: document.querySelectorAll('.copy-btn').length,
          rawPre: document.querySelector('.markdown-body pre > code') !== null,
          markdownScrolls: document.querySelectorAll('.table-scroll').length,
          rawTableWrapped: Boolean(rawTable?.closest('.table-scroll')),
          zoomAnchor: document.querySelector('.markdown-body a.zoom')?.getAttribute('href') || '',
          viewerHost: document.querySelector('dialog.media-viewer') !== null,
          exportHidden: hidden('#export-png') && hidden('#export-pdf') && hidden('#export-html'),
          tocHidden: hidden('#toc-rail') && hidden('#toc-slot'),
          chromeHidden: hidden('#appearance-toggle') && hidden('#nav-toggle'),
        };
      })()`);
      t.eq('MD-05 no-JS keeps the no-js class', state.noJsClass, true);
      t.eq('MD-05 no-JS content is readable', [state.heading, state.endMarker], ['文档页布局', true]);
      t.eq('MD-05 no-JS code stays plain pre>code without code bar', [state.codeBlocks, state.codeBars, state.copyButtons, state.rawPre], [0, 0, 0, true]);
      t.eq('MD-05 no-JS raw table is not wrapped', [state.markdownScrolls, state.rawTableWrapped], [1, false]);
      t.eq('MD-05 no-JS zoom anchor remains a plain link', state.zoomAnchor, '/pixel.svg');
      t.eq('MD-05 no-JS has no media viewer', state.viewerHost, false);
      t.eq('MD-05 no-JS hides export buttons', state.exportHidden, true);
      t.eq('MD-05 no-JS hides TOC placeholders', state.tocHidden, true);
      t.eq('MD-05 no-JS hides appearance/nav controls', state.chromeHidden, true);
    } finally {
      await noJs.close();
    }
  });
}
