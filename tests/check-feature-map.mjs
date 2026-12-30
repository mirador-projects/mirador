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
//
// Branch matrices are checked structurally and by automation claim:
//   - header must have 4 columns and end with the `自动化` column
//   - every data row must have 4 cells (escape literal `|` as `\|` in cells)
//   - the automation cell uses a controlled vocabulary with optional
//     parenthetical qualifiers (e.g. `集成（浏览器）`), separated by `+`/`/`/`、`
//   - `单元` must resolve to a feature unit module with at least one test
//   - `集成` is backed by the feature integration scenario (checked above)
//   - `浏览器` requires a browser-enabled feature scenario (`browser !== false`)
//   - `跨层契约脚本` requires the feature ID in tests/check-source-contracts.mjs
// Other controlled tokens (`HTTP`/`静态`/`CI`/`纯函数`/`真实运行`/`启动失败`/
// `播放条件`/`手动探针`) are vocabulary/structure only; the gate does not
// pretend to execute CI, static checks or manual probes.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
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
  walkFeatureFiles,
  walkModuleFiles,
} from './support/layout.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = dirname(HERE);
const TAXONOMY = join(HERE, 'feature-taxonomy.json');
const FEATURES_DIR = join(REPO, 'docs', 'features');
const FIXTURES_DIR = join(HERE, 'fixtures');
const INTEGRATION_DIR = join(HERE, 'integration');
const CONTRACTS = join(HERE, 'check-source-contracts.mjs');
const CATALOG = join(FEATURES_DIR, 'README.md');
const REQUIRED_HEADINGS = ['## 行为', '## 分支矩阵', '## 验证映射'];
const AUTOMATION_TOKENS = [
  '单元',
  '集成',
  '浏览器',
  'HTTP',
  '跨层契约脚本',
  '静态',
  'CI',
  '纯函数',
  '真实运行',
  '启动失败',
  '播放条件',
  '手动探针',
];
const AUTOMATION_ALIASES = new Map([
  ['源码契约', '跨层契约脚本'],
  ['跨层契约', '跨层契约脚本'],
  ['静态检查', '静态'],
  ['静态门禁', '静态'],
  ['静态断言', '静态'],
  ['浏览器集成', '浏览器'],
]);
const AUTOMATION_CANDIDATES = [...new Set([...AUTOMATION_TOKENS, ...AUTOMATION_ALIASES.keys()])]
  .sort((left, right) => right.length - left.length);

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
        if (!isValidFeatureId(feature.id)) {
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

async function loadIntegrationScenarios() {
  const scenarios = new Map();
  for (const file of walkModuleFiles(INTEGRATION_DIR)) {
    const moduleRel = rel(file);
    const parts = parseModuleRel(moduleRelPath(INTEGRATION_DIR, file));
    if (!parts) {
      fail(`integration module must be tests/integration/<category>/<subcategory>.mjs: ${moduleRel}`);
      continue;
    }
    let loaded;
    try {
      loaded = await importFeatureModule(file);
    } catch (error) {
      fail(`integration import failed: ${moduleRel}: ${error.message}`);
      continue;
    }
    if (!Array.isArray(loaded.features)) {
      fail(`integration module must export features: ${moduleRel}`);
      continue;
    }
    for (const feature of loaded.features) {
      if (!isValidFeatureId(feature.id)) {
        fail(`integration scenario has invalid id in ${moduleRel}: ${JSON.stringify(feature.id)}`);
        continue;
      }
      if (scenarios.has(feature.id)) {
        fail(`duplicate integration scenario ${feature.id} in ${scenarios.get(feature.id).module} and ${moduleRel}`);
        continue;
      }
      scenarios.set(feature.id, { module: moduleRel, category: parts.category, subcategory: parts.subcategory, feature });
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
  return { data, body: lines.slice(end + 1).join('\n'), bodyStartLine: end + 2 };
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Split a Markdown table row while keeping `\|` escapes inside one cell. */
function splitTableRow(line) {
  const cells = [];
  let current = '';
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index];
    if (ch === '\\' && line[index + 1] === '|') {
      current += '\\|';
      index += 1;
      continue;
    }
    if (ch === '|') {
      cells.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current);
  return cells.slice(1, -1).map((cell) => cell.trim());
}

function splitAutomationClauses(cell) {
  const clauses = [];
  let current = '';
  let paren = 0;
  let tick = false;
  for (const ch of cell) {
    if (ch === '`') tick = !tick;
    if (!tick) {
      if (ch === '（' || ch === '(') paren += 1;
      else if (ch === '）' || ch === ')') paren -= 1;
    }
    if (!tick && paren === 0 && (ch === '+' || ch === '/' || ch === '、')) {
      clauses.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  clauses.push(current.trim());
  return clauses;
}

function parseAutomationCell(cell) {
  if (!cell.trim()) return { error: 'automation cell is empty' };
  const tokens = [];
  for (const raw of splitAutomationClauses(cell)) {
    if (!raw) return { error: 'empty clause' };
    let remainder = raw;
    let token = null;
    for (const candidate of AUTOMATION_CANDIDATES) {
      const after = remainder.slice(candidate.length);
      if (
        remainder === candidate
        || remainder.startsWith(`${candidate}（`)
        || remainder.startsWith(`${candidate}(`)
        || (remainder.startsWith(candidate) && /^\s/.test(after))
      ) {
        token = AUTOMATION_ALIASES.get(candidate) || candidate;
        remainder = after;
        break;
      }
    }
    if (!token) return { error: `unknown automation token in clause ${JSON.stringify(raw)}` };
    while (remainder.trim().length > 0) {
      remainder = remainder.trimStart();
      const open = remainder[0];
      if (open !== '（' && open !== '(') {
        return { error: `free text outside qualifier in clause ${JSON.stringify(raw)}` };
      }
      let depth = 0;
      let tick = false;
      let index = 0;
      for (; index < remainder.length; index += 1) {
        const ch = remainder[index];
        if (ch === '`') tick = !tick;
        if (!tick) {
          if (ch === '（' || ch === '(') depth += 1;
          else if (ch === '）' || ch === ')') {
            depth -= 1;
            if (depth === 0) break;
          }
        }
      }
      if (index >= remainder.length) {
        return { error: `unclosed qualifier in clause ${JSON.stringify(raw)}` };
      }
      remainder = remainder.slice(index + 1);
    }
    tokens.push(token);
  }
  return { tokens };
}

function parseBranchMatrix(body, featureId, bodyStartLine = 1) {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === '## 分支矩阵');
  if (start < 0) return { rows: [], errors: [`${featureId}: missing ## 分支矩阵`] };
  const rows = [];
  const errors = [];
  let header = null;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (line.startsWith('## ')) break;
    if (!line.startsWith('|')) continue;
    const lineNo = bodyStartLine + index;
    if (!line.endsWith('|')) {
      errors.push(`${featureId}: branch matrix row L${lineNo} must start and end with |`);
      continue;
    }
    const cells = splitTableRow(line);
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue;
    if (cells[0] === '分支' || cells[0] === '场景') {
      header = cells;
      if (header.length !== 4) {
        errors.push(`${featureId}: branch matrix header L${lineNo} must have 4 columns (found ${header.length})`);
      }
      if (header[3] !== '自动化') {
        errors.push(`${featureId}: branch matrix header L${lineNo} must end with the 自动化 column`);
      }
      continue;
    }
    if (!header) {
      errors.push(`${featureId}: branch matrix row L${lineNo} appears before the header`);
      continue;
    }
    if (cells.length !== header.length) {
      errors.push(
        `${featureId}: branch matrix row L${lineNo} has ${cells.length} cells, expected ${header.length} (escape literal | as \\| in table cells)`,
      );
      continue;
    }
    const automation = cells[3];
    const parsed = parseAutomationCell(automation);
    if (parsed.error) {
      errors.push(`${featureId}: branch matrix automation L${lineNo} is invalid (${parsed.error}): ${automation}`);
      continue;
    }
    rows.push({ lineNo, automation, tokens: parsed.tokens });
  }
  if (!header) errors.push(`${featureId}: branch matrix must have a table header with an 自动化 column`);
  return { rows, errors };
}

function countRustTests(text) {
  return (text.match(/#\[\s*(?:tokio::)?test\b/g) || []).length;
}

/** Find the closing brace of an inline Rust module; skips comments/strings/chars. */
function findMatchingBrace(text, openIndex) {
  let depth = 0;
  let index = openIndex;
  while (index < text.length) {
    const ch = text[index];
    const next = text[index + 1];
    if (ch === '/' && next === '/') {
      const newline = text.indexOf('\n', index);
      if (newline < 0) return -1;
      index = newline + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      let nest = 1;
      index += 2;
      while (index < text.length && nest > 0) {
        if (text[index] === '/' && text[index + 1] === '*') {
          nest += 1;
          index += 2;
        } else if (text[index] === '*' && text[index + 1] === '/') {
          nest -= 1;
          index += 2;
        } else {
          index += 1;
        }
      }
      continue;
    }
    if ((ch === 'r' || (ch === 'b' && next === 'r'))) {
      let cursor = index + (ch === 'b' ? 2 : 1);
      let hashes = 0;
      while (text[cursor] === '#') {
        hashes += 1;
        cursor += 1;
      }
      if (text[cursor] === '"') {
        cursor += 1;
        const closer = `"${'#'.repeat(hashes)}`;
        const end = text.indexOf(closer, cursor);
        if (end < 0) return -1;
        index = end + closer.length;
        continue;
      }
    }
    if (ch === '"') {
      index += 1;
      while (index < text.length) {
        if (text[index] === '\\') {
          index += 2;
          continue;
        }
        if (text[index] === '"') {
          index += 1;
          break;
        }
        index += 1;
      }
      continue;
    }
    if (ch === "'") {
      if (text[index + 1] === '\\') {
        index += 2;
        if (text[index] === "'") index += 1;
        continue;
      }
      if (index + 2 < text.length && text[index + 2] === "'") {
        index += 3;
        continue;
      }
      index += 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
    index += 1;
  }
  return -1;
}

/** Resolve a frontmatter unit module and count its Rust tests. */
function resolveUnitModuleTests(feature, fm) {
  const [unitFile, subcategory, moduleName] = String(fm.unit || '').split('::');
  if (!unitFile || !subcategory || !moduleName) {
    return { ok: false, tests: 0, reason: 'frontmatter unit is malformed' };
  }
  const moduleFile = join(HERE, 'unit', feature.category, `${subcategory}.rs`);
  if (!existsSync(moduleFile)) {
    return { ok: false, tests: 0, reason: `missing unit module file ${rel(moduleFile)}` };
  }
  const source = readText(moduleFile);
  const name = escapeRegExp(moduleName);
  const pathMatch = new RegExp(
    `#\\[path\\s*=\\s*"([^"]+)"\\]\\s*(?:pub(?:\\([^)]*\\))?\\s+)?mod\\s+${name}\\s*;`,
  ).exec(source);
  if (pathMatch) {
    const file = join(dirname(moduleFile), pathMatch[1]);
    if (!existsSync(file)) {
      return { ok: false, tests: 0, reason: `missing unit module file ${rel(file)}` };
    }
    return { ok: true, tests: countRustTests(readText(file)), file };
  }
  const inlineMatch = new RegExp(
    `(?:^|\\n)\\s*(?:pub(?:\\([^)]*\\))?\\s+)?mod\\s+${name}\\s*\\{`,
  ).exec(source);
  if (inlineMatch) {
    const openIndex = source.indexOf('{', inlineMatch.index + inlineMatch[0].length - 1);
    const endIndex = findMatchingBrace(source, openIndex);
    if (endIndex < 0) {
      return { ok: false, tests: 0, reason: `unbalanced inline module ${moduleName} in ${rel(moduleFile)}` };
    }
    return {
      ok: true,
      tests: countRustTests(source.slice(openIndex, endIndex + 1)),
      file: moduleFile,
    };
  }
  return { ok: false, tests: 0, reason: `cannot resolve unit module ${moduleName} in ${rel(moduleFile)}` };
}

function contractHasFeature(contractText, id) {
  // Only an actual check-group label counts: a feature id mentioned in a
  // comment or description is not a cross-layer contract. Helper groups use
  // `group('ID' ...)`; assertions pass the same id as their first argument.
  const call = new RegExp(
    `(?:group|check|includes|excludes|cssChecks|cssBlockChecks)\\(\\s*['"]${escapeRegExp(id)}['"]`,
  );
  // Comments must not satisfy the contract claim; strip line/block comments
  // before matching the real helper calls.
  // Strip whole-line comments first (contract comments may quote `/**` or a
  // fake `check(...)` example), then block comments; real helper calls stay.
  const code = contractText
    .replace(/^\s*\/\/[^\n]*\n?/gm, '')
    .replace(/^\s*\/\*[\s\S]*?\*\//gm, '');
  return call.test(code);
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
    const cells = splitTableRow(line);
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
        const paths = featurePaths(feature);
        const spec = paths.spec.replace(/^docs\/features\//, '');
        out.push(`| **${feature.id}** ${feature.title} | [规范](${spec}) | [夹具](../../${paths.fixture}) | [单元](../../${paths.unitEntry}) | [集成](../../${paths.integration}) |`);
      }
      out.push('');
    }
  }
  return out.join('\n');
}

async function main() {
  const taxonomy = loadTaxonomy();
  const scenarios = await loadIntegrationScenarios();
  let contractText = '';
  try {
    contractText = readText(CONTRACTS);
  } catch (error) {
    fail(`cannot read ${rel(CONTRACTS)}: ${error.message}`);
  }
  if (onlyCategory && !taxonomy.categories.some((category) => category.slug === onlyCategory)) {
    throw new Error(`unknown category: ${onlyCategory}`);
  }
  const checkedFeatures = onlyCategory
    ? taxonomy.features.filter((feature) => feature.category === onlyCategory)
    : taxonomy.features;

  const specFiles = walkFeatureFiles(FEATURES_DIR, (name) => name.endsWith('.md') && name !== 'README.md');
  const specs = new Map();
  for (const file of specFiles) {
    const text = readText(file);
    const parsed = parseFrontmatter(text);
    if (!parsed) {
      fail(`spec has no frontmatter: ${rel(file)}`);
      continue;
    }
    const id = parsed.data.id;
    if (!isValidFeatureId(id)) {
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
    const featureLayout = featurePaths(feature);
    const expectedSpec = featureLayout.spec;
    const spec = specs.get(feature.id);
    if (!spec) {
      fail(`${feature.id}: missing spec ${expectedSpec}`);
      continue;
    }
    if (spec.rel !== expectedSpec) {
      fail(`${feature.id}: spec is at ${spec.rel}, expected ${expectedSpec}`);
    }
    const fm = spec.parsed.data;
    const expectedFixture = featureLayout.fixture;
    const expectedIntegration = featureLayout.integration;
    const expectedUnitPrefix = featureLayout.unitPrefix;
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
    const matrix = parseBranchMatrix(body, feature.id, spec.parsed.bodyStartLine);
    for (const message of matrix.errors) fail(message);
    const rows = matrix.rows.length;
    if (rows < 2) fail(`${feature.id}: branch matrix needs at least 2 data rows (found ${rows})`);

    const fixtureDir = fixtureDirFor(FIXTURES_DIR, feature);
    const missingFixture = missingFixtureParts(fixtureDir);
    if (missingFixture.includes('README.md')) fail(`${feature.id}: missing ${expectedFixture}/README.md`);
    if (missingFixture.includes('root/')) fail(`${feature.id}: missing ${expectedFixture}/root/`);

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
      if (!unitFile || unitFile !== featureLayout.unitEntry) {
        fail(`${feature.id}: unit file must be tests/unit_${feature.category}.rs`);
      }
    } else {
      fail(`${feature.id}: frontmatter unit is empty`);
    }

    const unitInfo = resolveUnitModuleTests(feature, fm);
    const contractHasId = contractHasFeature(contractText, feature.id);
    for (const row of matrix.rows) {
      for (const token of row.tokens) {
        if (token === '单元' && (!unitInfo.ok || unitInfo.tests < 1)) {
          fail(
            `${feature.id}: branch matrix L${row.lineNo} claims 单元 but ${
              unitInfo.ok
                ? `unit module ${rel(unitInfo.file)} has no #[test]`
                : unitInfo.reason
            }`,
          );
        }
        if (token === '浏览器' && (!scenario || scenario.feature.browser === false)) {
          fail(
            `${feature.id}: branch matrix L${row.lineNo} claims 浏览器 but the integration scenario is not browser-enabled: ${row.automation}`,
          );
        }
        if (token === '跨层契约脚本' && !contractHasId) {
          fail(
            `${feature.id}: branch matrix L${row.lineNo} claims 跨层契约脚本 but ${rel(CONTRACTS)} has no ${feature.id} check group: ${row.automation}`,
          );
        }
      }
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
