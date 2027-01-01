// Runtime discovery and refresh for the integration harness.
//
// Every runtime field comes from `mirador instances --json` (the public
// runtime protocol): unit/code/profile/pid, config/settings/lock paths,
// roots, origins and settings-process state. The harness no longer reads the
// private `run/<code>.toml` record; scenario-specific raw-record assertions
// live in the runtime scenarios that own them.
import { join } from 'node:path';
import {
  defaultBinary,
  instanceRowKey,
  instanceRowPort,
  instanceRowToRecord,
  readInstancesJson,
  tryReadInstancesJson,
} from '../runtime-contract.mjs';

/** Runtime records derived from the public `instances --json` rows. */
export async function readRuntimeRecords(configDir, { binary = defaultBinary() } = {}) {
  return readInstancesJson({ binary, configDir }).map(instanceRowToRecord);
}

/** Match the record belonging to one validated `instances --json` row. */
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
  // Multiple rows may share roots; use the public started_unix as a tie-breaker.
  const ranked = [...byRoot].sort((left, right) => (right.started_unix || 0) - (left.started_unix || 0));
  return ranked[0] || byRoot[0];
}

/** Refresh a harness server object after a restart or a new settings link. */
export function refreshServerRecord(server) {
  const rows = tryReadInstancesJson({
    binary: server.binary,
    configDir: server.configDir,
    env: server.env || {},
  });
  const records = rows.map(instanceRowToRecord);
  const row = findInstanceRowForServer(rows, server, records);
  const record = row ? instanceRowToRecord(row) : (records[0] || null);
  if (!record) return null;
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
