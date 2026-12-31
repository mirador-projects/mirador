// Shared NDJSON parsing/validation and raw HTTP helpers for search integration tests.
//
// The search endpoint has exactly one response shape: application/x-ndjson with
// one JSON event per line (hit / progress / done / error). Content-scope hits
// are single matched physical lines (kind "line", full text, href, locate);
// name-scope hits are file/directory rows (kind file/dir, lineCount 0, lines []).
// Every helper validates the wire contract strictly (field sets, item shape,
// event order, terminal done/error, content walk/line order) so a legacy
// paginated field, a file-group hit or a malformed line cannot slip through,
// and returns the aggregated hits/progress/done for assertions.
import http from 'node:http';
import { rawRequest } from './_helpers.mjs';

export const NDJSON_TYPE = 'application/x-ndjson; charset=utf-8';
export const JSON_TYPE = 'application/json; charset=utf-8';

export const searchPath = (query, scope) => `/_search?__mirador=search&q=${encodeURIComponent(query)}${scope === undefined ? '' : `&scope=${encodeURIComponent(scope)}`}`;
export const rootSearchPath = (rootName, query, scope) => `/${encodeURIComponent(rootName)}/_search?__mirador=search&q=${encodeURIComponent(query)}${scope === undefined ? '' : `&scope=${encodeURIComponent(scope)}`}`;

const EVENT_FIELDS = {
  done: ['scannedFiles', 'stop', 'tookMs', 'type'],
  error: ['error', 'type'],
  hit: ['item', 'type'],
  progress: ['scannedFiles', 'type'],
};
const NAME_ITEM_FIELDS = ['href', 'kind', 'lineCount', 'lines', 'path', 'pathMatch'];
const LINE_ITEM_FIELDS = ['href', 'kind', 'line', 'locate', 'path', 'text'];

const fail = (label, message) => {
  throw new Error(`${label}: ${message}`);
};

function validatePath(label, path) {
  if (typeof path !== 'string' || path.length === 0) fail(label, 'hit path must be a non-empty string');
  if (path.includes('\\') || path.includes('\0')) fail(label, `hit path contains unsafe characters: ${path}`);
  if (path.startsWith('/') || path.endsWith('/')) fail(label, `hit path must be root-relative without edge slashes: ${path}`);
  for (const segment of path.split('/')) {
    if (!segment || segment === '.' || segment === '..') fail(label, `hit path has an unsafe segment: ${path}`);
  }
}

function validateNameItem(label, item, scope) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) fail(label, 'name hit item must be an object');
  if (JSON.stringify(Object.keys(item).sort()) !== JSON.stringify(NAME_ITEM_FIELDS)) {
    fail(label, `name hit item field set drifted: ${Object.keys(item).sort().join(',')}`);
  }
  if (item.kind !== 'file' && item.kind !== 'dir') fail(label, `name hit item kind must be file or dir: ${item.kind}`);
  validatePath(label, item.path);
  if (typeof item.href !== 'string' || !item.href.startsWith('/')) fail(label, `name hit item href must be root-absolute: ${item.href}`);
  if (typeof item.pathMatch !== 'boolean') fail(label, 'name hit item pathMatch must be boolean');
  if (item.pathMatch !== true) fail(label, `name-scope hit must be a path match: ${item.path}`);
  if (item.lineCount !== 0) fail(label, `name-scope hit lineCount must be 0: ${item.path}`);
  if (!Array.isArray(item.lines) || item.lines.length !== 0) fail(label, `name-scope hit lines must be []: ${item.path}`);
  if (item.kind === 'dir' && item.pathMatch !== true) fail(label, `directory hit must be path-only: ${item.path}`);
  if (scope === 'content') fail(label, `content-scope hit must be kind=line, got ${item.kind}: ${item.path}`);
}

function validateLineItem(label, item, scope) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) fail(label, 'line hit item must be an object');
  if (JSON.stringify(Object.keys(item).sort()) !== JSON.stringify(LINE_ITEM_FIELDS)) {
    fail(label, `line hit item field set drifted: ${Object.keys(item).sort().join(',')}`);
  }
  if (item.kind !== 'line') fail(label, `content hit item kind must be line: ${item.kind}`);
  if (scope === 'name') fail(label, `name-scope hit cannot be a line hit: ${item.path}`);
  validatePath(label, item.path);
  if (typeof item.line !== 'number' || !Number.isInteger(item.line) || item.line < 1) fail(label, `line hit line must be a positive integer: ${item.path}`);
  if (typeof item.text !== 'string') fail(label, `line hit text must be a string: ${item.path}`);
  if (typeof item.href !== 'string' || !item.href.startsWith('/')) fail(label, `line hit href must be root-absolute: ${item.href}`);
  if (typeof item.locate !== 'boolean') fail(label, `line hit locate must be boolean: ${item.path}`);
  if (item.locate) {
    if (!item.href.includes(`#L${item.line}`)) fail(label, `locatable line href must carry #L${item.line}: ${item.href}`);
  } else {
    if (item.href.includes('#') || item.href.includes('?')) fail(label, `non-locatable line href must be the ordinary file page URL: ${item.href}`);
  }
}

/**
 * Parse and strictly validate one NDJSON search body.
 *
 * Options:
 * - scope: 'name' | 'content' | null — validates the scope-specific hit shape
 *   (name: file/dir rows only; content: line rows only, contiguous per file and
 *   ascending line order within a file).
 * - expectDone: require a terminal done event (default true).
 * - allowError: permit a terminal error event (default true).
 */
export function parseNdjson(text, { label = 'ndjson', scope = null, expectDone = true, allowError = true } = {}) {
  if (typeof text !== 'string' || text.length === 0) fail(label, 'empty NDJSON body');
  if (!text.endsWith('\n')) fail(label, 'NDJSON body must end with a newline');
  const rawLines = text.slice(0, -1).split('\n');
  if (rawLines.some((line) => line.length === 0)) fail(label, 'NDJSON body contains a blank line');
  const events = [];
  let terminalIndex = -1;
  let previousProgress = 0;
  let done = null;
  let errorEvent = null;
  let currentPath = null;
  let previousLine = 0;
  const seenPaths = new Set();
  rawLines.forEach((line, index) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      fail(label, `line ${index + 1} is not JSON: ${line.slice(0, 120)}`);
    }
    if (!event || typeof event !== 'object' || Array.isArray(event)) fail(label, `line ${index + 1} is not a JSON object`);
    if (typeof event.type !== 'string' || !EVENT_FIELDS[event.type]) fail(label, `line ${index + 1} has unknown event type: ${event.type}`);
    if (JSON.stringify(Object.keys(event).sort()) !== JSON.stringify(EVENT_FIELDS[event.type])) {
      fail(label, `${event.type} event field set drifted: ${Object.keys(event).sort().join(',')}`);
    }
    if (terminalIndex >= 0) fail(label, `${event.type} event after terminal ${events[terminalIndex].type}`);
    switch (event.type) {
      case 'hit': {
        const kind = event.item && typeof event.item === 'object' ? event.item.kind : undefined;
        if (kind === 'line') {
          validateLineItem(label, event.item, scope);
          if (event.item.path !== currentPath) {
            if (seenPaths.has(event.item.path)) fail(label, `content hits for ${event.item.path} are not contiguous (walk order)`);
            seenPaths.add(event.item.path);
            currentPath = event.item.path;
            previousLine = 0;
          }
          if (event.item.line <= previousLine) fail(label, `content lines must ascend within ${event.item.path}: ${event.item.line}`);
          previousLine = event.item.line;
        } else {
          validateNameItem(label, event.item, scope);
        }
        break;
      }
      case 'progress':
        if (!Number.isInteger(event.scannedFiles) || event.scannedFiles < 0) fail(label, 'progress scannedFiles must be a non-negative integer');
        if (event.scannedFiles <= previousProgress) fail(label, `progress scannedFiles must strictly increase: ${event.scannedFiles}`);
        previousProgress = event.scannedFiles;
        break;
      case 'done':
        if (event.stop !== 'complete') fail(label, `done stop must be complete: ${event.stop}`);
        if (!Number.isInteger(event.scannedFiles) || event.scannedFiles < 0) fail(label, 'done scannedFiles must be a non-negative integer');
        if (typeof event.tookMs !== 'number' || !Number.isFinite(event.tookMs) || event.tookMs < 0) fail(label, 'done tookMs must be a non-negative number');
        done = event;
        terminalIndex = index;
        break;
      case 'error':
        if (!allowError) fail(label, `unexpected error event: ${event.error}`);
        if (typeof event.error !== 'string' || event.error.length === 0) fail(label, 'error event error must be a non-empty string');
        errorEvent = event;
        terminalIndex = index;
        break;
      default:
        fail(label, `unhandled event type: ${event.type}`);
    }
    events.push(event);
  });
  const last = events[events.length - 1];
  if (expectDone && errorEvent === null) {
    if (!done) fail(label, `stream ended without done (last event: ${last?.type})`);
    if (last.type !== 'done') fail(label, 'done must be the final event');
  } else if (errorEvent !== null && last.type !== 'error') {
    fail(label, 'error must be the final event');
  }
  const hits = events.filter((event) => event.type === 'hit');
  const items = hits.map((event) => event.item);
  return {
    events,
    hits,
    items,
    paths: items.map((item) => item.path),
    kinds: items.map((item) => item.kind),
    progress: events.filter((event) => event.type === 'progress').map((event) => event.scannedFiles),
    done,
    error: errorEvent,
    rawLines,
  };
}

/** Parse one raw HTTP reply as an NDJSON search stream. */
export function parseNdjsonReply(reply, options = {}) {
  return parseNdjson(reply.text, { label: options.label || 'search', ...options });
}

export function itemOf(parsed, path) {
  return parsed.items.find((item) => item.path === path);
}

export function pathsOf(parsed) {
  return parsed.paths;
}

/** Unique hit paths in first-seen order. */
export function uniquePathsOf(parsed) {
  return Array.from(new Set(parsed.paths));
}

/** All content line hits for one path (in ascending line order). */
export function lineHitsOf(parsed, path) {
  return parsed.hits.map((event) => event.item).filter((item) => item.path === path);
}

/** The content line hit for one path/line, or undefined. */
export function lineHitAt(parsed, path, line) {
  return parsed.hits.map((event) => event.item).find((item) => item.path === path && item.line === line);
}

/** First match of query in the full displayed line as 1-based inclusive char range. */
export function firstMatchRange(text, query) {
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) throw new Error(`query ${query} not found in ${text.slice(0, 80)}`);
  const before = Array.from(text.slice(0, index)).length;
  const matched = Array.from(text.slice(index, index + query.length)).length;
  return { start: before + 1, end: before + matched };
}

/** Expected content-line href for a locatable hit (source view vs raw source). */
export function expectedLineHref(base, line, text, query, { raw = false } = {}) {
  const { start, end } = firstMatchRange(text, query);
  return `${base}${raw ? '?raw=1' : ''}#L${line}C${start}-${end}`;
}

/** GET a search URL and parse its NDJSON body. */
export async function searchNdjson(server, path, options = {}) {
  const reply = await rawRequest(server, path);
  const parsed = parseNdjsonReply(reply, { label: options.label || path, ...options });
  return { reply, parsed };
}

/**
 * Open a raw HTTP search stream, read the first body chunk and destroy the
 * socket (a real client disconnect, no fetch/abort abstraction). Resolves with
 * the status/headers observed before the close so the caller can verify the
 * server stays healthy for later requests.
 */
export function abortSearchAfterFirstChunk(server, path) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const req = http.request({ host: '127.0.0.1', port: server.port, path, method: 'GET' }, (res) => {
      let chunks = 0;
      let bytes = 0;
      res.on('data', (chunk) => {
        chunks += 1;
        bytes += chunk.length;
        if (!settled) {
          req.destroy();
          finish({
            status: res.statusCode,
            contentType: res.headers['content-type'] || '',
            cacheControl: res.headers['cache-control'] || '',
            chunks,
            bytes,
          });
        }
      });
      res.on('end', () => finish({ status: res.statusCode, chunks, bytes, ended: true }));
      res.on('error', () => finish({ status: res.statusCode, chunks, bytes, error: true }));
    });
    req.on('error', (error) => {
      if (!settled) reject(error);
    });
    req.end();
  });
}
