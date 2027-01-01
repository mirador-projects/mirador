/** Pure arch-guard state machine: coverage, exemptions, write decisions, commit reset. */

import path from 'node:path';
import { normalizeConfig } from './config.js';
import { collectQueryTargets, displayPath, isCovered, isInside, isPatchToolName, normalizeQueryTarget, parseApplyPatch } from './paths.js';
import { analyzeBashCommand, isCommitCommand } from './shell.js';

/** Stable per-agent/session key; agentless calls share a single fallback bucket. */
export function sessionKey(exec) {
  const id = exec?.agent?.id ?? exec?.agent?.session?.id ?? exec?.agentId ?? exec?.sessionId;
  return typeof id === 'string' && id !== '' ? `agent:${id}` : 'global';
}

/** Fresh mutable state for one session/agent. */
export function createSessionState() {
  return {
    covered: new Set(),
    exempt: null,
    lastHead: undefined,
    resetCount: 0,
    lastResetReason: null,
  };
}

/** Clear coverage and exemption after a commit or a HEAD change. */
export function resetSessionState(state, reason) {
  state.covered.clear();
  state.exempt = null;
  state.resetCount += 1;
  state.lastResetReason = reason;
}

function resolveCwd(exec, runtime) {
  if (runtime !== null && typeof runtime === 'object' && typeof runtime.cwd === 'string' && runtime.cwd !== '') {
    return path.resolve(runtime.cwd);
  }
  const header = exec?.agent?.session?.header?.cwd;
  if (typeof header === 'string' && header !== '') return path.resolve(header);
  if (typeof exec?.workspaceRoot === 'string' && exec.workspaceRoot !== '') return path.resolve(exec.workspaceRoot);
  return process.cwd();
}

function resolveRoot(runtime, cwd) {
  if (runtime !== null && typeof runtime === 'object' && typeof runtime.root === 'string' && runtime.root !== '') {
    return path.resolve(runtime.root);
  }
  return cwd;
}

function readHead(runtime, root) {
  if (runtime === null || typeof runtime !== 'object' || typeof runtime.readHead !== 'function') return undefined;
  try {
    const value = runtime.readHead(root);
    if (value !== null && typeof value === 'object' && typeof value.then === 'function') return undefined;
    if (typeof value === 'string' && value !== '') return value;
    if (value === null) return null;
    return undefined;
  } catch {
    return undefined;
  }
}

function refreshHead(state, config, runtime, root) {
  if (config.resetOnHeadChange !== true) return false;
  const head = readHead(runtime, root);
  if (head === undefined) return false;
  if (state.lastHead === undefined) {
    state.lastHead = head;
    return false;
  }
  if (state.lastHead !== head) {
    resetSessionState(state, 'head-change');
    state.lastHead = head;
    return true;
  }
  return false;
}

function questionTexts(args) {
  if (args === null || typeof args !== 'object' || !Array.isArray(args.questions)) return [];
  const out = [];
  for (const question of args.questions) {
    if (question !== null && typeof question === 'object' && typeof question.question === 'string' && question.question.trim() !== '') {
      out.push(question.question);
    }
  }
  return out;
}

function findExemptionKeyword(args, config) {
  if (config.exemptionKeywords.length === 0) return undefined;
  const text = questionTexts(args).join('\n').toLowerCase();
  if (text === '') return undefined;
  for (const keyword of config.exemptionKeywords) {
    if (keyword !== '' && text.includes(keyword.toLowerCase())) return keyword;
  }
  return undefined;
}

function bashCommandSucceeded(result) {
  if (result === null || result === undefined || result.isError === true) return false;
  const value = result.value;
  if (value === undefined || value === null || typeof value !== 'object') return true;
  if (value.kind === 'foreground') {
    return value.exitCode === 0 && value.timedOut !== true && value.aborted !== true;
  }
  if (value.kind === 'background' || value.kind === 'promoted') return false;
  return true;
}

function extractWritePaths(exec, config) {
  const args = exec.arguments;
  if (args === null || typeof args !== 'object') return { error: '缺少工具参数' };
  if (isPatchToolName(exec.name)) {
    const input = typeof args.input === 'string' ? args.input : (typeof args.patch === 'string' ? args.patch : undefined);
    const parsed = parseApplyPatch(input);
    if (!parsed.ok) return { error: parsed.error };
    return { paths: [...new Set(parsed.paths)] };
  }
  const raw = typeof args.file_path === 'string' ? args.file_path : (typeof args.path === 'string' ? args.path : undefined);
  if (raw === undefined || raw.trim() === '') return { error: '缺少 file_path' };
  return { paths: [raw] };
}

function queryHint(config) {
  return config.queryTools.length > 0 ? config.queryTools.join(' / ') : 'mcp__repowise__get_context / mcp__repowise__get_risk';
}

function askHint(config) {
  return config.askTools.length > 0 ? config.askTools[0] : 'ask_user_question';
}

function parseDenyReason(config, message) {
  return `arch-guard: 无法解析本次写入目标，已拒绝（${message}）。请修正后重试；如果是被阻塞而无法修改，请调用 ${askHint(config)} 并在问题中说明阻塞原因。`;
}

function uncoveredReason(config, root, uncovered, unknown) {
  const parts = ['arch-guard: 写入被拦截。'];
  if (uncovered.length > 0) {
    const shown = uncovered.slice(0, 8).map(abs => displayPath(root, abs));
    const more = uncovered.length > 8 ? `（共 ${uncovered.length} 个路径）` : '';
    parts.push(`未被 repowise 查询覆盖的仓库路径：${shown.join('、')}${more}。`);
  }
  if (unknown.length > 0) {
    const shown = unknown.slice(0, 4);
    const more = unknown.length > 4 ? `（共 ${unknown.length} 项）` : '';
    parts.push(`无法安全判断写入目标：${shown.join('；')}${more}。`);
  }
  parts.push(`请先调用 ${queryHint(config)} 查询这些路径后再写；如果被阻塞无法查询，请调用 ${askHint(config)} 并在问题中说明阻塞原因（例如 repowise 索引不可用）。bash 写入目标无法安全判断时，请改用 write / edit / apply_patch 写工具，或提问说明阻塞。`);
  return parts.join('');
}

function allowDecision(extra = {}) {
  return { allow: true, ...extra };
}

function denyDecision(reason, code, extra = {}) {
  return { allow: false, code, reason, ...extra };
}

/**
 * Decide one pending tool call. Pure and synchronous so it can run inside ctx.tools.guard().
 * @param {any} exec tool execution (name, arguments, agent, ...)
 * @param {ReturnType<typeof createSessionState>} state
 * @param {unknown} configInput raw or normalized config
 * @param {{ cwd?: string, root?: string, platform?: string, homeDir?: string, readHead?: (root: string) => string | null | undefined }} runtime
 */
export function decide(exec, state, configInput, runtime = {}) {
  const config = normalizeConfig(configInput);
  const name = exec?.name;
  const isWriteTool = typeof name === 'string' && config.writeTools.includes(name);
  const isBashTool = typeof name === 'string' && config.bashTools.includes(name);
  if (!isWriteTool && !isBashTool) return allowDecision();

  const cwd = resolveCwd(exec, runtime);
  const root = resolveRoot(runtime, cwd);
  let inside = [];
  let unknown = [];

  if (isWriteTool) {
    const extracted = extractWritePaths(exec, config);
    if (extracted.error !== undefined) return denyDecision(parseDenyReason(config, extracted.error), 'ARCH_GUARD_UNPARSEABLE');
    for (const raw of extracted.paths) {
      if (typeof raw !== 'string' || raw.trim() === '') { unknown.push('写入路径为空'); continue; }
      const abs = path.resolve(cwd, raw);
      if (isInside(root, abs)) inside.push(abs);
    }
    if (inside.length === 0 && unknown.length === 0) return allowDecision();
  } else {
    if (config.guardBash !== true) return allowDecision();
    const args = exec.arguments;
    const command = args !== null && typeof args === 'object' ? args.command : undefined;
    if (typeof command !== 'string' || command.trim() === '') {
      return denyDecision(parseDenyReason(config, 'bash 缺少 command'), 'ARCH_GUARD_UNPARSEABLE');
    }
    let effectiveCwd = cwd;
    let cwdUnknown = false;
    const workdir = args.workdir;
    if (typeof workdir === 'string' && workdir.trim() !== '') {
      if (/[$`*?[\]]/.test(workdir) || workdir.startsWith('~')) {
        cwdUnknown = true;
      } else {
        effectiveCwd = path.resolve(cwd, workdir);
      }
    } else if (workdir !== undefined && workdir !== null) {
      cwdUnknown = true;
    }
    const analysis = analyzeBashCommand(command, { cwd: effectiveCwd, root, cwdUnknown, platform: runtime.platform, homeDir: runtime.homeDir });
    inside = analysis.inside;
    unknown = analysis.unknown;
    if (inside.length === 0 && unknown.length === 0) return allowDecision();
  }

  // HEAD is compared only when a gate is actually needed, so read-only bash stays cheap.
  refreshHead(state, config, runtime, root);
  if (state.exempt !== null) return allowDecision({ exempt: true });
  const uncovered = inside.filter(abs => !isCovered(state.covered, abs));
  if (uncovered.length === 0 && unknown.length === 0) return allowDecision();
  return denyDecision(uncoveredReason(config, root, uncovered, unknown), 'ARCH_GUARD_UNCOVERED', {
    uncovered: uncovered.map(abs => displayPath(root, abs)),
    unknown: [...unknown],
  });
}

/**
 * Observe a finalized tool result (tools/result). Records coverage, sets ask exemptions,
 * and resets state after a successful git commit. Never throws for malformed results.
 * @param {any} exec
 * @param {any} result
 * @param {ReturnType<typeof createSessionState>} state
 * @param {unknown} configInput
 * @param {Parameters<typeof decide>[3]} runtime
 */
export function handleToolResult(exec, result, state, configInput, runtime = {}) {
  const config = normalizeConfig(configInput);
  const name = exec?.name;
  const args = exec?.arguments !== null && typeof exec?.arguments === 'object' ? exec.arguments : {};
  const success = result !== null && result !== undefined && result.isError !== true;
  if (state === null || state === undefined) return { action: 'none' };
  const cwd = resolveCwd(exec, runtime);
  const root = resolveRoot(runtime, cwd);

  if (success && typeof name === 'string' && config.queryTools.includes(name)) {
    const rawTargets = collectQueryTargets(args, config);
    if (rawTargets.length === 0) return { action: 'none' };
    refreshHead(state, config, runtime, root);
    const added = [];
    for (const raw of rawTargets) {
      const abs = normalizeQueryTarget(raw, root);
      if (abs !== undefined) {
        state.covered.add(abs);
        added.push(abs);
      }
    }
    if (added.length === 0) return { action: 'none' };
    return { action: 'recorded', added };
  }

  if (success && typeof name === 'string' && config.askTools.includes(name)) {
    const keyword = findExemptionKeyword(args, config);
    if (keyword === undefined) return { action: 'none' };
    refreshHead(state, config, runtime, root);
    state.exempt = { keyword, questions: questionTexts(args) };
    return { action: 'exempted', keyword };
  }

  if (success && config.resetOnCommit === true && typeof name === 'string' && config.bashTools.includes(name)) {
    const command = args.command;
    if (typeof command === 'string' && isCommitCommand(command) && bashCommandSucceeded(result)) {
      resetSessionState(state, 'commit');
      if (config.resetOnHeadChange === true) state.lastHead = readHead(runtime, root);
      return { action: 'reset', reason: 'commit' };
    }
  }

  return { action: 'none' };
}
