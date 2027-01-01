/** Recognize read-only `repowise context` / `repowise risk` CLI queries in bash commands. */

import { extractShellCommand, lexShell, SHELL_NAMES, shellWords, stripCommandPrefix, stripHeredocBodies } from './shell.js';

const CONTEXT_VALUE_OPTIONS = new Set(['--include', '--symptom', '--path', '--repo', '--format']);
const RISK_VALUE_OPTIONS = new Set([
  '--path',
  '--ext',
  '--baseline',
  '--exclude',
  '--target',
  '--changed-file',
  '--fail-above-percentile',
  '--format',
]);
const RISK_TARGET_OPTIONS = new Set(['--target', '--changed-file']);
const RISK_VALUE_SHORTS = new Set(['-x', '-t']);
const RISK_TARGET_SHORTS = new Set(['-t']);

function baseName(word) {
  const index = word.lastIndexOf('/');
  return index >= 0 ? word.slice(index + 1) : word;
}

function readLongOption(arg, args, index, spec) {
  const eq = arg.indexOf('=');
  const name = eq >= 0 ? arg.slice(0, eq) : arg;
  const inline = eq >= 0 ? arg.slice(eq + 1) : undefined;
  const takesValue = spec.valueLong.has(name);
  const value = inline !== undefined ? inline : (takesValue ? args[index + 1] : undefined);
  return {
    target: spec.targetLong.has(name) ? value : undefined,
    nextIndex: inline === undefined && takesValue ? index + 1 : index,
  };
}

function readShortOption(arg, args, index, spec) {
  const flag = arg.slice(0, 2);
  if (!spec.valueShort.has(flag)) return { nextIndex: index };
  const attached = arg.slice(2);
  const value = attached === '' ? args[index + 1] : attached;
  return {
    target: spec.targetShort.has(flag) ? value : undefined,
    nextIndex: attached === '' ? index + 1 : index,
  };
}

function scanOptionArgs(args, spec) {
  const positionals = [];
  const targets = [];
  let end = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (end) { positionals.push(arg); continue; }
    if (arg === '--') { end = true; continue; }
    if (arg === '-' || !arg.startsWith('-')) { positionals.push(arg); continue; }
    const parsed = arg.startsWith('--') ? readLongOption(arg, args, i, spec) : readShortOption(arg, args, i, spec);
    if (parsed.target !== undefined) targets.push(parsed.target);
    i = parsed.nextIndex;
  }
  return { positionals, targets };
}

function contextTargets(args) {
  return scanOptionArgs(args, {
    valueLong: CONTEXT_VALUE_OPTIONS,
    valueShort: new Set(),
    targetLong: new Set(),
    targetShort: new Set(),
  }).positionals;
}

function riskTargets(args) {
  return scanOptionArgs(args, {
    valueLong: RISK_VALUE_OPTIONS,
    valueShort: RISK_VALUE_SHORTS,
    targetLong: RISK_TARGET_OPTIONS,
    targetShort: RISK_TARGET_SHORTS,
  }).targets;
}

function parseRepowiseQuery(args) {
  if (args.length === 0) return [];
  if (args[0] === 'context') return contextTargets(args.slice(1));
  if (args[0] === 'risk') return riskTargets(args.slice(1));
  return [];
}

function collectNestedQueries(base, args, depth) {
  if (SHELL_NAMES.has(base)) {
    const nested = extractShellCommand(args);
    return typeof nested === 'string' && nested !== '' ? collectQueriesInText(nested, depth + 1) : [];
  }
  if (base === 'eval') {
    const nested = args.join(' ');
    return nested !== '' ? collectQueriesInText(nested, depth + 1) : [];
  }
  if (base === 'repowise' || base === 'repowise.exe') return parseRepowiseQuery(args);
  return [];
}

function collectQueriesInText(text, depth) {
  if (depth > 4) return [];
  const out = [];
  for (const words of shellWords(lexShell(stripHeredocBodies(text)))) {
    const { command, args } = stripCommandPrefix(words);
    if (command === undefined) continue;
    out.push(...collectNestedQueries(baseName(command), args, depth));
  }
  return out;
}

/**
 * Extract explicit file/module targets from successful `repowise context` and
 * `repowise risk --target/--changed-file` invocations in a bash command string.
 * @param {unknown} command
 * @returns {string[]}
 */
export function collectRepowiseCliQueries(command) {
  if (typeof command !== 'string' || command.trim() === '') return [];
  return [...new Set(collectQueriesInText(command, 0))];
}
