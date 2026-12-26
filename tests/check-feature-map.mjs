#!/usr/bin/env node
// Feature-map traceability gate.
//
// One feature point owns:
//   docs/features/<category>/<subcategory>/<ID>.md
//   tests/fixtures/<category>/<subcategory>/<ID>/{README.md,root/}
//   tests/unit_<category>.rs -> tests/unit/<category>/<subcategory>.rs -> mod <name>
//   tests/integration/<category>/<subcategory>.mjs -> { id: '<ID>', run }
//
// The authoritative hierarchy lives in tests/feature-taxonomy.json.
// Usage:
//   node tests/check-feature-map.mjs          # validate
//   node tests/check-feature-map.mjs --write  # also regenerate docs/features/README.md
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = dirname(HERE);
const TAXONOMY = join(HERE, 'feature-taxonomy.json');
const FEATURES_DIR = join(REPO, 'docs', 'features');
const FIXTURES_DIR = join(HERE, 'fixtures');
const INTEGRATION_DIR = join(HERE, 'integration');
const CATALOG = join(FEATURES_DIR, 'README.md');
const FEATURE_ID = /^[A-Z][A-Z0-9]*-\d{2,}$/;
const REQUIRED_HEADINGS = ['## 行为', '## 分支矩阵', '## 验证映射'];

const write = process.argv.includes('--write');
const categoryIndex = process.argv.indexOf('--category');
const onlyCategory = categoryIndex >= 0 ? process.argv[categoryIndex + 1] : '';
const errors = [];
const fail = (message) => errors.push(message);
const rel = (path) => relative(REPO, path).split(sep).join('/');

function readText(path) {
  return readFileSync(path, 'utf8');
}

function loadTaxonomy() {
  if (!existsSync(TAXONOMY)) {
    throw new Error(`missing taxonomy: ${rel(TAXONOMY)}`);
  }
  const taxonomy = JSON.parse(readText(TAXONOMY));
  const categories = [];
  const features = [];
  const seen = new Set();
  for (const category of taxonomy.categories || []) {
    if (!category.slug || !category.title || !Array.isArray(category.subcategories)) {
      fail('taxonomy: category needs slug, title and subcategories');
      continue;
    }
    const subcategories = [];
    for (const subcategory of category.subcategories) {
      if (!subcategory.slug || !subcategory.title || !Array.isArray(subcategory.features)) {
        fail(`taxonomy: subcategory under ${category.slug} needs slug, title and features`);
        continue;
      }
      if (/%2f|%2F|\//.test(category.slug) || /%2f|%2F|\//.test(subcategory.slug)) {
        fail(`taxonomy: invalid slug in ${category.slug}/${subcategory.slug}`);
      }
      const entries = [];
      for (const feature of subcategory.features) {
        if (!FEATURE_ID.test(feature.id || '')) {
          fail(`taxonomy: invalid feature id ${JSON.stringify(feature.id)} in ${category.slug}/${subcategory.slug}`);
          continue;
        }
        if (seen.has(feature.id)) fail(`taxonomy: duplicate feature id ${feature.id}`);
        seen.add(feature.id);
        if (!feature.title) fail(`taxonomy: ${feature.id} is missing a title`);
        const entry = {
          id: feature.id,
          title: feature.title || '',
          category: category.slug,
          categoryTitle: category.title,
          subcategory: subcategory.slug,
          subcategoryTitle: subcategory.title,
        };
        features.push(entry);
        entries.push(entry);
      }
      subcategories.push({
        slug: subcategory.slug,
        title: subcategory.title,
        features: entries,
      });
    }
    categories.push({ ...category, subcategories });
  }
  return { categories, features };
}

function walk(dir, predicate, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('_')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, predicate, out);
    else if (predicate(name, full)) out.push(full);
  }
  return out;
}

async function loadIntegrationScenarios() {
  const scenarios = new Map();
  for (const file of walk(INTEGRATION_DIR, (name) => name.endsWith('.mjs'))) {
    const moduleRel = rel(file);
    const parts = relative(INTEGRATION_DIR, file).split(sep).join('/').replace(/\.mjs$/, '').split('/');
    if (parts.length !== 2) {
      fail(`integration module must be tests/integration/<category>/<subcategory>.mjs: ${moduleRel}`);
      continue;
    }
    let loaded;
    try {
      loaded = await import(pathToFileURL(file).href);
    } catch (error) {
      fail(`integration import failed: ${moduleRel}: ${error.message}`);
      continue;
    }
    if (!Array.isArray(loaded.features)) {
      fail(`integration module must export features: ${moduleRel}`);
      continue;
    }
    for (const feature of loaded.features) {
      if (!FEATURE_ID.test(feature.id || '')) {
        fail(`integration scenario has invalid id in ${moduleRel}: ${JSON.stringify(feature.id)}`);
        continue;
      }
      if (scenarios.has(feature.id)) {
        fail(`duplicate integration scenario ${feature.id} in ${scenarios.get(feature.id).module} and ${moduleRel}`);
        continue;
      }
      scenarios.set(feature.id, { module: moduleRel, category: parts[0], subcategory: parts[1], feature });
    }
  }
  return scenarios;
}

function parseFrontmatter(text) {
  if (!text.startsWith('---\n') && !text.startsWith('---\r\n')) return null;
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
  if (end < 0) return null;
  return { data, body: lines.slice(end + 1).join('\n') };
}

function branchCount(body) {
  const lines = body.split(/\r?\n/);
  let start = lines.findIndex((line) => line.trim() === '## 分支矩阵');
  if (start < 0) return 0;
  let count = 0;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (line.startsWith('## ')) break;
    if (!line.startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 2) continue;
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue;
    if (cells[0] === '分支' || cells[0] === '场景') continue;
    count += 1;
  }
  return count;
}

function expectedCatalog(taxonomy) {
  const out = [];
  out.push('<!-- 本文件由 `node tests/check-feature-map.mjs --write` 生成，请勿手改。 -->');
  out.push('');
  out.push('# 功能目录');
  out.push('');
  out.push('本目录是 mirador 的唯一功能台账：每个功能点对应一份规范、一份夹具、一个单元测试组和一条真实二进制/浏览器集成场景。');
  out.push('测试与夹具也按同一「功能大类 → 功能小类 → 功能点」层级组织，详见 [`tests/README.md`](../../tests/README.md)。');
  out.push('');
  out.push(`共 **${taxonomy.features.length}** 个功能点、**${taxonomy.categories.reduce((sum, category) => sum + category.subcategories.length, 0)}** 个功能小类、**${taxonomy.categories.length}** 个功能大类。`);
  out.push('');
  out.push('| 功能大类 | 功能小类数 | 功能点数 |');
  out.push('|---|---:|---:|');
  for (const category of taxonomy.categories) {
    const featureCount = category.subcategories.reduce((sum, subcategory) => sum + subcategory.features.length, 0);
    out.push(`| ${category.title}（\`${category.slug}\`） | ${category.subcategories.length} | ${featureCount} |`);
  }
  out.push('');
  for (const category of taxonomy.categories) {
    out.push(`## ${category.title}（\`${category.slug}\`）`);
    out.push('');
    for (const subcategory of category.subcategories) {
      out.push(`### ${subcategory.title}（\`${subcategory.slug}\`）`);
      out.push('');
      out.push('| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |');
      out.push('|---|---|---|---|---|');
      for (const feature of subcategory.features) {
        const spec = `${feature.category}/${feature.subcategory}/${feature.id}.md`;
        const fixture = `../../tests/fixtures/${feature.category}/${feature.subcategory}/${feature.id}`;
        const unit = `../../tests/unit_${feature.category}.rs`;
        const integration = `../../tests/integration/${feature.category}/${feature.subcategory}.mjs`;
        out.push(`| **${feature.id}** ${feature.title} | [规范](${spec}) | [夹具](${fixture}) | [单元](${unit}) | [集成](${integration}) |`);
      }
      out.push('');
    }
  }
  return out.join('\n');
}

async function main() {
  const taxonomy = loadTaxonomy();
  const scenarios = await loadIntegrationScenarios();
  if (onlyCategory && !taxonomy.categories.some((category) => category.slug === onlyCategory)) {
    throw new Error(`unknown category: ${onlyCategory}`);
  }
  const checkedFeatures = onlyCategory
    ? taxonomy.features.filter((feature) => feature.category === onlyCategory)
    : taxonomy.features;

  const specFiles = walk(FEATURES_DIR, (name) => name.endsWith('.md') && name !== 'README.md');
  const specs = new Map();
  for (const file of specFiles) {
    const text = readText(file);
    const parsed = parseFrontmatter(text);
    if (!parsed) {
      fail(`spec has no frontmatter: ${rel(file)}`);
      continue;
    }
    const id = parsed.data.id;
    if (!FEATURE_ID.test(id || '')) {
      fail(`spec has invalid id ${JSON.stringify(id)}: ${rel(file)}`);
      continue;
    }
    if (specs.has(id)) {
      fail(`duplicate spec id ${id}: ${specs.get(id).file} and ${rel(file)}`);
      continue;
    }
    specs.set(id, { file, rel: rel(file), parsed });
  }

  const taxonomyIds = new Set(checkedFeatures.map((feature) => feature.id));
  for (const feature of checkedFeatures) {
    const expectedSpec = `docs/features/${feature.category}/${feature.subcategory}/${feature.id}.md`;
    const spec = specs.get(feature.id);
    if (!spec) {
      fail(`${feature.id}: missing spec ${expectedSpec}`);
      continue;
    }
    if (spec.rel !== expectedSpec) {
      fail(`${feature.id}: spec is at ${spec.rel}, expected ${expectedSpec}`);
    }
    const fm = spec.parsed.data;
    const expectedFixture = `tests/fixtures/${feature.category}/${feature.subcategory}/${feature.id}`;
    const expectedIntegration = `tests/integration/${feature.category}/${feature.subcategory}.mjs`;
    const expectedUnitPrefix = `tests/unit_${feature.category}.rs::${feature.subcategory}::`;
    if (fm.fixture !== expectedFixture) fail(`${feature.id}: frontmatter fixture must be ${expectedFixture}`);
    if (fm.integration !== expectedIntegration) fail(`${feature.id}: frontmatter integration must be ${expectedIntegration}`);
    if (!String(fm.unit || '').startsWith(expectedUnitPrefix)) {
      fail(`${feature.id}: frontmatter unit must start with ${expectedUnitPrefix}`);
    }
    const body = spec.parsed.body;
    for (const heading of REQUIRED_HEADINGS) {
      if (!new RegExp(`^${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'm').test(body)) {
        fail(`${feature.id}: spec missing heading ${heading}`);
      }
    }
    const rows = branchCount(body);
    if (rows < 2) fail(`${feature.id}: branch matrix needs at least 2 data rows (found ${rows})`);

    const fixtureDir = join(FIXTURES_DIR, feature.category, feature.subcategory, feature.id);
    if (!existsSync(join(fixtureDir, 'README.md'))) fail(`${feature.id}: missing ${expectedFixture}/README.md`);
    if (!existsSync(join(fixtureDir, 'root')) || !statSync(join(fixtureDir, 'root')).isDirectory()) {
      fail(`${feature.id}: missing ${expectedFixture}/root/`);
    }

    const scenario = scenarios.get(feature.id);
    if (!scenario) {
      fail(`${feature.id}: missing integration scenario in ${expectedIntegration}`);
    } else if (`${scenario.category}/${scenario.subcategory}` !== `${feature.category}/${feature.subcategory}`) {
      fail(`${feature.id}: integration scenario is in ${scenario.module}, expected ${expectedIntegration}`);
    }

    if (fm.unit) {
      const [unitFile, subcategory, moduleName] = String(fm.unit).split('::');
      const unitPath = join(REPO, unitFile);
      const rootPath = join(HERE, `unit_${feature.category}.rs`);
      if (!existsSync(rootPath)) {
        fail(`${feature.id}: missing unit entrypoint ${rel(rootPath)}`);
      } else {
        const rootText = readText(rootPath);
        if (!rootText.includes(`mod ${subcategory};`) && !rootText.includes(`mod ${subcategory} `)) {
          fail(`${feature.id}: ${rel(rootPath)} must declare mod ${subcategory};`);
        }
      }
      const moduleFile = join(HERE, 'unit', feature.category, `${subcategory}.rs`);
      if (!existsSync(moduleFile)) {
        fail(`${feature.id}: missing unit module file ${rel(moduleFile)}`);
      } else if (!new RegExp(`\\bmod\\s+${moduleName}\\b`).test(readText(moduleFile))) {
        fail(`${feature.id}: ${rel(moduleFile)} must contain mod ${moduleName}`);
      }
      if (!unitFile || unitFile !== `tests/unit_${feature.category}.rs`) {
        fail(`${feature.id}: unit file must be tests/unit_${feature.category}.rs`);
      }
    } else {
      fail(`${feature.id}: frontmatter unit is empty`);
    }
  }

  if (!onlyCategory) {
    for (const id of specs.keys()) {
      if (!taxonomyIds.has(id)) fail(`orphan spec not in taxonomy: ${specs.get(id).rel}`);
    }
    for (const id of scenarios.keys()) {
      if (!taxonomyIds.has(id)) fail(`orphan integration scenario not in taxonomy: ${id}`);
    }
  }

  const expectedCatalogText = expectedCatalog(taxonomy);
  if (write) {
    mkdirSync(FEATURES_DIR, { recursive: true });
    writeFileSync(CATALOG, `${expectedCatalogText}\n`);
    console.log(`wrote ${rel(CATALOG)}`);
  } else if (!onlyCategory && !existsSync(CATALOG)) {
    fail(`missing ${rel(CATALOG)}; run node tests/check-feature-map.mjs --write`);
  } else if (!onlyCategory && readText(CATALOG).trimEnd() !== expectedCatalogText.trimEnd()) {
    fail(`${rel(CATALOG)} is out of date; run node tests/check-feature-map.mjs --write`);
  }

  if (errors.length) {
    console.error(`feature map check failed (${errors.length} issue(s)):`);
    for (const message of errors) console.error(`  - ${message}`);
    process.exit(1);
  }
  const specsWithRows = [...specs.values()].reduce((sum, spec) => sum + branchCount(spec.parsed.body), 0);
  console.log(`feature map OK: ${taxonomy.categories.length} categories, ${taxonomy.categories.reduce((sum, category) => sum + category.subcategories.length, 0)} subcategories, ${taxonomy.features.length} features, ${specsWithRows} branch rows, ${scenarios.size} integration scenarios${onlyCategory ? ` (checked category ${onlyCategory}: ${checkedFeatures.length} features)` : ''}`);
}

await main();
