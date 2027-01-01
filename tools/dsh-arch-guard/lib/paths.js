/** Path normalization, coverage matching, and apply_patch path extraction. */

import path from 'node:path';

/** Whether `abs` is equal to or below `root` (lexical, no symlink resolution). */
export function isInside(root, abs) {
  const relative = path.relative(root, abs);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

/** Absolute lexical path for a user- or model-supplied path. */
export function resolveAgainst(base, input) {
  return path.resolve(base, input);
}

/**
 * Convert one repowise query target into an absolute workspace path.
 * Handles `path::Symbol`, `module:`/`package:` prefixes, and skips
 * non-path targets (`component:`, `change:`) and paths outside the workspace.
 * @param {unknown} raw
 * @param {string} root
 * @returns {string | undefined}
 */
export function normalizeQueryTarget(raw, root) {
  if (typeof raw !== 'string') return undefined;
  let target = raw.trim();
  if (target === '') return undefined;
  if (target.startsWith('change:') || target.startsWith('component:')) return undefined;
  if (target.startsWith('module:') || target.startsWith('package:')) {
    target = target.slice(target.indexOf(':') + 1).trim();
  }
  const symbolIndex = target.indexOf('::');
  if (symbolIndex >= 0) target = target.slice(0, symbolIndex).trim();
  if (target === '') return undefined;
  const abs = path.resolve(root, target);
  return isInside(root, abs) ? abs : undefined;
}

/**
 * Collect all string targets from configured query argument keys.
 * @param {unknown} args
 * @param {{ queryArgumentKeys: string[] }} config
 * @returns {string[]}
 */
export function collectQueryTargets(args, config) {
  if (args === null || typeof args !== 'object') return [];
  const out = [];
  for (const key of config.queryArgumentKeys) {
    const value = args[key];
    if (typeof value === 'string') {
      if (value.trim() !== '') out.push(value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string' && item.trim() !== '') out.push(item);
      }
    }
  }
  return out;
}

/** Whether `abs` is covered by any exact or directory-prefix entry in the set. */
export function isCovered(covered, abs) {
  if (covered.has(abs)) return true;
  for (const entry of covered) {
    const prefix = entry.endsWith(path.sep) ? entry : entry + path.sep;
    if (abs.startsWith(prefix)) return true;
  }
  return false;
}

/** Human-readable workspace-relative path for denial reasons. */
export function displayPath(root, abs) {
  const relative = path.relative(root, abs);
  if (relative === '') return '.';
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return abs;
  return relative.split(path.sep).join('/');
}

const PATCH_BEGIN = '*** Begin Patch';
const PATCH_END = '*** End Patch';
const PATCH_ADD = '*** Add File: ';
const PATCH_DELETE = '*** Delete File: ';
const PATCH_UPDATE = '*** Update File: ';
const PATCH_MOVE = '*** Move to: ';

/** Whether a configured write tool uses the apply_patch grammar. */
export function isPatchToolName(name) {
  return typeof name === 'string' && /apply[_-]?patch/i.test(name);
}

/**
 * Extract every write target from a Codex-style apply_patch input, including
 * Add/Delete/Update headers and Update `*** Move to:` destination paths.
 * Mirrors the installed parser's header rules closely enough to be conservative.
 * @param {unknown} input
 * @returns {{ ok: true, paths: string[] } | { ok: false, error: string }}
 */
export function parseApplyPatch(input) {
  if (typeof input !== 'string') return { ok: false, error: 'apply_patch 缺少字符串 input' };
  let lines = input.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length > 0 && lines[0].trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  if (lines.length >= 4 && /^<<(['"]?)EOF\1$/.test(lines[0].trim()) && lines[lines.length - 1].trim().endsWith('EOF')) {
    lines = lines.slice(1, -1);
  }
  if (lines.length < 2 || lines[0].trim() !== PATCH_BEGIN) {
    return { ok: false, error: "缺少 '*** Begin Patch'" };
  }
  if (lines[lines.length - 1].trim() !== PATCH_END) {
    return { ok: false, error: "缺少 '*** End Patch'" };
  }
  const paths = [];
  let operation = null;
  for (let index = 1; index < lines.length - 1; index++) {
    const line = lines[index];
    const header = operation === 'update' ? line.replace(/[ \t]+$/, '') : line.trim();
    if (header === PATCH_END) {
      return { ok: false, error: `第 ${index + 1} 行提前出现 '*** End Patch'` };
    }
    if (header.startsWith(PATCH_ADD)) {
      const target = header.slice(PATCH_ADD.length).trim();
      if (target === '') return { ok: false, error: `第 ${index + 1} 行 Add File 缺少路径` };
      paths.push(target);
      operation = 'add';
      continue;
    }
    if (header.startsWith(PATCH_DELETE)) {
      const target = header.slice(PATCH_DELETE.length).trim();
      if (target === '') return { ok: false, error: `第 ${index + 1} 行 Delete File 缺少路径` };
      paths.push(target);
      operation = 'delete';
      continue;
    }
    if (header.startsWith(PATCH_UPDATE)) {
      const target = header.slice(PATCH_UPDATE.length).trim();
      if (target === '') return { ok: false, error: `第 ${index + 1} 行 Update File 缺少路径` };
      paths.push(target);
      operation = 'update';
      continue;
    }
    if (header.startsWith(PATCH_MOVE)) {
      if (operation !== 'update') return { ok: false, error: `第 ${index + 1} 行 Move to 不在 Update File 中` };
      const target = header.slice(PATCH_MOVE.length).trim();
      if (target === '') return { ok: false, error: `第 ${index + 1} 行 Move to 缺少路径` };
      paths.push(target);
      continue;
    }
    if (operation === 'add') {
      if (line.startsWith('+')) continue;
      return { ok: false, error: `第 ${index + 1} 行不是 Add File 的 '+' 内容` };
    }
    if (operation === 'update') {
      const first = line[0];
      if (line === '' || line === '@@' || line.startsWith('@@ ') || line === '*** End of File'
        || first === ' ' || first === '+' || first === '-') continue;
      return { ok: false, error: `第 ${index + 1} 行不是合法的 Update hunk 内容` };
    }
    if (operation === 'delete') {
      if (line.trim() === '') continue;
      return { ok: false, error: `第 ${index + 1} 行不是 Delete File 之后允许的内容` };
    }
    return { ok: false, error: `第 ${index + 1} 行不是合法的 patch 操作头` };
  }
  return { ok: true, paths };
}
