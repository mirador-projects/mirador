// ENC-02 integration scenario: raw/download/subresource charset selection and
// binary sniffing. Pure HTTP (browser: false).
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import { brotli, gunzip, header, rawRequest } from './_detect-helpers.mjs';

const NAV = {
  Accept: 'text/html,application/xhtml+xml',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Dest': 'document',
};
const WILD = { Accept: '*/*' };
const sub = (dest) => ({ Accept: '*/*', 'Sec-Fetch-Dest': dest });

function repeatTo(source, size) {
  const out = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const take = Math.min(source.length, size - offset);
    source.copy(out, offset, 0, take);
    offset += take;
  }
  return out;
}

function isAttachment(response) {
  return (header(response.headers, 'content-disposition') || '').startsWith('attachment;');
}

function assertType(t, label, response, expected, { attachment = false } = {}) {
  t.eq(`ENC-02 ${label} status`, response.status, 200);
  t.eq(`ENC-02 ${label} content-type`, header(response.headers, 'content-type'), expected);
  t.eq(`ENC-02 ${label} attachment`, isAttachment(response), attachment);
}

export async function runEnc02(t, ctx) {
  const root = ctx.fixtureRoot;
  const fixture = (name) => readFile(join(root, name));

  // ---- dynamic large/boundary inputs (never stored in the repo) ----
  const gbkCss = await fixture('gbk.css');
  const gbkJs = await fixture('gbk.js');
  const gbkJson = await fixture('gbk.json');
  const gbkMd = await fixture('gbk.md');
  const gbkHtml = await fixture('gbk.html');
  const gbkMf = await fixture('gbk.mf');
  const bigCss = repeatTo(gbkCss, 5000);
  const bigJs = repeatTo(gbkJs, 5000);
  const bigJson = repeatTo(gbkJson, 5000);
  const bigMd = repeatTo(gbkMd, 5000);
  const bigTxt = repeatTo(gbkMd, 5000);
  const bigHtml = repeatTo(gbkHtml, 5000);
  const bigPng = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(6000, 0x5a),
  ]);
  await writeFile(join(root, 'big.css'), bigCss);
  await writeFile(join(root, 'big.js'), bigJs);
  await writeFile(join(root, 'big.json'), bigJson);
  await writeFile(join(root, 'big.md'), bigMd);
  await writeFile(join(root, 'big.txt'), bigTxt);
  await writeFile(join(root, 'big.html'), bigHtml);
  await writeFile(join(root, 'big.png'), bigPng);
  // 64 KiB ASCII prefix + GBK tail: streaming charset sees only the prefix.
  const lateGbk = Buffer.concat([Buffer.alloc(64 * 1024, 0x61), Buffer.from('d6d0cec40a', 'hex')]);
  await writeFile(join(root, 'late-gbk.txt'), lateGbk);
  // UTF-8 character straddling byte 64 KiB.
  const boundaryUtf8 = Buffer.concat([
    Buffer.alloc(64 * 1024 - 1, 0x61),
    Buffer.from('e4b8ad', 'hex'),
    Buffer.from([0x0a]),
  ]);
  await writeFile(join(root, 'boundary-utf8.css'), boundaryUtf8);
  // GBK from the start, larger than one detection window.
  const largeGbk = repeatTo(gbkMf, 70_000);
  await writeFile(join(root, 'large-gbk.css'), largeGbk);
  // UTF-16LE BOM file larger than one detection window.
  const largeUtf16 = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from('中文文本\n'.repeat(7000), 'utf16le'),
  ]);
  await writeFile(join(root, 'large-utf16.txt'), largeUtf16);
  for (const [name, size] of [
    ['big.css', 5000],
    ['big.js', 5000],
    ['big.json', 5000],
    ['big.md', 5000],
    ['big.txt', 5000],
    ['big.html', 5000],
    ['big.png', 6008],
    ['late-gbk.txt', 65541],
    ['boundary-utf8.css', 65539],
    ['large-gbk.css', 70_000],
    ['large-utf16.txt', 70_002],
  ]) {
    t.eq(`ENC-02 generated ${name} has expected size`, (await fixture(name)).length, size);
  }

  // ================= main origin (--max-preview 1024) =================
  await withServer(
    { root, extraArgs: ['--max-preview', '1024'], noSettings: true },
    async (server) => {
      const port = server.port;
      const get = (path, headers = NAV) => rawRequest(port, path, { headers });

      // ---------------- GBK downloads: classify MIME + detected charset ----------------
      for (const [label, path, expected, raw] of [
        ['gbk.md download', '/gbk.md?download=1', 'text/markdown; charset=gbk', await fixture('gbk.md')],
        ['gbk.txt download', '/gbk.txt?download=1', 'text/plain; charset=gbk', await fixture('gbk.txt')],
        ['gbk.css download', '/gbk.css?download=1', 'text/plain; charset=gbk', gbkCss],
        ['gbk.js download', '/gbk.js?download=1', 'text/plain; charset=gbk', gbkJs],
        ['gbk.json download', '/gbk.json?download=1', 'application/json; charset=gbk', gbkJson],
        ['gbk.xml download', '/gbk.xml?download=1', 'application/xml; charset=gbk', await fixture('gbk.xml')],
        ['gbk.mf download', '/gbk.mf?download=1', 'text/plain; charset=gbk', gbkMf],
        ['utf16le download', '/utf16le.txt?download=1', 'text/plain; charset=utf-16le', await fixture('utf16le.txt')],
        ['utf16be download', '/utf16be.txt?download=1', 'text/plain; charset=utf-16be', await fixture('utf16be.txt')],
      ]) {
        const response = await get(path, WILD);
        assertType(t, label, response, expected, { attachment: true });
        t.eq(`ENC-02 ${label} keeps raw bytes`, response.body.equals(raw), true);
      }

      // ---------------- GBK subresources: real MIME + detected charset ----------------
      for (const [label, path, headers, expected, raw] of [
        ['css style', '/gbk.css', sub('style'), 'text/css; charset=gbk', gbkCss],
        ['css wildcard', '/gbk.css', WILD, 'text/css; charset=gbk', gbkCss],
        ['js script', '/gbk.js', sub('script'), 'text/javascript; charset=gbk', gbkJs],
        ['js wildcard', '/gbk.js', WILD, 'text/javascript; charset=gbk', gbkJs],
        ['json fetch', '/gbk.json', sub('fetch'), 'application/json; charset=gbk', gbkJson],
        ['json wildcard', '/gbk.json', WILD, 'application/json; charset=gbk', gbkJson],
        ['xml fetch', '/gbk.xml', sub('fetch'), 'application/xml; charset=gbk', await fixture('gbk.xml')],
        ['xml wildcard', '/gbk.xml', WILD, 'application/xml; charset=gbk', await fixture('gbk.xml')],
        ['md fetch', '/gbk.md', sub('fetch'), 'text/markdown; charset=gbk', await fixture('gbk.md')],
        ['txt style', '/gbk.txt', sub('style'), 'text/plain; charset=gbk', await fixture('gbk.txt')],
        ['mf fetch', '/gbk.mf', sub('fetch'), 'text/plain; charset=gbk', gbkMf],
        ['utf16 fetch', '/utf16le.txt', sub('fetch'), 'text/plain; charset=utf-16le', await fixture('utf16le.txt')],
      ]) {
        const response = await rawRequest(port, path, { headers });
        assertType(t, `subresource ${label}`, response, expected);
        t.eq(`ENC-02 subresource ${label} raw bytes`, response.body.equals(raw), true);
      }

      // Accept/Sec-Fetch splits: .md/.txt stay navigations under */*, while an
      // explicit CSS Accept makes .txt a subresource and Dest=document keeps a
      // CSS file on the source page.
      const wildMd = await get('/gbk.md', WILD);
      t.eq('ENC-02 wildcard md is navigation', header(wildMd.headers, 'content-type'), 'text/html; charset=utf-8');
      t.includes('ENC-02 wildcard md renders markdown', wildMd.text, 'class="markdown-body"');
      const wildTxt = await get('/gbk.txt', WILD);
      t.eq('ENC-02 wildcard txt is navigation', header(wildTxt.headers, 'content-type'), 'text/html; charset=utf-8');
      t.includes('ENC-02 wildcard txt shows source page', wildTxt.text, 'class="source-wrap"');
      const htmlCss = await get('/gbk.css', { Accept: 'text/html' });
      t.eq('ENC-02 css Accept html is navigation', header(htmlCss.headers, 'content-type'), 'text/html; charset=utf-8');
      t.includes('ENC-02 css Accept html shows source page', htmlCss.text, 'class="source-wrap"');
      const destDocument = await get('/gbk.css', { Accept: 'text/css', 'Sec-Fetch-Dest': 'document' });
      t.eq('ENC-02 Dest document beats Accept css', header(destDocument.headers, 'content-type'), 'text/html; charset=utf-8');
      t.includes('ENC-02 Dest document shows source page', destDocument.text, 'class="source-wrap"');
      const acceptCssTxt = await get('/gbk.txt', { Accept: 'text/css' });
      assertType(t, 'txt Accept css subresource', acceptCssTxt, 'text/plain; charset=gbk');
      t.eq('ENC-02 txt Accept css raw bytes', acceptCssTxt.body.equals(await fixture('gbk.txt')), true);

      // ?download=1 wins over the subresource branch.
      const cssDownloadSub = await get('/gbk.css?download=1', sub('style'));
      assertType(t, 'css download over subresource', cssDownloadSub, 'text/plain; charset=gbk', { attachment: true });
      t.eq('ENC-02 css download over subresource bytes', cssDownloadSub.body.equals(gbkCss), true);

      // HTML never enters the raw subresource branch.
      for (const dest of ['script', 'iframe']) {
        const response = await get('/gbk.html', sub(dest));
        assertType(t, `html Dest ${dest}`, response, 'text/html');
        t.eq(`ENC-02 html Dest ${dest} raw bytes`, response.body.equals(gbkHtml), true);
      }

      // ---------------- HTML/XHTML top-level and download: no charset ----------------
      const rawHtml = await get('/gbk.html');
      assertType(t, 'html top-level', rawHtml, 'text/html');
      t.eq('ENC-02 html top-level keeps raw bytes and meta charset', rawHtml.body.equals(gbkHtml), true);
      t.includes('ENC-02 html top-level meta untouched', rawHtml.text, '<meta charset="gbk">');
      const rawXhtml = await get('/gbk.xhtml');
      assertType(t, 'xhtml top-level', rawXhtml, 'application/xhtml+xml');
      t.eq('ENC-02 xhtml top-level raw bytes', rawXhtml.body.equals(await fixture('gbk.xhtml')), true);
      const rawXht = await get('/gbk.xht');
      assertType(t, 'xht top-level', rawXht, 'application/xhtml+xml');
      t.eq('ENC-02 xht top-level raw bytes', rawXht.body.equals(await fixture('gbk.xht')), true);

      for (const [label, path, expected, raw] of [
        ['html download', '/gbk.html?download=1', 'text/html', gbkHtml],
        ['xhtml download', '/gbk.xhtml?download=1', 'application/xhtml+xml', await fixture('gbk.xhtml')],
        ['xht download', '/gbk.xht?download=1', 'application/xhtml+xml', await fixture('gbk.xht')],
      ]) {
        const response = await get(path, WILD);
        assertType(t, label, response, expected, { attachment: true });
        t.eq(`ENC-02 ${label} keeps raw bytes`, response.body.equals(raw), true);
        t.eq(`ENC-02 ${label} has no CSP`, header(response.headers, 'content-security-policy'), undefined);
      }

      // HTML/XHTML source pages decode and label the detected encoding.
      for (const [label, path, included] of [
        ['gbk.html source', '/gbk.html?raw=1', '中文标题'],
        ['gbk.xhtml source', '/gbk.xhtml?raw=1', '中文内容'],
      ]) {
        const response = await get(path);
        assertType(t, label, response, 'text/html; charset=utf-8');
        t.includes(`ENC-02 ${label} labels GBK`, response.text, '检测编码：GBK');
        t.includes(`ENC-02 ${label} decodes content`, response.text, included);
        t.includes(`ENC-02 ${label} uses source shell`, response.text, 'class="source-wrap"');
        t.excludes(`ENC-02 ${label} is not raw top-level`, response.text, '<h1>中文标题</h1>');
      }

      // Top-level HTML remains compressible while keeping no charset and the
      // exact original bytes after decompression.
      const gzipHtml = await get('/gbk.html', {
        Accept: 'text/html',
        'Sec-Fetch-Mode': 'navigate',
        'Accept-Encoding': 'gzip',
      });
      t.eq('ENC-02 gzip html content-encoding', header(gzipHtml.headers, 'content-encoding'), 'gzip');
      t.eq('ENC-02 gzip html content-type has no charset', header(gzipHtml.headers, 'content-type'), 'text/html');
      t.eq('ENC-02 gzip html decompresses to raw bytes', gunzip(gzipHtml.body).equals(gbkHtml), true);
      const brHtml = await get('/gbk.html', {
        Accept: 'text/html',
        'Sec-Fetch-Mode': 'navigate',
        'Accept-Encoding': 'br',
      });
      t.eq('ENC-02 br html content-encoding', header(brHtml.headers, 'content-encoding'), 'br');
      t.eq('ENC-02 br html content-type has no charset', header(brHtml.headers, 'content-type'), 'text/html');
      t.eq('ENC-02 br html decompresses to raw bytes', brotli(brHtml.body).equals(gbkHtml), true);

      // ---------------- binary / SVG / UTF-32 on the main origin ----------------
      for (const [label, path, expected, raw] of [
        ['png', '/real.png', 'image/png', await fixture('real.png')],
        ['pdf', '/real.pdf', 'application/pdf', await fixture('real.pdf')],
        ['svg', '/icon.svg', 'image/svg+xml', await fixture('icon.svg')],
        ['elf', '/fake.elf', 'application/octet-stream', await fixture('fake.elf')],
        ['macho', '/fake.macho', 'application/octet-stream', await fixture('fake.macho')],
        ['blob.bin', '/blob.bin', 'application/octet-stream', await fixture('blob.bin')],
        ['unknown binary', '/unknown_bin.unknown', 'application/octet-stream', await fixture('unknown_bin.unknown')],
      ]) {
        const response = await get(path);
        assertType(t, `binary ${label}`, response, expected);
        t.eq(`ENC-02 binary ${label} raw bytes`, response.body.equals(raw), true);
        const download = await get(`${path}?download=1`, WILD);
        assertType(t, `binary ${label} download`, download, expected, { attachment: true });
        t.eq(`ENC-02 binary ${label} download bytes`, download.body.equals(raw), true);
      }

      for (const [label, path, raw] of [
        ['utf32le.txt', '/utf32le.txt', await fixture('utf32le.txt')],
        ['utf32le.css', '/utf32le.css', await fixture('utf32le.css')],
        ['utf32le.md', '/utf32le.md', await fixture('utf32le.md')],
        ['noext_utf32', '/noext_utf32', await fixture('noext_utf32')],
      ]) {
        const inline = await get(path);
        assertType(t, `utf32 ${label}`, inline, 'application/octet-stream');
        t.eq(`ENC-02 utf32 ${label} raw bytes`, inline.body.equals(raw), true);
        const download = await get(`${path}?download=1`, WILD);
        assertType(t, `utf32 ${label} download`, download, 'application/octet-stream', { attachment: true });
        t.eq(`ENC-02 utf32 ${label} download bytes`, download.body.equals(raw), true);
        const subresource = await get(path, sub('style'));
        assertType(t, `utf32 ${label} subresource`, subresource, 'application/octet-stream');
        t.eq(`ENC-02 utf32 ${label} subresource bytes`, subresource.body.equals(raw), true);
      }

      // ---------------- --max-preview 1024: large subresources stay full ----------------
      for (const [label, path, headers, expected, raw] of [
        ['big.css subresource', '/big.css', sub('style'), 'text/css; charset=gbk', bigCss],
        ['big.js subresource', '/big.js', sub('script'), 'text/javascript; charset=gbk', bigJs],
        ['big.json subresource', '/big.json', sub('fetch'), 'application/json; charset=gbk', bigJson],
        ['big.md subresource', '/big.md', sub('fetch'), 'text/markdown; charset=gbk', bigMd],
        ['big.txt subresource', '/big.txt', sub('fetch'), 'text/plain; charset=gbk', bigTxt],
      ]) {
        const response = await rawRequest(port, path, { headers });
        assertType(t, label, response, expected);
        t.eq(`ENC-02 ${label} full bytes`, response.body.equals(raw), true);
      }
      const bigPngNav = await get('/big.png');
      assertType(t, 'big.png inline', bigPngNav, 'image/png');
      t.eq('ENC-02 big.png inline full bytes', bigPngNav.body.equals(bigPng), true);

      for (const [label, path, raw] of [
        ['big.css', '/big.css', bigCss],
        ['big.js', '/big.js', bigJs],
        ['big.json', '/big.json', bigJson],
        ['big.md', '/big.md', bigMd],
        ['big.txt', '/big.txt', bigTxt],
      ]) {
        const response = await get(path);
        assertType(t, `nav ${label} lite source`, response, 'text/html; charset=utf-8');
        t.includes(`ENC-02 nav ${label} uses lite source`, response.text, 'data-source-lite="1"');
        t.includes(`ENC-02 nav ${label} labels GBK`, response.text, '检测编码：GBK');
        t.includes(`ENC-02 nav ${label} shows lite notice`, response.text, '轻量源码模式');
        t.excludes(`ENC-02 nav ${label} is not markdown`, response.text, 'class="markdown-body"');
        t.eq(`ENC-02 nav ${label} has no attachment`, isAttachment(response), false);
        t.eq(`ENC-02 nav ${label} keeps source`, response.body.length > 1024, true);
        t.eq(`ENC-02 nav ${label} exceeds preview limit`, raw.length > 1024, true);
      }

      const bigHtmlNav = await get('/big.html');
      assertType(t, 'big.html top-level', bigHtmlNav, 'text/html');
      t.eq('ENC-02 big.html top-level full bytes', bigHtmlNav.body.equals(bigHtml), true);
      const bigHtmlSource = await get('/big.html?raw=1');
      t.includes('ENC-02 big.html source is lite', bigHtmlSource.text, 'data-source-lite="1"');
      t.includes('ENC-02 big.html source labels GBK', bigHtmlSource.text, '检测编码：GBK');

      for (const [label, path, expected, raw] of [
        ['big.css download', '/big.css?download=1', 'text/plain; charset=gbk', bigCss],
        ['big.md download', '/big.md?download=1', 'text/markdown; charset=gbk', bigMd],
        ['big.png download', '/big.png?download=1', 'image/png', bigPng],
      ]) {
        const response = await get(path, WILD);
        assertType(t, label, response, expected, { attachment: true });
        t.eq(`ENC-02 ${label} full bytes`, response.body.equals(raw), true);
      }

      // ---------------- streaming charset window on the main origin ----------------
      const lateDownload = await get('/late-gbk.txt?download=1', WILD);
      assertType(t, 'late-gbk download', lateDownload, 'text/plain; charset=utf-8', { attachment: true });
      t.eq('ENC-02 late-gbk download full bytes', lateDownload.body.equals(lateGbk), true);
      const lateSource = await get('/late-gbk.txt');
      t.includes('ENC-02 late-gbk source labels full-file GBK', lateSource.text, '检测编码：GBK');
      t.includes('ENC-02 late-gbk source shows Chinese', lateSource.text, '中文');

      const boundarySub = await get('/boundary-utf8.css', sub('style'));
      assertType(t, 'boundary-utf8 subresource', boundarySub, 'text/css; charset=utf-8');
      t.eq('ENC-02 boundary-utf8 subresource full bytes', boundarySub.body.equals(boundaryUtf8), true);
      const boundaryDownload = await get('/boundary-utf8.css?download=1', WILD);
      assertType(t, 'boundary-utf8 download', boundaryDownload, 'text/plain; charset=utf-8', { attachment: true });
      t.eq('ENC-02 boundary-utf8 download full bytes', boundaryDownload.body.equals(boundaryUtf8), true);
      const boundarySource = await get('/boundary-utf8.css');
      t.includes('ENC-02 boundary-utf8 source labels UTF-8', boundarySource.text, '检测编码：UTF-8');

      const largeSub = await get('/large-gbk.css', sub('style'));
      assertType(t, 'large-gbk subresource', largeSub, 'text/css; charset=gbk');
      t.eq('ENC-02 large-gbk subresource full bytes', largeSub.body.equals(largeGbk), true);
      const largeDownload = await get('/large-gbk.css?download=1', WILD);
      assertType(t, 'large-gbk download', largeDownload, 'text/plain; charset=gbk', { attachment: true });
      const largeSource = await get('/large-gbk.css');
      t.includes('ENC-02 large-gbk source labels GBK', largeSource.text, '检测编码：GBK');

      const largeUtf16Download = await get('/large-utf16.txt?download=1', WILD);
      assertType(t, 'large-utf16 download', largeUtf16Download, 'text/plain; charset=utf-16le', { attachment: true });
      t.eq('ENC-02 large-utf16 download full bytes', largeUtf16Download.body.equals(largeUtf16), true);
      const largeUtf16Source = await get('/large-utf16.txt');
      t.includes('ENC-02 large-utf16 source labels BOM', largeUtf16Source.text, '检测编码：UTF-16LE BOM');

      // ---------------- extensionless / unknown-extension sniffing ----------------
      const empty = await get('/noext_empty');
      assertType(t, 'noext_empty source', empty, 'text/html; charset=utf-8');
      t.includes('ENC-02 noext_empty labels UTF-8', empty.text, '检测编码：UTF-8');
      t.includes('ENC-02 noext_empty uses source shell', empty.text, 'class="source-wrap"');
      const emptyDownload = await get('/noext_empty?download=1', WILD);
      assertType(t, 'noext_empty download', emptyDownload, 'text/plain; charset=utf-8', { attachment: true });
      t.eq('ENC-02 noext_empty download is empty', emptyDownload.body.length, 0);

      const noextText = await get('/noext_text');
      t.includes('ENC-02 noext_text labels UTF-8', noextText.text, '检测编码：UTF-8');
      t.includes('ENC-02 noext_text decodes content', noextText.text, '这是无扩展名的文本文件');
      const noextTextDownload = await get('/noext_text?download=1', WILD);
      assertType(t, 'noext_text download', noextTextDownload, 'text/plain; charset=utf-8', { attachment: true });
      t.eq('ENC-02 noext_text download bytes', noextTextDownload.body.equals(await fixture('noext_text')), true);

      const noextGbk = await get('/noext_gbk');
      t.includes('ENC-02 noext_gbk labels GBK', noextGbk.text, '检测编码：GBK');
      t.includes('ENC-02 noext_gbk decodes content', noextGbk.text, '这是 GBK 编码的无扩展名文本');
      const noextGbkDownload = await get('/noext_gbk?download=1', WILD);
      assertType(t, 'noext_gbk download', noextGbkDownload, 'text/plain; charset=gbk', { attachment: true });
      t.eq('ENC-02 noext_gbk download bytes', noextGbkDownload.body.equals(await fixture('noext_gbk')), true);
      const noextGbkSub = await get('/noext_gbk', sub('fetch'));
      assertType(t, 'noext_gbk fetch subresource', noextGbkSub, 'text/plain; charset=gbk');
      t.eq('ENC-02 noext_gbk fetch subresource bytes', noextGbkSub.body.equals(await fixture('noext_gbk')), true);

      for (const name of [
        'noext_nul_at_0',
        'noext_nul_at_511',
        'noext_random',
        'noext_elf',
        'noext_macho',
        'noext_png',
      ]) {
        const raw = await fixture(name);
        const response = await get(`/${name}`);
        assertType(t, `${name} binary`, response, 'application/octet-stream');
        t.eq(`ENC-02 ${name} binary raw bytes`, response.body.equals(raw), true);
        const download = await get(`/${name}?download=1`, WILD);
        assertType(t, `${name} download`, download, 'application/octet-stream', { attachment: true });
        t.eq(`ENC-02 ${name} download bytes`, download.body.equals(raw), true);
      }

      for (const [name, expectedType] of [
        ['noext_nul_at_512', 'text/plain; charset=utf-8'],
        ['noext_nul_at_5000', 'text/plain; charset=utf-8'],
      ]) {
        const raw = await fixture(name);
        const response = await get(`/${name}`);
        t.eq(`ENC-02 ${name} is text`, response.status, 200);
        t.eq(`ENC-02 ${name} page type`, header(response.headers, 'content-type'), 'text/html; charset=utf-8');
        t.includes(`ENC-02 ${name} labels UTF-8`, response.text, '检测编码：UTF-8');
        t.includes(`ENC-02 ${name} shows source shell`, response.text, 'class="source-wrap"');
        const download = await get(`/${name}?download=1`, WILD);
        assertType(t, `${name} download`, download, expectedType, { attachment: true });
        t.eq(`ENC-02 ${name} download bytes`, download.body.equals(raw), true);
      }

      // Extensionless PDF has no NUL in its first 512 bytes: NUL-only sniffing
      // treats it as text even though the .pdf extension is binary.
      const noextPdfRaw = await fixture('noext_pdf');
      const noextPdf = await get('/noext_pdf');
      assertType(t, 'noext_pdf source', noextPdf, 'text/html; charset=utf-8');
      t.includes('ENC-02 noext_pdf labels UTF-8', noextPdf.text, '检测编码：UTF-8');
      t.includes('ENC-02 noext_pdf uses source shell', noextPdf.text, 'class="source-wrap"');
      const noextPdfDownload = await get('/noext_pdf?download=1', WILD);
      assertType(t, 'noext_pdf download', noextPdfDownload, 'text/plain; charset=utf-8', { attachment: true });
      t.eq('ENC-02 noext_pdf download bytes', noextPdfDownload.body.equals(noextPdfRaw), true);

      const noextUtf16 = await get('/noext_utf16');
      t.includes('ENC-02 noext_utf16 labels BOM', noextUtf16.text, '检测编码：UTF-16LE BOM');
      t.includes('ENC-02 noext_utf16 decodes', noextUtf16.text, 'UTF-16 无扩展名');
      const noextUtf16Download = await get('/noext_utf16?download=1', WILD);
      assertType(t, 'noext_utf16 download', noextUtf16Download, 'text/plain; charset=utf-16le', { attachment: true });

      // `.manifests` is unknown (sniffed only, no BOM allowance); `.mf` is a
      // known text extension (decodes a UTF-16 BOM); UTF-32 BOM is binary.
      for (const [name, expectedLabel] of [
        ['sample.manifests', 'UTF-8'],
        ['manifest.mf', 'GBK'],
        ['mf_utf16.mf', 'UTF-16LE BOM'],
      ]) {
        const response = await get(`/${name}`);
        t.eq(`ENC-02 ${name} is source page`, response.status, 200);
        t.includes(`ENC-02 ${name} labels ${expectedLabel}`, response.text, `检测编码：${expectedLabel}`);
        t.includes(`ENC-02 ${name} uses source shell`, response.text, 'class="source-wrap"');
      }
      for (const [name, raw, expectedType] of [
        ['manifests_bin.manifests', await fixture('manifests_bin.manifests'), 'application/octet-stream'],
        ['manifests_utf16.manifests', await fixture('manifests_utf16.manifests'), 'application/octet-stream'],
        ['mf_utf32.mf', await fixture('mf_utf32.mf'), 'application/octet-stream'],
        ['unknown_bin.unknown', await fixture('unknown_bin.unknown'), 'application/octet-stream'],
      ]) {
        const response = await get(`/${name}`);
        assertType(t, `${name} binary`, response, expectedType);
        t.eq(`ENC-02 ${name} binary raw bytes`, response.body.equals(raw), true);
      }
      for (const [name, raw] of [
        ['sample.manifests', await fixture('sample.manifests')],
        ['unknown_text.unknown', await fixture('unknown_text.unknown')],
      ]) {
        const download = await get(`/${name}?download=1`, WILD);
        assertType(t, `${name} download`, download, 'text/plain; charset=utf-8', { attachment: true });
        t.eq(`ENC-02 ${name} download bytes`, download.body.equals(raw), true);
      }
      const mfUtf16Download = await get('/mf_utf16.mf?download=1', WILD);
      assertType(t, 'mf_utf16 download', mfUtf16Download, 'text/plain; charset=utf-16le', { attachment: true });
      t.eq('ENC-02 mf_utf16 download bytes', mfUtf16Download.body.equals(await fixture('mf_utf16.mf')), true);
      const manifestGbkDownload = await get('/manifest.mf?download=1', WILD);
      assertType(t, 'manifest.mf download', manifestGbkDownload, 'text/plain; charset=gbk', { attachment: true });
      t.eq('ENC-02 manifest.mf download bytes', manifestGbkDownload.body.equals(await fixture('manifest.mf')), true);
    },
  );
}
