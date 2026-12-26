// SEC-08 integration scenario: route methods/405 shapes, error statuses and
// pages, cache/download headers, HEAD and gzip/br/identity compression.
import { chmod, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newSettingsLink, startServer } from '../../support/harness.mjs';
import {
  brotli,
  get,
  gunzip,
  hasHeader,
  head,
  header,
  httpRequest,
} from './_http-helpers.mjs';

const SVG_CSP = 'sandbox allow-top-navigation-by-user-activation';

export async function runSec08(t, ctx) {
  const root = ctx.fixtureRoot;
  await writeFile(join(root, 'a"b\r\nc;e.txt'), 'weird name\n');

  // A fake system formatter on PATH drives the real 422 JSON path.
  const fakeBin = await mkdtemp(join(tmpdir(), 'mirador-fake-bin-'));
  const gofmtPath = join(fakeBin, 'gofmt');
  await writeFile(gofmtPath, '#!/bin/sh\necho "syntax error: unexpected" >&2\nexit 1\n');
  await chmod(gofmtPath, 0o755);

  const main = await startServer({ root, noSettings: true });
  const special = await startServer({
    root,
    extraArgs: ['--folder-zip-max-bytes', '10', '--archive-max-entries', '1'],
    env: { PATH: `${fakeBin}:${process.env.PATH}` },
    noSettings: true,
  });
  let navServer = null;

  try {
    // ---------------- methods, markers and real-file precedence ----------------
    const realSearch = await get(main.port, '/search', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 GET /search serves the real file', realSearch.status, 200);
    t.includes('SEC-08 real search file content', realSearch.text, 'a real search file');
    t.includes('SEC-08 real search file is a source page', realSearch.text, 'class="source-wrap"');
    const markedSearch = await get(main.port, '/search?__mirador=search&q=doc', { headers: { Accept: 'text/html' } });
    t.includes('SEC-08 marked search renders search page', markedSearch.text, 'search-page-form');
    t.excludes('SEC-08 marked search ignores real file', markedSearch.text, 'a real search file');
    for (const method of ['POST', 'OPTIONS']) {
      const response = await httpRequest(main.port, method, '/search', {
        headers: { Accept: 'text/html' },
      });
      t.eq(`SEC-08 ${method} /search framework 405`, response.status, 405);
      t.eq(`SEC-08 ${method} /search Allow header`, header(response.headers, 'allow'), 'GET,HEAD');
      t.eq(`SEC-08 ${method} /search empty body`, response.body.length, 0);
      t.eq(`SEC-08 ${method} /search no content-type`, hasHeader(response.headers, 'content-type'), false);
      t.eq(`SEC-08 ${method} /search no cache-control`, hasHeader(response.headers, 'cache-control'), false);
      t.eq(`SEC-08 ${method} /search no nosniff`, hasHeader(response.headers, 'x-content-type-options'), false);
      t.eq(`SEC-08 ${method} /search no CSP`, hasHeader(response.headers, 'content-security-policy'), false);
    }
    const postMarkedSearch = await httpRequest(main.port, 'POST', '/search?__mirador=search&q=x', {
      headers: { Accept: 'text/html' },
    });
    t.eq('SEC-08 marked POST /search still framework 405', postMarkedSearch.status, 405);
    t.eq('SEC-08 marked POST /search body empty', postMarkedSearch.body.length, 0);
    const headSearch = await head(main.port, '/search');
    t.eq('SEC-08 HEAD /search status', headSearch.status, 200);
    t.eq('SEC-08 HEAD /search keeps length', header(headSearch.headers, 'content-length'), String(realSearch.body.length));
    t.eq('SEC-08 HEAD /search no body', headSearch.body.length, 0);
    t.includes('SEC-08 HEAD /search keeps CSP', header(headSearch.headers, 'content-security-policy') || '', "script-src 'nonce-");

    const realNav = await get(main.port, '/_nav', { headers: { Accept: 'text/html' } });
    t.includes('SEC-08 GET /_nav serves real file', realNav.text, 'a real nav file');
    const navJson = await get(main.port, '/_nav?__mirador=nav', { headers: { Accept: '*/*' } });
    t.eq('SEC-08 marked nav returns JSON', header(navJson.headers, 'content-type'), 'application/json');
    t.includes('SEC-08 marked nav body', navJson.text, '"tree"');
    t.eq('SEC-08 marked nav no nosniff', hasHeader(navJson.headers, 'x-content-type-options'), false);
    t.eq('SEC-08 marked nav no CSP', hasHeader(navJson.headers, 'content-security-policy'), false);
    for (const [method, path] of [['POST', '/_nav'], ['POST', '/_nav?__mirador=nav'], ['OPTIONS', '/_nav?__mirador=nav']]) {
      const response = await httpRequest(main.port, method, path);
      t.eq(`SEC-08 ${method} ${path} framework 405`, response.status, 405);
      t.eq(`SEC-08 ${method} ${path} Allow`, header(response.headers, 'allow'), 'GET,HEAD');
      t.eq(`SEC-08 ${method} ${path} empty body`, response.body.length, 0);
    }
    const headNav = await head(main.port, '/_nav?__mirador=nav');
    t.eq('SEC-08 HEAD nav status', headNav.status, 200);
    t.eq('SEC-08 HEAD nav content-type', header(headNav.headers, 'content-type'), 'application/json');
    t.eq('SEC-08 HEAD nav keeps length', header(headNav.headers, 'content-length'), String(navJson.body.length));
    t.eq('SEC-08 HEAD nav no body', headNav.body.length, 0);

    const realAsset = await get(main.port, '/_assets/app.css', { headers: { Accept: 'text/html' } });
    t.includes('SEC-08 unmarked asset serves real file', realAsset.text, 'real app css');
    const markedAsset = await get(main.port, '/_assets/app.css?__mirador=asset', { headers: { Accept: '*/*' } });
    t.eq('SEC-08 marked asset MIME', header(markedAsset.headers, 'content-type'), 'text/css; charset=utf-8');
    t.eq('SEC-08 marked asset immutable', header(markedAsset.headers, 'cache-control'), 'public, max-age=31536000, immutable');
    t.eq('SEC-08 marked asset nosniff', header(markedAsset.headers, 'x-content-type-options'), 'nosniff');
    t.excludes('SEC-08 marked asset ignores real file', markedAsset.text, 'real app css');
    const highlight = await get(main.port, '/_assets/highlight.js?__mirador=asset', { headers: { Accept: '*/*' } });
    t.eq('SEC-08 marked highlight asset status', highlight.status, 200);
    t.eq('SEC-08 marked highlight asset MIME', header(highlight.headers, 'content-type'), 'text/javascript; charset=utf-8');
    const unmarkedHighlight = await get(main.port, '/_assets/highlight.js', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 unmarked missing asset is 404', unmarkedHighlight.status, 404);
    t.includes('SEC-08 unmarked missing asset is error page', unmarkedHighlight.text, 'data-error-page="1"');
    for (const path of ['/_assets/app.css', '/_assets/app.css?__mirador=asset']) {
      const response = await httpRequest(main.port, 'POST', path);
      t.eq(`SEC-08 POST ${path} framework 405`, response.status, 405);
      t.eq(`SEC-08 POST ${path} Allow`, header(response.headers, 'allow'), 'GET,HEAD');
      t.eq(`SEC-08 POST ${path} empty body`, response.body.length, 0);
      t.eq(`SEC-08 POST ${path} no CSP`, hasHeader(response.headers, 'content-security-policy'), false);
    }

    const realFormat = await get(main.port, '/_format', { headers: { Accept: 'text/html' } });
    t.includes('SEC-08 unmarked /_format serves real file', realFormat.text, 'a real format file');
    const realArchive = await get(main.port, '/_archive', { headers: { Accept: 'text/html' } });
    t.includes('SEC-08 unmarked /_archive serves real file', realArchive.text, 'a real archive file');
    for (const path of ['/_format?__mirador=format', '/_archive?__mirador=archive']) {
      const response = await get(main.port, path);
      t.eq(`SEC-08 GET ${path} own 405`, response.status, 405);
      t.eq(`SEC-08 GET ${path} plain MIME`, header(response.headers, 'content-type'), 'text/plain; charset=utf-8');
      t.eq(`SEC-08 GET ${path} no-store`, header(response.headers, 'cache-control'), 'no-store');
      t.eq(`SEC-08 GET ${path} nosniff`, header(response.headers, 'x-content-type-options'), 'nosniff');
      t.eq(`SEC-08 GET ${path} no CSP`, hasHeader(response.headers, 'content-security-policy'), false);
      t.eq(`SEC-08 GET ${path} body`, response.text, '这个操作暂时不支持');
      t.eq(`SEC-08 GET ${path} length`, header(response.headers, 'content-length'), '27');
      const headResponse = await head(main.port, path);
      t.eq(`SEC-08 HEAD ${path} status`, headResponse.status, 405);
      t.eq(`SEC-08 HEAD ${path} length`, header(headResponse.headers, 'content-length'), '27');
      t.eq(`SEC-08 HEAD ${path} no body`, headResponse.body.length, 0);
    }
    for (const [method, path] of [['POST', '/_format'], ['POST', '/_archive'], ['POST', '/doc.md'], ['OPTIONS', '/doc.md'], ['PUT', '/doc.md']]) {
      const response = await httpRequest(main.port, method, path, { headers: { Accept: 'text/html' } });
      t.eq(`SEC-08 ${method} ${path} fallback 405`, response.status, 405);
      t.eq(`SEC-08 ${method} ${path} html MIME`, header(response.headers, 'content-type'), 'text/html; charset=utf-8');
      t.eq(`SEC-08 ${method} ${path} no-store`, header(response.headers, 'cache-control'), 'no-store');
      t.eq(`SEC-08 ${method} ${path} nosniff`, header(response.headers, 'x-content-type-options'), 'nosniff');
      t.includes(`SEC-08 ${method} ${path} CSP`, header(response.headers, 'content-security-policy') || '', "script-src 'nonce-");
      t.includes(`SEC-08 ${method} ${path} error page`, response.text, 'data-error-page="1"');
      t.includes(`SEC-08 ${method} ${path} title`, response.text, '<h1>请求无法处理</h1>');
      t.includes(`SEC-08 ${method} ${path} message`, response.text, '这个操作暂时不支持');
      t.includes(`SEC-08 ${method} ${path} back action`, response.text, 'data-history-back');
      t.includes(`SEC-08 ${method} ${path} home action`, response.text, '返回首页');
    }
    for (const [body, expected] of [
      ['{bad json', '请求格式不正确'],
      ['{"provider":"nope","filename":"x.txt","content":"x"}', '找不到对应的格式化器'],
      ['{"provider":"prettier-json","filename":"x.json","content":"{}"}', '该格式化器在浏览器端运行'],
    ]) {
      const response = await httpRequest(main.port, 'POST', '/_format?__mirador=format', {
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      t.eq(`SEC-08 format 400 status ${expected}`, response.status, 400);
      t.eq(`SEC-08 format 400 body ${expected}`, response.text, expected);
      t.eq(`SEC-08 format 400 plain MIME ${expected}`, header(response.headers, 'content-type'), 'text/plain; charset=utf-8');
      t.eq(`SEC-08 format 400 no-store ${expected}`, header(response.headers, 'cache-control'), 'no-store');
      t.eq(`SEC-08 format 400 nosniff ${expected}`, header(response.headers, 'x-content-type-options'), 'nosniff');
      t.eq(`SEC-08 format 400 no CSP ${expected}`, hasHeader(response.headers, 'content-security-policy'), false);
    }
    const badForm = await httpRequest(main.port, 'POST', '/_archive?__mirador=archive', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'bad=1',
    });
    t.eq('SEC-08 bad unlock form HTML 400', badForm.status, 400);
    t.includes('SEC-08 bad unlock form error page', badForm.text, 'data-error-page="1"');
    t.includes('SEC-08 bad unlock form back action', badForm.text, '返回上一页');
    const badFormJson = await httpRequest(main.port, 'POST', '/_archive?__mirador=archive', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: 'bad=1',
    });
    t.eq('SEC-08 bad unlock form JSON 400', badFormJson.status, 400);
    t.eq('SEC-08 bad unlock form JSON MIME', header(badFormJson.headers, 'content-type'), 'application/json; charset=utf-8');
    t.eq('SEC-08 bad unlock form JSON no-store', header(badFormJson.headers, 'cache-control'), 'no-store');
    t.eq('SEC-08 bad unlock form JSON nosniff', header(badFormJson.headers, 'x-content-type-options'), 'nosniff');
    t.eq('SEC-08 bad unlock form JSON status field', JSON.parse(badFormJson.text).status, 'error');

    // ---------------- status codes and error pages ----------------
    for (const [path, message] of [
      ['/%FF', '地址格式不正确'],
      ['/a%00b.txt', '地址格式不正确'],
      ['/sub%5Cc.md', '地址格式不正确'],
      ['/plain.zip/..%2Fdoc.md', '压缩包路径不正确'],
    ]) {
      const response = await get(main.port, path, { headers: { Accept: 'text/html' } });
      t.eq(`SEC-08 400 ${path} status`, response.status, 400);
      t.includes(`SEC-08 400 ${path} title`, response.text, '<h1>请求无法处理</h1>');
      t.includes(`SEC-08 400 ${path} message`, response.text, message);
      t.includes(`SEC-08 400 ${path} back action`, response.text, 'data-history-back');
      t.includes(`SEC-08 400 ${path} home action`, response.text, '返回首页');
      t.eq(`SEC-08 400 ${path} html MIME`, header(response.headers, 'content-type'), 'text/html; charset=utf-8');
      t.eq(`SEC-08 400 ${path} no-store`, header(response.headers, 'cache-control'), 'no-store');
      t.eq(`SEC-08 400 ${path} nosniff`, header(response.headers, 'x-content-type-options'), 'nosniff');
    }

    const wrongJson = await httpRequest(main.port, 'POST', '/_archive?__mirador=archive', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: 'path=%2Flocked.zip%2F&query=&password=wrong',
    });
    t.eq('SEC-08 wrong password JSON 401', wrongJson.status, 401);
    t.eq('SEC-08 wrong password JSON MIME', header(wrongJson.headers, 'content-type'), 'application/json; charset=utf-8');
    t.eq('SEC-08 wrong password JSON no-store', header(wrongJson.headers, 'cache-control'), 'no-store');
    t.eq('SEC-08 wrong password JSON nosniff', header(wrongJson.headers, 'x-content-type-options'), 'nosniff');
    t.eq('SEC-08 wrong password sets no cookie', hasHeader(wrongJson.headers, 'set-cookie'), false);
    const wrongPayload = JSON.parse(wrongJson.text);
    t.eq('SEC-08 wrong password JSON status', wrongPayload.status, 'error');
    t.eq('SEC-08 wrong password JSON title', wrongPayload.title, '密码不正确');
    t.eq('SEC-08 wrong password JSON layer', wrongPayload.layer, 'locked.zip');
    t.excludes('SEC-08 wrong password leaks no payload', wrongJson.text, 'secret payload');
    const wrongHtml = await httpRequest(main.port, 'POST', '/_archive?__mirador=archive', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'path=%2Flocked.zip%2F&query=&password=wrong',
    });
    t.eq('SEC-08 wrong password HTML form re-renders prompt', wrongHtml.status, 200);
    t.includes('SEC-08 wrong password HTML prompt dialog', wrongHtml.text, 'id="archive-unlock-dialog"');
    t.includes('SEC-08 wrong password HTML prompt message', wrongHtml.text, '密码不正确');
    t.excludes('SEC-08 wrong password HTML leaks no payload', wrongHtml.text, 'secret payload');

    const traversal = await get(main.port, '/..%2F..%2Fetc%2Fpasswd', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 traversal 403', traversal.status, 403);
    t.includes('SEC-08 traversal title', traversal.text, '<h1>无法访问</h1>');
    t.includes('SEC-08 traversal message', traversal.text, '无法打开这个地址');
    t.includes('SEC-08 traversal back action', traversal.text, 'data-history-back');
    // Folder zips are always available: no trust/safe gate remains.
    const folderZip = await get(main.port, '/docs/?download=zip', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 folder zip is available', folderZip.status, 200);
    t.includes('SEC-08 folder zip MIME', header(folderZip.headers, 'content-type') || '', 'application/zip');
    t.eq('SEC-08 folder zip starts with PK', folderZip.body.subarray(0, 2).toString('latin1'), 'PK');

    for (const [path, message] of [
      ['/missing', '这个文件不存在，或已被移动'],
      ['/doc.md/', '这个文件不存在，或已被移动'],
      ['/plain.zip/missing.txt', '压缩包中没有这个条目'],
    ]) {
      const response = await get(main.port, path, { headers: { Accept: 'text/html' } });
      t.eq(`SEC-08 404 ${path} status`, response.status, 404);
      t.includes(`SEC-08 404 ${path} title`, response.text, '<h1>页面不存在</h1>');
      t.includes(`SEC-08 404 ${path} message`, response.text, message);
      t.includes(`SEC-08 404 ${path} back action`, response.text, 'data-history-back');
      t.includes(`SEC-08 404 ${path} home action`, response.text, '返回首页');
    }
    const navMissing = await get(main.port, '/_nav?__mirador=nav&dir=..%2Fetc', { headers: { Accept: '*/*' } });
    t.eq('SEC-08 nav missing dir 404', navMissing.status, 404);
    t.eq('SEC-08 nav missing dir plain body', navMissing.text, '目录不存在');
    t.eq('SEC-08 nav missing dir plain MIME', header(navMissing.headers, 'content-type'), 'text/plain; charset=utf-8');
    t.eq('SEC-08 nav missing dir no-store boundary', hasHeader(navMissing.headers, 'cache-control'), false);
    t.eq('SEC-08 nav missing dir nosniff boundary', hasHeader(navMissing.headers, 'x-content-type-options'), false);

    const expired = await get(main.port, '/docs/?download=zip&token=bad', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 stale zip token 410', expired.status, 410);
    t.eq('SEC-08 stale zip token body', expired.text, '下载链接已失效，请重新点击下载');
    t.eq('SEC-08 stale zip token MIME', header(expired.headers, 'content-type'), 'text/plain; charset=utf-8');
    t.eq('SEC-08 stale zip token no-store', header(expired.headers, 'cache-control'), 'no-store');
    t.eq('SEC-08 stale zip token nosniff', header(expired.headers, 'x-content-type-options'), 'nosniff');
    t.eq('SEC-08 stale zip token no CSP', hasHeader(expired.headers, 'content-security-policy'), false);
    const expiredHead = await head(main.port, '/docs/?download=zip&token=bad');
    t.eq('SEC-08 HEAD stale zip token 410', expiredHead.status, 410);
    t.eq('SEC-08 HEAD stale zip token length', header(expiredHead.headers, 'content-length'), '45');
    t.eq('SEC-08 HEAD stale zip token no body', expiredHead.body.length, 0);

    const large = `password=${'a'.repeat(70_000)}`;
    const largeHtml = await httpRequest(main.port, 'POST', '/_archive?__mirador=archive', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: large,
    });
    t.eq('SEC-08 oversized unlock body 413', largeHtml.status, 413);
    t.includes('SEC-08 oversized unlock title', largeHtml.text, '<h1>无法预览</h1>');
    t.includes('SEC-08 oversized unlock message', largeHtml.text, '请求体过大');
    const largeJson = await httpRequest(main.port, 'POST', '/_archive?__mirador=archive', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: large,
    });
    t.eq('SEC-08 oversized unlock JSON 413', largeJson.status, 413);
    t.eq('SEC-08 oversized unlock JSON MIME', header(largeJson.headers, 'content-type'), 'application/json; charset=utf-8');
    t.eq('SEC-08 oversized unlock JSON message', JSON.parse(largeJson.text).message, '请求体过大');

    const folderLimit = await get(special.port, '/docs/?download=zip', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 folder zip limit 413', folderLimit.status, 413);
    t.includes('SEC-08 folder zip limit title', folderLimit.text, '<h1>无法预览</h1>');
    t.includes('SEC-08 folder zip limit message', folderLimit.text, '文件夹过大，无法打包下载');
    const archiveLimit = await get(special.port, '/many.zip/', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 archive entries limit 413', archiveLimit.status, 413);
    t.includes('SEC-08 archive entries limit title', archiveLimit.text, '<h1>压缩包超出资源限制</h1>');

    const formatFail = await httpRequest(special.port, 'POST', '/_format?__mirador=format', {
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ provider: 'system-gofmt', filename: 'x.go', content: 'package main\nfunc {' }),
    });
    t.eq('SEC-08 system formatter failure 422', formatFail.status, 422);
    t.eq('SEC-08 format failure JSON MIME', header(formatFail.headers, 'content-type'), 'application/json; charset=utf-8');
    t.eq('SEC-08 format failure no-store', header(formatFail.headers, 'cache-control'), 'no-store');
    t.eq('SEC-08 format failure nosniff', header(formatFail.headers, 'x-content-type-options'), 'nosniff');
    t.eq('SEC-08 format failure no CSP', hasHeader(formatFail.headers, 'content-security-policy'), false);
    const failure = JSON.parse(formatFail.text);
    t.eq('SEC-08 format failure kind', failure.kind, 'parse');
    t.includes('SEC-08 format failure message', failure.message, '无法解析');
    t.includes('SEC-08 format failure hint', failure.hint, '版本');
    t.excludes('SEC-08 format failure leaks raw stderr', formatFail.text, 'syntax error: unexpected');

    // ---------------- cache / download / content-disposition matrix ----------------
    const page = await get(main.port, '/', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 page MIME', header(page.headers, 'content-type'), 'text/html; charset=utf-8');
    t.eq('SEC-08 page no-store', header(page.headers, 'cache-control'), 'no-store');
    t.eq('SEC-08 page nosniff', header(page.headers, 'x-content-type-options'), 'nosniff');
    t.includes('SEC-08 page CSP', header(page.headers, 'content-security-policy') || '', "script-src 'nonce-");
    t.eq('SEC-08 page no XFO', hasHeader(page.headers, 'x-frame-options'), false);
    t.eq('SEC-08 page no disposition', hasHeader(page.headers, 'content-disposition'), false);
    t.eq('SEC-08 page exact content-length', header(page.headers, 'content-length'), String(page.body.length));
    const pageLength = page.body.length;

    const rawSource = await get(main.port, '/doc.md?raw=1', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 raw source MIME', header(rawSource.headers, 'content-type'), 'text/html; charset=utf-8');
    t.eq('SEC-08 raw source no-store', header(rawSource.headers, 'cache-control'), 'no-store');
    t.eq('SEC-08 raw source nosniff', header(rawSource.headers, 'x-content-type-options'), 'nosniff');
    t.includes('SEC-08 raw source CSP', header(rawSource.headers, 'content-security-policy') || '', "script-src 'nonce-");
    t.eq('SEC-08 raw source exact length', header(rawSource.headers, 'content-length'), String(rawSource.body.length));

    const download = await get(main.port, '/note.txt?download=1', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 download status', download.status, 200);
    t.eq('SEC-08 download MIME', header(download.headers, 'content-type'), 'text/plain; charset=utf-8');
    t.eq('SEC-08 download no-store', header(download.headers, 'cache-control'), 'no-store');
    t.eq('SEC-08 download nosniff', header(download.headers, 'x-content-type-options'), 'nosniff');
    t.eq('SEC-08 download no CSP', hasHeader(download.headers, 'content-security-policy'), false);
    t.eq(
      'SEC-08 download Content-Disposition ASCII + RFC5987',
      header(download.headers, 'content-disposition'),
      "attachment; filename=\"note.txt\"; filename*=UTF-8''note%2Etxt",
    );
    t.eq('SEC-08 download exact length', header(download.headers, 'content-length'), '5');
    t.eq('SEC-08 download bytes', download.text, 'tiny\n');

    const unicode = await get(main.port, '/%E6%8A%A5%E5%91%8A%202024.txt?download=1', { headers: { Accept: 'text/html' } });
    const unicodeDisposition = header(unicode.headers, 'content-disposition') || '';
    t.includes('SEC-08 unicode download ASCII fallback', unicodeDisposition, 'filename="__ 2024.txt"');
    t.includes('SEC-08 unicode download RFC5987', unicodeDisposition, "filename*=UTF-8''%E6%8A%A5%E5%91%8A%202024%2Etxt");
    t.eq('SEC-08 unicode download body', unicode.text, 'unicode name\n');
    t.eq('SEC-08 unicode download length', header(unicode.headers, 'content-length'), '13');

    if (process.platform !== 'win32') {
      const weird = await get(main.port, '/a%22b%0D%0Ac%3Be.txt?download=1', { headers: { Accept: 'text/html' } });
      t.eq('SEC-08 weird filename download status', weird.status, 200);
      const disposition = header(weird.headers, 'content-disposition') || '';
      t.eq('SEC-08 weird filename header has no CR', disposition.includes('\r'), false);
      t.eq('SEC-08 weird filename header has no LF', disposition.includes('\n'), false);
      t.eq('SEC-08 weird filename header has exactly two quotes', (disposition.match(/"/g) || []).length, 2);
      t.includes('SEC-08 weird filename safe fallback', disposition, 'filename="a_b__c_e.txt"');
      t.includes('SEC-08 weird filename RFC5987 CRLF encoded', disposition, '%0D%0A');
      t.includes('SEC-08 weird filename RFC5987 quote encoded', disposition, '%22');
      t.eq('SEC-08 weird filename download bytes', weird.text, 'weird name\n');
    }

    const subCss = await get(main.port, '/big.css', { headers: { 'Sec-Fetch-Dest': 'style', Accept: '*/*' } });
    t.eq('SEC-08 subresource css MIME', header(subCss.headers, 'content-type'), 'text/css; charset=utf-8');
    t.eq('SEC-08 subresource css no-store', header(subCss.headers, 'cache-control'), 'no-store');
    t.eq('SEC-08 subresource css nosniff', header(subCss.headers, 'x-content-type-options'), 'nosniff');
    t.eq('SEC-08 subresource css no CSP', hasHeader(subCss.headers, 'content-security-policy'), false);
    t.eq('SEC-08 subresource css exact length', header(subCss.headers, 'content-length'), String(subCss.body.length));
    const subImage = await get(main.port, '/image.png', { headers: { 'Sec-Fetch-Dest': 'image', Accept: 'image/png' } });
    t.eq('SEC-08 image MIME', header(subImage.headers, 'content-type'), 'image/png');
    t.eq('SEC-08 image exact length', header(subImage.headers, 'content-length'), '68');
    t.eq('SEC-08 image no CSP', hasHeader(subImage.headers, 'content-security-policy'), false);
    const svg = await get(main.port, '/evil.svg', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 svg MIME', header(svg.headers, 'content-type'), 'image/svg+xml');
    t.eq('SEC-08 svg CSP', header(svg.headers, 'content-security-policy'), SVG_CSP);
    t.eq('SEC-08 svg exact length', header(svg.headers, 'content-length'), String(svg.body.length));
    t.eq('SEC-08 svg no-store', header(svg.headers, 'cache-control'), 'no-store');
    t.eq('SEC-08 svg nosniff', header(svg.headers, 'x-content-type-options'), 'nosniff');

    const redirect301 = await get(main.port, '/docs');
    t.eq('SEC-08 directory 301 status', redirect301.status, 301);
    t.eq('SEC-08 directory 301 location', header(redirect301.headers, 'location'), '/docs/');
    t.eq('SEC-08 directory 301 no cache-control', hasHeader(redirect301.headers, 'cache-control'), false);
    t.eq('SEC-08 directory 301 nosniff', header(redirect301.headers, 'x-content-type-options'), 'nosniff');
    t.eq('SEC-08 directory 301 zero length', header(redirect301.headers, 'content-length'), '0');
    t.eq('SEC-08 directory 301 no content-type', hasHeader(redirect301.headers, 'content-type'), false);
    t.eq('SEC-08 directory 301 empty body', redirect301.body.length, 0);

    // HTML no longer redirects to a second origin; it is the original
    // top-level document with its own headers.
    const htmlDoc = await get(main.port, '/page.html', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 html document status', htmlDoc.status, 200);
    t.eq('SEC-08 html document MIME', header(htmlDoc.headers, 'content-type'), 'text/html');
    t.eq('SEC-08 html document has no location', hasHeader(htmlDoc.headers, 'location'), false);
    t.eq('SEC-08 html document no-store', header(htmlDoc.headers, 'cache-control'), 'no-store');
    t.eq('SEC-08 html document nosniff', header(htmlDoc.headers, 'x-content-type-options'), 'nosniff');
    t.eq('SEC-08 html document no CSP', hasHeader(htmlDoc.headers, 'content-security-policy'), false);
    t.includes('SEC-08 html document body', htmlDoc.text, '<h1>SEC-08 Page</h1>');

    // 303 settings exchange: no nosniff (unlike 301), no-referrer + cookie.
    const link = newSettingsLink(main);
    const settingsUrl = new URL(link);
    const exchange = await get(Number(settingsUrl.port), settingsUrl.pathname + settingsUrl.search, {
      headers: { Host: settingsUrl.host, Accept: 'text/html' },
    });
    t.eq('SEC-08 settings exchange 303', exchange.status, 303);
    t.eq('SEC-08 settings exchange location', header(exchange.headers, 'location'), '/settings?__mirador=settings');
    t.eq('SEC-08 settings exchange no-store', header(exchange.headers, 'cache-control'), 'no-store');
    t.eq('SEC-08 settings exchange no nosniff', hasHeader(exchange.headers, 'x-content-type-options'), false);
    t.eq('SEC-08 settings exchange referrer policy', header(exchange.headers, 'referrer-policy'), 'no-referrer');
    t.eq('SEC-08 settings exchange zero length', header(exchange.headers, 'content-length'), '0');
    t.eq('SEC-08 settings exchange no CSP', hasHeader(exchange.headers, 'content-security-policy'), false);
    t.eq('SEC-08 settings exchange empty body', exchange.body.length, 0);
    t.includes('SEC-08 settings exchange sets cookie', header(exchange.headers, 'set-cookie') || '', 'HttpOnly');
    const settingsCookie = (header(exchange.headers, 'set-cookie') || '').split(';')[0];

    const settingsPage = await get(Number(settingsUrl.port), '/settings?__mirador=settings', {
      headers: { Host: settingsUrl.host, Cookie: settingsCookie, Accept: 'text/html' },
    });
    t.eq('SEC-08 settings page status', settingsPage.status, 200);
    t.eq('SEC-08 settings page XFO', header(settingsPage.headers, 'x-frame-options'), 'DENY');
    t.includes('SEC-08 settings page frame-ancestors', header(settingsPage.headers, 'content-security-policy') || '', "frame-ancestors 'none'");
    t.eq('SEC-08 settings page referrer policy', header(settingsPage.headers, 'referrer-policy'), 'same-origin');
    t.eq('SEC-08 settings page no-store', header(settingsPage.headers, 'cache-control'), 'no-store');
    t.eq('SEC-08 settings page nosniff', header(settingsPage.headers, 'x-content-type-options'), 'nosniff');
    t.eq('SEC-08 settings page exact length', header(settingsPage.headers, 'content-length'), String(settingsPage.body.length));
    t.includes('SEC-08 settings page body', settingsPage.text, 'settings-standalone-card');

    // ---------------- HEAD preserves headers/length, drops body ----------------
    const getDoc = await get(main.port, '/doc.md', { headers: { Accept: 'text/html' } });
    const headDoc = await head(main.port, '/doc.md', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 HEAD page status', headDoc.status, 200);
    t.eq('SEC-08 HEAD page keeps content-length', header(headDoc.headers, 'content-length'), String(getDoc.body.length));
    t.eq('SEC-08 HEAD page MIME', header(headDoc.headers, 'content-type'), 'text/html; charset=utf-8');
    t.includes('SEC-08 HEAD page keeps CSP', header(headDoc.headers, 'content-security-policy') || '', "script-src 'nonce-");
    t.eq('SEC-08 HEAD page no body', headDoc.body.length, 0);
    const getError = await get(main.port, '/missing', { headers: { Accept: 'text/html' } });
    const headError = await head(main.port, '/missing', { headers: { Accept: 'text/html' } });
    t.eq('SEC-08 HEAD error status', headError.status, 404);
    t.eq('SEC-08 HEAD error keeps length', header(headError.headers, 'content-length'), String(getError.body.length));
    t.eq('SEC-08 HEAD error no body', headError.body.length, 0);

    // ---------------- gzip / br / identity / Vary / special responses ----------------
    const gzipPage = await get(main.port, '/', { headers: { 'Accept-Encoding': 'gzip' } });
    t.eq('SEC-08 page gzip encoding', header(gzipPage.headers, 'content-encoding'), 'gzip');
    t.eq('SEC-08 page gzip vary', header(gzipPage.headers, 'vary'), 'accept-encoding');
    t.eq('SEC-08 page gzip drops length', hasHeader(gzipPage.headers, 'content-length'), false);
    t.includes('SEC-08 page gzip body valid', gunzip(gzipPage.body).toString('utf8'), '<!doctype html>');
    t.includes('SEC-08 page gzip keeps CSP', header(gzipPage.headers, 'content-security-policy') || '', "script-src 'nonce-");
    t.eq('SEC-08 page gzip keeps no-store', header(gzipPage.headers, 'cache-control'), 'no-store');
    t.eq('SEC-08 page gzip keeps nosniff', header(gzipPage.headers, 'x-content-type-options'), 'nosniff');
    const brPage = await get(main.port, '/', { headers: { 'Accept-Encoding': 'br' } });
    t.eq('SEC-08 page br encoding', header(brPage.headers, 'content-encoding'), 'br');
    t.eq('SEC-08 page br vary', header(brPage.headers, 'vary'), 'accept-encoding');
    t.eq('SEC-08 page br drops length', hasHeader(brPage.headers, 'content-length'), false);
    t.includes('SEC-08 page br body valid', brotli(brPage.body).toString('utf8'), '<!doctype html>');
    const bothPage = await get(main.port, '/', { headers: { 'Accept-Encoding': 'gzip, br' } });
    t.eq('SEC-08 page gzip+br prefers br', header(bothPage.headers, 'content-encoding'), 'br');
    t.includes('SEC-08 page gzip+br body valid', brotli(bothPage.body).toString('utf8'), '<!doctype html>');
    for (const accept of ['identity', 'gzip;q=0']) {
      const response = await get(main.port, '/', { headers: { 'Accept-Encoding': accept } });
      t.eq(`SEC-08 page ${accept} no encoding`, hasHeader(response.headers, 'content-encoding'), false);
      t.eq(`SEC-08 page ${accept} keeps length`, header(response.headers, 'content-length'), String(pageLength));
      t.eq(`SEC-08 page ${accept} vary`, header(response.headers, 'vary'), 'accept-encoding');
      t.eq(`SEC-08 page ${accept} body size`, response.body.length, pageLength);
    }
    const noEncoding = await get(main.port, '/');
    t.eq('SEC-08 page no accept-encoding stays identity', hasHeader(noEncoding.headers, 'content-encoding'), false);
    t.eq('SEC-08 page no accept-encoding length', header(noEncoding.headers, 'content-length'), String(pageLength));

    for (const accept of ['gzip', 'br', 'identity']) {
      const response = await get(main.port, '/note.txt?download=1', { headers: { 'Accept-Encoding': accept } });
      t.eq(`SEC-08 small ${accept} no encoding`, hasHeader(response.headers, 'content-encoding'), false);
      t.eq(`SEC-08 small ${accept} no vary`, hasHeader(response.headers, 'vary'), false);
      t.eq(`SEC-08 small ${accept} keeps length`, header(response.headers, 'content-length'), '5');
      t.eq(`SEC-08 small ${accept} body`, response.text, 'tiny\n');
    }
    for (const accept of ['gzip', 'br', 'identity']) {
      const response = await get(main.port, '/image.png', { headers: { 'Accept-Encoding': accept } });
      t.eq(`SEC-08 image ${accept} no encoding`, hasHeader(response.headers, 'content-encoding'), false);
      t.eq(`SEC-08 image ${accept} no vary`, hasHeader(response.headers, 'vary'), false);
      t.eq(`SEC-08 image ${accept} keeps length`, header(response.headers, 'content-length'), '68');
    }
    const gzipSvg = await get(main.port, '/evil.svg', { headers: { 'Accept-Encoding': 'gzip' } });
    t.eq('SEC-08 svg gzip encoding', header(gzipSvg.headers, 'content-encoding'), 'gzip');
    t.eq('SEC-08 svg gzip vary', header(gzipSvg.headers, 'vary'), 'accept-encoding');
    t.eq('SEC-08 svg gzip drops length', hasHeader(gzipSvg.headers, 'content-length'), false);
    t.includes('SEC-08 svg gzip body valid', gunzip(gzipSvg.body).toString('utf8'), '<svg');
    const gzipDownload = await get(main.port, '/big.txt?download=1', { headers: { 'Accept-Encoding': 'gzip' } });
    t.eq('SEC-08 download gzip encoding', header(gzipDownload.headers, 'content-encoding'), 'gzip');
    t.eq('SEC-08 download gzip vary', header(gzipDownload.headers, 'vary'), 'accept-encoding');
    t.includes('SEC-08 download gzip attachment', header(gzipDownload.headers, 'content-disposition') || '', 'attachment');
    t.includes('SEC-08 download gzip body valid', gunzip(gzipDownload.body).toString('utf8'), 'bigtextneedle');
    const gzipNav = await get(main.port, '/_nav?__mirador=nav', { headers: { 'Accept-Encoding': 'gzip' } });
    t.eq('SEC-08 nav JSON gzip encoding', header(gzipNav.headers, 'content-encoding'), 'gzip');
    t.includes('SEC-08 nav JSON gzip body valid', gunzip(gzipNav.body).toString('utf8'), '{"root"');
    const gzipAsset = await get(main.port, '/_assets/app.css?__mirador=asset', { headers: { 'Accept-Encoding': 'gzip' } });
    t.eq('SEC-08 asset gzip encoding', header(gzipAsset.headers, 'content-encoding'), 'gzip');
    t.eq('SEC-08 asset gzip immutable', header(gzipAsset.headers, 'cache-control'), 'public, max-age=31536000, immutable');
    t.includes('SEC-08 asset gzip body valid', gunzip(gzipAsset.body).toString('utf8'), '@font-face');
    const gzipError = await get(main.port, '/missing', { headers: { 'Accept-Encoding': 'gzip' } });
    t.eq('SEC-08 error gzip encoding', header(gzipError.headers, 'content-encoding'), 'gzip');
    t.eq('SEC-08 error gzip vary', header(gzipError.headers, 'vary'), 'accept-encoding');
    t.includes('SEC-08 error gzip body valid', gunzip(gzipError.body).toString('utf8'), '<h1>页面不存在</h1>');
    const plainSmall = await get(main.port, '/_format?__mirador=format', { headers: { 'Accept-Encoding': 'gzip' } });
    t.eq('SEC-08 small plain error no encoding', hasHeader(plainSmall.headers, 'content-encoding'), false);
    t.eq('SEC-08 small plain error no vary', hasHeader(plainSmall.headers, 'vary'), false);
    t.eq('SEC-08 small plain error length', header(plainSmall.headers, 'content-length'), '27');

    const headGzip = await head(main.port, '/', { headers: { 'Accept-Encoding': 'gzip' } });
    t.eq('SEC-08 HEAD gzip status', headGzip.status, 200);
    t.eq('SEC-08 HEAD gzip no encoding', hasHeader(headGzip.headers, 'content-encoding'), false);
    t.eq('SEC-08 HEAD gzip no vary', hasHeader(headGzip.headers, 'vary'), false);
    t.eq('SEC-08 HEAD gzip keeps identity length', header(headGzip.headers, 'content-length'), String(pageLength));
    t.eq('SEC-08 HEAD gzip no body', headGzip.body.length, 0);
    const headErrorGzip = await head(main.port, '/missing', { headers: { 'Accept-Encoding': 'gzip' } });
    t.eq('SEC-08 HEAD error gzip status', headErrorGzip.status, 404);
    t.eq('SEC-08 HEAD error gzip no encoding', hasHeader(headErrorGzip.headers, 'content-encoding'), false);
    t.eq('SEC-08 HEAD error gzip no vary', hasHeader(headErrorGzip.headers, 'vary'), false);
    t.eq('SEC-08 HEAD error gzip length', header(headErrorGzip.headers, 'content-length'), String(getError.body.length));
    t.eq('SEC-08 HEAD error gzip no body', headErrorGzip.body.length, 0);

    // Main-origin HTML compresses like any other response, images stay
    // uncompressed and settings-origin compression keeps framing headers.
    const htmlGzip = await get(main.port, '/page.html', { headers: { 'Accept-Encoding': 'gzip' } });
    t.eq('SEC-08 html page gzip encoding', header(htmlGzip.headers, 'content-encoding'), 'gzip');
    t.eq('SEC-08 html page gzip vary', header(htmlGzip.headers, 'vary'), 'accept-encoding');
    t.includes('SEC-08 html page gzip body', gunzip(htmlGzip.body).toString('utf8'), 'SEC-08 Page');
    t.eq('SEC-08 html page gzip keeps no CSP', hasHeader(htmlGzip.headers, 'content-security-policy'), false);
    const htmlBr = await get(main.port, '/page.html', { headers: { 'Accept-Encoding': 'br' } });
    t.eq('SEC-08 html page br encoding', header(htmlBr.headers, 'content-encoding'), 'br');
    t.includes('SEC-08 html page br body', brotli(htmlBr.body).toString('utf8'), 'SEC-08 Page');
    const htmlImage = await get(main.port, '/image.png', { headers: { 'Accept-Encoding': 'gzip' } });
    t.eq('SEC-08 html image no encoding', hasHeader(htmlImage.headers, 'content-encoding'), false);
    t.eq('SEC-08 html image no vary', hasHeader(htmlImage.headers, 'vary'), false);
    t.eq('SEC-08 html image length', header(htmlImage.headers, 'content-length'), '68');

    const settingsGzip = await get(Number(settingsUrl.port), '/settings?__mirador=settings', {
      headers: {
        Host: settingsUrl.host,
        Cookie: settingsCookie,
        Accept: 'text/html',
        'Accept-Encoding': 'gzip',
      },
    });
    t.eq('SEC-08 settings page gzip encoding', header(settingsGzip.headers, 'content-encoding'), 'gzip');
    t.eq('SEC-08 settings page gzip vary', header(settingsGzip.headers, 'vary'), 'accept-encoding');
    t.eq('SEC-08 settings page gzip no length', hasHeader(settingsGzip.headers, 'content-length'), false);
    t.eq('SEC-08 settings page gzip XFO', header(settingsGzip.headers, 'x-frame-options'), 'DENY');
    t.eq('SEC-08 settings page gzip no-store', header(settingsGzip.headers, 'cache-control'), 'no-store');
    t.includes('SEC-08 settings page gzip body', gunzip(settingsGzip.body).toString('utf8'), 'settings-standalone-card');
    const settingsAssetGzip = await get(Number(settingsUrl.port), '/_assets/app.js?__mirador=asset', {
      headers: { Host: settingsUrl.host, 'Accept-Encoding': 'gzip' },
    });
    t.eq('SEC-08 settings asset gzip encoding', header(settingsAssetGzip.headers, 'content-encoding'), 'gzip');
    t.eq('SEC-08 settings asset gzip immutable', header(settingsAssetGzip.headers, 'cache-control'), 'public, max-age=31536000, immutable');

    const notAcceptable = await get(main.port, '/', { headers: { 'Accept-Encoding': '*;q=0' } });
    t.eq('SEC-08 unacceptable encoding 406 boundary', notAcceptable.status, 406);
    t.eq('SEC-08 unacceptable encoding no encoding', hasHeader(notAcceptable.headers, 'content-encoding'), false);
    t.eq('SEC-08 unacceptable encoding keeps length', header(notAcceptable.headers, 'content-length'), String(pageLength));
    t.eq('SEC-08 unacceptable encoding body intact', notAcceptable.body.length, pageLength);
  } finally {
    await special.stop();
    await main.stop();
  }

  // ---------------- 500: nav payload when the root directory is unreadable ----------------
  try {
    navServer = await startServer({ root, noSettings: true });
    const moved = `${root}-moved`;
    await rename(root, moved);
    try {
      const navError = await get(navServer.port, '/_nav?__mirador=nav', { headers: { Accept: '*/*' } });
      t.eq('SEC-08 nav missing root 500', navError.status, 500);
      t.eq('SEC-08 nav missing root plain body', navError.text, '导航加载失败');
      t.eq('SEC-08 nav missing root plain MIME', header(navError.headers, 'content-type'), 'text/plain; charset=utf-8');
      t.eq('SEC-08 nav missing root no-store boundary', hasHeader(navError.headers, 'cache-control'), false);
      t.eq('SEC-08 nav missing root nosniff boundary', hasHeader(navError.headers, 'x-content-type-options'), false);
      const navDirError = await get(navServer.port, '/_nav?__mirador=nav&dir=docs', { headers: { Accept: '*/*' } });
      t.eq('SEC-08 nav missing root dir 404', navDirError.status, 404);
      t.eq('SEC-08 nav missing root dir body', navDirError.text, '目录不存在');
      const pageError = await get(navServer.port, '/doc.md', { headers: { Accept: 'text/html' } });
      t.eq('SEC-08 page missing root is 404', pageError.status, 404);
      t.includes('SEC-08 page missing root error page', pageError.text, '<h1>页面不存在</h1>');
    } finally {
      await rename(moved, root).catch(() => {});
    }
  } finally {
    if (navServer) await navServer.stop();
    await rm(fakeBin, { recursive: true, force: true }).catch(() => {});
  }
}
