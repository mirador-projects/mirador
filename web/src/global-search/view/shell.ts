// Search shell construction and whole-block states: empty, no results, failure
// and the fixed bottom status row.

import { DATA_ATTRS } from "../../contracts/dom";
import { SEARCH_COPY, failureText } from "./copy";
import { el, icon } from "./helpers";
import type { ResultsView, SearchFailure, SearchScope, SearchShell, StreamRowState } from "./types";

export function createSearchShell(): SearchShell {
  const overlay = el('div', 'gs-overlay');
  overlay.setAttribute(DATA_ATTRS.gsOverlay, '');
  const dialog = el('div', 'gs-dialog');
  dialog.id = 'gs-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'gs-title');
  dialog.setAttribute('tabindex', '-1');

  const head = el('div', 'gs-head');
  const title = el('h2', 'gs-title', SEARCH_COPY.title);
  title.id = 'gs-title';
  head.appendChild(title);
  const close = el('button', 'gs-close');
  close.type = 'button';
  close.setAttribute('aria-label', SEARCH_COPY.close);
  close.setAttribute(DATA_ATTRS.gsClose, '');
  close.appendChild(icon('close'));
  head.appendChild(close);
  dialog.appendChild(head);

  const field = el('div', 'gs-field');
  const searchButton = el('button', 'gs-submit');
  searchButton.type = 'button';
  searchButton.setAttribute('aria-label', SEARCH_COPY.title);
  searchButton.setAttribute('title', SEARCH_COPY.title);
  searchButton.setAttribute(DATA_ATTRS.gsSearch, '');
  searchButton.appendChild(icon('search'));
  field.appendChild(searchButton);
  const input = el('input', 'gs-input');
  input.id = 'gs-input';
  input.type = 'search';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-label', SEARCH_COPY.name.input);
  input.setAttribute('placeholder', SEARCH_COPY.name.input);
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'gs-results');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('spellcheck', 'false');
  field.appendChild(input);
  const searchTextButton = el('button', 'action primary gs-submit-text');
  searchTextButton.type = 'button';
  searchTextButton.setAttribute(DATA_ATTRS.gsSubmitText, '');
  searchTextButton.textContent = SEARCH_COPY.title;
  field.appendChild(searchTextButton);
  dialog.appendChild(field);

  // Scope tabs sit directly under the input; there is no scope hint line.
  // They are real tabs: clickable, arrow keys move between them while focus
  // is on the tablist, and switching returns focus to the combobox.
  const tabs = el('div', 'gs-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', SEARCH_COPY.tabsLabel);
  const makeTab = (scope: SearchScope): HTMLButtonElement => {
    const button = el('button', 'gs-tab');
    button.type = 'button';
    button.id = `gs-tab-${scope}`;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', 'gs-results');
    button.setAttribute(DATA_ATTRS.gsScope, scope);
    button.textContent = SEARCH_COPY.scopeLabel[scope];
    tabs.appendChild(button);
    return button;
  };
  const scopeButtons: Record<SearchScope, HTMLButtonElement> = {
    name: makeTab('name'),
    content: makeTab('content'),
  };
  dialog.appendChild(tabs);

  const results = el('div', 'gs-results');
  dialog.appendChild(results);
  const foot = el('div', 'gs-foot', SEARCH_COPY.name.foot);
  foot.hidden = true;
  dialog.appendChild(foot);
  overlay.appendChild(dialog);
  const shell: SearchShell = { overlay, dialog, input, tabs, scopeButtons, results, foot, searchButton, searchTextButton };
  applyScope(shell, 'name');
  return shell;
}

/** Reflect the active scope in tabs, combobox copy and the footer hint. */
export function applyScope(shell: SearchShell, scope: SearchScope): void {
  for (const key of ['name', 'content'] as const) {
    const button = shell.scopeButtons[key];
    const active = key === scope;
    button.setAttribute('aria-selected', active ? 'true' : 'false');
    button.classList.toggle('is-active', active);
    button.tabIndex = active ? 0 : -1;
  }
  const copy = SEARCH_COPY[scope];
  shell.input.setAttribute('aria-label', copy.input);
  shell.input.setAttribute('placeholder', copy.input);
  shell.foot.textContent = copy.foot;
}

function resetState(shell: SearchShell, kind: string): { body: HTMLDivElement; state: HTMLDivElement } {
  // A streaming/loading state may carry a temporary min-height to keep the panel
  // steady; every settled state (empty/no-results/failure) drops it again.
  shell.results.style.minHeight = '';
  shell.results.replaceChildren();
  shell.results.removeAttribute('aria-busy');
  shell.results.setAttribute(DATA_ATTRS.state, kind);
  shell.foot.hidden = true;
  shell.input.setAttribute('aria-expanded', 'false');
  const body = el('div', 'gs-body');
  body.id = 'gs-results';
  const state = el('div', `gs-state gs-state-${kind === 'failure' ? 'error' : kind}`);
  body.appendChild(state);
  shell.results.appendChild(body);
  return { body, state };
}

function stateIcon(name: string): HTMLSpanElement {
  const wrap = el('span', 'gs-state-icon');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.appendChild(icon(name));
  return wrap;
}

export function renderEmpty(shell: SearchShell, scope: SearchScope): void {
  const { state } = resetState(shell, 'empty');
  state.appendChild(stateIcon('search'));
  state.appendChild(el('p', 'gs-state-text', SEARCH_COPY[scope].empty));
}

export function renderNoResults(shell: SearchShell, scope: SearchScope): void {
  const { state } = resetState(shell, 'no-results');
  state.setAttribute('role', 'status');
  state.appendChild(stateIcon('search'));
  state.appendChild(el('p', 'gs-state-text', SEARCH_COPY[scope].noResults));
}

export function renderFailure(shell: SearchShell, failure: SearchFailure = 'generic'): void {
  const { state } = resetState(shell, 'failure');
  state.setAttribute('role', 'alert');
  state.appendChild(stateIcon('error'));
  state.appendChild(el('p', 'gs-state-text', failureText(failure)));
  const retry = el('button', 'action primary gs-retry');
  retry.type = 'button';
  retry.setAttribute(DATA_ATTRS.gsRetry, '');
  retry.appendChild(icon('refresh'));
  retry.appendChild(document.createTextNode(SEARCH_COPY.retry));
  state.appendChild(retry);
}

/**
 * Fixed bottom status row state. The row is a sibling after the listbox (never
 * an option, never inside the scroller), so it stays pinned at the bottom of
 * the results area while the list grows above it; the listbox keeps only
 * options. There is no stop button: only a failed stream shows 重试.
 */
export function setStreamRow(
  view: ResultsView,
  state: StreamRowState,
  failure: SearchFailure = 'generic',
): void {
  const { body, moreWrap, moreStatus, retryButton } = view;
  moreWrap.hidden = state === 'none';
  // ARIA boolean attributes need the literal value "true" (an empty
  // attribute value would read as false); remove it in every other state.
  if (state === 'searching') body.setAttribute('aria-busy', 'true');
  else body.removeAttribute('aria-busy');
  moreStatus.replaceChildren();
  // Searching shows the spinner + 正在搜索…, failed shows the error icon + the
  // failure copy (搜索失败，请重试。 or the 503 busy copy) alongside 重试; only
  // the idle state hides the status.
  moreStatus.hidden = state === 'none';
  retryButton.hidden = state !== 'failed';
  retryButton.disabled = false;
  if (state === 'searching') {
    const spinner = el('span', 'gs-spinner gs-more-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    moreStatus.appendChild(spinner);
    moreStatus.appendChild(document.createTextNode(SEARCH_COPY.loading));
  } else if (state === 'failed') {
    moreStatus.appendChild(icon('error', 'gs-more-icon'));
    moreStatus.appendChild(document.createTextNode(failureText(failure)));
    retryButton.textContent = SEARCH_COPY.retry;
  }
}
