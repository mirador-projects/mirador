/**
 * Shared scroll-rail layout contract for the card scrollbar island and the
 * source minimap island.
 *
 * Only one island owns the card's scroll rail on a given viewport:
 * - `minimap` owns normal source pages on desktop (it draws both the minimap
 *   column and the rail);
 * - `scrollbar` owns every other page and source pages at ≤900px.
 *
 * Ownership, rail geometry and the find-panel / back-to-top offsets live here
 * so the two islands cannot drift apart. The active owner is mirrored on
 * `documentElement[data-rail-owner]`; only this module writes the inline
 * `right` offsets, `--minimap-reserve` and the `has-card-scrollbar` body class.
 */

import { DATA_ATTRS, DATA_VALUES, DOM_SELECTORS, queryDom } from "../contracts/dom";

export const RAIL_WIDTH = 10;
export const RAIL_INSET = 10;
export const BOTTOM_GAP = 8;
export const EDGE_GAP = 14;
export const TOTOP_GAP = 12;
export const RESERVE_TAIL_GAP = 8;
export const RAIL_MOBILE_QUERY = "(max-width: 900px)";
export const BODY_RAIL_CLASS = "has-card-scrollbar";
export const RAIL_OWNER_ATTR = DATA_ATTRS.railOwner;

export type RailOwner = "minimap" | "scrollbar";

export interface RailParts {
  card: HTMLElement;
  main: HTMLElement;
  head: HTMLElement | null;
  findPanel: HTMLElement | null;
  totop: HTMLElement | null;
}

/** Resolve the documented DOM contract once: card, its main, head, find, totop. */
export function readRailParts(): RailParts | null {
  const card = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);
  const main = card?.parentElement ?? null;
  if (!card || !main) return null;
  return {
    card,
    main,
    head: queryDom<HTMLElement>(card, DOM_SELECTORS.islandHead),
    findPanel: queryDom<HTMLElement>(document, DOM_SELECTORS.findPanel),
    totop: queryDom<HTMLElement>(document, DOM_SELECTORS.toTop),
  };
}

/** Page-type rule (single source): normal source pages use the minimap rail. */
export function isSourceMinimapPage(body: HTMLElement = document.body): boolean {
  return (
    body.getAttribute(DATA_ATTRS.page) === DATA_VALUES.page.source &&
    body.getAttribute(DATA_ATTRS.sourceLite) !== DATA_VALUES.toggle.on
  );
}

export function isRailMobile(): boolean {
  return window.matchMedia(RAIL_MOBILE_QUERY).matches;
}

/** Who owns the rail right now? Replaces duplicated page-type/breakpoint checks. */
export function railOwner(body: HTMLElement = document.body): RailOwner {
  return isSourceMinimapPage(body) && !isRailMobile() ? "minimap" : "scrollbar";
}

export interface RailGeometry {
  mainRect: DOMRect;
  cardLeft: number;
  cardTop: number;
  headHeight: number;
  contentRight: number;
  railLeft: number;
  railTop: number;
  railHeight: number;
}

/** Measure the rail column inside the island edge (shared by both owners). */
export function measureRail(parts: RailParts): RailGeometry {
  const { card, main, head } = parts;
  const mainRect = main.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  const cardLeft =
    card.offsetParent === main ? card.offsetLeft : cardRect.left - mainRect.left;
  const cardTop =
    card.offsetParent === main ? card.offsetTop : cardRect.top - mainRect.top;
  const headHeight = head ? head.offsetHeight : 0;
  const contentRight = cardLeft + card.clientLeft + card.clientWidth;
  // Keep the thumb inside the island's rounded corners and clearly off the edge.
  const railLeft = Math.round(contentRight - RAIL_WIDTH - RAIL_INSET);
  // Pages without a sticky header start just below the island's rounded top edge.
  const topGap = headHeight > 0 ? 0 : BOTTOM_GAP;
  const railTop = Math.round(cardTop + card.clientTop + headHeight + topGap);
  const railHeight = Math.round(
    Math.max(0, card.clientHeight - headHeight - topGap - BOTTOM_GAP),
  );
  return { mainRect, cardLeft, cardTop, headHeight, contentRight, railLeft, railTop, railHeight };
}

/** Find-panel offset: left of the rail, and left of the minimap column when present. */
export function railFindRight(minimapWidth = 0, minimapGap = 0): number {
  return RAIL_WIDTH + RAIL_INSET + EDGE_GAP + minimapGap + minimapWidth;
}

/** Back-to-top offset: keep it left of the rail column (or minimap host). */
export function railTotopRight(
  geometry: RailGeometry,
  columnLeft: number,
  gap: number,
): number {
  return Math.round(window.innerWidth - geometry.mainRect.left - columnLeft + gap);
}

/** Reserve the right-hand minimap column before/while the minimap boots. */
export function railReserve(minimapWidth: number, minimapGap: number): number {
  return Math.round(RAIL_WIDTH + RAIL_INSET + minimapGap + minimapWidth + RESERVE_TAIL_GAP);
}

export function setMinimapReserve(px: number | null): void {
  const root = document.documentElement.style;
  if (px === null) root.removeProperty("--minimap-reserve");
  else root.setProperty("--minimap-reserve", `${px}px`);
}

/** Claim rail ownership explicitly (body class hides the native scrollbar). */
export function claimRail(owner: RailOwner): void {
  document.documentElement.setAttribute(RAIL_OWNER_ATTR, owner);
  document.body.classList.add(BODY_RAIL_CLASS);
}

/**
 * Release ownership. Only the current owner clears the layout; a late cleanup
 * from the previous owner therefore cannot wipe the new owner's offsets.
 * Returns true when this owner released the rail.
 */
export function releaseRail(
  owner: RailOwner,
  options: { parts?: RailParts | null; reserve?: boolean } = {},
): boolean {
  let released = false;
  if (document.documentElement.getAttribute(RAIL_OWNER_ATTR) === owner) {
    released = true;
    if (options.parts) clearRailAvoidance(options.parts);
    document.documentElement.removeAttribute(RAIL_OWNER_ATTR);
    document.body.classList.remove(BODY_RAIL_CLASS);
  }
  if (options.reserve) setMinimapReserve(null);
  return released;
}

export function clearRailAvoidance(parts: RailParts | null): void {
  if (!parts) return;
  parts.findPanel?.style.removeProperty("right");
  parts.totop?.style.removeProperty("right");
}

/** Generic card scrollbar owns the rail: offsets relative to the rail only. */
export function applyScrollbarRail(parts: RailParts, geometry: RailGeometry): void {
  if (parts.findPanel) {
    parts.findPanel.style.right = `${railFindRight()}px`;
  }
  if (parts.totop) {
    parts.totop.style.right = `${railTotopRight(geometry, geometry.railLeft, TOTOP_GAP)}px`;
  }
  setMinimapReserve(null);
  claimRail("scrollbar");
}

/** Source minimap owns the rail: offsets clear the minimap column as well. */
export function applyMinimapRail(
  parts: RailParts,
  geometry: RailGeometry,
  hostLeft: number,
  minimapWidth: number,
  minimapGap: number,
): void {
  if (parts.findPanel) {
    parts.findPanel.style.right = `${railFindRight(minimapWidth, minimapGap)}px`;
  }
  if (parts.totop) {
    parts.totop.style.right = `${railTotopRight(geometry, hostLeft, EDGE_GAP)}px`;
  }
  setMinimapReserve(railReserve(minimapWidth, minimapGap));
  claimRail("minimap");
}
