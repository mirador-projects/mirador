// MD-03: URL rewriting, protocol whitelist, autolinks and image zoom wrappers.
// All assertions are against server-rendered HTML (browser:false friendly).

import { fetchText, withServer } from '../../support/harness.mjs';
import { articleOf } from './_markdown-helpers.mjs';

export async function runMd03(t, ctx) {
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    // --- link rewriting -----------------------------------------------------
    const links = await fetchText(`${server.url}/links.md`);
    const lh = articleOf(links.text);
    t.eq('MD-03 links page responds 200', links.status, 200);
    t.includes('MD-03 sibling relative link', lh, '<a href="/sub/b.md">');
    t.includes('MD-03 out-of-root traversal from root doc returns original target', lh, '<a href="../img/a.png">上级</a>');
    t.includes('MD-03 root-relative link', lh, '<a href="/abs/a.md">');
    t.includes('MD-03 root document links resolve from root', lh, '<a href="/img/x.png">');
    t.includes('MD-03 CJK path segments are encoded', lh, '<a href="/%E4%B8%AD%E6%96%87%E7%9B%AE%E5%BD%95/%E8%AF%B4%E6%98%8E.md">');
    t.includes('MD-03 out-of-root traversal returns original target', lh, '<a href="../img/a.png">');
    t.includes('MD-03 %20 target decodes and encodes once', lh, '<a href="/my%20file.png">');
    t.includes('MD-03 %2520 target names literal %20'  , lh, '<a href="/my%20file.png">');
    t.eq('MD-03 both %20 and %2520 targets encode to the same href', (lh.match(/<a href="\/my%20file\.png">/g) || []).length, 2);
    t.includes('MD-03 %23 stays a path character', lh, '<a href="/a%23b.md">');
    t.includes('MD-03 %3F stays a path character', lh, '<a href="/a%3Fb.md">');
    t.includes('MD-03 literal percent is encoded', lh, '<a href="/100%25.png">');
    t.includes('MD-03 decoded plus stays literal', lh, '<a href="/a+b.png">');
    t.includes('MD-03 CJK literal target is encoded', lh, '<a href="/%E4%B8%AD%E6%96%87.png">');
    t.includes('MD-03 query and fragment stay verbatim', lh, '<a href="/doc.md?raw=1#L10">');
    t.includes('MD-03 encoded query stays verbatim', lh, '<a href="/doc.md?q=a%20b">');
    t.includes('MD-03 plus query stays verbatim', lh, '<a href="/doc.md?q=a+b">');
    t.includes('MD-03 anchor-only target is percent encoded', lh, '<a href="#%E9%94%9A">');
    t.includes('MD-03 query-only keeps current document path', lh, '<a href="/links.md?raw=1">');
    t.includes('MD-03 query-only with fragment keeps path', lh, '<a href="/links.md?download=1#L2">');
    t.includes('MD-03 external scheme stays verbatim', lh, '<a href="https://example.com/a">');
    t.includes('MD-03 mailto stays verbatim', lh, '<a href="mailto:a@example.com">');
    t.includes('MD-03 tel stays verbatim', lh, '<a href="tel:+123">');
    t.includes('MD-03 ftp stays verbatim', lh, '<a href="ftp://example.com/f">');
    t.includes('MD-03 custom scheme stays verbatim', lh, '<a href="custom+scheme:x">');
    t.includes('MD-03 protocol-relative target stays verbatim', lh, '<a href="//cdn.example/x">');
    t.includes('MD-03 empty destination stays empty', lh, '<a href="">空</a>');
    t.includes('MD-03 angle destination with space is encoded', lh, '<a href="/a%20b.md">空格</a>');
    t.includes('MD-03 bare space destination is not a link', lh, '[非法空格](a b.md)');
    t.includes('MD-03 image sibling path rewritten', lh, '<a class="zoom" href="/img/a.png"><img src="/img/a.png" alt="图" /></a>');
    t.includes('MD-03 image %20 target shares rule', lh, '<a class="zoom" href="/my%20file.png"><img src="/my%20file.png" alt="空格图" /></a>');
    t.includes('MD-03 root-relative image target', lh, '<a class="zoom" href="/img/a.png"><img src="/img/a.png" alt="根图" /></a>');

    // Nested document: relative targets resolve from the doc parent directory.
    const sub = articleOf((await fetchText(`${server.url}/sub/links.md`)).text);
    t.includes('MD-03 nested doc parent link', sub, '<a href="/img/a.png"><span class="src-line" id="L3"></span>上级</a>');
    t.includes('MD-03 nested doc sibling link', sub, '<a href="/sub/b.md">同级</a>');
    t.includes('MD-03 nested doc two-level escape returns original', sub, '<a href="../../x.md">上上级</a>');
    t.includes('MD-03 nested doc root-relative link', sub, '<a href="/abs/a.md">根相对</a>');
    t.includes('MD-03 nested doc query-only keeps nested path', sub, '<a href="/sub/links.md?raw=1">查询</a>');
    t.includes('MD-03 nested doc anchor', sub, '<a href="#%E9%94%9A">锚点</a>');
    t.includes('MD-03 nested doc traversal beyond root is untouched', sub, '<a href="../../../outside/x.md"><span class="src-line" id="L5"></span>越根</a>');
    t.includes('MD-03 nested doc dot segment folds', sub, '<a href="/sub/b.md">折叠</a>');
    t.includes('MD-03 nested doc double slash collapses', sub, '<a href="/sub/a/b.md">双斜线</a>');
    t.includes('MD-03 nested doc dot-dot pops', sub, '<a href="/sub/a/c.md">点段</a>');
    t.includes('MD-03 nested doc image parent link', sub, '<a class="zoom" href="/img/a.png"><img src="/img/a.png" alt="子图" /></a>');

    // --- protocol whitelist + data URIs ------------------------------------
    const bad = await fetchText(`${server.url}/bad-links.md`);
    const bh = articleOf(bad.text);
    t.eq('MD-03 bad-links page responds 200', bad.status, 200);
    for (const scheme of ['javascript:', 'JavaScript:', 'JaVaScRiPt:', 'vbscript:', 'file:', 'vscode:', 'vscode-insiders:']) {
      t.excludes(`MD-03 rejected link scheme ${scheme} yields no href`, bh, `href="${scheme}`);
    }
    t.excludes('MD-03 rejected data html link yields no href', bh, 'href="data:text/html');
    t.excludes('MD-03 rejected data application link yields no href', bh, 'href="data:application');
    t.excludes('MD-03 rejected javascript image yields no img', bh, '<img src="javascript:');
    t.excludes('MD-03 rejected vbscript image yields no img', bh, '<img src="vbscript:');
    t.excludes('MD-03 rejected data text image yields no img', bh, '<img src="data:text/html');
    t.excludes('MD-03 data image without semicolon is rejected', bh, '<img src="data:image/png,AAAA"');
    t.excludes('MD-03 uppercase unregistered data subtype is rejected (known boundary)', bh, '<img src="DATA:IMAGE/SVG+XML');
    t.includes('MD-03 rejected link keeps label text', bh, '脚本 大写 混淆 vb 文件 vscode vscode-insiders data html 空格脚本');
    t.includes('MD-03 rejected link with emphasis keeps inline markup', bh, '带强调 <strong data-sourcepos="7:');
    t.includes('MD-03 rejected link emphasis keeps its label', bh, '标签</strong>');
    t.includes('MD-03 rejected image keeps alt text', bh, '脚本图');
    t.includes('MD-03 rejected image with emphasis keeps alt text', bh, '带强调 alt');
    t.includes('MD-03 data image svg passes through', bh, 'href="data:image/svg+xml;base64,AAAA"');
    t.includes('MD-03 data image png passes as image', bh, '<img src="data:image/png;base64,iVBORw0KGgo=" alt="registered" />');
    t.includes('MD-03 data image png passes as link', bh, 'href="data:image/png;base64,AAAA"');
    t.includes('MD-03 obfuscated javascript becomes internal path', bh, 'href="/javascript%3Aalert(1)"');
    t.excludes('MD-03 obfuscated javascript never yields scheme href', bh, 'href="javascript:');

    // --- autolinks ----------------------------------------------------------
    const auto = await fetchText(`${server.url}/autolinks.md`);
    const ah = articleOf(auto.text);
    t.includes('MD-03 bare https linkified', ah, '<a href="https://example.com/a">https://example.com/a</a>');
    t.includes('MD-03 bare http with port linkified', ah, '<a href="http://127.0.0.1:8000/">http://127.0.0.1:8000/</a>');
    t.includes('MD-03 www literal is linkified', ah, '<a href="http://www.example.com">www.example.com</a>');
    t.includes('MD-03 email literal is linkified', ah, '<a href="mailto:user@example.com">user@example.com</a>');
    t.includes('MD-03 full-width period ends autolink', ah, '<a href="https://example.com/a">https://example.com/a</a>。结束');
    t.includes('MD-03 unicode space ends autolink', ah, '</a>　后面是中文说明');
    t.excludes('MD-03 prose after unicode space is not swallowed', ah, '%E5%90%8E');
    t.includes('MD-03 explicit angle autolink keeps full-width punctuation', ah, '<a href="https://example.com/a%E3%80%82%E7%BB%93%E6%9D%9F">https://example.com/a。结束</a>');
    t.includes('MD-03 CJK URL path stays in link and is encoded in href', ah, '<a href="https://zh.wikipedia.org/wiki/%E4%B8%AD%E6%96%87%E6%9D%A1%E7%9B%AE">https://zh.wikipedia.org/wiki/中文条目</a>');
    t.includes('MD-03 balanced parentheses stay in autolink', ah, '<a href="https://en.wikipedia.org/wiki/A_(b)">https://en.wikipedia.org/wiki/A_(b)</a>');
    t.includes('MD-03 query string is escaped once', ah, '<a href="https://e.com/x?a=1&amp;b=2">https://e.com/x?a=1&amp;b=2</a>');
    t.excludes('MD-03 query string is not double escaped', ah, '&amp;amp;');
    t.includes('MD-03 inline code is not linkified', ah, '<code data-sourcepos="15:8-15:27">https://e.com/code</code>');
    t.includes('MD-03 explicit link label is used as-is', ah, '<a href="https://e.com/link">显式</a>');
    t.includes('MD-03 image alt is not linkified', ah, 'alt="alt https://e.com/alt"');
    t.includes('MD-03 image alt is not linkified markup', ah, '<a class="zoom" href="/img.png"><img src="/img.png" alt="alt https://e.com/alt" /></a>');
    t.eq('MD-03 image alt creates only the zoom anchor', (ah.match(/<a class="zoom"/g) || []).length, 1);
    t.includes('MD-03 heading linkifies bare URL', ah, '<h2 id="标题-httpsecomh" data-sourcepos="17:1-17:25">');
    t.includes('MD-03 heading linkified text', ah, '<a href="https://e.com/h">https://e.com/h</a>');
    t.includes('MD-03 table cell linkifies bare URL', ah, '<td><a href="https://e.com/t">');
    t.includes('MD-03 angle-looking inline HTML stays literal (accepted deviation)', ah, '<a b.md>');
    t.excludes('MD-03 angle-looking inline HTML gets no href', ah, '<a b.md href=');
    t.includes('MD-03 entity stops the autolink', ah, '<a href="https://e.com/entity">https://e.com/entity</a>© 结束。');

    // --- remaining rewrite/data/autolink branches --------------------------
    const extra = articleOf((await fetchText(`${server.url}/extra-links.md`)).text);
    t.includes('MD-03 empty destination stays empty', extra, '<a href="">');
    t.includes('MD-03 empty destination keeps its label', extra, '空</a>');
    t.includes('MD-03 whitespace destination trims to empty', extra, '<a href="">空白</a>');
    t.includes('MD-03 angle destination with spaces is trimmed', extra, '<a href="/a">尖角</a>');
    for (const [label, text, uri] of [
      ['gif', '数据 gif', 'data:image/gif;base64,AAAA'],
      ['webp', '数据 webp', 'data:image/webp;base64,AAAA'],
      ['avif', '数据 avif', 'data:image/avif;base64,AAAA'],
      ['params', '数据参数', 'data:image/svg+xml;charset=utf-8;base64,PHN2Zy8+'],
    ]) {
      t.includes(`MD-03 data ${label} link href is preserved`, extra, `href="${uri}"`);
      t.includes(`MD-03 data ${label} link keeps its label`, extra, `${text}</a>`);
    }
    for (const [label, alt, uri] of [
      ['gif', 'gif', 'data:image/gif;base64,AAAA'],
      ['jpeg', 'jpeg', 'data:image/jpeg;base64,AAAA'],
      ['bmp', 'bmp', 'data:image/bmp;base64,AAAA'],
      ['x-icon', 'xicon', 'data:image/x-icon;base64,AAAA'],
    ]) {
      t.includes(
        `MD-03 data ${label} image is allowed`,
        extra,
        `<a class="zoom" href="${uri}"><img src="${uri}" alt="${alt}" /></a>`,
      );
    }
    t.includes('MD-03 registered data image without payload is allowed', extra, '<img src="data:image/webp;base64" alt="noPayload" />');
    t.includes('MD-03 uppercase registered data image is allowed', extra, '<img src="DATA:IMAGE/PNG;BASE64,AAAA" alt="upperPng" />');
    t.excludes('MD-03 uppercase unregistered data image is rejected', extra, '<img src="DATA:IMAGE/SVG+XML');
    t.includes('MD-03 uppercase unregistered data image keeps alt', extra, 'upperSvg');
    t.excludes('MD-03 leading-space javascript never yields a scheme href', extra, 'href="javascript:');
    t.excludes('MD-03 leading-space javascript never yields a spaced href', extra, 'href="  javascript:');
    t.includes('MD-03 leading-space javascript keeps its label', extra, '前导空格');
    t.includes('MD-03 uppercase autolink scheme is preserved', extra, '<a href="HTTPS://EXAMPLE.COM/A">HTTPS://EXAMPLE.COM/A</a>');
    for (const [index, ch] of ['。', '，', '、', '；', '：', '！', '？'].entries()) {
      const n = index + 1;
      t.includes(
        `MD-03 full-width punctuation ${ch} ends the autolink`,
        extra,
        `<a href="https://e.com/p${n}">https://e.com/p${n}</a>${ch}结束`,
      );
    }
    t.includes('MD-03 trailing ASCII period ends the autolink', extra, '<a href="https://e.com/ascii">https://e.com/ascii</a>. 结束');
    t.excludes('MD-03 fenced code is not linkified', extra, 'href="https://e.com/fence"');
    t.includes('MD-03 fenced code keeps its URL literal', extra, 'https://e.com/fence');

    // --- zoom wrappers ------------------------------------------------------
    const zoom = articleOf((await fetchText(`${server.url}/zoom.md`)).text);
    t.eq('MD-03 eight zoom wrappers rendered', (zoom.match(/<a class="zoom" /g) || []).length, 8);
    t.includes('MD-03 inline image zoom wrapper', zoom, '<a class="zoom" href="/img.png"><img src="/img.png" alt="内联" /></a>');
    t.includes('MD-03 image title stays on img', zoom, '<a class="zoom" href="/img.png"><img src="/img.png" alt="标题" title="标题" /></a>');
    t.includes('MD-03 reference image zoom wrapper', zoom, '<a class="zoom" href="/img.png"><img src="/img.png" alt="引用" title="引用标题" /></a>');
    t.includes('MD-03 data URI image zoom wrapper', zoom, '<a class="zoom" href="data:image/svg+xml;base64,PHN2Zy8+"><img src="data:image/svg+xml;base64,PHN2Zy8+" alt="数据" /></a>');
    t.eq('MD-03 badge image inside link is not wrapped', (zoom.match(/<a href="\/guide\.md">/g) || []).length, 2);
    t.includes('MD-03 badge image nested in link', zoom, '<a href="/guide.md"><img src="/img.png" alt="徽章" /></a>');
    t.includes('MD-03 emphasized badge stays unwrapped', zoom, '<a href="/guide.md"><strong data-sourcepos="5:37-5:61"><img src="/img.png" alt="粗徽章" /></strong></a>');
    t.excludes('MD-03 no zoom anchor around badge', zoom, 'class="zoom" href="/guide.md"');
    t.includes('MD-03 image in heading wrapped', zoom, '<h2 id="标题图-图"');
    t.includes('MD-03 image in list wrapped', zoom, '列表图 <a class="zoom" href="/img.png">');
    t.includes('MD-03 image in quote wrapped', zoom, '引用图 <a class="zoom" href="/img.png">');
    t.includes('MD-03 image in table wrapped', zoom, '<td><a class="zoom" href="/img.png"><img src="/img.png" alt="图" /></a></td>');
    t.includes('MD-03 inline code image is literal', zoom, '<code data-sourcepos="23:1-23:23">![代码内](img.png)</code>');
    t.includes('MD-03 fenced image is literal', zoom, '![围栏内](img.png)');
    const pairs = [...zoom.matchAll(/<a class="zoom" href="([^"]*)"><img src="([^"]*)"/g)].map((match) => [match[1], match[2]]);
    t.eq('MD-03 every zoom href equals its img src', pairs.every(([href, src]) => href === src), true);

    // --- raw HTML bypasses the URL/link policy ------------------------------
    const raw = articleOf((await fetchText(`${server.url}/raw-bypass.md`)).text);
    t.includes('MD-03 raw javascript anchor passes through', raw, '<a href="javascript:alert(1)" id="raw-js-link">');
    t.includes('MD-03 raw javascript image passes through', raw, '<img src="javascript:alert(1)" alt="裸图">');
    t.includes('MD-03 raw relative anchor is not rewritten', raw, '<a href="sub/b.md" id="raw-rel-link">');
    t.includes('MD-03 raw relative image is not rewritten', raw, '<img src="img.png" alt="裸相对图">');
    t.excludes('MD-03 raw relative anchor does not gain docs prefix', raw, 'href="/sub/b.md" id="raw-rel-link"');
    t.excludes('MD-03 raw image does not gain docs prefix or zoom', raw, 'class="zoom" href="/img.png"');
  });
}
