#!/usr/bin/env node
// 查询本地架构关系库：功能点 ↔ 规范/夹具/单元/集成 ↔ 源文件/符号/引用/文件依赖。
// 用法：node tools/arch-index/query.mjs <command> [args] [--json] [--limit N]
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

process.on('warning', () => {});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const DB = join(ROOT, '.cocoindex_code/architecture/architecture.db');
const rawArgs = process.argv.slice(2);
const json = rawArgs.includes('--json');
let limit = 20;
const args = [];
for (let i = 0; i < rawArgs.length; i++) {
  if (rawArgs[i] === '--json') continue;
  if (rawArgs[i] === '--limit') { limit = Number(rawArgs[++i]) || limit; continue; }
  args.push(rawArgs[i]);
}
const [cmd = 'help', ...p] = args;
const norm = (s) => String(s || '').replace(/^\.\//, '').replace(/\\/g, '/').replace(/\/+$/, '');

function fail(msg) { console.error(`error: ${msg}`); process.exit(2); }
if (!existsSync(DB)) fail(`未找到 ${DB}；先运行 node tools/arch-index/build.mjs`);
const db = new DatabaseSync(DB, { readOnly: true });
const all = (sql, ...params) => db.prepare(sql).all(...params);
const get = (sql, ...params) => db.prepare(sql).get(...params);
function out(data) { if (json) { console.log(JSON.stringify(data, null, 2)); return true; } return false; }
function table(rows, cols) {
  if (!rows.length) { console.log('(无)'); return; }
  const widths = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? '').length)));
  console.log(cols.map((c, i) => c.padEnd(widths[i])).join('  '));
  console.log(cols.map((c, i) => '-'.repeat(widths[i])).join('  '));
  for (const r of rows) console.log(cols.map((c, i) => String(r[c] ?? '').padEnd(widths[i])).join('  '));
}
const featureById = (id) => get('SELECT * FROM features WHERE id = ?', id);
const featureBrief = (id) => { const f = featureById(id); return f ? { id: f.id, title: f.title, category: f.category, spec: f.spec, fixture: f.fixture, unit_source: f.unit_source, integration: f.integration } : { id }; };
function featuresByArtifactPath(path) { return all('SELECT DISTINCT f.id, f.title, a.kind, a.path FROM artifacts a JOIN features f ON f.id=a.feature_id WHERE a.path = ? ORDER BY f.id, a.kind', path); }
function featuresByMention(path, prefix = false) { return all('SELECT DISTINCT f.id, f.title, m.path FROM feature_mentions m JOIN features f ON f.id=m.feature_id WHERE ' + (prefix ? 'm.path LIKE ?' : 'm.path = ?') + ' ORDER BY f.id', prefix ? `${path}%` : path); }
function featuresForFile(path) {
  const map = new Map();
  for (const r of featuresByArtifactPath(path)) map.set(r.id, { id: r.id, title: r.title, via: r.kind });
  for (const r of featuresByMention(path)) if (!map.has(r.id)) map.set(r.id, { id: r.id, title: r.title, via: 'spec mention' });
  const inbound = all('SELECT DISTINCT a.feature_id AS id, f.title, a.path AS via FROM file_edges e JOIN artifacts a ON a.path = e.src AND a.kind IN (\'unit_source\',\'integration\') JOIN features f ON f.id = a.feature_id WHERE e.dst = ? ORDER BY a.feature_id', path);
  for (const r of inbound) if (!map.has(r.id)) map.set(r.id, { id: r.id, title: r.title, via: `test artifact ${r.via}` });
  return [...map.values()];
}

function showFeature(f) {
  const arts = all('SELECT kind, path, is_dir, exists_flag FROM artifacts WHERE feature_id = ? ORDER BY kind', f.id);
  const mentions = all('SELECT path FROM feature_mentions WHERE feature_id = ? ORDER BY path', f.id);
  if (out({ feature: f, artifacts: arts, mentionedSourcePaths: mentions.map((m) => m.path) })) return;
  console.log(`${f.id} — ${f.title}`);
  console.log(`  分类: ${f.category}/${f.subcategory}  (${f.category_title} / ${f.subcategory_title})`);
  console.log(`  规范: ${f.spec} (${f.spec_lines} 行)`);
  console.log(`  夹具: ${f.fixture_root} (${f.fixture_root_files} 文件)  README: ${f.fixture_readme}`);
  console.log(`  单元: ${f.unit_source}  mod ${f.unit_module}  (${f.unit_entry})`);
  console.log(`  集成: ${f.integration}`);
  console.log('  产物检查:');
  for (const a of arts) console.log(`    ${a.exists_flag ? 'OK ' : 'MISS'}  ${a.kind.padEnd(14)} ${a.path}`);
  if (mentions.length) console.log(`  规范提到的源文件/路径 (${mentions.length}): ${mentions.map((m) => m.path).join(', ')}`);
}

function resolveFeature(q) {
  let rows = all('SELECT * FROM features WHERE id = ?', q);
  if (!rows.length) rows = all('SELECT * FROM features WHERE id LIKE ? OR title LIKE ? ORDER BY id', `%${q}%`, `%${q}%`);
  return rows;
}

function doFile(path) {
  path = norm(path);
  let f = get('SELECT * FROM files WHERE path = ?', path);
  if (!f) {
    const prefix = path.endsWith('/') ? path : path + '/';
    const under = all('SELECT * FROM files WHERE path LIKE ? ORDER BY lines DESC', prefix + '%');
    if (under.length) {
      const symbols = all('SELECT COUNT(*) AS n FROM symbols WHERE file LIKE ?', prefix + '%')[0].n;
      const feats = featuresByMention(path, true);
      if (out({ directory: path, files: under, symbols, features: feats })) return;
      console.log(`目录 ${path}: ${under.length} 文件, ${symbols} 符号`);
      console.log('  主要文件:'); for (const x of under.slice(0, limit)) console.log(`    ${String(x.lines).padStart(5)} 行  ${x.area.padEnd(18)} ${x.path}`);
      if (feats.length) console.log('  相关功能点: ' + feats.map((x) => `${x.id}(${x.path})`).join(' '));
      return;
    }
    fail(`未找到文件/目录: ${path}`);
  }
  const syms = all('SELECT name, kind, line, refs, signature FROM symbols WHERE file = ? ORDER BY refs DESC, line LIMIT ?', path, limit);
  const inbound = all('SELECT src, refs FROM file_edges WHERE dst = ? ORDER BY refs DESC LIMIT ?', path, limit);
  const outbound = all('SELECT dst, refs FROM file_edges WHERE src = ? ORDER BY refs DESC LIMIT ?', path, limit);
  const feats = featuresForFile(path);
  if (out({ file: f, symbols: syms, inbound, outbound, features: feats })) return;
  console.log(`${f.path}  [${f.language}, ${f.area}, ${f.lines} 行]`);
  if (feats.length) console.log('相关功能点: ' + feats.map((x) => `${x.id}${x.via ? `(${x.via})` : ''}`).join(' '));
  console.log(`\n定义符号 (Top ${syms.length}):`);
  table(syms.map((s) => ({ line: s.line, name: s.name, refs: s.refs, signature: s.signature })), ['line', 'name', 'refs', 'signature']);
  console.log(`\n被引用 (反向依赖 Top ${inbound.length}):`);
  for (const e of inbound) { const fs = featuresForFile(e.src).map((x) => x.id).filter(Boolean); console.log(`  ${String(e.refs).padStart(4)}  ${e.src}${fs.length ? '  [' + [...new Set(fs)].join(',') + ']' : ''}`); }
  console.log(`\n引用 (出向依赖 Top ${outbound.length}):`);
  for (const e of outbound) console.log(`  ${String(e.refs).padStart(4)}  ${e.dst}`);
}

function doSymbol(name) {
  let rows = all('SELECT s.*, (SELECT COUNT(*) FROM refs r WHERE r.symbol = s.symbol) AS ref_count FROM symbols s WHERE s.name = ? ORDER BY ref_count DESC LIMIT ?', name, limit);
  if (!rows.length) rows = all('SELECT s.*, (SELECT COUNT(*) FROM refs r WHERE r.symbol = s.symbol) AS ref_count FROM symbols s WHERE s.name LIKE ? ORDER BY ref_count DESC LIMIT ?', `%${name}%`, limit);
  if (!rows.length) fail(`未找到符号: ${name}`);
  if (out(rows)) return;
  for (const s of rows) {
    console.log(`${s.name}  ${s.file}:${s.line}  [${s.lang}, refs=${s.ref_count}]  ${s.signature}`);
    const refs = all('SELECT file, line FROM refs WHERE symbol = ? ORDER BY file, line LIMIT ?', s.symbol, limit);
    for (const r of refs) console.log(`    ${r.file}:${r.line}`);
  }
}

function doRefs(name) {
  const syms = all('SELECT s.symbol, s.name, s.file, s.line, (SELECT COUNT(*) FROM refs r WHERE r.symbol = s.symbol) AS ref_count FROM symbols s WHERE s.name = ? ORDER BY ref_count DESC', name);
  if (!syms.length) fail(`未找到符号: ${name}`);
  if (out(syms.map((s) => ({ ...s, refs: all('SELECT file, line FROM refs WHERE symbol = ? ORDER BY file, line', s.symbol) })))) return;
  for (const s of syms) {
    console.log(`${s.name} @ ${s.file}:${s.line} (${s.ref_count} refs)`);
    for (const r of all('SELECT file, line FROM refs WHERE symbol = ? ORDER BY file, line LIMIT ?', s.symbol, limit)) console.log(`  ${r.file}:${r.line}`);
  }
}

function doRdeps(path, tableName = 'rdeps') {
  path = norm(path);
  const rows = tableName === 'rdeps'
    ? all('SELECT src AS file, refs FROM file_edges WHERE dst = ? ORDER BY refs DESC LIMIT ?', path, limit)
    : all('SELECT dst AS file, refs FROM file_edges WHERE src = ? ORDER BY refs DESC LIMIT ?', path, limit);
  if (out(rows)) return;
  if (!rows.length) console.log('(无)');
  for (const r of rows) {
    const fs = tableName === 'rdeps' ? featuresForFile(r.file).map((x) => x.id) : [];
    console.log(`${String(r.refs).padStart(4)}  ${r.file}${fs.length ? '  [' + [...new Set(fs)].join(',') + ']' : ''}`);
  }
}

function doImpact(target) {
  const path = norm(target);
  const isFile = get('SELECT path FROM files WHERE path = ?', path) || existsSync(join(ROOT, path));
  if (isFile) {
    console.log(`== 影响面（文件）: ${path} ==`);
    doFile(path);
  } else {
    console.log(`== 影响面（符号）: ${target} ==`);
    doSymbol(target);
  }
}

function doFixtureOrArtifact(q) {
  const path = norm(q);
  const rows = all('SELECT f.id, f.title, a.kind, a.path FROM artifacts a JOIN features f ON f.id = a.feature_id WHERE a.path = ? OR a.path LIKE ? ORDER BY f.id, a.kind', path, `%${path}%`);
  if (!rows.length) fail(`未找到相关夹具/产物: ${q}`);
  if (out(rows)) return;
  table(rows, ['id', 'kind', 'path', 'title']);
}

function doStats() {
  const meta = Object.fromEntries(all('SELECT key, value FROM meta').map((r) => [r.key, r.value]));
  const counts = {};
  for (const t of ['features', 'artifacts', 'files', 'symbols', 'refs', 'file_edges', 'feature_mentions']) counts[t] = get(`SELECT COUNT(*) AS n FROM ${t}`).n;
  const byLang = all('SELECT lang, COUNT(*) AS symbols FROM symbols GROUP BY lang ORDER BY symbols DESC');
  const byArea = all('SELECT area, COUNT(*) AS files, SUM(lines) AS lines FROM files GROUP BY area ORDER BY lines DESC LIMIT 20');
  const warnings = JSON.parse(meta.warnings || '[]');
  if (out({ meta, counts, byLang, byArea, warnings })) return;
  console.log(`生成时间: ${meta.generated_at}`);
  console.log(`SCIP: ${meta.scip_rust} | ${meta.scip_web}`);
  console.log('计数: ' + Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' '));
  console.log('符号语言: ' + byLang.map((x) => `${x.lang}=${x.symbols}`).join(' '));
  console.log('主要 area:'); for (const a of byArea) console.log(`  ${String(a.files).padStart(4)} 文件 ${String(a.lines).padStart(6)} 行  ${a.area}`);
  if (warnings.length) console.log(`警告 (${warnings.length}):\n  ${warnings.join('\n  ')}`);
}

switch (cmd) {
  case 'help':
  case '--help':
    console.log('用法: query.mjs <command> [args] [--json] [--limit N]');
    console.log('用法: node tools/arch-index/query.mjs <command> [args] [--json] [--limit N]');
    console.log('命令: stats | feature <ID/文本> | fixture|artifact <path> | file <path|dir> | impact <path|symbol> | symbol <name> | refs <name> | symbols <file> | rdeps <path> | deps <path> | sql "<SELECT...>" | refresh');
    break;
  case 'stats': doStats(); break;
  case 'refresh': execFileSync(process.execPath, [join(ROOT, 'tools/arch-index/build.mjs')], { cwd: ROOT, stdio: 'inherit' }); break;
  case 'feature': {
    const rows = resolveFeature(p.join(' '));
    if (!rows.length) fail(`未找到功能点: ${p.join(' ')}`);
    if (rows.length > 1 && !p[0]?.match(/^[A-Z][A-Z0-9]*-\d+$/)) { if (out(rows)) break; table(rows, ['id', 'title', 'category', 'subcategory']); break; }
    if (out(rows)) { for (const r of rows) { const arts = all('SELECT kind, path, is_dir, exists_flag FROM artifacts WHERE feature_id = ? ORDER BY kind', r.id); r.artifacts = arts; r.mentionedSourcePaths = all('SELECT path FROM feature_mentions WHERE feature_id = ? ORDER BY path', r.id).map((m) => m.path); } }
    else showFeature(rows[0]);
    break;
  }
  case 'fixture':
  case 'artifact': doFixtureOrArtifact(p.join(' ')); break;
  case 'file': doFile(p.join(' ')); break;
  case 'impact': doImpact(p.join(' ')); break;
  case 'symbol': doSymbol(p.join(' ')); break;
  case 'refs': doRefs(p.join(' ')); break;
  case 'symbols': {
    const path = norm(p.join(' '));
    const rows = all('SELECT line, name, kind, refs, signature FROM symbols WHERE file = ? ORDER BY line', path);
    if (out(rows)) break; if (!rows.length) fail(`文件中没有符号: ${path}`); table(rows, ['line', 'name', 'kind', 'refs', 'signature']); break;
  }
  case 'rdeps': doRdeps(p.join(' '), 'rdeps'); break;
  case 'deps': doRdeps(p.join(' '), 'deps'); break;
  case 'sql': {
    const q = p.join(' ').trim();
    if (!/^(select|with|pragma|explain)\b/i.test(q)) fail('sql 只允许只读 SELECT/WITH/PRAGMA/EXPLAIN');
    const rows = all(q);
    if (out(rows)) break;
    if (!rows.length) { console.log('(无)'); break; }
    const cols = Object.keys(rows[0]); console.log(cols.join('\t')); for (const r of rows) console.log(cols.map((c) => String(r[c] ?? '')).join('\t'));
    break;
  }
  default: fail(`未知命令 ${cmd}；运行 help`);
}
db.close();
