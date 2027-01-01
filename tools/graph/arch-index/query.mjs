#!/usr/bin/env node
// 查询轻量功能映射（.arch-index/features.json）：
//   feature <ID|关键词>  → 规范/夹具/单元/集成四件套 + 规范正文提及的源文件
//   source <path>        → 反查相关功能点与四件套（impact 为别名）
// 用法：node tools/graph/arch-index/query.mjs <command> [args] [--json] [--limit N]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

process.on('warning', () => {});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const INDEX = join(ROOT, '.arch-index/features.json');
const rawArgs = process.argv.slice(2);
const json = rawArgs.includes('--json');
let limit = 20;
const args = [];
for (let i = 0; i < rawArgs.length; i += 1) {
  const arg = rawArgs[i];
  if (arg === '--json') continue;
  if (arg === '--limit') { limit = Number(rawArgs[++i]) || limit; continue; }
  if (arg.startsWith('--limit=')) { limit = Number(arg.slice('--limit='.length)) || limit; continue; }
  args.push(arg);
}
const [cmd = 'help', ...rest] = args;

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(2);
}
function loadIndex() {
  if (!existsSync(INDEX)) fail('未找到 .arch-index/features.json；先运行 node tools/graph/arch-index/build.mjs');
  return JSON.parse(readFileSync(INDEX, 'utf8'));
}
function normPath(input) {
  let value = String(input || '').trim().replace(/\\/g, '/');
  if (isAbsolute(value)) {
    const rel = relative(ROOT, value).split(sep).join('/');
    if (!rel.startsWith('..')) value = rel;
  }
  return value.replace(/^\.\//, '').replace(/\/+$/, '');
}
function prefixMatch(path, query) {
  if (path === query) return false;
  if (!path.startsWith(query)) return false;
  const next = path[query.length];
  return next === '/' || next === '.';
}
function table(rows, cols) {
  if (!rows.length) { console.log('(无)'); return; }
  const widths = cols.map((col) => Math.max(col.length, ...rows.map((row) => String(row[col] ?? '').length)));
  console.log(cols.map((col, i) => col.padEnd(widths[i])).join('  '));
  console.log(cols.map((col, i) => '-'.repeat(widths[i])).join('  '));
  for (const row of rows) console.log(cols.map((col, i) => String(row[col] ?? '').padEnd(widths[i])).join('  '));
}

const ARTIFACT_LABEL = {
  spec: '规范本身',
  fixture_readme: '夹具 README',
  fixture_root: '夹具 root',
  unit_source: '单元测试',
  integration: '集成场景',
};

function printFour(feature, indent = '  ') {
  console.log(`${indent}规范: ${feature.spec} (${feature.specLines} 行)`);
  console.log(`${indent}夹具: ${feature.fixture}/  (README.md + root/，${feature.fixtureRootFiles} 文件)`);
  console.log(`${indent}单元: ${feature.unitSource}  mod ${feature.unitModule}  (${feature.unitEntry})`);
  console.log(`${indent}集成: ${feature.integration}`);
}

function printFeatureFull(feature) {
  console.log(`${feature.id} — ${feature.title}`);
  console.log(`  分类: ${feature.category}/${feature.subcategory}  (${feature.categoryTitle} / ${feature.subcategoryTitle})`);
  printFour(feature);
  console.log('  产物检查:');
  for (const artifact of feature.artifacts) {
    console.log(`    ${artifact.exists ? 'OK  ' : 'MISS'}  ${artifact.kind.padEnd(14)} ${artifact.path}`);
  }
  const mentions = feature.mentionedSourcePaths || [];
  if (mentions.length) console.log(`  规范提到的源文件/路径 (${mentions.length}): ${mentions.join(', ')}`);
}

function resolveFeature(features, query) {
  const q = String(query || '').trim();
  if (!q) fail('feature 需要功能点 ID 或关键词');
  const exact = features.filter((feature) => feature.id === q || feature.id === q.toUpperCase());
  if (exact.length) return exact;
  const needle = q.toLowerCase();
  return features.filter((feature) => feature.id.toLowerCase().includes(needle) || feature.title.toLowerCase().includes(needle));
}

function doFeature(features, query) {
  const rows = resolveFeature(features, query);
  if (!rows.length) fail(`未找到功能点: ${query}（可先运行 node tools/graph/arch-index/query.mjs stats 看功能点列表）`);
  const isId = /^[A-Z][A-Z0-9]*-\d+$/.test(String(query).trim().split(/\s+/)[0] || '');
  const single = rows.length === 1 || isId;
  const shown = single ? rows : rows.slice(0, limit);
  if (json) {
    if (single && rows.length === 1) {
      const feature = rows[0];
      console.log(JSON.stringify({ feature, artifacts: feature.artifacts, mentionedSourcePaths: feature.mentionedSourcePaths }, null, 2));
    } else {
      console.log(JSON.stringify(shown, null, 2));
    }
    return;
  }
  if (!single) {
    table(shown.map((feature) => ({ id: feature.id, title: feature.title, category: feature.category, subcategory: feature.subcategory })), ['id', 'title', 'category', 'subcategory']);
    if (rows.length > shown.length) console.log(`\n仅显示前 ${shown.length} 条（共 ${rows.length}；--limit N 调整）`);
    console.log('\n用完整 ID 或更具体的关键词查看四件套。');
    return;
  }
  for (const feature of rows) printFeatureFull(feature);
}

function resolveSource(features, query) {
  const exact = new Map();
  const prefix = new Map();
  const add = (map, feature, via) => {
    if (!map.has(feature.id)) map.set(feature.id, { feature, via: [] });
    const entry = map.get(feature.id);
    if (!entry.via.includes(via)) entry.via.push(via);
  };
  for (const feature of features) {
    let exactArtifact = false;
    for (const artifact of feature.artifacts) {
      if (artifact.path === query) {
        add(exact, feature, `产物: ${ARTIFACT_LABEL[artifact.kind] || artifact.kind}`);
        exactArtifact = true;
      } else if (artifact.kind === 'fixture_root' && query.startsWith(`${artifact.path}/`)) {
        add(exact, feature, '产物: 夹具 root 内文件');
        exactArtifact = true;
      } else if (!exactArtifact && prefixMatch(artifact.path, query)) {
        add(prefix, feature, `产物: ${ARTIFACT_LABEL[artifact.kind] || artifact.kind}`);
      }
    }
    for (const mention of feature.mentionedSourcePaths || []) {
      if (mention === query) add(exact, feature, '规范正文提及');
      else if (prefixMatch(mention, query)) add(prefix, feature, '规范正文提及');
    }
  }
  const map = exact.size ? exact : prefix;
  const matches = features
    .filter((feature) => map.has(feature.id))
    .map((feature) => {
      const entry = map.get(feature.id);
      return {
        id: feature.id,
        title: feature.title,
        category: feature.category,
        categoryTitle: feature.categoryTitle,
        subcategory: feature.subcategory,
        subcategoryTitle: feature.subcategoryTitle,
        via: entry.via,
        spec: feature.spec,
        specLines: feature.specLines,
        fixture: feature.fixture,
        fixtureReadme: feature.fixtureReadme,
        fixtureRoot: feature.fixtureRoot,
        fixtureRootFiles: feature.fixtureRootFiles,
        unitEntry: feature.unitEntry,
        unitModule: feature.unitModule,
        unitSource: feature.unitSource,
        integration: feature.integration,
        artifacts: feature.artifacts,
      };
    });
  return { mode: exact.size ? 'exact' : 'prefix', matches };
}

function doSource(features, rawQuery) {
  const query = normPath(rawQuery);
  if (!query) fail('source 需要文件或目录路径（相对仓库根）');
  const { mode, matches } = resolveSource(features, query);
  if (!matches.length) {
    fail(`未在功能产物或规范正文提及中找到: ${query}\n提示: 路径相对仓库根；精确字面量先用 rg；功能点可先查 query.mjs stats。`);
  }
  if (json) {
    console.log(JSON.stringify({ source: query, mode, matches }, null, 2));
    return;
  }
  console.log(`== 源文件反查: ${query} ==`);
  console.log(`相关功能点: ${matches.length}（${mode === 'exact' ? '精确匹配' : '前缀匹配'}；依据: 规范正文提及 / 功能产物路径）`);
  for (const match of matches) {
    console.log('');
    console.log(`${match.id} — ${match.title}  [${match.via.join('、')}]`);
    printFour(match);
  }
  console.log('');
  console.log('提示: 规范提及只是提示性线索（不解析符号/引用/依赖边）；代码影响面请结合 rg 与源码/测试核对。');
}

function doArtifact(features, rawQuery) {
  const query = normPath(rawQuery);
  if (!query) fail('fixture/artifact 需要夹具或产物路径');
  const rows = [];
  for (const feature of features) {
    for (const artifact of feature.artifacts) {
      if (artifact.path === query || artifact.path.includes(query)) {
        rows.push({ id: feature.id, title: feature.title, kind: artifact.kind, path: artifact.path, exists: artifact.exists });
      }
    }
  }
  if (!rows.length) fail(`未找到相关夹具/产物: ${query}`);
  if (json) { console.log(JSON.stringify(rows, null, 2)); return; }
  table(rows, ['id', 'kind', 'path', 'exists', 'title']);
}

function doStats(index) {
  const counts = index.counts || {};
  const warnings = index.warnings || [];
  if (json) {
    console.log(JSON.stringify({ generatedAt: index.generatedAt, counts, warnings, outputDir: '.arch-index' }, null, 2));
    return;
  }
  console.log(`生成时间: ${index.generatedAt}`);
  console.log(`功能点: ${counts.features}（${counts.categories} 大类 / ${counts.subcategories} 小类）；产物记录: ${counts.artifacts}；规范提及: ${counts.featureMentions}`);
  console.log('生成物: .arch-index/features.json, features.jsonl, ARCHITECTURE_INDEX.md');
  if (warnings.length) {
    console.log(`警告 (${warnings.length}):`);
    for (const warning of warnings) console.log(`  - ${warning}`);
  } else {
    console.log('警告: 无');
  }
}

function usage() {
  console.log('用法: node tools/graph/arch-index/query.mjs <command> [args] [--json] [--limit N]');
  console.log('命令:');
  console.log('  feature <ID|关键词>   功能点 → 规范/夹具/单元/集成四件套 + 规范正文提及的源文件');
  console.log('  source <path>         源文件/目录 → 相关功能点与四件套（impact 为别名）');
  console.log('  fixture|artifact <path>  按产物路径反查功能点');
  console.log('  stats                 计数与警告');
  console.log('  refresh               重新运行 build.mjs 后返回');
  console.log('  help                  显示本帮助');
  console.log('例: node tools/graph/arch-index/query.mjs feature BRW-10');
  console.log('    node tools/graph/arch-index/query.mjs source src/http/search/mod.rs');
}

switch (cmd) {
  case 'help':
  case '--help':
  case '-h':
    usage();
    break;
  case 'refresh': {
    const result = spawnSync(process.execPath, [join(ROOT, 'tools/graph/arch-index/build.mjs')], { cwd: ROOT, stdio: 'inherit' });
    if (result.status !== 0) process.exit(result.status ?? 1);
    break;
  }
  case 'stats':
    doStats(loadIndex());
    break;
  case 'feature': {
    const index = loadIndex();
    doFeature(index.features, rest.join(' '));
    break;
  }
  case 'source':
  case 'impact': {
    const index = loadIndex();
    doSource(index.features, rest.join(' '));
    break;
  }
  case 'fixture':
  case 'artifact': {
    const index = loadIndex();
    doArtifact(index.features, rest.join(' '));
    break;
  }
  default:
    fail(`未知命令 ${cmd}；运行 node tools/graph/arch-index/query.mjs help`);
}
