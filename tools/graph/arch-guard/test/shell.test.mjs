import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { parseApplyPatch } from '../lib/paths.js';
import { analyzeBashCommand, isCommitCommand } from '../lib/shell.js';

const REPO = path.resolve('/repo');
const OUTSIDE = path.resolve('/tmp');
const R = (...parts) => path.join(REPO, ...parts);
const OPTIONS = { cwd: REPO, root: REPO, homeDir: path.resolve('/home/tester'), platform: 'linux' };

test('parseApplyPatch extracts Add, Update, Delete and Move paths', () => {
  const patch = [
    '*** Begin Patch',
    '*** Add File: a.txt',
    '+hello',
    '*** Update File: b.txt',
    '*** Move to: c.txt',
    '@@',
    '-old',
    '+new',
    '*** Delete File: d.txt',
    '*** End Patch',
  ].join('\n');
  assert.deepEqual(parseApplyPatch(patch), { ok: true, paths: ['a.txt', 'b.txt', 'c.txt', 'd.txt'] });
});

test('parseApplyPatch supports the heredoc wrapper and rejects missing markers', () => {
  const wrapped = ["<<'EOF'", '*** Begin Patch', '*** Delete File: a.txt', '*** End Patch', 'EOF'].join('\n');
  assert.deepEqual(parseApplyPatch(wrapped), { ok: true, paths: ['a.txt'] });
  assert.equal(parseApplyPatch('*** Add File: a.txt').ok, false);
  assert.equal(parseApplyPatch(null).ok, false);
});

test('parseApplyPatch rejects malformed bodies instead of returning a partial list', () => {
  const bad = ['*** Begin Patch', '*** Add File: a.txt', 'not-added', '*** Update File: b.txt', '*** End Patch'].join('\n');
  assert.equal(parseApplyPatch(bad).ok, false);
  const emptyPath = ['*** Begin Patch', '*** Add File: ', '+x', '*** End Patch'].join('\n');
  assert.equal(parseApplyPatch(emptyPath).ok, false);
});

test('analyzeBashCommand detects redirection, tee, cp, mv, rm, mkdir, touch, ln', () => {
  const cases = [
    ['echo hi > src/a.ts', [R('src/a.ts')]],
    ['echo hi >> src/a.ts', [R('src/a.ts')]],
    ['tee -a src/a.ts', [R('src/a.ts')]],
    ['cp /tmp/x src/a.ts', [R('src/a.ts')]],
    ['mv src/a.ts src/b.ts', [R('src/a.ts'), R('src/b.ts')]],
    ['rm -rf src/a.ts', [R('src/a.ts')]],
    ['mkdir -p src/newdir', [R('src/newdir')]],
    ['touch -d "2027-01-01" src/a.ts', [R('src/a.ts')]],
    ['ln -s src/a.ts src/link', [R('src/link')]],
  ];
  for (const [command, expected] of cases) {
    const result = analyzeBashCommand(command, OPTIONS);
    assert.deepEqual(result.inside, expected, command);
    assert.deepEqual(result.unknown, [], command);
  }
});

test('analyzeBashCommand detects sed -i and perl -i operands', () => {
  assert.deepEqual(analyzeBashCommand('sed -i "s/a/b/" src/a.ts', OPTIONS).inside, [R('src/a.ts')]);
  assert.deepEqual(analyzeBashCommand('sed -i -e "s/a/b/" src/a.ts src/b.ts', OPTIONS).inside, [R('src/a.ts'), R('src/b.ts')]);
  assert.deepEqual(analyzeBashCommand("sed -i '' 's/a/b/' src/a.ts", OPTIONS).inside, [R('src/a.ts')]);
  assert.deepEqual(analyzeBashCommand('perl -pi -e "s/a/b/" src/a.ts', OPTIONS).inside, [R('src/a.ts')]);
  assert.deepEqual(analyzeBashCommand('perl -i -pe "s/a/b/" src/a.ts', OPTIONS).inside, [R('src/a.ts')]);
  assert.deepEqual(analyzeBashCommand('sed "s/a/b/" src/a.ts', OPTIONS).inside, []);
});

test('analyzeBashCommand distinguishes inside, outside, and unknown targets', () => {
  assert.deepEqual(analyzeBashCommand('echo hi > /tmp/out.txt', OPTIONS).inside, []);
  assert.deepEqual(analyzeBashCommand('echo hi > src/a.ts', OPTIONS).inside, [R('src/a.ts')]);
  assert.equal(analyzeBashCommand('echo hi > "$TARGET"', OPTIONS).unknown.length, 1);
  assert.equal(analyzeBashCommand('git apply x.diff', OPTIONS).unknown.length, 1);
  assert.equal(analyzeBashCommand('sed -i "s/a/b/" src/*.ts', OPTIONS).unknown.length, 1);
  assert.deepEqual(analyzeBashCommand('rm /tmp/a', OPTIONS).inside, []);
  assert.deepEqual(analyzeBashCommand('echo "a > b"', OPTIONS).inside, []);
});

test('analyzeBashCommand tracks cd, subshells, and nested shells', () => {
  assert.deepEqual(analyzeBashCommand('cd src && echo hi > a.ts', OPTIONS).inside, [R('src/a.ts')]);
  assert.deepEqual(analyzeBashCommand('(cd src && echo hi > a.ts) && echo hi > b.ts', OPTIONS).inside, [R('src/a.ts'), R('b.ts')]);
  assert.deepEqual(analyzeBashCommand('bash -c "echo hi > src/a.ts"', OPTIONS).inside, [R('src/a.ts')]);
  assert.deepEqual(analyzeBashCommand('sh -lc "cd src && echo hi > a.ts"', OPTIONS).inside, [R('src/a.ts')]);
});

test('heredoc bodies are not parsed as commands', () => {
  const command = "cat <<'EOF' > src/a.ts\necho hi > src/inside-heredoc.ts\nEOF";
  const result = analyzeBashCommand(command, OPTIONS);
  assert.deepEqual(result.inside, [R('src/a.ts')]);
  assert.deepEqual(result.unknown, []);
});

test('git write subcommands: checkout/restore paths are extracted, switch/reset/apply are unknown', () => {
  assert.deepEqual(analyzeBashCommand('git checkout -- src/a.ts', OPTIONS).inside, [R('src/a.ts')]);
  assert.deepEqual(analyzeBashCommand('git restore src/a.ts', OPTIONS).inside, [R('src/a.ts')]);
  assert.deepEqual(analyzeBashCommand('git reset HEAD -- src/a.ts', OPTIONS).inside, [R('src/a.ts')]);
  assert.equal(analyzeBashCommand('git checkout main', OPTIONS).unknown.length, 1);
  const switchResult = analyzeBashCommand('git switch main', OPTIONS);
  assert.deepEqual(switchResult.unknown, []);
  assert.deepEqual(switchResult.cleanOnly, ['git switch']);
  const cherry = analyzeBashCommand('git cherry-pick abc123', OPTIONS);
  assert.deepEqual(cherry.unknown, []);
  assert.deepEqual(cherry.cleanOnly, ['git cherry-pick']);
  const mixed = analyzeBashCommand('git switch main && git reset --hard HEAD', OPTIONS);
  assert.equal(mixed.unknown.length, 1);
  assert.deepEqual(mixed.cleanOnly, ['git switch']);
  assert.equal(analyzeBashCommand('git reset --hard HEAD', OPTIONS).unknown.length, 1);
  assert.equal(analyzeBashCommand('git apply x.diff', OPTIONS).unknown.length, 1);
  assert.deepEqual(analyzeBashCommand('git commit -m "x"', OPTIONS).inside, []);
  assert.deepEqual(analyzeBashCommand('git add -A && git commit -m "x"', OPTIONS).inside, []);
});

test('git commit detection handles wrappers, -C, chained commands and exclusions', () => {
  for (const command of [
    'git commit -m "msg"',
    'git -C /repo commit -m "msg"',
    'git commit --amend --no-edit',
    'cd /repo && git add -A && git commit -m "msg"',
    'env FOO=bar git commit -m "msg"',
    'bash -c "git commit -m msg"',
    'git commit && git push',
  ]) {
    assert.equal(isCommitCommand(command), true, command);
  }
  for (const command of [
    'echo "git commit"',
    'git status',
    'git log --grep commit',
    'git commit --dry-run -m "msg"',
    'git commit --help',
    'git commit-tree HEAD^{tree} -m x',
    'echo git commit -m x',
  ]) {
    assert.equal(isCommitCommand(command), false, command);
  }
});

test('analyzeBashCommand respects workdir and unknown workdir', () => {
  assert.deepEqual(analyzeBashCommand('echo hi > a.ts', { ...OPTIONS, cwd: path.join(REPO, 'src') }).inside, [R('src/a.ts')]);
  assert.deepEqual(analyzeBashCommand('echo hi > a.ts', { ...OPTIONS, cwd: OUTSIDE }).inside, []);
  const unknown = analyzeBashCommand('echo hi > a.ts', { ...OPTIONS, cwdUnknown: true });
  assert.equal(unknown.inside.length, 0);
  assert.equal(unknown.unknown.length, 1);
});
