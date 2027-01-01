// Deterministic TS/TSX AST dependency graph and rules for tests/check-architecture.mjs.
// Uses the repository's existing web/node_modules/typescript; no git/network/writes.

import { createRequire } from 'node:module';
import { join, posix } from 'node:path';
import { UsageError } from './architecture-util.mjs';

export function loadTypeScript(root) {
  try {
    const require = createRequire(join(root, 'web/package.json'));
    return require('typescript');
  } catch (error) {
    throw new UsageError('cannot load web/node_modules/typescript; run npm --prefix web ci first (' + error.message + ')');
  }
}

// ---------------------------------------------------------------------------
// TS / TSX AST graph
// ---------------------------------------------------------------------------
export function tsLayerOf(rel) {
  if (rel.startsWith('contracts/')) return 'contracts';
  if (rel.startsWith('ui/')) return 'ui';
  if (rel.startsWith('format/')) return 'format';
  if (rel.startsWith('global-search/')) return 'global-search';
  if (rel.startsWith('shell/')) return 'shell';
  if (rel.startsWith('islands/')) return 'islands';
  if (rel.startsWith('styles/')) return 'styles';
  if (rel.startsWith('lib/')) return 'root';
  if (!rel.includes('/')) return 'root';
  return null;
}
function isTsFile(rel) { return /\.(ts|tsx)$/.test(rel); }
export const TS_LAYERS = ['root', 'shell', 'global-search', 'islands', 'format', 'ui', 'contracts', 'styles'];
export const TS_LAYER_ALLOWED = {
  root: ['root', 'shell', 'global-search', 'islands', 'format', 'ui', 'contracts', 'styles'],
  shell: ['shell', 'ui', 'root', 'contracts'],
  'global-search': ['global-search', 'ui', 'root', 'contracts'],
  islands: ['islands', 'ui', 'root', 'format', 'contracts'],
  format: ['format', 'contracts'],
  ui: ['ui', 'contracts'],
  contracts: ['contracts'],
  styles: [],
};
const TS_BUILD_ENTRY_RE = /['"](src\/[^'"]+\.(?:ts|tsx))['"]/g;
const TS_EXTS = ['.ts', '.tsx', '.d.ts'];
export function resolveTsSpec(fromRel, spec, workspace) {
  if (!spec.startsWith('.')) return { kind: 'external', spec };
  const baseRepo = posix.normalize(posix.join('web/src', posix.dirname(fromRel), spec));
  if (spec.endsWith('.css')) {
    if (workspace.has(baseRepo)) return { kind: 'css', target: baseRepo.slice('web/src/'.length) };
    return { kind: 'missing', spec, tried: baseRepo };
  }
  if (spec.endsWith('.txt')) {
    if (workspace.has(baseRepo)) return { kind: 'asset', target: baseRepo };
    return { kind: 'missing', spec, tried: baseRepo };
  }
  const candidates = [baseRepo, ...TS_EXTS.map((e) => baseRepo + e), ...TS_EXTS.map((e) => posix.join(baseRepo, 'index' + e))];
  for (const cand of candidates) {
    if (workspace.has(cand) && isTsFile(cand)) return { kind: 'ts', target: cand.slice('web/src/'.length) };
  }
  if (workspace.has(baseRepo)) {
    if (baseRepo.startsWith('web/src/contracts/')) return { kind: 'contract-json', target: baseRepo.slice('web/src/'.length) };
    return { kind: 'asset', target: baseRepo };
  }
  return { kind: 'missing', spec, tried: baseRepo };
}
export function parseTsGraph(files, ts) {
  const tsFiles = [...files.keys()].filter((k) => k.startsWith('web/src/') && isTsFile(k)).sort();
  const edges = [];
  const problems = [];
  const sourceFiles = new Map();
  for (const abs of tsFiles) {
    const from = abs.slice('web/src/'.length);
    const text = files.get(abs);
    const sf = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true, abs.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    sourceFiles.set(from, sf);
    const addEdge = (spec, kind, node, typeOnly, rawOverride) => {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      const raw = rawOverride || node.getText(sf).replace(/\s+/g, ' ').trim().slice(0, 200);
      const res = resolveTsSpec(from, spec, files);
      const base = { from, to: null, kind, spec, line, raw, typeOnly: !!typeOnly };
      if (res.kind === 'external') { edges.push({ ...base, external: spec, targetKind: 'external' }); return; }
      if (res.kind === 'missing') { edges.push({ ...base, targetKind: 'missing', tried: res.tried }); problems.push({ type: 'missing', from, line, spec, raw, tried: res.tried }); return; }
      if (res.kind === 'css') { edges.push({ ...base, kind: 'css', to: res.target, targetKind: 'css' }); return; }
      if (res.kind === 'contract-json') { edges.push({ ...base, to: res.target, targetKind: 'contract-json' }); return; }
      if (res.kind === 'asset') { edges.push({ ...base, to: res.target, targetKind: 'asset' }); return; }
      edges.push({ ...base, to: res.target, targetKind: 'ts' });
    };
    const clauseTypeOnly = (node) => {
      if (ts.isImportDeclaration(node)) {
        const clause = node.importClause;
        if (!clause) return false;
        if (clause.isTypeOnly) return true;
        const nb = clause.namedBindings;
        if (!clause.name && nb && ts.isNamedImports(nb) && nb.elements.length > 0 && nb.elements.every((el) => el.isTypeOnly)) return true;
        return false;
      }
      if (ts.isExportDeclaration(node)) {
        if (node.isTypeOnly) return true;
        const ec = node.exportClause;
        if (ec && ts.isNamedExports(ec) && ec.elements.length > 0 && ec.elements.every((el) => el.isTypeOnly)) return true;
        return false;
      }
      return false;
    };
    const visit = (node) => {
      if (ts.isImportDeclaration(node)) {
        const specNode = node.moduleSpecifier;
        if (specNode && ts.isStringLiteral(specNode)) addEdge(specNode.text, 'import', node, clauseTypeOnly(node));
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        addEdge(node.moduleSpecifier.text, 'export-from', node, clauseTypeOnly(node));
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const arg = node.arguments[0];
        if (arg && ts.isStringLiteral(arg)) addEdge(arg.text, 'dynamic', node, false);
        else problems.push({ type: 'non-literal-dynamic', from, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, raw: node.getText(sf).replace(/\s+/g, ' ').trim().slice(0, 200) });
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  const seen = new Set();
  const uniqEdges = [];
  for (const e of edges) {
    const k = [e.from, e.to, e.kind, e.line, e.spec, e.typeOnly ? 't' : 'v'].join('|');
    if (seen.has(k)) continue;
    seen.add(k);
    uniqEdges.push(e);
  }
  // build entries from web/build.mjs
  const buildContent = files.get('web/build.mjs') || '';
  const buildStripped = buildContent.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
  const entrySet = new Set();
  let em;
  TS_BUILD_ENTRY_RE.lastIndex = 0;
  while ((em = TS_BUILD_ENTRY_RE.exec(buildStripped))) entrySet.add(em[1].replace(/^src\//, ''));
  const entries = [...entrySet].sort();
  const tsSet = new Set(tsFiles.map((f) => f.slice('web/src/'.length)));
  const entryProblems = [];
  if (!files.has('web/build.mjs')) entryProblems.push({ type: 'missing-build', message: 'web/build.mjs is missing' });
  for (const e of entries) if (!tsSet.has(e)) entryProblems.push({ type: 'entry-missing-file', entry: e, message: 'build entry file does not exist: web/src/' + e });
  if (entries.length === 0) entryProblems.push({ type: 'no-entries', message: 'no build entry (src/*.ts) found in web/build.mjs' });
  return { tsFiles, tsSet, edges: uniqEdges, problems, entries, entryProblems, sourceFiles, texts: new Map(tsFiles.map((f) => [f.slice('web/src/'.length), files.get(f)])) };
}
export function tsRuleLayer(graph) {
  const violations = [];
  const allowed = {};
  for (const l of TS_LAYERS) allowed[l] = new Set(TS_LAYER_ALLOWED[l]);
  const seenFiles = new Set();
  for (const rel of graph.tsFiles.map((f) => f.slice('web/src/'.length))) {
    if (tsLayerOf(rel)) continue;
    if (seenFiles.has(rel)) continue;
    seenFiles.add(rel);
    violations.push({ rule: 'R-TS-01', message: 'unclassified TS/TSX module (add an explicit layer)', from: rel, to: null, line: 1, raw: '', nominal: null, viaReexport: false });
  }
  for (const e of graph.edges) {
    if (e.targetKind !== 'ts' && e.targetKind !== 'contract-json') continue;
    const lf = tsLayerOf(e.from);
    const lt = tsLayerOf(e.to);
    if (!lf || !lt) continue;
    if (!allowed[lf]?.has(lt)) {
      violations.push({ rule: 'R-TS-01', message: lf + ' may not depend on ' + lt, from: e.from, to: e.to, line: e.line, raw: e.raw, nominal: e.to, viaReexport: false, kind: e.kind, fromLayer: lf, toLayer: lt });
    }
    // island subdirectories must not import other island internals
    if (e.from.startsWith('islands/')) {
      const fromRest = e.from.slice('islands/'.length);
      if (fromRest.includes('/')) {
        const group = fromRest.split('/')[0];
        if (e.to.startsWith('islands/')) {
          const toRest = e.to.slice('islands/'.length);
          const toGroup = toRest.includes('/') ? toRest.split('/')[0] : null;
          if (toGroup !== group) {
            violations.push({ rule: 'R-TS-01', message: 'island subdirectory ' + group + ' may not import islands/' + toRest + ' (only own directory, contracts, ui, root or format)', from: e.from, to: e.to, line: e.line, raw: e.raw, nominal: e.to, viaReexport: false, kind: e.kind, fromLayer: lf, toLayer: lt });
          }
        }
      }
    }
  }
  return violations;
}
export function tsRuleContractsAndLegacy(graph) {
  const violations = [];
  const legacyRe = /(?:^|\/)islands\/(?:island-events|media-contract)(?:\.ts)?$/;
  for (const e of graph.edges) {
    const legacy = legacyRe.test(e.to || '') || /islands\/(?:island-events|media-contract)/.test(e.spec || '');
    if (legacy) {
      violations.push({ rule: 'R-TS-02', message: 'legacy contract path is forbidden; import from web/src/contracts instead', from: e.from, to: e.to, line: e.line, raw: e.raw, nominal: e.to || e.spec, viaReexport: false, kind: e.kind });
    }
  }
  for (const e of graph.edges) {
    const lf = tsLayerOf(e.from);
    if (lf !== 'contracts') continue;
    if (e.targetKind === 'ts' || e.targetKind === 'contract-json') {
      const lt = tsLayerOf(e.to);
      if (lt === 'contracts') continue;
      violations.push({ rule: 'R-TS-02', message: 'contracts is a leaf layer and may only import contracts', from: e.from, to: e.to, line: e.line, raw: e.raw, nominal: e.to, viaReexport: false, kind: e.kind });
    } else if (e.targetKind === 'external' || e.targetKind === 'asset' || e.targetKind === 'css' || e.targetKind === 'missing') {
      violations.push({ rule: 'R-TS-02', message: 'contracts is a leaf layer and may not import ' + (e.spec || e.to), from: e.from, to: e.to || null, line: e.line, raw: e.raw, nominal: e.to || e.spec || null, viaReexport: false, kind: e.kind });
    }
  }
  return violations;
}
export function tsRuleCycles(graph) {
  const tsFiles = graph.tsFiles.map((f) => f.slice('web/src/'.length));
  const adj = new Map();
  for (const f of tsFiles) adj.set(f, new Set());
  for (const e of graph.edges) {
    if (e.targetKind !== 'ts') continue;
    if (!adj.has(e.from) || !adj.has(e.to)) continue;
    adj.get(e.from).add(e.to);
  }
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  let idx = 0;
  const sccs = [];
  function strong(v) {
    index.set(v, idx);
    low.set(v, idx);
    idx += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v)) {
      if (!index.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
    }
    if (low.get(v) === index.get(v)) {
      const comp = [];
      while (true) {
        const w = stack.pop();
        onStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      comp.sort();
      const selfLoop = comp.length === 1 && adj.get(comp[0])?.has(comp[0]);
      if (comp.length > 1 || selfLoop) sccs.push(comp);
    }
  }
  for (const v of [...tsFiles].sort()) if (!index.has(v)) strong(v);
  const violations = [];
  for (const comp of sccs) {
    const set = new Set(comp);
    const witness = [];
    for (const e of graph.edges) {
      if (e.targetKind !== 'ts') continue;
      if (!set.has(e.from) || !set.has(e.to)) continue;
      witness.push({ from: e.from, to: e.to, line: e.line, raw: e.raw, nominal: e.to, viaReexport: false, typeOnly: !!e.typeOnly, kind: e.kind });
    }
    witness.sort((a, b) => [a.from, ':' + a.line, a.to, a.raw].join('|').localeCompare([b.from, ':' + b.line, b.to, b.raw].join('|')));
    violations.push({ rule: 'R-TS-03', message: 'TS import cycle (' + comp.length + ' files): ' + comp.join(', '), from: comp[0], to: comp.length === 1 ? comp[0] : comp[comp.length - 1], line: witness[0]?.line ?? 1, raw: witness[0]?.raw ?? '', nominal: null, viaReexport: false, files: comp, edges: witness });
  }
  violations.sort((a, b) => a.files.join('|').localeCompare(b.files.join('|')));
  return violations;
}
export function tsRuleRoots(graph) {
  const violations = [];
  for (const p of graph.entryProblems) violations.push({ rule: 'R-TS-04', message: p.message, from: 'web/build.mjs', to: p.entry || null, line: 1, raw: p.entry || '', nominal: null, viaReexport: false });
  const roots = graph.entries.filter((e) => graph.tsSet.has(e));
  const adj = new Map();
  for (const relay of graph.tsFiles.map((f) => f.slice('web/src/'.length))) adj.set(relay, []);
  for (const e of graph.edges) if (e.targetKind === 'ts' && adj.has(e.from) && adj.has(e.to)) adj.get(e.from).push(e.to);
  const vis = new Set();
  const stack = [...roots];
  while (stack.length) {
    const f = stack.pop();
    if (vis.has(f)) continue;
    vis.add(f);
    for (const t of adj.get(f) || []) stack.push(t);
  }
  const unreachable = graph.tsFiles.map((f) => f.slice('web/src/'.length)).filter((rel) => !vis.has(rel) && rel !== 'env.d.ts').sort();
  for (const rel of unreachable) violations.push({ rule: 'R-TS-04', message: 'TS file is unreachable from web/build.mjs entry roots', from: rel, to: null, line: 1, raw: '', nominal: null, viaReexport: false });
  return violations;
}
export function tsRuleCss(graph, workspace) {
  const violations = [];
  const expected = [...workspace.keys()].filter((k) => k.startsWith('web/src/styles/') && k.endsWith('.css')).map((k) => k.slice('web/src/'.length)).sort();
  const cssEdges = graph.edges.filter((e) => e.targetKind === 'css');
  const byTarget = new Map();
  for (const e of cssEdges) {
    if (e.from !== 'app.ts') violations.push({ rule: 'R-TS-05', message: 'CSS may only be imported by web/src/app.ts', from: e.from, to: e.to, line: e.line, raw: e.raw, nominal: e.to, viaReexport: false });
    if (!expected.includes(e.to)) violations.push({ rule: 'R-TS-05', message: 'CSS import is not a web/src/styles/*.css stylesheet', from: e.from, to: e.to, line: e.line, raw: e.raw, nominal: e.to, viaReexport: false });
    if (!byTarget.has(e.to)) byTarget.set(e.to, []);
    byTarget.get(e.to).push(e);
  }
  for (const [target, list] of byTarget) {
    if (list.length > 1) {
      for (const e of list.slice(1)) violations.push({ rule: 'R-TS-05', message: 'stylesheet imported more than once: ' + target, from: e.from, to: e.to, line: e.line, raw: e.raw, nominal: e.to, viaReexport: false });
    }
  }
  for (const exp of expected) {
    if (!byTarget.has(exp)) violations.push({ rule: 'R-TS-05', message: 'stylesheet not imported by web/src/app.ts: ' + exp, from: 'app.ts', to: exp, line: 1, raw: '', nominal: exp, viaReexport: false });
  }
  const appEdges = cssEdges.filter((e) => e.from === 'app.ts').sort((a, b) => a.line - b.line);
  if (byTarget.has('styles/roots.css')) {
    const last = appEdges[appEdges.length - 1];
    if (!last || last.to !== 'styles/roots.css') {
      violations.push({ rule: 'R-TS-05', message: 'roots.css must be the last CSS import in web/src/app.ts', from: 'app.ts', to: 'styles/roots.css', line: last?.line ?? 1, raw: last?.raw ?? '', nominal: 'styles/roots.css', viaReexport: false });
    }
  }
  return violations;
}
export function tsRuleResolution(graph) {
  const violations = [];
  for (const p of graph.problems) {
    if (p.type === 'missing') violations.push({ rule: 'R-TS-06', message: 'relative import cannot be resolved: ' + p.spec, from: p.from, to: null, line: p.line, raw: p.raw, nominal: p.tried || null, viaReexport: false });
    else if (p.type === 'non-literal-dynamic') violations.push({ rule: 'R-TS-06', message: 'dynamic import must use a string literal specifier', from: p.from, to: null, line: p.line, raw: p.raw, nominal: null, viaReexport: false });
  }
  return violations;
}