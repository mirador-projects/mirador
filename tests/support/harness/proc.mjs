// Process/server lifecycle and fixture copying for integration scenarios.
//
// `startServer` discovers the running unit through `mirador instances --json`
// (unit, main origin/port, config dir, settings origin) and reads the private
// `run/<code>.toml` record only for fields the CLI does not expose (code,
// pid, config_id, settings_path). Stop-file naming and the settings-link
// protocol live in `runtime-contract.mjs`.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO, sleep } from './common.mjs';
import {
  RuntimeProtocolError,
  assertRuntimeRecord,
  globalSettingsStopPath,
  instanceRowKey,
  instanceRowPort,
  readInstancesJson,
  readRuntimeTomlRecords,
  settingsStopPath,
  settingsProcessLockPath,
  settingsUnitKey,
  tryReadInstancesJson,
} from '../runtime-contract.mjs';
import { findInstanceRowForStart, findRuntimeRecordForInstance, refreshServerRecord } from './runtime.mjs';
import { runSettingsLinkCommand, waitForSettingsProcessesGone } from './settings.mjs';
import { freePort } from './http.mjs';

export function findBinary() {
  if (process.env.MIRADOR_BIN) return process.env.MIRADOR_BIN;
  const exe = process.platform === 'win32' ? '.exe' : '';
  for (const profile of ['release', 'debug']) {
    const candidate = join(REPO, 'target', profile, `mirador${exe}`);
    if (existsSync(candidate)) return candidate;
  }
  const built = spawnSync('cargo', ['build', '--release', '--quiet'], { cwd: REPO, stdio: 'inherit' });
  if (built.status !== 0) throw new Error('cargo build --release failed');
  return join(REPO, 'target', 'release', `mirador${exe}`);
}

async function waitChildExit(child, exited, timeoutMs) {
  if (exited) return;
  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    child.once('exit', finish);
    setTimeout(finish, timeoutMs);
  });
}

async function cleanupConfig(configDir, providedConfigDir) {
  if (!providedConfigDir) await rm(configDir, { recursive: true, force: true }).catch(() => {});
}

export async function startServer({ root, roots, extraArgs = [], env = {}, setupConfig, configDir: providedConfigDir, omitRoot = false, noSettings = false, port: requestedPort, unitName: requestedUnitName, cwd } = {}) {
  if (!root && !roots) throw new Error('startServer requires root');
  // `roots` starts a multi-root (or named single-root) profile:
  //   roots: ['./docs', { name: '文档', path: './docs' }, ...]
  // Existing tests pass only `root` and keep the single `--root <path>` form.
  const rootSpecs = roots || [root];
  const rootPaths = rootSpecs.map((entry) => (typeof entry === 'string' ? entry : entry.path));
  const firstRoot = root ?? rootPaths[0];
  const binary = findBinary();
  let lastError = '';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const port = requestedPort ?? await freePort();
    const unitName = requestedUnitName || `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const flags = ['run', unitName, '--host', '127.0.0.1', '--port', String(port)];
    if (!omitRoot) {
      for (const entry of rootSpecs) {
        if (typeof entry === 'string') flags.push('--root', entry);
        else flags.push('--root', `${entry.name}:${entry.path}`);
      }
    }
    flags.push(...extraArgs);
    const configDir = providedConfigDir || await mkdtemp(join(tmpdir(), 'mirador-config-'));
    if (setupConfig) await setupConfig(configDir);
    // A shared config dir may already contain live units. Snapshot their
    // public rows so a pre-existing unit with the same name is never mistaken
    // for the child just spawned. Fresh temp dirs have no prior rows.
    let priorKeys = new Set();
    if (providedConfigDir) {
      try {
        priorKeys = new Set(readInstancesJson({ binary, configDir, env }).map(instanceRowKey));
      } catch (error) {
        if (error instanceof RuntimeProtocolError) throw error;
      }
    }
    const child = spawn(binary, flags, {
      stdio: ['ignore', 'ignore', 'pipe'],
      cwd,
      env: { ...process.env, MIRADOR_CONFIG_DIR: configDir, ...env },
    });
    let log = '';
    child.stderr.on('data', (chunk) => { log += chunk.toString(); });
    let exited = false;
    child.once('exit', () => { exited = true; });
    let url = `http://127.0.0.1:${port}`;
    let instanceRow = null;
    let runtimeRecord = null;
    let protocolError = null;
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (exited) break;
      try {
        const rows = readInstancesJson({ binary, configDir, env });
        instanceRow = findInstanceRowForStart(rows, { unit: unitName, priorKeys });
        if (!instanceRow) {
          await sleep(50);
          continue;
        }
        const records = await readRuntimeTomlRecords(configDir);
        runtimeRecord = findRuntimeRecordForInstance(records, instanceRow);
        if (!runtimeRecord) {
          await sleep(50);
          continue;
        }
        assertRuntimeRecord(runtimeRecord, { source: `runtime record ${runtimeRecord.code || '(missing code)'}` });
        const mainPort = instanceRowPort(instanceRow);
        if (mainPort !== runtimeRecord.main_port) {
          throw new RuntimeProtocolError(
            `runtime main port protocol mismatch: mirador instances --json reports ${mainPort} (${instanceRow.main_origin}) but runtime record ${runtimeRecord.code} reports ${runtimeRecord.main_port}`,
          );
        }
        url = instanceRow.main_origin;
        const response = await fetch(`${url}/`);
        if (response.status < 500) break;
      } catch (error) {
        if (error instanceof RuntimeProtocolError) {
          protocolError = error;
          break;
        }
        /* still starting */
      }
      await sleep(50);
    }
    if (protocolError) {
      try { child.kill(); } catch { /* already stopped */ }
      await waitChildExit(child, exited, 500);
      await cleanupConfig(configDir, providedConfigDir);
      throw protocolError;
    }
    if (instanceRow && runtimeRecord) {
      let settingsChildStarted = false;
      if (!noSettings) {
        let linkResult;
        try {
          linkResult = runSettingsLinkCommand({
            binary,
            configDir,
            env,
            args: ['settings-link', unitName],
            label: 'mirador settings-link',
          });
        } catch (error) {
          try { child.kill(); } catch { /* already stopped */ }
          await waitChildExit(child, exited, 500);
          await cleanupConfig(configDir, providedConfigDir);
          throw error;
        }
        if (!linkResult.ok) {
          lastError = linkResult.error;
          try { child.kill(); } catch { /* already stopped */ }
          await waitChildExit(child, exited, 500);
          await cleanupConfig(configDir, providedConfigDir);
          continue;
        }
        // The public settings origin is read back from instances --json. A
        // disagreement with the printed link is a protocol mismatch; protocol
        // errors must also clean up the child and temporary config dir.
        let rowsAfter;
        try {
          rowsAfter = tryReadInstancesJson({ binary, configDir, env });
        } catch (error) {
          try { child.kill(); } catch { /* already stopped */ }
          await waitChildExit(child, exited, 500);
          await cleanupConfig(configDir, providedConfigDir);
          throw error;
        }
        const refreshedRow = findInstanceRowForStart(rowsAfter, { unit: unitName, priorKeys });
        const originFromRow = refreshedRow?.settings_origin || '';
        if (originFromRow && originFromRow !== linkResult.origin) {
          try { child.kill(); } catch { /* already stopped */ }
          await waitChildExit(child, exited, 500);
          await cleanupConfig(configDir, providedConfigDir);
          throw new RuntimeProtocolError(
            `settings origin protocol mismatch: settings-link printed ${linkResult.origin} but mirador instances --json reports ${originFromRow}`,
          );
        }
        if (refreshedRow) instanceRow = refreshedRow;
        runtimeRecord.settings_origin = originFromRow || linkResult.origin;
        settingsChildStarted = true;
      }
      const mainPort = instanceRowPort(instanceRow);
      const configDirPath = instanceRow.config_dir || runtimeRecord.config_dir;
      const stop = async ({
        keepSettings = false,
        stopGlobalSettings,
      } = {}) => {
        // The runtime code changes when the main process restarts; refresh
        // from the public instance row at stop time (also covers restarts not
        // performed through this harness), then fall back to the last code.
        try {
          refreshServerRecord(server);
        } catch { /* main may already be gone; keep the last known code */ }
        const settingsUnit = server.unitName || unitName;
        const settingsActive = Boolean(settingsChildStarted || server.unitSettingsActive);
        const stopGlobal = stopGlobalSettings ?? Boolean(server.globalSettingsActive);
        if (!exited) {
          try { child.kill(); } catch { /* already stopped */ }
          await new Promise((resolve) => {
            if (exited) { resolve(); return; }
            child.once('exit', resolve);
            setTimeout(resolve, 1500);
          });
        }
        if (keepSettings) return;
        await stopSettings();
      };
      const stopSettings = async () => {
        const settingsUnit = server.unitName || unitName;
        const stopGlobal = Boolean(server.globalSettingsActive);
        // Settings processes are keyed by unit name and no longer exit with
        // the main lock, so a stop file is needed whenever a unit settings
        // process was launched — including links started directly through
        // `mirador settings-link` which this harness did not observe.
        const unitLock = settingsProcessLockPath(configDir, settingsUnitKey(settingsUnit));
        const settingsActive = existsSync(unitLock) || Boolean(settingsChildStarted || server.unitSettingsActive);
        if (settingsActive) {
          try { await writeFile(settingsStopPath(configDir, settingsUnitKey(settingsUnit)), ''); } catch { /* ignore */ }
        }
        if (stopGlobal) {
          try { await writeFile(globalSettingsStopPath(configDir), ''); } catch { /* ignore */ }
        }
        if (settingsActive || stopGlobal) {
          await waitForSettingsProcessesGone(configDir, settingsUnit, 5000, {
            unit: settingsActive,
            global: stopGlobal,
          });
        }
        await cleanupConfig(configDir, providedConfigDir);
      };
      const server = {
        url,
        port: mainPort,
        root: firstRoot,
        roots: rootPaths,
        binary,
        configDir,
        instanceDir: configDirPath || null,
        instanceConfigId: runtimeRecord.config_id || null,
        runtimeCode: runtimeRecord.code,
        unitName: instanceRow.unit || unitName,
        settingsPath: runtimeRecord.settings_path || null,
        linkPath: join(configDirPath, 'settings-link.toml'),
        settingsUrl: runtimeRecord.settings_origin,
        env,
        stop,
        stopSettings,
        log: () => log,
      };
      return server;
    }
    lastError = log || 'server did not write runtime record';
    try { child.kill(); } catch { /* already exited */ }
    await waitChildExit(child, exited, 500);
    await cleanupConfig(configDir, providedConfigDir);
  }
  throw new Error(`server failed to start (${binary}):\n${lastError}`);
}

/**
 * Copy a fixture directory (the directory containing `root/`) to a temp dir.
 * The original fixture stays read-only; tests may mutate the temp copy.
 */
export async function copyFixture(fixtureDir, label = 'fixture', mutate) {
  const dir = await mkdtemp(join(tmpdir(), `mirador-fx-${label}-`));
  await cp(join(fixtureDir, 'root'), join(dir, 'root'), { recursive: true });
  const root = join(dir, 'root');
  if (mutate) await mutate(root, dir);
  return { root, dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

export async function withTempRoot(fixtureDir, mutate) {
  return copyFixture(fixtureDir, 'feature', mutate);
}

/** Start a server and always stop it, even when the assertion block throws. */
export async function withServer(options, fn) {
  const server = await startServer(options);
  try {
    return await fn(server);
  } finally {
    await server.stop();
  }
}
