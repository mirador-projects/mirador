#!/usr/bin/env node
// 薄 CSS/HTML 使用表（无第三方依赖）：
//   定义：解析 web/src/styles/*.css 与 assets/*.css（共 18 个样式表）的类选择器与 --* 自定义属性声明（含 file:line），排除注释/字符串。
//   使用：用本机 rg（缺失时回退 JS 字面扫描）扫描 web/src/**/*.{ts,tsx,html}、src/**/*.rs、
//         assets/**/*.svg 与 tests/**/*.{mjs,js,html,xhtml,rs,json} 的字面使用点（排除注释、做词边界），
//         CSS 变量额外收录样式表内的 var(--x) 引用；动态拼接的 class/变量列为字面匹配边界。
// 用法：node tools/graph/arch-index/css-map.mjs <files|search <关键词>|usages <类名|--变量>> [--json] [--limit N] [--all]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

process.on('warning', () => {});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const STYLE_DIRS = ['web/src/styles', 'assets'];
const SCAN_SCOPES = [
  { label: 'web/src/**/*.{ts,tsx,html}', dir: join(ROOT, 'web/src'), exts: new Set(['.ts', '.tsx', '.html']), skip: new Set(['node_modules', 'dist']), dynamic: true },
  { label: 'src/**/*.rs', dir: join(ROOT, 'src'), exts: new Set(['.rs']), skip: new Set([]), dynamic: true },
  { label: 'assets/**/*.svg', dir: join(ROOT, 'assets'), exts: new Set(['.svg']), skip: new Set([]), dynamic: true },
  { label: 'tests/**/*.{mjs,js,html,xhtml,rs,json}', dir: join(ROOT, 'tests'), exts: new Set(['.mjs', '.js', '.html', '.xhtml', '.rs', '.json']), skip: new Set(['node_modules']), dynamic: false },
];
const BOUNDARY_NOTE = '字面匹配边界：动态拼接的 class/变量（模板字符串插值、el() 的模板/变量参数、变量传入 className/classList、Rust class="...{x}"、运行时 setProperty/getPropertyValue 变量名）无法覆盖；files 命令列出动态拼接线索。';
const DYNAMIC_PATTERNS = [
  '(?:class|className)\\s*=\\s*\\{',
  'className\\s*=\\s*(?:\\x60[^\\x60\\n]*\\$\\{|[A-Za-z_$])',
  'classList\\.(?:add|remove|toggle|replace)\\(\\s*[A-Za-z_$]',
  'setAttribute\\(\\s*[\'"]class[\'"]\\s*,\\s*[A-Za-z_$]',
  '\\bclass="[^"]*\\{[^"]*"',
  '\\.class\\([^"\'\\n]',
  '(?:getPropertyValue|setProperty|removeProperty)\\(\\s*[A-Za-z_$]',
  '--\\$\\{',
  '\\bel\\(\\s*[^,\\n]+,\\s*\\x60[^\\x60\\n]*\\$\\{',
  '\\bel\\(\\s*[^,\\n]+,\\s*[A-Za-z_$]',
];

const rawArgs = process.argv.slice(2);
const json = rawArgs.includes('--json');
let limit = 80;
let all = false;
const args = [];
for (let i = 0; i < rawArgs.length; i += 1) {
  const arg = rawArgs[i];
  if (arg === '--json') continue;
  if (arg === '--all') { all = true; continue; }
  if (arg === '--limit') { limit = Number(rawArgs[++i]) || limit; continue; }
  if (arg.startsWith('--limit=')) { limit = Number(arg.slice('--limit='.length)) || limit; continue; }
  args.push(arg);
}
const showLimit = all ? Infinity : Math.max(1, limit || 80);
const [cmd = 'help', ...rest] = args;

function fail(message) {
  console.error('error: ' + message);
  process.exit(2);
}
function toRel(abs) {
  return relative(ROOT, abs).split(sep).join('/');
}
function normalizeRgPath(value) {
  return String(value || '').split('\\').join('/');
}
function chunkList(list, size) {
  const chunks = [];
  for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size));
  return chunks;
}
function clip(text, max = 170) {
  const value = String(text || '').trim();
  return value.length > max ? value.slice(0, max - 1) + '…' : value;
}
function lineStartsOf(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}
function lineOf(starts, offset) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

// ---------- CSS 解析：注释/字符串掩码 + 选择器/声明 ----------
function blankNonNewlines(out, from, to) {
  for (let k = from; k < to && k < out.length; k += 1) {
    if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
  }
}

function blankNonNestedBlockComment(text, out, start) {
  let j = start + 2;
  while (j < text.length && !(text[j] === '*' && text[j + 1] === '/')) j += 1;
  const end = j < text.length ? j + 2 : text.length;
  blankNonNewlines(out, start, end);
  return end;
}

function maskCssEscape(text, out, start) {
  if (text[start] !== '\n' && text[start] !== '\r') out[start] = ' ';
  if (start + 1 < text.length && text[start + 1] !== '\n' && text[start + 1] !== '\r') out[start + 1] = ' ';
  return start + 2;
}

function maskCssString(text, out, start, quote) {
  out[start] = ' ';
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === quote) {
      out[i] = ' ';
      return i + 1;
    }
    if (ch === '\\') {
      i = maskCssEscape(text, out, i);
      continue;
    }
    if (ch !== '\n' && ch !== '\r') out[i] = ' ';
    i += 1;
  }
  return i;
}

function maskCss(text) {
  const out = text.split('');
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '/' && next === '*') i = blankNonNestedBlockComment(text, out, i);
    else if (c === '"' || c === "'") i = maskCssString(text, out, i, c);
    else i += 1;
  }
  return out.join('');
}

const GROUPING_AT_RULES = new Set(['media', 'supports', 'layer', 'container', 'document', 'scope']);

function parseCssFile(rel, text) {
  const masked = maskCss(text);
  const starts = lineStartsOf(masked);
  const classDefs = new Map();
  const varDefs = new Map();
  const cssVarUsages = new Map();
  const add = (map, name, line) => {
    if (!map.has(name)) map.set(name, new Set());
    map.get(name).add(line);
  };
  const extractClasses = (startIdx, endIdx) => {
    const prelude = masked.slice(startIdx, endIdx);
    const lead = prelude.length - prelude.trimStart().length;
    const classRe = /\.([A-Za-z_][A-Za-z0-9_-]*)/g;
    for (const match of prelude.matchAll(classRe)) {
      add(classDefs, match[1], lineOf(starts, startIdx + match.index));
    }
  };
  const extractDeclaration = (startIdx, endIdx) => {
    const decl = masked.slice(startIdx, endIdx);
    const match = /^\s*(--[A-Za-z0-9_-]+)\s*:/.exec(decl);
    if (match) {
      const offset = startIdx + match[0].indexOf('--');
      add(varDefs, match[1], lineOf(starts, offset));
    }
  };
  const stack = ['rules'];
  let preludeStart = 0;
  for (let i = 0; i < masked.length; i += 1) {
    const c = masked[i];
    if (c === '{') {
      const top = stack[stack.length - 1];
      const rawPrelude = masked.slice(preludeStart, i);
      const prelude = rawPrelude.trim();
      const lead = rawPrelude.length - rawPrelude.trimStart().length;
      if (top === 'keyframes') {
        stack.push('decls');
      } else if (prelude.startsWith('@')) {
        const atMatch = /^@([A-Za-z-]+)/.exec(prelude);
        const atName = (atMatch ? atMatch[1] : '').toLowerCase();
        if (GROUPING_AT_RULES.has(atName)) {
          stack.push('rules');
        } else if (atName.endsWith('keyframes')) {
          stack.push('keyframes');
        } else {
          stack.push('decls');
          if (atName === 'property' || atName === 'custom-media' || atName === 'custom-selector') {
            const nameMatch = /(--[A-Za-z0-9_-]+)/.exec(prelude);
            if (nameMatch) add(varDefs, nameMatch[1], lineOf(starts, preludeStart + lead + prelude.indexOf(nameMatch[1])));
          }
        }
      } else if (prelude && top !== 'keyframes') {
        extractClasses(preludeStart, i);
        stack.push('decls');
      } else {
        stack.push('decls');
      }
      preludeStart = i + 1;
      continue;
    }
    if (c === ';') {
      if (stack[stack.length - 1] === 'decls') extractDeclaration(preludeStart, i);
      preludeStart = i + 1;
      continue;
    }
    if (c === '}') {
      if (stack[stack.length - 1] === 'decls') extractDeclaration(preludeStart, i);
      if (stack.length > 1) stack.pop();
      preludeStart = i + 1;
    }
  }
  for (const match of masked.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)) {
    add(cssVarUsages, match[1], lineOf(starts, match.index));
  }
  return { classDefs, varDefs, cssVarUsages };
}

function loadStyles() {
  const styles = [];
  const classes = new Map();
  const vars = new Map();
  const lineCache = new Map();
  const ensureVar = (name) => {
    if (!vars.has(name)) vars.set(name, { definitions: [], cssUsages: [] });
    return vars.get(name);
  };
  const files = [];
  for (const dirName of STYLE_DIRS) {
    const dir = join(ROOT, dirName);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).filter((entry) => entry.endsWith('.css')).sort()) files.push(dirName + '/' + name);
  }
  for (const file of files) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    lineCache.set(file, text.split(/\r?\n/));
    const parsed = parseCssFile(file, text);
    let classDefCount = 0;
    let varDefCount = 0;
    let cssUseCount = 0;
    for (const [cls, lines] of parsed.classDefs) {
      if (!classes.has(cls)) classes.set(cls, []);
      for (const line of lines) {
        classes.get(cls).push({ file, line });
        classDefCount += 1;
      }
    }
    for (const [varName, lines] of parsed.varDefs) {
      const entry = ensureVar(varName);
      for (const line of lines) {
        entry.definitions.push({ file, line });
        varDefCount += 1;
      }
    }
    for (const [varName, lines] of parsed.cssVarUsages) {
      const entry = ensureVar(varName);
      for (const line of lines) {
        entry.cssUsages.push({ file, line });
        cssUseCount += 1;
      }
    }
    styles.push({
      file,
      bytes: Buffer.byteLength(text),
      lines: text.split(/\n/).length,
      classDefinitions: classDefCount,
      varDefinitions: varDefCount,
      cssVarUsages: cssUseCount,
    });
  }
  const byPos = (a, b) => a.file.localeCompare(b.file) || a.line - b.line;
  for (const defs of classes.values()) defs.sort(byPos);
  for (const entry of vars.values()) {
    entry.definitions.sort(byPos);
    entry.cssUsages.sort(byPos);
  }
  return { styles, classes, vars, lineCache };
}

// ---------- 源码扫描范围与 rg 字面匹配 ----------
function visitScanEntry(scope, dir, entry, files, stack) {
  const full = join(dir, entry.name);
  if (entry.isDirectory()) {
    if (!scope.skip.has(entry.name)) stack.push(full);
    return;
  }
  if (scope.exts.has(extname(entry.name))) files.push({ abs: full, rel: toRel(full), dynamic: scope.dynamic === true });
}

function walkScanFiles() {
  const files = [];
  for (const scope of SCAN_SCOPES) {
    if (!existsSync(scope.dir)) continue;
    const stack = [scope.dir];
    while (stack.length) {
      const dir = stack.pop();
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) visitScanEntry(scope, dir, entry, files, stack);
    }
  }
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return files;
}
function detectRg() {
  const result = spawnSync('rg', ['--version'], { encoding: 'utf8' });
  if (result.error || result.status !== 0) return { available: false, version: '' };
  const first = String(result.stdout || '').split(/\r?\n/).find((line) => line.trim());
  return { available: true, version: first ? first.trim() : 'rg' };
}

// ---------- 注释掩码（只抹掉注释，保留字符串中的字面使用） ----------
function blankLineComment(text, out, start) {
  let j = start;
  while (j < text.length && text[j] !== '\n') j += 1;
  blankNonNewlines(out, start, j);
  return j;
}

function skipQuotedString(text, start, quote, stopAtNewline) {
  let j = start + 1;
  while (j < text.length) {
    if (text[j] === '\\') {
      j += 2;
      continue;
    }
    if (text[j] === quote) return j + 1;
    if (stopAtNewline && (text[j] === '\n' || text[j] === '\r')) return j;
    j += 1;
  }
  return j;
}

function stepTsTemplateMode(state, text, start) {
  const c = text[start];
  const next = text[start + 1];
  if (c === '\\') return start + 2;
  if (c === '\x60') {
    state.modes.pop();
    return start + 1;
  }
  if (c === '$' && next === '{') {
    state.templateStack.push(state.braceDepth);
    state.braceDepth = 0;
    state.modes.push('code');
    return start + 2;
  }
  return start + 1;
}

function stepTsTemplateBrace(state, text, start) {
  const c = text[start];
  if (c === '{') {
    state.braceDepth += 1;
    return start + 1;
  }
  if (c !== '}') return start + 1;
  if (state.braceDepth > 0) {
    state.braceDepth -= 1;
    return start + 1;
  }
  state.templateStack.pop();
  state.modes.pop();
  return start + 1;
}

function stepTsCodeMode(state, text, out, start) {
  const c = text[start];
  const next = text[start + 1];
  if (c === '/' && next === '/') return blankLineComment(text, out, start);
  if (c === '/' && next === '*') return blankNonNestedBlockComment(text, out, start);
  if (c === "'" || c === '"') return skipQuotedString(text, start, c, true);
  if (c === '\x60') {
    state.modes.push('template');
    return start + 1;
  }
  if (state.templateStack.length > 0) return stepTsTemplateBrace(state, text, start);
  return start + 1;
}

function maskTsComments(text) {
  const out = text.split('');
  const state = { modes: ['code'], templateStack: [], braceDepth: 0 };
  let i = 0;
  while (i < text.length) {
    const mode = state.modes[state.modes.length - 1];
    i = mode === 'template' ? stepTsTemplateMode(state, text, i) : stepTsCodeMode(state, text, out, i);
  }
  return out.join('');
}

function maskRustComments(text) {
  const out = text.split('');
  const n = text.length;
  const blank = (from, to) => {
    for (let k = from; k < to && k < n; k += 1) {
      if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
    }
  };
  let i = 0;
  while (i < n) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      let j = i;
      while (j < n && text[j] !== '\n') j += 1;
      blank(i, j);
      i = j;
      continue;
    }
    if (c === '/' && next === '*') {
      let depth = 1;
      blank(i, i + 2);
      i += 2;
      while (i < n && depth > 0) {
        if (text[i] === '/' && text[i + 1] === '*') {
          depth += 1;
          blank(i, i + 2);
          i += 2;
        } else if (text[i] === '*' && text[i + 1] === '/') {
          depth -= 1;
          blank(i, i + 2);
          i += 2;
        } else {
          blank(i, i + 1);
          i += 1;
        }
      }
      continue;
    }
    if (c === 'r' || ((c === 'b' || c === 'c') && next === 'r')) {
      const prev = i === 0 ? '' : text[i - 1];
      if (!/[A-Za-z0-9_]/.test(prev)) {
        let j = i + (c === 'r' ? 1 : 2);
        let hashes = 0;
        while (text[j] === '#') { hashes += 1; j += 1; }
        if (text[j] === '"') {
          j += 1;
          const closer = '"' + '#'.repeat(hashes);
          const end = text.indexOf(closer, j);
          i = end < 0 ? n : end + closer.length;
          continue;
        }
      }
    }
    if (c === '"') {
      let j = i + 1;
      while (j < n) {
        if (text[j] === '\\') { j += 2; continue; }
        if (text[j] === '"') { j += 1; break; }
        j += 1;
      }
      i = j;
      continue;
    }
    if (c === "'") {
      if (text[i + 1] === '\\') {
        let j = i + 2;
        while (j < n) {
          if (text[j] === '\\') { j += 2; continue; }
          if (text[j] === "'") { j += 1; break; }
          if (text[j] === '\n') break;
          j += 1;
        }
        i = j;
        continue;
      }
      if (i + 2 < n && text[i + 2] === "'") {
        i += 3;
        continue;
      }
      i += 1;
      continue;
    }
    i += 1;
  }
  return out.join('');
}

function maskHtmlComments(text) {
  const out = text.split('');
  const n = text.length;
  const blank = (from, to) => {
    for (let k = from; k < to && k < n; k += 1) {
      if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
    }
  };
  let i = 0;
  while (i < n) {
    if (text[i] === '<' && text[i + 1] === '!' && text[i + 2] === '-' && text[i + 3] === '-') {
      let j = i + 4;
      while (j < n && !(text[j] === '-' && text[j + 1] === '-' && text[j + 2] === '>')) j += 1;
      const end = j < n ? j + 3 : n;
      blank(i, end);
      i = end;
      continue;
    }
    i += 1;
  }
  return out.join('');
}

function makeContextCache() {
  const cache = new Map();
  return {
    get(file) {
      if (cache.has(file)) return cache.get(file);
      const abs = join(ROOT, file);
      if (!existsSync(abs)) {
        cache.set(file, null);
        return null;
      }
      const text = readFileSync(abs, 'utf8');
      let masked;
      if (file.endsWith('.rs')) masked = maskRustComments(text);
      else if (file.endsWith('.html') || file.endsWith('.xhtml') || file.endsWith('.svg')) masked = maskHtmlComments(text);
      else masked = maskTsComments(text);
      const ctx = { rawLines: text.split(/\r?\n/), maskedLines: masked.split(/\r?\n/) };
      cache.set(file, ctx);
      return ctx;
    },
  };
}

function isWordChar(ch) {
  return !!ch && /[A-Za-z0-9_-]/.test(ch);
}

function parseRgJsonLines(stdout) {
  const messages = [];
  for (const rawLine of String(stdout || '').split('\n')) {
    if (!rawLine.trim()) continue;
    try {
      messages.push(JSON.parse(rawLine));
    } catch {
      // 忽略 rg 输出中的非 JSON 行
    }
  }
  return messages;
}

function rgLineKeys(token, scanFiles) {
  const keys = new Map();
  for (const chunk of chunkList(scanFiles, 200)) {
    const rgArgs = ['--json', '--color', 'never', '--fixed-strings', '--', token, ...chunk.map((file) => file.rel)];
    const result = spawnSync('rg', rgArgs, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (result.error || result.status === 2) {
      throw new Error('rg 执行失败: ' + (result.stderr || (result.error && result.error.message) || 'unknown'));
    }
    for (const msg of parseRgJsonLines(result.stdout)) {
      if (msg.type === 'match') keys.set(normalizeRgPath(msg.data.path.text) + '\0' + msg.data.line_number, true);
    }
  }
  return keys;
}

function fallbackLineKeys(scanFiles, token) {
  const keys = new Map();
  for (const file of scanFiles) {
    let text;
    try { text = readFileSync(file.abs, 'utf8'); } catch { continue; }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) if (lines[i].includes(token)) keys.set(file.rel + '\0' + (i + 1), true);
  }
  return keys;
}

function rgMatchKeys(token, scanFiles, rgInfo) {
  if (rgInfo.available) return { matcher: 'rg', keys: rgLineKeys(token, scanFiles) };
  return { matcher: 'fallback', keys: fallbackLineKeys(scanFiles, token) };
}

function collectLiteralUsages(token, scanFiles, rgInfo, ctxCache) {
  const { matcher, keys } = rgMatchKeys(token, scanFiles, rgInfo);
  const usages = [];
  for (const key of keys.keys()) {
    const sepIndex = key.lastIndexOf('\0');
    const file = key.slice(0, sepIndex);
    const lineNo = Number(key.slice(sepIndex + 1));
    const ctx = ctxCache.get(file);
    if (!ctx) continue;
    const rawLine = ctx.rawLines[lineNo - 1] || '';
    const maskedLine = ctx.maskedLines[lineNo - 1] || '';
    let from = 0;
    let hit = false;
    while (from <= rawLine.length) {
      const idx = rawLine.indexOf(token, from);
      if (idx < 0) break;
      from = idx + 1;
      if (isWordChar(idx > 0 ? rawLine[idx - 1] : '') || isWordChar(rawLine[idx + token.length] || '')) continue;
      if (maskedLine.slice(idx, idx + token.length) !== token) continue;
      hit = true;
      break;
    }
    if (hit) usages.push({ file, line: lineNo, text: clip(rawLine) });
  }
  usages.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return { matcher, usages };
}

function findDynamicSitesFallback(scanFiles, ctxCache) {
  const patterns = DYNAMIC_PATTERNS.map((pattern) => new RegExp(pattern));
  const seen = new Map();
  for (const file of scanFiles) {
    const ctx = ctxCache.get(file.rel);
    if (!ctx) continue;
    for (let i = 0; i < ctx.maskedLines.length; i += 1) {
      if (!patterns.some((pattern) => pattern.test(ctx.maskedLines[i]))) continue;
      const key = file.rel + '\0' + (i + 1);
      if (!seen.has(key)) seen.set(key, { file: file.rel, line: i + 1, text: clip(ctx.rawLines[i], 180) });
    }
  }
  return [...seen.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

function findDynamicSites(scanFiles, rgInfo, ctxCache) {
  const productionFiles = scanFiles.filter((file) => file.dynamic === true);
  if (!productionFiles.length) return [];
  if (!rgInfo.available) return findDynamicSitesFallback(productionFiles, ctxCache);
  const seen = new Map();
  for (const chunk of chunkList(productionFiles, 200)) {
    const rgArgs = ['--json', '--color', 'never'];
    for (const pattern of DYNAMIC_PATTERNS) rgArgs.push('-e', pattern);
    rgArgs.push(...chunk.map((file) => file.rel));
    const result = spawnSync('rg', rgArgs, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (result.error || result.status === 2) return [];
    for (const msg of parseRgJsonLines(result.stdout)) {
      if (msg.type !== 'match') continue;
      const file = normalizeRgPath(msg.data.path.text);
      const lineNo = msg.data.line_number;
      const key = file + '\0' + lineNo;
      if (!seen.has(key)) seen.set(key, { file, line: lineNo, text: clip(msg.data.lines.text, 180) });
    }
  }
  return [...seen.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

// ---------- 命令 ----------
function buildModel() {
  const styles = loadStyles();
  const scanFiles = walkScanFiles();
  const rgInfo = detectRg();
  const ctxCache = makeContextCache();
  return { ...styles, scanFiles, rgInfo, ctxCache };
}

function summaryOf(model) {
  let classDefinitions = 0;
  let varDefinitions = 0;
  let cssVarUsages = 0;
  for (const defs of model.classes.values()) classDefinitions += defs.length;
  for (const entry of model.vars.values()) {
    varDefinitions += entry.definitions.length;
    cssVarUsages += entry.cssUsages.length;
  }
  return {
    cssFiles: model.styles.length,
    classes: model.classes.size,
    classDefinitions,
    variables: model.vars.size,
    varDefinitions,
    cssVarUsages,
  };
}

function doFiles(model) {
  const counts = summaryOf(model);
  const dynamicSites = findDynamicSites(model.scanFiles, model.rgInfo, model.ctxCache);
  const matcher = model.rgInfo.available ? 'rg' : 'fallback';
  if (json) {
    console.log(JSON.stringify({
      cssFiles: model.styles,
      counts,
      scan: { scopes: SCAN_SCOPES.map((scope) => scope.label), files: model.scanFiles.length, matcher, rgVersion: model.rgInfo.version },
      dynamicSites,
      boundary: { literalOnly: true, note: BOUNDARY_NOTE },
    }, null, 2));
    return;
  }
  console.log('CSS 定义文件 (' + model.styles.length + '):');
  for (const style of model.styles) {
    console.log('  ' + style.file.padEnd(34) + ' 类定义 ' + String(style.classDefinitions).padStart(4) + '  变量定义 ' + String(style.varDefinitions).padStart(4) + '  CSS var() 引用 ' + String(style.cssVarUsages).padStart(4));
  }
  console.log('');
  console.log('合计: 类选择器 ' + counts.classes + ' 个（定义 ' + counts.classDefinitions + ' 处）；自定义属性 ' + counts.variables + ' 个（定义 ' + counts.varDefinitions + ' 处；CSS var() 引用 ' + counts.cssVarUsages + ' 处）');
  console.log('使用扫描范围: ' + SCAN_SCOPES.map((scope) => scope.label).join(' + ') + '（' + model.scanFiles.length + ' 文件）；字面匹配引擎: ' + (model.rgInfo.available ? model.rgInfo.version + ' (rg)' : '未找到 rg，已回退到 JS 字面扫描'));
  if (!model.rgInfo.available) console.log('提示: 未找到 rg；usages/search 的字面扫描已回退到 JS 字面扫描（安装 ripgrep 可恢复 rg 加速）。');
  console.log('');
  console.log('动态拼接边界线索 (' + dynamicSites.length + ' 条，字面匹配无法覆盖):');
  if (!dynamicSites.length) console.log('  (无)');
  const shownSites = dynamicSites.slice(0, showLimit);
  for (const site of shownSites) console.log('  ' + site.file + ':' + site.line + '  ' + site.text);
  if (dynamicSites.length > shownSites.length) console.log('  … 仅显示前 ' + shownSites.length + ' 条（共 ' + dynamicSites.length + '；--limit N 或 --all 查看全部）');
  console.log('');
  console.log(BOUNDARY_NOTE);
}

function formatDefinitionList(defs, model, max) {
  const shown = defs.slice(0, max);
  for (const def of shown) {
    const lines = model.lineCache.get(def.file) || [];
    console.log('  ' + def.file + ':' + def.line + '  ' + clip(lines[def.line - 1] || ''));
  }
  if (defs.length > shown.length) console.log('  … 仅显示前 ' + shown.length + ' 条（共 ' + defs.length + '；--limit N 或 --all 查看全部）');
}

function doSearch(model, keyword) {
  const kw = String(keyword || '').trim();
  if (!kw) fail('search 需要关键词（匹配类名或自定义属性名）');
  const lower = kw.toLowerCase();
  const norm = lower.startsWith('.') ? lower.slice(1) : lower;
  const classHits = [...model.classes.keys()].filter((name) => name.toLowerCase().includes(norm)).sort();
  const varHits = [...model.vars.keys()].filter((name) => name.toLowerCase().includes(norm)).sort();
  if (json) {
    console.log(JSON.stringify({
      keyword: kw,
      classes: classHits.map((name) => ({ name, definitions: model.classes.get(name) })),
      variables: varHits.map((name) => ({ name, definitions: model.vars.get(name).definitions })),
      matcher: model.rgInfo.available ? 'rg' : 'fallback',
      rgVersion: model.rgInfo.version,
      scan: { scopes: SCAN_SCOPES.map((scope) => scope.label), files: model.scanFiles.length },
    }, null, 2));
    return;
  }
  if (!model.rgInfo.available) {
    console.log('提示: 未找到 rg；本命令只查 CSS 定义，不依赖 rg；usages 的字面使用扫描会回退到 JS 字面扫描。');
    console.log('');
  }
  console.log('关键词: ' + kw);
  console.log('');
  console.log('类选择器 (' + classHits.length + '):');
  if (!classHits.length) console.log('  (无)');
  for (const name of classHits) console.log('  ' + name + '  (' + model.classes.get(name).length + ' 处定义)');
  console.log('');
  console.log('自定义属性 (' + varHits.length + '):');
  if (!varHits.length) console.log('  (无)');
  for (const name of varHits) console.log('  ' + name + '  (' + model.vars.get(name).definitions.length + ' 处定义)');
  console.log('');
  console.log('用 usages <类名或--变量> 查看定义与使用文件:行。');
}

function parseUsagesQuery(rawName) {
  let name = String(rawName || '').trim();
  if (!name) fail('usages 需要类名（如 gs-flat-row）或 --变量（如 --gs-flat-row-h）');
  if (name.startsWith('.')) name = name.slice(1);
  const isVar = name.startsWith('--');
  const body = isVar ? name.slice(2) : name;
  if (!/^[A-Za-z0-9_-]+$/.test(body)) fail('usages 参数只接受类名（如 gs-flat-row）或 --变量（如 --gs-flat-row-h）');
  return { name, isVar };
}

function resolveUsageDefinitions(model, name, isVar) {
  if (!isVar) return { definitions: model.classes.get(name) || [], cssUsages: [] };
  const entry = model.vars.get(name);
  return {
    definitions: entry ? entry.definitions : [],
    cssUsages: entry ? entry.cssUsages : [],
  };
}

function buildUsageRows(model, cssUsages, literal) {
  const cssRows = cssUsages.map((def) => {
    const lines = model.lineCache.get(def.file) || [];
    return { file: def.file, line: def.line, text: clip(lines[def.line - 1] || ''), via: 'css' };
  });
  const codeRows = literal.usages.map((usage) => ({ ...usage, via: 'literal' }));
  return [...cssRows, ...codeRows].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

function emitUsagesJson(name, isVar, definitions, usages, literal) {
  console.log(JSON.stringify({
    query: name,
    kind: isVar ? 'variable' : 'class',
    definitions,
    usages,
    counts: { definitions: definitions.length, usages: usages.length },
    matcher: literal.matcher,
    boundary: { literalOnly: true, note: BOUNDARY_NOTE },
  }, null, 2));
}

function printUsageDefinitions(model, name, isVar, definitions) {
  console.log(name + '  ' + (isVar ? 'CSS 自定义属性' : 'CSS 类选择器'));
  console.log('定义 (' + definitions.length + '):');
  if (!definitions.length) {
    console.log('  (未在 web/src/styles/*.css 找到定义；可能是动态拼接、内联样式或未定义)');
    return;
  }
  formatDefinitionList(definitions, model, showLimit);
}

function printUsageList(isVar, usages, matcher) {
  console.log('');
  const engine = matcher === 'rg' ? '本机 rg 字面匹配' : '未找到 rg，已回退到 JS 字面扫描';
  console.log('使用 (' + usages.length + '，' + (isVar ? 'CSS var() 引用 + ' : '') + engine + '；已排除注释与子串边界):');
  if (!usages.length) {
    console.log(isVar ? '  (无字面使用；可能仅在动态变量名/内联样式中使用，见下方边界)' : '  (无字面使用；可能由动态拼接产生，见下方边界)');
  }
  const shown = usages.slice(0, showLimit);
  for (const usage of shown) console.log('  ' + usage.file + ':' + usage.line + (usage.via === 'css' ? '  [css]' : '') + '  ' + clip(usage.text));
  if (usages.length > shown.length) console.log('  … 仅显示前 ' + shown.length + ' 条（共 ' + usages.length + '；--limit N 或 --all 查看全部）');
}

function maybePrintVarHint(model, name, isVar) {
  if (isVar || model.classes.has(name) || !model.vars.has('--' + name)) return;
  console.log('');
  console.log('提示: 未定义同名类；存在自定义属性 --' + name + '，请用 usages --' + name + ' 查询。');
}

function maybePrintUnusedHint(model, name, isVar, usages) {
  if (isVar || !model.classes.has(name) || usages.length) return;
  console.log('');
  console.log('提示: 该类有 CSS 定义但无源码字面使用；请核对是否由模板字符串/变量动态拼接。');
}

function printUsagesText(model, name, isVar, definitions, usages, matcher) {
  if (!model.rgInfo.available) {
    console.log('提示: 未找到 rg，字面使用扫描已回退到 JS 字面扫描（安装 ripgrep 可恢复 rg 加速）。');
    console.log('');
  }
  printUsageDefinitions(model, name, isVar, definitions);
  printUsageList(isVar, usages, matcher);
  maybePrintVarHint(model, name, isVar);
  maybePrintUnusedHint(model, name, isVar, usages);
  console.log('');
  console.log(BOUNDARY_NOTE);
}

function doUsages(model, rawName) {
  const { name, isVar } = parseUsagesQuery(rawName);
  const { definitions, cssUsages } = resolveUsageDefinitions(model, name, isVar);
  const literal = collectLiteralUsages(name, model.scanFiles, model.rgInfo, model.ctxCache);
  const usages = buildUsageRows(model, cssUsages, literal);
  if (json) {
    emitUsagesJson(name, isVar, definitions, usages, literal);
    return;
  }
  printUsagesText(model, name, isVar, definitions, usages, literal.matcher);
  if (!definitions.length && !usages.length) process.exitCode = 1;
}

function usage() {
  console.log('用法: node tools/graph/arch-index/css-map.mjs <command> [args] [--json] [--limit N] [--all]');
  console.log('命令:');
  console.log('  files                   列出扫描的 CSS 文件、类/变量计数、使用扫描范围与动态拼接边界线索');
  console.log('  search <关键词>         按关键词搜索类选择器与 --* 自定义属性定义');
  console.log('  usages <类名|--变量>    查看定义与使用文件:行（类名可带前导点；变量以 -- 开头）');
  console.log('  help                    显示本帮助');
  console.log('例: node tools/graph/arch-index/css-map.mjs files');
  console.log('    node tools/graph/arch-index/css-map.mjs search gs-flat');
  console.log('    node tools/graph/arch-index/css-map.mjs usages gs-flat-row');
  console.log('    node tools/graph/arch-index/css-map.mjs usages --gs-flat-row-h');
}

function main() {
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    usage();
    return;
  }
  if (!['files', 'search', 'usages'].includes(cmd)) fail('未知命令 ' + cmd + '；运行 node tools/graph/arch-index/css-map.mjs help');
  if (cmd === 'search' && !rest.join(' ').trim()) fail('search 需要关键词');
  if (cmd === 'usages' && !rest.join(' ').trim()) fail('usages 需要类名或 --变量');
  const model = buildModel();
  if (cmd === 'files') doFiles(model);
  else if (cmd === 'search') doSearch(model, rest.join(' '));
  else doUsages(model, rest.join(' '));
}

main();
