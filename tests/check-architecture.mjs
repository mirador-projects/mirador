#!/usr/bin/env node
// Deterministic architecture dependency / layering / shared-vocabulary checker.
//
// Read-only, zero npm dependencies beyond the repository's existing
// web/node_modules/typescript (used for TS/TSX AST parsing). Does not read git,
// time, network, Repowise, or write any file.
//
// Rules (all errors; no warning tier, baseline, or inline suppression):
//   R-RUST-01 layer matrix (core/domain/runtime/http/composition/test_support/lib)
//   R-RUST-02 CLI module only from composition/main/test_support
//   R-RUST-03 no sibling module cycles at any parent (containment excluded)
//   R-RUST-04 no production glob imports
//   R-RUST-05 no internal re-export facades (only lib.rs and test_support)
//   R-RUST-06 module tree integrity / no #[path] / no non-test inline mod / classified
//   R-RUST-07 AppState cache/zip_tokens only via state module
//   R-RUST-08 forbidden sibling reverse edges stay removed
//   R-TS-01 TS layer matrix + shell/global-search no islands + island subdirs isolated
//   R-TS-02 contracts leaf + legacy islands contract paths forbidden
//   R-TS-03 strict zero TS import cycles (including type-only)
//   R-TS-04 build entries/worker roots and full TS reachability
//   R-TS-05 CSS ownership/completeness/order (app.ts only, roots.css last)
//   R-TS-06 relative TS imports resolve; dynamic imports literal
//   R-VOCAB-01 export-rules.json contract consistency
//   R-VOCAB-02 format-families.json contract consistency (no generic)
//   R-VOCAB-03 island manifest and media data-* shared vocabulary
//
// Usage:
//   node tests/check-architecture.mjs             # human readable; exit 0 pass / 1 violations / 2 usage or config error
//   node tests/check-architecture.mjs --json      # machine readable JSON on stdout (same exit codes)
//   node tests/check-architecture.mjs --selftest  # in-memory parser/rule self test
//   node tests/check-architecture.mjs --root DIR  # analyze another checkout root (default: cwd)
//
// Rule changes (including allowlists) are architecture changes: separate reviewed
// commit with rationale; no baselines or ignore comments.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { UsageError, CONTRACT_EXPORT_REL, CONTRACT_FAMILIES_REL } from './support/architecture-util.mjs';
import { parseRustGraph, rustRuleLayer, rustRuleCli, rustRuleSiblingCycles, rustRuleGlobs, rustRuleReexports, rustRuleModuleTree, rustRuleState, rustRuleForbiddenReverse } from './support/architecture-rust.mjs';
import { loadTypeScript, parseTsGraph, tsLayerOf, tsRuleLayer, tsRuleContractsAndLegacy, tsRuleCycles, tsRuleRoots, tsRuleCss, tsRuleResolution } from './support/architecture-ts.mjs';
import { validateExportRules, validateFormatFamilies, checkExportVocabulary, checkFormatFamilies, checkIslandMediaVocabulary, checkDomVocabulary } from './support/architecture-vocab.mjs';
import { runSelftest } from './support/architecture-selftest.mjs';
function parseCli(argv) {
  const opts = { mode: 'check', json: false, root: process.cwd(), help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--selftest') opts.mode = 'selftest';
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--root') {
      const v = argv[i + 1];
      if (!v) throw new UsageError('--root requires a directory');
      opts.root = v;
      i += 1;
    } else throw new UsageError('unknown argument: ' + a);
  }
  if (opts.mode === 'selftest' && opts.json) throw new UsageError('--selftest and --json cannot be combined');
  return opts;
}

function usage() {
  console.log('Usage: node tests/check-architecture.mjs [--json | --selftest] [--root DIR]');
}

function walkFiles(root, relDir, out = []) {
  const abs = join(root, relDir);
  if (!existsSync(abs)) return out;
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'target' || e.name === '.git') continue;
    const rel = relDir + '/' + e.name;
    if (e.isDirectory()) walkFiles(root, rel, out);
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

function loadWorkspace(root) {
  const files = new Map();
  const add = (rel) => {
    try { files.set(rel, readFileSync(join(root, rel), 'utf8')); } catch { /* ignore unreadable */ }
  };
  for (const rel of walkFiles(root, 'src')) if (rel.endsWith('.rs')) add(rel);
  for (const rel of walkFiles(root, 'web/src')) add(rel);
  for (const rel of ['web/build.mjs', 'theme.json', 'build.rs']) if (existsSync(join(root, rel)) && statSync(join(root, rel)).isFile()) add(rel);
  return files;
}

function readJsonContract(files, rel) {
  const text = files.get(rel);
  if (text === undefined) throw new UsageError('missing contract file ' + rel);
  let value;
  try { value = JSON.parse(text); } catch (error) { throw new UsageError('invalid JSON in ' + rel + ': ' + error.message); }
  return value;
}

function buildRules(files, ts) {
  const rules = [];
  let rustGraph = null;
  let tsGraph = null;
  const fixPath = (p) => {
    if (typeof p !== 'string' || p.startsWith('web/src/')) return p;
    const tsSet = tsGraph ? tsGraph.tsSet : new Set();
    if (tsSet.has(p) || /^(?:contracts|ui|format|global-search|shell|islands|styles|lib)\//.test(p)) return 'web/src/' + p;
    return p;
  };
  const normalize = (id, list) => {
    if (!id.startsWith('R-TS-') && !id.startsWith('R-VOCAB-')) return list;
    for (const v of list) {
      v.from = fixPath(v.from);
      v.to = fixPath(v.to);
      v.nominal = fixPath(v.nominal);
      if (Array.isArray(v.files)) v.files = v.files.map(fixPath);
      if (Array.isArray(v.edges)) for (const e of v.edges) { e.from = fixPath(e.from); e.to = fixPath(e.to); e.nominal = fixPath(e.nominal); }
    }
    return list;
  };
  const add = (id, title, fn) => {
    let violations = [];
    try { violations = normalize(id, fn()); } catch (error) { throw new UsageError(id + ' failed: ' + (error && error.stack ? error.stack : String(error))); }
    rules.push({ id, title, status: violations.length === 0 ? 'pass' : 'fail', count: violations.length, violations });
  };
  const exportRules = validateExportRules(readJsonContract(files, CONTRACT_EXPORT_REL));
  const formatFamilies = validateFormatFamilies(readJsonContract(files, CONTRACT_FAMILIES_REL));
  rustGraph = parseRustGraph(files);
  tsGraph = parseTsGraph(files, ts);
  const rustCycles = rustRuleSiblingCycles(rustGraph);
  const rustPubUses = rustRuleReexports(rustGraph);
  add('R-RUST-01', 'Rust layer matrix (core/domain/runtime/http/composition/test_support)', () => rustRuleLayer(rustGraph));
  add('R-RUST-02', 'CLI module only imported by composition/main/test_support', () => rustRuleCli(rustGraph));
  add('R-RUST-03', 'No sibling module cycles at any parent (containment excluded)', () => rustCycles);
  add('R-RUST-04', 'No production glob imports', () => rustRuleGlobs(rustGraph));
  add('R-RUST-05', 'No internal re-export facades (only lib.rs/test_support)', () => rustPubUses);
  add('R-RUST-06', 'Module tree integrity (declarations/files/classification)', () => rustRuleModuleTree(rustGraph));
  add('R-RUST-07', 'AppState cache/zip_tokens only via state module', () => rustRuleState(rustGraph));
  add('R-RUST-08', 'Forbidden sibling reverse edges stay removed', () => rustRuleForbiddenReverse(rustGraph));
  add('R-TS-01', 'TS layer matrix + shell/global-search no islands + island subdirs isolated', () => tsRuleLayer(tsGraph));
  add('R-TS-02', 'contracts is leaf; legacy islands contract paths forbidden', () => tsRuleContractsAndLegacy(tsGraph));
  add('R-TS-03', 'Strict zero TS import cycles (including type-only)', () => tsRuleCycles(tsGraph));
  add('R-TS-04', 'Build entries/worker roots and full TS reachability', () => tsRuleRoots(tsGraph));
  add('R-TS-05', 'CSS ownership/completeness/order (app.ts only, roots.css last)', () => tsRuleCss(tsGraph, files));
  add('R-TS-06', 'Relative TS imports resolve; dynamic imports literal', () => tsRuleResolution(tsGraph));
  add('R-VOCAB-01', 'Export rules contract consistency (export-rules.json)', () => checkExportVocabulary(files, rustGraph, tsGraph, ts, exportRules));
  add('R-VOCAB-02', 'Format families contract consistency (format-families.json, no generic)', () => checkFormatFamilies(files, rustGraph, tsGraph, ts, formatFamilies));
  add('R-VOCAB-03', 'Island manifest and media data-* shared vocabulary', () => checkIslandMediaVocabulary(files, rustGraph, tsGraph, ts));
  add('R-VOCAB-04', 'DOM selectors and data-* attributes registered in contracts/dom.ts', () => checkDomVocabulary(files, tsGraph, ts));
  const stats = {
    rust: {
      files: rustGraph.rustFiles.length,
      modules: rustGraph.modules.size,
      edges: rustGraph.edges.length,
      productionGlobs: rustGraph.globs.length,
      testOnlyGlobs: rustGraph.testGlobs.length,
      pubUseStatements: rustGraph.pubUses.length,
      pubUseItems: rustGraph.pubUses.reduce((n, u) => n + u.items.length, 0),
      cycles: rustCycles.length,
      layers: countBy(rustGraph.rustFiles, (f) => rustGraph.layerOf[f] || 'unclassified'),
    },
    ts: {
      files: tsGraph.tsFiles.length,
      edges: tsGraph.edges.length,
      importEdges: tsGraph.edges.filter((e) => e.targetKind === 'ts' || e.targetKind === 'contract-json').length,
      typeOnlyEdges: tsGraph.edges.filter((e) => e.typeOnly).length,
      cssEdges: tsGraph.edges.filter((e) => e.targetKind === 'css').length,
      externalEdges: tsGraph.edges.filter((e) => e.targetKind === 'external').length,
      buildEntries: tsGraph.entries,
      layers: countBy(tsGraph.tsFiles.map((f) => f.slice('web/src/'.length)), (f) => tsLayerOf(f) || 'unclassified'),
    },
    contracts: {
      exportRules: CONTRACT_EXPORT_REL,
      formatFamilies: CONTRACT_FAMILIES_REL,
      exportDefaults: exportRules.exportDefaults,
      highlightSkipChars: exportRules.highlightSkipChars,
      copyFeedbackMs: exportRules.copyFeedbackMs,
      families: formatFamilies.families.length,
    },
  };
  return { rules, stats };
}

function countBy(list, fn) {
  const out = {};
  for (const item of list) {
    const k = fn(item) || 'null';
    out[k] = (out[k] || 0) + 1;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

function renderHuman(result) {
  const lines = [];
  lines.push('architecture rules:');
  for (const r of result.rules) {
    lines.push((r.status === 'pass' ? 'PASS ' : 'FAIL ') + r.id + ' - ' + r.title + ' (' + r.count + ')');
    for (const v of r.violations) {
      let loc = v.from || '?';
      if (v.line) loc += ':' + v.line;
      let detail = '';
      if (v.to) detail += ' -> ' + v.to;
      if (v.nominal && v.nominal !== v.to) detail += ' [nominal ' + v.nominal + ']';
      if (v.viaReexport) detail += ' [via re-export]';
      if (v.raw) detail += ' | ' + v.raw;
      lines.push('  ' + loc + detail + ' :: ' + v.message);
      if (v.edges && v.edges.length) {
        for (const e of v.edges) lines.push('      ' + e.from + ':' + e.line + ' -> ' + e.to + ' | ' + e.raw + (e.typeOnly ? ' [type-only]' : ''));
      }
    }
  }
  const failed = result.rules.filter((r) => r.status === 'fail');
  lines.push('');
  if (failed.length === 0) lines.push('architecture OK (' + result.rules.length + ' rules; Rust ' + result.stats.rust.files + ' files/' + result.stats.rust.edges + ' edges; TS ' + result.stats.ts.files + ' files/' + result.stats.ts.edges + ' edges)');
  else lines.push('architecture FAILED: ' + failed.length + ' rule(s), ' + failed.reduce((n, r) => n + r.count, 0) + ' violation(s)');
  return lines.join('\n');
}

function main() {
  let opts;
  try {
    opts = parseCli(process.argv.slice(2));
    if (opts.help) { usage(); process.exitCode = 0; return; }
    if (opts.mode === 'selftest') { process.exitCode = runSelftest(opts.root); return; }
    const files = loadWorkspace(opts.root);
    const ts = loadTypeScript(opts.root);
    const result = buildRules(files, ts);
    const failed = result.rules.filter((r) => r.status === 'fail');
    if (opts.json) {
      const payload = { tool: 'check-architecture', schemaVersion: 1, ok: failed.length === 0, rules: result.rules, stats: result.stats };
      console.log(JSON.stringify(payload, null, 2));
    } else {
      console.log(renderHuman(result));
      console.log('');
      console.log('stats: ' + JSON.stringify(result.stats));
    }
    process.exitCode = failed.length === 0 ? 0 : 1;
  } catch (error) {
    if (error instanceof UsageError) {
      console.error('check-architecture: ' + error.message);
      process.exitCode = 2;
    } else {
      console.error('check-architecture: internal error: ' + (error && error.stack ? error.stack : String(error)));
      process.exitCode = 2;
    }
  }
}


main();