#!/usr/bin/env node
// Deterministic documentation consistency gate.
//
// Facts are computed from checked-in sources: feature taxonomy/gate output,
// web/src/contracts/*.json, actual repository files and scripts. This gate
// validates current counts, toolchain/engineering versions, contract values,
// command examples and stale/debt wording in the global entry documents.
//
// Every tracked entry document, docs/architecture.md, docs/features/** and
// tests/README.md is checked; there is no deferred path, allowlist or silent
// ignore marker.
//
// Usage:
//   node tests/check-doc-consistency.mjs            # strict gate
//   node tests/check-doc-consistency.mjs --selftest # negative/positive self-test
//   node tests/check-doc-consistency.mjs --stats    # facts + bare-wait stats

import { existsSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { REPO_ROOT, bareWaitSummary, collectFacts, factsSummary, walkFiles } from './doc-facts.mjs';

export const EXCLUDED_DOCS = ['CHANGELOG.md'];

function toPosix(value) {
  return value.split(sep).join('/');
}

export const DEBT_PATTERNS = [
  { label: '接受边界', re: /接受边界/g },
  { label: 'accepted-boundary', re: /accepted-boundary/gi },
  { label: '已知架构残留', re: /已知架构残留/g },
  { label: '已知残留', re: /已知残留/g },
  { label: '存量例外', re: /存量例外/g },
  { label: '已记录未修复', re: /已记录未修复/g },
  { label: '未修复', re: /未修复/g },
  { label: '待修复', re: /待修复/g },
  { label: '疑似缺陷', re: /疑似缺陷/g },
  { label: '债务', re: /债务/g },
  { label: '以后再做/再说/再改/再迁移', re: /以后(?:再|可|要|统一|迁移|处理|补|做|修|改)/g },
  { label: '后续再/迁移/补/处理/继续/A7', re: /后续(?:再|迁移|补|处理|继续|A7|统一|修复|完成|可)/g },
  { label: '暂不修复/处理/迁移/实现', re: /暂不(?:修复|处理|迁移|修改|实现|补齐|统一|解决)/g },
  { label: '待后续', re: /待后续/g },
  { label: '将来再', re: /将来再/g },
  { label: 'TODO/FIXME', re: /\b(?:TODO|FIXME)\b/g },
];

export const STALE_PATTERNS = [
  { label: 'examples/golden.rs 已删除', re: /examples\/golden\.rs/g },
  { label: 'tools/spike 已删除', re: /tools\/spike/g },
  { label: '.logs/audit 历史引用已删除', re: /\.logs\/audit\//g },
  { label: 'code-size-baseline.json 已删除', re: /code-size-baseline\.json/g },
  { label: '--allow-growth 已删除', re: /--allow-growth/g },
  { label: 'MIRADOR_DEV_SKIP_GATES 已删除', re: /MIRADOR_DEV_SKIP_GATES/g },
  { label: 'check-code-standards --update 已删除', re: /check-code-standards\.mjs\s+--update/g },
  { label: '旧全量耗时 284s', re: /\b284s\b/g },
  { label: '旧 warning 文案', re: /1 warning worth a look/g },
  { label: '旧裸等待计数', re: /\b98[03]\s*处/g },
  { label: 'arch-guard 写入守卫已删除', re: /arch-guard|arch_guard|写入守卫|图谱守卫|覆盖守卫/g },
];

export function countRules(facts) {
  return [
    { label: '功能点', re: /(?<!# )(\d+)\s*个?功能点/g, expected: facts.features },
    { label: '大类', re: /(\d+)\s*个(?:功能)?大类/g, expected: facts.categories },
    { label: '小类', re: /(\d+)\s*个(?:功能)?小类/g, expected: facts.subcategories },
    { label: '集成场景', re: /(\d+)\s*个?集成场景/g, expected: facts.integrationScenarios },
    { label: '分支行', re: /(\d+)\s*(?:条)?分支行/g, expected: facts.branchRows },
    { label: '场景模块', re: /(\d+)\s*个场景模块/g, expected: facts.scenarioModules },
    { label: '样式表', re: /(\d+)\s*个样式表/g, expected: facts.stylesheets },
    { label: '源码契约项数', re: /check-source-contracts\.mjs[^\n]{0,160}?(\d+)\s*项检查/g, expected: facts.sourceContracts },
    { label: '源码契约项数', re: /源码契约[^\n]{0,120}?(\d+)\s*项检查/g, expected: facts.sourceContracts },
    { label: 'COPY_FEEDBACK_MS', re: /COPY_FEEDBACK_MS\s*=\s*(\d+)/g, expected: facts.contracts.copyFeedbackMs },
    { label: '高亮 Worker 阈值 K', re: /单块 >(\d+)K 字符交 Worker/g, expected: facts.contracts.highlightSkipK },
    { label: '高亮共享阈值 K', re: /共享 (\d+)K 阈值复用/g, expected: facts.contracts.highlightSkipK },
    { label: '格式化语言家族数', re: /(\d+)\s*个(?:语言)?家族/g, expected: facts.contracts.formatFamilyCount },
  ];
}

export function versionRules(facts) {
  return [
    { label: 'Rust toolchain', re: /\bRust \*\*(\d+\.\d+\.\d+)\*\*/g, expected: facts.rustToolchain },
    { label: 'rust-toolchain.toml', re: /rust-toolchain\.toml`?\s*(\d+\.\d+\.\d+)/g, expected: facts.rustToolchain },
    { label: '固定 Rust', re: /固定 Rust (\d+\.\d+\.\d+)/g, expected: facts.rustToolchain },
    { label: 'Node.js', re: /Node\.js \*\*(\d+\.\d+\.\d+)\*\*/g, expected: facts.nodeVersion },
    { label: '.node-version', re: /\.node-version`?\s*(\d+\.\d+\.\d+)/g, expected: facts.nodeVersion },
    { label: '固定 Node', re: /固定 Node (\d+\.\d+\.\d+)/g, expected: facts.nodeVersion },
    { label: 'MSRV', re: /MSRV 为 Rust \*\*(\d+\.\d+\.\d+)\*\*/g, expected: facts.msrv },
    { label: 'rust-version', re: /rust-version\s*=\s*"(\d+\.\d+\.\d+)"/g, expected: facts.msrv },
    { label: '最低 Rust', re: /最低 Rust (\d+\.\d+\.\d+)/g, expected: facts.msrv },
    { label: 'msrv job', re: /`msrv`：Rust (\d+\.\d+)/g, expected: facts.msrv },
    { label: 'Repowise pin', re: /repowise==(\d+\.\d+\.\d+)/g, expected: facts.repowisePin },
    { label: 'Repowise version', re: /Repowise (\d+\.\d+\.\d+)/g, expected: facts.repowisePin },
  ];
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

function addMatches(violations, rel, text, rule, kind) {
  for (const match of text.matchAll(rule.re)) {
    if (String(match[1]) !== String(rule.expected)) {
      violations.push(`${rel}:${lineOf(text, match.index)} [${kind}] ${rule.label} 声称 ${match[0].trim()}，事实应为 ${rule.expected}`);
    }
  }
}

export function checkCargoCommandText(rel, text) {
  const violations = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!/\bcargo\s+/.test(line)) continue;
    const testLike = /\bcargo\s+(?:\+\d+\.\d+\.\d+\s+)?(?:test|clippy)\b/.test(line)
      || (/\bcargo\s+(?:\+\d+\.\d+\.\d+\s+)?check\b/.test(line) && line.includes('--all-targets'));
    if (testLike && !line.includes('--features test-support')) {
      violations.push(`${rel}:${index + 1} [命令] 测试/clippy/check 命令缺少 --features test-support：${line.trim().slice(0, 180)}`);
    }
    for (const match of line.matchAll(/\bcargo\s+build\s+--release\b[^`\n]*/g)) {
      if (match[0].includes('--features test-support')) {
        violations.push(`${rel}:${index + 1} [命令] 生产 release 构建不应带 --features test-support：${match[0].trim().slice(0, 180)}`);
      }
    }
  }
  return violations;
}

export function analyzeDocs({ docs, facts }) {
  const violations = [];
  const checked = [];
  const cRules = countRules(facts);
  const vRules = versionRules(facts);
  const markerAllowed = new Set([
    ...facts.contracts.queryMarkerValues,
    ...facts.contracts.queryMarkerReserved,
    ...facts.contracts.queryMarkerShellExcluded,
  ]);
  for (const doc of docs) {
    const { rel, text } = doc;
    checked.push(rel);
    for (const rule of cRules) addMatches(violations, rel, text, rule, '计数');
    for (const rule of vRules) addMatches(violations, rel, text, rule, '版本');
    violations.push(...checkCargoCommandText(rel, text));
    for (const match of text.matchAll(/__mirador=([A-Za-z0-9_-]+)/g)) {
      if (!markerAllowed.has(match[1])) {
        violations.push(`${rel}:${lineOf(text, match.index)} [契约] __mirador=${match[1]} 不在 web/src/contracts/export-rules.json 的允许标记中`);
      }
    }
    for (const rule of STALE_PATTERNS) {
      for (const match of text.matchAll(rule.re)) {
        violations.push(`${rel}:${lineOf(text, match.index)} [陈迹] ${rule.label}：${match[0].trim()}`);
      }
    }
    for (const rule of DEBT_PATTERNS) {
      for (const match of text.matchAll(rule.re)) {
        violations.push(`${rel}:${lineOf(text, match.index)} [债务措辞] ${rule.label}：${match[0].trim()}`);
      }
    }
  }
  return { violations, checked };
}

export function collectDocs(root = REPO_ROOT) {
  const files = [];
  for (const rel of ['AGENTS.md', 'README.md', 'THIRD-PARTY-NOTICES.md']) {
    if (existsSync(join(root, rel))) files.push(rel);
  }
  for (const dir of ['docs', 'tools/graph']) {
    for (const full of walkFiles(join(root, dir), (file) => file.endsWith('.md'))) {
      files.push(toPosix(relative(root, full)));
    }
  }
  files.push('tests/README.md');
  const unique = [...new Set(files)]
    .filter((rel) => !EXCLUDED_DOCS.includes(rel))
    .sort();
  return unique.map((rel) => ({ rel, text: readFileSync(join(root, rel), 'utf8') }));
}

export function checkCommandExamples(docs, root = REPO_ROOT) {
  const violations = [];
  const commandRe = /\b(?:node|bash|sh)\s+((?:tests|tools|scripts)\/[A-Za-z0-9_./-]+\.(?:mjs|js|sh))/g;
  for (const doc of docs) {
    for (const match of doc.text.matchAll(commandRe)) {
      if (!existsSync(join(root, match[1]))) {
        violations.push(`${doc.rel}:${lineOf(doc.text, match.index)} [示例] 命令引用不存在的文件：${match[1]}`);
      }
    }
  }
  return violations;
}

export function checkGateWiring(root = REPO_ROOT) {
  const violations = [];
  const read = (rel) => readFileSync(join(root, rel), 'utf8');
  const requireText = (rel, needle, message) => {
    if (!read(rel).includes(needle)) violations.push(`[接线] ${rel} 缺少 ${message}`);
  };
  const forbidText = (rel, needle, message) => {
    if (read(rel).includes(needle)) violations.push(`[接线] ${rel} 仍包含 ${message}`);
  };
  requireText('tests/run-all.sh', 'node tests/check-doc-consistency.mjs', '文档一致性门禁');
  requireText('scripts/dev-fast.sh', 'node tests/check-doc-consistency.mjs', '文档一致性门禁');
  requireText('tests/run-all.sh', 'node tests/check-architecture.mjs', '架构规则门禁');
  requireText('scripts/dev-fast.sh', 'node tests/check-architecture.mjs', '架构规则门禁');
  requireText('.github/workflows/ci.yml', 'node tests/check-architecture.mjs', '架构规则门禁');
  requireText('tests/run-all.sh', 'node tools/graph/arch-index/selftest.mjs', 'arch-index 自检');
  requireText('.github/workflows/ci.yml', 'node tools/graph/arch-index/selftest.mjs', 'arch-index 自检');
  for (const rel of ['tests/run-all.sh', '.github/workflows/ci.yml', 'scripts/dev-fast.sh']) {
    if (read(rel).includes('arch-guard')) violations.push(`[接线] ${rel} 仍包含已删除的 arch-guard`);
  }
  if (existsSync(join(root, 'tools/graph/arch-guard'))) {
    violations.push('[接线] tools/graph/arch-guard 仍存在');
  }
  forbidText('scripts/dev-fast.sh', 'MIRADOR_DEV_SKIP_GATES', '静态门禁跳过开关');
  requireText('tests/run-all.sh', 'cargo clippy --all-targets --locked --features test-support -- -D warnings', '带 test-support 的 clippy 命令');
  requireText('tests/run-all.sh', 'cargo test --locked --features test-support', '带 test-support 的 cargo test 命令');
  requireText('.github/workflows/ci.yml', 'cargo clippy --all-targets --locked --features test-support -- -D warnings', '带 test-support 的 CI clippy 命令');
  requireText('.github/workflows/ci.yml', 'cargo test --locked --features test-support', '带 test-support 的 CI cargo test 命令');
  requireText('.github/workflows/ci.yml', 'cargo +1.93.0 check --locked --all-targets --features test-support', '带 test-support 的 msrv check 命令');
  requireText('scripts/dev-fast.sh', 'cargo test --test "unit_${cat}" --locked --features test-support', '带 test-support 的 dev-fast unit 测试命令');
  for (const [rel, label] of [['tests/run-all.sh', 'run-all'], ['.github/workflows/ci.yml', 'CI'], ['scripts/dev-fast.sh', 'dev-fast']]) {
    if (/cargo\s+build\s+--release[^\n]*--features\s+test-support/.test(read(rel))) {
      violations.push(`[接线] ${rel} 的生产 release 构建不应带 --features test-support`);
    }
  }
  const cargoToml = read('Cargo.toml');
  if (!/^test-support\s*=\s*\[\s*\]/m.test(cargoToml)) {
    violations.push('[接线] Cargo.toml 缺少 opt-in test-support = [] feature');
  }
  if (/^default\s*=\s*\[[^\]]*test-support/m.test(cargoToml)) {
    violations.push('[接线] test-support 不得设为默认 feature');
  }
  const ci = read('.github/workflows/ci.yml');
  if ((ci.match(/node tests\/check-doc-consistency\.mjs/g) || []).length < 2) {
    violations.push('[接线] .github/workflows/ci.yml 的 test 与 docs job 都应运行文档一致性门禁');
  }
  if ((ci.match(/node tests\/check-feature-map\.mjs/g) || []).length < 2) {
    violations.push('[接线] .github/workflows/ci.yml 的 test 与 docs job 都应运行功能追踪门禁');
  }
  forbidText('tests/check-code-standards.mjs', 'code-size-baseline.json', '代码规模基线');
  forbidText('tests/check-code-standards.mjs', '--allow-growth', '增长许可开关');
  forbidText('tests/check-code-standards.mjs', '--update', '基线更新开关');
  forbidText('scripts/install-git-hooks.sh', '目前只有 post-merge', '过时的单 hook 注释');
  if (existsSync(join(root, 'tests/code-size-baseline.json'))) {
    violations.push('[接线] tests/code-size-baseline.json 仍存在');
  }
  if (existsSync(join(root, 'examples/golden.rs'))) {
    violations.push('[接线] examples/golden.rs 仍存在');
  }
  return violations;
}

const SAMPLE_FACTS = {
  categories: 13,
  subcategories: 22,
  features: 97,
  branchRows: 1739,
  integrationScenarios: 97,
  scenarioModules: 22,
  stylesheets: 18,
  webStyles: 16,
  assetStyles: 2,
  sourceContracts: 64,
  rustToolchain: '1.101.0',
  nodeVersion: '22.23.5',
  msrv: '1.93',
  repowisePin: '0.66.0',
  contracts: {
    copyFeedbackMs: 3000,
    highlightSkipChars: 262144,
    highlightSkipK: 256,
    formatFamilyCount: 22,
    queryMarkerValues: ['asset', 'export', 'offline', 'format', 'nav', 'search', 'archive', 'settings'],
    queryMarkerReserved: ['raw', 'download', 'view'],
    queryMarkerShellExcluded: ['__mirador', 'download', 'prepare', 'token'],
  },
};

function selftest() {
  const cases = [];
  const good = [
    '# good',
    '13 个大类、22 个小类、97 个功能点；1739 分支行、97 个集成场景、22 个场景模块。',
    '`check-source-contracts.mjs` 当前 **64 项检查**；18 个样式表。',
    'Rust **1.101.0**，Node.js **22.23.5**，MSRV 为 Rust **1.93**；`rust-toolchain.toml` 1.101.0；`.node-version` 22.23.5；`rust-version = "1.93"`。',
    '`repowise==0.66.0`，Repowise 0.66.0；COPY_FEEDBACK_MS = 3000；单块 >256K 字符交 Worker；共享 256K 阈值复用；`__mirador=asset`。',
    '`cargo test --locked --features test-support`；`cargo clippy --all-targets --locked --features test-support -- -D warnings`；`cargo +1.93.0 check --locked --all-targets --features test-support`；生产 `cargo build --release --locked` 不带该 feature。',
  ].join('\n');
  const expectClean = (name, docs) => {
    const result = analyzeDocs({ docs, facts: SAMPLE_FACTS });
    const ok = result.violations.length === 0;
    cases.push({ name, ok, detail: result.violations.join('; ') });
  };
  const expectViolation = (name, docs, needle) => {
    const result = analyzeDocs({ docs, facts: SAMPLE_FACTS });
    const ok = result.violations.some((line) => line.includes(needle));
    cases.push({ name, ok, detail: result.violations.join('; ') });
  };
  expectClean('合法文档通过', [{ rel: 'README.md', text: good }]);
  expectViolation('错误功能点数被拒', [{ rel: 'README.md', text: '96 功能点' }], '功能点');
  expectViolation('错误契约项数被拒', [{ rel: 'README.md', text: '`check-source-contracts.mjs` 当前 74 项检查' }], '源码契约项数');
  expectViolation('错误工具链版本被拒', [{ rel: 'README.md', text: 'Rust **1.101.1**' }], 'Rust toolchain');
  expectViolation('错误 Repowise 版本被拒', [{ rel: 'README.md', text: 'repowise==0.66.1' }], 'Repowise pin');
  expectViolation('非法 query marker 被拒', [{ rel: 'README.md', text: '`/x?__mirador=bogus`' }], '契约');
  expectViolation('错误 COPY_FEEDBACK_MS 被拒', [{ rel: 'README.md', text: 'COPY_FEEDBACK_MS = 1000' }], 'COPY_FEEDBACK_MS');
  expectViolation('债务措辞被拒', [{ rel: 'README.md', text: '这是接受边界，以后再修。' }], '债务措辞');
  expectViolation('accepted-boundary 被拒', [{ rel: 'README.md', text: 'accepted-boundary（遗留）' }], '债务措辞');
  expectViolation('以后可用 被拒', [{ rel: 'README.md', text: '以后可用 test-support 收敛' }], '债务措辞');
  expectViolation('删除示例引用被拒', [{ rel: 'README.md', text: '见 examples/golden.rs' }], '陈迹');
  expectViolation('已删除的 arch-guard 引用被拒', [{ rel: 'README.md', text: '由 arch-guard 写入守卫拦截' }], 'arch-guard');
  expectViolation('旧基线引用被拒', [{ rel: 'README.md', text: 'tests/code-size-baseline.json' }], '陈迹');
  expectViolation('cargo test 缺 test-support 被拒', [{ rel: 'README.md', text: '`cargo test --locked`' }], '[命令]');
  expectViolation('cargo clippy 缺 test-support 被拒', [{ rel: 'README.md', text: '`cargo clippy --all-targets --locked -- -D warnings`' }], '[命令]');
  expectViolation('cargo check 缺 test-support 被拒', [{ rel: 'README.md', text: '`cargo +1.93.0 check --locked --all-targets`' }], '[命令]');
  expectViolation('生产 build 带 test-support 被拒', [{ rel: 'README.md', text: '`cargo build --release --locked --features test-support`' }], '[命令]');
  expectViolation('tests/README.md 无豁免', [{ rel: 'tests/README.md', text: 'accepted-boundary（遗留）' }], '债务措辞');
  expectViolation('docs/features 无豁免', [{ rel: 'docs/features/x/X-01.md', text: '接受边界 96 功能点' }], '债务措辞');
  expectViolation('docs/architecture.md 无豁免', [{ rel: 'docs/architecture.md', text: '这是已知架构残留' }], '债务措辞');
  const commandViolations = checkCommandExamples([{ rel: 'README.md', text: '`node tests/not-real.mjs`' }], REPO_ROOT);
  cases.push({ name: '命令示例路径校验负例', ok: commandViolations.length === 1, detail: commandViolations.join('; ') });
  const failures = cases.filter((item) => !item.ok);
  for (const item of cases) console.log(`${item.ok ? 'ok  ' : 'FAIL'} ${item.name}${item.ok ? '' : ` — ${item.detail}`}`);
  if (failures.length > 0) {
    console.error(`doc consistency selftest FAILED: ${failures.length}/${cases.length}`);
    process.exit(1);
  }
  console.log(`doc consistency selftest OK: ${cases.length} cases`);
  process.exit(0);
}

const args = process.argv.slice(2);
const allowedArgs = new Set(['--help', '-h', '--selftest', '--stats']);
for (const arg of args) {
  if (!allowedArgs.has(arg)) {
    console.error(`doc consistency: 未知参数 ${arg}`);
    console.error('用法：node tests/check-doc-consistency.mjs [--selftest|--stats]');
    process.exit(2);
  }
}
if (args.includes('--help') || args.includes('-h')) {
  console.log('用法：node tests/check-doc-consistency.mjs [--selftest|--stats]');
  console.log('  （无参数）校验全局入口文档的计数/版本/契约/示例与禁止债务措辞');
  console.log('  --selftest 运行正例/负例自测（不读取仓库文档）');
  console.log('  --stats    输出事实与裸等待统计');
  process.exit(0);
}
if (args.includes('--selftest')) selftest();

let facts;
try {
  facts = collectFacts(REPO_ROOT);
} catch (error) {
  console.error(`doc consistency: 无法收集事实：${error.message}`);
  process.exit(2);
}
if (args.includes('--stats')) {
  console.log(factsSummary(facts));
  console.log(bareWaitSummary(facts.bareWaits));
  process.exit(0);
}

const docs = collectDocs(REPO_ROOT);
const { violations, checked } = analyzeDocs({ docs, facts });
violations.push(...checkCommandExamples(docs));
violations.push(...checkGateWiring(REPO_ROOT));
if (violations.length > 0) {
  console.error(`doc consistency: ${violations.length} 个问题`);
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}
console.log(`doc consistency: ok（检查 ${checked.length} 个文档，全量校验；无允许清单）`);
console.log(`facts: ${factsSummary(facts)}`);
