/**
 * Page-level interaction helpers shared by the client shell and legacy pages
 * (the independent settings page still boots its own islands).
 */
const RIPPLE_SELECTOR = [
  '.icon-btn', '.action', '.nav-row', '.dir-sort', '.appearance-opt', '.export-choice',
  '.copy-btn', '.media-btn', '.toc-link', '.toc-top', '.toc-rail-btn', '.toc-close',
  '.dir-row .dl', '.totop',
].join(',');

export function initRipple(): void {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const host = (event.target as Element | null)?.closest<HTMLElement>(RIPPLE_SELECTOR);
    if (!host || (host as HTMLButtonElement).disabled) return;
    const rect = host.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const size = Math.max(rect.width, rect.height) * 2.1;
    const ripple = document.createElement('span');
    ripple.className = 'md-ripple';
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${event.clientY - rect.top - size / 2}px`;
    host.classList.add('is-rippling');
    host.appendChild(ripple);
    let cleaned = false;
    const cleanup = (): void => {
      if (cleaned) return;
      cleaned = true;
      ripple.remove();
      host.classList.remove('is-rippling');
    };
    ripple.addEventListener('animationend', cleanup);
    window.setTimeout(cleanup, 650);
  });
}

interface HistoryBackNavigation {
  canGoBack?: boolean;
}

/**
 * 错误页「返回上一页」：优先回退浏览历史，没有可回退历史时回到安全入口（默认
 * 首页）。Chromium 111+ 的 Navigation API `canGoBack` 能区分「首次直接打开」
 * 与「确实有上一页」，不会像 `history.length` 那样在首个页面掉回 about:blank；
 * 不支持时退回 referrer + history.length 启发式。链接的 href 始终保留首页
 * fallback，禁用 JS 时仍可用。
 */
export function initHistoryBack(): void {
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target as Element | null;
    const link = target?.closest<HTMLAnchorElement>('a[data-history-back]');
    if (!link) return;
    const fallback = link.dataset.historyFallback || link.getAttribute('href') || '/';
    const navigation = (window as unknown as { navigation?: HistoryBackNavigation }).navigation;
    const canGoBack =
      typeof navigation?.canGoBack === 'boolean'
        ? navigation.canGoBack
        : window.history.length > 1 && document.referrer !== '';
    event.preventDefault();
    if (canGoBack) {
      window.history.back();
      return;
    }
    // 没有可回退的历史时把错误页替换成安全入口，而不是再压一条记录，
    // 避免浏览器后退又回到错误页形成往返。
    window.location.replace(fallback);
  });
}
