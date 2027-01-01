import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionState, handleToolResult } from '../index.js';
import { collectRepowiseCliQueries } from '../lib/repowise-cli.js';
import {
  ROOT,
  decideWrite,
  failResult,
  foregroundResult,
  makeExec,
  makeRuntime,
  observe,
  okResult,
  query,
} from './helpers.mjs';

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

test('successful CLI context query records coverage and unblocks writes', () => {
  const state = createSessionState();
  const observed = observeBash(state, 'repowise context src/a.ts');
  assert.equal(observed.action, 'recorded');
  assert.equal(observed.source, 'cli');
  assert.deepEqual(observed.added, [`${ROOT}/src/a.ts`]);
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  assert.equal(decideWrite(state, 'src/b.ts').allow, false);
});

test('successful CLI risk --target query records coverage; bare risk does not', () => {
  const state = createSessionState();
  const risk = observeBash(state, 'repowise risk --target src/a.ts -t src/b.ts --changed-file src/c.ts');
  assert.equal(risk.action, 'recorded');
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  assert.equal(decideWrite(state, 'src/b.ts').allow, true);
  assert.equal(decideWrite(state, 'src/c.ts').allow, true);
  assert.equal(decideWrite(state, 'src/other.ts').allow, false);

  const bareState = createSessionState();
  const bare = observeBash(bareState, 'repowise risk');
  assert.equal(bare.action, 'none');
  assert.equal(decideWrite(bareState, 'src/a.ts').allow, false);
});

test('CLI target normalization matches MCP queries', () => {
  const state = createSessionState();
  observeBash(state, 'repowise context src/a.ts::MySymbol module:src/lib component:Widget /tmp/outside.ts');
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  assert.equal(decideWrite(state, 'src/lib/x.ts').allow, true);
  assert.equal(decideWrite(state, 'src/other.ts').allow, false);
  assert.equal(state.covered.size, 2);

  const dirState = createSessionState();
  observeBash(dirState, 'repowise context src/features');
  assert.equal(decideWrite(dirState, 'src/features/x.ts').allow, true);
  assert.equal(decideWrite(dirState, 'src/features2/x.ts').allow, false);
});

test('failed, background and promoted CLI queries do not record coverage', () => {
  for (const result of [
    failResult(),
    foregroundResult(1),
    okResult({ kind: 'foreground', exitCode: 0, timedOut: true, aborted: false }),
    okResult({ kind: 'background', jobId: 'job-1' }),
    okResult({ kind: 'promoted', jobId: 'job-1' }),
  ]) {
    const state = createSessionState();
    const observed = observeBash(state, 'repowise context src/a.ts', { result });
    assert.equal(observed.action, 'none');
    assert.equal(state.covered.size, 0);
    assert.equal(decideWrite(state, 'src/a.ts').allow, false);
  }
});

test('CLI query with no valid targets records nothing', () => {
  const state = createSessionState();
  assert.equal(observeBash(state, 'repowise context component:Widget change:pr-1 /tmp/out.ts').action, 'none');
  assert.equal(observeBash(state, 'repowise context').action, 'none');
  assert.equal(state.covered.size, 0);
});

test('commit reset wins over CLI queries in the same command', () => {
  const state = createSessionState();
  query(state, ['src/a.ts']);
  const observed = observeBash(state, 'repowise context src/b.ts && git commit -m "msg"', {
    runtime: makeRuntime({ readHead: () => 'head-2' }),
  });
  assert.equal(observed.action, 'reset');
  assert.equal(state.covered.size, 0);
  assert.equal(decideWrite(state, 'src/a.ts').allow, false);
  assert.equal(decideWrite(state, 'src/b.ts').allow, false);
});

test('CLI coverage is isolated per session and still resets on HEAD changes', () => {
  const stateA = createSessionState();
  observeBash(stateA, 'repowise context src/a.ts', { runtime: makeRuntime({ readHead: () => 'H1' }) });
  assert.equal(decideWrite(stateA, 'src/a.ts', { runtime: makeRuntime({ readHead: () => 'H1' }) }).allow, true);
  const afterHead = decideWrite(stateA, 'src/a.ts', { runtime: makeRuntime({ readHead: () => 'H2' }) });
  assert.equal(afterHead.allow, false);
  assert.equal(stateA.covered.size, 0);
  assert.equal(stateA.lastResetReason, 'head-change');
  assert.equal(ROOT, '/repo');
});

test('unrelated bash observations ignore CLI-like words', () => {
  const state = createSessionState();
  observe(state, 'bash', { command: 'echo repowise context src/a.ts' }, { result: foregroundResult(0) });
  assert.equal(state.covered.size, 0);
  assert.equal(decideWrite(state, 'src/a.ts').allow, false);
});
