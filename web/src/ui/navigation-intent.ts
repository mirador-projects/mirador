/**
 * Shared navigation-intent classification for the client app shell and the
 * legacy page-loading overlay.
 *
 * Both paths inspect the same server-rendered markers (`data-loading`,
 * `data-loading-scene`, `data-no-loading`, `data-zip`, `target`/`formtarget`)
 * and the same same-origin rules, but do different things once a navigation
 * is accepted: the app shell intercepts and routes it in-app (`router`
 * mode), while the legacy overlay only schedules loading feedback and lets the
 * browser navigate (`overlay` mode). The mode parameter keeps the intentional
 * exclusion differences explicit:
 *
 * - `router` excludes `/_assets/` and the internal query markers (`__mirador`,
 *   `download`, `prepare`, `token`) and is not gated on `data-loading*`;
 * - `overlay` accepts only explicitly marked links/forms and excludes the
 *   `download` query parameter (it does not know the router's internal URLs).
 *
 * Form submissions follow the same opt-in/target/method/origin rules in both
 * modes, so `resolveFormIntent` needs no mode parameter; callers keep their
 * own post-accept action (preventDefault + route vs. schedule overlay).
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

/**
 * Resolve an anchor href and apply the mode's same-origin exclusions. Both
 * modes require http(s) and exclude same-page/hash-only targets; only the
 * internal-URL exclusions differ.
 */
function resolveAnchorUrl(
  rawHref: string,
  mode: NavigationIntentMode,
): URL | null {
  let url: URL;
  try {
    url = new URL(rawHref, location.href);
  } catch {
    return null;
  }
  if (url.origin !== location.origin) return null;
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (mode === "router") {
    if (isAssetPath(url.pathname)) return null;
    if (INTERNAL_QUERY_MARKERS.some((key) => url.searchParams.has(key)))
      return null;
  } else if (url.searchParams.has(DOWNLOAD_QUERY)) {
    return null;
  }
  if (url.pathname === location.pathname && url.search === location.search)
    return null;
  return url;
}

function resolveAnchorHint(
  anchor: HTMLAnchorElement,
  mode: NavigationIntentMode,
): { scene: LoadingScene; message?: string } | null {
  const raw = anchor.getAttribute("data-loading");
  const sceneRaw = anchor.getAttribute("data-loading-scene");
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
    anchor.hasAttribute("data-no-loading") ||
    anchor.hasAttribute("data-zip")
  ) {
    return null;
  }
  if (!allowsTarget(anchor.getAttribute("target"))) return null;
  const url = resolveAnchorUrl(anchor.href, mode);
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
    form.hasAttribute("data-no-loading") ||
    submitter?.hasAttribute("data-no-loading")
  ) {
    return null;
  }
  const raw =
    submitter?.getAttribute("data-loading") ??
    form.getAttribute("data-loading") ??
    "";
  if (raw === "off" || raw === "none") return null;
  const sceneRaw =
    submitter?.getAttribute("data-loading-scene") ??
    form.getAttribute("data-loading-scene");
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
  return {
    url,
    scene: resolveLoadingScene(sceneRaw),
    message: explicit || undefined,
    method,
  };
}
