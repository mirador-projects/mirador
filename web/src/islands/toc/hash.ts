// Heading hash synchronization: clicking a heading writes `#id` with
// pushState; hashchange/load deep links scroll to the heading below the sticky
// island head.

import { useEffect } from "preact/hooks";
import type { Heading } from "./types";
import { scrollToHeading } from "./scroll";

/** Write a heading hash with pushState (no native fragment scroll). */
export function writeHeadingHash(id: string): void {
  const hash = `#${encodeURIComponent(id)}`;
  if (location.hash === hash) return;
  history.pushState(null, '', hash);
}

/**
 * Heading links update the hash (deep-linkable, back/forward history) and hash
 * changes scroll to the matching heading below the sticky island head. Native
 * fragment scrolling lands the heading at the top of the viewport, under the
 * sticky head, so the same offset scroll is applied on load as well.
 */
export function useHeadingHash(
  headings: Heading[],
  pendingSelectRef: { current: { id: string; top: number } | null },
  setActive: (updater: (current: string) => string) => void,
): void {
  useEffect(() => {
    function applyHash(): void {
      const raw = location.hash.replace(/^#/, '');
      if (!raw) return;
      let id = raw;
      try {
        id = decodeURIComponent(raw);
      } catch {
        // keep the raw fragment when percent-encoding is malformed
      }
      if (!headings.some((heading) => heading.id === id)) return;
      setActive(() => id);
      const top = scrollToHeading(id);
      pendingSelectRef.current = top === null ? null : { id, top };
    }
    window.addEventListener('hashchange', applyHash);
    if (document.readyState !== 'complete') window.addEventListener('load', applyHash, { once: true });
    applyHash();
    return () => {
      window.removeEventListener('hashchange', applyHash);
      window.removeEventListener('load', applyHash);
    };
  }, [headings]);
}
