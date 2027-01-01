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
function trimBlankPatchLines(lines) {
  let trimmed = lines;
  while (trimmed.length > 0 && trimmed[0].trim() === '') trimmed = trimmed.slice(1);
  while (trimmed.length > 0 && trimmed[trimmed.length - 1].trim() === '') trimmed = trimmed.slice(0, -1);
  return trimmed;
}

function isHeredocWrappedPatch(lines) {
  return lines.length >= 4
    && /^<<(['"]?)EOF\1$/.test(lines[0].trim())
    && lines[lines.length - 1].trim().endsWith('EOF');
}

function validatePatchEnvelope(lines) {
  if (lines.length < 2 || lines[0].trim() !== PATCH_BEGIN) {
    return { ok: false, error: "缺少 '*** Begin Patch'" };
  }
  if (lines[lines.length - 1].trim() !== PATCH_END) {
    return { ok: false, error: "缺少 '*** End Patch'" };
  }
  return { ok: true };
}

function preparePatchLines(input) {
  if (typeof input !== 'string') return { ok: false, error: 'apply_patch 缺少字符串 input' };
  let lines = trimBlankPatchLines(input.replace(/\r\n?/g, '\n').split('\n'));
  if (isHeredocWrappedPatch(lines)) lines = lines.slice(1, -1);
  const envelope = validatePatchEnvelope(lines);
  if (!envelope.ok) return envelope;
  return { ok: true, lines };
}
function patchHeaderTarget(kind, header, marker, lineNo, label) {
  const target = header.slice(marker.length).trim();
  if (target === '') return { error: `第 ${lineNo} 行 ${label} 缺少路径` };
  return { kind, target };
}

function parsePatchHeader(header, operation, lineNo) {
  if (header === PATCH_END) return { kind: 'end' };
  if (header.startsWith(PATCH_ADD)) return patchHeaderTarget('add', header, PATCH_ADD, lineNo, 'Add File');
  if (header.startsWith(PATCH_DELETE)) return patchHeaderTarget('delete', header, PATCH_DELETE, lineNo, 'Delete File');
  if (header.startsWith(PATCH_UPDATE)) return patchHeaderTarget('update', header, PATCH_UPDATE, lineNo, 'Update File');
  if (header.startsWith(PATCH_MOVE)) {
    if (operation !== 'update') return { error: `第 ${lineNo} 行 Move to 不在 Update File 中` };
    return patchHeaderTarget('move', header, PATCH_MOVE, lineNo, 'Move to');
  }
  return { kind: 'content' };
}

function validatePatchContent(line, operation, lineNo) {
  if (operation === 'add') {
    return line.startsWith('+') ? undefined : `第 ${lineNo} 行不是 Add File 的 '+' 内容`;
  }
  if (operation === 'update') {
    const first = line[0];
    if (line === '' || line === '@@' || line.startsWith('@@ ') || line === '*** End of File'
      || first === ' ' || first === '+' || first === '-') return undefined;
    return `第 ${lineNo} 行不是合法的 Update hunk 内容`;
  }
  if (operation === 'delete') {
    return line.trim() === '' ? undefined : `第 ${lineNo} 行不是 Delete File 之后允许的内容`;
  }
  return `第 ${lineNo} 行不是合法的 patch 操作头`;
}

/**
 * Extract every write target from a Codex-style apply_patch input, including
 * Add/Delete/Update headers and Update `*** Move to:` destination paths.
 * Mirrors the installed parser's header rules closely enough to be conservative.
 * @param {unknown} input
 * @returns {{ ok: true, paths: string[] } | { ok: false, error: string }}
 */
export function parseApplyPatch(input) {
  const prepared = preparePatchLines(input);
  if (!prepared.ok) return prepared;
  const { lines } = prepared;
  const paths = [];
  let operation = null;
  for (let index = 1; index < lines.length - 1; index++) {
    const line = lines[index];
    const header = operation === 'update' ? line.replace(/[ \t]+$/, '') : line.trim();
    const parsed = parsePatchHeader(header, operation, index + 1);
    if (parsed.error !== undefined) return { ok: false, error: parsed.error };
    if (parsed.kind === 'end') return { ok: false, error: `第 ${index + 1} 行提前出现 '*** End Patch'` };
    if (parsed.kind !== 'content') {
      paths.push(parsed.target);
      if (parsed.kind !== 'move') operation = parsed.kind;
      continue;
    }
    const contentError = validatePatchContent(line, operation, index + 1);
    if (contentError !== undefined) return { ok: false, error: contentError };
  }
  return { ok: true, paths };
}
