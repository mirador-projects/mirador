// TOC popover layer registration (shared dismiss stack and unified focus) and
// automatic close when the rail narrows below 1100px.

import { useEffect, useLayoutEffect } from "preact/hooks";
import { pushLayer, restoreTriggerFocus } from "../../ui/layers";

/** Register the rail popover with the shared dismiss stack (unified focus). */
export function useTocPopover(
  pinned: boolean,
  rail: HTMLElement,
  triggerRef: { current: HTMLButtonElement | null },
  close: () => void,
): void {
  useLayoutEffect(() => {
    if (!pinned) return;
    return pushLayer({
      id: "toc-pop",
      contains: (target) => rail.contains(target),
      onDismiss: (reason) => {
        close();
        restoreTriggerFocus(triggerRef.current, rail, reason);
      },
    });
  }, [pinned]);
}

/** Close the floating popover when the rail narrows below 1100px. */
export function useNarrowPopoverClose(close: () => void): void {
  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 1099px)");
    function onNarrow(): void {
      if (narrow.matches) close();
    }
    narrow.addEventListener("change", onNarrow);
    return () => narrow.removeEventListener("change", onNarrow);
  }, []);
}
