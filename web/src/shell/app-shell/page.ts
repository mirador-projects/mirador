// Page swap, fallback error rendering and the `X-Mirador-Page` fetch.

import { installTableLayout } from "../../table-layout";
import { shellChrome, setCrumbs, setTocRail, setTopbarTitle } from "../chrome";
import {
  errorPageContract,
  errorPageTitle,
  renderErrorPageBody,
  type ErrorPageContract,
} from "../error-page";
import { ROUTE_CHANGE_EVENT, type RouteChangeDetail } from "../../contracts/island-events";
import { DATA_ATTRS, DATA_VALUES, queryDom } from "../../contracts/dom";
import { ensureHighlight } from "./highlight";
import { markError, requireIslandRuntime, shellState } from "./state";
import type { NavigateOptions, PageApiResponse, PagePayload } from "./types";

export async function applyPage(
  payload: PagePayload,
  url: string,
  options: NavigateOptions,
  navId: number,
): Promise<void> {
  const runtime = requireIslandRuntime();
  runtime.cleanupPage();
  if (navId !== shellState.currentNav) return;

  let target: URL;
  try {
    target = new URL(url, location.href);
  } catch {
    target = new URL(location.href);
  }
  // Push the new URL before mounting page islands: dirrows, linetarget and
  // source read window.location on mount (return-position, #L anchors).
  if (options.push && target.href !== location.href) {
    history.pushState({}, '', target.href);
  } else if (options.replace && target.href !== location.href) {
    history.replaceState({}, '', target.href);
  }

  const chrome = shellChrome();
  document.title = `${payload.title} · mirador`;
  setTopbarTitle(chrome, payload.topbarTitle);
  setCrumbs(chrome, payload.gapCrumb);
  setTocRail(chrome, payload.hasToc);

  const main = queryDom<HTMLElement>(document, chrome.selectors.main);
  if (main) {
    main.innerHTML = payload.body;
    main.removeAttribute('aria-busy');
  }
  const body = document.body;
  body.setAttribute(DATA_ATTRS.page, payload.pageKind);
  body.setAttribute(DATA_ATTRS.islands, payload.islands.join(' '));
  body.setAttribute(DATA_ATTRS.currentPath, payload.currentPath);
  body.setAttribute(DATA_ATTRS.currentDir, payload.currentIsDir ? DATA_VALUES.toggle.on : DATA_VALUES.toggle.off);
  body.setAttribute(DATA_ATTRS.rootName, payload.rootName);
  body.setAttribute(DATA_ATTRS.rootPrefix, payload.rootPrefix);
  body.setAttribute(DATA_ATTRS.rootHome, payload.rootHome);
  body.setAttribute(DATA_ATTRS.multiRoot, payload.multiRoot ? DATA_VALUES.toggle.on : DATA_VALUES.toggle.off);
  if (payload.navApi) body.setAttribute(DATA_ATTRS.navApi, payload.navApi);
  else body.removeAttribute(DATA_ATTRS.navApi);
  if (payload.sourceLite) body.setAttribute(DATA_ATTRS.sourceLite, DATA_VALUES.toggle.on);
  else body.removeAttribute(DATA_ATTRS.sourceLite);
  body.removeAttribute(DATA_ATTRS.skeleton);
  body.removeAttribute(DATA_ATTRS.routeScene);

  const card = queryDom<HTMLElement>(document, chrome.selectors.card);
  if (card) card.scrollTop = 0;
  window.scrollTo(0, 0);
  // The table layout runtime is installed once; re-run it for the new content
  // so table columns wrap/scroll exactly like a fresh server-rendered page.
  installTableLayout();

  if (payload.needsHighlight) await ensureHighlight();
  if (navId !== shellState.currentNav) return;

  await runtime.mountManifest(payload.islands, { isCurrent: () => navId === shellState.currentNav });
  if (navId !== shellState.currentNav) return;

  shellState.lastRenderedUrl = target;
  document.documentElement.setAttribute(DATA_ATTRS.appReady, DATA_VALUES.toggle.on);
  document.documentElement.setAttribute(DATA_ATTRS.islandsReady, 'ready');
  const routeDetail: RouteChangeDetail = {
    url: target.href,
    pathname: target.pathname,
    search: target.search,
    hash: target.hash,
  };
  document.dispatchEvent(
    new CustomEvent<RouteChangeDetail>(ROUTE_CHANGE_EVENT, {
      detail: routeDetail,
    }),
  );
}

export function fallbackPayload(
  contract: ErrorPageContract,
  status: number,
  message: string,
  url: string,
): PagePayload {
  // Heading, error-card markup, copy and the island manifest all come from the
  // server shell contract (`src/http/page/error.rs`); this function only adds
  // the root-relative context and the page-API status/message.
  const title = errorPageTitle(status, contract.titles);
  const target = new URL(url, location.href);
  const rootPrefix = document.body.getAttribute(DATA_ATTRS.rootPrefix) || '/';
  const rootHome = document.body.getAttribute(DATA_ATTRS.rootHome) || '/';
  const rootName = document.body.getAttribute(DATA_ATTRS.rootName) || '';
  const multiRoot = document.body.getAttribute(DATA_ATTRS.multiRoot) === DATA_VALUES.toggle.on;
  const navApi = document.body.getAttribute(DATA_ATTRS.navApi) || (rootName ? `${rootPrefix}_nav` : '');
  const relativePath = pathWithoutRoot(target.pathname, rootPrefix);
  return {
    status,
    pageKind: 'other',
    title,
    rel: relativePath,
    topbarTitle: null,
    gapCrumb: null,
    body: renderErrorPageBody(contract, title, message),
    islands: contract.islands,
    hasToc: false,
    sourceLite: false,
    currentPath: relativePath,
    currentIsDir: false,
    needsHighlight: false,
    rootName,
    rootPrefix,
    rootHome,
    multiRoot,
    navApi,
  };
}

/** Strip the current root's URL prefix from a pathname. */
export function pathWithoutRoot(pathname: string, rootPrefix: string): string {
  let rest = pathname;
  if (rootPrefix && rootPrefix !== '/') {
    const bare = rootPrefix.endsWith('/') ? rootPrefix.slice(0, -1) : rootPrefix;
    if (rest === bare || rest === rootPrefix) rest = '';
    else if (rest.startsWith(rootPrefix)) rest = rest.slice(rootPrefix.length);
  }
  return rest.replace(/^\/+|\/+$/g, '');
}

export async function renderFallbackError(
  status: number,
  url: string,
  options: NavigateOptions,
  navId: number,
  message?: string,
): Promise<void> {
  if (navId !== shellState.currentNav) return;
  try {
    const contract = errorPageContract();
    const payload = fallbackPayload(
      contract,
      status,
      message ?? contract.networkMessage,
      url,
    );
    await applyPage(payload, url, options, navId);
  } catch (error) {
    // The error-page contract is server-owned; without it there is no second
    // local copy to fall back to, so record the failure in diagnostics.
    markError('shell', error);
  }
}

export async function fetchPage(
  url: string,
  signal: AbortSignal,
  method: 'GET' | 'POST' = 'GET',
  body?: string,
  inApp = false,
): Promise<PageApiResponse> {
  const response = await fetch(url, {
    method,
    credentials: 'same-origin',
    signal,
    body,
    headers: {
      Accept: 'application/json',
      'X-Mirador-Page': '1',
      ...(inApp ? { 'X-Mirador-Nav': '1' } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
  });
  const text = await response.text();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`invalid page response (${response.status})`);
  }
  if (typeof value !== 'object' || value === null || typeof (value as { kind?: unknown }).kind !== 'string') {
    throw new Error('invalid page response envelope');
  }
  return value as PageApiResponse;
}
