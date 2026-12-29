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
import { NAVIGATION_TIMEOUT, showLoading } from '../ui/loading';
import { isLoadingScene, type LoadingScene } from '../ui/loading-scenes';
import type { IslandRuntime } from './island-runtime';
import { initHistoryBack, initRipple } from './page-ui';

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

const ERROR_PAGE_ISLANDS = ['appearance', 'nav', 'totop', 'scrollbar'];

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

function parseScene(value: string | null | undefined): LoadingScene {
  return isLoadingScene(value) ? value : 'generic';
}

function sceneMessage(scene: LoadingScene): string {
  switch (scene) {
    case 'extract':
      return '正在打开压缩包…';
    case 'format':
      return '正在格式化…';
    case 'export':
      return '正在导出…';
    default:
      return '正在加载…';
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function assetVersion(): string {
  const fromBody = document.body.dataset.assetVersion || '';
  if (fromBody) return fromBody;
  const link = document.querySelector<HTMLLinkElement>('link[href*="__mirador=asset"]');
  if (!link) return '';
  try {
    return new URL(link.href, location.href).searchParams.get('v') || '';
  } catch {
    return '';
  }
}

function nonceValue(): string {
  const script = document.querySelector<HTMLScriptElement>('script[nonce]');
  if (!script) return '';
  return script.getAttribute('nonce') || script.nonce || '';
}

function assetHref(name: string): string {
  return `/_assets/${name}?__mirador=asset&v=${assetVersion()}`;
}

function ensureHighlight(): Promise<void> {
  if (window.hljs) return Promise.resolve();
  if (highlightPromise) return highlightPromise;
  highlightPromise = new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = assetHref('highlight.css');
    const appCss = document.querySelector<HTMLLinkElement>('link[href*="app.css"]');
    if (appCss?.parentNode) appCss.parentNode.insertBefore(link, appCss);
    else document.head.appendChild(link);
    const script = document.createElement('script');
    script.src = assetHref('highlight.js');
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

function setTopbarTitle(title: string | null): void {
  const header = document.querySelector<HTMLElement>('.topbar');
  if (!header) return;
  let host = header.querySelector<HTMLElement>('.topbar-title');
  if (!title) {
    host?.remove();
    return;
  }
  if (!host) {
    host = document.createElement('div');
    host.className = 'topbar-title';
    host.appendChild(document.createElement('h1'));
    const actions = header.querySelector('.topbar-actions');
    header.insertBefore(host, actions);
  }
  let heading = host.querySelector<HTMLElement>('h1');
  if (!heading) {
    heading = document.createElement('h1');
    host.appendChild(heading);
  }
  heading.textContent = title;
}

function setCrumbs(html: string | null): void {
  const app = document.querySelector<HTMLElement>('.app');
  if (!app) return;
  let crumb = app.querySelector<HTMLElement>('.gap-crumb');
  if (!html) {
    crumb?.remove();
    app.classList.remove('has-gap-crumb');
    return;
  }
  if (!crumb) {
    crumb = document.createElement('div');
    crumb.className = 'gap-crumb';
    const nav = app.querySelector('.nav-panel');
    app.insertBefore(crumb, nav);
  }
  crumb.innerHTML = html;
  app.classList.add('has-gap-crumb');
}

function setTocRail(hasToc: boolean): void {
  const shell = document.getElementById('shell');
  if (!shell) return;
  let rail = document.getElementById('toc-rail');
  if (hasToc) {
    if (!rail) {
      rail = document.createElement('aside');
      rail.className = 'toc-rail';
      rail.id = 'toc-rail';
      rail.setAttribute('aria-label', '本页目录');
      shell.appendChild(rail);
    }
    shell.classList.add('has-toc');
  } else {
    rail?.remove();
    shell.classList.remove('has-toc');
  }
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

  document.title = `${payload.title} · mirador`;
  setTopbarTitle(payload.topbarTitle);
  setCrumbs(payload.gapCrumb);
  setTocRail(payload.hasToc);

  const main = document.querySelector<HTMLElement>('.main');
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

  const card = document.querySelector<HTMLElement>('.content-card');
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
  document.dispatchEvent(
    new CustomEvent('mirador:route-change', {
      detail: { url: target.href, pathname: target.pathname, search: target.search, hash: target.hash },
    }),
  );
}

function fallbackPayload(status: number, message: string, url: string): PagePayload {
  const title =
    status === 404
      ? '页面不存在'
      : status === 405 || status === 400
        ? '请求无法处理'
        : status === 403
          ? '无法访问'
          : status === 413
            ? '无法预览'
            : status >= 500
              ? '服务异常'
              : '请求无法处理';
  const target = new URL(url, location.href);
  const rootPrefix = document.body.dataset.rootPrefix || '/';
  const rootHome = document.body.dataset.rootHome || '/';
  const rootName = document.body.dataset.rootName || '';
  const multiRoot = document.body.dataset.multiRoot === '1';
  const navApi = document.body.dataset.navApi || (rootName ? `${rootPrefix}_nav` : '');
  const relativePath = pathWithoutRoot(target.pathname, rootPrefix);
  const homeHref = escapeHtml(rootHome);
  const body =
    `<div class="content-card"><div class="empty-state" data-error-page="1">` +
    `<div class="error-icon"><span class="icon material-symbols-rounded" data-icon="error" aria-hidden="true"></span></div>` +
    `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>` +
    `<div class="page-actions">` +
    `<a class="action primary" href="${homeHref}" data-history-back data-history-fallback="${homeHref}" data-loading-scene="generic">` +
    `<span class="icon material-symbols-rounded" data-icon="arrow_back" aria-hidden="true"></span><span>返回上一页</span></a>` +
    `<a class="action" href="${homeHref}" data-loading-scene="generic">` +
    `<span class="icon material-symbols-rounded" data-icon="home" aria-hidden="true"></span><span>返回首页</span></a>` +
    `</div></div></div>`;
  return {
    status,
    pageKind: 'other',
    title,
    rel: relativePath,
    topbarTitle: null,
    gapCrumb: null,
    body,
    islands: ERROR_PAGE_ISLANDS,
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
  message: string,
  url: string,
  options: NavigateOptions,
  navId: number,
): Promise<void> {
  if (navId !== currentNav) return;
  const payload = fallbackPayload(status, message, url);
  await applyPage(payload, url, options, navId);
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
    message: options.message || sceneMessage(scene),
    delay: 180,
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
    await renderFallbackError(0, '页面加载失败，请稍后重试', url, options, navId);
    return;
  }
  if (navId !== currentNav) return;
  if (response.kind === 'page') {
    try {
      await applyPage(response, url, options, navId);
    } catch (error) {
      markError('shell', error);
      await renderFallbackError(0, '页面加载失败，请稍后重试', url, options, navId);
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
    await renderFallbackError(response.status, response.message, url, options, navId);
  }
}

function shouldHandleLink(anchor: HTMLAnchorElement, event: MouseEvent): URL | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  if (anchor.hasAttribute('download') || anchor.hasAttribute('data-no-loading')) return null;
  if (anchor.hasAttribute('data-zip')) return null;
  const targetAttr = anchor.getAttribute('target');
  if (targetAttr && targetAttr !== '_self' && targetAttr !== '_top' && targetAttr !== '_parent') {
    return null;
  }
  let url: URL;
  try {
    url = new URL(anchor.href, location.href);
  } catch {
    return null;
  }
  if (url.origin !== location.origin) return null;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.pathname.startsWith('/_assets/')) return null;
  if (
    url.searchParams.has('__mirador') ||
    url.searchParams.has('download') ||
    url.searchParams.has('prepare') ||
    url.searchParams.has('token')
  ) {
    return null;
  }
  if (url.href === location.href) return null;
  if (url.pathname === location.pathname && url.search === location.search) return null;
  return url;
}

function installRouter(): void {
  if (routerInstalled) return;
  routerInstalled = true;
  window.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest<HTMLAnchorElement>('a[href]');
    if (!anchor) return;
    const url = shouldHandleLink(anchor, event);
    if (!url) return;
    event.preventDefault();
    const scene = parseScene(anchor.dataset.loadingScene || anchor.getAttribute('data-loading-scene'));
    const raw = (anchor.getAttribute('data-loading') || '').trim();
    const message = raw && raw !== 'off' && raw !== 'none' ? raw : undefined;
    void loadRoute(url.href, { push: true, scene, message, inApp: true });
  });
  window.addEventListener('submit', (event) => {
    if (event.defaultPrevented) return;
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const submitter = event.submitter instanceof HTMLElement ? event.submitter : null;
    if (
      form.hasAttribute('data-no-loading') ||
      submitter?.hasAttribute('data-no-loading')
    ) {
      return;
    }
    const raw =
      submitter?.getAttribute('data-loading') ?? form.getAttribute('data-loading') ?? '';
    if (raw === 'off' || raw === 'none') return;
    const sceneRaw =
      submitter?.getAttribute('data-loading-scene') ?? form.getAttribute('data-loading-scene');
    const scene = parseScene(sceneRaw);
    const message = raw.trim() ? raw.trim() : undefined;
    if (!isLoadingScene(sceneRaw) && !message) return;
    const targetAttr = submitter?.getAttribute('formtarget') || form.getAttribute('target') || '';
    if (targetAttr && targetAttr !== '_self' && targetAttr !== '_top' && targetAttr !== '_parent') {
      return;
    }
    const method = (
      submitter?.getAttribute('formmethod') ||
      form.getAttribute('method') ||
      'get'
    ).toLowerCase();
    if (method !== 'get' && method !== 'post') return;
    const action =
      submitter?.getAttribute('formaction') || form.getAttribute('action') || location.href;
    let url: URL;
    try {
      url = new URL(action, location.href);
    } catch {
      return;
    }
    if (url.origin !== location.origin) return;
    event.preventDefault();
    if (method === 'post') {
      const params = new URLSearchParams();
      for (const [key, value] of new FormData(form)) {
        if (typeof value === 'string') params.append(key, value);
      }
      void loadRoute(url.href, {
        push: true,
        scene,
        message,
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
    url.search = params.toString();
    void loadRoute(url.href, { push: true, scene, message, inApp: true });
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
      void loadRoute(target.href, { push: true, scene: parseScene(scene), inApp: true });
    },
  };
  initRipple();
  initHistoryBack();
  installTableLayout();
  installRouter();
  const scene = parseScene(document.body.dataset.routeScene);
  void loadRoute(location.href, { push: false, scene, initial: true });
}
