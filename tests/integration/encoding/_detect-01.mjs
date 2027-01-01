// ENC-01 integration scenario: detection order/decoding/labels plus preview,
// source, copy, cache and offline consumption.
import { mkdir, readFile, symlink, utimes, writeFile } from 'node:fs/promises';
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
  // 64 KiB ASCII prefix + GBK tail: the page's full-file detection is GBK
  // while the streaming header window sees only ASCII. Copy must use the
  // page-detected charset so the tail decodes instead of garbling.
  await writeFile(join(root, 'late-gbk.txt'), Buffer.concat([Buffer.alloc(64 * 1024, 0x61), Buffer.from('d6d0cec40a', 'hex')]));
  await withServer({ root, noSettings: true }, async (server) => {
    // ---------------- browser: labels, copy, source, HTML top-level ----------------
    await ctx.withPage(async (page) => {
      // GBK Markdown preview: decoded body, 检测编码 chip, copy charset, lines.
      await page.goto(`${server.url}/gbk.md`);
      const gbkDoc = await encodingMeta(page, '.doc-encoding');
      t.eq('ENC-01 gbk.md chip says GBK', gbkDoc.text, 'GBK');
      t.eq('ENC-01 gbk.md chip title is 检测编码', gbkDoc.title, '检测编码：GBK');
      t.eq('ENC-01 gbk.md copy carries detected charset', gbkDoc.copyCharset, 'GBK');
      t.eq('ENC-01 gbk.md line count is split(\\n).count()', gbkDoc.lineMeta, '3 行');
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
      t.eq('ENC-01 gbk.txt source line count', gbkSource.lineMeta, '1 行');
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

      // Late GBK (64 KiB ASCII prefix + GBK tail): the page charset is GBK;
      // copy prefers the page-detected charset and decodes the Chinese tail.
      await page.goto(`${server.url}/late-gbk.txt`);
      const lateGbk = await encodingMeta(page, '.source-encoding');
      t.eq('ENC-01 late-gbk source chip and copy charset say GBK', [lateGbk.text, lateGbk.copyCharset], ['GBK', 'GBK']);
      const lateCopy = await copyFileWithClipboard(page);
      t.eq('ENC-01 late-gbk copy decodes the GBK tail with the detected charset',
        [lateCopy.hasText, lateCopy.text.includes('中文'), lateCopy.text.includes('\uFFFD'), lateCopy.text.length >= 64 * 1024 + 2],
        [true, true, false, true], `len=${lateCopy.text.length}`);

      // UTF-16LE BOM preview + copy.
      await page.goto(`${server.url}/utf16le.md`);
      const utf16Doc = await encodingMeta(page, '.doc-encoding');
      t.eq('ENC-01 utf16le.md chip includes BOM', utf16Doc.text, 'UTF-16LE BOM');
      t.eq('ENC-01 utf16le.md chip title includes BOM', utf16Doc.title, '检测编码：UTF-16LE BOM');
      t.eq('ENC-01 utf16le.md copy charset drops BOM suffix', utf16Doc.copyCharset, 'UTF-16LE');
      t.eq('ENC-01 utf16le.md line count', utf16Doc.lineMeta, '3 行');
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

      await page.goto(`${server.url}/gbk.xhtml?raw=1`);
      const xhtmlSource = await encodingMeta(page, '.source-encoding');
      t.eq('ENC-01 gbk.xhtml source chip says GBK', xhtmlSource.text, 'GBK');
      t.eq('ENC-01 gbk.xhtml source charset is UTF-8 page', await page.evaluate(`document.characterSet`), 'UTF-8');
      t.includes(
        'ENC-01 gbk.xhtml source decodes content',
        await page.evaluate(`document.querySelector('.source-wrap')?.textContent || ''`),
        '中文内容',
      );
      t.eq('ENC-01 gbk.xhtml source has no markdown body', await page.evaluate(`Boolean(document.querySelector('.markdown-body'))`), false);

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
      t.eq('ENC-01 gbk.mf source line count', mf.lineMeta, '3 行');
      t.includes(
        'ENC-01 gbk.mf decodes manifest text',
        await page.evaluate(`document.querySelector('.source-wrap')?.textContent || ''`),
        '中文清单文件',
      );
    });

    // Remaining encoding samples: tiny/BOM-only/empty files, no-BOM UTF-16
    // heuristics, Shift_JIS/ISO-2022-JP and GBK JS/JSON/XML source pages.
    for (const [name, label, lines] of [
      ['bom_utf8_only.txt', 'UTF-8 BOM', 1],
      ['bom_utf16_only.txt', 'UTF-16LE BOM', 1],
      ['nobom_le.txt', 'UTF-16LE', 1],
      ['nobom_be.txt', 'UTF-16BE', 1],
      ['nobom_cn.txt', 'windows-1252', 1],
      ['iso2022jp.txt', 'UTF-8', 1],
      ['sjis.txt', 'Shift_JIS', 1],
      ['sjis.css', 'Shift_JIS', 1],
      ['bom_invalid.txt', 'UTF-8 BOM（有替换）', 1],
      ['utf16le.txt', 'UTF-16LE BOM', 1],
      ['utf16be.txt', 'UTF-16BE BOM', 1],
      ['utf16le_invalid.txt', 'UTF-16LE BOM（有替换）', 1],
      ['gbk.js', 'GBK', 1],
      ['gbk.json', 'GBK', 1],
      ['gbk.xml', 'GBK', 2],
      ['empty.txt', 'UTF-8', 1],
    ]) {
      const page = await fetchText(`${server.url}/${name}`);
      t.eq(`ENC-01 ${name} responds 200`, page.status, 200);
      t.includes(`ENC-01 ${name} labels ${label}`, page.text, `title="检测编码：${label}"`);
      t.includes(`ENC-01 ${name} reports its line count`, page.text, `>${lines} 行</span>`);
    }
    for (const name of ['utf32le.txt', 'utf32be.txt', 'utf32le.css']) {
      const response = await fetchBytes(`${server.url}/${name}`, { Accept: 'text/html' });
      t.eq(`ENC-01 ${name} status`, response.status, 200);
      t.eq(`ENC-01 ${name} content type is octet-stream`, response.headers.get('content-type'), 'application/octet-stream');
      t.eq(`ENC-01 ${name} inline response has no attachment`, response.headers.get('content-disposition'), null);
      t.eq(`ENC-01 ${name} preserves raw bytes`, response.bytes.equals(await readFile(join(root, name))), true);
    }

    // Archive samples: GBK markdown/text decode, HTML keeps raw top-level
    // semantics, and explicit downloads keep the detected charset.
    const archiveMd = await fetchText(`${server.url}/bundle.zip/gbk.md`);
    t.includes('ENC-01 archive GBK markdown renders', archiveMd.text, 'class="markdown-body"');
    t.includes('ENC-01 archive GBK markdown label', archiveMd.text, '检测编码：GBK');
    t.includes('ENC-01 archive GBK markdown marker', archiveMd.text, '压缩包唯一正文标记');
    const archiveTxt = await fetchText(`${server.url}/bundle.zip/gbk.txt`);
    t.includes('ENC-01 archive GBK text label', archiveTxt.text, '检测编码：GBK');
    t.includes('ENC-01 archive GBK text content', archiveTxt.text, '压缩包中文文本内容');
    const archiveHtml = await fetchBytes(`${server.url}/bundle.zip/gbk.html`, { Accept: 'text/html' });
    t.eq('ENC-01 archive GBK html keeps raw top-level type', archiveHtml.headers.get('content-type'), 'text/html');
    t.eq('ENC-01 archive GBK html has no mirador shell', archiveHtml.bytes.includes(Buffer.from('data-page=')), false);
    const archiveHtmlSource = await fetchText(`${server.url}/bundle.zip/gbk.html?raw=1`);
    t.includes('ENC-01 archive GBK html source decodes Chinese', archiveHtmlSource.text, '压缩包 HTML');
    t.includes('ENC-01 archive GBK html source label', archiveHtmlSource.text, '检测编码：GBK');
    const archiveDownload = await fetchBytes(`${server.url}/bundle.zip/gbk.md?download=1`, { Accept: '*/*' });
    t.eq('ENC-01 archive GBK markdown download charset', archiveDownload.headers.get('content-type'), 'text/markdown; charset=gbk');
    t.eq('ENC-01 archive GBK markdown download is attachment', archiveDownload.headers.get('content-disposition')?.startsWith('attachment;'), true);

    // Canonical cache aliases: same file via a symlink must rewrite relative
    // image links with the alias's own rel.
    if (process.platform !== 'win32') {
      await mkdir(join(root, 'sub-alias'), { recursive: true });
      await writeFile(join(root, 'sub-alias', 'pic.md'), '# pic\n\n![p](pic.png)\n');
      await writeFile(join(root, 'sub-alias', 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      await symlink(join(root, 'sub-alias', 'pic.md'), join(root, 'alias.md'));
      const direct = await fetchText(`${server.url}/sub-alias/pic.md`);
      t.includes('ENC-01 symlink target uses its own rel', direct.text, 'src="/sub-alias/pic.png"');
      const alias = await fetchText(`${server.url}/alias.md`);
      t.includes('ENC-01 symlink alias rewrites from alias rel', alias.text, 'src="/pic.png"');
      t.excludes('ENC-01 symlink alias does not reuse target rel', alias.text, 'src="/sub-alias/pic.png"');
      t.includes('ENC-01 symlink alias labels UTF-8', alias.text, '检测编码：UTF-8');
    }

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

  // ---------------- --max-preview: Markdown lite source ----------------
  await withServer(
    { root, extraArgs: ['--max-preview', '8'], noSettings: true },
    async (limited) => {
      const lite = await fetchText(`${limited.url}/gbk.md`);
      t.eq('ENC-01 limited gbk.md is not an attachment', lite.headers.get('content-disposition'), null);
      t.includes('ENC-01 limited gbk.md uses lightweight source', lite.text, 'data-source-lite="1"');
      t.eq('ENC-01 limited gbk.md does not render Markdown', lite.text.includes('class="markdown-body"'), false);
      t.includes('ENC-01 limited gbk.md label', lite.text, '检测编码：GBK');
      t.includes('ENC-01 limited gbk.md line count', lite.text, '3 行');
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

    },
  );
}
