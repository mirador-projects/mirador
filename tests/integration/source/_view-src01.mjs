// SRC-01: source page entry, page head, actions and line anchors.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, withServer } from '../../support/harness.mjs';
import {
  actionsOf,
  codeOf,
  dataIslandsOf,
  metaLabelsOf,
  navFetch,
  sourceCodeText,
  wrapTagOf,
  writePluginSettings,
} from './_view-helpers.mjs';

const SOURCE_ISLANDS = [
  'appearance', 'nav', 'search', 'islandhead', 'more', 'totop', 'scrollbar', 'filetools', 'source', 'minimap',
];

function previewHref(html) {
  return /href="([^"]*)"[^>]*data-tip="预览"/.exec(html)?.[1];
}

export async function runSrc01(t, ctx) {
  const root = ctx.fixtureRoot;
  const demo = await readFile(join(root, 'demo.rs'), 'utf8');
  const demoLines = demo.split('\n').length;
  const pageHtmlBytes = await readFile(join(root, 'page.html'));
  const notesMdBytes = await readFile(join(root, 'notes.md'));

  // ---------- main origin: static markup, line anchors, language labels ----------
  await withServer({ root, noSettings: true, env: { PATH: '' } }, async (server) => {
    const { status, headers, text: html } = await fetchText(`${server.url}/demo.rs`);
    t.eq('SRC-01 demo.rs status', status, 200);
    t.includes('SRC-01 page content-type is HTML', headers.get('content-type') || '', 'text/html; charset=utf-8');
    t.eq('SRC-01 page CSP uses a nonce', /script-src 'nonce-/.test(headers.get('content-security-policy') || ''), true);
    t.eq('SRC-01 page uses no-store + nosniff', [headers.get('cache-control'), headers.get('x-content-type-options')], ['no-store', 'nosniff']);
    t.includes('SRC-01 topbar title', html, '<div class="topbar-title"><h1>demo.rs</h1></div>');
    t.includes('SRC-01 document title', html, '<title>demo.rs · 源码 · mirador</title>');
    t.includes('SRC-01 gap breadcrumb current file', html, 'class="current">demo.rs</span>');
    t.eq('SRC-01 source body page kind', /data-page="source"/.test(/<body[^>]*>/.exec(html)?.[0] || ''), true);
    t.eq('SRC-01 source islands exclude doc-only islands', dataIslandsOf(html), SOURCE_ISLANDS);
    t.excludes('SRC-01 no TOC rail on source pages', html, 'toc-rail');
    t.excludes('SRC-01 no export actions on source pages', html, 'export-png');
    t.eq('SRC-01 gutter marks every split line', (html.match(/<a id="L/g) || []).length, demoLines);
    t.includes('SRC-01 L1 anchor exact', html, '<a id="L1" href="#L1">1</a>');
    t.includes('SRC-01 last line anchor exact', html, `<a id="L${demoLines}" href="#L${demoLines}">${demoLines}</a>`);
    t.includes('SRC-01 code language class', codeOf(html), '<code class="language-rust">');
    t.includes('SRC-01 code is escaped, not highlighted', codeOf(html), 'println!(&quot;{}&quot;, add(1, 2));');
    t.excludes('SRC-01 server emits no hljs markup', html, 'class="hljs"');
    t.eq('SRC-01 server emits no span inside code', /<span/.test(codeOf(html)), false);
    const labels = metaLabelsOf(html);
    t.eq('SRC-01 head meta order', [labels[0], labels[1], labels[2], labels[3]], ['Rust', '&lt;1 KB', 'UTF-8', `${demoLines} 行`]);
    t.eq('SRC-01 encoding meta title', html.includes('title="检测编码：UTF-8"'), true);
    t.eq('SRC-01 action order for plain rust source', actionsOf(html), ['搜索', '复制']);
    t.excludes('SRC-01 normal source has no download action', html, 'data-tip="下载"');
    t.excludes('SRC-01 normal source markup has no download link', html, '?download=1');
    t.includes('SRC-01 find panel present', html, 'id="find-panel"');
    t.includes('SRC-01 copy button carries detected charset', html, 'id="copy-file" data-tip="复制" data-charset="UTF-8"');

    const plain = await fetchText(`${server.url}/plain.txt`);
    t.eq('SRC-01 plain text label and actions', [metaLabelsOf(plain.text)[0], actionsOf(plain.text)], ['文本', ['搜索', '复制']]);
    t.eq('SRC-01 plain text has no language class', /language-/.test(codeOf(plain.text)), false);
    t.eq('SRC-01 plain text body round-trips plus render newline', sourceCodeText(plain.text), 'first line\nsecond line\nthird line\n\n');

    const escaped = await fetchText(`${server.url}/escape.txt`);
    t.includes('SRC-01 HTML escape of script tags and ampersand', codeOf(escaped.text), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;b&gt;bold&lt;/b&gt;\nline2\n\n');
    t.eq('SRC-01 raw script tags do not leak into code', codeOf(escaped.text).includes('<script'), false);

    const empty = await fetchText(`${server.url}/empty.txt`);
    t.eq('SRC-01 empty file is one empty line', [metaLabelsOf(empty.text)[1], metaLabelsOf(empty.text)[3], codeOf(empty.text)], ['0 KB', '1 行', '<code>\n</code>']);
    const nonl = await fetchText(`${server.url}/nonl.txt`);
    t.eq('SRC-01 file without trailing newline has one line', [metaLabelsOf(nonl.text)[3], codeOf(nonl.text)], ['1 行', '<code>no trailing newline\n</code>']);
    const longline = await fetchText(`${server.url}/longline.txt`);
    t.includes('SRC-01 long line flags soft wrap', wrapTagOf(longline.text), 'data-soft-wrap="1"');
    t.eq('SRC-01 long line stays complete', codeOf(longline.text).includes('x'.repeat(5000)), true);

    for (const [uri, expectedLabel, expectedLanguage] of [
      ['/notes', '文本', ''],
      ['/mdx.mdx', 'MDX', 'language-markdown'],
      ['/notes.md?raw=1', 'Markdown', 'language-markdown'],
      ['/data.json', 'JSON', 'language-json'],
      ['/page.html?raw=1', 'HTML', 'language-xml'],
      ['/page.xhtml?raw=1', 'XHTML', 'language-xml'],
      ['/sub/nested.py', 'Python', 'language-python'],
      ['/unknown.xyz', '文本', ''],
      ['/.hidden.txt', '文本', ''],
      ['/.env', '文本', ''],
    ]) {
      const page = await fetchText(`${server.url}${uri}`);
      t.eq(`SRC-01 ${uri} status`, page.status, 200);
      t.eq(`SRC-01 ${uri} label`, metaLabelsOf(page.text)[0], expectedLabel);
      t.eq(`SRC-01 ${uri} language class`, codeOf(page.text).includes(expectedLanguage || 'language-'), expectedLanguage !== '');
    }
    // Hidden `.env` has no Path extension: label stays 文本 and no highlight
    // class is emitted, although Prettier still matches it for formatting.
    const env = await fetchText(`${server.url}/.env`);
    t.eq('SRC-01 .env boundary is recorded', [
      metaLabelsOf(env.text)[0],
      codeOf(env.text).includes('language-'),
      env.text.includes('data-format-provider="prettier-dot-properties"'),
    ], ['文本', false, true]);
    t.includes('SRC-01 nested crumb links the folder', (await fetchText(`${server.url}/sub/nested.py`)).text, 'href="/sub/"');

    const json = await fetchText(`${server.url}/data.json`);
    t.eq('SRC-01 JSON action order includes format', actionsOf(json.text), ['搜索', '格式化', '复制']);
    t.eq('SRC-01 JSON has no preview action', previewHref(json.text), undefined);

    const mdRaw = await fetchText(`${server.url}/notes.md?raw=1`);
    t.eq('SRC-01 Markdown raw source actions', actionsOf(mdRaw.text), ['搜索', '格式化', '复制', '预览']);
    t.eq('SRC-01 Markdown raw preview stays on main origin', previewHref(mdRaw.text), '/notes.md');
    t.excludes('SRC-01 Markdown raw is not rendered', mdRaw.text, 'markdown-body');
    const htmlRaw = await fetchText(`${server.url}/page.html?raw=1`);
    t.eq('SRC-01 HTML raw source actions', actionsOf(htmlRaw.text), ['搜索', '格式化', '复制', '预览']);
    t.eq('SRC-01 HTML preview points at main origin', previewHref(htmlRaw.text), '/page.html');
    const xhtmlRaw = await fetchText(`${server.url}/page.xhtml?raw=1`);
    t.eq('SRC-01 XHTML preview points at main origin', previewHref(xhtmlRaw.text), '/page.xhtml');
    t.eq('SRC-01 HTML raw is escaped source', sourceCodeText(htmlRaw.text).startsWith('<!doctype html>'), true);

    // ---------- ?raw=1 / ?download=1 / ?view=1 priority and HEAD ----------
    const mdRender = await fetchText(`${server.url}/notes.md?view=1`);
    t.includes('SRC-01 Markdown ?view=1 renders normally', mdRender.text, 'markdown-body');
    const mdRawView = await fetchText(`${server.url}/notes.md?raw=1&view=1`);
    t.eq('SRC-01 ?raw=1 wins over ?view=1 for Markdown', [mdRawView.text.includes('class="source-wrap"'), mdRawView.text.includes('markdown-body')], [true, false]);
    const mdRawZero = await fetchText(`${server.url}/notes.md?raw=0`);
    t.includes('SRC-01 raw=0 is not raw', mdRawZero.text, 'markdown-body');

    const htmlDirect = await navFetch(`${server.url}/page.html`);
    const htmlDirectBytes = Buffer.from(await htmlDirect.arrayBuffer());
    t.eq('SRC-01 HTML stays raw original bytes', [htmlDirect.status, htmlDirectBytes.equals(pageHtmlBytes), htmlDirect.headers.get('content-type')], [200, true, 'text/html']);
    const htmlView = await navFetch(`${server.url}/page.html?view=1`);
    const htmlViewBytes = Buffer.from(await htmlView.arrayBuffer());
    t.eq('SRC-01 HTML ?view=1 has no independent semantics', htmlViewBytes.equals(pageHtmlBytes), true);
    const htmlRawView = await fetchText(`${server.url}/page.html?raw=1&view=1`);
    t.includes('SRC-01 HTML ?raw=1 wins over ?view=1', htmlRawView.text, 'class="source-wrap"');

    for (const [uri, expected] of [
      ['/notes.md?download=1', notesMdBytes],
      ['/notes.md?raw=1&download=1', notesMdBytes],
      ['/page.html?download=1', pageHtmlBytes],
      ['/page.html?raw=1&download=1', pageHtmlBytes],
    ]) {
      const response = await navFetch(`${server.url}${uri}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      t.eq(`SRC-01 ${uri} download bytes`, [response.status, bytes.equals(expected)], [200, true]);
      t.includes(`SRC-01 ${uri} attachment`, response.headers.get('content-disposition') || '', 'attachment');
      t.eq(`SRC-01 ${uri} download has no CSP`, response.headers.get('content-security-policy'), null);
    }
    const mdDownload = await navFetch(`${server.url}/notes.md?download=1`);
    t.eq('SRC-01 Markdown download keeps charset', mdDownload.headers.get('content-type'), 'text/markdown; charset=utf-8');
    const htmlDownload = await navFetch(`${server.url}/page.html?download=1`);
    t.eq('SRC-01 HTML download keeps HTML MIME without forced charset', htmlDownload.headers.get('content-type'), 'text/html');

    const plainNav = await fetchText(`${server.url}/plain.txt`);
    const plainHead = await navFetch(`${server.url}/plain.txt`, { method: 'HEAD' });
    t.eq('SRC-01 HEAD status and empty body', [plainHead.status, (await plainHead.text()).length], [200, 0]);
    t.eq('SRC-01 HEAD content-length matches page body', Number(plainHead.headers.get('content-length')), Buffer.byteLength(plainNav.text));
    t.eq('SRC-01 HEAD keeps page headers', [
      plainHead.headers.get('content-type'),
      /script-src 'nonce-/.test(plainHead.headers.get('content-security-policy') || ''),
      plainHead.headers.get('cache-control'),
    ], ['text/html; charset=utf-8', true, 'no-store']);
    const dlHead = await navFetch(`${server.url}/page.html?download=1`, { method: 'HEAD' });
    t.eq('SRC-01 HEAD download disposition and length', [
      dlHead.status,
      (await dlHead.text()).length,
      Number(dlHead.headers.get('content-length')),
      dlHead.headers.get('content-disposition') || '',
    ].slice(0, 3).concat([(dlHead.headers.get('content-disposition') || '').includes('attachment')]), [200, 0, pageHtmlBytes.length, true]);
  });

  // ---------- plugin fallbacks on the real binary ----------
  const noHighlightConfig = join(ctx.fixtureTempDir, 'cfg-no-highlight');
  await writePluginSettings(noHighlightConfig, 'nohl', [['ext-highlight', false]]);
  await withServer(
    { root, noSettings: true, env: { PATH: '' }, configDir: noHighlightConfig, unitName: 'nohl' },
    async (server) => {
      const page = await fetchText(`${server.url}/demo.rs`);
      t.eq('SRC-01 highlight plugin off keeps the source page', [page.status, page.text.includes('class="source-wrap"'), page.text.includes('id="L1"')], [200, true, true]);
      t.eq('SRC-01 highlight plugin off removes highlight assets and language class', [
        page.text.includes('/_assets/highlight.js'),
        page.text.includes('/_assets/highlight.css'),
        page.text.includes('language-rust'),
      ], [false, false, false]);
    },
  );
  const noSourceConfig = join(ctx.fixtureTempDir, 'cfg-no-source');
  await writePluginSettings(noSourceConfig, 'nosrc', [['ext-source', false]]);
  await withServer(
    { root, noSettings: true, env: { PATH: '' }, configDir: noSourceConfig, unitName: 'nosrc' },
    async (server) => {
      const plain = await fetchText(`${server.url}/plain.txt`);
      t.eq('SRC-01 source plugin off falls back to inert text', [plain.status, plain.headers.get('content-type'), plain.text.includes('source-wrap')], [200, 'text/plain; charset=utf-8', false]);
      const mdRaw = await fetchText(`${server.url}/notes.md?raw=1`);
      t.eq('SRC-01 source plugin off serves raw markdown', [mdRaw.headers.get('content-type'), mdRaw.text.includes('source-wrap')], ['text/markdown; charset=utf-8', false]);
      const htmlRaw = await fetchText(`${server.url}/page.html?raw=1`);
      t.eq('SRC-01 source plugin off serves inert HTML text', [htmlRaw.headers.get('content-type'), htmlRaw.text.includes('source-wrap'), htmlRaw.text.includes('<h1>')], ['text/plain', false, true]);
    },
  );

  // ---------- no-JS: server source markup stays fully readable ----------
  await withServer({ root, noSettings: true, env: { PATH: '' } }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 900);
      await page.send('Emulation.setScriptExecutionDisabled', { value: true });
      await page.send('Page.enable');
      await page.goto(`${server.url}/demo.rs`);
      const state = await page.evaluate(`(() => {
        const wrap = document.querySelector('.source-wrap');
        return {
          noJs: document.documentElement.classList.contains('no-js'),
          text: wrap?.textContent || '',
          anchors: document.querySelectorAll('.gutter a').length,
          l3: document.getElementById('L3') !== null,
          hljs: document.querySelectorAll('code.hljs span').length,
          minimap: document.querySelector('.minimap') !== null,
          softLines: document.querySelectorAll('.source-text-line').length,
          findMarks: document.querySelectorAll('mark.find-hit').length,
          codeText: document.querySelector('.source-wrap .code code')?.textContent || '',
          topbar: document.querySelector('.topbar-title h1')?.textContent || '',
        };
      })()`);
      t.eq('SRC-01 no-JS keeps html.no-js and topbar title', [state.noJs, state.topbar], [true, 'demo.rs']);
      t.eq('SRC-01 no-JS renders complete source text', state.text.includes('pub fn add') && state.text.includes('println!'), true);
      t.eq('SRC-01 no-JS line anchors exist in DOM', [state.anchors, state.l3], [demoLines, true]);
      t.eq('SRC-01 no-JS never runs highlight or islands', [state.hljs, state.minimap, state.softLines, state.findMarks], [0, false, 0, 0]);
      t.eq('SRC-01 no-JS code text has the render newline', state.codeText.endsWith('\n'), true);
      const findBefore = await page.evaluate(`document.getElementById('find-panel')?.hidden`);
      await page.evaluate(`document.getElementById('find-open')?.click()`);
      const findAfter = await page.evaluate(`({ hidden: document.getElementById('find-panel')?.hidden, marks: document.querySelectorAll('mark.find-hit').length })`);
      t.eq('SRC-01 no-JS find controls stay inert', [findBefore, findAfter.hidden, findAfter.marks], [true, true, 0]);
    });
  });
}
