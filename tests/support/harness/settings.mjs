// Settings-page link helpers: run `settings-link` (always with `--json`), parse
// its machine protocol through runtime-contract, and wait for on-demand
// settings processes to exit.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { sleep } from './common.mjs';
import {
  RuntimeProtocolError,
  globalSettingsProcessLockPath,
  parseSettingsLinkJson,
  settingsProcessLockPath,
  settingsUnitKey,
} from '../runtime-contract.mjs';
import { refreshServerRecord } from './runtime.mjs';

/**
 * Run one `mirador settings-link` command. Non-zero exits return `ok: false`
 * (the caller may retry transient process races); malformed stdout throws an
 * explicit RuntimeProtocolError from the shared parser.
 */
export function runSettingsLinkCommand({ binary, configDir, env = {}, args, label }) {
  // Callers pass the human-facing arguments; the harness always consumes the
  // machine JSON protocol so Chinese TTY wording is never parsed.
  const commandArgs = args.includes('--json') ? args : [...args, '--json'];
  const result = spawnSync(binary, commandArgs, {
    env: { ...process.env, MIRADOR_CONFIG_DIR: configDir, ...env },
    encoding: 'utf8',
    timeout: 10000,
  });
  if (result.error) {
    return { ok: false, error: `${label} failed: ${result.error.message}` };
  }
  if (result.status !== 0) {
    return { ok: false, error: `${result.stderr || ''}${result.stdout || ''}` };
  }
  const parsed = parseSettingsLinkJson(result.stdout, { command: label });
  return { ok: true, ...parsed, stdout: result.stdout, stderr: result.stderr };
}

/** Poll until the requested settings process lock(s) are gone. */
export async function waitForSettingsProcessesGone(
  configDir,
  unitName,
  timeoutMs = 5000,
  { unit = true, global = true } = {},
) {
  const locks = [];
  if (unit) locks.push(settingsProcessLockPath(configDir, settingsUnitKey(unitName)));
  if (global) locks.push(globalSettingsProcessLockPath(configDir));
  if (!locks.length) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (locks.every((path) => !existsSync(path))) return true;
    await sleep(40);
  }
  return false;
}

/** Clean settings URL for the settings origin that is currently link-issued. */
export function settingsCleanUrl(server) {
  return `${server.settingsUrl}/settings?__mirador=settings`;
}

export function newSettingsLink(server) {
  refreshServerRecord(server);
  // Remember that this server's config dir now has a run-unit settings
  // process so stop() can wait for its lock (including noSettings scenarios).
  server.unitSettingsActive = true;
  const target = server.unitName || server.runtimeCode;
  const result = runSettingsLinkCommand({
    binary: server.binary,
    configDir: server.configDir,
    env: server.env || {},
    args: ['settings-link', target],
    label: 'mirador settings-link',
  });
  if (!result.ok) {
    throw new Error(`mirador settings-link failed: ${result.error}`);
  }
  // `settings-link` restarts the on-demand settings process and updates the
  // runtime record; re-read the public origin via instances --json and verify
  // it agrees with the printed link.
  const refreshed = refreshServerRecord(server);
  const originFromProtocol = refreshed?.settings_origin || '';
  if (originFromProtocol && originFromProtocol !== result.origin) {
    throw new RuntimeProtocolError(
      `settings origin protocol mismatch: settings-link printed ${result.origin} but mirador instances --json reports ${originFromProtocol}`,
    );
  }
  server.settingsUrl = originFromProtocol || result.origin;
  return result.link;
}

export function newGlobalSettingsLink(server) {
  const result = runSettingsLinkCommand({
    binary: server.binary,
    configDir: server.configDir,
    env: server.env || {},
    args: ['settings-link', '--global'],
    label: 'mirador settings-link --global',
  });
  if (!result.ok) {
    throw new Error(`mirador settings-link --global failed: ${result.error}`);
  }
  // The global settings process is independent of the run-unit lock; record
  // that this server started it so stop() ends and waits for it (otherwise it
  // outlives the temporary config directory for the 10-minute link TTL).
  server.globalSettingsActive = true;
  return result.link;
}

export async function openSettingsLink(link) {
  let response;
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      response = await fetch(link, { redirect: 'manual' });
      break;
    } catch (error) {
      lastError = error;
      await sleep(60);
    }
  }
  if (!response) throw lastError;
  const setCookie = response.headers.get('set-cookie') || '';
  return {
    status: response.status,
    location: response.headers.get('location'),
    setCookie,
    cookie: setCookie.split(';')[0],
  };
}

export async function openSettingsSession(server) {
  const link = newSettingsLink(server);
  const opened = await openSettingsLink(link);
  return { link, ...opened };
}
