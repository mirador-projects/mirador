/**
 * Root selection page tooltip island (UI-13).
 *
 * Hovering or keyboard-focusing a whole root card always shows the full root
 * name in a body-level portal (it is never clipped by the card's overflow).
 * The portal follows the card rectangle, flips below when the viewport top is
 * too tight, clamps to the viewport, and closes on leave/blur/Escape/scroll/
 * resize. Touch and ≤640px devices keep the server-rendered full name and never
 * mount a visible tooltip; reduced-motion users get the same tooltip without
 * transitions. The tooltip is decorative (`aria-hidden`), so the link's
 * accessible name stays just the root name.
 *
 * The portal/lifecycle itself lives in `web/src/ui/tooltip.ts` and is shared
 * with the desktop topbar title tooltip (UI-01).
 */
import type { IslandCleanup } from '../types';
import { DATA_ATTRS, DOM_SELECTORS, attrSelector, queryDom, queryDomAll } from '../contracts/dom';
import { bindFloatingTooltip, FloatingTooltip } from '../ui/tooltip';

const TOOLTIP_QUERY = '(hover: hover) and (min-width: 641px)';
const TOOLTIP_GAP = 8;
const VIEWPORT_MARGIN = 8;
/// Matches `.root-card:hover { transform: translateY(-3px) }`; the tooltip is
/// placed against the lifted card, not its pre-hover rectangle.
const HOVER_LIFT = 3;

function rootNameOf(card: HTMLAnchorElement): string {
  return card.getAttribute(DATA_ATTRS.rootName) ?? queryDom(card, DOM_SELECTORS.rootCardName)?.textContent ?? '';
}

export function mountRoots(): IslandCleanup {
  const grid = queryDom<HTMLElement>(document, DOM_SELECTORS.rootsGrid);
  if (!grid) return () => {};
  // The roots island is page-scoped (not a singleton); guard a double mount
  // so only one portal exists.
  if (queryDom(document, attrSelector(DATA_ATTRS.rootsTooltip))) return () => {};
  const cards = queryDomAll<HTMLAnchorElement>(grid, attrSelector(DATA_ATTRS.rootCard));
  if (cards.length === 0) return () => {};

  const tooltip = new FloatingTooltip({
    id: 'roots-tooltip',
    className: 'ui-tooltip roots-tooltip',
    marker: DATA_ATTRS.rootsTooltip,
    hoverQuery: TOOLTIP_QUERY,
    side: 'above',
    gap: TOOLTIP_GAP,
    margin: VIEWPORT_MARGIN,
    widthVar: '--roots-tip-card-width',
    hoverLift: HOVER_LIFT,
  });
  const controller = new AbortController();
  const { signal } = controller;
  document.addEventListener('keydown', (event) => tooltip.handleKeydown(event), {
    capture: true,
    signal,
  });
  window.addEventListener('scroll', tooltip.onScroll, { capture: true, passive: true, signal });
  window.addEventListener('resize', tooltip.onScroll, { signal });
  window.addEventListener('blur', tooltip.onScroll, { signal });

  for (const card of cards) {
    bindFloatingTooltip(tooltip, card, { text: () => rootNameOf(card), signal });
  }

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    controller.abort();
    tooltip.dispose();
  };
}
