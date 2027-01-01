// Document-level media openers: explicit media entries, a.zoom images and
// markdown images; also consumes `mirador:media-open` events.

import { useEffect } from "preact/hooks";
import { DOM_SELECTORS } from "../../contracts/dom";
import {
  collectMediaEntries,
  isMediaEntryIgnoredTarget,
  mediaEntryFocusTarget,
  readMediaEntry,
  MEDIA_ENTRY_SELECTOR,
  MEDIA_OPEN_EVENT,
  type MediaItem,
  type MediaOpenRequest,
} from "../../contracts/media-contract";

export function useMediaOpeners(
  open: (item: MediaItem, list?: MediaItem[], startIndex?: number) => void,
  canShowModal: () => boolean,
): void {
  useEffect(() => {
    function onOpenRequest(event: Event): void {
      const detail = (event as CustomEvent<MediaOpenRequest>).detail;
      if (!detail || !Array.isArray(detail.items) || detail.items.length === 0)
        return;
      if (!canShowModal()) return;
      event.preventDefault();
      const index = Math.min(
        Math.max(0, detail.index ?? 0),
        detail.items.length - 1,
      );
      open(detail.items[index], detail.items, index);
    }
    function onClick(event: MouseEvent): void {
      if (
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const target = event.target as Element | null;
      if (!target) return;

      // Media entries (directory rows and any media list) carry the explicit
      // opener protocol from media-contract.ts; no row/action class guessing.
      const row = target.closest<HTMLElement>(MEDIA_ENTRY_SELECTOR);
      if (row) {
        const clicked = readMediaEntry(row);
        if (!clicked) return;
        if (isMediaEntryIgnoredTarget(row, target)) return;
        if (!canShowModal()) return;
        event.preventDefault();
        const entries = collectMediaEntries();
        const startIndex = entries.findIndex(
          (entry) => entry.element === clicked.element,
        );
        if (startIndex < 0) return;
        const items: MediaItem[] = entries.map((entry) => ({
          src: entry.src,
          name: entry.name,
          kind: entry.kind,
          lastFocus: mediaEntryFocusTarget(entry),
        }));
        open(items[startIndex], items, startIndex);
        return;
      }

      const anchor = target.closest<HTMLAnchorElement>(DOM_SELECTORS.anchorZoom);
      if (anchor) {
        if (!canShowModal()) return;
        event.preventDefault();
        const image = anchor.querySelector("img");
        open({
          src: anchor.getAttribute("href") || "",
          name: image?.alt || anchor.getAttribute("href") || "",
          kind: "image",
          lastFocus: anchor,
        });
        return;
      }

      const image = target.closest<HTMLImageElement>(`${DOM_SELECTORS.markdownBody} img`);
      if (image && !image.closest("a")) {
        if (!canShowModal()) return;
        event.preventDefault();
        open({
          src: image.currentSrc || image.src,
          name: image.alt || "",
          kind: "image",
          lastFocus: image,
        });
      }
    }
    document.addEventListener("click", onClick);
    document.addEventListener(MEDIA_OPEN_EVENT, onOpenRequest);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener(MEDIA_OPEN_EVENT, onOpenRequest);
    };
  }, []);
}
