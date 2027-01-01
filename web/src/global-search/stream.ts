// Stream request lifecycle: stale guards, abort/cancel, NDJSON incremental
// reading and done/failed settlement for the active search session.

import { appendStreamHit, disposeResultsView, finishStream, parseSearchEvent, renderFailure, renderNoResults } from './view';
import type { SearchFailure } from './view';
import type { SearchSession } from './session-types';
import { searchState } from './state';

export function isStale(session: SearchSession, seq: number, controller: AbortController): boolean {
  return controller.signal.aborted || session.closed || searchState.active !== session || session.seq !== seq;
}

export function releaseView(session: SearchSession): void {
  if (session.view) {
    disposeResultsView(session.view);
    session.view = null;
  }
}

/** Abort the in-flight stream and drop the rendered view (not the saved record). */
export function cancelRequest(session: SearchSession): void {
  session.controller?.abort();
  session.controller = null;
  session.seq += 1;
  releaseView(session);
  session.query = '';
  session.received = 0;
  session.state = 'empty';
  session.phase = null;
  session.failure = 'generic';
  session.shell.results.style.minHeight = '';
}

/** Marks a search rejected with HTTP 503 (busy): shows the busy copy, not the generic failure. */
class SearchBusyError extends Error {}

/**
 * Run one NDJSON stream: read the body incrementally, parse one event per line
 * and append each hit immediately (the count grows as hits arrive). `done`
 * settles the list; an `error` event, a malformed line or a stream that ends
 * without `done` is a failure (received hits are kept), and HTTP 503 before the
 * stream is a busy failure (busy copy). Aborts caused by a new
 * explicit search/retry/close or clicking a result are silent.
 */
export async function runStream(session: SearchSession, query: string, seq: number): Promise<void> {
  const controller = new AbortController();
  session.controller = controller;
  const scope = session.scope;
  const url = `${session.prefix}_search?__mirador=search&q=${encodeURIComponent(query)}&scope=${scope}`;
  try {
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/x-ndjson' },
      signal: controller.signal,
    });
    if (response.status === 503) throw new SearchBusyError('search busy');
    if (!response.ok || response.body === null) throw new Error('search request failed');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;
    const consume = (line: string): void => {
      if (!line.trim() || finished) return;
      const event = parseSearchEvent(line);
      if (event.type === 'hit') {
        const view = session.view;
        if (!view) return;
        // Content scope streams one line per hit; name scope streams file/dir rows.
        if (view.scope === 'content' ? event.item.kind !== 'line' : event.item.kind === 'line') {
          throw new Error('unexpected search hit');
        }
        session.received += 1;
        appendStreamHit(view, event.item, session.received);
        // Hits never auto-select and there is no keyboard row selection: the
        // displayed rows stay passive until the user clicks one or submits a
        // new search. Editing the input or switching tabs never touches them.
        return;
      }
      if (event.type === 'error') throw new Error('search stream failed');
      if (event.type === 'done') finished = true;
      // `progress` heartbeats carry no UI state: the count only grows on hits.
    };
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0 && !finished) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
        if (isStale(session, seq, controller)) return;
        consume(line);
      }
      if (finished) break;
    }
    if (!finished && !isStale(session, seq, controller)) {
      buffer += decoder.decode();
      if (buffer.trim()) consume(buffer);
    }
    if (isStale(session, seq, controller)) return;
    if (!finished) throw new Error('search stream ended without done');
    void reader.cancel().catch(() => undefined);
    settleSuccess(session, query);
  } catch (error) {
    if (controller.signal.aborted || isStale(session, seq, controller)) return;
    settleFailure(session, error instanceof SearchBusyError ? 'busy' : 'generic');
  }
}

export function settleSuccess(session: SearchSession, query: string): void {
  session.controller = null;
  session.shell.results.style.minHeight = '';
  session.query = query;
  session.phase = 'done';
  session.failure = 'generic';
  const view = session.view;
  if (session.received === 0) {
    // Only a stream that finished with zero hits shows the no-results copy;
    // while it is running the list simply shows 已找到 0 … + the bottom row.
    releaseView(session);
    session.state = 'done';
    renderNoResults(session.shell, session.lastScope);
    return;
  }
  session.state = 'done';
  if (view) finishStream(view, 'done', session.received);
}

export function settleFailure(session: SearchSession, failure: SearchFailure = 'generic'): void {
  session.controller = null;
  session.shell.results.style.minHeight = '';
  session.phase = 'failed';
  session.failure = failure;
  const view = session.view;
  if (!view || session.received === 0) {
    // Zero received hits: the whole-block failure state (with 重试); HTTP 503
    // uses the busy copy here too.
    releaseView(session);
    session.state = 'failed';
    renderFailure(session.shell, failure);
    return;
  }
  // Partial failure: keep every received hit and the 已找到 N count; only the
  // fixed bottom row switches to the failure copy (搜索失败，请重试。 or the
  // HTTP 503 busy copy 当前操作较多，请稍后重试。) + 重试.
  session.state = 'failed';
  finishStream(view, 'failed', session.received, failure);
}
