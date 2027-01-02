import { DATA_ATTRS } from './dom';
/**
 * Explicit DOM protocol between media entries and the global media viewer.
 *
 * A media entry is any element that carries `data-media`
 * (image|video|audio|unsupported)
 * plus `data-media-src`; `data-media-name` supplies the display name. The
 * element's primary control is marked `data-media-trigger` and becomes the
 * focus-return target; subtrees marked `data-media-ignore` (for example a
 * row's action cell) never open the viewer. Any other link, button or form
 * control inside the entry keeps its own default behaviour.
 *
 * Directory rows are marked by `dirrows.ts` (the island that owns the row
 * markup) and the same attributes let a media list reuse the viewer without
 * the viewer knowing row class names. The viewer only reads these attributes.
 *
 * This contract module also owns the cross-island open request
 * (`MEDIA_OPEN_EVENT`/`MediaItem`/`MediaOpenRequest`): nav dispatches it and
 * the media viewer listens, so neither island imports the other's internals.
 */

export type MediaKind = "image" | "video" | "audio" | "unsupported";

export const MEDIA_KIND_ATTR = "data-media";
export const MEDIA_SRC_ATTR = "data-media-src";
export const MEDIA_NAME_ATTR = "data-media-name";
export const MEDIA_TRIGGER_ATTR = "data-media-trigger";
export const MEDIA_IGNORE_ATTR = "data-media-ignore";
export const MEDIA_ENTRY_SELECTOR = `[${MEDIA_KIND_ATTR}][${MEDIA_SRC_ATTR}]`;
const MEDIA_CONTROL_SELECTOR =
  "a, button, summary, input, select, textarea, label, [role='button']";

export interface MediaEntry {
  element: HTMLElement;
  kind: MediaKind;
  src: string;
  name: string;
}

/** Read one media entry from its protocol attributes; null for non-media nodes. */
export function readMediaEntry(element: Element): MediaEntry | null {
  const kind = element.getAttribute(MEDIA_KIND_ATTR);
  if (
    kind !== "image" &&
    kind !== "video" &&
    kind !== "audio" &&
    kind !== "unsupported"
  )
    return null;
  const src = element.getAttribute(MEDIA_SRC_ATTR);
  if (!src) return null;
  return {
    element: element as HTMLElement,
    kind,
    src,
    name:
      element.getAttribute(MEDIA_NAME_ATTR) ||
      element.getAttribute(DATA_ATTRS.file) ||
      "",
  };
}

/** All media entries in DOM order (the playlist order). */
export function collectMediaEntries(root: ParentNode = document): MediaEntry[] {
  const entries: MediaEntry[] = [];
  for (const element of root.querySelectorAll(MEDIA_ENTRY_SELECTOR)) {
    const entry = readMediaEntry(element);
    if (entry) entries.push(entry);
  }
  return entries;
}

/** Focus-return target: the declared trigger, falling back to the entry itself. */
export function mediaEntryFocusTarget(entry: MediaEntry): HTMLElement {
  return (
    entry.element.querySelector<HTMLElement>(`[${MEDIA_TRIGGER_ATTR}]`) ??
    entry.element
  );
}

/**
 * Whether a click inside a media entry must stay with the control under the
 * pointer. An explicit ignore region always wins; elsewhere only the declared
 * trigger (or non-control areas such as the icon, metadata or blank strip)
 * opens the viewer.
 */
export function isMediaEntryIgnoredTarget(
  root: Element,
  target: Element,
): boolean {
  if (target.closest(`[${MEDIA_IGNORE_ATTR}]`)) return true;
  const control = target.closest(MEDIA_CONTROL_SELECTOR);
  if (!control || !root.contains(control)) return false;
  return !control.closest(`[${MEDIA_TRIGGER_ATTR}]`);
}

/**
 * Declare the opener protocol on an entry owned by another island (for
 * directory rows: the filename link is the trigger and the action cell is the
 * ignore region). Attribute-only, so repeated mounts are idempotent.
 */
export function markMediaEntry(
  entry: Element,
  trigger: Element | null,
  ignored: Element | null = null,
): void {
  if (trigger) trigger.setAttribute(MEDIA_TRIGGER_ATTR, "");
  if (ignored) ignored.setAttribute(MEDIA_IGNORE_ATTR, "");
}

/** Cross-island request to open the shared media viewer (for example the nav tree). */
export const MEDIA_OPEN_EVENT = "mirador:media-open";

export interface MediaItem {
  src: string;
  name: string;
  kind: MediaKind;
  lastFocus: HTMLElement | null;
}

export interface MediaOpenRequest {
  items: MediaItem[];
  index?: number;
}
