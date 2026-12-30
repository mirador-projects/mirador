/**
 * Client application shell and router.
 *
 * The server returns a fast shell (topbar, breadcrumb, content skeleton) for
 * browser document navigations. This module asks the same URL for the
 * structured page payload (`X-Mirador-Page`), swaps the content, mounts the
 * page islands and keeps the address bar in sync. Native documents (raw
 * HTML/XHTML, media, downloads) and server redirects are handed back to the
 * browser lifecycle by the API envelope.
 */
import { installTableLayout } from '../table-layout';
import {
  NAVIGATION_DELAY,
  NAVIGATION_TIMEOUT,
  loadingSceneMessage,
  showLoading,
} from '../ui/loading';
import { resolveLoadingScene, type LoadingScene } from '../ui/loading-scenes';
import { resolveAnchorIntent, resolveFormIntent } from '../ui/navigation-intent';
import { assetUrl, assetVersion } from '../ui/asset-url';
import { shellChrome, setCrumbs, setTocRail, setTopbarTitle } from './chrome';
import {
  errorPageContract,
  errorPageTitle,
  renderErrorPageBody,
  type ErrorPageContract,
} from './error-page';
import type { IslandRuntime } from './island-runtime';
import { initHistoryBack, initRipple } from './page-ui';
import {
  ROUTE_CHANGE_EVENT,
  type RouteChangeDetail,
} from '../islands/island-events';

interface PagePayload {
  status: number;
  pageKind: string;
  title: string;
  rel: string;
  topbarTitle: string | null;
  gapCrumb: string | null;
  body: string;
  islands: string[];
  hasToc: boolean;
  sourceLite: boolean;
  currentPath: string;
  currentIsDir: boolean;
  needsHighlight: boolean;
  rootName: string;
  rootPrefix: string;
  rootHome: string;
  multiRoot: boolean;
  navApi: string;
}

type PageApiResponse =
  | ({ kind: 'page' } & PagePayload)
  | { kind: 'redirect'; status: number; location: string }
  | { kind: 'document'; status: number }
  | { kind: 'file'; status: number }
  | { kind: 'error'; status: number; message: string };

interface NavigateOptions {
  push: boolean;
  scene?: LoadingScene;
  message?: string;
  method?: 'GET' | 'POST';
  body?: string;
  initial?: boolean;
  /** Replace the current history entry after the new page renders. */
  replace?: boolean;
  /** True for link/form/history navigation inside the app; false for the first URL load. */
  inApp?: boolean;
}

interface ShellApi {
  navigate: (url: string, scene?: string) => void;
}

declare global {
  interface Window {
    __miradorShell?: ShellApi;
  }
}

let currentNav = 0;
let activeController: AbortController | null = null;
let islandRuntime: IslandRuntime | null = null;
let lastRenderedUrl: URL | null = null;
let highlightPromise: Promise<void> | null = null;
let routerInstalled = false;
let booted = false;

function markError(name: string, error: unknown): void {
  const diagnostics = window.__miradorIslands;
  const message = `${name}: ${error instanceof Error ? error.message : String(error)}`;
  diagnostics?.errors.push(message);
  console.error(`[mirador] island ${name} failed`, error);
}

function nonceValue(): string {
  const script = document.querySelector<HTMLScriptElement>('script[nonce]');
  if (!script) return '';
  return script.getAttribute('nonce') || script.nonce || '';
}

function ensureHighlight(): Promise<void> {
  if (window.hljs) return Promise.resolve();
  if (highlightPromise) return highlightPromise;
  highlightPromise = new Promise((resolve) => {
    // The server puts highlight.css between markdown.css and app.css; insert
    // before the last stylesheet so dynamic loads keep that cascade order
    // without matching the asset file name.
    const stylesheets = Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
    );
    const appCss = stylesheets[stylesheets.length - 1] ?? null;
    const version = assetVersion();
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = assetUrl('highlight.css', version);
    if (appCss?.parentNode) appCss.parentNode.insertBefore(link, appCss);
    else document.head.appendChild(link);
    const script = document.createElement('script');
    script.src = assetUrl('highlight.js', version);
    const nonce = nonceValue();
    if (nonce) {
      script.setAttribute('nonce', nonce);
      script.nonce = nonce;
    }
    script.async = true;
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener('error', () => resolve(), { once: true });
    document.head.appendChild(script);
  });
  return highlightPromise;
}

function requireIslandRuntime(): IslandRuntime {
  if (!islandRuntime) throw new Error('island runtime is not initialized');
  return islandRuntime;
}

async function applyPage(
  payload: PagePayload,
  url: string,
  options: NavigateOptions,
  navId: number,
): Promise<void> {
  const runtime = requireIslandRuntime();
  runtime.cleanupPage();
  if (navId !== currentNav) return;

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

  const main = document.querySelector<HTMLElement>(chrome.selectors.main);
  if (main) {
    main.innerHTML = payload.body;
    main.removeAttribute('aria-busy');
  }
  const body = document.body;
  body.dataset.page = payload.pageKind;
  body.dataset.islands = payload.islands.join(' ');
  body.dataset.currentPath = payload.currentPath;
  body.dataset.currentDir = payload.currentIsDir ? '1' : '0';
  body.dataset.rootName = payload.rootName;
  body.dataset.rootPrefix = payload.rootPrefix;
  body.dataset.rootHome = payload.rootHome;
  body.dataset.multiRoot = payload.multiRoot ? '1' : '0';
  if (payload.navApi) body.dataset.navApi = payload.navApi;
  else delete body.dataset.navApi;
  if (payload.sourceLite) body.dataset.sourceLite = '1';
  else delete body.dataset.sourceLite;
  body.removeAttribute('data-skeleton');
  body.removeAttribute('data-route-scene');

  const card = document.querySelector<HTMLElement>(chrome.selectors.card);
  if (card) card.scrollTop = 0;
  window.scrollTo(0, 0);
  // The table layout runtime is installed once; re-run it for the new content
  // so table columns wrap/scroll exactly like a fresh server-rendered page.
  installTableLayout();

  if (payload.needsHighlight) await ensureHighlight();
  if (navId !== currentNav) return;

  await runtime.mountManifest(payload.islands, { isCurrent: () => navId === currentNav });
  if (navId !== currentNav) return;

  lastRenderedUrl = target;
  document.documentElement.dataset.appReady = '1';
  document.documentElement.dataset.islandsReady = 'ready';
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

function fallbackPayload(
  contract: ErrorPageContract,
  status: number,
  message: string,
  url: string,
): PagePayload {
  // Heading, error-card markup, copy and the island manifest all come from the
  // server shell contract (`src/server/page/error.rs`); this function only adds
  // the root-relative context and the page-API status/message.
  const title = errorPageTitle(status, contract.titles);
  const target = new URL(url, location.href);
  const rootPrefix = document.body.dataset.rootPrefix || '/';
  const rootHome = document.body.dataset.rootHome || '/';
  const rootName = document.body.dataset.rootName || '';
  const multiRoot = document.body.dataset.multiRoot === '1';
  const navApi = document.body.dataset.navApi || (rootName ? `${rootPrefix}_nav` : '');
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
function pathWithoutRoot(pathname: string, rootPrefix: string): string {
  let rest = pathname;
  if (rootPrefix && rootPrefix !== '/') {
    const bare = rootPrefix.endsWith('/') ? rootPrefix.slice(0, -1) : rootPrefix;
    if (rest === bare || rest === rootPrefix) rest = '';
    else if (rest.startsWith(rootPrefix)) rest = rest.slice(rootPrefix.length);
  }
  return rest.replace(/^\/+|\/+$/g, '');
}

async function renderFallbackError(
  status: number,
  url: string,
  options: NavigateOptions,
  navId: number,
  message?: string,
): Promise<void> {
  if (navId !== currentNav) return;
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

async function fetchPage(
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

async function loadRoute(url: string, options: NavigateOptions): Promise<void> {
  const navId = ++currentNav;
  // Diagnostics describe the page currently being mounted: clear the previous
  // page's manifest so tests/consumers never observe stale islands while the
  // next route is still loading.
  islandRuntime?.beginNavigation();
  // Readiness belongs to the rendered page; a pending route must never expose
  // the previous page's ready flags while its payload is still loading.
  delete document.documentElement.dataset.appReady;
  delete document.documentElement.dataset.islandsReady;
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  const scene = options.scene ?? 'generic';
  const loading = showLoading({
    scene,
    message: options.message || loadingSceneMessage(scene),
    delay: NAVIGATION_DELAY,
    timeout: NAVIGATION_TIMEOUT,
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
    if (navId !== currentNav || controller.signal.aborted) return;
    loading.close();
    await renderFallbackError(0, url, options, navId);
    return;
  }
  if (navId !== currentNav) return;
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

function installRouter(): void {
  if (routerInstalled) return;
  routerInstalled = true;
  window.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest<HTMLAnchorElement>('a[href]');
    if (!anchor) return;
    const intent = resolveAnchorIntent(anchor, event, 'router');
    if (!intent) return;
    event.preventDefault();
    void loadRoute(intent.url.href, {
      push: true,
      scene: intent.scene,
      message: intent.message,
      inApp: true,
    });
  });
  window.addEventListener('submit', (event) => {
    if (event.defaultPrevented) return;
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const submitter = event.submitter instanceof HTMLElement ? event.submitter : null;
    const intent = resolveFormIntent(form, submitter);
    if (!intent) return;
    event.preventDefault();
    if (intent.method === 'post') {
      const params = new URLSearchParams();
      for (const [key, value] of new FormData(form)) {
        if (typeof value === 'string') params.append(key, value);
      }
      void loadRoute(intent.url.href, {
        push: true,
        scene: intent.scene,
        message: intent.message,
        method: 'POST',
        body: params.toString(),
        inApp: true,
      });
      return;
    }
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(form)) {
      if (typeof value === 'string') params.append(key, value);
    }
    intent.url.search = params.toString();
    void loadRoute(intent.url.href, {
      push: true,
      scene: intent.scene,
      message: intent.message,
      inApp: true,
    });
  });
  window.addEventListener('popstate', () => {
    const url = new URL(location.href);
    if (
      lastRenderedUrl &&
      url.pathname === lastRenderedUrl.pathname &&
      url.search === lastRenderedUrl.search
    ) {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      return;
    }
    void loadRoute(url.href, { push: false, inApp: true });
  });
}

export function bootShell(runtime: IslandRuntime): void {
  if (booted) return;
  booted = true;
  islandRuntime = runtime;
  window.__miradorShell = {
    navigate: (url: string, scene?: string) => {
      const target = new URL(url, location.href);
      if (target.origin !== location.origin) {
        window.location.assign(target.href);
        return;
      }
      void loadRoute(target.href, { push: true, scene: resolveLoadingScene(scene), inApp: true });
    },
  };
  initRipple();
  initHistoryBack();
  installTableLayout();
  installRouter();
  const scene = resolveLoadingScene(document.body.dataset.routeScene);
  void loadRoute(location.href, { push: false, scene, initial: true });
}
