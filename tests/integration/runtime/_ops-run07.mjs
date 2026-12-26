import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createSelfSignedCert, startServer } from '../../support/harness.mjs';
import {
  cleanUrl,
  existsSync,
  linkFileForUnit,
  openLink,
  parseLinkOutput,
  readFile,
  readLinkFile,
  readUnitRecord,
  runCli,
  settingsPage,
  settingsPing,
  sha256Hex,
  sleep,
  statusOnly,
  waitFor,
  waitForUnitRecord,
} from './_ops-helpers.mjs';
import {
  freePort,
  httpsRequest,
  readRecords,
  startRun,
  stat,
  stopChild,
} from './_runtime-helpers.mjs';

const LINK_PATTERN = /^http:\/\/127\.0\.0\.1:\d+\/settings\?__mirador=settings&access=[0-9a-f]{64}$/;

export const feature = {
  id: 'RUN-07',
  title: 'settings-link 运行单元链接',
  async run(t, ctx) {
    const binary = ctx.binary;
    const configDir = join(ctx.fixtureTempDir, 'config');
    const unit = 'link-unit';
    const temp = ctx.fixtureTempDir;
    let server;
    let otherServer;
    const tlsChildren = [];
    try {
      server = await startServer({
        root: ctx.fixtureRoot,
        unitName: unit,
        configDir,
        noSettings: true,
      });

      // A configured but stopped unit and invalid names have no live instance.
      await mkdir(join(configDir, 'instances', 'stopped'), { recursive: true });
      await writeFile(join(configDir, 'instances', 'stopped', 'settings.toml'), 'host = "127.0.0.1"\n');
      for (const [target, label] of [
        ['nosuch', 'missing unit'],
        ['stopped', 'stopped unit'],
        ['bad name', 'invalid unit name'],
      ]) {
        const missing = runCli(binary, ['settings-link', target], { MIRADOR_CONFIG_DIR: configDir });
        t.eq(`settings-link fails for ${label}`, missing.status, 1);
        t.includes(`settings-link error for ${label}`, missing.stderr, `找不到运行单元 ${target} 的运行中实例；可用 mirador instances 查看`);
      }

      // --- link output, TTL and hash persistence ---
      const linkRun = runCli(binary, ['settings-link', unit], { MIRADOR_CONFIG_DIR: configDir });
      t.eq('settings-link exits 0 for a live unit', linkRun.status, 0);
      const { link, expiryLine } = parseLinkOutput(linkRun.stdout);
      t.eq('settings-link prints a loopback link with a 64-hex token', LINK_PATTERN.test(link), true, link);
      const linkUrl = new URL(link);
      const origin = linkUrl.origin;
      const token = linkUrl.searchParams.get('access');
      t.eq('link origin is loopback with an ephemeral port', linkUrl.hostname === '127.0.0.1' && Number(linkUrl.port) > 0, true);
      t.eq('link carries the settings marker', linkUrl.searchParams.get('__mirador'), 'settings');
      t.eq(
        'settings-link prints the 10-minute expiry hint',
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}（10 分钟内有效，可重复打开；保存并重启后失效）$/.test(expiryLine),
        true,
        expiryLine,
      );

      const linkFile = linkFileForUnit(configDir, unit);
      const recordFile = await readLinkFile(linkFile);
      t.eq('link file stores the token hash', recordFile.fields.hash, sha256Hex(token));
      t.eq('link file does not store the raw token', recordFile.text.includes(token), false);
      const now = Math.floor(Date.now() / 1000);
      t.eq(
        'link expires in about ten minutes',
        recordFile.fields.expires_unix > now + 590 && recordFile.fields.expires_unix <= now + 602,
        true,
        `expires=${recordFile.fields.expires_unix} now=${now}`,
      );
      if (process.platform !== 'win32') {
        t.eq('link file is owner-only (0600)', (await stat(linkFile)).mode & 0o777, 0o600);
      }
      const record = await waitForUnitRecord(configDir, unit);
      t.eq('runtime record gets the settings origin', record.settings_origin, origin);
      t.eq('runtime record gets the settings port', record.settings_port, Number(linkUrl.port));

      // --- open, cookie and page ---
      const opened = await openLink(link);
      t.eq('opening the link redirects with 303', opened.status, 303);
      t.eq('link redirects to the clean settings URL', opened.location, '/settings?__mirador=settings');
      t.eq('link exchange sets no referrer policy header', opened.headers.get('referrer-policy'), 'no-referrer');
      t.eq('session cookie is named for settings sessions', opened.setCookie.startsWith('mirador_settings_session_'), true);
      for (const part of ['Path=/settings', 'HttpOnly', 'SameSite=Strict']) {
        t.includes(`session cookie contains ${part}`, opened.setCookie, part);
      }
      t.eq('session cookie has no Max-Age', opened.setCookie.includes('Max-Age'), false);
      t.eq('plain HTTP settings cookie is not Secure', opened.setCookie.includes('Secure'), false);
      const cookie = opened.cookie;
      const page = await settingsPage(origin, cookie);
      t.eq('run-unit settings page loads', page.status, 200);
      for (const expected of [
        '<h1>设置</h1>',
        'data-islands="settings"',
        'id="settings-page"',
        'id="settings-unit-name"',
        'id="settings-config-banner"',
        'data-session-ms="',
        'name="max_preview"',
        '保存并重启',
      ]) {
        t.includes(`settings page contains ${expected}`, page.text, expected);
      }
      const unitNameMatch = /id="settings-unit-name"[^>]*>([^<]*)</.exec(page.text);
      t.eq('settings page displays the run-unit name', unitNameMatch ? unitNameMatch[1] : '', unit);
      t.excludes('settings page omits the site topbar', page.text, 'class="topbar"');
      t.excludes('settings page omits site navigation', page.text, 'id="nav-panel"');
      t.excludes('settings page omits site search', page.text, 'id="search-pop"');
      t.eq('settings origin does not serve root files', await statusOnly(`${origin}/hello.md`), 404);
      t.eq('settings ping is ok with a session', (await settingsPing(origin, cookie)).text, 'ok');
      t.eq('settings ping without a session is 404', (await settingsPing(origin)).status, 404);
      const noSession = await settingsPage(origin);
      t.eq('clean settings URL without a session returns 404', noSession.status, 404);
      t.includes('no-session page explains the invalid link', noSession.text, '设置链接已失效');
      t.includes('no-session page names the run-unit command', noSession.text, `mirador settings-link ${unit}`);
      t.excludes('no-session page hides the settings form', noSession.text, 'id="settings-page"');

      // Link can be reopened; both sessions stay valid.
      const reopened = await openLink(link);
      t.eq('link can be reopened within TTL', reopened.status, 303);
      t.eq('first session remains valid after reopening', (await settingsPage(origin, cookie)).status, 200);
      t.eq('reopened session is valid too', (await settingsPage(origin, reopened.cookie)).status, 200);

      // A wrong token is rejected without consuming the active link.
      const wrong = await openLink(`${cleanUrl(origin)}&access=${'0'.repeat(64)}`);
      t.eq('wrong token returns the session-ended page', wrong.status, 404);
      t.includes('wrong token explains the failed link', wrong.text, '设置链接已失效');
      t.includes('wrong token names the run-unit link command', wrong.text, `mirador settings-link ${unit}`);
      t.eq('wrong token does not remove the link file', existsSync(linkFile), true);
      t.eq('active link still opens after a wrong token', (await openLink(link)).status, 303);

      // --- session lock (leave page) ends the session but not the link ---
      await sleep(250);
      const lockResponse = await fetch(`${origin}/settings/lock?__mirador=settings`, {
        method: 'POST',
        headers: { cookie },
      });
      t.eq('settings/lock returns 204', lockResponse.status, 204);
      // The lock schedules removal 300ms later; poll only after that window so
      // the polling GETs do not refresh last_seen and cancel the pending lock.
      await sleep(500);
      const ended = await settingsPage(origin, cookie);
      t.eq('locked session gets the session-ended page', ended.status, 404);
      t.includes('session-ended page explains the invalid link', ended?.text || '', '设置链接已失效');
      t.includes('session-ended page names the run-unit command', ended?.text || '', `mirador settings-link ${unit}`);
      t.includes('session-ended page uses the ended card', ended?.text || '', 'settings-session-ended');
      t.excludes('session-ended page hides the settings form', ended?.text || '', 'id="settings-page"');
      t.eq('session lock keeps the link file', existsSync(linkFile), true);
      const afterLock = await openLink(link);
      t.eq('link still exchanges after a session exit', afterLock.status, 303);
      t.eq('fresh session works after a session exit', (await settingsPage(origin, afterLock.cookie)).status, 200);

      // --- generating a new link replaces the settings process and old sessions ---
      const oldLink = link;
      const oldOrigin = origin;
      const oldCookie = afterLock.cookie;
      const oldHash = recordFile.fields.hash;
      const relinked = runCli(binary, ['settings-link', unit], { MIRADOR_CONFIG_DIR: configDir });
      t.eq('second settings-link exits 0', relinked.status, 0);
      const newLink = parseLinkOutput(relinked.stdout).link;
      const newUrl = new URL(newLink);
      const newOrigin = newUrl.origin;
      const newToken = newUrl.searchParams.get('access');
      t.eq('a new link gets a new token', newToken !== token, true);
      const newRecordFile = await readLinkFile(linkFile);
      t.eq('link file is replaced with the new hash', newRecordFile.fields.hash !== oldHash, true);
      t.eq('link file hash matches the new token', newRecordFile.fields.hash, sha256Hex(newToken));
      const relinkedRecord = await waitForUnitRecord(configDir, unit);
      t.eq('runtime record follows the new settings origin', relinkedRecord.settings_origin, newOrigin);
      const oldLinkStatus = await openLink(oldLink);
      t.eq('old link is no longer exchangeable', oldLinkStatus.status !== 303, true, String(oldLinkStatus.status));
      t.eq(
        'old origin is gone or rejects the old token',
        oldOrigin === newOrigin ? oldLinkStatus.status === 404 : String(oldLinkStatus.status).startsWith('ERR'),
        true,
        String(oldLinkStatus.status),
      );
      const oldCookieStatus = await statusOnly(cleanUrl(newOrigin), { headers: { cookie: oldCookie } });
      t.eq('old session cookie is rejected by the new process', oldCookieStatus, 404);
      const newOpened = await openLink(newLink);
      t.eq('new link opens a new session', newOpened.status, 303);
      const newPage = await settingsPage(newOrigin, newOpened.cookie);
      t.eq('new link session loads the settings page', newPage.status, 200);
      t.eq('new link session shows the run-unit name', /id="settings-unit-name"[^>]*>([^<]*)</.exec(newPage.text)?.[1] || '', unit);

      // --- configuration isolation between two run units ---
      otherServer = await startServer({
        root: ctx.fixtureRoot,
        unitName: 'other-unit',
        configDir,
        noSettings: true,
      });
      const otherLinkRun = runCli(binary, ['settings-link', 'other-unit'], { MIRADOR_CONFIG_DIR: configDir });
      t.eq('settings-link for the second unit exits 0', otherLinkRun.status, 0);
      const otherLink = parseLinkOutput(otherLinkRun.stdout).link;
      const otherUrl = new URL(otherLink);
      const otherOrigin = otherUrl.origin;
      const otherToken = otherUrl.searchParams.get('access');
      t.eq('second unit has its own link file', existsSync(linkFileForUnit(configDir, 'other-unit')), true);
      const unitRecordAfterOther = await readUnitRecord(configDir, unit);
      t.eq('first unit settings origin is unchanged by the second link', unitRecordAfterOther.settings_origin, newOrigin);
      t.eq('second unit record has its own settings origin', (await readUnitRecord(configDir, 'other-unit')).settings_origin, otherOrigin);
      const instances = JSON.parse(runCli(binary, ['instances', '--json'], { MIRADOR_CONFIG_DIR: configDir }).stdout);
      const unitRow = instances.find((row) => row.unit === unit);
      const otherRow = instances.find((row) => row.unit === 'other-unit');
      t.eq('instances marks the first unit settings as running', unitRow?.settings_started, true);
      t.eq('instances marks the second unit settings as running', otherRow?.settings_started, true);
      const crossUnitToOther = await openLink(`${cleanUrl(otherOrigin)}&access=${newToken}`);
      t.eq('first unit token is rejected on the second settings origin', crossUnitToOther.status, 404);
      const crossOtherToUnit = await openLink(`${cleanUrl(newOrigin)}&access=${otherToken}`);
      t.eq('second unit token is rejected on the first settings origin', crossOtherToUnit.status, 404);
      t.eq('cross-token attempts keep the first link usable', (await openLink(newLink)).status, 303);
      t.eq('cross-token attempts keep the second link usable', (await openLink(otherLink)).status, 303);
      await otherServer.stop();
      otherServer = null;

      // --- browser opens the standalone settings page ---
      const browserLink = parseLinkOutput(
        runCli(binary, ['settings-link', unit], { MIRADOR_CONFIG_DIR: configDir }).stdout,
      ).link;
      const browserOrigin = new URL(browserLink).origin;
      await ctx.withPage(async (page) => {
        await page.goto(browserLink);
        t.eq('browser loads the run-unit settings page', await page.waitFor("document.getElementById('settings-page') !== null", 5000), true);
        t.eq('settings island mounts in the browser', await page.waitFor("window.__miradorIslands?.mounted.includes('settings')", 5000), true);
        t.eq('settings island has no errors', await page.evaluate('window.__miradorIslands.errors.length'), 0);
        t.eq('browser lands on the clean settings URL', await page.evaluate('location.search'), '?__mirador=settings');
        t.eq('browser settings page has no site topbar', await page.evaluate("document.querySelector('.topbar') === null"), true);
        t.eq('browser settings page shows the run-unit name', await page.evaluate("document.getElementById('settings-unit-name')?.textContent"), unit);
        t.eq('browser session timer is positive', await page.evaluate("Number(document.getElementById('settings-page')?.dataset.sessionMs || 0) > 0"), true);
        await page.reload();
        t.eq('reload keeps the settings session', await page.waitFor("document.getElementById('settings-page') !== null", 5000), true);
      });

      // --- expired link (edited expiry) is rejected and removed ---
      const expiring = await openLink(browserLink);
      t.eq('fresh link opens before expiry check', expiring.status, 303);
      await writeFile(linkFile, (await readFile(linkFile, 'utf8')).replace(/expires_unix = \d+/, 'expires_unix = 1'));
      const expiredOpen = await openLink(browserLink);
      t.eq('expired link returns the ended page', expiredOpen.status, 404);
      t.includes('expired link explains the invalid link', expiredOpen.text, '设置链接已失效');
      t.includes('expired link names the run-unit command', expiredOpen.text, `mirador settings-link ${unit}`);
      t.eq('expired link file is removed during validation', existsSync(linkFile), false);
      const expiredSession = await settingsPage(browserOrigin, expiring.cookie);
      t.eq('expired link invalidates the existing session', expiredSession.status, 404);

      // Stop the main process; the unit is no longer linkable and settings cleanup runs.
      await server.stop();
      server = null;
      const cleaned = await waitFor(async () => !existsSync(linkFile), { timeout: 5000 });
      t.eq('stopping the main process removes the unit link file', cleaned !== null, true);
      t.eq('stopping the main process clears runtime records', (await readRecords(configDir)).length, 0);
      const afterStop = runCli(binary, ['settings-link', unit], { MIRADOR_CONFIG_DIR: configDir });
      t.eq('settings-link fails for the stopped unit', afterStop.status, 1);
      t.includes('stopped unit error names the missing instance', afterStop.stderr, `找不到运行单元 ${unit} 的运行中实例`);

      // --- TLS settings origin ---
      const tlsConfig = join(temp, 'config-tls');
      const certDir = join(temp, 'tls-certs');
      await mkdir(certDir, { recursive: true });
      const cert = createSelfSignedCert(certDir);
      const tlsUnit = 'tls-unit';
      const tlsPort = await freePort();
      const tlsServer = await startRun(
        binary,
        [
          'run', tlsUnit, '--root', ctx.fixtureRoot, '--host', '127.0.0.1', '--port', String(tlsPort),
          '--tls-cert', cert.cert, '--tls-key', cert.key,
        ],
        { configDir: tlsConfig },
      );
      tlsChildren.push(tlsServer.child);
      const tlsLinkRun = runCli(binary, ['settings-link', tlsUnit], { MIRADOR_CONFIG_DIR: tlsConfig });
      t.eq('settings-link works for a TLS unit', tlsLinkRun.status, 0);
      const tlsLink = parseLinkOutput(tlsLinkRun.stdout).link;
      t.eq('TLS settings link uses https', tlsLink.startsWith('https://127.0.0.1:'), true, tlsLink);
      const tlsOrigin = new URL(tlsLink).origin;
      const tlsOpened = await httpsRequest(tlsLink, { headers: { accept: 'text/html' } });
      t.eq('TLS settings link redirects with 303', tlsOpened.status, 303);
      const tlsSetCookie = String(tlsOpened.headers['set-cookie'] || '');
      t.includes('TLS settings cookie is HttpOnly', tlsSetCookie, 'HttpOnly');
      t.includes('TLS settings cookie is SameSite=Strict', tlsSetCookie, 'SameSite=Strict');
      t.includes('TLS settings cookie is Secure', tlsSetCookie, 'Secure');
      const tlsCookie = tlsSetCookie.split(';')[0];
      const tlsPage = await httpsRequest(cleanUrl(tlsOrigin), {
        headers: { cookie: tlsCookie, accept: 'text/html' },
      });
      t.eq('TLS settings page loads', tlsPage.status, 200);
      t.includes('TLS settings page shows the unit name', tlsPage.body, 'id="settings-unit-name"');
      await stopChild(tlsServer.child);
      await waitFor(async () => (await readRecords(tlsConfig)).length === 0, { timeout: 5000 });
    } finally {
      if (otherServer) await otherServer.stop().catch(() => {});
      if (server) await server.stop().catch(() => {});
      for (const child of tlsChildren) await stopChild(child);
    }
  },
};
