// Client-side route loading: fetch the page payload, drive the loading card,
// swap pages, follow in-app redirects and fall back to the server error page.

import { NAVIGATION_DELAY, loadingSceneMessage, showLoading } from "../../ui/loading";
import { DATA_ATTRS } from "../../contracts/dom";
import { applyPage, fetchPage, renderFallbackError } from "./page";
import { markError, shellState } from "./state";
import type { NavigateOptions, PageApiResponse } from "./types";

export async function loadRoute(url: string, options: NavigateOptions): Promise<void> {
  const navId = ++shellState.currentNav;
  // Diagnostics describe the page currently being mounted: clear the previous
  // page's manifest so tests/consumers never observe stale islands while the
  // next route is still loading.
  shellState.islandRuntime?.beginNavigation();
  // Readiness belongs to the rendered page; a pending route must never expose
  // the previous page's ready flags while its payload is still loading.
  document.documentElement.removeAttribute(DATA_ATTRS.appReady);
  document.documentElement.removeAttribute(DATA_ATTRS.islandsReady);
  shellState.activeController?.abort();
  const controller = new AbortController();
  shellState.activeController = controller;
  const scene = options.scene ?? 'generic';
  const loading = showLoading({
    scene,
    message: options.message || loadingSceneMessage(scene),
    delay: NAVIGATION_DELAY,
  });
  let response: PageApiResponse;
  try {
    response = await fetchPage(
      url,
      controller.signal,
      options.method ?? 'GET',
      options.body,
      options.inApp === true,
    );
  } catch (error) {
    if (navId !== shellState.currentNav || controller.signal.aborted) return;
    loading.close();
    await renderFallbackError(0, url, options, navId);
    return;
  }
  if (navId !== shellState.currentNav) return;
  if (response.kind === 'page') {
    try {
      await applyPage(response, url, options, navId);
    } catch (error) {
      markError('shell', error);
      await renderFallbackError(0, url, options, navId);
    } finally {
      loading.close();
    }
    return;
  }
  loading.close();
  if (response.kind === 'redirect') {
    const target = new URL(response.location, url);
    if (target.origin !== location.origin || options.inApp !== true) {
      window.location.replace(target.href);
      return;
    }
    // Keep redirects inside the client router so archive sessions keep their
    // in-archive Referer (for example `inner.zip` -> `inner.zip/`). The URL is
    // updated only after the redirected page renders, so pathname-based waits
    // never observe the new URL over the old page.
    await loadRoute(target.href, {
      push: options.push,
      replace: !options.push && target.href !== location.href,
      scene,
      message: options.message,
      inApp: true,
    });
  } else if (response.kind === 'document' || response.kind === 'file') {
    window.location.assign(url);
  } else {
    await renderFallbackError(response.status, url, options, navId, response.message);
  }
}
