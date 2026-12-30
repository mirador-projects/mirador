// MD-01: CommonMark core semantics, code/list/quote blocks, front matter and
// the real-binary render cache (mtime/size/rel invalidation, 128-entry clear).

import { readFile, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, withServer } from '../../support/harness.mjs';
import { articleOf, fixtureText, lineNumber } from './_markdown-helpers.mjs';

export async function runMd01(t, ctx) {
  const root = ctx.fixtureRoot;
  const indexSource = await fixtureText(root, 'index.md');
  const setextH1Line = lineNumber(indexSource, 'Setext 一级');
  const setextH2Line = lineNumber(indexSource, 'Setext 二级');
  const pythonFenceLine = lineNumber(indexSource, '```python');
  const greetLine = lineNumber(indexSource, 'def greet(name):');
  const tableHeaderLine = lineNumber(indexSource, '| Left | Center | Right | Plain |');
  const indentedLine = lineNumber(indexSource, '    indented code');
  const quoteOneLine = lineNumber(indexSource, '> 一层');
  const quoteTwoLine = lineNumber(indexSource, '> > 二层');
  t.eq(
    'MD-01 crlf.md fixture really contains CRLF bytes',
    (await readFile(join(root, 'crlf.md'))).includes(Buffer.from('\r\n')),
    true,
  );
  t.eq(
    'MD-01 frontmatter-crlf.md fixture really contains CRLF bytes',
    (await readFile(join(root, 'frontmatter-crlf.md'))).includes(Buffer.from('\r\n')),
    true,
  );
  t.eq(
    'MD-01 frontmatter-bom.md fixture really starts with a UTF-8 BOM',
    (await readFile(join(root, 'frontmatter-bom.md'))).subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])),
    true,
  );

  await withServer({ root }, async (server) => {
    // --- core semantics -----------------------------------------------------
    const index = await fetchText(`${server.url}/index.md`);
    const html = index.text;
    const article = articleOf(html);
    t.eq('MD-01 index renders as a document page', index.status, 200);
    t.includes('MD-01 index uses the doc shell', html, 'data-page="doc"');
    t.includes('MD-01 index has markdown body', html, 'class="markdown-body"');
    t.excludes('MD-01 front matter is consumed', article, 'title: Markdown Core Fixture');
    t.excludes('MD-01 front matter does not leak into the body', article, 'tags: [core, commonmark]');

    // Emphasis, nesting, adjacent delimiters, escapes and code spans.
    t.includes('MD-01 strong emphasis', article, '粗体</strong>');
    t.includes('MD-01 emphasis', article, '斜体</em>');
    t.includes('MD-01 nested triple emphasis', article, '<em data-sourcepos="10:21-10:32"><strong data-sourcepos="10:22-10:31">粗斜</strong></em>');
    t.includes('MD-01 strikethrough renders as s', article, '<s>删除</s>');
    t.excludes('MD-01 strikethrough never renders del', article, '<del>');
    t.includes('MD-01 adjacent delimiter run is literal', article, '<strong data-sourcepos="14:1-14:10"><span class="src-line" id="L14"></span>a****b</strong>');
    t.includes('MD-01 unmatched opener stays text', article, '与 *<em data-sourcepos="14:17-14:19">a</em>');
    t.includes('MD-01 backslash escapes', article, '*不是斜体* 和 `不是代码` 和 © &amp; A');
    t.includes('MD-01 entities decode', article, '&amp; A');
    t.includes('MD-01 code span protects emphasis', article, 'a**b**c</code>');
    t.includes('MD-01 code span protects asterisks', article, 'a*b*c</code>');
    t.includes('MD-01 backslash inside code span is literal', article, '\\*转义\\*</code>');

    // Underscore/intraword rules and CJK neighbours.
    t.includes('MD-01 CJK asterisk emphasis', article, '中文<em data-sourcepos="12:7-12:14">强调</em>中文');
    t.includes('MD-01 intraword underscores stay literal', article, 'a__b__c 与 中文__粗__中文');
    t.includes('MD-01 intraword asterisks pair', article, '2<em data-sourcepos="12:63-12:65">3</em>4');

    // Image alt text is plain text.
    t.includes('MD-01 image alt strips emphasis', article, 'alt="粗体"');
    t.includes('MD-01 image alt keeps entity escaping', article, 'alt="a&amp;b"');
    t.includes('MD-01 image alt escapes angle brackets', article, 'alt="a&lt;b&gt;c"');
    t.excludes('MD-01 image alt has no nested strong', article, 'alt="<strong>');

    // Tight vs loose lists and ordered starts.
    t.includes('MD-01 tight list item has no paragraph', article, '<li data-sourcepos="24:1-24:9"><span class="src-line" id="L24"></span>tight a</li>');
    t.excludes('MD-01 tight list does not wrap items in p', article, '<li data-sourcepos="24:1-24:9">\n<p>');
    t.includes('MD-01 loose list item wraps paragraph', article, '<li data-sourcepos="29:1-29:9">\n<p data-sourcepos="29:3-29:9"><span class="src-line" id="L29"></span>loose a</p>');
    t.includes('MD-01 ordered list keeps start=4', article, '<ol data-sourcepos="35:1-36:7" start="4">');
    t.includes('MD-01 ordered list keeps start=4 items', article, 'four</li>');
    t.includes('MD-01 ordered list without start renders plain ol', article, '<ol data-sourcepos="40:1-41:6">');
    t.includes('MD-01 ordered list after paragraph restarts at one', article, 'one</li>');
    t.eq('MD-01 nested lists produce two unordered lists', (article.match(/<ul data-sourcepos="4[5-7]/g) || []).length, 2);
    t.includes('MD-01 nested ordered list', article, '<li data-sourcepos="47:5-47:13"><span class="src-line" id="L47"></span>有序</li>');

    // Task lists: readonly checkboxes, checked state preserved.
    t.includes('MD-01 task list class', article, '<ul class="contains-task-list" data-sourcepos="51:1-52:12">');
    t.eq('MD-01 task checkboxes are all disabled', (article.match(/class="task-list-item-checkbox"[^>]*disabled=""/g) || []).length, 2);
    t.eq('MD-01 task checkboxes preserve checked state', (article.match(/class="task-list-item-checkbox"[^>]*checked=""/g) || []).length, 1);
    t.includes('MD-01 task item keeps its text', article, '完成</li>');

    // Blockquotes, setext headings, horizontal rules.
    t.eq('MD-01 nested blockquotes', (article.match(/<blockquote /g) || []).length, 3);
    t.includes('MD-01 nested blockquote inner paragraph', article, `<blockquote data-sourcepos="${quoteTwoLine}:3-${quoteTwoLine}:10">`);
    t.includes('MD-01 outer blockquote range', article, `<blockquote data-sourcepos="${quoteOneLine}:1-${quoteTwoLine}:10">`);
    t.includes('MD-01 setext h1', article, `<h1 id="setext-一级" data-sourcepos="${setextH1Line}:1-`);
    t.includes('MD-01 setext h2', article, `<h2 id="setext-二级" data-sourcepos="${setextH2Line}:1-`);
    t.eq('MD-01 three horizontal rules render', (article.match(/<hr data-sourcepos=/g) || []).length, 3);

    // Code fences: language classes, tilde, indented, unknown, no language, escaping.
    t.includes('MD-01 python fence language class', article, `<pre data-sourcepos="${pythonFenceLine}:1-${pythonFenceLine + 3}:3">`);
    t.includes('MD-01 python fence has language class', article, '<code class="language-python">');
    t.includes('MD-01 fence content is escaped', article, 'return f&quot;hi {name}&quot;');
    t.includes('MD-01 text fence language class', article, 'class="language-text"');
    t.includes('MD-01 no-language fence has no class', article, '<code><span class="src-line"');
    t.includes('MD-01 no-language fence content', article, 'no language');
    t.includes('MD-01 unknown language class is preserved', article, 'class="language-unknownlang"');
    t.includes('MD-01 tilde fence gets js class', article, 'class="language-js"');
    t.includes('MD-01 indented code block', article, `<pre data-sourcepos="${indentedLine}:5-`);
    t.includes('MD-01 indented code content', article, 'indented code');
    t.includes('MD-01 html fence escapes script', article, '&lt;script&gt;alert(1)&lt;/script&gt;');
    t.excludes('MD-01 html fence does not execute or emit raw script', article, '<script>alert(1)</script>');
    t.eq('MD-01 server does not pre-highlight code', (article.match(/class="hljs|class="kw"/g) || []).length, 0);

    // Table alignment uses style attributes and gets the scroll wrapper.
    t.includes('MD-01 table scroll wrapper', article, '<div class="table-scroll"><table>');
    t.includes('MD-01 left alignment style', article, '<th style="text-align:left">');
    t.includes('MD-01 center alignment style', article, 'style="text-align:center"');
    t.includes('MD-01 right alignment style', article, 'style="text-align:right"');
    t.includes('MD-01 plain column has no align style', article, '<th>Plain</th>');
    t.includes('MD-01 table header line anchor', article, `id="L${tableHeaderLine}"`);
    t.excludes('MD-01 table never uses align attribute', article, 'align="left"');

    // Sourcepos anchors use raw file lines (front matter included in numbering).
    const headingLine = lineNumber(indexSource, '核心语义夹具');
    t.includes('MD-01 heading sourcepos uses raw line number', article, `<h1 id="核心语义夹具" data-sourcepos="${headingLine}:1-`);
    t.includes('MD-01 heading has a line anchor', article, `id="L${headingLine}"`);
    t.includes('MD-01 code lines get anchors', article, `id="L${greetLine}"`);

    // --- front matter variants ---------------------------------------------
    for (const [path, marker, label] of [
      ['/frontmatter.md', 'title: Front Matter Doc', 'normal front matter'],
      ['/frontmatter-empty.md', '---', 'empty front matter'],
      ['/frontmatter-unclosed.md', 'title: Unclosed', 'unclosed front matter'],
      ['/frontmatter-crlf.md', 'title: CRLF Front Matter', 'CRLF front matter'],
      ['/frontmatter-bom.md', 'title: BOM Front Matter', 'BOM front matter'],
    ]) {
      const page = await fetchText(`${server.url}${path}`);
      t.eq(`MD-01 ${label} page responds 200`, page.status, 200);
      if (path !== '/frontmatter-unclosed.md') {
        t.excludes(`MD-01 ${label} is consumed`, page.text, marker);
      }
    }
    const fm = await fetchText(`${server.url}/frontmatter.md`);
    const fmSource = await fixtureText(root, 'frontmatter.md');
    const fmLine = lineNumber(fmSource, '# Front Matter Heading');
    t.includes('MD-01 front matter doc heading renders', fm.text, 'id="front-matter-heading"');
    t.includes('MD-01 front matter heading keeps raw line', articleOf(fm.text), `data-sourcepos="${fmLine}:1-`);
    t.includes('MD-01 front matter heading anchor', fm.text, `id="L${fmLine}"`);

    const emptyFm = await fetchText(`${server.url}/frontmatter-empty.md`);
    const emptySource = await fixtureText(root, 'frontmatter-empty.md');
    const emptyLine = lineNumber(emptySource, '# After Empty Front Matter');
    t.includes('MD-01 empty front matter still renders heading', emptyFm.text, 'id="after-empty-front-matter"');
    t.includes('MD-01 empty front matter keeps raw line anchor', articleOf(emptyFm.text), `id="L${emptyLine}"`);

    const unclosed = await fetchText(`${server.url}/frontmatter-unclosed.md`);
    t.includes('MD-01 unclosed front matter falls back to rule', unclosed.text, '<hr data-sourcepos="1:1-1:3" />');
    t.includes('MD-01 unclosed front matter keeps its text', unclosed.text, 'title: Unclosed');
    t.includes('MD-01 unclosed front matter still parses heading', unclosed.text, 'id="heading-after-unclosed"');

    const fmCrlf = await fetchText(`${server.url}/frontmatter-crlf.md`);
    t.includes('MD-01 CRLF front matter is consumed', fmCrlf.text, 'id="crlf-front-matter-heading"');
    t.excludes('MD-01 CRLF front matter title is gone', fmCrlf.text, 'title: CRLF Front Matter');
    t.excludes('MD-01 CRLF front matter leaves no carriage returns', fmCrlf.text, '\r');

    const bomFm = await fetchText(`${server.url}/frontmatter-bom.md`);
    t.includes('MD-01 BOM front matter heading renders', bomFm.text, 'id="bom-front-matter-heading"');
    t.includes('MD-01 BOM front matter keeps raw line anchor', articleOf(bomFm.text), 'id="L5"');
    t.excludes('MD-01 BOM front matter is consumed', bomFm.text, 'title: BOM Front Matter');
    t.excludes('MD-01 BOM front matter leaves no BOM in output', bomFm.text, '\uFEFF');

    const triple = await fetchText(`${server.url}/triple-dash.md`);
    t.includes('MD-01 triple dash consumes only the first two blocks', articleOf(triple.text), '<hr data-sourcepos="3:1-3:3" />');
    t.excludes('MD-01 triple dash leaves no literal fences in body', articleOf(triple.text), '---');

    const boundary = await fetchText(`${server.url}/boundary.md`);
    t.includes('MD-01 setext wins before front matter logic', articleOf(boundary.text), '<h2 id="文字"');
    t.includes('MD-01 later yaml block is ordinary markdown', boundary.text, 'id="title-not-front-matter"');
    t.includes('MD-01 intro paragraph before delimiters survives', boundary.text, 'intro</p>');

    // --- CRLF and NUL -------------------------------------------------------
    const crlf = await fetchText(`${server.url}/crlf.md`);
    t.excludes('MD-01 CRLF document has no carriage returns in HTML', crlf.text, '\r');
    t.includes('MD-01 CRLF heading renders', crlf.text, 'id="crlf-doc"');
    t.includes('MD-01 CRLF line break text', crlf.text, 'line one\n');
    t.includes('MD-01 CRLF second line', crlf.text, 'line two</p>');
    const nul = await fetchText(`${server.url}/nul-char.md`);
    t.excludes('MD-01 NUL is not leaked into HTML', nul.text, '\u0000');
    t.includes('MD-01 NUL becomes replacement character', nul.text, 'a\uFFFDb');

    // --- render cache: canonical path + rel/mtime/size ----------------------
    const cachePath = join(root, 'cache.md');
    const fixed = new Date(Date.now() - 120_000);
    await utimes(cachePath, fixed, fixed);
    const oldPage = await fetchText(`${server.url}/cache.md`);
    t.includes('MD-01 cache warm page shows old content', oldPage.text, 'id="cache-old"');

    // Same size + identical mtime: cached HTML (with the old heading) is reused.
    await writeFile(cachePath, '# Cache New\n\nbody\n');
    await utimes(cachePath, fixed, fixed);
    const cached = await fetchText(`${server.url}/cache.md`);
    t.includes('MD-01 same mtime/size serves cached html', cached.text, 'id="cache-old"');
    t.excludes('MD-01 cached page hides the edit', cached.text, 'id="cache-new"');

    // Same size, newer mtime: cache misses.
    await writeFile(cachePath, '# Cache Alt\n\nbody\n');
    await utimes(cachePath, new Date(fixed.getTime() + 2000), new Date(fixed.getTime() + 2000));
    const byMtime = await fetchText(`${server.url}/cache.md`);
    t.includes('MD-01 mtime change invalidates cache', byMtime.text, 'id="cache-alt"');

    // Different size with the old mtime: cache misses because size is part of the key.
    await writeFile(cachePath, '# Cache Bigger Heading\n');
    await utimes(cachePath, fixed, fixed);
    const bySize = await fetchText(`${server.url}/cache.md`);
    t.includes('MD-01 size change invalidates cache', bySize.text, 'id="cache-bigger-heading"');

    // Symlink aliases share the canonical cache entry but keep their own rel
    // for relative-URL rewriting.
    if (process.platform !== 'win32') {
      await symlink(join(root, 'sub', 'pic.md'), join(root, 'alias.md'));
      const direct = await fetchText(`${server.url}/sub/pic.md`);
      t.includes('MD-01 symlink target resolves from its own directory', direct.text, 'src="/sub/pic.png"');
      const alias = await fetchText(`${server.url}/alias.md`);
      t.includes('MD-01 symlink alias rewrites from alias rel', alias.text, 'src="/pic.png"');
      t.excludes('MD-01 symlink alias does not reuse target rel', alias.text, 'src="/sub/pic.png"');
    }

  });

  // 128-entry clear runs in a fresh server so the cache starts empty: after
  // warming one target, 128 new documents still fit (target remains cached);
  // the 129th new document observes len > 128 and clears the whole map.
  await withServer({ root }, async (server) => {
    // Warming the target and restoring size+mtime hides the edit while cached.
    const target = join(root, 'cache-target.md');
    const targetFixed = new Date(Date.now() - 60_000);
    await writeFile(target, '# Cache Target Old\n\nbody\n');
    await utimes(target, targetFixed, targetFixed);
    const targetOld = await fetchText(`${server.url}/cache-target.md`);
    t.includes('MD-01 clear test warms target', targetOld.text, 'id="cache-target-old"');
    await writeFile(target, '# Cache Target New\n\nbody\n');
    await utimes(target, targetFixed, targetFixed);
    const targetHit = await fetchText(`${server.url}/cache-target.md`);
    t.includes('MD-01 clear test starts with cache hit', targetHit.text, 'id="cache-target-old"');
    for (let i = 0; i < 128; i += 1) {
      await writeFile(join(root, `cache-other-${String(i).padStart(3, '0')}.md`), `# Other ${i}\n`);
      const page = await fetchText(`${server.url}/cache-other-${String(i).padStart(3, '0')}.md`);
      if (page.status !== 200) t('MD-01 cache filler doc responds', false, `${i}: ${page.status}`);
    }
    const stillCached = await fetchText(`${server.url}/cache-target.md`);
    t.includes('MD-01 cache target is still cached after 128 fillers', stillCached.text, 'id="cache-target-old"');
    t.excludes('MD-01 cache target edit is not visible before the clear', stillCached.text, 'id="cache-target-new"');

    const lastFiller = 'cache-other-128.md';
    await writeFile(join(root, lastFiller), '# Other 128\n');
    const lastPage = await fetchText(`${server.url}/${lastFiller}`);
    t.eq('MD-01 129th filler doc responds', lastPage.status, 200);

    const targetAfter = await fetchText(`${server.url}/cache-target.md`);
    t.includes('MD-01 cache clear forces re-read after 128 entries', targetAfter.text, 'id="cache-target-new"');
    t.excludes('MD-01 cleared cache does not serve stale html', targetAfter.text, 'id="cache-target-old"');
  });
}
