// Static dataset-key extraction and constant resolution for R-VOCAB-01.
//
// Recognizes legacy property access (el.dataset.exportMaxBytes), literal/template
// indexing (el.dataset['exportMaxBytes'], el.dataset[\`exportMaxPages\`]) and keys
// derived from static constants (local or imported from web/src/contracts,
// including the JSON manifest). Unresolvable keys are reported only in export
// dataset context so generic DOMStringMap helpers stay untouched.

import { resolveTsSpec } from './architecture-ts.mjs';

const UNKNOWN = Symbol('unknown');
const NS = Symbol('namespace');
const MAX_DEPTH = 300;
const EXPORT_MAX_STRING = /^exportMax[A-Z][A-Za-z0-9]*$/;
const EXPORT_CONTEXT = /exportMax|EXPORT_MAX|export[-_]max|EXPORT_DEFAULTS|EXPORT_RULES|export-rules/;

function hasOwn(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }
function isNamespace(v) { return typeof v === 'object' && v !== null && hasOwn(v, NS); }
function isObject(v) { return typeof v === 'object' && v !== null && !Array.isArray(v) && !isNamespace(v); }
function namespaceOf(rel) { return { [NS]: rel }; }
function isStringNode(node, ts) { return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node); }
function propertyNameText(name, ts) {
  if (!name) return null;
  if (ts.isIdentifier(name)) return name.text;
  if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return null;
}
function hasModifier(node, kind, ts) { return Array.isArray(node.modifiers) && node.modifiers.some((m) => m.kind === kind); }
function declarationKind(list, ts) {
  if (list.flags & ts.NodeFlags.Const) return 'const';
  if (list.flags & ts.NodeFlags.Let) return 'let';
  return 'var';
}
function collectBindingNames(pattern, ts, out = []) {
  if (!pattern) return out;
  if (ts.isIdentifier(pattern)) { out.push(pattern.text); return out; }
  if (ts.isObjectBindingPattern(pattern) || ts.isArrayBindingPattern(pattern)) {
    for (const el of pattern.elements) {
      if (ts.isOmittedExpression(el) || !el.name) continue;
      collectBindingNames(el.name, ts, out);
    }
  }
  return out;
}
function unwrapExpression(node, ts) {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node))) node = node.expression;
  return node;
}

class DatasetKeyResolver {
  constructor(files, graph, ts) {
    this.files = files;
    this.graph = graph;
    this.ts = ts;
    this.modules = new Map();
    this.cache = new Map();
    this.resolving = new Set();
    this.depth = 0;
  }

  cached(key, fn) {
    if (this.cache.has(key)) return this.cache.get(key);
    if (this.resolving.has(key) || this.depth >= MAX_DEPTH) return UNKNOWN;
    this.resolving.add(key);
    this.depth += 1;
    let value = UNKNOWN;
    try { value = fn(); } finally { this.depth -= 1; this.resolving.delete(key); }
    this.cache.set(key, value);
    return value;
  }

  resolveSpec(fromRel, spec) {
    if (typeof spec !== 'string' || !spec.startsWith('.')) return null;
    const res = resolveTsSpec(fromRel, spec, this.files);
    if (res.kind === 'ts' || res.kind === 'contract-json') return res.target;
    if (res.kind === 'asset' && /\.json$/i.test(res.target)) return res.target.replace(/^web\/src\//, '');
    return null;
  }

  buildModule(rel) {
    if (this.modules.has(rel)) return this.modules.get(rel);
    const ts = this.ts;
    let info;
    if (rel.endsWith('.json')) {
      let value = UNKNOWN;
      try { value = JSON.parse(this.files.get('web/src/' + rel) || ''); } catch { value = UNKNOWN; }
      info = { kind: 'json', rel, value };
    } else {
      const sf = this.graph.sourceFiles.get(rel);
      if (!sf) {
        info = { kind: 'missing', rel };
        this.modules.set(rel, info);
        return info;
      }
      info = { kind: 'ts', rel, sf, locals: new Map(), imports: new Map(), exports: new Map(), defaultExport: null, stars: [] };
      this.indexModule(rel, sf, info);
    }
    this.modules.set(rel, info);
    return info;
  }

  indexModule(rel, sf, info) {
    const ts = this.ts;
    const addLocal = (name, decl) => {
      if (!name) return;
      if (info.locals.has(name)) info.locals.set(name, { kind: 'unknown' });
      else info.locals.set(name, decl);
    };
    const addExport = (name, desc) => {
      if (info.exports.has(name)) info.exports.set(name, { kind: 'unknown' });
      else info.exports.set(name, desc);
    };
    for (const stmt of sf.statements) {
      if (ts.isImportDeclaration(stmt)) {
        this.indexImport(rel, stmt, info);
      } else if (ts.isVariableStatement(stmt)) {
        const exported = hasModifier(stmt, ts.SyntaxKind.ExportKeyword, ts);
        const declKind = declarationKind(stmt.declarationList, ts);
        for (const decl of stmt.declarationList.declarations) {
          for (const name of collectBindingNames(decl.name, ts)) {
            const desc = { kind: 'binding', pattern: decl.name, initializer: decl.initializer || null, declKind, name };
            addLocal(name, desc);
            if (exported) addExport(name, desc);
          }
        }
      } else if (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt) || ts.isModuleDeclaration(stmt)) {
        const name = stmt.name && ts.isIdentifier(stmt.name) ? stmt.name.text : null;
        const exported = hasModifier(stmt, ts.SyntaxKind.ExportKeyword, ts);
        const isDefault = hasModifier(stmt, ts.SyntaxKind.DefaultKeyword, ts);
        if (name) { addLocal(name, { kind: 'unknown' }); if (exported) addExport(name, { kind: 'unknown' }); }
        if (isDefault) info.defaultExport = { kind: 'unknown' };
      } else if (ts.isExportDeclaration(stmt)) {
        this.indexExportDeclaration(rel, stmt, info, addExport);
      } else if (ts.isExportAssignment(stmt)) {
        if (!stmt.isExportEquals) info.defaultExport = { kind: 'expr', node: stmt.expression };
      }
    }
  }

  indexImport(rel, stmt, info) {
    const ts = this.ts;
    const clause = stmt.importClause;
    if (!clause) return;
    const spec = stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier) ? stmt.moduleSpecifier.text : null;
    const target = spec ? this.resolveSpec(rel, spec) : null;
    const nb = clause.namedBindings;
    if (clause.isTypeOnly) {
      const names = [];
      if (clause.name) names.push(clause.name.text);
      if (nb && ts.isNamespaceImport(nb)) names.push(nb.name.text);
      else if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) names.push(el.name.text);
      for (const n of names) info.imports.set(n, { kind: 'unknown' });
      return;
    }
    if (clause.name) info.imports.set(clause.name.text, target ? { kind: 'default', targetRel: target } : { kind: 'unknown' });
    if (nb && ts.isNamespaceImport(nb)) {
      info.imports.set(nb.name.text, target ? { kind: 'namespace', targetRel: target } : { kind: 'unknown' });
    } else if (nb && ts.isNamedImports(nb)) {
      for (const el of nb.elements) {
        const local = el.name.text;
        if (el.isTypeOnly || !target) { info.imports.set(local, { kind: 'unknown' }); continue; }
        const imported = el.propertyName ? el.propertyName.text : el.name.text;
        info.imports.set(local, { kind: 'named', targetRel: target, importedName: imported });
      }
    }
  }

  indexExportDeclaration(rel, stmt, info, addExport) {
    const ts = this.ts;
    const spec = stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier) ? stmt.moduleSpecifier.text : null;
    const target = spec ? this.resolveSpec(rel, spec) : null;
    const clause = stmt.exportClause;
    if (spec) {
      if (!target) return;
      if (clause && ts.isNamedExports(clause)) {
        for (const el of clause.elements) {
          if (stmt.isTypeOnly || el.isTypeOnly) continue;
          const exported = el.name.text;
          const imported = el.propertyName ? el.propertyName.text : el.name.text;
          addExport(exported, { kind: 'reexport', targetRel: target, importedName: imported });
        }
      } else if (clause && ts.isNamespaceExport(clause)) {
        if (!stmt.isTypeOnly) addExport(clause.name.text, { kind: 'namespace', targetRel: target });
      } else if (!clause && !stmt.isTypeOnly) {
        info.stars.push(target);
      }
      return;
    }
    if (clause && ts.isNamedExports(clause)) {
      for (const el of clause.elements) {
        if (stmt.isTypeOnly || el.isTypeOnly) continue;
        const exported = el.name.text;
        const local = el.propertyName ? el.propertyName.text : el.name.text;
        addExport(exported, { kind: 'local', localName: local });
      }
    }
  }

  resolveExpr(rel, node) {
    if (!node) return UNKNOWN;
    const key = 'expr|' + rel + '|' + node.pos + '|' + node.end + '|' + node.kind;
    return this.cached(key, () => this.evalExpr(rel, node));
  }

  evalExpr(rel, node) {
    const ts = this.ts;
    const inner = unwrapExpression(node, ts);
    if (inner !== node) return this.resolveExpr(rel, inner);
    if (isStringNode(node, ts)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text.replace(/_/g, ''));
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (node.kind === ts.SyntaxKind.NullKeyword) return null;
    if (ts.isTemplateExpression(node)) return this.evalTemplate(rel, node);
    if (ts.isIdentifier(node)) return this.resolveIdentifier(rel, node);
    if (ts.isPropertyAccessExpression(node)) return this.lookupProperty(this.resolveExpr(rel, node.expression), node.name.text);
    if (ts.isElementAccessExpression(node)) {
      const obj = this.resolveExpr(rel, node.expression);
      const key = this.resolveExpr(rel, node.argumentExpression);
      if (key === UNKNOWN || (typeof key !== 'string' && typeof key !== 'number')) return UNKNOWN;
      return this.lookupProperty(obj, String(key));
    }
    if (ts.isObjectLiteralExpression(node)) return this.evalObjectLiteral(rel, node);
    if (ts.isArrayLiteralExpression(node)) return this.evalArrayLiteral(rel, node);
    if (ts.isCallExpression(node)) return this.evalCall(rel, node);
    if (ts.isBinaryExpression(node)) return this.evalBinary(rel, node);
    if (ts.isPrefixUnaryExpression(node)) return this.evalPrefix(rel, node);
    if (ts.isConditionalExpression(node)) {
      const c = this.resolveExpr(rel, node.condition);
      if (c !== UNKNOWN) return this.resolveExpr(rel, c ? node.whenTrue : node.whenFalse);
      const a = this.resolveExpr(rel, node.whenTrue);
      const b = this.resolveExpr(rel, node.whenFalse);
      return a !== UNKNOWN && a === b ? a : UNKNOWN;
    }
    return UNKNOWN;
  }

  evalTemplate(rel, node) {
    let out = node.head.text;
    for (const span of node.templateSpans) {
      const v = this.resolveExpr(rel, span.expression);
      if (v === UNKNOWN || (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean')) return UNKNOWN;
      out += String(v) + span.literal.text;
    }
    return out;
  }

  evalObjectLiteral(rel, node) {
    const ts = this.ts;
    const obj = {};
    for (const prop of node.properties) {
      if (ts.isPropertyAssignment(prop)) {
        const key = this.staticPropertyName(rel, prop.name);
        if (key === null) continue;
        obj[key] = this.resolveExpr(rel, prop.initializer);
      } else if (ts.isShorthandPropertyAssignment(prop)) {
        obj[prop.name.text] = this.resolveIdentifier(rel, prop.name);
      } else if (ts.isSpreadAssignment(prop)) {
        const spread = this.resolveExpr(rel, prop.expression);
        if (spread === UNKNOWN) continue;
        if (isNamespace(spread)) {
          for (const name of this.exportNames(spread[NS])) obj[name] = this.resolveExport(spread[NS], name);
        } else if (isObject(spread)) {
          for (const k of Object.keys(spread)) obj[k] = spread[k];
        }
      } else if (ts.isMethodDeclaration(prop) || ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) {
        const key = this.staticPropertyName(rel, prop.name);
        if (key !== null) obj[key] = UNKNOWN;
      }
    }
    return obj;
  }

  evalArrayLiteral(rel, node) {
    const ts = this.ts;
    const arr = [];
    for (const el of node.elements) {
      if (ts.isOmittedExpression(el)) { arr.push(undefined); continue; }
      if (ts.isSpreadElement(el)) {
        const spread = this.resolveExpr(rel, el.expression);
        if (!Array.isArray(spread)) return UNKNOWN;
        arr.push(...spread);
      } else {
        arr.push(this.resolveExpr(rel, el));
      }
    }
    return arr;
  }

  evalCall(rel, node) {
    const ts = this.ts;
    const callee = node.expression;
    const args = node.arguments;
    if (callee.kind === ts.SyntaxKind.ImportKeyword) return UNKNOWN;
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Object') {
      const method = callee.name.text;
      if ((method === 'freeze' || method === 'seal') && args.length >= 1) return this.resolveExpr(rel, args[0]);
      if (method === 'assign') {
        const out = {};
        for (const arg of args) {
          const v = this.resolveExpr(rel, arg);
          if (isNamespace(v)) { for (const n of this.exportNames(v[NS])) out[n] = this.resolveExport(v[NS], n); }
          else if (isObject(v)) { for (const k of Object.keys(v)) out[k] = v[k]; }
        }
        return out;
      }
      if (method === 'entries' && args.length === 1) {
        const v = this.resolveExpr(rel, args[0]);
        if (isNamespace(v)) return this.exportNames(v[NS]).map((n) => [n, this.resolveExport(v[NS], n)]);
        if (isObject(v)) return Object.keys(v).map((k) => [k, v[k]]);
        return UNKNOWN;
      }
      if (method === 'fromEntries' && args.length === 1) {
        const v = this.resolveExpr(rel, args[0]);
        if (!Array.isArray(v)) return UNKNOWN;
        const out = {};
        for (const pair of v) {
          if (!Array.isArray(pair) || pair.length < 2) return UNKNOWN;
          if (typeof pair[0] !== 'string' && typeof pair[0] !== 'number') return UNKNOWN;
          out[String(pair[0])] = pair[1];
        }
        return out;
      }
      if ((method === 'keys' || method === 'values') && args.length === 1) {
        const v = this.resolveExpr(rel, args[0]);
        if (isNamespace(v)) {
          const entries = this.exportNames(v[NS]).map((n) => [n, this.resolveExport(v[NS], n)]);
          return method === 'keys' ? entries.map((e) => e[0]) : entries.map((e) => e[1]);
        }
        if (isObject(v)) return method === 'keys' ? Object.keys(v) : Object.values(v);
        return UNKNOWN;
      }
      return UNKNOWN;
    }
    if (ts.isIdentifier(callee) && args.length === 1 && (callee.text === 'String' || callee.text === 'Number' || callee.text === 'Boolean')) {
      const v = this.resolveExpr(rel, args[0]);
      if (v === UNKNOWN) return UNKNOWN;
      if (callee.text === 'String') return String(v);
      if (callee.text === 'Number') { const n = Number(v); return Number.isNaN(n) ? UNKNOWN : n; }
      return Boolean(v);
    }
    return UNKNOWN;
  }

  evalBinary(rel, node) {
    const ts = this.ts;
    const op = node.operatorToken.kind;
    if (op === ts.SyntaxKind.CommaToken) return this.resolveExpr(rel, node.right);
    const left = this.resolveExpr(rel, node.left);
    const right = this.resolveExpr(rel, node.right);
    if (op === ts.SyntaxKind.PlusToken) {
      if (left === UNKNOWN || right === UNKNOWN) return UNKNOWN;
      const isPrim = (v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
      if (typeof left === 'string' || typeof right === 'string') return isPrim(left) && isPrim(right) ? String(left) + String(right) : UNKNOWN;
      if (typeof left === 'number' && typeof right === 'number') return left + right;
      return UNKNOWN;
    }
    if (op === ts.SyntaxKind.QuestionQuestionToken) return left === UNKNOWN ? UNKNOWN : left === null || left === undefined ? right : left;
    if (op === ts.SyntaxKind.BarBarToken) return left === UNKNOWN ? UNKNOWN : left ? left : right;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return left === UNKNOWN ? UNKNOWN : left ? right : left;
    if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) {
      if (left === UNKNOWN || right === UNKNOWN) return UNKNOWN;
      const eq = left === right;
      return op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken ? eq : !eq;
    }
    return UNKNOWN;
  }

  evalPrefix(rel, node) {
    const ts = this.ts;
    const v = this.resolveExpr(rel, node.operand);
    if (v === UNKNOWN) return UNKNOWN;
    if (node.operator === ts.SyntaxKind.ExclamationToken) return !v;
    if (node.operator === ts.SyntaxKind.MinusToken) return typeof v === 'number' ? -v : UNKNOWN;
    if (node.operator === ts.SyntaxKind.PlusToken) return typeof v === 'number' ? +v : typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : UNKNOWN;
    return UNKNOWN;
  }

  staticPropertyName(rel, name) {
    const ts = this.ts;
    if (!name) return null;
    const simple = propertyNameText(name, ts);
    if (simple !== null) return simple;
    if (ts.isComputedPropertyName(name)) {
      const v = this.resolveExpr(rel, name.expression);
      if (typeof v === 'string' || typeof v === 'number') return String(v);
    }
    return null;
  }

  lookupProperty(container, name) {
    if (container === UNKNOWN || container === null || container === undefined) return UNKNOWN;
    if (isNamespace(container)) return this.resolveExport(container[NS], String(name));
    if (typeof container === 'string' || Array.isArray(container)) {
      if (name === 'length') return container.length;
      if (/^(?:0|[1-9][0-9]*)$/.test(String(name))) return container[Number(name)];
      return UNKNOWN;
    }
    if (isObject(container)) return hasOwn(container, String(name)) ? container[String(name)] : UNKNOWN;
    return UNKNOWN;
  }

  destructureProperty(container, name) {
    if (container === UNKNOWN || container === null || container === undefined) return UNKNOWN;
    if (isNamespace(container)) return this.resolveExport(container[NS], String(name));
    if (typeof container === 'string' || Array.isArray(container)) {
      if (/^(?:0|[1-9][0-9]*)$/.test(String(name))) return container[Number(name)];
      return UNKNOWN;
    }
    if (isObject(container)) return hasOwn(container, String(name)) ? container[String(name)] : undefined;
    return UNKNOWN;
  }

  resolveIdentifier(rel, idNode) {
    const name = idNode.text;
    const key = 'id|' + rel + '|' + name + '|' + idNode.pos + '|' + idNode.end;
    return this.cached(key, () => {
      let scope = idNode.parent;
      while (scope) {
        const desc = this.lookupBindingInScope(rel, scope, name);
        if (desc) return this.resolveDescriptor(rel, desc);
        scope = scope.parent;
      }
      if (name === 'undefined') return undefined;
      if (name === 'NaN') return NaN;
      if (name === 'Infinity') return Infinity;
      return UNKNOWN;
    });
  }

  lookupBindingInScope(rel, scope, name) {
    const ts = this.ts;
    if (ts.isSourceFile(scope)) {
      const info = this.buildModule(rel);
      if (info.kind !== 'ts') return { kind: 'unknown' };
      const imp = info.imports.get(name);
      const local = info.locals.get(name);
      if (imp && local) return { kind: 'unknown' };
      if (imp) return { kind: 'import', binding: imp };
      if (local) return local;
      return null;
    }
    if (ts.isFunctionLike(scope)) {
      if ((ts.isFunctionDeclaration(scope) || ts.isFunctionExpression(scope)) && scope.name && ts.isIdentifier(scope.name) && scope.name.text === name) return { kind: 'unknown' };
      if (scope.parameters) for (const p of scope.parameters) if (collectBindingNames(p.name, ts).includes(name)) return { kind: 'unknown' };
      return null;
    }
    if (ts.isCatchClause(scope)) {
      if (scope.variableDeclaration && collectBindingNames(scope.variableDeclaration.name, ts).includes(name)) return { kind: 'unknown' };
      return null;
    }
    if (ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope)) {
      const init = scope.initializer;
      if (init && ts.isVariableDeclarationList(init)) for (const d of init.declarations) if (collectBindingNames(d.name, ts).includes(name)) return { kind: 'unknown' };
      return null;
    }
    if (ts.isBlock(scope) || ts.isModuleBlock(scope) || ts.isCaseClause(scope) || ts.isDefaultClause(scope)) {
      return this.lookupInStatements(rel, scope.statements, name);
    }
    return null;
  }

  lookupInStatements(rel, statements, name) {
    const ts = this.ts;
    const found = [];
    for (const stmt of statements) {
      if (ts.isVariableStatement(stmt)) {
        const declKind = declarationKind(stmt.declarationList, ts);
        for (const decl of stmt.declarationList.declarations) {
          if (!collectBindingNames(decl.name, ts).includes(name)) continue;
          if (declKind !== 'const' || !decl.initializer) found.push({ kind: 'unknown' });
          else found.push({ kind: 'binding', pattern: decl.name, initializer: decl.initializer, declKind, name });
        }
      } else if (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt) || ts.isModuleDeclaration(stmt)) {
        const n = stmt.name && ts.isIdentifier(stmt.name) ? stmt.name.text : null;
        if (n === name) found.push({ kind: 'unknown' });
      }
    }
    if (found.length === 0) return null;
    return found.length === 1 ? found[0] : { kind: 'unknown' };
  }

  resolveDescriptor(rel, desc) {
    switch (desc.kind) {
      case 'expr': return this.resolveExpr(rel, desc.node);
      case 'binding': return this.resolveBindingValue(rel, desc);
      case 'local': return this.resolveModuleLocal(rel, desc.localName);
      case 'reexport': return this.resolveExport(desc.targetRel, desc.importedName);
      case 'namespace': return namespaceOf(desc.targetRel);
      case 'import': return this.resolveImportBinding(desc.binding);
      default: return UNKNOWN;
    }
  }

  resolveImportBinding(b) {
    if (!b || b.kind === 'unknown') return UNKNOWN;
    if (b.kind === 'namespace') return namespaceOf(b.targetRel);
    if (b.kind === 'default') return this.resolveExport(b.targetRel, 'default');
    if (b.kind === 'named') return this.resolveExport(b.targetRel, b.importedName);
    return UNKNOWN;
  }

  resolveBindingValue(rel, decl) {
    if (decl.declKind !== 'const' || !decl.initializer) return UNKNOWN;
    const value = this.resolveExpr(rel, decl.initializer);
    if (value === UNKNOWN) return UNKNOWN;
    const ts = this.ts;
    if (ts.isIdentifier(decl.pattern)) return decl.pattern.text === decl.name ? value : UNKNOWN;
    return this.patternValue(rel, decl.pattern, decl.name, value);
  }

  patternValue(rel, pattern, targetName, value) {
    const ts = this.ts;
    if (ts.isIdentifier(pattern)) return pattern.text === targetName ? value : UNKNOWN;
    if (ts.isObjectBindingPattern(pattern)) {
      for (const el of pattern.elements) {
        if (!collectBindingNames(el.name, ts).includes(targetName)) continue;
        let key = null;
        if (el.propertyName) {
          if (ts.isComputedPropertyName(el.propertyName)) {
            const kv = this.resolveExpr(rel, el.propertyName.expression);
            if (typeof kv === 'string' || typeof kv === 'number') key = String(kv);
          } else {
            key = propertyNameText(el.propertyName, ts);
          }
        } else if (ts.isIdentifier(el.name)) {
          key = el.name.text;
        }
        if (key === null) return UNKNOWN;
        let prop = this.destructureProperty(value, key);
        if (prop === UNKNOWN) return UNKNOWN;
        if (prop === undefined && el.initializer) prop = this.resolveExpr(rel, el.initializer);
        if (ts.isIdentifier(el.name)) return prop;
        if (prop === UNKNOWN) return UNKNOWN;
        return this.patternValue(rel, el.name, targetName, prop);
      }
      return UNKNOWN;
    }
    if (ts.isArrayBindingPattern(pattern)) {
      let index = 0;
      for (const el of pattern.elements) {
        if (ts.isOmittedExpression(el)) { index += 1; continue; }
        if (collectBindingNames(el.name, ts).includes(targetName)) {
          if (!Array.isArray(value)) return UNKNOWN;
          let item;
          if (el.dotDotDotToken) item = value.slice(index);
          else {
            item = index < value.length ? value[index] : undefined;
            if (item === undefined && el.initializer) item = this.resolveExpr(rel, el.initializer);
          }
          if (ts.isIdentifier(el.name)) return item;
          if (item === UNKNOWN) return UNKNOWN;
          return this.patternValue(rel, el.name, targetName, item);
        }
        if (el.dotDotDotToken) break;
        index += 1;
      }
      return UNKNOWN;
    }
    return UNKNOWN;
  }

  resolveModuleLocal(rel, name) {
    return this.cached('local|' + rel + '|' + name, () => {
      const info = this.buildModule(rel);
      if (info.kind !== 'ts') return UNKNOWN;
      const imp = info.imports.get(name);
      const local = info.locals.get(name);
      if (imp && local) return UNKNOWN;
      if (imp) return this.resolveImportBinding(imp);
      if (local) return this.resolveDescriptor(rel, local);
      return UNKNOWN;
    });
  }

  resolveExport(rel, name) {
    return this.cached('export|' + rel + '|' + name, () => {
      const info = this.buildModule(rel);
      if (info.kind === 'json') {
        if (name === 'default') return info.value === UNKNOWN ? UNKNOWN : info.value;
        if (isObject(info.value) && hasOwn(info.value, name)) return info.value[name];
        if (Array.isArray(info.value) && /^\d+$/.test(name)) return info.value[Number(name)];
        return UNKNOWN;
      }
      if (info.kind !== 'ts') return UNKNOWN;
      if (info.exports.has(name)) return this.resolveDescriptor(rel, info.exports.get(name));
      if (name === 'default' && info.defaultExport) return this.resolveDescriptor(rel, info.defaultExport);
      if (name !== 'default') {
        const targets = info.stars.filter((t) => this.hasExport(t, name));
        if (targets.length === 1) return this.resolveExport(targets[0], name);
        if (targets.length > 1) {
          const vals = targets.map((t) => this.resolveExport(t, name));
          return vals.every((v) => v !== UNKNOWN && v === vals[0]) ? vals[0] : UNKNOWN;
        }
      }
      return UNKNOWN;
    });
  }

  hasExport(rel, name, seen = new Set()) {
    const key = rel + '|' + name;
    if (seen.has(key)) return false;
    seen.add(key);
    const info = this.buildModule(rel);
    if (info.kind === 'json') return name === 'default' || (isObject(info.value) && hasOwn(info.value, name));
    if (info.kind !== 'ts') return false;
    if (info.exports.has(name)) return true;
    if (name === 'default' && info.defaultExport) return true;
    if (name !== 'default') for (const t of info.stars) if (this.hasExport(t, name, seen)) return true;
    return false;
  }

  exportNames(rel, seen = new Set()) {
    if (seen.has(rel)) return [];
    seen.add(rel);
    const info = this.buildModule(rel);
    if (info.kind === 'json') return isObject(info.value) ? Object.keys(info.value) : [];
    if (info.kind !== 'ts') return [];
    const names = new Set(info.exports.keys());
    if (info.defaultExport) names.add('default');
    for (const star of info.stars) for (const n of this.exportNames(star, seen)) if (n !== 'default') names.add(n);
    return [...names];
  }
}

function isDatasetExpression(node, ts) {
  if (!node) return false;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) return isDatasetExpression(node.expression, ts);
  if (ts.isIdentifier(node)) return node.text === 'dataset';
  if (ts.isPropertyAccessExpression(node)) return node.name.text === 'dataset';
  if (ts.isElementAccessExpression(node)) {
    const arg = node.argumentExpression;
    return isStringNode(arg, ts) && arg.text === 'dataset';
  }
  return false;
}

function isExportContextFile(rel, text) {
  return rel.startsWith('islands/export/') || EXPORT_CONTEXT.test(text);
}

function lineOf(sf, node, ts) {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function handleKeyExpression(resolver, rel, sf, keyNode, usageNode, exportContext, ts, tokens, unresolved) {
  const keyText = keyNode.getText(sf).replace(/\s+/g, ' ').trim();
  const value = resolver.resolveExpr(rel, keyNode);
  if (typeof value === 'string') {
    if (value.startsWith('exportMax')) tokens.add(value);
    return;
  }
  if (value !== UNKNOWN) return;
  if (!exportContext && !/exportMax|EXPORT_MAX|export[-_]max/i.test(keyText)) return;
  unresolved.push({
    from: 'web/src/' + rel,
    line: lineOf(sf, usageNode, ts),
    raw: keyText.slice(0, 160),
    usage: usageNode.getText(sf).replace(/\s+/g, ' ').trim().slice(0, 160),
  });
}

export function collectTsDatasetUsage(files, tsGraph, ts) {
  const resolver = new DatasetKeyResolver(files, tsGraph, ts);
  const tokens = new Set();
  const unresolved = [];
  for (const [rel, sf] of tsGraph.sourceFiles) {
    const text = tsGraph.texts.get(rel) || '';
    const exportContext = isExportContextFile(rel, text);
    const visit = (node) => {
      if (isStringNode(node, ts) && EXPORT_MAX_STRING.test(node.text)) tokens.add(node.text);
      if (ts.isPropertyAccessExpression(node)) {
        const name = node.name.text;
        if (name.startsWith('exportMax') && isDatasetExpression(node.expression, ts)) tokens.add(name);
      }
      if (ts.isElementAccessExpression(node) && isDatasetExpression(node.expression, ts)) {
        handleKeyExpression(resolver, rel, sf, node.argumentExpression, node, exportContext, ts, tokens, unresolved);
      }
      if (ts.isVariableDeclaration(node) && node.initializer && ts.isObjectBindingPattern(node.name) && isDatasetExpression(node.initializer, ts)) {
        for (const el of node.name.elements) {
          if (el.dotDotDotToken) continue;
          if (el.propertyName) {
            if (ts.isComputedPropertyName(el.propertyName)) handleKeyExpression(resolver, rel, sf, el.propertyName.expression, el, exportContext, ts, tokens, unresolved);
            else {
              const n = propertyNameText(el.propertyName, ts);
              if (n && n.startsWith('exportMax')) tokens.add(n);
            }
          } else if (ts.isIdentifier(el.name) && el.name.text.startsWith('exportMax')) {
            tokens.add(el.name.text);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { tokens, unresolved };
}

// Reads the exported EXPORT_MAX_DATASET_KEYS constant from
// web/src/contracts/export-rules.ts so R-VOCAB-01 can verify parity with the
// contract JSON derived names. Returns { present: false } when the export does
// not exist, or { present: true, resolved: false } when it cannot be evaluated.
export function readDatasetKeyConstant(files, tsGraph, ts, exportName = 'EXPORT_MAX_DATASET_KEYS') {
  const resolver = new DatasetKeyResolver(files, tsGraph, ts);
  const rel = 'contracts/export-rules.ts';
  if (!resolver.hasExport(rel, exportName)) return { present: false };
  const value = resolver.resolveExport(rel, exportName);
  if (Array.isArray(value)) {
    const values = [];
    for (const item of value) {
      if (typeof item !== 'string') return { present: true, resolved: false };
      values.push(item);
    }
    return { present: true, resolved: true, values };
  }
  if (!isObject(value)) return { present: true, resolved: false };
  const values = [];
  for (const k of Object.keys(value)) {
    if (typeof value[k] !== 'string') return { present: true, resolved: false, key: k };
    values.push(value[k]);
  }
  return { present: true, resolved: true, values };
}
