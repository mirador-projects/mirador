/**
 * Cross-island event names, payload types and page-capability helpers.
 *
 * Islands cooperate without importing each other: dispatchers and listeners
 * both reference these constants so the DOM event contract has one source.
 * Shared protocols live under `web/src/contracts/`; shell and global-search
 * consume them without depending on `islands/`.
 */
import { DATA_ATTRS } from './dom';

/** Announce that the source view switched between raw and formatted text. */
export const SOURCE_FORMAT_CHANGE_EVENT = "mirador:source-format-change";

/** A code block finished highlighting (bubbles from the `<code>` element). */
export const HIGHLIGHTED_EVENT = "mirador:highlighted";

/** The client router rendered a new page and replaced the page chrome. */
export const ROUTE_CHANGE_EVENT = "mirador:route-change";

/** Detail carried by {@link ROUTE_CHANGE_EVENT}. */
export interface RouteChangeDetail {
  url: string;
  pathname: string;
  search: string;
  hash: string;
}

/** Island name marking the page's file-tools (copy file, find) capability. */
export const FILE_TOOLS_ISLAND = "filetools";

/**
 * Whether the server-rendered page manifest includes an island. Keeps the
 * `body[data-islands]` manifest format in one place for islands that only
 * cooperate when a sibling island is mounted.
 */
export function pageHasIsland(name: string): boolean {
  const manifest = document.body?.getAttribute(DATA_ATTRS.islands) || "";
  return manifest.split(/\s+/).includes(name);
}
