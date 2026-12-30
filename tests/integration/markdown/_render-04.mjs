// MD-04: raw HTML passthrough under CSP, heading ids/anchors, front matter and
// markdown extension routing. Pure routing assertions use real HTTP; the CSP
// boundary is exercised in a real Chrome page.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, withPage, withServer } from '../../support/harness.mjs';
import { articleOf, clickLocator, fixtureText, lineNumber, settle } from './_markdown-helpers.mjs';

export async function runMd04(t, ctx) {
  const root = ctx.fixtureRoot;

  // --- main origin: raw HTML, headings, front matter, extension scope ------
  await withServer({ root }, async (server) => {
    t.eq(
      'MD-04 frontmatter-crlf.md fixture really contains CRLF bytes',
      (await readFile(join(root, 'frontmatter-crlf.md'))).includes(Buffer.from('\r\n')),
      true,
    );
    t.eq(
      'MD-04 frontmatter-bom.md fixture really starts with a UTF-8 BOM',
      (await readFile(join(root, 'frontmatter-bom.md'))).subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])),
      true,
    );
    const raw = await fetchText(`${server.url}/raw.md`);
    const rh = articleOf(raw.text);
    t.eq('MD-04 raw html page responds 200', raw.status, 200);
    t.includes('MD-04 raw block div passes through', rh, '<div class="raw-box">裸块 <b>bold</b></div>');
    t.includes('MD-04 raw inline html passes through', rh, 'a <b>内联</b> c 与 <script>window.__raw=1</script>');
    t.includes('MD-04 raw script tag is emitted', rh, '<script>window.__raw=1</script>');
    t.includes('MD-04 raw iframe tag is emitted', rh, '<iframe src="https://example.com/frame" id="raw-frame"></iframe>');
    t.includes('MD-04 raw table is emitted', rh, '<table id="raw-table"><tr><td>裸表</td></tr></table>');
    t.excludes('MD-04 raw table is not table-scroll wrapped by renderer', rh, '<div class="table-scroll"><table id="raw-table">');
    t.includes('MD-04 raw image is emitted verbatim', rh, '<img src="img.png" alt="裸图">');
    t.excludes('MD-04 raw image is not rewritten or zoom-wrapped', rh, 'class="zoom" href="/img.png"');
    t.includes('MD-04 raw javascript anchor passes through', rh, '<a href="javascript:alert(1)" id="raw-js-link">');
    t.includes('MD-04 raw img onerror attribute passes through', rh, 'onerror="window.__onerror=1"');
    t.includes('MD-04 code span escapes raw html', rh, '&lt;script&gt;code&lt;/script&gt;');
    t.includes('MD-04 fenced raw html is escaped', rh, '&lt;script&gt;fence&lt;/script&gt;');
    t.excludes('MD-04 fenced script is not live markup', rh, '<script>fence</script>');
    t.includes('MD-04 raw html heading keeps existing id', rh, '<h2 id="custom-raw">已有 id 的标题</h2>');
    t.excludes('MD-04 raw heading gets no renderer anchor', rh, 'data-heading-content="已有 id 的标题"');

    // Heading ids, anchors and duplicate handling.
    const headings = await fetchText(`${server.url}/headings.md`);
    const hh = articleOf(headings.text);
    const expectedIds = [
      ['h1', '一级标题'],
      ['h2', '二级-标题'],
      ['h3', '三级'],
      ['h4', '四级'],
      ['h5', '五级'],
      ['h6', '六级'],
      ['h2', '重复'],
      ['h2', '重复-1'],
      ['h2', '重复-1-1'],
      ['h2', '重复-2'],
      ['h2', '中文标题'],
      ['h2', '-火箭-emoji'],
      ['h2', '标点-a_bcd-e-f'],
      ['h2', '粗-code-链接'],
      ['h1', '-1'],
    ];
    for (const [tag, id] of expectedIds) {
      t.includes(`MD-04 heading ${tag} gets id ${id}`, hh, `<${tag} id="${id}" data-sourcepos=`);
    }
    t.includes('MD-04 duplicate heading anchor points to deduped id', hh, '<a href="#重复-2" aria-label="Link to heading \'重复\'" data-heading-content="重复" class="anchor"></a>');
    t.includes('MD-04 explicit suffix collision gets another suffix', hh, 'id="重复-1-1"');
    t.includes('MD-04 emoji slug drops emoji', hh, 'id="-火箭-emoji"');
    t.includes('MD-04 punctuation slug', hh, 'id="标点-a_bcd-e-f"');
    t.includes('MD-04 heading inline strong rendered', hh, '<strong data-sourcepos="27:4-27:10">');
    t.includes('MD-04 heading inline code rendered', hh, '<code data-sourcepos="27:12-27:17">code</code>');
    t.includes('MD-04 heading inline link rendered', hh, '<a href="/guide.md">链接</a>');
    t.includes('MD-04 heading anchor uses rendered text', hh, '<a href="#粗-code-链接" aria-label="Link to heading \'粗 code 链接\'" data-heading-content="粗 code 链接" class="anchor"></a>');
    t.includes('MD-04 empty heading gets a unique id', hh, '<h1 id="-1" data-sourcepos="29:1-29:1">');
    t.includes('MD-04 empty heading anchor label is empty', hh, 'aria-label="Link to heading \'\'"');

    // Front matter is consumed and keeps raw line numbers for sourcepos/anchors.
    const fmSource = await fixtureText(root, 'frontmatter.md');
    const fmLine = lineNumber(fmSource, '# FM Heading');
    const fmBodyLine = lineNumber(fmSource, 'body paragraph');
    const fm = await fetchText(`${server.url}/frontmatter.md`);
    t.excludes('MD-04 document front matter is consumed', fm.text, 'title: FM');
    t.includes('MD-04 front matter heading keeps raw line sourcepos', articleOf(fm.text), `<h1 id="fm-heading" data-sourcepos="${fmLine}:1-`);
    t.includes('MD-04 front matter heading keeps raw line anchor', articleOf(fm.text), `id="L${fmLine}"`);
    t.includes('MD-04 paragraph after front matter keeps raw line', articleOf(fm.text), `data-sourcepos="${fmBodyLine}:1-`);

    const fmCrlf = await fetchText(`${server.url}/frontmatter-crlf.md`);
    t.includes('MD-04 CRLF front matter is consumed', fmCrlf.text, 'id="crlf-heading"');
    t.excludes('MD-04 CRLF front matter leaks title', fmCrlf.text, 'title: CRLF');
    t.excludes('MD-04 CRLF front matter leaves no carriage returns', fmCrlf.text, '\r');
    t.includes('MD-04 CRLF heading line anchor', articleOf(fmCrlf.text), 'id="L5"');
    const fmEmpty = await fetchText(`${server.url}/frontmatter-empty.md`);
    t.includes('MD-04 empty front matter consumed', fmEmpty.text, 'id="empty-fm-heading"');
    const fmBom = await fetchText(`${server.url}/frontmatter-bom.md`);
    t.includes('MD-04 BOM front matter heading renders', fmBom.text, 'id="bom-front-matter-heading"');
    t.includes('MD-04 BOM front matter keeps raw line anchor', articleOf(fmBom.text), 'id="L5"');
    t.excludes('MD-04 BOM front matter is consumed', fmBom.text, 'title: BOM Front Matter');
    t.excludes('MD-04 BOM front matter leaves no BOM in output', fmBom.text, '\uFEFF');
    const fmUnclosed = await fetchText(`${server.url}/frontmatter-unclosed.md`);
    t.includes('MD-04 unclosed front matter becomes rule + text', articleOf(fmUnclosed.text), '<hr data-sourcepos="1:1-1:3" />');
    t.includes('MD-04 unclosed front matter keeps text', fmUnclosed.text, 'title: Unclosed');
    t.includes('MD-04 unclosed front matter heading parses', fmUnclosed.text, 'id="unclosed-heading"');
    const boundary = await fetchText(`${server.url}/boundary.md`);
    t.includes('MD-04 setext heading before front matter', articleOf(boundary.text), '<h2 id="文字"');
    t.includes('MD-04 yaml later in body stays markdown', boundary.text, 'id="title-not-front-matter"');
    const triple = await fetchText(`${server.url}/triple-dash.md`);
    t.includes('MD-04 triple dash consumes only the first two blocks', articleOf(triple.text), '<hr data-sourcepos="3:1-3:3" />');
    t.excludes('MD-04 triple dash leaves no literal fences in body', articleOf(triple.text), '---');

    const emptyHeadings = await fetchText(`${server.url}/empty-headings.md`);
    t.includes('MD-04 empty headings generate -1', emptyHeadings.text, '<h1 id="-1" data-sourcepos="1:1-1:1">');
    t.includes('MD-04 empty headings generate -2', emptyHeadings.text, '<h1 id="-2" data-sourcepos="3:1-3:2">');
    t.includes('MD-04 empty headings generate -3', emptyHeadings.text, '<h2 id="-3" data-sourcepos="5:1-5:3">');

    // Extension scope: only .md/.markdown render; .mdx/.mf are source pages;
    // .html/.xhtml are raw top-level documents.
    for (const path of ['/doc.md', '/doc.markdown', '/UPPER.MD', '/UPPER.MARKDOWN']) {
      const page = await fetchText(`${server.url}${path}`);
      t.eq(`MD-04 ${path} renders as document`, page.status, 200);
      t.includes(`MD-04 ${path} has markdown body`, page.text, 'class="markdown-body"');
      t.includes(`MD-04 ${path} has doc page kind`, page.text, 'data-page="doc"');
      t.includes(`MD-04 ${path} keeps file name in title`, page.text, `<title>${path.slice(1)} · mirador</title>`);
    }
    const mdx = await fetchText(`${server.url}/comp.mdx`);
    t.eq('MD-04 .mdx is a source page', mdx.status, 200);
    t.includes('MD-04 .mdx page kind source', mdx.text, 'data-page="source"');
    t.includes('MD-04 .mdx has source wrap', mdx.text, 'class="source-wrap"');
    t.includes('MD-04 .mdx has MDX label', mdx.text, '>MDX<');
    t.includes('MD-04 .mdx highlights as markdown source', mdx.text, 'class="language-markdown"');
    t.includes('MD-04 .mdx keeps raw component text', mdx.text, '&lt;Component /&gt;');
    t.excludes('MD-04 .mdx has no markdown body', mdx.text, 'class="markdown-body"');
    t.excludes('MD-04 .mdx has no preview action', mdx.text, 'aria-label="预览"');
    const mf = await fetchText(`${server.url}/manifest.mf`);
    t.includes('MD-04 .mf is a source page', mf.text, 'data-page="source"');
    t.includes('MD-04 .mf has Manifest label', mf.text, '>Manifest<');
    t.excludes('MD-04 .mf has no markdown body', mf.text, 'class="markdown-body"');
    t.excludes('MD-04 .mf has no preview action', mf.text, 'aria-label="预览"');

    const htmlPage = await fetchText(`${server.url}/page.html`);
    t.eq('MD-04 .html status', htmlPage.status, 200);
    t.eq('MD-04 .html content type is raw text/html', htmlPage.headers.get('content-type'), 'text/html');
    t.eq('MD-04 .html has no CSP', htmlPage.headers.get('content-security-policy'), null);
    t.includes('MD-04 .html is raw document', htmlPage.text, '<h1>HTML Top</h1>');
    t.excludes('MD-04 .html is not a markdown shell', htmlPage.text, 'data-page=');
    const xhtml = await fetchText(`${server.url}/page.xhtml`);
    t.eq('MD-04 .xhtml content type', xhtml.headers.get('content-type'), 'application/xhtml+xml');
    t.includes('MD-04 .xhtml is raw document', xhtml.text, 'xhtml top marker');
    t.excludes('MD-04 .xhtml is not a markdown shell', xhtml.text, 'markdown-body');

    // Export route on Markdown files.
    const exportPage = await fetchText(`${server.url}/doc.md?__mirador=export`);
    t.eq('MD-04 export route renders the document', exportPage.status, 200);
    t.includes('MD-04 export route has markdown body', exportPage.text, 'class="markdown-body"');
    const exportMdx = await fetchText(`${server.url}/comp.mdx?__mirador=export`);
    t.eq('MD-04 export route rejects non-markdown files', exportMdx.status, 404);
    const exportHtml = await fetchText(`${server.url}/page.html?__mirador=export`);
    t.eq('MD-04 export route rejects HTML files', exportHtml.status, 404);

    // Markdown export follows in-root links and is never disabled.
    const docPage = await fetchText(`${server.url}/doc.md`);
    t.includes('MD-04 doc export enables link following', docPage.text, 'data-export-follow-links="1"');
    t.excludes('MD-04 doc export is never disabled', docPage.text, 'data-export-offline-disabled');
    const rawMdSource = await fetchText(`${server.url}/doc.md?raw=1`);
    t.includes('MD-04 raw=1 source page has line anchors', rawMdSource.text, 'id="L1"');
    t.includes('MD-04 raw=1 source page offers preview', rawMdSource.text, 'aria-label="预览"');
    t.includes('MD-04 raw=1 source page uses markdown language class', rawMdSource.text, 'class="language-markdown"');
    const rawHtmlSource = await fetchText(`${server.url}/page.html?raw=1`);
    t.includes('MD-04 HTML raw=1 is a source page', rawHtmlSource.text, 'class="source-wrap"');
    t.excludes('MD-04 HTML raw=1 does not inline the raw document', rawHtmlSource.text, '<h1>HTML Top</h1>');
    const rawDownload = await fetchText(`${server.url}/doc.md?download=1`);
    t.includes('MD-04 download is an attachment', rawDownload.headers.get('content-disposition') || '', 'attachment');
    t.eq('MD-04 download returns original bytes', rawDownload.text, await readFile(join(root, 'doc.md'), 'utf8'));

    // CSP header contract for document pages.
    const csp = (await fetchText(`${server.url}/doc.md`)).headers.get('content-security-policy') || '';
    t.includes('MD-04 doc CSP default-src none', csp, "default-src 'none'");
    t.includes('MD-04 doc CSP script nonce', csp, "script-src 'nonce-");
    t.includes('MD-04 doc CSP frame-src none', csp, "frame-src 'none'");
    t.includes('MD-04 doc CSP object-src none', csp, "object-src 'none'");
    const scriptSrc = csp.split(';').map((part) => part.trim()).find((part) => part.startsWith('script-src')) || '';
    t.excludes('MD-04 doc CSP script-src has no self', scriptSrc, "'self'");
    t.excludes('MD-04 doc CSP script-src has no unsafe-inline', scriptSrc, "'unsafe-inline'");
    t.includes('MD-04 doc headers nosniff', (await fetchText(`${server.url}/doc.md`)).headers.get('x-content-type-options') || '', 'nosniff');

    // --- real browser: raw script/onerror/javascript: are blocked by CSP -----
    await withPage(ctx.browser, async (page) => {
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/script.md`);
      t.eq('MD-04 browser loads raw HTML document page', await page.waitFor(`document.querySelector('.markdown-body') !== null`, 3000), true);
      await settle(page, 250);
      const state = await page.evaluate(`(() => {
        const rawScript = document.querySelector('.markdown-body script');
        const frame = document.querySelector('#raw-frame');
        const rawImg = document.querySelector('#raw-img');
        const heading = document.querySelector('.markdown-body h1');
        return {
          rawScriptPresent: Boolean(rawScript),
          rawScriptNonce: rawScript ? rawScript.getAttribute('nonce') : 'missing',
          rawScriptExecuted: typeof window.__raw_script !== 'undefined',
          onerrorHandlerExecuted: typeof window.__onerror !== 'undefined',
          rawLinkExecuted: typeof window.__raw_link !== 'undefined',
          rawImgInAnchor: Boolean(rawImg && rawImg.closest('a')),
          rawImgSrc: rawImg?.getAttribute('src') || '',
          framePresent: Boolean(frame),
          frameSrc: frame?.getAttribute('src') || '',
          headingId: heading?.id || '',
          href: location.href,
        };
      })()`);
      t.eq('MD-04 raw script tag exists in the DOM', state.rawScriptPresent, true);
      t.eq('MD-04 raw script has no nonce', state.rawScriptNonce, null);
      t.eq('MD-04 raw inline script does not execute under CSP', state.rawScriptExecuted, false);
      t.eq('MD-04 raw inline event handler does not execute under CSP', state.onerrorHandlerExecuted, false);
      t.eq('MD-04 raw image is not wrapped in a zoom anchor', state.rawImgInAnchor, false);
      t.eq('MD-04 raw image src is not rewritten', state.rawImgSrc, 'missing.png');
      t.eq('MD-04 raw iframe element exists', state.framePresent, true);
      t.eq('MD-04 raw iframe src is preserved', state.frameSrc, 'about:blank');
      t.eq('MD-04 raw HTML page heading id is generated', state.headingId, '脚本边界');

      await clickLocator(page, '#raw-js-link');
      await settle(page, 250);
      const afterClick = await page.evaluate(`({ rawLink: typeof window.__raw_link !== 'undefined', href: location.href })`);
      t.eq('MD-04 raw javascript: href does not execute under CSP', afterClick.rawLink, false);
      t.eq('MD-04 raw javascript: link does not navigate away', afterClick.href.includes('/script.md'), true);

      // Browser DOM ids for the headings fixture: unique, anchors point at them.
      await page.goto(`${server.url}/headings.md`);
      await page.waitFor(`document.querySelectorAll('.markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body h4, .markdown-body h5, .markdown-body h6').length >= 15`, 3000);
      const dom = await page.evaluate(`(() => {
        const headings = Array.from(document.querySelectorAll('.markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body h4, .markdown-body h5, .markdown-body h6'));
        const ids = headings.map((heading) => heading.id);
        return {
          ids,
          unique: new Set(ids).size === ids.length,
          anchors: headings.map((heading) => heading.querySelector('a.anchor')?.getAttribute('href') || ''),
          dataContent: headings.map((heading) => heading.querySelector('a.anchor')?.getAttribute('data-heading-content') || ''),
        };
      })()`);
      t.eq('MD-04 browser heading ids are unique', dom.unique, true);
      t.eq('MD-04 browser heading anchors target their ids', dom.anchors.every((href, index) => href === `#${dom.ids[index]}`), true);
      t.eq('MD-04 browser duplicate ids deduped', dom.ids.includes('重复') && dom.ids.includes('重复-1') && dom.ids.includes('重复-1-1') && dom.ids.includes('重复-2'), true);
      t.eq('MD-04 browser heading anchor content strips markdown', dom.dataContent[dom.ids.indexOf('粗-code-链接')], '粗 code 链接');
      t.eq('MD-04 browser empty heading id', dom.ids[dom.ids.length - 1], '-1');
    }, { width: 1440, height: 900 });
  });

}
