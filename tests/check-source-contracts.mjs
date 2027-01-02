#!/usr/bin/env node
// 跨层静态源码契约：只保留行为测试难以稳定观察、但跨 Rust/TS/CSS 不能静默漂移的
// 真实常量、安全不变量、资源嵌入/构建接线、旧内核回退规则、模块依赖门禁与少量
// 行为测试覆盖不到的用户可见文案。
//
// 分层原则：
//   - 行为可观测的 DOM/HTTP/路由/导出行为与文案由 Rust 单元/HTTP、Node 纯函数
//     行为断言与真实 Chrome 集成覆盖，不在本脚本重复；
//   - 保留项必须同时满足「重构可自由改实现」与「跨层事实不能漂移」：
//       * 真实计时/尺寸常量（集成会缩短或只能近似观测的计时器，如
//         输入防抖 120ms、复制反馈 3000ms、toast 2400ms）；
//       * 安全不变量（CSP/nonce、内部查询标记边界、脚本嵌入转义由 Node 行为测试覆盖）；
//       * 资源嵌入与构建入口、样式表接线与级联顺序；
//       * 浏览器旧内核回退规则（`@supports`/打印/减动效）；
//       * 单一来源委托、app 级服务所有权；
//       * 行为测试覆盖不到的固定用户文案（如缺失 Worker 的刷新提示）。
//   - 私有函数签名、局部变量、实现表达式、大段模板/分支字面量与压缩 CSS 原则上不作为契约；
//     存量接线/公式断言逐条登记在 tests/README.md 的静态契约保留清单；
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

/** 收集某个目录下的 `.rs` 源文件（跨平台相对路径）。 */
function rustSourceFiles(dir = 'src') {
  return readdirSync(join(ROOT, dir), { recursive: true })
    .map((entry) => `${dir}/${String(entry).replace(/\\/g, '/')}`)
    .filter((path) => path.endsWith('.rs'))
    .sort();
}

/** 收集某个目录下匹配后缀的源文件（跨平台相对路径）。 */
function sourceFilesUnder(dir, pattern) {
  return readdirSync(join(ROOT, dir), { recursive: true })
    .map((entry) => `${dir}/${String(entry).replace(/\\/g, '/')}`)
    .filter((path) => pattern.test(path))
    .sort();
}

/** 汇总 global-search 模块的全部 TS 源（拆分后的文件视为同一客户端模块）。 */
function globalSearchCorpus() {
  const files = sourceFilesUnder('web/src/global-search', /\.(ts|tsx)$/);
  return { files, text: files.map((file) => read(file)).join('\n') };
}

/** 从源码中取出顶层函数体（允许 export/async 修饰，按行首 } 结束）。 */
function functionBody(source, name) {
  const pattern = new RegExp(`(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\([^)]*\\)[^{]*\\{([\\s\\S]*?)\\n\\}`);
  return pattern.exec(source)?.[1] ?? '';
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
// authored CSS 的其余可读规则断言仍留在 tests/unit/ui/shell。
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
// SRC-02：分块/Worker 成功、静默等待、错误回落、软换行与目标行由集成覆盖；
// 这里固定懒高亮边距、共享 256K 阈值复用、content-visibility 的 @supports
// 回退（旧内核无法在集成中验证）与打印恢复布局的回退规则。
// ---------------------------------------------------------------------------

group('SRC-02 — chunk margin, shared threshold and @supports fallback');
includes('SRC-02', 'web/src/islands/source.ts', [
  ['lazy highlight chunk margin is 1500px', 'const CHUNK_MARGIN = 1500;'],
  ['highlight threshold reuses the shared HIGHLIGHT_SKIP_CHARS constant', 'const MAX_HIGHLIGHT_CHARS = HIGHLIGHT_SKIP_CHARS;'],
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
// SRC-04：查找无上限与批量标记/清理、minimap 宽/滚动淡出 900ms 等行为由 SRC-04 集成观测；
// 这里固定不可稳定观测的输入防抖、复制反馈/Toast 计时与 minimap 分块缓存上限。
// ---------------------------------------------------------------------------

group('SRC-04 — find debounce, feedback/toast timers and minimap tile cache');
includes('SRC-04', 'web/src/islands/filetools.ts', [
  ['find input debounce is 120ms', 'setTimeout(run, 120)'],
]);
includes('SRC-04', 'web/src/copy-feedback.ts', [
  ['copy feedback resets after the shared 3000ms contract', 'export const COPY_FEEDBACK_MS = CONTRACT_COPY_FEEDBACK_MS;'],
]);
includes('SRC-04', 'web/src/utils.ts', [
  ['toast default duration is 2400ms', 'duration = 2400'],
]);
includes('SRC-04', 'web/src/islands/minimap/model.ts', [
  ['minimap tile height is 1024 lines', 'export const TILE_LINES = 1024;'],
  ['minimap keeps at most 8 tile canvases', 'export const MAX_TILES = 8;'],
]);

// ---------------------------------------------------------------------------
// SRC-01：`src/core/file_types.rs` 是标签/高亮/图标/文本判定的唯一来源；消费者只
// 委托，旧内联表不回流（单点架构不变量）。具体映射与 40 图标清单由 SRC-01
// 单元与集成覆盖。
// ---------------------------------------------------------------------------

group('SRC-01 — unified file-type registry is the only source');
check('SRC-01', 'source, icons and mime delegate to the file_types registry', () => {
  for (const [file, needle] of [
    ['src/http/source.rs', 'crate::core::file_types::label_for_path(path)'],
    ['src/http/source.rs', 'crate::core::file_types::highlight_for_path(path)'],
    ['src/core/file_icons.rs', 'crate::core::file_types::icon_name(file_name)'],
    ['src/http/mime.rs', 'crate::core::file_types::is_text_ext(ext)'],
    ['src/http/mime.rs', 'crate::core::file_types::is_text_name(name)'],
  ]) {
    expect(read(file).includes(needle), `${file} 缺少 ${needle}`);
  }
});
check('SRC-01', 'legacy inline label/highlight/icon/text tables stay removed', () => {
  for (const [file, needle] of [
    ['src/http/source.rs', '"md" | "markdown" => "Markdown"'],
    ['src/http/source.rs', '"md" | "markdown" | "mdx" => "markdown"'],
    ['src/core/file_icons.rs', '"jsonc" | "json5" | "jsonl"'],
  ]) {
    expect(!read(file).includes(needle), `${file} 仍包含旧重复表 ${needle}`);
  }
  for (const file of rustSourceFiles()) {
    for (const needle of ['const TEXT_EXT:', 'const TEXT_NAMES:']) {
      expect(!read(file).includes(needle), `${file} 仍包含旧重复表 ${needle}`);
    }
  }
});

// ---------------------------------------------------------------------------
// BRW-08：150ms 悬停预热阈值由集成按真实时间边界验证并显式声明由本脚本固定；
// hover 能力门、指针离开取消与懒加载目录/默认全显示行为由 BRW-01/07/08 单元
// 与集成覆盖。
// ---------------------------------------------------------------------------

group('BRW-08 — hover preheat threshold');
includes('BRW-08', 'web/src/islands/nav/model.ts', [
  ['hover preheat delay is 150ms', 'export const HOVER_DELAY = 150;'],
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
  const search = read('src/http/search/mod.rs');
  for (const needle of [
    'pub const PROGRESS_EVERY_FILES: usize = 500;',
    'const STREAM_BUFFER: usize = 16;',
    'ndjson_response(rx)',
    'tx.is_closed()',
    '"kind": "line"',
    '"locate": hit.locate',
    '?raw=1#L',
  ]) {
    expect(search.includes(needle), `src/http/search/mod.rs 缺少 ${needle}`);
  }
  const ndjson = read('src/http/ndjson.rs');
  for (const needle of ['application/x-ndjson; charset=utf-8', 'Body::from_stream']) {
    expect(ndjson.includes(needle), `src/http/ndjson.rs 缺少 ${needle}`);
  }
  for (const removed of ['MAX_QUERY_CHARS', 'MAX_FILE_BYTES', 'MAX_LINES_PER_FILE', 'SNIPPET_CHARS', 'QueryTooLong', 'query_too_long']) {
    expect(!search.includes(removed), `src/http/search/mod.rs 仍包含已移除的搜索限制 ${removed}`);
  }
  const scan = read('src/http/search/scan.rs');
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
    expect(scan.includes(needle), `src/http/search/scan.rs 缺少 ${needle}`);
  }
  const snippet = read('src/http/search/snippet.rs');
  expect(snippet.includes('pub(crate) fn first_match'), 'src/http/search/snippet.rs 缺少完整显示行首命中 span 的 first_match');
  for (const removed of ['SNIPPET_CHARS', 'take_chars', '…']) {
    expect(!snippet.includes(removed), `src/http/search/snippet.rs 仍包含已移除的 240 字符片段逻辑 ${removed}`);
  }
  const text = read('src/http/search/text.rs');
  for (const needle of [
    'encoding::detect_prefix',
    'new_decoder_with_bom_removal',
    'decode_to_string',
    'CoderResult::InputEmpty',
    'drain_lines',
    'const READ_CHUNK: usize = encoding::DETECT_WINDOW;',
  ]) {
    expect(text.includes(needle), `src/http/search/text.rs 缺少分块流式读取标记 ${needle}`);
  }
  expect(text.includes('file.take(limit as u64).read_to_end(&mut buffer)'), 'src/http/search/text.rs 嗅探前缀读取必须保持有界');
  for (const removed of ['MAX_FILE_BYTES', 'read_bounded']) {
    expect(!text.includes(removed), `src/http/search/text.rs 仍包含整读/大小上限逻辑 ${removed}`);
  }
});
check('BRW-10', 'pagination, cursors, file/time budgets, query_too_long and the legacy all scope stay removed', () => {
  const files = {
    'src/http/search/mod.rs': read('src/http/search/mod.rs'),
    'src/http/search/query.rs': read('src/http/search/query.rs'),
    'src/http/search/scan.rs': read('src/http/search/scan.rs'),
    'src/http/search/text.rs': read('src/http/search/text.rs'),
    'src/http/search/snippet.rs': read('src/http/search/snippet.rs'),
  };
  let cursorModuleExists = true;
  try {
    read('src/http/search/cursor.rs');
  } catch {
    cursorModuleExists = false;
  }
  expect(!cursorModuleExists, 'src/http/search/cursor.rs 必须保持删除');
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
  const query = files['src/http/search/query.rs'];
  expect(query.includes('None => Ok(SearchScope::Name)'), '缺省 scope 必须是 name');
  expect(query.includes('"name" => Some(Self::Name)'), 'name scope 缺失');
  expect(query.includes('"content" => Some(Self::Content)'), 'content scope 缺失');
  expect(query.includes('InvalidScope => "invalid_scope"'), 'scope 错误码必须保持 invalid_scope');
  expect(!query.includes('query_too_long'), 'query_too_long 必须保持删除');
});
check('BRW-10', 'client searches only on explicit Enter/right-button submit with one shared draft; each tab keeps its own last page; tab switches never read or rewrite the draft', () => {
  const { text: client } = globalSearchCorpus();
  const css = read('web/src/styles/search.css');
  for (const removed of [
    'SEARCH_DEBOUNCE_MS',
    "addEventListener('input'",
    'window.setTimeout',
    'explicitSelection',
    'session.selected',
    'selectResultRow',
    'syncSelection',
    'aria-activedescendant',
    'lastSnapshot',
    'saveSnapshot',
    'view.selected',
    'restoreScope',
    'session.pages',
    'session.lastScope',
    'cached.query === query',
    'searchButton',
    'DATA_ATTRS.gsSearch',
    'data-gs-search',
  ]) {
    expect(!client.includes(removed), `web/src/global-search/** 仍包含旧状态/左侧图标残留 ${removed}`);
  }
  for (const needle of [
    'function submitSearch(',
    "shell.searchTextButton.addEventListener('click'",
    "shell.input.addEventListener('keydown'",
    "if (event.key !== 'Enter') return;",
    'startRequest(session, query);',
    'savedPages: {} as Partial<Record<SearchScope, SavedSearch>>',
    'lastScope: null as SearchScope | null',
    'persistForReopen(session);',
    'function persistForReopen(',
    'savedPages[session.scope] = saved;',
    'delete searchState.savedPages[session.scope];',
    "const scope: SearchScope = searchState.lastScope ?? 'name';",
    "shell.input.value = saved?.query ?? '';",
  ]) {
    expect(client.includes(needle), `web/src/global-search/** 缺少显式搜索/缓存入口 ${needle}`);
  }
  const sw = functionBody(client, 'switchScope');
  expect(sw.length > 0, 'switchScope missing');
  for (const needle of ['cancelRequest(session);', 'snapshotResults(session)', 'searchState.savedPages[previous] = saved;', 'const cached = searchState.savedPages[scope];', 'restoreSearch(session, cached);', 'renderEmpty(session.shell, scope);']) {
    expect(sw.includes(needle), `switchScope 必须中止当前搜索并按标签恢复各自结果：缺少 ${needle}`);
  }
  expect(!sw.includes('shell.input.value') && !sw.includes('cached.query'), 'switchScope 不得读取/改写共享输入框或按搜索词过滤缓存页');
  expect(!sw.includes('startRequest('), 'switchScope 不得自动发起搜索');
  const saved = read('web/src/global-search/saved.ts');
  const snapshot = functionBody(saved, 'snapshotResults');
  expect((snapshot.match(/return null/g) || []).length === 1 && !snapshot.includes("phase === 'interrupted'"), '流式中断也必须保留为该标签的页');
  expect(!snapshot.includes('session.lastScope'), '快照身份必须来自当前 scope，不得依赖 lastScope');
  const reopen = functionBody(client, 'persistForReopen');
  expect(reopen.includes('savedPages[session.scope] = saved;') && reopen.includes('searchState.lastScope = session.scope;'), 'persistForReopen 必须保存活跃页并记录最后停留的标签');
  expect(!reopen.includes('delete '), '关闭/重开不得清空另一标签页的结果页');
  const dom = read('web/src/contracts/dom.ts');
  expect(!dom.includes('data-gs-search') && dom.includes("gsSubmitText: 'data-gs-submit-text'"), '左侧图标按钮契约必须删除，右侧文字按钮契约保持');
  expect(client.includes('action primary gs-submit-text') && client.includes("searchTextButton.textContent = SEARCH_COPY.title") && client.includes('DATA_ATTRS.gsSubmitText'), 'global-search 缺少右侧可见「搜索」文字按钮');
  expect(client.includes("foot: 'Enter 搜索 · Esc 关闭'"), '键盘提示必须为 Enter 搜索 · Esc 关闭');
  expect(!client.includes('↑↓') && !client.includes('Enter 打开') && !client.includes('Enter 定位'), 'global-search 仍包含 ↑↓/Enter 打开提示');
  expect(client.includes('按 Enter 或点击搜索，'), '空态文案需说明按 Enter 或点击搜索');
  expect(!css.includes('.gs-submit {') && !css.includes('.gs-submit:focus-visible'), 'search.css 仍保留左侧磁镜按钮样式');
  expect(css.includes('.gs-field .gs-submit-text {'), 'search.css 缺少右侧「搜索」按钮样式');
});
check('BRW-10', 'client reads one NDJSON stream incrementally, appends below existing rows and disables scroll anchoring', () => {
  const { files: searchFiles, text: client } = globalSearchCorpus();
  const css = read('web/src/styles/search.css');
  for (const needle of ['response.body.getReader()', 'new TextDecoder()', 'parseSearchEvent(', 'appendStreamHit(', 'finishStream(']) {
    expect(client.includes(needle), `web/src/global-search/** 缺少增量流式读取 ${needle}`);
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
    expect(client.includes(needle), `web/src/global-search/** 缺少流式文案/解析/行布局 ${needle}`);
  }
  for (const file of searchFiles) {
    const source = read(file);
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
  const { text: client } = globalSearchCorpus();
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
    expect(client.includes(needle), `web/src/global-search/** 缺少窗口化/行高事实 ${needle}`);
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
  expect(!client.includes('SEARCH_INITIAL_LINES') && !client.includes('pendingLines') && !client.includes('linesCapped'), 'global-search 仍包含展开/200 行残留');
  expect(!client.includes('展开全部') && !client.includes('收起') && !client.includes('仅显示前'), 'global-search 仍包含展开/200 行文案');
  expect(!client.includes('gs-group') && !client.includes('data-gs-expand'), 'global-search 仍包含文件组/展开 DOM');
  expect(client.includes("row.setAttribute('title', dir ?"), '名称行必须带完整路径 title（长文件名省略时仍可查看）');
  expect(!client.includes('maxlength'), '搜索输入框不得再限制查询长度（maxlength）');
  // Both scopes restore from data snapshots (windowed DOM cannot rebuild innerHTML).
  expect(client.includes('rows:') && client.includes('items:') && client.includes('scrollTop:') && client.includes('phase'), 'global-search 缺少数据快照（rows/items/scrollTop/phase）');
  expect(!/\.innerHTML\s*=/.test(client), '搜索记录/行渲染不得依赖 innerHTML 赋值（窗口化 DOM 由数据快照重建）');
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
  const { text: client } = globalSearchCorpus();
  const enter = functionBody(client, 'onInputKeydown');
  expect(enter.length > 0, 'onInputKeydown missing');
  expect(enter.includes("if (event.key !== 'Enter') return;"), '输入框只处理 Enter');
  expect(enter.includes('startRequest(session, query);'), 'Enter 必须触发搜索');
  expect(!enter.includes('ArrowDown') && !enter.includes('ArrowUp') && !enter.includes('option.click()'), '输入框不得再用 ↑/↓ 选中或用 Enter 打开行');
  expect(!client.includes('explicitSelection') && !client.includes('syncSelection') && !client.includes('option.click()'), 'global-search 仍包含键盘选中/Enter 打开逻辑');
  expect(client.includes('function submitSearch(') && !client.includes('shell.searchButton') && client.includes("shell.searchTextButton.addEventListener('click'"), 'Enter 与右侧「搜索」按钮必须共用 submitSearch，左侧搜索图标已删除');
  expect(!client.match(/selected:\s*view/), '记录不得再保存/恢复选中行');
  const restore = functionBody(client, 'restoreSearch');
  expect(restore.length > 0 && !restore.includes('selected'), 'restoreSearch 不得恢复选中行');
});

// ---------------------------------------------------------------------------
// EXP-02：PNG 缩放、等待/完成锁定与文件名安全由 EXP-02 集成与导出纯函数行为
// 断言覆盖；这里只固定不可在集成中观测的 120000000px² 面积上限与 500ms 完成
// 锁，以及打印分页回退规则（打印禁止拆块/@page 边距）。
// ---------------------------------------------------------------------------

group('EXP-02 — PNG export limits, timers and print break rules');
check('EXP-02', 'PNG export limits are MAX_SIDE 16000, MAX_AREA 120000000 and MAX_SCALE 2', () => {
  const limits = read('web/src/islands/export/base.ts');
  for (const needle of [
    'export const MAX_SIDE = 16000;',
    'export const MAX_AREA = 120_000_000;',
    'export const MAX_SCALE = 2;',
  ]) {
    expect(limits.includes(needle), `export/base.ts 缺少 ${needle}`);
  }
});
includes('EXP-02', 'web/src/islands/export/render.ts', [
  ['done lock is 500ms', 'const DONE_MS = 500;'],
]);
check('EXP-02', 'export progress timing and detail bounds keep their shared constants', () => {
  const progress = read('web/src/islands/export/progress.ts');
  for (const needle of [
    'export const PROGRESS_MIN_INTERVAL_MS = 80;',
    'export const PROGRESS_DETAIL_MAX_CHARS = 72;',
  ]) {
    expect(progress.includes(needle), `export/progress.ts 缺少跨层进度常量 ${needle}`);
  }
});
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
  for (const file of ['web/src/islands/export/code-blocks.ts', 'web/src/islands/export/resources.ts']) {
    const source = read(file);
    expect(source.includes('HIGHLIGHT_SKIP_CHARS'), `${file} 未使用 HIGHLIGHT_SKIP_CHARS`);
    expect(!source.includes('256 * 1024'), `${file} 仍保留私有 256K 副本`);
  }
});
check('EXP-03', 'export embeds Roboto normal/italic/mono fonts without icon fonts', () => {
  const embed = read('web/src/islands/export/fonts.ts');
  for (const needle of [
    "loadExportFontData('roboto-latin-wght-normal.woff2')",
    "loadExportFontData('roboto-latin-wght-italic.woff2')",
    "loadExportFontData('roboto-mono-latin-wght-normal.woff2')",
  ]) {
    expect(embed.includes(needle), `export/fonts.ts 缺少 ${needle}`);
  }
  for (const file of ['web/src/islands/export/fonts.ts', 'web/src/islands/export/standalone.ts']) {
    expect(!read(file).includes('material-symbols'), `${file} 不应嵌入图标字体`);
  }
});
check('EXP-03', 'single-file export and offline package share one copy-feedback runtime source', () => {
  const shared = read('web/src/contracts/export-copy-runtime.txt');
  const runtime = read('web/src/islands/export/runtime.ts');
  const template = read('src/domain/offline/template.rs');
  expect(shared.includes('function setState(button, state)'), 'shared runtime asset lost setState');
  expect(shared.includes('__MIRADOR_COPY_FEEDBACK_MS__'), 'shared runtime must keep the timer placeholder');
  expect(shared.includes('__MIRADOR_HIGHLIGHT_SKIP_CHARS__') === false, 'highlight skip belongs to the offline UI fragment');
  expect(runtime.includes("contracts/export-copy-runtime.txt"), 'runtime.ts must import the shared runtime asset');
  expect(!runtime.includes('function setState(button, state)'), 'runtime.ts must not duplicate the shared copy feedback runtime');
  expect(template.includes('/web/src/contracts/export-copy-runtime.txt'), 'offline template must include the shared runtime asset');
  expect(!template.includes('function setState(button, state)'), 'offline template must not duplicate the shared copy feedback runtime');
});

// ---------------------------------------------------------------------------
// EXP-04：递归导出、链接分类、确认弹窗/分组/复制反馈的可见行为与文案由 EXP-04
// 集成覆盖；这里只固定客户端递归请求所用的内部标记（raw/download/view/__mirador
// 与 __mirador=export），它与服务端内部查询标记和 file_service 导出入口对齐。
// ---------------------------------------------------------------------------

group('EXP-04 — recursive export markers stay aligned with server internal markers');
check('EXP-04', 'internal doc query markers stay raw/download/view/__mirador', () => {
  const rules = JSON.parse(read('web/src/contracts/export-rules.json'));
  expect(rules.queryMarkers.internal === '__mirador', 'export-rules.json queryMarkers.internal 必须是 __mirador');
  for (const marker of ['raw', 'download', 'view']) {
    expect(rules.queryMarkers.reserved.includes(marker), `export-rules.json reserved 缺少 ${marker}`);
  }
  expect(rules.queryMarkers.values.includes('export'), 'export-rules.json values 缺少 export');
  const links = read('web/src/islands/export/links.ts');
  for (const needle of ['INTERNAL_QUERY', 'RESERVED_QUERY_MARKERS', 'isInternalDocQuery']) {
    expect(links.includes(needle), `export/links.ts 缺少 ${needle}`);
  }
});
check('EXP-04', 'linked markdown requests carry the __mirador=export marker', () => {
  const docs = read('web/src/islands/export/docs.ts');
  expect(
    docs.includes("link.kind === 'markdown' && !requestUrl.searchParams.has('__mirador')"),
    'export/docs.ts 缺少 linked markdown 的 __mirador 检查',
  );
  expect(
    docs.includes("requestUrl.searchParams.set('__mirador', 'export')"),
    'export/docs.ts 缺少 __mirador=export 标记',
  );
});

// ---------------------------------------------------------------------------
// EXP-05：token 池单次/绑定/8 条上限/总量预算与离线包共享池由 BRW-05 单元与集成
// 覆盖；这里固定 600s TTL 与 8 条池上限两个真实常量。
// ---------------------------------------------------------------------------

group('EXP-05 — offline/zip token pool constants');
includes('EXP-05', 'src/http/state.rs', [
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
includes('MED-02', 'web/src/shell/app-shell/page.ts', [
  ['error page fallback manifest comes from the server shell', 'islands: contract.islands'],
]);
check('MED-02', 'error page fallback keeps no local island list', () => {
  for (const file of sourceFilesUnder('web/src/shell', /\.(ts|tsx)$/)) {
    expect(!read(file).includes('ERROR_PAGE_ISLANDS'), `${file} 仍包含本地错误页岛清单`);
  }
});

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
includes('UI-10', 'web/src/shell/app-shell/page.ts', [
  ['error page fallback consumes the server error contract', 'errorPageContract()'],
]);
check('UI-10', 'app shell keeps no duplicate singleton list or private mount loop', () => {
  for (const file of sourceFilesUnder('web/src/shell', /\.(ts|tsx)$/)) {
    const shell = read(file);
    expect(!shell.includes('SINGLETON_ISLANDS'), `${file} 不应再复制单例清单`);
    expect(!shell.includes('function setupPageIslands'), `${file} 不应再保留私有挂载循环`);
  }
});
check('UI-10', 'archive island selection derives from the explicit page flag', () => {
  const page = read('src/http/page/mod.rs');
  expect(page.includes('if page.archive_unlock {'), 'http/page/mod.rs 缺少显式 archive_unlock 分支');
  expect(!page.includes('page.body.contains("data-archive-unlock=\\"1\\"")'), 'http/page/mod.rs 不应扫描 body 标记决定 archive 岛');
});

// ---------------------------------------------------------------------------
// PLG-04：插件卡片/开关/依赖/分组/诊断的渲染与浏览器行为由 PLG-04 集成与设置页
// 单元覆盖（含核心锁定、缺少依赖、配置中已关闭、初始化失败等文案）。这里只保留
// 跨配置/帮助稳定的 prettier 插件 id，以及集成未直接覆盖的两条用户可见帮助文案。
// ---------------------------------------------------------------------------

group('PLG-04 — stable plugin ids and uncovered plugin help copy');
check('PLG-04', 'built-in prettier plugin ids are stable switch keys', () => {
  const source = read('src/domain/plugins/format/mod.rs');
  for (const id of ['id: "format-prettier"', 'id: "format-prettier-java"']) {
    expect(source.includes(id), `plugins/format/mod.rs 缺少 ${id}`);
  }
});
includes('PLG-04', 'src/http/settings_help.rs', [
  ['system formatter help explains missing executable does not apply', '找不到可执行文件时不生效'],
]);
includes('PLG-04', 'src/http/settings_ui/plugins.rs', [
  ['undeclared capability dependency copy', '未声明的能力'],
]);

// ---------------------------------------------------------------------------
// PLG-06：data-format-* 协议、格式化事件、视图类与 500/5000/256K 分块阈值由
// PLG-06 集成（含真实大文件）观测；这里只固定集成只能近似观测的 180ms 浮层延迟。
// ---------------------------------------------------------------------------

group('PLG-06 — format overlay delay');
includes('PLG-06', 'web/src/islands/source/format-controller.ts', [
  ['format overlay delay is 180ms', 'const FORMAT_OVERLAY_DELAY = 180;'],
]);

// ---------------------------------------------------------------------------
// PLG-07：路由/方法/标记、请求响应字段与客户端请求由 PLG-07 HTTP/浏览器集成
// 覆盖；这里固定 33 MiB 请求体与 32 MiB 内容硬上限，防止资源上限静默放宽。
// ---------------------------------------------------------------------------

group('PLG-07 — /_format upload limits');
check('PLG-07', 'format upload limits are 33 MiB body and 32 MiB content', () => {
  const source = read('src/http/format_route.rs');
  expect(source.includes('33 * 1024 * 1024'), 'format_route.rs 缺少 33 MiB 请求体上限');
  expect(source.includes('32 * 1024 * 1024u64'), 'format_route.rs 缺少 32 MiB 内容硬上限');
});

// ---------------------------------------------------------------------------
// PLG-08：Worker 入口/WASM 复制、嵌入资产与主 origin 暴露矩阵由 PLG-08 集成
// （主源 200、设置源 404、MIME）与 delivery/build 单元覆盖；这里固定构建配置、
// 嵌入常量、CSP（同源 Worker + nonce-only 脚本 + 无 blob）、超时与缺失 Worker 文案。
// ---------------------------------------------------------------------------

group('PLG-08 — worker build entries, embedded assets, CSP and unavailable copy');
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
  const assets = read('src/core/assets.rs');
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
    expect(assets.includes(needle), `src/core/assets.rs 缺少 ${needle}`);
  }
});
includes('PLG-08', 'src/http/security.rs', [
  ['CSP allows same-origin workers', "worker-src 'self'"],
  ['CSP keeps nonce-only scripts', "script-src 'nonce-{nonce}'"],
  ['CSP keeps connect-src same-origin', "connect-src 'self'"],
]);
excludes('PLG-08', 'src/http/security.rs', [
  ['CSP does not allow blob workers', "worker-src 'self' blob:"],
  ['CSP does not allow blob-only workers', "worker-src blob:"],
]);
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
// PLG-09：格式化器选择/回退/失败恢复（无内容门禁）由 PLG-09 的 Node 纯函数
// 行为矩阵（`_format-09-pure.mjs`）与浏览器集成覆盖；外部格式化器优先、
// 内置 Prettier 兜底的顺序由插件单元与集成覆盖，本脚本不锁定 family switch
// 字面量，故无 PLG-09 契约组。
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// SET-06：全局保存的格式化器身份探测预算（行为测试不等待真实 5 秒）
// ---------------------------------------------------------------------------

group('SET-06 — formatter identity probe budget');
includes('SET-06', 'src/domain/plugin/identity.rs', [
  ['formatter probe budget is 5 seconds per field', 'const PROBE_BUDGET: Duration = Duration::from_secs(5);'],
]);

// ---------------------------------------------------------------------------
// PLG-10：CLI flag/默认值、设置字段映射、表单字段与上传工具目录由 runtime/
// settings/plugins 单元与 SET/PLG-10 集成覆盖；保留三条共享配置所有权边界：
// 运行单元设置不携带上传上限、`--from` 与 settings-link 不复制 plugins.toml。
// ---------------------------------------------------------------------------

group('PLG-10 — shared-config ownership boundaries');
check('PLG-10', 'run-unit settings never carry format_max_upload_bytes', () => {
  for (const file of [
    'src/domain/settings/mod.rs',
    'src/domain/settings/merge.rs',
    'src/domain/settings/input.rs',
    'src/domain/settings/store.rs',
  ]) {
    expect(!read(file).includes('format_max_upload_bytes'), `${file} 仍携带上传上限字段 format_max_upload_bytes`);
  }
});
excludes('PLG-10', 'src/main.rs', [
  ['--from never copies the shared plugins.toml', 'plugins.toml'],
]);
excludes('PLG-10', 'src/runtime/settings_link.rs', [
  ['settings-link never copies the shared plugins.toml', 'plugins.toml'],
]);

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
