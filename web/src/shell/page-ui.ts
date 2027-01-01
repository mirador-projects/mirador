import { DATA_ATTRS, attrSelector } from '../contracts/dom';
/**
 * Page-level interaction helpers shared by the client shell and legacy pages
 * (the independent settings page still boots its own islands).
 */
/**
 * Page-level interaction helpers shared by the client shell and legacy pages
 * (the independent settings page still boots its own islands).
 *
 * Ripple targets and the ripple implementation live in `web/src/ripple.ts`
 * (F15: one explicit target list plus `[data-ripple]` opt-in); this module keeps
 * the `initRipple` export so `app.ts` and the legacy bootstrap keep one import
 * path.
 */
export { initRipple } from '../ripple';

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
    const link = target?.closest<HTMLAnchorElement>('a' + attrSelector(DATA_ATTRS.historyBack));
    if (!link) return;
    const fallback = link.getAttribute(DATA_ATTRS.historyFallback) || link.getAttribute('href') || '/';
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
