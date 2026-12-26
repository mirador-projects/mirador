// ENC-01 integration scenario: detection order/decoding/labels plus preview,
// source, copy, search, cache and offline consumption.
import { readFile, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, withServer } from '../../support/harness.mjs';
import { parseZip } from './_detect-helpers.mjs';

async function fetchBytes(url, headers = {}) {
  const response = await fetch(url, { headers: { Accept: 'text/html', ...headers } });
  return {
    status: response.status,
    headers: response.headers,
    bytes: Buffer.from(await response.arrayBuffer()),
  };
}

async function encodingMeta(page, selector) {
  return page.evaluate(`(() => {
    const element = document.querySelector('${selector}');
    return {
      text: (element?.textContent || '').trim(),
      title: element?.getAttribute('title') || '',
      tag: element?.tagName || '',
      copyCharset: document.getElementById('copy-file')?.dataset.charset || '',
      lineMeta: Array.from(document.querySelectorAll('.island-meta-item'))
        .map((node) => (node.textContent || '').trim())
        .find((text) => /^[0-9]+ 行$/.test(text)) || '',
      override: Boolean(document.querySelector(
        '[data-encoding-override], [data-charset-select], select[name="charset"], [data-encoding-select]',
      )),
    };
  })()`);
}

async function copyFileWithClipboard(page) {
  await page.evaluate(`(() => {
    window.__copiedSource = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => { window.__copiedSource = text; } },
    });
    document.getElementById('copy-file')?.click();
  })()`);
  const hasText = await page.waitFor(
    `typeof window.__copiedSource === 'string' && window.__copiedSource.length > 0`,
    5000,
  );
  const copiedState = await page.waitFor(
    `document.getElementById('copy-file')?.dataset.copyState === 'copied'`,
    3000,
  );
  return {
    hasText,
    copiedState,
    text: await page.evaluate(`window.__copiedSource || ''`),
  };
}

export async function runEnc01(t, ctx) {
  const root = ctx.fixtureRoot;
  await withServer({ root, noSettings: true }, async (server) => {
    // ---------------- browser: labels, copy, source, HTML top-level ----------------
    await ctx.withPage(async (page) => {
      // GBK Markdown preview: decoded body, 检测编码 chip, copy charset, lines.
      await page.goto(`${server.url}/gbk.md`);
      const gbkDoc = await encodingMeta(page, '.doc-encoding');
      t.eq('ENC-01 gbk.md chip says GBK', gbkDoc.text, 'GBK');
      t.eq('ENC-01 gbk.md chip title is 检测编码', gbkDoc.title, '检测编码：GBK');
      t.eq('ENC-01 gbk.md copy carries detected charset', gbkDoc.copyCharset, 'GBK');
      t.eq('ENC-01 gbk.md line count is split(\\n).count()', gbkDoc.lineMeta, '4 行');
      t.eq('ENC-01 gbk.md chip has no manual override control', gbkDoc.override, false);
      t.eq('ENC-01 gbk.md chip is a meta span, not a control', gbkDoc.tag, 'SPAN');
      const gbkDocBody = await page.evaluate(
        `document.querySelector('.markdown-body')?.innerText || ''`,
      );
      t.includes('ENC-01 gbk.md renders decoded heading', gbkDocBody, '中文标题');
      t.includes('ENC-01 gbk.md renders decoded marker', gbkDocBody, '唯一正文标记');
      const gbkCopy = await copyFileWithClipboard(page);
      t.eq('ENC-01 gbk.md copy writes clipboard', gbkCopy.hasText, true);
      t.eq('ENC-01 gbk.md copy shows copied state', gbkCopy.copiedState, true);
      t.includes('ENC-01 gbk.md copy text is decoded GBK', gbkCopy.text, '中文标题');
      t.includes('ENC-01 gbk.md copy keeps second line', gbkCopy.text, '唯一正文标记');

      // GBK text source page.
      await page.goto(`${server.url}/gbk.txt`);
      const gbkSource = await encodingMeta(page, '.source-encoding');
      t.eq('ENC-01 gbk.txt source chip says GBK', gbkSource.text, 'GBK');
      t.eq('ENC-01 gbk.txt source chip title is 检测编码', gbkSource.title, '检测编码：GBK');
      t.eq('ENC-01 gbk.txt copy carries detected charset', gbkSource.copyCharset, 'GBK');
      t.eq('ENC-01 gbk.txt source line count', gbkSource.lineMeta, '2 行');
      t.eq(
        'ENC-01 gbk.txt shows source page',
        await page.evaluate(`Boolean(document.querySelector('.source-wrap'))`),
        true,
      );
      t.includes(
        'ENC-01 gbk.txt decodes GBK body',
        await page.evaluate(`document.querySelector('.source-wrap')?.textContent || ''`),
        '编码测试 GBK 文本',
      );

      // UTF-16LE BOM preview + copy.
      await page.goto(`${server.url}/utf16le.md`);
      const utf16Doc = await encodingMeta(page, '.doc-encoding');
      t.eq('ENC-01 utf16le.md chip includes BOM', utf16Doc.text, 'UTF-16LE BOM');
      t.eq('ENC-01 utf16le.md chip title includes BOM', utf16Doc.title, '检测编码：UTF-16LE BOM');
      t.eq('ENC-01 utf16le.md copy charset drops BOM suffix', utf16Doc.copyCharset, 'UTF-16LE');
      t.eq('ENC-01 utf16le.md line count', utf16Doc.lineMeta, '4 行');
      t.includes(
        'ENC-01 utf16le.md renders decoded body',
        await page.evaluate(`document.querySelector('.markdown-body')?.innerText || ''`),
        '中文内容',
      );
      const utf16Copy = await copyFileWithClipboard(page);
      t.eq('ENC-01 utf16le.md copy writes clipboard', utf16Copy.hasText, true);
      t.includes('ENC-01 utf16le.md copy text is decoded', utf16Copy.text, 'UTF-16 标题');
      t.includes('ENC-01 utf16le.md copy keeps second line', utf16Copy.text, '中文内容');

      // BOM + invalid bytes show replacement label.
      await page.goto(`${server.url}/bom_invalid.md`);
      const badDoc = await encodingMeta(page, '.doc-encoding');
      t.eq('ENC-01 bom_invalid.md chip reports replacements', badDoc.text, 'UTF-8 BOM（有替换）');
      t.eq(
        'ENC-01 bom_invalid.md chip title reports replacements',
        badDoc.title,
        '检测编码：UTF-8 BOM（有替换）',
      );
      t.eq('ENC-01 bom_invalid.md copy charset drops BOM', badDoc.copyCharset, 'UTF-8');
      t.eq(
        'ENC-01 bom_invalid.md body contains U+FFFD',
        await page.evaluate(
          `document.querySelector('.markdown-body')?.textContent.includes('\\uFFFD') || false`,
        ),
        true,
      );

      // Shift_JIS Markdown preview.
      await page.goto(`${server.url}/sjis.md`);
      const sjisDoc = await encodingMeta(page, '.doc-encoding');
      t.eq('ENC-01 sjis.md chip says Shift_JIS', sjisDoc.text, 'Shift_JIS');
      t.eq('ENC-01 sjis.md chip title says Shift_JIS', sjisDoc.title, '检测编码：Shift_JIS');
      t.includes(
        'ENC-01 sjis.md renders Japanese',
        await page.evaluate(`document.querySelector('.markdown-body')?.innerText || ''`),
        '日本語のテキストです。',
      );

      // HTML top-level is raw bytes: browser uses meta charset, no shell.
      await page.goto(`${server.url}/gbk.html`);
      const rawHtml = await page.evaluate(`(() => ({
        charset: document.characterSet,
        contentType: document.contentType,
        heading: document.querySelector('h1')?.textContent || '',
        meta: document.querySelector('meta[charset]')?.getAttribute('charset') || '',
        shell: Boolean(document.querySelector('.doc-card, .source-wrap, .markdown-body, .app')),
      }))()`);
      t.eq('ENC-01 gbk.html raw page keeps meta charset', rawHtml.meta, 'gbk');
      t.eq('ENC-01 gbk.html raw page lets browser decode GBK', rawHtml.charset, 'GBK');
      t.eq('ENC-01 gbk.html raw page content type', rawHtml.contentType, 'text/html');
      t.eq('ENC-01 gbk.html raw page heading', rawHtml.heading, '中文标题');
      t.eq('ENC-01 gbk.html raw page has no mirador shell', rawHtml.shell, false);
      const rawHtmlBytes = await fetchBytes(`${server.url}/gbk.html`);
      t.eq('ENC-01 gbk.html response type has no charset', rawHtmlBytes.headers.get('content-type'), 'text/html');
      t.eq(
        'ENC-01 gbk.html response bytes match disk',
        rawHtmlBytes.bytes.equals(await readFile(join(root, 'gbk.html'))),
        true,
      );

      // HTML source page decodes and labels; the original meta text is shown.
      await page.goto(`${server.url}/gbk.html?raw=1`);
      const htmlSource = await encodingMeta(page, '.source-encoding');
      t.eq('ENC-01 gbk.html source chip says GBK', htmlSource.text, 'GBK');
      t.eq('ENC-01 gbk.html source charset is UTF-8 page', await page.evaluate(`document.characterSet`), 'UTF-8');
      t.includes(
        'ENC-01 gbk.html source decodes Chinese',
        await page.evaluate(`document.querySelector('.source-wrap')?.textContent || ''`),
        '中文标题',
      );
      t.includes(
        'ENC-01 gbk.html source shows original meta text',
        await page.evaluate(`document.querySelector('.source-wrap .code')?.textContent || ''`),
        '<meta charset="gbk">',
      );

      // XHTML top-level uses the XML media type and remains raw.
      await page.goto(`${server.url}/gbk.xhtml`);
      const xhtml = await page.evaluate(`(() => ({
        charset: document.characterSet,
        contentType: document.contentType,
        body: document.body?.textContent || '',
        shell: Boolean(document.querySelector('.doc-card, .source-wrap, .markdown-body, .app')),
      }))()`);
      t.eq('ENC-01 gbk.xhtml raw page content type', xhtml.contentType, 'application/xhtml+xml');
      t.eq('ENC-01 gbk.xhtml raw page lets browser decode GBK', xhtml.charset, 'GBK');
      t.includes('ENC-01 gbk.xhtml raw page text', xhtml.body, '中文内容');
      t.eq('ENC-01 gbk.xhtml raw page has no mirador shell', xhtml.shell, false);

      // .mdx and .mf stay source pages but decode/label GBK.
      await page.goto(`${server.url}/gbk.mdx`);
      const mdx = await encodingMeta(page, '.source-encoding');
      t.eq('ENC-01 gbk.mdx source chip says GBK', mdx.text, 'GBK');
      t.eq(
        'ENC-01 gbk.mdx is not rendered as Markdown',
        await page.evaluate(`Boolean(document.querySelector('.markdown-body'))`),
        false,
      );
      t.includes(
        'ENC-01 gbk.mdx decodes source text',
        await page.evaluate(`document.querySelector('.source-wrap')?.textContent || ''`),
        '中文段落',
      );

      await page.goto(`${server.url}/gbk.mf`);
      const mf = await encodingMeta(page, '.source-encoding');
      t.eq('ENC-01 gbk.mf source chip says GBK', mf.text, 'GBK');
      t.eq('ENC-01 gbk.mf source line count', mf.lineMeta, '4 行');
      t.includes(
        'ENC-01 gbk.mf decodes manifest text',
        await page.evaluate(`document.querySelector('.source-wrap')?.textContent || ''`),
        '中文清单文件',
      );
    });

    // ---------------- HTTP: UTF-32 binary fallback ----------------
    const utf32 = await fetchBytes(`${server.url}/utf32le.md`, { Accept: 'text/html' });
    t.eq('ENC-01 utf32le.md falls back to binary status', utf32.status, 200);
    t.eq('ENC-01 utf32le.md content type is octet-stream', utf32.headers.get('content-type'), 'application/octet-stream');
    t.eq('ENC-01 utf32le.md inline response has no attachment', utf32.headers.get('content-disposition'), null);
    t.eq(
      'ENC-01 utf32le.md preserves raw bytes',
      utf32.bytes.equals(await readFile(join(root, 'utf32le.md'))),
      true,
    );
    const utf32Download = await fetchBytes(`${server.url}/utf32le.md?download=1`, { Accept: '*/*' });
    t.eq('ENC-01 utf32le.md download is an attachment', utf32Download.headers.get('content-disposition')?.startsWith('attachment;'), true);
    t.eq('ENC-01 utf32le.md download keeps octet-stream', utf32Download.headers.get('content-type'), 'application/octet-stream');

    // Explicit downloads keep the detected charset for Markdown, while
    // HTML/XHTML downloads stay raw bytes with no forced charset.
    const htmlDownload = await fetchBytes(`${server.url}/gbk.html?download=1`, { Accept: '*/*' });
    t.eq('ENC-01 gbk.html download type has no charset', htmlDownload.headers.get('content-type'), 'text/html');
    t.eq('ENC-01 gbk.html download is attachment', htmlDownload.headers.get('content-disposition')?.startsWith('attachment;'), true);
    t.eq(
      'ENC-01 gbk.html download keeps raw bytes',
      htmlDownload.bytes.equals(await readFile(join(root, 'gbk.html'))),
      true,
    );
    const mdDownload = await fetchBytes(`${server.url}/gbk.md?download=1`, { Accept: '*/*' });
    t.eq('ENC-01 gbk.md download charset', mdDownload.headers.get('content-type'), 'text/markdown; charset=gbk');
    t.eq(
      'ENC-01 gbk.md download keeps raw GBK bytes',
      mdDownload.bytes.equals(await readFile(join(root, 'gbk.md'))),
      true,
    );

    // ---------------- search: content decode, raw links, fallbacks ----------------
    const search = async (query) =>
      fetchText(`${server.url}/search?__mirador=search&q=${encodeURIComponent(query)}`);
    const gbkSearch = await search('中文');
    t.eq('ENC-01 search 中文 status', gbkSearch.status, 200);
    for (const link of [
      '/gbk.md#L1',
      '/utf16le.md#L3',
      '/gbk.css#L1',
      '/gbk.json#L1',
      '/gbk.mdx#L1',
      '/gbk.mf#L2',
      '/gbk.html?raw=1#L2',
      '/gbk.xhtml?raw=1#L2',
    ]) {
      t.includes(`ENC-01 search 中文 links ${link}`, gbkSearch.text, `href="${link}"`);
    }
    t.excludes('ENC-01 search 中文 does not link markdown html without raw', gbkSearch.text, 'href="/gbk.html#L');
    t.includes('ENC-01 search 中文 snippet decodes GBK', gbkSearch.text, '# 中文标题');
    t.includes('ENC-01 search 中文 snippet decodes UTF-16', gbkSearch.text, '中文内容');

    const gbkTxtSearch = await search('编码测试');
    t.includes('ENC-01 search decodes gbk.txt content', gbkTxtSearch.text, 'href="/gbk.txt#L1"');
    t.includes('ENC-01 search gbk.txt snippet', gbkTxtSearch.text, '编码测试 GBK 文本');

    const sjisSearch = await search('日本語');
    for (const link of ['/sjis.md#L1', '/sjis.txt#L1', '/sjis.css#L1']) {
      t.includes(`ENC-01 search 日本語 links ${link}`, sjisSearch.text, `href="${link}"`);
    }
    t.includes('ENC-01 search decodes Shift_JIS snippet', sjisSearch.text, '日本語のテキストです。');

    const utf32Marker = await search('UTF32唯一标记');
    t.includes('ENC-01 search skips UTF-32 content', utf32Marker.text, '没有找到相关内容');
    t.excludes('ENC-01 search has no UTF-32 content hit', utf32Marker.text, 'utf32le.md#L');

    const utf32Name = await search('utf32le');
    t.includes('ENC-01 search UTF-32 name returns fallback', utf32Name.text, 'data-return-file="utf32le.md"');
    t.includes('ENC-01 search UTF-32 fallback points at directory', utf32Name.text, 'class="result-head" href="/" data-return-dir="/"');
    t.includes('ENC-01 search UTF-32 hit is name-only', utf32Name.text, 'data-match="name"');
    t.excludes('ENC-01 search UTF-32 name has no line hit', utf32Name.text, 'href="/utf32le.md#L');

    const archiveMarker = await search('压缩包唯一正文标记');
    t.includes('ENC-01 search does not enter archives', archiveMarker.text, '没有找到相关内容');
    const archiveName = await search('bundle');
    t.includes('ENC-01 search archive file name', archiveName.text, 'href="/bundle.zip"');
    t.excludes('ENC-01 search archive name has no inner marker', archiveName.text, '压缩包唯一正文标记');

    // ---------------- cache key (rel, mtime, size) ----------------
    const cachePath = join(root, 'cache.md');
    const t0 = new Date('2020-01-01T00:00:00Z');
    const t1 = new Date('2020-01-01T00:00:10Z');
    await utimes(cachePath, t0, t0);
    const cacheFirst = await fetchText(`${server.url}/cache.md`);
    t.includes('ENC-01 cache initial label GBK', cacheFirst.text, '检测编码：GBK');
    t.includes('ENC-01 cache initial marker', cacheFirst.text, '缓存唯一标记一');
    const firstBytes = await readFile(cachePath);
    const second = `# cache\n\n缓存唯一标记二\n`;
    const secondBase = Buffer.from(second, 'utf8');
    t.eq('ENC-01 cache second content fits same size', secondBase.length <= firstBytes.length, true);
    const secondBytes = Buffer.concat([secondBase, Buffer.alloc(firstBytes.length - secondBase.length, 0x78)]);
    await writeFile(cachePath, secondBytes);
    await utimes(cachePath, t1, t1);
    const cacheSecond = await fetchText(`${server.url}/cache.md`);
    t.includes('ENC-01 cache invalidates on mtime (label)', cacheSecond.text, '检测编码：UTF-8');
    t.includes('ENC-01 cache invalidates on mtime (html)', cacheSecond.text, '缓存唯一标记二');
    t.excludes('ENC-01 cache invalidates on mtime (old html)', cacheSecond.text, '缓存唯一标记一');

    const thirdBase = Buffer.from(`# cache\n\n缓存唯一标记三\n`, 'utf8');
    const thirdTarget = secondBytes.length + 5;
    t.eq('ENC-01 cache third content can grow by five bytes', thirdBase.length <= thirdTarget, true);
    const thirdBytes = Buffer.concat([thirdBase, Buffer.alloc(thirdTarget - thirdBase.length, 0x79)]);
    await writeFile(cachePath, thirdBytes);
    // Same mtime as the cached entry; only the size differs.
    await utimes(cachePath, t1, t1);
    const cacheThird = await fetchText(`${server.url}/cache.md`);
    t.includes('ENC-01 cache invalidates on size', cacheThird.text, '缓存唯一标记三');
    t.excludes('ENC-01 cache invalidates on size (stale html)', cacheThird.text, '缓存唯一标记二');

    // ---------------- offline export decodes GBK entry/linked docs and CSS ----------------
    const prepared = await fetchText(`${server.url}/entry.md?__mirador=offline&prepare=1`);
    t.eq('ENC-01 offline prepare status', prepared.status, 200);
    let token = '';
    try {
      token = JSON.parse(prepared.text).token || '';
    } catch (error) {
      t('ENC-01 offline prepare returns JSON', false, error.message);
    }
    t.eq('ENC-01 offline prepare returns token', Boolean(token), true);
    const zipResponse = await fetch(`${server.url}/entry.md?__mirador=offline&token=${encodeURIComponent(token)}`, {
      headers: { Accept: '*/*' },
    });
    t.eq('ENC-01 offline zip status', zipResponse.status, 200);
    t.eq('ENC-01 offline zip content type', zipResponse.headers.get('content-type'), 'application/zip');
    const entries = parseZip(Buffer.from(await zipResponse.arrayBuffer()));
    for (const name of ['index.html', 'gbk.md.html', 'gbk.html', 'gbk.css']) {
      t.eq(`ENC-01 offline package contains ${name}`, entries.has(name), true);
    }
    const offlineMd = entries.get('gbk.md.html')?.toString('utf8') || '';
    const offlineHtml = entries.get('gbk.html')?.toString('utf8') || '';
    const offlineCss = entries.get('gbk.css')?.toString('utf8') || '';
    t.includes('ENC-01 offline linked GBK markdown decoded', offlineMd, '中文标题');
    t.includes('ENC-01 offline linked GBK markdown marker', offlineMd, '唯一正文标记');
    t.includes('ENC-01 offline linked GBK html decoded', offlineHtml, '中文内容');
    t.includes('ENC-01 offline GBK css decoded', offlineCss, '用于测试编码检测');
    t.eq('ENC-01 offline outputs contain no replacement chars', [offlineMd, offlineHtml, offlineCss].every((text) => !text.includes('\uFFFD')), true);
  });

  // ---------------- --max-preview: Markdown lite source, search skip ----------------
  await withServer(
    { root, extraArgs: ['--max-preview', '8'], noSettings: true },
    async (limited) => {
      const lite = await fetchText(`${limited.url}/gbk.md`);
      t.eq('ENC-01 limited gbk.md is not an attachment', lite.headers.get('content-disposition'), null);
      t.includes('ENC-01 limited gbk.md uses lightweight source', lite.text, 'data-source-lite="1"');
      t.eq('ENC-01 limited gbk.md does not render Markdown', lite.text.includes('class="markdown-body"'), false);
      t.includes('ENC-01 limited gbk.md label', lite.text, '检测编码：GBK');
      t.includes('ENC-01 limited gbk.md line count', lite.text, '4 行');
      t.includes('ENC-01 limited gbk.md keeps decoded content', lite.text, '唯一正文标记');
      t.includes('ENC-01 limited gbk.md explains lite mode', lite.text, '轻量源码模式');
      t.excludes('ENC-01 limited gbk.md skips highlighting', lite.text, '/_assets/highlight.js');
      const rawLite = await fetchText(`${limited.url}/gbk.md?raw=1`);
      t.includes('ENC-01 limited gbk.md raw=1 also lite', rawLite.text, 'data-source-lite="1"');
      t.includes('ENC-01 limited gbk.md raw=1 label', rawLite.text, '检测编码：GBK');

      const download = await fetchBytes(`${limited.url}/gbk.md?download=1`, { Accept: '*/*' });
      t.eq('ENC-01 limited gbk.md download bypasses limit type', download.headers.get('content-type'), 'text/markdown; charset=gbk');
      t.eq('ENC-01 limited gbk.md download is attachment', download.headers.get('content-disposition')?.startsWith('attachment;'), true);
      t.eq(
        'ENC-01 limited gbk.md download raw bytes',
        download.bytes.equals(await readFile(join(root, 'gbk.md'))),
        true,
      );

      const limitedHtml = await fetchText(`${limited.url}/gbk.html`);
      t.eq('ENC-01 limited gbk.html stays raw top-level', limitedHtml.headers.get('content-type'), 'text/html');
      const limitedHtmlSource = await fetchText(`${limited.url}/gbk.html?raw=1`);
      t.includes('ENC-01 limited gbk.html source is lite', limitedHtmlSource.text, 'data-source-lite="1"');
      t.includes('ENC-01 limited gbk.html source label', limitedHtmlSource.text, '检测编码：GBK');

      const limitedCss = await fetchText(`${limited.url}/gbk.css`);
      t.includes('ENC-01 limited gbk.css navigation is lite source', limitedCss.text, 'data-source-lite="1"');
      t.includes('ENC-01 limited gbk.css source label', limitedCss.text, '检测编码：GBK');
      const cssDownload = await fetchBytes(`${limited.url}/gbk.css?download=1`, { Accept: '*/*' });
      t.eq('ENC-01 limited gbk.css download uses classify MIME', cssDownload.headers.get('content-type'), 'text/plain; charset=gbk');
      t.eq('ENC-01 limited gbk.css download attachment', cssDownload.headers.get('content-disposition')?.startsWith('attachment;'), true);

      const overLimitSearch = await fetchText(
        `${limited.url}/search?__mirador=search&q=${encodeURIComponent('编码测试')}`,
      );
      t.includes('ENC-01 limited search skips over-limit content', overLimitSearch.text, '没有找到相关内容');
      const nameSearch = await fetchText(
        `${limited.url}/search?__mirador=search&q=${encodeURIComponent('gbk')}`,
      );
      t.includes('ENC-01 limited search keeps names', nameSearch.text, 'data-match="name"');
      t.includes('ENC-01 limited search name link', nameSearch.text, 'href="/gbk.md"');
      t.excludes('ENC-01 limited search name hit has no line links', nameSearch.text, 'href="/gbk.md#L');
    },
  );
}
