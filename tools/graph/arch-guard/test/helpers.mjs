import { decide, handleToolResult } from '../index.js';

export const ROOT = '/repo';

export function makeExec(name, args = {}, agentId = 'session-1') {
  return {
    name,
    arguments: args,
    agent: { id: agentId, session: { header: { cwd: ROOT } } },
  };
}

export function makeRuntime(overrides = {}) {
  return {
    cwd: ROOT,
    platform: 'linux',
    homeDir: '/home/tester',
    readHead: () => 'head-1',
    ...overrides,
  };
}

export function okResult(value = {}) {
  return { isError: false, value, content: [] };
}

export function failResult() {
  return { isError: true, error: { message: 'failed' }, content: [] };
}

export function foregroundResult(exitCode = 0) {
  return okResult({ kind: 'foreground', cwd: ROOT, exitCode, timedOut: false, aborted: false, signal: null });
}

export function query(state, targets, {
  tool = 'mcp__repowise__get_context',
  key = 'targets',
  agentId = 'session-1',
  runtime = makeRuntime(),
  result = okResult({}),
  config,
} = {}) {
  return handleToolResult(makeExec(tool, { [key]: targets }, agentId), result, state, config, runtime);
}

export function ask(state, question, {
  agentId = 'session-1',
  runtime = makeRuntime(),
  result = okResult({ answers: [] }),
  config,
  header,
} = {}) {
  const entry = { id: 'q1', question };
  if (header !== undefined) entry.header = header;
  return handleToolResult(makeExec('ask_user_question', { questions: [entry] }, agentId), result, state, config, runtime);
}

export function commit(state, command = 'git commit -m "msg"', {
  runtime = makeRuntime({ readHead: () => 'head-2' }),
  result = foregroundResult(0),
  agentId = 'session-1',
  config,
} = {}) {
  return handleToolResult(makeExec('bash', { command }, agentId), result, state, config, runtime);
}

export function observe(state, name, args, {
  result = okResult({}),
  runtime = makeRuntime(),
  agentId = 'session-1',
  config,
} = {}) {
  return handleToolResult(makeExec(name, args, agentId), result, state, config, runtime);
}

export function decideWrite(state, filePath, {
  tool = 'write',
  runtime = makeRuntime(),
  agentId = 'session-1',
  config,
} = {}) {
  return decide(makeExec(tool, { file_path: filePath }, agentId), state, config, runtime);
}

export function decidePatch(state, input, { runtime = makeRuntime(), agentId = 'session-1', config } = {}) {
  return decide(makeExec('apply_patch', { input }, agentId), state, config, runtime);
}

export function decideBash(state, command, {
  workdir,
  runtime = makeRuntime(),
  agentId = 'session-1',
  config,
} = {}) {
  const args = { command };
  if (workdir !== undefined) args.workdir = workdir;
  return decide(makeExec('bash', args, agentId), state, config, runtime);
}
