/**
 * Shared navigation-intent classification for the client app shell and the
 * legacy page-loading overlay.
 *
 * Both paths inspect the same server-rendered markers (`data-loading`,
 * `data-loading-scene`, `data-no-loading`, `data-zip`, `target`/`formtarget`,
 * `rel`) and the same same-origin rules, but do different things once a
 * navigation is accepted: the app shell intercepts and routes it in-app
 * (`router` mode), while the legacy overlay only schedules loading feedback
 * and lets the browser navigate (`overlay` mode). Only real top-level
 * document navigations take part: iframe/frame/object/embed navigations are
 * initiated by the browser and never pass through these anchor/form rules
 * (the server's strict navigation rule serves them without the shell and
 * without consuming the bypass cookie).
 *
 * Both modes exclude the same internal URL families (`/_assets/` and the
 * internal query markers `__mirador`, `download`, `prepare`, `token`), the
 * same-page URL, and links whose `rel` marks prefetch/prerender. `overlay`
 * additionally keeps its explicit opt-in: only links/forms marked with
 * `data-loading-scene` or a `data-loading` copy participate; `router` handles
 * every eligible same-origin link and treats `data-loading="off|none"` as
 * "use the scene copy".
 *
 * Form submissions follow the same target/method/origin/exclusion rules in
 * both modes, so `resolveFormIntent` needs no mode parameter; callers keep
 * their own post-accept action (preventDefault + route vs. schedule overlay).
 */
import {
  isLoadingScene,
  resolveLoadingScene,
  type LoadingScene,
} from "./loading-scenes";
import {
  DOWNLOAD_QUERY,
  INTERNAL_QUERY_MARKERS,
  isAssetPath,
} from "./asset-url";
import { DATA_ATTRS } from '../contracts/dom';

export type NavigationIntentMode = "router" | "overlay";

const BROWSABLE_TARGETS = new Set(["_self", "_top", "_parent"]);

export interface NavigationIntent {
  url: URL;
  scene: LoadingScene;
  /** Explicit `data-loading` copy (trimmed); callers fall back to the scene message. */
  message?: string;
}

export interface FormNavigationIntent extends NavigationIntent {
  method: "get" | "post";
}

function isPrimaryClick(event: MouseEvent): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function allowsTarget(target: string | null | undefined): boolean {
  return !target || BROWSABLE_TARGETS.has(target);
}

/** `rel=prefetch`/`rel=prerender` links keep native browser handling. */
function isPrefetchLink(anchor: HTMLAnchorElement): boolean {
  const rel = anchor.getAttribute("rel") || "";
  return rel.split(/\s+/).some((token) => {
    const value = token.toLowerCase();
    return value === "prefetch" || value === "prerender";
  });
}

/**
 * Resolve an anchor or form action URL and apply the shared same-origin
 * exclusions: http(s) only, same origin, no `/_assets/`, no internal query
 * markers (`__mirador`, `download`, `prepare`, `token`), and not the same
 * page/hash-only target.
 */
function resolveNavigationUrl(rawHref: string): URL | null {
  let url: URL;
  try {
    url = new URL(rawHref, location.href);
  } catch {
    return null;
  }
  if (url.origin !== location.origin) return null;
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (isAssetPath(url.pathname)) return null;
  if (url.searchParams.has(DOWNLOAD_QUERY)) return null;
  if (INTERNAL_QUERY_MARKERS.some((key) => url.searchParams.has(key)))
    return null;
  if (url.pathname === location.pathname && url.search === location.search)
    return null;
  return url;
}

function resolveAnchorHint(
  anchor: HTMLAnchorElement,
  mode: NavigationIntentMode,
): { scene: LoadingScene; message?: string } | null {
  const raw = anchor.getAttribute(DATA_ATTRS.loading);
  const sceneRaw = anchor.getAttribute(DATA_ATTRS.loadingScene);
  if (mode === "router") {
    // The router intercepts every eligible same-origin link on its own; an
    // explicit "off"/"none" copy simply falls back to the scene copy.
    const trimmed = (raw || "").trim();
    const message =
      trimmed && trimmed !== "off" && trimmed !== "none" ? trimmed : undefined;
    return { scene: resolveLoadingScene(sceneRaw), message };
  }
  if (raw === "off" || raw === "none") return null;
  const explicit = raw?.trim() ?? "";
  const sceneKnown = isLoadingScene(sceneRaw);
  if (!sceneKnown && !explicit) return null;
  return {
    scene: sceneKnown ? sceneRaw : "generic",
    message: explicit || undefined,
  };
}

/**
 * Classify a click on an anchor. `router` mirrors the app shell's previous
 * `shouldHandleLink` rules; `overlay` mirrors the legacy loading installer's
 * opt-in link rules. Returns null when the navigation should be left alone.
 */
export function resolveAnchorIntent(
  anchor: HTMLAnchorElement,
  event: MouseEvent,
  mode: NavigationIntentMode,
): NavigationIntent | null {
  if (!isPrimaryClick(event)) return null;
  if (
    anchor.hasAttribute("download") ||
    anchor.hasAttribute(DATA_ATTRS.noLoading) ||
    anchor.hasAttribute(DATA_ATTRS.zip)
  ) {
    return null;
  }
  if (isPrefetchLink(anchor)) return null;
  if (!allowsTarget(anchor.getAttribute("target"))) return null;
  const url = resolveNavigationUrl(anchor.href);
  if (!url) return null;
  const hint = resolveAnchorHint(anchor, mode);
  if (!hint) return null;
  return { url, scene: hint.scene, message: hint.message };
}

/**
 * Classify a form submit. Both callers shared these rules before the
 * extraction: `data-no-loading` on form/submitter, `data-loading="off|none"`,
 * an explicit copy or known scene, target/formtarget, get/post, and same-origin
 * action. The app shell routes the result; the legacy installer only shows the
 * loading overlay and lets the browser submit.
 */
export function resolveFormIntent(
  form: HTMLFormElement,
  submitter: HTMLElement | null,
): FormNavigationIntent | null {
  if (
    form.hasAttribute(DATA_ATTRS.noLoading) ||
    submitter?.hasAttribute(DATA_ATTRS.noLoading)
  ) {
    return null;
  }
  const raw =
    submitter?.getAttribute(DATA_ATTRS.loading) ??
    form.getAttribute(DATA_ATTRS.loading) ??
    "";
  if (raw === "off" || raw === "none") return null;
  const sceneRaw =
    submitter?.getAttribute(DATA_ATTRS.loadingScene) ??
    form.getAttribute(DATA_ATTRS.loadingScene);
  const explicit = raw.trim();
  if (!isLoadingScene(sceneRaw) && !explicit) return null;
  const target =
    submitter?.getAttribute("formtarget") || form.getAttribute("target") || "";
  if (!allowsTarget(target)) return null;
  const method = (
    submitter?.getAttribute("formmethod") ||
    form.getAttribute("method") ||
    "get"
  ).toLowerCase();
  if (method !== "get" && method !== "post") return null;
  const action =
    submitter?.getAttribute("formaction") ||
    form.getAttribute("action") ||
    location.href;
  let url: URL;
  try {
    url = new URL(action, location.href);
  } catch {
    return null;
  }
  if (url.origin !== location.origin) return null;
  if (isAssetPath(url.pathname)) return null;
  if (url.searchParams.has(DOWNLOAD_QUERY)) return null;
  if (INTERNAL_QUERY_MARKERS.some((key) => url.searchParams.has(key)))
    return null;
  return {
    url,
    scene: resolveLoadingScene(sceneRaw),
    message: explicit || undefined,
    method,
  };
}
