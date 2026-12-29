import './styles/tokens.css';
import './styles/base.css';
import './styles/shell.css';
import './styles/m3.css';
import './styles/m3-components.css';
import './styles/tables.css';
import './styles/settings.css';
import './styles/format.css';
import './styles/palettes-dark.css';
import './styles/loading.css';
import './styles/skeleton.css';
import './styles/settings-help.css';
// The multi-root selection page overrides the fixed-shell scroll rules, so its
// stylesheet must stay last in the cascade (UI-13).
import './styles/roots.css';
import { islands } from './islands';
import { mountMediaViewer } from './islands/media';
import { installTableLayout } from './table-layout';
import { createIslandRuntime, type IslandRuntime } from './shell/island-runtime';
import type { IslandDiagnostics } from './types';
import { installNavigationLoading } from './ui/loading';
import { bootShell } from './shell/app-shell';
import { initHistoryBack, initRipple } from './shell/page-ui';
import { mountTitleTooltip } from './shell/title-tooltip';

function bootLegacy(runtime: IslandRuntime): void {
  installNavigationLoading();
  installTableLayout();
  initRipple();
  initHistoryBack();
  void runtime.mountManifest(document.body.dataset.islands || '').then(() => {
    document.documentElement.dataset.islandsReady = 'ready';
  });
}

function start(): void {
  document.documentElement.classList.add('js');
  const diagnostics: IslandDiagnostics = { mounted: [], errors: [], registry: [] };
  window.__miradorIslands = diagnostics;
  const runtime = createIslandRuntime({ registry: islands, diagnostics });
  if (document.body.dataset.page === 'settings') {
    bootLegacy(runtime);
    return;
  }
  // The root selection page is a standalone document: it has no application
  // shell, topbar, navigation tree or media rows. Only its own islands mount.
  if (document.body.dataset.page === 'roots') {
    bootLegacy(runtime);
    return;
  }
  // The media viewer is a document-level service shared by directory rows,
  // Markdown images and the site navigation; it is not a page island.
  mountMediaViewer();
  // Desktop topbar title tooltip: shared body-level portal, no page island.
  mountTitleTooltip();
  if (document.body.dataset.appShell === '1') {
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
