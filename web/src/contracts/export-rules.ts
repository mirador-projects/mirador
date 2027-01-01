/**
 * Typed client access to the shared export rules contract (`export-rules.json`).
 *
 * The JSON file is the single source shared with Rust; this wrapper only
 * exposes typed constants and validates that required marker names exist.
 */
import manifest from './export-rules.json';

export type ExportDocKind = 'markdown' | 'html';

export interface ExportDefaults {
  readonly maxBytes: number;
  readonly maxPages: number;
  readonly maxDepth: number;
}

export const EXPORT_RULES = manifest;

export const EXPORT_DEFAULTS: ExportDefaults = Object.freeze({
  maxBytes: manifest.exportDefaults.maxBytes,
  maxPages: manifest.exportDefaults.maxPages,
  maxDepth: manifest.exportDefaults.maxDepth,
});

export const HIGHLIGHT_SKIP_CHARS: number = manifest.highlightSkipChars;
export const COPY_FEEDBACK_MS: number = manifest.copyFeedbackMs;

const DOC_EXTENSION_ENTRIES: Array<[string, ExportDocKind]> = Object.entries(
  manifest.docExtensions,
).flatMap(([kind, extensions]) =>
  extensions.map((ext) => [ext.toLowerCase(), kind as ExportDocKind] as [string, ExportDocKind]),
);

/** Lower-case extension -> export document kind (from the shared contract). */
export const DOC_EXTENSION_KINDS: Readonly<Record<string, ExportDocKind>> =
  Object.freeze(Object.fromEntries(DOC_EXTENSION_ENTRIES));

export const INTERNAL_QUERY: string = manifest.queryMarkers.internal;
export const INTERNAL_QUERY_MARKERS: readonly string[] = Object.freeze([
  ...manifest.queryMarkers.shellExcluded,
]);
export const RESERVED_QUERY_MARKERS: readonly string[] = Object.freeze([
  ...manifest.queryMarkers.reserved,
]);
export const INTERNAL_MARKER_VALUES: readonly string[] = Object.freeze([
  ...manifest.queryMarkers.values,
]);

function contractMarker(name: string): string {
  const known =
    manifest.queryMarkers.internal === name ||
    manifest.queryMarkers.values.includes(name) ||
    manifest.queryMarkers.reserved.includes(name) ||
    manifest.queryMarkers.shellExcluded.includes(name);
  if (!known) {
    throw new Error(`export-rules.json queryMarkers is missing required marker: ${name}`);
  }
  return name;
}

/** Marker values used by the client export/offline handlers. */
export const EXPORT_QUERY_MARKERS = Object.freeze({
  asset: contractMarker('asset'),
  export: contractMarker('export'),
  offline: contractMarker('offline'),
});

/** Download query key excluded by the router and the legacy overlay. */
export const DOWNLOAD_QUERY = contractMarker('download');
