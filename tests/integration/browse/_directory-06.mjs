// BRW-06: directory/file routing, MIME sniffing, downloads, disposition and HEAD.
import { join } from 'node:path';
import { withServer, fetchText } from '../../support/harness.mjs';
import { rawRequest, seedTree } from './_helpers.mjs';

async function bytesReply(url, opts) {
  const response = await fetch(url, opts);
  return { response, bytes: Buffer.from(await response.arrayBuffer()) };
}

function dispositionFallback(value) {
  const match = /filename="([^"]*)"/.exec(value);
  return match ? match[1] : null;
}

export async function runBrw06(t, ctx) {
  const root = ctx.fixtureRoot;
  await seedTree(root, {
    'back\\slash.txt': 'backslash name\n',
    'a"b\r\nc;d.txt': 'metachar name\n',
    '😀.txt': 'emoji name\n',
    '   ': 'spaces name\n',
    '""': 'quotes name\n',
    search: 'a real search file\n',
    _nav: 'a real nav file\n',
    '_assets/app.css': 'a real app css\n',
  });

  await withServer({ root, noSettings: true }, async (server) => {
    const base = server.url;

    // ---------- Redirects, trailing slashes and traversal boundaries ----------
    const redirect = await fetch(`${base}/sub?x=1&y=a%20b`, { redirect: 'manual' });
    t.eq('BRW-06 directory without slash redirects 301 preserving query', [redirect.status, redirect.headers.get('location')], [301, '/sub/?x=1&y=a%20b']);
    const encodedRedirect = await fetch(`${base}/${encodeURIComponent('中文 目录')}?download=zip`, { redirect: 'manual' });
    t.eq('BRW-06 encoded directory redirect keeps encoded path and query', [encodedRedirect.status, encodedRedirect.headers.get('location')], [301, `/${encodeURIComponent('中文 目录')}/?download=zip`]);
    const doubled = await rawRequest(server, '//sub');
    t.eq('BRW-06 protocol-relative path never emits a protocol-relative Location', [doubled.status, doubled.header('location')], [301, '/sub/']);
    for (const uri of ['/a.md/', '/a.md%2f', '/a.md%2F', '/sub/../a.md/']) {
      const raw = await rawRequest(server, uri);
      const head = await rawRequest(server, uri, { method: 'HEAD' });
      t.eq(`BRW-06 file path ending in slash is 404 (${uri})`, [raw.status, head.status, head.body.length], [404, 404, 0]);
    }
    const inside = await rawRequest(server, '/sub/../a.md');
    const insideEncoded = await rawRequest(server, '/sub/%2e%2e/a.md');
    t.eq('BRW-06 .. segments inside the root normalize to the file', [inside.status, insideEncoded.status], [200, 200]);
    for (const uri of ['/../a.md', '/%2e%2e/a.md', '/sub/../../a.md', '/..%2F..%2Fetc%2Fpasswd']) {
      const raw = await rawRequest(server, uri);
      t.eq(`BRW-06 escaping the root is 403 (${uri})`, [raw.status, raw.text.includes('root:')], [403, false]);
    }
    t.eq('BRW-06 NUL/backslash are 400 and double-encoded traversal is a literal 404', [
      (await rawRequest(server, '/a.md%00.png')).status,
      (await rawRequest(server, '/sub%5Cindex.html')).status,
      (await rawRequest(server, '/%252e%252e/a.md')).status,
    ], [400, 400, 404]);
    const drive = await rawRequest(server, '/C:/Windows/win.ini');
    t.eq('BRW-06 Windows-style drive path is rejected/absent', [403, 404].includes(drive.status), true);

    // ---------- raw / download / view / marker precedence ----------
    const md = await fetchText(`${base}/a.md`);
    t.eq('BRW-06 markdown renders by default', [md.status, md.text.includes('class="markdown-body"'), md.headers.get('content-disposition')], [200, true, null]);
    const mdRaw = await fetchText(`${base}/a.md?raw=1`);
    t.eq('BRW-06 markdown ?raw=1 opens the source page', [mdRaw.status, mdRaw.headers.get('content-type'), mdRaw.text.includes('class="source-wrap"'), mdRaw.text.includes('class="markdown-body"')], [200, 'text/html; charset=utf-8', true, false]);
    const mdView = await fetchText(`${base}/a.md?view=1`);
    t.eq('BRW-06 ?view=1 has no independent semantics for markdown', [mdView.status, mdView.text.includes('class="markdown-body"'), mdView.headers.get('content-disposition')], [200, true, null]);
    const mdBytes = Buffer.from(await (await fetch(`${base}/a.md?download=1`)).arrayBuffer());
    const mdDownloadHeaders = (await fetch(`${base}/a.md?download=1`)).headers;
    t.eq('BRW-06 ?download=1 returns raw markdown bytes as an attachment', {
      type: mdDownloadHeaders.get('content-type'),
      disposition: dispositionFallback(mdDownloadHeaders.get('content-disposition')),
      rfc5987: mdDownloadHeaders.get('content-disposition')?.includes("filename*=UTF-8''a%2Emd"),
      bytes: mdBytes.toString('utf8'),
    }, { type: 'text/markdown; charset=utf-8', disposition: 'a.md', rfc5987: true, bytes: '# A\n\ntext\n' });
    for (const query of ['?raw=1&download=1', '?view=1&download=1']) {
      const combo = await bytesReply(`${base}/a.md${query}`);
      t.eq(`BRW-06 download wins over raw/view (${query})`, [combo.response.headers.get('content-disposition')?.includes('attachment'), combo.bytes.toString('utf8')], [true, '# A\n\ntext\n']);
    }
    for (const query of ['?__mirador=search', '?__mirador=nav']) {
      const reply = await fetchText(`${base}/a.md${query}`);
      t.eq(`BRW-06 markers on ordinary file paths are ignored (${query})`, [reply.status, reply.text.includes('class="markdown-body"')], [200, true]);
    }

    const htmlFile = Buffer.from(await (await fetch(`${base}/page.html`)).arrayBuffer());
    const htmlNav = await fetchText(`${base}/page.html`);
    t.eq('BRW-06 HTML top-level is the raw document without wrapper or charset', [htmlNav.status, htmlNav.headers.get('content-type'), htmlNav.text.includes('<h1>Page</h1>'), htmlNav.text.includes('source-wrap')], [200, 'text/html', true, false]);
    const htmlRaw = await fetchText(`${base}/page.html?raw=1`);
    t.eq('BRW-06 HTML ?raw=1 opens the source page', [htmlRaw.text.includes('class="source-wrap"'), htmlRaw.text.includes('id="L1"'), htmlRaw.headers.get('content-type')], [true, true, 'text/html; charset=utf-8']);
    const htmlView = await fetchText(`${base}/page.html?view=1`);
    t.eq('BRW-06 HTML ?view=1 stays the raw document', [htmlView.headers.get('content-type'), htmlView.text.includes('<h1>Page</h1>')], ['text/html', true]);
    const htmlDownload = await bytesReply(`${base}/page.html?download=1`);
    t.eq('BRW-06 HTML ?download=1 returns original bytes as attachment', [htmlDownload.response.headers.get('content-type'), htmlDownload.response.headers.get('content-disposition')?.includes('attachment'), htmlDownload.bytes.equals(htmlFile)], ['text/html', true, true]);

    const xhtml = await fetchText(`${base}/page.xhtml`);
    t.eq('BRW-06 XHTML keeps its XML MIME and has no CSP', [xhtml.status, xhtml.headers.get('content-type'), xhtml.headers.get('content-security-policy')], [200, 'application/xhtml+xml', null]);
    const xhtmlRaw = await fetchText(`${base}/page.xhtml?raw=1`);
    t.eq('BRW-06 XHTML ?raw=1 opens the source page', xhtmlRaw.text.includes('class="source-wrap"'), true);
    const xhtmlDownload = await bytesReply(`${base}/page.xhtml?download=1`);
    t.eq('BRW-06 XHTML ?download=1 returns original bytes as attachment', [xhtmlDownload.response.headers.get('content-type'), xhtmlDownload.response.headers.get('content-disposition')?.includes('attachment')], ['application/xhtml+xml', true]);

    const text = await fetchText(`${base}/notes.txt`);
    t.eq('BRW-06 text files render a source page for navigation', [text.headers.get('content-type'), text.text.includes('class="source-wrap"')], ['text/html; charset=utf-8', true]);
    const textRaw = await fetchText(`${base}/notes.txt?raw=1`);
    t.eq('BRW-06 ?raw=1 does not change the text source page', [textRaw.headers.get('content-type'), textRaw.text.includes('class="source-wrap"')], ['text/html; charset=utf-8', true]);
    const textDownload = await bytesReply(`${base}/notes.txt?download=1`);
    t.eq('BRW-06 text ?download=1 returns plain bytes as attachment', [textDownload.response.headers.get('content-type'), textDownload.response.headers.get('content-disposition')?.includes('attachment'), textDownload.bytes.toString('utf8')], ['text/plain; charset=utf-8', true, 'hello\nworld\n']);

    const binary = await fetch(`${base}/bin.dat`);
    const binaryBytes = Buffer.from(await binary.arrayBuffer());
    t.eq('BRW-06 unknown binary streams inline bytes without an attachment', [binary.status, binary.headers.get('content-type'), binary.headers.get('content-disposition'), binaryBytes.equals(Buffer.from('abc\0def'))], [200, 'application/octet-stream', null, true]);
    const binaryRaw = await fetch(`${base}/bin.dat?raw=1`);
    t.eq('BRW-06 ?raw=1 on binary has no source semantics', [binaryRaw.headers.get('content-type'), binaryRaw.headers.get('content-disposition'), Buffer.from(await binaryRaw.arrayBuffer()).equals(binaryBytes)], ['application/octet-stream', null, true]);
    const binaryDownload = await bytesReply(`${base}/bin.dat?download=1`);
    t.eq('BRW-06 binary ?download=1 is an attachment with the exact bytes', [binaryDownload.response.headers.get('content-disposition')?.includes('filename="bin.dat"'), binaryDownload.bytes.equals(binaryBytes)], [true, true]);

    // ---------- MIME classification: navigation vs subresource ----------
    for (const [uri, mime] of [
      ['/page.html', 'text/html'],
      ['/page.xhtml', 'application/xhtml+xml'],
      ['/image.png', 'image/png'],
      ['/sample.pdf', 'application/pdf'],
      ['/clip.mp4', 'video/mp4'],
      ['/audio.wav', 'audio/wav'],
      ['/evil.svg', 'image/svg+xml'],
      ['/bin.dat', 'application/octet-stream'],
      ['/module.wasm', 'application/wasm'],
      ['/noext-bin', 'application/octet-stream'],
    ]) {
      const reply = await fetchText(`${base}${uri}`);
      t.eq(`BRW-06 navigation MIME ${uri}`, [reply.status, reply.headers.get('content-type')], [200, mime]);
    }
    const svg = await fetch(`${base}/evil.svg`);
    t.eq('BRW-06 direct SVG navigation carries the sandbox CSP', [svg.headers.get('content-type'), svg.headers.get('content-security-policy')], ['image/svg+xml', 'sandbox allow-top-navigation-by-user-activation']);
    for (const uri of ['/notes.txt', '/README', '/sample.rs', '/noext-text', '/sub/style.css', '/sub/app.js', '/sub/data.json']) {
      const reply = await fetchText(`${base}${uri}`);
      t.eq(`BRW-06 navigation ${uri} renders the source page`, [reply.status, reply.headers.get('content-type')?.startsWith('text/html'), reply.text.includes('class="source-wrap"')], [200, true, true]);
    }

    for (const [uri, mime, expected] of [
      ['/sub/style.css', 'text/css; charset=utf-8', 'body { color: red; }\n'],
      ['/sub/app.js', 'text/javascript; charset=utf-8', 'window.__m = 1;\n'],
      ['/sub/data.json', 'application/json; charset=utf-8', '{"ok":true}\n'],
      ['/sample.rs', 'text/x-rust; charset=utf-8', 'fn main() {}\n'],
      ['/README', 'text/plain; charset=utf-8', 'plain readme\n'],
      ['/noext-text', 'text/plain; charset=utf-8', 'plain no ext\n'],
      ['/a.md', 'text/markdown; charset=utf-8', '# A\n\ntext\n'],
      ['/notes.txt', 'text/plain; charset=utf-8', 'hello\nworld\n'],
      ['/noext-bin', 'application/octet-stream', 'binary\0no ext'],
    ]) {
      const raw = await bytesReply(`${base}${uri}`, { headers: { accept: '*/*', 'sec-fetch-dest': 'empty' } });
      t.eq(`BRW-06 subresource MIME and bytes ${uri}`, [raw.response.status, raw.response.headers.get('content-type'), raw.response.headers.get('content-disposition'), raw.bytes.toString('utf8')], [200, mime, null, expected]);
    }
    // Plain Node fetch sends `sec-fetch-mode: cors`, so the server treats it as a
    // subresource; fetchText is needed for navigation-shaped requests.
    const rawMdByFetch = await fetch(`${base}/a.md?raw=1`);
    t.eq('BRW-06 plain fetch is treated as a subresource (raw markdown, not the source page)', [rawMdByFetch.headers.get('content-type'), Buffer.from(await rawMdByFetch.arrayBuffer()).toString('utf8')], ['text/markdown; charset=utf-8', '# A\n\ntext\n']);
    for (const [uri, mime] of [['/sub/style.css', 'text/css; charset=utf-8'], ['/sub/app.js', 'text/javascript; charset=utf-8'], ['/sub/data.json', 'application/json; charset=utf-8']]) {
      const plain = await fetch(`${base}${uri}`);
      const navigation = await fetchText(`${base}${uri}`);
      t.eq(`BRW-06 legacy asset ${uri} is raw for fetch(*/*) but a source page for document navigation`, [plain.headers.get('content-type'), navigation.headers.get('content-type')?.startsWith('text/html')], [mime, true]);
    }
    const rawHtmlSub = await bytesReply(`${base}/page.html`, { headers: { accept: '*/*', 'sec-fetch-dest': 'empty' } });
    t.eq('BRW-06 HTML subresource is raw bytes with its own MIME', [rawHtmlSub.response.headers.get('content-type'), rawHtmlSub.bytes.equals(htmlFile)], ['text/html', true]);

    // ---------- Media/PDF/download bytes and HEAD ----------
    for (const [path, mime] of [['/image.png', 'image/png'], ['/sample.pdf', 'application/pdf'], ['/clip.mp4', 'video/mp4'], ['/audio.wav', 'audio/wav']]) {
      const source = Buffer.from(await (await fetch(`${base}${path}`)).arrayBuffer());
      const inline = await bytesReply(`${base}${path}`);
      t.eq(`BRW-06 ${path} inline streams original bytes`, [inline.response.status, inline.response.headers.get('content-type'), inline.response.headers.get('content-disposition'), inline.bytes.equals(source), inline.response.headers.get('content-length') === null || Number(inline.response.headers.get('content-length')) > 0], [200, mime, null, true, true]);
      const download = await bytesReply(`${base}${path}?download=1`);
      t.eq(`BRW-06 ${path} download is the same bytes as an attachment`, [download.response.headers.get('content-type'), download.response.headers.get('content-disposition')?.includes('attachment'), download.response.headers.get('cache-control'), download.response.headers.get('x-content-type-options'), download.bytes.equals(source)], [mime, true, 'no-store', 'nosniff', true]);
    }
    const svgDownload = await fetch(`${base}/evil.svg?download=1`);
    t.eq('BRW-06 SVG download keeps the sandbox CSP', [svgDownload.headers.get('content-security-policy'), svgDownload.headers.get('content-disposition')?.includes('attachment')], ['sandbox allow-top-navigation-by-user-activation', true]);

    for (const [uri, mime] of [
      ['/image.png', 'image/png'],
      ['/image.png?download=1', 'image/png'],
      ['/bin.dat', 'application/octet-stream'],
      ['/bin.dat?download=1', 'application/octet-stream'],
      ['/a.md?download=1', 'text/markdown; charset=utf-8'],
      ['/a.md?raw=1', 'text/markdown; charset=utf-8'],
    ]) {
      const get = await fetch(`${base}${uri}`);
      const getLength = get.headers.get('content-length');
      await get.arrayBuffer();
      const head = await fetch(`${base}${uri}`, { method: 'HEAD' });
      t.eq(`BRW-06 HEAD mirrors GET headers without a body (${uri})`, [head.status, head.headers.get('content-type'), head.headers.get('content-length'), head.headers.get('content-disposition'), await head.text()], [get.status, mime, getLength, get.headers.get('content-disposition'), '']);
    }
    const missingHead = await fetch(`${base}/missing.bin`, { method: 'HEAD' });
    t.eq('BRW-06 HEAD on a missing file is 404 with a declared length and no body', [missingHead.status, Number(missingHead.headers.get('content-length')) > 0, await missingHead.text()], [404, true, '']);

    // ---------- Content-Disposition hardening ----------
    const names = [
      ['报告 2024.txt', '__ 2024.txt', '%E6%8A%A5%E5%91%8A%202024%2Etxt'],
      ['a"b\r\nc;d.txt', 'a_b__c_d.txt', 'a%22b%0D%0Ac%3Bd%2Etxt'],
      ['😀.txt', '_.txt', '%F0%9F%98%80%2Etxt'],
      ['   ', 'download', '%20%20%20'],
      ['""', '__', '%22%22'],
    ];
    for (const [name] of names) {
      const response = await fetch(`${base}/${encodeURIComponent(name)}?download=1`);
      const bytes = Buffer.from(await response.arrayBuffer());
      const disposition = response.headers.get('content-disposition') || '';
      t.eq(`BRW-06 Content-Disposition for ${JSON.stringify(name)}`, {
        status: response.status,
        fallback: dispositionFallback(disposition),
        rfc5987: disposition.includes(`filename*=UTF-8''${names.find((entry) => entry[0] === name)[2]}`),
        noBreaks: !disposition.includes('\r') && !disposition.includes('\n'),
        quotes: (disposition.match(/"/g) || []).length,
        attachment: disposition.startsWith('attachment; '),
        body: bytes.length > 0,
      }, {
        status: 200,
        fallback: names.find((entry) => entry[0] === name)[1],
        rfc5987: true,
        noBreaks: true,
        quotes: 2,
        attachment: true,
        body: true,
      });
    }
    const reportHead = await fetch(`${base}/${encodeURIComponent('报告 2024.txt')}?download=1`, { method: 'HEAD' });
    t.eq('BRW-06 HEAD download keeps the hardened Content-Disposition', [reportHead.status, dispositionFallback(reportHead.headers.get('content-disposition') || ''), Number(reportHead.headers.get('content-length')) > 0, await reportHead.text()], [200, '__ 2024.txt', true, '']);
    const backslash = await rawRequest(server, `/${encodeURIComponent('back\\slash.txt')}?download=1`);
    t.eq('BRW-06 a backslash in a Unix file name is rejected as an invalid URL path', [backslash.status, backslash.text.includes('地址格式不正确')], [400, true]);

    // ---------- Real files win without the matching marker ----------
    for (const [uri, needle] of [
      ['/search', 'a real search file'],
      ['/search?__mirador=nav&q=hello', 'a real search file'],
      ['/_nav', 'a real nav file'],
      ['/_nav?__mirador=search', 'a real nav file'],
    ]) {
      const reply = await fetchText(`${base}${uri}`);
      t.eq(`BRW-06 real file wins at ${uri}`, [reply.status, reply.text.includes(needle), reply.text.includes('class="source-wrap"')], [200, true, true]);
    }
    const searchPage = await fetchText(`${base}/search?__mirador=search&q=hello`);
    t.eq('BRW-06 matching marker activates the search route', [searchPage.text.includes('class="search-page-form"'), searchPage.text.includes('a real search file')], [true, false]);
    const navPage = await fetch(`${base}/_nav?__mirador=nav`);
    t.eq('BRW-06 matching marker activates the nav route', [navPage.headers.get('content-type')?.startsWith('application/json'), (await navPage.json()).tree.length > 0], [true, true]);
    const realCss = await fetchText(`${base}/_assets/app.css`);
    const embeddedCss = await fetch(`${base}/_assets/app.css?__mirador=asset`);
    t.eq('BRW-06 real _assets files win without the asset marker', [realCss.headers.get('content-type')?.startsWith('text/html'), realCss.text.includes('a real app css'), embeddedCss.headers.get('content-type')?.startsWith('text/css'), !(await embeddedCss.text()).includes('a real app css')], [true, true, true, true]);
    t.eq('BRW-06 missing unmarked asset path is 404', (await fetchText(`${base}/_assets/highlight.js`)).status, 404);

    // ---------- Directory zip prepare + methods/errors ----------
    const dirDownloadOne = await fetchText(`${base}/sub/?download=1`);
    t.eq('BRW-06 ?download=1 on a directory is ineffective', [dirDownloadOne.status, dirDownloadOne.text.includes('class="dir-head"')], [200, true]);
    const dirZipOne = await fetchText(`${base}/sub/?zip=1`);
    t.eq('BRW-06 ?zip=1 is not a folder download', [dirZipOne.status, dirZipOne.text.includes('class="dir-head"')], [200, true]);
    const prepared = await fetch(`${base}/sub/?download=zip&prepare=1`);
    const preparedJson = await prepared.json();
    t.eq('BRW-06 directory route offers ?download=zip&prepare=1', [prepared.status, preparedJson.name, typeof preparedJson.token === 'string' && preparedJson.token.length > 0], [200, 'sub.zip', true]);
    const postFile = await fetch(`${base}/a.md`, { method: 'POST' });
    const postFileText = await postFile.text();
    t.eq('BRW-06 unsupported method returns the shared 405 page', [postFile.status, postFileText.includes('这个操作暂时不支持')], [405, true]);
    const postDir = await fetch(`${base}/`, { method: 'POST' });
    t.eq('BRW-06 unsupported method on a directory is 405 too', postDir.status, 405);
    const missing = await fetchText(`${base}/nope.md`);
    t.eq('BRW-06 missing file uses the shared 404 error page', [missing.status, missing.text.includes('这个文件不存在，或已被移动'), missing.text.includes('data-error-page="1"')], [404, true, true]);
  });

  // ---------- --max-preview never forces an attachment ----------
  await withServer({ root, extraArgs: ['--max-preview', '5'], noSettings: true }, async (server) => {
    const base = server.url;
    const md = await fetchText(`${base}/a.md`);
    t.eq('BRW-06 max-preview markdown falls back to lightweight source, not a download', [md.status, md.headers.get('content-disposition'), md.text.includes('data-source-lite="1"'), md.text.includes('class="markdown-body"')], [200, null, true, false]);
    const mdDownload = await bytesReply(`${base}/a.md?download=1`);
    t.eq('BRW-06 explicit download still attaches oversized markdown', [mdDownload.response.headers.get('content-disposition')?.includes('attachment'), mdDownload.bytes.toString('utf8')], [true, '# A\n\ntext\n']);
    const txt = await fetchText(`${base}/notes.txt`);
    t.eq('BRW-06 max-preview text renders lightweight source without attachment', [txt.headers.get('content-disposition'), txt.text.includes('data-source-lite="1"')], [null, true]);
    const txtDownload = await bytesReply(`${base}/notes.txt?download=1`);
    t.eq('BRW-06 explicit download still attaches oversized text', [txtDownload.response.headers.get('content-disposition')?.includes('attachment'), txtDownload.bytes.toString('utf8')], [true, 'hello\nworld\n']);
    const html = await fetchText(`${base}/page.html`);
    t.eq('BRW-06 max-preview HTML still renders normally', [html.headers.get('content-type'), html.headers.get('content-disposition'), html.text.includes('<h1>Page</h1>')], ['text/html', null, true]);
    const htmlRaw = await fetchText(`${base}/page.html?raw=1`);
    t.eq('BRW-06 max-preview HTML source page is lightweight', [htmlRaw.headers.get('content-disposition'), htmlRaw.text.includes('data-source-lite="1"')], [null, true]);
    const image = await bytesReply(`${base}/image.png`);
    t.eq('BRW-06 max-preview media streams raw bytes inline, only explicit download attaches', [image.response.headers.get('content-type'), image.response.headers.get('content-disposition'), image.response.headers.get('content-length') === String(image.bytes.length)], ['image/png', null, true]);
    const imageDownload = await bytesReply(`${base}/image.png?download=1`);
    t.eq('BRW-06 max-preview media explicit download attaches the same bytes', [imageDownload.response.headers.get('content-disposition')?.includes('attachment'), imageDownload.bytes.equals(image.bytes)], [true, true]);
  });
}
