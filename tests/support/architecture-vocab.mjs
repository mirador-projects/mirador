// Shared vocabulary / contract consistency rules for tests/check-architecture.mjs.

import { UsageError, CONTRACT_EXPORT_REL, CONTRACT_FAMILIES_REL, isExportContractConsumer, isFormatContractConsumer } from './architecture-util.mjs';
import { lineAt } from './architecture-rust.mjs';
import { collectTsDatasetUsage, readDatasetKeyConstant } from './architecture-dataset.mjs';

export function validateExportRules(rules) {
  if (!rules || typeof rules !== 'object') throw new UsageError('export-rules.json must be an object');
  if (rules.schemaVersion !== 1) throw new UsageError('export-rules.json schemaVersion must be 1');
  const d = rules.exportDefaults;
  if (!d || !Number.isInteger(d.maxBytes) || !Number.isInteger(d.maxPages) || !Number.isInteger(d.maxDepth)) throw new UsageError('export-rules.json exportDefaults must contain integer maxBytes/maxPages/maxDepth');
  if (!Number.isInteger(rules.highlightSkipChars) || rules.highlightSkipChars <= 0) throw new UsageError('export-rules.json highlightSkipChars must be a positive integer');
  if (!Number.isInteger(rules.copyFeedbackMs) || rules.copyFeedbackMs <= 0) throw new UsageError('export-rules.json copyFeedbackMs must be a positive integer');
  const de = rules.docExtensions;
  if (!de || !Array.isArray(de.markdown) || !Array.isArray(de.html) || de.markdown.length === 0 || de.html.length === 0) throw new UsageError('export-rules.json docExtensions must contain markdown/html arrays');
  const qm = rules.queryMarkers;
  if (!qm || typeof qm.internal !== 'string' || !Array.isArray(qm.values) || !Array.isArray(qm.reserved) || !Array.isArray(qm.shellExcluded)) throw new UsageError('export-rules.json queryMarkers must contain internal/values/reserved/shellExcluded');
  return rules;
}
export function validateFormatFamilies(families) {
  if (!families || typeof families !== 'object' || families.schemaVersion !== 1) throw new UsageError('format-families.json schemaVersion must be 1');
  if (!Array.isArray(families.families) || families.families.length === 0 || families.families.some((f) => typeof f !== 'string')) throw new UsageError('format-families.json families must be a non-empty string array');
  if (new Set(families.families).size !== families.families.length) throw new UsageError('format-families.json families contains duplicates');
  if (!Array.isArray(families.indentationSensitive)) throw new UsageError('format-families.json indentationSensitive must be an array');
  for (const f of families.indentationSensitive) if (!families.families.includes(f)) throw new UsageError('format-families.json indentationSensitive contains unknown family: ' + f);
  return families;
}

function evalNumericExpr(expr) {
  if (typeof expr !== 'string') return null;
  const cleaned = expr.replace(/_/g, '').replace(/\b(?:u8|u16|u32|u64|usize|i8|i16|i32|i64|isize)\b/g, '').trim();
  if (!/^[0-9\s*+()\-]+$/.test(cleaned)) return null;
  try {
    const v = Function('return (' + cleaned + ')')();
    return Number.isFinite(v) ? v : null;
  } catch { return null; }
}
export function expectedByContractName(name) {
  const rules = [
    [/DEFAULT_EXPORT_MAX_BYTES/, 'maxBytes'],
    [/DEFAULT_EXPORT_MAX_PAGES/, 'maxPages'],
    [/DEFAULT_EXPORT_MAX_DEPTH/, 'maxDepth'],
    [/HIGHLIGHT_SKIP_CHARS/, 'highlightSkipChars'],
    [/COPY_FEEDBACK_MS/, 'copyFeedbackMs'],
  ];
  for (const [re, key] of rules) if (re.test(name)) return key;
  return null;
}
export function contractValue(rules, key) {
  if (key === 'maxBytes' || key === 'maxPages' || key === 'maxDepth') return rules.exportDefaults[key];
  if (key === 'highlightSkipChars') return rules.highlightSkipChars;
  if (key === 'copyFeedbackMs') return rules.copyFeedbackMs;
  return null;
}
export function checkExportVocabulary(files, rustGraph, tsGraph, ts, rules) {
  const violations = [];
  const seen = new Set();
  const push = (v) => {
    const k = [v.rule, v.from, v.line, v.message].join('|');
    if (seen.has(k)) return;
    seen.add(k);
    violations.push(v);
  };
  // 1) Rust constant definitions & numeric literals
  for (const f of rustGraph.rustFiles) {
    const info = rustGraph.fileInfo.get(f);
    const allowed = isExportContractConsumer(f, files);
    const code = info.code;
    const constRe = /(?:pub\s+)?(?:const|static)\s+(?:mut\s+)?([A-Z][A-Z0-9_]*)\s*:\s*[^=]+=\s*([^;]+);/g;
    let m;
    while ((m = constRe.exec(code))) {
      const name = m[1];
      const expr = m[2].trim();
      const line = lineAt(code, m.index);
      const key = expectedByContractName(name);
      const val = evalNumericExpr(expr);
      if (key) {
        const expected = contractValue(rules, key);
        if (allowed) {
          if (val !== null && val !== expected) push({ rule: 'R-VOCAB-01', message: 'contract constant ' + name + ' = ' + val + ' does not match export-rules.json ' + key + '=' + expected, from: f, to: CONTRACT_EXPORT_REL, line, raw: m[0].replace(/\s+/g, ' ').trim().slice(0, 160), nominal: null, viaReexport: false });
        } else if (val !== null) {
          push({ rule: 'R-VOCAB-01', message: 'hardcoded export contract constant ' + name + ' (must derive from export-rules.json)', from: f, to: CONTRACT_EXPORT_REL, line, raw: m[0].replace(/\s+/g, ' ').trim().slice(0, 160), nominal: null, viaReexport: false });
        }
      }
    }
  }
  // 1b) TS hardcoded contract constants/numbers
  const evalTsNumeric = (node) => {
    if (ts.isNumericLiteral(node)) return Number(node.text.replace(/_/g, ''));
    if (ts.isParenthesizedExpression(node)) return evalTsNumeric(node.expression);
    if (ts.isPrefixUnaryExpression(node)) {
      if (node.operator === ts.SyntaxKind.MinusToken) { const v = evalTsNumeric(node.operand); return v === null ? null : -v; }
      if (node.operator === ts.SyntaxKind.PlusToken) return evalTsNumeric(node.operand);
      return null;
    }
    if (ts.isBinaryExpression(node)) {
      const a = evalTsNumeric(node.left);
      const b = evalTsNumeric(node.right);
      if (a === null || b === null) return null;
      const op = node.operatorToken.kind;
      if (op === ts.SyntaxKind.AsteriskToken) return a * b;
      if (op === ts.SyntaxKind.PlusToken) return a + b;
      if (op === ts.SyntaxKind.MinusToken) return a - b;
      if (op === ts.SyntaxKind.SlashToken) return b === 0 ? null : a / b;
      return null;
    }
    return null;
  };
  const isTsNumericExpr = (node) => ts.isNumericLiteral(node) || ts.isParenthesizedExpression(node) || ts.isPrefixUnaryExpression(node) || ts.isBinaryExpression(node);
  for (const [rel, sf] of tsGraph.sourceFiles) {
    if (isExportContractConsumer(rel, files)) continue;
    const visit = (node) => {
      if ((ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) && node.initializer) {
        const name = ts.isVariableDeclaration(node) ? (ts.isIdentifier(node.name) ? node.name.text : '') : (ts.isIdentifier(node.name) ? node.name.text : ts.isStringLiteral(node.name) ? node.name.text : '');
        const key = expectedByContractName(name);
        if (key && isTsNumericExpr(node.initializer)) {
          const val = evalTsNumeric(node.initializer);
          if (val !== null) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            push({ rule: 'R-VOCAB-01', message: 'hardcoded export contract constant ' + name + ' = ' + val + ' (must derive from export-rules.json)', from: rel, to: CONTRACT_EXPORT_REL, line, raw: node.getText(sf).replace(/\s+/g, ' ').slice(0, 160), nominal: null, viaReexport: false });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  // 2) CLI default semantic check
  for (const f of rustGraph.rustFiles) {
    const keep = rustGraph.fileInfo.get(f).keep;
    const checks = [
      { key: 'maxBytes', re: /long\s*=\s*"export-max-bytes"[\s\S]{0,240}?default_value\s*=\s*"([^"]+)"/, parse: (s) => { const mm = /^(\d+)([KMG]?)$/i.exec(s.trim()); if (!mm) return null; const mult = { '': 1, K: 1024, M: 1024 * 1024, G: 1024 * 1024 * 1024 }[mm[2].toUpperCase()]; return Number(mm[1]) * mult; } },
      { key: 'maxPages', re: /long\s*=\s*"export-max-pages"[\s\S]{0,240}?default_value_t\s*=\s*([0-9_]+)/, parse: (s) => Number(s.replace(/_/g, '')) },
      { key: 'maxDepth', re: /long\s*=\s*"export-max-depth"[\s\S]{0,240}?default_value_t\s*=\s*([0-9_]+)/, parse: (s) => Number(s.replace(/_/g, '')) },
    ];
    for (const c of checks) {
      const m = c.re.exec(keep);
      if (!m) continue;
      const actual = c.parse(m[1]);
      const expected = contractValue(rules, c.key);
      if (actual === null || actual !== expected) {
        push({ rule: 'R-VOCAB-01', message: 'CLI default for export-max-' + c.key.replace(/^max/, '').toLowerCase() + ' = ' + m[1] + ' disagrees with export-rules.json ' + c.key + '=' + expected, from: f, to: CONTRACT_EXPORT_REL, line: lineAt(keep, m.index), raw: m[0].replace(/\s+/g, ' ').trim().slice(0, 160), nominal: null, viaReexport: false });
      }
    }
  }
  // 3) attribute / dataset name consistency
  const expectedDataKeys = ['maxBytes', 'maxPages', 'maxDepth'].map((k) => 'export-max-' + k.replace(/^max/, '').toLowerCase());
  const expectedDataset = ['maxBytes', 'maxPages', 'maxDepth'].map((k) => 'exportMax' + k.slice(3));
  const expectedFlags = expectedDataKeys.map((k) => '--' + k);
  const rustTokens = new Set();
  for (const f of rustGraph.rustFiles) {
    const keep = rustGraph.fileInfo.get(f).keep;
    const re = /export-max-[a-z-]+\b/g;
    let m;
    while ((m = re.exec(keep))) rustTokens.add(m[0]);
  }
  const tsAttrTokens = new Set();
  const tsDatasetTokens = new Set();
  for (const [rel, sf] of tsGraph.sourceFiles) {
    const visit = (node) => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        if (/^export-max-[a-z-]+$/.test(node.text)) tsAttrTokens.add(node.text);
        else if (/^data-export-max-[a-z-]+$/.test(node.text)) tsAttrTokens.add(node.text.slice('data-'.length));
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  // dataset usage: .dataset.exportMax* / dataset['exportMax*'] / template
  // indexing / statically resolved contract-derived keys / dataset destructuring
  const datasetUsage = collectTsDatasetUsage(files, tsGraph, ts);
  for (const t of datasetUsage.tokens) tsDatasetTokens.add(t);
  for (const u of datasetUsage.unresolved) {
    push({ rule: 'R-VOCAB-01', message: 'dataset key cannot be statically resolved: ' + u.raw + ' (use a string/template literal or a static string/object constant derived from web/src/contracts/export-rules; dynamic variables and function parameters are not allowed for export dataset keys)', from: u.from, to: CONTRACT_EXPORT_REL, line: u.line, raw: u.raw, nominal: null, viaReexport: false });
  }
  // 3b) exported EXPORT_MAX_DATASET_KEYS constant must match the contract-derived names
  const datasetKeyConst = readDatasetKeyConstant(files, tsGraph, ts);
  if (datasetKeyConst.present) {
    if (!datasetKeyConst.resolved) {
      push({ rule: 'R-VOCAB-01', message: 'EXPORT_MAX_DATASET_KEYS in web/src/contracts/export-rules.ts cannot be statically resolved to dataset key strings' + (datasetKeyConst.key ? ' (non-string value for ' + datasetKeyConst.key + ')' : ''), from: 'web/src/contracts/export-rules.ts', to: CONTRACT_EXPORT_REL, line: 1, raw: 'EXPORT_MAX_DATASET_KEYS', nominal: null, viaReexport: false });
    } else {
      const constSet = new Set(datasetKeyConst.values);
      const expectedSet = new Set(expectedDataset);
      const unknownConst = [...constSet].filter((k) => !expectedSet.has(k)).sort();
      const missingConst = expectedDataset.filter((k) => !constSet.has(k));
      if (unknownConst.length || missingConst.length) {
        push({ rule: 'R-VOCAB-01', message: 'EXPORT_MAX_DATASET_KEYS differs from export-rules.json dataset names: unknown=[' + unknownConst.join(', ') + '] missing=[' + missingConst.join(', ') + ']', from: 'web/src/contracts/export-rules.ts', to: CONTRACT_EXPORT_REL, line: 1, raw: 'EXPORT_MAX_DATASET_KEYS', nominal: null, viaReexport: false });
      }
    }
  }
  for (const t of [...rustTokens, ...tsAttrTokens].sort()) {
    if (!expectedDataKeys.includes(t)) push({ rule: 'R-VOCAB-01', message: 'unknown export-max attribute name ' + t + ' (contract expects ' + expectedDataKeys.join(', ') + ')', from: 'web/src/contracts/export-rules.json', to: CONTRACT_EXPORT_REL, line: 1, raw: t, nominal: null, viaReexport: false });
  }
  for (const t of [...tsDatasetTokens].sort()) {
    if (!expectedDataset.includes(t)) push({ rule: 'R-VOCAB-01', message: 'unknown export dataset name ' + t + ' (contract expects ' + expectedDataset.join(', ') + ')', from: 'web/src', to: CONTRACT_EXPORT_REL, line: 1, raw: t, nominal: null, viaReexport: false });
  }
  for (const k of expectedDataKeys) {
    if (!rustTokens.has(k)) push({ rule: 'R-VOCAB-01', message: 'export attribute name missing from Rust/CLI/config usage: ' + k, from: 'src', to: CONTRACT_EXPORT_REL, line: 1, raw: k, nominal: null, viaReexport: false });
    if (!tsAttrTokens.has(k) && !tsDatasetTokens.has(expectedDataset[expectedDataKeys.indexOf(k)])) push({ rule: 'R-VOCAB-01', message: 'export attribute/dataset name missing from TS usage: ' + k, from: 'web/src', to: CONTRACT_EXPORT_REL, line: 1, raw: k, nominal: null, viaReexport: false });
  }
  // 4) docExtensions duplicate literals
  for (const f of rustGraph.rustFiles) {
    if (isExportContractConsumer(f, files)) continue;
    if (/(?:^|\/)file_types\.rs$/.test(f)) continue;
    const keep = rustGraph.fileInfo.get(f).keep;
    const arrays = [
      { re: /&\s*\[\s*"md"\s*,\s*"markdown"\s*\]/g, label: 'markdown' },
      { re: /&\s*\[\s*"html"\s*,\s*"htm"\s*\]/g, label: 'html' },
      { re: /\[\s*"md"\s*,\s*"markdown"\s*\]/g, label: 'markdown' },
      { re: /\[\s*"html"\s*,\s*"htm"\s*\]/g, label: 'html' },
    ];
    for (const a of arrays) {
      let m;
      while ((m = a.re.exec(keep))) push({ rule: 'R-VOCAB-01', message: 'duplicated docExtensions.' + a.label + ' array (use export-rules.json)', from: f, to: CONTRACT_EXPORT_REL, line: lineAt(keep, m.index), raw: m[0].replace(/\s+/g, ' '), nominal: null, viaReexport: false });
    }
    const chains = [
      { re: /\.ends_with\(\s*"\.md"\s*\)[\s\S]{0,160}?\.ends_with\(\s*"\.markdown"\s*\)/g, label: 'markdown' },
      { re: /\.ends_with\(\s*"\.markdown"\s*\)[\s\S]{0,160}?\.ends_with\(\s*"\.md"\s*\)/g, label: 'markdown' },
      { re: /\.ends_with\(\s*"\.html"\s*\)[\s\S]{0,160}?\.ends_with\(\s*"\.htm"\s*\)/g, label: 'html' },
      { re: /\.ends_with\(\s*"\.htm"\s*\)[\s\S]{0,160}?\.ends_with\(\s*"\.html"\s*\)/g, label: 'html' },
    ];
    for (const c of chains) {
      let m;
      while ((m = c.re.exec(keep))) push({ rule: 'R-VOCAB-01', message: 'duplicated docExtensions.' + c.label + ' ends_with check (use export-rules.json)', from: f, to: CONTRACT_EXPORT_REL, line: lineAt(keep, m.index), raw: m[0].replace(/\s+/g, ' ').slice(0, 120), nominal: null, viaReexport: false });
    }
  }
  for (const [rel, sf] of tsGraph.sourceFiles) {
    if (isExportContractConsumer(rel, files)) continue;
    const text = tsGraph.texts.get(rel);
    const visit = (node) => {
      if (ts.isArrayLiteralExpression(node)) {
        const vals = node.elements.map((el) => (ts.isStringLiteral(el) ? el.text : null));
        if (vals.length === 2 && ((vals[0] === 'md' && vals[1] === 'markdown') || (vals[1] === 'md' && vals[0] === 'markdown'))) {
          const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          push({ rule: 'R-VOCAB-01', message: 'duplicated docExtensions.markdown array (use export-rules.json)', from: rel, to: CONTRACT_EXPORT_REL, line, raw: node.getText(sf).replace(/\s+/g, ' '), nominal: null, viaReexport: false });
        }
        if (vals.length === 2 && ((vals[0] === 'html' && vals[1] === 'htm') || (vals[1] === 'html' && vals[0] === 'htm'))) {
          const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          push({ rule: 'R-VOCAB-01', message: 'duplicated docExtensions.html array (use export-rules.json)', from: rel, to: CONTRACT_EXPORT_REL, line, raw: node.getText(sf).replace(/\s+/g, ' '), nominal: null, viaReexport: false });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    const chains = [
      { re: /\.endsWith\(\s*["']\.md["']\s*\)[\s\S]{0,160}?\.endsWith\(\s*["']\.markdown["']\s*\)/g, label: 'markdown' },
      { re: /\.endsWith\(\s*["']\.markdown["']\s*\)[\s\S]{0,160}?\.endsWith\(\s*["']\.md["']\s*\)/g, label: 'markdown' },
      { re: /\.endsWith\(\s*["']\.html["']\s*\)[\s\S]{0,160}?\.endsWith\(\s*["']\.htm["']\s*\)/g, label: 'html' },
      { re: /\.endsWith\(\s*["']\.htm["']\s*\)[\s\S]{0,160}?\.endsWith\(\s*["']\.html["']\s*\)/g, label: 'html' },
    ];
    for (const c of chains) {
      let m;
      while ((m = c.re.exec(text))) push({ rule: 'R-VOCAB-01', message: 'duplicated docExtensions.' + c.label + ' endsWith check (use export-rules.json)', from: rel, to: CONTRACT_EXPORT_REL, line: lineAt(text, m.index), raw: m[0].replace(/\s+/g, ' ').slice(0, 120), nominal: null, viaReexport: false });
    }
  }
  // 4b) docExtensions parity with the single file_type registry (file_types.rs).
  const registryFiles = rustGraph.rustFiles.filter((f) => /(?:^|\/)file_types\.rs$/.test(f)).sort();
  if (registryFiles.length === 0) {
    push({ rule: 'R-VOCAB-01', message: 'cannot find file_types.rs registry for docExtensions parity', from: 'src', to: CONTRACT_EXPORT_REL, line: 1, raw: '', nominal: null, viaReexport: false });
  } else {
    const regFile = registryFiles[0];
    const keep = rustGraph.fileInfo.get(regFile).keep;
    const parseClass = (label) => {
      const re = new RegExp('\\(\\s*&\\[([^\\]]*)\\]\\s*,\\s*FileClass::' + label + '\\s*\\)');
      const m = re.exec(keep);
      if (!m) return null;
      return { line: lineAt(keep, m.index), exts: [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1].toLowerCase()).sort() };
    };
    const expected = {
      markdown: rules.docExtensions.markdown.map((s) => s.toLowerCase()).sort(),
      html: rules.docExtensions.html.map((s) => s.toLowerCase()).sort(),
      Markdown: rules.docExtensions.markdown.map((s) => s.toLowerCase()).sort(),
      Html: rules.docExtensions.html.map((s) => s.toLowerCase()).sort(),
    };
    for (const [label, key] of [['Markdown', 'markdown'], ['Html', 'html']]) {
      const parsed = parseClass(label);
      if (!parsed) {
        const missing = expected[key].filter((e) => !keep.includes('"' + e + '"'));
        if (missing.length > 0) push({ rule: 'R-VOCAB-01', message: 'file_types.rs docExtensions.' + key + ' parity cannot be verified; missing extensions: ' + missing.join(', '), from: regFile, to: CONTRACT_EXPORT_REL, line: 1, raw: '', nominal: null, viaReexport: false });
        continue;
      }
      if (JSON.stringify(parsed.exts) !== JSON.stringify(expected[key])) {
        push({ rule: 'R-VOCAB-01', message: 'file_types.rs docExtensions.' + key + ' differs from export-rules.json (file_types: ' + parsed.exts.join(',') + '; contract: ' + expected[key].join(',') + ')', from: regFile, to: CONTRACT_EXPORT_REL, line: parsed.line, raw: '&[' + parsed.exts.join(', ') + ']', nominal: null, viaReexport: false });
      }
    }
  }
  // 5) marker definitions duplication
  const markerVocab = new Set([rules.queryMarkers.internal, ...rules.queryMarkers.values, ...rules.queryMarkers.reserved, ...rules.queryMarkers.shellExcluded]);
  const markerValueVocab = new Set([...rules.queryMarkers.values, ...rules.queryMarkers.reserved, ...rules.queryMarkers.shellExcluded].filter((m) => m !== rules.queryMarkers.internal));
  for (const f of rustGraph.rustFiles) {
    if (isExportContractConsumer(f, files)) continue;
    const keep = rustGraph.fileInfo.get(f).keep;
    const constRe = /(?:pub\s+)?(?:const|static)\s+(?:mut\s+)?([A-Z][A-Z0-9_]*)\s*:\s*[^=]+=\s*"([^"]+)"/g;
    let m;
    while ((m = constRe.exec(keep))) {
      if (/(?:MARKER|INTERNAL_QUERY|SHELL_EXCLUD)/.test(m[1]) && markerVocab.has(m[2])) {
        push({ rule: 'R-VOCAB-01', message: 'duplicated query marker constant ' + m[1] + ' = "' + m[2] + '" (use export-rules.json)', from: f, to: CONTRACT_EXPORT_REL, line: lineAt(keep, m.index), raw: m[0].replace(/\s+/g, ' ').trim().slice(0, 160), nominal: null, viaReexport: false });
      }
    }
    const internalRe = /"__mirador"/g;
    while ((m = internalRe.exec(keep))) {
      const start = Math.max(0, m.index - 500);
      const end = Math.min(keep.length, m.index + 500);
      const windowText = keep.slice(start, end);
      const vals = new Set();
      const strRe = /"([^"\\]*(?:\\.[^"\\]*)*)"/g;
      let sm;
      while ((sm = strRe.exec(windowText))) {
        if (markerValueVocab.has(sm[1])) vals.add(sm[1]);
      }
      if (vals.size >= 2) {
        push({ rule: 'R-VOCAB-01', message: 'duplicated query marker dispatch/exclusion list (' + [...vals].sort().join(', ') + ') (use export-rules.json)', from: f, to: CONTRACT_EXPORT_REL, line: lineAt(keep, m.index), raw: 'window around "__mirador"', nominal: null, viaReexport: false });
      }
    }
  }
  for (const [rel, sf] of tsGraph.sourceFiles) {
    if (isExportContractConsumer(rel, files)) continue;
    const visit = (node) => {
      if ((ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) && node.initializer) {
        const name = ts.isVariableDeclaration(node) ? (ts.isIdentifier(node.name) ? node.name.text : '') : (ts.isIdentifier(node.name) ? node.name.text : ts.isStringLiteral(node.name) ? node.name.text : '');
        if (/(?:MARKER|INTERNAL_QUERY|SHELL_EXCLUD)/.test(name)) {
          const texts = [];
          const collect = (n) => {
            if (ts.isStringLiteral(n)) texts.push(n.text);
            ts.forEachChild(n, collect);
          };
          collect(node.initializer);
          const hits = texts.filter((t) => markerVocab.has(t));
          if (hits.length > 0) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            push({ rule: 'R-VOCAB-01', message: 'duplicated query marker definition ' + name + ' (use web/src/contracts)', from: rel, to: CONTRACT_EXPORT_REL, line, raw: node.getText(sf).replace(/\s+/g, ' ').slice(0, 160), nominal: null, viaReexport: false });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return mergeByLocation(violations);
}

function mergeByLocation(list) {
  const map = new Map();
  for (const v of list) {
    const k = [v.rule, v.from, v.line, v.to ?? '', v.nominal ?? ''].join('|');
    if (!map.has(k)) map.set(k, { ...v });
    else {
      const prev = map.get(k);
      if (!prev.message.includes(v.message)) prev.message += '; ' + v.message;
    }
  }
  return [...map.values()];
}
export function extractTsFormatFamilies(tsGraph, ts) {
  const sets = [];
  for (const [rel, sf] of tsGraph.sourceFiles) {
    const visit = (node) => {
      if (ts.isTypeAliasDeclaration(node) && node.name.text === 'FormatFamily' && ts.isUnionTypeNode(node.type)) {
        const names = [];
        for (const t of node.type.types) if (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal)) names.push(t.literal.text);
        if (names.length > 0) sets.push({ rel, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, names });
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  sets.sort((a, b) => a.rel.localeCompare(b.rel) || a.line - b.line);
  return sets;
}
export function checkFormatFamilies(files, rustGraph, tsGraph, ts, families) {
  const violations = [];
  const seen = new Set();
  const push = (v) => { const k = [v.rule, v.from, v.line, v.message].join('|'); if (seen.has(k)) return; seen.add(k); violations.push(v); };
  const expected = families.families.slice().sort();
  if (expected.includes('generic')) push({ rule: 'R-VOCAB-02', message: 'format-families.json must not contain generic', from: CONTRACT_FAMILIES_REL, to: CONTRACT_FAMILIES_REL, line: 1, raw: 'generic', nominal: null, viaReexport: false });
  // TS families
  const tsSets = extractTsFormatFamilies(tsGraph, ts);
  const contractRefTs = [...tsGraph.tsFiles].some((f) => (files.get(f) || '').includes('format-families.json'));
  if (tsSets.length === 0 && !contractRefTs) {
    push({ rule: 'R-VOCAB-02', message: 'cannot find TS FormatFamily union and no TS file consumes format-families.json', from: 'web/src/format', to: CONTRACT_FAMILIES_REL, line: 1, raw: '', nominal: null, viaReexport: false });
  }
  for (const set of tsSets) {
    const actual = set.names.slice().sort();
    const missing = expected.filter((f) => !actual.includes(f));
    const extra = actual.filter((f) => !expected.includes(f));
    if (missing.length || extra.length) {
      push({ rule: 'R-VOCAB-02', message: 'TS FormatFamily union differs from format-families.json' + (missing.length ? '; missing: ' + missing.join(', ') : '') + (extra.length ? '; extra: ' + extra.join(', ') : ''), from: set.rel, to: CONTRACT_FAMILIES_REL, line: set.line, raw: 'FormatFamily', nominal: null, viaReexport: false });
    }
    if (actual.includes('generic')) push({ rule: 'R-VOCAB-02', message: 'TS FormatFamily union must not contain generic', from: set.rel, to: CONTRACT_FAMILIES_REL, line: set.line, raw: "FormatFamily ... 'generic'", nominal: null, viaReexport: false });
  }
  // TS format source must not retain generic family string
  for (const [rel, sf] of tsGraph.sourceFiles) {
    if (rel.startsWith('contracts/')) continue;
    if (!rel.startsWith('format/')) continue;
    const visit = (node) => {
      if (ts.isStringLiteral(node) && node.text === 'generic') {
        push({ rule: 'R-VOCAB-02', message: "format family 'generic' is forbidden (removed fallback family)", from: rel, to: CONTRACT_FAMILIES_REL, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, raw: node.getText(sf), nominal: null, viaReexport: false });
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  // Rust families: contract consumer or explicit family table
  const rustContractRef = [...rustGraph.rustFiles].some((f) => (files.get(f) || '').includes('format-families.json')) || (files.get('build.rs') || '').includes('format-families.json');
  if (rustContractRef) {
    // contract consumed; if an explicit family table exists, validate it too
  }
  const candidates = [];
  for (const f of rustGraph.rustFiles) {
    if (isFormatContractConsumer(f, files) && (files.get(f) || '').includes('format-families.json')) continue;
    const keep = rustGraph.fileInfo.get(f).keep;
    const re = /(?:pub\s+)?(?:const|static)\s+([A-Z][A-Z0-9_]*FAMIL[A-Z0-9_]*)\s*:[^=]+=\s*&?\s*\[([^\]]*)\]/g;
    let m;
    while ((m = re.exec(keep))) {
      const names = [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
      if (names.length > 0) candidates.push({ file: f, line: lineAt(keep, m.index), name: m[1], names });
    }
  }
  if (!rustContractRef && candidates.length === 0) {
    push({ rule: 'R-VOCAB-02', message: 'Rust does not consume format-families.json and no Rust family table was found (arch-rust alignment required)', from: 'src', to: CONTRACT_FAMILIES_REL, line: 1, raw: '', nominal: null, viaReexport: false });
  }
  for (const cand of candidates) {
    const actual = cand.names.slice().sort();
    const missing = expected.filter((f) => !actual.includes(f));
    const extra = actual.filter((f) => !expected.includes(f));
    if (missing.length || extra.length) push({ rule: 'R-VOCAB-02', message: 'Rust family table ' + cand.name + ' differs from format-families.json' + (missing.length ? '; missing: ' + missing.join(', ') : '') + (extra.length ? '; extra: ' + extra.join(', ') : ''), from: cand.file, to: CONTRACT_FAMILIES_REL, line: cand.line, raw: cand.name, nominal: null, viaReexport: false });
    if (actual.includes('generic')) push({ rule: 'R-VOCAB-02', message: 'Rust family table must not contain generic', from: cand.file, to: CONTRACT_FAMILIES_REL, line: cand.line, raw: cand.name, nominal: null, viaReexport: false });
  }
  return violations;
}
export function extractTsIslandNames(tsGraph, ts) {
  for (const [rel, sf] of tsGraph.sourceFiles) {
    let names = null;
    const visit = (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'islands' && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
        names = [];
        for (const prop of node.initializer.properties) {
          if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name)) names.push(prop.name.text);
          else if (ts.isShorthandPropertyAssignment(prop)) names.push(prop.name.text);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    if (names && names.length) return { file: rel, names: names.sort() };
  }
  return null;
}
export function checkIslandMediaVocabulary(files, rustGraph, tsGraph, ts) {
  const violations = [];
  const tsIslands = extractTsIslandNames(tsGraph, ts);
  if (!tsIslands) {
    violations.push({ rule: 'R-VOCAB-03', message: 'cannot extract TS island registry from web/src/islands.ts', from: 'web/src/islands.ts', to: null, line: 1, raw: '', nominal: null, viaReexport: false });
  } else {
    const rustNames = new Set();
    for (const f of rustGraph.rustFiles) {
      const keep = rustGraph.fileInfo.get(f).keep;
      const dataRe = /data-islands=\\?"([^"\\]*)\\?"/g;
      let m;
      while ((m = dataRe.exec(keep))) {
        if (/^[a-z][a-z0-9-]*(?:\s+[a-z][a-z0-9-]*)*$/.test(m[1])) for (const n of m[1].split(/\s+/).filter(Boolean)) rustNames.add(n);
      }
      const fnRe = /\bfn\s+([A-Za-z0-9_]*islands[A-Za-z0-9_]*)\s*\(/gi;
      while ((m = fnRe.exec(keep))) {
        let i = m.index + m[0].length;
        while (i < keep.length && keep[i] !== '{') i += 1;
        if (i >= keep.length) continue;
        let depth = 0;
        let end = i;
        for (let x = i; x < keep.length; x += 1) {
          if (keep[x] === '{') depth += 1;
          else if (keep[x] === '}') { depth -= 1; if (depth === 0) { end = x; break; } }
        }
        const body = keep.slice(i, end);
        for (const sm of body.matchAll(/"([a-z][a-z0-9-]*)"/g)) rustNames.add(sm[1]);
      }
    }
    const tsSet = new Set(tsIslands.names);
    const rustSet = new Set([...rustNames].sort());
    void rustSet;
    const missingRust = tsIslands.names.filter((n) => !rustNames.has(n));
    const missingTs = [...rustNames].filter((n) => !tsSet.has(n)).sort();
    if (rustNames.size === 0) {
      violations.push({ rule: 'R-VOCAB-03', message: 'cannot extract Rust island manifest names (data-islands / *island* functions)', from: 'src', to: null, line: 1, raw: '', nominal: null, viaReexport: false });
    } else {
      for (const n of missingRust) violations.push({ rule: 'R-VOCAB-03', message: 'island registries differ: TS registry has "' + n + '" but Rust emits no such island', from: tsIslands.file, to: 'src', line: 1, raw: n, nominal: null, viaReexport: false });
      for (const n of missingTs) violations.push({ rule: 'R-VOCAB-03', message: 'island registries differ: Rust emits "' + n + '" but TS registry lacks it', from: 'src', to: tsIslands.file, line: 1, raw: n, nominal: null, viaReexport: false });
    }
  }
  // media data-* attributes: Rust emitted subset of TS contract constants
  const rustAttrs = new Set();
  for (const f of rustGraph.rustFiles) {
    const keep = rustGraph.fileInfo.get(f).keep;
    for (const m of keep.matchAll(/data-media(?:-[a-z]+)?/g)) rustAttrs.add(m[0]);
  }
  const tsAttrs = new Set();
  for (const [rel, sf] of tsGraph.sourceFiles) {
    if (!rel.startsWith('contracts/') && rel !== 'islands/media-contract.ts') continue;
    const visit = (node) => {
      if (ts.isStringLiteral(node) && /^data-media(?:-[a-z]+)?$/.test(node.text)) tsAttrs.add(node.text);
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  if (tsAttrs.size === 0) {
    violations.push({ rule: 'R-VOCAB-03', message: 'cannot find TS media data-* contract constants (web/src/contracts/media-contract.ts)', from: 'web/src/contracts/media-contract.ts', to: null, line: 1, raw: '', nominal: null, viaReexport: false });
  } else {
    for (const a of [...rustAttrs].sort()) {
      if (!tsAttrs.has(a)) violations.push({ rule: 'R-VOCAB-03', message: 'Rust emits media attribute ' + a + ' missing from TS media contract', from: 'src', to: 'web/src/contracts/media-contract.ts', line: 1, raw: a, nominal: null, viaReexport: false });
    }
    for (const req of ['data-media', 'data-media-src', 'data-media-name']) {
      if (!rustAttrs.has(req)) violations.push({ rule: 'R-VOCAB-03', message: 'Rust media rows do not emit required attribute ' + req, from: 'src', to: 'web/src/contracts/media-contract.ts', line: 1, raw: req, nominal: null, viaReexport: false });
      if (!tsAttrs.has(req)) violations.push({ rule: 'R-VOCAB-03', message: 'TS media contract lacks attribute ' + req, from: 'web/src/contracts/media-contract.ts', to: null, line: 1, raw: req, nominal: null, viaReexport: false });
    }
  }
  return violations;
}

export function checkDomVocabulary(files, tsGraph, ts) {
  const violations = [];
  const push = (v) => violations.push({ rule: 'R-VOCAB-04', from: v.from, to: 'web/src/contracts/dom.ts', line: v.line || 1, raw: v.raw || '', nominal: null, viaReexport: false, message: v.message });
  const domRel = 'contracts/dom.ts';
  const domKey = 'web/src/' + domRel;
  const domSource = files.get(domKey);
  if (!domSource) {
    push({ from: domKey, message: 'cannot read DOM/data-* registry (web/src/contracts/dom.ts)' });
    return violations;
  }
  const selectors = new Set();
  const attrs = new Set();
  const selStart = domSource.indexOf('export const DOM_SELECTORS = {');
  const selEnd = domSource.indexOf('} as const;', selStart);
  if (selStart < 0 || selEnd < 0) push({ from: domKey, message: 'cannot locate DOM_SELECTORS block' });
  else for (const m of domSource.slice(selStart, selEnd).matchAll(/^\s+[a-zA-Z0-9_]+: '([^']+)',/gm)) selectors.add(m[1]);
  for (const m of domSource.matchAll(/export const MARKDOWN_BODY_SELECTOR = '([^']+)'/g)) selectors.add(m[1]);
  const attrStart = domSource.indexOf('export const DATA_ATTRS = {');
  const attrEnd = domSource.indexOf('} as const;', attrStart);
  if (attrStart < 0 || attrEnd < 0) push({ from: domKey, message: 'cannot locate DATA_ATTRS block' });
  else for (const m of domSource.slice(attrStart, attrEnd).matchAll(/'(data-[a-z0-9-]+)'/g)) attrs.add(m[1]);
  for (const m of domSource.matchAll(/export const TABLE_[A-Z_]+ = '(data-[a-z0-9-]+)'/g)) attrs.add(m[1]);
  if (selectors.size === 0) push({ from: domKey, message: 'DOM_SELECTORS is empty' });
  if (attrs.size === 0) push({ from: domKey, message: 'DATA_ATTRS is empty' });
  const queryNames = new Set(['querySelector', 'querySelectorAll', 'closest', 'matches']);
  for (const [rel, sf] of tsGraph.sourceFiles) {
    if (rel === domRel) continue;
    const from = 'web/src/' + rel;
    const visit = (node) => {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && /^data-[a-z0-9-]+$/.test(node.text)) {
        if (!attrs.has(node.text)) push({ from, line, raw: node.text, message: 'unregistered data-* attribute "' + node.text + '": add it to DATA_ATTRS in web/src/contracts/dom.ts' });
      }
      if (ts.isPropertyAccessExpression(node) && node.name.text === 'dataset') {
        push({ from, line, raw: node.getText(sf).replace(/\s+/g, ' ').slice(0, 80), message: 'direct dataset access: use DATA_ATTRS with getAttribute/setAttribute/removeAttribute' });
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && queryNames.has(node.expression.name.text) && node.arguments.length >= 1) {
        const arg = node.arguments[0];
        if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
          const selector = arg.text;
          if (/[.#]|\[data-/.test(selector) && !selectors.has(selector)) {
            push({ from, line, raw: selector, message: 'unregistered selector "' + selector + '": add it to DOM_SELECTORS in web/src/contracts/dom.ts or compose it from registry constants' });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return violations;
}