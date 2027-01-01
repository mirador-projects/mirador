#!/usr/bin/env node
// Offline self-test for the test harness compatibility facade, runtime
// protocol parsers and shared layout helpers. Uses no mirador binary, Chrome
// or network and never writes inside the repository.
//
//   node tests/support/harness-selftest.mjs
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as harness from './harness.mjs';
import { createChecker } from './harness.mjs';
import { findInstanceRowForStart, findRuntimeRecordForInstance } from './harness/runtime.mjs';
import {
  RuntimeProtocolError,
  assertRuntimeRecord,
  globalSettingsProcessLockPath,
  globalSettingsStopPath,
  instanceLockPath,
  instanceRowKey,
  instanceRowPort,
  parseInstancesJsonOutput,
  parseRuntimeToml,
  parseSettingsLinkOutput,
  parseTomlFlat,
  parseTomlValue,
  restartRequestPath,
  runtimeRecordPath,
  settingsProcessLockPath,
  settingsReadyPath,
  settingsStopPath,
} from './runtime-contract.mjs';
import {
  FEATURE_ID,
  featurePaths,
  fixtureDirFor,
  isValidFeatureId,
  missingFixtureParts,
  parseModuleRel,
  walkModuleFiles,
} from './layout.mjs';

const t = createChecker('harness-selftest');
const tempDirs = [];
async function tempDir(label) {
  const dir = await mkdtemp(join(tmpdir(), `mirador-selftest-${label}-`));
  tempDirs.push(dir);
  return dir;
}

function expectProtocolError(name, fn, pattern = /protocol mismatch/) {
  try {
    fn();
    t(name, false, 'expected RuntimeProtocolError');
  } catch (error) {
    const ok = error instanceof RuntimeProtocolError && pattern.test(error.message);
    t(name, ok, ok ? '' : `${error?.name}: ${error?.message}`);
  }
}

// --- 1. compatibility facade -------------------------------------------------
const EXPECTED_EXPORTS = [
  'REPO', 'FIXTURES', 'sleep', 'createChecker', 'findBinary', 'freePort',
  'waitHttp', 'readRuntimeRecords', 'refreshServerRecord', 'startServer',
  'copyFixture', 'withTempRoot', 'withServer', 'withPage', 'expectAvailable',
  'runExpect', 'runPty', 'createSelfSignedCert', 'fetchText', 'fetchStatus',
  'launchBrowser', 'setNetworkLatency', 'installLoadingRecorder',
  'readLoadingEvents', 'hasCommand', 'settingsCleanUrl', 'newSettingsLink',
  'newGlobalSettingsLink', 'openSettingsLink', 'openSettingsSession',
];
t.eq('harness facade keeps the exact pre-split export names', Object.keys(harness).sort(), [...EXPECTED_EXPORTS].sort());
for (const name of ['sleep', 'createChecker', 'findBinary', 'freePort', 'waitHttp', 'readRuntimeRecords', 'refreshServerRecord', 'startServer', 'copyFixture', 'withTempRoot', 'withServer', 'withPage', 'expectAvailable', 'runExpect', 'runPty', 'createSelfSignedCert', 'fetchText', 'fetchStatus', 'launchBrowser', 'setNetworkLatency', 'installLoadingRecorder', 'readLoadingEvents', 'hasCommand', 'settingsCleanUrl', 'newSettingsLink', 'newGlobalSettingsLink', 'openSettingsLink', 'openSettingsSession']) {
  t(`${name} is still a function`, typeof harness[name], 'function');
}
t.eq('REPO resolves to the repository root', existsSync(join(harness.REPO, 'tests', 'feature-taxonomy.json')), true, harness.REPO);

// --- 2. Assertion diagnostics -------------------------------------------------
const captured = [];
const originalLog = console.log;
console.log = (line) => { captured.push(String(line)); };
let diagnosticSummary;
try {
  const diag = createChecker('diag');
  diag.eq('eq check', { a: 1 }, { a: 2 }, { why: 'detail' });
  diag.includes('includes check', 'abc', 'z', 'ctx');
  diag.excludes('excludes check', 'abc', 'a', 'ctx');
  diag('plain check', false, 'boom');
  diagnosticSummary = diag.finish();
} finally {
  console.log = originalLog;
}
const diagnosticText = captured.join('\n');
t.eq('t.eq prints expected/actual plus the detail payload', diagnosticText.includes('expected {"a":2}, got {"a":1} — {"why":"detail"}'), true, diagnosticText);
t.eq('t.includes prints the missing needle plus detail', diagnosticText.includes('missing "z" — ctx'), true);
t.eq('t.excludes prints the unexpected needle plus detail', diagnosticText.includes('unexpected "a" — ctx'), true);
t.eq('plain failure detail and suite summary are preserved', [diagnosticText.includes('plain check (boom)'), diagnosticSummary.fail, diagnosticText.includes('[diag] PASS=0 FAIL=4')], [true, 4, true]);

// --- 3. runtime record TOML protocol ----------------------------------------
const RUNTIME_TOML = [
  'code = "ndec3ndx"',
  'profile = "probe1"',
  'pid = 56326',
  'started_unix = 1798561791',
  'version = "4.2.0"',
  'config_id = "probe1"',
  'config_dir = "/tmp/cfg/instances/probe1"',
  'settings_path = "/tmp/cfg/instances/probe1/settings.toml"',
  'main_origin = "http://127.0.0.1:58098"',
  'main_port = 58098',
  'settings_origin = "http://127.0.0.1:58099"',
  'settings_port = 58099',
  '',
  '[[roots]]',
  'name = "default"',
  'path = "/tmp/root"',
  '',
  '[effective]',
  'host = "127.0.0.1"',
  'verbose = false',
  '',
  '[[effective.roots]]',
  'name = "default"',
  'path = "/tmp/root"',
  '',
].join('\n');
const record = parseRuntimeToml(RUNTIME_TOML);
t.eq('runtime record top-level scalars are parsed', [record.code, record.profile, record.pid, record.main_port, record.main_origin, record.settings_origin], ['ndec3ndx', 'probe1', 56326, 58098, 'http://127.0.0.1:58098', 'http://127.0.0.1:58099']);
t.eq('runtime record roots array and root convenience are parsed', [record.roots, record.root], [[{ name: 'default', path: '/tmp/root' }], '/tmp/root']);
t.eq('nested effective tables do not leak into the runtime record', ['effective' in record, 'host' in record, 'verbose' in record], [false, false, false]);
t.eq('TOML value parsing covers strings, booleans and integers', [parseTomlValue('"a \\"b\\""'), parseTomlValue('true'), parseTomlValue('42'), parseTomlValue('-3'), parseTomlValue('plain')], ['a "b"', true, 42, -3, 'plain']);
const flat = parseTomlFlat('code = "x"\nmain_port = 8080\n\n[effective]\nhost = "h"\n');
t.eq('flat TOML parser skips nested tables', flat, { code: 'x', main_port: 8080 });
const multiRoot = parseRuntimeToml('code = "c"\n[[roots]]\nname = "a"\npath = "/a"\n[[roots]]\nname = "b"\npath = "/b"\n');
t.eq('multi-root runtime record keeps ordered roots with null root', [multiRoot.root, multiRoot.roots.map((entry) => entry.path)], [null, ['/a', '/b']]);
t.eq('valid runtime record passes identity assertion', assertRuntimeRecord(record).code, 'ndec3ndx');
expectProtocolError('missing runtime record fields raise an explicit protocol error', () => assertRuntimeRecord({ code: 'x', pid: 1 }, { source: 'test record' }), /test record protocol mismatch: missing\/invalid pid|missing\/invalid main_port/);

// --- 4. instances --json row protocol ---------------------------------------
const ROW = {
  unit: 'probe1',
  root: '/tmp/root',
  roots: [{ name: 'default', path: '/tmp/root' }],
  main_origin: 'http://127.0.0.1:58098',
  settings_origin: 'http://127.0.0.1:58099',
  settings_started: true,
  settings_link_command: 'mirador settings-link probe1',
  config_dir: '/tmp/cfg/instances/probe1',
};
const parsedRows = parseInstancesJsonOutput(JSON.stringify([ROW]));
t.eq('instances --json rows parse and keep public fields', [parsedRows.length, parsedRows[0].unit, instanceRowPort(parsedRows[0]), parsedRows[0].settings_origin], [1, 'probe1', 58098, 'http://127.0.0.1:58099']);
t.eq('instances row key identifies unit+origin+config', instanceRowKey(parsedRows[0]), 'probe1\u0000http://127.0.0.1:58098\u0000/tmp/cfg/instances/probe1');
expectProtocolError('invalid instances JSON is a protocol mismatch', () => parseInstancesJsonOutput('{not json'), /mirador instances --json protocol mismatch: invalid JSON/);
expectProtocolError('non-array instances JSON is rejected', () => parseInstancesJsonOutput('{"unit":"x"}'), /expected a JSON array/);
expectProtocolError('instances row missing fields is rejected', () => parseInstancesJsonOutput(JSON.stringify([{ unit: 'x' }])), /missing\/invalid main_origin/);
t.eq('instance row port falls back to scheme default', instanceRowPort({ ...ROW, main_origin: 'https://example.test' }), 443);
const rows = [
  { ...ROW, unit: 'existing' },
  { ...ROW, unit: 'new-unit', main_origin: 'http://127.0.0.1:59000', config_dir: '/tmp/cfg/instances/new-unit', settings_origin: '' },
];
const prior = new Set([instanceRowKey(rows[0])]);
t.eq('start row selection ignores pre-existing rows with the same unit', findInstanceRowForStart(rows, { unit: 'existing', priorKeys: prior }), null);
t.eq('start row selection finds the new unit row', findInstanceRowForStart(rows, { unit: 'new-unit', priorKeys: prior })?.main_origin, 'http://127.0.0.1:59000');
t.eq('private record lookup matches an instances row by origin', findRuntimeRecordForInstance([record, { ...record, code: 'other', main_origin: 'http://127.0.0.1:59000' }], rows[0])?.code, 'ndec3ndx');

// --- 5. settings-link stdout protocol ---------------------------------------
const SETTINGS_STDOUT = '设置页链接：http://127.0.0.1:58099/settings?__mirador=settings&access=abc123\n有效期至：2026-12-30 00:39:51（10 分钟内有效，可重复打开；保存并重启后失效）\n';
const linked = parseSettingsLinkOutput(SETTINGS_STDOUT, { command: 'mirador settings-link' });
t.eq('settings-link output yields link and origin', [linked.link, linked.origin], ['http://127.0.0.1:58099/settings?__mirador=settings&access=abc123', 'http://127.0.0.1:58099']);
t.eq('settings-link output keeps the expiry line for RUN-07/08 assertions', linked.expiryLine, '2026-12-30 00:39:51（10 分钟内有效，可重复打开；保存并重启后失效）');
expectProtocolError('missing settings-link label is an explicit protocol error', () => parseSettingsLinkOutput('no link here\n', { command: 'mirador settings-link --global' }), /mirador settings-link --global output protocol mismatch/);
expectProtocolError('malformed settings link is rejected', () => parseSettingsLinkOutput('设置页链接：not-a-url\n'), /invalid link/);
expectProtocolError('non-http settings link is rejected', () => parseSettingsLinkOutput('设置页链接：ftp://127.0.0.1/x\n'), /link must be http/);

// --- 6. stop/lock/record path naming ----------------------------------------
t.eq('runtime record path is run/<code>.toml', runtimeRecordPath('/cfg', 'abcd2345'), join('/cfg', 'run', 'abcd2345.toml'));
t.eq('instance lock path is run/locks/<code>.lock', instanceLockPath('/cfg', 'abcd2345'), join('/cfg', 'run', 'locks', 'abcd2345.lock'));
t.eq('settings process lock path is run/locks/settings-<code>.lock', settingsProcessLockPath('/cfg', 'abcd2345'), join('/cfg', 'run', 'locks', 'settings-abcd2345.lock'));
t.eq('global settings lock path uses the global-settings code', globalSettingsProcessLockPath('/cfg'), join('/cfg', 'run', 'locks', 'settings-global-settings.lock'));
t.eq('unit settings stop path is run/<code>.settings.stop', settingsStopPath('/cfg', 'abcd2345'), join('/cfg', 'run', 'abcd2345.settings.stop'));
t.eq('global settings stop path is run/global-settings.settings.stop', globalSettingsStopPath('/cfg'), join('/cfg', 'run', 'global-settings.settings.stop'));
t.eq('settings ready path is run/<code>.settings.ready', settingsReadyPath('/cfg', 'abcd2345'), join('/cfg', 'run', 'abcd2345.settings.ready'));
t.eq('restart request path is run/<code>.restart.toml', restartRequestPath('/cfg', 'abcd2345'), join('/cfg', 'run', 'abcd2345.restart.toml'));

// --- 7. shared layout discovery ---------------------------------------------
t.eq('feature id syntax accepts valid IDs and rejects bad shapes', [isValidFeatureId('RUN-10'), isValidFeatureId('DLV-05'), isValidFeatureId('RUN-1'), isValidFeatureId('run-10'), FEATURE_ID.test('ABC-123')], [true, true, false, false, true]);
t.eq('module paths split into category/subcategory', [parseModuleRel('runtime/ops.mjs'), parseModuleRel('runtime/ops/extra.mjs'), parseModuleRel('ops.mjs')], [{ category: 'runtime', subcategory: 'ops' }, null, null]);
t.eq('feature path conventions are derived from one tuple', featurePaths({ category: 'runtime', subcategory: 'ops', id: 'RUN-10' }), {
  spec: 'docs/features/runtime/ops/RUN-10.md',
  fixture: 'tests/fixtures/runtime/ops/RUN-10',
  integration: 'tests/integration/runtime/ops.mjs',
  unitEntry: 'tests/unit_runtime.rs',
  unitPrefix: 'tests/unit_runtime.rs::ops::',
});
const layoutDir = await tempDir('layout');
await mkdir(join(layoutDir, 'runtime'), { recursive: true });
await mkdir(join(layoutDir, '_helpers'), { recursive: true });
await writeFile(join(layoutDir, 'runtime', 'ops.mjs'), 'export const features = [];\n');
await writeFile(join(layoutDir, 'runtime', '_hidden.mjs'), '');
await writeFile(join(layoutDir, '_helpers', 'skip.mjs'), '');
await writeFile(join(layoutDir, 'runtime', 'notes.txt'), '');
t.eq('module walker keeps public .mjs modules and skips _ helpers', walkModuleFiles(layoutDir).map((file) => file.slice(layoutDir.length + 1)), [join('runtime', 'ops.mjs')]);
const fixtureDir = fixtureDirFor('/fixtures', { category: 'runtime', subcategory: 'ops', id: 'RUN-10' });
t.eq('fixture dir builder matches the layout convention', fixtureDir, join('/fixtures', 'runtime', 'ops', 'RUN-10'));
const goodFixture = await tempDir('fixture');
await mkdir(join(goodFixture, 'root'), { recursive: true });
await writeFile(join(goodFixture, 'README.md'), '# fixture\n');
t.eq('complete fixture has no missing parts', missingFixtureParts(goodFixture), []);
await rm(join(goodFixture, 'README.md'));
t.eq('missing fixture README is reported', missingFixtureParts(goodFixture), ['README.md']);
await rm(join(goodFixture, 'root'), { recursive: true });
await writeFile(join(goodFixture, 'root'), 'not a directory');
t.eq('fixture root must be a directory', missingFixtureParts(goodFixture), ['root/', 'README.md']);

// --- 8. fixture copy helper (temp only) -------------------------------------
const copySource = join(await tempDir('copy-source'), 'fixture');
await mkdir(join(copySource, 'root', 'sub'), { recursive: true });
await writeFile(join(copySource, 'root', 'note.txt'), 'source\n');
await writeFile(join(copySource, 'root', 'sub', 'child.txt'), 'child\n');
const copied = await harness.copyFixture(copySource, 'selftest');
try {
  t.eq('copyFixture copies the fixture root to a temp directory', [await readFile(join(copied.root, 'note.txt'), 'utf8'), await readFile(join(copied.root, 'sub', 'child.txt'), 'utf8'), copied.root.startsWith(copied.dir)], ['source\n', 'child\n', true]);
} finally {
  await copied.cleanup();
}
t.eq('copyFixture cleans its temp directory and leaves the source intact', [existsSync(copied.dir), await readFile(join(copySource, 'root', 'note.txt'), 'utf8')], [false, 'source\n']);

// --- cleanup ----------------------------------------------------------------
for (const dir of tempDirs) await rm(dir, { recursive: true, force: true }).catch(() => {});
const { fail } = t.finish();
if (fail > 0) process.exit(1);
console.log('harness selftest OK');
