/**
 * Public view entry for global search. The implementation is split by
 * responsibility under `./view/`: `types.ts`, `copy.ts`, `helpers.ts`,
 * `text.ts` (match windows), `shell.ts` (modal shell and block states),
 * `rows.ts` (windowed list), `stream.ts` (streaming/restore lifecycle) and
 * `parse.ts` (NDJSON event parsing).
 */
export * from "./view/types";
export { SEARCH_COPY, SEARCH_FLAT_BUFFER, SEARCH_FLAT_ROW_FALLBACK, SEARCH_NAME_BEFORE, SEARCH_NAME_CHARS, SEARCH_SNIPPET_BEFORE, SEARCH_SNIPPET_CHARS } from "./view/copy";
export { applyScope, createSearchShell, renderEmpty, renderFailure, renderNoResults, setStreamRow } from "./view/shell";
export { appendStreamHit, disposeResultsView, finishStream, renderContentRestore, renderNameRestore, renderStreaming } from "./view/stream";
export { isSearchItem, parseSearchEvent } from "./view/parse";
