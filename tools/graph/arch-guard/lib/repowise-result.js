/** Verify which queried repowise targets actually resolved in a tool result payload. */

import { normalizeQueryTarget } from './paths.js';

/** Explicit refusals that still prove the graph was consulted about the path. */
const UNINDEXED_ERROR_PATTERNS = Object.freeze([
  /\bis excluded by exclude_patterns configuration\b/i,
  /\bis a private path\b.*\brepowise tools do not read\b/i,
]);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function targetsMapOfObject(value) {
  if (!isRecord(value)) return undefined;
  return isRecord(value.targets) ? value.targets : undefined;
}

function targetsMapOfEnvelope(value) {
  if (!isRecord(value)) return undefined;
  const direct = targetsMapOfObject(value);
  if (direct !== undefined) return direct;
  return isRecord(value.result) ? targetsMapOfObject(value.result) : undefined;
}

/** End index (exclusive) of one balanced JSON object/array starting at `start`, or -1. */
function findJsonValueEnd(text, start) {
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/**
 * Parse one JSON document, or a concatenation of JSON documents (e.g. two CLI
 * queries in one bash command). Returns [] when any non-whitespace text is not
 * valid JSON, so unverifiable output never records coverage.
 * @param {string} text
 * @returns {unknown[]}
 */
export function parseJsonPayloads(text) {
  const trimmed = String(text ?? '').trim();
  if (trimmed === '') return [];
  try {
    return [JSON.parse(trimmed)];
  } catch {
    // Fall through to a balanced scan of concatenated documents.
  }
  const values = [];
  let index = 0;
  while (index < trimmed.length) {
    while (index < trimmed.length && /\s/.test(trimmed[index])) index += 1;
    if (index >= trimmed.length) break;
    if (trimmed[index] !== '{' && trimmed[index] !== '[') return [];
    const end = findJsonValueEnd(trimmed, index);
    if (end < 0) return [];
    try {
      values.push(JSON.parse(trimmed.slice(index, end)));
    } catch {
      return [];
    }
    index = end;
  }
  return values;
}

function targetsMapOfPayloads(payloads) {
  let merged;
  for (const payload of payloads) {
    const map = targetsMapOfObject(payload);
    if (map === undefined) continue;
    merged = merged ?? {};
    Object.assign(merged, map);
  }
  return merged;
}

/**
 * Extract the `targets` map from a successful MCP/custom query tool result value.
 * Real DSH MCP results carry `structuredContent.result.targets` plus a JSON text
 * block; plain configured query tools may return `{ targets }` directly. Missing,
 * malformed or error-only payloads return undefined.
 * @param {unknown} value result.value from tools/result
 * @returns {Record<string, unknown> | undefined}
 */
export function extractMcpTargetsMap(value) {
  if (!isRecord(value)) return undefined;
  if (isRecord(value.structuredContent)) {
    const map = targetsMapOfEnvelope(value.structuredContent);
    if (map !== undefined) return map;
  }
  const direct = targetsMapOfEnvelope(value);
  if (direct !== undefined) return direct;
  if (Array.isArray(value.content)) {
    for (const block of value.content) {
      if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') {
        const map = targetsMapOfPayloads(parseJsonPayloads(block.text));
        if (map !== undefined) return map;
      }
    }
  }
  return undefined;
}

/**
 * Extract the `targets` map from a successful bash tool result value
 * (`value.stdout.text`). Truncated, missing or non-JSON output returns undefined.
 * @param {unknown} value result.value from tools/result
 * @returns {Record<string, unknown> | undefined}
 */
export function extractCliTargetsMap(value) {
  if (!isRecord(value)) return undefined;
  const stdout = value.stdout;
  const text = typeof stdout === 'string' ? stdout : (isRecord(stdout) && typeof stdout.text === 'string' ? stdout.text : undefined);
  if (text === undefined) return undefined;
  if (isRecord(stdout) && stdout.truncated === true) return undefined;
  return targetsMapOfPayloads(parseJsonPayloads(text));
}

/**
 * Classify one `targets[<requested>]` entry: resolved, explicitly unindexed
 * (excluded by configuration or a private path repowise refuses to read), or
 * unresolved (error / resolved:false / missing).
 * @param {unknown} entry
 * @returns {'resolved' | 'excluded' | 'private' | 'unresolved'}
 */
export function classifyTargetEntry(entry) {
  if (!isRecord(entry)) return 'unresolved';
  if (typeof entry.error === 'string' && entry.error !== '') {
    if (UNINDEXED_ERROR_PATTERNS.some((pattern) => pattern.test(entry.error))) {
      return /private path/i.test(entry.error) ? 'private' : 'excluded';
    }
    return 'unresolved';
  }
  if (entry.resolved === false) return 'unresolved';
  return 'resolved';
}

function lookupTargetEntry(targetsMap, raw, root) {
  if (!isRecord(targetsMap)) return undefined;
  if (Object.prototype.hasOwnProperty.call(targetsMap, raw)) return targetsMap[raw];
  const trimmed = raw.trim();
  if (trimmed !== raw && Object.prototype.hasOwnProperty.call(targetsMap, trimmed)) return targetsMap[trimmed];
  const abs = normalizeQueryTarget(raw, root);
  if (abs === undefined) return undefined;
  for (const [key, entry] of Object.entries(targetsMap)) {
    if (normalizeQueryTarget(key, root) === abs) return entry;
  }
  return undefined;
}

/**
 * Keep only requested targets that the result confirms as resolved or as
 * explicitly excluded/private. Non-path targets (`component:`, `change:`) are
 * ignored; missing, error-only or unresolved targets are reported as skipped.
 * @param {string[]} rawTargets
 * @param {Record<string, unknown> | undefined} targetsMap
 * @param {string} root
 * @returns {{ resolved: { raw: string, abs: string, state: string }[], skipped: { raw: string, abs: string, state: string }[] }}
 */
export function resolveQueryTargets(rawTargets, targetsMap, root) {
  const resolved = [];
  const skipped = [];
  if (!Array.isArray(rawTargets) || rawTargets.length === 0) return { resolved, skipped };
  for (const raw of rawTargets) {
    if (typeof raw !== 'string') continue;
    const abs = normalizeQueryTarget(raw, root);
    if (abs === undefined) continue;
    const state = classifyTargetEntry(lookupTargetEntry(targetsMap, raw, root));
    if (state === 'resolved' || state === 'excluded' || state === 'private') resolved.push({ raw, abs, state });
    else skipped.push({ raw, abs, state });
  }
  return { resolved, skipped };
}
