import type { IslandDefinition } from './types';
import { DATA_ATTRS, DOM_SELECTORS, queryDom } from './contracts/dom';
import { mountAppearance } from './islands/appearance';
import { mountRoots } from './islands/roots';
import { mountNav } from './islands/nav';
import { mountMore } from './islands/more';
import { mountDirRows } from './islands/dirrows';
import { mountFileTools } from './islands/filetools';
import { mountDirZip } from './islands/dirzip';
import { mountIslandHead } from './islands/islandhead';
import { mountBackToTop } from './islands/totop';
import { mountToc } from './islands/toc';
import { mountLineTarget } from './islands/linetarget';
import { mountMarkdownCode } from './islands/code';
import { mountSource } from './islands/source';
import { mountMinimap } from './islands/minimap';
import { mountCardScrollbar } from './islands/cardscroll';
import { mountExport } from './islands/export';
import { mountSettings } from './islands/settings';
import { mountArchiveUnlock } from './islands/archive';

export const islands: Record<string, IslandDefinition> = {
  appearance: {
    name: 'appearance',
    when: 'immediate',
    singleton: true,
    root: () => document.getElementById('appearance-toggle'),
    mount: mountAppearance,
  },
  roots: {
    name: 'roots',
    when: 'immediate',
    // The selection page is a standalone document: one portal for the page.
    // It is not a document-lifetime singleton because its tooltip returns a
    // cleanup; mountRoots still guards against mounting a second portal.
    root: () => queryDom(document, DOM_SELECTORS.rootsGrid),
    mount: mountRoots,
  },
  nav: {
    name: 'nav',
    when: 'immediate',
    root: () => document.getElementById('nav-toggle'),
    mount: mountNav,
  },
  islandhead: {
    name: 'islandhead',
    when: 'immediate',
    root: () => queryDom(document, DOM_SELECTORS.islandHead),
    mount: mountIslandHead,
  },
  filetools: {
    name: 'filetools',
    when: 'immediate',
    root: () => queryDom(document, DOM_SELECTORS.islandHead),
    mount: mountFileTools,
  },
  dirzip: {
    name: 'dirzip',
    when: 'immediate',
    singleton: true,
    // The listener is document delegation, so a zip link may appear on any
    // later route without remounting the island.
    root: () => document.body,
    mount: mountDirZip,
  },
  dirrows: {
    name: 'dirrows',
    when: 'immediate',
    root: () => queryDom(document, DOM_SELECTORS.dirRow),
    mount: mountDirRows,
  },
  more: {
    name: 'more',
    when: 'immediate',
    root: () => queryDom(document, DOM_SELECTORS.moreMenu),
    mount: mountMore,
  },
  totop: {
    name: 'totop',
    when: 'immediate',
    singleton: true,
    root: () => (document.body.hasAttribute(DATA_ATTRS.toTop) ? document.body : null),
    mount: mountBackToTop,
  },
  toc: {
    name: 'toc',
    when: 'immediate',
    root: () => document.getElementById('toc-rail'),
    mount: mountToc,
  },
  linetarget: {
    name: 'linetarget',
    when: 'idle',
    root: () => queryDom(document, DOM_SELECTORS.markdownBody),
    mount: mountLineTarget,
  },
  code: {
    name: 'code',
    when: 'idle',
    root: () => queryDom(document, DOM_SELECTORS.markdownBody),
    mount: mountMarkdownCode,
  },
  source: {
    name: 'source',
    when: 'visible',
    root: () => queryDom(document, DOM_SELECTORS.sourceWrap),
    mount: mountSource,
  },
  minimap: {
    name: 'minimap',
    when: 'immediate',
    root: () => queryDom(document, DOM_SELECTORS.sourceWrap),
    mount: mountMinimap,
  },
  scrollbar: {
    name: 'scrollbar',
    when: 'immediate',
    root: () => queryDom(document, DOM_SELECTORS.contentCard),
    mount: mountCardScrollbar,
  },
  archive: {
    name: 'archive',
    when: 'immediate',
    root: () => document.getElementById('archive-unlock-dialog'),
    mount: mountArchiveUnlock,
  },
  settings: {
    name: 'settings',
    when: 'immediate',
    root: () => document.getElementById('settings-page'),
    mount: mountSettings,
  },
  export: {
    name: 'export',
    // Export buttons are primary controls: bind them before the page is
    // considered ready instead of leaving an idle-callback click window.
    when: 'immediate',
    root: () => document.getElementById('export-png') ?? document.getElementById('export-html'),
    mount: mountExport,
  },
};
