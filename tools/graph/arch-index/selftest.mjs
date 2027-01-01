#!/usr/bin/env node
// 快速自检：重建功能映射 + 校验 query 目标 + css-map 真实示例 + 退役项检查。
// 仅本地快速检查，不替代 tests/check-feature-map.mjs / tests/run-all.sh。
// 用法：node tools/graph/arch-index/selftest.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.on('warning', () => {});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const failures = [];
function check(name, ok, detail = '') {
  if (ok) {
    console.log('ok   ' + name);
  } else {
    console.log('FAIL ' + name + (detail ? ' — ' + detail : ''));
    failures.push(name);
  }
}
function runNode(args) {
  return spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
function readRel(file) {
  return readFileSync(join(ROOT, file), 'utf8');
}
function parseJsonResult(result, label) {
  if (result.status !== 0) {
    check(label + ' 退出码 0', false, (result.stderr || '').trim().slice(0, 300));
    return null;
  }
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    check(label + ' JSON 可解析', false, String(error.message || error));
    return null;
  }
}
function lineAt(file, lineNo) {
  return (readRel(file).split(/\r?\n/)[lineNo - 1] || '').trim();
}

// 1) 退役文件与旧代码依赖
for (const retired of ['preflight.mjs', 'health.mjs', 'setup.sh', 'cocoindex.settings.yml']) {
  check('已删除 ' + retired, !existsSync(join(ROOT, 'tools/graph/arch-index', retired)));
}
for (const codeFile of ['build.mjs', 'query.mjs', 'css-map.mjs']) {
  const text = readRel('tools/graph/arch-index/' + codeFile);
  check(codeFile + ' 不依赖旧工具', !/scip|cocoindex|\bccc\b|preflight\.mjs|health\.mjs|setup\.sh|node:sqlite/i.test(text));
}

// 2) 重建功能映射并与权威门禁/ taxonomy 对齐
const taxonomy = JSON.parse(readRel('tests/feature-taxonomy.json'));
let taxonomyFeatures = 0;
for (const category of taxonomy.categories) {
  for (const subcategory of category.subcategories) taxonomyFeatures += subcategory.features.length;
}
const build = runNode(['tools/graph/arch-index/build.mjs']);
check('build.mjs 退出码 0', build.status === 0, (build.stderr || '').trim().slice(0, 300));
let built = null;
try {
  built = JSON.parse(build.stdout);
} catch (error) {
  check('build.mjs 输出 JSON', false, String(error.message || error));
}
if (built) {
  check('构建功能点数 = taxonomy（' + taxonomyFeatures + '）', built.features === taxonomyFeatures, 'built=' + built.features);
  check('构建警告为 0', built.warnings === 0, 'warnings=' + built.warnings);
  check('97 个功能点（当前基线）', taxonomyFeatures === 97 && built.features === 97, 'taxonomy=' + taxonomyFeatures + ' built=' + built.features);
  check('.arch-index 生成 features.json', existsSync(join(ROOT, '.arch-index/features.json')));
  check('.arch-index 生成 features.jsonl', existsSync(join(ROOT, '.arch-index/features.jsonl')));
  check('.arch-index 生成 ARCHITECTURE_INDEX.md', existsSync(join(ROOT, '.arch-index/ARCHITECTURE_INDEX.md')));
}
const index = JSON.parse(readRel('.arch-index/features.json'));
const mapGate = runNode(['tests/check-feature-map.mjs']);
check('tests/check-feature-map.mjs 通过', mapGate.status === 0, (mapGate.stderr || mapGate.stdout || '').trim().slice(0, 300));
const gateMatch = /(\d+) features/.exec(mapGate.stdout || '');
const gateFeatures = gateMatch ? Number(gateMatch[1]) : -1;
check('功能点数量与 check-feature-map 不冲突（' + gateFeatures + '）', gateFeatures === index.counts.features && gateFeatures === taxonomyFeatures);

// 3) feature BRW-10 完整输出
const featureText = runNode(['tools/graph/arch-index/query.mjs', 'feature', 'BRW-10']);
check('query feature BRW-10 退出码 0', featureText.status === 0);
const ft = featureText.stdout || '';
for (const needle of [
  'BRW-10 — 全局搜索',
  '规范: docs/features/browse/search/BRW-10.md',
  '夹具: tests/fixtures/browse/search/BRW-10/',
  '单元: tests/unit/browse/search.rs',
  '集成: tests/integration/browse/search.mjs',
  '产物检查:',
  '规范提到的源文件/路径',
]) {
  check('feature BRW-10 包含 ' + needle, ft.includes(needle));
}
check('feature BRW-10 无 MISS 产物', !/\bMISS\b/.test(ft));
const featureJsonRes = runNode(['tools/graph/arch-index/query.mjs', 'feature', 'BRW-10', '--json']);
const featureJson = parseJsonResult(featureJsonRes, 'feature BRW-10 --json');
if (featureJson) {
  check('BRW-10 规范提及含 src/http/search/mod.rs', featureJson.mentionedSourcePaths.includes('src/http/search/mod.rs'));
  check('BRW-10 规范提及含 web/src/global-search/index.ts', featureJson.mentionedSourcePaths.includes('web/src/global-search/index.ts'));
  check('BRW-10 四件套产物齐全', ['spec', 'fixture_readme', 'fixture_root', 'unit_source', 'integration'].every((kind) => featureJson.artifacts.some((artifact) => artifact.kind === kind && artifact.exists)));
}

// 4) source / impact 反查四件套
function sourceMatches(args, label) {
  const textRes = runNode(['tools/graph/arch-index/query.mjs', ...args]);
  const jsonRes = runNode(['tools/graph/arch-index/query.mjs', ...args, '--json']);
  check(label + ' 退出码 0', textRes.status === 0 && jsonRes.status === 0, (textRes.stderr || '').trim().slice(0, 200));
  const data = parseJsonResult(jsonRes, label + ' JSON');
  return { text: textRes.stdout || '', data };
}
const searchSource = sourceMatches(['source', 'src/http/search/mod.rs'], 'source src/http/search/mod.rs');
if (searchSource.data) {
  const ids = searchSource.data.matches.map((match) => match.id);
  for (const id of ['BRW-10', 'BRW-11', 'BRW-12']) {
    check('source src/http/search/mod.rs 列出 ' + id, ids.includes(id), 'ids=' + ids.join(','));
    const match = searchSource.data.matches.find((item) => item.id === id);
    if (match) {
      check(id + ' source 匹配四件套路径存在', Boolean(match.spec && match.fixture && match.unitSource && match.integration));
      check(id + ' source 产物齐全且存在', ['spec', 'fixture_readme', 'fixture_root', 'unit_source', 'integration'].every((kind) => match.artifacts.some((artifact) => artifact.kind === kind && artifact.exists)));
    }
    check('source 文本列出 ' + id + ' 的四件套', searchSource.text.includes(id) && searchSource.text.includes('规范:') && searchSource.text.includes('夹具:') && searchSource.text.includes('单元:') && searchSource.text.includes('集成:'));
  }
}
const indexSource = sourceMatches(['source', 'web/src/global-search/index.ts'], 'source web/src/global-search/index.ts');
if (indexSource.data) {
  const ids = indexSource.data.matches.map((match) => match.id);
  for (const id of ['BRW-04', 'BRW-10', 'BRW-11', 'BRW-12']) check('source web/src/global-search/index.ts 列出 ' + id, ids.includes(id), 'ids=' + ids.join(','));
}
const impactSource = sourceMatches(['impact', 'src/http/search/mod.rs'], 'impact src/http/search/mod.rs');
if (impactSource.data && searchSource.data) {
  check('impact 与 source 结果一致', JSON.stringify(impactSource.data.matches.map((m) => m.id)) === JSON.stringify(searchSource.data.matches.map((m) => m.id)));
}
const integrationSource = sourceMatches(['source', 'tests/integration/browse/search.mjs'], 'source tests/integration/browse/search.mjs');
if (integrationSource.data) {
  const ids = integrationSource.data.matches.map((match) => match.id);
  check('source 集成模块反查 BRW-10/11/12', ['BRW-10', 'BRW-11', 'BRW-12'].every((id) => ids.includes(id)), 'ids=' + ids.join(','));
}
const stats = parseJsonResult(runNode(['tools/graph/arch-index/query.mjs', 'stats', '--json']), 'stats --json');
if (stats) {
  check('stats 报告 97 个功能点且无警告', stats.counts.features === 97 && stats.warnings.length === 0);
}

// 5) css-map：文件、定义/使用示例、注释与边界
const cssOnDisk = readdirSync(join(ROOT, 'web/src/styles')).filter((name) => name.endsWith('.css')).sort().map((name) => 'web/src/styles/' + name);
const assetCssOnDisk = readdirSync(join(ROOT, 'assets')).filter((name) => name.endsWith('.css')).sort().map((name) => 'assets/' + name);
const allCssOnDisk = [...cssOnDisk, ...assetCssOnDisk].sort();
const cssFilesRes = runNode(['tools/graph/arch-index/css-map.mjs', 'files', '--json']);
const cssFilesJson = parseJsonResult(cssFilesRes, 'css-map files --json');
const cssFilesText = runNode(['tools/graph/arch-index/css-map.mjs', 'files']);
check('css-map files 退出码 0', cssFilesText.status === 0);
if (cssFilesJson) {
  const scanned = cssFilesJson.cssFiles.map((file) => file.file).sort();
  check('16 个 web/src/styles CSS 文件基线', cssOnDisk.length === 16, '磁盘=' + cssOnDisk.length);
  check('2 个 assets CSS 样式表基线', assetCssOnDisk.length === 2, '磁盘=' + assetCssOnDisk.length);
  check('全部 18 个样式表都被扫描', JSON.stringify(scanned) === JSON.stringify(allCssOnDisk), 'scanned=' + scanned.length + ' disk=' + allCssOnDisk.length);
  check('files 文本列出每个 CSS 文件', allCssOnDisk.every((file) => (cssFilesText.stdout || '').includes(file)));
  check('类与自定义属性均有定义', cssFilesJson.counts.classes > 0 && cssFilesJson.counts.classDefinitions > 0 && cssFilesJson.counts.variables > 0 && cssFilesJson.counts.varDefinitions > 0);
  check('扫描范围含 web/src TS/TSX/HTML、src Rust、assets SVG 与 tests', cssFilesJson.scan.files > 0 && Array.isArray(cssFilesJson.scan.scopes) && cssFilesJson.scan.scopes.some((scope) => scope.includes('web/src/**/*.{ts,tsx,html}')) && cssFilesJson.scan.scopes.some((scope) => scope === 'src/**/*.rs') && cssFilesJson.scan.scopes.some((scope) => scope === 'assets/**/*.svg') && cssFilesJson.scan.scopes.some((scope) => scope.startsWith('tests/**')));
  const rgAvailable = spawnSync('rg', ['--version'], { encoding: 'utf8' }).status === 0;
  check('字面匹配使用本机 rg', cssFilesJson.scan.matcher === 'rg' || !rgAvailable, 'matcher=' + cssFilesJson.scan.matcher);
  check('动态拼接边界线索已列出', Array.isArray(cssFilesJson.dynamicSites) && cssFilesJson.dynamicSites.length > 0);
  check('动态线索含 el() 模板拼接', cssFilesJson.dynamicSites.some((site) => site.file === 'web/src/global-search/view/rows.ts' && site.text.includes("el('a'")), JSON.stringify(cssFilesJson.dynamicSites.slice(0, 3)));
  check('动态拼接边界提示存在', typeof cssFilesJson.boundary.note === 'string' && cssFilesJson.boundary.note.includes('字面匹配边界'));
}

const classJson = parseJsonResult(runNode(['tools/graph/arch-index/css-map.mjs', 'usages', 'gs-flat-row', '--json']), 'usages gs-flat-row --json');
if (classJson) {
  check('gs-flat-row 被识别为类选择器', classJson.kind === 'class');
  check('gs-flat-row 定义在 search.css', classJson.definitions.length > 0 && classJson.definitions.every((def) => def.file === 'web/src/styles/search.css'));
  check('gs-flat-row 每个定义行都确实含该类选择器', classJson.definitions.every((def) => lineAt(def.file, def.line).includes('.gs-flat-row')), JSON.stringify(classJson.definitions.slice(0, 2)));
  check('gs-flat-row 使用点含 web/src/global-search/view/rows.ts', classJson.usages.some((usage) => usage.file === 'web/src/global-search/view/rows.ts' && lineAt(usage.file, usage.line).includes('gs-flat-row')));
  check('gs-flat-row 字面使用全部可核对', classJson.usages.every((usage) => lineAt(usage.file, usage.line).includes('gs-flat-row')));
  const classText = runNode(['tools/graph/arch-index/css-map.mjs', 'usages', 'gs-flat-row']);
  check('usages gs-flat-row 文本输出定义与使用', classText.status === 0 && (classText.stdout || '').includes('web/src/styles/search.css:') && (classText.stdout || '').includes('web/src/global-search/view/rows.ts:'));
}

const varJson = parseJsonResult(runNode(['tools/graph/arch-index/css-map.mjs', 'usages', '--gs-flat-row-h', '--json']), 'usages --gs-flat-row-h --json');
if (varJson) {
  check('--gs-flat-row-h 被识别为变量', varJson.kind === 'variable');
  check('--gs-flat-row-h 定义在 search.css（44px/48px 两处）', varJson.definitions.length >= 2 && varJson.definitions.every((def) => def.file === 'web/src/styles/search.css' && lineAt(def.file, def.line).includes('--gs-flat-row-h:')));
  check('--gs-flat-row-h CSS var() 引用被收录', varJson.usages.some((usage) => usage.via === 'css' && usage.file === 'web/src/styles/search.css' && lineAt(usage.file, usage.line).includes('var(--gs-flat-row-h)')));
  const viewUsage = varJson.usages.filter((usage) => usage.file === 'web/src/global-search/view/rows.ts');
  check('--gs-flat-row-h 在 view/rows.ts 有源码字面使用', viewUsage.length > 0 && viewUsage.every((usage) => lineAt(usage.file, usage.line).includes('--gs-flat-row-h')));
  const viewLines = readRel('web/src/global-search/view/rows.ts').split(/\r?\n/);
  const commentLines = [];
  viewLines.forEach((line, index) => {
    if (line.includes('--gs-flat-row-h') && /^\s*(?:\/\*|\*|\/\/)/.test(line)) commentLines.push(index + 1);
  });
  const usedViewLines = new Set(varJson.usages.filter((usage) => usage.file === 'web/src/global-search/view/rows.ts').map((usage) => usage.line));
  check('--gs-flat-row-h 注释行未计入使用', commentLines.every((line) => !usedViewLines.has(line)) && viewUsage.every((usage) => !/^\s*(?:\/\*|\*|\/\/)/.test(usage.text)), 'commentLines=' + commentLines.join(',') + ' used=' + [...usedViewLines].join(','));
  check('--* 变量未被误当 class', classJson && !classJson.definitions.some((def) => lineAt(def.file, def.line).includes('--gs-flat-row-h')));
}

const searchJson = parseJsonResult(runNode(['tools/graph/arch-index/css-map.mjs', 'search', 'gs-flat', '--json']), 'search gs-flat --json');
if (searchJson) {
  check('search 命中类 gs-flat-row / gs-flat-list', ['gs-flat-row', 'gs-flat-list'].every((name) => searchJson.classes.some((item) => item.name === name)));
  check('search 命中 --gs-flat-* 全部变量', ['--gs-flat-row-h', '--gs-flat-file-col', '--gs-flat-line-col', '--gs-flat-col-gap'].every((name) => searchJson.variables.some((item) => item.name === name)));
}
const searchExactJson = parseJsonResult(runNode(['tools/graph/arch-index/css-map.mjs', 'search', 'gs-flat-row', '--json']), 'search gs-flat-row --json');
if (searchExactJson) {
  check('search gs-flat-row 命中类 gs-flat-row 与变量 --gs-flat-row-h', searchExactJson.classes.some((item) => item.name === 'gs-flat-row') && searchExactJson.variables.some((item) => item.name === '--gs-flat-row-h'));
}
const assetUsageJson = parseJsonResult(runNode(['tools/graph/arch-index/css-map.mjs', 'usages', 'file-type-icon', '--json']), 'usages file-type-icon --json');
if (assetUsageJson) {
  check('file-type-icon 定义来自样式表', assetUsageJson.definitions.some((def) => def.file.startsWith('web/src/styles/')));
  const svgUsages = assetUsageJson.usages.filter((usage) => usage.file.startsWith('assets/file-icons/') && usage.file.endsWith('.svg'));
  check('file-type-icon 使用点含 assets/**/*.svg', svgUsages.length === 40 && svgUsages.every((usage) => lineAt(usage.file, usage.line).includes('file-type-icon')), 'svg=' + svgUsages.length);
  check('file-type-icon 使用点含 tests/**', assetUsageJson.usages.some((usage) => usage.file.startsWith('tests/')));
}
const testOnlyUsageJson = parseJsonResult(runNode(['tools/graph/arch-index/css-map.mjs', 'usages', 'contains-task-list', '--json']), 'usages contains-task-list --json');
if (testOnlyUsageJson) {
  check('仅在 tests/ 出现的类被识别为已使用', testOnlyUsageJson.definitions.length > 0 && testOnlyUsageJson.usages.length > 0 && testOnlyUsageJson.usages.every((usage) => usage.file.startsWith('tests/')), 'defs=' + testOnlyUsageJson.definitions.length + ' usages=' + testOnlyUsageJson.usages.length);
}
const missingVar = parseJsonResult(runNode(['tools/graph/arch-index/css-map.mjs', 'usages', '--definitely-not-a-token', '--json']), 'usages 未命中变量 --json');
if (missingVar) check('未命中变量返回空定义/使用', missingVar.definitions.length === 0 && missingVar.usages.length === 0);

// 6) 汇总
console.log('');
if (failures.length) {
  console.error('selftest failed: ' + failures.length + ' 项失败: ' + failures.join('; '));
  process.exit(1);
}
console.log('selftest OK: ' + index.counts.features + ' features (check-feature-map ' + gateFeatures + '); CSS ' + allCssOnDisk.length + ' stylesheets, ' + (cssFilesJson ? cssFilesJson.counts.classes : '?') + ' classes, ' + (cssFilesJson ? cssFilesJson.counts.variables : '?') + ' variables; gs-flat-row 与 --gs-flat-row-h 定义/使用通过; 退役项已清理。');
