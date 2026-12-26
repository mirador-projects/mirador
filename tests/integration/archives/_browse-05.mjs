// ARC-05: encrypted archives, password modal, unlock endpoint and sessions.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, withServer } from '../../support/harness.mjs';
import {
  docRequest,
  httpsRequest,
  nativeUnlock,
  rawFetch,
  readConfigText,
  sleep,
  startTlsServer,
  unlockArchive,
  zipNames,
} from './_browse-helpers.mjs';

function cookieOf(res) {
  const first = (res.headers.get('set-cookie') || '').split(';')[0];
  return first;
}

export async function arc05(t, ctx) {
  const root = ctx.fixtureRoot;

  // Trusted verbose server: HTTP contract, browser modal flows and log redaction.
  await withServer({ root, noSettings: true, extraArgs: ['--verbose'] }, async (server) => {
    // Prompt page: server-rendered dialog + native form, archive island mounted.
    const prompt = await rawFetch(`${server.url}/encrypted-aes.zip/`);
    t.eq('encrypted prompt renders the page shell', prompt.status, 200);
    for (const needle of [
      '<dialog class="archive-lock-dialog" id="archive-unlock-dialog"',
      'open data-archive-unlock="1"',
      'data-archive-endpoint="/_archive?__mirador=archive"',
      'data-archive-path="encrypted-aes.zip/"',
      'data-archive-cancel="/"',
      '<form class="archive-lock-form" id="archive-unlock-form" method="post" action="/_archive?__mirador=archive">',
      '<input type="hidden" name="path" value="encrypted-aes.zip/">',
      'id="archive-unlock-layer">encrypted-aes.zip<',
      'data-islands="appearance nav search archive totop scrollbar"',
      'id="archive-unlock-submit" type="submit">解锁预览',
    ]) {
      t.includes(`encrypted prompt has ${needle}`, prompt.text, needle);
    }
    const passwordInput = prompt.text.match(/<input[^>]*id="archive-unlock-password"[^>]*>/)?.[0] || '';
    for (const attr of ['type="password"', 'maxlength="512"', 'autocomplete="off"', 'aria-required="true"', 'autofocus']) {
      t.includes(`encrypted prompt password input has ${attr}`, passwordInput, attr);
    }
    t.eq('password input has no native required attribute', /\srequired(?:\s|=|>)/.test(passwordInput.replace(/aria-required="[^"]*"/g, '')), false);
    t.includes('encrypted prompt is no-store', prompt.headers.get('cache-control') || '', 'no-store');
    for (const leaked of ['secret.md', 'AES ZIP 秘密', 'pic.png', 'docs/page.html', 'aes-pass']) {
      t.excludes(`encrypted prompt leaks no ${leaked}`, prompt.text, leaked);
    }
    // A plain archive stays zero-touch: no dialog, no session cookie.
    const plain = await rawFetch(`${server.url}/sample.zip/`);
    t.eq('plain archive has no prompt', [plain.status, plain.text.includes('archive-unlock-dialog')], [200, false]);
    t.eq('plain archive sets no unlock cookie', plain.headers.get('set-cookie'), null);

    // JSON unlock contract: success, wrong, empty, long, cookie attributes.
    const ok = await unlockArchive(server.url, 'encrypted.zip/', 'secret');
    t.eq('zipcrypto unlock status', [ok.status, ok.json?.status, ok.json?.redirect], [200, 'ready', '/encrypted.zip/']);
    t.includes('unlock cookie is HttpOnly', ok.setCookie, 'HttpOnly');
    t.includes('unlock cookie is SameSite=Lax', ok.setCookie, 'SameSite=Lax');
    t.includes('unlock cookie is Path=/', ok.setCookie, 'Path=/');
    t.excludes('unlock cookie is not Secure over HTTP', ok.setCookie, 'Secure');
    t.excludes('unlock cookie carries no password', ok.setCookie, 'secret');
    const cookieValue = cookieOf(ok);
    t.eq('unlock cookie value is an opaque hex session id', /^mirador_archive_unlock=[0-9a-f]{64}$/.test(cookieValue), true);
    const zipCookie = ok.cookie;
    const landing = await rawFetch(`${server.url}/encrypted.zip/`, { headers: { cookie: zipCookie } });
    t.eq('post-unlock landing lists entries without a prompt', [landing.status, landing.text.includes('secret.txt'), landing.text.includes('archive-unlock-dialog')], [200, true, false]);
    const entry = await rawFetch(`${server.url}/encrypted.zip/secret.txt`, {
      headers: { cookie: zipCookie, referer: `${server.url}/encrypted.zip/` },
    });
    t.includes('in-archive entry reads with the session', entry.text, 'secret payload');
    const direct = await rawFetch(`${server.url}/encrypted.zip/`, { headers: { cookie: zipCookie } });
    t.eq('direct re-entry asks again and hides entries', [direct.text.includes('archive-unlock-dialog'), direct.text.includes('secret.txt')], [true, false]);
    t.includes('direct re-entry clears the unlock cookie', direct.headers.get('set-cookie') || '', 'Max-Age=0');
    const revoked = await rawFetch(`${server.url}/encrypted.zip/secret.txt`, {
      headers: { cookie: zipCookie, referer: `${server.url}/encrypted.zip/` },
    });
    t.eq('revoked session no longer leaks entries', [revoked.text.includes('archive-unlock-dialog'), revoked.text.includes('secret payload')], [true, false]);

    const wrong = await unlockArchive(server.url, 'encrypted.zip/', 'not-the-password');
    t.eq('wrong zipcrypto password rejected', [wrong.status, wrong.json?.status, wrong.json?.title], [401, 'error', '密码不正确']);
    t.includes('wrong password error is explicit', wrong.json?.message || '', '密码不正确');
    t.eq('wrong password sets no cookie', wrong.setCookie, '');
    t.excludes('wrong password leaks no entry name', wrong.text, 'secret.txt');
    t.excludes('wrong password leaks no content', wrong.text, 'secret payload');
    const empty = await unlockArchive(server.url, 'encrypted-aes.zip/', '');
    t.eq('empty password is a validation error', [empty.status, empty.json?.message], [400, '请输入密码']);
    const long = await unlockArchive(server.url, 'encrypted-aes.zip/', 'x'.repeat(1025));
    t.eq('over-long password is a validation error', [long.status, long.json?.message], [400, '密码过长']);
    const half = await unlockArchive(server.url, 'encrypted-aes.zip/', 'x'.repeat(512));
    t.eq('512-byte wrong password reaches the verifier', [half.status, half.json?.title], [401, '密码不正确']);

    // Native form (no JS): wrong re-renders the prompt, right is a 303.
    const nativeWrong = await nativeUnlock(server.url, 'encrypted.zip/', 'wrong');
    t.eq('native form wrong password stays on the prompt', [nativeWrong.status, nativeWrong.text.includes('archive-unlock-dialog'), nativeWrong.text.includes('密码不正确')], [200, true, true]);
    t.excludes('native form wrong password leaks no content', nativeWrong.text, 'secret payload');
    const nativeOk = await nativeUnlock(server.url, 'encrypted.zip/', 'secret');
    t.eq('native form right password redirects', [nativeOk.status, nativeOk.location], [303, '/encrypted.zip/']);
    t.includes('native form success sets the session cookie', nativeOk.setCookie, 'mirador_archive_unlock=');

    // Marker/method ordering on the real binary.
    const getMarker = await fetchText(`${server.url}/_archive?__mirador=archive`);
    t.eq('GET unlock marker is 405 text', [getMarker.status, getMarker.text], [405, '这个操作暂时不支持']);
    const getNoMarker = await rawFetch(`${server.url}/_archive`);
    t.eq('GET without marker is an ordinary missing file', getNoMarker.status, 404);
    const postNoMarker = await rawFetch(`${server.url}/_archive`, { method: 'POST' });
    t.eq('POST without marker falls back to the file route', postNoMarker.status, 405);
    t.includes('POST without marker returns an HTML error page', postNoMarker.headers.get('content-type') || '', 'text/html');

    // AES ZIP: markdown, image subresource, HTML and folder zip ride
    // the session; without a session an image URL is a prompt, not the image.
    const aes = await unlockArchive(server.url, 'encrypted-aes.zip/', 'aes-pass');
    t.eq('aes zip unlock accepted', [aes.status, aes.json?.status], [200, 'ready']);
    const aesCookie = aes.cookie;
    const aesLanding = await rawFetch(`${server.url}/encrypted-aes.zip/`, { headers: { cookie: aesCookie } });
    t.includes('aes landing lists markdown', aesLanding.text, 'secret.md');
    t.includes('aes landing lists the nested docs directory', aesLanding.text, 'href="/encrypted-aes.zip/docs/"');
    const aesDoc = await docRequest(`${server.url}/encrypted-aes.zip/secret.md`, {
      headers: { cookie: aesCookie, referer: `${server.url}/encrypted-aes.zip/` },
    });
    t.eq('aes markdown renders', [aesDoc.status, aesDoc.text.includes('<article'), aesDoc.text.includes('AES ZIP 秘密')], [200, true, true]);
    t.includes('aes markdown rewrites its image', aesDoc.text, 'src="/encrypted-aes.zip/pic.png"');
    const aesImg = await rawFetch(`${server.url}/encrypted-aes.zip/pic.png`, {
      headers: { cookie: aesCookie, 'sec-fetch-dest': 'image' },
    });
    t.eq('aes image subresource rides the session', [aesImg.status, aesImg.headers.get('content-type')], [200, 'image/png']);
    const noCookieImg = await rawFetch(`${server.url}/encrypted-aes.zip/pic.png`, { headers: { 'sec-fetch-dest': 'image' } });
    t.includes('image without a session is a prompt page', noCookieImg.headers.get('content-type') || '', 'text/html');
    t.eq('image prompt is not PNG bytes', noCookieImg.buffer.subarray(0, 4).toString('latin1') === '\x89PNG', false);
    const aesHtml = await rawFetch(`${server.url}/encrypted-aes.zip/docs/page.html`, {
      headers: { cookie: aesCookie, referer: `${server.url}/encrypted-aes.zip/` },
    });
    t.eq('HTML inside an encrypted archive stays raw', [aesHtml.status, aesHtml.headers.get('content-type'), aesHtml.text.includes('<h1>Archive HTML</h1>')], [200, 'text/html', true]);
    const aesFolder = await rawFetch(`${server.url}/encrypted-aes.zip/docs/?download=zip`, {
      headers: { cookie: aesCookie, referer: `${server.url}/encrypted-aes.zip/` },
    });
    t.eq('folder zip inside an encrypted archive works with the session', [aesFolder.status, zipNames(aesFolder.buffer).includes('docs/note.txt')], [200, true]);
    const aesContainer = await rawFetch(`${server.url}/encrypted-aes.zip?download=1`);
    t.eq('encrypted container still downloads without a password', [aesContainer.status, (aesContainer.headers.get('content-disposition') || '').includes('attachment'), aesContainer.buffer.subarray(0, 2).toString('latin1')], [200, true, 'PK']);

    // 7z: header-encrypted and data-only both prompt; unlock lists entries.
    for (const [name, password, entryName] of [
      ['encrypted.7z', '7z-pass', 'secret.md'],
      ['encrypted-data.7z', '7z-data-pass', 'secret.txt'],
    ]) {
      const page = await rawFetch(`${server.url}/${name}/`);
      t.eq(`${name} prompts before unlock`, [page.status, page.text.includes('archive-unlock-dialog')], [200, true]);
      t.excludes(`${name} hides entries before unlock`, page.text, entryName);
      const bad = await unlockArchive(server.url, `${name}/`, 'wrong');
      t.eq(`${name} rejects a wrong password`, [bad.status, bad.json?.title], [401, '密码不正确']);
      const good = await unlockArchive(server.url, `${name}/`, password);
      t.eq(`${name} accepts its password`, [good.status, good.json?.status], [200, 'ready']);
      const listed = await rawFetch(`${server.url}/${name}/`, { headers: { cookie: good.cookie } });
      t.includes(`${name} landing lists ${entryName}`, listed.text, entryName);
    }
    const sevenMd = await unlockArchive(server.url, 'encrypted.7z/', '7z-pass');
    const sevenDoc = await rawFetch(`${server.url}/encrypted.7z/secret.md`, {
      headers: { cookie: sevenMd.cookie, referer: `${server.url}/encrypted.7z/` },
    });
    t.includes('7z markdown renders', sevenDoc.text, '7z 加密 Markdown');

    // Partial encryption: plain entries are gated too, then both kinds read.
    const partialPrompt = await rawFetch(`${server.url}/partial-encrypted.zip/`);
    t.eq('partial archive prompts', [partialPrompt.status, partialPrompt.text.includes('archive-unlock-dialog')], [200, true]);
    t.excludes('partial archive hides its plain text before unlock', partialPrompt.text, '公开说明');
    const partialPlain = await rawFetch(`${server.url}/partial-encrypted.zip/plain.txt`);
    t.eq('plain entry of a partial archive also prompts', [partialPlain.text.includes('archive-unlock-dialog'), partialPlain.text.includes('公开说明')], [true, false]);
    const partial = await unlockArchive(server.url, 'partial-encrypted.zip/', 'partial-pass');
    const partialLanding = await rawFetch(`${server.url}/partial-encrypted.zip/`, { headers: { cookie: partial.cookie } });
    t.eq('partial archive lists plain and encrypted entries', [partialLanding.text.includes('plain.txt'), partialLanding.text.includes('locked.txt')], [true, true]);
    const locked = await rawFetch(`${server.url}/partial-encrypted.zip/locked.txt`, {
      headers: { cookie: partial.cookie, referer: `${server.url}/partial-encrypted.zip/` },
    });
    t.includes('partial archive encrypted entry reads after unlock', locked.text, '部分加密机密文本');

    // Multi-disk and corrupt archives are errors, never password prompts.
    for (const [name, title, raw] of [
      ['encrypted-multidisk.zip', '暂不支持分卷压缩包', 'Multi-disk'],
      ['encrypted-corrupt.zip', '压缩包已损坏或不完整', 'EOCD'],
    ]) {
      const page = await rawFetch(`${server.url}/${name}/`);
      t.eq(`${name} is an archive error`, page.status, 400);
      t.includes(`${name} error title`, page.text, title);
      t.excludes(`${name} hides raw decoder text`, page.text, raw);
      t.excludes(`${name} shows no password prompt`, page.text, 'archive-unlock-dialog');
      t.excludes(`${name} is not a wrong-password error`, page.text, '密码不正确');
      const res = await unlockArchive(server.url, `${name}/`, 'aes-pass');
      t.eq(`${name} unlock reports the format error`, [res.status, res.json?.title], [400, title]);
    }

    // Nested layers: plain outer + encrypted inner.
    const plainOuter = await rawFetch(`${server.url}/plain-outer-encrypted.zip/`);
    t.eq('plain outer root does not prompt', [plainOuter.status, plainOuter.text.includes('archive-unlock-dialog'), plainOuter.text.includes('inner.zip')], [200, false, true]);
    const innerPrompt = await rawFetch(`${server.url}/plain-outer-encrypted.zip/inner.zip/`);
    t.includes('encrypted inner names its layer', innerPrompt.text, 'id="archive-unlock-layer">inner.zip<');
    t.includes('encrypted inner cancels to the outer root', innerPrompt.text, 'data-archive-cancel="/plain-outer-encrypted.zip/"');
    t.excludes('encrypted inner prompt leaks entries', innerPrompt.text, 'inner.md');
    const innerOk = await unlockArchive(server.url, 'plain-outer-encrypted.zip/inner.zip/', 'aes-pass');
    const innerLanding = await rawFetch(`${server.url}/plain-outer-encrypted.zip/inner.zip/`, { headers: { cookie: innerOk.cookie } });
    t.includes('encrypted inner lists entries after unlock', innerLanding.text, 'secret.md');

    // Double-encrypted ZIP -> inner ZIP -> inner 7z: each layer asks separately.
    const outer = await unlockArchive(server.url, 'double-encrypted.zip/', 'outer-pass');
    let nestedCookie = outer.cookie;
    const nestedListing = await rawFetch(`${server.url}/double-encrypted.zip/`, { headers: { cookie: nestedCookie } });
    t.eq('outer encrypted listing shows both inner archives', [nestedListing.text.includes('inner.zip'), nestedListing.text.includes('inner.7z')], [true, true]);
    const innerNeed = await rawFetch(`${server.url}/double-encrypted.zip/inner.zip/`, {
      headers: { cookie: nestedCookie, referer: `${server.url}/double-encrypted.zip/` },
    });
    t.eq('nested encrypted zip prompts separately', [innerNeed.text.includes('archive-unlock-dialog'), innerNeed.text.includes('id="archive-unlock-layer">inner.zip<'), innerNeed.text.includes('inner.md')], [true, true, false]);
    t.includes('nested prompt cancel returns to the outer layer', innerNeed.text, 'data-archive-cancel="/double-encrypted.zip/"');
    const innerWrong = await unlockArchive(server.url, 'double-encrypted.zip/inner.zip/', 'wrong', { cookie: nestedCookie });
    t.eq('nested wrong inner password reports its layer', [innerWrong.status, innerWrong.json?.layer], [401, 'inner.zip']);
    t.excludes('nested wrong inner password leaks nothing', innerWrong.text, '内层 ZIP 中的秘密');
    const innerRight = await unlockArchive(server.url, 'double-encrypted.zip/inner.zip/', 'inner-pass', { cookie: nestedCookie });
    t.eq('nested inner password accepted on the same session', [innerRight.status, innerRight.json?.status], [200, 'ready']);
    const both = await rawFetch(`${server.url}/double-encrypted.zip/inner.zip/`, { headers: { cookie: nestedCookie } });
    t.eq('nested inner landing lists its entries', both.text.includes('inner.md'), true);
    const nestedMd = await docRequest(`${server.url}/double-encrypted.zip/inner.zip/inner.md`, {
      headers: { cookie: nestedCookie, referer: `${server.url}/double-encrypted.zip/inner.zip/` },
    });
    t.eq('nested inner markdown renders with its image', [nestedMd.text.includes('内层 ZIP 中的秘密'), nestedMd.text.includes('src="/double-encrypted.zip/inner.zip/pic.png"')], [true, true]);
    const thirdPrompt = await rawFetch(`${server.url}/double-encrypted.zip/inner.7z/`, {
      headers: { cookie: nestedCookie, referer: `${server.url}/double-encrypted.zip/inner.zip/` },
    });
    t.eq('third encrypted layer prompts separately', [thirdPrompt.text.includes('id="archive-unlock-layer">inner.7z<'), thirdPrompt.text.includes('inner7z.md')], [true, false]);
    const thirdWrong = await unlockArchive(server.url, 'double-encrypted.zip/inner.7z/', 'inner-pass', { cookie: nestedCookie });
    t.eq('inner 7z rejects another layer password', [thirdWrong.status, thirdWrong.json?.layer], [401, 'inner.7z']);
    const thirdOk = await unlockArchive(server.url, 'double-encrypted.zip/inner.7z/', 'inner-7z-pass', { cookie: nestedCookie });
    t.eq('inner 7z password accepted', [thirdOk.status, thirdOk.json?.status], [200, 'ready']);
    const thirdLanding = await rawFetch(`${server.url}/double-encrypted.zip/inner.7z/`, { headers: { cookie: nestedCookie } });
    t.includes('inner 7z landing lists entries', thirdLanding.text, 'inner7z.md');
    const refresh = await rawFetch(`${server.url}/double-encrypted.zip/inner.7z/`, {
      headers: { cookie: nestedCookie, referer: `${server.url}/double-encrypted.zip/inner.7z/`, 'cache-control': 'max-age=0' },
    });
    t.includes('nested refresh asks the outermost layer again', refresh.text, 'id="archive-unlock-layer">double-encrypted.zip<');
    t.excludes('nested refresh leaks inner entries', refresh.text, 'inner7z.md');
    t.includes('nested refresh clears the session', refresh.headers.get('set-cookie') || '', 'Max-Age=0');

    // Browser: modal dialog, inline errors, unlock, in-archive links, reload,
    // nested layers, plain-outer cancel, nested cancel and no-JS native form.
    await ctx.withPage(async (page) => {
      await page.goto(`${server.url}/encrypted-aes.zip/`);
      t.eq('browser prompt becomes a modal dialog', await page.waitFor(`(() => { const d = document.getElementById('archive-unlock-dialog'); return !!d && d.open && d.matches(':modal'); })()`, 4000), true);
      t.eq('browser prompt mounts the archive island', await page.evaluate(`window.__miradorIslands?.mounted.includes('archive') === true`), true);
      t.eq('browser prompt focuses the password field', await page.evaluate(`document.activeElement?.id === 'archive-unlock-password'`), true);
      t.eq('browser prompt leaks no content', await page.evaluate(`!document.body.textContent.includes('secret.md') && !document.body.textContent.includes('AES ZIP 秘密')`), true);

      await page.evaluate(`document.getElementById('archive-unlock-form').requestSubmit()`);
      t.eq('browser empty password shows an inline dialog error', await page.waitFor(`(() => { const d = document.getElementById('archive-unlock-dialog'); const e = document.getElementById('archive-unlock-error'); return !!d && d.open && d.matches(':modal') && e && !e.hidden && e.textContent.includes('请输入密码'); })()`, 3000), true);
      t.eq('browser empty password stays on the target URL', await page.evaluate(`location.pathname === '/encrypted-aes.zip/'`), true);

      await page.evaluate(`document.getElementById('archive-unlock-password').value = 'wrong-pass'; document.getElementById('archive-unlock-form').requestSubmit()`);
      t.eq('browser wrong password shows an inline error', await page.waitFor(`(() => { const d = document.getElementById('archive-unlock-dialog'); const e = document.getElementById('archive-unlock-error'); return !!d && d.open && d.matches(':modal') && e && !e.hidden && e.textContent.includes('密码不正确'); })()`, 4000), true);
      const wrongState = await page.evaluate(`({
        modal: document.getElementById('archive-unlock-dialog')?.matches(':modal') === true,
        path: location.pathname,
        leaked: document.body.textContent.includes('secret.md') || document.body.textContent.includes('AES ZIP 秘密'),
        focused: document.activeElement?.id === 'archive-unlock-password',
        submit: document.getElementById('archive-unlock-submit')?.disabled === false,
        url: location.href,
      })`);
      t.eq('browser wrong password keeps the modal and hides content', [wrongState.modal, wrongState.path, wrongState.leaked, wrongState.focused, wrongState.submit], [true, '/encrypted-aes.zip/', false, true, true]);
      t.eq('browser password never appears in the URL', wrongState.url.includes('wrong-pass') || wrongState.url.includes('aes-pass'), false);

      await page.evaluate(`document.getElementById('archive-unlock-password').value = 'aes-pass'; document.getElementById('archive-unlock-form').requestSubmit()`);
      t.eq('browser right password opens the listing', await page.waitFor(`document.querySelector('.dir-row a.nm[href="/encrypted-aes.zip/secret.md"]') !== null`, 6000), true);
      t.eq('browser listing removes the prompt and keeps the URL clean', await page.evaluate(`({
        dialog: !!document.getElementById('archive-unlock-dialog'),
        path: location.pathname,
        search: location.search,
        archiveIsland: document.body.dataset.islands.split(' ').includes('archive'),
      })`), { dialog: false, path: '/encrypted-aes.zip/', search: '', archiveIsland: false });

      await page.evaluate(`document.querySelector('.dir-row a.nm[href="/encrypted-aes.zip/secret.md"]').click()`);
      t.eq('browser in-archive Markdown opens without a second prompt', await page.waitFor(`location.pathname === '/encrypted-aes.zip/secret.md' && document.querySelector('article') !== null`, 6000), true);
      t.eq('browser in-archive Markdown loads its image through the session', await page.waitFor(`(() => { const img = document.querySelector('article img'); return !!img && img.getAttribute('src') === '/encrypted-aes.zip/pic.png' && img.complete && img.naturalWidth > 0 && !document.getElementById('archive-unlock-dialog'); })()`, 5000), true);
      await page.reload();
      t.eq('browser reload asks for the password again', await page.waitFor(`(() => { const d = document.getElementById('archive-unlock-dialog'); return !!d && d.open && d.matches(':modal'); })()`, 4000), true);
      t.eq('browser reload hides archived content', await page.evaluate(`!document.querySelector('article') && !document.body.textContent.includes('AES ZIP 秘密')`), true);
      t.eq('browser reload prompt names the encrypted layer', await page.evaluate(`document.getElementById('archive-unlock-layer')?.textContent`), 'encrypted-aes.zip');

      // Nested: outer prompt -> outer listing -> inner prompt -> inner listing.
      await page.goto(`${server.url}/double-encrypted.zip/`);
      t.eq('browser nested outer prompt appears', await page.waitFor(`document.getElementById('archive-unlock-dialog')?.open === true && document.getElementById('archive-unlock-layer')?.textContent === 'double-encrypted.zip'`, 4000), true);
      await page.evaluate(`document.getElementById('archive-unlock-password').value = 'outer-pass'; document.getElementById('archive-unlock-form').requestSubmit()`);
      t.eq('browser nested outer password opens the outer listing', await page.waitFor(`document.querySelector('.dir-row a.nm[href="/double-encrypted.zip/inner.zip"]') !== null`, 6000), true);
      await page.evaluate(`document.querySelector('.dir-row a.nm[href="/double-encrypted.zip/inner.zip"]').click()`);
      t.eq('browser inner archive prompts with its own layer name', await page.waitFor(`location.pathname === '/double-encrypted.zip/inner.zip/' && document.getElementById('archive-unlock-dialog')?.open === true && document.getElementById('archive-unlock-layer')?.textContent === 'inner.zip'`, 6000), true);
      t.eq('browser inner prompt hides inner entries', await page.evaluate(`!document.body.textContent.includes('inner.md') && !document.body.textContent.includes('内层 ZIP 中的秘密')`), true);
      await page.evaluate(`document.getElementById('archive-unlock-password').value = 'wrong'; document.getElementById('archive-unlock-form').requestSubmit()`);
      t.eq('browser wrong inner password error stays in the dialog', await page.waitFor(`(() => { const d = document.getElementById('archive-unlock-dialog'); const e = document.getElementById('archive-unlock-error'); return !!d && d.open && e && !e.hidden && e.textContent.includes('密码不正确') && !document.body.textContent.includes('内层 ZIP 中的秘密'); })()`, 4000), true);
      await page.evaluate(`document.getElementById('archive-unlock-password').value = 'inner-pass'; document.getElementById('archive-unlock-form').requestSubmit()`);
      t.eq('browser inner password opens the inner listing', await page.waitFor(`document.querySelector('.dir-row a.nm[href="/double-encrypted.zip/inner.zip/inner.md"]') !== null`, 6000), true);
      await page.evaluate(`document.querySelector('.dir-row a.nm[href="/double-encrypted.zip/inner.zip/inner.md"]').click()`);
      t.eq('browser nested inner Markdown renders and loads its image', await page.waitFor(`(() => { const article = document.querySelector('article'); const img = article?.querySelector('img'); return location.pathname === '/double-encrypted.zip/inner.zip/inner.md' && !!article && article.textContent.includes('内层 ZIP 中的秘密') && !!img && img.complete && img.naturalWidth > 0; })()`, 6000), true);
      await page.goto(`${server.url}/double-encrypted.zip/inner.7z/`);
      t.eq('browser direct entry into nested 7z asks the outermost password again', await page.waitFor(`document.getElementById('archive-unlock-dialog')?.open === true && document.getElementById('archive-unlock-layer')?.textContent === 'double-encrypted.zip'`, 4000), true);

      // 7z browser flow.
      await page.goto(`${server.url}/encrypted.7z/`);
      await page.waitFor(`document.getElementById('archive-unlock-dialog')?.open === true`, 4000);
      await page.evaluate(`document.getElementById('archive-unlock-password').value = '7z-pass'; document.getElementById('archive-unlock-form').requestSubmit()`);
      t.eq('browser 7z password opens the listing', await page.waitFor(`document.querySelector('.dir-row a.nm[href="/encrypted.7z/secret.md"]') !== null`, 6000), true);
      await page.evaluate(`document.querySelector('.dir-row a.nm[href="/encrypted.7z/secret.md"]').click()`);
      t.eq('browser 7z Markdown renders', await page.waitFor(`document.querySelector('article')?.textContent.includes('7z 加密 Markdown') === true`, 6000), true);

      // Plain outer + encrypted inner: only the inner layer asks, cancel goes outer.
      await page.goto(`${server.url}/plain-outer-encrypted.zip/`);
      t.eq('browser plain outer lists without a prompt', await page.evaluate(`!document.getElementById('archive-unlock-dialog') && !!document.querySelector('.dir-row a.nm[href="/plain-outer-encrypted.zip/inner.zip"]')`), true);
      await page.evaluate(`document.querySelector('.dir-row a.nm[href="/plain-outer-encrypted.zip/inner.zip"]').click()`);
      t.eq('browser encrypted inner prompts with its cancel target', await page.waitFor(`location.pathname === '/plain-outer-encrypted.zip/inner.zip/' && document.getElementById('archive-unlock-dialog')?.open === true && document.getElementById('archive-unlock-cancel')?.getAttribute('href') === '/plain-outer-encrypted.zip/'`, 6000), true);
      await page.evaluate(`document.getElementById('archive-unlock-cancel').click()`);
      t.eq('browser inner cancel returns to the plain outer root', await page.waitFor(`location.pathname === '/plain-outer-encrypted.zip/' && document.readyState === 'complete' && document.getElementById('archive-unlock-dialog') === null`, 6000), true);

      // Cancel at the outer archive returns to the real parent.
      await page.goto(`${server.url}/encrypted.zip/`);
      t.eq('browser outer prompt cancel points to the real parent', await page.evaluate(`document.getElementById('archive-unlock-cancel')?.getAttribute('href')`), '/');
      await page.evaluate(`document.getElementById('archive-unlock-cancel').click()`);
      t.eq('browser cancel leaves the encrypted archive', await page.waitFor(`location.pathname === '/' && document.readyState === 'complete'`, 5000), true);

      // Log redaction probe (wrong password, then a second request).
      await unlockArchive(server.url, 'encrypted.zip/', 'log-probe-9f3c-secret');
    });

    // No-JS page: the server-rendered <dialog open> and native form work alone.
    await ctx.withPage(async (page) => {
      await page.send('Emulation.setScriptExecutionDisabled', { value: true });
      await page.goto(`${server.url}/encrypted.zip/`);
      t.eq('no-JS prompt is a server-rendered open dialog', await page.evaluate(`(() => { const d = document.getElementById('archive-unlock-dialog'); return !!d && d.open; })()`), true);
      await page.evaluate(`document.getElementById('archive-unlock-form').requestSubmit()`);
      t.eq('no-JS empty password shows the server error in the dialog', await page.waitFor(`location.pathname === '/_archive' && document.getElementById('archive-unlock-error')?.textContent.includes('请输入密码') && document.getElementById('archive-unlock-dialog')?.open === true`, 5000), true);
      await page.evaluate(`document.getElementById('archive-unlock-password').value = 'wrong-pass'; document.getElementById('archive-unlock-form').requestSubmit()`);
      t.eq('no-JS wrong password re-renders the prompt with an inline error', await page.waitFor(`location.pathname === '/_archive' && document.getElementById('archive-unlock-error')?.textContent.includes('密码不正确') && document.getElementById('archive-unlock-dialog')?.open === true`, 5000), true);
      t.eq('no-JS wrong password leaks no entries', await page.evaluate(`!document.body.textContent.includes('secret.txt') && !document.body.textContent.includes('secret payload')`), true);
      await page.evaluate(`document.getElementById('archive-unlock-password').value = 'secret'; document.getElementById('archive-unlock-form').requestSubmit()`);
      t.eq('no-JS right password lands on the archive listing', await page.waitFor(`location.pathname === '/encrypted.zip/' && document.readyState === 'complete' && document.body.textContent.includes('secret.txt')`, 6000), true);
    });

    // Verbose log records the unlock route without body/password; config files
    // (profile, run records) never contain any password either.
    await sleep(300);
    const log = server.log();
    t.excludes('verbose log never contains the probe password', log, 'log-probe-9f3c-secret');
    t.excludes('verbose log never contains archive passwords', `${log}`, 'aes-pass');
    t.includes('verbose log records the unlock route without a body', log, 'POST /_archive?__mirador=archive');
    const configTexts = await readConfigText(server.configDir);
    t.eq('config profile was written', configTexts.length > 0, true);
    for (const secret of ['aes-pass', 'inner-pass', '7z-pass', 'log-probe-9f3c-secret']) {
      t.eq(`config/profile files never contain password ${secret}`, configTexts.some((entry) => entry.text.includes(secret)), false);
    }
  });

  // Encrypted HTML stays same-origin: the unlock session covers the raw
  // document and its source page, and folder zip uses the same session.
  await withServer({ root, noSettings: true }, async (server) => {
    const opened = await unlockArchive(server.url, 'encrypted-aes.zip/', 'aes-pass');
    const cookie = opened.cookie;
    await rawFetch(`${server.url}/encrypted-aes.zip/`, { headers: { cookie } });
    const archiveReferer = `${server.url}/encrypted-aes.zip/`;
    const htmlDoc = await rawFetch(`${server.url}/encrypted-aes.zip/docs/page.html`, {
      headers: { cookie, referer: archiveReferer },
    });
    t.eq('encrypted archive HTML is served raw same-origin', [htmlDoc.status, htmlDoc.headers.get('content-type'), htmlDoc.headers.get('content-security-policy'), htmlDoc.text.includes('<h1>Archive HTML</h1>')], [200, 'text/html', null, true]);
    t.excludes('encrypted archive HTML has no mirador shell', htmlDoc.text, 'more-btn');
    const source = await rawFetch(`${server.url}/encrypted-aes.zip/docs/page.html?raw=1`, {
      headers: { cookie, referer: archiveReferer },
    });
    t.includes('encrypted HTML source preview points at the archive path', source.text, 'href="/encrypted-aes.zip/docs/page.html"');
    const folderZip = await rawFetch(`${server.url}/encrypted-aes.zip/docs/?download=zip`, {
      headers: { cookie, referer: archiveReferer },
    });
    t.eq('encrypted folder zip works with the unlock session', [folderZip.status, folderZip.headers.get('content-disposition')?.includes('docs.zip') ?? false, zipNames(folderZip.buffer).includes('docs/note.txt')], [200, true, true]);
    // A direct re-entry without the in-archive Referer or an unused unlock
    // pass asks for the password again and leaks no entry content.
    const direct = await rawFetch(`${server.url}/encrypted-aes.zip/docs/page.html`, { headers: { cookie } });
    t.eq('direct encrypted HTML re-entry asks again', [direct.status, direct.text.includes('archive-unlock-dialog'), direct.text.includes('<h1>Archive HTML</h1>')], [200, true, false]);
  });

  // Archive preview plugin disabled: unlock POST 404, GET marker still 405, and
  // the encrypted container is only reachable as an ordinary file.
  await withServer({
    root,
    noSettings: true,
    unitName: 'arc05-noplugin',
    setupConfig: async (configDir) => {
      const dir = join(configDir, 'instances', 'arc05-noplugin');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'settings.toml'), '[plugins]\next-archive = false\n');
    },
  }, async (server) => {
    const disabledUnlock = await unlockArchive(server.url, 'encrypted-aes.zip/', 'aes-pass');
    t.eq('plugin off hides the unlock POST', [disabledUnlock.status, disabledUnlock.text], [404, 'Not Found']);
    const disabledGet = await fetchText(`${server.url}/_archive?__mirador=archive`);
    t.eq('plugin off keeps the GET marker 405', [disabledGet.status, disabledGet.text], [405, '这个操作暂时不支持']);
    t.eq('plugin off hides the encrypted virtual directory', (await rawFetch(`${server.url}/encrypted-aes.zip/`)).status, 404);
    const rawContainer = await rawFetch(`${server.url}/encrypted-aes.zip`);
    t.eq('plugin off exposes the encrypted container only as a file', [rawContainer.status, rawContainer.headers.get('content-type'), rawContainer.buffer.subarray(0, 2).toString('latin1')], [200, 'application/zip', 'PK']);
  });

  // TLS: the unlock cookie carries Secure (HTTP contrast asserted above).
  const tls = await startTlsServer({ binary: ctx.binary, root, unitName: 'arc05-tls' });
  try {
    const body = new URLSearchParams({ path: 'encrypted.zip/', query: '', password: 'secret' }).toString();
    const tlsRes = await httpsRequest(`${tls.url}/_archive?__mirador=archive`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body,
    });
    const setCookies = Array.isArray(tlsRes.setCookie) ? tlsRes.setCookie.join('\n') : String(tlsRes.setCookie || '');
    t.eq('TLS unlock succeeds', [tlsRes.status, JSON.parse(tlsRes.text).status], [200, 'ready']);
    t.includes('TLS unlock cookie is Secure', setCookies, '; Secure');
    t.includes('TLS unlock cookie is HttpOnly', setCookies, 'HttpOnly');
    t.includes('TLS unlock cookie is SameSite=Lax', setCookies, 'SameSite=Lax');
    t.excludes('TLS unlock cookie carries no password', setCookies, 'secret');
    t.eq('TLS unlock cookie value is opaque hex', /mirador_archive_unlock=[0-9a-f]{64}/.test(setCookies), true);
  } finally {
    await tls.stop();
  }
}
