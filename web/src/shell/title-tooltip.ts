/**
 * Desktop topbar title tooltip (UI-01).
 *
 * The centered file name in the topbar is single-line with an ellipsis. Only
 * when the heading is actually truncated (`scrollWidth > clientWidth`) does
 * hovering the title show the full name in the shared body-level tooltip,
 * placed below the topbar and wrapping long file names. Touch and ≤900px
 * layouts never mount it: there the full name already lives in the page title
 * under the topbar (the breadcrumb's current item).
 *
 * Events are delegated from the document because the client router creates,
 * updates and removes `.topbar-title` while navigating between pages.
 */
import type { IslandCleanup } from '../types';
import { FloatingTooltip } from '../ui/tooltip';
import { ROUTE_CHANGE_EVENT } from '../contracts/island-events';
import { DATA_ATTRS, DOM_SELECTORS, attrSelector } from '../contracts/dom';

const TITLE_TOOLTIP_QUERY = '(hover: hover) and (min-width: 901px)';
const TITLE_TOOLTIP_GAP = 8;
const TITLE_TOOLTIP_MARGIN = 8;

function titleOf(target: EventTarget | null): { host: HTMLElement; heading: HTMLElement } | null {
  if (!(target instanceof Element)) return null;
  const host = target.closest<HTMLElement>(DOM_SELECTORS.topbarTitle);
  if (!host) return null;
  const heading = host.querySelector<HTMLElement>('h1');
  return heading ? { host, heading } : null;
}

function isTruncated(heading: HTMLElement): boolean {
  return heading.scrollWidth > heading.clientWidth;
}

export function mountTitleTooltip(): IslandCleanup {
  if (document.querySelector(attrSelector(DATA_ATTRS.titleTooltip))) return () => {};
  const tooltip = new FloatingTooltip({
    id: 'title-tooltip',
    className: 'ui-tooltip title-tooltip',
    marker: DATA_ATTRS.titleTooltip,
    hoverQuery: TITLE_TOOLTIP_QUERY,
    side: 'below',
    gap: TITLE_TOOLTIP_GAP,
    margin: TITLE_TOOLTIP_MARGIN,
    belowContainer: DOM_SELECTORS.topbar,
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
  // Route changes (`mirador:route-change`) replace the breadcrumb/title; never leave a stale bubble.
  document.addEventListener(ROUTE_CHANGE_EVENT, tooltip.onScroll, { signal });

  document.addEventListener(
    'pointerover',
    (event) => {
      if (event.pointerType === 'touch') return;
      const found = titleOf(event.target);
      if (!found) return;
      if (tooltip.isShowing(found.host)) return;
      if (!isTruncated(found.heading)) {
        tooltip.hide();
        return;
      }
      tooltip.onPointerEnter(found.host, event, found.heading.textContent ?? '');
    },
    { signal },
  );
  document.addEventListener(
    'pointerout',
    (event) => {
      if (event.pointerType === 'touch') return;
      const found = titleOf(event.target);
      if (!found) return;
      const next = event.relatedTarget;
      if (next instanceof Node && found.host.contains(next)) return;
      tooltip.onPointerLeave(found.host, event);
    },
    { signal },
  );
  document.addEventListener('pointerdown', (event) => tooltip.onPointerDown(event), { signal });

  return () => {
    controller.abort();
    tooltip.dispose();
  };
}
