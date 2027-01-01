// Navigation tree data model and root-scoped API helpers: payload types,
// `/_nav` fetching, hover-prefetch capability, `data-*` reads and the
// session-scoped expanded directory set (not persisted).

import { DATA_ATTRS } from "../../contracts/dom";
import type { MediaKind } from "../../contracts/media-contract";

export interface NavNode {
  name: string;
  path: string;
  type: "dir" | "file";
  href?: string;
  file_kind?: "doc" | "text" | "image" | "pdf" | "binary";
  loading_scene?: "preview" | "extract" | "generic";
  media?: MediaKind;
  children?: NavNode[];
}

export interface NavPayload {
  root: string;
  partial?: boolean;
  tree: NavNode[];
}

export interface NavDirPayload {
  root: string;
  dir: string;
  partial?: boolean;
  nodes: NavNode[];
}

export async function fetchNav<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as T;
}

export interface NavProps {
  panel: HTMLElement;
  toggle: HTMLElement;
  rootName: string;
  currentPath: string;
}

export interface DirStatus {
  loading: boolean;
  error: string;
}

/// Root-scoped navigation endpoint: `/_nav` for single-root pages and
/// `/<encoded-root>/_nav` for multi-root pages (written by the server).
export function navApiBase(): string {
  if (typeof document === "undefined") return "/_nav";
  return document.body?.getAttribute(DATA_ATTRS.navApi) || "/_nav";
}

export const HOVER_DELAY = 150;
export const HOVER_PREFETCH =
  typeof window !== "undefined" &&
  ((typeof window.matchMedia === "function" &&
    window.matchMedia("(hover: hover)").matches) ||
    !("ontouchstart" in window));

export type IdleWindow = Window & {
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout?: number },
  ) => number;
  cancelIdleCallback?: (id: number) => void;
};

/// Expanded directories are scoped to the current document, not to storage.
/// The nav island remounts on client-side page swaps, so the set lives at
/// module scope: it stays fixed while the page is not refreshed, and a full
/// refresh starts with every directory collapsed. Nothing is read from or
/// written to localStorage; legacy expanded keys are ignored.
let sessionExpanded: { rootKey: string; dirs: Set<string> } | null = null;

function sessionRootKey(): string {
  if (typeof document === "undefined") return "/";
  return document.body?.getAttribute(DATA_ATTRS.rootPrefix) || "/";
}

export function readExpanded(): Set<string> {
  const rootKey = sessionRootKey();
  if (!sessionExpanded || sessionExpanded.rootKey !== rootKey) {
    sessionExpanded = { rootKey, dirs: new Set() };
  }
  return new Set(sessionExpanded.dirs);
}

export function supportsMediaModal(): boolean {
  return (
    typeof HTMLDialogElement !== "undefined" &&
    typeof HTMLDialogElement.prototype.showModal === "function"
  );
}

export function handleFileClick(
  node: NavNode,
  event: MouseEvent,
  onNavigate: () => void,
  onMediaOpen: (node: NavNode) => void,
): void {
  if (!node.media || !supportsMediaModal()) return;
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  event.preventDefault();
  onNavigate();
  onMediaOpen(node);
}

export function saveExpanded(expanded: Set<string>): void {
  sessionExpanded = { rootKey: sessionRootKey(), dirs: new Set(expanded) };
}
