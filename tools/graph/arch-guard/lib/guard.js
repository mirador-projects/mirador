/** Pure arch-guard state machine: coverage, exemptions, write decisions, commit reset. */

import path from 'node:path';
import { normalizeConfig } from './config.js';
import { collectQueryTargets, displayPath, isCovered, isInside, isPatchToolName, normalizeQueryTarget, parseApplyPatch } from './paths.js';
import { collectRepowiseCliQueries } from './repowise-cli.js';
import { extractCliTargetsMap, extractMcpTargetsMap, resolveQueryTargets } from './repowise-result.js';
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

function workingTreeIsClean(runtime, root) {
  if (runtime === null || typeof runtime !== 'object' || typeof runtime.isWorkingTreeClean !== 'function') return false;
  try {
    return runtime.isWorkingTreeClean(root) === true;
  } catch {
    return false;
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
  const tools = config.queryTools.length > 0
    ? config.queryTools.join(' / ')
    : 'mcp__repowise__get_context / mcp__repowise__get_risk';
  return `${tools}（或命令行 repowise context <路径> / repowise risk --target <路径>，并加 --format json 或 --full；结果中不存在、被排除或未返回 targets 的路径不计覆盖）`;
}

function askHint(config) {
  return config.askTools.length > 0 ? config.askTools[0] : 'ask_user_question';
}

function parseDenyReason(config, message) {
  return `arch-guard: 无法解析本次写入目标，已拒绝（${message}）。请修正后重试；如果是被阻塞而无法修改，请调用 ${askHint(config)} 并在问题中说明阻塞原因。`;
}

function formatUncoveredTargets(root, uncovered) {
  const shown = uncovered.slice(0, 8).map(abs => displayPath(root, abs));
  const more = uncovered.length > 8 ? `（共 ${uncovered.length} 个路径）` : '';
  return `未被 repowise 查询覆盖的仓库路径：${shown.join('、')}${more}。`;
}

function formatUnknownTargets(unknown) {
  const shown = unknown.slice(0, 4);
  const more = unknown.length > 4 ? `（共 ${unknown.length} 项）` : '';
  return `无法安全判断写入目标：${shown.join('；')}${more}。`;
}

function cleanBlockedMessage(cleanBlocked) {
  return `工作树不干净时不允许 ${cleanBlocked.join(' / ')}：这类迁移只允许在工作树干净（无已暂存、未暂存或未跟踪改动）时执行；请先提交、暂存或清理工作树。`;
}

function coverageHint(config, hasCoverageIssues, hasCleanBlocked) {
  if (hasCoverageIssues) {
    return `请先调用 ${queryHint(config)} 查询这些路径后再写；如果被阻塞无法查询，请调用 ${askHint(config)} 并在问题中说明阻塞原因（例如 repowise 索引不可用）。bash 写入目标无法安全判断时，请改用 write / edit / apply_patch 写工具，或提问说明阻塞。`;
  }
  if (hasCleanBlocked) return `如无法清理工作树，请调用 ${askHint(config)} 并在问题中说明阻塞原因。`;
  return '';
}

function uncoveredReason(config, root, uncovered, unknown, cleanBlocked = []) {
  const parts = ['arch-guard: 写入被拦截。'];
  if (uncovered.length > 0) parts.push(formatUncoveredTargets(root, uncovered));
  if (unknown.length > 0) parts.push(formatUnknownTargets(unknown));
  if (cleanBlocked.length > 0) parts.push(cleanBlockedMessage(cleanBlocked));
  const hint = coverageHint(config, uncovered.length > 0 || unknown.length > 0, cleanBlocked.length > 0);
  if (hint !== '') parts.push(hint);
  return parts.join('');
}

function allowDecision(extra = {}) {
  return { allow: true, ...extra };
}

function denyDecision(reason, code, extra = {}) {
  return { allow: false, code, reason, ...extra };
}

function collectWriteToolTargets(exec, config, cwd, root) {
  const extracted = extractWritePaths(exec, config);
  if (extracted.error !== undefined) return { error: extracted.error };
  const inside = [];
  const unknown = [];
  for (const raw of extracted.paths) {
    if (typeof raw !== 'string' || raw.trim() === '') { unknown.push('写入路径为空'); continue; }
    const abs = path.resolve(cwd, raw);
    if (isInside(root, abs)) inside.push(abs);
  }
  return { inside, unknown };
}

function resolveBashDir(args, cwd) {
  const workdir = args.workdir;
  if (typeof workdir === 'string' && workdir.trim() !== '') {
    if (/[$`*?[\]]/.test(workdir) || workdir.startsWith('~')) {
      return { effectiveCwd: cwd, cwdUnknown: true };
    }
    return { effectiveCwd: path.resolve(cwd, workdir), cwdUnknown: false };
  }
  if (workdir !== undefined && workdir !== null) return { effectiveCwd: cwd, cwdUnknown: true };
  return { effectiveCwd: cwd, cwdUnknown: false };
}

function collectBashWriteTargets(exec, config, cwd, root, runtime) {
  const args = exec.arguments;
  const command = args !== null && typeof args === 'object' ? args.command : undefined;
  if (typeof command !== 'string' || command.trim() === '') return { error: 'bash 缺少 command' };
  const { effectiveCwd, cwdUnknown } = resolveBashDir(args, cwd);
  const analysis = analyzeBashCommand(command, {
    cwd: effectiveCwd,
    root,
    cwdUnknown,
    platform: runtime.platform,
    homeDir: runtime.homeDir,
  });
  return { inside: analysis.inside, unknown: analysis.unknown, cleanOnly: analysis.cleanOnly ?? [] };
}

function targetDecisionExtras(root, uncovered, unknown, cleanBlocked) {
  return {
    uncovered: uncovered.map(abs => displayPath(root, abs)),
    unknown: [...unknown],
    ...(cleanBlocked.length > 0 ? { cleanBlocked: [...cleanBlocked] } : {}),
  };
}

function gateTargets(state, config, runtime, root, inside, unknown, cleanOnly = []) {
  // HEAD is compared only when a gate is actually needed, so read-only bash stays cheap.
  refreshHead(state, config, runtime, root);
  if (state.exempt !== null) return allowDecision({ exempt: true });
  const uncovered = inside.filter(abs => !isCovered(state.covered, abs));
  const cleanBlocked = cleanOnly.length > 0 && !workingTreeIsClean(runtime, root) ? cleanOnly : [];
  const hasCoverageIssues = uncovered.length > 0 || unknown.length > 0;
  if (!hasCoverageIssues && cleanBlocked.length === 0) return allowDecision();
  const code = hasCoverageIssues ? 'ARCH_GUARD_UNCOVERED' : 'ARCH_GUARD_DIRTY_WORKTREE';
  return denyDecision(
    uncoveredReason(config, root, uncovered, unknown, cleanBlocked),
    code,
    targetDecisionExtras(root, uncovered, unknown, cleanBlocked),
  );
}

/**
 * Decide one pending tool call. Pure and synchronous so it can run inside ctx.tools.guard().
 * @param {any} exec tool execution (name, arguments, agent, ...)
 * @param {ReturnType<typeof createSessionState>} state
 * @param {unknown} configInput raw or normalized config
 * @param {{ cwd?: string, root?: string, platform?: string, homeDir?: string, readHead?: (root: string) => string | null | undefined, isWorkingTreeClean?: (root: string) => boolean | undefined }} runtime
 */
export function decide(exec, state, configInput, runtime = {}) {
  const config = normalizeConfig(configInput);
  const name = exec?.name;
  const isWriteTool = typeof name === 'string' && config.writeTools.includes(name);
  const isBashTool = typeof name === 'string' && config.bashTools.includes(name);
  if (!isWriteTool && !isBashTool) return allowDecision();

  const cwd = resolveCwd(exec, runtime);
  const root = resolveRoot(runtime, cwd);
  let targets;
  if (isWriteTool) {
    targets = collectWriteToolTargets(exec, config, cwd, root);
  } else {
    if (config.guardBash !== true) return allowDecision();
    targets = collectBashWriteTargets(exec, config, cwd, root, runtime);
  }
  if (targets.error !== undefined) {
    return denyDecision(parseDenyReason(config, targets.error), 'ARCH_GUARD_UNPARSEABLE');
  }
  const cleanOnly = targets.cleanOnly ?? [];
  if (targets.inside.length === 0 && targets.unknown.length === 0 && cleanOnly.length === 0) return allowDecision();
  return gateTargets(state, config, runtime, root, targets.inside, targets.unknown, cleanOnly);
}

function recordCoverage(state, config, runtime, root, rawTargets) {
  refreshHead(state, config, runtime, root);
  const added = [];
  for (const raw of rawTargets) {
    const abs = normalizeQueryTarget(raw, root);
    if (abs !== undefined) {
      state.covered.add(abs);
      added.push(abs);
    }
  }
  return added;
}

function handleQueryResult(args, result, state, config, runtime, root) {
  const rawTargets = collectQueryTargets(args, config);
  if (rawTargets.length === 0) return { action: 'none' };
  const targetsMap = extractMcpTargetsMap(result?.value);
  const { resolved, skipped } = resolveQueryTargets(rawTargets, targetsMap, root);
  const skippedRaw = skipped.map(item => item.raw);
  if (resolved.length === 0) return { action: 'none', skipped: skippedRaw };
  const added = recordCoverage(state, config, runtime, root, resolved.map(item => item.raw));
  if (added.length === 0) return { action: 'none' };
  return { action: 'recorded', added, skipped: skippedRaw };
}

function handleAskResult(args, state, config, runtime, root) {
  const keyword = findExemptionKeyword(args, config);
  if (keyword === undefined) return { action: 'none' };
  refreshHead(state, config, runtime, root);
  state.exempt = { keyword, questions: questionTexts(args) };
  return { action: 'exempted', keyword };
}

function resetAfterCommit(state, config, runtime, root) {
  resetSessionState(state, 'commit');
  if (config.resetOnHeadChange === true) state.lastHead = readHead(runtime, root);
  return { action: 'reset', reason: 'commit' };
}

function handleBashResult(args, result, state, config, runtime, root) {
  if (!bashCommandSucceeded(result)) return { action: 'none' };
  const command = args.command;
  if (typeof command !== 'string' || command.trim() === '') return { action: 'none' };
  if (config.resetOnCommit === true && isCommitCommand(command)) {
    return resetAfterCommit(state, config, runtime, root);
  }
  const rawTargets = collectRepowiseCliQueries(command);
  if (rawTargets.length === 0) return { action: 'none' };
  const targetsMap = extractCliTargetsMap(result?.value);
  const { resolved, skipped } = resolveQueryTargets(rawTargets, targetsMap, root);
  const skippedRaw = skipped.map(item => item.raw);
  if (resolved.length === 0) return { action: 'none', skipped: skippedRaw };
  const added = recordCoverage(state, config, runtime, root, resolved.map(item => item.raw));
  if (added.length === 0) return { action: 'none' };
  return { action: 'recorded', added, source: 'cli', skipped: skippedRaw };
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
  if (state === null || state === undefined) return { action: 'none' };
  const success = result !== null && result !== undefined && result.isError !== true;
  if (!success) return { action: 'none' };
  const name = exec?.name;
  if (typeof name !== 'string') return { action: 'none' };
  const args = exec?.arguments !== null && typeof exec?.arguments === 'object' ? exec.arguments : {};
  const cwd = resolveCwd(exec, runtime);
  const root = resolveRoot(runtime, cwd);
  if (config.queryTools.includes(name)) return handleQueryResult(args, result, state, config, runtime, root);
  if (config.askTools.includes(name)) return handleAskResult(args, state, config, runtime, root);
  if (config.bashTools.includes(name)) return handleBashResult(args, result, state, config, runtime, root);
  return { action: 'none' };
}
