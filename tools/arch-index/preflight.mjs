#!/usr/bin/env node
// 改动/调查前的索引预检（AI 必做，一条命令）：
//   node tools/arch-index/preflight.mjs --feature BRW-10 --query "english code keywords" --path src/server/search.rs
// 依次运行 query.mjs feature、query.mjs impact（每个 --path）、ccc search（英文/代码关键词，只搜生产代码），
// 把标准输出显示并把本次使用记录追加到 .logs/workflow-usage.log，避免流程只停留在文档里。
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const opts = { feature: '', query: '', paths: [], noCcc: false, log: join(ROOT, '.logs/workflow-usage.log') };
function usage(exitCode) {
  console.log('用法: node tools/arch-index/preflight.mjs [--feature <ID>] [--query "<英文/代码关键词>"] [--path <文件|符号>]... [--no-ccc] [--log <文件>]');
  console.log('例:   node tools/arch-index/preflight.mjs --feature BRW-10 --query "search result line link raw anchor" --path src/server/search.rs');
  console.log('      feature/impact 已给出候选、或 ccc 语义召回噪声大时加 --no-ccc（记录为 skipped，不静默跳过）。');
  process.exit(exitCode);
}
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === '--help' || arg === '-h') usage(0);
  else if (arg === '--feature') opts.feature = argv[++i] || '';
  else if (arg === '--query') opts.query = argv[++i] || '';
  else if (arg === '--path') opts.paths.push(argv[++i] || '');
  else if (arg === '--no-ccc') opts.noCcc = true;
  else if (arg === '--log') opts.log = argv[++i] || opts.log;
  else { console.error(`未知参数: ${arg}`); usage(2); }
}
opts.paths = opts.paths.filter(Boolean);
if (!opts.feature && !opts.query && opts.paths.length === 0) usage(2);

function clean(text) {
  return String(text || '')
    .split('\n')
    .filter((line) => !/UNDICI-EHPA|trace-warnings|ExperimentalWarning/.test(line))
    .join('\n')
    .trim();
}
const sections = [];
let ok = true;
function run(label, command, commandArgs, { optional = false } = {}) {
  const result = spawnSync(command, commandArgs, { cwd: ROOT, encoding: 'utf8' });
  const out = clean(`${result.stdout || ''}\n${result.stderr || ''}`);
  const status = result.error ? `error: ${result.error.message}` : `exit ${result.status ?? '?'}`;
  sections.push({ label, command: [command, ...commandArgs].join(' '), out, status });
  if (!optional && (result.error || result.status !== 0)) ok = false;
  return result;
}

if (opts.feature) run('feature', 'node', ['tools/arch-index/query.mjs', 'feature', opts.feature]);
for (const path of opts.paths) run(`impact ${path}`, 'node', ['tools/arch-index/query.mjs', 'impact', path]);
if (opts.query) {
  const command = `ccc search ${JSON.stringify(opts.query)} --limit 5`;
  if (opts.noCcc) {
    // Known landing points (feature/impact) make semantic recall optional; the
    // skip is recorded so the log still shows the decision instead of hiding it.
    sections.push({ label: 'ccc search', command, out: '', status: 'skipped: --no-ccc (feature/impact identify candidates)' });
  } else {
    const result = spawnSync('ccc', ['--version'], { encoding: 'utf8' });
    if (result.error) {
      sections.push({ label: 'ccc search', command, out: '', status: 'skipped: ccc not found' });
    } else {
      run('ccc search', 'ccc', ['search', opts.query, '--limit', '5'], { optional: true });
    }
  }
}

for (const section of sections) {
  console.log(`\n== ${section.label} ==`);
  console.log(`$ ${section.command}`);
  if (section.out) console.log(section.out);
  console.log(`(${section.status})`);
}

const stamp = new Date().toISOString();
const log = [
  `## ${stamp} preflight`,
  `- feature: ${opts.feature || '-'}`,
  `- query: ${opts.query || '-'}`,
  `- paths: ${opts.paths.join(', ') || '-'}`,
  `- no-ccc: ${opts.noCcc ? 'yes' : 'no'}`,
  ...sections.map((section) => `### ${section.label}\n$ ${section.command}\n(${section.status})\n${section.out}`),
  '',
].join('\n');
mkdirSync(dirname(opts.log), { recursive: true });
appendFileSync(opts.log, `${log}\n`);
const shownLog = opts.log.startsWith(ROOT) ? opts.log.slice(ROOT.length + 1) : opts.log;
console.log(`\n预检完成，已记录 ${shownLog}。下一步：只读候选文件；精确符号/引用/影响面用 query.mjs refs|symbol|rdeps|impact；精确字面量/文档/测试文本用 rg；改动后跑 scripts/dev-fast.sh。`);
if (!ok) process.exitCode = 1;
