#!/usr/bin/env node
// 跨层静态源码契约：只保留行为测试难以稳定观察、但跨 Rust/TS/CSS 不能静默漂移的
// 真实常量、安全不变量、资源嵌入/构建接线、旧内核回退规则、模块依赖门禁与少量
// 行为测试覆盖不到的用户可见文案。
//
// 分层原则（Wave 4.6 A7 收敛后）：
//   - 行为可观测的 DOM/HTTP/路由/导出行为与文案由 Rust 单元/HTTP、Node 纯函数
//     行为断言与真实 Chrome 集成覆盖，不在本脚本重复；
//   - 保留项必须同时满足「重构可自由改实现」与「跨层事实不能漂移」：
//       * 真实计时/尺寸常量（尤其集成会缩短或只能近似观测的计时器，如
//         NAVIGATION_TIMEOUT=15000、ZIP_TIMEOUT=120000、WORKER_TIMEOUT=3000）；
//       * 安全不变量（CSP/nonce、内部查询标记边界、脚本嵌入转义由 Node 行为测试覆盖）；
//       * 资源嵌入与构建入口、样式表接线与级联顺序；
//       * 浏览器旧内核回退规则（`@supports`/打印/减动效）；
//       * 单一来源委托、app 级服务所有权、服务端模块依赖门禁（ARCH）；
//       * 行为测试覆盖不到的固定用户文案（如缺失 Worker 的刷新提示）。
//   - 私有函数签名、局部变量、实现表达式、大段模板/分支字面量与压缩 CSS 原则上不作为契约；
//     存量接线/公式断言逐条登记在 tests/README.md 的 accepted-boundary；
//   - 新增契约前先确认行为测试是否已覆盖；能由行为断言表达的不再回到源码字符串。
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

function check(team, label, fn) {
  try {
    fn();
    record(true, team, label);
  } catch (error) {
    record(false, team, label, error.message);
  }
}

// ---------------------------------------------------------------------------
// 样式表接线与级联顺序：authored CSS 必须进入构建产物，且 roots.css 保持最后
// （覆盖固定外壳滚动规则）。浏览器几何/响应式行为由 UI-02/03/13 集成覆盖，
// authored CSS 的其余可读规则断言仍留在 tests/unit/ui/shell（accepted-boundary）。
// ---------------------------------------------------------------------------

group('CSS — authored stylesheets reach the built bundle in cascade order');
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
check('CSS', 'app.ts imports the 16 stylesheets in the documented cascade order', () => {
  const app = read('web/src/app.ts');
  const order = [...app.matchAll(/import\s+['"]\.\/styles\/([^'"]+)['"]/g)].map((match) => match[1]);
  const expected = [
    'tokens.css', 'base.css', 'shell.css', 'm3.css', 'm3-components.css', 'tables.css',
    'settings.css', 'format.css', 'media.css', 'archive.css', 'search.css', 'palettes-dark.css',
    'loading.css', 'skeleton.css', 'settings-help.css', 'roots.css',
  ];
  expect(
    JSON.stringify(order) === JSON.stringify(expected),
    `CSS 导入顺序不符：${order.join(' → ')}`,
  );
});
check('CSS', 'cascade keeps roots.css last and after settings.css', () => {
  const order = [...read('web/src/app.ts').matchAll(/import\s+['"]\.\/styles\/([^'"]+\.css)['"]/g)]
    .map((match) => match[1]);
  expect(order.length > 0, 'web/src/app.ts 未解析到样式导入');
  expect(order[order.length - 1] === 'roots.css', `最后一份样式应为 roots.css，实际 ${order[order.length - 1]}`);
  const settings = order.indexOf('settings.css');
  expect(settings !== -1 && settings < order.indexOf('roots.css'), 'settings.css 必须在 roots.css 之前');
});

check('CSS', 'roots selection page keeps the 100vh→100dvh fallback and gates color-mix in @supports', () => {
  const roots = read('web/src/styles/roots.css');
  expect(/min-height:\s*100vh;\s*min-height:\s*100dvh;/.test(roots), 'roots.css 缺少 100vh→100dvh 回退');
  expect(roots.includes('@supports (color: color-mix(in srgb, red, blue))'), 'roots.css 的 color-mix 必须在 @supports 内');
});

// ---------------------------------------------------------------------------
// UI-07：集成把真实 15000ms 导航兜底与 120000ms 文件夹打包超时缩短/挂起后验证
// 行为，真实计时值只能静态固定（AGENTS「真实常量」规则）。180ms 防闪烁延迟由
// 集成直接观测 timer=180；loading 文案、角色、场景与 reduced-motion/print 回退
// 由 UI-07/UI-09/EXP-02 集成与 Node 纯函数断言覆盖。
// ---------------------------------------------------------------------------

group('UI-07 — accelerated loading/zip timeouts keep their real values');
includes('UI-07', 'web/src/ui/loading.ts', [
  ['navigation fallback timeout is 15000ms', 'const NAVIGATION_TIMEOUT = 15000;'],
]);
includes('UI-07', 'web/src/islands/dirzip.ts', [
  ['folder zip timeout is 120000ms', 'const ZIP_TIMEOUT = 120000;'],
]);

// ---------------------------------------------------------------------------
// SRC-02：分块/Worker 成功、超时、软换行与目标行由集成覆盖；这里固定懒高亮
// 边距、Worker 3s 超时、共享 256K 阈值复用、content-visibility 的 @supports
// 回退（旧内核无法在集成中验证）与打印恢复布局的回退规则。
// ---------------------------------------------------------------------------

group('SRC-02 — chunk margin, worker timeout, shared threshold and @supports fallback');
includes('SRC-02', 'web/src/islands/source.ts', [
  ['lazy highlight chunk margin is 1500px', 'const CHUNK_MARGIN = 1500;'],
  ['highlight threshold reuses the shared HIGHLIGHT_SKIP_CHARS constant', 'const MAX_HIGHLIGHT_CHARS = HIGHLIGHT_SKIP_CHARS;'],
]);
includes('SRC-02', 'web/src/worker-highlight.ts', [
  ['worker highlight timeout is 3000ms', 'const WORKER_TIMEOUT = 3000;'],
]);
check('SRC-02', 'content-visibility and contain-intrinsic-* stay inside the @supports gate', () => {
  const block = normalizeCss(
    cssBlock(
      read('web/src/styles/base.css'),
      '@supports (contain-intrinsic-width: none) and (contain-intrinsic-height: 1px)',
    ),
  );
  for (const needle of [
    '.source-chunk { content-visibility: auto;',
    'contain-intrinsic-width: none;',
    'contain-intrinsic-height: calc(var(--rows) * 21px + 28px);',
  ]) {
    expect(block.includes(normalizeCss(needle)), `@supports 块缺少 ${needle}`);
  }
});
cssBlockChecks('SRC-02', 'web/src/styles/shell.css', '@media print', [
  ['print restores normal chunk layout', '.source-chunk { content-visibility: visible; }'],
]);

// ---------------------------------------------------------------------------
// SRC-04：查找上限 2000、minimap 宽/滚动淡出 900ms 等行为由 SRC-04 集成观测；
// 这里固定不可稳定观测的输入防抖、复制反馈/Toast 计时与 minimap 分块缓存上限。
// ---------------------------------------------------------------------------

group('SRC-04 — find debounce, feedback/toast timers and minimap tile cache');
includes('SRC-04', 'web/src/islands/filetools.ts', [
  ['find input debounce is 120ms', 'setTimeout(run, 120)'],
]);
includes('SRC-04', 'web/src/copy-feedback.ts', [
  ['copy feedback resets after 3000ms', 'export const COPY_FEEDBACK_MS = 3000;'],
]);
includes('SRC-04', 'web/src/utils.ts', [
  ['toast default duration is 2400ms', 'duration = 2400'],
]);
includes('SRC-04', 'web/src/islands/minimap.ts', [
  ['minimap tile height is 1024 lines', 'const TILE_LINES = 1024;'],
  ['minimap keeps at most 8 tile canvases', 'const MAX_TILES = 8;'],
]);

// ---------------------------------------------------------------------------
// SRC-01：`src/file_types.rs` 是标签/高亮/图标/文本判定的唯一来源；消费者只
// 委托，旧内联表不回流（单点架构不变量）。具体映射与 40 图标清单由 SRC-01
// 单元与集成覆盖。
// ---------------------------------------------------------------------------

group('SRC-01 — unified file-type registry is the only source');
check('SRC-01', 'source, icons and mime delegate to the file_types registry', () => {
  for (const [file, needle] of [
    ['src/server/source.rs', 'file_types::label_for_path'],
    ['src/server/source.rs', 'file_types::highlight_for_path'],
    ['src/file_icons.rs', 'crate::file_types::icon_name(file_name)'],
    ['src/server/mime.rs', 'crate::file_types::is_text_ext(ext)'],
    ['src/server/mime.rs', 'crate::file_types::is_text_name(name)'],
  ]) {
    expect(read(file).includes(needle), `${file} 缺少 ${needle}`);
  }
});
check('SRC-01', 'legacy inline label/highlight/icon/text tables stay removed', () => {
  for (const [file, needle] of [
    ['src/server/source.rs', '"md" | "markdown" => "Markdown"'],
    ['src/server/source.rs', '"md" | "markdown" | "mdx" => "markdown"'],
    ['src/file_icons.rs', '"jsonc" | "json5" | "jsonl"'],
    ['src/server.rs', 'const TEXT_EXT:'],
    ['src/server.rs', 'const TEXT_NAMES:'],
  ]) {
    expect(!read(file).includes(needle), `${file} 仍包含旧重复表 ${needle}`);
  }
});

// ---------------------------------------------------------------------------
// BRW-08：150ms 悬停预热阈值由集成按真实时间边界验证并显式声明由本脚本固定；
// hover 能力门、指针离开取消与懒加载目录/默认全显示行为由 BRW-01/07/08 单元
// 与集成覆盖。
// ---------------------------------------------------------------------------

group('BRW-08 — hover preheat threshold');
includes('BRW-08', 'web/src/islands/nav.tsx', [
  ['hover preheat delay is 150ms', 'const HOVER_DELAY = 150;'],
]);

// ---------------------------------------------------------------------------
// BRW-10：单一流式搜索（NDJSON）的已移除限制/分页/游标/预算/all 兼容、行级
// item 契约、大文件分块流式读取标记与前端 300ms 防抖/增量读取/禁止滚动锚定
// 跨层不能漂移；匹配、排序、进度/断开、文案、窗口化、恢复与重试行为由单元、
// HTTP 与真实 Chrome 集成覆盖。前端 flat 行布局/窗口化/文案断言由 lead 在
// 前端落地后收尾（这里只保留通用流式与负向断言）。
// ---------------------------------------------------------------------------

group('BRW-10 — single streaming search contract and explicit submit');
check('BRW-10', 'search has no query/file/line/snippet limits, streams NDJSON with progress every 500 files and a bounded channel', () => {
  const search = read('src/server/search.rs');
  for (const needle of [
    'pub const PROGRESS_EVERY_FILES: usize = 500;',
    'const STREAM_BUFFER: usize = 16;',
    'application/x-ndjson; charset=utf-8',
    'Body::from_stream',
    'tx.is_closed()',
    '"kind": "line"',
    '"locate": hit.locate',
    '?raw=1#L',
  ]) {
    expect(search.includes(needle), `src/server/search.rs 缺少 ${needle}`);
  }
  for (const removed of ['MAX_QUERY_CHARS', 'MAX_FILE_BYTES', 'MAX_LINES_PER_FILE', 'SNIPPET_CHARS', 'QueryTooLong', 'query_too_long']) {
    expect(!search.includes(removed), `src/server/search.rs 仍包含已移除的搜索限制 ${removed}`);
  }
  const scan = read('src/server/search/scan.rs');
  for (const needle of [
    'pub enum StreamHit',
    'Entry(ScanHit)',
    'Line(LineHit)',
    'pub struct LineHit',
    'pub locate: bool',
    'fn hit(&mut self, hit: &StreamHit) -> bool',
    'snippet::first_match',
    'PROGRESS_EVERY_FILES',
    'text::stream_lines',
  ]) {
    expect(scan.includes(needle), `src/server/search/scan.rs 缺少 ${needle}`);
  }
  const snippet = read('src/server/search/snippet.rs');
  expect(snippet.includes('pub(super) fn first_match'), 'src/server/search/snippet.rs 缺少完整显示行首命中 span 的 first_match');
  for (const removed of ['SNIPPET_CHARS', 'take_chars', '…']) {
    expect(!snippet.includes(removed), `src/server/search/snippet.rs 仍包含已移除的 240 字符片段逻辑 ${removed}`);
  }
  const text = read('src/server/search/text.rs');
  for (const needle of [
    'encoding::detect_prefix',
    'new_decoder_with_bom_removal',
    'decode_to_string',
    'CoderResult::InputEmpty',
    'drain_lines',
    'const READ_CHUNK: usize = encoding::DETECT_WINDOW;',
  ]) {
    expect(text.includes(needle), `src/server/search/text.rs 缺少分块流式读取标记 ${needle}`);
  }
  expect(text.includes('file.take(limit as u64).read_to_end(&mut buffer)'), 'src/server/search/text.rs 嗅探前缀读取必须保持有界');
  for (const removed of ['MAX_FILE_BYTES', 'read_bounded']) {
    expect(!text.includes(removed), `src/server/search/text.rs 仍包含整读/大小上限逻辑 ${removed}`);
  }
});
check('BRW-10', 'pagination, cursors, file/time budgets, query_too_long and the legacy all scope stay removed', () => {
  const files = {
    'src/server/search.rs': read('src/server/search.rs'),
    'src/server/search/query.rs': read('src/server/search/query.rs'),
    'src/server/search/scan.rs': read('src/server/search/scan.rs'),
    'src/server/search/text.rs': read('src/server/search/text.rs'),
    'src/server/search/snippet.rs': read('src/server/search/snippet.rs'),
  };
  let cursorModuleExists = true;
  try {
    read('src/server/search/cursor.rs');
  } catch {
    cursorModuleExists = false;
  }
  expect(!cursorModuleExists, 'src/server/search/cursor.rs 必须保持删除');
  for (const [file, source] of Object.entries(files)) {
    for (const needle of [
      'MAX_FILES_SCANNED',
      'TIME_BUDGET_MS',
      'MAX_RESULT_FILES',
      'SearchBudget',
      'StopReason',
      'hasMore',
      'nextCursor',
      'encode_cursor',
      'decode_cursor',
      'parse_cursor',
      'InvalidCursor',
      'invalid_cursor',
      'SearchScope::All',
      'all' + '" =>',
      'MAX_QUERY_CHARS',
      'MAX_FILE_BYTES',
      'MAX_LINES_PER_FILE',
      'SNIPPET_CHARS',
      'QueryTooLong',
      'query_too_long',
    ]) {
      expect(!source.includes(needle), `${file} 仍包含已移除的限制/分页/预算/游标/all 符号 ${needle}`);
    }
  }
  const query = files['src/server/search/query.rs'];
  expect(query.includes('None => Ok(SearchScope::Name)'), '缺省 scope 必须是 name');
  expect(query.includes('"name" => Some(Self::Name)'), 'name scope 缺失');
  expect(query.includes('"content" => Some(Self::Content)'), 'content scope 缺失');
  expect(query.includes('InvalidScope => "invalid_scope"'), 'scope 错误码必须保持 invalid_scope');
  expect(!query.includes('query_too_long'), 'query_too_long 必须保持删除');
});
check('BRW-10', 'client searches only on explicit Enter/search-button submit; typing never searches; tab switches abort and keep received pages; both tabs survive close/reopen', () => {
  const client = read('web/src/global-search/index.ts');
  const view = read('web/src/global-search/view.ts');
  const css = read('web/src/styles/search.css');
  for (const removed of [
    'SEARCH_DEBOUNCE_MS',
    "addEventListener('input'",
    'session.timer',
    'window.setTimeout',
    'explicitSelection',
    'session.selected',
    'selectResultRow',
    'syncSelection',
    'aria-activedescendant',
    'lastSnapshot',
    'saveSnapshot',
  ]) {
    expect(!client.includes(removed), `web/src/global-search/index.ts 仍包含自动搜索/键盘选中残留 ${removed}`);
  }
  expect(!view.includes('aria-activedescendant') && !view.includes('selectResultRow') && !view.includes('view.selected'), 'view.ts 仍包含选中行/aria-activedescendant 残留');
  for (const needle of [
    'function submitSearch(',
    "shell.searchButton.addEventListener('click'",
    "shell.searchTextButton.addEventListener('click'",
    "shell.input.addEventListener('keydown'",
    "if (event.key !== 'Enter') return;",
    'startRequest(session, query);',
    'pages: Partial<Record<SearchScope, SavedSearch>>;',
    'delete session.pages[session.scope];',
    'const savedPages: Partial<Record<SearchScope, SavedSearch>> = {};',
    'let restoreScope: SearchScope | null = null;',
    'persistForReopen(session);',
    'function persistForReopen(',
    'savedPages[session.scope] = saved;',
    'delete savedPages[session.scope];',
    'pages: { ...savedPages },',
    'restoreScope && savedPages[restoreScope]',
  ]) {
    expect(client.includes(needle), `web/src/global-search/index.ts 缺少显式搜索/分页缓存入口 ${needle}`);
  }
  const sw = client.match(/function switchScope\([^)]*\): void \{([\s\S]*?)\n\}/)?.[1] ?? '';
  expect(sw.length > 0, 'switchScope missing');
  for (const needle of ['cancelRequest(session);', 'snapshotResults(session)', 'session.pages[previous] = saved;', 'savedPages[previous] = saved;', 'cached.query === query', 'restoreSearch(session, cached);', 'renderEmpty(session.shell, scope);']) {
    expect(sw.includes(needle), `switchScope 必须中止当前搜索并按标签分开结果：缺少 ${needle}`);
  }
  expect(!sw.includes('startRequest('), 'switchScope 不得自动发起搜索');
  const reopen = client.match(/function persistForReopen\([^)]*\): void \{([\s\S]*?)\n\}/)?.[1] ?? '';
  expect(reopen.includes('savedPages[session.scope] = saved;') && reopen.includes('restoreScope = savedPages[session.scope]'), 'persistForReopen 必须保存活跃页并在活跃页为空时回退到另一页');
  expect(!reopen.includes('delete savedPages'), '关闭/重开不得清空另一标签页的结果页');
  expect(view.includes('data-gs-search') && view.includes("searchButton.setAttribute('aria-label', SEARCH_COPY.title)"), 'view.ts 缺少可点击搜索图标按钮/无障碍名');
  expect(view.includes('action primary gs-submit-text') && view.includes("searchTextButton.textContent = SEARCH_COPY.title") && view.includes("searchTextButton.setAttribute('data-gs-submit-text'"), 'view.ts 缺少右侧可见「搜索」文字按钮');
  expect(view.includes("foot: 'Enter 搜索 · Esc 关闭'"), '键盘提示必须改为 Enter 搜索 · Esc 关闭');
  expect(!view.includes('↑↓') && !view.includes('Enter 打开') && !view.includes('Enter 定位'), 'view.ts 仍包含 ↑↓/Enter 打开提示');
  expect(view.includes('按 Enter 或点击搜索，'), '空态文案需说明按 Enter 或点击搜索');
  for (const needle of ['.gs-submit {', '.gs-submit:focus-visible', '.gs-submit .icon.material-symbols-rounded', '.gs-field .gs-submit-text {']) {
    expect(css.includes(needle), `web/src/styles/search.css 缺少搜索按钮样式 ${needle}`);
  }
});
check('BRW-10', 'client reads one NDJSON stream incrementally, appends below existing rows and disables scroll anchoring', () => {
  const client = read('web/src/global-search/index.ts');
  const view = read('web/src/global-search/view.ts');
  const css = read('web/src/styles/search.css');
  for (const needle of ['response.body.getReader()', 'new TextDecoder()', 'parseSearchEvent(', 'appendStreamHit(', 'finishStream(']) {
    expect(client.includes(needle), `web/src/global-search/index.ts 缺少增量流式读取 ${needle}`);
  }
  for (const needle of [
    'summaryStreaming: (count: number) => `已找到 ${count} 个结果`',
    'summaryFound: (count: number) => `找到 ${count} 个结果`',
    'summaryStreaming: (count: number) => `已找到 ${count} 条匹配`',
    'summaryFound: (count: number) => `找到 ${count} 条匹配`',
    'gs-flat-row',
    'gs-name-row',
    'gs-flat-list',
    'buildFlatRow',
    'buildNameRow',
    '正在搜索',
    'parseSearchEvent',
  ]) {
    expect(view.includes(needle), `web/src/global-search/view.ts 缺少流式文案/解析/行布局 ${needle}`);
  }
  for (const [file, source] of [['web/src/global-search/index.ts', client], ['web/src/global-search/view.ts', view]]) {
    for (const needle of [
      'hasMore',
      'nextCursor',
      'loadMore',
      'summaryShowing',
      'summaryAll',
      'loadingMore',
      'loadMoreError',
      'AUTO_LOAD_THRESHOLD_PX',
      'renderLoading',
      '正在加载更多',
      '加载更多失败',
      '已显示全部',
      '已显示 ',
      'data-gs-stop',
      'SEARCH_INITIAL_LINES',
      'pendingLines',
      'linesCapped',
      '展开全部',
      '收起',
      '仅显示前',
      '个文件',
      'maxlength',
      'data-gs-expand',
      'gs-group',
    ]) {
      expect(!source.includes(needle), `${file} 仍包含分页/整块加载/停止按钮残留 ${needle}`);
    }
  }
  expect((css.match(/overflow-anchor: none;/g) || []).length >= 2, 'search list/body must disable scroll anchoring for streamed appends');
});
check('BRW-10', 'client windows both scopes with fixed 44px/48px rows, data snapshots and the expanded-group UI removed', () => {
  const client = read('web/src/global-search/index.ts');
  const view = read('web/src/global-search/view.ts');
  const css = read('web/src/styles/search.css');
  for (const needle of [
    'SEARCH_FLAT_BUFFER = 6',
    'SEARCH_SNIPPET_BEFORE = 24',
    'SEARCH_SNIPPET_CHARS = 280',
    'SEARCH_NAME_BEFORE = 12',
    'SEARCH_NAME_CHARS = 160',
    'appendNamePath',
    'readRowHeight',
    'visibleIndices',
    'renderWindow',
    'requestAnimationFrame',
    '--gs-flat-row-h',
    'gs-opt-',
  ]) {
    expect(view.includes(needle), `web/src/global-search/view.ts 缺少窗口化/行高事实 ${needle}`);
  }
  for (const needle of [
    '--gs-flat-row-h: 44px;',
    '--gs-flat-row-h: 48px;',
    '.gs-flat-row {',
    '.gs-name-row {',
    'flex: 0 0 auto',
    'border-bottom: 1px solid var(--md-sys-color-outline-variant)',
    'font-family: var(--md-ref-typeface-plain);',
    'overflow-anchor: none;',
  ]) {
    expect(css.includes(needle), `web/src/styles/search.css 缺少窗口化/行样式 ${needle}`);
  }
  expect(!css.includes('.gs-state-loading'), 'search.css 仍包含整块加载态样式');
  expect(!view.includes('SEARCH_INITIAL_LINES') && !view.includes('pendingLines') && !view.includes('linesCapped'), 'view.ts 仍包含展开/200 行残留');
  expect(!view.includes('展开全部') && !view.includes('收起') && !view.includes('仅显示前'), 'view.ts 仍包含展开/200 行文案');
  expect(!view.includes('gs-group') && !view.includes('data-gs-expand'), 'view.ts 仍包含文件组/展开 DOM');
  expect(view.includes("row.setAttribute('title', dir ?"), '名称行必须带完整路径 title（长文件名省略时仍可查看）');
  expect(!client.includes('maxlength') && !view.includes('maxlength'), '搜索输入框不得再限制查询长度（maxlength）');
  // Both scopes restore from data snapshots (windowed DOM cannot rebuild innerHTML).
  expect(client.includes('rows:') && client.includes('items:') && client.includes('scrollTop:') && client.includes('phase'), 'index.ts 缺少数据快照（rows/items/scrollTop/phase）');
  expect(!/\.innerHTML\s*=/.test(client + view), '搜索记录/行渲染不得依赖 innerHTML 赋值（窗口化 DOM 由数据快照重建）');
});
check('BRW-10', 'content rows keep three fixed table-like columns (snippet flexible, filename/line fixed on desktop and mobile)', () => {
  const css = read('web/src/styles/search.css');
  for (const needle of [
    '--gs-flat-file-col: 220px;',
    '--gs-flat-line-col: 56px;',
    '--gs-flat-col-gap: 16px;',
    '--gs-flat-file-col: 104px;',
    '--gs-flat-line-col: 40px;',
    '--gs-flat-col-gap: 8px;',
    'grid-template-columns: minmax(0, 1fr) var(--gs-flat-file-col) var(--gs-flat-line-col);',
    'column-gap: var(--gs-flat-col-gap);',
  ]) {
    expect(css.includes(needle), `web/src/styles/search.css 缺少固定三列布局 ${needle}`);
  }
  const meta = css.match(/\.gs-flat-row \.gs-meta \{([^}]*)\}/)?.[1] ?? '';
  expect(meta.includes('display: contents;'), '.gs-flat-row .gs-meta 必须 display: contents，让文件名与行号各自占固定网格列');
  expect(css.includes('.gs-flat-row .gs-file-name {') && css.includes('text-overflow: ellipsis;'), '文件名必须在固定列内省略，不得挤占片段列');
});
check('BRW-10', 'Enter always submits a search; there is no keyboard row selection or Enter-opens-row path', () => {
  const client = read('web/src/global-search/index.ts');
  const enter = client.match(/function onInputKeydown\([^)]*\): void \{([\s\S]*?)\n\}/)?.[1] ?? '';
  expect(enter.length > 0, 'onInputKeydown missing');
  expect(enter.includes("if (event.key !== 'Enter') return;"), '输入框只处理 Enter');
  expect(enter.includes('startRequest(session, query);'), 'Enter 必须触发搜索');
  expect(!enter.includes('ArrowDown') && !enter.includes('ArrowUp') && !enter.includes('option.click()'), '输入框不得再用 ↑/↓ 选中或用 Enter 打开行');
  expect(!client.includes('explicitSelection') && !client.includes('syncSelection') && !client.includes('option.click()'), 'index.ts 仍包含键盘选中/Enter 打开逻辑');
  expect(client.includes('function submitSearch(') && client.includes("shell.searchButton.addEventListener('click'") && client.includes("shell.searchTextButton.addEventListener('click'"), '搜索图标与右侧「搜索」按钮必须与 Enter 共用 submitSearch');
  expect(!client.match(/selected:\s*view/), '记录不得再保存/恢复选中行');
  const restore = client.match(/function restoreSearch\([^)]*\): void \{([\s\S]*?)\n\}/)?.[1] ?? '';
  expect(restore.length > 0 && !restore.includes('selected'), 'restoreSearch 不得恢复选中行');
});

// ---------------------------------------------------------------------------
// EXP-02：PNG 缩放、等待/完成锁定与文件名安全由 EXP-02 集成与导出纯函数行为
// 断言覆盖；这里只固定不可在集成中观测的 120000000px² 面积上限、3000ms 超时
// 与 500ms 完成锁，以及打印分页回退规则（打印禁止拆块/@page 边距）。
// ---------------------------------------------------------------------------

group('EXP-02 — PNG export limits, timers and print break rules');
check('EXP-02', 'PNG export limits are MAX_SIDE 16000, MAX_AREA 120000000 and MAX_SCALE 2', () => {
  const embed = read('web/src/islands/export/embed.ts');
  for (const needle of [
    'export const MAX_SIDE = 16000;',
    'export const MAX_AREA = 120_000_000;',
    'export const MAX_SCALE = 2;',
  ]) {
    expect(embed.includes(needle), `embed.ts 缺少 ${needle}`);
  }
});
check('EXP-02', 'image wait and export fetch timeouts are 3000ms', () => {
  const embed = read('web/src/islands/export/embed.ts');
  for (const needle of [
    'export const IMAGE_WAIT_MS = 3000;',
    'export const EXPORT_FETCH_TIMEOUT_MS = 3000;',
  ]) {
    expect(embed.includes(needle), `embed.ts 缺少 ${needle}`);
  }
});
includes('EXP-02', 'web/src/islands/export/render.ts', [
  ['done lock is 500ms', 'const DONE_MS = 500;'],
]);
cssBlockChecks('EXP-02', 'web/src/styles/shell.css', '@media print', [
  ['print keeps code/quote/table/image unsplit', 'pre, blockquote, table, img { break-inside: avoid; }'],
  ['print keeps rows and list items unsplit', 'tr, li { break-inside: avoid; }'],
  ['print keeps headings with following content', 'h1, h2, h3, h4, h5, h6 { break-after: avoid; }'],
  ['print page margin is 16mm 14mm', '@page { margin: 16mm 14mm; }'],
]);

// ---------------------------------------------------------------------------
// EXP-03：单文件 HTML 的内嵌字节、离线零请求、脚本/媒体重写、打印与表格运行时
// 由 EXP-03 集成覆盖；脚本转义、图片 CORS 成功/失败回退、MIME 嗅探与文件名净化
// 由 `tests/integration/export/_web-pure.mjs` 对真实 TS 纯函数做行为断言。这里保留
// 跨模块的共享资产 URL/共享高亮阈值与导出字体嵌入（无图标字体）。
// ---------------------------------------------------------------------------

group('EXP-03 — shared export assets, highlight threshold and embedded fonts');
includes('EXP-03', 'web/src/islands/export/standalone.ts', [
  ['table layout runtime uses the shared asset URL helper', "assetUrl('tablelayout.js', assetVersion())"],
]);
check('EXP-03', 'export code paths use the shared 256K highlight-skip threshold', () => {
  for (const file of ['web/src/islands/export/embed.ts', 'web/src/islands/export/assets.ts']) {
    const source = read(file);
    expect(source.includes('HIGHLIGHT_SKIP_CHARS'), `${file} 未使用 HIGHLIGHT_SKIP_CHARS`);
    expect(!source.includes('256 * 1024'), `${file} 仍保留私有 256K 副本`);
  }
});
check('EXP-03', 'export embeds Roboto normal/italic/mono fonts without icon fonts', () => {
  const embed = read('web/src/islands/export/embed.ts');
  for (const needle of [
    "loadExportFontData('roboto-latin-wght-normal.woff2')",
    "loadExportFontData('roboto-latin-wght-italic.woff2')",
    "loadExportFontData('roboto-mono-latin-wght-normal.woff2')",
  ]) {
    expect(embed.includes(needle), `embed.ts 缺少 ${needle}`);
  }
  for (const file of ['web/src/islands/export/embed.ts', 'web/src/islands/export/standalone.ts']) {
    expect(!read(file).includes('material-symbols'), `${file} 不应嵌入图标字体`);
  }
});

// ---------------------------------------------------------------------------
// EXP-04：递归导出、链接分类、确认弹窗/分组/复制反馈的可见行为与文案由 EXP-04
// 集成覆盖；这里只固定客户端递归请求所用的内部标记（raw/download/view/__mirador
// 与 __mirador=export），它与服务端内部查询标记和 file_service 导出入口对齐。
// ---------------------------------------------------------------------------

group('EXP-04 — recursive export markers stay aligned with server internal markers');
check('EXP-04', 'internal doc query markers stay raw/download/view/__mirador', () => {
  const assets = read('web/src/islands/export/assets.ts');
  expect(
    assets.includes("return ['raw', 'download', 'view', '__mirador'].some((key) => url.searchParams.has(key));"),
    'assets.ts 的内部查询标记清单漂移',
  );
});
check('EXP-04', 'linked markdown requests carry the __mirador=export marker', () => {
  expect(
    read('web/src/islands/export/assets.ts').includes("requestUrl.searchParams.set('__mirador', 'export');"),
    'assets.ts 缺少 __mirador=export 标记',
  );
});

// ---------------------------------------------------------------------------
// EXP-05：token 池单次/绑定/8 条上限/总量预算与离线包共享池由 BRW-05 单元与集成
// 覆盖；这里固定 600s TTL 与 8 条池上限两个真实常量。
// ---------------------------------------------------------------------------

group('EXP-05 — offline/zip token pool constants');
includes('EXP-05', 'src/server/state.rs', [
  ['zip token TTL is 600s', 'const ZIP_TOKEN_TTL: Duration = Duration::from_secs(600);'],
  ['zip token pool holds at most 8 entries', 'const MAX_ZIP_TOKENS: usize = 8;'],
]);

// ---------------------------------------------------------------------------
// MD-05：表格屏幕/打印/响应式行为由 MD-05 集成与 UI-09 打印场景覆盖；
// 这里只固定不可稳定观测的列宽保底 96px 与换行阈值 320px。
// ---------------------------------------------------------------------------

group('MD-05 — table column layout thresholds');
check('MD-05', 'table column minimum is 96px and wrap threshold is 320px', () => {
  const source = read('web/src/table-layout.ts');
  for (const needle of [
    'export const TABLE_MIN_COL_PX = 96;',
    'export const TABLE_WRAP_LIMIT_PX = 320;',
  ]) {
    expect(source.includes(needle), `table-layout.ts 缺少 ${needle}`);
  }
});

// ---------------------------------------------------------------------------
// MED-02：媒体查看器是主站文档级全局服务；页面清单、设置页不挂载等行为由
// UI-10/MED-02 集成与清单单元覆盖。保留 arch-frontend 收敛后的跨层项：查看器
// host 幂等与稳定 class、错误页岛清单来自服务端外壳契约（不再有本地副本）。
// ---------------------------------------------------------------------------

group('MED-02 — global media viewer host and server error contract');
includes('MED-02', 'web/src/islands/media.tsx', [
  ['one media viewer host per document', 'if (document.querySelector(MEDIA_VIEWER_HOST_SELECTOR)) return () => {};'],
  ['media viewer host class is stable', 'host.className = "media-viewer-host";'],
]);
includes('MED-02', 'web/src/shell/app-shell.ts', [
  ['error page fallback manifest comes from the server shell', 'islands: contract.islands'],
]);
excludes('MED-02', 'web/src/shell/app-shell.ts', [
  ['error page fallback keeps no local island list', 'ERROR_PAGE_ISLANDS'],
]);

// ---------------------------------------------------------------------------
// UI-10：岛运行时的注册表完整性、缺根诊断、idle/visible 懒调度、取消、清理与
// 18 个岛 root 语义由 ui_12_shell_contract 与 UI-10/island-runtime 浏览器场景覆盖。
// 保留架构不变量：单共享运行时装配、错误页消费服务端契约、无重复单例清单/私有
// 挂载循环、archive 岛由显式 page flag 决定而非扫描 body 标记。
// ---------------------------------------------------------------------------

group('UI-10 — shared island runtime ownership and manifest contract');
check('UI-10', 'app boot creates one shared island runtime for legacy and shell pages', () => {
  const app = read('web/src/app.ts');
  for (const needle of [
    'const runtime = createIslandRuntime({ registry: islands, diagnostics });',
    'bootLegacy(runtime);',
    'bootShell(runtime);',
  ]) {
    expect(app.includes(needle), `app.ts 缺少 ${needle}`);
  }
});
includes('UI-10', 'web/src/shell/app-shell.ts', [
  ['error page fallback consumes the server error contract', 'errorPageContract()'],
]);
check('UI-10', 'app shell keeps no duplicate singleton list or private mount loop', () => {
  const shell = read('web/src/shell/app-shell.ts');
  expect(!shell.includes('SINGLETON_ISLANDS'), 'app-shell.ts 不应再复制单例清单');
  expect(!shell.includes('function setupPageIslands'), 'app-shell.ts 不应再保留私有挂载循环');
});
check('UI-10', 'archive island selection derives from the explicit page flag', () => {
  const page = read('src/server/page.rs');
  expect(page.includes('if page.archive_unlock {'), 'page.rs 缺少显式 archive_unlock 分支');
  expect(!page.includes('page.body.contains("data-archive-unlock=\\"1\\"")'), 'page.rs 不应扫描 body 标记决定 archive 岛');
});

// ---------------------------------------------------------------------------
// PLG-04：插件卡片/开关/依赖/分组/诊断的渲染与浏览器行为由 PLG-04 集成与设置页
// 单元覆盖（含核心锁定、缺少依赖、配置中已关闭、初始化失败等文案）。这里只保留
// 跨配置/帮助稳定的 prettier 插件 id，以及集成未直接覆盖的两条用户可见帮助文案。
// ---------------------------------------------------------------------------

group('PLG-04 — stable plugin ids and uncovered plugin help copy');
check('PLG-04', 'built-in prettier plugin ids are stable switch keys', () => {
  const source = read('src/plugins/format/mod.rs');
  for (const id of ['id: "format-prettier"', 'id: "format-prettier-java"']) {
    expect(source.includes(id), `plugins/format/mod.rs 缺少 ${id}`);
  }
});
includes('PLG-04', 'src/server/settings_help.rs', [
  ['system formatter help explains missing executable does not apply', '找不到可执行文件时不生效'],
]);
includes('PLG-04', 'src/server/settings_ui/plugins.rs', [
  ['undeclared capability dependency copy', '未声明的能力'],
]);

// ---------------------------------------------------------------------------
// PLG-06：data-format-* 协议、格式化事件、视图类与 500/5000/256K 分块阈值由
// PLG-06 集成（含真实大文件）观测；这里只固定集成只能近似观测的 180ms 浮层延迟。
// ---------------------------------------------------------------------------

group('PLG-06 — format overlay delay');
includes('PLG-06', 'web/src/islands/source.ts', [
  ['format overlay delay is 180ms', 'const FORMAT_OVERLAY_DELAY = 180;'],
]);

// ---------------------------------------------------------------------------
// PLG-07：路由/方法/标记、请求响应字段与客户端请求由 PLG-07 HTTP/浏览器集成
// 覆盖；这里固定 33 MiB 请求体与 32 MiB 内容硬上限，防止资源上限静默放宽。
// ---------------------------------------------------------------------------

group('PLG-07 — /_format upload limits');
check('PLG-07', 'format upload limits are 33 MiB body and 32 MiB content', () => {
  const source = read('src/server/format_route.rs');
  expect(source.includes('33 * 1024 * 1024'), 'format_route.rs 缺少 33 MiB 请求体上限');
  expect(source.includes('32 * 1024 * 1024u64'), 'format_route.rs 缺少 32 MiB 内容硬上限');
});

// ---------------------------------------------------------------------------
// PLG-08：Worker 入口/WASM 复制、嵌入资产与主 origin 暴露矩阵由 PLG-08 集成
// （主源 200、设置源 404、MIME）与 delivery/build 单元覆盖；这里固定构建配置、
// 嵌入常量、CSP（同源 Worker + nonce-only 脚本 + 无 blob）、超时与缺失 Worker 文案。
// ---------------------------------------------------------------------------

group('PLG-08 — worker build entries, embedded assets, CSP and worker timeouts');
check('PLG-08', 'build.mjs builds ESM format workers and copies tree-sitter wasm', () => {
  const build = read('web/build.mjs');
  for (const needle of [
    "['core', 'src/format/worker-core.ts']",
    "['java', 'src/format/worker-java.ts']",
    "format: 'esm'",
    'entryNames: `formatworker-${name}`',
    "'node_modules/web-tree-sitter/web-tree-sitter.wasm'",
    "'node_modules/prettier-plugin-java/dist/tree-sitter-java_orchard.wasm'",
  ]) {
    expect(build.includes(needle), `web/build.mjs 缺少 ${needle}`);
  }
});
check('PLG-08', 'worker and wasm bytes are embedded with stable output names', () => {
  const assets = read('src/assets.rs');
  for (const needle of [
    'pub const FORMATWORKER_CORE_JS: &[u8]',
    'pub const FORMATWORKER_JAVA_JS: &[u8]',
    'pub const WEB_TREE_SITTER_WASM: &[u8]',
    'pub const TREE_SITTER_JAVA_WASM: &[u8]',
    '/formatworker-core.js',
    '/formatworker-java.js',
    '/web-tree-sitter.wasm',
    '/tree-sitter-java_orchard.wasm',
  ]) {
    expect(assets.includes(needle), `src/assets.rs 缺少 ${needle}`);
  }
});
includes('PLG-08', 'src/server.rs', [
  ['CSP allows same-origin workers', "worker-src 'self'"],
  ['CSP keeps nonce-only scripts', "script-src 'nonce-{nonce}'"],
  ['CSP keeps connect-src same-origin', "connect-src 'self'"],
]);
excludes('PLG-08', 'src/server.rs', [
  ['CSP does not allow blob workers', "worker-src 'self' blob:"],
  ['CSP does not allow blob-only workers', "worker-src blob:"],
]);
check('PLG-08', 'format timeouts are 5000ms in the worker and 8000ms on the server', () => {
  const format = read('web/src/format.ts');
  for (const needle of ['const FORMAT_TIMEOUT = 5000;', 'const SERVER_FORMAT_TIMEOUT = 8000;']) {
    expect(format.includes(needle), `format.ts 缺少 ${needle}`);
  }
});
check('PLG-08', 'source format timeout scales with size and caps at 30000ms', () => {
  const source = read('web/src/islands/source.ts');
  for (const needle of ['const base = server ? 8000 : 5000;', 'Math.min(30000, base + extra)']) {
    expect(source.includes(needle), `source.ts 缺少 ${needle}`);
  }
});
check('PLG-08', 'core/java worker asset mapping is stable', () => {
  const format = read('web/src/format.ts');
  for (const needle of ["core: 'formatworker-core.js'", "java: 'formatworker-java.js'"]) {
    expect(format.includes(needle), `format.ts 缺少 ${needle}`);
  }
});
check('PLG-08', 'unavailable worker copy is product language and asks for a refresh', () => {
  const format = read('web/src/format.ts');
  for (const needle of ["'浏览器内的格式化器无法加载。'", "'请刷新页面后重试。'"]) {
    expect(format.includes(needle), `format.ts 缺少 ${needle}`);
  }
});

// ---------------------------------------------------------------------------
// PLG-09：17 个内容家族的 contentFamily/保守排版/候选选项、等价规则、尾逗号分析
// 与失败弹窗由 PLG-09 的 Node 纯函数行为矩阵（`_format-09-pure.mjs`）与浏览器
// 集成覆盖；本脚本不再锁定 family switch 字面量，故无 PLG-09 契约组。
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// SET-06：全局保存的格式化器身份探测预算（行为测试不等待真实 5 秒）
// ---------------------------------------------------------------------------

group('SET-06 — formatter identity probe budget');
includes('SET-06', 'src/plugin/identity.rs', [
  ['formatter probe budget is 5 seconds per field', 'const PROBE_BUDGET: Duration = Duration::from_secs(5);'],
]);

// ---------------------------------------------------------------------------
// PLG-10：CLI flag/默认值、设置字段映射、表单字段与上传工具目录由 runtime/
// settings/plugins 单元与 SET/PLG-10 集成覆盖；保留三条共享配置所有权边界：
// 运行单元设置不携带上传上限、`--from` 与 settings-link 不复制 plugins.toml。
// ---------------------------------------------------------------------------

group('PLG-10 — shared-config ownership boundaries');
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
// ARCH — server module dependency invariants (Wave 4 A2b)
//
// 只锁架构不变量，不锁私有函数签名或实现表达式：
//   - `src/server/**`（含 `src/server.rs`）不再新增 `use super::*` glob；
//   - `src/server` 的顶层模块（`settings_ui` 内部子模块聚合为一个组）之间
//     不存在依赖环（`server.rs` 是唯一装配根，不参与成环判断）；
//   - A1/A2b 已拆掉的反向边保持消失（asset_routes→settings_ui、browse→routing、
//     browse→archive_unlock、content→routing 等）；
//   - AppState 的 cache/zip_tokens 只经 `state.rs` 方法访问。
// ---------------------------------------------------------------------------

function stripRustCommentsAndStrings(source) {
  let out = '';
  let index = 0;
  while (index < source.length) {
    const ch = source[index];
    const next = source[index + 1];
    if (ch === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') index += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      index += 2;
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) index += 1;
      index += 2;
      continue;
    }
    if (ch === 'r' && (next === '"' || next === '#')) {
      let cursor = index + 1;
      let hashes = 0;
      while (source[cursor] === '#') {
        hashes += 1;
        cursor += 1;
      }
      if (source[cursor] === '"') {
        const end = `"${'#'.repeat(hashes)}`;
        const close = source.indexOf(end, cursor + 1);
        index = close === -1 ? source.length : close + end.length;
        out += '""';
        continue;
      }
    }
    if (ch === '"') {
      index += 1;
      while (index < source.length) {
        if (source[index] === '\\') {
          index += 2;
          continue;
        }
        if (source[index] === '"') {
          index += 1;
          break;
        }
        index += 1;
      }
      out += '""';
      continue;
    }
    if (ch === "'") {
      if (source[index + 1] === '\\') {
        let cursor = index + 2;
        while (cursor < source.length && source[cursor] !== "'") cursor += 1;
        index = cursor + 1;
        out += "''";
        continue;
      }
      if (source[index + 2] === "'") {
        index += 3;
        out += "''";
        continue;
      }
      out += ch;
      index += 1;
      continue;
    }
    out += ch;
    index += 1;
  }
  return out;
}

function splitUseTopLevel(text) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function expandUseTree(tree) {
  const parts = splitUseTopLevel(tree.trim().replace(/^::/, ''));
  const out = [];
  for (const raw of parts) {
    let part = raw.trim();
    if (!part) continue;
    const brace = part.indexOf('{');
    if (brace !== -1) {
      const close = part.lastIndexOf('}');
      const prefix = part.slice(0, brace).replace(/:+$/, '');
      for (const sub of expandUseTree(part.slice(brace + 1, close))) {
        if (sub === 'self') out.push(prefix || 'self');
        else out.push(prefix ? `${prefix}::${sub}` : sub);
      }
    } else {
      part = part.replace(/\s+as\s+[A-Za-z_][A-Za-z0-9_]*$/, '').trim();
      out.push(part);
    }
  }
  return out;
}

function serverRustFiles() {
  const files = [];
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(dir, entry.name), rel);
      else if (entry.name.endsWith('.rs')) files.push(rel);
    }
  };
  walk(join(ROOT, 'src/server'), '');
  return files.sort();
}

function serverModuleGroups(files) {
  const groups = new Set();
  for (const rel of files) {
    if (rel === 'server.rs') continue;
    const parts = rel.slice(0, -3).split('/');
    if (parts[parts.length - 1] === 'mod') parts.pop();
    if (parts.length > 0 && parts[0] !== 'server') groups.add(parts[0]);
  }
  return groups;
}

function resolveServerTarget(moduleParts, rawPath, groups) {
  const path = rawPath.trim().replace(/^::/, '');
  if (!path) return null;
  if (path.startsWith('crate::')) {
    const segments = path.split('::').slice(1);
    if (segments[0] === 'server' && segments.length > 1 && groups.has(segments[1])) return segments[1];
    return null;
  }
  if (path.startsWith('self::')) return null;
  const segments = path.split('::');
  const base = [...moduleParts];
  while (segments.length && (segments[0] === 'super' || segments[0] === 'self')) {
    const head = segments.shift();
    if (head === 'super' && base.length) base.pop();
  }
  if (segments.length === 0) return null;
  const absolute = [...base, ...segments];
  return absolute.length > 0 && groups.has(absolute[0]) ? absolute[0] : null;
}

function serverDependencyGraph() {
  const files = serverRustFiles();
  const groups = serverModuleGroups(files);
  const edges = new Map();
  for (const group of groups) edges.set(group, new Map());
  const add = (from, target, detail) => {
    if (!target || target === from || !edges.has(from) || !groups.has(target)) return;
    if (!edges.get(from).has(target)) edges.get(from).set(target, []);
    edges.get(from).get(target).push(detail);
  };
  for (const rel of files) {
    if (rel === 'server.rs') continue;
    const parts = rel.slice(0, -3).split('/');
    if (parts[parts.length - 1] === 'mod') parts.pop();
    if (parts.length === 0 || !groups.has(parts[0])) continue;
    const group = parts[0];
    const source = stripRustCommentsAndStrings(read(`src/server/${rel}`));
    for (const match of source.matchAll(/(?:pub(?:\s*\([^)]*\))?\s+)?use\s+([^;]+);/g)) {
      for (const path of expandUseTree(match[1])) {
        add(group, resolveServerTarget(parts, path, groups), `${rel}: use ${path}`);
      }
    }
    for (const match of source.matchAll(/(?:^|[^\w:])((?:super::)+[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*)/g)) {
      add(group, resolveServerTarget(parts, match[1], groups), `${rel}: ${match[1]}`);
    }
    for (const match of source.matchAll(/(?:^|[^\w:])crate::server::([A-Za-z_]\w*)(?:::[A-Za-z_]\w*)*/g)) {
      add(group, groups.has(match[1]) ? match[1] : null, `${rel}: crate::server::${match[1]}`);
    }
  }
  return { groups, edges };
}

// ---------------------------------------------------------------------------
// UI-13：多根选择页的 roots.css 偏移声明（无头 Chrome 的 env() 为 0，静态固定）
// ---------------------------------------------------------------------------

group('UI-13 — roots selection page safe-area offsets');
check('UI-13', 'roots.css offsets use env(safe-area-inset-*) for notches', () => {
  const roots = read('web/src/styles/roots.css');
  for (const inset of [
    'env(safe-area-inset-top, 0px)',
    'env(safe-area-inset-right, 0px)',
    'env(safe-area-inset-bottom, 0px)',
    'env(safe-area-inset-left, 0px)',
  ]) {
    expect(roots.includes(inset), `roots.css 缺少 ${inset}`);
  }
});

group('ARCH — server module dependency and state-encapsulation invariants');
check('ARCH', 'src/server/** contains no glob imports (any use ...::*)', () => {
  const violations = [];
  const files = ['src/server.rs', ...serverRustFiles().map((rel) => `src/server/${rel}`)];
  for (const file of files) {
    const source = stripRustCommentsAndStrings(read(file));
    // Reject every glob import in server modules: `use super::*;`,
    // `use super::state::*;`, `use crate::server::*;`, multi-line variants, etc.
    // The dependency graph above only resolves explicit module paths, so a
    // path-qualified glob would otherwise bypass both the glob and cycle gates.
    // Match any `use` statement containing a glob, including brace globs
    // (`use crate::server::{state::*, x};`), attributes and multi-line forms.
    for (const match of source.matchAll(/\buse\s+[^;]*\*[^;]*;/gms)) {
      violations.push(`${file}: ${match[0].replace(/\s+/g, ' ').trim()}`);
    }
  }
  expect(violations.length === 0, `仍有 glob 导入：${violations.join(' | ')}`);
});

check('ARCH', 'src/server top-level modules have no dependency cycles', () => {
  const { groups, edges } = serverDependencyGraph();
  const color = new Map();
  const stack = [];
  const cycles = [];
  const visit = (group) => {
    color.set(group, 1);
    stack.push(group);
    for (const target of edges.get(group).keys()) {
      if (color.get(target) === 1) cycles.push([...stack.slice(stack.indexOf(target)), target].join(' → '));
      else if (!color.has(target)) visit(target);
    }
    stack.pop();
    color.set(group, 2);
  };
  for (const group of [...groups].sort()) {
    if (!color.has(group)) visit(group);
  }
  expect(cycles.length === 0, `模块依赖成环：${cycles.join(' | ')}`);
});

check('ARCH', 'forbidden sibling reverse edges stay removed', () => {
  const { edges } = serverDependencyGraph();
  const forbidden = [
    ['asset_routes', 'settings_ui'],
    ['content', 'routing'],
    ['content', 'browse'],
    ['browse', 'routing'],
    ['browse', 'archive_unlock'],
    ['archive_unlock', 'browse'],
    ['archive_walk', 'browse'],
    ['archive_walk', 'archive_unlock'],
    ['archive_walk', 'routing'],
    ['archive_access', 'browse'],
    ['archive_access', 'archive_walk'],
    ['archive_access', 'archive_unlock'],
    ['archive_access', 'routing'],
    ['file_service', 'routing'],
    ['file_service', 'browse'],
    ['file_service', 'archive_unlock'],
    ['file_service', 'archive_walk'],
    ['file_service', 'archive_access'],
    ['routing', 'content'],
    ['routing', 'format_route'],
    ['tls', 'boot'],
  ];
  const violations = [];
  for (const [from, to] of forbidden) {
    const details = edges.get(from)?.get(to);
    if (details) violations.push(`${from} → ${to} (${details[0]})`);
  }
  expect(violations.length === 0, `出现禁止的反向依赖：${violations.join(' | ')}`);
});

check('ARCH', 'AppState cache and zip-token state is accessed only via state.rs methods', () => {
  const violations = [];
  for (const rel of serverRustFiles()) {
    if (rel === 'state.rs') continue;
    const source = stripRustCommentsAndStrings(read(`src/server/${rel}`));
    const pattern =
      /(?:^|[^\w.])(?:state|app_state)\s*\.\s*(?:cache|zip_tokens)\b|\.\s*(?:cache|zip_tokens)\s*\.\s*lock\s*\(/gm;
    for (const match of source.matchAll(pattern)) {
      violations.push(`${rel}: ${match[0].trim()}`);
    }
  }
  expect(violations.length === 0, `直接访问 AppState 私有状态：${violations.join(' | ')}`);
});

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
