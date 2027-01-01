import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createSelfSignedCert, startServer } from '../../support/harness.mjs';
import {
  instanceLockPath,
  runtimeLockDir,
  restartRequestPath,
  settingsProcessLockPath,
  settingsReadyPath,
  settingsStopPath,
  settingsUnitKey,
} from '../../support/runtime-contract.mjs';
import {
  cleanUrl,
  existsSync,
  linkFileForUnit,
  openLink,
  parseLinkOutput,
  postSettings,
  readFile,
  readLinkFile,
  readUnitRecord,
  realpath,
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
  holdFlock,
  nonLoopbackIPv4s,
  releaseFlock,
  readRecords,
  spawnCli,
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

      // Missing and invalid unit names fail with the new copy; a configured
      // stopped unit opens an edit-only settings page.
      const missing = runCli(binary, ['settings-link', 'nosuch'], { MIRADOR_CONFIG_DIR: configDir });
      t.eq('settings-link fails for missing unit', missing.status, 1);
      t.includes('settings-link error for missing unit', missing.stderr, '找不到运行单元 nosuch；可先运行 mirador run nosuch 创建');
      const invalidName = runCli(binary, ['settings-link', 'bad name'], { MIRADOR_CONFIG_DIR: configDir });
      t.eq('settings-link fails for invalid unit name', invalidName.status, 1);
      t.includes('settings-link error for invalid unit name', invalidName.stderr, '运行单元名只能包含字母、数字');

      const stoppedUnit = 'stopped';
      await mkdir(join(configDir, 'instances', stoppedUnit), { recursive: true });
      await writeFile(
        join(configDir, 'instances', stoppedUnit, 'settings.toml'),
        `host = "127.0.0.1"\nport = 8000\n\n[roots]\ndefault = ${JSON.stringify(ctx.fixtureRoot)}\n`,
      );
      const stoppedLinkRun = runCli(binary, ['settings-link', stoppedUnit, '--json'], { MIRADOR_CONFIG_DIR: configDir });
      t.eq('settings-link opens a configured stopped unit', stoppedLinkRun.status, 0, stoppedLinkRun.stderr);
      const stoppedLink = parseLinkOutput(stoppedLinkRun.stdout).link;
      const stoppedOpened = await openLink(stoppedLink);
      t.eq('stopped unit settings link redirects with 303', stoppedOpened.status, 303);
      const stoppedPage = await settingsPage(new URL(stoppedLink).origin, stoppedOpened.cookie);
      t.eq('stopped unit settings page loads', stoppedPage.status, 200);
      t.includes('stopped unit page shows the red stopped state', stoppedPage.text, 'class="settings-config-status is-stopped"');
      t.includes('stopped unit page shows 未运行', stoppedPage.text, '>未运行<');
      t.includes('stopped unit page still shows the saved root with copy', stoppedPage.text, 'id="settings-running-root"');
      t.includes('stopped unit page keeps the root copy button', stoppedPage.text, 'data-copy-config="#settings-running-root"');
      t.excludes('stopped unit page omits the restart button', stoppedPage.text, 'value="restart">保存并重启<');
      t.includes('stopped unit page keeps the save button', stoppedPage.text, 'value="save">保存<');
      t.excludes('stopped unit page omits the listener status line', stoppedPage.text, '当前监听');
      await writeFile(settingsStopPath(configDir, settingsUnitKey(stoppedUnit)), '');
      await waitFor(async () => !existsSync(settingsProcessLockPath(configDir, settingsUnitKey(stoppedUnit))), { timeout: 5000 });

      // --- link output, TTL and hash persistence ---
      const linkRun = runCli(binary, ['settings-link', unit, '--json'], { MIRADOR_CONFIG_DIR: configDir });
      t.eq('settings-link exits 0 for a live unit', linkRun.status, 0);
      const { link, expiresUnix, expiresLabel } = parseLinkOutput(linkRun.stdout);
      t.eq('settings-link prints a loopback link with a 64-hex token', LINK_PATTERN.test(link), true, link);
      const linkUrl = new URL(link);
      const origin = linkUrl.origin;
      const token = linkUrl.searchParams.get('access');
      t.eq('link origin is loopback with an ephemeral port', linkUrl.hostname === '127.0.0.1' && Number(linkUrl.port) > 0, true);
      t.eq('link carries the settings marker', linkUrl.searchParams.get('__mirador'), 'settings');
      const parseNow = Math.floor(Date.now() / 1000);
      t.eq(
        'settings-link JSON reports a local expiry label',
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(expiresLabel),
        true,
        expiresLabel,
      );
      t.eq(
        'settings-link JSON expires_unix is about ten minutes away',
        expiresUnix > parseNow + 590 && expiresUnix <= parseNow + 602,
        true,
        String(expiresUnix),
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
      t.eq('link exchange sets Referrer-Policy to no-referrer', opened.headers.get('referrer-policy'), 'no-referrer');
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
      const relinked = runCli(binary, ['settings-link', unit, '--json'], { MIRADOR_CONFIG_DIR: configDir });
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
      const otherLinkRun = runCli(binary, ['settings-link', 'other-unit', '--json'], { MIRADOR_CONFIG_DIR: configDir });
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
        runCli(binary, ['settings-link', unit, '--json'], { MIRADOR_CONFIG_DIR: configDir }).stdout,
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

      // Stop the main process: the unit-scoped settings page stays alive and
      // reports 未运行 on the next render; the link remains valid until its
      // expiry/stop file. A fresh settings-link works for the stopped unit.
      const oldLiveCode = (await waitForUnitRecord(configDir, unit)).code;
      const stoppedServer = server;
      await stoppedServer.stop({ keepSettings: true });
      server = null;
      const recordsGone = await waitFor(async () => (await readRecords(configDir)).length === 0, { timeout: 5000 });
      t.eq('stopping the main process clears runtime records', recordsGone !== null, true);
      const afterStopLinkRun = runCli(binary, ['settings-link', unit, '--json'], { MIRADOR_CONFIG_DIR: configDir });
      t.eq('settings-link works for the stopped unit after main exit', afterStopLinkRun.status, 0, afterStopLinkRun.stderr);
      const afterStopLink = parseLinkOutput(afterStopLinkRun.stdout).link;
      const afterStopOrigin = new URL(afterStopLink).origin;
      const afterStopOpened = await openLink(afterStopLink);
      t.eq('stopped unit settings link redirects with 303', afterStopOpened.status, 303);
      const stoppedAfterMain = await settingsPage(afterStopOrigin, afterStopOpened.cookie);
      t.eq('stopped unit settings page loads after main exit', stoppedAfterMain.status, 200);
      t.includes('stopped unit page shows the red dot state', stoppedAfterMain.text, 'class="settings-config-status is-stopped"');
      t.includes('stopped unit page shows 未运行', stoppedAfterMain.text, '>未运行<');
      t.includes('stopped unit page keeps the saved root copy row', stoppedAfterMain.text, 'data-copy-config="#settings-running-root"');
      t.excludes('stopped unit page omits 保存并重启', stoppedAfterMain.text, 'value="restart">保存并重启<');
      t.excludes('stopped unit page omits the listener status line', stoppedAfterMain.text, '当前监听');
      t.eq('stopped settings page writes no runtime record', (await readRecords(configDir)).length, 0);

      // Stopped page saves work repeatedly (same save-only behavior as before).
      let stoppedFormHtml = stoppedAfterMain.text;
      for (const [preview, expected] of [['31', '31M'], ['32', '32M']]) {
        const saveReply = await postSettings(afterStopOrigin, afterStopOpened.cookie, stoppedFormHtml, { action: 'save', max_preview_value: preview });
        t.eq(`stopped page save ${preview} redirects`, saveReply.status, 303, saveReply.text);
        t.includes(`stopped page save ${preview} writes settings`, await readFile(join(configDir, 'instances', unit, 'settings.toml'), 'utf8'), `max_preview = "${expected}"`);
        const savedPage = await settingsPage(afterStopOrigin, afterStopOpened.cookie);
        t.includes(`stopped page stays stopped after save ${preview}`, savedPage.text, 'class="settings-config-status is-stopped"');
        stoppedFormHtml = savedPage.text;
      }

      // Starting the unit manually makes the next refresh render the running
      // state on the same settings origin/session (file + live status).
      const startedPort = await freePort();
      const restartedChild = await startRun(
        binary,
        ['run', unit, '--root', ctx.fixtureRoot, '--host', '127.0.0.1', '--port', String(startedPort)],
        { configDir },
      );
      tlsChildren.push(restartedChild.child);
      const restartedRecord = await waitForUnitRecord(configDir, unit);
      const resumedPage = await settingsPage(afterStopOrigin, afterStopOpened.cookie);
      t.eq('refresh after manual start keeps the same settings page reachable', resumedPage.status, 200);
      t.includes('refresh after manual start shows 运行中', resumedPage.text, 'id="settings-running-status">运行中<');
      t.includes('refresh after manual start shows 保存并重启', resumedPage.text, 'value="restart">保存并重启<');
      t.includes('refresh after manual start keeps the saved root copy row', resumedPage.text, 'data-copy-config="#settings-running-root"');
      const resumedRestartCode = /name="restart_code" value="([^"]*)"/.exec(resumedPage.text)?.[1] || '';
      t.eq('refreshed page targets the currently live code', resumedRestartCode, restartedRecord.code);
      // The settings origin published while the unit was stopped becomes
      // visible in instances as soon as the main instance exists; no new link
      // or restart is needed.
      const resumedRows = JSON.parse(runCli(binary, ['instances', '--json'], { MIRADOR_CONFIG_DIR: configDir }).stdout);
      const resumedRow = resumedRows.find((row) => row.unit === unit);
      t.eq('instances reports the stopped-state settings origin after manual start', resumedRow?.settings_started, true);
      t.eq('instances settings_origin matches the running settings process', resumedRow?.settings_origin, afterStopOrigin);
      t.eq('instances settings_port matches the running settings process', resumedRow?.settings_port, Number(new URL(afterStopOrigin).port));
      t.eq('instances row carries the new live code', resumedRow?.code, restartedRecord.code);

      // Stale 保存并重启 from the pre-stop running page: the config is saved,
      // no restart request is written for the newly started instance, and the
      // old page follows the normal end-of-restart flow.
      const staleReply = await postSettings(afterStopOrigin, afterStopOpened.cookie, resumedPage.text, { action: 'restart', restart_code: oldLiveCode, max_preview_value: '35' });
      t.eq('stale save-and-restart redirects after saving', staleReply.status, 303, staleReply.text);
      t.includes('stale save-and-restart saves the config', await readFile(join(configDir, 'instances', unit, 'settings.toml'), 'utf8'), 'max_preview = "35M"');
      t.eq('stale save-and-restart leaves the new instance running with its own code', (await readUnitRecord(configDir, unit))?.code, restartedRecord.code);
      t.eq('stale save-and-restart writes no restart request for the new instance', existsSync(restartRequestPath(configDir, restartedRecord.code)), false);
      t.eq('new instance still serves after the stale restart submit', (await fetch(`http://127.0.0.1:${startedPort}/`)).status, 200);
      const staleSettingsGone = await waitFor(async () => !existsSync(settingsProcessLockPath(configDir, settingsUnitKey(unit))), { timeout: 5000 });
      t.eq('stale save-and-restart ends the old settings page as usual', staleSettingsGone !== null, true);
      t.eq('stale save-and-restart revokes the old link file', existsSync(linkFileForUnit(configDir, unit)), false);
      await stopChild(restartedChild.child);
      await stoppedServer.stopSettings();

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
      const tlsLinkRun = runCli(binary, ['settings-link', tlsUnit, '--json'], { MIRADOR_CONFIG_DIR: tlsConfig });
      t.eq('settings-link works for a TLS unit', tlsLinkRun.status, 0);
      const tlsLink = parseLinkOutput(tlsLinkRun.stdout).link;
      t.eq('TLS unit settings link stays loopback HTTP', tlsLink.startsWith('http://127.0.0.1:'), true, tlsLink);
      const tlsOrigin = new URL(tlsLink).origin;
      const tlsOpened = await openLink(tlsLink);
      t.eq('TLS unit settings link redirects with 303', tlsOpened.status, 303);
      for (const part of ['Path=/settings', 'HttpOnly', 'SameSite=Strict']) {
        t.includes(`TLS unit settings cookie contains ${part}`, tlsOpened.setCookie, part);
      }
      t.eq('TLS unit settings cookie is not Secure on the HTTP loopback origin', tlsOpened.setCookie.includes('Secure'), false);
      const tlsPage = await settingsPage(tlsOrigin, tlsOpened.cookie);
      t.eq('TLS unit settings page loads over HTTP', tlsPage.status, 200);
      t.includes('TLS unit settings page shows the unit name', tlsPage.text, 'id="settings-unit-name"');
      t.excludes('TLS unit settings page omits the listener status line', tlsPage.text, '当前监听');
      t.includes('TLS unit settings page keeps the saved TLS cert path', tlsPage.text, 'name="tls_cert_path"');
      await stopChild(tlsServer.child);
      await waitFor(async () => (await readRecords(tlsConfig)).length === 0, { timeout: 5000 });
      // The TLS run unit was started as a raw child; the settings page stays
      // alive after its main process exits, so stop it explicitly.
      await writeFile(settingsStopPath(tlsConfig, settingsUnitKey(tlsUnit)), '');
      await waitFor(
        async () => !existsSync(settingsProcessLockPath(tlsConfig, settingsUnitKey(tlsUnit))),
        { timeout: 5000 },
      );

      // --- LAN settings page: --host 0.0.0.0 and an explicit local IPv4 ---
      const lanConfig = join(temp, 'config-lan');
      const lanUnit = 'lan-unit';
      const lanServer = await startServer({
        root: ctx.fixtureRoot,
        unitName: lanUnit,
        configDir: lanConfig,
        noSettings: true,
      });
      try {
        const lanIPv4s = nonLoopbackIPv4s();
        t.eq('test host has a non-loopback IPv4 for settings-link', lanIPv4s.length > 0, true, JSON.stringify(lanIPv4s));
        const lanRun = runCli(binary, ['settings-link', lanUnit, '--host', '0.0.0.0', '--json'], { MIRADOR_CONFIG_DIR: lanConfig });
        t.eq('settings-link --host 0.0.0.0 exits 0', lanRun.status, 0, lanRun.stderr);
        const lan = parseLinkOutput(lanRun.stdout);
        const lanUrl = new URL(lan.link);
        t.eq(
          'LAN settings link uses a local non-loopback IPv4 over HTTP',
          [lanIPv4s.includes(lanUrl.hostname), Number(lanUrl.port) > 0, lanUrl.protocol],
          [true, true, 'http:'],
          lan.link,
        );
        t.excludes('LAN settings link does not expose the wildcard', lan.link, '0.0.0.0');
        t.includes('LAN settings link carries the settings marker', lan.link, '__mirador=settings');
        t.includes(
          'LAN settings link prints the network warning',
          lanRun.stderr,
          'warning: settings page is reachable from the network over plain HTTP; anyone with the link can change settings; use --host 127.0.0.1 for local-only access',
        );
        const lanRecord = await waitForUnitRecord(lanConfig, lanUnit);
        t.eq('LAN settings runtime record uses the IPv4 origin', lanRecord.settings_origin, lanUrl.origin);
        const lanInstances = JSON.parse(
          runCli(binary, ['instances', '--json'], { MIRADOR_CONFIG_DIR: lanConfig }).stdout,
        );
        t.eq(
          'instances settings address uses the IPv4 origin',
          lanInstances.find((row) => row.unit === lanUnit)?.settings_origin,
          lanUrl.origin,
        );
        const lanOpened = await openLink(lan.link);
        t.eq('LAN settings link exchanges a session over IPv4', lanOpened.status, 303);
        for (const part of ['Path=/settings', 'HttpOnly', 'SameSite=Strict']) {
          t.includes(`LAN settings cookie contains ${part}`, lanOpened.setCookie, part);
        }
        t.eq('LAN settings cookie is not Secure over LAN HTTP', lanOpened.setCookie.includes('Secure'), false);
        const lanPage = await settingsPage(lanUrl.origin, lanOpened.cookie);
        t.eq('LAN settings page loads over IPv4', lanPage.status, 200);
        t.includes('LAN settings page shows the run unit', lanPage.text, 'id="settings-unit-name"');
        t.eq('LAN settings page does not serve root files', await statusOnly(`${lanUrl.origin}/hello.md`), 404);

        const pinned = lanIPv4s[0];
        const pinnedRun = runCli(binary, ['settings-link', lanUnit, '--host', pinned, '--json'], { MIRADOR_CONFIG_DIR: lanConfig });
        t.eq('settings-link accepts a specific local IPv4', pinnedRun.status, 0, pinnedRun.stderr);
        const pinnedUrl = new URL(parseLinkOutput(pinnedRun.stdout).link);
        t.eq('specific IPv4 is printed as-is', [pinnedUrl.hostname, pinnedUrl.protocol], [pinned, 'http:']);
        t.eq('specific IPv4 link opens a session', (await openLink(pinnedUrl.href)).status, 303);
        t.includes(
          'specific IPv4 settings link warns when network exposed',
          pinnedRun.stderr,
          'warning: settings page is reachable from the network over plain HTTP',
        );

        const badRun = runCli(binary, ['settings-link', lanUnit, '--host', '192.0.2.123'], { MIRADOR_CONFIG_DIR: lanConfig });
        t.eq('unassigned settings bind address fails', badRun.status, 1);
        t.includes('unassigned settings bind error', badRun.stderr, '无法启动设置页');
      } finally {
        await lanServer.stop();
      }

      // --- waiting: an existing settings process keeps its lock, then exits ---
      const blockedConfig = join(temp, 'config-blocked');
      const blockedServer = await startServer({
        root: ctx.fixtureRoot,
        unitName: 'blocked',
        configDir: blockedConfig,
        noSettings: true,
      });
      try {
        const blockedRecord = await waitForUnitRecord(blockedConfig, 'blocked');
        const fakeSettingsLock = settingsProcessLockPath(blockedConfig, blockedRecord.code);
        await mkdir(runtimeLockDir(blockedConfig), { recursive: true });
        await writeFile(fakeSettingsLock, '');
        const holder = await holdFlock(fakeSettingsLock);
        try {
          const blockedLink = spawnCli(binary, ['settings-link', 'blocked', '--json'], { configDir: blockedConfig });
          let exited = null;
          blockedLink.child.once('exit', (code, signal) => {
            exited = { code, signal };
          });
          await sleep(350);
          t.eq(
            'settings-link keeps waiting while the old settings process holds its lock',
            [exited, existsSync(linkFileForUnit(blockedConfig, 'blocked'))],
            [null, false],
          );
          await releaseFlock(holder);
          const finished = await waitFor(() => exited, { timeout: 8000 });
          t.eq(
            'settings-link succeeds once the old settings process exits',
            [Boolean(finished), finished?.code],
            [true, 0],
          );
          t.eq(
            'waiting settings-link reports no timeout copy',
            blockedLink.err().includes('旧设置页进程未能及时退出'),
            false,
          );
          t.eq(
            'linked unit gets a settings link after the old process exits',
            existsSync(linkFileForUnit(blockedConfig, 'blocked')),
            true,
          );
          await writeFile(settingsStopPath(blockedConfig, settingsUnitKey('blocked')), '').catch(() => {});
          await waitFor(
            async () => !existsSync(settingsProcessLockPath(blockedConfig, settingsUnitKey('blocked'))),
            { timeout: 5000 },
          );
        } finally {
          await releaseFlock(holder).catch(() => {});
        }
      } finally {
        await blockedServer.stop();
      }

      // --- failure: the settings process reports a startup error through the ready file ---
      // A live record without the required `effective` snapshot makes the
      // settings process fail inside prepare_settings_run, which publishes
      // `ERROR:<message>` through the atomic ready file.
      const errorConfig = join(temp, 'config-ready-error');
      const errorUnit = 'broken-unit';
      const errorUnitDir = join(errorConfig, 'instances', errorUnit);
      await mkdir(errorUnitDir, { recursive: true });
      const errorLegacyText = `root = ${JSON.stringify(ctx.fixtureRoot)}\n`;
      await writeFile(join(errorUnitDir, 'settings.toml'), errorLegacyText);
      const errorKey = settingsUnitKey(errorUnit);
      const errorLink = runCli(binary, ['settings-link', errorUnit, '--json'], { MIRADOR_CONFIG_DIR: errorConfig });
      t.eq('settings-link fails when the stopped config is invalid', errorLink.status, 1);
      t.includes(
        'stopped config ERROR text is surfaced by settings-link',
        errorLink.stderr,
        '无法启动设置页：运行单元配置仍是旧格式（root 字段）',
      );
      t.eq('stopped config ERROR leaves no link file', existsSync(linkFileForUnit(errorConfig, errorUnit)), false);
      t.eq('stopped config ERROR leaves settings untouched', await readFile(join(errorUnitDir, 'settings.toml'), 'utf8'), errorLegacyText);
      t.eq('stopped config ERROR cleans the ready file', existsSync(settingsReadyPath(errorConfig, errorKey)), false);
      t.eq(
        'stopped config ERROR removes the settings process lock',
        existsSync(settingsProcessLockPath(errorConfig, errorKey)),
        false,
      );

      // --- failure: the settings process exits before publishing a ready file ---
      // Blocking the ready path with a directory makes the child fail after
      // link generation and before serving; the launcher must surface the
      // child exit instead of hanging or printing a link.
      const earlyConfig = join(temp, 'config-early-exit');
      const earlyServer = await startServer({
        root: ctx.fixtureRoot,
        unitName: 'early',
        configDir: earlyConfig,
        noSettings: true,
      });
      try {
        const earlyRecord = await waitForUnitRecord(earlyConfig, 'early');
        const earlyKey = settingsUnitKey('early');
        await mkdir(settingsReadyPath(earlyConfig, earlyKey));
        const earlyLink = runCli(binary, ['settings-link', 'early'], { MIRADOR_CONFIG_DIR: earlyConfig });
        t.eq('settings-link fails when the settings process exits early', earlyLink.status, 1);
        t.includes(
          'early settings-process exit is reported instead of hanging',
          earlyLink.stderr,
          '设置页进程已退出（exit status: 1）',
        );
        t.eq(
          'early settings-process exit removes its process lock',
          existsSync(settingsProcessLockPath(earlyConfig, earlyKey)),
          false,
        );
        const earlyRecordAfter = await readUnitRecord(earlyConfig, 'early');
        t.eq(
          'early settings-process exit leaves no link file',
          existsSync(linkFileForUnit(earlyConfig, 'early')),
          false,
        );
        t.eq(
          'early settings-process exit leaves no ready temp file',
          existsSync(join(earlyConfig, 'run', `${earlyKey}.settings.toml.tmp`)),
          false,
        );
        t.eq(
          'early settings-process exit clears the recorded settings origin',
          [earlyRecordAfter?.settings_origin, earlyRecordAfter?.settings_port ?? null],
          ['', null],
        );
        const earlyInstances = JSON.parse(
          runCli(binary, ['instances', '--json'], { MIRADOR_CONFIG_DIR: earlyConfig }).stdout,
        );
        t.eq(
          'instances reports settings not started after an early exit',
          earlyInstances.find((row) => row.unit === 'early')?.settings_started,
          false,
        );
      } finally {
        await earlyServer.stop();
      }
    } finally {
      if (otherServer) await otherServer.stop().catch(() => {});
      if (server) await server.stop().catch(() => {});
      for (const child of tlsChildren) await stopChild(child);
    }
  },
};
