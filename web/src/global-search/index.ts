/**
 * BRW-10 document-level global search service (not a page island).
 *
 * Controls the topbar trigger, Ctrl/Cmd+K, the modal request lifecycle and the
 * explicit-submit search session: opening/closing, tab switching, per-tab saved
 * result pages, retries and document listeners. The NDJSON stream lifecycle
 * lives in `./stream.ts`, saved-page snapshotting/restoration in `./saved.ts`,
 * shared state in `./state.ts`, session records in `./session-types.ts` and
 * trigger helpers in `./trigger.ts`; rendering/data shapes come from `./view`.
 */
import { ROUTE_CHANGE_EVENT } from '../contracts/island-events';
import { saveReturnTarget } from '../return-position';
import { hasOpenLayer } from '../ui/layers';
import { DATA_ATTRS, attrSelector } from '../contracts/dom';
import { openModal } from '../ui/modal';
import {
  applyScope,
  createSearchShell,
  renderEmpty,
  renderStreaming,
  type SearchScope,
} from './view';
import { persistForReopen, restoreSearch, snapshotResults } from './saved';
import type { SavedSearch, SearchSession } from './session-types';
import { searchState } from './state';
import { cancelRequest, runStream } from './stream';
import {
  TRIGGER_SELECTOR,
  hasOpenNativeDialog,
  isEditableTarget,
  refreshTriggerTips,
  triggerElement,
} from './trigger';

/**
 * Close and interrupt the current stream. Both tabs' result pages are kept for
 * the next open: the searchState.active tab's page (including a stream interrupted by a
 * result click/Esc/close/route change, with its received data and scroll
 * position) is refreshed here, while the other tab's page stays as it was. An
 * unfinished stream with no hits or an empty query adds no page.
 */
function closeSearch(session: SearchSession, restoreFocus: boolean): void {
  if (session.closed) return;
  persistForReopen(session);
  session.closed = true;
  cancelRequest(session);
  if (searchState.active === session) searchState.active = null;
  const trigger = triggerElement();
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
  session.handle?.close({ restoreFocus });
  session.shell.overlay.remove();
}

/**
 * Start a new explicit search for `query` in the searchState.active scope. Only Enter, the
 * search button and Retry call this. Any previous stream is aborted, this tab's
 * saved page is replaced (the other tab's page is kept), and the results area switches to a fresh list
 * (已找到 0 …) with the fixed bottom loading row. Editing the input or
 * switching tabs never comes here. The dialog height is kept through the reset
 * so starting a new search does not collapse the panel.
 */
function startRequest(session: SearchSession, query: string): void {
  const keepHeight = session.shell.dialog.getBoundingClientRect().height;
  cancelRequest(session);
  delete searchState.savedPages[session.scope];
  delete session.pages[session.scope];
  session.lastScope = session.scope;
  session.state = 'streaming';
  session.query = query;
  session.phase = 'interrupted';
  const view = renderStreaming(session.shell, session.scope, query);
  session.view = view;
  if (keepHeight > 0) {
    const results = session.shell.results;
    const grow = keepHeight - session.shell.dialog.getBoundingClientRect().height;
    if (grow > 0) results.style.minHeight = `${Math.ceil(results.getBoundingClientRect().height + grow)}px`;
  }
  const seq = session.seq;
  void runStream(session, query, seq);
}

/**
 * 重试 = start over: same query and scope, a brand-new stream from the root.
 * Received rows/items and the count are cleared back to 已找到 0 …; nothing is
 * resumed or merged, so the result is a fresh scan of the current filesystem.
 */
function retrySearch(session: SearchSession): void {
  const query = session.shell.input.value.trim();
  if (!query) {
    delete searchState.savedPages[session.scope];
    delete session.pages[session.scope];
    cancelRequest(session);
    renderEmpty(session.shell, session.scope);
    return;
  }
  startRequest(session, query);
  // The 重试 button is replaced by the new stream; keep focus in the combobox.
  session.shell.input.focus();
}

function submitSearch(session: SearchSession): void {
  const query = session.shell.input.value.trim();
  session.shell.input.focus();
  if (!query) return;
  startRequest(session, query);
}

function onInputKeydown(session: SearchSession, event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  if (event.key !== 'Enter') return;
  const query = session.shell.input.value.trim();
  if (!query) return;
  event.preventDefault();
  startRequest(session, query);
}

/**
 * Remember the destination row before a name-scope file/directory row navigates
 * to its parent directory page. This uses the existing BRW-04 dir-return record
 * ({dir, file}) so the directory scrolls the row into view and briefly
 * highlights it. Content rows open the file itself and record nothing. A plain
 * left click / native link activation only (modifier clicks are left to the
 * browser and must not leave a pending highlight for a page not opened here).
 */
function rememberDirectoryTarget(link: HTMLAnchorElement): void {
  const path = link.getAttribute(DATA_ATTRS.gsPath);
  const href = link.getAttribute('href');
  if (!path || !href) return;
  const file = path.slice(path.lastIndexOf('/') + 1);
  if (!file) return;
  const dir = new URL(href, window.location.href).pathname;
  saveReturnTarget({ dir, file });
}

function switchScope(session: SearchSession, scope: SearchScope): void {
  if (session.closed || searchState.active !== session) return;
  if (session.scope === scope) {
    session.shell.input.focus();
    return;
  }
  const previous = session.scope;
  const query = session.shell.input.value.trim();
  // Tabs are separate result pages. Cache whatever was already received
  // (completed or partial), then terminate the live stream. Switching back
  // restores those rows as 已找到 N … (no loading, no auto-resume). A search
  // with zero received hits has no content to keep.
  const saved = snapshotResults(session);
  if (saved) {
    session.pages[previous] = saved;
    searchState.savedPages[previous] = saved;
  }
  cancelRequest(session);
  session.scope = scope;
  const cached = session.pages[scope];
  if (cached && cached.query === query) {
    restoreSearch(session, cached);
  } else {
    session.lastScope = scope;
    applyScope(session.shell, scope);
    renderEmpty(session.shell, scope);
  }
  session.shell.input.focus();
}

function openSearch(): void {
  if (searchState.active || hasOpenNativeDialog()) return;
  const trigger = triggerElement();
  if (!trigger) return;
  const restore = searchState.restoreScope && searchState.savedPages[searchState.restoreScope]
    ? searchState.restoreScope
    : searchState.savedPages.name
      ? 'name'
      : searchState.savedPages.content
        ? 'content'
        : null;
  const saved = restore ? searchState.savedPages[restore] ?? null : null;
  const shell = createSearchShell();
  document.body.appendChild(shell.overlay);
  trigger.setAttribute('aria-expanded', 'true');
  const session: SearchSession = {
    shell,
    handle: null,
    prefix: document.body.getAttribute(DATA_ATTRS.rootPrefix) || '/',
    scope: saved?.scope ?? 'name',
    lastScope: saved?.scope ?? 'name',
    controller: null,
    seq: 0,
    view: null,
    pages: { ...searchState.savedPages },
    closed: false,
    query: '',
    received: 0,
    state: 'empty',
    phase: null,
    failure: 'generic',
  };
  session.handle = openModal({
    id: 'global-search',
    overlay: shell.overlay,
    dialog: shell.dialog,
    initialFocus: shell.input,
    onDismiss: () => closeSearch(session, true),
  });
  searchState.active = session;
  shell.searchButton.addEventListener('mousedown', (event) => event.preventDefault());
  shell.searchButton.addEventListener('click', () => submitSearch(session));
  shell.searchTextButton.addEventListener('mousedown', (event) => event.preventDefault());
  shell.searchTextButton.addEventListener('click', () => submitSearch(session));
  shell.input.addEventListener('keydown', (event) => onInputKeydown(session, event));
  for (const scope of ['name', 'content'] as const) {
    const button = shell.scopeButtons[scope];
    // Mouse press on a scope tab must not move focus out of the combobox:
    // keeping focus avoids the input's focus ring flashing off and back when
    // the click handler switches scope. Keyboard access is unaffected.
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => switchScope(session, scope));
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      switchScope(session, scope === 'name' ? 'content' : 'name');
    });
  }
  shell.dialog.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest(attrSelector(DATA_ATTRS.gsClose))) {
      event.preventDefault();
      closeSearch(session, true);
      return;
    }
    if (target.closest(attrSelector(DATA_ATTRS.gsRetry)) || target.closest(attrSelector(DATA_ATTRS.gsMoreRetry))) {
      event.preventDefault();
      retrySearch(session);
      return;
    }
    const link = target.closest<HTMLAnchorElement>('a[href]');
    if (link) {
      // Any result click (file/directory row, content line, Enter) interrupts
      // the current stream and closes the overlay; closeSearch saves the
      // session first so the next open restores it.
      if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        rememberDirectoryTarget(link);
      }
      closeSearch(session, false);
    }
  });
  if (saved) restoreSearch(session, saved);
  else renderEmpty(shell, session.scope);
}

function onDocumentClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (!target.closest(TRIGGER_SELECTOR)) return;
  event.preventDefault();
  if (searchState.active || hasOpenNativeDialog()) return;
  openSearch();
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  if (event.key.toLowerCase() !== 'k') return;
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
  if (searchState.active || hasOpenLayer() || hasOpenNativeDialog()) return;
  if (isEditableTarget(event.target)) return;
  if (!triggerElement()) return;
  event.preventDefault();
  openSearch();
}

export function mountGlobalSearch(): void {
  if (searchState.mounted) return;
  searchState.mounted = true;
  refreshTriggerTips();
  document.addEventListener('keydown', onDocumentKeydown);
  document.addEventListener('click', onDocumentClick);
  document.addEventListener(ROUTE_CHANGE_EVENT, () => {
    refreshTriggerTips();
    // A route change interrupts an in-flight stream; closeSearch saves the
    // session so reopening search restores it on the new page.
    if (searchState.active) closeSearch(searchState.active, false);
  });
}
