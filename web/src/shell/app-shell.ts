/**
 * Client application shell and router entry.
 *
 * The server returns a fast shell (topbar, breadcrumb, content skeleton) for
 * browser document navigations. This entry boots one shared island runtime into
 * the client router; implementation lives under `./app-shell/`: `page.ts`
 * (page payload fetch, swap, fallback error), `route.ts` (route loading and
 * redirects), `router.ts` (link/form/popstate intent), `highlight.ts` (lazy
 * highlight assets), `state.ts` (shared mutable shell state and diagnostics) and
 * `types.ts` (payload/envelope types).
 */
import { installTableLayout } from '../table-layout';
import { resolveLoadingScene } from '../ui/loading-scenes';
import type { IslandRuntime } from './island-runtime';
import { initHistoryBack, initRipple } from './page-ui';
import { installRouter } from './app-shell/router';
import { loadRoute } from './app-shell/route';
import { DATA_ATTRS } from '../contracts/dom';
import { shellState } from './app-shell/state';

export function bootShell(runtime: IslandRuntime): void {
  if (shellState.booted) return;
  shellState.booted = true;
  shellState.islandRuntime = runtime;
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
  const scene = resolveLoadingScene(document.body.getAttribute(DATA_ATTRS.routeScene));
  void loadRoute(location.href, { push: false, scene, initial: true });
}
