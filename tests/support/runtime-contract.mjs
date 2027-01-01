// Test-facing runtime/settings process protocol contract.
//
// Single place for the runtime/settings process protocols and path naming used
// by feature integration tests: the public `mirador instances --json` row
// schema, the `mirador settings-link --json` machine protocol, and the
// stop/lock/restart/ready path naming.
//
// Runtime discovery, refresh and scenario assertions read the public
// `mirador instances --json` rows (`readInstancesJson`): unit/code/profile/
// pid/started_unix/version, main_origin/main_port, settings_origin/
// settings_port/settings_started/settings_link_command, config_dir/config_id/
// settings_path/lock_path, default_root/root/roots. Tests never parse the
// private `run/<code>.toml` record. The generic flat TOML/root helpers remain
// only for the user-facing `settings.toml` and `settings-link.toml` documents;
// `settings-link --json` is the only link protocol consumed by tests and the
// harness.
//
// Protocol mismatches throw `RuntimeProtocolError` with an explicit message so
// a layout or copy change surfaces as a contract failure instead of a generic
// startup timeout.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from './harness/common.mjs';

export const GLOBAL_SETTINGS_CODE = 'global-settings';
export const RUNTIME_RUN_DIR = 'run';
export const RUNTIME_LOCK_DIR = 'locks';

/** Resolve the built mirador binary for helpers that do not receive one. */
export function defaultBinary() {
  if (process.env.MIRADOR_BIN) return process.env.MIRADOR_BIN;
  const exe = process.platform === 'win32' ? '.exe' : '';
  for (const profile of ['release', 'debug']) {
    const candidate = join(REPO, 'target', profile, `mirador${exe}`);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('mirador binary not found (build target/release/mirador or set MIRADOR_BIN)');
}

export class RuntimeProtocolError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RuntimeProtocolError';
  }
}

// ---------------------------------------------------------------------------
// Paths (mirror `src/runtime/instance.rs` / `src/http/settings_ui/process.rs`)
// ---------------------------------------------------------------------------

export function runtimeDir(configDir) {
  return join(configDir, RUNTIME_RUN_DIR);
}

export function runtimeLockDir(configDir) {
  return join(runtimeDir(configDir), RUNTIME_LOCK_DIR);
}

/** Private runtime record `run/<code>.toml`. */
export function runtimeRecordPath(configDir, code) {
  return join(runtimeDir(configDir), `${code}.toml`);
}

/** Main-instance liveness lock `run/locks/<code>.lock`. */
export function instanceLockPath(configDir, code) {
  return join(runtimeLockDir(configDir), `${code}.lock`);
}

/** On-demand settings process lock `run/locks/settings-<code>.lock`. */
export function settingsProcessLockPath(configDir, code) {
  return join(runtimeLockDir(configDir), `settings-${code}.lock`);
}

/** Stable per-unit settings-process key (mirrors Rust `instance::settings_unit_key`). */
export function settingsUnitKey(unit) {
  const hex = createHash('sha256').update(`unit-settings:${unit}`).digest('hex');
  return `unit-settings-${hex.slice(0, 24)}`;
}

/** Settings process lock for a run unit, independent of its live runtime code. */
export function unitSettingsLockPath(configDir, unit) {
  return settingsProcessLockPath(configDir, settingsUnitKey(unit));
}

/** Stop protocol file for a run unit's settings process. */
export function unitSettingsStopPath(configDir, unit) {
  return settingsStopPath(configDir, settingsUnitKey(unit));
}

export function globalSettingsProcessLockPath(configDir) {
  return settingsProcessLockPath(configDir, GLOBAL_SETTINGS_CODE);
}

/** Stop protocol file `run/<code>.settings.stop`. */
export function settingsStopPath(configDir, code) {
  return join(runtimeDir(configDir), `${code}.settings.stop`);
}

/** Global settings stop protocol file `run/global-settings.settings.stop`. */
export function globalSettingsStopPath(configDir) {
  return settingsStopPath(configDir, GLOBAL_SETTINGS_CODE);
}

/** Settings launcher ready file `run/<code>.settings.ready`. */
export function settingsReadyPath(configDir, code) {
  return join(runtimeDir(configDir), `${code}.settings.ready`);
}

/** Restart request `run/<code>.restart.toml`. */
export function restartRequestPath(configDir, code) {
  return join(runtimeDir(configDir), `${code}.restart.toml`);
}

// ---------------------------------------------------------------------------
// Flat TOML parsing (`settings.toml` / `settings-link.toml` fields)
// ---------------------------------------------------------------------------

export function parseTomlValue(raw) {
  const text = String(raw).trim();
  if (text.startsWith('"') && text.endsWith('"')) {
    try {
      return JSON.parse(text);
    } catch {
      return text.slice(1, -1);
    }
  }
  if (text === 'true' || text === 'false') return text === 'true';
  if (/^-?\d+$/.test(text)) return Number(text);
  return text;
}

/** Parse top-level `key = value` pairs; nested tables are skipped. */
export function parseTomlFlat(text) {
  const out = {};
  let section = '';
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const table = /^\[(.+)\]$/.exec(line);
    if (table) {
      section = table[1];
      continue;
    }
    if (section) continue;
    const match = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    out[match[1]] = parseTomlValue(match[2]);
  }
  return out;
}

function isHttpUrl(value) {
  if (typeof value !== 'string' || !value) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && Boolean(url.hostname);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// `mirador instances --json`
// ---------------------------------------------------------------------------

/** Validate one JSON row from `mirador instances --json`.
 *
 * The row is the public runtime-record protocol used by the harness: identity
 * (unit/code/profile/pid), paths (config/settings/lock), roots, origins and
 * settings-process state are all stable fields, so no test needs the private
 * `run/<code>.toml` file.
 */
export function assertInstanceRow(row, { source = 'mirador instances --json' } = {}) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw new RuntimeProtocolError(`${source} protocol mismatch: entry is not an object`);
  }
  const invalid = [];
  const nonEmptyString = (value) => typeof value === 'string' && value.length > 0;
  const nullableString = (value) => typeof value === 'string' || value === null;
  if (!nonEmptyString(row.unit)) invalid.push('unit');
  if (!nonEmptyString(row.code)) invalid.push('code');
  if (!nullableString(row.profile)) invalid.push('profile');
  if (!Number.isInteger(row.pid) || row.pid <= 0) invalid.push('pid');
  if (!Number.isInteger(row.started_unix) || row.started_unix < 0) invalid.push('started_unix');
  if (typeof row.version !== 'string') invalid.push('version');
  if (!isHttpUrl(row.main_origin)) invalid.push('main_origin');
  if (!Number.isInteger(row.main_port) || row.main_port < 0 || row.main_port > 65535) invalid.push('main_port');
  if (typeof row.settings_origin !== 'string') invalid.push('settings_origin');
  if (row.settings_port !== null && (!Number.isInteger(row.settings_port) || row.settings_port < 0 || row.settings_port > 65535)) invalid.push('settings_port');
  if (typeof row.settings_started !== 'boolean') invalid.push('settings_started');
  if (typeof row.settings_link_command !== 'string') invalid.push('settings_link_command');
  if (typeof row.config_dir !== 'string') invalid.push('config_dir');
  if (!nullableString(row.config_id)) invalid.push('config_id');
  if (!nullableString(row.settings_path)) invalid.push('settings_path');
  if (!nonEmptyString(row.lock_path)) invalid.push('lock_path');
  if (!nullableString(row.default_root)) invalid.push('default_root');
  if (typeof row.root !== 'string' && row.root !== null) invalid.push('root');
  if (
    !Array.isArray(row.roots)
    || row.roots.some((entry) => !entry || typeof entry.name !== 'string' || typeof entry.path !== 'string')
  ) {
    invalid.push('roots');
  }
  if (invalid.length > 0) {
    throw new RuntimeProtocolError(`${source} protocol mismatch: missing/invalid ${invalid.join(', ')}`);
  }
  return row;
}

/** Convert one validated `instances --json` row into the runtime-record shape
 * used by harness discovery and runtime scenarios. */
export function instanceRowToRecord(row) {
  assertInstanceRow(row, { source: 'mirador instances --json' });
  return {
    code: row.code,
    profile: row.profile,
    pid: row.pid,
    started_unix: row.started_unix,
    version: row.version,
    roots: row.roots,
    root: row.root,
    default_root: row.default_root,
    config_id: row.config_id,
    config_dir: row.config_dir,
    settings_path: row.settings_path,
    lock_path: row.lock_path,
    main_origin: row.main_origin,
    main_port: row.main_port,
    settings_origin: row.settings_origin,
    settings_port: row.settings_port,
    settings_started: row.settings_started,
    settings_link_command: row.settings_link_command,
    unit: row.unit,
  };
}

export function parseInstancesJsonOutput(stdout, { command = 'mirador instances --json' } = {}) {
  let rows;
  try {
    rows = JSON.parse(String(stdout ?? ''));
  } catch (error) {
    throw new RuntimeProtocolError(
      `${command} protocol mismatch: invalid JSON (${error.message}): ${JSON.stringify(String(stdout ?? '').slice(0, 500))}`,
    );
  }
  if (!Array.isArray(rows)) {
    throw new RuntimeProtocolError(`${command} protocol mismatch: expected a JSON array, got ${typeof rows}`);
  }
  return rows.map((row, index) => assertInstanceRow(row, { source: `${command}[${index}]` }));
}

/** Run `mirador instances --json` for one config dir (synchronous by design). */
export function readInstancesJson({ binary = defaultBinary(), configDir, env = {}, timeoutMs = 10000 } = {}) {
  const result = spawnSync(binary, ['instances', '--json'], {
    env: { ...process.env, MIRADOR_CONFIG_DIR: configDir, ...env },
    encoding: 'utf8',
    timeout: timeoutMs,
  });
  if (result.error) {
    throw new Error(`mirador instances --json failed: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const output = `${result.stderr || ''}${result.stdout || ''}`.trim();
    throw new Error(`mirador instances --json exited with ${result.status}${output ? `: ${output}` : ''}`);
  }
  return parseInstancesJsonOutput(result.stdout, { command: 'mirador instances --json' });
}

/**
 * Best-effort variant for refresh paths where a transient CLI failure returns
 * no rows, while a protocol mismatch must stay loud.
 */
export function tryReadInstancesJson(options) {
  try {
    return readInstancesJson(options);
  } catch (error) {
    if (error instanceof RuntimeProtocolError) throw error;
    return [];
  }
}

export function instanceRowKey(row) {
  assertInstanceRow(row, { source: 'mirador instances --json' });
  return `${row.unit}\u0000${row.main_origin}\u0000${row.config_dir}`;
}

export function instanceRowPort(row) {
  assertInstanceRow(row, { source: 'mirador instances --json' });
  const url = new URL(row.main_origin);
  if (url.port) return Number(url.port);
  return url.protocol === 'https:' ? 443 : 80;
}

// ---------------------------------------------------------------------------
// `mirador settings-link --json` protocol
// ---------------------------------------------------------------------------

/**
 * Parse and validate `mirador settings-link --json` output. Tests and the
 * harness use this machine protocol; there is no parser for the human TTY
 * output, and every test/harness call site passes `--json`.
 */
export function parseSettingsLinkJson(stdout, { command = 'mirador settings-link --json' } = {}) {
  let value;
  try {
    value = JSON.parse(String(stdout ?? ''));
  } catch (error) {
    throw new RuntimeProtocolError(
      `${command} protocol mismatch: invalid JSON (${error.message}): ${JSON.stringify(String(stdout ?? '').slice(0, 500))}`,
    );
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new RuntimeProtocolError(`${command} protocol mismatch: expected a JSON object`);
  }
  const invalid = [];
  if (!isHttpUrl(value.link)) invalid.push('link');
  if (!isHttpUrl(value.origin)) invalid.push('origin');
  if (!Number.isInteger(value.expires_unix) || value.expires_unix <= 0) invalid.push('expires_unix');
  if (typeof value.expires_label !== 'string' || !value.expires_label) invalid.push('expires_label');
  if (invalid.length > 0) {
    throw new RuntimeProtocolError(`${command} protocol mismatch: missing/invalid ${invalid.join(', ')}`);
  }
  const url = new URL(value.link);
  if (url.origin !== value.origin) {
    throw new RuntimeProtocolError(
      `${command} protocol mismatch: origin ${JSON.stringify(value.origin)} does not match link origin ${JSON.stringify(url.origin)}`,
    );
  }
  return {
    link: value.link,
    url,
    origin: value.origin,
    expiresUnix: value.expires_unix,
    expiresLabel: value.expires_label,
  };
}

/** Parse ordered roots from the `[roots]` table in `settings.toml`. */
export function parseRootBlocks(text) {
  const roots = [];
  let mode = null;
  let current = null;
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^\[\[roots\]\]$/.test(line)) {
      mode = 'array';
      current = {};
      roots.push(current);
      continue;
    }
    const table = /^\[([^\[\]]+)\]$/.exec(line);
    if (table) {
      mode = table[1] === 'roots' ? 'map' : null;
      current = null;
      continue;
    }
    if (mode === 'array' && current) {
      const match = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(line);
      if (match) current[match[1]] = parseTomlValue(match[2].trim());
    } else if (mode === 'map') {
      const match = /^(.*?)\s*=\s*(.*)$/.exec(line);
      if (!match) continue;
      let name = match[1].trim();
      if (name.startsWith('"') && name.endsWith('"')) {
        try { name = JSON.parse(name); } catch { name = name.slice(1, -1); }
      } else if (name.startsWith("'") && name.endsWith("'")) {
        name = name.slice(1, -1);
      }
      roots.push({ name, path: parseTomlValue(match[2].trim()) });
    }
  }
  return roots;
}
