import { createHash } from 'node:crypto';
import { access, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import {
  cleanUrl,
  fetchText,
  newSettingsLink,
  openSettingsLink,
  readFile,
  setValue,
  sleep,
  waitFor,
  waitMounted,
  waitToast,
  waitUntil,
} from './_page-helpers.mjs';

const sleepFor = (ms) => sleep(ms);

/**
 * The pagehide lock beacon is asynchronous and removes the session after
 * ~300 ms. Poll `?ping=1` from the settings origin instead of sleeping: ping
 * does not refresh `last_seen`, so polling it cannot cancel the pending lock
 * (reloading the clean URL would refresh `last_seen` and cancel it).
 */
async function waitForLockedPage(page, clean, timeout = 4000) {
  const pingUrl = `${clean}&ping=1`;
  await page.goto(pingUrl);
  const locked = await waitUntil(async () => {
    const status = await page.evaluate(
      `fetch(${JSON.stringify(pingUrl)}, { credentials: 'same-origin' }).then((response) => response.status)`,
    );
    return status === 404;
  }, { timeout, interval: 80 });
  if (!locked) return false;
  await page.goto(clean);
  return page.evaluate("document.querySelector('.settings-session-ended') !== null");
}

export const set04 = {
  id: 'SET-04',
  title: '设置链接交换、会话 Cookie 与 lock/ping',
  async run(t, ctx) {
    await withServer({ root: ctx.fixtureRoot, unitName: 'set-04', noSettings: true }, async (server) => {
      const linkPath = () => join(server.instanceDir, 'settings-link.toml');
      const mainSettings = await fetch(`${server.url}/settings?__mirador=settings`);
      t.eq('main origin has no settings route', mainSettings.status, 404);
      const mainUnmarked = await fetch(`${server.url}/settings`);
      t.eq('main origin unmarked /settings is a file path 404', mainUnmarked.status, 404);
      const mainLockPost = await fetch(`${server.url}/settings/lock?__mirador=settings`, { method: 'POST' });
      t.eq('main origin has no lock endpoint', mainLockPost.status, 405);

      // --- link exchange, cookie attributes and reusable links -----------------
      const firstLink = newSettingsLink(server);
      const firstOrigin = new URL(firstLink).origin;
      const firstClean = cleanUrl(firstOrigin);
      const firstToken = new URL(firstLink).searchParams.get('access');
      const exchange = await fetch(firstLink, { redirect: 'manual' });
      const setCookie = exchange.headers.get('set-cookie') || '';
      t.eq('access exchange returns 303', exchange.status, 303);
      t.eq('access exchange lands on the clean URL', exchange.headers.get('location'), '/settings?__mirador=settings');
      t.eq('access exchange is no-referrer', exchange.headers.get('referrer-policy'), 'no-referrer');
      const cookieName = setCookie.split('=')[0];
      t.eq(
        'session cookie is scoped to the instance',
        /^mirador_settings_session_[0-9a-f]{12}$/.test(cookieName),
        true,
      );
      t.includes('session cookie is HttpOnly', setCookie, 'HttpOnly');
      t.includes('session cookie is SameSite=Strict', setCookie, 'SameSite=Strict');
      t.includes('session cookie is scoped to /settings', setCookie, 'Path=/settings');
      t.excludes('HTTP settings cookie is not Secure', setCookie, 'Secure');
      const firstCookie = setCookie.split(';')[0];

      const pageOne = await fetchText(firstClean, { headers: { cookie: firstCookie } });
      t.eq('clean URL opens the settings page with the cookie', pageOne.status, 200);
      t.includes('settings page renders the run-unit shell', pageOne.text, 'data-islands="settings"');
      t.eq('link file stays after exchange', (await readFile(linkPath(), 'utf8')).includes('expires_unix'), true);
      const reopened = await openSettingsLink(firstLink);
      t.eq('same link can be exchanged again within its TTL', reopened.status, 303);
      const secondCookie = reopened.cookie;
      t.eq('second exchange issues a distinct session', secondCookie !== firstCookie, true);
      const bothFirst = await fetchText(firstClean, { headers: { cookie: firstCookie } });
      const bothSecond = await fetchText(firstClean, { headers: { cookie: secondCookie } });
      t.eq('both sessions from the same link stay valid', [bothFirst.status, bothSecond.status], [200, 200]);
      t.eq('reusable link keeps the same token', new URL(firstLink).searchParams.get('access'), firstToken);

      // --- ping: session aware, plain text, HEAD/GET semantics -----------------
      const ping = await fetchText(`${firstClean}&ping=1`, { headers: { cookie: firstCookie } });
      t.eq('ping with a valid session returns 200', ping.status, 200);
      t.eq('ping body is exactly ok', ping.text, 'ok');
      t.includes('ping is text/plain', ping.headers.get('content-type') || '', 'text/plain');
      t.eq('ping keeps nosniff', ping.headers.get('x-content-type-options'), 'nosniff');
      t.eq('ping with no cookie is 404', (await fetchText(`${firstClean}&ping=1`)).status, 404);
      const pingNoMarker = await fetchText(`${firstOrigin}/settings?ping=1`, { headers: { cookie: firstCookie } });
      t.eq('ping without the internal marker is 404', pingNoMarker.status, 404);

      // --- wrong/expired access and session-ended page -------------------------
      const wrongAccess = await fetchText(`${firstOrigin}/settings?__mirador=settings&access=deadbeef`);
      t.eq('wrong access token answers 404', wrongAccess.status, 404);
      t.includes('wrong access names the run unit and command', wrongAccess.text, 'mirador settings-link set-04');
      t.eq('wrong access leaves the active link intact', (await readFile(linkPath(), 'utf8')).includes(firstToken ? createHash('sha256').update(firstToken).digest('hex') : ''), true);
      const noCookie = await fetchText(firstClean);
      t.eq('clean URL without a session shows the 404 ended page', noCookie.status, 404);
      t.includes('ended page is a standalone settings document', noCookie.text, 'settings-session-ended');
      t.excludes('ended page does not render the settings form', noCookie.text, 'class="settings-form"');

      // --- a new link replaces the old one and invalidates its sessions --------
      const secondLink = newSettingsLink(server);
      const secondOrigin = new URL(secondLink).origin;
      const secondClean = cleanUrl(secondOrigin);
      const oldCookieAfterLink = await fetchText(secondClean, { headers: { cookie: firstCookie } });
      t.eq('new link invalidates the old session', oldCookieAfterLink.status, 404);
      t.includes('invalidated old session shows the ended message', oldCookieAfterLink.text, '设置链接已失效');
      const oldAccessAfterLink = await fetchText(`${secondOrigin}/settings?__mirador=settings&access=${firstToken}`);
      t.eq('new link invalidates the old access token', oldAccessAfterLink.status, 404);
      const secondToken = new URL(secondLink).searchParams.get('access');
      const secondExchange = await openSettingsLink(secondLink);
      t.eq('new link exchanges to a new session', secondExchange.status, 303);
      const liveCookie = secondExchange.cookie;
      t.eq('new session opens the page', (await fetchText(secondClean, { headers: { cookie: liveCookie } })).status, 200);

      // --- expired link: access and existing session both end -------------------
      const expiredRecord = `hash = "${createHash('sha256').update(secondToken).digest('hex')}"\nexpires_unix = 1\n`;
      await writeFile(linkPath(), expiredRecord);
      const expiredAccess = await fetchText(`${secondOrigin}/settings?__mirador=settings&access=${secondToken}`);
      t.eq('expired access answers 404', expiredAccess.status, 404);
      t.includes('expired access explains how to renew', expiredAccess.text, '设置链接已失效，请重新运行 mirador settings-link set-04 生成新链接。');
      t.eq('expired link clears the link file', await pollMissing(linkPath()), true);
      const expiredSession = await fetchText(secondClean, { headers: { cookie: liveCookie } });
      t.eq('expired link also ends its existing session', expiredSession.status, 404);

      // --- /settings/lock: marker/method/no-cookie/throttle/delay --------------
      const lock = async (cookie, origin = secondOrigin) => fetch(`${origin}/settings/lock?__mirador=settings`, {
        method: 'POST',
        headers: cookie ? { cookie } : {},
      });
      t.eq('lock without marker is 404', (await fetch(`${secondOrigin}/settings/lock`, { method: 'POST' })).status, 404);
      t.eq('lock rejects non-POST methods', (await fetch(`${secondOrigin}/settings/lock?__mirador=settings`)).status, 405);
      const noCookieLock = await lock(null);
      t.eq('lock without a cookie still answers 204', noCookieLock.status, 204);
      t.eq('204 lock has nosniff and no-store', [noCookieLock.headers.get('x-content-type-options'), noCookieLock.headers.get('cache-control')], ['nosniff', 'no-store']);

      const lockLink = newSettingsLink(server);
      const lockOrigin = new URL(lockLink).origin;
      const lockClean = cleanUrl(lockOrigin);
      const lockCookie = (await openSettingsLink(lockLink)).cookie;
      const lockPing = async () => (await fetchText(`${lockClean}&ping=1`, { headers: { cookie: lockCookie } })).status;
      // Every lock schedules removal after ~300 ms; a page GET during that
      // delay advances last_seen and cancels the pending removal. Send the
      // lock immediately after the exchange, then load the page inside the
      // delay window: the session must survive even after the window passes.
      t.eq('immediate lock is accepted', (await lock(lockCookie, lockOrigin)).status, 204);
      const touched = await fetchText(lockClean, { headers: { cookie: lockCookie } });
      t.eq('page GET during the lock delay answers 200', touched.status, 200);
      await sleepFor(420);
      t.eq('page GET during the lock delay cancels pending removal', await lockPing(), 200);
      t.eq('idle lock is accepted', (await lock(lockCookie, lockOrigin)).status, 204);
      const removed = await waitUntil(async () => (await lockPing()) === 404, { timeout: 2500 });
      t.eq('accepted lock removes the session after the delay when no page GET follows', removed, true);
      t.eq('locked session cannot open the page again', (await fetchText(lockClean, { headers: { cookie: lockCookie } })).status, 404);

      // --- browser: pagehide/sendBeacon, reload, bfcache, timer, keepUnlocked ---
      const browser = ctx.browser;
      const pages = [];
      try {
        // pagehide uses sendBeacon and locks the session (observed via sessionStorage).
        const beaconLink = newSettingsLink(server);
        const beaconOrigin = new URL(beaconLink).origin;
        const beaconClean = cleanUrl(beaconOrigin);
        const page = await browser.openPage();
        pages.push(page);
        await page.setViewport(1440, 900);
        await page.send('Page.addScriptToEvaluateOnNewDocument', {
          source: `window.__lockBeacons = []; const originalBeacon = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = (url, data) => { window.__lockBeacons.push(String(url)); try { sessionStorage.setItem('__lockBeacons', JSON.stringify(window.__lockBeacons)); } catch {} return originalBeacon(url, data); };`,
        });
        await page.goto(beaconLink);
        t.eq('browser settings island mounts', await waitMounted(page), true);
        await page.reload();
        t.eq('reload keeps the settings session', await waitMounted(page), true);
        t.eq('reload keeps the settings form', await page.evaluate("document.getElementById('settings-page') !== null"), true);
        await page.goto(`${beaconOrigin}/`);
        const beacons = await page.evaluate("JSON.parse(sessionStorage.getItem('__lockBeacons') || '[]')");
        t.eq('pagehide sends one lock beacon', beacons, ['/settings/lock?__mirador=settings']);
        t.eq('beacon-locked session shows the ended page', await waitForLockedPage(page, beaconClean), true);

        // bfcache pageshow reloads the page instead of showing stale state.
        const bfLink = newSettingsLink(server);
        await page.goto(bfLink);
        await waitMounted(page);
        await page.evaluate("window.__bfMarker = 1; window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); true");
        t.eq('persisted pageshow triggers a reload', await waitFor(page, "window.__bfMarker === undefined && document.getElementById('settings-page') !== null", 4000), true);

        // save-only keeps the session and then leaving locks it (keepUnlocked reset).
        const saveLink = newSettingsLink(server);
        const saveOrigin = new URL(saveLink).origin;
        const saveClean = cleanUrl(saveOrigin);
        await page.goto(saveLink);
        await waitMounted(page);
        await setValue(page, 'input[name="max_preview_value"]', '21');
        await page.evaluate("document.querySelector('button[value=\"save\"]').click()");
        t.eq('save opens the confirmation dialog', await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === true", 3000), true);
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('save-only shows the success toast', await waitToast(page), true);
        await page.reload();
        await waitMounted(page);
        t.eq('reload after save keeps the session and saved value', await page.evaluate("document.querySelector('input[name=\"max_preview_value\"]').value"), '21');
        await page.goto(`${saveOrigin}/`);
        t.eq('leaving after a successful save locks the session', await waitForLockedPage(page, saveClean), true);

        // Cancelling the confirmation dialog must not suppress the pagehide lock.
        const cancelLink = newSettingsLink(server);
        const cancelOrigin = new URL(cancelLink).origin;
        const cancelClean = cleanUrl(cancelOrigin);
        await page.goto(cancelLink);
        await waitMounted(page);
        await setValue(page, 'input[name="max_preview_value"]', '22');
        await page.evaluate("document.querySelector('button[value=\"save\"]').click()");
        await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === true", 3000);
        await page.evaluate("document.getElementById('settings-confirm-cancel').click()");
        await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === false", 2000);
        // Clear the server's 150ms lock throttle before leaving the page.
        await sleepFor(200);
        await page.goto(`${cancelOrigin}/`);
        t.eq(
          'cancelling the confirm dialog then leaving locks the session',
          await waitForLockedPage(page, cancelClean),
          true,
        );

        // A client-side validation failure must not suppress the pagehide lock either.
        // Use `archive_max_entries = 0`: it satisfies the input's native
        // pattern/required constraints, so the submit event reaches the
        // settings island and fails the positive-integer rule there (same
        // field SET-07 uses to test submit blocking).
        const invalidLink = newSettingsLink(server);
        const invalidOrigin = new URL(invalidLink).origin;
        const invalidClean = cleanUrl(invalidOrigin);
        await page.goto(invalidLink);
        await waitMounted(page);
        await setValue(page, 'input[name="archive_max_entries"]', '0');
        await page.evaluate("document.querySelector('button[value=\"save\"]').click()");
        t.eq('zero archive max entries fails client-side validation before the confirmation dialog',
          await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open !== true && document.querySelector('[name=archive_max_entries]')?.getAttribute('aria-invalid') === 'true'", 3000), true);
        await sleepFor(200);
        await page.goto(`${invalidOrigin}/`);
        t.eq(
          'leaving after a client-side validation failure locks the session',
          await waitForLockedPage(page, invalidClean),
          true,
        );

        // A server-side save error must reset keepUnlocked so leaving still locks.
        const staleLink = newSettingsLink(server);
        const staleOrigin = new URL(staleLink).origin;
        const staleClean = cleanUrl(staleOrigin);
        await page.goto(staleLink);
        await waitMounted(page);
        await setValue(page, 'input[name="max_preview_value"]', '23');
        await page.evaluate("document.querySelector('[name=settings_revision]').value = 'stale-revision'; document.querySelector('button[value=\"save\"]').click()");
        await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === true", 3000);
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('stale revision shows the server error inside the dialog',
          await waitFor(page, "document.getElementById('settings-confirm-error')?.textContent === '保存设置失败：配置已被其他实例修改，请刷新设置页后重试'", 4000), true);
        await sleepFor(200);
        await page.goto(`${staleOrigin}/`);
        t.eq(
          'leaving after a server-side save error locks the session',
          await waitForLockedPage(page, staleClean),
          true,
        );
        await page.close();
        pages.pop();

        // Session timer UI: clamp long timers before app.js mounts and check the ended card.
        const timerLink = newSettingsLink(server);
        const timerPage = await browser.openPage();
        pages.push(timerPage);
        await timerPage.setViewport(1440, 900);
        await timerPage.send('Page.addScriptToEvaluateOnNewDocument', {
          source: `const nativeSetTimeout = window.setTimeout.bind(window); window.setTimeout = (callback, delay, ...args) => nativeSetTimeout(callback, delay >= 60000 ? 120 : delay, ...args);`,
        });
        await timerPage.goto(timerLink);
        t.eq('session timer replaces the form with the ended card', await waitFor(timerPage, "document.querySelector('.settings-ended-message[role=alert]')?.textContent.includes('mirador settings-link set-04')", 4000), true);
        t.eq('session timer removes the settings page node', await timerPage.evaluate("document.getElementById('settings-page') === null && document.querySelector('.settings-form') === null && document.querySelector('.settings-standalone-card .settings-ended-message') !== null"), true);
        await timerPage.close();
        pages.pop();
      } finally {
        for (const page of pages) await page.close().catch(() => {});
      }
    });
  },
};

async function pollMissing(path) {
  return waitUntil(async () => {
    try { await access(path); return false; } catch { return true; }
  }, { timeout: 2000 });
}
