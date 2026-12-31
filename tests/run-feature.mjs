#!/usr/bin/env node
// Feature integration test runner.
//
//   node tests/run-feature.mjs                 # all features
//   node tests/run-feature.mjs runtime          # one category
//   node tests/run-feature.mjs runtime/cli      # one subcategory
//   node tests/run-feature.mjs RUN-04           # one or more feature IDs
//   node tests/run-feature.mjs --jobs 4
//   node tests/run-feature.mjs --list
//
// Integration modules live at tests/integration/<category>/<subcategory>.mjs
// and export `features = [{ id, title, browser?, run }]`. Each feature has its
// own fixture at tests/fixtures/<category>/<subcategory>/<id>/{README.md,root/}.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { createChecker, findBinary, copyFixture, launchBrowser, withPage } from './support/harness.mjs';
import {
  fixtureDirFor as fixtureDirForFeature,
  importFeatureModule,
  isValidFeatureId,
  missingFixtureParts,
  moduleRelPath,
  parseModuleRel,
  walkModuleFiles,
} from './support/layout.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const INTEGRATION_DIR = join(HERE, 'integration');
const FIXTURES_DIR = join(HERE, 'fixtures');

/**
 * Wait for queued stdout/stderr writes to reach the pipe, then let callers
 * exit explicitly. A plain process.exit() truncated the tail of large parallel
 * runs (module output, result markers and the summary line), while waiting for
 * the event loop to drain let lingering browser/shutdown handles keep a child
 * alive for minutes after its tests had finished.
 */
function flushOutput() {
  const streams = [process.stdout, process.stderr];
  return Promise.all(streams.map((stream) => new Promise((resolve) => {
    if (stream.destroyed || stream.writableEnded) { resolve(); return; }
    stream.write('', () => resolve());
  })));
}

async function discoverModules() {
  const files = walkModuleFiles(INTEGRATION_DIR);
  const modules = [];
  const seenIds = new Map();
  for (const file of files) {
    const rel = moduleRelPath(INTEGRATION_DIR, file);
    const parts = parseModuleRel(rel);
    if (!parts) {
      throw new Error(`integration module must be tests/integration/<category>/<subcategory>.mjs: ${rel}`);
    }
    const { category, subcategory } = parts;
    const loaded = await importFeatureModule(file);
    if (!Array.isArray(loaded.features)) {
      throw new Error(`${rel} must export const features = [...]`);
    }
    for (const feature of loaded.features) {
      if (!feature || typeof feature.run !== 'function') {
        throw new Error(`${rel} has a feature without a run function`);
      }
      if (!isValidFeatureId(feature.id)) {
        throw new Error(`${rel} has an invalid feature id: ${feature.id}`);
      }
      if (seenIds.has(feature.id)) {
        throw new Error(`duplicate feature id ${feature.id} in ${seenIds.get(feature.id)} and ${rel}`);
      }
      seenIds.set(feature.id, rel);
    }
    modules.push({ rel, file, category, subcategory, features: loaded.features });
  }
  return modules;
}

export function fixtureDirFor(module, featureId) {
  return fixtureDirForFeature(FIXTURES_DIR, {
    category: module.category,
    subcategory: module.subcategory,
    id: featureId,
  });
}

function checkFixture(module, feature) {
  const dir = fixtureDirFor(module, feature.id);
  const missing = missingFixtureParts(dir);
  if (missing.length) {
    throw new Error(`fixture missing for ${feature.id}: tests/fixtures/${module.category}/${module.subcategory}/${feature.id} (${missing.join(', ')})`);
  }
  return dir;
}

function parseArgs(argv) {
  const args = [];
  let jobs = 0;
  let list = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--jobs' || arg === '-j') {
      jobs = Number.parseInt(argv[index + 1] || '', 10) || 0;
      index += 1;
    } else if (arg.startsWith('--jobs=')) {
      jobs = Number.parseInt(arg.slice('--jobs='.length), 10) || 0;
    } else if (arg === '--list') {
      list = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`unknown option: ${arg}`);
    } else {
      args.push(arg);
    }
  }
  return { args, jobs, list };
}

function matches(module, feature, filters) {
  if (!filters.length) return true;
  const targets = [
    feature.id,
    module.category,
    `${module.category}/${module.subcategory}`,
    module.rel.replace(/\.mjs$/, ''),
  ];
  return filters.some((filter) => targets.includes(filter));
}

async function runFeature(module, feature, browser, binary) {
  console.log(`\n== feature: ${feature.id} ${feature.title || ''} ==`);
  const fixtureDir = checkFixture(module, feature);
  const fixture = await copyFixture(fixtureDir, feature.id);
  const t = createChecker(feature.id);
  const ctx = {
    id: feature.id,
    title: feature.title || '',
    category: module.category,
    subcategory: module.subcategory,
    fixtureDir,
    fixtureRoot: fixture.root,
    fixtureTempDir: fixture.dir,
    binary,
    browser,
    withPage: (fn, options) => withPage(browser, fn, options),
  };
  let error = null;
  try {
    await feature.run(t, ctx);
  } catch (caught) {
    error = caught;
    t('feature scenario completed', false, caught?.stack || caught?.message || String(caught));
  } finally {
    await fixture.cleanup().catch(() => {});
  }
  const { pass, fail } = t.finish();
  return { id: feature.id, pass, fail, error: error ? String(error?.message || error) : '' };
}

async function runChild(moduleRel, ids) {
  const modules = await discoverModules();
  const module = modules.find((entry) => entry.rel === moduleRel);
  if (!module) throw new Error(`unknown integration module: ${moduleRel}`);
  const selected = module.features.filter((feature) => ids.includes(feature.id));
  const binary = findBinary();
  const needsBrowser = selected.some((feature) => feature.browser !== false);
  const ignoreCertificateErrors = selected.some((feature) => feature.ignoreCertificateErrors === true);
  let browser = null;
  let browserError = null;
  if (needsBrowser) {
    try {
      browser = await launchBrowser({ ignoreCertificateErrors });
    } catch (caught) {
      browserError = caught;
    }
  }
  const results = [];
  try {
    for (const feature of selected) {
      if (feature.browser !== false && browserError) {
        const t = createChecker(feature.id);
        console.log(`\n== feature: ${feature.id} ${feature.title || ''} ==`);
        t('browser launched', false, browserError.message);
        const { pass, fail } = t.finish();
        results.push({ id: feature.id, pass, fail, error: browserError.message });
        continue;
      }
      results.push(await runFeature(module, feature, browser, binary));
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
  console.log(`__MIRADOR_FEATURE_RESULTS__ ${JSON.stringify(results)}`);
}

async function runAll(modules, selected, jobs) {
  const plan = modules
    .map((module) => ({
      module,
      ids: module.features.filter((feature) => selected.has(feature.id)).map((feature) => feature.id),
    }))
    .filter((entry) => entry.ids.length > 0);

  if (!plan.length) throw new Error('no features selected');
  const concurrency = Math.min(plan.length, Math.max(1, jobs || Math.min(4, Math.floor(availableParallelism() / 2) || 2)));
  console.log(`Running ${selected.size} feature(s) across ${plan.length} module(s) with ${concurrency} job(s)`);

  const results = new Array(plan.length);
  let next = 0;
  let printed = 0;
  const started = Date.now();
  const printReady = () => {
    while (printed < plan.length && results[printed]) {
      const entry = results[printed];
      const stdout = (entry.stdout || '').replace(/^__MIRADOR_FEATURE_RESULTS__ .*$/gm, '');
      if (stdout) process.stdout.write(stdout.endsWith('\n') ? stdout : `${stdout}\n`);
      if (entry.stderr) process.stderr.write(entry.stderr.endsWith('\n') ? entry.stderr : `${entry.stderr}\n`);
      if (entry.seconds) console.log(`  [${entry.rel}] ${entry.seconds.toFixed(1)}s${entry.code === 0 ? '' : ' FAILED'}`);
      printed += 1;
    }
  };
  const worker = async () => {
    while (next < plan.length) {
      const index = next;
      next += 1;
      const { module, ids } = plan[index];
      const begin = Date.now();
      const result = await new Promise((resolveResult) => {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), module.rel], {
          env: {
            ...process.env,
            MIRADOR_FEATURE_CHILD: '1',
            MIRADOR_FEATURE_MODULE: module.rel,
            MIRADOR_FEATURE_IDS: JSON.stringify(ids),
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
        child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
        child.on('close', (code) => resolveResult({
          rel: module.rel,
          code: code ?? 1,
          stdout,
          stderr,
          seconds: (Date.now() - begin) / 1000,
        }));
      });
      results[index] = result;
      printReady();
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  printReady();

  let totalPass = 0;
  let totalFail = 0;
  let failedFeatures = 0;
  let zeroAssertion = 0;
  const flat = [];
  for (const entry of results) {
    const match = /__MIRADOR_FEATURE_RESULTS__ (.+)$/m.exec(entry.stdout || '');
    if (!match) {
      failedFeatures += 1;
      console.error(`  [${entry.rel}] missing feature result summary`);
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(match[1]);
    } catch {
      failedFeatures += 1;
      console.error(`  [${entry.rel}] invalid feature result summary`);
      continue;
    }
    for (const item of parsed) {
      flat.push(item);
      totalPass += item.pass;
      totalFail += item.fail;
      if (item.pass === 0 && item.fail === 0) zeroAssertion += 1;
      if (item.fail > 0 || item.pass === 0) failedFeatures += 1;
    }
  }
  console.log(`\nFeatures: ${flat.length}  assertions: ${totalPass} passed, ${totalFail} failed, ${zeroAssertion} with zero assertions, ${failedFeatures} failed`);
  console.log(`Elapsed: ${((Date.now() - started) / 1000).toFixed(1)}s`);
  return failedFeatures === 0 && totalFail === 0 && zeroAssertion === 0 && flat.length === selected.size;
}

if (process.env.MIRADOR_FEATURE_CHILD === '1') {
  const moduleRel = process.env.MIRADOR_FEATURE_MODULE;
  const ids = JSON.parse(process.env.MIRADOR_FEATURE_IDS || '[]');
  try {
    await runChild(moduleRel, ids);
  } catch (error) {
    console.error(error?.stack || error?.message || error);
    process.exitCode = 1;
  }
  await flushOutput();
  process.exit(process.exitCode || 0);
} else {
  const { args, jobs, list } = parseArgs(process.argv.slice(2));
  let modules;
  try {
    modules = await discoverModules();
  } catch (error) {
    console.error(error?.stack || error?.message || error);
    process.exit(2);
  }
  const all = modules.flatMap((module) => module.features.map((feature) => ({ module, feature })));
  const selectedEntries = all.filter(({ module, feature }) => matches(module, feature, args));
  if (list) {
    for (const { module, feature } of selectedEntries) {
      console.log(`${feature.id}\t${module.category}/${module.subcategory}\t${feature.title || ''}`);
    }
    console.log(`\n${selectedEntries.length} feature(s), ${modules.length} module(s)`);
    process.exit(0);
  }
  if (args.length && !selectedEntries.length) {
    console.error(`no feature matched: ${args.join(' ')}`);
    console.error(`Try: node tests/run-feature.mjs --list`);
    process.exit(2);
  }
  if (!selectedEntries.length) {
    console.error('no feature modules found under tests/integration');
    process.exit(2);
  }
  const validModules = modules.filter((module) => selectedEntries.some((entry) => entry.module.rel === module.rel));
  const selectedIds = new Set(selectedEntries.map((entry) => entry.feature.id));
  const ok = await runAll(validModules, selectedIds, jobs);
  process.exitCode = ok ? 0 : 1;
  await flushOutput();
  process.exit(process.exitCode);
}
