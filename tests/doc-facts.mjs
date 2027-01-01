// Deterministic repository facts for documentation consistency checks.
// No network, no Repowise, no third-party dependencies: facts come from
// taxonomy/gate scripts, checked-in contract JSON, and repository files.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function toPosix(value) {
  return value.split(sep).join('/');
}

export function walkFiles(dir, predicate, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) walkFiles(full, predicate, out);
    else if (predicate(full)) out.push(full);
  }
  return out;
}

export function listCssFiles(root) {
  const webStyles = readdirSync(join(root, 'web/src/styles')).filter((name) => name.endsWith('.css')).sort();
  const assetStyles = readdirSync(join(root, 'assets')).filter((name) => name.endsWith('.css')).sort();
  return {
    webStyles: webStyles.length,
    assetStyles: assetStyles.length,
    stylesheets: webStyles.length + assetStyles.length,
  };
}

export function countOccurrencesInFiles(files, pattern) {
  let total = 0;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    total += (text.match(pattern) || []).length;
  }
  return total;
}

export function computeBareWaitStats(root = REPO_ROOT) {
  const excluded = new Set(['tests/doc-facts.mjs', 'tests/check-doc-consistency.mjs']);
  const testFiles = walkFiles(join(root, 'tests'), (full) => {
    const rel = toPosix(relative(root, full));
    return /\.(?:mjs|js)$/.test(full) && !rel.startsWith('tests/fixtures/') && !excluded.has(rel);
  }).sort();
  const integrationFiles = testFiles.filter((full) => toPosix(relative(root, full)).startsWith('tests/integration/')).sort();
  const bareWait = /await page\.waitFor\(/g;
  const mustWaitFor = /mustWaitFor\(/g;
  return {
    bareWaitIntegration: countOccurrencesInFiles(integrationFiles, bareWait),
    bareWaitAllTests: countOccurrencesInFiles(testFiles, bareWait),
    mustWaitForIntegration: countOccurrencesInFiles(integrationFiles, mustWaitFor),
    mustWaitForAllTests: countOccurrencesInFiles(testFiles, mustWaitFor),
    integrationFiles: integrationFiles.length,
    testFiles: testFiles.length,
  };
}

function runNode(root, args) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', error: result.error };
}

function parseFeatureMap(root) {
  const result = runNode(root, ['tests/check-feature-map.mjs']);
  const output = `${result.stdout}\n${result.stderr}`;
  const match = /feature map OK: (\d+) categories, (\d+) subcategories, (\d+) features, (\d+) branch rows, (\d+) integration scenarios/.exec(output);
  if (result.status !== 0 || !match) {
    throw new Error(`无法从 tests/check-feature-map.mjs 读取事实：${output.trim().slice(0, 600)}`);
  }
  return {
    categories: Number(match[1]),
    subcategories: Number(match[2]),
    features: Number(match[3]),
    branchRows: Number(match[4]),
    integrationScenarios: Number(match[5]),
  };
}

function parseSourceContracts(root) {
  const result = runNode(root, ['tests/check-source-contracts.mjs']);
  const output = `${result.stdout}\n${result.stderr}`;
  const ok = /source contracts OK \((\d+) checks\)/.exec(output);
  if (ok) return Number(ok[1]);
  const failed = /source contracts FAILED: (\d+) failed, (\d+) passed/.exec(output);
  if (failed) return Number(failed[1]) + Number(failed[2]);
  throw new Error(`无法从 tests/check-source-contracts.mjs 读取检查数：${output.trim().slice(0, 600)}`);
}

function parseToolchain(root) {
  const rust = /channel\s*=\s*"([^"]+)"/.exec(readFileSync(join(root, 'rust-toolchain.toml'), 'utf8'));
  if (!rust) throw new Error('rust-toolchain.toml 缺少 channel');
  const node = readFileSync(join(root, '.node-version'), 'utf8').trim();
  const msrv = /rust-version\s*=\s*"([^"]+)"/.exec(readFileSync(join(root, 'Cargo.toml'), 'utf8'));
  if (!msrv) throw new Error('Cargo.toml 缺少 rust-version');
  return { rust: rust[1], node, msrv: msrv[1] };
}

function parseRepowisePin(root) {
  const text = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
  const pins = [...text.matchAll(/repowise==(\d+\.\d+\.\d+)/g)].map((match) => match[1]);
  const unique = [...new Set(pins)];
  if (unique.length !== 1) throw new Error(`ci.yml 中 Repowise 固定版本不唯一：${JSON.stringify(unique)}`);
  return unique[0];
}

function parseContracts(root) {
  const exportRules = JSON.parse(readFileSync(join(root, 'web/src/contracts/export-rules.json'), 'utf8'));
  const formatFamilies = JSON.parse(readFileSync(join(root, 'web/src/contracts/format-families.json'), 'utf8'));
  if (!Array.isArray(exportRules?.queryMarkers?.values)) throw new Error('export-rules.json 缺少 queryMarkers.values');
  if (!Array.isArray(formatFamilies?.families)) throw new Error('format-families.json 缺少 families');
  return {
    copyFeedbackMs: exportRules.copyFeedbackMs,
    highlightSkipChars: exportRules.highlightSkipChars,
    highlightSkipK: exportRules.highlightSkipChars / 1024,
    exportDefaults: exportRules.exportDefaults,
    queryMarkerInternal: exportRules.queryMarkers.internal,
    queryMarkerValues: exportRules.queryMarkers.values,
    queryMarkerReserved: exportRules.queryMarkers.reserved || [],
    queryMarkerShellExcluded: exportRules.queryMarkers.shellExcluded || [],
    formatFamilyCount: formatFamilies.families.length,
    formatFamilies: formatFamilies.families,
  };
}

export function collectFacts(root = REPO_ROOT) {
  const featureMap = parseFeatureMap(root);
  const scenarioModules = walkFiles(join(root, 'tests/integration'), (full) => full.endsWith('.mjs') && !full.split(sep).pop().startsWith('_')).length;
  const css = listCssFiles(root);
  const sourceContracts = parseSourceContracts(root);
  const toolchain = parseToolchain(root);
  const repowisePin = parseRepowisePin(root);
  const contracts = parseContracts(root);
  return {
    ...featureMap,
    scenarioModules,
    ...css,
    sourceContracts,
    toolchain,
    msrv: toolchain.msrv,
    rustToolchain: toolchain.rust,
    nodeVersion: toolchain.node,
    repowisePin,
    contracts,
    bareWaits: computeBareWaitStats(root),
  };
}

export function factsSummary(facts) {
  return [
    `features=${facts.features} (${facts.categories} categories, ${facts.subcategories} subcategories)`,
    `branchRows=${facts.branchRows}`,
    `scenarios=${facts.integrationScenarios} (${facts.scenarioModules} modules)`,
    `sourceContracts=${facts.sourceContracts}`,
    `stylesheets=${facts.stylesheets} (${facts.webStyles}+${facts.assetStyles})`,
    `rust=${facts.rustToolchain} node=${facts.nodeVersion} msrv=${facts.msrv}`,
    `repowise=${facts.repowisePin}`,
    `families=${facts.contracts.formatFamilyCount}`,
  ].join('; ');
}

export function bareWaitSummary(stats) {
  return `bare waitFor: integration=${stats.bareWaitIntegration}, all-tests(excl fixtures)=${stats.bareWaitAllTests}; mustWaitFor( occurrences: integration=${stats.mustWaitForIntegration}, all-tests(excl fixtures)=${stats.mustWaitForAllTests}`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const facts = collectFacts(REPO_ROOT);
  console.log(factsSummary(facts));
  console.log(bareWaitSummary(facts.bareWaits));
}
