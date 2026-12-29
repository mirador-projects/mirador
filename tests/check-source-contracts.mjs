#!/usr/bin/env node
// 跨层静态源码契约：行为测试（Rust 公开 API 与 Chrome 集成）观察不到、但重构时
// 不能静默漂移的真实常量、回退规则、资源嵌入/安全不变量与用户可见文案。
//
// 分层原则：
//   - 行为可观测（DOM/HTTP/路由/导出行为/文案）由集成场景覆盖，不再逐字断言源码；
//   - 跨层常量/回退/资源嵌入/安全不变量集中在本脚本；
//   - 私有函数签名、内部变量、大段模板/分支字面量与压缩 CSS 不再锁定。
//
// 只使用 Node 的 fs/path，不依赖 POSIX shell、构建产物或浏览器；在本地
// `tests/run-all.sh` 与 CI 的 Ubuntu/Windows `test` job 中运行。逐项输出
// PASS/FAIL，任一失败非零退出。

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const cache = new Map();
let passed = 0;
const failures = [];

function read(rel) {
  if (!cache.has(rel)) {
    cache.set(rel, readFileSync(join(ROOT, rel), 'utf8'));
  }
  return cache.get(rel);
}

function group(title) {
  console.log(`\n== ${title} ==`);
}

function record(ok, team, label, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`PASS ${team} — ${label}`);
  } else {
    failures.push({ team, label, detail });
    console.log(`FAIL ${team} — ${label}${detail ? `: ${detail}` : ''}`);
  }
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

/** 对一个文件逐项断言包含指定源码片段。 */
function includes(team, file, checks) {
  let source;
  try {
    source = read(file);
  } catch (error) {
    for (const [label] of checks) record(false, team, label, `${file}: ${error.message}`);
    return;
  }
  for (const [label, needle] of checks) {
    const ok = source.includes(needle);
    record(ok, team, label, ok ? '' : `${file} 缺少 ${JSON.stringify(needle)}`);
  }
}

/** 对一个文件逐项断言不包含指定源码片段（已删除门禁/私有分支）。 */
function excludes(team, file, checks) {
  let source;
  try {
    source = read(file);
  } catch (error) {
    for (const [label] of checks) record(false, team, label, `${file}: ${error.message}`);
    return;
  }
  for (const [label, needle] of checks) {
    const ok = !source.includes(needle);
    record(ok, team, label, ok ? '' : `${file} 不应再包含 ${JSON.stringify(needle)}`);
  }
}

function stripCssComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** CSS 空白归一：只比较规则语义，不比较缩进/换行。 */
function normalizeCss(source) {
  return stripCssComments(source).replace(/\s+/g, ' ').trim();
}

/** 取出 CSS 预置块（支持内部嵌套花括号，例如 @media print 内的 @page）。 */
function cssBlock(source, prelude) {
  const text = stripCssComments(source);
  const start = text.indexOf(prelude);
  if (start === -1) throw new Error(`缺少块 ${JSON.stringify(prelude)}`);
  const open = text.indexOf('{', start + prelude.length);
  if (open === -1) throw new Error(`块 ${JSON.stringify(prelude)} 后缺少 {`);
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1;
    else if (text[index] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, index);
    }
  }
  throw new Error(`块 ${JSON.stringify(prelude)} 未闭合`);
}

/** 在指定 CSS 块内逐项断言归一化后的规则文本。 */
function cssBlockChecks(team, file, prelude, checks) {
  let block;
  try {
    block = normalizeCss(cssBlock(read(file), prelude));
  } catch (error) {
    for (const [label] of checks) record(false, team, label, `${file}: ${error.message}`);
    return;
  }
  for (const [label, needle] of checks) {
    const normalized = normalizeCss(needle);
    const ok = block.includes(normalized);
    record(ok, team, label, ok ? '' : `${file} 的 ${prelude} 块缺少 ${JSON.stringify(needle)}`);
  }
}

/** 在整份 CSS 中逐项断言归一化后的规则文本。 */
function cssChecks(team, file, checks) {
  let text;
  try {
    text = normalizeCss(read(file));
  } catch (error) {
    for (const [label] of checks) record(false, team, label, `${file}: ${error.message}`);
    return;
  }
  for (const [label, needle] of checks) {
    const normalized = normalizeCss(needle);
    const ok = text.includes(normalized);
    record(ok, team, label, ok ? '' : `${file} 缺少 ${JSON.stringify(needle)}`);
  }
}

function check(team, label, fn) {
  try {
    fn();
    record(true, team, label);
  } catch (error) {
    record(false, team, label, error.message);
  }
}

// ---------------------------------------------------------------------------
// 样式表接线：本脚本对 authored CSS 的断言必须真的进入 app.css 构建产物。
// ---------------------------------------------------------------------------

group('CSS — authored stylesheets reach the built bundle');
check('CSS', 'app.ts imports every web/src/styles/*.css', () => {
  const app = read('web/src/app.ts');
  const files = readdirSync(join(ROOT, 'web/src/styles'))
    .filter((name) => name.endsWith('.css'))
    .sort();
  expect(files.length > 0, 'web/src/styles has no CSS files');
  const missing = files.filter(
    (name) => !app.includes(`'./styles/${name}'`) && !app.includes(`"./styles/${name}"`),
  );
  expect(missing.length === 0, `web/src/app.ts 未导入：${missing.join(', ')}`);
});

// ---------------------------------------------------------------------------
// UI-07：只有真实常量、a11y 角色与 reduced-motion/print 回退无法由当前 Chrome
// 路径稳定触发；服务端 loading 标记、排除规则与场景清单由行为测试覆盖。
// ---------------------------------------------------------------------------

group('UI-07 — loading overlay timing, copy, a11y and CSS fallbacks');
includes('UI-07', 'web/src/ui/loading.ts', [
  ['navigation anti-flash delay is 180ms', 'const NAVIGATION_DELAY = 180;'],
  ['navigation fallback timeout is 15000ms', 'const NAVIGATION_TIMEOUT = 15000;'],
  ['loading copy for extract scene', '正在打开压缩包…'],
  ['loading copy for format scene', '正在格式化…'],
  ['loading copy for export scene', '正在导出…'],
  ['loading copy for navigation scenes', '正在加载…'],
  ['overlay root class', "root.className = 'loading-overlay'"],
  ['overlay card is a polite status region', "card.setAttribute('role', 'status')"],
  ['overlay card live region is polite', "card.setAttribute('aria-live', 'polite')"],
  ['progress exposes progressbar role', "progress.setAttribute('role', 'progressbar')"],
  ['progress range starts at 0', "progress.setAttribute('aria-valuemin', '0')"],
  ['progress range ends at 100', "progress.setAttribute('aria-valuemax', '100')"],
  ['overlay dismiss layer is identity-scoped', "id: 'loading-overlay'"],
  ['loading card never dismisses by outside click', 'dismissOnOutside: false'],
  ['loading controller exposes showLoading', 'export function showLoading'],
  ['loading controller exposes installNavigationLoading', 'export function installNavigationLoading'],
]);
includes('UI-07', 'web/src/ui/loading-scenes.ts', [
  ['scene list declares extract first', '  extract: `'],
  ['scene list declares format second', '  format: `'],
  ['scene list declares preview third', '  preview: `'],
  ['scene list declares export fourth', '  export: `'],
  ['scene list declares generic fallback last', '  generic: `'],
  ['scene type is exported', 'export const LOADING_SCENES: readonly LoadingScene[]'],
  ['error scene icon is exported', 'LOADING_ERROR_ICON'],
  ['error scene icon uses the error glyph', 'data-icon="error"'],
  ['loadingSceneSvg is exported', 'export function loadingSceneSvg'],
  ['isLoadingScene is exported', 'export function isLoadingScene'],
  ['scene SVGs share the 48x48 viewBox', 'viewBox="0 0 48 48"'],
]);
excludes('UI-07', 'web/src/ui/loading-scenes.ts', [
  ['removed search scene definition is absent', '  search: `'],
  ['removed search scene token is absent', "'search'"],
  ['scene SVGs stay static inline SVG without scripts', '<script'],
  ['scene SVGs do not reference external resources', 'https://'],
]);
includes('UI-07', 'web/src/islands/dirzip.ts', [
  ['folder zip timeout is 120000ms', 'const ZIP_TIMEOUT = 120000;'],
  ['folder zip cancel label', "cancelLabel: '取消'"],
  ['folder zip in-progress copy', '正在压缩文件夹…'],
  ['folder zip failure copy', '压缩失败，请稍后重试'],
  ['folder zip timeout copy', '压缩超时，请重试'],
]);
cssChecks('UI-07', 'web/src/styles/loading.css', [
  ['overlay is a fixed full-screen layer above chrome', '.loading-overlay { position: fixed; inset: 0; z-index: 210;'],
  ['overlay fade-in animation', 'animation: loading-overlay-in 160ms ease-out;'],
  ['card fade-in animation', 'animation: loading-card-in 180ms cubic-bezier'],
  ['error tone message color hook', '.loading-overlay[data-tone="error"] .loading-message'],
  ['bottom dock card layout hook', '.loading-overlay[data-dock="bottom"]'],
  ['overlay keyframes', '@keyframes loading-overlay-in'],
  ['card keyframes', '@keyframes loading-card-in'],
]);
cssBlockChecks('UI-07', 'web/src/styles/loading.css', '@media (prefers-reduced-motion: reduce)', [
  [
    'reduced motion freezes the overlay and its children',
    '.loading-overlay, .loading-overlay * { animation: none !important; transition: none !important; }',
  ],
]);
cssBlockChecks('UI-07', 'web/src/styles/loading.css', '@media print', [
  ['print hides the loading overlay', '.loading-overlay { display: none !important; }'],
]);

// ---------------------------------------------------------------------------
// SRC-02：content-visibility 的 @supports 回退、软换行布局与真实阈值/超时常量。
// 分块/Worker 成功、超时、错误、软换行 span 与行定位由集成覆盖。
// ---------------------------------------------------------------------------

group('SRC-02 — chunk proximity, worker timeout, content-visibility fallback and soft wrap');
includes('SRC-02', 'web/src/islands/source.ts', [
  ['lazy highlight chunk margin is 1500px', 'const CHUNK_MARGIN = 1500;'],
  ['worker highlight threshold is 256 * 1024 chars', 'const MAX_HIGHLIGHT_CHARS = 256 * 1024;'],
]);
includes('SRC-02', 'web/src/worker-highlight.ts', [
  ['worker highlight timeout is 3000ms', 'const WORKER_TIMEOUT = 3000;'],
]);
cssBlockChecks(
  'SRC-02',
  'web/src/styles/base.css',
  '@supports (contain-intrinsic-width: none) and (contain-intrinsic-height: 1px)',
  [
    ['content-visibility stays inside the @supports gate', '.source-chunk { content-visibility: auto;'],
    ['intrinsic width is paired with the gate', 'contain-intrinsic-width: none;'],
    ['intrinsic height is sized from row count', 'contain-intrinsic-height: calc(var(--rows) * 21px + 28px);'],
  ],
);
cssBlockChecks('SRC-02', 'web/src/styles/shell.css', '@media print', [
  ['print restores normal chunk layout', '.source-chunk { content-visibility: visible; }'],
]);
cssChecks('SRC-02', 'web/src/styles/base.css', [
  [
    'soft wrap turns highlighted code back to normal wrapping',
    '.source-wrap[data-soft-wrap="1"] .source .code code, .source-wrap[data-soft-wrap="1"] .source-chunk .code code { white-space: normal; }',
  ],
  [
    'soft wrap renders each wrapped line as a block row',
    '.source-wrap[data-soft-wrap="1"] .source-text-line { display: block; min-height: 21px; white-space: pre-wrap; overflow-wrap: anywhere; }',
  ],
]);

// ---------------------------------------------------------------------------
// SRC-04：查找上限/防抖、复制反馈与 minimap 的真实常量，以及 minimap 布局 CSS；
// 私有方法签名、内部变量与交互实现由集成覆盖。
// ---------------------------------------------------------------------------

group('SRC-04 — find cap/debounce, copy feedback duration and minimap geometry');
includes('SRC-04', 'web/src/islands/filetools.ts', [
  ['find mark cap is 2000', 'const limit = 2000;'],
  ['find input debounce is 120ms', 'timer = window.setTimeout(run, 120);'],
]);
includes('SRC-04', 'web/src/copy-feedback.ts', [
  ['copy feedback resets after 3000ms', 'export const COPY_FEEDBACK_MS = 3000;'],
]);
includes('SRC-04', 'web/src/utils.ts', [
  ['toast default duration is 2400ms', 'export function showToast(message: string, duration = 2400): void {'],
]);
includes('SRC-04', 'web/src/islands/minimap.ts', [
  ['minimap default width is 120px', 'const DEFAULT_WIDTH = 120;'],
  ['minimap tile height is 1024 lines', 'const TILE_LINES = 1024;'],
  ['minimap keeps at most 8 tile canvases', 'const MAX_TILES = 8;'],
  ['minimap slider minimum is 24px', 'const MIN_SLIDER = 24;'],
  ['minimap scroll fade is 900ms', 'const SCROLL_FADE_MS = 900;'],
  ['minimap color refresh is 80ms', 'const COLOR_REFRESH_MS = 80;'],
]);
cssChecks('SRC-04', 'web/src/styles/base.css', [
  [
    'minimap docks inside the main island with a reserved column',
    '.minimap { position: absolute; top: 0; z-index: 3; width: var(--minimap-width);',
  ],
  ['narrow viewports hide the minimap', '@media (max-width: 900px) { .minimap { display: none; } }'],
  ['minimap view brightens while scrolling', '.minimap.is-scrolling .minimap-view { opacity: 1; }'],
  [
    'lightweight source reserves no minimap column',
    'body[data-page="source"][data-source-lite="1"] { --minimap-reserve: 0px; }',
  ],
]);

// ---------------------------------------------------------------------------
// SRC-01：统一文件类型登记表是标签/高亮/图标/文本判定的唯一来源；消费者只
// 委托，具体映射由单元/集成行为覆盖。
// ---------------------------------------------------------------------------

group('SRC-01 — unified file-type registry');
includes('SRC-01', 'src/lib.rs', [
  ['file types module is public', 'pub mod file_types;'],
]);
includes('SRC-01', 'src/file_types.rs', [
  ['registry exposes entries', 'pub fn entries()'],
  ['registry exposes lookup', 'pub fn lookup(file_name: &str)'],
  ['registry resolves labels by path', 'pub fn label_for_path(path: &Path)'],
  ['registry resolves highlights by path', 'pub fn highlight_for_path(path: &Path)'],
  ['registry resolves icon names', 'pub fn icon_name(file_name: &str)'],
  ['registry resolves text extensions', 'pub fn is_text_ext(ext: &str)'],
  ['registry resolves text names', 'pub fn is_text_name(name: &str)'],
]);
includes('SRC-01', 'src/server/source.rs', [
  ['source labels delegate to the registry', 'file_types::label_for_path'],
  ['source highlight delegates to the registry', 'file_types::highlight_for_path'],
]);
excludes('SRC-01', 'src/server/source.rs', [
  ['source label map is no longer duplicated', '"md" | "markdown" => "Markdown"'],
  ['source highlight map is no longer duplicated', '"md" | "markdown" | "mdx" => "markdown"'],
]);
includes('SRC-01', 'src/file_icons.rs', [
  ['file icons delegate to the registry', 'crate::file_types::icon_name(file_name)'],
]);
excludes('SRC-01', 'src/file_icons.rs', [
  ['icon extension table is no longer duplicated', '"jsonc" | "json5" | "jsonl"'],
]);
includes('SRC-01', 'src/server/mime.rs', [
  ['text extension predicate delegates to the registry', 'crate::file_types::is_text_ext(ext)'],
  ['text name predicate delegates to the registry', 'crate::file_types::is_text_name(name)'],
]);
excludes('SRC-01', 'src/server.rs', [
  ['inline text extension list is removed', 'const TEXT_EXT:'],
  ['inline text name list is removed', 'const TEXT_NAMES:'],
]);

// ---------------------------------------------------------------------------
// BRW-01：默认不做隐藏/跳过过滤；目录列表与导航树一致显示全部条目（隐藏项、
// .DS_Store、链接与特殊文件）；当前不提供默认忽略或可配置过滤。
// ---------------------------------------------------------------------------

group('BRW-01 — default-all directory listing and navigation');
excludes('BRW-01', 'src/server.rs', [
  ['default skip-dir list is removed', 'SKIP_DIRS'],
]);
excludes('BRW-01', 'src/server/browse.rs', [
  ['directory listing does not special-case .DS_Store', '".DS_Store"'],
  ['directory listing does not filter hidden directories', "starts_with('.')"],
]);
excludes('BRW-01', 'src/server/nav.rs', [
  ['navigation does not special-case .DS_Store', '".DS_Store"'],
  ['navigation does not filter hidden directories', "starts_with('.')"],
  ['navigation no longer restricts lazy dirs to visible names', 'allow_hidden'],
]);
includes('BRW-01', 'src/server/nav.rs', [
  ['navigation keeps non-following regular-file classification', 'let is_regular = file_type.is_file();'],
  ['lazy nav directories still reject symlink segments', 'metadata.file_type().is_symlink() || !metadata.is_dir()'],
]);

// ---------------------------------------------------------------------------
// EXP-01：「导出始终跟随 root 内链接、无 trust/safe 分支」的跨层不变量；
// 菜单/焦点/键盘行为由浏览器集成覆盖。无 JS 降级已移除。
// ---------------------------------------------------------------------------

group('EXP-01 — export follow-link and trust-era branch removal');
excludes('EXP-01', 'web/src/islands/export/menu.ts', [
  ['no trust-era offline disabled branch', 'exportOfflineDisabled'],
  ['no current-mode unavailable copy', '当前模式下不可用'],
]);
excludes('EXP-01', 'web/src/islands/export/run.ts', [
  ['no trust-era offline open flag', 'exportOfflineOpen'],
  ['no follow-links flag', 'followLinks'],
  ['no followExportLinks flag', 'followExportLinks'],
]);

// ---------------------------------------------------------------------------
// EXP-02：PNG 缩放上限/公式、等待/完成时长、文件名净化与打印回退 CSS。
// 像素、下载、降级/失败、打印计算样式由浏览器集成覆盖。
// ---------------------------------------------------------------------------

group('EXP-02 — PNG limits/scaling, done lock, filename safety and print CSS');
includes('EXP-02', 'web/src/islands/export/embed.ts', [
  ['MAX_SIDE is 16000px', 'export const MAX_SIDE = 16000;'],
  ['MAX_AREA is 120000000 px²', 'export const MAX_AREA = 120_000_000;'],
  ['MAX_SCALE is 2x', 'export const MAX_SCALE = 2;'],
  ['IMAGE_WAIT_MS is 3000ms', 'export const IMAGE_WAIT_MS = 3000;'],
  ['EXPORT_FETCH_TIMEOUT_MS is 3000ms', 'export const EXPORT_FETCH_TIMEOUT_MS = 3000;'],
]);
includes('EXP-02', 'web/src/islands/export/render.ts', [
  ['DONE_MS done lock is 500ms', 'const DONE_MS = 500;'],
  ['scale is limited by MAX_SIDE on width', 'MAX_SIDE / width'],
  ['scale is limited by MAX_SIDE on height', 'MAX_SIDE / height'],
  ['scale is limited by sqrt(MAX_AREA / area)', 'Math.sqrt(MAX_AREA / (width * height))'],
  ['scale quantizes down to half steps', 'const scale = Math.floor(limit * 2) / 2;'],
  ['over-long documents fail below 1x', 'if (!Number.isFinite(scale) || scale < 1)'],
  ['over-long failure sentinel', "throw new Error('文档过长')"],
  [
    'download filename strips path/control characters',
    "const cleaned = name.replace(/[\\\\/:*?\"<>|\\u0000-\\u001f]/g, '_').trim();",
  ],
  ['empty filename falls back to document', "return cleaned || 'document';"],
]);
includes('EXP-02', 'web/src/islands/export/run.ts', [
  ['over-long failure is mapped to product copy', "error.message === '文档过长'"],
  ['over-long document copy points to PDF', "'文档太长，请改用导出 PDF'"],
]);
cssBlockChecks('EXP-02', 'web/src/styles/shell.css', '@media print', [
  ['print forces the light color scheme', 'html { color-scheme: light; }'],
  ['print forces white page and light text', 'html, body { background: #ffffff !important; color: var(--fg) !important; }'],
  [
    'print hides shell chrome, nav, TOC, media, code bars and find',
    '.topbar, .nav-panel, .nav-scrim, .page-head, .doc-head, .island-head, .gap-crumb, .find-panel, .toc-rail, .toc-inline, .media-viewer, .totop, .code-bar, .card-scrollbar { display: none !important; }',
  ],
  ['print keeps code/quote/table/image unsplit', 'pre, blockquote, table, img { break-inside: avoid; }'],
  ['print keeps rows and list items unsplit', 'tr, li { break-inside: avoid; }'],
  ['print keeps headings with following content', 'h1, h2, h3, h4, h5, h6 { break-after: avoid; }'],
  ['print page margin is 16mm 14mm', '@page { margin: 16mm 14mm; }'],
]);
cssBlockChecks('EXP-02', 'web/src/styles/tables.css', '@media print', [
  ['print makes table scroll wrappers overflow visibly', '.markdown-body .table-scroll { overflow: visible !important; background: transparent !important; }'],
  ['print forces tables to page width with fixed layout', '.markdown-body table, .markdown-body .table-scroll > table { display: table !important; width: 100% !important; min-width: 0 !important; max-width: 100% !important; table-layout: fixed !important; overflow: visible !important; break-inside: auto; }'],
  ['print resets runtime col widths', '.markdown-body col { width: auto !important; }'],
  ['print cells reset width and wrap long URLs', '.markdown-body th, .markdown-body td { width: auto !important; min-width: 0 !important;'],
  ['print cells wrap anywhere', 'overflow-wrap: anywhere !important;'],
  ['print cells break words', 'word-break: break-word !important;'],
]);
cssBlockChecks('EXP-02', 'web/src/styles/loading.css', '@media print', [
  ['print hides the loading overlay', '.loading-overlay { display: none !important; }'],
]);

// ---------------------------------------------------------------------------
// EXP-03：单文件 HTML 的导出壳、脚本转义安全、资源嵌入 MIME/字体/大小上限、
// 高亮跳过阈值与共享打印/表格运行时；内嵌字节、离线零请求与页面切换由集成覆盖。
// ---------------------------------------------------------------------------

group('EXP-03 — standalone shell, runtime escaping and embedding invariants');
includes('EXP-03', 'web/src/islands/export/standalone.ts', [
  [
    'export shell is zh-CN, no-export-js and theme/palette parameterized',
    '`<!doctype html><html lang="zh-CN" class="no-export-js" data-theme="${theme}" data-palette="${palette}">`',
  ],
  ['body scope is .doc-prose', "scope.className = 'doc-prose'"],
  ['body scope marks markdown provenance', "scope.setAttribute('data-mirador-markdown', '1')"],
  ['no-JS stylesheet hides copy buttons', 'html.no-export-js .copy-btn { display: none; }'],
  ['runtime script is embedded after the body', 'exportRuntimeScript(runtimePages)'],
  ['export reuses shared print rules', '@media print {'],
  ['export print page margin', '@page { margin: 16mm 14mm; }'],
  ['table layout runtime loader', 'function loadTableLayoutRuntime(): Promise<string>'],
  ['table layout runtime asset route', '/_assets/tablelayout.js?__mirador=asset'],
  ['table layout runtime is awaited', 'const tableRuntime = await loadTableLayoutRuntime();'],
  ['table layout runtime is inlined as a script', 'inlineScript(tableRuntime)'],
]);
includes('EXP-03', 'web/src/islands/export/embed.ts', [
  ['pages list marker is exposed to the offline runtime', 'var __MIRADOR_PAGES_LIST'],
  ['exportRuntimeScript builds the boot script', 'export function exportRuntimeScript(pages: unknown[]): string'],
  ['script JSON escapes < to prevent closing the script tag', ".replace(/</g, '\\\\u003c')"],
  ['script JSON escapes U+2028', ".replace(/\\u2028/g, '\\\\u2028')"],
  ['script JSON escapes U+2029', ".replace(/\\u2029/g, '\\\\u2029')"],
  ['copy runtime script is exported', 'export const EXPORT_COPY_SCRIPT'],
  ['navigation runtime script is exported', 'export const EXPORT_NAVIGATION_SCRIPT'],
  ['roboto regular is embedded for the body', "loadExportFontData('roboto-latin-wght-normal.woff2')"],
  ['roboto italic is embedded on demand', "loadExportFontData('roboto-latin-wght-italic.woff2')"],
  ['roboto mono is embedded on demand', "loadExportFontData('roboto-mono-latin-wght-normal.woff2')"],
  ['default export max bytes is 50 MiB', 'export const DEFAULT_EXPORT_MAX_BYTES = 50 * 1024 * 1024;'],
  ['data URIs and fragments are kept as-is', "if (!trimmed || trimmed.startsWith('#') || /^data:/i.test(trimmed)) return value;"],
  ['failed image embeds keep the resolved absolute URL', 'return embedded ?? resolved;'],
  [
    'image embedding fetches CORS-enabled URLs with same-origin credentials',
    "const response = await fetch(url, { credentials: 'same-origin', signal: timeout.signal });",
  ],
  ['successful image bytes are returned as a data URI', 'const dataUrl = await blobToDataUrl(typed);'],
  [
    'image rewriting attempts embedding for every resolved http(s) URL',
    'const embedded = await fetchImageAsDataUri(resolved, budget);',
  ],
  ['sniffed MIME covers webp', "'image/webp'"],
  ['sniffed MIME covers svg', "'image/svg+xml'"],
  ['sniffed MIME covers gif', "'image/gif'"],
  ['code blocks above 256K chars skip highlighting', 'code.textContent.length > 256 * 1024'],
  ['skipped code blocks are labelled', '高亮已关闭'],
]);
excludes('EXP-03', 'web/src/islands/export/embed.ts', [
  ['no Material Symbols font in export fonts', 'material-symbols'],
]);
excludes('EXP-03', 'web/src/islands/export/standalone.ts', [
  ['no Material Symbols font request in export', 'material-symbols-rounded.woff2'],
]);
includes('EXP-03', 'web/src/islands/export/assets.ts', [
  ['highlight skip threshold is 256K chars', 'if (text.length > 256 * 1024)'],
  ['skipped code blocks are marked', "code.dataset.highlightSkipped = '1';"],
  [
    'module and non-JS scripts keep external src',
    "if (type === 'module' || (type && !/^(?:text|application)\\/(?:javascript|ecmascript|x-javascript)$/.test(type)))",
  ],
]);
includes('EXP-03', 'web/src/islands/export/standalone.ts', [
  ['css embedded media is kept inline', "'audio[src]'"],
  ['video source is absolutised', "'video[src]'"],
  ['track source is absolutised', "'track[src]'"],
  ['iframe source is absolutised', "'iframe[src]'"],
  ['frame source is absolutised', "'frame[src]'"],
  ['embed source is absolutised', "'embed[src]'"],
  ['object data is absolutised', "'object[data]'"],
  ['video poster is absolutised', "'video[poster]'"],
  ['link href is absolutised', "'link[href]'"],
  ['area href is absolutised', "'area[href]'"],
]);

// ---------------------------------------------------------------------------
// EXP-04：链接递归的跨层路由/标记/限制契约与确认弹窗固定文案；BFS、去重、
// 分组、焦点、复制反馈与页面切换由浏览器集成覆盖。
// ---------------------------------------------------------------------------

group('EXP-04 — recursive export trust removal, route keys and confirmation copy');
excludes('EXP-04', 'web/src/islands/export/standalone.ts', [
  ['single-file HTML no longer has a followLinks mode', 'followLinks'],
  ['no follow-links skip branch', 'if (!followLinks) continue;'],
]);
excludes('EXP-04', 'web/src/islands/export/run.ts', [
  ['island no longer reads follow-links flags', 'followLinks'],
  ['island no longer reads exportFollowLinks', 'exportFollowLinks'],
]);
includes('EXP-04', 'web/src/islands/export/assets.ts', [
  [
    'internal query markers are raw/download/view/__mirador',
    "return ['raw', 'download', 'view', '__mirador'].some((key) => url.searchParams.has(key));",
  ],
  ['markdown docs are classified by extension', "if (ext === 'md' || ext === 'markdown') return 'markdown';"],
  ['html docs are classified by extension', "if (ext === 'html' || ext === 'htm') return 'html';"],
  [
    'same-origin directories without extension are fetchable',
    "if (url.pathname !== '/' && (url.pathname.endsWith('/') || !last.includes('.')))",
  ],
  ['fragment-only links stay anchors', "if (trimmed.startsWith('#')) return { kind: 'anchor', fragment: trimmed.slice(1) };"],
  ['cross-origin links stay absolute URLs', "if (url.origin !== window.location.origin) return { kind: 'url', url: url.href };"],
  ['internal query markers stay absolute URLs', "if (isInternalDocQuery(url)) return { kind: 'url', url: url.href };"],
  ['page hash encodes the fragment', 'return `#p${pageId}-${encodeURIComponent(anchor)}`;'],
  [
    'linked markdown is fetched with the export marker',
    "if (link.kind === 'markdown' && !requestUrl.searchParams.has('__mirador'))",
  ],
  ['linked markdown request sets __mirador=export', "requestUrl.searchParams.set('__mirador', 'export');"],
  ['missing markdown content maps to a diagnostic reason', "if (!article) return { ok: false, reason: 'missing-content' };"],
  ['non-directory link target maps to a diagnostic reason', "if (parsed.body?.dataset.page !== 'dir') return { ok: false, reason: 'not-directory' };"],
  ['timeouts and network failures map to diagnostics', "reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network',"],
  ['budget exhaustion maps to a diagnostic reason', "return { ok: false, reason: 'budget' };"],
]);
includes('EXP-04', 'web/src/islands/export/standalone.ts', [
  ['depth limit records a link issue', "issues.linkIssues.push({ path: link.key, reason: 'depth-limit' });"],
  ['page limit records a link issue', "issues.linkIssues.push({ path: link.key, reason: 'page-limit' });"],
]);
includes('EXP-04', 'web/src/islands/export/confirm.ts', [
  ['budget reason copy', "if (issues.budgetExceeded) reasons.push('超出导出大小上限');"],
  ['limit reason copy', "if (issues.limitReached) reasons.push('超过链接文档页数或深度限制');"],
  ['subtitle renders counts and reason', 'subtitle: `有 ${parts.join(\'、\')}未内嵌${reason}。`,'],
  [
    'confirmation body explains offline loss and offers the offline package',
    "message: '继续导出会保留原地址，离线打开会缺失；也可改用导出离线包。仍要继续吗？',",
  ],
  ['confirmation title', "title.textContent = '部分内容未内嵌';"],
  ['confirmation cancel label', "cancel.textContent = '取消';"],
  ['confirmation continue label', "confirm.textContent = '继续导出';"],
  ['confirmation feedback copy button is labelled', "copy.setAttribute('aria-label', '复制反馈信息');"],
  ['confirmation feedback failure toast', "onError: () => showToast('复制失败，请重试'),"],
  ['issue group label for HTTP 404', "label = '文档不存在或已移动';"],
  ['issue group label for HTTP 403', "label = '没有访问权限';"],
  ['issue group label for HTTP 5xx', "label = '服务器暂时无法响应';"],
  ['issue group label for other HTTP status', "label = '链接暂时无法访问';"],
  ['issue group label for timeout', "label = '读取超时';"],
  ['issue group label for network', "label = '网络连接失败';"],
  ['issue group label for missing content', "label = '页面中没有可导出的正文';"],
  ['issue group label for not-directory', "label = '链接目标不是文档或目录';"],
  ['issue group label for page limit', "label = '超过单文件页数上限';"],
  ['issue group label for depth limit', "label = '超过导出深度上限';"],
  ['issue group label for budget', "label = '超出导出资源上限';"],
]);

// ---------------------------------------------------------------------------
// MD-05：表格样式与共享列宽运行时的跨文件契约（服务端渲染的页面行为仍由单元
// 与浏览器集成覆盖）。
// ---------------------------------------------------------------------------

group('MD-05 — shared table CSS, column runtime constants and build entry');
cssChecks('MD-05', 'web/src/styles/tables.css', [
  [
    'table scroll wrapper scrolls horizontally on screen',
    '.markdown-body .table-scroll { display: block; width: 100%; max-width: 100%; margin: 12px 0 18px; overflow-x: auto;',
  ],
  [
    'runtime-sized tables use fixed layout and visible overflow',
    '.markdown-body table[data-table-layout] { table-layout: fixed !important; min-width: 0 !important; max-width: none !important; overflow: visible !important; }',
  ],
  [
    'runtime-sized nowrap columns keep single lines',
    '.markdown-body table[data-table-layout] th[data-table-nowrap], .markdown-body table[data-table-layout] td[data-table-nowrap] { white-space: nowrap; overflow-wrap: normal; word-break: normal; }',
  ],
]);
includes('MD-05', 'web/src/table-layout.ts', [
  ['table min column width is 96px', 'export const TABLE_MIN_COL_PX = 96;'],
  ['table wrap threshold is 320px', 'export const TABLE_WRAP_LIMIT_PX = 320;'],
  ['table layout installer is exported', 'export function installTableLayout(): void'],
  ['markdown table layout is exported', 'export function layoutMarkdownTables(root: ParentNode = document): void'],
  ['image table expansion is exported', 'export function expandTablesForImage(root: HTMLElement, baseWidth: number): number'],
]);
includes('MD-05', 'web/build.mjs', [
  ['table layout build entry is wired', "entryPoints: ['src/table-layout-entry.ts']"],
  ['table layout build entry name is tablelayout', "entryNames: 'tablelayout'"],
]);

// ---------------------------------------------------------------------------
// EXP-05：单次/总量 token 池的真实常量与 TTL 只能静态固定；池行为由单元覆盖。
// ---------------------------------------------------------------------------

group('EXP-05 — offline/zip token pool constants');
includes('EXP-05', 'src/server.rs', [
  ['zip token TTL is 600s', 'const ZIP_TOKEN_TTL: Duration = Duration::from_secs(600);'],
  ['zip token pool holds at most 8 entries', 'const MAX_ZIP_TOKENS: usize = 8;'],
  ['pool evicts oldest entries before minting', 'while tokens.len() >= MAX_ZIP_TOKENS'],
  [
    'pool enforces the total size cap',
    'tokens.values().map(|entry| entry.size).sum::<u64>() + size > max_bytes',
  ],
]);

// ---------------------------------------------------------------------------
// MED-02：媒体查看器是主站文档级全局服务，不是页面岛；页面清单永不包含
// media，源码轻量模式不挂 source/minimap，设置页独立外壳不初始化查看器。
// 播放列表/焦点/全屏等行为由集成覆盖。
// ---------------------------------------------------------------------------

group('MED-02 — global media viewer service and page island manifest');
check('MED-02', 'settings page returns before the global media viewer mounts', () => {
  const app = read('web/src/app.ts');
  const settings = app.indexOf("if (document.body.dataset.page === 'settings') {");
  const viewer = app.indexOf('mountMediaViewer();');
  expect(settings !== -1 && viewer !== -1, 'app.ts 缺少设置页分流或全局查看器挂载');
  expect(settings < viewer, '设置页必须在挂载全局媒体查看器之前返回');
});
includes('MED-02', 'web/src/app.ts', [
  ['main pages mount the global media viewer before booting', 'mountMediaViewer();'],
  ['app shell boot runs after the viewer service exists', 'if (document.body.dataset.appShell === \'1\') {'],
]);
includes('MED-02', 'web/src/islands/media.tsx', [
  ['one media viewer host per document', 'if (document.querySelector(".media-viewer-host")) return;'],
  ['media viewer host class is stable', 'host.className = "media-viewer-host";'],
]);
includes('MED-02', 'src/server/page.rs', [
  ['page islands are manifest-driven', 'fn page_islands(page: &Page, is_doc: bool, source_lite: bool, show_nav: bool) -> String {'],
  ['source lite pages omit source and minimap islands', 'if page.kind == PageKind::Source && !source_lite {\n        islands.extend(["source", "minimap"]);'],
]);
excludes('MED-02', 'src/server/page.rs', [
  ['media is never pushed into a page island manifest', 'islands.push("media")'],
]);
includes('MED-02', 'web/src/shell/app-shell.ts', [
  ['error page fallback manifest keeps appearance/nav and no media', "const ERROR_PAGE_ISLANDS = ['appearance', 'nav', 'totop', 'scrollbar'];"],
]);

// ---------------------------------------------------------------------------
// UI-10：两种启动路径共用同一个岛运行时；未知岛名必须报诊断而不是静默跳过；
// 单例只由注册表声明，idle/visible 调度与清理只在运行时实现一份。
// 具体挂载结果、懒调度、取消与注册表完整性由集成/浏览器覆盖。
// ---------------------------------------------------------------------------

group('UI-10 — shared island runtime and manifest validation');
includes('UI-10', 'web/src/app.ts', [
  ['app boot creates one shared island runtime', "const runtime = createIslandRuntime({ registry: islands, diagnostics });"],
  ['legacy/settings pages mount through the shared runtime', 'bootLegacy(runtime);'],
  ['app shell receives the same runtime', 'bootShell(runtime);'],
]);
includes('UI-10', 'web/src/shell/app-shell.ts', [
  ['app shell mounts page islands through the shared runtime', 'await runtime.mountManifest(payload.islands, { isCurrent: () => navId === currentNav });'],
  ['route changes delegate pending-work cancellation to the runtime', 'islandRuntime?.beginNavigation();'],
  ['route changes delegate island cleanup to the runtime', 'runtime.cleanupPage();'],
  ['error page fallback manifest is a named constant', "const ERROR_PAGE_ISLANDS = ['appearance', 'nav', 'totop', 'scrollbar'];"],
]);
excludes('UI-10', 'web/src/shell/app-shell.ts', [
  ['app shell no longer keeps a duplicate singleton list', 'SINGLETON_ISLANDS'],
  ['app shell no longer owns a private island mount loop', 'function setupPageIslands'],
]);
includes('UI-10', 'web/src/shell/island-runtime.ts', [
  ['runtime publishes the client registry for diagnostics', 'this.diagnostics.registry = Object.keys(options.registry);'],
  ['unknown island names report a diagnostic', 'island is not registered'],
  ['idle islands use the shared idle scheduler', "island.when === 'idle'"],
  ['visible islands use the shared intersection scheduler', "island.when === 'visible'"],
  ['singletons come from the registry entry', 'const singleton = Boolean(island.singleton);'],
]);
excludes('UI-10', 'web/src/shell/island-runtime.ts', [
  ['unknown island names are not silently skipped', 'if (!island) continue;'],
]);
includes('UI-10', 'src/server/page.rs', [
  ['archive island selection uses the explicit page flag', 'if page.archive_unlock {'],
]);
excludes('UI-10', 'src/server/page.rs', [
  ['archive island no longer scans rendered body markup', 'page.body.contains("data-archive-unlock=\\"1\\"")'],
]);

// ---------------------------------------------------------------------------
// PLG-04：核心能力与格式化器卡片/开关/依赖/诊断的浏览器依赖 hook、配置键与
// 固定文案。内置内容/界面功能不再以插件卡片出现。
// 通用帮助结构（SET-09）、设置页字段与保存（SET-05/06）、共享配置读写
// （SET-02/03）由行为与集成覆盖，不在这里重复。
// ---------------------------------------------------------------------------

group('PLG-04 — plugin cards, switches, dependency chips and help copy');
includes('PLG-04', 'src/server/settings_ui/plugins.rs', [
  ['plugin card root exposes the data-plugin-id hook', 'data-plugin-id'],
  ['plugin cards use the plugin-card class', 'plugin-card'],
  ['core plugin cards mark the is-core state', 'is-core'],
  ['non-core plugin switch markup hook', 'plugin-switch'],
  ['plugin switch accessible label names the enable action', '启用插件'],
  ['core plugin lock copy', '始终启用'],
  ['core plugin lock hook', 'plugin-locked'],
  ['plugin name hook', 'plugin-name'],
  ['plugin id code hook', 'plugin-id'],
  ['plugin status chip hook', 'plugin-status'],
  ['plugin kind chip hook', 'plugin-kind'],
  ['plugin dependency container hook', 'plugin-deps'],
  ['dependency chip toggles the is-off state', 'plugin-dep{off}'],
  ['disabled dependency state class', 'is-off'],
  ['dependency help tooltip hook', 'data-tip='],
  ['undeclared capability dependency copy', '未声明的能力'],
  ['blocked dependency copy', '缺少依赖'],
  ['formatter card alert hook', 'fmt-card-alert'],
  ['plugin reason hook', 'plugin-reason'],
  ['plugin diagnostics list hook', 'plugin-diagnostics'],
  ['plugin directory label', '插件目录'],
  ['plugin group title hook', 'plugin-group-title'],
  ['core plugin group title', '核心能力'],
  ['formatter plugin group title', '格式化器'],
  ['plugins summary subtitle names core capabilities and optional formatters', '核心能力与可选格式化器'],
  ['system formatter plugin ids use the format-system- prefix', 'format-system-'],
  ['built-in formatter plugin ids use the format- prefix', 'starts_with("format-")'],
  ['manifest formatter plugin ids use the plugin. prefix', 'starts_with("plugin.")'],
]);
excludes('PLG-04', 'src/server/settings_ui/plugins.rs', [
  ['removed content plugin group is absent', '内容与预览'],
  ['removed ui plugin group is absent', '界面与工具'],
  ['removed ext feature plugin cards are absent', 'ext-'],
]);
includes('PLG-04', 'src/plugin.rs', [
  ['disabled plugin reason copy', '插件配置中已关闭'],
  ['core plugin override diagnostic copy', '核心插件 {} 不可关闭，已忽略配置'],
  ['failed plugin status copy', '初始化失败'],
]);
includes('PLG-04', 'src/server/settings_help.rs', [
  ['built-in plugin help table exists', 'PLUGIN_HELP'],
  ['plugin card help builder hook', 'pub(super) fn plugin_help'],
  ['plugin help keys are namespaced under plugin-', 'format!("plugin-{}", record.descriptor.id)'],
  ['core runtime has a help entry', 'id: "core-runtime"'],
  ['core shell has a help entry', 'id: "core-shell"'],
  ['prettier plugin has a help entry', 'id: "format-prettier"'],
  ['java prettier plugin has a help entry', 'id: "format-prettier-java"'],
  ['system formatter help explains missing executable', '找不到可执行文件时不生效'],
]);
excludes('PLG-04', 'src/server/settings_help.rs', [
  ['removed ext feature plugin help entries are absent', 'id: "ext-'],
]);
includes('PLG-04', 'src/plugins/format/mod.rs', [
  ['core prettier plugin id is a stable switch key', 'id: "format-prettier"'],
  ['java prettier plugin id is a stable switch key', 'id: "format-prettier-java"'],
]);

// ---------------------------------------------------------------------------
// PLG-06：源码页 data-format-* 属性/候选字段、格式化视图 hook、格式化事件与
// 阈值常量。入口/切换/分块/弹窗行为由集成覆盖，失败弹窗 hook 归 PLG-09 组，
// 超时公式归 PLG-08 组；内部类与函数实现不再锁定。
// ---------------------------------------------------------------------------

group('PLG-06 — source format attributes, thresholds, events and dialog hooks');
includes('PLG-06', 'src/server/source.rs', [
  ['server emits data-format-provider', 'data-format-provider='],
  ['server emits data-format-engine', 'data-format-engine='],
  ['server emits data-format-worker', 'data-format-worker='],
  ['server emits data-format-language', 'data-format-language='],
  ['server emits data-format-filename', 'data-format-filename='],
  ['server emits data-format-candidates', 'data-format-candidates='],
  ['candidate payload field provider', '"provider": candidate.id'],
  ['candidate payload field engine', '"engine": engine'],
  ['candidate payload field worker', '"worker": worker'],
  ['candidate payload field language', '"language": language'],
  ['candidate payload field filename', '"filename": file_name'],
  ['format toggle button id', '"format-toggle"'],
  ['lite source marker', 'data-source-lite'],
  ['provider id is escaped into the data attribute', 'escape_html(&provider.id)'],
]);
includes('PLG-06', 'web/src/islands/source.ts', [
  ['client reads provider from dataset.formatProvider', 'source.dataset.formatProvider'],
  ['client reads engine from dataset.formatEngine', 'source.dataset.formatEngine'],
  ['client reads worker from dataset.formatWorker', 'source.dataset.formatWorker'],
  ['client reads language from dataset.formatLanguage', 'source.dataset.formatLanguage'],
  ['client reads filename from dataset.formatFilename', 'source.dataset.formatFilename'],
  ['client reads candidates from dataset.formatCandidates', 'source.dataset.formatCandidates'],
  ['client finds the format toggle button id', 'document.getElementById("format-toggle")'],
  ['format overlay delay is 180ms', 'const FORMAT_OVERLAY_DELAY = 180;'],
  ['large formatted view chunk size is 500 lines', 'const FORMAT_CHUNK_LINES = 500;'],
  ['large formatted view char threshold is 256KiB', 'const FORMAT_LARGE_CHARS = 256 * 1024;'],
  ['large formatted view line threshold is 5000', 'const FORMAT_LARGE_LINES = 5000;'],
  ['format change event is dispatched', 'new CustomEvent("mirador:source-format-change")'],
  ['formatted mode marker on body', 'document.body.dataset.sourceFormatted = "1";'],
  ['formatted view class hook', 'source-wrap source-format-view'],
  ['chunked formatted view class hook', 'source-wrap source-format-view source-chunked'],
]);
includes('PLG-06', 'web/src/islands/minimap.ts', [
  ['minimap listens to the format change event', 'mirador:source-format-change'],
]);
includes('PLG-06', 'web/src/islands/filetools.ts', [
  ['find listens to the format change event', 'mirador:source-format-change'],
]);

// ---------------------------------------------------------------------------
// PLG-07：/_format 路由标记、请求/响应字段与 33 MiB/32 MiB 上限常量。
// 方法/状态码/错误文案与分类行为由 HTTP 集成和 Rust 行为测试覆盖。
// ---------------------------------------------------------------------------

group('PLG-07 — /_format route marker, request/response fields and limits');
includes('PLG-07', 'src/server.rs', [
  ['/_format route is wired to format_source', '.route("/_format", any(format_source))'],
]);
includes('PLG-07', 'src/server/content.rs', [
  ['/_format only handles the format marker', 'internal_marker(&query) != Some("format")'],
  ['/_format only accepts POST', 'if request.method() != Method::POST'],
  ['request body limit is 33 MiB', '33 * 1024 * 1024'],
  ['content hard limit is 32 MiB', 'let hard_limit = 32 * 1024 * 1024u64;'],
  ['failure payload uses the kind field', '"kind": error.kind'],
  ['failure payload uses the message field', '"message": error.message'],
  ['failure payload uses the hint field', '"hint": error.hint'],
]);
includes('PLG-07', 'web/src/format.ts', [
  ['client calls /_format with the format marker', '/_format?__mirador=format'],
  ['client sends POST to /_format', "method: 'POST'"],
  [
    'client request body maps provider/filename/content',
    'JSON.stringify({ provider, filename, content: code })',
  ],
  ['client keeps same-origin credentials', "credentials: 'same-origin'"],
  ['client checks failure kind field', "typeof payload.kind === 'string'"],
  ['client checks failure message field', "typeof payload.message === 'string'"],
  ['client checks failure hint field', "typeof payload.hint === 'string'"],
  ['client aborts a timed-out server format request', 'new AbortController()'],
  ['server format abort is wired to the request signal', 'signal: controller.signal'],
]);

// ---------------------------------------------------------------------------
// PLG-08：Worker 构建入口/WASM 复制、嵌入资产名、主 origin 暴露矩阵、CSP
// marker、Worker URL 推导与超时常量。真实资产/WASM 与路由/浏览器行为由单元
// 真实嵌入检查与集成覆盖。
// ---------------------------------------------------------------------------

group('PLG-08 — worker build entries, embedded assets, exposure, CSP and timeouts');
includes('PLG-08', 'web/build.mjs', [
  ['core worker build entry', "['core', 'src/format/worker-core.ts']"],
  ['java worker build entry', "['java', 'src/format/worker-java.ts']"],
  ['worker bundles are ESM module workers', "format: 'esm'"],
  ['worker entry names use formatworker-<name>', 'entryNames: `formatworker-${name}`'],
  ['prettier node modules resolve to standalone', 'prettier-node-to-standalone'],
  [
    'web-tree-sitter wasm is copied from node_modules',
    "'node_modules/web-tree-sitter/web-tree-sitter.wasm'",
  ],
  [
    'java tree-sitter wasm is copied from node_modules',
    "'node_modules/prettier-plugin-java/dist/tree-sitter-java_orchard.wasm'",
  ],
]);
includes('PLG-08', 'src/assets.rs', [
  ['core worker bytes are embedded', 'pub const FORMATWORKER_CORE_JS: &[u8]'],
  ['java worker bytes are embedded', 'pub const FORMATWORKER_JAVA_JS: &[u8]'],
  ['web-tree-sitter wasm bytes are embedded', 'pub const WEB_TREE_SITTER_WASM: &[u8]'],
  ['java tree-sitter wasm bytes are embedded', 'pub const TREE_SITTER_JAVA_WASM: &[u8]'],
  ['core worker build output name', '/formatworker-core.js'],
  ['java worker build output name', '/formatworker-java.js'],
  ['web-tree-sitter build output name', '/web-tree-sitter.wasm'],
  ['java tree-sitter build output name', '/tree-sitter-java_orchard.wasm'],
]);
for (const name of [
  'formatworker-core.js',
  'formatworker-java.js',
  'web-tree-sitter.wasm',
  'tree-sitter-java_orchard.wasm',
]) {
  check('PLG-08', `${name} is exposed on the main origin only`, () => {
    const source = read('src/server/asset_routes.rs');
    const start = source.indexOf(`"${name}"`);
    expect(start !== -1, `asset_routes.rs 缺少 ${name}`);
    const block = source.slice(start, start + 240);
    expect(block.includes('true,\n        false,'), `${name} 必须仅主 origin 暴露`);
  });
}
includes('PLG-08', 'src/server.rs', [
  ['CSP allows same-origin workers', "worker-src 'self'"],
  ['CSP keeps nonce-only scripts', "script-src 'nonce-{nonce}'"],
  ['CSP keeps connect-src same-origin', "connect-src 'self'"],
]);
excludes('PLG-08', 'src/server.rs', [
  ['CSP does not allow blob workers', "worker-src 'self' blob:"],
  ['CSP does not allow blob-only workers', "worker-src blob:"],
]);
includes('PLG-08', 'web/src/format.ts', [
  ['core worker asset mapping', "core: 'formatworker-core.js'"],
  ['java worker asset mapping', "java: 'formatworker-java.js'"],
  ['worker URL derives from the app.js script tag', 'script[src*="/_assets/app.js"]'],
  [
    'worker URL replaces the app.js asset name',
    "script.src.replace('/_assets/app.js', `/_assets/${file}`)",
  ],
  ['workers are instantiated as module workers', "new Worker(url, { type: 'module' })"],
  ['worker format timeout is 5000ms', 'const FORMAT_TIMEOUT = 5000;'],
  ['server format timeout is 8000ms', 'const SERVER_FORMAT_TIMEOUT = 8000;'],
  ['unavailable worker copy is product language', '浏览器内的格式化器无法加载。'],
  ['unavailable worker hint asks for a refresh', '请刷新页面后重试。'],
]);
includes('PLG-08', 'web/src/islands/source.ts', [
  ['server format timeout base is 8000ms', 'const base = server ? 8000 : 5000;'],
  ['format timeout caps at 30000ms', 'Math.min(30000, base + extra)'],
  ['system candidate uses the server timeout formula', 'formattingTimeout(text.length, true)'],
  ['prettier candidate uses the worker timeout formula', 'formattingTimeout(text.length, false)'],
]);
includes('PLG-08', 'src/server/source.rs', [
  ['source labels delegate to the unified registry', 'file_types::label_for_path'],
  ['source highlights delegate to the unified registry', 'file_types::highlight_for_path'],
]);
includes('PLG-08', 'src/file_types.rs', [
  ['MDX source label is MDX', 'label: Some("MDX")'],
  ['XSD source label is XSD', 'label: Some("XSD")'],
  ['DTD source label is DTD', 'label: Some("DTD")'],
  ['BAT/CMD source label is BAT', 'label: Some("BAT")'],
]);

// ---------------------------------------------------------------------------
// PLG-09：内容门、保守排版与选项候选共享的家族名单，以及失败弹窗的稳定
// hook。门禁/保守/选项行为由集成通过真实 TypeScript 纯函数覆盖。
// ---------------------------------------------------------------------------

group('PLG-09 — content gate families and failure dialog hooks');
const FORMAT_FAMILIES = [
  'clike',
  'java',
  'json',
  'json5',
  'jsonc',
  'generic',
  'css',
  'scss',
  'less',
  'html',
  'xml',
  'yaml',
  'properties',
  'ini',
  'markdown',
  'graphql',
  'shell',
];
check('PLG-09', 'contentFamily maps every format family', () => {
  const content = read('web/src/format/content.ts');
  for (const family of FORMAT_FAMILIES) {
    expect(content.includes(`return '${family}';`), `content.ts 缺少家族 ${family}`);
  }
});
check('PLG-09', 'conservativeFormat handles every format family', () => {
  const conservative = read('web/src/format/conservative.ts');
  for (const family of FORMAT_FAMILIES) {
    expect(conservative.includes(`case '${family}':`), `conservative.ts 缺少家族 ${family}`);
  }
});
check('PLG-09', 'prettierOptionCandidates handles every format family', () => {
  const options = read('web/src/format/prettier-options.ts');
  for (const family of FORMAT_FAMILIES) {
    expect(options.includes(`case '${family}':`), `prettier-options.ts 缺少家族 ${family}`);
  }
});
includes('PLG-09', 'web/src/format/content.ts', [
  ['content gate exports contentFamily', 'export function contentFamily'],
  ['content gate exposes rawSpans', 'export function rawSpans'],
  ['content gate exposes canonicalContent', 'export function canonicalContent'],
  ['content gate exports preservesContent', 'export function preservesContent'],
  ['content gate exports detectJsStyle', 'export function detectJsStyle'],
  ['content gate imports the family equivalence policy', "import { isFormattingEquivalent } from './equivalence'"],
  ['content gate imports the shared trailing comma detector', "import { trailingCommaStyle } from './trailing-comma'"],
  ['canonical content applies the equivalence policy', 'isFormattingEquivalent(family, text, i)'],
  ['JS style detection uses the shared trailing comma style', 'trailingCommaStyle(masked)'],
]);
excludes('PLG-09', 'web/src/format/content.ts', [
  ['inline JS trailing comma special case is removed from the gate', 'isJsTrailingComma'],
]);
includes('PLG-09', 'web/src/format/trailing-comma.ts', [
  ['trailing comma analysis exports the style detector', 'export function trailingCommaStyle'],
  ['trailing comma analysis exports the position predicate', 'export function isTrailingCommaAt'],
  ['trailing comma analysis exports the candidate order', 'export function trailingCommaCandidates'],
  ['trailing comma analysis declares the style union', "export type TrailingCommaStyle = 'none' | 'es5' | 'all'"],
]);
includes('PLG-09', 'web/src/format/equivalence.ts', [
  ['equivalence policy is family scoped', 'export function isFormattingEquivalent'],
  ['equivalence policy exposes rule ids', 'export function equivalenceRuleIds'],
  ['clike declares the JS trailing comma rule', "id: 'js-trailing-comma'"],
  ['equivalence rules cover every format family', 'EQUIVALENCE_RULES'],
]);
includes('PLG-09', 'web/src/format/conservative.ts', [
  ['conservative layout exports conservativeFormat', 'export function conservativeFormat'],
]);
includes('PLG-09', 'web/src/format/prettier-options.ts', [
  ['prettier options export prettierOptionCandidates', 'export function prettierOptionCandidates'],
  ['clike candidates use the shared trailing comma order', 'trailingCommaCandidates'],
  ['base print width is 100', 'printWidth: 100,'],
  ['base tab width is 2', 'tabWidth: 2,'],
  ['base line ending is lf', "endOfLine: 'lf',"],
  ['embedded formatting is off by default', "embeddedLanguageFormatting: 'off',"],
  ['object keys keep their original quoting', "quoteProps: 'preserve',"],
  ['wide print width is 1_000_000', 'const WIDE_PRINT_WIDTH = 1_000_000;'],
  ['properties/ini use the wide print width', 'printWidth: WIDE_PRINT_WIDTH'],
  ['svelte gets an embedded-formatting fallback', "embeddedLanguageFormatting: 'auto'"],
  ['xml whitespace sensitivity is strict in the fallback candidate', "xmlWhitespaceSensitivity: 'strict'"],
]);
includes('PLG-09', 'web/src/islands/source.ts', [
  ['failure dialog id hook', 'format-failure-dialog'],
  ['failure dialog title hook', 'format-failure-title'],
  ['failure dialog description hook', 'format-failure-desc'],
  ['failure dialog keep action hook', 'data-format-failure="keep"'],
  ['failure dialog conservative action hook', 'data-format-failure="conservative"'],
]);

// ---------------------------------------------------------------------------
// PLG-10：格式化限制 CLI flag/设置字段/表单字段映射、上传上限字段与共享配置
// 存储边界。默认值/校验、gate、保存/重启、上传与 --from 行为由单元与集成覆盖。
// ---------------------------------------------------------------------------

group('PLG-10 — format limit CLI flags, settings fields and labels');
includes('PLG-10', 'src/cli.rs', [
  ['CLI flag --format-max-output-bytes exists', '--format-max-output-bytes'],
  ['CLI stores format_max_output_bytes', 'format_max_output_bytes'],
  ['CLI flag --format-max-concurrency exists', 'format-max-concurrency'],
  ['CLI stores format_max_concurrency', 'format_max_concurrency'],
  ['CLI flag --max-preview exists', '--max-preview'],
  ['CLI stores max_preview', 'max_preview'],
  ['CLI default output cap uses the 32M text constant', 'TEXT_FORMAT_MAX_OUTPUT_BYTES'],
]);
includes('PLG-10', 'src/settings.rs', [
  ['settings store the format_max_output_bytes override', 'pub format_max_output_bytes: Option<String>'],
  ['settings store the format_max_concurrency override', 'pub format_max_concurrency: Option<usize>'],
  ['effective settings keep format_max_output_bytes as text', 'format_max_output_bytes: String'],
  ['effective settings keep format_max_concurrency as count', 'format_max_concurrency: usize'],
]);
includes('PLG-10', 'src/server/settings_ui/form.rs', [
  ['form maps format_max_output_bytes', '"format_max_output_bytes"'],
  ['form maps the --format-max-output-bytes flag', '"--format-max-output-bytes"'],
  ['form maps format_max_concurrency', '"format_max_concurrency"'],
  ['form labels the concurrency field', '"格式化并发数"'],
  ['form default output cap uses the 32M text constant', 'TEXT_FORMAT_MAX_OUTPUT_BYTES'],
]);
includes('PLG-10', 'src/server/settings_ui/page_form.rs', [
  ['run-unit form renders format_max_output_bytes_value', 'format_max_output_bytes_value'],
  ['run-unit form renders format_max_upload_bytes_value', 'format_max_upload_bytes_value'],
  ['run-unit form renders format_max_concurrency', 'format_max_concurrency'],
]);
includes('PLG-10', 'src/server/settings_ui/form_helpers.rs', [
  ['size inputs post the numeric value as <field>_value', 'name=\\"{field}_value\\"'],
  ['size inputs post the unit as <field>_unit', 'name=\\"{field}_unit\\"'],
]);

group('PLG-10 — upload cap fields and shared-config storage boundaries');
includes('PLG-10', 'src/server/settings_ui/global.rs', [
  ['global form posts the upload cap value', 'format_max_upload_bytes_value'],
  ['global form posts formatter path fields', 'formatter_path_{command}'],
  ['global form posts formatter file uploads', 'formatter_file_{command}'],
  ['global form keeps the plugins revision field', 'plugins_revision'],
  ['global config carries format_max_upload_bytes', 'format_max_upload_bytes'],
]);
includes('PLG-10', 'src/plugin/config.rs', [
  ['shared plugins.toml stores the [plugins] table', 'plugins: BTreeMap<String, bool>'],
  ['shared plugins.toml stores formatter_paths', 'formatter_paths: BTreeMap<String, String>'],
  ['shared plugins.toml stores format_max_upload_bytes', 'format_max_upload_bytes: Option<String>'],
]);
includes('PLG-10', 'src/server/settings_ui/form.rs', [
  ['uploaded tools are stored under <config>/tools', 'base_dir.join("tools")'],
]);
includes('PLG-10', 'src/server/settings_ui/global_tx.rs', [
  ['uploaded tool temp files live under <config>/tools', 'base_dir.join("tools")'],
]);
excludes('PLG-10', 'src/settings.rs', [
  ['run-unit settings never carry format_max_upload_bytes', 'format_max_upload_bytes'],
]);
excludes('PLG-10', 'src/main.rs', [
  ['--from never copies the shared plugins.toml', 'plugins.toml'],
]);
excludes('PLG-10', 'src/settings_link.rs', [
  ['settings-link never copies the shared plugins.toml', 'plugins.toml'],
]);

// ---------------------------------------------------------------------------
// 汇总
// ---------------------------------------------------------------------------

console.log('');
if (failures.length > 0) {
  console.log(`source contracts FAILED: ${failures.length} failed, ${passed} passed`);
  for (const failure of failures) {
    console.log(`  - [${failure.team}] ${failure.label}: ${failure.detail}`);
  }
  process.exitCode = 1;
} else {
  console.log(`source contracts OK (${passed} checks)`);
}
