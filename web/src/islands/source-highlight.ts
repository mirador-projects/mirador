/**
 * Public entry for source highlighting and `#L` line targeting.
 *
 * The implementation lives under `./source/`: `highlight.ts` (small/large/
 * Markdown/formatted views), `lazy-highlight.ts` (chunked idle queue),
 * `target-range.ts` (`#L`/`#L..C..` parsing, geometry and overlays),
 * `line-target.ts` (small view mount) and `chunked.ts` (server-chunked
 * and large formatted views). Gutter line numbers are plain, non-clickable
 * positioning points; `#L` targets come from search or deep links.
 */
export { highlightFormatted, highlightSmallSource } from "./source/highlight";
export { lazyHighlightChunks } from "./source/lazy-highlight";
export { mountSmallLineTarget, syncSourceLineTargets } from "./source/line-target";
export { mountChunkedLineTarget, mountChunkedSource } from "./source/chunked";
