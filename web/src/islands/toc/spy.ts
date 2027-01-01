// Scroll-spy and active-item visibility hooks for the TOC (rail ticks, floating
// popover and inline island list).

import { useEffect } from "preact/hooks";
import { DATA_ATTRS, DOM_SELECTORS } from "../../contracts/dom";
import type { Heading } from "./types";
import { contentScroller, fixedHeadOffset, headingOffset } from "./scroll";

/** Scroll-spy: keep the heading nearest the sticky offset active. */
export function useScrollSpy(
  headings: Heading[],
  pendingSelectRef: { current: { id: string; top: number } | null },
  setActive: (updater: (current: string) => string) => void,
): void {
  useEffect(() => {
    let scheduled = false;
    let frame = 0;
    function spy(): void {
      const scroller = contentScroller();
      const currentTop = scroller ? scroller.scrollTop : window.scrollY;
      const pending = pendingSelectRef.current;
      if (pending) {
        if (Math.abs(currentTop - pending.top) <= 2) {
          pendingSelectRef.current = null;
          return;
        }
        pendingSelectRef.current = null;
      }
      const offset = scroller
        ? scroller.getBoundingClientRect().top + fixedHeadOffset()
        : headingOffset();
      let next = headings[0]?.id || "";
      for (const heading of headings) {
        const element = document.getElementById(heading.id);
        if (!element) continue;
        if (element.getBoundingClientRect().top <= offset) next = heading.id;
        else break;
      }
      if (headings.length > 0) {
        const root = document.documentElement;
        const atBottom = scroller
          ? scroller.scrollHeight - scroller.clientHeight > 0 &&
            scroller.scrollTop >=
              scroller.scrollHeight - scroller.clientHeight - 1
          : root.scrollHeight - window.innerHeight > 0 &&
            window.scrollY + window.innerHeight >= root.scrollHeight - 1;
        if (atBottom) next = headings[headings.length - 1].id;
      }
      setActive((current) => (current === next ? current : next));
    }
    function schedule(): void {
      if (scheduled) return;
      scheduled = true;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        scheduled = false;
        spy();
      });
    }
    function onVisibility(): void {
      if (!document.hidden) spy();
    }
    let boundCard: HTMLElement | null = null;
    function bindScroller(): void {
      const next = contentScroller();
      if (next === boundCard) return;
      boundCard?.removeEventListener("scroll", schedule);
      boundCard = next;
      boundCard?.addEventListener("scroll", schedule, { passive: true });
    }
    function onLayout(): void {
      bindScroller();
      schedule();
    }
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", onLayout);
    const breakpoint = window.matchMedia("(max-width: 900px)");
    breakpoint.addEventListener("change", onLayout);
    document.addEventListener("visibilitychange", onVisibility);
    bindScroller();
    spy();
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", onLayout);
      breakpoint.removeEventListener("change", onLayout);
      boundCard?.removeEventListener("scroll", schedule);
      document.removeEventListener("visibilitychange", onVisibility);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [headings]);
}

/** Keep the active heading visible in the rail ticks, popover and island list. */
export function useKeepActiveVisible(
  active: string,
  pinned: boolean,
  ticksRef: { current: HTMLElement | null },
  panelRef: { current: HTMLElement | null },
  islandListRef: { current: HTMLElement | null },
): void {
  useEffect(() => {
    const container = ticksRef.current;
    if (!container) return;
    const tick = container.querySelector<HTMLElement>(
      `${DOM_SELECTORS.tocTick}[${DATA_ATTRS.target}="${CSS.escape(active)}"]`,
    );
    if (!tick) return;
    const box = container.getBoundingClientRect();
    const rect = tick.getBoundingClientRect();
    if (rect.top < box.top) container.scrollTop += rect.top - box.top;
    else if (rect.bottom > box.bottom)
      container.scrollTop += rect.bottom - box.bottom;
  }, [active]);

  useEffect(() => {
    if (!pinned) return;
    const panel = panelRef.current;
    if (!panel) return;
    const link = panel.querySelector<HTMLElement>(
      `${DOM_SELECTORS.tocLink}[${DATA_ATTRS.target}="${CSS.escape(active)}"]`,
    );
    if (!link) return;
    const panelRect = panel.getBoundingClientRect();
    const linkRect = link.getBoundingClientRect();
    if (linkRect.top < panelRect.top + 8)
      panel.scrollTop += linkRect.top - panelRect.top - 8;
    else if (linkRect.bottom > panelRect.bottom - 8)
      panel.scrollTop += linkRect.bottom - panelRect.bottom + 8;
  }, [active, pinned]);

  useEffect(() => {
    const container = islandListRef.current;
    if (!container) return;
    const link = container.querySelector<HTMLElement>(
      `${DOM_SELECTORS.tocLink}[${DATA_ATTRS.target}="${CSS.escape(active)}"]`,
    );
    if (!link) return;
    const box = container.getBoundingClientRect();
    const rect = link.getBoundingClientRect();
    if (rect.top < box.top) container.scrollTop += rect.top - box.top;
    else if (rect.bottom > box.bottom)
      container.scrollTop += rect.bottom - box.bottom;
  }, [active]);
}
