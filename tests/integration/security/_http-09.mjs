// SEC-09 integration scenario: TLS startup validation, HTTPS main origin,
// plaintext 308 on the TLS port, idle/interleaved sockets, loopback-HTTP
// settings with a never-Secure session cookie, and the non-TLS contrast.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createSelfSignedCert,
  freePort,
  newSettingsLink,
  openSettingsLink,
  readRuntimeRecords,
  startServer,
} from '../../support/harness.mjs';
import {
  closeSocket,
  get,
  hasHeader,
  header,
  openIdleSocket,
  portClosed,
  rawExchange,
  runCli,
  settingsLink as cliSettingsLink,
  startTlsServer,
  stopSettingsProcess,
  waitFor,
} from './_http-helpers.mjs';

function plainRequest(port, method, target, { host, extraHeaders = [] } = {}) {
  let raw = `${method} ${target} HTTP/1.1\r\n`;
  if (host !== undefined) raw += `Host: ${host}\r\n`;
  for (const [name, value] of extraHeaders) raw += `${name}: ${value}\r\n`;
  raw += 'Connection: close\r\n\r\n';
  return rawExchange(port, raw, { timeoutMs: 5000 });
}

function assert308(t, label, response, expectedLocation) {
  t.eq(`SEC-09 308 ${label} status`, response.status, 308);
  t.eq(`SEC-09 308 ${label} reason`, response.statusLine, 'HTTP/1.1 308 Permanent Redirect');
  t.eq(`SEC-09 308 ${label} location`, header(response.headers, 'location'), expectedLocation);
  t.eq(`SEC-09 308 ${label} zero length`, header(response.headers, 'content-length'), '0');
  t.eq(`SEC-09 308 ${label} connection close`, header(response.headers, 'connection'), 'close');
  t.eq(
    `SEC-09 308 ${label} has only redirect headers`,
    Object.keys(response.headers).sort(),
    ['connection', 'content-length', 'location'],
  );
  t.eq(`SEC-09 308 ${label} empty body`, response.body.length, 0);
  t.eq(`SEC-09 308 ${label} not timed out`, response.timedOut, false);
}

async function expectTlsStartFailure(t, binary, root, label, tlsFlags, expected) {
  const configDir = await mkdtemp(join(tmpdir(), 'mirador-sec09-fail-'));
  const port = await freePort();
  const flags = [
    'run',
    'tlsfail',
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--root',
    root,
    ...tlsFlags,
  ];
  const result = runCli(binary, flags, { env: { MIRADOR_CONFIG_DIR: configDir }, timeout: 12000 });
  await rm(configDir, { recursive: true, force: true }).catch(() => {});
  t.eq(`SEC-09 tls failure ${label} exits non-zero`, result.status !== 0, true);
  t.includes(`SEC-09 tls failure ${label} message`, `${result.stderr || ''}${result.stdout || ''}`, expected);
}

export async function runSec09(t, ctx) {
  const root = ctx.fixtureRoot;
  const certDir = await mkdtemp(join(tmpdir(), 'mirador-sec09-certs-'));
  const secondCertDir = join(certDir, 'second');
  await mkdir(secondCertDir, { recursive: true });
  const first = createSelfSignedCert(certDir);
  const second = createSelfSignedCert(secondCertDir);
  const garbageCert = join(certDir, 'garbage.pem');
  const malformedCert = join(certDir, 'malformed.pem');
  const garbageKey = join(certDir, 'garbage-key.pem');
  await writeFile(garbageCert, 'not a certificate\n');
  await writeFile(
    malformedCert,
    '-----BEGIN CERTIFICATE-----\nnot-base64!!!\n-----END CERTIFICATE-----\n',
  );
  await writeFile(garbageKey, 'not a private key\n');

  // ---------------- startup validation ----------------
  await expectTlsStartFailure(t, ctx.binary, root, 'cert without key', ['--tls-cert', first.cert], '必须同时指定 --tls-cert 和 --tls-key');
  await expectTlsStartFailure(t, ctx.binary, root, 'key without cert', ['--tls-key', first.key], '必须同时指定 --tls-cert 和 --tls-key');
  await expectTlsStartFailure(
    t,
    ctx.binary,
    root,
    'missing cert file',
    ['--tls-cert', join(certDir, 'missing.pem'), '--tls-key', first.key],
    '无法读取 TLS 证书',
  );
  await expectTlsStartFailure(
    t,
    ctx.binary,
    root,
    'missing key file',
    ['--tls-cert', first.cert, '--tls-key', join(certDir, 'missing.pem')],
    '无法读取 TLS 私钥',
  );
  await expectTlsStartFailure(
    t,
    ctx.binary,
    root,
    'garbage certificate',
    ['--tls-cert', garbageCert, '--tls-key', first.key],
    'TLS 证书文件不包含有效证书',
  );
  await expectTlsStartFailure(
    t,
    ctx.binary,
    root,
    'malformed certificate PEM',
    ['--tls-cert', malformedCert, '--tls-key', first.key],
    '无法解析 TLS 证书',
  );
  await expectTlsStartFailure(
    t,
    ctx.binary,
    root,
    'garbage private key',
    ['--tls-cert', first.cert, '--tls-key', garbageKey],
    '无法解析 TLS 私钥',
  );
  await expectTlsStartFailure(
    t,
    ctx.binary,
    root,
    'certificate/key mismatch',
    ['--tls-cert', first.cert, '--tls-key', second.key],
    'TLS 证书与私钥不匹配或格式无效',
  );

  // ---------------- TLS main origin ----------------
  const tlsConfig = await mkdtemp(join(tmpdir(), 'mirador-sec09-cfg-'));
  const unitName = 'tlsunit';
  const tlsServer = await startTlsServer({
    binary: ctx.binary,
    root,
    cert: first.cert,
    key: first.key,
    extraArgs: ['--verbose'],
    configDir: tlsConfig,
    unitName,
  });
  try {
    t.eq('SEC-09 TLS banner says https', tlsServer.out().includes('https://127.0.0.1:'), true);
    const tlsDoc = await get(tlsServer.port, '/doc.md', {
      headers: { Accept: 'text/html', Host: `127.0.0.1:${tlsServer.port}` },
      useTls: true,
    });
    t.eq('SEC-09 TLS markdown status', tlsDoc.status, 200);
    t.eq('SEC-09 TLS markdown MIME', header(tlsDoc.headers, 'content-type'), 'text/html; charset=utf-8');
    t.includes('SEC-09 TLS markdown CSP', header(tlsDoc.headers, 'content-security-policy') || '', "script-src 'nonce-");
    t.eq('SEC-09 TLS markdown no-store', header(tlsDoc.headers, 'cache-control'), 'no-store');
    t.eq('SEC-09 TLS markdown nosniff', header(tlsDoc.headers, 'x-content-type-options'), 'nosniff');
    t.includes('SEC-09 TLS markdown body', tlsDoc.text, 'tlsdocneedle');
    t.includes('SEC-09 TLS markdown rendered', tlsDoc.text, 'markdown-body');

    const indexBytes = await readFile(join(root, 'index.html'));
    const tlsIndex = await get(tlsServer.port, '/index.html', {
      headers: { Accept: 'text/html', Host: `127.0.0.1:${tlsServer.port}` },
      useTls: true,
    });
    t.eq('SEC-09 TLS html status', tlsIndex.status, 200);
    t.eq('SEC-09 TLS html MIME', header(tlsIndex.headers, 'content-type'), 'text/html');
    t.eq('SEC-09 TLS html no CSP', hasHeader(tlsIndex.headers, 'content-security-policy'), false);
    t.eq('SEC-09 TLS html body', tlsIndex.body.equals(indexBytes), true);

    const tlsXhtml = await get(tlsServer.port, '/page.xhtml', {
      headers: { Accept: 'text/html', Host: `127.0.0.1:${tlsServer.port}` },
      useTls: true,
    });
    t.eq('SEC-09 TLS xhtml MIME', header(tlsXhtml.headers, 'content-type'), 'application/xhtml+xml');
    t.eq('SEC-09 TLS xhtml no CSP', hasHeader(tlsXhtml.headers, 'content-security-policy'), false);
    t.includes('SEC-09 TLS xhtml content', tlsXhtml.text, 'xhtmlneedle');
    const tlsText = await get(tlsServer.port, '/note.txt', {
      headers: { Accept: 'text/html', Host: `127.0.0.1:${tlsServer.port}` },
      useTls: true,
    });
    t.includes('SEC-09 TLS text source page', tlsText.text, 'class="source-wrap"');

    const records = await readRuntimeRecords(tlsConfig);
    const record = records.find((entry) => entry.main_port === tlsServer.port);
    t.eq('SEC-09 runtime record has no html_port', record?.html_port ?? null, null);
    t.eq('SEC-09 runtime main origin uses https', record?.main_origin, `https://127.0.0.1:${tlsServer.port}`);

    // Same-origin source page over TLS keeps its relative preview link and
    // download stays an attachment; HTML never gets a Location header.
    const tlsSource = await get(tlsServer.port, '/index.html?raw=1', {
      headers: { Accept: 'text/html', Host: `127.0.0.1:${tlsServer.port}` },
      useTls: true,
    });
    t.eq('SEC-09 TLS raw=1 stays source page', tlsSource.status, 200);
    t.includes('SEC-09 TLS raw=1 keeps page CSP', header(tlsSource.headers, 'content-security-policy') || '', "script-src 'nonce-");
    t.includes('SEC-09 TLS raw=1 is a source page', tlsSource.text, 'class="source-wrap"');
    t.includes('SEC-09 TLS source preview points at same-origin relative address', tlsSource.text, 'href="/index.html"');
    t.eq('SEC-09 TLS source preview has no absolute origin', /href="https?:\/\//.test(tlsSource.text), false);
    t.eq('SEC-09 TLS HTML has no Location header', hasHeader(tlsIndex.headers, 'location'), false);
    const tlsDownload = await get(tlsServer.port, '/index.html?download=1', {
      headers: { Accept: 'text/html', Host: `127.0.0.1:${tlsServer.port}` },
      useTls: true,
    });
    t.includes('SEC-09 TLS html download is an attachment', header(tlsDownload.headers, 'content-disposition') || '', 'attachment');
    t.eq('SEC-09 TLS html download keeps text/html', header(tlsDownload.headers, 'content-type'), 'text/html');
    t.eq('SEC-09 TLS html download bytes', tlsDownload.body.equals(indexBytes), true);

    // ---------------- plaintext HTTP arriving on the TLS port: 308 ----------------
    const port = tlsServer.port;
    assert308(
      t,
      'GET path+query',
      await plainRequest(port, 'GET', '/doc.md?x=1', { host: `127.0.0.1:${port}` }),
      `https://127.0.0.1:${port}/doc.md?x=1`,
    );
    assert308(
      t,
      'POST preserves method via 308',
      await plainRequest(port, 'POST', '/doc.md', { host: `localhost:${port}` }),
      `https://localhost:${port}/doc.md`,
    );
    assert308(
      t,
      'HEAD host without port gains listener port',
      await plainRequest(port, 'HEAD', '/x', { host: 'example.test' }),
      `https://example.test:${port}/x`,
    );
    assert308(
      t,
      'IPv6 host keeps brackets and port',
      await plainRequest(port, 'GET', '/x?y=2', { host: `[::1]:${port}` }),
      `https://[::1]:${port}/x?y=2`,
    );
    assert308(
      t,
      'explicit host port is preserved',
      await plainRequest(port, 'GET', '/x', { host: 'example.test:9999' }),
      'https://example.test:9999/x',
    );
    assert308(
      t,
      'missing Host falls back to listener address',
      await plainRequest(port, 'GET', '/x?y=2', {}),
      `https://127.0.0.1:${port}/x?y=2`,
    );
    assert308(
      t,
      'empty Host falls back to listener address',
      await plainRequest(port, 'GET', '/x?y=2', { host: '' }),
      `https://127.0.0.1:${port}/x?y=2`,
    );
    assert308(
      t,
      'relative target gains a leading slash',
      await plainRequest(port, 'GET', 'relative', { host: `127.0.0.1:${port}` }),
      `https://127.0.0.1:${port}/relative`,
    );
    assert308(
      t,
      'absolute http URI keeps path+query and Host authority',
      await plainRequest(port, 'GET', 'http://example.test/p?q=1', { host: `example.test:${port}` }),
      `https://example.test:${port}/p?q=1`,
    );
    assert308(
      t,
      'absolute https URI keeps path+query',
      await plainRequest(port, 'GET', 'https://example.test/p?q=1', { host: `example.test:${port}` }),
      `https://example.test:${port}/p?q=1`,
    );
    assert308(
      t,
      'absolute URI without path becomes root',
      await plainRequest(port, 'GET', 'http://example.test', { host: `example.test:${port}` }),
      `https://example.test:${port}/`,
    );
    assert308(
      t,
      'absolute URI with only query keeps slash',
      await plainRequest(port, 'GET', 'http://example.test?q=1', { host: `example.test:${port}` }),
      `https://example.test:${port}/?q=1`,
    );
    const gzipPlain = await plainRequest(port, 'GET', '/doc.md', {
      host: `127.0.0.1:${port}`,
      extraHeaders: [['Accept-Encoding', 'gzip']],
    });
    assert308(t, 'Accept-Encoding gzip is not compressed', gzipPlain, `https://127.0.0.1:${port}/doc.md`);

    for (const [label, raw] of [
      ['host with slash', `GET /x HTTP/1.1\r\nHost: evil.test/path\r\nConnection: close\r\n\r\n`],
      ['host with space', `GET /x HTTP/1.1\r\nHost: bad host\r\nConnection: close\r\n\r\n`],
      ['host with at sign', `GET /x HTTP/1.1\r\nHost: a@b\r\nConnection: close\r\n\r\n`],
      ['host with question mark', `GET /x HTTP/1.1\r\nHost: a?b\r\nConnection: close\r\n\r\n`],
      ['host with hash', `GET /x HTTP/1.1\r\nHost: a#b\r\nConnection: close\r\n\r\n`],
      ['host with backslash', `GET /x HTTP/1.1\r\nHost: a\\b\r\nConnection: close\r\n\r\n`],
      ['host with control char', `GET /x HTTP/1.1\r\nHost: a\x01b\r\nConnection: close\r\n\r\n`],
      ['malformed request line', `not-http\r\n\r\n`],
      ['request line without target', `GET\r\n\r\n`],
    ]) {
      const response = await rawExchange(port, raw, { timeoutMs: 4000 });
      t.eq(`SEC-09 invalid ${label} gets no response`, response.raw.length, 0);
      t.eq(`SEC-09 invalid ${label} closes silently`, response.closed, true);
      t.eq(`SEC-09 invalid ${label} does not time out`, response.timedOut, false);
    }

    // 308 bypasses the access log and compressor: send a unique plaintext path
    // and then a logged TLS request; the log must never mention the plaintext.
    const markerPath = '/plain-only-308';
    const markerResponse = await plainRequest(port, 'GET', `${markerPath}?secret=1`, {
      host: `127.0.0.1:${port}`,
    });
    t.eq('SEC-09 marker plaintext gets 308', markerResponse.status, 308);
    await get(tlsServer.port, '/doc.md', {
      headers: { Accept: 'text/html', Host: `127.0.0.1:${tlsServer.port}` },
      useTls: true,
    });
    await waitFor(() => tlsServer.logs().includes('GET /doc.md'), {
      timeoutMs: 4000,
      label: 'TLS access log line',
    });
    t.excludes('SEC-09 plaintext 308 is not logged', tlsServer.logs(), markerPath);
    t.excludes('SEC-09 log has no 308 entries', tlsServer.logs(), '-> 308');
    t.includes('SEC-09 verbose log records TLS requests', tlsServer.logs(), 'GET /doc.md');

    // ---------------- idle/interleaved sockets do not block ----------------
    const idle = await openIdleSocket(port);
    try {
      const plainWhileIdle = await plainRequest(port, 'GET', '/doc.md', { host: `127.0.0.1:${port}` });
      assert308(t, 'plaintext while idle socket open', plainWhileIdle, `https://127.0.0.1:${port}/doc.md`);
      t.eq('SEC-09 plaintext while idle is prompt', plainWhileIdle.elapsedMs < 2500, true);
      const tlsWhileIdle = await get(port, '/doc.md', {
        headers: { Accept: 'text/html', Host: `127.0.0.1:${port}` },
        useTls: true,
      });
      t.eq('SEC-09 TLS while idle socket open', tlsWhileIdle.status, 200);
      const idle2 = await openIdleSocket(port);
      try {
        const started = Date.now();
        const results = await Promise.all([
          plainRequest(port, 'GET', '/a', { host: `127.0.0.1:${port}` }),
          plainRequest(port, 'GET', '/b', { host: `127.0.0.1:${port}` }),
          get(port, '/doc.md', { headers: { Accept: 'text/html', Host: `127.0.0.1:${port}` }, useTls: true }),
          get(port, '/index.html', { headers: { Accept: 'text/html', Host: `127.0.0.1:${port}` }, useTls: true }),
        ]);
        t.eq('SEC-09 concurrent plaintext 1 status', results[0].status, 308);
        t.eq('SEC-09 concurrent plaintext 2 status', results[1].status, 308);
        t.eq('SEC-09 concurrent TLS markdown status', results[2].status, 200);
        t.eq('SEC-09 concurrent TLS html status', results[3].status, 200);
        t.eq('SEC-09 concurrent mixed requests stay prompt', Date.now() - started < 5000, true);
      } finally {
        await closeSocket(idle2);
      }
    } finally {
      await closeSocket(idle);
    }
    const plainAfterIdle = await plainRequest(port, 'GET', '/after-idle', { host: `127.0.0.1:${port}` });
    assert308(t, 'plaintext after idle close', plainAfterIdle, `https://127.0.0.1:${port}/after-idle`);

    // ---------------- browser over TLS (ignoreCertificateErrors via runner) ----------------
    const page = await ctx.browser.openPage();
    try {
      await page.goto(`${tlsServer.url}/index.html`);
      t.eq('SEC-09 browser TLS html module runs', await page.waitFor(`document.getElementById('module')?.textContent === 'module: ok'`, 7000), true);
      t.eq('SEC-09 browser TLS html storage works', await page.waitFor(`document.getElementById('storage')?.textContent === 'storage: ok'`, 5000), true);
      t.eq('SEC-09 browser TLS html fetch works', await page.waitFor(`document.getElementById('fetch')?.textContent === 'fetch: ok'`, 5000), true);
      t.eq('SEC-09 browser TLS html CSS MIME works', await page.waitFor(`document.getElementById('mime')?.textContent === 'mime: ok'`, 5000), true);
      t.eq('SEC-09 browser TLS page protocol', await page.evaluate(`location.protocol`), 'https:');
      await page.goto(`${tlsServer.url}/doc.md`);
      t.eq('SEC-09 browser TLS markdown renders', await page.waitFor(`document.querySelector('article.markdown-body')?.textContent.includes('tlsdocneedle') === true`, 6000), true);
      await page.goto(`${tlsServer.url}/page.xhtml`);
      t.eq('SEC-09 browser TLS xhtml classic script', await page.waitFor(`document.getElementById('script')?.textContent === 'script: classic'`, 6000), true);
      t.eq('SEC-09 browser TLS xhtml storage works', await page.waitFor(`document.getElementById('storage')?.textContent === 'storage: ok'`, 5000), true);
      t.eq('SEC-09 browser TLS xhtml fetch works', await page.waitFor(`document.getElementById('fetch')?.textContent === 'fetch: ok'`, 5000), true);
      t.eq('SEC-09 browser TLS xhtml title', await page.waitFor(`document.getElementById('title')?.textContent === 'XHTML main origin ok'`, 5000), true);
    } finally {
      await page.close();
    }

    // ---------------- settings link stays loopback HTTP even with TLS main origin ----------------
    const linkInfo = cliSettingsLink(ctx.binary, tlsConfig, unitName);
    t.eq('SEC-09 TLS main settings link stays loopback http', linkInfo.link.startsWith('http://127.0.0.1:'), true);
    t.eq('SEC-09 settings link points at a separate settings port', linkInfo.port !== tlsServer.port, true);
    const exchange = await get(linkInfo.port, linkInfo.path, {
      headers: { Host: linkInfo.host, Accept: 'text/html' },
    });
    t.eq('SEC-09 HTTP settings exchange 303', exchange.status, 303);
    t.eq('SEC-09 HTTP settings exchange location', header(exchange.headers, 'location'), '/settings?__mirador=settings');
    const setCookie = header(exchange.headers, 'set-cookie') || '';
    t.includes('SEC-09 HTTP settings cookie has no Secure', setCookie.includes('; Secure'), false);
    t.includes('SEC-09 HTTP settings cookie HttpOnly', setCookie, 'HttpOnly');
    t.includes('SEC-09 HTTP settings cookie SameSite', setCookie, 'SameSite=Strict');
    t.includes('SEC-09 HTTP settings cookie path', setCookie, 'Path=/settings');
    t.eq('SEC-09 HTTP settings exchange no-store', header(exchange.headers, 'cache-control'), 'no-store');
    t.eq('SEC-09 HTTP settings exchange referrer policy', header(exchange.headers, 'referrer-policy'), 'no-referrer');
    t.eq('SEC-09 HTTP settings exchange no nosniff', hasHeader(exchange.headers, 'x-content-type-options'), false);
    t.eq('SEC-09 HTTP settings exchange zero length', header(exchange.headers, 'content-length'), '0');
    t.eq('SEC-09 HTTP settings exchange empty body', exchange.body.length, 0);
    const cookie = setCookie.split(';')[0];

    const settingsPage = await get(linkInfo.port, '/settings?__mirador=settings', {
      headers: { Host: linkInfo.host, Cookie: cookie, Accept: 'text/html' },
    });
    t.eq('SEC-09 HTTP settings page status', settingsPage.status, 200);
    t.eq('SEC-09 HTTP settings page XFO', header(settingsPage.headers, 'x-frame-options'), 'DENY');
    t.includes('SEC-09 HTTP settings page frame-ancestors', header(settingsPage.headers, 'content-security-policy') || '', "frame-ancestors 'none'");
    t.eq('SEC-09 HTTP settings page referrer policy', header(settingsPage.headers, 'referrer-policy'), 'same-origin');
    t.eq('SEC-09 HTTP settings page no-store', header(settingsPage.headers, 'cache-control'), 'no-store');
    t.eq('SEC-09 HTTP settings page nosniff', header(settingsPage.headers, 'x-content-type-options'), 'nosniff');
    t.includes('SEC-09 HTTP settings page body', settingsPage.text, 'settings-standalone-card');
    t.includes('SEC-09 HTTP settings page heading', settingsPage.text, '<h1>设置</h1>');
    t.includes('SEC-09 HTTP settings page shows the live running status', settingsPage.text, 'id="settings-running-status">运行中<');
    t.excludes('SEC-09 HTTP settings page has no listener status line', settingsPage.text, '当前监听');

    await stopSettingsProcess(tlsConfig, unitName, linkInfo.port);
    t.eq('SEC-09 settings process stopped', await portClosed(linkInfo.port, 3000), true);
  } finally {
    await stopSettingsProcess(tlsConfig, unitName, null);
    await tlsServer.stop();
    await rm(tlsConfig, { recursive: true, force: true }).catch(() => {});
  }

  // Non-TLS contrast: the same exchange omits Secure and the link is http.
  try {
    const nonTls = await startServer({ root });
    try {
      const httpLink = newSettingsLink(nonTls);
      const opened = await openSettingsLink(httpLink);
      t.eq('SEC-09 non-TLS settings link uses http', httpLink.startsWith('http://'), true);
      t.eq('SEC-09 non-TLS settings exchange 303', opened.status, 303);
      t.includes('SEC-09 non-TLS cookie HttpOnly', opened.setCookie, 'HttpOnly');
      t.includes('SEC-09 non-TLS cookie SameSite', opened.setCookie, 'SameSite=Strict');
      t.excludes('SEC-09 non-TLS cookie has no Secure', opened.setCookie, '; Secure');
    } finally {
      await nonTls.stop();
    }
  } catch (error) {
    t('SEC-09 non-TLS settings comparison', false, error?.message || String(error));
  }

  await rm(certDir, { recursive: true, force: true }).catch(() => {});
}
