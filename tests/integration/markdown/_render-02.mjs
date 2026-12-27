// MD-02: tables, strikethrough, task lists, footnotes, alerts, description
// lists, emoji, sup/sub, highlight/insert/spoiler and math placeholders.
// Server HTML is asserted with fetchText; the raw-HTML table wrapper is a
// client behaviour and is verified in a real browser.

import { fetchText, withPage, withServer } from '../../support/harness.mjs';
import { articleOf, between } from './_markdown-helpers.mjs';

export async function runMd02(t, ctx) {
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    const page = await fetchText(`${server.url}/extensions.md`);
    const html = page.text;
    const article = articleOf(html);
    t.eq('MD-02 extensions page responds 200', page.status, 200);
    t.includes('MD-02 extensions page is a doc', html, 'data-page="doc"');

    // --- tables -------------------------------------------------------------
    t.eq('MD-02 markdown tables are wrapped in table-scroll', (article.match(/<div class="table-scroll"><table>/g) || []).length, 2);
    t.includes('MD-02 left column style', article, '<th style="text-align:left">');
    t.includes('MD-02 center column style', article, '<th style="text-align:center">');
    t.includes('MD-02 right column style', article, '<th style="text-align:right">');
    t.includes('MD-02 plain column has no alignment', article, '<th>无</th>');
    t.includes('MD-02 inline code in table cell', article, '<td style="text-align:left"><code data-sourcepos="7:3-7:10">代码</code></td>');
    t.includes('MD-02 inline strong in table cell', article, '粗体</strong></td>');
    t.includes('MD-02 inline strikethrough in table cell', article, '<td style="text-align:right"><s>删除</s></td>');
    t.includes('MD-02 link in table cell', article, '<td><a href="/guide.md">链接</a></td>');
    t.includes('MD-02 image in table cell gets zoom wrapper', article, '<td style="text-align:left"><a class="zoom" href="/img.png"><img src="/img.png" alt="图" /></a></td>');
    t.includes('MD-02 escaped pipe stays in cell', article, 'x | y</td>');
    t.includes('MD-02 empty table cell renders', article, '<td style="text-align:right"></td>');
    t.includes('MD-02 trailing cell renders', article, '<td>末列</td>');
    t.includes('MD-02 rule before table stays a rule', article, '<hr data-sourcepos="10:1-10:3" />');
    t.includes('MD-02 table after rule exists', article, '<th><span class="src-line" id="L12"></span>表前</th>');
    // Raw HTML tables are not wrapped by the server; the shared table runtime adds the wrapper.
    t.includes('MD-02 raw html table passes through unwrapped', article, '<table class="raw-table"><tr><td>裸表</td></tr></table>');
    t.excludes('MD-02 raw html table is not server-wrapped', article, '<div class="table-scroll"><table class="raw-table">');

    // --- strikethrough / tasks ---------------------------------------------
    t.includes('MD-02 strikethrough nests emphasis', article, '<s><span class="src-line" id="L20"></span>外层 <em data-sourcepos="20:10-20:17">斜体</em> <strong data-sourcepos="20:19-20:28">粗体</strong></s>');
    t.includes('MD-02 nested strikethrough', article, '<s>嵌套 <s>内层</s> 结束</s>');
    t.excludes('MD-02 strikethrough never emits del', article, '<del>');
    t.includes('MD-02 single tilde is subscript', article, '<sub data-sourcepos="22:1-22:11"><span class="src-line" id="L22"></span>单波浪</sub>');
    t.includes('MD-02 double tilde is strikethrough', article, '<s>双波浪</s>');
    t.eq('MD-02 task lists appear three times (two ul + ordered)', (article.match(/class="contains-task-list"/g) || []).length, 3);
    t.eq('MD-02 task checkboxes are all disabled', (article.match(/class="task-list-item-checkbox"[^>]*disabled=""/g) || []).length, 4);
    t.eq('MD-02 task checkboxes preserve checked state', (article.match(/class="task-list-item-checkbox"[^>]*checked=""/g) || []).length, 3);
    t.includes('MD-02 nested task checkbox', article, '<li class="task-list-item" data-sourcepos="26:3-26:17">');
    t.includes('MD-02 ordered task list', article, '<ol class="contains-task-list" data-sourcepos="28:1-28:19">');
    t.excludes('MD-02 task source markers are consumed', article, '[x] 完成');
    t.excludes('MD-02 unchecked marker is consumed', article, '[ ] 待办');

    // --- footnotes ----------------------------------------------------------
    t.includes('MD-02 footnote reference', article, '<sup data-sourcepos="32:7-32:10" class="footnote-ref"><a href="#fn-1" id="fnref-1" data-footnote-ref>1</a></sup>');
    t.includes('MD-02 repeated footnote reference gets its own id', article, 'href="#fn-1" id="fnref-1-2"');
    t.includes('MD-02 inline footnote reference', article, 'href="#fn-__inline_1" id="fnref-__inline_1"');
    t.includes('MD-02 footnotes section', article, '<section data-sourcepos="34:1-34:21" class="footnotes" data-footnotes>');
    t.includes('MD-02 footnote backreference 1', article, 'href="#fnref-1" class="footnote-backref" data-footnote-backref data-footnote-backref-idx="1"');
    t.includes('MD-02 footnote backreference for repeat', article, 'href="#fnref-1-2" class="footnote-backref" data-footnote-backref data-footnote-backref-idx="1-2"');
    t.includes('MD-02 inline footnote body', article, '就地 <em data-sourcepos="32:44-32:51">注释</em>');
    t.includes('MD-02 inline footnote backreference', article, 'href="#fnref-__inline_1" class="footnote-backref"');

    // --- alerts -------------------------------------------------------------
    for (const [kind, title] of [
      ['note', 'Note'],
      ['tip', 'Tip'],
      ['important', 'Important'],
      ['warning', 'Warning'],
      ['caution', 'Caution'],
    ]) {
      t.includes(`MD-02 alert ${kind} class`, article, `<div class="markdown-alert markdown-alert-${kind}" data-sourcepos=`);
      t.includes(`MD-02 alert ${kind} title`, article, `<p class="markdown-alert-title">${title}</p>`);
    }
    t.includes('MD-02 unknown alert stays a blockquote', article, '<blockquote data-sourcepos="53:1-54:8">');
    t.includes('MD-02 unknown alert marker stays text', article, '[!UNKNOWN]');
    t.excludes('MD-02 unknown alert is not an alert div', article, 'markdown-alert-unknown');

    // --- description lists --------------------------------------------------
    t.includes('MD-02 description list renders dl', article, '<dl data-sourcepos="58:1-64:11">');
    t.includes('MD-02 description list first term', article, '<dt data-sourcepos="58:1-58:6"><span class="src-line" id="L58"></span>术语</dt>');
    t.includes('MD-02 description list first definition', article, '<dd data-sourcepos="59:1-59:11"><span class="src-line" id="L59"></span>定义一</dd>');
    t.includes('MD-02 description list second definition', article, '<dd data-sourcepos="61:1-61:11"><span class="src-line" id="L61"></span>定义二</dd>');
    t.includes('MD-02 description list second term', article, '<dt data-sourcepos="63:1-63:9"><span class="src-line" id="L63"></span>术语二</dt>');
    t.eq('MD-02 description list has two dd for the first term', (article.match(/<dd data-sourcepos="(?:59|61):/g) || []).length, 2);

    // --- emoji / sup-sub / highlight-insert-spoiler ------------------------
    t.includes('MD-02 emoji shortcodes decode', article, '😄');
    t.includes('MD-02 emoji shortcodes keep order', article, '👍 ❤️ 👍 :unknown_xyz:');
    t.includes('MD-02 superscript', article, 'x<sup data-sourcepos="72:2-72:4">2</sup>');
    t.includes('MD-02 subscript', article, 'H<sub data-sourcepos="72:7-72:9">2</sub>O');
    t.includes('MD-02 unclosed caret stays literal', article, 'a^b');
    t.includes('MD-02 unclosed tilde subscript', article, 'c<sub data-sourcepos="72:17-72:19">d</sub>');
    t.includes('MD-02 superscript conflict keeps trailing caret', article, 'x<sup data-sourcepos="74:2-74:4">2</sup>3^');
    t.includes('MD-02 subscript conflict keeps trailing tilde', article, 'y<sub data-sourcepos="74:13-74:15">a</sub>b~');
    t.includes('MD-02 highlight marker', article, '<mark data-sourcepos="76:1-76:10">');
    t.includes('MD-02 insert marker', article, '<ins data-sourcepos="76:12-76:21">插入</ins>');
    t.includes('MD-02 spoiler marker', article, '<span data-sourcepos="76:23-76:32" class="spoiler">剧透</span>');
    t.includes('MD-02 single markers stay literal', article, '=单= +单+ |单|');

    // --- math placeholders --------------------------------------------------
    t.includes('MD-02 inline math placeholder', article, '<span data-math-style="inline" data-sourcepos="80:8-80:15">E=mc^2</span>');
    t.includes('MD-02 double-dollar inline is display placeholder', article, '<span data-math-style="display" data-sourcepos="80:21-80:27">a+b</span>');
    t.includes('MD-02 backslash paren inline math', article, '<span data-math-style="inline" data-sourcepos="80:33-80:39">c+d</span>');
    t.includes('MD-02 display math block placeholder', article, '<span data-math-style="display" data-sourcepos="82:1-84:2">\na^2+b^2=c^2\n</span>');
    t.excludes('MD-02 math has no script engine', article, '<script');
    t.excludes('MD-02 math has no katex markup', article.toLowerCase(), 'katex');

    // --- extensions inside code stay literal --------------------------------
    const inlineCode = between(article, '<p data-sourcepos="88:1-88:57">', '</p>');
    t.includes('MD-02 inline code keeps all extension syntax', inlineCode, '**粗** ~~删~~ ==高亮== :smile: $x$ ||剧透|| ^上^');
    const fenced = between(article, '<code class="language-markdown">', '</code>');
    t.includes('MD-02 fenced table syntax is literal', fenced, '| a | b |');
    t.includes('MD-02 fenced task syntax is literal', fenced, '- [x] 任务');
    t.includes('MD-02 fenced strikethrough is literal', fenced, '~~删除~~');
    t.includes('MD-02 fenced highlight is literal', fenced, '==高亮==');
    t.includes('MD-02 fenced emoji shortcode is literal', fenced, ':smile:');
    t.includes('MD-02 fenced math is literal', fenced, '$x$');
    t.includes('MD-02 fenced spoiler is literal', fenced, '||剧透||');
    t.includes('MD-02 fenced superscript is literal', fenced, '^上^');
    t.excludes('MD-02 fenced table is not parsed', fenced, '<table');
    t.excludes('MD-02 fenced task is not parsed', fenced, 'task-list-item');
    t.excludes('MD-02 fenced highlight is not parsed', fenced, '<mark');
    t.excludes('MD-02 fenced math is not parsed', fenced, 'data-math-style');
    t.excludes('MD-02 fenced superscript is not parsed', fenced, '<sup');
    t.excludes('MD-02 fenced spoiler is not parsed', fenced, 'class="spoiler"');

    // --- CJK punctuation ----------------------------------------------------
    t.includes('MD-02 CJK punctuation around extensions', article, '中文，<strong data-sourcepos="101:10-101:19">强调</strong>；<code data-sourcepos="101:23-101:30">代码</code>。<mark data-sourcepos="101:34-101:43">高亮</mark>、<ins data-sourcepos="101:47-101:56">插入</ins>！<span data-sourcepos="101:60-101:69" class="spoiler">剧透</span>？');

    // --- focused table fixture ---------------------------------------------
    const table = await fetchText(`${server.url}/table.md`);
    t.eq('MD-02 table fixture responds 200', table.status, 200);
    t.includes('MD-02 table fixture left align', table.text, '<th style="text-align:left">');
    t.includes('MD-02 table fixture center align', table.text, 'style="text-align:center"');
    t.includes('MD-02 table fixture right align', table.text, 'style="text-align:right"');
    t.includes('MD-02 table fixture plain column', table.text, '<th>无</th>');
    t.includes('MD-02 table fixture inline code cell', table.text, '<td><code data-sourcepos=');
    t.includes('MD-02 table fixture image cell', table.text, '<td><a class="zoom" href="/img.png"><img src="/img.png" alt="图" /></a></td>');
    t.includes('MD-02 table fixture link cell', table.text, '<a href="/guide.md"><span class="src-line" id="L9"></span>链接</a>');
    t.includes('MD-02 table fixture escaped pipe', table.text, 'x | y</td>');
    t.includes('MD-02 table fixture empty cell', table.text, '<td></td>');

    const codePipe = await fetchText(`${server.url}/table-code-pipe.md`);
    t.includes('MD-02 escaped pipe survives code-ish neighbours', codePipe.text, 'x | y</td>');
    t.includes('MD-02 unescaped pipe in code span splits cells (known comrak behaviour)', codePipe.text, '<td>`a</td>');
    t.excludes('MD-02 code span pipe does not produce inline code', codePipe.text, '<code>a|b</code>');
  });

  // --- browser: raw HTML <table> gets the .table-scroll wrapper -------------
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    await withPage(ctx.browser, async (page) => {
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/raw-table.md`);
      const wrapped = await page.waitFor(
        `(() => { const table = document.querySelector('.markdown-body table'); return Boolean(table && table.parentElement.classList.contains('table-scroll')); })()`,
        3000,
      );
      t.eq('MD-02 raw html table is wrapped by the shared table layout runtime', wrapped, true);
      const raw = await page.evaluate(`(() => {
        const table = document.querySelector('.markdown-body table');
        const wrap = table?.closest('.table-scroll');
        return {
          wraps: document.querySelectorAll('.markdown-body .table-scroll').length,
          rawClass: table?.className || '',
          rawId: table?.id || '',
          overflow: wrap ? getComputedStyle(wrap).overflowX : '',
          text: wrap?.textContent.trim() || '',
        };
      })()`);
      t.eq('MD-02 raw table has one scroll wrapper', raw.wraps, 1);
      t.eq('MD-02 raw table keeps its id', raw.rawId, 'raw-table');
      t.eq('MD-02 raw table class is untouched', raw.rawClass, '');
      t.eq('MD-02 table wrapper scrolls horizontally', raw.overflow, 'auto');
      t.includes('MD-02 raw table content preserved', raw.text, '裸表');

      // On a page with server-wrapped and raw tables, every table is wrapped
      // exactly once (no nested .table-scroll).
      await page.goto(`${server.url}/extensions.md`);
      const all = await page.waitFor(
        `(() => {
          const tables = Array.from(document.querySelectorAll('.markdown-body table'));
          return tables.length === 3 && tables.every((table) => table.parentElement.classList.contains('table-scroll'));
        })()`,
        3000,
      );
      t.eq('MD-02 every table is wrapped exactly once after boot', all, true);
      const tableState = await page.evaluate(`(() => {
        const tables = Array.from(document.querySelectorAll('.markdown-body table'));
        const wraps = Array.from(document.querySelectorAll('.markdown-body .table-scroll'));
        const aligns = Array.from(document.querySelectorAll('.markdown-body th')).map((th) => th.style.textAlign);
        return {
          tables: tables.length,
          wraps: wraps.length,
          nested: document.querySelectorAll('.markdown-body .table-scroll .table-scroll').length,
          aligns,
          overflow: wraps.every((wrap) => getComputedStyle(wrap).overflowX === 'auto'),
          rawWrapped: document.querySelector('#extensions') === null && Boolean(document.querySelector('.raw-table')?.closest('.table-scroll')),
        };
      })()`);
      t.eq('MD-02 no nested table wrappers', tableState.nested, 0);
      t.eq('MD-02 wrapper count equals table count', [tableState.tables, tableState.wraps], [3, 3]);
      t.eq('MD-02 all wrappers are horizontal scrollers', tableState.overflow, true);
      t.eq('MD-02 raw table still wrapped on mixed page', tableState.rawWrapped, true);
      t.includes('MD-02 table alignment survives boot (left)', tableState.aligns.join(','), 'left');
      t.includes('MD-02 table alignment survives boot (center)', tableState.aligns.join(','), 'center');
      t.includes('MD-02 table alignment survives boot (right)', tableState.aligns.join(','), 'right');
    });
  });
}
