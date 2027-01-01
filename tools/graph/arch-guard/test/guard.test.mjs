import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionState, handleToolResult, normalizeConfig, sessionKey } from '../index.js';
import {
  ROOT,
  ask,
  commit,
  decideBash,
  decidePatch,
  decideWrite,
  failResult,
  foregroundResult,
  makeExec,
  makeRuntime,
  mcpResult,
  observe,
  okResult,
  query,
  repoPath,
} from './helpers.mjs';

test('fresh session: write, edit, and apply_patch are denied with actionable guidance', () => {
  const state = createSessionState();
  const write = decideWrite(state, 'src/a.ts');
  assert.equal(write.allow, false);
  assert.equal(write.code, 'ARCH_GUARD_UNCOVERED');
  assert.deepEqual(write.uncovered, ['src/a.ts']);
  assert.match(write.reason, /src\/a\.ts/);
  assert.match(write.reason, /get_context/);
  assert.match(write.reason, /get_risk/);
  assert.match(write.reason, /ask_user_question/);
  assert.equal(decideWrite(state, 'src/a.ts', { tool: 'edit' }).allow, false);
  const patch = decidePatch(state, '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** End Patch');
  assert.equal(patch.allow, false);
  assert.equal(state.covered.size, 0);
});

test('get_context target covers that exact path and not a sibling', () => {
  const state = createSessionState();
  const observed = query(state, ['src/a.ts']);
  assert.equal(observed.action, 'recorded');
  assert.equal(state.covered.size, 1);
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  assert.equal(decideWrite(state, 'src/a.ts', { tool: 'edit' }).allow, true);
  const sibling = decideWrite(state, 'src/b.ts');
  assert.equal(sibling.allow, false);
  assert.deepEqual(sibling.uncovered, ['src/b.ts']);
});

test('directory target covers descendants by path prefix, not a name-prefix sibling', () => {
  const state = createSessionState();
  query(state, ['src/features']);
  assert.equal(decideWrite(state, 'src/features/x.ts').allow, true);
  assert.equal(decideWrite(state, 'src/features/nested/y.ts').allow, true);
  assert.equal(decideWrite(state, 'src/features2/x.ts').allow, false);
  assert.equal(decideWrite(state, 'src/other.ts').allow, false);
});

test('path::Symbol records the path; module:/package: prefixes are path prefixes; component:/change: are ignored', () => {
  const state = createSessionState();
  query(state, ['src/a.ts::MySymbol', 'module:src/lib', 'package:src/pkg', 'component:Widget', 'change:pr-123']);
  assert.equal(state.covered.size, 3);
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  assert.equal(decideWrite(state, 'src/lib/x.ts').allow, true);
  assert.equal(decideWrite(state, 'src/pkg/index.ts').allow, true);
  assert.equal(decideWrite(state, 'src/other.ts').allow, false);
});

test('get_risk changed_files and targets both contribute coverage', () => {
  const state = createSessionState();
  query(state, ['src/risk-a.ts'], { tool: 'mcp__repowise__get_risk', key: 'changed_files' });
  query(state, ['src/risk-b.ts'], { tool: 'mcp__repowise__get_risk', key: 'targets' });
  assert.equal(decideWrite(state, 'src/risk-a.ts').allow, true);
  assert.equal(decideWrite(state, 'src/risk-b.ts').allow, true);
  assert.equal(decideWrite(state, 'src/unrelated.ts').allow, false);
});

test('failed queries and empty targets record nothing', () => {
  const state = createSessionState();
  query(state, ['src/a.ts'], { result: failResult() });
  query(state, []);
  query(state, ['', '  ']);
  query(state, ['src/b.ts'], { result: failResult(), tool: 'mcp__repowise__get_risk', key: 'changed_files' });
  assert.equal(state.covered.size, 0);
  assert.equal(decideWrite(state, 'src/a.ts').allow, false);
  assert.equal(decideWrite(state, 'src/b.ts').allow, false);
});

test('successful query result with unresolved target records no coverage', () => {
  const state = createSessionState();
  const observed = query(state, ['src/missing.ts'], {
    result: mcpResult({ 'src/missing.ts': { error: "Target not found: 'src/missing.ts'" } }),
  });
  assert.equal(observed.action, 'none');
  assert.deepEqual(observed.skipped, ['src/missing.ts']);
  assert.equal(state.covered.size, 0);
  assert.equal(decideWrite(state, 'src/missing.ts').allow, false);
});

test('query result with an empty or missing targets map records no coverage', () => {
  const cases = [
    mcpResult({}),
    okResult({ content: [{ type: 'text', text: '{"targets":{}}' }] }),
    okResult({}),
    okResult({ content: [{ type: 'text', text: 'not json' }] }),
    okResult({ error: 'targets or changed_files is required' }),
    okResult({ structuredContent: { result: { error: 'targets or changed_files is required' } } }),
  ];
  for (const result of cases) {
    const state = createSessionState();
    const observed = query(state, ['src/a.ts'], { result });
    assert.equal(observed.action, 'none');
    assert.equal(state.covered.size, 0);
    assert.equal(decideWrite(state, 'src/a.ts').allow, false);
  }
});

test('only targets resolved in the result are recorded; mixed batches skip unresolved entries', () => {
  const state = createSessionState();
  const observed = query(state, ['src/a.ts', 'src/missing.ts'], {
    result: mcpResult({
      'src/a.ts': { type: 'file', path: 'src/a.ts' },
      'src/missing.ts': { error: "Target not found: 'src/missing.ts'" },
    }),
  });
  assert.equal(observed.action, 'recorded');
  assert.deepEqual(observed.added, [repoPath('src/a.ts')]);
  assert.deepEqual(observed.skipped, ['src/missing.ts']);
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  assert.equal(decideWrite(state, 'src/missing.ts').allow, false);
});

test('get_risk resolved:false and dropped targets record no coverage', () => {
  const unresolved = createSessionState();
  const observed = query(unresolved, ['src/missing.ts'], {
    tool: 'mcp__repowise__get_risk',
    key: 'targets',
    result: mcpResult({ 'src/missing.ts': { resolved: false, unresolved_reason: 'no_such_path' } }),
  });
  assert.equal(observed.action, 'none');
  assert.equal(unresolved.covered.size, 0);
  assert.equal(decideWrite(unresolved, 'src/missing.ts').allow, false);

  const dropped = createSessionState();
  const droppedObserved = query(dropped, ['tests/fixtures/runtime/boot/RUN-01'], {
    tool: 'mcp__repowise__get_risk',
    key: 'targets',
    result: mcpResult({}),
  });
  assert.equal(droppedObserved.action, 'none');
  assert.equal(dropped.covered.size, 0);
});

test('explicitly excluded and private paths count as covered after a successful query', () => {
  const state = createSessionState();
  const fixture = 'tests/fixtures/runtime/boot/RUN-01/README.md';
  const excluded = query(state, [fixture], {
    result: mcpResult({ [fixture]: { error: `'${fixture}' is excluded by exclude_patterns configuration` } }),
  });
  assert.equal(excluded.action, 'recorded');
  assert.equal(decideWrite(state, fixture).allow, true);

  const privatePath = '.repowise/config.yaml';
  const privateResult = query(state, [privatePath], {
    result: mcpResult({ [privatePath]: { error: `'${privatePath}' is a private path (credentials, or git and repowise data), which repowise tools do not read.` } }),
  });
  assert.equal(privateResult.action, 'recorded');
  assert.equal(decideWrite(state, privatePath).allow, true);
  assert.equal(decideWrite(state, 'src/other.ts').allow, false);
});

test('excluded exception still requires an explicit query; plain Target not found stays uncovered', () => {
  const state = createSessionState();
  const fixture = 'tests/fixtures/runtime/boot/RUN-01';
  const observed = query(state, [fixture], {
    result: mcpResult({ [fixture]: { error: `Target not found: '${fixture}'` } }),
  });
  assert.equal(observed.action, 'none');
  assert.equal(decideWrite(state, fixture).allow, false);
});

test('query payloads without structuredContent fall back to the JSON text block', () => {
  const state = createSessionState();
  const observed = query(state, ['src/a.ts'], {
    result: okResult({ content: [{ type: 'text', text: JSON.stringify({ targets: { 'src/a.ts': { type: 'file' } } }) }] }),
  });
  assert.equal(observed.action, 'recorded');
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
});

test('get_risk changed_files only count when repowise resolves them into targets', () => {
  const changedOnly = createSessionState();
  query(changedOnly, ['src/a.ts'], {
    tool: 'mcp__repowise__get_risk',
    key: 'changed_files',
    result: mcpResult({ 'src/a.ts': { dependents_count: 1 } }),
  });
  assert.equal(decideWrite(changedOnly, 'src/a.ts').allow, true);

  const withTargets = createSessionState();
  observe(withTargets, 'mcp__repowise__get_risk', { targets: ['src/a.ts'], changed_files: ['src/b.ts'] }, {
    result: mcpResult({ 'src/a.ts': { dependents_count: 1 } }),
  });
  assert.equal(decideWrite(withTargets, 'src/a.ts').allow, true);
  assert.equal(decideWrite(withTargets, 'src/b.ts').allow, false);
});

test('apply_patch requires every Add/Update/Delete/Move target to be covered', () => {
  const patch = [
    '*** Begin Patch',
    '*** Update File: src/a.ts',
    '@@',
    '-old',
    '+new',
    '*** Move to: src/b.ts',
    '*** Add File: src/c.ts',
    '+hello',
    '*** Delete File: src/d.ts',
    '*** End Patch',
  ].join('\n');
  const partial = createSessionState();
  query(partial, ['src/a.ts', 'src/b.ts', 'src/c.ts']);
  const denied = decidePatch(partial, patch);
  assert.equal(denied.allow, false);
  assert.deepEqual(denied.uncovered, ['src/d.ts']);
  assert.match(denied.reason, /src\/d\.ts/);

  const full = createSessionState();
  query(full, ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts']);
  assert.equal(decidePatch(full, patch).allow, true);
});

test('apply_patch Move destination alone is not covered by the source path', () => {
  const state = createSessionState();
  query(state, ['src/a.ts']);
  const patch = '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** Move to: src/b.ts\n*** End Patch';
  const result = decidePatch(state, patch);
  assert.equal(result.allow, false);
  assert.deepEqual(result.uncovered, ['src/b.ts']);
});

test('malformed apply_patch is denied as unparseable', () => {
  const state = createSessionState();
  query(state, ['src/a.ts']);
  const result = decidePatch(state, '*** Update File: src/a.ts\n@@\n-x\n+y');
  assert.equal(result.allow, false);
  assert.equal(result.code, 'ARCH_GUARD_UNPARSEABLE');
  assert.match(result.reason, /无法解析/);
});

test('outside-workspace write/edit/apply_patch targets are not blocked', () => {
  const state = createSessionState();
  assert.equal(decideWrite(state, '/tmp/scratch.txt').allow, true);
  assert.equal(decideWrite(state, '../outside/file.txt').allow, true);
  const patch = '*** Begin Patch\n*** Add File: /tmp/scratch.txt\n+hello\n*** End Patch';
  assert.equal(decidePatch(state, patch).allow, true);
  assert.equal(state.covered.size, 0);
});

test('bash writes to the workspace are denied until their targets are covered', () => {
  const state = createSessionState();
  const denied = decideBash(state, 'echo hi > src/a.ts');
  assert.equal(denied.allow, false);
  assert.deepEqual(denied.uncovered, ['src/a.ts']);
  assert.match(denied.reason, /get_context/);
  query(state, ['src/a.ts']);
  assert.equal(decideBash(state, 'echo hi > src/a.ts').allow, true);
  assert.equal(decideBash(state, 'echo hi >> src/a.ts').allow, true);
  assert.equal(decideBash(state, 'sed -i "s/a/b/" src/a.ts').allow, true);
  assert.equal(decideBash(state, 'perl -pi -e "s/a/b/" src/a.ts').allow, true);
  assert.equal(decideBash(state, 'tee src/a.ts').allow, true);
  assert.equal(decideBash(state, 'cp /tmp/src.txt src/a.ts').allow, true);
  assert.equal(decideBash(state, 'touch src/a.ts').allow, true);
  assert.equal(decideBash(state, 'rm src/a.ts').allow, true);
  assert.equal(decideBash(state, 'git add -A && git commit -m "msg"').allow, true);
});

test('covered paths do not authorize other bash writes', () => {
  const state = createSessionState();
  query(state, ['src/a.ts']);
  for (const command of [
    'echo hi > src/b.ts',
    'sed -i "s/a/b/" src/b.ts',
    'perl -pi -e "s/a/b/" src/b.ts',
    'tee src/b.ts',
    'cp /tmp/src.txt src/b.ts',
    'touch src/b.ts',
    'mkdir src/newdir',
    'rm src/b.ts',
    'ln -s src/a.ts src/link',
    'mv src/a.ts src/b.ts',
  ]) {
    const result = decideBash(state, command);
    assert.equal(result.allow, false, command);
  }
});

test('bash writes outside the workspace are allowed; quoted operators are not writes', () => {
  const state = createSessionState();
  assert.equal(decideBash(state, 'echo hi > /tmp/out.txt').allow, true);
  assert.equal(decideBash(state, 'rm -rf /tmp/scratch').allow, true);
  assert.equal(decideBash(state, 'cp /tmp/a /tmp/b').allow, true);
  assert.equal(decideBash(state, 'echo hi > /dev/null').allow, true);
  assert.equal(decideBash(state, 'echo "a > b"').allow, true);
  assert.equal(decideBash(state, 'echo hi >&2').allow, true);
  assert.equal(decideBash(state, 'git status && git diff').allow, true);
  assert.equal(decideBash(state, 'git commit -m "msg"').allow, true);
});

test('uncertain bash targets are rejected conservatively and can be exempted by a blocking question', () => {
  const state = createSessionState();
  query(state, ['src/a.ts']);
  for (const command of [
    'git apply changes.diff',
    'echo hi > "$TARGET"',
    'sed -i "s/a/b/" src/*.ts',
    'rm -rf "$DIR"',
    'git switch main',
    'git reset --hard HEAD',
    'git checkout main',
    'git stash',
    'git stash push',
  ]) {
    const result = decideBash(state, command);
    assert.equal(result.allow, false, command);
  }
  const apply = decideBash(state, 'git apply changes.diff');
  assert.match(apply.reason, /无法安全判断/);
  ask(state, 'repowise 索引不可用，被阻塞，无法查询路径，是否先用 git apply 继续？');
  assert.equal(decideBash(state, 'git apply changes.diff').allow, true);
  assert.equal(decideBash(state, 'echo hi > "$TARGET"').allow, true);
});

test('git checkout/restore/reset paths are allowed only when their paths are covered', () => {
  const state = createSessionState();
  assert.equal(decideBash(state, 'git checkout -- src/a.ts').allow, false);
  assert.equal(decideBash(state, 'git restore src/a.ts').allow, false);
  query(state, ['src/a.ts']);
  assert.equal(decideBash(state, 'git checkout -- src/a.ts').allow, true);
  assert.equal(decideBash(state, 'git restore src/a.ts').allow, true);
  assert.equal(decideBash(state, 'git restore src/b.ts').allow, false);
  assert.equal(decideBash(state, 'git reset --hard HEAD').allow, false);
  assert.equal(decideBash(state, 'git stash list').allow, true);
  assert.equal(decideBash(state, 'git stash show').allow, true);
});

test('bash -c, cd, and heredocs resolve or strip targets correctly', () => {
  const state = createSessionState();
  assert.equal(decideBash(state, 'bash -c "echo hi > src/a.ts"').allow, false);
  query(state, ['src/a.ts']);
  assert.equal(decideBash(state, 'bash -c "echo hi > src/a.ts"').allow, true);

  const cdState = createSessionState();
  const cdDenied = decideBash(cdState, 'cd src && echo hi > a.ts');
  assert.equal(cdDenied.allow, false);
  assert.deepEqual(cdDenied.uncovered, ['src/a.ts']);
  query(cdState, ['a.ts']);
  assert.equal(decideBash(cdState, 'cd src && echo hi > a.ts').allow, false);
  query(cdState, ['src/a.ts']);
  assert.equal(decideBash(cdState, 'cd src && echo hi > a.ts').allow, true);

  const heredoc = "cat <<'EOF' > src/a.ts\nhello > world\nEOF";
  const hState = createSessionState();
  const hDenied = decideBash(hState, heredoc);
  assert.equal(hDenied.allow, false);
  assert.deepEqual(hDenied.uncovered, ['src/a.ts']);
  assert.doesNotMatch(hDenied.reason, /world/);
  query(hState, ['src/a.ts']);
  assert.equal(decideBash(hState, heredoc).allow, true);
});

test('successful ask_user_question with a blocking-reason keyword grants a session exemption', () => {
  const state = createSessionState();
  const noMatch = ask(state, '是否继续？');
  assert.equal(noMatch.action, 'none');
  assert.equal(state.exempt, null);
  assert.equal(decideWrite(state, 'src/a.ts').allow, false);

  const failed = ask(state, 'repowise 索引不可用，被阻塞，无法查询', { result: failResult() });
  assert.equal(failed.action, 'none');
  assert.equal(state.exempt, null);

  const matched = ask(state, 'repowise 索引不可用，被阻塞，无法查询相关路径，是否继续？');
  assert.equal(matched.action, 'exempted');
  assert.ok(['阻塞', 'repowise'].includes(matched.keyword));
  assert.notEqual(state.exempt, null);
  assert.equal(decideWrite(state, 'src/anywhere.ts').allow, true);
  assert.equal(decideBash(state, 'echo hi > src/anywhere.ts').allow, true);
  assert.equal(decideBash(state, 'echo hi > "$UNKNOWN"').allow, true);
});

test('exemption keywords are matched case-insensitively and only from question text', () => {
  const state = createSessionState();
  const headerOnly = ask(state, '是否继续？', { header: 'BLOCKED by repowise' });
  assert.equal(headerOnly.action, 'none');
  assert.equal(state.exempt, null);
  const matched = ask(state, 'BLOCKED: repowise index unavailable; 索引不可用');
  assert.equal(matched.action, 'exempted');
});

test('state persists across arbitrary calls and unrelated tool results (no per-message reset)', () => {
  const state = createSessionState();
  query(state, ['src/a.ts']);
  observe(state, 'read', { file_path: 'src/a.ts' });
  observe(state, 'bash', { command: 'git status' }, { result: foregroundResult(0) });
  assert.equal(observe(state, 'write', { file_path: 'src/a.ts' }).action, 'none');
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  assert.equal(state.covered.size, 1);
  assert.equal(state.resetCount, 0);
});

test('successful git commit resets coverage and exemption; failed commits do not', () => {
  const state = createSessionState();
  query(state, ['src/a.ts']);
  const failed = commit(state, 'git commit -m "msg"', { result: foregroundResult(1) });
  assert.equal(failed.action, 'none');
  assert.equal(state.covered.size, 1);
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);

  const dryRun = commit(state, 'git commit --dry-run', { result: foregroundResult(0) });
  assert.equal(dryRun.action, 'none');
  assert.equal(state.covered.size, 1);

  const echoed = commit(state, 'echo "git commit"', { result: foregroundResult(0) });
  assert.equal(echoed.action, 'none');
  assert.equal(state.covered.size, 1);

  const reset = commit(state, 'git commit -m "msg"', { result: foregroundResult(0) });
  assert.equal(reset.action, 'reset');
  assert.equal(state.covered.size, 0);
  assert.equal(state.resetCount, 1);
  assert.equal(state.lastResetReason, 'commit');
  assert.equal(decideWrite(state, 'src/a.ts').allow, false);

  ask(state, '阻塞：repowise 不可用');
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  commit(state, 'git commit --allow-empty -m "msg"', { result: foregroundResult(0) });
  assert.equal(state.exempt, null);
  assert.equal(decideWrite(state, 'src/a.ts').allow, false);
});

test('git commit reset also applies to run_code-style nested bash executions', () => {
  const state = createSessionState();
  query(state, ['src/a.ts']);
  const nestedExec = {
    name: 'bash',
    arguments: { command: 'git commit -m "nested"' },
    agent: { id: 'session-1', session: { header: { cwd: ROOT } } },
    callId: 'sub-call-1',
    rootCallId: 'root-call-1',
    parent: { token: Symbol('parent-token') },
  };
  const result = handleToolResult(nestedExec, foregroundResult(0), state, undefined, makeRuntime({ readHead: () => 'head-2' }));
  assert.equal(result.action, 'reset');
  assert.equal(decideWrite(state, 'src/a.ts').allow, false);
  assert.equal(state.covered.size, 0);
});

test('background/promoted commit results do not reset until HEAD changes at the next guarded write', () => {
  const state = createSessionState();
  query(state, ['src/a.ts']);
  const background = commit(state, 'git commit -m "bg"', {
    result: okResult({ kind: 'background', jobId: 'job-1', cwd: ROOT }),
    runtime: makeRuntime({ readHead: () => 'head-1' }),
  });
  assert.equal(background.action, 'none');
  assert.equal(state.covered.size, 1);
  const afterHead = decideWrite(state, 'src/a.ts', { runtime: makeRuntime({ readHead: () => 'head-2' }) });
  assert.equal(afterHead.allow, false);
  assert.equal(state.covered.size, 0);
  assert.equal(state.lastResetReason, 'head-change');
});

test('HEAD change fallback resets coverage even when the commit was not observed', () => {
  const state = createSessionState();
  query(state, ['src/a.ts'], { runtime: makeRuntime({ readHead: () => 'H1' }) });
  assert.equal(state.lastHead, 'H1');
  const denied = decideWrite(state, 'src/a.ts', { runtime: makeRuntime({ readHead: () => 'H2' }) });
  assert.equal(denied.allow, false);
  assert.equal(state.covered.size, 0);
  assert.equal(state.lastResetReason, 'head-change');
  assert.equal(state.lastHead, 'H2');
  query(state, ['src/a.ts'], { runtime: makeRuntime({ readHead: () => 'H2' }) });
  assert.equal(decideWrite(state, 'src/a.ts', { runtime: makeRuntime({ readHead: () => 'H2' }) }).allow, true);
});

test('a repo that had no commits (null HEAD) resets coverage after its first commit appears', () => {
  const state = createSessionState();
  query(state, ['src/a.ts'], { runtime: makeRuntime({ readHead: () => null }) });
  assert.equal(state.lastHead, null);
  const denied = decideWrite(state, 'src/a.ts', { runtime: makeRuntime({ readHead: () => 'H-first' }) });
  assert.equal(denied.allow, false);
  assert.equal(state.covered.size, 0);
});

test('state is isolated per session/agent id; subagents use a different key', () => {
  const stateA = createSessionState();
  const stateB = createSessionState();
  query(stateA, ['src/a.ts'], { agentId: 'agent-A' });
  assert.equal(decideWrite(stateA, 'src/a.ts', { agentId: 'agent-A' }).allow, true);
  assert.equal(decideWrite(stateB, 'src/a.ts', { agentId: 'agent-B' }).allow, false);
  assert.notEqual(sessionKey(makeExec('write', {}, 'agent-A')), sessionKey(makeExec('write', {}, 'subagent-child')));
  assert.notEqual(sessionKey(makeExec('write', {}, 'agent-A')), sessionKey(makeExec('write', {}, 'agent-B')));
  assert.equal(sessionKey(makeExec('write', {}, 'agent-A')), 'agent:agent-A');
});

test('configuration can change query/write/bash/ask tool names and reset behavior', () => {
  const state = createSessionState();
  const config = { queryTools: ['custom_query'] };
  const ignored = query(state, ['src/a.ts'], { tool: 'custom_query' });
  assert.equal(ignored.action, 'none');
  assert.equal(decideWrite(state, 'src/a.ts').allow, false);
  query(state, ['src/a.ts'], { tool: 'custom_query', config });
  assert.equal(decideWrite(state, 'src/a.ts', { config }).allow, true);
  assert.equal(decideWrite(state, 'src/a.ts').allow, true);
  assert.equal(decideBash(state, 'echo hi > src/a.ts', { config: { guardBash: false } }).allow, true);

  const askState = createSessionState();
  ask(askState, 'custom-reason 说明', { config: { exemptionKeywords: ['custom-reason'] } });
  assert.equal(decideWrite(askState, 'src/a.ts', { config: { exemptionKeywords: ['custom-reason'] } }).allow, true);

  const headState = createSessionState();
  query(headState, ['src/a.ts'], { runtime: makeRuntime({ readHead: () => 'H1' }) });
  assert.equal(decideWrite(headState, 'src/a.ts', {
    runtime: makeRuntime({ readHead: () => 'H2' }),
    config: { resetOnHeadChange: false },
  }).allow, true);

  const commitState = createSessionState();
  query(commitState, ['src/a.ts']);
  commit(commitState, 'git commit -m "msg"', { config: { resetOnCommit: false } });
  assert.equal(decideWrite(commitState, 'src/a.ts').allow, true);
});

test('default config is normalized and can be overridden by row config', () => {
  const defaults = normalizeConfig(undefined);
  assert.deepEqual(defaults.queryTools, ['mcp__repowise__get_context', 'mcp__repowise__get_risk']);
  assert.deepEqual(defaults.exemptionKeywords, ['阻塞', 'repowise', 'get_context', 'get_risk', '索引', 'blocked', 'blocking', 'block']);
  assert.equal(defaults.guardBash, true);
  assert.equal(defaults.resetOnCommit, true);
  assert.equal(defaults.resetOnHeadChange, true);
  const custom = normalizeConfig({ queryTools: [' a ', 'a', ''], guardBash: false });
  assert.deepEqual(custom.queryTools, ['a']);
  assert.equal(custom.guardBash, false);
});

test('bash workdir argument moves relative target resolution', () => {
  const state = createSessionState();
  query(state, ['src/a.ts']);
  assert.equal(decideBash(state, 'echo hi > a.ts', { workdir: 'src' }).allow, true);
  assert.equal(decideBash(state, 'echo hi > a.ts', { workdir: 'other' }).allow, false);
});

test('outside bash workdir: relative writes resolve outside the workspace', () => {
  const state = createSessionState();
  assert.equal(decideBash(state, 'echo hi > scratch.txt', { workdir: '/tmp' }).allow, true);
});
