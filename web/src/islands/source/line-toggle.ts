// Click-to-toggle for a persistent plain `#L<n>` line target: clicking the
// current line's gutter anchor again removes the hash and clears the highlight
// with replaceState (no reload, scroll change or new history entry). Range
// targets, other lines and modified/middle clicks keep their native behavior.
// `:target` survives `replaceState` (the fragment target is only refreshed by
// navigation), so the target anchor is swapped for an identical fresh node;
// when it held focus the replacement keeps it without scrolling.

import { DOM_SELECTORS, queryDom } from "../../contracts/dom";
import type { IslandCleanup } from "../../types";
import { syncSourceLineTargets } from "./line-target";
import { clearPlainLineTargetHash, parseTargetHash } from "./target-range";

const LINE_ANCHOR_ID = /^L(\d+)$/;

/** True when the event is a plain activation of the current plain line target's gutter anchor. */
function isCurrentPlainLineClick(event: MouseEvent, anchor: Element): boolean {
  if (event.defaultPrevented) return false;
  if (
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return false;
  }
  if (!anchor.id) return false;
  const visibleWrap = queryDom<HTMLElement>(document, DOM_SELECTORS.sourceWrapVisible);
  if (!visibleWrap || !visibleWrap.contains(anchor)) return false;
  if (!anchor.closest(DOM_SELECTORS.gutter)) return false;
  const id = LINE_ANCHOR_ID.exec(anchor.id);
  if (!id) return false;
  const parsed = parseTargetHash(window.location.hash);
  if (!parsed || parsed.match) return false;
  return Number.parseInt(id[1], 10) === parsed.line;
}

/**
 * Install the document-level line-number toggle listener for a mounted source
 * view (small, chunked and small/large formatted views): activating the current
 * persistent plain `#L<n>` line number prevents the native fragment jump,
 * strips the hash and re-syncs the mounted line targets so overlays, gutter
 * marks, range timers and scroll rAFs clear without changing scroll or focus.
 */
export function installSourceLineToggle(): IslandCleanup {
  const onClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest<HTMLAnchorElement>("a");
    if (!anchor || !isCurrentPlainLineClick(event, anchor)) return;
    const heldFocus = document.activeElement === anchor;
    event.preventDefault();
    clearPlainLineTargetHash();
    syncSourceLineTargets();
    // `:target` still matches the old node after replaceState; a fresh node
    // clears it so the gutter line number is no longer painted as the target.
    const fresh = anchor.cloneNode(true) as HTMLAnchorElement;
    anchor.replaceWith(fresh);
    if (heldFocus) fresh.focus({ preventScroll: true });
  };
  document.addEventListener("click", onClick);
  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    document.removeEventListener("click", onClick);
  };
}
