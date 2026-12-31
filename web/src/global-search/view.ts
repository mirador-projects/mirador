/**
 * BRW-10 global search view: builds the document-level modal shell and renders
 * every state with DOM nodes only. All file-derived text (paths, snippets) is
 * written through text nodes and highlighted with `<mark>`; no file text ever
 * goes through innerHTML.
 */

export interface SearchLine {
  line: number;
  text: string;
  href: string;
}

export interface SearchItem {
  path: string;
  href: string;
  /** `dir` hits are single rows with no content lines; `file` hits are groups. */
  kind: 'file' | 'dir';
  pathMatch: boolean;
  lineCount: number;
  lines: SearchLine[];
}

export interface SearchResponse {
  items: SearchItem[];
  partial: boolean;
  stop: string;
  hasMore: boolean;
  nextCursor: string | null;
  scannedFiles: number;
  tookMs: number;
}

export type SearchScope = 'name' | 'content';

export interface SearchShell {
  overlay: HTMLDivElement;
  dialog: HTMLDivElement;
  input: HTMLInputElement;
  tabs: HTMLDivElement;
  scopeButtons: Record<SearchScope, HTMLButtonElement>;
  results: HTMLDivElement;
  foot: HTMLDivElement;
}

/** Rendered results: appended pages mutate this view in place. */
export interface ResultsView {
  /** Every option in DOM order; IDs are `gs-opt-<n>` and never renumbered. */
  options: HTMLAnchorElement[];
  body: HTMLDivElement;
  list: HTMLDivElement;
  summary: HTMLParagraphElement;
  moreWrap: HTMLDivElement;
  moreStatus: HTMLSpanElement;
  retryButton: HTMLButtonElement;
  /** Scope this page was rendered for; summary copy and sectioning depend on it. */
  scope: SearchScope;
  /** Next id for an option; hidden lines also consume ids so DOM order stays sequential. */
  nextOptionId: number;
}

/** Matched lines shown per file before expanding the rest. */
export const SEARCH_INITIAL_LINES = 3;

export type LoadMoreState = 'more' | 'loading' | 'error' | 'none';

export const SEARCH_COPY = {
  title: '搜索',
  close: '关闭搜索',
  tabsLabel: '搜索范围',
  scopeLabel: { name: '名称', content: '内容' },
  name: {
    input: '搜索文件名或目录名',
    empty: '输入关键词，搜索文件名或目录名。',
    noResults: '没有找到匹配的文件或目录。',
    foot: '↑↓ 选择 · Enter 定位 · Esc 关闭',
    summaryFound: (count: number) => `找到 ${count} 个结果`,
    summaryShowing: (count: number) => `已显示 ${count} 个结果`,
    summaryAll: (count: number) => `已显示全部 ${count} 个结果`,
  },
  content: {
    input: '搜索文件内容',
    empty: '输入关键词，搜索文件内容。',
    noResults: '没有找到匹配的内容。',
    foot: '↑↓ 选择 · Enter 打开 · Esc 关闭',
    summaryFound: (count: number) => `找到 ${count} 个文件`,
    summaryShowing: (count: number) => `已显示 ${count} 个文件`,
    summaryAll: (count: number) => `已显示全部 ${count} 个文件`,
  },
  loading: '正在搜索…',
  loadingMore: '正在加载更多…',
  failure: '搜索失败，请重试。',
  retry: '重试',
  loadMoreError: '加载更多失败，请重试',
  expand: '展开全部',
  collapse: '收起',
  linesCapped: (count: number) => `仅显示前 ${count} 行`,
} as const;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name: string, className?: string): HTMLSpanElement {
  const node = el(
    'span',
    className ? `icon material-symbols-rounded ${className}` : 'icon material-symbols-rounded',
  );
  node.setAttribute('data-icon', name);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

interface LowerEntry {
  lowerStart: number;
  origStart: number;
  origEnd: number;
}

/** Lowercase map matching the server's literal case-insensitive rule. */
function lowerMap(text: string): { lower: string; entries: LowerEntry[] } {
  let concat = '';
  const entries: LowerEntry[] = [];
  let origOffset = 0;
  for (const ch of text) {
    entries.push({ lowerStart: concat.length, origStart: origOffset, origEnd: origOffset + ch.length });
    concat += ch.toLowerCase();
    origOffset += ch.length;
  }
  const lower = text.toLowerCase();
  // Context-sensitive mappings (for example Greek final sigma) keep lengths
  // identical; fall back to per-character output if a runtime ever differs.
  return { lower: lower.length === concat.length ? lower : concat, entries };
}

function matchSpans(text: string, queryLower: string): Array<[number, number]> {
  if (!queryLower) return [];
  const { lower, entries } = lowerMap(text);
  const spans: Array<[number, number]> = [];
  let from = 0;
  while (from < lower.length) {
    const at = lower.indexOf(queryLower, from);
    if (at < 0) break;
    const end = at + queryLower.length;
    let startEntry = entries[entries.length - 1];
    for (const entry of entries) {
      if (entry.lowerStart <= at) startEntry = entry;
      else break;
    }
    let endEntry: LowerEntry | null = null;
    for (const entry of entries) {
      if (entry.lowerStart >= end) {
        endEntry = entry;
        break;
      }
    }
    const span: [number, number] = [startEntry.origStart, endEntry ? endEntry.origStart : text.length];
    const previous = spans[spans.length - 1];
    if (previous && span[0] < previous[1]) previous[1] = Math.max(previous[1], span[1]);
    else spans.push(span);
    from = end;
  }
  return spans;
}

function appendHighlighted(parent: HTMLElement, text: string, queryLower: string): void {
  let cursor = 0;
  for (const [start, end] of matchSpans(text, queryLower)) {
    if (start > cursor) parent.appendChild(document.createTextNode(text.slice(cursor, start)));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(start, end);
    parent.appendChild(mark);
    cursor = end;
  }
  if (cursor < text.length) parent.appendChild(document.createTextNode(text.slice(cursor)));
}

export function createSearchShell(): SearchShell {
  const overlay = el('div', 'gs-overlay');
  overlay.setAttribute('data-gs-overlay', '');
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
  close.setAttribute('data-gs-close', '');
  close.appendChild(icon('close'));
  head.appendChild(close);
  dialog.appendChild(head);

  const field = el('div', 'gs-field');
  field.appendChild(icon('search'));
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
  input.setAttribute('maxlength', '100');
  field.appendChild(input);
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
    button.setAttribute('data-gs-scope', scope);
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
  const shell: SearchShell = { overlay, dialog, input, tabs, scopeButtons, results, foot };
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
  // A loading state may carry a temporary min-height to keep the panel steady;
  // every settled state (empty/no-results/failure/results) drops it again.
  shell.results.style.minHeight = '';
  shell.results.replaceChildren();
  shell.results.removeAttribute('aria-busy');
  shell.results.setAttribute('data-state', kind);
  shell.foot.hidden = true;
  shell.input.setAttribute('aria-expanded', 'false');
  shell.input.removeAttribute('aria-activedescendant');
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

export function renderLoading(shell: SearchShell): void {
  const { state } = resetState(shell, 'loading');
  shell.results.setAttribute('aria-busy', 'true');
  state.setAttribute('role', 'status');
  state.setAttribute('aria-live', 'polite');
  const spinner = el('span', 'gs-spinner');
  spinner.setAttribute('aria-hidden', 'true');
  state.appendChild(spinner);
  state.appendChild(el('p', 'gs-state-text', SEARCH_COPY.loading));
}

export function renderNoResults(shell: SearchShell, scope: SearchScope): void {
  const { state } = resetState(shell, 'no-results');
  state.setAttribute('role', 'status');
  state.appendChild(stateIcon('search'));
  state.appendChild(el('p', 'gs-state-text', SEARCH_COPY[scope].noResults));
}

export function renderFailure(shell: SearchShell): void {
  const { state } = resetState(shell, 'failure');
  state.setAttribute('role', 'alert');
  state.appendChild(stateIcon('error'));
  state.appendChild(el('p', 'gs-state-text', SEARCH_COPY.failure));
  const retry = el('button', 'action primary gs-retry');
  retry.type = 'button';
  retry.setAttribute('data-gs-retry', '');
  retry.appendChild(icon('refresh'));
  retry.appendChild(document.createTextNode(SEARCH_COPY.retry));
  state.appendChild(retry);
}

function summaryText(
  scope: SearchScope,
  hasMore: boolean,
  totalLoaded: number,
  paginated: boolean,
): string {
  const copy = SEARCH_COPY[scope];
  if (hasMore) return copy.summaryShowing(totalLoaded);
  return paginated ? copy.summaryAll(totalLoaded) : copy.summaryFound(totalLoaded);
}

function makeOption(
  view: ResultsView,
  href: string,
  label: string,
  className: string,
  { hidden = false }: { hidden?: boolean } = {},
): HTMLAnchorElement {
  const link = el('a', className);
  // IDs follow DOM order across appended pages and are never reused; a line
  // that starts collapsed still owns its id and enters the selectable options
  // only when its group is expanded.
  link.id = `gs-opt-${view.nextOptionId}`;
  view.nextOptionId += 1;
  link.setAttribute('role', 'option');
  link.setAttribute('href', href);
  link.setAttribute('aria-label', label);
  link.setAttribute('aria-selected', 'false');
  link.setAttribute('data-loading-scene', 'generic');
  if (hidden) link.hidden = true;
  else view.options.push(link);
  return link;
}

function buildGroup(view: ResultsView, item: SearchItem, queryLower: string): HTMLDivElement {
  const group = el('div', 'gs-group');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', item.path);
  // File headers go to the file's directory page; only content lines open the
  // file (at the source line). The matched-line count badge is not shown.
  const header = makeOption(view, item.href, `打开 ${item.path} 所在目录`, 'gs-item gs-file');
  // Carries the root-relative path so the click handler can record which row
  // the destination directory page should center + highlight (BRW-04 record).
  header.setAttribute('data-gs-path', item.path);
  header.appendChild(icon('draft', 'gs-file-icon'));
  const path = el('span', 'gs-file-path');
  appendHighlighted(path, item.path, queryLower);
  header.appendChild(path);
  group.appendChild(header);

  const appendLine = (line: SearchItem['lines'][number], hidden: boolean): HTMLAnchorElement => {
    const row = makeOption(
      view,
      line.href,
      `打开 ${item.path} 第 ${line.line} 行`,
      'gs-item gs-line',
      { hidden },
    );
    const number = el('span', 'gs-line-no', String(line.line));
    number.setAttribute('aria-hidden', 'true');
    row.appendChild(number);
    const text = el('span', 'gs-line-text');
    appendHighlighted(text, line.text, queryLower);
    row.appendChild(text);
    group.appendChild(row);
    return row;
  };

  // First 3 matched lines are visible; the rest are rendered hidden and only
  // revealed by 展开全部 (they join the keyboard-selectable options on expand).
  for (const line of item.lines.slice(0, SEARCH_INITIAL_LINES)) appendLine(line, false);
  const rest = item.lines.slice(SEARCH_INITIAL_LINES);
  for (const line of rest) {
    const row = appendLine(line, true);
    row.setAttribute('data-gs-extra', '');
  }
  // Only when a file matched more lines than the server returns (cap 200) is a
  // truncation hint shown after expanding; ordinary files show every match.
  if (item.lineCount > item.lines.length) {
    const cap = el('p', 'gs-more', SEARCH_COPY.linesCapped(item.lines.length));
    cap.setAttribute('data-gs-cap', '');
    cap.hidden = true;
    group.appendChild(cap);
  }
  // The toggle sits after the matched lines: collapsed it follows the first 3
  // visible lines; expanded (and for the cap hint) it is the end of the group.
  if (rest.length > 0) {
    const expand = el('button', 'gs-expand');
    expand.type = 'button';
    expand.setAttribute('data-gs-expand', '');
    expand.setAttribute('aria-expanded', 'false');
    expand.textContent = SEARCH_COPY.expand;
    group.appendChild(expand);
  }
  return group;
}

/**
 * A directory hit is one option row: folder icon, path with a trailing slash,
 * no matched content lines and no 展开全部. It links to the parent directory
 * page and carries the directory path so the click handler records which
 * folder row to center + highlight; clicking never enters the directory.
 */
function buildDirectoryRow(view: ResultsView, item: SearchItem, queryLower: string): HTMLAnchorElement {
  const row = makeOption(view, item.href, `打开 ${item.path} 的上级目录`, 'gs-item gs-dir');
  row.setAttribute('data-gs-path', item.path);
  row.appendChild(icon('folder', 'gs-file-icon'));
  const path = el('span', 'gs-file-path');
  appendHighlighted(path, `${item.path}/`, queryLower);
  row.appendChild(path);
  return row;
}

/**
 * Append one page's results. `name` pages are a single path section of file and
 * directory rows (ranked globally by the server; files carry no content lines);
 * `content` pages are a single content section of file groups; `all` pages are
 * the legacy split (path matches first, then content-only matches).
 */
function appendSections(view: ResultsView, items: SearchItem[], queryLower: string, scope: SearchScope): void {
  const sections: Array<{ kind: 'path' | 'content'; items: SearchItem[] }> = [];
  if (scope === 'name') {
    sections.push({ kind: 'path', items });
  } else if (scope === 'content') {
    sections.push({ kind: 'content', items });
  } else {
    const pathItems = items.filter((item) => item.pathMatch);
    const contentItems = items.filter((item) => !item.pathMatch);
    if (pathItems.length > 0) sections.push({ kind: 'path', items: pathItems });
    if (contentItems.length > 0) sections.push({ kind: 'content', items: contentItems });
  }
  for (const { kind, items: sectionItems } of sections) {
    if (sectionItems.length === 0) continue;
    const section = el('div', 'gs-section');
    section.setAttribute('role', 'presentation');
    // Pages are appended whole so DOM order and option IDs stay in page order;
    // the kind lets CSS avoid a duplicate divider between same-kind sections.
    section.setAttribute('data-gs-section', kind);
    for (const item of sectionItems) {
      section.appendChild(
        item.kind === 'dir' ? buildDirectoryRow(view, item, queryLower) : buildGroup(view, item, queryLower),
      );
    }
    view.list.appendChild(section);
  }
}

/**
 * Pagination status row state. The row is a sibling after the listbox (never
 * an option), so the listbox keeps only options/groups; its status region
 * announces loading/failure. There is no button in the idle state; only a
 * failed page shows 重试 (callers move focus off the row before hiding it).
 */
export function setLoadMoreState(view: ResultsView, state: LoadMoreState): void {
  const { body, moreWrap, moreStatus, retryButton } = view;
  // There is no load-more button: scrolling to the bottom loads the next page.
  // The status row appears only while loading or after a failure (with 重试);
  // the idle-with-more and finished states show nothing below the list.
  moreWrap.hidden = state === 'more' || state === 'none';
  // ARIA boolean attributes need the literal value "true" (an empty
  // attribute value would read as false); remove it in every other state.
  if (state === 'loading') body.setAttribute('aria-busy', 'true');
  else body.removeAttribute('aria-busy');
  moreStatus.replaceChildren();
  moreStatus.hidden = state === 'more' || state === 'none';
  retryButton.hidden = state !== 'error';
  retryButton.disabled = false;
  if (state === 'loading') {
    const spinner = el('span', 'gs-spinner gs-more-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    moreStatus.appendChild(spinner);
    moreStatus.appendChild(document.createTextNode(SEARCH_COPY.loadingMore));
  } else if (state === 'error') {
    moreStatus.appendChild(icon('error', 'gs-more-icon'));
    moreStatus.appendChild(document.createTextNode(SEARCH_COPY.loadMoreError));
    retryButton.textContent = SEARCH_COPY.retry;
  }
}

/**
 * Render the first page of results and the hidden pagination status row. The
 * summary says 找到 N 个文件 when this page completes the walk and
 * 已显示 N 个文件 while more pages remain (loaded by scrolling to the bottom).
 */
export function renderResults(
  shell: SearchShell,
  items: SearchItem[],
  query: string,
  options: { scope: SearchScope; hasMore: boolean; totalLoaded: number },
): ResultsView {
  const queryLower = query.toLowerCase();
  applyScope(shell, options.scope);
  shell.results.style.minHeight = '';
  shell.results.replaceChildren();
  shell.results.removeAttribute('aria-busy');
  shell.results.setAttribute('data-state', 'results');
  const status = el('div', 'gs-status');
  const summary = el('p', 'gs-summary', summaryText(options.scope, options.hasMore, options.totalLoaded, false));
  summary.setAttribute('role', 'status');
  summary.setAttribute('aria-live', 'polite');
  status.appendChild(summary);
  shell.results.appendChild(status);

  const body = el('div', 'gs-body');
  body.id = 'gs-results';
  body.setAttribute('role', 'listbox');
  body.setAttribute('aria-labelledby', 'gs-title');
  const list = el('div', 'gs-list');
  list.setAttribute('role', 'presentation');
  body.appendChild(list);
  shell.results.appendChild(body);

  const moreWrap = el('div', 'gs-more-wrap');
  const moreStatus = el('span', 'gs-more-status');
  moreStatus.setAttribute('data-gs-more-status', '');
  moreStatus.setAttribute('role', 'status');
  moreStatus.setAttribute('aria-live', 'polite');
  moreStatus.hidden = true;
  const retryButton = el('button', 'action gs-more-retry');
  retryButton.type = 'button';
  retryButton.setAttribute('data-gs-more-retry', '');
  retryButton.hidden = true;
  retryButton.textContent = SEARCH_COPY.retry;
  moreWrap.appendChild(moreStatus);
  moreWrap.appendChild(retryButton);
  shell.results.appendChild(moreWrap);

  const view: ResultsView = {
    options: [],
    nextOptionId: 1,
    body,
    list,
    summary,
    moreWrap,
    moreStatus,
    retryButton,
    scope: options.scope,
  };
  appendSections(view, items, queryLower, options.scope);
  setLoadMoreState(view, options.hasMore ? 'more' : 'none');
  shell.foot.hidden = false;
  shell.input.setAttribute('aria-expanded', 'true');
  return view;
}

/**
 * Append one more page in place and update the summary. Existing nodes, option
 * IDs, selection and scroll position are left untouched.
 */
export function appendResults(
  view: ResultsView,
  items: SearchItem[],
  query: string,
  options: { hasMore: boolean; paginated: boolean; totalLoaded: number },
): void {
  if (items.length > 0) appendSections(view, items, query.toLowerCase(), view.scope);
  view.summary.textContent = summaryText(view.scope, options.hasMore, options.totalLoaded, options.paginated);
}

/**
 * Toggle one file group between its first 3 matched lines and every matched
 * line returned for the file. Extra lines keep their DOM/option ids and join or
 * leave `view.options` in place so keyboard selection follows the visible order.
 */
export function toggleExpanded(view: ResultsView, button: HTMLButtonElement): void {
  const group = button.closest('.gs-group');
  if (!group) return;
  const extra = Array.from(group.querySelectorAll<HTMLAnchorElement>('.gs-line[data-gs-extra]'));
  const cap = group.querySelector<HTMLParagraphElement>('[data-gs-cap]');
  const expanded = button.getAttribute('aria-expanded') === 'true';
  if (!expanded) {
    const visible = Array.from(group.querySelectorAll<HTMLAnchorElement>('.gs-line:not([hidden])'));
    const last = visible[visible.length - 1];
    const insertAt = last ? view.options.indexOf(last) + 1 : view.options.length;
    extra.forEach((line, index) => {
      line.hidden = false;
      view.options.splice(insertAt + index, 0, line);
    });
    if (cap) cap.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    button.textContent = SEARCH_COPY.collapse;
    return;
  }
  for (const line of extra) {
    const at = view.options.indexOf(line);
    if (at >= 0) view.options.splice(at, 1);
    line.hidden = true;
  }
  if (cap) cap.hidden = true;
  button.setAttribute('aria-expanded', 'false');
  button.textContent = SEARCH_COPY.expand;
}
export function isSearchResponse(value: unknown): value is SearchResponse {
  if (typeof value !== 'object' || value === null) return false;
  const data = value as Record<string, unknown>;
  if (!Array.isArray(data.items) || typeof data.partial !== 'boolean') return false;
  if (typeof data.stop !== 'string' || typeof data.scannedFiles !== 'number' || typeof data.tookMs !== 'number') {
    return false;
  }
  // Pagination fields are mandatory: hasMore must name the next cursor, and a
  // terminal page must carry null (a malformed response fails the search).
  if (typeof data.hasMore !== 'boolean') return false;
  if (data.hasMore) {
    if (typeof data.nextCursor !== 'string' || data.nextCursor.length === 0) return false;
  } else if (data.nextCursor !== null) {
    return false;
  }
  for (const raw of data.items) {
    if (typeof raw !== 'object' || raw === null) return false;
    const item = raw as Record<string, unknown>;
    if (item.kind !== 'file' && item.kind !== 'dir') return false;
    if (typeof item.path !== 'string' || typeof item.href !== 'string' || typeof item.pathMatch !== 'boolean') {
      return false;
    }
    if (typeof item.lineCount !== 'number' || !Array.isArray(item.lines)) return false;
    // Directory hits are path-only: always path matches, never content lines.
    if (item.kind === 'dir' && (item.pathMatch !== true || item.lineCount !== 0 || item.lines.length !== 0)) {
      return false;
    }
    for (const rawLine of item.lines) {
      if (typeof rawLine !== 'object' || rawLine === null) return false;
      const line = rawLine as Record<string, unknown>;
      if (typeof line.line !== 'number' || typeof line.text !== 'string' || typeof line.href !== 'string') {
        return false;
      }
    }
  }
  return true;
}
