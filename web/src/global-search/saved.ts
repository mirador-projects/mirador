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
 * result. Input drafts never replace a page. A streaming page with zero hits is
 * not kept; a settled 0-hit page keeps its no-results/failure phase.
 */
export function snapshotResults(session: SearchSession): SavedSearch | null {
  const query = session.query;
  if (!query) return null;
  const view = session.view;
  const phase = session.phase ?? 'done';
  const scope = session.lastScope;
  if (scope === 'content') {
    const rows = view && view.scope === 'content' ? view.rows.map((row) => ({ ...row })) : [];
    if (phase === 'interrupted' && rows.length === 0) return null;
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
  if (phase === 'interrupted' && items.length === 0) return null;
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
 * interrupted stream); the other tab's page stays in `searchState.savedPages` untouched.
 * The next open restores the tab the user was on, or the other tab when the
 * active one has no page (for example an empty tab for the current draft).
 */
export function persistForReopen(session: SearchSession): void {
  const saved = snapshotResults(session);
  if (saved) {
    session.pages[session.scope] = saved;
    searchState.savedPages[session.scope] = saved;
  }
  const other: SearchScope = session.scope === 'name' ? 'content' : 'name';
  searchState.restoreScope = searchState.savedPages[session.scope]
    ? session.scope
    : searchState.savedPages[other]
      ? other
      : null;
}

/**
 * Restore the last session without re-running the search: query, scope, full
 * data, scroll position and the completed/interrupted/failed phase. 0-hit
 * records restore the no-results copy or whole-block failure. Focus stays in
 * the combobox; the restored results are passive (click opens a row, Enter
 * starts a new explicit search).
 */
export function restoreSearch(session: SearchSession, saved: SavedSearch): void {
  const { shell } = session;
  session.scope = saved.scope;
  session.lastScope = saved.scope;
  applyScope(shell, saved.scope);
  shell.input.value = saved.query;
  session.query = saved.query;
  session.received = saved.total;
  session.phase = saved.phase;
  session.failure = saved.failure;
  shell.results.style.minHeight = '';
  const count = saved.scope === 'content' ? saved.rows.length : saved.items.length;
  if (saved.total === 0 || count === 0) {
    session.view = null;
    shell.foot.hidden = true;
    shell.input.setAttribute('aria-expanded', 'false');
    if (saved.phase === 'failed') renderFailure(shell, saved.failure);
    else renderNoResults(shell, saved.scope);
    session.state = 'restored';
    return;
  }
  const view = saved.scope === 'content'
    ? renderContentRestore(shell, saved.query, saved.rows, saved.total, saved.scrollTop, saved.phase, saved.failure)
    : renderNameRestore(shell, saved.query, saved.items, saved.scrollTop, saved.phase, saved.failure);
  session.view = view;
  shell.foot.hidden = false;
  shell.input.setAttribute('aria-expanded', 'true');
  session.state = 'restored';
}
