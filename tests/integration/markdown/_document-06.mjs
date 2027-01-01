// MD-06: document line targeting (`#L<n>`) and scroll/highlight lifecycle.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withPage, withServer } from '../../support/harness.mjs';
import {
  clickLocator,
  fixtureText,
  installDocProbes,
  lineNumber,
  settle,
} from './_markdown-helpers.mjs';

export async function runMd06(t, ctx) {
  const root = ctx.fixtureRoot;
  const lineSource = await fixtureText(root, 'line.md');
  const headingSource = await fixtureText(root, 'heading.md');
  const L = {
    intro: lineNumber(lineSource, 'intro paragraph marker'),
    alpha: lineNumber(lineSource, 'paragraph marker alpha'),
    second: lineNumber(lineSource, 'paragraph second line'),
    listOne: lineNumber(lineSource, 'list item marker one'),
    listTwo: lineNumber(lineSource, 'list item marker two'),
    nested: lineNumber(lineSource, 'nested marker'),
    quoteOne: lineNumber(lineSource, '> quote marker one'),
    quoteTwo: lineNumber(lineSource, '> quote marker two'),
    cell: lineNumber(lineSource, 'cell marker'),
    codeAlpha: lineNumber(lineSource, 'fn alpha_marker() {}'),
    codeBeta: lineNumber(lineSource, 'fn beta_marker() {}'),
    filler00: lineNumber(lineSource, 'filler paragraph 00'),
    filler20: lineNumber(lineSource, 'filler paragraph 20'),
    tail: lineNumber(lineSource, 'END_OF_LINE_DOC'),
  };
  const headingL1 = lineNumber(headingSource, '# L1');
  const headingBody = lineNumber(headingSource, 'L1 heading paragraph.');

  // Dynamic lazy-highlight document: a code block far below the initial fold.
  const lazyLines = ['# Lazy Doc', ''];
  for (let i = 0; i < 150; i += 1) lazyLines.push(`lazy filler ${i}`, '');
  lazyLines.push('```rust', 'fn lazy_alpha() {}', 'fn lazy_beta() {}', '```', '');
  for (let i = 0; i < 60; i += 1) lazyLines.push(`lazy tail ${i}`, '');
  await writeFile(join(root, 'lazy.md'), `${lazyLines.join('\n')}\n`);
  const lazyAlpha = lazyLines.indexOf('fn lazy_alpha() {}') + 1;
  const lazyBeta = lazyLines.indexOf('fn lazy_beta() {}') + 1;

  await withServer({ root }, async (server) => {
    await withPage(ctx.browser, async (page) => {
      await page.setViewport(1440, 900);
      await installDocProbes(page);

      const targetInfo = () => page.evaluate(`(() => {
        const t = document.querySelector('.line-target');
        const card = document.querySelector('.content-card');
        const head = document.querySelector('.island-head');
        const match = /^#L(\\d+)$/.exec(location.hash);
        const anchor = match ? document.getElementById('L' + match[1]) : null;
        const cardTop = card ? card.getBoundingClientRect().top : 0;
        return {
          count: document.querySelectorAll('.line-target').length,
          tag: t ? t.tagName : '',
          text: t ? (t.textContent || '').trim().slice(0, 90) : '',
          hash: location.hash,
          scroll: card ? Math.round(card.scrollTop) : 0,
          headHeight: head ? Math.round(head.getBoundingClientRect().height) : 0,
          relTop: t ? Math.round(t.getBoundingClientRect().top - cardTop) : null,
          anchorTop: anchor ? Math.round(anchor.getBoundingClientRect().top - cardTop) : null,
          anchorInTarget: Boolean(anchor && t && t.contains(anchor)),
          codeAnchors: Array.from(document.querySelectorAll('.markdown-body pre .src-line')).map((span) => span.id),
        };
      })()`);

      // --- page load with a line hash: smallest block + sticky-head offset --
      await page.goto(`${server.url}/line.md#L${L.alpha}`);
      t.eq('MD-06 page load applies line target', await page.waitFor(`document.querySelector('.line-target') !== null`, 3000), true);
      await settle(page, 100);
      const first = await targetInfo();
      t.eq('MD-06 paragraph line targets the paragraph block', first.tag, 'P');
      t.eq('MD-06 paragraph target contains both source lines', [first.text.includes('paragraph marker alpha'), first.text.includes('paragraph second line')], [true, true]);
      t.eq('MD-06 paragraph target scrolls the content card', first.scroll > 0, true);
      t.eq('MD-06 paragraph target carries the line anchor', first.anchorInTarget, true);
      t.eq('MD-06 page load leaves exactly one line target', first.count, 1);
      // The first landing can race with the browser's own fragment scroll; the
      // island corrects it after load so the anchor still clears the sticky head.
      const firstLanded = await page.waitFor(`(() => {
        const t = document.querySelector('.line-target');
        const card = document.querySelector('.content-card');
        const head = document.querySelector('.island-head');
        const match = /^#L(\\d+)$/.exec(location.hash);
        const anchor = match ? document.getElementById('L' + match[1]) : null;
        if (!t || !card || !head || !anchor) return false;
        const top = anchor.getBoundingClientRect().top - card.getBoundingClientRect().top;
        const headHeight = head.getBoundingClientRect().height;
        return top >= headHeight + 2 && top <= headHeight + 24;
      })()`, 3000);
      const firstAfterLoad = await targetInfo();
      t.eq('MD-06 first load lands the line target clear of the sticky island head',
        [firstLanded, firstAfterLoad.anchorTop >= firstAfterLoad.headHeight - 2 && firstAfterLoad.anchorTop <= firstAfterLoad.headHeight + 24],
        [true, true], JSON.stringify(firstAfterLoad));
      t.eq('MD-06 line hash matches location.hash', first.hash, `#L${L.alpha}`);

      // 2400ms highlight timer: wait for the class to disappear and use the
      // recorded DOM transition timestamps rather than a fixed sleep.
      const removed = await page.waitFor(`document.querySelector('.line-target') === null`, 8000);
      t.eq('MD-06 line target class is removed after timeout', removed, true);
      const events = await page.evaluate(`window.__lineEvents`);
      const off = events.find((event) => event.on === false && event.duration > 0);
      t.eq('MD-06 line target duration is about 2400ms', Boolean(off && off.duration >= 2000 && off.duration <= 6000), true, JSON.stringify(events));
      t.eq('MD-06 no line-target remains after expiry', await page.evaluate(`document.querySelectorAll('.line-target').length`), 0);

      // --- hashchange selects blocks by span, fallback and nesting ----------
      await page.evaluate(`location.hash = '#L${L.second}'`);
      await page.waitFor(`document.querySelector('.line-target')?.tagName === 'P'`, 2500);
      const second = await targetInfo();
      t.eq('MD-06 second line of a paragraph maps to the same paragraph', [second.tag, second.text.includes('paragraph second line')], ['P', true]);
      t.eq('MD-06 second paragraph target is unique', second.count, 1);

      await page.evaluate(`location.hash = '#L${L.listTwo}'`);
      await page.waitFor(`document.querySelector('.line-target')?.tagName === 'LI'`, 2500);
      const list = await targetInfo();
      t.eq('MD-06 list line selects the smallest li block', list.tag, 'LI');
      t.includes('MD-06 list target keeps its item text', list.text, 'list item marker two');
      t.eq('MD-06 list target is unique', list.count, 1);

      await page.evaluate(`location.hash = '#L${L.nested}'`);
      const nestedUl = await page.waitFor(`document.querySelector('.line-target')?.tagName === 'UL'`, 2500);
      await settle(page, 100);
      const nested = await targetInfo();
      // The nested ul and its li share the same range; document order picks the ul.
      t.eq('MD-06 nested list line selects the nested ul block', [nestedUl, nested.tag, nested.count], [true, 'UL', 1]);
      t.includes('MD-06 nested list target keeps the nested marker', nested.text, 'nested marker');

      await page.evaluate(`location.hash = '#L${L.quoteOne}'`);
      await page.waitFor(`document.querySelector('.line-target')?.tagName === 'BLOCKQUOTE'`, 2500);
      await settle(page, 100);
      const quote = await targetInfo();
      t.eq('MD-06 blockquote line selects the blockquote (outer wins equal spans)', quote.tag, 'BLOCKQUOTE');
      t.includes('MD-06 blockquote target keeps its text', quote.text, 'quote marker one');
      t.eq('MD-06 blockquote target scrolls to the inline L anchor', quote.anchorInTarget, true);
      t.eq('MD-06 blockquote anchor sits below the sticky head', quote.anchorTop >= quote.headHeight - 2 && quote.anchorTop <= quote.headHeight + 60, true, JSON.stringify(quote));
      t.eq('MD-06 blockquote target is unique', quote.count, 1);

      await page.evaluate(`location.hash = '#L${L.cell}'`);
      await page.waitFor(`document.querySelector('.line-target')?.tagName === 'TR'`, 2500);
      const row = await targetInfo();
      t.eq('MD-06 table row line selects the tr block', row.tag, 'TR');
      t.includes('MD-06 table row target text', row.text, 'cell marker');
      t.eq('MD-06 table row target is unique', row.count, 1);

      // Blank line after the code block: fallback to the next block.
      await page.evaluate(`location.hash = '#L${L.filler00 - 1}'`);
      await page.waitFor(`document.querySelector('.line-target')?.tagName === 'P'`, 2500);
      const blank = await targetInfo();
      t.eq('MD-06 blank line falls back to the next block', blank.tag, 'P');
      t.includes('MD-06 blank line fallback lands on following paragraph', blank.text, 'filler paragraph 00');
      t.eq('MD-06 blank line target is unique', blank.count, 1);

      // Mid-document paragraph target: scroll offset check away from page edges.
      await page.evaluate(`location.hash = '#L${L.filler20}'`);
      await page.waitFor(`document.querySelector('.line-target')?.textContent.includes('filler paragraph 20') && location.hash === '#L${L.filler20}'`, 2500);
      await settle(page, 100);
      const mid = await targetInfo();
      t.eq('MD-06 mid-document target lands below the sticky head', mid.relTop >= mid.headHeight - 2 && mid.relTop <= mid.headHeight + 40, true, JSON.stringify(mid));
      t.eq('MD-06 mid-document target scrolls the card', mid.scroll > 0, true);
      t.eq('MD-06 mid-document target is unique', mid.count, 1);

      // Code-line target: pre block + exact inline anchor, after lazy highlight.
      await page.evaluate(`location.hash = '#L${L.codeAlpha}'`);
      await page.waitFor(`document.querySelector('.line-target')?.tagName === 'PRE'`, 2500);
      await settle(page, 100);
      const code = await targetInfo();
      t.eq('MD-06 code line targets the pre block', code.tag, 'PRE');
      t.eq('MD-06 code line anchor is inside the target pre', code.anchorInTarget, true);
      t.includes('MD-06 code line target text', code.text, 'fn alpha_marker() {}');
      t.eq('MD-06 code line anchor lands below the sticky head', code.anchorTop >= code.headHeight - 2 && code.anchorTop <= code.headHeight + 60, true, JSON.stringify(code));
      t.eq('MD-06 code line target is unique', code.count, 1);

      // Out-of-range high line: fallback to the last block.
      await page.evaluate(`location.hash = '#L${L.tail + 500}'`);
      await page.waitFor(`document.querySelector('.line-target') !== null`, 2500);
      await settle(page, 100);
      const beyond = await targetInfo();
      t.eq('MD-06 out-of-range high line falls back to the last block', beyond.tag, 'P');
      t.includes('MD-06 out-of-range fallback is the final paragraph', beyond.text, 'END_OF_LINE_DOC');
      t.eq('MD-06 out-of-range target is unique', beyond.count, 1);

      // Invalid hashes are ignored and clear any previous highlight.
      for (const invalid of ['#L0', '#Lx', '#L', '#L-1', '#L1.5']) {
        await page.evaluate(`location.hash = ${JSON.stringify(invalid)}`);
        const cleared = await page.waitFor(`document.querySelectorAll('.line-target').length === 0`, 1500);
        t.eq(`MD-06 invalid hash ${invalid} clears highlight`, cleared, true);
        t.eq(`MD-06 invalid hash ${invalid} adds no target`, await page.evaluate(`document.querySelectorAll('.line-target').length`), 0);
      }

      // --- heading slug `l1` vs line hash `L1` -----------------------------
      await page.goto(`${server.url}/heading.md#l1`);
      await settle(page, 150);
      t.eq('MD-06 heading hash #l1 adds no line target', await page.evaluate(`document.querySelectorAll('.line-target').length`), 0);
      const headingState = await page.evaluate(`({ id: document.getElementById('l1')?.tagName || '', anchor: document.querySelector('a.anchor')?.getAttribute('href') || '' })`);
      t.eq('MD-06 heading id l1 stays addressable', headingState, { id: 'H1', anchor: '#l1' });
      await page.evaluate(`location.hash = '#L${headingBody}'`);
      await page.waitFor(`document.querySelector('.line-target')?.tagName === 'P'`, 2500);
      const headingLine = await targetInfo();
      t.includes('MD-06 uppercase L hash targets the source line paragraph', headingLine.text, 'L1 heading paragraph.');
      await page.evaluate(`location.hash = '#l1'`);
      t.eq('MD-06 switching back to heading hash clears line target', await page.waitFor(`document.querySelectorAll('.line-target').length === 0`, 2000), true);

      // --- reload and repeated hash values ---------------------------------
      await page.goto(`${server.url}/line.md#L${L.alpha}`);
      await page.waitFor(`document.querySelector('.line-target') !== null`, 3000);
      await page.reload();
      const afterReload = await page.waitFor(`document.querySelector('.line-target')?.tagName === 'P'`, 3000);
      t.eq('MD-06 reload with the same hash re-applies the target', afterReload, true);
      await page.evaluate(`location.hash = '#L${L.second}'`);
      await page.waitFor(`document.querySelector('.line-target') !== null && location.hash === '#L${L.second}'`, 2500);
      await page.evaluate(`location.hash = '#L${L.alpha}'`);
      const repeated = await page.waitFor(`location.hash === '#L${L.alpha}' && document.querySelector('.line-target')?.tagName === 'P'`, 2500);
      t.eq('MD-06 returning to a previous line hash re-applies target', repeated, true);
      t.includes('MD-06 repeated hash target text', (await targetInfo()).text, 'paragraph marker alpha');

      // --- TOC click and hashchange interplay ------------------------------
      await page.goto(`${server.url}/line.md`);
      await page.waitFor(`document.querySelector('#toc-island .toc-link') !== null`, 4000);
      await clickLocator(page, '#toc-island .toc-link[data-target="section-one"]');
      const tocOk = await page.waitFor(
        `document.querySelector('.content-card').scrollTop > 0 && document.querySelector('#toc-island .toc-link.active')?.dataset.target === 'section-one'`,
        2500,
      );
      t.eq('MD-06 TOC click works before line targeting', tocOk, true);
      t.eq('MD-06 TOC click writes the heading hash', await page.evaluate(`location.hash`), '#section-one');
      await page.evaluate(`location.hash = '#L${L.alpha}'`);
      const afterToc = await page.waitFor(`document.querySelector('.line-target')?.tagName === 'P'`, 2500);
      t.eq('MD-06 hashchange after TOC click applies line target', afterToc, true);
      await page.evaluate(`location.hash = '#section-one'`);
      t.eq('MD-06 heading hash after line target clears the class', await page.waitFor(`document.querySelectorAll('.line-target').length === 0`, 2000), true);
      const headingScroll = await page.waitFor(`document.querySelector('.content-card').scrollTop > 0`, 2000);
      t.eq('MD-06 heading hash scrolls the card to the section', headingScroll, true);

      // --- page load on a lazily highlighted code block --------------------
      await page.goto(`${server.url}/lazy.md#L${lazyAlpha}`);
      const lazyTarget = await page.waitFor(`document.querySelector('.line-target') !== null`, 4000);
      t.eq('MD-06 direct load on a far code line applies line target', lazyTarget, true);
      const lazyHl = await page.waitFor(`document.querySelector('.markdown-body pre > code')?.classList.contains('hljs')`, 8000);
      t.eq('MD-06 lazy code block highlights after line load', lazyHl, true);
      await settle(page, 200);
      const lazyCode = await targetInfo();
      t.eq('MD-06 lazy code target is the pre block', lazyCode.tag, 'PRE');
      t.eq('MD-06 lazy code target is unique', lazyCode.count, 1);
      t.eq('MD-06 lazy highlight re-adds code line anchors', lazyCode.codeAnchors.length >= 2 && lazyCode.codeAnchors.includes(`L${lazyAlpha}`), true, JSON.stringify(lazyCode.codeAnchors));
      t.eq('MD-06 lazy line anchor is inside the pre target', lazyCode.anchorInTarget, true);
      t.eq('MD-06 lazy highlight dispatches highlighted event', await page.evaluate(`window.__highlighted.some((event) => event.cls.includes('language-rust'))`), true);
      await page.evaluate(`location.hash = '#L${lazyBeta}'`);
      const lazySecond = await page.waitFor(`document.querySelector('.line-target')?.tagName === 'PRE' && location.hash === '#L${lazyBeta}'`, 3000);
      t.eq('MD-06 hashchange after highlight targets the next code line', lazySecond, true);
      const lazySecondInfo = await targetInfo();
      t.eq('MD-06 second lazy code anchor is inside the target', lazySecondInfo.anchorInTarget, true);
      t.eq('MD-06 second lazy code target is unique', lazySecondInfo.count, 1);
      t.includes('MD-06 lazy code target text contains both functions', lazySecondInfo.text, 'fn lazy_beta() {}');

      // Front matter still uses physical line numbers for document targets.
      await page.goto(`${server.url}/frontmatter.md#L7`);
      t.eq('MD-06 front matter page applies a line target', await page.waitFor(`document.querySelector('.line-target') !== null`, 3000), true);
      await settle(page, 100);
      const fm = await targetInfo();
      t.eq(
        'MD-06 front matter physical line 7 targets the paragraph',
        [fm.tag, fm.text.includes('fm target paragraph'), fm.anchorInTarget, fm.count],
        ['P', true, true, 1],
      );
      t.eq(
        'MD-06 front matter title is consumed while L7 and heading remain addressable',
        await page.evaluate(`!document.querySelector('.markdown-body')?.textContent.includes('title: FM Target') && document.getElementById('L7') !== null && document.getElementById('fm-target-heading') !== null`),
        true,
      );
    }, { width: 1440, height: 900 });
  });
}
