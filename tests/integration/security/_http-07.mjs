// SEC-07 integration scenario: fetch_kind priority, subresource MIME,
// SVG sandbox CSP and the security response-header matrix.
import { newSettingsLink, openSettingsLink, startServer } from '../../support/harness.mjs';
import { get, hasHeader, header, SVG_SANDBOX_CSP } from './_http-helpers.mjs';

export async function runSec07(t, ctx) {
  const root = ctx.fixtureRoot;
  const main = await startServer({ root, noSettings: true });
  const limited = await startServer({
    root,
    extraArgs: ['--max-preview', '8'],
    noSettings: true,
  });

  try {
    // ---------------- fetch_kind priority ----------------
    for (const [dest, path, mime] of [
      ['style', '/style.css', 'text/css; charset=utf-8'],
      ['script', '/docs.js', 'text/javascript; charset=utf-8'],
      ['fetch', '/data.json', 'application/json; charset=utf-8'],
    ]) {
      const response = await get(main.port, path, { headers: { Accept: 'text/html', 'Sec-Fetch-Dest': dest } });
      t.eq(`SEC-07 dest=${dest} ${path} raw MIME`, header(response.headers, 'content-type'), mime);
      t.excludes(`SEC-07 dest=${dest} ${path} is not source page`, response.text, 'source-wrap');
      t.eq(`SEC-07 dest=${dest} ${path} is no-store`, header(response.headers, 'cache-control'), 'no-store');
      t.eq(`SEC-07 dest=${dest} ${path} is nosniff`, header(response.headers, 'x-content-type-options'), 'nosniff');
      t.eq(`SEC-07 dest=${dest} ${path} has no CSP`, hasHeader(response.headers, 'content-security-policy'), false);
    }
    const directCss = await get(main.port, '/style.css', { headers: { Accept: 'text/html' } });
    t.eq('SEC-07 direct css navigation is source page', header(directCss.headers, 'content-type'), 'text/html; charset=utf-8');
    t.includes('SEC-07 direct css navigation source shell', directCss.text, 'class="source-wrap"');

    const destDocument = await get(main.port, '/style.css', {
      headers: { Accept: 'text/css', 'Sec-Fetch-Dest': 'document' },
    });
    t.eq('SEC-07 Sec-Fetch-Dest document beats Accept css', header(destDocument.headers, 'content-type'), 'text/html; charset=utf-8');
    const destScript = await get(main.port, '/docs.js', {
      headers: { Accept: 'text/html', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'script' },
    });
    t.eq('SEC-07 Sec-Fetch-Dest script beats navigate+html', header(destScript.headers, 'content-type'), 'text/javascript; charset=utf-8');
    const modeNavigate = await get(main.port, '/docs.js', {
      headers: { Accept: '*/*', 'Sec-Fetch-Mode': 'navigate' },
    });
    t.eq('SEC-07 Sec-Fetch-Mode navigate is navigation', header(modeNavigate.headers, 'content-type'), 'text/html; charset=utf-8');
    const modeNoCors = await get(main.port, '/docs.js', {
      headers: { Accept: 'text/html', 'Sec-Fetch-Mode': 'no-cors' },
    });
    t.eq('SEC-07 Sec-Fetch-Mode no-cors is subresource', header(modeNoCors.headers, 'content-type'), 'text/javascript; charset=utf-8');

    for (const [accept, path, mime, raw] of [
      ['text/css', '/note.txt', 'text/plain; charset=utf-8', true],
      ['application/javascript', '/docs.js', 'text/javascript; charset=utf-8', true],
      ['application/json', '/data.json', 'application/json; charset=utf-8', true],
      ['text/html', '/docs.js', 'text/html; charset=utf-8', false],
      ['text/html,application/xhtml+xml', '/docs.js', 'text/html; charset=utf-8', false],
      ['*/*', '/docs.js', 'text/javascript; charset=utf-8', true],
      ['*/*', '/module.mjs', 'text/javascript; charset=utf-8', true],
      ['*/*', '/script.cjs', 'text/javascript; charset=utf-8', true],
      ['*/*', '/style.css', 'text/css; charset=utf-8', true],
      ['*/*', '/data.json', 'application/json; charset=utf-8', true],
      ['*/*', '/data.map', 'application/json; charset=utf-8', true],
      ['*/*', '/site.webmanifest', 'application/manifest+json; charset=utf-8', true],
      ['*/*', '/feed.xml', 'application/xml; charset=utf-8', true],
      ['*/*', '/UPPER.JS', 'text/javascript; charset=utf-8', true],
      ['*/*', '/UPPER.CSS', 'text/css; charset=utf-8', true],
      ['*/*', '/UPPER.MJS', 'text/javascript; charset=utf-8', true],
      ['*/*', '/UPPER.CJS', 'text/javascript; charset=utf-8', true],
      ['*/*', '/UPPER.JSON', 'application/json; charset=utf-8', true],
      ['*/*', '/UPPER.MAP', 'application/json; charset=utf-8', true],
      ['*/*', '/UPPER.WEBMANIFEST', 'application/manifest+json; charset=utf-8', true],
      ['*/*', '/UPPER.XML', 'application/xml; charset=utf-8', true],
      ['*/*', '/guide.md', 'text/html; charset=utf-8', false],
      ['*/*', '/note.txt', 'text/html; charset=utf-8', false],
    ]) {
      const response = await get(main.port, path, { headers: { Accept: accept } });
      t.eq(`SEC-07 Accept ${accept} ${path} MIME`, header(response.headers, 'content-type'), mime);
      if (raw) {
        t.excludes(`SEC-07 Accept ${accept} ${path} is raw`, response.text, 'source-wrap');
      } else if (path === '/guide.md') {
        t.includes(`SEC-07 Accept ${accept} ${path} is rendered markdown`, response.text, 'markdown-body');
      } else {
        t.includes(`SEC-07 Accept ${accept} ${path} is navigation`, response.text, 'class="source-wrap"');
      }
    }

    const noAccept = await get(main.port, '/docs.js');
    t.eq('SEC-07 no Accept is navigation', header(noAccept.headers, 'content-type'), 'text/html; charset=utf-8');
    t.includes('SEC-07 no Accept shows source page', noAccept.text, 'class="source-wrap"');
    const emptyAccept = await get(main.port, '/docs.js', { headers: { Accept: '' } });
    t.eq('SEC-07 empty Accept uses legacy js fallback', header(emptyAccept.headers, 'content-type'), 'text/javascript; charset=utf-8');
    const emptyAcceptTxt = await get(main.port, '/note.txt', { headers: { Accept: '' } });
    t.eq('SEC-07 empty Accept keeps .txt as navigation', header(emptyAcceptTxt.headers, 'content-type'), 'text/html; charset=utf-8');

    const downloadCss = await get(main.port, '/big.css?download=1', {
      headers: { 'Sec-Fetch-Dest': 'style', Accept: '*/*' },
    });
    t.eq('SEC-07 download beats subresource branch', downloadCss.status, 200);
    t.eq('SEC-07 css download uses classified MIME', header(downloadCss.headers, 'content-type'), 'text/plain; charset=utf-8');
    t.includes('SEC-07 css download is attachment', header(downloadCss.headers, 'content-disposition') || '', 'attachment');
    t.includes('SEC-07 css download keeps full bytes', downloadCss.text, 'bigcssneedle');
    const downloadJson = await get(main.port, '/big.json?download=1', { headers: { 'Sec-Fetch-Dest': 'fetch' } });
    t.eq('SEC-07 json download keeps json MIME', header(downloadJson.headers, 'content-type'), 'application/json; charset=utf-8');
    t.includes('SEC-07 json download attachment', header(downloadJson.headers, 'content-disposition') || '', 'attachment');

    // HTML is excluded from the raw subresource branch: it is always the
    // top-level original document on the main origin, whatever the fetch metadata.
    for (const dest of ['script', 'iframe', 'object', 'embed', 'frame']) {
      const response = await get(main.port, '/other.html', { headers: { 'Sec-Fetch-Dest': dest, Accept: '*/*' } });
      t.eq(`SEC-07 html dest=${dest} status`, response.status, 200);
      t.eq(`SEC-07 html dest=${dest} stays raw`, header(response.headers, 'content-type'), 'text/html');
      t.eq(`SEC-07 html dest=${dest} has no CSP`, hasHeader(response.headers, 'content-security-policy'), false);
      t.eq(`SEC-07 html dest=${dest} has no redirect`, hasHeader(response.headers, 'location'), false);
      t.includes(`SEC-07 html dest=${dest} raw body`, response.text, '<h1>Other HTML</h1>');
    }

    // ---------------- MIME matrix + max-preview ----------------
    for (const [path, mime, needle] of [
      ['/style.css', 'text/css; charset=utf-8', 'color: rgb(31, 35, 40)'],
      ['/docs.js', 'text/javascript; charset=utf-8', 'OpenCollection'],
      ['/module.mjs', 'text/javascript; charset=utf-8', 'mjsneedle'],
      ['/script.cjs', 'text/javascript; charset=utf-8', 'cjsneedle'],
      ['/data.json', 'application/json; charset=utf-8', '"value":"ok"'],
      ['/data.map', 'application/json; charset=utf-8', 'mappings'],
      ['/site.webmanifest', 'application/manifest+json; charset=utf-8', 'sec07'],
      ['/feed.xml', 'application/xml; charset=utf-8', 'sec07'],
      ['/data.wasm', 'application/wasm', ''],
      ['/image.png', 'image/png', ''],
      ['/note.txt', 'text/plain; charset=utf-8', 'plain text line'],
      ['/guide.md', 'text/markdown; charset=utf-8', 'htmlneedle'],
      ['/UPPER.CSS', 'text/css; charset=utf-8', 'upper-css'],
      ['/UPPER.JS', 'text/javascript; charset=utf-8', 'upperJs'],
      ['/UPPER.MJS', 'text/javascript; charset=utf-8', 'upperMjs'],
      ['/UPPER.CJS', 'text/javascript; charset=utf-8', 'module.exports'],
      ['/UPPER.JSON', 'application/json; charset=utf-8', 'upperjsonneedle'],
      ['/UPPER.MAP', 'application/json; charset=utf-8', 'upper_map'],
      ['/UPPER.WEBMANIFEST', 'application/manifest+json; charset=utf-8', 'upper manifest'],
      ['/UPPER.XML', 'application/xml; charset=utf-8', 'upperxmlneedle'],
    ]) {
      const response = await get(main.port, path, { headers: { 'Sec-Fetch-Dest': 'fetch', Accept: '*/*' } });
      t.eq(`SEC-07 main MIME ${path}`, header(response.headers, 'content-type'), mime);
      t.eq(`SEC-07 main ${path} no attachment`, hasHeader(response.headers, 'content-disposition'), false);
      t.eq(`SEC-07 main ${path} no-store`, header(response.headers, 'cache-control'), 'no-store');
      t.eq(`SEC-07 main ${path} nosniff`, header(response.headers, 'x-content-type-options'), 'nosniff');
      if (needle) t.includes(`SEC-07 main ${path} content`, response.text, needle);
    }
    const wasm = await get(main.port, '/data.wasm', { headers: { 'Sec-Fetch-Dest': 'fetch' } });
    t.eq('SEC-07 wasm body bytes', wasm.body.toString('latin1'), '\x00asm\x01\x00\x00\x00');

    const limitedRaw = await get(limited.port, '/big.css', {
      headers: { 'Sec-Fetch-Dest': 'style', Accept: '*/*' },
    });
    t.eq('SEC-07 max-preview does not limit css subresource', limitedRaw.status, 200);
    t.eq('SEC-07 limited css MIME', header(limitedRaw.headers, 'content-type'), 'text/css; charset=utf-8');
    t.eq('SEC-07 limited css no attachment', hasHeader(limitedRaw.headers, 'content-disposition'), false);
    t.includes('SEC-07 limited css full content', limitedRaw.text, 'bigcssneedle');
    const limitedNav = await get(limited.port, '/big.css', { headers: { Accept: 'text/html' } });
    t.eq('SEC-07 over-limit direct css is source page', header(limitedNav.headers, 'content-type'), 'text/html; charset=utf-8');
    t.includes('SEC-07 over-limit direct css is lightweight', limitedNav.text, 'data-source-lite="1"');
    t.includes('SEC-07 over-limit direct css keeps full content', limitedNav.text, 'bigcssneedle');
    t.eq('SEC-07 over-limit direct css is not a download', hasHeader(limitedNav.headers, 'content-disposition'), false);
    const limitedImage = await get(limited.port, '/image.png', { headers: { Accept: 'text/html' } });
    t.eq('SEC-07 image stays inline over limit', header(limitedImage.headers, 'content-type'), 'image/png');
    t.eq('SEC-07 image over limit is not attachment', hasHeader(limitedImage.headers, 'content-disposition'), false);
    t.eq('SEC-07 image over limit length', limitedImage.body.length, 68);

    // ---------------- SVG sandbox CSP everywhere ----------------
    for (const [label, port, path, opts, expectAttachment] of [
      ['main direct', main.port, '/evil.svg', {}, false],
      ['main image dest', main.port, '/evil.svg', { headers: { 'Sec-Fetch-Dest': 'image', Accept: 'image/svg+xml' } }, false],
      ['main download', main.port, '/evil.svg?download=1', { headers: { Accept: 'text/html' } }, true],
    ]) {
      const response = await get(port, path, opts);
      t.eq(`SEC-07 svg ${label} status`, response.status, 200);
      t.eq(`SEC-07 svg ${label} MIME`, header(response.headers, 'content-type'), 'image/svg+xml');
      t.eq(`SEC-07 svg ${label} CSP`, header(response.headers, 'content-security-policy'), SVG_SANDBOX_CSP);
      t.eq(`SEC-07 svg ${label} no-store`, header(response.headers, 'cache-control'), 'no-store');
      t.eq(`SEC-07 svg ${label} nosniff`, header(response.headers, 'x-content-type-options'), 'nosniff');
      t.includes(`SEC-07 svg ${label} raw body`, response.text, '<script>');
      if (expectAttachment) t.includes(`SEC-07 svg ${label} attachment`, header(response.headers, 'content-disposition') || '', 'attachment');
      else t.eq(`SEC-07 svg ${label} no attachment`, hasHeader(response.headers, 'content-disposition'), false);
    }

    // ---------------- security header matrix ----------------
    const pageHeaders = await get(main.port, '/', { headers: { Accept: 'text/html' } });
    t.eq('SEC-07 main page status', pageHeaders.status, 200);
    t.eq('SEC-07 main page MIME', header(pageHeaders.headers, 'content-type'), 'text/html; charset=utf-8');
    t.eq('SEC-07 main page no-store', header(pageHeaders.headers, 'cache-control'), 'no-store');
    t.eq('SEC-07 main page nosniff', header(pageHeaders.headers, 'x-content-type-options'), 'nosniff');
    t.eq('SEC-07 main page has no XFO', hasHeader(pageHeaders.headers, 'x-frame-options'), false);
    t.eq('SEC-07 main page content-length', header(pageHeaders.headers, 'content-length'), String(pageHeaders.body.length));
    const mainCsp = header(pageHeaders.headers, 'content-security-policy') || '';
    t.includes('SEC-07 main page CSP default-src none', mainCsp, "default-src 'none'");
    t.includes('SEC-07 main page CSP nonce script', mainCsp, "script-src 'nonce-");
    t.excludes('SEC-07 main page CSP forbids script self', mainCsp, "script-src 'self'");
    t.includes('SEC-07 main page CSP frame-src none', mainCsp, "frame-src 'none'");
    t.includes('SEC-07 main page CSP form-action self', mainCsp, "form-action 'self'");
    t.includes('SEC-07 main page CSP connect-src self', mainCsp, "connect-src 'self'");

    const rawSource = await get(main.port, '/note.txt?raw=1', { headers: { Accept: 'text/html' } });
    t.includes('SEC-07 raw source keeps page CSP', header(rawSource.headers, 'content-security-policy') || '', "script-src 'nonce-");
    t.eq('SEC-07 raw source no-store', header(rawSource.headers, 'cache-control'), 'no-store');
    t.eq('SEC-07 raw source nosniff', header(rawSource.headers, 'x-content-type-options'), 'nosniff');
    const rawDownload = await get(main.port, '/note.txt?download=1', { headers: { Accept: 'text/html' } });
    t.eq('SEC-07 download has no CSP', hasHeader(rawDownload.headers, 'content-security-policy'), false);
    t.eq('SEC-07 download MIME', header(rawDownload.headers, 'content-type'), 'text/plain; charset=utf-8');
    t.includes('SEC-07 download attachment', header(rawDownload.headers, 'content-disposition') || '', 'attachment');

    const navJson = await get(main.port, '/_nav?__mirador=nav', { headers: { Accept: '*/*' } });
    t.eq('SEC-07 nav JSON MIME', header(navJson.headers, 'content-type'), 'application/json');
    t.eq('SEC-07 nav JSON no-store', header(navJson.headers, 'cache-control'), 'no-store');
    t.eq('SEC-07 nav JSON has no CSP', hasHeader(navJson.headers, 'content-security-policy'), false);
    t.eq('SEC-07 nav JSON has no nosniff', hasHeader(navJson.headers, 'x-content-type-options'), false);
    t.eq('SEC-07 nav JSON has no XFO', hasHeader(navJson.headers, 'x-frame-options'), false);
    t.eq('SEC-07 nav JSON content-length', header(navJson.headers, 'content-length'), String(navJson.body.length));

    const plainError = await get(main.port, '/_format?__mirador=format');
    t.eq('SEC-07 plain error status', plainError.status, 405);
    t.eq('SEC-07 plain error MIME', header(plainError.headers, 'content-type'), 'text/plain; charset=utf-8');
    t.eq('SEC-07 plain error no-store', header(plainError.headers, 'cache-control'), 'no-store');
    t.eq('SEC-07 plain error nosniff', header(plainError.headers, 'x-content-type-options'), 'nosniff');
    t.eq('SEC-07 plain error has no CSP', hasHeader(plainError.headers, 'content-security-policy'), false);
    t.eq('SEC-07 plain error body', plainError.text, '这个操作暂时不支持');

    // HTML keeps the original top-level headers: no page CSP, no XFO, no-store
    // and nosniff. Error pages use the mirador shell and its CSP.
    const htmlPage = await get(main.port, '/index.html', { headers: { Accept: 'text/html' } });
    t.eq('SEC-07 html page MIME', header(htmlPage.headers, 'content-type'), 'text/html');
    t.eq('SEC-07 html page has no CSP', hasHeader(htmlPage.headers, 'content-security-policy'), false);
    t.eq('SEC-07 html page has no XFO', hasHeader(htmlPage.headers, 'x-frame-options'), false);
    t.eq('SEC-07 html page no-store', header(htmlPage.headers, 'cache-control'), 'no-store');
    t.eq('SEC-07 html page nosniff', header(htmlPage.headers, 'x-content-type-options'), 'nosniff');
    const errorPage = await get(main.port, '/missing', { headers: { Accept: 'text/html' } });
    t.eq('SEC-07 error page status', errorPage.status, 404);
    t.includes('SEC-07 error page keeps page CSP', header(errorPage.headers, 'content-security-policy') || '', "script-src 'nonce-");
    t.eq('SEC-07 error page no-store', header(errorPage.headers, 'cache-control'), 'no-store');
    t.eq('SEC-07 error page nosniff', header(errorPage.headers, 'x-content-type-options'), 'nosniff');

    // Settings origin: XFO/frame-ancestors/referrer, immutable marked assets,
    // plain 404 for unmarked ones; the main origin has no settings route.
    const link = newSettingsLink(main);
    const opened = await openSettingsLink(link);
    const settingsOrigin = new URL(link).origin;
    t.eq('SEC-07 settings link exchange status', opened.status, 303);
    const settingsUrl = new URL(`${settingsOrigin}/settings?__mirador=settings`);
    const settingsPage = await get(Number(settingsUrl.port), settingsUrl.pathname + settingsUrl.search, {
      headers: { Cookie: opened.cookie, Accept: 'text/html' },
    });
    t.eq('SEC-07 settings page status', settingsPage.status, 200);
    t.eq('SEC-07 settings page XFO DENY', header(settingsPage.headers, 'x-frame-options'), 'DENY');
    t.eq('SEC-07 settings page referrer policy', header(settingsPage.headers, 'referrer-policy'), 'same-origin');
    t.eq('SEC-07 settings page no-store', header(settingsPage.headers, 'cache-control'), 'no-store');
    t.eq('SEC-07 settings page nosniff', header(settingsPage.headers, 'x-content-type-options'), 'nosniff');
    const settingsCsp = header(settingsPage.headers, 'content-security-policy') || '';
    t.includes('SEC-07 settings CSP frame-ancestors none', settingsCsp, "frame-ancestors 'none'");
    t.includes('SEC-07 settings CSP frame-src none', settingsCsp, "frame-src 'none'");
    t.includes('SEC-07 settings CSP nonce script', settingsCsp, "script-src 'nonce-");
    t.includes('SEC-07 settings page body', settingsPage.text, 'settings-standalone-card');
    const settingsAsset = await get(Number(settingsUrl.port), '/_assets/app.js?__mirador=asset', {
      headers: { Host: settingsUrl.host },
    });
    t.eq('SEC-07 settings asset status', settingsAsset.status, 200);
    t.eq('SEC-07 settings asset immutable', header(settingsAsset.headers, 'cache-control'), 'public, max-age=31536000, immutable');
    t.eq('SEC-07 settings asset nosniff', header(settingsAsset.headers, 'x-content-type-options'), 'nosniff');
    t.eq('SEC-07 settings asset has no CSP', hasHeader(settingsAsset.headers, 'content-security-policy'), false);
    const settingsUnmarked = await get(Number(settingsUrl.port), '/_assets/app.js', { headers: { Host: settingsUrl.host } });
    t.eq('SEC-07 settings unmarked asset is 404', settingsUnmarked.status, 404);
    t.eq('SEC-07 settings unmarked asset plain body', settingsUnmarked.text, '页面不存在');
    const mainSettings = await get(main.port, '/settings?__mirador=settings', { headers: { Accept: 'text/html' } });
    t.eq('SEC-07 main origin has no settings route', mainSettings.status, 404);

    // ---------------- browser: SVG script blocked, <img> embed works ----------------
    const page = await ctx.browser.openPage();
    try {
      await page.goto(`${main.url}/evil.svg`);
      // Negative assertion anchored to observable document state: the inline
      // probe script must be present in the DOM yet have produced no marker.
      const svgDoc = await page.evaluate(`({
        contentType: document.contentType,
        readyState: document.readyState,
        scriptPresent: Array.from(document.querySelectorAll('script')).some((script) => script.textContent.includes('dataset.x=1')),
        indicator: document.documentElement.dataset.x ?? null,
      })`);
      t.eq('SEC-07 browser direct svg is a loaded image/svg+xml document', [svgDoc.contentType, svgDoc.readyState], ['image/svg+xml', 'complete']);
      t.eq('SEC-07 browser direct svg retains the inline probe script in the DOM', svgDoc.scriptPresent, true);
      t.eq('SEC-07 browser direct svg script did not execute under sandbox CSP', svgDoc.indicator, null);

      await page.goto(`${main.url}/svg-host.html`);
      t.eq(
        'SEC-07 browser main img embed loads svg',
        await page.waitFor(`(document.getElementById('svg-status')?.textContent || '').startsWith('loaded:')`, 5000),
        true,
      );
      t.eq(
        'SEC-07 browser main img embed has non-zero width',
        await page.evaluate(`(() => { const img = document.getElementById('svg-pic'); return Boolean(img && img.complete && img.naturalWidth > 0); })()`),
        true,
      );
    } finally {
      await page.close();
    }
  } finally {
    await limited.stop();
    await main.stop();
  }
}
