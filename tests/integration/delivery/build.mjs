import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO, fetchText, withServer } from '../../support/harness.mjs';

const BUILD_ASSETS = [
  'app.js',
  'app.css',
  'tablelayout.js',
  'hlworker.js',
  'formatworker-core.js',
  'formatworker-java.js',
  'web-tree-sitter.wasm',
  'tree-sitter-java_orchard.wasm',
  'markdown.css',
  'highlight.css',
];

function run(command, args, options = {}) {
  const { env = {}, ...rest } = options;
  return spawnSync(command, args, {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 180000,
    ...rest,
    env: { ...process.env, ...env },
  });
}

export const features = [
  {
    id: 'DLV-01',
    title: '构建、预构建与单文件离线资源',
    browser: false,
    async run(t, ctx) {
      const out = await mkdtemp(join(tmpdir(), 'mirador-web-build-'));
      try {
        const built = run('npm', ['--prefix', 'web', 'run', 'build:web'], {
          env: { MIRADOR_WEB_OUTDIR: out },
        });
        t.eq('web build exits 0', built.status, 0, `${built.stderr || ''}${built.stdout || ''}`.slice(-800));
        for (const asset of BUILD_ASSETS) {
          const path = join(out, asset);
          const present = existsSync(path);
          t.eq(`web build emits ${asset}`, present, true);
          if (present) {
            const info = await stat(path);
            t.eq(`${asset} is non-empty`, info.size > 0, true);
          }
        }
        const buildScript = await readFile(join(REPO, 'build.rs'), 'utf8');
        for (const asset of BUILD_ASSETS) {
          t.includes(`build.rs requires ${asset}`, buildScript, asset);
        }
        t.includes('build.rs emits rerun-if-changed directives', buildScript, 'cargo:rerun-if-changed=');
        t.includes('build.rs emits rerun-if-env-changed directives', buildScript, 'cargo:rerun-if-env-changed={name}');
        for (const tracked of [
          'web/src',
          'theme.json',
          'web/build.mjs',
          'web/package.json',
          'web/package-lock.json',
          'web/tsconfig.json',
          'assets/highlight.min.js',
          'assets/markdown.css',
          'assets/highlight.css',
        ]) {
          t.includes(`build.rs tracks ${tracked}`, buildScript, tracked);
        }
        t.includes('build.rs tells the user to run npm ci', buildScript, 'npm ci');
        t.includes('build.rs supports MIRADOR_WEB_PREBUILT', buildScript, 'MIRADOR_WEB_PREBUILT');
        t.includes('build.rs uses the Cargo OUT_DIR', buildScript, 'MIRADOR_WEB_OUTDIR');
      } finally {
        await rm(out, { recursive: true, force: true });
      }

      await withServer(
        { root: ctx.fixtureRoot, noSettings: true },
        async (server) => {
          const page = await fetchText(`${server.url}/hello.md`);
          const html = page.text;
          t.eq('fixture markdown page loads', page.status, 200);
          t.includes('page renders markdown body', html, 'markdown-body');
          t.eq('page has no external script tags', /<script[^>]+src=["']https?:\/\//i.test(html), false);
          t.eq('page has no external stylesheet links', /<link[^>]+href=["']https?:\/\//i.test(html), false);
          for (const asset of BUILD_ASSETS) {
            const response = await fetch(`${server.url}/_assets/${asset}?__mirador=asset`);
            t.eq(`asset ${asset} is served`, response.status, 200);
            const bytes = new Uint8Array(await response.arrayBuffer());
            t.eq(`asset ${asset} is embedded non-empty`, bytes.length > 0, true);
          }
          const unmarked = await fetch(`${server.url}/_assets/app.js`);
          t.eq('unmarked asset path falls back to the file route and is 404', unmarked.status, 404);
          t.eq('binary is present', existsSync(server.binary), true);
        },
      );
    },
  },
  {
    id: 'DLV-02',
    title: '工具链固定、CI 矩阵与发布/产物冒烟',
    browser: false,
    async run(t, ctx) {
      const rustc = run('rustc', ['--version']);
      t.eq('pinned rustc runs', rustc.status, 0);
      t.includes('rustc is 1.101.0 from rust-toolchain.toml', rustc.stdout, 'rustc 1.101.0');
      const cargo = run('cargo', ['--version']);
      t.eq('pinned cargo runs', cargo.status, 0);
      t.includes('cargo is 1.101.0', cargo.stdout, 'cargo 1.101.0');

      const catalog = JSON.parse(await readFile(join(REPO, 'tests/feature-taxonomy.json'), 'utf8'));
      t.eq('feature taxonomy has 13 categories', catalog.categories.length, 13);
      const toolchain = await readFile(join(REPO, 'rust-toolchain.toml'), 'utf8');
      t.includes('toolchain pins 1.101.0', toolchain, '1.101.0');
      t.eq('.node-version pins 22.23.5', (await readFile(join(REPO, '.node-version'), 'utf8')).trim(), '22.23.5');
      const ci = await readFile(join(REPO, '.github/workflows/ci.yml'), 'utf8');
      t.includes('CI pins 1.101.0', ci, 'toolchain: 1.101.0');
      t.includes('CI keeps MSRV 1.93.0', ci, 'toolchain: 1.93.0');
      t.includes('MSRV check uses +1.93.0 with test-support', ci, 'cargo +1.93.0 check --locked --all-targets --features test-support');
      t.includes('CI clippy uses test-support', ci, 'cargo clippy --all-targets --locked --features test-support -- -D warnings');
      t.includes('CI tests use test-support', ci, 'cargo test --locked --features test-support');
      t.includes('CI release build stays without test-support', ci, 'cargo build --release --locked');
      t.excludes('CI release build has no test-support feature', ci, 'cargo build --release --locked --features test-support');
      t.includes('CI tests Linux', ci, 'ubuntu-24.04');
      t.includes('CI tests Windows', ci, 'windows-latest');
      t.includes('CI has baseline job', ci, 'baseline (chromium 111/109/105)');
      t.includes('CI has audit job', ci, 'dependency audit');
      const classify = (files) => run('bash', ['scripts/ci-docs-only.sh'], { input: files.join('\n') + '\n' });
      const docsOnlyCases = [
        ['AGENTS.md'],
        ['docs/README.md', 'AGENTS.md'],
        ['tools/graph/README.md'],
        ['tests/fixtures/delivery/build/DLV-02/README.md'],
        ['tests/fixtures/markdown/render/MD-04/root/index.md'],
        ['tests/fixtures/archives/browse/ARC-01/root/notes.txt'],
        ['docs/diagram.svg'],
        ['.github/pull_request_template.md'],
      ];
      for (const files of docsOnlyCases) {
        const result = classify(files);
        t.eq(`docs-only classifier accepts ${files.join(', ')}`, result.status, 0, `${result.stderr || ''}${result.stdout || ''}`.slice(-400));
      }
      const fullCiCases = [
        ['src/main.rs'],
        ['tests/unit/delivery/build.rs'],
        ['scripts/ci-docs-only.sh'],
        ['.github/workflows/ci.yml'],
        ['Cargo.toml'],
        ['AGENTS.md', 'src/main.rs'],
        ['docs/README.md', 'tests/run-feature.mjs'],
      ];
      for (const files of fullCiCases) {
        const result = classify(files);
        t.eq(`full CI classifier rejects ${files.join(', ')}`, result.status, 1);
      }
      const emptyChanged = classify([]);
      t.eq('empty changed list keeps full CI', emptyChanged.status, 1);
      t.includes('CI uses the shared docs-only classifier', ci, 'scripts/ci-docs-only.sh');
      const release = await readFile(join(REPO, '.github/workflows/release.yml'), 'utf8');
      for (const target of ['aarch64-apple-darwin', 'x86_64-unknown-linux-musl', 'aarch64-unknown-linux-musl', 'x86_64-pc-windows-msvc']) {
        t.includes(`release builds ${target}`, release, target);
      }
      t.includes('release checks SHA256SUMS', release, 'sha256sum -c SHA256SUMS');
      t.includes('release uses generated notes', release, 'generate_release_notes: true');

      const exe = process.platform === 'win32' ? '.exe' : '';
      const releaseBinary = join(REPO, 'target', 'release', `mirador${exe}`);
      t.eq('release binary exists for the artifact smoke', existsSync(releaseBinary), true, releaseBinary);
      const smoke = run('bash', ['tests/smoke-artifact.sh', releaseBinary]);
      t.eq('release artifact smoke exits 0', smoke.status, 0, `${smoke.stderr || ''}${smoke.stdout || ''}`.slice(-800));
      t.includes('artifact smoke reports no failures', smoke.stdout, 'FAIL=0');
    },
  },
  {
    id: 'DLV-03',
    title: 'Chromium 111 基线与 CSS/JS 静态检查',
    browser: false,
    async run(t) {
      const css = run(process.execPath, ['tests/check-css-baseline.mjs']);
      t.eq('CSS baseline gate exits 0', css.status, 0, `${css.stderr || ''}${css.stdout || ''}`.slice(-800));
      t.includes('CSS baseline gate passes', css.stdout, 'css baseline: ok');
      const js = run(process.execPath, ['tests/check-js-baseline.mjs']);
      t.eq('JS baseline gate exits 0', js.status, 0, `${js.stderr || ''}${js.stdout || ''}`.slice(-800));
      t.includes('JS baseline gate passes', js.stdout, 'js baseline: ok');
      const probe = run(process.execPath, ['tests/baseline-probe.mjs', '--profile=111']);
      t.eq('Chromium 111 baseline probe exits 0', probe.status, 0, `${probe.stderr || ''}${probe.stdout || ''}`.slice(-800));
      t.includes('baseline probe confirms profile 111', probe.stdout, 'baseline-probe: PASS (profile 111)');
      t.includes('baseline probe checks color-mix', probe.stdout, 'color-mix supported (111)');
      t.includes('baseline probe checks dvh', probe.stdout, 'dvh supported (108+)');
    },
  },
];
