import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { REPO } from '../../support/harness.mjs';

function run(command, args, options = {}) {
  const { env = {}, ...rest } = options;
  // The outer runner sets these for its own child mode. Never leak them into
  // nested commands: a nested `run-feature --list` would otherwise enter child
  // mode and recursively execute this very scenario.
  const baseEnv = { ...process.env };
  delete baseEnv.MIRADOR_FEATURE_CHILD;
  delete baseEnv.MIRADOR_FEATURE_MODULE;
  delete baseEnv.MIRADOR_FEATURE_IDS;
  return spawnSync(command, args, {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 180000,
    ...rest,
    env: { ...baseEnv, ...env },
  });
}

function expectExit(t, name, result) {
  t.eq(name, result.status, 0, `${result.stderr || ''}${result.stdout || ''}`.slice(-1000));
}

export const features = [
  {
    id: 'DLV-04',
    title: '工程门禁与依赖审计',
    browser: false,
    async run(t) {
      const typecheck = run('npm', ['--prefix', 'web', 'run', 'typecheck']);
      expectExit(t, 'web typecheck gate exits 0', typecheck);

      const fmt = run('cargo', ['fmt', '--all', '--check']);
      expectExit(t, 'cargo fmt --check exits 0', fmt);

      const map = run(process.execPath, ['tests/check-feature-map.mjs']);
      expectExit(t, 'feature map gate exits 0', map);
      t.includes('feature map gate validates all features', map.stdout, 'feature map OK');
      t.includes('feature map gate counts 88 features', map.stdout, '88 features');

      const docs = run(process.execPath, ['tests/check-doc-links.mjs']);
      expectExit(t, 'doc link gate exits 0', docs);
      t.includes('doc link gate reports checked links', docs.stdout, 'doc links: ok');

      const contracts = run(process.execPath, ['tests/check-source-contracts.mjs']);
      expectExit(t, 'source contracts gate exits 0', contracts);
      t.includes(
        'source contracts gate reports every cross-layer check',
        contracts.stdout,
        'source contracts OK',
      );

      const standards = run(process.execPath, ['tests/check-code-standards.mjs']);
      expectExit(t, 'code standards gate exits 0', standards);

      const runAll = await readFile(join(REPO, 'tests/run-all.sh'), 'utf8');
      t.includes('run-all runs clippy', runAll, 'cargo clippy --all-targets --locked -- -D warnings');
      t.includes('run-all runs audit', runAll, 'cargo audit');
      t.includes('run-all runs deny', runAll, 'cargo deny check advisories licenses bans sources');
      t.includes('run-all runs feature suites', runAll, 'node tests/run-feature.mjs');
      t.includes('run-all runs source contracts', runAll, 'node tests/check-source-contracts.mjs');
      t.includes('run-all writes a fixed local log', runAll, '.logs/run-all.log');
      t.includes('run-all log path is overridable', runAll, 'MIRADOR_RUN_ALL_LOG');
      const gitignore = await readFile(join(REPO, '.gitignore'), 'utf8');
      t.includes('.gitignore excludes local logs', gitignore, '/.logs/');
      t.excludes('.gitignore does not exclude table-width evidence', gitignore, '/docs/testing/evidence/2026-12-27/table-width/');
      const ci = await readFile(join(REPO, '.github/workflows/ci.yml'), 'utf8');
      t.includes('CI runs clippy', ci, 'cargo clippy --all-targets --locked -- -D warnings');
      t.includes('CI runs audit', ci, 'cargo audit');
      t.includes('CI runs deny', ci, 'cargo deny check advisories licenses bans sources');
      t.includes('CI runs feature map', ci, 'node tests/check-feature-map.mjs');
      t.includes('CI runs source contracts', ci, 'node tests/check-source-contracts.mjs');
      const deny = await readFile(join(REPO, 'deny.toml'), 'utf8');
      t.includes('deny policy covers advisories', deny, '[advisories]');
      t.includes('deny policy covers licenses', deny, '[licenses]');
      t.includes('deny policy covers sources', deny, '[sources]');
    },
  },
  {
    id: 'DLV-05',
    title: '性能预算与测试基础设施',
    browser: false,
    async run(t) {
      const taxonomy = JSON.parse(await readFile(join(REPO, 'tests/feature-taxonomy.json'), 'utf8'));
      const ids = taxonomy.categories.flatMap((category) => category.subcategories.flatMap((subcategory) => subcategory.features.map((feature) => feature.id)));
      const listed = run(process.execPath, ['tests/run-feature.mjs', '--list']);
      expectExit(t, 'run-feature --list exits 0', listed);
      const listedIds = listed.stdout
        .split('\n')
        .map((line) => line.split('\t')[0])
        .filter((id) => /^[A-Z][A-Z0-9]*-\d{2,}$/.test(id));
      t.eq('run-feature discovers every taxonomy feature', listedIds.sort(), [...ids].sort());
      t.eq('run-feature discovers 88 features', listedIds.length, 88);
      t.includes('--list includes RUN-10', listed.stdout, 'RUN-10');
      t.includes('--list includes DLV-05', listed.stdout, 'DLV-05');

      const perf = run(process.execPath, ['tests/perf-source.mjs'], { timeout: 180000 });
      expectExit(t, 'source performance budgets exit 0', perf);
      t.includes('performance budgets passed', perf.stdout, 'performance budgets passed');
      for (const label of ['100 KB text', '1 MB text', '10 MB text', '1 MB Rust']) {
        t.includes(`performance run covers ${label}`, perf.stdout, label);
      }
      const readme = await readFile(join(REPO, 'tests/README.md'), 'utf8');
      t.includes('tests README is the functional test guide', readme, 'tests/feature-taxonomy.json');
      t.includes('tests README documents the runner', readme, 'tests/run-feature.mjs');
      t.includes('tests README documents fixture isolation', readme, 'copyFixture');
    },
  },
];
