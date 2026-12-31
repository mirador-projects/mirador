#!/usr/bin/env node
// 构建本地架构关系库：architecture.db + ARCHITECTURE_INDEX.md + features.jsonl。
// 关系来源：feature-taxonomy + 规范 frontmatter + 集成模块导出的 features + 两份 SCIP 索引（Rust/TS）。
// 运行：node tools/arch-index/build.mjs（可复现流程见 tools/arch-index/README.md）
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { featurePaths } from '../../tests/support/layout.mjs';

process.on('warning', () => {});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(ROOT, '.cocoindex_code/architecture');
mkdirSync(OUT, { recursive: true });
const DB_PATH = join(OUT, 'architecture.db');
const TMP_DB = `${DB_PATH}.tmp`;
const SCIP_RUST = join(ROOT, '.cocoindex_code/rust.scip');
const SCIP_WEB = join(ROOT, '.cocoindex_code/web.scip');
const SCIP_BIN = process.env.SCIP_BIN || [join(homedir(), '.cache/scip-cli/bin/scip'), 'scip'].find((p) => p === 'scip' || existsSync(p));
const warnings = [];
const rel = (p) => relative(ROOT, p).split(sep).join('/');
const readText = (p) => (existsSync(join(ROOT, p)) ? readFileSync(join(ROOT, p), 'utf8') : null);

function parseFrontmatter(text) {
  if (!text) return {};
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*?)\s*$/);
    if (kv) out[kv[1]] = kv[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}
function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) { if (!['node_modules', '.git', 'target', 'dist'].includes(name)) walkFiles(full, out); }
    else out.push(full);
  }
  return out;
}
const AREA_RULES = [
  ['src/server', 'rust-server'], ['src/plugin', 'rust-plugin'], ['src/plugins', 'rust-plugin'],
  ['src', 'rust-core'], ['web/src/styles', 'frontend-styles'], ['web/src/islands', 'frontend-islands'],
  ['web/src/shell', 'frontend-shell'], ['web/src/ui', 'frontend-ui'], ['web/src/format', 'frontend-format'],
  ['web/src', 'frontend-core'], ['web', 'frontend-build'], ['docs/features', 'specs'],
  ['docs/architecture.md', 'architecture-doc'], ['docs/testing', 'testing-docs'], ['docs', 'docs'],
  ['tests/unit', 'rust-tests'], ['tests/integration', 'integration-tests'], ['tests/fixtures', 'fixtures'],
  ['tests/support', 'test-support'], ['tests', 'tests'], ['scripts', 'scripts'], ['tools', 'tools'],
];
function areaOf(path) {
  for (const [prefix, area] of AREA_RULES) if (path === prefix || path.startsWith(prefix + '/')) return area;
  return path.includes('/') ? path.split('/')[0] : 'root';
}
function fileLanguage(path) {
  const ext = path.split('.').pop();
  return ({ rs: 'rust', ts: 'typescript', tsx: 'tsx', css: 'css', mjs: 'javascript', js: 'javascript', cjs: 'javascript', json: 'json', md: 'markdown', toml: 'toml', sh: 'bash', py: 'python', html: 'html' })[ext] || ext;
}
function fileLines(path) {
  try { return readFileSync(join(ROOT, path), 'utf8').split(/\n/).length; } catch { return 0; }
}
function unitSourceFor(entry, category, subcategory) {
  const m = entry && entry.match(/^tests\/unit_([A-Za-z0-9_]+)\.rs$/);
  return m ? `tests/unit/${m[1]}/${subcategory}.rs` : `tests/unit/${category}/${subcategory}.rs`;
}

// ---------- features ----------
const taxonomy = JSON.parse(readFileSync(join(ROOT, 'tests/feature-taxonomy.json'), 'utf8'));
const integrationIds = new Map();
for (const category of taxonomy.categories) for (const subcategory of category.subcategories) {
  const integration = `tests/integration/${category.slug}/${subcategory.slug}.mjs`;
  try {
    const mod = await import(pathToFileURL(join(ROOT, integration)).href);
    integrationIds.set(integration, new Set((mod.features || []).map((f) => f.id)));
  } catch (e) { warnings.push(`import ${integration}: ${String(e.message || e)}`); }
}
const features = [];
const artifacts = [];
const featureMentions = [];
for (const category of taxonomy.categories) for (const subcategory of category.subcategories) for (const feature of subcategory.features) {
  const paths = featurePaths({ category: category.slug, subcategory: subcategory.slug, id: feature.id });
  const specText = readText(paths.spec);
  const fm = parseFrontmatter(specText);
  const unitParts = (fm.unit || '').split('::');
  const unitEntry = unitParts[0] || '';
  const unitModule = unitParts.slice(2).join('::');
  const unitSource = unitSourceFor(unitEntry, category.slug, subcategory.slug);
  const fixtureReadme = `${paths.fixture}/README.md`;
  const fixtureRoot = `${paths.fixture}/root`;
  const fixtureRootFiles = walkFiles(join(ROOT, fixtureRoot)).length;
  const ids = integrationIds.get(paths.integration);
  if (!specText) warnings.push(`${feature.id}: 规范缺失 ${paths.spec}`);
  if (fm.fixture !== paths.fixture) warnings.push(`${feature.id}: frontmatter fixture 不符`);
  if (fm.integration !== paths.integration) warnings.push(`${feature.id}: frontmatter integration 不符`);
  if (!existsSync(join(ROOT, fixtureReadme))) warnings.push(`${feature.id}: 夹具 README 缺失`);
  if (!existsSync(join(ROOT, fixtureRoot))) warnings.push(`${feature.id}: 夹具 root 缺失`);
  if (!existsSync(join(ROOT, unitSource))) warnings.push(`${feature.id}: 单元文件缺失 ${unitSource}`);
  if (ids && !ids.has(feature.id)) warnings.push(`${feature.id}: 集成模块 features 未包含该 ID`);
  if (!ids) warnings.push(`${feature.id}: 集成模块无法读取 ${paths.integration}`);
  features.push({ id: feature.id, title: feature.title, category: category.slug, categoryTitle: category.title, subcategory: subcategory.slug, subcategoryTitle: subcategory.title, spec: paths.spec, specLines: specText ? specText.split(/\n/).length : 0, fixture: paths.fixture, fixtureReadme, fixtureRoot, fixtureRootFiles, unitEntry, unitModule, unitSource, integration: paths.integration });
  if (specText) {
    const seen = new Set();
    for (const m of specText.matchAll(/(?:^|[^A-Za-z0-9_/-])((?:src|web\/src|tests|docs|scripts|tools)\/[A-Za-z0-9_./*-]+\.(?:rs|ts|tsx|css|mjs|js|md|toml|json))/g)) {
      const path = m[1].replace(/[.,;:)]+$/, '');
      if (!seen.has(path)) { seen.add(path); featureMentions.push({ featureId: feature.id, path }); }
    }
  }
  for (const [kind, path, isDir] of [['spec', paths.spec, false], ['fixture_readme', fixtureReadme, false], ['fixture_root', fixtureRoot, true], ['unit_source', unitSource, false], ['integration', paths.integration, false]]) {
    artifacts.push({ featureId: feature.id, kind, path, isDir: isDir ? 1 : 0, exists: existsSync(join(ROOT, path)) ? 1 : 0 });
  }
}

// ---------- file inventory ----------
const files = new Map();
function addFile(path, language) {
  if (files.has(path)) return;
  const full = join(ROOT, path);
  if (!existsSync(full) || statSync(full).isDirectory()) return;
  files.set(path, { path, language: language || fileLanguage(path), area: areaOf(path), lines: fileLines(path), bytes: statSync(full).size });
}
const gitOut = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }).toString('utf8');
const SKIP_RE = [/^docs\/testing\/(evidence|reports)\//, /^tests\/fixtures\/.*\/root\//, /^assets\//, /^format-tools\//, /^examples\//, /^CHANGELOG\.md$/, /^THIRD-PARTY-NOTICES\.md$/, /^target\//, /^web\/node_modules\//, /^web\/dist\//];
const INCLUDE_EXT = new Set(['rs', 'ts', 'tsx', 'css', 'js', 'mjs', 'cjs', 'json', 'md', 'mdx', 'toml', 'sh', 'py', 'html', 'htm', 'yml', 'yaml']);
for (const path of gitOut.split('\0').filter(Boolean)) {
  if (SKIP_RE.some((re) => re.test(path))) continue;
  if (path.startsWith('.')) continue;
  if (!INCLUDE_EXT.has(path.split('.').pop())) continue;
  addFile(path);
}

// ---------- SCIP symbols/refs/edges ----------
function readScip(path, prefix, label) {
  if (!existsSync(path)) { warnings.push(`SCIP 缺失: ${rel(path)}`); return []; }
  let raw;
  try { raw = execFileSync(SCIP_BIN, ['print', '--json', path], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 }).toString('utf8'); }
  catch (e) { warnings.push(`SCIP print 失败 ${label}: ${String(e.message || e).slice(0, 200)}`); return []; }
  const data = JSON.parse(raw);
  return (data.documents || []).map((doc) => ({ ...doc, relative_path: prefix ? `${prefix}/${doc.relative_path}` : doc.relative_path, indexLabel: label }));
}
const scipDocs = [
  ...readScip(SCIP_RUST, '', 'rust'),
  ...readScip(SCIP_WEB, 'web', 'ts'),
];
for (const doc of scipDocs) addFile(doc.relative_path, doc.language);

function docText(sym) {
  if (sym.signature_documentation?.text) return sym.signature_documentation.text;
  if (Array.isArray(sym.documentation)) return sym.documentation.join('\n');
  if (typeof sym.documentation === 'string') return sym.documentation;
  return '';
}
function cleanDoc(text) { return String(text || '').replace(/^```[a-zA-Z0-9]*\n?/, '').replace(/```$/,'').trim(); }
function firstLine(text) { return String(text || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || ''; }
// SCIP 的 `local N` 是文档内作用域符号，跨文件不可比较；不进入全局符号/引用/依赖边。
function isLocalSymbol(sym) { return typeof sym === 'string' && sym.startsWith('local '); }
function deriveName(symbol, meta) {
  const text = cleanDoc(docText(meta || {}));
  let m = text.match(/^(?:\(property\)|\(method\)|\(constructor\)|\(function\))?\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:type|interface|class|enum|function|const|let|var|namespace|module|trait|struct|fn|impl|union|alias)\s+([A-Za-z0-9_$]+)/);
  if (m) return m[1];
  m = text.match(/^\(property\)\s*([A-Za-z0-9_$]+)/); if (m) return m[1];
  m = text.match(/^\(method\)\s*([A-Za-z0-9_$]+)/); if (m) return m[1];
  if (meta?.display_name) return meta.display_name;
  const s = symbol.replace(/\/$/, '');
  const parts = s.split('/');
  let last = parts[parts.length - 1] || symbol;
  last = last.replace(/[#.()]+$/g, '');
  const seg = last.split(/[#.]/).filter(Boolean).pop() || last;
  return seg.replace(/[`$]/g, '').trim() || symbol;
}
const symbolMap = new Map(); // symbol -> {symbol,name,kind,signature,file,line,refs,lang}
const refRows = [];
const edgeMap = new Map();
for (const doc of scipDocs) {
  const metaBySymbol = new Map();
  for (const s of doc.symbols || []) { if (!isLocalSymbol(s.symbol)) metaBySymbol.set(s.symbol, s); }
  const defLine = new Map();
  for (const o of doc.occurrences || []) if (!isLocalSymbol(o.symbol) && ((o.symbol_roles || 0) & 1)) { if (!defLine.has(o.symbol)) defLine.set(o.symbol, (o.range?.[0] ?? 0) + 1); }
  for (const o of doc.occurrences || []) {
    if (isLocalSymbol(o.symbol)) continue;
    const roles = o.symbol_roles || 0;
    if (!(roles & 1)) continue;
    if (symbolMap.has(o.symbol)) continue;
    const meta = metaBySymbol.get(o.symbol) || {};
    symbolMap.set(o.symbol, { symbol: o.symbol, name: deriveName(o.symbol, meta), kind: meta.kind ?? null, signature: firstLine(cleanDoc(docText(meta))).slice(0, 180), file: doc.relative_path, line: defLine.get(o.symbol) || 1, lang: doc.language || doc.indexLabel });
  }
  for (const [sym, meta] of metaBySymbol) {
    if (symbolMap.has(sym)) continue;
    symbolMap.set(sym, { symbol: sym, name: deriveName(sym, meta), kind: meta.kind ?? null, signature: firstLine(cleanDoc(docText(meta))).slice(0, 180), file: doc.relative_path, line: defLine.get(sym) || 1, lang: doc.language || doc.indexLabel });
  }
}
const defFileBySymbol = new Map(); for (const [sym, s] of symbolMap) defFileBySymbol.set(sym, s.file);
for (const doc of scipDocs) {
  for (const o of doc.occurrences || []) {
    if (isLocalSymbol(o.symbol)) continue;
    const roles = o.symbol_roles || 0;
    if (roles & 1) continue;
    const target = defFileBySymbol.get(o.symbol);
    const line = (o.range?.[0] ?? 0) + 1;
    if (!target) continue;
    refRows.push({ symbol: o.symbol, file: doc.relative_path, line, enclosingLine: o.enclosing_range?.[0] != null ? o.enclosing_range[0] + 1 : null });
    if (target !== doc.relative_path) {
      const key = `${doc.relative_path}\0${target}`;
      edgeMap.set(key, (edgeMap.get(key) || 0) + 1);
    }
  }
}
const refCount = new Map(); for (const r of refRows) refCount.set(r.symbol, (refCount.get(r.symbol) || 0) + 1);

// ---------- write DB ----------
for (const f of [TMP_DB, `${TMP_DB}-wal`, `${TMP_DB}-shm`]) if (existsSync(f)) rmSync(f);
const db = new DatabaseSync(TMP_DB);
db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;');
db.exec(`
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE features(id TEXT PRIMARY KEY, title TEXT, category TEXT, category_title TEXT, subcategory TEXT, subcategory_title TEXT, spec TEXT, spec_lines INTEGER, fixture TEXT, fixture_readme TEXT, fixture_root TEXT, fixture_root_files INTEGER, unit_entry TEXT, unit_module TEXT, unit_source TEXT, integration TEXT);
CREATE TABLE artifacts(feature_id TEXT, kind TEXT, path TEXT, is_dir INTEGER, exists_flag INTEGER, PRIMARY KEY(feature_id, kind));
CREATE TABLE files(path TEXT PRIMARY KEY, language TEXT, area TEXT, lines INTEGER, bytes INTEGER);
CREATE TABLE symbols(symbol TEXT PRIMARY KEY, name TEXT, kind INTEGER, signature TEXT, file TEXT, line INTEGER, lang TEXT, refs INTEGER);
CREATE TABLE refs(symbol TEXT, file TEXT, line INTEGER, enclosing_line INTEGER);
CREATE TABLE file_edges(src TEXT, dst TEXT, refs INTEGER, PRIMARY KEY(src, dst));
CREATE TABLE feature_mentions(feature_id TEXT, path TEXT, PRIMARY KEY(feature_id, path));
CREATE INDEX idx_symbols_name ON symbols(name);
CREATE INDEX idx_symbols_file ON symbols(file);
CREATE INDEX idx_refs_symbol ON refs(symbol);
CREATE INDEX idx_refs_file ON refs(file);
CREATE INDEX idx_edges_src ON file_edges(src);
CREATE INDEX idx_edges_dst ON file_edges(dst);
CREATE INDEX idx_artifacts_path ON artifacts(path);
CREATE INDEX idx_mentions_path ON feature_mentions(path);
`);
db.exec('BEGIN');
const insMeta = db.prepare('INSERT INTO meta VALUES (?, ?)');
insMeta.run('generated_at', new Date().toISOString());
insMeta.run('repo_root', ROOT);
insMeta.run('scip_rust', existsSync(SCIP_RUST) ? rel(SCIP_RUST) : 'missing');
insMeta.run('scip_web', existsSync(SCIP_WEB) ? rel(SCIP_WEB) : 'missing');
insMeta.run('cocoindex_config', '.cocoindex_code/settings.yml');
insMeta.run('cocoindex_db', '.cocoindex_code/target_sqlite.db');
const insFeat = db.prepare('INSERT INTO features VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
for (const f of features) insFeat.run(f.id, f.title, f.category, f.categoryTitle, f.subcategory, f.subcategoryTitle, f.spec, f.specLines, f.fixture, f.fixtureReadme, f.fixtureRoot, f.fixtureRootFiles, f.unitEntry, f.unitModule, f.unitSource, f.integration);
const insArt = db.prepare('INSERT INTO artifacts VALUES (?,?,?,?,?)');
for (const a of artifacts) insArt.run(a.featureId, a.kind, a.path, a.isDir, a.exists);
const insFile = db.prepare('INSERT OR REPLACE INTO files VALUES (?,?,?,?,?)');
for (const f of files.values()) insFile.run(f.path, f.language, f.area, f.lines, f.bytes);
const insSym = db.prepare('INSERT INTO symbols VALUES (?,?,?,?,?,?,?,?)');
for (const s of symbolMap.values()) insSym.run(s.symbol, s.name, s.kind, s.signature, s.file, s.line, s.lang, refCount.get(s.symbol) || 0);
const insRef = db.prepare('INSERT INTO refs VALUES (?,?,?,?)');
for (const r of refRows) insRef.run(r.symbol, r.file, r.line, r.enclosingLine);
const insEdge = db.prepare('INSERT INTO file_edges VALUES (?,?,?)');
for (const [key, n] of edgeMap) { const [src, dst] = key.split('\0'); insEdge.run(src, dst, n); }
const insMention = db.prepare('INSERT OR IGNORE INTO feature_mentions VALUES (?,?)');
for (const m of featureMentions) insMention.run(m.featureId, m.path);
const warningsJson = JSON.stringify(warnings);
insMeta.run('warnings', warningsJson);
db.exec('COMMIT');
db.close();
if (existsSync(DB_PATH)) rmSync(DB_PATH);
renameSync(TMP_DB, DB_PATH);

// ---------- features.jsonl ----------
writeFileSync(join(OUT, 'features.jsonl'), features.map((f) => JSON.stringify(f)).join('\n') + '\n');

// ---------- ARCHITECTURE_INDEX.md (AI entry point) ----------
const count = (q) => { const d = new DatabaseSync(DB_PATH, { readOnly: true }); const v = d.prepare(q).get(); d.close(); return v ? Object.values(v)[0] : 0; };
const featureRows = features.length;
const areaCounts = new Map(); for (const f of files.values()) { const a = areaCounts.get(f.area) || { files: 0, lines: 0 }; a.files++; a.lines += f.lines; areaCounts.set(f.area, a); }
const topAreas = [...areaCounts.entries()].sort((a, b) => b[1].lines - a[1].lines).slice(0, 14);
const refsCount = refRows.length, symCount = symbolMap.size, edgeCount = edgeMap.size;
const idx = [];
idx.push('# 架构索引地图（AI 入口）');
idx.push('');
idx.push('> 本地持久化、自动生成；入口文件短小，完整关系在 SQLite：`.cocoindex_code/architecture/architecture.db`。');
idx.push('> 刷新：`node tools/arch-index/build.mjs`（约 2–5s；需已有 `.cocoindex_code/{rust,web}.scip`）。复现/换机见 `tools/arch-index/README.md`。');
idx.push('');
idx.push(`生成时间：${new Date().toISOString()}；功能点 ${featureRows}；符号 ${symCount}；引用 ${refsCount}；文件引用边 ${edgeCount}；警告 ${warnings.length}。`);
idx.push('');
idx.push('## 三层索引（各司其职）');
idx.push('');
idx.push('| 层 | 存放位置 | 做什么 | 刷新 |');
idx.push('|---|---|---|---|');
idx.push('| CocoIndex（语义） | `.cocoindex_code/settings.yml` + `target_sqlite.db` | 英文/代码关键词 → **生产代码候选**（`src/`、`web/src/`、`build.rs`、`web/build.mjs`、`scripts/`、`tools/`；不含文档/测试/夹具） | `ccc index`（增量，秒级） |');
idx.push('| SCIP（精确符号） | `.cocoindex_code/rust.scip`（rust-analyzer）+ `.cocoindex_code/web.scip`（scip-typescript） | 定义/引用/实现/文件依赖；合并进 `architecture.db` | 见下 |');
idx.push('| 功能关系（确定性） | `.cocoindex_code/architecture/architecture.db`（`features`/`artifacts`/`features.jsonl`） | 功能点 ↔ 规范/夹具/单元/集成；来源 taxonomy + frontmatter + 集成模块导出 | `node tools/arch-index/build.mjs` |');
idx.push('');
idx.push('## 覆盖与边界（先看这里）');
idx.push('');
idx.push('- CocoIndex 范围：**只索引生产/工具代码**（`src/**/*.rs`、`build.rs`、`web/src/**/*.{ts,tsx,css}`、`web/build.mjs`、`scripts/**`、`tools/**/*.{mjs,py,sh}`）；**不含** `docs/`、`tests/`、`**/*.md`、夹具 README、JSON/TOML/YAML。当前 embedding 为英文模型，查询用英文/代码关键词（中文查询不可用）。');
idx.push('- SCIP 覆盖：Rust（含单元测试目标，rust-analyzer）与 `web/` TS/TSX（scip-typescript）。CSS/HTML/Markdown/JSON 无符号图；`tests/integration/*.mjs` 不在 SCIP 中，靠功能关系表关联。');
idx.push('- 夹具 `root/` 数据、夹具 README、规范与测试均不进语义索引；通过 `artifacts` 关系按 ID 定位路径后直接读取；文档/测试文本用 `rg`，功能/测试映射用 `query.mjs feature|impact`。');
idx.push('- 静态分析对宏/动态分发/运行时注册有边界；Rust SCIP 生成时 rust-analyzer 会打印部分匿名定义告警但退出码 0；关键符号用 `query.mjs symbol` 或源码核对。');
idx.push('- 符号定义/引用来自本地 SCIP；文件引用边仅统计“本地定义符号”的跨文件引用，不包含外部 crate/std 引用与动态调用。');
idx.push('');
idx.push('## 怎么查（AI 用）');
idx.push('');
idx.push('```bash');
idx.push('ccc search "settings save rollback" --limit 5         # 1) 英文/代码关键词 → 生产代码候选（中文不可用；不含文档/测试）');
idx.push('node tools/arch-index/query.mjs feature BRW-10  # 2) 功能点四件套+夹具');
idx.push('node tools/arch-index/query.mjs impact src/server/url.rs   # 3) 文件影响面');
idx.push('node tools/arch-index/query.mjs symbol UrlSpace # 4) 符号定义/引用');
idx.push('node tools/arch-index/query.mjs rdeps src/server/url.rs   # 反向依赖');
idx.push('node tools/arch-index/query.mjs deps src/server/routing.rs # 出向依赖');
idx.push('node tools/arch-index/query.mjs sql "SELECT ..."      # 任意 SQL');
idx.push('scip-cli refs UrlSpace --paths-only                      # Rust 直接查 SCIP（TS 视角见 query.mjs）');
idx.push('scip-cli analyze --limit 40 --per-check-limit 5          # Rust 架构健康/冗余检查');
idx.push('node tools/arch-index/health.mjs                   # Rust+TS 健康快照 → .cocoindex_code/architecture/ARCHITECTURE_HEALTH.md');
idx.push('```');
idx.push('');
idx.push('## 刷新顺序');
idx.push('');
idx.push('```bash');
idx.push('ccc index                                                                  # 改动后增量语义索引');
idx.push('rust-analyzer scip . --output .cocoindex_code/rust.scip --exclude-vendored-libraries   # ~37s，按需');
idx.push('(cd web && npx --yes @sourcegraph/scip-typescript@0.6.2 index --output ../.cocoindex_code/web.scip --no-progress-bar) # ~2s');
idx.push('node tools/arch-index/build.mjs                                # 重建关系库/入口');
idx.push('```');
idx.push('');
idx.push('## 功能点分布');
idx.push('');
for (const category of taxonomy.categories) {
  const ids = features.filter((f) => f.category === category.slug).map((f) => f.id);
  idx.push(`- **${category.title}** (${category.slug}, ${ids.length})：${ids.join(' ')}`);
}
idx.push('');
idx.push('## 文件盘（按 area 行数 Top）');
idx.push('');
for (const [area, v] of topAreas) idx.push(`- ${area}: ${v.files} 文件 / ${v.lines} 行`);
idx.push('');
idx.push('## 当前警告');
idx.push('');
if (warnings.length === 0) idx.push('- 无');
for (const w of warnings) idx.push(`- ${w}`);
idx.push('');
idx.push('## 已知设计取舍');
idx.push('');
idx.push('- 功能点→夹具关系不靠语义相似度，而由 `feature-taxonomy.json` + 规范 frontmatter + `tests/support/layout.mjs` 推导，`tests/check-feature-map.mjs` 门禁校验。');
idx.push('- 规范/单测/集成/夹具 README 不进 CocoIndex（由功能关系表 + SCIP 关联）；源码符号关系走 SCIP + `architecture.db`；文档/测试继续作为行为契约来源。');
idx.push('- 工具脚本在 `tools/arch-index/`（入库，可复现）；生成物在 `.cocoindex_code/`（gitignore），不改变仓库构建/CI。');
idx.push('');
writeFileSync(join(OUT, 'ARCHITECTURE_INDEX.md'), idx.join('\n'));
console.log(JSON.stringify({ features: featureRows, artifacts: artifacts.length, files: files.size, symbols: symCount, refs: refsCount, fileEdges: edgeCount, warnings: warnings.length, db: rel(DB_PATH) }, null, 2));
