import test from 'node:test';
import assert from 'node:assert/strict';
import { Config, apply } from '../index.js';
import { createStandardConfigSchema, normalizeConfig } from '../lib/config.js';
import { foregroundResult, makeExec, mcpResult, okResult, resolvedTargets, ROOT } from './helpers.mjs';

function createHost(config) {
  let guardFn;
  const listeners = [];
  const ctx = {
    get: () => undefined,
    effect: () => {},
    logger: { warn: () => {} },
    tools: {
      guard(fn) {
        guardFn = fn;
        return () => {};
      },
    },
    on(event, fn, options) {
      if (event === 'tools/result') listeners.push({ fn, options });
      return () => {};
    },
  };
  apply(ctx, config);
  return {
    guard: exec => guardFn(exec),
    result: (exec, result) => { for (const listener of listeners) listener.fn(exec, result); },
    listeners,
  };
}

test('Host apply registers one global tools/result listener and a monotonic guard', () => {
  const host = createHost({});
  assert.equal(host.listeners.length, 1);
  assert.equal(host.listeners[0].options.global, true);
  const write = makeExec('write', { file_path: 'src/a.ts' }, 'agent-1');
  const denied = host.guard(write);
  assert.equal(typeof denied, 'string');
  assert.match(denied, /src\/a\.ts/);
});

test('Host wiring: get_context result covers a write, commit resets, ask exemption allows', () => {
  const host = createHost({});
  const agent = 'agent-1';
  const write = makeExec('write', { file_path: 'src/a.ts' }, agent);
  assert.equal(typeof host.guard(write), 'string');

  host.result(makeExec('mcp__repowise__get_context', { targets: ['src/a.ts'] }, agent), mcpResult(resolvedTargets(['src/a.ts'])));
  assert.equal(host.guard(write), undefined);

  host.result(makeExec('bash', { command: 'git commit -m "msg"' }, agent), foregroundResult(0));
  assert.equal(typeof host.guard(write), 'string');

  host.result(makeExec('ask_user_question', { questions: [{ id: 'q', question: 'repowise 索引不可用，被阻塞，是否继续？' }] }, agent), okResult({ answers: [] }));
  assert.equal(host.guard(write), undefined);
});

test('Host wiring isolates coverage between agents', () => {
  const host = createHost({});
  host.result(makeExec('mcp__repowise__get_context', { targets: ['src/a.ts'] }, 'agent-A'), mcpResult(resolvedTargets(['src/a.ts'])));
  assert.equal(host.guard(makeExec('write', { file_path: 'src/a.ts' }, 'agent-A')), undefined);
  assert.equal(typeof host.guard(makeExec('write', { file_path: 'src/a.ts' }, 'agent-B')), 'string');
});

test('Host wiring honours configured tool names', () => {
  const host = createHost({ queryTools: ['my_query'], writeTools: ['my_write'] });
  const write = makeExec('my_write', { file_path: 'src/a.ts' }, 'agent-1');
  assert.equal(typeof host.guard(write), 'string');
  host.result(makeExec('my_query', { targets: ['src/a.ts'] }, 'agent-1'), mcpResult(resolvedTargets(['src/a.ts'])));
  assert.equal(host.guard(write), undefined);
  assert.equal(host.guard(makeExec('write', { file_path: 'src/a.ts' }, 'agent-1')), undefined);
});

test('run_code itself is not a write tool, but its nested write call is guarded', () => {
  const host = createHost({});
  assert.equal(host.guard(makeExec('run_code', { code: 'console.log(1)' }, 'agent-1')), undefined);
  assert.equal(typeof host.guard(makeExec('write', { file_path: 'src/a.ts' }, 'agent-1')), 'string');
  host.result(makeExec('mcp__repowise__get_context', { targets: ['src/a.ts'] }, 'agent-1'), mcpResult(resolvedTargets(['src/a.ts'])));
  assert.equal(host.guard(makeExec('write', { file_path: 'src/a.ts' }, 'agent-1')), undefined);
});

test('Host wiring: a successful query result without a targets map does not allow writes', () => {
  const host = createHost({});
  const write = makeExec('write', { file_path: 'src/a.ts' }, 'agent-1');
  host.result(makeExec('mcp__repowise__get_context', { targets: ['src/a.ts'] }, 'agent-1'), okResult({}));
  assert.equal(typeof host.guard(write), 'string');
  host.result(makeExec('mcp__repowise__get_context', { targets: ['src/a.ts'] }, 'agent-1'), mcpResult({ 'src/a.ts': { error: "Target not found: 'src/a.ts'" } }));
  assert.equal(typeof host.guard(write), 'string');
  host.result(makeExec('mcp__repowise__get_context', { targets: ['src/a.ts'] }, 'agent-1'), mcpResult(resolvedTargets(['src/a.ts'])));
  assert.equal(host.guard(write), undefined);
});

test('Config accepts defaults and rejects bad shapes in the fallback Standard Schema', () => {
  const schema = createStandardConfigSchema();
  const valid = schema['~standard'].validate({});
  assert.equal(valid.issues, undefined);
  assert.deepEqual(valid.value.queryTools, ['mcp__repowise__get_context', 'mcp__repowise__get_risk']);
  const invalid = schema['~standard'].validate({ guardBash: 'yes', writeTools: ['write', 3] });
  assert.equal(invalid.issues.length, 2);
  assert.ok(Config !== undefined);
  assert.deepEqual(normalizeConfig({ writeTools: ['write', ' apply_patch '] }).writeTools, ['write', 'apply_patch']);
});

test('agentless calls use a shared fallback state and workspace cwd', () => {
  const host = createHost({});
  const exec = { name: 'write', arguments: { file_path: 'src/a.ts' } };
  assert.equal(typeof host.guard(exec), 'string');
  host.result({ name: 'mcp__repowise__get_context', arguments: { targets: ['src/a.ts'] }, agent: { id: 'agent-1' } }, mcpResult(resolvedTargets(['src/a.ts'])));
  // The result above belongs to agent-1, not the agentless fallback bucket.
  assert.equal(typeof host.guard(exec), 'string');
  assert.equal(typeof ROOT, 'string');
});
