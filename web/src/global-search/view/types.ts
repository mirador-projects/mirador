// Search event/item types, shell and windowed-results view shapes.

export interface SearchLineHit {
  kind: 'line';
  path: string;
  line: number;
  text: string;
  href: string;
  /** False when the file exceeds --max-preview: the link only opens the file. */
  locate: boolean;
}

/** One name-scope hit (file or directory row); name hits never carry content lines. */
export interface SearchNameItem {
  kind: 'file' | 'dir';
  path: string;
  href: string;
  pathMatch: boolean;
  lineCount: number;
  lines: unknown[];
}

export type SearchItem = SearchLineHit | SearchNameItem;

/** One parsed NDJSON stream event from the single search stream API. */
export type SearchEvent =
  | { type: 'hit'; item: SearchItem }
  | { type: 'progress'; scannedFiles: number }
  | { type: 'done'; stop: string; scannedFiles: number; tookMs: number }
  | { type: 'error'; error: string };

export type SearchScope = 'name' | 'content';

/** Failure kind: HTTP 503 busy shows the busy copy; everything else keeps the generic copy. */
export type SearchFailure = 'generic' | 'busy';

export interface SearchShell {
  overlay: HTMLDivElement;
  dialog: HTMLDivElement;
  input: HTMLInputElement;
  tabs: HTMLDivElement;
  scopeButtons: Record<SearchScope, HTMLButtonElement>;
  results: HTMLDivElement;
  foot: HTMLDivElement;
  /** Leading magnifier button; clicking it submits the current query. */
  searchButton: HTMLButtonElement;
  /** Visible primary 搜索 button at the end of the field; same submit action. */
  searchTextButton: HTMLButtonElement;
}

/** One content-scope row: the full physical line is kept for restore/search. */
export interface FlatRow {
  path: string;
  fileName: string;
  line: number;
  text: string;
  href: string;
  locate: boolean;
}

/** Rendered results: streamed hits append to this view in place. */
export interface ResultsView {
  /** Scope this page was rendered for; copy and row layout depend on it. */
  scope: SearchScope;
  /** Lowercased query used to highlight and to build each row's display window. */
  queryLower: string;
  body: HTMLDivElement;
  list: HTMLDivElement;
  summary: HTMLParagraphElement;
  moreWrap: HTMLDivElement;
  moreStatus: HTMLSpanElement;
  retryButton: HTMLButtonElement;
  /** Name scope: full hit data in arrival order (never truncated). */
  items: SearchNameItem[];
  /** Content scope: full matched-line data in arrival order (never truncated). */
  rows: FlatRow[];
  /** Number of received results (items.length / rows.length). */
  total: number;
  /** Fixed row height read from the `--gs-flat-row-h` CSS variable. */
  rowHeight: number;
  /** Rendered row nodes keyed by row index (current window). */
  rowNodes: Map<number, HTMLAnchorElement>;
  /** Pending animation frame coalescing summary/window updates. */
  raf: number | null;
  /** Latest streamed count waiting to be written to the summary. */
  pendingReceived: number | null;
  /** True once the view was disposed; no further renders happen. */
  disposed: boolean;
  /** Teardown for the scroll/resize listeners. */
  dispose: (() => void) | null;
}

/** Fixed bottom status row: searching (spinner + 正在搜索…), failed (+ 重试) or hidden. */
export type StreamRowState = 'searching' | 'failed' | 'none';
