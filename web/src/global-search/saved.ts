// Saved result pages: data snapshot, reopen persistence and restore without
// re-running the stream.

import { applyScope, renderContentRestore, renderFailure, renderNameRestore, renderNoResults } from './view';
import type { SavedSearch, SearchSession } from './session-types';
import type { SearchScope } from './view';
import { searchState } from './state';

/**
 * Snapshot the active tab's result page. Both scopes store data snapshots
 * (full rows for content, full items for name) plus total, scrollTop and phase:
 * the windowed list has only a few DOM rows, so its markup cannot rebuild the
 * result. Input drafts never replace a page. Every explicitly submitted search
 * keeps a page, including one interrupted before its first hit, so switching
 * tabs never drops a page or turns it into another tab's result.
 */
export function snapshotResults(session: SearchSession): SavedSearch | null {
  const query = session.query;
  if (!query) return null;
  const view = session.view;
  const phase = session.phase ?? 'done';
  const scope = session.scope;
  if (scope === 'content') {
    const rows = view && view.scope === 'content' ? view.rows.map((row) => ({ ...row })) : [];
    return {
      query,
      scope: 'content',
      rows,
      total: rows.length,
      scrollTop: view ? view.body.scrollTop : 0,
      phase,
      failure: session.failure,
    };
  }
  const items = view && view.scope === 'name'
    ? view.items.map((item) => ({ ...item, lines: [...item.lines] }))
    : [];
  return {
    query,
    scope: 'name',
    items,
    total: items.length,
    scrollTop: view ? view.body.scrollTop : 0,
    phase,
    failure: session.failure,
  };
}

/**
 * Keep the tabs' result pages for the next open. The active tab's page is
 * refreshed from what is on screen (a finished page, or the partial rows of an
 * interrupted stream); the other tab's page stays in `searchState.savedPages`
 * untouched. The next open restores the tab the user was on.
 */
export function persistForReopen(session: SearchSession): void {
  const saved = snapshotResults(session);
  if (saved) searchState.savedPages[session.scope] = saved;
  searchState.lastScope = session.scope;
}

/**
 * Restore the last session without re-running the search: query, scope, full
 * data, scroll position and the completed/interrupted/failed phase. A 0-hit
 * interrupted record restores the interrupted results frame (找到/已找到 0…
 * with no loading or retry); settled 0-hit done restores the no-results copy
 * and whole-block failure restores failure. Focus stays in the combobox; the
 * restored results are passive (click opens a row, Enter starts a new explicit
 * search).
 */
export function restoreSearch(session: SearchSession, saved: SavedSearch): void {
  const { shell } = session;
  session.scope = saved.scope;
  applyScope(shell, saved.scope);
  session.query = saved.query;
  session.received = saved.total;
  session.phase = saved.phase;
  session.failure = saved.failure;
  const count = saved.scope === 'content' ? saved.rows.length : saved.items.length;
  if (saved.total === 0 || count === 0) {
    if (saved.phase === 'failed' || saved.phase === 'done') {
      session.view = null;
      shell.foot.hidden = true;
      shell.input.setAttribute('aria-expanded', 'false');
      if (saved.phase === 'failed') renderFailure(shell, saved.failure);
      else renderNoResults(shell, saved.scope);
      session.state = 'restored';
      return;
    }
    // Interrupted before any hit: keep it as an interrupted results page
    // ("已找到 0 …"), not a false "no results" conclusion.
  }
  const view = saved.scope === 'content'
    ? renderContentRestore(shell, saved.query, saved.rows, saved.total, saved.scrollTop, saved.phase, saved.failure)
    : renderNameRestore(shell, saved.query, saved.items, saved.scrollTop, saved.phase, saved.failure);
  session.view = view;
  shell.foot.hidden = false;
  shell.input.setAttribute('aria-expanded', 'true');
  session.state = 'restored';
}
