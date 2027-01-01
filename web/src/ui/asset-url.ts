/**
 * Shared embedded-asset URLs and internal-query markers.
 *
 * Server pages expose the embedded asset version through
 * `body[data-asset-version]` (application shell, offline and export documents)
 * or through the versioned `app.js` script tag. `assetUrl` is the single place
 * that appends the internal `__mirador=asset` marker and version. Router
 * internals live here too so `/_assets/` and the internal query markers have
 * one client-side definition.
*/
import {
  DOWNLOAD_QUERY as CONTRACT_DOWNLOAD_QUERY,
  EXPORT_QUERY_MARKERS,
  INTERNAL_QUERY as CONTRACT_INTERNAL_QUERY,
  INTERNAL_QUERY_MARKERS as CONTRACT_SHELL_EXCLUDED_MARKERS,
} from "../contracts/export-rules";
import { DATA_ATTRS } from '../contracts/dom';

/** Path prefix for embedded assets served with the internal marker. */
export const ASSET_PATH_PREFIX = "/_assets/";

/** Internal query key used to opt into internal handlers (`__mirador=...`). */
export const INTERNAL_QUERY = CONTRACT_INTERNAL_QUERY;

/** Internal query value selecting the embedded asset handler. */
export const ASSET_MARKER = EXPORT_QUERY_MARKERS.asset;

/** Values used with `__mirador` by the client and offline/export handlers. */
export const INTERNAL_MARKERS = EXPORT_QUERY_MARKERS;

/**
 * Query markers the app shell leaves to the browser lifecycle: internal
 * handlers (`__mirador`) plus downloads, archive preparation and zip tokens.
 * Derived from the shared export-rules contract (same values as the server's
 * shell exclusions in `src/http/app_shell.rs::maybe_shell_response`).
 */
export const INTERNAL_QUERY_MARKERS = CONTRACT_SHELL_EXCLUDED_MARKERS;

/** Download query key excluded by both the router and the legacy overlay. */
export const DOWNLOAD_QUERY = CONTRACT_DOWNLOAD_QUERY;

/** Build an embedded asset URL, appending the asset version when known. */
export function assetUrl(name: string, version = ""): string {
  const suffix = version ? `&v=${encodeURIComponent(version)}` : "";
  return `${ASSET_PATH_PREFIX}${name}?${INTERNAL_QUERY}=${ASSET_MARKER}${suffix}`;
}

/** Mark a URL as an internal handler request (`__mirador=<marker>`). */
export function withInternalMarker(url: URL, marker: string): URL {
  url.searchParams.set(INTERNAL_QUERY, marker);
  return url;
}

function versionFromUrl(url: string): string {
  const match = /[?&]v=([^&#]+)/.exec(url);
  return match ? decodeURIComponent(match[1]) : "";
}

/** Embedded asset version from the page shell, or "" before it is exposed. */
export function assetVersion(): string {
  const fromBody = document.body.getAttribute(DATA_ATTRS.assetVersion) || "";
  if (fromBody) return fromBody;
  const script = document.querySelector<HTMLScriptElement>(
    `script[src*="${ASSET_PATH_PREFIX}app.js"]`,
  );
  if (script) {
    const value = versionFromUrl(script.getAttribute("src") || "");
    if (value) return value;
  }
  const link = document.querySelector<HTMLLinkElement>(
    `link[href*="${INTERNAL_QUERY}=${ASSET_MARKER}"]`,
  );
  if (!link) return "";
  try {
    return new URL(link.href, location.href).searchParams.get("v") || "";
  } catch {
    return "";
  }
}

/** True when a pathname belongs to the embedded asset route. */
export function isAssetPath(pathname: string): boolean {
  return pathname.startsWith(ASSET_PATH_PREFIX);
}
