/**
 * BRW-10 document-level global search service (not a page island).
 *
 * Owns the topbar trigger, Ctrl/Cmd+K, the modal request lifecycle (300 ms
 * debounce, aborted/stale responses), keyboard selection and focus rules.
 * Mounted once by app.ts on main-site pages; standalone settings/roots pages
 * never mount it. Opened state reads the current root from the live DOM so an
 * SPA navigation cannot leave a stale endpoint behind.
 */
import { ROUTE_CHANGE_EVENT } from '../islands/island-events';
import { hasOpenLayer } from '../ui/layers';
import { openModal, type ModalHandle } from '../ui/modal';
import {
  createSearchShell,
  isSearchResponse,
  renderEmpty,
  renderFailure,
  renderLoading,
  renderNoResults,
  renderResults,
  type SearchShell,
} from './view';

/** Client-side input debounce; locked by the BRW-10 cross-layer contract. */
export const SEARCH_DEBOUNCE_MS = 300;
const TRIGGER_SELECTOR = '[data-gs-trigger]';

interface SearchSession {
  shell: SearchShell;
  handle: ModalHandle | null;
  prefix: string;
  controller: AbortController | null;
  timer: number | null;
  seq: number;
  options: HTMLAnchorElement[];
  selected: number;
  closed: boolean;
}

let active: SearchSession | null = null;
let mounted = false;

function triggerElement(): HTMLElement | null {
  return document.querySelector<HTMLElement>(TRIGGER_SELECTOR);
}

function isMacPlatform(): boolean {
  const platform = navigator.platform || '';
  return /Mac|iPhone|iPad|iPod/.test(platform) || /Mac OS X/.test(navigator.userAgent || '');
}

function refreshTriggerTips(): void {
  const label = isMacPlatform() ? '搜索（⌘K）' : '搜索（Ctrl K）';
  for (const trigger of document.querySelectorAll<HTMLElement>(TRIGGER_SELECTOR)) {
    trigger.setAttribute('data-tip', label);
  }
}

function hasOpenNativeDialog(): boolean {
  return document.querySelector('dialog[open]') !== null;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return true;
  return target instanceof HTMLElement && target.isContentEditable;
}

function cancelRequest(session: SearchSession): void {
  session.controller?.abort();
  session.controller = null;
  if (session.timer !== null) {
    window.clearTimeout(session.timer);
    session.timer = null;
  }
  session.seq += 1;
  session.options = [];
  session.selected = -1;
  session.shell.input.removeAttribute('aria-activedescendant');
}

function closeSearch(session: SearchSession, restoreFocus: boolean): void {
  if (session.closed) return;
  session.closed = true;
  cancelRequest(session);
  session.controller = null;
  if (active === session) active = null;
  const trigger = triggerElement();
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
  session.handle?.close({ restoreFocus });
  session.shell.overlay.remove();
}

function syncSelection(session: SearchSession, next: number): void {
  const { options } = session;
  const input = session.shell.input;
  if (options.length === 0) {
    session.selected = -1;
    input.removeAttribute('aria-activedescendant');
    return;
  }
  const count = options.length;
  session.selected = ((next % count) + count) % count;
  options.forEach((option, index) => {
    option.setAttribute('aria-selected', index === session.selected ? 'true' : 'false');
  });
  const selected = options[session.selected];
  input.setAttribute('aria-activedescendant', selected.id);
  selected.scrollIntoView({ block: 'nearest' });
}

async function runSearch(session: SearchSession, query: string, seq: number): Promise<void> {
  session.controller?.abort();
  const controller = new AbortController();
  session.controller = controller;
  const url = `${session.prefix}_search?__mirador=search&q=${encodeURIComponent(query)}`;
  try {
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const text = await response.text();
    let payload: unknown = null;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
    if (session.closed || active !== session || session.seq !== seq || controller.signal.aborted) return;
    if (!response.ok || !isSearchResponse(payload)) {
      cancelRequest(session);
      renderFailure(session.shell);
      return;
    }
    if (payload.items.length === 0) {
      cancelRequest(session);
      renderNoResults(session.shell);
      return;
    }
    session.options = [];
    session.selected = -1;
    session.shell.input.removeAttribute('aria-activedescendant');
    const { options } = renderResults(session.shell, payload.items, payload.partial, query);
    session.options = options;
    syncSelection(session, 0);
  } catch {
    if (controller.signal.aborted || session.closed || active !== session || session.seq !== seq) return;
    cancelRequest(session);
    renderFailure(session.shell);
  }
}

function startRequest(session: SearchSession, query: string, immediate: boolean): void {
  cancelRequest(session);
  const seq = session.seq;
  renderLoading(session.shell);
  const fire = (): void => {
    session.timer = null;
    if (session.closed || active !== session || session.seq !== seq) return;
    void runSearch(session, query, seq);
  };
  if (immediate) fire();
  else session.timer = window.setTimeout(fire, SEARCH_DEBOUNCE_MS);
}

function retrySearch(session: SearchSession): void {
  const query = session.shell.input.value.trim();
  if (!query) {
    cancelRequest(session);
    renderEmpty(session.shell);
    return;
  }
  startRequest(session, query, true);
}

function onInput(session: SearchSession): void {
  const query = session.shell.input.value.trim();
  if (!query) {
    cancelRequest(session);
    renderEmpty(session.shell);
    return;
  }
  startRequest(session, query, false);
}

function onInputKeydown(session: SearchSession, event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  if (session.options.length === 0) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const down = event.key === 'ArrowDown';
    const next = session.selected < 0
      ? (down ? 0 : session.options.length - 1)
      : session.selected + (down ? 1 : -1);
    syncSelection(session, next);
  } else if (event.key === 'Enter') {
    const option = session.options[session.selected];
    if (option) {
      event.preventDefault();
      option.click();
    }
  }
}

function openSearch(): void {
  if (active || hasOpenNativeDialog()) return;
  const trigger = triggerElement();
  if (!trigger) return;
  const shell = createSearchShell();
  document.body.appendChild(shell.overlay);
  renderEmpty(shell);
  trigger.setAttribute('aria-expanded', 'true');
  const session: SearchSession = {
    shell,
    handle: null,
    prefix: document.body.dataset.rootPrefix || '/',
    controller: null,
    timer: null,
    seq: 0,
    options: [],
    selected: -1,
    closed: false,
  };
  session.handle = openModal({
    id: 'global-search',
    overlay: shell.overlay,
    dialog: shell.dialog,
    initialFocus: shell.input,
    onDismiss: () => closeSearch(session, true),
  });
  active = session;
  shell.input.addEventListener('input', () => onInput(session));
  shell.input.addEventListener('keydown', (event) => onInputKeydown(session, event));
  shell.dialog.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('[data-gs-close]')) {
      event.preventDefault();
      closeSearch(session, true);
      return;
    }
    if (target.closest('[data-gs-retry]')) {
      event.preventDefault();
      retrySearch(session);
      return;
    }
    if (target.closest('a[href]')) closeSearch(session, false);
  });
}

function onDocumentClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (!target.closest(TRIGGER_SELECTOR)) return;
  event.preventDefault();
  if (active || hasOpenNativeDialog()) return;
  openSearch();
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  if (event.key.toLowerCase() !== 'k') return;
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
  if (active || hasOpenLayer() || hasOpenNativeDialog()) return;
  if (isEditableTarget(event.target)) return;
  if (!triggerElement()) return;
  event.preventDefault();
  openSearch();
}

export function mountGlobalSearch(): void {
  if (mounted) return;
  mounted = true;
  refreshTriggerTips();
  document.addEventListener('keydown', onDocumentKeydown);
  document.addEventListener('click', onDocumentClick);
  document.addEventListener(ROUTE_CHANGE_EVENT, () => {
    refreshTriggerTips();
    if (active) closeSearch(active, false);
  });
}
