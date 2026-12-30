// Runtime record discovery and refresh for the integration harness.
//
// Public runtime fields (unit, roots, main_origin, settings_origin,
// settings_started, config_dir) come from `mirador instances --json`. The
// private `run/<code>.toml` record stays behind `runtime-contract.mjs` only for
// fields the CLI does not expose: code/profile (restart detection), pid,
// config_id, settings_path, started_unix and raw-field assertions.
import { join } from 'node:path';
import {
  assertRuntimeRecord,
  instanceRowKey,
  instanceRowPort,
  readRuntimeTomlRecords,
  readRuntimeTomlRecordsSync,
  tryReadInstancesJson,
} from '../runtime-contract.mjs';

/** Compatibility export: raw runtime records parsed from `run/*.toml`. */
export async function readRuntimeRecords(configDir) {
  return readRuntimeTomlRecords(configDir);
}

/** Match the private record belonging to one validated `instances --json` row. */
export function findRuntimeRecordForInstance(records, row) {
  if (!row) return null;
  const byOrigin = records.find((record) => record.main_origin === row.main_origin);
  if (byOrigin) return byOrigin;
  return row.config_dir
    ? records.find((record) => record.config_dir === row.config_dir) || null
    : null;
}

/** Find the newly started instance row, ignoring rows that existed before spawn. */
export function findInstanceRowForStart(rows, { unit, priorKeys = new Set() } = {}) {
  const excluded = priorKeys instanceof Set ? priorKeys : new Set(priorKeys || []);
  return rows.find((row) => row.unit === unit && !excluded.has(instanceRowKey(row))) || null;
}

function latestRuntimeRecordSync(server, records) {
  const byPort = records.find((record) => record.main_port === server.port);
  if (byPort) return byPort;
  const byConfig = server.instanceDir
    ? records.find((record) => record.config_dir === server.instanceDir)
    : null;
  if (byConfig) return byConfig;
  const configuredRoots = server.roots || [server.root];
  const byRoot = records.filter((record) => {
    if (Array.isArray(record.roots) && record.roots.length > 0) {
      return record.roots.some((entry) => configuredRoots.includes(entry.path));
    }
    return configuredRoots.includes(record.root);
  });
  byRoot.sort((left, right) => (right.started_unix || 0) - (left.started_unix || 0));
  return byRoot[0] || null;
}

/** Select the `instances --json` row that currently represents this server. */
export function findInstanceRowForServer(rows, server, records = []) {
  const byPort = rows.find((row) => instanceRowPort(row) === server.port);
  if (byPort) return byPort;
  if (server.instanceDir) {
    const byConfig = rows.find((row) => row.config_dir === server.instanceDir);
    if (byConfig) return byConfig;
  }
  const configuredRoots = server.roots || [server.root];
  const byRoot = rows.filter((row) => row.roots.some((entry) => configuredRoots.includes(entry.path)));
  if (byRoot.length <= 1) return byRoot[0] || null;
  // Multiple rows may share roots; use the private record's start time only as
  // a tie-breaker for the public rows.
  const ranked = byRoot
    .map((row) => ({ row, record: findRuntimeRecordForInstance(records, row) }))
    .filter((entry) => entry.record)
    .sort((left, right) => (right.record.started_unix || 0) - (left.record.started_unix || 0));
  return ranked[0]?.row || byRoot[0];
}

/** Refresh a harness server object after a restart or a new settings link. */
export function refreshServerRecord(server) {
  const rows = tryReadInstancesJson({
    binary: server.binary,
    configDir: server.configDir,
    env: server.env || {},
  });
  const records = readRuntimeTomlRecordsSync(server.configDir);
  const row = findInstanceRowForServer(rows, server, records);
  const record = (row ? findRuntimeRecordForInstance(records, row) : null)
    || latestRuntimeRecordSync(server, records);
  if (!record) return null;
  assertRuntimeRecord(record, { source: `runtime record ${record.code || '(missing code)'}` });
  const configDir = row?.config_dir || record.config_dir || null;
  const settingsOrigin = row?.settings_origin || record.settings_origin || '';
  server.runtimeCode = record.code;
  server.instanceDir = configDir;
  server.instanceConfigId = record.config_id || null;
  server.settingsPath = record.settings_path || null;
  if (configDir) server.linkPath = join(configDir, 'settings-link.toml');
  if (row?.unit) server.unitName = row.unit;
  if (settingsOrigin) server.settingsUrl = settingsOrigin;
  return {
    ...record,
    ...(row
      ? {
          unit: row.unit,
          root: row.root,
          roots: row.roots,
          main_origin: row.main_origin,
          main_port: instanceRowPort(row),
          settings_origin: settingsOrigin,
          settings_started: row.settings_started,
          config_dir: row.config_dir,
        }
      : {}),
  };
}
