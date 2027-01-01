// Deterministic Rust module-tree / dependency rules for tests/check-architecture.mjs.
// Pure text analysis: no git, network, or writes.

// ---------------------------------------------------------------------------
// Rust source scanning / module graph
// ---------------------------------------------------------------------------
export function stripRust(src, keepStrings) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') { out += ' '; i += 1; }
      continue;
    }
    if (c === '/' && d === '*') {
      let depth = 1;
      out += '  ';
      i += 2;
      while (i < n && depth > 0) {
        if (src[i] === '/' && src[i + 1] === '*') { depth += 1; out += '  '; i += 2; continue; }
        if (src[i] === '*' && src[i + 1] === '/') { depth -= 1; out += '  '; i += 2; continue; }
        out += src[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      continue;
    }
    const prevIdent = i > 0 && /[A-Za-z0-9_]/.test(src[i - 1]);
    if ((c === 'r' || (c === 'b' && d === 'r')) && !prevIdent) {
      const start = i;
      let j = i + (c === 'b' ? 2 : 1);
      let hashes = 0;
      while (src[j] === '#') { hashes += 1; j += 1; }
      if (src[j] === '"') {
        const end = '"' + '#'.repeat(hashes);
        if (keepStrings) out += src.slice(start, j + 1);
        else out += ' '.repeat(j + 1 - start);
        i = j + 1;
        while (i < n) {
          if (src.startsWith(end, i)) {
            if (keepStrings) out += end;
            else out += ' '.repeat(end.length);
            i += end.length;
            break;
          }
          const ch = src[i];
          if (keepStrings) out += ch;
          else out += ch === '\n' ? '\n' : ' ';
          i += 1;
        }
        continue;
      }
    }
    if (c === 'b' && d === '"' && !prevIdent) {
      if (keepStrings) out += 'b"';
      else out += '  ';
      i += 2;
      while (i < n) {
        if (src[i] === '\\') {
          if (keepStrings) out += src.slice(i, i + 2);
          else out += '  ';
          i += 2;
          continue;
        }
        if (src[i] === '"') {
          out += keepStrings ? '"' : ' ';
          i += 1;
          break;
        }
        out += keepStrings ? src[i] : (src[i] === '\n' ? '\n' : ' ');
        i += 1;
      }
      continue;
    }
    if (c === 'b' && d === "'" && !prevIdent) {
      let j = i + 2;
      if (src[j] === '\\') j += 1;
      j += 1;
      const end = Math.min(j + 1, n);
      out += keepStrings ? src.slice(i, end) : ' '.repeat(end - i);
      i = end;
      continue;
    }
    if (c === '"') {
      out += keepStrings ? '"' : ' ';
      i += 1;
      while (i < n) {
        if (src[i] === '\\') {
          if (keepStrings) out += src.slice(i, i + 2);
          else out += '  ';
          i += 2;
          continue;
        }
        if (src[i] === '"') {
          out += keepStrings ? '"' : ' ';
          i += 1;
          break;
        }
        out += keepStrings ? src[i] : (src[i] === '\n' ? '\n' : ' ');
        i += 1;
      }
      continue;
    }
    if (c === "'") {
      if (src[i + 1] === '\\') {
        let j = i + 2;
        while (j < n && src[j] !== "'" && src[j] !== '\n') j += 1;
        if (j < n && src[j] === "'") {
          const end = j + 1;
          out += keepStrings ? src.slice(i, end) : ' '.repeat(end - i);
          i = end;
          continue;
        }
      }
      if (src[i + 2] === "'" && src[i + 1] !== '\n') {
        out += keepStrings ? src.slice(i, i + 3) : '   ';
        i += 3;
        continue;
      }
      out += c;
      i += 1;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}
export function maskCfgTest(code) {
  const out = code.split('');
  const re = /#\s*\[\s*cfg\s*\(\s*test\s*\)\s*\]/g;
  let m;
  while ((m = re.exec(code))) {
    if (out[m.index] === ' ') continue;
    let j = m.index + m[0].length;
    while (j < code.length && /\s/.test(code[j])) j += 1;
    while (code.startsWith('#[', j)) {
      const close = code.indexOf(']', j);
      if (close < 0) break;
      j = close + 1;
      while (j < code.length && /\s/.test(code[j])) j += 1;
    }
    let k = j;
    while (k < code.length && code[k] !== '{' && code[k] !== ';') k += 1;
    if (k >= code.length) continue;
    let end = k;
    if (code[k] === '{') {
      let depth = 0;
      for (let x = k; x < code.length; x += 1) {
        if (code[x] === '{') depth += 1;
        else if (code[x] === '}') {
          depth -= 1;
          if (depth === 0) { end = x; break; }
        }
      }
    }
    for (let x = m.index; x <= end; x += 1) if (out[x] !== '\n') out[x] = ' ';
    re.lastIndex = end + 1;
  }
  return out.join('');
}
export function lineAt(text, idx) {
  let n = 1;
  for (let i = 0; i < idx && i < text.length; i += 1) if (text[i] === '\n') n += 1;
  return n;
}
function splitUseTop(text) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}
function expandUseTree(tree) {
  const out = [];
  for (const raw of splitUseTop(tree.trim())) {
    let part = raw.trim();
    if (!part) continue;
    const brace = part.indexOf('{');
    if (brace !== -1) {
      const close = part.lastIndexOf('}');
      const head = part.slice(0, brace).replace(/:+$/, '').trim();
      for (const sub of expandUseTree(part.slice(brace + 1, close))) {
        out.push({ ...sub, parts: head ? [...head.split('::').filter(Boolean), ...sub.parts] : sub.parts });
      }
    } else {
      let isSelf = false;
      let alias;
      const asMatch = /^(.*?)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$/.exec(part);
      if (asMatch) { part = asMatch[1].trim(); alias = asMatch[2]; }
      if (part === 'self') { isSelf = true; part = ''; }
      const parts = part.split('::').map((s) => s.trim()).filter(Boolean);
      if (parts.includes('*')) out.push({ parts: parts.filter((p) => p !== '*'), glob: true, alias, isSelf });
      else out.push({ parts, alias, isSelf });
    }
  }
  return out;
}
export const RUST_LAYERS = ['core', 'domain', 'runtime', 'http', 'composition', 'test_support', 'root'];
export const RUST_LAYER_ALLOWED = {
  core: ['core'],
  domain: ['core', 'domain'],
  runtime: ['core', 'domain', 'runtime'],
  http: ['core', 'domain', 'runtime', 'http'],
  composition: ['core', 'domain', 'runtime', 'http', 'composition'],
  test_support: ['core', 'domain', 'runtime', 'http', 'composition', 'test_support'],
  root: ['core', 'domain', 'runtime', 'http', 'composition', 'root'],
};
// Exact { file, item } exceptions for R-RUST-05. Empty by policy: only lib.rs and
// src/test_support/** are re-export facades. Any addition requires an approved
// architecture rule change; never add a per-path or wildcard exception here.
export const RUST_REEXPORT_ALLOWLIST = [];
export function rustLayerOf(file) {
  if (file === 'src/lib.rs') return 'root';
  if (file === 'src/main.rs') return 'composition';
  for (const layer of ['core', 'domain', 'runtime', 'http', 'composition', 'test_support']) {
    if (file === 'src/' + layer + '.rs' || file.startsWith('src/' + layer + '/')) return layer;
  }
  return null;
}
export function parseRustGraph(files) {
  const rustFiles = [...files.keys()].filter((f) => f.startsWith('src/') && f.endsWith('.rs')).sort();
  const modules = new Map();
  const fileModule = new Map();
  const rootFiles = new Set(['src/lib.rs', 'src/main.rs']);
  for (const f of rustFiles) {
    let m = f.replace(/^src\//, '').replace(/\.rs$/, '');
    if (m === 'lib' || m === 'main') { fileModule.set(f, ''); continue; }
    if (m.endsWith('/mod')) m = m.slice(0, -4);
    const key = m.split('/').join('::');
    modules.set(key, f);
    fileModule.set(f, key);
  }
  const children = new Map();
  for (const key of modules.keys()) {
    const parts = key.split('::');
    const parent = parts.slice(0, -1).join('::');
    const name = parts[parts.length - 1];
    if (!children.has(parent)) children.set(parent, new Set());
    children.get(parent).add(name);
  }
  const rootChildren = new Set([...modules.keys()].filter((k) => !k.includes('::')));
  children.set('', rootChildren);
  const fileInfo = new Map();
  const layerOf = {};
  for (const f of rustFiles) {
    const raw = files.get(f);
    const code = maskCfgTest(stripRust(raw, false));
    const keep = maskCfgTest(stripRust(raw, true));
    fileInfo.set(f, { raw, code, keep, modulePath: fileModule.get(f) });
    layerOf[f] = rustLayerOf(f);
  }
  const modDecls = [];
  const pathAttrs = [];
  const inlineMods = [];
  for (const f of rustFiles) {
    const info = fileInfo.get(f);
    const modPath = fileModule.get(f);
    const re = /\bmod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/g;
    let m;
    while ((m = re.exec(info.code))) {
      const declPath = modPath ? modPath + '::' + m[1] : m[1];
      modDecls.push({ file: f, name: m[1], line: lineAt(info.code, m.index), modulePath: declPath, exists: modules.has(declPath) });
    }
    const pre = /#\s*\[\s*path\s*=/g;
    while ((m = pre.exec(info.keep))) pathAttrs.push({ file: f, line: lineAt(info.keep, m.index), raw: '#[path = ...]' });
    const im = /\bmod\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/g;
    while ((m = im.exec(info.code))) inlineMods.push({ file: f, line: lineAt(info.code, m.index), name: m[1] });
  }
  const modAnomalies = [];
  for (const d of modDecls) {
    if (!d.exists) modAnomalies.push({ file: d.file, line: d.line, kind: 'declared-without-file', message: 'declared module has no file: mod ' + d.name + '; expected ' + d.modulePath });
  }
  for (const [mod, file] of modules) {
    const parts = mod.split('::');
    const parent = parts.slice(0, -1).join('::');
    const name = parts[parts.length - 1];
    const parentFile = modules.get(parent) || 'src/lib.rs';
    const parentCode = fileInfo.get(parentFile)?.code || '';
    if (!new RegExp('\\bmod\\s+' + name + '\\s*;').test(parentCode)) {
      modAnomalies.push({ file, line: 1, kind: 'file-without-declaration', message: 'module file not declared by parent ' + parentFile + ': mod ' + name + ';' });
    }
  }
  function resolveWith(parts, reexports, follow) {
    let l = parts.length;
    let modPath = null;
    for (; l >= 1; l -= 1) {
      const key = parts.slice(0, l).join('::');
      if (modules.has(key)) { modPath = key; break; }
    }
    if (modPath === null) return null;
    const rest = parts.slice(l);
    const nominalFile = modules.get(modPath);
    if (rest.length === 0) return { modulePath: modPath, file: nominalFile, nominalFile, item: null, viaReexport: false };
    const item = rest[0];
    const rx = follow ? reexports.get(modPath)?.get(item) : null;
    if (rx) return { modulePath: rx.modulePath, file: modules.get(rx.modulePath), nominalModule: modPath, nominalFile, item, viaReexport: true };
    return { modulePath: modPath, file: nominalFile, nominalFile, item, viaReexport: false };
  }
  function adjustBase(parts, fromModule, fromFile) {
    const out = parts.slice();
    let base;
    if (out[0] === 'crate') { base = []; out.shift(); }
    else if (out[0] === 'self') { base = fromModule ? fromModule.split('::') : []; out.shift(); }
    else if (out[0] === 'super') { base = fromModule ? fromModule.split('::') : []; while (out[0] === 'super') { base.pop(); out.shift(); } }
    else if (out[0] === 'mirador' && fromFile === 'src/main.rs') { base = []; out.shift(); }
    else if (out[0] === '::') return null;
    else {
      const curChild = fromModule ? fromModule + '::' + out[0] : out[0];
      if (modules.has(curChild)) base = fromModule ? fromModule.split('::') : [];
      else if (modules.has(out[0])) base = [];
      else return null;
    }
    return [...base, ...out];
  }
  const allUses = new Map();
  for (const f of rustFiles) {
    const info = fileInfo.get(f);
    const uses = [];
    const re = /(?:\bpub(?:\s*\([^)]*\))?\s+)?\buse\s+([^;]+);/g;
    let m;
    while ((m = re.exec(info.code))) {
      const full = m[0];
      const visMatch = /^\s*pub(?:\s*\(([^)]*)\))?\s+use\b/.exec(full);
      const vis = visMatch ? (visMatch[1] || 'public') : null;
      uses.push({ index: m.index, end: m.index + full.length, line: lineAt(info.code, m.index), stmt: full.replace(/\s+/g, ' ').trim(), tree: m[1], vis, entries: expandUseTree(m[1]) });
    }
    allUses.set(f, uses);
  }
  const reexports = new Map();
  function addReexport(mod, name, target) {
    if (!target || target.item === null) return;
    if (!reexports.has(mod)) reexports.set(mod, new Map());
    reexports.get(mod).set(name, { modulePath: target.modulePath, item: target.item });
  }
  for (const f of rustFiles) {
    const mod = fileModule.get(f);
    for (const u of allUses.get(f)) {
      if (!u.vis) continue;
      for (const e of u.entries) {
        let parts;
        if (e.parts.length) parts = adjustBase(e.parts, mod, f);
        else if (e.isSelf) parts = mod ? mod.split('::') : [];
        else parts = null;
        if (!parts || parts.length === 0) continue;
        const target = resolveWith(parts, new Map(), false);
        if (!target || target.item === null) continue;
        addReexport(mod, e.alias || target.item, target);
      }
    }
  }
  let changed = true;
  for (let iter = 0; iter < 12 && changed; iter += 1) {
    changed = false;
    for (const map of reexports.values()) {
      for (const rx of map.values()) {
        const origin = reexports.get(rx.modulePath)?.get(rx.item);
        if (origin && origin.modulePath !== rx.modulePath) { rx.modulePath = origin.modulePath; changed = true; }
      }
    }
  }
  const edges = [];
  const globs = [];
  const testGlobs = [];
  const pubUses = [];
  const aliasesByFile = new Map();
  for (const f of rustFiles) {
    const info = fileInfo.get(f);
    const mod = fileModule.get(f);
    const aliases = new Map();
    for (const u of allUses.get(f)) {
      if (u.vis) {
        const items = [];
        for (const e of u.entries) {
          let parts;
          if (e.parts.length) parts = adjustBase(e.parts, mod, f);
          else if (e.isSelf) parts = mod ? mod.split('::') : [];
          else parts = null;
          const target = parts ? resolveWith(parts, reexports, true) : null;
          if (!target) continue;
          let bound;
          if (e.glob) bound = '*';
          else if (e.alias) bound = e.alias;
          else if (e.isSelf) bound = parts[parts.length - 1];
          else bound = target.item || parts[parts.length - 1];
          items.push({ name: bound, target: target.file, nominal: target.nominalFile || target.file, viaReexport: !!target.viaReexport, module: target.modulePath });
        }
        pubUses.push({ file: f, line: u.line, vis: u.vis, stmt: u.stmt, items });
      }
      for (const e of u.entries) {
        if (e.glob) {
          let parts;
          if (e.parts.length) parts = adjustBase(e.parts, mod, f);
          else if (e.isSelf) parts = mod ? mod.split('::') : [];
          else parts = null;
          const target = parts ? resolveWith(parts, reexports, false) : null;
          globs.push({ file: f, line: u.line, raw: u.stmt, target: target ? target.file : null });
          if (target && target.file !== f) edges.push({ from: f, to: target.file, nominal: target.file, kind: 'glob', raw: u.stmt, line: u.line, viaReexport: false, item: null });
          continue;
        }
        let fullParts;
        if (e.parts.length) fullParts = adjustBase(e.parts, mod, f);
        else if (e.isSelf) fullParts = mod ? mod.split('::') : [];
        else fullParts = null;
        if (!fullParts) continue;
        const target = resolveWith(fullParts, reexports, true);
        if (!target) continue;
        if (target.file !== f) edges.push({ from: f, to: target.file, nominal: target.nominalFile || target.file, kind: 'use', raw: u.stmt, line: u.line, viaReexport: !!target.viaReexport, item: target.item });
        if (target.item === null && target.file !== f) {
          aliases.set(e.alias || fullParts[fullParts.length - 1], fullParts.slice());
        } else if (e.isSelf && e.alias && target.file !== f) {
          aliases.set(e.alias, fullParts.slice());
        }
      }
    }
    aliasesByFile.set(f, aliases);
    let masked = info.code.split('');
    for (const u of allUses.get(f)) for (let x = u.index; x < u.end; x += 1) if (masked[x] !== '\n') masked[x] = ' ';
    masked = masked.join('');
    const cre = /\b(?:crate|super|self|mirador)(?:::[A-Za-z_][A-Za-z0-9_]*)+/g;
    let m;
    while ((m = cre.exec(masked))) {
      const raw = m[0];
      const adjusted = adjustBase(raw.split('::'), mod, f);
      if (!adjusted) continue;
      const target = resolveWith(adjusted, reexports, true);
      if (target && target.file !== f) edges.push({ from: f, to: target.file, nominal: target.nominalFile || target.file, kind: 'inline', raw, line: lineAt(masked, m.index), viaReexport: !!target.viaReexport, item: target.item });
    }
    for (const [alias, baseParts] of aliases) {
      const re = new RegExp('\\b' + alias + '::[A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*', 'g');
      let mm;
      while ((mm = re.exec(masked))) {
        const suffix = mm[0].split('::').slice(1);
        const target = resolveWith([...baseParts, ...suffix], reexports, true);
        if (target && target.file !== f) edges.push({ from: f, to: target.file, nominal: target.nominalFile || target.file, kind: 'inline', raw: mm[0], line: lineAt(masked, mm.index), viaReexport: !!target.viaReexport, item: target.item });
      }
    }
    const childNames = [...(children.get(mod) || [])].sort((a, b) => b.length - a.length);
    for (const child of childNames) {
      const re = new RegExp('\\b' + child + '::[A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*', 'g');
      let mm;
      while ((mm = re.exec(masked))) {
        const suffix = mm[0].split('::').slice(1);
        const target = resolveWith([...(mod ? mod.split('::') : []), child, ...suffix], reexports, true);
        if (target && target.file !== f) edges.push({ from: f, to: target.file, nominal: target.nominalFile || target.file, kind: 'inline', raw: mm[0], line: lineAt(masked, mm.index), viaReexport: !!target.viaReexport, item: target.item });
      }
    }
  }
  const seen = new Set();
  const uniqEdges = [];
  for (const e of edges) {
    const k = [e.from, e.to, e.kind, e.line, e.raw].join('|');
    if (seen.has(k)) continue;
    seen.add(k);
    uniqEdges.push(e);
  }
  for (const f of rustFiles) {
    const info = fileInfo.get(f);
    const re = /\buse\s+(?:[^;]*\*[^;]*);/g;
    let m;
    while ((m = re.exec(info.raw))) {
      const line = lineAt(info.raw, m.index);
      const startIdx = m.index;
      let endIdx = Math.min(info.raw.length, m.index + m[0].length);
      const maskedSlice = info.code.slice(startIdx, endIdx);
      const strippedSlice = info.strippedNoStrings ? info.strippedNoStrings.slice(startIdx, endIdx) : null;
      if (maskedSlice.trim() === '') testGlobs.push({ file: f, line, raw: m[0].replace(/\s+/g, ' ').trim() });
    }
  }
  return { rustFiles, modules, fileModule, children, fileInfo, layerOf, edges: uniqEdges, globs, testGlobs, pubUses, modDecls, modAnomalies, pathAttrs, inlineMods };
}
export function rustRuleLayer(graph) {
  const violations = [];
  const allowed = {};
  for (const l of RUST_LAYERS) allowed[l] = new Set(RUST_LAYER_ALLOWED[l]);
  for (const e of graph.edges) {
    const lf = graph.layerOf[e.from];
    const lt = graph.layerOf[e.to];
    if (!lf || !lt) continue;
    if (!allowed[lf] || !allowed[lf].has(lt)) {
      violations.push({ rule: 'R-RUST-01', message: lf + ' may not depend on ' + lt, from: e.from, to: e.to, line: e.line, raw: e.raw, nominal: e.nominal, viaReexport: e.viaReexport, kind: e.kind, fromLayer: lf, toLayer: lt });
    }
  }
  return violations;
}
export function rustRuleCli(graph) {
  const cliFiles = new Set(['src/runtime/cli.rs', 'src/cli.rs']);
  const isAllowed = (f) => f === 'src/main.rs' || f.startsWith('src/composition/') || f.startsWith('src/test_support/');
  const violations = [];
  for (const e of graph.edges) {
    if (isAllowed(e.from)) continue;
    if (!cliFiles.has(e.to) && !cliFiles.has(e.nominal)) continue;
    violations.push({ rule: 'R-RUST-02', message: 'CLI module may only be used by composition/main/test_support', from: e.from, to: e.to, line: e.line, raw: e.raw, nominal: e.nominal, viaReexport: e.viaReexport, kind: e.kind });
  }
  return violations;
}
function siblingRelation(graph, fromFile, toFile) {
  const a = graph.fileModule.get(fromFile);
  const b = graph.fileModule.get(toFile);
  if (!a || !b || a === b) return null;
  const pa = a.split('::');
  const pb = b.split('::');
  let i = 0;
  while (i < pa.length && i < pb.length && pa[i] === pb[i]) i += 1;
  if (i === 0) return { parent: '', fromGroup: pa[0], toGroup: pb[0] };
  if (i >= pa.length || i >= pb.length) return null;
  const parent = pa.slice(0, i).join('::');
  return { parent, fromGroup: pa[i], toGroup: pb[i] };
}
export function rustRuleSiblingCycles(graph) {
  const violations = [];
  const parents = new Set(['', ...graph.children.keys()]);
  for (const parent of parents) {
    const childNames = [...(graph.children.get(parent) || new Set())].sort();
    const childSet = new Set(childNames);
    const groupOf = (modPath) => {
      if (parent === '') {
        if (!modPath) return null;
        const first = modPath.split('::')[0];
        return childSet.has(first) ? first : null;
      }
      if (!modPath || modPath === parent) return null;
      if (!modPath.startsWith(parent + '::')) return null;
      const rest = modPath.slice(parent.length + 2).split('::')[0];
      return childSet.has(rest) ? rest : null;
    };
    const gEdges = new Map();
    for (const e of graph.edges) {
      const fm = graph.fileModule.get(e.from);
      const tm = graph.fileModule.get(e.to);
      if (fm === undefined || tm === undefined) continue;
      const fg = groupOf(fm);
      const tg = groupOf(tm);
      if (!fg || !tg || fg === tg) continue;
      if (!gEdges.has(fg)) gEdges.set(fg, new Map());
      if (!gEdges.get(fg).has(tg)) gEdges.get(fg).set(tg, []);
      gEdges.get(fg).get(tg).push({ from: e.from, to: e.to, line: e.line, raw: e.raw, nominal: e.nominal, viaReexport: e.viaReexport, kind: e.kind });
    }
    const nodes = new Set([...gEdges.keys(), ...childNames]);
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
      for (const w of gEdges.get(v)?.keys() || []) {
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
        if (comp.length > 1) sccs.push(comp);
      }
    }
    for (const v of [...nodes].sort()) if (!index.has(v)) strong(v);
    for (const comp of sccs) {
      const set = new Set(comp);
      const witness = [];
      for (const fg of [...comp].sort()) {
        for (const [tg, list] of [...(gEdges.get(fg) || new Map()).entries()].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))) {
          if (!set.has(tg)) continue;
          for (const e of list) witness.push({ fromGroup: fg, toGroup: tg, ...e });
        }
      }
      witness.sort((x, y) => [x.from, ':' + x.line, x.to, x.raw].join('|').localeCompare([y.from, ':' + y.line, y.to, y.raw].join('|')));
      violations.push({ rule: 'R-RUST-03', message: 'sibling module cycle under ' + (parent || '(crate root)') + ': ' + [...comp].sort().join(', '), from: witness[0]?.from ?? null, to: witness[0]?.to ?? null, line: witness[0]?.line ?? 1, raw: witness[0]?.raw ?? '', nominal: witness[0]?.nominal ?? null, viaReexport: !!witness[0]?.viaReexport, scope: parent || '(crate root)', groups: [...comp].sort(), edges: witness });
    }
  }
  violations.sort((a, b) => (a.scope + '|' + a.groups.join(',')).localeCompare(b.scope + '|' + b.groups.join(',')));
  return violations;
}
export function rustRuleGlobs(graph) {
  return graph.globs.map((g) => ({ rule: 'R-RUST-04', message: 'production glob import is forbidden', from: g.file, to: g.target, line: g.line, raw: g.raw, nominal: g.target, viaReexport: false }));
}
export function rustRuleReexports(graph) {
  const violations = [];
  for (const u of graph.pubUses) {
    const fileAllowed = u.file === 'src/lib.rs' || u.file.startsWith('src/test_support/');
    const disallowed = u.items.filter((it) => !fileAllowed && !RUST_REEXPORT_ALLOWLIST.some((a) => a.file === u.file && a.item === it.name));
    if (disallowed.length === 0) continue;
    const first = disallowed[0];
    violations.push({ rule: 'R-RUST-05', message: 'internal re-export facade is forbidden (disallowed items: ' + disallowed.map((it) => it.name).join(', ') + ')', from: u.file, to: first.target, line: u.line, raw: u.stmt, nominal: first.nominal, viaReexport: first.viaReexport, items: disallowed });
  }
  return violations;
}
export function rustRuleModuleTree(graph) {
  const violations = [];
  for (const f of graph.rustFiles) {
    if (!graph.layerOf[f]) violations.push({ rule: 'R-RUST-06', message: 'unclassified Rust module (add an explicit layer)', from: f, to: null, line: 1, raw: '', nominal: null, viaReexport: false });
  }
  for (const a of graph.modAnomalies) violations.push({ rule: 'R-RUST-06', message: a.message, from: a.file, to: null, line: a.line, raw: a.kind, nominal: null, viaReexport: false });
  for (const p of graph.pathAttrs) violations.push({ rule: 'R-RUST-06', message: '#[path] module attribute is forbidden', from: p.file, to: null, line: p.line, raw: p.raw, nominal: null, viaReexport: false });
  for (const m of graph.inlineMods) violations.push({ rule: 'R-RUST-06', message: 'non-test inline module is forbidden; use a file module', from: m.file, to: null, line: m.line, raw: 'mod ' + m.name + ' {', nominal: null, viaReexport: false });
  return violations;
}
export function rustRuleState(graph) {
  const violations = [];
  const stateRe = /(?:^|[^\w.])(?:state|app_state)\s*\.\s*(?:cache|zip_tokens)\b|\.\s*(?:cache|zip_tokens)\s*\.\s*lock\s*\(/g;
  const isStateModule = (f) => /(?:^|\/)(?:app_)?state(?:\.rs|\/)/.test(f);
  for (const f of graph.rustFiles) {
    if (isStateModule(f)) continue;
    const code = graph.fileInfo.get(f).code;
    let m;
    while ((m = stateRe.exec(code))) {
      violations.push({ rule: 'R-RUST-07', message: 'AppState cache/zip_tokens may only be accessed via the state module methods', from: f, to: null, line: lineAt(code, m.index), raw: m[0].trim(), nominal: null, viaReexport: false });
    }
  }
  return violations;
}
const FORBIDDEN_REVERSE_EDGES = [
  ['asset_routes', 'settings_ui'], ['content', 'routing'], ['content', 'browse'], ['browse', 'routing'], ['browse', 'archive_unlock'],
  ['archive_unlock', 'browse'], ['archive_walk', 'browse'], ['archive_walk', 'archive_unlock'], ['archive_walk', 'routing'],
  ['archive_access', 'browse'], ['archive_access', 'archive_walk'], ['archive_access', 'archive_unlock'], ['archive_access', 'routing'],
  ['file_service', 'routing'], ['file_service', 'browse'], ['file_service', 'archive_unlock'], ['file_service', 'archive_walk'], ['file_service', 'archive_access'],
  ['routing', 'content'], ['routing', 'format_route'], ['tls', 'boot'],
];
export function rustRuleForbiddenReverse(graph) {
  const violations = [];
  for (const e of graph.edges) {
    const rel = siblingRelation(graph, e.from, e.to);
    if (!rel) continue;
    if (!FORBIDDEN_REVERSE_EDGES.some((p) => p[0] === rel.fromGroup && p[1] === rel.toGroup)) continue;
    violations.push({ rule: 'R-RUST-08', message: 'forbidden sibling reverse edge ' + rel.fromGroup + ' -> ' + rel.toGroup, from: e.from, to: e.to, line: e.line, raw: e.raw, nominal: e.nominal, viaReexport: e.viaReexport, parent: rel.parent, fromGroup: rel.fromGroup, toGroup: rel.toGroup });
  }
  // dedupe identical edges by from/to/line/raw
  const seen = new Set();
  return violations.filter((v) => { const k = [v.from, v.to, v.line, v.raw].join('|'); if (seen.has(k)) return false; seen.add(k); return true; });
}