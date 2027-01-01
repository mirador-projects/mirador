import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, createSessionState } from '../index.js';
import { ask, decideBash, decideWrite, makeRuntime, query } from './helpers.mjs';

const cleanRuntime = () => makeRuntime({ isWorkingTreeClean: () => true });
const dirtyRuntime = () => makeRuntime({ isWorkingTreeClean: () => false });

test('clean worktree allows git switch and git cherry-pick', () => {
  const state = createSessionState();
  assert.equal(decideBash(state, 'git switch feat/graph', { runtime: cleanRuntime() }).allow, true);
  assert.equal(decideBash(state, 'git cherry-pick 047dc01 73da37f', { runtime: cleanRuntime() }).allow, true);
  assert.equal(decideBash(state, 'git switch -c feat/next main', { runtime: cleanRuntime() }).allow, true);
  assert.equal(decideBash(state, 'git cherry-pick --continue', { runtime: cleanRuntime() }).allow, true);
});

test('dirty worktree blocks git switch and git cherry-pick with dirty code', () => {
  for (const command of ['git switch feat/graph', 'git cherry-pick 047dc01', 'git switch -c x main']) {
    const state = createSessionState();
    const result = decideBash(state, command, { runtime: dirtyRuntime() });
    assert.equal(result.allow, false, command);
    assert.equal(result.code, 'ARCH_GUARD_DIRTY_WORKTREE');
    assert.match(result.reason, /工作树不干净/);
    assert.deepEqual(result.cleanBlocked, command.startsWith('git cherry-pick') ? ['git cherry-pick'] : ['git switch']);
  }
});

test('clean probe unavailable fails closed', () => {
  const state = createSessionState();
  const result = decideBash(state, 'git switch main', { runtime: makeRuntime() });
  assert.equal(result.allow, false);
  assert.equal(result.code, 'ARCH_GUARD_DIRTY_WORKTREE');
});

test('only switch and cherry-pick are exempted; other unknown git writes remain blocked when clean', () => {
  for (const command of ['git merge main', 'git rebase main', 'git reset --hard HEAD', 'git checkout main', 'git clean -fd', 'git stash push']) {
    const state = createSessionState();
    const result = decideBash(state, command, { runtime: cleanRuntime() });
    assert.equal(result.allow, false, command);
    assert.equal(result.code, 'ARCH_GUARD_UNCOVERED');
  }
});

test('clean migration still needs coverage for other writes in the same command', () => {
  const state = createSessionState();
  const denied = decideBash(state, 'git switch main && echo hi > src/a.ts', { runtime: cleanRuntime() });
  assert.equal(denied.allow, false);
  assert.deepEqual(denied.uncovered, ['src/a.ts']);
  assert.deepEqual(denied.cleanBlocked, undefined);
  query(state, ['src/a.ts']);
  assert.equal(decideBash(state, 'git switch main && echo hi > src/a.ts', { runtime: cleanRuntime() }).allow, true);
});

test('dirty worktree denial combines cleanBlocked and uncovered paths and can still be exempted', () => {
  const state = createSessionState();
  const denied = decideBash(state, 'git switch main && echo hi > src/a.ts', { runtime: dirtyRuntime() });
  assert.equal(denied.allow, false);
  assert.deepEqual(denied.uncovered, ['src/a.ts']);
  assert.deepEqual(denied.cleanBlocked, ['git switch']);
  assert.match(denied.reason, /工作树不干净/);
  ask(state, 'repowise 索引不可用，分支迁移被阻塞，是否豁免？');
  assert.equal(decideBash(state, 'git switch main', { runtime: dirtyRuntime() }).allow, true);
});

test('write tools remain unaffected by clean worktree', () => {
  const state = createSessionState();
  assert.equal(decideWrite(state, 'src/a.ts', { runtime: cleanRuntime() }).allow, false);
});

test('Host clean probe reflects real git worktree state (clean, dirty, untracked, non-repo)', () => {
  const root = mkdtempSync(join(tmpdir(), 'arch-guard-clean-'));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
  const guardFor = () => {
    let guardFn;
    const ctx = {
      get: () => undefined,
      effect: () => {},
      logger: { warn: () => {} },
      tools: { guard(fn) { guardFn = fn; return () => {}; } },
      on() { return () => {}; },
    };
    apply(ctx, {});
    let n = 0;
    return (command, cwd = root) => {
      n += 1;
      return guardFn({ name: 'bash', arguments: { command }, agent: { id: `probe-${n}`, session: { header: { cwd } } } });
    };
  };
  try {
    git('init', '-q');
    git('config', 'user.email', 'guard@example.com');
    git('config', 'user.name', 'Guard');
    writeFileSync(join(root, 'a.txt'), 'base\n');
    git('add', 'a.txt');
    git('commit', '-qm', 'init');
    const guard = guardFor();
    assert.equal(guard('git switch -c probe'), undefined);
    writeFileSync(join(root, 'a.txt'), 'modified\n');
    assert.match(guard('git switch -c probe') ?? '', /工作树不干净/);
    git('add', 'a.txt');
    assert.match(guard('git cherry-pick abc123') ?? '', /工作树不干净/);
    git('reset', '--hard', 'HEAD');
    writeFileSync(join(root, 'untracked.txt'), 'x');
    assert.match(guard('git switch -c probe') ?? '', /工作树不干净/);
    unlinkSync(join(root, 'untracked.txt'));
    assert.equal(guard('git switch -c probe'), undefined);
    const nonRepo = mkdtempSync(join(tmpdir(), 'arch-guard-nonrepo-'));
    try {
      assert.match(guard('git switch -c probe', nonRepo) ?? '', /工作树不干净/);
    } finally {
      rmSync(nonRepo, { recursive: true, force: true });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
