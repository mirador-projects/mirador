/** Host entry for the arch-guard bundle: a monotonic write gate over DSH tools. */

import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { DEFAULT_CONFIG, createStandardConfigSchema, normalizeConfig } from './lib/config.js';
import {
  createSessionState,
  decide,
  handleToolResult,
  resetSessionState,
  sessionKey,
} from './lib/guard.js';

export { DEFAULT_CONFIG, createSessionState, decide, handleToolResult, normalizeConfig, resetSessionState, sessionKey };

export const name = 'arch-guard';
export const inject = ['tools'];

// Use the installation's native Schemastery schema when it is resolvable, so
// Config.listConfigs can introspect it. Plain Node tests fall back to an
// equivalent dependency-free Standard Schema validator.
let schemastery = null;
try {
  const loaded = await import('@deepseek-ai/schemastery');
  schemastery = loaded.default ?? loaded;
} catch {
  schemastery = null;
}

function buildConfigSchema() {
  if (schemastery === null || typeof schemastery.object !== 'function') return createStandardConfigSchema();
  try {
    return schemastery.object({
      queryTools: schemastery.array(schemastery.string()).default([...DEFAULT_CONFIG.queryTools]),
      queryArgumentKeys: schemastery.array(schemastery.string()).default([...DEFAULT_CONFIG.queryArgumentKeys]),
      writeTools: schemastery.array(schemastery.string()).default([...DEFAULT_CONFIG.writeTools]),
      bashTools: schemastery.array(schemastery.string()).default([...DEFAULT_CONFIG.bashTools]),
      askTools: schemastery.array(schemastery.string()).default([...DEFAULT_CONFIG.askTools]),
      exemptionKeywords: schemastery.array(schemastery.string()).default([...DEFAULT_CONFIG.exemptionKeywords]),
      guardBash: schemastery.boolean().default(DEFAULT_CONFIG.guardBash),
      resetOnCommit: schemastery.boolean().default(DEFAULT_CONFIG.resetOnCommit),
      resetOnHeadChange: schemastery.boolean().default(DEFAULT_CONFIG.resetOnHeadChange),
      gitCommand: schemastery.string().default(DEFAULT_CONFIG.gitCommand),
    });
  } catch {
    return createStandardConfigSchema();
  }
}

export const Config = buildConfigSchema();

function runGit(gitCommand, args, root) {
  try {
    const result = spawnSync(gitCommand, ['-C', root, ...args], {
      encoding: 'utf8',
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error) return { ok: false, status: null, stdout: '' };
    return { ok: result.status === 0, status: result.status, stdout: typeof result.stdout === 'string' ? result.stdout : '' };
  } catch {
    return { ok: false, status: null, stdout: '' };
  }
}

/** Synchronous clean-worktree probe: true only when git reports no staged, unstaged or untracked changes. */
function readWorkingTreeClean(root, gitCommand) {
  if (typeof root !== 'string' || root === '') return false;
  const probe = runGit(gitCommand, ['status', '--porcelain', '--untracked-files=normal'], root);
  return probe.ok && probe.stdout.trim() === '';
}

/** Synchronous HEAD probe: hash, null for a repo without commits, undefined when unavailable. */
function readGitHead(root, gitCommand) {
  if (typeof root !== 'string' || root === '') return undefined;
  const probe = runGit(gitCommand, ['rev-parse', '--verify', '--quiet', 'HEAD'], root);
  if (probe.ok) {
    const head = probe.stdout.trim();
    return head === '' ? undefined : head;
  }
  if (probe.status === 1 || probe.status === 128) {
    const repo = runGit(gitCommand, ['rev-parse', '--git-dir'], root);
    if (repo.ok) return null;
  }
  return undefined;
}

/**
 * Mount the guard. Registers a monotonic guard on ctx.tools and observes
 * finalized results; state lives per agent/session in this plugin instance and
 * resets only after a successful git commit or a HEAD change.
 * @param {any} ctx Cordis context
 * @param {unknown} rawConfig row config
 */
export function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig);
  const sessions = new Map();

  const stateFor = (exec) => {
    const key = sessionKey(exec);
    let state = sessions.get(key);
    if (state === undefined) {
      state = createSessionState();
      sessions.set(key, state);
    }
    return state;
  };

  const cwdFor = (exec) => {
    if (exec?.host !== undefined && exec.host !== null && typeof exec.host.cwd === 'string' && exec.host.cwd !== '') {
      return exec.host.cwd;
    }
    const workingDirectory = typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined;
    if (workingDirectory !== undefined && typeof workingDirectory.get === 'function' && exec?.agent?.session !== undefined) {
      try {
        const cwd = workingDirectory.get(exec.agent.session);
        if (typeof cwd === 'string' && cwd !== '') return cwd;
      } catch {
        // Fall through to the session header below.
      }
    }
    const headerCwd = exec?.agent?.session?.header?.cwd;
    return typeof headerCwd === 'string' && headerCwd !== '' ? headerCwd : undefined;
  };

  const runtimeFor = (exec) => {
    const cwd = cwdFor(exec);
    return {
      ...(typeof cwd === 'string' ? { cwd } : {}),
      platform: process.platform,
      homeDir: os.homedir(),
      readHead: (root) => readGitHead(root, config.gitCommand),
      isWorkingTreeClean: (root) => readWorkingTreeClean(root, config.gitCommand),
    };
  };

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => { sessions.clear(); }, 'arch-guard: clear session state');
  }

  ctx.tools.guard((exec) => {
    try {
      const decision = decide(exec, stateFor(exec), config, runtimeFor(exec));
      return decision.allow ? undefined : decision.reason;
    } catch (error) {
      // Fail closed: an internal guard failure must not silently allow a write.
      const message = error instanceof Error ? error.message : String(error);
      return `arch-guard: 守卫内部错误，已拒绝写入：${message}。请重试；若持续失败，请告知用户。`;
    }
  });

  ctx.on('tools/result', (exec, result) => {
    try {
      handleToolResult(exec, result, stateFor(exec), config, runtimeFor(exec));
    } catch (error) {
      try {
        const message = error instanceof Error ? error.message : String(error);
        ctx.logger?.warn?.(`arch-guard: tools/result observer failed: ${message}`);
      } catch {
        // Observer failures are contained by the tools pipeline as well.
      }
    }
  }, { global: true });
}
