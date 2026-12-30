// Test-facing runtime/settings process protocol contract.
//
// Single place for the private runtime record layout, the Chinese
// `settings-link` stdout protocol and the stop/lock/restart/ready path naming
// used by feature integration tests.
//
// Normal runtime discovery goes through `mirador instances --json`
// (`readInstancesJson`): it exposes unit, roots, main_origin, settings_origin,
// settings_started and config_dir. The TOML record parser is retained only for
// fields that `instances --json` does not expose (pid, code/profile,
// config_id, settings_path and raw-record assertions such as the absence of
// `html_port`); all record parsing and path naming stays in this module.
//
// Protocol mismatches throw `RuntimeProtocolError` with an explicit message so
// a layout or copy change surfaces as a contract failure instead of a generic
// startup timeout.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

export const GLOBAL_SETTINGS_CODE = 'global-settings';
export const RUNTIME_RUN_DIR = 'run';
export const RUNTIME_LOCK_DIR = 'locks';
export const SETTINGS_LINK_LABEL = '设置页链接：';
export const SETTINGS_EXPIRY_LABEL = '有效期至：';

export class RuntimeProtocolError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RuntimeProtocolError';
  }
}

// ---------------------------------------------------------------------------
// Paths (mirror `src/instance.rs` / `src/server/settings_ui/process.rs`)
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
// TOML parsing (private runtime record fields not exposed by instances --json)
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

/**
 * Parse top-level runtime scalars plus the `[[roots]]` array of tables.
 *
 * These fields are intentionally a boundary: `mirador instances --json` has no
 * pid/code/profile/config_id/settings_path. Scenarios that assert restart
 * codes, pid correlation or the absence of old fields still read this record.
 */
export function parseRuntimeToml(text) {
  const record = {};
  const roots = [];
  let currentRoot = null;
  let inNestedTable = false;
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line === '[[roots]]') {
      currentRoot = {};
      roots.push(currentRoot);
      inNestedTable = false;
      continue;
    }
    if (line.startsWith('[')) {
      currentRoot = null;
      inNestedTable = true;
      continue;
    }
    const match = /^([a-z_]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    if (currentRoot) {
      currentRoot[match[1]] = parseTomlValue(match[2]);
    } else if (!inNestedTable) {
      record[match[1]] = parseTomlValue(match[2]);
    }
  }
  if (roots.length > 0) {
    record.roots = roots;
    record.root = roots.length === 1 ? roots[0].path : null;
  }
  return record;
}

export async function readRuntimeTomlRecords(configDir) {
  const dir = runtimeDir(configDir);
  let names;
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const records = [];
  for (const name of names) {
    if (!name.endsWith('.toml')) continue;
    try {
      const text = await readFile(join(dir, name), 'utf8');
      const record = parseRuntimeToml(text);
      if (record.code) records.push(record);
    } catch { /* raced with cleanup */ }
  }
  return records;
}

export function readRuntimeTomlRecordsSync(configDir) {
  const dir = runtimeDir(configDir);
  let names = [];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.toml') && !name.endsWith('.link.toml'));
  } catch {
    names = [];
  }
  const records = [];
  for (const name of names) {
    try {
      const record = parseRuntimeToml(readFileSync(join(dir, name), 'utf8'));
      if (record.code) records.push(record);
    } catch { /* ignore stale */ }
  }
  return records;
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

/** Validate the private record fields the harness needs for identity/correlation. */
export function assertRuntimeRecord(record, { source = 'runtime record' } = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new RuntimeProtocolError(`${source} protocol mismatch: expected a TOML table object`);
  }
  const invalid = [];
  if (typeof record.code !== 'string' || !record.code) invalid.push('code');
  if (!Number.isInteger(record.pid)) invalid.push('pid');
  if (!Number.isInteger(record.main_port) || record.main_port < 0 || record.main_port > 65535) {
    invalid.push('main_port');
  }
  if (!isHttpUrl(record.main_origin)) invalid.push('main_origin');
  if (typeof record.config_dir !== 'string' || !record.config_dir) invalid.push('config_dir');
  if (invalid.length > 0) {
    throw new RuntimeProtocolError(`${source} protocol mismatch: missing/invalid ${invalid.join(', ')}`);
  }
  return record;
}

// ---------------------------------------------------------------------------
// `mirador instances --json`
// ---------------------------------------------------------------------------

/** Validate one JSON row from `mirador instances --json`. */
export function assertInstanceRow(row, { source = 'mirador instances --json' } = {}) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw new RuntimeProtocolError(`${source} protocol mismatch: entry is not an object`);
  }
  const invalid = [];
  if (typeof row.unit !== 'string' || !row.unit) invalid.push('unit');
  if (!isHttpUrl(row.main_origin)) invalid.push('main_origin');
  if (typeof row.settings_origin !== 'string') invalid.push('settings_origin');
  if (typeof row.settings_started !== 'boolean') invalid.push('settings_started');
  if (typeof row.config_dir !== 'string') invalid.push('config_dir');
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
export function readInstancesJson({ binary, configDir, env = {}, timeoutMs = 10000 } = {}) {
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
 * Best-effort variant for refresh paths where a transient CLI failure should
 * fall back to the TOML record, while a protocol mismatch must stay loud.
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
// `mirador settings-link` stdout protocol
// ---------------------------------------------------------------------------

/**
 * Extract the link from `mirador settings-link` output. The CLI has no
 * `--json` yet, so the Chinese protocol line is parsed only here; a missing or
 * malformed line is a RuntimeProtocolError naming the command.
 */
export function parseSettingsLinkOutput(stdout, { command = 'mirador settings-link' } = {}) {
  const text = String(stdout ?? '');
  const match = new RegExp(`${SETTINGS_LINK_LABEL}(\\S+)`).exec(text);
  if (!match) {
    throw new RuntimeProtocolError(
      `${command} output protocol mismatch: expected "${SETTINGS_LINK_LABEL}<url>" in stdout, got ${JSON.stringify(text)}`,
    );
  }
  let url;
  try {
    url = new URL(match[1]);
  } catch (error) {
    throw new RuntimeProtocolError(
      `${command} output protocol mismatch: invalid link ${JSON.stringify(match[1])} (${error.message})`,
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new RuntimeProtocolError(
      `${command} output protocol mismatch: link must be http(s), got ${JSON.stringify(match[1])}`,
    );
  }
  const expiry = new RegExp(`${SETTINGS_EXPIRY_LABEL}(.+)`).exec(text);
  return {
    link: match[1],
    url,
    origin: url.origin,
    expiryLine: expiry ? expiry[1].trim() : '',
  };
}

// Ordered [[roots]] / [roots] and array-of-table section parsers used by both
// the runtime harness and scenarios asserting persisted records/settings.
/** Parse ordered roots from either `[roots]` (settings) or `[[roots]]` (runtime records). */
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

/** Parse an array-of-tables section such as `[[effective.roots]]` in order. */
export function parseArrayTableSection(text, section) {
  const entries = [];
  let current = null;
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const arrayHeader = /^\[\[([^\[\]]+)\]\]$/.exec(line);
    if (arrayHeader) {
      if (arrayHeader[1] === section) {
        current = {};
        entries.push(current);
      } else {
        current = null;
      }
      continue;
    }
    if (/^\[[^\[\]]+\]$/.test(line)) {
      current = null;
      continue;
    }
    if (current) {
      const match = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(line);
      if (match) current[match[1]] = parseTomlValue(match[2].trim());
    }
  }
  return entries;
}
