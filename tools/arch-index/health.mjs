#!/usr/bin/env node
// 生成 SCIP 架构健康快照：cycles / dead exports / coupling / hotspots 等静态线索。
// 先确保 scip-cli 查询索引是新的：Rust 在仓库根运行 `scip-cli reindex`（约 40s）；TS 在 web/ 下运行（首次较慢）。
// 用法：node tools/arch-index/health.mjs [--limit N]
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_DIR = join(ROOT, '.cocoindex_code/architecture');
mkdirSync(OUT_DIR, { recursive: true });
const args = process.argv.slice(2);
let limit = 40;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--limit') limit = Number(args[++i]) || limit;
}
const cli = process.env.SCIP_CLI || 'scip-cli';
const probe = spawnSync(cli, ['--version'], { encoding: 'utf8' });
if (probe.error || probe.status !== 0) {
  console.error(`未找到 ${cli}；安装：uv tool install scip-cli（Rust 索引：仓库根运行 scip-cli reindex；TS：cd web && scip-cli reindex）。`);
  process.exit(2);
}
const targets = [
  { label: 'Rust（仓库根）', cwd: ROOT, command: `${cli} analyze --limit ${limit} --per-check-limit 4` },
  { label: 'TypeScript（web/）', cwd: join(ROOT, 'web'), command: `${cli} analyze --limit ${Math.min(limit, 20)} --per-check-limit 3` },
];
const sections = [];
for (const t of targets) {
  const run = spawnSync(cli, ['analyze', '--limit', String(t.cwd === ROOT ? limit : Math.min(limit, 20)), '--per-check-limit', String(t.cwd === ROOT ? 4 : 3)], { cwd: t.cwd, encoding: 'utf8', timeout: 60000 });
  const output = `${run.stdout || ''}${run.stderr || ''}`.trim();
  sections.push({ ...t, output, status: run.status });
  console.log(`== ${t.label} ==\n${output || '(无输出)'}\n`);
}
const lines = [
  '# 架构健康快照（SCIP 静态线索）',
  '',
  `生成时间：${new Date().toISOString()}`,
  '',
  '> 来源：`scip-cli analyze` 对 Rust 与 TS 查询索引的分析。属于静态线索：文件环可能是 barrel/re-export，dead exports 可能漏 require/dynamic import，test-only 也可能是同文件调用；每条结论都要回到源码/规范/测试核对。',
  '> 刷新索引：仓库根 `scip-cli reindex`（Rust）；`cd web && scip-cli reindex`（TS，首次较慢）。重新生成：`node tools/arch-index/health.mjs`。',
  '',
];
for (const s of sections) {
  lines.push(`## ${s.label}`, '', '```bash', s.command, '```', '', '```text', s.output || '(无输出)', '```', '');
}
const target = join(OUT_DIR, 'ARCHITECTURE_HEALTH.md');
writeFileSync(target, lines.join('\n'));
console.log(`written: ${target}`);
