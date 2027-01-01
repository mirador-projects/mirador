// TOC heading collection and scroll math: content scroller detection, sticky
// offsets and jump-to-heading/back-to-top navigation.

import { DOM_SELECTORS, queryDom } from "../../contracts/dom";
import type { Heading, HeadingLevel } from "./types";

export function collectHeadings(): Heading[] {
  const article = queryDom(document, DOM_SELECTORS.markdownBody);
  if (!article) return [];
  const headings = Array.from(
    article.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"),
  );
  return headings.map((heading, index) => {
    if (!heading.id) {
      const base = `toc-${index + 1}`;
      let id = base;
      let suffix = 1;
      while (document.getElementById(id)) {
        suffix += 1;
        id = `${base}-${suffix}`;
      }
      heading.id = id;
    }
    return {
      id: heading.id,
      text: (heading.textContent || "").trim(),
      level: Number(heading.tagName.slice(1)) as HeadingLevel,
    };
  });
}

/// The desktop shell keeps the main island fixed and scrolls its body.
/// Mobile falls back to document scrolling.
export function contentScroller(): HTMLElement | null {
  const card = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);
  if (!card) return null;
  return getComputedStyle(card).overflowY === "auto" ? card : null;
}

/// TOC jumps are navigation, not decoration. Some embedded/older Chromium
/// builds stall or ignore smooth scrolling, so always jump immediately.
export function scrollWindowTo(top: number): void {
  const scroller = contentScroller();
  if (scroller) {
    scroller.scrollTo({ top: Math.max(0, top), behavior: "auto" });
  } else {
    window.scrollTo({ top: Math.max(0, top), behavior: "auto" });
  }
}

export function headingOffset(): number {
  const bar = queryDom<HTMLElement>(document, DOM_SELECTORS.topbar);
  return (bar?.getBoundingClientRect().height || 56) + 32;
}

/// The island head is sticky inside the main island; headings must land
/// below it. The rest of the page scrolls away.
export function fixedHeadOffset(): number {
  const head = queryDom<HTMLElement>(document, DOM_SELECTORS.islandHead);
  if (head && getComputedStyle(head).position === "sticky") {
    return head.getBoundingClientRect().height + 20;
  }
  return 20;
}

export function scrollToHeading(id: string): number | null {
  const target = document.getElementById(id);
  if (!target) return null;
  const scroller = contentScroller();
  if (scroller) {
    const raw =
      scroller.scrollTop +
      target.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      fixedHeadOffset();
    const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const top = Math.max(0, Math.min(raw, max));
    scrollWindowTo(top);
    return top;
  }
  const raw =
    window.scrollY + target.getBoundingClientRect().top - headingOffset();
  const max = Math.max(
    0,
    document.documentElement.scrollHeight - window.innerHeight,
  );
  const top = Math.max(0, Math.min(raw, max));
  scrollWindowTo(top);
  return top;
}

export function scrollToTop(): void {
  scrollWindowTo(0);
  // Back-to-top is a navigation step too: drop the heading hash (push, so
  // browser back can return to the previous heading deep link).
  if (location.hash) history.pushState(null, '', `${location.pathname}${location.search}`);
}
