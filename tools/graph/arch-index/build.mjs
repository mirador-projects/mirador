#!/usr/bin/env node
// 构建轻量功能映射：.arch-index/features.json + features.jsonl + ARCHITECTURE_INDEX.md。
// 关系来源：tests/feature-taxonomy.json + 规范 frontmatter + 集成模块导出的 features +
// 夹具布局（tests/support/layout.mjs，与 tests/check-feature-map.mjs 同源）+ 规范正文路径提及。
// 不依赖外部服务或第三方索引。运行：node tools/graph/arch-index/build.mjs
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  featurePaths,
  fixtureDirFor,
  importFeatureModule,
  isValidFeatureId,
  missingFixtureParts,
  moduleRelPath,
  parseModuleRel,
  walkModuleFiles,
} from '../../../tests/support/layout.mjs';

process.on('warning', () => {});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = join(ROOT, '.arch-index');
const TAXONOMY = join(ROOT, 'tests/feature-taxonomy.json');
const INTEGRATION_DIR = join(ROOT, 'tests/integration');
const warnings = [];
const rel = (path) => relative(ROOT, path).split(sep).join('/');
const readText = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null);

function parseFrontmatter(text) {
  if (!text || (!text.startsWith('---\n') && !text.startsWith('---\r\n'))) return null;
  const lines = text.split(/\r?\n/);
  const data = {};
  let end = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '---') { end = index; break; }
    const match = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(lines[index]);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    data[match[1]] = value;
  }
  return end < 0 ? null : { data, body: lines.slice(end + 1).join('\n') };
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function countFiles(dir) {
  if (!existsSync(dir)) return 0;
  let count = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try { entries = readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.isDirectory()) stack.push(join(current, entry.name));
      else count += 1;
    }
  }
  return count;
}

// 规范正文里的路径提及：既支持 `src/...`、`[src/...](../src/...)`，也支持
// `../../../../src/...` 这类相对链接（旧实现只看前一种，漏掉 BRW-11/12）。
// 提及只是提示性线索，权威关系仍是 frontmatter/集成模块/夹具布局。
const MENTION_RE = /(?:\.\.\/)*((?:src|web\/src|tests|docs|scripts|tools)\/[A-Za-z0-9_./*-]+\.(?:rs|ts|tsx|css|mjs|js|md|toml|json|html))/g;
function extractMentions(text) {
  const found = new Set();
  if (!text) return [];
  for (const match of text.matchAll(MENTION_RE)) {
    const path = match[1].replace(/[.,;:)]+$/, '');
    if (path.split('/').includes('..')) continue;
    found.add(path);
  }
  return [...found].sort();
}

async function loadScenarios() {
  const scenarios = new Map();
  for (const file of walkModuleFiles(INTEGRATION_DIR)) {
    const moduleRel = rel(file);
    const parts = parseModuleRel(moduleRelPath(INTEGRATION_DIR, file));
    if (!parts) {
      warnings.push(`集成模块路径应为 tests/integration/<category>/<subcategory>.mjs: ${moduleRel}`);
      continue;
    }
    let loaded;
    try {
      loaded = await importFeatureModule(file);
    } catch (error) {
      warnings.push(`集成模块导入失败 ${moduleRel}: ${error.message}`);
      continue;
    }
    if (!Array.isArray(loaded.features)) {
      warnings.push(`集成模块未导出 features 数组: ${moduleRel}`);
      continue;
    }
    for (const scenario of loaded.features) {
      if (!isValidFeatureId(scenario.id)) {
        warnings.push(`集成场景 ID 无效 ${moduleRel}: ${JSON.stringify(scenario.id)}`);
        continue;
      }
      if (scenarios.has(scenario.id)) {
        warnings.push(`重复集成场景 ${scenario.id}: ${scenarios.get(scenario.id).module} 与 ${moduleRel}`);
        continue;
      }
      scenarios.set(scenario.id, { module: moduleRel, category: parts.category, subcategory: parts.subcategory });
    }
  }
  return scenarios;
}

const taxonomy = JSON.parse(readFileSync(TAXONOMY, 'utf8'));
const scenarios = await loadScenarios();
const features = [];
const artifacts = [];
const mentionRows = [];
const taxonomyIds = new Set();
let categoryCount = 0;
let subcategoryCount = 0;

for (const category of taxonomy.categories) {
  categoryCount += 1;
  for (const subcategory of category.subcategories) {
    subcategoryCount += 1;
    for (const feature of subcategory.features) {
      taxonomyIds.add(feature.id);
      const paths = featurePaths({ category: category.slug, subcategory: subcategory.slug, id: feature.id });
      const specText = readText(join(ROOT, paths.spec));
      const parsed = specText ? parseFrontmatter(specText) : null;
      const fm = parsed ? parsed.data : {};
      const fixtureReadme = `${paths.fixture}/README.md`;
      const fixtureRoot = `${paths.fixture}/root`;
      const unitSource = `tests/unit/${category.slug}/${subcategory.slug}.rs`;
      const unitParts = String(fm.unit || '').split('::');
      const unitEntry = unitParts[0] || paths.unitEntry;
      const unitModule = unitParts.slice(2).join('::');

      if (!specText) warnings.push(`${feature.id}: 规范缺失 ${paths.spec}`);
      else if (!parsed) warnings.push(`${feature.id}: 规范缺少 frontmatter`);
      else if (fm.id !== feature.id) warnings.push(`${feature.id}: 规范 frontmatter id 为 ${JSON.stringify(fm.id)}`);
      if (fm.fixture !== paths.fixture) warnings.push(`${feature.id}: frontmatter fixture 应为 ${paths.fixture}`);
      if (fm.integration !== paths.integration) warnings.push(`${feature.id}: frontmatter integration 应为 ${paths.integration}`);
      if (!String(fm.unit || '').startsWith(paths.unitPrefix)) warnings.push(`${feature.id}: frontmatter unit 应以 ${paths.unitPrefix} 开头`);
      const fixtureDir = fixtureDirFor(join(ROOT, 'tests/fixtures'), { category: category.slug, subcategory: subcategory.slug, id: feature.id });
      for (const missing of missingFixtureParts(fixtureDir)) {
        warnings.push(`${feature.id}: 夹具缺少 ${paths.fixture}/${missing}`);
      }
      if (!existsSync(join(ROOT, unitSource))) {
        warnings.push(`${feature.id}: 单元文件缺失 ${unitSource}`);
      } else {
        const unitText = readText(join(ROOT, unitSource)) || '';
        if (unitModule && !new RegExp(`\\bmod\\s+${escapeRegExp(unitModule)}\\b`).test(unitText)) {
          warnings.push(`${feature.id}: ${unitSource} 缺少 mod ${unitModule}`);
        }
      }
      const unitEntryText = readText(join(ROOT, paths.unitEntry));
      if (!unitEntryText) warnings.push(`${feature.id}: 单元入口缺失 ${paths.unitEntry}`);
      else if (!unitEntryText.includes(`mod ${subcategory.slug};`) && !unitEntryText.includes(`mod ${subcategory.slug} `)) {
        warnings.push(`${feature.id}: ${paths.unitEntry} 缺少 mod ${subcategory.slug};`);
      }
      const scenario = scenarios.get(feature.id);
      if (!scenario) warnings.push(`${feature.id}: 集成模块未导出该 ID（期望 ${paths.integration}）`);
      else if (scenario.module !== paths.integration) warnings.push(`${feature.id}: 集成场景位于 ${scenario.module}，期望 ${paths.integration}`);

      const mentions = extractMentions(specText);
      for (const path of mentions) mentionRows.push({ featureId: feature.id, path });
      const artifactDefs = [
        { kind: 'spec', path: paths.spec, isDir: false },
        { kind: 'fixture_readme', path: fixtureReadme, isDir: false },
        { kind: 'fixture_root', path: fixtureRoot, isDir: true },
        { kind: 'unit_source', path: unitSource, isDir: false },
        { kind: 'integration', path: paths.integration, isDir: false },
      ];
      const featureArtifacts = artifactDefs.map((artifact) => ({
        ...artifact,
        exists: existsSync(join(ROOT, artifact.path)),
      }));
      for (const artifact of featureArtifacts) artifacts.push({ featureId: feature.id, ...artifact });
      features.push({
        id: feature.id,
        title: feature.title,
        category: category.slug,
        categoryTitle: category.title,
        subcategory: subcategory.slug,
        subcategoryTitle: subcategory.title,
        spec: paths.spec,
        specLines: specText ? specText.split(/\n/).length : 0,
        fixture: paths.fixture,
        fixtureReadme,
        fixtureRoot,
        fixtureRootFiles: countFiles(join(ROOT, fixtureRoot)),
        unitEntry,
        unitModule,
        unitSource,
        integration: paths.integration,
        artifacts: featureArtifacts,
        mentionedSourcePaths: mentions,
      });
    }
  }
}
for (const id of scenarios.keys()) {
  if (!taxonomyIds.has(id)) warnings.push(`集成模块导出了不在 taxonomy 中的功能点: ${id}（${scenarios.get(id).module}）`);
}

const generatedAt = new Date().toISOString();
const counts = {
  categories: categoryCount,
  subcategories: subcategoryCount,
  features: features.length,
  artifacts: artifacts.length,
  featureMentions: mentionRows.length,
};
const index = { generatedAt, counts, warnings, features };

mkdirSync(OUT, { recursive: true });
function writeAtomic(name, text) {
  const target = join(OUT, name);
  const tmp = `${target}.tmp`;
  writeFileSync(tmp, text);
  if (existsSync(target)) rmSync(target);
  renameSync(tmp, target);
}
writeAtomic('features.json', `${JSON.stringify(index, null, 2)}\n`);
writeAtomic('features.jsonl', `${features.map((feature) => JSON.stringify(feature)).join('\n')}\n`);

const md = [];
md.push('# 功能映射入口（arch-index，自动生成）');
md.push('');
md.push('> 本文件与 `.arch-index/features.json` / `features.jsonl` 由 `node tools/graph/arch-index/build.mjs` 生成；生成目录需在 `.gitignore` 中忽略。');
md.push('> 功能映射是确定性的：`tests/feature-taxonomy.json` + 规范 frontmatter + 集成模块导出的 `features` + 夹具布局（与 `tests/check-feature-map.mjs` 同源）+ 规范正文路径提及。');
md.push('');
md.push(`生成时间：${generatedAt}；功能点 ${counts.features}（${counts.categories} 大类 / ${counts.subcategories} 小类）；产物记录 ${counts.artifacts}；规范提及 ${counts.featureMentions}；警告 ${warnings.length}。`);
md.push('');
md.push('## 怎么查');
md.push('');
md.push('```bash');
md.push('node tools/graph/arch-index/query.mjs feature BRW-10            # 功能点 → 规范/夹具/单元/集成 + 规范提及的源文件');
md.push('node tools/graph/arch-index/query.mjs source src/http/search/mod.rs # 源文件 → 相关功能点与四件套（impact 为别名）');
md.push('node tools/graph/arch-index/query.mjs stats                    # 计数与警告');
md.push('node tools/graph/arch-index/css-map.mjs files|search|<usages>  # CSS 类/变量定义与字面使用点（本机 rg）');
md.push('rg -n "<字面量>" src web/src tests docs                     # 精确字面检索');
md.push('```');
md.push('');
md.push('## 覆盖与边界');
md.push('');
md.push('- 功能点 ↔ 四件套来自 taxonomy/frontmatter/集成导出/夹具布局；`node tests/check-feature-map.mjs` 是权威门禁，本索引只做轻量一致性告警。');
md.push('- 规范正文路径提及只做路径正则匹配（含 `../../../../src/...` 相对链接），是提示性线索，不保证完备：代码里未写进规范的依赖需用 `rg` 与源码阅读补足。');
md.push('- 不解析符号、引用、调用图或文件依赖边；`source` 只反查「哪些功能点提到了该路径/拥有该产物」。');
md.push('');
md.push('## 功能点分布');
md.push('');
for (const category of taxonomy.categories) {
  const ids = features.filter((feature) => feature.category === category.slug).map((feature) => feature.id);
  md.push(`- **${category.title}** (${category.slug}, ${ids.length})：${ids.join(' ')}`);
}
md.push('');
md.push('## 当前警告');
md.push('');
if (warnings.length === 0) md.push('- 无');
for (const warning of warnings) md.push(`- ${warning}`);
md.push('');
writeAtomic('ARCHITECTURE_INDEX.md', md.join('\n'));

console.log(JSON.stringify({
  ...counts,
  warnings: warnings.length,
  out: '.arch-index',
  files: ['features.json', 'features.jsonl', 'ARCHITECTURE_INDEX.md'],
}, null, 2));
