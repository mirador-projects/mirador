import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchText, newSettingsLink, startServer, waitHttp } from '../../support/harness.mjs';
import {
  instanceLockPath,
  restartRequestPath,
  runtimeRecordPath,
  settingsProcessLockPath,
  settingsUnitKey,
} from '../../support/runtime-contract.mjs';
import {
  cleanUrl,
  existsSync,
  fieldValue,
  linkFileForUnit,
  openLink,
  postSettings,
  readFile,
  readRecord,
  readRecords,
  readUnitRecord,
  realpath,
  runCli,
  selectedValue,
  settingsPage,
  settingsPing,
  sleep,
  statusOnly,
  waitFor,
  waitForCodeChange,
  waitForUnitRecord,
} from './_ops-helpers.mjs';

export const feature = {
  id: 'RUN-09',
  title: '设置进程生命周期、会话退出与保存并重启',
  async run(t, ctx) {
    const binary = ctx.binary;
    const configDir = join(ctx.fixtureTempDir, 'config');
    const unit = 'lifecycle';
    let server;
    try {
      server = await startServer({
        root: ctx.fixtureRoot,
        unitName: unit,
        configDir,
      });
      const canonicalCfg = await realpath(configDir);
      const unitConfigDir = join(canonicalCfg, 'instances', unit);
      const linkFile = linkFileForUnit(configDir, unit);
      const settingsPath = join(unitConfigDir, 'settings.toml');

      // --- session exit page (HTTP) ---
      const firstLink = newSettingsLink(server);
      const firstOrigin = new URL(firstLink).origin;
      let opened = await openLink(firstLink);
      t.eq('fresh link opens a session', opened.status, 303);
      let page = await settingsPage(firstOrigin, opened.cookie);
      t.eq('settings page loads with a session', page.status, 200);
      t.eq('settings ping is ok with a session', (await settingsPing(firstOrigin, opened.cookie)).text, 'ok');
      t.eq('settings ping without a session is 404', (await settingsPing(firstOrigin)).status, 404);

      await sleep(250);
      const lockResponse = await fetch(`${firstOrigin}/settings/lock?__mirador=settings`, {
        method: 'POST',
        headers: { cookie: opened.cookie },
      });
      t.eq('settings/lock returns 204', lockResponse.status, 204);
      // Wait past the scheduled 300ms removal before polling; a GET in that
      // window refreshes last_seen and would cancel the pending lock.
      await sleep(500);
      const ended = await settingsPage(firstOrigin, opened.cookie);
      t.eq('locked session sees the session-ended page', ended.status, 404);
      t.includes('session-ended page explains the invalid link', ended?.text || '', '设置链接已失效');
      t.includes('session-ended page names the run-unit command', ended?.text || '', `mirador settings-link ${unit}`);
      t.includes('session-ended page uses the ended card', ended?.text || '', 'settings-session-ended');
      t.excludes('session-ended page hides the settings form', ended?.text || '', 'id="settings-page"');
      t.eq('session lock keeps the link file', existsSync(linkFile), true);
      const afterLock = await openLink(firstLink);
      t.eq('link still opens after a session exit', afterLock.status, 303);
      t.eq('new session after lock loads the page', (await settingsPage(firstOrigin, afterLock.cookie)).status, 200);

      // --- browser session exit page ---
      await ctx.withPage(async (browserPage) => {
        await browserPage.goto(firstLink);
        t.eq('browser loads the run-unit settings page', await browserPage.waitFor("document.getElementById('settings-page') !== null", 5000), true);
        t.eq('settings island mounts', await browserPage.waitFor("window.__miradorIslands?.mounted.includes('settings')", 5000), true);
        await sleep(250);
        const lockStatus = await browserPage.evaluate(
          "fetch('/settings/lock?__mirador=settings', { method: 'POST', credentials: 'include' }).then((response) => response.status)",
        );
        t.eq('browser pagehide lock returns 204', lockStatus, 204);
        await sleep(550);
        await browserPage.reload();
        t.eq(
          'browser reload shows the session-ended page',
          await browserPage.waitFor("document.querySelector('.settings-session-ended') !== null", 5000),
          true,
        );
        const endedText = await browserPage.evaluate("document.querySelector('.settings-session-ended')?.textContent || ''");
        t.includes('browser ended page explains the invalid link', endedText, '设置链接已失效');
        t.includes('browser ended page names the run-unit command', endedText, `mirador settings-link ${unit}`);
        t.eq('browser ended page hides the settings form', await browserPage.evaluate("document.getElementById('settings-page') === null"), true);
        await browserPage.goto(firstLink);
        t.eq('browser can reopen the still-active link', await browserPage.waitFor("document.getElementById('settings-page') !== null", 5000), true);
      });

      // --- plain save keeps link and session; does not change serving until restart ---
      const link2 = newSettingsLink(server);
      const origin2 = new URL(link2).origin;
      const opened2 = await openLink(link2);
      t.eq('link for save test opens', opened2.status, 303);
      const cookie2 = opened2.cookie;
      const page2 = await settingsPage(origin2, cookie2);
      t.eq('settings page loads before save', page2.status, 200);
      const oldCode = server.runtimeCode;
      const oldRecord = await waitForUnitRecord(configDir, unit);
      t.eq('runtime record code matches server state', oldRecord?.code, oldCode);
      const oldPort = oldRecord?.main_port;
      const beforeLite = await fetchText(`${server.url}/small.txt`);
      t.eq('max-preview not applied before restart', beforeLite.text.includes('data-source-lite="1"'), false);

      const saveOnly = await postSettings(origin2, cookie2, page2.text, {
        action: 'save',
        max_preview_value: '2',
        max_preview_unit: 'K',
      });
      t.eq('plain save redirects with 303', saveOnly.status, 303);
      t.eq('plain save returns to the clean URL', saveOnly.location, '/settings?__mirador=settings');
      let savedToml = await readFile(settingsPath, 'utf8');
      t.includes('plain save persists max_preview', savedToml, 'max_preview = "2K"');
      t.eq('plain save keeps the link file', existsSync(linkFile), true);
      const savedPage = await settingsPage(origin2, cookie2);
      t.eq('plain save keeps the session', savedPage.status, 200);
      t.includes('plain save shows the saved notice', savedPage.text, '设置已保存。');
      t.eq('plain save shows the new preview value', fieldValue(savedPage.text, 'max_preview_value'), '2');
      t.eq('plain save shows the new preview unit', selectedValue(savedPage.text, 'max_preview_unit'), 'K');
      const afterSaveLite = await fetchText(`${server.url}/small.txt`);
      t.eq('plain save does not apply the new max-preview yet', afterSaveLite.text.includes('data-source-lite="1"'), false);
      t.eq('plain save keeps the same runtime code', (await readUnitRecord(configDir, unit)).code, oldCode);

      // --- save and restart: new code, same unit/port, old link/session invalid ---
      const pageForRestart = await settingsPage(origin2, cookie2);
      t.eq('settings page reloads after plain save', pageForRestart.status, 200);
      const restart = await postSettings(origin2, cookie2, pageForRestart.text, {
        action: 'restart',
        max_preview_value: '2',
        max_preview_unit: 'K',
      });
      t.eq('save-and-restart redirects with 303', restart.status, 303);
      t.eq('save-and-restart returns to the clean URL', restart.location, '/settings?__mirador=settings');
      const newRecord = await waitForCodeChange(configDir, unit, oldCode, { timeout: 12000 });
      t.eq('save-and-restart hands over to a new runtime code', Boolean(newRecord), true);
      t.eq('new runtime code differs from the old one', newRecord?.code !== oldCode, true);
      t.eq('new record keeps the run-unit profile', newRecord?.profile, unit);
      t.eq('new record keeps the config directory', newRecord?.config_dir, unitConfigDir);
      t.eq('new record serves the same main port', Number(newRecord?.main_port), oldPort);
      t.eq('old runtime record is gone', await readRecord(configDir, oldCode), null);
      t.eq('restart brings the server back', await waitHttp(`${server.url}/`, 10000), true);
      const afterRestartLite = await fetchText(`${server.url}/small.txt`);
      t.eq('save-and-restart applies the saved max-preview', afterRestartLite.text.includes('data-source-lite="1"'), true);
      const linkRemoved = await waitFor(async () => !existsSync(linkFile), { timeout: 5000 });
      t.eq('save-and-restart removes the old link file', linkRemoved !== null, true);
      const oldLinkOpen = await openLink(link2);
      t.eq('old link is unusable after restart', oldLinkOpen.status !== 303, true, String(oldLinkOpen.status));
      const oldSessionAfterRestart = await statusOnly(cleanUrl(origin2), { headers: { cookie: cookie2 } });
      t.eq(
        'old session is unusable after restart',
        oldSessionAfterRestart === 404 || String(oldSessionAfterRestart).startsWith('ERR'),
        true,
        String(oldSessionAfterRestart),
      );

      // A new link works and shows the saved values.
      const link3 = newSettingsLink(server);
      const origin3 = new URL(link3).origin;
      const opened3 = await openLink(link3);
      t.eq('new link after restart opens a session', opened3.status, 303);
      const afterPage = await settingsPage(origin3, opened3.cookie);
      t.eq('new link after restart loads the page', afterPage.status, 200);
      t.eq('new page shows the saved preview value', fieldValue(afterPage.text, 'max_preview_value'), '2');
      t.eq('new page shows the saved preview unit', selectedValue(afterPage.text, 'max_preview_unit'), 'K');
      const unitNameMatch = /id="settings-unit-name"[^>]*>([^<]*)</.exec(afterPage.text);
      t.eq('new page shows the run-unit name', unitNameMatch ? unitNameMatch[1] : '', unit);
      const newLinkRecord = await readFile(linkFile, 'utf8');
      t.includes('new link file is active after restart', newLinkRecord, 'hash =');

      // --- external restart request, then old-code request boundary ---
      const codeAfterRestart = newRecord.code;
      const restartRequest = restartRequestPath(configDir, codeAfterRestart);
      const liveBeforeRestart = await waitForUnitRecord(configDir, unit);
      const livePid = liveBeforeRestart.pid;
      // Pause the main process so `instances` (which runs cleanup_stale_runtime)
      // can be observed while the live code has a pending restart request;
      // without the pause the main loop may consume the request first.
      process.kill(livePid, 'SIGSTOP');
      let instancesWhilePending;
      let pendingPreserved = false;
      try {
        await writeFile(restartRequest, `profile = "${unit}"\n`);
        instancesWhilePending = runCli(binary, ['instances', '--json'], { MIRADOR_CONFIG_DIR: configDir });
        // Observe the result while the live process is still paused: after
        // SIGCONT the main loop may legitimately consume the pending request
        // before the assertion below runs (a race under parallel load).
        pendingPreserved = existsSync(restartRequest);
      } finally {
        process.kill(livePid, 'SIGCONT');
      }
      t.eq('instances runs while a live restart request is pending', instancesWhilePending.status, 0);
      t.eq(
        'instances cleanup preserves a pending restart request for the live code',
        pendingPreserved,
        true,
      );
      t.eq(
        'instances still lists the live unit while its restart request is pending',
        JSON.parse(instancesWhilePending.stdout).map((row) => row.unit),
        [unit],
      );
      const externalRecord = await waitForCodeChange(configDir, unit, codeAfterRestart, { timeout: 12000 });
      t.eq('external restart request starts a new process', Boolean(externalRecord), true);
      t.eq('external restart rotates the runtime code', externalRecord?.code !== codeAfterRestart, true);
      await waitHttp(`${server.url}/`, 10000);
      t.eq('external restart request file is consumed', existsSync(restartRequest), false);
      t.eq('server answers after external restart', (await fetch(`${server.url}/`)).status, 200);

      const staleRequest = restartRequestPath(configDir, codeAfterRestart);
      await writeFile(staleRequest, `profile = "${unit}"\n`);
      // Negative timing guard: the restarted main process polls every 100ms.
      // If it wrongly watched any `*.restart.toml` instead of its own code, it
      // would rotate within a few poll cycles; 350ms gives that a real window.
      // Positive state is still asserted by polling above/below.
      await sleep(350);
      t.eq(
        'old-code restart request does not restart the new process',
        (await readUnitRecord(configDir, unit))?.code,
        externalRecord?.code,
      );
      const instancesAfterStale = runCli(binary, ['instances', '--json'], { MIRADOR_CONFIG_DIR: configDir });
      t.eq('instances runs while the stale request exists', instancesAfterStale.status, 0);
      t.eq('instances cleanup removes the stale restart request', existsSync(staleRequest), false);
      await sleep(250);
      t.eq(
        'removing the stale request leaves the running code unchanged',
        (await readUnitRecord(configDir, unit))?.code,
        externalRecord?.code,
      );
      t.eq('server still answers after stale request cleanup', (await fetch(`${server.url}/`)).status, 200);

      // --- main process exit: settings page stays alive (no main-lock watch) ---
      const finalLink = newSettingsLink(server);
      const finalOrigin = new URL(finalLink).origin;
      const finalOpened = await openLink(finalLink);
      t.eq('final link opens before main exit', finalOpened.status, 303);
      const finalRecord = await waitForUnitRecord(configDir, unit);
      const finalCode = finalRecord.code;
      const finalLinkFile = linkFileForUnit(configDir, unit);
      const finalUnitKey = settingsUnitKey(unit);
      t.eq('final link file exists before main exit', existsSync(finalLinkFile), true);
      const finalServer = server;
      await finalServer.stop({ keepSettings: true });
      server = null;
      const recordsGone = await waitFor(async () => (await readRecords(configDir)).length === 0, { timeout: 5000 });
      t.eq('main exit removes the runtime record', recordsGone !== null, true);
      t.eq('main exit removes the runtime record file', existsSync(runtimeRecordPath(configDir, finalCode)), false);
      t.eq('main exit removes the instance lock', existsSync(instanceLockPath(configDir, finalCode)), false);
      const stoppedPageAfterExit = await settingsPage(finalOrigin, finalOpened.cookie);
      t.eq('settings page stays reachable after main exit', stoppedPageAfterExit.status, 200);
      t.includes('settings page reports 未运行 after main exit', stoppedPageAfterExit.text, '>未运行<');
      t.excludes('stopped page omits the restart button', stoppedPageAfterExit.text, 'value="restart">保存并重启<');
      t.eq('main exit keeps the settings link file while the settings page runs', existsSync(finalLinkFile), true);
      t.eq('main exit keeps the settings process lock', existsSync(settingsProcessLockPath(configDir, finalUnitKey)), true);
      t.eq('instances is empty after main exit', JSON.parse(runCli(binary, ['instances', '--json'], { MIRADOR_CONFIG_DIR: configDir }).stdout), []);
      await finalServer.stopSettings();
      const finalLinkRemoved = await waitFor(async () => !existsSync(finalLinkFile), { timeout: 5000 });
      t.eq('stop file / cleanup removes the settings link file', finalLinkRemoved !== null, true);
      const settingsLockGone = await waitFor(async () => !existsSync(settingsProcessLockPath(configDir, finalUnitKey)), { timeout: 4000 });
      t.eq('stop file / cleanup removes the settings process lock', settingsLockGone !== null, true);

      // --- main instance lock loss WITHOUT a stop file: settings page stays alive ---
      const lockMissConfig = join(ctx.fixtureTempDir, 'config-lock-miss');
      const lockMissServer = await startServer({
        root: ctx.fixtureRoot,
        unitName: 'lock-miss',
        configDir: lockMissConfig,
      });
      const lockMissRecord = await waitForUnitRecord(lockMissConfig, 'lock-miss');
      const lockMissCode = lockMissRecord.code;
      const lockMissLink = newSettingsLink(lockMissServer);
      const lockMissOrigin = new URL(lockMissLink).origin;
      const lockMissLinkFile = linkFileForUnit(lockMissConfig, 'lock-miss');
      const lockMissKey = settingsUnitKey('lock-miss');
      t.eq('lock-miss setup writes the settings link', existsSync(lockMissLinkFile), true);
      const lockMissOpened = await openLink(lockMissLink);
      await lockMissServer.stop({ keepSettings: true });
      t.eq('lock-miss leaves the runtime record removed by graceful main exit', existsSync(runtimeRecordPath(lockMissConfig, lockMissCode)), false);
      t.eq('lock-miss keeps run.lock as an unlocked file', existsSync(join(lockMissConfig, 'instances', 'lock-miss', 'run.lock')), true);
      t.eq('lock-miss removes the instance lock file', existsSync(instanceLockPath(lockMissConfig, lockMissCode)), false);
      const lockMissPage = await settingsPage(lockMissOrigin, lockMissOpened.cookie);
      t.eq('settings page stays reachable after main lock loss', lockMissPage.status, 200);
      t.includes('settings page reports 未运行 after main lock loss', lockMissPage.text, '>未运行<');
      t.eq('main lock loss keeps the settings link file', existsSync(lockMissLinkFile), true);
      t.eq('main lock loss keeps the settings process lock', existsSync(settingsProcessLockPath(lockMissConfig, lockMissKey)), true);
      await lockMissServer.stopSettings();
      const lockMissLinkGone = await waitFor(async () => !existsSync(lockMissLinkFile), { timeout: 5000 });
      t.eq('stopping the settings page revokes the link', lockMissLinkGone !== null, true);
      const lockMissSettingsLockGone = await waitFor(
        async () => !existsSync(settingsProcessLockPath(lockMissConfig, lockMissKey)),
        { timeout: 4000 },
      );
      t.eq('settings process lock is removed on stop file', lockMissSettingsLockGone !== null, true);

      // --- SIGKILL: stale runtime files stay; settings page stays reachable until stopped ---
      const killConfig = join(ctx.fixtureTempDir, 'config-sigkill');
      const killServer = await startServer({
        root: ctx.fixtureRoot,
        unitName: 'kill-unit',
        configDir: killConfig,
      });
      const killRecord = await waitForUnitRecord(killConfig, 'kill-unit');
      const killCode = killRecord.code;
      const killLink = newSettingsLink(killServer);
      const killOrigin = new URL(killLink).origin;
      const killLinkFile = linkFileForUnit(killConfig, 'kill-unit');
      const killKey = settingsUnitKey('kill-unit');
      const killOpened = await openLink(killLink);
      t.eq('SIGKILL setup writes the settings link', existsSync(killLinkFile), true);
      process.kill(killRecord.pid, 'SIGKILL');
      const killMainGone = await waitFor(
        async () => String(await statusOnly(killServer.url)).startsWith('ERR'),
        { timeout: 6000 },
      );
      t.eq('SIGKILL takes the main listener down', killMainGone !== null, true);
      t.eq('SIGKILL leaves the runtime record behind', existsSync(runtimeRecordPath(killConfig, killCode)), true);
      t.eq('SIGKILL leaves the instance lock file behind', existsSync(instanceLockPath(killConfig, killCode)), true);
      const killPage = await settingsPage(killOrigin, killOpened.cookie);
      t.eq('settings page stays reachable after SIGKILL', killPage.status, 200);
      t.includes('settings page reports 未运行 after SIGKILL', killPage.text, '>未运行<');
      t.eq('SIGKILL keeps the settings link file while the page runs', existsSync(killLinkFile), true);
      t.eq('SIGKILL keeps the settings process lock while the page runs', existsSync(settingsProcessLockPath(killConfig, killKey)), true);
      const afterKill = runCli(binary, ['instances', '--json'], { MIRADOR_CONFIG_DIR: killConfig });
      t.eq('instances after SIGKILL cleans the stale runtime', JSON.parse(afterKill.stdout), []);
      t.eq('instances after SIGKILL removes the stale record', existsSync(runtimeRecordPath(killConfig, killCode)), false);
      t.eq('instances after SIGKILL removes the stale instance lock', existsSync(instanceLockPath(killConfig, killCode)), false);
      await killServer.stopSettings();
      const killLinkGone = await waitFor(async () => !existsSync(killLinkFile), { timeout: 5000 });
      t.eq('stopping the settings page after SIGKILL revokes the link', killLinkGone !== null, true);
      const killSettingsLockGone = await waitFor(
        async () => !existsSync(settingsProcessLockPath(killConfig, killKey)),
        { timeout: 4000 },
      );
      t.eq('SIGKILL settings process lock is removed on stop file', killSettingsLockGone !== null, true);
    } finally {
      if (server) await server.stop().catch(() => {});
    }
  },
};
