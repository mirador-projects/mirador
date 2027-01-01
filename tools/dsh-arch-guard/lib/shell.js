/** Conservative shell write detection and git-commit detection. */

import path from 'node:path';
import os from 'node:os';
import { isInside } from './paths.js';

const SHELL_NAMES = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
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

function heredocDelimiters(line) {
  const result = [];
  let i = 0;
  let quote = null;
  while (i < line.length) {
    const c = line[i];
    if (quote) {
      if (c === '\\' && quote === '"') { i += 2; continue; }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === '\\') { i += 2; continue; }
    if (c === "'" || c === '"') { quote = c; i++; continue; }
    if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) break;
    if (c === '<' && line[i + 1] === '<' && line[i + 2] !== '<') {
      const prev = i > 0 ? line[i - 1] : '';
      if (prev === '$' || /\d/.test(prev)) { i += 2; continue; }
      let j = i + 2;
      let stripTabs = false;
      if (line[j] === '-') { stripTabs = true; j++; }
      while (j < line.length && (line[j] === ' ' || line[j] === '\t')) j++;
      let word = '';
      let quoted = false;
      let q = null;
      while (j < line.length) {
        const ch = line[j];
        if (q) {
          if (ch === q) { q = null; j++; continue; }
          if (ch === '\\' && q === '"' && j + 1 < line.length) { word += line[j + 1]; j += 2; continue; }
          word += ch;
          j++;
          continue;
        }
        if (ch === "'" || ch === '"') { quoted = true; q = ch; j++; continue; }
        if (ch === '\\' && j + 1 < line.length) { quoted = true; word += line[j + 1]; j += 2; continue; }
        if (/[A-Za-z0-9_\-.]/.test(ch)) { word += ch; j++; continue; }
        break;
      }
      if (word !== '' && (/^[A-Za-z_]/.test(word) || quoted)) {
        result.push({ word, stripTabs });
        i = j;
        continue;
      }
    }
    i++;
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
    for (const delimiter of heredocDelimiters(line)) {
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

function shellWords(tokens) {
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

function stripCommandPrefix(words) {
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

function extractShellCommand(args) {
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

function parsePerl(args) {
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
      for (let j = 1; j < arg.length; j++) {
        const ch = arg[j];
        if (ch === 'i') { inPlace = true; continue; }
        if (ch === 'e' || ch === 'E') {
          scriptProvided = true;
          if (j === arg.length - 1) i++;
          break;
        }
        if (ch === 'M' || ch === 'm' || ch === 'I') {
          if (j === arg.length - 1) i++;
          break;
        }
        if (ch === '0') { while (j + 1 < arg.length && /[0-7]/.test(arg[j + 1])) j++; continue; }
      }
      continue;
    }
    positionals.push(arg);
  }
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

function classifyWriteTarget(raw, cwd, cwdUnknown, ctx, baseIsUnknown = false) {
  if (raw === undefined || raw === null || raw === '') return { kind: 'unknown', reason: '写入目标为空' };
  let value = String(raw);
  if (value === '~' || value.startsWith('~/')) value = ctx.homeDir + value.slice(1);
  else if (value.startsWith('~')) return { kind: 'unknown', reason: `无法静态展开 ~user 路径：${raw}` };
  const expansion = firstExpansionIndex(value);
  if (expansion >= 0) {
    const prefix = value.slice(0, expansion);
    if (path.isAbsolute(prefix)) {
      if (!couldReachInside(ctx.root, path.resolve(prefix))) return { kind: 'outside', path: value };
    } else if (cwdUnknown || baseIsUnknown || cwd === undefined) {
      return { kind: 'unknown', reason: `含变量或通配符且工作目录未知：${raw}` };
    } else if (!couldReachInside(ctx.root, path.resolve(cwd, prefix))) {
      return { kind: 'outside', path: value };
    }
    return { kind: 'unknown', reason: `目标路径含变量或通配符，无法安全判断：${raw}` };
  }
  if (!path.isAbsolute(value) && (cwdUnknown || baseIsUnknown || cwd === undefined)) {
    return { kind: 'unknown', reason: `工作目录未知，无法解析相对路径：${raw}` };
  }
  const abs = path.isAbsolute(value) ? path.resolve(value) : path.resolve(cwd, value);
  if (isInside(ctx.root, abs)) return { kind: 'inside', path: abs };
  return { kind: 'outside', path: abs };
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

function analyzeGit(args, state, ctx, depth) {
  const resolveDir = (raw, cwd, cwdUnknown) => resolveStaticDir(raw, cwd, cwdUnknown, ctx);
  const { sub, rest, cwd, cwdUnknown } = parseGitLeading(args, state.cwd, state.cwdUnknown, resolveDir);
  if (sub === undefined) return;
  if (!GIT_WRITE_SUBCOMMANDS.has(sub)) return;
  if (sub === 'commit' || sub === 'add' || sub === 'push' || sub === 'fetch') return;
  const unknown = (reason) => ctx.unknown.push(reason);
  const add = (raw, baseIsUnknown = false) => addTarget(raw, cwd, cwdUnknown, ctx, baseIsUnknown);
  const addAll = (list, baseIsUnknown = false) => { for (const item of list) add(item, baseIsUnknown); };
  if (sub === 'apply' || sub === 'switch') {
    unknown(sub === 'apply' ? 'git apply 的写入目标无法静态确定；请改用 apply_patch 写工具' : 'git switch 可能改写工作区，无法静态确定目标路径');
    return;
  }
  if (sub === 'checkout') {
    const dash = rest.indexOf('--');
    if (dash < 0) { unknown('git checkout 未使用 -- 限定路径，可能切换分支并改写工作区'); return; }
    const paths = rest.slice(dash + 1);
    if (paths.length === 0) { unknown('git checkout -- 缺少路径'); return; }
    addAll(paths);
    return;
  }
  if (sub === 'restore') {
    const paths = gitPathList(rest);
    if (paths.length === 0) { unknown('git restore 缺少可判断的路径'); return; }
    addAll(paths);
    return;
  }
  if (sub === 'reset') {
    if (rest.some(arg => ['--hard', '--merge', '--keep'].includes(arg))) { unknown('git reset --hard/--merge/--keep 会改写整个工作区'); return; }
    const dash = rest.indexOf('--');
    if (dash < 0) { unknown('git reset 未使用 -- 限定路径，无法静态判断是否改写工作区'); return; }
    const paths = rest.slice(dash + 1);
    if (paths.length === 0) { unknown('git reset -- 缺少路径'); return; }
    addAll(paths);
    return;
  }
  if (sub === 'clean') { unknown('git clean 会删除工作区文件，目标无法静态判断'); return; }
  if (sub === 'stash') {
    const action = rest.find(arg => !arg.startsWith('-'));
    if (action === 'list' || action === 'show') return;
    unknown(`git stash ${action ?? ''} 可能改写工作区，目标无法静态判断`.replace(/\s+/g, ' '));
    return;
  }
  if (sub === 'merge' || sub === 'rebase' || sub === 'pull' || sub === 'cherry-pick' || sub === 'revert' || sub === 'am') {
    unknown(`git ${sub} 会改写工作区，目标无法静态判断`);
    return;
  }
  if (sub === 'mv' || sub === 'rm') {
    const paths = gitPathList(rest);
    if (paths.length === 0) return;
    addAll(paths);
    return;
  }
  if (sub === 'clone') {
    const positional = [];
    const valueOpts = new Set(['-b', '--branch', '--depth', '-o', '--origin', '--separate-git-dir', '-c', '--config', '--reference', '--template', '-j', '--jobs', '--filter', '--shallow-since', '--shallow-exclude', '--recurse-submodules']);
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i];
      if (arg.startsWith('-')) { if (valueOpts.has(arg)) i++; continue; }
      positional.push(arg);
    }
    let dest;
    if (positional.length >= 2) dest = positional[positional.length - 1];
    else {
      const source = positional[0];
      if (typeof source !== 'string' || source === '') { unknown('git clone 缺少目标目录'); return; }
      const name = source.replace(/\/+$/, '').split('/').pop()?.replace(/\.git$/, '') ?? '';
      if (name === '' || firstExpansionIndex(name) >= 0) { unknown('git clone 目标目录无法静态确定'); return; }
      dest = name;
    }
    add(dest);
    return;
  }
  if (sub === 'init') {
    const positional = [];
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i];
      if (arg.startsWith('-')) { if (['--template', '--separate-git-dir', '-b', '--initial-branch', '--object-format', '--ref-format'].includes(arg)) i++; continue; }
      positional.push(arg);
    }
    add(positional[0] ?? '.');
    return;
  }
  if (sub === 'worktree') {
    const action = rest.find(arg => !arg.startsWith('-'));
    if (action === undefined || action === 'list') return;
    unknown(`git worktree ${action} 会改写工作区，目标无法静态判断`);
    return;
  }
  if (sub === 'submodule') {
    const action = rest.find(arg => !arg.startsWith('-'));
    if (action === 'status' || action === 'summary') return;
    unknown('git submodule 可能改写工作区，目标无法静态判断');
    return;
  }
}

const WRITE_COMMANDS = new Set(['tee', 'cp', 'mv', 'rm', 'rmdir', 'unlink', 'mkdir', 'touch', 'ln', 'sed', 'perl', 'dd', 'patch', 'truncate', 'install']);

function analyzeCommand(words, state, ctx, depth) {
  const { command, args } = stripCommandPrefix(words);
  if (command === undefined) return;
  const base = baseName(command);
  if (SHELL_NAMES.has(base)) {
    const nested = extractShellCommand(args);
    if (typeof nested === 'string' && nested !== '') analyzeShellText(nested, state.cwd, state.cwdUnknown, ctx, depth + 1);
    return;
  }
  if (base === 'eval') {
    const nested = args.join(' ');
    if (nested !== '') analyzeShellText(nested, state.cwd, state.cwdUnknown, ctx, depth + 1);
    return;
  }
  if (base === 'xargs') {
    const nested = args.find(arg => !arg.startsWith('-'));
    if (nested !== undefined && WRITE_COMMANDS.has(baseName(nested))) ctx.unknown.push('xargs 调用的写命令无法静态确定目标路径');
    return;
  }
  if (base === 'find') {
    if (args.includes('-delete')) ctx.unknown.push('find -delete 的删除目标无法静态确定');
    const execIndex = args.findIndex(arg => arg === '-exec' || arg === '-execdir' || arg === '-ok' || arg === '-okdir');
    if (execIndex >= 0) {
      const nested = args.slice(execIndex + 1).find(arg => !arg.startsWith('-') && arg !== ';' && arg !== '+');
      if (nested !== undefined && (WRITE_COMMANDS.has(baseName(nested)) || baseName(nested) === 'git')) {
        ctx.unknown.push('find -exec 的写命令无法静态确定目标路径');
      }
    }
    return;
  }
  const add = (raw) => addTarget(raw, state.cwd, state.cwdUnknown, ctx);
  if (base === 'tee') {
    for (const item of parseSimpleArgs(args)) if (item !== '-') add(item);
    return;
  }
  if (base === 'cp') {
    const { targetDir, positionals } = parseCopyLike(args);
    if (targetDir !== null) { add(targetDir); return; }
    if (positionals.length >= 2) { add(positionals[positionals.length - 1]); return; }
    ctx.unknown.push('cp 缺少目标路径');
    return;
  }
  if (base === 'mv') {
    const { targetDir, positionals } = parseCopyLike(args);
    if (targetDir !== null) { add(targetDir); for (const item of positionals) add(item); return; }
    if (positionals.length >= 2) { for (const item of positionals) add(item); return; }
    ctx.unknown.push('mv 缺少目标路径');
    return;
  }
  if (base === 'rm' || base === 'rmdir' || base === 'unlink') {
    for (const item of parseSimpleArgs(args)) add(item);
    return;
  }
  if (base === 'mkdir') {
    for (const item of parseSimpleArgs(args, { shortValues: ['m'], longValues: ['--mode'] })) add(item);
    return;
  }
  if (base === 'touch') {
    for (const item of parseSimpleArgs(args, { shortValues: ['d', 'r', 't'], longValues: ['--date', '--reference'] })) add(item);
    return;
  }
  if (base === 'truncate') {
    for (const item of parseSimpleArgs(args, { shortValues: ['s', 'r'], longValues: ['--size', '--reference'] })) add(item);
    return;
  }
  if (base === 'ln') {
    const { targetDir, positionals } = parseCopyLike(args);
    if (positionals.length === 0) { ctx.unknown.push('ln 缺少目标路径'); return; }
    if (targetDir !== null) {
      for (const item of positionals) {
        const name = item.split('/').pop() ?? '';
        if (name === '' || firstExpansionIndex(item) >= 0) { ctx.unknown.push(`ln 目标无法静态确定：${item}`); continue; }
        add(path.join(targetDir, name).split(path.sep).join('/'));
      }
      return;
    }
    if (positionals.length >= 2) { add(positionals[positionals.length - 1]); return; }
    const source = positionals[0];
    const name = source.split('/').pop() ?? '';
    if (name === '' || firstExpansionIndex(source) >= 0) ctx.unknown.push(`ln 目标无法静态确定：${source}`);
    else add(name);
    return;
  }
  if (base === 'sed') {
    for (const item of parseSed(args)) add(item);
    return;
  }
  if (base === 'perl') {
    for (const item of parsePerl(args)) add(item);
    return;
  }
  if (base === 'dd') {
    for (const arg of args) {
      if (arg.startsWith('of=')) add(arg.slice(3));
    }
    return;
  }
  if (base === 'patch') {
    ctx.unknown.push('patch 命令的写入目标无法静态确定；请改用 apply_patch 写工具');
    return;
  }
  if (base === 'install') {
    const { targetDir, positionals } = parseCopyLike(args);
    if (targetDir !== null) { add(targetDir); return; }
    if (positionals.length >= 2) { add(positionals[positionals.length - 1]); return; }
    ctx.unknown.push('install 缺少目标路径');
    return;
  }
  if (base === 'git') {
    analyzeGit(args, state, ctx, depth);
  }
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
 * @returns {{ inside: string[], unknown: string[], outside: string[] }}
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
  };
  if (typeof command === 'string' && command.trim() !== '') {
    analyzeShellText(command, cwd, options.cwdUnknown === true, ctx, 0);
  }
  return { inside: [...ctx.inside.keys()], unknown: [...new Set(ctx.unknown)], outside: [...ctx.outside] };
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
