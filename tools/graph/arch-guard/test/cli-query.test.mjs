import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createSessionState, handleToolResult } from '../index.js';
import { collectRepowiseCliQueries } from '../lib/repowise-cli.js';
import {
  ROOT,
  cliResult,
  decideWrite,
  failResult,
  foregroundResult,
  makeExec,
  makeRuntime,
  observe,
  okResult,
  query,
  repoPath,
} from './helpers.mjs';

function cliText(text, { truncated = false, exitCode = 0, timedOut = false, aborted = false } = {}) {
  return okResult({
    kind: 'foreground',
    cwd: ROOT,
    exitCode,
    timedOut,
    aborted,
    signal: null,
    stdout: { text, truncated },
    stderr: { text: '', truncated: false },
  });
}

function observeBash(state, command, { result = foregroundResult(0), runtime = makeRuntime(), config } = {}) {
  return handleToolResult(makeExec('bash', { command }), result, state, config, runtime);
}

test('CLI extraction: repowise context positionals and option values', () => {
  assert.deepEqual(collectRepowiseCliQueries('repowise context src/a.ts src/b.ts'), ['src/a.ts', 'src/b.ts']);
  assert.deepEqual(
    collectRepowiseCliQueries('/Users/me/.local/bin/repowise context src/a.ts::Sym module:src/lib component:Widget --include callers --symptom "tools/not-a-target.ts" --format json'),
    ['src/a.ts::Sym', 'module:src/lib', 'component:Widget'],
  );
  assert.deepEqual(collectRepowiseCliQueries('repowise context -- src/a.ts'), ['src/a.ts']);
  assert.deepEqual(collectRepowiseCliQueries('repowise context --help'), []);
});

test('CLI extraction: repowise risk records explicit targets only', () => {
  assert.deepEqual(
    collectRepowiseCliQueries('repowise risk --target src/a.ts -t src/b.ts --target=src/c.ts --changed-file src/d.ts --exclude tests --format json HEAD~1..HEAD'),
    ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'],
  );
  assert.deepEqual(collectRepowiseCliQueries('repowise risk'), []);
  assert.deepEqual(collectRepowiseCliQueries('repowise risk HEAD~1..HEAD'), []);
  assert.deepEqual(collectRepowiseCliQueries('repowise risk -x tests'), []);
});

test('CLI extraction: wrappers, chains, nested shells and non-queries', () => {
  assert.deepEqual(collectRepowiseCliQueries('cd /repo && env FOO=1 repowise context src/a.ts'), ['src/a.ts']);
  assert.deepEqual(collectRepowiseCliQueries('sudo repowise risk -t src/a.ts'), ['src/a.ts']);
  assert.deepEqual(collectRepowiseCliQueries('bash -c "repowise context src/a.ts"'), ['src/a.ts']);
  assert.deepEqual(collectRepowiseCliQueries('sh -lc "cd src && repowise context src/a.ts"'), ['src/a.ts']);
  assert.deepEqual(collectRepowiseCliQueries('echo "repowise context src/a.ts"'), []);
  assert.deepEqual(collectRepowiseCliQueries('cat <<\'EOF\'\nrepowise context src/a.ts\nEOF'), []);
  assert.deepEqual(collectRepowiseCliQueries('repowise context src/a.ts | head -20'), ['src/a.ts']);
  assert.deepEqual(collectRepowiseCliQueries(''), []);
});

test('successful CLI context query with a resolved JSON payload records coverage and unblocks writes', () => {
  const state = createSessionState();
  const observed = observeBash(state, 'repowise context src/a.ts --format json', {
    result: cliResult({ 'src/a.ts': { type: 'file', path: 'src/a.ts' } }),
  });
  assert.equal(observed.action, 'recorded');
  assert.equal(observed.source, 'cli');
  assert.deepEqual(observed.added, [repoPath('src/a.ts')]);
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  assert.equal(decideWrite(state, 'src/b.ts').allow, false);
});

test('CLI risk --target records only targets returned as resolved; --changed-file alone does not', () => {
  const state = createSessionState();
  const risk = observeBash(state, 'repowise risk --target src/a.ts -t src/b.ts --changed-file src/c.ts --format json', {
    result: cliResult({ 'src/a.ts': { dependents_count: 1 }, 'src/b.ts': { dependents_count: 2 } }),
  });
  assert.equal(risk.action, 'recorded');
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  assert.equal(decideWrite(state, 'src/b.ts').allow, true);
  assert.equal(decideWrite(state, 'src/c.ts').allow, false);
  assert.deepEqual(risk.skipped, ['src/c.ts']);
  assert.equal(decideWrite(state, 'src/other.ts').allow, false);

  const bareState = createSessionState();
  const bare = observeBash(bareState, 'repowise risk');
  assert.equal(bare.action, 'none');
  assert.equal(decideWrite(bareState, 'src/a.ts').allow, false);
});

test('CLI target normalization matches MCP queries', () => {
  const state = createSessionState();
  observeBash(state, 'repowise context src/a.ts::MySymbol module:src/lib component:Widget /tmp/outside.ts --format json', {
    result: cliResult({ 'src/a.ts::MySymbol': { type: 'file' }, 'module:src/lib': { type: 'module' } }),
  });
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  assert.equal(decideWrite(state, 'src/lib/x.ts').allow, true);
  assert.equal(decideWrite(state, 'src/other.ts').allow, false);
  assert.equal(state.covered.size, 2);

  const dirState = createSessionState();
  observeBash(dirState, 'repowise context src/features --format json', {
    result: cliResult({ 'src/features': { type: 'dir' } }),
  });
  assert.equal(decideWrite(dirState, 'src/features/x.ts').allow, true);
  assert.equal(decideWrite(dirState, 'src/features2/x.ts').allow, false);
});

test('failed, background and promoted CLI queries do not record coverage', () => {
  for (const result of [
    failResult(),
    cliResult({ 'src/a.ts': { type: 'file' } }, { exitCode: 1 }),
    cliText(JSON.stringify({ targets: { 'src/a.ts': { type: 'file' } } }), { timedOut: true }),
    cliText(JSON.stringify({ targets: { 'src/a.ts': { type: 'file' } } }), { aborted: true }),
    okResult({ kind: 'background', jobId: 'job-1' }),
    okResult({ kind: 'promoted', jobId: 'job-1' }),
  ]) {
    const state = createSessionState();
    const observed = observeBash(state, 'repowise context src/a.ts --format json', { result });
    assert.equal(observed.action, 'none');
    assert.equal(state.covered.size, 0);
    assert.equal(decideWrite(state, 'src/a.ts').allow, false);
  }
});

test('CLI exit 0 with unresolved targets records no coverage', () => {
  const state = createSessionState();
  const observed = observeBash(state, 'repowise context src/missing.ts --format json', {
    result: cliResult({ 'src/missing.ts': { target: '', error: "Target not found: 'src/missing.ts'" } }),
  });
  assert.equal(observed.action, 'none');
  assert.deepEqual(observed.skipped, ['src/missing.ts']);
  assert.equal(state.covered.size, 0);
  assert.equal(decideWrite(state, 'src/missing.ts').allow, false);

  const riskState = createSessionState();
  const risk = observeBash(riskState, 'repowise risk --target src/missing.ts --format json', {
    result: cliResult({ 'src/missing.ts': { resolved: false, unresolved_reason: 'no_such_path' } }),
  });
  assert.equal(risk.action, 'none');
  assert.equal(decideWrite(riskState, 'src/missing.ts').allow, false);
});

test('CLI excluded and private targets count as covered after an explicit JSON query', () => {
  const fixture = 'tests/fixtures/runtime/boot/RUN-01/README.md';
  const fixtureState = createSessionState();
  const excluded = observeBash(fixtureState, `repowise context ${fixture} --format json`, {
    result: cliResult({ [fixture]: { target: '', error: `'${fixture}' is excluded by exclude_patterns configuration` } }),
  });
  assert.equal(excluded.action, 'recorded');
  assert.equal(decideWrite(fixtureState, fixture).allow, true);

  const privatePath = '.repowise/config.yaml';
  const privateState = createSessionState();
  const privateResult = observeBash(privateState, `repowise context ${privatePath} --format json`, {
    result: cliResult({ [privatePath]: { target: '', error: `'${privatePath}' is a private path (credentials, or git and repowise data), which repowise tools do not read.` } }),
  });
  assert.equal(privateResult.action, 'recorded');
  assert.equal(decideWrite(privateState, privatePath).allow, true);
  assert.equal(decideWrite(privateState, 'src/other.ts').allow, false);
});

test('CLI output that is missing, truncated, table-only or malformed JSON records nothing', () => {
  const payload = JSON.stringify({ targets: { 'src/a.ts': { type: 'file' } } });
  const cases = [
    foregroundResult(0),
    cliText(''),
    cliText('┌──────┐\n│ src/a.ts │\n└──────┘'),
    cliText(payload, { truncated: true }),
    cliText('prefix ' + payload),
    cliText('{"targets": {"src/a.ts": {"type": "file"}}'),
    cliText('{"targets": {"src/a.ts": {"type": "file"}}} trailing'),
  ];
  for (const result of cases) {
    const state = createSessionState();
    const observed = observeBash(state, 'repowise context src/a.ts', { result });
    assert.equal(observed.action, 'none');
    assert.equal(state.covered.size, 0);
    assert.equal(decideWrite(state, 'src/a.ts').allow, false);
  }
});

test('multiple repowise JSON payloads in one bash command are merged', () => {
  const state = createSessionState();
  const payload = [
    JSON.stringify({ targets: { 'src/a.ts': { type: 'file' } } }),
    JSON.stringify({ targets: { 'src/b.ts': { type: 'file' } } }),
  ].join('\n');
  const observed = observeBash(state, 'repowise context src/a.ts --format json && repowise context src/b.ts --format json', {
    result: cliText(payload),
  });
  assert.equal(observed.action, 'recorded');
  assert.deepEqual(observed.added.sort(), [repoPath('src/a.ts'), repoPath('src/b.ts')].sort());
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  assert.equal(decideWrite(state, 'src/b.ts').allow, true);
  assert.equal(decideWrite(state, 'src/c.ts').allow, false);
});

test('CLI query with no valid targets records nothing', () => {
  const state = createSessionState();
  assert.equal(observeBash(state, 'repowise context component:Widget change:pr-1 /tmp/out.ts --format json', { result: cliResult({}) }).action, 'none');
  assert.equal(observeBash(state, 'repowise context').action, 'none');
  assert.equal(state.covered.size, 0);
});

test('commit reset wins over CLI queries in the same command', () => {
  const state = createSessionState();
  query(state, ['src/a.ts']);
  const observed = observeBash(state, 'repowise context src/b.ts --format json && git commit -m "msg"', {
    result: cliResult({ 'src/b.ts': { type: 'file' } }),
    runtime: makeRuntime({ readHead: () => 'head-2' }),
  });
  assert.equal(observed.action, 'reset');
  assert.equal(state.covered.size, 0);
  assert.equal(decideWrite(state, 'src/a.ts').allow, false);
  assert.equal(decideWrite(state, 'src/b.ts').allow, false);
});

test('CLI coverage is isolated per session and still resets on HEAD changes', () => {
  const stateA = createSessionState();
  observeBash(stateA, 'repowise context src/a.ts --format json', {
    result: cliResult({ 'src/a.ts': { type: 'file' } }),
    runtime: makeRuntime({ readHead: () => 'H1' }),
  });
  assert.equal(decideWrite(stateA, 'src/a.ts', { runtime: makeRuntime({ readHead: () => 'H1' }) }).allow, true);
  const afterHead = decideWrite(stateA, 'src/a.ts', { runtime: makeRuntime({ readHead: () => 'H2' }) });
  assert.equal(afterHead.allow, false);
  assert.equal(stateA.covered.size, 0);
  assert.equal(stateA.lastResetReason, 'head-change');
  assert.equal(ROOT, path.resolve('/repo'));
});

test('unrelated bash observations ignore CLI-like words', () => {
  const state = createSessionState();
  observe(state, 'bash', { command: 'echo repowise context src/a.ts' }, { result: foregroundResult(0) });
  assert.equal(state.covered.size, 0);
  assert.equal(decideWrite(state, 'src/a.ts').allow, false);
});
