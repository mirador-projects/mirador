import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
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
      t.includes('feature map gate counts 97 features', map.stdout, '97 features');

      const docs = run(process.execPath, ['tests/check-doc-links.mjs']);
      expectExit(t, 'doc link gate exits 0', docs);
      t.includes('doc link gate reports checked links', docs.stdout, 'doc links: ok');

      const drift = run(process.execPath, ['tests/check-doc-drift.mjs']);
      expectExit(t, 'doc drift gate exits 0', drift);
      t.includes('doc drift gate reports success', drift.stdout, 'doc drift: ok');

      const consistency = run(process.execPath, ['tests/check-doc-consistency.mjs']);
      expectExit(t, 'doc consistency gate exits 0', consistency);
      t.includes('doc consistency gate reports success', consistency.stdout, 'doc consistency: ok');

      const contracts = run(process.execPath, ['tests/check-source-contracts.mjs']);
      expectExit(t, 'source contracts gate exits 0', contracts);
      t.includes(
        'source contracts gate reports every cross-layer check',
        contracts.stdout,
        'source contracts OK',
      );

      const architecture = run(process.execPath, ['tests/check-architecture.mjs'], { timeout: 180000 });
      expectExit(t, 'architecture gate exits 0', architecture);
      t.includes('architecture gate reports success', architecture.stdout, 'architecture OK');
      t.excludes('architecture gate has no warning tier', architecture.stdout, 'WARN');
      t.excludes('architecture gate has no skipped rules', architecture.stdout, 'SKIP');

      const archIndex = run(process.execPath, ['tools/graph/arch-index/selftest.mjs'], { timeout: 120000 });
      expectExit(t, 'arch-index selftest exits 0', archIndex);
      t.includes('arch-index selftest reports success', archIndex.stdout, 'selftest OK');

      const standards = run(process.execPath, ['tests/check-code-standards.mjs']);
      expectExit(t, 'code standards gate exits 0', standards);
      t.includes('code standards gate reports success', standards.stdout, 'code standards: ok');
      const standardsSource = await readFile(join(REPO, 'tests/check-code-standards.mjs'), 'utf8');
      t.excludes('code standards has no baseline file', standardsSource, 'code-size-baseline.json');
      t.excludes('code standards has no update switch', standardsSource, '--update');
      t.excludes('code standards has no growth allowance', standardsSource, '--allow-growth');
      t.eq('code size baseline file is gone', existsSync(join(REPO, 'tests/code-size-baseline.json')), false);

      const runAll = await readFile(join(REPO, 'tests/run-all.sh'), 'utf8');
      t.includes('run-all runs clippy', runAll, 'cargo clippy --all-targets --locked --features test-support -- -D warnings');
      t.includes('run-all runs tests with test-support', runAll, 'cargo test --locked --features test-support');
      t.includes('run-all runs audit', runAll, 'cargo audit');
      t.includes('run-all runs deny', runAll, 'cargo deny check advisories licenses bans sources');
      t.includes('run-all runs feature suites', runAll, 'node tests/run-feature.mjs');
      t.includes('run-all runs source contracts', runAll, 'node tests/check-source-contracts.mjs');
      t.includes('run-all runs doc drift', runAll, 'node tests/check-doc-drift.mjs');
      t.includes('run-all runs doc consistency', runAll, 'node tests/check-doc-consistency.mjs');
      t.includes('run-all runs architecture rules', runAll, 'node tests/check-architecture.mjs');
      t.includes('run-all runs arch-index selftest', runAll, 'node tools/graph/arch-index/selftest.mjs');
      t.excludes('run-all has no removed graph write guard', runAll, 'arch-guard');
      t.excludes('run-all has no baseline file', runAll, 'code-size-baseline.json');
      t.excludes('run-all has no growth switch', runAll, '--allow-growth');
      t.includes('run-all writes a fixed local log', runAll, '.logs/run-all.log');
      t.includes('run-all log path is overridable', runAll, 'MIRADOR_RUN_ALL_LOG');
      const devFast = await readFile(join(REPO, 'scripts/dev-fast.sh'), 'utf8');
      t.includes('dev-fast runs doc consistency', devFast, 'node tests/check-doc-consistency.mjs');
      t.includes('dev-fast runs architecture rules', devFast, 'node tests/check-architecture.mjs');
      t.excludes('dev-fast has no removed graph write guard', devFast, 'arch-guard');
      t.excludes('dev-fast has no gate skip switch', devFast, 'MIRADOR_DEV_SKIP_GATES');
      const gitignore = await readFile(join(REPO, '.gitignore'), 'utf8');
      t.includes('.gitignore excludes local logs', gitignore, '/.logs/');
      t.excludes('.gitignore does not exclude evidence', gitignore, '/docs/testing/evidence/');
      const ci = await readFile(join(REPO, '.github/workflows/ci.yml'), 'utf8');
      t.includes('CI runs clippy', ci, 'cargo clippy --all-targets --locked --features test-support -- -D warnings');
      t.includes('CI runs tests with test-support', ci, 'cargo test --locked --features test-support');
      t.includes('CI runs audit', ci, 'cargo audit');
      t.includes('CI runs deny', ci, 'cargo deny check advisories licenses bans sources');
      t.includes('CI runs feature map', ci, 'node tests/check-feature-map.mjs');
      t.includes('CI runs source contracts', ci, 'node tests/check-source-contracts.mjs');
      t.includes('CI runs doc drift', ci, 'node tests/check-doc-drift.mjs');
      t.includes('CI runs doc consistency', ci, 'node tests/check-doc-consistency.mjs');
      t.includes('CI runs architecture rules', ci, 'node tests/check-architecture.mjs');
      t.includes('CI runs arch-index selftest', ci, 'node tools/graph/arch-index/selftest.mjs');
      t.excludes('CI has no removed graph write guard', ci, 'arch-guard');
      t.eq('removed graph write guard directory is gone', existsSync(join(REPO, 'tools/graph/arch-guard')), false);
      t.excludes('CI has no baseline file', ci, 'code-size-baseline.json');
      t.excludes('CI has no growth switch', ci, '--allow-growth');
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
    async run(t, ctx) {
      const taxonomy = JSON.parse(await readFile(join(REPO, 'tests/feature-taxonomy.json'), 'utf8'));
      const ids = taxonomy.categories.flatMap((category) => category.subcategories.flatMap((subcategory) => subcategory.features.map((feature) => feature.id)));
      const listed = run(process.execPath, ['tests/run-feature.mjs', '--list']);
      expectExit(t, 'run-feature --list exits 0', listed);
      const listedIds = listed.stdout
        .split('\n')
        .map((line) => line.split('\t')[0])
        .filter((id) => /^[A-Z][A-Z0-9]*-\d{2,}$/.test(id));
      t.eq('run-feature discovers every taxonomy feature', listedIds.sort(), [...ids].sort());
      t.eq('run-feature discovers 97 features', listedIds.length, 97);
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

      // --- behavioural checks of the runner on a copied runner + synthetic tree ---
      // The real tests/run-feature.mjs is copied into a temp tree so its
      // discovery, failure handling, filtering and fixture isolation can be
      // exercised without touching the repository's integration suites.
      const probeRoot = join(ctx.fixtureTempDir, 'runner-probe');
      const runnerPath = join(probeRoot, 'run-feature.mjs');
      await mkdir(probeRoot, { recursive: true });
      await copyFile(join(REPO, 'tests/run-feature.mjs'), runnerPath);
      // The copied runner imports its layout/harness modules from ./support;
      // mirror the whole support tree so the split harness stays self-contained.
      await cp(join(REPO, 'tests/support'), join(probeRoot, 'support'), { recursive: true });
      const probeModule = [
        'import { writeFile } from "node:fs/promises";',
        '',
        'export const features = [',
        '  { id: "PRB-01", title: "zero assertions", browser: false, async run() {} },',
        '  { id: "PRB-02", title: "crash", browser: false, async run() { throw new Error("probe crash"); } },',
        '  { id: "PRB-03", title: "exit without summary", browser: false, async run() { process.exit(0); } },',
        '  {',
        '    id: "PRB-04",',
        '    title: "mutate fixture copy",',
        '    browser: false,',
        '    async run(t, ctx) {',
        '      await writeFile(`${ctx.fixtureRoot}/mutated.txt`, "mutated");',
        '      await writeFile(process.env.MIRADOR_RUNNER_PROBE_FILE, ctx.fixtureTempDir);',
        '      t.eq("fixture root is a temp copy", ctx.fixtureRoot !== ctx.fixtureDir && ctx.fixtureRoot.startsWith(ctx.fixtureTempDir), true);',
        '    },',
        '  },',
        '  { id: "PRB-06", title: "needs browser", async run(t) { t.eq("browser feature ran", true, true); } },',
        '];',
        '',
      ].join('\n');
      const otherModule = [
        'export const features = [',
        '  { id: "PRB-05", title: "other module", browser: false, async run(t) { t.eq("other module assertion", 1, 1); } },',
        '];',
        '',
      ].join('\n');
      for (const [subcategory, id] of [
        ['probe', 'PRB-01'],
        ['probe', 'PRB-02'],
        ['probe', 'PRB-03'],
        ['probe', 'PRB-04'],
        ['probe', 'PRB-06'],
        ['other', 'PRB-05'],
      ]) {
        const fixtureDir = join(probeRoot, 'fixtures', 'probe', subcategory, id);
        await mkdir(join(fixtureDir, 'root'), { recursive: true });
        await writeFile(join(fixtureDir, 'README.md'), `probe fixture ${id}\n`);
        await writeFile(join(fixtureDir, 'root', 'note.txt'), `note for ${id}\n`);
      }
      await mkdir(join(probeRoot, 'integration', 'probe'), { recursive: true });
      await writeFile(join(probeRoot, 'integration', 'probe', 'probe.mjs'), probeModule);
      await writeFile(join(probeRoot, 'integration', 'probe', 'other.mjs'), otherModule);
      const runnerEnv = { MIRADOR_BIN: ctx.binary };

      const probeListed = run(process.execPath, [runnerPath, '--list'], { env: runnerEnv });
      t.eq('copied runner --list exits 0', probeListed.status, 0, probeListed.stderr);
      t.includes('copied runner lists the first module', probeListed.stdout, 'PRB-01\tprobe/probe');
      t.includes('copied runner lists the second module', probeListed.stdout, 'PRB-05\tprobe/other');
      t.includes('copied runner counts features and modules', probeListed.stdout, '6 feature(s), 2 module(s)');

      const categoryList = run(process.execPath, [runnerPath, '--list', 'probe'], { env: runnerEnv });
      t.eq('copied runner category filter exits 0', categoryList.status, 0, categoryList.stderr);
      t.includes('category filter selects every feature in the category', categoryList.stdout, '6 feature(s), 2 module(s)');
      t.includes('category filter keeps other subcategories', categoryList.stdout, 'PRB-05');
      const subcategoryList = run(process.execPath, [runnerPath, '--list', 'probe/other'], { env: runnerEnv });
      t.eq('copied runner subcategory filter exits 0', subcategoryList.status, 0, subcategoryList.stderr);
      t.includes('subcategory filter selects only that module', subcategoryList.stdout, '1 feature(s), 2 module(s)');
      t.includes('subcategory filter lists the matching feature', subcategoryList.stdout, 'PRB-05');

      const zero = run(process.execPath, [runnerPath, 'PRB-01'], { env: runnerEnv });
      t.eq('runner fails a zero-assertion feature', zero.status, 1);
      t.includes('runner reports zero assertions', zero.stdout, '1 with zero assertions');

      const crash = run(process.execPath, [runnerPath, 'PRB-02'], { env: runnerEnv });
      t.eq('runner fails a crashing feature', crash.status, 1);
      t.includes('crashing feature is reported', crash.stdout, 'feature scenario completed');
      t.includes('crashing feature keeps its error detail', crash.stdout, 'probe crash');

      const missing = run(process.execPath, [runnerPath, 'PRB-03'], { env: runnerEnv });
      t.eq('runner fails a feature process that exits without a summary', missing.status, 1);
      t.includes('missing feature summary is reported', missing.stderr, 'missing feature result summary');

      const probeFile = join(ctx.fixtureTempDir, 'runner-probe-fixture-temp.txt');
      const isolation = run(
        process.execPath,
        [runnerPath, 'PRB-04', 'PRB-05', '--jobs', '2'],
        { env: { ...runnerEnv, MIRADOR_RUNNER_PROBE_FILE: probeFile } },
      );
      t.eq('copied runner passes filtered features across modules', isolation.status, 0, isolation.stderr);
      t.includes(
        'copied runner summary counts both modules',
        isolation.stdout,
        'assertions: 2 passed, 0 failed, 0 with zero assertions, 0 failed',
      );
      const tempCopyDir = (await readFile(probeFile, 'utf8')).trim();
      t.eq(
        'scenario received a temp fixture directory outside the source tree',
        tempCopyDir.length > 0 && tempCopyDir.includes('mirador-fx-PRB-04-'),
        true,
      );
      t.eq('fixture copy is cleaned after the scenario', existsSync(tempCopyDir), false);
      const sourceFiles = (await readdir(join(probeRoot, 'fixtures', 'probe', 'probe', 'PRB-04', 'root'))).sort();
      t.eq('source fixture is not mutated by the scenario', sourceFiles, ['note.txt']);
      t.eq(
        'source fixture content is unchanged',
        await readFile(join(probeRoot, 'fixtures', 'probe', 'probe', 'PRB-04', 'root', 'note.txt'), 'utf8'),
        'note for PRB-04\n',
      );

      const browserMissing = run(
        process.execPath,
        [runnerPath, 'PRB-06'],
        { env: { ...runnerEnv, CHROME: join(ctx.fixtureTempDir, 'missing-chrome') } },
      );
      t.eq('runner fails a browser scenario when Chrome is missing', browserMissing.status, 1);
      // The harness reports the spawn failure explicitly (Chrome failed to
      // start: spawn … ENOENT); the runner exits non-zero instead of skipping.
      t.includes(
        'missing Chrome is reported instead of skipped',
        `${browserMissing.stdout}${browserMissing.stderr}`,
        'missing-chrome',
      );

      const emptyPath = join(ctx.fixtureTempDir, 'empty-path');
      await mkdir(emptyPath, { recursive: true });
      const expectMissing = run(
        process.execPath,
        [join(REPO, 'tests/run-feature.mjs'), 'RUN-10'],
        { env: { ...runnerEnv, PATH: emptyPath } },
      );
      t.eq('runner fails a PTY scenario when Expect is missing', expectMissing.status, 1);
      t.includes(
        'missing Expect fails TTY assertions instead of skipping them',
        expectMissing.stdout,
        'TTY at 160 columns exits 0',
      );
    },
  },
];
