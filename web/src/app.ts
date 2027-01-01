import './styles/tokens.css';
import './styles/base.css';
import './styles/shell.css';
import './styles/m3.css';
import './styles/m3-components.css';
import './styles/tables.css';
import './styles/settings.css';
import './styles/format.css';
import './styles/media.css';
import './styles/archive.css';
import './styles/search.css';
import './styles/palettes-dark.css';
import './styles/loading.css';
import './styles/skeleton.css';
import './styles/settings-help.css';
// The multi-root selection page overrides the fixed-shell scroll rules, so its
// stylesheet must stay last in the cascade (UI-13).
import './styles/roots.css';
import { islands } from './islands';
import { DATA_ATTRS, DATA_VALUES } from './contracts/dom';
import { mountMediaViewer } from './islands/media';
import { mountGlobalSearch } from './global-search';
import { installTableLayout } from './table-layout';
import { createIslandRuntime, type IslandRuntime } from './shell/island-runtime';
import type { IslandDiagnostics } from './types';
import { installNavigationLoading } from './ui/loading';
import { bootShell } from './shell/app-shell';
import { initHistoryBack, initRipple } from './shell/page-ui';
import { mountTitleTooltip } from './shell/title-tooltip';

/**
 * Direct (non-shell) pages keep the full legacy page behaviour: navigation
 * loading overlay, table layout runtime, ripple and error-page history back.
 */
function bootLegacy(runtime: IslandRuntime): void {
  installNavigationLoading();
  installTableLayout();
  initRipple();
  initHistoryBack();
  void runtime.mountManifest(document.body.getAttribute(DATA_ATTRS.islands) || '').then(() => {
    document.documentElement.setAttribute(DATA_ATTRS.islandsReady, 'ready');
  });
}

/**
 * Standalone documents (settings and the multi-root selection page) mount only
 * their own islands plus the shared infrastructure they actually use:
 * ripple for their controls and the legacy navigation overlay (UI-07 exercises
 * marked links on the selection page). They have no shell topbar, no
 * history-back links and no Markdown tables, so the table layout runtime and
 * history-back handler are not installed on them (UI-A6).
 */
function bootStandalone(runtime: IslandRuntime): void {
  installNavigationLoading();
  initRipple();
  void runtime.mountManifest(document.body.getAttribute(DATA_ATTRS.islands) || '').then(() => {
    document.documentElement.setAttribute(DATA_ATTRS.islandsReady, 'ready');
  });
}

function start(): void {
  document.documentElement.classList.add('js');
  const diagnostics: IslandDiagnostics = { mounted: [], errors: [], registry: [] };
  window.__miradorIslands = diagnostics;
  const runtime = createIslandRuntime({ registry: islands, diagnostics });
  // Release per-page listeners when the document is discarded. bfcache
  // restores keep the page alive, so their cleanups are deferred until a real
  // unload (singleton document services remain for the document lifetime).
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) runtime.cleanupPage();
  });
  if (document.body.getAttribute(DATA_ATTRS.page) === DATA_VALUES.page.settings) {
    bootStandalone(runtime);
    return;
  }
  // The root selection page is a standalone document: it has no application
  // shell, topbar, navigation tree or media rows. Only its own islands mount.
  if (document.body.getAttribute(DATA_ATTRS.page) === DATA_VALUES.page.roots) {
    bootStandalone(runtime);
    return;
  }
  // The media viewer is a document-level service shared by directory rows,
  // Markdown images and the site navigation; it is not a page island.
  mountMediaViewer();
  // Global search is a document-level service (not a page island), shared by
  // the topbar trigger, Ctrl/Cmd+K and client-side navigation.
  mountGlobalSearch();
  // Desktop topbar title tooltip: shared body-level portal, no page island.
  mountTitleTooltip();
  if (document.body.getAttribute(DATA_ATTRS.appShell) === DATA_VALUES.toggle.on) {
    bootShell(runtime);
    return;
  }
  bootLegacy(runtime);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
  start();
}
