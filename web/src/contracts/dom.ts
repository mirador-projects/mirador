/**
 * Shared DOM / data-* contract registry for the browser runtime.
 *
 * Leaf module (no imports): every entry is a plain selector or attribute
 * string used by more than one runtime module. Keeping the structural class
 * names and the server-emitted `data-*` vocabulary in one place lets the
 * shell, islands, global search and export agree on the same strings without
 * copying literals; the rendered markup and attribute values are unchanged.
 *
 * Every class/id/data-* selector queried by the browser runtime and every
 * data-* attribute name read or written by code is registered here: the
 * architecture rule R-VOCAB-04 rejects literal unregistered selectors,
 * unregistered data-* names and direct dataset.* access outside this module.
 * Pure semantic element selectors (e.g. img, h1, summary) may stay local to
 * their call site. Other contract modules (media, island events, export rules)
 * own their JSON/event vocabularies and are mirrored by DATA_ATTRS for the
 * DOM data-* names they emit.
 */

/**
 * Standalone Markdown article selector for bundles that must stay tiny (the
 * table-layout runtime is embedded into single-file/offline exports): importing
 * only this constant lets esbuild tree-shake the rest of the registry out.
 */
export const MARKDOWN_BODY_SELECTOR = '.markdown-body';

/** Structural selectors shared by islands, shell and global search. */
export const DOM_SELECTORS = {
  contentCard: '.content-card',
  islandHead: '.island-head',
  markdownBody: MARKDOWN_BODY_SELECTOR,
  dirRow: '.dir-row',
  dirList: '.dir-list',
  dirHead: '.dir-head',
  rowActions: '.row-actions',
  rowName: '.nm',
  sourceWrap: '.source-wrap',
  sourceChunk: '.source-chunk',
  sourceCode: '.source .code code',
  sourceChunkCode: '.source-chunk .code code',
  sourceAnyCode: '.source .code code, .source-chunk .code code',
  codeBlock: '.code code',
  codeRegion: '.code',
  moreMenu: '.more-menu',
  moreButton: '.more-btn',
  findPanel: '.find-panel',
  toTop: '.totop',
  tocRail: '.toc-rail',
  tocIsland: '.toc-island',
  tocPop: '.toc-pop',
  tocLink: '.toc-link',
  tocTick: '.toc-tick',
  tocRailButton: '.toc-rail-btn',
  rootCardName: '.root-card-name',
  lineTarget: '.line-target',
  srcLine: '.src-line',
  headCol: '.head-col',
  dirSort: '.dir-sort',
  topbar: '.topbar',
  main: '.main',
  shell: '#shell',
  navPanel: '#nav-panel',
  navToggle: '#nav-toggle',
  navActiveFile: '.nav-file.is-active',
  mediaViewer: '.media-viewer',
  mediaDialog: 'dialog.media-viewer',
  mediaPlayable: '.media-video, .media-audio',
  mediaViewerHost: '.media-viewer-host',
  settingsPage: '#settings-page',
  rootsGrid: '[data-roots-grid]',
  gsDialog: '#gs-dialog',
  gsInput: '#gs-input',
  gsResults: '#gs-results',
  codeBlockContainer: '.code-block',
  codeBar: '.code-bar',
  copyButton: '.copy-btn',
  metaSize: '.meta-size',
  metaTime: '.meta-time',
  downloadLink: '.dl',
  islandMore: '.island-more',
  helpTip: '.help-tip',
  helpTipChild: ':scope > .help-tip',
  settingsHelp: '.settings-help',
  fieldHelpTrigger: '.field-help-trigger',
  fieldHelpClose: '.field-help__close',
  settingsStandaloneMain: '.settings-standalone-main',
  findClose: '.find-close',
  findPrev: '.find-prev',
  findNext: '.find-next',
  findHit: 'mark.find-hit',
  formatFailureDesc: '#format-failure-desc',
  actionLabel: 'span:not(.icon)',
  copyLabel: '.copy-label',
  scopeActionLabel: ':scope > span:not(.icon)',
  iconMaterialSymbolsRounded: '.icon.material-symbols-rounded',
  appScript: 'script[src*="/_assets/app.js"]',
  archiveUnlockForm: '#archive-unlock-form',
  archiveUnlockPassword: '#archive-unlock-password',
  archiveUnlockError: '#archive-unlock-error',
  archiveUnlockLayer: '#archive-unlock-layer',
  archiveUnlockSubmit: '#archive-unlock-submit',
  archiveUnlockCancel: '#archive-unlock-cancel',
  dirSortOpen: '.dir-sort-open',
  dirSheetClose: '.dir-sheet-close',
  dirSheetDone: '.dir-sheet-done',
  dirSortTitle: '#dir-sort-title',
  scopeDownloadLinks: ':scope > .dl:not(.more-btn)',
  scopeDownloadLink: ':scope > .dl',
  anchorRowName: 'a.nm',
  mediaViewerOrToTop: '.media-viewer, .totop',
  icon: '.icon',
  exportRemovableChrome: '.code-bar .copy-btn, .copy-btn, .media-viewer, .totop',
  downloadActionLinks: '.island-actions a.action[href*="?download=1"], .more-panel a.action[href*="?download=1"]',
  breadcrumbLinks: '.gap-crumb .crumbs a[href]',
  archiveNotices: '.archive-notices',
  archiveNoticesTrigger: '.archive-notices-trigger',
  islandActions: '.island-actions',
  islandMeta: '.island-meta',
  islandMetaMenu: '.island-meta-menu',
  anchorZoom: 'a.zoom',
  actionOrDownload: '.action, .dl',
  settingsForm: 'form.settings-form',
  settingsGroupDetails: 'details.settings-group',
  pathPicker: '.path-picker',
  settingsField: '.settings-field',
  settingsCheck: '.settings-check',
  pathPickerFile: '.path-picker-file',
  settingsFormNumericInput: 'form.settings-form input[inputmode="numeric"]',
  pluginCard: '.plugin-card',
  pluginName: '.plugin-name',
  labelOrSettingsField: 'label, .settings-field',
  settingsSummaryTitle: '.settings-summary-title',
  settingsFieldOrCheckOrPluginCard: '.settings-field, .settings-check, .plugin-card',
  fmtCardHead: '.fmt-card-head',
  pluginCardRow: '.plugin-card-row',
  settingsSizeFieldOrPicker: '.settings-size-field, .path-picker',
  settingsFieldMetadata: '#settings-field-metadata',
  pathPickerRemove: '.path-picker-remove',
  pathPickerInput: '.path-picker-input',
  pathPickerButton: '.path-picker-button',
  pathPickerLabel: '.path-picker-label',
  pathPickerChip: '.path-picker-chip',
  pathPickerChipLabel: '.path-picker-chip-label',
  settingsRootName: '.settings-root-name',
  settingsRootPath: '.settings-root-path',
  settingsErrorRootRows: '#settings-error-root_rows',
  sourceWrapVisible: '.source-wrap:not([hidden])',
  source: '.source',
  gutter: '.gutter',
  sourceOrChunk: '.source, .source-chunk',
  sourceChunked: '.source-chunked',
  tocList: '.toc-list',
  topbarTitle: '.topbar-title',
  tableScroll: '.table-scroll',
  srOnly: '.sr-only',
  morePanel: '.more-panel',
  pageActions: '.page-actions',
  metaPanelBody: '.meta-panel-body',
} as const;

/**
 * Attributes owned by the shared table-layout runtime (also embedded into
 * single-file/offline exports). Standalone exports let the tiny bundle import
 * only these strings instead of the whole registry.
 */
export const TABLE_LAYOUT_ATTR = 'data-table-layout';
export const TABLE_NOWRAP_ATTR = 'data-table-nowrap';
export const TABLE_GENERATED_COLS_ATTR = 'data-table-cols';

/** Server-emitted and client-written `data-*` attribute names. */
export const DATA_ATTRS = {
  // Page shell and routing.
  page: 'data-page',
  islands: 'data-islands',
  shellChrome: 'data-shell-chrome',
  appShell: 'data-app-shell',
  currentPath: 'data-current-path',
  currentDir: 'data-current-dir',
  rootName: 'data-root-name',
  rootPrefix: 'data-root-prefix',
  rootHome: 'data-root-home',
  multiRoot: 'data-multi-root',
  navApi: 'data-nav-api',
  routeScene: 'data-route-scene',
  appReady: 'data-app-ready',
  islandsReady: 'data-islands-ready',
  hasToc: 'data-has-toc',
  split: 'data-split',
  // Error page contract.
  errorPage: 'data-error-page',
  errorIslands: 'data-error-islands',
  errorTitles: 'data-error-titles',
  errorNetworkMessage: 'data-error-network-message',
  // Export buttons and menu.
  exportName: 'data-export-name',
  exportMaxBytes: 'data-export-max-bytes',
  exportMaxPages: 'data-export-max-pages',
  exportMaxDepth: 'data-export-max-depth',
  exportOfflineUrl: 'data-export-offline-url',
  exportChoice: 'data-export-choice',
  // Source and format protocol.
  sourceLite: 'data-source-lite',
  sourceLines: 'data-source-lines',
  chunkLines: 'data-chunk-lines',
  sourceStart: 'data-start',
  sourceRows: 'data-rows',
  softWrap: 'data-soft-wrap',
  sourcepos: 'data-sourcepos',
  sourceFormatView: 'data-source-format-view',
  highlightReady: 'data-highlight-ready',
  highlightQueued: 'data-highlight-queued',
  highlightSkipped: 'data-highlight-skipped',
  gutterReady: 'data-gutter-ready',
  sourceFormatted: 'data-source-formatted',
  formatProvider: 'data-format-provider',
  formatEngine: 'data-format-engine',
  formatWorker: 'data-format-worker',
  formatLanguage: 'data-format-language',
  formatFilename: 'data-format-filename',
  formatFamily: 'data-format-family',
  formatCandidates: 'data-format-candidates',
  formatFailure: 'data-format-failure',
  // Media viewer opener protocol (`contracts/media-contract.ts` owns the
  // behavior; these names mirror the attributes it reads).
  media: 'data-media',
  mediaSrc: 'data-media-src',
  mediaName: 'data-media-name',
  mediaTrigger: 'data-media-trigger',
  mediaIgnore: 'data-media-ignore',
  mediaViewerHost: 'data-media-viewer-host',
  // Roots selection page and roots editor.
  rootsGrid: 'data-roots-grid',
  rootsEditor: 'data-roots-editor',
  rootsList: 'data-roots-list',
  rootsTooltip: 'data-roots-tooltip',
  rootRow: 'data-root-row',
  rootId: 'data-root-id',
  rootDelete: 'data-root-delete',
  rootAdd: 'data-root-add',
  rootCard: 'data-root-card',
  // Directory and navigation controls.
  dirToolbar: 'data-dir-toolbar',
  dirSortValue: 'data-dir-sort-value',
  dirScrim: 'data-dir-scrim',
  sort: 'data-sort',
  sortField: 'data-sort-field',
  sortDir: 'data-sort-dir',
  kind: 'data-kind',
  size: 'data-size',
  mtime: 'data-mtime',
  navOpen: 'data-nav-open',
  // Loading overlay and global search.
  loading: 'data-loading',
  loadingScene: 'data-loading-scene',
  noLoading: 'data-no-loading',
  gsTrigger: 'data-gs-trigger',
  gsOverlay: 'data-gs-overlay',
  gsSearch: 'data-gs-search',
  gsSubmitText: 'data-gs-submit-text',
  gsScope: 'data-gs-scope',
  gsClose: 'data-gs-close',
  gsRetry: 'data-gs-retry',
  gsMoreRetry: 'data-gs-more-retry',
  gsMoreStatus: 'data-gs-more-status',
  gsPath: 'data-gs-path',
  target: 'data-target',
  navRoot: 'data-root',
  railOwner: 'data-rail-owner',
  // Theme, copy and tooltip hooks.
  theme: 'data-theme',
  themeMode: 'data-theme-mode',
  palette: 'data-palette',
  copyConfig: 'data-copy-config',
  icon: 'data-icon',
  toTop: 'data-totop',
  // Tooltips, copy feedback and dialog state.
  tip: 'data-tip',
  copyState: 'data-copy-state',
  copyDoneLabel: 'data-copy-done-label',
  copyFailLabel: 'data-copy-fail-label',
  placement: 'data-placement',
  titleTooltip: 'data-title-tooltip',
  menuOpen: 'data-menu-open',
  // Appearance and archive dialogs.
  themeOpt: 'data-theme-opt',
  paletteOpt: 'data-palette-opt',
  archiveEndpoint: 'data-archive-endpoint',
  archiveCancel: 'data-archive-cancel',
  archivePath: 'data-archive-path',
  archiveQuery: 'data-archive-query',
  // Files, rows, zip and history links.
  name: 'data-name',
  file: 'data-file',
  charset: 'data-charset',
  zip: 'data-zip',
  historyBack: 'data-history-back',
  historyFallback: 'data-history-fallback',
  // Export/offline markers and source/minimap state.
  miradorMarkdown: 'data-mirador-markdown',
  originalIcon: 'data-original-icon',
  lines: 'data-lines',
  windowStart: 'data-window-start',
  fit: 'data-fit',
  // Settings page hooks.
  sessionMs: 'data-session-ms',
  label: 'data-label',
  pathTitle: 'data-path-title',
  state: 'data-state',
  uploaded: 'data-uploaded',
  openConfirm: 'data-open-confirm',
  confirmAction: 'data-confirm-action',
  confirmField: 'data-confirm-field',
  hostField: 'data-host-field',
  hostCustom: 'data-host-custom',
  summaryFlags: 'data-summary-flags',
  // Shell/loading state and table layout.
  skeleton: 'data-skeleton',
  assetVersion: 'data-asset-version',
  loadingOverlay: 'data-loading-overlay',
  scene: 'data-scene',
  tone: 'data-tone',
  ripple: 'data-ripple',
  tableLayout: TABLE_LAYOUT_ATTR,
  tableNowrap: TABLE_NOWRAP_ATTR,
  tableCols: TABLE_GENERATED_COLS_ATTR,
} as const;

/** Closed value domains for the shared attributes. */
export const DATA_VALUES = {
  page: { dir: 'dir', doc: 'doc', source: 'source', other: 'other', settings: 'settings', roots: 'roots' },
  toggle: { on: '1', off: '0' },
  mediaKind: { image: 'image', video: 'video', audio: 'audio' },
  formatEngine: { prettier: 'prettier', system: 'system' },
} as const;

/** Build an attribute selector from a registered `data-*` name. */
export function attrSelector(name: string, value?: string): string {
  return value === undefined ? `[${name}]` : `[${name}="${value}"]`;
}

/** `querySelector` bound to a registered selector, keeping call sites terse. */
export function queryDom<T extends Element = HTMLElement>(
  root: ParentNode,
  selector: string,
): T | null {
  return root.querySelector<T>(selector);
}

/** `querySelectorAll` bound to a registered selector, returned as an array. */
export function queryDomAll<T extends Element = HTMLElement>(
  root: ParentNode,
  selector: string,
): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}