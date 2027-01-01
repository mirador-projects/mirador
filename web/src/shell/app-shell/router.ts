// Link/form/popstate router: resolves same-origin navigation intent, sends
// in-app navigations through the client route loader and preserves hash-only
// history changes.

import { resolveAnchorIntent, resolveFormIntent } from "../../ui/navigation-intent";
import { loadRoute } from "./route";
import { shellState } from "./state";

export function installRouter(): void {
  if (shellState.routerInstalled) return;
  shellState.routerInstalled = true;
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
      shellState.lastRenderedUrl &&
      url.pathname === shellState.lastRenderedUrl.pathname &&
      url.search === shellState.lastRenderedUrl.search
    ) {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      return;
    }
    void loadRoute(url.href, { push: false, inApp: true });
  });
}
