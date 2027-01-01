import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startServer } from '../../support/harness.mjs';
import {
  GLOBAL_SETTINGS_CODE,
  globalSettingsProcessLockPath,
  globalSettingsStopPath,
  settingsReadyPath,
} from '../../support/runtime-contract.mjs';
import {
  cleanUrl,
  existsSync,
  globalLinkFile,
  openLink,
  parseLinkOutput,
  readFile,
  readLinkFile,
  runCli,
  settingsPage,
  settingsPing,
  sha256Hex,
  statusOnly,
  waitFor,
} from './_ops-helpers.mjs';
import { nonLoopbackIPv4s, readRecords, stat } from './_runtime-helpers.mjs';

const GLOBAL_LINK_PATTERN = /^http:\/\/127\.0\.0\.1:\d+\/settings\?__mirador=settings&access=[0-9a-f]{64}$/;

export const feature = {
  id: 'RUN-08',
  title: 'settings-link --global 与全局设置进程',
  async run(t, ctx) {
    const binary = ctx.binary;
    const temp = ctx.fixtureTempDir;
    const configDir = join(temp, 'config');
    await mkdir(configDir, { recursive: true });
    const env = { MIRADOR_CONFIG_DIR: configDir };
    const linkFile = globalLinkFile(configDir);
    const stopFile = globalSettingsStopPath(configDir);
    const processLock = globalSettingsProcessLockPath(configDir);
    let unitServer;
    try {
      // --- argument rules happen before creating anything ---
      for (const [args, expected] of [
        [['settings-link'], '请提供运行单元名，或使用 --global'],
        [['settings-link', 'some-unit', '--global'], 'settings-link --global 不接受运行单元名'],
        [['settings-link', '--global', 'some-unit'], 'settings-link --global 不接受运行单元名'],
      ]) {
        const rejected = runCli(binary, args, env);
        t.eq(`invalid global invocation fails: ${args.join(' ')}`, rejected.status, 1);
        t.includes(`invalid global invocation explains: ${args.join(' ')}`, rejected.stderr, expected);
        t.eq(`invalid global invocation creates no link: ${args.join(' ')}`, existsSync(linkFile), false);
        t.eq(`invalid global invocation creates no global dir: ${args.join(' ')}`, existsSync(join(configDir, 'global-settings')), false);
      }

      // --- global link does not need a run unit ---
      const linkRun = runCli(binary, ['settings-link', '--global', '--json'], env);
      t.eq('global settings-link exits 0 without any run unit', linkRun.status, 0);
      const { link, expiresUnix, expiresLabel } = parseLinkOutput(linkRun.stdout);
      t.eq('global settings-link prints a 64-hex loopback link', GLOBAL_LINK_PATTERN.test(link), true, link);
      const url = new URL(link);
      const origin = url.origin;
      const token = url.searchParams.get('access');
      const parseNow = Math.floor(Date.now() / 1000);
      t.eq(
        'global link JSON reports a local expiry label',
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(expiresLabel),
        true,
        expiresLabel,
      );
      t.eq(
        'global link JSON expires_unix is about ten minutes away',
        expiresUnix > parseNow + 590 && expiresUnix <= parseNow + 602,
        true,
        String(expiresUnix),
      );
      const linkRecord = await readLinkFile(linkFile);
      t.eq('global link file stores the token hash', linkRecord.fields.hash, sha256Hex(token));
      t.eq('global link file does not store the raw token', linkRecord.text.includes(token), false);
      const now = Math.floor(Date.now() / 1000);
      t.eq(
        'global link expires in about ten minutes',
        linkRecord.fields.expires_unix > now + 590 && linkRecord.fields.expires_unix <= now + 602,
        true,
      );
      if (process.platform !== 'win32') {
        t.eq('global link file is owner-only (0600)', (await stat(linkFile)).mode & 0o777, 0o600);
      }

      // Global settings process is not a run unit: no record, no instances row.
      t.eq('global settings writes no runtime record', (await readRecords(configDir)).length, 0);
      const runEntries = await readdir(join(configDir, 'run'));
      t.eq(
        'global settings process writes no runtime toml',
        runEntries.some((name) => name.endsWith('.toml')),
        false,
      );
      const emptyJson = runCli(binary, ['instances', '--json'], env);
      t.eq('instances --json does not list global settings', JSON.parse(emptyJson.stdout), []);
      const emptyTsv = runCli(binary, ['instances'], env);
      t.eq('instances TSV stays empty while global runs', emptyTsv.stdout, '没有正在运行的 mirador 实例\n');
      t.eq('global process holds its own process lock', existsSync(processLock), true);

      // --- global link exchange, cookie and standalone page ---
      const opened = await openLink(link);
      t.eq('global link redirects with 303', opened.status, 303);
      t.eq('global link redirects to the clean URL', opened.location, '/settings?__mirador=settings');
      t.eq('global link exchange sets no-referrer', opened.headers.get('referrer-policy'), 'no-referrer');
      t.eq('global session cookie uses the settings session name', opened.setCookie.startsWith('mirador_settings_session_'), true);
      for (const part of ['Path=/settings', 'HttpOnly', 'SameSite=Strict']) {
        t.includes(`global session cookie contains ${part}`, opened.setCookie, part);
      }
      t.eq('global session cookie has no Max-Age', opened.setCookie.includes('Max-Age'), false);
      t.eq('global session cookie is not Secure over plain HTTP', opened.setCookie.includes('Secure'), false);
      const cookie = opened.cookie;
      const page = await settingsPage(origin, cookie);
      t.eq('global settings page loads', page.status, 200);
      for (const expected of [
        '<h1>全局设置</h1>',
        'data-islands="settings"',
        'id="settings-page"',
        'id="global-settings-form"',
        'settings-config-banner',
        'name="formatter_path_biome"',
        'name="format_max_upload_bytes_value"',
        'name="plugins_revision"',
        'id="settings-confirm-dialog"',
        '保存不影响正在运行的实例，重启后生效。',
      ]) {
        t.includes(`global page contains ${expected}`, page.text, expected);
      }
      for (const forbidden of [
        'name="settings_revision"',
        'name="max_preview"',
        'id="settings-unit-name"',
        'id="settings-trust-list"',
        'name="trust_root_0"',
        'name="trust_trusted_0"',
        'name="trust_security_0"',
        'name="trust_revision"',
        'Trust 与安全级别',
        '插件提供者',
        'plugin-provider-list',
        'class="topbar"',
        'id="nav-panel"',
      ]) {
        t.excludes(`global page omits ${forbidden}`, page.text, forbidden);
      }
      t.includes('global page gives revisions', page.text, 'name="plugins_revision" value="');
      t.eq('global settings never writes a trust config', existsSync(join(configDir, 'trust.toml')), false);
      t.includes('global page CSP blocks framing', page.headers.get('content-security-policy') || '', "frame-ancestors 'none'");
      t.eq('global page X-Frame-Options is DENY', page.headers.get('x-frame-options'), 'DENY');
      t.eq('global page referrer policy is same-origin', page.headers.get('referrer-policy'), 'same-origin');
      t.eq('global page ping is ok', (await settingsPing(origin, cookie)).text, 'ok');
      t.eq('global page ping without a session is 404', (await settingsPing(origin)).status, 404);

      const wrongToken = await openLink(`${cleanUrl(origin)}&access=${'0'.repeat(64)}`);
      t.eq('wrong global token returns the ended page', wrongToken.status, 404);
      t.includes('wrong global token names --global', wrongToken.text, 'mirador settings-link --global');
      const noSession = await settingsPage(origin);
      t.eq('global page without a session returns the ended page', noSession.status, 404);
      t.includes('no-session global page names --global', noSession.text, 'mirador settings-link --global');
      t.excludes('no-session global page hides the form', noSession.text, 'id="settings-page"');
      t.eq('global settings origin does not serve root files', await statusOnly(`${origin}/hello.md`), 404);

      // --- browser opens the global settings page ---
      await ctx.withPage(async (browserPage) => {
        await browserPage.goto(link);
        t.eq('browser loads the global settings page', await browserPage.waitFor("document.getElementById('settings-page') !== null", 5000), true);
        t.eq('global settings island mounts', await browserPage.waitFor("window.__miradorIslands?.mounted.includes('settings')", 5000), true);
        t.eq('global settings island has no errors', await browserPage.evaluate('window.__miradorIslands.errors.length'), 0);
        t.eq('browser global page has the global heading', await browserPage.evaluate("document.querySelector('h1')?.textContent"), '全局设置');
        t.eq('browser global page has no site topbar', await browserPage.evaluate("document.querySelector('.topbar') === null"), true);
        t.eq('browser global page lands on the clean URL', await browserPage.evaluate('location.search'), '?__mirador=settings');
      });

      // --- regenerating the global link replaces the old process/link/session ---
      const oldLink = link;
      const oldOrigin = origin;
      const oldCookie = cookie;
      const oldHash = linkRecord.fields.hash;
      const relinkRun = runCli(binary, ['settings-link', '--global', '--json'], env);
      t.eq('second global settings-link exits 0', relinkRun.status, 0);
      const newLink = parseLinkOutput(relinkRun.stdout).link;
      const newUrl = new URL(newLink);
      const newOrigin = newUrl.origin;
      const newToken = newUrl.searchParams.get('access');
      t.eq('new global link gets a new token', newToken !== token, true);
      const newLinkRecord = await readLinkFile(linkFile);
      t.eq('global link file is updated with the new hash', newLinkRecord.fields.hash !== oldHash, true);
      t.eq('global link file hash matches the new token', newLinkRecord.fields.hash, sha256Hex(newToken));
      const oldLinkOpen = await openLink(oldLink);
      t.eq('old global link is no longer exchangeable', oldLinkOpen.status !== 303, true, String(oldLinkOpen.status));
      t.eq(
        'old global origin is gone or rejects the token',
        oldOrigin === newOrigin ? oldLinkOpen.status === 404 : String(oldLinkOpen.status).startsWith('ERR'),
        true,
        String(oldLinkOpen.status),
      );
      const oldCookieStatus = await statusOnly(cleanUrl(newOrigin), { headers: { cookie: oldCookie } });
      t.eq('old global session cookie is rejected by the new process', oldCookieStatus, 404);
      const newOpened = await openLink(newLink);
      t.eq('new global link opens a session', newOpened.status, 303);
      const newPage = await settingsPage(newOrigin, newOpened.cookie);
      t.eq('new global link loads the global page', newPage.status, 200);
      t.includes('new global page keeps the global heading', newPage.text, '<h1>全局设置</h1>');

      // --- isolation from a live run unit in the same config dir ---
      unitServer = await startServer({
        root: ctx.fixtureRoot,
        unitName: 'unit-a',
        configDir,
        noSettings: true,
      });
      const unitLinkRun = runCli(binary, ['settings-link', 'unit-a', '--json'], env);
      t.eq('unit settings-link works alongside the global process', unitLinkRun.status, 0);
      const unitLink = parseLinkOutput(unitLinkRun.stdout).link;
      const unitOrigin = new URL(unitLink).origin;
      const unitToken = new URL(unitLink).searchParams.get('access');
      t.eq('unit and global settings origins are distinct', unitOrigin !== newOrigin, true);
      const instances = JSON.parse(runCli(binary, ['instances', '--json'], env).stdout);
      t.eq('instances lists only the run unit while global runs', instances.map((row) => row.unit), ['unit-a']);
      t.eq('global settings process stays out of the instances record', (await readRecords(configDir)).length, 1);
      const unitOnGlobal = await openLink(`${cleanUrl(newOrigin)}&access=${unitToken}`);
      t.eq('unit token is rejected on the global origin', unitOnGlobal.status, 404);
      const globalOnUnit = await openLink(`${cleanUrl(unitOrigin)}&access=${newToken}`);
      t.eq('global token is rejected on the unit origin', globalOnUnit.status, 404);
      t.eq('unit link still works after cross-token attempts', (await openLink(unitLink)).status, 303);
      t.eq('global link still works after cross-token attempts', (await openLink(newLink)).status, 303);
      await unitServer.stop();
      unitServer = null;
      t.eq(
        'stopping the run unit leaves the global settings process running',
        (await openLink(newLink)).status,
        303,
      );

      // --- stop file ends the global process and cleans up ---
      await writeFile(stopFile, '');
      const stopped = await waitFor(async () => {
        const status = await statusOnly(cleanUrl(newOrigin));
        return String(status).startsWith('ERR') ? status : null;
      }, { timeout: 6000 });
      t.eq('global settings process exits after the stop file', stopped !== null, true);
      const linkCleaned = await waitFor(async () => !existsSync(linkFile), { timeout: 3000 });
      t.eq('global link file is removed on stop', linkCleaned !== null, true);
      const stopFileCleaned = await waitFor(async () => !existsSync(stopFile), { timeout: 3000 });
      t.eq('global stop file is removed on stop', stopFileCleaned !== null, true);
      const lockCleaned = await waitFor(async () => !existsSync(processLock), { timeout: 3000 });
      t.eq('global process lock is removed on stop', lockCleaned !== null, true);
      t.eq('stopped global link cannot be opened', (await openLink(newLink)).status !== 303, true);
      t.eq('instances stays empty after global stops', JSON.parse(runCli(binary, ['instances', '--json'], env).stdout), []);

      // --- expired global link is rejected and removed; the session dies with it ---
      const expiryRun = runCli(binary, ['settings-link', '--global', '--json'], env);
      t.eq('global settings-link starts a fresh process for the expiry check', expiryRun.status, 0);
      const expiryLink = parseLinkOutput(expiryRun.stdout).link;
      const expiryOrigin = new URL(expiryLink).origin;
      const expiryOpened = await openLink(expiryLink);
      t.eq('fresh global link opens a session before expiry', expiryOpened.status, 303);
      await writeFile(linkFile, (await readFile(linkFile, 'utf8')).replace(/expires_unix = \d+/, 'expires_unix = 1'));
      const expiredOpen = await openLink(expiryLink);
      t.eq('expired global link returns the ended page', expiredOpen.status, 404);
      t.includes('expired global link explains the invalid link', expiredOpen.text, '设置链接已失效');
      t.includes('expired global link names --global', expiredOpen.text, 'mirador settings-link --global');
      t.eq('expired global link file is removed during validation', existsSync(linkFile), false);
      const expiredSession = await settingsPage(expiryOrigin, expiryOpened.cookie);
      t.eq('expired global link invalidates the existing session', expiredSession.status, 404);
      await writeFile(stopFile, '');
      const expiryStopped = await waitFor(
        async () => String(await statusOnly(cleanUrl(expiryOrigin))).startsWith('ERR'),
        { timeout: 6000 },
      );
      t.eq('expiry-check global process exits after the stop file', expiryStopped !== null, true);
      const expiryStopCleared = await waitFor(async () => !existsSync(stopFile), { timeout: 3000 });
      t.eq('expiry-check stop file is removed on stop', expiryStopCleared !== null, true);
      const expiryLockCleared = await waitFor(async () => !existsSync(processLock), { timeout: 3000 });
      t.eq('expiry-check global process lock is removed on stop', expiryLockCleared !== null, true);

      // --- LAN global settings page: --host 0.0.0.0 resolves to a local IPv4 ---
      const lanIPv4s = nonLoopbackIPv4s();
      t.eq('test host has a non-loopback IPv4 for the global LAN scenario', lanIPv4s.length > 0, true, JSON.stringify(lanIPv4s));
      const lanRun = runCli(binary, ['settings-link', '--global', '--host', '0.0.0.0', '--json'], env);
      t.eq('global settings-link --host 0.0.0.0 exits 0', lanRun.status, 0, lanRun.stderr);
      const lanLink = parseLinkOutput(lanRun.stdout).link;
      const lanUrl = new URL(lanLink);
      t.eq(
        'LAN global settings link uses a local non-loopback IPv4 over HTTP',
        [lanIPv4s.includes(lanUrl.hostname), Number(lanUrl.port) > 0, lanUrl.protocol],
        [true, true, 'http:'],
        lanLink,
      );
      t.excludes('LAN global settings link does not expose the wildcard', lanLink, '0.0.0.0');
      t.includes(
        'LAN global settings link prints the network warning',
        lanRun.stderr,
        'warning: settings page is reachable from the network over plain HTTP; anyone with the link can change settings; use --host 127.0.0.1 for local-only access',
      );
      const lanOpened = await openLink(lanLink);
      t.eq('LAN global settings link exchanges a session over IPv4', lanOpened.status, 303);
      const lanPage = await settingsPage(lanUrl.origin, lanOpened.cookie);
      t.eq('LAN global settings page loads over IPv4', lanPage.status, 200);
      t.includes('LAN global settings page shows the global title', lanPage.text, '全局设置');
      t.eq('LAN global settings page does not serve root files', await statusOnly(`${lanUrl.origin}/hello.md`), 404);
      await writeFile(stopFile, '');
      const lanStopped = await waitFor(
        async () => String(await statusOnly(cleanUrl(lanUrl.origin))).startsWith('ERR'),
        { timeout: 6000 },
      );
      t.eq('LAN global settings process exits after the stop file', lanStopped !== null, true);
      t.eq('LAN global link is removed on stop', (await waitFor(async () => !existsSync(linkFile), { timeout: 3000 })) !== null, true);
      t.eq('LAN global stop file is removed on stop', (await waitFor(async () => !existsSync(stopFile), { timeout: 3000 })) !== null, true);
      t.eq('LAN global process lock is removed on stop', (await waitFor(async () => !existsSync(processLock), { timeout: 3000 })) !== null, true);

      // --- failure: a blocked ready path leaves no link, temp or lock behind ---
      const failedReady = settingsReadyPath(configDir, GLOBAL_SETTINGS_CODE);
      await mkdir(failedReady, { recursive: true });
      const failedRun = runCli(binary, ['settings-link', '--global', '--json'], env);
      t.eq('global settings-link fails when the ready path is blocked', failedRun.status, 1);
      t.includes(
        'blocked global ready path reports the early child exit',
        failedRun.stderr,
        '全局设置页进程已退出',
      );
      t.eq('blocked global ready path leaves no link file', existsSync(linkFile), false);
      t.eq(
        'blocked global ready path leaves no ready temp file',
        existsSync(join(configDir, 'run', 'global-settings.settings.toml.tmp')),
        false,
      );
      t.eq('blocked global ready path removes the process lock', existsSync(processLock), false);
      t.eq('blocked global ready path removes the stop file', existsSync(stopFile), false);
      t.eq('blocked global ready path keeps the blocking directory', (await stat(failedReady)).isDirectory(), true);
      await rm(failedReady, { recursive: true, force: true });
    } finally {
      if (unitServer) await unitServer.stop().catch(() => {});
      // Best-effort stop in case an assertion aborted the scenario mid-run.
      await writeFile(stopFile, '').catch(() => {});
    }
  },
};
