#!/usr/bin/env node
// 代码规模门禁：文件行数与生产函数长度，超限直接失败（无基线、无更新开关、无增长许可）。
//
// 阈值：
//   - 生产文件 1000 行：src/**/*.rs、build.rs、web/src/**/*.{ts,tsx,css}、assets/*.css
//   - 测试文件 1500 行：tests/**（不含 tests/fixtures/）
//   - 生产函数 150 行：Rust 非测试 fn（去注释/字符串后花括号配平）、
//     TS 函数/方法/箭头函数（TypeScript AST）；测试文件不做函数长度检查
//
// 超限只能拆分代码；本门禁不读取任何基线/豁免文件，也没有增长或更新开关。
//
// Usage:
//   node tests/check-code-standards.mjs
//   node tests/check-code-standards.mjs --help

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const ROOT = process.cwd();
const FILE_THRESHOLD = 1000;
const TEST_FILE_THRESHOLD = 1500;
const FUNCTION_THRESHOLD = 150;

const args = new Set(process.argv.slice(2));
const HELP = args.has('--help') || args.has('-h');
for (const arg of args) {
  if (!['--help', '-h'].includes(arg)) {
    console.error(`code standards: 未知参数 ${arg}（不支持基线/增长/更新开关）`);
    console.error('用法：node tests/check-code-standards.mjs [--help]');
    process.exit(2);
  }
}
if (HELP) {
  console.log('用法：node tests/check-code-standards.mjs [--help]');
  console.log('  检查超过阈值的文件/函数：超限直接失败；没有基线、更新或增长开关');
  console.log(`  阈值：生产文件 ${FILE_THRESHOLD} 行、测试文件 ${TEST_FILE_THRESHOLD} 行、生产函数 ${FUNCTION_THRESHOLD} 行`);
  process.exit(0);
}

function fail(message) {
  console.error(`code standards: ${message}`);
  process.exit(2);
}

function toPosix(path) {
  return path.replaceAll('\\', '/');
}

// 扫描 git 跟踪的当前工作区文件，以及未跟踪但未被 .gitignore 排除的新文件，
// 这样新增的规范/测试在提交前也会被门禁检查；node_modules、target 与
// 明确忽略的临时产物不会进入结果。
function listTrackedFiles() {
  let out;
  try {
    out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    fail(`无法执行 git ls-files（请在仓库根目录运行）：${error.message}`);
  }
  return out
    .split('\0')
    .filter(Boolean)
    .map(toPosix)
    .filter((rel) => existsSync(join(ROOT, rel)))
    .sort();
}

const PRODUCTION_FILE = /^(?:src\/.*\.rs|build\.rs|web\/src\/.*\.(?:ts|tsx|css)|assets\/[^/]+\.css)$/;
const TEST_FILE = /^tests\/(?!fixtures\/)/;

function isProductionFile(rel) {
  return PRODUCTION_FILE.test(rel);
}

function isTestFile(rel) {
  return TEST_FILE.test(rel);
}

function countLines(text) {
  if (text.length === 0) return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

function lineOfIndex(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

// ---------------------------------------------------------------------------
// Rust：把注释/字符串/字符字面量抹成空格（保留换行），再做花括号配平。
// ---------------------------------------------------------------------------

function isIdentChar(ch) {
  return ch !== undefined && /[A-Za-z0-9_]/.test(ch);
}

function maskRust(text) {
  const out = text.split('');
  const length = text.length;
  const blank = (from, to) => {
    for (let k = from; k < to; k++) {
      if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
    }
  };
  let i = 0;
  while (i < length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') {
      let j = i + 2;
      while (j < length && text[j] !== '\n') j++;
      blank(i, j);
      i = j;
      continue;
    }
    if (ch === '/' && next === '*') {
      // Rust 的块注释可以嵌套。
      let j = i + 2;
      let depth = 1;
      while (j < length && depth > 0) {
        if (text[j] === '/' && text[j + 1] === '*') {
          depth++;
          j += 2;
        } else if (text[j] === '*' && text[j + 1] === '/') {
          depth--;
          j += 2;
        } else {
          j++;
        }
      }
      blank(i, j);
      i = j;
      continue;
    }
    if (!isIdentChar(text[i - 1])) {
      // 原始字符串：r"..."、r#"..."#、br#"..."#、cr#"..."#。
      let prefixEnd = i;
      if ((ch === 'b' || ch === 'c') && next === 'r') prefixEnd = i + 1;
      if (text[prefixEnd] === 'r') {
        let j = prefixEnd + 1;
        let hashes = 0;
        while (text[j] === '#') {
          hashes++;
          j++;
        }
        if (text[j] === '"') {
          const close = `"${'#'.repeat(hashes)}`;
          const end = text.indexOf(close, j + 1);
          const stop = end < 0 ? length : end + close.length;
          blank(i, stop);
          i = stop;
          continue;
        }
      }
      // 字节/C 字符串 b"..."、c"..."。
      if ((ch === 'b' || ch === 'c') && next === '"') {
        let j = i + 2;
        while (j < length) {
          if (text[j] === '\\') j += 2;
          else if (text[j] === '"') {
            j++;
            break;
          } else {
            j++;
          }
        }
        blank(i, j);
        i = j;
        continue;
      }
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < length) {
        if (text[j] === '\\') j += 2;
        else if (text[j] === '"') {
          j++;
          break;
        } else {
          j++;
        }
      }
      blank(i, j);
      i = j;
      continue;
    }
    if (ch === "'") {
      // 区分字符字面量和生命周期；只有前者需要抹掉（'}' 之类会干扰配平）。
      let j = i + 1;
      if (text[j] === '\\') {
        j += 2;
        while (j < length && text[j] !== "'" && text[j] !== '\n') j++;
        if (text[j] === "'") {
          blank(i, j + 1);
          i = j + 1;
          continue;
        }
      } else {
        const cp = text.codePointAt(j);
        if (cp !== undefined) {
          const width = cp > 0xffff ? 2 : 1;
          if (text[j + width] === "'") {
            blank(i, j + width + 1);
            i = j + width + 1;
            continue;
          }
        }
      }
      i++;
      continue;
    }
    i++;
  }
  return out.join('');
}

function matchBrace(masked, open) {
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    if (masked[i] === '{') depth++;
    else if (masked[i] === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// 找到被 #[cfg(test)] 或 #[test]/#[tokio::test] 装饰的整个条目（mod 块或函数体）的区间。
function rustTestRanges(masked) {
  const ranges = [];
  const collect = (pattern) => {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(masked))) {
      let j = match.index + match[0].length;
      for (;;) {
        while (j < masked.length && /\s/.test(masked[j])) j++;
        if (masked[j] === '#' && masked[j + 1] === '[') {
          let depth = 0;
          let k = j + 1;
          for (; k < masked.length; k++) {
            if (masked[k] === '[') depth++;
            else if (masked[k] === ']') {
              depth--;
              if (depth === 0) break;
            }
          }
          j = k + 1;
          continue;
        }
        break;
      }
      let depth = 0;
      let end = -1;
      for (let k = j; k < masked.length; k++) {
        const ch = masked[k];
        if (ch === '(' || ch === '[') depth++;
        else if (ch === ')' || ch === ']') depth--;
        else if (depth <= 0 && ch === ';') {
          end = k;
          break;
        } else if (depth <= 0 && ch === '{') {
          end = matchBrace(masked, k);
          break;
        }
      }
      if (end >= 0) ranges.push([match.index, end]);
    }
  };
  collect(/#\[\s*cfg\s*\([^\]\n]*\btest\b[^\]\n]*\)\s*\]/g);
  collect(/#\[\s*(?:[A-Za-z_][A-Za-z0-9_]*::)*test\s*(?:\([^)]*\))?\s*\]/g);
  return ranges;
}

function mergeRanges(ranges) {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1] + 1) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}

function inRanges(ranges, position) {
  for (const [start, end] of ranges) {
    if (position < start) return false;
    if (position <= end) return true;
  }
  return false;
}

// 从 `impl ... {` 头里取出被实现的类型名，让同名方法（如多个 new）能区分开。
function implTypeName(header) {
  let text = header.replace(/\s+/g, ' ').trim();
  const whereAt = text.indexOf(' where ');
  if (whereAt >= 0) text = text.slice(0, whereAt);
  if (text.startsWith('<')) {
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '<') depth++;
      else if (text[i] === '>') {
        depth--;
        if (depth === 0) {
          text = text.slice(i + 1).trim();
          break;
        }
      }
    }
  }
  const forAt = text.lastIndexOf(' for ');
  let target = forAt >= 0 ? text.slice(forAt + 5) : text;
  target = target.trim();
  const angleAt = target.indexOf('<');
  if (angleAt >= 0) target = target.slice(0, angleAt).trim();
  const segments = target.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
  return segments.join('::') || null;
}

function rustImplScopes(masked) {
  const scopes = [];
  const pattern = /^[ \t]*(?:pub(?:\([^)\n]*\))?\s+)?(?:unsafe\s+)?impl\b/gm;
  let match;
  while ((match = pattern.exec(masked))) {
    const implAt = masked.indexOf('impl', match.index);
    let open = -1;
    let parens = 0;
    let brackets = 0;
    for (let k = implAt + 4; k < masked.length; k++) {
      const ch = masked[k];
      if (ch === '(') parens++;
      else if (ch === ')') parens--;
      else if (ch === '[') brackets++;
      else if (ch === ']') brackets--;
      else if (parens === 0 && brackets === 0 && ch === '{') {
        open = k;
        break;
      } else if (parens === 0 && brackets === 0 && ch === ';') break;
    }
    if (open < 0) continue;
    const close = matchBrace(masked, open);
    if (close < 0) continue;
    scopes.push({
      start: match.index,
      end: close,
      typeName: implTypeName(masked.slice(implAt + 4, open)),
    });
  }
  return scopes;
}

function scanRustFunctions(rel, text) {
  const masked = maskRust(text);
  const excluded = mergeRanges(rustTestRanges(masked));
  const impls = rustImplScopes(masked);
  const functions = [];
  const pattern = /\bfn\s+([A-Za-z_][A-Za-z0-9_]*)/g;
  let match;
  while ((match = pattern.exec(masked))) {
    if (inRanges(excluded, match.index)) continue;
    // 找函数体的 `{`；trait 里没有函数体的声明在顶层 `;` 处结束，跳过。
    let parens = 0;
    let brackets = 0;
    let angles = 0;
    let open = -1;
    for (let k = match.index + match[0].length; k < masked.length; k++) {
      const ch = masked[k];
      if (ch === '(') parens++;
      else if (ch === ')') parens--;
      else if (ch === '[') brackets++;
      else if (ch === ']') brackets--;
      else if (ch === '<') angles++;
      else if (ch === '>' && masked[k - 1] !== '-') angles = Math.max(0, angles - 1);
      else if (parens === 0 && brackets === 0 && angles === 0) {
        if (ch === '{') open = k;
        if (ch === '{' || ch === ';') break;
      }
    }
    if (open < 0) continue;
    const close = matchBrace(masked, open);
    if (close < 0) continue;
    const startLine = lineOfIndex(text, match.index);
    const endLine = lineOfIndex(text, close);
    const impl = impls
      .filter((scope) => scope.start < match.index && match.index <= scope.end)
      .sort((a, b) => a.end - a.start - (b.end - b.start))[0];
    const name = match[1];
    functions.push({
      rel,
      baseName: impl && impl.typeName ? `${impl.typeName}::${name}` : name,
      startLine,
      endLine,
      lines: endLine - startLine + 1,
    });
  }
  return functions;
}

// ---------------------------------------------------------------------------
// TypeScript：用 web/ 里安装的 typescript 解析 AST，覆盖函数、方法、箭头函数与访问器。
// ---------------------------------------------------------------------------

function loadTypeScript() {
  try {
    const require = createRequire(join(ROOT, 'web/package.json'));
    return require('typescript');
  } catch (error) {
    fail(`找不到 web/node_modules/typescript；请先运行 npm --prefix web ci（${error.message}）`);
  }
}

function enclosingClassName(ts, node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isClassDeclaration(parent) || ts.isClassExpression(parent)) {
      return parent.name ? parent.name.text : null;
    }
  }
  return null;
}

function enclosingObjectName(ts, node, sourceFile) {
  let parent = node.parent;
  if (!parent || !ts.isObjectLiteralExpression(parent)) return null;
  for (let up = parent.parent; up; up = up.parent) {
    if (ts.isVariableDeclaration(up) || ts.isPropertyAssignment(up)) {
      return up.name.getText(sourceFile);
    }
    if (ts.isFunctionLike(up) || ts.isSourceFile(up) || ts.isClassLike(up)) return null;
  }
  return null;
}

function tsBaseName(ts, node, sourceFile) {
  const ownText = (name) => name.getText(sourceFile);
  if (ts.isConstructorDeclaration(node)) {
    const className = enclosingClassName(ts, node);
    return className ? `${className}.constructor` : 'constructor';
  }
  if (node.name) {
    if (
      ts.isMethodDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node)
    ) {
      const className = enclosingClassName(ts, node);
      if (className) return `${className}.${ownText(node.name)}`;
      const objectName = enclosingObjectName(ts, node, sourceFile);
      if (objectName) return `${objectName}.${ownText(node.name)}`;
    }
    return ownText(node.name);
  }
  const parent = node.parent;
  if (
    parent &&
    (ts.isVariableDeclaration(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isParameter(parent))
  ) {
    const owner = parent.name.getText(sourceFile);
    if (ts.isPropertyDeclaration(parent)) {
      const className = enclosingClassName(ts, node);
      if (className) return `${className}.${owner}`;
    }
    return owner;
  }
  if (
    parent &&
    ts.isBinaryExpression(parent) &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
  ) {
    return parent.left.getText(sourceFile);
  }
  return null;
}

function scanTsFunctions(ts, rel, text) {
  const sourceFile = ts.createSourceFile(
    rel,
    text,
    ts.ScriptTarget.Latest,
    true,
    rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const functions = [];

  function visit(node) {
    const isFunction =
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isConstructorDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node);
    if (isFunction && node.body) {
      const start = node.getStart(sourceFile);
      const end = node.getEnd();
      const startLine = sourceFile.getLineAndCharacterOfPosition(start).line + 1;
      const endLine = sourceFile.getLineAndCharacterOfPosition(end - 1).line + 1;
      const baseName = tsBaseName(ts, node, sourceFile) || `<anonymous@${startLine}>`;
      functions.push({
        rel,
        baseName,
        startLine,
        endLine,
        lines: endLine - startLine + 1,
      });
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return functions;
}

// ---------------------------------------------------------------------------
// 扫描与阈值比较
// ---------------------------------------------------------------------------

function buildCurrentState(ts) {
  const tracked = listTrackedFiles();
  const files = [];
  const productionFunctions = [];

  for (const rel of tracked) {
    const production = isProductionFile(rel);
    const test = isTestFile(rel);
    if (!production && !test) continue;
    let text;
    try {
      text = readFileSync(join(ROOT, rel), 'utf8');
    } catch (error) {
      fail(`读取 ${rel} 失败：${error.message}`);
    }
    files.push({
      rel,
      lines: countLines(text),
      threshold: test ? TEST_FILE_THRESHOLD : FILE_THRESHOLD,
      kind: test ? 'test' : 'production',
    });
    if (production && rel.endsWith('.rs')) {
      productionFunctions.push(...scanRustFunctions(rel, text));
    } else if (production && (rel.endsWith('.ts') || rel.endsWith('.tsx'))) {
      productionFunctions.push(...scanTsFunctions(ts, rel, text));
    }
  }

  const overFiles = {};
  for (const file of files) {
    if (file.lines > file.threshold) overFiles[file.rel] = file.lines;
  }

  // 只对超限函数建立键；同名且都超限时才加 #1/#2，普通同名函数不受影响。
  const overFunctions = productionFunctions.filter((fn) => fn.lines > FUNCTION_THRESHOLD);
  const groups = new Map();
  for (const fn of overFunctions) {
    const groupKey = `${fn.rel}::${fn.baseName}`;
    if (!groups.has(groupKey)) groups.set(groupKey, []);
    groups.get(groupKey).push(fn);
  }
  const functionEntries = [];
  for (const [groupKey, group] of groups) {
    group.sort((a, b) => a.startLine - b.startLine);
    group.forEach((fn, index) => {
      functionEntries.push({
        ...fn,
        key: group.length === 1 ? groupKey : `${groupKey}#${index + 1}`,
      });
    });
  }
  const overFunctionsByKey = {};
  for (const fn of functionEntries) overFunctionsByKey[fn.key] = fn.lines;

  functionEntries.sort((a, b) => compareKeys(a.key, b.key));
  return {
    files,
    productionFunctions,
    current: {
      files: sortObject(overFiles),
      functions: sortObject(overFunctionsByKey),
    },
    functionEntries,
  };
}

function compareKeys(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortObject(object) {
  return Object.fromEntries(Object.entries(object).sort(([a], [b]) => compareKeys(a, b)));
}

function checkAgainstThresholds(state) {
  const problems = [];
  for (const file of state.files) {
    if (file.lines > file.threshold) {
      problems.push(`[超限] ${file.rel}:1 文件 ${file.lines} 行 > 阈值 ${file.threshold} 行`);
    }
  }
  for (const fn of state.productionFunctions) {
    if (fn.lines > FUNCTION_THRESHOLD) {
      problems.push(`[超限] ${fn.rel}:${fn.startLine}-${fn.endLine} ${fn.baseName} 当前 ${fn.lines} 行 > 阈值 ${FUNCTION_THRESHOLD} 行`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

const ts = loadTypeScript();
const state = buildCurrentState(ts);
const problems = checkAgainstThresholds(state);
const overFiles = state.files.filter((file) => file.lines > file.threshold).length;
const overFunctions = state.productionFunctions.filter((fn) => fn.lines > FUNCTION_THRESHOLD).length;
if (problems.length > 0) {
  console.error(`code standards: ${problems.length} 个问题（阈值：生产文件 ${FILE_THRESHOLD} 行、测试文件 ${TEST_FILE_THRESHOLD} 行、生产函数 ${FUNCTION_THRESHOLD} 行）`);
  for (const problem of problems) console.error(`  ${problem}`);
  console.error('  超限必须拆分代码；本门禁没有基线/增长/更新开关。');
  process.exit(1);
}
console.log(
  `code standards: ok（生产文件${state.files.filter((f) => f.kind === 'production').length}个、` +
    `测试文件${state.files.filter((f) => f.kind === 'test').length}个、` +
    `生产函数${state.productionFunctions.length}个；` +
    `超限文件${overFiles}项、超限函数${overFunctions}项）`,
);
