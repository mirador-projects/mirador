// Global-search session and saved-page records (in-memory only).

import type { ModalHandle } from '../ui/modal';
import type { FlatRow, ResultsView, SearchFailure, SearchNameItem, SearchScope, SearchShell } from './view';

export type SessionState = 'empty' | 'streaming' | 'done' | 'failed' | 'restored';

/** Record phase: interrupted while streaming, done/failed once settled. */
export type ResultPhase = 'done' | 'interrupted' | 'failed';

export interface SavedSearchBase {
  query: string;
  scope: SearchScope;
  total: number;
  scrollTop: number;
  phase: ResultPhase;
  /** Failure kind of a failed page (503 busy vs other), kept so reopened failures show the same copy. */
  failure: SearchFailure;
}

/** Name-scope record: full hit items in arrival order. */
export interface SavedNameSearch extends SavedSearchBase {
  scope: 'name';
  items: SearchNameItem[];
}

/** Content-scope record: full matched-line rows in arrival order. */
export interface SavedContentSearch extends SavedSearchBase {
  scope: 'content';
  rows: FlatRow[];
}

/** Last search session kept in memory only (never persisted across page loads). */
export type SavedSearch = SavedNameSearch | SavedContentSearch;

export interface SearchSession {
  shell: SearchShell;
  handle: ModalHandle | null;
  prefix: string;
  /** Active tab / scope of the next explicit search; switching never starts or aborts one. */
  scope: SearchScope;
  controller: AbortController | null;
  seq: number;
  view: ResultsView | null;
  /** Result page per tab; switching swaps these and closing keeps them for the next open. */
  pages: Partial<Record<SearchScope, SavedSearch>>;
  closed: boolean;
  /** Scope of the last explicitly started search (the displayed stream/results). */
  lastScope: SearchScope;
  /** Trimmed query of the last explicitly started search (not the input draft). */
  query: string;
  /** Hits received by the current stream (the summary count). */
  received: number;
  state: SessionState;
  /** Record phase: interrupted while streaming, done/failed once settled. */
  phase: ResultPhase | null;
  /** Failure kind of the current failed page (503 busy vs other). */
  failure: SearchFailure;
}
