/** Conservative shell write detection and git-commit detection. */

import path from 'node:path';
import os from 'node:os';
import { isInside } from './paths.js';

export const SHELL_NAMES = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
const WRAPPERS = new Set(['env', 'command', 'builtin', 'nohup', 'time', 'exec', 'sudo']);

function baseName(word) {
  const index = word.lastIndexOf('/');
  return index >= 0 ? word.slice(index + 1) : word;
}

/** Split a shell string into word/op/redir tokens, honoring quotes and backslashes. */
export function lexShell(input) {
  const tokens = [];
  let i = 0;
  let cur = null;
  const pushWord = () => {
    if (cur !== null) {
      tokens.push({ type: 'word', value: cur });
      cur = null;
    }
  };
  const addChar = (c) => { cur = (cur ?? '') + c; };
  while (i < input.length) {
    const c = input[i];
    if (c === '\\') {
      if (input[i + 1] === '\n') { i += 2; continue; }
      if (i + 1 < input.length) addChar(input[i + 1]);
      i += 2;
      continue;
    }
    if (c === "'") {
      if (cur === null) cur = '';
      let j = i + 1;
      while (j < input.length && input[j] !== "'") { cur += input[j]; j++; }
      i = j + 1;
      continue;
    }
    if (c === '"') {
      if (cur === null) cur = '';
      let j = i + 1;
      while (j < input.length && input[j] !== '"') {
        if (input[j] === '\\' && j + 1 < input.length) {
          const next = input[j + 1];
          if (next === '\n') { j += 2; continue; }
          if (next === '"' || next === '\\' || next === '$' || next === '`') { cur += next; j += 2; continue; }
        }
        cur += input[j];
        j++;
      }
      i = j + 1;
      continue;
    }
    if (c === '#' && cur === null) {
      while (i < input.length && input[i] !== '\n') i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') { pushWord(); i++; continue; }
    if (c === '\n') { pushWord(); tokens.push({ type: 'op', value: '\n' }); i++; continue; }
    if (c === '(' || c === ')') { pushWord(); tokens.push({ type: 'op', value: c }); i++; continue; }
    if (c === '>' || c === '<') {
      let fd = null;
      if (cur !== null && /^\d+$/.test(cur)) { fd = cur; cur = null; } else { pushWord(); }
      const rest = input.slice(i);
      let op;
      if (rest.startsWith('<<<')) op = '<<<';
      else if (rest.startsWith('<<-')) op = '<<-';
      else if (rest.startsWith('<<')) op = '<<';
      else if (rest.startsWith('>>')) op = '>>';
      else if (rest.startsWith('>|')) op = '>|';
      else if (rest.startsWith('>&')) op = '>&';
      else if (rest.startsWith('<>')) op = '<>';
      else if (rest.startsWith('<&')) op = '<&';
      else op = c;
      tokens.push({ type: 'redir', op, ...(fd !== null ? { fd } : {}) });
      i += op.length;
      continue;
    }
    if (c === '&' && input[i + 1] === '>') {
      pushWord();
      const rest = input.slice(i);
      const op = rest.startsWith('&>>') ? '&>>' : '&>';
      tokens.push({ type: 'redir', op });
      i += op.length;
      continue;
    }
    if (c === '&') {
      pushWord();
      if (input[i + 1] === '&') { tokens.push({ type: 'op', value: '&&' }); i += 2; continue; }
      tokens.push({ type: 'op', value: '&' });
      i++;
      continue;
    }
    if (c === '|') {
      pushWord();
      if (input[i + 1] === '|') { tokens.push({ type: 'op', value: '||' }); i += 2; continue; }
      tokens.push({ type: 'op', value: '|' });
      i += input[i + 1] === '&' ? 2 : 1;
      continue;
    }
    if (c === ';') { pushWord(); tokens.push({ type: 'op', value: ';' }); i++; continue; }
    addChar(c);
    i++;
  }
  pushWord();
  return tokens;
}

function readHeredocQuoted(line, start, quote, prefix) {
  let j = start;
  let word = prefix;
  while (j < line.length) {
    const ch = line[j];
    if (ch === quote) return { word, next: j + 1 };
    if (ch === '\\' && quote === '"' && j + 1 < line.length) { word += line[j + 1]; j += 2; continue; }
    word += ch;
    j++;
  }
  return { word, next: j };
}

function skipHeredocPrefix(line, start) {
  let j = start;
  let stripTabs = false;
  if (line[j] === '-') { stripTabs = true; j++; }
  while (j < line.length && (line[j] === ' ' || line[j] === '\t')) j++;
  return { j, stripTabs };
}

function scanHeredocBody(line, start) {
  let j = start;
  let word = '';
  let quoted = false;
  while (j < line.length) {
    const ch = line[j];
    if (ch === "'" || ch === '"') {
      quoted = true;
      const parsed = readHeredocQuoted(line, j + 1, ch, word);
      word = parsed.word;
      j = parsed.next;
      continue;
    }
    if (ch === '\\' && j + 1 < line.length) { quoted = true; word += line[j + 1]; j += 2; continue; }
    if (!/[A-Za-z0-9_\-.]/.test(ch)) break;
    word += ch;
    j++;
  }
  return { word, quoted, next: j };
}

function scanHeredocWord(line, start) {
  const prefix = skipHeredocPrefix(line, start);
  const body = scanHeredocBody(line, prefix.j);
  if (body.word === '' || (!/^[A-Za-z_]/.test(body.word) && !body.quoted)) return undefined;
  return { word: body.word, stripTabs: prefix.stripTabs, next: body.next };
}

function heredocDelimiterAt(line, index) {
  if (line[index] !== '<' || line[index + 1] !== '<' || line[index + 2] === '<') return undefined;
  const prev = index > 0 ? line[index - 1] : '';
  if (prev === '$' || /\d/.test(prev)) return { next: index + 2 };
  const parsed = scanHeredocWord(line, index + 2);
  if (parsed === undefined) return { next: index + 1 };
  return { delimiter: { word: parsed.word, stripTabs: parsed.stripTabs }, next: parsed.next };
}

function heredocQuotedStep(line, index, quote) {
  const c = line[index];
  if (c === '\\' && quote === '"') return { next: index + 2, quote };
  if (c === quote) return { next: index + 1, quote: null };
  return { next: index + 1, quote };
}

function heredocStep(line, index, quote, result) {
  const c = line[index];
  if (quote !== null) return heredocQuotedStep(line, index, quote);
  if (c === '\\') return { next: index + 2, quote };
  if (c === "'" || c === '"') return { next: index + 1, quote: c };
  if (c === '#' && (index === 0 || /\s/.test(line[index - 1]))) return undefined;
  const found = heredocDelimiterAt(line, index);
  if (found === undefined) return { next: index + 1, quote };
  if (found.delimiter !== undefined) result.push(found.delimiter);
  return { next: found.next, quote };
}

function scanHeredocDelimiters(line) {
  const result = [];
  let index = 0;
  let quote = null;
  while (index < line.length) {
    const step = heredocStep(line, index, quote, result);
    if (step === undefined) break;
    index = step.next;
    quote = step.quote;
  }
  return result;
}
/** Remove heredoc bodies so their text is not parsed as commands. */
export function stripHeredocBodies(input) {
  const lines = input.split(/\r?\n/);
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    out.push(line);
    i++;
    for (const delimiter of scanHeredocDelimiters(line)) {
      while (i < lines.length) {
        const body = lines[i];
        i++;
        const candidate = delimiter.stripTabs ? body.replace(/^\t+/, '') : body;
        if (candidate === delimiter.word) break;
      }
    }
  }
  return out.join('\n');
}

export function shellWords(tokens) {
  // Simple commands with redirection operands removed; used for commit detection.
  const commands = [];
  let words = [];
  let i = 0;
  const flush = () => { if (words.length > 0) { commands.push(words); words = []; } };
  while (i < tokens.length) {
    const token = tokens[i];
    if (token.type === 'word') { words.push(token.value); i++; continue; }
    if (token.type === 'redir') {
      if (i + 1 < tokens.length && tokens[i + 1].type === 'word') i++;
      i++;
      continue;
    }
    flush();
    i++;
  }
  flush();
  return commands;
}

export function stripCommandPrefix(words) {
  let i = 0;
  while (i < words.length) {
    const word = words[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) { i++; continue; }
    const base = baseName(word);
    if (base === 'env') {
      i++;
      while (i < words.length) {
        const arg = words[i];
        if (arg === '--') { i++; break; }
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(arg)) { i++; continue; }
        if (arg === '-u' || arg === '--unset' || arg === '-C' || arg === '--chdir') { i += 2; continue; }
        if (arg.startsWith('-')) { i++; continue; }
        break;
      }
      continue;
    }
    if (base === 'sudo') {
      i++;
      while (i < words.length) {
        const arg = words[i];
        if (arg === '--') { i++; break; }
        if (['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-T', '-U', '-R'].includes(arg)) { i += 2; continue; }
        if (arg.startsWith('-')) { i++; continue; }
        break;
      }
      continue;
    }
    if (base === 'command' || base === 'builtin' || base === 'nohup' || base === 'time' || base === 'exec') {
      i++;
      while (i < words.length && words[i].startsWith('-')) {
        if (words[i] === '--') { i++; break; }
        i++;
      }
      continue;
    }
    break;
  }
  if (i >= words.length) return { command: undefined, args: [] };
  return { command: words[i], args: words.slice(i + 1) };
}

export function extractShellCommand(args) {
  let i = 0;
  while (i < args.length) {
    const arg = args[i];
    if (arg === '--') return undefined;
    if (arg === '-o' || arg === '+o' || arg === '-O' || arg === '+O') { i += 2; continue; }
    if (arg.startsWith('-') && !arg.startsWith('--') && arg.length > 1) {
      if (arg.includes('c')) return args[i + 1];
      i++;
      continue;
    }
    if (arg.startsWith('--')) { i++; continue; }
    return undefined;
  }
  return undefined;
}

function parseGitLeading(args, baseCwd, baseCwdUnknown, resolveDir) {
  let i = 0;
  let cwd = baseCwd;
  let cwdUnknown = baseCwdUnknown;
  const valueOptions = new Set(['-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source', '--exec-path']);
  while (i < args.length) {
    const word = args[i];
    if (word === '--') { i++; break; }
    if (!word.startsWith('-') || word === '-') break;
    if (word === '-C') {
      const dir = args[i + 1];
      if (dir === undefined) { cwdUnknown = true; i++; }
      else {
        if (resolveDir !== undefined) {
          const resolved = resolveDir(dir, cwd, cwdUnknown);
          if (resolved === undefined) cwdUnknown = true; else { cwd = resolved; cwdUnknown = false; }
        }
        i += 2;
      }
      continue;
    }
    if (word.startsWith('-C') && word.length > 2) {
      if (resolveDir !== undefined) {
        const resolved = resolveDir(word.slice(2), cwd, cwdUnknown);
        if (resolved === undefined) cwdUnknown = true; else { cwd = resolved; cwdUnknown = false; }
      }
      i++;
      continue;
    }
    if (valueOptions.has(word)) { i += 2; continue; }
    if (word.startsWith('--') && word.includes('=')) { i++; continue; }
    i++;
  }
  return { sub: args[i], rest: args.slice(i + 1), cwd, cwdUnknown };
}

function parseSimpleArgs(args, { shortValues = [], longValues = [] } = {}) {
  const shortSet = new Set(shortValues);
  const longSet = new Set(longValues);
  const positionals = [];
  let end = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (end) { positionals.push(arg); continue; }
    if (arg === '--') { end = true; continue; }
    if (arg === '-') { positionals.push(arg); continue; }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq < 0 && longSet.has(arg)) i++;
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      for (let j = 1; j < arg.length; j++) {
        if (shortSet.has(arg[j])) { if (j === arg.length - 1) i++; break; }
      }
      continue;
    }
    positionals.push(arg);
  }
  return positionals;
}

function parseCopyLike(args) {
  const positionals = [];
  let targetDir = null;
  let end = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (end) { positionals.push(arg); continue; }
    if (arg === '--') { end = true; continue; }
    if (arg === '-') { positionals.push(arg); continue; }
    if (arg.startsWith('--')) {
      if (arg === '--target-directory') { targetDir = args[++i] ?? null; continue; }
      if (arg.startsWith('--target-directory=')) { targetDir = arg.slice('--target-directory='.length); continue; }
      if (arg === '--suffix') { i++; continue; }
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      for (let j = 1; j < arg.length; j++) {
        if (arg[j] === 't') {
          if (j < arg.length - 1) targetDir = arg.slice(j + 1); else targetDir = args[++i] ?? null;
          break;
        }
        if (arg[j] === 'S') { if (j === arg.length - 1) i++; break; }
      }
      continue;
    }
    positionals.push(arg);
  }
  return { targetDir, positionals };
}

function parseSed(args) {
  let inPlace = false;
  let scriptProvided = false;
  const positionals = [];
  let end = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (end) { positionals.push(arg); continue; }
    if (arg === '--') { end = true; continue; }
    if (arg.startsWith('--')) {
      if (arg === '--in-place' || arg.startsWith('--in-place=')) { inPlace = true; continue; }
      if (arg === '--expression') { scriptProvided = true; i++; continue; }
      if (arg.startsWith('--expression=')) { scriptProvided = true; continue; }
      if (arg === '--file') { scriptProvided = true; i++; continue; }
      if (arg.startsWith('--file=')) { scriptProvided = true; continue; }
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      for (let j = 1; j < arg.length; j++) {
        const ch = arg[j];
        if (ch === 'i') {
          inPlace = true;
          if (j < arg.length - 1) break;
          if (i + 1 < args.length && args[i + 1] === '') i++;
          break;
        }
        if (ch === 'e' || ch === 'f') {
          scriptProvided = true;
          if (j === arg.length - 1) i++;
          break;
        }
      }
      continue;
    }
    positionals.push(arg);
  }
  if (!inPlace) return [];
  if (scriptProvided) return positionals;
  return positionals.slice(1);
}

function scanPerlFlags(flags) {
  let inPlace = false;
  let scriptProvided = false;
  let consumesNext = false;
  for (let j = 0; j < flags.length; j++) {
    const ch = flags[j];
    if (ch === 'i') { inPlace = true; continue; }
    if (ch === 'e' || ch === 'E') {
      scriptProvided = true;
      if (j === flags.length - 1) consumesNext = true;
      break;
    }
    if (ch === 'M' || ch === 'm' || ch === 'I') {
      if (j === flags.length - 1) consumesNext = true;
      break;
    }
    if (ch === '0') { while (j + 1 < flags.length && /[0-7]/.test(flags[j + 1])) j++; }
  }
  return { inPlace, scriptProvided, consumesNext };
}

function scanPerlArgs(args) {
  let inPlace = false;
  let scriptProvided = false;
  const positionals = [];
  let end = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (end) { positionals.push(arg); continue; }
    if (arg === '--') { end = true; continue; }
    if (arg.startsWith('--')) continue;
    if (arg.startsWith('-') && arg.length > 1) {
      const parsed = scanPerlFlags(arg.slice(1));
      inPlace = inPlace || parsed.inPlace;
      scriptProvided = scriptProvided || parsed.scriptProvided;
      if (parsed.consumesNext) i++;
      continue;
    }
    positionals.push(arg);
  }
  return { inPlace, scriptProvided, positionals };
}

function parsePerl(args) {
  const { inPlace, scriptProvided, positionals } = scanPerlArgs(args);
  if (!inPlace) return [];
  if (scriptProvided) return positionals;
  return positionals.slice(1);
}

function firstExpansionIndex(value) {
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '$' || c === '`' || c === '*' || c === '?' || c === '[' || c === ']') return i;
  }
  return -1;
}

function couldReachInside(root, prefix) {
  return isInside(root, prefix) || isInside(prefix, root);
}

function expandTilde(raw, ctx) {
  const value = String(raw);
  if (value === '~' || value.startsWith('~/')) return { ok: true, value: ctx.homeDir + value.slice(1) };
  if (value.startsWith('~')) return { ok: false, reason: `无法静态展开 ~user 路径：${raw}` };
  return { ok: true, value };
}

function classifyExpandedTarget(raw, value, cwd, cwdUnknown, ctx, baseIsUnknown) {
  const prefix = value.slice(0, firstExpansionIndex(value));
  if (path.isAbsolute(prefix)) {
    if (!couldReachInside(ctx.root, path.resolve(prefix))) return { kind: 'outside', path: value };
  } else if (cwdUnknown || baseIsUnknown || cwd === undefined) {
    return { kind: 'unknown', reason: `含变量或通配符且工作目录未知：${raw}` };
  } else if (!couldReachInside(ctx.root, path.resolve(cwd, prefix))) {
    return { kind: 'outside', path: value };
  }
  return { kind: 'unknown', reason: `目标路径含变量或通配符，无法安全判断：${raw}` };
}

function classifyLiteralTarget(raw, value, cwd, cwdUnknown, ctx, baseIsUnknown) {
  if (!path.isAbsolute(value) && (cwdUnknown || baseIsUnknown || cwd === undefined)) {
    return { kind: 'unknown', reason: `工作目录未知，无法解析相对路径：${raw}` };
  }
  const abs = path.isAbsolute(value) ? path.resolve(value) : path.resolve(cwd, value);
  if (isInside(ctx.root, abs)) return { kind: 'inside', path: abs };
  return { kind: 'outside', path: abs };
}

function classifyWriteTarget(raw, cwd, cwdUnknown, ctx, baseIsUnknown = false) {
  if (raw === undefined || raw === null || raw === '') return { kind: 'unknown', reason: '写入目标为空' };
  const expanded = expandTilde(raw, ctx);
  if (!expanded.ok) return { kind: 'unknown', reason: expanded.reason };
  if (firstExpansionIndex(expanded.value) >= 0) {
    return classifyExpandedTarget(raw, expanded.value, cwd, cwdUnknown, ctx, baseIsUnknown);
  }
  return classifyLiteralTarget(raw, expanded.value, cwd, cwdUnknown, ctx, baseIsUnknown);
}
function resolveStaticDir(raw, cwd, cwdUnknown, ctx) {
  if (typeof raw !== 'string' || raw === '') return undefined;
  if (firstExpansionIndex(raw) >= 0) return undefined;
  let value = raw;
  if (value === '~' || value.startsWith('~/')) value = ctx.homeDir + value.slice(1);
  else if (value.startsWith('~')) return undefined;
  if (!path.isAbsolute(value) && (cwdUnknown || !cwd)) return undefined;
  return path.isAbsolute(value) ? path.resolve(value) : path.resolve(cwd, value);
}

function addTarget(raw, cwd, cwdUnknown, ctx, baseIsUnknown = false) {
  const result = classifyWriteTarget(raw, cwd, cwdUnknown, ctx, baseIsUnknown);
  if (result.kind === 'inside') ctx.inside.set(result.path, String(raw));
  else if (result.kind === 'outside') ctx.outside.add(result.path ?? String(raw));
  else ctx.unknown.push(result.reason);
}

const GIT_WRITE_SUBCOMMANDS = new Set(['apply', 'checkout', 'restore', 'reset', 'switch', 'clean', 'stash', 'merge', 'rebase', 'pull', 'cherry-pick', 'revert', 'am', 'mv', 'rm', 'clone', 'init', 'worktree', 'submodule']);

function gitPathList(rest) {
  const positionals = [];
  let end = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (end) { positionals.push(arg); continue; }
    if (arg === '--') { end = true; continue; }
    if (arg.startsWith('-') && arg !== '-') {
      if (['--source', '-s'].includes(arg)) i++;
      continue;
    }
    positionals.push(arg);
  }
  return positionals;
}

const GIT_CLONE_VALUE_OPTIONS = new Set(['-b', '--branch', '--depth', '-o', '--origin', '--separate-git-dir', '-c', '--config', '--reference', '--template', '-j', '--jobs', '--filter', '--shallow-since', '--shallow-exclude', '--recurse-submodules']);
const GIT_INIT_VALUE_OPTIONS = new Set(['--template', '--separate-git-dir', '-b', '--initial-branch', '--object-format', '--ref-format']);

function analyzeGitCheckout(rest, add, unknown) {
  const dash = rest.indexOf('--');
  if (dash < 0) { unknown('git checkout 未使用 -- 限定路径，可能切换分支并改写工作区'); return; }
  const paths = rest.slice(dash + 1);
  if (paths.length === 0) { unknown('git checkout -- 缺少路径'); return; }
  for (const item of paths) add(item);
}

function analyzeGitRestore(rest, add, unknown) {
  const paths = gitPathList(rest);
  if (paths.length === 0) { unknown('git restore 缺少可判断的路径'); return; }
  for (const item of paths) add(item);
}

function analyzeGitReset(rest, add, unknown) {
  if (rest.some(arg => ['--hard', '--merge', '--keep'].includes(arg))) {
    unknown('git reset --hard/--merge/--keep 会改写整个工作区');
    return;
  }
  const dash = rest.indexOf('--');
  if (dash < 0) { unknown('git reset 未使用 -- 限定路径，无法静态判断是否改写工作区'); return; }
  const paths = rest.slice(dash + 1);
  if (paths.length === 0) { unknown('git reset -- 缺少路径'); return; }
  for (const item of paths) add(item);
}

function analyzeGitStash(rest, unknown) {
  const action = rest.find(arg => !arg.startsWith('-'));
  if (action === 'list' || action === 'show') return;
  unknown(`git stash ${action ?? ''} 可能改写工作区，目标无法静态判断`.replace(/\s+/g, ' '));
}

function analyzeGitPathListCommand(rest, add) {
  for (const item of gitPathList(rest)) add(item);
}

function gitClonePositionals(rest) {
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg.startsWith('-')) { if (GIT_CLONE_VALUE_OPTIONS.has(arg)) i++; continue; }
    positional.push(arg);
  }
  return positional;
}

function deriveGitCloneDest(source) {
  if (typeof source !== 'string' || source === '') return { error: 'git clone 缺少目标目录' };
  const name = source.replace(/\/+$/, '').split('/').pop()?.replace(/\.git$/, '') ?? '';
  if (name === '' || firstExpansionIndex(name) >= 0) return { error: 'git clone 目标目录无法静态确定' };
  return { dest: name };
}

function analyzeGitClone(rest, add, unknown) {
  const positional = gitClonePositionals(rest);
  if (positional.length >= 2) { add(positional[positional.length - 1]); return; }
  const derived = deriveGitCloneDest(positional[0]);
  if (derived.error !== undefined) { unknown(derived.error); return; }
  add(derived.dest);
}
function analyzeGitInit(rest, add) {
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg.startsWith('-')) { if (GIT_INIT_VALUE_OPTIONS.has(arg)) i++; continue; }
    positional.push(arg);
  }
  add(positional[0] ?? '.');
}

function analyzeGitWorktree(rest, unknown) {
  const action = rest.find(arg => !arg.startsWith('-'));
  if (action === undefined || action === 'list') return;
  unknown(`git worktree ${action} 会改写工作区，目标无法静态判断`);
}

function analyzeGitSubmodule(rest, unknown) {
  const action = rest.find(arg => !arg.startsWith('-'));
  if (action === 'status' || action === 'summary') return;
  unknown('git submodule 可能改写工作区，目标无法静态判断');
}

function gitUnknownHandler(sub) {
  return (rest, helpers) => helpers.unknown(`git ${sub} 会改写工作区，目标无法静态判断`);
}

const GIT_SUBCOMMAND_HANDLERS = new Map([
  ['apply', (rest, helpers) => helpers.unknown('git apply 的写入目标无法静态确定；请改用 apply_patch 写工具')],
  ['checkout', (rest, helpers) => analyzeGitCheckout(rest, helpers.add, helpers.unknown)],
  ['restore', (rest, helpers) => analyzeGitRestore(rest, helpers.add, helpers.unknown)],
  ['reset', (rest, helpers) => analyzeGitReset(rest, helpers.add, helpers.unknown)],
  ['switch', (rest, helpers) => helpers.cleanOnly('git switch')],
  ['clean', (rest, helpers) => helpers.unknown('git clean 会删除工作区文件，目标无法静态判断')],
  ['stash', (rest, helpers) => analyzeGitStash(rest, helpers.unknown)],
  ['merge', gitUnknownHandler('merge')],
  ['rebase', gitUnknownHandler('rebase')],
  ['pull', gitUnknownHandler('pull')],
  ['cherry-pick', (rest, helpers) => helpers.cleanOnly('git cherry-pick')],
  ['revert', gitUnknownHandler('revert')],
  ['am', gitUnknownHandler('am')],
  ['mv', (rest, helpers) => analyzeGitPathListCommand(rest, helpers.add)],
  ['rm', (rest, helpers) => analyzeGitPathListCommand(rest, helpers.add)],
  ['clone', (rest, helpers) => analyzeGitClone(rest, helpers.add, helpers.unknown)],
  ['init', (rest, helpers) => analyzeGitInit(rest, helpers.add)],
  ['worktree', (rest, helpers) => analyzeGitWorktree(rest, helpers.unknown)],
  ['submodule', (rest, helpers) => analyzeGitSubmodule(rest, helpers.unknown)],
]);

function analyzeGit(args, state, ctx) {
  const resolveDir = (raw, cwd, cwdUnknown) => resolveStaticDir(raw, cwd, cwdUnknown, ctx);
  const { sub, rest, cwd, cwdUnknown } = parseGitLeading(args, state.cwd, state.cwdUnknown, resolveDir);
  if (sub === undefined || !GIT_WRITE_SUBCOMMANDS.has(sub)) return;
  const handler = GIT_SUBCOMMAND_HANDLERS.get(sub);
  if (handler === undefined) return;
  const add = (raw, baseIsUnknown = false) => addTarget(raw, cwd, cwdUnknown, ctx, baseIsUnknown);
  handler(rest, {
    add,
    unknown: (reason) => ctx.unknown.push(reason),
    cleanOnly: (label) => ctx.cleanOnly.push(label),
  });
}

const WRITE_COMMANDS = new Set(['tee', 'cp', 'mv', 'rm', 'rmdir', 'unlink', 'mkdir', 'touch', 'ln', 'sed', 'perl', 'dd', 'patch', 'truncate', 'install']);

function analyzeShellOrEval(base, args, state, ctx, depth) {
  if (SHELL_NAMES.has(base)) {
    const nested = extractShellCommand(args);
    if (typeof nested === 'string' && nested !== '') analyzeShellText(nested, state.cwd, state.cwdUnknown, ctx, depth + 1);
    return true;
  }
  if (base === 'eval') {
    const nested = args.join(' ');
    if (nested !== '') analyzeShellText(nested, state.cwd, state.cwdUnknown, ctx, depth + 1);
    return true;
  }
  return false;
}

function analyzeXargs(args, ctx) {
  const nested = args.find(arg => !arg.startsWith('-'));
  if (nested !== undefined && WRITE_COMMANDS.has(baseName(nested))) ctx.unknown.push('xargs 调用的写命令无法静态确定目标路径');
}

function isFindExecMarker(arg) {
  return arg === '-exec' || arg === '-execdir' || arg === '-ok' || arg === '-okdir';
}

function findExecCommand(args, execIndex) {
  return args.slice(execIndex + 1).find(arg => !arg.startsWith('-') && arg !== ';' && arg !== '+');
}

function isFindWriteCommand(nested) {
  return nested !== undefined && (WRITE_COMMANDS.has(baseName(nested)) || baseName(nested) === 'git');
}

function analyzeFind(args, ctx) {
  if (args.includes('-delete')) ctx.unknown.push('find -delete 的删除目标无法静态确定');
  const execIndex = args.findIndex(isFindExecMarker);
  if (execIndex < 0) return;
  if (isFindWriteCommand(findExecCommand(args, execIndex))) ctx.unknown.push('find -exec 的写命令无法静态确定目标路径');
}
function analyzeCopyLike(base, args, add, ctx) {
  const { targetDir, positionals } = parseCopyLike(args);
  if (targetDir !== null) {
    add(targetDir);
    if (base === 'mv') for (const item of positionals) add(item);
    return;
  }
  if (positionals.length >= 2) {
    if (base === 'mv') for (const item of positionals) add(item);
    else add(positionals[positionals.length - 1]);
    return;
  }
  ctx.unknown.push(`${base} 缺少目标路径`);
}

function linkTargetInDir(item, targetDir, add, ctx) {
  const name = item.split('/').pop() ?? '';
  if (name === '' || firstExpansionIndex(item) >= 0) { ctx.unknown.push(`ln 目标无法静态确定：${item}`); return; }
  add(path.join(targetDir, name).split(path.sep).join('/'));
}

function analyzeLinkInDir(positionals, targetDir, add, ctx) {
  for (const item of positionals) linkTargetInDir(item, targetDir, add, ctx);
}

function analyzeLinkSingle(source, add, ctx) {
  const name = source.split('/').pop() ?? '';
  if (name === '' || firstExpansionIndex(source) >= 0) { ctx.unknown.push(`ln 目标无法静态确定：${source}`); return; }
  add(name);
}

function analyzeLink(args, add, ctx) {
  const { targetDir, positionals } = parseCopyLike(args);
  if (positionals.length === 0) { ctx.unknown.push('ln 缺少目标路径'); return; }
  if (targetDir !== null) { analyzeLinkInDir(positionals, targetDir, add, ctx); return; }
  if (positionals.length >= 2) { add(positionals[positionals.length - 1]); return; }
  analyzeLinkSingle(positionals[0], add, ctx);
}
function listTargetHandler(options) {
  return (args, add) => {
    for (const item of parseSimpleArgs(args, options)) add(item);
  };
}

function inPlaceHandler(parser) {
  return (args, add) => {
    for (const item of parser(args)) add(item);
  };
}

function teeHandler(args, add) {
  for (const item of parseSimpleArgs(args)) if (item !== '-') add(item);
}

function ddHandler(args, add) {
  for (const arg of args) {
    if (arg.startsWith('of=')) add(arg.slice(3));
  }
}

const COMMAND_HANDLERS = new Map([
  ['tee', (args, add) => teeHandler(args, add)],
  ['cp', (args, add, ctx) => analyzeCopyLike('cp', args, add, ctx)],
  ['mv', (args, add, ctx) => analyzeCopyLike('mv', args, add, ctx)],
  ['install', (args, add, ctx) => analyzeCopyLike('install', args, add, ctx)],
  ['rm', listTargetHandler()],
  ['rmdir', listTargetHandler()],
  ['unlink', listTargetHandler()],
  ['mkdir', listTargetHandler({ shortValues: ['m'], longValues: ['--mode'] })],
  ['touch', listTargetHandler({ shortValues: ['d', 'r', 't'], longValues: ['--date', '--reference'] })],
  ['truncate', listTargetHandler({ shortValues: ['s', 'r'], longValues: ['--size', '--reference'] })],
  ['ln', (args, add, ctx) => analyzeLink(args, add, ctx)],
  ['sed', inPlaceHandler(parseSed)],
  ['perl', inPlaceHandler(parsePerl)],
  ['dd', (args, add) => ddHandler(args, add)],
  ['patch', (args, add, ctx) => ctx.unknown.push('patch 命令的写入目标无法静态确定；请改用 apply_patch 写工具')],
  ['git', (args, add, ctx, state) => analyzeGit(args, state, ctx)],
]);

function analyzeCommand(words, state, ctx, depth) {
  const { command, args } = stripCommandPrefix(words);
  if (command === undefined) return;
  const base = baseName(command);
  if (analyzeShellOrEval(base, args, state, ctx, depth)) return;
  if (base === 'xargs') { analyzeXargs(args, ctx); return; }
  if (base === 'find') { analyzeFind(args, ctx); return; }
  const handler = COMMAND_HANDLERS.get(base);
  if (handler === undefined) return;
  const add = (raw) => addTarget(raw, state.cwd, state.cwdUnknown, ctx);
  handler(args, add, ctx, state);
}
function isCdCommand(words) {
  const { command, args } = stripCommandPrefix(words);
  if (command === undefined) return undefined;
  const base = baseName(command);
  if (base !== 'cd' && base !== 'pushd' && base !== 'popd') return undefined;
  return { base, args };
}

function updateDirectory(words, state, ctx) {
  const cd = isCdCommand(words);
  if (cd === undefined) return;
  if (cd.base === 'popd') { state.cwdUnknown = true; return; }
  const target = cd.args.find(arg => arg === '-' || !arg.startsWith('-'));
  if (target === undefined) { state.cwd = ctx.homeDir; state.cwdUnknown = false; return; }
  if (target === '-') { state.cwdUnknown = true; return; }
  const resolved = resolveStaticDir(target, state.cwd, state.cwdUnknown, ctx);
  if (resolved === undefined) { state.cwdUnknown = true; return; }
  state.cwd = resolved;
  state.cwdUnknown = false;
}

function processSegment(segment, state, ctx, depth) {
  // Redirections are opened before a `cd` in the same simple command runs.
  for (const raw of segment.writes) addTarget(raw, state.cwd, state.cwdUnknown, ctx);
  updateDirectory(segment.words, state, ctx);
  if (segment.words.length > 0) analyzeCommand(segment.words, state, ctx, depth);
}

function analyzeShellText(text, initialCwd, initialCwdUnknown, ctx, depth) {
  if (depth > 4) { ctx.unknown.push('嵌套 shell 层数过深，无法静态判断'); return; }
  const tokens = lexShell(stripHeredocBodies(text));
  const state = { cwd: initialCwd, cwdUnknown: initialCwdUnknown };
  const cwdStack = [];
  let segment = { words: [], writes: [] };
  const flush = () => {
    if (segment.words.length === 0 && segment.writes.length === 0) { segment = { words: [], writes: [] }; return; }
    const current = segment;
    segment = { words: [], writes: [] };
    processSegment(current, state, ctx, depth);
  };
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token.type === 'word') { segment.words.push(token.value); i++; continue; }
    if (token.type === 'redir') {
      let target;
      if (i + 1 < tokens.length && tokens[i + 1].type === 'word') { target = tokens[i + 1].value; i += 2; } else { i++; }
      const op = token.op;
      if (op === '<' || op === '<&' || op === '<<' || op === '<<-' || op === '<<<') continue;
      if (op === '>&') {
        if (target === undefined) { ctx.unknown.push('>& 缺少目标'); continue; }
        if (/^(\d+|-)$/.test(target)) continue;
        segment.writes.push(target);
        continue;
      }
      if (target === undefined) { ctx.unknown.push(`重定向 ${op} 缺少目标路径`); continue; }
      segment.writes.push(target);
      continue;
    }
    if (token.type === 'op') {
      if (token.value === '(') { flush(); cwdStack.push({ cwd: state.cwd, cwdUnknown: state.cwdUnknown }); i++; continue; }
      if (token.value === ')') {
        flush();
        const previous = cwdStack.pop();
        if (previous !== undefined) { state.cwd = previous.cwd; state.cwdUnknown = previous.cwdUnknown; }
        i++;
        continue;
      }
      flush();
      i++;
      continue;
    }
    i++;
  }
  flush();
}

/**
 * Analyze a bash command for writes to the workspace.
 * @param {string} command
 * @param {{ cwd: string, root?: string, cwdUnknown?: boolean, homeDir?: string, platform?: string }} options
 * @returns {{ inside: string[], unknown: string[], outside: string[], cleanOnly: string[] }}
 */
export function analyzeBashCommand(command, options) {
  const root = path.resolve(options.root ?? options.cwd ?? process.cwd());
  const cwd = path.resolve(options.cwd ?? root);
  const ctx = {
    root,
    homeDir: options.homeDir ?? os.homedir(),
    platform: options.platform ?? process.platform,
    inside: new Map(),
    unknown: [],
    outside: new Set(),
    cleanOnly: [],
  };
  if (typeof command === 'string' && command.trim() !== '') {
    analyzeShellText(command, cwd, options.cwdUnknown === true, ctx, 0);
  }
  return {
    inside: [...ctx.inside.keys()],
    unknown: [...new Set(ctx.unknown)],
    outside: [...ctx.outside],
    cleanOnly: [...new Set(ctx.cleanOnly)],
  };
}

function commandCommits(words, depth) {
  const { command, args } = stripCommandPrefix(words);
  if (command === undefined) return false;
  const base = baseName(command);
  if (SHELL_NAMES.has(base)) {
    const nested = extractShellCommand(args);
    return typeof nested === 'string' && nested !== '' ? textHasCommit(nested, depth + 1) : false;
  }
  if (base === 'eval') {
    const nested = args.join(' ');
    return nested !== '' ? textHasCommit(nested, depth + 1) : false;
  }
  if (base !== 'git') return false;
  const { sub, rest } = parseGitLeading(args, '', false, undefined);
  if (sub !== 'commit') return false;
  if (rest.includes('--dry-run') || rest.includes('--help') || rest.includes('-h')) return false;
  return true;
}

function textHasCommit(text, depth) {
  if (depth > 4) return false;
  const tokens = lexShell(stripHeredocBodies(text));
  const commands = shellWords(tokens);
  return commands.some(words => commandCommits(words, depth));
}

/** Whether a bash command contains a successful-looking `git commit` invocation. */
export function isCommitCommand(command) {
  return typeof command === 'string' && command.trim() !== '' && textHasCommit(command, 0);
}
