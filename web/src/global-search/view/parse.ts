// NDJSON search event parsing and hit-item validation.

import type { SearchEvent, SearchItem } from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Validate one hit item from the stream (line hit or name row). */
export function isSearchItem(value: unknown): value is SearchItem {
  if (!isRecord(value)) return false;
  const item = value;
  if (item.kind === 'line') {
    return (
      typeof item.path === 'string' &&
      typeof item.line === 'number' &&
      Number.isInteger(item.line) &&
      item.line >= 1 &&
      typeof item.text === 'string' &&
      typeof item.href === 'string' &&
      typeof item.locate === 'boolean'
    );
  }
  if (item.kind !== 'file' && item.kind !== 'dir') return false;
  if (typeof item.path !== 'string' || typeof item.href !== 'string' || typeof item.pathMatch !== 'boolean') {
    return false;
  }
  if (typeof item.lineCount !== 'number' || !Array.isArray(item.lines)) return false;
  // Directory hits are path-only: always path matches, never content lines.
  if (item.kind === 'dir' && (item.pathMatch !== true || item.lineCount !== 0 || item.lines.length !== 0)) {
    return false;
  }
  return true;
}

export function parseSearchEvent(line: string): SearchEvent {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    throw new Error('malformed search event');
  }
  if (!isRecord(raw) || typeof raw.type !== 'string') throw new Error('malformed search event');
  switch (raw.type) {
    case 'hit':
      if (!isSearchItem(raw.item)) throw new Error('malformed search hit');
      return { type: 'hit', item: raw.item };
    case 'progress':
      if (typeof raw.scannedFiles !== 'number' || !Number.isFinite(raw.scannedFiles) || raw.scannedFiles < 0) {
        throw new Error('malformed search progress');
      }
      return { type: 'progress', scannedFiles: raw.scannedFiles };
    case 'done':
      if (typeof raw.stop !== 'string' || typeof raw.scannedFiles !== 'number' || typeof raw.tookMs !== 'number') {
        throw new Error('malformed search done');
      }
      return { type: 'done', stop: raw.stop, scannedFiles: raw.scannedFiles, tookMs: raw.tookMs };
    case 'error':
      if (typeof raw.error !== 'string') throw new Error('malformed search error');
      return { type: 'error', error: raw.error };
    default:
      throw new Error('unknown search event');
  }
}
